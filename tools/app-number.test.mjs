// KBS-38 เลขคำขอ: ไม่วนกลับเมื่อเกิน 9,999 และไม่ซ้ำแม้ตัวนับใน Script Properties หาย/ถูกตั้งย้อน
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';

function fresh() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('seq@example.com', true).token;
  g.create = (award = 'annual') => g.call('apiCreateApp', tok, award).id;
  return g;
}

test('KBS-38 ลำดับ 9999 / 10000 / 10001 ไม่วนกลับเป็น 0000 / 0001', () => {
  const g = fresh();
  g.props.set('SEQ_A', '9998');
  assert.deepEqual([g.create(), g.create(), g.create()], ['QA70-A-9999', 'QA70-A-10000', 'QA70-A-10001']);
  assert.equal(g.props.get('SEQ_A'), '10001');
  assert.equal(g.create('best'), 'QA70-B-0001', 'ประเภทอื่นนับแยก');
});

test('KBS-38 ตัวนับหาย/ถูกตั้งย้อน → ข้ามเลขที่มีแล้ว ไม่ออกเลขซ้ำ', () => {
  const g = fresh();
  const first = [g.create(), g.create(), g.create()];
  assert.deepEqual(first, ['QA70-A-0001', 'QA70-A-0002', 'QA70-A-0003']);
  g.props.delete('SEQ_A'); // เช่น ย้ายโปรเจกต์ / ลบ Script Properties
  assert.equal(g.create(), 'QA70-A-0004');
  g.props.set('SEQ_A', '1');
  assert.equal(g.create(), 'QA70-A-0005');
  g.props.set('SEQ_A', 'abc'); // ค่าเสีย
  assert.equal(g.create(), 'QA70-A-0006');
  const ids = g.sheets.get('ใบสมัคร').rows.slice(1).map((r) => r[0]);
  assert.equal(new Set(ids).size, ids.length, 'เลขคำขอในแท็บใบสมัครต้องไม่ซ้ำ');
});
