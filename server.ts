import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { and, desc, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import { GoogleGenAI } from '@google/genai';
import * as dotenv from 'dotenv';
import * as webPush from 'web-push';

import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { db } from './src/db/index.ts';
import {
  appConfig,
  blockedUsers,
  callLogs,
  conversationMembers,
  conversations,
  messageDeletions,
  messageReactions,
  messages,
  pushSubscriptions,
  reports,
  starredMessages,
  statuses,
  statusViews,
  userSessions,
  users,
} from './src/db/schema.ts';
import {
  generateInviteCode,
  getConversationMemberIds,
  getMemberRecord,
  getOrCreateUser,
  hashPin,
  isBlockedBetween,
  listActiveStatuses,
  listCallsForUser,
  listConversationsForUser,
  listMessagesForConversation,
  listStarredMessagesForUser,
  recordSession,
  searchUsersQuery,
  serializePublicUser,
  serializeSelf,
  verifyPin,
} from './src/db/queries.ts';

dotenv.config();

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Shared Gemini client (server-only, API key injected from env)
const geminiClient = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '24mb' }));

// CORS support so downloaded Capacitor Android APK (https://localhost) and web origins can call /api/*
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-File-Name'
  );
  res.setHeader('Access-Control-Expose-Headers', 'X-File-Name, Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Simple sliding-window rate limiter per IP
const rateBuckets = new Map<string, number[]>();
const rateLimit = (maxPerMinute: number) => {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = `${req.ip || 'ip'}:${req.path}`;
    const now = Date.now();
    const cutoff = now - 60_000;
    const prev = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
    if (prev.length >= maxPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    prev.push(now);
    rateBuckets.set(key, prev);
    next();
  };
};

// URL safety helper
const isSafeMediaUrl = (url: string | null | undefined): boolean => {
  if (!url) return true;
  if (/^local:[a-zA-Z0-9_-]{8,80}$/.test(url)) {
    return true;
  }
  if (url.startsWith('/uploads/') || url.startsWith('/assets/') || url.startsWith('/src/assets/')) {
    return true;
  }
  if (url.startsWith('data:image/') || url.startsWith('data:audio/') || url.startsWith('data:video/')) {
    return url.length <= 10_000_000;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const parseId = (raw: string | undefined): number | null => {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Safe file serving for uploaded media
app.get('/uploads/:filename', (req, res) => {
  const filename = path.basename(req.params.filename || '');
  if (!filename || !/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid filename' });
    return;
  }
  const resolved = path.resolve(UPLOAD_DIR, filename);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(resolved);
});

// Active multi-device WebSocket registry
const userSockets = new Map<number, Set<WebSocket>>();

const sendToUser = (userId: number, payload: Record<string, unknown>) => {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const raw = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }
};

const broadcastToUsers = (userIds: number[], payload: Record<string, unknown>) => {
  const unique = new Set(userIds);
  for (const uid of unique) {
    sendToUser(uid, payload);
  }
};

const broadcastPresence = (userId: number, isOnline: boolean) => {
  const payload = JSON.stringify({
    type: 'presence:update',
    userId,
    isOnline,
    lastSeenAt: new Date().toISOString(),
  });
  for (const [, sockets] of userSockets.entries()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
};

// Resolve authenticated DB user helper
async function resolveDbUser(req: AuthRequest) {
  const decoded = req.user!;
  return getOrCreateUser({
    uid: decoded.uid,
    email: decoded.email ?? '',
    phone: typeof decoded.phone_number === 'string' ? decoded.phone_number : undefined,
    displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
    avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined,
  });
}

// Web Push VAPID configuration (loaded from env or persisted once in PostgreSQL)
let cachedVapidKeys: { publicKey: string; privateKey: string } | null = null;
let vapidInitPromise: Promise<{ publicKey: string; privateKey: string } | null> | null = null;

async function getOrCreateVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
  if (cachedVapidKeys) return cachedVapidKeys;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    try {
      const envPub = process.env['VAPID_PUBLIC_KEY']?.trim();
      const envPriv = process.env['VAPID_PRIVATE_KEY']?.trim();
      let keys: { publicKey: string; privateKey: string } | null =
        envPub && envPriv ? { publicKey: envPub, privateKey: envPriv } : null;

      if (!keys) {
        const rows = await db
          .select()
          .from(appConfig)
          .where(inArray(appConfig.key, ['vapid_public_key', 'vapid_private_key']));
        const pubRow = rows.find((r) => r.key === 'vapid_public_key')?.value;
        const privRow = rows.find((r) => r.key === 'vapid_private_key')?.value;

        if (pubRow && privRow) {
          keys = { publicKey: pubRow, privateKey: privRow };
        } else {
          const generated = webPush.generateVAPIDKeys();
          keys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
          await db
            .insert(appConfig)
            .values([
              { key: 'vapid_public_key', value: keys.publicKey },
              { key: 'vapid_private_key', value: keys.privateKey },
            ])
            .onConflictDoUpdate({
              target: appConfig.key,
              set: { value: keys.publicKey, updatedAt: new Date() },
            })
            .catch(async () => {
              await db
                .insert(appConfig)
                .values({ key: 'vapid_public_key', value: keys!.publicKey })
                .onConflictDoNothing();
              await db
                .insert(appConfig)
                .values({ key: 'vapid_private_key', value: keys!.privateKey })
                .onConflictDoNothing();
            });
        }
      }

      const contact = process.env['VAPID_SUBJECT']?.trim() || 'mailto:notifications@chathub.app';
      webPush.setVapidDetails(contact, keys.publicKey, keys.privateKey);
      cachedVapidKeys = keys;
      return keys;
    } catch (err) {
      console.error('VAPID key init failed:', err);
      return null;
    } finally {
      vapidInitPromise = null;
    }
  })();

  return vapidInitPromise;
}

async function sendBackgroundPushToUsers(
  userIds: number[],
  payload: {
    title: string;
    body: string;
    conversationId?: number;
    tag?: string;
  }
) {
  const uniqueIds = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return;
  try {
    const keys = await getOrCreateVapidKeys();
    if (!keys) return;

    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, uniqueIds));
    if (subs.length === 0) return;

    const serialized = JSON.stringify({
      title: payload.title,
      body: payload.body,
      conversationId: payload.conversationId ?? null,
      tag: payload.tag || (payload.conversationId ? `chathub-conv-${payload.conversationId}` : 'chathub-alert'),
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webPush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            serialized,
            { TTL: 60 * 60 * 12 }
          );
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)).catch(() => {});
          }
        }
      })
    );
  } catch (err) {
    console.error('sendBackgroundPushToUsers failed:', err);
  }
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'chathub' });
});

// Background Web Push endpoints
app.get('/api/push/vapid-public-key', requireAuth, async (_req, res) => {
  const keys = await getOrCreateVapidKeys();
  if (!keys) {
    res.status(503).json({ error: 'Push service unavailable' });
    return;
  }
  res.json({ publicKey: keys.publicKey });
});

app.post('/api/push/subscribe', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const schema = z.object({
    endpoint: z.string().url().max(2048),
    keys: z.object({
      p256dh: z.string().min(10).max(512),
      auth: z.string().min(8).max(256),
    }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid push subscription' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .insert(pushSubscriptions)
      .values({
        userId: me.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.userId, pushSubscriptions.endpoint],
        set: { p256dh: parsed.data.keys.p256dh, auth: parsed.data.keys.auth },
      });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/push/subscribe error:', err);
    res.status(500).json({ error: 'Failed to save push subscription' });
  }
});

app.delete('/api/push/subscribe', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ endpoint: z.string().url().max(2048).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    if (parsed.data.endpoint) {
      await db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, me.id),
            eq(pushSubscriptions.endpoint, parsed.data.endpoint)
          )
        );
    } else {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, me.id));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/push/subscribe error:', err);
    res.status(500).json({ error: 'Failed to remove push subscription' });
  }
});

