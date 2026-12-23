// KBS-37 แนบ/ลบไฟล์ให้ทนทาน: flush ก่อนปลดล็อก · บันทึก/ส่งต้องส่งเวอร์ชัน · แนบ/ลบไม่แจกเวอร์ชันใหม่ · กู้คืนเมื่อ Drive/Sheet ล้มกลางทาง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี', phone: '0811111111' };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  const tok = C.createSession_('files@example.com', true).token;
  const { id } = C.apiCreateApp(tok, 'annual', C.TERMS_VERSION);
  const v = C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, C.apiGetApp(tok, id).updatedAt).updatedAt;
  const upload = (name = 'a.pdf') => C.apiUpload(tok, id, '1.1a', name, 'application/pdf', PDF);
  const fileRows = () => g.sheets.get('ไฟล์แนบ').rows.slice(1);
  return { g, C, tok, id, v, upload, fileRows };
}

test('KBS-37 flush() ก่อนปลดล็อกทุกครั้ง · flush ล้มก็ยังปลดล็อก', () => {
  const { g, C, tok, id, v, upload } = setup();
  g.flushes.length = 0;
  C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, v);
  const up = upload();
  C.apiDeleteFile(tok, id, up.file.id);
  assert.ok(g.flushes.length >= 4, 'บันทึก 1 + แนบ 2 ช่วง + ลบ 1');
  assert.ok(g.flushes.every((f) => f.lockHeld), 'flush ขณะยังถือล็อก');
  assert.equal(g.lockState.busy, false);
  const real = C.SpreadsheetApp.flush;
  C.SpreadsheetApp.flush = () => { throw new Error('flush failed'); };
  try {
    // ข้อผิดพลาดภาษาอังกฤษจาก Google → ผู้สมัครเห็นข้อความไทย + รหัสอ้างอิง (KBS-55)
    throws(() => C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, C.apiGetApp(tok, id).updatedAt), /ระบบขัดข้องชั่วคราว.*รหัสอ้างอิง [0-9A-F]{6}/);
  } finally { C.SpreadsheetApp.flush = real; }
  assert.equal(g.lockState.busy, false, 'ต้องปลดล็อกแม้ flush ล้ม');
});

test('KBS-37 บันทึก/ส่งโดยไม่ส่งเวอร์ชัน = ถือว่าข้อมูลเก่า', () => {
  const { C, tok, id } = setup();
  throws(() => C.apiSaveApp(tok, id, { applicant: { ...PLACE, phone: '0' }, answers: {} }), /หน้าจออื่น/);
  throws(() => C.apiSaveApp(tok, id, { applicant: { ...PLACE, phone: '0' }, answers: {} }, ''), /หน้าจออื่น/);
  throws(() => C.apiSubmit(tok, id, { applicant: PLACE, answers: {}, consent: true }), /หน้าจออื่น/);
  assert.equal(C.apiGetApp(tok, id).data.applicant.phone, '0811111111');
});

test('KBS-37 สองแท็บ: แท็บ A แก้เบอร์ → แท็บ B (ข้อมูลเก่า) แนบไฟล์ → B บันทึกต้องไม่ทับเบอร์ของ A', () => {
  const { C, tok, id, v, upload } = setup();
  const tabA = v, tabB = v; // ทั้งสองแท็บเปิดเวอร์ชันเดียวกัน
  C.apiSaveApp(tok, id, { applicant: { ...PLACE, phone: '0822222222' }, answers: {} }, tabA);
  const up = upload(); // แท็บ B แนบไฟล์ได้ (ไฟล์เก็บแยกจากข้อมูลฟอร์ม) แต่ไม่ได้เวอร์ชันใหม่ไป
  assert.equal(up.updatedAt, undefined);
  throws(() => C.apiSaveApp(tok, id, { applicant: { ...PLACE, phone: '0811111111', nameEn: 'B' }, answers: {} }, tabB), /หน้าจออื่น/);
  const now = C.apiGetApp(tok, id);
  assert.equal(now.data.applicant.phone, '0822222222', 'เบอร์ของแท็บ A ต้องอยู่');
  assert.equal(now.files['1.1a'].length, 1, 'ไฟล์ของแท็บ B ก็อยู่');
});

