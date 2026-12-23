// ทดสอบระบบเจ้าหน้าที่ ระยะ 3 (KBS-30): Dashboard ติดตามการให้คะแนน + ส่งออกผล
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
const ofAward = (code) => SENT.filter((m) => m.award === code);

const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function full(award, pick = 'top') {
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
const sheetRows = (g, tab) => g.sheets.get(tab).rows;
function setCell(g, tab, id, label, v) {
  const sh = g.sheets.get(tab);
  const rows = sh.rows.filter((r) => String(r[0]) === id);
  rows[rows.length - 1][sh.rows[0].indexOf(label)] = v;
}

/**
 * ตั้งต้น: A 4 คำขอให้ reviewer@ (ส่งผลสูง · ส่งผลต่ำ · ขอเอกสาร · ยังไม่เริ่ม), P 1 คำขอให้ other@ (กำลังทำ)
 */
async function setup() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  g.sheets.get('เจ้าหน้าที่').rows.push(['other@example.com', 'ทดสอบ กรรมการ อื่น', 'reviewer', '', 'TRUE', '']);
  const admin = login(g, 'admin@example.com');
  const rev = login(g, 'reviewer@example.com');
  const other = login(g, 'other@example.com');
  const A = ofAward('A').slice(0, 4), P = ofAward('P')[0];
  g.call('apiAssign', admin, A.map((a) => ({ id: a.id, from: '' })), 'reviewer@example.com', '');
  g.call('apiAssign', admin, [{ id: P.id, from: '' }], 'other@example.com', '');
  const award = g.ctx.QA_AWARDS.annual;
  const score = (tok, id, items, submit) => {
    let r = g.call('apiReviewSave', tok, id, { items }, g.call('apiReviewOpen', tok, id).review.updatedAt);
    if (submit) r = g.call('apiReviewSubmit', tok, id, r.review.updatedAt);
    return r;
  };
  score(rev, A[0].id, full(award, 'top'), true);
  g.clock.advance(60 * 1000);
  score(rev, A[1].id, full(award, 'low'), true);
  const open2 = g.call('apiReviewOpen', rev, A[2].id);
  g.call('apiDocRequest', rev, A[2].id, { items: ['2.1'], message: 'ขอภาพถ่ายเพิ่ม', due: '2026-12-25' }, open2.review.updatedAt);
  score(other, P.id, { '1.1': { pass: true } }, false);
  return { g, admin, rev, other, A, P, viewer: login(g, 'viewer@example.com') };
}

test('ผู้ดูแล: สถานะทุกคำขอที่ส่งแล้ว · คะแนน/ผล/เทียบประเมินตนเองของคำขอที่ส่งผล · รอเอกสาร · กรรมการ · ความเคลื่อนไหว', async () => {
  const { g, admin, A, P } = await setup();
  const d = g.call('apiProgressDashboard', admin, {});
  assert.equal(d.role, 'admin');
  assert.equal(d.apps.length, SENT.length, 'ทุกคำขอที่ส่งแล้ว');
  const by = Object.fromEntries(d.apps.map((a) => [a.id, a]));
  assert.equal(by[A[0].id].st, 'done');
  assert.equal(by[A[0].id].total, 100);
  assert.equal(by[A[0].id].result, 'pass');
  assert.match(by[A[0].id].name, /^ทดสอบ วิสาหกิจชุมชน/);
  assert.equal(by[A[0].id].secs.length, d.sections.A.length, 'คะแนนรายด้าน (ตนเอง, กรรมการ) ครบทุกด้านที่มีคะแนน');
  assert.ok(by[A[0].id].cmp > 0);
  assert.equal(by[A[1].id].st, 'done');
  assert.ok(by[A[1].id].total < 70 && ['fail', 'notQualified'].includes(by[A[1].id].result));
  assert.ok(by[A[1].id].cut.length > 0, 'ให้ต่ำสุดทุกข้อ → มีข้อที่ต่ำกว่าที่ผู้สมัครประเมิน');
  for (const it of by[A[1].id].cut) assert.ok(d.itemTitles['A:' + it], 'มีชื่อข้อ ' + it);
  assert.equal(by[A[2].id].st, 'waiting');
  assert.deepEqual(by[A[2].id].doc, { k: 'open', at: END_DAY, due: '2026-12-25' });
  assert.equal(by[A[3].id].st, 'todo');
  assert.equal(by[P.id].st, 'doing');
  assert.ok(by[P.id].t0, 'เวลาเริ่มให้คะแนน');
  assert.equal('total' in by[P.id], false, 'ยังไม่ส่งผล = ยังไม่มีคะแนนใน Dashboard');
  assert.equal(by[SENT.find((m) => !A.concat(P).some((x) => x.id === m.id)).id].st, 'none');
  assert.deepEqual(d.thresholds, { A: 70, B: 80, P: 70, E: 70 });
  const rvEmails = d.reviewers.map((r) => r.email);
  assert.ok(rvEmails.includes('reviewer@example.com') && rvEmails.includes('other@example.com'));
  assert.equal(d.reviewers[by[A[0].id].rv].email, 'reviewer@example.com');
  assert.equal(d.activity[0].what, 'ขอเอกสารเพิ่ม', 'ล่าสุดขึ้นก่อน (บันทึกร่างไม่อยู่ในประวัติ)');
  assert.ok(d.activity.some((x) => x.what === 'ส่งผลคะแนน' && /100 คะแนน/.test(x.detail)));
  assert.ok(d.activity.some((x) => x.what === 'มอบหมายกรรมการ' && x.who === 'ทดสอบ ผู้ดูแล'));
  const json = JSON.stringify(d);
  assert.equal(/0800\d{6}/.test(json), false, 'ไม่มีเบอร์โทรผู้สมัคร');
  assert.equal(/test-\d{4}@/.test(json), false, 'ไม่มีอีเมลผู้สมัคร');
  assert.equal(/ทดสอบ \d+ หมู่/.test(json), false, 'ไม่มีที่อยู่');
  assert.equal(/ทดสอบ ผู้ประสาน/.test(json), false, 'ไม่มีผู้ประสานงาน');
  assert.equal(json.includes('ขอภาพถ่ายเพิ่ม'), false, 'ไม่มีข้อความถึงผู้สมัคร');
});

