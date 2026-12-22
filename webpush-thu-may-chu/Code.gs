/**
 * THỬ NGHIỆM WEB PUSH v4 – "Yên tâm về con"  (dữ liệu GIẢ, project RIÊNG "THU NGHIEM canh bao", KHÔNG phải app thật 2911n)
 * Tài khoản: giadinhcuaminh.app@gmail.com. Gắn với Google Sheets "THU NGHIEM - Canh bao qua gio" (các trang mới tiền tố P_).
 *
 * KHÔNG CÒN EMAIL (theo quyết định 13/12): không MailApp, không Gmail API, không đối soát hộp thư.
 * Kênh duy nhất: Web Push (RFC 8030/8291/8292) – mã hóa & VAPID dùng WebPush.gs đã kiểm thử (giữ nguyên, không viết lại).
 *
 * Ba mức xác nhận cho MỖI thông báo (trang P_Push), không lẫn với nhau:
 *   chapNhanLuc  – máy chủ đẩy (Apple/Google) trả 201: ĐÃ NHẬN để chuyển, CHƯA phải điện thoại đã nhận
 *   swNhanLuc    – Service Worker trên điện thoại đã nhận và đã gọi hiển thị (biên nhận do chính điện thoại gửi về)
 *   nguoiThayLuc – NGƯỜI cầm máy bấm "Tôi đã thấy" trong app (chỉ người mới xác nhận được thông báo hiện lên màn hình)
 *   bamLuc       – người dùng bấm vào thông báo
 *
 * Trạng thái mỗi dòng P_Push: CHO_GUI → DANG_GUI → DA_CHAP_NHAN | THU_LAI | HET_HAN_DANG_KY | THAT_BAI
 * Chống trùng: mã thông báo = mãSựKiện#mãĐăngKý (mỗi máy chỉ 1 dòng cho 1 sự kiện). Nếu buộc phải gửi lại
 * (không biết lần trước đã đi chưa), điện thoại dùng "tag" = mã sự kiện nên thông báo mới THAY thông báo cũ, không hiện 2 lần.
 * Nội dung đẩy: mã hóa đầu-cuối (aes128gcm) – Apple/Google không đọc được. Chỉ gồm: tên gọi của con, loại sự kiện, giờ.
 * Không vị trí, không trường học, không ảnh.
 */

var TZ = 'Asia/Ho_Chi_Minh';
var PHUT_KIEM_TRA = 5;                 // bộ hẹn giờ quá giờ: 5 phút (1 phút vượt hạn mức 90 phút/ngày – đo ở giai đoạn A)
var TU_TAT_SAU_GIO = 72;
var TOI_DA_LAN = 5;                    // 1 lần đầu + 4 lần thử lại
var CHO_THU_LAI_GIAY = [60, 120, 300, 600];
var KET_DANG_GUI_GIAY = 180;           // DANG_GUI quá 3 phút (bị ngắt giữa chừng) -> gửi lại; điện thoại tự gộp theo tag
var DOC_TOI_DA = 400;                  // chỉ đọc tối đa 400 dòng cuối của các trang sự kiện / push (không quét cả bảng)
// v5.2 (phản biện ChatGPT 3d2203a): SỔ ĐANG BAY
// - Hạn giữ 7 phút > giới hạn 6 phút/lượt chạy của Apps Script: một mục sổ KHÔNG THỂ hết hạn khi lượt gửi ghi nó còn sống
//   (UrlFetchApp/fetchAll không chạy được quá thời hạn của chính lượt chạy). Khác KET_DANG_GUI_GIAY (180 giây – chỉ để gửi lại dòng kẹt).
// - Mỗi lượt gửi 1 thuộc tính riêng BAY_<mã lượt>, tối đa GUI_TOI_DA_MOI_LUOT thông báo -> mỗi giá trị < 9 KB (giới hạn Script Properties).
var HAN_DANG_BAY_GIAY = 420;
// v5.4 (phản biện ChatGPT cf205b9 mục 1): mỗi mục sổ có HẠN RIÊNG `het`. Sổ GỐC (ghi lúc chốt phát, TRƯỚC fetchAll) hết hạn sau
// GIOI_HAN_LUOT_GIAY + HAN_DANG_BAY_GIAY = 13 phút: lượt chạy kết thúc muộn nhất 6 phút sau lúc chốt phát (giới hạn Apps Script tính từ đầu lượt,
// chốt phát nằm sau đầu lượt) -> dù fetchAll lỗi sát cuối 6 phút VÀ ghi lại sổ thu gọn thất bại, sổ cũ vẫn còn ≥ 7 phút tính từ lúc biết lỗi.
var GIOI_HAN_LUOT_GIAY = 360;
var GUI_TOI_DA_MOI_LUOT = 30;          // phần còn lại để lượt sau (hẹn giờ 5 phút / lần gửi ngay kế tiếp)
var SO_BAY_TOI_DA_BYTE = 8000;         // chừa dự phòng dưới 9 KB; vượt -> KHÔNG phát, dòng chuyển THU_LAI (fail-closed)
var TTL_GIAY = { thu: 600, den: 3600, ve: 3600, quagio_den: 7200, quagio_ve: 7200, pilot: 1800 };
var GUI_LAI_KHONG_BIEN_NHAN_PHUT = 3;
// v4.7 (sau pilot 14/12): HẠN HIỆU LỰC NGHIỆP VỤ (khác TTL của Apple): quá hạn này điện thoại chỉ hiện thông báo trung tính, không chuông.
var HIEU_LUC_PHUT = { thu: 10, den: 120, ve: 120, quagio_den: 360, quagio_ve: 360, pilot: 30 };
var KEO_GIO = 24;                       // API kéo cảnh báo khi mở app: chỉ xét 24 giờ gần nhất
var SO_SW_TOI_DA = 50;                  // sổ chặng của Service Worker: tối đa 50 dòng mỗi lần gửi   // cảnh báo quá giờ: 201 mà 3 phút chưa có biên nhận -> gửi lại ĐÚNG 1 lần (cùng tag)
// PILOT (đo độ tin cậy): tắt mặc định. Bật bằng cách điền thời gian (giờ VN) rồi đẩy mã lên – máy chủ tự cập nhật.
var PILOT = { batDau: '2026-12-14T08:00', ketThuc: '2026-12-14T21:00', moiPhut: 60, tuGio: 8, denGio: 21, dichDangKy: ['DKF57BDE'] };   // chủ dự án duyệt trong chat 13/12 12:29: 1 ngày, chỉ iPhone DKF57BDE
// CHỐT PHÊ DUYỆT (fail-closed): pilot CHỈ chạy khi Script Property PILOT_DUYET = 'DUYET|<batDau>|<ketThuc>|<id1,id2>' khớp ĐÚNG cấu hình trên.
// Chỉ CHỦ DỰ ÁN tự tạo thuộc tính này trong Cài đặt dự án Apps Script. Mã nguồn / tự cập nhật KHÔNG BAO GIỜ ghi PILOT_DUYET.
// BUỔI THỬ CHỨC NĂNG (KHÔNG phải pilot) – chủ dự án duyệt trong chat ngày 20/12 (khung giờ, đích, số thông báo tối đa ghi ở đây).
// Máy chủ TỰ bật hẹn giờ khi tới giờ (qua bộ tự cập nhật 10 phút) sau khi KIỂM TRƯỚC đạt; TỰ tắt khi hết giờ. Không cần mở máy tính.
// Trong khung giờ: CHỈ máy trong `dich` nhận; tối đa `toiDa` thông báo; vượt -> không gửi thêm. Để trống batDau/ketThuc = TẮT.
var BUOI_THU = { batDau: '', ketThuc: '', dich: ['DKF57BDE'], toiDa: 10 };   // TẮT (buổi thử PA1 21/12 20:30–21:00 đã xong)
// toiDa giới hạn CẢ HAI: số thông báo (dòng Push) VÀ tổng số lần gửi ra mạng trong buổi (gồm gửi lại).
var BT_CHO_SAU_DUNG_PHUT = 7;          // Apps Script chạy tối đa 6 phút: sau 7 phút kể từ lúc dừng hẹn giờ cũ, không lượt cũ nào còn chạy
var BUOI_THU_TOI_DA_GIO = 3;
// v5 (chủ dự án chọn PA2 21/12/2026): NHIỀU GIA ĐÌNH dùng thử. Mỗi nhà 1 mã bố mẹ + 1 mã con (do chủ dự án tạo bằng mã quản trị KHOA_THU).
// Mọi dữ liệu và thông báo TÁCH THEO GIA ĐÌNH (maGD). Dữ liệu cũ (bé giả A/B, máy đăng ký bằng KHOA_THU) = nhóm thử cũ, maGD rỗng, không bao giờ nhận dữ liệu của nhà nào.
// Bộ hẹn giờ quá giờ chạy liên tục tới DUNG_THU.den (chỉ khi có ít nhất 1 gia đình đang dùng), rồi TỰ TẮT.
var DUNG_THU = { den: '2027-01-11T22:00' };
var GD_TOI_DA = 12, CON_TOI_DA = 6;
// v5.2 (phản biện ChatGPT 3d2203a mục 4 – chống dò mã): mã nhà MỚI dài 21 ký tự hex lấy từ UUIDv4 = 78 bit ngẫu nhiên
// (v5.3 đính chính theo ChatGPT 7944686: 21 ký tự đầu chứa 4 bit phiên bản + 2 bit biến thể cố định, không phải 84 bit). Trước: 11 ký tự.
// Với tối đa 24 mã đang dùng, đoán trúng 1 mã cần trung bình ~6·10^21 lần thử – vượt xa hạn mức gọi web app của Google.
// Không khóa chung sau N lần sai (kẻ xấu có thể khóa cả 8 nhà – ChatGPT đồng ý). Thay vào đó: ĐẾM lần sai mã mỗi 10 phút,
// vượt SAI_MA_CANH_BAO -> ghi cảnh báo vào nhật ký + trang trạng thái để chủ dự án/Claude thấy và đổi link nếu cần.
var DO_DAI_MA_NHA = 21, SAI_MA_CANH_BAO = 50;

var T = {
  con: ['P_Con', ['ma', 'ten', 'hanDen', 'hanVe', 'maGD', 'ngayHoc', 'trangThai']],
  sk:  ['P_SuKien', ['maSuKien', 'ngay', 'ma', 'loai', 'luc', 'muonPhut', 'maLanBam', 'tieuDe', 'noiDung', 'maGD']],
  dk:  ['P_DangKy', ['id', 'endpoint', 'p256dh', 'auth', 'tenMay', 'nenTang', 'trangThai', 'taoLuc', 'capNhat', 'trinhDuyet', 'caiDatId', 'hienChiTiet', 'maGD']],
  gd:  ['P_GiaDinh', ['maGD', 'ten', 'maBoMe', 'maCon', 'trangThai', 'taoLuc']],
  pu:  ['P_Push', ['maPush', 'maSuKien', 'dangKyId', 'trangThai', 'soLan', 'thuLaiLuc', 'maHTTP', 'lyDo', 'chapNhanLuc', 'swNhanLuc', 'bamLuc', 'nguoiThayLuc', 'taoLuc', 'capNhat', 'lanGuiCuoiLuc', 'msGui', 'guiLaiBN', 'swLucMay',
                   'swKetQua', 'swLoi', 'swNhanPushLucMay', 'swLoiLuc']],   // v4.7: kết quả hiển thị của SW (hien | hienLoi | trungTinh), lỗi, giờ SW nhận đẩy
  sw:  ['P_NhatKySW', ['luc', 'dangKyId', 'lucMay', 'chang', 'maPush', 'chiTiet']],
  nk:  ['P_NhatKy', ['luc', 'nguon', 'thoiGian_ms', 'chiTiet', 'loi']]
};
var P = {}; T.pu[1].forEach(function (c, i) { P[c] = i; });
var D = {}; T.dk[1].forEach(function (c, i) { D[c] = i; });
var TEN_LOAI = { den: 'đã đến trường', ve: 'đã về nhà' };
function NOW_() { return new Date(); }

/* ============================ CÀI ĐẶT / DỪNG ============================ */
/** Chạy 1 lần. Tạo trang P_*, 2 con thử, mã khóa thử nghiệm, bộ hẹn giờ 5 phút. TẮT bộ hẹn giờ email cũ. */
function caiDat() {
  SpreadsheetApp.getActive().setSpreadsheetTimeZone(TZ);
  Object.keys(T).forEach(sh_);
  if (sh_('con').getLastRow() < 2) {
    // Hạn mặc định: chỉ Bé Thử A về nhà 20:00 (mỗi tối tự kiểm tra quá giờ, không cần ai thao tác). Để trống = không kiểm tra.
    sh_('con').appendRow(['A', 'Bé Thử A', '', "'20:00"]);
    sh_('con').appendRow(['B', 'Bé Thử B', '', '']);
  }
  var pr = PropertiesService.getScriptProperties();
  if (!pr.getProperty('KHOA_THU')) pr.setProperty('KHOA_THU', taoMa_(12));
  if (!pr.getProperty('BI_MAT_BIEN_NHAN')) pr.setProperty('BI_MAT_BIEN_NHAN', taoMa_(32));
  var tat = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'kiemTraQuaGio' || f === 'kiemTraPush') { ScriptApp.deleteTrigger(t); if (f === 'kiemTraQuaGio') tat++; }
  });
  ScriptApp.newTrigger('kiemTraPush').timeBased().everyMinutes(PHUT_KIEM_TRA).create();
  pr.setProperty('TAT_LUC', String(NOW_().getTime() + TU_TAT_SAU_GIO * 3600000));
  var coKhoa = !!pr.getProperty('VAPID_PRIVATE');
  Logger.log('Đã cài v4 (Web Push). Hẹn giờ ' + PHUT_KIEM_TRA + ' phút, tự tắt sau ' + TU_TAT_SAU_GIO + ' giờ. ' +
    'Đã tắt ' + tat + ' bộ hẹn giờ email cũ. Khóa VAPID: ' + (coKhoa ? 'CÓ' : 'CHƯA – chạy moTaoKhoaVapid'));
}
function dungThuNghiem() {
  var n = 0;   // chỉ tắt bộ hẹn giờ thử nghiệm; GIỮ bộ hẹn giờ tự cập nhật mã (tuCapNhat)
  ScriptApp.getProjectTriggers().forEach(function (t) { var f = t.getHandlerFunction(); if (f === 'kiemTraPush' || f === 'kiemTraQuaGio') { ScriptApp.deleteTrigger(t); n++; } });
  Logger.log('Đã tắt ' + n + ' bộ hẹn giờ.');
}
/** Chỉ cho chủ project xem: đường dẫn mời (có mã khóa thử nghiệm). Không ghi vào bảng tính. */
function xemMaKhoaThu() { Logger.log('KHOA_THU=' + PropertiesService.getScriptProperties().getProperty('KHOA_THU')); }

