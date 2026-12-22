// ภาพสถานที่สำคัญของหน้าแรก (KBS-112): ฝังในหน้า ประดับเท่านั้น โหลดเฉพาะแอปผู้สมัคร และไม่ขยับเมื่อลดการเคลื่อนไหว
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { SHARED } from './staff-files.mjs';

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

const QA_SCENES = runInNewContext(read('src/landing_img.html').replace(/<!--[^]*?-->|<\/?script>/g, '') + '\n;QA_SCENES');

function renderLanding(open = true, scenes = QA_SCENES) {
  const App = {
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: () => '', medal: () => '<span class="medal-art"></span>', S: {},
    B: { settings: { heroTitle: 'อย. ควอลิตี้ อวอร์ด' }, window: { open }, awards: [], content: {}, criteriaPdf: {}, maxFileMb: 10, maxFiles: 100 }
  };
  const context = { App, window: { QA_SCENES: scenes }, document: { addEventListener() {} } };
  runInNewContext(read('src/js_history.html').replace(/<\/?script>/g, '') + '\n' + read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}

test('KBS-112 ภาพสถานที่สำคัญอยู่ใน Hero หัวส่วน และแถบเชิญชวน · ไม่เหลือลายเส้นเดิม', () => {
  const html = renderLanding();
  assert.deepEqual(Array.from(html.matchAll(/class="scene scene-(\w+)"/g), m => m[1]), ['hero', 'north', 'south', 'close']);
  assert.match(html, /<section class="hero"><picture class="scene scene-hero" aria-hidden="true"><source media="\(max-width: 767px\)" srcset="data:image\/webp/);
  assert.match(html, /id="awards"[^]*?scene-north[^]*?<h2>ประเภทรางวัล<\/h2>/);
  assert.match(html, /id="prepare"[^]*?scene-south[^]*?<h2>เอกสารที่ควรเตรียม<\/h2>/);
  assert.match(html, /<section class="cta-band"><picture class="scene scene-close"[^]*เริ่มสมัครรางวัล/);
  assert.match(renderLanding(false), /scene-close[^]*ติดตามใบสมัครของคุณ/);
  assert.doesNotMatch(read('src/js_landing.html') + css, /landing-art|art-trace|art-draw/);
  // โหลดไฟล์ภาพไม่ได้: หน้ายังครบ ไม่มีรูปแตก
  const bare = renderLanding(true, {});
  assert.doesNotMatch(bare, /<picture|<img/);
  assert.match(bare, /<h2>ประเภทรางวัล<\/h2>/);
});

test('KBS-112 ภาพเป็นของประดับ ฝังในหน้า ตรงกับต้นฉบับ ไม่เกิน 220 KB และระบบเจ้าหน้าที่ไม่ต้องโหลด', () => {
  const html = renderLanding();
  const scenes = Array.from(html.matchAll(/<picture[^]*?<\/picture>/g), m => m[0]);
  assert.equal(scenes.length, 4);
  for (const s of scenes) {
    assert.match(s, /^<picture class="scene [\w-]+" aria-hidden="true">/);
    assert.match(s, /<img src="data:image\/webp;base64,[^"]+" alt=""/);
    assert.doesNotMatch(s, /https?:/);
  }
  const files = { hero: 'hero', heroSmall: 'hero-small', north: 'north', south: 'south', close: 'close' };
  assert.deepEqual(Object.keys(QA_SCENES), Object.keys(files));
  for (const [key, file] of Object.entries(files)) {
    assert.equal(QA_SCENES[key], 'data:image/webp;base64,' + readFileSync(new URL('../assets/landing/' + file + '.webp', import.meta.url)).toString('base64'), file + ': รัน npm run assets');
  }
  const bytes = Buffer.byteLength(read('src/landing_img.html'));
  assert.ok(bytes < 220 * 1024, 'ภาพรวมกันไม่เกิน 220 KB (ตอนนี้ ' + bytes + ' ไบต์)');
  const index = read('src/index.html');
  assert.ok(index.indexOf("include('landing_img')") > 0 && index.indexOf("include('landing_img')") < index.indexOf("include('js_landing')"));
  assert.ok(!SHARED.includes('landing_img.html'));
});

test('KBS-112 ภาพใน Hero ปรากฏครั้งเดียวเมื่อไม่ได้ลดการเคลื่อนไหว · พิมพ์แล้วหัวส่วนอ่านได้', () => {
  const calm = Array.from(css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g), m => block(css, m.index)).join('');
  const uses = source => (source.match(/animation: scene-in/g) || []).length;
  assert.equal(uses(css), 1);
  assert.equal(uses(calm), 1);
  assert.match(css, /@keyframes scene-in \{ from \{ opacity: 0;/);
  const print = block(css, css.indexOf('@media print'));
  assert.match(print, /\.landing \.scene \{ display: none; \}/);
  assert.match(print, /\.banner-copy :is\(h2, p\) \{ color: var\(--body-text\); \}/);
  // แถบเชิญชวนของหน้ารู้จักรางวัลไม่มีภาพ จึงต้องไม่ได้ความสูงและพื้นของหน้าแรก
  assert.doesNotMatch(css, /(?<!\.landing )\.cta-band (\.wrap \{ min-height|\.scene)/);
});
