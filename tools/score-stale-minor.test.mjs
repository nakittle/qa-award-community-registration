// รอบตรวจโค้ด 25 ธ.ค. 69 กลุ่ม 1 ข้อ 6–8 (KBS-180): หน้าจอค้างส่งผลด้วยข้อมูลเก่าไม่ได้ · ประวัติ "ยืนยันตามผู้สมัคร" ตรงจริง · เรื่องย่อย
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';
import { fullScore } from './case-helper.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const REV = 'any@example.com', REV2 = 'two@example.com';

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const itemsOf = (award) => award.sections.flatMap((s) => s.items);
async function assigned(code, pick) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const sh = g.sheets.get('เจ้าหน้าที่');
  sh.rows.push([REV, 'ทดสอบ กรรมการ ทุกเขต', 'reviewer', '', 'TRUE', ''], [REV2, 'กรรมการ สอง', 'reviewer', '', 'TRUE', '']);
  const admin = login(g, 'admin@example.com'), rev = login(g, REV);
  const app = SENT.filter((m) => m.award === code).find((m) => !pick || pick(g, m)) || assert.fail('seed ไม่มีคำขอที่ต้องการ');
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], REV, '');
  const award = Object.values(g.ctx.QA_AWARDS).find((a) => a.code === code);
  const open = (tok = rev) => plain(g.call('apiReviewOpen', tok, app.id));
  const caseRow = () => plain(g.call('apiCaseList', admin)).apps.find((a) => a.id === app.id);
  const put = (key, note = '') => plain(g.call('apiCaseSave', admin, [{ id: app.id, saw: (caseRow().res || {}).at || '' }], key, note));
  const logs = () => g.sheets.get('ประวัติการให้คะแนน').objects().filter((r) => r['เลขคำขอ'] === app.id);
  return { g, admin, rev, app, award, open, put, logs };
}
/** แก้คำตอบในใบสมัครตรง ๆ เหมือนผู้สมัครแก้แล้วส่งใหม่หลังผู้ดูแลเปิดให้แก้ไข (เลขคำขอและสถานะเดิม) */
function resubmit(g, id, change) {
  const C = g.ctx, sh = g.sheets.get(C.SHEET_APPS), col = C.colIndex_(C.APP_COLS, 'json');
  const row = sh.rows.find((r) => String(r[0]) === id), data = JSON.parse(row[col]);
  change(data);
  row[col] = JSON.stringify(data);
}

test('ข้อ 6 — ผู้ดูแลเปลี่ยนผลตรวจประวัติคดีหลังหน้าให้คะแนนโหลด: ส่งผลด้วยหน้าจอเดิมไม่ได้ ต้องโหลดใหม่', async () => {
  const { g, rev, app, award, open, put } = await assigned('P');
  put('clean');
  let o = open();
  assert.match(o.seen, /^[0-9a-f]+\.[0-9a-f]+$/, 'หน้าให้คะแนนได้รหัสของข้อมูลที่เห็น');
  const st = plain(g.call('apiReviewSave', rev, app.id, { items: fullScore(award) }, o.review.updatedAt, o.seen));
  assert.deepEqual([st.summary.total, st.summary.result], [100, 'pass'], 'กรรมการเห็น 100 ผ่านเกณฑ์');

  put('case', 'คดีทดสอบ'); // ระหว่างกล่องยืนยันส่งผลเปิดอยู่
  throws(() => g.call('apiReviewSubmit', rev, app.id, st.review.updatedAt, o.seen), /ผลตรวจประวัติคดี.*กรุณาโหลดข้อมูลล่าสุด/);
  assert.equal(open().review.status, 'doing', 'ยังไม่ถูกส่งผล');

  o = open();
  assert.equal(o.summary.result, 'notQualified', 'โหลดใหม่แล้วเห็นผลจริง');
  const done = plain(g.call('apiReviewSubmit', rev, app.id, o.review.updatedAt, o.seen));
  assert.deepEqual([done.review.status, done.summary.result], ['done', 'notQualified']);
});

