// ทดสอบระบบเจ้าหน้าที่ (staff/*.gs + ไฟล์ร่วมจาก src/) บน Google Sheet/Drive/Mail/Cache จำลอง
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas, staffGsFiles, ROOT, SRC, STAFF, SHARED } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 300, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const M = SEED.manifest;
const MIN = 60 * 1000, HOUR = 60 * MIN;
const MSG_SENT = /ถ้าอีเมลนี้มีสิทธิ์/;
const MSG_BAD = /^รหัสไม่ถูกต้องหรือหมดอายุ/; // ข้อความเดียวทุกกรณีที่ยืนยันรหัสไม่ผ่าน (KBS-41)

/** ระบบเจ้าหน้าที่จำลองพร้อมข้อมูลปลอม 300 คำขอ เวลา = เที่ยงวันของ END_DAY */
async function staffGas(opts = {}) {
  const g = await makeStaffGas({ fakeClock: true, ...opts });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function lastCode(g, email) {
  const m = g.mails.filter((x) => x.to === email).pop();
  return m ? /\b(\d{6})\b/.exec(m.body)[1] : null;
}
function login(g, email) {
  g.call('apiRequestCode', email);
  return g.call('apiVerifyCode', email, lastCode(g, email)).token;
}
function wrong(code) { return String((Number(code) + 1) % 1000000).padStart(6, '0'); }
function setStaff(g, email, col, value) {
  const sh = g.sheets.get('เจ้าหน้าที่');
  const ci = sh.rows[0].indexOf(col);
  sh.rows.find((r) => r[0] === email)[ci] = value;
}

/* ---------------- เข้าระบบด้วยรหัสทางอีเมล ---------------- */

test('ขอรหัส: อีเมลในรายชื่อได้รหัส 6 หลักทางอีเมล — อีเมลไม่อยู่ในรายชื่อ/ปิดใช้งานได้ข้อความเดียวกันแต่ไม่มีอีเมล', async () => {
  const g = await staffGas();
  const known = g.call('apiRequestCode', ' Admin@Example.com ');
  assert.equal(g.mails.length, 1);
  assert.equal(g.mails[0].to, 'admin@example.com');
  assert.match(g.mails[0].body, /\b\d{6}\b/);
  assert.equal(g.mails[0].lockHeld, false, 'ส่งอีเมลหลังปลดล็อก');
  const unknown = g.call('apiRequestCode', 'stranger@example.com');
  const inactive = g.call('apiRequestCode', 'inactive@example.com');
  assert.deepEqual(unknown, known);
  assert.deepEqual(inactive, known);
  assert.match(known.message, MSG_SENT);
  assert.equal(g.mails.length, 1, 'ไม่ส่งอีเมลถึงคนที่ไม่มีสิทธิ์');
  for (const bad of ['', 'abc', 'a@b', null]) throws(() => g.call('apiRequestCode', bad), /รูปแบบอีเมล/);
});

test('ยืนยันรหัส: ถูกต้อง → session 8 ชั่วโมง · รหัสใช้ได้ครั้งเดียว', async () => {
  const g = await staffGas();
  g.call('apiRequestCode', 'admin@example.com');
  const code = lastCode(g, 'admin@example.com');
  const r = g.call('apiVerifyCode', 'ADMIN@example.com', ' ' + code + ' ');
  assert.match(r.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(r.me, { email: 'admin@example.com', name: 'ทดสอบ ผู้ดูแล', role: 'admin', roleLabel: 'ผู้ดูแล', regions: [] });
  assert.equal(r.expiresAt - Date.parse(END_DAY + 'T12:00:00+07:00') >= 8 * HOUR - 1000, true);
  throws(() => g.call('apiVerifyCode', 'admin@example.com', code), MSG_BAD);
  assert.equal(g.call('apiMe', r.token).role, 'admin');
});

test('ขอรหัสด้วยข้อความยาวมากถูกปฏิเสธทันที ไม่กินเวลารันของสคริปต์ (KBS-74)', async () => {
  const g = await staffGas();
  const t0 = performance.now();
  throws(() => g.call('apiRequestCode', 'a@' + '.'.repeat(40000) + '@'), /รูปแบบอีเมลไม่ถูกต้อง/);
  const ms = performance.now() - t0;
  assert.ok(ms < 400, 'ใช้ ' + Math.round(ms) + ' ms');
});

test('รหัสหมดอายุใน 10 นาที', async () => {
  const g = await staffGas();
  g.call('apiRequestCode', 'admin@example.com');
  const code = lastCode(g, 'admin@example.com');
  g.clock.advance(10 * MIN + 1000);
  throws(() => g.call('apiVerifyCode', 'admin@example.com', code), MSG_BAD);
  // ก่อนครบ 10 นาทียังใช้ได้
  const g2 = await staffGas();
  g2.call('apiRequestCode', 'viewer@example.com');
  g2.clock.advance(9 * MIN + 50 * 1000);
  assert.ok(g2.call('apiVerifyCode', 'viewer@example.com', lastCode(g2, 'viewer@example.com')).token);
});

test('ผิดเกิน 5 ครั้ง: รหัสเดิมใช้ไม่ได้อีก · ขอรหัสใหม่ภายใน 1 นาทีไม่ได้รับอีเมล (KBS-41)', async () => {
  const g = await staffGas();
  g.call('apiRequestCode', 'admin@example.com');
  const code = lastCode(g, 'admin@example.com');
  for (let i = 1; i <= 5; i++) throws(() => g.call('apiVerifyCode', 'admin@example.com', wrong(code)), MSG_BAD);
  throws(() => g.call('apiVerifyCode', 'admin@example.com', code), MSG_BAD, 'ครบ 5 ครั้งแล้วรหัสถูกก็ใช้ไม่ได้');
  throws(() => g.call('apiVerifyCode', 'admin@example.com', 'abc'), MSG_BAD);
  // ระยะรอ 1 นาทียังนับจากอีเมลฉบับแรก (เดิมผิดครบแล้วขอใหม่ได้ทันที)
  assert.match(g.call('apiRequestCode', 'admin@example.com').message, MSG_SENT);
  assert.equal(g.mails.length, 1, 'ภายใน 1 นาทีไม่ส่งรหัสใหม่');
  g.clock.advance(61 * 1000);
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 2);
  assert.ok(g.call('apiVerifyCode', 'admin@example.com', lastCode(g, 'admin@example.com')).token);
  // ใช้รหัสสำเร็จแล้ว ไม่ต้องรอ 1 นาที (ออกจากระบบแล้วเข้าใหม่ได้ทันที)
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 3);
});

