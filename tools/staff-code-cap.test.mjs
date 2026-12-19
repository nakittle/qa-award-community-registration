// KBS-46 เพดานอีเมลรหัสเข้าระบบเจ้าหน้าที่ต่อวัน: คนละ 5 ฉบับ · รวมทั้งระบบ 50 ฉบับ · กันโควตาอีเมลไว้ให้แอปผู้สมัคร
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const STATE = JSON.stringify(seedState({ n: 5, seed: 2570, endDay: '2026-12-18' }).state);
const HOUR = 60 * 60 * 1000;
const ADMIN = 'admin@example.com', VIEWER = 'viewer@example.com', NOBODY = 'nobody@example.com';
const SENT = /^ถ้าอีเมลนี้มีสิทธิ์/, FULL = /^error: วันนี้ระบบส่งรหัสครบจำนวนที่กำหนดแล้ว/;

/** ระบบเจ้าหน้าที่จำลอง เวลาเริ่ม = at · เพิ่มกรรมการทดสอบอีก extra คน (r1@, r2@, …) */
async function staffGas({ at = '2026-12-18T08:00:00+07:00', extra = 0, ...opts } = {}) {
  const g = await makeStaffGas({ fakeClock: true, ...opts });
  g.importState(JSON.parse(STATE));
  g.clock.set(Date.parse(at));
  for (let i = 1; i <= extra; i++) g.sheets.get('เจ้าหน้าที่').rows.push([`r${i}@example.com`, 'ทดสอบ กรรมการ ' + i, 'reviewer', '', 'TRUE', '']);
  return g;
}
const sentTo = (g, email) => g.mails.filter((m) => m.to === email).length;
/** สิ่งที่ผู้ขอรหัสเห็น (คำตอบปกติหรือ error) · ms เวลาทั้งหมดที่ผู้ขอรอ · slept เฉพาะส่วนที่โค้ดสั่งรอ (นาฬิกาจำลอง) */
function ask(g, email) {
  const t0 = g.clock.offset, real0 = Date.now();
  let text;
  try { text = g.call('apiRequestCode', email).message; } catch (e) { text = 'error: ' + e.message; }
  const slept = g.clock.offset - t0;
  return { text, slept, ms: slept + Date.now() - real0 };
}
function askHourly(g, email, times) {
  for (let i = 0; i < times; i++) { ask(g, email); g.clock.advance(HOUR); }
}
const padded = (r) => assert.ok(r.ms >= 3000 && r.slept <= 3000, 'ต้องรอให้ครบ 3 วินาทีทุกกรณี (รวม ' + r.ms + ' ms · สั่งรอ ' + r.slept + ' ms)');

for (const tz of ['UTC', 'Asia/Bangkok', 'America/New_York']) {
  test(`คนละไม่เกิน 5 ฉบับต่อวัน · ขึ้นวันใหม่เวลากรุงเทพแล้วขอได้อีก [TZ=${tz}]`, async () => {
    const g = await staffGas({ at: '2026-12-18T05:00:00+07:00' }); // 05:00–14:00 คร่อมเที่ยงคืน UTC (07:00 น.)
    process.env.TZ = tz;
    try {
      askHourly(g, ADMIN, 10);
      assert.equal(sentTo(g, ADMIN), 5);
      g.clock.set(Date.parse('2026-12-18T23:55:00+07:00'));
      ask(g, ADMIN);
      assert.equal(sentTo(g, ADMIN), 5, 'ก่อนเที่ยงคืนยังเป็นวันเดิม');
      g.clock.set(Date.parse('2026-12-19T00:01:00+07:00'));
      ask(g, ADMIN);
      assert.equal(sentTo(g, ADMIN), 6, 'วันใหม่ขอได้อีก');
    } finally { process.env.TZ = 'Asia/Bangkok'; }
  });
}

test('รวมทั้งระบบไม่เกิน 50 ฉบับต่อวัน', async () => {
  const g = await staffGas({ extra: 12 });
  for (let round = 0; round < 5; round++) {
    for (let i = 1; i <= 12; i++) ask(g, `r${i}@example.com`);
    g.clock.advance(HOUR);
  }
  assert.equal(g.mails.length, 50, '12 คน × 5 ฉบับ = 60 → หยุดที่ 50');
  g.clock.advance(24 * HOUR);
  ask(g, 'r12@example.com');
  assert.equal(g.mails.length, 51, 'วันใหม่เริ่มนับใหม่');
});

test('ครบเพดานรวมแล้ว: ทุกอีเมลได้ข้อความและเวลาตอบเดียวกัน ไม่ว่ามีสิทธิ์หรือไม่', async () => {
  const g = await staffGas();
  g.setSetting('staffCodesPerDay', '1');
  assert.match(ask(g, ADMIN).text, SENT);
  const staff = ask(g, VIEWER), nobody = ask(g, NOBODY);
  assert.match(staff.text, FULL);
  assert.equal(nobody.text, staff.text);
  padded(staff);
  padded(nobody);
  assert.equal(g.mails.length, 1);
});

