// ทดสอบระบบเจ้าหน้าที่ ระยะ 2.4 (KBS-50): ขอเอกสารเพิ่มเติม — เลือกข้อ ข้อความ กำหนดส่ง อีเมลแจ้งผู้สมัคร ยกเลิก
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const APP = SENT.find((m) => m.award === 'A');

async function staffGas() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  g.sheets.get('เจ้าหน้าที่').rows.push(['other@example.com', 'ทดสอบ กรรมการ อื่น', 'reviewer', '', 'TRUE', '']);
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const rows = (g, tab) => g.sheets.get(tab).rows.slice(1);
const col = (g, tab, label) => g.sheets.get(tab).rows[0].indexOf(label);
const appEmail = (g) => {
  const sh = g.sheets.get('ใบสมัคร');
  return String(sh.rows.find((r) => String(r[0]) === APP.id)[sh.rows[0].indexOf('อีเมล')]).replace(/^'/, '');
};

async function setup() {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const reviewer = login(g, 'reviewer@example.com');
  g.call('apiAssign', admin, [{ id: APP.id, from: '' }], 'reviewer@example.com', '');
  const open = g.call('apiReviewOpen', reviewer, APP.id);
  return { g, admin, reviewer, open };
}
const REQ = { items: ['2.1', '1.2'], message: 'ขอภาพถ่ายสถานที่ผลิตเพิ่มเติม ให้เห็นพื้นที่บรรจุ', due: '2026-12-25' };

test('ตัวอย่างอีเมล: มีข้อที่ขอ ข้อความ กำหนดส่ง · ไม่มีคะแนน/ชื่อกรรมการ · ยังไม่บันทึกและไม่ส่ง', async () => {
  const { g, reviewer, open } = await setup();
  assert.equal(open.docReqDays, 7, 'ค่าเริ่มต้น D12 = 7 วัน');
  assert.equal(open.today, END_DAY);
  assert.deepEqual(JSON.parse(JSON.stringify(open.docReqs)), []);
  const before = g.mails.length;
  const p = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt, true);
  assert.match(p.subject, new RegExp('ขอเอกสารเพิ่มเติม คำขอ ' + APP.id));
  assert.match(p.body, /ข้อ 1\.2 [^\n]+\n- ข้อ 2\.1 /, 'เรียงตามลำดับเกณฑ์');
  assert.match(p.body, /ขอภาพถ่ายสถานที่ผลิตเพิ่มเติม/);
  assert.match(p.body, /25 ธันวาคม 2569/);
  assert.doesNotMatch(p.body, /คะแนน|ทดสอบ กรรมการ|reviewer@/);
  assert.doesNotMatch(p.body, /https?:\/\//, 'ยังไม่ตั้ง applicantUrl → ไม่มีลิงก์');
  assert.equal(g.mails.length, before);
  assert.equal(rows(g, 'ขอเอกสารเพิ่ม').length, 0);
  assert.equal(g.call('apiReviewOpen', reviewer, APP.id).review.status, 'todo');
  // ลิงก์แอปผู้สมัครจากแท็บตั้งค่า (เฉพาะ https)
  g.setSetting('applicantUrl', 'https://script.google.com/macros/s/TEST/exec');
  g.ctx.settingsCache_ = null;
  assert.match(g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt, true).body, /https:\/\/script\.google\.com\/macros\/s\/TEST\/exec/);
  g.setSetting('docRequestDays', '14');
  g.ctx.settingsCache_ = null;
  assert.equal(g.call('apiReviewOpen', reviewer, APP.id).docReqDays, 14);
  g.setSetting('docRequestDays', 'สองสัปดาห์');
  g.ctx.settingsCache_ = null;
  assert.equal(g.call('apiReviewOpen', reviewer, APP.id).docReqDays, 7, 'ค่าแปลก → 7');
});

