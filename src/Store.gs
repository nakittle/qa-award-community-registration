/**
 * การอ่าน/เขียน Google Sheet
 * Sheet ผูกกับสคริปต์ (container-bound) — id เก็บใน Script Properties ตอน setup()
 */

var SHEET_APPS = 'ใบสมัคร';
var SHEET_FILES = 'ไฟล์แนบ';
var SHEET_SETTINGS = 'ตั้งค่า';
var SHEET_CONTENT = 'เนื้อหาเว็บ';

var APP_COLS = [
  ['id', 'เลขคำขอ'],
  ['award', 'ประเภทรางวัล'],
  ['status', 'สถานะ'],
  ['email', 'อีเมล'],
  ['createdAt', 'สร้างเมื่อ'],
  ['updatedAt', 'แก้ไขล่าสุด'],
  ['submittedAt', 'ส่งเมื่อ'],
  ['productType', 'ประเภทผลิตภัณฑ์'],
  ['name', 'ชื่อสถานประกอบการ'],
  ['nameEn', 'ชื่อภาษาอังกฤษ'],
  ['chairman', 'ประธาน/ผู้รับอนุญาต'],
  ['address', 'ที่ตั้งสถานที่ผลิต'],
  ['province', 'จังหวัด'],
  ['siteLicense', 'เลขใบอนุญาตสถานที่ผลิต'],
  ['establishedDate', 'วันที่จัดตั้ง'],
  ['productName', 'ผลิตภัณฑ์'],
  ['productRegNo', 'เลขสารบบ/เลขอนุญาต'],
  ['coordinator', 'ผู้ประสานงาน'],
  ['phone', 'โทรศัพท์'],
  ['gates', 'คุณสมบัติ (ผ่าน/ทั้งหมด)'],
  ['scoreLo', 'คะแนนประเมินตนเอง (ต่ำสุด)'],
  ['scoreHi', 'คะแนนประเมินตนเอง (สูงสุด)'],
  ['scoreBySection', 'คะแนนรายด้าน'],
  ['disqualify', 'ข้อที่เข้าข่ายตัดสิทธิ์'],
  ['fileCount', 'จำนวนไฟล์'],
  ['folder', 'โฟลเดอร์ไฟล์'],
  ['json', 'ข้อมูลทั้งหมด (JSON)']
];

var FILE_COLS = [
  ['appId', 'เลขคำขอ'],
  ['item', 'ข้อ'],
  ['slot', 'ช่องไฟล์'],
  ['slotLabel', 'ชื่อหลักฐาน'],
  ['name', 'ชื่อไฟล์'],
  ['sizeKb', 'ขนาด (KB)'],
  ['url', 'ลิงก์'],
  ['fileId', 'fileId'],
  ['uploadedAt', 'อัปโหลดเมื่อ'],
  ['state', 'สถานะ']
];

var STATUS_DRAFT = 'ร่าง';
var STATUS_SUBMITTED = 'ส่งแล้ว';
var STATUS_DELETED = 'ลบแล้ว'; // ผู้สมัครลบแบบร่างเอง: เหลือเลขคำขอ ประเภท อีเมล เวลา ข้อมูลอื่นล้างหมด (KBS-131)

/**
 * Google Sheet ที่เปิดไว้ใช้ตลอดช่วงที่ถือล็อก หรือตลอดช่วงอ่านต่อเนื่องของ sameSheet_ ({ss}) · null = เปิดใหม่ทุกครั้ง (KBS-89)
 */
var lockSs_ = null;

function ss_() {
  if (lockSs_ && lockSs_.ss) return lockSs_.ss;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('ระบบยังไม่ได้ตั้งค่า กรุณาให้ผู้ดูแลกดเมนู QA Award > ตั้งค่าระบบ (ครั้งแรก)');
  if (lockSs_) lockSs_.ss = ss;
  return ss;
}

/**
 * อ่านหลายแท็บติดกันนอกล็อกด้วยการเปิดไฟล์ Sheet ครั้งเดียว (KBS-149: เปิดแต่ละครั้งใช้เวลา และแนบไฟล์ 1 ไฟล์เคยเปิด 4 ครั้งก่อนเข้าคิว)
 * ใช้กับช่วงอ่านสั้น ๆ ที่ไม่มีงานช้าคั่นเท่านั้น · เข้าล็อกระหว่างนั้น withLock_ เปิดไฟล์ใหม่เองตามเดิม
 */
