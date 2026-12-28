/**
 * ฟังก์ชันที่หน้าเว็บเรียกผ่าน google.script.run
 * ทุกฟังก์ชันรับ token จากการเข้าระบบด้วยรหัสทางอีเมล (Auth.gs) → sessionEmail_(token) ได้อีเมลที่ยืนยันแล้ว
 * แล้วตรวจว่าใบสมัครเป็นของอีเมลนั้นก่อนอ่าน/เขียน (KBS-32 — เดิมรับอีเมลตรง ๆ ใครรู้อีเมลก็เข้าถึงได้)
 *
 * ค่าที่ส่งกลับหน้าเว็บต้องเป็น string/number/boolean/object/array เท่านั้น (ห้าม Date — google.script.run จะคืน null)
 */

var MAX_FILE_BYTES = 10 * 1024 * 1024;
var MAX_APPS_PER_EMAIL = 30; // เจ้าหน้าที่ช่วยกรอกแทนหลายรายได้ (KBS-148 เดิม 20)
var MAX_DELETED_PER_EMAIL = 20; // แบบร่างที่ลบได้ต่ออีเมล กันสร้างแล้วลบวนจนแท็บใบสมัครยาวไม่จบ (KBS-131)
var DELETED_MSG = 'ใบสมัครนี้ถูกลบแล้ว';
var TERMS_VERSION = '2570-5'; // ฉบับของข้อกำหนดที่ผู้สมัครต้องยอมรับก่อนสร้างใบสมัคร ตรงกับ VERSION ใน js_terms.html (KBS-127)
var MAX_FILES_PER_APP = 100; // กันพื้นที่ Drive ของบัญชีเจ้าของสคริปต์เต็ม (KBS-25) — ช่องแนบไฟล์มากสุด 36 ช่อง/ประเภท
var MAX_FILES_PER_REQUEST = 30; // ไฟล์ที่แนบเพิ่มได้ต่อการขอเอกสาร 1 รอบ แยกจาก 100 ไฟล์แรก: ส่งแล้วลบไฟล์เดิมไม่ได้ ถ้านับรวมจะส่งเอกสารที่ขอไม่ได้เลย (KBS-94)
var STORAGE_WARN_RATIO = 0.9; // ใช้พื้นที่รวมถึง 90% ของเพดาน → อีเมลเตือนผู้ดูแล 1 ครั้ง (KBS-36)
var STORAGE_FULL_MSG = 'พื้นที่เก็บไฟล์ของระบบเต็มแล้ว ขณะนี้แนบไฟล์เพิ่มไม่ได้ กรุณาแจ้งผู้ดูแลระบบ';
var FILE_LIMIT_MSG = 'ใบสมัครนี้แนบไฟล์ครบ ' + MAX_FILES_PER_APP + ' ไฟล์แล้ว กรุณาลบไฟล์ที่ไม่ใช้ หรือรวมหลายหน้าเป็น PDF ไฟล์เดียว';
var MAX_JSON_CHARS = 45000; // 1 เซลล์ใน Google Sheets เก็บได้ไม่เกิน 50,000 ตัวอักษร
// ชนิดไฟล์ที่รับ → ชื่อที่แสดงในข้อความ และรูปแบบเนื้อไฟล์ (pdf/jpg/png/ai ตรวจไบต์ตรง ๆ · Word แบบใหม่ = ZIP, แบบเก่า = OLE)
// KBS-126: ทุกช่องรับ PDF JPG PNG AI · word = เฉพาะช่องแบบฟอร์มประวัติความเป็นมา (template) · ช่องภาพประกอบรับเฉพาะ JPG PNG
// Word/Excel/PowerPoint ที่แนบไว้ก่อนหน้านี้ยังเปิดดูและดาวน์โหลดได้ · ไม่รับไฟล์ที่มีมาโคร (.docm)
var ALLOWED_MIME = {
  'application/pdf': { label: 'PDF', kind: 'pdf' },
  'image/jpeg': { label: 'JPG', kind: 'image' },
  'image/png': { label: 'PNG', kind: 'image' },
  'application/illustrator': { label: 'AI', kind: 'ai' }, // = AI_MIME (Store.gs)
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { label: 'Word', kind: 'ooxml', word: true },
  'application/msword': { label: 'Word', kind: 'ole', word: true }
};
var ALLOWED_TYPES_TEXT = 'PDF, JPG, PNG หรือ AI';
var TYPE_MSG = 'รับเฉพาะไฟล์ ' + ALLOWED_TYPES_TEXT + ' ไฟล์ชนิดอื่นกรุณาบันทึกเป็น PDF ก่อนแนบ';
var WORD_MSG = 'ช่องนี้รับเฉพาะไฟล์ ' + ALLOWED_TYPES_TEXT + ' (ไฟล์ Word แนบได้เฉพาะแบบฟอร์มประวัติความเป็นมา) กรุณาบันทึกเป็น PDF ก่อนแนบ';
var MACRO_MSG = 'ไฟล์นี้มีมาโคร ระบบไม่รับเพื่อความปลอดภัย กรุณาบันทึกเป็น PDF หรือ Word แบบใหม่ที่ไม่มีมาโคร (.docx) แล้วแนบอีกครั้ง';
var APPLICANT_KEYS = ['productType', 'herbForm', 'name', 'nameEn', 'chairman', 'address', 'province', 'siteLicense',
  'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'];
// siteLicense ไม่ถามบางประเภทผลิตภัณฑ์ ดู qaApplicantHidden (KBS-140)
var REQUIRED_APPLICANT = ['productType', 'name', 'chairman', 'address', 'province', 'siteLicense',
  'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'];
var MAXLEN_APPLICANT = 500;
var MAXLEN_ANSWER = 300;
var NUMERIC_ANSWER_KEYS = ['pct', 'total', 'passed', 'price', 'qty', 'value'];
var MAX_EMAIL_CHARS = 254;
var MAX_CHECKS = 100; // ข้อแบบติ๊กหลายช่องมีไม่ถึง 20 ช่อง — กันรายการยาวผิดปกติ
var CONFLICT_MSG = 'ใบสมัครนี้ถูกแก้ไขจากหน้าจออื่น ระบบจะโหลดข้อมูลล่าสุด';

/**
 * อีเมลที่รับ: ตัวอักษรอังกฤษ ตัวเลข และ . _ % + & ' - ขึ้นต้นด้วยตัวอักษร/ตัวเลข/_ (KBS-73)
 * รูปแบบอื่นทำให้ "คนละอีเมล" ในระบบเป็นกล่องจดหมายเดียวกัน เช่น "x,a@b.com" ส่งถึง a@b.com ด้วย
 * และ "'a@b.com" อ่านกลับจาก Sheet เป็น a@b.com → เดารหัสเกินเพดานหรือได้ session ของอีเมลคนอื่น
 */