// Ephemeral single-use mobile Google OAuth handoff store for Android APK Chrome Custom Tabs sign-in
interface MobileAuthSession {
  idToken?: string;
  accessToken?: string;
  createdAt: number;
}
const mobileAuthSessions = new Map<string, MobileAuthSession>();
const MOBILE_SESSION_TTL_MS = 3 * 60 * 1000;

const pruneMobileAuthSessions = () => {
  const now = Date.now();
  for (const [key, entry] of mobileAuthSessions.entries()) {
    if (now - entry.createdAt > MOBILE_SESSION_TTL_MS) {
      mobileAuthSessions.delete(key);
    }
  }
};

app.post('/api/auth/mobile-session', rateLimit(30), async (req, res) => {
  try {
    pruneMobileAuthSessions();
    const body = req.body as {
      sessionId?: string;
      firebaseIdToken?: string;
      googleIdToken?: string;
      googleAccessToken?: string;
    };
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const firebaseIdToken =
      typeof body.firebaseIdToken === 'string' ? body.firebaseIdToken.trim() : '';
    const googleIdToken =
      typeof body.googleIdToken === 'string' ? body.googleIdToken.trim() : '';
    const googleAccessToken =
      typeof body.googleAccessToken === 'string' ? body.googleAccessToken.trim() : '';

    if (!/^[a-zA-Z0-9_-]{12,80}$/.test(sessionId)) {
      res.status(400).json({ error: 'Invalid mobile auth session ID' });
      return;
    }
    if (!firebaseIdToken || (!googleIdToken && !googleAccessToken)) {
      res.status(400).json({ error: 'Missing Google sign-in credential' });
      return;
    }

    await adminAuth.verifyIdToken(firebaseIdToken);

    mobileAuthSessions.set(sessionId, {
      idToken: googleIdToken || undefined,
      accessToken: googleAccessToken || undefined,
      createdAt: Date.now(),
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Mobile auth handoff store error:', err);
    res.status(401).json({ error: 'Could not verify Google sign-in session' });
  }
});

app.get('/api/auth/mobile-session/:sessionId', rateLimit(120), (req, res) => {
  pruneMobileAuthSessions();
  const sessionId = String(req.params.sessionId || '').trim();
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(sessionId)) {
    res.status(400).json({ error: 'Invalid session ID' });
    return;
  }
  const entry = mobileAuthSessions.get(sessionId);
  if (!entry) {
    res.json({ ready: false });
    return;
  }
  mobileAuthSessions.delete(sessionId);
  res.json({
    ready: true,
    idToken: entry.idToken || null,
    accessToken: entry.accessToken || null,
  });
});

// ------------------------------------------------------------
// 1. AUTH / PROFILE / SESSIONS / PIN / ACCOUNT DELETION
// ------------------------------------------------------------
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    await recordSession(me.id, req.headers['user-agent'] || 'Web Browser');
    res.json({ user: serializeSelf(me) });
  } catch (err) {
    console.error('GET /api/me error:', err);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,24}$/, 'Username must be 3-24 letters, numbers, or underscores')
    .optional(),
  phone: z.string().trim().max(24).nullable().optional(),
  bio: z.string().trim().max(180).optional(),
  avatarUrl: z.string().max(10_000_000).nullable().optional(),
  privacyLastSeen: z.enum(['everyone', 'contacts', 'nobody']).optional(),
  privacyPhoto: z.enum(['everyone', 'contacts', 'nobody']).optional(),
  privacyAbout: z.enum(['everyone', 'contacts', 'nobody']).optional(),
  readReceipts: z.boolean().optional(),
  theme: z.enum(['dark', 'light']).optional(),
  publicKeyJwk: z.string().max(2048).nullable().optional(),
});

app.patch('/api/me', requireAuth, rateLimit(60), async (req: AuthRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
    return;
  }
  if (!isSafeMediaUrl(parsed.data.avatarUrl)) {
    res.status(400).json({ error: 'Unsupported avatar URL' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.displayName !== undefined) updates.displayName = parsed.data.displayName;
    if (parsed.data.username !== undefined) updates.username = parsed.data.username;
    if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone;
    if (parsed.data.bio !== undefined) updates.bio = parsed.data.bio;
    if (parsed.data.avatarUrl !== undefined) updates.avatarUrl = parsed.data.avatarUrl;
    if (parsed.data.privacyLastSeen !== undefined) updates.privacyLastSeen = parsed.data.privacyLastSeen;
    if (parsed.data.privacyPhoto !== undefined) updates.privacyPhoto = parsed.data.privacyPhoto;
    if (parsed.data.privacyAbout !== undefined) updates.privacyAbout = parsed.data.privacyAbout;
    if (parsed.data.readReceipts !== undefined) updates.readReceipts = parsed.data.readReceipts;
    if (parsed.data.theme !== undefined) updates.theme = parsed.data.theme;
    if (parsed.data.publicKeyJwk !== undefined) updates.publicKeyJwk = parsed.data.publicKeyJwk;

    const [updated] = await db.update(users).set(updates).where(eq(users.id, me.id)).returning();
    res.json({ user: serializeSelf(updated) });
  } catch (err: unknown) {
    const code = (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: 'That username is already taken.' });
      return;
    }
    console.error('PATCH /api/me error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

app.post('/api/me/pin', requireAuth, rateLimit(15), async (req: AuthRequest, res) => {
  const schema = z.object({ pin: z.string().regex(/^\d{4,6}$/).nullable() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'PIN must be 4 to 6 digits' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const appLockHash = parsed.data.pin ? hashPin(parsed.data.pin) : null;
    await db
      .update(users)
      .set({ appLockHash, updatedAt: new Date() })
      .where(eq(users.id, me.id));
    res.json({ hasAppLock: Boolean(appLockHash) });
  } catch (err) {
    console.error('POST /api/me/pin error:', err);
    res.status(500).json({ error: 'Failed to update app lock PIN' });
  }
});

app.post('/api/me/pin/verify', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({ pin: z.string().regex(/^\d{4,6}$/) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ valid: false });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    if (!me.appLockHash) {
      res.json({ valid: true });
      return;
    }
    res.json({ valid: verifyPin(parsed.data.pin, me.appLockHash) });
  } catch (err) {
    console.error('POST /api/me/pin/verify error:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
});

app.get('/api/me/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.userId, me.id))
      .orderBy(desc(userSessions.lastActiveAt))
      .limit(20);
    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        deviceLabel: s.deviceLabel,
        lastActiveAt: s.lastActiveAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/me/sessions error:', err);
    res.status(500).json({ error: 'Failed to load sessions' });
  }
});

app.delete('/api/me/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  const sessionId = parseId(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: 'Invalid session ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .delete(userSessions)
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, me.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me/sessions error:', err);
    res.status(500).json({ error: 'Failed to remove session' });
  }
});

app.delete('/api/me', requireAuth, rateLimit(5), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    await db.delete(users).where(eq(users.id, me.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me error:', err);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// ------------------------------------------------------------
// 2. USERS, CONTACT DISCOVERY, BLOCKS & REPORTS
// ------------------------------------------------------------
app.get('/api/users/search', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const list = await searchUsersQuery(q, me.id);
    res.json({ users: list });
  } catch (err) {
    console.error('GET /api/users/search error:', err);
    res.status(500).json({ error: 'Failed to search users' });
  }
});

app.get('/api/blocks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const rows = await db
      .select({ user: users })
      .from(blockedUsers)
      .innerJoin(users, eq(blockedUsers.blockedId, users.id))
      .where(eq(blockedUsers.blockerId, me.id));
    res.json({ blocked: rows.map((r) => serializePublicUser(r.user)) });
  } catch (err) {
    console.error('GET /api/blocks error:', err);
    res.status(500).json({ error: 'Failed to load blocked users' });
  }
});

app.post('/api/users/:id/block', requireAuth, async (req: AuthRequest, res) => {
  const targetId = parseId(req.params.id);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    if (me.id === targetId) {
      res.status(400).json({ error: 'Cannot block yourself' });
      return;
    }
    await db
      .insert(blockedUsers)
      .values({ blockerId: me.id, blockedId: targetId })
      .onConflictDoNothing();
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/users/:id/block error:', err);
    res.status(500).json({ error: 'Failed to block user' });
  }
});

