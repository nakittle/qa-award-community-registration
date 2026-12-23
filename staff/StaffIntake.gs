/**
 * Dashboard การรับสมัคร (แผนหัวข้อ 6.1) — อ่านอย่างเดียว ตัวเลขรวมเท่านั้น
 *  - ผู้ดูแล (admin) และผู้บริหาร (viewer) เห็นเหมือนกัน · กรรมการ (reviewer) ไม่เห็น
 *  - ข้อมูลที่ส่งไปหน้าเว็บไม่มีชื่อ อีเมล เบอร์โทร ที่อยู่ หรือเลขคำขอ (มีเทสต์ตรวจ)
 *  - คำนวณจากแท็บใบสมัคร + ไฟล์แนบ แล้วเก็บแคช 2 นาที (ไม่อ่านทั้ง Sheet ทุกครั้งที่เปิด)
 *  - ตัวกรองประเภทรางวัล: คำนวณไว้ครบทุกตัวเลือก (ทั้งหมด/A/B/P/E) ในครั้งเดียว
 *  - ทนข้อมูลแปลก (KBS-40): ค่าจากผู้สมัครที่ไม่อยู่ในรายการ → กลุ่ม "other" · คำขอที่คำนวณไม่ได้
 *    นับเป็น "อ่านไม่ได้" จากคอลัมน์ของระบบ · แถวที่ประเภทรางวัลไม่รู้จัก → skipped (ไม่อยู่ในตัวกรองใด)
 *    เลขคำขอของแถวเหล่านี้เขียนลง log ของ Apps Script เท่านั้น ไม่ส่งไปหน้าเว็บ
 */

var INTAKE_ROLES = ['admin', 'viewer'];
var INTAKE_CACHE_KEY = 'intake:v1';
var INTAKE_CACHE_S = 120;
var INTAKE_REFRESH_MIN_MS = 10 * 1000; // กดรีเฟรชถี่กว่านี้ ใช้ข้อมูลเดิม
var INTAKE_MAX_DAYS = 366;        // กราฟแนวโน้มย้อนหลังไม่เกิน 1 ปี (ก่อนนั้นส่งเป็นยอดยกมา daily.before)
var INTAKE_CACHE_MAX_BYTES = 95 * 1024; // CacheService เก็บได้ 100 KB ต่อค่า นับเป็นไบต์ UTF-8 (ภาษาไทย 3 ไบต์/ตัว)
var SCORE_BINS = 10; // ช่วงละ 10 คะแนน: 0–9, 10–19, …, 90–100

function apiIntakeDashboard(token, opts) {
  requireStaff_(token, INTAKE_ROLES);
  var cache = staffCache_();
  var hit = readJson_(cache.get(INTAKE_CACHE_KEY));
  var wantFresh = !!(opts && opts.refresh);
  if (hit && (!wantFresh || Date.now() - hit.generatedAt < INTAKE_REFRESH_MIN_MS)) {
    hit.cached = true;
    return hit;
  }
  var data = intakeStats_();
  var json = JSON.stringify(data);
  var bytes = utf8Bytes_(json);
  try {
    if (bytes < INTAKE_CACHE_MAX_BYTES) cache.put(INTAKE_CACHE_KEY, json, INTAKE_CACHE_S);
    else console.warn('intake dashboard ใหญ่เกินแคช: ' + bytes + ' ไบต์ (คำนวณใหม่ทุกครั้งที่เปิด)');
  } catch (err) { console.warn('cache put: ' + err); }
  data.cached = false;
  return data;
}

/** ขนาดข้อความเป็นไบต์ UTF-8 (เพดาน CacheService นับเป็นไบต์) */
function utf8Bytes_(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) { n += 4; i++; } // อีโมจิ ฯลฯ (surrogate pair)
    else n += 3;
  }
  return n;
}

/* ---------------- อ่านข้อมูล ---------------- */

function dayKey_(v) {
  var s = String(v || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function addDays_(key, n) {
  var p = key.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return d.toISOString().slice(0, 10);
}

function daysBetween_(a, b) {
  var pa = a.split('-'), pb = b.split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 86400000);
}

/** object ที่ใช้ค่าจากผู้ใช้เป็น key ได้ปลอดภัย (ไม่มี __proto__/constructor ติดมา) */
function bag_() { return Object.create(null); }

/** ตัวเลขจำกัดช่วง หรือ null ถ้าไม่ใช่ตัวเลขจริง */
function finiteIn_(v, lo, hi) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return null;
  var n = Number(v);
  return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
}

