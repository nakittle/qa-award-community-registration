/**
 * ตั้งค่าระบบ + เนื้อหาหน้า Landing (แก้ได้จากแท็บ "ตั้งค่า" และ "เนื้อหาเว็บ" ใน Sheet)
 * ค่าในไฟล์นี้เป็นค่าเริ่มต้นที่ setup() เขียนลง Sheet ครั้งแรกเท่านั้น
 */

var DEFAULT_SETTINGS = [
  ['siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570', 'ชื่อระบบที่แสดงบนหัวเว็บ'],
  ['siteSubtitle', 'รางวัลผลิตภัณฑ์สุขภาพชุมชน', 'ข้อความรองใต้ชื่อระบบ'],
  ['orgName', 'สำนักงานคณะกรรมการอาหารและยา', 'ชื่อหน่วยงานผู้จัด'],
  ['awardYear', '2570', 'ปี พ.ศ. ของรางวัล (ใช้ทำเลขคำขอ เช่น QA70-A-0001)'],
  ['isOpen', 'TRUE', 'เปิดรับสมัคร (TRUE/FALSE)'],
  ['openDate', '', 'วันที่เปิดรับสมัคร เช่น 2027-01-15 หรือ 15/01/2570 — ใช้นับอายุกิจการ/ใบอนุญาต (ว่างไว้ = ใช้วันปัจจุบัน)'],
  ['closeDate', '', 'วันสุดท้ายที่รับใบสมัคร (รับถึง 23:59 น.) เช่น 2027-03-31 หรือ 31/03/2570 — ว่างไว้ = ไม่จำกัด'],
  ['adminEmails', '', 'อีเมลผู้ดูแลที่จะได้รับแจ้งเมื่อมีผู้ส่งใบสมัคร (คั่นด้วย ,)'],
  ['logoUrl', '', 'URL รูปโลโก้หัว/ท้ายเว็บ (ว่างไว้ = ใช้โลโก้ อย. ที่ฝังในระบบ)'],
  ['heroTitle', 'อย. ควอลิตี้ อวอร์ด', 'หัวข้อใหญ่บนแบนเนอร์'],
  ['heroTagline', 'คุณภาพ ปลอดภัย ใส่ใจสังคม', 'ข้อความรองบนแบนเนอร์'],
  ['heroNote', 'รางวัลสำหรับผู้ประกอบการผลิตภัณฑ์สุขภาพชุมชน ประจำปี พ.ศ. 2570', 'คำอธิบายใต้แบนเนอร์'],
  ['contactAddress', '88/24 ถ.ติวานนท์ ต.ตลาดขวัญ อ.เมืองนนทบุรี จ.นนทบุรี 11000', 'ที่อยู่ติดต่อ (ส่วนท้ายเว็บ)'],
  ['contactPhone', '0 2590 7000', 'โทรศัพท์ติดต่อ'],
  ['contactEmail', '', 'อีเมลติดต่อสอบถาม'],
  ['contactLine', '', 'LINE / ช่องทางอื่น'],
  ['footerNote', 'ผลการตัดสินของคณะทำงานถือเป็นที่สิ้นสุด', 'ข้อความท้ายเว็บ']
];

var CONTENT_HEADERS = ['ประเภท', 'หัวข้อ', 'รายละเอียด', 'ลิงก์/รูปภาพ', 'วันที่', 'แสดง'];
var CONTENT_TYPES = ['แบนเนอร์', 'ข่าว', 'กำหนดการ', 'FAQ', 'ดาวน์โหลด'];

