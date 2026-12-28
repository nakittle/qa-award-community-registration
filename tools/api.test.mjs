// ทดสอบโค้ดฝั่งเซิร์ฟเวอร์ (Api.gs, Store.gs, Settings.gs, Code.gs) บน Google Sheet/Drive จำลอง
// ไม่แตะข้อมูลจริง — รันด้วย npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachRequired, makeGas } from './gas-fake.mjs';

const EMAIL = 'Owner@Example.com';
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64');
const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]).toString('base64');
// ไฟล์ Office แบบใหม่ (.docx/.xlsx/.pptx) = ZIP ที่มีรายการ [Content_Types].xml · แบบเก่า (.doc/.xls/.ppt) = OLE
const OOXML = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]), Buffer.alloc(22), Buffer.from('[Content_Types].xml'), Buffer.from([0x50, 0x4b, 0x01, 0x02]), Buffer.from('[Content_Types].xml')]).toString('base64');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]), Buffer.alloc(22), Buffer.from('setup.exe')]).toString('base64');
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]).toString('base64');
const M = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint'
};
const AI = 'application/illustrator'; // .ai — ชนิดที่หน้าเว็บส่งตามนามสกุล (KBS-126)

const LIVE_URL = 'https://script.google.com/macros/s/LIVE/exec';
function fresh(opts) {
  const g = makeGas(opts);
  g.asOwner(() => g.ctx.setup());
  withSessions(g);
  return g;
}
/**
 * API ของผู้สมัครรับ token (KBS-32) — เทสต์เดิมส่งอีเมล จึงแปลงอีเมลเป็น token ของ session ที่ยืนยันแล้วให้อัตโนมัติ
 * (การขอรหัส/ยืนยันรหัสจริงทดสอบแยกในเทสต์ KBS-32) · g.tokenOf(email) = token ของอีเมลนั้น
 */
const AUTH_APIS = new Set(['apiLogin', 'apiCreateApp', 'apiGetApp', 'apiSaveApp', 'apiSubmit', 'apiUpload', 'apiDeleteFile']);
function withSessions(g) {
  const tokens = new Map();
  const call = g.call.bind(g);
  g.tokenOf = (email) => {
    const e = String(email).trim().toLowerCase();
    if (!tokens.has(e)) tokens.set(e, g.ctx.createSession_(e, true).token);
    return tokens.get(e);
  };
  g.call = (name, ...args) => {
    if (AUTH_APIS.has(name) && typeof args[0] === 'string' && args[0].includes('@')) args[0] = g.tokenOf(args[0]);
    // KBS-37: บันทึก/ส่งต้องส่งเวอร์ชันเสมอ — เทสต์เดิมที่ไม่ส่ง ใช้เวอร์ชันล่าสุด (เทสต์ KBS-37 ส่งเองตรง ๆ)
    if ((name === 'apiSaveApp' || name === 'apiSubmit') && args.length === 3) {
      const hit = g.ctx.findApp_(args[1]);
      args.push(hit ? hit.obj.updatedAt : '');
    }
    return call(name, ...args);
  };
  return g;
}
/** คำขอใหม่ที่บันทึกชื่อสถานประกอบการ + จังหวัดแล้ว (ต้องมีก่อนแนบไฟล์ได้ — KBS-31) */
const PLACE = { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' };
function placed(g, email, award, applicant = PLACE) {
  const { id } = g.call('apiCreateApp', email, award);
  g.call('apiSaveApp', email, id, { applicant, answers: {} });
  return { id };
}
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

/** แนบไฟล์ทุกช่องที่ต้องแนบของคำตอบชุดนี้ (KBS-139) ยกเว้น skip */
const attachAll = (g, email, id, award, data, skip) => attachRequired(g.ctx, award, data, (...f) => g.call('apiUpload', email, id, ...f), { files: g.call('apiGetApp', email, id).files, skip });
/** ใบสมัครประเภท annual ที่กรอกครบ พร้อมส่ง */
function fullAnnual(g, email = EMAIL) {
  const { id } = g.call('apiCreateApp', email, 'annual');
  const data = {
    applicant: {
      productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี',
      siteLicense: '12-1-1', establishedDate: '2010-01-01', productName: 'น้ำพริก', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111'
    },
    answers: { '1.1': { choice: 'community' }, '1.6': { choice: 'certify' }, '2.1': { pct: '96' }, '2.2': { pct: '96' }, '2.3': { pct: '96' }, '2.4': { pct: '96' }, '2.5': { pct: '96' }, // 2.1–2.5 ต้องตอบ (KBS-52)
       '3.2': { choice: 'ok' }, '4.2': { choice: 'y10' }, '4.6': { choice: 'balance' } },
    consent: true, sampleAck: true // A ส่งผลิตภัณฑ์อย่างละ 1 ชิ้น (KBS-144)
  };
  g.call('apiSaveApp', email, id, data); // หน้าเว็บบันทึกข้อมูลผู้สมัครก่อนแนบไฟล์
  attachAll(g, email, id, 'annual', data);
  return { id, data };
}

test('setup สร้างแท็บ หัวตาราง ค่าตั้งต้น และโฟลเดอร์ — รันซ้ำไม่ลบข้อมูล', () => {
  const g = fresh();
  for (const n of ['ใบสมัคร', 'ไฟล์แนบ', 'ตั้งค่า', 'เนื้อหาเว็บ']) assert.ok(g.sheets.get(n), n);
  assert.equal(g.sheets.get('ใบสมัคร').rows[0][0], 'เลขคำขอ');
  assert.ok(g.props.get('ROOT_FOLDER_ID'));
  g.call('apiCreateApp', EMAIL, 'annual');
  const folder = g.props.get('ROOT_FOLDER_ID');
  g.asOwner(() => g.ctx.setup());
  assert.equal(g.sheets.get('ใบสมัคร').getLastRow(), 2);
  assert.equal(g.props.get('ROOT_FOLDER_ID'), folder);
  assert.equal(g.sheets.get('ตั้งค่า').getLastRow(), g.ctx.DEFAULT_SETTINGS.length + 1);
});

test('อีเมล: ตรวจรูปแบบ และไม่สนตัวพิมพ์เล็ก/ใหญ่หรือช่องว่าง', () => {
  const g = fresh();
  for (const bad of ['', 'abc', 'a@b', 'a b@c.com', null]) {
    throws(() => g.call('apiRequestCode', bad), /รูปแบบอีเมล/);
    throws(() => g.call('apiVerifyCode', bad, '123456'), /รูปแบบอีเมล/);
  }
  assert.equal(g.call('apiRequestCode', '  OWNER@example.COM ').email, 'owner@example.com');
  assert.equal(g.mails.at(-1).to, 'owner@example.com');
  const r = g.call('apiLogin', '  OWNER@example.COM ');
  assert.equal(r.email, 'owner@example.com');
  assert.deepEqual(r.apps, []);
});

test('อีเมลเดียวยื่นได้หลายคำขอ เลขคำขอเรียงตามประเภท', () => {
  const g = fresh();
  assert.equal(g.call('apiCreateApp', EMAIL, 'annual').id, 'QA70-A-0001');
  assert.equal(g.call('apiCreateApp', EMAIL, 'annual').id, 'QA70-A-0002');
  assert.equal(g.call('apiCreateApp', 'other@x.com', 'best').id, 'QA70-B-0001');
  assert.equal(g.call('apiCreateApp', EMAIL, 'product').id, 'QA70-P-0001');
  assert.equal(g.call('apiCreateApp', 'other@x.com', 'export').id, 'QA70-E-0001');
  throws(() => g.call('apiCreateApp', EMAIL, 'nope'), /ไม่พบประเภทรางวัล/);
  const list = g.call('apiLogin', 'owner@example.com').apps.map((a) => a.id).sort();
  assert.deepEqual(list, ['QA70-A-0001', 'QA70-A-0002', 'QA70-P-0001']);
  assert.equal(g.call('apiLogin', 'other@x.com').apps.length, 2);
});

test('อีเมลอื่นเปิด/แก้/ส่ง/แนบ/ลบ คำขอที่ไม่ใช่ของตัวเองไม่ได้', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const up = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  const bad = 'intruder@x.com';
  throws(() => g.call('apiGetApp', bad, id), /ไม่พบใบสมัคร/);
  throws(() => g.call('apiSaveApp', bad, id, { applicant: { name: 'x' } }), /ไม่พบใบสมัคร/);
  throws(() => g.call('apiSubmit', bad, id, {}), /ไม่พบใบสมัคร/);
  throws(() => g.call('apiUpload', bad, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /ไม่พบใบสมัคร/);
  throws(() => g.call('apiDeleteFile', bad, id, up.file.id), /ไม่พบใบสมัคร/);
  throws(() => g.call('apiGetApp', EMAIL, 'QA70-A-9999'), /ไม่พบใบสมัคร/);
  // ลบไฟล์ของคำขออื่นผ่านคำขอตัวเองไม่ได้
  const mine = g.call('apiCreateApp', bad, 'annual').id;
  throws(() => g.call('apiDeleteFile', bad, mine, up.file.id), /ไม่พบไฟล์/);
  assert.equal(g.drive.files.get(up.file.id).trashed, false);
});

test('บันทึกร่าง: เก็บข้อมูล คำนวณคะแนน และกรองข้อมูลแปลกปลอม', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  g.call('apiSaveApp', EMAIL, id, {
    applicant: { productType: 'food', name: 'กลุ่ม A', email: 'hacker@x.com', status: 'ส่งแล้ว' },
    answers: {
      '2.1': { pct: '96' }, '3.2': { choice: 'ok' }, '3.4': { checks: ['std_th', 'std_th', 'bogus', 'award_intl'] },
      '9.9': { choice: 'x' }, '3.1': { choice: 'notAnOption', evil: '<script>' }
    }
  });
  const row = g.sheets.get('ใบสมัคร').objects()[0];
  assert.equal(row['อีเมล'], 'owner@example.com');
  assert.equal(row['สถานะ'], 'ร่าง');
  assert.equal(row['ชื่อสถานประกอบการ'], 'กลุ่ม A');
  assert.equal(row['ประเภทผลิตภัณฑ์'], 'อาหาร');
  assert.equal(row['คะแนนประเมินตนเอง (ต่ำสุด)'], 11 + 4 + 3);
  assert.equal(row['คะแนนประเมินตนเอง (สูงสุด)'], 12 + 4 + 3);
  const got = g.call('apiGetApp', EMAIL, id);
  assert.equal(got.data.applicant.email, undefined);
  assert.deepEqual(got.data.answers['3.4'].checks, ['std_th', 'award_intl']);
  assert.equal(got.data.answers['9.9'], undefined);
  assert.deepEqual(got.data.answers['3.1'], {});
});

