// มอบหมายตามเขตสุขภาพ (KBS-141): เขตมีกรรมการ 1 คน ระบบมอบหมายเอง · มากกว่า 1 คน แบ่งกันเอง · ไม่มี ผู้ดูแลมอบหมาย
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { attachRequired, makeGas } from './gas-fake.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const OPEN = '2026-01-01'; // ทุกใบใน seed ส่งหลังวันนี้
const ONE = 'one@example.com', AAA = 'aaa@example.com', BBB = 'bbb@example.com', CCC = 'ccc@example.com';

async function staffGas(team = [], openDate = OPEN) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const sh = g.sheets.get('เจ้าหน้าที่');
  team.forEach(([email, name, regions, role = 'กรรมการ', active = 'TRUE']) => sh.rows.push([email, name, role, regions, active, '']));
  g.setSetting('openDate', openDate);
  return g;
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
/** เลขคำขอที่ส่งแล้วของเขต เรียงตามเลข */
const idsOf = (g, ...r) => SENT.filter((m) => r.includes(g.ctx.qaRegionOf_(m.province))).map((m) => m.id).sort();
const reviews = (g) => { const sh = g.sheets.get('การให้คะแนน'); return sh ? sh.objects() : []; };
const logs = (g) => g.sheets.get('ประวัติการให้คะแนน').objects();
/** เขตที่มีคำขอมากที่สุด 2 เขต */
function busy(g) {
  const n = {};
  SENT.forEach((m) => { const r = g.ctx.qaRegionOf_(m.province); if (r) n[r] = (n[r] || 0) + 1; });
  const top = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a]);
  assert.ok(n[top[1]] >= 3, 'seed ต้องมีเขตที่มีคำขออย่างน้อย 3 รายการสองเขต');
  return top;
}
const TOP = busy(await staffGas());
const key = (w, name) => w.region.mates.find((m) => m.name === name).key;

test('เขตมีกรรมการคนเดียว: เปิด "งานของฉัน" แล้วได้คำขอทั้งเขต บันทึกว่าระบบมอบหมาย และไม่มอบหมายซ้ำ', async () => {
  const g = await staffGas([[ONE, 'หนึ่ง', String(TOP[0])]]);
  const t = login(g, ONE), mails = g.mails.length;
  const w = g.call('apiMyWork', t);
  assert.deepEqual(w.items.map((x) => x.id).sort(), idsOf(g, TOP[0]));
  assert.equal(w.region, undefined, 'เขตที่มีคนเดียวไม่มีส่วนแบ่งงาน');
  assert.ok(w.items.every((x) => x.status === 'todo' && x.pass === undefined));
  assert.equal(g.mails.length, mails, 'อีเมลแจ้งส่งตอนผู้สมัครส่งใบแล้ว ไม่ส่งซ้ำ');
  const row = reviews(g)[0], log = logs(g)[0];
  assert.equal(row['มอบหมายโดย'], 'ระบบ');
  assert.equal(row['สถานะ'], 'ยังไม่เริ่ม');
  assert.equal(log['อีเมลผู้แก้'], 'ระบบ');
  assert.equal(log['ค่าใหม่'], ONE);
  assert.equal(log['เหตุผล'], 'มอบหมายตามเขตสุขภาพที่ ' + TOP[0]);
  const n = reviews(g).length;
  g.call('apiMyWork', t);
  g.call('apiAssignList', login(g, 'admin@example.com'));
  assert.equal(reviews(g).length, n, 'เปิดซ้ำไม่เพิ่มแถว');
});

test('ผู้ดูแลเปิดหน้ามอบหมายงานก็มอบหมายให้เขตที่มีคนเดียว · บอกเขตที่ยังไม่มีกรรมการ · เขตที่มีหลายคนรอแบ่งกัน', async () => {
  const g = await staffGas([[ONE, 'หนึ่ง', String(TOP[0])], [AAA, 'เอ', String(TOP[1])], [BBB, 'บี', String(TOP[1])]]);
  const d = g.call('apiAssignList', login(g, 'admin@example.com'));
  const by = (r) => d.apps.filter((a) => a.region === r);
  assert.ok(by(TOP[0]).every((a) => a.reviewer === ONE && a.status === 'todo' && !a.pool));
  assert.ok(by(TOP[1]).every((a) => !a.reviewer && a.status === 'none' && a.pool === true));
  assert.ok(by(TOP[2]).every((a) => a.status === 'none' && !a.pool), 'เขตไม่มีกรรมการ: ผู้ดูแลมอบหมายเอง');
  assert.equal(d.region.on, true);
  assert.deepEqual(d.region.none, Array.from({ length: 13 }, (_, i) => i + 1).filter((r) => r !== TOP[0] && r !== TOP[1]));
});