test('ขอเอกสาร: บันทึกแท็บ "ขอเอกสารเพิ่ม" · สถานะรอเอกสารเพิ่ม · อีเมลถึงผู้สมัคร · ค้างได้ครั้งละ 1 · ส่งผลไม่ได้ระหว่างรอ', async () => {
  const { g, admin, reviewer, open } = await setup();
  const r = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  assert.equal(r.mailed, true);
  assert.equal(r.mailError, '');
  assert.equal(r.state.review.status, 'waiting');
  assert.ok(r.state.review.startedAt);
  assert.notEqual(r.state.review.updatedAt, open.review.updatedAt);
  assert.equal(r.state.canEdit, true, 'ระหว่างรอยังให้คะแนนข้ออื่นได้');
  const d = rows(g, 'ขอเอกสารเพิ่ม');
  assert.equal(d.length, 1);
  assert.equal(d[0][col(g, 'ขอเอกสารเพิ่ม', 'เลขคำขอ')], APP.id);
  assert.equal(d[0][col(g, 'ขอเอกสารเพิ่ม', 'ข้อที่ขอ')], '1.2, 2.1');
  assert.equal(d[0][col(g, 'ขอเอกสารเพิ่ม', 'สถานะ')], 'รอผู้สมัคร');
  assert.equal(d[0][col(g, 'ขอเอกสารเพิ่ม', 'กำหนดส่ง')], '2026-12-25');
  assert.equal(d[0][col(g, 'ขอเอกสารเพิ่ม', 'ขอโดย')], 'reviewer@example.com');
  const sh = g.sheets.get('การให้คะแนน');
  assert.equal(sh.rows.find((x) => x[0] === APP.id)[sh.rows[0].indexOf('สถานะ')], 'รอเอกสารเพิ่ม');
  assert.ok(rows(g, 'ประวัติการให้คะแนน').some((x) => x[4] === 'ขอเอกสารเพิ่ม'));
  const mail = g.mails.filter((m) => m.to === appEmail(g)).pop();
  assert.ok(mail, 'ส่งอีเมลถึงอีเมลที่ผู้สมัครใช้เข้าระบบ');
  assert.match(mail.subject, /ขอเอกสารเพิ่มเติม/);
  assert.equal(mail.lockHeld, false, 'ส่งอีเมลหลังปล่อย lock');
  // หน้าเว็บเห็นรายการ (ชื่อผู้ขอ ไม่ใช่อีเมล)
  const o = g.call('apiReviewOpen', reviewer, APP.id);
  assert.equal(o.docReqs.length, 1);
  assert.equal(o.docReqs[0].status, 'open');
  assert.equal(o.docReqs[0].by, 'ทดสอบ กรรมการ');
  assert.equal(o.docReqs[0].overdue, false);
  assert.equal(JSON.stringify(o.docReqs).includes('@'), false);
  assert.equal(JSON.stringify(o).includes(appEmail(g)), false, 'หน้าเว็บไม่ได้อีเมลผู้สมัคร');
  // งานของฉัน: รอเอกสารเพิ่ม
  assert.equal(g.call('apiMyWork', reviewer).items.find((x) => x.id === APP.id).status, 'waiting');
  // ค้างได้ครั้งละ 1
  throws(() => g.call('apiDocRequest', admin, APP.id, REQ, o.review.updatedAt, true), /รอผู้สมัครอยู่แล้ว/);
  throws(() => g.call('apiDocRequest', admin, APP.id, REQ, o.review.updatedAt), /รอผู้สมัครอยู่แล้ว/);
  // ให้คะแนนต่อได้ สถานะยังรอเอกสาร · ส่งผลไม่ได้จนกว่าจะยกเลิก/ผู้สมัครส่งกลับ
  const award = g.ctx.QA_AWARDS.annual;
  const items = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') items[it.id] = { pass: true };
    else if (it.type === 'checks') items[it.id] = { checks: it.options.map((x) => x.id) };
    else if (it.type === 'level') items[it.id] = { level: it.levels[0].id, score: it.levels[0].hi, note: 'ทดสอบ' };
    else items[it.id] = { choice: it.options.filter((x) => !x.disqualify)[0].id, note: 'ทดสอบ' };
  }
  const s = g.call('apiReviewSave', reviewer, APP.id, { items }, o.review.updatedAt);
  assert.equal(s.review.status, 'waiting');
  throws(() => g.call('apiReviewSubmit', reviewer, APP.id, s.review.updatedAt), /รอเอกสารเพิ่ม.*ยกเลิก/);
});