test('กันสูตรใน Sheet (formula injection)', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: '=IMPORTXML("http://evil","//a")', province: 'นนทบุรี', chairman: '+1', phone: '-02', address: '@x' }, answers: {} });
  g.call('apiUpload', EMAIL, id, '1.1a', '=HYPERLINK("x").pdf', 'application/pdf', PDF);
  assert.equal(g.sheets.get('ใบสมัคร').formulas || 0, 0);
  assert.equal(g.sheets.get('ไฟล์แนบ').formulas || 0, 0);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['ชื่อสถานประกอบการ'], '=IMPORTXML("http://evil","//a")');
});

test('ข้อความยาวถูกตัด และข้อมูลใหญ่เกินเซลล์ถูกปฏิเสธ', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'best');
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'ก'.repeat(2000) }, answers: { '12': { countries: 'x'.repeat(5000) } } });
  const got = g.call('apiGetApp', EMAIL, id);
  assert.equal(got.data.applicant.name.length, 500);
  assert.equal(got.data.answers['12'].countries.length, 300);
  // ข้อมูลทั้งหมดยังต้องไม่เกินขีดจำกัดเซลล์
  assert.ok(g.sheets.get('ใบสมัคร').objects()[0]['ข้อมูลทั้งหมด (JSON)'].length < 45000);
  // คีย์ที่ไม่ใช่ของข้อนั้นถูกทิ้ง
  g.call('apiSaveApp', EMAIL, id, { applicant: {}, answers: { '12': { countries: 'TH', price: 'x'.repeat(300), pct: '1' } } });
  assert.deepEqual(g.call('apiGetApp', EMAIL, id).data.answers['12'], { countries: 'TH' });
  // ถ้าเกินขีดจำกัด ต้องปฏิเสธ ไม่เขียนข้อมูลที่ถูกตัดลงเซลล์
  g.ctx.MAX_JSON_CHARS = 100;
  throws(() => g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'ก'.repeat(200) }, answers: {} }), /ยาวเกินกำหนด/);
  assert.equal(g.call('apiGetApp', EMAIL, id).data.answers['12'].countries, 'TH');
});

test('ข้อมูลสูงสุดที่ฟอร์มกรอกได้ ยังไม่เกินขีดจำกัดเซลล์', () => {
  for (const award of ['annual', 'best', 'product']) {
    const g = fresh();
    const { id } = placed(g, EMAIL, award);
    const aw = g.ctx.QA_AWARDS[award];
    const answers = {};
    const long = 'ข'.repeat(300);
    for (const sec of aw.sections) for (const it of sec.items) {
      const a = { choice: (it.options || it.levels || [{ id: '' }])[0].id, checks: (it.options || []).map((o) => o.id), pct: long };
      for (const f of (it.fields || []).concat((it.calc && it.calc.inputs) || [])) a[f.key] = long;
      answers[it.id] = a;
    }
    const applicant = Object.fromEntries(['name', 'nameEn', 'chairman', 'address', 'province', 'siteLicense', 'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'].map((k) => [k, 'ค'.repeat(500)]));
    g.call('apiSaveApp', EMAIL, id, { applicant, answers });
    assert.ok(g.sheets.get('ใบสมัคร').objects()[0]['ข้อมูลทั้งหมด (JSON)'].length < 45000, award);
  }
});

test('อัปโหลดไฟล์: ตรวจชนิด ขนาด ช่อง และเก็บในโฟลเดอร์ของคำขอ', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'a.exe', 'application/x-msdownload', PDF), /รับเฉพาะไฟล์ PDF, JPG, PNG หรือ AI/);
  throws(() => g.call('apiUpload', EMAIL, id, 'zz', 'a.pdf', 'application/pdf', PDF), /ไม่พบช่อง/);
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', ''), /ว่างเปล่า/);
  const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64');
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'big.pdf', 'application/pdf', big), /10 MB/);
  const r1 = g.call('apiUpload', EMAIL, id, '1.1a', 'หนังสือ/รับรอง.pdf', 'application/pdf', PDF);
  const r2 = g.call('apiUpload', EMAIL, id, '1.1a', 'b.jpg', 'image/jpeg', JPG);
  assert.equal(r1.file.name, 'หนังสือ_รับรอง.pdf');
  const app = g.call('apiGetApp', EMAIL, id);
  assert.equal(app.files['1.1a'].length, 2);
  const row = g.sheets.get('ใบสมัคร').objects()[0];
  assert.equal(row['จำนวนไฟล์'], 2);
  assert.match(row['โฟลเดอร์ไฟล์'], /folders\//);
  // ไฟล์ทั้งสองอยู่ในโฟลเดอร์หมวดเดียวกัน: เขต → จังหวัด → สถานประกอบการ → คำขอ → หมวด (KBS-31)
  const folders = [...g.drive.folders.values()].filter((f) => f.files.length);
  assert.equal(folders.length, 1);
  assert.deepEqual(g.drive.path(folders[0]).slice(1),
    ['เขตสุขภาพที่ 04', 'นนทบุรี', 'วิสาหกิจชุมชนทดสอบ', 'QA70-A-0001 สถานประกอบการดีเด่น (ประจำปี)', '01 คุณสมบัติเบื้องต้น']);
  assert.equal(row['โฟลเดอร์ไฟล์'], 'https://drive.google.com/drive/folders/' + folders[0].parent);
  g.call('apiDeleteFile', EMAIL, id, r2.file.id);
  assert.equal(g.drive.files.get(r2.file.id).trashed, true);
  assert.equal(g.call('apiGetApp', EMAIL, id).files['1.1a'].length, 1);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['จำนวนไฟล์'], 1);
  assert.equal(g.sheets.get('ไฟล์แนบ').objects().find((f) => f.fileId === r2.file.id)['สถานะ'], 'ลบแล้ว');
});

test('บันทึกร่างหลังอัปโหลด ไม่ทำให้ข้อมูลไฟล์/โฟลเดอร์หาย', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'X' }, answers: {} });
  const row = g.sheets.get('ใบสมัคร').objects()[0];
  assert.equal(row['จำนวนไฟล์'], 1);
  assert.match(row['โฟลเดอร์ไฟล์'], /folders\//);
  g.call('apiUpload', EMAIL, id, '1.1a', 'b.pdf', 'application/pdf', PDF);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['ชื่อสถานประกอบการ'], 'X');
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['โฟลเดอร์ไฟล์'], row['โฟลเดอร์ไฟล์'], 'โฟลเดอร์คำขอเดิม ไม่สร้างใหม่');
  assert.equal([...g.drive.folders.values()].filter((f) => f.files.length).length, 1);
});

test('ส่งใบสมัคร: ตรวจความครบถ้วนทุกขั้นก่อนรับ', () => {
  const g = fresh();
  const { id, data } = fullAnnual(g);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, applicant: { ...data.applicant, phone: '' } }), /ข้อมูลผู้สมัครยังไม่ครบ/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, applicant: { ...data.applicant, productType: 'herb' } }), /ข้อมูลผู้สมัครยังไม่ครบ/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, consent: false }), /รับรองข้อมูล/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, answers: {} }), /คุณสมบัติเบื้องต้นยังไม่ครบ: ข้อ 1.1/);
  // ยังเป็นร่างหลังส่งไม่ผ่าน
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['สถานะ'], 'ร่าง');
  assert.equal(g.mails.length, 0);
});

