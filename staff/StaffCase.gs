/**
 * ตรวจประวัติคดี (KBS-142): สสจ. ทำหนังสือยืนยันประวัติส่งให้ อย. ผู้ดูแลบันทึกผลที่เมนู "ตรวจประวัติคดี"
 * ข้อที่มี adminCheck ใน Criteria.gs (A 1.6 · B 6 · P/E 1.4 และ 2.1) คิดจากผลนี้ กรรมการให้คะแนนข้อเหล่านี้ไม่ได้
 *
 * แท็บ SHEET_CASES (คอลัมน์อยู่ใน src/ReviewTabs.gs) 1 แถวต่อคำขอ ไม่เก็บในแถวการให้คะแนน เพราะตรวจได้ก่อนมีกรรมการ และเปลี่ยนกรรมการแล้วผลยังอยู่
 * คะแนนรายข้อที่ใช้คิดผลทุกหน้า = คะแนนของกรรมการ + ผลตรวจนี้ (caseMerge_) · ยังไม่ตรวจ = ยังไม่ตัดสินผลและไม่มีอันดับ
 */

/** ผลตรวจ (เก็บเป็นข้อความไทยในแท็บ) · accused มีเฉพาะ P และ E: ข้อ 1.4 ผ่าน แต่ข้อ 2.1 ได้ 0 คะแนน */
var CASE_RESULT = { clean: 'ไม่พบประวัติ', accused: 'เคยถูกกล่าวหาหรือดำเนินคดี', case: 'มีคดีที่ตัดสิทธิ์' };
var CASE_SAVE_MAX = 50;
var CASE_NOTE_MAX = 500;
var CASE_LOG_ITEM = 'ประวัติคดี';

/** → {เลขคำขอ: {row, key, note, by, at}} · ข้อความผลตรวจที่ไม่รู้จัก (พิมพ์เองใน Sheet) = ยังไม่ตรวจ · เลขซ้ำใช้แถวล่างสุด */
function caseRows_(sh) {
  sh = sh || staffSs_().getSheetByName(SHEET_CASES);
  var out = bag_(), last = sh ? sh.getLastRow() : 0;
  if (!last) return out;
  checkCols_(sh, CASE_COLS); // หัวคอลัมน์หาย = หยุด ไม่ใช่อ่านเป็นยังไม่ตรวจ
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, CASE_COLS.length).getValues().forEach(function (r, i) {
    var o = rowToObj_(CASE_COLS, r), id = String(o.appId || '').trim(), text = String(o.result || '').trim();
    if (!id) return;
    var key = Object.keys(CASE_RESULT).filter(function (k) { return CASE_RESULT[k] === text; })[0] || '';
    out[id] = { row: i + 2, key: key, note: String(o.note || ''), by: String(o.by || ''), at: String(cellValue_(o.at) || '') };
  });
  return out;
}

/** รางวัลนี้มีผล "เคยถูกกล่าวหา" ที่ไม่ตัดสิทธิ์ไหม (P, E มีข้อ 2.1 แยกจากข้อ 1.4) */
function caseAccusedOk_(award) {
  return award.sections.some(function (s) { return s.items.some(function (it) { return it.adminCheck && it.type !== 'gate' && !(reviewOption_(it, 'case') || {}).disqualify; }); });
}

/**
 * คะแนนรายข้อที่ใช้คิดผล: ข้อของกรรมการตาม items + ข้อที่ผู้ดูแลตรวจตาม kase (แถวจาก caseRows_)
 * ไม่มี kase หรือยังไม่ตรวจ = ตัดข้อเหล่านั้นออก (ใช้เตรียมค่าที่จะเก็บในแถวการให้คะแนนด้วย)
 */