function normEmail_(email) {
  var e = String(email || '').trim().toLowerCase();
  if (e.length > MAX_EMAIL_CHARS || !/^[a-z0-9_][a-z0-9._%+&'-]*@(?:[a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(e)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  return e;
}

function ownApp_(email, id) {
  var e = normEmail_(email);
  var hit = findApp_(id);
  if (!hit || String(hit.obj.email).trim().toLowerCase() !== e) throw new Error('ไม่พบใบสมัครนี้ในอีเมลของคุณ');
  if (hit.obj.status === STATUS_DELETED) throw new Error(DELETED_MSG);
  return hit;
}

/** ตรวจว่าแถว (จาก findAppLight_ หรือ appsByEmail_) เป็นใบสมัครของอีเมลนี้และยังไม่ถูกลบ — ข้อความเดียวกับ ownApp_ */
function ownRow_(email, obj) {
  if (!obj || String(obj.email).trim().toLowerCase() !== normEmail_(email)) throw new Error('ไม่พบใบสมัครนี้ในอีเมลของคุณ');
  if (obj.status === STATUS_DELETED) throw new Error(DELETED_MSG);
  return obj;
}

/**
 * เวลาแบบมีมิลลิวินาที — ใช้เป็นเลขเวอร์ชันของใบสมัครด้วย
 * ส่ง prev มาเพื่อรับประกันว่าค่าใหม่มากกว่าค่าเดิมเสมอ (กรณีบันทึกสองครั้งในมิลลิวินาทีเดียวกัน)
 */
function nowIso_(prev) {
  var d = new Date();
  var fmt = "yyyy-MM-dd'T'HH:mm:ss.SSS";
  var s = Utilities.formatDate(d, 'Asia/Bangkok', fmt);
  while (prev && s <= String(prev)) {
    d = new Date(d.getTime() + 1);
    s = Utilities.formatDate(d, 'Asia/Bangkok', fmt);
  }
  return s;
}

function award_(id) {
  var a = own_(QA_AWARDS, id);
  if (!a) throw new Error('ไม่พบประเภทรางวัล');
  return a;
}

function appSummary_(o) {
  return {
    id: o.id, award: o.award, status: o.status, name: o.name, productName: o.productName,
    updatedAt: o.updatedAt, submittedAt: o.submittedAt, scoreLo: o.scoreLo, scoreHi: o.scoreHi,
    fileCount: Number(o.fileCount) || 0
  };
}

/**
 * ตรวจว่าหน้าเว็บแก้จากเวอร์ชันล่าสุด (กันสองหน้าจอเขียนทับกัน) · ไม่ส่งเวอร์ชันมา = ถือว่าเก่า (KBS-37)
 * updatedAt = เวอร์ชันของ "ข้อมูลในฟอร์ม" เท่านั้น — แนบ/ลบไฟล์ไม่เปลี่ยนค่านี้ และไม่ส่งค่านี้กลับ
 * (เดิมแนบไฟล์แล้วหน้าจอที่ข้อมูลเก่าได้เวอร์ชันใหม่ไป แล้วบันทึกทับข้อมูลของอีกหน้าจอได้)
 */
function checkBase_(obj, baseUpdatedAt) {
  if (baseUpdatedAt == null || baseUpdatedAt === '' || String(baseUpdatedAt) !== String(obj.updatedAt)) throw new Error(CONFLICT_MSG);
}

/* ---------------- เข้าสู่ระบบ / รายการคำขอ ---------------- */

/** wantBoot = หน้าเว็บเปิดมาตอนเปิดเฉพาะเจ้าหน้าที่ จึงยังไม่มีข้อมูลชุดเต็ม (KBS-113) */
function apiLogin_(token, wantBoot) {
  var e = sessionEmail_(token);
  var apps = withStages_(appsByEmail_(e).map(appSummary_)); // + stage สถานะพิจารณา (DocReturn.gs — KBS-51)
  apps.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  var out = { email: e, apps: apps, window: applyWindow_() };
  if (wantBoot === true) out.boot = bootData_('apply', true);
  return out;
}

/** terms = ฉบับข้อกำหนดที่กดยอมรับ (KBS-127) เก็บพร้อมเวลาไว้กับใบสมัคร · ตอบ {id, app} */
function apiCreateApp_(token, awardId, terms) {
  var e = sessionEmail_(token);
  var award = award_(awardId);
  var w = applyWindow_();
  if (!w.open) throw new Error(w.reason);
  if (terms !== TERMS_VERSION) throw new Error('กรุณาอ่านและยอมรับข้อกำหนดและเงื่อนไขก่อนเริ่มกรอกใบสมัคร หากเปิดหน้าเว็บค้างไว้ กรุณาโหลดหน้าใหม่');
  return withLock_(function () {
    if (appsByEmail_(e).length >= MAX_APPS_PER_EMAIL) throw new Error('อีเมลนี้มีใบสมัครครบ ' + MAX_APPS_PER_EMAIL + ' รายการแล้ว กรุณาติดต่อผู้ดูแล');
    var id = nextAppId_(award);
    var now = nowIso_();
    var data = { applicant: {}, answers: {}, consent: false, terms: { at: now, v: TERMS_VERSION } };
    appendApp_({
      id: id, award: award.id, status: STATUS_DRAFT, email: e, createdAt: now, updatedAt: now,
      gates: '0/0', scoreLo: 0, scoreHi: 0, fileCount: 0, json: JSON.stringify(data)
    });
    // app = สิ่งเดียวกับที่ apiGetApp_ จะตอบสำหรับใบที่เพิ่งสร้าง: หน้าเว็บเปิดฟอร์มได้เลย ไม่ต้องเรียกซ้ำอีกรอบ (KBS-149)
    return {
      id: id,
      app: {
        id: id, award: award.id, status: STATUS_DRAFT, createdAt: now, updatedAt: now, submittedAt: '',
        data: data, files: {}, review: { stage: '', request: null, newFiles: [] }, pastAward: null // ใบใหม่ยังไม่มีเลขสารบบ (รูปเดียวกับ apiGetApp_ — KBS-183)
      }
    };
  });
}

/** เลขคำขอ: เติม 0 ให้ครบ 4 หลัก · เกิน 9,999 แสดงเต็ม (QA70-A-10000) ไม่วนกลับ (KBS-38) */
function appIdOf_(yy, code, n) {
  var s = String(n);
  while (s.length < 4) s = '0' + s;
  return 'QA' + yy + '-' + code + '-' + s;
}

/**
 * เลขคำขอถัดไปของประเภทนี้ (เรียกขณะถือล็อก) · ข้ามเลขที่มีในแท็บใบสมัครแล้ว
 * กันกรณีตัวนับใน Script Properties หาย/ถูกตั้งย้อน แล้วเลขซ้ำ (findApp_ จะได้แถวแรกเสมอ ไฟล์จะผูกผิดคำขอ)
 * ข้ามเลขที่ยังมีแถวในแท็บอื่นด้วย (KBS-88): ลืมล้างแถวทดสอบก่อนเริ่มนับใหม่ ผู้สมัครจริงจะเห็นไฟล์หรือสถานะของคำขอทดสอบ
 */
function nextAppId_(award) {
  var props = PropertiesService.getScriptProperties();
  var key = 'SEQ_' + award.code;
  var n = Math.floor(Number(props.getProperty(key) || '0'));
  if (!isFinite(n) || n < 0) n = 0;
  var yy = String(getSetting_('awardYear', '2570')).slice(-2);
  var used = {}, ss = ss_();
  [[SHEET_APPS, APP_COLS, 'id'], [SHEET_FILES, FILE_COLS, 'appId'], [SHEET_REVIEWS, REVIEW_COLS, 'appId'],
    [SHEET_REVIEW_LOG, REVIEW_LOG_COLS, 'appId'], [SHEET_DOC_REQ, DOC_REQ_COLS, 'appId'],
    [SHEET_CASES, CASE_COLS, 'appId']].forEach(function (t) {
    var sh = ss.getSheetByName(t[0]), last = sh ? sh.getLastRow() : 0;
    if (last < 2) return;
    sh.getRange(2, colIndex_(t[1], t[2]) + 1, last - 1, 1).getValues().forEach(function (r) { used[String(cellValue_(r[0]))] = true; });
  });
  var id;
  do { n++; id = appIdOf_(yy, award.code, n); } while (used[id]);
  props.setProperty(key, String(n));
  return id;
}

function apiGetApp_(token, id) {
  var email = sessionEmail_(token);
  var o = ownApp_(email, id).obj;
  // อ่านไม่ออก = มีคนแก้เซลล์ · ห้ามเปิดเป็นฟอร์มว่าง ผู้สมัครจะกรอกแล้วบันทึกทับข้อมูลที่ยังกู้ได้ (KBS-88)
  var data = null;
  try { data = JSON.parse(o.json); } catch (err) { data = null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw adminError_('data', 'เปิดใบสมัคร ' + o.id + ' ไม่ได้ เพราะข้อมูลในระบบอ่านไม่ออก กรุณาแจ้งผู้ดูแลระบบพร้อมเลขคำขอ');
  }
  return {
    id: o.id, award: o.award, status: o.status, createdAt: o.createdAt, updatedAt: o.updatedAt,
    submittedAt: o.submittedAt, data: data, files: filesMap_(o.id), review: appReview_(o),
    pastAward: o.status === STATUS_SUBMITTED ? null : pastAwardFor_(o, data.applicant) // เคยได้รางวัลประเภทนี้แล้ว (KBS-183 ดู PastAwards.gs)
  };
}

/* ---------------- บันทึก / ส่ง ---------------- */

function cleanData_(award, data) {
  var d = data || {};
  var ap = d.applicant || {};
  var cleanAp = {};
  // A, B มีชื่อผลิตภัณฑ์อันดับ 2 และ 3 (KBS-139) พร้อมเลขสารบบ (KBS-144)
  APPLICANT_KEYS.concat(moreProductKeys_(award)).forEach(function (k) {
    if (ap[k] == null) return;
    var v = String(ap[k]).slice(0, MAXLEN_APPLICANT);
    cleanAp[k] = k === 'address' ? v : oneLine_(v); // ที่อยู่เป็นช่องหลายบรรทัดช่องเดียว
  });
  if (cleanAp.establishedDate && !isIsoDate_(cleanAp.establishedDate)) cleanAp.establishedDate = ''; // = ยังไม่ได้กรอก (KBS-73)
  if (cleanAp.province) cleanAp.province = qaProvinceOf_(cleanAp.province) || cleanAp.province; // "จ.นนทบุรี" → "นนทบุรี"
  // ประเภทผลิตภัณฑ์/รูปแบบสมุนไพรต้องเป็นค่าในรายการ — ค่าแปลกทำให้ข้ามเกณฑ์ร้อยละและข้อตัดสิทธิ์ได้ (KBS-34)
  if (cleanAp.productType != null && !inList_(QA_PRODUCT_TYPES, cleanAp.productType)) cleanAp.productType = '';
  if (cleanAp.herbForm != null && !inList_(QA_HERB_FORMS, cleanAp.herbForm)) cleanAp.herbForm = '';
  APPLICANT_KEYS.forEach(function (k) { if (cleanAp[k] && qaApplicantHidden(k, cleanAp)) cleanAp[k] = ''; }); // กรอกไว้ก่อนเปลี่ยนประเภท (KBS-140)

  var items = Object.create(null);
  award.sections.forEach(function (s) { s.items.forEach(function (it) { items[it.id] = it; }); });
  var answers = {};
  Object.keys(d.answers || {}).forEach(function (k) {
    if (items[k]) answers[k] = cleanAnswer_(items[k], d.answers[k]);
  });
  return { applicant: cleanAp, answers: answers, consent: d.consent === true, sampleAck: d.sampleAck === true };
}

/** ช่องของผลิตภัณฑ์อันดับ 2 และ 3: ชื่อ แล้วเลขสารบบ (A, B — KBS-139, KBS-144) */
function moreProductKeys_(award) {
  return (award.moreProducts || []).reduce(function (out, m) { return out.concat(m.key, m.regKey || []); }, []);
}

/** การยอมรับข้อกำหนดบันทึกครั้งเดียวตอนสร้างใบสมัคร จึงใช้ค่าที่เก็บไว้เสมอ ไม่ใช้ค่าที่หน้าเว็บส่งมา (KBS-127) */
function keepTerms_(clean, obj) {
  var old = null;
  try { old = JSON.parse(obj.json).terms; } catch (err) { /* ข้อมูลเดิมอ่านไม่ออก: ไม่มีค่าให้เก็บต่อ */ }
  if (old) clean.terms = old;
  return clean;
}

function inList_(list, id) {
  return list.some(function (t) { return t.id === id; });
}

/** ช่องที่หน้าเว็บให้กรอกบรรทัดเดียว: ขึ้นบรรทัดใหม่/อักขระควบคุม → ช่องว่าง (กันปลอมบรรทัดในอีเมลแจ้งผู้ดูแล — KBS-73) */
function oneLine_(s) {
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
}

/** "yyyy-MM-dd" ที่มีอยู่จริงในปฏิทิน (รับปี พ.ศ. เหมือน qaYearsBetween) */
function isIsoDate_(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  var y = Number(m[1]), d = new Date(Date.UTC(y > 2400 ? y - 543 : y, Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3]);
}

/** เก็บเฉพาะคำตอบที่เกณฑ์รู้จัก ตัดข้อความยาวเกิน และตัด , ออกจากตัวเลข */
function cleanAnswer_(item, a) {
  a = a || {};
  var out = {};
  var optIds = (item.options || item.levels || []).map(function (o) { return o.id; });
  if (item.none) optIds = optIds.concat('none'); // "ไม่มีข้อมูล" ของข้อเลือกได้หลายรายการ (KBS-139)
  if (a.choice != null && optIds.indexOf(String(a.choice)) >= 0) out.choice = String(a.choice);
  if (Object.prototype.toString.call(a.checks) === '[object Array]') {
    out.checks = a.checks.slice(0, MAX_CHECKS).map(String).filter(function (c, i, arr) { return c !== 'none' && optIds.indexOf(c) >= 0 && arr.indexOf(c) === i; });
    if (out.checks.length && item.type === 'checks') delete out.choice; // ติ๊กรายการแล้ว = มีข้อมูล
  }
  if (item.noApplicantNone && out.choice === 'none') delete out.choice;
  if (item.type === 'calc' && out.choice === 'none') return out; // ไม่มีข้อมูล = ไม่เก็บตัวเลขที่กรอกค้างไว้
  var keys = (item.fields || []).concat((item.calc && item.calc.inputs) || []).map(function (f) { return f.key; });
  if (item.type === 'level') keys.push('pct');
  keys.forEach(function (k) {
    if (a[k] == null || a[k] === '') return;
    var v = String(a[k]).slice(0, MAXLEN_ANSWER);
    if (NUMERIC_ANSWER_KEYS.indexOf(k) >= 0) v = v.replace(/[,\s]/g, '');
    out[k] = v;
  });
  return out;
}

function applySummary_(obj, award, data, files) {
  var sum = qaSummary(award, { applicant: data.applicant, answers: data.answers, files: files }, refDateMs_(), QA_LEVEL_PCT);
  var ap = data.applicant;
  obj.productType = (QA_PRODUCT_TYPES.filter(function (t) { return t.id === ap.productType; })[0] || {}).label || '';
  ['name', 'nameEn', 'chairman', 'address', 'province', 'siteLicense', 'establishedDate', 'productName',
    'productRegNo', 'coordinator', 'phone'].forEach(function (k) { obj[k] = ap[k] || ''; });
  // คอลัมน์ "ผลิตภัณฑ์" และ "เลขสารบบ" แสดงทุกอันดับที่กรอกชื่อ เรียงตรงกัน (KBS-139, KBS-144)
  // เลขของอันดับ 2, 3 ที่ไม่มีชื่อไม่นับ: ลบชื่อแล้วเลขยังค้างในช่อง (KBS-177) · อันดับที่มีชื่อแต่ยังไม่กรอกเลข = "-" ให้ตำแหน่งตรงกับชื่อ
  var ranks = [{ key: 'productName', regKey: 'productRegNo' }].concat(award.moreProducts || []).map(function (m) {
    return { name: String(ap[m.key] || '').trim(), reg: m.regKey ? String(ap[m.regKey] || '').trim() : '' };
  }).filter(function (r, i) { return r.name || (i === 0 && r.reg); });
  obj.productName = ranks.map(function (r) { return r.name; }).filter(String).join(' / ');
  obj.productRegNo = ranks.some(function (r) { return r.reg; }) ? ranks.map(function (r) { return r.reg || '-'; }).join(' / ') : '';
  obj.gates = sum.gates.ok + '/' + sum.gates.total;
  obj.scoreLo = sum.lo;
  obj.scoreHi = sum.hi;
  obj.scoreBySection = sum.sections.map(function (s) {
    return s.title + ' ' + (s.lo === s.hi ? s.lo : s.lo + '–' + s.hi) + '/' + s.max;
  }).join(' | ');
  obj.disqualify = sum.disqualify.join(', ');
  var count = 0;
  Object.keys(files).forEach(function (k) { count += files[k].length; });
  obj.fileCount = count;
  var json = JSON.stringify(data);
  if (json.length > MAX_JSON_CHARS) throw new Error('ข้อมูลยาวเกินกำหนด กรุณาย่อข้อความให้สั้นลง');
  obj.json = json;
  return sum;
}

function apiSaveApp_(token, id, data, baseUpdatedAt) {
  var email = sessionEmail_(token);
  // อ่านแท็บไฟล์แนบก่อนเข้าคิว: แท็บยาวหลายพันแถว อ่านในล็อกทำให้ทุกคนที่บันทึกพร้อมกันรอ (KBS-110)
  // ใช้แค่คำนวณสรุปที่แสดงในแท็บใบสมัคร — แนบไฟล์พร้อมกันพอดีจะขาดไป 1 ไฟล์จนบันทึกครั้งถัดไป · ตอนกดส่งยังอ่านในล็อก
  var files = filesMap_(String(id == null ? '' : id));
  var res = withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('ใบสมัครนี้ส่งแล้ว แก้ไขไม่ได้');
    var award = award_(hit.obj.award);
    var clean = keepTerms_(cleanData_(award, data), hit.obj);
    // ครั้งก่อนบันทึกสำเร็จแต่คำตอบมาไม่ถึงหน้าเว็บ แล้วส่งชุดเดิมซ้ำ → ไม่ใช่การแก้จากหน้าจออื่น (KBS-94)
    if (baseUpdatedAt && String(baseUpdatedAt) < String(hit.obj.updatedAt) && JSON.stringify(clean) === hit.obj.json) return { obj: hit.obj, moved: false };
    checkBase_(hit.obj, baseUpdatedAt);
    var obj = hit.obj;
    var before = placeOf_(obj);
    obj.updatedAt = nowIso_(obj.updatedAt);
    applySummary_(obj, award, clean, files);
    writeApp_(hit.row, obj);
    return { obj: obj, moved: !!folderIdOf_(obj) && !samePlace_(before, placeOf_(obj)), applicant: clean.applicant };
  });
  if (res.moved) relocateAfterSave_(res.obj); // ย้ายโฟลเดอร์ใน Drive หลังปลดล็อก (KBS-31)
  // pastAward: เลขสารบบที่บันทึกเคยได้รางวัลประเภทนี้แล้ว → หน้าเว็บเตือนทันที (KBS-183) · ส่งชุดเดิมซ้ำ (ไม่มี applicant) อ่านจากแถวที่เก็บไว้
  return { updatedAt: res.obj.updatedAt, pastAward: pastAwardFor_(res.obj, res.applicant || { productRegNo: res.obj.productRegNo }) };
}

