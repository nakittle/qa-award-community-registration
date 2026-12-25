/**
 * ระยะ 2: การให้คะแนน (แผนหัวข้อ 4, 5) — ส่วนที่ 2.1 (KBS-47): แท็บข้อมูล + ผู้ดูแลมอบหมายงาน + งานของฉัน
 *
 * แท็บใหม่ใน Sheet เดิม (สร้างเองเมื่อใช้ครั้งแรก หรือรัน setupStaff):
 *  - "การให้คะแนน"        1 แถว = คำขอ 1 รายการ (กรรมการ 1 คนต่อคำขอ, D2)
 *  - "ประวัติการให้คะแนน"  1 แถว = การเปลี่ยนแปลง 1 ครั้ง (มอบหมาย/เปลี่ยนกรรมการ/แก้คะแนน)
 *  - "ขอเอกสารเพิ่ม"       1 แถว = การขอ 1 ครั้ง (ใช้ในงาน 2.4)
 *
 * ข้อมูลที่ส่งไปหน้าเว็บ: เลขคำขอ ประเภทรางวัล/ผลิตภัณฑ์ จังหวัด · ไม่มีที่อยู่ เบอร์โทร อีเมล หรือชื่อบุคคลของผู้สมัคร
 * ชื่อสถานประกอบการ ชื่อผลิตภัณฑ์ และคะแนนรวมล่าสุด (เริ่มเท่าที่ผู้สมัครประเมินตนเอง — KBS-171): ผู้ดูแลเห็นทุกคำขอ · "งานของฉัน" เห็นเฉพาะคำขอของตัวเองและของเขตที่ตัวเองดูแล (KBS-169)
 * โฟลเดอร์ใน Drive ส่งให้ผู้ดูแลเท่านั้น (apiAssignList — KBS-83)
 * ชื่อแท็บ/คอลัมน์/สถานะอยู่ใน src/ReviewTabs.gs — แอปผู้สมัครอ่านสถานะ และเขียนตอนส่งเอกสารเพิ่มกลับ (KBS-51)
 */

// ชื่อแท็บ คอลัมน์ และสถานะ อยู่ใน src/ReviewTabs.gs (ไฟล์ร่วมกับแอปผู้สมัคร — KBS-51)
var REVIEW_ASSIGN_MAX = 300; // มอบหมายได้ครั้งละไม่เกินนี้ (กันคำขอเดียวใช้เวลานานเกินโควตา)
var REVIEW_REASON_MAX = 500;
var REVIEW_LABEL_MAX = 120; // ชื่อสถานประกอบการ/ผลิตภัณฑ์ที่แสดงในตาราง ยาวกว่านี้ตัดท้าย

/** บทบาทที่รับงานให้คะแนนได้ (KBS-83) */
var REVIEWER_ROLES = ['reviewer', 'admin'];
/** เจ้าหน้าที่คนนี้ทำงานให้คะแนนได้ตอนนี้ไหม (ใช้งานอยู่และบทบาทถูกต้อง) */
function canReview_(s) { return !!s && s.active && REVIEWER_ROLES.indexOf(s.role) >= 0; }

/** เวลาปัจจุบันแบบข้อความ (เวลากรุงเทพ) — เก็บใน Sheet เป็นข้อความ ส่งกลับหน้าเว็บได้ */
function staffNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss");
}

/**
 * แท็บตามชื่อ — ถ้ายังไม่มีสร้างพร้อมหัวคอลัมน์ · มีอยู่แล้วตรวจ/ปรับหัวคอลัมน์ (migrateTabCols_)
 * เรียกภายใน lock หรือจาก setupStaff
 */
function ensureTab_(name, cols) {
  var ss = staffSs_();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function (c) { return c[1]; })])
      .setFontWeight('bold').setBackground('#e6f2ee');
    sh.setFrozenRows(1);
  } else {
    migrateTabCols_(sh, cols);
  }
  return sh;
}

/**
 * เทียบหัวคอลัมน์กับ cols ตามลำดับ โดยไม่แตะ Sheet (ใช้ก่อนปรับแท็บ และในตัวตรวจระบบ — KBS-69)
 * → {ops: [{insert, col}] คอลัมน์ที่ขาด, bad: null | {col, want, got} หัวคอลัมน์แรกที่ไม่รู้จัก ว่าง หรือสลับลำดับ}
 */
function tabColsPlan_(sh, cols) {
  var want = cols.map(function (c) { return c[1]; });
  var width = Math.max(sh.getLastColumn(), want.length);
  var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); });
  var restEmpty = function (i) { return head.slice(i).every(function (h) { return !h; }); };
  var ops = [];
  for (var i = 0; i < want.length; i++) {
    if (head[i] === want[i]) continue;
    if (restEmpty(i)) {
      ops.push({ insert: false, col: i + 1 }); // คอลัมน์ใหม่ต่อท้าย
    } else if (head[i] && want.indexOf(head[i], i + 1) > i) {
      ops.push({ insert: true, col: i + 1 }); // คอลัมน์ใหม่แทรกกลาง: คอลัมน์เดิมตรงนี้เลื่อนไปทางขวาพร้อมข้อมูล
      head.splice(i, 0, '');
    } else {
      return { ops: ops, bad: { col: i + 1, want: want[i], got: head[i] || '' } };
    }
    head[i] = want[i];
  }
  return { ops: ops, bad: null };
}

