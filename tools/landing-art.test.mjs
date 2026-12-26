// ภาพเอกลักษณ์ไทยของหน้าแรก (KBS-112, KBS-119): ฝังในหน้า ประดับเท่านั้น โหลดเฉพาะแอปผู้สมัคร และไม่ขยับเมื่อลดการเคลื่อนไหว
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

function renderLanding(open = true, scenes = QA_SCENES, content = {}, settings = {}) {
  const App = {
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: () => '', medal: () => '<span class="medal-art"></span>', S: {},
    B: { settings: { heroTitle: 'อย. ควอลิตี้ อวอร์ด', ...settings }, window: { open }, awards: [], content, criteriaPdf: {}, maxFileMb: 10, maxFiles: 100 }
  };
  const context = { App, window: { QA_SCENES: scenes }, document: { addEventListener() {} } };
  runInNewContext(read('src/js_history.html').replace(/<\/?script>/g, '') + '\n' + read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}

test('KBS-119 แต่ละส่วนเล่าคนละเรื่อง ไม่ใช้ภาพซ้ำ: สถานที่ ผู้คน และประเพณีของแต่ละถิ่น กับของชิ้นเล็กข้างหัวข้อ', () => {
  const html = renderLanding(true, QA_SCENES, { schedule: [{ title: 'เปิดรับ' }], news: [{ title: 'ข่าว' }], faq: [{ title: 'ถาม', detail: 'ตอบ' }] });
  assert.deepEqual(Array.from(html.matchAll(/class="scene scene-(\w+)"/g), m => m[1]), ['hero', 'isan', 'shop', 'sukhothai']);
  assert.deepEqual(Array.from(html.matchAll(/class="spot spot-(\w+)"/g), m => m[1]), ['kite', 'junk', 'plane', 'fish']);
  const srcs = Array.from(html.matchAll(/(?:src|srcset)="(data:image\/webp;base64,[^"]+)"/g), m => m[1]);
  assert.equal(srcs.length, 9);
  assert.equal(new Set(srcs).size, 9, 'ห้ามมีภาพซ้ำในหน้าเดียว');
  assert.match(html, /<section class="hero"><picture class="scene scene-hero" aria-hidden="true"><source media="\(max-width: 767px\)" srcset="data:image\/webp/);
  assert.match(html, /id="awards"[^]*?scene-isan[^]*?<h2>ประเภทรางวัล<\/h2>/);
  assert.match(html, /id="prepare"[^]*?scene-shop[^]*?<h2>เอกสารที่ควรเตรียม<\/h2>/);
  assert.match(html, /<section class="cta-band"><picture class="scene scene-sukhothai"[^]*เริ่มสมัครรางวัล/);
  assert.match(html, /<h2>ขั้นตอนการสมัคร<\/h2><span class="spot spot-kite"/);
  assert.match(html, /<h2>คำถามที่พบบ่อย<\/h2><span class="spot spot-fish"/);
  assert.match(renderLanding(false), /scene-sukhothai[^]*ติดตามใบสมัครของคุณ/);
  assert.match(html, /<h2>กำหนดการ<\/h2><span class="spot spot-junk"/);
  assert.match(html, /<h2>ข่าวและประกาศ<\/h2><span class="spot spot-plane"/);
  assert.doesNotMatch(read('src/js_landing.html') + css, /landing-art|art-trace|art-draw/);
  // โหลดไฟล์ภาพไม่ได้: หน้ายังครบ ไม่มีรูปแตก
  const bare = renderLanding(true, {});
  assert.doesNotMatch(bare, /<picture|<img|class="spot/);
  assert.match(bare, /<h2>ประเภทรางวัล<\/h2>/);
});

test('KBS-145 ธีมประจำปีอยู่เฉพาะหน้าแรก: ชื่อธีมอังกฤษกับคำไทยมาจากค่าตั้งค่า ว่างไว้กลับไปใช้ข้อความรอง', () => {
  const config = read('src/Config.gs');
  assert.match(config, /\['heroTheme', 'Local to Global · จากชุมชนสู่สากล', /);
  assert.match(read('src/Settings.gs'), /'heroTagline', 'heroTheme', 'heroNote'/, 'publicSettings_ ต้องส่ง heroTheme ให้หน้าเว็บ');
  const themed = renderLanding(true, QA_SCENES, {}, { heroTheme: 'Local to Global · จากชุมชนสู่สากล', heroTagline: 'คุณภาพ ปลอดภัย ใส่ใจสังคม' });
  assert.match(themed, /<h1>อย\. ควอลิตี้ อวอร์ด<\/h1>(?:<p class="hero-note">[^<]*<\/p>)?<p class="hero-tag hero-theme"><span lang="en">Local to Global<\/span><span>จากชุมชนสู่สากล<\/span><\/p>/);
  assert.doesNotMatch(themed, /คุณภาพ ปลอดภัย ใส่ใจสังคม/, 'ธีมแทนข้อความรองบนหน้าแรก');
  // ไม่มีจุดกลาง: ทั้งข้อความเป็นคำไทย ไม่มีส่วนภาษาอังกฤษ · อักขระพิเศษถูก escape
  assert.match(renderLanding(true, QA_SCENES, {}, { heroTheme: 'ชุมชน <b>' }), /<p class="hero-tag hero-theme"><span>ชุมชน &lt;b&gt;<\/span><\/p>/);
  const plain = renderLanding(true, QA_SCENES, {}, { heroTheme: '', heroTagline: 'คุณภาพ ปลอดภัย ใส่ใจสังคม' });
  assert.match(plain, /<p class="hero-tag">คุณภาพ ปลอดภัย ใส่ใจสังคม<\/p>/);
  assert.doesNotMatch(plain + renderLanding(), /hero-theme/);
  // หน้าเข้าสู่ระบบไม่แสดงธีม · หน้าอื่นที่แสดง (KBS-147) ทดสอบใน tools/theme-pages.test.mjs
  for (const file of ['src/js_portal.html', 'src/js_core.html']) assert.doesNotMatch(read(file), /heroTheme|themeLine/, file);
  assert.match(css, /\.hero-theme \[lang="en"\] \{[^}]*font-family: var\(--font-display\)/);
  assert.match(css, /\.hero-theme \[lang="en"\] \+ span \{[^}]*color: var\(--inverse-text\)/, 'คำไทยอยู่บนพื้นกรมท่าด้วยสีตัวอักษรกลับด้าน');
});

test('KBS-185 ชื่อบนแบนเนอร์เรียงตามลำดับ: ThaiFDA Quality Award Community Health Products → ชื่อไทย → คำอธิบาย → ธีม', () => {
  const note = 'รางวัลสำหรับผู้ประกอบการผลิตภัณฑ์สุขภาพชุมชน ประจำปี พ.ศ. 2570';
  const hero = (settings) => renderLanding(true, QA_SCENES, {}, { awardYear: '2570', heroTheme: 'Local to Global · จากชุมชนสู่สากล', ...settings }).match(/<div class="hero-copy">[^]*?<div class="hero-actions">/)[0];
  const text = hero({ heroNote: note }).replace(/<svg[^]*?<\/svg>/g, '').replace(/<\/(div|h1|p)>/g, '|').replace(/<[^>]+>/g, '');
  assert.match(text, new RegExp('ThaiFDA Quality Award Community Health Products\\|อย\\. ควอลิตี้ อวอร์ด\\|' + note + '\\|Local to Global ?จากชุมชนสู่สากล\\|'));
  assert.match(hero({ heroNote: note }), /<div class="hero-title" lang="en">/);
  assert.doesNotMatch(read('src/js_landing.html'), /ORYOR/i);
  // ปีไม่แสดงซ้ำเมื่ออยู่ในคำอธิบายแล้ว · คำอธิบายที่ไม่มีปียังแสดงปีแถวบน
  assert.equal(hero({ heroNote: note }).split('2570').length - 1, 1);
  assert.match(hero({ heroNote: 'รางวัลผลิตภัณฑ์สุขภาพชุมชน' }), /<div class="hero-meta"><span>ประจำปี พ\.ศ\. 2570<\/span>/);
});

test('KBS-119 ภาพเป็นของประดับ ฝังในหน้า ตรงกับต้นฉบับ ไม่เกิน 500 KB และระบบเจ้าหน้าที่ไม่ต้องโหลด', () => {
  const html = renderLanding();
  const art = Array.from(html.matchAll(/<picture[^]*?<\/picture>|<span class="spot[^]*?<\/span>/g), m => m[0]);
  assert.equal(art.length, 5, 'ฉาก 4 ภาพ + ว่าว (กำหนดการ ข่าว คำถาม ไม่มีเนื้อหาในเทสต์นี้)');
  for (const a of art) {
    assert.match(a, /^<(picture|span) class="[\w -]+" aria-hidden="true">/);
    assert.match(a, /<img src="data:image\/webp;base64,[^"]+" alt=""/);
    assert.doesNotMatch(a, /https?:/);
  }
  const files = { hero: 'trade', heroSmall: 'trade-small', isan: 'isan', shop: 'shop', sukhothai: 'sukhothai', voyage: 'voyage', pier: 'pier', workshop: 'workshop', arrival: 'arrival', kite: 'kite', junk: 'junk', plane: 'plane', fish: 'fish' };
  assert.deepEqual(Object.keys(QA_SCENES), Object.keys(files));
  for (const [key, file] of Object.entries(files)) {
    assert.equal(QA_SCENES[key], 'data:image/webp;base64,' + readFileSync(new URL('../assets/landing/' + file + '.webp', import.meta.url)).toString('base64'), file + ': รัน npm run assets');
  }
  const bytes = Buffer.byteLength(read('src/landing_img.html'));
  // KBS-147: เพดานขึ้นจาก 380 เป็น 500 KB เพราะหน้าอื่นสี่จุดมีภาพของตัวเอง ไม่ตัดส่วนจากภาพเปิด
  assert.ok(bytes < 500 * 1024, 'ภาพรวมกันไม่เกิน 500 KB (ตอนนี้ ' + bytes + ' ไบต์)');
  const index = read('src/index.html');
  assert.ok(index.indexOf("include('landing_img')") > 0 && index.indexOf("include('landing_img')") < index.indexOf("include('js_landing')"));
  assert.ok(!SHARED.includes('landing_img.html'));
});

test('KBS-119 ของชิ้นเล็กไหวครั้งเดียวแล้วนิ่ง เฉพาะเมื่อไม่ได้ลดการเคลื่อนไหว', () => {
  const calm = Array.from(css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g), m => block(css, m.index)).join('');
  const uses = source => (source.match(/animation: (sway|ring)/g) || []).length;
  assert.equal(uses(css), 2);
  assert.equal(uses(calm), 2);
  assert.match(calm, /\.spot\.shown img \{ animation: sway [^;]*backwards; \}/);
  assert.doesNotMatch(css, /animation: (sway|ring)[^;]*infinite/);
  assert.match(read('src/js_landing.html'), /'\.section-side > h2', '\.section-side > \.spot'/, 'ปรากฏพร้อมหัวข้อเมื่อเลื่อนถึง');
});

test('KBS-112 ภาพใน Hero ปรากฏครั้งเดียวเมื่อไม่ได้ลดการเคลื่อนไหว · พิมพ์แล้วหัวส่วนอ่านได้', () => {
  const calm = Array.from(css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g), m => block(css, m.index)).join('');
  const uses = source => (source.match(/animation: scene-in/g) || []).length;
  assert.equal(uses(css), 1);
  assert.equal(uses(calm), 1);
  assert.match(css, /@keyframes scene-in \{ from \{ opacity: 0;/);
  const print = block(css, css.indexOf('@media print'));
  assert.match(print, /\.landing :is\(\.scene, \.spot\) \{ display: none; \}/);
  assert.match(print, /\.banner-copy :is\(h2, p\) \{ color: var\(--body-text\); \}/);
  // แถบเชิญชวนของหน้ารู้จักรางวัลไม่มีภาพ จึงต้องไม่ได้ความสูงและพื้นของหน้าแรก
  assert.doesNotMatch(css, /(?<!\.landing )\.cta-band (\.wrap \{ min-height|\.scene)/);
});
