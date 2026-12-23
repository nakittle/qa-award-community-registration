// KBS-131 ผู้สมัครลบแบบร่างของตัวเอง พร้อมโฟลเดอร์ไฟล์แนบใน Drive
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี', phone: '0811111111', chairman: 'ประธานทดสอบ' };
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const C = g.ctx;
  const login = (email) => C.createSession_(email, true).token;
  const tok = login('owner@example.com');
  const create = (t = tok, award = 'annual', place = PLACE) => {
    const { id } = C.apiCreateApp(t, award, C.TERMS_VERSION);
    C.apiSaveApp(t, id, { applicant: place, answers: {} }, C.apiGetApp(t, id).updatedAt);
    return id;
  };
  const upload = (id, slot = '1.1a', t = tok) => C.apiUpload(t, id, slot, slot + '.pdf', 'application/pdf', PDF).file.id;
  const row = (id) => g.sheets.get('ใบสมัคร').objects().find((r) => r['เลขคำขอ'] === id);
  const files = (id) => g.sheets.get('ไฟล์แนบ').objects().filter((r) => r['เลขคำขอ'] === id);
  const folderOf = (id) => g.drive.folders.get(/folders\/([\w-]+)/.exec(row(id)['โฟลเดอร์ไฟล์'])[1]);
  const ids = (t = tok) => [...C.apiLogin(t).apps].map((a) => a.id);
  return { g, C, tok, login, create, upload, row, files, folderOf, ids };
}

test('KBS-131 ลบแบบร่าง: หายจากรายการ ข้อมูลที่กรอกถูกล้าง โฟลเดอร์และไฟล์ทั้งหมดไปถังขยะ', () => {
  const { g, C, tok, create, upload, row, files, folderOf, ids } = setup();
  const id = create();
  const a = upload(id), b = upload(id, '4.1a'); // 4.1a = ประวัติ อยู่ในโฟลเดอร์รวมของสถานประกอบการ
  const folder = folderOf(id), est = g.drive.folders.get(folder.parent);
  C.apiDeleteApp(tok, id);
  assert.deepEqual(ids(), []);
  assert.ok(folder.trashed, 'โฟลเดอร์คำขอ');
  assert.ok(g.drive.files.get(a).trashed, 'ไฟล์ในโฟลเดอร์คำขอ');
  assert.ok(g.drive.files.get(b).trashed, 'ไฟล์ประวัติในโฟลเดอร์รวม');
  assert.ok(est.trashed, 'โฟลเดอร์สถานประกอบการที่ไม่เหลือคำขออื่น');
  assert.equal(g.drive.folders.get(est.parent).trashed, false, 'โฟลเดอร์จังหวัดยังอยู่');
  const r = row(id);
  assert.equal(r['สถานะ'], 'ลบแล้ว');
  assert.equal(r['อีเมล'], 'owner@example.com');
  for (const k of ['ชื่อสถานประกอบการ', 'ประธาน/ผู้รับอนุญาต', 'จังหวัด', 'โทรศัพท์', 'โฟลเดอร์ไฟล์', 'ข้อมูลทั้งหมด (JSON)']) assert.equal(r[k], '', k);
  assert.ok(files(id).every((f) => f['สถานะ'] === 'ลบแล้ว'));
  assert.equal(g.lockState.busy, false);
});

test('KBS-131 ลบแบบร่างที่ยังไม่เคยแนบไฟล์', () => {
  const { C, tok, create, row, ids } = setup();
  const id = create();
  C.apiDeleteApp(tok, id);
  assert.deepEqual(ids(), []);
  assert.equal(row(id)['สถานะ'], 'ลบแล้ว');
});

test('KBS-131 ลบใบหนึ่งไม่กระทบใบอื่นของสถานประกอบการเดียวกัน', () => {
  const { g, C, tok, login, create, upload, folderOf, ids, row, files } = setup();
  const id = create(), keep = create(tok, 'product');
  const other = login('other@example.com'), theirs = create(other);
  const gone = [upload(id), upload(id, '4.1a')];
  const stay = [upload(keep, '3.5a'), upload(theirs, '1.1a', other), upload(theirs, '4.1a', other)];
  const before = JSON.stringify([row(keep), row(theirs), files(keep), files(theirs)]);
  C.apiDeleteApp(tok, id);
  assert.deepEqual(ids(), [keep]);
  assert.deepEqual(ids(other), [theirs]);
  assert.ok(gone.every((f) => g.drive.files.get(f).trashed));
  assert.ok(stay.every((f) => !g.drive.files.get(f).trashed));
  assert.equal(folderOf(keep).trashed, false);
  assert.equal(g.drive.folders.get(folderOf(keep).parent).trashed, false, 'โฟลเดอร์สถานประกอบการยังมีคำขออื่น');
  assert.equal(JSON.stringify([row(keep), row(theirs), files(keep), files(theirs)]), before);
  upload(keep, '3.6a'); // ยังแนบไฟล์ต่อได้
});