/* ============================ API WEB (trang tĩnh gọi vào) ============================ */
/** Trang web gửi POST text/plain chứa JSON (không cần preflight CORS). */
function doPost(e) {
  var bd = Date.now(), req = {}, kq;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    kq = xuLyApi_(req);
  } catch (err) {
    kq = { ok: false, loi: String(err && err.message || err) };
  }
  ghiNhatKy_('api:' + (req.lenh || '?'), Date.now() - bd, '', kq.ok ? '' : kq.loi);
  return ContentService.createTextOutput(JSON.stringify(kq)).setMimeType(ContentService.MimeType.JSON);
}
function doGet(e) {
  if (e && e.parameter && e.parameter.xem === 'trangthai') return ContentService.createTextOutput(trangThai_()).setMimeType(ContentService.MimeType.TEXT);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, dichVu: 'thu-nghiem-web-push', phienBan: 4 })).setMimeType(ContentService.MimeType.JSON);
}

/** TRANG TRẠNG THÁI CHỈ ĐỌC (chủ dự án đồng ý 13/12 tối): ?xem=trangthai. Không ghi gì, không lộ khóa/mã/endpoint.
 *  Mục đích: chủ dự án mở 1 đường link trên điện thoại, chụp màn hình -> Claude đối chiếu, không cần máy tính. */
function trangThai_() {
  var pr = PropertiesService.getScriptProperties(), L = [], now = NOW_().getTime();
  var fmt = function (t) { return t ? Utilities.formatDate(new Date(Number(t)), TZ, 'dd/MM/yyyy HH:mm') : '(chưa có)'; };
  L.push('TRẠNG THÁI MÁY CHỦ THỬ – ' + fmt(now) + ' (giờ VN)');
  L.push('Phiên bản mã đang chạy: ' + (pr.getProperty('MA_PHIEN_BAN') || '(chưa có)'));
  try {
    if (typeof goiApi_ !== 'function') throw new Error('không có CapNhat.gs');
    goiApi_('GET', 'content', null).files.forEach(function (f) {
      var ext = f.type === 'SERVER_JS' ? '.gs' : f.type === 'HTML' ? '.html' : '.json';
      var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, f.source, Utilities.Charset.UTF_8)
        .map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('');
      L.push('SHA-256 ' + f.name + ext + ': ' + b.slice(0, 8) + '…' + b.slice(-4));
    });
  } catch (err) { L.push('SHA-256: không đọc được (' + String(err && err.message || err).slice(0, 80) + ')'); }
  var tat = Number(pr.getProperty('TAT_LUC') || 0);
  L.push('Tự tắt lúc (TAT_LUC): ' + fmt(tat) + (tat && tat < now ? ' – ĐÃ QUA' : ''));
  L.push('Pilot: ' + (PILOT.batDau || '-') + ' → ' + (PILOT.ketThuc || '-') + ', mỗi ' + PILOT.moiPhut + ' phút, ' + PILOT.tuGio + 'h–' + PILOT.denGio + 'h, đích: ' + (PILOT.dichDangKy || []).join(','));
  if (PILOT.batDau && PILOT.ketThuc) L.push('Pilot kết thúc trước mốc tự tắt: ' + (tat && gioVN_(PILOT.ketThuc) <= tat ? 'CÓ' : 'KHÔNG'));
  var can = 'DUYET|' + PILOT.batDau + '|' + PILOT.ketThuc + '|' + (PILOT.dichDangKy || []).slice().sort().join(',');
  var cd = pr.getProperty('PILOT_DUYET');
  L.push('Chốt duyệt (PILOT_DUYET) = ' + (cd === null ? 'CHƯA CÓ' : cd === can ? 'CÓ – KHỚP' : 'CÓ – KHÔNG KHỚP'));
  L.push('Chuỗi chốt cần tạo (chủ dự án tự tạo): ' + can);
  L.push('Pilot được phép chạy ngay bây giờ: ' + (pilotDangChay_(NOW_()) ? 'CÓ' : 'KHÔNG'));
  L.push('Buổi thử: ' + (BUOI_THU.batDau ? BUOI_THU.batDau + ' → ' + BUOI_THU.ketThuc + ', chỉ ' + BUOI_THU.dich.join(',') + ', tối đa ' + BUOI_THU.toiDa + ' thông báo' + (buoiThuHopLe_() ? '' : ' – CẤU HÌNH SAI, không chạy') : 'TẮT'));
  L.push('Buổi thử – kiểm trước: ' + (pr.getProperty('BT_KIEM_TRUOC') || '(chưa chạy)') + ' · đã bật: ' + (pr.getProperty('BT_DA_BAT') === (BUOI_THU.batDau ? khoaBuoiThu_() : '-') ? 'CÓ' : 'CHƯA') +
    ' · lần gửi trong buổi: ' + (BUOI_THU.batDau ? soLanGuiBT_(pr) : 0) + '/' + BUOI_THU.toiDa);
  L.push('Bộ hẹn giờ: ' + (ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }).join(', ') || '(không có)'));
  try {
    var dk = rows_('dk'), id = (PILOT.dichDangKy || [])[0];
    L.push('Máy đăng ký đang bật: ' + dk.filter(function (r) { return r.trangThai === 'HOAT_DONG'; }).length + '/' + dk.length);
    if (id) { var m = dk.filter(function (r) { return r.id === id; })[0]; L.push('Máy pilot ' + id + ': ' + (m ? (m.trangThai || '?') + ', ' + (m.nenTang || '?') : 'KHÔNG THẤY')); }
  } catch (err) { L.push('Đăng ký: không đọc được'); }
  try {
    var gds = rows_('gd'), dkAll = rows_('dk');
    L.push('Gia đình đang dùng: ' + gds.filter(function (g) { return g.trangThai === 'HOAT_DONG'; }).length + '/' + gds.length + ' · máy bố mẹ đang bật: ' +
      dkAll.filter(function (d) { return d.trangThai === 'HOAT_DONG' && d.maGD; }).length + ' · dùng thử đến: ' + DUNG_THU.den);
  } catch (err) { L.push('Gia đình: không đọc được'); }
  var saiLuc = Number(PropertiesService.getScriptProperties().getProperty('SAI_MA_CANH_BAO_LUC') || 0);
  L.push('Cảnh báo dò mã (≥' + SAI_MA_CANH_BAO + ' lần sai/10 phút): ' + (saiLuc ? 'CÓ, gần nhất ' + fmt(saiLuc) : 'chưa có'));
  try { var xd = Object.keys(PropertiesService.getScriptProperties().getProperties()).filter(function (k) { return k.indexOf('XOA_GD_') === 0; });
        if (xd.length) L.push('Xóa nhà còn dở (bấm Xóa hẳn lại): ' + xd.map(function (k) { return k.slice(7); }).join(', ')); } catch (err) {}
  L.push('Trang này chỉ đọc, không gửi thông báo, không đổi gì.');
  return L.join('\n');
}

function xuLyApi_(q) {
  var pr = PropertiesService.getScriptProperties();
  if (q.lenh === 'bienNhan') return bienNhan_(q);                 // từ Service Worker: xác thực bằng mã biên nhận riêng từng thông báo
  // v4.7: hai lệnh xác thực bằng CHỮ KÝ MÁY do máy chủ cấp lúc đăng ký (không dùng mã thử nghiệm trong đường dẫn)
  if (q.lenh === 'keoCanhBao') return keoCanhBao_(q);
  if (q.lenh === 'soSW') return soSW_(q);
  var a = xacThucMa_(q.k);
  if (!a) { demSaiMa_(); return { ok: false, loi: 'Sai mã thử nghiệm' }; }
  q._gd = a.gd; q._vai = a.vai;                       // do MÁY CHỦ đặt theo mã – không tin giá trị trình duyệt gửi lên
  if (q.lenh === 'vaiTro') return { ok: true, vai: a.vai, tenGD: a.ten || '', maCon: a.vai === 'bome' ? a.maCon : undefined, dungThuDen: DUNG_THU.den };
  if (a.vai === 'con') {                               // máy của con: CHỈ xem tên con trong nhà + bấm đến/về
    if (q.lenh === 'danhSachCon') return { ok: true, con: conCuaGD_(a.gd).map(function (c) { return { ma: c.ma, ten: c.ten }; }) };
    if (q.lenh === 'xacNhan') return xacNhanApi_(q);
    return { ok: false, loi: 'Lệnh không dành cho máy của con' };
  }
  if (a.vai === 'quanTri') switch (q.lenh) {
    case 'taoGiaDinh': return taoGiaDinh_(q);
    case 'dsGiaDinh': return dsGiaDinh_();
    case 'dungGiaDinh': return dungGiaDinh_(q);
    case 'doiMaGiaDinh': return doiMaGiaDinh_(q);
    case 'xoaGiaDinh': return xoaGiaDinh_(q);
    case 'datHanThu': return datHanThu_(q);
  }
  if (a.vai === 'bome') switch (q.lenh) {
    case 'themCon': return themCon_(q);
    case 'suaCon': return suaCon_(q);
    case 'xoaCon': return xoaCon_(q);
    case 'nghiHomNay': return nghiHomNay_(q);
  }
  switch (q.lenh) {
    case 'khoaCongKhai': var pub = layKhoaCongKhaiVapid(); return pub ? { ok: true, khoa: pub } : { ok: false, loi: 'Máy chủ chưa có khóa VAPID' };
    case 'dangKy': return dangKy_(q);
    case 'huyDangKy': return huyDangKy_(q);
    case 'guiThu': return guiThu_(q);
    case 'xacNhan': return xacNhanApi_(q);
    case 'lichSu': return lichSu_(q);
    case 'daThay': return daThay_(q);
    case 'caiDatMay': return caiDatMay_(q);
    case 'danhSachCon': return { ok: true, con: conCuaGD_(q._gd).map(function (c) { return { ma: c.ma, ten: c.ten, hanDen: c.hanDen, hanVe: c.hanVe, ngayHoc: c.maGD ? c.ngayHoc : '', nghiHomNay: luotNghi_(c.ma) === day_(NOW_()) }; }) };
  }
  return { ok: false, loi: 'Lệnh không hợp lệ' };
}

