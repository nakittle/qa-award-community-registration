/**
 * เข้าระบบผู้สมัคร: อีเมล + รหัส 6 หลักทางอีเมล แล้วจำเครื่องไว้ 30 วัน (KBS-32)
 *
 * เว็บแอปรันในนามเจ้าของ (Execute as Me · Access: Anyone) จึงระบุตัวผู้สมัครจากบัญชี Google ไม่ได้
 * และทุกฟังก์ชันชื่อไม่ลงท้าย _ ถูกเรียกผ่าน google.script.run ได้โดยไม่ต้องเข้าระบบ
 * → ฟังก์ชัน api* ที่อ่าน/เขียนคำขอ รับ token แล้วเรียก sessionEmail_(token) ก่อนเสมอ (ไม่รับอีเมลตรง ๆ อีกแล้ว)
 *
 *  1. apiRequestCode(email)              ส่งรหัส 6 หลัก (ใช้ได้ 10 นาที ผิดได้ 5 ครั้ง)
 *  2. apiVerifyCode(email, code, remember) → token · remember = true จำเครื่อง 30 วัน, false = 12 ชั่วโมง
 *  3. apiLogout(token) / apiLogoutAll(token) ออกจากระบบเครื่องนี้ / ทุกเครื่องของอีเมลนี้
 *
 * session เก็บในแท็บซ่อน "การเข้าระบบ" (ถาวร — CacheService เก็บได้ไม่เกิน 6 ชั่วโมงและถูกไล่ออกได้) โดยเก็บแค่ hash ของ token
 * แคชใช้แค่ช่วยให้เร็ว: ไม่มีในแคช → อ่านจากแท็บ
 * บทเรียนจากระบบเจ้าหน้าที่ (KBS-41): เพดานรวมทั้งระบบเก็บใน Script Properties · ระยะรอ 1 นาทีแยกจากระเบียนรหัส (ผิดครบแล้วไม่หาย · เข้าระบบสำเร็จแล้วขอใหม่ได้ทันที)
 */

var SHEET_SESSIONS = 'การเข้าระบบ';
var SESSION_HEADERS = ['token (hash)', 'อีเมล', 'เข้าระบบเมื่อ', 'หมดอายุ (ms)', 'จำเครื่อง'];

var AP_OTP_TTL_S = 600;              // รหัสใช้ได้ 10 นาที
var AP_OTP_MAX_TRIES = 5;            // ผิดได้ 5 ครั้ง แล้วต้องขอรหัสใหม่
var AP_OTP_COOLDOWN_S = 60;          // ขอรหัสซ้ำได้ทุก 1 นาที
var AP_OTP_MAX_PER_HOUR = 5;         // ส่งรหัสถึงอีเมลเดียวกันได้ไม่เกิน 5 ครั้ง/ชั่วโมง
var AP_OTP_MAX_PER_MIN_ALL = 30;     // ทั้งระบบไม่เกิน 30 ฉบับ/นาที (กันยิงอีเมลมั่วจำนวนมาก)
var AP_MIN_MAIL_QUOTA = 50;          // เหลือโควตาไว้ส่งอีเมลยืนยันการส่งใบสมัครและอีเมลถึงเจ้าหน้าที่
var AP_OTP_MAX_PER_DAY_ALL = 1000;   // รหัสผู้สมัครรวมทั้งระบบต่อวัน (แท็บตั้งค่า applicantCodesPerDay) — เหลือโควตา 1,500 ไว้ให้อีเมลยืนยันและรหัสเจ้าหน้าที่ (KBS-110)
var AP_OTP_DAY_PROP = 'OTP_DAY_AP';
var AP_SESSION_LONG_MS = 30 * 24 * 3600 * 1000; // จำเครื่อง 30 วัน (นับจากเข้าระบบ ไม่ต่ออายุ)
var AP_SESSION_SHORT_MS = 12 * 3600 * 1000;     // ไม่จำเครื่อง 12 ชั่วโมง
var AP_CACHE_MAX_S = 21600;
var AP_REVOKED_S = 600;              // เครื่องหมาย "ออกจากระบบแล้ว" อยู่นานกว่าคำสั่งที่ค้างอยู่ (Apps Script ทำงานได้ไม่เกิน 6 นาที)
var AP_SESSIONS_PRUNE_AT = 300;      // แท็บยาวเกินนี้ → ลบแถวที่หมดอายุทิ้ง (ทำตอนเข้าระบบใหม่)

