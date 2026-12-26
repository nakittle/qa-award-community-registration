// KBS-183: ผลิตภัณฑ์ที่เคยได้รับรางวัลประเภทเดิม (P, E) ส่งสมัครซ้ำไม่ได้ · จับคู่ด้วยเลขสารบบที่ล้างรูปแบบแล้ว
// ข้อมูลปลอมจาก tools/seed.mjs และเลขสารบบสมมติ — ไม่ใช้รายชื่อผู้ได้รับรางวัลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const TAB = 'ผลิตภัณฑ์ที่เคยได้รับรางวัล';
const WON = '10-1-99999-5-0001'; // เลขสารบบสมมติของผลิตภัณฑ์ที่เคยได้รางวัล
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

/** ใบสมัครประเภท code ที่ส่งแล้วใน seed ถูกทำให้กลับเป็นร่าง (ข้อมูลและไฟล์ครบ ส่งได้ทันที) */
function draftOf(code, list = [[WON, 'เศรษฐกิจฐานราก', '2567', 'ผลิตภัณฑ์สมมติ', 'วิสาหกิจสมมติ', 'เชียงใหม่']]) {
  const g = makeGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.ctx.settingsCache_ = null;
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const C = g.ctx, app = SENT.find((m) => m.award === code), sh = g.sheets.get('ใบสมัคร');
  C.CacheService.getScriptCache().remove('pastAwards:1'); // seed ส่งใบสมัครตอนยังไม่มีแท็บ ระบบจึงจำรายชื่อว่างไว้ 5 นาที
  const row = sh.rows.find((x) => String(x[0]) === app.id), col = (label) => sh.rows[0].indexOf(label);
  row[col('สถานะ')] = 'ร่าง';
  row[col('ส่งเมื่อ')] = '';
  if (list) {
    C.ensureSheet_(C.ss_(), TAB, C.PAST_AWARD_HEADERS);
    list.forEach((r) => g.sheets.get(TAB).rows.push(r));
  }
  const tok = C.createSession_(row[col('อีเมล')], true).token;
  const open = () => JSON.parse(JSON.stringify(g.call('apiGetApp', tok, app.id)));
  /** บันทึกใบสมัครโดยเปลี่ยนเลขสารบบเป็น reg → ผลของ apiSaveApp */
  const save = (reg) => {
    const cur = open();
    cur.data.applicant.productRegNo = reg;
    return JSON.parse(JSON.stringify(g.call('apiSaveApp', tok, app.id, cur.data, cur.updatedAt)));
  };
  const submit = () => {
    const cur = open();
    return g.call('apiSubmit', tok, app.id, Object.assign({}, cur.data, { consent: true, sampleAck: true }), cur.updatedAt);
  };
  const status = () => row[col('สถานะ')];
  return { g, C, app, tok, open, save, submit, status, expire: () => g.clock.advance(301 * 1000) };
}

test('ล้างรูปแบบเลขสารบบก่อนเทียบ: เลขไทย ช่องว่าง ขีด จุด คำนำหน้า และหลายเลขในช่องเดียว', () => {
  const { C } = draftOf('P', null);
  const keys = (s) => Array.from(C.pastRegKeys_(s));
  const same = ['10-1-99999-5-0001', '10 1 99999 5 0001', '1019999950001', '๑๐-๑-๙๙๙๙๙-๕-๐๐๐๑', 'อย. 10-1-99999-5-0001', 'เลขสารบบอาหาร 10-1-99999-5-0001',
    '10.1.99999.5.0001', '10–1–99999–5–0001', ' 10-1-99999-5-0001 ', 'FDA No. 10-1-99999-5-0001', '10-1-99999-5-0001 (ฉลากใหม่)', '１０-１-９９９９９-５-０００１'];
  same.forEach((s) => assert.ok(keys(s).includes('1019999950001'), 'ต้องได้เลขเดียวกัน: ' + s + ' → ' + keys(s)));
  assert.ok(keys('10-1-99999-5-0001, 10-1-88888-5-0002').includes('1019999950001') && keys('10-1-99999-5-0001, 10-1-88888-5-0002').includes('1018888850002'), 'สองเลขคั่นด้วยจุลภาค');
  assert.ok(keys('10-1-88888-5-0002 และ 10-1-99999-5-0001').includes('1019999950001'), 'คั่นด้วยคำว่า และ');
  assert.ok(keys('10-1-88888-5-0002\n10-1-99999-5-0001').includes('1019999950001'), 'คนละบรรทัด');
  // เลขที่มีตัวอักษร (ทะเบียนตำรับ) ไม่สนตัวพิมพ์และเครื่องหมาย
  assert.ok(keys('g 123/64').includes('G12364') && keys('G123/64').includes('G12364') && keys('ทะเบียนเลขที่ G 123/64').includes('G12364'));
  // ไม่มั่ว: เลขต่างกัน 1 หลัก · ข้อความสั้นหรือว่างไม่เป็นเลขให้เทียบ
  assert.ok(!keys('10-1-99999-5-0002').includes('1019999950001'));
  assert.deepEqual(keys(''), []);
  assert.deepEqual(keys('-'), []);
  assert.deepEqual(keys('ไม่มี'), []);
  assert.deepEqual(keys('123'), [], 'สั้นเกินไป ไม่ใช้เทียบ');
});

