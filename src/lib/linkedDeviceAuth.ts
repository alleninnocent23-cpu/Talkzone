import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';

export const LINKED_DEVICE_PREFIX = 'vc_dev_';
const PAIRING_TTL_MS = 2 * 60 * 1000; // 2 minutes
const DEVICE_TOKEN_TTL_DAYS = 90;
const MAX_PENDING_PAIRINGS = 500;

export interface LinkedUserInfo {
  userId: number;
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

interface PendingPairingSession {
  sessionId: string;
  pollSecretHash: string;
  qrSecretHash: string;
  pairingCode: string;
  deviceLabel: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved';
  approvedDeviceToken?: string;
  approvedUser?: LinkedUserInfo;
}

interface CachedLinkedToken {
  userId: number;
  uid: string;
  email: string;
  deviceLabel: string;
  expiresAtMs: number;
}

const pendingPairings = new Map<string, PendingPairingSession>();
const tokenCache = new Map<string, CachedLinkedToken>();
let tableReadyPromise: Promise<void> | null = null;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function prunePendingPairings(): void {
  const now = Date.now();
  for (const [id, item] of pendingPairings.entries()) {
    if (item.expiresAt <= now) {
      pendingPairings.delete(id);
    }
  }
  if (pendingPairings.size > MAX_PENDING_PAIRINGS) {
    const oldest = Array.from(pendingPairings.entries())
      .sort((a, b) => a[1].createdAt - b[1].createdAt)
      .slice(0, pendingPairings.size - MAX_PENDING_PAIRINGS);
    for (const [id] of oldest) {
      pendingPairings.delete(id);
    }
  }
}

export async function ensureLinkedTokenTable(): Promise<void> {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS linked_device_tokens (
          id SERIAL PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          firebase_uid TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          device_label TEXT NOT NULL DEFAULT 'VibeChat Desktop',
          last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS linked_device_tokens_user_idx
        ON linked_device_tokens(user_id)
      `);
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  await tableReadyPromise;
}

export function createPairingSession(deviceLabel: string): {
  sessionId: string;
  pollSecret: string;
  qrPayload: string;
  pairingCode: string;
  expiresAt: string;
} {
  prunePendingPairings();
  const sessionId = crypto.randomBytes(16).toString('base64url');
  const pollSecret = crypto.randomBytes(24).toString('base64url');
  const qrSecret = crypto.randomBytes(18).toString('base64url');

  // Generate unique 6-digit pairing code among active pending sessions
  const activeCodes = new Set(Array.from(pendingPairings.values()).map((p) => p.pairingCode));
  let pairingCode = '';
  for (let i = 0; i < 12; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (!activeCodes.has(candidate)) {
      pairingCode = candidate;
      break;
    }
  }
  if (!pairingCode) {
    pairingCode = String(crypto.randomInt(100000, 1000000));
  }

  const now = Date.now();
  const expiresAt = now + PAIRING_TTL_MS;
  pendingPairings.set(sessionId, {
    sessionId,
    pollSecretHash: sha256Hex(pollSecret),
    qrSecretHash: sha256Hex(qrSecret),
    pairingCode,
    deviceLabel: deviceLabel.slice(0, 120) || 'VibeChat Desktop',
    createdAt: now,
    expiresAt,
    status: 'pending',
  });

  return {
    sessionId,
    pollSecret,
    qrPayload: `vibechat:link:${sessionId}:${qrSecret}`,
    pairingCode,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export function parseLinkQrPayload(raw: string): { sessionId: string; qrSecret: string } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('vibechat:link:')) return null;
  const parts = trimmed.slice('vibechat:link:'.length).split(':');
  if (parts.length !== 2) return null;
  const [sessionId, qrSecret] = parts;
  if (!sessionId || !qrSecret || sessionId.length < 16 || qrSecret.length < 16) return null;
  return { sessionId, qrSecret };
}

export function inspectPendingPairing(input: {
  qrPayload?: string;
  pairingCode?: string;
}): { sessionId: string; deviceLabel: string; expiresAt: string } | null {
  prunePendingPairings();
  if (input.qrPayload) {
    const parsed = parseLinkQrPayload(input.qrPayload);
    if (!parsed) return null;
    const item = pendingPairings.get(parsed.sessionId);
    if (!item || item.status !== 'pending') return null;
    if (!safeEqualHex(sha256Hex(parsed.qrSecret), item.qrSecretHash)) return null;
    return {
      sessionId: item.sessionId,
      deviceLabel: item.deviceLabel,
      expiresAt: new Date(item.expiresAt).toISOString(),
    };
  }
  const digits = String(input.pairingCode || '').replace(/\D/g, '');
  if (digits.length !== 6) return null;
  for (const item of pendingPairings.values()) {
    if (item.status === 'pending' && item.pairingCode === digits) {
      return {
        sessionId: item.sessionId,
        deviceLabel: item.deviceLabel,
        expiresAt: new Date(item.expiresAt).toISOString(),
      };
    }
  }
  return null;
}

export async function approvePairingSession(input: {
  qrPayload?: string;
  pairingCode?: string;
  user: LinkedUserInfo;
}): Promise<{ deviceLabel: string } | null> {
  prunePendingPairings();
  let matched: PendingPairingSession | null = null;

  if (input.qrPayload) {
    const parsed = parseLinkQrPayload(input.qrPayload);
    if (!parsed) return null;
    const candidate = pendingPairings.get(parsed.sessionId);
    if (
      candidate &&
      candidate.status === 'pending' &&
      safeEqualHex(sha256Hex(parsed.qrSecret), candidate.qrSecretHash)
    ) {
      matched = candidate;
    }
  } else if (input.pairingCode) {
    const digits = String(input.pairingCode).replace(/\D/g, '');
    if (digits.length === 6) {
      for (const candidate of pendingPairings.values()) {
        if (candidate.status === 'pending' && candidate.pairingCode === digits) {
          matched = candidate;
          break;
        }
      }
    }
  }

  if (!matched) return null;

  await ensureLinkedTokenTable();
  const deviceToken = `${LINKED_DEVICE_PREFIX}${crypto.randomBytes(36).toString('base64url')}`;
  const tokenHash = sha256Hex(deviceToken);
  const expiresAt = new Date(Date.now() + DEVICE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await db.execute(sql`
    INSERT INTO linked_device_tokens (token_hash, user_id, firebase_uid, email, device_label, expires_at)
    VALUES (${tokenHash}, ${input.user.userId}, ${input.user.uid}, ${input.user.email}, ${matched.deviceLabel}, ${expiresAt.toISOString()})
  `);

  tokenCache.set(tokenHash, {
    userId: input.user.userId,
    uid: input.user.uid,
    email: input.user.email,
    deviceLabel: matched.deviceLabel,
    expiresAtMs: expiresAt.getTime(),
  });

  matched.status = 'approved';
  matched.approvedDeviceToken = deviceToken;
  matched.approvedUser = input.user;
  return { deviceLabel: matched.deviceLabel };
}

export function pollPairingSession(
  sessionId: string,
  pollSecret: string
):
  | { status: 'expired' }
  | { status: 'pending'; expiresAt: string }
  | { status: 'approved'; deviceToken: string; user: LinkedUserInfo } {
  prunePendingPairings();
  const item = pendingPairings.get(sessionId);
  if (!item) return { status: 'expired' };
  if (!pollSecret || !safeEqualHex(sha256Hex(pollSecret), item.pollSecretHash)) {
    return { status: 'expired' };
  }
  if (item.status === 'approved' && item.approvedDeviceToken && item.approvedUser) {
    // Consume immediately (single-use) so token is only ever delivered once
    pendingPairings.delete(sessionId);
    return {
      status: 'approved',
      deviceToken: item.approvedDeviceToken,
      user: item.approvedUser,
    };
  }
  return { status: 'pending', expiresAt: new Date(item.expiresAt).toISOString() };
}

export function isLinkedDeviceToken(token: string): boolean {
  return token.startsWith(LINKED_DEVICE_PREFIX) && token.length > LINKED_DEVICE_PREFIX.length + 20;
}

export async function verifyLinkedDeviceToken(
  token: string
): Promise<{ userId: number; uid: string; email: string; deviceLabel: string; tokenHash: string } | null> {
  if (!isLinkedDeviceToken(token)) return null;
  const tokenHash = sha256Hex(token);
  const now = Date.now();

  const cached = tokenCache.get(tokenHash);
  if (cached && cached.expiresAtMs > now) {
    return {
      userId: cached.userId,
      uid: cached.uid,
      email: cached.email,
      deviceLabel: cached.deviceLabel,
      tokenHash,
    };
  }

  try {
    await ensureLinkedTokenTable();
    const res = await db.execute(sql`
      SELECT user_id, firebase_uid, email, device_label, expires_at
      FROM linked_device_tokens
      WHERE token_hash = ${tokenHash} AND expires_at > NOW()
      LIMIT 1
    `);
    const row = (res as { rows?: Array<Record<string, unknown>> }).rows?.[0];
    if (!row) {
      tokenCache.delete(tokenHash);
      return null;
    }
    const entry: CachedLinkedToken = {
      userId: Number(row['user_id']),
      uid: String(row['firebase_uid'] || ''),
      email: String(row['email'] || ''),
      deviceLabel: String(row['device_label'] || 'VibeChat Desktop'),
      expiresAtMs: new Date(String(row['expires_at'])).getTime(),
    };
    if (!entry.uid || !Number.isFinite(entry.userId)) return null;
    tokenCache.set(tokenHash, entry);
    void db
      .execute(sql`
        UPDATE linked_device_tokens SET last_used_at = NOW() WHERE token_hash = ${tokenHash}
      `)
      .catch(() => {});
    return { ...entry, tokenHash };
  } catch (err) {
    console.error('verifyLinkedDeviceToken error:', err);
    return null;
  }
}

export async function revokeLinkedDeviceToken(token: string): Promise<void> {
  if (!isLinkedDeviceToken(token)) return;
  const tokenHash = sha256Hex(token);
  tokenCache.delete(tokenHash);
  try {
    await ensureLinkedTokenTable();
    await db.execute(sql`
      DELETE FROM linked_device_tokens WHERE token_hash = ${tokenHash}
    `);
  } catch {
    // ignore
  }
}

export async function revokeLinkedTokensForUser(
  userId: number,
  opts?: { keepDeviceLabel?: string | null; onlyDeviceLabel?: string | null }
): Promise<void> {
  try {
    await ensureLinkedTokenTable();
    if (opts?.onlyDeviceLabel) {
      await db.execute(sql`
        DELETE FROM linked_device_tokens
        WHERE user_id = ${userId} AND device_label = ${opts.onlyDeviceLabel}
      `);
      for (const [k, v] of tokenCache.entries()) {
        if (v.userId === userId && v.deviceLabel === opts.onlyDeviceLabel) {
          tokenCache.delete(k);
        }
      }
      return;
    }
    if (opts?.keepDeviceLabel) {
      await db.execute(sql`
        DELETE FROM linked_device_tokens
        WHERE user_id = ${userId} AND device_label <> ${opts.keepDeviceLabel}
      `);
      for (const [k, v] of tokenCache.entries()) {
        if (v.userId === userId && v.deviceLabel !== opts.keepDeviceLabel) {
          tokenCache.delete(k);
        }
      }
      return;
    }
    await db.execute(sql`DELETE FROM linked_device_tokens WHERE user_id = ${userId}`);
    for (const [k, v] of tokenCache.entries()) {
      if (v.userId === userId) tokenCache.delete(k);
    }
  } catch {
    // ignore
  }
}
