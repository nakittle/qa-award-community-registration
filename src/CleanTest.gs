/**
 * เมนู "ลบข้อมูลทดสอบ (ก่อนเปิดรับ)" — KBS-191
 * เว็บเปิดสาธารณะตั้งแต่ 25 ธ.ค. 2569 ใบสมัครจริงจึงอาจปนกับใบทดสอบ (KBS-189) เมนูนี้คัดแยกให้ และแสดงเฉพาะเลขคำขอ
 *  - สร้างก่อน 25 ธ.ค. 2569           = ทดสอบ (ตอนนั้นเว็บเปิดเฉพาะเจ้าหน้าที่)
 *  - ตั้งแต่ 25 ธ.ค. ด้วยอีเมลทีมงาน    = น่าจะทดสอบ ถามแยกอีกครั้ง
 *  - อื่น ๆ หรืออ่านวันที่ไม่ออก          = เก็บไว้
 * กู้คืนได้: ไฟล์อยู่ในถังขยะของ Drive 30 วัน · แถวอยู่ในประวัติเวอร์ชันของ Sheet
 */

var CLEAN_REAL_FROM = '2026-12-25';  // ใบที่สร้างตั้งแต่วันนี้อาจเป็นใบจริง
var CLEAN_LAST_DAY = '2026-12-27';   // หลังวันนี้เมนูไม่ทำงาน กันกดพลาดเมื่อมีผู้สมัครจริงแล้ว
var CLEAN_BUDGET_MS = 4 * 60 * 1000; // Apps Script หยุดที่ 6 นาที · ไม่ทันให้กดเมนูซ้ำเพื่อทำต่อ

function cleanTestData() {
  var ui = requireMenu_();
  if (nowIso_().slice(0, 10) > CLEAN_LAST_DAY) {
    ui.alert('เมนูนี้ใช้ได้ถึงวันที่ 27 ธ.ค. 2569 เท่านั้น เพราะหลังจากนั้นมีใบสมัครจริงแล้ว\n\nไม่มีข้อมูลใดถูกลบ');
    return;
  }
  var plan = cleanPlan_(), sure = plan.old;
  if (plan.team.length) {
    var ans = ui.alert('ใบที่สร้างตั้งแต่ 25 ธ.ค. ด้วยอีเมลทีมงาน',
      plan.team.length + ' ใบ: ' + cleanIds_(plan.team) + '\n\nเป็นใบทดสอบทั้งหมดใช่ไหม\n\nใช่ = ลบด้วย · ไม่ใช่ = เก็บไว้ทั้งหมด', ui.ButtonSet.YES_NO_CANCEL);
    if (ans === ui.Button.YES) sure = sure.concat(plan.team);
    else if (ans === ui.Button.NO) plan.keep = plan.keep.concat(plan.team);
    else return;
  }
  if (!sure.length && !plan.orphans) {
    ui.alert('ไม่มีข้อมูลทดสอบให้ลบ\n\nใบที่เก็บไว้ ' + plan.keep.length + ' ใบ: ' + cleanIds_(plan.keep));
    return;
  }
  var p = ui.prompt('ยืนยันการลบข้อมูลทดสอบ',
    'จะลบ ' + sure.length + ' ใบ: ' + cleanIds_(sure) +
    '\n\nเก็บไว้ ' + plan.keep.length + ' ใบ: ' + cleanIds_(plan.keep) +
    (plan.orphans ? '\n\nแถวในแท็บอื่นที่ไม่มีใบสมัครแล้ว ' + plan.orphans + ' แถว จะถูกลบด้วย' : '') +
    '\n\nไฟล์ย้ายไปถังขยะ Drive (กู้ได้ 30 วัน) แถวในทุกแท็บของใบเหล่านี้ถูกลบ (กู้ได้จาก ไฟล์ > ประวัติเวอร์ชัน)' +
    '\nปิดหน้าเว็บทั้งสองระบบก่อน ใช้เวลาได้ถึง 5 นาที\n\nพิมพ์จำนวนใบที่จะลบ (' + sure.length + ') แล้วกดตกลง', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return;
  if (p.getResponseText().trim() !== String(sure.length)) {
    ui.alert('ตัวเลขไม่ตรง จึงไม่ได้ลบข้อมูลใด');
    return;
  }
  ui.alert(cleanReport_(cleanRun_(sure.map(function (a) { return a.id; }))));
}

function cleanIds_(apps) {
  return apps.length ? apps.map(function (a) { return a.id; }).sort().join(', ') : '-';
}

/** อีเมลเทียบแบบไม่สน +ต่อท้าย: ชื่อ+uat1@gmail.com = ชื่อ@gmail.com */
function cleanMail_(email) {
  return String(email || '').trim().toLowerCase().replace(/\+[^@]*@/, '@');
}

/** แยกทุกแถวในแท็บใบสมัครเป็น {old, team, keep, orphans} */
function cleanPlan_() {
  return sameSheet_(function () {
    var team = {}, t = staffTab_();
    if (t) t.rows.forEach(function (r) { team[cleanMail_(t.email(r))] = true; });
    testEmails_().concat(adminEmails_()).forEach(function (e) { team[cleanMail_(e)] = true; });
    delete team[''];
    var out = { old: [], team: [], keep: [], orphans: 0 }, known = {}, apps = cleanApps_();
    apps.forEach(function (a) { known[a.id] = (known[a.id] || 0) + 1; });
    apps.forEach(function (a) {
      var day = (/^\d{4}-\d{2}-\d{2}/.exec(String(a.createdAt)) || [''])[0];
      if (known[a.id] > 1) out.keep.push(a); // เลขซ้ำ (มีคนคัดลอกแถว) แยกไม่ออกว่าไฟล์ของแถวไหน
      else if (day && day < CLEAN_REAL_FROM) out.old.push(a);
      else if (day && team[cleanMail_(a.email)]) out.team.push(a);
      else out.keep.push(a);
    });
    cleanTabs_().forEach(function (c) {
      cleanIdCells_(c).forEach(function (id) { if (id && !known[id]) out.orphans++; });
    });
    return out;
  });
}

/** ทุกใบโดยไม่อ่านคอลัมน์ JSON */
function cleanApps_() {
  var sh = sheet_(SHEET_APPS), last = sh.getLastRow(), cols = APP_COLS.slice(0, APP_COLS.length - 1);
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols.length).getValues().map(function (r) { return rowToObj_(cols, r); })
    .filter(function (a) { a.id = String(a.id).trim(); return a.id; });
}

