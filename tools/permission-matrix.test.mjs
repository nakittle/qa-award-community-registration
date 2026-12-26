// KBS-190 ตารางสิทธิ์: ทุกคำสั่งที่หน้าเว็บเรียกได้ × ทุกบทบาท (รอบทดสอบสุดท้ายก่อนเปิดรับ)
// เพิ่มคำสั่งใหม่แล้วไม่ใส่ในตาราง = เทสต์ล้ม จะได้ไม่มีคำสั่งที่ไม่เคยตรวจสิทธิ์
// ข้อมูลปลอมจาก tools/seed.mjs — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { makeStaffGas } from './staff-files.mjs';
import { makeGas } from './gas-fake.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 60, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const SESSION = /หมดเวลาเข้าระบบ|เข้าสู่ระบบใหม่|กรุณาเข้าสู่ระบบ/;

/** ชื่อฟังก์ชันสาธารณะ (ไม่ลงท้าย _ ) ที่ google.script.run เรียกได้ */
function publicFns(dir) {
  const out = new Set();
  for (const f of readdirSync(new URL('../' + dir + '/', import.meta.url)).filter((n) => n.endsWith('.gs'))) {
    const text = readFileSync(new URL('../' + dir + '/' + f, import.meta.url), 'utf8');
    for (const m of text.matchAll(/^function ([A-Za-z]\w*)\s*\(/gm)) if (!m[1].endsWith('_')) out.add(m[1]);
  }
  return [...out].sort();
}
/** เนื้อหาทุกแท็บ ยกเว้น session และแคช — ใช้ตรวจว่าคำสั่งที่ถูกปฏิเสธไม่ได้เขียนอะไร */
const snapshot = (g) => JSON.stringify([...g.sheets].filter(([n]) => n !== 'การเข้าระบบ').map(([n, s]) => [n, s.rows]));

/* ---------------- ระบบเจ้าหน้าที่ ---------------- */

// บทบาทที่ใช้ได้ · mine = กรรมการใช้ได้เฉพาะคำขอที่ตัวเองได้รับมอบหมาย · open = ต้องใช้ได้ก่อนล็อกอิน
const STAFF = {
  apiRequestCode: 'open', apiVerifyCode: 'open', apiLogout: 'open',
  apiMe: ['admin', 'viewer', 'reviewer'], apiPresentPdfLib: ['admin', 'viewer', 'reviewer'],
  apiIntakeDashboard: ['admin', 'viewer'], apiProgressDashboard: ['admin', 'viewer', 'reviewer'],
  apiItemStats: ['admin', 'viewer'], apiPresentList: ['admin', 'viewer'],
  apiPresentApp: ['admin', 'viewer'], apiPresentFile: ['admin', 'viewer'],
  apiMyWork: ['admin', 'reviewer'], apiRegionAssign: ['admin', 'reviewer'],
  apiReviewOpen: 'mine', apiReviewFile: 'mine', apiReviewSave: 'mine', apiReviewSubmit: 'mine',
  apiReviewWithdraw: 'mine', apiDocRequest: 'mine', apiDocRequestCancel: 'mine',
  apiReviewUnlock: ['admin'], apiAppReopen: ['admin'], apiAssign: ['admin'], apiAssignList: ['admin'], apiDriveRoot: ['admin'],
  apiCaseList: ['admin'], apiCaseSave: ['admin'], apiProgressExport: ['admin'], apiItemStatsExport: ['admin'],
  // ไม่ใช่คำสั่งของหน้าเว็บ แต่เป็นฟังก์ชันสาธารณะ: รันได้เฉพาะเจ้าของใน editor (มีเทสต์ใน staff.test.mjs / staff-check.test.mjs)
  setupStaff: 'owner', checkStaffSystem: 'owner', doGet: 'page', include: 'page'
};
const OTHER = 'other@example.com';

async function staff() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  g.sheets.get('เจ้าหน้าที่').rows.push([OTHER, 'ทดสอบ กรรมการอื่น', 'reviewer', '', 'TRUE', '']);
  const login = (email) => {
    g.call('apiRequestCode', email);
    const m = g.mails.filter((x) => x.to === email).pop();
    g.clock.advance(61 * 1000);
    return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
  };
  const tok = { admin: login('admin@example.com'), viewer: login('viewer@example.com'), reviewer: login('reviewer@example.com'), other: login(OTHER) };
  const app = SENT.find((m) => m.award === 'A').id;
  g.call('apiAssign', tok.admin, [{ id: app, from: '' }], 'reviewer@example.com', '');
  return { g, tok, app };
}
/** อาร์กิวเมนต์ที่ถูกรูปแบบพอให้ผ่านไปถึงด่านสิทธิ์ (ต่อจาก token) */
const argsOf = (name, app) => ({
  apiPresentList: ['A'], apiPresentApp: [app], apiPresentFile: [app, 'x'], apiRegionAssign: [[app], 'x', ''],
  apiReviewOpen: [app], apiReviewFile: [app, 'x'], apiReviewSave: [app, { items: {} }, ''], apiReviewSubmit: [app, ''],
  apiReviewWithdraw: [app, 'ทดสอบ', ''], apiReviewUnlock: [app, 'ทดสอบ', ''],
  apiDocRequest: [app, { items: ['1.1'], message: 'ทดสอบ', due: '2026-12-25' }, ''], apiDocRequestCancel: [app, 'ทดสอบ', ''],
  apiAppReopen: [app, 'ทดสอบ'], apiAssign: [[{ id: app, from: '' }], 'reviewer@example.com', ''],
  apiCaseSave: [[{ id: app, saw: '' }], 'clean', ''], apiProgressExport: [{ award: 'A', product: 'all', province: 'all' }], apiItemStatsExport: [{ region: 'all', product: 'all' }]
}[name] || []);
const attempt = (fn) => { try { fn(); return ''; } catch (e) { return String(e.message); } };

