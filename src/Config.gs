/**
 * ค่าตั้งค่าระบบ (แท็บ "ตั้งค่า") และช่วงเวลารับสมัคร — อ่านอย่างเดียว
 * ใช้ร่วมกัน 2 โปรเจกต์: แอปผู้สมัคร (src/) และระบบเจ้าหน้าที่ (staff/ — tools/build-staff.mjs คัดลอกไฟล์นี้ไป)
 * ห้ามมีฟังก์ชันชื่อไม่ลงท้าย _ ในไฟล์นี้ (ระบบเจ้าหน้าที่เปิดให้ทุกคนเรียกผ่าน google.script.run)
 * ค่าเริ่มต้นใน DEFAULT_SETTINGS ถูกเขียนลง Sheet ครั้งแรกโดย setup() ใน Settings.gs
 */

var DEFAULT_SETTINGS = [
  ['siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570', 'ชื่อระบบที่แสดงบนหัวเว็บ'],
  ['siteSubtitle', 'รางวัลผลิตภัณฑ์สุขภาพชุมชน', 'ข้อความรองใต้ชื่อระบบ'],
  ['orgName', 'สำนักงานคณะกรรมการอาหารและยา', 'ชื่อหน่วยงานผู้จัด'],
  ['awardYear', '2570', 'ปี พ.ศ. ของรางวัล (ใช้ทำเลขคำขอ เช่น QA70-A-0001)'],
  ['isOpen', 'TRUE', 'เปิดรับสมัคร (TRUE/FALSE)'],
  ['staffOnly', 'FALSE', 'เปิดเว็บสมัครเฉพาะเจ้าหน้าที่ (TRUE/FALSE) — TRUE = คนทั่วไปเห็นเพียงหน้า "ยังไม่เปิดรับสมัคร" · วันเปิดรับเปลี่ยนเป็น FALSE (KBS-113)'],
  ['testEmails', '', 'อีเมลทดสอบที่เข้าเว็บสมัครได้ขณะ staffOnly = TRUE นอกจากอีเมลในแท็บ "เจ้าหน้าที่" (คั่นด้วย ,)'],
  ['openDate', '', 'วันที่เปิดรับสมัคร เช่น 2027-01-15 หรือ 15/01/2570 — ใช้นับอายุกิจการ/ใบอนุญาต (ว่างไว้ = ใช้วันปัจจุบัน)'],
  ['closeDate', '', 'วันสุดท้ายที่รับใบสมัคร (รับถึง 23:59 น.) เช่น 2027-03-31 หรือ 31/03/2570 — ว่างไว้ = ไม่จำกัด'],
  ['adminEmails', '', 'อีเมลผู้ดูแลที่จะได้รับแจ้งเมื่อมีผู้ส่งใบสมัคร (คั่นด้วย ,)'],
  ['maxTotalGb', '500', 'เพดานพื้นที่ไฟล์แนบรวมทั้งระบบ (GB) — ครบแล้วแนบไฟล์เพิ่มไม่ได้ · ใช้ไป 90% ส่งอีเมลเตือน adminEmails 1 ครั้ง'],
  ['applicantCodesPerDay', '1000', 'เพดานอีเมลรหัสเข้าระบบของผู้สมัครรวมทั้งระบบต่อวัน (ฉบับ) — กันสคริปต์ยิงอีเมลจนโควตา 1,500 ฉบับ/วันหมด ว่างไว้ = 1000'],
  ['maxEmailGb', '5', 'เพดานพื้นที่ไฟล์แนบต่ออีเมลผู้สมัคร (GB) — นับรวมไฟล์ที่ลบแล้ว (ยังอยู่ในถังขยะของ Drive 30 วัน)'],
  ['logoUrl', '', 'URL รูปโลโก้หัว/ท้ายเว็บ (ว่างไว้ = ใช้โลโก้ อย. ที่ฝังในระบบ)'],
  ['heroTitle', 'อย. ควอลิตี้ อวอร์ด', 'หัวข้อใหญ่บนแบนเนอร์'],
  ['heroTagline', 'คุณภาพ ปลอดภัย ใส่ใจสังคม', 'ข้อความรองบนแบนเนอร์'],
  ['heroTheme', 'Local to Global · จากชุมชนสู่สากล', 'ธีมประจำปีบนหน้าแรก รูปแบบ “ชื่อธีมภาษาอังกฤษ · คำไทย” แสดงแทนข้อความรองเฉพาะหน้าแรก — ว่างไว้ = ไม่ใช้ธีม'],
  ['heroNote', 'รางวัลสำหรับผู้ประกอบการผลิตภัณฑ์สุขภาพชุมชน ประจำปี พ.ศ. 2570', 'คำอธิบายใต้แบนเนอร์'],
  ['contactAddress', '88/24 ถ.ติวานนท์ ต.ตลาดขวัญ อ.เมืองนนทบุรี จ.นนทบุรี 11000', 'ที่อยู่ติดต่อ (ส่วนท้ายเว็บ)'],
  ['contactPhone', '0 2590 7000', 'โทรศัพท์ติดต่อ'],
  ['contactEmail', '', 'อีเมลติดต่อสอบถาม'],
  ['contactLine', '', 'LINE / ช่องทางอื่น'],
  ['footerNote', 'ผลการตัดสินของคณะทำงานถือเป็นที่สิ้นสุด', 'ข้อความท้ายเว็บ'],
  ['chatUrl', '', 'ผู้ช่วยตอบคำถามบนหน้าแรก: ลิงก์บริการแชต (https://…workers.dev) — ว่างไว้ = ปิดแชต ปุ่มหายจากหน้าแรกภายในราว 3 นาที'],
  // ไฟล์ PDF เกณฑ์ให้ผู้สมัครดูและดาวน์โหลด (KBS-97) · ลิงก์ Google Drive ระบบทำลิงก์ดาวน์โหลดให้เอง
  ['criteriaPdfA', '', 'ลิงก์ไฟล์ PDF เกณฑ์ประเภท A (Google Drive แชร์แบบ "ทุกคนที่มีลิงก์" ดูได้) — ว่างไว้ = ไม่แสดงปุ่ม'],
  ['criteriaPdfB', '', 'ลิงก์ไฟล์ PDF เกณฑ์ประเภท B (Best of the best) — ว่างไว้ = ไม่แสดงปุ่ม'],
  ['criteriaPdfP', '', 'ลิงก์ไฟล์ PDF เกณฑ์ประเภท P (ส่งเสริมเศรษฐกิจฐานราก) — ว่างไว้ = ไม่แสดงปุ่ม'],
  ['criteriaPdfE', '', 'ลิงก์ไฟล์ PDF เกณฑ์ประเภท E (ส่งออก) — ว่างไว้ = ไม่แสดงปุ่ม'],
  // ตัวอย่างเอกสารให้ผู้สมัครเปิดดูที่ช่องแนบและหน้าแรก (KBS-152) · ชื่อที่แสดงอยู่ที่ QA_SAMPLE_DOCS ใน Criteria.gs
  ['sampleDocEcon', 'https://drive.google.com/file/d/1vF6q-q-kePwPL-4eDpdOftXYExMnxQSe/view',
    'ลิงก์ตัวอย่างเอกสารยืนยันประเภทผู้ประกอบการเศรษฐกิจฐานราก (Google Drive แชร์แบบ "ทุกคนที่มีลิงก์" ดูได้) — เว้นว่าง = ไม่แสดง'],
  ['sampleDocSite', 'https://drive.google.com/drive/folders/1pLEuusQJ0bxJ4jSJoU3KULwMlDhxD7c-',
    'ลิงก์ตัวอย่างแบบตรวจประเมินสถานที่ผลิต (ไฟล์หรือโฟลเดอร์ Google Drive แชร์แบบ "ทุกคนที่มีลิงก์" ดูได้) — เว้นว่าง = ไม่แสดง'],
  // รางวัลผลิตภัณฑ์ (P, E) ต้องส่งผลิตภัณฑ์ 3 ชิ้น — แสดงก่อนกดส่งใบสมัครและในอีเมลยืนยัน (KBS-100)
  ['sampleShipTo', 'เรียน ผู้อำนวยการ กอง คบ. (อย.ควอลิตี้ อวอร์ด ปี 2570)\nกองส่งเสริมงานคุ้มครองผู้บริโภคฯ สำนักงานคณะกรรมการอาหารและยา\n88/24 ถนนติวานนท์ ตำบลตลาดขวัญ อำเภอเมือง จังหวัดนนทบุรี 11000',
    'ที่อยู่จัดส่งผลิตภัณฑ์ตัวอย่างของทุกประเภทรางวัล — ขึ้นบรรทัดใหม่ในช่องได้ (Ctrl+Enter) · เบอร์โทรผู้รับพิมพ์ต่อท้ายในช่องนี้ ไม่ใส่ในโค้ด'],
  // คำตอบทีมงาน 23 ธ.ค. 2569 (KBS-140)
  ['sampleDueDate', '2027-02-12', 'วันสุดท้ายที่ส่งผลิตภัณฑ์ตัวอย่าง (ทุกประเภท) เช่น 2027-02-12 หรือ 12/02/2570 — ว่างไว้ = ไม่แสดงวันสุดท้าย'],
  ['sampleContact', '', 'ผู้ติดต่อของผู้สมัคร เช่น คุณ … โทร. … — แสดงท้ายอีเมลถึงผู้สมัครทุกฉบับ และเป็นผู้ติดต่อของผลิตภัณฑ์ที่มีวันหมดอายุสั้น · ว่างไว้ = ใช้เบอร์ใน contactPhone'],
  ['docRequestLastDate', '2027-02-19', 'วันสุดท้ายที่ผู้สมัครส่งเอกสารเพิ่มเติมได้ (ถึง 23:59 น.) — หลังวันนี้เจ้าหน้าที่ขอเพิ่มไม่ได้และผู้สมัครส่งไม่ได้ · ว่างไว้ = ไม่จำกัด']
];

