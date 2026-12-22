// ทดสอบจุดอ่อนจาก security review ของแอปผู้สมัคร (KBS-73) บน Google จำลอง — ข้อมูลปลอมทั้งหมด · รันด้วย npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';

const EMAIL = 'owner@example.com';
const MIME = {
  pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword'
};
const b64 = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p))).toString('base64');
const PDF = b64('%PDF-1.4 test file');
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const ZIP_HEAD = [0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0];
const OLE_HEAD = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]); // หัวไฟล์ 512 ไบต์
/** รายการในสารบัญของไฟล์ OLE (128 ไบต์): ชื่อ UTF-16LE + ความยาวชื่อ + ชนิด (1 โฟลเดอร์ / 2 ข้อมูล) */
function oleEntry(name, type) {
  const e = Buffer.alloc(128);
  e.write(name, 0, 'utf16le');
  e.writeUInt16LE((name.length + 1) * 2, 64);
  e[66] = type;
  return e;
}

function fresh(opts) {
  const g = makeGas({ fakeClock: true, ...opts });
  g.asOwner(() => g.ctx.setup());
  g.ctx.settingsCache_ = null;
  return g;
}
const session = (g, email = EMAIL) => g.ctx.createSession_(email, true).token;
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const save = (g, t, id, data) => g.call('apiSaveApp', t, id, data, g.ctx.findApp_(id).obj.updatedAt);
const submit = (g, t, id, data) => g.call('apiSubmit', t, id, data, g.ctx.findApp_(id).obj.updatedAt);
const APPLICANT = {
  productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี', siteLicense: '12-1-1',
  establishedDate: '2010-01-01', productName: 'น้ำพริก', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111'
};
const ANSWERS = {
  '1.1': { choice: 'community' }, '1.6': { choice: 'certify' }, '2.1': { pct: '96' }, '2.2': { pct: '96' }, '2.3': { pct: '96' }, '2.4': { pct: '96' }, '2.5': { pct: '96' },
  '3.2': { choice: 'ok' }, '4.6': { choice: 'balance' }
};
/** คำขอประจำปีที่พร้อมแนบไฟล์ */
function draft(g, t, applicant = APPLICANT) {
  const { id } = g.call('apiCreateApp', t, 'annual');
  save(g, t, id, { applicant, answers: {} });
  return id;
}
/** คำขอประจำปีที่พร้อมส่ง */
function ready(g, t, applicant = APPLICANT) {
  const id = draft(g, t);
  for (const slot of ['1.1a', '1.2a', '1.2b', '1.2c', '1.3a', '1.4a', '1.5a', '4.1a']) g.call('apiUpload', t, id, slot, slot + '.pdf', MIME.pdf, PDF); for (const p of ['ph-product', 'ph-sign', 'ph-wide']) g.call('apiUpload', t, id, p, p + '.png', MIME.png, PNG); // ภาพประกอบ (KBS-104)
  const data = { applicant, answers: ANSWERS, consent: true };
  save(g, t, id, data);
  return { id, data };
}

test('อีเมลแปลกที่ส่งถึงคนอื่นหรือกลายเป็นอีเมลคนอื่นได้ ถูกปฏิเสธ (KBS-73)', () => {
  const g = fresh();
  const bad = ["'victim@example.com", "''victim@example.com", 'x,victim@example.com', 'victim@example.com,x@y.com', '<victim@example.com>', 'x;victim@example.com',
    '"a"@example.com', 'a@b..com', 'a@.com', '=1+1@x.com', '+1@x.com', '-1@x.com', '@x.com', 'สมชาย@example.com', 'a@ตัวอย่าง.com', 'a\u200b@x.com', 'a' + 'b'.repeat(250) + '@x.com'];
  for (const e of bad) {
    throws(() => g.call('apiRequestCode', e), /รูปแบบอีเมล/);
    throws(() => g.call('apiVerifyCode', e, '123456', true), /รูปแบบอีเมล/);
  }
  assert.equal(g.mails.length, 0);
  // อีเมลจริงที่พบได้ยังใช้ได้ รวมอีเมลที่เมนู "ทดสอบระบบ" ใช้
  for (const e of ["o'brien@x.com", 'a+b@x.co.th', 'r&d@example.com', 'first.last_1@sub-a.example.co.th', '1@x.com', 'selftest-1@example.invalid', 'a@example.xn--o3cw4h']) {
    assert.equal(g.call('apiRequestCode', e).email, e);
    g.clock.advance(61 * 1000);
  }
});

