/**
 * ระยะ 3 (KBS-30): Dashboard ติดตามการให้คะแนน (แผนหัวข้อ 6.2, 8.6, 8.8) + ส่งออกผล
 *
 * สิทธิ์ (ตรวจฝั่งเซิร์ฟเวอร์ทุกครั้ง — หน้าเว็บได้เฉพาะข้อมูลที่บทบาทนั้นเห็นได้):
 *  - ผู้ดูแล (admin)    ทุกส่วน: รายกรรมการ รอเอกสารเพิ่ม ใกล้เส้นรางวัล ประเมินตนเองเทียบกรรมการ ข้อที่ถูกลดคะแนน ผลเบื้องต้น ความเคลื่อนไหว · ส่งออก
 *  - ผู้บริหาร (viewer) ตัวเลขรวม ความคืบหน้า ผลวิเคราะห์ และผลเบื้องต้น — ไม่มีกรรมการรายคน/รายการรอเอกสาร/ความเคลื่อนไหว
 *                       ชื่อสถานประกอบการเห็นเฉพาะคำขอที่ส่งผลคะแนนแล้ว (D9 — รายคำขอ)
 *                       คำขอที่ยังไม่เสร็จสิ้นส่งแค่ ประเภทรางวัล/ผลิตภัณฑ์/จังหวัด/สถานะ (ไว้นับและกรอง)
 *  - กรรมการ (reviewer) เฉพาะคำขอที่ได้รับมอบหมาย: ตัวเลข ความคืบหน้า และเอกสารที่ขอ — ไม่มีคะแนน/อันดับของคำขออื่น
 * ไม่มีอีเมล เบอร์โทร ที่อยู่ของผู้สมัครในข้อมูลที่ส่งไปหน้าเว็บหรือไฟล์ส่งออก
 *
 * คำนวณจากแท็บใบสมัคร + การให้คะแนน + ขอเอกสารเพิ่ม + ประวัติ แล้วเก็บแคช 2 นาที (ชุดเต็มของผู้ดูแล)
 * บทบาทอื่นตัดข้อมูลจากชุดเต็มทุกครั้งที่เรียก · ข้อมูลเกิน 100 KB แบ่งเก็บหลายคีย์
 */

var PROGRESS_ROLES = ['admin', 'viewer', 'reviewer'];
var PROGRESS_CACHE_KEY = 'progress:v2'; // v2: คะแนนรายข้อ (KBS-103)
var PROGRESS_CHUNK_CHARS = 30000;  // ≤ 90 KB ต่อคีย์แม้เป็นภาษาไทยทั้งหมด (3 ไบต์/ตัว)
var PROGRESS_MAX_CHUNKS = 40;
var PROGRESS_NEAR = 5;             // ใกล้เส้นรางวัล: ห่างเส้นไม่เกิน 5 คะแนน (แผน 6.2)
var PROGRESS_ACTIVITY = 12;
var PROGRESS_LOG_SCAN = 300;       // ความเคลื่อนไหวล่าสุด: อ่านเฉพาะท้ายแท็บประวัติ
var PROGRESS_SEEN_SLACK_MS = 5000; // ผู้สมัครส่งกลับแล้วเขียน updatedAt ในวินาทีเดียวกัน → กรรมการแตะหลังจากนั้นจึงนับว่าเปิดดูแล้ว
var PROGRESS_EXPORT_SHEET = 'ส่งออกผลคะแนน';

function apiProgressDashboard(token, opts) {
  var me = requireStaff_(token, PROGRESS_ROLES);
  var full = progressCached_(!!(opts && opts.refresh));
  return progressFor_(full, me);
}

/* ---------------- แคช (แบ่งหลายคีย์) ---------------- */

