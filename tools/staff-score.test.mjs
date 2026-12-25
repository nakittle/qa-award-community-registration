// ทดสอบระบบเจ้าหน้าที่ ระยะ 2.2 (KBS-48): ให้คะแนนฝั่งเซิร์ฟเวอร์ — ตรวจคะแนนตามเกณฑ์ ร่าง ส่งแล้วล็อก ผู้ดูแลแก้/ปลดล็อก ขอถอนตัว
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
const firstOf = (code) => SENT.find((m) => m.award === code);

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
const cell = (g, tab, id, label) => {
  const sh = g.sheets.get(tab);
  return sh.rows.find((r) => String(r[0]) === id)[sh.rows[0].indexOf(label)];
};

/** ตั้งต้น: ผู้ดูแลมอบหมายคำขอให้ reviewer@example.com แล้วกรรมการเปิดคำขอ */
async function setup(code = 'A') {
  const g = await staffGas();
  const app = firstOf(code);
  const admin = login(g, 'admin@example.com');
  const reviewer = login(g, code === 'P' || code === 'E' ? 'other@example.com' : 'reviewer@example.com');
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], code === 'P' || code === 'E' ? 'other@example.com' : 'reviewer@example.com', '');
  const open = g.call('apiReviewOpen', reviewer, app.id);
  return { g, app, admin, reviewer, open };
}
/** คะแนนครบทุกข้อ: gate ผ่าน · ตัวเลือกแรก (คะแนนสูงสุด) · ระดับแรกคะแนนสูงสุดของช่วง */
function full(award, pick = 'top') {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: pick === 'top' ? it.options.map((o) => o.id) : [it.options[it.options.length - 1].id] };
    else if (it.type === 'level') { const lv = it.levels[pick === 'top' ? 0 : it.levels.length - 1]; out[it.id] = { level: lv.id, score: pick === 'top' ? lv.hi : lv.lo, note: 'ทดสอบ' }; }
    else { const os = it.options.filter((o) => !o.disqualify); const o = pick === 'top' ? os[0] : os[os.length - 1]; out[it.id] = { choice: o.id, note: 'ทดสอบ' }; }
  }
  return out;
}

test('เปิดคำขอ: เฉพาะกรรมการที่ได้รับมอบหมายและผู้ดูแล · มีคำตอบ ไฟล์ และคะแนนประเมินตนเองรายข้อ · ไม่มีเบอร์/ผู้ประสานงาน/อีเมลผู้สมัคร', async () => {
  const { g, app, admin, open } = await setup();
  assert.equal(open.app.id, app.id);
  assert.equal(open.app.award, 'A');
  assert.equal(open.review.status, 'todo');
  assert.deepEqual(open.review.items, { 1.6: { pass: true } }, 'ยังไม่มีคะแนน มีแค่ผลตรวจประวัติคดีของผู้ดูแล');
  assert.ok(open.review.updatedAt);
  assert.equal(open.canEdit, true);
  for (const k of ['phone', 'coordinator', 'email']) assert.equal(k in open.app.applicant, false, 'ไม่ส่ง ' + k);
  assert.ok(open.app.applicant.name, 'ชื่อสถานประกอบการ (กรรมการต้องใช้ตรวจหลักฐาน/แจ้งส่วนได้เสีย)');
  assert.equal(JSON.stringify(open).includes('0800'), false, 'ไม่มีเบอร์โทร');
  assert.ok(open.answers && typeof open.answers === 'object');
  assert.ok(open.files && typeof open.files === 'object');
  for (const list of Object.values(open.files)) for (const f of list) assert.deepEqual(Object.keys(f).sort(), ['extra', 'id', 'name', 'sizeKb', 'uploadedAt']);
  const anyScored = Object.values(open.self).find((s) => s.type !== 'gate');
  assert.ok(anyScored && 'lo' in anyScored && 'hi' in anyScored);
  assert.deepEqual(open.thresholds, { A: 70, B: 80, P: 70, E: 70 });
  assert.equal(open.noteBelowSelf, false, 'ค่าเริ่มต้น = ไม่บังคับความเห็น (D10)');
  assert.equal(g.call('apiReviewOpen', admin, app.id).canEdit, true, 'ผู้ดูแลเปิดและแก้ได้');
  throws(() => g.call('apiReviewOpen', login(g, 'other@example.com'), app.id), /ไม่ได้รับมอบหมาย/);
  throws(() => g.call('apiReviewOpen', login(g, 'viewer@example.com'), app.id), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiReviewOpen', admin, SENT.find((m) => m.award === 'B').id), /ยังไม่ได้มอบหมาย/);
});

test('ตรวจคะแนนตามเกณฑ์: ระดับต้องอยู่ในช่วง · ตัวเลือกต้องมีจริง · ไม่ผ่านคุณสมบัติต้องมีเหตุผล · null = ล้างข้อ', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const level = award.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  const choice = award.sections.flatMap((s) => s.items).find((i) => i.type === 'choice');
  const checks = award.sections.flatMap((s) => s.items).find((i) => i.type === 'checks');
  const save = (items, base = open.review.updatedAt) => g.call('apiReviewSave', reviewer, app.id, { items }, base);
  const good = level.levels[1];
  throws(() => save({ [level.id]: { level: good.id, score: good.hi + 1, note: 'x' } }), new RegExp('ข้อ ' + level.id.replace('.', '\\.') + '.*' + good.lo + '–' + good.hi));
  throws(() => save({ [level.id]: { level: good.id, score: good.lo + 0.5, note: 'x' } }), /จำนวนเต็ม/);
  throws(() => save({ [level.id]: { level: 'nope', score: 1 } }), /ระดับ/);
  throws(() => save({ [choice.id]: { choice: 'nope' } }), /ตัวเลือก/);
  throws(() => save({ [checks.id]: { checks: ['nope'] } }), /ตัวเลือก/);
  throws(() => save({ '1.1': { pass: false } }), /เหตุผล/);
  throws(() => save({ '9.9': { pass: true } }), /ไม่มีข้อ 9\.9/);
  throws(() => save({ __proto__: { pass: true }, constructor: { pass: true } }), /ไม่มีข้อ/);
  let r = save({ [level.id]: { level: good.id, score: good.lo, note: 'ตามหลักฐาน' }, '1.1': { pass: false, note: 'เอกสารไม่ชัด' } });
  assert.equal(r.review.items[level.id].score, good.lo);
  assert.equal(r.review.status, 'doing');
  assert.ok(r.review.startedAt);
  r = g.call('apiReviewSave', reviewer, app.id, { items: { [level.id]: null } }, r.review.updatedAt);
  assert.equal(level.id in r.review.items, false, 'null = ล้างคะแนนข้อนั้น');
});

