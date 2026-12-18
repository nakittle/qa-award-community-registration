/**
 * จุดเข้าเว็บแอป
 *  ?page=home   หน้าแรก (ค่าเริ่มต้น)
 *  ?page=apply  เข้าสู่ระบบสมัคร
 */

function doGet(e) {
  var page = (e && e.parameter && e.parameter.page) || 'home';
  var t = HtmlService.createTemplateFromFile('index');
  t.boot = safeJson_(bootData_(page));
  t.sharedJs = sharedJs_();
  return t.evaluate()
    .setTitle(getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT); // ใช้ลิงก์ /exec ตรง ๆ ไม่ให้เว็บอื่นฝังหน้านี้ (กัน clickjacking)
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

function bootData_(page) {
  var settings = {};
  var content = contentFromRows_(DEFAULT_CONTENT);
  try {
    settings = publicSettings_(getSettings_());
    content = getContent_();
  } catch (err) {
    settings = publicSettings_(DEFAULT_SETTINGS.reduce(function (o, r) { o[r[0]] = r[1]; return o; }, {}));
  }
  var win;
  try { win = applyWindow_(); } catch (err2) { win = { open: false, settingsError: true, reason: 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง' }; }
  return {
    page: page === 'apply' ? 'apply' : 'home',
    settings: settings,
    content: content,
    window: win,
    refMs: refDateMs_(),
    awards: QA_AWARD_ORDER.map(function (id) { return QA_AWARDS[id]; }),
    productTypes: QA_PRODUCT_TYPES,
    herbForms: QA_HERB_FORMS,
    levelPct: QA_LEVEL_PCT,
    maxFileMb: MAX_FILE_BYTES / 1024 / 1024,
    maxFiles: MAX_FILES_PER_APP
  };
}

/** JSON ที่ฝังใน <script> ได้อย่างปลอดภัย */
function safeJson_(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** ฟังก์ชันคำนวณคะแนนชุดเดียวกับเซิร์ฟเวอร์ ส่งไปใช้บนหน้าเว็บ */
function sharedJs_() {
  return [qaYearsBetween, qaNum, qaBadNum, qaCalcValue, qaLevelOf, qaItemResult, qaGateResult, qaSummary]
    .map(function (f) { return f.toString(); }).join('\n');
}
