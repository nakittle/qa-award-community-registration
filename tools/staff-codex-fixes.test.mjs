// KBS-56 แก้ผลรีวิว Codex (ระบบเจ้าหน้าที่): flush ก่อนปลดล็อก · ผู้ดูแลแก้ผลที่ส่งแล้วต้องยังครบ · คะแนนรายข้อไม่เกิน 1 เซลล์
// · Dashboard "พร้อมส่ง" ตรงกับการกดส่งจริง · ปรับหัวคอลัมน์แท็บการให้คะแนนรุ่นเก่า · ระบบเจ้าหน้าที่ไม่เขียนข้อมูลผู้สมัคร
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const firstOf = (code) => SENT.find((m) => m.award === code);
const REVIEWS = 'การให้คะแนน';
/** แท็บที่ระบบเจ้าหน้าที่เขียนได้ — นอกนั้น (ใบสมัคร ไฟล์แนบ ตั้งค่า ฯลฯ) ต้องอ่านอย่างเดียว */
const STAFF_TABS = ['เจ้าหน้าที่', REVIEWS, 'ประวัติการให้คะแนน', 'ขอเอกสารเพิ่ม', 'ส่งออกผลคะแนน', 'สถิติรายข้อ 2570']; // ส่งออกผลคะแนน = แท็บส่งออกของระบบเจ้าหน้าที่ (KBS-30)

async function staffGas() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  return g;
}
/** เทียบค่าจาก vm context ของ Apps Script จำลอง (คนละ realm กับเทสต์ — deepStrictEqual เทียบ prototype ไม่ได้) */
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const head = (g, tab) => g.sheets.get(tab).rows[0];
const reviewRow = (g, id) => g.sheets.get(REVIEWS).rows.find((r) => String(r[0]) === id);
const cell = (g, id, label) => reviewRow(g, id)[head(g, REVIEWS).indexOf(label)];

async function setup(code = 'A') {
  const g = await staffGas();
  const app = firstOf(code), who = 'reviewer@example.com';
  const admin = login(g, 'admin@example.com');
  const reviewer = login(g, who);
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], who, '');
  const open = g.call('apiReviewOpen', reviewer, app.id);
  return { g, app, admin, reviewer, open, award: Object.values(g.ctx.QA_AWARDS).find((a) => a.code === code) };
}
/** คะแนนครบทุกข้อ (gate ผ่าน · ตัวเลือก/ระดับสูงสุด) · note = ความเห็นทุกข้อ */
function full(award, note = 'ทดสอบ') {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') out[it.id] = { pass: true, note };
    else if (it.type === 'checks') out[it.id] = { checks: it.options.map((o) => o.id), note };
    else if (it.type === 'level') out[it.id] = { level: it.levels[0].id, score: it.levels[0].hi, note };
    else out[it.id] = { choice: it.options.filter((o) => !o.disqualify)[0].id, note };
  }
  return out;
}
const scored = (award) => award.sections.flatMap((s) => s.items).filter((it) => it.type !== 'gate');
const gates = (award) => award.sections.flatMap((s) => s.items).filter((it) => it.type === 'gate');

/* ---------------- #7 ล็อก ---------------- */

test('#7 ล็อกฝั่งเจ้าหน้าที่ flush() ก่อนปลดล็อกทุกครั้ง · flush ล้มก็ยังปลดล็อก', async () => {
  const { g, app, reviewer, open, award } = await setup();
  g.flushes.length = 0;
  const it = scored(award)[0];
  g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: full(award)[it.id] } }, open.review.updatedAt);
  assert.ok(g.flushes.length >= 1, 'บันทึกคะแนนต้อง flush');
  assert.ok(g.flushes.every((f) => f.lockHeld), 'flush ขณะยังถือล็อก');
  assert.equal(g.lockState.busy, false);
  const C = g.ctx, real = C.SpreadsheetApp.flush;
  C.SpreadsheetApp.flush = () => { throw new Error('flush failed'); };
  try {
    throws(() => C.withLock_(() => 1), /flush failed/);
  } finally { C.SpreadsheetApp.flush = real; }
  assert.equal(g.lockState.busy, false, 'ต้องปลดล็อกแม้ flush ล้ม');
  throws(() => C.withLock_(() => { throw new Error('งานล้ม'); }), /งานล้ม/);
  assert.equal(g.lockState.busy, false, 'งานล้มก็ปลดล็อก');
});