/**
 * หัวคอลัมน์ต้องตรงกับ cols ตามลำดับ (โค้ดอ่าน/เขียนตามตำแหน่งคอลัมน์) — KBS-56
 * แท็บที่สร้างด้วยโค้ดรุ่นก่อน (เช่น "การให้คะแนน" รุ่น KBS-47 ยังไม่มี "ข้อที่ผู้ดูแลแก้" / "ผลรางวัล" และ updatedAt อยู่คอลัมน์ 16)
 *   → แทรกคอลัมน์ที่ขาดตรงตำแหน่งที่ถูก ข้อมูลเดิมเลื่อนตามหัวคอลัมน์ของตัวเอง ไม่หาย
 * หัวคอลัมน์ที่ไม่รู้จัก ว่าง หรือสลับลำดับ → หยุดพร้อมบอกผู้ดูแลว่าคอลัมน์ไหน (ไม่เดา ไม่เขียนทับ)
 * คอลัมน์ที่ผู้ดูแลเพิ่มเองต่อท้าย (หลังคอลัมน์สุดท้ายของระบบ) ไม่แตะ · → true ถ้าแก้หัวคอลัมน์
 */
function migrateTabCols_(sh, cols) {
  // วางแผนก่อน — หัวคอลัมน์ผิดตรงไหนก็หยุดก่อนแตะ Sheet (ไม่แทรกคอลัมน์ไปครึ่งทางแล้วค่อยพบว่าผิด)
  var plan = tabColsPlan_(sh, cols);
  if (plan.bad) {
    throw new Error('แท็บ "' + sh.getName() + '" คอลัมน์ที่ ' + plan.bad.col + ' ควรเป็น "' + plan.bad.want + '" แต่พบ "' + (plan.bad.got || '(ว่าง)') +
      '" — ผู้ดูแลกรุณาแก้: ' + colFix_(sh, cols));
  }
  plan.ops.forEach(function (op) {
    if (op.insert) sh.insertColumnBefore(op.col);
    sh.getRange(1, op.col).setValue(cols[op.col - 1][1]);
  });
  var changed = plan.ops.length > 0;
  if (changed) console.warn('migrateTabCols_: ปรับหัวคอลัมน์แท็บ ' + sh.getName());
  return changed;
}

/** วิธีแก้หัวคอลัมน์ที่ไม่ตรง: แถวหัวหายหรือคอลัมน์เลื่อนต้องเอากลับ (พิมพ์หัวทับแล้วข้อมูลจะผิดช่อง) · แค่เปลี่ยนชื่อ แก้ชื่อได้เลย (KBS-88) */
function colFix_(sh, cols) {
  var p = colsProblem_(sh, cols);
  return p ? ADMIN_FIX[p.kind] : 'แก้ชื่อหัวคอลัมน์ให้ตรง';
}

/**
 * แท็บการให้คะแนนที่หายไปทั้งที่แท็บอื่นในชุดเดียวกันยังมีข้อมูล = ถูกลบหรือเปลี่ยนชื่อ (KBS-88)
 * ถ้าสร้างแท็บเปล่าแทน งานที่มอบหมายและคะแนนจะหายจากทุกหน้าโดยไม่มีใครรู้ว่าแท็บเดิมยังอยู่
 */
function lostReviewTabs_() {
  var ss = staffSs_(), lost = [], used = false;
  [SHEET_REVIEWS, SHEET_REVIEW_LOG, SHEET_DOC_REQ].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) lost.push(name);
    else if (sh.getLastRow() > 1) used = true;
  });
  return used ? lost : [];
}

function tabGone_(names) {
  return new Error('ไม่พบแท็บ "' + names.join('" และ "') + '" — ' + ADMIN_FIX.tab + ' · ถ้าตั้งใจเริ่มใหม่ ให้เพิ่มแท็บเปล่าชื่อเดิม');
}

function ensureReviewTabs_() {
  var lost = lostReviewTabs_();
  if (lost.length) throw tabGone_(lost);
  return {
    reviews: ensureTab_(SHEET_REVIEWS, REVIEW_COLS),
    log: ensureTab_(SHEET_REVIEW_LOG, REVIEW_LOG_COLS),
    docs: ensureTab_(SHEET_DOC_REQ, DOC_REQ_COLS)
  };
}

/** ลายเซ็นของหัวคอลัมน์ทั้ง 3 แท็บ — เปลี่ยนเมื่อโค้ดเพิ่มคอลัมน์ (แคช "ตรวจแล้ว" เก่าจะไม่ถูกใช้) */
function reviewSchemaKey_() {
  var s = [REVIEW_COLS, REVIEW_LOG_COLS, DOC_REQ_COLS].map(function (cols) { return cols.map(function (c) { return c[1]; }).join('|'); }).join('#');
  return 'staffTabs:' + sha256_(s).slice(0, 16);
}
var REVIEW_SCHEMA_TTL = 300; // วินาที — ตรวจหัวคอลัมน์ใหม่อย่างน้อยทุก 5 นาที (บันทึกอัตโนมัติไม่ต้องอ่านหัวคอลัมน์ทุกครั้ง)

/**
 * แท็บทั้ง 3 — มีครบและตรวจหัวคอลัมน์แล้วไม่นาน (แคช) → ไม่ต้องถือ lock
 * ไม่งั้นสร้าง/ตรวจ/ปรับหัวคอลัมน์ภายใน lock (ensureReviewTabs_)
 */