function progressCached_(wantFresh) {
  var cache = staffCache_();
  var hit = progressCacheGet_(cache);
  if (hit && (!wantFresh || Date.now() - hit.generatedAt < INTAKE_REFRESH_MIN_MS)) { hit.cached = true; return hit; }
  guardReviews_();
  var gen = progressGen_(cache); // รุ่นก่อนคำนวณ: มีการล้างแคชระหว่างนั้น (ปลดล็อก ฯลฯ) = ชุดนี้เก่าแล้ว ห้ามเก็บ (KBS-110 #2)
  var data = progressStats_();
  try { if (progressGen_(cache) === gen) progressCachePut_(cache, JSON.stringify(data), gen); } catch (err) { console.warn('progress cache put: ' + err); }
  data.cached = false;
  return data;
}

function progressCacheGet_(cache) {
  var meta = readJson_(cache.get(PROGRESS_CACHE_KEY));
  if (!meta || !(meta.n > 0) || meta.n > PROGRESS_MAX_CHUNKS) return null;
  if (String(meta.gen || '') !== progressGen_(cache)) return null; // เก็บก่อนการล้างแคชครั้งล่าสุด
  var parts = [];
  for (var i = 0; i < meta.n; i++) {
    var p = cache.get(PROGRESS_CACHE_KEY + ':' + meta.v + ':' + i);
    if (p == null) return null; // บางส่วนหลุดจากแคช → คำนวณใหม่
    parts.push(p);
  }
  return readJson_(parts.join(''));
}

/** รุ่นของแคช Dashboard — เปลี่ยนทุกครั้งที่ล้างแคช ('' = ยังไม่เคยล้าง) */
function progressGen_(cache) {
  return String(cache.get(PROGRESS_CACHE_KEY + ':gen') || '');
}

function progressCachePut_(cache, json, gen) {
  var n = Math.ceil(json.length / PROGRESS_CHUNK_CHARS);
  if (n > PROGRESS_MAX_CHUNKS) { console.warn('progress dashboard ใหญ่เกินแคช: ' + json.length + ' ตัวอักษร (คำนวณใหม่ทุกครั้ง)'); return; }
  var v = Date.now().toString(36); // รุ่นของชุดข้อมูล — ส่วนของชุดเก่ากับชุดใหม่ไม่ปนกัน
  for (var i = 0; i < n; i++) cache.put(PROGRESS_CACHE_KEY + ':' + v + ':' + i, json.slice(i * PROGRESS_CHUNK_CHARS, (i + 1) * PROGRESS_CHUNK_CHARS), INTAKE_CACHE_S);
  cache.put(PROGRESS_CACHE_KEY, JSON.stringify({ n: n, v: v, gen: gen == null ? progressGen_(cache) : gen }), INTAKE_CACHE_S);
}

/** ล้างแคช (หลังเขียนคะแนน/มอบหมาย/ขอเอกสาร ให้ Dashboard เห็นทันที) — ล้มเหลวไม่เป็นไร แคชหมดอายุเองใน 2 นาที */
function progressCacheClear_() {
  try {
    var cache = staffCache_();
    cache.put(PROGRESS_CACHE_KEY + ':gen', Date.now().toString(36) + Math.random().toString(36).slice(2, 6), 21600); // 6 ชม. (สูงสุดของ CacheService)
    cache.remove(PROGRESS_CACHE_KEY);
  } catch (err) { /* ignore */ }
}

/* ---------------- คำนวณ (ชุดเต็มของผู้ดูแล) ---------------- */

function progressMs_(v) {
  var s = String(cellValue_(v) || '').replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  var ms = Date.parse(s.slice(0, 19).length === 16 ? s.slice(0, 16) + ':00+07:00' : s.slice(0, 19) + '+07:00');
  return isFinite(ms) ? ms : null;
}
function progressMinute_(v) {
  var ms = progressMs_(v);
  return ms === null ? '' : Utilities.formatDate(new Date(ms), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm");
}
function round1_(n) { return Math.round(n * 10) / 10; }

/** แท็บ "ขอเอกสารเพิ่ม" ทั้งหมด → {appId: แถวล่าสุด} */
function progressDocReqs_(sh) {
  var out = bag_();
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, DOC_REQ_COLS.length).getValues().forEach(function (r) {
    var o = rowToObj_(DOC_REQ_COLS, r);
    var id = String(o.appId || '').trim();
    if (!id) return;
    o.statusKey = docReqStatusKey_(o.status);
    out[id] = o;
  });
  return out;
}

