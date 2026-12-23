// KBS-110: ข้อที่ Codex และ Fable พบตอนรีวิวโค้ดทั้งระบบ (commit 74ac3b9) — ฝั่งแอปผู้สมัครและไฟล์ร่วม
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 40, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const T0 = Date.parse(END_DAY + 'T12:00:00+07:00');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function applicant() {
  const g = makeGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = T0 - Date.now();
  return g;
}

test('#1 findApp_: มีคนเรียงแถวในแท็บใบสมัครระหว่างอ่านเลขคำขอกับอ่านทั้งแถว → ได้คำขอที่ถูกต้อง ไม่ใช่แถวของคนอื่น', () => {
  const g = applicant();
  const sh = g.sheets.get('ใบสมัคร');
  const want = String(sh.rows[1][0]).replace(/^'/, ''); // คำขอแถว 2
  const orig = sh.getRange.bind(sh);
  let swapped = false;
  sh.getRange = (a, b, c, d) => {
    const r = orig(a, b, c, d);
    if (!swapped && a === 2 && b === 1 && d === 1 && c > 1) {
      // คืนค่าคอลัมน์เลขคำขอก่อนเรียง แล้วสลับแถว 2 กับ 3 (เหมือนผู้ดูแลกดเรียง Sheet พอดี)
      const vals = r.getValues();
      swapped = true;
      [sh.rows[1], sh.rows[2]] = [sh.rows[2], sh.rows[1]];
      return { getValues: () => vals };
    }
    return r;
  };
  const hit = g.ctx.findApp_(want);
  assert.ok(swapped, 'จำลองการเรียงแถวแล้ว');
  assert.equal(String(hit.obj.id), want, 'ต้องได้คำขอที่ขอ ไม่ใช่คำขอที่เลื่อนมาอยู่แถวเดิม');
  assert.equal(String(sh.rows[hit.row - 1][0]).replace(/^'/, ''), want, 'แถวที่คืนต้องเป็นแถวของคำขอนี้');
});

test('#10 วันที่ที่ไม่มีอยู่จริงในข้อคำนวณปี (เช่น 30 ก.พ.) ไม่ได้คะแนน และนับเป็นคำตอบที่ใช้ไม่ได้', () => {
  const g = applicant();
  const C = g.ctx;
  assert.equal(C.qaYearsBetween('2025-02-30', Date.parse('2027-03-02T12:00:00+07:00')), null, '30 ก.พ. ไม่มีจริง');
  assert.equal(C.qaYearsBetween('2568-02-29', Date.parse('2027-03-02T12:00:00+07:00')), null, '29 ก.พ. 2568 (2025) ไม่มีจริง');
  assert.ok(C.qaYearsBetween('2567-02-29', Date.parse('2027-03-02T12:00:00+07:00')) > 2.9, '29 ก.พ. 2567 (2024) มีจริง');
  // B 5 เลือกเองแล้ว (KBS-146) จึงใช้รางวัลจำลองที่มีข้อคำนวณจากวันที่
  const item5 = { id: '5', type: 'calc', max: 10, options: [{ id: 'gt3', points: 10 }],
    calc: { kind: 'years', inputs: [{ key: 'date', label: 'วันที่', type: 'date' }], rules: [{ op: '>=', value: 0, choice: 'gt3' }] } };
  const best = { sections: [{ id: 'std', title: 'x', max: 10, items: [item5] }] };
  const sum = plain(C.qaSummary(best, { applicant: {}, answers: { '5': { date: '2025-02-30' } }, files: {} }, Date.parse('2027-03-02T12:00:00+07:00'), C.QA_LEVEL_PCT));
  assert.ok(sum.invalidAnswers.some((x) => JSON.stringify(x).includes('5')), 'ข้อ 5 อยู่ในคำตอบที่ใช้ไม่ได้: ' + JSON.stringify(sum.invalidAnswers));
});

test('#9 วันอ้างอิงนับปีของใบที่ส่งแล้ว: ไม่ได้ตั้งวันเปิดรับ = วันที่ส่ง (ทั้งหน้าผู้สมัครและกรรมการใช้ฟังก์ชันเดียวกัน)', () => {
  const g = applicant();
  const C = g.ctx;
  const sent = '2026-12-10T21:30:00';
  const noon = Date.parse('2026-12-10T12:00:00+07:00');
  assert.equal(C.qaAppRefMs(null, sent, Date.parse('2030-01-01T00:00:00Z')), noon, 'ไม่ได้ตั้งวันเปิดรับ → วันที่ส่ง');
  assert.equal(C.qaAppRefMs(12345, sent, 999), 12345, 'ตั้งวันเปิดรับ → ใช้วันเปิดรับ');
  assert.equal(C.qaAppRefMs(null, '', 999), 999, 'ร่าง (ยังไม่ส่ง) → วันนี้');
  assert.ok(C.sharedJs_().includes('function qaAppRefMs'), 'หน้าเว็บได้ฟังก์ชันนี้ด้วย');
  const boot = plain(C.bootData_('apply'));
  assert.ok('openMs' in boot, 'หน้าเว็บรู้ว่าตั้งวันเปิดรับไว้หรือไม่');
  const form = read('src/js_form.html');
  assert.match(form, /qaAppRefMs\(B\.openMs, A\.submittedAt/, 'หน้าแบบฟอร์มคิดวันอ้างอิงจากวันที่ส่ง');
  assert.doesNotMatch(form, /B\.refMs/, 'ไม่ใช้วันที่เปิดเว็บตรง ๆ แล้ว');
});

test('#3 แท็บขอเอกสารเพิ่มคอลัมน์สลับ → หน้าผู้สมัครไม่แสดงรายละเอียด (กันอีเมลกรรมการไปโผล่เป็นข้อความ)', () => {
  const g = applicant();
  const C = g.ctx;
  const sent = SEED.manifest.find((m) => m.status === 'submitted');
  const o = C.findApp_(sent.id).obj;
  const ss = C.ss_();
  const docs = ss.getSheetByName(C.SHEET_DOC_REQ) || ss.insertSheet(C.SHEET_DOC_REQ);
  // หัวคอลัมน์สลับ "ขอโดย" กับ "ข้อความถึงผู้สมัคร"
  const head = C.DOC_REQ_COLS.map((c) => c[1]);
  const iBy = head.indexOf('ขอโดย'), iMsg = head.indexOf('ข้อความถึงผู้สมัคร');
  [head[iBy], head[iMsg]] = [head[iMsg], head[iBy]];
  const row = { appId: o.id, by: 'ข้อความจริง', at: '2026-12-15T10:00:00', items: '2.1', message: 'reviewer@example.com', due: '2026-12-25', returnedAt: '', status: 'รอผู้สมัคร' };
  docs.getRange(1, 1, 1, head.length).setValues([head]);
  docs.getRange(2, 1, 1, head.length).setValues([C.DOC_REQ_COLS.map((c) => row[c[0]])]);
  const rv = plain(C.appReview_(o));
  assert.ok(!JSON.stringify(rv).includes('@example.com'), 'ต้องไม่มีอีเมลในข้อมูลที่ส่งให้ผู้สมัคร: ' + JSON.stringify(rv));
  assert.equal(rv.request, null);
});

test('#6 session หมดอายุ (Form.reset) → ปิดหน้าต่างดูไฟล์ที่เปิดค้าง ไม่ให้ไฟล์ค้างบนหน้าเข้าสู่ระบบ', () => {
  const form = read('src/js_form.html');
  const reset = /function reset\(\) \{([^\n]*)\}/.exec(form);
  assert.ok(reset, 'มีฟังก์ชัน reset');
  assert.match(reset[1], /closeViewer\(\)/);
});

test('Fable #1 ขอรหัสผู้สมัครมีเพดานรวมต่อวัน (ตั้งค่า applicantCodesPerDay) กันสคริปต์ยิงอีเมลมั่วจนโควตาหมดทั้งผู้สมัครและเจ้าหน้าที่', () => {
  const g = applicant();
  g.setSetting('applicantCodesPerDay', '3');
  for (let i = 0; i < 3; i++) {
    assert.equal(g.call('apiRequestCode', 'flood' + i + '@example.com').sent, true);
    g.clock.advance(61 * 1000);
  }
  throws(() => g.call('apiRequestCode', 'flood9@example.com'), /วันนี้.*ครบ/);
  // ขึ้นวันใหม่ (เวลากรุงเทพ) เริ่มนับใหม่
  g.clock.advance(24 * 3600 * 1000);
  assert.equal(g.call('apiRequestCode', 'flood9@example.com').sent, true);
});

test('Fable #4 ขอเอกสารเพิ่มในข้อที่มีช่องแบบฟอร์มประวัติ → ขั้นข้อมูลผู้สมัคร (ที่อยู่ของช่องแนบ) ติดป้าย "ขอเอกสารเพิ่ม" ด้วย', () => {
  const form = read('src/js_form.html');
  assert.match(form, /i === 0 && qaProfileSlots\(AW\)\.some\(function \(p\) \{ var it = itemOfSlot\(p\.key\); return it && asked\(it\.id\); \}\)\) return 'asked'/);
});