test('KBS-140 วันสุดท้ายที่ผู้สมัครส่งเอกสารเพิ่มได้: กำหนดส่งเกินไม่ได้ และพ้นวันแล้วขอใหม่ไม่ได้', async () => {
  const { g, reviewer, open } = await setup();
  const set = (v) => { g.setSetting('docRequestLastDate', v); g.ctx.settingsCache_ = null; };
  const ask = (due) => g.call('apiDocRequest', reviewer, APP.id, { ...REQ, due }, open.review.updatedAt, true);
  set('25/12/2569');
  assert.equal(g.call('apiReviewOpen', reviewer, APP.id).docReqLast, '2026-12-25');
  assert.match(ask('2026-12-25').body, /25 ธันวาคม 2569/, 'ตรงวันสุดท้ายได้');
  throws(() => ask('2026-12-26'), /ไม่เกินวันที่ 25 ธันวาคม 2569/);
  set(END_DAY);
  throws(() => ask('2026-12-19'), /พ้นกำหนดส่งเอกสารเพิ่มเติมแล้ว.*18 ธันวาคม 2569/);
  for (const v of ['', 'กลางเดือนหน้า']) { // ว่างหรืออ่านไม่ได้ = ไม่จำกัด
    set(v);
    assert.equal(g.call('apiReviewOpen', reviewer, APP.id).docReqLast, '', v);
    assert.ok(ask('2027-02-10'), v);
  }
  assert.equal(g.ctx.DEFAULT_SETTINGS.find((r) => r[0] === 'docRequestLastDate')[1], '2027-02-21');
});