function reviewTabs_() {
  var cache = CacheService.getScriptCache(), key = reviewSchemaKey_();
  var ready = function () {
    var t = reviewSheets_();
    return t.reviews && t.log && t.docs && t.reviews.getLastRow() > 0 && t.log.getLastRow() > 0 && t.docs.getLastRow() > 0 && cache.get(key) ? t : null;
  };
  return ready() || withLock_(function () {
    var t = ready(); // คนที่ได้คิวก่อนเพิ่งตรวจไปแล้ว: 15 คนเปิดพร้อมกันเคยรอถึง 24 วินาที (KBS-91)
    if (t) return t;
    t = ensureReviewTabs_();
    try { cache.put(key, '1', REVIEW_SCHEMA_TTL); } catch (e) { /* แคชเต็ม/ขัดข้อง = ตรวจใหม่ครั้งหน้า */ }
    return t;
  });
}

function reviewSheets_() {
  var ss = staffSs_();
  return { reviews: ss.getSheetByName(SHEET_REVIEWS), log: ss.getSheetByName(SHEET_REVIEW_LOG), docs: ss.getSheetByName(SHEET_DOC_REQ) };
}

/** 3 แท็บที่เปิดใหม่ — เรียกระหว่างถือล็อกเท่านั้น · แท็บหาย → ข้อความบอกผู้ดูแล (KBS-88) */
function reviewTabsNow_() {
  var t = reviewSheets_();
  return t.reviews && t.log && t.docs ? t : ensureReviewTabs_();
}

/**
 * แถวทั้งหมดในแท็บ "การให้คะแนน" → { byId: {appId: {row, obj}}, list: [...], all: [...] } · all = ทุกแถวรวมแถวซ้ำ (ใช้ในตัวตรวจระบบเท่านั้น)
 * เลขคำขอซ้ำ (ผู้ดูแลพิมพ์เองหรือคัดลอกแถว) ใช้แถวล่างสุด ทั้งใน byId และ list — คำขอเดียวไม่ขึ้นสองที่ (KBS-180) · แถวว่างข้าม
 */
function reviewRows_(sh) {
  var out = { byId: bag_(), list: [], all: [] };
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
  out.all = out.list;
  out.list = out.all.filter(function (rec) { return out.byId[rec.obj.appId] === rec; });
  return out;
}

/**
 * ก่อนนำคะแนนไปแสดงหรือส่งออก: แท็บหายหรือคอลัมน์เลื่อน = หยุดพร้อมวิธีแก้ ไม่ให้เห็นผลที่ผิด (KBS-88)
 * ยังไม่เคยใช้ = ผ่าน ไม่สร้างแท็บ · ตัวตรวจระบบ (StaffCheck.gs) ห้ามเรียก เพราะอาจปรับหัวคอลัมน์
 */
function guardReviews_() {
  if (!staffSs_().getSheetByName(SHEET_REVIEWS) && !lostReviewTabs_().length) return;
  checkCols_(reviewTabs_().reviews, REVIEW_COLS); // ตรวจเองอีกครั้ง ไม่รอรอบตรวจ 5 นาทีของ reviewTabs_
}

/** "ข้อ" ของแถวประวัติเมื่อกรรมการกดส่งแล้วยืนยันข้อที่เหลือตามผู้สมัคร · ค่าใหม่ = เลขข้อที่ยืนยัน (KBS-171) */
var REVIEW_AS_SELF = 'ยืนยันตามผู้สมัคร';
/** ท้ายชื่อ "ข้อ" ของแถวประวัติที่เก็บคะแนนของกรรมการคนก่อน — เป็นสำเนา ไม่ใช่ความเคลื่อนไหว (StaffProgress.gs ข้าม) */
var REVIEW_OLD_SUFFIX = 'ของกรรมการเดิม';
function reviewLog_(sh, by, appId, item, from, to, reason) {
  sh.appendRow(objToRow_(REVIEW_LOG_COLS, {
    at: staffNow_(), by: by.email, role: STAFF_ROLES[by.role] || by.role, appId: appId, item: item,
    from: from == null ? '' : String(from), to: to == null ? '' : String(to), reason: reason || ''
  }));
  progressCacheClear_(); // มอบหมาย/ส่งผล/ปลดล็อก/ขอเอกสาร ฯลฯ → Dashboard ติดตามคะแนนเห็นทันที (KBS-30)
}

/** จำนวนข้อที่กรรมการต้องตรวจในรางวัลนี้ (คุณสมบัติ + ข้อคะแนน ไม่รวมข้อที่ผู้ดูแลตรวจ — KBS-142) */
function reviewItemCount_(award) {
  var n = 0;
  award.sections.forEach(function (s) { n += s.items.filter(function (it) { return !it.adminCheck; }).length; });
  return n;
}

/** จำนวนข้อที่กรรมการให้คะแนนแล้ว (จาก JSON รายข้อ — อ่านไม่ได้ = 0) */
function reviewChecked_(json, award) {
  var o = readJson_(json);
  return o && typeof o === 'object' ? Object.keys(award ? caseMerge_(award, o) : o).length : 0;
}