test('รายการของผู้ดูแลบอกความคืบหน้าและผลคะแนน (KBS-83): ตรงกับหน้าติดตามทุกคำขอ แม้มีคนแก้ช่องสรุปใน Sheet', async () => {
  const { g, admin, rev, A, P } = await setup();
  setCell(g, 'การให้คะแนน', A[0].id, 'คะแนนรวม', 12);
  setCell(g, 'การให้คะแนน', A[0].id, 'ผลรางวัล', 'พิมพ์เอง');
  const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const list = byId(g.call('apiAssignList', admin).apps), prog = byId(g.call('apiProgressDashboard', admin, {}).apps);
  assert.equal(Object.keys(list).length, SENT.length);
  for (const id of Object.keys(list)) {
    assert.deepEqual([list[id].status, list[id].score, list[id].result], [prog[id].st, prog[id].total ?? null, prog[id].result ?? ''], id);
  }
  const of = (m) => { const x = list[m.id]; return [x.status, x.checked, x.score, x.result]; };
  assert.deepEqual(of(A[0]), ['done', list[A[0].id].items, 100, 'pass']);
  assert.deepEqual(of(A[3]), ['todo', 0, null, '']);
  assert.deepEqual(of(P), ['doing', 1, null, ''], 'ยังไม่ส่งผล ไม่แสดงคะแนนที่ยังไม่ครบ');
  const mine = g.call('apiMyWork', rev).items.find((x) => x.id === A[1].id);
  assert.deepEqual([list[A[1].id].checked, list[A[1].id].items], [mine.checked, mine.total], 'จำนวนข้อตรงกับงานของฉัน');
});

test('ผู้ดูแลที่มีงานให้คะแนน (KBS-83): อยู่ในความคืบหน้ารายกรรมการและนับว่าใช้งานอยู่ · ไม่มีงานไม่แสดง', async () => {
  const { g, admin, A, P } = await setup();
  const me = () => g.call('apiProgressDashboard', admin, {}).reviewers.find((r) => r.email === 'admin@example.com');
  assert.equal(me(), undefined);
  const free = SENT.find((m) => !A.concat(P).some((x) => x.id === m.id));
  g.call('apiAssign', admin, [{ id: free.id, from: '' }], 'admin@example.com', '');
  assert.deepEqual([me().name, me().active], ['ทดสอบ ผู้ดูแล', true]);
  const staff = g.sheets.get('เจ้าหน้าที่').rows;
  staff.find((r) => r[0] === 'other@example.com')[2] = 'viewer'; // เปลี่ยนบทบาทแล้ว ทำงานค้างต่อไม่ได้
  g.ctx.progressCacheClear_();
  assert.equal(g.call('apiProgressDashboard', admin, {}).reviewers.find((r) => r.email === 'other@example.com').active, false);
});

