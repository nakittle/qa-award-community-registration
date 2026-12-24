// ธีมประจำปีนอกภาพเปิด (KBS-147): แต่ละจุดมีภาพของตัวเอง คำธีมอยู่เฉพาะหน้าที่กำหนด และตำแหน่งช่องกรอกไม่ขยับ
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const css = read('src/css.html').replace(/\/\*[\s\S]*?\*\//g, '');
const js = name => read('src/' + name + '.html').replace(/<\/?script>/g, '');
const QA_SCENES = runInNewContext(read('src/landing_img.html').replace(/<!--[^]*?-->|<\/?script>/g, '') + '\n;QA_SCENES');
const THEME = 'Local to Global · จากชุมชนสู่สากล';
const LINE = '<p class="theme-line"><span lang="en">Local to Global</span><span>จากชุมชนสู่สากล</span></p>';

function pages(settings = {}, content = {}, scenes = QA_SCENES) {
  const noop = () => {};
  const App = {
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: () => '', medal: () => '<span class="medal-art"></span>', S: {},
    B: { settings: { heroTitle: 'อย. ควอลิตี้ อวอร์ด', heroTagline: 'คุณภาพ ปลอดภัย ใส่ใจสังคม', ...settings }, window: { open: true }, awards: [], content, criteriaPdf: {}, maxFileMb: 10, maxFiles: 100 }
  };
  const window = { QA_SCENES: scenes, QA_IMG: {}, matchMedia: () => ({ matches: false, addEventListener: noop }) };
  const context = { App, window, document: { addEventListener: noop } };
  runInNewContext(js('js_history') + '\n' + js('js_landing') + '\n' + js('js_about') + '\n;globalThis.Landing = Landing; globalThis.About = About;', context);
  return { landing: context.Landing.render(), about: context.About.render('about'), emblem: context.About.render('emblem'), Landing: context.Landing };
}

test('KBS-147 แต่ละจุดมีภาพของตัวเอง ไม่นำภาพเดียวกันไปใช้สองที่ · หน้าแรกผสมภาพเดิมกับภาพใหม่', () => {
  const source = ['js_landing', 'js_about', 'js_portal', 'js_form'].map(js).join('\n');
  const used = Array.from(source.matchAll(/(?:scene|banner)\('(\w+)'/g), m => m[1]);
  assert.deepEqual(used.slice().sort(), ['arrival', 'hero', 'isan', 'pier', 'shop', 'sukhothai', 'voyage', 'workshop']);
  assert.equal(new Set(used).size, used.length, 'ภาพหนึ่งภาพใช้ได้จุดเดียว');
  const big = Object.keys(QA_SCENES).filter(k => !['kite', 'junk', 'plane', 'fish'].includes(k));
  assert.deepEqual(big, ['hero', 'heroSmall', 'isan', 'shop', 'sukhothai', 'voyage', 'pier', 'workshop', 'arrival']);
  assert.equal(new Set(big.map(k => QA_SCENES[k])).size, big.length, 'ไฟล์ภาพไม่ซ้ำกัน');
  // ภาพเดิมสองจุด (ประเภทรางวัล แถบเชิญชวน) อยู่ร่วมกับภาพร้านปลายทางของชุดใหม่ที่หัวส่วนเอกสาร · ภาพที่เลิกใช้ไม่ฝังในหน้า
  assert.match(source, /banner\('isan', 'ประเภทรางวัล'/);
  assert.match(source, /banner\('shop', 'เอกสารที่ควรเตรียม'/);
  assert.match(source, /'<section class="cta-band">' \+ scene\('sukhothai'\)/);
  assert.doesNotMatch(source + css, /ayutthaya|market|scene-prepare|lantern|gong/);
  // ของชิ้นเล็ก: ของท้องถิ่นสองชิ้นเดิม คู่กับของที่เดินทางไกลสองชิ้นใหม่
  assert.deepEqual(Array.from(source.matchAll(/side\('[^']+', '(\w+)'\)/g), m => m[1]), ['kite', 'junk', 'plane', 'fish']);
  // ห้ามตัดส่วนจากภาพเปิดด้วย CSS: ภาพเปิดอยู่ใน .hero ที่เดียว
  assert.equal((source.match(/scene\('hero'/g) || []).length, 1);
  assert.doesNotMatch(css, /\.still\b/);
});

test('KBS-147 หน้าแรก: คำธีมเหนือปุ่มท้ายหน้า แถบวัตถุประสงค์ก่อนข่าว และกำหนดการเป็นเส้นทาง', () => {
  const themed = pages({ heroTheme: THEME }, { schedule: [{ title: 'เปิดรับ' }, { title: 'ประกาศผล' }], news: [{ title: 'ข่าว' }] }).landing;
  assert.match(themed, new RegExp('<section class="cta-band"><picture class="scene scene-sukhothai"[^]*?<div class="wrap"><div>' + LINE.replace(/[/]/g, '\\/') + '<h2>เริ่มสมัครรางวัล</h2>'));
  assert.match(themed, /id="prepare"[^]*<aside class="theme-note" aria-labelledby="theme-note-title"><div><h2 id="theme-note-title">พัฒนาชุมชนสู่สากล<\/h2><p>ร่วมพัฒนาชุมชน สังคม และเศรษฐกิจฐานราก พร้อมยกระดับอุตสาหกรรมผลิตภัณฑ์สุขภาพไทยสู่สากล<\/p><\/div><button class="btn btn-ghost" data-go="about">รู้จัก อย\. ควอลิตี้ อวอร์ด<\/button><\/aside>[^]*id="news"/);
  // มีแบนเนอร์ประชาสัมพันธ์: แถบวัตถุประสงค์หลีกทางให้ · ไม่ใช้ธีม: ไม่มีทั้งแถบและคำธีม
  assert.doesNotMatch(pages({ heroTheme: THEME }, { banners: [{ link: 'https://example.com/a.png' }] }).landing, /theme-note/);
  const plain = pages().landing;
  assert.doesNotMatch(plain, /theme-note|theme-line|hero-theme/);
  assert.match(plain, /<div class="wrap"><div><h2>เริ่มสมัครรางวัล<\/h2>/);
  assert.match(css, /\.landing \.timeline \.when::before \{[^}]*border-radius: var\(--radius-circle\); background: var\(--accent-bg\)/);
  assert.match(css, /\.landing \.timeline > \.tl:last-child:not\(:only-child\) \.when::before \{ background: var\(--surface-bg\)/, 'จุดสุดท้ายเป็นวงโปร่ง');
  assert.match(css, /\.landing \.timeline > \.tl:only-child::before \{ content: none; \}/);
  assert.match(read('src/js_landing.html'), /'\.prep > \*', '\.theme-note', '\.news-item'/, 'แถบวัตถุประสงค์ปรากฏเมื่อเลื่อนถึงเหมือนส่วนอื่น');
});

test('KBS-147 หน้ารู้จักรางวัล: ข้อ 5 เป็นแถบเต็มกว้างพร้อมคำธีมและภาพ ข้อความวัตถุประสงค์คงเดิม', () => {
  const themed = pages({ heroTheme: THEME });
  assert.match(themed.about, /<ol role="list" class="qa-goals qa-goals-theme">/);
  assert.equal((themed.about.match(/<li(?: class="qa-goal-theme")?><div/g) || []).length, 5);
  assert.match(themed.about, new RegExp('<li class="qa-goal-theme"><div class="qa-goal-copy"><div aria-hidden="true"><span class="tnum">05</span></div><h3>พัฒนาชุมชนสู่สากล</h3>' +
    '<p>ร่วมพัฒนาชุมชน สังคม และเศรษฐกิจฐานราก พร้อมยกระดับอุตสาหกรรมผลิตภัณฑ์สุขภาพไทยสู่สากล</p>' + LINE.replace(/[/]/g, '\\/') +
    '</div><picture class="scene scene-voyage" aria-hidden="true"><img src="data:image/webp;base64,[^"]+" alt="" draggable="false"></picture></li>'));
  assert.doesNotMatch(themed.emblem, /theme-line|class="scene/, 'หน้าหลักเกณฑ์การใช้ตราไม่เปลี่ยน');
  const plain = pages().about;
  assert.match(plain, /<ol role="list" class="qa-goals">/);
  assert.doesNotMatch(plain, /qa-goal-theme|theme-line|class="scene/);
  assert.match(plain, /<span class="tnum">05<\/span><\/div><h3>พัฒนาชุมชนสู่สากล<\/h3>/);
  // โหลดไฟล์ภาพไม่ได้: แถบยังครบ ไม่มีรูปแตก
  assert.match(pages({ heroTheme: THEME }, {}, {}).about, /<li class="qa-goal-theme"><div class="qa-goal-copy">[^]*?<\/p><\/div><\/li>/);
  assert.match(css, /\.qa-info \.qa-goals-theme \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); \}/);
});

test('KBS-147 หน้าเข้าสู่ระบบใช้คำขวัญเดิม ไม่ใช้คำธีม ภาพอยู่เฉพาะจอกว้างและไม่เพิ่มความสูงของการ์ด', () => {
  const portal = read('src/js_portal.html');
  assert.match(portal, /'<div><strong>' \+ esc\(B\.settings\.heroTitle\) \+ '<\/strong><p>' \+ esc\(B\.settings\.heroTagline\) \+ '<\/p><\/div>' \+ Landing\.scene\('pier'\) \+ '<\/div>'/);
  assert.doesNotMatch(portal, /themeLine|heroTheme/);
  const narrow = Array.from(css.matchAll(/@media \(max-width: 767px\) \{/g), m => css.slice(m.index, css.indexOf('\n  }', m.index))).join('');
  assert.match(narrow, /\.login-art \.scene, \.empty-start \.scene \{ display: none; \}/);
  assert.match(narrow, /\.login-art::after \{ content: ""; position: absolute; inset: auto 0 0; height: 2px; background: var\(--accent-bg\); \}/);
  // ภาพลอยอยู่หลังเนื้อหา (.scene เป็น position: absolute) และแผงซ้ายเตี้ยลงเมื่อมีภาพ การ์ดจึงสูงเท่าเดิม
  assert.match(css, /\.scene \{ position: absolute; inset: 0; pointer-events: none; \}/);
  assert.match(css, /\.login-art:has\(\.scene\) \{ justify-content: flex-start; gap: var\(--space-5\); padding-block: var\(--space-7\) 0; background: var\(--inverse-bg\); \}/);
  assert.match(css, /\.login-art:has\(\.scene\) \.medal-art \{ max-width: 11rem; \}/);
});

test('KBS-147 ใบสมัครของฉันและหน้าส่งสำเร็จ: ข้อความเดิม ภาพเป็นของประดับ และคำธีมอยู่เฉพาะหน้าส่งสำเร็จ', () => {
  const portal = read('src/js_portal.html'), form = read('src/js_form.html');
  assert.match(portal, /'<div class="empty-state empty-start">' \+ Landing\.scene\('workshop'\) \+ App\.icon\('file-text', 32\) \+ '<h2>ยังไม่มีใบสมัครในอีเมลนี้<\/h2>'/);
  assert.match(form, /var arrived = summaryStep \? '<aside class="arrived-art" aria-hidden="true">' \+ Landing\.themeLine\('theme-line'\) \+ Landing\.scene\('arrival'\) \+ '<\/aside>' : '';/);
  assert.equal((form.match(/themeLine/g) || []).length, 1, 'ฟอร์มแสดงคำธีมที่เดียวคือหลังส่งสำเร็จ');
  assert.match(form, /return \(summaryStep \? '<div class="arrived">' : ''\) \+\s*'<section class="card application-tracking'/);
  assert.match(form, /docBanner\(\) \+\s*\(summaryStep && !done \? nextSteps\(\) : ''\) \+ '<\/section>' \+\s*\(summaryStep \? arrived \+ '<\/div>' : ''\);/);
  // ไม่ใช้ธีมและโหลดภาพไม่ได้: แผงว่างจึงซ่อน การ์ดกลับเป็นเต็มกว้าง
  assert.match(css, /\.arrived-art:empty \{ display: none; \}/);
  assert.match(css, /\.arrived:not\(:has\(\.arrived-art:empty\)\) \{ display: grid;/);
  assert.match(css, /\.tracking-timeline > li\.done:not\(:last-child\)::before \{ background: var\(--accent-bg\); \}/);
});

test('KBS-147 ขีดทองข้างชื่อหน้าลอยทางซ้าย ไม่กินพื้นที่ ทั้งแอปผู้สมัครและระบบเจ้าหน้าที่ · ระบบเจ้าหน้าที่ไม่มีคำธีมและภาพ', () => {
  const mark = /h1::before \{\s*content: ""; position: absolute; left: calc\(-1 \* var\(--space-3\)\); top: \.2em; width: 3px; height: 1em;\s*background: var\(--accent-bg\); pointer-events: none;\s*\}/;
  assert.match(css, new RegExp(':is\\(\\.app-header-main, \\.qa-intro\\) ' + mark.source));
  const staffCss = read('staff/s_css.html').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(staffCss, new RegExp('\\.s-head ' + mark.source));
  for (const file of ['s_css', 's_core', 's_intake', 's_progress', 's_review', 's_score']) {
    assert.doesNotMatch(read('staff/' + file + '.html'), /theme-line|heroTheme|QA_SCENES|class="scene/, file);
  }
});

test('KBS-147 พิมพ์: ซ่อนภาพและคำธีม แถบกรมท่ากลับเป็นพื้นขาวตัวอักษรเข้ม', () => {
  const print = Array.from(css.matchAll(/@media print \{/g), m => css.slice(m.index, css.indexOf('\n  }', m.index))).join('');
  assert.match(print, /\.scene, \.theme-line, \.arrived-art, \.theme-note \.btn \{ display: none !important; \}/);
  assert.match(print, /\.theme-note, \.qa-goals \.qa-goal-theme, \.qa-goal-theme \*, \.dashboard \.empty-start, \.empty-start \* \{ background: var\(--surface-bg\); color: var\(--body-text\); \}/);
});