/** ข้อความที่ผู้สมัครพิมพ์ → บรรทัดเดียว ไม่เกิน REVIEW_LABEL_MAX ตัวอักษร */
function reviewLabel_(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > REVIEW_LABEL_MAX ? s.slice(0, REVIEW_LABEL_MAX) + '…' : s;
}

/**
 * คำขอที่ส่งแล้ว (ไม่อ่าน JSON) → [{id, award, product, province, region, sent, name, productName, self}]
 * name, productName: ชื่อที่ผู้สมัครพิมพ์ (ตัดความยาว) · self: คะแนนรวมที่ผู้สมัครประเมินตนเอง {lo, hi} — ช่องว่างหรืออ่านไม่ได้ = null (KBS-169)
 * forAdmin = true: เพิ่ม folder (id โฟลเดอร์ของคำขอใน Drive) — ส่งให้ผู้ดูแลเท่านั้น (KBS-83)
 */
function submittedApps_(forAdmin, reopened) {
  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var need = ['id', 'award', 'status', 'submittedAt', 'productType', 'province', 'name', 'productName', 'scoreLo', 'scoreHi'].concat(forAdmin ? ['folder'] : []);
  var width = 0;
  need.forEach(function (k) { width = Math.max(width, colIndex_(APP_COLS, k) + 1); });
  var cols = APP_COLS.slice(0, width);
  var out = [];
  sh.getRange(2, 1, last - 1, width).getValues().forEach(function (r) {
    var o = rowToObj_(cols, r);
    var award = intakeAward_(o);
    // ใบที่ผู้ดูแลเปิดให้แก้ไขและผู้สมัครยังไม่ส่งใหม่ (KBS-163): เป็นร่างที่มีเวลาส่งครั้งแรก
    if (reopened && o.id && award && o.status === STATUS_DRAFT && o.submittedAt) {
      reopened.push({ id: String(o.id), award: award.code, name: reviewLabel_(o.name), productName: reviewLabel_(o.productName), province: staffProvinceOf_(o.province) });
    }
    if (!o.id || !award || o.status !== STATUS_SUBMITTED) return;
    var prov = staffProvinceOf_(o.province);
    var lo = finiteIn_(o.scoreLo, 0, 100), hi = finiteIn_(o.scoreHi, 0, 100);
    var a = {
      id: String(o.id), award: award.code, product: intakeProduct_({}, o.productType),
      province: prov, region: prov ? qaRegionOf_(prov) : null, sent: dayKey_(o.submittedAt),
      name: reviewLabel_(o.name), productName: reviewLabel_(o.productName),
      self: lo !== null && hi !== null ? { lo: round1_(lo), hi: round1_(hi) } : null
    };
    if (forAdmin) {
      a.folder = (/\/folders\/([\w-]+)/.exec(String(o.folder || '')) || [])[1] || '';
    }
    out.push(a);
  });
  return out;
}

/** เลขคำขอทุกสถานะในแท็บ "ใบสมัคร" → {id: true} */
function appIds_() {
  var out = bag_(), sh = sheet_(SHEET_APPS), last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { out[String(cellValue_(r[0]))] = true; });
  return out;
}

/** ตัวอ่าน reviewWithdrawn_ ที่อ่านแท็บประวัติครั้งเดียวเมื่อต้องใช้ → function () → {เลขคำขอ: {อีเมล: true}} */
function withdrawnLoader_() {
  var gone = null;
  return function () {
    if (!gone) {
      var log = staffSs_().getSheetByName(SHEET_REVIEW_LOG);
      gone = log ? reviewWithdrawn_(log) : bag_();
    }
    return gone;
  };
}

/* ---------------- ผู้ดูแล: มอบหมายงาน ---------------- */

/**
 * กรรมการที่ขอถอนตัวจากคำขอ และหลังจากนั้นยังไม่ได้รับมอบหมายคืน (แท็บประวัติเรียงตามเวลา) → {เลขคำขอ: {อีเมล: true}}
 * ใช้ถามผู้ดูแลก่อนให้คำขอกับคนที่อาจมีส่วนได้เสีย (KBS-79)
 */
function reviewWithdrawn_(logSh) {
  var out = bag_(), last = logSh.getLastRow();
  if (last < 2) return out;
  logSh.getRange(2, 1, last - 1, REVIEW_LOG_COLS.length).getValues().forEach(function (r) {
    var o = rowToObj_(REVIEW_LOG_COLS, r);
    var id = String(o.appId || '').trim(), item = String(o.item || '').trim();
    if (item === 'ขอถอนตัว') (out[id] = out[id] || bag_())[String(o.by || '').trim().toLowerCase()] = true;
    if (item === 'กรรมการ' && out[id]) delete out[id][String(o.to || '').trim().toLowerCase()];
  });
  return out;
}

