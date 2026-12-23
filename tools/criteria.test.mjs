// ตรวจความถูกต้องของเกณฑ์และการคำนวณคะแนน: node --test tools/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(src, 'Criteria.gs'), 'utf8'), ctx);
const { QA_AWARDS, QA_AWARD_ORDER, QA_LEVEL_PCT, qaSummary, qaItemResult, qaCalcValue, qaYearsBetween } = ctx;
const REF = new Date(2027, 0, 15).getTime();

function itemMax(it) {
  if (it.type === 'level') return Math.max(...it.levels.map((l) => l.hi));
  if (it.type === 'checks') return Math.min(it.max, it.options.reduce((s, o) => s + o.points, 0));
  return Math.max(...it.options.map((o) => o.points || 0));
}

test('ทุกประเภทรางวัลเต็ม 100 และคะแนนรายข้อรวมเท่ากับคะแนนรายด้าน', () => {
  for (const id of QA_AWARD_ORDER) {
    const aw = QA_AWARDS[id];
    let total = 0;
    for (const sec of aw.sections) {
      const scored = sec.items.filter((it) => it.type !== 'gate');
      for (const it of scored) assert.equal(itemMax(it), it.max, `${id} ข้อ ${it.id}`);
      const sum = scored.reduce((s, it) => s + it.max, 0);
      assert.equal(sum, sec.max, `${id} ด้าน ${sec.id}`);
      total += sec.max;
    }
    assert.equal(total, 100, id);
  }
});

test('รหัสข้อและช่องไฟล์ไม่ซ้ำกันภายในรางวัล', () => {
  for (const id of QA_AWARD_ORDER) {
    const items = new Set(), slots = new Set();
    for (const sec of QA_AWARDS[id].sections) for (const it of sec.items) {
      assert.ok(!items.has(it.id), `${id} ข้อซ้ำ ${it.id}`); items.add(it.id);
      for (const f of it.files || []) { assert.ok(!slots.has(f.key), `${id} ไฟล์ซ้ำ ${f.key}`); slots.add(f.key); }
    }
  }
});

test('นับปีจากวันที่', () => {
  assert.equal(Math.floor(qaYearsBetween('2017-01-15', REF)), 10);
  assert.equal(Math.floor(qaYearsBetween('2017-01-16', REF)), 9);
  assert.equal(qaYearsBetween('', REF), null);
});

test('ระดับสถานที่ผลิตจากร้อยละ (อาหาร)', () => {
  const it = QA_AWARDS.annual.sections[1].items[0];
  const c = { productType: 'food', applicant: {}, refMs: REF };
  assert.deepEqual([qaItemResult(it, { pct: 96 }, c, QA_LEVEL_PCT).lo, qaItemResult(it, { pct: 96 }, c, QA_LEVEL_PCT).hi], [11, 12]);
  assert.equal(qaItemResult(it, { pct: 89 }, c, QA_LEVEL_PCT).lo, 9);
  assert.equal(qaItemResult(it, { pct: 79 }, c, QA_LEVEL_PCT).below, true);
  const h = { productType: 'herb', applicant: {}, refMs: REF };
  assert.equal(qaItemResult(it, { pct: 60 }, h, QA_LEVEL_PCT).lo, 6);
  const cos = { productType: 'cosmetic', applicant: {}, refMs: REF };
  assert.equal(qaItemResult(it, { choice: 'good' }, cos, QA_LEVEL_PCT).hi, 10);
});

