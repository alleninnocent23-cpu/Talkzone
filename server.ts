import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { GoogleGenAI } from '@google/genai';
import * as dotenv from 'dotenv';
import * as webPush from 'web-push';

import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  approvePairingSession,
  createPairingSession,
  inspectPendingPairing,
  isLinkedDeviceToken,
  pollPairingSession,
  revokeLinkedDeviceToken,
  revokeLinkedTokensForUser,
  verifyLinkedDeviceToken,
} from './src/lib/linkedDeviceAuth.ts';
import { db } from './src/db/index.ts';
import {
  adCampaigns,
  appConfig,
  auditLogs,
  blockedUsers,
  businessProfiles,
  callLogs,
  conversationMembers,
  conversations,
  messageDeletions,
  messageReactions,
  messages,
  paymentTransactions,
  pushSubscriptions,
  reports,
  scheduledMessages,
  starredMessages,
  statuses,
  statusViews,
  storeItems,
  subscriptions,
  userEntitlements,
  userSessions,
  users,
} from './src/db/schema.ts';
import {
  BUSINESS_PLANS,
  SUBSCRIPTION_PLANS,
  isTierAtLeast,
  type PaymentChannel,
  type PaymentProvider,
  type PaymentPurpose,
  type SubscriptionTier,
} from './src/lib/monetizationCatalog.ts';
import {
  canUserAccessStoreItem,
  fulfillVerifiedTransaction,
  getClientIp,
  getProviderConfigStatus,
  getRecentTransactionsForUser,
  getSubscriptionSummaryForUser,
  getUserOwnedItemIds,
  initializeFlutterwavePayment,
  initializePaystackPayment,
  isSafeExternalUrl,
  recordFailedTransaction,
  refundFlutterwaveTransaction,
  refundPaystackTransaction,
  resolveAuthoritativeOrder,
  revokeRefundedTransaction,
  seedDefaultStoreItems,
  syncUserMonetizationState,
  verifyFlutterwavePayment,
  verifyFlutterwaveWebhookHash,
  verifyPaystackPayment,
  verifyPaystackSignature,
  writeAuditLog,
} from './src/lib/monetization.ts';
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
const CLOUD_PROFILES_DIR = path.resolve(UPLOAD_DIR, 'profiles');
if (!fs.existsSync(CLOUD_PROFILES_DIR)) {
  fs.mkdirSync(CLOUD_PROFILES_DIR, { recursive: true });
}

// Shared Gemini client (server-only, API key injected from env)
const geminiClient = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '24mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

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
    'Content-Type, Authorization, X-File-Name, X-Link-Secret'
  );
  res.setHeader('Access-Control-Expose-Headers', 'X-File-Name, Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Simple sliding-window rate limiter per IP (with bounded map protection)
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
    if (rateBuckets.size > 20_000 && !rateBuckets.has(key)) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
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
  if (
    url.startsWith('/uploads/') ||
    url.startsWith('/assets/') ||
    url.startsWith('/src/assets/') ||
    /^\/api\/media\/profiles\/[a-f0-9-]+\.[a-z0-9]+$/i.test(url)
  ) {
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

// Safe file serving for uploaded media (with Range support for smooth mobile video streaming)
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
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  const mime = EXT_TO_MIME[ext];
  if (mime) {
    res.setHeader('Content-Type', mime);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(resolved);
});

// Safe public serving for permanent cloud profile photos & videos (with Range streaming)
const PROFILE_MEDIA_FILENAME_RE = /^[a-f0-9-]+\.[a-z0-9]+$/i;

app.get('/api/media/profiles/:filename', (req, res) => {
  const filename = path.basename(req.params.filename || '');
  if (!filename || !PROFILE_MEDIA_FILENAME_RE.test(filename)) {
    res.status(400).json({ error: 'Invalid filename' });
    return;
  }
  const resolved = path.resolve(CLOUD_PROFILES_DIR, filename);
  if (!resolved.startsWith(CLOUD_PROFILES_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Profile media not found' });
    return;
  }
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  const mime = EXT_TO_MIME[ext];
  if (mime) {
    res.setHeader('Content-Type', mime);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(resolved);
});

async function deleteOldProfileMediaIfUnused(
  oldUrl: string | null | undefined,
  excludeUserId: number
): Promise<void> {
  if (!oldUrl) return;
  const trimmed = oldUrl.trim();
  const profileMatch = trimmed.match(/^\/api\/media\/profiles\/([a-f0-9-]+\.[a-z0-9]+)$/i);
  const uploadMatch = trimmed.match(/^\/uploads\/([a-f0-9-]+\.[a-z0-9]+)$/i);
  if (!profileMatch && !uploadMatch) return;

  const isProfileDir = Boolean(profileMatch);
  const filename = path.basename((profileMatch?.[1] || uploadMatch?.[1]) as string);
  if (!filename || !PROFILE_MEDIA_FILENAME_RE.test(filename)) return;

  const baseDir = isProfileDir ? CLOUD_PROFILES_DIR : UPLOAD_DIR;
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) return;

  try {
    const [otherUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.avatarUrl, trimmed), ne(users.id, excludeUserId)))
      .limit(1);
    if (otherUser) return;

    const [convRef] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.avatarUrl, trimmed))
      .limit(1);
    if (convRef) return;

    const [msgRef] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.mediaUrl, trimmed))
      .limit(1);
    if (msgRef) return;

    if (!isProfileDir) {
      const activeStatuses = await db
        .select({ mediaUrl: statuses.mediaUrl, content: statuses.content })
        .from(statuses);
      for (const s of activeStatuses) {
        if (extractUploadFilenamesFromStatus(s).includes(filename)) return;
      }
    }

    fs.unlinkSync(resolved);
  } catch (err) {
    console.error('deleteOldProfileMediaIfUnused error:', err);
  }
}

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
            .onConflictDoNothing();

          const reread = await db
            .select()
            .from(appConfig)
            .where(inArray(appConfig.key, ['vapid_public_key', 'vapid_private_key']));
          const savedPub = reread.find((r) => r.key === 'vapid_public_key')?.value;
          const savedPriv = reread.find((r) => r.key === 'vapid_private_key')?.value;
          if (savedPub && savedPriv) {
            keys = { publicKey: savedPub, privateKey: savedPriv };
          }
        }
      }

      const contact = process.env['VAPID_SUBJECT']?.trim() || 'mailto:notifications@vibechat.app';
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

interface PushReplyClaims {
  userId: number;
  subId: number;
  convId: number;
  exp: number;
}

function signPushReplyToken(claims: PushReplyClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPushReplyToken(token: string, secret: string): PushReplyClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    if (!payload || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<PushReplyClaims>;
    if (
      typeof parsed.userId !== 'number' ||
      typeof parsed.subId !== 'number' ||
      typeof parsed.convId !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (
      !Number.isInteger(parsed.userId) ||
      !Number.isInteger(parsed.subId) ||
      !Number.isInteger(parsed.convId) ||
      parsed.userId <= 0 ||
      parsed.subId <= 0 ||
      parsed.convId <= 0 ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return parsed as PushReplyClaims;
  } catch {
    return null;
  }
}

function getPublicServerOrigin(): string {
  const candidates = [
    process.env.VIBECHAT_PUBLIC_URL,
    process.env.APP_URL,
    'https://chathubapp.ai.studio',
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
  }
  return 'https://chathubapp.ai.studio';
}

function resolvePushAvatarUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /\.(mp4|webm|mov|m4v|3gp|mkv|ogg|ogv)(\?|#|$)/i.test(trimmed)) {
    return null;
  }
  if (
    trimmed.startsWith('/api/media/profiles/') ||
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/assets/')
  ) {
    return `${getPublicServerOrigin()}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // ignore unsafe url
  }
  return null;
}

function generatePushQuickReplies(
  body: string,
  type: string,
  isE2ee: boolean
): string[] {
  const msgType = (type || 'text').toLowerCase();
  if (msgType === 'image') return ['Nice photo!', 'Looks great!', 'Love this!'];
  if (msgType === 'video') return ['Great video!', 'Thanks for sharing!'];
  if (msgType === 'audio') return ['Listening now', 'Got it, thanks!'];
  if (msgType === 'file') return ['Got the file!', 'Checking now'];
  if (msgType === 'location') return ['On my way!', 'See you soon!'];
  if (isE2ee) return ['Got it', 'Okay!'];

  const lower = (body || '').trim().toLowerCase();
  if (!lower) return ['Got it', 'Okay!'];
  if (/\b(how are you|how're you|how r u|what's up|wassup)\b/.test(lower)) {
    return ["I'm good, you?", 'Doing great!'];
  }
  if (/^(hi|hey|hello|yo|good morning|gm)\b/.test(lower)) {
    return ['Hey!', "Hi! What's up?"];
  }
  if (/\b(thank you|thanks|thx|ty)\b/.test(lower)) {
    return ["You're welcome!", 'Anytime!'];
  }
  if (/\b(where are you|omw|ready\?|eta)\b/.test(lower)) {
    return ['On my way!', 'Almost there!'];
  }
  if (lower.includes('?')) {
    return ['Yes!', 'Let me check'];
  }
  return ['Got it', 'Sounds good!'];
}

async function sendBackgroundPushToUsers(
  userIds: number[],
  payload: {
    title: string;
    body: string;
    conversationId?: number;
    senderName?: string;
    senderAvatar?: string | null;
    conversationName?: string;
    isGroup?: boolean;
    quickReplies?: string[];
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

    const basePayload = {
      title: payload.title,
      body: payload.body,
      conversationId: payload.conversationId ?? null,
      senderName: payload.senderName ?? null,
      senderAvatar: resolvePushAvatarUrl(payload.senderAvatar),
      conversationName: payload.conversationName ?? null,
      isGroup: Boolean(payload.isGroup),
      quickReplies: Array.isArray(payload.quickReplies)
        ? payload.quickReplies.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3)
        : [],
      tag: payload.tag || (payload.conversationId ? `vibechat-conv-${payload.conversationId}` : 'vibechat-alert'),
    };
    const replyExpiry = Date.now() + 7 * 24 * 60 * 60 * 1000;

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          const replyToken =
            payload.conversationId && payload.conversationId > 0
              ? signPushReplyToken(
                  {
                    userId: sub.userId,
                    subId: sub.id,
                    convId: payload.conversationId,
                    exp: replyExpiry,
                  },
                  keys.privateKey
                )
              : null;
          const serialized = JSON.stringify({
            ...basePayload,
            replyToken,
          });
          await webPush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            serialized,
            { TTL: 60 * 60 * 24, urgency: 'high' }
          );
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)).catch(() => {});
          } else {
            console.warn('Web push send failed:', statusCode ?? 'unknown', (err as Error)?.message);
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
  res.json({ ok: true, service: 'vibechat' });
});

// App version manifest for in-app auto-updater
const SERVER_BOOT_BUILD_ID = `boot-${Date.now().toString(36)}`;
const APP_UPDATE_NOTES = [
  'Offline-first startup keeps chats, media & encryption keys safe on your device',
  'Persistent QR phone-to-PC linking, sticker notifications & tap-to-save stickers',
  'Sticker pack sharing and WhatsApp (.wastickers) import built in',
];

function safeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : '';
}

let cachedDesktopManifest: { fetchedAt: number; data: Record<string, string> } | null = null;
async function getDesktopUpdateMeta(): Promise<Record<string, string>> {
  const winUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_WIN_URL);
  const winMsiUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_WIN_MSI_URL);
  const linuxUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_LINUX_URL);
  const linuxDebUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_LINUX_DEB_URL);
  const macUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_MAC_URL);
  const desktopVersion = (process.env.VIBECHAT_DESKTOP_VERSION || '').trim();
  const base: Record<string, string> = {
    desktopVersion,
    desktopUrl: winUrl,
    desktopWinMsiUrl: winMsiUrl,
    desktopLinuxUrl: linuxUrl,
    desktopLinuxDebUrl: linuxDebUrl,
    desktopMacUrl: macUrl,
  };
  const feedUrl = safeHttpUrl(process.env.VIBECHAT_DESKTOP_VERSION_JSON_URL);
  if (!feedUrl) return base;
  if (cachedDesktopManifest && Date.now() - cachedDesktopManifest.fetchedAt < 5 * 60 * 1000) {
    return { ...base, ...cachedDesktopManifest.data };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(feedUrl, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as Record<string, unknown>;
      const merged: Record<string, string> = {
        desktopVersion: typeof json.version === 'string' && json.version.trim() ? json.version.trim() : desktopVersion,
        desktopUrl: safeHttpUrl(json.winUrl) || winUrl,
        desktopWinMsiUrl: safeHttpUrl(json.winMsiUrl) || winMsiUrl,
        desktopLinuxUrl: safeHttpUrl(json.linuxUrl) || linuxUrl,
        desktopLinuxDebUrl: safeHttpUrl(json.linuxDebUrl) || linuxDebUrl,
        desktopMacUrl: safeHttpUrl(json.macUrl) || macUrl,
      };
      cachedDesktopManifest = { fetchedAt: Date.now(), data: merged };
      return merged;
    }
  } catch {
    // keep env fallback values if feed is temporarily unreachable
  }
  return base;
}

app.get('/api/app-version', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apkUrl = safeHttpUrl(process.env.VIBECHAT_APK_URL);
  const desktop = await getDesktopUpdateMeta();
  try {
    const distVersionPath = path.resolve(process.cwd(), 'dist', 'version.json');
    if (fs.existsSync(distVersionPath)) {
      const manifest = JSON.parse(fs.readFileSync(distVersionPath, 'utf-8')) as {
        version?: string;
        buildId?: string;
        builtAt?: string;
      };
      res.json({
        version: manifest.version || '1.0.0',
        buildId: manifest.buildId || SERVER_BOOT_BUILD_ID,
        builtAt: manifest.builtAt || new Date().toISOString(),
        apkUrl,
        ...desktop,
        notes: APP_UPDATE_NOTES,
      });
      return;
    }
  } catch {
    // fall through to startup manifest
  }
  res.json({
    version: '1.0.0',
    buildId: SERVER_BOOT_BUILD_ID,
    builtAt: new Date().toISOString(),
    apkUrl,
    ...desktop,
    notes: APP_UPDATE_NOTES,
  });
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

// Send an inline reply directly from a push notification without opening the app
app.post('/api/push/reply', rateLimit(30), async (req, res) => {
  const schema = z.object({
    replyToken: z.string().min(10).max(1024),
    body: z.string().trim().min(1).max(4000),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reply payload' });
    return;
  }
  try {
    const keys = await getOrCreateVapidKeys();
    if (!keys) {
      res.status(503).json({ error: 'Push service unavailable' });
      return;
    }
    const claims = verifyPushReplyToken(parsed.data.replyToken, keys.privateKey);
    if (!claims) {
      res.status(401).json({ error: 'Invalid or expired notification reply token' });
      return;
    }

    const [sub] = await db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.id, claims.subId),
          eq(pushSubscriptions.userId, claims.userId)
        )
      )
      .limit(1);
    if (!sub) {
      res.status(401).json({ error: 'Push subscription revoked' });
      return;
    }

    const [me] = await db
      .select()
      .from(users)
      .where(eq(users.id, claims.userId))
      .limit(1);
    if (!me) {
      res.status(401).json({ error: 'User not found' });
      return;
    }

    const member = await getMemberRecord(claims.convId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not a member of this conversation' });
      return;
    }

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, claims.convId))
      .limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    if (conv.type === 'channel' && member.role === 'member') {
      res.status(403).json({ error: 'Only channel admins can post' });
      return;
    }

    const memberIds = await getConversationMemberIds(claims.convId);
    if (conv.type === 'direct') {
      const otherId = memberIds.find((id) => id !== me.id);
      if (otherId && (await isBlockedBetween(me.id, otherId))) {
        res.status(403).json({ error: 'Messaging is unavailable because a user is blocked.' });
        return;
      }
    }

    const expiresAt = conv.disappearingSeconds
      ? new Date(Date.now() + conv.disappearingSeconds * 1000)
      : null;

    const [inserted] = await db
      .insert(messages)
      .values({
        conversationId: claims.convId,
        senderId: me.id,
        type: 'text',
        body: parsed.data.body,
        expiresAt,
      })
      .returning();

    const now = new Date();
    await db
      .update(conversations)
      .set({ updatedAt: now })
      .where(eq(conversations.id, claims.convId));

    await db
      .update(conversationMembers)
      .set({ unreadCount: 0, lastReadAt: now })
      .where(eq(conversationMembers.id, member.id));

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
            eq(conversationMembers.conversationId, claims.convId),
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
      conversationId: claims.convId,
      conversationName: convTitle,
      message: payload,
    });

    if (notifyIds.length > 0) {
      const pushTitle = conv.type === 'direct' ? me.displayName : `${me.displayName} · ${convTitle}`;
      void sendBackgroundPushToUsers(notifyIds, {
        title: pushTitle,
        body: inserted.body.slice(0, 180),
        conversationId: claims.convId,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl,
        conversationName: convTitle,
        isGroup: conv.type !== 'direct',
        quickReplies: generatePushQuickReplies(inserted.body, 'text', false),
      });
    }

    res.status(201).json({ ok: true, message: payload });
  } catch (err) {
    console.error('POST /api/push/reply error:', err);
    res.status(500).json({ error: 'Failed to send notification reply' });
  }
});

app.post('/api/push/mark-read', rateLimit(30), async (req, res) => {
  const schema = z.object({
    replyToken: z.string().min(10).max(1024),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const keys = await getOrCreateVapidKeys();
    if (!keys) {
      res.status(503).json({ error: 'Push service unavailable' });
      return;
    }
    const claims = verifyPushReplyToken(parsed.data.replyToken, keys.privateKey);
    if (!claims) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }
    const [sub] = await db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.id, claims.subId),
          eq(pushSubscriptions.userId, claims.userId)
        )
      )
      .limit(1);
    if (!sub) {
      res.status(401).json({ error: 'Subscription revoked' });
      return;
    }
    const member = await getMemberRecord(claims.convId, claims.userId);
    if (!member) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const now = new Date();
    await db
      .update(conversationMembers)
      .set({ unreadCount: 0, lastReadAt: now })
      .where(eq(conversationMembers.id, member.id));
    const memberIds = await getConversationMemberIds(claims.convId);
    broadcastToUsers(memberIds, {
      type: 'receipt:read',
      conversationId: claims.convId,
      userId: claims.userId,
      readAt: now.toISOString(),
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/push/mark-read error:', err);
    res.status(500).json({ error: 'Failed to mark read' });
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
    const synced = await syncUserMonetizationState(me.id);
    await recordSession(me.id, req.headers['user-agent'] || 'Web Browser');
    res.json({
      user: serializeSelf(synced?.user ?? me, {
        businessVerified: synced?.businessVerified ?? false,
        businessName: synced?.businessName ?? null,
      }),
    });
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
  requireMessageApproval: z.boolean().optional(),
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
    const prevAvatarUrl = me.avatarUrl;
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
    if (parsed.data.requireMessageApproval !== undefined) {
      updates.requireMessageApproval = parsed.data.requireMessageApproval;
    }
    if (parsed.data.readReceipts !== undefined) updates.readReceipts = parsed.data.readReceipts;
    if (parsed.data.theme !== undefined) updates.theme = parsed.data.theme;
    if (parsed.data.publicKeyJwk !== undefined) updates.publicKeyJwk = parsed.data.publicKeyJwk;

    const [updated] = await db.update(users).set(updates).where(eq(users.id, me.id)).returning();
    if (
      parsed.data.avatarUrl !== undefined &&
      prevAvatarUrl &&
      parsed.data.avatarUrl !== prevAvatarUrl
    ) {
      await deleteOldProfileMediaIfUnused(prevAvatarUrl, me.id);
    }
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

function summarizeUserAgent(uaRaw: string | undefined): string {
  const ua = (uaRaw || '').toLowerCase();
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('chrome/') && !ua.includes('edg/')
    ? 'Chrome'
    : ua.includes('firefox/')
    ? 'Firefox'
    : ua.includes('safari/') && !ua.includes('chrome/')
    ? 'Safari'
    : 'Browser';
  const os = ua.includes('android')
    ? 'Android'
    : ua.includes('iphone') || ua.includes('ipad')
    ? 'iPhone/iPad'
    : ua.includes('windows')
    ? 'Windows'
    : ua.includes('mac os')
    ? 'Mac'
    : ua.includes('linux')
    ? 'Linux'
    : 'Device';
  return `${browser} on ${os}`;
}

app.get('/api/me/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const deviceLabel = summarizeUserAgent(
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
    );
    const existing = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.userId, me.id))
      .orderBy(desc(userSessions.lastActiveAt))
      .limit(20);

    let isNewDeviceAlert = false;
    const match = existing.find((s) => s.deviceLabel === deviceLabel);
    const now = new Date();
    if (match) {
      await db
        .update(userSessions)
        .set({ lastActiveAt: now })
        .where(eq(userSessions.id, match.id));
    } else {
      isNewDeviceAlert = existing.length > 0;
      await db.insert(userSessions).values({
        userId: me.id,
        deviceLabel,
        lastActiveAt: now,
        createdAt: now,
      });
    }

    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.userId, me.id))
      .orderBy(desc(userSessions.lastActiveAt))
      .limit(20);

    res.json({
      currentDeviceLabel: deviceLabel,
      isNewDeviceAlert,
      sessions: rows.map((s) => ({
        id: s.id,
        deviceLabel: s.deviceLabel,
        lastActiveAt: s.lastActiveAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        isCurrent: s.deviceLabel === deviceLabel,
      })),
    });
  } catch (err) {
    console.error('GET /api/me/sessions error:', err);
    res.status(500).json({ error: 'Failed to load sessions' });
  }
});

app.delete('/api/me/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const deviceLabel = summarizeUserAgent(
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
    );
    await db
      .delete(userSessions)
      .where(and(eq(userSessions.userId, me.id), ne(userSessions.deviceLabel, deviceLabel)));
    await revokeLinkedTokensForUser(me.id, { keepDeviceLabel: deviceLabel });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me/sessions (all others) error:', err);
    res.status(500).json({ error: 'Failed to remove other sessions' });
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
    const [existingSession] = await db
      .select({ id: userSessions.id, deviceLabel: userSessions.deviceLabel })
      .from(userSessions)
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, me.id)))
      .limit(1);
    await db
      .delete(userSessions)
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, me.id)));
    if (existingSession?.deviceLabel) {
      await revokeLinkedTokensForUser(me.id, { onlyDeviceLabel: existingSession.deviceLabel });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me/sessions error:', err);
    res.status(500).json({ error: 'Failed to remove session' });
  }
});

// QR account linking (Desktop QR code <-> Phone scanner)
app.post('/api/auth/link/start', rateLimit(20), async (req, res) => {
  try {
    const bodyLabel =
      typeof req.body?.deviceLabel === 'string' ? req.body.deviceLabel.trim().slice(0, 100) : '';
    const uaLabel = summarizeUserAgent(
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
    );
    const session = await createPairingSession(bodyLabel || uaLabel || 'VibeChat Desktop');
    res.status(201).json(session);
  } catch (err) {
    console.error('POST /api/auth/link/start error:', err);
    res.status(500).json({ error: 'Failed to start device link session' });
  }
});

app.get('/api/auth/link/status', rateLimit(120), async (req, res) => {
  try {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    const pollSecret =
      typeof req.headers['x-link-secret'] === 'string' ? req.headers['x-link-secret'].trim() : '';
    if (!sessionId || !pollSecret) {
      res.status(400).json({ error: 'Missing sessionId or X-Link-Secret' });
      return;
    }
    const result = await pollPairingSession(sessionId, pollSecret);
    res.json(result);
  } catch (err) {
    console.error('GET /api/auth/link/status error:', err);
    res.status(500).json({ error: 'Failed to check link status' });
  }
});

app.post('/api/auth/link/inspect', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  try {
    const qrPayload = typeof req.body?.qrPayload === 'string' ? req.body.qrPayload.trim() : '';
    const pairingCode = typeof req.body?.pairingCode === 'string' ? req.body.pairingCode.trim() : '';
    if (!qrPayload && !pairingCode) {
      res.status(400).json({ error: 'Provide a QR code or 6-digit pairing code' });
      return;
    }
    const info = await inspectPendingPairing({
      qrPayload: qrPayload || undefined,
      pairingCode: pairingCode || undefined,
    });
    if (!info) {
      res.status(404).json({ error: 'This link code is invalid or expired' });
      return;
    }
    res.json(info);
  } catch (err) {
    console.error('POST /api/auth/link/inspect error:', err);
    res.status(500).json({ error: 'Failed to inspect link code' });
  }
});

app.post('/api/auth/link/approve', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  try {
    const qrPayload = typeof req.body?.qrPayload === 'string' ? req.body.qrPayload.trim() : '';
    const pairingCode = typeof req.body?.pairingCode === 'string' ? req.body.pairingCode.trim() : '';
    if (!qrPayload && !pairingCode) {
      res.status(400).json({ error: 'Provide a QR code or 6-digit pairing code' });
      return;
    }
    const me = await resolveDbUser(req);
    const approved = await approvePairingSession({
      qrPayload: qrPayload || undefined,
      pairingCode: pairingCode || undefined,
      user: {
        userId: me.id,
        uid: me.uid,
        email: me.email,
        displayName: me.displayName,
        avatarUrl: me.avatarUrl ?? null,
      },
    });
    if (!approved) {
      res.status(404).json({ error: 'This link code is invalid or expired' });
      return;
    }
    const now = new Date();
    const existingRows = await db
      .select({ id: userSessions.id })
      .from(userSessions)
      .where(and(eq(userSessions.userId, me.id), eq(userSessions.deviceLabel, approved.deviceLabel)))
      .limit(1);
    if (existingRows[0]) {
      await db
        .update(userSessions)
        .set({ lastActiveAt: now })
        .where(eq(userSessions.id, existingRows[0].id));
    } else {
      await db.insert(userSessions).values({
        userId: me.id,
        deviceLabel: approved.deviceLabel,
        lastActiveAt: now,
        createdAt: now,
      });
    }
    res.json({ ok: true, deviceLabel: approved.deviceLabel });
  } catch (err) {
    console.error('POST /api/auth/link/approve error:', err);
    res.status(500).json({ error: 'Failed to link desktop device' });
  }
});

app.post('/api/auth/link/revoke', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (isLinkedDeviceToken(token)) {
      await revokeLinkedDeviceToken(token);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/link/revoke error:', err);
    res.status(500).json({ error: 'Failed to revoke linked device' });
  }
});

app.post(
  '/api/me/profile-media',
  requireAuth,
  rateLimit(20),
  express.raw({
    type: ['image/*', 'video/*', 'application/octet-stream'],
    limit: '32mb',
  }),
  async (req: AuthRequest, res) => {
    let writtenPath: string | null = null;
    try {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Empty profile media upload' });
        return;
      }

      const rawHeaderName = String(req.headers['x-file-name'] || '');
      let fileName = '';
      try {
        fileName = rawHeaderName ? decodeURIComponent(rawHeaderName).slice(0, 120) : '';
      } catch {
        fileName = rawHeaderName.slice(0, 120);
      }

      let mime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!MIME_EXT[mime] && fileName) {
        const fileExt = path.extname(fileName).replace(/^\./, '').toLowerCase();
        if (EXT_TO_MIME[fileExt]) {
          mime = EXT_TO_MIME[fileExt];
        }
      }
      const isAllowedType = mime.startsWith('image/') || mime.startsWith('video/');
      const ext = MIME_EXT[mime];
      if (!isAllowedType || !ext) {
        res.status(400).json({ error: 'Only image and video files are allowed for profile media' });
        return;
      }

      const maxBytes = mime.startsWith('video/') ? 30 * 1024 * 1024 : 12 * 1024 * 1024;
      if (buf.length > maxBytes) {
        res.status(400).json({
          error: mime.startsWith('video/')
            ? 'Profile video must be under 30 MB'
            : 'Profile photo must be under 12 MB',
        });
        return;
      }

      const me = await resolveDbUser(req);
      const prevAvatarUrl = me.avatarUrl;
      const storedName = `${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(CLOUD_PROFILES_DIR, storedName);
      if (!targetPath.startsWith(CLOUD_PROFILES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target path' });
        return;
      }

      fs.writeFileSync(targetPath, buf);
      writtenPath = targetPath;
      const url = `/api/media/profiles/${storedName}`;

      const [updated] = await db
        .update(users)
        .set({ avatarUrl: url, updatedAt: new Date() })
        .where(eq(users.id, me.id))
        .returning();
      writtenPath = null;

      if (prevAvatarUrl && prevAvatarUrl !== url) {
        await deleteOldProfileMediaIfUnused(prevAvatarUrl, me.id);
      }

      res.json({
        url,
        mime,
        fileName: fileName || storedName,
        size: buf.length,
        user: serializeSelf(updated),
      });
    } catch (err) {
      if (writtenPath && fs.existsSync(writtenPath)) {
        try {
          fs.unlinkSync(writtenPath);
        } catch {
          // ignore cleanup failure
        }
      }
      console.error('POST /api/me/profile-media error:', err);
      res.status(500).json({ error: 'Failed to save profile media to cloud storage' });
    }
  }
);

app.delete('/api/me', requireAuth, rateLimit(5), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const prevAvatarUrl = me.avatarUrl;
    await db
      .delete(appConfig)
      .where(
        inArray(appConfig.key, [
          `user:${me.id}:prefs`,
          `user:${me.id}:cloud_backup`,
          `user:${me.id}:dynamic_lock`,
          `user:${me.id}:e2ee_keyring`,
        ])
      );
    await db.delete(users).where(eq(users.id, me.id));
    if (prevAvatarUrl) {
      await deleteOldProfileMediaIfUnused(prevAvatarUrl, me.id);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me error:', err);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// ------------------------------------------------------------
// 1b. MULTI-DEVICE PREFERENCES SYNC & ENCRYPTED CLOUD BACKUP
// ------------------------------------------------------------
const userPrefsSchema = z.object({
  theme: z.enum(['dark', 'light']).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  bubbleColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  glassMode: z.enum(['liquid', 'normal']).optional(),
  globalTone: z.string().trim().max(32).optional(),
  chatSoundsEnabled: z.boolean().optional(),
  lockedChatIds: z.array(z.number().int().positive()).max(500).optional(),
  chatThemes: z
    .record(
      z.string().regex(/^\d{1,12}$/),
      z.object({
        accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        bubbleColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      })
    )
    .optional(),
  biometricEnabled: z.boolean().optional(),
  preferredLanguage: z.string().trim().min(2).max(80).optional(),
  languageSetupDone: z.boolean().optional(),
  drafts: z
    .record(z.string().regex(/^\d{1,12}$/), z.string().max(4000))
    .refine((obj) => Object.keys(obj).length <= 100, 'Too many saved drafts')
    .optional(),
});

app.get('/api/me/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const key = `user:${me.id}:prefs`;
    const [row] = await db.select().from(appConfig).where(eq(appConfig.key, key)).limit(1);
    let preferences: Record<string, unknown> = {};
    if (row?.value) {
      try {
        preferences = JSON.parse(row.value) as Record<string, unknown>;
      } catch {
        preferences = {};
      }
    }
    res.json({
      preferences,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
    });
  } catch (err) {
    console.error('GET /api/me/preferences error:', err);
    res.status(500).json({ error: 'Failed to load synced preferences' });
  }
});

app.patch('/api/me/preferences', requireAuth, rateLimit(60), async (req: AuthRequest, res) => {
  const parsed = userPrefsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preferences' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const key = `user:${me.id}:prefs`;
    const [existingRow] = await db.select().from(appConfig).where(eq(appConfig.key, key)).limit(1);
    let current: Record<string, unknown> = {};
    if (existingRow?.value) {
      try {
        current = JSON.parse(existingRow.value) as Record<string, unknown>;
      } catch {
        current = {};
      }
    }
    const merged: Record<string, unknown> = {
      ...current,
      ...parsed.data,
    };
    const serialized = JSON.stringify(merged);
    if (serialized.length > 200_000) {
      res.status(400).json({ error: 'Preferences payload too large' });
      return;
    }
    const now = new Date();
    await db
      .insert(appConfig)
      .values({ key, value: serialized, updatedAt: now })
      .onConflictDoUpdate({
        target: appConfig.key,
        set: { value: serialized, updatedAt: now },
      });

    if (parsed.data.theme && parsed.data.theme !== me.theme) {
      await db
        .update(users)
        .set({ theme: parsed.data.theme, updatedAt: now })
        .where(eq(users.id, me.id));
    }

    res.json({ preferences: merged, updatedAt: now.toISOString() });
  } catch (err) {
    console.error('PATCH /api/me/preferences error:', err);
    res.status(500).json({ error: 'Failed to save synced preferences' });
  }
});

// ------------------------------------------------------------
// 1c. DYNAMIC PER-SECOND ROTATING SECURITY LOCK (HMAC-SHA256)
// ------------------------------------------------------------
const DYNAMIC_LOCK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface DynamicLockRecord {
  enabled: boolean;
  secretHex: string;
  createdAt: string;
  rotatedAt: string;
  verifiedCount: number;
  blockedAttempts: number;
}

function deriveDynamicLockCode(secretHex: string, epochSec: number): string {
  const hmac = crypto
    .createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(`vibechat-lock-v1:${epochSec}`)
    .digest();
  const chars: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    chars.push(DYNAMIC_LOCK_ALPHABET[hmac[i]! % DYNAMIC_LOCK_ALPHABET.length]!);
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

function buildDynamicLockWindow(secretHex: string, nowSec: number): Record<string, string> {
  const windowCodes: Record<string, string> = {};
  for (let i = 0; i < 65; i += 1) {
    windowCodes[String(nowSec + i)] = deriveDynamicLockCode(secretHex, nowSec + i);
  }
  return windowCodes;
}

async function readDynamicLockRecord(userId: number): Promise<DynamicLockRecord | null> {
  const key = `user:${userId}:dynamic_lock`;
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, key)).limit(1);
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<DynamicLockRecord>;
    if (typeof parsed.secretHex !== 'string' || !/^[0-9a-f]{64}$/i.test(parsed.secretHex)) {
      return null;
    }
    return {
      enabled: Boolean(parsed.enabled),
      secretHex: parsed.secretHex,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      rotatedAt: typeof parsed.rotatedAt === 'string' ? parsed.rotatedAt : new Date().toISOString(),
      verifiedCount: typeof parsed.verifiedCount === 'number' ? parsed.verifiedCount : 0,
      blockedAttempts: typeof parsed.blockedAttempts === 'number' ? parsed.blockedAttempts : 0,
    };
  } catch {
    return null;
  }
}