app.delete('/api/users/:id/block', requireAuth, async (req: AuthRequest, res) => {
  const targetId = parseId(req.params.id);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .delete(blockedUsers)
      .where(and(eq(blockedUsers.blockerId, me.id), eq(blockedUsers.blockedId, targetId)));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/users/:id/block error:', err);
    res.status(500).json({ error: 'Failed to unblock user' });
  }
});

app.post('/api/reports', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({
    targetUserId: z.number().int().positive().nullable().optional(),
    conversationId: z.number().int().positive().nullable().optional(),
    reason: z.string().trim().min(3).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please include a reason for your report.' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db.insert(reports).values({
      reporterId: me.id,
      targetUserId: parsed.data.targetUserId ?? null,
      conversationId: parsed.data.conversationId ?? null,
      reason: parsed.data.reason,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/reports error:', err);
    res.status(500).json({ error: 'Failed to submit report' });
  }
});

// ------------------------------------------------------------
// 3. FILE / MEDIA UPLOAD (validated & confined to uploads/)
// ------------------------------------------------------------
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/3gpp': '3gp',
  'video/3gpp2': '3g2',
  'video/x-matroska': 'mkv',
  'video/mpeg': 'mpeg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  mkv: 'video/x-matroska',
  mpeg: 'video/mpeg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  txt: 'text/plain',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

app.post('/api/upload', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  const schema = z.object({
    dataUrl: z.string().min(10).max(18_000_000),
    fileName: z.string().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'File is too large or invalid upload payload' });
    return;
  }
  const match = parsed.data.dataUrl.match(/^data:([^;,]*)?(?:;[^,]+)*;base64,(.+)$/i);
  if (!match) {
    res.status(400).json({ error: 'Expected base64 data URL' });
    return;
  }
  let mime = (match[1] || '').toLowerCase().trim();
  if (!MIME_EXT[mime] && parsed.data.fileName) {
    const fileExt = path.extname(parsed.data.fileName).replace(/^\./, '').toLowerCase();
    if (EXT_TO_MIME[fileExt]) {
      mime = EXT_TO_MIME[fileExt];
    }
  }
  const ext = MIME_EXT[mime];
  if (!ext) {
    res.status(400).json({ error: 'Unsupported file type' });
    return;
  }
  try {
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 12 * 1024 * 1024) {
      res.status(400).json({ error: 'File exceeds 12 MB limit' });
      return;
    }
    const storedName = `${crypto.randomUUID()}.${ext}`;
    const targetPath = path.resolve(UPLOAD_DIR, storedName);
    if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid target path' });
      return;
    }
    fs.writeFileSync(targetPath, buffer);
    res.json({
      url: `/uploads/${storedName}`,
      mime,
      fileName: parsed.data.fileName || storedName,
      size: buffer.length,
    });
  } catch (err) {
    console.error('POST /api/upload error:', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// ------------------------------------------------------------
// 3b. TEMPORARY RAM-ONLY MEDIA RELAY (never stored in database)
// Shared chat images & videos are held briefly in RAM only until
// recipients download them to their phone's IndexedDB (or 15 min TTL).
// ------------------------------------------------------------
interface RelayMediaEntry {
  mediaId: string;
  conversationId: number;
  senderId: number;
  buffer: Buffer;
  mime: string;
  fileName: string;
  pendingRecipients: Set<number>;
  expiresAt: number;
}

const RELAY_TTL_MS = 15 * 60 * 1000;
const RELAY_MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const mediaRelayStore = new Map<string, RelayMediaEntry>();

function pruneRelayStore() {
  const now = Date.now();
  let totalBytes = 0;
  for (const [id, entry] of mediaRelayStore.entries()) {
    if (entry.expiresAt <= now) {
      mediaRelayStore.delete(id);
    } else {
      totalBytes += entry.buffer.length;
    }
  }
  if (totalBytes > RELAY_MAX_TOTAL_BYTES) {
    const entries = Array.from(mediaRelayStore.values()).sort(
      (a, b) => a.expiresAt - b.expiresAt
    );
    for (const entry of entries) {
      mediaRelayStore.delete(entry.mediaId);
      totalBytes -= entry.buffer.length;
      if (totalBytes <= RELAY_MAX_TOTAL_BYTES) break;
    }
  }
}

setInterval(pruneRelayStore, 2 * 60 * 1000).unref();

app.post('/api/media/relay', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const schema = z.object({
    mediaId: z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),
    conversationId: z.number().int().positive(),
    dataUrl: z.string().min(10).max(18_000_000),
    fileName: z.string().max(160).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Media is too large or invalid relay payload' });
    return;
  }
  const match = parsed.data.dataUrl.match(/^data:([^;,]*)?(?:;[^,]+)*;base64,(.+)$/i);
  if (!match) {
    res.status(400).json({ error: 'Expected base64 data URL' });
    return;
  }
  let mime = (match[1] || '').toLowerCase().trim();
  if (!MIME_EXT[mime] && parsed.data.fileName) {
    const fileExt = path.extname(parsed.data.fileName).replace(/^\./, '').toLowerCase();
    if (EXT_TO_MIME[fileExt]) {
      mime = EXT_TO_MIME[fileExt];
    }
  }
  if (!MIME_EXT[mime]) {
    res.status(400).json({ error: 'Unsupported media type' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(parsed.data.conversationId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not a member of this conversation' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 12 * 1024 * 1024) {
      res.status(400).json({ error: 'Media exceeds 12 MB relay limit' });
      return;
    }
    const memberIds = await getConversationMemberIds(parsed.data.conversationId);
    const pendingRecipients = new Set(memberIds.filter((id) => id !== me.id));
    if (pendingRecipients.size > 0) {
      mediaRelayStore.set(parsed.data.mediaId, {
        mediaId: parsed.data.mediaId,
        conversationId: parsed.data.conversationId,
        senderId: me.id,
        buffer,
        mime,
        fileName: parsed.data.fileName || `media.${MIME_EXT[mime]}`,
        pendingRecipients,
        expiresAt: Date.now() + RELAY_TTL_MS,
      });
      pruneRelayStore();
    }
    res.json({
      mediaUrl: `local:${parsed.data.mediaId}`,
      mime,
      fileName: parsed.data.fileName || `media.${MIME_EXT[mime]}`,
      size: buffer.length,
    });
  } catch (err) {
    console.error('POST /api/media/relay error:', err);
    res.status(500).json({ error: 'Media relay failed' });
  }
});

app.get('/api/media/relay/:mediaId', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  const entry = mediaRelayStore.get(mediaId);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) mediaRelayStore.delete(mediaId);
    res.status(404).json({ error: 'Media no longer cached on relay' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(entry.conversationId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not authorized for this media' });
      return;
    }
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('X-File-Name', encodeURIComponent(entry.fileName));
    res.setHeader('Cache-Control', 'no-store');
    res.send(entry.buffer);
  } catch (err) {
    console.error('GET /api/media/relay error:', err);
    res.status(500).json({ error: 'Could not retrieve relayed media' });
  }
});

app.post('/api/media/relay/:mediaId/ack', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  const entry = mediaRelayStore.get(mediaId);
  if (!entry) {
    res.json({ cleared: true });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(entry.conversationId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    entry.pendingRecipients.delete(me.id);
    if (entry.pendingRecipients.size === 0) {
      mediaRelayStore.delete(mediaId);
      res.json({ cleared: true });
      return;
    }
    res.json({ cleared: false, remaining: entry.pendingRecipients.size });
  } catch {
    res.status(500).json({ error: 'Ack failed' });
  }
});

// ------------------------------------------------------------
// 4. CONVERSATIONS, GROUPS, CHANNELS, COMMUNITIES
// ------------------------------------------------------------
app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const list = await listConversationsForUser(me.id);
    res.json({ conversations: list });
  } catch (err) {
    console.error('GET /api/conversations error:', err);
    res.status(500).json({ error: 'Failed to load conversations' });
  }
});