/* ---------------- #8 ผู้ดูแลแก้ผลที่ส่งแล้ว ---------------- */

test('#8 ผู้ดูแลแก้ผลที่ส่งแล้ว: ล้างข้อ → ปฏิเสธ (ให้ปลดล็อกก่อน) ไม่เขียนแถว/ประวัติ · แก้ค่าที่ยังครบได้', async () => {
  const { g, app, admin, reviewer, open, award } = await setup();
  let st = g.call('apiReviewSave', reviewer, app.id, { items: full(award) }, open.review.updatedAt);
  st = g.call('apiReviewSubmit', reviewer, app.id, st.review.updatedAt);
  assert.equal(st.review.status, 'done');
  const before = JSON.stringify(reviewRow(g, app.id));
  const logN = g.sheets.get('ประวัติการให้คะแนน').rows.length;
  const it = scored(award)[0];
  throws(() => g.call('apiReviewSave', admin, app.id, { items: { [it.id]: null }, reasons: { [it.id]: 'ลองล้าง' } }, st.review.updatedAt),
    new RegExp('ส่งผลคะแนนแล้ว ต้องมีคะแนนครบทุกข้อ.*ข้อ ' + it.id.replace('.', '\\.') + '.*ปลดล็อก'));
  assert.equal(JSON.stringify(reviewRow(g, app.id)), before, 'แถวไม่เปลี่ยน');
  assert.equal(g.sheets.get('ประวัติการให้คะแนน').rows.length, logN, 'ไม่มีประวัติของการแก้ที่ไม่ได้บันทึก');

  // แก้เป็นค่าอื่นที่ยังครบ → ได้ ผลรางวัลยังมี
  const lv = scored(award).find((x) => x.type === 'level');
  const r = g.call('apiReviewSave', admin, app.id, { items: { [lv.id]: { level: lv.levels[0].id, score: lv.levels[0].lo, note: 'ปรับ' } }, reasons: { [lv.id]: 'ตรวจหลักฐานซ้ำ' } }, st.review.updatedAt);
  assert.equal(r.review.status, 'done');
  assert.equal(r.summary.complete, true);
  assert.ok(cell(g, app.id, 'ผลรางวัล'), 'ผลรางวัลยังอยู่');

  // ปลดล็อกแล้ว ล้างข้อได้ (กรรมการให้คะแนนใหม่)
  const u = g.call('apiReviewUnlock', admin, app.id, 'ให้กรรมการตรวจใหม่', r.review.updatedAt);
  const c = g.call('apiReviewSave', admin, app.id, { items: { [it.id]: null }, reasons: { [it.id]: 'ให้ตรวจใหม่' } }, u.review.updatedAt);
  assert.equal(c.summary.complete, false);
  assert.equal(cell(g, app.id, 'ผลรางวัล'), '');
});

