// KBS-100: รางวัลผลิตภัณฑ์ (P, E) ต้องส่งผลิตภัณฑ์ 3 ชิ้นเพื่อประกอบการพิจารณา
// ผู้สมัครกดรับทราบก่อนส่งใบสมัคร และอีเมลยืนยันบอกชื่อผลิตภัณฑ์ จำนวน และที่อยู่จัดส่ง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachRequired, makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const EMAIL = 'owner@example.com';
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function fresh() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_(EMAIL, true).token;
  g.api = (name, ...args) => {
    if (name === 'apiSaveApp' || name === 'apiSubmit') args.push(g.ctx.findApp_(args[0]).obj.updatedAt);
    return g.call(name, tok, ...args);
  };
  return g;
}
const AP = { productType: 'hazard', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'c', address: 'a', province: 'นนทบุรี', siteLicense: 's',
  establishedDate: '2000-01-01', productName: 'น้ำยาล้างจานสมุนไพร', productRegNo: 'r', coordinator: 'c', phone: '0811111111' };
const ANSWERS = { '1.4': { choice: 'certify' }, '3.1': { choice: 'community' }, '3.2': { choice: 'ok' }, '3.14': { price: 100, qty: 5000 } };
/** ใบสมัครประเภท P ที่แนบไฟล์จำเป็นครบ พร้อมส่ง */
function readyProduct(g) {
  const { id } = g.api('apiCreateApp', 'product');
  g.api('apiSaveApp', id, { applicant: { name: AP.name, province: AP.province }, answers: {} });
  attachRequired(g.ctx, 'product', { applicant: AP, answers: ANSWERS }, (...f) => g.api('apiUpload', id, ...f));
  return id;
}

test('รางวัลผลิตภัณฑ์ P และ E กำหนดส่งผลิตภัณฑ์ 3 ชิ้น · รางวัลสถานประกอบการไม่ต้องส่ง', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS;
  assert.equal(A.product.samples, 3);
  assert.equal(A.export.samples, 3);
  assert.equal(A.annual.samples, 1, 'A ส่งผลิตภัณฑ์อันดับ 1–3 อย่างละ 1 ชิ้น (KBS-144)');
  assert.equal(A.best.samples, undefined);
});

test('ที่อยู่จัดส่งอยู่ในแท็บตั้งค่า (setup เติมให้ Sheet เดิม) และหน้าเว็บได้รับค่านี้', () => {
  const g = fresh();
  const row = g.ctx.DEFAULT_SETTINGS.find((r) => r[0] === 'sampleShipTo');
  assert.ok(row, 'มีแถว sampleShipTo');
  assert.match(row[1], /กองส่งเสริมงานคุ้มครองผู้บริโภค/);
  assert.match(row[1], /88\/24 ถนนติวานนท์/);
  assert.match(row[1], /11000/);
  const year = g.ctx.DEFAULT_SETTINGS.find((r) => r[0] === 'awardYear')[1];
  assert.deepEqual(row[1].match(/25\d\d/g), [year], 'ปีในที่อยู่ตรงกับปีรางวัล (KBS-117)');
  assert.ok(g.sheets.get('ตั้งค่า').objects().some((o) => Object.values(o).includes('sampleShipTo')), 'setup เขียนแถวลงแท็บ');
  assert.equal(g.ctx.bootData_('home').settings.sampleShipTo, row[1]);
});

test('ข้อมูลที่บันทึก: รับทราบการส่งผลิตภัณฑ์เก็บเฉพาะค่า true', () => {
  const g = fresh();
  const P = g.ctx.QA_AWARDS.product;
  assert.equal(g.ctx.cleanData_(P, { sampleAck: true }).sampleAck, true);
  for (const v of ['true', 1, 'yes', null, undefined, false]) assert.equal(g.ctx.cleanData_(P, { sampleAck: v }).sampleAck, false, String(v));
});

test('ส่งใบสมัครผลิตภัณฑ์โดยไม่กดรับทราบการส่งผลิตภัณฑ์ไม่ได้ · กดแล้วส่งได้ และอีเมลบอกสิ่งที่ต้องส่ง', () => {
  const g = fresh();
  const id = readyProduct(g);
  throws(() => g.api('apiSubmit', id, { applicant: AP, consent: true, answers: ANSWERS }), /รับทราบการส่งผลิตภัณฑ์/);
  g.mails.length = 0;
  g.api('apiSubmit', id, { applicant: AP, consent: true, sampleAck: true, answers: ANSWERS });
  const mail = g.mails.find((m) => m.to === EMAIL);
  assert.ok(mail, 'ส่งอีเมลยืนยันถึงผู้สมัคร');
  assert.match(mail.subject, /ยื่นใบสมัครเรียบร้อย/);
  assert.match(mail.body, /ส่งผลิตภัณฑ์ "น้ำยาล้างจานสมุนไพร" จำนวน 3 ชิ้น/);
  assert.match(mail.body, new RegExp('เขียนเลขคำขอ ' + id + ' '));
  assert.match(mail.body, /ส่งผลิตภัณฑ์เพื่อประกอบการพิจารณา ภายในวันที่ 12 กุมภาพันธ์ 2570/);
  assert.ok(mail.body.includes(g.ctx.getSetting_('sampleShipTo', '')), 'มีที่อยู่จัดส่งจากแท็บตั้งค่า');
});

