/**
 * TỰ CẬP NHẬT MÃ TỪ GITHUB – để chủ dự án KHÔNG phải mở máy tính khi Claude sửa mã máy chủ.
 * Cách chạy: mỗi 10 phút đọc danh-sach.json trong kho CÔNG KHAI Du-annmoi (không cần chìa khóa/token nào).
 * Có phiên bản mới -> tải từng tệp, KIỂM MÃ BĂM SHA-256 khớp danh sách -> thay mã CHÍNH project này
 * (Apps Script API, dùng quyền của chính tài khoản chủ, không lưu chìa khóa ra ngoài Google)
 * -> tạo phiên bản -> cập nhật bản triển khai web app (giữ nguyên đường dẫn).
 * An toàn: chỉ sửa ĐÚNG project này (ScriptApp.getScriptId()); không bao giờ đụng project khác (ví dụ app thật 2911n).
 */
var NGUON_MA = 'https://raw.githubusercontent.com/NgocLam1234/Du-annmoi/main/webpush-thu-may-chu/';
var API_SCRIPT = 'https://script.googleapis.com/v1/projects/';
var LOAI_TEP = { gs: 'SERVER_JS', html: 'HTML', json: 'JSON' };

/** Chạy 1 lần (trên máy tính): lưu mã bản triển khai web app, tạo bộ hẹn giờ 10 phút, chạy thử ngay. */
function caiDatTuCapNhat() {
  // Buộc Google hỏi lại đủ quyền (khi trước đó lỡ bấm Hủy hoặc bỏ chọn bớt quyền)
  if (ScriptApp.requireAllScopes) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var pr = PropertiesService.getScriptProperties();
  pr.setProperty('MA_TRIEN_KHAI', 'AKfycbz7SFtjMkvhYou0jvcZJ58xKK_eDAG1LQK1HdEVI6IcclF09dRR6uOh8knN2l6x8cKn');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'tuCapNhat') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('tuCapNhat').timeBased().everyMinutes(10).create();
  var kq = tuCapNhat(true);
  Logger.log('Đã cài tự cập nhật (10 phút/lần). Lần chạy đầu: ' + JSON.stringify(kq));
}

/** Gọi bởi bộ hẹn giờ. epKiem=true: kiểm tra quyền API dù chưa có phiên bản mới. */
function tuCapNhat(epKiem) {
  var bd = Date.now(), kq = { capNhat: false };
  try {
    var r = UrlFetchApp.fetch(NGUON_MA + 'danh-sach.json?t=' + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Không đọc được danh-sach.json (HTTP ' + r.getResponseCode() + ')');
    var ds = JSON.parse(r.getContentText()), pr = PropertiesService.getScriptProperties();
    kq.phienBanKho = ds.phienBan; kq.phienBanDangChay = pr.getProperty('MA_PHIEN_BAN') || '';
    if (epKiem === true) kq.kiemQuyen = goiApi_('GET', 'content', null).scriptId ? 'ĐẠT' : 'LỖI';
    // QUAY LẠI (rollback): danh sách ghi "trienKhaiPhienBan": N -> chỉ trỏ web app về phiên bản N đã có (Apps Script giữ mọi phiên bản), không đổi mã.
    var mtk0 = pr.getProperty('MA_TRIEN_KHAI');
    if (ds.trienKhaiPhienBan && String(ds.trienKhaiPhienBan) !== (pr.getProperty('DA_QUAY_LAI') || '') && mtk0) {
      goiApi_('PUT', 'deployments/' + mtk0, { deploymentConfig: { versionNumber: Number(ds.trienKhaiPhienBan), manifestFileName: 'appsscript', description: 'Quay lai phien ban ' + ds.trienKhaiPhienBan } });
      pr.setProperty('DA_QUAY_LAI', String(ds.trienKhaiPhienBan));
      kq.quayLai = Number(ds.trienKhaiPhienBan); return kq;
    }
    if (String(ds.phienBan) === kq.phienBanDangChay) return kq;

    var CHO_PHEP = ['appsscript.json', 'CapNhat.gs', 'Code.gs', 'WebPush.gs', 'KhoaVapid.html'];
    ds.tep.forEach(function (t) { if (CHO_PHEP.indexOf(t.tep) < 0) throw new Error('Tệp không nằm trong danh sách cho phép: ' + t.tep); });
    var tep = ds.tep.map(function (t) {
      var x = UrlFetchApp.fetch(NGUON_MA + t.tep + '?v=' + encodeURIComponent(ds.phienBan), { muteHttpExceptions: true });
      if (x.getResponseCode() !== 200) throw new Error('Không tải được ' + t.tep);
      var src = x.getContentText('UTF-8');
      var bam = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, src, Utilities.Charset.UTF_8)
        .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
      if (bam !== t.sha256) throw new Error('Mã băm ' + t.tep + ' không khớp (CDN chưa cập nhật?) – lần sau thử lại');
      var ext = t.tep.split('.').pop();
      return { name: t.tep.replace(/\.[^.]+$/, ''), type: LOAI_TEP[ext], source: src };
    });
    if (!tep.some(function (f) { return f.name === 'appsscript'; }) || !tep.some(function (f) { return f.name === 'CapNhat'; }))
      throw new Error('Danh sách thiếu appsscript.json hoặc CapNhat.gs – từ chối (tránh tự khóa đường cập nhật)');

    goiApi_('PUT', 'content', { files: tep });
    var v = goiApi_('POST', 'versions', { description: 'Tu cap nhat ' + ds.phienBan });
    var mtk = pr.getProperty('MA_TRIEN_KHAI');
    if (mtk) goiApi_('PUT', 'deployments/' + mtk, { deploymentConfig: { versionNumber: v.versionNumber, manifestFileName: 'appsscript', description: 'Tu cap nhat ' + ds.phienBan } });
    pr.setProperty('MA_PHIEN_BAN', String(ds.phienBan));
    kq.capNhat = true; kq.phienBanMoi = ds.phienBan; kq.versionNumber = v.versionNumber;
  } catch (e) {
    kq.loi = String(e && e.message || e);
  } finally {
    try { ghiNhatKy_('tu-cap-nhat', Date.now() - bd, kq.capNhat ? 'cập nhật lên ' + kq.phienBanMoi : '', kq.loi || ''); } catch (e2) {}
    // Buổi thử chức năng: tự bật/tắt hẹn giờ theo BUOI_THU trong Code.gs (lỗi ở đây KHÔNG ảnh hưởng tự cập nhật).
    try { if (!kq.capNhat && typeof tuDongBuoiThu === 'function') kq.buoiThu = tuDongBuoiThu(); } catch (e3) { try { ghiNhatKy_('buoi-thu', 0, '', String(e3 && e3.message || e3)); } catch (e4) {} }
  }
  return kq;
}

/** Gọi Apps Script API cho CHÍNH project này. */
function goiApi_(method, duong, body) {
  var o = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true, contentType: 'application/json' };
  if (body) o.payload = JSON.stringify(body);
  var r = UrlFetchApp.fetch(API_SCRIPT + ScriptApp.getScriptId() + '/' + duong, o);
  if (r.getResponseCode() >= 300) throw new Error('Apps Script API ' + method + ' ' + duong + ' -> ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
  return JSON.parse(r.getContentText() || '{}');
}