/** ผลเทียบประเมินตนเองกับกรรมการของคำขอที่ส่งผลแล้ว */
function progressCompare_(award, data, files, items, productType, submittedAt) {
  var self = reviewSelf_(award, data, files, submittedAt);
  var secs = [], cut = [], cmp = 0, its = []; // its: คะแนนกรรมการรายข้อ ตามลำดับ progressItems_ (KBS-103)
  award.sections.forEach(function (sec) {
    if (!(sec.max > 0)) return;
    var sm = 0, rv = 0;
    sec.items.forEach(function (it) {
      if (it.type === 'gate') return;
      var s = self[it.id], v = items[it.id];
      var mine = s && s.answered ? (s.lo + s.hi) / 2 : 0;
      var sc = v ? reviewItemScore_(it, v, productType).score : 0;
      sm += mine; rv += sc;
      its.push(v ? round1_(sc) : null);
      if (s && s.answered && v) { cmp++; if (sc < s.lo) cut.push(it.id); }
    });
    secs.push([round1_(sm), round1_(rv)]);
  });
  return { secs: secs, cut: cut, cmp: cmp, its: its };
}

/** ข้อที่มีคะแนนของประเภท (ไม่รวมข้อคุณสมบัติ) ตามลำดับในเกณฑ์ — ตรงกับ its ของ progressCompare_ (KBS-103) */
function progressItems_(award) {
  var out = [], si = -1;
  award.sections.forEach(function (sec) {
    if (!(sec.max > 0)) return;
    si++;
    sec.items.forEach(function (it) {
      if (it.type !== 'gate') out.push({ id: it.id, max: it.max || 0, s: si, t: String(it.title || '').slice(0, 80) });
    });
  });
  return out;
}

