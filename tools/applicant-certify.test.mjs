// KBS-96 ฟอร์มสมัคร: ข้อความช่องสถานประกอบการ · ตัด "(ถ้ามี)" ช่องแนบไฟล์ · ประวัติการดำเนินคดีกดรับรองตนเองแทนแนบไฟล์
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');

const AP = { productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี', siteLicense: '12-1-1',
  establishedDate: '2010-01-01', productName: 'น้ำพริก', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111' };
// ข้อประวัติการดำเนินคดีที่กดรับรองช่องเดียว (A ข้อ 1.6 และ B ข้อ 6 เลือกจาก 2 ช่อง — KBS-125 ตรวจใน criteria.test.mjs)
const CERTIFY = [['product', '1.4'], ['export', '1.4']];

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  return g.ctx;
}
const itemOf = (C, award, id) => C.QA_AWARDS[award].sections.flatMap((s) => s.items).find((it) => it.id === id);

test('KBS-96 ประวัติการดำเนินคดี: ไม่มีช่องแนบไฟล์ ใช้ตัวเลือกรับรองตนเอง 1 ข้อ', () => {
  const C = setup();
  for (const [award, id] of CERTIFY) {
    const it = itemOf(C, award, id);
    assert.equal(it.type, 'gate', `${award} ${id}`);
    assert.equal(it.certify, true, `${award} ${id} ต้องเป็นข้อรับรองตนเอง`);
    assert.equal((it.files || []).length, 0, `${award} ${id} ต้องไม่มีช่องแนบไฟล์`);
    assert.equal(it.options.length, 1);
    assert.match(it.options[0].label, /^ข้าพเจ้าขอรับรองว่า/);
    assert.ok(!it.options[0].disqualify);
    assert.deepEqual({ ...C.qaGateResult(it, {}, {}) }, { ok: false, reason: 'ยังไม่ได้กดรับรอง' });
    assert.equal(C.qaGateResult(it, { choice: it.options[0].id }, {}).ok, true);
  }
  // ข้อ 2.1 ของ P/E เคยอ้างหนังสือรับรองในข้อ 1.4
  for (const award of ['product', 'export']) assert.doesNotMatch(itemOf(C, award, '2.1').desc, /หนังสือรับรอง/, award);
});

test('KBS-96 ส่งได้เมื่อกดรับรอง โดยไม่ต้องแนบหนังสือรับรองประวัติการดำเนินคดี', () => {
  const C = setup();
  for (const [award, id] of CERTIFY) {
    const aw = C.QA_AWARDS[award], it = itemOf(C, award, id);
    const no = C.qaSummary(aw, { applicant: AP, answers: {}, files: {} }, Date.now(), C.QA_LEVEL_PCT);
    assert.ok(no.gates.issues.some((g) => g.id === id && g.reason === 'ยังไม่ได้กดรับรอง'), `${award} ${id}`);
    const yes = C.qaSummary(aw, { applicant: AP, answers: { [id]: { choice: it.options[0].id } }, files: {} }, Date.now(), C.QA_LEVEL_PCT);
    assert.ok(!yes.gates.issues.some((g) => g.id === id), `${award} ${id}`);
    // เซิร์ฟเวอร์เก็บคำตอบรับรองไว้ (cleanAnswer_ รับเฉพาะตัวเลือกที่มีจริง)
    assert.deepEqual({ ...C.cleanAnswer_(it, { choice: it.options[0].id }) }, { choice: it.options[0].id });
    assert.deepEqual({ ...C.cleanAnswer_(it, { choice: 'yes' }) }, {});
  }
});

test('KBS-96 เลขที่ใบอนุญาตสถานที่ผลิต: เครื่องสำอางไม่ต้องระบุ ประเภทอื่นยังบังคับ', () => {
  const C = setup();
  assert.equal(C.qaApplicantOptional('siteLicense', { productType: 'cosmetic' }), true);
  for (const t of ['food', 'herb', 'hazard', undefined]) assert.equal(C.qaApplicantOptional('siteLicense', { productType: t }), false, String(t));
  assert.equal(C.qaApplicantOptional('name', { productType: 'cosmetic' }), false);
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], disqualify: [], missingRequiredFiles: [] };
  const probs = (ap) => [...C.submitProblems_(C.QA_AWARDS.annual, { applicant: ap, consent: true }, sum)];
  assert.deepEqual(probs({ ...AP, productType: 'cosmetic', siteLicense: '' }), []);
  assert.ok(probs({ ...AP, siteLicense: '' }).some((p) => /ข้อมูลผู้สมัครยังไม่ครบ \(1 ช่อง\)/.test(p)));
  // หน้าเว็บได้ฟังก์ชันเดียวกัน
  assert.match(C.sharedJs_(), /function qaApplicantOptional/);
});

test('KBS-96 Dashboard เจ้าหน้าที่: ร่างเครื่องสำอางที่ไม่มีเลขใบอนุญาตสถานที่ผลิต ไม่ค้างขั้นข้อมูลผู้สมัคร', async () => {
  const s = await makeStaffGas();
  const S = s.ctx;
  const fact = (ap) => S.intakeFact_({ id: 'QA70-A-0001', award: 'annual', status: 'ร่าง', json: JSON.stringify({ applicant: ap, answers: {} }) }, [], Date.now(), {});
  assert.notEqual(fact({ ...AP, productType: 'cosmetic', siteLicense: '' }).stage, 0);
  assert.equal(fact({ ...AP, siteLicense: '' }).stage, 0);
});

test('KBS-96 หน้าฟอร์ม: ข้อความช่องสถานประกอบการ · ไม่มี "(ถ้ามี)" ที่ช่องแนบไฟล์ · ข้อรับรองเป็นช่องติ๊ก', () => {
  const js = read('src/js_form.html');
  assert.match(js, /label: 'ชื่อสถานประกอบการ \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  assert.match(js, /label: 'ที่ตั้งสถานที่ผลิต \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  assert.match(js, /label: 'เลขที่ใบอนุญาตสถานที่ผลิต \(กรณีเครื่องสำอางไม่ต้องระบุ\)'/);
  assert.doesNotMatch(js, /\(ถ้ามี\)/);
  assert.match(js, /data-certify=/);
});