async function writeDynamicLockRecord(userId: number, rec: DynamicLockRecord): Promise<void> {
  const key = `user:${userId}:dynamic_lock`;
  const serialized = JSON.stringify(rec);
  const now = new Date();
  await db
    .insert(appConfig)
    .values({ key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { value: serialized, updatedAt: now },
    });
}

function serializeDynamicLockStatus(rec: DynamicLockRecord | null) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!rec || !rec.enabled) {
    return {
      enabled: false,
      rotatedAt: rec?.rotatedAt ?? null,
      verifiedCount: rec?.verifiedCount ?? 0,
      blockedAttempts: rec?.blockedAttempts ?? 0,
      serverTimeSec: nowSec,
      windowCodes: {} as Record<string, string>,
    };
  }
  return {
    enabled: true,
    rotatedAt: rec.rotatedAt,
    verifiedCount: rec.verifiedCount,
    blockedAttempts: rec.blockedAttempts,
    serverTimeSec: nowSec,
    windowCodes: buildDynamicLockWindow(rec.secretHex, nowSec),
  };
}

app.get('/api/security/dynamic-lock', requireAuth, rateLimit(60), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    let rec = await readDynamicLockRecord(me.id);
    if (!rec) {
      const nowIso = new Date().toISOString();
      rec = {
        enabled: true,
        secretHex: crypto.randomBytes(32).toString('hex'),
        createdAt: nowIso,
        rotatedAt: nowIso,
        verifiedCount: 0,
        blockedAttempts: 0,
      };
      await writeDynamicLockRecord(me.id, rec);
    }
    res.json(serializeDynamicLockStatus(rec));
  } catch (err) {
    console.error('GET /api/security/dynamic-lock error:', err);
    res.status(500).json({ error: 'Failed to load dynamic lock status' });
  }
});

app.post('/api/security/dynamic-lock/toggle', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({ enabled: z.boolean() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid toggle payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const existing = await readDynamicLockRecord(me.id);
    const nowIso = new Date().toISOString();
    const next: DynamicLockRecord = existing
      ? {
          ...existing,
          enabled: parsed.data.enabled,
          secretHex:
            parsed.data.enabled && !existing.enabled
              ? crypto.randomBytes(32).toString('hex')
              : existing.secretHex,
          rotatedAt: parsed.data.enabled && !existing.enabled ? nowIso : existing.rotatedAt,
        }
      : {
          enabled: parsed.data.enabled,
          secretHex: crypto.randomBytes(32).toString('hex'),
          createdAt: nowIso,
          rotatedAt: nowIso,
          verifiedCount: 0,
          blockedAttempts: 0,
        };
    await writeDynamicLockRecord(me.id, next);
    res.json(serializeDynamicLockStatus(next));
  } catch (err) {
    console.error('POST /api/security/dynamic-lock/toggle error:', err);
    res.status(500).json({ error: 'Failed to update dynamic lock' });
  }
});

app.post('/api/security/dynamic-lock/reset-secret', requireAuth, rateLimit(10), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const existing = await readDynamicLockRecord(me.id);
    const nowIso = new Date().toISOString();
    const next: DynamicLockRecord = {
      enabled: existing ? existing.enabled : true,
      secretHex: crypto.randomBytes(32).toString('hex'),
      createdAt: existing?.createdAt ?? nowIso,
      rotatedAt: nowIso,
      verifiedCount: existing?.verifiedCount ?? 0,
      blockedAttempts: existing?.blockedAttempts ?? 0,
    };
    await writeDynamicLockRecord(me.id, next);
    res.json(serializeDynamicLockStatus(next));
  } catch (err) {
    console.error('POST /api/security/dynamic-lock/reset-secret error:', err);
    res.status(500).json({ error: 'Failed to rotate shield secret' });
  }
});

app.post('/api/security/dynamic-lock/verify', requireAuth, rateLimit(15), async (req: AuthRequest, res) => {
  const schema = z.object({ code: z.string().trim().min(8).max(40) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ valid: false, error: 'Enter the 16-character rotating password.' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const rec = await readDynamicLockRecord(me.id);
    if (!rec || !rec.enabled) {
      res.status(400).json({ valid: false, error: 'Dynamic rotating lock is disabled.' });
      return;
    }

    const candidate = parsed.data.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const candidateBuf = Buffer.from(candidate, 'utf8');
    const nowSec = Math.floor(Date.now() / 1000);

    let matched = false;
    for (const delta of [0, -1, 1]) {
      const expected = deriveDynamicLockCode(rec.secretHex, nowSec + delta).replace(/-/g, '');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (
        candidateBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(candidateBuf, expectedBuf)
      ) {
        matched = true;
      }
    }

    const next: DynamicLockRecord = {
      ...rec,
      verifiedCount: matched ? rec.verifiedCount + 1 : rec.verifiedCount,
      blockedAttempts: matched ? rec.blockedAttempts : rec.blockedAttempts + 1,
    };
    await writeDynamicLockRecord(me.id, next);

    res.json({
      valid: matched,
      verifiedCount: next.verifiedCount,
      blockedAttempts: next.blockedAttempts,
      error: matched ? undefined : 'Password expired or invalid — rotated automatically.',
    });
  } catch (err) {
    console.error('POST /api/security/dynamic-lock/verify error:', err);
    res.status(500).json({ valid: false, error: 'Verification failed' });
  }
});

// ------------------------------------------------------------
// 1d. CROSS-DEVICE ENCRYPTED KEYRING SYNC (AES-256-GCM at rest)
// ------------------------------------------------------------
let cachedKeyringWrapKey: Buffer | null = null;

async function getKeyringWrapKey(): Promise<Buffer> {
  if (cachedKeyringWrapKey) return cachedKeyringWrapKey;
  const envSecret = (process.env.KEYRING_WRAP_SECRET || '').trim();
  if (envSecret) {
    cachedKeyringWrapKey = crypto.createHash('sha256').update(envSecret).digest();
    return cachedKeyringWrapKey;
  }
  const dbKey = 'server:keyring_wrap_key';
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, dbKey)).limit(1);
  if (row?.value && /^[0-9a-f]{64}$/i.test(row.value)) {
    cachedKeyringWrapKey = Buffer.from(row.value, 'hex');
    return cachedKeyringWrapKey;
  }
  const generated = crypto.randomBytes(32);
  const hex = generated.toString('hex');
  await db
    .insert(appConfig)
    .values({ key: dbKey, value: hex, updatedAt: new Date() })
    .onConflictDoNothing();
  const [stored] = await db.select().from(appConfig).where(eq(appConfig.key, dbKey)).limit(1);
  if (stored?.value && /^[0-9a-f]{64}$/i.test(stored.value)) {
    cachedKeyringWrapKey = Buffer.from(stored.value, 'hex');
    return cachedKeyringWrapKey;
  }
  cachedKeyringWrapKey = generated;
  return cachedKeyringWrapKey;
}

function encryptKeyringAtRest(payloadJson: string, wrapKey: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, iv);
  const ct = Buffer.concat([cipher.update(payloadJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  });
}

function decryptKeyringAtRest(raw: string, wrapKey: Buffer): string | null {
  try {
    const parsed = JSON.parse(raw) as { v?: number; iv?: string; tag?: string; ct?: string };
    if (parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.ct) return null;
    const iv = Buffer.from(parsed.iv, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    const ct = Buffer.from(parsed.ct, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

const jwkSchema = z.object({
  kty: z.string().min(1).max(20),
  crv: z.string().min(1).max(20).optional(),
  x: z.string().min(1).max(200),
  y: z.string().min(1).max(200),
  d: z.string().min(1).max(200).optional(),
  ext: z.boolean().optional(),
  key_ops: z.array(z.string().max(32)).max(10).optional(),
});

const syncedKeyPairSchema = z.object({
  publicKeyJwk: jwkSchema,
  privateKeyJwk: jwkSchema.refine((k) => Boolean(k.d), { message: 'Missing private key component' }),
  createdAt: z.string().max(64),
});

const syncedKeyRingSchema = z.object({
  active: syncedKeyPairSchema,
  history: z.array(syncedKeyPairSchema).max(16).default([]),
});

app.get('/api/me/keyring', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const key = `user:${me.id}:e2ee_keyring`;
    const [row] = await db.select().from(appConfig).where(eq(appConfig.key, key)).limit(1);
    if (!row?.value) {
      res.json({ keyring: null, updatedAt: null });
      return;
    }
    const wrapKey = await getKeyringWrapKey();
    const decrypted = decryptKeyringAtRest(row.value, wrapKey);
    if (!decrypted) {
      res.json({ keyring: null, updatedAt: null });
      return;
    }
    const parsed = syncedKeyRingSchema.safeParse(JSON.parse(decrypted));
    if (!parsed.success) {
      res.json({ keyring: null, updatedAt: null });
      return;
    }
    res.json({ keyring: parsed.data, updatedAt: row.updatedAt?.toISOString() ?? null });
  } catch (err) {
    console.error('GET /api/me/keyring error:', err);
    res.status(500).json({ error: 'Failed to load synced encryption keys' });
  }
});

app.put('/api/me/keyring', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const parsed = syncedKeyRingSchema.safeParse(req.body?.keyring ?? req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid encryption keyring payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const wrapKey = await getKeyringWrapKey();
    const key = `user:${me.id}:e2ee_keyring`;
    const encrypted = encryptKeyringAtRest(JSON.stringify(parsed.data), wrapKey);
    const now = new Date();
    await db
      .insert(appConfig)
      .values({ key, value: encrypted, updatedAt: now })
      .onConflictDoUpdate({
        target: appConfig.key,
        set: { value: encrypted, updatedAt: now },
      });
    res.json({ ok: true, updatedAt: now.toISOString() });
  } catch (err) {
    console.error('PUT /api/me/keyring error:', err);
    res.status(500).json({ error: 'Failed to sync encryption keys' });
  }
});

const cloudBackupSchema = z.object({
  version: z.literal(1),
  salt: z.string().min(8).max(256),
  iv: z.string().min(8).max(256),
  ciphertext: z.string().min(8).max(16_000_000),
  messageCount: z.number().int().min(0).max(5_000_000),
  conversationCount: z.number().int().min(0).max(50_000),
});

app.get('/api/me/cloud-backup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const key = `user:${me.id}:cloud_backup`;
    const [row] = await db.select().from(appConfig).where(eq(appConfig.key, key)).limit(1);
    if (!row?.value) {
      res.json({ exists: false, updatedAt: null, messageCount: 0, conversationCount: 0, payload: null });
      return;
    }
    try {
      const parsed = JSON.parse(row.value) as z.infer<typeof cloudBackupSchema>;
      res.json({
        exists: true,
        updatedAt: row.updatedAt.toISOString(),
        messageCount: parsed.messageCount ?? 0,
        conversationCount: parsed.conversationCount ?? 0,
        payload: {
          version: parsed.version,
          salt: parsed.salt,
          iv: parsed.iv,
          ciphertext: parsed.ciphertext,
        },
      });
    } catch {
      res.json({ exists: false, updatedAt: null, messageCount: 0, conversationCount: 0, payload: null });
    }
  } catch (err) {
    console.error('GET /api/me/cloud-backup error:', err);
    res.status(500).json({ error: 'Failed to fetch cloud backup' });
  }
});

app.put('/api/me/cloud-backup', requireAuth, rateLimit(15), async (req: AuthRequest, res) => {
  const parsed = cloudBackupSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid encrypted backup payload' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const key = `user:${me.id}:cloud_backup`;
    const now = new Date();
    const value = JSON.stringify(parsed.data);
    await db
      .insert(appConfig)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: appConfig.key,
        set: { value, updatedAt: now },
      });
    res.json({
      ok: true,
      updatedAt: now.toISOString(),
      messageCount: parsed.data.messageCount,
      conversationCount: parsed.data.conversationCount,
    });
  } catch (err) {
    console.error('PUT /api/me/cloud-backup error:', err);
    res.status(500).json({ error: 'Failed to store encrypted cloud backup' });
  }
});

