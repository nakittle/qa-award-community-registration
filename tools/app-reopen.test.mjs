// KBS-163: ผู้ดูแลเปิดให้ผู้สมัครแก้ใบสมัครที่ส่งแล้ว จากเมนู "จัดการคำขอ"
// เดิมต้องแก้ช่อง "สถานะ" ในแท็บใบสมัครเอง · ข้อมูลปลอมจาก tools/seed.mjs — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { makeGas } from './gas-fake.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const WHO = 'ผู้ประสานงานทดสอบ โทร. 000 000 0000';

async function staffGas() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  g.setSetting('sampleContact', WHO);
  g.setSetting('applicantUrl', 'https://example.com/apply');
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const cell = (g, id, label) => {
  const sh = g.sheets.get('ใบสมัคร');
  return sh.rows.find((r) => String(r[0]) === id)[sh.rows[0].indexOf(label)];
};
const logs = (g) => { const sh = g.sheets.get('ประวัติการให้คะแนน'); return sh ? sh.objects() : []; };

test('ผู้ดูแลเปิดให้แก้ไข: สถานะเป็นร่าง จดประวัติ ส่งอีเมลแจ้งผู้สมัคร · คำขอย้ายไปรายการ "รอส่งใหม่"', async () => {
  const g = await staffGas();
  const app = SENT[0], owner = cell(g, app.id, 'อีเมล'), sentAt = cell(g, app.id, 'ส่งเมื่อ');
  const admin = login(g, 'admin@example.com');
  g.mails.length = 0;
  const r = g.call('apiAppReopen', admin, app.id, '  ผู้สมัครแจ้งว่าแนบไฟล์ผิด  ');
  assert.deepEqual([r.id, r.mailed, r.mailError], [app.id, true, '']);
  assert.equal(cell(g, app.id, 'สถานะ'), 'ร่าง');
  assert.equal(cell(g, app.id, 'ส่งเมื่อ'), sentAt, 'เวลาที่ส่งครั้งแรกยังอยู่ แอปผู้สมัครใช้รู้ว่าเป็นใบที่เปิดให้แก้ไข');
  const log = logs(g).pop();
  assert.deepEqual([log['อีเมลผู้แก้'], log['บทบาท'], log['เลขคำขอ'], log['ข้อ'], log['ค่าเดิม'], log['ค่าใหม่'], log['เหตุผล']],
    ['admin@example.com', 'ผู้ดูแล', app.id, 'เปิดให้ผู้สมัครแก้ไข', 'ส่งแล้ว', 'ร่าง', 'ผู้สมัครแจ้งว่าแนบไฟล์ผิด']);
  assert.deepEqual(g.mails.map((m) => m.to), [owner], 'ยังไม่มีกรรมการ จึงแจ้งผู้สมัครคนเดียว');
  const m = g.mails[0];
  assert.match(m.subject, new RegExp('เปิดให้แก้ไขใบสมัคร ' + app.id));
  assert.match(m.body, /เหตุผล: ผู้สมัครแจ้งว่าแนบไฟล์ผิด/);
  assert.match(m.body, /กด "ส่งใบสมัคร" อีกครั้ง/);
  assert.match(m.body, /ถ้าไม่กดส่งอีกครั้ง ระบบจะถือว่ายังไม่ได้ส่งใบสมัคร/);
  assert.match(m.body, /\nhttps:\/\/example\.com\/apply\n/);
  assert.match(m.body, /\n\nสอบถามเพิ่มเติม: ผู้ประสานงานทดสอบ โทร\. 000 000 0000\n/, 'อีเมลถึงผู้สมัครมีผู้ติดต่อ (KBS-159)');
  assert.ok(m.html, 'ส่งผ่าน sendMail_ (KBS-162)');
  const d = g.call('apiAssignList', admin);
  assert.ok(!d.apps.some((a) => a.id === app.id), 'ไม่อยู่ในคำขอที่ส่งแล้ว');
  assert.deepEqual(d.reopened.map((a) => a.id), [app.id]);
  assert.deepEqual(Object.keys(d.reopened[0]).sort(), ['award', 'id', 'name', 'productName', 'province']);
  throws(() => g.call('apiAppReopen', admin, app.id, 'ซ้ำ'), /เปิดให้แก้ไขอยู่แล้ว/);
});

