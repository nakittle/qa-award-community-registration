/**
 * ตรวจระบบเจ้าหน้าที่บน Sheet จริง (KBS-69) — เจ้าของระบบรัน checkStaffSystem จาก Apps Script editor แล้วดูผลใน Execution log
 *
 * อ่านอย่างเดียว: ไม่สร้างแท็บ ไม่แก้เซลล์ ไม่แตะไฟล์ ไม่ส่งอีเมล → รันได้ทุกเมื่อ รวมถึงหลังเปิดรับสมัคร
 * ผลมีเฉพาะจำนวน เลขแถว และชื่อแท็บ/คอลัมน์/ค่าตั้งค่าของระบบ → คัดลอกส่งให้ช่วยดูได้
 * ห้ามใส่ข้อความจากเซลล์ลงในผลตรวจ: ช่องที่พิมพ์ผิดหรือหัวคอลัมน์ที่เพี้ยนอาจเป็นข้อมูลของผู้สมัคร (tools/staff-check.test.mjs คุมไว้)
 */

/** ค่าในแท็บ "ตั้งค่า" ที่ไม่มีแถวให้ตั้งแต่แรก — ผู้ดูแลเพิ่มแถวเองเมื่อต้องการเปลี่ยนจากค่าเริ่มต้น */
var STAFF_SETTING_KEYS = ['passScore', 'passScoreB', 'reviewNoteBelowSelf', 'reviewDueDate', 'docRequestDays',
  'staffCodesPerEmailDay', 'staffCodesPerDay', 'applicantUrl', 'staffUrl'];
var CHECK_ROWS_SHOWN = 10;

/** ชื่อค่าตั้งค่าทุกตัวที่แอปผู้สมัครและระบบเจ้าหน้าที่อ่าน */
function staffKnownSettings_() {
  return DEFAULT_SETTINGS.map(function (r) { return r[0]; }).concat(STAFF_SETTING_KEYS);
}

/** "แถว 3, 7 และอีก 5 แถว" */
function checkRows_(rows) {
  var more = rows.length - CHECK_ROWS_SHOWN;
  return 'แถว ' + rows.slice(0, CHECK_ROWS_SHOWN).join(', ') + (more > 0 ? ' และอีก ' + more + ' แถว' : '');
}

/** ช่อง TRUE/FALSE ที่พิมพ์คำอื่น — ระบบอ่านเป็น FALSE โดยไม่แจ้ง */
function checkOddBool_(text) {
  var t = String(text || '').trim();
  return !!t && !truthy_(t) && !/^(false|ไม่|ไม่ใช่|n|no|0)$/i.test(t);
}

function checkStaffSystem() {
  requireOwner_('checkStaffSystem');
  var lines = ['ตรวจระบบเจ้าหน้าที่ ' + staffNow_().slice(0, 16).replace('T', ' ') + ' · ✓ ใช้ได้ · ! ควรดู · ✗ ต้องแก้ · – ยังตรวจไม่ได้'];
  var count = { '✗': 0, '!': 0, '–': 0 };
  // หัวข้อละ 1 บรรทัด ตามด้วยปัญหาที่พบ · หัวข้อหนึ่งล้ม หัวข้ออื่นยังตรวจต่อ
  // fn(p): p.bad/p.warn แจ้งปัญหา · คืนข้อความสรุป หรือ {skip: เหตุผลที่ยังตรวจไม่ได้}
  var part = function (label, fn) {
    var bad = [], warn = [], note = '';
    try {
      note = fn({
        bad: function (m) { bad.push(m); }, warn: function (m) { warn.push(m); },
        clean: function () { return !bad.length && !warn.length; }
      });
    } catch (e) {
      bad.push(String(e && e.message || e).slice(0, 200));
    }
    var skip = note && note.skip;
    var mark = bad.length ? '✗' : warn.length ? '!' : skip ? '–' : '✓';
    if (mark !== '✓') count[mark]++;
    if (skip) note = skip;
    lines.push(mark + ' ' + label + (note ? ' — ' + note : ''));
    bad.forEach(function (m) { lines.push('    ✗ ' + m); });
    warn.forEach(function (m) { lines.push('    ! ' + m); });
    return !bad.length;
  };

  if (part('เปิด Google Sheet', function () { staffSs_(); })) {
    part('แท็บของแอปผู้สมัคร', checkAppTabs_);
    part('แท็บการให้คะแนน', checkReviewTabs_);
    part('รายชื่อเจ้าหน้าที่', checkStaffList_);
    part('ค่าตั้งค่าการให้คะแนน', checkSettings_);
    part('ลิงก์ในอีเมล', checkMailLinks_);
    part('อีเมลรหัสเข้าระบบ', checkCodeMail_);
    part('เปิดไฟล์หลักฐาน', checkDriveFile_);
    part('คำนวณ Dashboard', checkDashboards_);
    part('งานที่มอบหมาย', checkAssignments_);
  }
  var sum = [['✗', 'ต้องแก้ '], ['!', 'ควรดู '], ['–', 'ยังตรวจไม่ได้ ']].filter(function (s) { return count[s[0]]; })
    .map(function (s) { return s[1] + count[s[0]] + ' ข้อ'; });
  lines.push('สรุป: ' + (sum.join(' · ') || 'ผ่านทุกข้อ'));
  var out = lines.join('\n');
  console.log(out);
  return out;
}