/** ไฟล์ที่ยังใช้งาน แยกตามเลขคำขอ → {appId: [{slot, kb, kind}]} */
function intakeFiles_() {
  var out = bag_();
  if (!staffSs_().getSheetByName(SHEET_FILES)) return out;
  var sh = sheet_(SHEET_FILES);
  if (sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, FILE_COLS.length).getValues().forEach(function (r) {
    var f = rowToObj_(FILE_COLS, r);
    if (!f.appId || f.state === 'ลบแล้ว') return;
    var ext = String(f.name || '').split('.').pop().toLowerCase();
    var kind = ext === 'pdf' ? 'pdf' : /^(jpe?g|png|ai)$/.test(ext) ? 'image' : /^(docx?|xlsx?|pptx?)$/.test(ext) ? 'office' : 'other';
    (out[String(f.appId)] = out[String(f.appId)] || []).push({ slot: String(f.slot), kb: finiteIn_(f.sizeKb, 0, Infinity) || 0, kind: kind });
  });
  return out;
}

/** ประเภทรางวัลของแถว หรือ null ถ้าไม่รู้จัก */
function intakeAward_(o) {
  var id = String(o.award);
  return Object.prototype.hasOwnProperty.call(QA_AWARDS, id) ? QA_AWARDS[id] : null;
}

/** กลุ่มประเภทผลิตภัณฑ์ใน STAFF_PRODUCT_GROUPS — ค่าที่ไม่อยู่ในรายการ → 'other' */
function intakeProduct_(ap, sheetLabel) {
  var pt = ap.productType;
  if (pt === undefined || pt === null || pt === '') {
    pt = (QA_PRODUCT_TYPES.filter(function (t) { return t.label === sheetLabel; })[0] || {}).id || '';
  }
  if (pt === '') return 'none';
  if (typeof pt !== 'string' || !QA_PRODUCT_TYPES.some(function (t) { return t.id === pt; })) return 'other';
  if (pt !== 'herb') return pt;
  return ap.herbForm === 'external' || ap.herbForm === 'internal' ? 'herb_' + ap.herbForm : 'herb';
}

/** ส่วนของข้อเท็จจริงที่อ่านจากคอลัมน์ที่ระบบเขียนเอง (ใช้ได้แม้ JSON ของผู้สมัครอ่านไม่ได้) */
function intakeBase_(o, award, files) {
  var submitted = o.status === STATUS_SUBMITTED;
  var f = {
    award: award.code,
    submitted: submitted,
    email: String(o.email || '').trim().toLowerCase(),
    created: dayKey_(o.createdAt),
    sent: submitted ? dayKey_(o.submittedAt) : '',
    product: 'other',
    province: '',
    provinceRaw: false,
    files: files.length,
    kb: 0,
    kinds: { pdf: 0, image: 0, office: 0, other: 0 },
    stage: submitted ? -1 : 0,
    mid: null,
    disq: [],
    unreadable: false
  };
  files.forEach(function (x) { f.kb += x.kb; f.kinds[x.kind]++; });
  if (submitted) {
    var lo = finiteIn_(o.scoreLo, 0, 100), hi = finiteIn_(o.scoreHi, 0, 100);
    if (lo !== null && hi !== null) f.mid = (lo + hi) / 2;
  }
  return f;
}

/** ข้อเท็จจริงของคำขอ 1 รายการ (ไม่มีข้อมูลระบุตัวตน ยกเว้นอีเมลที่ใช้นับไม่ซ้ำแล้วทิ้ง) */
function intakeFact_(o, files, refMs, provIndex) {
  var award = intakeAward_(o);
  if (!o.id || !award) return null;
  var data = {};
  try { data = JSON.parse(o.json || '{}') || {}; } catch (err) { data = {}; }
  var ap = data.applicant && typeof data.applicant === 'object' ? data.applicant : {};
  var f = intakeBase_(o, award, files);
  f.product = intakeProduct_(ap, o.productType);
  f.province = staffProvinceOf_(ap.province || o.province, provIndex);
  f.provinceRaw = !!String(ap.province || o.province || '').trim();
  if (f.submitted) return f;
  // ร่าง: หาขั้นแรกที่ยังไม่ครบ ด้วยเกณฑ์ชุดเดียวกับตอนผู้สมัครกดส่ง (Criteria.gs)
  var fmap = bag_();
  files.forEach(function (x) { (fmap[x.slot] = fmap[x.slot] || []).push(1); });
  var answers = data.answers && typeof data.answers === 'object' ? data.answers : {};
  var sum = qaSummary(award, { applicant: ap, answers: answers, files: fmap }, refMs, QA_LEVEL_PCT);
  f.disq = sum.disqualify.slice();
  // ตรงกับ submitProblems_ ของแอปผู้สมัคร (ยกเว้นช่องรับรองข้อมูลที่ติ๊กตอนกดส่ง) — "พร้อมส่ง" = กดส่งแล้วผ่าน (KBS-56)
  var missingAp = STAFF_REQUIRED_APPLICANT.some(function (k) { return !qaApplicantOptional(k, ap) && !String(ap[k] || '').trim(); }) ||
    (ap.productType === 'herb' && !ap.herbForm) || !staffProvinceOf_(ap.province);
  if (missingAp) f.stage = 0;
  else if (sum.gates.ok < sum.gates.total) f.stage = 1;
  else if (sum.missingRequiredFiles.length || (sum.missingProfile || []).length || sum.missingFields.length || sum.unansweredRequired.length || sum.invalidAnswers.length || sum.disqualify.length) f.stage = 2;
  else f.stage = 3;
  return f;
}

