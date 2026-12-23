// KBS-102: หน้า "รู้จัก อย. ควอลิตี้ อวอร์ด" และ "หลักเกณฑ์การใช้ตราสัญลักษณ์" (ออกแบบโดย Codex) และเมนู "เกี่ยวกับรางวัล"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function about(B, S = {}) {
  const noop = () => {};
  const App = { esc, icon: (n) => '<i data-i="' + n + '"></i>', B, S };
  const window = { QA_IMG: { award: 'data:image/webp;base64,AAAA' }, matchMedia: () => ({ matches: false, addEventListener: noop }) };
  const context = { App, window, document: { addEventListener: noop, querySelector: () => null, getElementById: () => null } };
  // หน้าจริงโหลด js_landing ก่อน js_about: ข้อ 5 ของวัตถุประสงค์ใช้คำธีมและภาพผ่าน Landing (KBS-147)
  runInNewContext(['js_history', 'js_landing', 'js_about'].map((f) => read('src/' + f + '.html').replace(/<\/?script>/g, '')).join('\n') + '\n;globalThis.About = About;', context);
  return context.About;
}
function bootB() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  return JSON.parse(JSON.stringify(g.ctx.bootData_('home')));
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('หน้า "รู้จัก": ความเป็นมา ปีสำคัญ วัตถุประสงค์ 5 ข้อ เทียบกับเลข อย. ประเภทรางวัล 4 ประเภท และปุ่มสมัคร', () => {
  const B = bootB();
  const html = about(B).render('about');
  const t = text(html);
  assert.match(html, /<main class="qa-info"[^>]*aria-labelledby="qa-title"/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'มี h1 เดียว');
  assert.match(t, /รู้จัก อย\. ควอลิตี้ อวอร์ด/);
  assert.match(t, /พ\.ศ\. 2552/);
  assert.equal((html.match(/<li(?: class="qa-goal-theme"><div class="qa-goal-copy")?><div aria-hidden="true">/g) || []).length, 5, 'วัตถุประสงค์ 5 ข้อ');
  assert.match(t, /ต่างจากเลข อย\. ทั่วไป/);
  for (const a of B.awards) assert.ok(t.includes(a.title), 'มีประเภท ' + a.code);
  assert.match(html, /data-scroll="awards"/, 'ปุ่มกลับไปดูเกณฑ์บนหน้าแรก');
  assert.match(html, /data-go="portal"/, 'ปุ่มสมัคร / เข้าสู่ระบบ');
  assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/, 'ภาพลายเส้นเป็นภาพประดับ');
  assert.match(html, /<img class="qa-medal"[^>]*alt="ตรา อย\. ควอลิตี้ อวอร์ด/, 'ภาพตราจริงมีคำอธิบาย');
});

test('หน้า "หลักเกณฑ์การใช้ตรา": ขอบเขตปี 2565 ชื่อที่อนุญาต 3 แบบ ตัวอย่างถูก/ผิด และเงื่อนไขตัดสิทธิ์', () => {
  const html = about(bootB()).render('emblem');
  const t = text(html);
  assert.match(t, /หลักเกณฑ์การใช้ ตราสัญลักษณ์|หลักเกณฑ์การใช้ตราสัญลักษณ์/);
  assert.match(t, /ตั้งแต่ พ\.ศ\. 2565/);
  assert.match(t, /ประเภทและด้านของรางวัล/);
  assert.match(t, /ปีที่ได้รับรางวัล/);
  for (const n of ['อย. ควอลิตี้ อวอร์ด', 'อย. Quality Award', 'ThaiFDA Quality Award']) assert.ok(t.includes(n), n);
  assert.match(t, /ถูกต้อง/);
  assert.match(t, /ไม่ถูกต้อง/);
  assert.match(t, /ตัดสิทธิ์/);
  assert.match(t, /ดำเนินการตามกฎหมาย/);
  assert.match(t, /ภาพจำลอง/, 'บอกว่าตัวอย่างฉลากเป็นภาพจำลอง');
});

test('ปุ่มสมัคร: เปิดรับแล้วยังไม่เข้าระบบ = สมัคร · ปิดรับ = เข้าสู่ระบบ · เข้าระบบแล้ว = ใบสมัครของฉัน', () => {
  const B = bootB();
  B.window = { open: true };
  assert.match(text(about(B).render('about')), /สมัครรางวัลออนไลน์/);
  B.window = { open: false };
  assert.match(text(about(B).render('about')), /เข้าสู่ระบบ/);
  assert.match(text(about(B, { email: 'a@example.com' }).render('about')), /ใบสมัครของฉัน/);
});

test('ข้อความจากตั้งค่าถูก escape · ไม่มีประเภทรางวัลก็ไม่พัง', () => {
  const B = bootB();
  B.settings.awardYear = '<img src=x onerror=alert(1)>';
  B.awards = [{ code: 'X', title: '<script>bad()</script>', notice: '<b>n</b>' }];
  const html = about(B).render('about');
  assert.ok(!/<script>bad|<img src=x/.test(html), 'escape แล้ว');
  B.awards = [];
  assert.doesNotThrow(() => about(B).render('about'));
});

test('เมนู "เกี่ยวกับรางวัล" มี 3 ปลายทาง และปุ่มปัจจุบันมี aria-current', () => {
  const nav = about(bootB()).nav('emblem');
  assert.match(nav, /id="qa-trigger"[^>]*aria-controls="qa-links"[^>]*aria-expanded="false"/);
  assert.match(nav, /data-go="about"/);
  assert.match(nav, /data-scroll="awards"/);
  assert.match(nav, /data-go="emblem" aria-current="page"/);
});

test('เชื่อมกับแอป: include ไฟล์ใหม่ · หัวเว็บใช้เมนูกลุ่ม · render มีหน้า about/emblem', () => {
  const idx = read('src/index.html');
  assert.ok(idx.indexOf("include('js_about')") > idx.indexOf("include('js_landing')"), 'include หลัง js_landing');
  assert.ok(idx.indexOf("include('js_about')") < idx.indexOf('App.start()'));
  const core = read('src/js_core.html');
  assert.match(core, /About\.nav\(S\.view\)/);
  assert.ok(!/'<button data-scroll="awards">ประเภทรางวัล<\/button>'/.test(core), 'ปุ่มประเภทรางวัลย้ายเข้ากลุ่ม ไม่ซ้ำ');
  assert.match(core, /S\.view === 'about' \|\| S\.view === 'emblem'/);
  const g = makeGas();
  assert.ok(g.ctx.include('js_about').length > 1000, 'include ได้');
  for (const m of g.ctx.include('js_about').matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]));
});