var MSG_AP_SESSION = 'หมดเวลาเข้าระบบ กรุณาเข้าสู่ระบบใหม่ด้วยรหัสทางอีเมล';
var MSG_AP_CODE_EXPIRED = 'รหัสหมดอายุหรือยังไม่ได้ขอรหัส กรุณากด "ขอรหัสใหม่"';
var MSG_AP_CODE_LOCKED = 'ใส่รหัสผิดครบ ' + AP_OTP_MAX_TRIES + ' ครั้ง กรุณากด "ขอรหัสใหม่"';

function authCache_() { return CacheService.getScriptCache(); }

function authJson_(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

function authSha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** คีย์แคชต่ออีเมล (ไม่ใส่อีเมลตรง ๆ) */
function authKey_(kind, email) { return 'ap' + kind + ':' + authSha_(email).slice(0, 40); }

/** รหัส 6 หลักจาก UUID (สุ่มด้วย SecureRandom ของ Google) */
function newOtp_() {
  var n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 1000000;
  return ('00000' + n).slice(-6);
}

function newSessionToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
}

/* ---------------- ขอรหัส / ยืนยันรหัส ---------------- */

function apiRequestCode_(email) {
  var e = normEmail_(email);
  if (!siteClosed_()) return requestCodeFor_(e);
  // เปิดเฉพาะเจ้าหน้าที่ (KBS-113): ตอบเหมือนกันทุกอีเมลและทุกกรณี ไม่ให้ใช้แยกได้ว่าอีเมลใดอยู่ในรายชื่อ
  var t0 = Date.now();
  try {
    if (siteAllows_(e)) requestCodeFor_(e);
  } catch (err) {
    console.warn('request code (staffOnly): ' + (err && err.message || err));
  } finally {
    var left = SITE_CODE_MIN_MS - (Date.now() - t0);
    if (left > 0) Utilities.sleep(left);
  }
  return {
    ok: true, email: e,
    message: 'ถ้าอีเมลนี้อยู่ในรายชื่อผู้ทดสอบ จะได้รับรหัส 6 หลักที่ ' + e + ' ภายใน 1–2 นาที (ตรวจกล่องสแปมด้วย) รหัสใช้ได้ 10 นาที ถ้าไม่ได้รับให้ติดต่อผู้ดูแล'
  };
}

