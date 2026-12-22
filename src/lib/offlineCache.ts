import type {
  CallLogEntry,
  ChatMessage,
  ConversationSummary,
  DbUser,
  StatusItem,
} from '../types';
import { deleteUserKv, getUserKv, setUserKv } from './deviceMedia';

export interface CachedChannel {
  id: number;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  followerCount: number;
  isFollowing: boolean;
}

export interface OfflineSnapshot {
  me?: DbUser;
  conversations?: ConversationSummary[];
  statuses?: StatusItem[];
  channels?: CachedChannel[];
  calls?: CallLogEntry[];
  updatedAt?: number;
}

const SNAPSHOT_PREFIX = 'vibechat_offline_v1:';
const MSGS_PREFIX = 'vibechat_msgs_v1:';
const PENDING_CLEARS_KEY = 'vibechat_pending_clears_v1';
const MAX_CACHED_MESSAGES_PER_CHAT = 250;

export function filterActiveStatuses(list?: StatusItem[]): StatusItem[] {
  if (!Array.isArray(list)) return [];
  const now = Date.now();
  return list.filter((s) => {
    if (!s?.expiresAt) return true;
    const exp = new Date(s.expiresAt).getTime();
    return Number.isNaN(exp) ? true : exp > now;
  });
}

export function loadOfflineSnapshot(uid: string): OfflineSnapshot | null {
  try {
    const raw = localStorage.getItem(`${SNAPSHOT_PREFIX}${uid}`);
    if (!raw) return null;
    const snap = JSON.parse(raw) as OfflineSnapshot;
    if (snap && Array.isArray(snap.statuses)) {
      snap.statuses = filterActiveStatuses(snap.statuses);
    }
    return snap;
  } catch {
    return null;
  }
}

export async function loadOfflineSnapshotAsync(uid: string): Promise<OfflineSnapshot | null> {
  if (!uid) return null;
  const kv = await getUserKv<OfflineSnapshot>(`${SNAPSHOT_PREFIX}${uid}`);
  if (kv) {
    if (Array.isArray(kv.statuses)) {
      kv.statuses = filterActiveStatuses(kv.statuses);
    }
    return kv;
  }
  return loadOfflineSnapshot(uid);
}

export function saveOfflineSnapshot(uid: string, patch: OfflineSnapshot): void {
  if (!uid) return;
  const prev = loadOfflineSnapshot(uid) || {};
  const next: OfflineSnapshot = {
    ...prev,
    ...patch,
    ...(patch.statuses !== undefined
      ? { statuses: filterActiveStatuses(patch.statuses) }
      : {}),
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(`${SNAPSHOT_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // localStorage may be tight; IndexedDB below holds the full user snapshot
  }
  setUserKv(`${SNAPSHOT_PREFIX}${uid}`, next).catch(() => {});
}

export function loadCachedMessages(uid: string, conversationId: number): ChatMessage[] {
  if (!uid || !conversationId) return [];
  try {
    const raw = localStorage.getItem(`${MSGS_PREFIX}${uid}:${conversationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

export async function loadCachedMessagesAsync(
  uid: string,
  conversationId: number
): Promise<ChatMessage[]> {
  if (!uid || !conversationId) return [];
  const kv = await getUserKv<ChatMessage[]>(`${MSGS_PREFIX}${uid}:${conversationId}`);
  if (Array.isArray(kv) && kv.length > 0) return kv;
  return loadCachedMessages(uid, conversationId);
}

export function saveCachedMessages(
  uid: string,
  conversationId: number,
  messages: ChatMessage[]
): void {
  if (!uid || !conversationId) return;
  const trimmed =
    messages.length > MAX_CACHED_MESSAGES_PER_CHAT
      ? messages.slice(-MAX_CACHED_MESSAGES_PER_CHAT)
      : messages;

  // Always persist full chat history in user's IndexedDB storage
  setUserKv(`${MSGS_PREFIX}${uid}:${conversationId}`, trimmed).catch(() => {});

  // Keep lightweight mirror in localStorage for instant cold paint
  try {
    localStorage.setItem(
      `${MSGS_PREFIX}${uid}:${conversationId}`,
      JSON.stringify(trimmed.slice(-80))
    );
  } catch {
    try {
      const msgKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(MSGS_PREFIX)) msgKeys.push(k);
      }
      if (msgKeys.length > 4) {
        for (const k of msgKeys.slice(0, Math.ceil(msgKeys.length / 2))) {
          localStorage.removeItem(k);
        }
        localStorage.setItem(
          `${MSGS_PREFIX}${uid}:${conversationId}`,
          JSON.stringify(trimmed.slice(-40))
        );
      }
    } catch {
      // ignore
    }
  }
}

export function clearCachedMessages(uid: string, conversationId: number): void {
  if (!uid || !conversationId) return;
  try {
    localStorage.removeItem(`${MSGS_PREFIX}${uid}:${conversationId}`);
  } catch {
    // ignore
  }
  deleteUserKv(`${MSGS_PREFIX}${uid}:${conversationId}`).catch(() => {});
}

export function appendCachedMessage(
  uid: string,
  conversationId: number,
  message: ChatMessage
): void {
  if (!uid || !conversationId) return;
  const existing = loadCachedMessages(uid, conversationId);
  if (existing.some((m) => m.id === message.id)) return;
  if (message.clientMsgId && existing.some((m) => m.clientMsgId === message.clientMsgId)) {
    const updated = existing.map((m) =>
      m.clientMsgId === message.clientMsgId ? message : m
    );
    saveCachedMessages(uid, conversationId, updated);
    return;
  }
  saveCachedMessages(uid, conversationId, [...existing, message]);
}

export function getPendingClearChats(): number[] {
  try {
    const raw = localStorage.getItem(PENDING_CLEARS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];
  } catch {
    return [];
  }
}

export function addPendingClearChat(conversationId: number): void {
  const cur = getPendingClearChats();
  if (cur.includes(conversationId)) return;
  try {
    localStorage.setItem(PENDING_CLEARS_KEY, JSON.stringify([...cur, conversationId]));
  } catch {
    // ignore
  }
}

export function removePendingClearChat(conversationId: number): void {
  const cur = getPendingClearChats().filter((id) => id !== conversationId);
  try {
    if (cur.length === 0) localStorage.removeItem(PENDING_CLEARS_KEY);
    else localStorage.setItem(PENDING_CLEARS_KEY, JSON.stringify(cur));
  } catch {
    // ignore
  }
}