var DEFAULT_CONTENT = [
  ['ข่าว', 'เปิดรับสมัครรางวัล อย. ควอลิตี้ อวอร์ด 2570 ประเภทผลิตภัณฑ์สุขภาพชุมชน', 'สมัครออนไลน์ได้ 4 ประเภท: สถานประกอบการดีเด่น (ประจำปี), Best of the best, ผลิตภัณฑ์ดีเด่น ประเภทส่งเสริมเศรษฐกิจฐานราก และผลิตภัณฑ์ดีเด่น ประเภทส่งออก', '', '', 'TRUE'],
  ['กำหนดการ', 'เปิดรับสมัครออนไลน์', 'กรอกใบสมัครและแนบหลักฐานผ่านระบบนี้', '', 'กำหนดภายหลัง', 'TRUE'],
  ['กำหนดการ', 'ปิดรับสมัคร', 'ระบบจะไม่รับใบสมัครหลังเวลานี้', '', 'กำหนดภายหลัง', 'TRUE'],
  ['กำหนดการ', 'คณะทำงานพิจารณาหลักฐาน', 'ตรวจคุณสมบัติและให้คะแนนตามเกณฑ์', '', 'กำหนดภายหลัง', 'TRUE'],
  ['กำหนดการ', 'ประกาศผล', 'ประกาศรายชื่อผู้ได้รับรางวัล', '', 'กำหนดภายหลัง', 'TRUE'],
  ['FAQ', 'ใครสามารถสมัครได้บ้าง?', 'ผู้ประกอบการเศรษฐกิจฐานราก (วิสาหกิจชุมชน วิสาหกิจรายย่อย/ขนาดย่อม หรือผู้ประกอบการที่ไม่เข้าข่ายโรงงาน) ที่ผลิตอาหาร ผลิตภัณฑ์สมุนไพร เครื่องสำอาง หรือวัตถุอันตราย และได้รับอนุญาตจาก อย. หรือ สสจ.', '', '', 'TRUE'],
  ['FAQ', 'ต้องใช้บัญชีอะไรในการสมัคร?', 'ใช้อีเมลของผู้ประสานงานเพียงอย่างเดียว กรอกอีเมลเดิมเพื่อกลับมาแก้ไขหรือยื่นคำขอเพิ่มได้ทุกเมื่อจนกว่าจะกดส่ง', '', '', 'TRUE'],
  ['FAQ', 'อีเมลเดียวยื่นได้กี่คำขอ?', 'ยื่นได้หลายคำขอและหลายประเภทรางวัล เช่น ผลิตภัณฑ์ดีเด่นสมัครได้ครั้งละ 1 ผลิตภัณฑ์ หากมีหลายผลิตภัณฑ์ให้สร้างคำขอแยกกัน', '', '', 'TRUE'],
  ['FAQ', 'ไฟล์แนบมีข้อกำหนดอย่างไร?', 'รับไฟล์ PDF, JPG, PNG, Word, Excel หรือ PowerPoint ขนาดไม่เกิน 10 MB ต่อไฟล์ แนบได้หลายไฟล์ต่อหัวข้อ เอกสารที่มีเลขบัตรประชาชนให้ปิดเลขก่อนแนบ', '', '', 'TRUE'],
  ['FAQ', 'ส่งใบสมัครแล้วแก้ไขได้หรือไม่?', 'เมื่อกดส่งแล้วระบบจะล็อกใบสมัคร หากต้องการแก้ไขโปรดติดต่อผู้ดูแลระบบ', '', '', 'TRUE'],
  ['ดาวน์โหลด', 'เกณฑ์สถานประกอบการดีเด่น ประเภทผลิตภัณฑ์สุขภาพชุมชน (ประจำปี)', '', '', '', 'TRUE'],
  ['ดาวน์โหลด', 'เกณฑ์สถานประกอบการดีเด่น (Best of the best)', '', '', '', 'TRUE'],
  ['ดาวน์โหลด', 'เกณฑ์ผลิตภัณฑ์ดีเด่น ประเภทส่งเสริมเศรษฐกิจฐานราก', '', '', '', 'TRUE'],
  ['ดาวน์โหลด', 'แบบฟอร์มประวัติความเป็นมา', '', '', '', 'TRUE']
];

/** เมนูใน Google Sheet */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('QA Award')
    .addItem('ตั้งค่าระบบ (ครั้งแรก)', 'setup')
    .addItem('แสดงลิงก์หน้าเว็บ', 'showWebAppUrl')
    .addItem('ทดสอบระบบ (ไม่กระทบข้อมูลผู้สมัคร)', 'runSelfTest')
    .addToUi();
}