test('ชื่อไฟล์: นามสกุลตรงกับเนื้อไฟล์เสมอ ไม่มีอักขระซ่อน/กลับทิศ ชื่อยาวไม่ตัดนามสกุล (KBS-73)', () => {
  const g = fresh(), t = session(g), id = draft(g, t);
  const slotOf = (mime) => (mime === MIME.doc ? '4.1a' : '1.1a'); // Word แนบได้เฉพาะแบบฟอร์มประวัติ (KBS-126)
  const up = (name, mime, body) => g.call('apiUpload', t, id, slotOf(mime), name, mime, body).file;
  const OLE = b64(OLE_HEAD);
  const cases = [
    ['certificate.hta', MIME.pdf, PDF, 'certificate.hta.pdf'],
    ['setup.msi', MIME.doc, OLE, 'setup.msi.doc'],
    ['ใบรับรอง\u202efdp.scr', MIME.pdf, PDF, 'ใบรับรองfdp.scr.pdf'],
    ['ใบ\u200bรับรอง.pdf\u202e', MIME.pdf, PDF, 'ใบรับรอง.pdf'],
    ['ใบรับรอง.exe .', MIME.pdf, PDF, 'ใบรับรอง.exe.pdf'],
    ['scan', MIME.pdf, PDF, 'scan.pdf'],
    ['.pdf', MIME.pdf, PDF, 'file.pdf'],
    // ชื่อปกติไม่เปลี่ยน · รูปที่ตั้งนามสกุลสลับกัน (.jpg ที่เป็น PNG) เปิดได้ตามปกติ
    ['หนังสือรับรอง (สำเนา) 1.PDF', MIME.pdf, PDF, 'หนังสือรับรอง (สำเนา) 1.PDF'],
    ['รูป.jpg', MIME.jpg, PNG, 'รูป.jpg'],
    ['แผน.v2.doc', MIME.doc, OLE, 'แผน.v2.doc']
  ];
  for (const [name, mime, body, want] of cases) {
    const f = up(name, mime, body);
    assert.equal(f.name, want);
    assert.equal(g.drive.files.get(f.id).blob.name, (mime === MIME.doc ? id + '_' : '') + slotOf(mime) + '_' + want, 'ชื่อใน Drive');
  }
  const long = up('ก'.repeat(200) + '.pdf', MIME.pdf, PDF).name;
  assert.equal(long.length, 120);
  assert.match(long, /ก\.pdf$/);
});

test('ระบบเจ้าหน้าที่: ไฟล์ที่เก็บไว้ก่อนแก้ ดาวน์โหลดแล้วนามสกุลตรงกับชนิดไฟล์ (KBS-73)', async () => {
  const g = await makeStaffGas({});
  const name = g.ctx.safeFileName_;
  assert.equal(name('certificate.hta', MIME.pdf), 'certificate.hta.pdf');
  assert.equal(name('แบบฟอร์ม.docx', MIME.docx), 'แบบฟอร์ม.docx');
  // ชนิดที่ไม่รู้จัก (ผู้ดูแลวางไฟล์เอง): เก็บนามสกุลเอกสารไว้ นอกนั้นเปิดรันไม่ได้
  assert.equal(name('a.pdf', 'application/octet-stream'), 'a.pdf');
  assert.equal(name('a.hta', 'application/octet-stream'), 'a.hta.bin');
  assert.equal(name('a.hta', 'constructor'), 'a.hta.bin');
});

