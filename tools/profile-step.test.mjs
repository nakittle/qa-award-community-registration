// KBS-107/KBS-139: แบบฟอร์มประวัติความเป็นมา (จำเป็น) อยู่ในข้อประวัติของเกณฑ์ (A 4.1 · P 3.5 · E 3.10) · B ไม่มีข้อนี้จึงอยู่ขั้นข้อมูลผู้สมัครพร้อมโลโก้และภาพ
// (แบบฟอร์มและตัวอย่างให้ดาวน์โหลด: tools/history-forms.test.mjs — KBS-114) — Google จำลอง ไม่แตะข้อมูลจริง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachRequired, makeGas } from './gas-fake.mjs';

const EMAIL = 'owner@example.com';
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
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

test('แบบฟอร์มประวัติความเป็นมาจำเป็นทุกประเภท: B อยู่ขั้นข้อมูลผู้สมัคร (KBS-109) · A, P, E อยู่ในข้อเกณฑ์ (KBS-139)', () => {
  const { g } = fresh();
  for (const k of ['annual', 'best', 'product', 'export']) {
    const aw = g.ctx.QA_AWARDS[k], [item, key] = HISTORY[k];
    const h = plain(aw.sections.flatMap((s) => [...s.items]).find((it) => it.id === item).files).find((f) => f.key === key);
    assert.equal(h.label, 'แบบฟอร์มประวัติความเป็นมา');
    assert.ok(h.required && h.template && !h.image, k + ': จำเป็น · มีปุ่มแบบฟอร์มตัวอย่าง · รับ PDF/เอกสาร');
    assert.equal(!!h.profile, k === 'best', k);
    assert.deepEqual(plain(g.ctx.qaProfileSlots(aw)).map((s) => s.key),
      k === 'best' ? ['1b', 'ph-logo', 'ph-product', 'ph-product1', 'ph-product2', 'ph-product3', 'ph-sign', 'ph-wide'] : [], k);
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

test('สรุปใบสมัครบอกแบบฟอร์มประวัติที่ยังไม่แนบที่เดียว: B ใน missingProfile · A ในไฟล์จำเป็นของข้อ 4.1', () => {
  const { g } = fresh();
  const sum = (k, files) => plain(g.ctx.qaSummary(g.ctx.QA_AWARDS[k], { applicant: {}, answers: {}, files }, Date.now(), g.ctx.QA_LEVEL_PCT));
  const inProfile = (s) => s.missingProfile.includes('แบบฟอร์มประวัติความเป็นมา'), inItems = (s) => s.missingRequiredFiles.some((m) => /แบบฟอร์มประวัติความเป็นมา/.test(m));
  assert.deepEqual([inProfile(sum('best', {})), inItems(sum('best', {}))], [true, false]);
  assert.deepEqual([inProfile(sum('annual', {})), inItems(sum('annual', {}))], [false, true]);
  for (const [k, key] of [['best', '1b'], ['annual', '4.1a']]) {
    const s = sum(k, { [key]: [1] });
    assert.deepEqual([inProfile(s), inItems(s)], [false, false], k);
    assert.equal(s.hi, sum(k, {}).hi, 'ไฟล์ไม่เปลี่ยนคะแนน');
  }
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
    consent: true, sampleAck: true
  };
  g.call('apiSaveApp', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  attachRequired(g.ctx, 'annual', data, (...f) => g.call('apiUpload', tok, id, ...f), { skip: ['4.1a'] });
  const submit = () => g.call('apiSubmit', tok, id, data, g.ctx.findApp_(id).obj.updatedAt);
  throws(submit, /ยังไม่ได้แนบไฟล์ที่จำเป็น: 4\.1 แบบฟอร์มประวัติความเป็นมา$/);
  const up = g.call('apiUpload', tok, id, '4.1a', 'ประวัติ.pdf', 'application/pdf', PDF);
  assert.equal(g.ctx.DriveApp.getFileById(up.file.id).getParents().next().getName(), '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)');
  assert.ok(submit().scoreHi > 0);
});

test('หน้าเว็บ: ไม่มีขั้น "ภาพประกอบ" แยก · ขั้นแรกมีช่องเอกสารและภาพ', () => {
  const form = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  assert.doesNotMatch(form, /id: 'photos', title: 'ภาพประกอบ'/);
  assert.match(form, /qaProfileSlots\(AW\)/);
  assert.match(form, /slot\.template && canUp \? HistoryForm\.slot\(AW\)/);
  assert.match(form, /aria-disabled="true"/);
  assert.match(form, /ยังไม่ได้แนบ/);
  const landing = readFileSync(new URL('../src/js_landing.html', import.meta.url), 'utf8');
  assert.match(landing, /qaProfileSlots\(a\)/);
});
