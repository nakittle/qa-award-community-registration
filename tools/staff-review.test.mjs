// ทดสอบระบบเจ้าหน้าที่ ระยะ 2.1 (KBS-47): แท็บการให้คะแนน + ผู้ดูแลมอบหมายงาน + งานของฉัน
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const M = SEED.manifest;
const SENT = M.filter((m) => m.status === 'submitted');
const DRAFT = M.filter((m) => m.status !== 'submitted');
const sentOf = (code) => SENT.filter((m) => m.award === code);

async function staffGas(opts = {}) {
  const g = await makeStaffGas({ fakeClock: true, ...opts });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  // กรรมการเพิ่ม 2 คน: ดูแลเฉพาะเขต 1 กับ 11 และไม่ระบุเขต (= ทุกเขต)
  const sh = g.sheets.get('เจ้าหน้าที่');
  sh.rows.push(['area@example.com', 'ทดสอบ กรรมการ สองเขต', 'กรรมการ', 'เขต 1, 11', 'TRUE', '']);
  sh.rows.push(['any@example.com', 'ทดสอบ กรรมการ ทุกเขต', 'reviewer', '', 'TRUE', '']);
  sh.rows.push(['off@example.com', 'ทดสอบ กรรมการ ปิดใช้งาน', 'reviewer', '', 'FALSE', '']);
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
const rows = (g, tab) => { const sh = g.sheets.get(tab); return sh ? sh.rows.slice(1) : []; };
const head = (g, tab) => g.sheets.get(tab).rows[0];
const col = (g, tab, label) => head(g, tab).indexOf(label);
const inRegion = (g, ...want) => (m) => want.includes(g.ctx.qaRegionOf_(m.province));
const pick = (list, n) => list.slice(0, n).map((m) => ({ id: m.id, from: '' }));
/** ที่อยู่ เบอร์ อีเมล และชื่อบุคคลของผู้สมัคร — ไม่ส่งไปหน้าเว็บทุกหน้าของรายการ (หน้าของผู้ดูแลก็ไม่มี) */
const CONTACT = ['ที่ตั้งสถานที่ผลิต', 'โทรศัพท์', 'อีเมล', 'ผู้ประสานงาน', 'ประธาน/ผู้รับอนุญาต'];
/** ค่าในคอลัมน์ของผู้สมัครทุกราย (ไม่ระบุ = ทุกอย่างรวมชื่อสถานประกอบการและชื่อผลิตภัณฑ์ — ห้ามอยู่ในอีเมลถึงกรรมการ) */
function applicantValues(g, cols = ['ชื่อสถานประกอบการ', 'ผลิตภัณฑ์', ...CONTACT]) {
  const apps = g.sheets.get('ใบสมัคร'), H = apps.rows[0];
  return cols
    .flatMap((h) => apps.rows.slice(1).map((row) => String(row[H.indexOf(h)]).replace(/^'/, ''))).filter((v) => v.length > 3);
}
/** เรียก fn แล้วคืน {r: ผลลัพธ์, mails: อีเมลที่ส่งระหว่างนั้น} */
function mailed(g, fn) {
  const n = g.mails.length, r = fn();
  return { r, mails: g.mails.slice(n) };
}

test('แท็บใหม่ 3 แท็บ: สร้างเองเมื่อใช้ครั้งแรก หัวคอลัมน์ตามแผน · setupStaff สร้างให้ด้วยและรันซ้ำไม่ลบข้อมูล', async () => {
  const g = await staffGas({ activeUser: 'owner@example.com', effectiveUser: 'owner@example.com' });
  assert.equal(g.sheets.has('การให้คะแนน'), false);
  const admin = login(g, 'admin@example.com');
  g.call('apiAssignList', admin);
  assert.deepEqual(head(g, 'การให้คะแนน').slice(0, 5), ['เลขคำขอ', 'อีเมลกรรมการ', 'มอบหมายเมื่อ', 'มอบหมายโดย', 'สถานะ']);
  assert.ok(head(g, 'การให้คะแนน').includes('คะแนนรายข้อ (JSON)'));
  assert.ok(head(g, 'การให้คะแนน').includes('updatedAt'));
  assert.deepEqual(head(g, 'ประวัติการให้คะแนน'), ['เวลา', 'อีเมลผู้แก้', 'บทบาท', 'เลขคำขอ', 'ข้อ', 'ค่าเดิม', 'ค่าใหม่', 'เหตุผล']);
  assert.deepEqual(head(g, 'ขอเอกสารเพิ่ม'), ['เลขคำขอ', 'ขอโดย', 'ขอเมื่อ', 'ข้อที่ขอ', 'ข้อความถึงผู้สมัคร', 'กำหนดส่ง', 'ผู้สมัครส่งกลับเมื่อ', 'สถานะ']);

  g.call('apiAssign', admin, pick(sentOf('A'), 1), 'reviewer@example.com', '');
  g.call('setupStaff');
  assert.equal(rows(g, 'การให้คะแนน').length, 1, 'รันซ้ำไม่ลบงานที่มอบหมายแล้ว');
});

/** ตั้งค่าเซลล์ของคำขอในแท็บ "ใบสมัคร" */
function setApp(g, id, label, v) {
  const { rows: all } = g.sheets.get('ใบสมัคร');
  all.find((r) => String(r[0]) === id)[all[0].indexOf(label)] = v;
}

test('รายการมอบหมาย: เฉพาะผู้ดูแล · เฉพาะคำขอที่ส่งแล้ว · ไม่มีที่อยู่/เบอร์/อีเมล/ชื่อบุคคลของผู้สมัคร', async () => {
  const g = await staffGas();
  for (const who of ['reviewer@example.com', 'viewer@example.com']) {
    throws(() => g.call('apiAssignList', login(g, who)), /ไม่มีสิทธิ์/);
  }
  throws(() => g.call('apiAssignList', 'f'.repeat(64)), /หมดเวลาเข้าระบบ/);
  const r = g.call('apiAssignList', login(g, 'admin@example.com'));
  assert.equal(r.apps.length, SENT.length);
  assert.deepEqual(r.apps.map((a) => a.id).sort(), SENT.map((m) => m.id).sort());
  const allowed = ['id', 'award', 'product', 'province', 'region', 'sent', 'name', 'productName', 'self', 'folder', 'reviewer', 'status', 'assignedAt', 'checked', 'items', 'score', 'result'];
  for (const a of r.apps) for (const k of Object.keys(a)) assert.ok(allowed.includes(k), 'คีย์ที่ไม่ควรส่ง: ' + k);
  assert.deepEqual(Object.keys(r.apps[0]).sort(), allowed.slice().sort());
  // ไม่มีข้อมูลผู้สมัครหลุดไปหน้าเว็บ
  const out = JSON.stringify(r);
  for (const v of applicantValues(g, CONTACT)) assert.equal(out.includes(v), false, 'ข้อมูลผู้สมัครหลุด: ' + v);
  // คนที่รับงานได้: กรรมการทุกคน + ผู้ดูแลที่ใช้งานอยู่ (KBS-83) บอกว่าดูแลเขตไหน ใช้งานอยู่ไหม และมีงานกี่รายการ
  assert.deepEqual(r.reviewers.map((x) => x.email).sort(), ['admin@example.com', 'any@example.com', 'area@example.com', 'off@example.com', 'reviewer@example.com']);
  const area = r.reviewers.find((x) => x.email === 'area@example.com');
  assert.deepEqual(area, { email: 'area@example.com', name: 'ทดสอบ กรรมการ สองเขต', role: 'reviewer', regions: [1, 11], active: true, load: 0 });
  assert.equal(r.reviewers.find((x) => x.email === 'off@example.com').active, false);
  assert.ok(r.apps.every((a) => a.status === 'none' && a.reviewer === ''));
});

test('รายการมอบหมายบอกชื่อสถานประกอบการ ชื่อผลิตภัณฑ์ และเขตสุขภาพ (KBS-83): ตรงกับ Sheet · ยาวเกินตัดท้าย · ช่องว่างไม่พัง', async () => {
  const g = await staffGas();
  const apps = g.sheets.get('ใบสมัคร'), H = apps.rows[0];
  const cell = (id, label) => String(apps.rows.find((r) => String(r[0]) === id)[H.indexOf(label)]).replace(/^'/, '');
  const [a, b, c] = SENT;
  setApp(g, a.id, 'ชื่อสถานประกอบการ', 'ยาว'.repeat(100));
  setApp(g, b.id, 'ชื่อสถานประกอบการ', ''); setApp(g, b.id, 'ผลิตภัณฑ์', '  '); setApp(g, b.id, 'จังหวัด', 'ไม่มีจังหวัดนี้');
  setApp(g, c.id, 'ผลิตภัณฑ์', 'บรรทัดแรก\n  บรรทัดสอง');
  const list = Object.fromEntries(g.call('apiAssignList', login(g, 'admin@example.com')).apps.map((x) => [x.id, x]));
  assert.equal(list[a.id].name, 'ยาว'.repeat(40) + '…', 'เก็บ 120 ตัวอักษรแรก');
  assert.deepEqual([list[b.id].name, list[b.id].productName, list[b.id].province, list[b.id].region], ['', '', '', null]);
  assert.equal(list[c.id].productName, 'บรรทัดแรก บรรทัดสอง');
  for (const m of SENT.slice(3)) {
    const x = list[m.id];
    assert.deepEqual([x.name, x.productName], [cell(m.id, 'ชื่อสถานประกอบการ'), cell(m.id, 'ผลิตภัณฑ์')]);
    assert.equal(x.region, x.province ? g.ctx.qaRegionOf_(x.province) : null);
    if (x.province) assert.ok(x.region >= 1 && x.region <= 13, x.province);
  }
});

test('มอบหมายให้ผู้ดูแลเป็นกรรมการได้ (KBS-83): อยู่ในรายชื่อ ได้อีเมล เห็นใน "งานของฉัน" · ผู้บริหารหรือคนที่ปิดใช้งานไม่ได้', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com'), a = sentOf('A'), p = sentOf('P');
  const person = (email) => g.call('apiAssignList', admin).reviewers.find((x) => x.email === email);
  assert.deepEqual(person('admin@example.com'), { email: 'admin@example.com', name: 'ทดสอบ ผู้ดูแล', role: 'admin', regions: [], active: true, load: 0 });
  assert.equal(person('inactive@example.com'), undefined, 'ผู้ดูแลที่ปิดใช้งานและไม่มีงาน ไม่ต้องอยู่ในรายชื่อ');
  assert.equal(person('viewer@example.com'), undefined);
  const { r, mails } = mailed(g, () => g.call('apiAssign', admin, [...pick(a, 1), ...pick(p, 1)], 'admin@example.com', ''));
  assert.deepEqual([r.assigned, r.mailed, r.mailError], [2, true, '']);
  assert.deepEqual(mails.map((m) => m.to), ['admin@example.com']);
  assert.match(mails[0].body, /"งานของฉัน"/);
  assert.equal(person('admin@example.com').load, 2);
  assert.deepEqual(g.call('apiMyWork', admin).items.map((x) => x.id).sort(), [a[0].id, p[0].id].sort());
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'viewer@example.com', ''), /ไม่พบกรรมการ/);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'inactive@example.com', ''), /ปิดใช้งาน/);
  // ผู้ดูแลที่มีงานแล้วถูกปิดใช้งาน ยังต้องอยู่ในรายชื่อ ตารางจึงแสดงชื่อและป้าย "ไม่ใช้งาน" ได้
  const staff = g.sheets.get('เจ้าหน้าที่').rows;
  staff.push(['admin2@example.com', 'ทดสอบ ผู้ดูแล สอง', 'ผู้ดูแล', '6', 'TRUE', '']);
  const free = SENT.filter((m) => m.id !== a[0].id && m.id !== p[0].id), six = free.find(inRegion(g, 6)), one = free.find(inRegion(g, 1));
  const r2 = g.call('apiAssign', admin, [{ id: six.id, from: '' }, { id: one.id, from: '' }], 'admin2@example.com', '');
  assert.deepEqual([r2.assigned, r2.skipped], [2, []], 'ผู้ดูแลมอบหมายข้ามเขตได้ (KBS-171) กติกาเดียวกับกรรมการ');
  staff.at(-1)[4] = 'FALSE';
  assert.deepEqual([person('admin2@example.com').active, person('admin2@example.com').load], [false, 2]);
});

