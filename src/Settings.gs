/**
 * ตั้งค่าระบบ + เนื้อหาหน้า Landing (แก้ได้จากแท็บ "ตั้งค่า" และ "เนื้อหาเว็บ" ใน Sheet)
 * ค่าในไฟล์นี้เป็นค่าเริ่มต้นที่ setup() เขียนลง Sheet ครั้งแรกเท่านั้น
 * ค่าตั้งค่าเริ่มต้น (DEFAULT_SETTINGS) และฟังก์ชันอ่านค่าตั้งค่า/ช่วงรับสมัคร อยู่ใน Config.gs (ใช้ร่วมกับระบบเจ้าหน้าที่)
 */

var CONTENT_HEADERS = ['ประเภท', 'หัวข้อ', 'รายละเอียด', 'ลิงก์/รูปภาพ', 'วันที่', 'แสดง'];
var CONTENT_TYPES = ['แบนเนอร์', 'ข่าว', 'กำหนดการ', 'FAQ', 'ดาวน์โหลด'];

var DEFAULT_CONTENT = [
  ['ข่าว', 'เปิดรับสมัครรางวัล อย. ควอลิตี้ อวอร์ด 2570 ประเภทผลิตภัณฑ์สุขภาพชุมชน', 'สมัครออนไลน์ได้ 4 ประเภท: สถานประกอบการดีเด่น (ประจำปี), Best of the best, ผลิตภัณฑ์ดีเด่น ประเภทส่งเสริมเศรษฐกิจฐานราก และผลิตภัณฑ์ดีเด่น ประเภทส่งออก', '', '', 'TRUE'],
  ['กำหนดการ', 'เปิดรับสมัครออนไลน์', 'กรอกใบสมัครและแนบหลักฐานผ่านระบบนี้', '', '28 ธันวาคม 2569', 'TRUE'],
  ['กำหนดการ', 'ปิดรับสมัคร', 'ส่งใบสมัครได้ถึง 23.59 น. ผลิตภัณฑ์ตัวอย่างของทุกประเภทรางวัลส่งภายในวันเดียวกัน', '', '12 กุมภาพันธ์ 2570', 'TRUE'],
  ['กำหนดการ', 'วันสุดท้ายของการส่งเอกสารเพิ่มเติม', 'เฉพาะใบสมัครที่เจ้าหน้าที่ขอเอกสารเพิ่มทางอีเมล', '', '19 กุมภาพันธ์ 2570', 'TRUE'],
  ['กำหนดการ', 'คณะทำงานพิจารณาหลักฐาน', 'ตรวจคุณสมบัติและให้คะแนนตามเกณฑ์', '', 'กำหนดภายหลัง', 'TRUE'],
  ['กำหนดการ', 'ประกาศผล', 'ประกาศรายชื่อผู้ได้รับรางวัล', '', 'กำหนดภายหลัง', 'TRUE'],
  ['FAQ', 'ใครสามารถสมัครได้บ้าง?', 'ผู้ประกอบการเศรษฐกิจฐานราก (วิสาหกิจชุมชน วิสาหกิจรายย่อย/ขนาดย่อม หรือผู้ประกอบการที่ไม่เข้าข่ายโรงงาน) ที่ผลิตอาหาร ผลิตภัณฑ์สมุนไพร เครื่องสำอาง หรือวัตถุอันตราย และได้รับอนุญาตจาก อย. หรือ สสจ.', '', '', 'TRUE'],
  ['FAQ', 'ต้องใช้บัญชีอะไรในการสมัคร?', 'ใช้อีเมลของผู้ประสานงาน ระบบจะส่งรหัส 6 หลักทางอีเมลเพื่อยืนยันว่าเป็นเจ้าของอีเมล และจำเครื่องไว้ 30 วัน (ไม่มีรหัสผ่าน) ใช้อีเมลเดิมเพื่อกลับมาแก้ไขหรือยื่นใบสมัครเพิ่มได้ทุกเมื่อจนกว่าจะกดส่ง', '', '', 'TRUE'],
  ['FAQ', 'อีเมลเดียวยื่นได้กี่ใบสมัคร?', 'ยื่นได้หลายใบสมัครและหลายประเภทรางวัล เช่น ผลิตภัณฑ์ดีเด่นสมัครได้ครั้งละ 1 ผลิตภัณฑ์ หากมีหลายผลิตภัณฑ์ให้สร้างใบสมัครแยกกัน', '', '', 'TRUE'],
  ['FAQ', 'ไฟล์แนบมีข้อกำหนดอย่างไร?', 'รับไฟล์ PDF, JPG, PNG หรือ AI (แบบฟอร์มประวัติความเป็นมาแนบเป็น Word ได้ด้วย) ขนาดไม่เกิน 10 MB ต่อไฟล์ แนบได้หลายไฟล์ต่อหัวข้อ เอกสารที่มีเลขบัตรประชาชนให้ปิดเลขก่อนแนบ', '', '', 'TRUE'],
  ['FAQ', 'ส่งใบสมัครแล้วแก้ไขได้หรือไม่?', 'แก้ไขไม่ได้ กรุณาตรวจทานให้ครบก่อนกดส่ง หากเอกสารไม่ครบ เจ้าหน้าที่จะขอเพิ่มเป็นรายข้อทางอีเมล', '', '', 'TRUE'],
  ['FAQ', 'ต้องแจ้งสำนักงานสาธารณสุขจังหวัดหรือไม่?', 'ต้องแจ้ง โปรดแจ้งสำนักงานสาธารณสุขจังหวัด (สสจ.) ที่สถานประกอบการตั้งอยู่ว่าสมัครรางวัลนี้ เพราะ สสจ. ต้องทำหนังสือยืนยันประวัติการดำเนินคดีส่งให้ อย.', '', '', 'TRUE'],
  ['FAQ', 'มีปัญหาในการสมัคร ติดต่อที่ไหน?', 'โทรตามเบอร์ท้ายหน้าเว็บ หรือติดต่อสำนักงานสาธารณสุขจังหวัดที่สถานประกอบการตั้งอยู่', '', '', 'TRUE']
  // ไฟล์ PDF เกณฑ์ใส่ลิงก์ที่แถว criteriaPdfA/B/P/E (KBS-97) และแบบฟอร์มประวัติฝังในระบบแล้ว (KBS-114) จึงไม่มีแถว "ดาวน์โหลด" ตั้งต้น
];

