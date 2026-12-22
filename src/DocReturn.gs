/**
 * ระยะ 2.5 (KBS-51): แอปผู้สมัคร — สถานะพิจารณา + ส่งเอกสารเพิ่มเฉพาะข้อที่ขอ (แผนหัวข้อ 4 D7, 5.1 ข้อ 3–4)
 *
 * อ่านแท็บ "การให้คะแนน" / "ขอเอกสารเพิ่ม" ที่ระบบเจ้าหน้าที่เขียน (ชื่อแท็บ/คอลัมน์อยู่ใน ReviewTabs.gs) — ไม่เพิ่มคอลัมน์ในแท็บใบสมัคร
 *  - สถานะที่ผู้สมัครเห็น (ไม่มีคะแนน): ร่าง → ตรวจเอกสาร → ขอเอกสารเพิ่มเติม (ถ้ามี) → เสร็จสิ้น (กรรมการส่งผลแล้ว)
 *  - ขอเอกสารเพิ่มเติม: แนบไฟล์ได้เฉพาะข้อที่ขอ (แม้ปิดรับสมัครแล้ว) · ลบได้เฉพาะไฟล์ที่เพิ่งแนบหลังการขอ · แก้คำตอบไม่ได้
 *  - กด "ส่งเอกสารเพิ่มเติม" → แถวขอเอกสาร "ส่งกลับแล้ว" + เวลา · แถวการให้คะแนน "รอเอกสารเพิ่ม" → "กำลังให้คะแนน" + updatedAt ใหม่
 *    + ประวัติการให้คะแนน · อีเมลแจ้งกรรมการ (ไม่มีชื่อ/ข้อมูลติดต่อผู้สมัคร)
 * แท็บยังไม่มี (ยังไม่ได้ติดตั้งระบบเจ้าหน้าที่) = คำขอที่ส่งแล้วทุกรายการเป็น "ตรวจเอกสาร" · แอปผู้สมัครไม่สร้างแท็บเหล่านี้เอง
 */

var STAGE_LABEL = { review: 'ตรวจเอกสาร', docs: 'ขอเอกสารเพิ่มเติม', done: 'เสร็จสิ้น' };
var DOC_RETURN_NEW_MSG = 'เจ้าหน้าที่ขอเอกสารรอบใหม่แล้ว กรุณาตรวจรายการที่ขอล่าสุดก่อนกดส่ง';
var DOC_RETURN_NONE_MSG = 'ไม่มีการขอเอกสารเพิ่มที่รอส่งอยู่ (อาจส่งแล้ว หรือเจ้าหน้าที่ยกเลิกการขอแล้ว) กรุณาโหลดหน้าใหม่';

function reviewSheets_() {
  var ss = ss_();
  return { reviews: ss.getSheetByName(SHEET_REVIEWS), docs: ss.getSheetByName(SHEET_DOC_REQ), log: ss.getSheetByName(SHEET_REVIEW_LOG) };
}

/** แท็บเดียวกัน สำหรับขั้นตอนที่รับไฟล์หรือเขียนลงแท็บ: คอลัมน์เลื่อน = หยุดก่อนเขียนผิดช่อง (KBS-88) */
function reviewSheetsToWrite_() {
  var t = reviewSheets_();
  if (t.reviews) checkCols_(t.reviews, REVIEW_COLS);
  if (t.docs) checkCols_(t.docs, DOC_REQ_COLS);
  if (t.log) checkCols_(t.log, REVIEW_LOG_COLS);
  return t;
}

/** แถวการให้คะแนนของคำขอนี้ (เลขซ้ำใช้แถวล่างสุด — ตรงกับระบบเจ้าหน้าที่) หรือ null */
function reviewRowOf_(sh, appId) {
  if (!sh) return null;
  var last = sh.getLastRow();
  if (last < 2) return null;
  var hit = null;
  sh.getRange(2, 1, last - 1, REVIEW_COLS.length).getValues().forEach(function (r, i) {
    var o = rowToObj_(REVIEW_COLS, r);
    if (String(o.appId || '').trim() === appId) hit = { row: i + 2, obj: o };
  });
  return hit;
}

