// KBS-107: ขั้นแรก "ข้อมูลผู้สมัคร" รวมแบบฟอร์มประวัติความเป็นมา (จำเป็น) และภาพประกอบ 3 ภาพ
// พร้อมปุ่มดาวน์โหลดแบบฟอร์มตัวอย่าง (ใส่ลิงก์แถว historyFormUrl ในแท็บตั้งค่า · ว่าง = ปุ่มกดไม่ได้) — Google จำลอง ไม่แตะข้อมูลจริง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';

const EMAIL = 'owner@example.com';
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const PHOTOS = ['ph-product', 'ph-sign', 'ph-wide'];
// KBS-109: B ไม่มีข้อประวัติในเกณฑ์ จึงผูกกับข้อ 1 (เป็นผู้ประกอบการเศรษฐกิจฐานราก)
const HISTORY = { annual: ['4.1', '4.1a'], best: ['1', '1b'], product: ['3.5', '3.5a'], export: ['3.10', '3.10a'] };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const plain = (x) => JSON.parse(JSON.stringify(x));

function fresh() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_(EMAIL, true).token;
  return { g, tok };
}

test('ช่องในขั้นข้อมูลผู้สมัคร: แบบฟอร์มประวัติความเป็นมา (จำเป็น) + ภาพ 3 ภาพ ทุกประเภทรวม B (KBS-109)', () => {
  const { g } = fresh();
  for (const k of ['annual', 'best', 'product', 'export']) {
    const aw = g.ctx.QA_AWARDS[k];
    const slots = plain(g.ctx.qaProfileSlots(aw));
    assert.deepEqual(slots.map((s) => s.key), [HISTORY[k][1], ...PHOTOS], k);
    const h = slots[0];
    assert.equal(h.label, 'แบบฟอร์มประวัติความเป็นมา');
    assert.ok(h.required && h.profile && h.template && !h.image, k + ': จำเป็น · อยู่ขั้นแรก · มีปุ่มแบบฟอร์มตัวอย่าง · รับ PDF/เอกสาร');
    // ยังอยู่ในข้อเกณฑ์เดิม กรรมการเห็นไฟล์ตอนให้คะแนนข้อนั้น
    const item = aw.sections.flatMap((s) => s.items).find((it) => it.id === HISTORY[k][0]);
    assert.ok((item.files || []).some((f) => f.key === HISTORY[k][1] && f.profile), k + ': ยังเป็นไฟล์ของข้อ ' + HISTORY[k][0]);
  }
});

test('KBS-109 B: ยังไม่แนบแบบฟอร์มประวัติ ส่งไม่ได้ · แจ้งที่ขั้นข้อมูลผู้สมัครที่เดียว ข้อ 1 (gate) ไม่แจ้งซ้ำ', () => {
  const { g } = fresh();
  const best = g.ctx.QA_AWARDS.best;
  const item1 = best.sections[0].items.find((it) => it.id === '1');
  const files = { '1a': [{ id: 'f' }] };
  assert.deepEqual(plain(g.ctx.qaGateResult(item1, { choice: 'sme' }, files)), { ok: true }, 'gate ข้อ 1 ไม่นับไฟล์ profile');
  const sum = plain(g.ctx.qaSummary(best, { applicant: {}, answers: { '1': { choice: 'sme' } }, files }, Date.now(), g.ctx.QA_LEVEL_PCT));
  assert.ok(sum.missingProfile.includes('แบบฟอร์มประวัติความเป็นมา'), 'missingProfile บอกแบบฟอร์มประวัติ');
  assert.ok(!sum.gates.issues.some((i) => i.id === '1'), 'ข้อ 1 ไม่ถูกนับว่าไม่ผ่านเพราะแบบฟอร์มประวัติ');
  assert.ok(!sum.missingRequiredFiles.some((f) => /ประวัติความเป็นมา/.test(JSON.stringify(f))), 'ไม่นับซ้ำในไฟล์จำเป็นของหมวด');
});

