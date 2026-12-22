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
  var sh = ss_().getSheetByName('เจ้าหน้าที่');
  if (!sh || sh.getLastRow() < 2) return null;
  var width = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
  var iEmail = head.indexOf('อีเมล'), iActive = head.indexOf('ใช้งานอยู่');
  if (iEmail < 0 || iActive < 0) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(cellValue_(rows[i][iEmail]) || '').trim().toLowerCase() !== email) continue;
    var v = rows[i][iActive];
    return v === true || /^(true|ใช่|y|yes|1|✓)$/i.test(String(cellValue_(v) == null ? '' : cellValue_(v)).trim());
  }
  return false;
}

/** ข้อมูลหน้าเว็บขณะเปิดเฉพาะเจ้าหน้าที่: ชื่อระบบ ช่องทางติดต่อ วันเปิดรับ · ชุดเต็มได้จาก apiLogin หลังเข้าระบบ */
function closedBoot_(page, all) {
  var settings = {};
  ['siteTitle', 'siteSubtitle', 'orgName', 'awardYear', 'logoUrl', 'heroTitle', 'heroTagline',
    'contactAddress', 'contactPhone', 'contactEmail', 'contactLine', 'footerNote'].forEach(function (k) { settings[k] = all[k] || ''; });
  var open = openDateMs_();
  return {
    closed: true,
    page: page === 'apply' ? 'apply' : 'home',
    settings: settings,
    opens: open && open > Date.now() ? Utilities.formatDate(new Date(open), 'Asia/Bangkok', 'yyyy-MM-dd') : '', // วันผ่านไปแล้วไม่แสดง
    content: {},
    window: { open: false, reason: 'ยังไม่เปิดรับสมัคร' },
    awards: []
  };
}
