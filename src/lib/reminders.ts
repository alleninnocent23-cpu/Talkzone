import { getUserKv, setUserKv } from './deviceMedia';

export interface MessageReminder {
  id: string;
  conversationId: number;
  conversationName: string;
  messageId: number;
  snippet: string;
  remindAt: number;
  createdAt: number;
  fired?: boolean;
}

const REMINDERS_STORAGE_KEY = 'vibechat_message_reminders_v1';
const REMINDERS_KV_KEY = 'vibechat_message_reminders_v1';
const listeners = new Set<() => void>();

function emitChange(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
}

export function onRemindersChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function loadReminders(): MessageReminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((r): r is MessageReminder => Boolean(r && r.id && r.remindAt))
      : [];
  } catch {
    return [];
  }
}

export async function hydrateReminders(): Promise<MessageReminder[]> {
  const local = loadReminders();
  const kv = await getUserKv<MessageReminder[]>(REMINDERS_KV_KEY);
  const mergedMap = new Map<string, MessageReminder>();
  for (const r of [...(Array.isArray(kv) ? kv : []), ...local]) {
    if (r?.id) mergedMap.set(r.id, r);
  }
  const merged = Array.from(mergedMap.values()).sort((a, b) => a.remindAt - b.remindAt);
  saveReminders(merged);
  return merged;
}

function saveReminders(list: MessageReminder[]): void {
  const sorted = [...list].sort((a, b) => a.remindAt - b.remindAt);
  try {
    localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // ignore storage limits
  }
  setUserKv(REMINDERS_KV_KEY, sorted).catch(() => {});
  emitChange();
}

export function addMessageReminder(input: {
  conversationId: number;
  conversationName: string;
  messageId: number;
  snippet: string;
  remindAt: number;
}): MessageReminder {
  const reminder: MessageReminder = {
    id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    conversationId: input.conversationId,
    conversationName: input.conversationName,
    messageId: input.messageId,
    snippet: input.snippet.slice(0, 140) || 'Message reminder',
    remindAt: input.remindAt,
    createdAt: Date.now(),
    fired: false,
  };
  const current = loadReminders().filter(
    (r) => !(r.conversationId === input.conversationId && r.messageId === input.messageId && !r.fired)
  );
  saveReminders([...current, reminder]);
  return reminder;
}

export function removeMessageReminder(id: string): void {
  saveReminders(loadReminders().filter((r) => r.id !== id));
}

export function popDueReminders(now = Date.now()): MessageReminder[] {
  const all = loadReminders();
  const due: MessageReminder[] = [];
  const next = all.map((r) => {
    if (!r.fired && r.remindAt <= now) {
      due.push(r);
      return { ...r, fired: true };
    }
    return r;
  });
  if (due.length > 0) {
    // Keep fired reminders pruned to avoid clutter
    saveReminders(next.filter((r) => !r.fired));
  }
  return due;
}