/**
 * รายการคำขอที่ส่งแล้วพร้อมกรรมการที่ได้รับมอบหมาย + รายชื่อคนที่รับงานได้ (ผู้ดูแลเท่านั้น)
 * ใช้ทั้งหน้า "มอบหมายงาน" และ "จัดการคำขอ" (KBS-83)
 * status: none (ยังไม่มอบหมาย) | todo | doing | waiting | done | withdraw
 * checked / items: จำนวนข้อที่ให้คะแนนแล้ว / ทั้งหมด
 * score, result: เฉพาะคำขอที่ส่งผลแล้ว คิดจากคะแนนรายข้อด้วยเกณฑ์ชุดเดียวกับหน้าให้คะแนนและหน้าติดตาม (ไม่อ่านช่องสรุปใน Sheet)
 * withdrew: อีเมลกรรมการที่ขอถอนตัวจากคำขอนี้ไว้ (มีเฉพาะคำขอที่มีคนถอนตัว)
 * pool: true = ยังไม่มีผู้ดูแล และกรรมการในเขตแบ่งกันเอง · region: {on: ตั้งวันเปิดรับแล้ว (มอบหมายตามเขตทำงาน), none: เขตที่ยังไม่มีกรรมการ} (KBS-141, KBS-167)
 * reviewers: กรรมการทุกคน + ผู้ดูแลที่ใช้งานอยู่หรือยังมีงาน
 * reopened: คำขอที่ผู้ดูแลเปิดให้ผู้สมัครแก้ไขและยังไม่ส่งใหม่ [{id, award, name, productName, province}] (KBS-163)
 */
function apiAssignList(token) {
  requireStaff_(token, ['admin']);
  var tabs = reviewTabs_();
  var reopened = [];
  var plan = regionPlan_(), list = submittedApps_(true, reopened);
  var rv = regionSync_(list, plan); // เขตที่มีกรรมการคนเดียว: มอบหมายก่อนอ่านรายการ (KBS-141)
  var gone = reviewWithdrawn_(tabs.log), cases = caseRows_();
  var load = bag_();
  var apps = list.map(function (a) {
    var r = rv.byId[a.id];
    var o = r ? r.obj : null;
    var award = QA_AWARDS[awardIdOf_(a.award)];
    if (o && o.reviewer) load[o.reviewer] = (load[o.reviewer] || 0) + 1;
    a.reviewer = o ? o.reviewer : '';
    a.status = o && o.reviewer ? o.statusKey : 'none';
    if (a.status === 'none' && regionTeamOf_(plan, a).length > 1) a.pool = true;
    a.assignedAt = o ? dayKey_(o.assignedAt) : '';
    a.checked = a.status === 'none' ? 0 : reviewChecked_(o.items, award);
    a.items = reviewItemCount_(award);
    a.score = null;
    a.result = '';
    if (a.status === 'done') {
      var scored = readJson_(o.items);
      var sum = reviewSummary_(award, caseMerge_(award, scored && typeof scored === 'object' ? scored : {}, cases[a.id]), a.product);
      a.score = round1_(sum.total);
      a.result = sum.result;
    }
    var withdrew = Object.keys(gone[a.id] || {});
    if (withdrew.length) a.withdrew = withdrew;
    return a;
  });
  var reviewers = staffList_().filter(function (s) {
    return s.email && (s.role === 'reviewer' || s.role === 'admin' && (s.active || load[s.email]));
  }).map(function (s) {
    return { email: s.email, name: s.name, role: s.role, regions: s.regions, active: s.active, load: load[s.email] || 0 };
  });
  var none = Object.keys(QA_REGIONS).map(Number).filter(function (r) { return !plan.teams[r]; });
  return { apps: apps, reviewers: reviewers, region: { on: plan.on, none: none }, reopened: reopened, generatedAt: Date.now() };
}

/**
 * โฟลเดอร์รวมของทุกคำขอใน Drive (ผู้ดูแลเท่านั้น · KBS-83) → {id} · หาไม่พบ = {id: ''}
 * โปรเจกต์นี้ไม่มี ROOT_FOLDER_ID (อยู่ในแอปผู้สมัคร) จึงไล่ขึ้นจากโฟลเดอร์คำขอตามโครงใน src/Folders.gs
 * คืนเฉพาะ id — ระบบไม่แชร์โฟลเดอร์ให้ใคร ผู้ดูแลต้องมีสิทธิ์ใน Drive ด้วยบัญชี Google ของตัวเอง
 */
function apiDriveRoot(token) {
  requireStaff_(token, ['admin']);
  var tries = submittedApps_(true).filter(function (a) { return a.folder; }).slice(0, 5);
  for (var i = 0; i < tries.length; i++) {
    try {
      var id = driveRootOf_(tries[i].folder);
      if (id) return { id: id };
    } catch (e) {
      console.warn('drive root ' + tries[i].id + ': ' + e);
    }
  }
  return { id: '' };
}

/** คำขอ → สถานประกอบการ → จังหวัด → เขตสุขภาพที่ NN → โฟลเดอร์รวม · โครงไม่ตรง = '' */
function driveRootOf_(folderId) {
  var f = DriveApp.getFolderById(folderId);
  for (var up = 0; f && up < 6; up++) {
    var region = /^เขตสุขภาพที่ \d\d/.test(f.getName());
    var it = f.getParents();
    f = it.hasNext() ? it.next() : null;
    if (region) return f ? f.getId() : '';
  }
  return '';
}