test('เคยได้รางวัล P แล้ว: เปิดและบันทึกใบสมัคร P ได้คำเตือนพร้อมปี · ส่งไม่ได้ · เปลี่ยนเป็นเลขอื่นแล้วส่งได้', () => {
  const { open, save, submit, status } = draftOf('P');
  assert.equal(open().pastAward, null, 'เลขสารบบเดิมของ seed ไม่อยู่ในรายชื่อ');
  for (const typed of [WON, 'อย. ๑๐ ๑ ๙๙๙๙๙ ๕ ๐๐๐๑', '1019999950001']) {
    const r = save(typed);
    assert.equal(r.pastAward.year, '2567', typed);
    assert.match(r.pastAward.text, /เคยได้รับรางวัล.*เศรษฐกิจฐานราก.*2567.*สมัคร.*อีกไม่ได้/, typed);
    assert.doesNotMatch(r.pastAward.text, /วิสาหกิจสมมติ|ผลิตภัณฑ์สมมติ/, 'ไม่บอกชื่อจากรายชื่อ');
    assert.equal(open().data.applicant.productRegNo, typed, 'ไม่แก้ข้อความที่ผู้สมัครพิมพ์');
    assert.deepEqual(open().pastAward, r.pastAward, 'เปิดใบสมัครใหม่ก็ได้คำเตือนเดิม');
    throws(submit, /เคยได้รับรางวัล.*อีกไม่ได้/);
    assert.equal(status(), 'ร่าง', 'ยังเป็นร่าง');
  }
  assert.equal(save('10-1-99999-5-0002').pastAward, null, 'เปลี่ยนเป็นเลขที่ไม่เคยได้รางวัล คำเตือนหาย');
  submit();
  assert.equal(status(), 'ส่งแล้ว');
});

test('ประเภทเดิมเท่านั้น: เคยได้ P สมัคร E ได้ · เคยได้ E สมัคร E ไม่ได้ · A และ B ไม่ใช้กฎนี้', () => {
  const e = draftOf('E');
  assert.equal(e.save(WON).pastAward, null, 'เคยได้ P สมัคร E ได้');
  e.submit();
  assert.equal(e.status(), 'ส่งแล้ว');

  const e2 = draftOf('E', [[WON, 'ส่งออกผลิตภัณฑ์สุขภาพชุมชน', '2569', '', '', ''], [WON, 'เศรษฐกิจฐานราก', '2567', '', '', '']]);
  assert.equal(e2.save(WON).pastAward.year, '2569');
  assert.match(e2.save(WON).pastAward.text, /ส่งออก/);
  throws(e2.submit, /เคยได้รับรางวัล/);

  for (const code of ['A', 'B']) {
    const x = draftOf(code, [[WON, 'เศรษฐกิจฐานราก', '2567', '', '', ''], [WON, 'ส่งออกผลิตภัณฑ์สุขภาพชุมชน', '2568', '', '', '']]);
    assert.equal(x.save(WON).pastAward, null, code);
    x.submit();
    assert.equal(x.status(), 'ส่งแล้ว', code);
  }
});

