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

test('KBS-140 เลขที่ใบอนุญาตสถานที่ผลิต: เครื่องสำอางและวัตถุอันตรายไม่ต้องกรอก อาหารและสมุนไพรยังบังคับ', () => {
  const C = setup();
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], missingFields: [], disqualify: [], missingRequiredFiles: [] };
  const probs = (ap) => [...C.submitProblems_(C.QA_AWARDS.annual, { applicant: ap, consent: true, sampleAck: true }, sum)];
  const one = /ข้อมูลผู้สมัครยังไม่ครบ \(1 ช่อง\)/;
  for (const productType of ['cosmetic', 'hazard']) {
    assert.deepEqual(probs({ ...AP, productType, siteLicense: '' }), [], productType);
    assert.ok(probs({ ...AP, productType, productRegNo: '' }).some((p) => one.test(p)), productType + ' ช่องอื่นยังบังคับ');
  }
  assert.ok(probs({ ...AP, productType: 'food', siteLicense: '' }).some((p) => one.test(p)));
  assert.ok(probs({ ...AP, productType: 'herb', herbForm: 'external', siteLicense: '' }).some((p) => one.test(p)));
  assert.equal(C.qaApplicantHidden('siteLicense', {}), false, 'ยังไม่เลือกประเภท = ยังถาม');
  // กรอกไว้ก่อนเปลี่ยนประเภท: ไม่เก็บค่าที่หน้าเว็บไม่แสดงแล้ว
  const kept = (productType) => C.cleanData_(C.QA_AWARDS.annual, { applicant: { ...AP, productType, siteLicense: '12-1-1' } }).applicant.siteLicense;
  for (const t of ['cosmetic', 'hazard']) assert.equal(kept(t), '', t);
  for (const t of ['food', 'herb']) assert.equal(kept(t), '12-1-1', t);
});

