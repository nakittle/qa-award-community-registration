/* รองรับคนใช้พร้อมกันมาก (KBS-94): หน้าแรกจำค่า 1 นาที · "ระบบกำลังทำงานหนัก" = ยังไม่ได้เขียนอะไร ส่งซ้ำได้ · ส่งชุดเดิมซ้ำไม่ถือว่าชนกัน */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' };
const BUSY_TH = 'มีการส่งคำขอพร้อมกันมากเกินไป: สเปรดชีต'; // ข้อความจริงของ Google บนลิงก์จริง 21 ธ.ค. 69
const googleError = (m) => Object.assign(new Error(m), { name: 'Exception' });
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup() {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  let reads = 0;
  for (const n of ['ตั้งค่า', 'เนื้อหาเว็บ']) {
    const sh = g.sheets.get(n), real = sh.getRange.bind(sh);
    sh.getRange = (...a) => { reads++; return real(...a); };
  }
  /** เปิดหน้าเว็บ 1 ครั้ง (Apps Script เริ่มตัวแปรใหม่ทุกครั้ง) */
  const open = () => { C.settingsCache_ = null; C.settingsFound_ = null; return C.bootData_('home'); };
  const title = (v) => { const sh = g.sheets.get('ตั้งค่า'); sh.rows.find((r) => r[0] === 'heroTitle')[1] = v; };
  return { g, C, open, title, reads: () => { const n = reads; reads = 0; return n; } };
}

function withApp() {
  const s = setup(), { C } = s;
  const tok = C.createSession_('a@example.com', true).token;
  const { id } = C.apiCreateApp(tok, 'annual', C.TERMS_VERSION);
  const save = (data, base) => C.apiSaveApp(tok, id, data, base === undefined ? C.apiGetApp(tok, id).updatedAt : base);
  save({ applicant: PLACE, answers: {} });
  return { ...s, tok, id, save };
}

test('เปิดหน้าแรกซ้ำภายใน 1 นาที ไม่อ่าน Sheet · ครบ 1 นาทีอ่านใหม่', () => {
  const { g, open, title, reads } = setup();
  open();
  assert.ok(reads() > 0, 'ครั้งแรกต้องอ่าน Sheet');
  title('หัวข้อใหม่');
  g.clock.advance(50_000);
  assert.notEqual(open().settings.heroTitle, 'หัวข้อใหม่');
  assert.equal(reads(), 0);
  g.clock.advance(11_000);
  assert.equal(open().settings.heroTitle, 'หัวข้อใหม่');
  assert.ok(reads() > 0);
});

test('ครบ 1 นาทีพร้อมกันหลายคน: คนเดียวไปอ่าน ที่เหลือใช้ชุดเดิม · ไม่ใช้ชุดที่เก่ากว่า 3 นาที', () => {
  const { g, C, open, title, reads } = setup();
  open(); reads();
  g.clock.advance(61_000);
  title('ใหม่');
  const real = C.getContent_;
  let other;
  C.getContent_ = () => { const keep = [C.settingsCache_, C.settingsFound_]; if (!other) { reads(); other = open(); assert.equal(reads(), 0); [C.settingsCache_, C.settingsFound_] = keep; } return real(); };
  assert.equal(open().settings.heroTitle, 'ใหม่');
  assert.notEqual(other.settings.heroTitle, 'ใหม่');
  C.getContent_ = real;
  g.clock.advance(181_000);
  title('ใหม่กว่า');
  assert.equal(open().settings.heroTitle, 'ใหม่กว่า');
});

test('Sheet ไม่ว่างตอนเปิดหน้า: ลองอ่านใหม่ · มีชุดเดิมใช้ชุดเดิม · ไม่จำผลที่อ่านไม่ได้', () => {
  const { g, C, open } = setup();
  const sh = g.sheets.get('ตั้งค่า'), real = sh.getRange;
  let fails = 1;
  sh.getRange = (...a) => { if (fails-- > 0) throw googleError(BUSY_TH); return real(...a); };
  assert.equal(open().window.settingsError, undefined, 'ลองใหม่แล้วอ่านได้');
  g.clock.advance(61_000);
  fails = 99;
  assert.equal(open().window.settingsError, undefined, 'มีชุดเดิมไม่เกิน 3 นาที');
  g.clock.advance(181_000);
  assert.equal(open().window.settingsError, true, 'ไม่มีชุดเดิม = ปิดไว้ก่อน (KBS-35)');
  fails = 0;
  assert.equal(open().window.settingsError, undefined, 'ห้ามจำผลที่อ่านไม่ได้');
  assert.equal(C.settingsFound_.isOpen, true);
});

