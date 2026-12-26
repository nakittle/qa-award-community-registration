/**
 * ระยะ 2.2 (KBS-48): ให้คะแนนฝั่งเซิร์ฟเวอร์ (แผนหัวข้อ 4, 5)
 *
 * คะแนนรายข้อเก็บเป็น JSON ในคอลัมน์ "คะแนนรายข้อ (JSON)" ของแท็บ "การให้คะแนน" — รูปแบบต่อข้อ:
 *   gate          {pass: true|false, note}        ไม่ผ่านต้องมี note (เหตุผล)
 *   choice / calc {choice: <option id>, note}     calc: กรรมการเลือกช่วงคะแนนเองหลังตรวจค่าที่ผู้สมัครกรอก
 *   checks        {checks: [<option id>], note}   รวมคะแนนไม่เกินคะแนนเต็มของข้อ (เหมือน Criteria.gs)
 *   level         {level: <level id>|'below', score: <จำนวนเต็มในช่วงของระดับ>, note}
 * คะแนนเต็ม ช่วงระดับ และข้อตัดสิทธิ์ใช้ Criteria.gs ชุดเดียวกับผู้สมัคร (ไม่มีเกณฑ์ 2 ชุด)
 * ข้อประวัติคดี (adminCheck) ไม่อยู่ใน JSON นี้ ผู้ดูแลบันทึกแยกที่ StaffCase.gs แล้วรวมตอนคิดผลด้วย caseMerge_ (KBS-142)
 *
 * สิทธิ์: กรรมการแก้ได้เฉพาะคำขอที่ได้รับมอบหมาย และก่อนส่งผล · ผู้ดูแลแก้ได้ทั้งก่อนและหลังส่ง (D2) ทุกข้อที่แก้ต้องมีเหตุผล
 *        ผู้ดูแลที่ได้รับมอบหมายคำขอเอง ทำงานแบบกรรมการจนกว่าจะส่งผล แล้วกลับเป็นผู้ดูแล (reviewActing_ — KBS-83)
 * ทุกการเขียนตรวจ updatedAt ที่หน้าเว็บถือไว้ (สองหน้าจอแก้คำขอเดียวกัน → หน้าจอข้อมูลเก่าถูกปฏิเสธ ไม่เขียนทับ)
 */

var REVIEW_NOTE_MAX = 2000;
var REVIEW_COMMENT_MAX = 5000;
// คะแนนรายข้อทั้งคำขอเก็บใน 1 เซลล์ (Sheets รับไม่เกิน 50,000 ตัวอักษร) — ความเห็นข้อละ 2,000 × 25 ข้อ (รางวัล E) เกินได้ (KBS-56)
var REVIEW_ITEMS_JSON_MAX = 45000;
var REVIEW_RESULT = { pass: 'ผ่านเกณฑ์', fail: 'ไม่ผ่านเกณฑ์', notQualified: 'ไม่ผ่านคุณสมบัติ', casePending: 'รอตรวจประวัติคดี' };
var REVIEW_APPLICANT_HIDDEN = ['phone', 'coordinator', 'email']; // กรรมการไม่ติดต่อผู้สมัครเอง (ขอเอกสารผ่านระบบ)
var MSG_REVIEW_STALE = ' กรุณาโหลดข้อมูลล่าสุดก่อนแก้ต่อ (ระบบไม่ได้บันทึกครั้งนี้)';
var MSG_REVIEW_CONFLICT = 'มีการแก้ไขจากอีกหน้าจอ' + MSG_REVIEW_STALE;

/* ---------------- ตรวจและคิดคะแนนรายข้อ (pure) ---------------- */

function reviewItemMap_(award) {
  var m = bag_();
  award.sections.forEach(function (s) { s.items.forEach(function (it) { m[it.id] = it; }); });
  return m;
}

function reviewOption_(item, id) {
  var os = item.options || [];
  for (var i = 0; i < os.length; i++) if (os[i].id === id) return os[i];
  return null;
}

/** ค่าที่หน้าเว็บส่งมา → ค่าที่เก็บ (เฉพาะคีย์ที่รู้จัก) หรือ throw ข้อความที่บอกข้อและช่วงที่ถูกต้อง */
function reviewClean_(item, v) {
  if (v === null) return null;
  var tag = 'ข้อ ' + item.id;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(tag + ': ข้อมูลไม่ถูกต้อง');
  var note = v.note == null ? '' : String(v.note).trim();
  if (note.length > REVIEW_NOTE_MAX) throw new Error(tag + ': ความเห็นยาวเกิน ' + REVIEW_NOTE_MAX + ' ตัวอักษร');
  var out = {};
  if (item.type === 'gate') {
    if (typeof v.pass !== 'boolean') throw new Error(tag + ': เลือกผ่านหรือไม่ผ่าน');
    if (!v.pass && !note) throw new Error(tag + ': ไม่ผ่านคุณสมบัติ ต้องใส่เหตุผล');
    out.pass = v.pass;
  } else if (item.type === 'choice' || item.type === 'calc') {
    if (typeof v.choice !== 'string' || !reviewOption_(item, v.choice)) throw new Error(tag + ': ตัวเลือกไม่ถูกต้อง');
    out.choice = v.choice;
  } else if (item.type === 'checks') {
    if (!Array.isArray(v.checks)) throw new Error(tag + ': ตัวเลือกไม่ถูกต้อง');
    var seen = bag_(), list = [];
    v.checks.forEach(function (c) {
      if (typeof c !== 'string' || !reviewOption_(item, c)) throw new Error(tag + ': ตัวเลือกไม่ถูกต้อง');
      if (!seen[c]) { seen[c] = true; list.push(c); }
    });
    out.checks = list;
  } else if (item.type === 'level') {
    if (v.level === 'below') {
      out.level = 'below'; out.score = 0;
    } else {
      var lv = (item.levels || []).filter(function (l) { return l.id === v.level; })[0];
      if (!lv) throw new Error(tag + ': ระดับไม่ถูกต้อง');
      var n = typeof v.score === 'number' ? v.score : (typeof v.score === 'string' && v.score.trim() !== '' ? Number(v.score) : NaN);
      if (!isFinite(n) || Math.floor(n) !== n) throw new Error(tag + ': คะแนนต้องเป็นจำนวนเต็ม');
      if (n < lv.lo || n > lv.hi) throw new Error(tag + ': ระดับ' + lv.label + ' ให้คะแนนได้ ' + lv.lo + '–' + lv.hi);
      out.level = lv.id; out.score = n;
    }
  } else {
    throw new Error(tag + ': ข้อนี้ไม่ต้องให้คะแนน');
  }
  if (note) out.note = note;
  return out;
}

/** คะแนนของข้อจากค่าที่เก็บ → {score, disqualify} */
function reviewItemScore_(item, v, productType) {
  if (item.type === 'choice' || item.type === 'calc') {
    var o = reviewOption_(item, v.choice) || {};
    return { score: o.points || 0, disqualify: !!o.disqualify };
  }
  if (item.type === 'checks') {
    var sum = 0;
    (v.checks || []).forEach(function (c) { sum += (reviewOption_(item, c) || {}).points || 0; });
    return { score: Math.min(sum, item.max), disqualify: false };
  }
  if (item.type === 'level') {
    if (v.level === 'below') return { score: 0, disqualify: (item.belowDisqualify || []).indexOf(productType) >= 0 };
    return { score: Number(v.score) || 0, disqualify: false };
  }
  return { score: 0, disqualify: false };
}