app.delete('/api/me/cloud-backup', requireAuth, rateLimit(15), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    await db.delete(appConfig).where(eq(appConfig.key, `user:${me.id}:cloud_backup`));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me/cloud-backup error:', err);
    res.status(500).json({ error: 'Failed to remove cloud backup' });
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
  'audio/opus': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/3gpp': '3gp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/3gpp': '3gp',
  'video/3gpp2': '3g2',
  'video/x-matroska': 'mkv',
  'video/mpeg': 'mpeg',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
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
  avi: 'video/x-msvideo',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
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

// Raw binary upload for large status videos and photos (up to 60 MB, no base64 bloat)
app.post(
  '/api/upload/raw',
  requireAuth,
  rateLimit(30),
  express.raw({
    type: [
      'image/*',
      'video/*',
      'audio/*',
      'application/octet-stream',
      'application/pdf',
    ],
    limit: '62mb',
  }),
  async (req: AuthRequest, res) => {
    try {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Empty upload body' });
        return;
      }
      if (buf.length > 60 * 1024 * 1024) {
        res.status(400).json({ error: 'File exceeds 60 MB limit' });
        return;
      }

      const rawHeaderName = String(req.headers['x-file-name'] || '');
      let fileName = '';
      try {
        fileName = rawHeaderName ? decodeURIComponent(rawHeaderName).slice(0, 120) : '';
      } catch {
        fileName = rawHeaderName.slice(0, 120);
      }

      let mime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!MIME_EXT[mime] && fileName) {
        const fileExt = path.extname(fileName).replace(/^\./, '').toLowerCase();
        if (EXT_TO_MIME[fileExt]) {
          mime = EXT_TO_MIME[fileExt];
        }
      }
      const ext = MIME_EXT[mime];
      if (!ext) {
        res.status(400).json({ error: 'Unsupported media file type' });
        return;
      }

      const storedName = `${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(UPLOAD_DIR, storedName);
      if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target path' });
        return;
      }
      fs.writeFileSync(targetPath, buf);
      res.json({
        url: `/uploads/${storedName}`,
        mime,
        fileName: fileName || storedName,
        size: buf.length,
      });
    } catch (err) {
      console.error('POST /api/upload/raw error:', err);
      res.status(500).json({ error: 'Media upload failed' });
    }
  }
);

// ------------------------------------------------------------
// 3b. TEMPORARY RAM-ONLY MEDIA RELAY (never stored in database)
// Shared chat images & videos are held briefly in RAM only until
// recipients download them to their phone's IndexedDB (or 15 min TTL).
// ------------------------------------------------------------
interface RelayMediaEntry {
  mediaId: string;
  conversationId: number;
  senderId: number;
  buffer?: Buffer;
  filePath?: string;
  size: number;
  mime: string;
  fileName: string;
  pendingRecipients: Set<number>;
  expiresAt: number;
  isStatus?: boolean;
}

const RELAY_DIR = path.resolve(UPLOAD_DIR, 'relay');
if (!fs.existsSync(RELAY_DIR)) {
  fs.mkdirSync(RELAY_DIR, { recursive: true });
}
const CLOUD_MEDIA_DIR = path.resolve(UPLOAD_DIR, 'cloud-media');
if (!fs.existsSync(CLOUD_MEDIA_DIR)) {
  fs.mkdirSync(CLOUD_MEDIA_DIR, { recursive: true });
}
const MAX_CLOUD_MEDIA_BYTES = 15 * 1024 * 1024;
const SAFE_MEDIA_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

function persistCloudMediaBuffer(
  mediaId: string,
  meta: { conversationId: number; senderId: number; mime: string; fileName: string; size: number },
  buffer: Buffer
): void {
  if (!SAFE_MEDIA_ID_RE.test(mediaId)) return;
  if (!(meta.mime.startsWith('audio/') || meta.mime.startsWith('image/'))) return;
  if (buffer.length > MAX_CLOUD_MEDIA_BYTES) return;
  try {
    const binPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.bin`);
    const metaPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.meta.json`);
    if (!binPath.startsWith(CLOUD_MEDIA_DIR + path.sep)) return;
    fs.writeFileSync(binPath, buffer);
    fs.writeFileSync(metaPath, JSON.stringify({ ...meta, savedAt: Date.now() }));
  } catch {
    // Non-fatal fallback
  }
}

function persistCloudMediaFromFile(
  mediaId: string,
  meta: { conversationId: number; senderId: number; mime: string; fileName: string; size: number },
  srcFilePath: string
): void {
  if (!SAFE_MEDIA_ID_RE.test(mediaId)) return;
  if (!(meta.mime.startsWith('audio/') || meta.mime.startsWith('image/'))) return;
  if (meta.size > MAX_CLOUD_MEDIA_BYTES) return;
  try {
    const binPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.bin`);
    const metaPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.meta.json`);
    if (!binPath.startsWith(CLOUD_MEDIA_DIR + path.sep)) return;
    fs.copyFileSync(srcFilePath, binPath);
    fs.writeFileSync(metaPath, JSON.stringify({ ...meta, savedAt: Date.now() }));
  } catch {
    // Non-fatal fallback
  }
}

function loadCloudMediaFallback(mediaId: string): {
  conversationId: number;
  senderId: number;
  mime: string;
  fileName: string;
  filePath: string;
} | null {
  if (!SAFE_MEDIA_ID_RE.test(mediaId)) return null;
  try {
    const binPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.bin`);
    const metaPath = path.join(CLOUD_MEDIA_DIR, `${mediaId}.meta.json`);
    if (!binPath.startsWith(CLOUD_MEDIA_DIR + path.sep)) return null;
    if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) return null;
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
      conversationId?: number;
      senderId?: number;
      mime?: string;
      fileName?: string;
    };
    if (!raw.conversationId || !raw.mime) return null;
    return {
      conversationId: raw.conversationId,
      senderId: raw.senderId ?? 0,
      mime: raw.mime,
      fileName: raw.fileName || 'media',
      filePath: binPath,
    };
  } catch {
    return null;
  }
}
const RELAY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days max for undelivered chat media; wiped immediately on ack
const STATUS_RELAY_TTL_MS = 24 * 60 * 60 * 1000; // 24h max for statuses
const RELAY_MAX_SINGLE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB max per video/file
const RELAY_MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB total temp relay cache
const mediaRelayStore = new Map<string, RelayMediaEntry>();
interface PendingChunkedRelay {
  mediaId: string;
  conversationId: number;
  senderId: number;
  mime: string;
  fileName: string;
  totalSize: number;
  partPath: string;
  bytesWritten: number;
  createdAt: number;
}
const pendingChunkedRelays = new Map<string, PendingChunkedRelay>();

function relayMetaPath(mediaId: string): string {
  return path.join(RELAY_DIR, `${mediaId}.meta.json`);
}
function relayBinPath(mediaId: string): string {
  return path.join(RELAY_DIR, `${mediaId}.bin`);
}

function removeRelayFiles(mediaId: string): void {
  try {
    const mp = relayMetaPath(mediaId);
    if (fs.existsSync(mp)) fs.unlinkSync(mp);
  } catch {
    // ignore
  }
  try {
    const bp = relayBinPath(mediaId);
    if (fs.existsSync(bp)) fs.unlinkSync(bp);
  } catch {
    // ignore
  }
}

function persistRelayEntry(entry: RelayMediaEntry, buffer: Buffer): void {
  try {
    const bp = relayBinPath(entry.mediaId);
    const mp = relayMetaPath(entry.mediaId);
    fs.writeFileSync(bp, buffer);
    fs.writeFileSync(
      mp,
      JSON.stringify({
        mediaId: entry.mediaId,
        conversationId: entry.conversationId,
        senderId: entry.senderId,
        size: buffer.length,
        mime: entry.mime,
        fileName: entry.fileName,
        pendingRecipients: Array.from(entry.pendingRecipients),
        expiresAt: entry.expiresAt,
        isStatus: Boolean(entry.isStatus),
      }),
      'utf-8'
    );
    entry.filePath = bp;
  } catch (err) {
    console.warn('Could not persist temp relay file to disk:', (err as Error)?.message);
  }
}

function loadRelayEntryFromDisk(mediaId: string): RelayMediaEntry | null {
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(mediaId)) return null;
  const existing = mediaRelayStore.get(mediaId);
  if (existing) return existing;
  try {
    const mp = relayMetaPath(mediaId);
    const bp = relayBinPath(mediaId);
    if (!fs.existsSync(mp) || !fs.existsSync(bp)) return null;
    const meta = JSON.parse(fs.readFileSync(mp, 'utf-8')) as {
      mediaId: string;
      conversationId: number;
      senderId: number;
      size: number;
      mime: string;
      fileName: string;
      pendingRecipients: number[];
      expiresAt: number;
      isStatus?: boolean;
    };
    if (!meta || meta.expiresAt <= Date.now()) {
      removeRelayFiles(mediaId);
      return null;
    }
    const entry: RelayMediaEntry = {
      mediaId: meta.mediaId,
      conversationId: meta.conversationId,
      senderId: meta.senderId,
      filePath: bp,
      size: meta.size || 0,
      mime: meta.mime,
      fileName: meta.fileName,
      pendingRecipients: new Set(Array.isArray(meta.pendingRecipients) ? meta.pendingRecipients : []),
      expiresAt: meta.expiresAt,
      isStatus: Boolean(meta.isStatus),
    };
    mediaRelayStore.set(mediaId, entry);
    return entry;
  } catch {
    return null;
  }
}

// Re-index any undelivered temporary relay files after server restart/update
try {
  if (fs.existsSync(RELAY_DIR)) {
    for (const file of fs.readdirSync(RELAY_DIR)) {
      if (file.endsWith('.meta.json')) {
        const id = file.slice(0, -'.meta.json'.length);
        loadRelayEntryFromDisk(id);
      }
    }
  }
} catch {
  // ignore
}

function pruneRelayStore() {
  const now = Date.now();
  let totalBytes = 0;
  for (const [id, entry] of mediaRelayStore.entries()) {
    if (entry.expiresAt <= now) {
      mediaRelayStore.delete(id);
      removeRelayFiles(id);
    } else {
      totalBytes += entry.size;
    }
  }
  if (totalBytes > RELAY_MAX_TOTAL_BYTES) {
    const entries = Array.from(mediaRelayStore.values()).sort(
      (a, b) => a.expiresAt - b.expiresAt
    );
    for (const entry of entries) {
      mediaRelayStore.delete(entry.mediaId);
      removeRelayFiles(entry.mediaId);
      totalBytes -= entry.size;
      if (totalBytes <= RELAY_MAX_TOTAL_BYTES) break;
    }
  }
}

setInterval(pruneRelayStore, 10 * 60 * 1000).unref();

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
    if (pendingRecipients.size > 0 || mime.startsWith('audio/')) {
      const entry: RelayMediaEntry = {
        mediaId: parsed.data.mediaId,
        conversationId: parsed.data.conversationId,
        senderId: me.id,
        size: buffer.length,
        mime,
        fileName: parsed.data.fileName || `media.${MIME_EXT[mime]}`,
        pendingRecipients,
        expiresAt: Date.now() + RELAY_TTL_MS,
      };
      persistRelayEntry(entry, buffer);
      mediaRelayStore.set(parsed.data.mediaId, entry);
      pruneRelayStore();
    }
    // Keep permanent cloud copy for voice notes & photos so they replay on any device anytime
    persistCloudMediaBuffer(
      parsed.data.mediaId,
      {
        conversationId: parsed.data.conversationId,
        senderId: me.id,
        mime,
        fileName: parsed.data.fileName || `media.${MIME_EXT[mime]}`,
        size: buffer.length,
      },
      buffer
    );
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

// Chunked binary streaming relay (supports videos/files up to 2 GB with near-zero RAM)
app.post('/api/media/relay/init', requireAuth, rateLimit(120), async (req: AuthRequest, res) => {
  const schema = z.object({
    mediaId: z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),
    conversationId: z.number().int().positive(),
    fileName: z.string().max(180).optional(),
    mime: z.string().max(120).optional(),
    totalSize: z.number().int().positive().max(RELAY_MAX_SINGLE_BYTES),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload payload or file exceeds 2 GB limit' });
    return;
  }
  const safeName = (parsed.data.fileName || 'video.mp4').slice(0, 160);
  let mime = (parsed.data.mime || '').split(';')[0].trim().toLowerCase();
  if (!MIME_EXT[mime] && safeName) {
    const fileExt = path.extname(safeName).replace(/^\./, '').toLowerCase();
    if (EXT_TO_MIME[fileExt]) {
      mime = EXT_TO_MIME[fileExt];
    }
  }
  if (!MIME_EXT[mime]) {
    if (mime.startsWith('video/')) mime = 'video/mp4';
    else if (mime.startsWith('image/')) mime = 'image/jpeg';
    else if (mime.startsWith('audio/')) mime = 'audio/mpeg';
    else mime = 'application/octet-stream';
  }
  try {
    const me = await resolveDbUser(req);
    const member = await getMemberRecord(parsed.data.conversationId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not a member of this conversation' });
      return;
    }
    const partPath = path.join(RELAY_DIR, `${parsed.data.mediaId}.bin.part`);
    if (!partPath.startsWith(RELAY_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid media ID' });
      return;
    }
    fs.writeFileSync(partPath, Buffer.alloc(0));
    pendingChunkedRelays.set(parsed.data.mediaId, {
      mediaId: parsed.data.mediaId,
      conversationId: parsed.data.conversationId,
      senderId: me.id,
      mime,
      fileName: safeName,
      totalSize: parsed.data.totalSize,
      partPath,
      bytesWritten: 0,
      createdAt: Date.now(),
    });
    res.json({ ok: true, mediaId: parsed.data.mediaId, mime });
  } catch (err) {
    console.error('POST /api/media/relay/init error:', err);
    res.status(500).json({ error: 'Could not start media upload' });
  }
});

app.put(
  '/api/media/relay/:mediaId/chunk',
  requireAuth,
  express.raw({ type: '*/*', limit: '10mb' }),
  async (req: AuthRequest, res) => {
    const mediaId = String(req.params.mediaId || '');
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(mediaId)) {
      res.status(400).json({ error: 'Invalid media ID' });
      return;
    }
    const session = pendingChunkedRelays.get(mediaId);
    if (!session) {
      res.status(404).json({ error: 'Upload session expired or not found' });
      return;
    }
    const offset = Number(req.query.offset);
    if (!Number.isInteger(offset) || offset < 0 || offset > RELAY_MAX_SINGLE_BYTES) {
      res.status(400).json({ error: 'Invalid chunk offset' });
      return;
    }
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Empty chunk body' });
      return;
    }
    if (offset + buf.length > RELAY_MAX_SINGLE_BYTES) {
      res.status(400).json({ error: 'Upload exceeds 2 GB limit' });
      return;
    }
    try {
      const me = await resolveDbUser(req);
      if (session.senderId !== me.id) {
        res.status(403).json({ error: 'Not authorized for this upload' });
        return;
      }
      const fd = fs.openSync(session.partPath, 'r+');
      try {
        fs.writeSync(fd, buf, 0, buf.length, offset);
      } finally {
        fs.closeSync(fd);
      }
      session.bytesWritten = Math.max(session.bytesWritten, offset + buf.length);
      res.json({ ok: true, offset, received: buf.length, bytesWritten: session.bytesWritten });
    } catch (err) {
      console.error('PUT /api/media/relay/chunk error:', err);
      res.status(500).json({ error: 'Failed to save video chunk' });
    }
  }
);

app.post('/api/media/relay/:mediaId/complete', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(mediaId)) {
    res.status(400).json({ error: 'Invalid media ID' });
    return;
  }
  const session = pendingChunkedRelays.get(mediaId);
  if (!session) {
    res.status(404).json({ error: 'Upload session not found' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    if (session.senderId !== me.id) {
      res.status(403).json({ error: 'Not authorized for this upload' });
      return;
    }
    if (!fs.existsSync(session.partPath)) {
      pendingChunkedRelays.delete(mediaId);
      res.status(400).json({ error: 'Upload data missing' });
      return;
    }
    const stat = fs.statSync(session.partPath);
    const finalPath = relayBinPath(mediaId);
    const mp = relayMetaPath(mediaId);
    const memberIds = await getConversationMemberIds(session.conversationId);
    const pendingRecipients = new Set(memberIds.filter((id) => id !== me.id));
    pendingChunkedRelays.delete(mediaId);

    if (pendingRecipients.size > 0) {
      fs.renameSync(session.partPath, finalPath);
      const entry: RelayMediaEntry = {
        mediaId,
        conversationId: session.conversationId,
        senderId: me.id,
        filePath: finalPath,
        size: stat.size,
        mime: session.mime,
        fileName: session.fileName,
        pendingRecipients,
        expiresAt: Date.now() + RELAY_TTL_MS,
      };
      fs.writeFileSync(
        mp,
        JSON.stringify({
          mediaId: entry.mediaId,
          conversationId: entry.conversationId,
          senderId: entry.senderId,
          size: entry.size,
          mime: entry.mime,
          fileName: entry.fileName,
          pendingRecipients: Array.from(entry.pendingRecipients),
          expiresAt: entry.expiresAt,
          isStatus: false,
        }),
        'utf-8'
      );
      mediaRelayStore.set(mediaId, entry);
      pruneRelayStore();
    } else {
      try {
        fs.unlinkSync(session.partPath);
      } catch {
        // ignore
      }
    }

    persistCloudMediaFromFile(
      mediaId,
      {
        conversationId: session.conversationId,
        senderId: me.id,
        mime: session.mime,
        fileName: session.fileName,
        size: stat.size,
      },
      finalPath
    );

    res.json({
      mediaUrl: `local:${mediaId}`,
      mime: session.mime,
      fileName: session.fileName,
      size: stat.size,
    });
  } catch (err) {
    console.error('POST /api/media/relay/complete error:', err);
    res.status(500).json({ error: 'Could not finalize upload' });
  }
});

app.get('/api/media/relay/:mediaId', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  let entry = loadRelayEntryFromDisk(mediaId);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) {
      mediaRelayStore.delete(mediaId);
      removeRelayFiles(mediaId);
    }
    const cloud = loadCloudMediaFallback(mediaId);
    if (!cloud) {
      res.status(404).json({ error: 'Media no longer cached on relay' });
      return;
    }
    try {
      const me = await resolveDbUser(req);
      const member = await getMemberRecord(cloud.conversationId, me.id);
      if (!member || member.status !== 'active') {
        res.status(403).json({ error: 'Not authorized for this media' });
        return;
      }
      const total = fs.statSync(cloud.filePath).size;
      res.setHeader('Content-Type', cloud.mime);
      res.setHeader('X-File-Name', encodeURIComponent(cloud.fileName));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');
      const range = req.headers.range;
      if (range) {
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
          if (start >= 0 && start < total && end >= start) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(cloud.filePath, { start, end }).pipe(res);
            return;
          }
        }
      }
      res.setHeader('Content-Length', String(total));
      fs.createReadStream(cloud.filePath).pipe(res);
      return;
    } catch (err) {
      console.error('GET /api/media/relay (cloud fallback) error:', err);
      res.status(500).json({ error: 'Could not retrieve cloud media' });
      return;
    }
  }
  try {
    const me = await resolveDbUser(req);
    if (!entry.isStatus) {
      const member = await getMemberRecord(entry.conversationId, me.id);
      if (!member || member.status !== 'active') {
        res.status(403).json({ error: 'Not authorized for this media' });
        return;
      }
    }

    res.setHeader('Content-Type', entry.mime);
    res.setHeader('X-File-Name', encodeURIComponent(entry.fileName));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', 'bytes');

    if (entry.buffer) {
      res.setHeader('Content-Length', String(entry.buffer.length));
      res.send(entry.buffer);
      return;
    }

    if (!entry.filePath || !fs.existsSync(entry.filePath)) {
      mediaRelayStore.delete(mediaId);
      removeRelayFiles(mediaId);
      res.status(404).json({ error: 'Media no longer cached on relay' });
      return;
    }

    const total = fs.statSync(entry.filePath).size;
    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
        if (start >= 0 && start < total && end >= start) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(entry.filePath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(entry.filePath).pipe(res);
  } catch (err) {
    console.error('GET /api/media/relay error:', err);
    res.status(500).json({ error: 'Could not retrieve relayed media' });
  }
});

app.post('/api/media/relay/:mediaId/ack', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  const entry = loadRelayEntryFromDisk(mediaId);
  if (!entry) {
    res.json({ cleared: true });
    return;
  }
  if (
    entry.isStatus ||
    entry.mime.startsWith('audio/') ||
    entry.mime.startsWith('image/')
  ) {
    // Keep status relays until 24h expiry and voice notes/photos archived so other devices can load them
    res.json({ cleared: false });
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
      removeRelayFiles(mediaId);
      res.json({ cleared: true });
      return;
    }
    // Persist updated pendingRecipients set so restarts don't forget acks
    try {
      const mp = relayMetaPath(mediaId);
      if (fs.existsSync(mp)) {
        fs.writeFileSync(
          mp,
          JSON.stringify({
            mediaId: entry.mediaId,
            conversationId: entry.conversationId,
            senderId: entry.senderId,
            size: entry.size,
            mime: entry.mime,
            fileName: entry.fileName,
            pendingRecipients: Array.from(entry.pendingRecipients),
            expiresAt: entry.expiresAt,
            isStatus: false,
          }),
          'utf-8'
        );
      }
    } catch {
      // ignore
    }
    res.json({ cleared: false, remaining: entry.pendingRecipients.size });
  } catch {
    res.status(500).json({ error: 'Ack failed' });
  }
});

// Temporary status media relay (auto-deleted after 24h; viewers cache directly on their phone)
app.post(
  '/api/statuses/relay',
  requireAuth,
  rateLimit(30),
  express.raw({
    type: ['image/*', 'video/*', 'audio/*', 'application/octet-stream'],
    limit: '16mb',
  }),
  async (req: AuthRequest, res) => {
    const mediaId = String(req.headers['x-media-id'] || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(mediaId)) {
      res.status(400).json({ error: 'Invalid status mediaId' });
      return;
    }
    const rawNameHeader = String(req.headers['x-file-name'] || 'status-media').slice(0, 160);
    let fileName = 'status-media';
    try {
      fileName = decodeURIComponent(rawNameHeader);
    } catch {
      fileName = rawNameHeader;
    }
    let mime = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!MIME_EXT[mime]) {
      const ext = path.extname(fileName).replace(/^\./, '').toLowerCase();
      if (EXT_TO_MIME[ext]) mime = EXT_TO_MIME[ext];
    }
    if (!MIME_EXT[mime]) {
      res.status(400).json({ error: 'Unsupported status media type' });
      return;
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      res.status(400).json({ error: 'Status media empty or exceeds 15 MB limit' });
      return;
    }
    try {
      const me = await resolveDbUser(req);
      const expHeader = Number(req.headers['x-expires-at'] || 0);
      const expiresAt =
        Number.isFinite(expHeader) && expHeader > Date.now()
          ? Math.min(expHeader, Date.now() + STATUS_RELAY_TTL_MS)
          : Date.now() + STATUS_RELAY_TTL_MS;
      const entry: RelayMediaEntry = {
        mediaId,
        conversationId: 0,
        senderId: me.id,
        size: buffer.length,
        mime,
        fileName,
        pendingRecipients: new Set(),
        expiresAt,
        isStatus: true,
      };
      persistRelayEntry(entry, buffer);
      mediaRelayStore.set(mediaId, entry);
      pruneRelayStore();
      res.json({
        mediaUrl: `local:${mediaId}`,
        mime,
        fileName,
        size: buffer.length,
      });
    } catch (err) {
      console.error('POST /api/statuses/relay error:', err);
      res.status(500).json({ error: 'Status relay failed' });
    }
  }
);