test('KBS-37 แนบไฟล์: บันทึกแถวไม่สำเร็จ / ล็อกหมดเวลารอบสุดท้าย → ไฟล์ที่สร้างแล้วไปถังขยะ ไม่ค้างใน Drive', () => {
  const { g, C, tok, id, upload, fileRows } = setup();
  upload('first.pdf'); // สร้างโฟลเดอร์ของคำขอไว้ก่อน
  const created = () => [...g.drive.files.values()].filter((f) => f.blob.name.endsWith('x.pdf'));

  // (1) เขียนแท็บไฟล์แนบไม่ได้
  const realSheet = C.sheet_;
  C.sheet_ = (name) => {
    const sh = realSheet(name);
    return name === C.SHEET_FILES ? Object.assign(Object.create(Object.getPrototypeOf(sh)), sh, { appendRow() { throw new Error('Sheets ขัดข้อง'); } }) : sh;
  };
  try { throws(() => upload('x.pdf'), /Sheets ขัดข้อง/); } finally { C.sheet_ = realSheet; }
  assert.equal(created().length, 1);
  assert.equal(created()[0].trashed, true, 'ไฟล์ที่สร้างแล้วต้องไปถังขยะ');
  assert.equal(fileRows().length, 1, 'ไม่มีแถวไฟล์ใหม่');

  // (2) ล็อกตอนบันทึกแถวหมดเวลา (มีโฟลเดอร์แล้วจึงล็อกครั้งเดียว — KBS-148)
  const realLock = C.LockService.getScriptLock;
  C.LockService.getScriptLock = () => { const l = realLock(); l.tryLock = () => false; return l; };
  try { throws(() => upload('y-x.pdf'), /ทำงานหนัก/); } finally { C.LockService.getScriptLock = realLock; }
  assert.equal(created().length, 2);
  assert.ok(created().every((f) => f.trashed));
  assert.equal(fileRows().length, 1);
  assert.equal(g.lockState.busy, false);

  // แนบปกติได้ต่อ และจำนวนไฟล์นับใหม่ถูกเมื่อบันทึกครั้งถัดไป
  upload('ok.pdf');
  C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, C.apiGetApp(tok, id).updatedAt);
  assert.equal(C.findApp_(id).obj.fileCount, 2);
});

test('KBS-37 ลบไฟล์: Drive ขัดข้อง → แจ้งตามจริง ไม่แตะแท็บ · ไฟล์ใน Drive หายไปแล้ว → ลบในแท็บได้ · เขียนแท็บไม่ได้ → กู้ไฟล์คืน', () => {
  const { g, C, tok, id, upload } = setup();
  const files = () => C.apiGetApp(tok, id).files['1.1a'] || [];

  // Drive ขัดข้องชั่วคราว
  const a = upload('a.pdf').file.id;
  const fa = g.drive.files.get(a);
  const realTrash = fa.setTrashed;
  fa.setTrashed = () => { throw new Error('Service error: Drive'); };
  throws(() => C.apiDeleteFile(tok, id, a), /ลบไฟล์ไม่สำเร็จ/);
  assert.equal(files().length, 1, 'ยังอยู่ในคำขอ');
  fa.setTrashed = realTrash;
  C.apiDeleteFile(tok, id, a); // ลองใหม่ได้
  assert.equal(fa.trashed, true);
  assert.equal(files().length, 0);

  // ผู้ดูแลลบไฟล์ใน Drive ไปเองแล้ว
  const b = upload('b.pdf').file.id;
  g.drive.files.delete(b);
  assert.equal(C.apiDeleteFile(tok, id, b).ok, true);
  assert.equal(files().length, 0);

  // ย้ายลงถังขยะแล้ว แต่เขียนแท็บไม่สำเร็จ → กู้ไฟล์คืน
  const c = upload('c.pdf').file.id;
  const realMark = C.markFileDeleted_;
  C.markFileDeleted_ = () => { throw new Error('Sheets ขัดข้อง'); };
  try { throws(() => C.apiDeleteFile(tok, id, c), /Sheets ขัดข้อง/); } finally { C.markFileDeleted_ = realMark; }
  assert.equal(g.drive.files.get(c).trashed, false, 'กู้ไฟล์คืนจากถังขยะ');
  assert.equal(files().length, 1);
  assert.equal(g.lockState.busy, false);
});
