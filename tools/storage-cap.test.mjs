// KBS-36 เพดานพื้นที่ไฟล์แนบ: รวมทั้งระบบ (maxTotalGb ค่าเริ่มต้น 500) · ต่ออีเมล (maxEmailGb ค่าเริ่มต้น 5)
// · ห้ามแนบหลังปิดรับ · ใช้ไป 90% อีเมลเตือนผู้ดูแลครั้งเดียว
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

const KB = (n) => Buffer.alloc(n * 1024, 0x20).fill('%PDF-1.4 ', 0, 9).toString('base64'); // PDF ปลอมขนาด n KB
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' };
const GB_PER_KB = 1 / 1024 / 1024;
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  const session = (email) => C.createSession_(email, true).token;
  const newApp = (tok) => {
    const { id } = C.apiCreateApp(tok, 'annual', C.TERMS_VERSION);
    C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, C.apiGetApp(tok, id).updatedAt);
    return id;
  };
  const upload = (tok, id, kb, name = 'a.pdf') => C.apiUpload(tok, id, '1.1a', name, 'application/pdf', KB(kb));
  const set = (k, v) => { g.setSetting(k, v); C.settingsCache_ = null; };
  return { g, C, session, newApp, upload, set };
}

test('KBS-36 ค่าเริ่มต้น 500 GB รวม / 5 GB ต่ออีเมล · ค่าเสียใช้ค่าเริ่มต้น', () => {
  const { C, set } = setup();
  assert.equal(C.capKb_('maxTotalGb', 500), 500 * 1024 * 1024);
  assert.equal(C.capKb_('maxEmailGb', 5), 5 * 1024 * 1024);
  set('maxTotalGb', 'abc');
  assert.equal(C.capKb_('maxTotalGb', 500), 500 * 1024 * 1024);
  set('maxTotalGb', '0');
  assert.equal(C.capKb_('maxTotalGb', 500), 500 * 1024 * 1024, '0 ไม่ใช่ "ไม่จำกัด"');
  set('maxTotalGb', '1,000');
  assert.equal(C.capKb_('maxTotalGb', 500), 1000 * 1024 * 1024);
});

test('KBS-36 setup() เติมแถวค่าตั้งค่าใหม่ในแท็บที่มีอยู่แล้ว โดยไม่แตะค่าเดิม', () => {
  const { g, C } = setup();
  const sh = g.sheets.get('ตั้งค่า');
  const keys = () => sh.rows.slice(1).map((r) => String(r[0]));
  // จำลองแท็บของระบบจริงที่สร้างก่อนมีค่าใหม่: ลบสองแถว แล้วแก้ค่าเดิมหนึ่งค่า
  sh.rows = sh.rows.filter((r) => !['maxTotalGb', 'maxEmailGb'].includes(String(r[0])));
  g.setSetting('awardYear', '2571');
  g.asOwner(() => C.setup());
  assert.ok(keys().includes('maxTotalGb') && keys().includes('maxEmailGb'));
  assert.equal(keys().filter((k) => k === 'awardYear').length, 1);
  assert.equal(String(sh.rows.find((r) => r[0] === 'awardYear')[1]).replace(/^'/, ''), '2571', 'ค่าเดิมต้องไม่ถูกเขียนทับ');
  g.asOwner(() => C.setup());
  assert.equal(keys().filter((k) => k === 'maxTotalGb').length, 1, 'รันซ้ำไม่เพิ่มแถวซ้ำ');
});

test('KBS-36 ครบเพดานรวมทั้งระบบ → แนบไม่ได้ (ไม่สร้างไฟล์ใน Drive) · นับไฟล์ที่ลบแล้วด้วย', () => {
  const { g, C, session, newApp, upload, set } = setup();
  set('maxTotalGb', String(300 * GB_PER_KB)); // 300 KB
  const a = session('a@example.com'), b = session('b@example.com');
  const ida = newApp(a), idb = newApp(b);
  const f1 = upload(a, ida, 120).file.id;
  upload(b, idb, 120);
  const before = g.drive.files.size;
  throws(() => upload(b, idb, 100), /พื้นที่เก็บไฟล์ของระบบเต็ม/);
  assert.equal(g.drive.files.size, before, 'ต้องตรวจก่อนสร้างไฟล์ใน Drive');
  C.apiDeleteFile(a, ida, f1); // ไฟล์ที่ลบยังอยู่ในถังขยะ — ยังนับ
  throws(() => upload(b, idb, 100), /พื้นที่เก็บไฟล์ของระบบเต็ม/);
  upload(b, idb, 50); // ยังพอสำหรับไฟล์เล็ก
});

test('KBS-36 เพดานต่ออีเมล: อีเมลหนึ่งเต็ม อีเมลอื่นยังแนบได้ · นับรวมทุกคำขอของอีเมลนั้น', () => {
  const { C, session, newApp, upload, set } = setup();
  set('maxEmailGb', String(200 * GB_PER_KB)); // 200 KB
  const a = session('a@example.com'), b = session('b@example.com');
  const a1 = newApp(a), a2 = newApp(a), b1 = newApp(b);
  upload(a, a1, 120);
  throws(() => upload(a, a2, 100), /อีเมลนี้รวมเกิน/);
  upload(b, b1, 150);
  const f = upload(a, a2, 60).file.id;
  C.apiDeleteFile(a, a2, f);
  throws(() => upload(a, a2, 30), /อีเมลนี้รวมเกิน/, 'ไฟล์ที่ลบยังนับ (กันอัปโหลด-ลบวน)');
});

test('KBS-36 ปิดรับสมัครแล้วแนบไฟล์ไม่ได้ (ลบไฟล์ยังได้)', () => {
  const { C, session, newApp, upload, set } = setup();
  const a = session('a@example.com');
  const id = newApp(a);
  const f = upload(a, id, 5).file.id;
  set('isOpen', 'FALSE');
  throws(() => upload(a, id, 5), /แนบไฟล์ไม่ได้: ขณะนี้ปิดรับสมัคร/);
  set('isOpen', 'TRUE');
  set('closeDate', '01/01/2543');
  throws(() => upload(a, id, 5), /แนบไฟล์ไม่ได้: หมดเขตรับสมัครแล้ว/);
  assert.equal(C.apiDeleteFile(a, id, f).ok, true);
});

test('KBS-36 ใช้ไปถึง 90% → อีเมลเตือนผู้ดูแลครั้งเดียว', () => {
  const { g, session, newApp, upload, set } = setup();
  set('maxTotalGb', String(1000 * GB_PER_KB)); // 1000 KB
  set('adminEmails', 'admin@example.com');
  const a = session('a@example.com');
  const id = newApp(a);
  const warns = () => g.mails.filter((m) => /พื้นที่ไฟล์แนบใกล้เต็ม/.test(m.subject));
  upload(a, id, 400);
  upload(a, id, 400);
  assert.equal(warns().length, 0, '80% ยังไม่เตือน');
  upload(a, id, 150);
  assert.equal(warns().length, 1, '95% เตือน');
  assert.equal(warns()[0].to, 'admin@example.com');
  assert.equal(warns()[0].lockHeld, false, 'ส่งอีเมลหลังปลดล็อก');
  upload(a, id, 20);
  assert.equal(warns().length, 1, 'เตือนครั้งเดียว');
});