function requestCodeFor_(e) {
  var cache = authCache_();
  var code = withLock_(function () {
    var now = Date.now();
    if (cache.get(authKey_('otpw', e))) return null; // เพิ่งส่งไปไม่ถึง 1 นาที — ใช้รหัสเดิม
    var cnt = authJson_(cache.get(authKey_('otpn', e)));
    if (!cnt || now - cnt.since >= 3600000) cnt = { n: 0, since: now };
    if (cnt.n >= AP_OTP_MAX_PER_HOUR) throw new Error('ขอรหัสครบ ' + AP_OTP_MAX_PER_HOUR + ' ครั้งใน 1 ชั่วโมงแล้ว กรุณาใช้รหัสล่าสุดในอีเมล หรือรอสักครู่แล้วลองใหม่');
    // เพดานรวมทั้งระบบเก็บใน Script Properties (แคชถูกไล่ออกได้เมื่อมีรายการมาก)
    var props = PropertiesService.getScriptProperties();
    var minute = Math.floor(now / 60000);
    var all = authJson_(props.getProperty('OTP_RATE'));
    if (!all || all.m !== minute) all = { m: minute, n: 0 };
    if (all.n >= AP_OTP_MAX_PER_MIN_ALL) throw new Error('มีผู้ขอรหัสจำนวนมากในขณะนี้ กรุณาลองใหม่ในอีก 1 นาที');
    // เพดานต่อวัน (เวลากรุงเทพ): สคริปต์ยิงอีเมลมั่ววันละหลายพันฉบับจะใช้โควตาอีเมลหมด ทั้งผู้สมัครและเจ้าหน้าที่เข้าระบบไม่ได้ (KBS-110)
    var dayKey = Utilities.formatDate(new Date(now), 'Asia/Bangkok', 'yyyy-MM-dd');
    var day = authJson_(props.getProperty(AP_OTP_DAY_PROP));
    if (!day || day.d !== dayKey) day = { d: dayKey, n: 0 };
    var dayCap = Number(String(getSetting_('applicantCodesPerDay', '')).replace(/,/g, '').trim());
    if (!(dayCap >= 1 && Math.floor(dayCap) === dayCap)) dayCap = AP_OTP_MAX_PER_DAY_ALL;
    if (day.n >= dayCap) {
      console.warn('รหัสผู้สมัครครบ ' + dayCap + ' ฉบับของวันนี้แล้ว');
      throw new Error('วันนี้ระบบส่งรหัสเข้าระบบครบตามจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้ หรือติดต่อผู้ดูแล');
    }
    var quota = MailApp.getRemainingDailyQuota();
    if (quota < AP_MIN_MAIL_QUOTA) throw new Error('วันนี้ระบบส่งอีเมลครบตามโควตาแล้ว กรุณาลองใหม่พรุ่งนี้ หรือติดต่อผู้ดูแล');
    wrote_ = true; // ออกรหัสแล้ว: ส่งซ้ำจะได้ "ใช้รหัสเดิม" ทั้งที่อีเมลอาจยังไม่ถูกส่ง
    all.n++;
    props.setProperty('OTP_RATE', JSON.stringify(all));
    day.n++;
    props.setProperty(AP_OTP_DAY_PROP, JSON.stringify(day));
    var c = newOtp_();
    cache.put(authKey_('otp', e), JSON.stringify({ h: authSha_(e + ':' + c), exp: now + AP_OTP_TTL_S * 1000, tries: 0 }), AP_OTP_TTL_S);
    cache.put(authKey_('otpw', e), '1', AP_OTP_COOLDOWN_S);
    cnt.n++;
    cache.put(authKey_('otpn', e), JSON.stringify(cnt), Math.max(1, Math.ceil((cnt.since + 3600000 - now) / 1000)));
    return c;
  });
  if (code) sendOtpMail_(e, code); // ส่งอีเมลหลังปลดล็อก
  return {
    ok: true, email: e, sent: !!code,
    message: code ? 'ส่งรหัส 6 หลักไปที่ ' + e + ' แล้ว (ตรวจกล่องสแปมด้วย) รหัสใช้ได้ 10 นาที'
      : 'ส่งรหัสไปที่ ' + e + ' เมื่อสักครู่แล้ว กรุณาตรวจอีเมล (ขอรหัสใหม่ได้หลัง 1 นาที)'
  };
}

function sendOtpMail_(email, code) {
  var title = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570');
  var body = [
    'รหัสเข้าสู่ระบบสมัคร ' + title,
    '',
    '    ' + code,
    '',
    'รหัสนี้ใช้ได้ 10 นาที และใช้ได้ครั้งเดียว',
    'ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร และอย่าส่งรหัสให้ผู้อื่น (เจ้าหน้าที่จะไม่ขอรหัสนี้จากคุณ)'
  ].concat(mailContactLines_(), [
    '',
    title + ' — ' + getSetting_('orgName', '')
  ]).join('\n');
  try {
    sendMail_(email, '[' + title + '] รหัสเข้าสู่ระบบ ' + code, body);
  } catch (err) {
    console.warn('send otp failed: ' + err);
    throw new Error('ส่งอีเมลไม่สำเร็จ กรุณาตรวจสอบอีเมลที่กรอกอีกครั้ง');
  }
}

function apiVerifyCode_(email, code, remember) {
  var e = normEmail_(email);
  var c = String(code == null ? '' : code).replace(/\s/g, '');
  var cache = authCache_();
  var key = authKey_('otp', e);
  var closed = siteClosed_();
  var bad = function (msg) { return new Error(closed ? MSG_SITE_CODE_BAD : msg); }; // ข้อความเดียวทุกกรณี ไม่บอกว่าอีเมลนี้เคยได้รหัส (KBS-113)
  if (closed && !siteAllows_(e)) throw bad();
  return withLock_(function () {
    var now = Date.now();
    var rec = authJson_(cache.get(key));
    if (!rec || rec.exp <= now) { cache.remove(key); throw bad(MSG_AP_CODE_EXPIRED); }
    if (!/^\d{6}$/.test(c) || rec.h !== authSha_(e + ':' + c)) {
      wrote_ = true; // นับแล้ว: ส่งซ้ำเองจะนับรหัสผิดเพิ่ม (KBS-94)
      rec.tries++;
      if (rec.tries >= AP_OTP_MAX_TRIES) { cache.remove(key); throw bad(MSG_AP_CODE_LOCKED); }
      cache.put(key, JSON.stringify(rec), Math.max(1, Math.ceil((rec.exp - now) / 1000)));
      throw bad('รหัสไม่ถูกต้อง (ใส่ได้อีก ' + (AP_OTP_MAX_TRIES - rec.tries) + ' ครั้ง)');
    }
    var s = createSession_(e, remember !== false); // ก่อนลบรหัส: Sheet ไม่ว่างแล้วส่งซ้ำได้ด้วยรหัสเดิม (KBS-94)
    cache.remove(key); // รหัสใช้ได้ครั้งเดียว
    cache.remove(authKey_('otpw', e)); // ออกแล้วเข้าใหม่ทันทีต้องได้รหัสใหม่ ไม่ใช่ "ใช้รหัสเดิม" ที่ใช้ไปแล้ว (KBS-73 · ยังนับใน 5 ครั้ง/ชั่วโมง)
    return s;
  });
}