test('#8 ส่งผล "ไม่ผ่านคุณสมบัติ" (ข้ามข้ออื่น) แล้วผู้ดูแลเปลี่ยนคุณสมบัติเป็นผ่าน → ปฏิเสธ เพราะข้ออื่นว่าง', async () => {
  const { g, app, admin, reviewer, open, award } = await setup();
  const gate = gates(award)[0];
  let st = g.call('apiReviewSave', reviewer, app.id, { items: { [gate.id]: { pass: false, note: 'ไม่มีใบอนุญาต' } } }, open.review.updatedAt);
  st = g.call('apiReviewSubmit', reviewer, app.id, st.review.updatedAt);
  assert.equal(st.review.status, 'done');
  assert.equal(cell(g, app.id, 'ผลรางวัล'), 'ไม่ผ่านคุณสมบัติ');
  throws(() => g.call('apiReviewSave', admin, app.id, { items: { [gate.id]: { pass: true } }, reasons: { [gate.id]: 'ตรวจใหม่แล้วผ่าน' } }, st.review.updatedAt), /ต้องมีคะแนนครบทุกข้อ/);
  assert.equal(cell(g, app.id, 'ผลรางวัล'), 'ไม่ผ่านคุณสมบัติ', 'ผลเดิมไม่หาย');
});

/* ---------------- #21 คะแนนรายข้อเกิน 1 เซลล์ ---------------- */

test('#21 ความเห็นรายข้อรวมกันเกินที่ 1 เซลล์เก็บได้ → บอกว่าต้องย่ออีกเท่าไร ไม่เขียนอะไร (รางวัล E ข้อละ 2,000 ตัวอักษร)', async () => {
  const { g, app, reviewer, open, award } = await setup('E');
  const all = full(award, 'ก'.repeat(g.ctx.REVIEW_NOTE_MAX));
  const ids = Object.keys(all);
  assert.ok(JSON.stringify(all).length > 45000, 'รางวัล E ความเห็นเต็มทุกข้อเกิน 1 เซลล์ (' + ids.length + ' ข้อ)');
  const half = Object.fromEntries(ids.slice(0, 10).map((id) => [id, all[id]]));
  const st = g.call('apiReviewSave', reviewer, app.id, { items: half }, open.review.updatedAt);
  const before = JSON.stringify(reviewRow(g, app.id));
  const rest = Object.fromEntries(ids.slice(10).map((id) => [id, all[id]]));
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: rest }, st.review.updatedAt), /ยาวเกินที่ระบบเก็บได้ \(45000 ตัวอักษรต่อคำขอ\) กรุณาย่อความเห็นลงอีกอย่างน้อย \d+ ตัวอักษร/);
  assert.equal(JSON.stringify(reviewRow(g, app.id)), before, 'แถวเดิมไม่เปลี่ยน');
  // ความเห็นสั้นลง → บันทึกได้ครบ และเซลล์ไม่เกิน 50,000
  const short = full(award, 'ก'.repeat(1500));
  const ok = g.call('apiReviewSave', reviewer, app.id, { items: short }, st.review.updatedAt);
  assert.equal(ok.summary.complete, true);
  assert.ok(String(cell(g, app.id, 'คะแนนรายข้อ (JSON)')).length <= 45000);
});

/* ---------------- #22 Dashboard "พร้อมส่ง" ---------------- */

/** ใบสมัครร่าง: ขั้นที่ Dashboard จัด (3 = พร้อมส่ง) เทียบกับ submitProblems_ ของแอปผู้สมัคร (ติ๊กรับรองและรับทราบการส่งผลิตภัณฑ์แล้ว) */
function compareReady(state) {
  return Promise.all([makeStaffGas({ fakeClock: true }), makeGas({ fakeClock: true })]).then(([s, a]) => {
    for (const g of [s, a]) { g.importState(JSON.parse(JSON.stringify(state))); g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now(); }
    const S = s.ctx, A = a.ctx;
    const files = S.intakeFiles_();
    const refMs = S.refDateMs_();
    const out = [];
    for (const row of s.sheets.get('ใบสมัคร').rows.slice(1)) {
      const o = S.rowToObj_(S.APP_COLS, row);
      if (!o.id || o.status === S.STATUS_SUBMITTED || !S.intakeAward_(o)) continue;
      const fact = S.intakeFact_(o, files[String(o.id)] || [], refMs, {});
      let problems;
      try {
        const award = A.award_(o.award);
        const clean = A.cleanData_(award, { ...JSON.parse(o.json || '{}'), consent: true, sampleAck: true }); // ช่องติ๊กท้ายสุดก่อนส่ง (รับรอง + รับทราบการส่งผลิตภัณฑ์ KBS-100) ไม่นับในขั้นพร้อมส่ง
        const sum = A.applySummary_({}, award, clean, A.filesMap_(String(o.id)));
        problems = A.submitProblems_(award, clean, sum);
      } catch (e) { problems = [String(e.message)]; }
      out.push({ id: String(o.id), stage: fact.stage, problems });
    }
    return out;
  });
}