/** สถานะพิจารณาของคำขอที่ส่งแล้วหลายรายการ (อ่านแต่ละแท็บครั้งเดียว) → {appId: 'review'|'docs'|'done'} */
function appStages_(ids) {
  var out = {}, want = {};
  ids.forEach(function (id) { want[id] = true; out[id] = 'review'; });
  if (!ids.length) return out;
  var t = reviewSheets_();
  var done = {};
  if (t.reviews && t.reviews.getLastRow() > 1) {
    var ci = colIndex_(REVIEW_COLS, 'status');
    t.reviews.getRange(2, 1, t.reviews.getLastRow() - 1, ci + 1).getValues().forEach(function (r) {
      var id = String(cellValue_(r[0]) || '').trim();
      if (want[id]) done[id] = reviewStatusKey_(cellValue_(r[ci])) === 'done'; // แถวล่างสุดชนะ
    });
  }
  if (t.docs && t.docs.getLastRow() > 1) {
    var open = {};
    t.docs.getRange(2, 1, t.docs.getLastRow() - 1, DOC_REQ_COLS.length).getValues().forEach(function (r) {
      var o = rowToObj_(DOC_REQ_COLS, r), id = String(o.appId || '').trim();
      if (want[id] && docReqStatusKey_(o.status) === 'open') open[id] = true;
    });
    Object.keys(open).forEach(function (id) { out[id] = 'docs'; });
  }
  Object.keys(done).forEach(function (id) { if (done[id] && out[id] !== 'docs') out[id] = 'done'; });
  return out;
}

/** เติม stage ให้รายการคำขอ (apiLogin) — อ่านแท็บพิจารณาไม่ได้ ไม่ทำให้เข้าระบบไม่ได้ */
function withStages_(apps) {
  var ids = apps.filter(function (a) { return a.status === STATUS_SUBMITTED; }).map(function (a) { return a.id; });
  var st = {};
  try { st = appStages_(ids); } catch (e) { console.warn('อ่านสถานะพิจารณาไม่ได้', e); }
  apps.forEach(function (a) { if (a.status === STATUS_SUBMITTED) a.stage = st[a.id] || 'review'; });
  return apps;
}

/** วันนี้ (กรุงเทพ) yyyy-MM-dd */
function bkkToday_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
}

/** ไฟล์ที่แนบหลังการขอครั้งนี้ ในข้อที่ขอ (ยังไม่ลบ) */
function docReqNewFiles_(appId, req, files) {
  var at = String(req.at || '').slice(0, 19), items = docReqItems_(req.items);
  return (files || filesOf_(appId)).filter(function (f) {
    var up = String(f.uploadedAt || '');
    return items.indexOf(String(f.item)) >= 0 && /^\d{4}-\d{2}-\d{2}T/.test(up) && up.slice(0, 19) > at;
  });
}

/**
 * ข้อมูลพิจารณาสำหรับหน้าคำขอ (apiGetApp) — ไม่มีคะแนน ไม่มีชื่อ/อีเมลกรรมการ
 * {stage, request: {items, message, due, overdue, at} | null, newFiles: [fileId]}
 */
function appReview_(o) {
  if (o.status !== STATUS_SUBMITTED) return { stage: '', request: null, newFiles: [] };
  var t = reviewSheets_();
  // คอลัมน์เลื่อน/สลับ = อ่านผิดช่อง (เช่นอีเมลกรรมการกลายเป็นข้อความถึงผู้สมัคร) → บอกแค่ว่ากำลังพิจารณา (KBS-110 #3)
  if ((t.docs && colsProblem_(t.docs, DOC_REQ_COLS)) || (t.reviews && colsProblem_(t.reviews, REVIEW_COLS))) {
    return { stage: 'review', request: null, newFiles: [] };
  }
  var open = docReqOpen_(docReqRows_(t.docs, o.id));
  if (open) {
    var q = open.obj, due = docReqDay_(q.due);
    return {
      stage: 'docs',
      request: { items: docReqItems_(q.items), message: String(q.message || ''), due: due, overdue: !!due && due < bkkToday_(), at: String(q.at || '') },
      newFiles: docReqNewFiles_(o.id, q).map(function (f) { return f.fileId; })
    };
  }
  var rv = reviewRowOf_(t.reviews, o.id);
  return { stage: rv && reviewStatusKey_(rv.obj.status) === 'done' ? 'done' : 'review', request: null, newFiles: [] };
}