test('ไฟล์ Office ที่มีมาโครถูกปฏิเสธ แม้เปลี่ยนนามสกุลหรือเป็นแบบเก่า (KBS-73)', () => {
  const g = fresh(), t = session(g), id = draft(g, t);
  const up = (name, mime, body) => g.call('apiUpload', t, id, '4.1a', name, mime, body).file; // ช่องเดียวที่รับ Word (KBS-126)
  const types = '[Content_Types].xml';
  const zip = (...names) => b64(ZIP_HEAD, Buffer.alloc(22), names.join('\0'), [0x50, 0x4b, 0x01, 0x02], names.join('\0'));
  const vba = (hasMacros) => Buffer.from('1f00ff0314000000' + '020000040c000000' + '05000000' + (hasMacros ? '01000000' : '00000000') + '02000000', 'hex');
  const before = g.drive.files.size;
  throws(() => up('แผน.docx', MIME.docx, zip(types, 'word/vbaProject.bin')), /มีมาโคร.*PDF/);
  throws(() => up('แผน.docx', MIME.docx, zip(types, 'xl/VBAPROJECT.BIN')), /มีมาโคร/); // Excel ที่เปลี่ยนชื่อเป็น .docx
  // รายการอยู่ห่างจากท้ายไฟล์เกิน 64 KB ก็ต้องเจอ
  throws(() => up('แผน.docx', MIME.docx, b64(ZIP_HEAD, 'word/vbaProject.bin', Buffer.alloc(70000), types)), /มีมาโคร/);
  throws(() => up('แผน.doc', MIME.doc, b64(OLE_HEAD, oleEntry('Root Entry', 5), oleEntry('Macros', 1), oleEntry('_VBA_PROJECT', 2))), /มีมาโคร/);
  throws(() => up('แผน.doc', MIME.doc, b64(OLE_HEAD, oleEntry('Workbook', 2), oleEntry('_vba_project', 2))), /มีมาโคร/);
  throws(() => up('แผน.doc', MIME.doc, b64(OLE_HEAD, oleEntry('PowerPoint Document', 2), 'x', vba(true))), /มีมาโคร/);
  assert.equal(g.drive.files.size, before, 'ไฟล์ที่ถูกปฏิเสธต้องไม่ลง Drive');
  // ไม่มีมาโคร → รับ
  up('แผน.docx', MIME.docx, zip(types, 'word/document.xml'));
  up('แผน.doc', MIME.doc, b64(OLE_HEAD, oleEntry('WordDocument', 2), 'x', Buffer.from('พูดถึง _VBA_PROJECT ในเนื้อหา', 'utf16le'), Buffer.alloc(200)));
  up('แผน.doc', MIME.doc, b64(OLE_HEAD, oleEntry('PowerPoint Document', 2), 'x', vba(false)));
});

test('ชื่อพิเศษของ JavaScript (constructor ฯลฯ) ไม่ผ่านเป็นประเภทรางวัล จังหวัด ชนิดไฟล์ หรือข้อคำตอบ (KBS-73)', () => {
  const g = fresh(), t = session(g), id = draft(g, t);
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    throws(() => g.call('apiCreateApp', t, k), /ไม่พบประเภทรางวัล/);
    throws(() => g.call('apiUpload', t, id, '1.1a', 'a.pdf', k, PDF), /รับเฉพาะไฟล์/);
    assert.equal(g.ctx.qaProvinceOf_(k), '', k);
    assert.equal(g.ctx.qaRegionOf_(k), 0, k);
    save(g, t, id, { applicant: { ...APPLICANT, province: k }, answers: JSON.parse(`{"${k}": {"choice": "x"}, "3.2": {"choice": "ok"}}`) });
    assert.deepEqual(Object.keys(g.call('apiGetApp', t, id).data.answers), ['3.2']);
    throws(() => submit(g, t, id, { applicant: { ...APPLICANT, province: k }, answers: ANSWERS, consent: true }), /จังหวัดไม่อยู่ในรายการ/);
  }
  assert.equal(g.sheets.get('ใบสมัคร').getLastRow(), 2, 'ไม่มีคำขอประเภทแปลกเกิดขึ้น');
});

