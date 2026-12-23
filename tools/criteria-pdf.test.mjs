// KBS-97: ไฟล์ PDF เกณฑ์ 4 ประเภท (ดู + ดาวน์โหลด) และเงื่อนไข Best of the best ต้องเคยได้รับรางวัลสถานประกอบการดีเด่นอย่างน้อย 3 ปี
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
/** ฟังก์ชันร่วมที่หน้าเว็บได้ก่อน js_landing (qaProfileSlots ฯลฯ — KBS-107) */
const SHARED = (() => { const g0 = makeGas(); g0.asOwner(() => g0.ctx.setup()); return g0.ctx.sharedJs_(); })();
function fresh() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  return g;
}
/** หน้าแรกจำค่าตั้งค่าไว้ชั่วครู่ (KBS-94) · เทสต์ล้างที่จำไว้เพื่อเห็นค่าที่เพิ่งแก้ */
const boot = (g) => {
  g.ctx.CacheService.getScriptCache().remove(g.ctx.BOOT_KEY);
  g.ctx.settingsCache_ = null;
  return g.ctx.bootData_('home');
};
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** วาดหน้าแรกจากข้อมูลที่เซิร์ฟเวอร์ส่งจริง */
function landing(B) {
  const App = { esc, icon: (n) => '<i data-i="' + n + '"></i>', B, S: {}, medal: () => '' };
  const context = { App, window: {}, document: { addEventListener() {} } };
  runInNewContext(SHARED + '\n' + read('src/js_history.html').replace(/<\/?script>/g, '') + '\n' + read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}

test('ตั้งค่ามีแถวลิงก์ PDF เกณฑ์ครบ 4 ประเภท (setup เติมให้ Sheet เดิม)', () => {
  const g = fresh();
  const keys = g.ctx.DEFAULT_SETTINGS.map((r) => r[0]);
  for (const k of ['criteriaPdfA', 'criteriaPdfB', 'criteriaPdfP', 'criteriaPdfE']) assert.ok(keys.includes(k), k);
  const st = g.sheets.get('ตั้งค่า');
  const col = st.rows.map((r) => r[0]);
  assert.ok(col.includes('criteriaPdfE'), 'แท็บตั้งค่ามีแถวใหม่');
});

test('ลิงก์ Google Drive แปลงเป็นลิงก์ดูและลิงก์ดาวน์โหลด · ไม่ใส่ = ไม่มีปุ่ม · ลิงก์ไม่ปลอดภัยถูกทิ้ง', () => {
  const g = fresh();
  assert.deepEqual(JSON.parse(JSON.stringify(boot(g).criteriaPdf)), {}, 'ยังไม่ใส่ลิงก์');
  g.setSetting('criteriaPdfA', 'https://drive.google.com/file/d/AbC_12-x/view?usp=sharing');
  g.setSetting('criteriaPdfB', 'https://drive.google.com/open?id=Best_99');
  g.setSetting('criteriaPdfP', 'https://www.fda.moph.go.th/qa/criteria-p.pdf');
  g.setSetting('criteriaPdfE', 'javascript:alert(1)');
  const pdf = JSON.parse(JSON.stringify(boot(g).criteriaPdf));
  assert.deepEqual(pdf.annual, { view: 'https://drive.google.com/file/d/AbC_12-x/view', download: 'https://drive.google.com/uc?export=download&id=AbC_12-x' });
  assert.deepEqual(pdf.best, { view: 'https://drive.google.com/file/d/Best_99/view', download: 'https://drive.google.com/uc?export=download&id=Best_99' });
  assert.deepEqual(pdf.product, { view: 'https://www.fda.moph.go.th/qa/criteria-p.pdf', download: 'https://www.fda.moph.go.th/qa/criteria-p.pdf' });
  assert.equal(pdf.export, undefined, 'ไม่ใช่ https ไม่แสดง');
});

test('หน้าแรก: การ์ดประเภทรางวัลและส่วนดาวน์โหลดมีปุ่มดูและดาวน์โหลด PDF เกณฑ์', () => {
  const g = fresh();
  assert.doesNotMatch(landing(boot(g)), /ดูเกณฑ์ฉบับเต็ม|เกณฑ์รางวัล \(PDF\)/, 'ไม่มีลิงก์ ไม่แสดงปุ่ม');
  g.setSetting('criteriaPdfA', 'https://drive.google.com/file/d/AAA/view');
  g.setSetting('criteriaPdfB', 'https://drive.google.com/file/d/BBB/view');
  g.setSetting('criteriaPdfP', 'https://drive.google.com/file/d/PPP/view');
  g.setSetting('criteriaPdfE', 'https://drive.google.com/file/d/EEE/view');
  const html = landing(boot(g));
  for (const id of ['AAA', 'BBB', 'PPP', 'EEE']) {
    assert.equal(html.split('href="https://drive.google.com/file/d/' + id + '/view"').length - 1, 2, 'ดู ' + id + ' ในการ์ดและส่วนดาวน์โหลด');
    assert.equal(html.split('href="https://drive.google.com/uc?export=download&amp;id=' + id + '"').length - 1, 2, 'ดาวน์โหลด ' + id);
  }
  assert.match(html, /ดูเกณฑ์ฉบับเต็ม \(PDF\)/);
  assert.match(html, /aria-label="ดาวน์โหลดเกณฑ์ประเภท B (PDF)"|aria-label="ดาวน์โหลด PDF เกณฑ์ประเภท B"/);
  assert.match(html, /<h3>เกณฑ์รางวัล \(PDF\)<\/h3>/, 'ส่วนดาวน์โหลดมีหัวข้อเกณฑ์');
});

test('Best of the best: เงื่อนไขเคยได้รับรางวัลสถานประกอบการดีเด่นอย่างน้อย 3 ปี แสดงเด่นในการ์ด (ประเภทอื่นไม่มี)', () => {
  const g = fresh();
  const B = boot(g);
  const best = B.awards.find((a) => a.id === 'best');
  assert.match(best.notice, /สถานประกอบการดีเด่น ประเภทผลิตภัณฑ์สุขภาพชุมชน/);
  assert.match(best.notice, /อย่างน้อย 3 ปี \(ครั้ง\)$/);
  assert.ok(B.awards.filter((a) => a.id !== 'best').every((a) => !a.notice), 'ประเภทอื่นไม่มีเงื่อนไขนี้');
  const html = landing(B);
  const notice = '<div class="notice amber award-notice" role="note">';
  assert.equal(html.split(notice).length - 1, 1, 'มีกล่องเงื่อนไขในการ์ด B เท่านั้น');
  assert.match(html.slice(html.indexOf(notice)), /^<div class="notice amber award-notice" role="note"><i data-i="alert-triangle"><\/i><strong>[^<]*อย่างน้อย 3 ปี[^<]*<\/strong><\/div>/);
});

test('ยื่นคำขอ Best of the best: popup แจ้งเงื่อนไขก่อนสร้างคำขอ (ประเภทอื่นถามแบบเดิม)', () => {
  const portal = read('src/js_portal.html');
  const core = read('src/js_core.html');
  assert.match(portal, /App\.ask\([^;]*aw\.notice/, 'ส่งเงื่อนไขของประเภทเข้า popup');
  assert.match(core, /function ask\(msg, okLabel, notice, danger\)/, 'popup รับข้อความเงื่อนไข');
  assert.match(core, /notice \? '<div class="notice amber modal-notice" role="note"[^']*' \+ (App\.)?icon\('alert-triangle'\)/);
  // การ์ดเลือกประเภทในหน้า "ใบสมัครของฉัน" ก็แสดงเงื่อนไข
  assert.match(portal, /a\.notice \? '<strong class="choose-notice">/);
});

test('KBS-146 หน้ายื่นสมัครใหม่: ลิงก์ดูและดาวน์โหลดเกณฑ์ของแต่ละประเภท อยู่นอกปุ่มสมัคร · ยังไม่ใส่ลิงก์ = ไม่แสดง', () => {
  const src = read('src/js_portal.html');
  const fn = src.slice(src.indexOf('function criteriaLinks('), src.indexOf('function chooser('));
  const pdf = { annual: { view: 'https://x.test/v?a=1&b=2', download: 'https://x.test/d' } };
  const links = runInNewContext('(' + fn.trim() + ')', { B: { criteriaPdf: pdf }, esc, App: { icon: () => '' } });
  const html = links({ id: 'annual', code: 'A' });
  assert.ok(html.includes('href="https://x.test/v?a=1&amp;b=2"') && html.includes('href="https://x.test/d"'), html);
  assert.equal(html.replace(/<[^>]+>/g, ''), 'ดูเกณฑ์ (PDF) ประเภท Aดาวน์โหลดเกณฑ์ ประเภท A');
  assert.equal(links({ id: 'best', code: 'B' }), '');
  assert.match(src, /'<\/button>' \+ criteriaLinks\(a\) \+ '<\/div>'/, 'ลิงก์ซ้อนในปุ่มไม่ได้');
});
