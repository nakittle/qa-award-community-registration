// KBS-104: ภาพประกอบการนำเสนอ (ผลิตภัณฑ์ · สถานที่ผลิตเห็นป้ายชื่อ · สถานที่ผลิตมุมกว้าง) ทุกประเภทรางวัล จำเป็นก่อนส่ง รับเฉพาะรูปภาพ
// KBS-139: อยู่ในข้อประวัติของเกณฑ์ (A 4.1 · P 3.5 · E 3.10) ส่วน B ไม่มีข้อนี้จึงอยู่ขั้นข้อมูลผู้สมัคร — Google จำลอง ไม่แตะข้อมูลจริง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachRequired, makeGas } from './gas-fake.mjs';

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
    consent: true, sampleAck: true
  };
  g.call('apiSaveApp', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  attachRequired(g.ctx, 'annual', data, (...f) => g.call('apiUpload', tok, id, ...f), { skip: ['ph-product1', ...KEYS] });
  const submit = () => g.call('apiSubmit', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  return { id, submit };
}

test('ทุกประเภทรางวัลมีช่องภาพประกอบ 3 ช่องครั้งเดียว จำเป็น รับเฉพาะรูป มีคำแนะนำ', () => {
  const { g } = fresh();
  for (const [k, item] of [['annual', '4.1'], ['best', ''], ['product', '3.5'], ['export', '3.10']]) {
    const a = plain(g.ctx.QA_AWARDS[k]);
    const all = [...a.sections.flatMap((s) => s.items.flatMap((it) => (it.files || []).map((f) => ({ ...f, item: it.id })))), ...(a.photos || []).map((f) => ({ ...f, item: '' }))].filter((f) => KEYS.includes(f.key));
    assert.deepEqual(all.map((p) => p.key), KEYS, k);
    assert.ok(all.every((p) => p.required && p.image && p.label && p.hint && p.item === item), k + ': อยู่ข้อ ' + (item || 'ขั้นข้อมูลผู้สมัคร'));
  }
});

test('สรุปใบสมัคร (qaSummary) บอกภาพที่ยังไม่แนบ แต่ไม่เปลี่ยนคะแนน', () => {
  const { g } = fresh();
  for (const [k, list] of [['annual', 'missingRequiredFiles'], ['best', 'missingProfile']]) {
    const aw = g.ctx.QA_AWARDS[k];
    const sum = (files) => plain(g.ctx.qaSummary(aw, { applicant: {}, answers: {}, files }, Date.now(), g.ctx.QA_LEVEL_PCT));
    const none = sum({}), all = sum(Object.fromEntries(['ph-product1', ...KEYS].map((x) => [x, [1]])));
    const photos = (s) => s[list].filter((m) => /ภาพผลิตภัณฑ์|ภาพสถานที่ผลิต (เห็น|มุม)/.test(m)).map((m) => m.replace(/^4\.1 /, ''));
    assert.deepEqual(photos(none), ['ภาพผลิตภัณฑ์ทั้งหมดที่ได้รับอนุญาตและมีการผลิต', 'ภาพผลิตภัณฑ์ อันดับ 1', 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', 'ภาพสถานที่ผลิต มุมกว้าง'], k);
    assert.deepEqual(photos(all), [], k);
    assert.deepEqual([all.lo, all.hi, all.max], [none.lo, none.hi, none.max], k + ': ภาพไม่มีผลต่อคะแนน');
  }
});

test('ส่งไม่ได้จนกว่าจะแนบภาพครบ · ช่องภาพไม่รับ PDF · รับ JPG และ PNG', () => {
  const { g, tok } = fresh();
  const { id, submit } = annual(g, tok);
  throws(submit, /ยังไม่ได้แนบไฟล์ที่จำเป็น: 4\.1 ภาพผลิตภัณฑ์ทั้งหมดที่ได้รับอนุญาตและมีการผลิต, 4\.1 ภาพผลิตภัณฑ์ อันดับ 1 · น้ำพริก, 4\.1 ภาพสถานที่ผลิต เห็นป้ายชื่อ, 4\.1 ภาพสถานที่ผลิต มุมกว้าง$/);
  throws(() => g.call('apiUpload', tok, id, 'ph-product', 'a.pdf', 'application/pdf', PDF), /รับเฉพาะรูปภาพ JPG หรือ PNG/);
  g.call('apiUpload', tok, id, 'ph-product', 'สินค้า.jpg', 'image/jpeg', JPG);
  g.call('apiUpload', tok, id, 'ph-product1', 'น้ำพริก.jpg', 'image/jpeg', JPG);
  g.call('apiUpload', tok, id, 'ph-sign', 'ป้าย.png', 'image/png', PNG);
  throws(submit, /ยังไม่ได้แนบไฟล์ที่จำเป็น: 4\.1 ภาพสถานที่ผลิต มุมกว้าง$/);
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

test('หน้าเว็บ: ช่องภาพรับเฉพาะ .jpg/.jpeg/.png · หน้าแรกบอกว่าต้องเตรียมภาพ', () => {
  const form = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  // ชนิดไฟล์ของแต่ละช่อง (KBS-126): รันฟังก์ชันจริงของหน้าเว็บ
  const src = form.slice(form.indexOf('function extsOf'), form.indexOf('function slotOf'));
  const { acceptOf, typesText } = new Function(src + '; return { acceptOf, typesText };')();
  assert.deepEqual([acceptOf({ image: true }), typesText({ image: true })], ['.jpg,.jpeg,.png', 'JPG หรือ PNG']);
  assert.deepEqual([acceptOf({ image: true, ai: true }), typesText({ image: true, ai: true })], ['.jpg,.jpeg,.png,.ai', 'JPG, PNG หรือ AI'], 'โลโก้ (KBS-200)');
  assert.deepEqual([acceptOf({}), typesText({})], ['.pdf,.jpg,.jpeg,.png,.ai', 'PDF, JPG, PNG หรือ AI']);
  assert.deepEqual([acceptOf({ template: true }), typesText({ template: true })], ['.pdf,.jpg,.jpeg,.png,.ai,.docx,.doc', 'PDF, JPG, PNG, AI หรือ Word']);
  const landing = readFileSync(new URL('../src/js_landing.html', import.meta.url), 'utf8');
  assert.match(landing, /qaProfileSlots\(a\)\.forEach/);
});