test('อีเมลไม่อยู่ในรายชื่อ: การยืนยันรหัสตอบเหมือนอีเมลจริงทุกขั้น (เดารายชื่อไม่ได้)', async () => {
  const g = await staffGas();
  const seq = (email) => {
    const out = [];
    try { g.call('apiVerifyCode', email, '000000'); } catch (e) { out.push(e.message); } // ยังไม่ขอรหัส
    g.call('apiRequestCode', email);
    for (let i = 0; i < 6; i++) {
      try { g.call('apiVerifyCode', email, i % 2 ? '12ab' : '000001'); out.push('ok'); } catch (e) { out.push(e.message); }
    }
    return out;
  };
  const a = seq('viewer@example.com');
  const b = seq('nobody@example.com');
  const c = seq('inactive@example.com');
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.ok(a.every((m) => MSG_BAD.test(m)), 'ทุกขั้นได้ข้อความเดียวกัน: ' + a.join(' | '));
});

test('อีเมลไม่อยู่ในรายชื่อไม่สร้างอะไรในแคช: ขออีเมลมั่ว 2,000 รายการแล้ว session เดิมยังใช้ได้และขอรหัสจริงได้ (KBS-41)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  g.clock.advance(61 * 1000);
  const size = g.cache.size;
  for (let i = 0; i < 2000; i++) {
    assert.match(g.call('apiRequestCode', 'flood' + i + '@example.com').message, MSG_SENT);
    if (i % 50 === 0) throws(() => g.call('apiVerifyCode', 'flood' + i + '@example.com', '123456'), MSG_BAD);
  }
  assert.equal(g.cache.size, size, 'อีเมลที่ไม่มีสิทธิ์ต้องไม่เพิ่มรายการในแคช');
  assert.equal(g.call('apiMe', t).role, 'admin', 'session เดิมยังใช้ได้');
  assert.ok(login(g, 'viewer@example.com'), 'ขอรหัสจริงได้');
  assert.equal(g.mails.filter((m) => /^flood/.test(m.to)).length, 0);
});

test('ตัวจำลองแคชไล่รายการเก่าออกเมื่อเกิน 1,000 รายการ เหมือนของจริง', async () => {
  const g = await staffGas();
  const c = g.ctx.CacheService.getScriptCache();
  for (let i = 0; i < 1100; i++) c.put('fill:' + i, 'x', 600);
  assert.ok(g.cache.size <= 1000);
  assert.equal(c.get('fill:0'), null, 'รายการเก่าสุดถูกไล่ออก');
  assert.equal(c.get('fill:1099'), 'x');
});

test('ขอรหัส: เวลาตอบเท่ากันไม่ว่าอีเมลมีสิทธิ์หรือไม่ (รออย่างน้อย 3 วินาทีก่อนตอบ) (KBS-41)', async () => {
  const g = await staffGas();
  // เวลาที่ผู้ขอรอ = เวลาทำงานจริง + เวลาที่โค้ดสั่งรอ (นาฬิกาจำลอง) → เครื่องช้าหรือรันหลายชุดพร้อมกันก็ไม่ล้มเอง
  const took = (email) => {
    const t0 = g.clock.offset, real0 = Date.now();
    g.call('apiRequestCode', email);
    const slept = g.clock.offset - t0;
    return { slept, ms: slept + Date.now() - real0 };
  };
  const staff = took('admin@example.com'), nobody = took('nobody@example.com'), cooldown = took('admin@example.com');
  assert.equal(g.mails.length, 1);
  for (const r of [staff, nobody, cooldown]) assert.ok(r.ms >= 3000 && r.slept <= 3000, 'รวม ' + r.ms + ' ms · สั่งรอ ' + r.slept + ' ms');
});

test('ขอรหัสตอนระบบไม่ว่าง (lock): อีเมลมีสิทธิ์ได้ข้อความเดิมเหมือนอีเมลอื่น ไม่ส่งอีเมล ไม่ล็อกค้าง (KBS-41)', async () => {
  const g = await staffGas();
  const real = g.ctx.LockService.getScriptLock;
  g.ctx.LockService.getScriptLock = () => ({ tryLock: () => false, releaseLock() {} }); // มีงานอื่นถือ lock อยู่
  assert.deepEqual(g.call('apiRequestCode', 'admin@example.com'), g.call('apiRequestCode', 'nobody@example.com'));
  assert.equal(g.mails.length, 0);
  g.ctx.LockService.getScriptLock = real;
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 1, 'ว่างแล้วขอได้ตามปกติ');
});

test('ขอรหัสซ้ำภายใน 1 นาทีไม่ส่งซ้ำ · ส่งได้ไม่เกิน 5 ครั้งต่อชั่วโมง · รหัสใหม่แทนรหัสเดิม', async () => {
  const g = await staffGas();
  g.setSetting('staffCodesPerEmailDay', '20'); // ดูเฉพาะเพดานต่อชั่วโมง — เพดานต่อวันอยู่ใน staff-code-cap.test.mjs (KBS-46)
  g.call('apiRequestCode', 'admin@example.com');
  const first = lastCode(g, 'admin@example.com');
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 1, 'ภายใน 1 นาทีไม่ส่งซ้ำ');
  for (let i = 0; i < 6; i++) { g.clock.advance(61 * 1000); g.call('apiRequestCode', 'admin@example.com'); }
  assert.equal(g.mails.length, 5, 'ไม่เกิน 5 ฉบับต่อชั่วโมง');
  const latest = lastCode(g, 'admin@example.com');
  if (latest !== first) throws(() => g.call('apiVerifyCode', 'admin@example.com', first), /รหัสไม่ถูกต้อง/);
  g.clock.advance(HOUR);
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 6, 'ครบชั่วโมงแล้วขอได้อีก');
});

test('ส่งอีเมลรหัสไม่สำเร็จ (โควตาหมด) ผู้ใช้ยังเห็นข้อความเดิม', async () => {
  const g = await staffGas({ mailFails: true });
  assert.match(g.call('apiRequestCode', 'admin@example.com').message, MSG_SENT);
});

/* ---------------- session + บทบาท ---------------- */

test('session อยู่ได้ 8 ชั่วโมงนับจากเข้าระบบ (แคชเก็บได้ 6 ชั่วโมง จึงต่ออายุทุกครั้งที่ใช้)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  g.clock.advance(5 * HOUR);
  assert.equal(g.call('apiMe', t).role, 'admin');
  g.clock.advance(2 * HOUR + 58 * MIN);
  assert.equal(g.call('apiMe', t).role, 'admin');
  g.clock.advance(3 * MIN);
  throws(() => g.call('apiMe', t), /หมดเวลาเข้าระบบ/);
  // ไม่ได้ใช้งานเกิน 6 ชั่วโมง แคชหมดอายุ ต้องเข้าระบบใหม่
  const t2 = login(g, 'viewer@example.com');
  g.clock.advance(6 * HOUR + MIN);
  throws(() => g.call('apiMe', t2), /หมดเวลาเข้าระบบ/);
});