test('ใบสมัครที่ส่งก่อนวันเปิดรับก็เข้าเขต (KBS-167) · ไม่ตั้ง openDate = ปิด · พิมพ์เป็น พ.ศ. ได้', async () => {
  // วันเปิดรับยังมาไม่ถึง: เจ้าหน้าที่ที่ทดสอบก่อนเปิดรับต้องเห็นคำขอของเขตตัวเองเหมือนตอนเปิดรับจริง
  const g = await staffGas([[ONE, 'หนึ่ง', '1-13']], '2099-01-01');
  const every = SENT.filter((m) => g.ctx.qaRegionOf_(m.province)).map((m) => m.id).sort(), t = login(g, ONE);
  g.call('apiMyWork', t); // ครั้งละไม่เกิน REGION_SYNC_MAX
  assert.deepEqual(g.call('apiMyWork', t).items.map((x) => x.id).sort(), every);
  assert.equal(g.call('apiAssignList', login(g, 'admin@example.com')).region.on, true);
  const two = await staffGas([[AAA, 'เอ', '1-13'], [BBB, 'บี', '1-13', 'ผู้ดูแล']], '2099-01-01');
  assert.equal(two.call('apiMyWork', login(two, BBB)).region.pool.length, every.length, 'ผู้ดูแลที่ระบุเขตเห็นคำขอที่รอแบ่งของเขต');
  for (const v of ['', 'พรุ่งนี้']) {
    const off = await staffGas([[ONE, 'หนึ่ง', '1-13'], [AAA, 'เอ', '1']], v);
    const w = off.call('apiMyWork', login(off, ONE));
    assert.deepEqual([w.items.length, w.region], [0, undefined], 'openDate = "' + v + '"');
    assert.equal(off.call('apiAssignList', login(off, 'admin@example.com')).region.on, false);
  }
  const be = await staffGas([[ONE, 'หนึ่ง', '1-13']], '01/01/2569');
  const all = SENT.filter((m) => be.ctx.qaRegionOf_(m.province)).length, bt = login(be, ONE), max = be.ctx.REGION_SYNC_MAX;
  assert.ok(all > max && all <= max * 2);
  assert.equal(be.call('apiMyWork', bt).items.length, max, 'ครั้งละไม่เกิน ' + max);
  assert.equal(be.call('apiMyWork', bt).items.length, all, 'ที่เหลือได้ตอนเปิดครั้งถัดไป');
});

test('ไม่นับเป็นคนของเขต: ผู้บริหาร คนที่ปิดใช้งาน เว้นช่องเขตว่าง (กรรมการและผู้ดูแล) และอีเมลซ้ำ', async () => {
  const r = String(TOP[0]);
  const g = await staffGas([['view@example.com', 'ผู้บริหาร', r, 'ผู้บริหาร'], ['offadm@example.com', 'ผู้ดูแลปิด', r, 'ผู้ดูแล', 'FALSE'],
    ['off@example.com', 'ปิด', r, 'กรรมการ', 'FALSE'], ['any@example.com', 'ทุกเขต', ''], [ONE, 'หนึ่ง', r], [ONE, 'หนึ่งซ้ำ', r]]);
  const w = g.call('apiMyWork', login(g, ONE));
  assert.equal(w.items.length, idsOf(g, TOP[0]).length, 'เหลือคนเดียว → ระบบมอบหมายให้');
  const any = g.call('apiMyWork', login(g, 'any@example.com'));
  assert.deepEqual([any.items.length, any.region], [0, undefined]);
  const adm = g.call('apiMyWork', login(g, 'admin@example.com')); // ผู้ดูแลใน seed เว้นช่องเขตว่าง
  assert.deepEqual([adm.items.length, adm.region], [0, undefined], 'ผู้ดูแลที่ไม่ระบุเขตไม่ได้คำขอของเขตใด');
});

test('ผู้ดูแลที่ระบุเขต (KBS-161): เขตมีผู้ดูแลคนเดียว ระบบมอบหมายให้ · อยู่ร่วมเขตกับกรรมการ แบ่งกันเองได้', async () => {
  const ADM = 'adm@example.com', ADM2 = 'adm2@example.com';
  const g = await staffGas([[ADM, 'ผู้ดูแลเขต', String(TOP[0]), 'ผู้ดูแล'], [AAA, 'เอ', String(TOP[1])], [ADM2, 'ผู้ดูแลสอง', String(TOP[1]), 'admin']]);
  const solo = g.call('apiMyWork', login(g, ADM));
  assert.deepEqual(solo.items.map((x) => x.id).sort(), idsOf(g, TOP[0]), 'เขตที่มีผู้ดูแลคนเดียว: ได้คำขอทั้งเขต');
  assert.equal(solo.region, undefined);
  const row = reviews(g).find((x) => x['เลขคำขอ'] === idsOf(g, TOP[0])[0]);
  assert.deepEqual([row['มอบหมายโดย'], row['สถานะ']], ['ระบบ', 'ยังไม่เริ่ม']);
  assert.equal(logs(g)[0]['เหตุผล'], 'มอบหมายตามเขตสุขภาพที่ ' + TOP[0]);

  const a = login(g, AAA), b = login(g, ADM2), ids = idsOf(g, TOP[1]);
  const wa = g.call('apiMyWork', a), wb = g.call('apiMyWork', b);
  assert.deepEqual(wa.region.pool.map((x) => x.id).sort(), ids, 'กรรมการเห็นคำขอที่รอแบ่ง');
  assert.deepEqual(wb.region.pool.map((x) => x.id).sort(), ids, 'ผู้ดูแลในเขตเห็นคำขอที่รอแบ่งเหมือนกัน');
  assert.deepEqual(wa.region.mates.map((m) => [m.name, m.me]), [['เอ', true], ['ผู้ดูแลสอง', false]]);
  assert.doesNotMatch(JSON.stringify(wa), /@/, 'ไม่ส่งอีเมลเพื่อนร่วมเขต');
  const mine = g.call('apiRegionAssign', b, [ids[0]], key(wb, 'ผู้ดูแลสอง'), '');
  assert.deepEqual([mine.assigned, mine.skipped.length], [1, 0], 'ผู้ดูแลในเขตรับเองได้');
  const mails = g.mails.length;
  const give = g.call('apiRegionAssign', a, [ids[1]], key(wa, 'ผู้ดูแลสอง'), '');
  assert.deepEqual([give.assigned, give.mailed], [1, true], 'กรรมการมอบหมายให้ผู้ดูแลในเขตได้');
  assert.equal(g.mails[mails].to, ADM2);
  assert.deepEqual(g.call('apiMyWork', b).items.map((x) => x.id).sort(), ids.slice(0, 2));
  const d = g.call('apiAssignList', login(g, 'admin@example.com'));
  assert.ok(d.apps.filter((x) => x.region === TOP[1] && !x.reviewer).every((x) => x.pool === true));
  assert.ok(!d.region.none.includes(TOP[0]) && !d.region.none.includes(TOP[1]), 'เขตที่มีผู้ดูแลระบุไว้ ไม่นับว่ายังไม่มีผู้รับผิดชอบ');
});

