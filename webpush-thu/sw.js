/* Service Worker – THỬ NGHIỆM Web Push "Yên tâm về con". Chạy nền trên điện thoại, kể cả khi app đã đóng. */
importScripts('config.js');
var PHIEN_BAN = 'sw-4.7.1';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
// Mở app luôn lấy trang MỚI NHẤT (không dùng bản cũ trong bộ nhớ đệm của iPhone)
self.addEventListener('fetch', function (e) {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(function () { return fetch(e.request); }));
});

// Biên nhận: gửi SAU khi đã gọi hiển thị (không bao giờ làm chậm thông báo). Gửi lỗi -> cất vào bộ nhớ đệm,
// gửi lại ở lần đẩy sau / khi mở app. Biên nhận mang giờ GỐC của điện thoại (lucMay).
var KHO_BN = 'gdcm-bien-nhan', BN_THU_TOI_DA = 5;
// v4.7.1 (phản biện ChatGPT 19/12): HTTP 2xx CHƯA đủ – Apps Script có thể trả 200 kèm {ok:false}.
// Chỉ coi là máy chủ đã lưu khi JSON trả về có ok === true; còn lại (không đọc được, ok:false) = chưa xác nhận.
function xacNhan(r) {
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json().catch(function () { return null; }).then(function (j) {
    if (!j || j.ok !== true) throw new Error('khongXacNhan ' + String(j && j.loi || '').slice(0, 30));
    return j;
  });
}
function guiVe(obj) {
  var key = 'bn-' + (obj.p || '') + '-' + (obj.su || '');
  return fetch(self.API_URL, { method: 'POST', body: JSON.stringify(obj) }).then(xacNhan).then(function () {
    if (obj.lenh === 'bienNhan') return ghiSo('bnGui', obj.p, obj.su);
  }).catch(function (e) {
    if (!obj.p) return;
    return caches.open(KHO_BN).then(function (c) { return c.put(key, new Response(JSON.stringify(obj))); })
      .then(function () { return ghiSo('bnLuu', obj.p, obj.su + ' ' + String(e && e.message || e).slice(0, 40)); }).catch(function () {});
  });
}

// v4.7: SỔ CHẶNG (tối đa 50 dòng, trong bộ nhớ đệm của chính SW). App khi mở gửi sổ về máy chủ.
// Nhờ sổ: "SW không chạy" (không có dòng 'nhan') khác "SW chạy nhưng biên nhận không về" (có 'nhan'/'hien', không có 'bnGui').
var KHO_SO = 'gdcm-so', SO_TOI_DA = 50, hangSo = Promise.resolve();
function ghiSo(chang, maPush, chiTiet) {
  hangSo = hangSo.then(function () {
    return caches.open(KHO_SO).then(function (c) {
      return c.match('so.json').then(function (r) { return r ? r.json() : []; }).catch(function () { return []; }).then(function (ds) {
        ds.push({ l: Date.now(), c: chang, p: maPush || '', k: String(chiTiet || '').slice(0, 100) });
        return c.put('so.json', new Response(JSON.stringify(ds.slice(-SO_TOI_DA))));
      });
    });
  }).catch(function () {});
  return hangSo;
}
function guiBienNhanCho() {
  return caches.open(KHO_BN).then(function (c) {
    return c.keys().then(function (ks) {
      return Promise.all(ks.slice(0, 20).map(function (k) {
        return c.match(k).then(function (r) { return r.json(); }).then(function (obj) {
          obj.guiMuon = 1;
          return fetch(self.API_URL, { method: 'POST', body: JSON.stringify(obj) }).then(xacNhan).then(function () {
            return c.delete(k).then(function () { return ghiSo('bnGui', obj.p, (obj.su || '') + ' muon'); });
          }, function (e) {
            // Chưa xác nhận: giữ bản chờ, đếm số lần; quá BN_THU_TOI_DA lần thì bỏ và ghi sổ (không lặp vô hạn).
            // Thử lại chỉ xảy ra ở lần đẩy sau / lần mở app sau, nên tự giãn cách.
            obj.lanThu = (Number(obj.lanThu) || 0) + 1;
            if (obj.lanThu >= BN_THU_TOI_DA) return c.delete(k).then(function () { return ghiSo('bnBo', obj.p, (obj.su || '') + ' ' + String(e && e.message || e).slice(0, 40)); });
            return c.put(k, new Response(JSON.stringify(obj))).then(function () { return ghiSo('bnLuu', obj.p, (obj.su || '') + ' lan ' + obj.lanThu + ' ' + String(e && e.message || e).slice(0, 30)); });
          });
        }).catch(function () {});
      }));
    });
  }).catch(function () {});
}
self.addEventListener('message', function (e) { if (e.data && e.data.lenh === 'guiBienNhanCho') e.waitUntil(guiBienNhanCho()); });

