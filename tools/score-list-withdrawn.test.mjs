// รอบตรวจโค้ด 25 ธ.ค. 69 กลุ่ม 1 ข้อ 1–4 (KBS-179): คะแนนในรายการต้องตรงกับผลจริง · กรรมการที่ถอนตัวไม่เห็นคำขอนั้นอีก
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';
import { fullScore } from './case-helper.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const REV = 'any@example.com', AAA = 'aaa@example.com', BBB = 'bbb@example.com';

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
async function staffGas(team = []) {
  const g = await makeStaffGas({ fakeClock: true });
  g.importState(JSON.parse(STATE));
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const sh = g.sheets.get('เจ้าหน้าที่');
  team.forEach(([email, name, regions]) => sh.rows.push([email, name, 'reviewer', regions, 'TRUE', '']));
  return g;
}
const awardOf = (g, code) => Object.values(g.ctx.QA_AWARDS).find((a) => a.code === code);
const itemsOf = (award) => award.sections.flatMap((s) => s.items);
/** คะแนนที่ผู้สมัครประเมินตนเองรายข้อ อ่านจากใบสมัครปลอมโดยตรง */
function selfOf(g, id) {
  const f = g.ctx.findApp_(id), award = g.ctx.intakeAward_(f.obj);
  return g.ctx.reviewSelf_(award, JSON.parse(f.obj.json), {}, f.obj.submittedAt);
}
/** คำขอประเภท code ที่ผู้สมัครตอบข้อประวัติคดี (ข้อคะแนน) ว่าไม่มีประวัติ */
function cleanApp(g, code, caseItem) {
  const hit = SENT.find((m) => m.award === code && selfOf(g, m.id)[caseItem].hi > 0);
  assert.ok(hit, 'seed ต้องมีคำขอ ' + code + ' ที่ตอบข้อ ' + caseItem + ' ว่าไม่มีประวัติ');
  return hit;
}
/** ผู้ดูแลมอบหมายคำขอให้กรรมการที่ดูแลทุกเขต */
async function assigned(code, caseItem) {
  const g = await staffGas([[REV, 'ทดสอบ กรรมการ ทุกเขต', '']]);
  const admin = login(g, 'admin@example.com'), rev = login(g, REV);
  const app = caseItem ? cleanApp(g, code, caseItem) : SENT.find((m) => m.award === code);
  g.call('apiAssign', admin, [{ id: app.id, from: '' }], REV, '');
  const caseRow = () => plain(g.call('apiCaseList', admin)).apps.find((a) => a.id === app.id);
  const put = (key, note = '') => plain(g.call('apiCaseSave', admin, [{ id: app.id, saw: (caseRow().res || {}).at || '' }], key, note));
  const open = (tok = rev) => plain(g.call('apiReviewOpen', tok, app.id));
  const mine = () => plain(g.call('apiMyWork', rev)).items.find((x) => x.id === app.id);
  return { g, admin, rev, app, award: awardOf(g, code), put, open, mine };
}
/** คะแนนรวมที่หน้าให้คะแนนแสดง: ข้อที่มีค่าใช้คะแนนนั้น ข้อที่ยังไม่มีค่านับตามผู้สมัคร (สูตรของ itemRange ใน s_score.html) */
function pageTotal(g, award, o) {
  let lo = 0, hi = 0;
  const gateFail = itemsOf(award).some((it) => it.type === 'gate' && o.review.items[it.id] && o.review.items[it.id].pass === false);
  for (const it of itemsOf(award)) {
    if (it.type === 'gate') continue;
    const v = o.review.items[it.id];
    if (v) { const s = g.ctx.reviewItemScore_(it, v, o.app.applicant.productType).score; lo += s; hi += s; }
    else if (!(o.review.status === 'done' && gateFail)) { lo += o.self[it.id].lo || 0; hi += o.self[it.id].hi || 0; }
  }
  return { lo: Math.round(lo * 10) / 10, hi: Math.round(hi * 10) / 10 };
}