test('ข้อ 6 — บันทึกคะแนนรายข้อระหว่างที่ผลตรวจคดีเปลี่ยนยังทำได้ (คะแนนของกรรมการไม่เกี่ยวกับผลตรวจ) · หน้าจอรุ่นเก่าที่ไม่ส่งรหัสยังใช้ได้', async () => {
  const { g, rev, app, award, open, put } = await assigned('A');
  const o = open(), gate = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck);
  put('clean');
  const st = plain(g.call('apiReviewSave', rev, app.id, { items: { [gate.id]: { pass: true } } }, o.review.updatedAt, o.seen));
  assert.deepEqual(st.review.items[gate.id], { pass: true });
  const old = plain(g.call('apiReviewSave', rev, app.id, { items: fullScore(award) }, st.review.updatedAt));
  assert.equal(plain(g.call('apiReviewSubmit', rev, app.id, old.review.updatedAt)).review.status, 'done');
});

test('ข้อ 6 — ผู้สมัครแก้แล้วส่งใหม่หลังหน้าให้คะแนนโหลด: บันทึกและส่งผลด้วยคำตอบเก่าไม่ได้', async () => {
  const { g, rev, app, award, open } = await assigned('A');
  const o = open(), gate = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck);
  resubmit(g, app.id, (d) => { d.applicant.productName = 'ผลิตภัณฑ์ที่แก้แล้ว'; });
  const save = (seen) => g.call('apiReviewSave', rev, app.id, { items: { [gate.id]: { pass: true } }, asSelf: [gate.id] }, o.review.updatedAt, seen);
  throws(() => save(o.seen), /ผู้สมัครแก้ไขและส่งใบสมัครใหม่.*กรุณาโหลดข้อมูลล่าสุด/);
  throws(() => g.call('apiReviewSubmit', rev, app.id, o.review.updatedAt, o.seen), /ผู้สมัครแก้ไขและส่งใบสมัครใหม่/);
  assert.deepEqual(open().review.items, {}, 'ไม่มีอะไรถูกบันทึก');
  const fresh = open();
  assert.notEqual(fresh.seen, o.seen);
  assert.equal(fresh.app.applicant.productName, 'ผลิตภัณฑ์ที่แก้แล้ว');
  assert.deepEqual(plain(save(fresh.seen)).review.items[gate.id], { pass: true }, 'โหลดใหม่แล้วบันทึกได้');
});

test('ข้อ 7 — ประวัติ "ยืนยันตามผู้สมัคร" ลงเฉพาะข้อที่ค่าที่บันทึกตรงกับที่ผู้สมัครเลือกจริง', async () => {
  // คำขอที่มีข้อเลือก 1 ข้ออย่างน้อย 2 ข้อที่ผู้สมัครตอบ และมีตัวเลือกอื่นที่ไม่ตัดสิทธิ์
  const { g, rev, app, award, open, logs } = await assigned('A');
  const o = open();
  const can = itemsOf(award).filter((it) => it.type === 'choice' && !it.adminCheck && o.self[it.id].answered && !o.self[it.id].disqualify && it.options.filter((x) => !x.disqualify).length > 1);
  assert.ok(can.length >= 2, 'seed ต้องมีข้อเลือก 1 ข้อที่ตอบแล้วอย่างน้อย 2 ข้อ');
  const [same, diff] = can, mine = (it) => o.answers[it.id].choice;
  const other = diff.options.find((x) => !x.disqualify && x.id !== mine(diff)).id;
  const gate = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck && !o.self[it.id].ok);
  const items = { [same.id]: { choice: mine(same) }, [diff.id]: { choice: other, note: 'หลักฐานไม่ตรง' } };
  const ids = [same.id, diff.id];
  if (gate) { items[gate.id] = { pass: true }; ids.push(gate.id); } // เอกสารไม่ครบ ระบบไม่ได้เสนอให้ยืนยัน กรรมการเลือกผ่านเอง
  let st = plain(g.call('apiReviewSave', rev, app.id, { items, asSelf: ids }, o.review.updatedAt, o.seen));
  const last = () => logs().filter((r) => r['ข้อ'] === 'ยืนยันตามผู้สมัคร').map((r) => String(r['ค่าใหม่']));
  assert.deepEqual(last(), [same.id], 'ข้อที่กรรมการปรับเอง และข้อคุณสมบัติที่เอกสารไม่ครบ ไม่ถูกบันทึกว่ายืนยันตามผู้สมัคร');

  // หน้าจอรุ่นเก่าส่ง asSelf: true ทั้งชุด → ตรวจแบบเดียวกัน
  const third = can[2] || null;
  if (third) {
    st = plain(g.call('apiReviewSave', rev, app.id, { items: { [third.id]: { choice: mine(third) }, [same.id]: { choice: mine(same), note: 'เพิ่มความเห็น' } }, asSelf: true }, st.review.updatedAt, o.seen));
    assert.deepEqual(last(), [same.id, third.id], 'แก้แค่ความเห็นของข้อที่ยืนยันไปแล้ว ไม่ลงซ้ำ');
  }
  // ไม่ส่ง asSelf = กรรมการให้คะแนนเอง ไม่ลงประวัติ
  const n = last().length, next = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck && o.self[it.id].ok && !st.review.items[it.id]);
  if (next) {
    g.call('apiReviewSave', rev, app.id, { items: { [next.id]: { pass: true } } }, st.review.updatedAt, o.seen);
    assert.equal(last().length, n);
  }
});

