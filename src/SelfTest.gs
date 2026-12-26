/**
 * ทดสอบระบบจริงหลัง deploy — เมนู QA Award > ทดสอบระบบ (ไม่กระทบข้อมูลผู้สมัคร)
 * สร้างคำขอทดสอบด้วยอีเมลสมมุติ ลองบันทึก/แนบไฟล์/ลบไฟล์/สิทธิ์การเข้าถึง แล้วลบข้อมูลทดสอบทิ้งทั้งหมด
 * ไม่ส่งอีเมลจริง และคืนเลขลำดับคำขอให้เหมือนเดิม
 */

function runSelfTest() {
  var ui = requireMenu_(); // ก่อนทำอะไรทั้งนั้น — selfTest_ เขียน/ลบข้อมูลใน Sheet และ Drive จริง (KBS-33)
  var lines = selfTest_();
  var ok = lines.every(function (l) { return l.indexOf('✗') !== 0; });
  ui.alert((ok ? 'ผ่านทุกข้อ ✓' : 'พบปัญหา ✗') + '\n\n' + lines.join('\n'));
  return lines;
}

function selfTest_() {
  siteSelfTest_ = true; // อีเมลสมมุติของตัวทดสอบต้องเข้าได้แม้เปิดเฉพาะเจ้าหน้าที่ (KBS-113)
  try { return selfTestRun_(); } finally { siteSelfTest_ = false; }
}

