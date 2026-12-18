/**
 * ระยะ 2: การให้คะแนน (แผนหัวข้อ 4, 5) — ส่วนที่ 2.1 (KBS-47): แท็บข้อมูล + ผู้ดูแลมอบหมายงาน + งานของฉัน
 *
 * แท็บใหม่ใน Sheet เดิม (สร้างเองเมื่อใช้ครั้งแรก หรือรัน setupStaff):
 *  - "การให้คะแนน"        1 แถว = คำขอ 1 รายการ (กรรมการ 1 คนต่อคำขอ, D2)
 *  - "ประวัติการให้คะแนน"  1 แถว = การเปลี่ยนแปลง 1 ครั้ง (มอบหมาย/เปลี่ยนกรรมการ/แก้คะแนน)
 *  - "ขอเอกสารเพิ่ม"       1 แถว = การขอ 1 ครั้ง (ใช้ในงาน 2.4)
 *
 * ข้อมูลที่ส่งไปหน้าเว็บไม่มีชื่อ ที่อยู่ เบอร์โทร หรืออีเมลของผู้สมัคร — เฉพาะเลขคำขอ ประเภทรางวัล/ผลิตภัณฑ์ จังหวัด
 * แอปผู้สมัครไม่อ่านแท็บเหล่านี้ (สถานะที่ผู้สมัครเห็นทำในงาน 2.5)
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

/** สถานะในแท็บ "การให้คะแนน" (เก็บเป็นข้อความไทยให้อ่านใน Sheet ได้) */
var REVIEW_STATUS = { todo: 'ยังไม่เริ่ม', doing: 'กำลังให้คะแนน', waiting: 'รอเอกสารเพิ่ม', done: 'ส่งผลแล้ว', withdraw: 'ขอถอนตัว' };
var REVIEW_ASSIGN_MAX = 300; // มอบหมายได้ครั้งละไม่เกินนี้ (กันคำขอเดียวใช้เวลานานเกินโควตา)
var REVIEW_REASON_MAX = 500;

/** เวลาปัจจุบันแบบข้อความ (เวลากรุงเทพ) — เก็บใน Sheet เป็นข้อความ ส่งกลับหน้าเว็บได้ */
function staffNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss");
}

/** แท็บตามชื่อ — ถ้ายังไม่มีสร้างพร้อมหัวคอลัมน์ (เรียกภายใน lock หรือจาก setupStaff) */
function ensureTab_(name, cols) {
  var ss = staffSs_();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function (c) { return c[1]; })])
      .setFontWeight('bold').setBackground('#e6f2ee');
    sh.setFrozenRows(1);
  }
  return sh;
}

function ensureReviewTabs_() {
  return {
    reviews: ensureTab_(SHEET_REVIEWS, REVIEW_COLS),
    log: ensureTab_(SHEET_REVIEW_LOG, REVIEW_LOG_COLS),
    docs: ensureTab_(SHEET_DOC_REQ, DOC_REQ_COLS)
  };
}

/** แท็บทั้ง 3 — อ่านอย่างเดียวไม่ต้องถือ lock ถ้ามีครบแล้ว (สร้างครั้งแรกเท่านั้นที่ต้อง lock) */
function reviewTabs_() {
  var ss = staffSs_();
  var r = ss.getSheetByName(SHEET_REVIEWS), l = ss.getSheetByName(SHEET_REVIEW_LOG), d = ss.getSheetByName(SHEET_DOC_REQ);
  if (r && l && d && r.getLastRow() > 0 && l.getLastRow() > 0 && d.getLastRow() > 0) return { reviews: r, log: l, docs: d };
  return withStaffLock_(ensureReviewTabs_);
}

/** สถานะข้อความไทย → key (อ่านไม่ออก = ยังไม่เริ่ม) */
function reviewStatusKey_(v) {
  var s = String(v || '').trim();
  for (var k in REVIEW_STATUS) if (REVIEW_STATUS[k] === s || k === s) return k;
  return 'todo';
}