app.get('/api/statuses/relay/:mediaId', requireAuth, async (req: AuthRequest, res) => {
  const mediaId = String(req.params.mediaId || '');
  const entry = loadRelayEntryFromDisk(mediaId);
  if (!entry || !entry.isStatus || entry.expiresAt <= Date.now()) {
    if (entry && entry.expiresAt <= Date.now()) {
      mediaRelayStore.delete(mediaId);
      removeRelayFiles(mediaId);
    }
    res.status(404).json({ error: 'Status media expired or unavailable' });
    return;
  }
  try {
    const buf =
      entry.buffer ||
      (entry.filePath && fs.existsSync(entry.filePath) ? fs.readFileSync(entry.filePath) : null);
    if (!buf) {
      mediaRelayStore.delete(mediaId);
      removeRelayFiles(mediaId);
      res.status(404).json({ error: 'Status media expired or unavailable' });
      return;
    }
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('X-File-Name', encodeURIComponent(entry.fileName));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  } catch (err) {
    console.error('GET /api/statuses/relay error:', err);
    res.status(500).json({ error: 'Could not retrieve status media' });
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

app.post('/api/conversations/saved', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const existingRows = await db
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(
        conversationMembers,
        eq(conversationMembers.conversationId, conversations.id)
      )
      .where(
        and(
          eq(conversationMembers.userId, me.id),
          eq(conversationMembers.status, 'active'),
          eq(conversations.type, 'group'),
          eq(conversations.name, 'Saved Messages')
        )
      )
      .limit(10);

    for (const row of existingRows) {
      const members = await getConversationMemberIds(row.id);
      if (members.length === 1 && members[0] === me.id) {
        const list = await listConversationsForUser(me.id);
        const found = list.find((c) => c.id === row.id);
        if (found) {
          res.json({ conversation: found });
          return;
        }
      }
    }

    const [created] = await db
      .insert(conversations)
      .values({
        type: 'group',
        name: 'Saved Messages',
        description: 'Your private space for notes, pasted .txt files, voice memos & photos.',
        createdById: me.id,
        inviteCode: crypto.randomBytes(6).toString('hex'),
      })
      .returning();

    await db.insert(conversationMembers).values({
      conversationId: created.id,
      userId: me.id,
      role: 'admin',
      status: 'active',
    });

    const list = await listConversationsForUser(me.id);
    const summary = list.find((c) => c.id === created.id);
    res.status(201).json({ conversation: summary });
  } catch (err) {
    console.error('POST /api/conversations/saved error:', err);
    res.status(500).json({ error: 'Could not open Saved Messages' });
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

    const needsApproval = Boolean(targetUser[0].requireMessageApproval);

    const [conv] = await db
      .insert(conversations)
      .values({
        type: 'direct',
        createdById: me.id,
        requireApproval: needsApproval,
        requestStatus: needsApproval ? 'pending' : 'accepted',
        requestedById: needsApproval ? me.id : null,
      })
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

app.post('/api/conversations/:id/request-respond', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  const schema = z.object({ action: z.enum(['accept', 'decline']) });
  const parsed = schema.safeParse(req.body);
  if (!convId || !parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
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
    if (!conv || conv.type !== 'direct') {
      res.status(404).json({ error: 'Direct message request not found' });
      return;
    }
    if (conv.requestedById === me.id) {
      res.status(403).json({ error: 'Only the recipient can accept or decline this message request.' });
      return;
    }
    if (conv.requestStatus === 'accepted') {
      res.json({ ok: true, requestStatus: 'accepted' });
      return;
    }

    const nextStatus = parsed.data.action === 'accept' ? 'accepted' : 'declined';
    await db
      .update(conversations)
      .set({
        requestStatus: nextStatus,
        requireApproval: nextStatus === 'accepted' ? false : conv.requireApproval,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, convId));

    const memberIds = await getConversationMemberIds(convId);
    broadcastToUsers(memberIds, { type: 'conversation:updated', conversationId: convId });
    res.json({ ok: true, requestStatus: nextStatus });
  } catch (err) {
    console.error('POST /api/conversations/:id/request-respond error:', err);
    res.status(500).json({ error: 'Failed to update message request' });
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
    category: z.string().trim().max(40).optional(),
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

    if (parsed.data.type === 'channel') {
      const channelMeta = JSON.stringify({
        category: parsed.data.category || 'Creator',
        verified: true,
      });
      await db
        .insert(appConfig)
        .values({
          key: `channel_meta:${conv.id}`,
          value: channelMeta,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: appConfig.key,
          set: { value: channelMeta, updatedAt: new Date() },
        });
    }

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
      reason: 'group_created',
      actorId: me.id,
      actorName: me.displayName,
      actorAvatar: me.avatarUrl,
      conversationName: conv.name || 'Group',
    });
    if (uniqueMembers.length > 0) {
      void sendBackgroundPushToUsers(uniqueMembers, {
        title: conv.name || 'New group',
        body: sysText,
        conversationId: conv.id,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl || conv.avatarUrl || null,
        conversationName: conv.name || 'Group',
        isGroup: true,
        tag: `vibechat-group-add-${conv.id}`,
      });
    }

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
    const [convMeta] = await db
      .select({ name: conversations.name, avatarUrl: conversations.avatarUrl })
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    broadcastToUsers(memberIds, {
      type: 'conversation:updated',
      conversationId: convId,
      reason: 'member_added',
      addedUserId: parsed.data.userId,
      actorId: me.id,
      actorName: me.displayName,
      actorAvatar: me.avatarUrl,
      conversationName: convMeta?.name || 'Group',
    });
    if (parsed.data.userId !== me.id) {
      void sendBackgroundPushToUsers([parsed.data.userId], {
        title: convMeta?.name || 'Added to group',
        body: `${me.displayName} added you to ${convMeta?.name || 'a group'}`,
        conversationId: convId,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl || convMeta?.avatarUrl || null,
        conversationName: convMeta?.name || 'Group',
        isGroup: true,
        tag: `vibechat-group-add-${convId}`,
      });
    }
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

// Channels discovery, preview & follow
app.get('/api/channels/discover', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.type, 'channel'))
      .orderBy(desc(conversations.updatedAt))
      .limit(60);

    const filteredRows = q
      ? rows.filter(
          (c) =>
            (c.name || '').toLowerCase().includes(q) ||
            (c.description || '').toLowerCase().includes(q)
        )
      : rows;

    const channelIds = filteredRows.length ? filteredRows.map((r) => r.id) : [-1];
    const myMemberships = await db
      .select({
        conversationId: conversationMembers.conversationId,
        role: conversationMembers.role,
      })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, me.id));
    const followingSet = new Set(myMemberships.map((m) => m.conversationId));
    const ownerSet = new Set(
      myMemberships.filter((m) => m.role === 'owner' || m.role === 'admin').map((m) => m.conversationId)
    );

    const followerCounts = await db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(inArray(conversationMembers.conversationId, channelIds));
    const countMap = new Map<number, number>();
    for (const f of followerCounts) {
      countMap.set(f.conversationId, (countMap.get(f.conversationId) ?? 0) + 1);
    }

    const creatorIds = Array.from(
      new Set(filteredRows.map((r) => r.createdById).filter((id): id is number => Boolean(id)))
    );
    const creatorRows = creatorIds.length
      ? await db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(inArray(users.id, creatorIds))
      : [];
    const creatorMap = new Map(creatorRows.map((u) => [u.id, u.displayName]));

    const metaKeys = filteredRows.map((r) => `channel_meta:${r.id}`);
    const metaRows = metaKeys.length
      ? await db.select().from(appConfig).where(inArray(appConfig.key, metaKeys))
      : [];
    const metaMap = new Map<number, { category?: string; verified?: boolean }>();
    for (const mr of metaRows) {
      const idNum = Number(mr.key.replace('channel_meta:', ''));
      if (idNum) {
        try {
          metaMap.set(idNum, JSON.parse(mr.value) as { category?: string; verified?: boolean });
        } catch {
          // ignore
        }
      }
    }

    const recentMsgs = filteredRows.length
      ? await db
          .select({
            conversationId: messages.conversationId,
            body: messages.body,
            type: messages.type,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(
            and(
              inArray(messages.conversationId, channelIds),
              eq(messages.isDeletedEveryone, false),
              ne(messages.type, 'system')
            )
          )
          .orderBy(desc(messages.createdAt))
          .limit(120)
      : [];
    const latestPostMap = new Map<number, { body: string; createdAt: string }>();
    for (const rm of recentMsgs) {
      if (!latestPostMap.has(rm.conversationId)) {
        const previewText =
          rm.body?.trim() || (rm.type === 'image' ? 'Photo' : rm.type === 'video' ? 'Video' : 'Update');
        latestPostMap.set(rm.conversationId, {
          body: previewText,
          createdAt: rm.createdAt.toISOString(),
        });
      }
    }

    res.json({
      channels: filteredRows.map((c) => {
        const meta = metaMap.get(c.id);
        const latest = latestPostMap.get(c.id);
        return {
          id: c.id,
          name: c.name || 'Channel',
          description: c.description,
          avatarUrl: c.avatarUrl,
          inviteCode: c.inviteCode,
          category: meta?.category || 'Creator',
          verified: meta?.verified ?? true,
          creatorName: c.createdById ? creatorMap.get(c.createdById) || null : null,
          latestPostBody: latest?.body ?? null,
          latestPostAt: latest?.createdAt ?? null,
          followerCount: countMap.get(c.id) ?? 0,
          isFollowing: followingSet.has(c.id),
          isOwner: ownerSet.has(c.id) || c.createdById === me.id,
        };
      }),
    });
  } catch (err) {
    console.error('GET /api/channels/discover error:', err);
    res.status(500).json({ error: 'Failed to load channels' });
  }
});

app.get('/api/channels/:id/preview', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, convId), eq(conversations.type, 'channel')))
      .limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const posts = await db
      .select({
        id: messages.id,
        type: messages.type,
        body: messages.body,
        mediaUrl: messages.mediaUrl,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, convId),
          eq(messages.isDeletedEveryone, false),
          ne(messages.type, 'system')
        )
      )
      .orderBy(desc(messages.createdAt))
      .limit(12);
    res.json({
      channel: {
        id: conv.id,
        name: conv.name || 'Channel',
        description: conv.description,
        avatarUrl: conv.avatarUrl,
      },
      posts: posts.reverse().map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/channels/:id/preview error:', err);
    res.status(500).json({ error: 'Failed to preview channel' });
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
    broadcastToUsers([me.id], { type: 'conversation:updated', conversationId: convId });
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
    broadcastToUsers([me.id], { type: 'conversation:updated', conversationId: convId });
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
    .enum(['text', 'image', 'video', 'file', 'audio', 'location', 'contact', 'poll', 'event'])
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

      // Enforce block list and message-request approval on direct messages
      const memberIds = await getConversationMemberIds(convId);
      if (conv.type === 'direct') {
        const otherId = memberIds.find((id) => id !== me.id);
        if (otherId && (await isBlockedBetween(me.id, otherId))) {
          res.status(403).json({ error: 'Messaging is unavailable because a user is blocked.' });
          return;
        }
        if (conv.requestStatus === 'declined') {
          res.status(403).json({ error: 'This message request was declined.' });
          return;
        }
        if (conv.requestStatus === 'pending') {
          if (conv.requestedById === me.id) {
            const existingNonSys = await db
              .select({ id: messages.id })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, convId),
                  eq(messages.senderId, me.id),
                  ne(messages.type, 'system')
                )
              )
              .limit(1);
            if (existingNonSys.length > 0) {
              res.status(403).json({
                error: 'Waiting for this user to agree and accept your message request.',
              });
              return;
            }
          } else {
            res.status(403).json({
              error: 'Please agree and accept this message request before replying.',
            });
            return;
          }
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
        const isStickerMsg = Boolean(
          inserted.metadata &&
            typeof inserted.metadata === 'object' &&
            (inserted.metadata as Record<string, unknown>)['isSticker']
        );
        const pushPreview = isE2ee
          ? 'Encrypted message'
          : isStickerMsg
          ? 'Sent a sticker'
          : inserted.type === 'text'
          ? inserted.body
          : `Sent a ${inserted.type}`;
        const pushTitle = conv.type === 'direct' ? me.displayName : `${me.displayName} · ${convTitle}`;
        void sendBackgroundPushToUsers(notifyIds, {
          title: pushTitle,
          body: pushPreview.slice(0, 180),
          conversationId: convId,
          senderName: me.displayName,
          senderAvatar: me.avatarUrl,
          conversationName: convTitle,
          isGroup: conv.type !== 'direct',
          quickReplies: generatePushQuickReplies(inserted.body, inserted.type, isE2ee),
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

    const removed = existing[0]?.emoji === parsed.data.emoji;
    if (removed) {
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
      reactorId: me.id,
      reactorName: me.displayName,
      reactorAvatar: me.avatarUrl,
      emoji: removed ? null : parsed.data.emoji,
      targetSenderId: msg.senderId,
    });
    if (!removed && parsed.data.emoji && msg.senderId !== me.id && memberIds.includes(msg.senderId)) {
      void sendBackgroundPushToUsers([msg.senderId], {
        title: me.displayName,
        body: `Reacted ${parsed.data.emoji} to your message`,
        conversationId: msg.conversationId,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl,
        tag: `vibechat-react-${msgId}`,
      });
    }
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
      actorId: me.id,
      actorName: me.displayName,
      actorAvatar: me.avatarUrl,
    });
    if (nextPinned) {
      const notifyIds = memberIds.filter((id) => id !== me.id);
      if (notifyIds.length > 0) {
        void sendBackgroundPushToUsers(notifyIds, {
          title: me.displayName,
          body: 'Pinned a message in the chat',
          conversationId: msg.conversationId,
          senderName: me.displayName,
          senderAvatar: me.avatarUrl,
          tag: `vibechat-pin-${msg.conversationId}`,
        });
      }
    }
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