test('เขตมีกรรมการหลายคน: ทุกคนเห็นคำขอที่รอแบ่ง ไม่มีชื่อสถานประกอบการหรืออีเมล · รับเองแล้วหายจากรายการของคนอื่น', async () => {
  const g = await staffGas([[AAA, 'เอ', String(TOP[0])], [BBB, 'บี', TOP[0] + ', ' + TOP[1]], [CCC, 'ซี', String(TOP[1])]]);
  const a = login(g, AAA), b = login(g, BBB), ids = idsOf(g, TOP[0]);
  const w = g.call('apiMyWork', a);
  assert.deepEqual(w.region.pool.map((x) => x.id).sort(), ids);
  assert.deepEqual(w.region.regions, [TOP[0]]);
  assert.deepEqual(w.region.mates.map((m) => [m.name, m.me]), [['เอ', true], ['บี', false]], 'เห็นเฉพาะคนในเขตเดียวกัน');
  assert.deepEqual(Object.keys(w.region.pool[0]).sort(), ['award', 'id', 'name', 'product', 'productName', 'province', 'region', 'score', 'sent']);
  assert.doesNotMatch(JSON.stringify(w), /@/, 'ไม่ส่งอีเมลเพื่อนร่วมเขต');
  assert.deepEqual(g.call('apiMyWork', b).region.pool.map((x) => x.id).sort(), idsOf(g, TOP[0], TOP[1]), 'ดูแลสองเขตเห็นทั้งสองเขต');

  const mails = g.mails.length;
  const r = g.call('apiRegionAssign', a, ids.slice(0, 2), key(w, 'เอ'), '');
  assert.deepEqual([r.assigned, r.skipped.length, r.mailed, r.mailError], [2, 0, false, '']);
  assert.equal(g.mails.length, mails, 'รับเองไม่ต้องส่งอีเมลถึงตัวเอง');
  const after = g.call('apiMyWork', a);
  assert.deepEqual(after.items.map((x) => x.id).sort(), ids.slice(0, 2));
  assert.ok(after.items.every((x) => x.pass === TOP[0]), 'ส่งต่อให้คนในเขตได้');
  assert.equal(after.region.mates[0].load, 2);
  assert.deepEqual(after.region.pool.map((x) => x.id).sort(), ids.slice(2));
  assert.equal(reviews(g).find((x) => x['เลขคำขอ'] === ids[0])['มอบหมายโดย'], AAA);

  const late = g.call('apiRegionAssign', b, [ids[0], ids[2]], key(g.call('apiMyWork', b), 'บี'), '');
  assert.deepEqual(late.items.map((x) => x.id), [ids[2]]);
  assert.match(late.skipped[0].reason, /มีคนในเขตดูแลคำขอนี้แล้ว/);
});