app.post('/api/conversations/direct', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ userId: z.number().int().positive() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const targetId = parsed.data.userId;
    if (me.id === targetId) {
      res.status(400).json({ error: 'Choose another user to start a chat.' });
      return;
    }
    const targetUser = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!targetUser[0]) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Check existing direct conversation between these two users
    const myDirects = await db
      .select({ convId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(and(eq(conversationMembers.userId, me.id), eq(conversations.type, 'direct')));

    if (myDirects.length > 0) {
      const candidateIds = myDirects.map((d) => d.convId);
      const match = await db
        .select({ convId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(
          and(
            inArray(conversationMembers.conversationId, candidateIds),
            eq(conversationMembers.userId, targetId)
          )
        )
        .limit(1);

      if (match[0]) {
        const list = await listConversationsForUser(me.id);
        const existing = list.find((c) => c.id === match[0].convId);
        res.json({ conversation: existing });
        return;
      }
    }

    const [conv] = await db
      .insert(conversations)
      .values({ type: 'direct', createdById: me.id })
      .returning();

    await db.insert(conversationMembers).values([
      { conversationId: conv.id, userId: me.id, role: 'member', status: 'active' },
      { conversationId: conv.id, userId: targetId, role: 'member', status: 'active' },
    ]);

    const list = await listConversationsForUser(me.id);
    const summary = list.find((c) => c.id === conv.id);
    broadcastToUsers([me.id, targetId], { type: 'conversation:updated', conversationId: conv.id });
    res.status(201).json({ conversation: summary });
  } catch (err) {
    console.error('POST /api/conversations/direct error:', err);
    res.status(500).json({ error: 'Failed to create conversation' });
  }
});

app.post('/api/conversations/group', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({
    type: z.enum(['group', 'channel', 'community']).default('group'),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).optional(),
    avatarUrl: z.string().max(10_000_000).nullable().optional(),
    memberIds: z.array(z.number().int().positive()).max(100).optional(),
    requireApproval: z.boolean().optional(),
    announcementOnly: z.boolean().optional(),
    communityId: z.number().int().positive().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !isSafeMediaUrl(parsed.data.avatarUrl)) {
    res.status(400).json({ error: 'Invalid group details' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const inviteCode = generateInviteCode();
    const [conv] = await db
      .insert(conversations)
      .values({
        type: parsed.data.type,
        name: parsed.data.name,
        description: parsed.data.description || null,
        avatarUrl: parsed.data.avatarUrl || null,
        inviteCode,
        requireApproval: Boolean(parsed.data.requireApproval),
        announcementOnly: parsed.data.type === 'channel' ? true : Boolean(parsed.data.announcementOnly),
        communityId: parsed.data.communityId ?? null,
        createdById: me.id,
      })
      .returning();

    const uniqueMembers = Array.from(
      new Set((parsed.data.memberIds ?? []).filter((id) => id !== me.id))
    );

    await db.insert(conversationMembers).values([
      { conversationId: conv.id, userId: me.id, role: 'owner', status: 'active' },
      ...uniqueMembers.map((uid) => ({
        conversationId: conv.id,
        userId: uid,
        role: 'member',
        status: 'active',
      })),
    ]);

    const sysText =
      parsed.data.type === 'channel'
        ? `${me.displayName} created channel "${conv.name}"`
        : parsed.data.type === 'community'
        ? `${me.displayName} created community "${conv.name}"`
        : `${me.displayName} created group "${conv.name}"`;

    await db.insert(messages).values({
      conversationId: conv.id,
      senderId: me.id,
      type: 'system',
      body: sysText,
    });

    broadcastToUsers([me.id, ...uniqueMembers], {
      type: 'conversation:updated',
      conversationId: conv.id,
    });

    const list = await listConversationsForUser(me.id);
    res.status(201).json({ conversation: list.find((c) => c.id === conv.id) });
  } catch (err) {
    console.error('POST /api/conversations/group error:', err);
    res.status(500).json({ error: 'Failed to create group' });
  }
});

app.get('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not a member of this conversation' });
      return;
    }
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, convId)).limit(1);
    const memberRows = await db
      .select({
        member: conversationMembers,
        user: users,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(eq(conversationMembers.conversationId, convId));

    res.json({
      conversation: conv,
      members: memberRows.map((r) => ({
        userId: r.user.id,
        displayName: r.user.displayName,
        username: r.user.username,
        avatarUrl: r.user.avatarUrl,
        bio: r.user.bio,
        role: r.member.role,
        status: r.member.status,
        isOnline: r.user.isOnline,
        lastSeenAt: r.user.lastSeenAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    console.error('GET /api/conversations/:id error:', err);
    res.status(500).json({ error: 'Failed to load conversation info' });
  }
});

app.patch('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    avatarUrl: z.string().max(10_000_000).nullable().optional(),
    requireApproval: z.boolean().optional(),
    announcementOnly: z.boolean().optional(),
    disappearingSeconds: z.number().int().min(0).max(60 * 60 * 24 * 90).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !isSafeMediaUrl(parsed.data.avatarUrl)) {
    res.status(400).json({ error: 'Invalid update payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, convId)).limit(1);
    if (conv && conv.type !== 'direct' && member.role === 'member') {
      res.status(403).json({ error: 'Only admins can edit group details' });
      return;
    }
    const updates: Partial<typeof conversations.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.description !== undefined) updates.description = parsed.data.description;
    if (parsed.data.avatarUrl !== undefined) updates.avatarUrl = parsed.data.avatarUrl;
    if (parsed.data.requireApproval !== undefined) updates.requireApproval = parsed.data.requireApproval;
    if (parsed.data.announcementOnly !== undefined) updates.announcementOnly = parsed.data.announcementOnly;
    if (parsed.data.disappearingSeconds !== undefined) {
      updates.disappearingSeconds = parsed.data.disappearingSeconds || null;
    }

    const [updated] = await db
      .update(conversations)
      .set(updates)
      .where(eq(conversations.id, convId))
      .returning();

    const memberIds = await getConversationMemberIds(convId);
    broadcastToUsers(memberIds, { type: 'conversation:updated', conversationId: convId });
    res.json({ conversation: updated });
  } catch (err) {
    console.error('PATCH /api/conversations/:id error:', err);
    res.status(500).json({ error: 'Failed to update conversation' });
  }
});

app.post('/api/conversations/:id/settings', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  const schema = z.object({
    isPinned: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    isMuted: z.boolean().optional(),
    isFavorite: z.boolean().optional(),
    folder: z.string().trim().max(32).nullable().optional(),
    markUnread: z.boolean().optional(),
    clearHistory: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const updates: Partial<typeof conversationMembers.$inferInsert> = {};
    if (parsed.data.isPinned !== undefined) updates.isPinned = parsed.data.isPinned;
    if (parsed.data.isArchived !== undefined) updates.isArchived = parsed.data.isArchived;
    if (parsed.data.isMuted !== undefined) updates.isMuted = parsed.data.isMuted;
    if (parsed.data.isFavorite !== undefined) updates.isFavorite = parsed.data.isFavorite;
    if (parsed.data.folder !== undefined) updates.folder = parsed.data.folder;
    if (parsed.data.markUnread) updates.unreadCount = Math.max(1, member.unreadCount);
    if (parsed.data.clearHistory) {
      updates.clearedAt = new Date();
      updates.unreadCount = 0;
    }

    await db
      .update(conversationMembers)
      .set(updates)
      .where(eq(conversationMembers.id, member.id));

    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/conversations/:id/settings error:', err);
    res.status(500).json({ error: 'Failed to update chat settings' });
  }
});

app.post('/api/conversations/:id/members', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  const schema = z.object({ userId: z.number().int().positive() });
  const parsed = schema.safeParse(req.body);
  if (!convId || !parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member || member.role === 'member') {
      res.status(403).json({ error: 'Only admins can add members' });
      return;
    }
    await db
      .insert(conversationMembers)
      .values({
        conversationId: convId,
        userId: parsed.data.userId,
        role: 'member',
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [conversationMembers.conversationId, conversationMembers.userId],
        set: { status: 'active' },
      });
    const memberIds = await getConversationMemberIds(convId);
    broadcastToUsers(memberIds, { type: 'conversation:updated', conversationId: convId });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/conversations/:id/members error:', err);
    res.status(500).json({ error: 'Failed to add member' });
  }
});

app.patch('/api/conversations/:id/members/:userId', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  const targetUserId = parseId(req.params.userId);
  const schema = z.object({
    role: z.enum(['admin', 'member']).optional(),
    status: z.enum(['active']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!convId || !targetUserId || !parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const actor = await getMemberRecord(convId, me.id);
    if (!actor || actor.role === 'member') {
      res.status(403).json({ error: 'Only admins can manage members' });
      return;
    }
    const updates: Partial<typeof conversationMembers.$inferInsert> = {};
    if (parsed.data.role) updates.role = parsed.data.role;
    if (parsed.data.status) updates.status = parsed.data.status;
    await db
      .update(conversationMembers)
      .set(updates)
      .where(
        and(
          eq(conversationMembers.conversationId, convId),
          eq(conversationMembers.userId, targetUserId)
        )
      );
    const memberIds = await getConversationMemberIds(convId);
    broadcastToUsers([...memberIds, targetUserId], {
      type: 'conversation:updated',
      conversationId: convId,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('PATCH member error:', err);
    res.status(500).json({ error: 'Failed to update member' });
  }
});

app.delete('/api/conversations/:id/members/:userId', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  const targetUserId = parseId(req.params.userId);
  if (!convId || !targetUserId) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const actor = await getMemberRecord(convId, me.id);
    if (!actor || (me.id !== targetUserId && actor.role === 'member')) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    await db
      .delete(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, convId),
          eq(conversationMembers.userId, targetUserId)
        )
      );
    const memberIds = await getConversationMemberIds(convId);
    broadcastToUsers([...memberIds, targetUserId], {
      type: 'conversation:updated',
      conversationId: convId,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE member error:', err);
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, convId)).limit(1);
    if (conv && conv.type !== 'direct' && member.role === 'owner') {
      const memberIds = await getConversationMemberIds(convId);
      await db.delete(conversations).where(eq(conversations.id, convId));
      broadcastToUsers(memberIds, { type: 'conversation:deleted', conversationId: convId });
    } else {
      await db.delete(conversationMembers).where(eq(conversationMembers.id, member.id));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/conversations/:id error:', err);
    res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

app.post('/api/conversations/join/:inviteCode', requireAuth, async (req: AuthRequest, res) => {
  const code = req.params.inviteCode?.trim();
  if (!code) {
    res.status(400).json({ error: 'Invite code required' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.inviteCode, code))
      .limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Invite link not found' });
      return;
    }
    const status = conv.requireApproval && conv.type === 'group' ? 'pending' : 'active';
    await db
      .insert(conversationMembers)
      .values({ conversationId: conv.id, userId: me.id, role: 'member', status })
      .onConflictDoNothing();
    const memberIds = await getConversationMemberIds(conv.id);
    broadcastToUsers(memberIds, { type: 'conversation:updated', conversationId: conv.id });
    res.json({ status, conversationId: conv.id, name: conv.name });
  } catch (err) {
    console.error('POST join invite error:', err);
    res.status(500).json({ error: 'Failed to join via invite' });
  }
});

// Channels discovery & follow
app.get('/api/channels/discover', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.type, 'channel'))
      .orderBy(desc(conversations.updatedAt))
      .limit(40);
    const myMemberships = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, me.id));
    const followingSet = new Set(myMemberships.map((m) => m.conversationId));

    const followerCounts = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(
        inArray(
          conversationMembers.conversationId,
          rows.length ? rows.map((r) => r.id) : [-1]
        )
      );
    const countMap = new Map<number, number>();
    for (const f of followerCounts) {
      countMap.set(f.conversationId, (countMap.get(f.conversationId) ?? 0) + 1);
    }

    res.json({
      channels: rows.map((c) => ({
        id: c.id,
        name: c.name || 'Channel',
        description: c.description,
        avatarUrl: c.avatarUrl,
        inviteCode: c.inviteCode,
        followerCount: countMap.get(c.id) ?? 0,
        isFollowing: followingSet.has(c.id),
      })),
    });
  } catch (err) {
    console.error('GET /api/channels/discover error:', err);
    res.status(500).json({ error: 'Failed to load channels' });
  }
});

