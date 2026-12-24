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

var BOOT_KEY = 'boot:v1';
var BOOT_FRESH_MS = 60000;  // จำค่าไว้ 1 นาที: แก้แท็บ "ตั้งค่า" หรือ "เนื้อหาเว็บ" แล้วหน้าแรกเปลี่ยนตามในราว 1 นาที
var BOOT_KEEP_S = 180;      // ชุดเดิมใช้ต่อได้ถึง 3 นาที ระหว่างที่มีคนไปอ่านชุดใหม่ หรือ Sheet ไม่ว่าง
var BOOT_READ_S = 30;       // มีคนไปอ่านชุดใหม่อยู่ คนอื่นไม่ต้องอ่านซ้ำ
var BOOT_TRIES = 3;

/**
 * ค่าตั้งค่าและเนื้อหาของหน้าแรก จากแคช → เนื้อหา (KBS-94)
 * คนเปิดหน้าพร้อมกันมาก Google ปฏิเสธการอ่าน Sheet บางครั้ง จึงไม่ให้ทุกคนอ่านเอง
 * ใช้กับหน้าที่แสดงเท่านั้น: สร้าง บันทึก แนบไฟล์ และส่ง เป็นคนละคำสั่ง ซึ่งอ่านแท็บ "ตั้งค่า" จริงทุกครั้ง
 */
function bootContent_() {
  var cache = CacheService.getScriptCache();
  var old = null;
  try { old = JSON.parse(cache.get(BOOT_KEY) || 'null'); } catch (e) { old = null; }
  function useOld() {
    settingsCache_ = old.settings;
    settingsFound_ = old.found;
    return old.content;
  }
  if (old && (Date.now() - old.at < BOOT_FRESH_MS || cache.get(BOOT_KEY + ':read'))) return useOld();
  if (old) cache.put(BOOT_KEY + ':read', '1', BOOT_READ_S);
  var t0 = Date.now(), content = null, err = null;
  for (var i = 0; i < (old ? 1 : BOOT_TRIES); i++) {
    if (i) Utilities.sleep(500 + Math.floor(Math.random() * 1500));
    err = null;
    settingsCache_ = null;
    try {
      getSettings_();
      err = settingsError_;
      if (!err) content = getContent_();
    } catch (e2) { err = e2; }
    if (!err) break;
  }
  if (err && old) return useOld();
  if (!err && settingsFound_) { // อ่านไม่ได้หรือไม่มีแท็บ ไม่จำ: ผู้ดูแลแก้แล้วต้องเห็นผลทันที
    try {
      var cur = JSON.parse(cache.get(BOOT_KEY) || 'null');
      if (cur && cur.at > t0) return content; // มีคนเริ่มอ่านทีหลังแต่เสร็จก่อน ค่าของเขาใหม่กว่า
      cache.put(BOOT_KEY, JSON.stringify({ at: t0, settings: settingsCache_, found: settingsFound_, content: content }), BOOT_KEEP_S);
      cache.remove(BOOT_KEY + ':read');
    } catch (e3) { console.warn('จำค่าหน้าแรกไม่ได้: ' + e3); } // เนื้อหาเกิน 100 KB: ทำงานต่อโดยอ่าน Sheet ทุกครั้ง
  }
  if (!content) throw err || new Error('อ่านเนื้อหาเว็บไม่ได้');
  return content;
}

