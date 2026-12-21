// KBS-110: ข้อที่ Codex และ Fable พบตอนรีวิวโค้ดทั้งระบบ (commit 74ac3b9) — ฝั่งระบบเจ้าหน้าที่
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18', REVIEWS = 'การให้คะแนน', WHO = 'reviewer@example.com';
const SEED = seedState({ n: 80, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted' && m.award === 'A');
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
async function setup(n = 1) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com'), reviewer = login(g, WHO);
  const ids = SENT.slice(0, n).map((m) => m.id);
  g.call('apiAssign', admin, ids.map((id) => ({ id, from: '' })), WHO, '');
  const tab = () => g.sheets.get(REVIEWS);
  const col = (label) => tab().rows[0].indexOf(label);
  const rowOf = (id) => tab().rows.find((r) => String(r[0]).replace(/^'/, '') === id);
  return { g, admin, reviewer, ids, col, rowOf };
}
const stamp = (g, tok, id) => g.call('apiReviewOpen', tok, id).review.updatedAt;

test('#8 เซลล์คะแนน JSON เสีย: เปิด/บันทึก/ปลดล็อกไม่เขียนคะแนนว่างทับ · Dashboard ไม่นับเป็น 0 คะแนน', async () => {
  const { g, admin, reviewer, ids, col, rowOf } = await setup(1);
  const id = ids[0];
  g.call('apiReviewSave', reviewer, id, { items: { '1.1': { pass: true } } }, stamp(g, reviewer, id));
  const c = col('คะแนนรายข้อ (JSON)') >= 0 ? col('คะแนนรายข้อ (JSON)') : g.ctx.REVIEW_COLS.findIndex((x) => x[0] === 'items');
  const broken = '{"1.1":{"pass":tru';
  rowOf(id)[c] = broken; // มีคนแก้เซลล์จนอ่านไม่ออก
  throws(() => g.call('apiReviewOpen', reviewer, id), /อ่านไม่ออก/);
  const upd = () => String(rowOf(id)[g.ctx.REVIEW_COLS.findIndex((x) => x[0] === 'updatedAt')]);
  throws(() => g.call('apiReviewSave', admin, id, { items: { '1.2': { pass: true } } }, upd()), /อ่านไม่ออก/);
  assert.equal(rowOf(id)[c], broken, 'ห้ามเขียนทับเซลล์ที่ยังกู้ได้');
  // Dashboard: คำขอที่ส่งผลแล้วแต่คะแนนอ่านไม่ออก ต้องไม่มีคะแนนรวม 0
  const st = g.ctx.REVIEW_COLS.findIndex((x) => x[0] === 'status');
  rowOf(id)[st] = 'ส่งผลแล้ว';
  g.ctx.progressCacheClear_();
  const d = g.call('apiProgressDashboard', admin, { refresh: true });
  const a = d.apps.find((x) => x.id === id);
  assert.ok(a && a.total === undefined, 'ไม่มีคะแนนรวม (ไม่ใช่ 0): ' + JSON.stringify(a && a.total));
  assert.ok(d.unreadable >= 1, 'นับว่าอ่านไม่ออก');
  throws(() => g.call('apiReviewUnlock', admin, id, 'แก้คะแนน', upd()), /อ่านไม่ออก/);
  assert.equal(rowOf(id)[c], broken, 'ปลดล็อกแล้วต้องไม่เขียนคะแนนว่างทับ');
});

test('#2 แคช Dashboard: ระหว่างคำนวณมีการปลดล็อก/ล้างแคช → ไม่เก็บชุดข้อมูลเก่าลงแคช', async () => {
  const { g } = await setup(1);
  const C = g.ctx;
  C.progressCacheClear_();
  const real = C.progressStats_;
  C.progressStats_ = function () { const data = real(); C.progressCacheClear_(); return data; }; // ผู้ดูแลปลดล็อกพอดีระหว่างคำนวณ
  C.progressCached_(true);
  C.progressStats_ = real;
  assert.equal(C.progressCacheGet_(C.staffCache_()), null, 'ชุดที่คำนวณก่อนล้างแคชต้องไม่ถูกใช้');
  C.progressCached_(true);
  assert.ok(C.progressCacheGet_(C.staffCache_()), 'คำนวณรอบถัดไปตามปกติ เก็บแคชได้');
});

test('#11 ขอเอกสารเพิ่มได้เฉพาะข้อที่มีช่องแนบไฟล์ (ข้อรับรองตนเองผู้สมัครแนบไม่ได้ จะค้างจนต้องยกเลิก)', async () => {
  const { g, reviewer, ids } = await setup(1);
  const id = ids[0];
  const A = g.ctx.QA_AWARDS.annual;
  const noFile = A.sections.flatMap((s) => s.items).find((it) => !(it.files || []).length);
  assert.ok(noFile, 'มีข้อที่ไม่มีช่องแนบไฟล์ในเกณฑ์ A');
  const due = '2026-12-28';
  throws(() => g.call('apiDocRequest', reviewer, id, { items: [noFile.id], message: 'ขอเอกสาร', due }, stamp(g, reviewer, id)), /ไม่มีช่องแนบไฟล์/);
  assert.match(read('staff/s_score.html'), /\(it\.files \|\| \[\]\)\.length/, 'หน้าขอเอกสารแสดงเฉพาะข้อที่มีช่องแนบไฟล์');
});

test('#7 ยกเลิกขอเอกสาร: ผู้สมัครส่งกลับพอดีระหว่างที่หน้านี้อ่านแท็บ (คนละโปรเจกต์ lock ไม่กันกัน) → ไม่เขียน "ยกเลิก" ทับ "ส่งกลับแล้ว"', async () => {
  const { g, reviewer, ids } = await setup(1);
  const id = ids[0];
  const A = g.ctx.QA_AWARDS.annual;
  const withFile = A.sections.flatMap((s) => s.items).find((it) => (it.files || []).length);
  g.call('apiDocRequest', reviewer, id, { items: [withFile.id], message: 'ขอเอกสาร', due: '2026-12-28' }, stamp(g, reviewer, id));
  const docs = g.sheets.get('ขอเอกสารเพิ่ม');
  const sCol = g.ctx.DOC_REQ_COLS.length - 1;
  const real = g.ctx.docReqRows_;
  let snap = null;
  g.ctx.docReqRows_ = function (sh, appId) {
    const rows = snap || (snap = real(sh, appId)); // หน้านี้เห็นข้อมูลก่อนผู้สมัครส่งกลับ
    if (sh === docs || (sh && sh.getName && sh.getName() === 'ขอเอกสารเพิ่ม')) {
      docs.rows.forEach((r) => { if (String(r[0]).replace(/^'/, '') === id) r[sCol] = 'ส่งกลับแล้ว'; }); // ผู้สมัครส่งกลับหลังอ่าน
    }
    return rows;
  };
  throws(() => g.call('apiDocRequestCancel', reviewer, id, 'ไม่ต้องแล้ว', stamp(g, reviewer, id)), /ส่งเอกสารกลับแล้ว/);
  g.ctx.docReqRows_ = real;
  const row = docs.rows.find((r) => String(r[0]).replace(/^'/, '') === id);
  assert.equal(row[sCol], 'ส่งกลับแล้ว');
});