var settingsCache_ = null;
/**
 * ค่าที่อ่านได้จริงจากแท็บ "ตั้งค่า" ใน execution นี้ ({key: true}) — null = อ่านแท็บไม่ได้หรือไม่มีแท็บ
 * ค่าแสดงผลใช้ค่าเริ่มต้นแทนได้ แต่ค่าที่คุมการรับสมัคร (applyWindow_) ต้องมาจากแท็บเท่านั้น (KBS-35)
 */
var settingsFound_ = null;
/** ข้อผิดพลาดจากการอ่านแท็บ "ตั้งค่า" ครั้งล่าสุด · null = อ่านได้ หรือไม่มีแท็บ */
var settingsError_ = null;

function getSettings_() {
  if (settingsCache_) return settingsCache_;
  var out = {}, found = null;
  settingsError_ = null;
  DEFAULT_SETTINGS.forEach(function (r) { out[r[0]] = r[1]; });
  try {
    var sh = ss_().getSheetByName(SHEET_SETTINGS);
    if (sh && sh.getLastRow() > 1) {
      found = {};
      sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
        var k = String(r[0]).trim();
        if (k) { out[k] = String(r[1]).trim(); found[k] = true; }
      });
    }
  } catch (e) {
    found = null;
    settingsError_ = e;
    console.warn('อ่านแท็บตั้งค่าไม่ได้: ' + (e && e.message || e));
  }
  settingsFound_ = found;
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

