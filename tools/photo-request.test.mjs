// KBS-111: ขอภาพประกอบการนำเสนอใหม่ผ่าน "ขอเอกสารเพิ่มเติม" — ระบบเจ้าหน้าที่ขอ → ผู้สมัครแนบ → กรรมการเห็น → โหมดนำเสนอใช้ภาพใหม่
// รันโค้ดจริงของทั้งสองโปรเจกต์บน Sheet จำลองชุดเดียวกัน · ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
for (const sh of SEED.state.sheets) { // ไฟล์ของ seed มีเวลาอัปโหลด = เวลาจริง → ตั้งให้ก่อนการขอเอกสาร
  const c = sh.rows[0].indexOf('อัปโหลดเมื่อ');
  if (c >= 0) sh.rows.slice(1).forEach((r) => { r[c] = '2026-12-01T10:00:00.000'; });
}
const STATE = JSON.stringify(SEED.state);
const FILES = SEED.state.sheets.find((s) => s.rows[0].includes('ช่องไฟล์'));
const has = (id) => FILES.rows.some((r) => String(r[FILES.rows[0].indexOf('เลขคำขอ')]) === id && String(r[FILES.rows[0].indexOf('ช่องไฟล์')]) === 'ph-sign');
const pickApp = (award) => SEED.manifest.find((m) => m.status === 'submitted' && m.award === award && has(m.id));
const APP = pickApp('B'), APP_A = pickApp('A'); // B: ภาพอยู่นอกข้อเกณฑ์ (ขอที่ "ภาพประกอบ") · A, P, E: อยู่ในข้อประวัติ ขอที่ข้อนั้น (KBS-139)
const T0 = Date.parse(END_DAY + 'T12:00:00+07:00');
const PDF = Buffer.from('%PDF-1.4 extra doc').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString('base64');
const LABEL = 'ภาพประกอบการนำเสนอ';
const REQ = { items: ['photos', '4'], message: 'ภาพป้ายไม่ชัด ขอภาพใหม่', due: '2026-12-25' };