/** รายการที่ยังส่งไม่ได้ (ใช้ตรวจตอนส่ง) */
function submitProblems_(award, clean, sum) {
  var out = [];
  var past = pastAwardOf_(award, clean.applicant); // ผลิตภัณฑ์ที่เคยได้รางวัลประเภทนี้แล้วส่งซ้ำไม่ได้ (KBS-183)
  if (past) out.push(past.text);
  var missing = REQUIRED_APPLICANT.filter(function (k) { return !qaApplicantHidden(k, clean.applicant) && !String(clean.applicant[k] || '').trim(); });
  if (clean.applicant.productType === 'herb' && !clean.applicant.herbForm) missing.push('herbForm');
  (award.moreProducts || []).forEach(function (m) { // เลขสารบบบังคับเมื่อกรอกชื่อผลิตภัณฑ์อันดับนั้น (KBS-144)
    if (m.regKey && String(clean.applicant[m.key] || '').trim() && !String(clean.applicant[m.regKey] || '').trim()) missing.push(m.regKey);
  });
  if (missing.length) out.push('กรอกข้อมูลผู้สมัครยังไม่ครบ (' + missing.length + ' ช่อง)');
  else if (!qaProvinceOf_(clean.applicant.province)) out.push('จังหวัดไม่อยู่ในรายการ กรุณาเลือกจังหวัดใหม่ในขั้นที่ 1');
  else if (!qaPhoneOk(clean.applicant.phone)) out.push('เบอร์โทรศัพท์กรอกได้เฉพาะตัวเลขและเครื่องหมาย - กรุณาแก้ไขในขั้นที่ 1'); // KBS-144
  if (!clean.consent) out.push('กรุณาทำเครื่องหมายรับรองข้อมูลก่อนส่ง');
  if (award.samples && !clean.sampleAck) out.push('กรุณาทำเครื่องหมายรับทราบการส่งผลิตภัณฑ์ก่อนส่ง');
  if (sum.gates.ok < sum.gates.total) out.push('คุณสมบัติเบื้องต้นยังไม่ครบ: ข้อ ' + sum.gates.issues.map(function (g) { return g.id; }).join(', '));
  if (sum.invalidAnswers.length) out.push('ตัวเลขไม่ถูกต้อง (ต้องเป็นตัวเลขไม่ติดลบ ร้อยละไม่เกิน 100 จำนวนนับเป็นจำนวนเต็ม และตัวตั้งไม่เกินตัวหาร): ข้อ ' + sum.invalidAnswers.join(', '));
  if (sum.unansweredRequired.length) out.push('ยังไม่ได้ตอบข้อที่จำเป็น: ข้อ ' + sum.unansweredRequired.join(', '));
  if (sum.disqualify.length) out.push('มีข้อที่เข้าข่ายตัดสิทธิ์: ข้อ ' + sum.disqualify.join(', '));
  if (sum.missingFields.length) out.push('ยังไม่ได้กรอก: ข้อ ' + sum.missingFields.join(', ')); // KBS-139
  if (sum.missingRequiredFiles.length) out.push('ยังไม่ได้แนบไฟล์ที่จำเป็น: ' + sum.missingRequiredFiles.join(', '));
  if ((sum.missingProfile || []).length) out.push('ยังไม่ได้แนบในขั้นข้อมูลผู้สมัคร: ' + sum.missingProfile.join(', ')); // KBS-104, KBS-107
  return out;
}