app.post('/api/messages/:id/rsvp', requireAuth, async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  const schema = z.object({ status: z.enum(['going', 'maybe', 'cantGo']) });
  const parsed = schema.safeParse(req.body);
  if (!msgId || !parsed.success) {
    res.status(400).json({ error: 'Invalid RSVP' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg || msg.type !== 'event' || !msg.metadata) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    const rawRsvps = (msg.metadata['rsvps'] as Record<string, unknown> | undefined) || {};
    const toNumArr = (v: unknown): number[] =>
      Array.isArray(v) ? Array.from(new Set(v.map(Number).filter(Number.isFinite))) : [];

    const going = toNumArr(rawRsvps['going']);
    const maybe = toNumArr(rawRsvps['maybe']);
    const cantGo = toNumArr(rawRsvps['cantGo']);

    const selected = parsed.data.status;
    const wasSelected =
      (selected === 'going' && going.includes(me.id)) ||
      (selected === 'maybe' && maybe.includes(me.id)) ||
      (selected === 'cantGo' && cantGo.includes(me.id));

    const nextRsvps = {
      going: going.filter((id) => id !== me.id),
      maybe: maybe.filter((id) => id !== me.id),
      cantGo: cantGo.filter((id) => id !== me.id),
    };
    if (!wasSelected) {
      nextRsvps[selected].push(me.id);
    }

    const nextMeta = { ...msg.metadata, rsvps: nextRsvps };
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
    console.error('POST rsvp error:', err);
    res.status(500).json({ error: 'Failed to update RSVP' });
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

// ---------- View-once media consumption ----------

app.post('/api/messages/:id/view-once', requireAuth, rateLimit(60), async (req: AuthRequest, res) => {
  const msgId = parseId(req.params.id);
  if (!msgId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg || (msg.type !== 'image' && msg.type !== 'video')) {
      res.status(404).json({ error: 'View-once media not found' });
      return;
    }
    const meta = (msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : {}) as Record<
      string,
      unknown
    >;
    if (!meta['viewOnce']) {
      res.status(400).json({ error: 'Not a view-once message' });
      return;
    }
    const member = await getMemberRecord(msg.conversationId, me.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }

    // Sender viewing their own bubble does not consume the recipient's view
    if (msg.senderId === me.id) {
      res.json({ metadata: meta, opened: Boolean(meta['opened']) });
      return;
    }

    const prevViewed = Array.isArray(meta['viewedBy'])
      ? (meta['viewedBy'] as unknown[]).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
      : [];
    const nextViewed = prevViewed.includes(me.id) ? prevViewed : [...prevViewed, me.id];

    const memberIds = await getConversationMemberIds(msg.conversationId);
    const recipientIds = memberIds.filter((id) => id !== msg.senderId);
    const allOpened = recipientIds.length > 0 && recipientIds.every((id) => nextViewed.includes(id));

    const nextMeta: Record<string, unknown> = {
      ...meta,
      viewOnce: true,
      viewedBy: nextViewed,
      opened: allOpened,
      openedAt: allOpened ? new Date().toISOString() : meta['openedAt'] ?? null,
    };

    const nextMediaUrl = allOpened ? null : msg.mediaUrl;

    await db
      .update(messages)
      .set({
        metadata: nextMeta,
        mediaUrl: nextMediaUrl,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, msgId));

    broadcastToUsers(memberIds, {
      type: 'message:updated',
      conversationId: msg.conversationId,
      messageId: msgId,
      metadata: nextMeta,
      mediaUrl: nextMediaUrl,
    });

    res.json({ metadata: nextMeta, opened: allOpened, mediaUrl: nextMediaUrl });
  } catch (err) {
    console.error('POST /api/messages/:id/view-once error:', err);
    res.status(500).json({ error: 'Failed to mark view-once media opened' });
  }
});

// ---------- Scheduled messages ----------

app.get('/api/conversations/:id/scheduled', requireAuth, async (req: AuthRequest, res) => {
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
    const rows = await db
      .select()
      .from(scheduledMessages)
      .where(
        and(
          eq(scheduledMessages.conversationId, convId),
          eq(scheduledMessages.senderId, me.id),
          eq(scheduledMessages.status, 'pending')
        )
      )
      .orderBy(asc(scheduledMessages.sendAt));

    res.json({
      scheduled: rows.map((r) => ({
        id: r.id,
        conversationId: r.conversationId,
        type: r.type,
        body: r.body,
        metadata: r.metadata,
        sendAt: r.sendAt.toISOString(),
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET scheduled messages error:', err);
    res.status(500).json({ error: 'Failed to load scheduled messages' });
  }
});

const scheduleMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  sendAt: z.string().datetime({ offset: true }).or(z.string().min(10).max(40)),
  type: z.enum(['text']).default('text'),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

app.post(
  '/api/conversations/:id/scheduled',
  requireAuth,
  rateLimit(40),
  async (req: AuthRequest, res) => {
    const convId = parseId(req.params.id);
    const parsed = scheduleMessageSchema.safeParse(req.body);
    if (!convId || !parsed.success) {
      res.status(400).json({ error: 'Invalid scheduled message payload' });
      return;
    }
    const sendDate = new Date(parsed.data.sendAt);
    if (Number.isNaN(sendDate.getTime())) {
      res.status(400).json({ error: 'Invalid schedule date' });
      return;
    }
    const now = Date.now();
    if (sendDate.getTime() < now + 20_000) {
      res.status(400).json({ error: 'Schedule time must be at least 20 seconds in the future' });
      return;
    }
    if (sendDate.getTime() > now + 365 * 24 * 60 * 60 * 1000) {
      res.status(400).json({ error: 'Schedule time must be within 1 year' });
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

      const [inserted] = await db
        .insert(scheduledMessages)
        .values({
          conversationId: convId,
          senderId: me.id,
          type: 'text',
          body: parsed.data.body,
          metadata: parsed.data.metadata || null,
          sendAt: sendDate,
          status: 'pending',
        })
        .returning();

      res.status(201).json({
        scheduled: {
          id: inserted.id,
          conversationId: inserted.conversationId,
          type: inserted.type,
          body: inserted.body,
          metadata: inserted.metadata,
          sendAt: inserted.sendAt.toISOString(),
          status: inserted.status,
          createdAt: inserted.createdAt.toISOString(),
        },
      });
    } catch (err) {
      console.error('POST scheduled message error:', err);
      res.status(500).json({ error: 'Failed to schedule message' });
    }
  }
);

app.delete('/api/scheduled/:id', requireAuth, async (req: AuthRequest, res) => {
  const schedId = parseId(req.params.id);
  if (!schedId) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [existing] = await db
      .select()
      .from(scheduledMessages)
      .where(eq(scheduledMessages.id, schedId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Scheduled message not found' });
      return;
    }
    if (existing.senderId !== me.id) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    await db.delete(scheduledMessages).where(eq(scheduledMessages.id, schedId));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE scheduled message error:', err);
    res.status(500).json({ error: 'Failed to cancel scheduled message' });
  }
});

let dispatchingScheduled = false;
async function dispatchDueScheduledMessages() {
  if (dispatchingScheduled) return;
  dispatchingScheduled = true;
  try {
    const due = await db
      .select()
      .from(scheduledMessages)
      .where(
        and(eq(scheduledMessages.status, 'pending'), lte(scheduledMessages.sendAt, new Date()))
      )
      .limit(20);

    for (const row of due) {
      // Atomically claim the scheduled message so it can never send twice
      const [claimed] = await db
        .update(scheduledMessages)
        .set({ status: 'sent' })
        .where(and(eq(scheduledMessages.id, row.id), eq(scheduledMessages.status, 'pending')))
        .returning();
      if (!claimed) continue;

      try {
        const [sender] = await db
          .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
          .from(users)
          .where(eq(users.id, claimed.senderId))
          .limit(1);
        const [conv] = await db
          .select()
          .from(conversations)
          .where(eq(conversations.id, claimed.conversationId))
          .limit(1);
        if (!sender || !conv) continue;

        const memberIds = await getConversationMemberIds(conv.id);
        if (!memberIds.includes(sender.id)) continue;

        if (conv.type === 'direct') {
          const otherId = memberIds.find((id) => id !== sender.id);
          if (otherId && (await isBlockedBetween(sender.id, otherId))) {
            await db
              .update(scheduledMessages)
              .set({ status: 'cancelled' })
              .where(eq(scheduledMessages.id, claimed.id));
            continue;
          }
        }

        const expiresAt = conv.disappearingSeconds
          ? new Date(Date.now() + conv.disappearingSeconds * 1000)
          : null;

        const [inserted] = await db
          .insert(messages)
          .values({
            clientMsgId: `sched-${claimed.id}`,
            conversationId: conv.id,
            senderId: sender.id,
            type: claimed.type,
            body: claimed.body,
            metadata: {
              ...(claimed.metadata || {}),
              wasScheduled: true,
            },
            expiresAt,
          })
          .returning();

        await db
          .update(conversations)
          .set({ updatedAt: new Date() })
          .where(eq(conversations.id, conv.id));

        const otherIds = memberIds.filter((id) => id !== sender.id);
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
                eq(conversationMembers.conversationId, conv.id),
                inArray(conversationMembers.userId, otherIds)
              )
            );
          for (const mr of otherRows) {
            await db
              .update(conversationMembers)
              .set({ unreadCount: mr.unreadCount + 1 })
              .where(eq(conversationMembers.id, mr.id));
            if (!mr.isMuted) notifyIds.push(mr.userId);
          }
        }

        const payload = {
          id: inserted.id,
          clientMsgId: inserted.clientMsgId,
          conversationId: inserted.conversationId,
          senderId: inserted.senderId,
          senderName: sender.displayName,
          senderAvatar: sender.avatarUrl,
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

        const convTitle = conv.type === 'direct' ? sender.displayName : conv.name || 'Group';
        broadcastToUsers(memberIds, {
          type: 'message:new',
          conversationId: conv.id,
          conversationName: convTitle,
          message: payload,
        });
        broadcastToUsers([sender.id], {
          type: 'scheduled:sent',
          conversationId: conv.id,
          scheduledId: claimed.id,
        });

        if (notifyIds.length > 0) {
          const isE2ee = Boolean(
            inserted.metadata &&
              typeof inserted.metadata === 'object' &&
              (inserted.metadata as Record<string, unknown>)['e2ee']
          );
          const isStickerMsg = Boolean(
            inserted.metadata &&
              typeof inserted.metadata === 'object' &&
              (inserted.metadata as Record<string, unknown>)['isSticker']
          );
          const pushPreview = isE2ee
            ? 'Encrypted message'
            : isStickerMsg
            ? 'Sent a sticker'
            : inserted.body;
          const pushTitle =
            conv.type === 'direct' ? sender.displayName : `${sender.displayName} · ${convTitle}`;
          void sendBackgroundPushToUsers(notifyIds, {
            title: pushTitle,
            body: pushPreview.slice(0, 180),
            conversationId: conv.id,
            senderName: sender.displayName,
            senderAvatar: sender.avatarUrl,
            conversationName: convTitle,
            isGroup: conv.type !== 'direct',
            quickReplies: generatePushQuickReplies(inserted.body, inserted.type, isE2ee),
          });
        }
      } catch (innerErr) {
        console.error('Failed to dispatch scheduled message:', claimed.id, innerErr);
        await db
          .update(scheduledMessages)
          .set({ status: 'failed' })
          .where(eq(scheduledMessages.id, claimed.id))
          .catch(() => {});
      }
    }
  } catch (err) {
    console.error('dispatchDueScheduledMessages error:', err);
  } finally {
    dispatchingScheduled = false;
  }
}

// ---------- Safe link preview fetcher (with strict private-network blocking) ----------

interface LinkPreviewResult {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  favicon: string | null;
  siteName: string | null;
  isFallback?: boolean;
}

const linkPreviewCache = new Map<string, { data: LinkPreviewResult | null; expiresAt: number }>();

function isDisallowedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (family === 6) {
    const norm = ip.toLowerCase();
    if (norm === '::' || norm === '::1') return true;
    if (norm.startsWith('fe80:') || norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('ff')) {
      return true;
    }
    if (norm.startsWith('::ffff:')) {
      return isDisallowedIp(norm.slice(7));
    }
    return false;
  }
  return true;
}

async function validatePublicHttpUrl(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return null;
  }
  if (net.isIP(host)) {
    return isDisallowedIp(host) ? null : parsed;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) return null;
    for (const rec of records) {
      if (isDisallowedIp(rec.address)) return null;
    }
  } catch {
    return null;
  }
  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']{1,600})["']`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']{1,600})["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i'
  );
  const match = html.match(re1) || html.match(re2);
  return match?.[1] ? decodeHtmlEntities(match[1]) : null;
}

function extractFaviconHref(html: string): string | null {
  const relMatch =
    html.match(/<link[^>]+rel=["'][^"']*(?:apple-touch-icon|shortcut icon|icon)[^"']*["'][^>]+href=["']([^"']{1,400})["']/i) ||
    html.match(/<link[^>]+href=["']([^"']{1,400})["'][^>]+rel=["'][^"']*(?:apple-touch-icon|shortcut icon|icon)[^"']*["']/i);
  return relMatch?.[1] ? decodeHtmlEntities(relMatch[1]) : null;
}

function getYouTubeIdServer(u: URL): string | null {
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = u.pathname.slice(1).split('/')[0] || null;
  } else if (host === 'youtube.com') {
    if (u.pathname === '/watch') candidate = u.searchParams.get('v');
    else if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/embed/') || u.pathname.startsWith('/live/')) {
      candidate = u.pathname.split('/')[2] || null;
    }
  }
  return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
}

function resolveSafeHttpAsset(raw: string | null | undefined, base: URL): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return null;
    if (net.isIP(h) && isDisallowedIp(h)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function buildFallbackPreview(targetUrl: URL): LinkPreviewResult {
  const domain = targetUrl.hostname.replace(/^www\./, '');
  const pathHint = decodeURIComponent(targetUrl.pathname || '').replace(/\/+$/, '');
  const ytId = getYouTubeIdServer(targetUrl);
  const displayPath = pathHint && pathHint !== '/' ? pathHint.slice(0, 120) : '';
  return {
    url: targetUrl.toString(),
    domain,
    title: ytId ? 'YouTube Video' : domain,
    description: displayPath || targetUrl.toString().slice(0, 140),
    image: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null,
    favicon: `${targetUrl.origin}/favicon.ico`,
    siteName: ytId ? 'YouTube' : domain,
    isFallback: !ytId,
  };
}

app.get('/api/link-preview', requireAuth, rateLimit(45), async (req: AuthRequest, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl || rawUrl.length > 1000) {
    res.status(400).json({ error: 'Invalid URL' });
    return;
  }

  const cached = linkPreviewCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    res.json({ preview: cached.data });
    return;
  }

  let validatedInitial: URL | null = null;
  try {
    validatedInitial = await validatePublicHttpUrl(rawUrl);
    if (!validatedInitial) {
      res.status(400).json({ error: 'URL is not allowed' });
      return;
    }

    let currentUrl = validatedInitial;
    let response: Response | null = null;
    for (let hop = 0; hop < 5; hop++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        response = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) break;
        const resolved = new URL(loc, currentUrl).toString();
        const nextValid = await validatePublicHttpUrl(resolved);
        if (!nextValid) {
          res.status(400).json({ error: 'Redirect target is not allowed' });
          return;
        }
        currentUrl = nextValid;
        response = null;
        continue;
      }
      break;
    }

    const ytId = getYouTubeIdServer(currentUrl);
    const domain = currentUrl.hostname.replace(/^www\./, '');

    if (!response || !response.ok) {
      const fallback = buildFallbackPreview(currentUrl);
      linkPreviewCache.set(rawUrl, { data: fallback, expiresAt: Date.now() + 3 * 60 * 1000 });
      res.json({ preview: fallback });
      return;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      const preview: LinkPreviewResult = {
        url: currentUrl.toString(),
        domain,
        title: currentUrl.pathname.split('/').pop() || 'Shared image',
        description: domain,
        image: currentUrl.toString(),
        favicon: `${currentUrl.origin}/favicon.ico`,
        siteName: domain,
      };
      linkPreviewCache.set(rawUrl, { data: preview, expiresAt: Date.now() + 60 * 60 * 1000 });
      res.json({ preview });
      return;
    }

    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      const filePart = decodeURIComponent(currentUrl.pathname.split('/').pop() || '').slice(0, 120);
      const preview: LinkPreviewResult = {
        url: currentUrl.toString(),
        domain,
        title: filePart || domain,
        description: contentType.split(';')[0] || currentUrl.toString().slice(0, 140),
        image: null,
        favicon: `${currentUrl.origin}/favicon.ico`,
        siteName: domain,
        isFallback: true,
      };
      linkPreviewCache.set(rawUrl, { data: preview, expiresAt: Date.now() + 30 * 60 * 1000 });
      res.json({ preview });
      return;
    }

    const reader = response.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder();
      let total = 0;
      while (total < 250_000) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        total += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.toLowerCase().includes('</head>')) break;
      }
      reader.cancel().catch(() => {});
    }

    const titleMatch = html.match(/<title[^>]*>([^<]{1,260})<\/title>/i);
    const title =
      extractMetaContent(html, 'og:title') ||
      extractMetaContent(html, 'twitter:title') ||
      (titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1]) : '') ||
      (ytId ? 'YouTube Video' : domain);
    const description =
      extractMetaContent(html, 'og:description') ||
      extractMetaContent(html, 'twitter:description') ||
      extractMetaContent(html, 'description') ||
      '';
    const siteName = extractMetaContent(html, 'og:site_name');
    const rawImage =
      extractMetaContent(html, 'og:image:secure_url') ||
      extractMetaContent(html, 'og:image') ||
      extractMetaContent(html, 'twitter:image') ||
      extractMetaContent(html, 'twitter:image:src') ||
      (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null);
    const rawFavicon = extractFaviconHref(html) || `${currentUrl.origin}/favicon.ico`;

    const safeImage = resolveSafeHttpAsset(rawImage, currentUrl);
    const safeFavicon = resolveSafeHttpAsset(rawFavicon, currentUrl);

    const preview: LinkPreviewResult = {
      url: currentUrl.toString(),
      domain,
      title: title.slice(0, 140),
      description: description.slice(0, 220),
      image: safeImage,
      favicon: safeFavicon,
      siteName: siteName ? siteName.slice(0, 60) : null,
    };

    if (linkPreviewCache.size > 250) {
      const firstKey = linkPreviewCache.keys().next().value;
      if (firstKey) linkPreviewCache.delete(firstKey);
    }
    linkPreviewCache.set(rawUrl, { data: preview, expiresAt: Date.now() + 60 * 60 * 1000 });
    res.json({ preview });
  } catch {
    const fallback = validatedInitial ? buildFallbackPreview(validatedInitial) : null;
    linkPreviewCache.set(rawUrl, { data: fallback, expiresAt: Date.now() + 2 * 60 * 1000 });
    res.json({ preview: fallback });
  }
});

app.get('/api/search', requireAuth, async (req: AuthRequest, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) {
    res.json({ messages: [], media: [], users: [] });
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
    const escaped = q.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const likePattern = `%${escaped}%`;
    const ql = q.toLowerCase();

    let msgMatches: Array<{
      id: number;
      conversationId: number;
      type: string;
      body: string;
      mediaUrl: string | null;
      mediaName: string | null;
      mediaMime: string | null;
      metadata: Record<string, unknown> | null;
      createdAt: Date;
      senderName: string;
      conversationName: string | null;
    }> = [];
    let mediaMatches: typeof msgMatches = [];

    if (convIds.length > 0) {
      const deletedRows = await db
        .select({ messageId: messageDeletions.messageId })
        .from(messageDeletions)
        .where(eq(messageDeletions.userId, me.id));
      const deletedSet = new Set(deletedRows.map((d) => d.messageId));

      const rawMsgs = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          type: messages.type,
          body: messages.body,
          mediaUrl: messages.mediaUrl,
          mediaName: messages.mediaName,
          mediaMime: messages.mediaMime,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
          senderName: users.displayName,
          conversationName: conversations.name,
        })
        .from(messages)
        .innerJoin(users, eq(messages.senderId, users.id))
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(
          and(
            inArray(messages.conversationId, convIds),
            eq(messages.isDeletedEveryone, false),
            sql`(
              ${messages.body} ILIKE ${likePattern} ESCAPE '\\'
              OR COALESCE(${messages.mediaName}, '') ILIKE ${likePattern} ESCAPE '\\'
              OR COALESCE(${messages.metadata}->>'caption', '') ILIKE ${likePattern} ESCAPE '\\'
              OR COALESCE(${messages.metadata}->>'transcript', '') ILIKE ${likePattern} ESCAPE '\\'
            )`
          )
        )
        .orderBy(desc(messages.createdAt))
        .limit(80);

      const visibleMsgs = rawMsgs.filter((m) => !deletedSet.has(m.id));
      msgMatches = visibleMsgs
        .filter((m) => m.type === 'text' || m.type === 'location' || m.type === 'contact' || m.type === 'poll')
        .filter((m) => {
          const isEnc = Boolean(m.metadata && (m.metadata as Record<string, unknown>)['e2ee']);
          return !isEnc;
        })
        .slice(0, 30);

      const mediaTypesToInclude: string[] = [];
      if (/^(photo|photos|image|images|pic|pics|picture|pictures)$/.test(ql)) {
        mediaTypesToInclude.push('image');
      } else if (/^(video|videos|vid|vids|clip|clips)$/.test(ql)) {
        mediaTypesToInclude.push('video');
      } else if (/^(voice|voices|audio|sound|note|notes|mic|recording)$/.test(ql)) {
        mediaTypesToInclude.push('audio');
      } else if (/^(file|files|doc|docs|document|documents|pdf|txt|text|zip)$/.test(ql)) {
        mediaTypesToInclude.push('file');
      } else if (/^(media|all media)$/.test(ql)) {
        mediaTypesToInclude.push('image', 'video', 'audio', 'file');
      }

      const directMediaHits = visibleMsgs.filter((m) =>
        ['image', 'video', 'audio', 'file'].includes(m.type)
      );

      let extraMediaHits: typeof msgMatches = [];
      if (mediaTypesToInclude.length > 0) {
        const typed = await db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            type: messages.type,
            body: messages.body,
            mediaUrl: messages.mediaUrl,
            mediaName: messages.mediaName,
            mediaMime: messages.mediaMime,
            metadata: messages.metadata,
            createdAt: messages.createdAt,
            senderName: users.displayName,
            conversationName: conversations.name,
          })
          .from(messages)
          .innerJoin(users, eq(messages.senderId, users.id))
          .innerJoin(conversations, eq(messages.conversationId, conversations.id))
          .where(
            and(
              inArray(messages.conversationId, convIds),
              eq(messages.isDeletedEveryone, false),
              inArray(messages.type, mediaTypesToInclude)
            )
          )
          .orderBy(desc(messages.createdAt))
          .limit(40);
        extraMediaHits = typed.filter((m) => !deletedSet.has(m.id));
      }

      // Also match media inside conversations whose name or sender matches the query
      const convAndSenderMedia = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          type: messages.type,
          body: messages.body,
          mediaUrl: messages.mediaUrl,
          mediaName: messages.mediaName,
          mediaMime: messages.mediaMime,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
          senderName: users.displayName,
          conversationName: conversations.name,
        })
        .from(messages)
        .innerJoin(users, eq(messages.senderId, users.id))
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(
          and(
            inArray(messages.conversationId, convIds),
            eq(messages.isDeletedEveryone, false),
            inArray(messages.type, ['image', 'video', 'audio', 'file']),
            sql`(
              COALESCE(${conversations.name}, '') ILIKE ${likePattern} ESCAPE '\\'
              OR ${users.displayName} ILIKE ${likePattern} ESCAPE '\\'
            )`
          )
        )
        .orderBy(desc(messages.createdAt))
        .limit(30);

      const seenMediaIds = new Set<number>();
      mediaMatches = [...directMediaHits, ...extraMediaHits, ...convAndSenderMedia.filter((m) => !deletedSet.has(m.id))]
        .filter((m) => {
          if (seenMediaIds.has(m.id)) return false;
          seenMediaIds.add(m.id);
          return Boolean(m.mediaUrl);
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 40);
    }

    const userMatches = await searchUsersQuery(q, me.id);
    res.json({
      messages: msgMatches.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
      })),
      media: mediaMatches.map((m) => ({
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
// 6. STATUSES (24-HOUR AUTO-EXPIRY — DB + UPLOADED MEDIA)
// ------------------------------------------------------------
function extractUploadFilenamesFromStatus(row: {
  mediaUrl?: string | null;
  content?: string | null;
}): string[] {
  const urls: string[] = [];
  if (typeof row.mediaUrl === 'string' && row.mediaUrl.startsWith('/uploads/')) {
    urls.push(row.mediaUrl);
  }
  if (typeof row.content === 'string' && row.content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.content) as {
        tzSlides?: Array<{ mediaUrl?: string | null }>;
      };
      if (Array.isArray(parsed.tzSlides)) {
        for (const slide of parsed.tzSlides) {
          if (typeof slide?.mediaUrl === 'string' && slide.mediaUrl.startsWith('/uploads/')) {
            urls.push(slide.mediaUrl);
          }
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }
  const unique = new Set<string>();
  for (const url of urls) {
    const file = path.basename(url.split('?')[0] || '');
    if (file && /^[a-f0-9-]+\.[a-z0-9]+$/i.test(file)) {
      unique.add(file);
    }
  }
  return Array.from(unique);
}

async function deleteUnusedStatusUploadFiles(filenames: string[]): Promise<void> {
  if (filenames.length === 0) return;
  try {
    const targetUrls = filenames.map((f) => `/uploads/${f}`);
    const stillUsedUrls = new Set<string>();

    const activeStatusRows = await db
      .select({ mediaUrl: statuses.mediaUrl, content: statuses.content })
      .from(statuses);
    for (const s of activeStatusRows) {
      for (const name of extractUploadFilenamesFromStatus(s)) {
        stillUsedUrls.add(`/uploads/${name}`);
      }
    }

    const avatarRows = await db
      .select({ avatarUrl: users.avatarUrl })
      .from(users)
      .where(inArray(users.avatarUrl, targetUrls));
    for (const a of avatarRows) {
      if (a.avatarUrl) stillUsedUrls.add(a.avatarUrl);
    }

    const msgRows = await db
      .select({ mediaUrl: messages.mediaUrl })
      .from(messages)
      .where(inArray(messages.mediaUrl, targetUrls));
    for (const m of msgRows) {
      if (m.mediaUrl) stillUsedUrls.add(m.mediaUrl);
    }

    for (const name of filenames) {
      if (stillUsedUrls.has(`/uploads/${name}`)) continue;
      const resolved = path.resolve(UPLOAD_DIR, name);
      if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    }
  } catch (err) {
    console.error('deleteUnusedStatusUploadFiles error:', err);
  }
}

let lastStatusPruneAt = 0;
let statusPruneRunning = false;

async function pruneExpiredStatuses(force = false): Promise<void> {
  const now = Date.now();
  if (statusPruneRunning) return;
  if (!force && now - lastStatusPruneAt < 60_000) return;
  statusPruneRunning = true;
  lastStatusPruneAt = now;
  try {
    const expiredRows = await db
      .select({
        id: statuses.id,
        mediaUrl: statuses.mediaUrl,
        content: statuses.content,
      })
      .from(statuses)
      .where(lte(statuses.expiresAt, new Date(now)));

    if (expiredRows.length === 0) return;

    const expiredIds = expiredRows.map((r) => r.id);
    const filenames = Array.from(
      new Set(expiredRows.flatMap((r) => extractUploadFilenamesFromStatus(r)))
    );

    await db.delete(statuses).where(inArray(statuses.id, expiredIds));
    await deleteUnusedStatusUploadFiles(filenames);
  } catch (err) {
    console.error('pruneExpiredStatuses error:', err);
  } finally {
    statusPruneRunning = false;
  }
}

// Run expired status cleanup shortly after boot and every 10 minutes
setTimeout(() => {
  void pruneExpiredStatuses(true);
}, 5_000).unref();
setInterval(() => {
  void pruneExpiredStatuses(true);
}, 10 * 60 * 1000).unref();

app.get('/api/statuses', requireAuth, async (req: AuthRequest, res) => {
  try {
    await pruneExpiredStatuses(false);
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

// Sync uploaded server media URLs back onto an existing owner status so everyone can view it
app.patch('/api/statuses/:id/media', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const schema = z.object({
    content: z.string().max(20_000),
    mediaUrl: z.string().max(10_000_000).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!id || !parsed.success || !isSafeMediaUrl(parsed.data.mediaUrl)) {
    res.status(400).json({ error: 'Invalid status media update' });
    return;
  }
  try {
    const parsedContent = JSON.parse(parsed.data.content) as { tzSlides?: Array<{ mediaUrl?: string | null }> };
    if (Array.isArray(parsedContent.tzSlides)) {
      for (const slide of parsedContent.tzSlides) {
        if (!isSafeMediaUrl(slide?.mediaUrl)) {
          res.status(400).json({ error: 'Unsafe slide media URL' });
          return;
        }
      }
    }
  } catch {
    res.status(400).json({ error: 'Invalid slides JSON' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [updated] = await db
      .update(statuses)
      .set({
        content: parsed.data.content,
        mediaUrl: parsed.data.mediaUrl ?? null,
      })
      .where(and(eq(statuses.id, id), eq(statuses.userId, me.id)))
      .returning({ id: statuses.id });
    if (!updated) {
      res.status(404).json({ error: 'Status not found' });
      return;
    }
    res.json({ ok: true, id: updated.id });
  } catch (err) {
    console.error('PATCH /api/statuses/:id/media error:', err);
    res.status(500).json({ error: 'Failed to sync status media' });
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
    const [deleted] = await db
      .delete(statuses)
      .where(and(eq(statuses.id, id), eq(statuses.userId, me.id)))
      .returning({
        id: statuses.id,
        mediaUrl: statuses.mediaUrl,
        content: statuses.content,
      });
    if (deleted) {
      const files = extractUploadFilenamesFromStatus(deleted);
      await deleteUnusedStatusUploadFiles(files);
    }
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
  const hasExplicitReaction =
    Boolean(req.body) &&
    typeof req.body === 'object' &&
    Object.prototype.hasOwnProperty.call(req.body, 'reaction') &&
    parsed.data.reaction !== undefined;
  try {
    const me = await resolveDbUser(req);
    await db
      .insert(statusViews)
      .values({
        statusId: id,
        viewerId: me.id,
        reaction: hasExplicitReaction ? (parsed.data.reaction ?? null) : null,
      })
      .onConflictDoUpdate({
        target: [statusViews.statusId, statusViews.viewerId],
        set: hasExplicitReaction
          ? {
              reaction: parsed.data.reaction ?? null,
              viewedAt: new Date(),
            }
          : {
              viewedAt: new Date(),
            },
      });
    res.json({ ok: true, reaction: hasExplicitReaction ? (parsed.data.reaction ?? null) : undefined });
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

function formatCallDurationShort(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

async function recordCallLogMessage(callRow: {
  id: number;
  conversationId: number | null;
  callerId: number;
  calleeId: number | null;
  isVideo: boolean;
  status: string;
  durationSeconds: number;
}): Promise<void> {
  if (callRow.status !== 'ended' && callRow.status !== 'missed' && callRow.status !== 'rejected') {
    return;
  }
  try {
    let targetConvId = callRow.conversationId;
    if (!targetConvId && callRow.calleeId && callRow.calleeId !== callRow.callerId) {
      // Find existing direct conversation between caller and callee
      const callerMemberships = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, callRow.callerId));
      const candidateIds = callerMemberships.map((r) => r.conversationId);
      if (candidateIds.length > 0) {
        const directMatches = await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(inArray(conversations.id, candidateIds), eq(conversations.type, 'direct')));
        const directIds = directMatches.map((r) => r.id);
        if (directIds.length > 0) {
          const [shared] = await db
            .select({ conversationId: conversationMembers.conversationId })
            .from(conversationMembers)
            .where(
              and(
                inArray(conversationMembers.conversationId, directIds),
                eq(conversationMembers.userId, callRow.calleeId)
              )
            )
            .limit(1);
          if (shared) targetConvId = shared.conversationId;
        }
      }
    }
    if (!targetConvId) return;

    const clientMsgId = `call-log-${callRow.id}`;
    const [existingMsg] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.clientMsgId, clientMsgId))
      .limit(1);
    if (existingMsg) return;

    const [caller] = await db
      .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, callRow.callerId))
      .limit(1);
    if (!caller) return;

    const callKindLabel = callRow.isVideo ? 'video call' : 'voice call';
    const dur = Math.max(0, Number(callRow.durationSeconds) || 0);
    const bodyText =
      callRow.status === 'missed'
        ? `Missed ${callKindLabel}`
        : callRow.status === 'rejected'
        ? `Declined ${callKindLabel}`
        : dur > 0
        ? `${callRow.isVideo ? 'Video' : 'Voice'} call · ${formatCallDurationShort(dur)}`
        : `${callRow.isVideo ? 'Video' : 'Voice'} call`;

    const metadata = {
      isCallLog: true,
      callId: callRow.id,
      isVideo: callRow.isVideo,
      callStatus: callRow.status,
      durationSeconds: dur,
      callerId: callRow.callerId,
      calleeId: callRow.calleeId,
    };

    const [inserted] = await db
      .insert(messages)
      .values({
        conversationId: targetConvId,
        senderId: callRow.callerId,
        clientMsgId,
        type: 'text',
        body: bodyText,
        metadata,
      })
      .returning();

    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, targetConvId));

    const memberIds = await getConversationMemberIds(targetConvId);
    const notifyIds: number[] = [];
    if (callRow.status === 'missed') {
      const otherIds = memberIds.filter((id) => id !== callRow.callerId);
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
              eq(conversationMembers.conversationId, targetConvId),
              inArray(conversationMembers.userId, otherIds)
            )
          );
        for (const row of otherRows) {
          await db
            .update(conversationMembers)
            .set({ unreadCount: row.unreadCount + 1 })
            .where(eq(conversationMembers.id, row.id));
          if (!row.isMuted) notifyIds.push(row.userId);
        }
      }
    }

    const payload = {
      id: inserted.id,
      clientMsgId: inserted.clientMsgId,
      conversationId: inserted.conversationId,
      senderId: inserted.senderId,
      senderName: caller.displayName,
      senderAvatar: caller.avatarUrl,
      type: inserted.type,
      body: inserted.body,
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: null,
      forwardedFromId: null,
      metadata: inserted.metadata,
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: null,
      createdAt: inserted.createdAt.toISOString(),
      updatedAt: inserted.updatedAt.toISOString(),
    };

    broadcastToUsers(memberIds, {
      type: 'message:new',
      conversationId: targetConvId,
      conversationName: caller.displayName,
      message: payload,
    });

    if (callRow.status === 'missed' && notifyIds.length > 0) {
      void sendBackgroundPushToUsers(notifyIds, {
        title: caller.displayName,
        body: `Missed ${callKindLabel}`,
        conversationId: targetConvId,
        senderName: caller.displayName,
        senderAvatar: caller.avatarUrl,
        conversationName: caller.displayName,
        tag: `vibechat-conv-${targetConvId}`,
      });
    }
  } catch (err) {
    console.error('recordCallLogMessage failed:', err);
  }
}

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
    if (created.status === 'ended' || created.status === 'missed' || created.status === 'rejected') {
      void recordCallLogMessage(created);
    }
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
    if (
      updated.status === 'ended' ||
      updated.status === 'missed' ||
      updated.status === 'rejected'
    ) {
      void recordCallLogMessage(updated);
    }
    res.json({ call: updated });
  } catch (err) {
    console.error('PATCH /api/calls/:id error:', err);
    res.status(500).json({ error: 'Failed to update call' });
  }
});

// Global ICE / TURN server discovery (supports TURN_URLS / METERED_TURN_APP + multi-region STUN)
let cachedIceServers: { iceServers: Array<Record<string, unknown>>; expiresAt: number } | null = null;
const DEFAULT_GLOBAL_STUN_SERVERS: Array<Record<string, unknown>> = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'stun:stun.nextcloud.com:443' },
];

async function resolveGlobalIceServers(): Promise<Array<Record<string, unknown>>> {
  const now = Date.now();
  if (cachedIceServers && now < cachedIceServers.expiresAt) {
    return cachedIceServers.iceServers;
  }

  const list: Array<Record<string, unknown>> = [...DEFAULT_GLOBAL_STUN_SERVERS];

  const turnUrlsRaw = (process.env['TURN_URLS'] || '').trim();
  const turnUser = (process.env['TURN_USERNAME'] || '').trim();
  const turnCred = (process.env['TURN_CREDENTIAL'] || '').trim();
  if (turnUrlsRaw) {
    const urls = turnUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      list.push({
        urls,
        ...(turnUser ? { username: turnUser } : {}),
        ...(turnCred ? { credential: turnCred } : {}),
      });
    }
  }

  const meteredDomain = (process.env['METERED_TURN_APP'] || '').trim();
  const meteredKey = (process.env['METERED_API_KEY'] || '').trim();
  if (meteredDomain && meteredKey) {
    try {
      const resp = await fetch(
        `https://${encodeURIComponent(meteredDomain)}/api/v1/turn/credentials?apiKey=${encodeURIComponent(
          meteredKey
        )}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (resp.ok) {
        const fetched = (await resp.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(fetched) && fetched.length > 0) {
          for (const entry of fetched) {
            if (entry && typeof entry === 'object' && entry.urls) {
              list.push(entry);
            }
          }
        }
      }
    } catch {
      // Fall back cleanly to static ICE servers if external TURN credential lookup fails
    }
  }

  cachedIceServers = {
    iceServers: list,
    expiresAt: now + 30 * 60 * 1000,
  };
  return list;
}