test('ออกจากระบบแล้ว token เดิมใช้ไม่ได้ · token ปลอม/ว่างถูกปฏิเสธ', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  g.call('apiLogout', t);
  throws(() => g.call('apiMe', t), /หมดเวลาเข้าระบบ/);
  for (const bad of [undefined, '', 'x', 'a'.repeat(64), t.toUpperCase(), { token: t }]) {
    throws(() => g.call('apiIntakeDashboard', bad), /หมดเวลาเข้าระบบ/);
  }
  assert.deepEqual(g.call('apiLogout', 'garbage'), { ok: true });
});

// คำขออื่นของ token เดียวกันกำลังทำงานอยู่ตอนกดออกจากระบบ (KBS-42)
async function logoutDuring(hook) {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const other = login(g, 'viewer@example.com');
  const undo = hook(g, () => g.ctx.apiLogout(t), t);
  try { g.call('apiIntakeDashboard', t); } catch (e) { assert.match(e.message, /หมดเวลาเข้าระบบ/); }
  undo();
  throws(() => g.call('apiMe', t), /หมดเวลาเข้าระบบ/, 'token ที่ออกจากระบบแล้วต้องใช้ไม่ได้');
  assert.equal(g.cache.has('sess:' + t), false, 'ไม่มี session ค้างในแคช');
  assert.equal(g.call('apiMe', other).role, 'viewer', 'session ของคนอื่นไม่กระทบ');
  g.clock.advance(7 * HOUR); // หลังเครื่องหมายเพิกถอนหมดอายุ ก็ยังใช้ไม่ได้
  throws(() => g.call('apiMe', t), /หมดเวลาเข้าระบบ/);
}

test('ออกจากระบบขณะคำขออื่นกำลังอ่านรายชื่อเจ้าหน้าที่ (อ่าน session → ออกจากระบบ → เขียนกลับ): token ใช้ไม่ได้อีก (KBS-42)', async () => {
  await logoutDuring((g, logout) => {
    const real = g.ctx.findStaff_;
    let once = true;
    g.ctx.findStaff_ = (e) => { if (once) { once = false; logout(); } return real(e); };
    return () => { g.ctx.findStaff_ = real; };
  });
});

test('ออกจากระบบด้วย token มั่ว 2,000 รายการไม่สร้างอะไรในแคช (KBS-42)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const size = g.cache.size;
  for (let i = 0; i < 2000; i++) g.call('apiLogout', i.toString(16).padStart(64, 'a'));
  assert.equal(g.cache.size, size);
  assert.equal(g.call('apiMe', t).role, 'admin');
});

test('ออกจากระบบทันทีหลังคำขออื่นเขียน session กลับ: token ใช้ไม่ได้อีก (KBS-42)', async () => {
  await logoutDuring((g, logout, t) => {
    const real = g.ctx.CacheService.getScriptCache;
    const c = real();
    let once = true;
    g.ctx.CacheService.getScriptCache = () => ({ ...c, put(k, v, ttl) { c.put(k, v, ttl); if (once && k === 'sess:' + t) { once = false; logout(); } } });
    return () => { g.ctx.CacheService.getScriptCache = real; };
  });
});

test('สิทธิ์: ผู้ดูแลและผู้บริหารดู Dashboard ได้ · กรรมการไม่ได้ (ตรวจที่เซิร์ฟเวอร์)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const viewer = login(g, 'viewer@example.com');
  const reviewer = login(g, 'reviewer@example.com');
  assert.equal(g.call('apiIntakeDashboard', admin).filters.all.kpi.total, 300);
  assert.equal(g.call('apiIntakeDashboard', viewer).filters.all.kpi.total, 300);
  throws(() => g.call('apiIntakeDashboard', reviewer), /ไม่มีสิทธิ์/);
  const me = g.call('apiMe', viewer);
  assert.equal(me.role, 'viewer', 'บทบาทภาษาไทย "ผู้บริหาร" ใช้ได้');
});

test('ปิดใช้งาน/เปลี่ยนบทบาทในแท็บ "เจ้าหน้าที่" มีผลทันทีกับ session ที่เข้าอยู่', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  setStaff(g, 'admin@example.com', 'บทบาท', 'กรรมการ');
  throws(() => g.call('apiIntakeDashboard', t), /ไม่มีสิทธิ์/);
  setStaff(g, 'admin@example.com', 'ใช้งานอยู่', false);
  throws(() => g.call('apiMe', t), /หมดเวลาเข้าระบบ/);
  g.call('apiRequestCode', 'admin@example.com');
  assert.equal(g.mails.length, 1, 'ปิดใช้งานแล้วไม่ได้รหัสใหม่');
});

test('เขตสุขภาพที่ดูแล (KBS-83): อ่านเลข ช่วง คำว่า "เขต" และเลขไทย · เว้นว่างหรืออ่านไม่ออก = ทุกเขต', async () => {
  const g = await staffGas();
  const t = login(g, 'reviewer@example.com');
  const read = (v) => { setStaff(g, 'reviewer@example.com', 'เขตสุขภาพที่ดูแล', v); return g.call('apiMe', t).regions; };
  // พิมพ์ "4, 5" "4-6" หรือ "4/5" แล้ว Google Sheet เก็บเป็นวันที่ แต่ช่องยังแสดงตามที่พิมพ์ (ลองกับ Sheet จริงแล้ว)
  const date = (shown) => Object.assign(new Date('2026-05-04T00:00:00+07:00'), { shown });
  for (const [v, want] of [
    ['', []], ['ทุกเขต', []], ['ทุกเขตสุขภาพ', []], ['ทั้งหมด', []],
    [4, [4]], ['12,4, 4', [4, 12]], ['1-3', [1, 2, 3]], ['1 – 3; 13', [1, 2, 3, 13]], ['เขต 4 และ 5', [4, 5]], ['เขตสุขภาพที่ ๑๐ ถึง ๑๒', [10, 11, 12]],
    [date('4, 5'), [4, 5]], [date('4-6'), [4, 5, 6]], [date('4/5'), [4, 5]],
    ['A, B', []], ['0, 14', []], [45, []], ['5-4', []], ['4, ภาคเหนือ', [4]]
  ]) assert.deepEqual(read(v), want, String(v.shown || v));
  // Sheet ที่ยังใช้หัวคอลัมน์เดิมและมีรหัสรางวัลค้างอยู่ ต้องมอบหมายงานได้ต่อ
  g.sheets.get('เจ้าหน้าที่').rows[0][3] = 'ประเภทรางวัลที่ดูแล';
  setStaff(g, 'reviewer@example.com', 'ประเภทรางวัลที่ดูแล', 'A,B');
  assert.deepEqual(g.call('apiMe', t).regions, []);
});