test('ส่งใบสมัครสำเร็จ: ล็อกคำขอ ส่งอีเมลยืนยันถึงผู้สมัครและสำเนาถึงผู้ดูแล · ลิงก์โฟลเดอร์ไฟล์อยู่ในฉบับผู้ดูแลเท่านั้น (KBS-164)', () => {
  const g = fresh();
  g.setSetting('adminEmails', 'admin1@x.com, admin2@x.com');
  const { id, data } = fullAnnual(g);
  const r = g.call('apiSubmit', EMAIL, id, data);
  assert.equal(r.scoreLo, 11 * 5 + 4 + 3 + 2); // 2.1–2.5 ร้อยละ 96 = ดีมาก (11) ทุกหมวด
  const row = g.sheets.get('ใบสมัคร').objects()[0];
  assert.equal(row['สถานะ'], 'ส่งแล้ว');
  assert.ok(row['ส่งเมื่อ']);
  assert.equal(row['คุณสมบัติ (ผ่าน/ทั้งหมด)'], '6/6');
  assert.equal(g.mails.length, 2);
  const [mine, admin] = g.mails, folder = g.ctx.findApp_(id).obj.folder;
  assert.equal(mine.to, 'owner@example.com');
  assert.match(mine.subject, /ยื่นใบสมัครเรียบร้อย QA70-A-0001/);
  assert.match(mine.body, /วิสาหกิจชุมชนทดสอบ/);
  // ผู้สมัครต้องไม่ได้ลิงก์ Google Drive ของโฟลเดอร์ไฟล์แนบ ทั้งฉบับข้อความล้วนและฉบับ HTML
  assert.match(folder, /^https:\/\/drive\.google\.com\//);
  assert.ok(!mine.body.includes(folder) && !mine.html.includes(folder), 'ไม่มีลิงก์โฟลเดอร์ในอีเมลถึงผู้สมัคร');
  assert.doesNotMatch(mine.body + mine.html, /โฟลเดอร์ไฟล์|อีเมลผู้สมัคร|drive\.google|folders\//);
  assert.equal(admin.to, 'admin1@x.com,admin2@x.com');
  assert.match(admin.subject, /ใบสมัครใหม่ QA70-A-0001/);
  assert.equal(admin.body, mine.body + '\n\nอีเมลผู้สมัคร: owner@example.com\nโฟลเดอร์ไฟล์: ' + folder);
  // ไม่ได้ตั้ง adminEmails = ผู้สมัครยังได้อีเมลยืนยันฉบับเดียว
  const g2 = fresh();
  const second = fullAnnual(g2);
  g2.mails.length = 0;
  g2.call('apiSubmit', EMAIL, second.id, second.data);
  assert.deepEqual(g2.mails.map((m) => m.to), ['owner@example.com']);
  // หลังส่งแก้ไขอะไรไม่ได้
  throws(() => g.call('apiSaveApp', EMAIL, id, data), /ส่งแล้ว/);
  throws(() => g.call('apiSubmit', EMAIL, id, data), /ส่งแล้ว/);
  throws(() => g.call('apiUpload', EMAIL, id, '3.1a', 'a.pdf', 'application/pdf', PDF), /ส่งแล้ว/);
  const fid = g.call('apiGetApp', EMAIL, id).files['1.1a'][0].id;
  throws(() => g.call('apiDeleteFile', EMAIL, id, fid), /ส่งแล้ว/);
  assert.equal(g.call('apiLogin', EMAIL).apps[0].status, 'ส่งแล้ว');
});

test('ส่งอีเมลไม่สำเร็จ (โควตาหมด) ใบสมัครยังถูกรับ', () => {
  const g = fresh({ mailFails: true });
  const { id, data } = fullAnnual(g);
  g.call('apiSubmit', EMAIL, id, data);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['สถานะ'], 'ส่งแล้ว');
});

test('ข้อที่ตัดสิทธิ์ และข้อที่ได้คะแนนต้องแนบไฟล์ก่อนส่ง (Best of the best)', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'best');
  const ap = { productType: 'cosmetic', name: 'n', chairman: 'c', address: 'a', province: 'นนทบุรี', siteLicense: 's', establishedDate: '2000-01-01', productName: 'x', productRegNo: 'r', coordinator: 'c', phone: '1' };
  const base = { applicant: ap, consent: true, sampleAck: true };
  const req = { '1': { choice: 'sme' }, '4': { choice: 'good' }, '5': { choice: 'gt3' }, '6': { choice: 'clean' }, '7': { choice: 'y3' } };
  // ข้อคุณสมบัติ (3) และข้อที่ได้คะแนน (5) ต้องแนบ (KBS-139)
  attachAll(g, EMAIL, id, 'best', { ...base, answers: req }, ['3a', '5a']);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: req }), /คุณสมบัติเบื้องต้นยังไม่ครบ: ข้อ 3$/);
  g.call('apiUpload', EMAIL, id, '3a', '3a.pdf', 'application/pdf', PDF);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: req }), /ยังไม่ได้แนบไฟล์ที่จำเป็น: 5 [^,]+$/);
  assert.deepEqual(attachAll(g, EMAIL, id, 'best', { ...base, answers: req }), ['5a']);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: { '1': { choice: 'sme' } } }), /ยังไม่ได้ตอบข้อที่จำเป็น: ข้อ 4, 5, 6, 7/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: { ...req, '6': { choice: 'case' } } }), /ตัดสิทธิ์: ข้อ 6/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: { ...req, '5': { choice: 'lt2' } } }), /ตัดสิทธิ์: ข้อ 5/);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...base, answers: { ...req, '7': { choice: 'lt3' } } }), /ตัดสิทธิ์: ข้อ 7/); // เกณฑ์ 22.12.69 (KBS-125)
  const ok = g.call('apiSubmit', EMAIL, id, { ...base, answers: req });
  assert.deepEqual([ok.scoreLo, ok.scoreHi], [6 + 10 + 10 + 15, 10 + 10 + 10 + 15]);
});

test('ผลิตภัณฑ์ดีเด่น: ฉลากไม่ถูกต้อง (3.2) ถูกตัดสิทธิ์', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'product');
  const ap = { productType: 'hazard', name: 'n', chairman: 'c', address: 'a', province: 'นนทบุรี', siteLicense: 's', establishedDate: '2000-01-01', productName: 'x', productRegNo: 'r', coordinator: 'c', phone: '1' };
  const data = { applicant: ap, consent: true, sampleAck: true, answers: { '1.4': { choice: 'certify' }, '3.1': { choice: 'community' }, '3.2': { choice: 'ok' }, '3.14': { price: 100, qty: 5000 } } };
  attachAll(g, EMAIL, id, 'product', data);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, answers: { ...data.answers, '3.2': { choice: 'bad' } } }), /ข้อ 3.2/);
  const r = g.call('apiSubmit', EMAIL, id, data);
  assert.equal(r.scoreLo, 3);
});

test('ปิดรับสมัคร / หมดเขต: สร้างและส่งไม่ได้ แต่ยังดูคำขอเดิมได้', () => {
  const g = fresh();
  const { id, data } = fullAnnual(g);
  g.setSetting('isOpen', 'FALSE');
  throws(() => g.call('apiCreateApp', EMAIL, 'annual'), /ปิดรับสมัคร/);
  throws(() => g.call('apiSubmit', EMAIL, id, data), /ปิดรับสมัคร/);
  assert.equal(g.call('apiLogin', EMAIL).window.open, false);
  assert.equal(g.call('apiGetApp', EMAIL, id).id, id);
  g.setSetting('isOpen', 'TRUE');
  g.setSetting('closeDate', '2000-01-01');
  throws(() => g.call('apiSubmit', EMAIL, id, data), /หมดเขต/);
  // วันปิดรับคือวันนี้ (เวลากรุงเทพ — เดิมใช้วันที่ตามเวลาเครื่อง ล้มช่วงที่ UTC ยังเป็นเมื่อวาน) ยังส่งได้ถึง 23:59
  const [ty, tm, td] = g.ctx.Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd').split('-');
  g.setSetting('closeDate', `${td}/${tm}/${Number(ty) + 543}`);
  assert.equal(g.call('apiLogin', EMAIL).window.open, true);
  g.setSetting('closeDate', '2999-12-31');
  assert.equal(g.call('apiSubmit', EMAIL, id, data).scoreLo > 0, true);
});

test('KBS-35 อ่านค่าตั้งค่าไม่ได้ → ปิดรับไว้ก่อน (ไม่ถือว่าเปิด) · ค่าแสดงผลยังใช้ค่าเริ่มต้น', () => {
  const blocked = (g, id, data, re) => {
    throws(() => g.call('apiCreateApp', EMAIL, 'annual'), re);
    throws(() => g.call('apiSubmit', EMAIL, id, data), re);
    const w = g.call('apiLogin', EMAIL).window;
    assert.equal(w.open, false);
    assert.match(w.reason, re);
    const boot = g.ctx.bootData_('home');
    assert.equal(boot.window.open, false);
    assert.equal(boot.settings.siteTitle, 'อย. ควอลิตี้ อวอร์ด 2570', 'ค่าแสดงผลใช้ค่าเริ่มต้นได้');
    g.ctx.settingsCache_ = null;
    assert.ok(g.ctx.selfTest_().some((l) => l.startsWith('✗ ค่าตั้งค่า') && re.test(l)), 'เมนูทดสอบระบบแจ้งปัญหา');
  };
  // 1) แท็บ "ตั้งค่า" ถูกลบหรือเปลี่ยนชื่อ
  let g = fresh();
  let { id, data } = fullAnnual(g);
  g.sheets.delete('ตั้งค่า');
  blocked(g, id, data, /ระบบขัดข้องชั่วคราว/);
  // 2) Sheet อ่านไม่ได้ชั่วคราว (Google โยน error)
  g = fresh();
  ({ id, data } = fullAnnual(g));
  g.sheets.get('ตั้งค่า').getRange = () => { throw new Error('Service Spreadsheets timed out'); };
  blocked(g, id, data, /ระบบขัดข้องชั่วคราว/);
  // 3) แถว isOpen ถูกลบ แต่แถวอื่นยังอยู่
  g = fresh();
  ({ id, data } = fullAnnual(g));
  const st = g.sheets.get('ตั้งค่า');
  st.rows = st.rows.filter((r) => r[0] !== 'isOpen');
  blocked(g, id, data, /ตั้งค่าระบบไม่ครบ/);
  // ใส่แถว isOpen กลับ → เปิดรับตามปกติ
  g.setSetting('isOpen', 'TRUE');
  assert.equal(g.call('apiLogin', EMAIL).window.open, true);
  assert.ok(g.call('apiSubmit', EMAIL, id, data).scoreLo > 0);
});

test('วันเปิดรับสมัครใช้เป็นวันอ้างอิงนับปีของข้อที่คำนวณจากวันที่', () => {
  const g = fresh();
  // ตอนนี้ไม่มีข้อใดคำนวณจากวันที่ (B 5 และ E 3.18 เลือกเอง — KBS-146) จึงเปลี่ยน B 5 ในเทสต์ให้คำนวณ
  const b5 = g.ctx.QA_AWARDS.best.sections.flatMap((s) => s.items).find((it) => it.id === '5');
  b5.type = 'calc';
  b5.calc = { kind: 'years', inputs: [{ key: 'date', label: 'วันที่', type: 'date' }], rules: [{ op: '>', value: 3, choice: 'gt3' }, { op: '>=', value: 2, choice: 'y2to3' }, { op: '>=', value: 0, choice: 'lt2' }] };
  g.setSetting('openDate', '2027-01-01');
  const { id } = placed(g, EMAIL, 'best');
  const score = (date) => {
    g.call('apiSaveApp', EMAIL, id, { applicant: PLACE, answers: { '5': { date } } });
    return g.sheets.get('ใบสมัคร').objects()[0]['คะแนนประเมินตนเอง (ต่ำสุด)'];
  };
  assert.equal(score('2025-01-01'), 5, 'ครบ 2 ปีพอดี');
  assert.equal(score('2025-01-02'), 0, 'ขาด 1 วัน');
});

test('ระบบกำลังล็อก: ตอบข้อความให้ลองใหม่ ไม่เขียนทับข้อมูล', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  g.lockState.busy = true;
  throws(() => g.ctx.apiSaveApp(g.tokenOf(EMAIL), id, { applicant: { name: 'X' } }), /ลองใหม่/);
  g.lockState.busy = false;
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['ชื่อสถานประกอบการ'], PLACE.name);
});