test('เปลี่ยนกรรมการของคำขอที่ส่งผลแล้ว (KBS-83): ต้องยืนยันและใส่เหตุผล · ผลกับความเห็นเดิมเก็บในประวัติ · คนใหม่เริ่มใหม่', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com'), rev = login(g, 'reviewer@example.com'), id = sentOf('A')[0].id;
  const REV = 'reviewer@example.com', items = '{"1.1":{"pass":true}}';
  g.call('apiAssign', admin, [{ id, from: '' }], REV, '');
  const tab = g.sheets.get('การให้คะแนน'), H = tab.rows[0], row = () => tab.rows.find((x) => x[0] === id);
  const val = (label) => String(row()[H.indexOf(label)]);
  for (const [k, v] of Object.entries({ 'สถานะ': 'ส่งผลแล้ว', 'เริ่มเมื่อ': '2026-12-17T09:00:00', 'ส่งเมื่อ': '2026-12-18T09:00:00', 'คะแนนรายข้อ (JSON)': items, 'คะแนนรวม': 82, 'ผลรางวัล': 'ผ่านเกณฑ์', 'ความเห็นรวม': 'ทดสอบ ความเห็น' })) {
    assert.ok(H.includes(k), 'ไม่มีคอลัมน์ ' + k); row()[H.indexOf(k)] = v;
  }
  const logs = () => rows(g, 'ประวัติการให้คะแนน'), n = logs().length;
  const assign = (email, more, why) => g.call('apiAssign', admin, [{ id, from: REV, ...more }], email, why);
  assert.deepEqual(assign('any@example.com', {}, 'x').skipped, [{ id, reason: 'ส่งผลคะแนนแล้ว เปลี่ยนกรรมการไม่ได้' }], 'ไม่ยืนยัน = ข้าม (หน้ามอบหมายงาน)');
  throws(() => assign('any@example.com', { redo: true }, ' '), /เหตุผล/);
  assert.deepEqual(assign(REV, { redo: true }, 'x').skipped, [{ id, reason: 'มอบหมายให้กรรมการคนนี้อยู่แล้ว' }], 'คนเดิม: ใช้ปลดล็อกแทน');
  assert.deepEqual([val('สถานะ'), val('อีเมลกรรมการ'), logs().length], ['ส่งผลแล้ว', REV, n], 'ยังไม่มีอะไรถูกเขียน');

  assert.deepEqual(assign('any@example.com', { redo: true }, 'กรรมการมีส่วนได้เสีย').items, [{ id, status: 'todo' }]);
  assert.deepEqual(['สถานะ', 'อีเมลกรรมการ', 'เริ่มเมื่อ', 'ส่งเมื่อ', 'คะแนนรายข้อ (JSON)', 'คะแนนรวม', 'ผลรางวัล', 'ความเห็นรวม'].map(val), ['ยังไม่เริ่ม', 'any@example.com', '', '', '', '', '', '']);
  assert.deepEqual(logs().slice(n).map((r) => r.slice(4, 8).map((v) => String(v).replace(/^'/, ''))), [
    ['กรรมการ', REV, 'any@example.com', 'กรรมการมีส่วนได้เสีย'],
    ['ผลคะแนนของกรรมการเดิม', items, '', 'กรรมการมีส่วนได้เสีย'],
    ['ความเห็นรวมของกรรมการเดิม', 'ทดสอบ ความเห็น', '', 'กรรมการมีส่วนได้เสีย']
  ]);
  throws(() => g.call('apiReviewOpen', rev, id), /ไม่ได้รับมอบหมายให้คุณ/);
  const act = g.call('apiProgressDashboard', admin, {}).activity;
  assert.ok(act.some((x) => x.what === 'มอบหมายกรรมการ') && act.every((x) => !/กรรมการเดิม/.test(x.what)), 'แถวที่เก็บผลเดิมไม่ขึ้นเป็นความเคลื่อนไหว');
});

/* ---------------- Google Drive ของผู้ดูแล (KBS-83) ---------------- */

test('โฟลเดอร์ของคำขอใน Google Drive (KBS-83): ส่งเฉพาะ id ของโฟลเดอร์คำขอนั้น · ค่าแปลกในช่อง = ไม่มีปุ่ม', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const folders = () => Object.fromEntries(g.call('apiAssignList', admin).apps.map((x) => [x.id, x.folder]));
  const all = folders();
  assert.ok(SENT.filter((m) => all[m.id]).length > SENT.length / 2, 'ข้อมูลจำลองต้องมีโฟลเดอร์');
  for (const m of SENT) if (all[m.id]) assert.ok(g.drive.folders.get(all[m.id]).name.startsWith(m.id), m.id);
  const odd = ['', 'javascript:alert(1)', 'ไม่มี', 'https://drive.google.com/drive/folders/', 'https://drive.google.com/drive/folders/abc_-9?usp=sharing"><img>'];
  odd.forEach((v, i) => setApp(g, SENT[i].id, 'โฟลเดอร์ไฟล์', v));
  const now = folders();
  assert.deepEqual(odd.map((v, i) => now[SENT[i].id]), ['', '', '', '', 'abc_-9']);
});