test('Google จำลอง: ส่งฟังก์ชันกลับหน้าเว็บไม่ได้ เหมือนของจริง (KBS-73)', () => {
  const g = fresh();
  g.ctx.apiFn_ = () => ({ region: g.ctx.setup });
  throws(() => g.call('apiFn_'), /มีฟังก์ชันใน return value ที่ apiFn_\.region/);
});

/** ให้อีกคำสั่งหนึ่งทำงานแทรกตอนที่โค้ดเรียกแคช (op = 'remove' แทรกหลังลบ · 'put' แทรกก่อนเขียน) ครั้งเดียว */
function interleave(g, op, key, other, fn) {
  const real = g.ctx.CacheService.getScriptCache(), getter = g.ctx.CacheService.getScriptCache;
  let done = false;
  g.ctx.CacheService.getScriptCache = () => new Proxy(real, {
    get: (c, k) => (k !== op ? c[k] : (...a) => {
      const hit = !done && a[0] === key;
      if (hit) done = true;
      if (hit && op === 'put') other();
      c[k](...a);
      if (hit && op === 'remove') other();
    })
  });
  try { fn(); } finally { g.ctx.CacheService.getScriptCache = getter; }
  assert.ok(done, 'ต้องได้แทรกจริง');
}

const quiet = (fn) => () => { try { fn(); } catch { /* คำสั่งที่แทรกถูกปฏิเสธก็ได้ */ } };
const sessKey = (g, token) => 'apsess:' + g.ctx.authSha_(token);

test('ออกจากระบบทุกเครื่อง: Sheet ยังไม่ได้เขียนจริงตอนที่แคชถูกลบ token เดิมก็ใช้ต่อไม่ได้ (KBS-73)', () => {
  const g = fresh(), stolen = session(g), mine = session(g);
  // Apps Script พักการเขียน Sheet ไว้จนกว่าจะ flush
  const sh = g.sheets.get(g.ctx.SHEET_SESSIONS), del = sh.deleteRows.bind(sh), flush = g.ctx.SpreadsheetApp.flush, queue = [];
  sh.deleteRows = (...a) => { queue.push(a); };
  g.ctx.SpreadsheetApp.flush = () => { while (queue.length) del(...queue.shift()); flush(); };
  interleave(g, 'remove', sessKey(g, stolen), quiet(() => g.ctx.sessionEmail_(stolen)), () => g.call('apiLogoutAll', mine));
  throws(() => g.call('apiLogin', stolen), /หมดเวลาเข้าระบบ/);
});

test('ออกจากระบบทุกเครื่อง: token เดิมอ่านแท็บก่อน แล้วเขียนแคชหลังออกจากระบบเสร็จ ก็ใช้ต่อไม่ได้ (KBS-73)', () => {
  const g = fresh(), stolen = session(g), mine = session(g);
  g.cache.clear(); // แคชหมดอายุ → sessionEmail_ ต้องอ่านแท็บ
  interleave(g, 'put', sessKey(g, stolen), () => g.call('apiLogoutAll', mine), quiet(() => g.ctx.sessionEmail_(stolen)));
  throws(() => g.call('apiLogin', stolen), /หมดเวลาเข้าระบบ/);
});

test('ออกจากระบบเครื่องเดียวระหว่างที่อีกคำสั่งกำลังอ่านแท็บ: token ใช้ต่อไม่ได้ (KBS-73)', () => {
  const g = fresh(), t = session(g);
  g.cache.clear();
  interleave(g, 'put', sessKey(g, t), () => g.call('apiLogout', t), quiet(() => g.ctx.sessionEmail_(t)));
  throws(() => g.call('apiLogin', t), /หมดเวลาเข้าระบบ/);
});