/**
 * คะแนนรวมล่าสุดของคำขอ (KBS-171) → {lo, hi}: ข้อที่กรรมการให้แล้วใช้คะแนนนั้น
 * ข้อที่ยังไม่ยืนยันนับตามที่ผู้สมัครประเมินตนเอง (เป็นช่วงได้) — สูตรเดียวกับ itemRange ใน s_score.html
 * items รวมผลตรวจประวัติคดีแล้ว (caseMerge_) · ข้อประวัติคดีที่ผู้ดูแลยังไม่บันทึกก็นับตามผู้สมัครไปก่อน (KBS-179)
 * done = ส่งผลแล้ว: ถ้าไม่ผ่านคุณสมบัติ ข้อที่ไม่ได้ให้คะแนนนับ 0 ตรงกับคะแนนที่ระบบบันทึก (reviewZeroRest_)
 * self() → คะแนนประเมินตนเองรายข้อ (reviewSelf_) เรียกเมื่อมีข้อที่ต้องนับตามผู้สมัครเท่านั้น
 */
function reviewShownTotal_(award, items, productType, self, done) {
  var lo = 0, hi = 0, mine = null, zero = reviewZeroRest_(award, items, done);
  award.sections.forEach(function (s) {
    s.items.forEach(function (it) {
      if (it.type === 'gate') return;
      var v = items[it.id];
      if (v) {
        var sc = reviewItemScore_(it, v, productType).score;
        lo += sc; hi += sc;
        return;
      }
      if (zero) return;
      mine = mine || self();
      var m = mine[it.id] || {};
      lo += Number(m.lo) || 0;
      hi += Number(m.hi) || 0;
    });
  });
  return { lo: round1_(lo), hi: round1_(hi) };
}

/** ส่งผลแล้วและมีข้อคุณสมบัติที่ไม่ผ่าน: กรรมการข้ามข้อที่เหลือได้ ข้อเหล่านั้นจึงเป็น 0 ไม่ใช่คะแนนของผู้สมัคร (KBS-179) — กติกาเดียวกับ itemRange ใน s_score.html */
function reviewZeroRest_(award, items, done) {
  return !!done && award.sections.some(function (s) {
    return s.items.some(function (it) { return it.type === 'gate' && items[it.id] && items[it.id].pass === false; });
  });
}

/**
 * ตัวอ่านใบสมัครสำหรับคิดคะแนนในรายการ: อ่านแท็บใบสมัครครั้งเดียวเมื่อมีใบแรกที่ต้องใช้ แล้วใช้ซ้ำทั้งคำสั่ง (KBS-179)
 * → function (id) → {json, submittedAt} หรือ null
 */
function appDataLoader_() {
  var map = null;
  return function (id) {
    if (!map) {
      map = bag_();
      var sh = sheet_(SHEET_APPS), last = sh.getLastRow();
      if (last >= 2) sh.getRange(2, 1, last - 1, APP_COLS.length).getValues().forEach(function (r) {
        var o = rowToObj_(APP_COLS, r);
        if (o.id) map[String(o.id)] = { json: o.json, submittedAt: o.submittedAt };
      });
    }
    return map[id] || null;
  };
}

/**
 * คะแนนรวมที่แสดงใน "งานของฉัน" (KBS-171): a = คำขอจาก submittedApps_ · o = แถวการให้คะแนน (ไม่มี = ยังไม่มีใครถือ)
 * kase = ผลตรวจประวัติคดีของคำขอ (แถวจาก caseRows_): ผู้ดูแลบันทึกแล้วใช้ผลนั้น ไม่ใช่คำตอบของผู้สมัคร (KBS-179)
 * load = appDataLoader_() ใช้ร่วมกันทั้งรายการ
 * ยังไม่มีข้อคะแนนที่มีค่า = ที่ผู้สมัครประเมิน (คอลัมน์ในแท็บใบสมัคร ไม่ต้องอ่าน JSON)
 * ให้ครบแล้วคิดจากคะแนนรายข้อ · ให้แล้วบางข้อจึงอ่าน JSON ของใบนั้น · อ่านไม่ออก = null ไม่เดา
 */
function reviewListScore_(a, o, kase, load) {
  var raw = o ? String(cellValue_(o.items) || '').trim() : '';
  var hasCase = !!(kase && kase.key);
  if (!raw && !hasCase) return a.self;
  var items = raw ? readJson_(raw) : {}, award = QA_AWARDS[awardIdOf_(a.award)];
  if (!items || typeof items !== 'object' || Array.isArray(items) || !award) return null;
  items = caseMerge_(award, items, kase);
  var done = !!o && o.statusKey === 'done';
  var scored = award.sections.some(function (s) { return s.items.some(function (it) { return it.type !== 'gate' && items[it.id]; }); });
  if (!scored && !reviewZeroRest_(award, items, done)) return a.self; // มีแต่ข้อคุณสมบัติ: คะแนนยังเท่าที่ผู้สมัครประเมิน
  try {
    return reviewShownTotal_(award, items, a.product, function () {
      var found = (load || appDataLoader_())(a.id), data = found && readJson_(found.json);
      if (!data || typeof data !== 'object') throw new Error('อ่านใบสมัครไม่ได้');
      return reviewSelf_(award, data, {}, found.submittedAt); // ข้อคุณสมบัติไม่มีคะแนน จึงไม่ต้องอ่านแท็บไฟล์แนบ
    }, done);
  } catch (e) {
    console.warn('list score ' + a.id + ': ' + e);
    return null;
  }
}

/** เส้นคะแนนได้รางวัล (D5) จากแท็บตั้งค่า: passScore (A/P/E, ค่าเริ่มต้น 70) · passScoreB (B, ค่าเริ่มต้น 80) */
function reviewThreshold_(code) {
  var key = code === 'B' ? 'passScoreB' : 'passScore', def = code === 'B' ? 80 : 70;
  var n = Number(String(getSetting_(key, def)).trim());
  return isFinite(n) && n > 0 ? n : def;
}

/** ผลรางวัล: '' (กรรมการยังให้ไม่ครบ) | notQualified | casePending (ผู้ดูแลยังไม่ตรวจประวัติคดี) | pass | fail */
function reviewResult_(code, s) {
  if (!s.complete) return '';
  if (s.gates.fail.length || s.disqualify.length) return 'notQualified';
  if (s.casePending) return 'casePending';
  return s.total >= reviewThreshold_(code) ? 'pass' : 'fail';
}

/**
 * สรุปคะแนนทั้งคำขอ · items ต้องรวมผลตรวจประวัติคดีแล้ว (caseMerge_)
 * complete = ส่วนของกรรมการครบ · casePending = ข้อที่ผู้ดูแลตรวจยังไม่มีผล (ไม่นับเป็นข้อที่กรรมการขาด)
 */
function reviewSummary_(award, items, productType) {
  var out = { sections: [], total: 0, max: 0, gates: { total: 0, pass: 0, fail: [] }, disqualify: [], missing: [], checked: 0, complete: false, casePending: false, result: '' };
  award.sections.forEach(function (sec) {
    var sr = { id: sec.id, title: sec.short || sec.title, max: sec.max, score: 0, scored: 0, answered: 0 };
    sec.items.forEach(function (it) {
      var v = items[it.id];
      if (v && !it.adminCheck) out.checked++;
      if (!v && it.adminCheck) out.casePending = true;
      if (it.type === 'gate') {
        out.gates.total++;
        if (!v) { if (!it.adminCheck) out.missing.push(it.id); }
        else if (v.pass) out.gates.pass++;
        else out.gates.fail.push(it.id);
        return;
      }
      sr.scored++;
      if (!v) { if (!it.adminCheck) out.missing.push(it.id); return; }
      sr.answered++;
      var r = reviewItemScore_(it, v, productType);
      sr.score += r.score;
      if (r.disqualify) out.disqualify.push(it.id);
    });
    out.total += sr.score; out.max += sec.max;
    out.sections.push(sr);
  });
  out.complete = out.gates.fail.length > 0 || out.missing.length === 0; // ไม่ผ่านคุณสมบัติแม้ 1 ข้อ ข้ามข้ออื่นได้
  out.result = reviewResult_(award.code, out);
  return out;
}

