// ทดสอบ KBS-51 (ระยะ 2.5): แอปผู้สมัคร — สถานะพิจารณา + แนบเอกสารเพิ่มเฉพาะข้อที่ขอ + ส่งกลับ
// รันโค้ดจริงของทั้งสองโปรเจกต์บน Sheet จำลองชุดเดียวกัน (ส่งสถานะไปมาด้วย exportState/importState)
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 60, seed: 2570, endDay: END_DAY });
// ไฟล์ของ seed มีเวลาอัปโหลด = เวลาจริงตอนสร้าง ซึ่งอาจหลังเวลาจำลอง → ตั้งให้ก่อนการขอเอกสาร
for (const sh of SEED.state.sheets) {
  const c = sh.rows[0].indexOf('อัปโหลดเมื่อ');
  if (c >= 0) sh.rows.slice(1).forEach((r) => { r[c] = '2026-12-01T10:00:00.000'; });
}
const STATE = JSON.stringify(SEED.state);
const APP = SEED.manifest.find((m) => m.status === 'submitted' && m.award === 'A');
const DRAFT = SEED.manifest.find((m) => m.status !== 'submitted');
const T0 = Date.parse(END_DAY + 'T12:00:00+07:00');
const PDF = Buffer.from('%PDF-1.4 extra doc').toString('base64');
const REQ = { items: ['2.1', '1.2'], message: 'ขอภาพถ่ายพื้นที่บรรจุเพิ่มเติม', due: '2026-12-25' };

