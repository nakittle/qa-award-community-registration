// ทดสอบสถิติรายข้อ (KBS-84): คะแนนที่ผู้สมัครประเมินตนเองเทียบกับที่กรรมการให้ ทุกข้อของเกณฑ์ + ส่งออก
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const ofAward = (code) => SENT.filter((m) => m.award === code);

const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function full(award, pick) {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: pick === 'top' ? it.options.map((o) => o.id) : [it.options[it.options.length - 1].id] };
    else if (it.type === 'level') { const lv = it.levels[pick === 'top' ? 0 : it.levels.length - 1]; out[it.id] = { level: lv.id, score: pick === 'top' ? lv.hi : lv.lo }; }
    else { const os = it.options.filter((o) => !o.disqualify); out[it.id] = { choice: (pick === 'top' ? os[0] : os[os.length - 1]).id }; }
  }
  return out;
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * ประเภท A 5 คำขอให้ reviewer@: ส่งผลคะแนนเต็ม · ส่งผลคะแนนต่ำ · ไม่ผ่านคุณสมบัติ (ไม่ได้ให้คะแนนข้ออื่น) · กำลังให้คะแนน · ยังไม่เริ่ม
 */
async function setup() {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com'), rev = login(g, 'reviewer@example.com');
  const A = ofAward('A').slice(0, 5), award = g.ctx.QA_AWARDS.annual;
  g.call('apiAssign', admin, A.map((a) => ({ id: a.id, from: '' })), 'reviewer@example.com', '');
  const score = (id, items, submit) => {
    const r = g.call('apiReviewSave', rev, id, { items }, g.call('apiReviewOpen', rev, id).review.updatedAt);
    if (submit) g.call('apiReviewSubmit', rev, id, r.review.updatedAt);
  };
  score(A[0].id, full(award, 'top'), true);
  score(A[1].id, full(award, 'low'), true);
  score(A[2].id, { '1.1': { pass: false, note: 'ทดสอบ หลักฐานไม่ครบ' } }, true);
  score(A[3].id, { '1.1': { pass: true }, '3.2': { choice: 'ok' } }, false);
  return { g, admin, rev, A, award, viewer: login(g, 'viewer@example.com') };
}
/** ลำดับของข้อในรายการข้อทั้งประเภท */
const at = (d, code, id) => d.awards[code].flatMap((s) => s.items).findIndex((i) => i.id === id);

test('สถิติรายข้อ: ผู้ดูแลได้ทุกคำขอที่ส่งแล้ว ทุกข้อตามลำดับเกณฑ์ ยอดรายด้านตรงกับหน้าติดตามการให้คะแนน', async () => {
  const { g, admin } = await setup();
  const d = g.call('apiItemStats', admin);
  assert.equal(d.rows.length, SENT.length);
  for (const key of g.ctx.QA_AWARD_ORDER) {
    const aw = g.ctx.QA_AWARDS[key], items = d.awards[aw.code].flatMap((s) => s.items);
    assert.deepEqual(items.map((i) => i.id), plain(aw.sections.flatMap((s) => s.items.map((i) => i.id))), aw.code);
    for (const r of d.rows.filter((x) => x.award === aw.code)) assert.equal(r.v.length, items.length);
  }
  const done = d.rows.filter((r) => r.done);
  assert.equal(done.length, 3);
  const secs = done.map((r) => {
    let i = 0;
    return d.awards.A.map((s) => {
      const part = r.v.slice(i, i += s.items.length);
      return s.max > 0 ? [sum(part.map((v) => (v[0] + v[1]) / 2)), sum(part.map((v) => v[3] || 0))].map((n) => Math.round(n * 10) / 10) : null;
    }).filter(Boolean);
  });
  const seen = g.call('apiProgressDashboard', admin, {}).apps.filter((a) => a.st === 'done').map((a) => a.secs);
  assert.deepEqual(plain(secs).sort(), plain(seen).sort());
  // ตัวเลือกที่แต่ละฝ่ายเลือก มีชื่อในรายการตัวเลือกของข้อนั้นเสมอ
  for (const r of d.rows) d.awards[r.award].flatMap((s) => s.items).forEach((it, i) => {
    for (const id of [...r.v[i][2], ...r.v[i][4]]) assert.ok(it.options.some((o) => o.id === id), r.award + ' ' + it.id + ': ' + id);
  });
  const level = d.awards.A.flatMap((s) => s.items).find((i) => i.id === '2.1');
  assert.deepEqual(level.options.map((o) => o.points), ['11–12', '9–10', '6–8', '0'], 'ระดับบอกช่วงคะแนน และมี "ต่ำกว่าเกณฑ์"');
});

