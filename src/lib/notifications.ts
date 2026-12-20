import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { TALKZONE_LOGO_URL } from '../data';

const ANDROID_CHANNEL_ID = 'chathub_messages';
let channelReady = false;
let nextNotifId = Math.floor(Date.now() % 1_000_000);

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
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
          name: 'ChatHub Messages',
          description: 'Incoming messages and calls from ChatHub',
          importance: 5,
          visibility: 1,
          vibration: true,
          lights: true,
          lightColor: '#25d366',
        }).catch(() => {});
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
    await navigator.serviceWorker.ready;

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      const vapidPublicKey = await getVapidPublicKey();
      if (!vapidPublicKey) return false;
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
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
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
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

export async function sendOutsideNotification(opts: {
  title: string;
  body: string;
  conversationId?: number;
}): Promise<boolean> {
  const title = opts.title || 'ChatHub';
  const body = opts.body || '';

  if (isNative()) {
    try {
      const allowed = await initOutsideNotifications();
      if (!allowed) return false;
      nextNotifId = (nextNotifId % 2_000_000_000) + 1;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nextNotifId,
            title,
            body,
            channelId: ANDROID_CHANNEL_ID,
            smallIcon: 'ic_stat_chathub',
            iconColor: '#25d366',
            extra: opts.conversationId ? { conversationId: opts.conversationId } : undefined,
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
      const reg =
        (await navigator.serviceWorker.getRegistration()) ||
        (await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined));
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: TALKZONE_LOGO_URL,
          badge: TALKZONE_LOGO_URL,
          tag: opts.conversationId ? `chathub-conv-${opts.conversationId}` : 'chathub-alert',
          data: opts.conversationId ? { conversationId: opts.conversationId } : undefined,
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: TALKZONE_LOGO_URL,
      tag: opts.conversationId ? `chathub-conv-${opts.conversationId}` : 'chathub-alert',
    });
    return true;
  } catch {
    return false;
  }
}

export function listenNotificationTaps(
  onOpenConversation: (conversationId: number) => void
): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    const onSwMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; conversationId?: unknown } | undefined;
      if (data?.type === 'chathub:openChat') {
        const convId = Number(data.conversationId);
        if (Number.isInteger(convId) && convId > 0) {
          onOpenConversation(convId);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    cleanups.push(() => navigator.serviceWorker.removeEventListener('message', onSwMessage));
  }

  if (isNative()) {
    let removed = false;
    let handle: { remove: () => Promise<void> } | null = null;

    LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      const extra = action.notification?.extra as { conversationId?: unknown } | undefined;
      const convId = Number(extra?.conversationId);
      if (Number.isInteger(convId) && convId !== 0) {
        onOpenConversation(convId);
      }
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
    });
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}