test('หน้าเว็บ: boot data ปลอดภัยต่อการฝังใน <script> และใช้ค่าจาก Sheet', () => {
  const g = fresh();
  g.setSetting('heroTitle', '</script><script>alert(1)</script>');
  g.ctx.settingsCache_ = null;
  const json = g.ctx.safeJson_(g.ctx.bootData_('apply'));
  assert.ok(!json.includes('</script>'));
  const boot = JSON.parse(json);
  assert.equal(boot.page, 'apply');
  assert.equal(boot.settings.heroTitle, '</script><script>alert(1)</script>');
  assert.equal(boot.awards.length, 4);
  assert.deepEqual(boot.awards.map((a) => a.code), ['A', 'B', 'P', 'E']);
  assert.equal(boot.settings.adminEmails, undefined, 'ห้ามส่งอีเมลผู้ดูแลไปหน้าเว็บ');
  assert.ok(boot.content.faq.length > 0);
  // ข้อความในแท็บเนื้อหาเว็บที่ตั้ง แสดง = FALSE ต้องถูกซ่อน
  const ct = g.sheets.get('เนื้อหาเว็บ');
  ct.set(2, 6, 'FALSE');
  g.ctx.settingsCache_ = null;
  g.cache.delete('boot:v1'); // หน้าแรกจำไว้ 1 นาที (KBS-94)
  assert.equal(g.ctx.bootData_('home').content.news.length, 0);
});

test('include() ประกอบหน้าเว็บได้ครบทุกไฟล์', () => {
  const g = fresh();
  for (const n of ['css', 'js_core', 'js_landing', 'js_portal', 'js_form']) assert.ok(g.ctx.include(n).length > 100, n);
});

test('เมนูทดสอบระบบ: ผ่านทุกข้อ และลบข้อมูลทดสอบทิ้งหมด โดยไม่ยุ่งกับข้อมูลผู้สมัครจริง', () => {
  const g = fresh();
  g.setSetting('adminEmails', 'admin@x.com');
  g.setSetting('applicantUrl', LIVE_URL);
  const real = fullAnnual(g, 'real@applicant.com');
  const before = JSON.stringify(g.sheets.get('ใบสมัคร').objects());
  const filesBefore = g.sheets.get('ไฟล์แนบ').getLastRow();
  g.ctx.settingsCache_ = null;
  const lines = g.ctx.selfTest_();
  assert.ok(lines.every((l) => !l.startsWith('✗')), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('ลบ ' + g.ctx.QA_AWARD_ORDER.length + ' คำขอ')), lines.join('\n'));
  assert.equal(JSON.stringify(g.sheets.get('ใบสมัคร').objects()), before);
  assert.equal(g.sheets.get('ไฟล์แนบ').getLastRow(), filesBefore);
  assert.equal(g.mails.length, 0, 'ห้ามส่งอีเมลระหว่างทดสอบ');
  // เลขคำขอถัดไปยังต่อจากของจริง
  assert.equal(g.call('apiCreateApp', 'real@applicant.com', 'annual').id, 'QA70-A-0002');
  assert.equal(g.call('apiCreateApp', 'real@applicant.com', 'best').id, 'QA70-B-0001');
  assert.equal(real.id, 'QA70-A-0001');
  // โฟลเดอร์สถานประกอบการทดสอบ "=ทดสอบระบบ" ถูกทิ้ง ส่วนโฟลเดอร์ของผู้สมัครจริงยังอยู่
  const live = [...g.drive.folders.values()].filter((f) => !f.trashed).map((f) => f.name);
  assert.ok(!live.includes('=ทดสอบระบบ'), live.join(', '));
  assert.ok(live.includes('วิสาหกิจชุมชนทดสอบ'));
});

test('KBS-33 ฟังก์ชันสาธารณะ (เรียกผ่าน google.script.run ได้) — ฟังก์ชันเมนูปฏิเสธผู้ใช้เว็บแอป โดยไม่เขียนข้อมูล', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../src/', import.meta.url);
  const src = readdirSync(dir).filter((n) => n.endsWith('.gs')).map((n) => readFileSync(new URL(n, dir), 'utf8')).join('\n');
  const pub = [...src.matchAll(/^function ([A-Za-z]\w*)\s*\(/gm)].map((m) => m[1]).filter((n) => !n.endsWith('_') && !/^qa[A-Z]/.test(n)).sort();
  // ฟังก์ชันใหม่ที่ไม่ลงท้าย _ ต้องตรวจสิทธิ์เอง แล้วเพิ่มชื่อในรายการนี้
  assert.deepEqual(pub, ['apiCreateApp', 'apiDeleteApp', 'apiDeleteFile', 'apiDocReturn', 'apiGetApp', 'apiGetFile', 'apiLogin', 'apiLogout', 'apiLogoutAll', 'apiPdfLib', 'apiRequestCode', 'apiSaveApp', 'apiSubmit', 'apiUpload', 'apiVerifyCode',
    'cleanTestData', 'doGet', 'include', 'onOpen', 'runSelfTest', 'setup', 'showWebAppUrl']);

  const g = fresh();
  g.setSetting('applicantUrl', LIVE_URL);
  fullAnnual(g, 'real@applicant.com');
  const snap = () => JSON.stringify({
    sheets: [...g.sheets.entries()].map(([n, s]) => [n, s.rows]),
    props: [...g.props.entries()],
    drive: [...g.drive.folders.values(), ...g.drive.files.values()].map((x) => [x.name, x.parent, !!x.trashed])
  });
  const before = snap();
  // ผู้ใช้เว็บแอป: activeUser ว่าง (บัญชีนอกองค์กร) เป็นอีเมลคนอื่น (บัญชีในองค์กรเดียวกัน) หรือเจ้าของเปิดเว็บแอปเอง — ไม่ใช่เมนูทั้งหมด
  for (const who of ['', 'someone@thailandfda.com', 'owner@example.com']) {
    const h = makeGas({ activeUser: who });
    h.importState(g.exportState());
    const b2 = JSON.stringify(h.exportState());
    for (const fn of ['runSelfTest', 'setup', 'showWebAppUrl', 'cleanTestData']) throws(() => h.call(fn), /เมนู QA Award ใน Google Sheet เท่านั้น/);
    assert.equal(JSON.stringify(h.exportState()), b2, 'ห้ามเขียนข้อมูลก่อนตรวจสิทธิ์ (' + (who || 'นิรนาม') + ')');
  }
  for (const fn of ['runSelfTest', 'setup', 'showWebAppUrl']) throws(() => g.call(fn), /เท่านั้น/);
  assert.equal(snap(), before);
  // เจ้าของเปิดจากเมนูใน Sheet: ใช้ได้เหมือนเดิม
  const lines = g.asOwner(() => g.call('runSelfTest'));
  assert.ok(lines.every((l) => !l.startsWith('✗')), lines.join('\n'));
  g.asOwner(() => g.call('showWebAppUrl'));
  assert.ok(g.alerts.at(-1).includes(LIVE_URL), g.alerts.at(-1));
});