test('ข้อ 2 — คะแนนรวมในงานของฉันใช้ผลตรวจประวัติคดีของผู้ดูแล · ก่อนผู้ดูแลบันทึกนับตามผู้สมัคร', async () => {
  for (const [code, item, max] of [['P', '2.1', 15], ['E', '2.1', 15], ['B', '6', 10]]) {
    const { g, app, award, put, open, mine, rev } = await assigned(code, item);
    const before = mine().score;
    assert.deepEqual(before, pageTotal(g, award, open()), code + ' ก่อนบันทึก: รายการตรงกับหน้าให้คะแนน');
    assert.equal(selfOf(g, app.id)[item].hi, max, code + ' ผู้สมัครตอบว่าไม่มีประวัติ จึงนับคะแนนข้อนี้ไปก่อน');

    put(code === 'B' ? 'case' : 'accused', 'หนังสือ สสจ. ทดสอบ');
    const after = mine().score;
    assert.deepEqual(after, pageTotal(g, award, open()), code + ' หลังบันทึก: รายการตรงกับหน้าให้คะแนน');
    assert.equal(after.hi, Math.round((before.hi - max) * 10) / 10, code + ' ผู้ดูแลพบประวัติ ข้อ ' + item + ' ได้ 0 คะแนนรวมลดลง ' + max);

    // ให้คะแนนบางข้อแล้ว ผลตรวจของผู้ดูแลก็ยังถูกใช้
    const first = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck);
    g.call('apiReviewSave', rev, app.id, { items: { [first.id]: { pass: true } } }, open().review.updatedAt);
    assert.deepEqual(mine().score, pageTotal(g, award, open()), code + ' ให้คะแนนบางข้อแล้ว');

    put('clean');
    assert.deepEqual(mine().score, before, code + ' ผู้ดูแลแก้เป็นไม่พบประวัติ คะแนนกลับมาเท่าที่ผู้สมัครประเมิน');
  }
});

test('ข้อ 2 — คำขอที่ยังรอแบ่งในเขตและคำขอที่คนอื่นถือ ใช้ผลตรวจของผู้ดูแลเหมือนกัน', async () => {
  const g0 = await staffGas();
  const app = cleanApp(g0, 'P', '2.1'), region = g0.ctx.qaRegionOf_(app.province);
  const g = await staffGas([[AAA, 'เอ', String(region)], [BBB, 'บี', String(region)]]);
  g.setSetting('openDate', '2026-01-01');
  const admin = login(g, 'admin@example.com'), a = login(g, AAA), b = login(g, BBB);
  const pool = () => plain(g.call('apiMyWork', a)).region.pool.find((x) => x.id === app.id);
  const before = pool().score;
  g.call('apiCaseSave', admin, [{ id: app.id, saw: '' }], 'accused', 'หนังสือ สสจ. ทดสอบ');
  assert.equal(pool().score.hi, before.hi - 15, 'รอแบ่ง: ข้อ 2.1 ได้ 0 ตามผลของผู้ดูแล');
  const w = plain(g.call('apiMyWork', a));
  g.call('apiRegionAssign', a, [app.id], w.region.mates.find((m) => m.name === 'บี').key, '');
  const other = plain(g.call('apiMyWork', a)).others.find((x) => x.id === app.id);
  const own = plain(g.call('apiMyWork', b)).items.find((x) => x.id === app.id);
  assert.deepEqual(other.score, own.score, 'คนในเขตเห็นคะแนนเดียวกับคนที่ถืออยู่');
  assert.equal(own.score.hi, before.hi - 15);
});

test('ข้อ 3 — ส่งผลว่าไม่ผ่านคุณสมบัติ: ข้อที่ไม่ได้ให้คะแนนนับ 0 รายการไม่แสดงคะแนนของผู้สมัคร', async () => {
  for (const code of ['A', 'B', 'P', 'E']) {
    const { g, app, award, rev, open, mine } = await assigned(code);
    assert.ok(mine().score.hi > 0, code + ' seed ต้องมีคะแนนที่ผู้สมัครประเมิน');
    const gate = itemsOf(award).find((it) => it.type === 'gate' && !it.adminCheck);
    let st = g.call('apiReviewSave', rev, app.id, { items: { [gate.id]: { pass: false, note: 'เอกสารไม่ตรง' } } }, open().review.updatedAt);
    assert.deepEqual(mine().score, pageTotal(g, award, open()), code + ' ยังไม่ส่งผล: ข้อที่เหลือยังนับตามผู้สมัคร');
    assert.ok(mine().score.hi > 0, code);
    st = plain(g.call('apiReviewSubmit', rev, app.id, st.review.updatedAt));
    assert.equal(st.summary.result, 'notQualified', code);
    assert.deepEqual(mine().score, { lo: st.summary.total, hi: st.summary.total }, code + ' ส่งผลแล้ว: ตรงกับคะแนนที่ระบบบันทึก');
    assert.deepEqual(mine().score, { lo: 0, hi: 0 }, code);
  }
});

