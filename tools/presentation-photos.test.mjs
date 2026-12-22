// KBS-104: ภาพประกอบการนำเสนอ 3 ภาพ (ผลิตภัณฑ์ · สถานที่ผลิตเห็นป้ายชื่อ · สถานที่ผลิตมุมกว้าง) ทุกประเภทรางวัล
// จำเป็นก่อนส่ง รับเฉพาะรูปภาพ ไม่คิดคะแนน — Google จำลอง ไม่แตะข้อมูลจริง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';

const EMAIL = 'owner@example.com';
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64');
const KEYS = ['ph-product', 'ph-sign', 'ph-wide'];
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const plain = (x) => JSON.parse(JSON.stringify(x));

function fresh() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_(EMAIL, true).token;
  return { g, tok };
}
/** ใบสมัครประจำปีที่กรอกและแนบไฟล์คุณสมบัติครบ เหลือเฉพาะภาพประกอบ */
function annual(g, tok) {
  const { id } = g.call('apiCreateApp', tok, 'annual');
  const data = {
    applicant: {
      productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี',
      siteLicense: '12-1-1', establishedDate: '2010-01-01', productName: 'น้ำพริก', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111'
    },
    answers: { '1.1': { choice: 'community' }, '1.6': { choice: 'certify' }, '2.1': { pct: '96' }, '2.2': { pct: '96' }, '2.3': { pct: '96' }, '2.4': { pct: '96' }, '2.5': { pct: '96' },
      '3.2': { choice: 'ok' }, '4.6': { choice: 'balance' } },
    consent: true
  };
  g.call('apiSaveApp', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  for (const s of ['1.1a', '1.2a', '1.2b', '1.2c', '1.3a', '1.4a', '1.5a', '4.1a']) g.call('apiUpload', tok, id, s, s + '.pdf', 'application/pdf', PDF); // 4.1a แบบฟอร์มประวัติ (KBS-107)
  const submit = () => g.call('apiSubmit', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  return { id, submit };
}

test('ทุกประเภทรางวัลมีภาพประกอบ 3 ช่อง จำเป็น รับเฉพาะรูป และไม่อยู่ในหมวดคะแนน', () => {
  const { g } = fresh();
  for (const k of ['annual', 'best', 'product', 'export']) {
    const a = plain(g.ctx.QA_AWARDS[k]);
    assert.deepEqual(a.photos.map((p) => p.key), KEYS, k);
    assert.ok(a.photos.every((p) => p.required && p.image && p.label && p.hint), k + ': จำเป็น รับเฉพาะรูป มีคำแนะนำ');
    const inSections = a.sections.flatMap((s) => s.items.flatMap((it) => (it.files || []).map((f) => f.key)));
    assert.ok(KEYS.every((key) => !inSections.includes(key)), k + ': ไม่อยู่ในข้อใด (ไม่คิดคะแนน)');
  }
  assert.deepEqual(plain(g.ctx.QA_AWARDS.annual.photos).map((p) => p.label), ['ภาพผลิตภัณฑ์', 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', 'ภาพสถานที่ผลิต มุมกว้าง']);
});

test('สรุปใบสมัคร (qaSummary) บอกภาพที่ยังไม่แนบ แต่ไม่เปลี่ยนคะแนน', () => {
  const { g } = fresh();
  const aw = g.ctx.QA_AWARDS.annual;
  const none = plain(g.ctx.qaSummary(aw, { applicant: {}, answers: {}, files: {} }, Date.now(), g.ctx.QA_LEVEL_PCT));
  assert.deepEqual(none.missingProfile.slice(1), ['ภาพผลิตภัณฑ์', 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', 'ภาพสถานที่ผลิต มุมกว้าง']); // [0] = แบบฟอร์มประวัติ (KBS-107)
  const files = { '4.1a': [1], 'ph-product': [1], 'ph-sign': [1], 'ph-wide': [1] };
  const all = plain(g.ctx.qaSummary(aw, { applicant: {}, answers: {}, files }, Date.now(), g.ctx.QA_LEVEL_PCT));
  assert.deepEqual(all.missingProfile, []);
  assert.equal(all.max, none.max);
  assert.deepEqual([all.lo, all.hi], [none.lo, none.hi], 'ภาพไม่มีผลต่อคะแนน');
});

test('ส่งไม่ได้จนกว่าจะแนบภาพครบ 3 ช่อง · ช่องภาพไม่รับ PDF · รับ JPG และ PNG', () => {
  const { g, tok } = fresh();
  const { id, submit } = annual(g, tok);
  throws(submit, /ยังไม่ได้แนบในขั้นข้อมูลผู้สมัคร: ภาพผลิตภัณฑ์, ภาพสถานที่ผลิต เห็นป้ายชื่อ, ภาพสถานที่ผลิต มุมกว้าง/);
  throws(() => g.call('apiUpload', tok, id, 'ph-product', 'a.pdf', 'application/pdf', PDF), /รับเฉพาะรูปภาพ JPG หรือ PNG/);
  g.call('apiUpload', tok, id, 'ph-product', 'สินค้า.jpg', 'image/jpeg', JPG);
  g.call('apiUpload', tok, id, 'ph-sign', 'ป้าย.png', 'image/png', PNG);
  throws(submit, /ยังไม่ได้แนบในขั้นข้อมูลผู้สมัคร: ภาพสถานที่ผลิต มุมกว้าง$/);
  g.call('apiUpload', tok, id, 'ph-wide', 'มุมกว้าง.jpg', 'image/jpeg', JPG);
  const r = submit();
  assert.ok(r.scoreHi > 0);
  const app = g.call('apiGetApp', tok, id);
  assert.deepEqual(KEYS.map((k) => (app.files[k] || []).length), [1, 1, 1]);
});

test('ภาพเก็บในโฟลเดอร์ "00 ข้อมูลสถานประกอบการ" ชื่อไฟล์ขึ้นต้นด้วยเลขคำขอ', () => {
  const { g, tok } = fresh();
  const { id } = annual(g, tok);
  const up = g.call('apiUpload', tok, id, 'ph-sign', 'ป้าย.jpg', 'image/jpeg', JPG);
  const file = g.ctx.DriveApp.getFileById(up.file.id);
  assert.match(file.getName(), new RegExp('^' + id + '_ph-sign_'));
  assert.equal(file.getParents().next().getName(), '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)');
});

test('หน้าเว็บ: ช่องภาพ (ในขั้นข้อมูลผู้สมัคร — KBS-107) รับเฉพาะ .jpg/.jpeg/.png · หน้าแรกบอกว่าต้องเตรียมภาพ', () => {
  const form = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  // ชนิดไฟล์ของแต่ละช่อง (KBS-126): รันฟังก์ชันจริงของหน้าเว็บ
  const src = form.slice(form.indexOf('function extsOf'), form.indexOf('function slotOf'));
  const { acceptOf, typesText } = new Function(src + '; return { acceptOf, typesText };')();
  assert.deepEqual([acceptOf({ image: true }), typesText({ image: true })], ['.jpg,.jpeg,.png', 'JPG หรือ PNG']);
  assert.deepEqual([acceptOf({}), typesText({})], ['.pdf,.jpg,.jpeg,.png,.ai', 'PDF, JPG, PNG หรือ AI']);
  assert.deepEqual([acceptOf({ template: true }), typesText({ template: true })], ['.pdf,.jpg,.jpeg,.png,.ai,.docx,.doc', 'PDF, JPG, PNG, AI หรือ Word']);
  const landing = readFileSync(new URL('../src/js_landing.html', import.meta.url), 'utf8');
  assert.match(landing, /qaProfileSlots\(a\)\.forEach/);
});