test('#22 Dashboard นับ "พร้อมส่ง" ตรงกับการกดส่งจริง: ตัวเลขติดลบ / จังหวัดไม่อยู่ในรายการ ไม่นับเป็นพร้อมส่ง', async () => {
  const state = JSON.parse(STATE);
  const apps = state.sheets.find((x) => x.name === 'ใบสมัคร');
  const g0 = await makeStaffGas();
  const C0 = g0.ctx, at = (k) => C0.colIndex_(C0.APP_COLS, k);
  const ready = (await compareReady(state)).filter((r) => r.stage === 3);
  assert.ok(ready.length >= 2, 'ข้อมูลปลอมมีร่างพร้อมส่งอย่างน้อย 2 รายการ');
  // ร่างพร้อมส่ง 1: ใส่ตัวเลขติดลบในช่องตัวเลขของข้อคำนวณ · ร่าง 2: จังหวัดที่ไม่อยู่ในรายการ
  const row = (id) => apps.rows.find((r) => String(r[0]) === id);
  const numCalc = (id) => C0.QA_AWARDS[String(row(id)[at('award')])].sections.flatMap((s) => s.items).find((it) => it.type === 'calc' && (it.calc.inputs || []).some((x) => x.type !== 'date'));
  const r1 = ready.find((r) => numCalc(r.id)); // Best of the best ไม่มีข้อคำนวณจากตัวเลข
  const r2 = ready.find((r) => r !== r1);
  const d1 = JSON.parse(row(r1.id)[at('json')]);
  const calc = numCalc(r1.id);
  const key = calc.calc.inputs.find((x) => x.type !== 'date').key;
  d1.answers = d1.answers || {};
  d1.answers[calc.id] = { ...(d1.answers[calc.id] || {}), [key]: '-5' };
  row(r1.id)[at('json')] = JSON.stringify(d1);
  const d2 = JSON.parse(row(r2.id)[at('json')]);
  d2.applicant.province = 'จังหวัดในฝัน';
  row(r2.id)[at('json')] = JSON.stringify(d2);
  row(r2.id)[at('province')] = 'จังหวัดในฝัน';

  const res = await compareReady(state);
  const by = Object.fromEntries(res.map((r) => [r.id, r]));
  assert.match(by[r1.id].problems.join(' | '), /ตัวเลขไม่ถูกต้อง/);
  assert.equal(by[r1.id].stage, 2, 'ตัวเลขไม่ถูกต้อง = ขั้นไฟล์/ข้อที่ต้องตอบ');
  assert.match(by[r2.id].problems.join(' | '), /จังหวัดไม่อยู่ในรายการ/);
  assert.equal(by[r2.id].stage, 0, 'จังหวัดไม่อยู่ในรายการ = ขั้นข้อมูลผู้สมัคร');
  // ทุกร่าง: Dashboard ว่าพร้อมส่ง ⇔ แอปผู้สมัครรับให้ส่ง
  for (const r of res) assert.equal(r.stage === 3, r.problems.length === 0, r.id + ': ' + r.problems.join(' | '));
});

/* ---------------- แท็บการให้คะแนนรุ่นเก่า ---------------- */