/** Lưu đăng ký nhận thông báo của 1 máy. Cùng endpoint thì cập nhật, không tạo dòng mới. */
function dangKy_(q) {
  var sub = q.sub || {}, ep = String(sub.endpoint || ''), k = sub.keys || {};
  if (!/^https:\/\/[^\/]+\//.test(ep) || !k.p256dh || !k.auth) return { ok: false, loi: 'Đăng ký không hợp lệ' };
  if (!/(^https:\/\/web\.push\.apple\.com\/|^https:\/\/fcm\.googleapis\.com\/|^https:\/\/updates\.push\.services\.mozilla\.com\/|\.notify\.windows\.com\/)/.test(ep))
    return { ok: false, loi: 'Máy chủ đẩy lạ, không nhận' };
  WP._t.parsePub(WP._t.b64uDec(k.p256dh));        // kiểm khóa thiết bị là điểm hợp lệ trên P-256 (lỗi -> từ chối)
  // Định danh CÀI ĐẶT: chuỗi ngẫu nhiên do app tự tạo lúc cài, chỉ để biết "đăng ký mới này thay đăng ký cũ của CÙNG cài đặt".
  // Không chứa thông tin máy/người. Không có -> giữ cách cũ (không gộp gì).
  var cd = /^[A-Za-z0-9-]{16,64}$/.test(String(q.caiDatId || '')) ? String(q.caiDatId) : '';
  return khoa_(function () {
    var s = sh_('dk'), now = NOW_();
    damBaoTieuDe_('dk');
    var v = s.getDataRange().getValues(), id = '', moi = false;
    for (var i = 1; i < v.length; i++) if (String(v[i][D.endpoint]) === ep) {
      s.getRange(i + 1, D.p256dh + 1, 1, 2).setValues([[k.p256dh, k.auth]]);
      s.getRange(i + 1, D.maGD + 1).setValue(q._gd || '');          // máy này giờ thuộc gia đình của mã vừa dùng
      s.getRange(i + 1, D.tenMay + 1, 1, 2).setValues([[String(q.tenMay || '').slice(0, 40), String(q.nenTang || '').slice(0, 20)]]);
      if (cd) s.getRange(i + 1, D.caiDatId + 1).setValue(cd);
      s.getRange(i + 1, D.capNhat + 1).setValue(now);
      s.getRange(i + 1, D.trangThai + 1).setValue('HOAT_DONG');
      id = String(v[i][D.id]); break;
    }
    if (!id) {
      id = 'DK' + taoMa_(6); moi = true;
      s.appendRow([id, ep, k.p256dh, k.auth, String(q.tenMay || '').slice(0, 40), String(q.nenTang || '').slice(0, 20), 'HOAT_DONG', now, now, String(q.ua || '').slice(0, 120), cd, '', q._gd || '']);
    }
    // Chỉ SAU KHI đăng ký mới đã ghi xong: đăng ký cũ của CÙNG cài đặt -> THAY_THE (không gửi nữa, tránh hiện trùng)
    var thay = 0;
    if (cd) {
      v = s.getDataRange().getValues();
      for (var j = 1; j < v.length; j++)
        if (String(v[j][D.caiDatId]) === cd && String(v[j][D.endpoint]) !== ep && String(v[j][D.trangThai]) === 'HOAT_DONG') {
          s.getRange(j + 1, D.capNhat + 1).setValue(now); s.getRange(j + 1, D.trangThai + 1).setValue('THAY_THE'); thay++;
        }
    }
    return { ok: true, id: id, moi: moi, thayThe: thay, chuKy: chuKyMay_(id) };
  });
}
function huyDangKy_(q) {
  return khoa_(function () {
    var s = sh_('dk'), v = s.getDataRange().getValues();
    for (var i = 1; i < v.length; i++) if (String(v[i][D.id]) === String(q.id) && String(v[i][D.maGD] || '') === (q._gd || '')) { s.getRange(i + 1, D.trangThai + 1).setValue('DA_HUY'); return { ok: true }; }
    return { ok: false, loi: 'Không thấy đăng ký' };
  });
}

/** Gửi 1 thông báo thử tới đúng 1 máy (kiểm tra cài đặt). */
function guiThu_(q) {
  var gd = q._gd || '';
  if (gd && !mayCuaGD_(q.id, gd)) return { ok: false, loi: 'Máy này chưa bật thông báo cho gia đình' };
  var now = NOW_(), ma = 'TH-' + Utilities.formatDate(now, TZ, 'yyyyMMdd-HHmmss') + '-' + taoMa_(3);
  var ev = { maSuKien: ma, loai: 'thu', maGD: gd, tieuDe: 'Thông báo thử', noiDung: 'Nếu anh/chị thấy dòng này trên màn hình, thông báo đã hoạt động (' + hm_(now) + ').' };
  khoa_(function () {
    damBaoTieuDe_('sk');
    sh_('sk').appendRow([ma, "'" + day_(now), '-', 'thu', now, '', '', ev.tieuDe, ev.noiDung, gd]);
    xepHangPush_(ev, q.id ? [String(q.id)] : null);
  });
  var kq = guiNgay_(ma);
  return { ok: true, maSuKien: ma, ketQua: kq };
}

/** Con bấm "Đã đến trường" / "Đã về nhà". maLanBam do máy tạo: gửi lại cùng lần bấm (mất mạng) không tạo thêm sự kiện. */
function xacNhanApi_(q) {
  var loai = String(q.loai), ma = String(q.ma || '');
  if (!TEN_LOAI[loai]) return { ok: false, loi: 'Loại không hợp lệ' };
  var con = conCuaGD_(q._gd || '').filter(function (c) { return c.ma === ma; })[0];
  if (!con) return { ok: false, loi: 'Không có con mã ' + ma };
  var now = NOW_(), ngay = day_(now), maSK = 'XN-' + ngay + '-' + ma + '-' + loai + '-L' + luot_(ma);
  var r = khoa_(function () {
    var cu = docCuoi_('sk').filter(function (x) { return x.maSuKien === maSK; })[0];
    if (cu) return { trungLap: true, gio: hm_(cu.luc) };
    var han = loai === 've' ? con.hanVe : con.hanDen, muon = '';
    if (han) { var d = Math.round((now.getTime() - hanLuc_(ngay, han)) / 60000); muon = d > 0 ? d : 0; }
    var ev = { maSuKien: maSK, loai: loai, maGD: con.maGD, tieuDe: con.ten + ' ' + TEN_LOAI[loai],
               noiDung: con.ten + ' ' + TEN_LOAI[loai] + ' lúc ' + hm_(now) + (muon ? ' (muộn ' + muon + ' phút so với ' + han + ')' : '') + '.' };
    damBaoTieuDe_('sk');
    sh_('sk').appendRow([maSK, "'" + ngay, ma, loai, now, muon, String(q.maLanBam || '').slice(0, 40), ev.tieuDe, ev.noiDung, con.maGD]);
    xepHangPush_(ev);
    return { trungLap: false, gio: hm_(now) };
  });
  if (r.trungLap) return { ok: true, trungLap: true, gio: r.gio, maSuKien: maSK };
  return { ok: true, trungLap: false, gio: r.gio, maSuKien: maSK, ketQua: guiNgay_(maSK) };
}

/** CHỈ ĐỂ THỬ: đặt hạn của 1 con = bây giờ + N phút, xóa trạng thái hôm nay (tăng lượt) để thử lại quá giờ. */
function datHanThu_(q) {
  var ma = String(q.ma || ''), loai = q.loai === 'den' ? 'den' : 've', n = Math.round(Number(q.phut));
  if (!(n >= 1 && n <= 180)) return { ok: false, loi: 'Số phút 1–180' };
  return khoa_(function () {
    var s = sh_('con'), v = s.getDataRange().getValues();
    for (var i = 1; i < v.length; i++) if (String(v[i][0]) === ma && !String(v[i][4] || '')) {     // CHỈ bé giả nhóm thử cũ
      var hm = hm_(new Date(NOW_().getTime() + n * 60000));
      PropertiesService.getScriptProperties().setProperty('HAN_THU_' + ma, day_(NOW_()));
      s.getRange(i + 1, loai === 'den' ? 3 : 4).setValue("'" + hm);
      var pr = PropertiesService.getScriptProperties(); pr.setProperty('LUOT_' + ma, String(Number(luot_(ma)) + 1));
      return { ok: true, han: hm, luot: luot_(ma), ghiChu: 'Máy chủ kiểm tra mỗi ' + PHUT_KIEM_TRA + ' phút: cảnh báo đến trong khoảng ' + n + '–' + (n + PHUT_KIEM_TRA + 1) + ' phút.' };
    }
    return { ok: false, loi: 'Không có con mã ' + ma };
  });
}

/** Lịch sử 30 sự kiện gần nhất + trạng thái gửi tới máy đang hỏi. */
function lichSu_(q) {
  var gd = q._gd || '';
  if (gd && q.id && !mayCuaGD_(q.id, gd)) return { ok: false, loi: 'Máy không thuộc gia đình' };
  var sk = docCuoi_('sk', 400).filter(function (e) { return e.maGD === gd; }).slice(-30).reverse(), pu = docCuoi_('pu'), theoSK = {};
  pu.forEach(function (r) { if (!q.id || r.dangKyId === String(q.id)) theoSK[r.maSuKien] = r; });
  return { ok: true, suKien: sk.map(function (e) {
    var p = theoSK[e.maSuKien] || {};
    return { maSuKien: e.maSuKien, loai: e.loai, luc: fmt_(e.luc), tieuDe: e.tieuDe, noiDung: e.noiDung,
             push: p.maPush ? { maPush: p.maPush, trangThai: p.trangThai, soLan: p.soLan, chapNhan: fmtOr_(p.chapNhanLuc), swNhan: fmtOr_(p.swNhanLuc),
                                bam: fmtOr_(p.bamLuc), nguoiThay: fmtOr_(p.nguoiThayLuc), lyDo: p.lyDo, chang: phanLoaiChang_(p) } : null };
  }) };
}
/** Người cầm máy xác nhận: "Tôi đã thấy thông báo này trên màn hình". */
function daThay_(q) {
  var gd = q._gd || '';
  return capNhatPush_(String(q.maPush || ''), function (s, row, r) {
    var may = rows_('dk').filter(function (d) { return d.id === String(r[P.dangKyId]); })[0];
    if (!may || may.maGD !== gd) return { ok: false, loi: 'Không thấy thông báo' };
    if (!r[P.nguoiThayLuc]) s.getRange(row, P.nguoiThayLuc + 1).setValue(NOW_());
    return { ok: true };
  });
}
/** Biên nhận từ Service Worker. q.r = HMAC(bí mật, maPush) do máy chủ cấp trong nội dung đã mã hóa. */
function bienNhan_(q) {
  var maPush = String(q.p || '');
  if (!maPush || String(q.r || '') !== maBienNhan_(maPush)) return { ok: false, loi: 'Biên nhận không hợp lệ' };
  return capNhatPush_(maPush, function (s, row, r) {
    if (q.su === 'hien' && !r[P.swNhanLuc]) {
      s.getRange(row, P.swNhanLuc + 1).setValue(NOW_());            // giờ máy chủ NHẬN biên nhận
      var lm = Number(q.lucMay);                                      // giờ điện thoại GỌI hiển thị (biên nhận gửi muộn vẫn giữ giờ gốc)
      if (lm > 0 && Math.abs(lm - NOW_().getTime()) < 7 * 86400000) { damBaoTieuDe_('pu'); s.getRange(row, P.swLucMay + 1).setValue(new Date(lm)); }
    }
    if (q.su === 'bam' && !r[P.bamLuc]) s.getRange(row, P.bamLuc + 1).setValue(NOW_());
    // v4.7: kết quả hiển thị tách bạch. 'hienLoi' = SW CÓ nhận đẩy nhưng showNotification lỗi (KHÔNG phải "không tới").
    // 'trungTinh' = tới sau hạn nghiệp vụ, đã hiện thông báo trung tính không chuông.
    if (q.su === 'hien' || q.su === 'hienLoi' || q.su === 'trungTinh') {
      damBaoTieuDe_('pu');
      var cu = String(r[P.swKetQua] || '');
      if (!cu || (cu === 'hienLoi' && q.su !== 'hienLoi')) s.getRange(row, P.swKetQua + 1).setValue(q.su);
      if (q.su === 'hienLoi') { s.getRange(row, P.swLoi + 1).setValue(String(q.loi || '').slice(0, 120)); if (!r[P.swLoiLuc]) s.getRange(row, P.swLoiLuc + 1).setValue(NOW_()); }
      if (q.su === 'trungTinh' && !r[P.swNhanLuc]) {
        s.getRange(row, P.swNhanLuc + 1).setValue(NOW_());
        var lm2 = Number(q.lucMay); if (lm2 > 0 && Math.abs(lm2 - NOW_().getTime()) < 7 * 86400000) s.getRange(row, P.swLucMay + 1).setValue(new Date(lm2));
      }
      var nl = Number(q.nhanLuc);
      if (nl > 0 && Math.abs(nl - NOW_().getTime()) < 7 * 86400000 && !r[P.swNhanPushLucMay]) s.getRange(row, P.swNhanPushLucMay + 1).setValue(new Date(nl));
    }
    // Biên nhận có thể đến TRƯỚC khi máy chủ kịp ghi "đã chấp nhận" (lệnh gửi đang chạy) – không đổi trạng thái gửi ở đây.
    return { ok: true };
  });
}

/* ============================ v4.7: CHẶNG, HẠN NGHIỆP VỤ, KÉO CẢNH BÁO ============================ */
/** Hạn hiệu lực nghiệp vụ của sự kiện (ms). Không có giờ sự kiện -> tính từ bây giờ. */
function hetHan_(e) {
  var t = e && e.luc ? new Date(e.luc).getTime() : NOW_().getTime();
  return t + (HIEU_LUC_PHUT[e && e.loai] || 60) * 60000;
}
/** Diễn giải trung thực một dòng P_Push theo chặng. Thiếu biên nhận KHÔNG được ghi là "Apple/APNs không giao". */
function phanLoaiChang_(p) {
  if (p.swKetQua === 'hienLoi') return 'SW đã nhận đẩy nhưng hiển thị lỗi' + (p.swLoi ? ' (' + p.swLoi + ')' : '');
  if (p.swKetQua === 'trungTinh') return 'SW đã nhận sau hạn – hiện thông báo trung tính';
  if (p.swNhanLuc) return 'SW đã nhận và hiển thị';
  if (p.chapNhanLuc) return 'thiếu biên nhận – chưa rõ chặng';
  if (p.trangThai === 'THU_LAI' || p.trangThai === 'DANG_GUI' || p.trangThai === 'CHO_GUI') return 'đang gửi';
  return 'chưa được máy chủ đẩy nhận';
}
/** Chữ ký máy: HMAC(bí mật, 'may|' + id) – cấp lúc đăng ký, chỉ dùng cho đúng máy đó. */
function chuKyMay_(id) {
  var bm = PropertiesService.getScriptProperties().getProperty('BI_MAT_BIEN_NHAN') || '';
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('may|' + id, bm)).replace(/=+$/, '').slice(0, 32);
}
function xacThucMay_(q) {
  var id = String(q.id || ''), ck = String(q.ck || '');
  if (!/^DK[0-9A-F]{6}$/.test(id) || !ck || ck !== chuKyMay_(id)) return null;
  var may = rows_('dk').filter(function (d) { return d.id === id; })[0];
  if (!may || may.trangThai !== 'HOAT_DONG') return null;
  return chanGD_(trangThaiGD_(), may.maGD, null) ? null : may;     // v5.1: máy của nhà đang tạm dừng không kéo được cảnh báo
}
/** Sự kiện quá giờ đã được giải quyết tại nguồn: con đã xác nhận cùng ngày/loại/lượt. */
function daGiaiQuyet_(maSK, skTheoMa) {
  var m = /^QG-(\d{4}-\d{2}-\d{2})-([^-]+)-(den|ve)(-L\d+)$/.exec(maSK);
  return !!(m && skTheoMa['XN-' + m[1] + '-' + m[2] + '-' + m[3] + m[4]]);
}
/** MỞ APP -> KÉO CẢNH BÁO: chỉ đúng máy (chữ ký), 24 giờ, chỉ khi conHieuLuc VÀ chuaNguoiThay. Không ghi gì (mở app ≠ đã đọc). */
function keoCanhBao_(q) {
  var may = xacThucMay_(q);
  if (!may) return { ok: false, loi: 'Không xác thực được máy' };
  var now = NOW_().getTime(), sk = {}; docCuoi_('sk').forEach(function (e) { sk[e.maSuKien] = e; });
  var ds = docCuoi_('pu').filter(function (p) {
    var e = sk[p.maSuKien];
    if (p.dangKyId !== may.id || !e || String(e.loai).indexOf('quagio') !== 0) return false;
    var luc = new Date(e.luc).getTime();
    if (!(now - luc <= KEO_GIO * 3600000)) return false;
    if (p.nguoiThayLuc) return false;                                   // chuaNguoiThay
    if (now > hetHan_(e) || daGiaiQuyet_(p.maSuKien, sk)) return false;  // conHieuLuc
    return true;
  }).map(function (p) { var e = sk[p.maSuKien]; return { maSuKien: e.maSuKien, maPush: p.maPush, tieuDe: e.tieuDe, noiDung: e.noiDung, luc: fmt_(e.luc) }; });
  return { ok: true, canhBao: ds };
}
/** Sổ chặng của SW (app gửi khi mở). Xác thực bằng chữ ký máy. Chỉ ghi dòng hợp lệ, tối đa SO_SW_TOI_DA. */
function soSW_(q) {
  var may = xacThucMay_(q);
  if (!may) return { ok: false, loi: 'Không xác thực được máy' };
  var dong = (Array.isArray(q.dong) ? q.dong : []).slice(0, SO_SW_TOI_DA).filter(function (d) { return d && /^[a-zA-Z]{2,12}$/.test(String(d.c || '')); });
  if (!dong.length) return { ok: true, ghi: 0 };
  return khoa_(function () {
    var s = sh_('sw'), now = NOW_();
    dong.forEach(function (d) {
      var lm = Number(d.l); s.appendRow([now, may.id, lm > 0 ? new Date(lm) : '', String(d.c), String(d.p || '').slice(0, 80), String(d.k || '').slice(0, 120)]);
    });
    return { ok: true, ghi: dong.length };
  });
}

/* ============================ HÀNG ĐỢI PUSH ============================ */
/** Xếp 1 thông báo cho mỗi máy đang hoạt động (hoặc chỉ các máy trong chiMay). Gọi TRONG khóa. */
function xepHangPush_(ev, chiMay) {
  var bt = buoiThuDangChay_(NOW_()), gd = String(ev.maGD || '');
  var may = rows_('dk').filter(function (d) { return d.trangThai === 'HOAT_DONG' && d.maGD === gd && (!chiMay || chiMay.indexOf(d.id) >= 0) && (!bt || BUOI_THU.dich.indexOf(d.id) >= 0); });
  var pus = docCuoi_('pu'), co = {}; pus.forEach(function (r) { co[r.maPush] = 1; });
  var daGui = bt ? pus.filter(function (r) { return new Date(r.taoLuc).getTime() >= gioVN_(BUOI_THU.batDau); }).length : 0;
  var s = sh_('pu'), now = NOW_(), n = 0;
  may.forEach(function (d) {
    var maPush = ev.maSuKien + '#' + d.id;
    if (co[maPush]) return;
    if (bt && daGui + n >= BUOI_THU.toiDa) { ghiNhatKy_('buoi-thu', 0, 'ĐỦ ' + BUOI_THU.toiDa + ' thông báo – không gửi thêm: ' + maPush, ''); return; }
    s.appendRow([maPush, ev.maSuKien, d.id, 'CHO_GUI', 0, '', '', '', '', '', '', '', now, now, '', '']);
    n++;
  });
  return n;
}

/** Gửi ngay các thông báo của 1 sự kiện (khi con vừa bấm) – không chờ bộ hẹn giờ. */
function guiNgay_(maSK) {
  var kq = xuLyHangDoi_(function (r) { return r.maSuKien === maSK; });
  return kq;
}