/** สร้างแท็บ/หัวตาราง/โฟลเดอร์ Drive — รันซ้ำได้ ไม่ลบข้อมูลเดิม */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('SPREADSHEET_ID', ss.getId());

  ensureSheet_(ss, SHEET_APPS, APP_COLS.map(function (c) { return c[1]; }));
  ensureSheet_(ss, SHEET_FILES, FILE_COLS.map(function (c) { return c[1]; }));

  var st = ensureSheet_(ss, SHEET_SETTINGS, ['key', 'ค่า', 'คำอธิบาย']);
  st.getRange('B:B').setNumberFormat('@');
  if (st.getLastRow() < 2) st.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);

  var ct = ensureSheet_(ss, SHEET_CONTENT, CONTENT_HEADERS);
  ct.getRange('E:E').setNumberFormat('@');
  if (ct.getLastRow() < 2) ct.getRange(2, 1, DEFAULT_CONTENT.length, CONTENT_HEADERS.length).setValues(DEFAULT_CONTENT);
  ct.getRange(2, 1, 500, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(CONTENT_TYPES, true).build());

  if (!props.getProperty('ROOT_FOLDER_ID')) {
    var folder = DriveApp.createFolder('QA Award ' + getSetting_('awardYear', '2570') + ' — ไฟล์แนบผู้สมัคร');
    props.setProperty('ROOT_FOLDER_ID', folder.getId());
  }
  ss.getSheetByName(SHEET_APPS).setFrozenColumns(1);
  // ไม่ตั้งรูปแบบ "ข้อความธรรมดา" ให้แท็บใบสมัคร/ไฟล์แนบ — โค้ดเก็บค่าเป็นข้อความด้วย ' นำหน้าอยู่แล้ว

  SpreadsheetApp.getUi().alert('ตั้งค่าเรียบร้อย\n\nขั้นต่อไป: Deploy > New deployment > Web app\n(Execute as: Me, Who has access: Anyone)');
}

function showWebAppUrl() {
  var url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert(url ? 'ลิงก์หน้าเว็บ:\n' + url : 'ยังไม่ได้ Deploy เป็น Web app');
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e6f2ee');
    sh.setFrozenRows(1);
  }
  return sh;
}

var settingsCache_ = null;

function getSettings_() {
  if (settingsCache_) return settingsCache_;
  var out = {};
  DEFAULT_SETTINGS.forEach(function (r) { out[r[0]] = r[1]; });
  var sh = ss_().getSheetByName(SHEET_SETTINGS);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
      if (r[0]) out[String(r[0]).trim()] = String(r[1]).trim();
    });
  }
  settingsCache_ = out;
  return out;
}

function getSetting_(key, fallback) {
  try {
    var v = getSettings_()[key];
    return v === undefined || v === '' ? fallback : v;
  } catch (e) {
    return fallback;
  }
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
    'heroTitle', 'heroTagline', 'heroNote', 'contactAddress', 'contactPhone', 'contactEmail', 'contactLine', 'footerNote'];
  var o = {};
  keys.forEach(function (k) { o[k] = s[k] || ''; });
  return o;
}

/** อ่านวันที่จากค่าตั้งค่า: ปปปป-ดด-วว หรือ วว/ดด/ปปปป (ปี พ.ศ. หรือ ค.ศ.) → Date | null | undefined(ว่าง) */
function parseSettingDate_(v) {
  v = String(v || '').trim();
  if (!v) return undefined;
  var y, mo, d, m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else return null;
  if (y > 2400) y -= 543;
  var dt = new Date(y, mo - 1, d);
  return dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
}

/** วันอ้างอิงสำหรับนับปี (ms) */
function refDateMs_() {
  var od = parseSettingDate_(getSetting_('openDate', ''));
  return od ? od.getTime() : Date.now();
}

/** เปิดรับสมัครอยู่หรือไม่ → {open, reason} */
function applyWindow_() {
  if (String(getSetting_('isOpen', 'TRUE')).toUpperCase() !== 'TRUE') return { open: false, reason: 'ขณะนี้ปิดรับสมัคร' };
  var cd = parseSettingDate_(getSetting_('closeDate', ''));
  if (cd === null) return { open: false, reason: 'ตั้งค่าวันปิดรับสมัครไม่ถูกต้อง กรุณาติดต่อผู้ดูแล' };
  if (cd) {
    cd.setHours(23, 59, 59);
    if (Date.now() > cd.getTime()) return { open: false, reason: 'หมดเขตรับสมัครแล้ว' };
  }
  return { open: true };
}