app.post('/api/channels/:id/follow', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .insert(conversationMembers)
      .values({ conversationId: convId, userId: me.id, role: 'member', status: 'active' })
      .onConflictDoNothing();
    res.json({ ok: true });
  } catch (err) {
    console.error('POST follow channel error:', err);
    res.status(500).json({ error: 'Failed to follow channel' });
  }
});

app.delete('/api/channels/:id/follow', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .delete(conversationMembers)
      .where(
        and(eq(conversationMembers.conversationId, convId), eq(conversationMembers.userId, me.id))
      );
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE follow channel error:', err);
    res.status(500).json({ error: 'Failed to unfollow channel' });
  }
});

// ------------------------------------------------------------
// 5. MESSAGES, REACTIONS, STARS, PINS, POLLS, EXPORT & SEARCH
// ------------------------------------------------------------
app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const list = await listMessagesForConversation({
      conversationId: convId,
      userId: me.id,
      limit: Number(req.query.limit) || 60,
      beforeId: req.query.beforeId ? Number(req.query.beforeId) : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    if (list === null) {
      res.status(403).json({ error: 'Not authorized for this conversation' });
      return;
    }
    res.json({ messages: list });
  } catch (err) {
    console.error('GET messages error:', err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

const sendMessageSchema = z.object({
  clientMsgId: z.string().max(80).optional(),
  type: z
    .enum(['text', 'image', 'video', 'file', 'audio', 'location', 'contact', 'poll'])
    .default('text'),
  body: z.string().max(4000).default(''),
  mediaUrl: z.string().max(10_000_000).nullable().optional(),
  mediaName: z.string().max(160).nullable().optional(),
  mediaMime: z.string().max(100).nullable().optional(),
  replyToId: z.number().int().positive().nullable().optional(),
  forwardedFromId: z.number().int().positive().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

app.post(
  '/api/conversations/:id/messages',
  requireAuth,
  rateLimit(120),
  async (req: AuthRequest, res) => {
    const convId = parseId(req.params.id);
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!convId || !parsed.success) {
      res.status(400).json({ error: 'Invalid message payload' });
      return;
    }
    if (!isSafeMediaUrl(parsed.data.mediaUrl)) {
      res.status(400).json({ error: 'Unsupported media URL' });
      return;
    }
    try {
      const me = await resolveDbUser(req);
      const member = await getMemberRecord(convId, me.id);
      if (!member || member.status !== 'active') {
        res.status(403).json({ error: 'Not a member of this conversation' });
        return;
      }

      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, convId))
        .limit(1);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }

      if (conv.announcementOnly && member.role === 'member') {
        res.status(403).json({ error: 'Only admins can post in this channel/group' });
        return;
      }

      // Enforce block list on direct messages
      const memberIds = await getConversationMemberIds(convId);
      if (conv.type === 'direct') {
        const otherId = memberIds.find((id) => id !== me.id);
        if (otherId && (await isBlockedBetween(me.id, otherId))) {
          res.status(403).json({ error: 'Messaging is unavailable because a user is blocked.' });
          return;
        }
      }

      // Idempotency guard via clientMsgId
      if (parsed.data.clientMsgId) {
        const dup = await db
          .select()
          .from(messages)
          .where(eq(messages.clientMsgId, parsed.data.clientMsgId))
          .limit(1);
        if (dup[0]) {
          res.json({
            message: {
              ...dup[0],
              senderName: me.displayName,
              senderAvatar: me.avatarUrl,
              isStarred: false,
              reactions: [],
              createdAt: dup[0].createdAt.toISOString(),
              updatedAt: dup[0].updatedAt.toISOString(),
              expiresAt: dup[0].expiresAt?.toISOString() ?? null,
            },
          });
          return;
        }
      }

      const expiresAt = conv.disappearingSeconds
        ? new Date(Date.now() + conv.disappearingSeconds * 1000)
        : null;

      const [inserted] = await db
        .insert(messages)
        .values({
          clientMsgId: parsed.data.clientMsgId || null,
          conversationId: convId,
          senderId: me.id,
          type: parsed.data.type,
          body: parsed.data.body,
          mediaUrl: parsed.data.mediaUrl || null,
          mediaName: parsed.data.mediaName || null,
          mediaMime: parsed.data.mediaMime || null,
          replyToId: parsed.data.replyToId || null,
          forwardedFromId: parsed.data.forwardedFromId || null,
          metadata: parsed.data.metadata || null,
          expiresAt,
        })
        .returning();

      await db
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, convId));

      // Increment unread count for all other active members & collect non-muted push recipients
      const otherIds = memberIds.filter((id) => id !== me.id);
      const notifyIds: number[] = [];
      if (otherIds.length > 0) {
        const otherRows = await db
          .select({
            id: conversationMembers.id,
            userId: conversationMembers.userId,
            unreadCount: conversationMembers.unreadCount,
            isMuted: conversationMembers.isMuted,
          })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, convId),
              inArray(conversationMembers.userId, otherIds)
            )
          );
        for (const row of otherRows) {
          await db
            .update(conversationMembers)
            .set({ unreadCount: row.unreadCount + 1 })
            .where(eq(conversationMembers.id, row.id));
          if (!row.isMuted) {
            notifyIds.push(row.userId);
          }
        }
      }

      const payload = {
        id: inserted.id,
        clientMsgId: inserted.clientMsgId,
        conversationId: inserted.conversationId,
        senderId: inserted.senderId,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl,
        type: inserted.type,
        body: inserted.body,
        mediaUrl: inserted.mediaUrl,
        mediaName: inserted.mediaName,
        mediaMime: inserted.mediaMime,
        replyToId: inserted.replyToId,
        forwardedFromId: inserted.forwardedFromId,
        metadata: inserted.metadata,
        isEdited: inserted.isEdited,
        isDeletedEveryone: inserted.isDeletedEveryone,
        isPinned: inserted.isPinned,
        isStarred: false,
        reactions: [],
        expiresAt: inserted.expiresAt?.toISOString() ?? null,
        createdAt: inserted.createdAt.toISOString(),
        updatedAt: inserted.updatedAt.toISOString(),
      };

      const convTitle = conv.type === 'direct' ? me.displayName : conv.name || 'Group';
      broadcastToUsers(memberIds, {
        type: 'message:new',
        conversationId: convId,
        conversationName: convTitle,
        message: payload,
      });

      if (notifyIds.length > 0) {
        const isE2ee = Boolean(
          inserted.metadata &&
            typeof inserted.metadata === 'object' &&
            (inserted.metadata as Record<string, unknown>)['e2ee']
        );
        const pushPreview = isE2ee
          ? 'Encrypted message'
          : inserted.type === 'text'
          ? inserted.body
          : `Sent a ${inserted.type}`;
        const pushTitle = conv.type === 'direct' ? me.displayName : `${me.displayName} · ${convTitle}`;
        void sendBackgroundPushToUsers(notifyIds, {
          title: pushTitle,
          body: pushPreview.slice(0, 180),
          conversationId: convId,
        });
      }

      res.status(201).json({ message: payload });
    } catch (err) {
      console.error('POST message error:', err);
      res.status(500).json({ error: 'Failed to send message' });
    }
  }
);

