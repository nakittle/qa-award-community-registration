// KBS-100: รางวัลผลิตภัณฑ์ (P, E) ต้องส่งผลิตภัณฑ์ 3 ชิ้นเพื่อประกอบการพิจารณา
// ผู้สมัครกดรับทราบก่อนส่งใบสมัคร และอีเมลยืนยันบอกชื่อผลิตภัณฑ์ จำนวน และที่อยู่จัดส่ง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const EMAIL = 'owner@example.com';
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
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
  for (const s of ['1.1a', '1.1b', '1.2a', '1.3a', '3.1a', '3.2a', '3.3a', '3.5a']) g.api('apiUpload', id, s, s + '.pdf', 'application/pdf', PDF);
  for (const p of ['ph-product', 'ph-sign', 'ph-wide']) g.api('apiUpload', id, p, p + '.jpg', 'image/jpeg', JPG); // ภาพประกอบ (KBS-104)
  return id;
}

test('รางวัลผลิตภัณฑ์ P และ E กำหนดส่งผลิตภัณฑ์ 3 ชิ้น · รางวัลสถานประกอบการไม่ต้องส่ง', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS;
  assert.equal(A.product.samples, 3);
  assert.equal(A.export.samples, 3);
  assert.equal(A.annual.samples, undefined);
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
  assert.ok(mail.body.includes(g.ctx.getSetting_('sampleShipTo', '')), 'มีที่อยู่จัดส่งจากแท็บตั้งค่า');
});

test('รางวัลสถานประกอบการไม่ต้องกดรับทราบ และอีเมลไม่พูดถึงการส่งผลิตภัณฑ์', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS.annual;
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], disqualify: [], missingRequiredFiles: [] };
  const probs = [...g.ctx.submitProblems_(A, { applicant: AP, consent: true, answers: {} }, sum)];
  assert.ok(!probs.some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)), probs.join(' | '));
  const P = g.ctx.QA_AWARDS.product;
  const pp = [...g.ctx.submitProblems_(P, { applicant: AP, consent: true, answers: {} }, sum)];
  assert.ok(pp.some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)), 'ประเภท P ต้องกดรับทราบ');
  g.mails.length = 0;
  g.ctx.notifySubmitted_({ id: 'QA70-A-0001', email: EMAIL, name: 'n', productName: 'x', fileCount: 1 }, A, { lo: 1, hi: 1 });
  assert.doesNotMatch(g.mails[0].body, /จำนวน 3 ชิ้น/);
});

test('หน้าตรวจทาน: ช่องรับทราบการส่งผลิตภัณฑ์อยู่ก่อนปุ่มส่ง และไม่ติ๊ก = ปุ่มส่งกดไม่ได้', () => {
  const form = read('src/js_form.html');
  assert.match(form, /id="sample-ack"/);
  assert.match(form, /AW\.samples && !A\.data\.sampleAck/, 'ปุ่มส่งปิดเมื่อยังไม่รับทราบ');
  assert.match(form, /t\.id === 'sample-ack'\) \{ A\.data\.sampleAck = t\.checked;/);
  assert.ok(form.indexOf('id="sample-ack"') < form.indexOf('id="submit"'), 'ช่องรับทราบอยู่ก่อนปุ่มส่ง');
});
