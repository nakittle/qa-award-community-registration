// ทดสอบผลตรวจประวัติคดีโดยผู้ดูแล (KBS-142): ข้อ A 1.6 · B 6 · P/E 1.4 และ 2.1
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';
import { fullScore, clearCases } from './case-helper.mjs';

const END_DAY = '2026-12-18', TAB = 'ตรวจประวัติคดี';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const first = (code) => SEED.manifest.find((m) => m.status === 'submitted' && m.award === code);
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
/** คำขอประเภท code ที่กรรมการให้คะแนนเต็มทุกข้อของตน · submit = ส่งผลแล้ว */
async function setup(code = 'A', submit = true) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  g.sheets.get('เจ้าหน้าที่').rows.push(['any@example.com', 'ทดสอบ กรรมการ ทุกเขต', 'reviewer', '', 'TRUE', '']);
  const admin = login(g, 'admin@example.com'), rev = login(g, 'any@example.com'), app = first(code);
  const award = Object.values(g.ctx.QA_AWARDS).find((a) => a.code === code);
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], 'any@example.com', '');
  let st = g.call('apiReviewSave', rev, app.id, { items: fullScore(award) }, g.call('apiReviewOpen', rev, app.id).review.updatedAt);
  if (submit) st = g.call('apiReviewSubmit', rev, app.id, st.review.updatedAt);
  const list = () => plain(g.call('apiCaseList', admin));
  const row = (id = app.id) => list().apps.find((a) => a.id === id);
  const put = (key, note = '', id = app.id) => plain(g.call('apiCaseSave', admin, [{ id, saw: (row(id).res || {}).at || '' }], key, note));
  return { g, admin, rev, app, award, st: plain(st), list, row, put };
}
const cells = (g, tab, id) => {
  const sh = g.sheets.get(tab), r = sh.rows.find((x) => String(x[0]) === id);
  return Object.fromEntries(sh.rows[0].map((h, i) => [h, r[i]]));
};

test('ข้อประวัติคดีเป็นของผู้ดูแล: A 1.6 · B 6 · P/E 1.4 และ 2.1 เท่านั้น', async () => {
  const { g } = await setup('A', false);
  const ids = {};
  for (const a of Object.values(g.ctx.QA_AWARDS)) ids[a.code] = a.sections.flatMap((s) => s.items).filter((i) => i.adminCheck).map((i) => i.id).join();
  assert.deepEqual(ids, { A: '1.6', B: '6', P: '1.4,2.1', E: '1.4,2.1' });
});

test('กรรมการให้คะแนนข้อนี้ไม่ได้ และส่งผลได้โดยไม่ต้องรอผู้ดูแล → ผล "รอตรวจประวัติคดี" ไม่มีอันดับ', async () => {
  for (const code of ['A', 'B', 'P', 'E']) {
    const { g, admin, rev, app, award, st } = await setup(code);
    assert.equal(st.review.status, 'done', code);
    assert.equal(st.summary.result, 'casePending', code);
    assert.deepEqual(st.summary.missing, [], code);
    const id = award.sections.flatMap((s) => s.items).find((i) => i.adminCheck).id;
    for (const tok of [rev, admin]) {
      g.call('apiReviewUnlock', admin, app.id, 'ทดสอบ', g.call('apiReviewOpen', admin, app.id).review.updatedAt);
      throws(() => g.call('apiReviewSave', tok, app.id, { items: { [id]: { pass: true } }, reasons: { [id]: 'x' } }, g.call('apiReviewOpen', tok, app.id).review.updatedAt), /ตรวจประวัติคดี/);
      const now = g.call('apiReviewOpen', rev, app.id);
      g.call('apiReviewSubmit', rev, app.id, now.review.updatedAt);
    }
    assert.equal(cells(g, 'การให้คะแนน', app.id)['ผล'] ?? cells(g, 'การให้คะแนน', app.id)['ผลรางวัล'], 'รอตรวจประวัติคดี', code);
    const work = g.call('apiMyWork', rev).items.find((x) => x.id === app.id);
    assert.equal(work.checked, work.total, code + ' นับเฉพาะข้อของกรรมการ');
  }
});