test('B ไม่ต้องกดรับทราบ และอีเมลไม่พูดถึงการส่งผลิตภัณฑ์', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS.best;
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], missingFields: [], disqualify: [], missingRequiredFiles: [] };
  const probs = [...g.ctx.submitProblems_(A, { applicant: AP, consent: true, answers: {} }, sum)];
  assert.ok(!probs.some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)), probs.join(' | '));
  const P = g.ctx.QA_AWARDS.product;
  const pp = [...g.ctx.submitProblems_(P, { applicant: AP, consent: true, answers: {} }, sum)];
  assert.ok(pp.some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)), 'ประเภท P ต้องกดรับทราบ');
  g.mails.length = 0;
  g.ctx.notifySubmitted_({ id: 'QA70-B-0001', email: EMAIL, name: 'n', productName: 'x', fileCount: 1 }, A, { lo: 1, hi: 1 });
  assert.doesNotMatch(g.mails[0].body, /ส่งผลิตภัณฑ์/);
});

test('KBS-144 A: กดรับทราบก่อนส่ง · ส่งผลิตภัณฑ์อันดับ 1–3 ที่กรอก อย่างละ 1 ชิ้น ทั้งในหน้าเว็บและอีเมล', () => {
  const g = fresh(), C = g.ctx, A = C.QA_AWARDS.annual;
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], missingFields: [], disqualify: [], missingRequiredFiles: [] };
  assert.ok([...C.submitProblems_(A, { applicant: AP, consent: true, answers: {} }, sum)].some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)));
  const ap = { productName: 'น้ำพริก', productName2: ' แกงไตปลา ', productName3: '' };
  assert.deepEqual([...C.qaSampleProducts(A, ap)], ['น้ำพริก', 'แกงไตปลา']);
  assert.equal(C.qaSampleNamesText([...C.qaSampleProducts(A, ap)]) + ' ' + C.qaSampleQty(A, 2), '"น้ำพริก" และ "แกงไตปลา" อย่างละ 1 ชิ้น');
  assert.equal(C.qaSampleNamesText(['ก', 'ข', 'ค']), '"ก", "ข" และ "ค"');
  assert.equal(C.qaSampleQty(C.QA_AWARDS.product, 1), 'จำนวน 3 ชิ้น', 'P เดิม');
  g.mails.length = 0;
  C.notifySubmitted_({ id: 'QA70-A-0001', email: EMAIL, name: 'n', productName: 'น้ำพริก / แกงไตปลา', fileCount: 1, json: JSON.stringify({ applicant: ap }) }, A, { lo: 1, hi: 1 });
  const mail = g.mails.find((m) => m.to === EMAIL);
  assert.match(mail.subject, /โปรดส่งผลิตภัณฑ์ อย่างละ 1 ชิ้น/);
  assert.match(mail.body, /โปรดส่งผลิตภัณฑ์ "น้ำพริก" และ "แกงไตปลา" อย่างละ 1 ชิ้น/);
});

test('KBS-140 วันสุดท้ายส่งตัวอย่างและผู้ติดต่อของผลิตภัณฑ์หมดอายุสั้นมาจากแท็บตั้งค่า', () => {
  const g = fresh(), C = g.ctx;
  const boot = () => { C.settingsCache_ = null; return C.publicSettings_(C.getSettings_()); };
  const mail = () => { C.settingsCache_ = null; return C.sampleMailLines_({ id: 'QA70-P-0001', productName: 'x' }, C.QA_AWARDS.product).join('\n'); };
  assert.equal(boot().sampleDueText, '12 กุมภาพันธ์ 2570');
  assert.equal(boot().docLastText, '21 กุมภาพันธ์ 2570');
  // ยังไม่ใส่ชื่อผู้ติดต่อ = เบอร์กลาง · ไม่มีเบอร์กลาง = ทีมงาน
  g.setSetting('contactPhone', '');
  assert.equal(boot().sampleContact, 'ทีมงาน');
  g.setSetting('contactPhone', '0 0000 0000');
  assert.match(mail(), /วันหมดอายุสั้นยังไม่ต้องส่ง โปรดติดต่อ โทร\. 0 0000 0000 เพื่อนัดวันส่ง/);
  g.setSetting('sampleContact', 'ผู้ประสานงานทดสอบ โทร. 000');
  assert.equal(boot().sampleContact, 'ผู้ประสานงานทดสอบ โทร. 000');
  assert.match(mail(), /ผู้ประสานงานทดสอบ โทร\. 000/);
  for (const v of ['', 'กลางเดือน']) { // ไม่มีวันหรืออ่านไม่ได้ = ไม่พูดถึงวัน
    g.setSetting('sampleDueDate', v);
    assert.equal(boot().sampleDueText, '');
    assert.doesNotMatch(mail(), /ภายในวันที่/);
  }
});

test('หน้าตรวจทาน: ช่องรับทราบการส่งผลิตภัณฑ์อยู่ก่อนปุ่มส่ง และไม่ติ๊ก = ปุ่มส่งกดไม่ได้', () => {
  const form = read('src/js_form.html');
  assert.match(form, /id="sample-ack"/);
  assert.match(form, /AW\.samples && !A\.data\.sampleAck/, 'ปุ่มส่งปิดเมื่อยังไม่รับทราบ');
  assert.match(form, /t\.id === 'sample-ack'\) \{ A\.data\.sampleAck = t\.checked;/);
  assert.ok(form.indexOf('id="sample-ack"') < form.indexOf('id="submit"'), 'ช่องรับทราบอยู่ก่อนปุ่มส่ง');
});