test('ข้อคำนวณอัตโนมัติ', () => {
  const p = QA_AWARDS.product.sections[2].items.find((i) => i.id === '3.14');
  assert.equal(qaCalcValue(p, { price: 100, qty: 3601 }, REF).choice, 'high');
  assert.equal(qaCalcValue(p, { price: 100, qty: 3600 }, REF).choice, 'mid');
  assert.equal(qaCalcValue(p, { price: 100, qty: 1200 }, REF).choice, 'low');
  const r = QA_AWARDS.annual.sections[2].items.find((i) => i.id === '3.3');
  assert.equal(qaCalcValue(r, { total: 4, passed: 4 }, REF).choice, 'all');
  assert.equal(qaCalcValue(r, { total: 4, passed: 2 }, REF).choice, 'less');
  assert.equal(qaCalcValue(r, { total: 4, passed: 3 }, REF).choice, 'half');
  const b5 = QA_AWARDS.best.sections[1].items.find((i) => i.id === '5');
  const b5r = (a) => qaItemResult(b5, a, { applicant: {}, refMs: REF }, QA_LEVEL_PCT);
  assert.equal(b5.type, 'choice', 'B 5 เลือกเอง ไม่กรอกวันที่ (KBS-146)');
  assert.deepEqual(['gt3', 'y2to3', 'lt2'].map((c) => [b5r({ choice: c }).lo, b5r({ choice: c }).disqualify]), [[10, false], [5, false], [0, true]]);
  assert.equal(b5r({ date: '2010-01-01' }).answered, false, 'ร่างเดิมที่มีแต่วันที่ ต้องเลือกใหม่');
  // นับปีจากวันที่ (kind: years) ยังรองรับ แม้ตอนนี้ไม่มีข้อใดใช้
  const years = { calc: { kind: 'years', rules: [{ op: '>', value: 3, choice: 'gt3' }, { op: '>=', value: 0, choice: 'lt' }] } };
  assert.deepEqual(['2017-01-15', '2560-01-15', '2025-06-01'].map((date) => qaCalcValue(years, { date }, REF).choice), ['gt3', 'gt3', 'lt']);
});

test('สรุปคะแนน: ข้อ checks ไม่เกินคะแนนเต็ม และ gate ต้องมีไฟล์', () => {
  const aw = QA_AWARDS.annual;
  const s0 = qaSummary(aw, { applicant: { productType: 'food' }, answers: {}, files: {} }, REF, QA_LEVEL_PCT);
  assert.equal(s0.lo, 0); assert.equal(s0.gates.ok, 0); assert.equal(s0.gates.total, 6);
  const s1 = qaSummary(aw, {
    applicant: { productType: 'food' },
    answers: { '1.1': { choice: 'community' }, '3.4': { checks: ['std_th', 'std_intl', 'award_th', 'award_intl'] } },
    files: { '1.1a': [{ id: 'x' }] }
  }, REF, QA_LEVEL_PCT);
  assert.equal(s1.gates.ok, 1);
  assert.equal(s1.sections.find((s) => s.id === 'product').lo, 6);
});

test('ผลิตภัณฑ์ส่งออก: รายได้และสัดส่วนเลือกระดับอัตโนมัติ · จำนวนประเทศ (KBS-139) และระยะเวลา (KBS-146) ผู้สมัครเลือกเอง', () => {
  const items = Object.fromEntries(QA_AWARDS.export.sections.flatMap((s) => s.items).map((it) => [it.id, it]));
  const ch = (id, ans) => qaCalcValue(items[id], ans, REF).choice;
  // 3.15 จำนวนประเทศ: เลือกเอง
  assert.deepEqual([...items['3.15'].options].map((o) => [o.id, o.points]), [['c3', 6], ['c2', 4], ['c1', 2], ['none', 0]]);
  // 3.16 รายได้ส่งออก (ขอบเขต 200,000 / 500,000 และมีจุลภาค)
  assert.deepEqual(['200,000', '200001', '500000', '500,001'].map((v) => ch('3.16', { value: v })), ['low', 'mid', 'mid', 'high']);
  assert.equal(ch('3.16', { value: '-5' }), null);
  // 3.17 (A ÷ B) × 100
  const r = (a, b) => ch('3.17', { passed: a, total: b });
  assert.deepEqual([r(5, 100), r(4.99, 100), r(4, 100), r(3, 100), r(2, 100), r(1, 100), r(0.99, 100)], ['p5', 'p4', 'p4', 'p3', 'p2', 'p1', 'p0']);
  assert.equal(r('50,000', '1,000,000'), 'p5');
  assert.equal(r(10, 0), null, 'ยอดรวมเป็น 0 คำนวณไม่ได้');
  // 3.18 ปีที่ส่งออกต่อเนื่อง: เลือกเอง
  assert.equal(items['3.18'].type, 'choice');
  assert.ok(!items['3.18'].calc, 'ไม่มีช่องวันที่');
  assert.deepEqual([...items['3.18'].options].map((o) => [o.id, o.points]), [['y3', 6], ['y2', 4], ['y1', 2], ['none', 0]]);
  // คะแนนรวมสูงสุดของ 3.15–3.18
  const s = qaSummary(QA_AWARDS.export, { answers: {
    '3.15': { choice: 'c3', countries: 'ลาว, กัมพูชา, เวียดนาม' }, '3.16': { value: '600000' }, '3.17': { passed: '1', total: '10' }, '3.18': { choice: 'y3' }
  } }, REF, QA_LEVEL_PCT);
  assert.equal(s.sections.find((x) => x.id === 'intl').lo, 24);
});