function apiSubmit_(token, id, data, baseUpdatedAt) {
  var email = sessionEmail_(token);
  var res = withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('ใบสมัครนี้ส่งแล้ว');
    var again = !!hit.obj.submittedAt; // ร่างที่มี "ส่งเมื่อ" = ผู้ดูแลเปิดให้แก้ไข แล้วส่งใหม่ (KBS-163)
    var w = applyWindow_();
    if (!w.open) throw new Error(w.reason);
    checkBase_(hit.obj, baseUpdatedAt);
    var award = award_(hit.obj.award);
    var clean = keepTerms_(cleanData_(award, data), hit.obj);
    var obj = hit.obj;
    var sum = applySummary_(obj, award, clean, filesMap_(id));
    var problems = submitProblems_(award, clean, sum);
    if (problems.length) throw new Error(problems[0]);
    obj.status = STATUS_SUBMITTED;
    obj.updatedAt = obj.submittedAt = nowIso_(obj.updatedAt);
    writeApp_(hit.row, obj);
    return { obj: obj, award: award, sum: sum, again: again };
  });
  notifySubmitted_(res.obj, res.award, res.sum); // ส่งอีเมลหลังปลดล็อก · ยืนยันถึงผู้สมัคร และสำเนาถึงผู้ดูแล (KBS-164)
  notifyRegion_(res.obj, res.award, res.again);
  return { submittedAt: res.obj.submittedAt, updatedAt: res.obj.updatedAt, scoreLo: res.sum.lo, scoreHi: res.sum.hi };
}

/** ผลิตภัณฑ์ที่ต้องส่งของใบนี้ ตามข้อมูลที่บันทึกไว้ (KBS-144) */
function sampleNamesOf_(obj, award) {
  var ap = {};
  try { ap = (JSON.parse(obj.json || '{}') || {}).applicant || {}; } catch (e) { ap = {}; }
  var names = qaSampleProducts(award, ap);
  return names.length ? names : [String(obj.productName || '').trim()].filter(String);
}

/** ส่วนของอีเมลยืนยันที่บอกให้ส่งผลิตภัณฑ์ (P, E — KBS-100 · A, B อย่างละ 1 ชิ้น — KBS-144, KBS-146) */
function sampleMailLines_(obj, award) {
  if (!award.samples) return [];
  var due = thaiDateText_(getSetting_('sampleDueDate', '')), names = sampleNamesOf_(obj, award);
  return [
    '',
    'สิ่งที่ต้องทำต่อ: ส่งผลิตภัณฑ์เพื่อประกอบการพิจารณา' + (due ? ' ภายในวันที่ ' + due : ''),
    'โปรดส่งผลิตภัณฑ์ ' + qaSampleNamesText(names) + ' ' + qaSampleQty(award, names.length) + ' ตามที่รับทราบไว้ตอนส่งใบสมัคร',
    sampleShortLifeText_(),
    'เขียนเลขคำขอ ' + obj.id + ' ไว้บนกล่องพัสดุ เพื่อให้คณะทำงานจับคู่กับใบสมัครได้ถูกต้อง',
    '',
    'ส่งถึง:',
    String(getSetting_('sampleShipTo', '')).trim()
  ];
}

/** ส่วนของอีเมลยืนยันที่บอกให้แจ้ง สสจ. (KBS-140) */
function phoMailLines_(obj) {
  var text = qaPhoNotice(qaProvinceOf_(obj.province) || '');
  return text ? ['', 'สิ่งที่ต้องทำต่อ: แจ้งสำนักงานสาธารณสุขจังหวัด', text] : [];
}

/** อีเมลผู้ดูแลจากแท็บ "ตั้งค่า" */
function adminEmails_() {
  return String(getSetting_('adminEmails', '')).split(',').map(function (s) { return s.trim(); }).filter(String);
}

/**
 * อีเมลหลังส่งใบสมัคร: ยืนยันถึงผู้สมัคร และสำเนาถึงผู้ดูแล (adminEmails)
 * ลิงก์โฟลเดอร์ไฟล์แนบใน Google Drive และอีเมลผู้สมัคร อยู่ในฉบับถึงผู้ดูแลเท่านั้น
 * ห้ามใส่ลิงก์ Google Drive ในฉบับถึงผู้สมัคร (KBS-164 · KBS-162 เคยเลิกส่งฉบับนี้ แล้วกลับมาส่งตามเดิม)
 */
function notifySubmitted_(obj, award, sum) {
  var title = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด');
  var score = sum.lo === sum.hi ? String(sum.lo) : sum.lo + '–' + sum.hi;
  var body = [
    'ได้รับใบสมัครเรียบร้อยแล้ว',
    '',
    'เลขคำขอ: ' + obj.id,
    'ประเภทรางวัล: ' + award.title,
    'สถานประกอบการ: ' + obj.name,
    'ผลิตภัณฑ์: ' + obj.productName,
    'คะแนนประเมินตนเอง: ' + score + ' / 100',
    'จำนวนไฟล์แนบ: ' + obj.fileCount,
    '',
    'คะแนนข้างต้นเป็นการประเมินตนเองเบื้องต้น คณะทำงานจะตรวจสอบหลักฐานและพิจารณาคะแนนจริงอีกครั้ง'
  ].concat(phoMailLines_(obj), sampleMailLines_(obj, award), mailContactLines_(), [
    '',
    title + ' — ' + getSetting_('orgName', '')
  ]).join('\n');
  try {
    sendMail_(obj.email, '[' + title + '] ยื่นใบสมัครเรียบร้อย ' + obj.id + (award.samples ? ' — โปรดส่งผลิตภัณฑ์ ' + qaSampleQty(award, sampleNamesOf_(obj, award).length) : ''), body);
  } catch (err) {
    console.warn('send applicant mail failed: ' + err);
  }
  var admins = adminEmails_();
  if (admins.length) {
    try {
      sendMail_(admins.join(','), '[' + title + '] ใบสมัครใหม่ ' + obj.id + ' — ' + obj.name,
        body + '\n\nอีเมลผู้สมัคร: ' + obj.email + '\nโฟลเดอร์ไฟล์: ' + (obj.folder || '-'));
    } catch (err2) {
      console.warn('send admin mail failed: ' + err2);
    }
  }
}

/**
 * มีใบสมัครใหม่ → แจ้งกรรมการของเขตสุขภาพที่สถานประกอบการตั้งอยู่ (KBS-141) · บอกแค่เลขคำขอ ประเภทรางวัล และจังหวัด
 * การมอบหมายทำที่ระบบเจ้าหน้าที่ (staff/StaffRegion.gs) · ไม่ได้ตั้ง openDate = ไม่แจ้ง
 * ตั้ง openDate แล้วส่งทุกใบ รวมใบที่ส่งก่อนวันเปิดรับ (KBS-167): เจ้าหน้าที่ที่ทดสอบก่อนเปิดรับได้อีเมลเหมือนตอนเปิดรับจริง
 * ส่งแยกคนละฉบับ ไม่ให้เห็นอีเมลกัน · ส่งไม่สำเร็จไม่ทำให้การส่งใบสมัครล้ม
 *
 * again = ผู้สมัครส่งใหม่หลังผู้ดูแลเปิดให้แก้ไข (KBS-177): คำขออาจมีผู้รับผิดชอบอยู่แล้ว จึงไม่ใช้ข้อความของใบใหม่
 * หัวเรื่องและบรรทัดแรกบอกว่าเป็นการส่งใหม่ · บรรทัดสถานะตามผู้รับผิดชอบปัจจุบัน (regionHolder_) ·
 * ผู้รับผิดชอบได้อีเมลด้วยแม้อยู่นอกเขต (ผู้ดูแลมอบหมายข้ามเขต — KBS-171) · ไม่บอกชื่อหรืออีเมลผู้รับผิดชอบ
 */
