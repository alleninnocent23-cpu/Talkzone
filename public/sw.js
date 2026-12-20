self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ChatHub',
    body: 'New notification',
    conversationId: null,
    tag: 'chathub-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: parsed.title || 'ChatHub',
          body: parsed.body || '',
          conversationId: parsed.conversationId ?? null,
          tag: parsed.tag || (parsed.conversationId ? `chathub-conv-${parsed.conversationId}` : 'chathub-alert'),
        };
      }
    } catch {
      payload.body = event.data.text() || 'New message on ChatHub';
    }
  }

  const iconUrl = '/assets/aistudio/IMG-20261219-WA7237_0c015d03.jpg';
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: iconUrl,
      badge: iconUrl,
      tag: payload.tag,
      renotify: true,
      data: { conversationId: payload.conversationId },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const convId = event.notification.data?.conversationId;
  const targetUrl = convId ? `/?openChat=${encodeURIComponent(String(convId))}` : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (convId) {
            client.postMessage({ type: 'chathub:openChat', conversationId: Number(convId) });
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
