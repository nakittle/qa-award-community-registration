/**
 * เข้าระบบเจ้าหน้าที่: อีเมล + รหัส 6 หลักทางอีเมล (D1 — ใช้บัญชีนอก thailandfda.com ได้)
 *
 * เว็บแอปรันในนามเจ้าของ (Execute as: Me · Access: Anyone) จึงใช้ Session.getActiveUser() ระบุตัวผู้ใช้ไม่ได้
 * ทุกฟังก์ชันสาธารณะ (ชื่อไม่ลงท้าย _) ถูกเรียกผ่าน google.script.run ได้โดยไม่ต้องเข้าระบบ
 * → ฟังก์ชันที่คืนข้อมูลต้องเรียก requireStaff_(token, roles) ก่อนเสมอ
 *
 *  1. apiRequestCode(email)  ถ้าอีเมลอยู่ในแท็บ "เจ้าหน้าที่" และใช้งานอยู่ → ส่งรหัสทางอีเมล (ใช้ได้ 10 นาที ผิดได้ 5 ครั้ง)
 *                            อีเมลที่ไม่มีสิทธิ์ได้ข้อความเดียวกันและพฤติกรรมเดียวกัน (กันการเดารายชื่อเจ้าหน้าที่):
 *                            - ไม่สร้างอะไรในแคชเลย (KBS-41) — ยิงอีเมลมั่วกี่รายการก็ไล่รหัส/session ของเจ้าหน้าที่ออกจากแคชไม่ได้
 *                            - ยืนยันรหัสไม่ผ่านทุกกรณีได้ข้อความเดียวกัน (ผิด/หมดอายุ/ผิดครบ 5 ครั้ง/ไม่เคยขอ)
 *                            - ใช้เวลาตอบอย่างน้อย OTP_MIN_RESPONSE_MS เท่ากันทุกกรณี (อีเมลมีสิทธิ์ต้องส่งอีเมลก่อนตอบ)
 *                            เพดานต่อวัน (KBS-46): คนละ 5 ฉบับ · รวมทั้งระบบ 50 ฉบับ — โควตาอีเมลเป็นของบัญชีเจ้าของ ใช้ร่วมกับแอปผู้สมัคร
 *                            - ครบของคนนั้น: ตอบเหมือนปกติ (บอกไม่ได้ เพราะจะรู้ว่าอีเมลนี้เป็นเจ้าหน้าที่)
 *                            - ครบทั้งระบบ/โควตาเหลือน้อย: บอกตรง ๆ เหมือนกันทุกอีเมล
 *  2. apiVerifyCode(email, code) → token ของ session 8 ชั่วโมง (เก็บใน CacheService)
 *  3. ฟังก์ชันอื่นรับ token แล้วตรวจสิทธิ์ตามบทบาทจากแท็บ "เจ้าหน้าที่" ทุกครั้ง (ปิดใช้งาน/เปลี่ยนบทบาทแล้วมีผลทันที)
 */

var SHEET_STAFF = 'เจ้าหน้าที่';
var STAFF_COLS = [
  ['email', 'อีเมล'],
  ['name', 'ชื่อ'],
  ['role', 'บทบาท'],
  ['regions', 'เขตสุขภาพที่ดูแล'],
  ['active', 'ใช้งานอยู่'],
  ['note', 'หมายเหตุ']
];
var STAFF_OLD_REGIONS_LABEL = 'ประเภทรางวัลที่ดูแล'; // หัวคอลัมน์ "เขตสุขภาพที่ดูแล" ก่อน KBS-83
var STAFF_ROLES = { admin: 'ผู้ดูแล', reviewer: 'กรรมการ', viewer: 'ผู้บริหาร' };
var STAFF_ROLE_ALIASES = { 'ผู้ดูแล': 'admin', 'ผู้ดูแลระบบ': 'admin', 'กรรมการ': 'reviewer', 'ผู้บริหาร': 'viewer' };