function notifyRegion_(obj, award, again) {
  try {
    var province = qaProvinceOf_(obj.province), region = qaRegionOf_(province), from = openDateMs_();
    if (!region || !from) return;
    var team = regionStaff_(region), hold = again ? regionHolder_(obj.id) : null;
    var to = team.slice();
    if (hold && hold.email && hold.active && !hold.withdrawn && to.indexOf(hold.email) < 0) to.push(hold.email);
    // โควตาเหลือน้อย → เก็บไว้ให้รหัสและอีเมลยืนยันของผู้สมัคร กรรมการยังเห็นคำขอในระบบ
    if (!to.length || MailApp.getRemainingDailyQuota() < AP_MIN_MAIL_QUOTA + to.length) return;
    var title = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด');
    var pool = team.length === 1 ? '' : 'เขตนี้มีผู้รับผิดชอบ ' + team.length + ' คน ';
    var status = function (e) {
      if (!again) return team.length === 1 ? 'ระบบมอบหมายคำขอนี้ให้คุณ' : pool + 'คำขอนี้ยังไม่มีผู้ดูแล รับเองหรือมอบหมายให้คนในเขตได้';
      if (hold.unknown) return 'ดูผู้รับผิดชอบปัจจุบันได้ในเมนู "งานของฉัน"';
      if (!hold.email) return team.length === 1 ? 'ระบบมอบหมายคำขอนี้ให้คุณ' : pool + 'คำขอนี้ยังไม่มีผู้รับผิดชอบ รับเองหรือมอบหมายให้คนในเขตได้';
      if (hold.withdrawn) return 'ผู้รับผิดชอบเดิมขอถอนตัว คำขอนี้รอผู้รับผิดชอบคนใหม่';
      return e === hold.email ? 'คำขอนี้อยู่ในความรับผิดชอบของคุณ คะแนนที่ให้ไว้ยังอยู่ โปรดตรวจคำตอบและไฟล์ที่ผู้สมัครแก้อีกครั้งก่อนส่งผลคะแนน' :
        'คำขอนี้มีผู้รับผิดชอบอยู่แล้ว ดูชื่อได้ในเมนู "งานของฉัน"';
    };
    var subject = '[' + title + '] ' + (again ? 'ผู้สมัครส่งคำขอที่แก้ไขแล้ว: ' : 'ใบสมัครใหม่ในเขตสุขภาพที่ ' + region + ': ') + obj.id;
    to.forEach(function (e) {
      var body = [
        again ? 'ผู้สมัครแก้ไขและส่งคำขอนี้ใหม่ หลังผู้ดูแลเปิดให้แก้ไข' : 'มีใบสมัครใหม่ในเขตสุขภาพที่ ' + region + ' ที่คุณดูแล',
        '',
        '- ' + obj.id + ' ' + award.title + ' จังหวัด' + province + (again ? ' เขตสุขภาพที่ ' + region : ''),
        '',
        status(e),
        staffOpenLine_('งานของฉัน'),
        '',
        'อีเมลนี้ส่งจากระบบอัตโนมัติ',
        title
      ].join('\n');
      try { sendMail_(e, subject, body); } catch (err) { console.warn('send region mail failed: ' + err); }
    });
  } catch (err2) {
    console.warn('notify region failed: ' + err2);
  }
}

/**
 * ผู้รับผิดชอบปัจจุบันของคำขอ จากแท็บ "การให้คะแนน" (อ่านอย่างเดียว — แท็บเป็นของระบบเจ้าหน้าที่) · ใช้ตอนผู้สมัครส่งใหม่ (KBS-177)
 * → {email: '' = ยังไม่มี, withdrawn: ขอถอนตัว, active: ยังใช้งานอยู่ในแท็บ "เจ้าหน้าที่", unknown: อ่านแท็บไม่ได้ (หัวคอลัมน์เพี้ยน)}
 */
function regionHolder_(id) {
  var none = { email: '', withdrawn: false, active: false, unknown: false };
  try {
    var sh = reviewSheets_().reviews;
    if (!sh) return none;
    if (colsProblem_(sh, REVIEW_COLS)) return { email: '', withdrawn: false, active: false, unknown: true };
    var rv = reviewRowOf_(sh, String(id));
    var email = rv ? String(rv.obj.reviewer || '').trim().toLowerCase() : '';
    if (!email) return none;
    return { email: email, withdrawn: reviewStatusKey_(rv.obj.status) === 'withdraw', active: docReturnReviewerActive_(email), unknown: false };
  } catch (err) {
    console.warn('read reviewer failed: ' + err);
    return { email: '', withdrawn: false, active: false, unknown: true };
  }
}

/* ---------------- ไฟล์แนบ ---------------- */

function slotInfo_(award, slotKey) {
  for (var s = 0; s < award.sections.length; s++) {
    var items = award.sections[s].items;
    for (var i = 0; i < items.length; i++) {
      var fl = items[i].files || [];
      for (var f = 0; f < fl.length; f++) if (fl[f].key === slotKey) return { key: slotKey, item: items[i].id, label: fl[f].label, section: s, word: !!fl[f].template, image: !!fl[f].image, ai: !!fl[f].ai };
    }
  }
  var ph = award.photos || []; // โลโก้และภาพประกอบการนำเสนอของ B: ไม่อยู่ในหมวดใด (KBS-104, KBS-139)
  for (var p = 0; p < ph.length; p++) if (ph[p].key === slotKey) return { key: slotKey, item: DOC_REQ_PHOTOS, label: ph[p].label, section: -1, image: !!ph[p].image, ai: !!ph[p].ai };
  return null;
}

function folderIdOf_(obj) {
  var m = /folders\/([\w-]+)/.exec(String(obj.folder || ''));
  return m ? m[1] : null;
}

/**
 * ชนิดไฟล์จริงจากไบต์ต้นไฟล์ (ไม่เชื่อนามสกุล) — คืน mimeType หรือ null
 * ไบต์จาก Utilities.base64Decode เป็นค่ามีเครื่องหมาย (-128..127) จึง & 0xff ก่อนเทียบ
 */