test('สรุปใบสมัครบอกไฟล์ขั้นข้อมูลผู้สมัครที่ยังไม่แนบ (missingProfile) ไม่นับซ้ำในไฟล์จำเป็นของหมวด', () => {
  const { g } = fresh();
  const aw = g.ctx.QA_AWARDS.annual;
  const sum = (files) => plain(g.ctx.qaSummary(aw, { applicant: {}, answers: {}, files }, Date.now(), g.ctx.QA_LEVEL_PCT));
  const none = sum({});
  assert.deepEqual(none.missingProfile, ['แบบฟอร์มประวัติความเป็นมา', 'ภาพผลิตภัณฑ์', 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', 'ภาพสถานที่ผลิต มุมกว้าง']);
  assert.ok(!none.missingRequiredFiles.some((m) => m.startsWith('4.1 ')), none.missingRequiredFiles.join(' | '));
  assert.equal(none.missingPhotos, undefined);
  const all = sum({ '4.1a': [1], 'ph-product': [1], 'ph-sign': [1], 'ph-wide': [1] });
  assert.deepEqual(all.missingProfile, []);
  assert.deepEqual([all.lo, all.hi], [none.lo, none.hi], 'ไฟล์ไม่เปลี่ยนคะแนน');
});

test('ส่งไม่ได้จนกว่าจะแนบแบบฟอร์มประวัติ · ช่องประวัติรับ PDF · เก็บในโฟลเดอร์ข้อมูลสถานประกอบการ', () => {
  const { g, tok } = fresh();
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
  for (const s of ['1.1a', '1.2a', '1.2b', '1.2c', '1.3a', '1.4a', '1.5a']) g.call('apiUpload', tok, id, s, s + '.pdf', 'application/pdf', PDF);
  for (const p of PHOTOS) g.call('apiUpload', tok, id, p, p + '.jpg', 'image/jpeg', JPG);
  const submit = () => g.call('apiSubmit', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  throws(submit, /ยังไม่ได้แนบในขั้นข้อมูลผู้สมัคร: แบบฟอร์มประวัติความเป็นมา$/);
  const up = g.call('apiUpload', tok, id, '4.1a', 'ประวัติ.pdf', 'application/pdf', PDF);
  assert.equal(g.ctx.DriveApp.getFileById(up.file.id).getParents().next().getName(), '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)');
  assert.ok(submit().scoreHi > 0);
});

test('ลิงก์แบบฟอร์มตัวอย่าง: แถว historyFormUrl ว่างไว้ (ค่าเริ่มต้น) = ไม่ส่งลิงก์ · ใส่ลิงก์ Drive แล้วได้ลิงก์ดาวน์โหลดตรง', () => {
  const { g } = fresh();
  const row = g.sheets.get('ตั้งค่า').rows.find((r) => r[0] === 'historyFormUrl');
  assert.ok(row, 'ตั้งค่าระบบเพิ่มแถว historyFormUrl');
  assert.equal(row[1], '');
  assert.equal(plain(g.ctx.bootData_('apply')).historyForm, null);
  const g2 = fresh().g;
  g2.setSetting('historyFormUrl', 'https://drive.google.com/file/d/ABC_123/view?usp=sharing');
  assert.deepEqual(plain(g2.ctx.bootData_('apply')).historyForm,
    { view: 'https://drive.google.com/file/d/ABC_123/view', download: 'https://drive.google.com/uc?export=download&id=ABC_123' });
  assert.equal(g.ctx.driveLinks_('javascript:alert(1)'), null, 'ไม่ใช่ https ไม่แสดง');
});

test('หน้าเว็บ: ไม่มีขั้น "ภาพประกอบ" แยก · ขั้นแรกมีช่องเอกสารและภาพ · ปุ่มแบบฟอร์มตัวอย่างกดไม่ได้เมื่อยังไม่มีลิงก์', () => {
  const form = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  assert.doesNotMatch(form, /id: 'photos', title: 'ภาพประกอบ'/);
  assert.match(form, /qaProfileSlots\(AW\)/);
  assert.match(form, /ดาวน์โหลดแบบฟอร์มตัวอย่าง/);
  assert.match(form, /aria-disabled="true"/);
  assert.match(form, /ยังไม่ได้แนบ/);
  const landing = readFileSync(new URL('../src/js_landing.html', import.meta.url), 'utf8');
  assert.match(landing, /qaProfileSlots\(a\)/);
});