var OTP_TTL_S = 600;            // รหัสใช้ได้ 10 นาที
var OTP_MAX_TRIES = 5;          // ผิดได้ 5 ครั้ง แล้วต้องขอรหัสใหม่
var OTP_COOLDOWN_MS = 60 * 1000; // ขอรหัสซ้ำได้ทุก 1 นาที
var OTP_MAX_PER_HOUR = 5;       // ส่งรหัสถึงอีเมลเดียวกันได้ไม่เกิน 5 ครั้ง/ชั่วโมง (กันส่งอีเมลรบกวน/ใช้โควตา)
var OTP_MAX_PER_DAY = 5;        // ส่งรหัสถึงอีเมลเดียวกันได้ไม่เกิน 5 ฉบับ/วัน (แท็บตั้งค่า staffCodesPerEmailDay)
var OTP_MAX_PER_DAY_ALL = 50;   // รหัสเจ้าหน้าที่รวมทั้งระบบไม่เกิน 50 ฉบับ/วัน (แท็บตั้งค่า staffCodesPerDay)
var OTP_MIN_MAIL_QUOTA = 50;    // โควตาอีเมลของบัญชีเหลือน้อยกว่านี้ → หยุดส่งรหัส เหลือไว้ให้แอปผู้สมัคร (เท่ากับ AP_MIN_MAIL_QUOTA)
var OTP_DAY_PROP = 'STAFF_OTP_DAY'; // Script Property ของตัวนับต่อวัน (แคชเก็บได้แค่ 6 ชั่วโมงและถูกไล่ออกได้)
var OTP_MIN_RESPONSE_MS = 3000; // ขอรหัสตอบไม่เร็วกว่านี้ทุกกรณี (ส่งอีเมลปกติใช้ไม่ถึง 3 วินาที) — วัดจริงหลัง deploy
var SESSION_MS = 8 * 60 * 60 * 1000; // session 8 ชั่วโมงนับจากเข้าระบบ
var CACHE_MAX_S = 21600;        // CacheService เก็บได้นานสุด 6 ชั่วโมง → ต่ออายุทุกครั้งที่ใช้งาน (ไม่เกิน 8 ชั่วโมงจากเข้าระบบ)

var MSG_CODE_SENT = 'ถ้าอีเมลนี้มีสิทธิ์เข้าระบบเจ้าหน้าที่ จะได้รับรหัส 6 หลักภายใน 1–2 นาที (ตรวจกล่องสแปมด้วย) รหัสใช้ได้ 10 นาที';
var MSG_CODE_FULL = 'วันนี้ระบบส่งรหัสครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่พรุ่งนี้ หรือติดต่อผู้ดูแล';
// ข้อความเดียวทุกกรณีที่ยืนยันรหัสไม่ผ่าน — ไม่บอกจำนวนครั้งที่เหลือ เพราะจะแยกได้ว่าอีเมลไหนมีรหัสค้างอยู่ (= เป็นเจ้าหน้าที่)
var MSG_CODE_BAD = 'รหัสไม่ถูกต้องหรือหมดอายุ (รหัสใช้ได้ 10 นาที ใส่ผิดได้ไม่เกิน ' + OTP_MAX_TRIES + ' ครั้ง) ถ้าไม่แน่ใจ กด "ขอรหัสใหม่"';
var MSG_SESSION = 'หมดเวลาเข้าระบบ กรุณาเข้าสู่ระบบใหม่';
var MSG_FORBIDDEN = 'บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลส่วนนี้';

