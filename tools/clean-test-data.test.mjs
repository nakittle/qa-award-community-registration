// KBS-191 เมนู "ลบข้อมูลทดสอบ (ก่อนเปิดรับ)": ลบใบก่อน 25 ธ.ค. ถามก่อนลบใบของทีมงาน และไม่แตะใบจริง
// ข้อมูลปลอมจาก tools/seed.mjs — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { seedReviews } from './seed-reviews.mjs';
import { seedState } from './seed.mjs';

const SEED = seedState({ n: 90, seed: 2570, endDay: '2026-12-26' });
const TABS = ['ใบสมัคร', 'ไฟล์แนบ', 'การให้คะแนน', 'ประวัติการให้คะแนน', 'ขอเอกสารเพิ่ม', 'ตรวจประวัติคดี'];
const TEAM = 'admin+uat1@example.com'; // แท็บเจ้าหน้าที่มี admin@example.com
const val = (v) => String(v == null ? '' : v).replace(/^'/, '');
const col = (g, tab, label) => { const sh = g.sheets.get(tab); return sh ? sh.rows[0].indexOf(label) : -1; };
const rowsOf = (g, tab) => (g.sheets.get(tab) ? g.sheets.get(tab).rows.slice(1).filter((r) => val(r[0]) !== '' || r.length > 1) : []);
const idsIn = (g, tab) => rowsOf(g, tab).map((r) => val(r[col(g, tab, 'เลขคำขอ')]));

/** ใบทดสอบเก่า + ใบของทีมงาน (ตั้งแต่ 25 ธ.ค.) + ใบจริง (ตั้งแต่ 25 ธ.ค.) พร้อมคะแนน/ขอเอกสารของระบบเจ้าหน้าที่ */
async function setup(day = '2026-12-26') {
  const s = await makeStaffGas({ fakeClock: true });
  s.importState(JSON.parse(JSON.stringify(SEED.state)));
  s.clock.offset = Date.parse('2026-12-26T12:00:00+07:00') - Date.now();
  seedReviews(s);
  const g = makeGas({ fakeClock: true });
  g.importState(s.exportState());
  g.clock.offset = Date.parse(day + 'T13:00:00+07:00') - Date.now();
  const at = col(g, 'ใบสมัคร', 'สร้างเมื่อ'), em = col(g, 'ใบสมัคร', 'อีเมล');
  const rows = rowsOf(g, 'ใบสมัคร');
  const withFiles = new Set(idsIn(g, 'ไฟล์แนบ')), scored = new Set(idsIn(g, 'การให้คะแนน'));
  rows.forEach((r) => { r[at] = "'2026-12-20T10:00:00.000"; });
  const picks = rows.filter((r) => withFiles.has(val(r[0])) && scored.has(val(r[0]))).slice(0, 5);
  const real = picks.slice(0, 2), team = picks.slice(2, 4), odd = picks[4];
  real.forEach((r, i) => { r[at] = "'2026-12-25T00:00:0" + i + '.000'; r[em] = "'real" + i + '@example.net'; });
  team.forEach((r) => { r[at] = "'2026-12-25T18:00:00.000"; r[em] = "'" + TEAM; });
  odd[at] = 'ไม่ทราบ'; // อ่านวันที่ไม่ออก = เก็บไว้
  const id = (r) => val(r[0]);
  const kept = [...real, odd].map(id), old = rows.map(id).filter((x) => ![...real, ...team, odd].map(id).includes(x));
  return { g, kept, team: team.map(id), old, all: rows.map(id) };
}
const run = (g, ...answers) => { g.answers.push(...answers); g.asOwner(() => g.call('cleanTestData')); return g.alerts.at(-1); };
const image = (g) => JSON.stringify([...g.sheets].map(([n, s]) => [n, s.rows]).concat([...g.props], [...g.drive.folders.values(), ...g.drive.files.values()].map((x) => [x.name, !!x.trashed])));
/** ไฟล์ที่ยังใช้อยู่ของแต่ละใบต้องไม่อยู่ในถังขยะ (รวมโฟลเดอร์ที่ครอบอยู่) */
const alive = (g, id) => {
  const f = g.sheets.get('ไฟล์แนบ'), fid = f.rows[0].indexOf('fileId'), st = f.rows[0].indexOf('สถานะ');
  const mine = rowsOf(g, 'ไฟล์แนบ').filter((r) => val(r[0]) === id && val(r[st]) !== 'ลบแล้ว');
  assert.ok(mine.length, id + ' ต้องมีไฟล์');
  return mine.every((r) => {
    let x = g.drive.files.get(val(r[fid]));
    while (x) { if (x.trashed) return false; x = g.drive.folders.get(x.parent); }
    return true;
  });
};

test('ลบใบก่อน 25 ธ.ค. และใบทีมงานที่ยืนยัน · ใบจริงอยู่ครบทุกแท็บและไฟล์ไม่หาย · เลขคำขอเริ่มใหม่', async () => {
  const { g, kept, team, old } = await setup();
  const before = Object.fromEntries(TABS.map((t) => [t, rowsOf(g, t).filter((r) => kept.includes(val(r[col(g, t, 'เลขคำขอ')])))]));
  const beforeText = JSON.stringify(before);
  assert.ok(old.length > 50 && kept.every((id) => alive(g, id)));
  g.sheets.get('ไฟล์แนบ').rows.push(["'QA70-A-9999", "'1"]); // แถวกำพร้า: ไม่มีใบสมัครแล้ว
  const real = g.ctx.createSession_('real0@example.net', true).token, uat = g.ctx.createSession_(TEAM, true).token;

  g.props.set('STORAGE_WARNED', '1');
  const msg = run(g, 'YES', { button: 'OK', text: ' ' + (old.length + team.length) + ' ' });
  assert.match(msg, new RegExp('ลบแล้ว ' + (old.length + team.length) + ' ใบ'));
  assert.match(msg, /เริ่มนับเลขคำขอใหม่แล้ว/);
  assert.ok(g.alerts.at(-2).includes('ไม่มีใบสมัครแล้ว 1 แถว') && !g.props.has('STORAGE_WARNED'), g.alerts.at(-2));
  assert.deepEqual(idsIn(g, 'ใบสมัคร').sort(), [...kept].sort());
  for (const t of TABS) assert.ok(idsIn(g, t).every((id) => kept.includes(id)), 'เหลือเฉพาะใบจริงในแท็บ ' + t);
  assert.equal(JSON.stringify(Object.fromEntries(TABS.map((t) => [t, rowsOf(g, t)]))), beforeText, 'แถวของใบจริงไม่เปลี่ยนแม้แต่ช่องเดียว');
  for (const id of kept) assert.ok(alive(g, id), 'ไฟล์ของ ' + id + ' ยังอยู่');
  const left = [...g.drive.folders.values()].filter((f) => !f.trashed && /^QA70-/.test(f.name)).map((f) => f.name.split(' ')[0]);
  assert.ok(left.every((id) => kept.includes(id) || ![...old, ...team].includes(id)), 'โฟลเดอร์ใบทดสอบอยู่ในถังขยะ: ' + left);
  assert.ok(!g.drive.folders.get(g.props.get('ROOT_FOLDER_ID')).trashed);
  assert.equal(g.call('apiLogin', real).apps.length, 1, 'ผู้สมัครจริงยังเข้าระบบอยู่');
  assert.throws(() => g.call('apiLogin', uat), /หมดเวลาเข้าระบบ/);
  // เลขใหม่เริ่มจากเลขว่างตัวแรก ไม่ชนใบที่เก็บไว้
  const next = g.call('apiCreateApp', real, 'annual', g.ctx.TERMS_VERSION).id;
  assert.ok(!kept.includes(next) && Number(next.slice(-4)) <= kept.length + 1, next);
  // กดซ้ำ: ไม่มีอะไรให้ลบ
  assert.match(run(g), /ไม่มีข้อมูลทดสอบให้ลบ/);
});

test('ตอบว่าใบทีมงานไม่ใช่ใบทดสอบ = เก็บไว้ · กล่องบอกเลขครบทั้งใบที่ลบและเก็บ ไม่มีชื่อหรืออีเมล', async () => {
  const { g, kept, team, old } = await setup();
  run(g, 'NO', { button: 'OK', text: String(old.length) });
  assert.deepEqual(idsIn(g, 'ใบสมัคร').sort(), [...kept, ...team].sort());
  const all = g.alerts.join('\n');
  for (const id of [...old, ...team, ...kept]) assert.ok(all.includes(id), id);
  assert.doesNotMatch(all, /@|วิสาหกิจ|0800/);
});

test('ยกเลิก ปิดกล่อง พิมพ์ตัวเลขผิด หรือเลยวันที่ 27 ธ.ค. = ไม่มีอะไรเปลี่ยน · เรียกจากเว็บไม่ได้', async () => {
  const { g, old } = await setup();
  const before = image(g);
  for (const a of [['CANCEL'], ['CLOSE'], ['NO', { button: 'CANCEL', text: String(old.length) }], ['NO', { button: 'CLOSE', text: '' }], ['NO', { button: 'OK', text: String(old.length + 1) }], ['NO', { button: 'OK', text: '' }]]) {
    run(g, ...a);
    assert.equal(image(g), before, JSON.stringify(a));
  }
  assert.throws(() => g.call('cleanTestData'), /เมนู QA Award ใน Google Sheet เท่านั้น/);
  assert.equal(image(g), before);
  const late = await setup('2026-12-28'), was = image(late.g);
  assert.match(run(late.g), /27 ธ\.ค\. 2569 เท่านั้น/);
  assert.equal(image(late.g), was);
});

test('Drive ล้มที่บางใบ: ใบนั้นไม่ถูกลบแถว ไม่เริ่มนับเลขใหม่ · กดซ้ำแล้วครบ', async () => {
  const { g, kept, team, old } = await setup();
  const real = g.ctx.trashAppFiles_, bad = old[3], seq = g.props.get('SEQ_A');
  g.ctx.trashAppFiles_ = (o, ...x) => { if (o.id === bad) throw new Error('Drive ขัดข้อง'); return real(o, ...x); };
  const msg = run(g, 'YES', { button: 'OK', text: String(old.length + team.length) });
  assert.match(msg, new RegExp('ยังไม่ลบ: ' + bad));
  assert.match(msg, /ยังไม่เริ่มนับเลขคำขอใหม่/);
  assert.deepEqual(idsIn(g, 'ใบสมัคร').sort(), [...kept, bad].sort());
  assert.equal(g.props.get('SEQ_A'), seq);
  g.ctx.trashAppFiles_ = real;
  assert.match(run(g, { button: 'OK', text: '1' }), /ลบแล้ว 1 ใบ[^]*เริ่มนับเลขคำขอใหม่แล้ว/);
  assert.deepEqual(idsIn(g, 'ใบสมัคร').sort(), [...kept].sort());
});

test('หัวคอลัมน์ของแท็บอื่นถูกแก้: หยุดก่อนลบแถวใด', async () => {
  const { g, old, team } = await setup();
  const head = g.sheets.get('ตรวจประวัติคดี') ? 'ตรวจประวัติคดี' : 'การให้คะแนน';
  g.sheets.get(head).rows[0].reverse();
  const before = image(g);
  assert.throws(() => run(g, 'YES', { button: 'OK', text: String(old.length + team.length) }), /หยุดชั่วคราว/);
  assert.equal(image(g), before);
});

test('ใบเลขซ้ำกันสองแถวที่วันที่ต่างกัน = เก็บไว้ · หมดเวลา = บอกให้กดซ้ำ', async () => {
  const { g, kept, team, old } = await setup();
  const sh = g.sheets.get('ใบสมัคร'), at = col(g, 'ใบสมัคร', 'สร้างเมื่อ'), dup = old[0];
  const copy = [...sh.rows.find((r) => val(r[0]) === dup)];
  copy[at] = "'2026-12-26T09:00:00.000";
  sh.rows.push(copy);
  g.ctx.CLEAN_BUDGET_MS = -1;
  assert.match(run(g, 'YES', { button: 'OK', text: String(old.length + team.length - 1) }), /ยังไม่ทันลบ[^]*ยังไม่เริ่มนับ/);
  assert.equal(idsIn(g, 'ใบสมัคร').length, old.length + team.length + kept.length + 1);
  g.ctx.CLEAN_BUDGET_MS = 240000;
  run(g, 'YES', { button: 'OK', text: String(old.length + team.length - 1) });
  assert.deepEqual(idsIn(g, 'ใบสมัคร').sort(), [...kept, dup, dup].sort());
});

test('ทุกแถวเป็นใบทดสอบและตารางเต็มพอดี: เพิ่มแถวว่างก่อน เพราะ Sheets ไม่ให้ลบจนเหลือแต่แถวที่ตรึง', async () => {
  const { g } = await setup();
  const at = col(g, 'ใบสมัคร', 'สร้างเมื่อ');
  rowsOf(g, 'ใบสมัคร').forEach((r) => { r[at] = "'2026-12-20T10:00:00.000"; });
  for (const t of TABS) { const sh = g.sheets.get(t); if (sh) sh.maxRows = sh.getLastRow(); }
  assert.match(run(g, { button: 'OK', text: String(rowsOf(g, 'ใบสมัคร').length) }), /เริ่มนับเลขคำขอใหม่แล้ว/);
  for (const t of TABS) if (g.sheets.get(t)) assert.equal(g.sheets.get(t).getLastRow(), 1, t);
});

// KBS-193: หลังลบข้อมูล แท็บเหลือแถวว่างแถวเดียว ตัวทดสอบระบบเติมแถวจนเต็มแล้วลบแถวสุดท้ายไม่ได้ → ค้าง 1 แถว และเลขเริ่มที่ 0002
test('รันทดสอบระบบหลังลบข้อมูลจนตารางเต็มพอดี: ผ่านทุกข้อ ไม่เหลือแถว และเลขคำขอยังเริ่มที่ 0001', async () => {
  const { g } = await setup();
  const at = col(g, 'ใบสมัคร', 'สร้างเมื่อ');
  rowsOf(g, 'ใบสมัคร').forEach((r) => { r[at] = "'2026-12-20T10:00:00.000"; });
  for (const t of TABS) { const sh = g.sheets.get(t); if (sh) sh.maxRows = sh.getLastRow(); }
  run(g, { button: 'OK', text: String(rowsOf(g, 'ใบสมัคร').length) });
  g.setSetting('applicantUrl', 'https://script.google.com/macros/s/AKfycbTEST/exec');
  for (let i = 0; i < 2; i++) {
    g.asOwner(() => g.call('runSelfTest'));
    assert.match(g.alerts.at(-1), /^ผ่านทุกข้อ/, g.alerts.at(-1));
    assert.match(g.alerts.at(-1), /QA70-A-0001, QA70-B-0001, QA70-P-0001, QA70-E-0001/);
  }
  for (const t of TABS) if (g.sheets.get(t)) assert.equal(g.sheets.get(t).getLastRow(), 1, t);
});

test('ออกจากระบบได้แม้เป็นแถวสุดท้ายของแท็บการเข้าระบบที่ไม่มีแถวว่าง', async () => {
  const g = makeGas({ fakeClock: true });
  const token = g.ctx.createSession_('a@example.net', true).token;
  const sh = [...g.sheets.values()].find((s) => s.rows.some((r) => r.includes('a@example.net')));
  sh.maxRows = sh.getLastRow();
  assert.equal(sh.maxRows, 2);
  assert.equal(g.call('apiLogout', token).ok, true);
  assert.equal(sh.getLastRow(), 1);
  assert.throws(() => g.call('apiLogin', token), /หมดเวลาเข้าระบบ/);
});

test('ทุกจุดใน src/ และ staff/ ลบแถวผ่าน deleteRows_ ตัวเดียว', () => {
  const direct = ['src', 'staff'].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.gs'))
    .flatMap((f) => (fs.readFileSync(d + '/' + f, 'utf8').match(/\.deleteRows?\(/g) || []).map(() => f)));
  assert.deepEqual(direct, ['Auth.gs']);
});