test('จำหน้าแรกแล้ว การสร้างและส่งคำขอยังอ่านค่าเปิดรับจริงทุกครั้ง', () => {
  const { g, C, open } = setup();
  open();
  g.setSetting('isOpen', 'FALSE');
  const tok = C.createSession_('a@example.com', true).token;
  throws(() => g.call('apiCreateApp', tok, 'annual'), /ปิดรับสมัคร/);
  assert.equal(g.call('apiLogin', tok).window.open, false);
});

test('ข้อความภาษาไทยจาก Google ไม่หลุดถึงผู้สมัคร และถือว่าระบบไม่ว่าง', () => {
  const { C, tok, id } = withApp();
  const real = C.findApp_;
  C.findApp_ = () => { throw googleError(BUSY_TH); };
  throws(() => C.apiGetApp(tok, id), /^ระบบกำลังทำงานหนัก.*รหัสอ้างอิง/);
  C.findApp_ = () => { throw googleError('ไม่พบเอกสาร'); };
  throws(() => C.apiGetApp(tok, id), /^ระบบขัดข้องชั่วคราว.*รหัสอ้างอิง/);
  C.findApp_ = real;
});

test('เริ่มเขียนไปแล้วค่อยล้ม → ไม่บอกว่า "ทำงานหนัก" เพราะหน้าเว็บจะส่งซ้ำเอง', () => {
  const { g, C, tok, id } = withApp();
  const apps = g.sheets.get('ใบสมัคร'), files = g.sheets.get('ไฟล์แนบ');
  const add = apps.appendRow;
  apps.appendRow = function (r) { add.call(this, r); throw googleError(BUSY_TH); };
  throws(() => C.apiCreateApp(tok, 'annual', C.TERMS_VERSION), /^ระบบขัดข้องชั่วคราว/);
  apps.appendRow = add;
  const addFile = files.appendRow;
  files.appendRow = () => { throw googleError(BUSY_TH); };
  throws(() => C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /^ระบบขัดข้องชั่วคราว/);
  files.appendRow = addFile;
  assert.equal(C.apiGetApp(tok, id).id, id, 'คำสั่งถัดไปเริ่มนับใหม่');
});

test('แนบไฟล์แรก: โฟลเดอร์สร้างแล้วแต่ Drive ไม่ว่าง → ส่งซ้ำได้ และได้ไฟล์เดียวโฟลเดอร์เดิม', () => {
  const { C, tok, id } = withApp();
  const real = C.slotFolder_;
  C.slotFolder_ = () => { throw googleError('Service unavailable: Drive'); };
  throws(() => C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /^ระบบกำลังทำงานหนัก/);
  C.slotFolder_ = real;
  C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  assert.equal(C.apiGetApp(tok, id).files['1.1a'].length, 1);
});

test('ขอรหัส: ล้มหลังออกรหัสแล้ว ห้ามส่งซ้ำเอง · รหัสถูกแต่ Sheet ไม่ว่าง รหัสเดิมยังใช้ได้', () => {
  const { g, C } = setup();
  C.apiRequestCode('a@example.com');
  const code = /(\d{6})/.exec(g.mails.at(-1).body)[1];
  const real = C.sessionsSheet_;
  C.sessionsSheet_ = () => { throw googleError(BUSY_TH); };
  throws(() => C.apiVerifyCode('a@example.com', code, true), /^ระบบกำลังทำงานหนัก/);
  C.sessionsSheet_ = real;
  assert.match(C.apiVerifyCode('a@example.com', code, true).token, /^[0-9a-f]{64}$/);
  throws(() => C.apiVerifyCode('a@example.com', code, true), /รหัส/); // ใช้ได้ครั้งเดียว
  const flush = C.SpreadsheetApp.flush;
  let n = 0;
  C.SpreadsheetApp.flush = () => { if (++n === 2) throw googleError(BUSY_TH); };
  throws(() => C.apiRequestCode('b@example.com'), /^ระบบขัดข้องชั่วคราว/);
  C.SpreadsheetApp.flush = flush;
});