function progressStats_() {
  var nowMs = Date.now();
  var today = Utilities.formatDate(new Date(nowMs), 'Asia/Bangkok', 'yyyy-MM-dd');
  var ss = staffSs_();
  var revSh = ss.getSheetByName(SHEET_REVIEWS), logSh = ss.getSheetByName(SHEET_REVIEW_LOG), docSh = ss.getSheetByName(SHEET_DOC_REQ);
  var rv = revSh && revSh.getLastRow() > 0 ? reviewRows_(revSh) : { byId: bag_(), list: [] }, cases = caseRows_();
  var docs = progressDocReqs_(docSh);
  var staff = [];
  try { staff = staffList_(); } catch (err) { staff = []; }
  var names = bag_();
  staff.forEach(function (s) { names[s.email] = s.name || s.email; });

  // กรรมการ: ทุกคนที่มีบทบาทกรรมการ + คนอื่นที่มีงาน (ผู้ดูแลที่ได้รับมอบหมาย — KBS-83 · อีเมลที่ถูกลบออกจากรายชื่อแล้ว)
  var reviewers = [], rIndex = bag_();
  function rvIdx(email) {
    if (!email) return -1;
    if (rIndex[email] === undefined) {
      var s = staff.filter(function (x) { return x.email === email; })[0];
      rIndex[email] = reviewers.length;
      reviewers.push({ email: email, name: s ? (s.name || email) : email, active: canReview_(s) });
    }
    return rIndex[email];
  }
  staff.forEach(function (s) { if (s.role === 'reviewer' && s.email) rvIdx(s.email); });

  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  var rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, APP_COLS.length).getValues();
  var filesBy = null; // อ่านแท็บไฟล์แนบเมื่อมีคำขอที่ส่งผลแล้วเท่านั้น
  var provIndex = {};
  staffProvinces_().forEach(function (p) { provIndex[p.name] = p.region; });
  var titles = bag_();
  var apps = [], unreadable = 0;

  rows.forEach(function (r) {
    var o = rowToObj_(APP_COLS, r);
    var award = intakeAward_(o);
    if (!o.id || !award || o.status !== STATUS_SUBMITTED) return;
    var id = String(o.id);
    var data = readJson_(o.json);
    if (!data || typeof data !== 'object') data = {};
    var ap = data.applicant && typeof data.applicant === 'object' ? data.applicant : {};
    var rec = rv.byId[id], ro = rec && rec.obj.reviewer ? rec.obj : null;
    var lo = finiteIn_(o.scoreLo, 0, 100), hi = finiteIn_(o.scoreHi, 0, 100);
    var a = {
      id: id, award: award.code, product: intakeProduct_(ap, o.productType),
      province: staffProvinceOf_(ap.province || o.province, provIndex) || '',
      sent: dayKey_(o.submittedAt),
      st: ro ? ro.statusKey : 'none',
      self: lo !== null && hi !== null ? round1_((lo + hi) / 2) : null
    };
    if (ro) {
      a.rv = rvIdx(ro.reviewer);
      a.asg = dayKey_(ro.assignedAt);
      a.t0 = progressMinute_(ro.startedAt);
      a.t1 = progressMinute_(ro.submittedAt);
      a.upd = progressMinute_(ro.updatedAt);
    }
    var d = docs[id];
    if (d && ro && a.st !== 'withdraw') {
      var due = docReqDay_(d.due);
      if (d.statusKey === 'open') a.doc = { k: due && due < today ? 'overdue' : 'open', at: docReqDay_(d.at), due: due };
      else if (d.statusKey === 'returned' && a.st !== 'done') {
        var back = progressMs_(d.returnedAt), touched = progressMs_(ro.updatedAt);
        if (back === null || touched === null || touched <= back + PROGRESS_SEEN_SLACK_MS) {
          a.doc = { k: 'returned', at: docReqDay_(d.at), due: due, back: docReqDay_(d.returnedAt) };
        }
      }
    }
    if (ro && a.st === 'done') {
      try {
        var items = caseMerge_(award, reviewItemsOf_(ro), cases[id]); // อ่านไม่ออก = นับใน unreadable ไม่ใช่ 0 คะแนน (KBS-110 #8)
        var sum = reviewSummary_(award, items, ap.productType);
        a.total = round1_(sum.total);
        a.result = sum.result || '';
        a.name = String(ap.name || o.name || '').slice(0, 120);
        if (filesBy === null) filesBy = intakeFiles_();
        var fmap = bag_();
        (filesBy[id] || []).forEach(function (f) { (fmap[f.slot] = fmap[f.slot] || []).push(f); });
        var c = progressCompare_(award, data, fmap, items, ap.productType, o.submittedAt);
        a.secs = c.secs; a.cut = c.cut; a.cmp = c.cmp; a.it = c.its;
        c.cut.forEach(function (it) { var k = award.code + ':' + it; if (!titles[k]) titles[k] = itemTitle_(award.code, it); });
      } catch (err2) {
        unreadable++;
        console.warn('progress: อ่านคะแนนของคำขอ ' + id + ' ไม่ได้ (' + (err2 && err2.message || err2) + ')');
      }
    }
    apps.push(a);
  });

  var sections = {}, thresholds = {}, itemCols = {};
  QA_AWARD_ORDER.forEach(function (k) {
    var aw = QA_AWARDS[k];
    thresholds[aw.code] = reviewThreshold_(aw.code);
    sections[aw.code] = aw.sections.filter(function (s) { return s.max > 0; }).map(function (s) { return { title: s.short || s.title, max: s.max }; });
    itemCols[aw.code] = progressItems_(aw);
  });
  return {
    generatedAt: nowMs, today: today, due: reviewDue_(), thresholds: thresholds, sections: sections, near: PROGRESS_NEAR,
    apps: apps, reviewers: reviewers, itemTitles: titles, items: itemCols, unreadable: unreadable,
    activity: progressActivity_(logSh, names)
  };
}

