/**
 * ระบบเจ้าหน้าที่ อย. ควอลิตี้ อวอร์ด 2570 — เว็บแอปแยกจากแอปผู้สมัคร (โปรเจกต์ Apps Script ที่ 2)
 *
 * ไฟล์ใน staff-dist/ (ที่ clasp push ขึ้นไป) = ไฟล์ใน staff/ + ไฟล์ร่วมจาก src/
 *   Criteria.gs (เกณฑ์ชุดเดียวกับผู้สมัคร) · Store.gs (คอลัมน์ Sheet) · Config.gs (ค่าตั้งค่า/ช่วงรับสมัคร)
 *   css.html (สี/ฟอนต์) · assets.html (โลโก้ อย./เหรียญ)
 * ดู tools/staff-files.mjs และ README หัวข้อ "ระบบเจ้าหน้าที่"
 *
 * Deploy: Execute as: Me · Who has access: Anyone — ทุกฟังก์ชันชื่อไม่ลงท้าย _ ถูกเรียกผ่าน google.script.run ได้
 * จึงต้องตรวจ session/บทบาท (requireStaff_) ก่อนคืนข้อมูลทุกครั้ง
 * Script Properties ที่ต้องตั้ง: SPREADSHEET_ID = รหัส Google Sheet ของระบบรับสมัคร
 */

function doGet() {
  var t = HtmlService.createTemplateFromFile('s_index');
  t.boot = staffJson_(staffBoot_());
  t.shared = staffSharedJs_();
  return t.evaluate()
    .setTitle('ระบบเจ้าหน้าที่ · ' + getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** ใช้ใน template เท่านั้น — อนุญาตเฉพาะไฟล์หน้าเว็บของระบบเจ้าหน้าที่ */
function include(name) {
  if (!/^(s_[a-z]+|css|assets|bedate|pdf|pdflib|pdfworker)$/.test(String(name))) throw new Error('ไม่พบไฟล์');
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** JSON ที่ฝังใน <script> ได้อย่างปลอดภัย */
function staffJson_(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** สูตรสถิติรายข้อชุดเดียวกับเซิร์ฟเวอร์ ส่งไปใช้บนหน้าเว็บ (StaffStats.gs) */
function staffSharedJs_() {
  return [statRows_, statItem_].map(function (f) { return f.toString(); }).join('\n');
}

/** ข้อมูลตั้งต้นของหน้าเว็บ (ไม่มีข้อมูลผู้สมัครหรือเจ้าหน้าที่) */
function staffBoot_() {
  return {
    siteTitle: getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570'),
    orgName: getSetting_('orgName', 'สำนักงานคณะกรรมการอาหารและยา'),
    awards: QA_AWARD_ORDER.map(function (id) {
      var a = QA_AWARDS[id];
      return { id: a.id, code: a.code, short: a.short, title: a.title };
    }),
    productGroups: STAFF_PRODUCT_GROUPS,
    funnel: STAFF_FUNNEL,
    provinces: staffProvinces_(),
    roles: STAFF_ROLES,
    cacheSeconds: INTAKE_CACHE_S
  };
}
