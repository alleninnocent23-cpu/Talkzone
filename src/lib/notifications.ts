import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { TALKZONE_LOGO_URL } from '../data';
import { resolveMediaUrl } from './endpoints';

const ANDROID_CHANNEL_ID = 'vibechat_messages';
const CHAT_ACTION_TYPE_ID = 'vibechat_chat_reply';
const BADGE_LOGO_URL = '/assets/vibechat-notif-badge.png';
const NOTIF_STACK_KEY = 'vibechat_notif_stack_v1';

let channelReady = false;
let actionTypesReady = false;

interface StackedConversationNotif {
  baseTitle: string;
  items: string[];
  totalCount: number;
  updatedAt: number;
}

type NotifStackMap = Record<string, StackedConversationNotif>;

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function getConvNotificationId(conversationId?: number, tag?: string): number {
  if (conversationId && Number.isInteger(conversationId) && conversationId > 0) {
    return 100_000 + (Math.abs(conversationId) % 900_000);
  }
  const source = tag || 'vibechat-alert';
  let hash = 0;
  for (let i = 0; i < source.length; i++) {
    hash = ((hash << 5) - hash + source.charCodeAt(i)) | 0;
  }
  return 1_000_000 + (Math.abs(hash) % 900_000);
}

function loadStackMap(): NotifStackMap {
  try {
    const raw = localStorage.getItem(NOTIF_STACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as NotifStackMap) : {};
  } catch {
    return {};
  }
}