test('บันทึกร่าง: กันเขียนทับ (updatedAt) · สรุปคะแนนในแถว · งานของฉันนับข้อที่ตรวจแล้ว', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const items = full(award);
  const r = g.call('apiReviewSave', reviewer, app.id, { items, comment: 'ความเห็นรวม' }, open.review.updatedAt);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: {} }, open.review.updatedAt), /มีการแก้ไขจากอีกหน้าจอ/);
  assert.equal(r.summary.total, 100);
  assert.equal(r.summary.complete, true);
  assert.equal(r.summary.result, 'pass');
  assert.equal(r.summary.gates.pass, r.summary.gates.total);
  assert.equal(cell(g, 'การให้คะแนน', app.id, 'คะแนนรวม'), 100);
  assert.equal(cell(g, 'การให้คะแนน', app.id, 'สถานะ'), 'กำลังให้คะแนน');
  assert.equal(cell(g, 'การให้คะแนน', app.id, 'ความเห็นรวม'), 'ความเห็นรวม');
  assert.match(String(cell(g, 'การให้คะแนน', app.id, 'ผลคุณสมบัติ')), /ผ่าน \d+\/\d+/);
  const mine = g.call('apiMyWork', reviewer).items.find((x) => x.id === app.id);
  assert.equal(mine.status, 'doing');
  assert.equal(mine.checked, mine.total);
});

/** ข้อ choice ที่ผู้สมัครประเมินไว้สูงกว่าตัวเลือกต่ำสุด + ตัวเลือกที่ได้คะแนนต่ำกว่านั้น */
function belowSelf(award, open) {
  const lowerOf = (i) => (i.options || []).filter((o) => !o.disqualify && (o.points || 0) < open.self[i.id].lo).pop();
  const it = award.sections.flatMap((s) => s.items).find((i) => i.type === 'choice' && open.self[i.id] && open.self[i.id].answered && lowerOf(i));
  assert.ok(it, 'ต้องมีข้อ choice ที่ผู้สมัครประเมินสูงกว่าตัวเลือกต่ำสุด');
  return { it, low: { choice: lowerOf(it).id } };
}

test('ให้ต่ำกว่าที่ผู้สมัครประเมินตนเอง: ไม่ใส่ความเห็นก็บันทึกและส่งผลได้ · ใส่แล้วเก็บไว้ (D10 — KBS-58)', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const { it, low } = belowSelf(award, open);
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { ...full(award), [it.id]: { ...low, note: 'หลักฐานไม่ครบ' } } }, open.review.updatedAt);
  assert.equal(r.review.items[it.id].note, 'หลักฐานไม่ครบ');
  r = g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: low } }, r.review.updatedAt);
  assert.deepEqual(r.review.items[it.id], low);
  r = g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt);
  assert.equal(r.review.status, 'done');
});

test('แท็บตั้งค่า reviewNoteBelowSelf = TRUE: ให้ต่ำกว่าที่ผู้สมัครประเมินต้องมีความเห็น ทั้งตอนบันทึกและตอนส่งผล', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const { it, low } = belowSelf(award, open);
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { ...full(award), [it.id]: low } }, open.review.updatedAt);
  g.setSetting('reviewNoteBelowSelf', 'TRUE');
  assert.equal(g.call('apiReviewOpen', reviewer, app.id).noteBelowSelf, true);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: low } }, r.review.updatedAt), /ต่ำกว่าที่ผู้สมัครประเมิน.*ความเห็น/);
  throws(() => g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt), /ต่ำกว่าที่ผู้สมัครประเมิน.*ความเห็น/);
  r = g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: { ...low, note: 'หลักฐานไม่ครบ' } } }, r.review.updatedAt);
  assert.equal(g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt).review.status, 'done');
});

test('ส่งผล: ต้องครบทุกข้อ → ล็อก · ไม่ผ่านคุณสมบัติส่งได้โดยข้ามข้ออื่น · เส้นรางวัล 70 / B 80 จากแท็บตั้งค่า', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { '1.1': { pass: true } } }, open.review.updatedAt);
  throws(() => g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt), /ยังให้คะแนนไม่ครบ.*ข้อ/);
  r = g.call('apiReviewSave', reviewer, app.id, { items: full(award) }, r.review.updatedAt);
  r = g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt);
  assert.equal(r.review.status, 'done');
  assert.ok(r.review.submittedAt);
  assert.equal(r.canEdit, false);
  assert.equal(cell(g, 'การให้คะแนน', app.id, 'สถานะ'), 'ส่งผลแล้ว');
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: {} }, r.review.updatedAt), /ส่งผลคะแนนแล้ว/);
  const log = rows(g, 'ประวัติการให้คะแนน').map((x) => String(x[4]));
  assert.ok(log.includes('ส่งผลคะแนน'));

  // ไม่ผ่านคุณสมบัติ: ส่งได้ทันที ผล = ไม่ผ่านคุณสมบัติ
  const s2 = await setup('B');
  const gateB = s2.g.ctx.QA_AWARDS.best.sections.flatMap((x) => x.items).find((i) => i.type === 'gate').id;
  const r2 = s2.g.call('apiReviewSave', s2.reviewer, s2.app.id, { items: { [gateB]: { pass: false, note: 'หลักฐานไม่ครบ' } } }, s2.open.review.updatedAt);
  assert.equal(r2.summary.complete, true);
  assert.equal(r2.summary.result, 'notQualified');
  const done2 = s2.g.call('apiReviewSubmit', s2.reviewer, s2.app.id, r2.review.updatedAt);
  assert.equal(done2.summary.result, 'notQualified');

  // เส้นรางวัล
  const res = (code, total, extra = {}) => g.ctx.reviewResult_(code, { total, complete: true, gates: { fail: [] }, disqualify: [], ...extra });
  assert.equal(res('A', 70), 'pass');
  assert.equal(res('A', 69.5), 'fail');
  assert.equal(res('B', 79), 'fail');
  assert.equal(res('B', 80), 'pass');
  assert.equal(res('A', 95, { disqualify: ['6'] }), 'notQualified');
  g.setSetting('passScore', '75');
  g.ctx.settingsCache_ = null;
  assert.equal(res('A', 72), 'fail');
});

