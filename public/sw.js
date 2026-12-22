const ICON_URL = '/assets/vibechat-logo.jpg';
const BADGE_URL = '/assets/vibechat-notif-badge.png';
const SHELL_CACHE = 'vibechat-shell-v2';
const PRECACHE_CORE = ['/', '/index.html', '/manifest.json', ICON_URL, BADGE_URL];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all(
          PRECACHE_CORE.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('vibechat-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'PRECACHE_URLS' && Array.isArray(data.urls)) {
    const port = event.ports && event.ports[0];
    event.waitUntil(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        let done = 0;
        for (const u of data.urls) {
          if (typeof u !== 'string' || !u) continue;
          try {
            const res = await fetch(new Request(u, { cache: 'reload' }));
            if (res && res.ok) {
              await cache.put(u, res.clone());
              done += 1;
            }
          } catch {
            // keep going on individual asset errors
          }
        }
        if (port) port.postMessage({ ok: true, count: done });
      })()
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url);
  } catch {
    return;
  }

  // Only handle same-origin HTTP(S) requests
  if (parsedUrl.origin !== self.location.origin) return;

  // Never cache live API, WebSocket, or version check requests
  if (
    parsedUrl.pathname.startsWith('/api/') ||
    parsedUrl.pathname.startsWith('/ws') ||
    parsedUrl.pathname === '/version.json' ||
    parsedUrl.pathname.startsWith('/uploads/')
  ) {
    return;
  }

  // Navigation requests: network-first, fall back to cached app shell so offline always opens!
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => {
              cache.put('/', copy.clone()).catch(() => {});
              cache.put('/index.html', copy).catch(() => {});
            });
          }
          return res;
        })
        .catch(async () => {
          const cached =
            (await caches.match(req)) ||
            (await caches.match('/')) ||
            (await caches.match('/index.html'));
          if (cached) return cached;
          return new Response(
            '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VibeChat Offline</title><style>body{margin:0;background:#0c0d0c;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:24px}</style></head><body><div><h2>VibeChat is offline</h2><p style="color:#a1a1aa">Reconnect once to finish caching this update, then it will open offline anytime.</p></div></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // Brand icons and hashed JS/CSS/font/image assets: cache-first with background refresh
  const isStaticAsset =
    parsedUrl.pathname.startsWith('/assets/') ||
    parsedUrl.pathname.startsWith('/src/assets/') ||
    parsedUrl.pathname === '/manifest.json' ||
    /\.(?:js|mjs|css|woff2?|png|jpe?g|webp|svg|ico)$/i.test(parsedUrl.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy).catch(() => {}));
            }
            return res;
          })
          .catch(() => cached || new Response('', { status: 504 }));
      })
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
    title: 'VibeChat',
    body: 'New notification',
    conversationId: null,
    senderName: null,
    conversationName: null,
    isGroup: false,
    replyToken: null,
    tag: 'vibechat-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        const convId = parsed.conversationId ?? null;
        payload = {
          title: parsed.title || 'VibeChat',
          body: parsed.body || '',
          conversationId: convId,
          senderName: parsed.senderName || null,
          conversationName: parsed.conversationName || null,
          isGroup: Boolean(parsed.isGroup),
          replyToken: parsed.replyToken || null,
          tag: parsed.tag || (convId ? `vibechat-conv-${convId}` : 'vibechat-alert'),
        };
      }
    } catch {
      payload.body = event.data.text() || 'New message on VibeChat';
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
      let baseTitle = payload.conversationName || payload.title || 'VibeChat';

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
        baseTitle = prevData.baseTitle || payload.conversationName || payload.title || 'VibeChat';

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
        (payload.tag.startsWith('vibechat-call-') || payload.tag.startsWith('vibechat-group-call-'));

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
            type: sentViaPushApi ? 'vibechat:quickReplySent' : 'vibechat:quickReply',
            conversationId: convId,
            text: replyText,
          });
        }

        if (!sentViaPushApi && clientList.length === 0) {
          await showNotificationWithFallback('Reply could not be sent', {
            body: 'Open VibeChat to retry sending your reply.',
            icon: ICON_URL,
            badge: BADGE_URL,
            tag: `vibechat-reply-failed-${convId}`,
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
            type: 'vibechat:markRead',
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
            client.postMessage({ type: 'vibechat:openChat', conversationId: convId });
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
