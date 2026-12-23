/* เวลาที่ถือล็อก (KBS-89): งานที่เขียน Sheet ทำทีละคำสั่ง ยิ่งถือล็อกนาน คนที่บันทึกพร้อมกันยิ่งรอนาน */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const PDF = Buffer.from('%PDF-1.4 x').toString('base64');

/** จดสิ่งที่เกิดระหว่างถือล็อก: [{opens, settings}] ช่วงละ 1 รายการ · waits = เวลาที่ยอมรอล็อก (ms) */
function watch(g) {
  const { SpreadsheetApp: S, LockService: L } = g.ctx, open = S.openById, getLock = L.getScriptLock;
  const rec = { parts: [], waits: [] };
  let now = null;
  S.openById = (id) => {
    if (now) now.opens++;
    const ss = open(id);
    return new Proxy(ss, { get: (t, k) => (k !== 'getSheetByName' ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : (n) => { if (now && n === 'ตั้งค่า') now.settings++; return t.getSheetByName(n); }) });
  };
  L.getScriptLock = () => {
    const l = getLock();
    return {
      tryLock: (ms) => { rec.waits.push(ms); const ok = l.tryLock(ms); if (ok) rec.parts.push(now = { opens: 0, settings: 0 }); return ok; },
      releaseLock: () => { now = null; l.releaseLock(); }
    };
  };
  return rec;
}

test('แอปผู้สมัคร: ระหว่างถือล็อกเปิดไฟล์ Sheet ใหม่ครั้งเดียว (หลังได้ล็อก จึงไม่อ่านค่าเก่า) ไม่อ่านแท็บตั้งค่า และรอล็อกได้ 60 วินาที', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('a@example.com', true).token;
  const rec = watch(g);
  const each = (name, parts, fn) => {
    rec.parts.length = 0;
    const r = fn();
    assert.deepEqual(rec.parts, Array(parts).fill({ opens: 1, settings: 0 }), name);
    return r;
  };
  const { id } = each('สร้าง', 1, () => g.call('apiCreateApp', tok, 'annual'));
  const base = g.call('apiGetApp', tok, id).updatedAt;
  each('บันทึก', 1, () => g.call('apiSaveApp', tok, id, { applicant: { name: 'ก', province: 'ตราด' }, answers: {} }, base));
  const f = each('แนบไฟล์แรก', 2, () => g.call('apiUpload', tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF)).file.id;
  each('แนบไฟล์ที่สอง: ไม่ต้องสร้างโฟลเดอร์ จึงรอคิวครั้งเดียว (KBS-148)', 1, () => g.call('apiUpload', tok, id, '1.1a', 'b.pdf', 'application/pdf', PDF));
  each('ลบไฟล์', 1, () => g.call('apiDeleteFile', tok, id, f));
  assert.ok(rec.waits.every((ms) => ms === 60000), rec.waits.join());
});

test('แนบไฟล์: อีกหน้าจอบันทึกระหว่างที่สร้างไฟล์ใน Drive → ข้อมูลที่เพิ่งบันทึกไม่ถูกเขียนทับ', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('a@example.com', true).token;
  const { id } = g.call('apiCreateApp', tok, 'annual');
  const save = (phone) => g.ctx.apiSaveApp(tok, id, { applicant: { name: 'ก', province: 'ตราด', phone }, answers: {} }, g.ctx.apiGetApp(tok, id).updatedAt);
  save('0811111111');
  const slot = g.ctx.slotFolder_;
  g.ctx.slotFolder_ = (...a) => { save('0822222222'); return slot(...a); };
  g.call('apiUpload', tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  const app = g.call('apiGetApp', tok, id);
  assert.equal(app.data.applicant.phone, '0822222222');
  assert.equal(app.files['1.1a'].length, 1);
});

test('KBS-148 แนบไฟล์: ตรวจนอกล็อกแล้ว แต่ระหว่างสร้างไฟล์ใบสมัครถูกส่งหรือไฟล์ครบจากอีกหน้าจอ → ไม่บันทึก และไฟล์ไปถังขยะ', () => {
  for (const [change, want] of [
    [(C, hit) => { hit.obj.status = C.STATUS_SUBMITTED; }, /ส่งแล้ว/],
    [(C, hit) => { hit.obj.fileCount = C.MAX_FILES_PER_APP; }, /ครบ 100 ไฟล์/],
    [(C, hit) => { hit.obj.status = C.STATUS_DELETED; }, /ถูกลบแล้ว/]
  ]) {
    const g = makeGas({ fakeClock: true }), C = g.ctx;
    g.asOwner(() => C.setup());
    const tok = C.createSession_('a@example.com', true).token;
    const { id } = g.call('apiCreateApp', tok, 'annual');
    C.apiSaveApp(tok, id, { applicant: { name: 'ก', province: 'ตราด' }, answers: {} }, C.apiGetApp(tok, id).updatedAt);
    const up = (n) => C.apiUpload(tok, id, '1.1a', n, 'application/pdf', PDF);
    up('a.pdf');
    const slot = C.slotFolderCached_; // ไฟล์ที่สองใช้โฟลเดอร์ที่จำไว้ ไม่ผ่าน slotFolder_ แล้ว (KBS-149)
    C.slotFolderCached_ = (...a) => { const f = slot(...a), hit = C.findApp_(id); change(C, hit); C.withLock_(() => C.writeApp_(hit.row, hit.obj)); return f; };
    assert.throws(() => up('b.pdf'), (e) => want.test(e.message));
    assert.equal([...g.drive.files.values()].filter((f) => f.blob.name.endsWith('b.pdf') && !f.trashed).length, 0);
    assert.equal(C.filesOf_(id).length, 1);
  }
});