test('งานของเขตเห็นตลอดแม้มอบให้คนอื่นแล้ว พร้อมชื่อผู้รับผิดชอบ ชื่อสถานประกอบการ/ผลิตภัณฑ์ และคะแนนรวมล่าสุด (เริ่มเท่าที่ผู้สมัครประเมิน เปลี่ยนเมื่อกรรมการให้คะแนนต่างออกไป) (KBS-169)', async () => {
  const g = await staffGas([[AAA, 'เอ', String(TOP[0])], [BBB, 'บี', String(TOP[0])], [CCC, 'ซี', String(TOP[1])]]);
  const a = login(g, AAA), b = login(g, BBB), c = login(g, CCC), ids = idsOf(g, TOP[0]);
  const sheet = g.sheets.get('ใบสมัคร'), row = (id) => sheet.objects().find((x) => x['เลขคำขอ'] === id);
  const want = (id) => {
    const r = row(id);
    return { name: String(r['ชื่อสถานประกอบการ']), productName: String(r['ผลิตภัณฑ์']), score: { lo: Number(r['คะแนนประเมินตนเอง (ต่ำสุด)']), hi: Number(r['คะแนนประเมินตนเอง (สูงสุด)']) } };
  };
  const pick = (x) => ({ name: x.name, productName: x.productName, score: x.score });
  const w = g.call('apiMyWork', a);
  assert.ok(want(ids[0]).name && want(ids[0]).productName, 'seed ต้องมีชื่อสถานประกอบการและผลิตภัณฑ์');
  assert.deepEqual(pick(w.region.pool.find((x) => x.id === ids[0])), want(ids[0]), 'รอแบ่งงาน: ชื่อและคะแนนที่ผู้สมัครประเมิน');
  assert.deepEqual(w.others, [], 'ยังไม่มีใครรับงาน');

  g.call('apiRegionAssign', a, [ids[0]], key(w, 'เอ'), '');
  g.call('apiRegionAssign', a, [ids[1]], key(w, 'บี'), '');
  const wa = g.call('apiMyWork', a), wb = g.call('apiMyWork', b);
  assert.deepEqual(wa.items.map((x) => [x.id, x.by]), [[ids[0], 'เอ']], 'งานของตัวเองมีชื่อตัวเอง');
  assert.deepEqual(pick(wa.items[0]), want(ids[0]));
  assert.deepEqual(wa.others.map((x) => [x.id, x.by, x.status]), [[ids[1], 'บี', 'todo']], 'งานที่มอบให้คนอื่นในเขตยังเห็น พร้อมชื่อคนทำ');
  assert.deepEqual(pick(wa.others[0]), want(ids[1]));
  assert.deepEqual(Object.keys(wa.others[0]).sort(), ['assignedAt', 'award', 'by', 'id', 'name', 'product', 'productName', 'score', 'status', 'submittedAt']);
  assert.deepEqual(wb.others.map((x) => [x.id, x.by]), [[ids[0], 'เอ']]);
  assert.doesNotMatch(JSON.stringify(wa), /@/, 'ไม่ส่งอีเมลของใคร');
  throws(() => g.call('apiReviewOpen', a, ids[1]), /ไม่ได้รับมอบหมายให้คุณ/); // เห็นว่าใครทำ แต่เปิดให้คะแนนแทนไม่ได้
  assert.deepEqual(g.call('apiReviewOpen', a, ids[0]).app.self, want(ids[0]).score, 'หน้าให้คะแนนได้คะแนนรวมที่ผู้สมัครประเมิน');

  // บีเริ่มให้คะแนน → เอเห็นสถานะเปลี่ยน
  const open = g.call('apiReviewOpen', b, ids[1]), first = open.criteria.sections[0].items[0].id;
  g.call('apiReviewSave', b, ids[1], { items: { [first]: { pass: true } } }, open.review.updatedAt);
  const seen = g.call('apiMyWork', a).others[0];
  assert.equal(seen.status, 'doing');
  assert.deepEqual(seen.score, want(ids[1]).score, 'คะแนนรวมล่าสุดของงานคนอื่น: ข้อคุณสมบัติไม่มีคะแนน จึงยังเท่าที่ผู้สมัครประเมิน (KBS-171)');
  // บีให้คะแนนข้อที่มีคะแนนต่างจากผู้สมัคร → คะแนนรวมที่เอเห็นเปลี่ยนตามทันที (KBS-171)
  const scored = open.criteria.sections.flatMap((s) => s.items).filter((it) => it.type === 'choice' && !it.adminCheck && open.self[it.id].answered && open.self[it.id].lo === open.self[it.id].hi)
    .map((it) => ({ it, to: it.options.find((o) => !o.disqualify && (o.points || 0) !== open.self[it.id].lo) })).find((x) => x.to);
  assert.ok(scored, 'seed ต้องมีข้อเลือก 1 ข้อที่ให้คะแนนต่างจากผู้สมัครได้');
  const now = g.call('apiReviewOpen', b, ids[1]);
  g.call('apiReviewSave', b, ids[1], { items: { [scored.it.id]: { choice: scored.to.id, note: 'ทดสอบ' } } }, now.review.updatedAt);
  const shift = (scored.to.points || 0) - open.self[scored.it.id].lo, base = want(ids[1]).score;
  assert.notEqual(shift, 0);
  assert.deepEqual(g.call('apiMyWork', a).others[0].score, { lo: base.lo + shift, hi: base.hi + shift }, 'คะแนนรวมล่าสุดของงานคนอื่นเปลี่ยนตามคะแนนที่กรรมการให้');
  assert.deepEqual(g.call('apiMyWork', b).items.find((x) => x.id === ids[1]).score, { lo: base.lo + shift, hi: base.hi + shift }, 'เจ้าของงานเห็นคะแนนเดียวกัน');

  // คนเขตอื่นไม่เห็นงานของเขตนี้ · คนที่ถูกลบจากรายชื่อยังบอกได้ว่ามีคนถืออยู่
  const wc = g.call('apiMyWork', c);
  assert.ok(wc.items.length > 0 && wc.items.every((x) => x.by === 'ซี' && x.name !== undefined));
  assert.deepEqual(wc.others, []);
  // ผู้ดูแลมอบหมายคำขอของเขตนี้ให้คนนอกเขต (KBS-171): คนในเขตยังเห็นว่าใครถืออยู่
  const adm = login(g, 'admin@example.com');
  const far = g.call('apiAssign', adm, [{ id: ids[2], from: '' }], CCC, '');
  assert.deepEqual([far.assigned, far.mailed], [1, true]);
  assert.match(g.mails.at(-1).body, new RegExp(ids[2] + '.*นอกเขตที่คุณดูแล · เขตสุขภาพที่ ' + TOP[0]));
  assert.ok(g.call('apiMyWork', c).items.some((x) => x.id === ids[2]), 'คนนอกเขตเห็นงานที่ได้รับ');
  assert.deepEqual(g.call('apiMyWork', a).others.map((x) => [x.id, x.by]).sort(), [[ids[1], 'บี'], [ids[2], 'ซี']].sort());
  const staff = g.sheets.get('เจ้าหน้าที่');
  staff.rows.splice(staff.rows.findIndex((r) => r[0] === BBB), 1);
  const gone = g.call('apiMyWork', a).others;
  assert.deepEqual(gone.map((x) => [x.id, x.by]).sort(), [[ids[1], 'เจ้าหน้าที่ที่ไม่อยู่ในรายชื่อ'], [ids[2], 'ซี']].sort());

  // อ่านคะแนนไม่ได้ = null ไม่ใช่ 0 · ไม่ตั้งวันเปิดรับ = ไม่จัดตามเขต
  const at = sheet.rows.findIndex((r) => r[0] === ids[0]), lo = sheet.rows[0].indexOf('คะแนนประเมินตนเอง (ต่ำสุด)');
  sheet.rows[at][lo] = 'abc';
  assert.equal(g.call('apiMyWork', a).items.find((x) => x.id === ids[0]).score, null);
  g.setSetting('openDate', '');
  assert.deepEqual(g.call('apiMyWork', a).others, []);
});