test('ผลตรวจ → คะแนน: ไม่พบประวัติ = ผ่าน/เต็ม · มีคดี = ไม่ผ่านคุณสมบัติ · P/E เคยถูกกล่าวหา = ข้อ 2.1 ได้ 0', async () => {
  for (const code of ['A', 'B', 'P', 'E']) {
    const { g, admin, app, put, row, st } = await setup(code);
    const open = () => plain(g.call('apiReviewOpen', admin, app.id)), sheet = () => cells(g, 'การให้คะแนน', app.id);
    assert.deepEqual(put('clean'), { saved: 1, skipped: [], reopened: [], mailErrors: [] });
    assert.equal(open().summary.total, 100, code);
    assert.equal(open().summary.result, 'pass', code);
    assert.equal(Number(sheet()['คะแนนรวม']), 100, code + ' คอลัมน์สรุปในแท็บตรงกัน');
    assert.equal(open().review.updatedAt, st.review.updatedAt, 'ไม่ชนกับหน้าจอที่กรรมการเปิดอยู่');
    if (code === 'P' || code === 'E') {
      put('accused', 'หนังสือ สสจ. ทดสอบ 1');
      assert.equal(open().summary.total, 85, code);
      assert.equal(open().summary.gates.fail.length, 0, code);
    } else throws(() => { const r = put('accused', 'x'); if (r.saved === 0) throw new Error(r.skipped[0].reason); }, /ถือว่าตัดสิทธิ์/);
    put('case', 'หนังสือ สสจ. ทดสอบ 2');
    assert.equal(open().summary.result, 'notQualified', code);
    assert.deepEqual([row().res.key, row().res.note], ['case', 'หนังสือ สสจ. ทดสอบ 2'], code);
    put('', 'บันทึกผิดคำขอ');
    assert.equal(row().res, null, code);
    assert.equal(open().summary.result, 'casePending', code);
  }
});

test('หน้าติดตาม นำเสนอ จัดการคำขอ สถิติ งานของฉัน และไฟล์ส่งออก ใช้ผลตรวจชุดเดียวกัน', async () => {
  const { g, admin, rev, app, put } = await setup('A');
  const seen = () => {
    // สถิติรายข้อ: ค่าที่กรรมการให้ของข้อ 1.6 มาจากผลตรวจของผู้ดูแล (setup มีคำขอที่ส่งผลแล้วรายการเดียว)
    const stats = plain(g.call('apiItemStats', admin));
    const at = stats.awards.A.flatMap((s) => s.items).findIndex((i) => i.id === '1.6');
    const done = stats.rows.filter((r) => r.done && r.award === 'A');
    assert.equal(done.length, 1);
    assert.equal(stats.unreadable, 0);
    stat = done[0].v[at][3];
    // งานของฉัน: คะแนนรวมตรงกับหน้าจัดการคำขอ (KBS-179)
    const work = plain(g.call('apiMyWork', rev)).items.find((x) => x.id === app.id);
    const listed = plain(g.call('apiAssignList', admin)).apps.find((a) => a.id === app.id);
    assert.deepEqual(work.score, { lo: listed.score, hi: listed.score });
    const prog = plain(g.call('apiProgressDashboard', admin, { refresh: true })).apps.find((a) => a.id === app.id);
    const show = plain(g.call('apiPresentList', admin, 'A', { refresh: true })).apps.find((a) => a.id === app.id);
    const man = plain(g.call('apiAssignList', admin)).apps.find((a) => a.id === app.id);
    const slide = plain(g.call('apiPresentApp', admin, app.id));
    const it = slide.sections.flatMap((s) => s.items).find((x) => x.id === '1.6');
    assert.equal('edit' in it, false, 'แก้ข้อนี้บนสไลด์ไม่ได้');
    return [prog.result, show.result, man.result, slide.result, it.pass ?? null, it.byAdmin, stat];
  };
  let stat;
  assert.deepEqual(seen(), ['casePending', 'casePending', 'casePending', 'casePending', null, 'wait', null]);
  put('clean');
  assert.deepEqual(seen(), ['pass', 'pass', 'pass', 'pass', true, 'done', 1]);
  put('case', 'ทดสอบ');
  assert.deepEqual(seen(), ['notQualified', 'notQualified', 'notQualified', 'notQualified', false, 'done', 0]);
  g.call('apiProgressExport', admin, { award: 'A', product: 'all', province: 'all' });
  assert.match(JSON.stringify(g.sheets.get('ส่งออกผลคะแนน').rows), /ไม่ผ่านคุณสมบัติ/);
});

test('ตรวจได้ก่อนมอบหมาย และเปลี่ยนกรรมการแล้วผลตรวจยังอยู่', async () => {
  const { g, admin, rev, app, award, put, list } = await setup('B', false);
  g.sheets.get('เจ้าหน้าที่').rows.push(['any2@example.com', 'ทดสอบ กรรมการ ทุกเขต สอง', 'reviewer', '', 'TRUE', '']);
  const free = list().apps.find((a) => a.id !== app.id && a.award === 'B');
  put('clean', '', free.id);
  put('clean');
  g.call('apiAssign', admin, [{ id: free.id, from: '' }], 'any@example.com', '');
  const st = g.call('apiReviewSave', rev, free.id, { items: fullScore(award) }, g.call('apiReviewOpen', rev, free.id).review.updatedAt);
  assert.equal(g.call('apiReviewSubmit', rev, free.id, st.review.updatedAt).summary.result, 'pass');
  g.call('apiAssign', admin, [{ id: app.id, from: 'any@example.com', saw: 'doing' }], 'any2@example.com', 'ทดสอบเปลี่ยนคน');
  assert.equal(list().apps.find((a) => a.id === app.id).res.key, 'clean');
});