test('KBS-77 ลิงก์เว็บแอปในเมนูและตัวทดสอบระบบ = applicantUrl ในแท็บตั้งค่า · ไม่มีหรือเปิดไม่ได้ → บอกวิธีแก้ ไม่แสดงลิงก์อื่น', () => {
  const g = fresh();
  const setupDone = g.alerts.at(-1);
  const menu = () => { g.asOwner(() => g.call('showWebAppUrl')); return g.alerts.at(-1); };
  const line = () => { g.ctx.settingsCache_ = null; return g.ctx.selfTest_().find((l) => l.includes('ลิงก์เว็บแอป')); };

  g.setSetting('applicantUrl', LIVE_URL);
  assert.equal(menu(), 'ลิงก์สำหรับผู้สมัคร:\n' + LIVE_URL);
  assert.equal(line(), '✓ ลิงก์เว็บแอป — ' + LIVE_URL);

  for (const bad of ['', 'script.google.com/macros/s/LIVE/exec', LIVE_URL.replace('/exec', '/dev')]) {
    g.setSetting('applicantUrl', bad);
    for (const text of [menu(), line()]) {
      assert.match(text, /applicantUrl ในแท็บ "ตั้งค่า"/, bad || '(ว่าง)');
      assert.match(text, /\/exec จาก Deploy > Manage deployments/, bad || '(ว่าง)');
      assert.doesNotMatch(text, /macros\/s\//, 'ห้ามแสดงลิงก์ที่ผู้สมัครเปิดไม่ได้');
    }
    assert.ok(line().startsWith('✗'));
  }
  assert.match(setupDone, /applicantUrl/, 'ตั้งค่าระบบครั้งแรกเสร็จแล้วบอกให้ใส่ลิงก์');
});

test('KBS-106 กดเมนูตั้งค่าระบบซ้ำบนระบบที่ใช้งานแล้ว → ไม่บอกให้ New deployment (จะได้ลิงก์ใหม่) · บอกแถวที่เพิ่มและลิงก์เดิม', () => {
  const g = fresh();
  const setup = () => { g.asOwner(() => g.call('setup')); return g.alerts.at(-1); };
  // ยังไม่มีลิงก์ = ติดตั้งครั้งแรก → คงขั้นตอนเดิม
  assert.match(setup(), /New deployment[\s\S]*applicantUrl/);

  g.setSetting('applicantUrl', LIVE_URL);
  const st = g.sheets.get('ตั้งค่า');
  st.rows.splice(st.rows.findIndex((r) => r[0] === 'sampleShipTo'), 1); // ระบบที่ติดตั้งก่อน KBS-100
  const msg = setup();
  assert.match(msg, /ตั้งค่าเรียบร้อย/);
  assert.doesNotMatch(msg, /New deployment/);
  assert.match(msg, /เพิ่มแถวในแท็บ "ตั้งค่า": sampleShipTo/);
  assert.match(msg, /ไม่ต้อง deploy ใหม่/);
  assert.ok(msg.includes(LIVE_URL), msg);
  assert.equal(st.rows.filter((r) => r[0] === 'sampleShipTo').length, 1);

  const again = setup();
  assert.doesNotMatch(again, /New deployment|เพิ่มแถว/);
  assert.match(again, /ไม่มีแถวตั้งค่าใหม่/);
  // ลิงก์ที่ผู้สมัครเปิดไม่ได้ (/dev) ยังถือว่าไม่มีลิงก์ → บอกขั้นตอนเดิม
  g.setSetting('applicantUrl', LIVE_URL.replace('/exec', '/dev'));
  g.ctx.settingsCache_ = null;
  assert.match(setup(), /New deployment/);
});

test('วันที่ในตั้งค่า: รับทั้ง ค.ศ. และ พ.ศ. ค่าผิดรูปแบบให้ปิดรับไว้ก่อน', () => {
  const g = fresh();
  const p = (v) => { const d = g.ctx.parseSettingDate_(v); return d ? g.ctx.Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd').split('-').map(Number) : d; };
  assert.deepEqual(p('2027-03-31'), [2027, 3, 31]);
  assert.deepEqual(p('31/03/2570'), [2027, 3, 31]);
  assert.deepEqual(p('31/3/2027'), [2027, 3, 31]);
  assert.equal(p(''), undefined);
  assert.equal(p('31/02/2570'), null);
  assert.equal(p('มีนาคม'), null);
  g.setSetting('closeDate', '01/01/2543');
  throws(() => g.call('apiCreateApp', EMAIL, 'annual'), /หมดเขต/);
  g.setSetting('closeDate', '31 มี.ค. 70');
  throws(() => g.call('apiCreateApp', EMAIL, 'annual'), /วันปิดรับสมัครไม่ถูกต้อง/);
});

test('เมนูทดสอบระบบ: แจ้งปัญหาเมื่อตั้งค่าวันที่ผิดรูปแบบ', () => {
  const g = fresh();
  g.setSetting('closeDate', '31 ธ.ค. 69');
  g.ctx.settingsCache_ = null;
  const lines = g.ctx.selfTest_();
  assert.ok(lines.some((l) => l.startsWith('✗ ค่าตั้งค่า')), lines.join('\n'));
});

test('ค่าที่ Sheets ชอบแปลงเอง ต้องเก็บเป็นข้อความตามที่กรอก และส่งกลับหน้าเว็บได้', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const ap = { phone: '0812345678', siteLicense: '10-1-12345', establishedDate: '2010-05-01', productRegNo: '1/2563', name: 'TRUE', chairman: '00123' };
  g.call('apiSaveApp', EMAIL, id, { applicant: ap, answers: {} });
  const row = g.sheets.get('ใบสมัคร').objects()[0];
  assert.equal(row['โทรศัพท์'], '0812345678');
  assert.equal(row['วันที่จัดตั้ง'], '2010-05-01');
  assert.equal(row['เลขสารบบ/เลขอนุญาต'], '1/2563');
  assert.equal(row['ชื่อสถานประกอบการ'], 'TRUE');
  assert.equal(row['ประธาน/ผู้รับอนุญาต'], '00123');
  assert.equal(typeof row['สร้างเมื่อ'], 'string');
  // ผู้ดูแลพิมพ์วันที่ลงเซลล์เอง (กลายเป็น Date) ก็ยังส่งกลับหน้าเว็บได้
  g.sheets.get('ใบสมัคร').set(2, 6, '2027-01-05 10:00');
  assert.equal(g.call('apiLogin', EMAIL).apps[0].updatedAt, '2027-01-05T10:00:00');
  // ผู้ดูแลปลดล็อกโดยพิมพ์ "ร่าง" ลงเซลล์สถานะ
  g.sheets.get('ใบสมัคร').set(2, 3, 'ร่าง');
  assert.equal(g.call('apiGetApp', EMAIL, id).status, 'ร่าง');
});

test('ร้อยละต่ำกว่าเกณฑ์: อาหารถูกตัดสิทธิ์ทุกหมวด, สมุนไพรเฉพาะคะแนนรวม (Best ข้อ 4), ค่าเกิน 100 ไม่นับ', () => {
  const g = fresh();
  const A = g.ctx.QA_AWARDS, P = g.ctx.QA_LEVEL_PCT;
  const site = A.annual.sections[1].items[0], best4 = A.best.sections[1].items[0];
  const r = (it, pt, pct) => g.ctx.qaItemResult(it, { pct }, { productType: pt, applicant: {} }, P);
  assert.equal(r(site, 'food', '79.99').disqualify, true);
  assert.equal(r(site, 'food', '80').disqualify, false);
  assert.equal(r(site, 'herb', '59').disqualify, false);
  assert.equal(r(site, 'herb', '59').lo, 0);
  assert.equal(r(best4, 'herb', '59').disqualify, true);
  assert.equal(r(best4, 'food', '79').disqualify, true);
  assert.equal(r(site, 'food', '950').answered, false);
  assert.equal(r(site, 'food', '950').invalid, true);
  assert.equal(r(site, 'food', '-5').answered, false);
  assert.equal(r(site, 'food', '95.5').lo, 11);
});

test('KBS-34 เรียก API ตรง: ประเภทผลิตภัณฑ์แปลกบันทึกเป็นค่าว่าง · ตัวเลขผิด (150 / -5 / abc / 1e999) ส่งไม่ได้', () => {
  const g = fresh();
  const { id, data } = fullAnnual(g);
  const save = (ap) => { g.call('apiSaveApp', EMAIL, id, { ...data, applicant: { ...data.applicant, ...ap } }); return g.call('apiGetApp', EMAIL, id).data.applicant; };
  assert.equal(save({ productType: 'drug' }).productType, '');
  assert.equal(save({ productType: '__proto__' }).productType, '');
  assert.deepEqual([save({ productType: 'herb', herbForm: 'xyz' }).productType, save({ productType: 'herb', herbForm: 'xyz' }).herbForm], ['herb', '']);
  assert.equal(save({ productType: 'herb', herbForm: 'internal' }).herbForm, 'internal');
  // ประเภทแปลกส่งไม่ได้ (ถือว่ายังไม่ได้กรอก) — เดิมข้ามเกณฑ์ร้อยละและข้อตัดสิทธิ์อาหารได้
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, applicant: { ...data.applicant, productType: 'drug' } }), /ข้อมูลผู้สมัครยังไม่ครบ/);
  for (const pct of ['150', '-5', 'abc', '1e999']) {
    throws(() => g.call('apiSubmit', EMAIL, id, { ...data, answers: { ...data.answers, '2.1': { pct } } }), /ตัวเลขไม่ถูกต้อง.*ข้อ 2\.1/);
  }
  // ข้อคำนวณ (3.3 อัตราส่วน): ช่องตัวเลขกรอกผิด
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, answers: { ...data.answers, '3.3': { total: '4', passed: '-1' } } }), /ตัวเลขไม่ถูกต้อง.*ข้อ 3\.3/);
  const sum = g.ctx.qaSummary(g.ctx.QA_AWARDS.annual, { applicant: data.applicant, answers: { '2.1': { pct: '100.5' }, '2.2': { pct: '100' }, '3.3': { total: 'x' } } }, Date.now(), g.ctx.QA_LEVEL_PCT);
  assert.deepEqual([...sum.invalidAnswers], ['2.1', '3.3']);
  // ค่าถูกต้องส่งได้ตามปกติ
  assert.equal(g.call('apiSubmit', EMAIL, id, { ...data, answers: { ...data.answers, '2.1': { pct: '100' } } }).scoreLo > 0, true);
});

test('ฟังก์ชันคำนวณที่ส่งไปหน้าเว็บ (sharedJs_) ใช้งานได้ครบโดยไม่ต้องพึ่งไฟล์อื่น', async () => {
  const vm = await import('node:vm');
  const g = fresh();
  const C = g.ctx;
  const page = vm.createContext({});
  vm.runInContext(C.sharedJs_(), page);
  for (const id of C.QA_AWARD_ORDER) {
    const aw = C.QA_AWARDS[id];
    const answers = {};
    aw.sections.forEach((s) => s.items.forEach((it) => { answers[it.id] = { pct: '-1', choice: 'x', checks: ['x'], total: 'x', passed: '1', price: '-1', qty: '1', value: '1e999', date: '2020-01-01' }; }));
    for (const productType of ['food', 'herb', 'cosmetic', '']) {
      const d = { applicant: { productType, establishedDate: '2010-01-01' }, answers, files: {} };
      assert.equal(JSON.stringify(page.qaSummary(aw, d, Date.now(), C.QA_LEVEL_PCT)), JSON.stringify(C.qaSummary(aw, d, Date.now(), C.QA_LEVEL_PCT)), id + ' ' + productType);
    }
  }
});

test('ปี พ.ศ. ในช่องวันที่ และตัวเลขที่มีจุลภาค คำนวณได้ถูกต้อง', () => {
  const g = fresh();
  const REF = new Date(2027, 0, 15).getTime();
  assert.equal(Math.floor(g.ctx.qaYearsBetween('2560-01-15', REF)), 10);
  const p314 = g.ctx.QA_AWARDS.product.sections[2].items.find((i) => i.id === '3.14');
  assert.equal(g.ctx.qaCalcValue(p314, { price: '1,200', qty: '300' }, REF).choice, 'mid', '360,000 พอดี = 2 คะแนน');
  assert.equal(g.ctx.qaCalcValue(p314, { price: '1,200', qty: '301' }, REF).choice, 'high');
  assert.equal(g.ctx.qaCalcValue(p314, { price: '0', qty: '100' }, REF).choice, 'low', 'ยอดขาย 0 ยังได้ 1 คะแนน');
  const { id } = placed(g, EMAIL, 'product');
  g.call('apiSaveApp', EMAIL, id, { applicant: {}, answers: { '3.14': { price: '1,200', qty: '3 000' } } });
  assert.deepEqual(g.call('apiGetApp', EMAIL, id).data.answers['3.14'], { price: '1200', qty: '3000' });
});

test('สองหน้าจอแก้พร้อมกัน: หน้าจอที่ข้อมูลเก่ากว่าถูกปฏิเสธ ไม่เขียนทับ', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const v0 = g.call('apiGetApp', EMAIL, id).updatedAt;
  const v1 = g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'จากมือถือ' } }, v0).updatedAt;
  throws(() => g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'จากคอม' } }, v0), /หน้าจออื่น/);
  assert.equal(g.call('apiGetApp', EMAIL, id).data.applicant.name, 'จากมือถือ');
  // KBS-37: แนบ/ลบไฟล์ไม่เปลี่ยนเวอร์ชันของฟอร์ม และไม่ส่งเวอร์ชันกลับ — หน้าจอเดิมบันทึกต่อด้วยเวอร์ชันเดิมได้
  const up = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  assert.equal(up.updatedAt, undefined);
  const v2 = g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'ต่อ' } }, v1).updatedAt;
  const del = g.call('apiDeleteFile', EMAIL, id, up.file.id);
  assert.equal(del.updatedAt, undefined);
  g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'ต่อ2' } }, v2);
  throws(() => g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, name: 'x' } }, v1), /หน้าจออื่น/);
  assert.equal(up.file.url, undefined, 'ไม่ส่งลิงก์ Drive ไปหน้าเว็บ');
});

