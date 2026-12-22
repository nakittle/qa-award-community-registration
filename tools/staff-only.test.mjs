// ปิดเว็บสมัครให้เข้าได้เฉพาะเจ้าหน้าที่ก่อนวันเปิดรับ (staffOnly / testEmails — KBS-113) · ข้อมูลปลอมทั้งหมด
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';

const STAFF = 'staff@example.com', OFF = 'off@example.com', TESTER = 'tester@example.com', PUBLIC = 'public@example.com';
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const plain = (v) => JSON.parse(JSON.stringify(v));

function site(staffOnly = 'TRUE') {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  const sh = g.ctx.ss_().insertSheet('เจ้าหน้าที่');
  sh.appendRow(['ชื่อ', 'อีเมล', 'บทบาท', 'ใช้งานอยู่']); // ผู้ดูแลสลับคอลัมน์ได้ จึงต้องอ่านตามชื่อหัว
  sh.appendRow(['ก', STAFF, 'กรรมการ', true]);
  sh.appendRow(['ข', OFF, 'กรรมการ', false]);
  const set = (k, v) => { g.setSetting(k, v); g.cache.delete('boot:v1'); g.cache.delete('site:open'); g.ctx.settingsCache_ = null; };
  if (staffOnly !== null) set('staffOnly', staffOnly);
  set('testEmails', ' Tester@Example.com ; other@example.com');
  const code = (to) => { const m = g.mails.filter((x) => x.to === to && /รหัสเข้าสู่ระบบ/.test(x.subject)).pop(); return m && /\b(\d{6})\b/.exec(m.body)[1]; };
  const login = (to) => { g.call('apiRequestCode', to); return g.call('apiVerifyCode', to, code(to), true).token; };
  const boot = () => { g.ctx.settingsCache_ = null; return plain(g.ctx.bootData_('home')); };
  return { g, C: g.ctx, set, code, login, boot };
}

test('ค่าเริ่มต้นและ Sheet เดิมที่ไม่มีแถว staffOnly: เปิดให้ทุกคนตามเดิม', () => {
  const s = site(null);
  assert.equal(s.C.DEFAULT_SETTINGS.find((r) => r[0] === 'staffOnly')[1], 'FALSE');
  assert.ok(s.login(PUBLIC));
  const rows = s.g.sheets.get('ตั้งค่า').rows;
  rows.splice(rows.findIndex((r) => r[0] === 'staffOnly'), 1);
  s.g.cache.delete('site:open'); s.g.cache.delete('boot:v1');
  assert.ok(s.login('second@example.com'));
  assert.equal(s.boot().closed, undefined);
});

test('ค่า staffOnly: เฉพาะ FALSE/ว่าง/ไม่ = เปิด · พิมพ์ผิดถือว่ายังปิด', () => {
  const s = site();
  for (const [v, closed] of [['TRUE', true], ['true', true], ['ใช่', true], ['FALS', true], ['FALSE', false], ['false', false], ['ไม่', false], ['', false]]) {
    s.set('staffOnly', v);
    assert.equal(!!s.boot().closed, closed, JSON.stringify(v));
  }
});

test('หน้าเว็บตอนปิด: ส่งเฉพาะชื่อระบบและช่องทางติดต่อ ไม่ส่งเกณฑ์ เนื้อหา หรือรายชื่ออีเมล', () => {
  const s = site();
  s.set('openDate', '15/01/2570');
  const b = s.boot(), json = JSON.stringify(b);
  assert.equal(b.closed, true);
  assert.equal(b.opens, '2027-01-15');
  assert.equal(b.settings.contactPhone, '0 2590 7000');
  assert.deepEqual(b.awards, []);
  assert.deepEqual(b.content, {});
  for (const k of ['criteriaPdf', 'historyForm', 'productTypes', 'levelPct']) assert.equal(b[k], undefined, k);
  assert.doesNotMatch(json, /example\.com|Best of|sampleShipTo|testEmails|staffOnly/i);
  s.set('openDate', '');
  assert.equal(s.boot().opens, '');
});