test('คิดค่าเฉลี่ยของข้อ: สองฝ่ายนับคำขอชุดเดียวกัน · ข้อที่กรรมการไม่ได้ให้คะแนนไม่นับ · เทียบกับช่วงที่ผู้สมัครประเมิน', async () => {
  const g = await makeStaffGas();
  const row = (done, v, more) => ({ award: 'A', product: 'food', region: 8, done, v: [v], ...more });
  const rows = [
    row(true, [5, 5, ['a'], 3, ['b']]),          // กรรมการให้ต่ำกว่า
    row(true, [2, 4, ['lv'], 3, ['lv']]),        // อยู่ในช่วงที่ประเมิน = ตรงกัน
    row(true, [0, 0, [], 5, ['a', 'b']]),        // ไม่ได้ตอบ แต่กรรมการให้
    row(true, [9, 9, ['a'], null, []]),          // ไม่ผ่านคุณสมบัติ กรรมการข้ามข้อนี้
    row(false, [7, 7, ['a'], null, []]),         // ยังไม่ส่งผล
    row(true, undefined, { v: undefined }),      // อ่านข้อมูลไม่ได้
    row(true, [1, 1, ['a'], 1, ['a']], { award: 'B' }), row(true, [1, 1, ['a'], 1, ['a']], { product: 'herb' }), row(true, [1, 1, ['a'], 1, ['a']], { region: 0 })
  ];
  const pick = (f) => g.ctx.statRows_(rows, 'A', { region: 'all', product: 'all', ...f });
  assert.equal(pick({}).length, 6);
  assert.equal(pick({ product: 'food', region: '8' }).length, 4);
  assert.equal(pick({ region: 'none' }).length, 1);
  assert.equal(pick({ product: 'food', region: '8', all: true }).length, 5);
  const s = plain(g.ctx.statItem_(pick({ product: 'food', region: '8' }), 0));
  assert.deepEqual(s, { n: 3, self: 8 / 3, rv: 11 / 3, lower: 1, same: 1, higher: 1, selfPick: { a: 1, lv: 1 }, rvPick: { a: 1, b: 2, lv: 1 }, selfNone: 1, rvNone: 0 });
  const all = plain(g.ctx.statItem_(pick({ product: 'food', region: '8', all: true }), 0, true));
  assert.deepEqual([all.n, all.self, all.rv, all.selfPick.a], [5, (5 + 3 + 0 + 9 + 7) / 5, null, 3], 'ดูเฉพาะที่ผู้สมัครประเมิน นับทุกคำขอ');
  assert.deepEqual(plain(g.ctx.statItem_([], 0)), { n: 0, self: null, rv: null, lower: 0, same: 0, higher: 0, selfPick: {}, rvPick: {}, selfNone: 0, rvNone: 0 });
});

test('คำขอที่ไม่ผ่านคุณสมบัติ: นับเฉพาะข้อคุณสมบัติที่กรรมการตรวจ ไม่ทำให้ค่าเฉลี่ยข้ออื่นต่ำลง', async () => {
  const { g, admin } = await setup();
  const d = g.call('apiItemStats', admin);
  const rows = g.ctx.statRows_(d.rows, 'A', { region: 'all', product: 'all' });
  const stat = (id) => g.ctx.statItem_(rows, at(d, 'A', id));
  assert.equal(rows.length, 3);
  assert.deepEqual([stat('1.1').n, stat('1.1').rv], [3, 2 / 3], 'ผ่าน 2 จาก 3');
  assert.deepEqual([stat('1.2').n, stat('1.2').rv], [2, 1]);
  assert.deepEqual([stat('2.1').n, stat('2.1').rv], [2, (12 + 6) / 2], 'คำขอที่ข้ามข้อนี้ไม่นับเป็น 0');
});