app.get('/api/rtc/ice-servers', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const iceServers = await resolveGlobalIceServers();
    res.json({
      iceServers,
      hasTurn: iceServers.some((s) =>
        Array.isArray(s.urls)
          ? s.urls.some((u) => String(u).startsWith('turn'))
          : String(s.urls || '').startsWith('turn')
      ),
    });
  } catch {
    res.json({ iceServers: DEFAULT_GLOBAL_STUN_SERVERS, hasTurn: false });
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
        'You are the helpful, concise in-app AI Assistant inside VibeChat, a modern messaging app. Respond clearly and helpfully in plain text.',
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
    targetLanguage: z.string().trim().min(2).max(80).default('English'),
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

app.post('/api/ai/summarize', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const schema = z.object({
    mode: z.enum(['chat', 'voice']).default('chat'),
    text: z.string().trim().min(10).max(16_000),
    title: z.string().trim().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Not enough text to summarize yet.' });
    return;
  }
  if (!process.env['GEMINI_API_KEY']) {
    res.status(503).json({ error: 'Summary service is not configured on this server.' });
    return;
  }
  try {
    const sysInstruction =
      parsed.data.mode === 'voice'
        ? 'Summarize this voice note transcript in 1-2 short, clear plain-text sentences. Capture the key point and any action items.'
        : 'Summarize this chat excerpt in 3-5 short plain-text bullet points starting with "- ". Highlight decisions, questions, and action items. Stay factual and concise.';
    const input = parsed.data.title
      ? `Chat: ${parsed.data.title}\n\n${parsed.data.text}`
      : parsed.data.text;

    const interaction = await geminiClient.interactions.create({
      model: 'gemini-helium',
      input,
      system_instruction: sysInstruction,
      store: false,
    });
    res.json({ summary: interaction.output_text?.trim() || 'Could not generate summary.' });
  } catch (err) {
    console.error('POST /api/ai/summarize error:', err);
    res.status(502).json({ error: 'Summary request failed. Please try again.' });
  }
});

// ------------------------------------------------------------
// MONETIZATION, SUBSCRIPTIONS, STORE, PAYMENTS, ADS, BUSINESS & ADMIN RBAC
// ------------------------------------------------------------

async function requireAdminUser(req: AuthRequest, res: express.Response) {
  const me = await resolveDbUser(req);
  if (me.role !== 'admin') {
    await writeAuditLog({
      actorUserId: me.id,
      action: 'security.admin_access_denied',
      targetType: 'route',
      targetId: req.path,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'Administrator access required.' });
    return null;
  }
  return me;
}

app.get('/api/monetization/config', requireAuth, async (_req: AuthRequest, res) => {
  res.json(getProviderConfigStatus());
});

app.get('/api/subscriptions/plans', requireAuth, async (_req: AuthRequest, res) => {
  res.json({
    plans: SUBSCRIPTION_PLANS,
    businessPlans: BUSINESS_PLANS,
    currency: 'NGN',
  });
});

app.get('/api/subscriptions/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const summary = await getSubscriptionSummaryForUser(me.id);
    res.json({ subscription: summary });
  } catch (err) {
    console.error('GET /api/subscriptions/me error:', err);
    res.status(500).json({ error: 'Failed to load subscription status' });
  }
});

app.post('/api/subscriptions/cancel', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    if (user.subscriptionTier === 'free') {
      res.status(400).json({ error: 'You are currently on the Free plan.' });
      return;
    }
    const now = new Date();
    await db
      .update(users)
      .set({
        subscriptionCancelAtPeriodEnd: true,
        subscriptionStatus: 'cancelled',
        updatedAt: now,
      })
      .where(eq(users.id, me.id));

    await db
      .insert(subscriptions)
      .values({
        userId: me.id,
        tier: user.subscriptionTier,
        status: 'cancelled',
        provider: 'system',
        amountNgn: user.subscriptionTier === 'pro' ? 1000 : 500,
        currentPeriodEnd: user.subscriptionExpiresAt,
        cancelAtPeriodEnd: true,
        cancelledAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: {
          tier: user.subscriptionTier,
          status: 'cancelled',
          cancelAtPeriodEnd: true,
          cancelledAt: now,
          updatedAt: now,
        },
      });

    await writeAuditLog({
      actorUserId: me.id,
      action: 'subscription.cancelled',
      targetType: 'user',
      targetId: String(me.id),
      metadata: { tier: user.subscriptionTier },
      ipAddress: getClientIp(req),
    });

    const summary = await getSubscriptionSummaryForUser(me.id);
    res.json({ subscription: summary });
  } catch (err) {
    console.error('POST /api/subscriptions/cancel error:', err);
    res.status(500).json({ error: 'Failed to cancel subscription' });
  }
});

app.post('/api/subscriptions/resume', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    if (user.subscriptionTier === 'free') {
      res.status(400).json({ error: 'No active paid subscription to resume.' });
      return;
    }
    const now = new Date();
    await db
      .update(users)
      .set({
        subscriptionCancelAtPeriodEnd: false,
        subscriptionStatus: 'active',
        updatedAt: now,
      })
      .where(eq(users.id, me.id));

    await db
      .insert(subscriptions)
      .values({
        userId: me.id,
        tier: user.subscriptionTier,
        status: 'active',
        provider: 'system',
        amountNgn: user.subscriptionTier === 'pro' ? 1000 : 500,
        currentPeriodEnd: user.subscriptionExpiresAt,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: {
          tier: user.subscriptionTier,
          status: 'active',
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          updatedAt: now,
        },
      });

    const summary = await getSubscriptionSummaryForUser(me.id);
    res.json({ subscription: summary });
  } catch (err) {
    console.error('POST /api/subscriptions/resume error:', err);
    res.status(500).json({ error: 'Failed to resume subscription' });
  }
});

app.post('/api/subscriptions/downgrade', requireAuth, rateLimit(15), async (req: AuthRequest, res) => {
  const schema = z.object({ tier: z.enum(['free', 'plus']) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid downgrade target tier' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    const targetTier = parsed.data.tier;

    if (targetTier === 'plus' && user.subscriptionTier !== 'pro') {
      res.status(400).json({ error: 'Only Pro subscribers can downgrade to Plus.' });
      return;
    }
    if (targetTier === 'free' && user.subscriptionTier === 'free') {
      res.status(400).json({ error: 'Already on Free tier.' });
      return;
    }

    const now = new Date();
    const ownedIds = await getUserOwnedItemIds(me.id);

    const resolveRetained = async (itemId: string | null) => {
      if (!itemId) return null;
      if (ownedIds.has(itemId)) return itemId;
      const [itemRow] = await db.select().from(storeItems).where(eq(storeItems.id, itemId)).limit(1);
      if (!itemRow) return null;
      return canUserAccessStoreItem({
        tier: targetTier,
        ownedIds,
        itemId: itemRow.id,
        includedInTier: itemRow.includedInTier,
      })
        ? itemId
        : null;
    };

    await db
      .update(users)
      .set({
        subscriptionTier: targetTier,
        subscriptionStatus: 'active',
        subscriptionExpiresAt: targetTier === 'free' ? null : user.subscriptionExpiresAt,
        subscriptionCancelAtPeriodEnd: false,
        equippedBadgeId: await resolveRetained(user.equippedBadgeId),
        equippedFrameId: await resolveRetained(user.equippedFrameId),
        equippedEffectId: await resolveRetained(user.equippedEffectId),
        equippedThemeId: await resolveRetained(user.equippedThemeId),
        updatedAt: now,
      })
      .where(eq(users.id, me.id));

    await db
      .insert(subscriptions)
      .values({
        userId: me.id,
        tier: targetTier,
        status: 'active',
        provider: 'system',
        amountNgn: targetTier === 'free' ? 0 : 500,
        currentPeriodEnd: targetTier === 'free' ? null : user.subscriptionExpiresAt,
        cancelAtPeriodEnd: false,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: {
          tier: targetTier,
          status: 'active',
          amountNgn: targetTier === 'free' ? 0 : 500,
          currentPeriodEnd: targetTier === 'free' ? null : user.subscriptionExpiresAt,
          cancelAtPeriodEnd: false,
          updatedAt: now,
        },
      });

    await writeAuditLog({
      actorUserId: me.id,
      action: 'subscription.downgraded',
      targetType: 'user',
      targetId: String(me.id),
      metadata: { fromTier: user.subscriptionTier, toTier: targetTier },
      ipAddress: getClientIp(req),
    });

    const summary = await getSubscriptionSummaryForUser(me.id);
    res.json({ subscription: summary });
  } catch (err) {
    console.error('POST /api/subscriptions/downgrade error:', err);
    res.status(500).json({ error: 'Failed to update subscription tier' });
  }
});

const initPaymentSchema = z.object({
  provider: z.enum(['paystack', 'flutterwave']),
  channel: z.enum(['card', 'bank_transfer']).default('card'),
  purpose: z.enum(['subscription', 'store_item', 'business_plan']),
  targetId: z.string().trim().min(1).max(80),
  callbackUrl: z.string().max(500).optional(),
});

app.post('/api/payments/initialize', requireAuth, rateLimit(25), async (req: AuthRequest, res) => {
  const parsed = initPaymentSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment request' });
    return;
  }

  try {
    const me = await resolveDbUser(req);
    const { provider, channel, purpose, targetId } = parsed.data;
    const order = resolveAuthoritativeOrder(purpose as PaymentPurpose, targetId);
    if (!order) {
      res.status(400).json({ error: 'Selected item or plan is not available for purchase' });
      return;
    }

    if (purpose === 'store_item') {
      const owned = await getUserOwnedItemIds(me.id);
      if (owned.has(targetId)) {
        res.status(409).json({ error: 'You already own this item permanently.' });
        return;
      }
    }

    const providerStatus = getProviderConfigStatus();
    const providerConfigured =
      provider === 'paystack'
        ? providerStatus.providers.paystack.configured
        : providerStatus.providers.flutterwave.configured;

    if (!providerConfigured) {
      res.status(503).json({
        code: 'PROVIDER_NOT_CONFIGURED',
        error: `${
          provider === 'paystack' ? 'Paystack' : 'Flutterwave'
        } secret API key is not configured on the server yet.`,
      });
      return;
    }

    const reference = `VC-${provider.toUpperCase().slice(0, 3)}-${Date.now()}-${crypto
      .randomBytes(4)
      .toString('hex')}`;

    const fwdProtoRaw = req.headers['x-forwarded-proto'];
    const proto =
      typeof fwdProtoRaw === 'string' && fwdProtoRaw.trim()
        ? fwdProtoRaw.split(',')[0].trim()
        : req.protocol || 'https';
    const origin =
      (typeof req.headers.origin === 'string' && isSafeExternalUrl(req.headers.origin)
        ? req.headers.origin
        : null) || `${proto}://${req.get('host') || 'localhost:3000'}`;
    const safeReturnUrl =
      parsed.data.callbackUrl && isSafeExternalUrl(parsed.data.callbackUrl)
        ? parsed.data.callbackUrl
        : `${origin}/`;

    const returnWithParams = new URL(safeReturnUrl);
    returnWithParams.searchParams.set('paymentRef', reference);
    returnWithParams.searchParams.set('provider', provider);

    const payerEmail =
      me.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(me.email.trim())
        ? me.email.trim()
        : `user-${me.id}@vibechat.app`;

    const [createdTx] = await db
      .insert(paymentTransactions)
      .values({
        reference,
        provider,
        userId: me.id,
        purpose,
        targetId,
        amountNgn: order.amountNgn,
        currency: 'NGN',
        channel,
        status: 'pending',
      })
      .returning();

    try {
      const initResult =
        provider === 'paystack'
          ? await initializePaystackPayment({
              email: payerEmail,
              amountNgn: order.amountNgn,
              reference,
              callbackUrl: returnWithParams.toString(),
              channel: channel as PaymentChannel,
              metadata: {
                userId: me.id,
                purpose,
                targetId,
                transactionId: createdTx.id,
              },
            })
          : await initializeFlutterwavePayment({
              email: payerEmail,
              name: me.displayName || 'VibeChat User',
              amountNgn: order.amountNgn,
              reference,
              redirectUrl: returnWithParams.toString(),
              channel: channel as PaymentChannel,
              title: order.title,
              metadata: {
                userId: me.id,
                purpose,
                targetId,
                transactionId: createdTx.id,
              },
            });

      await writeAuditLog({
        actorUserId: me.id,
        action: 'payment.initialized',
        targetType: 'payment_transaction',
        targetId: String(createdTx.id),
        metadata: { provider, channel, purpose, targetId, amountNgn: order.amountNgn, reference },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        reference,
        provider,
        amountNgn: order.amountNgn,
        currency: 'NGN',
        title: order.title,
        authorizationUrl: initResult.authorizationUrl,
      });
    } catch (providerErr: unknown) {
      const errCode = (providerErr as { code?: string })?.code;
      const errMsg = providerErr instanceof Error ? providerErr.message : 'Payment gateway error';
      await recordFailedTransaction({
        reference,
        failureReason: errMsg,
        ipAddress: getClientIp(req),
      });
      if (errCode === 'PROVIDER_NOT_CONFIGURED') {
        res.status(503).json({
          code: 'PROVIDER_NOT_CONFIGURED',
          error: `${
            provider === 'paystack' ? 'Paystack' : 'Flutterwave'
          } secret API key is not configured on the server yet.`,
        });
        return;
      }
      res.status(502).json({ error: errMsg });
    }
  } catch (err) {
    console.error('POST /api/payments/initialize error:', err);
    res.status(500).json({ error: 'Failed to initialize payment' });
  }
});

app.get('/api/payments/verify/:reference', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const reference = String(req.params.reference || '').trim();
  if (!reference || reference.length > 100) {
    res.status(400).json({ error: 'Invalid payment reference' });
    return;
  }

  try {
    const me = await resolveDbUser(req);
    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.reference, reference), eq(paymentTransactions.userId, me.id)))
      .limit(1);

    if (!txRow) {
      res.status(404).json({ error: 'Payment transaction not found' });
      return;
    }

    if (txRow.status === 'success' && txRow.fulfilledAt) {
      res.json({
        status: 'success',
        transaction: txRow,
        alreadyVerified: true,
      });
      return;
    }

    if (txRow.status === 'refunded') {
      res.json({ status: 'refunded', transaction: txRow });
      return;
    }

    try {
      const verified =
        txRow.provider === 'paystack'
          ? await verifyPaystackPayment(reference)
          : await verifyFlutterwavePayment(reference);

      if (verified.status === 'success') {
        const fulfilled = await fulfillVerifiedTransaction({
          reference,
          verifiedAmountNgn: verified.amountNgn,
          verifiedCurrency: verified.currency,
          providerTxId: verified.providerTxId,
          channel: verified.channel,
          providerPayload: verified.raw,
          ipAddress: getClientIp(req),
        });
        if (!fulfilled.ok) {
          res.status(fulfilled.statusCode).json({ status: 'failed', error: fulfilled.error });
          return;
        }
        res.json({ status: 'success', transaction: fulfilled.transaction });
        return;
      }

      if (verified.status === 'failed') {
        const failed = await recordFailedTransaction({
          reference,
          failureReason: verified.failureReason || 'Payment failed at gateway',
          providerPayload: verified.raw,
          ipAddress: getClientIp(req),
        });
        res.json({
          status: 'failed',
          error: verified.failureReason || 'Payment was declined or cancelled',
          transaction: failed,
        });
        return;
      }

      res.json({ status: 'pending', transaction: txRow });
    } catch (providerErr: unknown) {
      const errCode = (providerErr as { code?: string })?.code;
      if (errCode === 'PROVIDER_NOT_CONFIGURED') {
        res.status(503).json({
          code: 'PROVIDER_NOT_CONFIGURED',
          error: 'Payment gateway credentials are not configured on the server.',
        });
        return;
      }
      const msg = providerErr instanceof Error ? providerErr.message : 'Verification failed';
      res.status(502).json({ error: msg });
    }
  } catch (err) {
    console.error('GET /api/payments/verify/:reference error:', err);
    res.status(500).json({ error: 'Payment verification error' });
  }
});

app.get('/api/payments/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const transactions = await getRecentTransactionsForUser(me.id);
    res.json({ transactions });
  } catch (err) {
    console.error('GET /api/payments/history error:', err);
    res.status(500).json({ error: 'Failed to load payment history' });
  }
});

// Signed Webhooks (No Firebase auth token — verified cryptographically via provider secret signature!)
app.post('/api/webhooks/paystack', async (req, res) => {
  const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
  const sig = req.headers['x-paystack-signature'];
  const signature = typeof sig === 'string' ? sig : undefined;

  if (!rawBody || !verifyPaystackSignature(rawBody, signature)) {
    await writeAuditLog({
      action: 'security.webhook.paystack_invalid_signature',
      targetType: 'webhook',
      targetId: 'paystack',
      ipAddress: getClientIp(req),
    });
    res.status(401).json({ error: 'Invalid Paystack webhook signature' });
    return;
  }

  try {
    const event = req.body as {
      event?: string;
      data?: {
        id?: number | string;
        reference?: string;
        amount?: number;
        currency?: string;
        channel?: string;
        gateway_response?: string;
      };
    };

    const reference = event?.data?.reference;
    if (!reference) {
      res.json({ received: true });
      return;
    }

    if (event.event === 'charge.success') {
      await fulfillVerifiedTransaction({
        reference,
        verifiedAmountNgn: Math.round(Number(event.data?.amount || 0) / 100),
        verifiedCurrency: String(event.data?.currency || 'NGN').toUpperCase(),
        providerTxId: event.data?.id != null ? String(event.data.id) : null,
        channel: String(event.data?.channel || 'card'),
        providerPayload: (event.data ?? {}) as Record<string, unknown>,
        ipAddress: getClientIp(req),
      });
    } else if (event.event === 'charge.failed') {
      await recordFailedTransaction({
        reference,
        failureReason: event.data?.gateway_response || 'Paystack charge.failed webhook',
        providerPayload: (event.data ?? {}) as Record<string, unknown>,
        ipAddress: getClientIp(req),
      });
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Paystack webhook error:', err);
    res.status(500).json({ error: 'Webhook processing error' });
  }
});

app.post('/api/webhooks/flutterwave', async (req, res) => {
  const hashHeader = req.headers['verif-hash'];
  const hash = typeof hashHeader === 'string' ? hashHeader : undefined;

  if (!verifyFlutterwaveWebhookHash(hash)) {
    await writeAuditLog({
      action: 'security.webhook.flutterwave_invalid_hash',
      targetType: 'webhook',
      targetId: 'flutterwave',
      ipAddress: getClientIp(req),
    });
    res.status(401).json({ error: 'Invalid Flutterwave webhook signature' });
    return;
  }

  try {
    const body = req.body as {
      event?: string;
      data?: {
        id?: number | string;
        tx_ref?: string;
        status?: string;
        amount?: number;
        currency?: string;
        payment_type?: string;
        processor_response?: string;
      };
    };

    const reference = body?.data?.tx_ref;
    if (!reference) {
      res.json({ received: true });
      return;
    }

    const fwStatus = String(body.data?.status || '').toLowerCase();
    if (body.event === 'charge.completed' && fwStatus === 'successful') {
      // Double-verify via Flutterwave verify API if secret key is present
      let verifiedAmount = Math.round(Number(body.data?.amount || 0));
      let verifiedCurrency = String(body.data?.currency || 'NGN').toUpperCase();
      let providerPayload: Record<string, unknown> = (body.data ?? {}) as Record<string, unknown>;
      if (process.env['FLUTTERWAVE_SECRET_KEY']?.trim()) {
        const recheck = await verifyFlutterwavePayment(reference);
        if (recheck.status !== 'success') {
          res.json({ received: true });
          return;
        }
        verifiedAmount = recheck.amountNgn;
        verifiedCurrency = recheck.currency;
        providerPayload = recheck.raw;
      }

      await fulfillVerifiedTransaction({
        reference,
        verifiedAmountNgn: verifiedAmount,
        verifiedCurrency,
        providerTxId: body.data?.id != null ? String(body.data.id) : null,
        channel: String(body.data?.payment_type || 'card'),
        providerPayload,
        ipAddress: getClientIp(req),
      });
    } else if (fwStatus === 'failed' || fwStatus === 'cancelled') {
      await recordFailedTransaction({
        reference,
        failureReason: body.data?.processor_response || 'Flutterwave webhook failed',
        providerPayload: (body.data ?? {}) as Record<string, unknown>,
        ipAddress: getClientIp(req),
      });
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Flutterwave webhook error:', err);
    res.status(500).json({ error: 'Webhook processing error' });
  }
});

// Digital Store & Entitlement-Gated Cosmetics
app.get('/api/store/items', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    const tier = user.subscriptionTier as SubscriptionTier;
    const ownedIds = await getUserOwnedItemIds(me.id);

    const rows = await db
      .select()
      .from(storeItems)
      .where(eq(storeItems.active, true))
      .orderBy(asc(storeItems.sortOrder));

    const items = rows.map((row) => {
      const owned = ownedIds.has(row.id);
      const unlockedBySubscription =
        row.includedInTier === 'plus' || row.includedInTier === 'pro'
          ? isTierAtLeast(tier, row.includedInTier)
          : false;
      const accessible = owned || unlockedBySubscription;
      const equipped =
        row.id === user.equippedBadgeId ||
        row.id === user.equippedFrameId ||
        row.id === user.equippedEffectId ||
        row.id === user.equippedThemeId;

      return {
        id: row.id,
        category: row.category,
        title: row.title,
        description: row.description,
        priceNgn: row.priceNgn,
        includedInTier: row.includedInTier as 'plus' | 'pro' | null,
        previewConfig: row.previewConfig,
        owned,
        unlockedBySubscription,
        accessible,
        equipped,
      };
    });

    res.json({ items });
  } catch (err) {
    console.error('GET /api/store/items error:', err);
    res.status(500).json({ error: 'Failed to load store catalog' });
  }
});