test('ข้อ 1 — ผู้ดูแลแก้ผลตรวจคดีหลังส่งผล แล้วคะแนนไม่ครบ: ระบบเปิดให้กรรมการให้คะแนนต่อ ไม่ค้างเป็นส่งผลแล้ว', async () => {
  const { g, admin, app, award, rev, put, open, mine } = await assigned('P');
  put('case', 'คดีทดสอบ');
  let st = plain(g.call('apiReviewSubmit', rev, app.id, open().review.updatedAt)); // ไม่ผ่านคุณสมบัติจากผลตรวจ ส่งผลได้ทันที
  assert.deepEqual([st.review.status, st.summary.result], ['done', 'notQualified']);
  const mails = g.mails.length;

  const res = put('clean');
  assert.deepEqual([res.saved, res.reopened], [1, [app.id]], 'ผลของ apiCaseSave บอกคำขอที่ถูกเปิดให้คะแนนต่อ');
  const o = open();
  assert.deepEqual([o.review.status, o.review.submittedAt, o.canEdit], ['doing', '', true]);
  assert.equal(mine().status, 'doing');
  assert.ok(o.summary.missing.length > 10 && !o.summary.result, 'คะแนนยังไม่ครบ จึงยังไม่มีผล');
  const row = g.sheets.get('การให้คะแนน').objects().find((r) => r['เลขคำขอ'] === app.id);
  assert.equal(row['สถานะ'], 'กำลังให้คะแนน');
  const log = g.sheets.get('ประวัติการให้คะแนน').objects().filter((r) => r['เลขคำขอ'] === app.id && r['ข้อ'] === 'ปลดล็อก').pop();
  assert.ok(log && /ประวัติคดี/.test(log['เหตุผล']) && log['อีเมลผู้แก้'] === 'admin@example.com', 'ลงประวัติว่าปลดล็อกเพราะผลตรวจประวัติคดีเปลี่ยน');
  const mail = g.mails.slice(mails).filter((m) => m.to === REV);
  assert.equal(mail.length, 1, 'แจ้งกรรมการทางอีเมล 1 ฉบับ');
  assert.match(mail[0].subject + mail[0].body, new RegExp(app.id));
  assert.match(mail[0].body, /ประวัติคดี/);
  assert.match(mail[0].body, /ส่งผลคะแนน/);
  // หน้านำเสนอไม่มีใบนี้
  const pres = plain(g.call('apiPresentList', admin, 'P'));
  assert.ok(!JSON.stringify(pres).includes(app.id), 'ใบที่คะแนนไม่ครบไม่อยู่ในรายชื่อนำเสนอ');

  // ให้คะแนนครบแล้วส่งผลใหม่ได้ตามปกติ
  st = g.call('apiReviewSave', rev, app.id, { items: fullScore(award) }, o.review.updatedAt);
  st = plain(g.call('apiReviewSubmit', rev, app.id, st.review.updatedAt));
  assert.deepEqual([st.review.status, st.summary.result, st.summary.total], ['done', 'pass', 100]);
});

test('ข้อ 1 — ผลตรวจเปลี่ยนแต่คะแนนยังครบ: ยังเป็นส่งผลแล้ว ไม่ปลดล็อก ไม่ส่งอีเมล', async () => {
  const { g, app, award, rev, put, open } = await assigned('P');
  let st = g.call('apiReviewSave', rev, app.id, { items: fullScore(award) }, open().review.updatedAt);
  g.call('apiReviewSubmit', rev, app.id, st.review.updatedAt);
  const mails = g.mails.length;
  for (const [key, note, result] of [['clean', '', 'pass'], ['case', 'คดีทดสอบ', 'notQualified'], ['accused', 'ถูกกล่าวหา', 'pass'], ['', 'ล้างผล', 'casePending']]) {
    const res = put(key, note);
    assert.deepEqual(res.reopened, [], key);
    const o = open();
    assert.deepEqual([o.review.status, o.summary.result], ['done', result], key);
  }
  assert.equal(g.mails.length, mails);
});