/* ---------------- session ---------------- */

function sessionsSheet_() {
  var ss = ss_();
  var sh = ss.getSheetByName(SHEET_SESSIONS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_SESSIONS);
    sh.getRange(1, 1, 1, SESSION_HEADERS.length).setValues([SESSION_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    try { sh.hideSheet(); } catch (e) { /* แท็บเดียวในไฟล์ซ่อนไม่ได้ */ }
  }
  return sh;
}

/** สร้าง session ใหม่ → {token, email, expiresAt, remember} · ผู้เรียกต้องถือล็อกอยู่ */
function createSession_(email, remember) {
  var now = Date.now();
  var token = newSessionToken_();
  var hash = authSha_(token);
  var exp = now + (remember ? AP_SESSION_LONG_MS : AP_SESSION_SHORT_MS);
  var sh = sessionsSheet_();
  pruneSessions_(sh, now);
  wrote_ = true;
  sh.appendRow(["'" + hash, "'" + email, "'" + nowIso_(), exp, remember ? 'TRUE' : 'FALSE']);
  authCache_().put('apsess:' + hash, JSON.stringify({ e: email, exp: exp }), Math.min(AP_CACHE_MAX_S, Math.ceil((exp - now) / 1000)));
  return { token: token, email: email, expiresAt: exp, remember: !!remember };
}

function sessionRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SESSION_HEADERS.length).getValues().map(function (r, i) {
    return { row: i + 2, hash: String(cellValue_(r[0])), email: String(cellValue_(r[1])).toLowerCase(), exp: Number(r[3]) || 0, raw: r };
  });
}

/** แท็บยาวเกิน AP_SESSIONS_PRUNE_AT แถว → เขียนเฉพาะแถวที่ยังไม่หมดอายุกลับ (2 คำสั่ง ไม่ลบทีละแถว) */
function pruneSessions_(sh, now) {
  if (sh.getLastRow() - 1 < AP_SESSIONS_PRUNE_AT) return;
  removeSessionRows_(sh, function (s) { return s.exp <= now; });
}

/**
 * ลบแถว session ที่ตรงเงื่อนไข → รายการที่ลบ (ลบออกจากแคชด้วย)
 * คำสั่งอื่นที่ถือ token เดิมอาจอ่านแท็บอยู่พอดีแล้วเขียนแคชกลับ (ใช้ต่อได้ถึง 6 ชั่วโมง) จึงต้องทำตามลำดับนี้ (KBS-73):
 * ทำเครื่องหมาย "ออกจากระบบแล้ว" → ลบแคช → ลบแถวใน Sheet · sessionEmail_ ดูเครื่องหมายซ้ำหลังเขียนแคช
 * แคชล้มก่อน = แถวยังอยู่ครบ กดออกใหม่ได้ (เดิมลบแถวก่อน กดใหม่แล้วไม่พบแถว จึงตอบว่าสำเร็จทั้งที่เครื่องอื่นยังใช้ได้ — KBS-94)
 */