/** แท็บที่อ้างเลขคำขอ (ไม่รวมแท็บใบสมัคร) → [{sh, col}] · ตรวจหัวคอลัมน์ก่อนเสมอ */
function cleanTabs_() {
  var ss = ss_();
  return [[SHEET_FILES, FILE_COLS], [SHEET_REVIEWS, REVIEW_COLS], [SHEET_REVIEW_LOG, REVIEW_LOG_COLS],
    [SHEET_DOC_REQ, DOC_REQ_COLS], [SHEET_CASES, CASE_COLS]].map(function (t) {
    var sh = ss.getSheetByName(t[0]);
    if (!sh) return null;
    checkCols_(sh, t[1]);
    return { sh: sh, col: colIndex_(t[1], 'appId') + 1 };
  }).filter(Boolean);
}
function cleanIdCells_(c) {
  var last = c.sh.getLastRow();
  return last < 2 ? [] : c.sh.getRange(2, c.col, last - 1, 1).getValues().map(function (r) { return String(cellValue_(r[0])).trim(); });
}

/** ลบแถวที่ match(เลขคำขอ) จากล่างขึ้นบน ทีละช่วงติดกัน → จำนวนแถว */
function cleanRows_(c, match) {
  var ids = cleanIdCells_(c), n = 0, end = 0;
  var hits = ids.filter(match).length;
  // Google Sheets ไม่ยอมให้ลบจนเหลือแต่แถวที่ตรึงไว้
  if (hits && c.sh.getMaxRows() - 1 <= hits) c.sh.insertRowsAfter(c.sh.getMaxRows(), 1);
  for (var i = ids.length - 1; i >= -1; i--) {
    var hit = i >= 0 && match(ids[i]);
    if (hit && !end) end = i + 2;
    if (!hit && end) {
      c.sh.deleteRows(i + 3, end - i - 2);
      n += end - i - 2;
      end = 0;
    }
  }
  return n;
}

/**
 * ย้ายไฟล์ไปถังขยะทีละใบ แล้วลบแถวของใบที่ย้ายสำเร็จ · หยุดกลางทางให้กดเมนูซ้ำเพื่อทำต่อ
 * ลบแถวใบสมัครก่อนแท็บของเจ้าหน้าที่: ระบบเจ้าหน้าที่จะได้ไม่สร้างแถวมอบหมายของใบทดสอบกลับมา
 * ลบเฉพาะเลขใน ids และแถวของเลขที่ไม่มีใบสมัครแล้ว
 */