test('ข้อตัดสิทธิ์ (เช่น ถูกดำเนินคดี) → ไม่ผ่านคุณสมบัติไม่ว่าคะแนนเท่าไร', async () => {
  const { g, app, reviewer, open } = await setup('B');
  const award = g.ctx.QA_AWARDS.best;
  const items = full(award);
  const dq = award.sections.flatMap((s) => s.items).find((i) => (i.options || []).some((o) => o.disqualify) && i.type !== 'gate');
  assert.ok(dq, 'รางวัล B มีข้อที่มีตัวเลือกตัดสิทธิ์');
  items[dq.id] = { choice: dq.options.find((o) => o.disqualify).id, note: 'พบประวัติ' };
  const r = g.call('apiReviewSave', reviewer, app.id, { items }, open.review.updatedAt);
  assert.deepEqual(r.summary.disqualify, [dq.id]);
  assert.equal(r.summary.result, 'notQualified');
});

test('ผู้ดูแลแก้คะแนนหลังส่ง: ทุกข้อที่แก้ต้องมีเหตุผล เก็บค่าเดิม→ค่าใหม่ · ปลดล็อกต้องมีเหตุผล แล้วกรรมการแก้ต่อได้', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  let r = g.call('apiReviewSave', reviewer, app.id, { items: full(award) }, open.review.updatedAt);
  r = g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt);
  const lv = award.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  const low = lv.levels[1];
  const edit = { [lv.id]: { level: low.id, score: low.lo, note: 'ทดสอบ' } };
  throws(() => g.call('apiReviewSave', admin, app.id, { items: edit }, r.review.updatedAt), /เหตุผล.*ข้อ/);
  const a = g.call('apiReviewSave', admin, app.id, { items: edit, reasons: { [lv.id]: 'ภาพถ่ายไม่ตรงสถานที่' } }, r.review.updatedAt);
  assert.equal(a.review.status, 'done', 'ผู้ดูแลแก้หลังส่ง สถานะยังเป็นส่งผลแล้ว');
  assert.equal(a.review.adminEditedBy, 'admin@example.com');
  assert.equal(a.summary.total, 100 - (lv.levels[0].hi - low.lo));
  const log = rows(g, 'ประวัติการให้คะแนน').pop().map(String);
  assert.equal(log[1], 'admin@example.com');
  assert.equal(log[2], 'ผู้ดูแล');
  assert.equal(log[4], lv.id);
  assert.match(log[5], new RegExp('"score":' + lv.levels[0].hi));
  assert.match(log[6], new RegExp('"score":' + low.lo));
  assert.equal(log[7], 'ภาพถ่ายไม่ตรงสถานที่');
  // กรรมการเห็นป้ายผู้ดูแลแก้คะแนน
  assert.deepEqual(g.call('apiReviewOpen', reviewer, app.id).review.adminItems, [lv.id]);

  throws(() => g.call('apiReviewUnlock', admin, app.id, '', a.review.updatedAt), /เหตุผล/);
  throws(() => g.call('apiReviewUnlock', reviewer, app.id, 'x', a.review.updatedAt), /ไม่มีสิทธิ์/);
  const u = g.call('apiReviewUnlock', admin, app.id, 'กรรมการขอแก้ข้อ 3.1', a.review.updatedAt);
  assert.equal(u.review.status, 'doing');
  assert.equal(u.review.submittedAt, '');
  const again = g.call('apiReviewOpen', reviewer, app.id);
  assert.equal(again.canEdit, true);
  g.call('apiReviewSave', reviewer, app.id, { items: { '1.1': { pass: true } } }, again.review.updatedAt);
});

test('ปลดล็อกแล้วอีเมลถึงกรรมการของคำขอ: เหตุผล ต้องส่งผลใหม่ ลิงก์ · ไม่มีคะแนน · ส่งไม่ได้ก็ยังปลดล็อก (KBS-80)', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  const url = 'https://script.google.com/macros/s/STAFF/exec';
  g.setSetting('staffUrl', url);
  let r = g.call('apiReviewSave', reviewer, app.id, { items: full(g.ctx.QA_AWARDS.annual) }, open.review.updatedAt);
  const submit = () => { r = g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt); };
  const unlock = () => {
    const n = g.mails.length;
    r = g.call('apiReviewUnlock', admin, app.id, 'กรรมการขอแก้ข้อ 3.1', r.review.updatedAt);
    return g.mails.slice(n);
  };
  submit();
  const mails = unlock();
  assert.deepEqual([r.review.status, r.mailed, r.mailError], ['doing', true, '']);
  assert.deepEqual(mails.map((m) => m.to), ['reviewer@example.com']);
  const m = mails[0];
  assert.equal(m.lockHeld, false, 'ส่งอีเมลหลังปลดล็อก');
  assert.ok(m.subject.endsWith('ปลดล็อกผลคะแนน คำขอ ' + app.id), m.subject);
  assert.match(m.body, /^เรียน ทดสอบ กรรมการ/);
  assert.match(m.body, /เหตุผล: กรรมการขอแก้ข้อ 3\.1/);
  assert.match(m.body, /กด "ส่งผลคะแนน" อีกครั้ง/);
  assert.ok(m.body.includes(url));
  assert.doesNotMatch(m.body, /\b100\b|ผ่านเกณฑ์|admin@example\.com/, 'ไม่มีคะแนน ผล หรืออีเมลผู้ดูแล');

  // กรรมการถูกปิดใช้งาน: เข้าระบบไม่ได้ จึงไม่ส่ง และบอกผู้ดูแล
  submit();
  const staff = g.sheets.get('เจ้าหน้าที่'), on = staff.rows[0].indexOf('ใช้งานอยู่');
  const row = staff.rows.find((x) => x[0] === 'reviewer@example.com');
  row[on] = 'FALSE';
  assert.equal(unlock().length, 0);
  assert.deepEqual([r.review.status, r.mailed], ['doing', false]);
  assert.match(r.mailError, /ปิดใช้งาน/);

  // โควตาหมด
  row[on] = 'TRUE';
  submit();
  g.ctx.MailApp.getRemainingDailyQuota = () => 0;
  assert.equal(unlock().length, 0);
  assert.deepEqual([r.review.status, r.mailed], ['doing', false]);
  assert.match(r.mailError, /โควตาอีเมลวันนี้หมด.*แจ้งกรรมการเอง/);
});

