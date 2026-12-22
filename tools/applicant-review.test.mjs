// KBS-94 ข้อที่ Codex พบตอนรีวิวทั้งระบบ (ฝั่งผู้สมัคร + ไฟล์ร่วม): ไฟล์ตกในโฟลเดอร์ที่ถูกทิ้ง · ครบ 100 ไฟล์แล้วส่งเอกสารเพิ่มไม่ได้
// · หน้าจอเก่าปิดรอบขอเอกสารใหม่ · สัดส่วนพอดีเกณฑ์ปัดลง · คะแนนเปลี่ยนตามเวลาของวัน · อีเมลเตือนพื้นที่ล้มแล้วแจ้งว่าแนบไม่สำเร็จ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const PLACE = { name: 'วิสาหกิจเดิม', province: 'นนทบุรี' };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup(opts) {
  const g = makeGas(opts);
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx, tok = C.createSession_('review@example.com', true).token;
  const { id } = C.apiCreateApp(tok, 'annual', C.TERMS_VERSION);
  const save = (applicant) => C.apiSaveApp(tok, id, { applicant, answers: {} }, C.apiGetApp(tok, id).updatedAt);
  save(PLACE);
  return { g, C, tok, id, save };
}
const alive = (g, item) => { for (let x = item; x; x = g.drive.folders.get(x.parent)) if (x.trashed) return false; return true; };

for (const when of ['ก่อนสร้างไฟล์', 'หลังสร้างไฟล์']) {
  test(`เปลี่ยนชื่อสถานประกอบการระหว่างแนบไฟล์ (${when}): ไฟล์ต้องอยู่ในโฟลเดอร์ใหม่ ไม่อยู่ในถังขยะ`, () => {
    let hook = null;
    const run = () => { const h = hook; hook = null; if (h) h(); };
    const { g, C, tok, id, save } = setup({ onFile: () => { if (when === 'ก่อนสร้างไฟล์') run(); } });
    const award = C.QA_AWARDS.annual;
    const slot = award.sections.flatMap((s) => s.items).flatMap((i) => i.files || []).find((f) => C.isProfileSlot_(award, f.key)).key;
    const withLock = C.withLock_;
    let n = 0;
    if (when === 'หลังสร้างไฟล์') C.withLock_ = (fn) => { if (++n === 2) run(); return withLock(fn); };
    hook = () => { C.withLock_ = withLock; save({ name: 'วิสาหกิจใหม่', province: 'ปทุมธานี' }); };
    const up = C.apiUpload(tok, id, slot, 'a.pdf', 'application/pdf', PDF);
    C.withLock_ = withLock;
    const file = g.drive.files.get(up.file.id);
    assert.ok(alive(g, file), 'ไฟล์อยู่ในโฟลเดอร์ที่ถูกทิ้ง: ' + g.drive.path(file).join('/'));
    assert.ok(g.drive.path(file).includes('วิสาหกิจใหม่'), g.drive.path(file).join('/'));
  });
}

test('แนบสำเร็จแล้วแต่ระบบเตือนพื้นที่ล้ม: ต้องตอบว่าแนบสำเร็จ (ไม่อย่างนั้นผู้สมัครแนบซ้ำ)', () => {
  const { C, tok, id } = setup();
  C.warnStorageIfNeeded_ = () => { throw new Error('Exception: Service error: PropertiesService'); };
  assert.ok(C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF).file.id);
  assert.equal(C.filesOf_(id).length, 1);
});

test('สัดส่วนพอดีเกณฑ์ (เศษสตางค์): ไม่ปัดลงเพราะทศนิยมของคอมพิวเตอร์', () => {
  const C = makeGas().ctx;
  const it = C.QA_AWARDS.export.sections.flatMap((s) => s.items).find((i) => i.id === '3.17');
  const pick = (passed, total) => C.qaCalcValue(it, { passed, total }, {}, Date.UTC(2027, 0, 15)).choice;
  assert.equal(pick('10000.01', '200000.20'), 'p5');
  assert.equal(pick('10000.00', '200000.20'), 'p4', 'ขาด 1 สตางค์ = ยังไม่ถึงร้อยละ 5');
  for (const p of [1, 2, 3, 4, 5]) for (let t = 1.01; t < 3000; t += 7.77) {
    const total = Math.round(t * 100); // ยอดรวม = total บาท → ร้อยละ p = total*p สตางค์ พอดี
    assert.equal(pick((total * p / 100).toFixed(2), String(total)), 'p' + p, total + ' × ' + p + '%');
  }
});