app.post('/api/me/cosmetics', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const schema = z.object({
    slot: z.enum(['badge', 'frame', 'effect', 'theme']),
    itemId: z.string().trim().max(80).nullable(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cosmetic equip payload' });
    return;
  }

  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    const tier = user.subscriptionTier as SubscriptionTier;
    const { slot, itemId } = parsed.data;

    const categoryMap = {
      badge: 'profile_badge',
      frame: 'profile_frame',
      effect: 'profile_effect',
      theme: 'theme',
    } as const;

    if (itemId !== null) {
      const [itemRow] = await db
        .select()
        .from(storeItems)
        .where(eq(storeItems.id, itemId))
        .limit(1);

      if (!itemRow || itemRow.category !== categoryMap[slot]) {
        res.status(404).json({ error: 'Store cosmetic item not found for this slot' });
        return;
      }

      const ownedIds = await getUserOwnedItemIds(me.id);
      const allowed = canUserAccessStoreItem({
        tier,
        ownedIds,
        itemId: itemRow.id,
        includedInTier: itemRow.includedInTier,
      });

      if (!allowed) {
        res.status(403).json({
          error: 'Purchase this item in the VibeChat Store or upgrade your subscription to equip it.',
        });
        return;
      }
    }

    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (slot === 'badge') updates.equippedBadgeId = itemId;
    if (slot === 'frame') updates.equippedFrameId = itemId;
    if (slot === 'effect') updates.equippedEffectId = itemId;
    if (slot === 'theme') updates.equippedThemeId = itemId;

    const [updated] = await db.update(users).set(updates).where(eq(users.id, me.id)).returning();
    res.json({
      user: serializeSelf(updated, {
        businessVerified: synced?.businessVerified ?? false,
        businessName: synced?.businessName ?? null,
      }),
    });
  } catch (err) {
    console.error('POST /api/me/cosmetics error:', err);
    res.status(500).json({ error: 'Failed to equip cosmetic' });
  }
});

// VibeChat Pro Account Insights (Server-Enforced Pro Entitlement)
app.get('/api/me/insights', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const user = synced?.user ?? me;
    const tier = user.subscriptionTier as SubscriptionTier;

    if (!isTierAtLeast(tier, 'pro')) {
      res.status(403).json({
        error: 'Advanced Account Insights requires an active VibeChat Pro subscription.',
        requiredTier: 'pro',
      });
      return;
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [totalMsgRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(eq(messages.senderId, me.id));

    const [msg30Row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(eq(messages.senderId, me.id), gte(messages.createdAt, thirtyDaysAgo)));

    const memberRows = await db
      .select({
        convId: conversations.id,
        type: conversations.type,
        name: conversations.name,
      })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(and(eq(conversationMembers.userId, me.id), eq(conversationMembers.status, 'active')));

    const callRows = await db
      .select({ durationSeconds: callLogs.durationSeconds })
      .from(callLogs)
      .where(or(eq(callLogs.callerId, me.id), eq(callLogs.calleeId, me.id)));

    const [starRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(starredMessages)
      .where(eq(starredMessages.userId, me.id));

    const [statusRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(statuses)
      .where(eq(statuses.userId, me.id));

    const recentMessages = await db
      .select({
        createdAt: messages.createdAt,
        conversationId: messages.conversationId,
      })
      .from(messages)
      .where(and(eq(messages.senderId, me.id), gte(messages.createdAt, fourteenDaysAgo)));

    const dailyMap = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      dailyMap.set(d, 0);
    }
    const convCounts = new Map<number, number>();
    for (const m of recentMessages) {
      const key = m.createdAt.toISOString().slice(0, 10);
      if (dailyMap.has(key)) dailyMap.set(key, (dailyMap.get(key) ?? 0) + 1);
      convCounts.set(m.conversationId, (convCounts.get(m.conversationId) ?? 0) + 1);
    }

    const convNameMap = new Map(memberRows.map((c) => [c.convId, { name: c.name || 'Chat', type: c.type }]));
    const topConversations = Array.from(convCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, count]) => ({
        id,
        name: convNameMap.get(id)?.name || 'Direct Chat',
        type: convNameMap.get(id)?.type || 'direct',
        count,
      }));

    res.json({
      insights: {
        tier,
        totalMessagesSent: totalMsgRow?.count ?? 0,
        messagesLast30Days: msg30Row?.count ?? 0,
        totalConversations: memberRows.length,
        groupCount: memberRows.filter((c) => c.type === 'group' || c.type === 'community').length,
        callsCount: callRows.length,
        totalCallMinutes: Math.round(
          callRows.reduce((sum, c) => sum + (c.durationSeconds || 0), 0) / 60
        ),
        starredCount: starRow?.count ?? 0,
        statusesPosted: statusRow?.count ?? 0,
        dailyActivity: Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count })),
        topConversations,
      },
    });
  } catch (err) {
    console.error('GET /api/me/insights error:', err);
    res.status(500).json({ error: 'Failed to load account insights' });
  }
});

// Pro Group Management Insights
app.get('/api/conversations/:id/insights', requireAuth, async (req: AuthRequest, res) => {
  const convId = parseId(req.params.id);
  if (!convId) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    if (!isTierAtLeast(synced?.user?.subscriptionTier ?? 'free', 'pro')) {
      res.status(403).json({ error: 'Group insights require VibeChat Pro.' });
      return;
    }
    const member = await getMemberRecord(convId, me.id);
    if (!member || member.status !== 'active' || (member.role !== 'owner' && member.role !== 'admin')) {
      res.status(403).json({ error: 'Only group admins can view group insights.' });
      return;
    }

    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [totalRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(eq(messages.conversationId, convId));
    const [weekRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(eq(messages.conversationId, convId), gte(messages.createdAt, weekAgo)));
    const activeMembers = await db
      .select({
        senderId: messages.senderId,
        displayName: users.displayName,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .where(and(eq(messages.conversationId, convId), gte(messages.createdAt, weekAgo)))
      .groupBy(messages.senderId, users.displayName)
      .orderBy(desc(sql`count(*)`))
      .limit(5);

    res.json({
      insights: {
        totalMessages: totalRow?.count ?? 0,
        weeklyMessages: weekRow?.count ?? 0,
        topContributors: activeMembers,
      },
    });
  } catch (err) {
    console.error('GET /api/conversations/:id/insights error:', err);
    res.status(500).json({ error: 'Failed to load group insights' });
  }
});

// ------------------------------------------------------------
// PUBLIC DISCOVER ADVERTISEMENTS (NEVER SHOWN IN PRIVATE CHATS; HIDDEN FOR PLUS/PRO)
// ------------------------------------------------------------
app.get('/api/ads/discover', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const tier = (synced?.user?.subscriptionTier ?? me.subscriptionTier) as SubscriptionTier;

    // VibeChat Plus and Pro enjoy a 100% advertisement-free experience
    if (isTierAtLeast(tier, 'plus')) {
      res.json({ ads: [], adFree: true });
      return;
    }

    const now = new Date();
    const rows = await db
      .select()
      .from(adCampaigns)
      .where(
        and(
          eq(adCampaigns.status, 'active'),
          lte(adCampaigns.startAt, now),
          or(isNull(adCampaigns.endAt), gt(adCampaigns.endAt, now))!
        )
      )
      .orderBy(desc(adCampaigns.createdAt))
      .limit(6);

    res.json({
      adFree: false,
      ads: rows.map((a) => ({
        id: a.id,
        title: a.title,
        sponsorName: a.sponsorName,
        headline: a.headline,
        body: a.body,
        bannerUrl: a.bannerUrl,
        destinationUrl: a.destinationUrl,
        ctaLabel: a.ctaLabel,
        placement: a.placement,
        status: a.status,
        startAt: a.startAt.toISOString(),
        endAt: a.endAt?.toISOString() ?? null,
        impressionsCount: a.impressionsCount,
        clicksCount: a.clicksCount,
        budgetNgn: a.budgetNgn,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/ads/discover error:', err);
    res.status(500).json({ error: 'Failed to load discover promotions' });
  }
});

app.post('/api/ads/:id/impression', requireAuth, rateLimit(60), async (req: AuthRequest, res) => {
  const adId = parseId(req.params.id);
  if (!adId) {
    res.status(400).json({ error: 'Invalid ad ID' });
    return;
  }
  try {
    await db
      .update(adCampaigns)
      .set({ impressionsCount: sql`${adCampaigns.impressionsCount} + 1` })
      .where(eq(adCampaigns.id, adId));
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/ads/:id/impression error:', err);
    res.status(500).json({ error: 'Failed to record impression' });
  }
});

app.post('/api/ads/:id/click', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  const adId = parseId(req.params.id);
  if (!adId) {
    res.status(400).json({ error: 'Invalid ad ID' });
    return;
  }
  try {
    await db
      .update(adCampaigns)
      .set({ clicksCount: sql`${adCampaigns.clicksCount} + 1` })
      .where(eq(adCampaigns.id, adId));
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/ads/:id/click error:', err);
    res.status(500).json({ error: 'Failed to record click' });
  }
});

// ------------------------------------------------------------
// VIBECHAT BUSINESS ACCOUNTS
// ------------------------------------------------------------
const serializeBusinessProfile = (b: typeof businessProfiles.$inferSelect) => ({
  id: b.id,
  userId: b.userId,
  businessName: b.businessName,
  category: b.category,
  description: b.description,
  address: b.address,
  website: b.website,
  supportEmail: b.supportEmail,
  phone: b.phone,
  businessHours: b.businessHours,
  planTier: b.planTier as 'none' | 'starter' | 'growth',
  planStatus: b.planStatus as 'inactive' | 'active' | 'cancelled' | 'expired',
  planExpiresAt: b.planExpiresAt?.toISOString() ?? null,
  verificationStatus: b.verificationStatus as 'unverified' | 'pending' | 'verified' | 'rejected',
  verificationNote: b.verificationNote,
  greetingMessage: b.greetingMessage,
  awayMessage: b.awayMessage,
  quickReplies: b.quickReplies ?? [],
  announcementText: b.announcementText,
  announcementUpdatedAt: b.announcementUpdatedAt?.toISOString() ?? null,
  accentColor: b.accentColor,
  profileViews: b.profileViews,
  inquiriesCount: b.inquiriesCount,
  updatedAt: b.updatedAt.toISOString(),
});

app.get('/api/business/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    res.json({
      business: synced?.businessProfile ? serializeBusinessProfile(synced.businessProfile) : null,
      plans: BUSINESS_PLANS,
    });
  } catch (err) {
    console.error('GET /api/business/me error:', err);
    res.status(500).json({ error: 'Failed to load business profile' });
  }
});

const upsertBusinessSchema = z.object({
  businessName: z.string().trim().min(2).max(80),
  category: z.string().trim().min(2).max(60).default('Retail & Commerce'),
  description: z.string().trim().max(400).default(''),
  address: z.string().trim().max(180).default(''),
  website: z.string().trim().max(240).default(''),
  supportEmail: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(32).default(''),
  businessHours: z.string().trim().max(120).default('Mon–Sat · 9:00 AM – 6:00 PM'),
  greetingMessage: z.string().trim().max(400).default(''),
  awayMessage: z.string().trim().max(400).default(''),
  quickReplies: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        shortcut: z.string().trim().min(1).max(24),
        text: z.string().trim().min(1).max(400),
      })
    )
    .max(25)
    .default([]),
  announcementText: z.string().trim().max(500).default(''),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#25d366'),
});

app.put('/api/business/me', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  const parsed = upsertBusinessSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid business details' });
    return;
  }
  if (parsed.data.website && !isSafeExternalUrl(parsed.data.website)) {
    res.status(400).json({ error: 'Website URL must start with https:// or http://' });
    return;
  }

  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const existing = synced?.businessProfile;
    const hasPaidPlan = existing && existing.planStatus === 'active' && existing.planTier !== 'none';

    if (!hasPaidPlan) {
      res.status(403).json({
        error: 'Subscribe to Business Starter (₦2,500/mo) or Business Growth (₦5,000/mo) to publish business tools.',
      });
      return;
    }

    const maxQuickReplies = existing.planTier === 'growth' ? 25 : 10;
    const trimmedQuickReplies = parsed.data.quickReplies.slice(0, maxQuickReplies);
    const announcementText =
      existing.planTier === 'growth' ? parsed.data.announcementText : existing.announcementText;

    const now = new Date();
    const announcementChanged = announcementText !== existing.announcementText && announcementText.length > 0;

    const [updated] = await db
      .update(businessProfiles)
      .set({
        businessName: parsed.data.businessName,
        category: parsed.data.category,
        description: parsed.data.description,
        address: parsed.data.address,
        website: parsed.data.website,
        supportEmail: parsed.data.supportEmail,
        phone: parsed.data.phone,
        businessHours: parsed.data.businessHours,
        greetingMessage: parsed.data.greetingMessage,
        awayMessage: parsed.data.awayMessage,
        quickReplies: trimmedQuickReplies,
        announcementText,
        announcementUpdatedAt: announcementChanged ? now : existing.announcementUpdatedAt,
        accentColor: parsed.data.accentColor,
        updatedAt: now,
      })
      .where(eq(businessProfiles.id, existing.id))
      .returning();

    res.json({ business: serializeBusinessProfile(updated) });
  } catch (err) {
    console.error('PUT /api/business/me error:', err);
    res.status(500).json({ error: 'Failed to save business profile' });
  }
});

app.post('/api/business/verify-request', requireAuth, rateLimit(10), async (req: AuthRequest, res) => {
  try {
    const me = await resolveDbUser(req);
    const synced = await syncUserMonetizationState(me.id);
    const biz = synced?.businessProfile;
    if (!biz || biz.planStatus !== 'active' || biz.planTier !== 'growth') {
      res.status(403).json({
        error: 'Business Verified badge review requires an active Business Verified Growth plan (₦5,000/mo).',
      });
      return;
    }

    const [updated] = await db
      .update(businessProfiles)
      .set({
        verificationStatus: 'pending',
        verificationNote: 'Submitted for verification review',
        updatedAt: new Date(),
      })
      .where(eq(businessProfiles.id, biz.id))
      .returning();

    await writeAuditLog({
      actorUserId: me.id,
      action: 'business.verification_requested',
      targetType: 'business_profile',
      targetId: String(biz.id),
      ipAddress: getClientIp(req),
    });

    res.json({ business: serializeBusinessProfile(updated) });
  } catch (err) {
    console.error('POST /api/business/verify-request error:', err);
    res.status(500).json({ error: 'Failed to request business verification' });
  }
});

app.get('/api/business/user/:userId', requireAuth, async (req: AuthRequest, res) => {
  const targetUserId = parseId(req.params.userId);
  if (!targetUserId) {
    res.status(400).json({ error: 'Invalid user ID' });
    return;
  }
  try {
    const me = await resolveDbUser(req);
    const [biz] = await db
      .select()
      .from(businessProfiles)
      .where(and(eq(businessProfiles.userId, targetUserId), eq(businessProfiles.planStatus, 'active')))
      .limit(1);

    if (!biz) {
      res.json({ business: null });
      return;
    }

    if (me.id !== targetUserId) {
      await db
        .update(businessProfiles)
        .set({ profileViews: sql`${businessProfiles.profileViews} + 1` })
        .where(eq(businessProfiles.id, biz.id));
    }

    res.json({ business: serializeBusinessProfile(biz) });
  } catch (err) {
    console.error('GET /api/business/user/:userId error:', err);
    res.status(500).json({ error: 'Failed to fetch business profile' });
  }
});

app.post('/api/business/user/:userId/inquiry', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  const targetUserId = parseId(req.params.userId);
  if (!targetUserId) {
    res.status(400).json({ error: 'Invalid user ID' });
    return;
  }
  try {
    await db
      .update(businessProfiles)
      .set({ inquiriesCount: sql`${businessProfiles.inquiriesCount} + 1` })
      .where(and(eq(businessProfiles.userId, targetUserId), eq(businessProfiles.planStatus, 'active')));
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/business/user/:userId/inquiry error:', err);
    res.status(500).json({ error: 'Failed to record inquiry' });
  }
});

// Public business announcements showcase in Discover (only active Growth businesses with announcements)
app.get('/api/business/announcements', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        biz: businessProfiles,
        ownerName: users.displayName,
        ownerAvatar: users.avatarUrl,
      })
      .from(businessProfiles)
      .innerJoin(users, eq(businessProfiles.userId, users.id))
      .where(
        and(
          eq(businessProfiles.planStatus, 'active'),
          eq(businessProfiles.planTier, 'growth'),
          ne(businessProfiles.announcementText, '')
        )
      )
      .orderBy(desc(businessProfiles.announcementUpdatedAt))
      .limit(10);

    res.json({
      announcements: rows.map((r) => ({
        userId: r.biz.userId,
        businessName: r.biz.businessName,
        category: r.biz.category,
        verified: r.biz.verificationStatus === 'verified',
        announcementText: r.biz.announcementText,
        accentColor: r.biz.accentColor,
        ownerAvatar: r.ownerAvatar,
        updatedAt: (r.biz.announcementUpdatedAt || r.biz.updatedAt).toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/business/announcements error:', err);
    res.status(500).json({ error: 'Failed to load business announcements' });
  }
});

// ------------------------------------------------------------
// ADMIN REVENUE DASHBOARD (STRICT RBAC PROTECTION)
// ------------------------------------------------------------
function parseDateRangeBounds(query: { range?: unknown; from?: unknown; to?: unknown }) {
  const now = new Date();
  const range = typeof query.range === 'string' ? query.range : '30d';
  let start: Date | null = null;
  let end: Date | null = null;

  if (query.from && typeof query.from === 'string') {
    const d = new Date(query.from);
    if (!Number.isNaN(d.getTime())) start = d;
  }
  if (query.to && typeof query.to === 'string') {
    const d = new Date(query.to);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      end = d;
    }
  }

  if (!start) {
    if (range === '7d') start = new Date(now.getTime() - 7 * 86_400_000);
    else if (range === '30d') start = new Date(now.getTime() - 30 * 86_400_000);
    else if (range === '90d') start = new Date(now.getTime() - 90 * 86_400_000);
  }
  return { start, end };
}

app.get('/api/admin/overview', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;

  try {
    const { start, end } = parseDateRangeBounds(req.query);
    const txConditions = [];
    if (start) txConditions.push(gte(paymentTransactions.createdAt, start));
    if (end) txConditions.push(lte(paymentTransactions.createdAt, end));

    const allTx = await db
      .select()
      .from(paymentTransactions)
      .where(txConditions.length > 0 ? and(...txConditions) : undefined)
      .orderBy(asc(paymentTransactions.createdAt));

    const allUsers = await db.select().from(users);
    const allSubs = await db.select().from(subscriptions);
    const allAds = await db.select().from(adCampaigns);
    const allBiz = await db.select().from(businessProfiles);

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const successfulTx = allTx.filter((t) => t.status === 'success');
    const totalRevenueNgn = successfulTx.reduce((s, t) => s + t.amountNgn, 0);

    const allTimeSuccessfulMonth = await db
      .select({ amountNgn: paymentTransactions.amountNgn })
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.status, 'success'), gte(paymentTransactions.createdAt, monthStart)));
    const monthlyRevenueNgn = allTimeSuccessfulMonth.reduce((s, t) => s + t.amountNgn, 0);

    const plusSubscribers = allUsers.filter(
      (u) =>
        u.subscriptionTier === 'plus' &&
        (!u.subscriptionExpiresAt || u.subscriptionExpiresAt.getTime() > Date.now())
    ).length;
    const proSubscribers = allUsers.filter(
      (u) =>
        u.subscriptionTier === 'pro' &&
        (!u.subscriptionExpiresAt || u.subscriptionExpiresAt.getTime() > Date.now())
    ).length;

    const failedPayments = allTx.filter((t) => t.status === 'failed').length;
    const refundedPayments = allTx.filter((t) => t.status === 'refunded').length;
    const cancellationsCount = allSubs.filter(
      (s) => s.status === 'cancelled' || s.cancelAtPeriodEnd
    ).length;

    const storeTx = successfulTx.filter((t) => t.purpose === 'store_item');
    const bizTx = successfulTx.filter((t) => t.purpose === 'business_plan');
    const subTx = successfulTx.filter((t) => t.purpose === 'subscription');

    const totalAdImpressions = allAds.reduce((s, a) => s + a.impressionsCount, 0);
    const totalAdClicks = allAds.reduce((s, a) => s + a.clicksCount, 0);
    const adCtrPercent =
      totalAdImpressions > 0 ? Number(((totalAdClicks / totalAdImpressions) * 100).toFixed(2)) : 0;

    const seriesMap = new Map<string, { revenueNgn: number; count: number }>();
    for (const tx of successfulTx) {
      const dateKey = tx.createdAt.toISOString().slice(0, 10);
      const prev = seriesMap.get(dateKey) ?? { revenueNgn: 0, count: 0 };
      seriesMap.set(dateKey, {
        revenueNgn: prev.revenueNgn + tx.amountNgn,
        count: prev.count + 1,
      });
    }

    res.json({
      overview: {
        totalRevenueNgn,
        monthlyRevenueNgn,
        activeSubscribers: plusSubscribers + proSubscribers,
        plusSubscribers,
        proSubscribers,
        freeUsers: Math.max(0, allUsers.length - (plusSubscribers + proSubscribers)),
        totalTransactions: allTx.length,
        successfulPayments: successfulTx.length,
        failedPayments,
        refundedPayments,
        cancellationsCount,
        storePurchasesCount: storeTx.length,
        storeRevenueNgn: storeTx.reduce((s, t) => s + t.amountNgn, 0),
        businessRevenueNgn: bizTx.reduce((s, t) => s + t.amountNgn, 0),
        activeBusinessAccounts: allBiz.filter((b) => b.planStatus === 'active').length,
        totalAdImpressions,
        totalAdClicks,
        adCtrPercent,
        revenueSeries: Array.from(seriesMap.entries()).map(([date, val]) => ({
          date,
          revenueNgn: val.revenueNgn,
          count: val.count,
        })),
        purposeBreakdown: [
          {
            purpose: 'Subscriptions',
            revenueNgn: subTx.reduce((s, t) => s + t.amountNgn, 0),
            count: subTx.length,
          },
          {
            purpose: 'Digital Store',
            revenueNgn: storeTx.reduce((s, t) => s + t.amountNgn, 0),
            count: storeTx.length,
          },
          {
            purpose: 'Business Accounts',
            revenueNgn: bizTx.reduce((s, t) => s + t.amountNgn, 0),
            count: bizTx.length,
          },
        ],
      },
    });
  } catch (err) {
    console.error('GET /api/admin/overview error:', err);
    res.status(500).json({ error: 'Failed to load admin overview' });
  }
});