function sniffMime_(bytes) {
  function b(i) { return bytes[i] & 0xff; }
  if (bytes.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 &&
    b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return 'image/png';
  if (hasPdfHead_(bytes)) return 'application/pdf';
  // .ai รุ่นเก่าหรือบันทึกแบบไม่ฝัง PDF: ขึ้นต้นด้วย "%!PS-Adobe" (KBS-126)
  var PS = '%!PS-Adobe';
  if (bytes.length >= PS.length && PS.split('').every(function (c, k) { return b(k) === c.charCodeAt(0); })) return 'application/postscript';
  // Office แบบเก่า (.doc/.xls/.ppt): OLE D0 CF 11 E0 A1 B1 1A E1
  var OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (bytes.length >= 8 && OLE.every(function (v, k) { return b(k) === v; })) return 'ole';
  // Office แบบใหม่ (.docx/.xlsx/.pptx): ZIP ที่มีรายการ [Content_Types].xml (ชื่อรายการอยู่ในสารบัญท้ายไฟล์ ดู 64 KB สุดท้าย)
  if (bytes.length >= 4 && b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04) {
    var key = '[Content_Types].xml', len = key.length, from = Math.max(0, bytes.length - 65536);
    for (var j = bytes.length - len; j >= from; j--) {
      var hit = true;
      for (var k = 0; k < len; k++) if (b(j + k) !== key.charCodeAt(k)) { hit = false; break; }
      if (hit) return 'ooxml';
    }
  }
  return null;
}

/** ชนิดที่จะเก็บใน Drive: รูป/PDF ใช้ชนิดจริงจากเนื้อไฟล์ · Word และ AI ต้องเนื้อไฟล์ตรงรูปแบบของนามสกุล — ไม่ตรงคืน null */
function storedMime_(declared, sniffed) {
  var want = own_(ALLOWED_MIME, declared);
  if (!want || !sniffed) return null;
  if (want.kind === 'ooxml' || want.kind === 'ole') return sniffed === want.kind ? declared : null;
  if (want.kind === 'ai') return sniffed === 'application/pdf' || sniffed === 'application/postscript' ? declared : null;
  if (want.kind === 'pdf') return sniffed === 'application/pdf' ? sniffed : null;
  return sniffed === 'image/jpeg' || sniffed === 'image/png' ? sniffed : null; // รูปที่ตั้งนามสกุลสลับกัน เก็บตามชนิดจริง
}

/**
 * ไฟล์ Office ที่มีมาโคร — ไม่รับ (ข้อตกลง KBS-27) แม้เปลี่ยนนามสกุล .docm เป็น .docx หรือเป็นแบบเก่าซึ่งใช้นามสกุลเดียวกัน (KBS-73)
 *  - แบบใหม่ (ZIP): มีรายการชื่อ vbaProject.bin
 *  - Word/Excel แบบเก่า (OLE): สารบัญมีรายการ "_VBA_PROJECT" (รายการละ 128 ไบต์: ชื่อ UTF-16LE · ไบต์ 64 = ความยาวชื่อ · ไบต์ 66 = 2 คือข้อมูล)
 *  - PowerPoint แบบเก่า: ระเบียน VBAInfo ที่ fHasMacros ไม่เป็น 0 ([MS-PPT] 2.4.10–2.4.11) — ไฟล์ปกติก็มีระเบียนนี้แต่เป็น 0
 */
function hasMacro_(bytes, kind) {
  function low(i) { var c = bytes[i] & 0xff; return c >= 65 && c <= 90 ? c + 32 : c; } // ไม่สนตัวพิมพ์เล็ก/ใหญ่
  function at(i, codes, step) {
    for (var k = 0; k < codes.length; k++) if (low(i + k * step) !== codes[k]) return false;
    return true;
  }
  function codes(s) { return s.split('').map(function (c) { return c.charCodeAt(0); }); }
  var i, n = bytes.length;
  if (kind === 'ooxml') {
    var bin = codes('vbaproject.bin');
    for (i = 0; i + bin.length <= n; i++) if (at(i, bin, 1)) return true;
    return false;
  }
  if (kind !== 'ole') return false;
  var stream = codes('_vba_project');
  for (i = 0; i + 128 <= n; i += 128) {
    if (bytes[i + 66] === 2 && bytes[i + 64] === (stream.length + 1) * 2 && at(i, stream, 2)) return true;
  }
  var info = [0x1f, 0, 0xff, 0x03, 0x14, 0, 0, 0, 0x02, 0, 0, 0x04, 0x0c, 0, 0, 0];
  for (i = 0; i + 24 <= n; i++) if (at(i, info, 1) && bytes[i + 20] !== 0) return true;
  return false;
}

/** เพดาน (GB) จากแท็บตั้งค่า → KB · ค่าเสีย/ว่าง/≤ 0 ใช้ค่าเริ่มต้น (ไม่ปิดเพดานโดยไม่ตั้งใจ) */
function capKb_(key, defGb) {
  var gb = Number(String(getSetting_(key, defGb)).replace(/[,\s]/g, ''));
  if (!isFinite(gb) || gb <= 0) gb = defGb;
  return gb * 1024 * 1024;
}

/**
 * พื้นที่ไฟล์ที่อัปโหลดแล้ว (KB) ทั้งระบบ และของอีเมลนี้ — นับไฟล์ที่ลบแล้วด้วย
 * (ไฟล์ที่ลบยังอยู่ในถังขยะของ Drive และกินพื้นที่บัญชีเจ้าของ 30 วัน · กันอัปโหลด-ลบวนจนถังขยะเต็ม)
 * apps = ใบสมัครของอีเมลนี้รวมที่ลบแล้ว ถ้าอ่านมาแล้ว (ไม่อ่านแท็บใบสมัครซ้ำ — KBS-149)
 */
function storageUsedKb_(email, apps) {
  var mine = {};
  (apps || appsByEmail_(email, true)).forEach(function (a) { mine[String(a.id)] = true; });
  var sh = sheet_(SHEET_FILES), last = sh.getLastRow(), total = 0, own = 0;
  if (last < 2) return { total: 0, email: 0 };
  var ai = colIndex_(FILE_COLS, 'appId'), si = colIndex_(FILE_COLS, 'sizeKb');
  sh.getRange(2, 1, last - 1, si + 1).getValues().forEach(function (r) {
    var kb = Number(r[si]) || 0;
    total += kb;
    if (mine[String(cellValue_(r[ai]))]) own += kb;
  });
  return { total: total, email: own };
}

/**
 * ใช้พื้นที่รวมถึง 90% ของเพดาน → อีเมลเตือน adminEmails (ล้างค่า STORAGE_WARNED ใน Script Properties เพื่อเตือนซ้ำ)
 * จดว่าเตือนแล้วเฉพาะเมื่อส่งอีเมลสำเร็จ (KBS-55: เดิมจดก่อนส่ง — ยังไม่ใส่ adminEmails หรือส่งไม่ผ่าน = ไม่เตือนอีกเลย)
 * ส่งไม่สำเร็จลองใหม่ได้ทุก 1 ชั่วโมง (ไม่เปลืองโควตาอีเมลทุกครั้งที่แนบไฟล์)
 */
function warnStorageIfNeeded_(usedKb, capKb) {
  if (usedKb < capKb * STORAGE_WARN_RATIO) return;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('STORAGE_WARNED')) return;
  var admins = adminEmails_();
  if (!admins.length) return;
  var lastTry = Number(props.getProperty('STORAGE_WARN_TRY') || 0);
  if (Date.now() - lastTry < 3600000) return;
  props.setProperty('STORAGE_WARN_TRY', String(Date.now()));
  var gb = function (kb) { return (kb / 1024 / 1024).toFixed(1); };
  try {
    sendMail_(admins.join(','), '[' + getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด') + '] พื้นที่ไฟล์แนบใกล้เต็ม',
      'ไฟล์แนบใช้พื้นที่ไปแล้ว ' + gb(usedKb) + ' GB จากเพดาน ' + gb(capKb) + ' GB (' + Math.round(usedKb / capKb * 100) + '%)\n' +
      'ครบเพดานแล้วผู้สมัครจะแนบไฟล์เพิ่มไม่ได้ — เพิ่มเพดานได้ที่แท็บ "ตั้งค่า" ค่า maxTotalGb (ตรวจพื้นที่ว่างจริงของ Drive บัญชีเจ้าของก่อน)\n' +
      'ล้างถังขยะของ Drive บัญชีเจ้าของจะได้พื้นที่ของไฟล์ที่ผู้สมัครลบคืนมา');
    props.setProperty('STORAGE_WARNED', nowIso_());
  } catch (err) {
    console.warn('send storage warning failed: ' + err);
  }
}

/**
 * แนบไฟล์ 3 ช่วง: (1) ตรวจสิทธิ์ + เตรียมโฟลเดอร์ (ล็อกเฉพาะไฟล์แรกที่ต้องสร้างโฟลเดอร์คำขอ — KBS-148) (2) สร้างไฟล์ใน Drive นอกล็อก (ใช้เวลานาน)
 * (3) ล็อก บันทึกแถวไฟล์ — ช่วง (3) ไม่สำเร็จด้วยเหตุใดก็ตาม (ส่งแล้ว, เต็ม, ล็อกหมดเวลา, เขียน Sheet ไม่ได้)
 * ย้ายไฟล์ที่สร้างไปถังขยะ ไม่ให้ค้างใน Drive โดยไม่มีแถวอ้างอิง (KBS-37)
 * ไม่เปลี่ยน updatedAt ของคำขอ (ดู checkBase_)
 * KBS-149 (วัดบนระบบจริง: ไฟล์ 20 KB ใช้ 5.7 วินาที เกือบทั้งหมดเป็นการอ่าน Sheet/Drive ซ้ำ):
 *  - ช่วง (1) เปิดไฟล์ Sheet ครั้งเดียว อ่านแท็บใบสมัครครั้งเดียวใช้ทั้งตรวจสิทธิ์และนับพื้นที่
 *  - ช่วง (2) จำโฟลเดอร์ของหมวดไว้ (slotFolderCached_) · ช่วง (3) อ่านแถวตรง ๆ ไม่อ่านคอลัมน์ JSON และเขียนเฉพาะช่องจำนวนไฟล์
 *  - ตอบ ms = เวลาแต่ละช่วง (มิลลิวินาที) และจดลง log ของ Apps Script — มีแค่เลขคำขอ ขนาดไฟล์ และเวลา
 * เนื้อไฟล์ไม่ถูกแตะ: ไบต์ที่เก็บ = ไบต์ที่ผู้สมัครเลือก
 */