test('มอบหมายให้เพื่อนร่วมเขต: ส่งอีเมลแจ้ง · ส่งต่องานที่เริ่มแล้วต้องมีเหตุผล คะแนนเดิมอยู่ในประวัติ · ส่งผลแล้วส่งต่อไม่ได้', async () => {
  const g = await staffGas([[AAA, 'เอ', String(TOP[0])], [BBB, 'บี', String(TOP[0])]]);
  const a = login(g, AAA), b = login(g, BBB), id = idsOf(g, TOP[0])[0];
  const w = g.call('apiMyWork', a);
  const r = g.call('apiRegionAssign', a, [id], key(w, 'บี'), '');
  assert.deepEqual([r.assigned, r.mailed], [1, true]);
  assert.equal(g.mails.at(-1).to, BBB);
  assert.match(g.mails.at(-1).body, new RegExp(id));
  // บีเริ่มให้คะแนน แล้วส่งต่อให้เอ
  const open = g.call('apiReviewOpen', b, id), first = open.criteria.sections[0].items[0].id;
  g.call('apiReviewSave', b, id, { items: { [first]: { pass: true } } }, open.review.updatedAt);
  const wb = g.call('apiMyWork', b);
  throws(() => g.call('apiRegionAssign', b, [id], key(wb, 'เอ'), ' '), /ต้องใส่เหตุผล/);
  throws(() => g.call('apiReviewOpen', a, id), /ไม่ได้รับมอบหมายให้คุณ/);
  assert.equal(g.call('apiRegionAssign', b, [id], key(wb, 'เอ'), 'ลาพักร้อน').assigned, 1);
  assert.equal(g.call('apiMyWork', b).items.length, 0);
  assert.equal(g.call('apiMyWork', a).items[0].checked, 0, 'คนใหม่เริ่มให้คะแนนใหม่');
  assert.ok(logs(g).some((x) => x['ข้อ'] === 'ร่างคะแนนของกรรมการเดิม' && x['เหตุผล'] === 'ลาพักร้อน'));
  // ส่งผลแล้ว
  const open2 = g.call('apiReviewOpen', a, id);
  const s = g.call('apiReviewSave', a, id, { items: { [first]: { pass: false, note: 'ไม่ครบ' } } }, open2.review.updatedAt);
  g.call('apiReviewSubmit', a, id, s.review.updatedAt);
  assert.equal(g.call('apiMyWork', a).items[0].pass, undefined);
  assert.match(g.call('apiRegionAssign', a, [id], key(g.call('apiMyWork', a), 'บี'), 'x').skipped[0].reason, /ส่งผลคะแนนแล้ว/);
});

test('ขอถอนตัว: คนที่ถอนตัวไม่เห็นและไม่ได้คืน คนอื่นในเขตรับต่อได้ · เขตที่มีคนเดียวรอผู้ดูแล ระบบไม่มอบหมายซ้ำ', async () => {
  const g = await staffGas([[AAA, 'เอ', String(TOP[0])], [BBB, 'บี', String(TOP[0])], [ONE, 'หนึ่ง', String(TOP[1])]]);
  const a = login(g, AAA), b = login(g, BBB), one = login(g, ONE), id = idsOf(g, TOP[0])[0];
  g.call('apiRegionAssign', a, [id], key(g.call('apiMyWork', a), 'เอ'), '');
  g.call('apiReviewWithdraw', a, id, 'ญาติของผู้สมัคร', g.call('apiReviewOpen', a, id).review.updatedAt);
  const wa = g.call('apiMyWork', a), wb = g.call('apiMyWork', b);
  assert.ok(!wa.region.pool.some((x) => x.id === id) && wb.region.pool.some((x) => x.id === id));
  assert.match(g.call('apiRegionAssign', b, [id], key(wb, 'เอ'), 'x').skipped[0].reason, /ขอถอนตัวจากคำขอนี้แล้ว เลือกคนอื่น$/);
  assert.match(g.call('apiRegionAssign', a, [id], key(wa, 'เอ'), 'x').skipped[0].reason, /ขอถอนตัว/);
  assert.equal(g.call('apiRegionAssign', b, [id], key(wb, 'บี'), '').assigned, 1);

  const own = g.call('apiMyWork', one).items[0].id;
  g.call('apiReviewWithdraw', one, own, 'มีส่วนได้เสีย', g.call('apiReviewOpen', one, own).review.updatedAt);
  // KBS-179: คนที่ถอนตัวไม่เห็นคำขอนั้นในงานของฉันอีก · ผู้ดูแลยังเห็นว่ารอมอบหมายคนใหม่ และระบบไม่มอบหมายให้คนเดิมซ้ำ
  assert.ok(!g.call('apiMyWork', one).items.some((x) => x.id === own));
  const row = g.call('apiAssignList', login(g, 'admin@example.com')).apps.find((x) => x.id === own);
  assert.deepEqual([row.status, row.reviewer], ['withdraw', ONE]);
});