function caseMerge_(award, items, kase) {
  var out = {}, key = kase && kase.key || '';
  Object.keys(items || {}).forEach(function (id) { out[id] = items[id]; });
  award.sections.forEach(function (s) {
    s.items.forEach(function (it) {
      if (!it.adminCheck) return;
      delete out[it.id];
      if (!key) return;
      out[it.id] = it.type === 'gate' ? { pass: key !== 'case' } : { choice: key === 'clean' ? 'clean' : 'case' };
      if (kase.note) out[it.id].note = kase.note;
    });
  });
  return out;
}

/** เลขข้อที่ผู้ดูแลตรวจของรางวัล เช่น "1.4 และ 2.1" */
function caseItemIds_(award) {
  var ids = [];
  award.sections.forEach(function (s) { s.items.forEach(function (it) { if (it.adminCheck) ids.push(it.id); }); });
  return ids.join(' และ ');
}

/**
 * ทุกคำขอที่ส่งแล้วพร้อมผลตรวจ (ผู้ดูแล) → {apps: [{id, award, product, name, productName, province, region, sent, told, res}], results, items}
 * told: ผู้สมัคร P/E ตอบข้อ 2.1 เองว่าเคยถูกกล่าวหา · res: {key, note, by (ชื่อ), at} หรือ null
 */
function apiCaseList(token) {
  requireStaff_(token, ['admin']);
  var rows = caseRows_(), names = bag_(), told = caseTold_();
  staffList_().forEach(function (s) { names[s.email] = s.name || s.email; });
  var apps = submittedApps_(true).map(function (a) {
    var r = rows[a.id];
    delete a.folder;
    a.told = !!told[a.id];
    a.res = r && r.key ? { key: r.key, note: r.note, by: names[r.by.toLowerCase()] || r.by, at: r.at } : null;
    return a;
  });
  var items = {};
  QA_AWARD_ORDER.forEach(function (k) { items[QA_AWARDS[k].code] = { ids: caseItemIds_(QA_AWARDS[k]), accused: caseAccusedOk_(QA_AWARDS[k]) }; });
  return { apps: apps, results: CASE_RESULT, items: items, max: CASE_SAVE_MAX, generatedAt: Date.now() };
}

/** คำขอที่ผู้สมัครตอบเองว่าเคยถูกกล่าวหา/ดำเนินคดี (ข้อที่ไม่ตัดสิทธิ์) */
function caseTold_() {
  var out = bag_(), sh = sheet_(SHEET_APPS), last = sh.getLastRow();
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, APP_COLS.length).getValues().forEach(function (r) {
    var o = rowToObj_(APP_COLS, r), award = intakeAward_(o);
    if (!o.id || !award || o.status !== STATUS_SUBMITTED || !caseAccusedOk_(award)) return;
    var data = readJson_(o.json), answers = data && typeof data === 'object' && data.answers || {};
    award.sections.forEach(function (s) {
      s.items.forEach(function (it) { if (it.adminCheck && it.type === 'choice' && (answers[it.id] || {}).choice === 'case') out[String(o.id)] = true; });
    });
  });
  return out;
}

/**
 * บันทึกผลตรวจให้หลายคำขอพร้อมกัน (ผู้ดูแล) — list: [{id, saw: เวลาที่ตรวจล่าสุดที่หน้าเว็บเห็น หรือ ''}]
 * result: key ของ CASE_RESULT หรือ '' = ล้างผล · พบประวัติหรือล้างผลต้องมีรายละเอียด
 * → {saved, skipped: [{id, reason}], reopened: [เลขคำขอ], mailErrors: [ข้อความ]} · เปลี่ยนผลเดิมลงแท็บประวัติการให้คะแนน (บันทึกครั้งแรกดูได้จากแท็บนี้เอง)
 * reopened: คำขอที่ส่งผลแล้ว แต่ผลตรวจใหม่ทำให้คะแนนของกรรมการไม่ครบ ระบบเปิดให้ให้คะแนนต่อและแจ้งกรรมการทางอีเมล (KBS-179 ดู caseRefresh_)
 */