function staffEmail_(email) {
  var e = String(email || '').trim().toLowerCase();
  if (e.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  return e;
}

function staffCache_() { return CacheService.getScriptCache(); }

function readJson_(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function sha256_(s) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
}

/**
 * flush() ก่อนปลดล็อกเสมอ (เหมือน withLock_ ของแอปผู้สมัคร — KBS-56): Apps Script พักการเขียน Sheet ไว้
 * ถ้าปลดล็อกก่อน คำสั่งถัดไป (มอบหมาย/บันทึกคะแนนจากอีกหน้าจอ) อาจอ่านแถวเก่าแล้วตัดสินใจผิด · flush ล้มก็ยังปลดล็อก
 */
function withStaffLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('ระบบกำลังทำงานหนัก กรุณาลองใหม่อีกครั้ง');
  try {
    return fn();
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

/** ตั้ง Script Property SPREADSHEET_ID แล้วหรือยัง (ระบบเจ้าหน้าที่ไม่ได้ผูกกับ Sheet จึงต้องเปิดด้วย openById) */
function staffSs_() {
  if (!PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')) {
    throw new Error('ระบบเจ้าหน้าที่ยังไม่ได้ตั้งค่า: ให้ผู้ดูแลใส่ Script Property ชื่อ SPREADSHEET_ID (รหัส Google Sheet ของระบบรับสมัคร)');
  }
  return ss_();
}

function truthy_(v) {
  return v === true || /^(true|ใช่|y|yes|1|✓)$/i.test(String(v == null ? '' : v).trim());
}

/**
 * ช่อง "เขตสุขภาพที่ดูแล" → {list: เลขเขต 1–13 เรียงแล้ว, odd: คำที่อ่านไม่ออก} (KBS-83)
 * รับ "4, 5" · "1-3" · "เขต 4 และ 5" · เลขไทย · list ว่าง = ทุกเขต
 */
function staffRegions_(text) {
  var on = {}, odd = [];
  String(text || '').trim().replace(/^(ทุกเขต(สุขภาพ)?|ทั้งหมด)$/, '')
    .replace(/[๐-๙]/g, function (d) { return d.charCodeAt(0) - 0x0E50; })
    .replace(/เขตสุขภาพ|เขต|ที่|และ/g, ' ').replace(/\s*([-–—]|ถึง)\s*/g, '-')
    .split(/[\s,;\/]+/).forEach(function (w) {
      if (!w) return;
      var m = /^(\d+)(?:-(\d+))?$/.exec(w);
      var from = m ? Number(m[1]) : 0, to = m && m[2] ? Number(m[2]) : from;
      if (!QA_REGIONS[from] || !QA_REGIONS[to] || to < from) { odd.push(w); return; }
      for (var r = from; r <= to; r++) on[r] = true;
    });
  return { list: Object.keys(on).map(Number).sort(function (a, b) { return a - b; }), odd: odd };
}

/** รายชื่อเจ้าหน้าที่ทั้งหมดจากแท็บ "เจ้าหน้าที่" — อ่านตามชื่อหัวคอลัมน์ (ผู้ดูแลสลับคอลัมน์ได้) */
function staffList_() {
  var sh = staffSs_().getSheetByName(SHEET_STAFF);
  if (!sh) throw new Error('ไม่พบแท็บ "' + SHEET_STAFF + '" — ' + ADMIN_FIX.tab + ' · ติดตั้งครั้งแรกให้เจ้าของระบบรัน setupStaff');
  var last = sh.getLastRow();
  if (last < 2) return [];
  var width = Math.max(STAFF_COLS.length, sh.getLastColumn());
  var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
  var idx = {};
  STAFF_COLS.forEach(function (c, i) {
    var at = head.indexOf(c[1]);
    idx[c[0]] = at >= 0 ? at : i;
  });
  var rows = sh.getRange(2, 1, last - 1, width).getValues();
  // พิมพ์ "4, 5" หรือ "4-6" แล้ว Google Sheet อาจเก็บเป็นวันที่ → ใช้ข้อความที่ช่องแสดง · อ่านเพิ่มเฉพาะเมื่อเจอ เพราะทุกคำสั่งเรียกฟังก์ชันนี้
  var dated = rows.some(function (r) { return Object.prototype.toString.call(r[idx.regions]) === '[object Date]'; });
  var shown = dated ? sh.getRange(2, idx.regions + 1, last - 1, 1).getDisplayValues() : null;
  return rows.map(function (r, i) {
    var v = function (k) { return String(cellValue_(r[idx[k]]) || '').trim(); };
    var text = { role: v('role'), regions: shown ? shown[i][0] : v('regions'), active: v('active') };
    return {
      email: v('email').toLowerCase(),
      name: v('name'),
      role: STAFF_ROLES[text.role.toLowerCase()] ? text.role.toLowerCase() : (STAFF_ROLE_ALIASES[text.role] || ''),
      regions: staffRegions_(text.regions).list, // [] = ทุกเขต
      active: truthy_(text.active),
      row: i + 2, text: text // เลขแถวและข้อความตามที่พิมพ์ — ใช้ตรวจการพิมพ์ผิดเท่านั้น (StaffCheck.gs) ห้ามส่งไปหน้าเว็บ
    };
  });
}

/** เจ้าหน้าที่ที่ใช้งานอยู่และมีบทบาทถูกต้อง หรือ null */
function findStaff_(email) {
  var list = staffList_();
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (s.email === email) return s.active && s.role ? s : null;
  }
  return null;
}

function publicMe_(s) {
  return { email: s.email, name: s.name, role: s.role, roleLabel: STAFF_ROLES[s.role], regions: s.regions };
}

function otpKey_(e) { return 'otp:' + sha256_(e).slice(0, 40); }
function otpCountKey_(e) { return 'otpn:' + sha256_(e).slice(0, 40); }
function codeHash_(e, code) { return sha256_(e + ':' + code); }

/** รหัส 6 หลักจาก UUID (สุ่มด้วย SecureRandom ของ Google) */
function newCode_() {
  var n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 1000000;
  return ('00000' + n).slice(-6);
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
}

/* ---------------- เพดานรหัสต่อวัน (KBS-46) ---------------- */

/** เพดานจากแท็บ "ตั้งค่า" (จำนวนเต็มตั้งแต่ 1) · ว่างหรือพิมพ์ผิด = ค่าเริ่มต้น */
function codeCap_(key, fallback) {
  var n = Number(String(getSetting_(key, '')).replace(/,/g, '').trim());
  return n >= 1 && Math.floor(n) === n && isFinite(n) ? n : fallback;
}
function codeCaps_() {
  return { each: codeCap_('staffCodesPerEmailDay', OTP_MAX_PER_DAY), all: codeCap_('staffCodesPerDay', OTP_MAX_PER_DAY_ALL) };
}

/**
 * ตัวนับของวันนี้ (เวลากรุงเทพ) {day, n: รวม, by: {แฮชอีเมล 8 ตัว: จำนวน}} — คีย์เดียว ขึ้นวันใหม่เริ่มนับใหม่ ไม่มีของเก่าค้าง
 * ไม่เก็บอีเมล · คนละ ~13 ไบต์ → เพดาน 9 KB ต่อ Script Property พอสำหรับเจ้าหน้าที่ราว 600 คนต่อวัน
 */
function codesToday_() {
  var day = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  var d = readJson_(PropertiesService.getScriptProperties().getProperty(OTP_DAY_PROP));
  return d && d.day === day ? d : { day: day, n: 0, by: {} };
}

/** วันนี้ส่งรหัสให้ใครไม่ได้อีก: ครบเพดานรวม หรือโควตาอีเมลเหลือแค่ส่วนที่กันไว้ (อ่านโควตาไม่ได้ → ลองส่งตามปกติ) */
function codesFull_(caps) {
  if (codesToday_().n >= caps.all) { console.warn('รหัสเจ้าหน้าที่ครบ ' + caps.all + ' ฉบับของวันนี้แล้ว'); return true; }
  var left;
  try { left = MailApp.getRemainingDailyQuota(); } catch (err) { console.warn('mail quota: ' + err); return false; }
  if (left < OTP_MIN_MAIL_QUOTA) console.warn('โควตาอีเมลเหลือ ' + left + ' ฉบับ → หยุดส่งรหัสเจ้าหน้าที่');
  return left < OTP_MIN_MAIL_QUOTA;
}

/* ---------------- ขอรหัส / ยืนยันรหัส ---------------- */

function apiRequestCode(email) {
  var t0 = Date.now();
  var e = staffEmail_(email);
  var cache = staffCache_();
  var caps = codeCaps_();
  var full = false, plan = null;
  try {
    // ตรวจก่อนดูรายชื่อและตรวจทุกอีเมล → ผลไม่ขึ้นกับว่าอีเมลนี้มีสิทธิ์หรือไม่ จึงบอกผู้ขอตรง ๆ ได้
    full = codesFull_(caps);
    // อ่านรายชื่อนอก lock: อีเมลที่ไม่มีสิทธิ์ไม่ต้องเข้าคิว lock และไม่สร้างอะไรในแคช
    var staff = null;
    if (!full) try { staff = findStaff_(e); } catch (err) { console.warn('staff list: ' + err.message); }
    if (staff) plan = withStaffLock_(function () {
      var now = Date.now();
      // ตัวนับรายชั่วโมงเก็บเวลาส่งล่าสุดด้วย และไม่ถูกลบเมื่อผิดครบ 5 ครั้ง → ข้ามระยะรอ 1 นาทีไม่ได้ (ล้างเฉพาะเมื่อใช้รหัสสำเร็จ)
      var cnt = readJson_(cache.get(otpCountKey_(e)));
      if (!cnt || now - cnt.since >= 3600000) cnt = { n: 0, since: now, last: cnt ? cnt.last || 0 : 0 };
      if (now - (cnt.last || 0) < OTP_COOLDOWN_MS) return null; // เพิ่งขอไป รอสักครู่ (ใช้รหัสเดิม)
      if (cnt.n >= OTP_MAX_PER_HOUR) return null;
      var today = codesToday_(), who = sha256_(e).slice(0, 8);
      if (today.n >= caps.all) return null; // เพิ่งเต็มระหว่างรอ lock
      if ((today.by[who] || 0) >= caps.each) { console.warn('รหัสเจ้าหน้าที่: มีอีเมลหนึ่งขอครบ ' + caps.each + ' ฉบับของวันนี้แล้ว'); return null; }
      today.n++;
      today.by[who] = (today.by[who] || 0) + 1;
      PropertiesService.getScriptProperties().setProperty(OTP_DAY_PROP, JSON.stringify(today)); // นับก่อนส่ง: บันทึกไม่ได้ = ไม่ส่ง
      var code = newCode_();
      cache.put(otpKey_(e), JSON.stringify({ h: codeHash_(e, code), exp: now + OTP_TTL_S * 1000, tries: 0 }), OTP_TTL_S);
      cnt.n++;
      cnt.last = now;
      cache.put(otpCountKey_(e), JSON.stringify(cnt), Math.max(1, Math.ceil((cnt.since + 3600000 - now) / 1000)));
      return { code: code };
    });
    if (plan) sendCodeMail_(e, plan.code); // ส่งอีเมลหลังปลดล็อก
  } catch (err) {
    // ระบบไม่ว่าง (lock) เกิดได้เฉพาะอีเมลที่มีสิทธิ์ → ตอบเหมือนปกติ ไม่ให้ใช้แยกรายชื่อได้ (กด "ขอรหัสใหม่" ได้)
    console.warn('request code: ' + err.message);
  } finally {
    padResponse_(t0); // เวลาตอบเท่ากันทุกกรณี (รวมกรณีระบบไม่ว่าง)
  }
  if (full) throw new Error(MSG_CODE_FULL);
  // บอกเพดานต่อวันกับทุกอีเมล: คนที่ขอครบแล้วจะได้รู้ว่าทำไมไม่มีอีเมลเข้า โดยไม่เปิดเผยว่าอีเมลไหนเป็นเจ้าหน้าที่
  return { ok: true, message: MSG_CODE_SENT + ' · ขอได้วันละไม่เกิน ' + caps.each + ' ครั้ง ถ้าไม่ได้รับรหัสให้ติดต่อผู้ดูแล' };
}

/** รอจนครบ OTP_MIN_RESPONSE_MS นับจาก t0 */
function padResponse_(t0) {
  var left = OTP_MIN_RESPONSE_MS - (Date.now() - t0);
  if (left > 0) Utilities.sleep(left);
  else console.warn('ขอรหัสใช้เวลา ' + (Date.now() - t0) + ' ms เกิน OTP_MIN_RESPONSE_MS');
}

function sendCodeMail_(email, code) {
  var title = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570');
  var body = [
    'รหัสเข้าระบบเจ้าหน้าที่ ' + title,
    '',
    '    ' + code,
    '',
    'รหัสนี้ใช้ได้ 10 นาที และใช้ได้ครั้งเดียว',
    'ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร และอย่าส่งรหัสให้ผู้อื่น',
    '',
    title + ' — ' + getSetting_('orgName', '')
  ].join('\n');
  try {
    MailApp.sendEmail(email, '[' + title + '] รหัสเข้าระบบเจ้าหน้าที่', body);
  } catch (err) {
    console.warn('send code mail failed: ' + err); // ไม่แจ้งผู้ใช้ต่างจากปกติ (กันการเดารายชื่อ)
  }
}

function apiVerifyCode(email, code) {
  var e = staffEmail_(email);
  var c = String(code == null ? '' : code).replace(/\s/g, '');
  var cache = staffCache_();
  withStaffLock_(function () {
    var now = Date.now();
    var rec = readJson_(cache.get(otpKey_(e)));
    // ไม่มีระเบียน (ไม่เคยขอ/ไม่มีสิทธิ์/หมดอายุ/ผิดครบแล้ว) → ไม่เขียนอะไรในแคช
    if (!rec || rec.exp <= now || rec.tries >= OTP_MAX_TRIES) { if (rec) cache.remove(otpKey_(e)); throw new Error(MSG_CODE_BAD); }
    if (!/^\d{6}$/.test(c) || rec.h !== codeHash_(e, c)) {
      rec.tries++;
      if (rec.tries >= OTP_MAX_TRIES) cache.remove(otpKey_(e));
      else cache.put(otpKey_(e), JSON.stringify(rec), Math.max(1, Math.ceil((rec.exp - now) / 1000)));
      throw new Error(MSG_CODE_BAD);
    }
    cache.remove(otpKey_(e)); // รหัสใช้ได้ครั้งเดียว
    // ใช้รหัสสำเร็จ = เจ้าของอีเมลตัวจริง → ล้างระยะรอ 1 นาที (ออกจากระบบแล้วเข้าใหม่ได้ทันที) · เพดานรายชั่วโมงยังนับต่อ
    var cnt = readJson_(cache.get(otpCountKey_(e)));
    if (cnt && cnt.last) {
      cnt.last = 0;
      cache.put(otpCountKey_(e), JSON.stringify(cnt), Math.max(1, Math.ceil((cnt.since + 3600000 - now) / 1000)));
    }
  });
  var staff = findStaff_(e);
  if (!staff) throw new Error(MSG_CODE_BAD); // ถูกปิดใช้งานระหว่างนั้น
  var now = Date.now();
  var token = newToken_();
  cache.put('sess:' + token, JSON.stringify({ email: e, iat: now, exp: now + SESSION_MS }), Math.min(CACHE_MAX_S, SESSION_MS / 1000));
  return { token: token, me: publicMe_(staff), expiresAt: now + SESSION_MS };
}

/* ---------------- session + สิทธิ์ ---------------- */

/** เครื่องหมายว่า token นี้ออกจากระบบแล้ว (KBS-42) — อยู่นานเท่า session ที่ยาวที่สุดในแคช */
function revokedKey_(t) { return 'rev:' + t; }

/**
 * ตรวจ session และบทบาท → ข้อมูลเจ้าหน้าที่ (บทบาทล่าสุดจากแท็บ "เจ้าหน้าที่")
 * roles: รายการบทบาทที่อนุญาต (ไม่ส่ง = ทุกบทบาทที่เข้าระบบได้)
 *
 * ต่ออายุ session ด้วยการเขียนกลับ — ถ้าผู้ใช้กดออกจากระบบระหว่างที่คำขอนี้อ่านแท็บ "เจ้าหน้าที่" อยู่
 * การเขียนกลับจะทำให้ token กลับมาใช้ได้ จึงตรวจเครื่องหมายเพิกถอนซ้ำ "หลัง" เขียน (ไม่ถือ lock ระหว่างอ่าน Sheet):
 * ออกจากระบบ = เขียนเครื่องหมายก่อน แล้วลบ session → ไม่ว่าสลับลำดับแบบไหน session ที่เขียนกลับจะถูกลบเสมอ
 */
function requireStaff_(token, roles) {
  var t = String(token || '');
  if (!/^[0-9a-f]{64}$/.test(t)) throw new Error(MSG_SESSION);
  var cache = staffCache_();
  var key = 'sess:' + t;
  var s = readJson_(cache.get(key));
  var now = Date.now();
  if (!s || s.exp <= now || cache.get(revokedKey_(t))) { cache.remove(key); throw new Error(MSG_SESSION); }
  var staff = findStaff_(s.email);
  if (!staff) { cache.remove(key); throw new Error(MSG_SESSION); }
  if (roles && roles.indexOf(staff.role) < 0) throw new Error(MSG_FORBIDDEN);
  cache.put(key, JSON.stringify(s), Math.max(1, Math.min(CACHE_MAX_S, Math.ceil((s.exp - now) / 1000))));
  if (cache.get(revokedKey_(t))) { cache.remove(key); throw new Error(MSG_SESSION); } // ออกจากระบบระหว่างคำขอนี้
  return staff;
}

function apiMe(token) {
  return publicMe_(requireStaff_(token));
}

function apiLogout(token) {
  var t = String(token || '');
  if (/^[0-9a-f]{64}$/.test(t)) {
    var cache = staffCache_();
    // เขียนเครื่องหมายเฉพาะ token ที่มี session จริง — ไม่งั้นใครก็ส่ง token มั่วมาให้แคชเต็มได้ (KBS-41)
    if (cache.get('sess:' + t)) cache.put(revokedKey_(t), '1', CACHE_MAX_S); // เครื่องหมายก่อน แล้วค่อยลบ (ดู requireStaff_)
    cache.remove('sess:' + t);
  }
  return { ok: true };
}

/* ---------------- ตั้งค่าครั้งแรก (เจ้าของสคริปต์รันจาก Apps Script editor) ---------------- */

/**
 * ฟังก์ชันที่รันจาก Apps Script editor ก็เรียกผ่าน google.script.run ได้ จึงยอมให้เฉพาะเจ้าของสคริปต์
 * (ผู้ใช้นิรนามได้อีเมลว่าง) → อีเมลเจ้าของ
 */
function requireOwner_(fnName) {
  var me = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  var owner = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  if (!me || me !== owner) throw new Error(fnName + ' ใช้ได้เฉพาะเจ้าของสคริปต์ โดยรันจากหน้า Apps Script editor');
  return owner;
}

/** สร้างแท็บ "เจ้าหน้าที่" (ถ้ายังไม่มี) และใส่แถวแรกเป็นเจ้าของสคริปต์ บทบาท admin — รันซ้ำได้ ไม่ลบข้อมูลเดิม */
function setupStaff() {
  var owner = requireOwner_('setupStaff');
  var ss = staffSs_();
  var sh = ss.getSheetByName(SHEET_STAFF);
  if (!sh && ss.getSheetByName(SHEET_REVIEWS)) throw tabGone_([SHEET_STAFF]); // ติดตั้งแล้ว แต่รายชื่อถูกลบหรือเปลี่ยนชื่อแท็บ (KBS-88)
  if (!sh) sh = ss.insertSheet(SHEET_STAFF);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, STAFF_COLS.length).setValues([STAFF_COLS.map(function (c) { return c[1]; })])
      .setFontWeight('bold').setBackground('#e6f2ee');
    sh.setFrozenRows(1);
  }
  var added = false;
  if (sh.getLastRow() < 2) {
    sh.appendRow(objToRow_(STAFF_COLS, { email: owner, name: 'ผู้ดูแลระบบ', role: 'admin', regions: '', active: true, note: 'แถวแรก (setupStaff)' }));
    added = true;
  }
  // คอลัมน์เขตสุขภาพ (KBS-83): เปลี่ยนชื่อหัวคอลัมน์เดิม และเก็บเป็นข้อความตามที่พิมพ์ "4-6" จึงไม่กลายเป็นวันที่
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
  var label = STAFF_COLS[colIndex_(STAFF_COLS, 'regions')][1], at = head.indexOf(label);
  if (at < 0) {
    at = head.indexOf(STAFF_OLD_REGIONS_LABEL);
    if (at >= 0) sh.getRange(1, at + 1).setValue(label);
  }
  if (at >= 0) sh.getRange(2, at + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  ensureReviewTabs_(); // แท็บการให้คะแนน / ประวัติ / ขอเอกสารเพิ่ม (ระยะ 2 — KBS-47) ไม่ลบข้อมูลเดิม
  var msg = 'แท็บ "' + SHEET_STAFF + '" พร้อมใช้ · เจ้าหน้าที่ ' + (sh.getLastRow() - 1) + ' คน' + (added ? ' (เพิ่ม ' + owner + ' เป็น admin)' : '');
  console.log(msg);
  return msg;
}
