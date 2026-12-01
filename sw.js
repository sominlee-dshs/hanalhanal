/* 한알한알 서비스 워커: 포동이 알림만 맡아요 (화면 저장/캐시는 하지 않아요). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (_) { m = { body: e.data && e.data.text() }; }
  const title = m.title || '포동이가 불러요';
  e.waitUntil(self.registration.showNotification(title, {
    body: m.body || '오늘 포도알 채우러 갈까?',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: m.tag || 'podong-daily',
    renotify: true,
    lang: 'ko',
    data: { url: m.url || '/' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin) { await c.focus(); return; }
    }
    await self.clients.openWindow(url);
  })());
});
