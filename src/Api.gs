/**
 * ฟังก์ชันที่หน้าเว็บเรียกผ่าน google.script.run
 * ทุกฟังก์ชันรับอีเมลผู้สมัคร และตรวจว่าใบสมัครเป็นของอีเมลนั้นก่อนอ่าน/เขียน
 * (ไม่มี OTP ตามที่ตกลง — ใครรู้อีเมลก็เข้าถึงคำขอของอีเมลนั้นได้)
 */

var MAX_FILE_BYTES = 10 * 1024 * 1024;
var ALLOWED_MIME = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
var REQUIRED_APPLICANT = ['productType', 'name', 'chairman', 'address', 'province', 'siteLicense',
  'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'];

function normEmail_(email) {
  var e = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  return e;
}

function ownApp_(email, id) {
  var e = normEmail_(email);
  var hit = findApp_(id);
  if (!hit || String(hit.obj.email).trim().toLowerCase() !== e) throw new Error('ไม่พบคำขอนี้ในอีเมลของคุณ');
  return hit;
}

/** อ่าน-แก้-เขียนแถวเดียวกันพร้อมกันไม่ได้ (บันทึกอัตโนมัติ + อัปโหลดไฟล์) จึงล็อกไว้ */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('ระบบกำลังทำงานหนัก กรุณาลองใหม่อีกครั้ง');
  try { return fn(); } finally { lock.releaseLock(); }
}

function nowIso_() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss");
}

function award_(id) {
  var a = QA_AWARDS[id];
  if (!a) throw new Error('ไม่พบประเภทรางวัล');
  return a;
}

function appSummary_(o) {
  return {
    id: o.id, award: o.award, status: o.status, name: o.name, productName: o.productName,
    updatedAt: o.updatedAt, submittedAt: o.submittedAt, scoreLo: o.scoreLo, scoreHi: o.scoreHi
  };
}

/* ---------------- เข้าสู่ระบบ / รายการคำขอ ---------------- */

function apiLogin(email) {
  var e = normEmail_(email);
  var apps = appsByEmail_(e).map(appSummary_);
  apps.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  return { email: e, apps: apps, window: applyWindow_() };
}

function apiCreateApp(email, awardId) {
  var e = normEmail_(email);
  var award = award_(awardId);
  var w = applyWindow_();
  if (!w.open) throw new Error(w.reason);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var key = 'SEQ_' + award.code;
    var n = Number(props.getProperty(key) || '0') + 1;
    props.setProperty(key, String(n));
    var yy = String(getSetting_('awardYear', '2570')).slice(-2);
    var id = 'QA' + yy + '-' + award.code + '-' + ('000' + n).slice(-4);
    var now = nowIso_();
    var data = { applicant: { email: e }, answers: {}, consent: false };
    appendApp_({
      id: id, award: award.id, status: STATUS_DRAFT, email: e, createdAt: now, updatedAt: now,
      gates: '0/0', scoreLo: 0, scoreHi: 0, fileCount: 0, json: JSON.stringify(data)
    });
    return { id: id };
  } finally {
    lock.releaseLock();
  }
}

function apiGetApp(email, id) {
  var hit = ownApp_(email, id);
  var o = hit.obj;
  var data = {};
  try { data = JSON.parse(o.json || '{}'); } catch (err) { data = {}; }
  return {
    id: o.id, award: o.award, status: o.status, createdAt: o.createdAt, updatedAt: o.updatedAt,
    submittedAt: o.submittedAt, data: data, files: filesMap_(o.id)
  };
}

/* ---------------- บันทึก / ส่ง ---------------- */

function cleanData_(award, data) {
  var d = data || {};
  var ap = d.applicant || {};
  var cleanAp = {};
  ['productType', 'herbForm', 'name', 'nameEn', 'chairman', 'address', 'province', 'siteLicense',
    'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'].forEach(function (k) {
    if (ap[k] !== undefined) cleanAp[k] = String(ap[k]).slice(0, 500);
  });
  var items = {};
  award.sections.forEach(function (s) { s.items.forEach(function (it) { items[it.id] = it; }); });
  var answers = {};
  Object.keys(d.answers || {}).forEach(function (k) {
    if (items[k]) answers[k] = cleanAnswer_(items[k], d.answers[k]);
  });
  return { applicant: cleanAp, answers: answers, consent: !!d.consent };
}

