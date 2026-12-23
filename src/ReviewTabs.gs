/**
 * แท็บการพิจารณา — ใช้ร่วมกันระหว่างระบบเจ้าหน้าที่ (เขียน) กับแอปผู้สมัคร (อ่านสถานะ + ส่งเอกสารเพิ่มกลับ — KBS-51)
 * ไฟล์ร่วม: ค่าคงที่และฟังก์ชันอ่านอย่างเดียวเท่านั้น (ห้ามมีฟังก์ชันสาธารณะ — ดู SHARED ใน tools/staff-files.mjs)
 *
 *  - "การให้คะแนน"        1 แถว = คำขอ 1 รายการ (กรรมการ 1 คนต่อคำขอ, D2)
 *  - "ประวัติการให้คะแนน"  1 แถว = การเปลี่ยนแปลง 1 ครั้ง
 *  - "ขอเอกสารเพิ่ม"       1 แถว = การขอเอกสารเพิ่ม 1 ครั้ง (KBS-50)
 *
 * แอปผู้สมัครกับระบบเจ้าหน้าที่เป็นคนละโปรเจกต์ Apps Script — LockService ของแต่ละโปรเจกต์ไม่กันกันเอง
 * ฝั่งผู้สมัครจึงเขียนเฉพาะเซลล์ที่เปลี่ยน และทั้งสองฝั่งถือแท็บ "ขอเอกสารเพิ่ม" เป็นหลักว่ายังรอเอกสารอยู่หรือไม่
 */

var SHEET_REVIEWS = 'การให้คะแนน';
var SHEET_REVIEW_LOG = 'ประวัติการให้คะแนน';
var SHEET_DOC_REQ = 'ขอเอกสารเพิ่ม';

var REVIEW_COLS = [
  ['appId', 'เลขคำขอ'],
  ['reviewer', 'อีเมลกรรมการ'],
  ['assignedAt', 'มอบหมายเมื่อ'],
  ['assignedBy', 'มอบหมายโดย'],
  ['status', 'สถานะ'],
  ['startedAt', 'เริ่มเมื่อ'],
  ['submittedAt', 'ส่งเมื่อ'],
  ['total', 'คะแนนรวม'],
  ['bySection', 'คะแนนรายด้าน'],
  ['gates', 'ผลคุณสมบัติ'],
  ['disqualify', 'ข้อตัดสิทธิ์'],
  ['items', 'คะแนนรายข้อ (JSON)'],
  ['comment', 'ความเห็นรวม'],
  ['adminEditedAt', 'ผู้ดูแลแก้ล่าสุดเมื่อ'],
  ['adminEditedBy', 'ผู้ดูแลแก้ล่าสุดโดย'],
  ['adminItems', 'ข้อที่ผู้ดูแลแก้'],
  ['result', 'ผลรางวัล'],
  ['updatedAt', 'updatedAt']
];
var REVIEW_LOG_COLS = [
  ['at', 'เวลา'],
  ['by', 'อีเมลผู้แก้'],
  ['role', 'บทบาท'],
  ['appId', 'เลขคำขอ'],
  ['item', 'ข้อ'],
  ['from', 'ค่าเดิม'],
  ['to', 'ค่าใหม่'],
  ['reason', 'เหตุผล']
];
var DOC_REQ_COLS = [
  ['appId', 'เลขคำขอ'],
  ['by', 'ขอโดย'],
  ['at', 'ขอเมื่อ'],
  ['items', 'ข้อที่ขอ'],
  ['message', 'ข้อความถึงผู้สมัคร'],
  ['due', 'กำหนดส่ง'],
  ['returnedAt', 'ผู้สมัครส่งกลับเมื่อ'],
  ['status', 'สถานะ']
];
/** ผลตรวจประวัติคดีที่ผู้ดูแลบันทึก (KBS-142) · แอปผู้สมัครอ่านเฉพาะเลขคำขอเพื่อไม่ออกเลขซ้ำกับแถวที่ค้าง */
var SHEET_CASES = 'ตรวจประวัติคดี';
var CASE_COLS = [
  ['appId', 'เลขคำขอ'],
  ['result', 'ผลตรวจ'],
  ['note', 'รายละเอียด'],
  ['by', 'ตรวจโดย'],
  ['at', 'ตรวจเมื่อ']
];