test('บันทึกหลายคำขอพร้อมกัน: ผลที่คนอื่นบันทึกก่อนไม่ถูกทับ · เลขซ้ำ/ไม่มีจริงข้าม · ประวัติเก็บเฉพาะการแก้', async () => {
  const { g, admin, list } = await setup('A', false);
  const apps = list().apps.slice(0, 4), LOG = 'ประวัติการให้คะแนน', n0 = g.sheets.get(LOG).rows.length;
  const r = plain(g.call('apiCaseSave', admin, [...apps, apps[0], { id: 'QA70-A-9999' }].map((a) => ({ id: a.id, saw: '' })), 'clean', ''));
  assert.deepEqual([r.saved, r.skipped.map((s) => s.id)], [4, ['QA70-A-9999']]);
  assert.equal(g.sheets.get(TAB).rows.length, 5);
  assert.equal(g.sheets.get(LOG).rows.length, n0, 'บันทึกครั้งแรกไม่ลงประวัติซ้ำกับแท็บผลตรวจ');
  const late = plain(g.call('apiCaseSave', admin, [{ id: apps[0].id, saw: '' }], 'case', 'ช้ากว่า'));
  assert.equal(late.saved, 0);
  assert.match(late.skipped[0].reason, /หน้าจออื่น/);
  g.clock.advance(5000);
  const now = list().apps.find((a) => a.id === apps[0].id);
  g.call('apiCaseSave', admin, [{ id: apps[0].id, saw: now.res.at }], 'case', 'หนังสือใหม่');
  const log = g.sheets.get(LOG).rows.slice(n0);
  assert.equal(log.length, 1);
  assert.ok(log[0].includes('ไม่พบประวัติ') && log[0].includes('มีคดีที่ตัดสิทธิ์') && log[0].includes('หนังสือใหม่'));
  assert.equal(g.sheets.get(TAB).rows.length, 5, 'แก้แถวเดิม ไม่เพิ่มแถว');
});

test('ตรวจค่า: ผลที่ไม่รู้จัก ไม่มีรายละเอียด เกินจำนวน · เฉพาะผู้ดูแล', async () => {
  const { g, admin, rev, app } = await setup('A', false);
  const one = [{ id: app.id, saw: '' }];
  throws(() => g.call('apiCaseSave', admin, one, 'toString', 'x'), /เลือกผลตรวจ/);
  throws(() => g.call('apiCaseSave', admin, one, 'case', ' '), /รายละเอียดของคดี/);
  throws(() => g.call('apiCaseSave', admin, one, '', ''), /เหตุผลที่ล้าง/);
  throws(() => g.call('apiCaseSave', admin, [], 'clean', ''), /อย่างน้อย 1/);
  throws(() => g.call('apiCaseSave', admin, Array.from({ length: 51 }, () => one[0]), 'clean', ''), /ไม่เกิน 50/);
  throws(() => g.call('apiCaseSave', admin, one, 'case', 'ก'.repeat(501)), /500/);
  const viewer = login(g, 'viewer@example.com');
  for (const t of [rev, viewer]) {
    throws(() => g.call('apiCaseList', t), /ไม่มีสิทธิ์/);
    throws(() => g.call('apiCaseSave', t, one, 'clean', ''), /ไม่มีสิทธิ์/);
  }
});

test('ผู้สมัคร P/E ตอบเองว่าเคยถูกกล่าวหา → รายการบอกผู้ดูแล · A/B ไม่มีสถานะนี้', async () => {
  const { g, app, list } = await setup('P', false);
  const sh = g.sheets.get('ใบสมัคร'), at = sh.rows[0].findIndex((h) => /JSON/i.test(String(h)));
  const r = sh.rows.find((x) => String(x[0]) === app.id), data = JSON.parse(r[at]);
  data.answers['2.1'] = { choice: 'case' };
  r[at] = JSON.stringify(data);
  const told = list().apps.filter((a) => a.told);
  assert.ok(told.some((a) => a.id === app.id));
  assert.ok(told.every((a) => a.award === 'P' || a.award === 'E'));
});

test('แท็บถูกแก้ด้วยมือ: คำที่ไม่รู้จัก = ยังไม่ตรวจ · หัวคอลัมน์หาย = หยุดพร้อมวิธีแก้ ไม่ใช่ให้ผ่าน', async () => {
  const { g, admin, app, put, row } = await setup('A');
  put('clean');
  g.sheets.get(TAB).rows[1][1] = 'น่าจะผ่าน';
  assert.equal(row().res, null);
  assert.equal(g.call('apiReviewOpen', admin, app.id).summary.result, 'casePending');
  g.sheets.get(TAB).rows.shift();
  throws(() => g.call('apiCaseList', admin), /ตรวจประวัติคดี/);
});

test('ไม่มีแท็บผลตรวจ (ก่อนใช้ครั้งแรก) ทุกหน้าเปิดได้', async () => {
  const { g, admin, app, list } = await setup('A');
  clearCases(g);
  assert.equal(list().apps.every((a) => a.res === null), true);
  assert.equal(g.call('apiReviewOpen', admin, app.id).summary.result, 'casePending');
  assert.ok(g.call('apiProgressDashboard', admin, { refresh: true }).apps.length);
});
