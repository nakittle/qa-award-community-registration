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
  for (var i = 0; i < cols.length; i++) o[cols[i][0]] = row[i];
  return o;
}

/** กันสูตร (formula injection): ข้อความที่ขึ้นต้นด้วย = + - @ จะถูกเก็บเป็นข้อความธรรมดา */
function cellSafe_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

function objToRow_(cols, obj) {
  return cols.map(function (c) { return obj[c[0]] === undefined ? '' : cellSafe_(obj[c[0]]); });
}

/** คืน {row, obj} ของใบสมัคร หรือ null */
function findApp_(id) {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return null;
  var hit = sh.getRange(2, 1, last - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!hit) return null;
  var r = hit.getRow();
  var vals = sh.getRange(r, 1, 1, APP_COLS.length).getValues()[0];
  return { row: r, obj: rowToObj_(APP_COLS, vals) };
}

function appsByEmail_(email) {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, APP_COLS.length).getValues();
  var ei = colIndex_(APP_COLS, 'email');
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][ei]).trim().toLowerCase() === email) out.push(rowToObj_(APP_COLS, vals[i]));
  }
  return out;
}

function writeApp_(rowNum, obj) {
  var sh = sheet_(SHEET_APPS);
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

/** {slotKey: [{id,name,sizeKb,url}]} */
function filesMap_(appId) {
  var map = {};
  filesOf_(appId).forEach(function (f) {
    (map[f.slot] = map[f.slot] || []).push({ id: f.fileId, name: f.name, sizeKb: f.sizeKb, url: f.url });
  });
  return map;
}