/** วันอ้างอิงนับปีของใบที่ส่งแล้ว: วันเปิดรับ · ไม่ได้ตั้งไว้ = วันที่ส่ง ไม่ใช่วันที่เปิดดู คะแนนจะได้ไม่เปลี่ยนภายหลัง (KBS-95) */
function reviewRefMs_(submittedAt) {
  return qaAppRefMs(openDateMs_(), submittedAt, Date.now()); // ฟังก์ชันเดียวกับหน้าผู้สมัคร (KBS-110 #9)
}

/** คะแนนที่ผู้สมัครประเมินตนเองรายข้อ (คำนวณด้วย Criteria.gs ชุดเดียวกับตอนผู้สมัครกดส่ง) */
function reviewCtx_(ap, submittedAt) {
  return { productType: ap.productType, herbForm: ap.herbForm, applicant: ap, refMs: reviewRefMs_(submittedAt) };
}
function reviewSelf_(award, data, files, submittedAt) {
  var ap = data.applicant || {}, answers = data.answers || {}, ctx = reviewCtx_(ap, submittedAt);
  var out = {};
  award.sections.forEach(function (s) {
    s.items.forEach(function (it) {
      if (it.type === 'gate') {
        var g = qaGateResult(it, answers[it.id], files, ap);
        out[it.id] = { type: 'gate', ok: !!g.ok, reason: g.reason || '' };
      } else {
        var r = qaItemResult(it, answers[it.id], ctx, QA_LEVEL_PCT);
        out[it.id] = { type: it.type, lo: r.lo, hi: r.hi, answered: !!r.answered, choice: r.choice || null, below: !!r.below, disqualify: !!r.disqualify };
      }
    });
  });
  return out;
}

/** สถานะช่องแนบไฟล์ของใบนี้ {slotKey: {show, must, label}} — กติกาเดียวกับหน้าผู้สมัคร (qaSlotState ใน Criteria.gs — KBS-139) */
function reviewSlots_(award, data, files, submittedAt) {
  var ap = data.applicant || {}, answers = data.answers || {}, ctx = reviewCtx_(ap, submittedAt), out = {};
  award.sections.forEach(function (s) {
    s.items.forEach(function (it) {
      var res = it.type === 'gate' ? null : qaItemResult(it, answers[it.id], ctx, QA_LEVEL_PCT);
      qaItemSlots(it, { applicant: ap, answers: answers, files: files }, res).forEach(function (sl) { out[sl.key] = sl; });
    });
  });
  (award.photos || []).forEach(function (p) { out[p.key] = qaSlotState(p, ap, files); });
  return out;
}

/** บังคับความเห็นเมื่อให้ต่ำกว่าที่ผู้สมัครประเมินตนเองไหม — ค่าเริ่มต้นไม่บังคับ (D10) · บังคับได้: แท็บตั้งค่า reviewNoteBelowSelf = TRUE */
function reviewNoteBelowSelfOn_() { return truthy_(getSetting_('reviewNoteBelowSelf', false)); }
function reviewCheckNote_(item, v, self, productType) {
  if (!v || item.type === 'gate' || v.note || !self || !self.answered) return;
  var sc = reviewItemScore_(item, v, productType).score;
  if (sc < self.lo) throw new Error('ข้อ ' + item.id + ': ให้ ' + sc + ' คะแนน ต่ำกว่าที่ผู้สมัครประเมินตนเอง (' + (self.lo === self.hi ? self.lo : self.lo + '–' + self.hi) + ') ต้องใส่ความเห็น');
}

/* ---------------- อ่าน/เขียนแถวการให้คะแนน ---------------- */