test('KBS-131 ลบได้เฉพาะเจ้าของ และเฉพาะร่างที่ไม่เคยส่ง', () => {
  const { g, C, tok, login, create, upload, row, folderOf } = setup();
  const id = create();
  const f = upload(id);
  throws(() => C.apiDeleteApp(login('other@example.com'), id), /ไม่พบใบสมัคร/);
  throws(() => C.apiDeleteApp('', id), /หมดเวลาเข้าระบบ/);
  throws(() => C.apiDeleteApp(tok, 'QA70-A-9999'), /ไม่พบใบสมัคร/);
  const sh = g.sheets.get('ใบสมัคร'), head = sh.rows[0];
  const set = (k, v) => { sh.rows[1][head.indexOf(k)] = v; };
  set('สถานะ', 'ส่งแล้ว'); set('ส่งเมื่อ', '2026-12-23T10:00:00.000');
  throws(() => C.apiDeleteApp(tok, id), /ส่งแล้ว.*ลบไม่ได้/);
  set('สถานะ', 'ร่าง'); // ผู้ดูแลเปิดกลับมาให้แก้ อาจมีผลการพิจารณาผูกอยู่
  throws(() => C.apiDeleteApp(tok, id), /เคยส่งแล้ว.*ผู้ดูแล/);
  assert.equal(row(id)['ชื่อสถานประกอบการ'], PLACE.name);
  assert.equal(folderOf(id).trashed, false);
  assert.equal(g.drive.files.get(f).trashed, false);
});

test('KBS-131 ลบแล้วใช้ต่อจากหน้าจออื่นไม่ได้ และบอกว่าถูกลบแล้ว', () => {
  const { g, C, tok, create, upload } = setup();
  const id = create();
  const v = C.apiGetApp(tok, id).updatedAt;
  const f = upload(id);
  C.apiDeleteApp(tok, id);
  const re = /ใบสมัครนี้ถูกลบแล้ว/;
  throws(() => C.apiGetApp(tok, id), re);
  throws(() => C.apiSaveApp(tok, id, { applicant: PLACE, answers: {} }, v), re);
  throws(() => C.apiSubmit(tok, id, { applicant: PLACE, answers: {}, consent: true }, v), re);
  throws(() => upload(id), re);
  throws(() => C.apiGetFile(tok, id, f), re);
  throws(() => C.apiDeleteFile(tok, id, f), re);
  throws(() => C.apiDeleteApp(tok, id), re);
  assert.equal(g.mails.length, 0, 'ไม่แจ้งผู้ดูแล');
});

test('KBS-131 ลบขณะอีกหน้าจอกำลังแนบไฟล์: บอกว่าถูกลบแล้ว ไม่มีไฟล์ค้าง ไม่เตือนผู้ดูแลว่าโฟลเดอร์ถูกลบ', () => {
  const { g, C, tok, create, upload } = setup();
  g.sheets.get('ตั้งค่า').rows.find((r) => r[0] === 'adminEmails')[1] = 'admin@example.com';
  const id = create();
  upload(id);
  const real = C.slotFolderCached_; // ไฟล์ที่สองใช้โฟลเดอร์ที่จำไว้ (KBS-149): โฟลเดอร์นั้นอยู่ในถังขยะแล้วต้องไม่ถูกใช้
  C.slotFolderCached_ = (...a) => { C.slotFolderCached_ = real; C.apiDeleteApp(tok, id); return real(...a); };
  throws(() => upload(id), /ใบสมัครนี้ถูกลบแล้ว/);
  C.slotFolderCached_ = real;
  assert.ok([...g.drive.files.values()].every((f) => f.trashed));
  assert.equal(g.mails.length, 0);
});

test('KBS-131 มีคนเรียงแท็บระหว่างลบ: ล้างแถวของใบที่ลบ ไม่ทับใบอื่น', () => {
  const { g, C, tok, create, upload, row, ids } = setup();
  const id = create(), keep = create();
  upload(id);
  const sh = g.sheets.get('ใบสมัคร'), real = C.trashAppFiles_;
  C.trashAppFiles_ = (...a) => { const r = real(...a); sh.rows = [sh.rows[0], ...sh.rows.slice(1).reverse()]; return r; };
  C.apiDeleteApp(tok, id);
  assert.deepEqual(ids(), [keep]);
  assert.equal(row(keep)['ชื่อสถานประกอบการ'], PLACE.name);
  assert.equal(row(id)['ชื่อสถานประกอบการ'], '');
});

test('KBS-131 ล้างแถวไม่สำเร็จหลังไฟล์ไปถังขยะแล้ว: ผู้สมัครไม่เห็นใบนี้อีก และมีเลขคำขอใน log', () => {
  const { g, C, tok, create, upload, ids } = setup();
  const id = create();
  upload(id);
  const real = C.markAllFilesDeleted_, logs = [], err = C.console.error;
  C.markAllFilesDeleted_ = () => { throw new Error('Service Spreadsheets failed'); };
  C.console.error = (m) => logs.push(m);
  try { C.apiDeleteApp(tok, id); } finally { C.markAllFilesDeleted_ = real; C.console.error = err; }
  assert.deepEqual(ids(), []);
  assert.match(logs.join(), new RegExp('delete-app.*' + id));
  assert.equal(g.lockState.busy, false);
});