test('โฟลเดอร์รวมของทุกคำขอ (KBS-83): ผู้ดูแลเท่านั้น · ไล่ขึ้นจากโฟลเดอร์คำขอ ไม่ใช้ค่าของแอปผู้สมัคร · หาไม่พบหรือ Drive ล่ม = ว่าง', async () => {
  const g = await staffGas();
  for (const who of ['reviewer@example.com', 'viewer@example.com']) throws(() => g.call('apiDriveRoot', login(g, who)), /ไม่มีสิทธิ์/);
  const admin = login(g, 'admin@example.com');
  const root = g.props.get('ROOT_FOLDER_ID');
  assert.ok(root && g.drive.folders.get(root));
  g.props.delete('ROOT_FOLDER_ID'); // โปรเจกต์เจ้าหน้าที่ไม่มีค่านี้
  assert.deepEqual(g.call('apiDriveRoot', admin), { id: root });
  // โฟลเดอร์แรกเปิดไม่ได้ (ถูกลบ) → ใช้ของคำขออื่น
  const first = g.call('apiAssignList', admin).apps.find((x) => x.folder);
  g.drive.folders.delete(first.folder);
  assert.deepEqual(g.call('apiDriveRoot', admin), { id: root });
  // โครงโฟลเดอร์ไม่ตรงที่รู้จัก
  for (const f of g.drive.folders.values()) if (/^เขตสุขภาพที่/.test(f.name)) f.name = 'อื่น ๆ';
  assert.deepEqual(g.call('apiDriveRoot', admin), { id: '' });
  g.ctx.DriveApp.getFolderById = () => { throw new Error('Service error: Drive'); };
  assert.deepEqual(g.call('apiDriveRoot', admin), { id: '' });
});