/** เวลาแก้ไขล่าสุดแบบมิลลิวินาที ไม่ซ้ำและมากกว่าค่าเดิมเสมอ (ใช้ตรวจการเขียนทับ) */
function reviewStamp_(prev) {
  var ms = Date.now();
  var p = Date.parse(String(prev || '').replace(' ', 'T') + '+07:00');
  if (isFinite(p) && ms <= p) ms = p + 1;
  return Utilities.formatDate(new Date(ms), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss.SSS");
}

/**
 * คะแนนรายข้อของแถวการให้คะแนน: เซลล์ว่าง = ยังไม่เคยให้คะแนน ({}) · อ่านไม่ออก = มีคนแก้เซลล์ → หยุด
 * ห้ามถือเป็นคะแนนว่าง: Dashboard จะเห็น 0 คะแนน และการบันทึก/ปลดล็อกจะเขียนชุดว่างทับข้อมูลที่ยังกู้ได้ (KBS-110 #8)
 */
function reviewItemsOf_(o) {
  var raw = String(cellValue_(o.items) || '').trim();
  if (!raw) return {};
  var items = readJson_(raw);
  if (!items || typeof items !== 'object' || Array.isArray(items)) {
    throw adminError_('data', 'คะแนนรายข้อของคำขอ ' + String(o.appId || '') + ' อ่านไม่ออก (มีคนแก้เซลล์ในแท็บ "' + SHEET_REVIEWS + '") ระบบหยุดไว้เพื่อไม่ให้คะแนนหาย กรุณาแจ้งผู้ดูแลระบบ: ' + ADMIN_FIX.data);
  }
  return items;
}

function reviewPublic_(o) {
  var items = reviewItemsOf_(o);
  return {
    status: o.statusKey, reviewer: o.reviewer, assignedAt: String(o.assignedAt || ''), startedAt: String(o.startedAt || ''),
    submittedAt: String(o.submittedAt || ''), items: items,
    comment: String(o.comment || ''), adminEditedAt: String(o.adminEditedAt || ''), adminEditedBy: String(o.adminEditedBy || ''),
    adminItems: String(o.adminItems || '').split(/[\s,]+/).filter(String), updatedAt: String(o.updatedAt || '')
  };
}

/** ผู้เรียกในบทบาทที่ใช้กับคำขอนี้ (o = แถวการให้คะแนน): ผู้ดูแลที่เป็นกรรมการของคำขอเองและยังไม่ส่งผล = กรรมการ (KBS-83) */
function reviewActing_(staff, o) {
  if (staff.role !== 'admin' || o.reviewer !== staff.email || o.statusKey === 'done') return staff;
  var as = {};
  Object.keys(staff).forEach(function (k) { as[k] = staff[k]; });
  as.role = 'reviewer';
  return as;
}

function reviewCanEdit_(me, status) {
  if (me.role === 'admin') return status !== 'withdraw';
  return status === 'todo' || status === 'doing' || status === 'waiting';
}

/**
 * ตรวจสิทธิ์ + อ่านคำขอ → {staff, me, id, tabs, rec, app, data, award, productType, kase (ผลตรวจประวัติคดี)}
 * กรรมการ: เฉพาะคำขอที่ได้รับมอบหมายและยังไม่ขอถอนตัว · ผู้ดูแล: ทุกคำขอที่มอบหมายแล้ว
 * staff = ผู้เรียกตามรายชื่อเจ้าหน้าที่ · me = คนเดียวกันในบทบาทที่ใช้กับคำขอนี้ (reviewActing_)
 */
function reviewAccess_(token, appId, roles) {
  var staff = requireStaff_(token, roles || REVIEWER_ROLES);
  var id = String(appId == null ? '' : appId).trim();
  if (!/^[\w-]{1,40}$/.test(id)) throw new Error('เลขคำขอไม่ถูกต้อง');
  var tabs = reviewTabs_();
  var rec = reviewRows_(tabs.reviews).byId[id];
  if (!rec || !rec.obj.reviewer) throw new Error('คำขอ ' + id + ' ยังไม่ได้มอบหมายให้กรรมการ');
  if (staff.role === 'reviewer' && rec.obj.reviewer !== staff.email) throw new Error('คำขอ ' + id + ' ไม่ได้รับมอบหมายให้คุณ');
  // ขอถอนตัวเพราะมีส่วนได้เสียแล้ว: เปิดดูคำตอบ ไฟล์ และคะแนนไม่ได้อีก จนกว่าผู้ดูแลจะมอบหมายคืน (KBS-179)
  if (staff.role === 'reviewer' && rec.obj.statusKey === 'withdraw') throw new Error('คุณขอถอนตัวจากคำขอ ' + id + ' แล้ว เปิดดูไม่ได้');
  var found = findApp_(id);
  if (!found || found.obj.status !== STATUS_SUBMITTED) throw new Error('ไม่พบคำขอ ' + id + ' ที่ส่งแล้ว');
  var award = intakeAward_(found.obj);
  if (!award) throw new Error('ประเภทรางวัลของคำขอ ' + id + ' ไม่ถูกต้อง');
  var data = readJson_(found.obj.json);
  // อ่านไม่ออก = มีคนแก้เซลล์ · ห้ามให้คะแนนจากคำตอบว่าง (KBS-88)
  if (!data || typeof data !== 'object') throw new Error('อ่านข้อมูลของคำขอ ' + id + ' ไม่ได้ ยังให้คะแนนไม่ได้ กรุณาแจ้งผู้ดูแลระบบ: ' + ADMIN_FIX.data);
  var ap = data.applicant && typeof data.applicant === 'object' ? data.applicant : {};
  return { staff: staff, me: reviewActing_(staff, rec.obj), id: id, tabs: tabs, rec: rec, app: found.obj, data: data, applicant: ap, award: award, productType: ap.productType,
    kase: caseRows_()[id] };
}

/**
 * รหัสของข้อมูลที่หน้าให้คะแนนเห็นตอนโหลด (KBS-180): "<ผลตรวจประวัติคดี>.<ใบสมัคร>" — สองอย่างนี้เปลี่ยนได้โดยแถวการให้คะแนนไม่เปลี่ยน
 * ผู้ดูแลบันทึกผลตรวจใหม่ หรือผู้สมัครแก้แล้วส่งใหม่หลังผู้ดูแลเปิดให้แก้ไข → รหัสเปลี่ยน หน้าจอที่เปิดค้างไว้ต้องโหลดใหม่
 */
function reviewSeen_(ax) {
  var k = ax.kase && ax.kase.key ? ax.kase.key + '|' + ax.kase.at + '|' + ax.kase.note : '';
  return sha256_('case:' + k).slice(0, 12) + '.' + sha256_('app:' + String(ax.app.json || '')).slice(0, 12);
}

/**
 * เรียกหลัง reviewFresh_ (ax.kase เป็นค่าล่าสุดแล้ว): seen = รหัสที่หน้าเว็บถือไว้ · ไม่ส่งมา (หน้าจอรุ่นก่อน หรือโหมดนำเสนอ) = ไม่ตรวจ
 * ใบสมัครเปลี่ยน = หยุดทุกการเขียน (คะแนนที่จะบันทึกมาจากคำตอบเก่า) · ผลตรวจคดีเปลี่ยน = หยุดเฉพาะตอนส่งผล (withCase) เพราะผลรวมที่กรรมการยืนยันไม่ตรงแล้ว
 */
function reviewSeenCheck_(ax, seen, withCase) {
  var parts = typeof seen === 'string' ? seen.split('.') : [];
  if (parts.length !== 2) return;
  var now = reviewSeen_(ax).split('.');
  if (parts[1] !== now[1]) throw new Error('ผู้สมัครแก้ไขและส่งใบสมัครใหม่แล้ว' + MSG_REVIEW_STALE);
  if (withCase && parts[0] !== now[0]) throw new Error('ผู้ดูแลบันทึกผลตรวจประวัติคดีใหม่ คะแนนรวมและผลเปลี่ยนแล้ว' + MSG_REVIEW_STALE);
}

/**
 * ค่าที่กรรมการบันทึกตรงกับที่ผู้สมัครเลือกจริงไหม (KBS-180) — ใช้ตัดสินว่าลงประวัติ "ยืนยันตามผู้สมัคร" ได้
 * item = ข้อในเกณฑ์ · v = ค่าที่จะเก็บ · s = ผลประเมินตนเองของข้อ (reviewSelf_) · ans = คำตอบของผู้สมัครในข้อนั้น
 * ข้อคุณสมบัติ: ผ่าน และเอกสารของผู้สมัครครบ · คะแนนเป็นช่วง ไม่ได้ตอบ หรือเข้าข่ายตัดสิทธิ์ = ไม่ใช่ (กรรมการต้องเลือกเอง)
 */
function reviewSameAsSelf_(item, v, s, ans) {
  if (!v || !s) return false;
  if (item.type === 'gate') return v.pass === true && !!s.ok;
  if (!s.answered || s.disqualify) return false;
  if (item.type === 'choice' || item.type === 'calc') return !!s.choice && v.choice === s.choice;
  if (item.type === 'level') return s.below ? v.level === 'below' : v.level === s.choice && s.lo === s.hi && Number(v.score) === s.lo;
  if (item.type === 'checks') {
    var mine = (ans && Array.isArray(ans.checks) ? ans.checks : []).filter(function (c) { return !!reviewOption_(item, c); }).slice().sort();
    var got = (v.checks || []).slice().sort();
    return mine.length === got.length && mine.every(function (c, i) { return c === got[i]; });
  }
  return false;
}

/** อ่านแถวล่าสุดภายใน lock แล้วตรวจ updatedAt ที่หน้าเว็บถือไว้ · ปรับ ax.me ตามแถวล่าสุด */
function reviewFresh_(ax, base) {
  ax.tabs = reviewTabsNow_(); // แท็บที่เปิดไว้ก่อนได้ล็อกให้ค่าเก่า จะไม่เห็นว่ามีคนบันทึกไปแล้ว (KBS-91)
  checkCols_(ax.tabs.reviews, REVIEW_COLS); // เขียนทั้งแถวตามตำแหน่ง: คอลัมน์ถูกย้ายแล้วยังเขียน = คะแนนที่ให้ไว้หายทั้งคำขอ (KBS-95)
  var rec = reviewRows_(ax.tabs.reviews).byId[ax.id];
  if (!rec || !rec.obj.reviewer) throw new Error('คำขอ ' + ax.id + ' ยังไม่ได้มอบหมายให้กรรมการ');
  if (ax.staff.role === 'reviewer' && rec.obj.reviewer !== ax.staff.email) throw new Error('คำขอ ' + ax.id + ' ไม่ได้รับมอบหมายให้คุณแล้ว');
  ax.me = reviewActing_(ax.staff, rec.obj);
  ax.kase = caseRows_()[ax.id];
  var seen = String(base == null ? '' : base);
  if (seen !== String(rec.obj.updatedAt || '')) {
    // ผู้สมัครส่งเอกสารกลับหลังหน้านี้โหลด → บอกตรง ๆ กรรมการจะได้รู้ว่าเอกสารที่รอมาแล้ว (KBS-79)
    var back = docReqRows_(ax.tabs.docs, ax.id).some(function (r) { return r.obj.statusKey === 'returned' && String(r.obj.returnedAt || '') > seen; });
    throw new Error(back ? 'ผู้สมัครส่งเอกสารเพิ่มแล้ว' + MSG_REVIEW_STALE : MSG_REVIEW_CONFLICT);
  }
  return rec;
}

/**
 * คะแนนรายข้อ → ข้อความ JSON ที่เก็บใน 1 เซลล์ · ยาวเกิน REVIEW_ITEMS_JSON_MAX → บอกว่าต้องย่อความเห็นลงอีกเท่าไร (KBS-56)
 * '' = ยังไม่มีข้อที่ให้คะแนน
 */
function reviewItemsJson_(items) {
  if (!Object.keys(items).length) return '';
  var json = JSON.stringify(items);
  if (json.length > REVIEW_ITEMS_JSON_MAX) {
    throw new Error('ความเห็นรายข้อรวมกันยาวเกินที่ระบบเก็บได้ (' + REVIEW_ITEMS_JSON_MAX +
      ' ตัวอักษรต่อคำขอ) กรุณาย่อความเห็นลงอีกอย่างน้อย ' + (json.length - REVIEW_ITEMS_JSON_MAX) +
      ' ตัวอักษร (ระบบไม่ได้บันทึกครั้งนี้)');
  }
  return json;
}

/** เลขแถวล่าสุดของคำขอ: ผู้ดูแลอาจเรียง/ลบแถวหลังจากที่ระบบอ่านตำแหน่งไว้ */
function reviewRowNow_(sh, row, id) {
  if (String(cellValue_(sh.getRange(row, 1).getValue())).trim() === id) return row;
  var again = reviewRows_(sh).byId[id];
  if (!again) throw new Error('ไม่พบคำขอ ' + id + ' ในแท็บ "' + SHEET_REVIEWS + '" (แถวอาจถูกลบ)');
  return again.row;
}

/** สรุปคะแนน → คอลัมน์สรุปในแท็บ "การให้คะแนน" */
function reviewCells_(s) {
  return {
    total: s.checked ? s.total : '',
    bySection: s.sections.filter(function (x) { return x.max > 0; }).map(function (x) { return x.title + ' ' + x.score + '/' + x.max; }).join(' · '),
    gates: 'ผ่าน ' + s.gates.pass + '/' + s.gates.total + (s.gates.fail.length ? ' · ไม่ผ่าน ' + s.gates.fail.join(', ') : ''),
    disqualify: s.disqualify.join(', '),
    result: REVIEW_RESULT[s.result] || ''
  };
}

/** เขียนแถว (ตรวจว่าแถวนั้นยังเป็นคำขอเดิม — ผู้ดูแลอาจเรียง/ลบแถวระหว่างนั้น) + คอลัมน์สรุป */
function reviewWrite_(ax, rec, o, items) {
  // ผู้สมัครส่งเอกสารกลับพร้อมกับที่หน้านี้บันทึก (คนละโปรเจกต์ lock ไม่กันกัน) → ไม่เขียน "รอเอกสารเพิ่ม" ทับ
  if (o.status === REVIEW_STATUS.waiting && !docReqOpen_(docReqRows_(ax.tabs.docs, ax.id))) o.status = REVIEW_STATUS.doing;
  var s = reviewSummary_(ax.award, caseMerge_(ax.award, items, ax.kase), ax.productType), cells = reviewCells_(s);
  o.items = reviewItemsJson_(caseMerge_(ax.award, items)); // ข้อประวัติคดีเก็บแยก (StaffCase.gs)
  Object.keys(cells).forEach(function (k) { o[k] = cells[k]; });
  var sh = ax.tabs.reviews, row = reviewRowNow_(sh, rec.row, ax.id);
  var copy = {};
  REVIEW_COLS.forEach(function (c) { copy[c[0]] = o[c[0]] === undefined || o[c[0]] === null ? '' : o[c[0]]; });
  sh.getRange(row, 1, 1, REVIEW_COLS.length).setValues([objToRow_(REVIEW_COLS, copy)]);
  return s;
}

/** สถานะล่าสุดที่ส่งไปหน้าเว็บ · role = บทบาทหลังการเขียนครั้งนี้ (ส่งผล/ปลดล็อกแล้วบทบาทของผู้ดูแลที่เป็นกรรมการเองเปลี่ยน) */
function reviewState_(ax, o, summary) {
  o.statusKey = reviewStatusKey_(o.status);
  var pub = reviewPublic_(o), me = reviewActing_(ax.staff, o);
  pub.items = caseMerge_(ax.award, pub.items, ax.kase);
  if (ax.staff.role !== 'admin') pub.adminEditedBy = ''; // กรรมการรู้ว่าผู้ดูแลแก้ แต่ไม่ส่งอีเมลผู้ดูแล (KBS-74)
  return { review: pub, summary: summary || reviewSummary_(ax.award, pub.items, ax.productType), canEdit: reviewCanEdit_(me, pub.status), role: me.role };
}

/** ไฟล์ต่อช่อง · since (เวลาที่ขอเอกสารเพิ่มครั้งแรก) → ไฟล์ที่อัปโหลดหลังจากนั้น = ส่งเพิ่ม (KBS-50) */
function reviewFilesMap_(appId, since) {
  var map = {}, sub = String(since || '').slice(0, 19);
  filesOf_(appId).forEach(function (f) {
    var up = String(f.uploadedAt || '');
    (map[f.slot] = map[f.slot] || []).push({
      id: String(f.fileId || ''), name: String(f.name || ''), sizeKb: finiteIn_(f.sizeKb, 0, Infinity) || 0, uploadedAt: up,
      extra: !!sub && /^\d{4}-\d{2}-\d{2}T/.test(up) && up.slice(0, 19) > sub
    });
  });
  return map;
}

/* ---------------- API ---------------- */

/** เปิดคำขอเพื่อให้คะแนน: คำตอบผู้สมัคร ไฟล์ต่อช่อง คะแนนประเมินตนเองรายข้อ และคะแนนกรรมการ · seen = รหัสของข้อมูลที่เห็น ส่งกลับมาตอนบันทึกและส่งผล (reviewSeen_ — KBS-180) · app.self = คะแนนรวมที่ผู้สมัครประเมินตนเอง {lo, hi} จากแท็บใบสมัคร · งานของฉันแสดงค่านี้จนกว่าจะมีคะแนนของกรรมการหรือผลตรวจประวัติคดี (KBS-169, KBS-171, KBS-179) */
function apiReviewOpen(token, appId) {
  var ax = reviewAccess_(token, appId);
  var ap = {};
  Object.keys(ax.applicant).forEach(function (k) { if (REVIEW_APPLICANT_HIDDEN.indexOf(k) < 0) ap[k] = ax.applicant[k]; });
  var docRows = docReqRows_(ax.tabs.docs, ax.id);
  var files = reviewFilesMap_(ax.id, docReqFirstAt_(docRows));
  var st = reviewState_(ax, ax.rec.obj);
  var thresholds = {};
  QA_AWARD_ORDER.forEach(function (k) { thresholds[QA_AWARDS[k].code] = reviewThreshold_(QA_AWARDS[k].code); });
  var lo = finiteIn_(ax.app.scoreLo, 0, 100), hi = finiteIn_(ax.app.scoreHi, 0, 100);
  return {
    app: { id: ax.id, award: ax.award.code, awardId: ax.award.id, product: intakeProduct_(ax.applicant, ax.app.productType), applicant: ap, submittedAt: dayKey_(ax.app.submittedAt),
      self: lo !== null && hi !== null ? { lo: round1_(lo), hi: round1_(hi) } : null },
    answers: ax.data.answers && typeof ax.data.answers === 'object' ? ax.data.answers : {},
    files: files,
    self: reviewSelf_(ax.award, ax.data, files, ax.app.submittedAt),
    slots: reviewSlots_(ax.award, ax.data, files, ax.app.submittedAt),
    review: st.review, summary: st.summary, canEdit: st.canEdit, role: st.role,
    thresholds: thresholds, noteBelowSelf: reviewNoteBelowSelfOn_(),
    criteria: reviewCriteria_(ax.award), origItems: reviewOrigItems_(ax.tabs.log, ax.id, ax.rec.obj, st.review.adminItems),
    seen: reviewSeen_(ax),
    due: reviewDue_(), fileMaxMb: REVIEW_FILE_MAX_BYTES / 1024 / 1024,
    docReqs: docReqPublic_(docRows, ax.staff), docReqDays: docReqDefaultDays_(), docReqLast: docRequestLast_(), today: docReqToday_()
  };
}

/** คะแนนของข้อโดยไม่รวมความเห็น — กรรมการแก้แค่ความเห็นไม่นับว่าเปลี่ยนคะแนน (KBS-74) */
function reviewScoreKey_(v) {
  return JSON.stringify(v || null, function (k, x) { return k === 'note' ? undefined : x; });
}

/** เกณฑ์ของประเภทรางวัล (ข้อมูลล้วน — ชุดเดียวกับผู้สมัคร) ให้หน้าเว็บวาดช่องคะแนน */
function reviewCriteria_(award) {
  return JSON.parse(JSON.stringify({ id: award.id, code: award.code, title: award.title, short: award.short, sections: award.sections, photos: award.photos || [] }));
}

/**
 * คะแนนกรรมการก่อนผู้ดูแลแก้ (ค่า "from" ครั้งแรกที่ผู้ดูแลแก้ข้อนั้น หลังมอบหมายหรือหลังกรรมการแก้กลับครั้งล่าสุด) → {id: ค่า | null}
 * ให้ผู้ดูแลเห็นคะแนนกรรมการเดิมเป็นตัวเทา และกรรมการรู้ว่าข้อไหนถูกแก้จากอะไร
 */
function reviewOrigItems_(logSh, appId, rec, adminItems) {
  var out = {};
  if (!adminItems.length) return out;
  var want = bag_();
  adminItems.forEach(function (id) { want[id] = true; });
  var since = String(rec.assignedAt || '');
  var last = logSh.getLastRow();
  if (last < 2) return out;
  var adminLabel = STAFF_ROLES.admin;
  logSh.getRange(2, 1, last - 1, REVIEW_LOG_COLS.length).getValues().forEach(function (row) {
    var o = rowToObj_(REVIEW_LOG_COLS, row);
    var item = String(o.item || '');
    if (String(o.appId) !== appId || !want[item] || String(cellValue_(o.at)) < since) return;
    if (String(o.role) !== adminLabel) { delete out[item]; return; } // กรรมการแก้กลับ → นับใหม่จากค่าของกรรมการ (KBS-74)
    if (Object.prototype.hasOwnProperty.call(out, item)) return;
    var v = readJson_(o.from);
    out[item] = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  });
  return out;
}

/* ---------------- ไฟล์หลักฐาน (แผนหัวข้อ 8.5) ---------------- */

var REVIEW_FILE_MAX_BYTES = 11 * 1024 * 1024; // ผู้สมัครแนบได้ไม่เกิน 10 MB ต่อไฟล์ (Api.gs) เผื่อหัวไฟล์
var REVIEW_FILE_PREVIEW = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/;

/**
 * ส่งไฟล์หลักฐานผ่านเว็บแอป (base64) — ไม่เปิดแชร์ไฟล์ใน Drive · ตรวจสิทธิ์ทุกครั้ง:
 * ต้องเป็นกรรมการที่ได้รับมอบหมาย (ยังไม่ขอถอนตัว) หรือผู้ดูแล และ fileId ต้องเป็นไฟล์ของคำขอนี้ในแท็บ "ไฟล์แนบ" (ไม่ใช่ไฟล์อื่นใน Drive)
 */
function apiReviewFile(token, appId, fileId) {
  var ax = reviewAccess_(token, appId);
  if (ax.me.role === 'reviewer' && ax.rec.obj.statusKey === 'withdraw') throw new Error('คุณขอถอนตัวจากคำขอนี้แล้ว เปิดไฟล์ไม่ได้');
  return reviewFileOut_(ax, fileId);
}

/** อ่านไฟล์ของคำขอที่ตรวจสิทธิ์แล้ว (ax จาก reviewAccess_) — ใช้ร่วมกับโหมดนำเสนอ (KBS-105) */
function reviewFileOut_(ax, fileId) {
  var fid = String(fileId == null ? '' : fileId).trim();
  var rec = fid ? filesOf_(ax.id).filter(function (f) { return String(f.fileId) === fid; })[0] : null;
  if (!rec) throw new Error('ไม่พบไฟล์นี้ในคำขอ ' + ax.id);
  var file;
  try {
    file = DriveApp.getFileById(fid);
  } catch (e) {
    console.warn('review file ' + ax.id + ': ' + e);
    throw new Error('เปิดไฟล์ไม่ได้: ไม่พบไฟล์ใน Drive หรือ Drive ขัดข้องชั่วคราว (แจ้งผู้ดูแล พร้อมเลขคำขอ ' + ax.id + ')');
  }
  if (file.isTrashed()) throw new Error('เปิดไฟล์ไม่ได้: ไฟล์ถูกย้ายไปถังขยะใน Drive (แจ้งผู้ดูแล พร้อมเลขคำขอ ' + ax.id + ')');
  var size = Number(file.getSize()) || 0;
  if (size > REVIEW_FILE_MAX_BYTES) throw new Error('ไฟล์ใหญ่เกินกว่าจะเปิดผ่านหน้านี้ได้ (' + Math.round(size / 1048576) + ' MB) แจ้งผู้ดูแล');
  var blob = file.getBlob();
  var mime = String(file.getMimeType() || blob.getContentType() || 'application/octet-stream');
  var bytes = blob.getBytes(), shown = webMime_(mime, bytes);
  return {
    id: fid, name: safeFileName_(rec.name || file.getName(), mime), mime: shown, size: size, // นามสกุลตรงกับชนิดไฟล์เสมอ (KBS-73)
    preview: REVIEW_FILE_PREVIEW.test(shown), b64: Utilities.base64Encode(bytes)
  };
}

/**
 * บันทึกคะแนน (ร่างอัตโนมัติ) — patch: {items: {id: ค่า | null}, comment?, reasons?: {id|'comment': เหตุผล}, asSelf?}
 * ผู้ดูแลแก้: ทุกข้อที่เปลี่ยนต้องมี reasons[id] → เก็บค่าเดิม/ค่าใหม่ในประวัติ
 * asSelf = [เลขข้อ]: ข้อที่กรรมการกดส่งแล้วตอบว่ายืนยันตามผู้สมัคร (KBS-171) → เก็บเป็นคะแนนกรรมการตามปกติ และลงประวัติว่ายืนยันข้อใด
 *          ลงเฉพาะข้อที่ค่าที่บันทึกตรงกับที่ผู้สมัครเลือกจริง (reviewSameAsSelf_ — KBS-180) · true (หน้าจอรุ่นก่อน) = ตรวจทุกข้อใน patch
 * seen = รหัสจาก apiReviewOpen: ผู้สมัครแก้แล้วส่งใหม่หลังหน้านี้โหลด → ไม่บันทึก (reviewSeenCheck_ — KBS-180)
 */
function apiReviewSave(token, appId, patch, base, seen) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || (patch.items !== undefined && (!patch.items || typeof patch.items !== 'object' || Array.isArray(patch.items)))) {
    throw new Error('ข้อมูลไม่ถูกต้อง');
  }
  var ax = reviewAccess_(token, appId);
  var map = reviewItemMap_(ax.award);
  var clean = {};
  Object.keys(patch.items || {}).forEach(function (id) {
    if (!map[id]) throw new Error('ไม่มีข้อ ' + id + ' ในเกณฑ์ประเภทนี้');
    if (map[id].adminCheck) throw new Error('ข้อ ' + id + ' ผู้ดูแลบันทึกผลที่เมนู "ตรวจประวัติคดี"');
    clean[id] = reviewClean_(map[id], patch.items[id]);
  });
  var comment = patch.comment === undefined ? undefined : String(patch.comment == null ? '' : patch.comment).trim();
  if (comment !== undefined && comment.length > REVIEW_COMMENT_MAX) throw new Error('ความเห็นรวมยาวเกิน ' + REVIEW_COMMENT_MAX + ' ตัวอักษร');
  var reasons = patch.reasons && typeof patch.reasons === 'object' ? patch.reasons : {};
  var self = reviewSelf_(ax.award, ax.data, reviewFilesMap_(ax.id), ax.app.submittedAt);
  if (reviewNoteBelowSelfOn_()) Object.keys(clean).forEach(function (id) { reviewCheckNote_(map[id], clean[id], self[id], ax.productType); });

  return withLock_(function () {
    var rec = reviewFresh_(ax, base);
    reviewSeenCheck_(ax, seen, false);
    var o = rec.obj, st = o.statusKey, isAdmin = ax.me.role === 'admin';
    if (!isAdmin && st === 'done') throw new Error('ส่งผลคะแนนแล้ว แก้ไม่ได้ (ให้ผู้ดูแลปลดล็อก)');
    if (st === 'withdraw') throw new Error(isAdmin ? 'กรรมการขอถอนตัวแล้ว กรุณามอบหมายกรรมการใหม่ก่อน' : 'คุณขอถอนตัวจากคำขอนี้แล้ว แก้ไม่ได้');
    var items = reviewItemsOf_(o);
    var now = reviewStamp_(o.updatedAt);
    var changes = [];
    Object.keys(clean).forEach(function (id) {
      var before = items[id] ? JSON.stringify(items[id]) : '';
      var after = clean[id] ? JSON.stringify(clean[id]) : '';
      if (before === after) return;
      changes.push({ id: id, from: before, to: after, rescored: reviewScoreKey_(items[id]) !== reviewScoreKey_(clean[id]) });
      if (clean[id]) items[id] = clean[id]; else delete items[id];
    });
    if (comment !== undefined && comment !== String(o.comment || '')) {
      changes.push({ id: 'comment', label: 'ความเห็นรวม', from: String(o.comment || ''), to: comment });
      o.comment = comment;
    }
    // ตรวจก่อนเขียนประวัติ/แถว (ล้มที่นี่ = ไม่มีอะไรถูกเขียน)
    if (st === 'done' && changes.length) {
      // ผู้ดูแลแก้ผลที่ส่งแล้ว ต้องยังครบ — ล้างข้อ หรือเปลี่ยนคุณสมบัติเป็นผ่านแล้วข้ออื่นว่าง → ปฏิเสธ (KBS-56)
      var after = reviewSummary_(ax.award, caseMerge_(ax.award, items, ax.kase), ax.productType);
      if (!after.complete) {
        throw new Error('ส่งผลคะแนนแล้ว ต้องมีคะแนนครบทุกข้อ (ถ้าบันทึกจะขาดข้อ ' + after.missing.join(', ') +
          ') — ถ้าต้องการให้กรรมการให้คะแนนใหม่ ให้กด "ปลดล็อก" ก่อน (ระบบไม่ได้บันทึกครั้งนี้)');
      }
    }
    reviewItemsJson_(items);
    var adminItems = String(o.adminItems || '').split(/[\s,]+/).filter(String);
    if (isAdmin && changes.length) {
      var miss = changes.filter(function (c) { return !String(reasons[c.id] == null ? '' : reasons[c.id]).trim(); }).map(function (c) { return c.label || c.id; });
      if (miss.length) throw new Error('ผู้ดูแลแก้คะแนนต้องใส่เหตุผลทุกข้อที่แก้ (ยังไม่มีเหตุผล: ข้อ ' + miss.join(', ') + ')');
      changes.forEach(function (c) {
        reviewLog_(ax.tabs.log, ax.me, ax.id, c.label || c.id, c.from, c.to, String(reasons[c.id]).trim().slice(0, REVIEW_REASON_MAX));
        if (c.id !== 'comment' && adminItems.indexOf(c.id) < 0) adminItems.push(c.id);
      });
      o.adminItems = adminItems.join(', ');
      o.adminEditedAt = now;
      o.adminEditedBy = ax.me.email;
    } else {
      // กรรมการแก้คะแนนข้อที่ผู้ดูแลแก้ไว้ → ลงประวัติ 1 แถว แล้วข้อนั้นกลับเป็นคะแนนของกรรมการ (KBS-74)
      changes.forEach(function (c) {
        var i = adminItems.indexOf(c.id);
        if (i < 0 || !c.rescored) return;
        reviewLog_(ax.tabs.log, ax.me, ax.id, c.id, c.from, c.to, '');
        adminItems.splice(i, 1);
      });
      o.adminItems = adminItems.join(', ');
      var asked = patch.asSelf === true ? null : Array.isArray(patch.asSelf) ? patch.asSelf.map(String) : [];
      var answers = ax.data.answers && typeof ax.data.answers === 'object' ? ax.data.answers : {};
      var confirmed = changes.filter(function (c) {
        return c.id !== 'comment' && c.rescored && (asked === null || asked.indexOf(c.id) >= 0) && reviewSameAsSelf_(map[c.id], clean[c.id], self[c.id], answers[c.id]);
      }).map(function (c) { return c.id; });
      if (confirmed.length) reviewLog_(ax.tabs.log, ax.me, ax.id, REVIEW_AS_SELF, '', confirmed.join(', '), '');
    }
    if (!isAdmin && st === 'todo' && changes.length) { o.status = REVIEW_STATUS.doing; o.startedAt = now; }
    if (changes.length) o.updatedAt = now;
    var s = reviewWrite_(ax, rec, o, items);
    return reviewState_(ax, o, s);
  });
}

