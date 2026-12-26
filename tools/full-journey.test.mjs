// KBS-190 เส้นทางเต็มของทั้ง 4 ประเภทรางวัล: ขอรหัสทางอีเมล → สมัคร → แนบ → ส่ง → มอบหมาย → ให้คะแนน → ขอเอกสารเพิ่ม
// → ผู้สมัครส่งกลับ → กรรมการส่งผล → ผู้ดูแลบันทึกประวัติคดี → ผลในหน้านำเสนอ
// รันโค้ดจริงของทั้งสองโปรเจกต์บน Sheet จำลองชุดเดียวกัน (ส่งสถานะไปมาด้วย exportState/importState) · ข้อมูลปลอม — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachRequired, makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';
import { fullScore } from './case-helper.mjs';
import { seedState } from './seed.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 60, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const REVIEWER = 'reviewer@example.com';
const PDF = Buffer.from('%PDF-1.4 extra doc').toString('base64');
const plain = (x) => JSON.parse(JSON.stringify(x));

function login(g, email) {
  g.call('apiRequestCode', email);
  const mail = g.mails.filter((m) => m.to === email).pop();
  assert.ok(mail, 'ต้องได้อีเมลรหัสถึง ' + email);
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(mail.body)[1]).token;
}
/** แอปผู้สมัครกับระบบเจ้าหน้าที่ใช้ Sheet เดียวกัน: ย้ายข้อมูลทั้งหมดไปอีกโปรเจกต์ เวลาเดินต่อจากเดิม */
function handOver(from, to) {
  to.importState(from.exportState());
  to.clock.offset = from.clock.offset + 60 * 1000;
  to.mails.length = 0;
}

