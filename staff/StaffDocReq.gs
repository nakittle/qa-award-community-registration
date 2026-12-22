/**
 * ระยะ 2.4 (KBS-50): ขอเอกสารเพิ่มเติม ฝั่งเจ้าหน้าที่ (แผนหัวข้อ 5.1, D6, D7, D12)
 *
 * กรรมการ (ที่ได้รับมอบหมาย) หรือผู้ดูแล เลือกข้อ + ข้อความถึงผู้สมัคร + กำหนดส่ง
 *  → แท็บ "ขอเอกสารเพิ่ม" 1 แถว (สถานะ "รอผู้สมัคร") · แท็บ "การให้คะแนน" สถานะ "รอเอกสารเพิ่ม"
 *  → อีเมลถึงผู้สมัคร (ข้อที่ขอ ข้อความ กำหนดส่ง ลิงก์เข้าระบบ — ไม่มีคะแนน) แสดงตัวอย่างก่อนยืนยัน
 * ขอได้หลายครั้ง แต่ค้างได้ครั้งละ 1 รายการ · เฉพาะก่อนส่งผลคะแนน · เลยกำหนดยังเป็น "รอผู้สมัคร" (ผู้ดูแลตัดสินใจเอง)
 *
 * ข้อตกลงกับแอปผู้สมัคร (งาน 2.5 / KBS-51) — ใช้ Sheet เดียวกัน:
 *  - คำขอที่มีแถว "รอผู้สมัคร" = สถานะที่ผู้สมัครเห็น "ขอเอกสารเพิ่มเติม" แนบไฟล์เพิ่มได้เฉพาะข้อในคอลัมน์ "ข้อที่ขอ"
 *  - ผู้สมัครกดส่งกลับ → แถวนั้น: "ผู้สมัครส่งกลับเมื่อ" = เวลา, สถานะ = "ส่งกลับแล้ว"
 *    และแถวในแท็บ "การให้คะแนน": สถานะ "รอเอกสารเพิ่ม" → "กำลังให้คะแนน", updatedAt = เวลาใหม่ (ให้หน้าจอกรรมการรู้ว่าข้อมูลเปลี่ยน)
 *    แล้วส่งอีเมลแจ้งกรรมการ · ไฟล์ที่อัปโหลดหลังการขอเอกสารครั้งแรกขึ้นป้าย "ส่งเพิ่ม" ในหน้าให้คะแนน (StaffScore.gs)
 */

var DOC_REQ_MESSAGE_MAX = 2000;
var DOC_REQ_DAYS_DEFAULT = 7;   // D12 (รอยืนยัน) — เปลี่ยนได้ในแท็บตั้งค่า key docRequestDays
var DOC_REQ_DAYS_MAX = 60;      // กำหนดส่งไกลสุดนับจากวันนี้

/** วันนี้ (กรุงเทพ) แบบ yyyy-MM-dd */
function docReqToday_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
}

/** จำนวนวันเริ่มต้นให้ผู้สมัครส่งเอกสาร (แท็บตั้งค่า docRequestDays · ค่าแปลก = 7) */
function docReqDefaultDays_() {
  var n = Number(String(getSetting_('docRequestDays', '')).trim());
  return isFinite(n) && n >= 1 && n <= DOC_REQ_DAYS_MAX && Math.floor(n) === n ? n : DOC_REQ_DAYS_DEFAULT;
}

/** ข้อมูลที่ส่งไปหน้าเว็บ (ไม่ส่งอีเมล) — ผู้ดูแลเห็นชื่อผู้ขอทุกคน · กรรมการเห็นชื่อตัวเอง คนอื่นเห็นแค่บทบาท (KBS-74) */
function docReqPublic_(rows, me) {
  var names = {};
  try {
    staffList_().forEach(function (s) {
      var role = STAFF_ROLES[s.role] || 'เจ้าหน้าที่';
      names[s.email] = me.role === 'admin' || s.email === me.email ? s.name || role : role;
    });
  } catch (e) { names = {}; }
  var today = docReqToday_();
  return rows.map(function (r) {
    var o = r.obj, due = dayKey_(String(o.due || ''));
    var by = String(o.by || '').trim().toLowerCase();
    return {
      at: String(o.at || ''), by: names[by] || 'เจ้าหน้าที่', items: String(o.items || '').split(/[\s,]+/).filter(String),
      message: String(o.message || ''), due: due, returnedAt: String(o.returnedAt || ''), status: o.statusKey,
      overdue: o.statusKey === 'open' && !!due && due < today
    };
  });
}

