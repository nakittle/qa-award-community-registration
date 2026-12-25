/**
 * โครงโฟลเดอร์ไฟล์แนบใน Drive (KBS-31)
 *
 *   ROOT_FOLDER_ID
 *   └─ เขตสุขภาพที่ 01 … 12, เขตสุขภาพที่ 13 กรุงเทพมหานคร
 *      └─ จังหวัด
 *         └─ ชื่อสถานประกอบการ           (ในจังหวัดเดียวกันชื่อไม่ซ้ำ — คำขอหลายประเภทของที่เดียวกันอยู่รวมกัน)
 *            ├─ 00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)   ไฟล์ช่อง PROFILE_SLOTS · ชื่อไฟล์ขึ้นต้นด้วยเลขคำขอ
 *            └─ QA70-A-0042 <ประเภทรางวัล>                  = คอลัมน์ "โฟลเดอร์ไฟล์" ของคำขอ
 *               └─ 01 คุณสมบัติเบื้องต้น, 02 ด้านสถานที่ผลิต, …   ตามหมวดเกณฑ์
 *
 * สร้างเฉพาะโฟลเดอร์ที่ต้องใช้ ตอนแนบไฟล์แรกของหมวดนั้น
 * ถ้าผู้สมัครแก้ชื่อสถานประกอบการหรือจังหวัดก่อนส่ง ย้ายโฟลเดอร์คำขอ (และไฟล์ประวัติ/ภาพถ่ายของคำขอนั้น) ตามไป
 */

var PROFILE_FOLDER_NAME = '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)';
// ช่องแนบไฟล์ประวัติความเป็นมา โลโก้ และภาพถ่ายสถานประกอบการ/ผลิตภัณฑ์ ของแต่ละประเภทรางวัล (B ไม่มีช่องเหล่านี้)
var PROFILE_SLOTS = {
  A: ['4.1a', '4.1b', '4.1c', '4.1d'],
  P: ['3.5a', '3.5b', '3.5c'],
  E: ['3.10a', '3.10b', '3.10c']
};
var FOLDER_INFO_MSG = 'กรุณากรอกชื่อสถานประกอบการและเลือกจังหวัดในขั้นที่ 1 (ข้อมูลผู้สมัคร) ให้ถูกต้อง แล้วบันทึกก่อนแนบไฟล์';

function isProfileSlot_(award, slotKey) {
  if (/^ph-/.test(slotKey)) return true; // ภาพประกอบการนำเสนอและโลโก้ของ B (KBS-104, KBS-139)
  return (PROFILE_SLOTS[award.code] || []).indexOf(slotKey) >= 0;
}

function regionFolderName_(region) {
  return 'เขตสุขภาพที่ ' + ('0' + region).slice(-2) + (region === 13 ? ' กรุงเทพมหานคร' : '');
}