function sameSheet_(fn) {
  if (lockSs_) return fn();
  lockSs_ = {};
  try { return fn(); } finally { lockSs_ = null; }
}

/** คำสั่งนี้เริ่มเขียนข้อมูลแล้ว → ส่งซ้ำเองไม่ได้ (guard_ ล้างค่าตอนเริ่มทุกคำสั่ง — KBS-94) */
var wrote_ = false;

/** รอคิวล็อกได้นานเท่านี้: 14 คนแนบไฟล์แรกพร้อมกันบนระบบจริงต้องรอเกิน 30 วินาที (KBS-89) */
var LOCK_WAIT_MS = 60000;

/** เวลาของล็อกครั้งล่าสุดในคำสั่งนี้ (มิลลิวินาที): รอคิว และถือล็อก — ใช้รายงานเวลาแต่ละช่วง (KBS-149) */
var lockWaitMs_ = 0, lockHeldMs_ = 0;

/**
 * อ่าน-แก้-เขียนแถวเดียวกันพร้อมกันไม่ได้ จึงล็อกเฉพาะช่วงที่อ่าน/เขียน Sheet (งาน Drive/อีเมลทำนอกล็อก)
 * flush() ก่อนปลดล็อกเสมอ: Apps Script พักการเขียน Sheet ไว้ ถ้าปลดล็อกก่อน คำสั่งถัดไปอาจอ่านค่าเก่า (KBS-37, KBS-56)
 * งานในล็อกทำได้ทีละคำสั่ง จึงต้องสั้นที่สุด (KBS-89): อ่านค่าตั้งค่าก่อนเข้าคิว และเปิด Sheet ครั้งเดียว
 * — เปิดหลังได้ล็อกแล้วเท่านั้น ไฟล์ที่เปิดไว้ก่อนอาจยังไม่เห็นแถวที่คนก่อนหน้าเพิ่งเขียน
 */
function withLock_(fn, waitMs) {
  getSettings_();
  var lock = LockService.getScriptLock(), asked = Date.now();
  var got = lock.tryLock(waitMs || LOCK_WAIT_MS), since = Date.now();
  lockWaitMs_ = since - asked;
  lockHeldMs_ = 0;
  if (!got) {
    var full = new Error('ระบบกำลังทำงานหนัก กรุณาลองใหม่อีกครั้ง');
    full.busy = true; // guard_ ดูก่อนว่าคำสั่งนี้เขียนอะไรไปแล้วหรือยัง (KBS-94)
    throw full;
  }
  lockSs_ = {};
  try {
    SpreadsheetApp.flush(); // ทิ้งค่าที่อ่านไว้ก่อนได้ล็อก (KBS-91)
    return fn();
  } finally {
    lockSs_ = null;
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); lockHeldMs_ = Date.now() - since; }
  }
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw adminError_('tab', 'ไม่พบแท็บ "' + name + '" ในระบบ กรุณาแจ้งผู้ดูแลระบบ');
  if (name === SHEET_APPS) checkCols_(sh, APP_COLS);
  if (name === SHEET_FILES) checkCols_(sh, FILE_COLS);
  return sh;
}

/** แท็บที่ตรวจคอลัมน์แล้วในการเรียกครั้งนี้ (Apps Script เริ่มตัวแปรใหม่ทุกครั้งที่หน้าเว็บเรียก) */
var tabChecked_ = {};

/**
 * แถวหัวคอลัมน์หาย หรือมีคนแทรก ลบ สลับคอลัมน์ → หยุดก่อนอ่านหรือเขียน (KBS-88)
 * ระบบอ่านและเขียนตามตำแหน่งคอลัมน์ ถ้าทำงานต่อ ผู้สมัครจะเห็นฟอร์มว่าง และข้อมูลที่บันทึกช่วงนั้นหายเมื่อแก้คอลัมน์กลับ
 */
function checkCols_(sh, cols) {
  var name = sh.getName();
  if (tabChecked_[name]) return;
  var p = colsProblem_(sh, cols);
  if (p) throw adminError_(p.kind, 'ระบบหยุดชั่วคราวเพื่อไม่ให้ข้อมูลเสียหาย กรุณาแจ้งผู้ดูแลระบบ: แท็บ "' + name + '" ' + p.text);
  tabChecked_[name] = true;
}