/** เมนูใน Google Sheet */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('QA Award')
    .addItem('ตั้งค่าระบบ (ครั้งแรก)', 'setup')
    .addItem('แสดงลิงก์หน้าเว็บ', 'showWebAppUrl')
    .addItem('ทดสอบระบบ (ไม่กระทบข้อมูลผู้สมัคร)', 'runSelfTest')
    .addItem('ลบข้อมูลทดสอบ (ก่อนเปิดรับ)', 'cleanTestData')
    .addToUi();
}

/**
 * ฟังก์ชันเมนูเป็นฟังก์ชันสาธารณะ (ชื่อไม่ลงท้าย _) เว็บแอปแบบ Execute as Me + Anyone จึงเรียกผ่าน google.script.run ได้ (KBS-33)
 * ให้ทำงานเฉพาะเมื่อเปิดจาก Google Sheet: getUi() ใช้ได้เฉพาะจาก Sheet ที่เปิดอยู่ เรียกจากเว็บแอปล้มเสมอ ไม่ว่าเป็นบัญชีใคร
 * ห้ามใช้ Session ตรงนี้ — ต้องมีสิทธิ์ userinfo.email ซึ่ง manifest ไม่ได้ขอ เมนูเคยใช้ไม่ได้ทั้ง 3 รายการเพราะเรื่องนี้ (KBS-71)
 */
function requireMenu_() {
  try { return SpreadsheetApp.getUi(); } catch (e) {
    console.warn('requireMenu_: ' + (e && e.message || e));
    throw new Error('ใช้ได้จากเมนู QA Award ใน Google Sheet เท่านั้น');
  }
}

/** แท็บตั้งค่าที่มีอยู่แล้ว: เติมแถวค่าตั้งค่าใหม่ที่ยังไม่มี (เช่น maxTotalGb / maxEmailGb — KBS-36) ไม่แตะค่าเดิม */
function addMissingSettings_(st) {
  var have = {};
  st.getRange(2, 1, st.getLastRow() - 1, 1).getValues().forEach(function (r) { have[String(r[0]).trim()] = true; });
  var add = DEFAULT_SETTINGS.filter(function (r) { return !have[r[0]]; });
  if (add.length) st.getRange(st.getLastRow() + 1, 1, add.length, 3).setValues(add);
  settingsCache_ = null;
  return add.map(function (r) { return r[0]; });
}