test('ข้อ 4 — กรรมการที่ขอถอนตัว: ไม่เห็นคำขอนั้นในงานของฉัน เปิดไม่ได้ ส่งต่อไม่ได้ จนกว่าผู้ดูแลจะมอบหมายคืน', async () => {
  const g0 = await staffGas();
  const n = {};
  SENT.forEach((m) => { const r = g0.ctx.qaRegionOf_(m.province); if (r) n[r] = (n[r] || 0) + 1; });
  const region = Number(Object.keys(n).sort((x, y) => n[y] - n[x])[0]);
  const g = await staffGas([[AAA, 'เอ', String(region)], [BBB, 'บี', String(region)]]);
  g.setSetting('openDate', '2026-01-01');
  const admin = login(g, 'admin@example.com'), a = login(g, AAA), b = login(g, BBB);
  const work = (tok) => plain(g.call('apiMyWork', tok));
  const keyOf = (tok, name) => work(tok).region.mates.find((m) => m.name === name).key;
  const id = work(a).region.pool[0].id;
  const seen = (tok) => { const w = work(tok); return { items: w.items.some((x) => x.id === id), pool: w.region.pool.some((x) => x.id === id), others: w.others.some((x) => x.id === id) }; };

  g.call('apiRegionAssign', a, [id], keyOf(a, 'เอ'), '');
  assert.deepEqual(seen(a), { items: true, pool: false, others: false });
  assert.deepEqual(seen(b), { items: false, pool: false, others: true }, 'เพื่อนร่วมเขตเห็นว่าใครถืออยู่');
  const st = plain(g.call('apiReviewWithdraw', a, id, 'เป็นญาติกับเจ้าของกิจการ', g.call('apiReviewOpen', a, id).review.updatedAt));
  assert.equal(st.review.status, 'withdraw');

  assert.deepEqual(seen(a), { items: false, pool: false, others: false }, 'คนที่ถอนตัวไม่เห็นคำขอนั้นในส่วนใดของงานของฉัน');
  throws(() => g.call('apiReviewOpen', a, id), /ขอถอนตัว/);
  const pass = plain(g.call('apiRegionAssign', a, [id], keyOf(a, 'บี'), 'ส่งต่อ'));
  assert.equal(pass.assigned, 0, 'คนที่ถอนตัวส่งต่อคำขอนั้นไม่ได้');
  assert.match(pass.skipped[0].reason, /ขอถอนตัว/);
  assert.deepEqual(seen(b), { items: false, pool: true, others: false }, 'เพื่อนร่วมเขตเห็นคำขอกลับมารอแบ่ง');

  // เพื่อนรับไปทำ: คนที่ถอนตัวก็ยังไม่เห็นว่าใครทำและคะแนนเท่าไร
  g.call('apiRegionAssign', b, [id], keyOf(b, 'บี'), '');
  assert.deepEqual(seen(b), { items: true, pool: false, others: false });
  assert.deepEqual(seen(a), { items: false, pool: false, others: false }, 'มีคนรับต่อแล้ว คนที่ถอนตัวก็ไม่เห็น');
  throws(() => g.call('apiReviewOpen', a, id), /ไม่ได้รับมอบหมาย/);
  // ผู้ดูแลยังเห็นและเปิดได้
  const row = plain(g.call('apiAssignList', admin)).apps.find((x) => x.id === id);
  assert.deepEqual([row.reviewer, row.withdrew], [BBB, [AAA]]);

  // ผู้ดูแลมอบหมายคืนให้คนเดิมโดยยืนยัน: กลับมาเห็นและเปิดได้
  const back = plain(g.call('apiAssign', admin, [{ id, from: BBB, again: true }], AAA, ''));
  assert.equal(back.assigned, 1);
  assert.deepEqual(seen(a), { items: true, pool: false, others: false });
  assert.equal(plain(g.call('apiReviewOpen', a, id)).review.status, 'todo');
});

test('ข้อ 4 — เขตที่มีกรรมการคนเดียว: ถอนตัวแล้วคำขอหายจากงานของฉัน ผู้ดูแลยังเห็นและมอบหมายคนอื่นได้', async () => {
  const g0 = await staffGas();
  const region = g0.ctx.qaRegionOf_(SENT[0].province);
  const g = await staffGas([[AAA, 'เอ', String(region)], [REV, 'ทุกเขต', '']]);
  g.setSetting('openDate', '2026-01-01');
  const admin = login(g, 'admin@example.com'), a = login(g, AAA);
  const id = SENT[0].id;
  assert.ok(g.call('apiMyWork', a).items.some((x) => x.id === id));
  g.call('apiReviewWithdraw', a, id, 'มีส่วนได้เสีย', g.call('apiReviewOpen', a, id).review.updatedAt);
  const w = plain(g.call('apiMyWork', a));
  assert.ok(!w.items.some((x) => x.id === id) && !w.others.some((x) => x.id === id));
  const row = plain(g.call('apiAssignList', admin)).apps.find((x) => x.id === id);
  assert.deepEqual([row.status, row.reviewer], ['withdraw', AAA]);
  assert.equal(plain(g.call('apiReviewOpen', admin, id)).review.status, 'withdraw', 'ผู้ดูแลเปิดดูคะแนนที่ให้ไว้ก่อนถอนตัวได้');
  assert.equal(plain(g.call('apiAssign', admin, [{ id, from: AAA }], REV, 'ถอนตัว')).assigned, 1);
  assert.ok(!plain(g.call('apiMyWork', a)).others.some((x) => x.id === id), 'คนนอกเขตรับไปแล้ว คนที่ถอนตัวก็ไม่เห็นในรายการของเขต');
});