/** ส่งผลคะแนน: ต้องครบทุกข้อ (หรือไม่ผ่านคุณสมบัติ) → ล็อก · seen = รหัสจาก apiReviewOpen: ผลตรวจประวัติคดีหรือใบสมัครเปลี่ยนหลังหน้านี้โหลด → ไม่ส่ง (KBS-180) */
function apiReviewSubmit(token, appId, base, seen) {
  var ax = reviewAccess_(token, appId);
  var map = reviewItemMap_(ax.award);
  var self = reviewSelf_(ax.award, ax.data, reviewFilesMap_(ax.id), ax.app.submittedAt);
  return withLock_(function () {
    var rec = reviewFresh_(ax, base);
    reviewSeenCheck_(ax, seen, true);
    var o = rec.obj, st = o.statusKey;
    if (st === 'done') throw new Error('ส่งผลคะแนนแล้ว');
    if (st === 'withdraw') throw new Error('ขอถอนตัวแล้ว ส่งผลไม่ได้');
    // ถือแท็บ "ขอเอกสารเพิ่ม" เป็นหลัก (แอปผู้สมัครอยู่คนละโปรเจกต์ lock ไม่กันกัน — สถานะในแท็บนี้อาจค้าง "รอเอกสารเพิ่ม")
    if (docReqOpen_(docReqRows_(ax.tabs.docs, ax.id))) throw new Error('ยังรอเอกสารเพิ่มจากผู้สมัคร — ยกเลิกการขอเอกสารก่อนจึงส่งผลได้');
    var items = reviewItemsOf_(o);
    var s = reviewSummary_(ax.award, caseMerge_(ax.award, items, ax.kase), ax.productType);
    if (!s.complete) throw new Error('ยังให้คะแนนไม่ครบ ' + s.missing.length + ' ข้อ: ข้อ ' + s.missing.join(', '));
    if (reviewNoteBelowSelfOn_()) Object.keys(items).forEach(function (id) { if (map[id] && !map[id].adminCheck) reviewCheckNote_(map[id], items[id], self[id], ax.productType); });
    var now = reviewStamp_(o.updatedAt);
    o.status = REVIEW_STATUS.done;
    o.submittedAt = now;
    if (!o.startedAt) o.startedAt = now;
    o.updatedAt = now;
    s = reviewWrite_(ax, rec, o, items);
    reviewLog_(ax.tabs.log, ax.me, ax.id, 'ส่งผลคะแนน', '', s.total + ' คะแนน · ' + (REVIEW_RESULT[s.result] || ''), '');
    return reviewState_(ax, o, s);
  });
}