/** แท็บที่แอปผู้สมัครเขียน: ระบบเจ้าหน้าที่อ่านตามตำแหน่งคอลัมน์และไม่แก้ให้ หัวคอลัมน์จึงต้องตรงทุกช่อง */
function checkAppTabs_(p) {
  var ss = staffSs_();
  [[SHEET_APPS, APP_COLS], [SHEET_FILES, FILE_COLS], [SHEET_SETTINGS, null]].forEach(function (t) {
    var sh = ss.getSheetByName(t[0]);
    if (!sh) { p.bad('ไม่พบแท็บ "' + t[0] + '" — ห้ามลบหรือเปลี่ยนชื่อแท็บของระบบ'); return; }
    if (!t[1]) return;
    var plan = tabColsPlan_(sh, t[1]);
    var at = plan.ops.length ? plan.ops[0].col : plan.bad ? plan.bad.col : 0;
    if (at) p.bad('แท็บ "' + t[0] + '" คอลัมน์ที่ ' + at + ' ควรเป็น "' + t[1][at - 1][1] + '" — แก้หัวคอลัมน์ให้ตรง (ระบบอ่านตามตำแหน่งคอลัมน์)');
  });
  return p.clean() ? 'หัวคอลัมน์ตรงกับระบบ' : '';
}

function checkReviewTabs_(p) {
  var ss = staffSs_(), missing = [];
  [[SHEET_REVIEWS, REVIEW_COLS], [SHEET_REVIEW_LOG, REVIEW_LOG_COLS], [SHEET_DOC_REQ, DOC_REQ_COLS]].forEach(function (t) {
    var sh = ss.getSheetByName(t[0]);
    if (!sh || sh.getLastRow() === 0) { missing.push('"' + t[0] + '"'); return; }
    var plan = tabColsPlan_(sh, t[1]);
    if (plan.bad) p.bad('แท็บ "' + t[0] + '" คอลัมน์ที่ ' + plan.bad.col + ' ควรเป็น "' + plan.bad.want + '" — แก้หัวคอลัมน์ให้ตรง ไม่งั้นมอบหมายและให้คะแนนไม่ได้');
    else if (plan.ops.length) p.warn('แท็บ "' + t[0] + '" ขาด ' + plan.ops.length + ' คอลัมน์ — ระบบเติมให้เองเมื่อใช้งานครั้งต่อไป');
  });
  if (missing.length) return 'ยังไม่มี ' + missing.join(', ') + ' — ระบบสร้างเองเมื่อใช้ครั้งแรก';
  return p.clean() ? 'หัวคอลัมน์ตรงกับระบบ' : '';
}

