// ทดสอบระบบเจ้าหน้าที่ ระยะ 2.1 (KBS-47): แท็บการให้คะแนน + ผู้ดูแลมอบหมายงาน + งานของฉัน
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const M = SEED.manifest;
const SENT = M.filter((m) => m.status === 'submitted');
const DRAFT = M.filter((m) => m.status !== 'submitted');
const sentOf = (code) => SENT.filter((m) => m.award === code);

async function staffGas(opts = {}) {
  const g = await makeStaffGas({ fakeClock: true, ...opts });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  // กรรมการเพิ่ม 2 คน: ดูแลเฉพาะ P/E และไม่ระบุประเภท (= ทุกประเภท)
  const sh = g.sheets.get('เจ้าหน้าที่');
  sh.rows.push(['pe@example.com', 'ทดสอบ กรรมการ PE', 'กรรมการ', 'P, E', 'TRUE', '']);
  sh.rows.push(['any@example.com', 'ทดสอบ กรรมการ ทุกประเภท', 'reviewer', '', 'TRUE', '']);
  sh.rows.push(['off@example.com', 'ทดสอบ กรรมการ ปิดใช้งาน', 'reviewer', 'A,B,P,E', 'FALSE', '']);
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const rows = (g, tab) => { const sh = g.sheets.get(tab); return sh ? sh.rows.slice(1) : []; };
const head = (g, tab) => g.sheets.get(tab).rows[0];
const col = (g, tab, label) => head(g, tab).indexOf(label);
const pick = (list, n) => list.slice(0, n).map((m) => ({ id: m.id, from: '' }));
/** ชื่อ ที่อยู่ เบอร์ อีเมลของผู้สมัครทุกราย — ห้ามอยู่บนหน้าเว็บหรือในอีเมลถึงกรรมการ */
function applicantValues(g) {
  const apps = g.sheets.get('ใบสมัคร'), H = apps.rows[0];
  return ['ชื่อสถานประกอบการ', 'ที่ตั้งสถานที่ผลิต', 'โทรศัพท์', 'อีเมล', 'ผู้ประสานงาน', 'ประธาน/ผู้รับอนุญาต']
    .flatMap((h) => apps.rows.slice(1).map((row) => String(row[H.indexOf(h)]).replace(/^'/, ''))).filter((v) => v.length > 3);
}
/** เรียก fn แล้วคืน {r: ผลลัพธ์, mails: อีเมลที่ส่งระหว่างนั้น} */
function mailed(g, fn) {
  const n = g.mails.length, r = fn();
  return { r, mails: g.mails.slice(n) };
}

test('แท็บใหม่ 3 แท็บ: สร้างเองเมื่อใช้ครั้งแรก หัวคอลัมน์ตามแผน · setupStaff สร้างให้ด้วยและรันซ้ำไม่ลบข้อมูล', async () => {
  const g = await staffGas({ activeUser: 'owner@example.com', effectiveUser: 'owner@example.com' });
  assert.equal(g.sheets.has('การให้คะแนน'), false);
  const admin = login(g, 'admin@example.com');
  g.call('apiAssignList', admin);
  assert.deepEqual(head(g, 'การให้คะแนน').slice(0, 5), ['เลขคำขอ', 'อีเมลกรรมการ', 'มอบหมายเมื่อ', 'มอบหมายโดย', 'สถานะ']);
  assert.ok(head(g, 'การให้คะแนน').includes('คะแนนรายข้อ (JSON)'));
  assert.ok(head(g, 'การให้คะแนน').includes('updatedAt'));
  assert.deepEqual(head(g, 'ประวัติการให้คะแนน'), ['เวลา', 'อีเมลผู้แก้', 'บทบาท', 'เลขคำขอ', 'ข้อ', 'ค่าเดิม', 'ค่าใหม่', 'เหตุผล']);
  assert.deepEqual(head(g, 'ขอเอกสารเพิ่ม'), ['เลขคำขอ', 'ขอโดย', 'ขอเมื่อ', 'ข้อที่ขอ', 'ข้อความถึงผู้สมัคร', 'กำหนดส่ง', 'ผู้สมัครส่งกลับเมื่อ', 'สถานะ']);

  g.call('apiAssign', admin, pick(sentOf('A'), 1), 'reviewer@example.com', '');
  g.call('setupStaff');
  assert.equal(rows(g, 'การให้คะแนน').length, 1, 'รันซ้ำไม่ลบงานที่มอบหมายแล้ว');
});

test('รายการมอบหมาย: เฉพาะผู้ดูแล · เฉพาะคำขอที่ส่งแล้ว · ไม่มีชื่อ/ที่อยู่/เบอร์/อีเมลผู้สมัคร', async () => {
  const g = await staffGas();
  for (const who of ['reviewer@example.com', 'viewer@example.com']) {
    throws(() => g.call('apiAssignList', login(g, who)), /ไม่มีสิทธิ์/);
  }
  throws(() => g.call('apiAssignList', 'f'.repeat(64)), /หมดเวลาเข้าระบบ/);
  const r = g.call('apiAssignList', login(g, 'admin@example.com'));
  assert.equal(r.apps.length, SENT.length);
  assert.deepEqual(r.apps.map((a) => a.id).sort(), SENT.map((m) => m.id).sort());
  const allowed = ['id', 'award', 'product', 'province', 'region', 'sent', 'reviewer', 'status', 'assignedAt'];
  for (const a of r.apps) for (const k of Object.keys(a)) assert.ok(allowed.includes(k), 'คีย์ที่ไม่ควรส่ง: ' + k);
  assert.deepEqual(Object.keys(r.apps[0]).sort(), allowed.slice().sort());
  // ไม่มีข้อมูลผู้สมัครหลุดไปหน้าเว็บ
  const out = JSON.stringify(r);
  for (const v of applicantValues(g)) assert.equal(out.includes(v), false, 'ข้อมูลผู้สมัครหลุด: ' + v);
  // รายชื่อกรรมการ: เฉพาะบทบาทกรรมการ บอกว่าดูแลประเภทไหน ใช้งานอยู่ไหม และมีงานกี่รายการ
  assert.deepEqual(r.reviewers.map((x) => x.email).sort(), ['any@example.com', 'off@example.com', 'pe@example.com', 'reviewer@example.com']);
  const pe = r.reviewers.find((x) => x.email === 'pe@example.com');
  assert.deepEqual(pe, { email: 'pe@example.com', name: 'ทดสอบ กรรมการ PE', awards: ['P', 'E'], active: true, load: 0 });
  assert.equal(r.reviewers.find((x) => x.email === 'off@example.com').active, false);
  assert.ok(r.apps.every((a) => a.status === 'none' && a.reviewer === ''));
});

test('มอบหมาย: กรรมการต้องดูแลประเภทรางวัลนั้น (ว่าง = ทุกประเภท) · ร่าง/ไม่มีคำขอ/กรรมการปิดใช้งาน ถูกปฏิเสธ', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A'), p = sentOf('P');
  let r = g.call('apiAssign', admin, [...pick(a, 2), ...pick(p, 1)], 'reviewer@example.com', '');
  assert.equal(r.assigned, 2);
  assert.deepEqual(r.skipped, [{ id: p[0].id, reason: 'กรรมการคนนี้ไม่ได้ดูแลประเภท P' }]);
  r = g.call('apiAssign', admin, [{ id: p[0].id, from: '' }, { id: DRAFT[0].id, from: '' }, { id: 'QA70-A-9999', from: '' }], 'any@example.com', '');
  assert.equal(r.assigned, 1);
  assert.deepEqual(r.skipped.map((s) => s.reason), ['ยังไม่ได้ส่งใบสมัคร', 'ไม่พบคำขอ']);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'off@example.com', ''), /ไม่พบกรรมการ|ปิดใช้งาน/);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'viewer@example.com', ''), /ไม่พบกรรมการ/);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'nobody@example.com', ''), /ไม่พบกรรมการ/);
  throws(() => g.call('apiAssign', admin, [], 'reviewer@example.com', ''), /เลือกคำขอ/);
  throws(() => g.call('apiAssign', login(g, 'reviewer@example.com'), pick(a.slice(2), 1), 'reviewer@example.com', ''), /ไม่มีสิทธิ์/);

  const tab = rows(g, 'การให้คะแนน');
  assert.equal(tab.length, 3);
  const st = col(g, 'การให้คะแนน', 'สถานะ'), by = col(g, 'การให้คะแนน', 'มอบหมายโดย');
  assert.ok(tab.every((row) => row[st] === 'ยังไม่เริ่ม' && row[by] === 'admin@example.com'));
  const log = rows(g, 'ประวัติการให้คะแนน');
  assert.equal(log.length, 3, 'บันทึกประวัติทุกการมอบหมาย');
  assert.deepEqual(log[0].slice(1, 7), ['admin@example.com', 'ผู้ดูแล', a[0].id, 'กรรมการ', '', 'reviewer@example.com']);

  const list = g.call('apiAssignList', admin);
  const mine = list.apps.find((x) => x.id === a[0].id);
  assert.equal(mine.reviewer, 'reviewer@example.com');
  assert.equal(mine.status, 'todo');
  assert.equal(mine.assignedAt, END_DAY);
  assert.equal(list.reviewers.find((x) => x.email === 'reviewer@example.com').load, 2);
});

