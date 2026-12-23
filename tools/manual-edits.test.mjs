// KBS-88 มีคนลบโฟลเดอร์ใน Drive หรือแก้แท็บใน Sheet ด้วยมือ → ระบบต้องหยุดและบอกวิธีแก้ ไม่ใช่ทำงานต่อจนข้อมูลผู้สมัครหาย
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const AP = { productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี', phone: '0811111111' };
const ANS = { '2.1': { pct: '96' } };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const IN_TRASH = /โฟลเดอร์เก็บไฟล์ของระบบถูกลบ.*แจ้งผู้ดูแลระบบ/;

/** แอปผู้สมัครที่มีคำขอ 1 รายการ (บันทึกแล้ว) · opts ส่งต่อให้ makeGas */
function setup(opts = {}) {
  const g = makeGas({ fakeClock: true, ...opts });
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('real@example.com', true).token;
  const { id } = g.call('apiCreateApp', tok, 'annual');
  const open = () => g.call('apiGetApp', tok, id);
  const save = (ap = AP) => g.call('apiSaveApp', tok, id, { applicant: ap, answers: ANS }, open().updatedAt);
  const upload = (slot = '1.1a', name = 'a.pdf') => g.call('apiUpload', tok, id, slot, name, 'application/pdf', PDF).file.id;
  save();
  const root = () => g.drive.folders.get(g.props.get('ROOT_FOLDER_ID'));
  const drive = () => JSON.stringify([...g.drive.folders.values(), ...g.drive.files.values()].map((x) => [x.id, x.name, x.parent, x.trashed]));
  const tabs = () => JSON.stringify(g.exportState().sheets);
  return { g, tok, id, open, save, upload, root, drive, tabs };
}
/** โฟลเดอร์ของไฟล์ ไล่จากหมวดขึ้นไปถึงโฟลเดอร์หลัก: [หมวด, คำขอ, สถานประกอบการ, จังหวัด, เขต, โฟลเดอร์หลัก] */
function foldersOf(g, fileId) {
  const out = [];
  for (let f = g.drive.folders.get(g.drive.files.get(fileId).parent); f; f = g.drive.folders.get(f.parent)) out.push(f);
  return out;
}

/* ---------------- โฟลเดอร์ใน Drive ---------------- */

test('Google จำลองเหมือน Drive จริง: ของข้างในไปถังขยะตามโฟลเดอร์ · ของที่สร้างทีหลังไม่ขึ้นว่าอยู่ในถังขยะ · กู้โฟลเดอร์แล้วของเดิมกลับมา', () => {
  // ลองกับ Google Drive จริงเมื่อ 20 ธ.ค. 69: สร้างไฟล์ในโฟลเดอร์ที่ลบไปแล้วสำเร็จ ไม่มีข้อผิดพลาด และไฟล์ใหม่ trashed = false
  const g = makeGas();
  const D = g.ctx.DriveApp;
  const top = D.createFolder('หลัก'), sub = top.createFolder('ลูก');
  const blob = { name: 'a.pdf', mime: 'application/pdf', length: 1 };
  const old = sub.createFile(blob), gone = sub.createFile(blob);
  gone.setTrashed(true);
  top.setTrashed(true);
  assert.deepEqual([top, sub, old, gone].map((x) => x.isTrashed()), [true, true, true, true]);
  const late = sub.createFile(blob), lateSub = top.createFolder('ลูกใหม่');
  assert.deepEqual([late, lateSub].map((x) => x.isTrashed()), [false, false]);
  top.setTrashed(false);
  assert.deepEqual([top, sub, old, gone].map((x) => x.isTrashed()), [false, false, false, true], 'ไฟล์ที่ลบเองก่อนหน้าไม่กลับมา');
});

test('โฟลเดอร์หลักอยู่ในถังขยะ → ไม่รับไฟล์ ทั้งคำขอใหม่และคำขอที่มีโฟลเดอร์แล้ว · กู้คืนแล้วแนบต่อได้', () => {
  const { g, tok, upload, open, root, drive, tabs } = setup();
  // คำขอที่ยังไม่มีโฟลเดอร์
  root().setTrashed(true);
  let before = [drive(), tabs()];
  throws(() => upload(), IN_TRASH);
  assert.deepEqual([drive(), tabs()], before, 'ไม่สร้างโฟลเดอร์หรือไฟล์ ไม่เขียน Sheet');
  root().setTrashed(false);
  const a = upload();
  // คำขอที่มีโฟลเดอร์แล้ว
  root().setTrashed(true);
  before = [drive(), tabs()];
  throws(() => upload('1.2a', 'b.pdf'), IN_TRASH);
  assert.deepEqual([drive(), tabs()], before);
  assert.equal(g.lockState.busy, false);
  // ข้อมูลที่กรอกยังเปิดและบันทึกได้ระหว่างรอผู้ดูแล
  assert.equal(open().data.applicant.name, AP.name);
  root().setTrashed(false);
  const b = upload('1.2a', 'b.pdf');
  assert.ok([a, b].every((id) => foldersOf(g, id).every((f) => !f.trashed)));
  assert.equal(g.call('apiGetApp', tok, open().id).files['1.1a'].length, 1);
});

test('โฟลเดอร์เขต จังหวัด สถานประกอบการ หรือคำขออยู่ในถังขยะ → ไม่รับไฟล์เข้าคำขอนั้น · โฟลเดอร์หมวดถูกลบ → สร้างใหม่ให้', () => {
  const { g, upload, drive } = setup();
  const first = upload();
  const [section, app, est, prov, region] = foldersOf(g, first);
  for (const f of [app, est, prov, region]) {
    f.setTrashed(true);
    const before = drive();
    throws(() => upload('1.2a', 'b.pdf'), IN_TRASH);
    assert.equal(drive(), before, f.name);
    f.setTrashed(false);
  }
  section.setTrashed(true);
  const again = foldersOf(g, upload('1.1a', 'c.pdf'));
  assert.equal(again[0].name, section.name);
  assert.notEqual(again[0].id, section.id);
  assert.ok(again.every((f) => !f.trashed));
});

test('เปลี่ยนชื่อสถานประกอบการขณะโฟลเดอร์คำขออยู่ในถังขยะ → บันทึกได้ และไม่ย้ายโฟลเดอร์ที่ถูกลบ', () => {
  const { g, upload, save, open, drive } = setup();
  const [, app] = foldersOf(g, upload());
  app.setTrashed(true);
  const before = drive();
  save({ ...AP, name: 'ชื่อใหม่' });
  assert.equal(open().data.applicant.name, 'ชื่อใหม่');
  assert.equal(drive(), before);
});

/* ---------------- คอลัมน์ใน Sheet ---------------- */

test('แทรก ลบ หรือสลับคอลัมน์ในแท็บ "ใบสมัคร" → หยุดทุกขั้นตอนก่อนอ่านหรือเขียน บอกแท็บและคอลัมน์ · แก้กลับแล้วใช้ต่อได้', () => {
  const { g, tok, id, open, upload, drive, tabs } = setup();
  const fileId = upload();
  const rows = g.sheets.get('ใบสมัคร').rows, n = g.ctx.APP_COLS.length;
  const good = JSON.parse(JSON.stringify(rows)), base = open().updatedAt;
  const data = { applicant: AP, answers: ANS };
  const restore = () => { rows.splice(0, rows.length, ...JSON.parse(JSON.stringify(good))); };
  const stopped = (col, what) => {
    const before = [drive(), tabs()];
    const re = new RegExp('แจ้งผู้ดูแลระบบ.*แท็บ "ใบสมัคร" คอลัมน์ที่ ' + col + ' ');
    for (const fn of [
      () => g.call('apiLogin', tok), () => g.call('apiGetApp', tok, id), () => g.call('apiCreateApp', tok, 'best'),
      () => g.call('apiSaveApp', tok, id, data, base), () => g.call('apiSubmit', tok, id, { ...data, consent: true }, base),
      () => g.call('apiUpload', tok, id, '1.1a', 'b.pdf', 'application/pdf', PDF), () => g.call('apiDeleteFile', tok, id, fileId)
    ]) throws(fn, re);
    assert.deepEqual([drive(), tabs()], before, what);
    restore();
  };
  for (let c = 1; c <= n; c++) {
    g.sheets.get('ใบสมัคร').insertColumnBefore(c);
    stopped(c, 'แทรกคอลัมน์ว่างที่ ' + c);
    g.sheets.get('ใบสมัคร').insertColumnBefore(c);
    rows[0][c - 1] = 'หมายเหตุของทีม';
    stopped(c, 'แทรกคอลัมน์ที่มีหัวที่ ' + c);
    rows.forEach((r) => r.splice(c - 1, 1));
    stopped(c, 'ลบคอลัมน์ที่ ' + c);
  }
  rows.forEach((r) => { [r[8], r[12]] = [r[12], r[8]]; });
  stopped(9, 'สลับคอลัมน์');
  assert.equal(open().data.applicant.name, AP.name);
  assert.equal(g.call('apiLogin', tok).apps.length, 1);
});

test('แท็บ "ไฟล์แนบ" คอลัมน์เลื่อน → ไม่เปิดคำขอ ไม่บันทึก ไม่สร้างไฟล์ใน Drive', () => {
  const { g, tok, id, open, upload, drive, tabs } = setup();
  const fileId = upload(), base = open().updatedAt;
  for (let c = 1; c <= g.ctx.FILE_COLS.length; c++) {
    g.sheets.get('ไฟล์แนบ').insertColumnBefore(c);
    const before = [drive(), tabs()];
    const re = new RegExp('แท็บ "ไฟล์แนบ" คอลัมน์ที่ ' + c + ' ');
    throws(() => open(), re);
    throws(() => g.call('apiSaveApp', tok, id, { applicant: AP, answers: ANS }, base), re);
    throws(() => upload(), re);
    throws(() => g.call('apiDeleteFile', tok, id, fileId), re);
    assert.deepEqual([drive(), tabs()], before);
    g.sheets.get('ไฟล์แนบ').rows.forEach((r) => r.splice(c - 1, 1));
  }
  assert.equal(open().files['1.1a'].length, 1);
});

test('เปลี่ยนแค่ชื่อหัวคอลัมน์ หรือเพิ่มคอลัมน์ต่อท้าย → ระบบทำงานต่อ (ตำแหน่งข้อมูลไม่เปลี่ยน)', () => {
  const { g, open, save, upload } = setup();
  const head = g.sheets.get('ใบสมัคร').rows[0];
  head[head.indexOf('โทรศัพท์')] = 'เบอร์โทร';
  head.push('หมายเหตุของทีม');
  g.sheets.get('ไฟล์แนบ').rows[0].push('ตรวจแล้ว');
  save({ ...AP, phone: '0822222222' });
  upload();
  assert.equal(open().data.applicant.phone, '0822222222');
  assert.equal(open().files['1.1a'].length, 1);
});

test('ข้อมูลคำขอในเซลล์ JSON ถูกแก้จนอ่านไม่ได้ → บอกผู้สมัคร ไม่แสดงฟอร์มว่างให้กรอกทับ', () => {
  const { g, id, open } = setup();
  const sh = g.sheets.get('ใบสมัคร'), c = sh.rows[0].indexOf('ข้อมูลทั้งหมด (JSON)'), good = sh.rows[1][c];
  for (const bad of ['', '{"applicant":{"name":"ก', 'ลองพิมพ์', '5', 'null', '[]']) {
    sh.rows[1][c] = bad;
    throws(() => open(), new RegExp('เปิดใบสมัคร ' + id + ' ไม่ได้.*แจ้งผู้ดูแลระบบ'));
    assert.equal(sh.rows[1][c], bad, 'ไม่เขียนทับ');
  }
  sh.rows[1][c] = good;
  assert.equal(open().data.applicant.name, AP.name);
});

/** ระบบเจ้าหน้าที่พร้อมข้อมูลปลอม และคำขอ 1 รายการที่กรรมการเปิดได้ */
async function staff() {
  const { state, manifest } = seedState({ n: 12, seed: 88, endDay: '2026-12-18' });
  const g = await makeStaffGas({ fakeClock: true, activeUser: 'owner@example.com', effectiveUser: 'owner@example.com' });
  g.importState(state);
  g.clock.offset = Date.parse('2026-12-18T12:00:00+07:00') - Date.now();
  const login = (email) => {
    g.call('apiRequestCode', email);
    const code = /\b(\d{6})\b/.exec(g.mails.filter((m) => m.to === email).pop().body)[1];
    return g.call('apiVerifyCode', email, code).token;
  };
  const admin = login('admin@example.com'), reviewer = login('reviewer@example.com');
  const id = manifest.find((m) => m.status === 'submitted' && m.award === 'A').id;
  g.call('apiAssign', admin, [{ id, from: '' }], 'reviewer@example.com', '');
  return { g, admin, reviewer, id, open: () => g.call('apiReviewOpen', reviewer, id) };
}

test('ระบบเจ้าหน้าที่: คอลัมน์ของ "ใบสมัคร" หรือ "ไฟล์แนบ" เลื่อน → หน้าที่อ่านแท็บนั้นหยุดและบอกคอลัมน์ ไม่แสดงข้อมูลผิดช่อง', async () => {
  const { g, admin, id, open } = await staff();
  const pages = {
    'มอบหมายงาน': () => g.call('apiAssignList', admin),
    'ภาพรวมการรับสมัคร': () => g.call('apiIntakeDashboard', admin, { refresh: true }),
    'ติดตามการให้คะแนน': () => g.call('apiProgressDashboard', admin, { refresh: true }),
    'สถิติรายข้อ': () => g.call('apiItemStats', admin),
    'ให้คะแนน': open
  };
  const each = (fn) => { g.clock.advance(11000); Object.values(pages).forEach(fn); }; // เกิน 10 วินาที = กดรีเฟรชแล้วคำนวณใหม่
  each((page) => page());
  const apps = g.sheets.get('ใบสมัคร'), files = g.sheets.get('ไฟล์แนบ');
  apps.insertColumnBefore(10);
  each((page) => throws(page, /แจ้งผู้ดูแลระบบ.*แท็บ "ใบสมัคร" คอลัมน์ที่ 10 ควรเป็น "ชื่อภาษาอังกฤษ"/));
  apps.rows.forEach((r) => r.splice(9, 1));
  files.insertColumnBefore(3);
  g.clock.advance(11000);
  for (const name of ['ภาพรวมการรับสมัคร', 'ให้คะแนน']) throws(pages[name], /แท็บ "ไฟล์แนบ" คอลัมน์ที่ 3 ควรเป็น "ช่องไฟล์"/);
  files.rows.forEach((r) => r.splice(2, 1));
  each((page) => page());
  assert.equal(open().app.id, id);
});

test('ระบบเจ้าหน้าที่: ข้อมูลคำขออ่านไม่ได้ → บอกกรรมการ ไม่แสดงคำตอบว่างให้ให้คะแนน', async () => {
  const { g, id, open } = await staff();
  open();
  const { rows } = g.sheets.get('ใบสมัคร'), c = rows[0].indexOf('ข้อมูลทั้งหมด (JSON)');
  rows.find((r) => r[0] === id)[c] = '{"applicant":{"name":"ก';
  throws(open, new RegExp('อ่านข้อมูลของคำขอ ' + id + ' ไม่ได้.*แจ้งผู้ดูแลระบบ'));
});

test('กรรมการขอเอกสารทันทีหลังคอลัมน์ของแท็บ "ขอเอกสารเพิ่ม" เลื่อน (ก่อนครบรอบตรวจ 5 นาที) → ไม่บันทึกผิดช่อง ไม่ส่งอีเมลหาผู้สมัคร', async () => {
  const { g, reviewer, id, open } = await staff();
  const req = { items: ['1.2'], message: 'ขอเอกสารเพิ่ม', due: '2026-12-25' }, base = open().review.updatedAt;
  const rows = g.sheets.get('ขอเอกสารเพิ่ม').rows, n = g.ctx.DOC_REQ_COLS.length, mails = g.mails.length;
  const each = (fn) => {
    for (let c = 1; c <= n; c++) {
      g.sheets.get('ขอเอกสารเพิ่ม').insertColumnBefore(c);
      const before = JSON.stringify(g.exportState().sheets);
      throws(fn, new RegExp('แท็บ "ขอเอกสารเพิ่ม" คอลัมน์ที่ ' + c + ' '));
      assert.equal(JSON.stringify(g.exportState().sheets), before);
      rows.forEach((r) => r.splice(c - 1, 1));
    }
  };
  each(() => g.call('apiDocRequest', reviewer, id, req, base));
  assert.equal(g.mails.length, mails);
  const st = g.call('apiDocRequest', reviewer, id, req, base).state;
  assert.equal(g.mails.length, mails + 1);
  each(() => g.call('apiDocRequestCancel', reviewer, id, 'ขอผิดข้อ', st.review.updatedAt));
  g.call('apiDocRequestCancel', reviewer, id, 'ขอผิดข้อ', st.review.updatedAt);
  assert.equal(rows[1][n - 1], 'ยกเลิก');
});

test('ผู้สมัครส่งเอกสารเพิ่มกลับขณะคอลัมน์ของแท็บการให้คะแนนเลื่อน → หยุดก่อนเขียนผิดช่อง · ยังเปิดดูคำขอได้ · แก้กลับแล้วส่งได้', async () => {
  const { g: s, reviewer, id, open } = await staff();
  s.call('apiDocRequest', reviewer, id, { items: ['1.2'], message: 'ขอเอกสารเพิ่ม', due: '2026-12-25' }, open().review.updatedAt);
  const g = makeGas({ fakeClock: true });
  g.importState(s.exportState());
  g.clock.offset = s.clock.offset + 60000;
  const tok = g.ctx.createSession_(String(g.ctx.findApp_(id).obj.email), true).token;
  const slot = g.ctx.QA_AWARDS.annual.sections.flatMap((x) => x.items).find((it) => it.id === '1.2').files[0].key;
  const upload = () => g.call('apiUpload', tok, id, slot, 'extra.pdf', 'application/pdf', PDF).file.id;
  const fileId = upload();
  const snap = () => JSON.stringify(g.exportState().sheets);
  const C = g.ctx;
  for (const [name, cols] of [['การให้คะแนน', C.REVIEW_COLS], ['ขอเอกสารเพิ่ม', C.DOC_REQ_COLS], ['ประวัติการให้คะแนน', C.REVIEW_LOG_COLS]]) {
    for (let c = 1; c <= cols.length; c++) {
      g.sheets.get(name).insertColumnBefore(c);
      const before = snap(), re = new RegExp('แจ้งผู้ดูแลระบบ.*แท็บ "' + name + '" คอลัมน์ที่ ' + c + ' ');
      for (const fn of [() => g.call('apiDocReturn', tok, id), upload, () => g.call('apiDeleteFile', tok, id, fileId)]) throws(fn, re);
      assert.equal(snap(), before);
      assert.equal(g.call('apiGetApp', tok, id).id, id);
      g.sheets.get(name).rows.forEach((r) => r.splice(c - 1, 1));
    }
  }
  g.call('apiDocReturn', tok, id);
  const docs = g.sheets.get('ขอเอกสารเพิ่ม').rows;
  assert.equal(docs[1][docs[0].indexOf('สถานะ')], 'ส่งกลับแล้ว');
});

test('แถวหัวคอลัมน์ถูกลบ หรือถูกเรียงไปปนกับข้อมูล → หยุดก่อนอ่านหรือเขียน (ไม่งั้นคำขอในแถวแรกหาย) · เอาหัวกลับแล้วใช้ต่อได้', () => {
  const { g, tok, id, open, upload, drive, tabs } = setup();
  g.setSetting('adminEmails', 'admin@example.com');
  upload();
  for (const name of ['ใบสมัคร', 'ไฟล์แนบ']) {
    const { rows } = g.sheets.get(name), head = rows.shift();
    rows[0].forEach((v, i) => { if (v === '') rows[0][i] = '-'; }); // ทุกช่องมีค่า = ดูเหมือนแค่เปลี่ยนชื่อหัวคอลัมน์
    const each = () => {
      const before = [drive(), tabs()];
      for (const fn of [open, upload, () => g.call('apiDeleteFile', tok, id, 'x')]) throws(fn, new RegExp('แจ้งผู้ดูแลระบบ.*แท็บ "' + name + '" ไม่มีแถวหัวคอลัมน์'));
      assert.deepEqual([drive(), tabs()], before);
    };
    each();
    rows.push(head); // เรียงทั้งแท็บรวมแถวหัว
    each();
    rows.pop();
    rows.unshift(head);
  }
  assert.match(g.mails.at(-1).body, /แถวที่ 1 ต้องเป็นหัวคอลัมน์[\s\S]*ประวัติเวอร์ชัน[\s\S]*ตั้งค่าระบบ/);
  assert.equal(open().files['1.1a'].length, 1);
});

test('ลบทุกแถวรวมแถวหัวตอนล้างข้อมูลทดสอบ → ไม่รับคำขอจนกว่าจะกดเมนูตั้งค่า (เดิมคำขอแรกถูกเขียนทับแถวหัวแล้วหาย)', () => {
  const { g, tok } = setup();
  for (const name of ['ใบสมัคร', 'ไฟล์แนบ']) g.sheets.get(name).rows.length = 0;
  g.props.delete('SEQ_A');
  throws(() => g.call('apiCreateApp', tok, 'annual'), /แท็บ "ใบสมัคร" ไม่มีแถวหัวคอลัมน์/);
  g.asOwner(() => g.call('setup'));
  assert.match(g.alerts.at(-1), /ตั้งค่าเรียบร้อย/);
  const { id } = g.call('apiCreateApp', tok, 'annual');
  assert.equal(id, 'QA70-A-0001');
  assert.equal(g.call('apiGetApp', tok, id).id, id);
});

/* ---------------- แท็บถูกลบหรือเปลี่ยนชื่อ ---------------- */

test('แท็บ "ใบสมัคร" หรือ "ไฟล์แนบ" ถูกลบหรือเปลี่ยนชื่อ → ให้แจ้งผู้ดูแล ไม่บอกให้กดตั้งค่าใหม่ · ผู้ดูแลได้อีเมลวิธีแก้ · ใส่แท็บกลับแล้วใช้ต่อได้', () => {
  const { g, open, upload, drive } = setup();
  g.setSetting('adminEmails', 'admin@example.com');
  upload();
  for (const name of ['ใบสมัคร', 'ไฟล์แนบ']) {
    const sh = g.sheets.get(name), before = drive(), n = g.mails.length;
    g.sheets.delete(name);
    for (const fn of [open, upload]) {
      throws(fn, new RegExp('ไม่พบแท็บ "' + name + '".*แจ้งผู้ดูแลระบบ'));
      assert.throws(fn, (e) => !/ตั้งค่าระบบ/.test(e.message));
    }
    assert.equal(drive(), before);
    assert.equal(g.mails.length, n + 1);
    assert.match(g.mails.at(-1).body, /เปลี่ยนชื่อ[\s\S]*กลับ[\s\S]*ประวัติเวอร์ชัน/);
    g.sheets.set(name, sh);
    g.clock.advance(61 * 60000);
    assert.equal(open().files['1.1a'].length, 1);
  }
});

test('กดเมนู "ตั้งค่าระบบ (ครั้งแรก)" ซ้ำขณะแท็บข้อมูลหาย → ไม่สร้างแท็บเปล่าแทน (ผู้สมัครจะไม่เห็นคำขอเดิม หรือเปิดรับเองตามค่าเริ่มต้น)', () => {
  const { g, id, tok } = setup();
  const again = () => { g.asOwner(() => g.call('setup')); return g.alerts.at(-1); };
  const props = JSON.stringify([...g.props]);
  for (const name of ['ใบสมัคร', 'ไฟล์แนบ', 'ตั้งค่า']) {
    const sh = g.sheets.get(name);
    g.sheets.delete(name);
    assert.match(again(), new RegExp('ไม่พบแท็บ "' + name + '"[\\s\\S]*เปลี่ยนชื่อ[\\s\\S]*เพิ่มแท็บเปล่า'));
    assert.equal(g.sheets.has(name), false);
    assert.equal(JSON.stringify([...g.props]), props);
    g.sheets.set(name, sh);
  }
  assert.match(again(), /ตั้งค่าเรียบร้อย/);
  assert.equal(g.call('apiGetApp', tok, id).id, id);
  // ตั้งใจเริ่มใหม่: เพิ่มแท็บเปล่าเองก่อน แล้วเมนูเติมหัวคอลัมน์ให้
  g.sheets.delete('ใบสมัคร');
  g.ctx.ss_().insertSheet('ใบสมัคร');
  assert.match(again(), /ตั้งค่าเรียบร้อย/);
  assert.equal(g.sheets.get('ใบสมัคร').rows[0].length, g.ctx.APP_COLS.length);
});

test('ระบบเจ้าหน้าที่: แท็บของการให้คะแนนหายระหว่างใช้งาน → ไม่สร้างแท็บเปล่าแทน (งานที่มอบหมายจะหายจากทุกหน้า) · ใส่กลับแล้วใช้ต่อได้', async () => {
  const { g, admin, reviewer, id, open } = await staff();
  const pages = [
    () => g.call('apiAssignList', admin), () => g.call('apiMyWork', reviewer), open, () => g.call('setupStaff'),
    () => g.call('apiProgressDashboard', admin, { refresh: true }), () => g.call('apiItemStats', admin), () => g.call('apiProgressExport', admin, {})
  ];
  const names = ['การให้คะแนน', 'ประวัติการให้คะแนน', 'ขอเอกสารเพิ่ม'];
  for (const name of names) {
    const sh = g.sheets.get(name);
    g.clock.advance(11000); // เกิน 10 วินาที = กดรีเฟรชแล้วคำนวณใหม่
    g.sheets.delete(name);
    for (const page of pages) throws(page, new RegExp('ไม่พบแท็บ "' + name + '".*เปลี่ยนชื่อ.*กลับ.*เพิ่มแท็บเปล่า'));
    assert.equal(g.sheets.has(name), false);
    g.sheets.set(name, sh);
    assert.equal(open().app.id, id);
  }
  // ตั้งใจเริ่มใหม่: เพิ่มแท็บเปล่าเอง แล้วระบบเติมหัวคอลัมน์ให้ · ไม่มีข้อมูลค้างเลย = สร้างแท็บให้เหมือนตอนติดตั้ง
  g.sheets.delete('การให้คะแนน');
  g.ctx.staffSs_().insertSheet('การให้คะแนน');
  assert.equal(g.call('apiMyWork', reviewer).items.length, 0);
  for (const name of names) g.sheets.get(name)?.rows.splice(1);
  g.sheets.delete('การให้คะแนน');
  g.call('apiAssignList', admin);
  assert.equal(g.sheets.get('การให้คะแนน').rows.length, 1);
});

test('แท็บ "เจ้าหน้าที่" หาย → เข้าระบบไม่ได้พร้อมวิธีแก้ · setupStaff ไม่สร้างรายชื่อใหม่ที่มีแค่เจ้าของ', async () => {
  const { g, admin } = await staff();
  const sh = g.sheets.get('เจ้าหน้าที่');
  g.sheets.delete('เจ้าหน้าที่');
  throws(() => g.call('apiAssignList', admin), /ไม่พบแท็บ "เจ้าหน้าที่".*เปลี่ยนชื่อ.*กลับ/);
  throws(() => g.call('setupStaff'), /ไม่พบแท็บ "เจ้าหน้าที่".*เปลี่ยนชื่อ.*กลับ.*เพิ่มแท็บเปล่า/);
  assert.equal(g.sheets.has('เจ้าหน้าที่'), false);
  g.sheets.set('เจ้าหน้าที่', sh);
  g.call('apiAssignList', admin);
});

test('คอลัมน์ของแท็บ "การให้คะแนน" เลื่อน → ไม่แสดงหรือส่งออกผลคะแนนผิดช่อง แม้เพิ่งตรวจหัวคอลัมน์ไป', async () => {
  const { g, admin, reviewer, id, open } = await staff();
  const pages = [
    () => g.call('apiMyWork', reviewer), () => g.call('apiProgressDashboard', admin, { refresh: true }), () => g.call('apiProgressExport', admin, {}),
    () => g.call('apiItemStats', admin), () => g.call('apiItemStatsExport', admin)
  ];
  const each = (fn) => { open(); g.clock.advance(11000); pages.forEach(fn); }; // open() = ตรวจหัวคอลัมน์แล้ว จำไว้ 5 นาที
  each((page) => page());
  const sh = g.sheets.get('การให้คะแนน'), out = () => JSON.stringify(['ส่งออกผลคะแนน', 'สถิติรายข้อ 2570'].map((n) => g.sheets.get(n)?.rows));
  const before = out();
  g.clock.advance(11000);
  sh.insertColumnBefore(3);
  pages.forEach((page) => throws(page, /แท็บ "การให้คะแนน" คอลัมน์ที่ 3 ควรเป็น/));
  assert.equal(out(), before);
  sh.rows.forEach((r) => r.splice(2, 1));
  each((page) => page());
  assert.equal(open().app.id, id);
});

/* ---------------- อีเมลแจ้งผู้ดูแล ---------------- */

test('ระบบหยุดเพราะ Sheet/Drive ถูกแก้ → อีเมลบอกผู้ดูแลทันทีพร้อมวิธีแก้ ไม่เกินชั่วโมงละ 1 ฉบับต่อเรื่อง ไม่มีข้อมูลผู้สมัคร', () => {
  const { g, tok, id, open, upload, root } = setup();
  g.setSetting('adminEmails', 'admin1@example.com, admin2@example.com');
  upload();
  const sent = () => g.mails.filter((m) => /ผู้สมัครใช้งานไม่ได้/.test(m.subject));
  const sh = g.sheets.get('ใบสมัคร');
  sh.insertColumnBefore(10);
  for (let i = 0; i < 3; i++) throws(() => open(), /คอลัมน์ที่ 10 /);
  assert.equal(sent().length, 1);
  assert.equal(sent()[0].to, 'admin1@example.com,admin2@example.com');
  assert.match(sent()[0].body, /แท็บ "ใบสมัคร" คอลัมน์ที่ 10 .*[\s\S]*ลบคอลัมน์นั้น[\s\S]*อย่าพิมพ์หัวคอลัมน์ทับ/);
  assert.equal(sent()[0].lockHeld, false, 'ส่งหลังปลดล็อก');
  g.clock.advance(61 * 60000);
  throws(() => g.call('apiLogin', tok), /คอลัมน์ที่ 10 /);
  assert.equal(sent().length, 2, 'ยังไม่แก้ เตือนอีกครั้งหลัง 1 ชั่วโมง');
  sh.rows.forEach((r) => r.splice(9, 1));
  // คนละเรื่อง = คนละฉบับ
  root().setTrashed(true);
  throws(() => upload('1.2a', 'b.pdf'), IN_TRASH);
  throws(() => upload('1.2a', 'b.pdf'), IN_TRASH);
  assert.equal(sent().length, 3);
  assert.match(sent()[2].body, /ถังขยะ[\s\S]*กู้คืน[\s\S]*30 วัน/);
  root().setTrashed(false);
  sh.rows[1][sh.rows[0].indexOf('ข้อมูลทั้งหมด (JSON)')] = 'พัง';
  throws(() => open(), /เปิดใบสมัคร/);
  assert.equal(sent().length, 4);
  assert.match(sent()[3].body, new RegExp(id + '[\\s\\S]*ประวัติเวอร์ชัน'));
  for (const m of sent()) assert.doesNotMatch(m.subject + m.body, /real@example\.com|วิสาหกิจชุมชนทดสอบ|0811111111/);
});

test('ยังไม่ใส่ adminEmails หรือส่งอีเมลไม่ได้ → ผู้สมัครยังเห็นข้อความเดิม · ข้อผิดพลาดทั่วไปไม่ส่งอีเมลหาผู้ดูแล', () => {
  for (const opts of [{}, { mailFails: true }]) {
    const { g, open } = setup(opts);
    if (opts.mailFails) g.setSetting('adminEmails', 'admin@example.com');
    g.sheets.get('ใบสมัคร').insertColumnBefore(3);
    throws(() => open(), /แท็บ "ใบสมัคร" คอลัมน์ที่ 3 /);
    assert.equal(g.mails.length, 0);
  }
  const { g, tok } = setup();
  g.setSetting('adminEmails', 'admin@example.com');
  throws(() => g.call('apiGetApp', tok, 'QA70-A-9999'), /ไม่พบใบสมัคร/);
  assert.equal(g.mails.length, 0);
});

/* ---------------- เลขคำขอหลังล้างข้อมูลทดสอบ ---------------- */

test('ลืมล้างแท็บใดแท็บหนึ่งแล้วเริ่มนับเลขใหม่ → ข้ามเลขที่ยังมีแถวค้าง ผู้สมัครจริงไม่เห็นไฟล์หรือสถานะของคำขอทดสอบ', () => {
  const tabs = { 'ไฟล์แนบ': 0, 'การให้คะแนน': 0, 'ประวัติการให้คะแนน': 3, 'ขอเอกสารเพิ่ม': 0, 'ตรวจประวัติคดี': 0 };
  for (const [name, idCol] of Object.entries(tabs)) {
    const { g, tok, id } = setup();
    assert.equal(id, 'QA70-A-0001');
    const C = g.ctx, cols = { 'ไฟล์แนบ': C.FILE_COLS, 'การให้คะแนน': C.REVIEW_COLS, 'ประวัติการให้คะแนน': C.REVIEW_LOG_COLS, 'ขอเอกสารเพิ่ม': C.DOC_REQ_COLS, 'ตรวจประวัติคดี': C.CASE_COLS }[name];
    const sh = g.sheets.get(name) || C.ss_().insertSheet(name);
    if (!sh.rows.length) sh.appendRow(cols.map((c) => c[1]));
    for (const old of ['QA70-A-0001', 'QA70-A-0002']) sh.rows.push(cols.map((c, i) => (i === idCol ? old : 'x')));
    g.sheets.get('ใบสมัคร').rows.splice(1);
    g.props.delete('SEQ_A');
    const real = g.call('apiCreateApp', tok, 'annual').id;
    assert.equal(real, 'QA70-A-0003', name);
    const got = g.call('apiGetApp', tok, real);
    assert.deepEqual(got.files, {});
    assert.equal(got.review.request, null);
    // ล้างครบทุกแท็บ → เริ่มที่ 0001
    sh.rows.splice(1); g.sheets.get('ใบสมัคร').rows.splice(1); g.props.delete('SEQ_A');
    assert.equal(g.call('apiCreateApp', tok, 'annual').id, 'QA70-A-0001');
  }
});

/* ---------------- เมนูทดสอบระบบ ---------------- */

/** ผลของเมนูทดสอบระบบ (เจ้าของเปิดจาก Sheet) */
const selfTest = (g) => g.asOwner(() => g.call('runSelfTest'));

test('เมนูทดสอบระบบ: โฟลเดอร์หลักในถังขยะ หรือคอลัมน์เลื่อน → ✗ พร้อมวิธีแก้ ไม่สร้างข้อมูลทดสอบ ไม่ส่งอีเมล', () => {
  const { g, root, drive, tabs } = setup();
  g.setSetting('adminEmails', 'admin@example.com');
  g.setSetting('applicantUrl', 'https://script.google.com/macros/s/X/exec');
  const bad = (lines) => lines.filter((l) => l.startsWith('✗'));
  root().setTrashed(true);
  let before = [drive(), tabs()], lines = selfTest(g);
  assert.equal(bad(lines).length, 1, lines.join('\n'));
  assert.match(bad(lines)[0], /^✗ โฟลเดอร์เก็บไฟล์ — .*ถังขยะ.*กู้คืน.*30 วัน/);
  assert.ok(lines.some((l) => /^– ข้ามการทดสอบสร้างคำขอ.*✗/.test(l)));
  assert.deepEqual([drive(), tabs()], before);
  root().setTrashed(false);

  g.sheets.get('ใบสมัคร').insertColumnBefore(4);
  before = [drive(), tabs()]; lines = selfTest(g);
  assert.match(bad(lines)[0], /^✗ แท็บใน Sheet ครบ — .*แท็บ "ใบสมัคร" คอลัมน์ที่ 4 ควรเป็น "อีเมล".*ลบคอลัมน์นั้น/);
  assert.deepEqual([drive(), tabs()], before);
  g.sheets.get('ใบสมัคร').rows.forEach((r) => r.splice(3, 1));

  lines = selfTest(g);
  assert.deepEqual(lines.filter((l) => !l.startsWith('✓')), [], lines.join('\n'));
  assert.ok(lines.some((l) => /ถังขยะ/.test(l)), 'ลองแนบไฟล์เข้าโฟลเดอร์ที่ถูกลบบน Drive จริงด้วย');
  assert.equal(g.mails.length, 0);
});