test('มอบหมาย: ผู้ดูแลมอบหมายข้ามเขตได้ อีเมลบอกว่าเป็นคำขอนอกเขต (KBS-171) · ร่าง/ไม่มีคำขอ/กรรมการปิดใช้งาน ถูกปฏิเสธ', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = SENT.filter(inRegion(g, 1, 11)), far = SENT.filter(inRegion(g, 5));
  assert.ok(a.length > 2 && far.length > 1, 'ข้อมูลทดสอบต้องมีคำขอในเขต 1, 11 และ 5');
  setApp(g, far[1].id, 'จังหวัด', 'ไม่มีจังหวัดนี้');
  const sent = mailed(g, () => g.call('apiAssign', admin, [...pick(a, 2), ...pick(far, 2)], 'area@example.com', ''));
  let r = sent.r;
  assert.deepEqual([r.assigned, r.skipped, r.mailed], [4, [], true], 'คนที่ระบุเขตอื่นรับคำขอข้ามเขตได้เมื่อผู้ดูแลมอบหมาย');
  assert.deepEqual(sent.mails.map((m) => m.to), ['area@example.com'], 'กรรมการนอกเขตได้อีเมลแจ้ง');
  const line = (id) => sent.mails[0].body.split('\n').find((x) => x.includes(id));
  assert.match(line(far[0].id), /\(นอกเขตที่คุณดูแล · เขตสุขภาพที่ 5\)$/);
  assert.match(line(far[1].id), /\(นอกเขตที่คุณดูแล · ไม่รู้เขตสุขภาพ\)$/);
  assert.doesNotMatch(line(a[0].id), /นอกเขต/);
  const free = SENT.filter((m) => ![a[0].id, a[1].id, far[0].id, far[1].id].includes(m.id)).slice(0, 1);
  const any = mailed(g, () => g.call('apiAssign', admin, [...pick(free, 1), { id: DRAFT[0].id, from: '' }, { id: 'QA70-A-9999', from: '' }], 'any@example.com', ''));
  r = any.r;
  assert.equal(r.assigned, 1, 'ไม่ระบุเขต = รับได้ทุกเขต');
  assert.doesNotMatch(any.mails[0].body, /นอกเขต/, 'คนที่ดูแลทุกเขตไม่ถือว่านอกเขต');
  assert.deepEqual(r.skipped.map((s) => s.reason), ['ยังไม่ได้ส่งใบสมัคร', 'ไม่พบคำขอ']);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'off@example.com', ''), /ไม่พบกรรมการ|ปิดใช้งาน/);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'viewer@example.com', ''), /ไม่พบกรรมการ/);
  throws(() => g.call('apiAssign', admin, pick(a.slice(2), 1), 'nobody@example.com', ''), /ไม่พบกรรมการ/);
  throws(() => g.call('apiAssign', admin, [], 'reviewer@example.com', ''), /เลือกคำขอ/);
  throws(() => g.call('apiAssign', login(g, 'reviewer@example.com'), pick(a.slice(2), 1), 'reviewer@example.com', ''), /ไม่มีสิทธิ์/);

  const tab = rows(g, 'การให้คะแนน');
  assert.equal(tab.length, 5);
  const st = col(g, 'การให้คะแนน', 'สถานะ'), by = col(g, 'การให้คะแนน', 'มอบหมายโดย');
  assert.ok(tab.every((row) => row[st] === 'ยังไม่เริ่ม' && row[by] === 'admin@example.com'));
  const log = rows(g, 'ประวัติการให้คะแนน');
  assert.equal(log.length, 5, 'บันทึกประวัติทุกการมอบหมาย');
  assert.deepEqual(log[0].slice(1, 7), ['admin@example.com', 'ผู้ดูแล', a[0].id, 'กรรมการ', '', 'area@example.com']);

  const list = g.call('apiAssignList', admin);
  const mine = list.apps.find((x) => x.id === a[0].id);
  assert.equal(mine.reviewer, 'area@example.com');
  assert.equal(mine.status, 'todo');
  assert.equal(mine.assignedAt, END_DAY);
  assert.equal(list.reviewers.find((x) => x.email === 'area@example.com').load, 4);
});

