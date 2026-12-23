// KBS-55 แก้ผลรีวิว Codex (ฝั่งเซิร์ฟเวอร์ + เกณฑ์): รหัสอ้างอิงข้อผิดพลาด · เตือนพื้นที่ลองใหม่ได้ · ย้ายโฟลเดอร์ล้มกลางทางแล้วย้ายต่อได้
// · ตัวเลขที่มีแต่ตัวคั่น · จำนวนนับต้องเป็นจำนวนเต็ม · ตัวตั้งต้องไม่เกินตัวหาร
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup(award = 'annual') {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  const tok = C.createSession_('a@example.com', true).token;
  const { id } = C.apiCreateApp(tok, award, C.TERMS_VERSION);
  C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, C.apiGetApp(tok, id).updatedAt);
  const logs = [];
  C.console.error = (s) => logs.push(String(s));
  return { g, C, tok, id, logs, ver: () => C.apiGetApp(tok, id).updatedAt };
}

test('KBS-55 ข้อผิดพลาดที่ไม่คาดคิด → ข้อความไทย + รหัสอ้างอิง · log มีรหัส/ขั้นตอน/เลขคำขอ ไม่มีอีเมล', () => {
  const { C, tok, id, logs, ver } = setup();
  // ข้อความภาษาไทยที่เขียนไว้ให้ผู้สมัคร ส่งต่อตามเดิม ไม่ได้รหัส
  throws(() => C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, 'old'), /^[^(]*หน้าจออื่น[^(]*$/);
  assert.equal(logs.length, 0);
  const real = C.writeApp_;
  C.writeApp_ = () => { throw new Error('Service Spreadsheets failed while accessing document for a@example.com'); };
  let ref;
  try {
    assert.throws(() => C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, ver()), (e) => {
      const m = /^ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง \(รหัสอ้างอิง ([0-9A-F]{6})\)$/.exec(e.message);
      assert.ok(m, e.message);
      ref = m[1];
      return true;
    });
    C.writeApp_ = () => { throw new Error('Service invoked too many times for one day'); };
    throws(() => C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, ver()), /^ระบบกำลังทำงานหนัก.*รหัสอ้างอิง [0-9A-F]{6}/);
  } finally { C.writeApp_ = real; }
  assert.equal(logs.length, 2);
  const log = JSON.parse(logs[0]);
  assert.equal(log.ref, ref);
  assert.equal(log.op, 'save');
  assert.equal(log.app, id);
  assert.doesNotMatch(logs.join('\n'), /a@example\.com/, 'log ต้องไม่มีอีเมล');
  assert.equal(JSON.parse(logs[1]).busy, true);
});

test('KBS-55 ทุกฟังก์ชันที่หน้าเว็บเรียกได้ผ่าน guard_ (ตัวจริงชื่อลงท้าย _)', () => {
  const { C } = setup();
  const pub = ['apiRequestCode', 'apiVerifyCode', 'apiLogout', 'apiLogoutAll', 'apiLogin', 'apiCreateApp', 'apiGetApp', 'apiSaveApp', 'apiSubmit', 'apiUpload', 'apiDeleteFile', 'apiDocReturn', 'apiGetFile', 'apiPdfLib', 'apiDeleteApp'];
  for (const f of pub) {
    assert.equal(typeof C[f + '_'], 'function', f + '_');
    assert.match(String(C[f]), /guard_\(/, f);
  }
  const all = Object.keys(C).filter((k) => /^api/.test(k) && typeof C[k] === 'function' && !k.endsWith('_'));
  assert.deepEqual(all.sort(), [...pub].sort(), 'ฟังก์ชัน api ใหม่ต้องห่อด้วย guard_ ใน Guard.gs');
});

test('KBS-55 เตือนพื้นที่ใกล้เต็ม: ยังไม่มี adminEmails / ส่งไม่ผ่าน → ไม่ปิดการเตือนถาวร (ลองใหม่ทุก 1 ชม.)', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  const warns = () => g.mails.filter((m) => /พื้นที่ไฟล์แนบใกล้เต็ม/.test(m.subject)).length;
  const cap = 1000;
  C.warnStorageIfNeeded_(950, cap); // ยังไม่ใส่ adminEmails
  assert.equal(g.props.get('STORAGE_WARNED'), undefined);
  g.setSetting('adminEmails', 'admin@example.com'); C.settingsCache_ = null;
  const realSend = C.MailApp.sendEmail;
  C.MailApp.sendEmail = () => { throw new Error('quota'); };
  C.warnStorageIfNeeded_(950, cap);
  C.MailApp.sendEmail = realSend;
  assert.equal(g.props.get('STORAGE_WARNED'), undefined, 'ส่งไม่ผ่านต้องไม่จดว่าเตือนแล้ว');
  C.warnStorageIfNeeded_(950, cap);
  assert.equal(warns(), 0, 'ภายใน 1 ชม. ไม่ลองซ้ำ');
  g.clock.advance(3600 * 1000 + 1);
  C.warnStorageIfNeeded_(950, cap);
  assert.equal(warns(), 1);
  assert.ok(g.props.get('STORAGE_WARNED'));
  g.clock.advance(3 * 3600 * 1000);
  C.warnStorageIfNeeded_(990, cap);
  assert.equal(warns(), 1, 'ส่งสำเร็จแล้วไม่เตือนซ้ำ');
});