test('ครบเพดานของคนนั้น: ตอบเหมือนอีเมลที่ไม่มีสิทธิ์ทุกอย่าง · คนอื่นยังขอได้', async () => {
  const g = await staffGas();
  askHourly(g, ADMIN, 5);
  const capped = ask(g, ADMIN), nobody = ask(g, NOBODY);
  assert.equal(sentTo(g, ADMIN), 5);
  assert.match(capped.text, SENT);
  assert.equal(capped.text, nobody.text);
  padded(capped);
  padded(nobody);
  ask(g, VIEWER);
  assert.equal(sentTo(g, VIEWER), 1);
});

test('ข้อความหลังขอรหัสบอกจำนวนครั้งต่อวัน (ตรงกับแท็บตั้งค่า) และให้ติดต่อผู้ดูแล', async () => {
  const g = await staffGas();
  assert.match(ask(g, NOBODY).text, /วันละไม่เกิน 5 ครั้ง.*ติดต่อผู้ดูแล/);
  g.setSetting('staffCodesPerEmailDay', '8');
  assert.match(ask(g, NOBODY).text, /วันละไม่เกิน 8 ครั้ง/);
});

test('อีเมลที่ไม่มีสิทธิ์ไม่ถูกนับ และไม่เขียนอะไรใน Script Properties', async () => {
  const g = await staffGas();
  const before = JSON.stringify([...g.props.entries()]);
  for (let i = 0; i < 60; i++) ask(g, `x${i}@example.com`);
  assert.equal(JSON.stringify([...g.props.entries()]), before);
  ask(g, ADMIN);
  assert.equal(g.mails.length, 1);
});

test('ขอซ้ำภายใน 1 นาที (ไม่ได้ส่งอีเมล) ไม่นับเข้าเพดานของวัน', async () => {
  const g = await staffGas();
  for (let i = 0; i < 10; i++) ask(g, ADMIN);
  assert.equal(sentTo(g, ADMIN), 1);
  g.clock.advance(HOUR);
  askHourly(g, ADMIN, 4);
  assert.equal(sentTo(g, ADMIN), 5);
});

test('โควตาอีเมลของบัญชีเหลือน้อยกว่า 50 ฉบับ: หยุดส่งรหัส เหลือไว้ให้อีเมลยืนยันของแอปผู้สมัคร', async () => {
  const low = await staffGas({ mailQuota: 49 });
  const staff = ask(low, ADMIN), nobody = ask(low, NOBODY);
  assert.match(staff.text, FULL);
  assert.equal(nobody.text, staff.text);
  assert.equal(low.mails.length, 0);
  const ok = await staffGas({ mailQuota: 50 });
  ask(ok, ADMIN);
  assert.equal(ok.mails.length, 1);
});

test('อ่านโควตาอีเมลไม่ได้ (บริการขัดข้องชั่วคราว): ไม่ล็อกเจ้าหน้าที่ทุกคนออกจากระบบ', async () => {
  const g = await staffGas();
  g.ctx.MailApp.getRemainingDailyQuota = () => { throw new Error('Service unavailable'); };
  assert.match(ask(g, ADMIN).text, SENT);
  assert.equal(g.mails.length, 1);
});

test('แก้เพดานในแท็บตั้งค่ามีผลทันที · ว่าง/ศูนย์/ไม่ใช่จำนวนเต็มบวก = ค่าเริ่มต้น', async () => {
  const g = await staffGas();
  for (const bad of ['', '0', '-3', '2.5', 'ไม่จำกัด']) {
    g.setSetting('staffCodesPerEmailDay', bad);
    assert.match(ask(g, NOBODY).text, /วันละไม่เกิน 5 ครั้ง/, JSON.stringify(bad));
  }
  g.setSetting('staffCodesPerEmailDay', '2');
  askHourly(g, ADMIN, 3);
  assert.equal(sentTo(g, ADMIN), 2);
  g.setSetting('staffCodesPerEmailDay', '1,000');
  ask(g, ADMIN);
  assert.equal(sentTo(g, ADMIN), 3, 'เพิ่มเพดานแล้วขอได้เลย ไม่ต้องรอวันใหม่');
});

test('ตัวนับของวันไม่เก็บอีเมลเจ้าหน้าที่', async () => {
  const g = await staffGas();
  ask(g, ADMIN);
  ask(g, VIEWER);
  assert.equal(g.mails.length, 2);
  assert.equal(JSON.stringify([...g.props.entries()]).includes('@'), false);
});