/** แนบไฟล์หลังส่งใบสมัคร: เฉพาะระหว่างขอเอกสารเพิ่ม และเฉพาะช่องของข้อที่ขอ (เรียกในล็อก) */
function docReqUploadCheck_(obj, slot) {
  var open = docReqOpen_(docReqRows_(reviewSheetsToWrite_().docs, obj.id));
  if (!open) throw new Error('คำขอนี้ส่งแล้ว แนบไฟล์เพิ่มไม่ได้');
  if (docReqItems_(open.obj.items).indexOf(String(slot.item)) < 0) {
    throw new Error('แนบไฟล์เพิ่มได้เฉพาะข้อที่ขอ (' + docReqLabels_(docReqItems_(open.obj.items)) + ')');
  }
  if (docReqNewFiles_(obj.id, open.obj).length >= MAX_FILES_PER_REQUEST) {
    throw new Error('รอบนี้แนบไฟล์เพิ่มครบ ' + MAX_FILES_PER_REQUEST + ' ไฟล์แล้ว กรุณาลบไฟล์ที่เพิ่งแนบ หรือรวมหลายหน้าเป็น PDF ไฟล์เดียว');
  }
}

/** ลบไฟล์หลังส่งใบสมัคร: เฉพาะไฟล์ที่เพิ่งแนบหลังการขอ (ไฟล์เดิมลบไม่ได้) — เรียกในล็อก */
function docReqDeleteCheck_(obj, rec) {
  var open = docReqOpen_(docReqRows_(reviewSheetsToWrite_().docs, obj.id));
  if (!open || !docReqNewFiles_(obj.id, open.obj, [rec]).length) throw new Error('คำขอนี้ส่งแล้ว ลบไฟล์เดิมไม่ได้ (ลบได้เฉพาะไฟล์ที่เพิ่งแนบเพิ่ม)');
}

/** เขียนเซลล์เดียว (ข้อความ) — ไม่เขียนทั้งแถว เพราะระบบเจ้าหน้าที่อาจเขียนแถวเดียวกันพร้อมกัน */
function setCell_(sh, row, cols, key, value) {
  wrote_ = true;
  sh.getRange(row, colIndex_(cols, key) + 1).setValue(cellSafe_(value));
}

/** ผู้สมัครกด "ส่งเอกสารเพิ่มเติม" (ทางเข้าสาธารณะ apiDocReturn อยู่ใน Guard.gs) */
function apiDocReturn_(token, id, reqAt) {
  var email = sessionEmail_(token);
  var res = withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status !== STATUS_SUBMITTED) throw new Error('คำขอนี้ยังไม่ได้ส่งใบสมัคร');
    var t = reviewSheetsToWrite_();
    var open = docReqOpen_(docReqRows_(t.docs, id));
    if (!open) throw new Error(DOC_RETURN_NONE_MSG);
    // reqAt = เวลาของรอบที่หน้าเว็บแสดงอยู่: หน้าจอเก่าต้องไม่ปิดรอบใหม่ที่ยังแนบไม่ครบ (KBS-94)
    if (reqAt && String(reqAt) !== String(open.obj.at || '')) throw new Error(DOC_RETURN_NEW_MSG);
    var added = docReqNewFiles_(id, open.obj);
    if (!added.length) throw new Error('ยังไม่ได้แนบไฟล์เพิ่ม — แนบไฟล์ในข้อที่ขออย่างน้อย 1 ไฟล์ก่อนกดส่ง');
    // แถวอาจถูกเรียงใหม่/ยกเลิกไปแล้ว — ตรวจที่แถวจริงก่อนเขียน
    var row = t.docs.getRange(open.row, 1, 1, DOC_REQ_COLS.length).getValues()[0];
    var now = rowToObj_(DOC_REQ_COLS, row);
    if (String(now.appId || '').trim() !== id || docReqStatusKey_(now.status) !== 'open' || String(now.at || '') !== String(open.obj.at || '')) {
      throw new Error(DOC_RETURN_NONE_MSG);
    }
    var at = nowIso_();
    setCell_(t.docs, open.row, DOC_REQ_COLS, 'returnedAt', at);
    setCell_(t.docs, open.row, DOC_REQ_COLS, 'status', DOC_REQ_STATUS.returned);

    var reviewer = '', items = docReqItems_(open.obj.items);
    var rv = reviewRowOf_(t.reviews, id);
    if (rv) {
      reviewer = String(rv.obj.reviewer || '').trim().toLowerCase();
      if (reviewStatusKey_(rv.obj.status) === 'waiting') setCell_(t.reviews, rv.row, REVIEW_COLS, 'status', REVIEW_STATUS.doing);
      setCell_(t.reviews, rv.row, REVIEW_COLS, 'updatedAt', nowIso_(rv.obj.updatedAt)); // หน้าจอกรรมการที่เปิดค้างจะรู้ว่าข้อมูลเปลี่ยน
    }
    if (t.log) {
      t.log.appendRow(objToRow_(REVIEW_LOG_COLS, {
        at: at.slice(0, 19), by: 'ผู้สมัคร', role: 'ผู้สมัคร', appId: id, item: 'ส่งเอกสารเพิ่มกลับ',
        from: DOC_REQ_STATUS.open, to: DOC_REQ_STATUS.returned, reason: 'ไฟล์ใหม่ ' + added.length + ' ไฟล์ · ' + docReqLabels_(items)
      }));
    }
    return { reviewer: reviewer, items: items, added: added, returnedAt: at };
  });
  notifyDocReturn_(id, res); // ส่งอีเมลหลังปลดล็อก
  return { stage: 'review', returnedAt: res.returnedAt };
}

