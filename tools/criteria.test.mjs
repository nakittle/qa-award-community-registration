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
  assert.equal(qaCalcValue(p, { price: 100, qty: 3601 }, {}, REF).choice, 'high');
  assert.equal(qaCalcValue(p, { price: 100, qty: 3600 }, {}, REF).choice, 'mid');
  assert.equal(qaCalcValue(p, { price: 100, qty: 1200 }, {}, REF).choice, 'low');
  const r = QA_AWARDS.annual.sections[2].items.find((i) => i.id === '3.3');
  assert.equal(qaCalcValue(r, { total: 4, passed: 4 }, {}, REF).choice, 'all');
  assert.equal(qaCalcValue(r, { total: 4, passed: 2 }, {}, REF).choice, 'less');
  assert.equal(qaCalcValue(r, { total: 4, passed: 3 }, {}, REF).choice, 'half');
  const b5 = QA_AWARDS.best.sections[1].items.find((i) => i.id === '5');
  const res = qaItemResult(b5, { date: '2025-06-01' }, { applicant: {}, refMs: REF }, QA_LEVEL_PCT);
  assert.equal(res.disqualify, true);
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