function saveStackMap(map: NotifStackMap): void {
  try {
    localStorage.setItem(NOTIF_STACK_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function pushStackEntry(
  conversationId: number,
  baseTitle: string,
  line: string
): StackedConversationNotif {
  const map = loadStackMap();
  const key = String(conversationId);
  const existing = map[key];
  const prevItems = Array.isArray(existing?.items) ? existing.items : [];
  const prevCount = Number(existing?.totalCount) || 0;
  const nextEntry: StackedConversationNotif = {
    baseTitle: existing?.baseTitle || baseTitle,
    items: [...prevItems, line].filter(Boolean).slice(-6),
    totalCount: prevCount + 1,
    updatedAt: Date.now(),
  };
  map[key] = nextEntry;
  saveStackMap(map);
  return nextEntry;
}

function clearStackEntry(conversationId: number): void {
  const map = loadStackMap();
  const key = String(conversationId);
  if (key in map) {
    delete map[key];
    saveStackMap(map);
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function canPromptNotificationPermission(): boolean {
  if (isNative()) return false;
  return typeof Notification !== 'undefined' && Notification.permission === 'default';
}

export async function initOutsideNotifications(): Promise<boolean> {
  if (isNative()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions();
        if (req.display !== 'granted') return false;
      }
      if (!channelReady) {
        channelReady = true;
        await LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_ID,
          name: 'VibeChat Messages',
          description: 'Incoming messages and calls from VibeChat',
          importance: 5,
          visibility: 1,
          vibration: true,
          lights: true,
          lightColor: '#25d366',
        }).catch(() => {});
      }
      if (!actionTypesReady) {
        actionTypesReady = true;
        await LocalNotifications.registerActionTypes({
          types: [
            {
              id: CHAT_ACTION_TYPE_ID,
              actions: [
                {
                  id: 'reply',
                  title: 'Reply',
                  foreground: false,
                  input: true,
                  inputButtonTitle: 'Send',
                  inputPlaceholder: 'Type a reply...',
                },
                {
                  id: 'mark_read',
                  title: 'Mark read',
                  foreground: false,
                },
              ],
            },
          ],
        }).catch(() => {
          actionTypesReady = false;
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'default') {
    try {
      const res = await Notification.requestPermission();
      return res === 'granted';
    } catch {
      return false;
    }
  }
  return false;
}

export async function registerBackgroundPush(
  getVapidPublicKey: () => Promise<string>,
  saveSubscription: (sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) => Promise<void>
): Promise<boolean> {
  if (isNative()) {
    return initOutsideNotifications();
  }
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    const granted = await initOutsideNotifications();
    if (!granted) return false;

    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    reg.update().catch(() => {});
    const readyReg =
      reg.active
        ? reg
        : await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<ServiceWorkerRegistration>((resolve) =>
              window.setTimeout(() => resolve(reg), 3500)
            ),
          ]);
    const activeReg = readyReg || reg;

    const vapidPublicKey = await getVapidPublicKey();
    if (!vapidPublicKey) return false;
    const expectedKey = urlBase64ToUint8Array(vapidPublicKey);

    let subscription = await activeReg.pushManager.getSubscription();
    if (subscription?.options?.applicationServerKey) {
      const currentKey = new Uint8Array(subscription.options.applicationServerKey);
      const mismatch =
        currentKey.length !== expectedKey.length ||
        currentKey.some((byte, i) => byte !== expectedKey[i]);
      if (mismatch) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await activeReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }

    const json = subscription.toJSON();
    if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
      await saveSubscription({
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function unregisterBackgroundPush(
  deleteSubscription: (endpoint?: string) => Promise<void>
): Promise<void> {
  if (isNative()) return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        await deleteSubscription(endpoint).catch(() => {});
        return;
      }
    }
    await deleteSubscription().catch(() => {});
  } catch {
    // ignore
  }
}

export async function clearConversationNotification(conversationId: number): Promise<void> {
  if (!Number.isInteger(conversationId) || conversationId <= 0) return;
  clearStackEntry(conversationId);

  if (isNative()) {
    const notifId = getConvNotificationId(conversationId);
    await LocalNotifications.removeDeliveredNotificationsById({ ids: [notifId] }).catch(() => {});
    await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
    return;
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg && typeof reg.getNotifications === 'function') {
        const list = await reg.getNotifications({ tag: `vibechat-conv-${conversationId}` });
        for (const n of list) {
          n.close();
        }
      }
    }
  } catch {
    // ignore
  }
}

export async function minimizeAppIfNative(): Promise<void> {
  if (!isNative()) return;
  try {
    await CapApp.minimizeApp();
  } catch {
    // ignore
  }
}

function resolveSafeNotifIcon(rawUrl?: string | null): string {
  const defaultIcon = (() => {
    try {
      return new URL(TALKZONE_LOGO_URL, window.location.origin).href;
    } catch {
      return TALKZONE_LOGO_URL;
    }
  })();
  if (!rawUrl || typeof rawUrl !== 'string') return defaultIcon;
  const trimmed = rawUrl.trim();
  if (!trimmed || /\.(mp4|webm|mov|m4v|3gp|mkv|ogg|ogv)(\?|#|$)/i.test(trimmed)) {
    return defaultIcon;
  }
  const resolved = resolveMediaUrl(trimmed);
  if (
    resolved.startsWith('/api/media/profiles/') ||
    resolved.startsWith('/uploads/') ||
    resolved.startsWith('/assets/')
  ) {
    try {
      return new URL(resolved, window.location.origin).href;
    } catch {
      return resolved;
    }
  }
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // fallback
  }
  return defaultIcon;
}

export async function sendOutsideNotification(opts: {
  title: string;
  body: string;
  conversationId?: number;
  senderName?: string;
  senderAvatar?: string | null;
  conversationName?: string;
  isGroup?: boolean;
  quickReplies?: string[];
  tag?: string;
}): Promise<boolean> {
  const title = opts.title || 'VibeChat';
  const body = opts.body || '';
  const convId =
    opts.conversationId && Number.isInteger(opts.conversationId) && opts.conversationId > 0
      ? opts.conversationId
      : undefined;
  const tag = opts.tag || (convId ? `vibechat-conv-${convId}` : 'vibechat-alert');
  const notifIcon = resolveSafeNotifIcon(opts.senderAvatar);
  const quickReplies = Array.isArray(opts.quickReplies)
    ? opts.quickReplies.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3)
    : [];

  const line =
    convId && opts.isGroup && opts.senderName
      ? `${opts.senderName}: ${body}`
      : body;
  const baseTitle = opts.conversationName || title;
  const stack = convId ? pushStackEntry(convId, baseTitle, line) : null;

  if (isNative()) {
    try {
      const allowed = await initOutsideNotifications();
      if (!allowed) return false;

      const notifId = getConvNotificationId(convId, tag);
      const isMulti = Boolean(stack && stack.totalCount > 1);
      const displayTitle =
        isMulti && stack ? `${stack.baseTitle} (${stack.totalCount} messages)` : title;
      const inboxLines = stack ? stack.items.slice(-5) : undefined;

      await LocalNotifications.schedule({
        notifications: [
          {
            id: notifId,
            title: displayTitle,
            body: line,
            largeBody: inboxLines && inboxLines.length > 1 ? inboxLines.join('\n') : undefined,
            inboxList: isMulti ? inboxLines : undefined,
            summaryText: isMulti && stack ? `${stack.totalCount} new messages` : undefined,
            badge: stack?.totalCount,
            channelId: ANDROID_CHANNEL_ID,
            smallIcon: 'ic_stat_vibechat',
            largeIcon: 'ic_notif_large',
            iconColor: '#25d366',
            autoCancel: true,
            actionTypeId: convId ? CHAT_ACTION_TYPE_ID : undefined,
            extra: convId ? { conversationId: convId, title: baseTitle, quickReplies } : undefined,
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification === 'undefined') return false;
  const granted =
    Notification.permission === 'granted' || (await initOutsideNotifications());
  if (!granted) return false;

  try {
    if ('serviceWorker' in navigator) {
      const existingReg =
        (await navigator.serviceWorker.getRegistration('/')) ||
        (await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined));
      const reg =
        existingReg && existingReg.active
          ? existingReg
          : await Promise.race([
              navigator.serviceWorker.ready,
              new Promise<ServiceWorkerRegistration | undefined>((resolve) => window.setTimeout(() => resolve(existingReg), 1500)),
            ]);
      if (reg && typeof reg.showNotification === 'function') {
        let count = stack?.totalCount || 1;
        let lines = stack?.items || [line];
        let resolvedBaseTitle = stack?.baseTitle || baseTitle;
        let replyToken: string | null = null;
        let resolvedAvatar: string = notifIcon;
        let resolvedQuickReplies = quickReplies;

        try {
          const existing = await reg.getNotifications({ tag });
          const prev = existing[existing.length - 1];
          const prevData = (prev?.data || {}) as {
            lines?: unknown;
            count?: unknown;
            baseTitle?: unknown;
            replyToken?: unknown;
            senderAvatar?: unknown;
            quickReplies?: unknown;
          };
          if (typeof prevData.replyToken === 'string') {
            replyToken = prevData.replyToken;
          }
          if (resolvedAvatar === TALKZONE_LOGO_URL && typeof prevData.senderAvatar === 'string') {
            resolvedAvatar = resolveSafeNotifIcon(prevData.senderAvatar);
          }
          if (resolvedQuickReplies.length === 0 && Array.isArray(prevData.quickReplies)) {
            resolvedQuickReplies = prevData.quickReplies
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .slice(0, 3);
          }
          if (convId && prev) {
            const prevLines = Array.isArray(prevData.lines)
              ? (prevData.lines.filter((x): x is string => typeof x === 'string'))
              : prev.body
                ? [prev.body]
                : [];
            const prevCount = Number(prevData.count) || prevLines.length || 0;
            if (prevCount >= count) {
              count = prevCount + 1;
              lines = [...prevLines, line].filter(Boolean).slice(-6);
            }
            if (typeof prevData.baseTitle === 'string' && prevData.baseTitle) {
              resolvedBaseTitle = prevData.baseTitle;
            }
          }
        } catch {
          // ignore getNotifications fallback
        }

        const displayTitle =
          convId && count > 1 ? `${resolvedBaseTitle} (${count} messages)` : title;
        const displayBody =
          convId && count > 1
            ? count > 5
              ? `${lines.slice(-4).join('\n')}\n+${count - 4} earlier messages`
              : lines.join('\n')
            : line;

        const swOptions: NotificationOptions & {
          renotify?: boolean;
          actions?: Array<{
            action: string;
            title: string;
            type?: string;
            placeholder?: string;
          }>;
        } = {
          body: displayBody,
          icon: resolvedAvatar,
          badge: BADGE_LOGO_URL,
          tag,
          renotify: true,
          data: {
            conversationId: convId ?? null,
            replyToken,
            senderAvatar: resolvedAvatar !== TALKZONE_LOGO_URL ? resolvedAvatar : null,
            quickReplies: resolvedQuickReplies,
            lines,
            count,
            baseTitle: resolvedBaseTitle,
          },
          actions: convId
            ? [
                {
                  action: 'reply',
                  type: 'text',
                  title: 'Reply',
                  placeholder: 'Type a reply...',
                },
                ...(resolvedQuickReplies.length > 0
                  ? [
                      {
                        action: 'smart-reply:0',
                        title: resolvedQuickReplies[0].slice(0, 24),
                      },
                    ]
                  : []),
                {
                  action: 'mark-read',
                  title: 'Mark read',
                },
              ]
            : undefined,
        };

        try {
          await reg.showNotification(displayTitle, swOptions);
        } catch {
          try {
            const noActions = { ...swOptions };
            delete noActions.actions;
            await reg.showNotification(displayTitle, noActions);
          } catch {
            const safeOpts = { ...swOptions, icon: TALKZONE_LOGO_URL };
            delete safeOpts.actions;
            await reg.showNotification(displayTitle, safeOpts);
          }
        }
        return true;
      }
    }

    const fallbackTitle =
      convId && stack && stack.totalCount > 1
        ? `${stack.baseTitle} (${stack.totalCount} messages)`
        : title;
    const fallbackBody =
      convId && stack && stack.totalCount > 1
        ? stack.items.slice(-5).join('\n')
        : line;

    new Notification(fallbackTitle, {
      body: fallbackBody,
      icon: notifIcon,
      badge: BADGE_LOGO_URL,
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

export interface NotificationActionHandlers {
  onOpenConversation: (conversationId: number) => void;
  onQuickReply?: (
    conversationId: number,
    text: string,
    meta?: { fromNative?: boolean }
  ) => void;
  onQuickReplySent?: (conversationId: number, text: string) => void;
  onMarkRead?: (conversationId: number, meta?: { fromNative?: boolean }) => void;
}

export function listenNotificationActions(
  handlers: NotificationActionHandlers
): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    const onSwMessage = (ev: MessageEvent) => {
      const data = ev.data as
        | { type?: string; conversationId?: unknown; text?: unknown }
        | undefined;
      if (!data?.type) return;
      const convId = Number(data.conversationId);
      if (!Number.isInteger(convId) || convId <= 0) return;

      if (data.type === 'vibechat:openChat') {
        clearStackEntry(convId);
        handlers.onOpenConversation(convId);
      } else if (data.type === 'vibechat:quickReply') {
        const text = typeof data.text === 'string' ? data.text.trim() : '';
        clearStackEntry(convId);
        if (text) {
          handlers.onQuickReply?.(convId, text, { fromNative: false });
        }
      } else if (data.type === 'vibechat:quickReplySent') {
        const text = typeof data.text === 'string' ? data.text.trim() : '';
        clearStackEntry(convId);
        handlers.onQuickReplySent?.(convId, text);
      } else if (data.type === 'vibechat:markRead') {
        clearStackEntry(convId);
        handlers.onMarkRead?.(convId, { fromNative: false });
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    cleanups.push(() => navigator.serviceWorker.removeEventListener('message', onSwMessage));
  }

  if (isNative()) {
    let removed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    let stateHandle: { remove: () => Promise<void> } | null = null;
    let lastBackgroundAt = 0;
    let lastWakeAt = 0;

    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) {
        lastBackgroundAt = Date.now();
      } else if (lastBackgroundAt > 0) {
        lastWakeAt = Date.now();
      }
    })
      .then((h) => {
        if (removed) {
          h.remove().catch(() => {});
        } else {
          stateHandle = h;
        }
      })
      .catch(() => {});

    LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      const extra = action.notification?.extra as { conversationId?: unknown } | undefined;
      const convId = Number(extra?.conversationId);
      if (!Number.isInteger(convId) || convId <= 0) return;

      const wokeForAction = lastWakeAt > 0 && Date.now() - lastWakeAt < 2500;

      if (action.actionId === 'reply') {
        const text = (action.inputValue || '').trim();
        void clearConversationNotification(convId);
        if (text) {
          handlers.onQuickReply?.(convId, text, { fromNative: true });
        }
        if (wokeForAction) {
          setTimeout(() => {
            void minimizeAppIfNative();
          }, 150);
        }
        return;
      }

      if (action.actionId === 'mark_read') {
        void clearConversationNotification(convId);
        handlers.onMarkRead?.(convId, { fromNative: true });
        if (wokeForAction) {
          setTimeout(() => {
            void minimizeAppIfNative();
          }, 150);
        }
        return;
      }

      void clearConversationNotification(convId);
      handlers.onOpenConversation(convId);
    })
      .then((h) => {
        if (removed) {
          h.remove().catch(() => {});
        } else {
          handle = h;
        }
      })
      .catch(() => {});

    cleanups.push(() => {
      removed = true;
      handle?.remove().catch(() => {});
      stateHandle?.remove().catch(() => {});
    });
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export function listenNotificationTaps(
  onOpenConversation: (conversationId: number) => void
): () => void {
  return listenNotificationActions({ onOpenConversation });
}