/** v5.3 (phản biện ChatGPT 7944686 mục 3 – không bỏ sót hàng đợi khi > 400 dòng mới):
 *  Đọc 2 vùng, mỗi lần đọc ≤ DOC_TOI_DA dòng: (A) từ CON TRỎ = dòng chờ cũ nhất chưa xong (thuộc tính PU_CON_TRO), tối đa CON_TRO_DOAN đoạn/lượt
 *  nếu đoạn không có dòng chờ; (B) 400 dòng cuối như cũ. Vùng A đứng trước -> dòng chờ CŨ NHẤT được nhận trước (giới hạn 30/lượt).
 *  Con trỏ KHÔNG BAO GIỜ vượt qua một dòng còn chờ (CHO_GUI / THU_LAI / DANG_GUI). Xóa dòng P_Push (xóa nhà) -> đặt lại con trỏ về đầu bảng. Gọi TRONG khóa. */
var CON_TRO_DOAN = 5;
function laDongCho_(tt) { return tt === 'CHO_GUI' || tt === 'THU_LAI' || tt === 'DANG_GUI'; }
function docHangDoi_(s, last) {
  var n = T.pu[1].length, tail = Math.max(2, last - DOC_TOI_DA + 1);
  var ct = Number(PropertiesService.getScriptProperties().getProperty('PU_CON_TRO') || 2);
  if (!(ct >= 2) || ct > last + 1) ct = 2;
  var v = [], row = [], moi = -1, ra = ct, doan = 0;
  while (ra < tail && doan < CON_TRO_DOAN) {                 // vùng A: dòng cũ hơn 400 dòng cuối
    var den = Math.min(ra + DOC_TOI_DA - 1, tail - 1), a = s.getRange(ra, 1, den - ra + 1, n).getValues();
    a.forEach(function (r, j) { if (laDongCho_(String(r[P.trangThai]))) { if (moi < 0) moi = ra + j; v.push(r); row.push(ra + j); } });
    doan++; ra = den + 1;
    if (moi >= 0) break;                                     // đã gặp dòng chờ cũ nhất -> con trỏ dừng ở đó
  }
  var b = s.getRange(tail, 1, last - tail + 1, n).getValues(), moiB = -1;   // vùng B: 400 dòng cuối (như cũ)
  b.forEach(function (r, j) { v.push(r); row.push(tail + j); if (moiB < 0 && laDongCho_(String(r[P.trangThai]))) moiB = tail + j; });
  var conTroMoi = moi >= 0 ? moi : (ra < tail ? ra : (moiB >= 0 ? moiB : last + 1));
  return { v: v, row: row, conTro: ct, conTroMoi: conTroMoi };
}

/** Lấy các dòng cần gửi (trong khóa) -> gửi song song NGOÀI khóa -> ghi kết quả (trong khóa).
 *  Ghi DANG_GUI + tăng số lần TRƯỚC khi gửi: bị ngắt giữa chừng thì lần sau biết là "có thể đã gửi". */
function xuLyHangDoi_(loc) {
  var now = NOW_(), viec = [], conLai = 0;
  khoa_(function () {
    var s = sh_('pu'), last = s.getLastRow();
    if (last < 2) return;
    var dq = docHangDoi_(s, last), v = dq.v, soDong = dq.row;
    var mayTheoId = {}; rows_('dk').forEach(function (d) { mayTheoId[d.id] = d; });
    var gdSK = {}, lucSK = {}; docCuoi_('sk').forEach(function (e) { gdSK[e.maSuKien] = e.maGD; lucSK[e.maSuKien] = e.luc; });
    var gdTT = trangThaiGD_();
    var bt = buoiThuDangChay_(now), prBT = PropertiesService.getScriptProperties(), lanBT = bt ? soLanGuiBT_(prBT) : 0, lanBT0 = lanBT;
    for (var i = 0; i < v.length; i++) {
      var r = v[i], row = soDong[i], tt = String(r[P.trangThai]), obj = hangPu_(r);
      if (loc && !loc(obj)) continue;
      var den = tt === 'CHO_GUI' || (tt === 'THU_LAI' && new Date(r[P.thuLaiLuc]).getTime() <= now.getTime()) ||
                (tt === 'DANG_GUI' && now.getTime() - new Date(r[P.lanGuiCuoiLuc]).getTime() > KET_DANG_GUI_GIAY * 1000);
      if (!den) continue;
      if (viec.length >= GUI_TOI_DA_MOI_LUOT) { conLai++; continue; }   // v5.2: giới hạn mỗi lượt (sổ đang bay < 9 KB); dòng giữ nguyên cho lượt sau
      var may = mayTheoId[obj.dangKyId];
      if (!may || may.trangThai !== 'HOAT_DONG') { datPush_(s, row, { trangThai: 'HET_HAN_DANG_KY', lyDo: 'Máy đã hủy/hết hạn đăng ký', capNhat: now }); continue; }
      if ((gdSK[obj.maSuKien] || '') !== may.maGD) { datPush_(s, row, { trangThai: 'THAT_BAI', lyDo: 'Khác gia đình – không gửi', capNhat: now }); continue; }   // lớp chặn thứ 2
      var chan = chanGD_(gdTT, may.maGD, lucSK[obj.maSuKien]);   // v5.1: gia đình phải ĐANG DÙNG lúc gửi (fail-closed)
      if (chan) { datPush_(s, row, { trangThai: 'THAT_BAI', lyDo: chan, capNhat: now }); continue; }
      var lan = (Number(r[P.soLan]) || 0) + 1;
      if (lan > TOI_DA_LAN) { datPush_(s, row, { trangThai: 'THAT_BAI', lyDo: 'Hết ' + TOI_DA_LAN + ' lần thử. ' + r[P.lyDo], capNhat: now }); continue; }
      if (bt && BUOI_THU.dich.indexOf(obj.dangKyId) < 0) { datPush_(s, row, { trangThai: 'THAT_BAI', lyDo: 'Buổi thử: máy ngoài đích – không gửi', capNhat: now }); continue; }
      if (bt && lanBT >= BUOI_THU.toiDa) { datPush_(s, row, { trangThai: 'THAT_BAI', lyDo: 'Buổi thử: đủ ' + BUOI_THU.toiDa + ' lần gửi – không gửi thêm', capNhat: now }); continue; }
      if (bt) lanBT++;
      datPush_(s, row, { soLan: lan, lanGuiCuoiLuc: now, capNhat: now, trangThai: 'DANG_GUI' });
      viec.push({ row: row, maPush: obj.maPush, maSuKien: obj.maSuKien, lan: lan, may: may, guiLai: Number(obj.guiLaiBN) > 0 });
    }
    if (bt && lanBT !== lanBT0) prBT.setProperty('BT_LAN_GUI', khoaBuoiThu_() + '|' + lanBT);   // ghi TRONG khóa, TRƯỚC khi gửi
    if (dq.conTroMoi !== dq.conTro) prBT.setProperty('PU_CON_TRO', String(dq.conTroMoi));
    SpreadsheetApp.flush();
  });
  if (!viec.length) return { soGui: 0, conLai: conLai };

  var sk = {}; docCuoi_('sk').forEach(function (e) { sk[e.maSuKien] = e; });
  var vapid = khoaVapid_(), yc = [], loiTao = {};
  viec.forEach(function (w, i) {
    try {
      var e = sk[w.maSuKien] || { loai: 'thu', tieuDe: 'Gia đình của mình', noiDung: 'Có thông báo mới' };
      var nd = noiDungHienThi_(e, w.may);
      var noiDung = JSON.stringify({ v: 2, i: w.maSuKien, p: w.maPush, r: maBienNhan_(w.maPush), l: e.loai,
                                     t: nd.t, b: nd.b, n: w.lan, g: w.guiLai ? 1 : 0, het: hetHan_(e) });
      var req = WP.buildRequest({ endpoint: w.may.endpoint, keys: { p256dh: w.may.p256dh, auth: w.may.auth } }, noiDung, vapid,
                                { payload: true, ttl: TTL_GIAY[e.loai] || 3600, urgency: 'high' });
      req.url = w.may.endpoint;
      yc.push(req); w.idx = yc.length - 1;
    } catch (err) { loiTao[i] = String(err && err.message || err); }
  });
  // v5.1 CHỐT PHÁT (trong khóa, cùng khóa với tạm dừng gia đình): kiểm lại gia đình + máy + dòng ngay trước khi phát.
  // Tạm dừng xong TRƯỚC chốt phát -> không phát. Chốt phát xong TRƯỚC tạm dừng -> ghi vào DANG_BAY, tạm dừng báo "đang bay (không thu hồi được)".
  var huyChot = {}, phat = [], maBay = 'B' + taoMa_(8);
  khoa_(function () {
    var s = sh_('pu'), now3 = NOW_(), gdTT = trangThaiGD_(), mayTT = {}, lucSK = {};
    rows_('dk').forEach(function (d) { mayTT[d.id] = d; });
    docCuoi_('sk').forEach(function (e) { lucSK[e.maSuKien] = e.luc; });
    viec.forEach(function (w, i) {
      if (loiTao[i]) return;
      var m = mayTT[w.may.id], hang = s.getRange(w.row, 1, 1, T.pu[1].length).getValues()[0];
      var lyDo = !m || m.trangThai !== 'HOAT_DONG' ? 'Máy đã hủy/hết hạn đăng ký' :
                 String(hang[P.maPush]) !== w.maPush || String(hang[P.trangThai]) !== 'DANG_GUI' || Number(hang[P.soLan]) !== w.lan ? 'Dòng đã đổi trước khi phát' :
                 chanGD_(gdTT, m.maGD, lucSK[w.maSuKien]);
      if (lyDo) {
        huyChot[i] = 1;
        if (String(hang[P.maPush]) === w.maPush && String(hang[P.trangThai]) === 'DANG_GUI') datPush_(s, w.row, { trangThai: m && m.trangThai !== 'HOAT_DONG' ? 'HET_HAN_DANG_KY' : 'THAT_BAI', lyDo: lyDo + ' (hủy lúc chốt phát)', capNhat: now3 });
        return;
      }
      phat.push({ p: w.maPush, gd: m.maGD }); w.bay = phat[phat.length - 1];
    });
    if (phat.length) {
      var loiSo = '';
      try { ghiDangBay_(maBay, phat, now3.getTime(), now3.getTime() + (GIOI_HAN_LUOT_GIAY + HAN_DANG_BAY_GIAY) * 1000); } catch (err) { loiSo = String(err && err.message || err); }
      if (loiSo) {   // v5.2 FAIL-CLOSED: không ghi được sổ đang bay -> KHÔNG phát (nếu phát thì tạm dừng/xóa nhà không biết có request đang bay)
        viec.forEach(function (w, i) {
          if (loiTao[i] || huyChot[i]) return;
          huyChot[i] = 1;
          datPush_(s, w.row, { trangThai: 'THU_LAI', thuLaiLuc: new Date(now3.getTime() + CHO_THU_LAI_GIAY[0] * 1000), soLan: w.lan - 1,
                               lyDo: 'Chưa phát: không ghi được sổ đang bay (' + loiSo.slice(0, 80) + ')', capNhat: now3 });
        });
        ghiNhatKy_('gui', 0, 'Không ghi được sổ đang bay – hoãn ' + phat.length + ' thông báo', loiSo);
        phat = [];
      }
    }
    SpreadsheetApp.flush();
  });
  var yc2 = [], idx2 = {};
  viec.forEach(function (w, i) { if (!loiTao[i] && !huyChot[i]) { idx2[i] = yc2.length; yc2.push(yc[w.idx]); } });
  var t0 = Date.now(), resp = [], loiMang = '';
  try { resp = yc2.length ? UrlFetchApp.fetchAll(yc2) : []; } catch (err) { loiMang = String(err && err.message || err); }
  var ms = Date.now() - t0, tong = { soGui: yc2.length, chapNhan: 0, thuLai: 0, hetHan: 0, loi: 0, huy: Object.keys(huyChot).length, ms: ms, conLai: conLai, boQua: 0 };

  khoa_(function () {
    var s = sh_('pu'), now2 = NOW_();
    // v5.3 (phản biện ChatGPT 7944686 mục 1): request có KẾT QUẢ KHÔNG RÕ (fetchAll ném lỗi / thiếu phản hồi) có thể đã tới máy chủ đẩy
    // -> GIỮ trong sổ đang bay thêm đủ HAN_DANG_BAY_GIAY tính từ lúc biết lỗi (tạm dừng vẫn đếm, xóa nhà vẫn bị chặn), chỉ bỏ các mục đã có kết quả.
    // Không ghi lại được sổ thu gọn -> GIỮ NGUYÊN sổ cũ: hạn 13 phút sau chốt phát ≥ 7 phút sau lúc biết lỗi (v5.4) – không bao giờ xóa sổ khi còn kết quả không rõ.
    var khongRo = [];
    viec.forEach(function (w, i) { if (!loiTao[i] && !huyChot[i] && w.bay && !resp[idx2[i]]) khongRo.push(w.bay); });
    if (!khongRo.length) xoaDangBay_(maBay);
    else {
      try { ghiDangBay_(maBay, khongRo, now2.getTime(), now2.getTime() + HAN_DANG_BAY_GIAY * 1000); } catch (err) { ghiNhatKy_('gui', 0, 'Giữ nguyên sổ đang bay ' + maBay, String(err && err.message || err)); }
      ghiNhatKy_('gui', 0, 'Kết quả không rõ: giữ ' + khongRo.length + ' thông báo trong sổ đang bay ' + HAN_DANG_BAY_GIAY + ' giây', loiMang || 'thiếu phản hồi');
    }
    viec.forEach(function (w, i) {
      if (huyChot[i]) return;
      // v5.2: lượt khác đã nhận lại dòng này (DANG_GUI quá 180 giây trong lúc lượt này còn chờ mạng) -> không ghi đè kết quả của lượt đó
      var hang = s.getRange(w.row, 1, 1, T.pu[1].length).getValues()[0];
      if (String(hang[P.maPush]) !== w.maPush || Number(hang[P.soLan]) !== w.lan) { tong.boQua++; return; }
      if (loiTao[i]) { datPush_(s, w.row, { trangThai: 'THAT_BAI', lyDo: 'Không tạo được yêu cầu: ' + loiTao[i], capNhat: now2 }); tong.loi++; return; }
      var r = resp[idx2[i]];
      if (!r) {   // lỗi mạng trước/trong khi gửi: không biết đã đi chưa -> thử lại (điện thoại gộp theo tag nếu trùng)
        datPush_(s, w.row, { trangThai: 'THU_LAI', thuLaiLuc: new Date(now2.getTime() + CHO_THU_LAI_GIAY[Math.min(w.lan - 1, 3)] * 1000),
                             lyDo: 'Lỗi mạng khi gửi: ' + (loiMang || 'không có phản hồi'), capNhat: now2, msGui: ms });
        tong.thuLai++; return;
      }
      var code = r.getResponseCode(), pl = WP.classifyResponse(code, r.getAllHeaders(), r.getContentText());
      if (pl.tt === 'DA_CHAP_NHAN_PUSH') { datPush_(s, w.row, { maHTTP: code, chapNhanLuc: now2, lyDo: '', capNhat: now2, msGui: ms, trangThai: 'DA_CHAP_NHAN' }); tong.chapNhan++; return; }
      if (pl.xoaDangKy) { danhDauMay_(w.may.id, 'HET_HAN'); datPush_(s, w.row, { maHTTP: code, lyDo: pl.lyDo, capNhat: now2, trangThai: 'HET_HAN_DANG_KY' }); tong.hetHan++; return; }
      if (pl.thuLai && w.lan < TOI_DA_LAN) {
        var cho = Math.max(pl.sauGiay || 0, CHO_THU_LAI_GIAY[Math.min(w.lan - 1, 3)]);
        datPush_(s, w.row, { maHTTP: code, lyDo: pl.lyDo, thuLaiLuc: new Date(now2.getTime() + cho * 1000), capNhat: now2, msGui: ms, trangThai: 'THU_LAI' });
        tong.thuLai++; return;
      }
      datPush_(s, w.row, { maHTTP: code, lyDo: (pl.thuLai ? 'Hết ' + TOI_DA_LAN + ' lần thử. ' : '') + pl.lyDo, capNhat: now2, msGui: ms, trangThai: 'THAT_BAI' }); tong.loi++;
    });
  });
  return tong;
}

