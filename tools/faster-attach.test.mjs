// KBS-149 แนบไฟล์และสร้างใบสมัครเร็วขึ้น: ลดการอ่าน Sheet/Drive ซ้ำ โดยไม่แตะเนื้อไฟล์ และไม่ลดการตรวจเดิม
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

// ไฟล์ที่มีครบทุกค่าไบต์ 0–255 (ตรวจว่าเก็บตรงต้นฉบับทุกไบต์)
const RAW = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 256))]);
const PDF = RAW.toString('base64');
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup(opts) {
  const g = makeGas({ fakeClock: true, ...opts }), C = g.ctx;
  g.asOwner(() => C.setup());
  const tok = C.createSession_('a@example.com', true).token;
  const create = (place = PLACE) => {
    const r = g.call('apiCreateApp', tok, 'annual', C.TERMS_VERSION);
    C.apiSaveApp(tok, r.id, { applicant: place, answers: {} }, r.app.updatedAt);
    return r.id;
  };
  const upload = (id, slot = '1.1a', name = 'a.pdf') => g.call('apiUpload', tok, id, slot, name, 'application/pdf', PDF);
  const row = (id) => g.sheets.get('ใบสมัคร').objects().find((r) => r['เลขคำขอ'] === id);
  const fileRows = (id) => g.sheets.get('ไฟล์แนบ').objects().filter((r) => r['เลขคำขอ'] === id);
  const live = () => [...g.drive.files.values()].filter((f) => !f.trashed);
  return { g, C, tok, create, upload, row, fileRows, live };
}

/** จดการเปิดไฟล์ Sheet (นอกล็อก/ในล็อก) และการอ่านเขียนแท็บใบสมัครระหว่างถือล็อก */
function watch(g) {
  const { SpreadsheetApp: S, LockService: L } = g.ctx, open = S.openById, getLock = L.getScriptLock;
  const rec = { free: 0, held: 0, apps: [] };
  let inLock = false;
  S.openById = (id) => {
    rec[inLock ? 'held' : 'free']++;
    const ss = open(id);
    return new Proxy(ss, { get: (t, k) => (k !== 'getSheetByName' ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : (n) => {
      const sh = t.getSheetByName(n);
      if (!sh || n !== 'ใบสมัคร') return sh;
      return new Proxy(sh, { get: (s, m) => (m === 'getRange' ? (...a) => { if (inLock) rec.apps.push(a.join(',')); return s.getRange(...a); } : (typeof s[m] === 'function' ? s[m].bind(s) : s[m])) });
    }) });
  };
  L.getScriptLock = () => {
    const l = getLock();
    return { tryLock: (ms) => (inLock = l.tryLock(ms)), releaseLock: () => { inLock = false; l.releaseLock(); } };
  };
  return rec;
}

test('KBS-149 แนบไฟล์ที่สอง: เปิด Sheet นอกล็อกครั้งเดียว ไม่ไล่โฟลเดอร์ใน Drive ซ้ำ ในล็อกอ่านแถวเดียวและเขียนช่องเดียว ไฟล์ตรงต้นฉบับทุกไบต์', () => {
  const { g, C, create, upload, row, live } = setup();
  create(); // ใบอื่นในแท็บ: แถวของใบที่ทดสอบไม่ใช่แถวแรก
  const id = create();
  upload(id);
  const rec = watch(g), walks = [];
  for (const fn of ['childFolder_', 'parentOf_', 'rootFolder_']) { const real = C[fn]; C[fn] = (...a) => { walks.push(fn); return real(...a); }; }
  const r = upload(id, '1.1a', 'b.pdf');
  assert.deepEqual({ free: rec.free, held: rec.held }, { free: 1, held: 1 }, 'เปิดไฟล์ Sheet');
  assert.deepEqual(walks, [], 'ใช้โฟลเดอร์ที่จำไว้');
  const n = C.APP_COLS.length, at = g.sheets.get('ใบสมัคร').rows.findIndex((x) => x[0] === id) + 1;
  assert.deepEqual(rec.apps, [[at, 1, 1, n - 1].join(), [at, 1].join(), [at, C.colIndex_(C.APP_COLS, 'fileCount') + 1].join()], 'ในล็อก: อ่านแถว (ไม่รวม JSON) · ตรวจเลขคำขอ · เขียนจำนวนไฟล์');
  assert.equal(row(id)['จำนวนไฟล์'], 2);
  const stored = live().find((f) => f.id === r.file.id);
  assert.deepEqual(Buffer.from(stored.blob.bytes.map((b) => b & 0xff)), RAW, 'ไบต์ที่เก็บ = ไบต์ที่ส่ง');
  assert.deepEqual(g.drive.path(stored).slice(-5, -1), [PLACE.province, PLACE.name, id + ' ' + C.QA_AWARDS.annual.short, C.sectionFolderName_(C.QA_AWARDS.annual, 0)], 'ลงโฟลเดอร์หมวดของใบนี้');
});