/**
 * แถวทั้งหมดในแท็บ "การให้คะแนน" → { byId: {appId: {row, obj}}, list: [...] }
 * เลขคำขอซ้ำ (ผู้ดูแลพิมพ์เอง) ใช้แถวล่างสุด · แถวว่างข้าม
 */
function reviewRows_(sh) {
  var out = { byId: bag_(), list: [] };
  var last = sh.getLastRow();
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, REVIEW_COLS.length).getValues().forEach(function (r, i) {
    var o = rowToObj_(REVIEW_COLS, r);
    o.appId = String(o.appId || '').trim();
    if (!o.appId) return;
    o.reviewer = String(o.reviewer || '').trim().toLowerCase();
    o.statusKey = reviewStatusKey_(o.status);
    var rec = { row: i + 2, obj: o };
    out.byId[o.appId] = rec;
    out.list.push(rec);
  });
  return out;
}

function reviewLog_(sh, by, appId, item, from, to, reason) {
  sh.appendRow(objToRow_(REVIEW_LOG_COLS, {
    at: staffNow_(), by: by.email, role: STAFF_ROLES[by.role] || by.role, appId: appId, item: item,
    from: from == null ? '' : String(from), to: to == null ? '' : String(to), reason: reason || ''
  }));
}

/** จำนวนข้อที่กรรมการต้องตรวจในรางวัลนี้ (คุณสมบัติ + ข้อคะแนน) */
function reviewItemCount_(award) {
  var n = 0;
  award.sections.forEach(function (s) { n += s.items.length; });
  return n;
}

/** จำนวนข้อที่กรรมการให้คะแนนแล้ว (จาก JSON รายข้อ — อ่านไม่ได้ = 0) */
function reviewChecked_(json) {
  var o = readJson_(json);
  return o && typeof o === 'object' ? Object.keys(o).length : 0;
}

/** คำขอที่ส่งแล้ว (ไม่อ่านคอลัมน์ข้อมูลผู้สมัครที่ไม่ต้องใช้ และไม่อ่าน JSON) → [{id, award, product, province, sent}] */
function submittedApps_() {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var need = ['id', 'award', 'status', 'submittedAt', 'productType', 'province'];
  var width = 0;
  need.forEach(function (k) { width = Math.max(width, colIndex_(APP_COLS, k) + 1); });
  var cols = APP_COLS.slice(0, width);
  var out = [];
  sh.getRange(2, 1, last - 1, width).getValues().forEach(function (r) {
    var o = rowToObj_(cols, r);
    var award = intakeAward_(o);
    if (!o.id || !award || o.status !== STATUS_SUBMITTED) return;
    var prov = staffProvinceOf_(o.province);
    out.push({
      id: String(o.id), award: award.code, product: intakeProduct_({}, o.productType),
      province: prov, region: prov ? qaRegionOf_(prov) : null, sent: dayKey_(o.submittedAt)
    });
  });
  return out;
}

/* ---------------- ผู้ดูแล: มอบหมายงาน ---------------- */

/**
 * รายการคำขอที่ส่งแล้วพร้อมกรรมการที่ได้รับมอบหมาย + รายชื่อกรรมการ (ผู้ดูแลเท่านั้น)
 * status: none (ยังไม่มอบหมาย) | todo | doing | waiting | done | withdraw
 */
function apiAssignList(token) {
  requireStaff_(token, ['admin']);
  var tabs = reviewTabs_();
  var rv = reviewRows_(tabs.reviews);
  var load = bag_();
  var apps = submittedApps_().map(function (a) {
    var r = rv.byId[a.id];
    var o = r ? r.obj : null;
    if (o && o.reviewer) load[o.reviewer] = (load[o.reviewer] || 0) + 1;
    a.reviewer = o ? o.reviewer : '';
    a.status = o && o.reviewer ? o.statusKey : 'none';
    a.assignedAt = o ? dayKey_(o.assignedAt) : '';
    return a;
  });
  var reviewers = staffList_().filter(function (s) { return s.role === 'reviewer' && s.email; }).map(function (s) {
    return { email: s.email, name: s.name, awards: s.awards, active: s.active, load: load[s.email] || 0 };
  });
  return { apps: apps, reviewers: reviewers, generatedAt: Date.now() };
}