/**
 * มอบหมายคำขอให้กรรมการหรือผู้ดูแล 1 คน (ผู้ดูแลเท่านั้นที่มอบหมายได้)
 * มอบหมายให้คนที่ระบุเขตอื่นได้ (KBS-171): อีเมลถึงคนนั้นบอกว่าเป็นคำขอนอกเขตที่ดูแล · คนในเขตยังเห็นว่าใครถืออยู่ (KBS-169)
 * items: [{id, from, again, redo}] — from = อีเมลกรรมการที่ผู้ดูแลเห็นตอนเลือก ('' = ยังไม่มอบหมาย)
 *        ถ้าไม่ตรงกับใน Sheet (มีคนมอบหมายจากหน้าจออื่นไปแล้ว) ข้ามรายการนั้น ไม่เขียนทับ
 *        again = true: ผู้ดูแลยืนยันให้กรรมการที่ขอถอนตัวจากคำขอนี้ไว้ทำต่อ (ไม่ยืนยัน = ข้าม) — KBS-79
 *        saw = สถานะที่ผู้ดูแลเห็นตอนเลือก: เปลี่ยนไปแล้ว (เช่น เห็นว่าส่งผลแล้ว แต่ถูกปลดล็อกและแก้คะแนนอยู่) = ข้าม — KBS-95
 *        redo = true: ผู้ดูแลยืนยันให้คนใหม่ให้คะแนนใหม่ทั้งที่ส่งผลแล้ว (ไม่ยืนยัน = ข้าม) — KBS-83
 * reason: บังคับเมื่อเปลี่ยนกรรมการของคำขอที่เริ่มให้คะแนนหรือส่งผลแล้ว
 * มอบหมายได้อย่างน้อย 1 รายการ → อีเมลถึงกรรมการ 1 ฉบับรวมทุกคำขอ (KBS-80)
 * → {assigned, items: [{id, status}] ที่มอบหมายสำเร็จ, skipped: [{id, reason}] ทุกรายการที่ไม่ได้มอบหมาย, mailed, mailError}
 */
function apiAssign(token, items, reviewerEmail, reason) {
  var me = requireStaff_(token, ['admin']);
  var wanted = assignWanted_(items);
  var email = String(reviewerEmail || '').trim().toLowerCase();
  var rev = null;
  staffList_().forEach(function (s) { if (s.email === email && REVIEWER_ROLES.indexOf(s.role) >= 0) rev = s; });
  if (!rev) throw new Error('ไม่พบกรรมการหรือผู้ดูแล ' + email + ' ในแท็บ "' + SHEET_STAFF + '"');
  if (!rev.active) throw new Error('กรรมการ ' + email + ' ถูกปิดใช้งานอยู่');
  return assignTo_(me, rev, wanted, reason);
}

/** รายการที่หน้าเว็บส่งมา → ตัดซ้ำและจัดรูปแบบ (ดู apiAssign) */
function assignWanted_(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('กรุณาเลือกคำขออย่างน้อย 1 รายการ');
  if (items.length > REVIEW_ASSIGN_MAX) throw new Error('มอบหมายได้ครั้งละไม่เกิน ' + REVIEW_ASSIGN_MAX + ' รายการ');
  var wanted = [];
  var seen = bag_();
  items.forEach(function (it) {
    var id = String(it && it.id || '').trim();
    if (!id || seen[id]) return;
    seen[id] = true;
    wanted.push({ id: id, from: String(it.from == null ? '' : it.from).trim().toLowerCase(), again: it.again === true, redo: it.redo === true, saw: String(it.saw == null ? '' : it.saw) });
  });
  return wanted;
}

/**
 * มอบหมาย wanted ให้ rev ในนาม me (ตรวจสิทธิ์แล้ว) — ใช้ทั้งผู้ดูแล (apiAssign) และกรรมการในเขต (apiRegionAssign)
 * deny(คำขอ, กรรมการตอนนี้, สถานะ, คนที่ขอถอนตัวจากคำขอนี้ {อีเมล: true}) → เหตุผลที่คนนี้มอบหมายคำขอนี้ไม่ได้ หรือ '' (มีเฉพาะกรรมการในเขต)
 */
