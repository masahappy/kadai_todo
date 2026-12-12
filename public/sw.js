// ===== AIToDo：Service Worker（プッシュ通知の受信専用） =====
// 画面のキャッシュ（オフライン対応）は行いません。通知を受け取って表示するだけです。
// iPhoneでは、プッシュを受け取ったら必ず通知を表示する必要があります（表示しないと購読が取り消されます）。

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// ===== 通知を受け取ったとき =====
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // JSONでなければ、文字列をそのまま本文にする
    data = { body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'AIToDo';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    // 同じ tag の通知は、重ならずに置き換わる
    tag: data.tag || undefined,
    data: { url: data.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// ===== 通知をタップしたとき：アプリを開く（開いていれば、そちらを前面に出す） =====
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