test('สิทธิ์และข้อมูลผิด: เฉพาะผู้ดูแล · ต้องมีเหตุผล · เลขคำขอต้องมีจริงและส่งแล้ว', async () => {
  const g = await staffGas();
  const app = SENT[0], draft = SEED.manifest.find((m) => m.status !== 'submitted');
  const admin = login(g, 'admin@example.com');
  for (const who of ['reviewer@example.com', 'viewer@example.com']) throws(() => g.call('apiAppReopen', login(g, who), app.id, 'x'), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiAppReopen', 'x', app.id, 'x'), /หมดเวลา/);
  for (const why of ['', '   ', null]) throws(() => g.call('apiAppReopen', admin, app.id, why), /กรุณาใส่เหตุผล/);
  throws(() => g.call('apiAppReopen', admin, 'QA70-A-9999', 'x'), /ไม่พบคำขอ/);
  throws(() => g.call('apiAppReopen', admin, '=1+1', 'x'), /เลขคำขอไม่ถูกต้อง/);
  if (draft) throws(() => g.call('apiAppReopen', admin, draft.id, 'x'), /ยังไม่ได้ส่ง|ไม่พบคำขอ/);
  assert.equal(cell(g, app.id, 'สถานะ'), 'ส่งแล้ว');
  assert.ok(!logs(g).some((l) => l['ข้อ'] === 'เปิดให้ผู้สมัครแก้ไข'), 'คำสั่งที่ถูกปฏิเสธไม่จดประวัติ');
});

test('กันพลาด: ปิดรับสมัครแล้ว · ส่งผลคะแนนแล้ว · รอเอกสารเพิ่มเติม เปิดให้แก้ไขไม่ได้', async () => {
  const g = await staffGas();
  const [a, b] = SENT.filter((m) => m.award === 'A');
  const admin = login(g, 'admin@example.com'), reviewer = login(g, 'reviewer@example.com');
  g.call('apiAssign', admin, [{ id: a.id, from: '' }, { id: b.id, from: '' }], 'reviewer@example.com', '');
  // รอเอกสารเพิ่มเติม
  const open = g.call('apiReviewOpen', reviewer, a.id);
  g.call('apiDocRequest', reviewer, a.id, { items: ['1.2'], message: 'ขอภาพเพิ่ม', due: '2026-12-25' }, open.review.updatedAt);
  throws(() => g.call('apiAppReopen', admin, a.id, 'x'), /กำลังรอเอกสารเพิ่มเติม/);
  // ส่งผลคะแนนแล้ว
  const sh = g.sheets.get('การให้คะแนน'), iStatus = sh.rows[0].indexOf('สถานะ');
  sh.rows.find((r) => String(r[0]).replace(/^'/, '') === b.id)[iStatus] = 'ส่งผลแล้ว';
  throws(() => g.call('apiAppReopen', admin, b.id, 'x'), /ส่งผลคะแนนแล้ว ต้องปลดล็อกผลคะแนนก่อน/);
  // ปิดรับสมัครแล้ว: ผู้สมัครจะกดส่งใหม่ไม่ได้
  const c = SENT.find((m) => m.id !== a.id && m.id !== b.id);
  g.setSetting('closeDate', '2026-12-01');
  throws(() => g.call('apiAppReopen', admin, c.id, 'x'), /เปิดให้แก้ไขไม่ได้: หมดเขตรับสมัครแล้ว/);
  g.setSetting('closeDate', '2027-02-12');
  g.setSetting('isOpen', 'FALSE');
  throws(() => g.call('apiAppReopen', admin, c.id, 'x'), /เปิดให้แก้ไขไม่ได้: ขณะนี้ปิดรับสมัคร/);
  for (const m of [a, b, c]) assert.equal(cell(g, m.id, 'สถานะ'), 'ส่งแล้ว');
});

test('มีกรรมการแล้ว: กรรมการได้อีเมล งานหายจาก "งานของฉัน" ชั่วคราว · ผู้สมัครส่งใหม่แล้วกลับมาพร้อมคะแนนเดิม', async () => {
  const g = await staffGas();
  const app = SENT.find((m) => m.award === 'A'), owner = cell(g, app.id, 'อีเมล');
  const admin = login(g, 'admin@example.com'), reviewer = login(g, 'reviewer@example.com');
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], 'reviewer@example.com', '');
  const first = g.call('apiReviewOpen', reviewer, app.id);
  g.call('apiReviewSave', reviewer, app.id, { items: { 1.1: { pass: true, note: 'ตรวจแล้ว' } } }, first.review.updatedAt); // คะแนนที่ต้องกลับมาหลังส่งใหม่
  assert.deepEqual(g.call('apiMyWork', reviewer).items.map((x) => [x.id, x.status]), [[app.id, 'doing']]);
  g.mails.length = 0;
  const r = g.call('apiAppReopen', admin, app.id, 'แก้ชื่อผลิตภัณฑ์');
  assert.equal(r.reviewerMailError, '');
  assert.deepEqual(g.mails.map((m) => m.to).sort(), [owner, 'reviewer@example.com'].sort());
  const rm = g.mails.find((m) => m.to === 'reviewer@example.com');
  assert.match(rm.subject, new RegExp('เปิดให้ผู้สมัครแก้ไข คำขอ ' + app.id));
  assert.match(rm.body, /เหตุผล: แก้ชื่อผลิตภัณฑ์/);
  assert.doesNotMatch(rm.body, /สอบถามเพิ่มเติม/, 'อีเมลถึงเจ้าหน้าที่ไม่ใส่ผู้ติดต่อของผู้สมัคร');
  assert.deepEqual(g.call('apiMyWork', reviewer).items, [], 'ระหว่างเป็นร่าง กรรมการไม่เห็นคำขอ');
  const act = g.call('apiProgressDashboard', admin).activity[0];
  assert.deepEqual([act.what, act.appId], ['เปิดให้ผู้สมัครแก้ไข', app.id], 'ความเคลื่อนไหวล่าสุดบอกว่าเปิดให้แก้ไข ไม่ใช่ "แก้ข้อ"');
  throws(() => g.call('apiReviewOpen', reviewer, app.id), /ไม่พบคำขอ .* ที่ส่งแล้ว/);
  // ผู้สมัครส่งใหม่ (แอปผู้สมัครเขียนสถานะกลับ) → งานกลับมาที่กรรมการคนเดิม
  const sh = g.sheets.get('ใบสมัคร');
  sh.rows.find((x) => String(x[0]) === app.id)[sh.rows[0].indexOf('สถานะ')] = 'ส่งแล้ว';
  assert.deepEqual(g.call('apiMyWork', reviewer).items.map((x) => [x.id, x.status]), [[app.id, 'doing']]);
  assert.deepEqual(g.call('apiReviewOpen', reviewer, app.id).review.items['1.1'], { pass: true, note: 'ตรวจแล้ว' }, 'คะแนนที่ให้ไว้ก่อนเปิดแก้ไขยังอยู่');
  assert.deepEqual(g.call('apiAssignList', admin).reopened, []);
});

test('แอปผู้สมัคร: ใบที่เปิดให้แก้ไข แก้ได้ ส่งใหม่ได้ด้วยเลขคำขอเดิม และลบเองไม่ได้', () => {
  const g = makeGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.ctx.settingsCache_ = null;
  const app = SENT[0], sh = g.sheets.get('ใบสมัคร'), row = sh.rows.find((x) => String(x[0]) === app.id);
  const owner = row[sh.rows[0].indexOf('อีเมล')];
  row[sh.rows[0].indexOf('สถานะ')] = 'ร่าง'; // สิ่งที่ apiAppReopen ทำ
  const tok = g.ctx.createSession_(owner, true).token;
  const mine = g.call('apiLogin', tok).apps.find((x) => x.id === app.id);
  assert.equal(mine.status, 'ร่าง');
  assert.ok(mine.submittedAt, 'หน้าเว็บรู้ว่าเคยส่งแล้ว จึงขึ้นแถบเตือนและไม่มีปุ่มลบ');
  throws(() => g.call('apiDeleteApp', tok, app.id), /เคยส่งแล้ว ลบเองไม่ได้/);
  const cur = g.call('apiGetApp', tok, app.id);
  const saved = g.call('apiSaveApp', tok, app.id, cur.data, cur.updatedAt);
  assert.ok(saved.updatedAt, 'แก้ไขและบันทึกได้');
  // ส่งใหม่จริง: เลขคำขอเดิม สถานะกลับเป็นส่งแล้ว เวลาส่งครั้งแรกยังอยู่ และไม่มีแถวใหม่
  const count = sh.rows.length, sentAt = String(row[sh.rows[0].indexOf('วันที่ส่ง')] || mine.submittedAt);
  g.call('apiSubmit', tok, app.id, Object.assign({}, cur.data, { consent: true, sampleAck: true }), saved.updatedAt);
  const again = g.call('apiLogin', tok).apps.find((x) => x.id === app.id);
  assert.equal(again.status, 'ส่งแล้ว');
  assert.equal(sh.rows.length, count, 'ไม่มีใบสมัครใหม่เพิ่ม');
  assert.ok(again.submittedAt && sentAt, 'ยังมีเวลาส่ง');
});