test('ข้อ 8 — ส่งผลโดยไม่มีคะแนนรายข้อ (ไม่ผ่านคุณสมบัติจากผลตรวจคดี): เปิดสไลด์นำเสนอและหน้าสถิติได้', async () => {
  const { g, admin, rev, app, open, put } = await assigned('P');
  put('case', 'คดีทดสอบ');
  const o = open();
  g.call('apiReviewSubmit', rev, app.id, o.review.updatedAt, o.seen);
  const row = g.sheets.get('การให้คะแนน').objects().find((r) => r['เลขคำขอ'] === app.id);
  assert.equal(String(row['คะแนนรายข้อ (JSON)'] || ''), '', 'เซลล์คะแนนรายข้อว่าง');
  const slide = plain(g.call('apiPresentApp', admin, app.id));
  assert.deepEqual([slide.result, slide.total], ['notQualified', 0]);
  const stats = plain(g.call('apiItemStats', admin));
  assert.ok(!JSON.stringify(stats.bad || []).includes(app.id), 'หน้าสถิติไม่นับใบนี้เป็นข้อมูลเสีย');
});

test('ข้อ 8 — เปลี่ยนกรรมการระหว่างรอเอกสารเพิ่ม: สถานะของคนใหม่เป็น "รอเอกสารเพิ่ม" ตรงกับคำขอเอกสารที่ยังค้าง', async () => {
  const { g, admin, rev, app, award, open } = await assigned('A');
  const gate = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck);
  g.call('apiDocRequest', rev, app.id, { items: [gate.id], message: 'ขอเอกสาร', due: '2026-12-25' }, open().review.updatedAt);
  assert.equal(open().review.status, 'waiting');
  const r = plain(g.call('apiAssign', admin, [{ id: app.id, from: REV }], REV2, 'กรรมการเดิมลา'));
  assert.deepEqual(r.items, [{ id: app.id, status: 'waiting' }]);
  const two = login(g, REV2), o2 = plain(g.call('apiReviewOpen', two, app.id));
  assert.equal(o2.review.status, 'waiting');
  assert.equal(o2.docReqs.filter((d) => d.status === 'open').length, 1, 'คนใหม่เห็นคำขอเอกสารที่ยังค้าง');
  assert.equal(plain(g.call('apiMyWork', two)).items.find((x) => x.id === app.id).status, 'waiting');
  // ยกเลิกการขอแล้วทำต่อได้ตามปกติ
  const c = plain(g.call('apiDocRequestCancel', two, app.id, 'ไม่ต้องใช้แล้ว', o2.review.updatedAt));
  assert.equal(c.state.review.status, 'doing', 'ยกเลิกแล้วไม่ค้างเป็นรอเอกสารเพิ่ม');
});

test('ข้อ 8 — แถวคะแนนซ้ำเลขคำขอ (ผู้ดูแลคัดลอกแถวใน Sheet): งานของฉันแสดงคำขอนั้นครั้งเดียวจากแถวล่างสุด', async () => {
  const { g, rev, app } = await assigned('A');
  const sh = g.sheets.get('การให้คะแนน'), row = sh.rows.find((r) => String(r[0]) === app.id);
  sh.rows.splice(1, 0, row.slice()); // สำเนาอยู่เหนือแถวจริง
  const w = plain(g.call('apiMyWork', rev));
  assert.equal(w.items.filter((x) => x.id === app.id).length, 1);
});