function apiCaseSave(token, list, result, note) {
  var me = requireStaff_(token, ['admin']);
  if (!Array.isArray(list) || !list.length) throw new Error('กรุณาเลือกคำขออย่างน้อย 1 รายการ');
  if (list.length > CASE_SAVE_MAX) throw new Error('บันทึกได้ครั้งละไม่เกิน ' + CASE_SAVE_MAX + ' รายการ');
  var key = String(result == null ? '' : result);
  if (key && !Object.prototype.hasOwnProperty.call(CASE_RESULT, key)) throw new Error('กรุณาเลือกผลตรวจ');
  var why = String(note == null ? '' : note).trim();
  if (why.length > CASE_NOTE_MAX) throw new Error('รายละเอียดยาวเกิน ' + CASE_NOTE_MAX + ' ตัวอักษร');
  if (key !== 'clean' && !why) throw new Error(key ? 'กรุณาใส่เลขที่หนังสือหรือรายละเอียดของคดี' : 'กรุณาใส่เหตุผลที่ล้างผลตรวจ');
  var apps = bag_(), seen = bag_();
  submittedApps_().forEach(function (a) { apps[a.id] = a; });
  var out = { saved: 0, skipped: [], reopened: [], mailErrors: [] };
  var reopened = [];
  withLock_(function () {
    var tabs = reviewTabsNow_(), sh = ensureTab_(SHEET_CASES, CASE_COLS), rows = caseRows_(sh), now = staffNow_(), fresh = [], done = [];
    list.forEach(function (x) {
      var id = String(x && x.id || '').trim(), a = apps[id], old = rows[id];
      if (!id || seen[id]) return;
      seen[id] = true;
      var skip = function (why2) { out.skipped.push({ id: id, reason: why2 }); };
      if (!a) return skip('ไม่พบคำขอที่ส่งแล้ว');
      if (key === 'accused' && !caseAccusedOk_(QA_AWARDS[awardIdOf_(a.award)])) return skip('รางวัล ' + a.award + ' ถูกกล่าวหาหรือดำเนินคดีถือว่าตัดสิทธิ์ ให้เลือก "' + CASE_RESULT.case + '"');
      if ((old && old.key ? old.at : '') !== String(x.saw || '')) return skip('มีการบันทึกผลจากหน้าจออื่นแล้ว กรุณาโหลดรายการใหม่');
      if (!key && !(old && old.key)) return skip('ยังไม่มีผลตรวจ');
      var row = objToRow_(CASE_COLS, { appId: id, result: key ? CASE_RESULT[key] : '', note: key ? why : '', by: me.email, at: now });
      if (old) sh.getRange(old.row, 1, 1, CASE_COLS.length).setValues([row]);
      else fresh.push(row);
      if (old && old.key) reviewLog_(tabs.log, me, id, CASE_LOG_ITEM, CASE_RESULT[old.key] + (old.note ? ' · ' + old.note : ''), key ? CASE_RESULT[key] : 'ยังไม่ตรวจ', why);
      done.push({ id: id, award: a.award, kase: { key: key, note: key ? why : '' } });
      out.saved++;
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, CASE_COLS.length).setValues(fresh);
    reopened = caseRefresh_(tabs, done, me);
  });
  progressCacheClear_();
  // อีเมลส่งหลังปล่อยล็อก · ส่งไม่สำเร็จไม่ทำให้ผลที่บันทึกแล้วล้ม หน้าเว็บแสดงให้ผู้ดูแลแจ้งกรรมการเอง
  reopened.forEach(function (r) {
    out.reopened.push(r.id);
    var err = reviewMailReviewer_(r.reviewer, 'ผลตรวจประวัติคดีเปลี่ยน คำขอ ' + r.id + ' กลับมาให้คะแนนต่อ', [
      'ผู้ดูแลแก้ผลตรวจประวัติคดีของคำขอ ' + r.id + ' (' + r.title + ')',
      'ผลคะแนนที่คุณส่งไว้ยังมีข้อที่ไม่ได้ให้คะแนน ' + r.missing + ' ข้อ ระบบจึงเปิดคำขอนี้ให้ให้คะแนนต่อ คะแนนที่ให้ไว้แล้วยังอยู่',
      '',
      'ให้คะแนนข้อที่เหลือให้ครบ แล้วกด "ส่งผลคะแนน" อีกครั้ง'
    ]);
    if (err) out.mailErrors.push(r.id + ': ' + err);
  });
  return out;
}

/** เหตุผลในแท็บประวัติเมื่อระบบปลดล็อกผลคะแนนเพราะผลตรวจประวัติคดีเปลี่ยน (KBS-179) */
var CASE_REOPEN_WHY = 'ผลตรวจประวัติคดีเปลี่ยน คะแนนของกรรมการยังไม่ครบ ระบบเปิดให้ให้คะแนนต่อ';

/**
 * คอลัมน์สรุปในแท็บการให้คะแนนของคำขอที่ส่งผลแล้วต้องตรงกับผลตรวจล่าสุด (คำขออื่นเขียนตอนกรรมการบันทึก)
 * ผลตรวจเดิมทำให้ไม่ผ่านคุณสมบัติ กรรมการจึงส่งผลโดยข้ามข้ออื่นได้ · ผลใหม่ผ่าน = คะแนนไม่ครบ → กลับเป็น "กำลังให้คะแนน"
 * ไม่ปล่อยให้ใบที่คะแนนไม่ครบค้างเป็น "ส่งผลแล้ว" และเข้าหน้านำเสนอ (KBS-179) → [{id, reviewer, title, missing}] ที่ถูกเปิดให้คะแนนต่อ
 */
function caseRefresh_(tabs, done, me) {
  var reopened = [];
  if (!done.length) return reopened;
  var sh = tabs.reviews;
  var rv = reviewRows_(sh).byId, from = colIndex_(REVIEW_COLS, 'total') + 1, iRes = colIndex_(REVIEW_COLS, 'result') + 1;
  checkCols_(sh, REVIEW_COLS);
  var put = function (row, key, v) { sh.getRange(row, colIndex_(REVIEW_COLS, key) + 1).setValue(cellSafe_(v)); };
  done.forEach(function (d) {
    var rec = rv[d.id];
    if (!rec || !rec.obj.reviewer || rec.obj.statusKey !== 'done') return;
    var items, award = QA_AWARDS[awardIdOf_(d.award)], found = findApp_(d.id);
    try { items = reviewItemsOf_(rec.obj); } catch (e) { return; } // เซลล์คะแนนเสีย: หน้าอื่นแจ้งอยู่แล้ว
    var data = found ? readJson_(found.obj.json) : null;
    var sum = reviewSummary_(award, caseMerge_(award, items, d.kase), data && data.applicant && data.applicant.productType);
    var s = reviewCells_(sum);
    sh.getRange(rec.row, from, 1, 4).setValues([[s.total, s.bySection, s.gates, s.disqualify]]);
    sh.getRange(rec.row, iRes).setValue(s.result);
    if (sum.complete) return;
    put(rec.row, 'status', REVIEW_STATUS.doing);
    put(rec.row, 'submittedAt', '');
    put(rec.row, 'updatedAt', reviewStamp_(rec.obj.updatedAt)); // หน้าจอที่เปิดค้างไว้ต้องโหลดใหม่ก่อนแก้
    reviewLog_(tabs.log, me, d.id, 'ปลดล็อก', REVIEW_STATUS.done, REVIEW_STATUS.doing, CASE_REOPEN_WHY);
    reopened.push({ id: d.id, reviewer: rec.obj.reviewer, title: award.title, missing: sum.missing.length });
  });
  return reopened;
}