test('KBS-55 เปลี่ยนจังหวัดแล้วย้ายภาพถ่ายล้มกลางทาง → โฟลเดอร์คำขอยังอยู่ที่เดิม และแนบไฟล์ครั้งถัดไปย้ายครบ', () => {
  const { g, C, tok, id, ver } = setup();
  const photo = C.apiUpload(tok, id, '4.1a', 'site.pdf', 'application/pdf', PDF).file.id;
  const other = C.apiUpload(tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF).file.id;
  const where = (fid) => g.drive.path(fid).slice(1, 3).join('/');
  assert.equal(where(photo), 'เขตสุขภาพที่ 04/นนทบุรี');
  const f = g.drive.files.get(photo), realMove = f.moveTo;
  f.moveTo = () => { throw new Error('Drive move failed'); };
  C.apiSaveApp(tok, id, { applicant: { ...PLACE, province: 'ภูเก็ต' }, answers: {} }, ver()); // ย้ายล้ม แต่บันทึกผ่าน
  f.moveTo = realMove;
  assert.equal(where(other), 'เขตสุขภาพที่ 04/นนทบุรี', 'โฟลเดอร์คำขอต้องยังไม่ย้าย ครั้งถัดไปจึงตรวจเจอ');
  C.apiUpload(tok, id, '1.1a', 'b.pdf', 'application/pdf', PDF);
  assert.equal(where(photo), 'เขตสุขภาพที่ 11/ภูเก็ต', 'ภาพถ่ายต้องตามไปด้วย');
  assert.equal(where(other), 'เขตสุขภาพที่ 11/ภูเก็ต');
});

test('KBS-55 ช่องตัวเลข: มีแต่ตัวคั่น = ยังไม่ตอบ (หน้าจอ = เซิร์ฟเวอร์) · จำนวนนับต้องเป็นจำนวนเต็ม · ตัวตั้งไม่เกินตัวหาร', () => {
  const { C } = setup();
  const item = (k, id) => C.QA_AWARDS[k].sections.flatMap((s) => s.items).find((i) => i.id === id);
  const res = (k, id, a) => C.qaItemResult(item(k, id), a, { applicant: {}, refMs: Date.now() }, C.QA_LEVEL_PCT);
  assert.equal(C.qaNum(','), null);
  assert.equal(C.qaNum(' , '), null);
  assert.equal(C.qaNum('1,200'), 1200);
  assert.equal(C.qaBadNum(','), false);
  assert.equal(res('product', '3.14', { price: ',', qty: '100' }).lo, 0);
  assert.equal(res('product', '3.14', { price: ',', qty: '100' }).answered, false);
  assert.equal(res('export', '3.16', { value: ',' }).answered, false);
  // จำนวนนับ
  assert.equal(res('export', '3.15', { value: '2.5' }).invalid, true);
  assert.match(res('export', '3.15', { value: '2.5' }).invalidReason, /จำนวนเต็ม/);
  assert.equal(res('export', '3.15', { value: '2' }).lo, 4);
  assert.equal(res('annual', '3.3', { total: '4.5', passed: '4' }).invalid, true);
  // 3.3 ผลวิเคราะห์ผ่านอาจมีหลายฉบับต่อผลิตภัณฑ์ → เกินจำนวนผลิตภัณฑ์ได้ นับเป็นครบ (ตั้งใจไว้ตั้งแต่แรก — ไม่ใช่บั๊ก)
  assert.equal(res('annual', '3.3', { total: '4', passed: '5' }).lo, 3);
  // 3.17 ยอดส่งออก (A) เป็นส่วนหนึ่งของยอดขายทั้งหมด (B) → A > B เป็นไปไม่ได้ (เดิมได้เต็ม 6)
  const r = res('export', '3.17', { passed: '10', total: '5' });
  assert.equal(r.invalid, true);
  assert.equal(r.lo, 0);
  assert.match(r.invalidReason, /^A = ยอดจำหน่ายผลิตภัณฑ์นี้ไปต่างประเทศ ต้องไม่มากกว่า B = /);
  assert.equal(res('export', '3.17', { passed: '1', total: '20' }).lo, 6);
  // ยอดขายไม่ใช่จำนวนนับ ทศนิยมได้
  assert.equal(res('export', '3.16', { value: '250000.50' }).invalid, undefined);
});

test('KBS-55 ส่งใบสมัครที่ยอดส่งออกเกินยอดขายทั้งหมดไม่ได้ (เซิร์ฟเวอร์ตรวจเหมือนหน้าจอ)', () => {
  const { C } = setup();
  const ap = { productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี', siteLicense: '12-1-1', establishedDate: '2010-01-01', productName: 'น้ำพริก', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111' };
  const sum = C.qaSummary(C.QA_AWARDS.export, { applicant: ap, answers: { '3.17': { passed: '10', total: '5' } } }, Date.now(), C.QA_LEVEL_PCT);
  assert.deepEqual([...sum.invalidAnswers], ['3.17']);
  const probs = [...C.submitProblems_(C.QA_AWARDS.export, { applicant: ap, consent: true }, sum)];
  assert.ok(probs.some((p) => /ตัวเลขไม่ถูกต้อง.*ข้อ 3\.17/.test(p)), probs.join(' | '));
});
