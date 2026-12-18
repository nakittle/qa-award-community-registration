// ทดสอบระบบเจ้าหน้าที่ ระยะ 2.2 (KBS-48): ให้คะแนนฝั่งเซิร์ฟเวอร์ — ตรวจคะแนนตามเกณฑ์ ร่าง ส่งแล้วล็อก ผู้ดูแลแก้/ปลดล็อก ขอถอนตัว
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const firstOf = (code) => SENT.find((m) => m.award === code);

async function staffGas() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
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
  assert.deepEqual(open.review.items, {});
  assert.ok(open.review.updatedAt);
  assert.equal(open.canEdit, true);
  for (const k of ['phone', 'coordinator', 'email']) assert.equal(k in open.app.applicant, false, 'ไม่ส่ง ' + k);
  assert.ok(open.app.applicant.name, 'ชื่อสถานประกอบการ (กรรมการต้องใช้ตรวจหลักฐาน/แจ้งส่วนได้เสีย)');
  assert.equal(JSON.stringify(open).includes('0800'), false, 'ไม่มีเบอร์โทร');
  assert.ok(open.answers && typeof open.answers === 'object');
  assert.ok(open.files && typeof open.files === 'object');
  for (const list of Object.values(open.files)) for (const f of list) assert.deepEqual(Object.keys(f).sort(), ['id', 'name', 'sizeKb', 'uploadedAt']);
  const anyScored = Object.values(open.self).find((s) => s.type !== 'gate');
  assert.ok(anyScored && 'lo' in anyScored && 'hi' in anyScored);
  assert.deepEqual(open.thresholds, { A: 70, B: 80, P: 70, E: 70 });
  assert.equal(open.noteBelowSelf, true);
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

test('ให้ต่ำกว่าที่ผู้สมัครประเมินตนเองต้องมีความเห็น (D10 — ปิดได้ที่แท็บตั้งค่า reviewNoteBelowSelf)', async () => {
  const { g, app, reviewer, open } = await setup();
  const award = g.ctx.QA_AWARDS.annual;
  const lowerOf = (i) => (i.options || []).filter((o) => !o.disqualify && (o.points || 0) < open.self[i.id].lo).pop();
  const it = award.sections.flatMap((s) => s.items).find((i) => i.type === 'choice' && open.self[i.id] && open.self[i.id].answered && lowerOf(i));
  assert.ok(it, 'ต้องมีข้อ choice ที่ผู้สมัครประเมินสูงกว่าตัวเลือกต่ำสุด');
  const lower = lowerOf(it);
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: { choice: lower.id } } }, open.review.updatedAt), /ต่ำกว่าที่ผู้สมัครประเมิน.*ความเห็น/);
  const ok = g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: { choice: lower.id, note: 'หลักฐานไม่ครบ' } } }, open.review.updatedAt);
  g.setSetting('reviewNoteBelowSelf', 'FALSE');
  g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: { choice: lower.id } } }, ok.review.updatedAt);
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

test('ขอถอนตัว (มีส่วนได้เสีย): ต้องมีเหตุผล · แจ้งผู้ดูแลทางอีเมล · กรรมการแก้ต่อไม่ได้ · ผู้ดูแลมอบหมายคนใหม่ได้', async () => {
  const { g, app, admin, reviewer, open } = await setup();
  throws(() => g.call('apiReviewWithdraw', reviewer, app.id, ' ', open.review.updatedAt), /เหตุผล/);
  const before = g.mails.length;
  const w = g.call('apiReviewWithdraw', reviewer, app.id, 'เป็นญาติกับผู้สมัคร', open.review.updatedAt);
  assert.equal(w.review.status, 'withdraw');
  assert.equal(w.canEdit, false);
  const mails = g.mails.slice(before);
  assert.deepEqual(mails.map((m) => m.to), ['admin@example.com'], 'แจ้งผู้ดูแลที่ใช้งานอยู่');
  assert.match(mails[0].body, new RegExp(app.id));
  assert.equal(mails[0].body.includes('ญาติ'), true, 'บอกเหตุผล');
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: {} }, w.review.updatedAt), /ขอถอนตัว/);
  const list = g.call('apiAssignList', admin);
  assert.equal(list.apps.find((x) => x.id === app.id).status, 'withdraw');
  const r = g.call('apiAssign', admin, [{ id: app.id, from: 'reviewer@example.com' }], 'other@example.com', '');
  assert.equal(r.assigned, 1);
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