/* ---------------- สรุปตัวเลข ---------------- */

function intakeStats_() {
  var nowMs = Date.now();
  var today = Utilities.formatDate(new Date(nowMs), 'Asia/Bangkok', 'yyyy-MM-dd');
  var provinces = staffProvinces_();
  var provIndex = {};
  provinces.forEach(function (p) { provIndex[p.name] = p.region; });

  var sh = sheet_(SHEET_APPS);
  var last = sh.getLastRow();
  var rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, APP_COLS.length).getValues();
  var filesBy = intakeFiles_();
  var refMs = refDateMs_();
  var facts = [], skipped = [], unreadable = [];
  rows.forEach(function (r) {
    var o = rowToObj_(APP_COLS, r);
    if (!o.id || o.status === STATUS_DELETED) return; // แบบร่างที่ผู้สมัครลบเอง (KBS-131)
    var award = intakeAward_(o);
    if (!award) { skipped.push(String(o.id)); return; }
    var files = filesBy[String(o.id)] || [];
    try {
      facts.push(intakeFact_(o, files, refMs, provIndex));
    } catch (err) {
      // คำขอเดียวอ่านไม่ได้ ต้องไม่ทำให้ Dashboard ทั้งหน้าพัง — นับจากคอลัมน์ของระบบแทน
      var f = intakeBase_(o, award, files);
      f.unreadable = true;
      facts.push(f);
      unreadable.push(String(o.id) + ' (' + (err && err.message || err) + ')');
    }
  });
  if (skipped.length) console.warn('Dashboard: ประเภทรางวัลไม่รู้จัก ' + skipped.length + ' แถว: ' + skipped.slice(0, 20).join(', '));
  if (unreadable.length) console.warn('Dashboard: อ่านข้อมูลคำขอไม่ได้ ' + unreadable.length + ' รายการ: ' + unreadable.slice(0, 20).join(', '));

  // แกนวันเดียวกันทุกตัวกรอง: วันแรกที่มีคำขอ → วันนี้ (หรือวันล่าสุดที่มีข้อมูล)
  var first = '', lastDay = today;
  facts.forEach(function (f) {
    [f.created, f.sent].forEach(function (d) {
      if (!d) return;
      if (!first || d < first) first = d;
      if (d > lastDay) lastDay = d;
    });
  });
  var days = first ? Math.min(INTAKE_MAX_DAYS, daysBetween_(first, lastDay) + 1) : 0;
  var start = days ? addDays_(lastDay, -(days - 1)) : today;

  var filters = { all: intakeSubset_(facts, start, days) };
  QA_AWARD_ORDER.forEach(function (id) {
    var code = QA_AWARDS[id].code;
    filters[code] = intakeSubset_(facts.filter(function (f) { return f.award === code; }), start, days);
  });
  return {
    generatedAt: nowMs,
    today: today,
    system: intakeSystem_(today),
    daily: { start: start, days: days },
    skipped: skipped.length,
    filters: filters
  };
}

function intakeSystem_(today) {
  var win = { open: true };
  try { win = applyWindow_(); } catch (err) { win = { open: false, reason: 'อ่านค่าตั้งค่าไม่ได้' }; }
  var cd = parseSettingDate_(getSetting_('closeDate', ''));
  var closeKey = cd ? Utilities.formatDate(cd, 'Asia/Bangkok', 'yyyy-MM-dd') : '';
  var quota = null;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (err2) { quota = null; }
  return {
    open: !!win.open,
    staffOnly: siteStaffOnly_(), // เว็บสมัครเข้าได้เฉพาะเจ้าหน้าที่ (KBS-113)
    reason: win.reason || '',
    closeDate: closeKey,
    closeDateInvalid: cd === null,
    daysLeft: closeKey ? Math.max(-1, daysBetween_(today, closeKey)) : null,
    mailQuota: quota
  };
}

