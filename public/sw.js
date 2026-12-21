const ICON_URL = '/assets/chathub-logo.jpg';
const BADGE_URL = '/assets/chathub-notif-badge.png';
const OFFLINE_ASSETS_CACHE = 'chathub-brand-assets-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_ASSETS_CACHE)
      .then((cache) => cache.addAll([ICON_URL, BADGE_URL]))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  if (event.request.method === 'GET' && (url.endsWith(ICON_URL) || url.endsWith(BADGE_URL))) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request))
    );
  }
});

async function showNotificationWithFallback(title, options) {
  try {
    await self.registration.showNotification(title, options);
  } catch {
    const safeOptions = { ...options };
    delete safeOptions.actions;
    await self.registration.showNotification(title, safeOptions);
  }
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ChatHub',
    body: 'New notification',
    conversationId: null,
    senderName: null,
    conversationName: null,
    isGroup: false,
    replyToken: null,
    tag: 'chathub-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        const convId = parsed.conversationId ?? null;
        payload = {
          title: parsed.title || 'ChatHub',
          body: parsed.body || '',
          conversationId: convId,
          senderName: parsed.senderName || null,
          conversationName: parsed.conversationName || null,
          isGroup: Boolean(parsed.isGroup),
          replyToken: parsed.replyToken || null,
          tag: parsed.tag || (convId ? `chathub-conv-${convId}` : 'chathub-alert'),
        };
      }
    } catch {
      payload.body = event.data.text() || 'New message on ChatHub';
    }
  }

  event.waitUntil(
    (async () => {
      const convId = Number(payload.conversationId);
      const isChat = Number.isInteger(convId) && convId > 0;
      const existing = await self.registration.getNotifications({ tag: payload.tag });
      const prevNotif = existing && existing.length > 0 ? existing[existing.length - 1] : null;
      const prevData = (prevNotif && prevNotif.data) || {};

      let displayTitle = payload.title;
      let displayBody = payload.body;
      let lines = [payload.body];
      let count = 1;
      let baseTitle = payload.conversationName || payload.title || 'ChatHub';

      if (isChat) {
        const newLine =
          payload.isGroup && payload.senderName
            ? `${payload.senderName}: ${payload.body}`
            : payload.body;

        const prevLines = Array.isArray(prevData.lines)
          ? prevData.lines
          : prevNotif?.body
            ? [prevNotif.body]
            : [];
        const prevCount = Number(prevData.count) || prevLines.length || 0;
        count = prevCount + 1;
        lines = [...prevLines, newLine].filter(Boolean).slice(-6);
        baseTitle = prevData.baseTitle || payload.conversationName || payload.title || 'ChatHub';

        if (count > 1) {
          displayTitle = `${baseTitle} (${count} messages)`;
          displayBody =
            count > 5
              ? `${lines.slice(-4).join('\n')}\n+${count - 4} earlier messages`
              : lines.join('\n');
        } else {
          displayTitle = payload.title || baseTitle;
          displayBody = newLine;
        }
      }

      const isCall =
        typeof payload.tag === 'string' &&
        (payload.tag.startsWith('chathub-call-') || payload.tag.startsWith('chathub-group-call-'));

      const actions = isChat && !isCall
        ? [
            {
              action: 'reply',
              type: 'text',
              title: 'Reply',
              placeholder: 'Type a reply...',
            },
            {
              action: 'mark-read',
              title: 'Mark read',
            },
          ]
        : isCall
          ? [
              {
                action: 'open',
                title: 'Answer',
              },
            ]
          : undefined;

      await showNotificationWithFallback(displayTitle, {
        body: displayBody,
        icon: ICON_URL,
        badge: BADGE_URL,
        tag: payload.tag,
        renotify: true,
        silent: false,
        requireInteraction: isCall,
        vibrate: isCall ? [300, 150, 300, 150, 300] : [140, 80, 140],
        timestamp: Date.now(),
        actions,
        data: {
          conversationId: isChat ? convId : null,
          replyToken: payload.replyToken || prevData.replyToken || null,
          lines,
          count,
          baseTitle,
          isCall,
        },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  const notif = event.notification;
  const data = notif.data || {};
  const convId = Number(data.conversationId);
  const replyToken = data.replyToken || null;
  const action = event.action || '';

  notif.close();

  if (action === 'reply') {
    const replyText = typeof event.reply === 'string' ? event.reply.trim() : '';
    if (!replyText || !Number.isInteger(convId) || convId <= 0) {
      return;
    }

    event.waitUntil(
      (async () => {
        let sentViaPushApi = false;
        if (replyToken) {
          try {
            const res = await fetch('/api/push/reply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ replyToken, body: replyText }),
            });
            sentViaPushApi = res.ok;
          } catch {
            sentViaPushApi = false;
          }
        }

        const clientList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientList) {
          client.postMessage({
            type: sentViaPushApi ? 'chathub:quickReplySent' : 'chathub:quickReply',
            conversationId: convId,
            text: replyText,
          });
        }

        if (!sentViaPushApi && clientList.length === 0) {
          await showNotificationWithFallback('Reply could not be sent', {
            body: 'Open ChatHub to retry sending your reply.',
            icon: ICON_URL,
            badge: BADGE_URL,
            tag: `chathub-reply-failed-${convId}`,
            data: { conversationId: convId },
          });
        }
      })()
    );
    return;
  }

  if (action === 'mark-read') {
    if (!Number.isInteger(convId) || convId <= 0) return;
    event.waitUntil(
      (async () => {
        if (replyToken) {
          await fetch('/api/push/mark-read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ replyToken }),
          }).catch(() => {});
        }
        const clientList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientList) {
          client.postMessage({
            type: 'chathub:markRead',
            conversationId: convId,
          });
        }
      })()
    );
    return;
  }

  const targetUrl =
    Number.isInteger(convId) && convId > 0
      ? `/?openChat=${encodeURIComponent(String(convId))}`
      : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (Number.isInteger(convId) && convId > 0) {
            client.postMessage({ type: 'chathub:openChat', conversationId: convId });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