/** ผู้ดูแลปลดล็อกผลที่ส่งแล้ว (ต้องมีเหตุผล) → กรรมการแก้ต่อได้ และได้อีเมลแจ้งพร้อมเหตุผล (KBS-80) → {...สถานะ, mailed, mailError} */
function apiReviewUnlock(token, appId, reason, base) {
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  var ax = reviewAccess_(token, appId, ['admin']);
  if (!why) throw new Error('กรุณาใส่เหตุผลที่ปลดล็อก');
  var reviewer = '';
  var out = withLock_(function () {
    var rec = reviewFresh_(ax, base);
    var o = rec.obj;
    reviewer = o.reviewer;
    if (o.statusKey !== 'done') throw new Error('คำขอนี้ยังไม่ได้ส่งผลคะแนน');
    var items = reviewItemsOf_(o);
    o.status = REVIEW_STATUS.doing;
    o.submittedAt = '';
    o.updatedAt = reviewStamp_(o.updatedAt);
    var s = reviewWrite_(ax, rec, o, items);
    reviewLog_(ax.tabs.log, ax.me, ax.id, 'ปลดล็อก', REVIEW_STATUS.done, REVIEW_STATUS.doing, why);
    return reviewState_(ax, o, s);
  });
  out.mailError = reviewMailReviewer_(reviewer, 'ปลดล็อกผลคะแนน คำขอ ' + ax.id, [
    'ผู้ดูแลปลดล็อกผลคะแนนของคำขอ ' + ax.id + ' (' + ax.award.title + ') แล้ว',
    'เหตุผล: ' + why,
    '',
    'คุณแก้คะแนนได้อีกครั้ง แก้เสร็จแล้วต้องกด "ส่งผลคะแนน" อีกครั้ง'
  ]);
  out.mailed = !out.mailError;
  return out;
}