var BKK_OFFSET_MS = 7 * 3600000; // ประเทศไทยไม่มีเวลาออมแสง

/**
 * อ่านวันที่จากค่าตั้งค่า: ปปปป-ดด-วว หรือ วว/ดด/ปปปป (ปี พ.ศ. หรือ ค.ศ.) → Date (เที่ยงคืนเวลากรุงเทพ) | null | undefined(ว่าง)
 * คิดเป็นเวลากรุงเทพเสมอ ไม่ขึ้นกับเขตเวลาของโปรเจกต์/เครื่อง (KBS-39)
 */
function parseSettingDate_(v) {
  v = String(v || '').trim();
  if (!v) return undefined;
  var y, mo, d, m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else return null;
  if (y > 2400) y -= 543;
  var u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return null;
  return new Date(u.getTime() - BKK_OFFSET_MS);
}

/** วันที่จากค่าตั้งค่าหรือ yyyy-MM-dd → "12 กุมภาพันธ์ 2570" · ว่างหรืออ่านไม่ได้ = '' */
function thaiDateText_(v) {
  var d = parseSettingDate_(v);
  if (!d) return '';
  var M = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var p = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd').split('-');
  return (+p[2]) + ' ' + M[+p[1] - 1] + ' ' + (+p[0] + 543);
}

/** วันสุดท้ายที่ส่งเอกสารเพิ่มเติมได้ yyyy-MM-dd (KBS-140) · ว่างหรืออ่านไม่ได้ = '' คือไม่มีวันสุดท้าย (checkStaffSystem เตือนค่าที่อ่านไม่ได้) */
function docRequestLast_() {
  var d = parseSettingDate_(getSetting_('docRequestLastDate', ''));
  return d ? Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd') : '';
}