/* ============================ BỘ HẸN GIỜ 5 PHÚT ============================ */
/** Phát hiện quá giờ (đến trường / về nhà) + gửi lại thông báo đến hạn thử lại. Không phụ thuộc cha mẹ mở app. */
function kiemTraPush() {
  var bd = Date.now(), ct = '', loi = '';
  try {
    var tat = Number(PropertiesService.getScriptProperties().getProperty('TAT_LUC') || 0);
    // TỰ TẮT 72 GIỜ LUÔN THẮNG: dừng bất kể pilot (pilot không bao giờ kéo dài thời gian thử)
    if (tat && NOW_().getTime() > tat) { dungThuNghiem(); ct = 'tự tắt sau ' + TU_TAT_SAU_GIO + ' giờ'; return; }
    var moi = phatHienQuaGio_();
    var pl = taoLuotPilot_();
    var gl = guiLaiKhongBienNhan_();
    var bs = boSungThieu_();
    var kq = xuLyHangDoi_(null);
    ct = 'quá giờ mới ' + moi + (pl ? '; pilot ' + pl : '') + (gl ? '; GỬI LẠI (không biên nhận) ' + gl : '') + (bs ? '; BỔ SUNG ' + bs + ' thông báo bị thiếu' : '') + '; gửi ' + kq.soGui + (kq.soGui ? ' (chấp nhận ' + kq.chapNhan + ', thử lại ' + kq.thuLai + ', hết hạn ' + kq.hetHan + ', lỗi ' + kq.loi + ')' : '');
  } catch (e) { loi = String(e && e.message || e); }
  finally { ghiNhatKy_('hen-gio', Date.now() - bd, ct, loi); }
}
function phatHienQuaGio_() {
  return khoa_(function () {
    var now = NOW_(), ngay = day_(now), sk = docCuoi_('sk'), n = 0;
    var da = {}; sk.forEach(function (e) { if (e.ngay === ngay) da[e.maSuKien] = 1; });
    var gdHD = {}; rows_('gd').forEach(function (g) { if (g.trangThai === 'HOAT_DONG') gdHD[g.maGD] = 1; });
    var thu = (function () { var d = new Date(now.getTime() + 7 * 3600000).getUTCDay(); return String(d === 0 ? 7 : d); })();
    rows_('con').forEach(function (con) {
      if (con.trangThai === 'DA_XOA') return;
      if (!con.maGD) { if (PropertiesService.getScriptProperties().getProperty('HAN_THU_' + con.ma) !== ngay) return; }   // bé giả: chỉ khi vừa đặt hạn thử hôm nay
      else {
        if (!gdHD[con.maGD]) return;                                                  // nhà đã tạm dừng
        if (String(con.ngayHoc || '12345').indexOf(thu) < 0) return;                  // không phải ngày đi học
        if (luotNghi_(con.ma) === ngay) return;                                       // bố mẹ báo hôm nay nghỉ
      }
      [['den', con.hanDen], ['ve', con.hanVe]].forEach(function (p) {
        var loai = p[0], han = p[1];
        if (!han || now.getTime() <= hanLuc_(ngay, han)) return;
        var L = '-L' + luot_(con.ma);
        if (da['XN-' + ngay + '-' + con.ma + '-' + loai + L]) return;           // con đã xác nhận
        var maSK = 'QG-' + ngay + '-' + con.ma + '-' + loai + L;
        if (da[maSK]) return;                                                     // đã cảnh báo rồi
        var ev = { maSuKien: maSK, loai: 'quagio_' + loai, maGD: con.maGD,
                   tieuDe: '⚠ ' + con.ten + ' chưa báo ' + (loai === 've' ? 'về nhà' : 'đến trường'),
                   noiDung: 'Quá hạn ' + han + ' (phát hiện ' + hm_(now) + '). Hãy gọi kiểm tra.' };
        damBaoTieuDe_('sk');
        sh_('sk').appendRow([maSK, "'" + ngay, con.ma, ev.loai, now, Math.round((now.getTime() - hanLuc_(ngay, han)) / 60000), '', ev.tieuDe, ev.noiDung, con.maGD]);
        xepHangPush_(ev); n++;
      });
    });
    return n;
  });
}

/** CHỐNG MẤT: sự kiện (hôm qua/hôm nay) đã ghi nhưng thiếu dòng Push cho máy đang hoạt động (lỗi giữa 2 bước ghi)
 *  -> xếp hàng bổ sung. Chỉ cho máy đăng ký TRƯỚC sự kiện; bỏ qua thông báo thử (chỉ dành 1 máy). */
function boSungThieu_() {
  return khoa_(function () {
    var now = NOW_(), homQua = day_(new Date(now.getTime() - 86400000)), n = 0;
    var may = rows_('dk').filter(function (d) { return d.trangThai === 'HOAT_DONG'; });
    var co = {}; docCuoi_('pu').forEach(function (r) { co[r.maPush] = 1; });
    var gdTT = trangThaiGD_();
    docCuoi_('sk').forEach(function (e) {
      if (e.loai === 'thu' || e.loai === 'pilot' || e.ngay < homQua) return;
      if (chanGD_(gdTT, e.maGD, e.luc)) return;      // v5.1: nhà tạm dừng / sự kiện trước lúc tạm dừng -> không bổ sung
      var thieu = may.filter(function (d) { return d.maGD === e.maGD && !co[e.maSuKien + '#' + d.id] && new Date(d.taoLuc).getTime() <= new Date(e.luc).getTime(); });
      if (thieu.length) n += xepHangPush_(e, thieu.map(function (d) { return d.id; }));
    });
    return n;
  });
}

/* ============================ RIÊNG TƯ MÀN HÌNH KHÓA ============================ */
/** Mặc định KHÔNG lộ tên trẻ / loại sự kiện / giờ trên màn hình khóa. Chi tiết chỉ xem trong app.
 *  Cha mẹ muốn thấy chi tiết thì tự bật cho TỪNG máy (hienChiTiet = CO). Lượt pilot luôn chung chung. */
function noiDungHienThi_(e, may) {
  var chiTiet = String(may && may.hienChiTiet) === 'CO' && e.loai !== 'pilot';
  if (chiTiet) return { t: e.tieuDe, b: e.noiDung };
  if (String(e.loai).indexOf('quagio') === 0) return { t: '⚠ Gia đình của mình', b: 'Có cảnh báo cần kiểm tra ngay. Mở app để xem.' };
  if (e.loai === 'pilot') return { t: 'Gia đình của mình (thử nghiệm)', b: 'Lượt kiểm tra định kỳ. Không cần làm gì.' };
  return { t: 'Gia đình của mình', b: 'Có cập nhật mới. Mở app để xem.' };
}
function caiDatMay_(q) {
  return khoa_(function () {
    damBaoTieuDe_('dk');
    var s = sh_('dk'), v = s.getDataRange().getValues();
    for (var i = 1; i < v.length; i++) if (String(v[i][D.id]) === String(q.id) && String(v[i][D.maGD] || '') === (q._gd || '')) {
      s.getRange(i + 1, D.hienChiTiet + 1).setValue(q.hienChiTiet === true ? 'CO' : 'KHONG');
      return { ok: true, hienChiTiet: q.hienChiTiet === true };
    }
    return { ok: false, loi: 'Không thấy máy' };
  });
}

/* ============================ GỬI LẠI KHI KHÔNG CÓ BIÊN NHẬN ============================ */
/** Cảnh báo quá giờ đã được Apple/Google nhận (201) nhưng sau 3 phút máy chưa gửi biên nhận -> gửi lại ĐÚNG 1 lần.
 *  Cùng mã sự kiện (tag) nên nếu lần đầu đã hiện thì lần sau THAY thế, không thành 2 thông báo (lần gửi lại không đổ chuông lại).
 *  Thiếu biên nhận KHÔNG có nghĩa là máy không nhận – đây chỉ là lớp an toàn, có ghi lại để đo. */
function guiLaiKhongBienNhan_() {
  return khoa_(function () {
    var s = sh_('pu'), last = s.getLastRow(), from = Math.max(2, last - DOC_TOI_DA + 1), now = NOW_().getTime(), n = 0;
    if (last < 2) return 0;
    damBaoTieuDe_('pu');
    var v = s.getRange(from, 1, last - from + 1, T.pu[1].length).getValues();
    for (var i = 0; i < v.length; i++) {
      var r = hangPu_(v[i]);
      if (r.trangThai !== 'DA_CHAP_NHAN' || r.swNhanLuc || Number(r.guiLaiBN) > 0 || r.maSuKien.indexOf('QG-') !== 0) continue;
      var cn = r.chapNhanLuc ? new Date(r.chapNhanLuc).getTime() : 0;
      if (!cn || now - cn < GUI_LAI_KHONG_BIEN_NHAN_PHUT * 60000 || now - cn > 60 * 60000) continue;
      datPush_(s, from + i, { guiLaiBN: 1, lyDo: 'Gửi lại: 201 nhưng ' + GUI_LAI_KHONG_BIEN_NHAN_PHUT + ' phút chưa có biên nhận', capNhat: NOW_(), trangThai: 'CHO_GUI' });
      n++;
    }
    return n;
  });
}

/* ============================ BUỔI THỬ CHỨC NĂNG (tự bật – tự tắt) ============================ */
function buoiThuHopLe_() {
  var a = gioVN_(BUOI_THU.batDau), b = gioVN_(BUOI_THU.ketThuc);
  return !!(BUOI_THU.dich && BUOI_THU.dich.length && BUOI_THU.toiDa > 0 && a && b && b > a && b - a <= BUOI_THU_TOI_DA_GIO * 3600000);
}
function buoiThuDangChay_(now) {
  if (!buoiThuHopLe_()) return false;
  var t = now.getTime(); return t >= gioVN_(BUOI_THU.batDau) && t < gioVN_(BUOI_THU.ketThuc);
}
/** Đếm dòng P_Push đang CHO_GUI / THU_LAI / DANG_GUI (vùng bộ gửi xử lý) thỏa điều kiện. Gọi TRONG khóa. */
function demHangDoi_(dk) {
  var p = sh_('pu'), last = p.getLastRow(), from = Math.max(2, last - DOC_TOI_DA + 1), n = 0;
  if (last < 2) return 0;
  p.getRange(from, 1, last - from + 1, T.pu[1].length).getValues().forEach(function (r) {
    var o = hangPu_(r); if ((o.trangThai === 'CHO_GUI' || o.trangThai === 'THU_LAI' || o.trangThai === 'DANG_GUI') && dk(o)) n++;
  });
  return n;
}
function soLanGuiBT_(pr) { var v = String(pr.getProperty('BT_LAN_GUI') || ''), k = khoaBuoiThu_() + '|'; return v.indexOf(k) === 0 ? Number(v.slice(k.length)) || 0 : 0; }
function khoaBuoiThu_() { return BUOI_THU.batDau + '|' + BUOI_THU.ketThuc + '|' + BUOI_THU.dich.slice().sort().join(','); }
/** Gọi mỗi 10 phút từ tuCapNhat (CapNhat.gs). Trong khung giờ: KIỂM TRƯỚC rồi mới bật hẹn giờ (1 lần). Hết giờ: tắt. */
function tuDongBuoiThu() {
  try { damBaoHenGio_(); } catch (e) { ghiNhatKy_('dung-thu', 0, '', String(e && e.message || e)); }
  var pr = PropertiesService.getScriptProperties(), now = NOW_(), coHenGio = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'kiemTraPush'; });
  if (buoiThuHopLe_() && now.getTime() >= gioVN_(BUOI_THU.ketThuc)) {
    if (coHenGio && pr.getProperty('BT_DA_BAT') === khoaBuoiThu_()) { dungThuNghiem(); ghiNhatKy_('buoi-thu', 0, 'Hết giờ ' + BUOI_THU.ketThuc + ' – đã tắt hẹn giờ', ''); return 'tat'; }
    return '';
  }
  if (!buoiThuDangChay_(now) || pr.getProperty('BT_DA_BAT') === khoaBuoiThu_()) return '';
  // (ChatGPT 20/12 – đk 1) còn hẹn giờ cũ: DỪNG nó, KHÔNG kiểm trước trong cùng lượt; chờ quá giới hạn 6 phút của Apps Script.
  if (coHenGio) {
    dungThuNghiem(); pr.setProperty('BT_DUNG_CU', String(now.getTime()));
    pr.setProperty('BT_KIEM_TRUOC', fmt_(now) + ' CHỜ: đã dừng hẹn giờ cũ – kiểm trước ở lượt sau (≥ ' + BT_CHO_SAU_DUNG_PHUT + ' phút)');
    ghiNhatKy_('buoi-thu', 0, 'Dừng hẹn giờ cũ trước buổi thử – chưa kiểm trước', ''); return 'cho';
  }
  var dungCu = Number(pr.getProperty('BT_DUNG_CU') || 0);
  if (dungCu && now.getTime() - dungCu < BT_CHO_SAU_DUNG_PHUT * 60000) return 'cho';
  var kq = kiemTruocBuoiThu_();
  pr.setProperty('BT_KIEM_TRUOC', fmt_(now) + ' ' + kq.ketQua + ': ' + kq.chiTiet.join('; ').slice(0, 400));
  if (kq.ketQua !== 'ĐẠT') { ghiNhatKy_('buoi-thu', 0, '', 'KIỂM TRƯỚC KHÔNG ĐẠT – không bật: ' + kq.chiTiet.join('; ')); return 'khong'; }
  // (đk 3) KIỂM LẠI trong khóa ngay trước khi tạo hẹn giờ: không còn dòng chờ/gửi dở nào tạo trước giờ bắt đầu.
  var lai = khoa_(function () {
    var con = demHangDoi_(function (r) { return r.trangThai === 'DANG_GUI' || new Date(r.taoLuc).getTime() < gioVN_(BUOI_THU.batDau); });
    if (con) return con;
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'kiemTraPush' || t.getHandlerFunction() === 'kiemTraQuaGio') ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('kiemTraPush').timeBased().everyMinutes(PHUT_KIEM_TRA).create();
    pr.setProperty('TAT_LUC', String(gioVN_(BUOI_THU.ketThuc)));      // tự tắt ĐÚNG giờ kết thúc (không phải 72 giờ)
    pr.setProperty('BT_DA_BAT', khoaBuoiThu_());
    return 0;
  });
  if (lai) { pr.setProperty('BT_KIEM_TRUOC', fmt_(now) + ' KHÔNG ĐẠT (kiểm lại): còn ' + lai + ' dòng chờ/gửi dở'); ghiNhatKy_('buoi-thu', 0, '', 'KIỂM LẠI KHÔNG ĐẠT – không bật: còn ' + lai + ' dòng'); return 'khong'; }
  ghiNhatKy_('buoi-thu', 0, 'Đã bật hẹn giờ ' + BUOI_THU.batDau + ' → ' + BUOI_THU.ketThuc + ', chỉ ' + BUOI_THU.dich.join(',') + ', tối đa ' + BUOI_THU.toiDa, '');
  return 'bat';
}
/** Khóa an toàn (phản biện ChatGPT 20/12): không pilot; đích còn hoạt động; vô hiệu hạn giả + hàng đợi cũ (ghi lại, KHÔNG xóa lịch sử). */
function kiemTruocBuoiThu_() {
  var pr = PropertiesService.getScriptProperties(), ct = [];
  if (pr.getProperty('PILOT_DUYET') !== null) return { ketQua: 'KHÔNG ĐẠT', chiTiet: ['đang có PILOT_DUYET'] };
  var dk = rows_('dk'), hd = dk.filter(function (d) { return d.trangThai === 'HOAT_DONG' && BUOI_THU.dich.indexOf(d.id) >= 0; });
  if (hd.length !== BUOI_THU.dich.length) return { ketQua: 'KHÔNG ĐẠT', chiTiet: ['máy đích không ở trạng thái HOẠT ĐỘNG'] };
  return khoa_(function () {
    // (đk 2) còn dòng DANG_GUI = có thể đang gửi mạng ngoài khóa -> TỪ CHỐI, không đổi gì (kể cả hạn giả).
    var dangGui = demHangDoi_(function (r) { return r.trangThai === 'DANG_GUI'; });
    if (dangGui) return { ketQua: 'KHÔNG ĐẠT', chiTiet: ['còn ' + dangGui + ' dòng DANG_GUI (gửi dở) – không hủy, chờ lượt sau'] };
    var truoc = demHangDoi_(function () { return true; });
    var s = sh_('con'), v = s.getDataRange().getValues(), boHan = [];
    for (var i = 1; i < v.length; i++) {
      if (!String(v[i][4] || '') && (v[i][2] || v[i][3])) { boHan.push(v[i][0] + '(' + hm2_(v[i][2]) + '/' + hm2_(v[i][3]) + ')'); s.getRange(i + 1, 3, 1, 2).setValues([['', '']]); }
    }
    ct.push('bỏ hạn giả: ' + (boHan.join(',') || 'không có'));
    var p = sh_('pu'), last = p.getLastRow(), from = Math.max(2, last - DOC_TOI_DA + 1), huy = 0;
    if (last >= 2) {
      var pv = p.getRange(from, 1, last - from + 1, T.pu[1].length).getValues();
      for (var j = 0; j < pv.length; j++) {
        var tt = String(pv[j][P.trangThai]);
        if (tt === 'CHO_GUI' || tt === 'THU_LAI') { datPush_(p, from + j, { lyDo: 'Hủy trước buổi thử ' + BUOI_THU.batDau, capNhat: NOW_(), trangThai: 'HUY_TRUOC_THU' }); huy++; }
      }
    }
    var sau = demHangDoi_(function () { return true; });
    ct.push('hủy hàng đợi cũ: ' + huy + ' (chờ/gửi dở trước ' + truoc + ' → sau ' + sau + ')');
    if (sau) return { ketQua: 'KHÔNG ĐẠT', chiTiet: ct.concat(['sau khi hủy vẫn còn ' + sau + ' dòng']) };
    ct.push('máy hoạt động: ' + dk.filter(function (d) { return d.trangThai === 'HOAT_DONG'; }).length + ', đích: ' + BUOI_THU.dich.join(','));
    return { ketQua: 'ĐẠT', chiTiet: ct };
  });
}