const OLD_HEAD = ['เลขคำขอ', 'อีเมลกรรมการ', 'มอบหมายเมื่อ', 'มอบหมายโดย', 'สถานะ', 'เริ่มเมื่อ', 'ส่งเมื่อ', 'คะแนนรวม', 'คะแนนรายด้าน',
  'ผลคุณสมบัติ', 'ข้อตัดสิทธิ์', 'คะแนนรายข้อ (JSON)', 'ความเห็นรวม', 'ผู้ดูแลแก้ล่าสุดเมื่อ', 'ผู้ดูแลแก้ล่าสุดโดย', 'updatedAt']; // KBS-47 (16 คอลัมน์)

test('แท็บ "การให้คะแนน" ที่สร้างด้วยโค้ดรุ่น KBS-47: แทรกคอลัมน์ที่ขาด ข้อมูลเดิม (updatedAt) ย้ายตามหัวคอลัมน์ ใช้งานต่อได้', async () => {
  const g = await staffGas();
  const app = firstOf('A');
  const stamp = '2026-12-17T10:00:00.000';
  g.importState({ ...JSON.parse(STATE), sheets: [...JSON.parse(STATE).sheets,
    { name: REVIEWS, rows: [OLD_HEAD, [app.id, 'reviewer@example.com', '2026-12-17T09:00:00', 'admin@example.com', 'ยังไม่เริ่ม', '', '', '', '', '', '', '', '', '', '', stamp]], textCols: [] },
    { name: 'ประวัติการให้คะแนน', rows: [g.ctx.REVIEW_LOG_COLS.map((c) => c[1])], textCols: [] },
    { name: 'ขอเอกสารเพิ่ม', rows: [g.ctx.DOC_REQ_COLS.map((c) => c[1])], textCols: [] }] });
  const want = g.ctx.REVIEW_COLS.map((c) => c[1]);
  const reviewer = login(g, 'reviewer@example.com');
  const work = g.call('apiMyWork', reviewer);
  same(head(g, REVIEWS).slice(0, want.length), want, 'หัวคอลัมน์ตรงกับรุ่นปัจจุบัน');
  assert.equal(String(cell(g, app.id, 'updatedAt')), stamp, 'updatedAt เดิมย้ายไปคอลัมน์ updatedAt');
  assert.equal(cell(g, app.id, 'ข้อที่ผู้ดูแลแก้'), '');
  assert.equal(work.items.length, 1);
  const open = g.call('apiReviewOpen', reviewer, app.id);
  assert.equal(open.review.updatedAt, stamp, 'กันเขียนทับใช้ค่าเดิมได้');
  const award = g.ctx.QA_AWARDS.annual;
  const it = scored(award)[0];
  const st = g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: full(award)[it.id] } }, open.review.updatedAt);
  assert.equal(st.review.status, 'doing');
  assert.equal(String(cell(g, app.id, 'updatedAt')), st.review.updatedAt);
  // รันซ้ำไม่แทรกซ้ำ
  assert.equal(g.ctx.migrateTabCols_(g.ctx.staffSs_().getSheetByName(REVIEWS), g.ctx.REVIEW_COLS), false);
});