test('สิทธิ์: กรรมการดูไม่ได้ · ผู้บริหารไม่ได้คะแนนของคำขอที่ยังไม่ส่งผล (D9) · ไม่มีเลขคำขอ ชื่อ หรือข้อมูลติดต่อ', async () => {
  const { g, admin, rev, viewer } = await setup();
  throws(() => g.call('apiItemStats', rev), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiItemStats', 'bad'), /หมดเวลาเข้าระบบ/);
  const v = g.call('apiItemStats', viewer);
  assert.equal(v.rows.length, SENT.length);
  const pending = v.rows.filter((r) => !r.done);
  assert.equal(pending.length, SENT.length - 3);
  for (const r of pending) assert.deepEqual(Object.keys(r).sort(), ['award', 'done', 'product', 'region']);
  assert.ok(v.rows.filter((r) => r.done).every((r) => r.v.length));
  for (const d of [v, g.call('apiItemStats', admin)]) {
    const json = JSON.stringify(d.rows);
    for (const re of [/QA70-/, /@/, /0800\d{6}/, /ทดสอบ/, /\d{4}-\d{2}-\d{2}/]) assert.doesNotMatch(json, re);
    assert.deepEqual([...new Set(d.rows.flatMap((r) => Object.keys(r)))].sort(), ['award', 'done', 'product', 'region', 'v']);
  }
});

test('ข้อมูลที่อ่านไม่ได้: ไม่นับคำขอนั้นและบอกจำนวน หน้าเว็บยังใช้ได้', async () => {
  const { g, admin, A } = await setup();
  const set = (tab, id, label, v) => { const { rows } = g.sheets.get(tab); rows.find((r) => r[0] === id)[rows[0].indexOf(label)] = v; };
  set('ใบสมัคร', A[0].id, 'ข้อมูลทั้งหมด (JSON)', '{พัง');
  set('การให้คะแนน', A[1].id, 'คะแนนรายข้อ (JSON)', '[]');
  const d = g.call('apiItemStats', admin);
  assert.equal(d.unreadable, 2);
  assert.equal(d.rows.length, SENT.length);
  assert.equal(g.ctx.statRows_(d.rows, 'A', { region: 'all', product: 'all' }).length, 1);
});

test('ส่งออกสถิติรายข้อ: ผู้ดูแลเท่านั้น · ทุกประเภททุกข้อในแท็บเดียวตามตัวกรอง ตัวเลขตรงกับหน้าเว็บ · ไม่มีข้อมูลรายคำขอ', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  throws(() => g.call('apiItemStatsExport', viewer, {}), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiItemStatsExport', rev, {}), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiItemStatsExport', admin, { region: '14' }), /ตัวกรองเขตสุขภาพ/);
  throws(() => g.call('apiItemStatsExport', admin, { product: 'x' }), /ตัวกรองประเภทผลิตภัณฑ์/);
  const r = g.call('apiItemStatsExport', admin, {});
  assert.deepEqual([r.count, r.sheet], [3, 'สถิติรายข้อ 2570']);
  assert.equal(g.call('apiItemStats', admin).sheet, r.sheet, 'หน้าเว็บบอกชื่อแท็บก่อนส่งออก');
  assert.match(r.url, /#gid=\d+$/);
  const sh = g.sheets.get('สถิติรายข้อ 2570');
  assert.match(String(sh.rows[0][0]), /^สถิติรายข้อ.*เขตสุขภาพ ทุกเขต.*นับเฉพาะคำขอที่ส่งผลแล้ว 3 คำขอ/);
  const d = g.call('apiItemStats', admin);
  const items = sum(Object.values(d.awards).map((secs) => secs.flatMap((s) => s.items).length));
  assert.equal(sh.rows.length, items + 2);
  const cell = (id, label) => {
    const i = sh.rows[1].indexOf(label);
    assert.ok(i >= 0, 'ไม่มีคอลัมน์ ' + label);
    return sh.rows.find((x) => x[0] === 'A' && x[2] === id)[i];
  };
  const s = g.ctx.statItem_(g.ctx.statRows_(d.rows, 'A', { region: 'all', product: 'all' }), at(d, 'A', '3.1'));
  const r2 = (n) => Math.round(n * 100) / 100;
  assert.deepEqual(['คะแนนเต็ม', 'จำนวนคำขอ', 'ผู้สมัครประเมินตนเอง (เฉลี่ย)', 'กรรมการให้ (เฉลี่ย)', 'ส่วนต่าง'].map((l) => cell('3.1', l)),
    [5, 2, r2(s.self), r2(s.rv), r2(s.rv - s.self)]);
  assert.equal(cell('3.1', 'กรรมการให้ (% ของคะแนนเต็ม)'), Math.round(s.rv / 5 * 1000) / 10);
  assert.match(cell('3.1', 'ตัวเลือก (ผู้สมัคร / กรรมการ)'), /\d\/1.*\d\/2/s, 'จำนวนคำขอที่เลือกแต่ละตัวเลือก');
  assert.deepEqual([cell('1.1', 'กรรมการให้ผ่านคุณสมบัติ'), cell('1.1', 'จำนวนคำขอ'), cell('1.1', 'คะแนนเต็ม')], [2, 3, '']);
  const json = JSON.stringify(sh.rows);
  assert.doesNotMatch(json, /QA70-|0800\d{6}|วิสาหกิจชุมชน ทดสอบ/);
  assert.equal(sh.formulas || 0, 0);
  // กรองเขตที่ไม่มีคำขอส่งผล → ยังเขียนทุกข้อ จำนวนเป็น 0 ไม่มีค่าเฉลี่ยค้างจากครั้งก่อน
  const regions = new Set(A.slice(0, 3).map((a) => String(g.ctx.qaRegionOf_(a.province))));
  const empty = Array.from({ length: 13 }, (_, i) => String(i + 1)).find((x) => !regions.has(x));
  assert.equal(g.call('apiItemStatsExport', admin, { region: empty }).count, 0);
  assert.deepEqual([sh.rows.length, cell('3.1', 'จำนวนคำขอ'), cell('3.1', 'กรรมการให้ (เฉลี่ย)')], [items + 2, 0, '']);
  assert.match(String(sh.rows[0][0]), new RegExp('เขตสุขภาพ ' + empty + ' '));
  // รอบปีถัดไปได้แท็บใหม่ สถิติของปีก่อนยังอยู่
  const before = JSON.stringify(sh.rows);
  g.setSetting('awardYear', '2571');
  assert.equal(g.call('apiItemStatsExport', admin, {}).sheet, 'สถิติรายข้อ 2571');
  assert.equal(JSON.stringify(sh.rows), before);
});