test('KBS-148 หน้าเว็บรู้ว่าช่องไหนไปอยู่โฟลเดอร์รวม และทุกช่องในรายการมีจริง', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const slots = JSON.parse(JSON.stringify(g.ctx.PROFILE_SLOTS));
  for (const a of Object.values(g.ctx.QA_AWARDS)) for (const k of slots[a.code] || []) assert.ok(g.ctx.slotInfo_(a, k), a.code + ' ' + k);
});

test('ระบบเจ้าหน้าที่: มอบหมายและบันทึกคะแนน เปิดไฟล์ Sheet ไม่เกินครั้งเดียวต่อการถือล็อก · ขอรหัสรอล็อกแค่ 10 วินาที', async () => {
  const g = await makeStaffGas({ fakeClock: true });
  const seed = seedState({ n: 40, seed: 2570, endDay: '2026-12-18' });
  g.importState(JSON.parse(JSON.stringify(seed.state)));
  g.clock.offset = Date.parse('2026-12-18T12:00:00+07:00') - Date.now();
  const rec = watch(g);
  const login = (email) => {
    g.call('apiRequestCode', email);
    const code = /\b(\d{6})\b/.exec(g.mails.filter((m) => m.to === email).pop().body)[1];
    g.clock.advance(61 * 1000);
    return g.call('apiVerifyCode', email, code).token;
  };
  const admin = login('admin@example.com');
  assert.deepEqual(rec.waits, [10000, 60000], 'ขอรหัส · ยืนยันรหัส');
  const reviewer = login('reviewer@example.com');
  const once = (name, fn) => {
    rec.parts.length = 0;
    const r = fn();
    assert.ok(rec.parts.length, name + ': ต้องถือล็อก');
    assert.ok(rec.parts.every((p) => p.opens <= 1 && p.settings === 0), name + ' ' + JSON.stringify(rec.parts));
    return r;
  };
  const app = seed.manifest.find((m) => m.status === 'submitted' && m.award === 'A');
  once('มอบหมาย', () => g.call('apiAssign', admin, [{ id: app.id, from: '' }], 'reviewer@example.com', ''));
  const open = g.call('apiReviewOpen', reviewer, app.id);
  const item = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).find((i) => i.type === 'level');
  once('บันทึกคะแนน', () => g.call('apiReviewSave', reviewer, app.id, { items: { [item.id]: { level: item.levels[0].id, score: item.levels[0].hi, note: 'ทดสอบ' } } }, open.review.updatedAt));
});

test('KBS-110: บันทึกอัตโนมัติและตรวจพื้นที่ก่อนแนบไฟล์ อ่านแท็บไฟล์แนบนอกล็อก (แท็บยาวหลายพันแถว อ่านในล็อกทำให้ทุกคนรอ)', () => {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('a@example.com', true).token;
  const FILES = g.ctx.SHEET_FILES;
  const { SpreadsheetApp: S, LockService: L } = g.ctx, open = S.openById, getLock = L.getScriptLock;
  let inLock = false, reads = [];
  S.openById = (id) => {
    const ss = open(id);
    return new Proxy(ss, { get: (t, k) => (k !== 'getSheetByName' ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : (n) => {
      const sh = t.getSheetByName(n);
      if (!sh || n !== FILES) return sh;
      return new Proxy(sh, { get: (s, m) => (m === 'getRange' ? (...a) => { if (inLock) reads.push(a.join(',')); return s.getRange(...a); } : (typeof s[m] === 'function' ? s[m].bind(s) : s[m])) });
    }) });
  };
  L.getScriptLock = () => {
    const l = getLock();
    return { tryLock: (ms) => (inLock = l.tryLock(ms)), releaseLock: () => { inLock = false; l.releaseLock(); } };
  };
  const { id } = g.call('apiCreateApp', tok, 'annual');
  const base = g.call('apiGetApp', tok, id).updatedAt;
  const saved = g.call('apiSaveApp', tok, id, { applicant: { name: 'ก', province: 'ตราด' }, answers: {} }, base);
  g.call('apiUpload', tok, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  reads = [];
  g.call('apiSaveApp', tok, id, { applicant: { name: 'ข', province: 'ตราด' }, answers: {} }, saved.updatedAt);
  assert.deepEqual(reads, [], 'บันทึก: ไม่อ่านแท็บไฟล์แนบในล็อก');
  g.call('apiUpload', tok, id, '1.1a', 'b.pdf', 'application/pdf', PDF);
  assert.deepEqual(reads, [], 'แนบไฟล์: ไม่อ่านแท็บไฟล์แนบในล็อก (เขียนต่อท้ายด้วย appendRow ได้)');
  // ผลสรุปยังนับไฟล์ที่แนบแล้ว
  assert.equal(Object.values(g.call('apiGetApp', tok, id).files).flat().length, 2);
});