/** เวลาที่ขอเอกสารครั้งแรก — ไฟล์ที่อัปโหลดหลังจากนี้ = "ส่งเพิ่ม" · ไม่เคยขอ = '' */
function docReqFirstAt_(rows) {
  return rows.map(function (r) { return String(r.obj.at || ''); }).filter(String).sort()[0] || '';
}

/** ตรวจคำขอเอกสาร → {items, message, due} หรือโยนข้อความภาษาไทย */
function docReqClean_(award, req) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) throw new Error('ข้อมูลไม่ถูกต้อง');
  var map = reviewItemMap_(award);
  var order = [];
  award.sections.forEach(function (s) { s.items.forEach(function (it) { order.push(it.id); }); });
  if ((award.photos || []).length) order.push(DOC_REQ_PHOTOS); // ภาพประกอบอยู่นอกข้อเกณฑ์ แสดงท้ายรายการ (KBS-111)
  if (!Array.isArray(req.items) || !req.items.length) throw new Error('กรุณาเลือกข้อที่ต้องการเอกสารเพิ่มอย่างน้อย 1 ข้อ');
  if (req.items.length > order.length) throw new Error('ข้อมูลไม่ถูกต้อง');
  var picked = {};
  req.items.forEach(function (id) {
    id = String(id == null ? '' : id);
    if (id === DOC_REQ_PHOTOS && order.indexOf(id) >= 0) { picked[id] = true; return; }
    if (!map[id]) throw new Error('ไม่มีข้อ ' + id.slice(0, 20) + ' ในเกณฑ์ประเภทนี้');
    // ผู้สมัครส่งกลับได้เมื่อแนบไฟล์ใหม่ในข้อที่ขอ — ข้อที่ไม่มีช่องแนบจะค้างจนต้องยกเลิก (KBS-110 #11)
    if (!(map[id].files || []).length) throw new Error('ข้อ ' + id + ' ไม่มีช่องแนบไฟล์ ผู้สมัครส่งเอกสารเพิ่มในข้อนี้ไม่ได้ กรุณาเลือกข้ออื่น หรือแจ้งในข้อความถึงผู้สมัคร');
    picked[id] = true;
  });
  var message = String(req.message == null ? '' : req.message).trim();
  if (!message) throw new Error('กรุณาพิมพ์ข้อความถึงผู้สมัคร (บอกว่าต้องการเอกสารอะไร)');
  if (message.length > DOC_REQ_MESSAGE_MAX) throw new Error('ข้อความยาวเกิน ' + DOC_REQ_MESSAGE_MAX + ' ตัวอักษร');
  var due = String(req.due == null ? '' : req.due).trim();
  var d = /^\d{4}-\d{2}-\d{2}$/.test(due) ? parseSettingDate_(due) : null;
  if (!d || Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd') !== due) throw new Error('กำหนดส่งไม่ถูกต้อง');
  var today = docReqToday_();
  if (due <= today) throw new Error('กำหนดส่งต้องเป็นวันหลังจากวันนี้');
  if (daysBetween_(today, due) > DOC_REQ_DAYS_MAX) throw new Error('กำหนดส่งต้องไม่เกิน ' + DOC_REQ_DAYS_MAX + ' วันนับจากวันนี้');
  return { items: order.filter(function (id) { return picked[id]; }), message: message, due: due };
}

/** วันที่ภาษาไทย เช่น 26 ธันวาคม 2569 */
function docReqThaiDate_(key) {
  var M = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var p = key.split('-');
  return (+p[2]) + ' ' + M[+p[1] - 1] + ' ' + (+p[0] + 543);
}