test('KBS-136 ไฟล์ใบอนุญาตสถานที่ผลิต: เครื่องสำอางและวัตถุอันตรายไม่แนบก็ผ่านข้อคุณสมบัติ · ไฟล์อื่นของข้อยังบังคับ', () => {
  const C = setup();
  for (const [key, id, slot] of [['annual', '1.2', '1.2a'], ['product', '1.1', '1.1a'], ['export', '1.1', '1.1a']]) {
    const aw = C.QA_AWARDS[key], it = aw.sections.flatMap((s) => [...s.items]).find((x) => x.id === id);
    assert.equal(it.files[0].key, slot);
    assert.equal(it.files[0].label, 'ใบอนุญาตสถานที่ผลิต');
    const rest = Object.fromEntries([...it.files].slice(1).map((f) => [f.key, [{ id: 'x' }]]));
    const issue = (productType, files) => [...C.qaSummary(aw, { applicant: { ...AP, productType }, answers: {}, files }, Date.now(), C.QA_LEVEL_PCT).gates.issues].find((g) => g.id === id);
    for (const t of ['cosmetic', 'hazard']) {
      assert.equal(issue(t, rest), undefined, `${key} ${t}`);
      assert.match(issue(t, {}).reason, /ยังไม่ได้แนบ: ใบอนุญาต \//, `${key} ${t} ไฟล์ผลิตภัณฑ์ยังบังคับ`);
    }
    for (const t of ['food', 'herb', undefined]) assert.equal(issue(t, rest).reason, 'ยังไม่ได้แนบ: ใบอนุญาตสถานที่ผลิต', `${key} ${t}`);
    // เฉพาะช่องนี้ช่องเดียวที่ยกเว้นตามประเภท
    const byType = aw.sections.flatMap((s) => s.items.flatMap((x) => [...(x.files || [])])).filter((f) => f.hiddenFor);
    assert.deepEqual([...byType].map((f) => f.key), [slot], key);
  }
  // หน้าเว็บได้ฟังก์ชันชุดเดียวกัน
  assert.match(C.sharedJs_(), /function qaApplicantHidden/);
  assert.match(C.sharedJs_(), /function qaSlotState/);
});

test('KBS-136 ระบบเจ้าหน้าที่: ร่างเครื่องสำอางที่ไม่มีเลขไม่ค้างขั้นข้อมูลผู้สมัคร และหน้าให้คะแนนไม่ขึ้นว่าขาดไฟล์', async () => {
  const s = await makeStaffGas();
  const S = s.ctx;
  const fact = (ap) => S.intakeFact_({ id: 'QA70-A-0001', award: 'annual', status: 'ร่าง', json: JSON.stringify({ applicant: ap, answers: {} }) }, [], Date.now(), {});
  for (const productType of ['cosmetic', 'hazard']) assert.notEqual(fact({ ...AP, productType, siteLicense: '' }).stage, 0, productType);
  assert.equal(fact({ ...AP, siteLicense: '' }).stage, 0);
  const self = (productType) => S.reviewSelf_(S.QA_AWARDS.annual, { applicant: { ...AP, productType }, answers: {} }, { '1.2b': [1], '1.2c': [1] }, '')['1.2'];
  assert.equal(self('hazard').ok, true);
  assert.equal(self('food').ok, false);
  assert.match(read('staff/s_score.html'), /slotOf\(s\)\.must/);
});

test('KBS-96 หน้าฟอร์ม: ข้อความช่องสถานประกอบการ', () => {
  const js = read('src/js_form.html');
  assert.match(js, /label: 'ชื่อสถานประกอบการ \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  assert.match(js, /label: 'ที่ตั้งสถานที่ผลิต \(โปรดระบุให้ตรงตามที่ได้รับอนุญาต\)'/);
  // KBS-172: ช่องชื่อผลิตภัณฑ์ทุกรางวัลต่อท้ายป้ายด้วยข้อความเดียวกัน · อันดับ 2 และ 3 (A, B) ก็ต่อท้ายป้าย
  assert.match(js, /var AS_LICENSED = 'โปรดระบุให้ตรงตามที่ได้รับอนุญาต';/);
  assert.match(js, /\{ key: 'productName', label: null, req: true, note: AS_LICENSED, wide: true \}/);
  assert.match(js, /\{ key: f\.key, label: f\.label, req: true, note: f\.note, wide: true \}/);
  assert.match(js, /\{ key: m\.key, label: m\.label, note: AS_LICENSED, wide: true \}/);
  assert.match(js, /esc\(f\.label \|\| AW\.productLabel\) \+ \(f\.note \? ' \(' \+ esc\(f\.note\) \+ '\)' : ''\)/);
  // KBS-174: ส่วนผลิตภัณฑ์จัดคู่ "ชื่อ (กว้าง) + เลขสารบบ (แคบ)" · ที่ไม่พอเลขสารบบลงแถวถัดไปเอง
  assert.match(js, /start: 'productName', title: 'ผลิตภัณฑ์', icon: 'award', grid: 'fgrid-reg' \}/);
  assert.match(js, /<div class="fgrid' \+ \(group\.grid \? ' ' \+ group\.grid : ''\) \+ '">/);
  const css = read('src/css.html');
  assert.match(css, /\n  \.fgrid-reg \{ display: flex; flex-wrap: wrap; \}\r?\n  \.fgrid-reg > \.field \{ flex: 1 1 16rem; \}\r?\n  \.fgrid-reg > \.field\.wide \{ flex: 999 1 28\.5rem; \}/);
  assert.ok(css.indexOf('.fgrid-reg {') > css.indexOf('.opts, .fgrid, .recap { display: grid;'), 'กติกาของ .fgrid-reg ต้องอยู่หลังกติกา display: grid ของ .fgrid');
  assert.match(js, /\(f\.full \? ' full' : ''\) \+ \(f\.wide \? ' wide' : ''\)/);
  assert.equal(js.split('wide: true').length - 1, 3, 'ช่องชื่อผลิตภัณฑ์ทั้ง 3 แบบ (หลัก · อันดับ 1 ของ A/B · อันดับ 2–3) เป็นช่องกว้าง');
  assert.match(js, /key: 'siteLicense', label: 'เลขที่ใบอนุญาตสถานที่ผลิต', req: true }/);
  assert.match(js, /APPLICANT_FIELDS\.filter\(function \(f\) \{ return !qaApplicantHidden\(f\.key, ap\(\)\); \}\)/); // KBS-140
});