test('จำกัดคำขอต่ออีเมล', () => {
  const g = fresh();
  for (let i = 0; i < 30; i++) g.call('apiCreateApp', EMAIL, 'product');
  throws(() => g.call('apiCreateApp', EMAIL, 'annual'), /ครบ 30/);
  g.call('apiCreateApp', 'someone@else.com', 'annual');
});

test('ผู้ดูแลตั้งคอลัมน์เป็นข้อความธรรมดา: ยังค้นหา/บันทึกได้ และ \' ไม่สะสม', () => {
  const g = fresh();
  const sh = g.sheets.get('ใบสมัคร');
  sh.getRange('A:F').setNumberFormat('@');
  const { id } = placed(g, EMAIL, 'annual');
  assert.equal(sh.rows[1][0], "'" + id, 'Sheets เก็บ \' จริงในคอลัมน์ข้อความ');
  for (let i = 0; i < 3; i++) g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'X' } });
  assert.equal(sh.rows[1][0], "'" + id, '\' ต้องไม่สะสม');
  assert.equal(g.call('apiLogin', EMAIL).apps[0].id, id);
  assert.equal(g.call('apiGetApp', EMAIL, id).id, id);
});

test('ผู้ดูแลเรียงแถวระหว่างการบันทึก: ไม่เขียนทับคำขอของคนอื่น', () => {
  const g = fresh();
  const a = g.call('apiCreateApp', 'a@x.com', 'annual').id;
  const b = g.call('apiCreateApp', 'b@x.com', 'annual').id;
  const hit = g.ctx.findApp_(a);
  const sh = g.sheets.get('ใบสมัคร');
  [sh.rows[1], sh.rows[2]] = [sh.rows[2], sh.rows[1]]; // ผู้ดูแลเรียงแถว
  hit.obj.name = 'ของ A';
  g.ctx.writeApp_(hit.row, hit.obj);
  const rows = sh.objects();
  assert.equal(rows.find((r) => r['เลขคำขอ'] === b)['อีเมล'], 'b@x.com');
  assert.equal(rows.find((r) => r['เลขคำขอ'] === a)['ชื่อสถานประกอบการ'], 'ของ A');
});

test('ส่งอีเมลหลังปลดล็อก (ไม่ถือล็อกระหว่างส่งอีเมล)', () => {
  const g = fresh();
  g.setSetting('adminEmails', 'admin@x.com');
  const { id, data } = fullAnnual(g);
  g.call('apiSubmit', EMAIL, id, data);
  assert.equal(g.mails.length, 2);
  assert.ok(g.mails.every((m) => m.lockHeld === false));
});

test('อัปโหลดไฟล์: ตรวจเนื้อไฟล์จริง ไม่เชื่อแค่นามสกุล', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  // .docx ที่เปลี่ยนชื่อเป็น .pdf → ปฏิเสธ ไม่สร้างไฟล์ใน Drive
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'แบบฟอร์ม.pdf', 'application/pdf', DOCX), /ไม่ใช่ไฟล์ PDF จริง/);
  assert.equal(g.drive.files.size, 0);
  // ภาพ PNG ที่ตั้งชื่อเป็น .jpg → รับ และเก็บเป็นชนิดจริง (image/png)
  const r = g.call('apiUpload', EMAIL, id, '1.1a', 'รูป.jpg', 'image/jpeg', PNG);
  assert.equal(g.drive.files.get(r.file.id).blob.mime, 'image/png');
  // PDF ที่มีข้อมูลนำหน้าก่อน %PDF (มาตรฐานยอมให้อยู่ใน 1024 ไบต์แรก) → รับ
  const lead = Buffer.concat([Buffer.alloc(16, 0x20), Buffer.from('%PDF-1.7 x')]).toString('base64');
  g.call('apiUpload', EMAIL, id, '1.1a', 'scan.pdf', 'application/pdf', lead);
  g.call('apiUpload', EMAIL, id, '1.1a', 'photo.jpeg', 'image/jpeg', JPG);
  assert.equal(g.call('apiGetApp', EMAIL, id).files['1.1a'].length, 3);
});

test('อัปโหลดไฟล์: จำกัด 100 ไฟล์ต่อคำขอ (กัน Drive เต็ม) ลบแล้วแนบใหม่ได้', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  let last;
  for (let i = 0; i < 100; i++) last = g.call('apiUpload', EMAIL, id, '1.1a', 'f' + i + '.pdf', 'application/pdf', PDF);
  const before = g.drive.files.size;
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'over.pdf', 'application/pdf', PDF), /ครบ 100 ไฟล์/);
  assert.equal(g.drive.files.size, before, 'ไฟล์ที่ 101 ต้องไม่ถูกสร้างใน Drive');
  g.call('apiDeleteFile', EMAIL, id, last.file.id);
  g.call('apiUpload', EMAIL, id, '1.1a', 'again.pdf', 'application/pdf', PDF);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['จำนวนไฟล์'], 100);
  // คำขออื่นไม่โดนนับรวม
  const other = placed(g, EMAIL, 'best');
  g.call('apiUpload', EMAIL, other.id, g.ctx.QA_AWARDS.best.sections.flatMap((x) => x.items).flatMap((it) => it.files || [])[0].key, 'x.pdf', 'application/pdf', PDF);
});

test('แนบได้เฉพาะ JPG PNG AI และ PDF ทุกข้อทุกรางวัล · Word เฉพาะช่องแบบฟอร์มประวัติ (KBS-126)', () => {
  const g = fresh();
  const no = [['xlsx', OOXML], ['pptx', OOXML], ['xls', OLE], ['ppt', OLE]];
  for (const award of g.ctx.QA_AWARD_ORDER) {
    const A = g.ctx.QA_AWARDS[award], { id } = placed(g, EMAIL, award);
    const up = (slot, ext, mime, body) => g.call('apiUpload', EMAIL, id, slot, 'ไฟล์.' + ext, mime, body);
    const slots = [...A.sections.flatMap((x) => x.items).flatMap((it) => it.files || []), ...(A.photos || [])];
    assert.equal(slots.filter((f) => f.template).length, 1, award + ': ช่องแบบฟอร์มประวัติมีช่องเดียว');
    for (const f of slots) {
      const at = award + ' ' + f.key;
      for (const [ext, body] of no) throws(() => up(f.key, ext, M[ext], body), f.image ? /รับเฉพาะ/ : /รับเฉพาะไฟล์ PDF, JPG, PNG.*AI.*บันทึกเป็น PDF/);
      if (f.template) {
        for (const [ext, body] of [['docx', OOXML], ['doc', OLE]]) assert.equal(g.drive.files.get(up(f.key, ext, M[ext], body).file.id).blob.mime, M[ext], at);
      } else for (const [ext, body] of [['docx', OOXML], ['doc', OLE]]) throws(() => up(f.key, ext, M[ext], body), f.ai ? /รับเฉพาะไฟล์ JPG, PNG หรือ AI/ : f.image ? /รับเฉพาะรูปภาพ/ : /แบบฟอร์มประวัติความเป็นมา/);
      up(f.key, 'jpg', 'image/jpeg', JPG); up(f.key, 'png', 'image/png', PNG);
      if (f.image) throws(() => up(f.key, 'pdf', 'application/pdf', PDF), f.ai ? /รับเฉพาะไฟล์ JPG, PNG หรือ AI/ : /รับเฉพาะรูปภาพ JPG หรือ PNG/);
      else up(f.key, 'pdf', 'application/pdf', PDF);
      if (f.image && !f.ai) throws(() => up(f.key, 'ai', AI, PDF), /รับเฉพาะรูปภาพ JPG หรือ PNG/); // ภาพประกอบต้องขึ้นสไลด์เป็นภาพ
      else { // โลโก้รับ AI ได้ (KBS-200)
        const r = up(f.key, 'ai', AI, PDF).file;
        assert.deepEqual([r.name, g.drive.files.get(r.id).blob.mime], ['ไฟล์.ai', AI], at);
      }
      const got = g.call('apiGetApp', EMAIL, id).files[f.key];
      assert.equal(got.length, f.ai ? 3 : f.image ? 2 : f.template ? 6 : 4, at);
      for (const x of got) g.call('apiDeleteFile', EMAIL, id, x.id); // ใบสมัครหนึ่งแนบได้ไม่เกิน 100 ไฟล์
    }
  }
});

test('อัปโหลดไฟล์: ตรวจเนื้อไฟล์ AI และ Word ด้วย (KBS-126)', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const up = (slot, name, mime, body) => g.call('apiUpload', EMAIL, id, slot, name, mime, body);
  // .ai รุ่นเก่าหรือบันทึกแบบไม่ฝัง PDF ขึ้นต้นด้วย %!PS-Adobe
  up('1.5a', 'ฉลาก.ai', AI, Buffer.from('%!PS-Adobe-3.0 \n%%Creator: Adobe Illustrator').toString('base64'));
  const before = g.drive.files.size;
  throws(() => up('1.5a', 'ฉลาก.ai', AI, OOXML), /ไม่ใช่ไฟล์ AI จริง/);
  throws(() => up('1.5a', 'ฉลาก.ai', AI, Buffer.from('MZ %!PS-Adobe-3.0').toString('base64')), /ไม่ใช่ไฟล์ AI จริง/);
  throws(() => up('1.5a', 'ฉลาก.pdf', 'application/pdf', Buffer.from('%!PS-Adobe-3.0').toString('base64')), /ไม่ใช่ไฟล์ PDF จริง/);
  // ZIP ทั่วไปหรือ PDF ที่เปลี่ยนชื่อเป็น .docx → ปฏิเสธ
  throws(() => up('4.1a', 'x.docx', M.docx, ZIP), /ไม่ใช่ไฟล์ Word จริง/);
  throws(() => up('4.1a', 'x.docx', M.docx, PDF), /ไม่ใช่ไฟล์ Word จริง/);
  throws(() => up('4.1a', 'x.doc', M.doc, OOXML), /ไม่ใช่ไฟล์ Word จริง/);
  // ไฟล์ที่มีมาโคร (.docm) ไม่รับ
  throws(() => up('4.1a', 'x.docm', 'application/vnd.ms-word.document.macroEnabled.12', OOXML), /รับเฉพาะไฟล์/);
  assert.equal(g.drive.files.size, before, 'ไฟล์ที่ถูกปฏิเสธต้องไม่ลง Drive');
});

