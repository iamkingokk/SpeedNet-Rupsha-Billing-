/* SpeedNet Rupsha — Service Worker OS Push & Notification Click Handler */
self.addEventListener('push', function (event) {
  var data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (_err) {
      try {
        data = { body: event.data.text() };
      } catch (_err2) {
        data = {};
      }
    }
  }

  var title = data.title || 'SpeedNet Rupsha Alert';
  var body = data.body || 'নতুন নোটিফিকেশন এসেছে — বিস্তারিত দেখতে ট্যাপ করুন।';
  var priority = data.priority || 'info';
  var severity = data.severity || (priority === 'urgent' ? 'critical' : priority === 'warning' ? 'warning' : 'success');
  var tag = data.tag || (data.broadcastId ? 'broadcast-' + data.broadcastId : 'speednet-push-' + Date.now());
  var url = data.url || '/#dashboard';

  var options = {
    body: data.sentByName ? body + '\n— ' + data.sentByName : body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: tag,
    renotify: true,
    requireInteraction: priority === 'urgent' || severity === 'critical',
    vibrate: priority === 'urgent' || severity === 'critical' ? [260, 100, 260, 100, 260] : [180, 80, 180],
    data: {
      url: url,
      broadcastId: data.broadcastId || '',
      sentByName: data.sentByName || '',
      timestamp: data.timestamp || new Date().toISOString(),
    },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then(function (clientList) {
          for (var i = 0; i < clientList.length; i++) {
            try {
              clientList[i].postMessage({
                type: 'SPEEDNET_PUSH_RECEIVED',
                payload: data,
              });
            } catch (_postErr) {
              // ignore postMessage errors
            }
          }
        })
        .catch(function () {
          return undefined;
        }),
    ])
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if ('focus' in client) {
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
