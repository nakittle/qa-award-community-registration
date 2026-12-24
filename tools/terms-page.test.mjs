// KBS-127: หน้าข้อกำหนด เงื่อนไข และคำรับรอง ก่อนเริ่มกรอกใบสมัคร
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const EMAIL = 'group@example.com';
const throws = (fn, re) => assert.throws(fn, (e) => re.test(e.message) || assert.fail('ข้อความไม่ตรง: ' + e.message));

function server() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.withLock_(() => g.ctx.createSession_(EMAIL, false)).token;
  const apps = () => g.call('apiLogin', tok).apps;
  const saved = (id) => JSON.parse(g.ctx.findApp_(id).obj.json);
  return { g, tok, apps, saved, V: g.ctx.TERMS_VERSION };
}

/** หน้าเว็บจริง: js_terms.html วาดจากข้อมูลชุดเดียวกับที่เซิร์ฟเวอร์ส่งให้ */
function page(id) {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const B = JSON.parse(JSON.stringify(g.ctx.bootData_('apply')));
  const App = { esc, B, S: {}, icon: (n) => '<i data-i="' + n + '"></i>', award: (k) => B.awards.find((a) => a.id === k) || null };
  const ctx = { App, window: {}, document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } } };
  runInNewContext(g.ctx.sharedJs_() + '\n' + read('src/js_terms.html').replace(/<\/?script>/g, '') + '\n;globalThis.Terms = Terms;', ctx);
  return { Terms: ctx.Terms, B, g, html: id ? ctx.Terms.render(id) : '' };
}
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('สร้างใบสมัครไม่ได้ถ้ายังไม่ยอมรับข้อกำหนดฉบับปัจจุบัน และไม่กินเลขคำขอ', () => {
  const { g, tok, apps, V } = server();
  for (const bad of [null, '', false, true, 'x', { v: V }]) {
    throws(() => g.call('apiCreateApp', tok, 'annual', bad), /ยอมรับข้อกำหนด/);
  }
  assert.equal(apps().length, 0);
  assert.equal(g.call('apiCreateApp', tok, 'annual', V).id, 'QA70-A-0001');
});

test('บันทึกเวลาและฉบับที่ยอมรับไว้กับใบสมัคร และคงอยู่หลังบันทึกร่าง', () => {
  const { g, tok, saved, V } = server();
  const { id } = g.call('apiCreateApp', tok, 'annual', V);
  const first = saved(id).terms;
  assert.equal(first.v, V);
  assert.match(first.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);

  const save = (terms) => {
    const cur = g.call('apiGetApp', tok, id);
    const data = { applicant: { name: 'กลุ่มทดสอบ' }, answers: {}, consent: false };
    if (terms !== undefined) data.terms = terms;
    return [g.call('apiSaveApp', tok, id, data, cur.updatedAt), data, cur.updatedAt];
  };
  save();
  assert.deepEqual(saved(id).terms, first, 'หน้าเว็บไม่ได้ส่งมา ต้องไม่หาย');
  const [r, data, base] = save({ at: '2000-01-01T00:00:00', v: 'ปลอม' });
  assert.deepEqual(saved(id).terms, first, 'ค่าที่หน้าเว็บส่งมาต้องไม่ถูกใช้');
  assert.equal(saved(id).applicant.name, 'กลุ่มทดสอบ');
  // KBS-94: ส่งชุดเดิมซ้ำด้วยเวอร์ชันเก่า (คำตอบครั้งก่อนมาไม่ถึง) ยังต้องถือว่าบันทึกแล้ว
  assert.equal(g.call('apiSaveApp', tok, id, data, base).updatedAt, r.updatedAt);
});

test('ใบสมัครที่สร้างก่อนมีหน้านี้ยังบันทึกได้ตามเดิม', () => {
  const { g, tok, saved, V } = server();
  const { id } = g.call('apiCreateApp', tok, 'annual', V);
  const hit = g.ctx.findApp_(id);
  hit.obj.json = JSON.stringify({ applicant: {}, answers: {}, consent: false });
  g.ctx.writeApp_(hit.row, hit.obj);
  g.call('apiSaveApp', tok, id, { applicant: { name: 'ก' }, answers: {} }, g.call('apiGetApp', tok, id).updatedAt);
  assert.equal(saved(id).applicant.name, 'ก');
  assert.equal('terms' in saved(id), false);
});