/**
 * มอบหมายคำขอให้กรรมการ 1 คน (ผู้ดูแลเท่านั้น)
 * items: [{id, from}] — from = อีเมลกรรมการที่ผู้ดูแลเห็นตอนเลือก ('' = ยังไม่มอบหมาย)
 *        ถ้าไม่ตรงกับใน Sheet (มีคนมอบหมายจากหน้าจออื่นไปแล้ว) ข้ามรายการนั้น ไม่เขียนทับ
 * reason: บังคับเมื่อเปลี่ยนกรรมการของคำขอที่เริ่มให้คะแนนแล้ว
 * → {assigned, skipped: [{id, reason}]}
 */
function apiAssign(token, items, reviewerEmail, reason) {
  var me = requireStaff_(token, ['admin']);
  if (!Array.isArray(items) || !items.length) throw new Error('กรุณาเลือกคำขออย่างน้อย 1 รายการ');
  if (items.length > REVIEW_ASSIGN_MAX) throw new Error('มอบหมายได้ครั้งละไม่เกิน ' + REVIEW_ASSIGN_MAX + ' รายการ');
  var email = String(reviewerEmail || '').trim().toLowerCase();
  var rev = null;
  staffList_().forEach(function (s) { if (s.email === email && s.role === 'reviewer') rev = s; });
  if (!rev) throw new Error('ไม่พบกรรมการ ' + email + ' ในแท็บ "' + SHEET_STAFF + '"');
  if (!rev.active) throw new Error('กรรมการ ' + email + ' ถูกปิดใช้งานอยู่');
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  var wanted = [];
  var seen = bag_();
  items.forEach(function (it) {
    var id = String(it && it.id || '').trim();
    if (!id || seen[id]) return;
    seen[id] = true;
    wanted.push({ id: id, from: String(it.from == null ? '' : it.from).trim().toLowerCase() });
  });

  var apps = bag_();
  submittedApps_().forEach(function (a) { apps[a.id] = a; });
  var allIds = bag_(); // คำขอทุกสถานะ (แยก "ยังไม่ได้ส่ง" ออกจาก "ไม่พบคำขอ")
  var shApps = sheet_(SHEET_APPS);
  if (shApps.getLastRow() >= 2) shApps.getRange(2, 1, shApps.getLastRow() - 1, 1).getValues().forEach(function (r) { allIds[String(cellValue_(r[0]))] = true; });

  return withStaffLock_(function () {
    var tabs = ensureReviewTabs_();
    var rv = reviewRows_(tabs.reviews);
    var now = staffNow_();
    var out = { assigned: 0, skipped: [] };
    var skip = function (id, msg) { out.skipped.push({ id: id, reason: msg }); };
    // ตรวจทุกรายการก่อนเขียน: ต้องใส่เหตุผลแต่ไม่ได้ใส่ → ไม่เขียนอะไรเลย
    var plan = [];
    wanted.forEach(function (w) {
      var a = apps[w.id];
      if (!a) return skip(w.id, allIds[w.id] ? 'ยังไม่ได้ส่งใบสมัคร' : 'ไม่พบคำขอ');
      if (rev.awards.length && rev.awards.indexOf(a.award) < 0) return skip(w.id, 'กรรมการคนนี้ไม่ได้ดูแลประเภท ' + a.award);
      var cur = rv.byId[w.id];
      var curRev = cur ? cur.obj.reviewer : '';
      if (curRev !== w.from) return skip(w.id, 'มีการมอบหมายจากหน้าจออื่นแล้ว กรุณาโหลดรายการใหม่');
      if (curRev === email) return; // คนเดิม ไม่ต้องทำอะไร
      var st = cur && curRev ? cur.obj.statusKey : 'todo';
      if (st === 'done') return skip(w.id, 'ส่งผลคะแนนแล้ว เปลี่ยนกรรมการไม่ได้');
      plan.push({ id: w.id, cur: cur, curRev: curRev, started: st === 'doing' || st === 'waiting' });
    });
    if (plan.some(function (p) { return p.started; }) && !why) {
      throw new Error('คำขอที่กรรมการเริ่มให้คะแนนแล้ว ต้องใส่เหตุผลที่เปลี่ยนกรรมการ');
    }
    plan.forEach(function (p) {
      var o = p.cur ? p.cur.obj : {};
      var draft = p.cur ? String(o.items || '') : '';
      var next = {};
      REVIEW_COLS.forEach(function (c) { next[c[0]] = ''; });
      next.appId = p.id;
      next.reviewer = email;
      next.assignedAt = now;
      next.assignedBy = me.email;
      next.status = REVIEW_STATUS.todo;
      next.updatedAt = now;
      var row = objToRow_(REVIEW_COLS, next);
      if (p.cur) tabs.reviews.getRange(p.cur.row, 1, 1, REVIEW_COLS.length).setValues([row]);
      else tabs.reviews.appendRow(row);
      reviewLog_(tabs.log, me, p.id, 'กรรมการ', p.curRev, email, why);
      // กรรมการใหม่เริ่มให้คะแนนใหม่ — ร่างของกรรมการเดิมเก็บไว้ในประวัติ ไม่หาย
      if (draft) reviewLog_(tabs.log, me, p.id, 'ร่างคะแนนของกรรมการเดิม', draft.slice(0, 45000), '', why);
      out.assigned++;
    });
    return out;
  });
}

