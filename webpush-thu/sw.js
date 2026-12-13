/* Service Worker – THỬ NGHIỆM Web Push "Yên tâm về con". Chạy nền trên điện thoại, kể cả khi app đã đóng. */
importScripts('config.js');
var PHIEN_BAN = 'sw-4.5';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
// Mở app luôn lấy trang MỚI NHẤT (không dùng bản cũ trong bộ nhớ đệm của iPhone)
self.addEventListener('fetch', function (e) {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(function () { return fetch(e.request); }));
});

// Biên nhận: gửi SAU khi đã gọi hiển thị (không bao giờ làm chậm thông báo). Gửi lỗi -> cất vào bộ nhớ đệm,
// gửi lại ở lần đẩy sau / khi mở app. Biên nhận mang giờ GỐC của điện thoại (lucMay).
var KHO_BN = 'gdcm-bien-nhan';
function guiVe(obj) {
  var key = 'bn-' + (obj.p || '') + '-' + (obj.su || '');
  return fetch(self.API_URL, { method: 'POST', body: JSON.stringify(obj) }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
  }).catch(function () {
    if (!obj.p) return;
    return caches.open(KHO_BN).then(function (c) { return c.put(key, new Response(JSON.stringify(obj))); }).catch(function () {});
  });
}
function guiBienNhanCho() {
  return caches.open(KHO_BN).then(function (c) {
    return c.keys().then(function (ks) {
      return Promise.all(ks.slice(0, 20).map(function (k) {
        return c.match(k).then(function (r) { return r.json(); }).then(function (obj) {
          obj.guiMuon = 1;
          return fetch(self.API_URL, { method: 'POST', body: JSON.stringify(obj) }).then(function (r) { if (r.ok) return c.delete(k); });
        }).catch(function () {});
      }));
    });
  }).catch(function () {});
}
self.addEventListener('message', function (e) { if (e.data && e.data.lenh === 'guiBienNhanCho') e.waitUntil(guiBienNhanCho()); });

self.addEventListener('push', function (event) {
  var d = null;
  try { d = event.data ? event.data.json() : null; } catch (e) { d = null; }
  var tieuDe = (d && d.t) || 'Gia đình của mình';
  var tuyChon = {
    body: (d && d.b) || 'Có thông báo mới. Mở app để xem.',
    // tag = mã sự kiện: nếu máy chủ phải gửi lại cùng một sự kiện, thông báo mới THAY thông báo cũ, không hiện 2 lần
    tag: (d && d.i) || 'gdcm-chung',
    // lần GỬI LẠI (g=1) không đổ chuông lại nếu thông báo cũ còn trên máy
    renotify: !!(d && d.l && d.l.indexOf('quagio') === 0 && !d.g),
    requireInteraction: !!(d && d.l && d.l.indexOf('quagio') === 0),
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { p: d && d.p, r: d && d.r, i: d && d.i, url: self.registration.scope }
  };
  // iOS bắt buộc: mỗi lần nhận đẩy PHẢI hiển thị thông báo, nếu không Safari có thể thu hồi quyền.
  var p = self.registration.showNotification(tieuDe, tuyChon).then(function () {
    var lucMay = Date.now();
    return Promise.all([
      d && d.p && d.r ? guiVe({ lenh: 'bienNhan', p: d.p, r: d.r, su: 'hien', sw: PHIEN_BAN, lucMay: lucMay }) : null,
      guiBienNhanCho()
    ]);
  });
  event.waitUntil(p);
});

self.addEventListener('notificationclick', function (event) {
  var dt = event.notification.data || {};
  event.notification.close();
  event.waitUntil(Promise.all([
    dt.p && dt.r ? guiVe({ lenh: 'bienNhan', p: dt.p, r: dt.r, su: 'bam', lucMay: Date.now() }) : null,
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (ds) {
      // Mở app và đưa thẳng tới đúng thông báo vừa bấm (tô sáng ở đầu trang)
      for (var i = 0; i < ds.length; i++) if ('focus' in ds[i]) { ds[i].postMessage({ mo: dt.i || '' }); return ds[i].focus(); }
      return self.clients.openWindow((dt.url || './') + (dt.i ? '?mo=' + encodeURIComponent(dt.i) : ''));
    })
  ]));
});

// Trình duyệt tự đổi đăng ký (hiếm): đăng ký lại và báo máy chủ. Mã thử nghiệm lấy từ bộ nhớ đệm do trang lưu.
self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(caches.open('gdcm-cauhinh').then(function (c) { return c.match('cauhinh.json'); }).then(function (r) {
    return r ? r.json() : null;
  }).then(function (ch) {
    if (!ch || !ch.k || !ch.khoa) return;
    return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(ch.khoa) }).then(function (sub) {
      return guiVe({ lenh: 'dangKy', k: ch.k, sub: sub.toJSON(), tenMay: ch.tenMay || '', nenTang: ch.nenTang || '', ua: 'pushsubscriptionchange', caiDatId: ch.caiDatId || '' });
    });
  }));
});

function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u;
}