/** กรรมการขอถอนตัว (มีส่วนได้เสีย) → แจ้งผู้ดูแลทางอีเมลให้มอบหมายคนอื่น */
function apiReviewWithdraw(token, appId, reason, base) {
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  var ax = reviewAccess_(token, appId);
  if (ax.rec.obj.reviewer !== ax.staff.email) throw new Error('คำขอ ' + ax.id + ' ไม่ได้รับมอบหมายให้คุณ'); // ผู้ดูแลขอถอนตัวแทนกรรมการไม่ได้
  if (!why) throw new Error('กรุณาใส่เหตุผลที่ขอถอนตัว');
  var out = withLock_(function () {
    var rec = reviewFresh_(ax, base);
    var o = rec.obj;
    if (o.statusKey === 'done') throw new Error('ส่งผลคะแนนแล้ว ขอถอนตัวไม่ได้ (ติดต่อผู้ดูแล)');
    if (o.statusKey === 'withdraw') throw new Error('ขอถอนตัวแล้ว');
    var prev = o.status;
    o.status = REVIEW_STATUS.withdraw;
    o.updatedAt = reviewStamp_(o.updatedAt);
    var s = reviewWrite_(ax, rec, o, reviewItemsOf_(o));
    reviewLog_(ax.tabs.log, ax.me, ax.id, 'ขอถอนตัว', prev, REVIEW_STATUS.withdraw, why);
    return reviewState_(ax, o, s);
  });
  reviewMailAdmins_('[' + getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570') + '] กรรมการขอถอนตัว: คำขอ ' + ax.id, [
    'กรรมการ ' + (ax.me.name || ax.me.email) + ' (' + ax.me.email + ') ขอถอนตัวจากการให้คะแนนคำขอ ' + ax.id,
    'เหตุผล: ' + why,
    '',
    'กรุณามอบหมายกรรมการคนใหม่ · ' + reviewMailOpen_('มอบหมายงาน')
  ].join('\n'));
  return out;
}