app.post('/api/conversations/:id/read', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(convId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const now = new Date();
    await db
      .update(conversationMembers)
      .set({ unreadCount: 0, lastReadAt: now })
      .where(eq(conversationMembers.id, member.id));

    if (me.readReceipts) {
      const memberIds = await getConversationMemberIds(convId);
      broadcastToUsers(memberIds, {
        type: 'receipt:read',
        conversationId: convId,
        userId: me.id,
        readAt: now.toISOString(),
      });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('POST read error:', err);
    res.status(500).json({ error: 'Failed to mark read' });
  }
});

app.patch('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  const schema = z.object({
    body: z.string().trim().min(1).max(4000),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!msgId || !parsed.success) {
    res.status(400).json({ error: 'Invalid edit payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg || msg.senderId !== me.id) {
      res.status(403).json({ error: 'You can only edit your own messages' });
      return;
    }
    const nextMeta = parsed.data.metadata !== undefined ? parsed.data.metadata : msg.metadata;
    const [updated] = await db
      .update(messages)
      .set({ body: parsed.data.body, metadata: nextMeta, isEdited: true, updatedAt: new Date() })
      .where(eq(messages.id, msgId))
      .returning();
    const memberIds = await getConversationMemberIds(msg.conversationId);
    broadcastToUsers(memberIds, {
      type: 'message:updated',
      conversationId: msg.conversationId,
      messageId: msgId,
      body: updated.body,
      metadata: updated.metadata,
      isEdited: true,
    });
    res.json({ ok: true, body: updated.body, metadata: updated.metadata });
  } catch (err) {
    console.error('PATCH message error:', err);
    res.status(500).json({ error: 'Failed to edit message' });
  }
});