/** ความเคลื่อนไหวล่าสุดจากท้ายแท็บประวัติ (ไม่ส่งค่าเดิม/ค่าใหม่ของคะแนนรายข้อ — อาจยาวและมีความเห็นกรรมการ) */
function progressActivity_(sh, names) {
  if (!sh || sh.getLastRow() < 2) return [];
  var last = sh.getLastRow(), n = Math.min(PROGRESS_LOG_SCAN, last - 1);
  var rows = sh.getRange(last - n + 1, 1, n, REVIEW_LOG_COLS.length).getValues();
  var out = [];
  var fixed = { 'กรรมการ': 'มอบหมายกรรมการ', 'ส่งผลคะแนน': 'ส่งผลคะแนน', 'ประวัติคดี': 'แก้ผลตรวจประวัติคดี', 'ปลดล็อก': 'ปลดล็อก', 'ขอถอนตัว': 'ขอถอนตัว',
    'ขอเอกสารเพิ่ม': 'ขอเอกสารเพิ่ม', 'ยกเลิกขอเอกสารเพิ่ม': 'ยกเลิกขอเอกสารเพิ่ม', 'ส่งเอกสารเพิ่มกลับ': 'ผู้สมัครส่งเอกสารเพิ่ม' };
  fixed[REOPEN_ITEM] = REOPEN_ITEM; // ผู้ดูแลเปิดให้ผู้สมัครแก้ไข (KBS-163)
  fixed[REVIEW_AS_SELF] = 'ยืนยันข้อที่เหลือตามผู้สมัคร'; // กรรมการกดส่งแล้วยืนยันข้อที่ยังไม่ได้ตรวจ (KBS-171)
  for (var i = rows.length - 1; i >= 0 && out.length < PROGRESS_ACTIVITY; i--) {
    var o = rowToObj_(REVIEW_LOG_COLS, rows[i]);
    var item = String(o.item || '').trim(), appId = String(o.appId || '').trim();
    if (!appId || item.slice(-REVIEW_OLD_SUFFIX.length) === REVIEW_OLD_SUFFIX) continue;
    var by = String(o.by || '').trim().toLowerCase();
    var role = String(o.role || '');
    var who = role === 'ผู้สมัคร' ? 'ผู้สมัคร' : names[by] || (by ? by : 'เจ้าหน้าที่');
    var editor = role === STAFF_ROLES.reviewer ? STAFF_ROLES.reviewer : STAFF_ROLES.admin; // กรรมการแก้ข้อที่ผู้ดูแลแก้ไว้ ก็ลงประวัติ (KBS-74)
    var what = fixed[item] || editor + (item === 'ความเห็นรวม' ? 'แก้ความเห็นรวม' : 'แก้ข้อ ' + item.slice(0, 20));
    out.push({ at: progressMinute_(o.at), who: String(who).slice(0, 80), what: what, appId: appId.slice(0, 40),
      detail: item === 'ส่งผลคะแนน' ? String(o.to || '').slice(0, 60) : '' });
  }
  return out;
}

/* ---------------- ตัดข้อมูลตามบทบาท ---------------- */

function progressFor_(full, me) {
  var out = {
    generatedAt: full.generatedAt, today: full.today, due: full.due, thresholds: full.thresholds, sections: full.sections,
    near: full.near, role: me.role, cached: !!full.cached, unreadable: full.unreadable
  };
  if (me.role === 'admin') {
    out.apps = full.apps; out.reviewers = full.reviewers; out.itemTitles = full.itemTitles; out.items = full.items; out.activity = full.activity;
    return out;
  }
  if (me.role === 'viewer') {
    out.apps = full.apps.map(function (a) {
      // ยังไม่เสร็จสิ้น: ส่งเฉพาะที่ใช้นับ/กรอง — ไม่มีเลขคำขอ วันที่ หรือคะแนนประเมินตนเองรายคำขอ (D9)
      var c = { award: a.award, product: a.product, province: a.province, st: a.st };
      if (a.doc) c.doc = { k: a.doc.k }; // นับรอเอกสารได้ ไม่เห็นรายการ
      if (a.st === 'done') {
        c.id = a.id; c.name = a.name; c.self = a.self; c.total = a.total; c.result = a.result; c.secs = a.secs; c.cut = a.cut;
        if (a.it) c.it = a.it;
      }
      return c;
    });
    out.itemTitles = full.itemTitles; out.items = full.items;
    return out;
  }
  // กรรมการ: เฉพาะงานของตนเอง ไม่มีคะแนน/อันดับ (ดูคะแนนของตนในหน้าให้คะแนน)
  var idx = -1;
  full.reviewers.forEach(function (r, i) { if (r.email === me.email) idx = i; });
  out.apps = full.apps.filter(function (a) { return idx >= 0 && a.rv === idx; }).map(function (a) {
    return { id: a.id, award: a.award, product: a.product, province: a.province, sent: a.sent, st: a.st, asg: a.asg, t0: a.t0, t1: a.t1, upd: a.upd, doc: a.doc };
  });
  return out;
}