test('ขอถอนตัว (มีส่วนได้เสีย): ต้องมีเหตุผล · แจ้งผู้ดูแลทางอีเมล · กรรมการแก้ต่อไม่ได้ · ผู้ดูแลมอบหมายคนใหม่ได้', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  throws(() => g.call('apiReviewWithdraw', reviewer, app.id, ' ', open.review.updatedAt), /เหตุผล/);
  g.setSetting('staffUrl', 'https://script.google.com/macros/s/STAFF/exec');
  const before = g.mails.length;
  const w = g.call('apiReviewWithdraw', reviewer, app.id, 'เป็นญาติกับผู้สมัคร', open.review.updatedAt);
  assert.equal(w.review.status, 'withdraw');
  assert.equal(w.canEdit, false);
  const mails = g.mails.slice(before);
  assert.deepEqual(mails.map((m) => m.to), ['admin@example.com'], 'แจ้งผู้ดูแลที่ใช้งานอยู่');
  assert.match(mails[0].body, new RegExp(app.id));
  assert.equal(mails[0].body.includes('ญาติ'), true, 'บอกเหตุผล');
  assert.match(mails[0].body, /https:\/\/script\.google\.com\/macros\/s\/STAFF\/exec/, 'มีลิงก์เข้าระบบ (KBS-80)');
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: {} }, w.review.updatedAt), /ขอถอนตัว/);
  const list = g.call('apiAssignList', admin);
  assert.equal(list.apps.find((x) => x.id === app.id).status, 'withdraw');
  const r = g.call('apiAssign', admin, [{ id: app.id, from: 'reviewer@example.com' }], 'other@example.com', '');
  assert.equal(r.assigned, 1);
});

/* ---------------- KBS-83: ผู้ดูแลที่ได้รับมอบหมายเป็นกรรมการของคำขอเอง ---------------- */

/** ผู้ดูแล 2 คน · admin@ เป็นกรรมการของคำขอ A */
async function adminAsReviewer() {
  const g = await staffGas();
  g.sheets.get('เจ้าหน้าที่').rows.push(['admin2@example.com', 'ทดสอบ ผู้ดูแล สอง', 'ผู้ดูแล', '', 'TRUE', '']);
  const app = firstOf('A'), admin = login(g, 'admin@example.com'), admin2 = login(g, 'admin2@example.com');
  g.call('apiAssign', admin2, [{ id: app.id, from: '' }], 'admin@example.com', '');
  const award = g.ctx.QA_AWARDS.annual, lv = award.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  const lower = { [lv.id]: { level: lv.levels[1].id, score: lv.levels[1].lo, note: 'ทดสอบ' } };
  return { g, app, admin, admin2, award, lv, lower, open: g.call('apiReviewOpen', admin, app.id), logs: () => rows(g, 'ประวัติการให้คะแนน') };
}

test('ผู้ดูแลเป็นกรรมการของคำขอเอง (KBS-83): ให้คะแนนแบบกรรมการจนส่งผล · ส่งแล้วกลับเป็นผู้ดูแล แก้ต้องมีเหตุผลและปลดล็อกได้', async () => {
  const { g, app, admin, award, lv, lower, open, logs } = await adminAsReviewer();
  assert.deepEqual([open.role, open.canEdit, open.review.status], ['reviewer', true, 'todo']);
  let r = g.call('apiReviewSave', admin, app.id, { items: full(award), comment: 'ทดสอบ' }, open.review.updatedAt);
  assert.deepEqual([r.role, r.review.status, r.review.adminItems, r.review.adminEditedAt], ['reviewer', 'doing', [], ''], 'ไม่ต้องใส่เหตุผล และไม่ใช่การแก้ของผู้ดูแล');
  assert.ok(r.review.startedAt, 'เริ่มนับเวลาเหมือนกรรมการ');
  assert.equal(logs().length, 1, 'ร่างของตัวเองไม่ลงประวัติ (มีแค่แถวมอบหมาย)');
  r = g.call('apiReviewSubmit', admin, app.id, r.review.updatedAt);
  assert.deepEqual([r.role, r.canEdit, r.review.status, r.summary.total], ['admin', true, 'done', 100]);
  assert.deepEqual(logs().at(-1).slice(1, 5), ['admin@example.com', 'กรรมการ', app.id, 'ส่งผลคะแนน']);

  throws(() => g.call('apiReviewSave', admin, app.id, { items: lower }, r.review.updatedAt), /เหตุผล.*ข้อ/);
  r = g.call('apiReviewSave', admin, app.id, { items: lower, reasons: { [lv.id]: 'พิมพ์ผิด' } }, r.review.updatedAt);
  assert.deepEqual([r.role, r.review.status, r.review.adminItems], ['admin', 'done', [lv.id]]);
  const again = g.call('apiReviewOpen', admin, app.id);
  assert.equal(again.role, 'admin');
  assert.equal(again.origItems[lv.id].score, lv.levels[0].hi, 'ยังเห็นคะแนนที่ส่งไว้ตอนเป็นกรรมการ');

  r = g.call('apiReviewUnlock', admin, app.id, 'ขอแก้', r.review.updatedAt);
  assert.deepEqual([r.role, r.canEdit, r.review.status, r.mailed], ['reviewer', true, 'doing', true]);
  r = g.call('apiReviewSave', admin, app.id, { items: { [lv.id]: full(award)[lv.id] } }, r.review.updatedAt);
  assert.deepEqual(r.review.adminItems, [], 'แก้กลับในฐานะกรรมการ ข้อนั้นเป็นคะแนนของกรรมการอีกครั้ง');
  assert.equal(logs().at(-1)[2], 'กรรมการ');
});

test('ผู้ดูแลคนอื่นแก้คำขอที่ผู้ดูแลอีกคนเป็นกรรมการ (KBS-83): ยังเป็นผู้ดูแล ต้องใส่เหตุผลทุกข้อ · ขอถอนตัวแทนไม่ได้', async () => {
  const { g, app, admin, admin2, lv, lower, open, logs } = await adminAsReviewer();
  const other = g.call('apiReviewOpen', admin2, app.id);
  assert.deepEqual([other.role, other.canEdit], ['admin', true]);
  throws(() => g.call('apiReviewSave', admin2, app.id, { items: lower }, open.review.updatedAt), /เหตุผล.*ข้อ/);
  const r = g.call('apiReviewSave', admin2, app.id, { items: lower, reasons: { [lv.id]: 'ตรวจซ้ำ' } }, open.review.updatedAt);
  assert.deepEqual([r.role, r.review.status, r.review.adminItems], ['admin', 'todo', [lv.id]]);
  assert.equal(logs().at(-1)[2], 'ผู้ดูแล');
  throws(() => g.call('apiReviewWithdraw', admin2, app.id, 'x', r.review.updatedAt), /ไม่ได้รับมอบหมายให้คุณ/);
  assert.equal(g.call('apiReviewOpen', admin, app.id).review.adminEditedBy, 'admin2@example.com', 'ผู้ดูแลเห็นว่าใครแก้ แม้กำลังทำหน้าที่กรรมการ');
});

