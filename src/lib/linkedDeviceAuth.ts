import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';

export const LINKED_DEVICE_PREFIX = 'vc_dev_';
const PAIRING_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEVICE_TOKEN_TTL_DAYS = 90;

export interface LinkedUserInfo {
  userId: number;
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

interface CachedLinkedToken {
  userId: number;
  uid: string;
  email: string;
  deviceLabel: string;
  expiresAtMs: number;
}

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
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS pending_device_pairings (
          session_id TEXT PRIMARY KEY,
          poll_secret_hash TEXT NOT NULL,
          qr_secret_hash TEXT NOT NULL,
          pairing_code TEXT NOT NULL,
          device_label TEXT NOT NULL DEFAULT 'VibeChat Desktop',
          status TEXT NOT NULL DEFAULT 'pending',
          approved_device_token TEXT,
          approved_user_json TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS pending_device_pairings_code_idx
        ON pending_device_pairings(pairing_code)
      `);
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  await tableReadyPromise;
}

async function pruneExpiredPairings(): Promise<void> {
  await ensureLinkedTokenTable();
  await db
    .execute(sql`DELETE FROM pending_device_pairings WHERE expires_at <= NOW()`)
    .catch(() => {});
}

export async function createPairingSession(deviceLabel: string): Promise<{
  sessionId: string;
  pollSecret: string;
  qrPayload: string;
  pairingCode: string;
  expiresAt: string;
}> {
  await pruneExpiredPairings();
  const sessionId = crypto.randomBytes(16).toString('base64url');
  const pollSecret = crypto.randomBytes(24).toString('base64url');
  const qrSecret = crypto.randomBytes(18).toString('base64url');

  // Generate a 6-digit pairing code that isn't currently active
  const activeRes = await db.execute(sql`
    SELECT pairing_code FROM pending_device_pairings WHERE expires_at > NOW() AND status = 'pending'
  `);
  const activeCodes = new Set(
    ((activeRes as { rows?: Array<Record<string, unknown>> }).rows ?? []).map((r) =>
      String(r['pairing_code'] || '')
    )
  );
  let pairingCode = '';
  for (let i = 0; i < 16; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (!activeCodes.has(candidate)) {
      pairingCode = candidate;
      break;
    }
  }
  if (!pairingCode) {
    pairingCode = String(crypto.randomInt(100000, 1000000));
  }

  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  const safeLabel = deviceLabel.trim().slice(0, 120) || 'VibeChat Desktop';

  await db.execute(sql`
    INSERT INTO pending_device_pairings (
      session_id, poll_secret_hash, qr_secret_hash, pairing_code, device_label, status, expires_at
    )
    VALUES (
      ${sessionId},
      ${sha256Hex(pollSecret)},
      ${sha256Hex(qrSecret)},
      ${pairingCode},
      ${safeLabel},
      'pending',
      ${expiresAt.toISOString()}
    )
  `);

  return {
    sessionId,
    pollSecret,
    qrPayload: `vibechat:link:${sessionId}:${qrSecret}`,
    pairingCode,
    expiresAt: expiresAt.toISOString(),
  };
}

export function parseLinkQrPayload(raw: string): {
  sessionId: string;
  qrSecret: string;
  serverOrigin?: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('vibechat:link:')) return null;
  const pipeIdx = trimmed.indexOf('|');
  const core = pipeIdx >= 0 ? trimmed.slice(0, pipeIdx) : trimmed;
  const serverOrigin = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1).trim() : undefined;
  const parts = core.slice('vibechat:link:'.length).split(':');
  if (parts.length !== 2) return null;
  const [sessionId, qrSecret] = parts;
  if (!sessionId || !qrSecret || sessionId.length < 16 || qrSecret.length < 16) return null;
  return { sessionId, qrSecret, serverOrigin: serverOrigin || undefined };
}

async function findMatchingPendingRow(input: {
  qrPayload?: string;
  pairingCode?: string;
}): Promise<{
  sessionId: string;
  deviceLabel: string;
  expiresAtIso: string;
} | null> {
  await pruneExpiredPairings();

  if (input.qrPayload) {
    const parsed = parseLinkQrPayload(input.qrPayload);
    if (!parsed) return null;
    const res = await db.execute(sql`
      SELECT session_id, qr_secret_hash, device_label, expires_at
      FROM pending_device_pairings
      WHERE session_id = ${parsed.sessionId} AND status = 'pending' AND expires_at > NOW()
      LIMIT 1
    `);
    const row = (res as { rows?: Array<Record<string, unknown>> }).rows?.[0];
    if (!row) return null;
    if (!safeEqualHex(sha256Hex(parsed.qrSecret), String(row['qr_secret_hash'] || ''))) {
      return null;
    }
    return {
      sessionId: String(row['session_id']),
      deviceLabel: String(row['device_label'] || 'VibeChat Desktop'),
      expiresAtIso: new Date(String(row['expires_at'])).toISOString(),
    };
  }

  const digits = String(input.pairingCode || '').replace(/\D/g, '');
  if (digits.length !== 6) return null;
  const res = await db.execute(sql`
    SELECT session_id, device_label, expires_at
    FROM pending_device_pairings
    WHERE pairing_code = ${digits} AND status = 'pending' AND expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const row = (res as { rows?: Array<Record<string, unknown>> }).rows?.[0];
  if (!row) return null;
  return {
    sessionId: String(row['session_id']),
    deviceLabel: String(row['device_label'] || 'VibeChat Desktop'),
    expiresAtIso: new Date(String(row['expires_at'])).toISOString(),
  };
}

export async function inspectPendingPairing(input: {
  qrPayload?: string;
  pairingCode?: string;
}): Promise<{ sessionId: string; deviceLabel: string; expiresAt: string } | null> {
  const match = await findMatchingPendingRow(input);
  if (!match) return null;
  return {
    sessionId: match.sessionId,
    deviceLabel: match.deviceLabel,
    expiresAt: match.expiresAtIso,
  };
}

export async function approvePairingSession(input: {
  qrPayload?: string;
  pairingCode?: string;
  user: LinkedUserInfo;
}): Promise<{ deviceLabel: string } | null> {
  const match = await findMatchingPendingRow(input);
  if (!match) return null;

  const deviceToken = `${LINKED_DEVICE_PREFIX}${crypto.randomBytes(36).toString('base64url')}`;
  const tokenHash = sha256Hex(deviceToken);
  const expiresAt = new Date(Date.now() + DEVICE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  // Atomically mark pending pairing approved so it can only be approved once
  const updRes = await db.execute(sql`
    UPDATE pending_device_pairings
    SET status = 'approved',
        approved_device_token = ${deviceToken},
        approved_user_json = ${JSON.stringify(input.user)}
    WHERE session_id = ${match.sessionId} AND status = 'pending' AND expires_at > NOW()
    RETURNING session_id
  `);
  const updated = (updRes as { rows?: Array<Record<string, unknown>> }).rows?.[0];
  if (!updated) return null;

  await db.execute(sql`
    INSERT INTO linked_device_tokens (token_hash, user_id, firebase_uid, email, device_label, expires_at)
    VALUES (${tokenHash}, ${input.user.userId}, ${input.user.uid}, ${input.user.email}, ${match.deviceLabel}, ${expiresAt.toISOString()})
  `);

  tokenCache.set(tokenHash, {
    userId: input.user.userId,
    uid: input.user.uid,
    email: input.user.email,
    deviceLabel: match.deviceLabel,
    expiresAtMs: expiresAt.getTime(),
  });

  return { deviceLabel: match.deviceLabel };
}

export async function pollPairingSession(
  sessionId: string,
  pollSecret: string
): Promise<
  | { status: 'expired' }
  | { status: 'pending'; expiresAt: string }
  | { status: 'approved'; deviceToken: string; user: LinkedUserInfo }
> {
  if (!sessionId || !pollSecret) return { status: 'expired' };
  await ensureLinkedTokenTable();

  const res = await db.execute(sql`
    SELECT session_id, poll_secret_hash, status, approved_device_token, approved_user_json, expires_at
    FROM pending_device_pairings
    WHERE session_id = ${sessionId} AND expires_at > NOW()
    LIMIT 1
  `);
  const row = (res as { rows?: Array<Record<string, unknown>> }).rows?.[0];
  if (!row) return { status: 'expired' };
  if (!safeEqualHex(sha256Hex(pollSecret), String(row['poll_secret_hash'] || ''))) {
    return { status: 'expired' };
  }

  if (String(row['status']) === 'approved' && row['approved_device_token'] && row['approved_user_json']) {
    // Atomically delete so the device token can only ever be retrieved once
    const delRes = await db.execute(sql`
      DELETE FROM pending_device_pairings
      WHERE session_id = ${sessionId} AND status = 'approved'
      RETURNING approved_device_token, approved_user_json
    `);
    const deleted = (delRes as { rows?: Array<Record<string, unknown>> }).rows?.[0];
    if (!deleted) return { status: 'expired' };
    try {
      const user = JSON.parse(String(deleted['approved_user_json'])) as LinkedUserInfo;
      return {
        status: 'approved',
        deviceToken: String(deleted['approved_device_token']),
        user,
      };
    } catch {
      return { status: 'expired' };
    }
  }

  return { status: 'pending', expiresAt: new Date(String(row['expires_at'])).toISOString() };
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