var MAX_JSON_CHARS = 45000; // 1 เซลล์ใน Google Sheets เก็บได้ไม่เกิน 50,000 ตัวอักษร

/** เก็บเฉพาะคำตอบที่เกณฑ์รู้จัก และตัดข้อความยาวเกิน */
function cleanAnswer_(item, a) {
  a = a || {};
  var out = {};
  var optIds = (item.options || item.levels || []).map(function (o) { return o.id; });
  if (a.choice != null && optIds.indexOf(String(a.choice)) >= 0) out.choice = String(a.choice);
  if (Object.prototype.toString.call(a.checks) === '[object Array]') {
    out.checks = a.checks.map(String).filter(function (c, i, arr) { return optIds.indexOf(c) >= 0 && arr.indexOf(c) === i; });
  }
  var keys = (item.fields || []).concat((item.calc && item.calc.inputs) || []).map(function (f) { return f.key; });
  if (item.type === 'level') keys.push('pct');
  keys.forEach(function (k) {
    if (a[k] != null && a[k] !== '') out[k] = String(a[k]).slice(0, 300);
  });
  return out;
}

function applySummary_(obj, award, data, files) {
  var withFiles = { applicant: data.applicant, answers: data.answers, files: files };
  var sum = qaSummary(award, withFiles, refDateMs_(), QA_LEVEL_PCT);
  var ap = data.applicant;
  obj.productType = (QA_PRODUCT_TYPES.filter(function (t) { return t.id === ap.productType; })[0] || {}).label || '';
  ['name', 'nameEn', 'chairman', 'address', 'province', 'siteLicense', 'establishedDate', 'productName',
    'productRegNo', 'coordinator', 'phone'].forEach(function (k) { obj[k] = ap[k] || ''; });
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

function apiSaveApp(email, id, data) {
  return withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('คำขอนี้ส่งแล้ว แก้ไขไม่ได้');
    var award = award_(hit.obj.award);
    var clean = cleanData_(award, data);
    var obj = hit.obj;
    obj.updatedAt = nowIso_();
    applySummary_(obj, award, clean, filesMap_(id));
    writeApp_(hit.row, obj);
    return { updatedAt: obj.updatedAt };
  });
}

function apiSubmit(email, id, data) {
  return withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('คำขอนี้ส่งแล้ว');
    var w = applyWindow_();
    if (!w.open) throw new Error(w.reason);
    var award = award_(hit.obj.award);
    var clean = cleanData_(award, data);
    var files = filesMap_(id);

    var missing = REQUIRED_APPLICANT.filter(function (k) { return !String(clean.applicant[k] || '').trim(); });
    if (clean.applicant.productType === 'herb' && !clean.applicant.herbForm) missing.push('herbForm');
    if (missing.length) throw new Error('กรอกข้อมูลผู้สมัครยังไม่ครบ (' + missing.length + ' ช่อง)');
    if (!clean.consent) throw new Error('กรุณาทำเครื่องหมายรับรองข้อมูลก่อนส่ง');

    var obj = hit.obj;
    var sum = applySummary_(obj, award, clean, files);
    if (sum.gates.ok < sum.gates.total) throw new Error('คุณสมบัติเบื้องต้นยังไม่ครบ: ข้อ ' + sum.gates.issues.map(function (g) { return g.id; }).join(', '));
    if (sum.disqualify.length) throw new Error('มีข้อที่เข้าข่ายตัดสิทธิ์: ข้อ ' + sum.disqualify.join(', '));
    if (sum.missingRequiredFiles.length) throw new Error('ยังไม่ได้แนบไฟล์ที่จำเป็น: ' + sum.missingRequiredFiles.join(', '));

    obj.status = STATUS_SUBMITTED;
    obj.updatedAt = obj.submittedAt = nowIso_();
    writeApp_(hit.row, obj);
    notifySubmitted_(obj, award, sum);
    return { submittedAt: obj.submittedAt, scoreLo: sum.lo, scoreHi: sum.hi };
  });
}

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
    'คะแนนข้างต้นเป็นการประเมินตนเองเบื้องต้น คณะทำงานจะตรวจสอบหลักฐานและพิจารณาคะแนนจริงอีกครั้ง',
    '',
    title + ' — ' + getSetting_('orgName', '')
  ].join('\n');
  try {
    MailApp.sendEmail(obj.email, '[' + title + '] ยืนยันการส่งใบสมัคร ' + obj.id, body);
  } catch (err) {
    console.warn('send applicant mail failed: ' + err);
  }
  var admins = String(getSetting_('adminEmails', '')).split(',').map(function (s) { return s.trim(); }).filter(String);
  if (admins.length) {
    try {
      MailApp.sendEmail(admins.join(','), '[' + title + '] ใบสมัครใหม่ ' + obj.id + ' — ' + obj.name,
        body + '\n\nอีเมลผู้สมัคร: ' + obj.email + '\nโฟลเดอร์ไฟล์: ' + (obj.folder || '-'));
    } catch (err2) {
      console.warn('send admin mail failed: ' + err2);
    }
  }
}