test('ผลิตภัณฑ์ส่งออก: ไม่ส่งออก หรือฉลากไม่ถูกต้อง = ตัดสิทธิ์', () => {
  const g = QA_AWARDS.export.sections.find((s) => s.id === 'specific').items;
  assert.ok(g.find((i) => i.id === '3.2').options.find((o) => o.id === 'no').disqualify);
  assert.ok(g.find((i) => i.id === '3.3').options.find((o) => o.id === 'bad').disqualify);
  assert.ok(g.every((i) => i.type === 'gate' && i.files.some((f) => f.required)));
});

test('KBS-52 รางวัลประจำปี ข้อ 2.1–2.5 ต้องตอบก่อนส่ง (ระดับหรือร้อยละ)', () => {
  const A = QA_AWARDS.annual;
  const site = ['2.1', '2.2', '2.3', '2.4', '2.5'];
  const sum = (productType, answers) => qaSummary(A, { applicant: { productType }, answers }, REF, QA_LEVEL_PCT).unansweredRequired;
  for (const t of ['food', 'cosmetic']) for (const id of site) assert.ok(sum(t, {}).includes(id), t + ' ' + id + ' ต้องอยู่ในรายการยังไม่ตอบ');
  const pct = Object.fromEntries(site.map((id) => [id, { pct: '85' }]));
  const lvl = Object.fromEntries(site.map((id) => [id, { choice: 'good' }]));
  assert.deepEqual([...sum('food', pct).filter((id) => site.includes(id))], []);
  assert.deepEqual([...sum('cosmetic', lvl).filter((id) => site.includes(id))], []);
  assert.deepEqual([...sum('food', { ...pct, '2.3': { pct: '' } }).filter((id) => site.includes(id))], ['2.3']);
  // ร้อยละต่ำกว่าระดับพอใช้ = ตอบแล้ว (ไปเป็นตัดสิทธิ์แทน ไม่ใช่ "ยังไม่ตอบ")
  assert.deepEqual([...sum('food', { ...pct, '2.4': { pct: '50' } }).filter((id) => site.includes(id))], []);
  // รางวัลอื่นไม่มีข้อสถานที่ผลิตแบบนี้
  for (const k of QA_AWARD_ORDER.filter((k) => k !== 'annual')) {
    assert.ok(QA_AWARDS[k].sections.every((s) => s.items.every((it) => !it.requireNote)), k);
  }
});

test('KBS-125 เกณฑ์ 22.12.69: Best ข้อ 7 ได้รางวัลไม่ถึง 3 ปี = ตัดสิทธิ์ และต้องตอบก่อนส่ง', () => {
  const B = QA_AWARDS.best;
  const it = B.sections.flatMap((s) => s.items).find((i) => i.id === '7');
  const ctx = { productType: 'food', applicant: {}, refMs: REF };
  const at = (choice) => qaItemResult(it, { choice }, ctx, QA_LEVEL_PCT);
  assert.equal(at('y3').lo, 15);
  assert.equal(at('y3').disqualify, false);
  assert.equal(at('lt3').disqualify, true);
  const sum = (answers) => qaSummary(B, { applicant: { productType: 'food' }, answers }, REF, QA_LEVEL_PCT);
  assert.ok(sum({}).unansweredRequired.includes('7'));
  assert.deepEqual([...sum({ 7: { choice: 'lt3' } }).disqualify], ['7']);
});

