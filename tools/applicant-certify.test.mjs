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
// ประวัติการถูกลงโทษของรางวัลผลิตภัณฑ์: เลือก 1 จาก 2 ช่อง (KBS-130 · A ข้อ 1.6 และ B ข้อ 6 ตรวจใน criteria.test.mjs)
const PUNISH = [['product', '1.4'], ['export', '1.4']];

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  return g.ctx;
}
const itemOf = (C, award, id) => C.QA_AWARDS[award].sections.flatMap((s) => s.items).find((it) => it.id === id);

test('KBS-130 P, E ข้อ 1.4 เลือก 1 จาก 2 ช่อง ไม่ต้องแนบไฟล์ · ใช้คำว่า "ถูกลงโทษ" ตามเกณฑ์ · เคยถูกลงโทษ = ตัดสิทธิ์', () => {
  const C = setup();
  for (const [award, id] of PUNISH) {
    const it = itemOf(C, award, id), at = `${award} ${id}`;
    assert.equal(it.type, 'gate', at);
    assert.equal((it.files || []).length, 0, at + ' ต้องไม่มีช่องแนบไฟล์');
    assert.equal(it.certify, undefined, at + ' ไม่ใช่ช่องติ๊กเดียวแล้ว');
    assert.deepEqual([...it.options].map((o) => [o.id, !!o.disqualify]), [['certify', false], ['case', true]], at);
    // เรื่องถูกกล่าวหาอยู่ในข้อ 2.1 (0 คะแนน ไม่ตัดสิทธิ์) จึงห้ามปนในข้อนี้
    for (const o of it.options) { assert.match(o.label, /ถูกลงโทษ \(คดีสิ้นสุด\)/, at); assert.doesNotMatch(o.label, /กล่าวหา/, at); }
    assert.match(it.options[1].label, /ตัดสิทธิ์การรับการคัดเลือก/, at);
    assert.equal(it.desc, itemOf(C, 'annual', '1.6').desc, at + ' คำอธิบายเหมือน A ข้อ 1.6');
    assert.ok(!itemOf(C, award, '2.1').options.some((o) => o.disqualify), award + ' 2.1 ไม่ตัดสิทธิ์');
    assert.doesNotMatch(itemOf(C, award, '2.1').desc, /หนังสือรับรอง/, award);
  }
});

test('KBS-130 ผลของข้อ 1.4: ยังไม่ตอบ = ยังไม่ครบ · ไม่เคย (รวมใบที่ติ๊กรับรองไว้เดิม) = ผ่าน · เคย = ตัดสิทธิ์ ส่งไม่ได้', () => {
  const C = setup();
  for (const [award, id] of PUNISH) {
    const aw = C.QA_AWARDS[award], it = itemOf(C, award, id), at = `${award} ${id}`;
    const sum = (ans) => C.qaSummary(aw, { applicant: AP, answers: ans ? { [id]: { choice: ans } } : {}, files: {} }, Date.now(), C.QA_LEVEL_PCT);
    const issue = (s) => s.gates.issues.find((g) => g.id === id);
    assert.equal(issue(sum()).reason, 'ยังไม่ได้เลือกตัวเลือก', at);
    assert.equal(issue(sum('certify')), undefined, at);
    assert.ok(![...sum('certify').disqualify].includes(id), at);
    assert.ok([...sum('case').disqualify].includes(id), at);
    const probs = [...C.submitProblems_(aw, { applicant: AP, consent: true, sampleAck: true }, sum('case'))];
    assert.ok(probs.some((p) => /เข้าข่ายตัดสิทธิ์: ข้อ .*1\.4/.test(p)), at + ' ' + probs.join(' | '));
    // เซิร์ฟเวอร์เก็บเฉพาะตัวเลือกที่มีจริง
    for (const v of ['certify', 'case']) assert.deepEqual({ ...C.cleanAnswer_(it, { choice: v }) }, { choice: v }, at);
    assert.deepEqual({ ...C.cleanAnswer_(it, { choice: 'yes' }) }, {}, at);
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

test('KBS-96 หน้าฟอร์ม: ข้อความช่องสถานประกอบการ · ไม่มี "(ถ้ามี)" ที่ช่องแนบไฟล์', () => {
  const js = read('src/js_form.html');
  assert.match(js, /label: 'ชื่อสถานประกอบการ \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  assert.match(js, /label: 'ที่ตั้งสถานที่ผลิต \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  assert.match(js, /label: 'เลขที่ใบอนุญาตสถานที่ผลิต \(กรณีเครื่องสำอางไม่ต้องระบุ\)'/);
  assert.doesNotMatch(js, /\(ถ้ามี\)/);
});