test('จำนวนปีเท่ากันทั้งวัน (ไม่เปลี่ยนตามเวลาของวันครบรอบ)', () => {
  const C = makeGas().ctx;
  const at = (h, m = 0) => Date.UTC(2027, 0, 15, h - 7, m);
  for (const h of [0, 6, 12, 23]) assert.equal(C.qaYearsBetween('2024-01-15', at(h, 59)), 3, h + ':59 น.');
  assert.ok(C.qaYearsBetween('2024-01-15', at(24)) > 3, 'วันถัดไป = มากกว่า 3 ปี');
});

/* ---------- ขอเอกสารเพิ่ม ---------- */
const SEED = seedState({ n: 60, seed: 2570, endDay: '2026-12-18' });
for (const sh of SEED.state.sheets) {
  const c = sh.rows[0].indexOf('อัปโหลดเมื่อ');
  if (c >= 0) sh.rows.slice(1).forEach((r) => { r[c] = '2026-12-01T10:00:00.000'; });
}
const APP = SEED.manifest.find((m) => m.status === 'submitted' && m.award === 'A');
const OFFSET = Date.parse('2026-12-18T12:00:00+07:00') - Date.now();

async function requested() {
  const s = await makeStaffGas({ fakeClock: true });
  s.importState(JSON.parse(JSON.stringify(SEED.state)));
  s.clock.offset = OFFSET;
  const login = (email) => {
    s.call('apiRequestCode', email);
    const m = s.mails.filter((x) => x.to === email).pop();
    s.clock.advance(61 * 1000);
    return s.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
  };
  const admin = login('admin@example.com'), reviewer = login('reviewer@example.com');
  s.call('apiAssign', admin, [{ id: APP.id, from: '' }], 'reviewer@example.com', '');
  s.call('apiDocRequest', reviewer, APP.id, { items: ['2.1'], message: 'ขอเพิ่ม', due: '2026-12-25' }, s.call('apiReviewOpen', reviewer, APP.id).review.updatedAt);
  const a = makeGas({ fakeClock: true });
  a.importState(s.exportState());
  a.clock.offset = s.clock.offset + 60 * 1000;
  const hit = a.ctx.findApp_(APP.id);
  const token = a.ctx.createSession_(String(hit.obj.email), true).token;
  const slot = a.ctx.QA_AWARDS[hit.obj.award].sections.flatMap((x) => x.items).find((i) => i.id === '2.1').files[0].key;
  return { a, token, slot, upload: (n = 'x.pdf') => a.call('apiUpload', token, APP.id, slot, n, 'application/pdf', PDF) };
}

test('ใบสมัครที่แนบครบ 100 ไฟล์: ยังส่งเอกสารที่เจ้าหน้าที่ขอเพิ่มได้ (มีเพดานของรอบนั้นเอง ลบแล้วแนบใหม่ได้)', async () => {
  const { a, token, upload } = await requested();
  const hit = a.ctx.findApp_(APP.id);
  hit.obj.fileCount = 100;
  a.ctx.writeApp_(hit.row, hit.obj);
  let last;
  for (let i = 0; i < a.ctx.MAX_FILES_PER_REQUEST; i++) last = upload('f' + i + '.pdf');
  throws(() => upload('over.pdf'), /รอบนี้แนบไฟล์เพิ่มครบ 30 ไฟล์/);
  a.call('apiDeleteFile', token, APP.id, last.file.id);
  upload('again.pdf');
  assert.equal(a.call('apiDocReturn', token, APP.id).stage, 'review');
});

test('หน้าจอเก่ากดส่งเอกสารเพิ่มไม่ได้ เมื่อเจ้าหน้าที่เปิดรอบใหม่แล้ว', async () => {
  const { a, token, upload } = await requested();
  const at = a.call('apiGetApp', token, APP.id).review.request.at;
  upload();
  throws(() => a.call('apiDocReturn', token, APP.id, '2026-12-01T00:00:00.000'), /ขอเอกสารรอบใหม่/);
  assert.equal(a.call('apiGetApp', token, APP.id).review.stage, 'docs', 'รอบใหม่ยังเปิดอยู่');
  assert.equal(a.call('apiDocReturn', token, APP.id, at).stage, 'review');
});
