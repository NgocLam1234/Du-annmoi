/**
 * WebPush.gs – Mật mã Web Push (RFC 8291 + RFC 8292/VAPID) viết bằng JavaScript thuần cho Google Apps Script.
 * Chỉ dùng: BigInt (V8), Utilities.computeDigest, Utilities.computeHmacSignature, Utilities.getUuid.
 * Không dùng Firebase, không dùng thư viện ngoài. Tệp này CHỈ chuẩn bị yêu cầu gửi; KHÔNG tự gửi đi đâu.
 *
 * API chính:
 *   WP.generateVapidKeys()                                   -> {publicKey, privateKey} (base64url)
 *   WP.buildRequest(subscription, text, vapid, opts)         -> {url, method, headers, payload}
 *     MẶC ĐỊNH gửi KHÔNG NỘI DUNG (quyết định D3). Chỉ mã hóa nội dung khi opts.payload === true.
 *   WP.encrypt(plainBytes, uaPublicB64u, authB64u, testOpts) -> body bytes (aes128gcm)
 *   WP.vapidAuth(endpoint, vapid, expSec)                    -> giá trị header Authorization
 */
var WP = (function () {
  'use strict';
  /* Apps Script KHÔNG chấp nhận số BigInt viết thẳng (0x…n) khi lưu mã -> mọi hằng số lớn tạo bằng BigInt('…'). */
  var BI_0 = BigInt('0'),
      BI_1 = BigInt('8'),
      BI_2 = BigInt('255'),
      BI_3 = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
      BI_4 = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
      BI_5 = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
      BI_6 = BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
      BI_7 = BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
      BI_8 = BigInt('1'),
      BI_9 = BigInt('3'),
      BI_10 = BigInt('4'),
      BI_11 = BigInt('2'),
      BI_12 = BigInt('0xe1'),
      BI_13 = BigInt('120'),
      BI_14 = BigInt('128'),
      BI_15 = BigInt('64');

  /* ---------- tiện ích byte ---------- */
  function u8(a) { var o = new Array(a.length); for (var i = 0; i < a.length; i++) o[i] = a[i] & 255; return o; }
  function s8(a) { var o = new Array(a.length); for (var i = 0; i < a.length; i++) { var x = a[i] & 255; o[i] = x > 127 ? x - 256 : x; } return o; }
  function cat() { var o = []; for (var i = 0; i < arguments.length; i++) { var a = arguments[i]; for (var j = 0; j < a.length; j++) o.push(a[j] & 255); } return o; }
  function utf8(str) {
    var o = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) { var d = str.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
      if (c < 0x80) o.push(c);
      else if (c < 0x800) o.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) o.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else o.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return o;
  }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64uEnc(b) {
    var o = '', i;
    for (i = 0; i + 2 < b.length; i += 3) { var n = (b[i] & 255) << 16 | (b[i + 1] & 255) << 8 | (b[i + 2] & 255); o += B64[n >> 18 & 63] + B64[n >> 12 & 63] + B64[n >> 6 & 63] + B64[n & 63]; }
    if (b.length - i === 1) { var m = (b[i] & 255) << 16; o += B64[m >> 18 & 63] + B64[m >> 12 & 63]; }
    else if (b.length - i === 2) { var k = (b[i] & 255) << 16 | (b[i + 1] & 255) << 8; o += B64[k >> 18 & 63] + B64[k >> 12 & 63] + B64[k >> 6 & 63]; }
    return o;
  }
  function b64uDec(s) {
    s = String(s).replace(/\s+/g, '').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    var o = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = B64.indexOf(s[i]); if (v < 0) throw new Error('base64 không hợp lệ');
      buf = buf << 6 | v; bits += 6;
      if (bits >= 8) { bits -= 8; o.push(buf >> bits & 255); }
    }
    return o;
  }
  function bytesToBig(b) { var x = BI_0; for (var i = 0; i < b.length; i++) x = (x << BI_1) | BigInt(b[i] & 255); return x; }
  function bigToBytes(x, len) { var o = new Array(len); for (var i = len - 1; i >= 0; i--) { o[i] = Number(x & BI_2); x >>= BI_1; } return o; }

  /* ---------- băm & HMAC (dùng hàm sẵn của Apps Script) ---------- */
  function sha256(b) { return u8(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s8(b))); }
  function hmac(key, msg) { return u8(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, s8(msg), s8(key))); }
  function hkdf(salt, ikm, info, len) {           // RFC 5869, len <= 32
    var prk = hmac(salt, ikm);
    return hmac(prk, cat(info, [1])).slice(0, len);
  }

  /* ---------- sinh số ngẫu nhiên: HMAC_DRBG (NIST SP 800-90A, SHA-256) ----------
   * Không dựa riêng vào Utilities.getUuid(). Trạng thái DRBG (K, V) được giữ bí mật trong Script Properties
   * và được trộn thêm dữ liệu mới (UUID, Math.random, thời gian, bộ đếm) ở MỖI lần lấy số.
   * An toàn nếu MỘT trong hai điều đúng: (a) trạng thái DRBG không bị lộ, hoặc (b) UUID của Google không đoán được.
   * Chữ ký VAPID KHÔNG dùng số ngẫu nhiên (RFC 6979). */
  function Drbg(seed) {                              // seed = entropy || nonce || personalization
    var K = [], V = [], i;
    for (i = 0; i < 32; i++) { K.push(0); V.push(1); }
    function upd(data) {
      K = hmac(K, cat(V, [0], data)); V = hmac(K, V);
      if (data.length) { K = hmac(K, cat(V, [1], data)); V = hmac(K, V); }
    }
    upd(seed);
    return {
      generate: function (n, addl) {
        addl = addl || [];
        if (addl.length) upd(addl);
        var out = [];
        while (out.length < n) { V = hmac(K, V); out = out.concat(V); }
        upd(addl);
        return out.slice(0, n);
      },
      reseed: function (entropy, addl) { upd(cat(entropy, addl || [])); },
      state: function () { return b64uEnc(K) + '.' + b64uEnc(V); },
      load: function (st) { var p = String(st).split('.'); K = b64uDec(p[0]); V = b64uDec(p[1]); }
    };
  }
  var rngCount = 0, drbg = null, store = null;
  function freshInput(tag) {                         // dữ liệu mới trộn vào mỗi lần (không cần bí mật riêng lẻ)
    var s = tag + '|' + (rngCount++) + '|' + Date.now() + '|' + Math.random() + '|' + Math.random();
    try { s += '|' + Utilities.getUuid() + '|' + Utilities.getUuid(); } catch (e) {}
    return sha256(utf8(s));
  }
  function defaultStore() {
    try { var pr = PropertiesService.getScriptProperties(); return { get: function () { return pr.getProperty('WP_DRBG'); }, set: function (v) { pr.setProperty('WP_DRBG', v); } }; }
    catch (e) { return { get: function () { return null; }, set: function () {} }; }
  }
  /** Lấy n byte ngẫu nhiên. Trạng thái DRBG được ĐỌC LẠI và GHI dưới khóa script (nếu có LockService),
   *  để 2 tiến trình chạy cùng lúc không dùng chung một trạng thái cũ. Nếu không lấy được khóa, vẫn an toàn
   *  về tính KHÁC NHAU của kết quả (nhờ dữ liệu trộn mới), chỉ mất tính "tiến về phía trước" của trạng thái. */
  function randomBytes(n) {
    var lock = null, mine = false;
    try { lock = LockService.getScriptLock(); mine = !lock.hasLock() && lock.tryLock(10000); } catch (e) { lock = null; }
    try {
      store = store || defaultStore();
      var st = store.get();
      if (!drbg) drbg = Drbg(cat(freshInput('init-a'), freshInput('init-b'), utf8('WebPush DRBG v3')));
      if (st) { drbg.load(st); drbg.reseed(cat(freshInput('reseed-a'), freshInput('reseed-b'))); }
      var out = drbg.generate(n, freshInput('gen'));
      try { store.set(drbg.state()); } catch (e) {}
      return out;
    } finally { if (mine) lock.releaseLock(); }
  }

  /* ---------- đường cong P-256 ---------- */
  var P = BI_3;
  var N = BI_4;
  var Bc = BI_5;
  var G = [BI_6, BI_7, BI_8];
  function md(a, m) { var r = a % m; return r < BI_0 ? r + m : r; }
  function inv(a, m) {                              // nghịch đảo modulo (Euclid mở rộng)
    var lm = BI_8, hm = BI_0, low = md(a, m), high = m;
    if (low === BI_0) throw new Error('không có nghịch đảo');
    while (low > BI_8) { var r = high / low; var nm = hm - lm * r, nw = high - low * r; hm = lm; high = low; lm = nm; low = nw; }
    return md(lm, m);
  }
  function dbl(Pt) {                                // tọa độ Jacobian, a = -3
    var X = Pt[0], Y = Pt[1], Z = Pt[2];
    if (Z === BI_0 || Y === BI_0) return [BI_0, BI_8, BI_0];
    var delta = Z * Z % P, gamma = Y * Y % P, beta = X * gamma % P;
    var alpha = BI_9 * md(X - delta, P) % P * ((X + delta) % P) % P;
    var X3 = md(alpha * alpha - BI_1 * beta, P);
    var Z3 = md((Y + Z) * (Y + Z) - gamma - delta, P);
    var Y3 = md(alpha * md(BI_10 * beta - X3, P) - BI_1 * (gamma * gamma % P), P);
    return [X3, Y3, Z3];
  }
  function add(A, Bp) {
    if (A[2] === BI_0) return Bp; if (Bp[2] === BI_0) return A;
    var Z1s = A[2] * A[2] % P, Z2s = Bp[2] * Bp[2] % P;
    var U1 = A[0] * Z2s % P, U2 = Bp[0] * Z1s % P;
    var S1 = A[1] * Z2s % P * Bp[2] % P, S2 = Bp[1] * Z1s % P * A[2] % P;
    if (U1 === U2) return S1 === S2 ? dbl(A) : [BI_0, BI_8, BI_0];
    var H = md(U2 - U1, P), R = md(S2 - S1, P), H2 = H * H % P, H3 = H2 * H % P, U1H2 = U1 * H2 % P;
    var X3 = md(R * R - H3 - BI_11 * U1H2, P);
    var Y3 = md(R * md(U1H2 - X3, P) - S1 * H3, P);
    var Z3 = H * A[2] % P * Bp[2] % P;
    return [X3, Y3, Z3];
  }
  function mul(k, Pt) {
    var R = [BI_0, BI_8, BI_0], Q = Pt;
    while (k > BI_0) { if (k & BI_8) R = add(R, Q); Q = dbl(Q); k >>= BI_8; }
    return R;
  }
  function affine(Pt) {
    if (Pt[2] === BI_0) throw new Error('điểm vô cực');
    var zi = inv(Pt[2], P), zi2 = zi * zi % P;
    return [Pt[0] * zi2 % P, Pt[1] * zi2 % P * zi % P];
  }
  function onCurve(x, y) { return md(y * y - (x * x * x - BI_9 * x + Bc), P) === BI_0; }
  function pubFromPriv(d) { var a = affine(mul(d, G)); return cat([4], bigToBytes(a[0], 32), bigToBytes(a[1], 32)); }
  function parsePub(b) {
    if (b.length !== 65 || b[0] !== 4) throw new Error('Khóa công khai phải là điểm không nén 65 byte');
    var x = bytesToBig(b.slice(1, 33)), y = bytesToBig(b.slice(33));
    if (x >= P || y >= P || !onCurve(x, y)) throw new Error('Khóa công khai không nằm trên đường cong P-256');
    return [x, y, BI_8];
  }
  function randomScalar() {
    for (;;) { var d = bytesToBig(randomBytes(32)); if (d > BI_0 && d < N) return d; }
  }
  function ecdh(d, pubBytes) { return bigToBytes(affine(mul(d, parsePub(pubBytes)))[0], 32); }

  /* ---------- ECDSA P-256 + SHA-256, k theo RFC 6979 (không cần số ngẫu nhiên) ---------- */
  function sign(msgBytes, d) {
    var h = sha256(msgBytes), e = bytesToBig(h), x = bigToBytes(d, 32), h1 = bigToBytes(e % N, 32);
    var V = [], K = [], i;
    for (i = 0; i < 32; i++) { V.push(1); K.push(0); }
    K = hmac(K, cat(V, [0], x, h1)); V = hmac(K, V);
    K = hmac(K, cat(V, [1], x, h1)); V = hmac(K, V);
    for (;;) {
      V = hmac(K, V);
      var k = bytesToBig(V);
      if (k > BI_0 && k < N) {
        var r = affine(mul(k, G))[0] % N;
        if (r !== BI_0) {
          var s = inv(k, N) * ((e + r * d) % N) % N;
          if (s !== BI_0) return cat(bigToBytes(r, 32), bigToBytes(s, 32));
        }
      }
      K = hmac(K, cat(V, [0])); V = hmac(K, V);
    }
  }

  /** Xác minh chữ ký ECDSA P-256/SHA-256 dạng r||s (64 byte). Chỉ phục vụ kiểm thử (Wycheproof). */
  function verify(msgBytes, sig, pubBytes) {
    if (sig.length !== 64) return false;
    var r = bytesToBig(sig.slice(0, 32)), s = bytesToBig(sig.slice(32));
    if (r <= BI_0 || r >= N || s <= BI_0 || s >= N) return false;
    var Q = parsePub(pubBytes), e = bytesToBig(sha256(msgBytes)), w = inv(s, N);
    var X = add(mul(e * w % N, G), mul(r * w % N, Q));
    if (X[2] === BI_0) return false;
    return affine(X)[0] % N === r;
  }

  /* ---------- AES-128 + GCM (chỉ chiều mã hóa) ---------- */
  var SBOX = (function () {
    var s = new Array(256), p = 1, q = 1;
    do {
      p = p ^ ((p << 1) & 255) ^ (p & 0x80 ? 0x1b : 0);
      q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09;
      var x = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4);
      s[p] = (x ^ 0x63) & 255;
    } while (p !== 1);
    s[0] = 0x63; return s;
  })();
  function xt(a) { return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 255; }
  function expandKey(key) {
    var w = key.slice(), rcon = 1;
    for (var i = 16; i < 176; i += 4) {
      var t = w.slice(i - 4, i);
      if (i % 16 === 0) { t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; rcon = xt(rcon); }
      for (var j = 0; j < 4; j++) w.push(w[i - 16 + j] ^ t[j]);
    }
    return w;
  }
  function aesBlock(w, inp) {
    var s = inp.slice(), r, c, i;
    for (i = 0; i < 16; i++) s[i] ^= w[i];
    for (r = 1; r <= 10; r++) {
      for (i = 0; i < 16; i++) s[i] = SBOX[s[i]];
      var t = s.slice();                                   // ShiftRows (cột chính)
      for (c = 0; c < 4; c++) for (var rr = 0; rr < 4; rr++) s[c * 4 + rr] = t[((c + rr) % 4) * 4 + rr];
      if (r < 10) for (c = 0; c < 4; c++) {                // MixColumns
        var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3], all = a0 ^ a1 ^ a2 ^ a3;
        s[c * 4] ^= all ^ xt(a0 ^ a1); s[c * 4 + 1] ^= all ^ xt(a1 ^ a2); s[c * 4 + 2] ^= all ^ xt(a2 ^ a3); s[c * 4 + 3] ^= all ^ xt(a3 ^ a0);
      }
      for (i = 0; i < 16; i++) s[i] ^= w[r * 16 + i];
    }
    return s;
  }
  var GR = BI_12 << BI_13, M128 = (BI_8 << BI_14) - BI_8;
  function gmul(X, Y) {
    var Z = BI_0, V = Y;
    for (var i = 127; i >= 0; i--) {
      if ((X >> BigInt(i)) & BI_8) Z ^= V;
      V = (V & BI_8) ? (V >> BI_8) ^ GR : V >> BI_8;
    }
    return Z & M128;
  }
  function gcmEncrypt(key, iv, pt, aad) {                  // iv 12 byte; aad tùy chọn (Web Push không dùng)
    var w = expandKey(key), H = bytesToBig(aesBlock(w, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    var J0 = cat(iv, [0, 0, 0, 1]), ct = [], ctr = 1;
    for (var off = 0; off < pt.length; off += 16) {
      ctr++;
      var cb = cat(iv, [ctr >>> 24 & 255, ctr >>> 16 & 255, ctr >>> 8 & 255, ctr & 255]), ks = aesBlock(w, cb);
      for (var j = 0; j < 16 && off + j < pt.length; j++) ct.push(pt[off + j] ^ ks[j]);
    }
    var Y = BI_0, A = aad || [];
    for (var q = 0; q < A.length; q += 16) { var ab = A.slice(q, q + 16); while (ab.length < 16) ab.push(0); Y = gmul(Y ^ bytesToBig(ab), H); }
    for (var o = 0; o < ct.length; o += 16) { var blk = ct.slice(o, o + 16); while (blk.length < 16) blk.push(0); Y = gmul(Y ^ bytesToBig(blk), H); }
    Y = gmul(Y ^ ((BigInt(A.length * 8) << BI_15) | BigInt(ct.length * 8)), H);   // độ dài AAD và C (bit)
    var tag = bigToBytes(Y ^ bytesToBig(aesBlock(w, J0)), 16);
    return cat(ct, tag);
  }

  /* ---------- RFC 8291: mã hóa nội dung aes128gcm ---------- */
  function encrypt(plain, uaPublicB64u, authB64u, t) {
    t = t || {};
    var ua = b64uDec(uaPublicB64u), auth = b64uDec(authB64u);
    if (auth.length !== 16) throw new Error('auth secret phải 16 byte');
    if (plain.length > 3993) throw new Error('Nội dung quá dài cho 1 bản ghi (tối đa 3993 byte)');
    var asD = t.asPrivate ? bytesToBig(b64uDec(t.asPrivate)) : randomScalar();
    var asPub = pubFromPriv(asD);
    var salt = t.salt ? b64uDec(t.salt) : randomBytes(16);
    var secret = ecdh(asD, ua);
    var ikm = hkdf(auth, secret, cat(utf8('WebPush: info'), [0], ua, asPub), 32);
    var prk = hmac(salt, ikm);
    var cek = hmac(prk, cat(utf8('Content-Encoding: aes128gcm'), [0], [1])).slice(0, 16);
    var nonce = hmac(prk, cat(utf8('Content-Encoding: nonce'), [0], [1])).slice(0, 12);
    var ct = gcmEncrypt(cek, nonce, cat(plain, [2]));
    var rs = 4096;
    return cat(salt, [rs >>> 24 & 255, rs >>> 16 & 255, rs >>> 8 & 255, rs & 255], [65], asPub, ct);
  }

  /* ---------- RFC 8292: VAPID ---------- */
  function vapidAuth(endpoint, vapid, expSec) {
    var m = String(endpoint).match(/^(https:\/\/[^\/]+)/);
    if (!m) throw new Error('endpoint phải là https');
    var now = Math.floor(Date.now() / 1000), exp = expSec || now + 3600;   // 1 giờ: thận trọng với Apple
    if (exp - now > 24 * 3600) throw new Error('exp không được quá 24 giờ');
    var head = b64uEnc(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    var body = b64uEnc(utf8(JSON.stringify({ aud: m[1], exp: exp, sub: vapid.subject })));
    var sig = sign(utf8(head + '.' + body), bytesToBig(b64uDec(vapid.privateKey)));
    return 'vapid t=' + head + '.' + body + '.' + b64uEnc(sig) + ', k=' + vapid.publicKey;
  }

  function generateVapidKeys() {
    var d = randomScalar();
    return { publicKey: b64uEnc(pubFromPriv(d)), privateKey: b64uEnc(bigToBytes(d, 32)) };
  }

  /** Kiểm khóa VAPID dạng JWK do WebCrypto của trình duyệt tạo: đúng P-256, d/x/y 32 byte, điểm trên đường cong,
   *  và khóa công khai TÍNH LẠI từ d phải trùng x, y. Trả về dạng dùng cho vapidAuth (base64url). */
  function importVapidJwk(j) {
    if (!j || j.kty !== 'EC' || j.crv !== 'P-256') throw new Error('Khóa phải là EC P-256');
    var d = b64uDec(j.d || ''), x = b64uDec(j.x || ''), y = b64uDec(j.y || '');
    if (d.length !== 32 || x.length !== 32 || y.length !== 32) throw new Error('d, x, y phải 32 byte');
    var dd = bytesToBig(d); if (dd <= BI_0 || dd >= N) throw new Error('Khóa riêng ngoài khoảng hợp lệ');
    var pub = cat([4], x, y); parsePub(pub);
    if (b64uEnc(pubFromPriv(dd)) !== b64uEnc(pub)) throw new Error('Khóa công khai không khớp khóa riêng');
    return { publicKey: b64uEnc(pub), privateKey: b64uEnc(d) };
  }

  /** Phân loại phản hồi của máy chủ đẩy (Apple / Google / Mozilla). KHÔNG gửi gì; chỉ quyết định làm gì tiếp.
   *  Trả về { tt, thuLai, sauGiay, xoaDangKy, taoLaiJwt, lyDo }. "DA_CHAP_NHAN_PUSH" = máy chủ đẩy nhận,
   *  CHƯA phải điện thoại đã nhận. */
  function classifyResponse(code, headers, body) {
    headers = headers || {}; var h = {}; Object.keys(headers).forEach(function (k) { h[k.toLowerCase()] = headers[k]; });
    var reason = ''; try { reason = (JSON.parse(body || '{}').reason) || ''; } catch (e) { reason = String(body || '').slice(0, 80); }
    var ra = h['retry-after'], sau = 0;
    if (ra !== undefined) { sau = /^\d+$/.test(String(ra)) ? Number(ra) : Math.max(0, Math.round((new Date(ra).getTime() - Date.now()) / 1000)); if (!(sau >= 0)) sau = 0; }
    var o = function (tt, thuLai, s, xoa, jwt, ly) { return { tt: tt, thuLai: thuLai, sauGiay: s, xoaDangKy: xoa, taoLaiJwt: jwt, lyDo: ly + (reason ? ' (' + reason + ')' : '') }; };
    if (code === 200 || code === 201 || code === 202) return o('DA_CHAP_NHAN_PUSH', false, 0, false, false, 'Máy chủ đẩy đã nhận');
    if (code === 404 || code === 410) return o('DANG_KY_HET_HAN', false, 0, true, false, 'Đăng ký nhận thông báo không còn hiệu lực – xóa, chờ máy đăng ký lại');
    if (code === 413) return o('QUA_LON', false, 0, false, false, 'Nội dung quá lớn');
    if (code === 429) return o('THU_LAI', true, sau || 60, false, false, 'Gửi quá nhanh');
    if (code >= 500 && code <= 599) return o('THU_LAI', true, sau || 30, false, false, 'Máy chủ đẩy lỗi tạm');
    if ((code === 401 || code === 403) && /Expired/i.test(reason)) return o('THU_LAI', true, 0, false, true, 'JWT hết hạn – tạo JWT mới, thử 1 lần');
    if (code === 401 || code === 403) return o('LOI_VAPID', false, 0, false, false, 'Khóa/JWT VAPID bị từ chối – cần người kiểm tra');
    if (code === 400) return o('LOI_YEU_CAU', false, 0, false, false, 'Yêu cầu sai định dạng – cần người kiểm tra');
    return o('KHONG_RO', false, 0, false, false, 'Mã phản hồi chưa biết ' + code);
  }

  /** Chuẩn bị (KHÔNG gửi) một yêu cầu Web Push dùng được với UrlFetchApp.fetch(url, {...}). */
  function buildRequest(sub, text, vapid, opts) {
    opts = opts || {};
    if (!/^mailto:|^https:/.test(String(vapid.subject || ''))) throw new Error('VAPID subject phải là mailto: hoặc https:');
    var headers = { TTL: String(opts.ttl || 600), Urgency: opts.urgency || 'high', Authorization: vapidAuth(sub.endpoint, vapid) };
    var payload = [];
    if (opts.payload === true && text !== null && text !== undefined && text !== '') {
      payload = encrypt(utf8(String(text)), sub.keys.p256dh, sub.keys.auth);
      headers['Content-Encoding'] = 'aes128gcm';
    }
    return { url: sub.endpoint, method: 'post', contentType: 'application/octet-stream', headers: headers, payload: s8(payload), muteHttpExceptions: true };
  }

  return {
    generateVapidKeys: generateVapidKeys, importVapidJwk: importVapidJwk, classifyResponse: classifyResponse, setStore: function (st) { store = st; drbg = null; }, buildRequest: buildRequest, encrypt: encrypt, vapidAuth: vapidAuth,
    _t: { b64uEnc: b64uEnc, b64uDec: b64uDec, utf8: utf8, sha256: sha256, hmac: hmac, hkdf: hkdf, sign: sign, ecdh: ecdh, pubFromPriv: pubFromPriv,
          bytesToBig: bytesToBig, verify: verify, bigToBytes: bigToBytes, gcmEncrypt: gcmEncrypt, randomBytes: randomBytes, Drbg: Drbg, aesBlock: function (k, b) { return aesBlock(expandKey(k), b); }, mul: mul, affine: affine, G: G, N: N, P: P, parsePub: parsePub, s8: s8, u8: u8 }
  };
})();