/**
 * หัวคอลัมน์ที่ทำให้อ่านหรือเขียนผิดแถวผิดช่อง → {kind (คีย์ของ ADMIN_FIX), text} · null = ใช้ได้
 * เปลี่ยนแค่ชื่อหัวบางคอลัมน์ หรือเพิ่มคอลัมน์ต่อท้าย ถือว่าใช้ได้
 */
function colsProblem_(sh, cols) {
  var want = cols.map(function (c) { return c[1]; });
  var got = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(function (v) { return String(cellValue_(v)).trim(); });
  if (want.every(function (w) { return got.indexOf(w) < 0; })) return { kind: 'header', text: 'ไม่มีแถวหัวคอลัมน์' };
  for (var i = 0; i < want.length; i++) {
    if (got[i] === want[i]) continue;
    if (!got[i] || want.indexOf(got[i]) >= 0 || got.indexOf(want[i]) >= 0) return { kind: 'columns', text: 'คอลัมน์ที่ ' + (i + 1) + ' ควรเป็น "' + want[i] + '"' };
  }
  return null;
}

/** วิธีแก้สำหรับผู้ดูแล เมื่อ Sheet หรือ Drive ถูกแก้ด้วยมือ (kind ของ adminError_) */
var ADMIN_FIX = {
  tab: 'แท็บถูกลบหรือเปลี่ยนชื่อ ให้เปลี่ยนชื่อแท็บกลับเป็นชื่อเดิม กดเลิกทำ (Ctrl+Z) หรือคัดลอกแท็บเดิมจากเมนู ไฟล์ > ประวัติเวอร์ชัน',
  header: 'แถวที่ 1 ต้องเป็นหัวคอลัมน์ ให้กดเลิกทำ (Ctrl+Z) หรือแทรกแถวบนสุดแล้วคัดลอกหัวคอลัมน์เดิมจากเมนู ไฟล์ > ประวัติเวอร์ชัน · ถ้าว่างทั้งแท็บ ให้กดเมนู QA Award > ตั้งค่าระบบ (ครั้งแรก)',
  columns: 'ถ้ามีคอลัมน์แทรกเข้ามาให้ลบคอลัมน์นั้น ถ้าคอลัมน์หายหรือสลับกันให้กดเลิกทำ (Ctrl+Z) หรือคัดลอกคอลัมน์เดิมจากเมนู ไฟล์ > ประวัติเวอร์ชัน · อย่าพิมพ์หัวคอลัมน์ทับ เพราะข้อมูลในแถวจะยังเลื่อนอยู่',
  trash: 'เปิด Google Drive ด้วยบัญชีเจ้าของระบบ ไปที่ถังขยะ คลิกขวาที่โฟลเดอร์หรือไฟล์แล้วเลือก "กู้คืน" ก่อนครบ 30 วัน (ครบแล้ว Drive ลบถาวร)',
  data: 'เปิด Google Sheet เมนู ไฟล์ > ประวัติเวอร์ชัน แล้วคัดลอกค่าเดิมของเซลล์ในแท็บ "ใบสมัคร" คอลัมน์ "ข้อมูลทั้งหมด (JSON)" ของคำขอนี้กลับมา'
};

/** ข้อผิดพลาดที่ผู้ดูแลต้องแก้เองใน Sheet หรือ Drive · แอปผู้สมัครส่งอีเมลบอกผู้ดูแลตาม kind (Guard.gs) */
function adminError_(kind, msg) {
  var err = new Error(msg);
  err.adminAlert = kind;
  return err;
}

function colIndex_(cols, key) {
  for (var i = 0; i < cols.length; i++) if (cols[i][0] === key) return i;
  throw new Error('unknown column ' + key);
}

function rowToObj_(cols, row) {
  var o = {};
  for (var i = 0; i < cols.length; i++) o[cols[i][0]] = cellValue_(row[i]);
  return o;
}

/**
 * ข้อความทุกค่าเก็บเป็น "ข้อความ" เสมอ (ใส่ ' นำหน้า — Sheets ไม่แสดง ' นี้)
 *  - กันสูตร (formula injection) เช่น =IMPORTXML(...)
 *  - กัน Sheets แปลงค่าเอง เช่น 0812345678 → 812345678, 6/6 → วันที่, 2010-05-01 → Date
 *    (Date ที่หลุดกลับไปหน้าเว็บทำให้ google.script.run คืนค่า null)
 */