test('KBS-149 คำตอบของการแนบไฟล์มีเวลาแต่ละช่วงเป็นตัวเลข และ log มีแค่เลขคำขอ ขนาด และเวลา', () => {
  const { C, create, upload } = setup();
  const id = create(), logs = [], log = C.console.log;
  C.console.log = (m) => logs.push(m);
  let r;
  try { r = upload(id); } finally { C.console.log = log; }
  assert.deepEqual(Object.keys(r.ms).sort(), ['check', 'drive', 'save', 'total', 'wait']);
  for (const k of Object.keys(r.ms)) assert.ok(Number.isFinite(r.ms[k]) && r.ms[k] >= 0, k);
  const line = logs.map((m) => JSON.parse(m)).filter((m) => m.op === 'upload');
  assert.equal(line.length, 1);
  assert.deepEqual(Object.keys(line[0]).sort(), ['app', 'kb', 'ms', 'op']);
  assert.equal(line[0].app, id);
  assert.doesNotMatch(JSON.stringify(line[0]), /example\.com|a\.pdf|วิสาหกิจ/);
});

test('KBS-149 โฟลเดอร์ที่จำไว้: โฟลเดอร์หลักถูกลบ → หยุดรับไฟล์เหมือนเดิม · กู้คืนแล้วใช้ต่อได้', () => {
  const { g, C, create, upload, fileRows, live } = setup();
  const id = create();
  upload(id);
  const root = g.drive.folders.get(C.PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'));
  root.setTrashed(true);
  throws(() => upload(id, '1.1a', 'b.pdf'), /โฟลเดอร์เก็บไฟล์ของระบบถูกลบ/);
  assert.equal(fileRows(id).length, 1);
  assert.equal([...g.drive.files.values()].filter((f) => /b\.pdf$/.test(f.blob.name)).length, 0, 'ไม่สร้างไฟล์ในโฟลเดอร์ที่ถูกลบ');
  root.setTrashed(false);
  upload(id, '1.1a', 'c.pdf');
  assert.equal(fileRows(id).length, 2);
  assert.equal(live().length, 2);
});

test('KBS-186 โฟลเดอร์ที่จำไว้: สถานะถังขยะยังไปไม่ถึงโฟลเดอร์หมวด → ดูโฟลเดอร์คำขอและโฟลเดอร์หลักด้วย ไม่สร้างไฟล์ในโฟลเดอร์ที่ถูกลบ', () => {
  const { g, C, create, upload, fileRows, live } = setup();
  const id = create();
  upload(id); // จำโฟลเดอร์หมวดไว้แล้ว
  const made = (name) => [...g.drive.files.values()].filter((f) => new RegExp(name + '$').test(f.blob.name)).length;
  const app = g.drive.folders.get(C.folderIdOf_(C.findApp_(id).obj)), est = g.drive.folders.get(app.parent);
  const section = [...g.drive.folders.values()].find((f) => f.parent === app.id);
  assert.ok(app && est && section, 'โครงโฟลเดอร์: สถานประกอบการ → คำขอ → หมวด');

  // ลบโฟลเดอร์สถานประกอบการ: Drive ปรับสถานะให้โฟลเดอร์คำขอ (ชั้นถัดไป) แต่ยังไม่ถึงโฟลเดอร์หมวด
  g.drive.trashDepth = 1;
  est.setTrashed(true);
  assert.deepEqual([app.trashed, section.trashed], [true, false], 'สถานการณ์ที่จำลอง');
  throws(() => upload(id, '1.1a', 'b.pdf'), /โฟลเดอร์เก็บไฟล์ของระบบถูกลบ/);
  assert.equal(made('b\\.pdf'), 0, 'ไม่สร้างไฟล์ในโฟลเดอร์ที่ถูกลบ');
  assert.equal(fileRows(id).length, 1);
  est.setTrashed(false);
  upload(id, '1.1a', 'c.pdf');
  assert.equal(fileRows(id).length, 2, 'กู้คืนแล้วแนบต่อได้');

  // ลบโฟลเดอร์หลัก: สถานะยังไม่ถึงชั้นใดข้างในเลย
  g.drive.trashDepth = 0;
  const root = g.drive.folders.get(C.PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'));
  root.setTrashed(true);
  assert.deepEqual([app.trashed, section.trashed], [false, false]);
  throws(() => upload(id, '1.1a', 'd.pdf'), /โฟลเดอร์เก็บไฟล์ของระบบถูกลบ/);
  assert.equal(made('d\\.pdf'), 0);
  root.setTrashed(false);
  upload(id, '1.1a', 'e.pdf');
  assert.equal(live().length, 3);
});

test('KBS-186 โฟลเดอร์ที่จำไว้: การตรวจที่เพิ่มไม่ไล่โฟลเดอร์ใน Drive ใหม่ ใช้แค่เปิดโฟลเดอร์หลัก โฟลเดอร์คำขอ และโฟลเดอร์ที่จำไว้', () => {
  const { g, C, create, upload } = setup();
  const id = create();
  upload(id);
  const opens = [], real = C.DriveApp.getFolderById;
  C.DriveApp.getFolderById = (fid) => { opens.push(fid); return real(fid); };
  try { upload(id, '1.1a', 'b.pdf'); } finally { C.DriveApp.getFolderById = real; }
  const app = C.folderIdOf_(C.findApp_(id).obj), rootId = C.PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID');
  assert.equal(opens.length, 3, 'เปิดโฟลเดอร์ 3 ครั้งต่อไฟล์: ' + opens.length);
  assert.ok(opens.includes(app) && opens.includes(rootId));
});

test('KBS-149 โฟลเดอร์ที่จำไว้: โฟลเดอร์หมวดถูกลบหรือหายไป → ไฟล์ถัดไปลงโฟลเดอร์ใหม่ ไม่ลงถังขยะ · แคชใช้ไม่ได้ก็ยังแนบได้', () => {
  const { g, C, create, upload, live } = setup();
  const id = create();
  const first = g.drive.files.get(upload(id).file.id), old = g.drive.folders.get(first.parent);
  old.setTrashed(true); // ผู้ดูแลลบโฟลเดอร์หมวดเอง
  const second = g.drive.files.get(upload(id, '1.1a', 'b.pdf').file.id), fresh = g.drive.folders.get(second.parent);
  assert.notEqual(fresh.id, old.id);
  assert.ok(!fresh.trashed && !second.trashed);
  assert.equal(fresh.name, old.name);
  g.drive.folders.delete(fresh.id); // ลบถาวร
  const third = g.drive.files.get(upload(id, '1.1a', 'c.pdf').file.id);
  assert.ok(g.drive.folders.has(third.parent) && !g.drive.folders.get(third.parent).trashed);
  const cache = C.CacheService.getScriptCache(), get = cache.get, put = cache.put;
  cache.get = (k) => { if (/^slotf:/.test(k)) throw new Error('Service unavailable'); return get(k); };
  cache.put = (k, ...a) => { if (/^slotf:/.test(k)) throw new Error('Service unavailable'); return put(k, ...a); };
  try { upload(id, '1.1a', 'd.pdf'); } finally { cache.get = get; cache.put = put; }
  assert.equal(live().filter((f) => f.parent === third.parent).length, 2);
});

test('KBS-149 โฟลเดอร์ที่จำไว้: แก้ชื่อสถานประกอบการแล้วย้ายโฟลเดอร์ไม่สำเร็จ → ไฟล์ถัดไปยังย้ายโฟลเดอร์ให้ และไฟล์ประวัติลงที่ใหม่', () => {
  const { g, C, tok, create, upload } = setup();
  const id = create();
  upload(id);
  upload(id, '4.1a', 'p.pdf'); // ประวัติ: โฟลเดอร์รวมของสถานประกอบการ
  const move = C.relocateAfterSave_;
  C.relocateAfterSave_ = () => {}; // Drive ขัดข้องตอนย้ายหลังบันทึก
  try { C.apiSaveApp(tok, id, { applicant: { ...PLACE, name: 'ชื่อใหม่' }, answers: {} }, C.apiGetApp(tok, id).updatedAt); } finally { C.relocateAfterSave_ = move; }
  const b = g.drive.files.get(upload(id, '1.1a', 'b.pdf').file.id), q = g.drive.files.get(upload(id, '4.1a', 'q.pdf').file.id);
  assert.equal(g.drive.path(b).slice(-4)[0], 'ชื่อใหม่');
  assert.deepEqual(g.drive.path(q).slice(-3, -1), ['ชื่อใหม่', C.PROFILE_FOLDER_NAME]);
  assert.ok(![...g.drive.folders.values()].some((f) => f.name === PLACE.name && !f.trashed), 'โฟลเดอร์ชื่อเดิมไม่เหลือ');
});

test('KBS-149 มีคนเรียงหรือลบแถวระหว่างสร้างไฟล์: นับไฟล์ที่ใบเดิม ไม่แตะใบอื่น · แถวหาย → ไม่บันทึกและไฟล์ไปถังขยะ', () => {
  const { g, C, create, upload, row, fileRows, live } = setup();
  const other = create(), id = create();
  upload(id);
  const sh = g.sheets.get('ใบสมัคร'), real = C.slotFolderCached_, before = JSON.stringify(row(other));
  C.slotFolderCached_ = (...a) => { const f = real(...a); sh.rows = [sh.rows[0], ...sh.rows.slice(1).reverse()]; return f; };
  try { upload(id, '1.1a', 'b.pdf'); } finally { C.slotFolderCached_ = real; }
  assert.equal(row(id)['จำนวนไฟล์'], 2);
  assert.equal(JSON.stringify(row(other)), before);
  C.slotFolderCached_ = (...a) => { const f = real(...a); sh.rows = sh.rows.filter((x) => x[0] !== id); return f; };
  try { throws(() => upload(id, '1.1a', 'c.pdf'), /ไม่พบใบสมัคร/); } finally { C.slotFolderCached_ = real; }
  assert.equal(fileRows(id).length, 2);
  assert.equal(live().length, 2);
  assert.equal(JSON.stringify(row(other)), before);
});

test('KBS-149 สร้างใบสมัคร: คำตอบมีใบสมัครชุดเดียวกับที่เปิดใบนั้น หน้าเว็บจึงไม่ต้องเรียกซ้ำ', () => {
  const { g, C, tok } = setup();
  const r = g.call('apiCreateApp', tok, 'best', C.TERMS_VERSION);
  assert.deepEqual(JSON.parse(JSON.stringify(r.app)), JSON.parse(JSON.stringify(g.call('apiGetApp', tok, r.id))));
  assert.equal(r.app.id, r.id);
});

test('KBS-149 นับพื้นที่จากรายการใบสมัครที่อ่านมาแล้ว ได้ผลเท่ากับอ่านเอง', () => {
  const { C, create, upload } = setup();
  const id = create();
  upload(id);
  C.apiDeleteApp(C.createSession_('a@example.com', true).token, create());
  assert.deepEqual({ ...C.storageUsedKb_('a@example.com', C.appsByEmail_('a@example.com', true)) }, { ...C.storageUsedKb_('a@example.com') });
  assert.ok(C.storageUsedKb_('a@example.com').email >= 1);
});
