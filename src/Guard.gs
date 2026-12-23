/**
 * ทางเข้าสาธารณะของแอปผู้สมัคร (เรียกจากหน้าเว็บด้วย google.script.run) — KBS-55
 *
 * ทุกฟังก์ชัน api* ห่อด้วย guard_():
 *  - ข้อผิดพลาดที่เขียนไว้ให้ผู้สมัครอ่าน (ข้อความภาษาไทย) ส่งต่อตามเดิม
 *  - ข้อผิดพลาดที่ไม่คาดคิด (ข้อความจาก Google เช่น Drive/Sheet ขัดข้อง — มีทั้งอังกฤษและไทย ชื่อ error คือ "Exception")
 *    → ผู้สมัครเห็น "ระบบขัดข้องชั่วคราว … (รหัสอ้างอิง AB12CD)"
 *    → บันทึก log (Apps Script > Executions) เป็น JSON: รหัสอ้างอิง, ขั้นตอน, เลขคำขอ, เวลาที่ใช้, ข้อความ error
 *      ไม่มีชื่อ/อีเมล/เบอร์/token/ไฟล์ของผู้สมัคร — หลังเปิดรับ debug จากภาพหน้าจอที่มีรหัสอ้างอิงได้โดยไม่ต้องเปิดดูข้อมูล
 *  - "ระบบกำลังทำงานหนัก" = Google ไม่ว่าง และคำสั่งนี้ยังไม่ได้เขียนอะไร → หน้าเว็บส่งซ้ำให้เอง (KBS-94, api() ใน js_core.html)
 *    เริ่มเขียนไปแล้ว (wrote_) ใช้ "ระบบขัดข้องชั่วคราว" เสมอ เพราะส่งซ้ำอาจได้คำขอหรือไฟล์ซ้ำ
 *  - ระบบหยุดเพราะมีคนแก้ Sheet หรือลบโฟลเดอร์ใน Drive ด้วยมือ (adminError_) → อีเมลบอกผู้ดูแลพร้อมวิธีแก้ (KBS-88)
 * ตัวจริงอยู่ใน Api.gs / Auth.gs (ชื่อลงท้าย _ เรียกจากหน้าเว็บไม่ได้)
 */

var GUARD_BUSY_RE = /too many|simultaneous|Service invoked|Service unavailable|timed? ?out|try again later|Rate Limit|พร้อมกัน.*มากเกินไป|มากเกินไป.*พร้อมกัน/i;

function guard_(op, appId, fn, args) {
  var t0 = Date.now();
  wrote_ = false;
  try {
    return fn.apply(null, args);
  } catch (err) {
    var msg = String(err && err.message || err);
    if (err && err.adminAlert) alertAdmins_(err.adminAlert, msg);
    if (/[\u0E00-\u0E7F]/.test(msg) && err.name !== 'Exception' && !err.busy) throw err; // ข้อความที่เขียนไว้ให้ผู้สมัคร
    var ref = Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
    var busy = !!(err && err.busy) || GUARD_BUSY_RE.test(msg);
    try {
      console.error(JSON.stringify({
        ref: ref, op: op, app: appId ? String(appId).slice(0, 20) : '', ms: Date.now() - t0,
        busy: busy, wrote: wrote_, err: msg.replace(/[^\s@"']+@[^\s@"']+/g, '[email]').slice(0, 300)
      }));
    } catch (logErr) { /* log ไม่ได้ก็ยังแจ้งผู้สมัครได้ */ }
    throw new Error((busy && !wrote_ ? 'ระบบกำลังทำงานหนัก' : 'ระบบขัดข้องชั่วคราว') + ' กรุณาลองใหม่อีกครั้ง (รหัสอ้างอิง ' + ref + ')');
  }
}

var ADMIN_ALERT_S = 3600; // เรื่องเดียวกันแจ้งไม่เกินชั่วโมงละ 1 ฉบับ

/** อีเมลบอกผู้ดูแลว่าผู้สมัครใช้งานไม่ได้ · ส่งไม่ได้ก็ไม่เปลี่ยนข้อความที่ผู้สมัครเห็น */
function alertAdmins_(kind, msg) {
  try {
    var to = adminEmails_(), cache = CacheService.getScriptCache(), key = 'alert:' + kind;
    if (!to.length || cache.get(key)) return;
    cache.put(key, '1', ADMIN_ALERT_S);
    MailApp.sendEmail(to.join(','), '[' + getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด') + '] ผู้สมัครใช้งานไม่ได้ ต้องให้ผู้ดูแลแก้', [
      'ข้อความที่ผู้สมัครเห็น:', msg, '', 'วิธีแก้:', ADMIN_FIX[kind], '',
      'แก้แล้วผู้สมัครใช้งานต่อได้ทันที ถ้ายังไม่แก้ ระบบจะแจ้งซ้ำไม่เกินชั่วโมงละ 1 ฉบับ'
    ].join('\n'));
  } catch (err) {
    console.warn('alert admins failed: ' + err);
  }
}

function apiRequestCode(email) { return guard_('request-code', '', apiRequestCode_, arguments); }
function apiVerifyCode(email, code, remember) { return guard_('verify-code', '', apiVerifyCode_, arguments); }
function apiLogout(token) { return guard_('logout', '', apiLogout_, arguments); }
function apiLogoutAll(token) { return guard_('logout-all', '', apiLogoutAll_, arguments); }
function apiLogin(token, wantBoot) { return guard_('login', '', apiLogin_, arguments); }
function apiCreateApp(token, awardId, terms) { return guard_('create', '', apiCreateApp_, arguments); }
function apiGetApp(token, id) { return guard_('open', id, apiGetApp_, arguments); }
function apiSaveApp(token, id, data, baseUpdatedAt) { return guard_('save', id, apiSaveApp_, arguments); }
function apiSubmit(token, id, data, baseUpdatedAt) { return guard_('submit', id, apiSubmit_, arguments); }
function apiUpload(token, id, slotKey, fileName, mimeType, base64) { return guard_('upload', id, apiUpload_, arguments); }
function apiDeleteFile(token, id, fileId) { return guard_('delete-file', id, apiDeleteFile_, arguments); }
function apiDeleteApp(token, id) { return guard_('delete-app', id, apiDeleteApp_, arguments); } // KBS-131
function apiGetFile(token, id, fileId) { return guard_('get-file', id, apiGetFile_, arguments); } // KBS-101
function apiPdfLib(token) { return guard_('pdf-lib', '', apiPdfLib_, arguments); } // KBS-128
function apiDocReturn(token, id, at) { return guard_('doc-return', id, apiDocReturn_, arguments); } // KBS-51