/** full = ผู้เรียกผ่านด่านเข้าระบบแล้ว (apiLogin_) · ไม่ใช่ full และเปิดเฉพาะเจ้าหน้าที่ → closedBoot_ (KBS-113) */
function bootData_(page, full) {
  var content;
  try {
    content = bootContent_();
  } catch (err) {
    console.warn('เปิดหน้าด้วยเนื้อหาเริ่มต้น: ' + err);
    content = contentFromRows_(DEFAULT_CONTENT);
  }
  var all = getSettings_();
  if (!full && siteStaffOnly_()) return closedBoot_(page, all);
  var settings = publicSettings_(all);
  var win;
  try { win = applyWindow_(); } catch (err2) { win = { open: false, settingsError: true, reason: 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง' }; }
  return {
    page: page === 'apply' ? 'apply' : 'home',
    settings: settings,
    content: content,
    window: win,
    refMs: refDateMs_(),
    openMs: openDateMs_(), // null = ไม่ได้ตั้งวันเปิดรับ: ใบที่ส่งแล้วนับปีถึงวันที่ส่ง (KBS-110 #9)
    awards: QA_AWARD_ORDER.map(function (id) { return QA_AWARDS[id]; }),
    criteriaPdf: criteriaPdfs_(all),
    sampleDocs: sampleDocs_(all),
    productTypes: QA_PRODUCT_TYPES,
    herbForms: QA_HERB_FORMS,
    levelPct: QA_LEVEL_PCT,
    maxFileMb: MAX_FILE_BYTES / 1024 / 1024,
    maxFiles: MAX_FILES_PER_APP,
    profileSlots: PROFILE_SLOTS, // ช่องที่ไฟล์ไปอยู่โฟลเดอร์รวมของสถานประกอบการ หน้าเว็บใช้จัดคิวแนบไฟล์ (KBS-148)
    maxReqFiles: MAX_FILES_PER_REQUEST
  };
}

/**
 * ไฟล์ PDF เกณฑ์ของแต่ละประเภท (KBS-97) จากแถว criteriaPdfA/B/P/E ในแท็บ "ตั้งค่า" → { annual: {view, download}, ... }
 * ลิงก์ Google Drive (/file/d/ID/... หรือ ?id=ID) → หน้าดูไฟล์ + ลิงก์ดาวน์โหลดตรง · ลิงก์ https อื่นใช้ลิงก์เดียวกันทั้งสองปุ่ม
 * ไม่ใช่ https ไม่แสดง (กันลิงก์ javascript: และลิงก์ที่ไม่ปลอดภัย)
 */
function criteriaPdfs_(s) {
  var out = {};
  QA_AWARD_ORDER.forEach(function (id) {
    var links = driveLinks_(s['criteriaPdf' + QA_AWARDS[id].code]);
    if (links) out[id] = links;
  });
  return out;
}

/**
 * ตัวอย่างเอกสาร (KBS-152) จากแถว sampleDocEcon/sampleDocSite ในแท็บ "ตั้งค่า" → { econ: {title, note, url, folder}, site: {...} }
 * ไฟล์ Google Drive ใช้หน้าดูไฟล์ · โฟลเดอร์ใช้ลิงก์เดิม (folder: true) · เว้นว่างหรือไม่ใช่ https = ไม่แสดง
 */
function sampleDocs_(s) {
  var out = {};
  Object.keys(QA_SAMPLE_DOCS).forEach(function (kind) {
    var doc = QA_SAMPLE_DOCS[kind], links = driveLinks_(s[doc.setting]);
    if (links) out[kind] = { title: doc.title, note: doc.note, url: links.view, folder: /^https:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//i.test(links.view) };
  });
  return out;
}

/** ลิงก์ไฟล์จากแท็บ "ตั้งค่า" → { view, download } · ไม่ใช่ https = null */
function driveLinks_(value) {
  var url = String(value || '').trim();
  if (!/^https:\/\/\S+$/i.test(url)) return null;
  var m = /^https:\/\/drive\.google\.com\/(?:file\/d\/([\w-]+)|(?:open|uc)\?(?:[^#]*&)?id=([\w-]+))/.exec(url);
  var fid = m && (m[1] || m[2]);
  return fid ? { view: 'https://drive.google.com/file/d/' + fid + '/view', download: 'https://drive.google.com/uc?export=download&id=' + fid }
    : { view: url, download: url };
}

/** JSON ที่ฝังใน <script> ได้อย่างปลอดภัย */
function safeJson_(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** ฟังก์ชันคำนวณคะแนนชุดเดียวกับเซิร์ฟเวอร์ ส่งไปใช้บนหน้าเว็บ */
function sharedJs_() {
  return [qaYearsBetween, qaAppRefMs, qaNum, qaBadNum, qaCalcValue, qaLevelOf, qaItemResult, qaPicks, qaSlotState, qaItemSlots, qaGateResult, qaProfileSlots, qaSummary, qaApplicantHidden, qaPhoNotice, qaPhoneOk, qaSampleProducts, qaSampleQty, qaSampleNamesText]
    .map(function (f) { return f.toString(); }).join('\n');
}