/** บรรทัดบอกวิธีเข้าระบบในอีเมลถึงเจ้าหน้าที่ — ข้อความและตัวตรวจลิงก์อยู่ที่ staffOpenLine_ ใน Config.gs (ไฟล์ร่วม, KBS-177) */
function reviewMailOpen_(menu) {
  return staffOpenLine_(menu);
}

/**
 * อีเมลถึงกรรมการ 1 คน (KBS-80) · เรียกหลังปลดล็อกเสมอ · ส่งไม่สำเร็จไม่ทำให้งานที่บันทึกแล้วล้ม
 * ห้ามใส่ชื่อ/ข้อมูลติดต่อผู้สมัคร และคะแนน — ใส่ได้แค่เลขคำขอ ประเภทรางวัล และเหตุผลที่ผู้ดูแลพิมพ์
 * → '' = ส่งแล้ว · ข้อความ = สาเหตุที่ไม่ได้ส่ง (หน้าเว็บแสดงให้ผู้ดูแลแจ้งกรรมการเอง)
 */
function reviewMailReviewer_(email, subject, lines, tail) {
  try {
    var to = findStaff_(email), due = reviewDue_().due;
    if (!canReview_(to)) return 'ไม่ได้ส่งอีเมลแจ้ง เพราะกรรมการคนนี้ถูกปิดใช้งานหรือเปลี่ยนบทบาทแล้ว';
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('โควตาอีเมลวันนี้หมด');
    var site = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570');
    var body = ['เรียน ' + (to.name || 'กรรมการ'), ''].concat(lines, '');
    if (due) body.push('ครบกำหนดส่งผลคะแนน: ' + thaiDateText_(due), '');
    body.push(reviewMailOpen_('งานของฉัน'), '');
    if (tail) body = body.concat(tail, '');
    body.push('อีเมลนี้ส่งจากระบบอัตโนมัติ', site);
    sendMail_(to.email, '[' + site + '] ' + subject, body.join('\n'));
    return '';
  } catch (e) {
    console.warn('reviewer mail failed: ' + e);
    return 'ส่งอีเมลแจ้งกรรมการไม่สำเร็จ (' + String(e && e.message || e).slice(0, 120) + ') — กรุณาแจ้งกรรมการเอง';
  }
}

/** อีเมลถึงผู้ดูแลที่ใช้งานอยู่ทุกคน (ส่งหลังปลดล็อก · ส่งไม่สำเร็จไม่ทำให้คำขอล้ม) */
function reviewMailAdmins_(subject, body) {
  var to = [];
  try { to = staffList_().filter(function (s) { return s.active && s.role === 'admin' && s.email; }).map(function (s) { return s.email; }); } catch (e) { to = []; }
  to.forEach(function (e) {
    try { sendMail_(e, subject, body); } catch (err) { console.warn('mail admin failed: ' + err); }
  });
}