test('setupStaff: เฉพาะเจ้าของสคริปต์ · สร้างแท็บ + แถวผู้ดูแลแรก · รันซ้ำไม่ซ้ำแถว', async () => {
  const anon = await makeStaffGas();
  anon.props.set('SPREADSHEET_ID', 'SS1');
  throws(() => anon.call('setupStaff'), /เฉพาะเจ้าของสคริปต์/);
  const none = await makeStaffGas({ activeUser: 'owner@example.com' });
  throws(() => none.call('setupStaff'), /SPREADSHEET_ID/);
  const g = await makeStaffGas({ activeUser: 'Owner@Example.com', effectiveUser: 'owner@example.com' });
  g.props.set('SPREADSHEET_ID', 'SS1');
  assert.match(g.call('setupStaff'), /owner@example\.com เป็น admin/);
  g.call('setupStaff');
  const rows = g.sheets.get('เจ้าหน้าที่').objects();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['อีเมล'], 'owner@example.com');
  assert.equal(rows[0]['บทบาท'], 'admin');
  assert.equal(rows[0]['ใช้งานอยู่'], true);
  g.call('apiRequestCode', 'owner@example.com');
  assert.ok(g.call('apiVerifyCode', 'owner@example.com', lastCode(g, 'owner@example.com')).token);
});

test('setupStaff: เปลี่ยนหัวคอลัมน์เดิม "ประเภทรางวัลที่ดูแล" เป็น "เขตสุขภาพที่ดูแล" และให้ช่องเก็บตามที่พิมพ์ ไม่แปลงเป็นวันที่ (KBS-83)', async () => {
  const g = await staffGas({ activeUser: 'owner@example.com', effectiveUser: 'owner@example.com' });
  const sh = g.sheets.get('เจ้าหน้าที่');
  // ผู้ดูแลสลับคอลัมน์ไว้: เขต/รางวัลอยู่คอลัมน์ที่ 6
  for (const r of sh.rows) r.splice(5, 1, ...r.splice(3, 1, r[5]));
  sh.rows[0][5] = 'ประเภทรางวัลที่ดูแล';
  sh.rows[3][5] = 'A';
  const was = JSON.stringify(sh.rows.slice(1));
  g.call('setupStaff');
  assert.deepEqual(sh.rows[0], ['อีเมล', 'ชื่อ', 'บทบาท', 'หมายเหตุ', 'ใช้งานอยู่', 'เขตสุขภาพที่ดูแล']);
  assert.equal(JSON.stringify(sh.rows.slice(1)), was, 'ไม่แก้ค่าที่ทีมพิมพ์ไว้');
  assert.deepEqual([...sh.textCols], [6]);
  // มีหัวคอลัมน์ใหม่อยู่แล้ว → ไม่เปลี่ยนชื่อคอลัมน์อื่น
  sh.rows[0][3] = 'ประเภทรางวัลที่ดูแล';
  g.call('setupStaff');
  assert.equal(sh.rows[0][3], 'ประเภทรางวัลที่ดูแล');
});

test('ยังไม่ตั้ง SPREADSHEET_ID: ขอรหัสได้ข้อความเดิม (ไม่เปิดเผยสถานะระบบ) แต่ไม่มีใครเข้าระบบได้', async () => {
  const g = await makeStaffGas();
  assert.match(g.call('apiRequestCode', 'admin@example.com').message, MSG_SENT);
  assert.equal(g.mails.length, 0);
});

/* ---------------- Dashboard การรับสมัคร เทียบกับข้อมูลปลอมที่สร้าง ---------------- */

function expected(list) {
  const sub = list.filter((m) => m.status === 'submitted');
  const count = (arr, key) => arr.reduce((o, m) => { const k = key(m); o[k] = (o[k] || 0) + 1; return o; }, {});
  return { sub, drafts: list.filter((m) => m.status === 'draft'), count };
}

test('Dashboard: ตัวเลขหลัก ประเภทรางวัล ประเภทผลิตภัณฑ์ ขั้นที่ร่างค้าง ตรงกับข้อมูลที่สร้าง', async () => {
  const g = await staffGas();
  const d = g.call('apiIntakeDashboard', login(g, 'admin@example.com'));
  for (const f of ['all', 'A', 'B', 'P', 'E']) {
    const list = f === 'all' ? M : M.filter((m) => m.award === f);
    const { sub, drafts, count } = expected(list);
    const s = d.filters[f];
    assert.deepEqual(s.kpi, { total: list.length, submitted: sub.length, drafts: drafts.length, emails: new Set(list.map((m) => m.email)).size }, f);
    for (const r of s.byAward) {
      assert.equal(r.submitted, sub.filter((m) => m.award === r.code).length, f + ' award ' + r.code);
      assert.equal(r.draft, drafts.filter((m) => m.award === r.code).length);
    }
    for (const r of s.byProduct) {
      assert.equal(r.submitted, sub.filter((m) => m.product === r.key).length, f + ' product ' + r.key);
      assert.equal(r.draft, drafts.filter((m) => m.product === r.key).length, f + ' product ' + r.key);
    }
    const stages = count(drafts, (m) => m.stage);
    assert.deepEqual(s.funnel, [0, 1, 2, 3].map((i) => stages[i] || 0), f + ' funnel');
    assert.equal(s.funnel.reduce((a, b) => a + b, 0), drafts.length, 'ผลรวมขั้นที่ค้าง = ยอดร่าง');
  }
  assert.equal(d.filters.all.kpi.total, 300);
  assert.ok(d.filters.all.funnel.every((v) => v > 0), 'ข้อมูลปลอมมีร่างค้างครบทุกขั้น');
  assert.ok(d.filters.all.kpi.emails < 300, 'มีอีเมลที่ยื่นหลายคำขอ');
});