/** ชื่อโฟลเดอร์จากข้อความที่ผู้สมัครพิมพ์: ตัดช่องว่างซ้ำ/อักขระควบคุม และความยาว */
function folderLabel_(s) {
  return String(s || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function appFolderName_(obj, award) {
  return obj.id + ' ' + award.short;
}

function sectionFolderName_(award, sectionIdx) {
  return ('0' + (sectionIdx + 1)).slice(-2) + ' ' + award.sections[sectionIdx].title;
}

/** โฟลเดอร์ลูกชื่อนี้ (ที่ไม่อยู่ในถังขยะ) — ไม่มีก็สร้าง */
function childFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return parent.createFolder(name);
}

function findChildFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

function parentOf_(item) {
  var it = item.getParents();
  return it.hasNext() ? it.next() : null;
}

/** ข้อมูลที่ใช้วางโฟลเดอร์ — null ถ้ายังกรอกไม่ครบ */
function placeOf_(obj) {
  var name = folderLabel_(obj.name);
  var province = qaProvinceOf_(obj.province);
  if (!name || !province) return null;
  return { name: name, province: province, region: qaRegionOf_(province) };
}

function samePlace_(a, b) {
  return !!a && !!b && a.name === b.name && a.province === b.province;
}

function rootFolder_() {
  var rootId = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
  if (!rootId) throw new Error('ระบบยังไม่ได้ตั้งค่าโฟลเดอร์เก็บไฟล์ กรุณาติดต่อผู้ดูแล');
  return liveFolder_(rootId);
}

/**
 * เปิดโฟลเดอร์ที่จะเก็บไฟล์ · อยู่ในถังขยะ = หยุด (KBS-88)
 * Drive ยอมให้สร้างไฟล์ในโฟลเดอร์ที่ถูกลบโดยไม่ขึ้นข้อผิดพลาด แล้วไฟล์จะหายไปพร้อมโฟลเดอร์เมื่อ Drive ล้างถังขยะครบ 30 วัน
 */
function liveFolder_(id) {
  var f = DriveApp.getFolderById(id);
  if (f.isTrashed()) throw adminError_('trash', 'ระบบยังรับไฟล์ไม่ได้ เพราะโฟลเดอร์เก็บไฟล์ของระบบถูกลบ กรุณาแจ้งผู้ดูแลระบบ ข้อมูลที่กรอกไว้ยังอยู่ครบ');
  return f;
}

/** เขต → จังหวัด → สถานประกอบการ (สร้างที่ยังไม่มี) */
function establishmentFolder_(place) {
  var region = childFolder_(rootFolder_(), regionFolderName_(place.region));
  var province = childFolder_(region, place.province);
  return childFolder_(province, place.name);
}

/** โฟลเดอร์คำขอใหม่ใต้สถานประกอบการ — คืน Folder */
function createAppFolder_(obj, award) {
  var place = placeOf_(obj);
  if (!place) throw new Error(FOLDER_INFO_MSG);
  return childFolder_(establishmentFolder_(place), appFolderName_(obj, award));
}

/** โฟลเดอร์คำขออยู่ถูกที่ไหม (ดูชื่อโฟลเดอร์แม่ = สถานประกอบการ และชั้นถัดไป = จังหวัด) */
function appFolderPlaced_(appFolder, place) {
  var est = parentOf_(appFolder);
  if (!est || est.getName() !== place.name) return false;
  var prov = parentOf_(est);
  return !!prov && prov.getName() === place.province;
}

/** โฟลเดอร์ว่าง (ไม่มีไฟล์/โฟลเดอร์ที่ยังใช้งาน) → ถังขยะ */
function trashIfEmpty_(folder) {
  if (!folder) return false;
  var fi = folder.getFiles();
  while (fi.hasNext()) if (!fi.next().isTrashed()) return false;
  var di = folder.getFolders();
  while (di.hasNext()) if (!di.next().isTrashed()) return false;
  folder.setTrashed(true);
  return true;
}

/** เปิดไฟล์/โฟลเดอร์ใน Drive · หายไปแล้ว (ผู้ดูแลลบถาวร) = null */
function driveItem_(kind, id) {
  if (!id) return null;
  try {
    return kind === 'folder' ? DriveApp.getFolderById(id) : DriveApp.getFileById(id);
  } catch (err) {
    if (isMissingFileError_(err)) return null;
    throw err;
  }
}

/**
 * ย้ายไฟล์ทั้งหมดของคำขอไปถังขยะ (KBS-131): ทั้งโฟลเดอร์คำขอ + ไฟล์ประวัติ/ภาพถ่ายของคำขอนี้ในโฟลเดอร์รวมของสถานประกอบการ
 * ช่อง "โฟลเดอร์ไฟล์" ชี้ไปโฟลเดอร์อื่น (มีคนแก้เซลล์) → ย้ายทีละไฟล์ ไม่แตะโฟลเดอร์นั้น
 * ล้มกลางทาง → กู้ของที่ย้ายไปแล้วกลับมา แล้วส่งข้อผิดพลาดต่อ · คืนโฟลเดอร์สถานประกอบการ หรือ null
 */
function trashAppFiles_(obj, award, recs) {
  var moved = [], est = null;
  function trash(item) {
    if (!item || item.isTrashed()) return;
    item.setTrashed(true);
    moved.push(item);
  }
  try {
    var folder = driveItem_('folder', folderIdOf_(obj));
    var own = !!folder && folder.getName().indexOf(obj.id + ' ') === 0;
    recs.forEach(function (r) { if (!own || isProfileSlot_(award, r.slot)) trash(driveItem_('file', r.fileId)); });
    if (own) {
      est = parentOf_(folder);
      trash(folder);
    }
  } catch (err) {
    moved.forEach(function (item) { try { item.setTrashed(false); } catch (e) { console.warn('กู้คืนจากถังขยะไม่ได้ ' + obj.id, e); } });
    throw err;
  }
  return est;
}

/**
 * ทิ้งโฟลเดอร์สถานประกอบการที่ไม่เหลือโฟลเดอร์คำขอแล้ว (เรียกในล็อก: คำขอใหม่สร้างโฟลเดอร์ในล็อกเดียวกัน จึงไม่ชนกัน)
 * ยังมีคำขออื่น = ไม่แตะอะไรเลย แม้โฟลเดอร์ประวัติจะว่าง เพราะคำขอนั้นอาจกำลังแนบไฟล์อยู่
 */
function trashUnusedEstablishment_(est) {
  if (!est || est.isTrashed() || est.getId() === PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID')) return;
  var it = est.getFolders(), profile = null;
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    if (f.getName() !== PROFILE_FOLDER_NAME) return;
    profile = f;
  }
  if (!profile || trashIfEmpty_(profile)) trashIfEmpty_(est);
}

/**
 * ย้ายโฟลเดอร์คำขอไปอยู่ใต้สถานประกอบการตามข้อมูลล่าสุด พร้อมไฟล์ประวัติ/ภาพถ่ายของคำขอนี้
 * แล้วทิ้งโฟลเดอร์สถานประกอบการเดิมถ้าว่าง — คืน true ถ้ามีการย้าย
 */
function relocateAppFolder_(obj, appFolder) {
  var place = placeOf_(obj);
  if (!place || appFolderPlaced_(appFolder, place)) return false;
  var oldEst = parentOf_(appFolder);
  var newEst = establishmentFolder_(place);
  // ย้ายไฟล์ประวัติ/ภาพถ่ายก่อน แล้วค่อยย้ายโฟลเดอร์คำขอเป็นขั้นสุดท้าย (KBS-55):
  // ถ้าล้มกลางทาง โฟลเดอร์คำขอยังอยู่ที่เดิม ครั้งถัดไปจึงตรวจเจอและย้ายต่อจนครบ (เดิมย้ายโฟลเดอร์ก่อน → ไฟล์ภาพถ่ายค้างที่เดิมถาวร)
  var oldProfile = oldEst ? findChildFolder_(oldEst, PROFILE_FOLDER_NAME) : null;
  if (oldProfile) {
    var newProfile = null;
    var files = oldProfile.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (f.isTrashed() || f.getName().indexOf(obj.id + '_') !== 0) continue;
      newProfile = newProfile || childFolder_(newEst, PROFILE_FOLDER_NAME);
      f.moveTo(newProfile);
    }
  }
  appFolder.moveTo(newEst);
  if (oldProfile) trashIfEmpty_(oldProfile);
  // โฟลเดอร์คำขอแบบเดิม (อยู่ใต้ ROOT โดยตรง) ไม่มีโฟลเดอร์สถานประกอบการให้ทิ้ง
  var rootId = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
  if (oldEst && oldEst.getId() !== rootId) trashIfEmpty_(oldEst);
  return true;
}