/* ============================ v5: NHIỀU GIA ĐÌNH ============================ */
/** Mã -> vai trò. KHOA_THU = quản trị (chủ dự án) + nhóm thử cũ (maGD rỗng). Mã nhà: P… (phụ huynh), H… (học sinh/con) – chữ P/H không phải số hex nên không trùng dạng KHOA_THU. */
function xacThucMa_(k) {
  k = String(k || ''); if (!k) return null;
  if (k === PropertiesService.getScriptProperties().getProperty('KHOA_THU')) return { vai: 'quanTri', gd: '' };
  if (!/^[PH](?:[0-9A-F]{11}|[0-9A-F]{21})$/.test(k)) return null;   // v5.2: mã mới 21 ký tự hex; mã 11 ký tự cũ vẫn nhận (đổi link để nâng)
  if (NOW_().getTime() > gioVN_(DUNG_THU.den)) return null;          // v5.1: mã nhà hết hiệu lực khi hết hạn dùng thử
  var g = rows_('gd').filter(function (x) { return x.trangThai === 'HOAT_DONG' && (String(x.maBoMe) === k || String(x.maCon) === k); })[0];
  if (!g || !g.maGD) return null;
  return { vai: String(g.maBoMe) === k ? 'bome' : 'con', gd: String(g.maGD), ten: String(g.ten || ''), maCon: String(g.maCon) };
}
/** v5.2: đếm lần sai mã theo khung 10 phút (bộ nhớ đệm, không cần khóa, không lưu mã đã thử). Đủ ngưỡng -> ghi cảnh báo 1 lần/khung. */
function demSaiMa_() {
  try {
    var c = CacheService.getScriptCache(), khung = Math.floor(NOW_().getTime() / 600000), k = 'SAI_MA_' + khung;
    var n = Number(c.get(k) || 0) + 1; c.put(k, String(n), 1200);
    if (n === SAI_MA_CANH_BAO) {
      ghiNhatKy_('canh-bao', 0, 'Có ' + n + ' lần nhập sai mã trong 10 phút – có thể có người dò mã. Xem xét đổi link các nhà.', '');
      PropertiesService.getScriptProperties().setProperty('SAI_MA_CANH_BAO_LUC', String(NOW_().getTime()));
    }
    return n;
  } catch (e) { return 0; }
}
function conCuaGD_(gd) { return rows_('con').filter(function (c) { return c.maGD === (gd || '') && c.trangThai !== 'DA_XOA'; }); }
function mayCuaGD_(id, gd) { return rows_('dk').some(function (d) { return d.id === String(id || '') && d.maGD === gd && d.trangThai === 'HOAT_DONG'; }); }
function luotNghi_(ma) { return PropertiesService.getScriptProperties().getProperty('NGHI_' + ma) || ''; }
function sachTen_(x, n) { return String(x || '').replace(/[<>&"'`\\\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n); }
function gioHopLe_(x) { x = String(x || '').trim(); return x === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : null; }
function ngayHocHopLe_(x) { if (x === undefined || x === null || x === '') return '12345'; x = String(x); if (!/^[1-7]{1,7}$/.test(x)) return null; return '1234567'.split('').filter(function (c) { return x.indexOf(c) >= 0; }).join(''); }

function taoGiaDinh_(q) {
  var ten = sachTen_(q.ten, 40);
  if (!ten) return { ok: false, loi: 'Cần tên gia đình' };
  return khoa_(function () {
    var ds = rows_('gd');
    if (ds.length >= GD_TOI_DA) return { ok: false, loi: 'Tối đa ' + GD_TOI_DA + ' gia đình trong bản dùng thử' };
    var g = { maGD: 'GD' + taoMa_(6), ten: ten, maBoMe: 'P' + taoMa_(DO_DAI_MA_NHA), maCon: 'H' + taoMa_(DO_DAI_MA_NHA) };
    sh_('gd').appendRow([g.maGD, g.ten, g.maBoMe, g.maCon, 'HOAT_DONG', NOW_()]);
    ghiNhatKy_('gia-dinh', 0, 'Tạo gia đình ' + g.maGD, '');
    return { ok: true, giaDinh: g };
  });
}
function dsGiaDinh_() {
  var con = rows_('con'), dk = rows_('dk');
  return { ok: true, dungThuDen: DUNG_THU.den, giaDinh: rows_('gd').map(function (g) {
    return { maGD: g.maGD, ten: g.ten, maBoMe: String(g.maBoMe), maCon: String(g.maCon), trangThai: g.trangThai,
             soCon: con.filter(function (c) { return c.maGD === g.maGD && c.trangThai !== 'DA_XOA'; }).length,
             soMay: dk.filter(function (d) { return d.maGD === g.maGD && d.trangThai === 'HOAT_DONG'; }).length };
  }), xoaDo: xoaDoMoCoi_() };
}
/** v5.3: các nhà có dấu XOA_GD_ nhưng dòng gia đình đã mất (lỗi sau bước cuối) -> trang quản trị hiện nút "Hoàn tất xóa". */
function xoaDoMoCoi_() {
  var con = {}; rows_('gd').forEach(function (g) { con[g.maGD] = 1; });
  return Object.keys(PropertiesService.getScriptProperties().getProperties())
    .filter(function (k) { return k.indexOf('XOA_GD_') === 0 && !con[k.slice(7)]; }).map(function (k) { return k.slice(7); });
}
/** v5.1 TẠM DỪNG / MỞ LẠI một gia đình (cùng khóa với CHỐT PHÁT của bộ gửi).
 *  Tạm dừng: (1) đổi trạng thái; (2) ghi mốc GD_DUNG_<maGD> – mọi sự kiện TRƯỚC mốc này KHÔNG BAO GIỜ được gửi nữa, kể cả sau khi mở lại;
 *  (3) hủy ngay các dòng chờ gửi / chờ thử lại / đã nhận nhưng chưa chốt phát; (4) đếm dòng ĐÃ chốt phát (đang bay) – không thu hồi được, báo rõ. */
function dungGiaDinh_(q) {
  return khoa_(function () {
    var s = sh_('gd'), v = s.getDataRange().getValues(), ma = String(q.maGD || ''), bat = q.bat === true;
    for (var i = 1; i < v.length; i++) if (ma && String(v[i][0]) === ma) {
      s.getRange(i + 1, 5).setValue(bat ? 'HOAT_DONG' : 'TAM_DUNG');
      if (bat) { ghiNhatKy_('gia-dinh', 0, 'Mở lại ' + ma, ''); return { ok: true, trangThai: 'HOAT_DONG' }; }
      var now = NOW_();
      PropertiesService.getScriptProperties().setProperty('GD_DUNG_' + ma, String(now.getTime()));
      var bay = docDangBay_(now.getTime()), bayTheoMa = {}, dangBay = 0;
      bay.forEach(function (b) { b.ds.forEach(function (x) { if (bayCuaGD_(x, ma)) bayTheoMa[x.p] = 1; }); });
      dangBay = Object.keys(bayTheoMa).length;   // v5.3: đếm theo thông báo (một thông báo kết quả không rõ rồi gửi lại có thể nằm ở 2 mục sổ)
      var gdSK = {}; docCuoi_('sk').forEach(function (e) { gdSK[e.maSuKien] = e.maGD; });
      var p = sh_('pu'), last = p.getLastRow(), huy = 0;
      if (last >= 2) {
        var from = Math.max(2, last - DOC_TOI_DA + 1), pv = p.getRange(from, 1, last - from + 1, T.pu[1].length).getValues();
        pv.forEach(function (r, j) {
          var o = hangPu_(r);
          if ((gdSK[o.maSuKien] || '') !== ma || (bayTheoMa[o.maPush] && o.trangThai === 'DANG_GUI')) return;   // v5.3: dòng THU_LAI có kết quả không rõ vẫn bị hủy (không gửi lại), nhưng vẫn đếm là đang bay
          if (o.trangThai === 'CHO_GUI' || o.trangThai === 'THU_LAI' || o.trangThai === 'DANG_GUI') {
            datPush_(p, from + j, { trangThai: 'THAT_BAI', lyDo: 'Hủy: gia đình tạm dừng', capNhat: now }); huy++;
          }
        });
      }
      SpreadsheetApp.flush();
      ghiNhatKy_('gia-dinh', 0, 'Tạm dừng ' + ma + ': hủy ' + huy + ' thông báo chờ gửi, ' + dangBay + ' đang bay', '');
      return { ok: true, trangThai: 'TAM_DUNG', huy: huy, dangBay: dangBay,
               ghiChu: dangBay ? dangBay + ' thông báo đã phát ra mạng trước lúc tạm dừng – không thu hồi được' : '' };
    }
    return { ok: false, loi: 'Không thấy gia đình' };
  });
}
/** v5.1 ĐỔI MÃ một gia đình (quản trị). loai: 'bome' | 'con' | 'ca2'. Mã cũ hết hiệu lực NGAY.
 *  huyMay = true: hủy luôn các máy bố mẹ đã đăng ký bằng mã cũ (dùng khi link bố mẹ bị lộ) – bố mẹ mở link mới và bật thông báo lại. */
function doiMaGiaDinh_(q) {
  var loai = String(q.loai || '');
  if (['bome', 'con', 'ca2'].indexOf(loai) < 0) return { ok: false, loi: 'loai phải là bome | con | ca2' };
  return khoa_(function () {
    var s = sh_('gd'), v = s.getDataRange().getValues(), ma = String(q.maGD || '');
    for (var i = 1; i < v.length; i++) if (ma && String(v[i][0]) === ma) {
      var kq = { ok: true, maGD: ma, maBoMe: String(v[i][2]), maCon: String(v[i][3]), soMayHuy: 0 };
      if (loai !== 'con') { kq.maBoMe = 'P' + taoMa_(DO_DAI_MA_NHA); s.getRange(i + 1, 3).setValue(kq.maBoMe); }
      if (loai !== 'bome') { kq.maCon = 'H' + taoMa_(DO_DAI_MA_NHA); s.getRange(i + 1, 4).setValue(kq.maCon); }
      if (q.huyMay === true) {
        var d = sh_('dk'), dv = d.getDataRange().getValues();
        for (var j = 1; j < dv.length; j++) if (String(dv[j][D.maGD] || '') === ma && String(dv[j][D.trangThai]) === 'HOAT_DONG') {
          d.getRange(j + 1, D.trangThai + 1).setValue('DA_HUY'); d.getRange(j + 1, D.capNhat + 1).setValue(NOW_()); kq.soMayHuy++;
        }
      }
      SpreadsheetApp.flush();
      ghiNhatKy_('gia-dinh', 0, 'Đổi mã ' + loai + ' ' + ma + (q.huyMay === true ? ', hủy ' + kq.soMayHuy + ' máy' : ''), '');
      return kq;
    }
    return { ok: false, loi: 'Không thấy gia đình' };
  });
}
/** v5.1 XÓA HẲN một gia đình (chủ dự án duyệt 22/12/2026: được hủy dữ liệu các nhà cũ, các nhà sẽ nhập lại).
 *  Chỉ quản trị; nhà phải ĐANG TẠM DỪNG; không còn thông báo đang bay / đang gửi; phải gõ đúng tên nhà (xacNhan).
 *  Xóa: P_GiaDinh, P_Con, P_SuKien, P_DangKy (theo maGD), P_Push (theo sự kiện của nhà), P_NhatKySW (theo máy của nhà),
 *  thuộc tính NGHI_<mã con>, GD_DUNG_<maGD>. Nhật ký chỉ ghi mã nhà, không ghi tên. KHÔNG hoàn tác được.
 *  v5.2 (phản biện ChatGPT 3d2203a) – TIẾP TỤC ĐƯỢC SAU LỖI:
 *  (1) Kiểm trước: đủ trang, đúng tiêu đề các cột dùng để lọc; đếm số dòng sẽ xóa (đọc CẢ BẢNG, không giới hạn 400 dòng). Sai -> không xóa gì.
 *  (2) Xóa dữ liệu PHỤ trước, theo thứ tự để lần chạy lại vẫn tìm được phần còn sót: sổ SW (theo máy) -> thông báo (theo sự kiện)
 *      -> máy -> thuộc tính nghỉ (theo con) -> sự kiện -> con. Dòng P_GiaDinh xóa CUỐI CÙNG.
 *  (3) Lỗi giữa chừng: nhà vẫn còn, vẫn TẠM DỪNG (không gửi gì); tiến độ ghi ở thuộc tính XOA_GD_<maGD> + nhật ký; bấm Xóa lại để làm tiếp. */
var COT_LOC_XOA = { gd: ['maGD'], con: ['ma', 'maGD'], sk: ['maSuKien', 'maGD'], dk: ['id', 'maGD'], pu: ['maSuKien'], sw: ['dangKyId'] };
function kiemTrangXoa_() {
  var ss = SpreadsheetApp.getActive(), loi = '';
  Object.keys(COT_LOC_XOA).forEach(function (k) {
    if (loi) return;
    var s = ss.getSheetByName(T[k][0]);
    if (!s) { if (k === 'gd') loi = 'Thiếu trang ' + T[k][0]; return; }     // trang phụ chưa từng tạo = không có dữ liệu để xóa
    var h = s.getRange(1, 1, 1, T[k][1].length).getValues()[0];
    COT_LOC_XOA[k].forEach(function (c) { var j = T[k][1].indexOf(c); if (!loi && String(h[j]) !== c) loi = 'Trang ' + T[k][0] + ' sai tiêu đề cột ' + c; });
  });
  return loi;
}
function xoaGiaDinh_(q) {
  return khoa_(function () {
    var ma = String(q.maGD || ''), g = rows_('gd').filter(function (x) { return x.maGD === ma; })[0];
    var hoanTat = !!(ma && !g && PropertiesService.getScriptProperties().getProperty('XOA_GD_' + ma));
    // v5.3 (phản biện ChatGPT 7944686 mục 2): dòng gia đình ĐÃ xóa nhưng còn dấu XOA_GD_ (lỗi sau bước cuối) -> HOÀN TẤT idempotent:
    // quyền xóa đã được xác nhận (tạm dừng + gõ đúng tên) ở lần bấm trước; chạy lại cùng các bước (kiểm sạch dữ liệu phụ), rồi dọn dấu.
    if (!ma || (!g && !hoanTat)) return { ok: false, loi: 'Không thấy gia đình' };
    if (g && String(g.trangThai) !== 'TAM_DUNG') return { ok: false, loi: 'Phải tạm dừng nhà này trước khi xóa' };
    if (g && String(q.xacNhan || '').trim() !== String(g.ten).trim()) return { ok: false, loi: 'Tên nhà gõ lại không khớp – chưa xóa gì' };
    var kiem = kiemTrangXoa_(); if (kiem) return { ok: false, loi: kiem + ' – chưa xóa gì' };
    var now = NOW_().getTime(), co = function (k) { return !!SpreadsheetApp.getActive().getSheetByName(T[k][0]); };
    var doc = function (k) { return co(k) ? rows_(k) : []; };                       // đọc CẢ BẢNG
    if (docDangBay_(now).some(function (b) { return b.ds.some(function (x) { return bayCuaGD_(x, ma); }); })) return { ok: false, loi: 'Còn thông báo đang gửi – thử lại sau 7 phút' };
    var skCua = {}; doc('sk').forEach(function (e) { if (e.maGD === ma) skCua[e.maSuKien] = 1; });
    var puAll = doc('pu');
    if (puAll.some(function (r) { return skCua[r.maSuKien] && r.trangThai === 'DANG_GUI'; })) return { ok: false, loi: 'Còn thông báo đang gửi – thử lại sau 7 phút' };
    var mayCua = {}; doc('dk').forEach(function (d) { if (d.maGD === ma) mayCua[d.id] = 1; });
    var conCua = doc('con').filter(function (c) { return c.maGD === ma; }).map(function (c) { return c.ma; });
    var loc = {
      sw: function (o) { return !!mayCua[String(o.dangKyId)]; },
      pu: function (o) { return !!skCua[o.maSuKien]; },
      dk: function (o) { return o.maGD === ma; },
      sk: function (o) { return o.maGD === ma; },
      con: function (o) { return o.maGD === ma; },
      gd: function (o) { return o.maGD === ma; }
    };
    var duKien = {}; Object.keys(loc).forEach(function (k) { duKien[k] = doc(k).filter(loc[k]).length; });
    var pr = PropertiesService.getScriptProperties(), khoaTD = 'XOA_GD_' + ma, cu = pr.getProperty(khoaTD), dem = {}, buoc = '';
    var ghiTD = function (loi) { pr.setProperty(khoaTD, JSON.stringify({ batDau: cu ? (JSON.parse(cu).batDau || now) : now, luc: NOW_().getTime(), xong: dem, dangO: buoc, loi: loi || '' })); };
    ghiTD('');
    try {
      ['sw', 'pu', 'dk', 'nghi', 'sk', 'con', 'gd'].forEach(function (k) {
        buoc = k;
        if (k === 'nghi') { conCua.forEach(function (c) { pr.deleteProperty('NGHI_' + c); }); dem.nghi = conCua.length; }
        else {
          if (k === 'pu') pr.deleteProperty('PU_CON_TRO');      // v5.3: số dòng P_Push đổi -> con trỏ hàng đợi về đầu bảng (không thể bỏ sót)
          dem[k] = co(k) ? xoaDong_(k, loc[k]) : 0;
          if (k === 'pu') pr.deleteProperty('PU_CON_TRO');
        }
        SpreadsheetApp.flush(); if (k !== 'gd') ghiTD('');
      });
    } catch (err) {
      var m = String(err && err.message || err);
      try { SpreadsheetApp.flush(); ghiTD(m); } catch (e2) {}
      ghiNhatKy_('gia-dinh', 0, 'XÓA DỞ ' + ma + ' ở bước ' + buoc + ': ' + JSON.stringify(dem), m);
      return { ok: false, xoaDo: true, buoc: buoc, daXoa: dem, duKien: duKien,
               loi: 'Xóa dở ở bước ' + buoc + ' (' + m.slice(0, 80) + '). ' + (buoc === 'gd' ? 'Dữ liệu phụ đã xóa. Bấm "Hoàn tất xóa" (hoặc "Xóa hẳn") lại để làm nốt.' : 'Nhà vẫn TẠM DỪNG, không gửi gì. Bấm "Xóa hẳn" lại để làm tiếp.') };
    }
    pr.deleteProperty('GD_DUNG_' + ma); pr.deleteProperty(khoaTD);
    ghiNhatKy_('gia-dinh', 0, 'ĐÃ XÓA HẲN ' + ma + ': ' + JSON.stringify(dem) + (hoanTat ? ' (hoàn tất: dòng gia đình đã xóa từ lần trước)' : cu ? ' (tiếp tục lần xóa dở)' : ''), '');
    return { ok: true, daXoa: dem, duKien: duKien, tiepTuc: !!cu, hoanTat: hoanTat };
  });
}
/** Xóa các dòng thỏa điều kiện của 1 trang (v5.2): xóa TỪ DƯỚI LÊN theo từng đoạn liền nhau, KHÔNG ghi lại dữ liệu.
 *  Mỗi lần deleteRows là trọn vẹn: lỗi giữa chừng chỉ để lại dòng CHƯA xóa (không nhân đôi/mất dòng nhà khác) -> chạy lại an toàn. Gọi TRONG khóa. */
function xoaDong_(k, laDongXoa) {
  var s = sh_(k), last = s.getLastRow(), n = T[k][1].length;
  if (last < 2) return 0;
  var v = s.getRange(2, 1, last - 1, n).getValues(), bo = 0;
  for (var i = v.length - 1; i >= 0;) {
    if (!laDongXoa(obj_(k, v[i]))) { i--; continue; }
    var j = i; while (j > 0 && laDongXoa(obj_(k, v[j - 1]))) j--;
    s.deleteRows(2 + j, i - j + 1); bo += i - j + 1; i = j - 1;
  }
  return bo;
}
/** maGD -> trạng thái. */
function trangThaiGD_() { var m = {}; rows_('gd').forEach(function (g) { m[g.maGD] = String(g.trangThai); }); return m; }
/** v5.1 FAIL-CLOSED: trả lý do CHẶN (chuỗi) hoặc '' nếu được gửi. maGD rỗng = nhóm thử cũ của chủ dự án (không thuộc nhà nào, có luật buổi thử riêng).
 *  Nhà không có trong P_GiaDinh / trạng thái khác HOAT_DONG -> chặn. Sự kiện xảy ra TRƯỚC lần tạm dừng gần nhất -> chặn (mở lại không phát lại hàng cũ). */
function chanGD_(gdTT, maGD, lucSK) {
  maGD = String(maGD || ''); if (!maGD) return '';
  if (!gdTT[maGD]) return 'Không rõ gia đình – không gửi';
  if (gdTT[maGD] !== 'HOAT_DONG') return 'Gia đình tạm dừng – không gửi';
  if (lucSK !== null) {
    var dung = Number(PropertiesService.getScriptProperties().getProperty('GD_DUNG_' + maGD) || 0), t = lucSK ? new Date(lucSK).getTime() : NaN;
    if (dung && !(t > dung)) return 'Sự kiện trước lúc tạm dừng gia đình – không gửi lại';
  }
  return '';
}
/** SỔ ĐANG BAY (v5.2): các thông báo ĐÃ chốt phát (sắp/đang gửi ra mạng). Gọi TRONG khóa.
 *  Mỗi lượt gửi 1 thuộc tính BAY_<mã lượt> (≤ GUI_TOI_DA_MOI_LUOT mục, < SO_BAY_TOI_DA_BYTE byte).
 *  v5.4: mục quá hạn riêng `het` (sổ gốc: 13 phút sau chốt phát; sổ thu gọn: 7 phút sau lúc biết lỗi) -> bỏ và xóa thuộc tính.
 *  Mục cũ không có `het` (trước v5.4) -> hạn = luc + HAN_DANG_BAY_GIAY như trước.
 *  Đọc hỏng (JSON lỗi) -> ghi lại thành mục "mọi nhà" tính từ lúc phát hiện: coi là ĐANG BAY thêm 7 phút rồi tự hết (fail-closed, không kẹt mãi). */
function docDangBay_(nowMs) {
  var pr = PropertiesService.getScriptProperties(), tat = pr.getProperties(), a = [];
  Object.keys(tat).forEach(function (k) {
    if (k.indexOf('BAY_') !== 0) return;
    var b = null; try { b = JSON.parse(tat[k]); } catch (e) { b = null; }
    if (!b || !b.ds || !(Number(b.luc) > 0)) {
      b = { ma: k.slice(4), luc: nowMs, het: nowMs + HAN_DANG_BAY_GIAY * 1000, ds: [{ p: '?', gd: '*' }] };
      pr.setProperty(k, JSON.stringify(b)); ghiNhatKy_('gui', 0, 'Sổ đang bay hỏng: ' + k + ' – coi như đang bay 7 phút', '');
    }
    var het = Number(b.het) > 0 ? Number(b.het) : Number(b.luc) + HAN_DANG_BAY_GIAY * 1000;
    if (nowMs > het) { pr.deleteProperty(k); return; }
    a.push(b);
  });
  return a;
}
/** Nhà maGD có trong mục sổ x? ('*' = mục hỏng, tính cho mọi nhà). */
function bayCuaGD_(x, ma) { return x.gd === ma || x.gd === '*'; }
function soByte_(s) { return encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, 'x').length; }
function ghiDangBay_(ma, ds, nowMs, hetMs) {
  var v = JSON.stringify({ ma: ma, luc: nowMs, het: Number(hetMs) > 0 ? hetMs : nowMs + HAN_DANG_BAY_GIAY * 1000, ds: ds });
  if (soByte_(v) > SO_BAY_TOI_DA_BYTE) throw new Error('Sổ đang bay ' + soByte_(v) + ' byte > ' + SO_BAY_TOI_DA_BYTE);
  PropertiesService.getScriptProperties().setProperty('BAY_' + ma, v);
}
function xoaDangBay_(ma) { PropertiesService.getScriptProperties().deleteProperty('BAY_' + ma); }
function themCon_(q) {
  var ten = sachTen_(q.ten, 30), hd = gioHopLe_(q.hanDen), hv = gioHopLe_(q.hanVe), nh = ngayHocHopLe_(q.ngayHoc);
  if (!ten) return { ok: false, loi: 'Cần tên gọi của con' };
  if (hd === null || hv === null) return { ok: false, loi: 'Giờ phải dạng 07:30' };
  if (nh === null) return { ok: false, loi: 'Ngày đi học không hợp lệ' };
  return khoa_(function () {
    if (conCuaGD_(q._gd).length >= CON_TOI_DA) return { ok: false, loi: 'Tối đa ' + CON_TOI_DA + ' con mỗi nhà' };
    damBaoTieuDe_('con');
    var ma = 'K' + taoMa_(6);
    sh_('con').appendRow([ma, ten, "'" + hd, "'" + hv, q._gd, "'" + nh, 'HOAT_DONG']);
    return { ok: true, ma: ma };
  });
}
function timConGD_(s, ma, gd) {
  var v = s.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === String(ma || '') && gd && String(v[i][4] || '') === gd && String(v[i][6] || '') !== 'DA_XOA') return i + 1;
  return 0;
}
function suaCon_(q) {
  var ten = sachTen_(q.ten, 30), hd = gioHopLe_(q.hanDen), hv = gioHopLe_(q.hanVe), nh = ngayHocHopLe_(q.ngayHoc);
  if (!ten) return { ok: false, loi: 'Cần tên gọi của con' };
  if (hd === null || hv === null) return { ok: false, loi: 'Giờ phải dạng 07:30' };
  if (nh === null) return { ok: false, loi: 'Ngày đi học không hợp lệ' };
  return khoa_(function () {
    var s = sh_('con'), r = timConGD_(s, q.ma, q._gd);
    if (!r) return { ok: false, loi: 'Không thấy con' };
    s.getRange(r, 2, 1, 3).setValues([[ten, "'" + hd, "'" + hv]]); s.getRange(r, 6).setValue("'" + nh);
    return { ok: true };
  });
}
function xoaCon_(q) {
  return khoa_(function () {
    var s = sh_('con'), r = timConGD_(s, q.ma, q._gd);
    if (!r) return { ok: false, loi: 'Không thấy con' };
    s.getRange(r, 2, 1, 3).setValues([['(đã xóa)', '', '']]); s.getRange(r, 7).setValue('DA_XOA');
    return { ok: true };
  });
}
function nghiHomNay_(q) {
  if (!conCuaGD_(q._gd).some(function (c) { return c.ma === String(q.ma || ''); })) return { ok: false, loi: 'Không thấy con' };
  PropertiesService.getScriptProperties().setProperty('NGHI_' + String(q.ma), q.nghi === false ? '' : day_(NOW_()));
  return { ok: true, nghi: q.nghi !== false };
}
/** Gọi mỗi 10 phút (qua tuDongBuoiThu): có gia đình đang dùng + chưa tới hạn dùng thử -> bảo đảm bộ hẹn giờ quá giờ chạy, tự tắt đúng DUNG_THU.den. */
function damBaoHenGio_() {
  var den = gioVN_(DUNG_THU.den), now = NOW_().getTime();
  if (!den || now >= den) return '';
  if (buoiThuHopLe_() && now < gioVN_(BUOI_THU.ketThuc) + 3600000) return '';          // không chen vào buổi thử
  if (!rows_('gd').some(function (g) { return g.trangThai === 'HOAT_DONG'; })) return '';
  var pr = PropertiesService.getScriptProperties();
  if (Number(pr.getProperty('TAT_LUC') || 0) !== den) pr.setProperty('TAT_LUC', String(den));
  if (ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'kiemTraPush'; })) return '';
  ScriptApp.newTrigger('kiemTraPush').timeBased().everyMinutes(PHUT_KIEM_TRA).create();
  ghiNhatKy_('dung-thu', 0, 'Bật hẹn giờ quá giờ cho các gia đình, tự tắt ' + DUNG_THU.den, '');
  return 'bat';
}

