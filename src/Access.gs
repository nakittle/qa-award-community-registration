/**
 * ใครเข้าเว็บสมัครได้ (KBS-113)
 * แถว staffOnly ในแท็บ "ตั้งค่า" = TRUE → ก่อนวันเปิดรับ เข้าได้เฉพาะอีเมลที่ใช้งานอยู่ในแท็บ "เจ้าหน้าที่" และอีเมลใน testEmails
 * คนอื่นเห็นเพียงหน้า "ยังไม่เปิดรับสมัคร" · วันเปิดรับเปลี่ยนเป็น FALSE ลิงก์เดิม ไม่ต้อง deploy
 *
 * ลิงก์เว็บแอปเปิดให้ทุกคนเสมอ (Access: Anyone) และใครก็เรียกฟังก์ชัน api* ได้ จึงตรวจที่เซิร์ฟเวอร์ 3 จุด:
 * ขอรหัส · ใส่รหัส · ทุกคำสั่งที่ใช้ session (sessionEmail_ ใน Auth.gs)
 * แยกจาก isOpen (เปิด/ปิดการสร้างและส่งคำขอ): ทีมงานทดสอบได้ครบเมื่อ isOpen = TRUE คู่กับ staffOnly = TRUE
 */

var SITE_OPEN_KEY = 'site:open';
var SITE_OPEN_S = 60; // จำเฉพาะ "เปิดให้ทุกคน" 1 นาที: วันรับสมัครไม่ต้องอ่านแท็บทุกคำสั่ง · สั่งปิดแล้วมีผลภายใน 1 นาที สั่งเปิดมีผลทันที
var SITE_CODE_MIN_MS = 3000; // ขอรหัสตอบไม่เร็วกว่านี้ทุกอีเมล (เท่าระบบเจ้าหน้าที่) กันเดารายชื่อจากเวลาตอบ

var MSG_SITE_CLOSED = 'เว็บสมัครยังไม่เปิดให้บุคคลทั่วไปใช้งาน กรุณากลับมาเมื่อเปิดรับสมัคร';
var MSG_SITE_CODE_BAD = 'รหัสไม่ถูกต้องหรือหมดอายุ กรุณาตรวจรหัสล่าสุดในอีเมล หรือกด "ขอรหัสใหม่"';

/** ตัวทดสอบระบบ (SelfTest.gs) ใช้อีเมลสมมุติ จึงข้ามด่านนี้เฉพาะใน execution ของเมนู */
var siteSelfTest_ = false;

/** ตอนนี้เปิดเฉพาะเจ้าหน้าที่หรือไม่ · อ่านแท็บ "ตั้งค่า" ไม่ได้ → error แบบ "ระบบกำลังทำงานหนัก" ให้หน้าเว็บส่งซ้ำ ไม่ปล่อยผ่าน */
function siteClosed_() {
  if (siteSelfTest_) return false;
  var cache = CacheService.getScriptCache();
  if (cache.get(SITE_OPEN_KEY)) return false;
  getSettings_();
  if (settingsError_) {
    settingsCache_ = null;
    var e = new Error('ระบบกำลังทำงานหนัก กรุณาลองใหม่อีกครั้ง');
    e.busy = true;
    throw e;
  }
  if (siteStaffOnly_()) return true;
  cache.put(SITE_OPEN_KEY, '1', SITE_OPEN_S);
  return false;
}

/** อีเมลใน testEmails (คั่นด้วย , ; หรือเว้นวรรค) */
function testEmails_() {
  return String(getSetting_('testEmails', '')).toLowerCase().split(/[\s,;]+/).filter(String);
}

/** อีเมลนี้เข้าเว็บที่ยังปิดอยู่ได้หรือไม่ */
function siteAllows_(email) {
  return testEmails_().indexOf(email) >= 0 || staffTabActive_(email) === true;
}