test('บันทึกชุดเดิมซ้ำด้วยเวอร์ชันเก่า (ครั้งแรกสำเร็จแต่คำตอบมาไม่ถึง) = สำเร็จ · ข้อมูลต่างยังชนกันตามเดิม', () => {
  const { C, tok, id, save } = withApp();
  const base = C.apiGetApp(tok, id).updatedAt;
  const data = { applicant: { ...PLACE, phone: '0811111111' }, answers: {} };
  const first = save(data, base);
  assert.equal(save(data, base).updatedAt, first.updatedAt);
  throws(() => save({ applicant: { ...PLACE, phone: '0822222222' }, answers: {} }, base), /หน้าจออื่น/);
  assert.equal(C.apiGetApp(tok, id).data.applicant.phone, '0811111111');
});

test('ยืนยันรหัส: เริ่มเขียนแล้วค่อยล้ม ห้ามส่งซ้ำเอง (รหัสถูกใช้ไปแล้ว หรือนับรหัสผิดซ้ำ)', () => {
  const { g, C } = setup();
  const failAfter = (fn) => { // flush ตอนออกจากล็อกล้ม (ครั้งที่ 2 ของคำสั่ง)
    const real = C.SpreadsheetApp.flush;
    let n = 0;
    C.SpreadsheetApp.flush = () => { if (++n === 2) throw googleError(BUSY_TH); };
    try { fn(); } finally { C.SpreadsheetApp.flush = real; }
  };
  C.apiRequestCode('a@example.com');
  const code = /(\d{6})/.exec(g.mails.at(-1).body)[1];
  failAfter(() => throws(() => C.apiVerifyCode('a@example.com', code === '000000' ? '111111' : '000000', true), /^ระบบขัดข้องชั่วคราว/));
  failAfter(() => throws(() => C.apiVerifyCode('a@example.com', code, true), /^ระบบขัดข้องชั่วคราว/));
});

test('แนบไฟล์: สร้างไฟล์แล้วล็อกรอบสองหมดเวลา → ส่งซ้ำได้เฉพาะเมื่อย้ายไฟล์ลงถังขยะสำเร็จ', () => {
  const { C, tok, id } = withApp();
  const lock = C.LockService.getScriptLock, trash = C.trashQuietly_;
  const second = () => { const at = C.folderIdOf_(C.findApp_(id).obj) ? 1 : 2; let n = 0; C.LockService.getScriptLock = () => { const l = lock(); if (++n === at) l.tryLock = () => false; return l; }; };
  const up = () => C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  second();
  throws(up, /^ระบบกำลังทำงานหนัก/);
  second();
  C.trashQuietly_ = () => false;
  throws(up, /^ระบบขัดข้องชั่วคราว/);
  C.LockService.getScriptLock = lock;
  C.trashQuietly_ = trash;
  up();
  assert.equal(C.apiGetApp(tok, id).files['1.1a'].length, 1);
});

test('ออกจากระบบทุกเครื่องไม่สำเร็จกลางทาง → แจ้งไม่สำเร็จ และกดใหม่แล้วเครื่องอื่นต้องออกจริง', () => {
  const { C } = setup();
  const mine = C.createSession_('a@example.com', true).token, other = C.createSession_('a@example.com', true).token;
  const cache = C.authCache_(), put = cache.put, real = C.authCache_;
  C.authCache_ = () => ({ get: cache.get.bind(cache), remove: cache.remove.bind(cache), put(k, ...a) { if (/^aprev:/.test(k)) throw googleError('Service unavailable: Cache'); return put.call(cache, k, ...a); } });
  assert.throws(() => C.apiLogoutAll(mine));
  C.authCache_ = real;
  assert.equal(C.apiLogoutAll(mine).count, 2, 'กดใหม่ต้องยังเห็นทุกเครื่อง');
  throws(() => C.apiLogin(other), /หมดเวลาเข้าระบบ/);
  throws(() => C.apiLogin(mine), /หมดเวลาเข้าระบบ/);
});

test('สองคนอ่านหน้าแรกใหม่พร้อมกัน: คนที่เริ่มก่อนแต่เสร็จทีหลัง ไม่เขียนค่าเก่าทับค่าใหม่', () => {
  const { g, C, open, title } = setup();
  const real = C.getContent_;
  let once = true;
  C.getContent_ = () => {
    const r = real();
    if (once) { // ระหว่างคนแรกอ่าน: ผู้ดูแลแก้ค่า แล้วคนที่สองเปิดหน้าและอ่านเสร็จก่อน
      once = false;
      g.clock.advance(1000);
      title('ค่าใหม่');
      const mine = C.settingsCache_;
      open();
      C.settingsCache_ = mine;
    }
    return r;
  };
  open();
  assert.equal(open().settings.heroTitle, 'ค่าใหม่');
});
