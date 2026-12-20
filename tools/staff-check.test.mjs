// ทดสอบตัวตรวจระบบเจ้าหน้าที่บน Sheet จริง (KBS-69): checkStaffSystem — เจ้าของระบบรันจาก Apps Script editor
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeStaffGas, STAFF, SRC } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 40, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const OWNER = { activeUser: 'owner@example.com', effectiveUser: 'owner@example.com' };
const APP_URL = 'https://script.google.com/macros/s/APPLICANT/exec';
const STAFF_URL = 'https://script.google.com/macros/s/STAFF/exec';
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

/** ระบบเจ้าหน้าที่พร้อมข้อมูลปลอม · เจ้าของสคริปต์เป็นคนรัน */
async function staffGas(opts = {}) {
  const g = await makeStaffGas({ fakeClock: true, ...OWNER, ...opts });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  return g;
}
/** ระบบที่ตั้งค่าครบทุกอย่าง: แท็บครบ · กรรมการครบทุกเขตสุขภาพ · ลิงก์ในอีเมลครบ */
async function readyGas(opts = {}) {
  const g = await staffGas(opts);
  g.call('setupStaff');
  addStaff(g, 'any@example.com', 'ทดสอบ กรรมการ ทุกเขต', 'กรรมการ', '', 'TRUE');
  g.setSetting('applicantUrl', APP_URL);
  g.setSetting('staffUrl', STAFF_URL);
  return g;
}
/** เพิ่มแถวในแท็บ "เจ้าหน้าที่" → เลขแถว */
function addStaff(g, email, name, role, regions, active) {
  return g.sheets.get('เจ้าหน้าที่').rows.push([email, name, role, regions, active, '']);
}
/** เพิ่มแถวในแท็บ "การให้คะแนน" → เลขแถว */
function addReview(g, appId, reviewer, status) {
  const sh = g.sheets.get('การให้คะแนน');
  const row = sh.rows[0].map(() => '');
  row[0] = appId; row[1] = reviewer; row[4] = status;
  return sh.rows.push(row);
}
const check = (g) => g.call('checkStaffSystem');

/** หัวข้อหนึ่งในผลตรวจ → {mark, text, details: ['! …', '✗ …']} */
function part(out, label) {
  const lines = out.split('\n');
  const i = lines.findIndex((l) => /^[✓!✗–] /.test(l) && l.slice(2).startsWith(label));
  assert.ok(i >= 0, 'ไม่พบหัวข้อ "' + label + '" ในผลตรวจ\n' + out);
  const details = [];
  for (let k = i + 1; k < lines.length && lines[k].startsWith('    '); k++) details.push(lines[k].trim());
  return { mark: lines[i][0], text: lines[i], details };
}
const has = (p, re) => assert.ok(p.details.some((d) => re.test(d)), 'ไม่พบ ' + re + ' ใน\n' + [p.text, ...p.details].join('\n'));
const last = (out) => out.split('\n').pop();

test('ตัวตรวจระบบ: เฉพาะเจ้าของสคริปต์ (ฟังก์ชันสาธารณะ เรียกผ่าน google.script.run ได้)', async () => {
  for (const activeUser of ['', 'admin@example.com']) {
    const g = await staffGas({ activeUser });
    throws(() => check(g), /checkStaffSystem ใช้ได้เฉพาะเจ้าของสคริปต์/);
  }
});

test('ตัวตรวจระบบ: ตั้งค่าครบ → ผ่านทุกข้อ และพิมพ์ผลลง Execution log', async () => {
  const g = await readyGas();
  const logs = [];
  g.ctx.console.log = (x) => logs.push(x);
  const out = check(g);
  assert.deepEqual(out.split('\n').filter((l) => /^\s*[!✗–] /.test(l)), [], out);
  assert.match(last(out), /^สรุป: ผ่านทุกข้อ/);
  assert.deepEqual(logs, [out]);
  assert.match(part(out, 'รายชื่อเจ้าหน้าที่').text, /ผู้ดูแล 1 · กรรมการ 2 · ผู้บริหาร 1/, 'ไม่นับคนที่ปิดใช้งาน');
  assert.match(part(out, 'ค่าตั้งค่า').text, /70.*80.*7 วัน.*ยังไม่ได้ตั้งวันครบกำหนดส่งผล/);
  assert.match(part(out, 'คำนวณ Dashboard').text, new RegExp('คำขอ 40 รายการ.*ส่งแล้ว ' + SENT.length));
});