test('KBS-131 Drive ขัดข้อง: บอกว่าลบไม่สำเร็จ แบบร่างและไฟล์อยู่ครบ แล้วลบใหม่ได้', () => {
  const { g, C, tok, create, upload, row, files, folderOf, ids } = setup();
  const id = create();
  const a = upload(id), b = upload(id, '4.1a');
  const folder = folderOf(id), real = folder.setTrashed;
  const before = JSON.stringify([row(id), files(id)]);
  folder.setTrashed = () => { throw new Error('Service error: Drive'); };
  throws(() => C.apiDeleteApp(tok, id), /ลบใบสมัครไม่สำเร็จ.*ยังอยู่ครบ/);
  folder.setTrashed = real;
  assert.deepEqual(ids(), [id]);
  assert.equal(JSON.stringify([row(id), files(id)]), before);
  assert.ok([a, b].every((f) => !g.drive.files.get(f).trashed), 'ไฟล์ที่ย้ายไปแล้วต้องกู้คืน');
  C.apiGetApp(tok, id);
  C.apiDeleteApp(tok, id);
  assert.ok([a, b].every((f) => g.drive.files.get(f).trashed));
});

test('KBS-131 ผู้ดูแลลบโฟลเดอร์หรือไฟล์ใน Drive ไปก่อนแล้ว ยังลบแบบร่างได้', () => {
  const { g, C, tok, create, upload, folderOf, ids } = setup();
  const id = create();
  upload(id);
  const b = upload(id, '4.1a');
  g.drive.folders.delete(folderOf(id).id);
  g.drive.files.delete(b);
  C.apiDeleteApp(tok, id);
  assert.deepEqual(ids(), []);
});

test('KBS-131 ช่องโฟลเดอร์ในแท็บชี้ไปโฟลเดอร์อื่น: ลบเฉพาะไฟล์ของคำขอนี้ ไม่ลบโฟลเดอร์นั้น', () => {
  const { g, C, tok, create, upload, folderOf } = setup();
  const id = create();
  const a = upload(id), mine = folderOf(id);
  const root = [...g.drive.folders.values()].find((f) => !f.parent && f !== mine) || g.drive.folders.get(g.props.get('ROOT_FOLDER_ID'));
  const sh = g.sheets.get('ใบสมัคร');
  sh.rows[1][sh.rows[0].indexOf('โฟลเดอร์ไฟล์')] = root.getUrl();
  C.apiDeleteApp(tok, id);
  assert.equal(root.trashed, false);
  assert.ok(g.drive.files.get(a).trashed);
});

test('KBS-131 เลขเดิมไม่ถูกใช้ซ้ำ · พื้นที่ของไฟล์ที่ลบยังนับในเพดานของอีเมล · ลบได้ไม่เกินเพดาน', () => {
  const { C, tok, create, upload, ids } = setup();
  const id = create();
  upload(id);
  const used = C.storageUsedKb_('owner@example.com');
  assert.ok(used.email > 0);
  C.apiDeleteApp(tok, id);
  assert.deepEqual({ ...C.storageUsedKb_('owner@example.com') }, { ...used });
  assert.notEqual(create(), id);
  for (let i = 1; i < C.MAX_DELETED_PER_EMAIL; i++) C.apiDeleteApp(tok, ids()[0] && create());
  const last = create();
  throws(() => C.apiDeleteApp(tok, last), /ลบใบสมัครครบ.*ติดต่อผู้ดูแล/);
  assert.ok(ids().includes(last));
});

test('KBS-131 รายการใบสมัครบอกจำนวนไฟล์ (ใช้ในกล่องยืนยันลบ)', () => {
  const { C, tok, create, upload } = setup();
  const id = create();
  upload(id); upload(id, '4.1a');
  assert.equal(C.apiLogin(tok).apps.find((a) => a.id === id).fileCount, 2);
});

test('KBS-131 ระบบเจ้าหน้าที่: Dashboard การรับสมัครไม่นับแบบร่างที่ลบแล้ว', async () => {
  const g = await makeStaffGas();
  g.importState(seedState({ n: 30 }).state);
  const kpi = () => { const s = g.ctx.intakeStats_(); return { ...s.filters.all.kpi, skipped: s.skipped }; };
  const before = kpi(), sh = g.sheets.get('ใบสมัคร'), head = sh.rows[0], at = (k) => head.indexOf(k);
  const row = sh.rows.find((r) => r[at('สถานะ')] === 'ร่าง' && r[at('ประเภทรางวัล')] === 'annual');
  const keep = ['เลขคำขอ', 'ประเภทรางวัล', 'อีเมล', 'สร้างเมื่อ', 'แก้ไขล่าสุด'];
  head.forEach((k, i) => { if (!keep.includes(k)) row[i] = ''; });
  row[at('สถานะ')] = 'ลบแล้ว';
  const after = kpi();
  assert.equal(after.total, before.total - 1);
  assert.equal(after.drafts, before.drafts - 1);
  assert.equal(after.submitted, before.submitted);
  assert.equal(after.unreadable, before.unreadable);
  assert.equal(after.skipped, before.skipped);
});
