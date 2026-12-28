// KBS-144: ใบสมัคร A ปรับตามข้อเสนอทีมงาน 23 ธ.ค. 2569 — ข้อที่ใช้กับประเภทอื่นได้ปรับตามด้วย · Google จำลอง ข้อมูลปลอม
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const SUM = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], missingFields: [], disqualify: [], missingRequiredFiles: [] };
const AP = { productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี', siteLicense: '12-1-1',
  establishedDate: '2010-01-01', productName: 'น้ำพริกเผา', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '081-111-1111' };

const G = makeGas();
G.asOwner(() => G.ctx.setup());
const C = G.ctx;
const item = (key, id) => C.QA_AWARDS[key].sections.flatMap((s) => [...s.items]).find((x) => x.id === id);
const slot = (key, id, k) => item(key, id).files.find((f) => f.key === k);

test('เบอร์โทรศัพท์กรอกได้เฉพาะตัวเลขและ - ทั้งหน้าเว็บและเซิร์ฟเวอร์', () => {
  for (const ok of ['0811111111', '081-111-1111', '02-590-7000', '']) assert.equal(C.qaPhoneOk(ok), true, ok);
  for (const bad of ['081 111 1111', '081-111-1111 ต่อ 12', '+66811111111', '---', 'abc']) assert.equal(C.qaPhoneOk(bad), false, bad);
  const probs = (phone) => plain(C.submitProblems_(C.QA_AWARDS.product, { applicant: { ...AP, phone }, consent: true, sampleAck: true }, SUM));
  assert.deepEqual(probs('081-111-1111'), []);
  assert.deepEqual(probs('081 111 1111'), ['เบอร์โทรศัพท์กรอกได้เฉพาะตัวเลขและเครื่องหมาย - กรุณาแก้ไขในขั้นที่ 1']);
  assert.match(C.sharedJs_(), /function qaPhoneOk/);
  const js = read('src/js_form.html');
  assert.match(js, /data-ap'\) === 'phone' && \/\[\^0-9-\]\/\.test\(t\.value\)\) t\.value = t\.value\.replace/, 'พิมพ์ตัวอักษรอื่นไม่ติด');
  assert.match(js, /type="tel" inputmode="tel"/);
});

test('ข้อความใบสมัคร: วันที่จัดตั้ง · 1.5 · 4.2 · 1.6 แจ้ง สสจ. · หน้าตรวจทาน "คะแนนเต็ม"', () => {
  const js = read('src/js_form.html');
  assert.match(js, /label: 'วันที่จัดตั้ง \/ ได้รับอนุญาต', req: true/);
  assert.doesNotMatch(js, /ได้รับอนุญาตครั้งแรก/);
  assert.match(item('annual', '1.5').desc, /^พิจารณาจากเอกสารหลักฐานการผลิตเพื่อวางจำหน่ายในท้องตลาดภายในประเทศไทย เช่น ใบอนุญาตสถานที่ผลิตอาหาร/);
  assert.match(item('annual', '4.2').desc, /^พิจารณาหลักฐานการจัดตั้งสถานประกอบการในประเทศไทย .* และยังคงมีสถานะคงอยู่$/);
  assert.match(C.qaPhoNotice('น่าน'), /^ขอความกรุณา/);
  assert.doesNotMatch(C.qaPhoNotice('น่าน'), /เพราะ สสจ\. ต้อง/);
  assert.match(js, /<th scope="col" class="n">คะแนนเต็ม<\/th>/);
});

test('2.1–2.5 แสดงรายละเอียดภาพรวมก่อน แล้ว "กรณี<ประเภท> : พิจารณาตาม…" · เครื่องสำอางระบุชื่อแบบตรวจเต็ม', () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const it = item('annual', '2.' + n);
    assert.ok(it.desc && it.desc === it.guide, '2.' + n + ' รายละเอียดภาพรวมแสดงในข้อ');
    assert.match(it.refs.cosmetic, /จากแบบตรวจสอบสถานที่ผลิตเครื่องสำอาง \(F-CH4-13\) \(1-15\/09\/68\)$/, '2.' + n);
  }
  assert.match(item('annual', '2.1').desc, /^พิจารณาสุขลักษณะของที่ตั้งและอาคารผลิต/);
  assert.equal(item('annual', '2.1').refs.cosmetic, 'ข้อ 13(3) และข้อ 13(9) จากแบบตรวจสอบสถานที่ผลิตเครื่องสำอาง (F-CH4-13) (1-15/09/68)');
  const js = read('src/js_form.html');
  assert.match(js, /'<div class="ref"><b>กรณี' \+ esc\(typeLabel\(pt\)\) \+ '<\/b> : พิจารณาตาม' \+ esc\(ref\)/);
  assert.match(js, /item\.guide === item\.desc \? ''/, 'ปุ่มดูวิธีให้คะแนนไม่แสดงข้อความซ้ำ');
});