function removeSessionRows_(sh, match) {
  var rows = sessionRows_(sh);
  var keep = [], gone = [];
  rows.forEach(function (s) { (match(s) ? gone : keep).push(s); });
  if (!gone.length) return gone;
  var cache = authCache_(), now = Date.now();
  var live = gone.filter(function (s) { return s.exp > now; }); // หมดอายุแล้วใช้ไม่ได้อยู่แล้ว (pruneSessions_ ลบทีละหลายร้อยแถว)
  try {
    live.forEach(function (s) {
      cache.put('aprev:' + s.hash, '1', AP_REVOKED_S);
      cache.remove('apsess:' + s.hash);
    });
    deleteSessionRows_(sh, keep, gone.length);
  } catch (err) { // ยังไม่ได้ออกจริง: เอาเครื่องหมายออก ผู้ใช้จะได้กดออกใหม่ได้
    live.forEach(function (s) { try { cache.remove('aprev:' + s.hash); } catch (e) { /* หมดอายุเองใน 10 นาที */ } });
    throw err;
  }
  return gone;
}

/** เขียนแถวที่เหลือทับจากบน แล้วลบแถวท้าย (2 คำสั่ง) */
function deleteSessionRows_(sh, keep, n) {
  if (keep.length) {
    sh.getRange(2, 1, keep.length, SESSION_HEADERS.length).setValues(keep.map(function (s) {
      return ["'" + s.hash, "'" + s.email, "'" + String(cellValue_(s.raw[2])), s.exp, String(s.raw[4]).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE'];
    }));
  }
  deleteRows_(sh, keep.length + 2, n);
  SpreadsheetApp.flush();
}

/**
 * ลบแถวในแท็บที่ตรึงหัว 1 แถว · Google Sheets ไม่ยอมให้ลบจนเหลือแต่แถวที่ตรึงไว้ จึงเพิ่มแถวว่างก่อน (KBS-193)
 * ทุกจุดที่ลบแถวต้องเรียกตัวนี้ ห้ามเรียก sh.deleteRow / deleteRows ตรง ๆ
 */
function deleteRows_(sh, row, n) {
  var max = sh.getMaxRows();
  if (max - 1 <= n) sh.insertRowsAfter(max, 1);
  sh.deleteRows(row, n);
}

/** token → อีเมลของผู้สมัคร หรือ throw MSG_AP_SESSION · เปิดเฉพาะเจ้าหน้าที่ → อีเมลอื่น throw MSG_SITE_CLOSED (KBS-113) */
function sessionEmail_(token) {
  var e = sessionOwner_(token);
  if (siteClosed_() && !siteAllows_(e)) throw new Error(MSG_SITE_CLOSED);
  return e;
}

/** เจ้าของ session โดยไม่ดูว่าเว็บเปิดให้ใคร — ใช้ตรงเฉพาะการออกจากระบบ */
function sessionOwner_(token) {
  var t = String(token || '');
  if (!/^[0-9a-f]{64}$/.test(t)) throw new Error(MSG_AP_SESSION);
  var hash = authSha_(t);
  var cache = authCache_();
  var now = Date.now();
  var s = authJson_(cache.get('apsess:' + hash));
  if (!s) {
    var sh = ss_().getSheetByName(SHEET_SESSIONS);
    var hit = sh ? sessionRows_(sh).filter(function (r) { return r.hash === hash; })[0] : null;
    if (hit && hit.exp > now) {
      s = { e: hit.email, exp: hit.exp };
      cache.put('apsess:' + hash, JSON.stringify(s), Math.min(AP_CACHE_MAX_S, Math.ceil((s.exp - now) / 1000)));
      if (cache.get('aprev:' + hash)) { cache.remove('apsess:' + hash); s = null; } // ออกจากระบบระหว่างที่คำสั่งนี้อ่านแท็บ (ดู removeSessionRows_)
    }
  }
  if (!s || s.exp <= now) throw new Error(MSG_AP_SESSION);
  return s.e;
}

function apiLogout_(token) {
  var t = String(token || '');
  if (!/^[0-9a-f]{64}$/.test(t)) return { ok: true };
  var hash = authSha_(t);
  withLock_(function () {
    var sh = ss_().getSheetByName(SHEET_SESSIONS);
    if (sh) removeSessionRows_(sh, function (s) { return s.hash === hash; });
    authCache_().remove('apsess:' + hash);
  });
  return { ok: true };
}

/** ออกจากระบบทุกเครื่องของอีเมลนี้ (เช่น ลืมออกจากเครื่องที่ใช้ร่วมกัน) */
function apiLogoutAll_(token) {
  var e = sessionOwner_(token);
  var n = withLock_(function () {
    return removeSessionRows_(sessionsSheet_(), function (s) { return s.email === e; }).length;
  });
  return { ok: true, count: n };
}