/** หลังบันทึก: ถ้าชื่อ/จังหวัดเปลี่ยนและมีโฟลเดอร์แล้ว ย้ายตาม (ทำนอกล็อก · พลาดก็ไม่ให้การบันทึกล้ม — ตอนแนบไฟล์ครั้งถัดไปจะตรวจซ้ำ) */
function relocateAfterSave_(obj) {
  var fid = folderIdOf_(obj);
  if (!fid) return;
  try {
    relocateAppFolder_(obj, liveFolder_(fid));
  } catch (err) {
    console.warn('relocate folder failed ' + obj.id + ': ' + err);
  }
}

/**
 * โฟลเดอร์ที่จะเก็บไฟล์ช่องนี้ (ทำนอกล็อก): ช่องประวัติ/ภาพถ่าย → 00 ข้อมูลสถานประกอบการ, อื่น ๆ → โฟลเดอร์หมวดเกณฑ์
 * ตรวจก่อนว่าโฟลเดอร์คำขออยู่ถูกที่ (เผื่อย้ายหลังบันทึกไม่สำเร็จ)
 */
function slotFolder_(obj, award, slot, appFolderId) {
  rootFolder_(); // โฟลเดอร์หลักถูกลบ → หยุดที่นี่ แม้โฟลเดอร์คำขอสร้างหลังจากนั้นและไม่ขึ้นว่าอยู่ในถังขยะ
  var appFolder = liveFolder_(appFolderId);
  relocateAppFolder_(obj, appFolder);
  if (isProfileSlot_(award, slot.key)) {
    var est = parentOf_(appFolder);
    var rootId = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
    if (est && est.getId() !== rootId) return childFolder_(est, PROFILE_FOLDER_NAME);
    if (slot.section < 0) return childFolder_(appFolder, PROFILE_FOLDER_NAME); // ภาพประกอบไม่มีหมวด
  }
  return childFolder_(appFolder, sectionFolderName_(award, slot.section));
}