test('รายชื่อในแท็บ: ใส่รหัส P/E แทนชื่อรางวัลได้ · ได้หลายปีใช้ปีล่าสุด · เลขในรายชื่อถูกล้างรูปแบบเหมือนกัน · แก้แท็บแล้วมีผลภายใน 5 นาที', () => {
  const p = draftOf('P', [['๑๐ ๑ ๙๙๙๙๙ ๕ ๐๐๐๑', 'P', '2566', '', '', ''], ['10-1-99999-5-0001', 'p', 2568, '', '', ''], [1017777750003, 'เศรษฐกิจฐานราก', '2565', '', '', ''], ['G 123/64', 'E', '2568', '', '', '']]);
  assert.equal(p.save('1019999950001').pastAward.year, '2568', 'ปีล่าสุด');
  assert.equal(p.save('10-1-77777-5-0003').pastAward.year, '2565', 'เลขที่ Sheet เก็บเป็นตัวเลขก็เทียบได้');
  assert.equal(p.save('g123/64').pastAward, null, 'รายการนี้เป็นรางวัล E');
  // ทีมงานเพิ่มแถวใหม่ → ยังใช้ชุดที่จำไว้จนครบ 5 นาที
  p.g.sheets.get(TAB).rows.push(['10-1-66666-5-0004', 'P', '2569', '', '', '']);
  assert.equal(p.save('10-1-66666-5-0004').pastAward, null, 'ภายใน 5 นาทียังใช้รายชื่อชุดเดิม');
  p.expire();
  assert.equal(p.save('10-1-66666-5-0004').pastAward.year, '2569');
  // ลบแถวออก → ส่งได้
  p.g.sheets.get(TAB).rows.length = 1;
  p.expire();
  assert.equal(p.save('10-1-66666-5-0004').pastAward, null);
  p.submit();
  assert.equal(p.status(), 'ส่งแล้ว');
});

test('วางจากไฟล์ Excel ทั้งแผ่นก็อ่านได้: มีบรรทัดชื่อเรื่อง หัวคอลัมน์คนละลำดับ และคอลัมน์อื่นปน', () => {
  const p = draftOf('P', null);
  const C = p.C;
  C.ss_().insertSheet(TAB);
  const sh = p.g.sheets.get(TAB);
  sh.rows.push(['รายชื่อสถานประกอบการที่ได้รับรางวัล ปี 2565-2569']);
  sh.rows.push(['ลำดับ', 'เขต', 'จังหวัด', 'รายชื่อบริษัท', 'ผลิตภัณฑ์', 'เลขสารบบอาหาร / เลขที่จดแจ้ง /ทะเบียนตำรับ/เลขที่รับแจ้ง', 'ที่อยู่', 'ปีที่ได้รับ(พ.ศ.)', 'รางวัลที่ได้รับ']);
  sh.rows.push([1, 1, 'เชียงใหม่', 'วิสาหกิจสมมติ', 'ผลิตภัณฑ์สมมติ', WON, '1 หมู่ 1', 2567, 'เศรษฐกิจฐานราก']);
  sh.rows.push(['', '', '', '', '', '', '', '', '']);
  assert.equal(p.save(WON).pastAward.year, '2567');
  throws(p.submit, /เคยได้รับรางวัล/);
});

test('ไม่มีแท็บ แท็บว่าง หรือหัวคอลัมน์อ่านไม่ออก: ไม่บล็อกใคร และไม่ทำให้บันทึกหรือส่งล้ม', () => {
  const none = draftOf('P', null);
  assert.equal(none.save(WON).pastAward, null);
  none.submit();
  assert.equal(none.status(), 'ส่งแล้ว');

  const empty = draftOf('P', []);
  assert.equal(empty.save(WON).pastAward, null);

  const bad = draftOf('P', null);
  bad.C.ss_().insertSheet(TAB);
  bad.g.sheets.get(TAB).rows.push(['ก', 'ข', 'ค'], [WON, 'เศรษฐกิจฐานราก', '2567']);
  assert.equal(bad.save(WON).pastAward, null, 'หัวคอลัมน์ไม่มีคำว่าเลขสารบบและรางวัล = ไม่ใช้รายชื่อนี้');
  bad.submit();
  assert.equal(bad.status(), 'ส่งแล้ว');
});

test('เมนูตั้งค่าระบบสร้างแท็บรายชื่อพร้อมหัวคอลัมน์ และไม่แตะแถวที่มีอยู่', () => {
  const { C, g } = draftOf('P');
  assert.deepEqual(Array.from(g.sheets.get(TAB).rows[0]), Array.from(C.PAST_AWARD_HEADERS));
  assert.equal(C.PAST_AWARD_HEADERS[0], 'เลขสารบบ/เลขอนุญาต');
  assert.match(C.setup.toString(), /SHEET_PAST_AWARDS/, 'เมนูตั้งค่าระบบต้องสร้างแท็บนี้');
});