const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const plain = (x) => JSON.parse(JSON.stringify(x));
const tab = (g, name) => g.sheets.get(name);
const cell = (g, name, row, label) => String(tab(g, name).rows[row][tab(g, name).rows[0].indexOf(label)]).replace(/^'/, '');

/** ย้ายข้อมูลทั้งหมด (Sheet/Drive/ตั้งค่า) ไปอีกโปรเจกต์ — เหมือนสองโปรเจกต์ใช้ Sheet เดียวกัน */
async function staffFrom(state, offset) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(state);
  g.clock.offset = offset;
  return g;
}
function applicantFrom(state, offset) {
  const g = makeGas({ fakeClock: true });
  g.importState(state);
  g.clock.offset = offset;
  return g;
}
function staffLogin(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function applicantOf(a, id) {
  const hit = a.ctx.findApp_(id);
  const email = String(hit.obj.email);
  return { email, token: a.ctx.createSession_(email, true).token, award: a.ctx.QA_AWARDS[hit.obj.award] };
}
const slotOf = (award, itemId) => award.sections.flatMap((s) => s.items).find((it) => it.id === itemId).files[0].key;

/** เจ้าหน้าที่มอบหมาย + ขอเอกสาร → สถานะ Sheet ที่แอปผู้สมัครจะเห็น */
async function requested(mail = true) {
  const s = await staffFrom(JSON.parse(STATE), T0 - Date.now());
  const admin = staffLogin(s, 'admin@example.com');
  const reviewer = staffLogin(s, 'reviewer@example.com');
  s.call('apiAssign', admin, [{ id: APP.id, from: '' }], 'reviewer@example.com', '');
  const open = s.call('apiReviewOpen', reviewer, APP.id);
  if (!mail) s.ctx.MailApp.getRemainingDailyQuota = () => 0;
  s.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  return { s, admin, reviewer };
}

test('สถานะพิจารณา: ยังไม่มีแท็บเจ้าหน้าที่ = ตรวจเอกสาร · ร่างไม่มี stage · ไม่สร้างแท็บเอง', () => {
  const a = applicantFrom(JSON.parse(STATE), T0 - Date.now());
  const me = applicantOf(a, APP.id);
  const list = a.call('apiLogin', me.token).apps;
  const mine = list.find((x) => x.id === APP.id);
  assert.equal(mine.stage, 'review');
  const g = a.call('apiGetApp', me.token, APP.id);
  assert.deepEqual(plain(g.review), { stage: 'review', request: null, newFiles: [] });
  assert.equal(a.sheets.has('ขอเอกสารเพิ่ม'), false, 'แอปผู้สมัครไม่สร้างแท็บของระบบเจ้าหน้าที่');
  const d = applicantOf(a, DRAFT.id);
  const dl = a.call('apiLogin', d.token).apps.find((x) => x.id === DRAFT.id);
  assert.equal(dl.stage, undefined);
  assert.equal(plain(a.call('apiGetApp', d.token, DRAFT.id).review).stage, '');
});

test('ขอเอกสารเพิ่ม: ผู้สมัครเห็นข้อ ข้อความ กำหนดส่ง — ไม่เห็นคะแนน/ชื่อ/อีเมลกรรมการ', async () => {
  const { s } = await requested();
  const a = applicantFrom(s.exportState(), s.clock.offset);
  const me = applicantOf(a, APP.id);
  assert.equal(a.call('apiLogin', me.token).apps.find((x) => x.id === APP.id).stage, 'docs');
  const g = a.call('apiGetApp', me.token, APP.id);
  assert.equal(g.review.stage, 'docs');
  assert.deepEqual(plain(g.review.request.items), ['1.2', '2.1']);
  assert.equal(g.review.request.message, REQ.message);
  assert.equal(g.review.request.due, REQ.due);
  assert.equal(g.review.request.overdue, false);
  assert.deepEqual(plain(g.review.newFiles), []);
  const json = JSON.stringify(g.review);
  assert.doesNotMatch(json, /reviewer@|admin@|ทดสอบ กรรมการ|คะแนน|by/);
});

test('แนบเอกสารเพิ่ม: เฉพาะข้อที่ขอ (แม้ปิดรับสมัครแล้ว) · แก้คำตอบ/ลบไฟล์เดิมไม่ได้ · ลบไฟล์ที่เพิ่งแนบได้', async () => {
  const { s } = await requested();
  const a = applicantFrom(s.exportState(), s.clock.offset + 20 * 86400000); // 20 วันต่อมา: หมดเขตรับสมัคร + เลยกำหนดส่ง
  assert.equal(a.ctx.applyWindow_().open, false);
  const me = applicantOf(a, APP.id);
  const before = a.call('apiGetApp', me.token, APP.id);
  assert.equal(before.review.request.overdue, true, 'เลยกำหนดยังเป็นขอเอกสารเพิ่มเติม');
  // ข้อที่ไม่ได้ขอ
  throws(() => a.call('apiUpload', me.token, APP.id, slotOf(me.award, '1.1'), 'x.pdf', 'application/pdf', PDF), /เฉพาะข้อที่ขอ \(ข้อ 1\.2, 2\.1\)/);
  // ข้อที่ขอ
  const up = a.call('apiUpload', me.token, APP.id, slotOf(me.award, '2.1'), 'พื้นที่บรรจุ.pdf', 'application/pdf', PDF);
  const g = a.call('apiGetApp', me.token, APP.id);
  assert.deepEqual(plain(g.review.newFiles), [up.file.id]);
  // แก้คำตอบไม่ได้
  throws(() => a.call('apiSaveApp', me.token, APP.id, before.data, before.updatedAt), /ส่งแล้ว/);
  // ไฟล์เดิมลบไม่ได้ · ไฟล์ใหม่ลบได้
  const old = Object.values(before.files).flat()[0];
  throws(() => a.call('apiDeleteFile', me.token, APP.id, old.id), /ลบไฟล์เดิมไม่ได้/);
  a.call('apiDeleteFile', me.token, APP.id, up.file.id);
  assert.deepEqual(plain(a.call('apiGetApp', me.token, APP.id).review.newFiles), []);
  // คำขออื่นของผู้สมัคร (ไม่ได้ถูกขอเอกสาร) ยังแนบไม่ได้
  const other = SEED.manifest.find((m) => m.status === 'submitted' && m.award === 'A' && m.id !== APP.id);
  const o = applicantOf(a, other.id);
  throws(() => a.call('apiUpload', o.token, other.id, slotOf(o.award, '2.1'), 'x.pdf', 'application/pdf', PDF), /ส่งแล้ว แนบไฟล์เพิ่มไม่ได้/);
});

test('KBS-140 วันสุดท้ายส่งเอกสารเพิ่ม: ในวันนั้นยังส่งได้ถึงเที่ยงคืน หลังจากนั้นแนบ ลบ และส่งไม่ได้', async () => {
  const { s } = await requested();
  const a = applicantFrom(s.exportState(), s.clock.offset);
  a.setSetting('docRequestLastDate', '20/12/2569');
  const me = applicantOf(a, APP.id);
  const up = () => a.call('apiUpload', me.token, APP.id, slotOf(me.award, '2.1'), 'a.pdf', 'application/pdf', PDF);
  const at = (iso) => { a.clock.offset = Date.parse(iso) - Date.now(); me.token = applicantOf(a, APP.id).token; };
  at('2026-12-20T23:30:00+07:00');
  assert.equal(a.call('apiGetApp', me.token, APP.id).review.request.closed, false);
  const f = up();
  at('2026-12-21T00:10:00+07:00');
  assert.equal(a.call('apiGetApp', me.token, APP.id).review.request.closed, true);
  const re = /พ้นกำหนดส่งเอกสารเพิ่มเติมแล้ว \(วันสุดท้าย 20 ธันวาคม 2569\)/;
  throws(up, re);
  throws(() => a.call('apiDeleteFile', me.token, APP.id, f.file.id), re);
  throws(() => a.call('apiDocReturn', me.token, APP.id), re);
  a.setSetting('docRequestLastDate', ''); // ผู้ดูแลเปลี่ยนวันในแท็บตั้งค่าได้
  assert.equal(a.call('apiGetApp', me.token, APP.id).review.request.closed, false);
  assert.ok(up());
});

test('ส่งเอกสารเพิ่มกลับ → เจ้าหน้าที่: ส่งกลับแล้ว · กำลังให้คะแนน · ไฟล์ "ส่งเพิ่ม" · อีเมลถึงกรรมการ · ส่งผลได้', async () => {
  const { s, reviewer: before } = await requested();
  const page = s.call('apiReviewOpen', before, APP.id).review.updatedAt; // หน้ากรรมการที่เปิดค้างไว้ก่อนผู้สมัครส่งกลับ
  const a = applicantFrom(s.exportState(), s.clock.offset + 3600 * 1000);
  const me = applicantOf(a, APP.id);
  throws(() => a.call('apiDocReturn', me.token, APP.id), /ยังไม่ได้แนบไฟล์เพิ่ม/);
  const up = a.call('apiUpload', me.token, APP.id, slotOf(me.award, '1.2'), 'ใบรับรอง.pdf', 'application/pdf', PDF);
  const mails0 = a.mails.length;
  const r = a.call('apiDocReturn', me.token, APP.id);
  assert.equal(r.stage, 'review');
  // แท็บที่ระบบเจ้าหน้าที่อ่าน
  assert.equal(cell(a, 'ขอเอกสารเพิ่ม', 1, 'สถานะ'), 'ส่งกลับแล้ว');
  assert.equal(cell(a, 'ขอเอกสารเพิ่ม', 1, 'ผู้สมัครส่งกลับเมื่อ'), r.returnedAt);
  const rvRow = tab(a, 'การให้คะแนน').rows.findIndex((x) => String(x[0]).replace(/^'/, '') === APP.id);
  assert.equal(cell(a, 'การให้คะแนน', rvRow, 'สถานะ'), 'กำลังให้คะแนน');
  const log = tab(a, 'ประวัติการให้คะแนน').rows.slice(-1)[0].map((v) => String(v).replace(/^'/, ''));
  assert.deepEqual(log.slice(1, 5), ['ผู้สมัคร', 'ผู้สมัคร', APP.id, 'ส่งเอกสารเพิ่มกลับ']);
  assert.doesNotMatch(log.join('|'), new RegExp(me.email.replace(/[.+]/g, '\\$&')), 'ประวัติไม่มีอีเมลผู้สมัคร');
  // อีเมลถึงกรรมการ (หลังปลดล็อก) — ไม่มีชื่อ/อีเมลผู้สมัคร
  const m = a.mails.slice(mails0);
  assert.equal(m.length, 1);
  assert.equal(m[0].to, 'reviewer@example.com');
  assert.equal(m[0].lockHeld, false);
  assert.match(m[0].subject, new RegExp('ส่งเอกสารเพิ่มแล้ว คำขอ ' + APP.id));
  assert.match(m[0].body, /ข้อ 1\.2 \(1 ไฟล์\), ข้อ 2\.1 \(0 ไฟล์\)/);
  assert.doesNotMatch(m[0].body, new RegExp(me.email.replace(/[.+]/g, '\\$&') + '|ทดสอบ'));
  // ส่งซ้ำ / แนบเพิ่มหลังส่ง ไม่ได้
  throws(() => a.call('apiDocReturn', me.token, APP.id), /ไม่มีการขอเอกสารเพิ่มที่รอส่ง/);
  throws(() => a.call('apiUpload', me.token, APP.id, slotOf(me.award, '1.2'), 'x.pdf', 'application/pdf', PDF), /ส่งแล้ว แนบไฟล์เพิ่มไม่ได้/);
  assert.equal(a.call('apiLogin', me.token).apps.find((x) => x.id === APP.id).stage, 'review');

  // ระบบเจ้าหน้าที่อ่านผลชุดเดียวกัน
  const s2 = await staffFrom(a.exportState(), a.clock.offset);
  const reviewer = staffLogin(s2, 'reviewer@example.com');
  const o = s2.call('apiReviewOpen', reviewer, APP.id);
  assert.equal(o.review.status, 'doing');
  assert.equal(o.docReqs[0].status, 'returned');
  assert.equal(o.docReqs[0].returnedAt, r.returnedAt);
  const files = Object.values(o.files).flat();
  assert.deepEqual(files.filter((f) => f.extra).map((f) => f.id), [up.file.id], 'ไฟล์ใหม่มีป้ายส่งเพิ่ม');
  throws(() => s2.call('apiReviewSave', reviewer, APP.id, { items: {} }, page), /^ผู้สมัครส่งเอกสารเพิ่มแล้ว กรุณาโหลดข้อมูลล่าสุด/); // KBS-79
  // ให้คะแนนแล้วส่งผลได้ → ผู้สมัครเห็น "เสร็จสิ้น"
  let sv = s2.call('apiReviewSave', reviewer, APP.id, { items: { '1.1': { pass: false, note: 'ไม่มีหนังสือรับรอง' } } }, o.review.updatedAt);
  sv = s2.call('apiReviewSubmit', reviewer, APP.id, sv.review.updatedAt);
  assert.equal(sv.review.status, 'done');
  const a2 = applicantFrom(s2.exportState(), s2.clock.offset);
  const me2 = applicantOf(a2, APP.id);
  assert.equal(a2.call('apiLogin', me2.token).apps.find((x) => x.id === APP.id).stage, 'done');
  assert.equal(a2.call('apiGetApp', me2.token, APP.id).review.stage, 'done');
});

test('เจ้าหน้าที่ยกเลิกการขอระหว่างผู้สมัครแนบไฟล์ → แนบ/ส่งกลับไม่ได้ · ไม่ส่งอีเมล', async () => {
  const { s, reviewer } = await requested();
  const st = s.call('apiReviewOpen', reviewer, APP.id);
  s.call('apiDocRequestCancel', reviewer, APP.id, 'ผู้สมัครส่งทางอีเมลแล้ว', st.review.updatedAt);
  const a = applicantFrom(s.exportState(), s.clock.offset);
  const me = applicantOf(a, APP.id);
  assert.equal(a.call('apiGetApp', me.token, APP.id).review.stage, 'review');
  throws(() => a.call('apiUpload', me.token, APP.id, slotOf(me.award, '2.1'), 'x.pdf', 'application/pdf', PDF), /ส่งแล้ว แนบไฟล์เพิ่มไม่ได้/);
  const n = a.mails.length;
  throws(() => a.call('apiDocReturn', me.token, APP.id), /ไม่มีการขอเอกสารเพิ่มที่รอส่ง/);
  assert.equal(a.mails.length, n);
});

test('อีเมลถึงกรรมการส่งไม่ได้ (โควตาหมด) → ส่งเอกสารกลับยังสำเร็จ · ไม่มีกรรมการ → ส่งถึงผู้ดูแล', async () => {
  const { s } = await requested();
  const a = applicantFrom(s.exportState(), s.clock.offset + 60000);
  const me = applicantOf(a, APP.id);
  a.call('apiUpload', me.token, APP.id, slotOf(me.award, '2.1'), 'a.pdf', 'application/pdf', PDF);
  a.ctx.MailApp.getRemainingDailyQuota = () => 0;
  const n = a.mails.length;
  assert.equal(a.call('apiDocReturn', me.token, APP.id).stage, 'review');
  assert.equal(a.mails.length, n);
  assert.equal(cell(a, 'ขอเอกสารเพิ่ม', 1, 'สถานะ'), 'ส่งกลับแล้ว');

  // แถวการให้คะแนนถูกลบ (ผู้ดูแลแก้ Sheet เอง) → แจ้งผู้ดูแลตาม adminEmails แทน
  const { s: s2 } = await requested();
  const b = applicantFrom(s2.exportState(), s2.clock.offset + 60000);
  b.setSetting('adminEmails', 'boss@example.com');
  b.ctx.settingsCache_ = null;
  const rows = tab(b, 'การให้คะแนน').rows;
  rows.splice(rows.findIndex((x) => String(x[0]).replace(/^'/, '') === APP.id), 1);
  const me2 = applicantOf(b, APP.id);
  b.call('apiUpload', me2.token, APP.id, slotOf(me2.award, '2.1'), 'a.pdf', 'application/pdf', PDF);
  const k = b.mails.length;
  b.call('apiDocReturn', me2.token, APP.id);
  assert.deepEqual(b.mails.slice(k).map((x) => x.to), ['boss@example.com']);
});

test('สองโปรเจกต์ lock ไม่กันกัน: หน้าจอกรรมการบันทึกทับ "รอเอกสารเพิ่ม" หลังผู้สมัครส่งกลับ → ระบบเจ้าหน้าที่แก้เป็นกำลังให้คะแนนเอง', async () => {
  const { s, reviewer } = await requested();
  const o = s.call('apiReviewOpen', reviewer, APP.id);
  // ผู้สมัครส่งกลับแล้ว (แท็บขอเอกสาร) แต่สถานะการให้คะแนนยังค้าง "รอเอกสารเพิ่ม" (ถูกเขียนทับพร้อมกัน)
  const sh = tab(s, 'ขอเอกสารเพิ่ม');
  sh.rows[1][sh.rows[0].indexOf('สถานะ')] = 'ส่งกลับแล้ว';
  const sv = s.call('apiReviewSave', reviewer, APP.id, { items: { '1.1': { pass: false, note: 'ไม่มีหนังสือรับรอง' } } }, o.review.updatedAt);
  assert.equal(sv.review.status, 'doing');
  assert.equal(s.call('apiReviewSubmit', reviewer, APP.id, sv.review.updatedAt).review.status, 'done');
});

test('KBS-110 #4 กรรมการถูกปิดการใช้งานแล้ว → อีเมลส่งเอกสารกลับไปที่ผู้ดูแล ไม่ใช่กรรมการคนนั้น', async () => {
  const { s } = await requested();
  const st = s.sheets.get('เจ้าหน้าที่');
  const head = st.rows[0].map(String);
  const r = st.rows.findIndex((x) => String(x[head.indexOf('อีเมล')]).toLowerCase() === 'reviewer@example.com');
  st.rows[r][head.indexOf('ใช้งานอยู่')] = 'FALSE';
  const a = applicantFrom(s.exportState(), s.clock.offset + 3600 * 1000);
  a.setSetting('adminEmails', 'admin@example.com');
  const me = applicantOf(a, APP.id);
  a.call('apiUpload', me.token, APP.id, slotOf(me.award, '2.1'), 'พื้นที่บรรจุ.pdf', 'application/pdf', PDF);
  const mails0 = a.mails.length;
  a.call('apiDocReturn', me.token, APP.id);
  const m = a.mails.slice(mails0);
  assert.equal(m.length, 1);
  assert.doesNotMatch(m[0].to, /reviewer@example\.com/, 'ไม่ส่งถึงกรรมการที่ถูกปิดการใช้งาน');
  assert.match(m[0].to, /admin@example\.com/);
});