test('ตารางสิทธิ์เจ้าหน้าที่ครบทุกฟังก์ชันสาธารณะใน staff/', () => {
  assert.deepEqual(publicFns('staff'), Object.keys(STAFF).sort());
});

test('เจ้าหน้าที่: ไม่มี token · token มั่ว · token ที่ออกจากระบบแล้ว ใช้คำสั่งใดไม่ได้ และไม่มีอะไรถูกเขียน', async () => {
  const { g, tok, app } = await staff();
  g.call('apiLogout', tok.other);
  const before = snapshot(g), mails = g.mails.length;
  for (const [name, who] of Object.entries(STAFF)) {
    if (['open', 'owner', 'page'].includes(who)) continue;
    for (const [label, t] of [['ว่าง', ''], ['null', null], ['มั่ว', 'f'.repeat(64)], ['ออกแล้ว', tok.other]]) {
      assert.match(attempt(() => g.call(name, t, ...argsOf(name, app))), SESSION, name + ' · token ' + label);
    }
  }
  assert.equal(snapshot(g), before, 'ไม่มีแท็บใดเปลี่ยน');
  assert.equal(g.mails.length, mails, 'ไม่มีอีเมลออก');
});

test('เจ้าหน้าที่: บทบาทที่ไม่มีสิทธิ์ถูกปฏิเสธทุกคำสั่ง และไม่มีอะไรถูกเขียน', async () => {
  const { g, tok, app } = await staff();
  const FORBIDDEN = g.ctx.MSG_FORBIDDEN;
  const before = snapshot(g), mails = g.mails.length;
  let n = 0;
  for (const [name, who] of Object.entries(STAFF)) {
    if (['open', 'owner', 'page'].includes(who)) continue;
    for (const role of ['admin', 'viewer', 'reviewer']) {
      const allowed = who === 'mine' ? role !== 'viewer' : who.includes(role);
      if (allowed) continue;
      assert.equal(attempt(() => g.call(name, tok[role], ...argsOf(name, app))), FORBIDDEN, name + ' · ' + role);
      n++;
    }
    // กรรมการที่ไม่ได้รับมอบหมายคำขอนี้
    if (who === 'mine') { assert.match(attempt(() => g.call(name, tok.other, ...argsOf(name, app))), /ไม่ได้รับมอบหมายให้คุณ/, name + ' · กรรมการคนอื่น'); n++; }
  }
  assert.ok(n >= 30, 'ตรวจจริง ' + n + ' คู่');
  assert.equal(snapshot(g), before, 'ไม่มีแท็บใดเปลี่ยน');
  assert.equal(g.mails.length, mails, 'ไม่มีอีเมลออก');
});