function assignTo_(me, rev, wanted, reason, deny) {
  var email = rev.email;
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  var apps = bag_();
  submittedApps_().forEach(function (a) { apps[a.id] = a; });
  var allIds = appIds_(); // แยก "ยังไม่ได้ส่ง" ออกจาก "ไม่พบคำขอ"
  var returned = bag_(); // คำขอที่มอบหมายคืนให้คนเดิม → ข้อความต่อท้ายในอีเมล
  var outside = bag_(); // คำขอนอกเขตที่ rev ดูแล → ข้อความต่อท้ายในอีเมล (KBS-171)

  var res = withLock_(function () {
    var tabs = ensureReviewTabs_();
    var rv = reviewRows_(tabs.reviews);
    var gone = reviewWithdrawn_(tabs.log);
    var now = staffNow_();
    var out = { assigned: 0, items: [], skipped: [] };
    var skip = function (id, msg) { out.skipped.push({ id: id, reason: msg }); };
    // ตรวจทุกรายการก่อนเขียน: ต้องใส่เหตุผลแต่ไม่ได้ใส่ → ไม่เขียนอะไรเลย
    var plan = [];
    wanted.forEach(function (w) {
      var a = apps[w.id];
      if (!a) return skip(w.id, allIds[w.id] ? 'ยังไม่ได้ส่งใบสมัคร' : 'ไม่พบคำขอ');
      // กรรมการแบ่งกันเองได้เฉพาะคนของเขตนั้น · ผู้ดูแลมอบหมายข้ามเขตได้ (KBS-171)
      var away = rev.regions.length > 0 && rev.regions.indexOf(a.region) < 0;
      if (away && deny) {
        return skip(w.id, a.region ? 'กรรมการคนนี้ไม่ได้ดูแลเขตสุขภาพที่ ' + a.region : 'ไม่รู้เขตสุขภาพของคำขอนี้ เลือกคนที่ดูแลทุกเขต');
      }
      var cur = rv.byId[w.id];
      var curRev = cur ? cur.obj.reviewer : '';
      if (!deny && curRev !== w.from) return skip(w.id, 'มีการมอบหมายจากหน้าจออื่นแล้ว กรุณาโหลดรายการใหม่');
      var st = cur && curRev ? cur.obj.statusKey : 'todo';
      var no = deny && deny(a, curRev, st, gone[w.id] || {});
      if (no) return skip(w.id, no);
      if (w.saw && curRev && w.saw !== st) return skip(w.id, 'สถานะเปลี่ยนเป็น "' + REVIEW_STATUS[st] + '" แล้ว กรุณาโหลดรายการใหม่');
      var back = curRev === email && st === 'withdraw'; // คนเดิมที่ขอถอนตัว ได้งานคืน
      if (st === 'done' && !w.redo) return skip(w.id, 'ส่งผลคะแนนแล้ว เปลี่ยนกรรมการไม่ได้');
      if (curRev === email && !back) return skip(w.id, 'มอบหมายให้กรรมการคนนี้อยู่แล้ว');
      if (!w.again && (back || (gone[w.id] || {})[email])) return skip(w.id, 'กรรมการคนนี้ขอถอนตัวจากคำขอนี้แล้ว เลือกคนอื่น' + (deny ? '' : ' หรือมอบหมายอีกครั้งเพื่อยืนยัน'));
      plan.push({ id: w.id, cur: cur, curRev: curRev, back: back, done: st === 'done', started: st === 'doing' || st === 'waiting' || st === 'done' });
      if (away) outside[w.id] = ' (นอกเขตที่คุณดูแล · ' + (a.region ? 'เขตสุขภาพที่ ' + a.region : 'ไม่รู้เขตสุขภาพ') + ')';
    });
    if (plan.some(function (p) { return p.started; }) && !why) {
      throw new Error('คำขอที่กรรมการเริ่มให้คะแนนหรือส่งผลแล้ว ต้องใส่เหตุผลที่เปลี่ยนกรรมการ');
    }
    plan.forEach(function (p) {
      var o = p.cur ? p.cur.obj : {};
      // มีคนเรียงหรือลบแถวระหว่างมอบหมาย → ไม่เขียนทับคำขออื่น (KBS-95)
      try { if (p.cur) p.cur.row = reviewRowNow_(tabs.reviews, p.cur.row, p.id); } catch (e) { return skip(p.id, e.message); }
      var draft = p.cur ? String(o.items || '') : '';
      out.assigned++;
      if (p.back) {
        // คืนเฉพาะสถานะ: คะแนน วันที่มอบหมาย และข้อที่ผู้ดูแลแก้ยังเป็นของเดิม
        var st = docReqOpen_(docReqRows_(tabs.docs, p.id)) ? 'waiting' : draft || o.startedAt ? 'doing' : 'todo';
        var put = function (key, v) { tabs.reviews.getRange(p.cur.row, colIndex_(REVIEW_COLS, key) + 1).setValue(cellSafe_(v)); };
        put('status', REVIEW_STATUS[st]);
        put('updatedAt', reviewStamp_(o.updatedAt));
        reviewLog_(tabs.log, me, p.id, 'กรรมการ', email, email, why || 'มอบหมายคืนหลังขอถอนตัว');
        out.items.push({ id: p.id, status: st });
        returned[p.id] = reviewChecked_(draft) ? ' (มอบหมายคืน คะแนนที่ให้ไว้ยังอยู่)' : ' (มอบหมายคืน)';
        return;
      }
      // คำขอเอกสารที่ยังค้างเป็นของคำขอ ไม่ใช่ของกรรมการ: คนใหม่ต้องเห็นว่ายังรอผู้สมัคร และส่งผลไม่ได้จนกว่าจะได้เอกสารหรือยกเลิก (KBS-180)
      var waiting = docReqOpen_(docReqRows_(tabs.docs, p.id));
      assignRow_(tabs.reviews, p.cur, p.id, email, me.email, now, waiting ? 'waiting' : 'todo');
      reviewLog_(tabs.log, me, p.id, 'กรรมการ', p.curRev, email, why);
      // กรรมการใหม่เริ่มให้คะแนนใหม่ — คะแนนและความเห็นรวมของกรรมการเดิมเก็บไว้ในประวัติ ไม่หาย
      if (draft) reviewLog_(tabs.log, me, p.id, (p.done ? 'ผลคะแนน' : 'ร่างคะแนน') + REVIEW_OLD_SUFFIX, draft.slice(0, 45000), '', why);
      if (o.comment) reviewLog_(tabs.log, me, p.id, 'ความเห็นรวม' + REVIEW_OLD_SUFFIX, String(o.comment), '', why);
      out.items.push({ id: p.id, status: waiting ? 'waiting' : 'todo' });
    });
    return out;
  });
  // เหตุผลที่เปลี่ยนกรรมการไม่ใส่ในอีเมล — อาจเป็นเรื่องส่วนตัวของกรรมการคนเดิม
  var tell = res.assigned > 0 && !(deny && email === me.email); // กรรมการรับงานเอง ไม่ต้องส่งอีเมลถึงตัวเอง
  res.mailError = !tell ? '' : reviewMailReviewer_(email,
    'มอบหมายงานให้คะแนน ' + (res.assigned === 1 ? 'คำขอ ' + res.items[0].id : res.assigned + ' คำขอ'),
    ['คุณได้รับมอบหมายให้ประเมินคำขอต่อไปนี้', ''].concat(res.items.map(function (x) {
      return '- ' + x.id + ' ' + QA_AWARDS[awardIdOf_(apps[x.id].award)].title + (returned[x.id] || '') + (outside[x.id] || '');
    })),
    ['ถ้ามีส่วนได้เสียกับผู้สมัครรายใด ให้เปิดคำขอนั้นแล้วกด "มีส่วนได้เสีย / ขอถอนตัว" ผู้ดูแลจะมอบหมายให้กรรมการคนอื่น']);
  res.mailed = tell && !res.mailError;
  return res;
}