test('3.3 ตัวอย่างในช่องกรอก 13 / 10 · "จำนวนผลิตภัณฑ์ที่มีผลวิเคราะห์ผ่านมาตรฐาน" · ผู้สมัครไม่มีตัวเลือกไม่มีข้อมูล', () => {
  const it = item('annual', '3.3');
  assert.deepEqual(plain(it.calc.inputs).map((i) => [i.label, i.placeholder]), [
    ['จำนวนผลิตภัณฑ์ที่ขึ้นทะเบียนไว้', 'เช่น 13'], ['จำนวนผลิตภัณฑ์ที่มีผลวิเคราะห์ผ่านมาตรฐาน', 'เช่น 10']]);
  assert.equal(it.noApplicantNone, true);
  assert.match(read('src/js_form.html'), /function hasNone\(item\) \{ return !item\.noApplicantNone &&/);
  // ข้อคำนวณอื่นมีตัวอย่างที่เข้ากับช่อง ไม่ใช้ "เช่น 120000" ทุกช่อง
  assert.deepEqual(plain(item('product', '3.14').calc.inputs).map((i) => i.placeholder), ['เช่น 120', 'เช่น 2000']);
});

test('ฉลากรับเฉพาะรูปภาพทุกประเภท · โลโก้รับ AI ด้วย (KBS-200) · A, B, P บังคับแนบโลโก้ (KBS-146)', () => {
  for (const k of ['1.3a', '1.3b', '1.3c']) assert.equal(slot('annual', '1.3', k).image, true, k);
  for (const k of ['2a', '2b', '2c']) assert.equal(slot('best', '2', k).image, true, 'B ' + k);
  assert.equal(slot('product', '3.2', '3.2a').image, true);
  assert.equal(slot('export', '3.3', '3.3a').image, true);
  assert.deepEqual(plain(slot('annual', '4.1', '4.1b')), { key: '4.1b', label: 'ไฟล์โลโก้', required: true, image: true, ai: true });
  assert.deepEqual(plain(slot('product', '3.5', '3.5b')), { key: '3.5b', label: 'ไฟล์โลโก้', required: true, image: true, ai: true });
  assert.equal(item('product', '3.2').desc, 'ภาพฉลากผลิตภัณฑ์ทุกด้าน มีความคมชัด และอ่านง่าย');
  assert.deepEqual([slot('export', '3.10', '3.10b').image, slot('export', '3.10', '3.10b').ai], [true, true]);
  const logoB = C.QA_AWARDS.best.photos.find((p) => p.key === 'ph-logo');
  assert.deepEqual([logoB.image, logoB.ai, logoB.required], [true, true, true], 'B โลโก้บังคับแนบ รับรูปภาพและ AI');
  // รับ AI เฉพาะโลโก้ รางวัลละ 1 ช่อง ช่องภาพอื่นยังรับเฉพาะรูปภาพ (KBS-200)
  const ai = Object.values(C.QA_AWARDS).map((a) => [...a.sections.flatMap((s) => s.items).flatMap((i) => i.files || []), ...(a.photos || [])].filter((f) => f.ai).map((f) => f.key).join());
  assert.deepEqual(plain(ai), ['4.1b', 'ph-logo', '3.5b', '3.10b']);
  // ภาพผลิตภัณฑ์และสถานที่ผลิตรับเฉพาะรูปภาพอยู่แล้ว (KBS-104)
  for (const k of ['ph-product', 'ph-product1', 'ph-sign', 'ph-wide']) assert.equal(slot('annual', '4.1', k).image, true, k);
});

test('เลขสารบบของผลิตภัณฑ์อันดับ 2, 3: เก็บ · คอลัมน์ในแท็บใบสมัครแสดงครบ · หน้าเว็บวางคู่กับชื่อ', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('owner@example.com', true).token;
  const { id } = g.call('apiCreateApp', tok, 'annual');
  g.call('apiSaveApp', tok, id, { applicant: { ...AP, productName2: 'แกงไตปลา', productRegNo2: '12-1-2' }, answers: {} }, g.ctx.findApp_(id).obj.updatedAt);
  assert.equal(plain(g.call('apiGetApp', tok, id)).data.applicant.productRegNo2, '12-1-2');
  assert.equal(g.ctx.findApp_(id).obj.productRegNo, '12-1-1-1 / 12-1-2');
  const p = g.call('apiCreateApp', tok, 'product').id;
  g.call('apiSaveApp', tok, p, { applicant: { ...AP, productRegNo2: '12-1-2' }, answers: {} }, g.ctx.findApp_(p).obj.updatedAt);
  assert.equal(plain(g.call('apiGetApp', tok, p)).data.applicant.productRegNo2, undefined, 'รางวัลผลิตภัณฑ์มีรายการเดียว');
  const js = read('src/js_form.html');
  assert.match(js, /if \(m\.regKey\) out\.push\(\{ key: m\.regKey, label: REG_LABEL, req: 'if', of: m\.key/);
  assert.match(js, /productRegNo2: 'เลขสารบบผลิตภัณฑ์อันดับ 2'/);
});

test('ลบชื่อผลิตภัณฑ์แล้วเลขสารบบยังค้างในช่อง: คอลัมน์สรุปนับเลขเฉพาะอันดับที่มีชื่อ เรียงตรงกับชื่อ (KBS-177)', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('owner@example.com', true).token;
  const { id } = g.call('apiCreateApp', tok, 'annual');
  const save = (more) => {
    g.call('apiSaveApp', tok, id, { applicant: { ...AP, ...more }, answers: {} }, g.ctx.findApp_(id).obj.updatedAt);
    return g.ctx.findApp_(id).obj;
  };
  const all = { productName2: 'แกงไตปลา', productRegNo2: '12-1-2', productName3: 'กะปิ', productRegNo3: '12-1-3' };
  let o = save(all);
  assert.equal(o.productName, 'น้ำพริกเผา / แกงไตปลา / กะปิ');
  assert.equal(o.productRegNo, '12-1-1-1 / 12-1-2 / 12-1-3');
  o = save({ ...all, productName2: '' });
  assert.equal(o.productName, 'น้ำพริกเผา / กะปิ');
  assert.equal(o.productRegNo, '12-1-1-1 / 12-1-3', 'เลขของอันดับ 2 ที่ไม่มีชื่อไม่นับ');
  assert.equal(plain(g.call('apiGetApp', tok, id)).data.applicant.productRegNo2, '12-1-2', 'เลขที่พิมพ์ไว้ยังอยู่ในช่อง ไม่ถูกลบ');
  o = save({ ...all, productRegNo2: '' });
  assert.equal(o.productRegNo, '12-1-1-1 / - / 12-1-3', 'ร่างที่ยังไม่กรอกเลขอันดับ 2: ตำแหน่งยังตรงกับชื่อ');
  o = save({ productRegNo: '' });
  assert.equal(o.productRegNo, '', 'ยังไม่กรอกเลขเลย = ว่าง');
  o = save({ productName: '', productName2: '', productRegNo2: '12-1-2' });
  assert.equal(o.productRegNo, '12-1-1-1', 'อันดับ 1 ใช้เลขของตัวเองเสมอ');
});
