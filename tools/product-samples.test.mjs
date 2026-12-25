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

test('รางวัลผลิตภัณฑ์ P และ E กำหนดส่งผลิตภัณฑ์ 3 ชิ้น · รางวัลสถานประกอบการ A และ B อย่างละ 1 ชิ้น', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS;
  assert.equal(A.product.samples, 3);
  assert.equal(A.export.samples, 3);
  assert.equal(A.annual.samples, 1, 'A ส่งผลิตภัณฑ์อันดับ 1–3 อย่างละ 1 ชิ้น (KBS-144)');
  assert.equal(A.best.samples, 1, 'B เหมือน A (KBS-146)');
});

test('ที่อยู่จัดส่งอยู่ในแท็บตั้งค่า (setup เติมให้ Sheet เดิม) และหน้าเว็บได้รับค่านี้', () => {
  const g = fresh();
  const row = g.ctx.DEFAULT_SETTINGS.find((r) => r[0] === 'sampleShipTo');
  assert.ok(row, 'มีแถว sampleShipTo');
  assert.match(row[1], /กองส่งเสริมงานคุ้มครองผู้บริโภค/);
  assert.match(row[1], /88\/24 ถนนติวานนท์/);
  assert.match(row[1], /11000$/);
  // เบอร์ผู้ติดต่ออยู่ที่ Sheet (แถว sampleShipTo / sampleContact) ไม่อยู่ในโค้ด (KBS-177)
  for (const r of g.ctx.DEFAULT_SETTINGS) assert.doesNotMatch(String(r[1]), /0\d[\d -]{7,}\d/, r[0] + ' มีเบอร์โทรในค่าเริ่มต้น');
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
  assert.doesNotMatch(mail.body + mail.html, /โฟลเดอร์ไฟล์|drive\.google/, 'ไม่มีลิงก์ Google Drive (KBS-164)');
  assert.match(mail.body, /ส่งผลิตภัณฑ์ "น้ำยาล้างจานสมุนไพร" จำนวน 3 ชิ้น/);
  assert.match(mail.body, new RegExp('เขียนเลขคำขอ ' + id + ' '));
  assert.match(mail.body, /ส่งผลิตภัณฑ์เพื่อประกอบการพิจารณา ภายในวันที่ 12 กุมภาพันธ์ 2570/);
  assert.ok(mail.body.includes(g.ctx.getSetting_('sampleShipTo', '')), 'มีที่อยู่จัดส่งจากแท็บตั้งค่า');
});

for (const [k, code] of [['annual', 'A'], ['best', 'B']]) test('KBS-144, KBS-146 ' + code + ': กดรับทราบก่อนส่ง · ส่งผลิตภัณฑ์อันดับ 1–3 ที่กรอก อย่างละ 1 ชิ้น ทั้งในหน้าเว็บและอีเมล', () => {
  const g = fresh(), C = g.ctx, A = C.QA_AWARDS[k];
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], missingFields: [], disqualify: [], missingRequiredFiles: [] };
  assert.ok([...C.submitProblems_(A, { applicant: AP, consent: true, answers: {} }, sum)].some((p) => /รับทราบการส่งผลิตภัณฑ์/.test(p)));
  const ap = { productName: 'น้ำพริก', productName2: ' แกงไตปลา ', productName3: '' };
  assert.deepEqual([...C.qaSampleProducts(A, ap)], ['น้ำพริก', 'แกงไตปลา']);
  assert.equal(C.qaSampleNamesText([...C.qaSampleProducts(A, ap)]) + ' ' + C.qaSampleQty(A, 2), '"น้ำพริก" และ "แกงไตปลา" อย่างละ 1 ชิ้น');
  assert.equal(C.qaSampleNamesText(['ก', 'ข', 'ค']), '"ก", "ข" และ "ค"');
  assert.equal(C.qaSampleQty(C.QA_AWARDS.product, 1), 'จำนวน 3 ชิ้น', 'P เดิม');
  g.mails.length = 0;
  C.notifySubmitted_({ id: 'QA70-' + code + '-0001', email: EMAIL, name: 'n', productName: 'น้ำพริก / แกงไตปลา', fileCount: 1, json: JSON.stringify({ applicant: ap }) }, A, { lo: 1, hi: 1 });
  assert.deepEqual(g.mails.map((m) => m.to), [EMAIL]);
  const mail = g.mails[0];
  assert.match(mail.subject, /โปรดส่งผลิตภัณฑ์ อย่างละ 1 ชิ้น/);
  assert.match(mail.body, /โปรดส่งผลิตภัณฑ์ "น้ำพริก" และ "แกงไตปลา" อย่างละ 1 ชิ้น/);
});