const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const plain = (x) => JSON.parse(JSON.stringify(x));
const last = (g, name, label) => { const t = g.sheets.get(name); return String(t.rows[t.rows.length - 1][t.rows[0].indexOf(label)]).replace(/^'/, ''); };

async function staffFrom(state, offset) {
  const g = await makeStaffGas({ fakeClock: true, fileBytes: () => [0xff, 0xd8, 0xff, 0xe0, 0, 0x10] });
  g.importState(state);
  g.clock.offset = offset;
  return g;
}
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
async function setup(app = APP) {
  const s = await staffFrom(JSON.parse(STATE), T0 - Date.now());
  const admin = login(s, 'admin@example.com');
  const reviewer = login(s, 'reviewer@example.com');
  s.call('apiAssign', admin, [{ id: app.id, from: '' }], 'reviewer@example.com', '');
  return { s, admin, reviewer, open: s.call('apiReviewOpen', reviewer, app.id) };
}
function applicant(s, app = APP) {
  const a = makeGas({ fakeClock: true });
  a.importState(s.exportState());
  a.clock.offset = s.clock.offset + 3600 * 1000;
  return { a, token: a.ctx.createSession_(String(a.ctx.findApp_(app.id).obj.email), true).token };
}
const up = (a, token, slot, name, mime = 'image/jpeg', b64 = JPG, app = APP) => a.call('apiUpload', token, app.id, slot, name, mime, b64);

test('หน้าให้คะแนนได้รายการช่องภาพประกอบ และไฟล์ภาพที่ผู้สมัครแนบ', async () => {
  const { open } = await setup();
  assert.deepEqual(plain(open.criteria.photos || []).map((p) => p.key).filter((k) => open.slots[k].must && !/\d$/.test(k)), ['ph-logo', 'ph-product', 'ph-sign', 'ph-wide']);
  assert.ok(open.files['ph-sign'].length >= 1);
});

test('ขอภาพประกอบได้: อีเมลและประวัติใช้ชื่อภาพประกอบ ไม่ใช่ "ข้อ photos" · ลำดับอยู่หลังข้อเกณฑ์', async () => {
  const { s, reviewer, open } = await setup();
  const p = s.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt, true);
  assert.match(p.body, new RegExp('- ข้อ 4 [^\\n]+\\n- ' + LABEL));
  assert.match(p.body, /JPG หรือ PNG \(โลโก้ใช้ไฟล์ AI ได้\)/);
  assert.doesNotMatch(p.body, /photos/);
  const r = s.call('apiDocRequest', reviewer, APP.id, REQ, open.review.updatedAt);
  assert.deepEqual(plain(r.docReqs[0].items), ['4', 'photos']);
  assert.equal(last(s, 'ขอเอกสารเพิ่ม', 'ข้อที่ขอ'), '4, photos');
  const log = JSON.stringify(s.sheets.get('ประวัติการให้คะแนน').rows.at(-1));
  assert.match(log, new RegExp('ข้อ 4, ' + LABEL));
  assert.doesNotMatch(log, /photos/);
});

test('ขอเฉพาะภาพประกอบก็ได้ · รหัสที่ไม่มีจริงยังถูกปฏิเสธ', async () => {
  const { s, reviewer, open } = await setup();
  const only = s.call('apiDocRequest', reviewer, APP.id, { ...REQ, items: ['photos'] }, open.review.updatedAt, true);
  assert.match(only.body, new RegExp('- ' + LABEL));
  throws(() => s.call('apiDocRequest', reviewer, APP.id, { ...REQ, items: ['ph-sign'] }, open.review.updatedAt), /ไม่มีข้อ ph-sign/);
});

test('ผู้สมัครแนบภาพใหม่ได้เฉพาะช่องที่ขอ → ส่งกลับ → กรรมการเห็นป้ายส่งเพิ่ม → โหมดนำเสนอใช้ภาพใหม่', async () => {
  const { s, reviewer, open } = await setup();
  s.call('apiDocRequest', reviewer, APP.id, { ...REQ, items: ['photos'] }, open.review.updatedAt);
  const { a, token } = applicant(s);
  assert.deepEqual(plain(a.call('apiGetApp', token, APP.id).review.request.items), ['photos']);
  throws(() => up(a, token, '4a', 'x.pdf', 'application/pdf', PDF), new RegExp('เฉพาะ.*' + LABEL));
  try { up(a, token, '4a', 'x.pdf', 'application/pdf', PDF); } catch (e) { assert.doesNotMatch(e.message, /photos/); }
  throws(() => up(a, token, 'ph-sign', 'x.pdf', 'application/pdf', PDF), /JPG/);
  throws(() => up(a, token, 'ph-sign', 'x.ai', 'application/illustrator', PDF), /รับเฉพาะรูปภาพ JPG หรือ PNG/);
  up(a, token, 'ph-sign', 'ป้ายใหม่-1.jpg');
  a.clock.advance(5000);
  const newest = up(a, token, 'ph-sign', 'ป้ายใหม่-2.jpg').file.id;
  const old = plain(a.call('apiGetApp', token, APP.id));
  assert.equal(old.review.newFiles.length, 2);
  const mails = a.mails.length;
  a.call('apiDocReturn', token, APP.id);
  const mail = a.mails.slice(mails)[0];
  assert.match(mail.body, new RegExp(LABEL + ' \\(2 ไฟล์\\)'));
  assert.doesNotMatch(mail.body, /photos/);
  assert.doesNotMatch(JSON.stringify(a.sheets.get('ประวัติการให้คะแนน').rows.at(-1)), /photos/);

  const t = await staffFrom(a.exportState(), a.clock.offset + 60000);
  const rev = login(t, 'reviewer@example.com');
  const o = plain(t.call('apiReviewOpen', rev, APP.id));
  assert.equal(o.review.status, 'doing');
  assert.equal(o.files['ph-sign'].filter((f) => f.extra).length, 2);
  assert.equal(o.files['ph-wide'].some((f) => f.extra), false);
  const sv = t.call('apiReviewSave', rev, APP.id, { items: { '1': { pass: false, note: 'ทดสอบ' } } }, o.review.updatedAt);
  t.call('apiReviewSubmit', rev, APP.id, sv.review.updatedAt);
  const d = plain(t.call('apiPresentApp', login(t, 'viewer@example.com'), APP.id));
  const photo = (k) => d.photos.find((p) => p.key === k).files[0].id;
  assert.equal(photo('ph-sign'), newest, 'สไลด์ใช้ไฟล์แรกของช่อง = ภาพล่าสุดที่ส่งเพิ่ม');
  assert.equal(photo('ph-wide'), o.files['ph-wide'][0].id, 'ช่องที่ไม่ได้ส่งใหม่ใช้ภาพเดิม');
});

test('รางวัลที่ภาพอยู่ในข้อประวัติ (A 4.1): ขอภาพที่ข้อนั้น ไม่มี "ภาพประกอบ" ให้เลือก · ภาพใหม่ขึ้นสไลด์ภาพรวม (KBS-139)', async () => {
  const { s, reviewer, open } = await setup(APP_A);
  assert.deepEqual(plain(open.criteria.photos || []), []);
  throws(() => s.call('apiDocRequest', reviewer, APP_A.id, { ...REQ, items: ['photos'] }, open.review.updatedAt), /ไม่มีข้อ photos/);
  s.call('apiDocRequest', reviewer, APP_A.id, { ...REQ, items: ['4.1'] }, open.review.updatedAt);
  const { a, token } = applicant(s, APP_A);
  throws(() => up(a, token, '2.1a', 'x.pdf', 'application/pdf', PDF, APP_A), /เฉพาะ/);
  const newest = up(a, token, 'ph-sign', 'ป้ายใหม่.jpg', 'image/jpeg', JPG, APP_A).file.id;
  a.call('apiDocReturn', token, APP_A.id);
  const t = await staffFrom(a.exportState(), a.clock.offset + 60000);
  const rev = login(t, 'reviewer@example.com'), o = plain(t.call('apiReviewOpen', rev, APP_A.id));
  const sv = t.call('apiReviewSave', rev, APP_A.id, { items: { '1.1': { pass: false, note: 'ทดสอบ' } } }, o.review.updatedAt);
  t.call('apiReviewSubmit', rev, APP_A.id, sv.review.updatedAt);
  const d = plain(t.call('apiPresentApp', login(t, 'viewer@example.com'), APP_A.id));
  assert.deepEqual(d.photos.map((p) => p.key), ['ph-product', 'ph-sign', 'ph-wide'], 'สไลด์ภาพรวมมี 3 กรอบเหมือนเดิม');
  assert.equal(d.photos[1].files[0].id, newest);
});