function selfTestRun_() {
  var out = [];
  function check(label, fn) {
    try {
      var note = fn();
      out.push('✓ ' + label + (note ? ' — ' + note : ''));
      return true;
    } catch (e) {
      out.push('✗ ' + label + ' — ' + (e && e.message || e) + (e && e.adminAlert ? ' · วิธีแก้: ' + ADMIN_FIX[e.adminAlert] : ''));
      return false;
    }
  }
  function expectError(fn, re) {
    try { fn(); } catch (e) { if (re.test(e.message)) return; throw new Error('ข้อความผิดพลาดไม่ตรง: ' + e.message); }
    throw new Error('ควรถูกปฏิเสธแต่ผ่าน');
  }

  var props = PropertiesService.getScriptProperties();
  var email = 'selftest-' + Date.now() + '@example.invalid';
  var created = [];
  var seqBefore = {};

  var tabsOk = check('แท็บใน Sheet ครบ', function () {
    [SHEET_APPS, SHEET_FILES, SHEET_SETTINGS, SHEET_CONTENT].forEach(sheet_);
  });
  var rootOk = check('โฟลเดอร์เก็บไฟล์', function () {
    var root = DriveApp.getFolderById(props.getProperty('ROOT_FOLDER_ID'));
    if (root.isTrashed()) throw adminError_('trash', '"' + root.getName() + '" อยู่ในถังขยะ');
    return root.getName();
  });
  // KBS-183: อ่านจากแท็บโดยตรง (ไม่ใช้ชุดที่จำไว้ 5 นาที) ให้ผู้ดูแลเห็นทันทีว่ารายชื่อที่วางไว้ใช้ได้กี่รายการ · ไม่มีแท็บหรือหัวคอลัมน์ผิด = ระบบไม่บล็อกใคร จึงบอกเป็นหมายเหตุ ไม่ใช่ข้อผิดพลาด
  check('รายชื่อผลิตภัณฑ์ที่เคยได้รับรางวัล', function () {
    var p = pastAwardsRead_();
    if (p.problem) return p.problem + ' — ยังไม่มีการห้ามสมัครซ้ำ (รันเมนู "ตั้งค่าระบบ (ครั้งแรก)" เพื่อสร้างแท็บ แล้ววางรายชื่อ)';
    if (!p.rows) return 'แท็บว่าง — ยังไม่มีการห้ามสมัครซ้ำ';
    return 'ใช้ได้ ' + p.rows + ' แถว · เศรษฐกิจฐานราก (P) ' + Object.keys(p.P).length + ' เลข · ส่งออก (E) ' + Object.keys(p.E).length + ' เลข';
  });
  check('ค่าตั้งค่า', function () {
    var s = getSettings_(), notes = [];
    ['openDate', 'closeDate'].forEach(function (k) {
      var d = parseSettingDate_(s[k]);
      if (d === null) throw new Error(k + ' อ่านวันที่ไม่ได้: "' + s[k] + '" (ใช้ 2027-03-31 หรือ 31/03/2570)');
      if (d) notes.push(k + ' = ' + Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd'));
    });
    String(s.adminEmails || '').split(',').map(function (x) { return x.trim(); }).filter(String).forEach(function (a) { normEmail_(a); });
    testEmails_().forEach(function (a) { try { normEmail_(a); } catch (e) { throw new Error('testEmails มีอีเมลผิดรูปแบบ: "' + a + '"'); } });
    if (!s.adminEmails) notes.push('ยังไม่ได้ใส่ adminEmails');
    var used = storageUsedKb_('selftest@invalid'), cap = capKb_('maxTotalGb', 500);
    notes.push('ไฟล์แนบใช้พื้นที่ ' + (used.total / 1024 / 1024).toFixed(2) + ' / ' + (cap / 1024 / 1024) + ' GB'); // KBS-36
    var w = applyWindow_();
    if (w.settingsError) throw new Error(w.reason);
    notes.push(w.open ? 'เปิดรับสมัครอยู่' : 'ปิดรับสมัคร: ' + w.reason);
    if (siteStaffOnly_()) notes.push('เปิดเฉพาะเจ้าหน้าที่ (staffOnly = ' + s.staffOnly + ' · อีเมลทดสอบเพิ่ม ' + testEmails_().length + ' อีเมล) — วันเปิดรับเปลี่ยนเป็น FALSE');
    return notes.join(', ');
  });
  check('ลิงก์เว็บแอป', applicantUrl_);
  check('โควตาอีเมลวันนี้', function () {
    var q = MailApp.getRemainingDailyQuota();
    if (q < 10) throw new Error('เหลือเพียง ' + q + ' ฉบับ');
    return 'เหลือ ' + q + ' ฉบับ';
  });

  if (!tabsOk || !rootOk) {
    out.push('– ข้ามการทดสอบสร้างคำขอ จนกว่าจะแก้ข้อที่ขึ้น ✗ เรื่องแท็บหรือโฟลเดอร์');
    return out;
  }
  var w = applyWindow_();
  if (!w.open) {
    out.push('– ข้ามการทดสอบสร้างคำขอ เพราะปิดรับสมัครอยู่ (ตั้ง isOpen = TRUE ชั่วคราวเพื่อทดสอบ)');
    return out;
  }

  QA_AWARD_ORDER.forEach(function (k) { seqBefore[k] = props.getProperty('SEQ_' + QA_AWARDS[k].code); });
  var tok = '', otherTok = '';
  try {
    check('เข้าระบบด้วยรหัสทางอีเมล (session)', function () {
      expectError(function () { apiLogin('0'.repeat(64)); }, /หมดเวลาเข้าระบบ/);
      expectError(function () { apiGetApp('', 'QA70-A-0001'); }, /หมดเวลาเข้าระบบ/);
      expectError(function () { apiVerifyCode(email, '000000', true); }, /หมดอายุหรือยังไม่ได้ขอรหัส/);
      // ไม่ส่งอีเมลจริง: สร้าง session ตรง ๆ แทนการรับรหัส
      tok = withLock_(function () { return createSession_(email, false).token; });
      otherTok = withLock_(function () { return createSession_('other-' + email, false).token; });
      if (apiLogin(tok).email !== email) throw new Error('session ได้อีเมลไม่ตรง');
    });
    check('สร้างคำขอทั้ง ' + QA_AWARD_ORDER.length + ' ประเภท', function () {
      expectError(function () { apiCreateApp(tok, QA_AWARD_ORDER[0]); }, /ยอมรับข้อกำหนด/); // KBS-127
      QA_AWARD_ORDER.forEach(function (k) { created.push(apiCreateApp(tok, k, TERMS_VERSION).id); });
      return created.join(', ');
    });
    var id = created[0];
    check('บันทึกร่างและอ่านกลับ', function () {
      var base = apiGetApp(tok, id).updatedAt;
      expectError(function () { apiSaveApp(tok, id, { applicant: {}, answers: {} }); }, /หน้าจออื่น/); // ไม่ส่งเวอร์ชัน = ถือว่าเก่า (KBS-37)
      apiSaveApp(tok, id, { applicant: { productType: 'food', name: '=ทดสอบระบบ', province: 'นนทบุรี' }, answers: { '2.1': { pct: '96' } } }, base);
      var got = apiGetApp(tok, id);
      if (got.data.applicant.name !== '=ทดสอบระบบ') throw new Error('ข้อมูลไม่ตรง');
      if (findApp_(id).obj.scoreLo !== 11) throw new Error('คะแนนไม่ตรง: ' + findApp_(id).obj.scoreLo);
    });
    check('อีเมลอื่นเข้าถึงคำขอไม่ได้', function () {
      expectError(function () { apiGetApp(otherTok, id); }, /ไม่พบใบสมัคร/);
    });
    var fileId;
    check('แนบไฟล์ลง Drive', function () {
      var b64 = Utilities.base64Encode(Utilities.newBlob('%PDF-1.4 selftest', 'application/pdf').getBytes());
      fileId = apiUpload(tok, id, '1.1a', 'selftest.pdf', 'application/pdf', b64).file.id;
      DriveApp.getFileById(fileId);
    });
    check('จัดโฟลเดอร์ตามเขตสุขภาพ → จังหวัด → สถานประกอบการ → คำขอ → หมวด', function () {
      var names = [], f = parentOf_(DriveApp.getFileById(fileId));
      for (var i = 0; f && i < 5; i++, f = parentOf_(f)) names.unshift(f.getName());
      var want = ['เขตสุขภาพที่ 04', 'นนทบุรี', '=ทดสอบระบบ', id + ' ' + QA_AWARDS[QA_AWARD_ORDER[0]].short, sectionFolderName_(QA_AWARDS[QA_AWARD_ORDER[0]], 0)];
      if (names.join(' / ') !== want.join(' / ')) throw new Error(names.join(' / '));
      return names.join(' / ');
    });
    check('ปฏิเสธไฟล์ผิดชนิด', function () {
      expectError(function () { apiUpload(tok, id, '1.1a', 'x.exe', 'application/octet-stream', 'QQ=='); }, /PDF, JPG/);
    });
    check('ตรวจเนื้อไฟล์จริง (JPG/PNG รับ, Word ที่เปลี่ยนชื่อเป็น .pdf ปฏิเสธ)', function () {
      // ไบต์แบบมีเครื่องหมาย (-128..127) เหมือนที่ Apps Script ใช้จริง
      var jpg = Utilities.base64Encode([-1, -40, -1, -32, 0, 16, 74, 70, 73, 70]);
      var png = Utilities.base64Encode([-119, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
      var docx = Utilities.base64Encode([80, 75, 3, 4, 20, 0, 6, 0]);
      var ids = [
        apiUpload(tok, id, '1.1a', 'selftest.jpg', 'image/jpeg', jpg).file.id,
        apiUpload(tok, id, '1.1a', 'selftest.png', 'image/jpeg', png).file.id // PNG ที่ตั้งชื่อผิด → เก็บเป็น PNG
      ];
      if (DriveApp.getFileById(ids[1]).getMimeType() !== 'image/png') throw new Error('PNG ไม่ถูกเก็บเป็น image/png');
      expectError(function () { apiUpload(tok, id, '1.1a', 'form.pdf', 'application/pdf', docx); }, /ไม่ใช่ไฟล์ PDF/);
      ids.forEach(function (f) { apiDeleteFile(tok, id, f); });
    });
    check('แนบ Word ได้เฉพาะแบบฟอร์มประวัติ · แนบ AI ได้ · ไม่รับ Excel', function () {
      var ooxml = Utilities.base64Encode(Utilities.newBlob('PK\u0003\u0004selftest[Content_Types].xml').getBytes());
      var ai = Utilities.base64Encode(Utilities.newBlob('%PDF-1.6 selftest', 'application/pdf').getBytes());
      var docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      var a = apiUpload(tok, id, '4.1a', 'selftest.docx', docxMime, ooxml).file.id;
      var b = apiUpload(tok, id, '1.1a', 'selftest.ai', AI_MIME, ai).file.id;
      expectError(function () { apiUpload(tok, id, '1.1a', 'selftest.docx', docxMime, ooxml); }, /แบบฟอร์มประวัติ/);
      expectError(function () { apiUpload(tok, id, '1.1a', 'selftest.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ooxml); }, /รับเฉพาะไฟล์/);
      if (DriveApp.getFileById(a).getMimeType() !== docxMime) throw new Error('.docx ไม่ถูกเก็บเป็นชนิด Word');
      var got = apiGetFile(tok, id, b);
      if (!got.preview || got.name !== 'selftest.ai') throw new Error('เปิดไฟล์ AI ไม่ได้: ' + got.name + ' ' + got.mime);
      [a, b].forEach(function (f) { apiDeleteFile(tok, id, f); });
    });
    check('ลบไฟล์', function () {
      apiDeleteFile(tok, id, fileId);
      if (!DriveApp.getFileById(fileId).isTrashed()) throw new Error('ไฟล์ยังไม่ถูกย้ายไปถังขยะ');
    });
    check('ส่งใบสมัครที่ไม่ครบถูกปฏิเสธ', function () {
      expectError(function () { apiSubmit(tok, id, { applicant: {}, answers: {}, consent: true }, apiGetApp(tok, id).updatedAt); }, /ยังไม่ครบ/);
    });
    check('ลบแบบร่างพร้อมโฟลเดอร์ไฟล์แนบ', function () { // KBS-131
      var del = created.filter(function (x) { return findApp_(x).obj.award === 'product'; })[0];
      var pdf = Utilities.base64Encode(Utilities.newBlob('%PDF-1.4 selftest', 'application/pdf').getBytes());
      apiSaveApp(tok, del, { applicant: { productType: 'food', name: '=ทดสอบระบบ', province: 'นนทบุรี' }, answers: {} }, apiGetApp(tok, del).updatedAt);
      var fs = ['1.1a', '3.5a'].map(function (slot) { return apiUpload(tok, del, slot, 'selftest.pdf', 'application/pdf', pdf).file.id; });
      var folderId = folderIdOf_(findApp_(del).obj);
      expectError(function () { apiDeleteApp(otherTok, del); }, /ไม่พบใบสมัคร/);
      apiDeleteApp(tok, del);
      if (!inTrash_(function () { return DriveApp.getFolderById(folderId); })) throw new Error('โฟลเดอร์ยังไม่ถูกย้ายไปถังขยะ');
      if (!inTrash_(function () { return DriveApp.getFileById(fs[1]); })) throw new Error('ไฟล์ประวัติยังไม่ถูกย้ายไปถังขยะ');
      if (filesOf_(del).length || findApp_(del).obj.name || findApp_(del).obj.json) throw new Error('ข้อมูลในแท็บยังไม่ถูกล้าง');
      expectError(function () { apiGetApp(tok, del); }, /ถูกลบแล้ว/);
      if (apiLogin(tok).apps.some(function (a) { return a.id === del; })) throw new Error('ยังอยู่ในรายการใบสมัคร');
    });
    check('ไม่รับไฟล์เมื่อโฟลเดอร์ถูกลบไปอยู่ในถังขยะ', function () { // ทำท้ายสุด: ลบโฟลเดอร์สถานประกอบการของคำขอทดสอบ
      var appId = folderIdOf_(findApp_(id).obj), est = parentOf_(DriveApp.getFolderById(appId));
      if (!est || est.getName() !== '=ทดสอบระบบ') throw new Error('ไม่พบโฟลเดอร์ของคำขอทดสอบ');
      est.setTrashed(true);
      // Drive ใช้เวลาปรับสถานะของข้างใน: ถ้าโฟลเดอร์คำขอยังไม่ขึ้นสถานะ ข้อนี้ทดสอบไม่ได้ — บอกตามนั้น ไม่รายงานว่าระบบรับไฟล์ผิด (KBS-186)
      if (!inTrash_(function () { return DriveApp.getFolderById(appId); })) {
        throw new Error('ทดสอบข้อนี้ไม่ได้ในรอบนี้: Drive ยังไม่ปรับสถานะโฟลเดอร์คำขอเป็นถังขยะภายใน 5 วินาที ให้รันเมนูทดสอบระบบอีกครั้ง');
      }
      var b64 = Utilities.base64Encode(Utilities.newBlob('%PDF-1.4 selftest', 'application/pdf').getBytes());
      expectError(function () { apiUpload_(tok, id, '1.1a', 'selftest.pdf', 'application/pdf', b64); }, /โฟลเดอร์เก็บไฟล์ของระบบถูกลบ/); // apiUpload_ = ไม่ส่งอีเมลหาผู้ดูแล
    });
  } finally {
    check('ลบข้อมูลทดสอบ', function () { return cleanupSelfTest_(email, seqBefore); });
  }
  return out;
}

/**
 * อยู่ในถังขยะแล้วไหม · รอได้ราว 5 วินาที
 * open ต้องเปิดไฟล์/โฟลเดอร์ใหม่ทุกครั้ง: ตัวที่เปิดไว้ก่อนลบยังตอบสถานะเดิม (KBS-132)
 */
function inTrash_(open) {
  for (var n = 0; n < 10; n++) {
    if (open().isTrashed()) return true;
    Utilities.sleep(500);
  }
  return false;
}

/** ลบแถว/ไฟล์ของอีเมลทดสอบ และคืนเลขลำดับคำขอ */
function cleanupSelfTest_(email, seqBefore) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var props = PropertiesService.getScriptProperties();
    var apps = sheet_(SHEET_APPS), files = sheet_(SHEET_FILES);
    var ids = {}, removed = 0;
    var vals = apps.getLastRow() > 1 ? apps.getRange(2, 1, apps.getLastRow() - 1, APP_COLS.length).getValues() : [];
    var ei = colIndex_(APP_COLS, 'email'), fi = colIndex_(APP_COLS, 'folder');
    for (var r = vals.length - 1; r >= 0; r--) {
      if (String(vals[r][ei]).toLowerCase() !== email) continue;
      ids[vals[r][0]] = true;
      var m = /folders\/([\w-]+)/.exec(String(vals[r][fi]));
      if (m) {
        var appFolder = DriveApp.getFolderById(m[1]);
        var est = parentOf_(appFolder);
        appFolder.setTrashed(true);
        // โฟลเดอร์สถานประกอบการทดสอบ ("=ทดสอบระบบ") ทิ้งด้วยถ้าว่าง · โฟลเดอร์เขต/จังหวัดใช้ร่วมกับผู้สมัครจริง จึงเก็บไว้
        if (est && est.getId() !== props.getProperty('ROOT_FOLDER_ID')) trashIfEmpty_(est);
      }
      deleteRows_(apps, r + 2, 1);
      removed++;
    }
    var fv = files.getLastRow() > 1 ? files.getRange(2, 1, files.getLastRow() - 1, 1).getValues() : [];
    for (var f = fv.length - 1; f >= 0; f--) if (ids[fv[f][0]]) deleteRows_(files, f + 2, 1);
    var ses = ss_().getSheetByName(SHEET_SESSIONS);
    if (ses) removeSessionRows_(ses, function (s) { return s.email === email || s.email === 'other-' + email; });
    // คืนเลขลำดับ ถ้าระหว่างทดสอบไม่มีผู้สมัครจริงสร้างคำขอแทรก
    QA_AWARD_ORDER.forEach(function (k) {
      var key = 'SEQ_' + QA_AWARDS[k].code;
      var before = Number(seqBefore[k] || 0), now = Number(props.getProperty(key) || 0);
      if (now === before + 1) props.setProperty(key, String(before));
    });
    return 'ลบ ' + removed + ' คำขอ';
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}