test('Dashboard: จังหวัด แนวโน้มรายวัน คะแนนประเมินตนเอง ข้อตัดสิทธิ์ และไฟล์ ตรงกับข้อมูลที่สร้าง', async () => {
  const g = await staffGas();
  const d = g.call('apiIntakeDashboard', login(g, 'viewer@example.com'));
  const s = d.filters.all;
  const { sub, drafts } = expected(M);
  // จังหวัด (ชื่อที่พิมพ์ว่า "จ.xxx" / "กทม" ถูกจัดเข้าจังหวัดที่ถูกต้อง)
  const prov = {};
  for (const m of M) if (m.province) { prov[m.province] = prov[m.province] || { submitted: 0, draft: 0 }; prov[m.province][m.status === 'submitted' ? 'submitted' : 'draft']++; }
  assert.deepEqual(Object.fromEntries(s.provinces.map((p) => [p.name, { submitted: p.submitted, draft: p.draft }])), prov);
  assert.deepEqual(s.provinceOther, { submitted: sub.filter((m) => m.provinceOther).length, draft: drafts.filter((m) => m.provinceOther).length });
  assert.ok(Object.keys(prov).length < 77, 'มีจังหวัดที่ยังไม่มีผู้สมัคร');
  // แนวโน้มรายวัน
  const first = M.map((m) => m.created).sort()[0];
  assert.equal(d.daily.start, first);
  assert.equal(d.daily.days, (Date.parse(END_DAY) - Date.parse(first)) / 86400000 + 1);
  const dayIdx = (k) => (Date.parse(k) - Date.parse(first)) / 86400000;
  const created = new Array(d.daily.days).fill(0), sent = new Array(d.daily.days).fill(0);
  M.forEach((m) => { created[dayIdx(m.created)]++; if (m.sent) sent[dayIdx(m.sent)]++; });
  assert.deepEqual(s.daily.created, created);
  assert.deepEqual(s.daily.submitted, sent);
  // คะแนนประเมินตนเอง (กึ่งกลางช่วง) แยกประเภท
  for (const code of ['A', 'B', 'P', 'E']) {
    const mids = sub.filter((m) => m.award === code).map((m) => m.mid).sort((a, b) => a - b);
    const bins = new Array(10).fill(0);
    mids.forEach((v) => bins[Math.min(9, Math.floor(v / 10))]++);
    const sc = d.filters[code].selfScore;
    assert.equal(sc.n, mids.length);
    assert.deepEqual(sc.bins, bins, 'bins ' + code);
    const med = mids.length % 2 ? mids[(mids.length - 1) / 2] : (mids[mids.length / 2 - 1] + mids[mids.length / 2]) / 2;
    assert.equal(sc.median, med);
  }
  // ข้อที่เข้าข่ายตัดสิทธิ์ (เฉพาะร่าง)
  const dq = {};
  drafts.forEach((m) => m.disq.forEach((id) => { dq[m.award + '|' + id] = (dq[m.award + '|' + id] || 0) + 1; }));
  assert.ok(Object.keys(dq).length > 0);
  assert.deepEqual(Object.fromEntries(s.disqualify.map((x) => [x.award + '|' + x.item, x.count])), dq);
  assert.ok(s.disqualify.every((x) => x.title), 'มีชื่อข้อจากเกณฑ์');
  // ไฟล์และพื้นที่
  const kb = M.reduce((a, m) => a + m.files.kb, 0);
  assert.equal(s.files.count, M.reduce((a, m) => a + m.files.count, 0));
  assert.equal(s.files.mb, Math.round(kb / 1024 * 10) / 10);
  assert.equal(s.files.appsWithFiles, M.filter((m) => m.files.count).length);
  for (const k of ['pdf', 'image', 'office']) assert.equal(s.files.kinds[k], M.reduce((a, m) => a + m.files.kinds[k], 0), k);
});

test('Dashboard: ระบบ — วันปิดรับ/วันคงเหลือ สถานะเปิดรับ โควตาอีเมล (ไม่ขึ้นกับตัวกรอง)', async () => {
  const g = await staffGas({ mailQuota: 1234 });
  const t = login(g, 'admin@example.com');
  let sys = g.call('apiIntakeDashboard', t).system;
  assert.deepEqual(sys, { open: true, staffOnly: false, reason: '', closeDate: SEED.closeDate, closeDateInvalid: false, daysLeft: 12, mailQuota: 1234 });
  g.setSetting('isOpen', 'FALSE');
  g.clock.advance(3 * MIN); // พ้นแคช 2 นาที
  sys = g.call('apiIntakeDashboard', t).system;
  assert.equal(sys.open, false);
  assert.match(sys.reason, /ปิดรับสมัคร/);
  g.setSetting('isOpen', 'TRUE');
  g.setSetting('closeDate', END_DAY);
  g.clock.advance(11 * 1000); // ปุ่มรีเฟรชคำนวณใหม่เมื่อข้อมูลเก่ากว่า 10 วินาที
  sys = g.call('apiIntakeDashboard', t, { refresh: true }).system;
  assert.equal(sys.daysLeft, 0, 'วันนี้วันสุดท้าย');
  assert.equal(sys.open, true);
  g.setSetting('closeDate', '17/12/2569');
  g.clock.advance(3 * MIN);
  sys = g.call('apiIntakeDashboard', t).system;
  assert.equal(sys.daysLeft, -1);
  assert.equal(sys.open, false);
  g.setSetting('closeDate', '');
  g.clock.advance(3 * MIN);
  sys = g.call('apiIntakeDashboard', t).system;
  assert.equal(sys.daysLeft, null);
  assert.equal(sys.closeDate, '');
  assert.equal(sys.closeDateInvalid, false);
  g.setSetting('closeDate', '31/02/2570');
  g.clock.advance(3 * MIN);
  assert.equal(g.call('apiIntakeDashboard', t).system.closeDateInvalid, true, 'วันที่ผิดรูปแบบ');
});

test('KBS-35 Dashboard: อ่านแท็บ "ตั้งค่า" ไม่ได้ → ไม่แสดงว่าเปิดรับ', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  g.sheets.delete('ตั้งค่า');
  const sys = g.call('apiIntakeDashboard', t, { refresh: true }).system;
  assert.equal(sys.open, false);
  assert.match(sys.reason, /อ่านค่าตั้งค่าไม่ได้/);
});

test('Dashboard ไม่มีชื่อ อีเมล เบอร์โทร ที่อยู่ หรือเลขคำขอของผู้สมัคร', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const json = JSON.stringify(g.call('apiIntakeDashboard', t));
  for (const bad of ['ทดสอบ', '@', '0800', 'QA70-', 'TEST-', 'หมู่']) assert.ok(!json.includes(bad), 'พบ ' + bad + ' ในข้อมูล Dashboard');
  const boot = g.ctx.staffJson_(g.ctx.staffBoot_());
  for (const bad of ['ทดสอบ', '@', '0800']) assert.ok(!boot.includes(bad), 'พบ ' + bad + ' ในข้อมูลตั้งต้นของหน้าเว็บ');
  assert.ok(!/<\/?script/i.test(boot));
});