function apiUpload_(token, id, slotKey, fileName, mimeType, base64) {
  var t0 = Date.now(), ms = {};
  var email, type, b64, incomingKb, w, totalCap, emailCap, used;

  /** hit = {row, obj} · obj ไม่มีคอลัมน์ JSON ก็ได้ (ใช้ตอนตรวจนอกล็อก) */
  function prepare(hit, locked) {
    var award = award_(hit.obj.award);
    var slot = slotInfo_(award, slotKey);
    if (!slot) throw new Error('ไม่พบช่องแนบไฟล์');
    if (slot.image && type.kind !== 'image' && !(slot.ai && type.kind === 'ai')) { // KBS-104 · โลโก้รับ AI ด้วย (KBS-200)
      throw new Error('ช่อง "' + slot.label + '" รับเฉพาะ' + (slot.ai ? 'ไฟล์ JPG, PNG หรือ AI' : 'รูปภาพ JPG หรือ PNG'));
    }
    if (type.word && !slot.word) throw new Error(WORD_MSG); // KBS-126
    if (hit.obj.status === STATUS_SUBMITTED) docReqUploadCheck_(hit.obj, slot); // ส่งแล้ว: เฉพาะข้อที่ขอเอกสารเพิ่ม
    else if (!w.open) throw new Error('แนบไฟล์ไม่ได้: ' + w.reason);
    else if (Number(hit.obj.fileCount || 0) >= MAX_FILES_PER_APP) throw new Error(FILE_LIMIT_MSG);
    // เพดานพื้นที่ (KBS-36): ตรวจก่อนสร้างไฟล์ใน Drive
    if (used.total + incomingKb > totalCap) throw new Error(STORAGE_FULL_MSG);
    if (used.email + incomingKb > emailCap) {
      throw new Error('ไฟล์แนบจากอีเมลนี้รวมเกิน ' + (emailCap / 1024 / 1024) + ' GB แล้ว (นับรวมไฟล์ที่ลบไปแล้ว) กรุณาย่อขนาดไฟล์ หรือติดต่อผู้ดูแลระบบ');
    }
    // ต้องรู้ชื่อสถานประกอบการและจังหวัด (ที่บันทึกแล้ว) ก่อน จึงจะวางโฟลเดอร์ได้ถูกที่ (KBS-31)
    if (!placeOf_(hit.obj)) throw new Error(FOLDER_INFO_MSG);
    var fid = folderIdOf_(hit.obj);
    if (!fid && !locked) return null;
    if (!fid) {
      // สร้างในล็อก: คำขอสองรายการของสถานประกอบการเดียวกันจะได้ไม่สร้างโฟลเดอร์ซ้ำ
      var folder = createAppFolder_(hit.obj, award);
      fid = folder.getId();
      hit.obj.folder = folder.getUrl();
      writeApp_(hit.row, hit.obj);
    }
    return { slot: slot, folderId: fid, award: award, usedKb: used.total, row: hit.row, obj: { id: hit.obj.id, name: hit.obj.name, province: hit.obj.province } };
  }
  // ช่วงอ่านนอกล็อก เปิดไฟล์ Sheet ครั้งเดียว: ค่าตั้งค่า · แท็บใบสมัคร (ครั้งเดียว ใช้ทั้งตรวจสิทธิ์และนับพื้นที่) · แท็บไฟล์แนบ
  // พื้นที่ที่ใช้ไปอ่านนอกล็อก (อ่านทั้งแท็บไฟล์แนบ) — แนบพร้อมกันตอนใกล้เต็มอาจเกินได้ไม่กี่ไฟล์ ตามที่ยอมรับไว้แล้ว (KBS-36, KBS-110)
  // มีโฟลเดอร์แล้ว = แค่อ่าน ไม่ต้องรอคิว: สถานะ การขอเอกสาร และจำนวนไฟล์ตรวจซ้ำในล็อกตอนบันทึกแถวอยู่แล้ว (KBS-148)
  var prep = sameSheet_(function () {
    email = sessionEmail_(token); // เว็บยังเปิดเฉพาะเจ้าหน้าที่ หรือ session ไม่อยู่ในแคช ก็อ่านแท็บด้วยไฟล์ที่เปิดครั้งเดียวกันนี้
    mimeType = String(mimeType || '');
    type = own_(ALLOWED_MIME, mimeType);
    if (!type) throw new Error(TYPE_MSG);
    b64 = String(base64 || '');
    if (!b64) throw new Error('ไฟล์ว่างเปล่า');
    if (b64.length * 3 / 4 > MAX_FILE_BYTES + 3) throw new Error('ไฟล์ใหญ่เกิน 10 MB');
    incomingKb = Math.max(1, Math.round(b64.length * 3 / 4 / 1024));
    // ปิดรับสมัครแล้วส่งคำขอไม่ได้อยู่แล้ว จึงไม่รับไฟล์เพิ่ม (KBS-36) — ยกเว้นไฟล์ที่เจ้าหน้าที่ขอเพิ่ม (ตรวจในล็อก — KBS-51)
    w = applyWindow_();
    totalCap = capKb_('maxTotalGb', 500);
    emailCap = capKb_('maxEmailGb', 5);
    var mine = appsByEmail_(email, true);
    var own = mine.filter(function (a) { return String(a.id) === String(id); })[0];
    ownRow_(email, own);
    used = storageUsedKb_(email, mine);
    return prepare({ row: own.row, obj: own }, false);
  }) || withLock_(function () { return prepare(ownApp_(email, id), true); });
  ms.check = Date.now() - t0;

  wrote_ = false; // ช่วงแรกเขียนแค่ลิงก์โฟลเดอร์ ส่งซ้ำแล้วใช้โฟลเดอร์เดิม
  id = prep.obj.id; // เลขคำขอจากแท็บ ไม่ใช่ค่าที่หน้าเว็บส่งมา (KBS-73)

  var t1 = Date.now();
  var bytes = Utilities.base64Decode(b64);
  if (!bytes.length) throw new Error('ไฟล์ว่างเปล่า');
  if (bytes.length > MAX_FILE_BYTES) throw new Error('ไฟล์ใหญ่เกิน 10 MB');
  // เช่น .docx ที่เปลี่ยนชื่อเป็น .pdf หรือ ZIP ที่เปลี่ยนชื่อเป็น .docx — คณะทำงานจะเปิดไม่ได้ จึงปฏิเสธตั้งแต่ตอนแนบ
  var realMime = storedMime_(mimeType, sniffMime_(bytes));
  if (!realMime) throw new Error('ไฟล์นี้ไม่ใช่ไฟล์ ' + type.label + ' จริง (อาจเปลี่ยนนามสกุลไฟล์) กรุณาเปิดแล้วบันทึกไฟล์ใหม่ก่อนแนบ');
  if (hasMacro_(bytes, type.kind)) throw new Error(MACRO_MSG);
  var name = safeFileName_(fileName, realMime);
  var target;
  try {
    target = slotFolderCached_(prep.obj, prep.award, prep.slot, prep.folderId);
  } catch (err) {
    if (err && err.adminAlert) ownApp_(email, id); // โฟลเดอร์หายเพราะลบใบสมัครจากอีกหน้าจอ: บอกตามนั้น ไม่เตือนผู้ดูแล (KBS-131)
    throw err;
  }
  // ไฟล์ประวัติ/ภาพถ่ายอยู่รวมกันทุกคำขอของสถานประกอบการ จึงขึ้นต้นด้วยเลขคำขอ
  var profile = isProfileSlot_(prep.award, slotKey);
  var stored = (profile ? id + '_' : '') + slotKey + '_' + name;
  var file = target.createFile(Utilities.newBlob(bytes, realMime, stored));

  wrote_ = true;
  var recorded = false, started = false, result;
  try {
    // ลิงก์และ id ของไฟล์ขอจาก Drive ก่อนเข้าคิว ไม่ให้คนอื่นรอ (KBS-149)
    var rec = {
      appId: id, item: prep.slot.item, slot: slotKey, slotLabel: prep.slot.label, name: name,
      sizeKb: Math.max(1, Math.round(bytes.length / 1024)), url: file.getUrl(), fileId: file.getId(),
      uploadedAt: '', state: 'ใช้งาน'
    };
    ms.drive = Date.now() - t1;
    result = withLock_(function () {
      var hit = findAppLight_(id, prep.row);
      ownRow_(email, hit && hit.obj);
      if (hit.obj.status === STATUS_SUBMITTED) docReqUploadCheck_(hit.obj, prep.slot); // เจ้าหน้าที่อาจยกเลิกการขอระหว่างอัปโหลด
      // ตรวจจำนวนซ้ำ: อีกหน้าจออาจแนบไฟล์พร้อมกันจนเต็มระหว่างที่สร้างไฟล์นี้ (พื้นที่รวมไม่ตรวจซ้ำ: เกินได้ไม่กี่ไฟล์ แลกกับไม่ต้องอ่านทั้งแท็บในล็อก)
      else if (Number(hit.obj.fileCount || 0) >= MAX_FILES_PER_APP) throw new Error(FILE_LIMIT_MSG);
      // อีกหน้าจอเปลี่ยนชื่อ/จังหวัดระหว่างสร้างไฟล์ → โฟลเดอร์ประวัติเดิมอาจถูกทิ้งไปแล้ว ย้ายไฟล์ไปที่ใหม่ก่อนบันทึก (KBS-94)
      if (profile && (hit.obj.name !== prep.obj.name || hit.obj.province !== prep.obj.province)) {
        file.moveTo(slotFolder_(hit.obj, prep.award, prep.slot, prep.folderId));
        if (file.isTrashed()) file.setTrashed(false);
      }
      rec.uploadedAt = nowIso_();
      // นับก่อน บันทึกแถวไฟล์ทีหลัง: ถ้าเขียนแถวไฟล์ไม่สำเร็จ จำนวนเกินไป 1 (บันทึกครั้งถัดไปนับใหม่ให้) ดีกว่ามีแถวที่ชี้ไฟล์ในถังขยะ
      started = true;
      // เขียนเฉพาะช่องจำนวนไฟล์: อีกหน้าจอที่เพิ่งบันทึกข้อมูลจึงไม่ถูกแตะเลย (KBS-149 เดิมเขียนทั้งแถวรวมคอลัมน์ JSON)
      writeAppCell_(hit.row, id, 'fileCount', Number(hit.obj.fileCount || 0) + 1);
      sheet_(SHEET_FILES).appendRow(objToRow_(FILE_COLS, rec));
      recorded = true;
      return { slot: slotKey, file: { id: rec.fileId, name: rec.name, sizeKb: rec.sizeKb } };
    });
  } catch (err) {
    if (!recorded && trashQuietly_(file) && !started) wrote_ = false; // ไม่เหลืออะไรค้าง ส่งซ้ำได้ (KBS-94)
    throw err;
  }
  ms.wait = lockWaitMs_;
  ms.save = lockHeldMs_;
  try {
    warnStorageIfNeeded_(prep.usedKb + Math.max(1, Math.round(bytes.length / 1024)), totalCap); // ส่งอีเมลหลังปลดล็อก
  } catch (err) { console.warn('storage warning failed: ' + err); } // ไฟล์บันทึกแล้ว: ห้ามตอบว่าล้ม ผู้สมัครจะแนบซ้ำ (KBS-94)
  ms.total = Date.now() - t0;
  // เวลาแต่ละช่วงของการแนบไฟล์ (KBS-149): ไม่มีชื่อ อีเมล หรือชื่อไฟล์ของผู้สมัคร
  try { console.log(JSON.stringify({ op: 'upload', app: id, kb: rec.sizeKb, ms: ms })); } catch (err) { /* จด log ไม่ได้ ไฟล์ก็ยังบันทึกแล้ว */ }
  result.ms = ms;
  return result;
}

function trashQuietly_(file) {
  try { file.setTrashed(true); return true; } catch (e) { console.warn('ย้ายไฟล์ค้างไปถังขยะไม่ได้', e); return false; }
}

