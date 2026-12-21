// KBS-95 ข้อที่ Codex พบตอนรีวิวระบบเจ้าหน้าที่ (ฝั่งเซิร์ฟเวอร์): มอบหมายทับรายการที่หน้าจอบอกว่าจะข้าม · เรียงแถวระหว่างมอบหมาย
// · ย้ายคอลัมน์ในช่วงที่แคชหัวคอลัมน์ยังไม่หมดอายุแล้วคะแนนหาย · คะแนนประเมินตนเองเปลี่ยนตามวันที่เปิดดู
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18', REVIEWS = 'การให้คะแนน', WHO = 'reviewer@example.com';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted' && m.award === 'A');
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
async function setup(n = 1) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com'), reviewer = login(g, WHO);
  const ids = SENT.slice(0, n).map((m) => m.id);
  g.call('apiAssign', admin, ids.map((id) => ({ id, from: '' })), WHO, '');
  return { g, admin, reviewer, ids, rows: () => g.sheets.get(REVIEWS).rows, row: (id) => g.sheets.get(REVIEWS).rows.find((r) => String(r[0]).replace(/^'/, '') === id) };
}
const GATE = { '1.1': { pass: false, note: 'ไม่มีหนังสือรับรอง' } };
const stamp = (g, tok, id) => g.call('apiReviewOpen', tok, id).review.updatedAt;

test('มอบหมายหลายคำขอ: รายการที่สถานะเปลี่ยนไปจากที่หน้าจอแสดงต้องถูกข้าม คะแนนไม่หาย', async () => {
  const { g, admin, reviewer, ids, row } = await setup(2);
  const [a, b] = ids;
  let s = g.call('apiReviewSave', reviewer, a, { items: GATE }, stamp(g, reviewer, a));
  s = g.call('apiReviewSubmit', reviewer, a, s.review.updatedAt);
  g.call('apiReviewSave', reviewer, b, { items: GATE }, stamp(g, reviewer, b));
  const list = g.call('apiAssignList', admin).apps.filter((x) => ids.includes(x.id)); // หน้าจอ: a ส่งผลแล้ว (จะข้าม) b กำลังให้คะแนน
  // อีกคนปลดล็อก a แล้วกรรมการแก้คะแนน
  s = g.call('apiReviewUnlock', admin, a, 'แก้ผล', s.review.updatedAt);
  g.call('apiReviewSave', reviewer, a, { items: { '1.1': { pass: false, note: 'แก้ใหม่' } } }, s.review.updatedAt);
  const r = g.call('apiAssign', admin, list.map((x) => ({ id: x.id, from: x.reviewer, saw: x.status })), 'admin@example.com', 'เปลี่ยนคน');
  assert.deepEqual([...r.items].map((x) => x.id), [b]);
  assert.match(r.skipped[0].reason, /สถานะเปลี่ยน.*โหลดรายการใหม่/);
  assert.match(row(a).join('|'), /แก้ใหม่/, 'คะแนนของรายการที่ข้ามยังอยู่');
});

test('มีคนเรียงแถวในแท็บการให้คะแนนระหว่างมอบหมาย: ไม่เขียนทับคำขออื่น', async () => {
  const { g, admin, ids, rows } = await setup(4);
  const C = g.ctx, log = C.reviewLog_;
  let once = true;
  C.reviewLog_ = function (...args) { const r = log.apply(this, args); if (once) { once = false; const x = rows(); x.splice(1, x.length - 1, ...x.slice(1).reverse()); } return r; };
  const res = g.call('apiAssign', admin, ids.map((id) => ({ id, from: WHO })), 'admin@example.com', '');
  assert.equal(res.assigned, 4);
  assert.deepEqual(rows().slice(1).map((r) => String(r[0]).replace(/^'/, '')).sort(), [...ids].sort(), 'ทุกคำขอมี 1 แถว');
  assert.ok(rows().slice(1).every((r) => r.join('|').includes('admin@example.com')));
});

test('มีคนลบแถวระหว่างมอบหมาย: ข้ามคำขอนั้นพร้อมเหตุผล คำขออื่นมอบหมายต่อจนครบ', async () => {
  const { g, admin, ids, rows } = await setup(3);
  const C = g.ctx, log = C.reviewLog_;
  let once = true;
  C.reviewLog_ = function (...args) { const r = log.apply(this, args); if (once) { once = false; const x = rows(); x.splice(x.findIndex((y) => String(y[0]).replace(/^'/, '') === ids[1]), 1); } return r; };
  const res = g.call('apiAssign', admin, ids.map((id) => ({ id, from: WHO })), 'admin@example.com', '');
  assert.equal(res.assigned, 2);
  assert.match(res.skipped[0].reason, /แถวอาจถูกลบ/);
});

for (const what of ['ขอเอกสารเพิ่ม', 'บันทึกคะแนน', 'มอบหมายใหม่']) {
  test(`ย้ายคอลัมน์ในแท็บการให้คะแนนหลังเปิดหน้า แล้ว${what}: หยุดก่อนเขียน คะแนนเดิมไม่หาย`, async () => {
    const { g, admin, reviewer, ids: [id], rows, row } = await setup(1);
    const saved = g.call('apiReviewSave', reviewer, id, { items: GATE }, stamp(g, reviewer, id));
    const from = g.ctx.REVIEW_COLS.findIndex((c) => c[0] === 'items');
    rows().forEach((r) => r.splice(8, 0, r.splice(from, 1)[0]));
    const base = saved.review.updatedAt;
    throws(() => {
      if (what === 'ขอเอกสารเพิ่ม') g.call('apiDocRequest', reviewer, id, { items: ['2.1'], message: 'ขอเพิ่ม', due: '2026-12-25' }, base);
      else if (what === 'บันทึกคะแนน') g.call('apiReviewSave', reviewer, id, { items: { '1.2': { pass: true } } }, base);
      else g.call('apiAssign', admin, [{ id, from: WHO, saw: 'doing' }], 'admin@example.com', 'เปลี่ยนคน');
    }, /คอลัมน์/);
    assert.match(row(id).join('|'), /ไม่มีหนังสือรับรอง/);
  });
}

test('ไม่ได้ตั้งวันเปิดรับ: คะแนนประเมินตนเองคิดจากวันที่ส่งใบสมัคร ไม่เปลี่ยนตามวันที่เปิดดู', async () => {
  const { g, reviewer, ids: [id] } = await setup(1);
  g.setSetting('openDate', '');
  const read = () => { g.ctx.settingsCache_ = null; return JSON.stringify(g.call('apiReviewOpen', reviewer, id).self); };
  const C = g.ctx;
  const sh = g.sheets.get('ใบสมัคร'), head = sh.rows[0], r = sh.rows.find((x) => String(x[0]).replace(/^'/, '') === id);
  const j = C.APP_COLS.findIndex((c) => c[0] === 'json'), at = C.APP_COLS.findIndex((c) => c[0] === 'submittedAt');
  const data = JSON.parse(String(r[j]).replace(/^'/, ''));
  data.applicant.establishedDate = '2016-12-20'; // วันส่ง 17 ธ.ค. 2569 = ยังไม่ครบ 10 ปี
  r[j] = JSON.stringify(data); r[at] = '2026-12-17T10:00:00.000';
  assert.ok(head.length);
  const before = read();
  g.clock.advance(5 * 86400000); // เปิดดูหลังครบ 10 ปี
  const tok2 = login(g, WHO);
  g.ctx.settingsCache_ = null;
  assert.equal(JSON.stringify(g.call('apiReviewOpen', tok2, id).self), before);
});
