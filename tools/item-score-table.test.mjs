// KBS-103: ตารางคะแนนรายข้อของทุกคำขอที่ส่งผลแล้ว แยกประเภท (หน้าติดตามการให้คะแนน) + ส่งออกรายข้อ
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 80, seed: 2571, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const ofAward = (code) => SENT.filter((m) => m.award === code);

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function full(award, pick) {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: pick === 'top' ? it.options.map((o) => o.id) : [it.options[it.options.length - 1].id] };
    else if (it.type === 'level') { const lv = it.levels[pick === 'top' ? 0 : it.levels.length - 1]; out[it.id] = { level: lv.id, score: pick === 'top' ? lv.hi : lv.lo }; }
    else { const os = it.options.filter((o) => !o.disqualify); const o = pick === 'top' ? os[0] : os[os.length - 1]; out[it.id] = { choice: o.id }; }
  }
  return out;
}
/** ข้อที่มีคะแนนของประเภท (ไม่รวมข้อคุณสมบัติ) ตามลำดับในเกณฑ์ */
const scored = (award) => JSON.parse(JSON.stringify(award.sections.filter((s) => s.max > 0).flatMap((s) => s.items.filter((it) => it.type !== 'gate'))));

async function setup() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com');
  const rev = login(g, 'reviewer@example.com');
  const A = ofAward('A').slice(0, 3);
  g.call('apiAssign', admin, A.map((a) => ({ id: a.id, from: '' })), 'reviewer@example.com', '');
  const award = g.ctx.QA_AWARDS.annual;
  const score = (id, items) => {
    const r = g.call('apiReviewSave', rev, id, { items }, g.call('apiReviewOpen', rev, id).review.updatedAt);
    g.call('apiReviewSubmit', rev, id, r.review.updatedAt);
  };
  score(A[0].id, full(award, 'top'));
  g.clock.advance(60 * 1000);
  score(A[1].id, full(award, 'low'));
  return { g, admin, rev, A, award, viewer: login(g, 'viewer@example.com') };
}

test('ผู้ดูแล: ส่งรายการข้อของแต่ละประเภท และคะแนนกรรมการรายข้อของคำขอที่ส่งผลแล้ว รวมได้เท่าคะแนนรวม', async () => {
  const { g, admin, A, award } = await setup();
  const d = JSON.parse(JSON.stringify(g.call('apiProgressDashboard', admin, {})));
  const items = scored(award);
  assert.ok(d.items && Array.isArray(d.items.A), 'มีรายการข้อของประเภท A');
  assert.deepEqual(d.items.A.map((x) => x.id), items.map((it) => it.id), 'ข้อเรียงตามเกณฑ์ ไม่มีข้อคุณสมบัติ');
  assert.deepEqual(d.items.A.map((x) => x.max), items.map((it) => it.max), 'คะแนนเต็มของแต่ละข้อ');
  assert.ok(d.items.A.every((x) => typeof x.t === 'string' && x.t.length > 0 && x.t.length <= 80), 'ชื่อข้อสั้นพอใส่หัวตาราง');
  for (const code of ['B', 'P', 'E']) assert.ok(d.items[code] && d.items[code].length > 0, 'มีรายการข้อของประเภท ' + code);

  const by = Object.fromEntries(d.apps.map((a) => [a.id, a]));
  const top = by[A[0].id], low = by[A[1].id];
  assert.equal(top.it.length, items.length);
  assert.deepEqual(top.it, items.map((it) => it.max), 'ให้เต็มทุกข้อ = คะแนนเต็มของแต่ละข้อ');
  const sum = (xs) => Math.round(xs.reduce((s, v) => s + (v || 0), 0) * 10) / 10;
  assert.equal(sum(top.it), top.total);
  assert.equal(sum(low.it), low.total, 'ผลรวมรายข้อ = คะแนนรวม');
  assert.ok(low.it.some((v, i) => v < items[i].max), 'ให้ต่ำบางข้อ');
  assert.equal('it' in by[A[2].id], false, 'ยังไม่ส่งผล = ไม่มีคะแนนรายข้อ');
});

test('สิทธิ์: ผู้บริหารเห็นรายข้อเฉพาะคำขอที่ส่งผลแล้ว · กรรมการไม่ได้รับรายข้อของคำขอใด', async () => {
  const { g, rev, viewer, A } = await setup();
  const v = g.call('apiProgressDashboard', viewer, {});
  assert.ok(v.items && v.items.A.length > 0);
  const done = v.apps.filter((a) => a.st === 'done');
  assert.ok(done.length >= 2 && done.every((a) => Array.isArray(a.it)), 'คำขอที่ส่งผลแล้วมีรายข้อ');
  assert.ok(v.apps.filter((a) => a.st !== 'done').every((a) => !('it' in a)), 'ยังไม่ส่งผล = ไม่มีรายข้อ');
  const r = g.call('apiProgressDashboard', rev, {});
  assert.equal('items' in r, false);
  assert.ok(r.apps.every((a) => !('it' in a) && !('total' in a)), 'กรรมการไม่ได้รับคะแนนรายข้อ/คะแนนรวม');
  assert.ok(r.apps.some((a) => a.id === A[0].id));
});

test('ส่งออกผลประเภทเดียว: มีคอลัมน์ "ข้อ x (เต็ม n)" ทุกข้อ · ทุกประเภทรวมกันไม่มีคอลัมน์รายข้อ', async () => {
  const { g, admin, A, award } = await setup();
  const items = scored(award);
  g.call('apiProgressExport', admin, { award: 'A' });
  const sh = g.sheets.get('ส่งออกผลคะแนน');
  const head = sh.rows[1];
  const cols = items.map((it) => 'ข้อ ' + it.id + ' (เต็ม ' + it.max + ')');
  for (const c of cols) assert.ok(head.includes(c), 'ไม่มีคอลัมน์ ' + c);
  const first = head.indexOf(cols[0]);
  assert.ok(first > head.indexOf('ผู้ดูแลแก้ล่าสุด'), 'คอลัมน์รายข้อต่อท้ายคอลัมน์เดิม');
  const body = sh.rows.slice(2);
  assert.ok(body.every((r) => r.length === head.length), 'ทุกแถวยาวเท่าหัวตาราง');
  const row = (id) => body.find((r) => r[1] === id);
  assert.deepEqual(JSON.parse(JSON.stringify(row(A[0].id).slice(first, first + items.length))), items.map((it) => it.max));
  assert.ok(row(A[2].id).slice(first).every((v) => v === ''), 'ยังไม่ส่งผล = ช่องว่าง');

  g.call('apiProgressExport', admin, {});
  assert.equal(g.sheets.get('ส่งออกผลคะแนน').rows[1].some((h) => /^ข้อ /.test(String(h))), false, 'หลายประเภทรวมกัน ข้อไม่ตรงกัน จึงไม่ใส่รายข้อ');
});