test('เปลี่ยนกรรมการ: ต้องตรงกับที่ผู้ดูแลเห็น (กันมอบหมายทับกัน) · กำลังให้คะแนนต้องใส่เหตุผล · ส่งผลแล้วเปลี่ยนไม่ได้', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.call('apiAssign', admin, pick(a, 3), 'reviewer@example.com', '');
  // อีกหน้าจอยังเห็นว่า "ยังไม่มอบหมาย" → ไม่เขียนทับ
  let r = g.call('apiAssign', admin, pick(a, 1), 'any@example.com', '');
  assert.deepEqual(r.skipped, [{ id: a[0].id, reason: 'มีการมอบหมายจากหน้าจออื่นแล้ว กรุณาโหลดรายการใหม่' }]);
  // ยังไม่เริ่ม → เปลี่ยนได้ไม่ต้องมีเหตุผล
  r = g.call('apiAssign', admin, [{ id: a[0].id, from: 'reviewer@example.com' }], 'any@example.com', '');
  assert.equal(r.assigned, 1);
  // มอบหมายซ้ำคนเดิม = ไม่เปลี่ยนอะไร และบอกเหตุผล (KBS-79)
  const before = rows(g, 'ประวัติการให้คะแนน').length;
  r = g.call('apiAssign', admin, [{ id: a[0].id, from: 'any@example.com' }], 'any@example.com', '');
  assert.equal(r.assigned, 0);
  assert.deepEqual(r.skipped, [{ id: a[0].id, reason: 'มอบหมายให้กรรมการคนนี้อยู่แล้ว' }]);
  assert.equal(rows(g, 'ประวัติการให้คะแนน').length, before);

  const tab = g.sheets.get('การให้คะแนน');
  const H = tab.rows[0], st = H.indexOf('สถานะ'), items = H.indexOf('คะแนนรายข้อ (JSON)'), started = H.indexOf('เริ่มเมื่อ');
  const rowOf = (id) => tab.rows.find((x) => String(x[0]).replace(/^'/, '') === id);
  rowOf(a[1].id)[st] = 'กำลังให้คะแนน';
  rowOf(a[1].id)[items] = '{"1.1":{"pass":true}}';
  rowOf(a[1].id)[started] = '2026-12-17T09:00:00';
  rowOf(a[2].id)[st] = 'ส่งผลแล้ว';
  throws(() => g.call('apiAssign', admin, [{ id: a[1].id, from: 'reviewer@example.com' }], 'any@example.com', ''), /เหตุผล/);
  r = g.call('apiAssign', admin, [{ id: a[1].id, from: 'reviewer@example.com' }, { id: a[2].id, from: 'reviewer@example.com' }], 'any@example.com', 'กรรมการเดิมมีส่วนได้เสีย');
  assert.equal(r.assigned, 1);
  assert.equal(g.mails.at(-1).to, 'any@example.com');
  assert.doesNotMatch(g.mails.at(-1).body, /กรรมการเดิม|reviewer@example\.com/, 'เหตุผลที่เปลี่ยนและชื่อกรรมการคนเดิมไม่อยู่ในอีเมลถึงคนใหม่ (KBS-80)');
  assert.deepEqual(r.skipped, [{ id: a[2].id, reason: 'ส่งผลคะแนนแล้ว เปลี่ยนกรรมการไม่ได้' }]);
  // กรรมการใหม่เริ่มใหม่ ร่างเดิมเก็บไว้ในประวัติ
  assert.equal(rowOf(a[1].id)[st], 'ยังไม่เริ่ม');
  assert.equal(rowOf(a[1].id)[items], '');
  assert.equal(rowOf(a[1].id)[started], '');
  const log = rows(g, 'ประวัติการให้คะแนน');
  const last = log.slice(-2);
  assert.deepEqual(last[0].slice(3, 8).map((v) => String(v).replace(/^'/, '')), [a[1].id, 'กรรมการ', 'reviewer@example.com', 'any@example.com', 'กรรมการเดิมมีส่วนได้เสีย']);
  assert.deepEqual(last[1].slice(3, 6).map((v) => String(v).replace(/^'/, '')), [a[1].id, 'ร่างคะแนนของกรรมการเดิม', '{"1.1":{"pass":true}}']);
});

/* ---------------- อีเมลถึงกรรมการเมื่อได้งาน (KBS-80) ---------------- */

test('มอบหมายแล้วอีเมลถึงกรรมการ 1 ฉบับต่อครั้ง: ครบทุกคำขอที่ได้ วันครบกำหนด ลิงก์ · ไม่มีข้อมูลผู้สมัคร · ส่งหลังปลดล็อก (KBS-80)', async () => {
  const g = await staffGas();
  const url = 'https://script.google.com/macros/s/STAFF/exec';
  g.setSetting('staffUrl', url);
  g.setSetting('reviewDueDate', '28/02/2570');
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A'), p = sentOf('P');
  let { r, mails } = mailed(g, () => g.call('apiAssign', admin, [...pick(a, 2), ...pick(p, 1)], 'reviewer@example.com', ''));
  assert.deepEqual([r.assigned, r.mailed, r.mailError], [2, true, '']);
  assert.deepEqual(mails.map((m) => m.to), ['reviewer@example.com'], 'รวมทุกคำขอในฉบับเดียว');
  const m = mails[0];
  assert.equal(m.lockHeld, false, 'ส่งอีเมลหลังปลดล็อก');
  assert.match(m.subject, /มอบหมายงานให้คะแนน 2 คำขอ$/);
  assert.match(m.body, /^เรียน ทดสอบ กรรมการ/);
  for (const x of a.slice(0, 2)) assert.ok(m.body.includes('- ' + x.id + ' ' + g.ctx.QA_AWARDS.annual.title), 'ต้องมีเลขคำขอและประเภทรางวัล: ' + m.body);
  assert.equal(m.body.includes(p[0].id), false, 'คำขอที่ข้ามต้องไม่อยู่ในอีเมล');
  assert.match(m.body, /ครบกำหนดส่งผลคะแนน: 28 กุมภาพันธ์ 2570/);
  assert.ok(m.body.includes(url));
  assert.match(m.body, /"งานของฉัน"/);
  assert.match(m.body, /"มีส่วนได้เสีย \/ ขอถอนตัว"/, 'บอกวิธีขอถอนตัว');
  for (const v of applicantValues(g)) assert.equal((m.subject + m.body).includes(v), false, 'ข้อมูลผู้สมัครหลุดในอีเมล: ' + v);

  // คำขอเดียว: เลขคำขออยู่ในหัวเรื่อง
  ({ r, mails } = mailed(g, () => g.call('apiAssign', admin, [{ id: a[2].id, from: '' }], 'any@example.com', '')));
  assert.deepEqual(mails.map((x) => x.to), ['any@example.com']);
  assert.ok(mails[0].subject.endsWith('มอบหมายงานให้คะแนน คำขอ ' + a[2].id), mails[0].subject);

  // ไม่มีรายการไหนมอบหมายได้ = ไม่ส่งอีเมล
  ({ r, mails } = mailed(g, () => g.call('apiAssign', admin, [{ id: a[2].id, from: 'any@example.com' }], 'any@example.com', '')));
  assert.deepEqual([r.assigned, r.mailed, r.mailError, mails.length], [0, false, '', 0]);
});

test('อีเมลถึงกรรมการ: ยังไม่ตั้งลิงก์หรือวันครบกำหนด → ไม่มีบรรทัดนั้น และบอกให้เข้าระบบด้วยอีเมลนี้ (KBS-80)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const { mails } = mailed(g, () => g.call('apiAssign', admin, pick(sentOf('A'), 1), 'reviewer@example.com', ''));
  assert.match(mails[0].body, /เข้าระบบเจ้าหน้าที่ด้วยอีเมลนี้/);
  assert.doesNotMatch(mails[0].body, /ครบกำหนด|https?:|undefined|null|NaN/);
});

test('ส่งอีเมลถึงกรรมการไม่ได้: งานยังมอบหมายแล้ว และบอกสาเหตุให้ผู้ดูแลแจ้งเอง (KBS-80)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.ctx.MailApp.getRemainingDailyQuota = () => 0;
  let { r, mails } = mailed(g, () => g.call('apiAssign', admin, pick(a, 1), 'reviewer@example.com', ''));
  assert.deepEqual([r.assigned, r.mailed, mails.length], [1, false, 0]);
  assert.match(r.mailError, /ส่งอีเมลแจ้งกรรมการไม่สำเร็จ.*โควตาอีเมลวันนี้หมด.*แจ้งกรรมการเอง/);
  g.ctx.MailApp.getRemainingDailyQuota = () => 100;
  g.ctx.MailApp.sendEmail = () => { throw new Error('Service invoked too many times for one day: email.'); };
  r = g.call('apiAssign', admin, [{ id: a[1].id, from: '' }], 'reviewer@example.com', '');
  assert.deepEqual([r.assigned, r.mailed], [1, false]);
  assert.match(r.mailError, /แจ้งกรรมการเอง/);
  assert.equal(g.call('apiAssignList', admin).apps.filter((x) => x.reviewer === 'reviewer@example.com').length, 2);
});

/** คำขอ A 1 รายการที่กรรมการให้คะแนนไป 1 ข้อแล้วขอถอนตัว → ฟังก์ชันช่วยของสถานการณ์นี้ */
async function withdrawn(prepare) {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com'), rev = login(g, 'reviewer@example.com');
  const id = sentOf('A')[0].id, REV = 'reviewer@example.com';
  g.call('apiAssign', admin, [{ id, from: '' }], REV, '');
  const open = () => g.call('apiReviewOpen', rev, id);
  const assign = (email, more) => g.call('apiAssign', admin, [{ id, from: listed().reviewer, ...more }], email, '');
  const listed = () => g.call('apiAssignList', admin).apps.find((x) => x.id === id);
  if (prepare) prepare({ g, rev, id, open });
  g.call('apiReviewWithdraw', rev, id, 'กดผิด', open().review.updatedAt);
  return { g, admin, rev, id, REV, open, assign, listed };
}
const scoreOne = ({ g, rev, id, open }) => g.call('apiReviewSave', rev, id, { items: { 1.1: { pass: true } } }, open().review.updatedAt);

test('มอบหมายคืนให้กรรมการที่เพิ่งขอถอนตัว: ไม่ยืนยัน = ข้ามพร้อมเหตุผล · ยืนยันแล้วทำต่อจากคะแนนเดิม (KBS-79)', async () => {
  const { g, id, REV, rev, open, assign, listed } = await withdrawn(scoreOne);
  assert.deepEqual(listed().withdrew, [REV], 'รายการบอกหน้าเว็บว่าใครขอถอนตัวไว้');
  const day = listed().assignedAt, base = open().review.updatedAt;
  let r = assign(REV);
  assert.equal(r.assigned, 0);
  assert.equal(r.skipped[0].id, id);
  assert.match(r.skipped[0].reason, /ขอถอนตัวจากคำขอนี้แล้ว/);
  assert.equal(listed().status, 'withdraw');

  let mails;
  ({ r, mails } = mailed(g, () => assign(REV, { again: true })));
  assert.equal(r.assigned, 1);
  assert.deepEqual(r.items, [{ id, status: 'doing' }], 'บอกสถานะใหม่ให้หน้าเว็บเปลี่ยนตารางได้ทันที');
  assert.deepEqual(mails.map((m) => m.to), [REV]);
  assert.match(mails[0].body, new RegExp(id + '.*มอบหมายคืน.*คะแนนที่ให้ไว้ยังอยู่'), 'อีเมลบอกว่าได้งานเดิมคืน (KBS-80)');
  const now = open();
  assert.equal(now.review.status, 'doing');
  assert.equal(now.canEdit, true);
  assert.deepEqual(now.review.items, { 1.1: { pass: true } }, 'คะแนนที่ให้ไว้ยังอยู่');
  assert.equal(listed().assignedAt, day);
  assert.equal('withdrew' in listed(), false, 'มอบหมายคืนแล้วไม่ต้องเตือนอีก');
  assert.notEqual(now.review.updatedAt, base, 'หน้าจอที่เปิดค้างไว้ต้องรู้ว่าข้อมูลเปลี่ยน');
  g.call('apiReviewSave', rev, id, { items: { 1.2: { pass: true } } }, now.review.updatedAt);
  const last = rows(g, 'ประวัติการให้คะแนน').pop().map((v) => String(v).replace(/^'/, ''));
  assert.deepEqual(last.slice(1, 8), ['admin@example.com', 'ผู้ดูแล', id, 'กรรมการ', REV, REV, 'มอบหมายคืนหลังขอถอนตัว']);
});

test('มอบหมายคืน: ยังไม่เริ่มให้คะแนน → ยังไม่เริ่ม · ยังรอเอกสารจากผู้สมัคร → รอเอกสารเพิ่ม (KBS-79)', async () => {
  const fresh = await withdrawn();
  assert.deepEqual(fresh.assign(fresh.REV, { again: true }).items, [{ id: fresh.id, status: 'todo' }]);
  const ask = ({ g, rev, id, open }) => g.call('apiDocRequest', rev, id, { items: ['1.1'], message: 'ขอเอกสาร', due: '2026-12-25' }, open().review.updatedAt);
  const asked = await withdrawn(ask);
  assert.deepEqual(asked.assign(asked.REV, { again: true }).items, [{ id: asked.id, status: 'waiting' }]);
  assert.equal(asked.open().review.status, 'waiting');
});

test('กรรมการที่เคยขอถอนตัว: คำขออยู่กับคนอื่นแล้ว มอบหมายกลับก็ต้องยืนยัน และเริ่มให้คะแนนใหม่ (KBS-79)', async () => {
  const { id, REV, open, assign, listed } = await withdrawn(scoreOne);
  assert.deepEqual(assign('any@example.com').items, [{ id, status: 'todo' }], 'คนที่ไม่เคยถอนตัวไม่ต้องยืนยัน');
  assert.deepEqual(listed().withdrew, [REV]);
  const r = assign(REV);
  assert.equal(r.assigned, 0);
  assert.match(r.skipped[0].reason, /ขอถอนตัวจากคำขอนี้แล้ว/);
  assert.equal(listed().reviewer, 'any@example.com');
  assert.deepEqual(assign(REV, { again: true }).items, [{ id, status: 'todo' }]);
  assert.deepEqual(open().review.items, {});
  assert.equal('withdrew' in listed(), false);
});

test('งานของฉัน: กรรมการเห็นเฉพาะงานของตัวเอง · ไม่มีข้อมูลผู้สมัคร · วันครบกำหนดจากแท็บตั้งค่า (ไม่ตั้ง = ไม่แสดง)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A'), b = sentOf('B');
  g.call('apiAssign', admin, [...pick(a, 2), ...pick(b, 1)], 'reviewer@example.com', '');
  g.call('apiAssign', admin, pick(a.slice(2), 1), 'any@example.com', '');
  const rev = login(g, 'reviewer@example.com');
  let r = g.call('apiMyWork', rev);
  assert.deepEqual(r.items.map((x) => x.id).sort(), [a[0].id, a[1].id, b[0].id].sort());
  const allowed = ['id', 'award', 'product', 'status', 'assignedAt', 'startedAt', 'submittedAt', 'checked', 'total'];
  for (const it of r.items) assert.deepEqual(Object.keys(it).sort(), allowed.slice().sort());
  const it = r.items.find((x) => x.id === a[0].id);
  assert.equal(it.status, 'todo');
  assert.equal(it.award, 'A');
  assert.equal(it.checked, 0);
  assert.ok(it.total > 10, 'จำนวนข้อทั้งหมดของรางวัล (คุณสมบัติ + ข้อคะแนน)');
  assert.equal(r.due, null);
  assert.equal(r.daysLeft, null);
  assert.equal(r.dueInvalid, false);
  assert.deepEqual(g.call('apiMyWork', login(g, 'pe@example.com')).items, []);
  throws(() => g.call('apiMyWork', login(g, 'viewer@example.com')), /ไม่มีสิทธิ์/);

  g.setSetting('reviewDueDate', '2026-12-25');
  r = g.call('apiMyWork', rev);
  assert.equal(r.due, '2026-12-25');
  assert.equal(r.daysLeft, 7);
  g.setSetting('reviewDueDate', '31/02/2570');
  r = g.call('apiMyWork', rev);
  assert.equal(r.due, null);
  assert.equal(r.dueInvalid, true);

  // ถูกเปลี่ยนเป็นคนอื่น → หายจากงานของฉัน
  g.call('apiAssign', admin, [{ id: a[0].id, from: 'reviewer@example.com' }], 'any@example.com', '');
  assert.equal(g.call('apiMyWork', rev).items.some((x) => x.id === a[0].id), false);
  // ไม่มี Date หลุดไปหน้าเว็บ (fake โยน error ให้อยู่แล้ว) และไม่มีอีเมล/ชื่อผู้สมัคร
  const out = JSON.stringify(g.call('apiMyWork', rev));
  assert.equal(/@/.test(out), false);
});

test('แถวในแท็บการให้คะแนนที่แปลก (ผู้ดูแลพิมพ์เอง/เลขคำขอซ้ำ/สถานะผิด) ไม่ทำให้หน้าพัง', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.call('apiAssign', admin, pick(a, 1), 'reviewer@example.com', '');
  const tab = g.sheets.get('การให้คะแนน');
  tab.rows.push(['', 'reviewer@example.com', '', '', 'ยังไม่เริ่ม']);
  tab.rows.push([a[1].id, 'REVIEWER@example.com ', new Date('2026-12-01T03:00:00Z'), '', 'อะไรก็ไม่รู้', '', '', '', '', '', '', '{bad json']);
  const list = g.call('apiAssignList', admin);
  const x = list.apps.find((v) => v.id === a[1].id);
  assert.equal(x.reviewer, 'reviewer@example.com');
  assert.equal(x.status, 'todo', 'สถานะที่อ่านไม่ออกถือว่ายังไม่เริ่ม');
  assert.equal(x.assignedAt, '2026-12-01');
  const mine = g.call('apiMyWork', login(g, 'reviewer@example.com'));
  assert.equal(mine.items.length, 2);
  assert.equal(mine.items.find((v) => v.id === a[1].id).checked, 0);
});