test('ข้อมูลไม่ถูกต้อง / สิทธิ์ / สถานะ: ไม่บันทึกและไม่ส่งอีเมล', async () => {
  const { g, admin, reviewer, open } = await setup();
  const base = open.review.updatedAt;
  const bad = (req, re) => throws(() => g.call('apiDocRequest', reviewer, APP.id, req, base), re);
  bad(null, /ข้อมูลไม่ถูกต้อง/);
  bad({ ...REQ, items: [] }, /เลือกข้อ/);
  bad({ ...REQ, items: '2.1' }, /เลือกข้อ/);
  bad({ ...REQ, items: ['9.9'] }, /ไม่มีข้อ 9\.9/);
  bad({ ...REQ, items: [{ x: 1 }] }, /ไม่มีข้อ/);
  bad({ ...REQ, message: '   ' }, /ข้อความถึงผู้สมัคร/);
  bad({ ...REQ, message: 'ก'.repeat(2001) }, /ยาวเกิน/);
  bad({ ...REQ, due: END_DAY }, /หลังจากวันนี้/);
  bad({ ...REQ, due: '2026-12-01' }, /หลังจากวันนี้/);
  bad({ ...REQ, due: '2027-02-30' }, /กำหนดส่งไม่ถูกต้อง/);
  bad({ ...REQ, due: '25/12/2569' }, /กำหนดส่งไม่ถูกต้อง/);
  bad({ ...REQ, due: '2027-01-28' }, /ไม่เกินวันที่ 27 มกราคม 2570/); // docRequestLastDate (KBS-140)
  g.setSetting('docRequestLastDate', '');
  bad({ ...REQ, due: '2027-03-01' }, /ไม่เกิน 60 วัน/);
  throws(() => g.call('apiDocRequest', reviewer, APP.id, REQ, 'old'), /อีกหน้าจอ/);
  throws(() => g.call('apiDocRequest', login(g, 'viewer@example.com'), APP.id, REQ, base), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiDocRequest', login(g, 'other@example.com'), APP.id, REQ, base), /ไม่ได้รับมอบหมาย/);
  throws(() => g.call('apiDocRequest', 'nope', APP.id, REQ, base), /หมดเวลาเข้าระบบ|เข้าสู่ระบบ/);
  assert.equal(rows(g, 'ขอเอกสารเพิ่ม').length, 0);
  assert.equal(g.mails.filter((m) => /ขอเอกสารเพิ่มเติม/.test(m.subject)).length, 0);
  // ขอถอนตัวแล้ว: กรรมการขอไม่ได้ ผู้ดูแลต้องมอบหมายใหม่ก่อน
  const w = g.call('apiReviewWithdraw', reviewer, APP.id, 'เป็นญาติผู้สมัคร', base);
  throws(() => g.call('apiDocRequest', reviewer, APP.id, REQ, w.review.updatedAt), /ขอถอนตัว/);
  throws(() => g.call('apiDocRequest', admin, APP.id, REQ, w.review.updatedAt), /มอบหมายกรรมการใหม่/);
});

test('ยกเลิกการขอ: ต้องมีเหตุผล · สถานะกลับเป็นกำลังให้คะแนน · ขอใหม่ได้ · เลยกำหนดยังรอผู้สมัคร (ระบบไม่ปิดเอง)', async () => {
  let { g, admin, reviewer, open } = await setup();
  let r = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  // เลยกำหนด: ยังเป็น open แต่ overdue
  g.clock.advance(8 * 86400000);
  admin = login(g, 'admin@example.com'); // session 8 ชั่วโมงหมดแล้ว
  reviewer = login(g, 'reviewer@example.com');
  let o = g.call('apiReviewOpen', admin, APP.id);
  assert.equal(o.docReqs[0].status, 'open');
  assert.equal(o.docReqs[0].overdue, true);
  assert.equal(o.review.status, 'waiting');
  throws(() => g.call('apiDocRequestCancel', admin, APP.id, '  ', o.review.updatedAt), /เหตุผล/);
  throws(() => g.call('apiDocRequestCancel', admin, APP.id, 'ผู้สมัครแจ้งว่าไม่มีเอกสาร', 'old'), /อีกหน้าจอ/);
  const c = g.call('apiDocRequestCancel', admin, APP.id, 'ผู้สมัครแจ้งว่าไม่มีเอกสาร', o.review.updatedAt);
  assert.equal(c.state.review.status, 'doing');
  assert.equal(c.docReqs[0].status, 'cancel');
  assert.equal(rows(g, 'ขอเอกสารเพิ่ม')[0][col(g, 'ขอเอกสารเพิ่ม', 'สถานะ')], 'ยกเลิก');
  assert.ok(rows(g, 'ประวัติการให้คะแนน').some((x) => x[4] === 'ยกเลิกขอเอกสารเพิ่ม' && x[7] === 'ผู้สมัครแจ้งว่าไม่มีเอกสาร'));
  throws(() => g.call('apiDocRequestCancel', reviewer, APP.id, 'ซ้ำ', c.state.review.updatedAt), /ไม่มีการขอเอกสารที่รอ/);
  // ขอใหม่ได้ (กำหนดส่งต้องหลังวันนี้ที่เลื่อนไปแล้ว)
  r = g.call('apiDocRequest', reviewer, APP.id, { ...REQ, due: '2027-01-05' }, c.state.review.updatedAt);
  assert.equal(r.state.review.status, 'waiting');
  assert.equal(r.docReqs.length, 2);
  assert.equal(r.docReqs[1].status, 'open');
});

test('ผู้สมัครส่งเอกสารกลับขณะกรรมการเปิดหน้าค้างไว้: บอกว่าผู้สมัครส่งแล้ว ไม่ใช่แค่ "แก้ไขจากอีกหน้าจอ" (KBS-79)', async () => {
  const { g, reviewer, open } = await setup();
  const asked = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt).state.review.updatedAt;
  g.clock.advance(60 * 1000);
  // เหมือนแอปผู้สมัคร (src/DocReturn.gs): แถวขอเอกสาร "ส่งกลับแล้ว" + แถวคะแนน updatedAt ใหม่
  const put = (tab, label, v) => { g.sheets.get(tab).rows[1][col(g, tab, label)] = v; };
  put('ขอเอกสารเพิ่ม', 'สถานะ', 'ส่งกลับแล้ว');
  put('ขอเอกสารเพิ่ม', 'ผู้สมัครส่งกลับเมื่อ', '2026-12-18T12:05:00.000');
  put('การให้คะแนน', 'สถานะ', 'กำลังให้คะแนน');
  put('การให้คะแนน', 'updatedAt', '2026-12-18T12:05:00.001');
  const docs = /^ผู้สมัครส่งเอกสารเพิ่มแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนแก้ต่อ/;
  throws(() => g.call('apiReviewSave', reviewer, APP.id, { items: {} }, asked), docs);
  throws(() => g.call('apiDocRequestCancel', reviewer, APP.id, 'ไม่ต้องใช้แล้ว', asked), docs);
  // หลังเห็นเอกสารแล้ว มีคนแก้จากอีกหน้าจอ → ไม่โทษผู้สมัคร
  const seen = g.call('apiReviewOpen', reviewer, APP.id).review.updatedAt;
  g.call('apiReviewSave', reviewer, APP.id, { comment: 'อีกหน้าจอ' }, seen);
  throws(() => g.call('apiReviewSave', reviewer, APP.id, { items: {} }, seen), /^มีการแก้ไขจากอีกหน้าจอ กรุณาโหลดข้อมูลล่าสุดก่อนแก้ต่อ/);
});

