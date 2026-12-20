/* บันทึกคำขอเดียวกันพร้อมกัน (KBS-91): คำสั่งที่รอคิวล็อกอยู่ต้องเห็นสิ่งที่คนก่อนหน้าเพิ่งบันทึก
   ของจริง: แท็บที่เปิดไว้ก่อนได้ล็อกให้ค่าเดิมที่อ่านไว้ ต้องเปิดไฟล์ใหม่หลังได้ล็อก (พบบนลิงก์จริง @15) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const CONFLICT = /มีการแก้ไขจากอีกหน้าจอ/;

/** ไฟล์ที่เปิดแต่ละครั้งเห็นข้อมูล ณ ตอนที่เปิด + สิ่งที่ตัวเองเขียน · การเขียนลงแท็บจริงทันที */
function staleReads(g) {
  const S = g.ctx.SpreadsheetApp, open = S.openById;
  S.openById = (id) => {
    const ss = open(id), seen = new Map();
    return new Proxy(ss, {
      get: (t, k) => (k !== 'getSheetByName' ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : (name) => {
        const real = t.getSheetByName(name);
        if (!real) return null;
        if (!seen.has(name)) {
          const view = Object.create(real), set = Object.getPrototypeOf(real).set;
          view.rows = real.rows.map((r) => r.slice());
          view.set = (r, c, v) => { set.call(real, r, c, v); set.call(view, r, c, v); };
          view.appendRow = (vals) => { real.appendRow(vals); view.rows = real.rows.map((r) => r.slice()); return view; };
          seen.set(name, view);
        }
        return seen.get(name);
      })
    });
  };
}

/** ทำ fn หนึ่งครั้งตอนที่คำสั่งถัดไปกำลังรอล็อก = อีกหน้าจอได้คิวก่อน */
function whileWaiting(g, fn) {
  const L = g.ctx.LockService, getLock = L.getScriptLock;
  L.getScriptLock = () => {
    const l = getLock();
    return { tryLock: (ms) => { L.getScriptLock = getLock; fn(); return l.tryLock(ms); }, releaseLock: () => l.releaseLock() };
  };
}

async function setup() {
  const g = await makeStaffGas({ fakeClock: true });
  const seed = seedState({ n: 40, seed: 2570, endDay: '2026-12-18' });
  g.importState(JSON.parse(JSON.stringify(seed.state)));
  g.clock.offset = Date.parse('2026-12-18T12:00:00+07:00') - Date.now();
  const login = (email) => {
    g.call('apiRequestCode', email);
    const code = /\b(\d{6})\b/.exec(g.mails.filter((m) => m.to === email).pop().body)[1];
    g.clock.advance(61 * 1000);
    return g.call('apiVerifyCode', email, code).token;
  };
  const admin = login('admin@example.com'), reviewer = login('reviewer@example.com');
  const id = seed.manifest.find((m) => m.status === 'submitted' && m.award === 'A').id;
  g.call('apiAssign', admin, [{ id, from: '' }], 'reviewer@example.com', '');
  const [one, two] = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).filter((i) => i.type === 'level');
  const put = (item, note) => ({ items: { [item.id]: { level: item.levels[0].id, score: item.levels[0].hi, note } } });
  staleReads(g);
  const base = g.call('apiReviewOpen', reviewer, id).review.updatedAt;
  const otherSaves = () => whileWaiting(g, () => g.ctx.apiReviewSave(reviewer, id, put(one, 'อีกหน้าจอ'), base));
  return { g, admin, reviewer, id, base, one, two, put, otherSaves };
}

const OPS = {
  'บันทึกคะแนน': (s) => s.g.call('apiReviewSave', s.reviewer, s.id, s.put(s.two, 'หน้าจอนี้'), s.base),
  'ส่งผลคะแนน': (s) => s.g.call('apiReviewSubmit', s.reviewer, s.id, s.base),
  'ปลดล็อก': (s) => s.g.call('apiReviewUnlock', s.admin, s.id, 'ทดสอบ', s.base),
  'ขอถอนตัว': (s) => s.g.call('apiReviewWithdraw', s.reviewer, s.id, 'ทดสอบ', s.base),
  'ขอเอกสารเพิ่ม': (s) => s.g.call('apiDocRequest', s.reviewer, s.id, { items: [s.one.id], message: 'ขอภาพ', due: '2026-12-28' }, s.base),
  'ยกเลิกขอเอกสาร': (s) => s.g.call('apiDocRequestCancel', s.reviewer, s.id, 'ทดสอบ', s.base)
};
for (const [name, run] of Object.entries(OPS)) {
  test(name + ': อีกหน้าจอบันทึกก่อนระหว่างรอคิว → ปฏิเสธและบอกให้โหลดใหม่ ไม่เขียนทับ', async () => {
    const s = await setup();
    s.otherSaves();
    assert.throws(() => run(s), CONFLICT);
    const now = s.g.call('apiReviewOpen', s.reviewer, s.id).review;
    assert.equal(now.status, 'doing');
    assert.deepEqual(Object.keys(now.items), [s.one.id]);
    assert.equal(now.items[s.one.id].note, 'อีกหน้าจอ');
  });
}

test('บันทึกคะแนนระหว่างที่ผู้ดูแลเปลี่ยนกรรมการ → ปฏิเสธ งานยังเป็นของกรรมการคนใหม่', async () => {
  const s = await setup();
  whileWaiting(s.g, () => s.g.ctx.apiAssign(s.admin, [{ id: s.id, from: 'reviewer@example.com' }], 'admin@example.com', 'ทดสอบ'));
  assert.throws(() => OPS['บันทึกคะแนน'](s), /ไม่ได้รับมอบหมายให้คุณแล้ว/);
  const row = s.g.call('apiAssignList', s.admin).apps.find((a) => a.id === s.id);
  assert.equal(row.reviewer, 'admin@example.com');
});

test('ไม่มีใครแก้แทรก → บันทึกได้ตามปกติ และบันทึกต่อจากเดิมได้', async () => {
  const s = await setup();
  const a = OPS['บันทึกคะแนน'](s);
  const b = s.g.call('apiReviewSave', s.reviewer, s.id, s.put(s.one, 'ต่อ'), a.review.updatedAt);
  assert.deepEqual(Object.keys(b.review.items).sort(), [s.one.id, s.two.id].sort());
});

test('หลายคนเปิดคำขอพร้อมกันตอนครบรอบตรวจหัวคอลัมน์ → คนแรกตรวจคนเดียว คนที่รอคิวอยู่ไม่ตรวจซ้ำ', async () => {
  const s = await setup();
  s.g.clock.advance(6 * 60 * 1000);
  const ensure = s.g.ctx.ensureReviewTabs_;
  let n = 0;
  s.g.ctx.ensureReviewTabs_ = () => { n++; return ensure(); };
  whileWaiting(s.g, () => s.g.ctx.apiReviewOpen(s.reviewer, s.id));
  assert.equal(s.g.call('apiReviewOpen', s.reviewer, s.id).app.id, s.id);
  assert.equal(n, 1);
});
