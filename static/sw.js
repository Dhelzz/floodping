// FloodPing-Py PWA Service Worker
const CACHE_NAME = 'floodping-v1';
const ASSETS_TO_CACHE = [
  '/',
  '/static/manifest.json',
  '/static/favicon.svg'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch(() => {});
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Push notification received from pywebpush
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = {
        title: 'Peringatan FloodPing-Py',
        body: event.data.text()
      };
    }
  }

  const title = data.title || '🚨 Peringatan Banjir FloodPing-Py';
  const isBahaya = (data.tag === 'floodping-danger') || (data.data && data.data.status === 'BAHAYA');

  const options = {
    body: data.body || 'Perubahan status ketinggian air terdeteksi.',
    icon: '/static/icon-192.png',
    badge: '/static/icon-192.png',
    vibrate: data.vibrate || (isBahaya ? [600, 200, 600, 200, 1000] : [200, 100, 200]),
    tag: data.tag || 'floodping-alert',
    renotify: data.renotify !== undefined ? data.renotify : true,
    requireInteraction: data.requireInteraction !== undefined ? data.requireInteraction : isBahaya,
    data: data.data || { action_url: '/?alarm=1' },
    actions: data.actions || (isBahaya ? [
      { action: 'open_app', title: '🚨 Buka Pantauan' },
      { action: 'silence', title: '🔕 MATIKAN ALARM' }
    ] : [
      { action: 'open_app', title: 'Lihat Pantauan' }
    ])
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

// Notification click handling
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const action = event.action;
  const notifData = event.notification.data || {};
  const targetUrl = notifData.action_url || '/?alarm=1';

  // Action: Silence / Matikan Alarm
  if (action === 'silence') {
    event.waitUntil(
      fetch('/api/v1/alarm/acknowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: notifData.device_id || null })
      }).then(() => {
        // Also inform any active client windows to stop their sound
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
          clientList.forEach((client) => {
            client.postMessage({ type: 'ALARM_SILENCED' });
          });
        });
      }).catch((err) => {
        console.error('[SW] Failed to acknowledge alarm:', err);
      })
    );
    return;
  }

  // Open / Focus Web App
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          if (targetUrl.includes('alarm=1')) {
            client.postMessage({ type: 'TRIGGER_ALARM_OVERLAY' });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