test('ฉบับของข้อความในหน้าเว็บตรงกับฉบับที่เซิร์ฟเวอร์รับ', () => {
  const { Terms, g } = page();
  assert.ok(Terms.VERSION);
  assert.equal(Terms.VERSION, g.ctx.TERMS_VERSION, 'แก้ข้อความในหน้าข้อกำหนดแล้วต้องเปลี่ยนทั้งสองที่');
});

test('หน้าข้อกำหนดมี 6 หัวข้อ ช่องยอมรับ 2 ช่องที่ยังไม่ถูกติ๊ก และปุ่มเริ่มที่ยังกดไม่ได้', () => {
  for (const id of ['annual', 'best', 'product', 'export']) {
    const { html, B } = page(id), aw = B.awards.find((a) => a.id === id), t = plain(html);
    assert.equal((html.match(/<h2[^>]*>\d\. /g) || []).length, 6, id);
    assert.ok(html.includes(esc(aw.title)), id + ': บอกประเภทที่เลือก');
    assert.equal((html.match(/type="checkbox"/g) || []).length, 2, id);
    assert.doesNotMatch(html, /checked/, 'ห้ามติ๊กไว้ให้ล่วงหน้า');
    assert.match(html, /<button[^>]*id="terms-accept"[^>]* disabled/, id);
    assert.match(t, /ยอมรับและเริ่มกรอกใบสมัคร/);
    assert.match(t, /ประจำปี 2570/);
    assert.match(t, /พระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ\.ศ\. 2562/);
  }
});

test('ข้อความตรงกับกติกาของระบบ: ประเภทรางวัล จำนวนผลิตภัณฑ์ การล็อกหลังส่ง และการขอเอกสารเพิ่ม', () => {
  const { html, B } = page('annual'), t = plain(html), by = (id) => B.awards.find((a) => a.id === id);
  assert.match(t, /ใบสมัคร 1 ใบใช้สมัครได้ 1 ประเภทรางวัล/);
  assert.ok(t.includes(by('best').notice), 'เงื่อนไข Best of the best ใช้ข้อความเดียวกับการ์ดเลือกประเภท');
  for (const id of ['product', 'export']) assert.ok(html.includes(esc(by(id).title)), id);
  assert.ok(t.includes('จำนวน ' + by('product').samples + ' ชิ้น'));
  // A, B กรอกได้ถึง 3 ผลิตภัณฑ์ ข้อกำหนดต้องไม่บอกว่าใบละ 1 ผลิตภัณฑ์ (KBS-146)
  for (const id of ['annual', 'best']) assert.ok(t.includes(by(id).title + ': ต้องส่งผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 1–3 ตามที่กรอกในใบสมัคร อย่างละ 1 ชิ้น'), id);
  for (const id of ['product', 'export']) assert.ok(t.includes(by(id).title + ': สมัครได้ใบละ 1 ผลิตภัณฑ์'), id);
  assert.match(t, /เมื่อกดส่งใบสมัครแล้ว.*แก้ไขไม่ได้/);
  assert.match(t, /แนบเอกสารเพิ่มเติมได้เฉพาะข้อที่ขอ/);
  assert.doesNotMatch(t, /นวัตกรรม|วัตถุดิบภายในประเทศ|สร้างสรรค์|ไอดีไลน์|ด้านเดียวกัน/, 'ข้อความของโครงการอื่นต้องไม่ติดมา');
  assert.doesNotMatch(t, /(?<!เลข)คำขอ/, 'ฝั่งผู้สมัครใช้คำว่า ใบสมัคร (KBS-118)');
});

test('KBS-140 ข้อกำหนดบอกวันสุดท้ายของตัวอย่างและเอกสารเพิ่ม และให้แจ้ง สสจ.', () => {
  const t = plain(page('product').html);
  assert.match(t, /ภายในวันที่ 12 กุมภาพันธ์ 2570 ยกเว้นผลิตภัณฑ์ที่มีวันหมดอายุสั้น/);
  assert.match(t, /ไม่เกินวันที่ 19 กุมภาพันธ์ 2570/);
  assert.match(t, /ต้องแจ้งสำนักงานสาธารณสุขจังหวัด \(สสจ\.\) ที่สถานประกอบการตั้งอยู่/);
});