test('Dashboard เก็บแคช 2 นาที · ปุ่มรีเฟรชคำนวณใหม่ (กดถี่กว่า 10 วินาทีใช้ข้อมูลเดิม)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const a = g.call('apiIntakeDashboard', t);
  assert.equal(a.cached, false);
  assert.ok(Buffer.byteLength(JSON.stringify(a)) < 95 * 1024, 'ข้อมูลเล็กพอเก็บในแคช (นับเป็นไบต์)');
  g.sheets.get('ใบสมัคร').rows.splice(1, 1); // ข้อมูลเปลี่ยน
  g.clock.advance(MIN);
  const b = g.call('apiIntakeDashboard', t);
  assert.equal(b.cached, true);
  assert.equal(b.generatedAt, a.generatedAt);
  assert.equal(b.filters.all.kpi.total, 300);
  const c = g.call('apiIntakeDashboard', t, { refresh: true });
  assert.equal(c.cached, false);
  assert.equal(c.filters.all.kpi.total, 299);
  g.clock.advance(5000);
  assert.equal(g.call('apiIntakeDashboard', t, { refresh: true }).cached, true, 'กดรีเฟรชซ้ำภายใน 10 วินาที');
  g.clock.advance(2 * MIN + 1000);
  const e = g.call('apiIntakeDashboard', t);
  assert.equal(e.cached, false, 'แคชหมดอายุหลัง 2 นาที');
});

test('ขนาดแคชนับเป็นไบต์ UTF-8 (ภาษาไทย 3 ไบต์/ตัว) ทั้งตัวจำลองและระบบเจ้าหน้าที่ (KBS-44)', async () => {
  const g = await staffGas();
  const c = g.ctx.CacheService.getScriptCache();
  const thai = (n) => 'ก'.repeat(n);
  c.put('ok', thai(30000), 60); // 90,000 ไบต์
  assert.throws(() => c.put('big', thai(40000), 60), /100 KB/, '40,000 ตัวอักษรไทย = 120,000 ไบต์ ต้องเกินเพดาน');
  for (const s of ['abc', 'ภาษาไทย', 'é', '😀', 'a😀ก', '']) assert.equal(g.ctx.utf8Bytes_(s), Buffer.byteLength(s), s);
});

test('Dashboard ใหญ่เกินแคช (นับไบต์): ไม่เขียนแคช ไม่พัง และเตือนใน log (KBS-44)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const real = g.ctx.intakeStats_;
  g.ctx.intakeStats_ = () => ({ ...real(), pad: 'ก'.repeat(33000) }); // 33,000 ตัวอักษร (< 95 K) แต่ ~99,000 ไบต์
  const warns = [];
  const con = g.ctx.console;
  g.ctx.console = { ...con, warn: (m) => warns.push(String(m)) };
  try { assert.equal(g.call('apiIntakeDashboard', t).cached, false); } finally { g.ctx.console = con; g.ctx.intakeStats_ = real; }
  assert.equal(g.cache.has('intake:v1'), false);
  assert.ok(warns.some((m) => /ใหญ่เกินแคช.*ไบต์/.test(m)), 'ต้องเตือนขนาดเป็นไบต์: ' + warns.join(' | '));
});

test('Dashboard กรณีใหญ่สุดที่คาดได้ (ข้อมูล 1 ปีเต็ม ทุกจังหวัด ทุกตัวกรอง) ยังเล็กพอเก็บในแคช (KBS-44)', async () => {
  const g = await staffGas();
  const apps = g.sheets.get('ใบสมัคร');
  const all = Object.values(g.ctx.QA_REGIONS).flat(); // 77 จังหวัด
  const codes = [...g.ctx.QA_AWARD_ORDER];
  let n = 0;
  for (let d = 0; d < 400; d++) for (const award of codes) {
    const day = new Date(Date.UTC(2025, 10, 1) + d * 86400000).toISOString().slice(0, 10);
    apps.rows.push(g.ctx.objToRow_(g.ctx.APP_COLS, {
      id: 'QA70-Y-' + String(++n).padStart(5, '0'), award, status: 'ส่งแล้ว', email: 'big' + n + '@example.com',
      createdAt: day + 'T10:00:00', submittedAt: day + 'T11:00:00', scoreLo: n % 100, scoreHi: n % 100,
      json: JSON.stringify({ applicant: { productType: 'food', province: all[n % all.length] } })
    }));
  }
  g.cache.delete('intake:v1');
  const d = g.ctx.intakeStats_();
  const bytes = Buffer.byteLength(JSON.stringify(d));
  assert.equal(d.daily.days, 366);
  assert.equal(all.length, 77);
  for (const k of ['all', 'A', 'B', 'P', 'E']) assert.equal(d.filters[k].provinces.length, 77, k + ': มีครบทุกจังหวัด');
  assert.ok(bytes < 80 * 1024, 'ขนาด ' + bytes + ' ไบต์ ต้องเหลือที่ว่างจากเพดาน 95 KB');
});

test('กราฟสะสม: ข้อมูลเก่ากว่า 1 ปี → ส่งยอดยกมา ยอดสะสมวันสุดท้ายเท่ากับตัวเลขรวม (KBS-44)', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const apps = g.sheets.get('ใบสมัคร');
  for (let i = 0; i < 7; i++) apps.rows.push(g.ctx.objToRow_(g.ctx.APP_COLS, {
    id: 'QA70-A-' + (9800 + i), award: 'annual', status: i < 3 ? 'ส่งแล้ว' : 'ร่าง', email: 'old' + i + '@example.com',
    createdAt: '2024-06-0' + (i + 1) + 'T10:00:00', submittedAt: i < 3 ? '2024-07-01T10:00:00' : '',
    json: JSON.stringify({ applicant: { productType: 'food' } })
  }));
  const d = g.call('apiIntakeDashboard', t, { refresh: true });
  assert.equal(d.daily.days, 366);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  for (const k of ['all', 'A']) {
    const f = d.filters[k];
    assert.deepEqual(f.daily.before, { created: 7, submitted: 3 }, k);
    assert.equal(f.daily.before.created + sum(f.daily.created), f.kpi.total, k + ': สร้างสะสม = ตัวเลขรวม');
    assert.equal(f.daily.before.submitted + sum(f.daily.submitted), f.kpi.submitted, k + ': ส่งสะสม = จำนวนที่ส่ง');
  }
  assert.deepEqual(d.filters.B.daily.before, { created: 0, submitted: 0 });
});

test('Dashboard ว่าง (ยังไม่มีคำขอ) ไม่พัง', async () => {
  const g = await staffGas();
  for (const n of ['ใบสมัคร', 'ไฟล์แนบ']) g.sheets.get(n).rows.length = 1;
  const d = g.call('apiIntakeDashboard', login(g, 'admin@example.com'));
  assert.deepEqual(d.filters.all.kpi, { total: 0, submitted: 0, drafts: 0, emails: 0 });
  assert.equal(d.daily.days, 0);
  assert.deepEqual(d.filters.all.funnel, [0, 0, 0, 0]);
  assert.equal(d.filters.all.selfScore.median, null);
});