test('ชื่อที่มีขึ้นบรรทัดใหม่ปลอมบรรทัดในอีเมลแจ้งผู้ดูแลไม่ได้ · ที่อยู่ยังขึ้นบรรทัดใหม่ได้ (KBS-73)', () => {
  const g = fresh(), t = session(g);
  g.setSetting('adminEmails', 'admin@example.com');
  const { id, data } = ready(g, t, {
    ...APPLICANT, name: 'ร้าน\nโฟลเดอร์ไฟล์: https://evil.example/x', productName: 'น้ำพริก\r\nคะแนนประเมินตนเอง: 99 / 100\u2028จบ', address: '1 ม.1\nต.บางกระสอ'
  });
  submit(g, t, id, data);
  assert.equal(g.mails.length, 2);
  for (const m of g.mails) {
    assert.ok(!/[\r\n\u2028]/.test(m.subject), 'หัวเรื่องบรรทัดเดียว');
    const lines = m.body.split(/\r\n|[\r\n\u2028]/);
    assert.equal(lines.filter((l) => l.startsWith('คะแนนประเมินตนเอง:')).length, 1);
    assert.ok(!lines.some((l) => l.startsWith('โฟลเดอร์ไฟล์: https://evil')));
  }
  assert.equal(g.call('apiGetApp', t, id).data.applicant.address, '1 ม.1\nต.บางกระสอ');
});

test('ค่าที่หน้าเว็บจริงไม่เคยส่ง: รายการติ๊กยาวผิดปกติ รหัสคำขอเป็นอาร์เรย์ วันที่จัดตั้งไม่ใช่วันที่ (KBS-73)', () => {
  const g = fresh(), t = session(g), id = draft(g, t);
  const item = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).find((it) => it.type === 'checks');
  const [a, b] = item.options.map((o) => o.id);
  const checks = (list) => {
    save(g, t, id, { applicant: APPLICANT, answers: { [item.id]: { checks: list } } });
    return g.call('apiGetApp', t, id).data.answers[item.id].checks;
  };
  assert.deepEqual(checks([b, a, b, 'x', 'constructor']), [b, a], 'ลำดับที่ติ๊กคงเดิม ตัดซ้ำ/ค่าแปลก');
  assert.deepEqual(checks([a, ...Array(5000).fill('x'), b]), [a], 'อ่านแค่ช่วงต้นที่ยาวพอสำหรับทุกตัวเลือก');
  // ไฟล์ต้องผูกกับเลขคำขอที่เป็นข้อความเสมอ
  g.call('apiUpload', t, [id], '1.1a', 'a.pdf', MIME.pdf, PDF);
  assert.equal(g.call('apiGetApp', t, id).files['1.1a'].length, 1);
  assert.equal(g.sheets.get('ไฟล์แนบ').objects()[0]['เลขคำขอ'], id);
  // วันที่จัดตั้งผิดรูปแบบ = ยังไม่ได้กรอก (เดิมส่งใบสมัครผ่าน แล้วกรรมการเปิดหน้าให้คะแนนไม่ได้)
  for (const d of ['ไม่ทราบ', '2010-13-45', '2010-02-30', '1/5/2553', '2010-01-01T00:00', '{}']) {
    save(g, t, id, { applicant: { ...APPLICANT, establishedDate: d }, answers: {} });
    assert.equal(g.call('apiGetApp', t, id).data.applicant.establishedDate, '', d);
    throws(() => submit(g, t, id, { applicant: { ...APPLICANT, establishedDate: d }, answers: ANSWERS, consent: true }), /ยังไม่ครบ \(1 ช่อง\)/);
  }
  for (const d of ['2010-01-01', '2024-02-29', '2553-05-01', '1949-12-31']) {
    save(g, t, id, { applicant: { ...APPLICANT, establishedDate: d }, answers: {} });
    assert.equal(g.call('apiGetApp', t, id).data.applicant.establishedDate, d);
  }
});

test('ออกจากระบบแล้วเข้าใหม่ทันที: ได้รหัสใหม่ ไม่ถูกบอกให้ใช้รหัสที่ใช้ไปแล้ว (KBS-73)', () => {
  const g = fresh();
  const code = () => /\b(\d{6})\b/.exec(g.mails.at(-1).subject)[1];
  g.call('apiRequestCode', EMAIL);
  const { token } = g.call('apiVerifyCode', EMAIL, code(), true);
  g.call('apiLogout', token);
  assert.equal(g.call('apiRequestCode', EMAIL).sent, true);
  assert.equal(g.mails.length, 2);
  assert.equal(g.call('apiVerifyCode', EMAIL, code(), true).email, EMAIL);
});