/** ไฟล์ใน Drive หายไปแล้ว (ผู้ดูแลลบเอง) — ไม่ต้องย้ายลงถังขยะ ทำเครื่องหมายลบในแท็บได้เลย */
function isMissingFileError_(err) {
  return /not found|no item|no file|ไม่พบ|could not be found/i.test(String(err && err.message || err));
}

/**
 * ลบไฟล์: ย้ายลงถังขยะใน Drive ก่อน แล้วจึงทำเครื่องหมาย "ลบแล้ว" (ในล็อกเดียวกัน — งาน Drive สั้น ๆ ครั้งเดียว)
 * Drive ขัดข้อง → แจ้งผู้สมัครตามจริง ไม่แตะแท็บ · เขียนแท็บไม่สำเร็จ → กู้ไฟล์คืนจากถังขยะ (KBS-37)
 * ไม่เปลี่ยน updatedAt ของคำขอ (ดู checkBase_)
 */
var APP_FILE_MAX_BYTES = 11 * 1024 * 1024; // แนบได้ไม่เกิน 10 MB ต่อไฟล์ เผื่อหัวไฟล์ (เท่ากับฝั่งกรรมการ)
var APP_FILE_PREVIEW = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/;

/**
 * ผู้สมัครเปิดดูไฟล์ที่แนบเอง (KBS-101) — ส่งเนื้อไฟล์ผ่านเว็บแอปเป็น base64 ไม่เปิดแชร์ไฟล์ใน Drive
 * ตรวจทุกครั้ง: เป็นเจ้าของคำขอ และ fileId ต้องเป็นไฟล์ที่ยังไม่ลบของคำขอนี้ในแท็บ "ไฟล์แนบ" (ไม่ใช่ไฟล์อื่นใน Drive)
 * อ่านอย่างเดียว ไม่ต้องล็อก
 */
function apiGetFile_(token, id, fileId) {
  var email = sessionEmail_(token);
  var hit = ownApp_(email, id);
  var fid = typeof fileId === 'string' ? fileId.trim() : '';
  var rec = fid ? filesOf_(hit.obj.id).filter(function (f) { return String(f.fileId) === fid; })[0] : null;
  if (!rec) throw new Error('ไม่พบไฟล์นี้ในใบสมัคร ' + hit.obj.id + ' (อาจลบไปแล้ว) กรุณาโหลดหน้าใหม่');
  var file;
  try {
    file = DriveApp.getFileById(fid);
  } catch (e) {
    console.warn('get file ' + hit.obj.id + ': ' + e);
    throw new Error('เปิดไฟล์ไม่ได้: ไม่พบไฟล์ใน Drive หรือ Drive ขัดข้องชั่วคราว กรุณาลองใหม่ ถ้ายังไม่ได้ให้ลบแล้วแนบใหม่');
  }
  if (file.isTrashed()) throw new Error('เปิดไฟล์ไม่ได้: ไฟล์ถูกลบออกจาก Drive แล้ว กรุณาลบรายการนี้แล้วแนบใหม่');
  var size = Number(file.getSize()) || 0;
  if (size > APP_FILE_MAX_BYTES) throw new Error('ไฟล์ใหญ่เกินกว่าจะเปิดในหน้านี้ได้ (' + Math.round(size / 1048576) + ' MB)');
  var blob = file.getBlob();
  var mime = String(file.getMimeType() || blob.getContentType() || 'application/octet-stream');
  var bytes = blob.getBytes(), shown = webMime_(mime, bytes);
  return {
    name: safeFileName_(rec.name || file.getName(), mime), mime: shown, size: size, // นามสกุลตรงกับชนิดไฟล์เสมอ
    preview: APP_FILE_PREVIEW.test(shown), b64: Utilities.base64Encode(bytes)
  };
}

/** ตัวอ่าน PDF ของหน้าดูไฟล์ (KBS-128): เฉพาะผู้ที่เข้าระบบแล้ว · ไม่มีข้อมูลผู้สมัคร */
function apiPdfLib_(token) {
  sessionEmail_(token);
  return pdfLib_();
}

function apiDeleteFile_(token, id, fileId) {
  var email = sessionEmail_(token);
  return withLock_(function () {
    var hit = ownApp_(email, id);
    var rec = filesOf_(id).filter(function (f) { return f.fileId === fileId; })[0];
    if (hit.obj.status === STATUS_SUBMITTED && !rec) throw new Error('ใบสมัครนี้ส่งแล้ว ลบไฟล์ไม่ได้');
    if (!rec) throw new Error('ไม่พบไฟล์');
    if (hit.obj.status === STATUS_SUBMITTED) docReqDeleteCheck_(hit.obj, rec); // ลบได้เฉพาะไฟล์ที่เพิ่งแนบหลังการขอ (KBS-51)
    var file = null;
    try {
      file = DriveApp.getFileById(fileId);
      if (file.isTrashed()) file = null; else file.setTrashed(true);
    } catch (err) {
      if (!isMissingFileError_(err)) {
        console.warn(err);
        throw new Error('ลบไฟล์ไม่สำเร็จ (Google Drive ขัดข้องชั่วคราว) กรุณาลองใหม่อีกครั้ง');
      }
      file = null;
    }
    try {
      var obj = hit.obj;
      obj.fileCount = Math.max(0, Number(obj.fileCount || 0) - 1);
      writeApp_(hit.row, obj);
      markFileDeleted_(rec);
    } catch (err2) {
      if (file) { try { file.setTrashed(false); } catch (e3) { console.warn('กู้ไฟล์คืนจากถังขยะไม่ได้', e3); } }
      throw err2;
    }
    return { ok: true };
  });
}

/* ---------------- ลบแบบร่าง (KBS-131) ---------------- */

/**
 * ผู้สมัครลบแบบร่างของตัวเอง พร้อมโฟลเดอร์ไฟล์แนบ — เฉพาะร่างที่ไม่เคยส่ง 3 ช่วง:
 * (1) ล็อก ตั้งสถานะ "ลบแล้ว" — อีกหน้าจอบันทึก แนบไฟล์ หรือส่งต่อไม่ได้ตั้งแต่ตรงนี้
 * (2) ย้ายไฟล์ไปถังขยะของ Drive นอกล็อก (ใช้เวลานาน) · ไม่สำเร็จ → ตั้งสถานะกลับเป็นร่าง ข้อมูลและไฟล์อยู่ครบ
 * (3) ล็อก ล้างข้อมูลที่กรอกออกจากแถว
 * เก็บแถวไว้ (เลขคำขอ ประเภท อีเมล เวลา): เลขเดิมไม่ถูกใช้ซ้ำ เพดานพื้นที่ยังนับไฟล์ที่อยู่ในถังขยะ
 * และแถวอื่นไม่เลื่อนระหว่างที่ระบบเจ้าหน้าที่อ่านอยู่ (คนละโปรเจกต์ ล็อกไม่ร่วมกัน)
 */
function apiDeleteApp_(token, id) {
  var email = sessionEmail_(token);
  var job = withLock_(function () {
    var hit = ownApp_(email, id), obj = hit.obj;
    if (obj.status !== STATUS_DRAFT) throw new Error('ใบสมัครนี้ส่งแล้ว ลบไม่ได้');
    if (obj.submittedAt) throw new Error('ใบสมัครนี้เคยส่งแล้ว ลบเองไม่ได้ กรุณาติดต่อผู้ดูแล');
    var deleted = appsByEmail_(email, true).filter(function (a) { return a.status === STATUS_DELETED; }).length;
    if (deleted >= MAX_DELETED_PER_EMAIL) throw new Error('อีเมลนี้ลบใบสมัครครบ ' + MAX_DELETED_PER_EMAIL + ' รายการแล้ว กรุณาติดต่อผู้ดูแล');
    var award = award_(obj.award);
    obj.status = STATUS_DELETED;
    writeApp_(hit.row, obj);
    return { obj: obj, award: award };
  });
  var obj = job.obj, est;
  try {
    est = trashAppFiles_(obj, job.award, filesOf_(obj.id));
  } catch (err) {
    console.warn('delete app ' + obj.id + ': ' + err);
    withLock_(function () {
      var hit = findApp_(obj.id);
      obj.status = STATUS_DRAFT;
      if (hit) writeApp_(hit.row, obj);
    });
    throw new Error('ลบใบสมัครไม่สำเร็จ เพราะ Google Drive ขัดข้องชั่วคราว ข้อมูลและไฟล์ยังอยู่ครบ กรุณาลองใหม่อีกครั้ง');
  }
  try {
    withLock_(function () {
      var hit = findApp_(obj.id);
      if (hit) writeApp_(hit.row, { id: obj.id, award: obj.award, status: STATUS_DELETED, email: obj.email, createdAt: obj.createdAt, updatedAt: nowIso_(obj.updatedAt) });
      markAllFilesDeleted_(obj.id);
      try { trashUnusedEstablishment_(est); } catch (err) { console.warn('trash establishment ' + obj.id + ': ' + err); } // โฟลเดอร์เปล่าค้างได้
    });
  } catch (err) {
    // ไฟล์อยู่ในถังขยะและผู้สมัครเปิดใบนี้ไม่ได้แล้ว = ลบแล้ว · ข้อมูลในแถวยังไม่ถูกล้าง ผู้ดูแลล้างเองได้ (เลขคำขออยู่ใน log)
    console.error(JSON.stringify({ op: 'delete-app', app: obj.id, err: 'row not cleared: ' + String(err && err.message || err).slice(0, 200) }));
  }
  return { ok: true };
}