test('ผู้ดูแลที่เป็นกรรมการขอถอนตัวได้ (KBS-83): แจ้งผู้ดูแลทุกคน · แก้ต่อและเปิดไฟล์ไม่ได้ · ยังมอบหมายให้คนอื่นได้', async () => {
  const { g, app, admin, open, logs } = await adminAsReviewer();
  const file = Object.values(open.files).flat()[0];
  assert.ok(file, 'คำขอจำลองต้องมีไฟล์');
  const n = g.mails.length;
  const w = g.call('apiReviewWithdraw', admin, app.id, 'เป็นญาติกับผู้สมัคร', open.review.updatedAt);
  assert.deepEqual([w.role, w.canEdit, w.review.status], ['reviewer', false, 'withdraw']);
  assert.deepEqual(g.mails.slice(n).map((m) => m.to).sort(), ['admin2@example.com', 'admin@example.com']);
  assert.deepEqual(logs().at(-1).slice(1, 5), ['admin@example.com', 'กรรมการ', app.id, 'ขอถอนตัว']);
  throws(() => g.call('apiReviewSave', admin, app.id, { items: { 1.1: { pass: true } }, reasons: { 1.1: 'x' } }, w.review.updatedAt), /คุณขอถอนตัว/);
  throws(() => g.call('apiReviewFile', admin, app.id, file.id), /ขอถอนตัว.*เปิดไฟล์ไม่ได้/);
  assert.equal(g.call('apiAssign', admin, [{ id: app.id, from: 'admin@example.com' }], 'other@example.com', '').assigned, 1);
});

test('ผู้ดูแลที่เป็นกรรมการขอเอกสารเพิ่มได้ (KBS-83): ลงประวัติเป็นกรรมการ และยกเลิกการขอเองได้', async () => {
  const { g, app, admin, open, logs } = await adminAsReviewer();
  const r = g.call('apiDocRequest', admin, app.id, { items: ['2.1'], message: 'ขอภาพถ่ายเพิ่ม', due: '2026-12-25' }, open.review.updatedAt);
  assert.deepEqual([r.state.role, r.state.review.status, r.docReqs[0].by], ['reviewer', 'waiting', 'ทดสอบ ผู้ดูแล']);
  assert.equal(logs().at(-1)[2], 'กรรมการ');
  const c = g.call('apiDocRequestCancel', admin, app.id, 'ได้เอกสารแล้ว', r.state.review.updatedAt);
  assert.deepEqual([c.state.role, c.state.review.status], ['reviewer', 'doing']);
});

test('ค่าที่ส่งกลับหน้าเว็บไม่มี Date และคำขอที่ผู้ใช้ส่งมาแปลก ๆ ไม่ทำให้ Sheet พัง', async () => {
  const { g, app, reviewer, open } = await setup();
  throws(() => g.call('apiReviewSave', reviewer, app.id, null, open.review.updatedAt), /ข้อมูลไม่ถูกต้อง/);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: 'x' }, open.review.updatedAt), /ข้อมูลไม่ถูกต้อง/);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: { '1.1': { pass: true, note: 'x'.repeat(3000) } } }, open.review.updatedAt), /ยาวเกิน/);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: {}, comment: 'x'.repeat(6000) }, open.review.updatedAt), /ยาวเกิน/);
  const r = g.call('apiReviewSave', reviewer, app.id, { items: { '1.1': { pass: true, note: '=IMPORTXML("x")', extra: 1 } } }, open.review.updatedAt);
  assert.deepEqual(r.review.items['1.1'], { pass: true, note: '=IMPORTXML("x")' }, 'เก็บเฉพาะคีย์ที่รู้จัก');
  assert.equal(g.sheets.get('การให้คะแนน').formulas || 0, 0, 'ไม่มีสูตรหลุดเข้า Sheet');
});

/* ---------------- KBS-49: หน้าให้คะแนน + ไฟล์หลักฐานผ่านเว็บแอป ---------------- */