test('สิทธิ์: ผู้บริหารเห็นตัวเลขรวม + ชื่อเฉพาะคำขอที่ส่งผลแล้ว (D9) · กรรมการเห็นเฉพาะงานของตนไม่มีคะแนน', async () => {
  const { g, viewer, rev, other, A, P } = await setup();
  const v = g.call('apiProgressDashboard', viewer, {});
  assert.equal(v.role, 'viewer');
  assert.equal(v.apps.length, SENT.length);
  assert.equal('reviewers' in v, false);
  assert.equal('activity' in v, false);
  for (const a of v.apps) {
    for (const k of ['rv', 't0', 't1', 'upd']) assert.equal(k in a, false, 'ผู้บริหารไม่เห็น ' + k);
    if (a.st !== 'done') { assert.equal('name' in a, false, 'ชื่อเฉพาะรายที่เสร็จสิ้น'); assert.equal('total' in a, false); }
    if (a.doc) assert.deepEqual(Object.keys(a.doc), ['k']);
  }
  assert.match(v.apps.find((a) => a.id === A[0].id).name, /วิสาหกิจ/);
  assert.equal(JSON.stringify(v).includes('@example.com'), false, 'ไม่มีอีเมลกรรมการ/ผู้สมัคร');
  // ยังไม่เสร็จสิ้น: เฉพาะที่ใช้นับ/กรอง — เลขคำขอ วันที่ คะแนนประเมินตนเองรายคำขอ ต้องไม่ไปถึงเบราว์เซอร์ของผู้บริหาร (D9)
  const pending = v.apps.filter((a) => a.st !== 'done');
  assert.ok(pending.length > 10);
  for (const a of pending) assert.deepEqual(Object.keys(a).filter((k) => k !== 'doc').sort(), ['award', 'product', 'province', 'st']);
  assert.equal(typeof v.apps.find((a) => a.id === A[0].id).self, 'number', 'เสร็จสิ้นแล้วเห็นคะแนนประเมินตนเองเทียบกรรมการได้');

  const r = g.call('apiProgressDashboard', rev, {});
  assert.equal(r.role, 'reviewer');
  assert.deepEqual(r.apps.map((a) => a.id).sort(), A.map((a) => a.id).sort(), 'เฉพาะงานของตน');
  for (const a of r.apps) for (const k of ['total', 'result', 'name', 'secs', 'cut', 'self', 'rv']) assert.equal(k in a, false, 'กรรมการไม่เห็น ' + k);
  for (const k of ['reviewers', 'activity', 'itemTitles']) assert.equal(k in r, false);
  assert.equal(r.apps.find((a) => a.id === A[2].id).doc.k, 'open', 'เห็นเอกสารที่ตนขอ');
  assert.deepEqual(g.call('apiProgressDashboard', other, {}).apps.map((a) => a.id), [P.id]);
  // ไม่มีงาน → ว่าง ไม่ใช่ error
  g.sheets.get('เจ้าหน้าที่').rows.push(['new@example.com', 'ทดสอบ กรรมการ ใหม่', 'reviewer', '', 'TRUE', '']);
  assert.deepEqual(g.call('apiProgressDashboard', login(g, 'new@example.com'), {}).apps, []);
  throws(() => g.call('apiProgressDashboard', 'bad', {}), /หมดเวลาเข้าระบบ/);
});

test('แคช 2 นาที (แบ่งหลายคีย์) · ล้างเมื่อมีเหตุการณ์ในประวัติ · รีเฟรชถี่กว่า 10 วินาทีใช้ข้อมูลเดิม', async () => {
  const { g, admin, rev, A } = await setup();
  const d1 = g.call('apiProgressDashboard', admin, {});
  assert.equal(d1.cached, false);
  assert.equal(g.call('apiProgressDashboard', admin, {}).cached, true);
  assert.equal(g.call('apiProgressDashboard', admin, { refresh: true }).cached, true, 'กดรีเฟรชถี่');
  g.clock.advance(11 * 1000);
  assert.equal(g.call('apiProgressDashboard', admin, { refresh: true }).cached, false);
  assert.equal(g.call('apiProgressDashboard', rev, {}).cached, true, 'บทบาทอื่นใช้แคชชุดเดียวกัน');
  // ส่งผล (มีประวัติ) → แคชถูกล้าง เห็นทันที
  const o = g.call('apiReviewOpen', rev, A[3].id);
  const s = g.call('apiReviewSave', rev, A[3].id, { items: full(g.ctx.QA_AWARDS.annual) }, o.review.updatedAt);
  g.call('apiReviewSubmit', rev, A[3].id, s.review.updatedAt);
  const d2 = g.call('apiProgressDashboard', admin, {});
  assert.equal(d2.cached, false);
  assert.equal(d2.apps.find((a) => a.id === A[3].id).st, 'done');

  // ข้อมูลใหญ่เกิน 100 KB ต่อคีย์ → แบ่งเก็บ อ่านกลับได้ครบ · ส่วนใดหาย = คำนวณใหม่
  const C = g.ctx, cache = C.staffCache_();
  const big = JSON.stringify({ generatedAt: 1, s: 'ทดสอบภาษาไทย'.repeat(20000) });
  assert.ok(Buffer.byteLength(big) > 300 * 1024);
  C.progressCachePut_(cache, big);
  assert.equal(JSON.stringify(C.progressCacheGet_(cache)), big);
  const meta = JSON.parse(cache.get('progress:v2'));
  assert.ok(meta.n >= 4);
  cache.remove('progress:v2:' + meta.v + ':1');
  assert.equal(C.progressCacheGet_(cache), null);
});