/* ---------------- KBS-31 โฟลเดอร์ตามเขตสุขภาพ → จังหวัด → สถานประกอบการ → คำขอ → หมวด ---------------- */

const liveFolders = (g) => [...g.drive.folders.values()].filter((f) => !f.trashed);
const fileIn = (g, fileId) => g.drive.path(fileId).slice(1);

test('KBS-31 แนบไฟล์ไม่ได้จนกว่าจะบันทึกชื่อสถานประกอบการ + จังหวัดในรายการ', () => {
  const g = fresh();
  const { id } = g.call('apiCreateApp', EMAIL, 'annual');
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /ขั้นที่ 1/);
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'กลุ่ม ก' }, answers: {} });
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /ขั้นที่ 1/);
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'กลุ่ม ก', province: 'เมืองสมมุติ' }, answers: {} });
  throws(() => g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF), /ขั้นที่ 1/);
  assert.equal(g.drive.files.size, 0);
  assert.equal(liveFolders(g).length, 1, 'มีแค่โฟลเดอร์ราก — ยังไม่สร้างอะไรเพิ่ม');
  // พิมพ์ "จ." นำหน้า ระบบเก็บเป็นชื่อจังหวัดในรายการ
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: '  กลุ่ม   ก ', province: 'จ. เชียงใหม่' }, answers: {} });
  assert.equal(g.call('apiGetApp', EMAIL, id).data.applicant.province, 'เชียงใหม่');
  const up = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  assert.deepEqual(fileIn(g, up.file.id), ['เขตสุขภาพที่ 01', 'เชียงใหม่', 'กลุ่ม ก', 'QA70-A-0001 สถานประกอบการดีเด่น (ประจำปี)', '01 คุณสมบัติเบื้องต้น', '1.1a_a.pdf']);
});

test('KBS-31 กรุงเทพฯ อยู่เขต 13 · ไฟล์แยกตามหมวด · ไฟล์ประวัติ/ภาพถ่ายอยู่ 00 ข้อมูลสถานประกอบการ', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual', { name: 'กลุ่ม กทม', province: 'กทม.' });
  const gate = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  const site = g.call('apiUpload', EMAIL, id, '2.1a', 'b.jpg', 'image/jpeg', JPG);
  const hist = g.call('apiUpload', EMAIL, id, '4.1a', 'ประวัติ.pdf', 'application/pdf', PDF);
  const appDir = ['เขตสุขภาพที่ 13 กรุงเทพมหานคร', 'กรุงเทพมหานคร', 'กลุ่ม กทม', 'QA70-A-0001 สถานประกอบการดีเด่น (ประจำปี)'];
  assert.deepEqual(fileIn(g, gate.file.id), [...appDir, '01 คุณสมบัติเบื้องต้น', '1.1a_a.pdf']);
  assert.deepEqual(fileIn(g, site.file.id), [...appDir, '02 ด้านสถานที่ผลิต', '2.1a_b.jpg']);
  assert.deepEqual(fileIn(g, hist.file.id), [...appDir.slice(0, 3), '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)', 'QA70-A-0001_4.1a_ประวัติ.pdf']);
  // แนบซ้ำหมวดเดิม ไม่สร้างโฟลเดอร์ใหม่
  const n = liveFolders(g).length;
  g.call('apiUpload', EMAIL, id, '1.2a', 'c.pdf', 'application/pdf', PDF);
  assert.equal(liveFolders(g).length, n);
});

test('KBS-31 คำขอหลายประเภทของสถานประกอบการเดียวกัน (คนละอีเมลก็ได้) อยู่โฟลเดอร์เดียวกัน', () => {
  const g = fresh();
  const a = placed(g, EMAIL, 'annual').id;
  const p = placed(g, 'other@x.com', 'product').id;
  const fa = g.call('apiUpload', EMAIL, a, '4.1c', 'ภาพ.jpg', 'image/jpeg', JPG);
  const fp = g.call('apiUpload', 'other@x.com', p, '3.5b', 'ภาพ.jpg', 'image/jpeg', JPG);
  const g1 = g.call('apiUpload', 'other@x.com', p, '1.1a', 'x.pdf', 'application/pdf', PDF);
  assert.deepEqual(fileIn(g, fa.file.id).slice(0, 4), fileIn(g, fp.file.id).slice(0, 4));
  assert.equal(fileIn(g, fp.file.id)[4], 'QA70-P-0001_3.5b_ภาพ.jpg');
  assert.equal(fileIn(g, g1.file.id)[3], 'QA70-P-0001 ผลิตภัณฑ์ดีเด่น (เศรษฐกิจฐานราก)');
  assert.equal(liveFolders(g).filter((f) => f.name === 'วิสาหกิจชุมชนทดสอบ').length, 1);
  assert.equal(liveFolders(g).filter((f) => f.name.startsWith('เขตสุขภาพที่')).length, 1);
});

test('KBS-31 แก้ชื่อ/จังหวัดก่อนส่ง: ย้ายโฟลเดอร์คำขอและไฟล์ประวัติตามไป ทิ้งโฟลเดอร์เดิมที่ว่าง', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const other = placed(g, 'other@x.com', 'product').id; // สถานประกอบการเดิมยังมีคำขออื่นอยู่
  const f1 = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  const h1 = g.call('apiUpload', EMAIL, id, '4.1d', 'โรงงาน.jpg', 'image/jpeg', JPG);
  const h2 = g.call('apiUpload', 'other@x.com', other, '3.5c', 'โรงงาน.jpg', 'image/jpeg', JPG);
  const url = g.sheets.get('ใบสมัคร').objects()[0]['โฟลเดอร์ไฟล์'];
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'ชื่อใหม่', province: 'สงขลา' }, answers: {} });
  assert.deepEqual(fileIn(g, f1.file.id).slice(0, 4), ['เขตสุขภาพที่ 12', 'สงขลา', 'ชื่อใหม่', 'QA70-A-0001 สถานประกอบการดีเด่น (ประจำปี)']);
  assert.deepEqual(fileIn(g, h1.file.id), ['เขตสุขภาพที่ 12', 'สงขลา', 'ชื่อใหม่', '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)', 'QA70-A-0001_4.1d_โรงงาน.jpg']);
  // ไฟล์ของคำขออื่นอยู่ที่เดิม และโฟลเดอร์สถานประกอบการเดิมไม่ถูกทิ้ง
  assert.deepEqual(fileIn(g, h2.file.id).slice(0, 3), ['เขตสุขภาพที่ 04', 'นนทบุรี', 'วิสาหกิจชุมชนทดสอบ']);
  assert.equal(g.sheets.get('ใบสมัคร').objects()[0]['โฟลเดอร์ไฟล์'], url, 'ย้ายโฟลเดอร์เดิม ลิงก์ไม่เปลี่ยน');
  // คำขออื่นย้ายตามไปด้วย → โฟลเดอร์เดิมว่าง ถูกทิ้ง
  g.call('apiSaveApp', 'other@x.com', other, { applicant: { name: 'ชื่อใหม่', province: 'สงขลา' }, answers: {} });
  assert.ok(!liveFolders(g).some((f) => f.name === 'วิสาหกิจชุมชนทดสอบ'));
  assert.equal(liveFolders(g).filter((f) => f.name === '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)').length, 1);
  // บันทึกโดยไม่เปลี่ยนชื่อ/จังหวัด ไม่แตะ Drive
  const seq = g.drive.seq;
  g.call('apiSaveApp', EMAIL, id, { applicant: { name: 'ชื่อใหม่', province: 'สงขลา', chairman: 'ก' }, answers: {} });
  assert.equal(g.drive.seq, seq);
});

test('KBS-31 ย้ายหลังบันทึกไม่สำเร็จ: การบันทึกยังผ่าน และแนบไฟล์ครั้งถัดไปย้ายให้เอง', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  const real = g.ctx.relocateAppFolder_;
  g.ctx.relocateAppFolder_ = () => { throw new Error('Drive ล่ม'); };
  g.call('apiSaveApp', EMAIL, id, { applicant: { ...PLACE, province: 'ภูเก็ต' }, answers: {} });
  g.ctx.relocateAppFolder_ = real;
  assert.equal(g.call('apiGetApp', EMAIL, id).data.applicant.province, 'ภูเก็ต');
  const up = g.call('apiUpload', EMAIL, id, '1.1a', 'b.pdf', 'application/pdf', PDF);
  assert.deepEqual(fileIn(g, up.file.id).slice(0, 2), ['เขตสุขภาพที่ 11', 'ภูเก็ต']);
});

test('KBS-31 โฟลเดอร์คำขอแบบเดิม (ใต้รากโดยตรง) ถูกย้ายเข้าโครงใหม่ตอนแนบไฟล์ครั้งถัดไป', () => {
  const g = fresh();
  const { id } = placed(g, EMAIL, 'annual');
  const legacy = g.drive.folders.get(g.props.get('ROOT_FOLDER_ID')).createFolder(id);
  const row = g.sheets.get('ใบสมัคร');
  row.set(2, g.ctx.colIndex_(g.ctx.APP_COLS, 'folder') + 1, legacy.getUrl());
  const up = g.call('apiUpload', EMAIL, id, '1.1a', 'a.pdf', 'application/pdf', PDF);
  assert.deepEqual(fileIn(g, up.file.id).slice(0, 4), ['เขตสุขภาพที่ 04', 'นนทบุรี', 'วิสาหกิจชุมชนทดสอบ', id]);
});

test('KBS-31 ส่งใบสมัครที่จังหวัดไม่อยู่ในรายการไม่ได้', () => {
  const g = fresh();
  const { id, data } = fullAnnual(g);
  throws(() => g.call('apiSubmit', EMAIL, id, { ...data, applicant: { ...data.applicant, province: 'เมืองสมมุติ' } }), /จังหวัดไม่อยู่ในรายการ/);
  g.call('apiSubmit', EMAIL, id, { ...data, applicant: { ...data.applicant, province: 'จังหวัดนนทบุรี' } });
});