test('เจ้าหน้าที่: บทบาทที่มีสิทธิ์ผ่านด่านสิทธิ์ทุกคำสั่ง (อาจหยุดที่การตรวจข้อมูลถัดไป)', async () => {
  for (const role of ['admin', 'viewer', 'reviewer']) {
    for (const [name, who] of Object.entries(STAFF)) {
      if (['open', 'owner', 'page'].includes(who)) continue;
      if (!(who === 'mine' ? role !== 'viewer' : who.includes(role))) continue;
      if (name === 'apiReviewWithdraw' && role === 'admin') continue; // ตั้งใจ: ผู้ดูแลขอถอนตัวแทนกรรมการไม่ได้
      const { g, tok, app } = await cached();
      const msg = attempt(() => g.call(name, tok[role], ...argsOf(name, app)));
      assert.ok(msg !== g.ctx.MSG_FORBIDDEN && !SESSION.test(msg) && !/ไม่ได้รับมอบหมายให้คุณ/.test(msg), name + ' · ' + role + ' → ' + msg);
      assert.doesNotMatch(msg, /is not a function|undefined|Cannot read|ReferenceError/, name + ' · ' + role + ' → ' + msg);
    }
  }
});
let one = null;
const cached = async () => (one = one || await staff());

test('เจ้าหน้าที่: ปิดใช้งานหรือเปลี่ยนบทบาทระหว่างที่เปิดระบบค้างไว้ มีผลกับคำสั่งถัดไป', async () => {
  const { g, tok, app } = await staff();
  const row = (email) => g.sheets.get('เจ้าหน้าที่').rows.find((r) => r[0] === email);
  row('viewer@example.com')[4] = 'FALSE';
  g.clock.advance(11 * 60 * 1000); // เกินเวลาที่ระบบจำรายชื่อ
  assert.match(attempt(() => g.call('apiIntakeDashboard', tok.viewer)), SESSION);
  row('admin@example.com')[2] = 'reviewer';
  g.clock.advance(11 * 60 * 1000);
  assert.equal(attempt(() => g.call('apiAssignList', tok.admin)), g.ctx.MSG_FORBIDDEN);
  assert.equal(attempt(() => g.call('apiReviewUnlock', tok.admin, app, 'ทดสอบ', '')), g.ctx.MSG_FORBIDDEN);
});

/* ---------------- แอปผู้สมัคร ---------------- */

// own = ใช้ได้เฉพาะใบของตัวเอง · me = ต้องล็อกอิน แต่ไม่อ้างถึงใบใด · open = ก่อนล็อกอิน
const APPLICANT = {
  apiRequestCode: 'open', apiVerifyCode: 'open', apiLogout: 'open',
  apiLogin: 'me', apiLogoutAll: 'me', apiCreateApp: 'me', apiPdfLib: 'me',
  apiGetApp: 'own', apiSaveApp: 'own', apiSubmit: 'own', apiUpload: 'own', apiDeleteFile: 'own', apiDeleteApp: 'own', apiGetFile: 'own', apiDocReturn: 'own',
  setup: 'menu', showWebAppUrl: 'menu', runSelfTest: 'menu', cleanTestData: 'menu', onOpen: 'menu', doGet: 'page', include: 'page'
};
const PDF = Buffer.from('%PDF-1.4\n% test').toString('base64');