/**
 * กรรมการคนนี้ยังใช้งานอยู่ในแท็บ "เจ้าหน้าที่" หรือไม่ (อ่านอย่างเดียว — แท็บเป็นของระบบเจ้าหน้าที่)
 * ไม่มีแท็บ/อ่านหัวคอลัมน์ไม่ได้ = ถือว่าใช้งานอยู่ (แบบเดิม) · ถูกปิดหรือถูกลบออกจากรายชื่อ = ไม่ใช้งาน (KBS-110 #4)
 */
function docReturnReviewerActive_(email) {
  try {
    var sh = ss_().getSheetByName('เจ้าหน้าที่');
    if (!sh || sh.getLastRow() < 2) return true;
    var width = sh.getLastColumn();
    var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
    var iEmail = head.indexOf('อีเมล'), iActive = head.indexOf('ใช้งานอยู่');
    if (iEmail < 0 || iActive < 0) return true;
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(cellValue_(rows[i][iEmail]) || '').trim().toLowerCase() !== email) continue;
      var v = rows[i][iActive];
      return v === true || /^(true|ใช่|y|yes|1|✓)$/i.test(String(cellValue_(v) == null ? '' : cellValue_(v)).trim());
    }
    return false;
  } catch (err) {
    console.warn('read staff tab failed: ' + err);
    return true;
  }
}

/** อีเมลแจ้งกรรมการ (ไม่มีกรรมการหรือกรรมการถูกปิดการใช้งาน → ผู้ดูแล adminEmails) · ส่งไม่ได้ไม่ทำให้การส่งเอกสารล้ม */
function notifyDocReturn_(id, res) {
  var reviewer = res.reviewer && docReturnReviewerActive_(res.reviewer) ? res.reviewer : '';
  var to = reviewer || adminEmails_().join(',');
  if (!to) return;
  var title = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด');
  var per = {};
  res.added.forEach(function (f) { per[f.item] = (per[f.item] || 0) + 1; });
  var url = String(getSetting_('staffUrl', '')).trim();
  var body = [
    'ผู้สมัครส่งเอกสารเพิ่มเติมแล้ว',
    '',
    'เลขคำขอ: ' + id,
    'ไฟล์ใหม่: ' + res.items.map(function (it) { return docReqLabel_(it) + ' (' + (per[it] || 0) + ' ไฟล์)'; }).join(', '),
    '',
    'ไฟล์ใหม่มีป้าย "ส่งเพิ่ม" ในหน้าให้คะแนน · สถานะกลับเป็น "กำลังให้คะแนน" ส่งผลคะแนนได้แล้ว',
    /^https:\/\//.test(url) ? 'เข้าระบบเจ้าหน้าที่: ' + url : 'เข้าระบบเจ้าหน้าที่ด้วยอีเมลของคุณเพื่อตรวจหลักฐาน',
    '',
    title
  ].join('\n');
  try {
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('โควตาอีเมลวันนี้หมด');
    MailApp.sendEmail(to, '[' + title + '] ผู้สมัครส่งเอกสารเพิ่มแล้ว คำขอ ' + id, body);
  } catch (err) {
    console.warn('send reviewer mail failed: ' + err);
  }
}