/** สร้างแท็บ/หัวตาราง/โฟลเดอร์ Drive — รันซ้ำได้ ไม่ลบข้อมูลเดิม */
function setup() {
  var ui = requireMenu_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  // ติดตั้งแล้วแต่แท็บหาย = ถูกลบหรือเปลี่ยนชื่อ · ไม่สร้างแท็บเปล่าแทน: ผู้สมัครจะไม่เห็นคำขอเดิม และค่าเริ่มต้นคือเปิดรับสมัคร (KBS-88)
  var gone = !props.getProperty('ROOT_FOLDER_ID') ? [] : [SHEET_APPS, SHEET_FILES, SHEET_SETTINGS].filter(function (n) { return !ss.getSheetByName(n); });
  if (gone.length) {
    ui.alert('ไม่พบแท็บ "' + gone.join('" และ "') + '"\n\n' + ADMIN_FIX.tab + '\n\nถ้าตั้งใจเริ่มใหม่ ให้เพิ่มแท็บเปล่าชื่อเดิมก่อน แล้วกดเมนูนี้อีกครั้ง');
    return;
  }
  props.setProperty('SPREADSHEET_ID', ss.getId());

  ensureSheet_(ss, SHEET_APPS, APP_COLS.map(function (c) { return c[1]; }));
  ensureSheet_(ss, SHEET_FILES, FILE_COLS.map(function (c) { return c[1]; }));

  var st = ensureSheet_(ss, SHEET_SETTINGS, ['key', 'ค่า', 'คำอธิบาย']);
  st.getRange('B:B').setNumberFormat('@');
  var added = [];
  if (st.getLastRow() < 2) st.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
  else added = addMissingSettings_(st);

  // รายชื่อผลิตภัณฑ์ที่เคยได้รับรางวัล (KBS-183): ทีมงานวางรายชื่อเอง · เลขสารบบและปีเป็นข้อความ เลขจะได้ไม่ถูกแปลงรูปแบบ
  var pa = ensureSheet_(ss, SHEET_PAST_AWARDS, PAST_AWARD_HEADERS);
  pa.getRange('A:C').setNumberFormat('@');

  var ct = ensureSheet_(ss, SHEET_CONTENT, CONTENT_HEADERS);
  ct.getRange('E:E').setNumberFormat('@');
  if (ct.getLastRow() < 2) ct.getRange(2, 1, DEFAULT_CONTENT.length, CONTENT_HEADERS.length).setValues(DEFAULT_CONTENT);
  ct.getRange(2, 1, 500, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(CONTENT_TYPES, true).build());

  sessionsSheet_(); // แท็บซ่อน "การเข้าระบบ" (Auth.gs)

  if (!props.getProperty('ROOT_FOLDER_ID')) {
    var folder = DriveApp.createFolder('QA Award ' + getSetting_('awardYear', '2570') + ' — ไฟล์แนบผู้สมัคร');
    props.setProperty('ROOT_FOLDER_ID', folder.getId());
  }
  ss.getSheetByName(SHEET_APPS).setFrozenColumns(1);
  // ไม่ตั้งรูปแบบ "ข้อความธรรมดา" ให้แท็บใบสมัคร/ไฟล์แนบ — โค้ดเก็บค่าเป็นข้อความด้วย ' นำหน้าอยู่แล้ว

  // มีลิงก์เว็บแอปแล้ว = ระบบใช้งานอยู่ · ห้ามบอกให้ New deployment: จะได้ลิงก์ใหม่ ลิงก์ที่ประกาศไปแล้วไม่ได้โค้ดใหม่ (KBS-106)
  var url = null;
  try { url = applicantUrl_(); } catch (e) { url = null; }
  if (url) {
    ui.alert('ตั้งค่าเรียบร้อย\n\n' +
      (added.length ? 'เพิ่มแถวในแท็บ "ตั้งค่า": ' + added.join(', ') + '\nตรวจค่าในแถวนั้นได้' : 'ไม่มีแถวตั้งค่าใหม่') +
      '\n\nระบบใช้งานอยู่แล้ว ไม่ต้อง deploy ใหม่ ลิงก์สำหรับผู้สมัครยังเป็นลิงก์เดิม:\n' + url);
    return;
  }
  ui.alert('ตั้งค่าเรียบร้อย\n\nขั้นต่อไป: Deploy > New deployment > Web app\n(Execute as: Me, Who has access: Anyone)\n' +
    'แล้วเพิ่มแถว applicantUrl ในแท็บ "ตั้งค่า" ใส่ลิงก์ /exec ที่ได้');
}