test('สิทธิ์: คำขอนอกเขต ไม่ตั้งวันเปิดรับ คนนอกเขต ผู้ดูแลที่ไม่ระบุเขต ผู้บริหาร และข้อมูลผิดรูปแบบ ทำไม่ได้', async () => {
  const g = await staffGas([[AAA, 'เอ', String(TOP[0])], [BBB, 'บี', TOP[0] + ', ' + TOP[1]], [CCC, 'ซี', String(TOP[1])]]);
  const a = login(g, AAA), c = login(g, CCC), w = g.call('apiMyWork', a), me = key(w, 'เอ');
  const other = idsOf(g, TOP[1])[0], own = idsOf(g, TOP[0]);
  assert.match(g.call('apiRegionAssign', a, [other], me, '').skipped[0].reason, /ไม่ได้ดูแลเขตสุขภาพ/);
  assert.match(g.call('apiRegionAssign', a, [other], key(w, 'บี'), '').skipped[0].reason, /ไม่ใช่คำขอที่กรรมการในเขตของคุณแบ่งกันเอง/, 'บีดูแลเขตนั้น แต่เอไม่ได้ดูแล');
  assert.match(g.call('apiRegionAssign', a, ['QA70-A-9999'], me, '').skipped[0].reason, /ไม่พบคำขอ/);
  throws(() => g.call('apiRegionAssign', c, [own[0]], me, ''), /ไม่พบกรรมการคนนี้ในเขตที่คุณดูแล/);
  throws(() => g.call('apiRegionAssign', a, [own[0]], g.ctx.regionKey_(CCC), ''), /ไม่พบกรรมการคนนี้/);
  throws(() => g.call('apiRegionAssign', a, [own[0]], AAA, ''), /ไม่พบกรรมการคนนี้/);
  throws(() => g.call('apiRegionAssign', a, own[0], me, ''), /กรุณาเลือกคำขอ/);
  throws(() => g.call('apiRegionAssign', a, [], me, ''), /กรุณาเลือกคำขอ/);
  throws(() => g.call('apiRegionAssign', login(g, 'admin@example.com'), [own[0]], me, ''), /ไม่พบกรรมการคนนี้ในเขตที่คุณดูแล/);
  throws(() => g.call('apiRegionAssign', login(g, 'viewer@example.com'), [own[0]], me, ''), /ไม่มีสิทธิ์/);
  throws(() => g.call('apiRegionAssign', 'x', [own[0]], me, ''), /หมดเวลา/);
  g.setSetting('openDate', '');
  assert.match(g.call('apiRegionAssign', a, [own[0]], me, '').skipped[0].reason, /ไม่ใช่คำขอที่กรรมการในเขต/);
  assert.deepEqual(reviews(g), [], 'ไม่มีการเขียนจากคำสั่งที่ไม่มีสิทธิ์');
});

test('คิวไม่ว่างตอนมอบหมายเอง: หน้างานของฉันยังเปิดได้', async () => {
  const g = await staffGas([[ONE, 'หนึ่ง', String(TOP[0])]]);
  const t = login(g, ONE);
  const real = g.ctx.withLock_;
  g.ctx.withLock_ = () => { throw new Error('ระบบกำลังทำงานหนัก'); };
  try { assert.equal(g.call('apiMyWork', t).items.length, 0); } finally { g.ctx.withLock_ = real; }
  assert.equal(g.call('apiMyWork', t).items.length, idsOf(g, TOP[0]).length, 'เปิดใหม่แล้วได้งาน');
});

/* ---------------- แอปผู้สมัคร: อีเมลถึงกรรมการในเขต ---------------- */

function applicant(staff, openDate) {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  g.setSetting('openDate', openDate);
  g.setSetting('staffUrl', 'https://example.com/staff');
  const sh = g.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('เจ้าหน้าที่');
  sh.appendRow(['อีเมล', 'ชื่อ', 'บทบาท', 'เขตสุขภาพที่ดูแล', 'ใช้งานอยู่', 'หมายเหตุ']);
  staff.forEach((r) => sh.appendRow(r));
  g.ctx.settingsCache_ = null; // setup() อ่านค่าตั้งไว้แล้ว · เรียกฟังก์ชันตรง ๆ ไม่ผ่าน g.call จึงต้องล้างเอง
  return g;
}
const REGION4 = [[AAA, 'เอ', 'กรรมการ', '4', 'TRUE', ''], [BBB, 'บี', 'reviewer', 'เขต 3 และ 4', true, ''],
  [CCC, 'ซี', 'กรรมการ', '5', 'TRUE', ''], ['off@example.com', 'ปิด', 'กรรมการ', '4', 'FALSE', ''],
  ['any@example.com', 'ทุกเขต', 'กรรมการ', '', 'TRUE', ''], ['adm@example.com', 'ผู้ดูแล', 'ผู้ดูแล', '4', 'TRUE', '']];