/* ============================ PILOT ĐO ĐỘ TIN CẬY ============================ */
function pilotDuocDuyet_() {
  if (!PILOT.batDau || !PILOT.ketThuc || !PILOT.dichDangKy || !PILOT.dichDangKy.length) return false;
  var tat = Number(PropertiesService.getScriptProperties().getProperty('TAT_LUC') || 0);
  if (!(gioVN_(PILOT.ketThuc) > gioVN_(PILOT.batDau)) || (tat && gioVN_(PILOT.ketThuc) > tat)) return false;   // cửa sổ sai hoặc vượt mốc tự tắt -> KHÔNG duyệt
  var can = 'DUYET|' + PILOT.batDau + '|' + PILOT.ketThuc + '|' + PILOT.dichDangKy.slice().sort().join(',');
  return (PropertiesService.getScriptProperties().getProperty('PILOT_DUYET') || '') === can;
}
function pilotDangChay_(now) {
  if (!pilotDuocDuyet_()) return false;
  var t = now.getTime(); return t >= gioVN_(PILOT.batDau) && t <= gioVN_(PILOT.ketThuc);
}
function gioVN_(s) { var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5]) : NaN; }
/** Mỗi PILOT.moiPhut phút (trong khung giờ) tạo 1 lượt gửi tới mọi máy đang hoạt động. Nội dung luôn chung chung. */
function taoLuotPilot_() {
  var now = NOW_();
  if (!pilotDangChay_(now)) return 0;
  var gio = Number(Utilities.formatDate(now, TZ, 'HH'));
  if (gio < PILOT.tuGio || gio >= PILOT.denGio) return 0;
  var phutTrongNgay = gio * 60 + Number(Utilities.formatDate(now, TZ, 'mm'));
  var o = Math.floor(phutTrongNgay / PILOT.moiPhut) * PILOT.moiPhut;
  var maSK = 'PL-' + Utilities.formatDate(now, TZ, 'yyyyMMdd') + '-' + ('0' + Math.floor(o / 60)).slice(-2) + ('0' + (o % 60)).slice(-2);
  return khoa_(function () {
    if (docCuoi_('sk').some(function (e) { return e.maSuKien === maSK; })) return 0;
    var ev = { maSuKien: maSK, loai: 'pilot', tieuDe: 'Pilot ' + maSK, noiDung: 'Lượt kiểm tra định kỳ ' + hm_(now) };
    sh_('sk').appendRow([maSK, "'" + day_(now), '-', 'pilot', now, '', '', ev.tieuDe, ev.noiDung]);
    xepHangPush_(ev, PILOT.dichDangKy.slice());      // CHỈ máy trong danh sách đích đã duyệt
    return 1;
  });
}

