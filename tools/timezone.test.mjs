// KBS-39 วันที่/เวลาคิดตามกรุงเทพเสมอ ไม่ขึ้นกับเขตเวลาของเครื่องที่รัน (เซิร์ฟเวอร์ เครื่องเทสต์ หรือเบราว์เซอร์ผู้สมัคร)
// รันทุกกรณีทั้ง TZ=UTC, TZ=Asia/Bangkok และเขตเวลาที่ห่างจากไทยมาก (นิวยอร์ก)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

const ZONES = ['UTC', 'Asia/Bangkok', 'America/New_York'];
const BKK = (y, m, d, hh = 0, mm = 0, ss = 0) => Date.UTC(y, m - 1, d, hh - 7, mm, ss); // เวลากรุงเทพ → ms

function inZones(name, fn) {
  for (const tz of ZONES) {
    test(`${name} [TZ=${tz}]`, () => {
      const prev = process.env.TZ;
      process.env.TZ = tz;
      try { fn(); } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
    });
  }
}

inZones('KBS-39 ตัวจำลอง formatDate ใช้เขตเวลาที่ส่งมา', () => {
  const g = makeGas();
  const d = new Date(Date.UTC(2026, 11, 31, 17, 30, 5, 42)); // 1 ม.ค. 2027 00:30:05 เวลากรุงเทพ
  assert.equal(g.ctx.Utilities.formatDate(d, 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss.SSS"), '2027-01-01T00:30:05.042');
  assert.equal(g.ctx.Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd HH:mm'), '2026-12-31 17:30');
});

inZones('KBS-39 วันที่ในค่าตั้งค่า = เที่ยงคืนเวลากรุงเทพ (ปี พ.ศ./ค.ศ., 29 ก.พ.)', () => {
  const g = makeGas();
  const p = (v) => g.ctx.parseSettingDate_(v);
  assert.equal(p('31/03/2570').getTime(), BKK(2027, 3, 31));
  assert.equal(p('2027-03-31').getTime(), BKK(2027, 3, 31));
  assert.equal(p('29/02/2567').getTime(), BKK(2024, 2, 29));
  assert.equal(p('29/02/2570'), null, '2027 ไม่ใช่ปีอธิกสุรทิน');
  assert.equal(p('31/04/2570'), null);
  assert.equal(p(''), undefined);
  assert.equal(g.ctx.Utilities.formatDate(p('01/01/2570'), 'Asia/Bangkok', 'yyyy-MM-dd'), '2027-01-01');
});

inZones('KBS-39 วันปิดรับ: รับถึง 23:59:59 เวลากรุงเทพ', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  g.setSetting('isOpen', 'TRUE');
  g.setSetting('closeDate', '31/03/2570');
  const open = (ms) => { g.clock.set(ms); g.ctx.settingsCache_ = null; return g.ctx.applyWindow_().open; };
  assert.equal(open(BKK(2027, 3, 31, 0, 0, 1)), true, 'ต้นวันปิดรับ');
  assert.equal(open(BKK(2027, 3, 31, 23, 58)), true, '23:58 วันปิดรับ');
  assert.equal(open(BKK(2027, 3, 31, 23, 59, 59)), true, '23:59:59 วันปิดรับ');
  assert.equal(open(BKK(2027, 3, 31, 23, 59, 59) + 900), true, '23:59:59.9 วันปิดรับ (ยังเปิด — เดิมปิดตั้งแต่ .001)');
  assert.equal(open(BKK(2027, 4, 1, 0, 0, 1)), false, 'หลังเที่ยงคืน');
});

inZones('KBS-39 อายุกิจการนับตามปฏิทินกรุงเทพ (วันครบรอบ, ปี พ.ศ., 29 ก.พ.)', () => {
  const g = makeGas();
  const yrs = (iso, ref) => g.ctx.qaYearsBetween(iso, ref);
  // วันอ้างอิง = วันเปิดรับ (เที่ยงคืนกรุงเทพ) · ครบ 5 ปีพอดีในวันครบรอบ
  assert.equal(yrs('2022-03-01', BKK(2027, 3, 1)), 5);
  assert.equal(yrs('2565-03-01', BKK(2027, 3, 1)), 5, 'ปี พ.ศ.');
  assert.ok(yrs('2022-03-02', BKK(2027, 3, 1)) < 5, 'ขาดไป 1 วัน');
  assert.ok(yrs('2022-03-01', BKK(2027, 2, 28, 23, 59)) < 5, 'ก่อนวันครบรอบ 1 นาที');
  // 29 ก.พ. ครบรอบในปีที่ไม่มี 29 ก.พ. = 1 มี.ค.
  assert.ok(yrs('2024-02-29', BKK(2027, 2, 28)) < 3);
  assert.equal(yrs('2024-02-29', BKK(2027, 3, 1)), 3);
  assert.equal(yrs('', BKK(2027, 3, 1)), null);
  assert.equal(yrs('2024/01/01', BKK(2027, 3, 1)), null);
});

inZones('KBS-140 วันที่ภาษาไทยจากค่าตั้งค่าไม่เลื่อนวันตามเขตเวลา', () => {
  const g = makeGas();
  for (const v of ['2027-02-12', '12/02/2570', '12/2/2027']) assert.equal(g.ctx.thaiDateText_(v), '12 กุมภาพันธ์ 2570', v);
  for (const v of ['', null, '31/02/2570', 'กลางเดือน']) assert.equal(g.ctx.thaiDateText_(v), '', String(v));
});

inZones('KBS-39 วันอ้างอิงนับปี = วันเปิดรับ (เที่ยงคืนกรุงเทพ)', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  g.setSetting('openDate', '01/03/2570');
  g.ctx.settingsCache_ = null;
  assert.equal(g.ctx.refDateMs_(), BKK(2027, 3, 1));
});