test('KBS-140 วันสุดท้ายส่งตัวอย่างและผู้ติดต่อของผลิตภัณฑ์หมดอายุสั้นมาจากแท็บตั้งค่า', () => {
  const g = fresh(), C = g.ctx;
  const boot = () => { C.settingsCache_ = null; return C.publicSettings_(C.getSettings_()); };
  const mail = () => { C.settingsCache_ = null; return C.sampleMailLines_({ id: 'QA70-P-0001', productName: 'x' }, C.QA_AWARDS.product).join('\n'); };
  assert.equal(boot().sampleDueText, '12 กุมภาพันธ์ 2570');
  assert.equal(boot().docLastText, '19 กุมภาพันธ์ 2570');
  // KBS-166: วันปิดรับพิมพ์ได้หลายรูปแบบในแท็บตั้งค่า (ระบบจริงใช้ 12/02/2570) หน้าเว็บต้องได้ข้อความไทยที่แปลงแล้ว
  g.setSetting('closeDate', '');
  assert.equal(boot().closeText, '', 'ยังไม่ตั้งวันปิดรับ');
  for (const v of ['12/02/2570', '2027-02-12']) { g.setSetting('closeDate', v); assert.equal(boot().closeText, '12 กุมภาพันธ์ 2570', v); }
  g.setSetting('closeDate', '');
  // KBS-175: ลิงก์ระบบเจ้าหน้าที่ในเมนูด้านบน ส่งเฉพาะ https ที่พิมพ์ถูก
  assert.equal(boot().staffUrl, '', 'ยังไม่ตั้ง staffUrl = ไม่มีเมนู');
  g.setSetting('staffUrl', ' https://script.google.com/macros/s/abc/exec ');
  assert.equal(boot().staffUrl, 'https://script.google.com/macros/s/abc/exec');
  for (const bad of ['http://example.com/staff', 'javascript:alert(1)', 'https://example.com/a b', 'https://example.com/"><script>', 'ดูในอีเมล']) {
    g.setSetting('staffUrl', bad);
    assert.equal(boot().staffUrl, '', bad);
  }
  // ตัวตรวจเดียวกับลิงก์ในอีเมลถึงเจ้าหน้าที่ (KBS-177): ลิงก์ที่เมนูไม่แสดง อีเมลก็ไม่ใส่
  const openLine = () => { g.ctx.settingsCache_ = null; return g.ctx.staffOpenLine_('งานของฉัน'); };
  g.setSetting('staffUrl', 'https://example.com/a b');
  assert.equal(openLine(), 'เข้าระบบเจ้าหน้าที่ด้วยอีเมลนี้ แล้วเปิดเมนู "งานของฉัน"');
  g.setSetting('staffUrl', ' https://example.com/staff/exec ');
  assert.equal(openLine(), 'เข้าระบบเจ้าหน้าที่ด้วยอีเมลนี้ แล้วเปิดเมนู "งานของฉัน"\nhttps://example.com/staff/exec');
  g.setSetting('staffUrl', '');
  const core = read('src/js_core.html');
  assert.match(core, /\(st\.staffUrl \? '<button data-staff-site aria-label="ระบบเจ้าหน้าที่ \(เปิดในแท็บใหม่\)">ระบบเจ้าหน้าที่<\/button>' : ''\) \+ '<\/nav>'/);
  assert.match(core, /if \(t\.hasAttribute\('data-staff-site'\)\) \{ window\.open\(B\.settings\.staffUrl, '_blank', 'noopener'\); return; \}/);
  const pages = read('src/js_form.html') + read('src/js_portal.html');
  assert.doesNotMatch(pages, /App\.thDate\((close|B\.settings\.closeDate)\)/, 'ห้ามแปลง closeDate ด้วย thDate ซึ่งอ่านได้เฉพาะ ปปปป-ดด-วว');
  assert.equal(pages.split('B.settings.closeText').length, 3, 'แถบเปิดให้แก้ไขและหน้าใบสมัครของฉันใช้ closeText');
  // ยังไม่ใส่ชื่อผู้ติดต่อ = เบอร์กลาง · ไม่มีเบอร์กลาง = ทีมงาน
  g.setSetting('contactPhone', '');
  assert.equal(boot().sampleContact, 'ทีมงาน');
  g.setSetting('contactPhone', '0 0000 0000');
  assert.match(mail(), /^ผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อ โทร\. 0 0000 0000$/m);
  assert.doesNotMatch(mail(), /ยังไม่ต้องส่ง|นัดวันส่ง/, 'KBS-162 ตัดคำว่ายังไม่ต้องส่ง');
  g.setSetting('sampleContact', 'ผู้ประสานงานทดสอบ โทร. 000');
  assert.equal(boot().sampleContact, 'ผู้ประสานงานทดสอบ โทร. 000');
  assert.match(mail(), /^ผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อผู้ประสานงานทดสอบ โทร\. 000$/m);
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