/** Thêm tiêu đề cột mới vào trang cũ (trang tạo trước khi có cột). */
function damBaoTieuDe_(k) {
  var s = sh_(k), h = T[k][1], cu = s.getRange(1, 1, 1, h.length).getValues()[0];
  h.forEach(function (c, j) { if (String(cu[j]) !== c) s.getRange(1, j + 1).setValue(c); });
}

/* ============================ KẾT QUẢ ============================ */
/** Tổng hợp cho báo cáo: theo từng máy, 3 mức xác nhận và độ trễ. Ghi vào Nhật ký thực thi. */
function xemKetQua() {
  var may = rows_('dk'), pu = docCuoi_('pu'), sk = {}, out = [];
  docCuoi_('sk').forEach(function (e) { sk[e.maSuKien] = e; });
  may.forEach(function (d) {
    var ds = pu.filter(function (p) { return p.dangKyId === d.id; }), dem = {};
    ds.forEach(function (p) { dem[p.trangThai] = (dem[p.trangThai] || 0) + 1; });
    var tre = ds.filter(function (p) { return p.swNhanLuc && sk[p.maSuKien]; }).map(function (p) { return (new Date(p.swNhanLuc) - new Date(sk[p.maSuKien].luc)) / 1000; }).sort(function (a, b) { return a - b; });
    out.push(d.id + ' ' + d.tenMay + ' [' + d.nenTang + '] ' + d.trangThai + ' | tổng ' + ds.length + ' ' + JSON.stringify(dem) +
      ' | máy chủ đẩy chấp nhận ' + ds.filter(function (p) { return p.chapNhanLuc; }).length +
      ' | SW nhận+hiển thị ' + ds.filter(function (p) { return p.swNhanLuc; }).length +
      ' | người xác nhận thấy ' + ds.filter(function (p) { return p.nguoiThayLuc; }).length +
      ' | bấm ' + ds.filter(function (p) { return p.bamLuc; }).length +
      ' | chặng: ' + JSON.stringify(ds.reduce(function (a, p) { var c = phanLoaiChang_(p); a[c] = (a[c] || 0) + 1; return a; }, {})) +
      ' | trễ sự kiện→điện thoại (giây) trung vị ' + (tre.length ? tre[Math.floor(tre.length / 2)] : '-') + ', lớn nhất ' + (tre.length ? tre[tre.length - 1] : '-'));
  });
  var nk = docCuoi_('nk', 400).filter(function (x) { return x.nguon === 'hen-gio'; }), ms = nk.map(function (x) { return Number(x.thoiGian_ms) || 0; }).sort(function (a, b) { return a - b; });
  out.push('Hẹn giờ: ' + nk.length + ' lần, ms trung vị ' + (ms[Math.floor(ms.length / 2)] || '-') + ', lớn nhất ' + (ms[ms.length - 1] || '-') + ', lỗi ' + nk.filter(function (x) { return x.loi; }).length);
  var qg = Object.keys(sk).filter(function (k) { return k.indexOf('QG-') === 0; }).map(function (k) { return k + ' phát hiện ' + fmt_(sk[k].luc) + ' (sau hạn ' + sk[k].muonPhut + ' phút)'; });
  out.push('Cảnh báo quá giờ: ' + (qg.length ? qg.join('; ') : 'chưa có'));
  out.forEach(function (l) { Logger.log(l); });
  return out;
}

/* ============================ KHÓA VAPID (giữ nguyên từ v3.1, tạo bằng WebCrypto) ============================ */
/** Menu trong Google Sheets (hộp thoại tạo khóa chỉ mở được từ Sheets, không mở được từ trình soạn mã). */
function onOpen() { SpreadsheetApp.getUi().createMenu('Thử nghiệm').addItem('Tạo khóa VAPID', 'moTaoKhoaVapid').addToUi(); }
function moTaoKhoaVapid() {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('KhoaVapid').setWidth(420).setHeight(300), 'Tạo khóa VAPID (thử nghiệm)');
}
function luuKhoaVapid(jwk, mau, chuKy, ghiDe) {
  return khoa_(function () {
    var pr = PropertiesService.getScriptProperties();
    if (pr.getProperty('VAPID_PRIVATE') && !ghiDe) return { ok: false, loi: 'Đã có khóa. Muốn thay phải chọn "ghi đè".' };
    var k = WP.importVapidJwk(jwk);
    var t = WP._t, dung = t.verify(t.utf8(String(mau)), t.b64uDec(chuKy), t.b64uDec(k.publicKey));
    if (!dung) return { ok: false, loi: 'Chữ ký mẫu của trình duyệt không xác minh được – không lưu.' };
    pr.setProperties({ VAPID_PRIVATE: k.privateKey, VAPID_PUBLIC: k.publicKey, VAPID_TAO_LUC: fmt_(NOW_()) });
    return { ok: true, publicKey: k.publicKey, vanTay: sha256Hex_(t.b64uDec(k.publicKey)).slice(0, 16) };
  });
}
function layKhoaCongKhaiVapid() { return PropertiesService.getScriptProperties().getProperty('VAPID_PUBLIC') || ''; }
function khoaVapid_() {
  var pr = PropertiesService.getScriptProperties(), pub = pr.getProperty('VAPID_PUBLIC'), pri = pr.getProperty('VAPID_PRIVATE');
  if (!pub || !pri) throw new Error('Chưa có khóa VAPID');
  return { publicKey: pub, privateKey: pri, subject: 'mailto:giadinhcuaminh.app@gmail.com' };
}

/* ============================ TIỆN ÍCH ============================ */
function sh_(k) { var ss = SpreadsheetApp.getActive(), d = T[k], s = ss.getSheetByName(d[0]); if (!s) { s = ss.insertSheet(d[0]); s.appendRow(d[1]); s.setFrozenRows(1); } return s; }
function obj_(k, r) {
  var o = {}; T[k][1].forEach(function (c, j) { o[c] = r[j]; });
  if (o.ngay !== undefined) o.ngay = day_(o.ngay);
  ['ma', 'maSuKien', 'maPush', 'dangKyId', 'trangThai', 'id', 'loai'].forEach(function (c) { if (o[c] !== undefined) o[c] = String(o[c]); });
  if (T[k][1].indexOf('maGD') >= 0) o.maGD = o.maGD === undefined || o.maGD === null ? '' : String(o.maGD);
  if (k === 'con') { o.hanDen = hm2_(o.hanDen); o.hanVe = hm2_(o.hanVe); }
  return o;
}
/** Đọc toàn bộ – CHỈ cho trang nhỏ (P_Con, P_DangKy: vài dòng). */
function rows_(k) { return sh_(k).getDataRange().getValues().slice(1).map(function (r) { return obj_(k, r); }); }
/** Đọc theo phạm vi: chỉ n dòng cuối (mặc định 400). Sự kiện/push mới luôn ở cuối trang. */
function docCuoi_(k, n) {
  var s = sh_(k), last = s.getLastRow(); n = n || DOC_TOI_DA;
  if (last < 2) return [];
  var from = Math.max(2, last - n + 1);
  return s.getRange(from, 1, last - from + 1, T[k][1].length).getValues().map(function (r) { return obj_(k, r); });
}
function hangPu_(r) { return obj_('pu', r); }
function datPush_(s, row, o) {     // cột phụ trước, trangThai SAU CÙNG
  Object.keys(o).forEach(function (c) { if (c !== 'trangThai') s.getRange(row, P[c] + 1).setValue(o[c]); });
  if (o.trangThai !== undefined) s.getRange(row, P.trangThai + 1).setValue(o.trangThai);
}
function capNhatPush_(maPush, fn) {
  return khoa_(function () {
    var s = sh_('pu'), last = s.getLastRow(), from = Math.max(2, last - DOC_TOI_DA + 1);
    if (last < 2) return { ok: false, loi: 'Không thấy' };
    var col = s.getRange(from, P.maPush + 1, last - from + 1, 1).getValues();
    for (var i = col.length - 1; i >= 0; i--) if (String(col[i][0]) === maPush) {
      var row = from + i; return fn(s, row, s.getRange(row, 1, 1, T.pu[1].length).getValues()[0]);
    }
    return { ok: false, loi: 'Không thấy thông báo ' + maPush };
  });
}
function danhDauMay_(id, tt) {
  var s = sh_('dk'), v = s.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][D.id]) === id) { s.getRange(i + 1, D.trangThai + 1).setValue(tt); s.getRange(i + 1, D.capNhat + 1).setValue(NOW_()); }
}
function maBienNhan_(maPush) {
  var bm = PropertiesService.getScriptProperties().getProperty('BI_MAT_BIEN_NHAN') || '';
  var h = Utilities.computeHmacSha256Signature(maPush, bm);
  return Utilities.base64EncodeWebSafe(h).replace(/=+$/, '').slice(0, 22);
}
function taoMa_(n) {    // mã ngẫu nhiên: lấy từ UUID ngẫu nhiên của Google (không dùng Math.random)
  var s = ''; while (s.length < n) s += Utilities.getUuid().replace(/-/g, '');
  return s.slice(0, n).toUpperCase();
}
function ghiNhatKy_(nguon, ms, ct, loi) { try { sh_('nk').appendRow([NOW_(), nguon, ms, String(ct || '').slice(0, 300), String(loi || '').slice(0, 300)]); } catch (e) {} }
function luot_(ma) { return PropertiesService.getScriptProperties().getProperty('LUOT_' + ma) || '0'; }
function khoa_(fn) { var l = LockService.getScriptLock(); if (!l.tryLock(25000)) throw new Error('Đang bận (khóa)'); try { return fn(); } finally { l.releaseLock(); } }
function day_(d) { if (!d) return ''; if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d; return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd'); }
function hm_(d) { return Utilities.formatDate(new Date(d), TZ, 'HH:mm'); }
function fmt_(d) { return Utilities.formatDate(new Date(d), TZ, 'dd/MM HH:mm:ss'); }
function fmtOr_(d) { return d ? fmt_(d) : ''; }
function hm2_(v) { if (v instanceof Date) return Utilities.formatDate(v, TZ, 'HH:mm'); var m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : ''; }
function hanLuc_(ngay, hm) { var p = ngay.split('-'), t = hm.split(':'); return Date.UTC(+p[0], +p[1] - 1, +p[2], +t[0] - 7, +t[1]); }
function sha256Hex_(bytes) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