test('Dashboard ทนข้อมูลแปลก (KBS-40): productType / herbForm / award / JSON แปลก ปนกับ 300 คำขอ → ไม่พังและตัวเลขรวมตรง', async () => {
  const g = await staffGas();
  const t = login(g, 'admin@example.com');
  const before = g.call('apiIntakeDashboard', t).filters;
  assert.equal(before.all.unreadable, 0);

  const apps = g.sheets.get('ใบสมัคร'), files = g.sheets.get('ไฟล์แนบ');
  const ap = (o) => ({ productType: 'food', name: 'x', chairman: 'x', address: 'x', province: 'น่าน', siteLicense: 'x',
    establishedDate: '2560-01-01', productName: 'x', productRegNo: 'x', coordinator: 'x', phone: 'x', ...o });
  const BAD = { toString: 1 }; // String() กับค่านี้โยน TypeError
  let n = 0;
  const add = (award, status, json, extra = {}) => {
    const id = 'QA70-Z-' + String(9000 + ++n);
    apps.rows.push(g.ctx.objToRow_(g.ctx.APP_COLS, {
      id, award, status: status === 'sent' ? 'ส่งแล้ว' : 'ร่าง', email: 'weird' + n + '@example.com',
      createdAt: '2026-12-10T10:00:00', submittedAt: status === 'sent' ? '2026-12-11T10:00:00' : '',
      json: typeof json === 'string' ? json : JSON.stringify(json), ...extra
    }));
    return id;
  };
  const a1 = add('annual', 'draft', { applicant: ap({ productType: 'drug' }) });                  // ประเภทไม่อยู่ในรายการ
  add('annual', 'sent', { applicant: ap({ productType: { x: 1 } }) }, { scoreLo: 'Infinity', scoreHi: 'abc' });
  add('annual', 'draft', { applicant: ap({ productType: 'herb', herbForm: 'weird' }) });         // → สมุนไพร (ยังไม่เลือกรูปแบบ)
  add('annual', 'draft', 'not json{');                                                          // → ยังไม่ระบุประเภท
  add('annual', 'draft', '123');
  add('annual', 'draft', { applicant: 'str', answers: 'x' });
  add('annual', 'draft', { applicant: ap({ province: BAD }) });                                 // อ่านไม่ได้
  add('annual', 'sent', { applicant: ap({ province: BAD }) }, { scoreLo: 60, scoreHi: 70 });    // อ่านไม่ได้ แต่ยังนับคะแนนจากคอลัมน์
  add('xyz', 'draft', { applicant: ap() });                                                     // ประเภทรางวัลไม่รู้จัก
  add('__proto__', 'sent', { applicant: ap() });
  add('constructor', 'draft', { applicant: ap() });
  const file = (appId, slot, sizeKb) => files.rows.push(g.ctx.objToRow_(g.ctx.FILE_COLS, { appId, item: 'x', slot, name: 'a.pdf', sizeKb, state: 'ใช้งาน' }));
  file(a1, '__proto__', 'Infinity');
  file(a1, 'constructor', -5);
  file('__proto__', 'x', 10);

  g.clock.advance(3 * MIN); // พ้นแคช
  const d = g.call('apiIntakeDashboard', t);
  assert.equal(d.cached, false);
  const s = d.filters.all, A = d.filters.A;
  const sum = (rows) => rows.reduce((o, r) => ({ submitted: o.submitted + r.submitted, draft: o.draft + r.draft }), { submitted: 0, draft: 0 });
  assert.equal(s.kpi.total, 308, 'นับทุกแถวที่มีประเภทรางวัลที่รู้จัก');
  assert.equal(s.kpi.submitted, before.all.kpi.submitted + 2);
  assert.equal(A.kpi.total, before.A.kpi.total + 8);
  assert.equal(d.skipped, 3, 'แถวที่ประเภทรางวัลไม่รู้จัก ไม่นับในตัวกรองใดเลย');
  assert.equal(s.unreadable, 2);
  assert.equal(A.unreadable, 2);
  assert.equal(d.filters.B.unreadable, 0);
  const p = sum(s.byProduct);
  assert.deepEqual(p, { submitted: s.kpi.submitted, draft: s.kpi.drafts }, 'ผลรวมประเภทผลิตภัณฑ์ = ยอดรวม');
  const pk = (f, key) => f.byProduct.find((r) => r.key === key);
  assert.deepEqual(pk(s, 'other'), { key: 'other', submitted: 2, draft: 2 });
  assert.equal(pk(s, 'herb').draft, pk(before.all, 'herb').draft + 1);
  assert.equal(pk(s, 'none').draft, pk(before.all, 'none').draft + 3);
  assert.deepEqual(sum(s.byAward), { submitted: s.kpi.submitted, draft: s.kpi.drafts });
  assert.equal(s.funnel.reduce((a, b) => a + b, 0), s.kpi.drafts, 'ผลรวมขั้นที่ค้าง = ยอดร่าง');
  assert.equal(A.selfScore.n, before.A.selfScore.n + 1, 'คะแนน Infinity/abc ไม่นับ · คำขอที่อ่านไม่ได้ยังนับคะแนนจากคอลัมน์');
  assert.equal(s.files.count, before.all.files.count + 2);
  assert.equal(s.files.mb, before.all.files.mb, 'ขนาดไฟล์ที่ไม่ใช่ตัวเลขบวก นับเป็น 0');
  assert.ok(!JSON.stringify(d).includes('QA70-Z-'), 'ไม่ส่งเลขคำขอที่อ่านไม่ได้ไปหน้าเว็บ');
  assert.ok(JSON.stringify(d).length < 95 * 1024);
});

/* ---------------- โครงสร้างโปรเจกต์และกันโค้ดสองชุดไม่ตรงกัน ---------------- */