test('หัวคอลัมน์ขาดท้าย → เติม · คอลัมน์ที่ผู้ดูแลเพิ่มต่อท้ายไม่แตะ · เปลี่ยนชื่อ/สลับคอลัมน์ → หยุดพร้อมบอกคอลัมน์', async () => {
  const g = await staffGas();
  const C = g.ctx;
  const ss = C.staffSs_();
  const want = C.REVIEW_LOG_COLS.map((c) => c[1]);
  const sh = ss.insertSheet('ทดสอบหัว');
  sh.appendRow(want.slice(0, 5));
  assert.equal(C.migrateTabCols_(sh, C.REVIEW_LOG_COLS), true);
  same(g.sheets.get('ทดสอบหัว').rows[0], want);

  const sh2 = ss.insertSheet('ทดสอบหัว2');
  sh2.appendRow([...want, 'หมายเหตุผู้ดูแล']);
  assert.equal(C.migrateTabCols_(sh2, C.REVIEW_LOG_COLS), false);
  same(g.sheets.get('ทดสอบหัว2').rows[0], [...want, 'หมายเหตุผู้ดูแล']);

  const sh3 = ss.insertSheet('ทดสอบหัว3');
  const swapped = want.slice(); [swapped[1], swapped[2]] = ['บทบาท', 'อีเมลผู้แก้'];
  sh3.appendRow(swapped);
  throws(() => C.migrateTabCols_(sh3, C.REVIEW_LOG_COLS), /คอลัมน์ที่ 4 ควรเป็น "เลขคำขอ" แต่พบ "อีเมลผู้แก้"/);
  same(g.sheets.get('ทดสอบหัว3').rows[0], swapped, 'สลับคอลัมน์: ไม่แทรกคอลัมน์ไปครึ่งทาง');
  const sh4 = ss.insertSheet('ทดสอบหัว4');
  sh4.appendRow(want.map((h, i) => (i === 3 ? 'เลขที่' : h)));
  throws(() => C.migrateTabCols_(sh4, C.REVIEW_LOG_COLS), /คอลัมน์ที่ 4 ควรเป็น "เลขคำขอ" แต่พบ "เลขที่"/);
  same(g.sheets.get('ทดสอบหัว4').rows[0], want.map((h, i) => (i === 3 ? 'เลขที่' : h)), 'ไม่เขียนทับ');
});

test('ตรวจหัวคอลัมน์ (แคช 5 นาที): คอลัมน์ของระบบถูกลบ → สร้างคืนตรงตำแหน่ง ข้อมูลไม่เลื่อนผิดช่อง', async () => {
  const { g, app, reviewer, open, award } = await setup();
  const C = g.ctx;
  const items = scored(award);
  const st = g.call('apiReviewSave', reviewer, app.id, { items: { [items[0].id]: full(award)[items[0].id] } }, open.review.updatedAt);
  // ผู้ดูแลเผลอลบคอลัมน์ "ผลรางวัล" ใน Sheet (updatedAt เลื่อนมาอยู่ตำแหน่งของผลรางวัล)
  const sh = g.sheets.get(REVIEWS);
  const k = sh.rows[0].indexOf('ผลรางวัล');
  sh.rows.forEach((r) => r.splice(k, 1));
  g.clock.advance((C.REVIEW_SCHEMA_TTL + 1) * 1000);
  const st2 = g.call('apiReviewSave', reviewer, app.id, { items: { [items[1].id]: full(award)[items[1].id] } }, st.review.updatedAt);
  same(head(g, REVIEWS), C.REVIEW_COLS.map((c) => c[1]), 'คอลัมน์ผลรางวัลกลับมาตรงตำแหน่ง');
  assert.equal(String(cell(g, app.id, 'updatedAt')), st2.review.updatedAt, 'updatedAt อยู่คอลัมน์ updatedAt');
  assert.equal(st2.summary.checked, 2);
});

test('ตรวจหัวคอลัมน์: หัวคอลัมน์ถูกเปลี่ยนชื่อ → ทุกคำขอหยุดพร้อมบอกคอลัมน์ ไม่เขียนผิดช่อง', async () => {
  const { g, app, reviewer, open, award } = await setup();
  const C = g.ctx;
  const sh = g.sheets.get(REVIEWS);
  sh.rows[0][sh.rows[0].indexOf('ความเห็นรวม')] = 'หมายเหตุ';
  g.clock.advance((C.REVIEW_SCHEMA_TTL + 1) * 1000);
  const before = JSON.stringify(sh.rows);
  const it = scored(award)[0];
  throws(() => g.call('apiReviewSave', reviewer, app.id, { items: { [it.id]: full(award)[it.id] } }, open.review.updatedAt), /คอลัมน์ที่ 13 ควรเป็น "ความเห็นรวม" แต่พบ "หมายเหตุ"/);
  assert.equal(JSON.stringify(sh.rows), before, 'ไม่เขียนอะไร');
});