function cleanRun_(ids) {
  var t0 = Date.now(), want = {}, files = {}, done = {}, res = { apps: 0, rows: 0, sessions: 0, late: [], failed: [], reset: false };
  ids.forEach(function (id) { want[id] = true; });
  var fs = sheet_(SHEET_FILES), last = fs.getLastRow();
  if (last > 1) {
    fs.getRange(2, 1, last - 1, FILE_COLS.length).getValues().forEach(function (r) {
      var f = rowToObj_(FILE_COLS, r);
      if (want[f.appId] && f.state !== 'ลบแล้ว') (files[f.appId] = files[f.appId] || []).push(f);
    });
  }
  var apps = cleanApps_().filter(function (a) { return want[a.id]; });
  apps.forEach(function (a) {
    if (Date.now() - t0 > CLEAN_BUDGET_MS) { res.late.push(a.id); return; }
    try {
      withLock_(function () {
        var est = trashAppFiles_(a, QA_AWARDS[a.award] || { code: '' }, files[a.id] || []);
        try { trashUnusedEstablishment_(est); } catch (e) { console.warn('clean establishment ' + a.id + ': ' + e); } // โฟลเดอร์เปล่าค้างได้
      });
      done[a.id] = true;
    } catch (e) {
      console.error('clean ' + a.id + ': ' + (e && e.message || e));
      res.failed.push(a.id);
    }
  });
  withLock_(function () {
    var known = {}, stay = {}, gone = {};
    cleanApps_().forEach(function (a) {
      known[a.id] = true;
      (done[a.id] ? gone : stay)[cleanKey_(a.email)] = true;
    });
    wrote_ = true;
    var tabs = cleanTabs_(); // หัวคอลัมน์แท็บใดผิด = หยุดก่อนลบแถวแรก
    res.apps = cleanRows_({ sh: sheet_(SHEET_APPS), col: 1 }, function (id) { return done[id] === true; });
    tabs.forEach(function (c) {
      res.rows += cleanRows_(c, function (id) { return !!id && (done[id] === true || !known[id]); });
    });
    // อีเมลที่ไม่เหลือใบสมัครแล้ว: ออกจากระบบทุกเครื่อง
    var ses = ss_().getSheetByName(SHEET_SESSIONS);
    if (ses) res.sessions = removeSessionRows_(ses, function (s) { return gone[cleanKey_(s.email)] && !stay[cleanKey_(s.email)]; }).length;
    if (!res.late.length && !res.failed.length) {
      var props = PropertiesService.getScriptProperties();
      QA_AWARD_ORDER.forEach(function (k) { props.deleteProperty('SEQ_' + QA_AWARDS[k].code); }); // เลขที่ยังมีใบอยู่ nextAppId_ ข้ามให้
      ['STORAGE_WARNED', 'STORAGE_WARN_TRY'].forEach(function (k) { props.deleteProperty(k); });
      res.reset = true;
    }
  });
  console.log('clean test data: ' + JSON.stringify(res));
  return res;
}
/** คีย์นำหน้าด้วย ~ กันชื่อที่ JavaScript จองไว้ */
function cleanKey_(email) { return '~' + String(email || '').trim().toLowerCase(); }

function cleanReport_(r) {
  var out = ['ลบแล้ว ' + r.apps + ' ใบ และแถวในแท็บอื่น ' + r.rows + ' แถว · ออกจากระบบ ' + r.sessions + ' เครื่อง'];
  if (r.late.length) out.push('ยังไม่ทันลบ ' + r.late.length + ' ใบ กดเมนูนี้อีกครั้งเพื่อทำต่อ');
  if (r.failed.length) out.push('ย้ายไฟล์ไม่สำเร็จ จึงยังไม่ลบ: ' + r.failed.join(', ') + ' กดเมนูนี้อีกครั้ง');
  out.push(r.reset ? 'เริ่มนับเลขคำขอใหม่แล้ว (ข้ามเลขของใบที่เก็บไว้)\n\nขั้นต่อไป: เมนู QA Award > ทดสอบระบบ' : 'ยังไม่เริ่มนับเลขคำขอใหม่ จนกว่าจะลบครบ');
  return out.join('\n');
}