function cellSafe_(v) {
  return typeof v === 'string' && v !== '' ? "'" + v : v;
}

/**
 * ค่าที่อ่านจากเซลล์
 *  - Date (เช่น ผู้ดูแลพิมพ์วันที่เอง) → ข้อความ เพื่อให้ส่งกลับหน้าเว็บได้
 *  - ถ้าคอลัมน์ถูกตั้งรูปแบบ "ข้อความธรรมดา" Sheets จะเก็บ ' ไว้จริง → ตัดออกหนึ่งตัว เพื่อให้ค่าคงที่ทั้งสองกรณี
 */
function cellValue_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss");
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);
  return v;
}

function objToRow_(cols, obj) {
  return cols.map(function (c) { return obj[c[0]] === undefined ? '' : cellSafe_(obj[c[0]]); });
}

function idAt_(sh, r) {
  return String(cellValue_(sh.getRange(r, 1).getValue()));
}

/** คืน {row, obj} ของใบสมัคร หรือ null */
function findApp_(id) {
  var sh = sheet_(SHEET_APPS);
  // อ่านเลขคำขอก่อนแล้วจึงอ่านทั้งแถว: ถ้ามีคนเรียง Sheet ระหว่างนั้น แถวเดิมอาจเป็นของคนอื่น → ตรวจเลขซ้ำแล้วหาใหม่ (KBS-110 #1)
  for (var attempt = 0; attempt < 3; attempt++) {
    var last = sh.getLastRow();
    if (last < 2) return null;
    var ids = sh.getRange(2, 1, last - 1, 1).getValues(), row = 0;
    for (var i = 0; i < ids.length; i++) {
      if (String(cellValue_(ids[i][0])) === String(id)) { row = i + 2; break; }
    }
    if (!row) return null;
    var obj = rowToObj_(APP_COLS, sh.getRange(row, 1, 1, APP_COLS.length).getValues()[0]);
    if (String(obj.id) === String(id)) return { row: row, obj: obj };
  }
  throw new Error('แท็บใบสมัครกำลังถูกแก้ไข กรุณาลองใหม่อีกครั้ง');
}

/**
 * แถวใบสมัครโดยไม่อ่านคอลัมน์ JSON (ใหญ่ได้ถึง 45,000 ตัวอักษร) → {row, obj} หรือ null (KBS-149)
 * hintRow = แถวที่เพิ่งพบคำขอนี้: ยังเป็นคำขอเดิมก็ไม่ต้องอ่านเลขคำขอทั้งคอลัมน์ · ไม่ใช่แล้ว (มีคนเรียงหรือลบแถว) ไล่หาใหม่
 */
function findAppLight_(id, hintRow) {
  var sh = sheet_(SHEET_APPS), cols = APP_COLS.slice(0, APP_COLS.length - 1);
  function at(row) {
    var obj = rowToObj_(cols, sh.getRange(row, 1, 1, cols.length).getValues()[0]);
    return String(obj.id) === String(id) ? { row: row, obj: obj } : null;
  }
  var hit = null;
  if (hintRow >= 2) {
    try { hit = at(hintRow); } catch (e) { hit = null; } // แถวเลยท้ายแท็บ (แถวถูกลบ)
    if (hit) return hit;
  }
  for (var attempt = 0; attempt < 3; attempt++) {
    var last = sh.getLastRow();
    if (last < 2) return null;
    var ids = sh.getRange(2, 1, last - 1, 1).getValues(), row = 0;
    for (var i = 0; i < ids.length; i++) {
      if (String(cellValue_(ids[i][0])) === String(id)) { row = i + 2; break; }
    }
    if (!row) return null;
    hit = at(row);
    if (hit) return hit;
  }
  throw new Error('แท็บใบสมัครกำลังถูกแก้ไข กรุณาลองใหม่อีกครั้ง');
}

/**
 * คำขอของอีเมลนี้ (ไม่อ่านคอลัมน์ JSON ซึ่งใหญ่ — ใช้ทำรายการเท่านั้น) · withDeleted = รวมแบบร่างที่ผู้สมัครลบแล้ว
 * แต่ละรายการมี row = แถวในแท็บตอนที่อ่าน (ใช้เป็น hintRow ของ findAppLight_)
 */
