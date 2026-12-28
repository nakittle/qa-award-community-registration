// KBS-114: แบบฟอร์มประวัติความเป็นมา 2 ชุด (รางวัลสถานประกอบการ A/B · รางวัลผลิตภัณฑ์ P/E) พร้อมตัวอย่างที่กรอกแล้ว
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';
import { SHARED as STAFF_SHARED } from './staff-files.mjs';

const url = (f) => new URL('../' + f, import.meta.url);
const read = (f) => readFileSync(url(f), 'utf8');
const strip = (s) => s.replace(/<!--[^]*?-->|<\/?script>/g, '');
const plain = (v) => JSON.parse(JSON.stringify(v));
const QA_FORMS = plain(runInNewContext(strip(read('src/forms.html')) + ';QA_FORMS'));
const samples = JSON.parse(read('assets/forms/samples.json'));
const KINDS = ['place', 'product'];

const g = makeGas();
g.asOwner(() => g.ctx.setup());
const B = plain(g.ctx.bootData_('home'));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function web(boot = B, forms = QA_FORMS) {
  const context = { App: { esc, icon: () => '', B: boot, S: {}, medal: () => '' }, window: { QA_FORMS: forms }, document: { addEventListener() {} } };
  runInNewContext(g.ctx.sharedJs_() + '\n' + strip(read('src/js_history.html')) + strip(read('src/js_landing.html')) + ';globalThis.HF = HistoryForm; globalThis.Landing = Landing;', context);
  return context;
}

/** อ่านไฟล์ใน .docx (zip) จากสารบัญท้ายไฟล์ */
function unzip(buf) {
  const out = {}, end = buf.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  for (let i = 0, at = buf.readUInt32LE(end + 16); i < buf.readUInt16LE(end + 10); i++) {
    const [method, size, n, x, c, local] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), body = buf.subarray(start, start + size);
    out[buf.toString('utf8', at + 46, at + 46 + n)] = (method ? inflateRawSync(body) : body).toString('utf8');
    at += 46 + n + x + c;
  }
  return out;
}

test('ไฟล์ที่ฝังตรงกับ assets/forms ไม่หนักหน้า และระบบเจ้าหน้าที่ไม่ต้องโหลด', () => {
  assert.deepEqual(Object.keys(QA_FORMS), KINDS);
  for (const kind of KINDS) {
    assert.equal(QA_FORMS[kind].formDocx, readFileSync(url('assets/forms/form-' + kind + '.docx')).toString('base64'), kind + ': รัน npm run assets');
    assert.equal(QA_FORMS[kind].samplePdf, readFileSync(url('assets/forms/sample-' + kind + '.pdf')).toString('base64'), kind + ': รัน npm run assets');
    const { title, ...sample } = samples[kind];
    assert.deepEqual([QA_FORMS[kind].title, QA_FORMS[kind].sample], [title, sample]);
    assert.equal(readFileSync(url('assets/forms/sample-' + kind + '.pdf')).toString('latin1', 0, 4), '%PDF');
  }
  assert.ok(read('src/forms.html').length < 200 * 1024);
  const index = read('src/index.html'), at = ['js_core', 'forms', 'js_history', 'js_landing', 'js_form'].map((n) => index.indexOf("include('" + n + "')"));
  assert.ok(at.every((v, i) => v > 0 && (i === 0 || v > at[i - 1])), 'ลำดับโหลด');
  assert.ok(!STAFF_SHARED.includes('forms.html') && !STAFF_SHARED.includes('js_history.html'));
});

test('แบบฟอร์ม Word: หัวข้อตรงกับตัวอย่างทุกข้อ ไม่มีชื่อผู้จัดทำค้างในข้อมูลไฟล์', () => {
  for (const kind of KINDS) {
    const z = unzip(readFileSync(url('assets/forms/form-' + kind + '.docx')));
    const text = (z['word/document.xml'].match(/<w:p[ >][^]*?<\/w:p>/g) || []).map((p) => Array.from(p.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g), (m) => m[1]).join('').trim());
    for (const part of samples[kind].parts) assert.ok(text.includes(part.h), kind + ' ไม่มีหัวข้อ ' + part.h);
    const core = z['docProps/core.xml'];
    assert.match(core, /<dc:creator>สำนักงานคณะกรรมการอาหารและยา<\/dc:creator>/);
    assert.doesNotMatch(core, /<cp:lastModifiedBy>[^<]+</);
  }
});