test('ใครขอเอกสาร: กรรมการคนใหม่ไม่เห็นชื่อกรรมการคนเดิมหรือผู้ดูแล · เห็นชื่อตัวเอง · ผู้ดูแลเห็นทุกชื่อ (KBS-74)', async () => {
  const { g, admin, reviewer, open } = await setup();
  const by = (list) => list.map((r) => r.by);
  let r = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  assert.deepEqual(by(r.docReqs), ['ทดสอบ กรรมการ']);
  r = g.call('apiDocRequestCancel', reviewer, APP.id, 'ขอผิดข้อ', r.state.review.updatedAt);
  assert.equal(g.call('apiAssign', admin, [{ id: APP.id, from: 'reviewer@example.com' }], 'other@example.com', 'เปลี่ยนกรรมการ').assigned, 1);
  const other = login(g, 'other@example.com');
  r = g.call('apiReviewOpen', other, APP.id);
  assert.deepEqual(by(r.docReqs), ['กรรมการ']);
  r = g.call('apiDocRequest', other, APP.id, REQ, r.review.updatedAt);
  assert.deepEqual(by(r.docReqs), ['กรรมการ', 'ทดสอบ กรรมการ อื่น']);
  r = g.call('apiDocRequestCancel', other, APP.id, 'ขอผิดข้อ', r.state.review.updatedAt);
  assert.deepEqual(by(r.docReqs), ['กรรมการ', 'ทดสอบ กรรมการ อื่น']);
  r = g.call('apiDocRequest', admin, APP.id, REQ, r.state.review.updatedAt);
  assert.deepEqual(by(r.docReqs), ['ทดสอบ กรรมการ', 'ทดสอบ กรรมการ อื่น', 'ทดสอบ ผู้ดูแล']);
  assert.deepEqual(by(g.call('apiReviewOpen', other, APP.id).docReqs), ['กรรมการ', 'ทดสอบ กรรมการ อื่น', 'ผู้ดูแล']);
});

test('ส่งอีเมลไม่สำเร็จ: การขอยังบันทึก แจ้งให้ผู้ดูแลติดต่อผู้สมัคร · ส่งผลแล้วขอไม่ได้', async () => {
  const { g, admin, reviewer, open } = await setup();
  g.ctx.MailApp.getRemainingDailyQuota = () => 0;
  const r = g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  assert.equal(r.mailed, false);
  assert.match(r.mailError, /บันทึกการขอเอกสารแล้ว.*ส่งอีเมล.*ไม่สำเร็จ.*โควตา/);
  assert.equal(rows(g, 'ขอเอกสารเพิ่ม').length, 1);
  // ยกเลิก → ให้คะแนนครบ → ส่งผล → ขอเอกสารไม่ได้
  let c = g.call('apiDocRequestCancel', reviewer, APP.id, 'ส่งอีเมลไม่ได้', r.state.review.updatedAt);
  const award = g.ctx.QA_AWARDS.annual;
  const items = { '1.1': { pass: false, note: 'ไม่มีหนังสือรับรอง' } };
  let s = g.call('apiReviewSave', reviewer, APP.id, { items }, c.state.review.updatedAt);
  s = g.call('apiReviewSubmit', reviewer, APP.id, s.review.updatedAt);
  assert.equal(s.review.status, 'done');
  throws(() => g.call('apiDocRequest', reviewer, APP.id, REQ, s.review.updatedAt), /ส่งผลคะแนนแล้ว/);
  throws(() => g.call('apiDocRequest', admin, APP.id, REQ, s.review.updatedAt, true), /ส่งผลคะแนนแล้ว.*ปลดล็อก/);
  assert.ok(award);
});

test('ไฟล์ที่ผู้สมัครแนบหลังการขอเอกสารครั้งแรก = "ส่งเพิ่ม" (extra)', async () => {
  const { g, reviewer, open } = await setup();
  const all = Object.values(open.files).flat();
  assert.ok(all.length > 1);
  assert.ok(all.every((f) => f.extra === false), 'ยังไม่เคยขอเอกสาร → ไม่มีไฟล์ส่งเพิ่ม');
  g.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  // ไฟล์เดิมแนบก่อนส่งใบสมัคร · ไฟล์แรกแนบหลังวันที่ขอ (18 ธ.ค. เที่ยง)
  const fr = g.sheets.get('ไฟล์แนบ');
  fr.rows.filter((x) => x[0] === APP.id).forEach((x) => { x[8] = '2026-12-01T09:30:00.000'; });
  fr.rows.find((x) => x[7] === all[0].id)[8] = '2026-12-20T09:30:00.000';
  const o = g.call('apiReviewOpen', reviewer, APP.id);
  const f = Object.values(o.files).flat().find((x) => x.id === all[0].id);
  assert.equal(f.extra, true);
  assert.equal(Object.values(o.files).flat().filter((x) => x.extra).length, 1);
});