test('สูตรเดียวกันทั้งหน้าเว็บและเซิร์ฟเวอร์: ฟังก์ชันที่ส่งไปหน้าเว็บทำงานเองได้ · หน้าเว็บจริงได้ตัวแปรครบ', async () => {
  const { g, admin } = await setup();
  const d = plain(g.call('apiItemStats', admin)), f = { region: 'all', product: 'all' };
  const web = {};
  runInNewContext(g.ctx.staffSharedJs_(), web); // ไม่มีตัวช่วยของเซิร์ฟเวอร์ เหมือนในเบราว์เซอร์
  const rows = web.statRows_(d.rows, 'A', f);
  for (const id of ['1.1', '2.1', '3.1', '4.2']) {
    assert.deepEqual(plain(web.statItem_(rows, at(d, 'A', id))), plain(g.ctx.statItem_(g.ctx.statRows_(d.rows, 'A', f), at(d, 'A', id))), id);
  }
  // s_index.html ใช้ตัวแปรใด doGet ต้องตั้งให้ครบ (ขาดแล้วลิงก์จริงเปิดไม่ได้ แต่ preview ยังผ่าน)
  const read = (n) => readFileSync(new URL('../staff/' + n, import.meta.url), 'utf8');
  const used = [...read('s_index.html').matchAll(/<\?!?= (\w+) \?>/g)].map((m) => m[1]);
  assert.deepEqual(used, ['boot', 'shared']);
  for (const name of used) assert.match(read('StaffCode.gs'), new RegExp('\\bt\\.' + name + ' = '), name);
});