/* ---------------- ระบบเจ้าหน้าที่อ่านข้อมูลผู้สมัครอย่างเดียว ---------------- */

test('ระบบเจ้าหน้าที่ไม่เขียนแท็บข้อมูลผู้สมัครและไม่แก้ไฟล์ใน Drive (ทุกหน้าที่ใช้: Dashboard มอบหมาย ให้คะแนน ไฟล์ ขอเอกสาร ส่งผล ปลดล็อก ถอนตัว ติดตามคะแนน ส่งออก)', async () => {
  const g = await staffGas();
  g.sheets.get('เจ้าหน้าที่').rows.push(['other@example.com', 'ทดสอบ กรรมการ อื่น', 'reviewer', '', 'TRUE', '']);
  const snap = () => JSON.stringify({
    sheets: [...g.sheets.values()].filter((sh) => !STAFF_TABS.includes(sh.name)).map((sh) => [sh.name, sh.rows]),
    drive: [...g.drive.files.values()].map((f) => [f.id, f.name, f.parent, !!f.trashed]),
    folders: [...g.drive.folders.keys()]
  });
  const before = snap();
  const admin = login(g, 'admin@example.com');
  const reviewer = login(g, 'reviewer@example.com');
  const other = login(g, 'other@example.com');
  g.call('apiIntakeDashboard', admin);
  g.call('apiAssignList', admin);
  const a = firstOf('A'), b = SENT.filter((m) => m.award === 'A')[1];
  g.call('apiAssign', admin, [{ id: a.id, from: '' }, { id: b.id, from: '' }], 'reviewer@example.com', '');
  g.call('apiMyWork', reviewer);
  let open = g.call('apiReviewOpen', reviewer, a.id);
  const f = Object.values(open.files).flat()[0];
  if (f) g.call('apiReviewFile', reviewer, a.id, f.id);
  const award = g.ctx.QA_AWARDS.annual;
  let st = g.call('apiDocRequest', reviewer, a.id, { items: [scored(award)[0].id], message: 'ขอภาพถ่ายเพิ่ม', due: '2026-12-25' }, open.review.updatedAt).state;
  st = g.call('apiDocRequestCancel', reviewer, a.id, 'ได้รับแล้ว', st.review.updatedAt).state;
  st = g.call('apiReviewSave', reviewer, a.id, { items: full(award), comment: 'ดี' }, st.review.updatedAt);
  st = g.call('apiReviewSubmit', reviewer, a.id, st.review.updatedAt);
  st = g.call('apiReviewUnlock', admin, a.id, 'ตรวจใหม่', st.review.updatedAt);
  const ob = g.call('apiReviewOpen', reviewer, b.id);
  g.call('apiReviewWithdraw', reviewer, b.id, 'มีส่วนได้เสีย', ob.review.updatedAt);
  g.call('apiAssign', admin, [{ id: b.id, from: 'reviewer@example.com' }], 'other@example.com', 'แทนคนที่ถอนตัว');
  g.call('apiMyWork', other);
  for (const t of [admin, reviewer, other]) g.call('apiProgressDashboard', t, { refresh: true });
  const ex = g.call('apiProgressExport', admin, {});
  assert.ok(ex.count > 0 && ex.sheet === 'ส่งออกผลคะแนน');
  g.call('apiItemStats', admin);
  assert.equal(g.call('apiItemStatsExport', admin, {}).sheet, 'สถิติรายข้อ 2570');
  g.call('apiLogout', reviewer);
  assert.equal(snap(), before, 'แท็บข้อมูลผู้สมัคร/ตั้งค่า และไฟล์ใน Drive ไม่เปลี่ยน');
});