test('เปิดคำขอ (KBS-49): มีเกณฑ์ชุดเดียวกับผู้สมัคร วันครบกำหนด และไม่มีลิงก์ Drive', async () => {
  const { g, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  assert.equal(open.criteria.code, 'A');
  assert.equal(JSON.stringify(open.criteria.sections), JSON.stringify(award.sections));
  assert.deepEqual(open.due, { due: null, daysLeft: null, dueInvalid: false });
  assert.deepEqual(open.origItems, {});
  assert.equal(open.fileMaxMb, 11);
  assert.ok(!/drive\.google\.com/.test(JSON.stringify(open)), 'ไม่ส่งลิงก์ Drive ให้หน้าเว็บ');
});

test('ไฟล์หลักฐาน: ชื่อที่ใช้ดาวน์โหลดมีนามสกุลตรงกับชนิดไฟล์เสมอ แม้แท็บเก็บชื่อแปลกไว้ (KBS-73)', async () => {
  const { g, app, reviewer, open } = await setup();
  const f = Object.values(open.files).flat().find((x) => /\.pdf$/.test(x.name));
  const sh = g.sheets.get('ไฟล์แนบ');
  sh.rows.find((r) => r[7] === f.id)[sh.rows[0].indexOf('ชื่อไฟล์')] = 'certificate\u202e.hta';
  assert.equal(g.drive.files.get(f.id).blob.mime, 'application/pdf');
  assert.equal(g.call('apiReviewFile', reviewer, app.id, f.id).name, 'certificate.hta.pdf');
});

test('ไฟล์หลักฐาน AI: แบบที่ฝัง PDF แสดงในหน้าเหมือน PDF ชื่อที่ดาวน์โหลดยังเป็น .ai · แบบ PostScript ให้ดาวน์โหลด (KBS-126)', async () => {
  const { g, app, reviewer, open } = await setup();
  const f = Object.values(open.files).flat().find((x) => /\.pdf$/.test(x.name)), file = g.drive.files.get(f.id);
  const sh = g.sheets.get('ไฟล์แนบ');
  sh.rows.find((r) => r[7] === f.id)[sh.rows[0].indexOf('ชื่อไฟล์')] = 'ฉลาก.ai';
  const got = (mime, text) => {
    file.blob.mime = mime; file.blob.bytes = Array.from(Buffer.from(text));
    const r = g.call('apiReviewFile', reviewer, app.id, f.id);
    return [r.name, r.mime, r.preview];
  };
  assert.deepEqual(got('application/illustrator', '%PDF-1.6 x'), ['ฉลาก.ai', 'application/pdf', true]);
  assert.deepEqual(got('application/illustrator', '%!PS-Adobe-3.0'), ['ฉลาก.ai', 'application/illustrator', false]);
  // Drive อาจบอกชนิดของ .ai เป็น PostScript
  assert.deepEqual(got('application/postscript', '%PDF-1.6 x'), ['ฉลาก.ai', 'application/pdf', true]);
});

test('ไฟล์หลักฐาน: ส่งผ่านเว็บแอปเฉพาะไฟล์ของคำขอนั้น · ตรวจสิทธิ์ทุกครั้ง · ไฟล์หาย/ถังขยะแจ้ง "เปิดไฟล์ไม่ได้"', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  const all = Object.values(open.files).flat();
  assert.ok(all.length >= 2, 'คำขอที่ส่งแล้วต้องมีไฟล์');
  const f = all[0];
  const file = g.drive.files.get(f.id);
  file.blob.bytes = Array.from(Buffer.from('%PDF-1.4 ทดสอบ'));
  // เนื้อไฟล์กลับมาเป็น base64 ตรงตัว
  const r = g.call('apiReviewFile', reviewer, app.id, f.id);
  assert.equal(r.name, f.name);
  assert.equal(r.mime, file.blob.mime);
  assert.equal(Buffer.from(r.b64, 'base64').toString(), '%PDF-1.4 ทดสอบ');
  assert.equal(r.size, file.getSize());
  assert.equal(r.preview, /pdf|jpeg/.test(r.mime));
  assert.ok(g.call('apiReviewFile', admin, app.id, f.id).b64, 'ผู้ดูแลเปิดได้');
  // ไฟล์ของคำขออื่น / fileId แปลก → ไม่ส่ง (ไม่ใช่ทางเปิดไฟล์อะไรก็ได้ใน Drive)
  const other = SENT.find((m) => m.id !== app.id && m.award === 'A');
  const otherFile = g.sheets.get('ไฟล์แนบ').rows.find((row) => row[0] === other.id);
  throws(() => g.call('apiReviewFile', reviewer, app.id, otherFile[7]), /ไม่พบไฟล์นี้ในคำขอ/);
  throws(() => g.call('apiReviewFile', reviewer, other.id, otherFile[7]), /ยังไม่ได้มอบหมาย|ไม่ได้รับมอบหมาย/);
  for (const bad of ['', null, 'fold1', { x: 1 }]) throws(() => g.call('apiReviewFile', reviewer, app.id, bad), /ไม่พบไฟล์/);
  // ผู้บริหาร / ไม่ได้เข้าระบบ
  throws(() => g.call('apiReviewFile', login(g, 'viewer@example.com'), app.id, f.id), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiReviewFile', 'nope', app.id, f.id), /หมดเวลาเข้าระบบ|เข้าสู่ระบบ/);
  // ไฟล์ถูกย้ายลงถังขยะ / หายจาก Drive
  file.setTrashed(true);
  throws(() => g.call('apiReviewFile', reviewer, app.id, f.id), /เปิดไฟล์ไม่ได้.*ถังขยะ/);
  g.drive.files.delete(f.id);
  throws(() => g.call('apiReviewFile', reviewer, app.id, f.id), /เปิดไฟล์ไม่ได้.*ไม่พบไฟล์ใน Drive/);
  // ไฟล์ที่ผู้สมัครลบแล้ว (สถานะ "ลบแล้ว") ไม่อยู่ในรายการ
  const fr = g.sheets.get('ไฟล์แนบ');
  const row = fr.rows.find((x) => x[7] === all[1].id);
  row[9] = 'ลบแล้ว';
  throws(() => g.call('apiReviewFile', reviewer, app.id, all[1].id), /ไม่พบไฟล์นี้ในคำขอ/);
  // ขอถอนตัวแล้ว กรรมการเปิดไฟล์ไม่ได้ (มีส่วนได้เสีย)
  const f3 = all[2];
  if (f3) {
    const cur = g.call('apiReviewOpen', reviewer, app.id).review.updatedAt;
    g.call('apiReviewWithdraw', reviewer, app.id, 'เป็นญาติผู้สมัคร', cur);
    throws(() => g.call('apiReviewFile', reviewer, app.id, f3.id), /ขอถอนตัว/);
    assert.equal(g.call('apiReviewFile', admin, app.id, f3.id).id, f3.id, 'ผู้ดูแลยังเปิดได้');
  }
});

test('ไฟล์ที่ไม่มีเนื้อในสถานะจำลอง: ใช้ fileBytes ของ preview · ไฟล์ใหญ่เกินแจ้งให้ผู้ดูแล', async () => {
  const { g, app, reviewer, open } = await setup();
  const f = Object.values(open.files).flat()[0];
  const file = g.drive.files.get(f.id);
  file.blob = { name: file.blob.name, mime: file.blob.mime, length: 12 * 1024 * 1024 };
  throws(() => g.call('apiReviewFile', reviewer, app.id, f.id), /ใหญ่เกิน.*12 MB/);
  file.blob.length = 2048;
  assert.equal(g.call('apiReviewFile', reviewer, app.id, f.id).b64, '', 'ไม่มี fileBytes → ไฟล์ว่าง');
});

test('ผู้ดูแลแก้คะแนน: origItems = คะแนนกรรมการก่อนผู้ดูแลแก้ (ค่าแรก) ทั้งฝั่งกรรมการและผู้ดูแล', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const lv = award.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  const L = lv.levels[0];
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { [lv.id]: { level: L.id, score: L.hi, note: 'กรรมการ' } } }, open.review.updatedAt);
  r = g.call('apiReviewSave', admin, app.id, { items: { [lv.id]: { level: L.id, score: L.lo, note: 'ผู้ดูแล 1' } }, reasons: { [lv.id]: 'ตรวจซ้ำ' } }, r.review.updatedAt);
  r = g.call('apiReviewSave', admin, app.id, { items: { [lv.id]: { level: L.id, score: L.hi, note: 'ผู้ดูแล 2' } }, reasons: { [lv.id]: 'แก้กลับ' } }, r.review.updatedAt);
  for (const tok of [admin, reviewer]) {
    const o = g.call('apiReviewOpen', tok, app.id);
    assert.deepEqual(o.review.adminItems, [lv.id]);
    assert.deepEqual(o.origItems, { [lv.id]: { level: L.id, score: L.hi, note: 'กรรมการ' } });
  }
});