app.get('/api/admin/transactions', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;

  try {
    const { start, end } = parseDateRangeBounds(req.query);
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const providerFilter = typeof req.query.provider === 'string' ? req.query.provider.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const conditions = [];
    if (start) conditions.push(gte(paymentTransactions.createdAt, start));
    if (end) conditions.push(lte(paymentTransactions.createdAt, end));
    if (statusFilter && ['pending', 'success', 'failed', 'refunded'].includes(statusFilter)) {
      conditions.push(eq(paymentTransactions.status, statusFilter));
    }
    if (providerFilter && ['paystack', 'flutterwave'].includes(providerFilter)) {
      conditions.push(eq(paymentTransactions.provider, providerFilter));
    }

    const rows = await db
      .select({
        tx: paymentTransactions,
        userEmail: users.email,
        userDisplayName: users.displayName,
      })
      .from(paymentTransactions)
      .innerJoin(users, eq(paymentTransactions.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(200);

    const filtered = q
      ? rows.filter(
          (r) =>
            r.tx.reference.toLowerCase().includes(q) ||
            r.userEmail.toLowerCase().includes(q) ||
            r.userDisplayName.toLowerCase().includes(q) ||
            r.tx.targetId.toLowerCase().includes(q)
        )
      : rows;

    res.json({
      transactions: filtered.map((r) => ({
        id: r.tx.id,
        reference: r.tx.reference,
        provider: r.tx.provider,
        providerTxId: r.tx.providerTxId,
        userId: r.tx.userId,
        userEmail: r.userEmail,
        userDisplayName: r.userDisplayName,
        purpose: r.tx.purpose,
        targetId: r.tx.targetId,
        amountNgn: r.tx.amountNgn,
        currency: r.tx.currency,
        channel: r.tx.channel,
        status: r.tx.status,
        failureReason: r.tx.failureReason,
        verifiedAt: r.tx.verifiedAt?.toISOString() ?? null,
        refundedAt: r.tx.refundedAt?.toISOString() ?? null,
        createdAt: r.tx.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/admin/transactions error:', err);
    res.status(500).json({ error: 'Failed to load transaction ledger' });
  }
});

app.post('/api/admin/transactions/:id/refund', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;

  const txId = parseId(req.params.id);
  if (!txId) {
    res.status(400).json({ error: 'Invalid transaction ID' });
    return;
  }

  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : 'Admin refund';
  try {
    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, txId))
      .limit(1);

    if (!txRow) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }

    // Best-effort gateway refund call if configured
    let gatewayRefunded = false;
    if (txRow.provider === 'paystack') {
      gatewayRefunded = await refundPaystackTransaction(
        txRow.providerTxId || txRow.reference,
        txRow.amountNgn
      );
    } else if (txRow.provider === 'flutterwave' && txRow.providerTxId) {
      gatewayRefunded = await refundFlutterwaveTransaction(txRow.providerTxId, txRow.amountNgn);
    }

    const result = await revokeRefundedTransaction({
      transactionId: txId,
      actorUserId: admin.id,
      reason,
      ipAddress: getClientIp(req),
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    res.json({ transaction: result.transaction, gatewayRefunded });
  } catch (err) {
    console.error('POST /api/admin/transactions/:id/refund error:', err);
    res.status(500).json({ error: 'Failed to process refund' });
  }
});

// Admin Advertisement Campaigns
const adCampaignSchema = z.object({
  title: z.string().trim().min(2).max(80),
  sponsorName: z.string().trim().min(2).max(60),
  headline: z.string().trim().min(3).max(120),
  body: z.string().trim().min(5).max(300),
  bannerUrl: z.string().max(10_000_000).nullable().optional(),
  destinationUrl: z.string().trim().min(8).max(400),
  ctaLabel: z.string().trim().min(2).max(32).default('Learn more'),
  status: z.enum(['active', 'paused', 'scheduled', 'ended']).default('active'),
  startAt: z.string().optional(),
  endAt: z.string().nullable().optional(),
  budgetNgn: z.number().int().min(0).max(50_000_000).default(0),
});

app.get('/api/admin/ads', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  try {
    const rows = await db.select().from(adCampaigns).orderBy(desc(adCampaigns.createdAt)).limit(100);
    res.json({
      ads: rows.map((a) => ({
        id: a.id,
        title: a.title,
        sponsorName: a.sponsorName,
        headline: a.headline,
        body: a.body,
        bannerUrl: a.bannerUrl,
        destinationUrl: a.destinationUrl,
        ctaLabel: a.ctaLabel,
        placement: a.placement,
        status: a.status,
        startAt: a.startAt.toISOString(),
        endAt: a.endAt?.toISOString() ?? null,
        impressionsCount: a.impressionsCount,
        clicksCount: a.clicksCount,
        budgetNgn: a.budgetNgn,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/admin/ads error:', err);
    res.status(500).json({ error: 'Failed to load ad campaigns' });
  }
});

app.post('/api/admin/ads', requireAuth, rateLimit(30), async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;

  const parsed = adCampaignSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign payload' });
    return;
  }
  if (!isSafeExternalUrl(parsed.data.destinationUrl)) {
    res.status(400).json({ error: 'Destination URL must use https:// or http://' });
    return;
  }
  if (!isSafeMediaUrl(parsed.data.bannerUrl)) {
    res.status(400).json({ error: 'Unsupported banner URL' });
    return;
  }

  try {
    const startAt = parsed.data.startAt ? new Date(parsed.data.startAt) : new Date();
    const endAt = parsed.data.endAt ? new Date(parsed.data.endAt) : null;
    if (Number.isNaN(startAt.getTime()) || (endAt && Number.isNaN(endAt.getTime()))) {
      res.status(400).json({ error: 'Invalid schedule dates' });
      return;
    }

    const [created] = await db
      .insert(adCampaigns)
      .values({
        createdById: admin.id,
        title: parsed.data.title,
        sponsorName: parsed.data.sponsorName,
        headline: parsed.data.headline,
        body: parsed.data.body,
        bannerUrl: parsed.data.bannerUrl ?? null,
        destinationUrl: parsed.data.destinationUrl,
        ctaLabel: parsed.data.ctaLabel,
        placement: 'discover',
        status: parsed.data.status,
        startAt,
        endAt,
        budgetNgn: parsed.data.budgetNgn,
      })
      .returning();

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'admin.ad.created',
      targetType: 'ad_campaign',
      targetId: String(created.id),
      metadata: { title: created.title },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ ad: created });
  } catch (err) {
    console.error('POST /api/admin/ads error:', err);
    res.status(500).json({ error: 'Failed to create ad campaign' });
  }
});

app.patch('/api/admin/ads/:id', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  const adId = parseId(req.params.id);
  if (!adId) {
    res.status(400).json({ error: 'Invalid ad ID' });
    return;
  }

  const parsed = adCampaignSchema.partial().safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign update' });
    return;
  }
  if (parsed.data.destinationUrl && !isSafeExternalUrl(parsed.data.destinationUrl)) {
    res.status(400).json({ error: 'Destination URL must use https:// or http://' });
    return;
  }
  if (parsed.data.bannerUrl !== undefined && !isSafeMediaUrl(parsed.data.bannerUrl)) {
    res.status(400).json({ error: 'Unsupported banner URL' });
    return;
  }

  try {
    const updates: Partial<typeof adCampaigns.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
    if (parsed.data.sponsorName !== undefined) updates.sponsorName = parsed.data.sponsorName;
    if (parsed.data.headline !== undefined) updates.headline = parsed.data.headline;
    if (parsed.data.body !== undefined) updates.body = parsed.data.body;
    if (parsed.data.bannerUrl !== undefined) updates.bannerUrl = parsed.data.bannerUrl;
    if (parsed.data.destinationUrl !== undefined) updates.destinationUrl = parsed.data.destinationUrl;
    if (parsed.data.ctaLabel !== undefined) updates.ctaLabel = parsed.data.ctaLabel;
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.budgetNgn !== undefined) updates.budgetNgn = parsed.data.budgetNgn;
    if (parsed.data.startAt !== undefined) updates.startAt = new Date(parsed.data.startAt);
    if (parsed.data.endAt !== undefined) {
      updates.endAt = parsed.data.endAt ? new Date(parsed.data.endAt) : null;
    }

    const [updated] = await db
      .update(adCampaigns)
      .set(updates)
      .where(eq(adCampaigns.id, adId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Ad campaign not found' });
      return;
    }

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'admin.ad.updated',
      targetType: 'ad_campaign',
      targetId: String(adId),
      metadata: { status: updated.status },
      ipAddress: getClientIp(req),
    });

    res.json({ ad: updated });
  } catch (err) {
    console.error('PATCH /api/admin/ads/:id error:', err);
    res.status(500).json({ error: 'Failed to update ad campaign' });
  }
});

app.delete('/api/admin/ads/:id', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  const adId = parseId(req.params.id);
  if (!adId) {
    res.status(400).json({ error: 'Invalid ad ID' });
    return;
  }
  try {
    await db.delete(adCampaigns).where(eq(adCampaigns.id, adId));
    await writeAuditLog({
      actorUserId: admin.id,
      action: 'admin.ad.deleted',
      targetType: 'ad_campaign',
      targetId: String(adId),
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/admin/ads/:id error:', err);
    res.status(500).json({ error: 'Failed to delete ad campaign' });
  }
});

// Admin Business Verification Queue
app.get('/api/admin/businesses', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  try {
    const rows = await db
      .select({
        biz: businessProfiles,
        ownerEmail: users.email,
        ownerName: users.displayName,
      })
      .from(businessProfiles)
      .innerJoin(users, eq(businessProfiles.userId, users.id))
      .orderBy(desc(businessProfiles.updatedAt))
      .limit(100);

    res.json({
      businesses: rows.map((r) => ({
        ...serializeBusinessProfile(r.biz),
        ownerEmail: r.ownerEmail,
        ownerName: r.ownerName,
      })),
    });
  } catch (err) {
    console.error('GET /api/admin/businesses error:', err);
    res.status(500).json({ error: 'Failed to load business accounts' });
  }
});

app.patch('/api/admin/businesses/:userId/verification', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;

  const targetUserId = parseId(req.params.userId);
  const schema = z.object({
    status: z.enum(['verified', 'rejected', 'pending', 'unverified']),
    note: z.string().trim().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!targetUserId || !parsed.success) {
    res.status(400).json({ error: 'Invalid verification decision' });
    return;
  }

  try {
    const [updated] = await db
      .update(businessProfiles)
      .set({
        verificationStatus: parsed.data.status,
        verificationNote: parsed.data.note || null,
        updatedAt: new Date(),
      })
      .where(eq(businessProfiles.userId, targetUserId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Business profile not found' });
      return;
    }

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'admin.business.verification_updated',
      targetType: 'business_profile',
      targetId: String(updated.id),
      metadata: { userId: targetUserId, status: parsed.data.status, note: parsed.data.note },
      ipAddress: getClientIp(req),
    });

    res.json({ business: serializeBusinessProfile(updated) });
  } catch (err) {
    console.error('PATCH /api/admin/businesses/:userId/verification error:', err);
    res.status(500).json({ error: 'Failed to update business verification' });
  }
});

// Admin Users & Audit Logs
app.get('/api/admin/users', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  try {
    const rows = await db.select().from(users).orderBy(desc(users.createdAt)).limit(150);
    res.json({ users: rows.map((u) => serializeSelf(u)) });
  } catch (err) {
    console.error('GET /api/admin/users error:', err);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

app.patch('/api/admin/users/:id/role', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  const targetId = parseId(req.params.id);
  const schema = z.object({ role: z.enum(['user', 'admin']) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!targetId || !parsed.success) {
    res.status(400).json({ error: 'Invalid role payload' });
    return;
  }
  if (targetId === admin.id && parsed.data.role !== 'admin') {
    res.status(400).json({ error: 'Cannot remove your own admin role.' });
    return;
  }
  try {
    const [updated] = await db
      .update(users)
      .set({ role: parsed.data.role, updatedAt: new Date() })
      .where(eq(users.id, targetId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await writeAuditLog({
      actorUserId: admin.id,
      action: 'admin.user.role_changed',
      targetType: 'user',
      targetId: String(targetId),
      metadata: { role: parsed.data.role },
      ipAddress: getClientIp(req),
    });
    res.json({ user: serializeSelf(updated) });
  } catch (err) {
    console.error('PATCH /api/admin/users/:id/role error:', err);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

app.get('/api/admin/audit-logs', requireAuth, async (req: AuthRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  try {
    const rows = await db
      .select({
        log: auditLogs,
        actorEmail: users.email,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(120);

    res.json({
      logs: rows.map((r) => ({
        id: r.log.id,
        actorUserId: r.log.actorUserId,
        actorEmail: r.actorEmail ?? 'system',
        action: r.log.action,
        targetType: r.log.targetType,
        targetId: r.log.targetId,
        metadata: r.log.metadata,
        ipAddress: r.log.ipAddress,
        createdAt: r.log.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/admin/audit-logs error:', err);
    res.status(500).json({ error: 'Failed to load audit logs' });
  }
});

// ------------------------------------------------------------
// HTTP SERVER + WEBSOCKETS (REAL-TIME MESSAGING & WEBRTC SIGNALING)
// ------------------------------------------------------------
const httpServer = http.createServer(app);
const wss = new WebSocketServer({
  server: httpServer,
  path: '/ws',
  maxPayload: 512 * 1024,
});

// Short-lived buffer so call offers/ICE candidates survive brief mobile reconnects across distance
const pendingCallSignals = new Map<
  number,
  Array<{ payload: Record<string, unknown>; expiresAt: number }>
>();
const CALL_SIGNAL_TTL_MS = 25_000;

const deliverCallSignal = (userId: number, payload: Record<string, unknown>, bufferIfOffline = true) => {
  const sockets = userSockets.get(userId);
  let sent = false;
  if (sockets && sockets.size > 0) {
    const raw = JSON.stringify(payload);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(raw);
        sent = true;
      }
    }
  }
  if (!sent && bufferIfOffline) {
    const now = Date.now();
    const list = (pendingCallSignals.get(userId) || []).filter((item) => item.expiresAt > now);
    if (list.length < 64) {
      list.push({ payload, expiresAt: now + CALL_SIGNAL_TTL_MS });
      pendingCallSignals.set(userId, list);
    }
  }
};

// Lightweight short-lived auth/membership cache so relayed media frames forward in <0.2ms without DB hits
const relayBlockCache = new Map<string, { blocked: boolean; expiresAt: number }>();
const relayMembersCache = new Map<number, { ids: number[]; expiresAt: number }>();

const isBlockedCached = async (a: number, b: number): Promise<boolean> => {
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  const now = Date.now();
  const hit = relayBlockCache.get(key);
  if (hit && hit.expiresAt > now) return hit.blocked;
  const blocked = await isBlockedBetween(a, b);
  relayBlockCache.set(key, { blocked, expiresAt: now + 30_000 });
  return blocked;
};

const getMembersCached = async (convId: number): Promise<number[]> => {
  const now = Date.now();
  const hit = relayMembersCache.get(convId);
  if (hit && hit.expiresAt > now) return hit.ids;
  const ids = await getConversationMemberIds(convId);
  relayMembersCache.set(convId, { ids, expiresAt: now + 15_000 });
  return ids;
};

// Keep-alive ping so mobile carriers & Cloud Run proxies don't drop long-distance calls
const wsKeepAliveTimer = setInterval(() => {
  for (const sockets of userSockets.values()) {
    for (const client of sockets) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.ping();
        } catch {
          // ignore
        }
      }
    }
  }
}, 25_000);
wsKeepAliveTimer.unref();

// Periodic eviction of expired in-memory rate limits, link previews, relay caches & queued signals
const memoryPruneTimer = setInterval(() => {
  const now = Date.now();
  const rateCutoff = now - 60_000;
  for (const [key, stamps] of rateBuckets.entries()) {
    const active = stamps.filter((t) => t > rateCutoff);
    if (active.length === 0) rateBuckets.delete(key);
    else if (active.length !== stamps.length) rateBuckets.set(key, active);
  }
  for (const [key, entry] of relayBlockCache.entries()) {
    if (entry.expiresAt <= now) relayBlockCache.delete(key);
  }
  for (const [convId, entry] of relayMembersCache.entries()) {
    if (entry.expiresAt <= now) relayMembersCache.delete(convId);
  }
  for (const [uid, list] of pendingCallSignals.entries()) {
    const active = list.filter((s) => s.expiresAt > now);
    if (active.length === 0) pendingCallSignals.delete(uid);
    else if (active.length !== list.length) pendingCallSignals.set(uid, active);
  }
  for (const [url, entry] of linkPreviewCache.entries()) {
    if (entry.expiresAt <= now) linkPreviewCache.delete(url);
  }
}, 5 * 60 * 1000);
memoryPruneTimer.unref();

wss.on('connection', async (ws, req) => {
  let authedUserId: number | null = null;
  let authedName = 'VibeChat User';
  let authedAvatar: string | null = null;

  try {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost:3000'}`);
    const token = url.searchParams.get('token');
    if (!token) {
      ws.close(4001, 'Missing auth token');
      return;
    }
    let dbUser;
    if (isLinkedDeviceToken(token)) {
      const verified = await verifyLinkedDeviceToken(token);
      if (!verified) {
        ws.close(4003, 'Linked device expired or revoked');
        return;
      }
      dbUser = await getOrCreateUser({
        uid: verified.uid,
        email: verified.email,
      });
    } else {
      const decoded = await adminAuth.verifyIdToken(token);
      dbUser = await getOrCreateUser({
        uid: decoded.uid,
        email: decoded.email ?? '',
        phone: typeof decoded.phone_number === 'string' ? decoded.phone_number : undefined,
        displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
        avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined,
      });
    }
    authedUserId = dbUser.id;
    authedName = dbUser.displayName;
    authedAvatar = dbUser.avatarUrl ?? null;

    const existing = userSockets.get(authedUserId) ?? new Set<WebSocket>();
    const wasOffline = existing.size === 0;
    existing.add(ws);
    userSockets.set(authedUserId, existing);

    await db
      .update(users)
      .set({ isOnline: true, lastSeenAt: new Date() })
      .where(eq(users.id, authedUserId));

    ws.send(JSON.stringify({ type: 'ws:ready', userId: authedUserId }));

    const queued = pendingCallSignals.get(authedUserId);
    if (queued && queued.length > 0) {
      pendingCallSignals.delete(authedUserId);
      const now = Date.now();
      for (const item of queued) {
        if (item.expiresAt > now && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(item.payload));
        }
      }
    }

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

      if (eventType === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
        return;
      }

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
        eventType === 'call:relay:audio' ||
        eventType === 'call:relay:video' ||
        eventType === 'call:relay:ready' ||
        eventType === 'call:hand'
      ) {
        const convId = Number(data['conversationId']);
        const toUserId = Number(data['toUserId']);
        if (Number.isInteger(convId) && convId > 0) {
          const memberIds = await getMembersCached(convId);
          if (!memberIds.includes(authedUserId)) return;
          if (Number.isInteger(toUserId) && toUserId > 0) {
            if (!memberIds.includes(toUserId) || (await isBlockedCached(authedUserId, toUserId))) {
              return;
            }
            sendToUser(toUserId, {
              ...data,
              conversationId: convId,
              fromUserId: authedUserId,
              fromName: authedName,
              fromAvatar: authedAvatar,
            });
          } else {
            const peerIds: number[] = [];
            for (const pid of memberIds) {
              if (pid !== authedUserId && !(await isBlockedCached(authedUserId, pid))) {
                peerIds.push(pid);
              }
            }
            broadcastToUsers(peerIds, {
              ...data,
              conversationId: convId,
              fromUserId: authedUserId,
              fromName: authedName,
              fromAvatar: authedAvatar,
            });
          }
        } else if (Number.isInteger(toUserId) && toUserId > 0) {
          if (await isBlockedCached(authedUserId, toUserId)) return;
          sendToUser(toUserId, {
            ...data,
            fromUserId: authedUserId,
            fromName: authedName,
            fromAvatar: authedAvatar,
          });
        }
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
        deliverCallSignal(toUserId, {
          ...data,
          fromUserId: authedUserId,
          fromName: authedName,
          fromAvatar: authedAvatar,
        });
        if (eventType === 'call:ring') {
          const isVideo = Boolean(data['isVideo']);
          void sendBackgroundPushToUsers([toUserId], {
            title: isVideo ? 'Incoming video call' : 'Incoming voice call',
            body: `${authedName} is calling you on VibeChat`,
            senderName: authedName,
            senderAvatar: authedAvatar,
            tag: `vibechat-call-${authedUserId}`,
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
          deliverCallSignal(toUserId, {
            ...data,
            conversationId: convId,
            fromUserId: authedUserId,
            fromName: authedName,
            fromAvatar: authedAvatar,
          });
        } else {
          const peerIds: number[] = [];
          for (const pid of memberIds) {
            if (pid === authedUserId) continue;
            if (!(await isBlockedBetween(authedUserId, pid))) {
              peerIds.push(pid);
            }
          }
          const payload = {
            ...data,
            conversationId: convId,
            fromUserId: authedUserId,
            fromName: authedName,
            fromAvatar: authedAvatar,
          };
          for (const pid of peerIds) {
            deliverCallSignal(pid, payload, eventType !== 'call:group:leave');
          }
          if (eventType === 'call:group:ring' && peerIds.length > 0) {
            const isVideo = Boolean(data['isVideo']);
            const convName =
              typeof data['conversationName'] === 'string' && data['conversationName'].trim()
                ? data['conversationName'].trim()
                : 'Group call';
            void sendBackgroundPushToUsers(peerIds, {
              title: isVideo
                ? `${convName} is in a Video call`
                : `${convName} is in a Voice call`,
              body: `${authedName} started a call — Join Now`,
              conversationId: convId,
              senderName: authedName,
              senderAvatar: authedAvatar,
              tag: `vibechat-group-call-${convId}`,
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
  try {
    await seedDefaultStoreItems();
  } catch (seedErr) {
    console.error('seedDefaultStoreItems warning:', seedErr);
  }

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

  setInterval(() => {
    void dispatchDueScheduledMessages();
  }, 15_000).unref();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`VibeChat server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start VibeChat server:', err);
  process.exit(1);
});