/**
 * ลิงก์จากแท็บ "ตั้งค่า" ที่ระบบใส่ในเมนูและอีเมล (staffUrl, applicantUrl) — ตัวตรวจชุดเดียวของทั้งสองโปรเจกต์ (KBS-177)
 * ต้องขึ้นต้นด้วย https:// และไม่มีช่องว่างหรือ " ' < > · ว่างหรือไม่ผ่าน = '' (เมนูไม่แสดง อีเมลไม่มีลิงก์ และ checkStaffSystem เตือน)
 */
var SETTING_LINK_RE = /^https:\/\/[^\s"'<>]+$/;
function settingLink_(key) {
  var url = String(getSetting_(key, '') || '').trim();
  return SETTING_LINK_RE.test(url) ? url : '';
}
/** ลิงก์เว็บระบบเจ้าหน้าที่ (แถว staffUrl) */
function staffUrl_() { return settingLink_('staffUrl'); }
/** บรรทัดบอกวิธีเข้าระบบในอีเมลถึงเจ้าหน้าที่: เมนูที่ต้องเปิด + ลิงก์ (ถ้าตั้ง staffUrl ไว้) */
function staffOpenLine_(menu) {
  var url = staffUrl_();
  return 'เข้าระบบเจ้าหน้าที่ด้วยอีเมลนี้ แล้วเปิดเมนู "' + menu + '"' + (url ? '\n' + url : '');
}

/** ผู้ติดต่อนัดส่งผลิตภัณฑ์ที่มีวันหมดอายุสั้น · ยังไม่ใส่ = เบอร์กลาง */
function sampleContact_() {
  var phone = String(getSetting_('contactPhone', '')).trim();
  return String(getSetting_('sampleContact', '')).trim() || (phone ? 'โทร. ' + phone : 'ทีมงาน');
}

/** ประโยคของผลิตภัณฑ์ที่มีวันหมดอายุสั้น (KBS-162) — หน้าใบสมัครเขียนประโยคเดียวกันใน js_form.html */
function sampleShortLifeText_() {
  var who = sampleContact_();
  return 'ผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อ' + (/^โทร/.test(who) ? ' ' : '') + who;
}

/**
 * บรรทัดผู้ติดต่อสอบถามท้ายอีเมลถึงผู้สมัครทุกฉบับ (KBS-159) — รหัสเข้าสู่ระบบ ยืนยันการส่ง ขอเอกสารเพิ่ม
 * ใช้ sampleContact · ว่าง = เบอร์ใน contactPhone · ต่อด้วย contactEmail ถ้ามี · ไม่มีค่าใดเลย = ไม่มีบรรทัดนี้
 * อีเมลถึงเจ้าหน้าที่ไม่ใช้
 */
function mailContactLines_() {
  var who = String(getSetting_('sampleContact', '')).trim(), phone = String(getSetting_('contactPhone', '')).trim();
  var mail = String(getSetting_('contactEmail', '')).trim();
  var by = [who || (phone ? 'โทร. ' + phone : ''), mail ? 'อีเมล ' + mail : ''].filter(String);
  return by.length ? ['', 'สอบถามเพิ่มเติม: ' + by.join(' หรือ')] : [];
}

/* ---------------- อีเมล: ส่งเป็น HTML ด้วย (KBS-162) ---------------- */

/**
 * ส่งอีเมลทุกฉบับของทั้งสองแอปผ่านที่นี่ — body เป็นข้อความล้วนเหมือนเดิม ระบบทำฉบับ HTML ให้เอง
 * เหตุผล: Google ตัดบรรทัดของข้อความล้วนเองที่ราว 78 ตัวอักษร โดยตัดที่ช่องว่างที่ใกล้ที่สุด
 * ภาษาไทยมีช่องว่างน้อย จุดตัดจึงตกกลางวันที่และกลางเบอร์โทร · ฉบับ HTML ไม่ถูกตัดแบบนั้น
 * โปรแกรมอีเมลที่ไม่แสดง HTML ยังได้ข้อความล้วนชุดเดิม
 */
function sendMail_(to, subject, body) {
  MailApp.sendEmail(to, subject, body, { htmlBody: mailHtml_(body) });
}

var MAIL_MONTHS_ = 'มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|' +
  'ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.';
/** สิ่งที่ห้ามตัดข้ามบรรทัด: วันที่ไทย (ต่อด้วยเวลาได้) · เลขคำขอ · เบอร์โทร (รวมคำว่า โทร ข้างหน้า) */
var MAIL_KEEP_RE_ = new RegExp(
  '(?:วันที่ )?\\d{1,2} (?:' + MAIL_MONTHS_ + ') \\d{4}(?: เวลา \\d{1,2}[.:]\\d{2}(?: น\\.)?)?' +
  '|QA\\d{2}-[A-Z]-\\d{4}' +
  '|(?:โทร\\.? ?)?(?<![0-9A-Za-z-])0(?:[ -]?\\d){8,9}(?![0-9])', 'g');

function mailEsc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** หนึ่งบรรทัด → HTML: ลิงก์กดได้ · หัวข้อหน้าเครื่องหมาย : เป็นตัวหนา · รหัส 6 หลักตัวใหญ่ · วันที่กับเบอร์โทรไม่ตัดบรรทัด */
function mailLineHtml_(line) {
  if (/^\s*\d{6}\s*$/.test(line)) {
    return '<span style="font-size:28px;font-weight:700;letter-spacing:6px;white-space:nowrap">' + line.trim() + '</span>';
  }
  var keep = function (t) {
    return t.replace(MAIL_KEEP_RE_, function (m) { return '<span style="white-space:nowrap">' + m + '</span>'; });
  };
  var html = mailEsc_(line).split(/(https?:\/\/[^\s<>"]+)/).map(function (part, i) {
    return i % 2 ? '<a href="' + part + '" style="color:#1a5fb4">' + part + '</a>' : keep(part);
  }).join('');
  var label = /^([^:<>&]{1,40}):(?= |$)/.exec(html);
  return label ? '<strong>' + label[1] + ':</strong>' + html.slice(label[0].length) : html;
}

/** เนื้ออีเมลข้อความล้วน → HTML: บรรทัดว่างคั่นย่อหน้า บรรทัดในย่อหน้าเดียวกันขึ้นบรรทัดใหม่ตามเดิม */
function mailHtml_(body) {
  var blocks = String(body == null ? '' : body).replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  return '<div style="font-family:Sarabun,\'Noto Sans Thai\',Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7;color:#1f2933;max-width:640px">' +
    blocks.filter(function (b) { return b.trim(); }).map(function (b) {
      return '<p style="margin:0 0 14px">' + b.replace(/^\n+|\n+$/g, '').split('\n').map(mailLineHtml_).join('<br>') + '</p>';
    }).join('') + '</div>';
}

/** วันเปิดรับ (ms) หรือ null ถ้าไม่ได้ตั้ง */
function openDateMs_() {
  var od = parseSettingDate_(getSetting_('openDate', ''));
  return od ? od.getTime() : null;
}

/** วันอ้างอิงสำหรับนับปี (ms) ของร่างและตอนกดส่ง */
function refDateMs_() {
  return openDateMs_() || Date.now();
}

/** staffOnly ในแท็บ "ตั้งค่า" (KBS-113) · ไม่มีแถวหรือว่าง = เปิดให้ทุกคน · พิมพ์ผิด = ยังปิดไว้ก่อน */
function siteStaffOnly_() {
  return !/^(|false|no|n|0|ไม่|ไม่ใช่)$/i.test(String(getSetting_('staffOnly', '')).trim());
}

/**
 * เปิดรับสมัครอยู่หรือไม่ → {open, reason, settingsError?}
 * อ่านแท็บ "ตั้งค่า" ไม่ได้ / ไม่มีแท็บ / ไม่มีแถว isOpen → ปิดไว้ก่อน (ไม่ใช้ค่าเริ่มต้น TRUE — KBS-35)
 */
function applyWindow_() {
  var s;
  try { s = getSettings_(); } catch (e) { s = null; }
  if (!s || !settingsFound_) return { open: false, settingsError: true, reason: 'ระบบขัดข้องชั่วคราว (อ่านค่าตั้งค่าไม่ได้) กรุณาลองใหม่ภายหลัง' };
  if (!settingsFound_.isOpen) return { open: false, settingsError: true, reason: 'ตั้งค่าระบบไม่ครบ (ไม่มีค่า isOpen) กรุณาติดต่อผู้ดูแล' };
  if (String(s.isOpen).toUpperCase() !== 'TRUE') return { open: false, reason: 'ขณะนี้ปิดรับสมัคร' };
  var cd = parseSettingDate_(s.closeDate);
  if (cd === null) return { open: false, reason: 'ตั้งค่าวันปิดรับสมัครไม่ถูกต้อง กรุณาติดต่อผู้ดูแล' };
  // รับถึง 23:59:59 ของวันปิดรับ (เวลากรุงเทพ)
  if (cd && Date.now() >= cd.getTime() + 86400000) return { open: false, reason: 'หมดเขตรับสมัครแล้ว' };
  return { open: true };
}