app.delete('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
  if (!msgId) {
    res.status(400).json({ error: 'Invalid message ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    if (scope === 'everyone') {
      if (msg.senderId !== me.id && member.role === 'member') {
        res.status(403).json({ error: 'Only the sender or admin can delete for everyone' });
        return;
      }
      await db
        .update(messages)
        .set({ isDeletedEveryone: true, body: '', mediaUrl: null, updatedAt: new Date() })
        .where(eq(messages.id, msgId));
      const memberIds = await getConversationMemberIds(msg.conversationId);
      broadcastToUsers(memberIds, {
        type: 'message:deleted',
        conversationId: msg.conversationId,
        messageId: msgId,
      });
    } else {
      await db
        .insert(messageDeletions)
        .values({ messageId: msgId, userId: me.id })
        .onConflictDoNothing();
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE message error:', err);
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

app.post('/api/messages/:id/react', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  const schema = z.object({ emoji: z.string().min(1).max(16) });
  const parsed = schema.safeParse(req.body);
  if (!msgId || !parsed.success) {
    res.status(400).json({ error: 'Invalid reaction' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }

    const existing = await db
      .select()
      .from(messageReactions)
      .where(and(eq(messageReactions.messageId, msgId), eq(messageReactions.userId, me.id)))
      .limit(1);

    if (existing[0]?.emoji === parsed.data.emoji) {
      await db.delete(messageReactions).where(eq(messageReactions.id, existing[0].id));
    } else {
      await db
        .insert(messageReactions)
        .values({ messageId: msgId, userId: me.id, emoji: parsed.data.emoji })
        .onConflictDoUpdate({
          target: [messageReactions.messageId, messageReactions.userId],
          set: { emoji: parsed.data.emoji },
        });
    }

    const allReactions = await db
      .select()
      .from(messageReactions)
      .where(eq(messageReactions.messageId, msgId));
    const grouped = new Map<string, number[]>();
    for (const r of allReactions) {
      const list = grouped.get(r.emoji) ?? [];
      list.push(r.userId);
      grouped.set(r.emoji, list);
    }
    const reactions = Array.from(grouped.entries()).map(([emoji, userIds]) => ({
      emoji,
      count: userIds.length,
      userIds,
    }));

    const memberIds = await getConversationMemberIds(msg.conversationId);
    broadcastToUsers(memberIds, {
      type: 'message:reaction',
      conversationId: msg.conversationId,
      messageId: msgId,
      reactions,
    });
    res.json({ reactions });
  } catch (err) {
    console.error('POST react error:', err);
    res.status(500).json({ error: 'Failed to react' });
  }
});

app.post('/api/messages/:id/star', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  if (!msgId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const existing = await db
      .select()
      .from(starredMessages)
      .where(and(eq(starredMessages.messageId, msgId), eq(starredMessages.userId, me.id)))
      .limit(1);
    if (existing[0]) {
      await db.delete(starredMessages).where(eq(starredMessages.id, existing[0].id));
      res.json({ isStarred: false });
    } else {
      await db.insert(starredMessages).values({ messageId: msgId, userId: me.id });
      res.json({ isStarred: true });
    }
  } catch (err) {
    console.error('POST star error:', err);
    res.status(500).json({ error: 'Failed to star message' });
  }
});

app.post('/api/messages/:id/pin', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  if (!msgId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    const nextPinned = !msg.isPinned;
    await db.update(messages).set({ isPinned: nextPinned }).where(eq(messages.id, msgId));
    const memberIds = await getConversationMemberIds(msg.conversationId);
    broadcastToUsers(memberIds, {
      type: 'message:updated',
      conversationId: msg.conversationId,
      messageId: msgId,
      isPinned: nextPinned,
    });
    res.json({ isPinned: nextPinned });
  } catch (err) {
    console.error('POST pin error:', err);
    res.status(500).json({ error: 'Failed to pin message' });
  }
});

app.post('/api/messages/:id/vote', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  const schema = z.object({ optionId: z.string().min(1).max(40) });
  const parsed = schema.safeParse(req.body);
  if (!msgId || !parsed.success) {
    res.status(400).json({ error: 'Invalid vote' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg || msg.type !== 'poll' || !msg.metadata) {
      res.status(404).json({ error: 'Poll not found' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    const options = Array.isArray(msg.metadata['options'])
      ? (msg.metadata['options'] as Array<{ id: string; label: string; votes: number[] }>)
      : [];
    const nextOptions = options.map((opt) => {
      const cleaned = opt.votes.filter((uid) => uid !== me.id);
      if (opt.id === parsed.data.optionId) {
        if (!opt.votes.includes(me.id)) cleaned.push(me.id);
      }
      return { ...opt, votes: cleaned };
    });
    const nextMeta = { ...msg.metadata, options: nextOptions };
    await db
      .update(messages)
      .set({ metadata: nextMeta, updatedAt: new Date() })
      .where(eq(messages.id, msgId));

    const memberIds = await getConversationMemberIds(msg.conversationId);
    broadcastToUsers(memberIds, {
      type: 'message:updated',
      conversationId: msg.conversationId,
      messageId: msgId,
      metadata: nextMeta,
    });
    res.json({ metadata: nextMeta });
  } catch (err) {
    console.error('POST vote error:', err);
    res.status(500).json({ error: 'Failed to vote' });
  }
});

app.get('/api/messages/starred', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const list = await listStarredMessagesForUser(me.id);
    res.json({ starred: list });
  } catch (err) {
    console.error('GET /api/messages/starred error:', err);
    res.status(500).json({ error: 'Failed to load starred messages' });
  }
});

app.get('/api/search', requireAuth, async (req: AuthRequest, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) {
    res.json({ messages: [], users: [] });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const memberships = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(
        and(eq(conversationMembers.userId, me.id), eq(conversationMembers.status, 'active'))
      );
    const convIds = memberships.map((m) => m.conversationId);
    const msgMatches =
      convIds.length > 0
        ? await db
            .select({
              id: messages.id,
              conversationId: messages.conversationId,
              body: messages.body,
              createdAt: messages.createdAt,
              senderName: users.displayName,
            })
            .from(messages)
            .innerJoin(users, eq(messages.senderId, users.id))
            .where(
              and(
                inArray(messages.conversationId, convIds),
                eq(messages.isDeletedEveryone, false),
                ilike(messages.body, `%${q}%`)
              )
            )
            .orderBy(desc(messages.createdAt))
            .limit(30)
        : [];

    const userMatches = await searchUsersQuery(q, me.id);
    res.json({
      messages: msgMatches.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
      })),
      users: userMatches,
    });
  } catch (err) {
    console.error('GET /api/search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// ------------------------------------------------------------
// 6. STATUSES (24-HOUR AUTO-EXPIRY)
// ------------------------------------------------------------
app.get('/api/statuses', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const list = await listActiveStatuses(me.id);
    res.json({ statuses: list });
  } catch (err) {
    console.error('GET /api/statuses error:', err);
    res.status(500).json({ error: 'Failed to load statuses' });
  }
});

app.post('/api/statuses', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({
    type: z.enum(['text', 'image', 'video']).default('text'),
    content: z.string().max(20_000).default(''),
    mediaUrl: z.string().max(10_000_000).nullable().optional(),
    backgroundColor: z.string().max(24).optional(),
    caption: z.string().max(500).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !isSafeMediaUrl(parsed.data.mediaUrl)) {
    res.status(400).json({ error: 'Invalid status payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const [created] = await db
      .insert(statuses)
      .values({
        userId: me.id,
        type: parsed.data.type,
        content: parsed.data.content,
        mediaUrl: parsed.data.mediaUrl || null,
        backgroundColor: parsed.data.backgroundColor || '#14532d',
        caption: parsed.data.caption || null,
        expiresAt,
      })
      .returning();
    res.status(201).json({ id: created.id, expiresAt: created.expiresAt.toISOString() });
  } catch (err) {
    console.error('POST /api/statuses error:', err);
    res.status(500).json({ error: 'Failed to post status' });
  }
});

app.delete('/api/statuses/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db.delete(statuses).where(and(eq(statuses.id, id), eq(statuses.userId, me.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE status error:', err);
    res.status(500).json({ error: 'Failed to delete status' });
  }
});

app.post('/api/statuses/:id/view', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const schema = z.object({ reaction: z.string().max(16).nullable().optional() });
  const parsed = schema.safeParse(req.body || {});
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid status view' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    await db
      .insert(statusViews)
      .values({
        statusId: id,
        viewerId: me.id,
        reaction: parsed.data.reaction ?? null,
      })
      .onConflictDoUpdate({
        target: [statusViews.statusId, statusViews.viewerId],
        set: {
          reaction: parsed.data.reaction ?? null,
          viewedAt: new Date(),
        },
      });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST status view error:', err);
    res.status(500).json({ error: 'Failed to record view' });
  }
});

// ------------------------------------------------------------
// 7. CALL LOGS
// ------------------------------------------------------------
app.get('/api/calls', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const list = await listCallsForUser(me.id);
    res.json({ calls: list });
  } catch (err) {
    console.error('GET /api/calls error:', err);
    res.status(500).json({ error: 'Failed to load calls' });
  }
});

app.post('/api/calls', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    conversationId: z.number().int().positive().nullable().optional(),
    calleeId: z.number().int().positive().nullable().optional(),
    isVideo: z.boolean().default(false),
    status: z.enum(['ringing', 'answered', 'missed', 'rejected', 'ended']).default('ringing'),
    durationSeconds: z.number().int().min(0).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid call payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [created] = await db
      .insert(callLogs)
      .values({
        conversationId: parsed.data.conversationId ?? null,
        callerId: me.id,
        calleeId: parsed.data.calleeId ?? null,
        isVideo: parsed.data.isVideo,
        status: parsed.data.status,
        durationSeconds: parsed.data.durationSeconds,
      })
      .returning();
    res.status(201).json({ call: created });
  } catch (err) {
    console.error('POST /api/calls error:', err);
    res.status(500).json({ error: 'Failed to create call log' });
  }
});