test('ตัวอย่างเป็นข้อมูลสมมติ (ห้ามใส่ข้อมูลผู้สมัครจริงใน Git)', () => {
  for (const kind of KINDS) {
    const by = Object.fromEntries(samples[kind].parts.map((p) => [p.h, (p.p || p.li).join(' ')]));
    assert.match(by['ชื่อสถานประกอบการ'], /ตัวอย่าง/);
    assert.match(by['ชื่อผู้ประธานกลุ่ม และตำแหน่ง'], /ตัวอย่าง|สมมติ/);
    assert.match(by['สถานที่ตั้ง'], /ตำบลตัวอย่าง อำเภอตัวอย่าง/);
  }
});

test('แต่ละรางวัลได้ชุดที่ถูกต้อง ทั้งในใบสมัครและหน้าแรก', () => {
  const { HF, Landing } = web();
  assert.deepEqual(B.awards.map((a) => [a.code, HF.kindOf(a)]), [['A', 'place'], ['B', 'place'], ['P', 'product'], ['E', 'product']]);
  for (const a of B.awards) {
    const kind = HF.kindOf(a), html = HF.slot(a);
    assert.ok(html.includes('data-hf-get="' + kind + '"') && html.includes('data-hf-view="' + kind + '"') && html.includes('ชุด' + samples[kind].title), a.code);
  }
  const html = Landing.render(), block = html.slice(html.indexOf('hist-forms'), html.indexOf('class="prep"'));
  assert.equal((block.match(/class="hf-card"/g) || []).length, 2);
  assert.ok(html.indexOf('id="prepare"') < html.indexOf('hist-forms'), 'อยู่ในส่วนเอกสารที่ควรเตรียม');
  // ไฟล์โหลดไม่ได้: ไม่แสดงปุ่มที่กดแล้วไม่เกิดอะไร
  const bare = web(B, null);
  assert.equal(bare.HF.slot(B.awards[0]), '');
  assert.doesNotMatch(bare.Landing.render(), /hist-forms/);
});

test('แถว "แบบฟอร์มประวัติความเป็นมา" เดิมใน Sheet ที่ไม่มีลิงก์ไม่แสดงซ้ำ · มีลิงก์ยังแสดง · ไม่มี historyFormUrl แล้ว', () => {
  const render = (link) => web({ ...B, content: { ...B.content, downloads: [{ title: 'แบบฟอร์มประวัติความเป็นมา', link }, { title: 'ตัวอย่างเอกสาร', link: 'https://drive.google.com/drive/folders/abc' }] } }).Landing.render();
  assert.doesNotMatch(render(''), /ยังไม่มีไฟล์/);
  assert.match(render(''), /ตัวอย่างเอกสาร/);
  assert.match(render('https://drive.google.com/file/d/X/view'), /<li><span>แบบฟอร์มประวัติความเป็นมา<\/span><a href=/);
  assert.equal(B.historyForm, undefined);
  assert.ok(!g.sheets.get('ตั้งค่า').rows.some((r) => r[0] === 'historyFormUrl'));
});

test('หน้าแรกบอกจุดแนบแบบฟอร์มประวัติของแต่ละรางวัลตรงกับช่องในใบสมัคร', () => {
  const html = web().Landing.render(), block = html.slice(html.indexOf('hist-forms'), html.indexOf('class="prep"'));
  const row = (code) => block.match(new RegExp('<li><b>' + code + '</b>.*?</li>'))[0].replace(/<[^>]+>/g, '');
  assert.match(row('A'), /แนบที่ข้อ 4\.1$/);
  assert.match(row('B'), /แนบที่ขั้นข้อมูลผู้สมัคร$/);
  assert.match(row('P'), /แนบที่ข้อ 3\.5$/);
  assert.match(row('E'), /แนบที่ข้อ 3\.10$/);
  assert.doesNotMatch(block.slice(0, block.indexOf('hf-grid')), /ข้อมูลผู้สมัคร/, 'คำอธิบายรวมต้องไม่บอกขั้นเดียวสำหรับทุกรางวัล');
});

test('แนะนำให้แนบแบบฟอร์มประวัติเป็น PDF ทั้งหน้าแรกและช่องแนบ โดยยังรับ Word (KBS-122)', () => {
  const { HF, Landing } = web(), html = Landing.render();
  assert.match(html.slice(html.indexOf('hist-forms'), html.indexOf('hf-grid')), /บันทึกเป็น PDF ก่อนแนบ/);
  for (const a of B.awards) assert.match(HF.slot(a), /บันทึกเป็น PDF ก่อนแนบ[\s\S]*แนบไฟล์ Word ได้เช่นกัน/, a.code);
});
