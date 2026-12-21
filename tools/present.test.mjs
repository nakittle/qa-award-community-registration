// KBS-105: โหมดนำเสนอรายสถานประกอบการต่อคณะกรรมการใหญ่ — ผู้ดูแลและผู้บริหาร · เฉพาะคำขอที่กรรมการส่งผลแล้ว
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function full(award, pick) {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: pick === 'top' ? it.options.map((o) => o.id) : [it.options[it.options.length - 1].id] };
    else if (it.type === 'level') { const lv = it.levels[pick === 'top' ? 0 : it.levels.length - 1]; out[it.id] = { level: lv.id, score: pick === 'top' ? lv.hi : lv.lo }; }
    else { const os = it.options.filter((o) => !o.disqualify); const o = pick === 'top' ? os[0] : os[os.length - 1]; out[it.id] = { choice: o.id }; }
  }
  return out;
}
const filesOf = (g, id) => {
  const sh = g.sheets.get('ไฟล์แนบ'), head = sh.rows[0];
  const col = (k) => head.findIndex((h) => h === k);
  return sh.rows.slice(1).filter((r) => String(r[col('เลขคำขอ')]) === id)
    .map((r) => ({ slot: String(r[col('ช่องไฟล์')]), fileId: String(r[col('fileId')]) }));
};

/** A: ส่งผลสูง (มีความเห็น) · ส่งผลต่ำ · ยังให้คะแนนไม่เสร็จ — ทุกคำขอมีภาพประกอบครบ (seed) */
async function setup() {
  const g = await makeStaffGas({ fakeClock: true, fileBytes: () => [0xff, 0xd8, 0xff, 0xe0, 0, 0x10] });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com');
  const rev = login(g, 'reviewer@example.com');
  const viewer = login(g, 'viewer@example.com');
  const A = SENT.filter((m) => m.award === 'A' && filesOf(g, m.id).some((f) => f.slot === 'ph-product')).slice(0, 3);
  assert.equal(A.length, 3, 'seed มีคำขอ A ที่แนบภาพประกอบ');
  g.call('apiAssign', admin, A.map((a) => ({ id: a.id, from: '' })), 'reviewer@example.com', '');
  const award = g.ctx.QA_AWARDS.annual;
  const score = (id, items, patch, submit) => {
    let r = g.call('apiReviewSave', rev, id, { items, ...patch }, g.call('apiReviewOpen', rev, id).review.updatedAt);
    if (submit) r = g.call('apiReviewSubmit', rev, id, r.review.updatedAt);
    return r;
  };
  const top = full(award, 'top');
  top['2.1'] = { ...top['2.1'], note: 'ห้องผลิตสะอาด แยกโซนชัดเจน' };
  score(A[0].id, top, { comment: 'เหมาะเป็นต้นแบบของจังหวัด' }, true);
  score(A[1].id, full(award, 'low'), {}, true);
  score(A[2].id, { '1.1': { pass: true } }, {}, false);
  return { g, admin, rev, viewer, A };
}

test('รายการนำเสนอ: เฉพาะคำขอที่ส่งผลแล้ว เรียงคะแนนมากไปน้อย ผู้ดูแลและผู้บริหารได้ชุดเดียวกัน · กรรมการเปิดไม่ได้', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const L = plain(g.call('apiPresentList', admin, 'A'));
  assert.deepEqual(L.apps.map((a) => a.id), [A[0].id, A[1].id], 'เฉพาะที่ส่งผลแล้ว คะแนนสูงก่อน');
  assert.equal(L.award.code, 'A');
  assert.equal(L.threshold, 70);
  const a = L.apps[0];
  assert.equal(a.total, 100);
  assert.equal(a.result, 'pass');
  assert.match(a.name, /^ทดสอบ วิสาหกิจชุมชน/);
  assert.ok(a.product && a.province && a.region >= 1 && a.region <= 13, 'ผลิตภัณฑ์ จังหวัด เขตสุขภาพ');
  assert.equal(a.secs.length, L.sections.length, 'คะแนนรายด้านครบทุกด้านที่มีคะแนน');
  assert.deepEqual(plain(g.call('apiPresentList', viewer, 'A')).apps, L.apps, 'ผู้บริหารเห็นชุดเดียวกัน');
  assert.deepEqual(plain(g.call('apiPresentList', admin, 'B')).apps, [], 'ประเภทที่ยังไม่มีผล');
  throws(() => g.call('apiPresentList', rev, 'A'), /สิทธิ์/);
  throws(() => g.call('apiPresentList', admin, 'X'), /ประเภทรางวัล/);
  const json = JSON.stringify(L);
  assert.equal(/0800\d{6}|test-\d{4}@|ทดสอบ ผู้ประสาน/.test(json), false, 'ไม่มีเบอร์ อีเมล ผู้ประสานงาน');
});