test('รอเอกสารเพิ่ม: เลยกำหนด · ผู้สมัครส่งกลับแล้วรอกรรมการเปิด → หายเมื่อกรรมการบันทึก', async () => {
  const { g, admin, rev, A } = await setup();
  const id = A[2].id;
  setCell(g, 'ขอเอกสารเพิ่ม', id, 'กำหนดส่ง', '2026-12-10');
  g.ctx.progressCacheClear_();
  assert.equal(g.call('apiProgressDashboard', admin, {}).apps.find((a) => a.id === id).doc.k, 'overdue');
  // จำลองแอปผู้สมัครส่งกลับ (KBS-51 เขียนเฉพาะเซลล์ที่เปลี่ยน)
  const now = '2026-12-18T12:30:00.000';
  setCell(g, 'ขอเอกสารเพิ่ม', id, 'ผู้สมัครส่งกลับเมื่อ', now);
  setCell(g, 'ขอเอกสารเพิ่ม', id, 'สถานะ', 'ส่งกลับแล้ว');
  setCell(g, 'การให้คะแนน', id, 'สถานะ', 'กำลังให้คะแนน');
  setCell(g, 'การให้คะแนน', id, 'updatedAt', now);
  g.clock.set(Date.parse('2026-12-18T13:00:00+07:00'));
  g.ctx.progressCacheClear_();
  const d = g.call('apiProgressDashboard', admin, {});
  const doc = d.apps.find((a) => a.id === id).doc;
  assert.equal(doc.k, 'returned');
  assert.equal(doc.back, '2026-12-18');
  const o = g.call('apiReviewOpen', rev, id);
  g.call('apiReviewSave', rev, id, { items: { '1.1': { pass: true } } }, o.review.updatedAt);
  g.ctx.progressCacheClear_();
  assert.equal(g.call('apiProgressDashboard', admin, {}).apps.find((a) => a.id === id).doc, undefined, 'กรรมการบันทึกหลังผู้สมัครส่งกลับ = เปิดดูแล้ว');
});

test('ความเคลื่อนไหวล่าสุด: แยกว่าผู้ดูแลหรือกรรมการเป็นคนแก้ข้อ (KBS-79)', async () => {
  const { g, admin, rev, A } = await setup();
  const id = A[3].id, base = () => g.call('apiReviewOpen', admin, id).review.updatedAt;
  const it = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).find((x) => x.type === 'choice');
  const [top, low] = it.options.filter((o) => !o.disqualify);
  g.call('apiReviewSave', rev, id, { items: { [it.id]: { choice: top.id } } }, base());
  g.call('apiReviewSave', admin, id, { items: { [it.id]: { choice: low.id, note: 'ตรวจซ้ำ' } }, reasons: { [it.id]: 'ตรวจซ้ำ' } }, base());
  g.call('apiReviewSave', rev, id, { items: { [it.id]: { choice: top.id } } }, base());
  g.call('apiReviewSave', admin, id, { comment: 'เพิ่มความเห็น', reasons: { comment: 'ตามมติ' } }, base());
  const seen = g.call('apiProgressDashboard', admin, {}).activity.filter((x) => x.appId === id).map((x) => [x.who, x.what]);
  assert.deepEqual(seen.slice(0, 3), [
    ['ทดสอบ ผู้ดูแล', 'ผู้ดูแลแก้ความเห็นรวม'],
    ['ทดสอบ กรรมการ', 'กรรมการแก้ข้อ ' + it.id],
    ['ทดสอบ ผู้ดูแล', 'ผู้ดูแลแก้ข้อ ' + it.id]
  ]);
});