/** อีเมลถึงผู้สมัคร (ไม่มีคะแนน ไม่มีชื่อกรรมการ) */
function docReqMail_(ax, clean) {
  var map = reviewItemMap_(ax.award);
  var site = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570');
  var url = String(getSetting_('applicantUrl', '') || '').trim();
  var lines = [
    'เรียน ผู้สมัคร',
    '',
    'คณะกรรมการขอเอกสารเพิ่มเติมสำหรับคำขอเลขที่ ' + ax.id + ' (' + ax.award.title + ') ในข้อต่อไปนี้',
    ''
  ];
  clean.items.forEach(function (id) {
    lines.push('- ' + docReqLabel_(id) + (id === DOC_REQ_PHOTOS ?
      ' ที่ขั้น "ข้อมูลผู้สมัคร" (' + ax.award.photos.map(function (p) { return p.label; }).join(' / ') + ') แนบเฉพาะภาพที่ต้องเปลี่ยน เป็นไฟล์ JPG หรือ PNG' :
      ' ' + map[id].title));
  });
  lines.push('', 'ข้อความจากคณะกรรมการ:', clean.message, '',
    'กรุณาส่งเอกสารภายในวันที่ ' + docReqThaiDate_(clean.due),
    '',
    'วิธีส่ง: เข้าระบบรับสมัครด้วยอีเมลนี้ เปิดคำขอ ' + ax.id + ' แนบไฟล์ในข้อที่ขอ แล้วกด "ส่งเอกสารเพิ่มเติม"');
  if (/^https:\/\//.test(url)) lines.push(url);
  lines.push('', 'อีเมลนี้ส่งจากระบบอัตโนมัติ', site);
  return { subject: '[' + site + '] ขอเอกสารเพิ่มเติม คำขอ ' + ax.id, body: lines.join('\n') };
}

/* ---------------- API ---------------- */

/**
 * ขอเอกสารเพิ่ม · preview=true ตรวจข้อมูลแล้วคืนตัวอย่างอีเมล {subject, body} โดยไม่บันทึก/ไม่ส่ง
 * คืน {state, docReqs, mailed, mailError}
 */
function apiDocRequest(token, appId, req, base, preview) {
  var ax = reviewAccess_(token, appId);
  checkCols_(ax.tabs.docs, DOC_REQ_COLS); // ไม่รอรอบตรวจ 5 นาทีของ reviewTabs_: บันทึกผิดช่องแล้วผู้สมัครได้อีเมลแต่ไม่เห็นคำขอในระบบ (KBS-88)
  var clean = docReqClean_(ax.award, req);
  var mail = docReqMail_(ax, clean);
  var check = function (o, rows) {
    if (o.statusKey === 'done') throw new Error('ส่งผลคะแนนแล้ว ขอเอกสารเพิ่มไม่ได้' + (ax.me.role === 'admin' ? ' (ปลดล็อกก่อน)' : ''));
    if (o.statusKey === 'withdraw') throw new Error(ax.me.role === 'admin' ? 'กรรมการขอถอนตัวแล้ว กรุณามอบหมายกรรมการใหม่ก่อน' : 'คุณขอถอนตัวจากคำขอนี้แล้ว');
    var open = rows.filter(function (r) { return r.obj.statusKey === 'open'; })[0];
    if (open) throw new Error('มีการขอเอกสารที่รอผู้สมัครอยู่แล้ว (กำหนดส่ง ' + dayKey_(String(open.obj.due || '')) + ') — ยกเลิกรายการเดิมก่อนจึงขอใหม่ได้');
  };
  if (preview) {
    check(ax.rec.obj, docReqRows_(ax.tabs.docs, ax.id));
    if (!/@/.test(String(ax.app.email || ''))) throw new Error('คำขอนี้ไม่มีอีเมลผู้สมัคร ส่งอีเมลแจ้งไม่ได้ (แจ้งผู้ดูแล)');
    return { subject: mail.subject, body: mail.body };
  }
  var to = String(ax.app.email || '').trim();
  if (!/@/.test(to)) throw new Error('คำขอนี้ไม่มีอีเมลผู้สมัคร ส่งอีเมลแจ้งไม่ได้ (แจ้งผู้ดูแล)');
  var state = withLock_(function () {
    var rec = reviewFresh_(ax, base);
    var o = rec.obj;
    check(o, docReqRows_(ax.tabs.docs, ax.id));
    var now = reviewStamp_(o.updatedAt);
    ax.tabs.docs.appendRow(objToRow_(DOC_REQ_COLS, {
      appId: ax.id, by: ax.me.email, at: staffNow_(), items: clean.items.join(', '), message: clean.message,
      due: clean.due, returnedAt: '', status: DOC_REQ_STATUS.open
    }));
    var prev = o.status;
    o.status = REVIEW_STATUS.waiting;
    if (!o.startedAt) o.startedAt = now;
    o.updatedAt = now;
    var s = reviewWrite_(ax, rec, o, reviewItemsOf_(o));
    reviewLog_(ax.tabs.log, ax.me, ax.id, 'ขอเอกสารเพิ่ม', prev, REVIEW_STATUS.waiting, docReqLabels_(clean.items) + ' · กำหนดส่ง ' + clean.due);
    return reviewState_(ax, o, s);
  });
  var mailError = '';
  try {
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('โควตาอีเมลวันนี้หมด');
    MailApp.sendEmail(to, mail.subject, mail.body);
  } catch (e) {
    mailError = 'บันทึกการขอเอกสารแล้ว แต่ส่งอีเมลถึงผู้สมัครไม่สำเร็จ (' + String(e && e.message || e).slice(0, 120) + ') — แจ้งผู้ดูแลให้ติดต่อผู้สมัคร พร้อมเลขคำขอ ' + ax.id;
    console.warn('doc request mail failed ' + ax.id + ': ' + e);
  }
  return { state: state, docReqs: docReqPublic_(docReqRows_(ax.tabs.docs, ax.id), ax.staff), mailed: !mailError, mailError: mailError };
}

/** ยกเลิกการขอเอกสารที่ค้าง (ต้องมีเหตุผล) → สถานะการให้คะแนนกลับเป็นกำลังให้คะแนน · ไม่ส่งอีเมล */
function apiDocRequestCancel(token, appId, reason, base) {
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  var ax = reviewAccess_(token, appId);
  if (!why) throw new Error('กรุณาใส่เหตุผลที่ยกเลิก');
  checkCols_(ax.tabs.docs, DOC_REQ_COLS);
  var state = withLock_(function () {
    var rec = reviewFresh_(ax, base);
    var o = rec.obj;
    if (o.statusKey === 'withdraw' && ax.me.role !== 'admin') throw new Error('คุณขอถอนตัวจากคำขอนี้แล้ว');
    var open = docReqRows_(ax.tabs.docs, ax.id).filter(function (r) { return r.obj.statusKey === 'open'; });
    if (!open.length) throw new Error('ไม่มีการขอเอกสารที่รอผู้สมัครอยู่');
    open.forEach(function (r) {
      var sh = ax.tabs.docs, row = r.row;
      var now = rowToObj_(DOC_REQ_COLS, sh.getRange(row, 1, 1, DOC_REQ_COLS.length).getValues()[0]);
      if (String(cellValue_(now.appId)).trim() !== ax.id) throw new Error(MSG_REVIEW_CONFLICT);
      // แอปผู้สมัครอยู่คนละโปรเจกต์ lock ไม่กันกัน: อ่านสถานะซ้ำก่อนเขียน ไม่เขียน "ยกเลิก" ทับการส่งกลับ (KBS-110 #7)
      if (docReqStatusKey_(now.status) !== 'open') throw new Error('ผู้สมัครส่งเอกสารกลับแล้วเมื่อสักครู่ กรุณาโหลดข้อมูลล่าสุด');
      sh.getRange(row, DOC_REQ_COLS.length).setValue(DOC_REQ_STATUS.cancel);
    });
    var now = reviewStamp_(o.updatedAt);
    var prev = o.status;
    if (o.statusKey === 'waiting') o.status = REVIEW_STATUS.doing;
    o.updatedAt = now;
    var s = reviewWrite_(ax, rec, o, reviewItemsOf_(o));
    reviewLog_(ax.tabs.log, ax.me, ax.id, 'ยกเลิกขอเอกสารเพิ่ม', prev, o.status, why);
    return reviewState_(ax, o, s);
  });
  return { state: state, docReqs: docReqPublic_(docReqRows_(ax.tabs.docs, ax.id), ax.staff) };
}