/* ---------------- กรรมการ: งานของฉัน ---------------- */

/**
 * คำขอที่ได้รับมอบหมาย (เฉพาะของผู้เรียก) + วันครบกำหนดส่งผลจากแท็บตั้งค่า reviewDueDate (D8 — ไม่ตั้ง = ไม่แสดง)
 */
function apiMyWork(token) {
  var me = requireStaff_(token, ['reviewer', 'admin']);
  var sh = staffSs_().getSheetByName(SHEET_REVIEWS);
  var rv = sh ? reviewRows_(sh) : { list: [] };
  var mine = rv.list.filter(function (r) { return r.obj.reviewer === me.email; });
  var apps = bag_();
  if (mine.length) submittedApps_().forEach(function (a) { apps[a.id] = a; });
  var items = [];
  mine.forEach(function (r) {
    var o = r.obj, a = apps[o.appId];
    if (!a) return; // คำขอถูกลบ/ยังไม่ส่ง (แถวที่ผู้ดูแลพิมพ์เอง)
    items.push({
      id: o.appId, award: a.award, product: a.product, status: o.statusKey,
      assignedAt: dayKey_(o.assignedAt), startedAt: dayKey_(o.startedAt), submittedAt: dayKey_(o.submittedAt),
      checked: reviewChecked_(o.items), total: reviewItemCount_(QA_AWARDS[awardIdOf_(a.award)])
    });
  });
  var due = reviewDue_();
  return { items: items, due: due.due, daysLeft: due.daysLeft, dueInvalid: due.dueInvalid };
}

/** วันครบกำหนดส่งผลคะแนน (D8) จากแท็บตั้งค่า reviewDueDate → {due: 'yyyy-MM-dd'|null, daysLeft, dueInvalid} */
function reviewDue_() {
  var d = parseSettingDate_(getSetting_('reviewDueDate', ''));
  var due = d ? Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd') : null;
  var today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
  return { due: due, daysLeft: due ? daysBetween_(today, due) : null, dueInvalid: d === null };
}

/** รหัสรางวัล (A/B/P/E) → id ใน QA_AWARDS */
function awardIdOf_(code) {
  for (var i = 0; i < QA_AWARD_ORDER.length; i++) if (QA_AWARDS[QA_AWARD_ORDER[i]].code === code) return QA_AWARD_ORDER[i];
  return null;
}