test('เจ้าหน้าที่และอีเมลทดสอบเข้าได้ และทำงานได้ครบ · คนอื่นและเจ้าหน้าที่ที่ปิดการใช้งานไม่ได้รับรหัส', () => {
  const s = site();
  for (const e of [STAFF, TESTER]) {
    const t = s.login(e);
    assert.equal(s.g.call('apiLogin', t).email, e);
    assert.match(s.g.call('apiCreateApp', t, 'annual').id, /^QA70-A-/);
  }
  const before = s.g.mails.length;
  for (const e of [PUBLIC, OFF, 'est@example.com']) s.g.call('apiRequestCode', e);
  assert.equal(s.g.mails.length, before);
});

test('ไม่บอกว่าอีเมลใดอยู่ในรายชื่อ: ข้อความและเวลาตอบเหมือนกัน ทั้งตอนขอรหัสและใส่รหัส', () => {
  const s = site();
  const now = () => Date.now() + s.g.clock.offset;
  const ask = (e) => { const t = now(); const r = s.g.call('apiRequestCode', e); return { text: JSON.stringify(r).split(e).join('X'), ms: now() - t }; };
  const a = ask(STAFF), b = ask(PUBLIC);
  assert.equal(a.text, b.text);
  for (const r of [a, b]) assert.ok(r.ms >= 2990 && r.ms < 3200, 'เวลาตอบ ' + r.ms);
  assert.match(a.text, /ถ้าอีเมลนี้/);
  for (let i = 0; i < 6; i++) assert.equal(ask(STAFF).text, b.text); // ติดระยะรอหรือครบเพดานก็ตอบเหมือนเดิม
  const wrong = (e) => { try { s.g.call('apiVerifyCode', e, 'abc', true); } catch (err) { return err.message; } return 'ผ่าน'; };
  const seen = new Set();
  for (let i = 0; i < 6; i++) { seen.add(wrong(STAFF)); seen.add(wrong(PUBLIC)); }
  assert.equal(seen.size, 1, [...seen].join(' | '));
});

test('ปิดเว็บแล้ว session และรหัสที่ได้ก่อนปิดของคนอื่นใช้ไม่ได้ · เปิดแล้วใช้ต่อได้', () => {
  const s = site('FALSE');
  const t = s.login(PUBLIC), id = s.g.call('apiCreateApp', t, 'annual').id;
  s.g.clock.advance(61_000);
  s.g.call('apiRequestCode', PUBLIC);
  const code = s.code(PUBLIC);
  s.set('staffOnly', 'TRUE');
  for (const c of [['apiLogin', t], ['apiGetApp', t, id], ['apiCreateApp', t, 'annual'], ['apiSaveApp', t, id, {}, ''], ['apiUpload', t, id, '1.1a', 'a.pdf', 'application/pdf', ''],
    ['apiSubmit', t, id, {}, ''], ['apiDeleteFile', t, id, 'x'], ['apiGetFile', t, id, 'x'], ['apiDocReturn', t, id, '']]) throws(() => s.g.call(...c), /ยังไม่เปิดให้บุคคลทั่วไปใช้งาน/);
  throws(() => s.g.call('apiVerifyCode', PUBLIC, code, true), /รหัสไม่ถูกต้องหรือหมดอายุ/);
  s.set('staffOnly', 'FALSE');
  assert.equal(s.g.call('apiGetApp', t, id).id, id);
});

test('ปิดเว็บแล้วยังออกจากระบบทุกเครื่องได้ · ถอดออกจากรายชื่อแล้วใช้ต่อไม่ได้ทันที', () => {
  const s = site();
  const t = s.login(TESTER);
  s.set('testEmails', '');
  throws(() => s.g.call('apiLogin', t), /ยังไม่เปิดให้บุคคลทั่วไปใช้งาน/);
  assert.equal(s.g.call('apiLogoutAll', t).count, 1);
});