/* ---------------- ส่งออกผล (ผู้ดูแล) ---------------- */

/**
 * เขียนผลเบื้องต้นลงแท็บ "ส่งออกผลคะแนน" ใน Sheet เดิม (เขียนทับทุกครั้ง) ตามตัวกรองบนจอ
 * filter: {award: 'all'|'A'.., product: 'all'|key, province: 'all'|ชื่อจังหวัด}
 * ไม่มีอีเมล เบอร์โทร ที่อยู่ของผู้สมัคร · ข้อความจากผู้สมัครเขียนแบบข้อความธรรมดา (กันสูตร)
 */
function apiProgressExport(token, filter) {
  var me = requireStaff_(token, ['admin']);
  var f = progressFilter_(filter);
  guardReviews_();
  var full = progressStats_();
  var rvSh = staffSs_().getSheetByName(SHEET_REVIEWS);
  var rv = rvSh && rvSh.getLastRow() > 0 ? reviewRows_(rvSh) : { byId: bag_() };
  var order = {};
  QA_AWARD_ORDER.forEach(function (k, i) { order[QA_AWARDS[k].code] = i; });
  var stRank = { done: 0, doing: 1, waiting: 2, todo: 3, withdraw: 4, none: 5 };
  var list = full.apps.filter(function (a) {
    return (f.award === 'all' || a.award === f.award) && (f.product === 'all' || a.product === f.product) && (f.province === 'all' || a.province === f.province);
  }).sort(function (x, y) {
    return (order[x.award] - order[y.award]) || (stRank[x.st] - stRank[y.st]) || ((y.total || 0) - (x.total || 0)) || (x.id < y.id ? -1 : 1);
  });
  var prodLabel = {};
  STAFF_PRODUCT_GROUPS.forEach(function (p) { prodLabel[p.key] = p.label; });
  var resLabel = { pass: REVIEW_RESULT.pass, fail: REVIEW_RESULT.fail, notQualified: REVIEW_RESULT.notQualified, casePending: REVIEW_RESULT.casePending };
  // ประเภทเดียว: ต่อท้ายด้วยคะแนนกรรมการรายข้อ (หลายประเภทรวมกัน ข้อไม่ตรงกัน จึงไม่ใส่ — KBS-103)
  var itemCols = f.award === 'all' ? [] : (full.items || {})[f.award] || [];
  var cols = [ // [หัวคอลัมน์, ความกว้าง px ตอนสร้างแท็บ]
    ['ลำดับ', 55], ['เลขคำขอ', 110], ['ประเภทรางวัล', 100], ['ประเภทผลิตภัณฑ์', 150], ['จังหวัด', 130], ['ชื่อสถานประกอบการ', 240],
    ['สถานะการให้คะแนน', 140], ['กรรมการ', 170], ['คะแนนรวม', 85], ['เส้นรางวัล', 80], ['ผล (เบื้องต้น)', 120], ['คะแนนรายด้าน', 360],
    ['ผลคุณสมบัติ', 170], ['ข้อตัดสิทธิ์', 90], ['คะแนนประเมินตนเอง (กึ่งกลาง)', 210], ['ส่งผลเมื่อ', 135], ['ผู้ดูแลแก้ล่าสุด', 135]
  ].concat(itemCols.map(function (it) { return ['ข้อ ' + it.id + ' (เต็ม ' + it.max + ')', 95]; }));
  var body = list.map(function (a, i) {
    var r = rv.byId[a.id] ? rv.byId[a.id].obj : {};
    var done = a.st === 'done';
    return [i + 1, a.id, a.award, prodLabel[a.product] || a.product, a.province, done ? a.name || '' : '',
      a.st === 'none' ? 'ยังไม่มอบหมาย' : REVIEW_STATUS[a.st], a.rv >= 0 && full.reviewers[a.rv] ? full.reviewers[a.rv].name : '',
      done && a.total != null ? a.total : '', full.thresholds[a.award], done ? resLabel[a.result] || '' : '',
      done ? String(r.bySection || '') : '', done ? String(r.gates || '') : '', done ? String(r.disqualify || '') : '',
      a.self == null ? '' : a.self, a.t1 ? a.t1.replace('T', ' ') : '', String(cellValue_(r.adminEditedAt) || '').slice(0, 16).replace('T', ' ')
    ].concat(itemCols.map(function (it, k) { return done && a.it && a.it[k] != null ? a.it[k] : ''; })).map(cellSafe_);
  });
  var title = 'ผลเบื้องต้น (ยังไม่ประกาศ) · ส่งออกเมื่อ ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') + ' น. โดย ' + (me.name || me.email) +
    ' · ตัวกรอง: รางวัล ' + (f.award === 'all' ? 'ทั้งหมด' : f.award) + ' · ผลิตภัณฑ์ ' + (f.product === 'all' ? 'ทั้งหมด' : prodLabel[f.product] || f.product) +
    ' · จังหวัด ' + (f.province === 'all' ? 'ทั้งหมด' : f.province) + ' · ' + body.length + ' คำขอ';
  return staffExport_(PROGRESS_EXPORT_SHEET, cols, title, body);
}