function checkStaffList_(p) {
  var list = staffList_(); // ไม่มีแท็บ → ข้อความบอกให้รัน setupStaff
  var sh = staffSs_().getSheetByName(SHEET_STAFF);
  var head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(function (h) { return String(cellValue_(h)).trim(); });
  STAFF_COLS.forEach(function (c) {
    if (c[0] !== 'note' && head.indexOf(c[1]) < 0) p.warn('ไม่พบหัวคอลัมน์ "' + c[1] + '" — ระบบอ่านจากตำแหน่งเดิมแทน แก้ชื่อหัวคอลัมน์ให้ตรง');
  });
  var n = { admin: 0, reviewer: 0, viewer: 0 }, covered = {}, seen = bag_();
  var all = Object.keys(QA_REGIONS).map(Number);
  list.forEach(function (s) {
    if (!s.email && !s.name && !s.text.role && !s.text.active) return; // แถวว่าง
    var at = 'แถว ' + s.row + ': ', valid = true;
    if (checkOddBool_(s.text.active)) p.warn(at + 'อ่านช่อง "ใช้งานอยู่" ไม่ออก — ระบบถือว่าปิดใช้งาน (ใช้ TRUE หรือ FALSE)');
    if (s.email && seen[s.email]) { p.warn(at + 'อีเมลซ้ำกับแถว ' + seen[s.email] + ' — เหลือไว้แถวเดียว'); return; }
    if (s.email) seen[s.email] = s.row;
    if (!s.active) return;
    try { staffEmail_(s.email); } catch (e) { valid = false; }
    if (!valid) { p.warn(at + 'รูปแบบอีเมลไม่ถูกต้อง — เข้าระบบไม่ได้'); return; }
    if (!s.role) { p.warn(at + 'ระบบไม่รู้จักคำในช่อง "บทบาท" — เข้าระบบไม่ได้ (ใช้ ผู้ดูแล, กรรมการ หรือ ผู้บริหาร)'); return; }
    n[s.role]++;
    if (REVIEWER_ROLES.indexOf(s.role) < 0) { // ผู้บริหารรับงานไม่ได้ และเห็นทุกเขต
      if (s.regions.length) p.warn(at + 'ผู้บริหารเห็นทุกเขตเสมอ ช่อง "เขตสุขภาพที่ดูแล" ไม่มีผล');
      return;
    }
    if (staffRegions_(s.text.regions).odd.length) {
      p.warn(at + 'ช่อง "เขตสุขภาพที่ดูแล" มีคำที่ระบบไม่รู้จัก (ใช้เลข 1–13) — อ่านได้เป็น ' + (s.regions.length ? 'เขต ' + s.regions.join(', ') : 'ทุกเขต'));
    }
    if (s.role === 'reviewer') (s.regions.length ? s.regions : all).forEach(function (r) { covered[r] = true; });
  });
  var open = all.filter(function (r) { return !covered[r]; });
  if (!n.admin) p.bad('ไม่มีผู้ดูแลที่ใช้งานอยู่ — มอบหมายงานไม่ได้ เพิ่มอย่างน้อย 1 คน');
  if (!n.reviewer) p.warn('ยังไม่มีกรรมการที่ใช้งานอยู่ — มอบหมายได้เฉพาะผู้ดูแล');
  else if (open.length) p.warn('ยังไม่มีกรรมการดูแลเขตสุขภาพที่ ' + open.join(', '));
  return 'ใช้งานอยู่: ผู้ดูแล ' + n.admin + ' · กรรมการ ' + n.reviewer + ' · ผู้บริหาร ' + n.viewer;
}

/** ค่าที่พิมพ์ผิดแล้วระบบใช้ค่าเริ่มต้นแทนโดยไม่แจ้ง + ชื่อค่าที่สะกดผิดหรือใส่ซ้ำ */
function checkSettings_(p) {
  var caps = codeCaps_(), due = reviewDue_();
  var used = {
    passScore: reviewThreshold_('A'), passScoreB: reviewThreshold_('B'), docRequestDays: docReqDefaultDays_(),
    staffCodesPerEmailDay: caps.each, staffCodesPerDay: caps.all
  };
  Object.keys(used).forEach(function (k) {
    var typed = String(getSetting_(k, '')).replace(/,/g, '').trim();
    if (typed && Number(typed) !== used[k]) p.warn(k + ' อ่านไม่ได้หรืออยู่นอกช่วงที่รับ — ระบบใช้ ' + used[k] + ' แทน');
  });
  ['passScore', 'passScoreB'].forEach(function (k) { if (used[k] > 100) p.warn(k + ' เกิน 100 — จะไม่มีคำขอใดได้รางวัล'); });
  if (due.dueInvalid) p.warn('reviewDueDate อ่านเป็นวันที่ไม่ได้ — พิมพ์แบบ 2027-05-31 หรือ 31/05/2570');
  if (checkOddBool_(getSetting_('reviewNoteBelowSelf', ''))) p.warn('reviewNoteBelowSelf อ่านไม่ออก — ระบบถือว่า FALSE (ไม่บังคับใส่ความเห็น)');

  var sh = staffSs_().getSheetByName(SHEET_SETTINGS);
  var known = staffKnownSettings_(), seen = bag_(), unknown = [];
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().forEach(function (r, i) {
    var k = String(r[0]).trim(), row = i + 2;
    if (!k) return;
    if (known.indexOf(k) < 0) { unknown.push(row); return; }
    if (seen[k]) p.warn('แถว ' + row + ': ' + k + ' ใส่ซ้ำกับแถว ' + seen[k] + ' — ระบบใช้แถวล่างสุด');
    seen[k] = row;
  });
  if (unknown.length) p.warn(checkRows_(unknown) + ': ระบบไม่รู้จักชื่อค่านี้ — ตรวจตัวสะกด (ตัวพิมพ์เล็ก/ใหญ่ต้องตรง)');
  return 'เส้นได้รางวัล ' + used.passScore + ' (Best of the best ' + used.passScoreB + ') · ขอเอกสารเพิ่มให้เวลา ' + used.docRequestDays +
    ' วัน · รหัสเข้าระบบต่อวัน คนละ ' + caps.each + ' รวม ' + caps.all + ' ฉบับ · ' +
    (due.due ? 'ครบกำหนดส่งผล ' + due.due : due.dueInvalid ? 'วันครบกำหนดส่งผลอ่านไม่ได้' : 'ยังไม่ได้ตั้งวันครบกำหนดส่งผล');
}