for (const awardId of ['annual', 'best', 'product', 'export']) {
  test('เส้นทางเต็ม ' + awardId + ': สมัครจนถึงผลรางวัล', async () => {
    const a = makeGas({ fakeClock: true }), s = await makeStaffGas({ fakeClock: true });
    a.importState(JSON.parse(STATE));
    a.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
    const C = a.ctx, award = C.QA_AWARDS[awardId], email = 'journey-' + awardId + '@example.com';

    // คำตอบของคำขอจำลองที่ส่งแล้วประเภทเดียวกัน แต่สมัครใหม่ตั้งแต่ต้นด้วยอีเมลใหม่
    const like = SEED.manifest.find((m) => m.status === 'submitted' && m.award === award.code);
    const owner = String(C.findApp_(like.id).obj.email);
    const data = plain(a.call('apiGetApp', C.createSession_(owner, true).token, like.id).data);

    let me = login(a, email);
    assert.deepEqual(plain(a.call('apiLogin', me).apps), [], 'อีเมลใหม่ยังไม่มีใบสมัคร');
    const { id } = a.call('apiCreateApp', me, awardId, C.TERMS_VERSION);
    assert.match(id, new RegExp('^QA70-' + award.code + '-\\d{4}$'));
    a.call('apiSaveApp', me, id, data, a.call('apiGetApp', me, id).updatedAt);
    assert.throws(() => a.call('apiSubmit', me, id, data, a.call('apiGetApp', me, id).updatedAt), /แนบ|ยังไม่ครบ/, 'ยังไม่แนบไฟล์ ส่งไม่ได้');
    const slots = attachRequired(C, awardId, data, (...f) => a.call('apiUpload', me, id, ...f), { files: a.call('apiGetApp', me, id).files });
    assert.ok(slots.length > 3, 'แนบไฟล์ที่ต้องมี ' + slots.length + ' ช่อง');
    a.mails.length = 0;
    a.call('apiSubmit', me, id, data, a.call('apiGetApp', me, id).updatedAt);
    assert.ok(a.mails.some((m) => m.to === email && m.body.includes(id)), 'ผู้สมัครได้อีเมลยืนยันพร้อมเลขคำขอ');
    assert.equal(a.call('apiLogin', me).apps[0].stage, 'review');

    // ระบบเจ้าหน้าที่
    handOver(a, s);
    let admin = login(s, 'admin@example.com'), rev = login(s, REVIEWER);
    assert.ok(s.call('apiAssignList', admin).apps.some((x) => x.id === id), 'เห็นในรายการมอบหมาย');
    s.mails.length = 0;
    s.call('apiAssign', admin, [{ id, from: '' }], REVIEWER, '');
    assert.ok(s.mails.some((m) => m.to === REVIEWER && m.body.includes(id)), 'กรรมการได้อีเมลงาน');
    let open = s.call('apiReviewOpen', rev, id);
    const files = Object.values(open.files).flat();
    assert.ok(files.length >= slots.length, 'กรรมการเห็นไฟล์ครบทุกช่องที่แนบ: ' + files.length + '/' + slots.length);
    const st = s.call('apiReviewSave', rev, id, { items: fullScore(award) }, open.review.updatedAt);

    // ขอเอกสารเพิ่ม 1 ข้อที่มีช่องแนบ
    const item = award.sections.flatMap((x) => x.items).find((it) => it.type !== 'gate' && (it.files || []).length && !it.adminCheck);
    s.mails.length = 0;
    s.call('apiDocRequest', rev, id, { items: [item.id], message: 'ขอเอกสารทดสอบ', due: '2026-12-25' }, st.review.updatedAt);
    const ask = s.mails.find((m) => m.to === email);
    assert.ok(ask && ask.body.includes(id), 'ผู้สมัครได้อีเมลขอเอกสาร');
    assert.doesNotMatch(ask.body + (ask.html || ''), /drive\.google\.com|reviewer@/, 'ไม่มีลิงก์ Drive และไม่บอกว่าใครเป็นกรรมการ');

    // ผู้สมัครแนบเพิ่มแล้วส่งกลับ
    handOver(s, a);
    me = login(a, email);
    let app = a.call('apiGetApp', me, id);
    assert.deepEqual([app.review.stage, plain(app.review.request.items)], ['docs', [item.id]]);
    const slot = item.files.find((f) => !f.image && !f.retired) || item.files[0];
    a.call('apiUpload', me, id, slot.key, 'เพิ่ม.pdf', 'application/pdf', PDF);
    a.call('apiDocReturn', me, id, app.review.request.at);
    assert.equal(a.call('apiGetApp', me, id).review.stage, 'review');

    // กรรมการส่งผล · ผลรางวัลรอผู้ดูแลบันทึกประวัติคดี (KBS-142)
    handOver(a, s);
    admin = login(s, 'admin@example.com'); rev = login(s, REVIEWER);
    open = s.call('apiReviewOpen', rev, id);
    assert.equal(Object.values(open.files).flat().length, files.length + 1, 'กรรมการเห็นไฟล์ที่ส่งเพิ่ม');
    s.call('apiReviewSubmit', rev, id, open.review.updatedAt);
    const row = () => s.call('apiPresentList', admin, award.code, { refresh: true }).apps.find((x) => x.id === id);
    assert.equal(row().result, 'casePending');
    const c = s.call('apiCaseList', admin).apps.find((x) => x.id === id);
    s.call('apiCaseSave', admin, [{ id, saw: c.res ? c.res.at : '' }], 'clean', '');
    assert.equal(row().result, 'pass', 'คะแนนเต็มและไม่มีคดี = ผ่านเกณฑ์');
    assert.equal(row().total, 100);

    // ผู้สมัครเห็นว่าส่งแล้วเท่านั้น ไม่เห็นคะแนนหรือผล
    handOver(s, a);
    me = login(a, email);
    app = a.call('apiGetApp', me, id);
    assert.doesNotMatch(JSON.stringify(app.review) + JSON.stringify(a.call('apiLogin', me).apps), /reviewer@|pass|casePending|"total"/);
    assert.throws(() => a.call('apiSaveApp', me, id, data, app.updatedAt), /ส่งแล้ว/);
  });
}