test('KBS-125 เกณฑ์ 22.12.69: ถ้อยคำของ A และ B', () => {
  const all = (a) => a.sections.flatMap((s) => s.items);
  const A = Object.fromEntries(all(QA_AWARDS.annual).map((i) => [i.id, i]));
  const B = Object.fromEntries(all(QA_AWARDS.best).map((i) => [i.id, i]));
  for (const it of [A['1.4'], B['3']]) assert.match(it.desc, /ผลิตมากที่สุดและกระจายในวงกว้าง/);
  assert.match(A['1.6'].title, /\(คดีสิ้นสุด\)/);
  assert.match(A['1.6'].options[0].label, /\(คดีสิ้นสุด\)/);
  assert.match(B['5'].options.find((o) => o.id === 'lt2').label, /ตัดสิทธิ์การรับการคัดเลือก/);
  for (const it of [A['4.7'], B['9']]) assert.match(it.options[0].label, /นับถึงวันที่เปิดรับสมัคร/);
  assert.equal(A['4.8'].options.reduce((n, o) => n + o.points, 0), A['4.8'].max, 'ข้อ 4.8 รวมแล้วเท่าคะแนนเต็ม');
});

// ---------- คำขอของผู้ใช้ 22 ธ.ค. 2569 (KBS-125) ----------

const itemsOf = (a) => a.sections.flatMap((s) => s.items);