test('ฟังก์ชันสาธารณะของระบบเจ้าหน้าที่ (เรียกผ่าน google.script.run ได้) มีเฉพาะที่ตรวจสิทธิ์แล้ว', async () => {
  const g = await makeStaffGas();
  const src = staffGsFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
  const pub = [...src.matchAll(/^function ([A-Za-z]\w*)\s*\(/gm)].map((m) => m[1]).filter((n) => !n.endsWith('_')).sort();
  const pure = pub.filter((n) => /^qa[A-Z]/.test(n)); // ฟังก์ชันคำนวณเกณฑ์ (pure) จาก Criteria.gs
  assert.deepEqual(pub.filter((n) => !pure.includes(n)), ['apiAppReopen', 'apiAssign', 'apiAssignList', 'apiCaseList', 'apiCaseSave', 'apiDocRequest', 'apiDocRequestCancel', 'apiDriveRoot', 'apiIntakeDashboard', 'apiItemStats', 'apiItemStatsExport', 'apiLogout', 'apiMe', 'apiMyWork', 'apiPresentApp', 'apiPresentFile', 'apiPresentList', 'apiPresentPdfLib', 'apiProgressDashboard', 'apiProgressExport', 'apiRegionAssign', 'apiRequestCode', 'apiReviewFile', 'apiReviewOpen', 'apiReviewSave', 'apiReviewSubmit', 'apiReviewUnlock', 'apiReviewWithdraw', 'apiVerifyCode', 'checkStaffSystem', 'doGet', 'include', 'setupStaff']);
  for (const n of pure) assert.equal(typeof g.ctx[n], 'function');
  throws(() => g.call('include', '../src/Api'), /ไม่พบไฟล์/);
  assert.match(g.call('include', 's_css'), /<style>/);
});

test('ชื่อฟังก์ชัน/ตัวแปรใน staff/ ไม่ซ้ำกับไฟล์ร่วมจาก src/ (Apps Script ใช้ global เดียวกัน)', () => {
  const decl = (f) => [...readFileSync(f, 'utf8').matchAll(/^(?:function|var) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const files = staffGsFiles();
  const seen = {};
  for (const f of files) for (const n of decl(f)) {
    assert.ok(!seen[n], n + ' ซ้ำใน ' + f + ' และ ' + seen[n]);
    seen[n] = f;
  }
  assert.ok(!readdirSync(STAFF).some((n) => SHARED.includes(n)));
});

test('ข้อมูลผู้สมัครที่ต้องกรอก และรายชื่อจังหวัด ตรงกับแอปผู้สมัคร · เขตสุขภาพครบ 77 จังหวัด', async () => {
  const app = makeGas();
  const g = await makeStaffGas();
  assert.deepEqual([...g.ctx.STAFF_REQUIRED_APPLICANT], [...app.ctx.REQUIRED_APPLICANT]);
  const form = readFileSync(join(SRC, 'js_form.html'), 'utf8');
  const PROVINCES = new Function('return ' + /var PROVINCES = (\[[\s\S]*?\]);/.exec(form)[1])();
  const names = g.call('staffProvinces_').map((p) => p.name);
  assert.equal(names.length, 77);
  assert.deepEqual([...names].sort(), [...PROVINCES].sort());
  assert.equal(new Set(names).size, 77);
  const idx = Object.fromEntries(names.map((n) => [n, 1]));
  assert.equal(g.ctx.staffProvinceOf_('จังหวัด นนทบุรี', idx), 'นนทบุรี');
  assert.equal(g.ctx.staffProvinceOf_('กทม.', idx), 'กรุงเทพมหานคร');
  assert.equal(g.ctx.staffProvinceOf_('นนท์', idx), '');
});

test('clasp 3.x: ไฟล์โปรเจกต์ระบบเจ้าหน้าที่อยู่ที่ราก repo (rootDir ต้องอยู่ใต้โฟลเดอร์ของไฟล์โปรเจกต์) — KBS-54', () => {
  const staffCfg = JSON.parse(readFileSync(join(ROOT, '.clasp-staff.json'), 'utf8'));
  assert.equal(staffCfg.rootDir, 'staff-dist');
  assert.ok(!existsSync(join(STAFF, '.clasp.json')), 'ห้ามมี staff/.clasp.json (clasp 3 จะหาไฟล์ใน staff/staff-dist)');
  const appCfg = JSON.parse(readFileSync(join(ROOT, '.clasp.json'), 'utf8'));
  assert.equal(appCfg.rootDir, 'src', 'ไฟล์โปรเจกต์แอปผู้สมัครไม่ถูกแตะ');
  assert.notEqual(staffCfg.scriptId || '', appCfg.scriptId, 'ห้ามชี้ไปโปรเจกต์แอปผู้สมัคร');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const k of ['staff:push', 'staff:open']) {
    assert.match(pkg.scripts[k], /npx clasp -P \.clasp-staff\.json /, k);
  }
  assert.match(pkg.scripts['staff:push'], /^npm test && node tools\/build-staff\.mjs && /, 'เทสต์ + ประกอบไฟล์ก่อน push');
});

test('build: staff-dist/ = ไฟล์ staff/ + ไฟล์ร่วมจาก src/ · manifest ใช้ Execute as Me + Anyone', () => {
  // ประกอบลงโฟลเดอร์ชั่วคราว ไม่ลบ/สร้าง staff-dist/ ในโฟลเดอร์งาน (เทสต์รันในที่อ่านอย่างเดียวได้ — KBS-56)
  const tmp = mkdtempSync(join(tmpdir(), 'qa-staff-dist-'));
  const DIST = join(tmp, 'staff-dist');
  try {
    execFileSync(process.execPath, [join(ROOT, 'tools', 'build-staff.mjs'), DIST], { stdio: 'pipe' });
    const out = readdirSync(DIST).sort();
    assert.deepEqual(out.filter((n) => /\.(gs|html|json)$/.test(n)).sort(),
      [...readdirSync(STAFF).filter((n) => /\.(gs|html|json)$/.test(n) && !/^\.clasp/.test(n)), ...SHARED].sort(), 'ครบทุกไฟล์ (รวม StaffScore.gs)');
    for (const n of readdirSync(STAFF).filter((x) => /\.(gs|html)$/.test(x))) assert.equal(readFileSync(join(DIST, n), 'utf8'), readFileSync(join(STAFF, n), 'utf8'), n);
    for (const n of SHARED) {
      assert.ok(out.includes(n), n);
      assert.equal(readFileSync(join(DIST, n), 'utf8'), readFileSync(join(SRC, n), 'utf8'));
    }
    assert.ok(out.includes('appsscript.json') && out.includes('s_index.html') && out.includes('StaffAuth.gs'));
    assert.ok(!out.some((n) => /^(Api|Code|Settings|SelfTest)\.gs$|^js_|^index\.html$/.test(n)), 'ไม่มีโค้ดแอปผู้สมัคร');
    assert.ok(!existsSync(join(DIST, '.clasp.json')));
    const mf = JSON.parse(readFileSync(join(DIST, 'appsscript.json'), 'utf8'));
    assert.deepEqual(mf.webapp, { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' });
    assert.equal(mf.timeZone, 'Asia/Bangkok');
    assert.throws(() => execFileSync(process.execPath, [join(ROOT, 'tools', 'build-staff.mjs'), DIST], { stdio: 'pipe' }), 'โฟลเดอร์ที่มีไฟล์แล้ว ไม่ลบทิ้ง');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