function checkMailLinks_(p) {
  var links = [
    ['applicantUrl', 'อีเมลขอเอกสารเพิ่มจะไม่มีลิงก์ให้ผู้สมัครกด'],
    ['staffUrl', 'อีเมลแจ้งกรรมการ (ได้งานใหม่ ปลดล็อก ผู้สมัครส่งเอกสารเพิ่ม) จะไม่มีลิงก์']
  ].map(function (l) {
    var url = String(getSetting_(l[0], '')).trim();
    if (!url) p.warn(l[0] + ' ยังว่าง — ' + l[1]);
    else if (!/^https:\/\//.test(url)) p.warn(l[0] + ' ไม่ได้ขึ้นต้นด้วย https:// — ' + l[1]);
    else if (/\/dev\/?([?#]|$)/.test(url)) p.warn(l[0] + ' เป็นลิงก์ทดสอบ /dev ที่เปิดได้เฉพาะเจ้าของ — ใช้ลิงก์ที่ลงท้ายด้วย /exec');
    return url;
  });
  if (links[0] && links[0] === links[1]) p.warn('applicantUrl กับ staffUrl เป็นลิงก์เดียวกัน — ตรวจว่าใส่ถูกช่อง');
  return p.clean() ? 'ใส่ครบทั้ง applicantUrl และ staffUrl' : '';
}

function checkCodeMail_(p) {
  var caps = codeCaps_(), sent = codesToday_().n, left = MailApp.getRemainingDailyQuota();
  if (left < OTP_MIN_MAIL_QUOTA) {
    p.bad('โควตาอีเมลของบัญชีเจ้าของเหลือ ' + left + ' ฉบับ (ต่ำกว่า ' + OTP_MIN_MAIL_QUOTA + ') — ระบบหยุดส่งรหัส เจ้าหน้าที่เข้าระบบไม่ได้จนกว่าโควตาจะคืน');
  }
  if (sent >= caps.all) p.bad('ส่งรหัสครบ ' + caps.all + ' ฉบับของวันนี้แล้ว — รอพรุ่งนี้ หรือเพิ่ม staffCodesPerDay ในแท็บ "' + SHEET_SETTINGS + '"');
  return 'วันนี้ส่งแล้ว ' + sent + '/' + caps.all + ' ฉบับ · โควตาอีเมลของบัญชีเจ้าของเหลือ ' + left + ' ฉบับ';
}

/** ลองเปิดไฟล์แนบล่าสุดที่ยังใช้งาน 1 ไฟล์ (ดูสถานะอย่างเดียว ไม่อ่านเนื้อไฟล์) */
function checkDriveFile_(p) {
  var sh = sheet_(SHEET_FILES), last = sh.getLastRow();
  var rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, FILE_COLS.length).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {
    var f = rowToObj_(FILE_COLS, rows[i]);
    if (!f.fileId || f.state === 'ลบแล้ว') continue;
    var at = 'ไฟล์ของแถว ' + (i + 2) + ' ในแท็บ "' + SHEET_FILES + '" ', file = null;
    try { file = DriveApp.getFileById(String(f.fileId)); } catch (e) { file = null; }
    if (!file) p.bad(at + 'เปิดไม่ได้ — ตรวจว่าไฟล์ยังอยู่ใน Drive และบัญชีเจ้าของสคริปต์เปิดได้');
    else if (file.isTrashed()) p.bad(at + 'อยู่ในถังขยะของ Drive — กรรมการเปิดไม่ได้');
    return p.clean() ? 'ลองเปิดไฟล์ล่าสุด 1 ไฟล์ได้' : '';
  }
  return { skip: 'ยังไม่มีไฟล์แนบให้ลองเปิด' };
}

function checkDashboards_(p) {
  var intake = intakeStats_(), all = intake.filters.all, progress = progressStats_();
  if (intake.skipped) p.warn(intake.skipped + ' รายการไม่ถูกนับ เพราะระบบไม่รู้จักค่าในคอลัมน์ "ประเภทรางวัล" ของแท็บ "' + SHEET_APPS + '"');
  if (all.unreadable) p.warn('อ่านข้อมูลคำขอไม่ครบ ' + all.unreadable + ' รายการ (เลขคำขออยู่ใน Execution log)');
  if (progress.unreadable) p.warn('อ่านคะแนนไม่ได้ ' + progress.unreadable + ' รายการ (เลขคำขออยู่ใน Execution log)');
  return 'คำขอ ' + all.kpi.total + ' รายการ (ส่งแล้ว ' + all.kpi.submitted + ' · ร่าง ' + all.kpi.drafts + ')';
}

/** แถวในแท็บการให้คะแนน/ขอเอกสารที่ไม่สอดคล้องกับใบสมัครหรือรายชื่อเจ้าหน้าที่ เช่น แถวทดสอบที่ลืมลบ */
function checkAssignments_(p) {
  var ss = staffSs_(), tabs = {};
  var shifted = [[SHEET_REVIEWS, REVIEW_COLS], [SHEET_DOC_REQ, DOC_REQ_COLS]].some(function (t) {
    var sh = ss.getSheetByName(t[0]);
    if (!sh || sh.getLastRow() < 2) return false;
    tabs[t[0]] = sh;
    var plan = tabColsPlan_(sh, t[1]);
    return plan.bad || plan.ops.length;
  });
  if (shifted) return { skip: 'หัวคอลัมน์แท็บการให้คะแนนยังไม่ตรง แก้ก่อนแล้วรันใหม่' };

  var ids = appIds_(), reviewers = bag_(), byId = bag_();
  staffList_().forEach(function (s) { if (canReview_(s)) reviewers[s.email] = true; });
  var gone = [], twice = [], away = [], odd = [], assigned = 0, done = 0;
  if (tabs[SHEET_REVIEWS]) reviewRows_(tabs[SHEET_REVIEWS]).list.forEach(function (r) {
    var o = r.obj, status = String(o.status || '').trim();
    if (byId[o.appId]) byId[o.appId].push(r.row);
    else { byId[o.appId] = [r.row]; if (o.reviewer) assigned++; if (o.statusKey === 'done') done++; }
    if (!ids[o.appId]) { gone.push(r.row); return; }
    if (status && o.statusKey === 'todo' && status !== REVIEW_STATUS.todo && status !== 'todo') odd.push(r.row);
    if (o.reviewer && !reviewers[o.reviewer] && o.statusKey !== 'done' && o.statusKey !== 'withdraw') away.push(r.row);
  });
  Object.keys(byId).forEach(function (id) { if (byId[id].length > 1) twice = twice.concat(byId[id]); });
  var say = function (tab, rows, msg) { if (rows.length) p.warn('แท็บ "' + tab + '" ' + checkRows_(rows) + ': ' + msg); };
  var old = 'ไม่มีคำขอเลขนี้ในแท็บ "' + SHEET_APPS + '" — ถ้าเป็นข้อมูลทดสอบให้ลบแถวก่อนเปิดรับสมัคร ไม่งั้นคำขอใหม่ที่ได้เลขเดียวกันจะมีข้อมูลเดิมติดมา';
  say(SHEET_REVIEWS, gone, old);
  say(SHEET_REVIEWS, twice, 'เลขคำขอซ้ำ — ระบบใช้แถวล่างสุด ควรเหลือแถวเดียว');
  say(SHEET_REVIEWS, away, 'กรรมการปิดใช้งานหรือไม่อยู่ในรายชื่อ — มอบหมายใหม่');
  say(SHEET_REVIEWS, odd, 'อ่านช่อง "สถานะ" ไม่ออก — ระบบถือว่ายังไม่เริ่ม');
  var docs = tabs[SHEET_DOC_REQ], lost = [];
  if (docs) docs.getRange(2, 1, docs.getLastRow() - 1, 1).getValues().forEach(function (r, i) {
    var id = String(cellValue_(r[0]) || '').trim();
    if (id && !ids[id]) lost.push(i + 2);
  });
  say(SHEET_DOC_REQ, lost, old);
  return assigned ? 'มอบหมายแล้ว ' + assigned + ' รายการ · ส่งผลแล้ว ' + done : 'ยังไม่มีการมอบหมาย';
}
