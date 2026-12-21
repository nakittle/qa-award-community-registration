// ภาพประกอบลายเส้นของหน้าแรก (KBS-108): SVG วาดเอง ประดับเท่านั้น ลากเส้นครั้งเดียว และไม่ขยับเมื่อลดการเคลื่อนไหว
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const css = read('src/css.html').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (source, at) => { // เนื้อในวงเล็บปีกกาที่เปิดหลังตำแหน่ง at
  const open = source.indexOf('{', at);
  for (let i = open, depth = 0; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error('วงเล็บปีกกาไม่ครบ');
};

function renderLanding(open = true) {
  const App = {
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: () => '', medal: () => '<span class="medal-art"></span>', S: {},
    B: { settings: { heroTitle: 'อย. ควอลิตี้ อวอร์ด' }, window: { open }, awards: [], content: {}, criteriaPdf: {}, maxFileMb: 10, maxFiles: 100 }
  };
  const context = { App, window: {}, document: {} };
  runInNewContext(read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}

test('KBS-108 หน้าแรกมีภาพประกอบ 4 ภาพร้อยเรียงตามเนื้อหา: ชุมชน → ผลิตภัณฑ์ → โรงผลิต → พิธีมอบรางวัล', () => {
  const html = renderLanding();
  const order = Array.from(html.matchAll(/class="landing-art art-(\w+)"/g), m => m[1]);
  assert.deepEqual(order, ['village', 'products', 'workshop', 'ceremony']);
  assert.match(html, /<section class="hero"><div class="landing-art art-village">/, 'ทิวเขาอยู่ใน Hero');
  assert.match(html, /id="awards"[^]*?<div class="section-head">[^]*?<h2>ประเภทรางวัล<\/h2>[^]*?art-products/);
  assert.match(html, /id="prepare"[^]*?<div class="section-head"><h2>เอกสารที่ควรเตรียม<\/h2><div class="landing-art art-workshop">/);
  assert.match(html, /<div class="cta-copy"><div class="landing-art art-ceremony">/);
  // ปิดรับสมัครแล้วก็ยังคงภาพเดิม ข้อความแถบท้ายเปลี่ยนตามสถานะ
  assert.match(renderLanding(false), /art-ceremony[^]*ติดตามคำขอของคุณ/);
});

test('KBS-108 ภาพประกอบเป็นของประดับ: ซ่อนจากโปรแกรมอ่านจอ ไม่มีภาพภายนอก และไม่หนักหน้า', () => {
  const html = renderLanding();
  const arts = Array.from(html.matchAll(/<div class="landing-art[^]*?<\/svg><\/div>/g), m => m[0]);
  assert.equal(arts.length, 4);
  for (const art of arts) {
    assert.match(art, /<svg viewBox="[\d ]+"[^>]* aria-hidden="true" focusable="false">/);
    assert.doesNotMatch(art, /<(img|image|use|foreignObject|text)\b|href=|url\(|https?:|data:/i, 'วาดด้วยเส้นเท่านั้น ไม่ดึงไฟล์หรือข้อความ');
    assert.match(art, /class="art-trace" pathLength="1"/, 'มีเส้นหลักที่ลากตามเมื่อปรากฏ');
  }
  const bytes = Buffer.byteLength(arts.join(''));
  assert.ok(bytes < 10 * 1024, 'ภาพรวมกันไม่เกิน 10 KB (ตอนนี้ ' + bytes + ' ไบต์)');
  // ภาพในโรงผลิตและข้างหัวข้อปรากฏพร้อมเนื้อหาเมื่อเลื่อนถึง (KBS-92)
  assert.match(read('src/js_landing.html'), /'\.section-head > \.landing-art'\]/);
});

test('KBS-108 เส้นลากเฉพาะเมื่อไม่ได้ลดการเคลื่อนไหว · ค่าเริ่มต้นเห็นภาพครบ', () => {
  const at = css.indexOf(':is(.hero > .art-village, .landing .reveal.shown) .art-trace');
  assert.ok(at > 0, 'ต้องมีกฎลากเส้น');
  const calm = Array.from(css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g), m => [m.index, block(css, m.index)]);
  assert.ok(calm.some(([start, body]) => at > start && body.includes('.art-trace')), 'กฎลากเส้นอยู่ใน prefers-reduced-motion: no-preference');
  assert.match(css, /@keyframes art-draw \{ from \{ stroke-dashoffset: 1; \} \}/, 'สถานะยังไม่ลากอยู่ใน keyframe from เท่านั้น');
  const outside = css.replace(/@keyframes [\w-]+ \{[^\n]*\n/g, '');
  const dash = Array.from(outside.matchAll(/stroke-dash(array|offset)/g), m => m.index);
  assert.ok(dash.every(i => calm.some(([start, body]) => i > start && i < start + body.length + 40)), 'stroke-dash* ใช้ได้เฉพาะในกฎลากเส้น');
  assert.match(css, /\.art-trace \{\s*stroke-dasharray: 1; animation: art-draw [^;]*backwards;/, 'ไม่วนซ้ำ และเล่นครั้งเดียว');
});