/** สถานะในแท็บ "การให้คะแนน" (เก็บเป็นข้อความไทยให้อ่านใน Sheet ได้) */
var REVIEW_STATUS = { todo: 'ยังไม่เริ่ม', doing: 'กำลังให้คะแนน', waiting: 'รอเอกสารเพิ่ม', done: 'ส่งผลแล้ว', withdraw: 'ขอถอนตัว' };
/** สถานะในแท็บ "ขอเอกสารเพิ่ม" */
var DOC_REQ_STATUS = { open: 'รอผู้สมัคร', returned: 'ส่งกลับแล้ว', cancel: 'ยกเลิก' };

/** สถานะข้อความไทย → key (อ่านไม่ออก = ยังไม่เริ่ม) */
function reviewStatusKey_(v) {
  var s = String(v || '').trim();
  for (var k in REVIEW_STATUS) if (REVIEW_STATUS[k] === s || k === s) return k;
  return 'todo';
}

/** สถานะการขอเอกสาร → key (อ่านไม่ออก = ยังรอผู้สมัคร) */
function docReqStatusKey_(v) {
  var s = String(v || '').trim();
  for (var k in DOC_REQ_STATUS) if (DOC_REQ_STATUS[k] === s || k === s) return k;
  return 'open';
}

/** วัน yyyy-MM-dd จากค่าในเซลล์ (ข้อความ หรือ Date ที่ Sheets แปลงให้) · อ่านไม่ได้ = '' */
function docReqDay_(v) {
  var s = String(cellValue_(v) || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

/** ภาพประกอบการนำเสนอไม่อยู่ในข้อเกณฑ์ใด ใช้รหัสนี้แทนเลขข้อ (= item ของไฟล์ภาพในแท็บ "ไฟล์แนบ") (KBS-111) */
var DOC_REQ_PHOTOS = 'photos';
var DOC_REQ_PHOTOS_LABEL = 'ภาพประกอบการนำเสนอ';

/** เลขข้อที่ขอ (คอลัมน์ "ข้อที่ขอ" เก็บเป็น "2.1, 1.2" · ภาพประกอบ = "photos") */
function docReqItems_(v) {
  return String(cellValue_(v) || '').split(/[\s,]+/).filter(String);
}

/** ชื่อที่คนอ่าน: "ข้อ 2.1" หรือ "ภาพประกอบการนำเสนอ" */
function docReqLabel_(id) {
  return id === DOC_REQ_PHOTOS ? DOC_REQ_PHOTOS_LABEL : 'ข้อ ' + id;
}

/** รวมหลายข้อ: "ข้อ 1.2, 2.1, ภาพประกอบการนำเสนอ" */
function docReqLabels_(items) {
  var nums = items.filter(function (id) { return id !== DOC_REQ_PHOTOS; });
  var out = nums.length ? ['ข้อ ' + nums.join(', ')] : [];
  if (nums.length < items.length) out.push(DOC_REQ_PHOTOS_LABEL);
  return out.join(', ');
}

/** แถวทั้งหมดของคำขอนี้ในแท็บ "ขอเอกสารเพิ่ม" (เรียงตามแถว = ตามเวลาที่ขอ) → [{row, obj}] · ไม่มีแท็บ = [] */
function docReqRows_(sh, appId) {
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var out = [];
  sh.getRange(2, 1, last - 1, DOC_REQ_COLS.length).getValues().forEach(function (r, i) {
    var o = rowToObj_(DOC_REQ_COLS, r);
    if (String(o.appId || '').trim() !== appId) return;
    o.statusKey = docReqStatusKey_(o.status);
    out.push({ row: i + 2, obj: o });
  });
  return out;
}

/** การขอที่ยังรอผู้สมัครอยู่ (ค้างได้ครั้งละ 1 — ถ้ามีหลายแถวใช้แถวล่าสุด) หรือ null */
function docReqOpen_(rows) {
  var open = rows.filter(function (r) { return r.obj.statusKey === 'open'; });
  return open.length ? open[open.length - 1] : null;
}