/** เขียนแถวมอบหมายใหม่ (ยังไม่เริ่มให้คะแนน) ทับแถวเดิมของคำขอ หรือเพิ่มแถว · status = 'todo' (ค่าเริ่มต้น) หรือ 'waiting' เมื่อยังรอเอกสารเพิ่มจากผู้สมัคร */
function assignRow_(sh, cur, id, email, by, now, status) {
  var next = {};
  REVIEW_COLS.forEach(function (c) { next[c[0]] = ''; });
  next.appId = id;
  next.reviewer = email;
  next.assignedAt = now;
  next.assignedBy = by;
  next.status = REVIEW_STATUS[status || 'todo'];
  next.updatedAt = now;
  var row = objToRow_(REVIEW_COLS, next);
  if (cur) sh.getRange(cur.row, 1, 1, REVIEW_COLS.length).setValues([row]);
  else sh.appendRow(row);
}

/* ---------------- กรรมการ: งานของฉัน ---------------- */

/**
 * คำขอที่ได้รับมอบหมาย (เฉพาะของผู้เรียก) + วันครบกำหนดส่งผลจากแท็บตั้งค่า reviewDueDate (D8 — ไม่ตั้ง = ไม่แสดง)
 * items: by = ชื่อของผู้เรียก · name, productName = ชื่อสถานประกอบการและชื่อผลิตภัณฑ์ (KBS-169)
 *        score = คะแนนรวมล่าสุด {lo, hi}: ข้อที่ให้แล้วใช้คะแนนกรรมการ ข้อประวัติคดีใช้ผลของผู้ดูแล ข้อที่ยังไม่มีค่านับตามผู้สมัคร (KBS-171, KBS-179 ดู reviewListScore_)
 * คำขอที่ผู้เรียกขอถอนตัวไว้ (มีส่วนได้เสีย) ไม่อยู่ในส่วนใดของผลลัพธ์ จนกว่าผู้ดูแลจะมอบหมายคืน (KBS-179)
 * others: คำขอของเขตที่ผู้เรียกดูแล ซึ่งคนอื่นถืออยู่ — เห็นว่าใครทำและสถานะ เปิดให้คะแนนแทนไม่ได้ (KBS-169 ดู regionOthers_)
 * region: คำขอในเขตที่รอแบ่งกัน + คนในเขต (เฉพาะกรรมการของเขตที่มีมากกว่า 1 คน — KBS-141 ดู StaffRegion.gs)
 */
function apiMyWork(token) {
  var me = requireStaff_(token, ['reviewer', 'admin']);
  guardReviews_();
  var plan = regionPlan_(), list = submittedApps_();
  var rv = regionSync_(list, plan);
  var mine = rv.list.filter(function (r) { return r.obj.reviewer === me.email && r.obj.statusKey !== 'withdraw'; });
  var apps = bag_();
  list.forEach(function (a) { apps[a.id] = a; });
  var seen = { cases: caseRows_(), load: appDataLoader_(), gone: withdrawnLoader_() };
  var region = regionWork_(me, plan, list, rv, seen);
  var items = [];
  mine.forEach(function (r) {
    var o = r.obj, a = apps[o.appId];
    if (!a) return; // คำขอถูกลบ/ยังไม่ส่ง (แถวที่ผู้ดูแลพิมพ์เอง)
    var it = {
      id: o.appId, award: a.award, product: a.product, status: o.statusKey,
      name: a.name, productName: a.productName, score: reviewListScore_(a, o, seen.cases[a.id], seen.load), by: staffLabel_(me),
      assignedAt: dayKey_(o.assignedAt), startedAt: dayKey_(o.startedAt), submittedAt: dayKey_(o.submittedAt),
      checked: reviewChecked_(o.items, QA_AWARDS[awardIdOf_(a.award)]), total: reviewItemCount_(QA_AWARDS[awardIdOf_(a.award)])
    };
    // ส่งต่อให้คนในเขตได้: คำขอของเขตที่ตัวเองดูแล และยังไม่ส่งผล
    if (region && o.statusKey !== 'done' && regionShared_(plan, me, a)) it.pass = a.region;
    items.push(it);
  });
  var due = reviewDue_();
  var out = { items: items, others: regionOthers_(me, plan, list, rv, region, seen), due: due.due, daysLeft: due.daysLeft, dueInvalid: due.dueInvalid };
  if (region) out.region = region;
  return out;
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
