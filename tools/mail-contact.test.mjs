// KBS-159: อีเมลถึงผู้สมัครทุกฉบับมีบรรทัดผู้ติดต่อสอบถามท้ายอีเมล (รหัสเข้าสู่ระบบ · ขอเอกสารเพิ่มเติม — KBS-162 เลิกส่งอีเมลยืนยันการส่ง)
// ค่ามาจากแถว sampleContact (ว่าง = เบอร์ใน contactPhone) ต่อด้วย contactEmail ถ้ามี · ไม่มีค่าใดเลย = ไม่มีบรรทัดนี้
// ข้อมูลปลอมทั้งหมด — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const WHO = 'ผู้ประสานงานทดสอบ โทร. 000 000 0000';
const LINE = /\n\nสอบถามเพิ่มเติม: ผู้ประสานงานทดสอบ โทร\. 000 000 0000\n/;

function fresh() {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  return g;
}
/** ตั้งค่าแล้วล้างค่าที่จำไว้ใน execution เดิม */
function set(g, values) {
  Object.keys(values).forEach((k) => g.setSetting(k, values[k]));
  g.ctx.settingsCache_ = null;
}

test('บรรทัดผู้ติดต่อ: ใช้ sampleContact · ว่าง = เบอร์กลาง · ต่อด้วยอีเมลติดต่อ · ไม่มีค่าเลย = ไม่มีบรรทัด', () => {
  const g = fresh();
  const lines = () => { g.ctx.settingsCache_ = null; return Array.from(g.ctx.mailContactLines_()); };
  set(g, { sampleContact: WHO, contactPhone: '0 0000 0000', contactEmail: '' });
  assert.deepEqual(lines(), ['', 'สอบถามเพิ่มเติม: ' + WHO]);
  set(g, { contactEmail: 'ask@example.com' });
  assert.deepEqual(lines(), ['', 'สอบถามเพิ่มเติม: ' + WHO + ' หรืออีเมล ask@example.com']);
  set(g, { sampleContact: '  ', contactEmail: '' });
  assert.deepEqual(lines(), ['', 'สอบถามเพิ่มเติม: โทร. 0 0000 0000']);
  set(g, { contactPhone: '', contactEmail: 'ask@example.com' });
  assert.deepEqual(lines(), ['', 'สอบถามเพิ่มเติม: อีเมล ask@example.com']);
  set(g, { contactEmail: '' });
  assert.deepEqual(lines(), [], 'ไม่มีผู้ติดต่อ = ไม่เขียนว่า "ทีมงาน" ลอย ๆ');
});

test('อีเมลรหัสเข้าสู่ระบบ: มีบรรทัดผู้ติดต่อก่อนชื่อระบบ และรหัสยังอ่านได้', () => {
  const g = fresh();
  set(g, { sampleContact: WHO });
  g.call('apiRequestCode', 'new@applicant.com');
  const m = g.mails.at(-1);
  assert.equal(m.to, 'new@applicant.com');
  assert.match(m.body, LINE);
  assert.match(m.body, /\n {4}\d{6}\n/);
  assert.ok(m.body.indexOf('สอบถามเพิ่มเติม') > m.body.indexOf('อย่าส่งรหัสให้ผู้อื่น'), 'อยู่หลังคำเตือนเรื่องรหัส');
  assert.ok(m.body.trimEnd().split('\n').pop().indexOf('สอบถามเพิ่มเติม') < 0, 'บรรทัดสุดท้ายยังเป็นชื่อระบบ');
});

test('ส่งใบสมัคร (KBS-162): ไม่ส่งอีเมลถึงผู้สมัคร · อีเมลถึงผู้ดูแลไม่มีบรรทัดผู้ติดต่อของผู้สมัคร แต่มีประโยคผลิตภัณฑ์อายุสั้น', () => {
  const g = fresh();
  set(g, { sampleContact: WHO });
  const C = g.ctx;
  const send = (id) => C.notifySubmitted_({ id, email: 'owner@example.com', name: 'วิสาหกิจชุมชนทดสอบ', productName: 'สินค้าทดสอบ', fileCount: 3, province: 'นนทบุรี', json: '{}' },
    C.QA_AWARDS.product, { lo: 80, hi: 80 });
  send('QA70-P-0001');
  assert.deepEqual(g.mails.map((m) => m.to), [], 'ไม่ได้ตั้ง adminEmails = ไม่มีอีเมล');
  set(g, { adminEmails: 'admin1@x.com' });
  send('QA70-P-0002');
  assert.deepEqual(g.mails.map((m) => m.to), ['admin1@x.com']);
  const m = g.mails[0];
  assert.doesNotMatch(m.body, /สอบถามเพิ่มเติม/, 'บรรทัดนี้มีเฉพาะอีเมลถึงผู้สมัคร');
  assert.match(m.body, /\nผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อผู้ประสานงานทดสอบ โทร\. 000 000 0000\n/);
  assert.match(m.body, /\nอีเมลผู้สมัคร: owner@example\.com\nโฟลเดอร์ไฟล์: -\n/);
  assert.ok(m.body.indexOf('อีเมลผู้สมัคร:') > m.body.indexOf('ส่งถึง:'));
});

test('ระบบเจ้าหน้าที่: อีเมลขอเอกสารเพิ่มเติมถึงผู้สมัครมีบรรทัดผู้ติดต่อ · อีเมลรหัสของเจ้าหน้าที่ไม่มี', async () => {
  const END_DAY = '2026-12-18';
  const seed = seedState({ n: 120, seed: 2570, endDay: END_DAY });
  const app = seed.manifest.find((m) => m.status === 'submitted' && m.award === 'A');
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(JSON.stringify(seed.state)));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  set(g, { sampleContact: WHO });
  const login = (email) => {
    g.call('apiRequestCode', email);
    const m = g.mails.filter((x) => x.to === email).pop();
    assert.doesNotMatch(m.body, /สอบถามเพิ่มเติม/, 'อีเมลถึงเจ้าหน้าที่ไม่ใส่ผู้ติดต่อของผู้สมัคร');
    g.clock.advance(61 * 1000);
    return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
  };
  const admin = login('admin@example.com'), reviewer = login('reviewer@example.com');
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], 'reviewer@example.com', '');
  const open = g.call('apiReviewOpen', reviewer, app.id);
  const p = g.call('apiDocRequest', reviewer, app.id, { items: ['1.2'], message: 'ขอภาพถ่ายสถานที่ผลิตเพิ่มเติม', due: '2026-12-25' }, open.review.updatedAt, true);
  assert.match(p.body, LINE);
  assert.ok(p.body.indexOf('สอบถามเพิ่มเติม') < p.body.indexOf('อีเมลนี้ส่งจากระบบอัตโนมัติ'), 'อยู่ก่อนบรรทัดปิดท้าย');
  assert.equal(p.body.split('สอบถามเพิ่มเติม:').length, 2);
});