/**
 * เขียนแท็บส่งออก (เขียนทับทั้งแท็บ) → {count, sheet, url} · ใช้ทั้งผลคะแนนและสถิติรายข้อ
 * cols: [[หัวคอลัมน์, ความกว้าง px]] · ข้อความใน body ต้องผ่าน cellSafe_ มาแล้ว
 */
function staffExport_(name, cols, title, body) {
  return withLock_(function () {
    var ss = staffSs_();
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      cols.forEach(function (c, i) { sh.setColumnWidth(i + 1, c[1]); }); // เฉพาะตอนสร้าง: ไม่ทับความกว้างที่ผู้ดูแลปรับเอง
    }
    sh.clearContents();
    var width = cols.length;
    var titleRow = [cellSafe_(title)];
    while (titleRow.length < width) titleRow.push('');
    sh.getRange(1, 1, 1, width).setValues([titleRow]);
    sh.getRange(2, 1, 1, width).setValues([cols.map(function (c) { return c[0]; })]).setFontWeight('bold').setBackground('#e6f2ee');
    if (body.length) sh.getRange(3, 1, body.length, width).setValues(body);
    sh.setFrozenRows(2);
    var url = '';
    try { url = ss.getUrl() + '#gid=' + sh.getSheetId(); } catch (err) { url = ''; }
    return { count: body.length, sheet: name, url: url };
  });
}

function progressFilter_(filter) {
  var f = filter && typeof filter === 'object' && !Array.isArray(filter) ? filter : {};
  var award = String(f.award || 'all'), product = String(f.product || 'all'), province = String(f.province || 'all');
  if (award !== 'all' && !awardIdOf_(award)) throw new Error('ตัวกรองประเภทรางวัลไม่ถูกต้อง');
  if (product !== 'all' && !STAFF_PRODUCT_GROUPS.some(function (p) { return p.key === product; })) throw new Error('ตัวกรองประเภทผลิตภัณฑ์ไม่ถูกต้อง');
  if (province !== 'all' && !staffProvinces_().some(function (p) { return p.name === province; })) throw new Error('ตัวกรองจังหวัดไม่ถูกต้อง');
  return { award: award, product: product, province: province };
}