test('ตัวตรวจระบบ: อ่านอย่างเดียว — ไม่สร้างแท็บ ไม่แก้หัวคอลัมน์ ไม่เขียนอะไรใน Sheet/Drive/แคช ไม่ส่งอีเมล', async () => {
  const g = await staffGas();
  // แท็บ "การให้คะแนน" รุ่นเก่า (ขาด 2 คอลัมน์) + ยังไม่มีอีก 2 แท็บ: ถ้าตัวตรวจเรียกโค้ดที่สร้าง/ปรับแท็บ จะเห็นตรงนี้
  const old = g.ctx.REVIEW_COLS.map((c) => c[1]).filter((h) => h !== 'ข้อที่ผู้ดูแลแก้' && h !== 'ผลรางวัล');
  g.ctx.staffSs_().insertSheet('การให้คะแนน').appendRow(old);
  const snap = () => JSON.stringify(g.exportState());
  const before = snap();
  const out = check(g);
  assert.equal(snap(), before);
  assert.equal(g.sheets.has('ขอเอกสารเพิ่ม'), false);
  const p = part(out, 'แท็บการให้คะแนน');
  assert.equal(p.mark, '!');
  has(p, /"การให้คะแนน" ขาด 2 คอลัมน์.*ระบบเติมให้เอง/);
  assert.match(p.text, /ยังไม่มี.*"ประวัติการให้คะแนน".*"ขอเอกสารเพิ่ม".*ระบบสร้างเอง/);
});