test('KBS-125 ลำดับข้อในใบสมัครตรงกับเอกสารเกณฑ์ทั้ง 4 ประเภท', () => {
  const docs = { annual: '1-establishment-health-products.md', best: '2-establishment-best.md', product: '3-product-promotion.md', export: '4-product-export.md' };
  for (const [k, f] of Object.entries(docs)) {
    const md = readFileSync(join(src, '..', 'docs', 'criteria', f), 'utf8');
    const want = [...md.matchAll(/^#{3,4} \*\*(\d+(?:\.\d+)?)\.? /gm)].map((m) => m[1]);
    assert.ok(want.length >= 12, k + ' อ่านหัวข้อจากเอกสารได้');
    assert.deepEqual([...itemsOf(QA_AWARDS[k])].map((i) => i.id), want, k);
  }
});

test('KBS-125 ประวัติการดำเนินคดี: A ข้อ 1.6 และ B ข้อ 6 เลือก 1 จาก 2 ช่อง ไม่ต้องแนบไฟล์ · มีคดี = ตัดสิทธิ์', () => {
  const a = itemsOf(QA_AWARDS.annual).find((i) => i.id === '1.6'), b = itemsOf(QA_AWARDS.best).find((i) => i.id === '6');
  for (const it of [a, b]) {
    assert.equal((it.files || []).length, 0, it.id + ' ไม่มีช่องแนบไฟล์');
    assert.equal(it.certify, undefined, it.id + ' ไม่ใช่ช่องติ๊กเดียวแล้ว');
    assert.equal(it.options.length, 2);
    assert.ok(!it.options[0].disqualify && it.options[1].disqualify);
    assert.match(it.options[1].label, /ตัดสิทธิ์การรับการคัดเลือก/);
    assert.match(it.desc, /ไม่ต้องแนบเอกสาร/);
  }
  assert.deepEqual([...a.options].map((o) => o.label), [...b.options].map((o) => o.label), 'ข้อความ 2 ช่องเหมือนกัน');
  assert.deepEqual([...b.options].map((o) => o.points), [10, 0]);
  const sum = (aw, answers) => qaSummary(QA_AWARDS[aw], { applicant: { productType: 'food' }, answers, files: {} }, REF, QA_LEVEL_PCT);
  // ใบสมัครเดิมที่กดรับรองไว้แล้ว (certify) ยังผ่าน
  assert.ok(!sum('annual', { '1.6': { choice: 'certify' } }).gates.issues.some((g) => g.id === '1.6'));
  assert.ok(sum('annual', {}).gates.issues.some((g) => g.id === '1.6' && g.reason === 'ยังไม่ได้เลือกตัวเลือก'));
  assert.ok([...sum('annual', { '1.6': { choice: 'case' } }).disqualify].includes('1.6'));
  assert.ok(![...sum('annual', { '1.6': { choice: 'certify' } }).disqualify].includes('1.6'));
  assert.ok([...sum('best', { '6': { choice: 'case' } }).disqualify].includes('6'));
  assert.ok(![...sum('best', { '6': { choice: 'clean' } }).disqualify].includes('6'));
});

test('KBS-125 ช่องภาพ: ขออย่างน้อย 3 ภาพ ความละเอียดสูง · รางวัลสถานประกอบการขอภาพรวมผลิตภัณฑ์ทั้งหมดใน 1 ภาพ', () => {
  for (const k of QA_AWARD_ORDER) {
    const a = QA_AWARDS[k], ph = [...a.sections.flatMap((s) => s.items).flatMap((it) => it.files || []), ...(a.photos || [])].filter((f) => /^ph-(product|sign|wide)$/.test(f.key));
    assert.deepEqual(ph.map((p) => p.key), ['ph-product', 'ph-sign', 'ph-wide'], k);
    for (const p of ph.slice(1)) assert.match(p.hint, /ขอภาพอย่างน้อย 3 ภาพ ความละเอียดสูง/, k + ' ' + p.key);
    // A, B: ภาพรวมทุกผลิตภัณฑ์ใน 1 ภาพ (KBS-139) · P, E: ภาพผลิตภัณฑ์ที่สมัคร
    if (k === 'annual' || k === 'best') {
      assert.equal(ph[0].label, 'ภาพผลิตภัณฑ์ทั้งหมดที่ได้รับอนุญาตและมีการผลิต', k);
      assert.match(ph[0].hint, /1 ภาพ/, k);
    } else {
      assert.match(ph[0].hint, /ขอภาพอย่างน้อย 3 ภาพ ความละเอียดสูง/, k);
      assert.match(ph[0].hint, /ผลิตภัณฑ์ที่สมัคร/, k);
    }
  }
});

test('KBS-130 เกณฑ์ผลิตภัณฑ์ 22.12.69: P ข้อ 3.4 มี 6 ระดับ ตามผู้เก็บตัวอย่างและความครบของรายการตรวจ · คำตอบเดิมได้คะแนนเท่าเดิม', () => {
  const it = QA_AWARDS.product.sections.flatMap((s) => s.items).find((i) => i.id === '3.4');
  assert.equal(it.max, 6);
  assert.deepEqual([...it.options].map((o) => [o.id, o.points]), [['owner', 6], ['owner5', 5], ['owner4', 4], ['other', 3], ['other2', 2], ['other1', 1]]);
  for (const o of it.options) assert.match(o.label, o.points > 3 ? /^เจ้าของผลิตภัณฑ์/ : /^บุคคล\/หน่วยงานอื่น/, o.id);
  const c = { productType: 'food', applicant: {}, refMs: REF };
  for (const [choice, pts] of [['owner', 6], ['owner4', 4], ['other', 3], ['other1', 1]]) {
    const r = qaItemResult(it, { choice }, c, QA_LEVEL_PCT);
    assert.deepEqual([r.lo, r.hi], [pts, pts], choice);
  }
  // รายการตรวจแยกตามประเภทผลิตภัณฑ์ บรรทัดละระดับ
  assert.deepEqual(Object.keys(it.byType).sort(), ['cosmetic', 'food', 'hazard', 'herb']);
  for (const [k, re] of [['food', /416/], ['cosmetic', /C\. albicans/], ['herb', /Salmonella/], ['hazard', /ประสิทธิภาพ/]]) {
    assert.match(it.byType[k], re, k);
    assert.equal(it.byType[k].split('\n').length, 3, k);
  }
});

test('KBS-130 เกณฑ์ผลิตภัณฑ์ 22.12.69: P, E ข้อ 1.3 จำหน่ายในประเทศ', () => {
  for (const id of ['product', 'export']) {
    const it = QA_AWARDS[id].sections[0].items.find((i) => i.id === '1.3');
    assert.match(it.title, /เพื่อจำหน่ายในประเทศ$/, id);
    assert.match(it.files[0].label, /^หลักฐานการจำหน่ายในประเทศ/, id);
  }
});