app.patch('/api/calls/:id', requireAuth, async (req: AuthRequest, res) => {
  const callId = parseId(req.params.id);
  const schema = z.object({
    status: z.enum(['ringing', 'answered', 'missed', 'rejected', 'ended']).optional(),
    durationSeconds: z.number().int().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!callId || !parsed.success) {
    res.status(400).json({ error: 'Invalid call update' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [existing] = await db.select().from(callLogs).where(eq(callLogs.id, callId)).limit(1);
    if (!existing || (existing.callerId !== me.id && existing.calleeId !== me.id)) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    const [updated] = await db
      .update(callLogs)
      .set({
        status: parsed.data.status ?? existing.status,
        durationSeconds: parsed.data.durationSeconds ?? existing.durationSeconds,
      })
      .where(eq(callLogs.id, callId))
      .returning();
    res.json({ call: updated });
  } catch (err) {
    console.error('PATCH /api/calls/:id error:', err);
    res.status(500).json({ error: 'Failed to update call' });
  }
});

// ------------------------------------------------------------
// 8. SERVER-SIDE GEMINI AI ASSISTANT & MESSAGE TRANSLATION
// ------------------------------------------------------------
app.post('/api/ai/assistant', requireAuth, rateLimit(25), async (req: AuthRequest, res) => {
  const schema = z.object({
    prompt: z.string().trim().min(1).max(2000),
    history: z
      .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(2000) }))
      .max(12)
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Prompt is required' });
    return;
  }
  if (!process.env['GEMINI_API_KEY']) {
    res.status(503).json({ error: 'AI Assistant is not configured on this server.' });
    return;
  }
  try {
    const context = (parsed.data.history ?? [])
      .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
      .join('\n');
    const fullInput = context
      ? `${context}\nUser: ${parsed.data.prompt}`
      : parsed.data.prompt;

    const interaction = await geminiClient.interactions.create({
      model: 'gemini-helium',
      input: fullInput,
      system_instruction:
        'You are the helpful, concise in-app AI Assistant inside ChatHub, a modern messaging app. Respond clearly and helpfully in plain text.',
      store: false,
    });
    res.json({ reply: interaction.output_text ?? 'Sorry, I could not generate a reply.' });
  } catch (err) {
    console.error('POST /api/ai/assistant error:', err);
    res.status(502).json({ error: 'AI Assistant request failed. Please try again.' });
  }
});

app.post('/api/ai/translate', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const schema = z.object({
    text: z.string().trim().min(1).max(2000),
    targetLanguage: z.string().trim().min(2).max(40).default('English'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid translation request' });
    return;
  }
  if (!process.env['GEMINI_API_KEY']) {
    res.status(503).json({ error: 'Translation is not configured on this server.' });
    return;
  }
  try {
    const interaction = await geminiClient.interactions.create({
      model: 'gemini-helium',
      input: `Translate the following message into ${parsed.data.targetLanguage}. Return only the translated text with no quotes or preamble.\n\n${parsed.data.text}`,
      store: false,
    });
    res.json({ translation: interaction.output_text?.trim() || parsed.data.text });
  } catch (err) {
    console.error('POST /api/ai/translate error:', err);
    res.status(502).json({ error: 'Translation failed. Please try again.' });
  }
});

// ------------------------------------------------------------
// HTTP SERVER + WEBSOCKETS (REAL-TIME MESSAGING & WEBRTC SIGNALING)
// ------------------------------------------------------------
const httpServer = http.createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

wss.on('connection', async (ws, req) => {
  let authedUserId: number | null = null;
  let authedName = 'ChatHub User';

  try {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost:3000'}`);
    const token = url.searchParams.get('token');
    if (!token) {
      ws.close(4001, 'Missing auth token');
      return;
    }
    const decoded = await adminAuth.verifyIdToken(token);
    const dbUser = await getOrCreateUser({
      uid: decoded.uid,
      email: decoded.email ?? '',
      phone: typeof decoded.phone_number === 'string' ? decoded.phone_number : undefined,
      displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
      avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined,
    });
    authedUserId = dbUser.id;
    authedName = dbUser.displayName;

    const existing = userSockets.get(authedUserId) ?? new Set<WebSocket>();
    const wasOffline = existing.size === 0;
    existing.add(ws);
    userSockets.set(authedUserId, existing);

    await db
      .update(users)
      .set({ isOnline: true, lastSeenAt: new Date() })
      .where(eq(users.id, authedUserId));

    ws.send(JSON.stringify({ type: 'ws:ready', userId: authedUserId }));
    if (wasOffline) {
      broadcastPresence(authedUserId, true);
    }
  } catch (err) {
    console.error('WS auth error:', err);
    ws.close(4003, 'Unauthorized');
    return;
  }

  ws.on('message', async (raw) => {
    if (!authedUserId) return;
    try {
      const data = JSON.parse(raw.toString()) as Record<string, unknown>;
      const eventType = String(data['type'] || '');

      if (eventType === 'typing:start' || eventType === 'typing:stop') {
        const convId = Number(data['conversationId']);
        if (!Number.isInteger(convId) || convId <= 0) return;
        const memberIds = await getConversationMemberIds(convId);
        if (!memberIds.includes(authedUserId)) return;
        broadcastToUsers(
          memberIds.filter((id) => id !== authedUserId),
          {
            type: eventType,
            conversationId: convId,
            userId: authedUserId,
            userName: authedName,
          }
        );
      } else if (
        eventType === 'call:ring' ||
        eventType === 'call:offer' ||
        eventType === 'call:answer' ||
        eventType === 'call:ice' ||
        eventType === 'call:reject' ||
        eventType === 'call:hangup'
      ) {
        const toUserId = Number(data['toUserId']);
        if (!Number.isInteger(toUserId) || toUserId <= 0) return;
        if (await isBlockedBetween(authedUserId, toUserId)) return;
        sendToUser(toUserId, {
          ...data,
          fromUserId: authedUserId,
          fromName: authedName,
        });
        if (eventType === 'call:ring') {
          const isVideo = Boolean(data['isVideo']);
          void sendBackgroundPushToUsers([toUserId], {
            title: isVideo ? 'Incoming video call' : 'Incoming voice call',
            body: `${authedName} is calling you on ChatHub`,
            tag: `chathub-call-${authedUserId}`,
          });
        }
      } else if (
        eventType === 'call:group:ring' ||
        eventType === 'call:group:join' ||
        eventType === 'call:group:leave' ||
        eventType === 'call:group:offer' ||
        eventType === 'call:group:answer' ||
        eventType === 'call:group:ice'
      ) {
        const convId = Number(data['conversationId']);
        if (!Number.isInteger(convId) || convId <= 0) return;
        const memberIds = await getConversationMemberIds(convId);
        if (!memberIds.includes(authedUserId)) return;

        if (
          eventType === 'call:group:offer' ||
          eventType === 'call:group:answer' ||
          eventType === 'call:group:ice'
        ) {
          const toUserId = Number(data['toUserId']);
          if (!Number.isInteger(toUserId) || toUserId <= 0 || !memberIds.includes(toUserId)) {
            return;
          }
          if (await isBlockedBetween(authedUserId, toUserId)) return;
          sendToUser(toUserId, {
            ...data,
            conversationId: convId,
            fromUserId: authedUserId,
            fromName: authedName,
          });
        } else {
          const peerIds: number[] = [];
          for (const pid of memberIds) {
            if (pid === authedUserId) continue;
            if (!(await isBlockedBetween(authedUserId, pid))) {
              peerIds.push(pid);
            }
          }
          broadcastToUsers(peerIds, {
            ...data,
            conversationId: convId,
            fromUserId: authedUserId,
            fromName: authedName,
          });
          if (eventType === 'call:group:ring' && peerIds.length > 0) {
            const isVideo = Boolean(data['isVideo']);
            const convName =
              typeof data['conversationName'] === 'string' && data['conversationName'].trim()
                ? data['conversationName'].trim()
                : 'Group call';
            void sendBackgroundPushToUsers(peerIds, {
              title: isVideo ? `Group video call · ${convName}` : `Group voice call · ${convName}`,
              body: `${authedName} started a call`,
              conversationId: convId,
              tag: `chathub-group-call-${convId}`,
            });
          }
        }
      }
    } catch {
      // Ignore malformed client frames
    }
  });

  ws.on('close', async () => {
    if (!authedUserId) return;
    const set = userSockets.get(authedUserId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        userSockets.delete(authedUserId);
        await db
          .update(users)
          .set({ isOnline: false, lastSeenAt: new Date() })
          .where(eq(users.id, authedUserId))
          .catch(() => undefined);
        broadcastPresence(authedUserId, false);
      }
    }
  });
});

// Mount Vite middleware in development or static dist/ in production
async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ChatHub server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start ChatHub server:', err);
  process.exit(1);
});
