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

function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('ระบบยังไม่ได้ตั้งค่า กรุณาให้ผู้ดูแลกดเมนู QA Award > ตั้งค่าระบบ (ครั้งแรก)');
  return active;
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('ไม่พบแท็บ "' + name + '" กรุณาให้ผู้ดูแลกดเมนู QA Award > ตั้งค่าระบบ (ครั้งแรก)');
  return sh;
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
  var last = sh.getLastRow();
  if (last < 2) return null;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(cellValue_(ids[i][0])) === String(id)) {
      var vals = sh.getRange(i + 2, 1, 1, APP_COLS.length).getValues()[0];
      return { row: i + 2, obj: rowToObj_(APP_COLS, vals) };
    }
  }
  return null;
}

/** คำขอของอีเมลนี้ (ไม่อ่านคอลัมน์ JSON ซึ่งใหญ่ — ใช้ทำรายการเท่านั้น) */
function appsByEmail_(email) {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var cols = APP_COLS.slice(0, APP_COLS.length - 1); // ทุกคอลัมน์ยกเว้น json (คอลัมน์สุดท้าย)
  var vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
  var ei = colIndex_(APP_COLS, 'email');
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (String(cellValue_(vals[i][ei])).trim().toLowerCase() === email) out.push(rowToObj_(cols, vals[i]));
  }
  return out;
}

/**
 * เขียนทั้งแถว — ตรวจก่อนว่าแถวนั้นยังเป็นคำขอเดิม (กันผู้ดูแลเรียง/ลบแถวระหว่างนั้นแล้วเขียนทับคนอื่น)
 */
function writeApp_(rowNum, obj) {
  var sh = sheet_(SHEET_APPS);
  if (idAt_(sh, rowNum) !== String(obj.id)) {
    var again = findApp_(obj.id);
    if (!again) throw new Error('ไม่พบคำขอ ' + obj.id + ' ในแท็บใบสมัคร (แถวอาจถูกลบ)');
    rowNum = again.row;
  }
  sh.getRange(rowNum, 1, 1, APP_COLS.length).setValues([objToRow_(APP_COLS, obj)]);
}

function appendApp_(obj) {
  var sh = sheet_(SHEET_APPS);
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

/** {slotKey: [{id,name,sizeKb}]} — ไม่ส่งลิงก์ Drive ไปหน้าเว็บ (ผู้สมัครไม่มีสิทธิ์เปิดไฟล์ของเจ้าของระบบ) */
function filesMap_(appId) {
  var map = {};
  filesOf_(appId).forEach(function (f) {
    (map[f.slot] = map[f.slot] || []).push({ id: f.fileId, name: f.name, sizeKb: f.sizeKb });
  });
  return map;
}