test('ตัวตรวจระบบ: ผลตรวจไม่มีชื่อ อีเมล เบอร์โทร ที่อยู่ หรือข้อความที่พิมพ์ในเซลล์ แม้พบปัญหาทุกหัวข้อ', async () => {
  const g = await readyGas();
  // ข้อมูลผิดทุกแท็บ: ข้อความในเซลล์ต้องไม่หลุดไปในผลตรวจ
  addStaff(g, 'ความลับหนึ่ง', 'ความลับสอง', 'ความลับสาม', 'ความลับสี่', 'ความลับห้า');
  addStaff(g, 'secret6@example.com', 'ความลับเจ็ด', 'reviewer', 'ความลับแปด', 'TRUE');
  g.sheets.get('ตั้งค่า').rows.push(['ความลับเก้า', 'ความลับสิบ', '']);
  g.setSetting('passScore', 'ความลับสิบเอ็ด');
  g.setSetting('applicantUrl', 'ความลับสิบสอง');
  g.sheets.get('ใบสมัคร').rows[0][8] = 'ความลับสิบสาม';
  addReview(g, 'QA70-A-9999', 'secret14@example.com', 'ความลับสิบห้า');
  g.sheets.get('ขอเอกสารเพิ่ม').rows[0][2] = 'ความลับสิบหก';
  const out = check(g);
  assert.ok(out.includes('✗') && out.includes('!'), out);
  const apps = g.sheets.get('ใบสมัคร'), H = apps.rows[0];
  const cells = ['อีเมล', 'ชื่อภาษาอังกฤษ', 'ประธาน/ผู้รับอนุญาต', 'ที่ตั้งสถานที่ผลิต', 'ผลิตภัณฑ์', 'ผู้ประสานงาน', 'โทรศัพท์']
    .flatMap((h) => apps.rows.slice(1).map((r) => String(r[H.indexOf(h)])))
    .concat(apps.rows.slice(1).map((r) => String(r[8])))
    .concat(g.sheets.get('เจ้าหน้าที่').rows.slice(1).flatMap((r) => [String(r[0]), String(r[1])]))
    .map((v) => v.replace(/^'/, '')).filter((v) => v.length > 3);
  assert.ok(cells.length > 100, 'มีข้อมูลให้ตรวจจริง');
  for (const v of cells) assert.equal(out.includes(v), false, 'หลุดในผลตรวจ: ' + v);
  assert.doesNotMatch(out, /ความลับ|secret|@/);
});

test('ตัวตรวจระบบ: ยังไม่ได้ใส่ SPREADSHEET_ID → บอกวิธีแก้ และไม่ตรวจข้ออื่นต่อ', async () => {
  const g = await makeStaffGas(OWNER);
  const out = check(g);
  const p = part(out, 'เปิด Google Sheet');
  assert.equal(p.mark, '✗');
  has(p, /SPREADSHEET_ID/);
  assert.equal(out.split('\n').filter((l) => /^[✓!✗–] /.test(l)).length, 1, out);
  assert.match(last(out), /^สรุป: ต้องแก้ 1 ข้อ/);
});

test('ตัวตรวจระบบ: แท็บของแอปผู้สมัครหาย/หัวคอลัมน์ถูกแก้ → ต้องแก้ บอกแท็บและคอลัมน์ · ข้ออื่นยังตรวจต่อ', async () => {
  const g = await readyGas();
  g.sheets.delete('ไฟล์แนบ');
  g.sheets.get('ใบสมัคร').rows[0][2] = 'state';
  const out = check(g);
  const p = part(out, 'แท็บของแอปผู้สมัคร');
  assert.equal(p.mark, '✗');
  has(p, /ไม่พบแท็บ "ไฟล์แนบ"/);
  has(p, /"ใบสมัคร" คอลัมน์ที่ 3 ควรเป็น "สถานะ"/);
  assert.equal(part(out, 'รายชื่อเจ้าหน้าที่').mark, '✓');
  // คอลัมน์ที่ผู้ดูแลเพิ่มเองต่อท้ายไม่ใช่ปัญหา
  const ok = await readyGas();
  ok.sheets.get('ใบสมัคร').rows[0].push('หมายเหตุของทีม');
  assert.equal(part(check(ok), 'แท็บของแอปผู้สมัคร').mark, '✓');
});

test('ตัวตรวจระบบ: หัวคอลัมน์แท็บการให้คะแนนถูกเปลี่ยนชื่อ → ต้องแก้ และไม่อ่านงานที่มอบหมายจากคอลัมน์ที่เลื่อน', async () => {
  const g = await readyGas();
  addReview(g, SENT[0].id, 'any@example.com', 'ยังไม่เริ่ม');
  g.sheets.get('การให้คะแนน').rows[0][4] = 'สถานะงาน';
  const out = check(g);
  const p = part(out, 'แท็บการให้คะแนน');
  assert.equal(p.mark, '✗');
  has(p, /"การให้คะแนน" คอลัมน์ที่ 5 ควรเป็น "สถานะ"/);
  assert.equal(part(out, 'งานที่มอบหมาย').mark, '–');
});

test('ตัวตรวจระบบ: รายชื่อเจ้าหน้าที่ที่พิมพ์ผิด บอกเลขแถวและผลที่เกิดขึ้น', async () => {
  const g = await readyGas();
  const role = addStaff(g, 'r1@example.com', 'ทดสอบ', 'กรรมกาน', '', 'TRUE');
  const mail = addStaff(g, 'r2 example.com', 'ทดสอบ', 'reviewer', '', 'TRUE');
  const dup = addStaff(g, 'Admin@Example.com', 'ทดสอบ', 'viewer', '', 'TRUE');
  const act = addStaff(g, 'r3@example.com', 'ทดสอบ', 'reviewer', '', 'เปิด');
  const part1 = addStaff(g, 'r4@example.com', 'ทดสอบ', 'reviewer', '4, 5-6, ภาคเหนือ', 'TRUE');
  const none = addStaff(g, 'r5@example.com', 'ทดสอบ', 'reviewer', 'A,B', 'TRUE'); // รหัสรางวัลจากคอลัมน์เดิม
  const boss = addStaff(g, 'r7@example.com', 'ทดสอบ', 'ผู้ดูแล', '14', 'TRUE'); // ผู้ดูแลรับงานได้ ช่องนี้จึงมีผล (KBS-83)
  const view = addStaff(g, 'r8@example.com', 'ทดสอบ', 'ผู้บริหาร', '4', 'TRUE');
  const off = addStaff(g, 'r6@example.com', 'ทดสอบ', 'อะไรก็ได้', 'zzz', 'FALSE');
  g.sheets.get('เจ้าหน้าที่').rows.push(['', '', '', '', '', ''], ['', '', '', '', '', 'โน้ตของทีม']);
  const p = part(check(g), 'รายชื่อเจ้าหน้าที่');
  assert.equal(p.mark, '!');
  has(p, new RegExp('^! แถว ' + role + ': .*บทบาท.*เข้าระบบไม่ได้'));
  has(p, new RegExp('^! แถว ' + mail + ': .*อีเมล.*เข้าระบบไม่ได้'));
  has(p, new RegExp('^! แถว ' + dup + ': อีเมลซ้ำ'));
  has(p, new RegExp('^! แถว ' + act + ': .*"ใช้งานอยู่".*ปิดใช้งาน'));
  has(p, new RegExp('^! แถว ' + part1 + ': .*"เขตสุขภาพที่ดูแล".*อ่านได้เป็น เขต 4, 5, 6$'));
  has(p, new RegExp('^! แถว ' + none + ': .*"เขตสุขภาพที่ดูแล".*อ่านได้เป็น ทุกเขต$'));
  has(p, new RegExp('^! แถว ' + boss + ': .*"เขตสุขภาพที่ดูแล".*อ่านได้เป็น ทุกเขต$'));
  has(p, new RegExp('^! แถว ' + view + ': ผู้บริหารเห็นทุกเขต.*"เขตสุขภาพที่ดูแล" ไม่มีผล$'));
  assert.ok(!p.details.some((d) => d.includes('แถว ' + off)), 'คนที่ปิดใช้งานและแถวว่างไม่ต้องเตือน');
  assert.equal(p.details.length, 8, p.details.join('\n'));
});

test('ตัวตรวจระบบ: ไม่มีผู้ดูแล → ต้องแก้ · เขตที่ยังไม่มีกรรมการ → ควรดู · หัวคอลัมน์หาย → ควรดู', async () => {
  const g = await staffGas();
  const sh = g.sheets.get('เจ้าหน้าที่');
  sh.rows.find((r) => r[0] === 'admin@example.com')[4] = 'FALSE';
  sh.rows.find((r) => r[0] === 'reviewer@example.com')[3] = '1-11';
  sh.rows[0][3] = 'ประเภทรางวัลที่ดูแล';
  const p = part(check(g), 'รายชื่อเจ้าหน้าที่');
  assert.equal(p.mark, '✗');
  has(p, /^✗ ไม่มีผู้ดูแลที่ใช้งานอยู่/);
  has(p, /^! ยังไม่มีกรรมการดูแลเขตสุขภาพที่ 12, 13$/);
  has(p, /^! ไม่พบหัวคอลัมน์ "เขตสุขภาพที่ดูแล"/);
  sh.rows.find((r) => r[0] === 'reviewer@example.com')[4] = 'FALSE';
  has(part(check(g), 'รายชื่อเจ้าหน้าที่'), /^! ยังไม่มีกรรมการที่ใช้งานอยู่ — มอบหมายได้เฉพาะผู้ดูแล$/);
  g.sheets.delete('เจ้าหน้าที่');
  const gone = part(check(g), 'รายชื่อเจ้าหน้าที่');
  assert.equal(gone.mark, '✗');
  has(gone, /ไม่พบแท็บ "เจ้าหน้าที่".*setupStaff/);
});

test('ตัวตรวจระบบ: ค่าตั้งค่าที่พิมพ์ผิด (ระบบใช้ค่าเริ่มต้นแทนโดยไม่แจ้ง) บอกชื่อค่าและค่าที่ใช้จริง', async () => {
  const bad = { passScore: ['เจ็ดสิบ', /ใช้ 70/], passScoreB: ['80%', /ใช้ 80/], docRequestDays: ['90', /ใช้ 7/], staffCodesPerEmailDay: ['0', /ใช้ 5/],
    staffCodesPerDay: ['ไม่จำกัด', /ใช้ 50/], reviewDueDate: ['31 พ.ค. 2570', /วันที่/], reviewNoteBelowSelf: ['บังคับ', /FALSE/] };
  for (const [key, [value, re]] of Object.entries(bad)) {
    const g = await readyGas();
    g.setSetting(key, value);
    const p = part(check(g), 'ค่าตั้งค่า');
    assert.equal(p.mark, '!', key);
    assert.equal(p.details.length, 1, key + '\n' + p.details.join('\n'));
    assert.match(p.details[0], new RegExp('^! ' + key + ' '));
    assert.match(p.details[0], re, key);
  }
  const good = await readyGas();
  for (const [k, v] of Object.entries({ passScore: '75', passScoreB: '85.5', docRequestDays: '14', staffCodesPerEmailDay: '20', staffCodesPerDay: '1,000', reviewDueDate: '31/05/2570', reviewNoteBelowSelf: 'FALSE' })) good.setSetting(k, v);
  const ok = part(check(good), 'ค่าตั้งค่า');
  assert.equal(ok.mark, '✓', ok.details.join('\n'));
  assert.match(ok.text, /75.*85\.5.*14 วัน.*2027-05-31/);
  const over = await readyGas();
  over.setSetting('passScore', '700');
  has(part(check(over), 'ค่าตั้งค่า'), /^! passScore .*เกิน 100/);
});

test('ตัวตรวจระบบ: ชื่อค่าตั้งค่าสะกดผิดหรือใส่ซ้ำ บอกเลขแถว', async () => {
  const g = await readyGas();
  const rows = g.sheets.get('ตั้งค่า').rows;
  const typo = rows.push(['passscore', '75', '']);
  rows.push(['', '', 'หมายเหตุของทีม']);
  rows.push(['passScore', '75', '']);
  const dup = rows.push(['passScore', '72', '']);
  const p = part(check(g), 'ค่าตั้งค่า');
  has(p, new RegExp('^! แถว ' + typo + ': .*ไม่รู้จัก'));
  has(p, new RegExp('^! แถว ' + dup + ': passScore .*ซ้ำ.*แถวล่างสุด'));
  assert.equal(p.details.length, 2, p.details.join('\n'));
  assert.match(p.text, /72/, 'ค่าที่แสดงคือค่าที่ระบบใช้จริง');
});

test('ตัวตรวจระบบ: รายชื่อค่าตั้งค่าที่รู้จัก ครบทุกค่าที่โค้ดทั้งสองแอปอ่าน', async () => {
  const g = await staffGas();
  const known = g.ctx.staffKnownSettings_();
  const code = [SRC, STAFF].flatMap((d) => readdirSync(d).filter((n) => n.endsWith('.gs')).map((n) => readFileSync(join(d, n), 'utf8'))).join('\n');
  const used = new Set([...code.matchAll(/(?:getSetting_|codeCap_|capKb_)\('([A-Za-z]+)'/g)].map((m) => m[1]));
  assert.ok(used.size > 10);
  for (const k of [...used, 'passScore', 'passScoreB']) assert.ok(known.includes(k), k);
});

test('ตัวตรวจระบบ: ลิงก์ในอีเมลว่าง/ไม่ใช่ https/เป็นลิงก์ทดสอบ/ใส่ลิงก์เดียวกันสองช่อง → ควรดู', async () => {
  const run = async (app, staff) => {
    const g = await readyGas();
    g.setSetting('applicantUrl', app);
    g.setSetting('staffUrl', staff);
    return part(check(g), 'ลิงก์ในอีเมล');
  };
  assert.equal((await run(APP_URL, STAFF_URL)).mark, '✓');
  const empty = await run('', '');
  assert.equal(empty.mark, '!');
  has(empty, /^! applicantUrl ยังว่าง.*ผู้สมัคร/);
  has(empty, /^! staffUrl ยังว่าง.*กรรมการ/);
  has(await run('script.google.com/macros/s/X/exec', STAFF_URL), /^! applicantUrl .*https:\/\//);
  has(await run(APP_URL, STAFF_URL.replace('/exec', '/dev')), /^! staffUrl .*\/dev.*\/exec/);
  has(await run(STAFF_URL, STAFF_URL), /ลิงก์เดียวกัน/);
});

test('ตัวตรวจระบบ: ลองเปิดไฟล์หลักฐานล่าสุดใน Drive — เปิดไม่ได้/อยู่ในถังขยะ → ต้องแก้ · ไม่มีไฟล์ → ยังตรวจไม่ได้', async () => {
  const files = (g) => g.sheets.get('ไฟล์แนบ');
  const g = await readyGas();
  assert.equal(part(check(g), 'เปิดไฟล์หลักฐาน').mark, '✓');
  // ไฟล์ล่าสุดที่ยังใช้งาน: ข้ามแถวที่ลบแล้ว
  const H = files(g).rows[0], st = H.indexOf('สถานะ'), fid = H.indexOf('fileId');
  files(g).rows.push(H.map((h, i) => (i === st ? 'ลบแล้ว' : i === fid ? 'deleted' : 'x')));
  assert.equal(part(check(g), 'เปิดไฟล์หลักฐาน').mark, '✓');
  let row = files(g).rows.length - 1;
  while (files(g).rows[row][st] === 'ลบแล้ว') row--;
  const id = files(g).rows[row][fid];
  g.drive.files.get(id).trashed = true;
  const bin = part(check(g), 'เปิดไฟล์หลักฐาน');
  assert.equal(bin.mark, '✗');
  has(bin, new RegExp('แถว ' + (row + 1) + ' .*ถังขยะ'));
  g.drive.files.delete(id);
  const gone = part(check(g), 'เปิดไฟล์หลักฐาน');
  assert.equal(gone.mark, '✗');
  has(gone, new RegExp('แถว ' + (row + 1) + ' .*เปิดไม่ได้'));
  files(g).rows.splice(1);
  assert.equal(part(check(g), 'เปิดไฟล์หลักฐาน').mark, '–');
  assert.match(last(check(g)), /ยังตรวจไม่ได้ 1 ข้อ/);
});

test('ตัวตรวจระบบ: โควตาอีเมลเหลือน้อยหรือส่งรหัสครบเพดาน → ต้องแก้ (เจ้าหน้าที่เข้าระบบไม่ได้)', async () => {
  const ok = await readyGas({ mailQuota: 50 });
  ok.props.set('STAFF_OTP_DAY', JSON.stringify({ day: END_DAY, n: 3, by: {} }));
  const p = part(check(ok), 'อีเมลรหัสเข้าระบบ');
  assert.equal(p.mark, '✓');
  assert.match(p.text, /3\/50.*เหลือ 50 ฉบับ/);
  const low = part(check(await readyGas({ mailQuota: 49 })), 'อีเมลรหัสเข้าระบบ');
  assert.equal(low.mark, '✗');
  has(low, /เหลือ 49 ฉบับ.*เข้าระบบไม่ได้/);
  const full = await readyGas();
  full.props.set('STAFF_OTP_DAY', JSON.stringify({ day: END_DAY, n: 50, by: {} }));
  has(part(check(full), 'อีเมลรหัสเข้าระบบ'), /^✗ .*ครบ 50 ฉบับ.*staffCodesPerDay/);
});

test('ตัวตรวจระบบ: Dashboard — คำขอที่ประเภทรางวัลไม่รู้จัก/ข้อมูลหรือคะแนนอ่านไม่ได้ นับเป็นจำนวน', async () => {
  const g = await readyGas();
  const apps = g.sheets.get('ใบสมัคร');
  apps.rows[1][apps.rows[0].indexOf('ประเภทรางวัล')] = 'zzz';
  const BAD = { toString: 1 }; // String() กับค่านี้โยน TypeError
  const add = (id, status, applicant) => apps.rows.push(g.ctx.objToRow_(g.ctx.APP_COLS, { id, award: 'annual', status, json: JSON.stringify({ applicant }) }));
  add('QA70-A-9001', 'ร่าง', { productType: 'food', province: BAD });
  add('QA70-A-9002', 'ส่งแล้ว', { productType: 'food', name: BAD });
  addReview(g, 'QA70-A-9002', 'any@example.com', 'ส่งผลแล้ว');
  const p = part(check(g), 'คำนวณ Dashboard');
  assert.equal(p.mark, '!');
  has(p, /^! 1 รายการไม่ถูกนับ.*ไม่รู้จัก.*"ประเภทรางวัล"/);
  has(p, /^! อ่านข้อมูลคำขอไม่ครบ 1 รายการ/);
  has(p, /^! อ่านคะแนนไม่ได้ 1 รายการ/);
  assert.match(p.text, /คำขอ 41 รายการ/);
});

test('ตัวตรวจระบบ: งานที่มอบหมาย — แถวทดสอบที่ค้าง เลขคำขอซ้ำ กรรมการที่ไม่ใช้งาน และสถานะที่อ่านไม่ออก', async () => {
  const g = await readyGas();
  assert.match(part(check(g), 'งานที่มอบหมาย').text, /^✓ .*ยังไม่มีการมอบหมาย/);
  const [a, b, c, d, e] = SENT;
  addReview(g, a.id, 'any@example.com', 'ส่งผลแล้ว');
  addReview(g, e.id, 'admin@example.com', 'กำลังให้คะแนน'); // ผู้ดูแลเป็นกรรมการได้ (KBS-83) ไม่ต้องเตือน
  const dup1 = addReview(g, b.id, 'any@example.com', 'ยังไม่เริ่ม');
  const dup2 = addReview(g, b.id, 'any@example.com', 'ยังไม่เริ่ม');
  const gone = addReview(g, 'QA70-A-9998', 'any@example.com', 'ยังไม่เริ่ม');
  const off = addReview(g, c.id, 'inactive@example.com', 'กำลังให้คะแนน');
  const odd = addReview(g, d.id, 'any@example.com', 'เสร็จ');
  const docs = g.sheets.get('ขอเอกสารเพิ่ม');
  const doc = docs.rows.push(['QA70-B-9998', 'any@example.com', '', '1.1', 'x', '2026-12-25', '', 'รอผู้สมัคร']);
  const p = part(check(g), 'งานที่มอบหมาย');
  assert.equal(p.mark, '!');
  assert.match(p.text, /มอบหมายแล้ว 6 รายการ.*ส่งผลแล้ว 1/);
  has(p, new RegExp('"การให้คะแนน" แถว ' + gone + ': ไม่มีคำขอเลขนี้.*ลบ.*ก่อนเปิดรับ'));
  has(p, new RegExp('"ขอเอกสารเพิ่ม" แถว ' + doc + ': ไม่มีคำขอเลขนี้'));
  has(p, new RegExp('"การให้คะแนน" แถว ' + dup1 + ', ' + dup2 + ': เลขคำขอซ้ำ'));
  has(p, new RegExp('"การให้คะแนน" แถว ' + off + ': กรรมการ.*มอบหมายใหม่'));
  has(p, new RegExp('"การให้คะแนน" แถว ' + odd + ': .*สถานะ.*ยังไม่เริ่ม'));
  assert.equal(p.details.length, 5, p.details.join('\n'));
});

test('ตัวตรวจระบบ: แถวที่มีปัญหาเยอะ แสดง 10 แถวแรกแล้วบอกจำนวนที่เหลือ', async () => {
  const g = await readyGas();
  for (let i = 0; i < 13; i++) addReview(g, 'QA70-P-9' + String(i).padStart(3, '0'), 'any@example.com', 'ยังไม่เริ่ม');
  has(part(check(g), 'งานที่มอบหมาย'), /แถว 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 และอีก 3 แถว: ไม่มีคำขอเลขนี้/);
});