function intakeSubset_(facts, start, days) {
  var created = [], sent = [];
  for (var i = 0; i < days; i++) { created.push(0); sent.push(0); }
  var before = { created: 0, submitted: 0 }; // ก่อนวันแรกของกราฟ (ข้อมูลเก่ากว่า 1 ปี) → ยอดยกมาของเส้นสะสม
  var emails = bag_(), nEmails = 0;
  var byAward = bag_(), byProduct = bag_(), prov = bag_(), provOther = { submitted: 0, draft: 0 };
  var funnel = [0, 0, 0, 0];
  var disq = bag_();
  var unreadable = 0;
  var files = { count: 0, kb: 0, apps: 0, kinds: { pdf: 0, image: 0, office: 0, other: 0 } };
  var mids = [];
  QA_AWARD_ORDER.forEach(function (id) { byAward[QA_AWARDS[id].code] = { submitted: 0, draft: 0 }; });
  STAFF_PRODUCT_GROUPS.forEach(function (g) { byProduct[g.key] = { submitted: 0, draft: 0 }; });
  var submitted = 0;

  facts.forEach(function (f) {
    var st = f.submitted ? 'submitted' : 'draft';
    if (f.submitted) submitted++;
    if (f.email && !emails[f.email]) { emails[f.email] = 1; nEmails++; }
    var ci = f.created ? daysBetween_(start, f.created) : -1;
    if (ci >= 0 && ci < days) created[ci]++;
    else if (f.created && ci < 0) before.created++;
    var si = f.sent ? daysBetween_(start, f.sent) : -1;
    if (si >= 0 && si < days) sent[si]++;
    else if (f.sent && si < 0) before.submitted++;
    byAward[f.award][st]++;
    (byProduct[f.product] || byProduct.other)[st]++;
    if (f.unreadable) unreadable++;
    if (f.province) { prov[f.province] = prov[f.province] || { submitted: 0, draft: 0 }; prov[f.province][st]++; }
    else if (f.provinceRaw) provOther[st]++;
    if (!f.submitted) {
      funnel[f.stage]++;
      f.disq.forEach(function (id) { var k = f.award + '|' + id; disq[k] = (disq[k] || 0) + 1; });
    }
    if (f.submitted && f.mid !== null) mids.push(f.mid);
    if (f.files) {
      files.count += f.files; files.kb += f.kb; files.apps++;
      Object.keys(f.kinds).forEach(function (k) { files.kinds[k] += f.kinds[k]; });
    }
  });

  var bins = [];
  for (var b = 0; b < SCORE_BINS; b++) bins.push(0);
  mids.forEach(function (m) { bins[Math.min(SCORE_BINS - 1, Math.max(0, Math.floor(m / 10)))]++; });
  mids.sort(function (a, c) { return a - c; });
  var median = !mids.length ? null : mids.length % 2 ? mids[(mids.length - 1) / 2] : (mids[mids.length / 2 - 1] + mids[mids.length / 2]) / 2;

  var disqList = Object.keys(disq).map(function (k) {
    var p = k.split('|');
    return { award: p[0], item: p[1], title: itemTitle_(p[0], p[1]), count: disq[k] };
  }).sort(function (a, c) { return c.count - a.count || (a.award + a.item).localeCompare(c.award + c.item); }).slice(0, 10);

  return {
    kpi: { total: facts.length, submitted: submitted, drafts: facts.length - submitted, emails: nEmails },
    daily: { created: created, submitted: sent, before: before },
    byAward: QA_AWARD_ORDER.map(function (id) { var c = QA_AWARDS[id].code; return { code: c, submitted: byAward[c].submitted, draft: byAward[c].draft }; }),
    byProduct: STAFF_PRODUCT_GROUPS.map(function (g) { return { key: g.key, submitted: byProduct[g.key].submitted, draft: byProduct[g.key].draft }; }),
    provinces: Object.keys(prov).map(function (p) { return { name: p, submitted: prov[p].submitted, draft: prov[p].draft }; }),
    provinceOther: provOther,
    funnel: funnel,
    selfScore: { n: mids.length, bins: bins, median: median, mean: mids.length ? mids.reduce(function (a, c) { return a + c; }, 0) / mids.length : null },
    disqualify: disqList,
    files: { count: files.count, mb: Math.round(files.kb / 1024 * 10) / 10, appsWithFiles: files.apps, kinds: files.kinds },
    unreadable: unreadable
  };
}

function itemTitle_(code, itemId) {
  for (var a = 0; a < QA_AWARD_ORDER.length; a++) {
    var award = QA_AWARDS[QA_AWARD_ORDER[a]];
    if (award.code !== code) continue;
    for (var s = 0; s < award.sections.length; s++) {
      var items = award.sections[s].items;
      for (var i = 0; i < items.length; i++) if (items[i].id === itemId) return items[i].title;
    }
  }
  return '';
}