/**
 * ลิงก์เว็บแอปสำหรับผู้สมัคร = applicantUrl ในแท็บ "ตั้งค่า" · ไม่มีหรือผู้สมัครเปิดไม่ได้ → throw พร้อมวิธีแก้
 * ห้ามใช้ลิงก์จาก ScriptApp: เรียกจากเมนูใน Sheet แล้ว Google คืนลิงก์ที่เปิดไม่ได้ (404 — KBS-77)
 */
function applicantUrl_() {
  var url = String(getSetting_('applicantUrl', '')).trim();
  if (/^https:\/\//.test(url) && !/\/dev\/?([?#]|$)/.test(url)) return url;
  throw new Error((url ? 'ลิงก์ที่ใส่ไว้ผู้สมัครเปิดไม่ได้' : 'ยังไม่ได้ใส่ลิงก์เว็บแอป') +
    ' — แถว applicantUrl ในแท็บ "ตั้งค่า" ต้องเป็นลิงก์ที่ลงท้ายด้วย /exec จาก Deploy > Manage deployments');
}

function showWebAppUrl() {
  var ui = requireMenu_(), msg;
  try { msg = 'ลิงก์สำหรับผู้สมัคร:\n' + applicantUrl_(); } catch (e) { msg = e.message; }
  ui.alert(msg);
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e6f2ee');
    sh.setFrozenRows(1);
  }
  return sh;
}


function getContent_() {
  var sh = ss_().getSheetByName(SHEET_CONTENT);
  var rows = sh && sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, CONTENT_HEADERS.length).getDisplayValues()
    : DEFAULT_CONTENT;
  return contentFromRows_(rows);
}

/** แปลงแถวเนื้อหาเป็น object — ใช้ทั้ง GAS และตัว preview */
function contentFromRows_(rows) {
  var out = { banners: [], news: [], schedule: [], faq: [], downloads: [] };
  var key = { 'แบนเนอร์': 'banners', 'ข่าว': 'news', 'กำหนดการ': 'schedule', 'FAQ': 'faq', 'ดาวน์โหลด': 'downloads' };
  rows.forEach(function (r) {
    var k = key[String(r[0]).trim()];
    var show = String(r[5]).trim().toUpperCase();
    if (!k || show === 'FALSE') return;
    out[k].push({ title: r[1], detail: r[2], link: r[3], date: r[4] });
  });
  return out;
}

/** ค่าที่หน้าเว็บต้องใช้ (ไม่รวมค่าลับ) */
function publicSettings_(s) {
  var keys = ['siteTitle', 'siteSubtitle', 'orgName', 'awardYear', 'isOpen', 'openDate', 'closeDate', 'logoUrl',
    'heroTitle', 'heroTagline', 'heroTheme', 'heroNote', 'contactAddress', 'contactPhone', 'contactEmail', 'contactLine', 'footerNote', 'sampleShipTo'];
  var o = {};
  keys.forEach(function (k) { o[k] = s[k] || ''; });
  // วันที่ส่งเป็นข้อความไทยพร้อมแสดง: ในแท็บตั้งค่าพิมพ์ได้หลายรูปแบบ (KBS-140)
  o.closeText = thaiDateText_(s.closeDate); // KBS-166: หน้าเว็บห้ามแปลง closeDate เอง
  o.sampleDueText = thaiDateText_(s.sampleDueDate);
  o.docLastText = thaiDateText_(s.docRequestLastDate);
  o.sampleContact = sampleContact_();
  // เมนู "ระบบเจ้าหน้าที่" ด้านบน (KBS-175): ส่งเฉพาะลิงก์ https ที่พิมพ์ถูก · ไม่ตั้ง staffUrl หรือพิมพ์ผิด = ไม่แสดงเมนู
  // กฎเดียวกับลิงก์ในอีเมลถึงเจ้าหน้าที่ (settingLink_ ใน Config.gs — KBS-177)
  var staff = String(s.staffUrl || '').trim();
  o.staffUrl = SETTING_LINK_RE.test(staff) ? staff : '';
  // ผู้ช่วยตอบคำถามบนหน้าแรก (js_chat.html): ว่างหรือไม่ใช่ลิงก์ https = ไม่มีปุ่มแชต
  var chat = String(s.chatUrl || '').trim().replace(/\/+$/, '');
  o.chatUrl = SETTING_LINK_RE.test(chat) ? chat : '';
  return o;
}
