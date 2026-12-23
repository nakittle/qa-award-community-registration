// KBS-99: คำว่า "ยื่นสมัครใหม่" และลิงก์โฟลเดอร์ตัวอย่างเอกสารในส่วนดาวน์โหลดของหน้าแรก
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
/** ฟังก์ชันร่วมที่หน้าเว็บได้ก่อน js_landing (qaProfileSlots ฯลฯ — KBS-107) */
const SHARED = (() => { const g0 = makeGas(); g0.asOwner(() => g0.ctx.setup()); return g0.ctx.sharedJs_(); })();
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function landing(B) {
  const App = { esc, icon: (n) => '<i data-i="' + n + '"></i>', B, S: {}, medal: () => '' };
  const context = { App, window: {}, document: { addEventListener() {} } };
  runInNewContext(SHARED + '\n' + read('src/js_history.html').replace(/<\/?script>/g, '') + '\n' + read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}
function boot() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  return JSON.parse(JSON.stringify(g.ctx.bootData_('home')));
}

test('หน้าใบสมัครของฉันใช้คำว่า "ยื่นสมัครใหม่" ไม่มี "ยื่นคำขอใหม่" เหลือในหน้าเว็บ', () => {
  const portal = read('src/js_portal.html');
  assert.equal(portal.split('ยื่นสมัครใหม่').length - 1, 2, 'หัวข้อเลือกประเภทและปุ่มยื่นใหม่');
  for (const f of readdirSync(new URL('../src/', import.meta.url))) {
    if (f.endsWith('.html')) assert.doesNotMatch(read('src/' + f), /ยื่นคำขอใหม่|คำขอของฉัน/, f); // KBS-116: ใบสมัครของฉัน
  }
});

test('หน้ารายการและหน้าแรกใช้คำว่า "ใบสมัคร" คงไว้เฉพาะ "เลขคำขอ" (KBS-118)', () => {
  const visible = (f) => read('src/' + f).replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const f of ['js_portal.html', 'js_landing.html', 'js_about.html']) assert.deepEqual(visible(f).match(/.{0,20}(?<!เลข)คำขอ.{0,20}/g), null, f);
  assert.doesNotMatch(visible('js_form.html'), /ติดตามคำขอ/);
  assert.match(visible('js_portal.html'), /สร้างเลขคำขอ/, 'เลขคำขอยังใช้คำเดิม');
  const faq = boot().content.faq.map((x) => x.title + ' ' + (x.detail || x.body || '')).join(' ');
  assert.match(faq, /ยื่นได้กี่ใบสมัคร/);
  assert.doesNotMatch(faq, /คำขอ/);
});

test('ข้อความแจ้งเตือนของผู้สมัครใช้คำว่า "ใบสมัคร" คงไว้เฉพาะ "เลขคำขอ" (KBS-121)', () => {
  const OLD = /.{0,20}(?<!เลข)คำขอ.{0,20}/g;
  const left = [];
  for (const f of readdirSync(new URL('../src/', import.meta.url))) {
    const code = read('src/' + f).replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    // ฝั่งเซิร์ฟเวอร์ดูเฉพาะข้อความที่ส่งกลับหน้าเว็บ · อีเมลถึงกรรมการ วิธีแก้ของผู้ดูแล และผลทดสอบระบบใช้คำเดิม
    const shown = f.endsWith('.html') ? code.replace(/var SENT_RE = .*/, '')
      : f === 'SelfTest.gs' ? '' : code.split('\n').filter((l) => /throw |_MSG = /.test(l)).join('\n');
    for (const m of shown.match(OLD) || []) left.push(f + ': ' + m);
  }
  assert.deepEqual(left, []);
});

test('หน้าเว็บรู้จักข้อความ "ส่งแล้ว" ของเซิร์ฟเวอร์ ทั้งคำใหม่และคำเดิม (KBS-121)', () => {
  const re = runInNewContext(read('src/js_form.html').match(/var SENT_RE = (\/.*\/);/)[1]);
  const sent = [...(read('src/Api.gs') + read('src/DocReturn.gs')).matchAll(/new Error\('([^']*นี้ส่งแล้ว[^']*)'\)/g)].map((m) => m[1]);
  assert.equal(sent.length, 6, 'บันทึก ส่ง ลบไฟล์ แนบเพิ่ม ลบไฟล์เดิม ลบแบบร่าง');
  for (const m of sent) { assert.match(m, /^ใบสมัครนี้ส่งแล้ว/); assert.match(m, re); }
  assert.match('คำขอนี้ส่งแล้ว แก้ไขไม่ได้', re, 'หลัง deploy หน้าเว็บกับเซิร์ฟเวอร์อาจต่างรุ่นกันชั่วครู่');
  assert.doesNotMatch('ใบสมัครนี้ยังไม่ได้ส่ง', re);
});

test('ส่วนดาวน์โหลด: ลิงก์โฟลเดอร์ Google Drive ปุ่มเป็น "เปิดดู" · ลิงก์ไฟล์ยังเป็น "ดาวน์โหลด"', () => {
  const B = boot();
  B.content.downloads = [
    { title: 'ตัวอย่างเอกสารการยื่นสมัคร', link: 'https://drive.google.com/drive/folders/1zXg0deX_abc-9?usp=drive_link' },
    { title: 'แบบฟอร์ม', link: 'https://drive.google.com/file/d/FILE1/view' },
    { title: 'ยังไม่มี', link: '' }
  ];
  const html = landing(B);
  const folder = 'href="https://drive.google.com/drive/folders/1zXg0deX_abc-9?usp=drive_link"';
  assert.ok(html.includes(folder), 'ลิงก์โฟลเดอร์ต้องอยู่ในหน้า');
  const tail = html.slice(html.indexOf(folder));
  assert.match(tail, /^href="[^"]+" rel="noopener noreferrer" aria-label="เปิดดู ตัวอย่างเอกสารการยื่นสมัคร \(เปิดแท็บใหม่\)"><i data-i="external-link"><\/i>เปิดดู<\/a>/);
  assert.match(html, /aria-label="ดาวน์โหลด แบบฟอร์ม"><i data-i="download"><\/i>ดาวน์โหลด<\/a>/, 'ลิงก์ไฟล์ยังเป็นดาวน์โหลด');
  assert.match(html, /<span>ยังไม่มี<\/span><span class="muted">ยังไม่มีไฟล์<\/span>/);
});