test('เปลี่ยนกรรมการ: ต้องตรงกับที่ผู้ดูแลเห็น (กันมอบหมายทับกัน) · กำลังให้คะแนนต้องใส่เหตุผล · ส่งผลแล้วเปลี่ยนไม่ได้', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.call('apiAssign', admin, pick(a, 3), 'reviewer@example.com', '');
  // อีกหน้าจอยังเห็นว่า "ยังไม่มอบหมาย" → ไม่เขียนทับ
  let r = g.call('apiAssign', admin, pick(a, 1), 'any@example.com', '');
  assert.deepEqual(r.skipped, [{ id: a[0].id, reason: 'มีการมอบหมายจากหน้าจออื่นแล้ว กรุณาโหลดรายการใหม่' }]);
  // ยังไม่เริ่ม → เปลี่ยนได้ไม่ต้องมีเหตุผล
  r = g.call('apiAssign', admin, [{ id: a[0].id, from: 'reviewer@example.com' }], 'any@example.com', '');
  assert.equal(r.assigned, 1);
  // มอบหมายซ้ำคนเดิม = ไม่เปลี่ยนอะไร และบอกเหตุผล (KBS-79)
  const before = rows(g, 'ประวัติการให้คะแนน').length;
  r = g.call('apiAssign', admin, [{ id: a[0].id, from: 'any@example.com' }], 'any@example.com', '');
  assert.equal(r.assigned, 0);
  assert.deepEqual(r.skipped, [{ id: a[0].id, reason: 'มอบหมายให้กรรมการคนนี้อยู่แล้ว' }]);
  assert.equal(rows(g, 'ประวัติการให้คะแนน').length, before);

  const tab = g.sheets.get('การให้คะแนน');
  const H = tab.rows[0], st = H.indexOf('สถานะ'), items = H.indexOf('คะแนนรายข้อ (JSON)'), started = H.indexOf('เริ่มเมื่อ');
  const rowOf = (id) => tab.rows.find((x) => String(x[0]).replace(/^'/, '') === id);
  rowOf(a[1].id)[st] = 'กำลังให้คะแนน';
  rowOf(a[1].id)[items] = '{"1.1":{"pass":true}}';
  rowOf(a[1].id)[started] = '2026-12-17T09:00:00';
  rowOf(a[2].id)[st] = 'ส่งผลแล้ว';
  throws(() => g.call('apiAssign', admin, [{ id: a[1].id, from: 'reviewer@example.com' }], 'any@example.com', ''), /เหตุผล/);
  r = g.call('apiAssign', admin, [{ id: a[1].id, from: 'reviewer@example.com' }, { id: a[2].id, from: 'reviewer@example.com' }], 'any@example.com', 'กรรมการเดิมมีส่วนได้เสีย');
  assert.equal(r.assigned, 1);
  assert.equal(g.mails.at(-1).to, 'any@example.com');
  assert.doesNotMatch(g.mails.at(-1).body, /กรรมการเดิม|reviewer@example\.com/, 'เหตุผลที่เปลี่ยนและชื่อกรรมการคนเดิมไม่อยู่ในอีเมลถึงคนใหม่ (KBS-80)');
  assert.deepEqual(r.skipped, [{ id: a[2].id, reason: 'ส่งผลคะแนนแล้ว เปลี่ยนกรรมการไม่ได้' }]);
  // กรรมการใหม่เริ่มใหม่ ร่างเดิมเก็บไว้ในประวัติ
  assert.equal(rowOf(a[1].id)[st], 'ยังไม่เริ่ม');
  assert.equal(rowOf(a[1].id)[items], '');
  assert.equal(rowOf(a[1].id)[started], '');
  const log = rows(g, 'ประวัติการให้คะแนน');
  const last = log.slice(-2);
  assert.deepEqual(last[0].slice(3, 8).map((v) => String(v).replace(/^'/, '')), [a[1].id, 'กรรมการ', 'reviewer@example.com', 'any@example.com', 'กรรมการเดิมมีส่วนได้เสีย']);
  assert.deepEqual(last[1].slice(3, 6).map((v) => String(v).replace(/^'/, '')), [a[1].id, 'ร่างคะแนนของกรรมการเดิม', '{"1.1":{"pass":true}}']);
});

/* ---------------- อีเมลถึงกรรมการเมื่อได้งาน (KBS-80) ---------------- */

test('มอบหมายแล้วอีเมลถึงกรรมการ 1 ฉบับต่อครั้ง: ครบทุกคำขอที่ได้ วันครบกำหนด ลิงก์ · ไม่มีข้อมูลผู้สมัคร · ส่งหลังปลดล็อก (KBS-80)', async () => {
  const g = await staffGas();
  const url = 'https://script.google.com/macros/s/STAFF/exec';
  g.setSetting('staffUrl', url);
  g.setSetting('reviewDueDate', '28/02/2570');
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  let { r, mails } = mailed(g, () => g.call('apiAssign', admin, [...pick(a, 2), ...pick(DRAFT, 1)], 'reviewer@example.com', ''));
  assert.deepEqual([r.assigned, r.mailed, r.mailError], [2, true, '']);
  assert.deepEqual(mails.map((m) => m.to), ['reviewer@example.com'], 'รวมทุกคำขอในฉบับเดียว');
  const m = mails[0];
  assert.equal(m.lockHeld, false, 'ส่งอีเมลหลังปลดล็อก');
  assert.match(m.subject, /มอบหมายงานให้คะแนน 2 คำขอ$/);
  assert.match(m.body, /^เรียน ทดสอบ กรรมการ/);
  for (const x of a.slice(0, 2)) assert.ok(m.body.includes('- ' + x.id + ' ' + g.ctx.QA_AWARDS.annual.title), 'ต้องมีเลขคำขอและประเภทรางวัล: ' + m.body);
  assert.equal(m.body.includes(DRAFT[0].id), false, 'คำขอที่ข้ามต้องไม่อยู่ในอีเมล');
  assert.match(m.body, /ครบกำหนดส่งผลคะแนน: 28 กุมภาพันธ์ 2570/);
  assert.ok(m.body.includes(url));
  assert.match(m.body, /"งานของฉัน"/);
  assert.match(m.body, /"มีส่วนได้เสีย \/ ขอถอนตัว"/, 'บอกวิธีขอถอนตัว');
  for (const v of applicantValues(g)) assert.equal((m.subject + m.body).includes(v), false, 'ข้อมูลผู้สมัครหลุดในอีเมล: ' + v);

  // คำขอเดียว: เลขคำขออยู่ในหัวเรื่อง
  ({ r, mails } = mailed(g, () => g.call('apiAssign', admin, [{ id: a[2].id, from: '' }], 'any@example.com', '')));
  assert.deepEqual(mails.map((x) => x.to), ['any@example.com']);
  assert.ok(mails[0].subject.endsWith('มอบหมายงานให้คะแนน คำขอ ' + a[2].id), mails[0].subject);

  // ไม่มีรายการไหนมอบหมายได้ = ไม่ส่งอีเมล
  ({ r, mails } = mailed(g, () => g.call('apiAssign', admin, [{ id: a[2].id, from: 'any@example.com' }], 'any@example.com', '')));
  assert.deepEqual([r.assigned, r.mailed, r.mailError, mails.length], [0, false, '', 0]);
});

test('อีเมลถึงกรรมการ: ยังไม่ตั้งลิงก์หรือวันครบกำหนด → ไม่มีบรรทัดนั้น และบอกให้เข้าระบบด้วยอีเมลนี้ (KBS-80)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const { mails } = mailed(g, () => g.call('apiAssign', admin, pick(sentOf('A'), 1), 'reviewer@example.com', ''));
  assert.match(mails[0].body, /เข้าระบบเจ้าหน้าที่ด้วยอีเมลนี้/);
  assert.doesNotMatch(mails[0].body, /ครบกำหนด|https?:|undefined|null|NaN/);
});

test('ส่งอีเมลถึงกรรมการไม่ได้: งานยังมอบหมายแล้ว และบอกสาเหตุให้ผู้ดูแลแจ้งเอง (KBS-80)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.ctx.MailApp.getRemainingDailyQuota = () => 0;
  let { r, mails } = mailed(g, () => g.call('apiAssign', admin, pick(a, 1), 'reviewer@example.com', ''));
  assert.deepEqual([r.assigned, r.mailed, mails.length], [1, false, 0]);
  assert.match(r.mailError, /ส่งอีเมลแจ้งกรรมการไม่สำเร็จ.*โควตาอีเมลวันนี้หมด.*แจ้งกรรมการเอง/);
  g.ctx.MailApp.getRemainingDailyQuota = () => 100;
  g.ctx.MailApp.sendEmail = () => { throw new Error('Service invoked too many times for one day: email.'); };
  r = g.call('apiAssign', admin, [{ id: a[1].id, from: '' }], 'reviewer@example.com', '');
  assert.deepEqual([r.assigned, r.mailed], [1, false]);
  assert.match(r.mailError, /แจ้งกรรมการเอง/);
  assert.equal(g.call('apiAssignList', admin).apps.filter((x) => x.reviewer === 'reviewer@example.com').length, 2);
});

/** คำขอ A 1 รายการที่กรรมการให้คะแนนไป 1 ข้อแล้วขอถอนตัว → ฟังก์ชันช่วยของสถานการณ์นี้ */
async function withdrawn(prepare) {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com'), rev = login(g, 'reviewer@example.com');
  const id = sentOf('A')[0].id, REV = 'reviewer@example.com';
  g.call('apiAssign', admin, [{ id, from: '' }], REV, '');
  const open = () => g.call('apiReviewOpen', rev, id);
  const assign = (email, more) => g.call('apiAssign', admin, [{ id, from: listed().reviewer, ...more }], email, '');
  const listed = () => g.call('apiAssignList', admin).apps.find((x) => x.id === id);
  if (prepare) prepare({ g, rev, id, open });
  g.call('apiReviewWithdraw', rev, id, 'กดผิด', open().review.updatedAt);
  return { g, admin, rev, id, REV, open, assign, listed };
}
const scoreOne = ({ g, rev, id, open }) => g.call('apiReviewSave', rev, id, { items: { 1.1: { pass: true } } }, open().review.updatedAt);

test('มอบหมายคืนให้กรรมการที่เพิ่งขอถอนตัว: ไม่ยืนยัน = ข้ามพร้อมเหตุผล · ยืนยันแล้วทำต่อจากคะแนนเดิม (KBS-79)', async () => {
  const { g, admin, id, REV, rev, open, assign, listed } = await withdrawn(scoreOne);
  assert.deepEqual(listed().withdrew, [REV], 'รายการบอกหน้าเว็บว่าใครขอถอนตัวไว้');
  assert.throws(() => open(), /ขอถอนตัวจากคำขอ .* แล้ว เปิดดูไม่ได้/, 'คนที่ถอนตัวเปิดคำขอไม่ได้ จนกว่าจะได้รับมอบหมายคืน (KBS-179)');
  const day = listed().assignedAt, base = g.call('apiReviewOpen', admin, id).review.updatedAt;
  let r = assign(REV);
  assert.equal(r.assigned, 0);
  assert.equal(r.skipped[0].id, id);
  assert.match(r.skipped[0].reason, /ขอถอนตัวจากคำขอนี้แล้ว/);
  assert.equal(listed().status, 'withdraw');

  let mails;
  ({ r, mails } = mailed(g, () => assign(REV, { again: true })));
  assert.equal(r.assigned, 1);
  assert.deepEqual(r.items, [{ id, status: 'doing' }], 'บอกสถานะใหม่ให้หน้าเว็บเปลี่ยนตารางได้ทันที');
  assert.deepEqual(mails.map((m) => m.to), [REV]);
  assert.match(mails[0].body, new RegExp(id + '.*มอบหมายคืน.*คะแนนที่ให้ไว้ยังอยู่'), 'อีเมลบอกว่าได้งานเดิมคืน (KBS-80)');
  const now = open();
  assert.equal(now.review.status, 'doing');
  assert.equal(now.canEdit, true);
  assert.deepEqual(now.review.items, { 1.1: { pass: true } }, 'คะแนนที่ให้ไว้ยังอยู่');
  assert.equal(listed().assignedAt, day);
  assert.equal('withdrew' in listed(), false, 'มอบหมายคืนแล้วไม่ต้องเตือนอีก');
  assert.notEqual(now.review.updatedAt, base, 'หน้าจอที่เปิดค้างไว้ต้องรู้ว่าข้อมูลเปลี่ยน');
  g.call('apiReviewSave', rev, id, { items: { 1.2: { pass: true } } }, now.review.updatedAt);
  const last = rows(g, 'ประวัติการให้คะแนน').pop().map((v) => String(v).replace(/^'/, ''));
  assert.deepEqual(last.slice(1, 8), ['admin@example.com', 'ผู้ดูแล', id, 'กรรมการ', REV, REV, 'มอบหมายคืนหลังขอถอนตัว']);
});

test('มอบหมายคืน: ยังไม่เริ่มให้คะแนน → ยังไม่เริ่ม · ยังรอเอกสารจากผู้สมัคร → รอเอกสารเพิ่ม (KBS-79)', async () => {
  const fresh = await withdrawn();
  assert.deepEqual(fresh.assign(fresh.REV, { again: true }).items, [{ id: fresh.id, status: 'todo' }]);
  const ask = ({ g, rev, id, open }) => g.call('apiDocRequest', rev, id, { items: ['1.1'], message: 'ขอเอกสาร', due: '2026-12-25' }, open().review.updatedAt);
  const asked = await withdrawn(ask);
  assert.deepEqual(asked.assign(asked.REV, { again: true }).items, [{ id: asked.id, status: 'waiting' }]);
  assert.equal(asked.open().review.status, 'waiting');
});

test('กรรมการที่เคยขอถอนตัว: คำขออยู่กับคนอื่นแล้ว มอบหมายกลับก็ต้องยืนยัน และเริ่มให้คะแนนใหม่ (KBS-79)', async () => {
  const { id, REV, open, assign, listed } = await withdrawn(scoreOne);
  assert.deepEqual(assign('any@example.com').items, [{ id, status: 'todo' }], 'คนที่ไม่เคยถอนตัวไม่ต้องยืนยัน');
  assert.deepEqual(listed().withdrew, [REV]);
  const r = assign(REV);
  assert.equal(r.assigned, 0);
  assert.match(r.skipped[0].reason, /ขอถอนตัวจากคำขอนี้แล้ว/);
  assert.equal(listed().reviewer, 'any@example.com');
  assert.deepEqual(assign(REV, { again: true }).items, [{ id, status: 'todo' }]);
  assert.deepEqual(open().review.items, {});
  assert.equal('withdrew' in listed(), false);
});

test('งานของฉัน (ยังไม่ตั้งวันเปิดรับ จึงไม่มีงานของเขต — กรณีมีเขตอยู่ใน region-assign.test.mjs): กรรมการเห็นเฉพาะงานของตัวเอง · มีชื่อสถานประกอบการ/ผลิตภัณฑ์ (KBS-169) ไม่มีข้อมูลติดต่อผู้สมัคร · วันครบกำหนดจากแท็บตั้งค่า (ไม่ตั้ง = ไม่แสดง)', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A'), b = sentOf('B');
  g.call('apiAssign', admin, [...pick(a, 2), ...pick(b, 1)], 'reviewer@example.com', '');
  g.call('apiAssign', admin, pick(a.slice(2), 1), 'any@example.com', '');
  const rev = login(g, 'reviewer@example.com');
  let r = g.call('apiMyWork', rev);
  assert.deepEqual(r.items.map((x) => x.id).sort(), [a[0].id, a[1].id, b[0].id].sort());
  const allowed = ['id', 'award', 'product', 'status', 'name', 'productName', 'score', 'by', 'assignedAt', 'startedAt', 'submittedAt', 'checked', 'total'];
  for (const it of r.items) assert.deepEqual(Object.keys(it).sort(), allowed.slice().sort());
  const sent = JSON.stringify(r);
  for (const v of applicantValues(g, CONTACT)) assert.equal(sent.includes(v), false, 'ข้อมูลติดต่อผู้สมัครหลุด: ' + v);
  assert.deepEqual(r.others, [], 'ไม่ตั้งวันเปิดรับ: ไม่มีงานของเขต');
  const it = r.items.find((x) => x.id === a[0].id);
  const sheetRow = g.sheets.get('ใบสมัคร').objects().find((x) => x['เลขคำขอ'] === a[0].id);
  assert.deepEqual([it.name, it.productName, it.by], [String(sheetRow['ชื่อสถานประกอบการ']), String(sheetRow['ผลิตภัณฑ์']), 'ทดสอบ กรรมการ']);
  assert.deepEqual(it.score, { lo: Number(sheetRow['คะแนนประเมินตนเอง (ต่ำสุด)']), hi: Number(sheetRow['คะแนนประเมินตนเอง (สูงสุด)']) }, 'ยังไม่ให้คะแนน = ที่ผู้สมัครประเมิน (KBS-171)');
  assert.equal(it.status, 'todo');
  assert.equal(it.award, 'A');
  assert.equal(it.checked, 0);
  assert.ok(it.total > 10, 'จำนวนข้อทั้งหมดของรางวัล (คุณสมบัติ + ข้อคะแนน)');
  assert.equal(r.due, null);
  assert.equal(r.daysLeft, null);
  assert.equal(r.dueInvalid, false);
  assert.deepEqual(g.call('apiMyWork', login(g, 'area@example.com')).items, []);
  throws(() => g.call('apiMyWork', login(g, 'viewer@example.com')), /ไม่มีสิทธิ์/);

  g.setSetting('reviewDueDate', '2026-12-25');
  r = g.call('apiMyWork', rev);
  assert.equal(r.due, '2026-12-25');
  assert.equal(r.daysLeft, 7);
  g.setSetting('reviewDueDate', '31/02/2570');
  r = g.call('apiMyWork', rev);
  assert.equal(r.due, null);
  assert.equal(r.dueInvalid, true);

  // ถูกเปลี่ยนเป็นคนอื่น → หายจากงานของฉัน
  g.call('apiAssign', admin, [{ id: a[0].id, from: 'reviewer@example.com' }], 'any@example.com', '');
  assert.equal(g.call('apiMyWork', rev).items.some((x) => x.id === a[0].id), false);
  // ไม่มี Date หลุดไปหน้าเว็บ (fake โยน error ให้อยู่แล้ว) และไม่มีอีเมล/ชื่อผู้สมัคร
  const out = JSON.stringify(g.call('apiMyWork', rev));
  assert.equal(/@/.test(out), false);
});

test('แถวในแท็บการให้คะแนนที่แปลก (ผู้ดูแลพิมพ์เอง/เลขคำขอซ้ำ/สถานะผิด) ไม่ทำให้หน้าพัง', async () => {
  const g = await staffGas();
  const admin = login(g, 'admin@example.com');
  const a = sentOf('A');
  g.call('apiAssign', admin, pick(a, 1), 'reviewer@example.com', '');
  const tab = g.sheets.get('การให้คะแนน');
  tab.rows.push(['', 'reviewer@example.com', '', '', 'ยังไม่เริ่ม']);
  tab.rows.push([a[1].id, 'REVIEWER@example.com ', new Date('2026-12-01T03:00:00Z'), '', 'อะไรก็ไม่รู้', '', '', '', '', '', '', '{bad json']);
  const list = g.call('apiAssignList', admin);
  const x = list.apps.find((v) => v.id === a[1].id);
  assert.equal(x.reviewer, 'reviewer@example.com');
  assert.equal(x.status, 'todo', 'สถานะที่อ่านไม่ออกถือว่ายังไม่เริ่ม');
  assert.equal(x.assignedAt, '2026-12-01');
  const mine = g.call('apiMyWork', login(g, 'reviewer@example.com'));
  assert.equal(mine.items.length, 2);
  assert.equal(mine.items.find((v) => v.id === a[1].id).checked, 0);
});