test('KBS-140 แจ้ง สสจ.: ระบุจังหวัดในใบสมัครและอีเมล · กรุงเทพมหานครไม่มี สสจ. ไม่แสดง', () => {
  const { g } = server(), C = g.ctx;
  assert.match(C.qaPhoNotice('น่าน'), /^ขอความกรุณาแจ้งสำนักงานสาธารณสุขจังหวัดน่าน \(สสจ\.\) ว่าท่านได้สมัครรางวัลนี้ด้วย/); // ข้อความอ่อนโยนขึ้น (KBS-144)
  assert.match(C.qaPhoNotice(''), /สำนักงานสาธารณสุขจังหวัดที่สถานประกอบการตั้งอยู่/);
  assert.equal(C.qaPhoNotice('กรุงเทพมหานคร'), '');
  assert.match(C.sharedJs_(), /function qaPhoNotice/);
  const body = (province) => { g.mails.length = 0; C.notifySubmitted_({ id: 'QA70-A-0001', email: EMAIL, name: 'n', province, productName: 'x', fileCount: 1 }, C.QA_AWARDS.annual, { lo: 1, hi: 1 }); return g.mails.find((m) => m.to === EMAIL).body; };
  assert.match(body('น่าน'), /แจ้งสำนักงานสาธารณสุขจังหวัดน่าน/);
  assert.doesNotMatch(body('กรุงเทพมหานคร'), /สาธารณสุขจังหวัด/);
  // ทุกข้อที่ถามประวัติคดีมีข้อความนี้ และแสดงอีกครั้งก่อนส่ง
  for (const [k, aw] of Object.entries(C.QA_AWARDS)) {
    const its = aw.sections.flatMap((s) => [...s.items]);
    assert.ok(its.some((it) => it.phoNotice), k);
    assert.ok(its.filter((it) => it.phoNotice).every((it) => /คดี|ลงโทษ/.test(it.title)), k);
  }
  const form = read('src/js_form.html');
  assert.match(form, /item\.phoNotice \? phoNotice\(\) : ''/);
  assert.match(form, /phoNotice\(\) \+ sampleShip\(\)/);
  // หน้าใบสมัครหลังส่งบอกเรื่อง สสจ. และการส่งผลิตภัณฑ์ด้วย (KBS-162) · อีเมลยืนยันยังส่งถึงผู้สมัคร (KBS-164)
  assert.match(form, /function nextSteps\(\) \{\s*var pho = qaPhoNotice\(ap\(\)\.province \|\| ''\);[\s\S]{0,160}sampleInfo\(''\);/);
  assert.match(form, /\(summaryStep && !done \? nextSteps\(\) : ''\) \+ '<\/section>'/);
  assert.match(form, /ระบบส่งอีเมลยืนยันไปที่ ' \+ esc\(S\.email\)/);
  assert.match(form, /หลังกดส่งใบสมัคร ระบบจะส่งรายละเอียดนี้ไปทางอีเมลด้วย/);
  assert.match(read('src/js_terms.html'), /ระบบจะส่งอีเมลยืนยันพร้อมเลขคำขอไปยังอีเมลที่ใช้เข้าสู่ระบบ/);
  assert.doesNotMatch(form + read('src/js_terms.html'), /ไม่ส่งอีเมลยืนยัน|ไม่มีอีเมลยืนยัน/);
});

test('KBS-140 เนื้อหาเริ่มต้น: กำหนดการจริง และ FAQ บอกว่าส่งแล้วแก้ไม่ได้', () => {
  const { g } = server();
  const all = JSON.stringify(g.ctx.DEFAULT_CONTENT);
  for (const d of ['28 ธันวาคม 2569', '12 กุมภาพันธ์ 2570', '19 กุมภาพันธ์ 2570']) assert.ok(all.includes(d), d);
  assert.doesNotMatch(all, /หากต้องการแก้ไขโปรดติดต่อ/);
  assert.match(read('src/js_core.html'), /หรือสำนักงานสาธารณสุขจังหวัดที่สถานประกอบการตั้งอยู่/);
});

test('ขั้นตรวจทานเปิดอ่านข้อกำหนดเดิมได้ และคำรับรองไม่ขัดกับข้อกำหนด', () => {
  const form = read('src/js_form.html');
  assert.match(form, /Terms\.list\(\)/);
  assert.doesNotMatch(form, /เพื่อการพิจารณารางวัล อย\. ควอลิตี้ อวอร์ด เท่านั้น/, 'ข้อ 5 ให้ความยินยอมเผยแพร่ด้วย จึงต้องไม่เขียนว่า "เท่านั้น"');
  const { Terms } = page();
  assert.equal((Terms.list().match(/<li/g) || []).length, 6);
});