test('เข้าระบบแล้วได้ข้อมูลหน้าเว็บชุดเต็มเฉพาะเมื่อขอ · ไม่มี session ไม่ได้', () => {
  const s = site();
  const t = s.login(STAFF);
  const r = s.g.call('apiLogin', t, true);
  assert.equal(r.boot.awards.length, 4);
  assert.equal(r.boot.closed, undefined);
  assert.ok(r.boot.content.faq);
  assert.equal(s.g.call('apiLogin', t).boot, undefined);
  throws(() => s.g.call('apiLogin', '0'.repeat(64), true), /หมดเวลาเข้าระบบ/);
});

test('อ่านแท็บ "ตั้งค่า" ไม่ได้: ไม่ปล่อยให้เข้า ให้หน้าเว็บส่งซ้ำเอง · เปิดเว็บแล้วจำไว้ 1 นาที ไม่อ่านแท็บทุกคำสั่ง', () => {
  const s = site('FALSE');
  const t = s.login(PUBLIC), sh = s.g.sheets.get('ตั้งค่า'), real = sh.getRange;
  s.g.cache.delete('site:open');
  sh.getRange = () => { throw Object.assign(new Error('Service unavailable: Spreadsheets'), { name: 'Exception' }); };
  throws(() => s.g.call('apiLogoutAll', '0'.repeat(64)), /หมดเวลาเข้าระบบ/);
  throws(() => s.g.call('apiLogin', t), /ระบบกำลังทำงานหนัก/);
  sh.getRange = real;
  s.g.call('apiLogin', t);
  s.set('staffOnly', 'TRUE');
  s.g.cache.set('site:open', { v: '1', exp: Date.now() + s.g.clock.offset + 60_000 });
  s.g.clock.advance(61_000);
  throws(() => s.g.call('apiLogin', t), /ยังไม่เปิดให้บุคคลทั่วไปใช้งาน/);
});

test('เมนู "ทดสอบระบบ" ผ่านขณะเปิดเฉพาะเจ้าหน้าที่ และบอกสถานะ · testEmails ผิดรูปแบบบอกให้แก้', () => {
  const s = site();
  s.set('applicantUrl', 'https://preview.invalid/exec');
  let out = s.g.asOwner(() => s.C.selfTest_());
  assert.equal(out.filter((l) => l.startsWith('✗')).join('\n'), '');
  assert.match(out.join('\n'), /เปิดเฉพาะเจ้าหน้าที่/);
  const t = s.C.createSession_(PUBLIC, true).token;
  throws(() => s.g.call('apiLogin', t), /ยังไม่เปิดให้บุคคลทั่วไปใช้งาน/); // ทดสอบเสร็จแล้วต้องปิดเหมือนเดิม
  s.set('testEmails', 'abc');
  out = s.g.asOwner(() => s.C.selfTest_());
  assert.match(out.join('\n'), /✗ ค่าตั้งค่า.*testEmails/);
});

test('ระบบเจ้าหน้าที่: หน้าภาพรวมบอกว่าเว็บสมัครเปิดเฉพาะเจ้าหน้าที่', async () => {
  const g = await makeStaffGas({});
  const row = g.sheets.get('ตั้งค่า') ? null : g.ctx.ss_().insertSheet('ตั้งค่า').appendRow(['ค่า', 'ข้อมูล', 'คำอธิบาย']);
  void row;
  g.setSetting('isOpen', 'TRUE'); g.setSetting('staffOnly', 'TRUE');
  g.ctx.settingsCache_ = null;
  assert.equal(g.ctx.intakeSystem_('2026-12-22').staffOnly, true);
  g.setSetting('staffOnly', 'FALSE'); g.ctx.settingsCache_ = null;
  assert.equal(g.ctx.intakeSystem_('2026-12-22').staffOnly, false);
});

test('อีเมลถึงกรรมการหลังผู้สมัครส่งเอกสารเพิ่ม ไม่บอกชื่อสถานะที่อาจไม่ตรงกับหน้า "งานของฉัน"', () => {
  const src = readFileSync(new URL('../src/DocReturn.gs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /สถานะกลับเป็น "กำลังให้คะแนน"/);
});