var SLOT_FOLDER_CACHE_S = 3600;

/** โฟลเดอร์นี้อยู่ในถังขยะไหม · ไม่มี id = ถือว่าใช้ไม่ได้ (ให้เดินเส้นทางเต็ม) · เปิดใหม่ทุกครั้ง เพราะตัวที่เปิดไว้ก่อนจำสถานะเดิม (KBS-132) */
function folderTrashed_(id) {
  return !id || DriveApp.getFolderById(id).isTrashed();
}

/**
 * slotFolder_ แบบจำผลไว้ 1 ชั่วโมง (KBS-149): slotFolder_ ถาม Drive ราว 10 ครั้งต่อไฟล์ ทั้งที่ไฟล์ถัดไปของหมวดเดิมลงโฟลเดอร์เดิม
 * จำได้แล้วเหลือแค่เปิดโฟลเดอร์ที่จำไว้ โฟลเดอร์คำขอ และโฟลเดอร์หลัก แล้วดูว่าทั้งสามไม่อยู่ในถังขยะ (KBS-186)
 *   เดิมดูเฉพาะโฟลเดอร์ที่จำไว้ ซึ่งอยู่ลึกกว่าโฟลเดอร์คำขอ: เมนูทดสอบระบบบนระบบจริง (26 ธ.ค. 69) ลบโฟลเดอร์สถานประกอบการแล้วระบบยังรับไฟล์
 *   น่าจะเพราะ Drive ยังปรับสถานะถังขยะไม่ถึงโฟลเดอร์ชั้นนั้น (ยังไม่ได้ยืนยันบน Drive จริง) · โฟลเดอร์หลักดูแยก เพราะของที่สร้างหลังโฟลเดอร์หลักถูกลบไม่ขึ้นสถานะถังขยะ (เหมือน slotFolder_)
 * พบว่าอยู่ในถังขยะ หรือเปิดไม่ได้ → กลับไปเดินเส้นทางเต็ม ซึ่งแจ้งข้อผิดพลาดตามเดิม (KBS-88)
 * ชื่อสถานประกอบการและจังหวัดอยู่ในคีย์: แก้แล้วคีย์เปลี่ยน → เดินเส้นทางเต็ม (ย้ายโฟลเดอร์คำขอ และใช้โฟลเดอร์ประวัติของที่ใหม่)
 * แคชอ่านหรือเขียนไม่ได้ = ทำแบบเดิม
 */
function slotFolderCached_(obj, award, slot, appFolderId) {
  var cache = null, key = '', id = null;
  try {
    var place = placeOf_(obj) || {};
    cache = CacheService.getScriptCache();
    key = 'slotf:' + authSha_([obj.id, appFolderId, place.name, place.province, isProfileSlot_(award, slot.key) ? 'profile' : slot.section].join('|'));
    id = cache.get(key);
  } catch (e) { cache = null; }
  if (id) {
    try {
      var hit = DriveApp.getFolderById(id);
      if (!hit.isTrashed() && !folderTrashed_(appFolderId) && !folderTrashed_(PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'))) return hit;
    } catch (e) { /* โฟลเดอร์หายไปแล้ว หรือเปิดไม่ได้: เดินเส้นทางเต็ม ซึ่งแจ้งข้อผิดพลาดที่ถูกต้อง */ }
  }
  var folder = slotFolder_(obj, award, slot, appFolderId);
  try { if (cache) cache.put(key, folder.getId(), SLOT_FOLDER_CACHE_S); } catch (e) { /* ไม่ได้จำ ครั้งหน้าเดินเส้นทางเต็มอีกรอบ */ }
  return folder;
}