test('รายละเอียดสถานประกอบการ: คะแนนรายข้อ (ตนเอง/กรรมการ) ความเห็น ไฟล์หลักฐานต่อข้อ และภาพประกอบ 3 ภาพ', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const d = plain(g.call('apiPresentApp', viewer, A[0].id));
  assert.equal(d.app.id, A[0].id);
  assert.match(d.app.name, /^ทดสอบ วิสาหกิจชุมชน/);
  assert.equal(d.total, 100);
  assert.equal(d.result, 'pass');
  assert.equal(d.threshold, 70);
  assert.equal(d.comment, 'เหมาะเป็นต้นแบบของจังหวัด');
  assert.deepEqual(d.photos.map((p) => p.key), ['ph-product', 'ph-sign', 'ph-wide']);
  assert.ok(d.photos.every((p) => p.files.length >= 1 && p.files[0].id), 'ภาพครบ 3 ช่อง');
  const items = d.sections.flatMap((s) => s.items);
  const i21 = items.find((x) => x.id === '2.1');
  assert.equal(i21.rv, i21.max, 'กรรมการให้เต็ม');
  assert.equal(i21.note, 'ห้องผลิตสะอาด แยกโซนชัดเจน');
  assert.ok(typeof i21.self === 'object' && 'lo' in i21.self && 'hi' in i21.self, 'คะแนนประเมินตนเองเป็นช่วง');
  assert.ok(i21.label, 'ระดับ/ตัวเลือกที่กรรมการเลือก');
  const gate = items.find((x) => x.type === 'gate');
  assert.equal(gate.pass, true);
  assert.ok(items.some((x) => x.files.length > 0), 'มีไฟล์หลักฐานต่อข้อ');
  for (const s of d.sections.filter((x) => x.max > 0)) assert.equal(s.score, s.items.reduce((n, x) => n + (x.rv || 0), 0), s.title);
  const json = JSON.stringify(d);
  assert.equal(/0800\d{6}|test-\d{4}@|ทดสอบ ผู้ประสาน|ทดสอบ \d+ หมู่/.test(json), false, 'ไม่มีข้อมูลติดต่อหรือที่อยู่');
  assert.equal(json.includes('reviewer@example.com'), false, 'ไม่มีอีเมลกรรมการ');
  throws(() => g.call('apiPresentApp', admin, A[2].id), /ยังไม่ส่งผล/);
  throws(() => g.call('apiPresentApp', rev, A[0].id), /สิทธิ์/);
});

test('ไฟล์ในโหมดนำเสนอ: เปิดได้เฉพาะไฟล์ของคำขอที่ส่งผลแล้ว และไม่เปิดแชร์ใน Drive', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const ph = filesOf(g, A[0].id).find((f) => f.slot === 'ph-product');
  const f = plain(g.call('apiPresentFile', viewer, A[0].id, ph.fileId));
  assert.equal(f.id, ph.fileId);
  assert.match(f.mime, /^image\//);
  assert.equal(f.preview, true);
  assert.ok(f.b64.length > 0);
  const other = filesOf(g, A[1].id)[0];
  throws(() => g.call('apiPresentFile', admin, A[0].id, other.fileId), /ไม่พบไฟล์นี้ในคำขอ/);
  throws(() => g.call('apiPresentFile', admin, A[2].id, filesOf(g, A[2].id)[0].fileId), /ยังไม่ส่งผล/);
  throws(() => g.call('apiPresentFile', rev, A[0].id, ph.fileId), /สิทธิ์/);
});

test('หน้าเว็บ: เมนูนำเสนอสำหรับผู้ดูแลและผู้บริหาร · ปุ่มลูกศรเปลี่ยนสไลด์ · Esc ออก · เลือกได้ 20 รายการแรกเป็นค่าเริ่มต้น', () => {
  const core = readFileSync(new URL('../staff/s_core.html', import.meta.url), 'utf8');
  assert.match(core, /id: 'present', label: 'นำเสนอคณะกรรมการ'/);
  assert.equal((core.match(/id: 'present'/g) || []).length, 2, 'ผู้ดูแลและผู้บริหาร');
  const page = readFileSync(new URL('../staff/s_present.html', import.meta.url), 'utf8');
  assert.match(page, /ArrowRight/);
  assert.match(page, /ArrowLeft/);
  assert.match(page, /Escape/);
  assert.match(page, /DEFAULT_PICK = 20/);
  const idx = readFileSync(new URL('../staff/s_index.html', import.meta.url), 'utf8');
  assert.match(idx, /include\('s_present'\)/);
});