test('ส่งใบสมัคร: กรรมการและผู้ดูแลที่ระบุเขตได้อีเมลคนละฉบับ ไม่มีชื่อสถานประกอบการ · เขตที่มีคนเดียวบอกว่าได้รับมอบหมาย', async () => {
  const g = applicant(REGION4, '2020-01-01');
  const obj = { id: 'QA70-A-0001', province: 'จังหวัดนนทบุรี', name: 'วิสาหกิจลับ', email: 'x@example.com' };
  g.ctx.notifyRegion_(obj, g.ctx.QA_AWARDS.annual);
  assert.deepEqual(g.mails.map((m) => m.to), [AAA, BBB, 'adm@example.com'], 'ผู้ดูแลที่ระบุเขต 4 ได้ด้วย (KBS-161)');
  assert.match(g.mails[0].body, /เขตนี้มีผู้รับผิดชอบ 3 คน/);
  assert.match(g.mails[0].body, /QA70-A-0001 .* จังหวัดนนทบุรี/);
  assert.match(g.mails[0].body, /https:\/\/example\.com\/staff/);
  assert.doesNotMatch(g.mails[0].subject + g.mails[0].body, /วิสาหกิจลับ|x@example\.com|บี/);
  g.mails.length = 0;
  g.ctx.notifyRegion_({ ...obj, province: 'นครปฐม' }, g.ctx.QA_AWARDS.annual);
  assert.deepEqual(g.mails.map((m) => m.to), [CCC]);
  assert.match(g.mails[0].body, /ระบบมอบหมายคำขอนี้ให้คุณ/);
  g.mails.length = 0;
  g.ctx.notifyRegion_({ ...obj, province: 'เชียงใหม่' }, g.ctx.QA_AWARDS.annual);
  assert.equal(g.mails.length, 0, 'เขตที่ไม่มีกรรมการไม่ส่ง');
});

test('ไม่ส่งอีเมลถึงกรรมการ: ไม่ตั้งวันเปิดรับ โควตาเหลือน้อย · ก่อนวันเปิดรับส่งตามปกติ (KBS-167) · ส่งไม่สำเร็จไม่ทำให้ล้ม', async () => {
  const obj = { id: 'QA70-A-0001', province: 'นนทบุรี' };
  const off = applicant(REGION4, '');
  off.ctx.notifyRegion_(obj, off.ctx.QA_AWARDS.annual);
  assert.equal(off.mails.length, 0, 'ไม่ตั้ง openDate = ปิด');
  const early = applicant(REGION4, '2099-01-11');
  early.ctx.notifyRegion_(obj, early.ctx.QA_AWARDS.annual);
  assert.deepEqual(early.mails.map((m) => m.to), [AAA, BBB, 'adm@example.com'], 'ก่อนวันเปิดรับก็แจ้งคนในเขต');
  const g = applicant(REGION4, '2020-01-01');
  g.ctx.MailApp.getRemainingDailyQuota = () => 51;
  g.ctx.notifyRegion_(obj, g.ctx.QA_AWARDS.annual);
  assert.equal(g.mails.length, 0, 'เหลือ 51 ฉบับ เก็บไว้ให้ผู้สมัคร');
  g.ctx.MailApp.getRemainingDailyQuota = () => 500;
  g.ctx.MailApp.sendEmail = () => { throw new Error('mail down'); };
  g.ctx.notifyRegion_(obj, g.ctx.QA_AWARDS.annual);
});

test('ผู้สมัครส่งใหม่หลังเปิดให้แก้ไข (KBS-177): อีเมลบอกว่าเป็นการส่งใหม่ สถานะตรงกับผู้รับผิดชอบปัจจุบัน · ผู้รับผิดชอบนอกเขตได้อีเมลด้วย', () => {
  const g = applicant(REGION4, '2020-01-01');
  const obj = { id: 'QA70-A-0001', province: 'นนทบุรี', name: 'วิสาหกิจลับ', email: 'x@example.com' };
  const again = () => { g.mails.length = 0; g.ctx.notifyRegion_(obj, g.ctx.QA_AWARDS.annual, true); return g.mails; };
  const of = (list, to) => list.find((m) => m.to === to);
  const OLD = /มีใบสมัครใหม่|ยังไม่มีผู้ดูแล|ระบบมอบหมายคำขอนี้ให้คุณ/;
  // ยังไม่มีแท็บการให้คะแนน = ยังไม่มีผู้รับผิดชอบ
  let m = again();
  assert.deepEqual(m.map((x) => x.to), [AAA, BBB, 'adm@example.com']);
  assert.match(m[0].subject, /ผู้สมัครส่งคำขอที่แก้ไขแล้ว: QA70-A-0001/);
  assert.match(m[0].body, /ผู้สมัครแก้ไขและส่งคำขอนี้ใหม่/);
  assert.match(m[0].body, /QA70-A-0001 .* จังหวัดนนทบุรี เขตสุขภาพที่ 4/);
  assert.match(m[0].body, /ยังไม่มีผู้รับผิดชอบ รับเองหรือมอบหมายให้คนในเขตได้/);
  assert.doesNotMatch(m[0].subject + m[0].body, /มีใบสมัครใหม่|วิสาหกิจลับ|x@example\.com/);
  const rv = g.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('การให้คะแนน');
  const head = g.ctx.REVIEW_COLS.map((c) => c[1]);
  const hold = (reviewer, status) => {
    rv.rows.length = 0;
    rv.appendRow(head);
    rv.appendRow(g.ctx.REVIEW_COLS.map((c) => ({ appId: 'QA70-A-0001', reviewer, status })[c[0]] || ''));
  };
  // ผู้รับผิดชอบอยู่ในเขต: คนนั้นได้ข้อความของตัวเอง คนอื่นรู้ว่ามีผู้รับผิดชอบแล้ว
  hold(BBB, 'กำลังให้คะแนน');
  m = again();
  assert.deepEqual(m.map((x) => x.to), [AAA, BBB, 'adm@example.com']);
  assert.match(of(m, BBB).body, /คำขอนี้อยู่ในความรับผิดชอบของคุณ .*โปรดตรวจคำตอบและไฟล์ที่ผู้สมัครแก้อีกครั้ง/);
  assert.match(of(m, AAA).body, /คำขอนี้มีผู้รับผิดชอบอยู่แล้ว/);
  for (const x of m) assert.doesNotMatch(x.subject + x.body, OLD, x.to);
  assert.doesNotMatch(of(m, AAA).body, /bbb@example\.com|บี/, 'ไม่บอกอีเมลผู้รับผิดชอบ');
  // ผู้ดูแลมอบหมายข้ามเขต (KBS-171): ผู้รับผิดชอบนอกเขตได้อีเมลด้วย
  hold(CCC.toUpperCase(), 'ยังไม่เริ่ม');
  m = again();
  assert.deepEqual(m.map((x) => x.to), [AAA, BBB, 'adm@example.com', CCC]);
  assert.match(of(m, CCC).body, /คำขอนี้อยู่ในความรับผิดชอบของคุณ/);
  assert.doesNotMatch(of(m, CCC).body, /ที่คุณดูแล/, 'ไม่บอกว่าเป็นเขตของคนนอกเขต');
  // ผู้รับผิดชอบถูกปิดการใช้งาน: ไม่ส่งถึงคนนั้น
  hold('off@example.com', 'กำลังให้คะแนน');
  m = again();
  assert.deepEqual(m.map((x) => x.to), [AAA, BBB, 'adm@example.com']);
  assert.match(m[0].body, /คำขอนี้มีผู้รับผิดชอบอยู่แล้ว/);
  // ผู้รับผิดชอบเดิมขอถอนตัว: ไม่บอกว่าระบบมอบหมายให้ (เขตที่มีคนเดียวระบบไม่มอบหมายซ้ำ)
  hold(CCC, 'ขอถอนตัว');
  g.mails.length = 0;
  g.ctx.notifyRegion_({ ...obj, province: 'นครปฐม' }, g.ctx.QA_AWARDS.annual, true);
  assert.deepEqual(g.mails.map((x) => x.to), [CCC]);
  assert.match(g.mails[0].body, /ผู้รับผิดชอบเดิมขอถอนตัว/);
  assert.doesNotMatch(g.mails[0].body, OLD);
  // คอลัมน์ของแท็บสลับกัน = อ่านผู้รับผิดชอบไม่ได้ → ไม่เดาสถานะ
  [rv.rows[0][1], rv.rows[0][4]] = [rv.rows[0][4], rv.rows[0][1]];
  m = again();
  assert.match(m[0].body, /ดูผู้รับผิดชอบปัจจุบันได้ในเมนู "งานของฉัน"/);
  assert.doesNotMatch(m[0].body, OLD);
  // ส่งครั้งแรกยังเป็นข้อความเดิม และไม่อ่านแท็บการให้คะแนน
  hold(BBB, 'กำลังให้คะแนน');
  g.mails.length = 0;
  g.ctx.notifyRegion_(obj, g.ctx.QA_AWARDS.annual);
  assert.match(g.mails[0].subject, /ใบสมัครใหม่ในเขตสุขภาพที่ 4: QA70-A-0001/);
  assert.match(g.mails[0].body, /เขตนี้มีผู้รับผิดชอบ 3 คน คำขอนี้ยังไม่มีผู้ดูแล/);
});