test('แท็บส่งออก: ตั้งความกว้างคอลัมน์ครั้งเดียวตอนสร้างแท็บ ไม่ทับความกว้างที่ผู้ดูแลปรับเอง (KBS-79)', async () => {
  const { g, admin } = await setup();
  g.call('apiProgressExport', admin, {});
  const sh = g.sheets.get('ส่งออกผลคะแนน');
  const wide = (label) => sh.widths[sh.rows[1].indexOf(label) + 1];
  for (const label of sh.rows[1]) assert.ok(wide(label) >= 50, 'ยังไม่ได้ตั้งความกว้าง: ' + label);
  assert.ok(wide('ชื่อสถานประกอบการ') >= 200 && wide('คะแนนรายด้าน') >= 300, 'คอลัมน์ที่ข้อความยาวต้องกว้าง');
  sh.setColumnWidth(1, 999);
  g.call('apiProgressExport', admin, {});
  assert.equal(sh.widths[1], 999);
});

test('ส่งออกผล: ผู้ดูแลเท่านั้น · แท็บ "ส่งออกผลคะแนน" ตามตัวกรอง · ไม่มีข้อมูลติดต่อ · ข้อความจากผู้สมัครไม่เป็นสูตร', async () => {
  const { g, admin, viewer, rev, A } = await setup();
  throws(() => g.call('apiProgressExport', viewer, {}), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiProgressExport', rev, {}), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiProgressExport', admin, { award: 'Z' }), /ตัวกรองประเภทรางวัล/);
  throws(() => g.call('apiProgressExport', admin, { product: 'x' }), /ตัวกรองประเภทผลิตภัณฑ์/);
  throws(() => g.call('apiProgressExport', admin, { province: 'ไม่มีจังหวัดนี้' }), /ตัวกรองจังหวัด/);
  // ชื่อที่ผู้สมัครพิมพ์ขึ้นต้นด้วย = ต้องไม่กลายเป็นสูตรในแท็บส่งออก
  const apps = g.sheets.get('ใบสมัคร');
  const jcol = apps.rows[0].indexOf('ข้อมูลทั้งหมด (JSON)');
  const row = apps.rows.find((r) => r[0] === A[0].id);
  const data = JSON.parse(row[jcol]);
  data.applicant.name = '=HYPERLINK("http://x","คลิก")';
  row[jcol] = JSON.stringify(data);

  const r = g.call('apiProgressExport', admin, { award: 'A' });
  assert.equal(r.count, ofAward('A').length);
  assert.equal(r.sheet, 'ส่งออกผลคะแนน');
  assert.match(r.url, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/SS1\/edit#gid=\d+$/);
  const sh = g.sheets.get('ส่งออกผลคะแนน');
  assert.match(String(sh.rows[0][0]), /^ผลเบื้องต้น.*รางวัล A.*คำขอ$/);
  const head = sh.rows[1];
  for (const h of ['โทรศัพท์', 'อีเมล', 'ที่ตั้งสถานที่ผลิต', 'ผู้ประสานงาน']) assert.equal(head.includes(h), false, 'ไม่มีคอลัมน์ ' + h);
  const body = sh.rows.slice(2);
  assert.equal(body.length, r.count);
  assert.equal(body[0][1], A[0].id, 'ส่งผลแล้วเรียงตามคะแนนขึ้นก่อน');
  assert.equal(body[0][5], '=HYPERLINK("http://x","คลิก")', 'เก็บเป็นข้อความ');
  assert.equal(sh.formulas || 0, 0, 'ไม่มีสูตรในแท็บส่งออก');
  assert.equal(body[0][head.indexOf('ผล (เบื้องต้น)')], 'ผ่านเกณฑ์');
  const notDone = body.find((x) => x[1] === A[3].id);
  assert.equal(notDone[5], '', 'ยังไม่ส่งผล = ไม่ใส่ชื่อ');
  assert.equal(notDone[head.indexOf('คะแนนรวม')], '');
  assert.equal(JSON.stringify(sh.rows).includes('0800'), false);
  // ส่งออกซ้ำด้วยตัวกรองที่แคบกว่า → เขียนทับ ไม่มีแถวเก่าค้าง
  const prov = SENT.find((m) => m.province).province;
  const r2 = g.call('apiProgressExport', admin, { province: prov });
  assert.equal(sh.rows.length, r2.count + 2);
  assert.equal(r2.count, SENT.filter((m) => m.province === prov).length);
});