/** ข้อระดับข้อแรกของรางวัล A · save(token, คะแนน, เหตุผล) บันทึกข้อนั้นต่อจากครั้งก่อน · log() แถวประวัติของข้อนั้น */
async function oneItem() {
  const { g, app, admin, reviewer, open } = await setup();
  const lv = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  const L = lv.levels[0];
  let base = open.review.updatedAt;
  return {
    g, app, admin, reviewer, lv, hi: L.hi, lo: L.lo,
    value: (score, note) => ({ level: L.id, score, note }),
    save(tok, value, reason) {
      const r = g.call('apiReviewSave', tok, app.id, { items: { [lv.id]: value }, reasons: reason ? { [lv.id]: reason } : {} }, base);
      base = r.review.updatedAt;
      return r;
    },
    log: () => rows(g, 'ประวัติการให้คะแนน').map((r) => r.map(String)).filter((r) => r[4] === lv.id)
  };
}

test('กรรมการแก้ข้อที่ผู้ดูแลแก้ไว้: ลงประวัติว่าใครแก้จากอะไรเป็นอะไร และข้อนั้นไม่ใช่ "แก้โดยผู้ดูแล" อีก (KBS-74)', async () => {
  const { g, app, admin, reviewer, hi, lo, value, save, log } = await oneItem();
  save(reviewer, value(hi, 'แรก'));
  assert.equal(log().length, 0, 'คะแนนที่กรรมการให้เองไม่ลงประวัติ (บันทึกอัตโนมัติทุกครั้งที่พิมพ์)');
  save(admin, value(lo, 'ผู้ดูแล'), 'ตรวจซ้ำ');
  const r = save(reviewer, value(hi, 'ยืนยันตามเดิม'));
  assert.equal(log().length, 2);
  const [, by, role, id, , from, to] = log().pop();
  assert.deepEqual([by, role, id], ['reviewer@example.com', 'กรรมการ', app.id]);
  assert.deepEqual([JSON.parse(from).score, JSON.parse(to).score], [lo, hi]);
  assert.deepEqual(r.review.adminItems, []);
  for (const tok of [admin, reviewer]) assert.deepEqual(g.call('apiReviewOpen', tok, app.id).origItems, {});
  save(reviewer, value(hi, 'ยืนยันตามเดิม พิมพ์ต่อ'));
  assert.equal(log().length, 2, 'แก้คะแนนของตัวเองต่อ ไม่เพิ่มแถว');
});

test('กรรมการแก้แค่ความเห็นของข้อที่ผู้ดูแลแก้: คะแนนยังเป็นของผู้ดูแล ป้ายอยู่ต่อ ไม่ลงประวัติ · ล้างคะแนนข้อนั้นนับว่าแก้ (KBS-74)', async () => {
  const { g, app, reviewer, admin, lv, hi, lo, value, save, log } = await oneItem();
  save(reviewer, value(hi, 'แรก'));
  save(admin, value(lo, 'ผู้ดูแล'), 'ตรวจซ้ำ');
  assert.deepEqual(save(reviewer, value(lo, 'รับทราบ')).review.adminItems, [lv.id]);
  assert.equal(log().length, 1);
  assert.deepEqual(g.call('apiReviewOpen', reviewer, app.id).origItems, { [lv.id]: value(hi, 'แรก') });
  assert.deepEqual(save(reviewer, null).review.adminItems, []);
  assert.equal(log().length, 2);
  assert.equal(log().pop()[6], '', 'ค่าใหม่ว่าง = ล้างคะแนน');
});

test('ผู้ดูแลแก้ซ้ำหลังกรรมการแก้กลับ: "คะแนนกรรมการเดิม" คือค่าล่าสุดของกรรมการ (KBS-74)', async () => {
  const { g, app, admin, reviewer, lv, hi, lo, value, save } = await oneItem();
  save(reviewer, value(hi, 'แรก'));
  save(admin, value(lo, 'ผู้ดูแล 1'), 'ตรวจซ้ำ');
  save(reviewer, value(hi, 'ยืนยัน'));
  save(reviewer, value(hi, 'ยืนยัน พิมพ์ต่อ'));
  save(admin, value(lo, 'ผู้ดูแล 2'), 'ตรวจซ้ำอีก');
  save(admin, value(hi, 'ผู้ดูแล 3'), 'แก้อีก');
  for (const tok of [admin, reviewer]) {
    const o = g.call('apiReviewOpen', tok, app.id);
    assert.deepEqual(o.review.adminItems, [lv.id]);
    assert.deepEqual(o.origItems, { [lv.id]: value(hi, 'ยืนยัน พิมพ์ต่อ') });
  }
});

test('กรรมการเห็นว่าผู้ดูแลแก้ แต่ไม่ได้รับอีเมลของผู้ดูแล (KBS-74)', async () => {
  const { g, app, admin, reviewer, lo, value, save } = await oneItem();
  save(admin, value(lo, 'ผู้ดูแล'), 'ตรวจซ้ำ');
  assert.equal(JSON.stringify(g.call('apiReviewOpen', reviewer, app.id)).includes('admin@example.com'), false);
  assert.equal(JSON.stringify(save(reviewer, value(lo, 'กรรมการ'))).includes('admin@example.com'), false);
  assert.equal(g.call('apiReviewOpen', admin, app.id).review.adminEditedBy, 'admin@example.com');
});

/** คะแนนรวมที่ผู้สมัครประเมิน รวมจากคะแนนรายข้อที่หน้าให้คะแนนได้รับ */
function selfTotal(open) {
  let lo = 0, hi = 0;
  for (const s of open.criteria.sections) for (const it of s.items) {
    if (it.type === 'gate') continue;
    lo += open.self[it.id].lo || 0;
    hi += open.self[it.id].hi || 0;
  }
  return { lo, hi };
}