function appsByEmail_(email, withDeleted) {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var cols = APP_COLS.slice(0, APP_COLS.length - 1); // ทุกคอลัมน์ยกเว้น json (คอลัมน์สุดท้าย)
  var vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
  var ei = colIndex_(APP_COLS, 'email'), si = colIndex_(APP_COLS, 'status');
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (String(cellValue_(vals[i][ei])).trim().toLowerCase() !== email) continue;
    if (withDeleted || cellValue_(vals[i][si]) !== STATUS_DELETED) {
      var o = rowToObj_(cols, vals[i]);
      o.row = i + 2;
      out.push(o);
    }
  }
  return out;
}

/** ค่าของคีย์ที่ obj มีเอง — ใช้เมื่อคีย์มาจากผู้ใช้ จึงไม่รับชื่อที่ JavaScript มีให้ทุก object เช่น "constructor" (KBS-73) */
function own_(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/** นามสกุลที่แต่ละชนิดไฟล์มีได้ (ตัวแรก = ตัวที่ใช้เติม) — รูปที่ตั้งนามสกุลสลับกันเปิดได้ตามปกติ */
var FILE_EXTS = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg', 'png'],
  'image/png': ['png', 'jpg', 'jpeg'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/msword': ['doc'],
  'application/illustrator': ['ai'], // AI_MIME (KBS-126)
  'application/postscript': ['ai'], // Drive อาจบอกชนิดของ .ai เป็นตัวนี้
  'application/vnd.ms-excel': ['xls'],
  'application/vnd.ms-powerpoint': ['ppt']
};
var FILE_NAME_MAX = 120;
var AI_MIME = 'application/illustrator'; // ไฟล์ Illustrator (.ai) — KBS-126

/** มี "%PDF-" ภายใน 1024 ไบต์แรกไหม (มาตรฐานยอมให้มีข้อมูลนำหน้า) · ไบต์ของ Apps Script มีเครื่องหมาย จึง & 0xff */
function hasPdfHead_(bytes) {
  var n = Math.min(bytes.length - 4, 1024);
  for (var i = 0; i < n; i++) {
    if ((bytes[i] & 0xff) === 0x25 && (bytes[i + 1] & 0xff) === 0x50 && (bytes[i + 2] & 0xff) === 0x44 &&
      (bytes[i + 3] & 0xff) === 0x46 && (bytes[i + 4] & 0xff) === 0x2d) return true;
  }
  return false;
}

/** ชนิดที่ส่งให้หน้าเว็บ: .ai ที่ฝัง PDF ไว้ (ค่าปกติของ Illustrator) แสดงด้วยตัวแสดง PDF ได้เลย (KBS-126) */
function webMime_(mime, bytes) {
  return (mime === AI_MIME || mime === 'application/postscript') && hasPdfHead_(bytes) ? 'application/pdf' : mime;
}

/**
 * ชื่อไฟล์ที่เจ้าหน้าที่ดาวน์โหลดไปเปิดได้ปลอดภัย (KBS-73): นามสกุลตรงกับชนิดไฟล์ที่ตรวจจากเนื้อไฟล์เสมอ
 * เช่น certificate.hta ที่มีเนื้อ PDF → certificate.hta.pdf (เปิดด้วยโปรแกรมอ่าน PDF ไม่ใช่รันเป็นโปรแกรม)
 * ตัดอักขระซ่อน/กลับทิศข้อความที่ทำให้เห็นนามสกุลผิดจากจริง · ชื่อยาวตัดที่ตัวชื่อ ไม่ตัดนามสกุล
 * ชนิดที่ไม่รู้จัก (เช่น ผู้ดูแลวางไฟล์ใน Drive เอง): นามสกุลเอกสาร/รูปคงไว้ นอกนั้นเติม .bin
 */
function safeFileName_(name, mime) {
  var s = String(name == null ? '' : name).slice(0, 1000)
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[\\/:*?"<>|#%\u0000-\u001f\u007f-\u009f]/g, '_')
    .replace(/[\s.]+$/, '');
  var exts = own_(FILE_EXTS, mime);
  if (!exts) exts = Object.keys(FILE_EXTS).reduce(function (all, m) { return all.concat(FILE_EXTS[m]); }, ['bin']);
  var m = /^(.*)\.([a-z0-9]+)$/i.exec(s);
  var ok = !!m && exts.indexOf(m[2].toLowerCase()) >= 0;
  var base = (ok ? m[1] : s).trim() || 'file', ext = ok ? m[2] : exts[0];
  return base.slice(0, FILE_NAME_MAX - ext.length - 1) + '.' + ext;
}

/**
 * เขียนทั้งแถว — ตรวจก่อนว่าแถวนั้นยังเป็นคำขอเดิม (กันผู้ดูแลเรียง/ลบแถวระหว่างนั้นแล้วเขียนทับคนอื่น)
 */
function writeApp_(rowNum, obj) {
  var sh = sheet_(SHEET_APPS);
  if (idAt_(sh, rowNum) !== String(obj.id)) {
    var again = findApp_(obj.id);
    if (!again) throw new Error('ไม่พบใบสมัคร ' + obj.id + ' ในแท็บใบสมัคร (แถวอาจถูกลบ)');
    rowNum = again.row;
  }
  wrote_ = true;
  sh.getRange(rowNum, 1, 1, APP_COLS.length).setValues([objToRow_(APP_COLS, obj)]);
}

/**
 * เขียนช่องเดียวของใบสมัคร (KBS-149: แนบไฟล์เปลี่ยนแค่จำนวนไฟล์ ไม่ต้องเขียนทั้งแถวซึ่งมีคอลัมน์ JSON)
 * ตรวจเลขคำขอที่แถวก่อนเขียนเหมือน writeApp_
 */
function writeAppCell_(rowNum, id, key, value) {
  var sh = sheet_(SHEET_APPS);
  if (idAt_(sh, rowNum) !== String(id)) {
    var again = findAppLight_(id);
    if (!again) throw new Error('ไม่พบใบสมัคร ' + id + ' ในแท็บใบสมัคร (แถวอาจถูกลบ)');
    rowNum = again.row;
  }
  wrote_ = true;
  sh.getRange(rowNum, colIndex_(APP_COLS, key) + 1).setValue(cellSafe_(value));
}

function appendApp_(obj) {
  var sh = sheet_(SHEET_APPS);
  wrote_ = true;
  sh.appendRow(objToRow_(APP_COLS, obj));
  return sh.getLastRow();
}

function filesOf_(appId) {
  var sh = sheet_(SHEET_FILES);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, FILE_COLS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var o = rowToObj_(FILE_COLS, vals[i]);
    if (String(o.appId) === String(appId) && o.state !== 'ลบแล้ว') {
      o.row = i + 2;
      out.push(o);
    }
  }
  return out;
}

/** ทำเครื่องหมายลบในแท็บไฟล์แนบ — ตรวจ fileId ที่แถวก่อนเขียน */
function markFileDeleted_(rec) {
  var sh = sheet_(SHEET_FILES);
  var fc = colIndex_(FILE_COLS, 'fileId') + 1, sc = colIndex_(FILE_COLS, 'state') + 1;
  var row = rec.row;
  if (String(cellValue_(sh.getRange(row, fc).getValue())) !== String(rec.fileId)) {
    var again = filesOf_(rec.appId).filter(function (f) { return f.fileId === rec.fileId; })[0];
    if (!again) throw new Error('ไม่พบไฟล์');
    row = again.row;
  }
  sh.getRange(row, sc).setValue(cellSafe_('ลบแล้ว'));
}

/** ทำเครื่องหมายลบทุกไฟล์ของคำขอในคำสั่งเดียว (เรียกในล็อก) */
function markAllFilesDeleted_(appId) {
  var recs = filesOf_(appId), col = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.charAt(colIndex_(FILE_COLS, 'state'));
  if (recs.length) sheet_(SHEET_FILES).getRangeList(recs.map(function (f) { return col + f.row; })).setValue(cellSafe_('ลบแล้ว'));
}

/** {slotKey: [{id,name,sizeKb}]} — ไม่ส่งลิงก์ Drive ไปหน้าเว็บ (ผู้สมัครไม่มีสิทธิ์เปิดไฟล์ของเจ้าของระบบ) */
function filesMap_(appId) {
  var map = {};
  filesOf_(appId).forEach(function (f) {
    (map[f.slot] = map[f.slot] || []).push({ id: f.fileId, name: f.name, sizeKb: f.sizeKb });
  });
  return map;
}