function applicant() {
  const g = makeGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.ctx.settingsCache_ = null;
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const sh = g.sheets.get('ใบสมัคร'), at = sh.rows[0].indexOf('อีเมล');
  const mine = sh.rows.slice(1).find((r) => r[sh.rows[0].indexOf('สถานะ')] === 'ร่าง');
  const sent = sh.rows.slice(1).find((r) => r[sh.rows[0].indexOf('สถานะ')] === 'ส่งแล้ว' && r[at] !== mine[at]);
  return { g, draft: mine[0], sent: sent[0], owner: g.ctx.createSession_(mine[at], true).token, stranger: g.ctx.createSession_('stranger@example.com', true).token };
}
const appArgs = (name, id) => ({
  apiGetApp: [id], apiSaveApp: [id, { applicant: { name: 'แก้โดยคนอื่น' }, answers: {} }, ''], apiSubmit: [id, { applicant: {}, answers: {}, consent: true }, ''],
  apiUpload: [id, '1.1a', 'a.pdf', 'application/pdf', PDF], apiDeleteFile: [id, 'x'], apiDeleteApp: [id], apiGetFile: [id, 'x'], apiDocReturn: [id, ''],
  apiCreateApp: ['annual', 'x']
}[name] || []);

test('ตารางสิทธิ์ผู้สมัครครบทุกฟังก์ชันสาธารณะใน src/ (ไม่นับฟังก์ชันคิดคะแนน qa… ซึ่งไม่แตะข้อมูล)', () => {
  assert.deepEqual(publicFns('src').filter((n) => !/^qa/.test(n)), Object.keys(APPLICANT).sort());
});

test('ผู้สมัคร: ไม่มี token หรือ token มั่ว ใช้คำสั่งใดไม่ได้ · คนอื่นแตะใบของเราไม่ได้ทั้งร่างและใบที่ส่งแล้ว', () => {
  const { g, draft, sent, stranger } = applicant();
  const before = snapshot(g), files = g.drive.files.size;
  for (const [name, who] of Object.entries(APPLICANT)) {
    if (who !== 'me' && who !== 'own') continue;
    for (const t of ['', null, 'f'.repeat(64)]) {
      const msg = attempt(() => g.call(name, t, ...appArgs(name, draft)));
      // ออกจากระบบทุกเครื่องด้วย token ที่ใช้ไม่ได้ = ไม่มีอะไรให้ออก ไม่ถือว่าผ่านสิทธิ์
      if (name !== 'apiLogoutAll' || msg) assert.match(msg, SESSION, name + ' · token ' + JSON.stringify(t));
    }
    if (who === 'own') for (const id of [draft, sent]) {
      assert.match(attempt(() => g.call(name, stranger, ...appArgs(name, id))), /ไม่พบใบสมัครนี้ในอีเมลของคุณ/, name + ' · คนอื่น · ' + id);
    }
  }
  assert.equal(snapshot(g), before, 'ไม่มีแท็บใดเปลี่ยน');
  assert.equal(g.drive.files.size, files, 'ไม่มีไฟล์ถูกสร้าง');
});

test('ผู้สมัคร: ใบที่ส่งแล้ว เจ้าของแก้ ส่งซ้ำ แนบ ลบไฟล์ หรือลบใบไม่ได้', () => {
  const g = applicant().g, sh = g.sheets.get('ใบสมัคร'), at = sh.rows[0].indexOf('อีเมล');
  const row = sh.rows.slice(1).find((r) => r[sh.rows[0].indexOf('สถานะ')] === 'ส่งแล้ว');
  const tok = g.ctx.createSession_(row[at], true).token, before = JSON.stringify(row), files = g.drive.files.size;
  for (const name of ['apiSaveApp', 'apiSubmit', 'apiUpload', 'apiDeleteFile', 'apiDeleteApp', 'apiDocReturn']) {
    assert.notEqual(attempt(() => g.call(name, tok, ...appArgs(name, row[0]))), '', name + ' ต้องถูกปฏิเสธ');
  }
  assert.equal(JSON.stringify(row), before);
  assert.equal(g.drive.files.size, files);
  assert.equal(attempt(() => g.call('apiGetApp', tok, row[0])), '', 'เจ้าของยังเปิดดูได้');
});

test('ผู้สมัคร: ฟังก์ชันเมนูใน Sheet เรียกจากหน้าเว็บไม่ได้', () => {
  const { g } = applicant();
  const before = snapshot(g);
  for (const name of ['setup', 'showWebAppUrl', 'runSelfTest', 'cleanTestData']) assert.notEqual(attempt(() => g.call(name)), '', name);
  assert.equal(snapshot(g), before);
});