test('คะแนนรวมล่าสุดในงานของฉัน (KBS-171): ยังไม่ให้คะแนน = ที่ผู้สมัครประเมิน · ให้แล้วบางข้อ = ข้อนั้นใช้คะแนนกรรมการ ที่เหลือนับตามผู้สมัคร · ส่งผลแล้ว = คะแนนที่ส่ง', async () => {
  const { g, app, reviewer, open } = await setup('A');
  const mine = () => g.call('apiMyWork', reviewer).items.find((x) => x.id === app.id);
  const first = mine();
  assert.ok(open.app.self && open.app.self.hi > 0);
  assert.deepEqual(first.score, open.app.self, 'ยังไม่ให้คะแนน = ที่ผู้สมัครประเมิน');
  assert.deepEqual(selfTotal(open), open.app.self, 'รวมรายข้อเท่ากับคอลัมน์ในแท็บใบสมัคร');
  assert.equal('self' in first, false, 'ไม่ส่งคะแนนของผู้สมัครแยกอีกช่อง');

  const items = open.criteria.sections.flatMap((s) => s.items).filter((it) => !it.adminCheck);
  const ch = items.find((it) => it.type === 'choice' && it.options.some((o) => !o.disqualify && (o.points || 0) !== open.self[it.id].lo));
  const lv = items.find((it) => it.type === 'level' && open.self[it.id].lo < open.self[it.id].hi);
  assert.ok(ch && lv, 'seed ต้องมีข้อเลือก 1 ข้อ และข้อระดับที่คะแนนเป็นช่วง');
  const opt = ch.options.find((o) => !o.disqualify && (o.points || 0) !== open.self[ch.id].lo), pts = opt.points || 0;
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { [ch.id]: { choice: opt.id, note: 'ทดสอบ' } } }, open.review.updatedAt);
  const one = { lo: open.app.self.lo - open.self[ch.id].lo + pts, hi: open.app.self.hi - open.self[ch.id].hi + pts };
  assert.deepEqual(mine().score, one, 'ข้อที่ให้แล้วใช้คะแนนกรรมการ ข้ออื่นนับตามผู้สมัคร');
  // ข้อที่เป็นช่วง: กรรมการเลือกคะแนนแล้วช่วงแคบลง
  const s = open.self[lv.id];
  r = g.call('apiReviewSave', reviewer, app.id, { items: { [lv.id]: { level: s.choice, score: s.hi } } }, r.review.updatedAt);
  assert.deepEqual(mine().score, { lo: one.lo - s.lo + s.hi, hi: one.hi });

  // ให้ครบแล้วส่งผล = คะแนนที่ส่ง
  r = g.call('apiReviewSave', reviewer, app.id, { items: full(g.ctx.QA_AWARDS[open.app.awardId]) }, r.review.updatedAt);
  const done = g.call('apiReviewSubmit', reviewer, app.id, r.review.updatedAt);
  assert.deepEqual(mine().score, { lo: done.summary.total, hi: done.summary.total });
  assert.equal(mine().status, 'done');

  // คะแนนรายข้ออ่านไม่ออก = ไม่เดา
  const sh = g.sheets.get('การให้คะแนน');
  sh.rows.find((x) => String(x[0]) === app.id)[sh.rows[0].indexOf('คะแนนรายข้อ (JSON)')] = '{เสีย';
  assert.equal(mine().score, null);
});

test('ยืนยันข้อที่เหลือตามผู้สมัคร (KBS-171): บันทึกเป็นคะแนนของกรรมการ และลงประวัติว่ายืนยันข้อใด · ไม่มีข้อเปลี่ยนไม่ลงประวัติ', async () => {
  const { g, app, reviewer, open } = await setup('P');
  const all = full(g.ctx.QA_AWARDS[open.app.awardId]), ids = Object.keys(all);
  let r = g.call('apiReviewSave', reviewer, app.id, { items: { [ids[0]]: all[ids[0]] } }, open.review.updatedAt);
  const before = rows(g, 'ประวัติการให้คะแนน').length;
  const rest = Object.fromEntries(ids.slice(1).map((id) => [id, all[id]]));
  r = g.call('apiReviewSave', reviewer, app.id, { items: rest, asSelf: true }, r.review.updatedAt);
  assert.equal(r.summary.complete, true);
  assert.deepEqual(r.review.items[ids[1]], all[ids[1]], 'เก็บเป็นคะแนนของกรรมการตามปกติ');
  const log = rows(g, 'ประวัติการให้คะแนน').slice(before);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].slice(1, 5), ['other@example.com', 'กรรมการ', app.id, 'ยืนยันตามผู้สมัคร']);
  // KBS-180: ลงเฉพาะข้อที่ค่าที่บันทึกตรงกับที่ผู้สมัครเลือกจริง (ชุดนี้ให้คะแนนเต็มทุกข้อ จึงมีทั้งข้อที่ตรงและไม่ตรง)
  const map = Object.fromEntries(g.ctx.QA_AWARDS[open.app.awardId].sections.flatMap((s) => s.items).map((it) => [it.id, it]));
  const sorted = (x) => JSON.stringify([...(x || [])].sort());
  const sameAs = (it, v, s, a = {}) => it.type === 'gate' ? v.pass === true && s.ok
    : !s.answered || s.disqualify ? false
      : it.type === 'checks' ? sorted(v.checks) === sorted(a.checks)
        : it.type === 'level' ? (s.below ? v.level === 'below' : v.level === s.choice && s.lo === s.hi && v.score === s.lo)
          : v.choice === s.choice;
  const expected = ids.slice(1).filter((id) => sameAs(map[id], all[id], open.self[id], open.answers[id]));
  assert.ok(expected.length > 0 && expected.length < ids.length - 1, 'ชุดทดสอบต้องมีทั้งข้อที่ตรงและไม่ตรงกับผู้สมัคร');
  assert.equal(log[0][6], expected.join(', '));
  r = g.call('apiReviewSave', reviewer, app.id, { items: rest, asSelf: true }, r.review.updatedAt);
  assert.equal(rows(g, 'ประวัติการให้คะแนน').length, before + 1, 'ไม่มีข้อเปลี่ยน ไม่ลงประวัติซ้ำ');
  const act = g.call('apiProgressDashboard', login(g, 'admin@example.com'), { refresh: true });
  assert.ok(JSON.stringify(act).includes('ยืนยันข้อที่เหลือตามผู้สมัคร'), 'หน้าติดตามบอกเป็นคำที่อ่านเข้าใจ');
});