// Hạn nghiệp vụ: đẩy tới sau 'het' -> thông báo TRUNG TÍNH, không chuông (iPhone vẫn bắt buộc phải hiện một thông báo).
function quaHan(d, luc) { return !!(d && Number(d.het) > 0 && luc > Number(d.het)); }

self.addEventListener('push', function (event) {
  var nhanLuc = Date.now();
  var d = null;
  try { d = event.data ? event.data.json() : null; } catch (e) { d = null; }
  var cu = quaHan(d, nhanLuc);
  var laCanhBao = !!(d && d.l && d.l.indexOf('quagio') === 0);
  var tieuDe = cu ? 'Gia đình của mình' : ((d && d.t) || 'Gia đình của mình');
  var tuyChon = {
    body: cu ? 'Có cập nhật cũ, mở app để xem trạng thái hiện tại.' : ((d && d.b) || 'Có thông báo mới. Mở app để xem.'),
    // tag = mã sự kiện: nếu máy chủ phải gửi lại cùng một sự kiện, thông báo mới THAY thông báo cũ, không hiện 2 lần
    tag: (d && d.i) || 'gdcm-chung',
    // lần GỬI LẠI (g=1) không đổ chuông lại; thông báo quá hạn không đổ chuông
    renotify: !!(laCanhBao && !d.g && !cu),
    silent: cu,
    requireInteraction: !!(laCanhBao && !cu),
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { p: d && d.p, r: d && d.r, i: d && d.i, url: self.registration.scope }
  };
  var bn = function (su, them) {
    if (!(d && d.p && d.r)) return null;
    var o = { lenh: 'bienNhan', p: d.p, r: d.r, su: su, sw: PHIEN_BAN, lucMay: Date.now(), nhanLuc: nhanLuc };
    if (them) for (var k in them) o[k] = them[k];
    return guiVe(o);
  };
  // iOS bắt buộc: mỗi lần nhận đẩy PHẢI hiển thị thông báo, nếu không Safari có thể thu hồi quyền.
  // Ghi sổ 'nhan' song song, KHÔNG chờ: không bao giờ làm chậm việc hiện thông báo.
  ghiSo('nhan', d && d.p, (d ? 'v' + (d.v || '') + ' g' + (d.g || 0) : 'noi-dung-hong') + (cu ? ' qua-han' : ''));
  var p = self.registration.showNotification(tieuDe, tuyChon).then(function () {
    var su = cu ? 'trungTinh' : 'hien';
    return ghiSo(su, d && d.p).then(function () { return Promise.all([bn(su), guiBienNhanCho()]); });
  }, function (err) {
    // showNotification lỗi: KHÔNG im lặng – gửi biên nhận 'hienLoi' để phân biệt với "không tới"; thử hiện thông báo tối giản.
    var loi = String(err && (err.name || err.message) || err).slice(0, 80);
    return ghiSo('hienLoi', d && d.p, loi).then(function () {
      return Promise.all([bn('hienLoi', { loi: loi }),
        self.registration.showNotification('Gia đình của mình', { body: 'Có thông báo mới. Mở app để xem.', tag: tuyChon.tag }).catch(function () {})]);
    });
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