/* ---------------- ไฟล์แนบ ---------------- */

function slotInfo_(award, slotKey) {
  for (var s = 0; s < award.sections.length; s++) {
    var items = award.sections[s].items;
    for (var i = 0; i < items.length; i++) {
      var fl = items[i].files || [];
      for (var f = 0; f < fl.length; f++) if (fl[f].key === slotKey) return { item: items[i].id, label: fl[f].label };
    }
  }
  return null;
}

function appFolder_(obj) {
  var m = /folders\/([\w-]+)/.exec(String(obj.folder || ''));
  if (m) {
    try { return DriveApp.getFolderById(m[1]); } catch (err) { /* สร้างใหม่ด้านล่าง */ }
  }
  var rootId = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
  if (!rootId) throw new Error('ระบบยังไม่ได้ตั้งค่าโฟลเดอร์เก็บไฟล์ กรุณาติดต่อผู้ดูแล');
  var folder = DriveApp.getFolderById(rootId).createFolder(obj.id + ' ' + String(obj.name || '').slice(0, 60));
  obj.folder = folder.getUrl();
  return folder;
}

function safeName_(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, '_').slice(0, 120);
}

function apiUpload(email, id, slotKey, fileName, mimeType, base64) {
  return withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('คำขอนี้ส่งแล้ว แนบไฟล์เพิ่มไม่ได้');
    var award = award_(hit.obj.award);
    var slot = slotInfo_(award, slotKey);
    if (!slot) throw new Error('ไม่พบช่องแนบไฟล์');
    if (!ALLOWED_MIME[mimeType]) throw new Error('รับเฉพาะไฟล์ PDF, JPG หรือ PNG');
    var bytes = Utilities.base64Decode(String(base64 || ''));
    if (!bytes.length) throw new Error('ไฟล์ว่างเปล่า');
    if (bytes.length > MAX_FILE_BYTES) throw new Error('ไฟล์ใหญ่เกิน 10 MB');

    var obj = hit.obj;
    var folder = appFolder_(obj);
    var name = slotKey + '_' + safeName_(fileName);
    var file = folder.createFile(Utilities.newBlob(bytes, mimeType, name));
    var rec = {
      appId: id, item: slot.item, slot: slotKey, slotLabel: slot.label, name: safeName_(fileName),
      sizeKb: Math.round(bytes.length / 1024), url: file.getUrl(), fileId: file.getId(),
      uploadedAt: nowIso_(), state: 'ใช้งาน'
    };
    sheet_(SHEET_FILES).appendRow(objToRow_(FILE_COLS, rec));

    obj.fileCount = Number(obj.fileCount || 0) + 1;
    obj.updatedAt = rec.uploadedAt;
    writeApp_(hit.row, obj);
    return { slot: slotKey, file: { id: rec.fileId, name: rec.name, sizeKb: rec.sizeKb, url: rec.url } };
  });
}

function apiDeleteFile(email, id, fileId) {
  return withLock_(function () {
    var hit = ownApp_(email, id);
    if (hit.obj.status === STATUS_SUBMITTED) throw new Error('คำขอนี้ส่งแล้ว ลบไฟล์ไม่ได้');
    var rec = filesOf_(id).filter(function (f) { return f.fileId === fileId; })[0];
    if (!rec) throw new Error('ไม่พบไฟล์');
    try { DriveApp.getFileById(fileId).setTrashed(true); } catch (err) { console.warn(err); }
    sheet_(SHEET_FILES).getRange(rec.row, colIndex_(FILE_COLS, 'state') + 1).setValue('ลบแล้ว');
    var obj = hit.obj;
    obj.fileCount = Math.max(0, Number(obj.fileCount || 0) - 1);
    obj.updatedAt = nowIso_();
    writeApp_(hit.row, obj);
    return { ok: true };
  });
}