/**
 * อีเมลนี้ใช้งานอยู่ในแท็บ "เจ้าหน้าที่" หรือไม่ (อ่านอย่างเดียว ตามชื่อหัวคอลัมน์ — แท็บเป็นของระบบเจ้าหน้าที่)
 * → true / false (ถูกปิดหรือไม่มีชื่อ) / null (ไม่มีแท็บหรือไม่พบหัวคอลัมน์)
 */
function staffTabActive_(email) {
  var t = staffTab_();
  if (!t) return null;
  for (var i = 0; i < t.rows.length; i++) {
    if (t.email(t.rows[i]) === email) return t.active(t.rows[i]);
  }
  return false;
}

/** แท็บ "เจ้าหน้าที่" ตามชื่อหัวคอลัมน์ · ไม่มีแท็บ ไม่มีแถว หรือไม่พบหัวคอลัมน์ "อีเมล"/"ใช้งานอยู่" = null */
function staffTab_() {
  var sh = ss_().getSheetByName('เจ้าหน้าที่');
  if (!sh || sh.getLastRow() < 2) return null;
  var width = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
  var iEmail = head.indexOf('อีเมล'), iActive = head.indexOf('ใช้งานอยู่');
  if (iEmail < 0 || iActive < 0) return null;
  return {
    sh: sh, head: head, rows: sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues(),
    email: function (r) { return String(cellValue_(r[iEmail]) || '').trim().toLowerCase(); },
    active: function (r) {
      var v = r[iActive];
      return v === true || /^(true|ใช่|y|yes|1|✓)$/i.test(String(cellValue_(v) == null ? '' : cellValue_(v)).trim());
    }
  };
}

/**
 * อีเมลกรรมการที่ใช้งานอยู่และระบุว่าดูแลเขตสุขภาพนี้ (KBS-141) — กติกาเดียวกับ regionPlan_ ของระบบเจ้าหน้าที่
 * ผู้ดูแลที่ระบุเขตไว้นับเป็นผู้รับผิดชอบเขตนั้นด้วย (KBS-161) · เว้นช่องเขตว่าง (ทุกเขต) = ไม่ใช่ผู้รับผิดชอบเขต
 */
function regionStaff_(region) {
  var t = staffTab_();
  var iRole = t ? t.head.indexOf('บทบาท') : -1, iRegions = t ? t.head.indexOf('เขตสุขภาพที่ดูแล') : -1;
  if (iRole < 0 || iRegions < 0) return [];
  // "4, 5" ที่ Google Sheet เก็บเป็นวันที่ ต้องอ่านตามที่ช่องแสดง
  var shown = t.sh.getRange(2, iRegions + 1, t.rows.length, 1).getDisplayValues();
  var out = [];
  t.rows.forEach(function (r, i) {
    var email = t.email(r);
    if (!email || out.indexOf(email) >= 0 || !t.active(r)) return;
    if (!/^(reviewer|กรรมการ|admin|ผู้ดูแล|ผู้ดูแลระบบ)$/i.test(String(cellValue_(r[iRole]) || '').trim())) return;
    if (staffRegions_(shown[i][0]).list.indexOf(region) >= 0) out.push(email);
  });
  return out;
}

/** ข้อมูลหน้าเว็บขณะเปิดเฉพาะเจ้าหน้าที่: ชื่อระบบ ช่องทางติดต่อ (ไม่บอกวันเปิดรับ — KBS-115) · ชุดเต็มได้จาก apiLogin หลังเข้าระบบ */
function closedBoot_(page, all) {
  var settings = {};
  ['siteTitle', 'siteSubtitle', 'orgName', 'awardYear', 'logoUrl', 'heroTitle', 'heroTagline',
    'contactAddress', 'contactPhone', 'contactEmail', 'contactLine', 'footerNote'].forEach(function (k) { settings[k] = all[k] || ''; });
  return {
    closed: true,
    page: page === 'apply' ? 'apply' : 'home',
    settings: settings,
    content: {},
    window: { open: false, reason: 'ยังไม่เปิดรับสมัคร' },
    awards: []
  };
}