test('KBS-31 ข้อมูลอ้างอิง: 77 จังหวัดใน 13 เขตตรงกับฟอร์ม และช่องประวัติ/ภาพถ่ายมีอยู่จริงในเกณฑ์', async () => {
  const { readFileSync } = await import('node:fs');
  const g = fresh();
  const all = Object.values(g.ctx.QA_REGIONS).flat();
  assert.equal(all.length, 77);
  assert.equal(new Set(all).size, 77);
  const form = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  const list = JSON.parse('[' + /var PROVINCES = \[([^\]]+)\]/.exec(form)[1].replace(/'/g, '"') + ']');
  assert.deepEqual([...list].sort(), [...all].sort());
  for (const [code, slots] of Object.entries(g.ctx.PROFILE_SLOTS)) {
    const award = Object.values(g.ctx.QA_AWARDS).find((a) => a.code === code);
    for (const k of slots) {
      const info = g.ctx.slotInfo_(award, k);
      assert.ok(info, code + ' ' + k);
      assert.match(info.label, /ประวัติ|โลโก้|ภาพ/, code + ' ' + k);
    }
  }
});

/* ---------------- KBS-32 เข้าระบบด้วยรหัสทางอีเมล + จำเครื่อง 30 วัน ---------------- */

const DAY = 24 * 3600 * 1000;
function codeFrom(g, email) {
  const m = g.mails.filter((x) => x.to === email.trim().toLowerCase()).at(-1);
  return m && /\b(\d{6})\b/.exec(m.body)[1];
}
/** ขอรหัส → อ่านรหัสจากอีเมล → ยืนยัน → token */
function signIn(g, email, remember = true) {
  g.call('apiRequestCode', email);
  return g.call('apiVerifyCode', email, codeFrom(g, email), remember).token;
}

test('สคริปต์ในหน้าเว็บ (js_*.html) ไม่มี syntax error', () => {
  const g = fresh();
  for (const n of ['js_core', 'js_landing', 'js_portal', 'js_form']) {
    const html = g.ctx.include(n);
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]), n);
  }
});

test('KBS-32 ยังไม่ยืนยันอีเมล: ดูรายการ/อ่าน/แก้/ส่ง/แนบ/ลบไฟล์ไม่ได้ (รู้แค่อีเมลไม่พอ)', () => {
  const g = fresh();
  const { id, data } = fullAnnual(g);
  const fileId = g.call('apiGetApp', EMAIL, id).files['1.1a'][0].id;
  const before = JSON.stringify(g.exportState());
  for (const t of [EMAIL, 'owner@example.com', '', null, 'x'.repeat(64), '0'.repeat(64), g.tokenOf(EMAIL).toUpperCase()]) {
    for (const [fn, args] of [['apiLogin', []], ['apiCreateApp', ['annual']], ['apiGetApp', [id]], ['apiSaveApp', [id, data]],
      ['apiSubmit', [id, data]], ['apiUpload', [id, '1.1a', 'a.pdf', 'application/pdf', PDF]], ['apiDeleteFile', [id, fileId]], ['apiGetFile', [id, fileId]], ['apiLogoutAll', []]]) {
      throws(() => g.ctx[fn](t, ...args), /หมดเวลาเข้าระบบ/);
    }
  }
  assert.equal(JSON.stringify(g.exportState()), before);
});

test('KBS-32 ขอรหัส → ยืนยัน → token ใช้ได้ · รหัสใช้ครั้งเดียว · ผิดครบ 5 ครั้งต้องขอใหม่ (และยังติดระยะรอ 1 นาที)', () => {
  const g = fresh({ fakeClock: true });
  const e = 'new@applicant.com';
  const r = g.call('apiRequestCode', 'New@Applicant.com ');
  assert.equal(r.sent, true);
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].subject, /รหัสเข้าสู่ระบบ \d{6}/);
  const code = codeFrom(g, e);
  throws(() => g.call('apiVerifyCode', e, code === '000000' ? '111111' : '000000'), /ไม่ถูกต้อง \(ใส่ได้อีก 4 ครั้ง\)/);
  const v = g.call('apiVerifyCode', e, ' ' + code.slice(0, 3) + ' ' + code.slice(3), true);
  assert.equal(v.email, e);
  assert.match(v.token, /^[0-9a-f]{64}$/);
  assert.ok(v.expiresAt - Date.now() - g.clock.offset > 29 * DAY);
  assert.equal(g.call('apiLogin', v.token).email, e);
  throws(() => g.call('apiVerifyCode', e, code), /หมดอายุหรือยังไม่ได้ขอรหัส/, 'รหัสใช้ได้ครั้งเดียว');
  // ขอซ้ำภายใน 1 นาที: ไม่ส่งอีเมลใหม่
  g.clock.advance(61 * 1000);
  g.call('apiRequestCode', e);
  for (let i = 0; i < 4; i++) throws(() => g.call('apiVerifyCode', e, 'abc'), /ไม่ถูกต้อง/);
  throws(() => g.call('apiVerifyCode', e, 'abc'), /ผิดครบ 5 ครั้ง/);
  throws(() => g.call('apiVerifyCode', e, codeFrom(g, e)), /หมดอายุหรือยังไม่ได้ขอรหัส/);
  const n = g.mails.length;
  assert.equal(g.call('apiRequestCode', e).sent, false, 'ผิดครบแล้วยังต้องรอ 1 นาที (KBS-41)');
  assert.equal(g.mails.length, n);
  g.clock.advance(61 * 1000);
  assert.equal(g.call('apiRequestCode', e).sent, true);
  // รหัสหมดอายุ 10 นาที
  g.clock.advance(11 * 60 * 1000);
  throws(() => g.call('apiVerifyCode', e, codeFrom(g, e)), /หมดอายุ/);
});

test('KBS-32 เพดานส่งรหัส: 5 ฉบับ/ชม. ต่ออีเมล · 30 ฉบับ/นาที ทั้งระบบ · โควตาอีเมลใกล้หมด', () => {
  let g = fresh({ fakeClock: true });
  for (let i = 0; i < 5; i++) { assert.equal(g.call('apiRequestCode', EMAIL).sent, true); g.clock.advance(61 * 1000); }
  throws(() => g.call('apiRequestCode', EMAIL), /ครบ 5 ครั้งใน 1 ชั่วโมง/);
  g.clock.advance(3600 * 1000);
  assert.equal(g.call('apiRequestCode', EMAIL).sent, true);

  g = fresh({ fakeClock: true });
  g.clock.offset = Math.ceil(Date.now() / 60000) * 60000 - Date.now() + 1000; // เริ่มต้นนาที
  for (let i = 0; i < 30; i++) g.call('apiRequestCode', `flood${i}@x.com`);
  throws(() => g.call('apiRequestCode', 'real@applicant.com'), /จำนวนมากในขณะนี้/);
  assert.equal(g.mails.length, 30);
  g.clock.advance(60 * 1000);
  assert.equal(g.call('apiRequestCode', 'real@applicant.com').sent, true);

  g = fresh({ mailQuota: 49 });
  throws(() => g.call('apiRequestCode', EMAIL), /ครบตามโควตา/);
  assert.equal(g.mails.length, 0);
});

test('KBS-32 จำเครื่อง 30 วัน / ไม่จำ 12 ชั่วโมง · แคชหายยังใช้ได้ (อ่านจากแท็บ) · แท็บเก็บแค่ hash', () => {
  const g = fresh({ fakeClock: true });
  const long = signIn(g, EMAIL, true);
  g.clock.advance(61 * 1000);
  const short = signIn(g, EMAIL, false);
  g.cache.clear(); // CacheService ถูกล้าง/ไล่ออก
  assert.equal(g.call('apiLogin', long).email, 'owner@example.com');
  g.clock.advance(13 * 3600 * 1000);
  throws(() => g.call('apiLogin', short), /หมดเวลาเข้าระบบ/);
  g.clock.advance(28 * DAY);
  assert.equal(g.call('apiLogin', long).email, 'owner@example.com');
  g.clock.advance(2 * DAY);
  throws(() => g.call('apiLogin', long), /หมดเวลาเข้าระบบ/);
  const sh = g.sheets.get(g.ctx.SHEET_SESSIONS);
  assert.ok(sh.hidden, 'แท็บซ่อน');
  const dump = JSON.stringify(sh.rows);
  assert.ok(!dump.includes(long) && !dump.includes(short), 'ไม่เก็บ token ตรง ๆ');
});

test('KBS-32 ออกจากระบบ: เครื่องนี้ / ทุกเครื่อง · แท็บ session ไม่โตไม่สิ้นสุด', () => {
  const g = fresh({ fakeClock: true });
  const a = signIn(g, EMAIL);
  g.clock.advance(61 * 1000);
  const b = signIn(g, EMAIL);
  const other = signIn(g, 'other@x.com');
  g.call('apiLogout', a);
  throws(() => g.call('apiLogin', a), /หมดเวลาเข้าระบบ/);
  assert.equal(g.call('apiLogin', b).email, 'owner@example.com');
  g.clock.advance(61 * 1000);
  const c = signIn(g, EMAIL);
  assert.equal(g.call('apiLogoutAll', c).count, 2);
  for (const t of [b, c]) throws(() => g.call('apiLogin', t), /หมดเวลาเข้าระบบ/);
  assert.equal(g.call('apiLogin', other).email, 'other@x.com', 'อีเมลอื่นไม่โดน');
  assert.deepEqual(g.call('apiLogout', 'garbage'), { ok: true });
  // session หมดอายุถูกลบทิ้งเมื่อแท็บยาวเกิน 300 แถว
  const sh = g.sheets.get(g.ctx.SHEET_SESSIONS);
  for (let i = 0; i < 320; i++) g.ctx.createSession_(`u${i}@x.com`, false);
  g.clock.advance(13 * 3600 * 1000);
  const keep = g.ctx.createSession_('fresh@x.com', true).token;
  assert.ok(sh.getLastRow() < 10, 'เหลือ ' + sh.getLastRow() + ' แถว');
  assert.equal(g.call('apiLogin', other).email, 'other@x.com');
  assert.equal(g.call('apiLogin', keep).email, 'fresh@x.com');
});