test('ผู้สมัครกดส่งใบสมัครจริง: อีเมลถึงผู้สมัคร กรรมการ และผู้ดูแลที่ระบุเขต (KBS-161, KBS-164)', async () => {
  const g = applicant(REGION4, '2020-01-01');
  const tok = g.ctx.createSession_('owner@example.com', true).token;
  const ap = { productType: 'hazard', name: 'วิสาหกิจลับ', chairman: 'c', address: 'a', province: 'นนทบุรี', establishedDate: '2000-01-01',
    productName: 'น้ำยาล้างจาน', productRegNo: 'r', coordinator: 'c', phone: '0811111111' };
  const answers = { '1.4': { choice: 'certify' }, '3.1': { choice: 'community' }, '3.2': { choice: 'ok' }, '3.14': { price: 100, qty: 5000 } };
  const { id } = g.call('apiCreateApp', tok, 'product');
  const now = () => g.ctx.findApp_(id).obj.updatedAt;
  g.call('apiSaveApp', tok, id, { applicant: { name: ap.name, province: ap.province }, answers: {} }, now());
  attachRequired(g.ctx, 'product', { applicant: ap, answers }, (...f) => g.call('apiUpload', tok, id, ...f));
  g.mails.length = 0;
  g.call('apiSubmit', tok, id, { applicant: ap, consent: true, sampleAck: true, answers }, now());
  assert.deepEqual(g.mails.map((m) => m.to).filter((e) => /example\.com$/.test(e)), ['owner@example.com', AAA, BBB, 'adm@example.com']);
  assert.match(g.mails.find((m) => m.to === AAA).subject, /ใบสมัครใหม่ในเขตสุขภาพที่ 4/);
  // ผู้ดูแลเปิดให้แก้ไข (สถานะกลับเป็นร่าง "ส่งเมื่อ" คงไว้) แล้วผู้สมัครส่งใหม่ → อีเมลถึงกรรมการเป็นแบบส่งใหม่ (KBS-177)
  const apps = g.sheets.get('ใบสมัคร'), iStatus = g.ctx.APP_COLS.findIndex((c) => c[0] === 'status');
  apps.rows[g.ctx.findApp_(id).row - 1][iStatus] = g.ctx.STATUS_DRAFT;
  g.mails.length = 0;
  g.call('apiSubmit', tok, id, { applicant: ap, consent: true, sampleAck: true, answers }, now());
  const re = g.mails.find((m) => m.to === AAA);
  assert.match(re.subject, /ผู้สมัครส่งคำขอที่แก้ไขแล้ว/);
  assert.doesNotMatch(re.body, /มีใบสมัครใหม่/);
});
