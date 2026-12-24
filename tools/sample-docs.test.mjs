// KBS-152: ตัวอย่างเอกสารให้ผู้สมัครเปิดดู ที่ช่องแนบของข้อนั้นและหน้าแรก
// (เอกสารยืนยันประเภทผู้ประกอบการเศรษฐกิจฐานราก · แบบตรวจประเมินสถานที่ผลิต)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeGas } from './gas-fake.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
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
  return JSON.parse(JSON.stringify(g.ctx.bootData_('home')));
};
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function landing(B) {
  const App = { esc, icon: (n) => '<i data-i="' + n + '"></i>', B, S: {}, medal: () => '' };
  const context = { App, window: {}, document: { addEventListener() {} } };
  runInNewContext(SHARED + '\n' + read('src/js_history.html').replace(/<\/?script>/g, '') + '\n' + read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
  return context.Landing.render();
}
const ECON = 'https://drive.google.com/file/d/1vF6q-q-kePwPL-4eDpdOftXYExMnxQSe/view';
const SITE = 'https://drive.google.com/drive/folders/1pLEuusQJ0bxJ4jSJoU3KULwMlDhxD7c-';

test('ตั้งค่ามีแถวลิงก์ตัวอย่างเอกสาร 2 แถว พร้อมค่าเริ่มต้น (setup เติมให้ Sheet เดิม)', () => {
  const g = fresh();
  const def = Object.fromEntries(g.ctx.DEFAULT_SETTINGS.map((r) => [r[0], r[1]]));
  assert.equal(def.sampleDocEcon, ECON);
  assert.equal(def.sampleDocSite, SITE);
  const col = g.sheets.get('ตั้งค่า').rows.map((r) => r[0]);
  assert.ok(col.includes('sampleDocEcon') && col.includes('sampleDocSite'), 'แท็บตั้งค่ามีแถวใหม่');
  for (const kind of Object.keys(g.ctx.QA_SAMPLE_DOCS)) assert.ok(def[g.ctx.QA_SAMPLE_DOCS[kind].setting] !== undefined, 'มีแถวตั้งค่าของ ' + kind);
});

test('ข้อมูลเปิดหน้า: ไฟล์ใช้หน้าดูไฟล์ โฟลเดอร์ใช้ลิงก์เดิม · เว้นว่างหรือไม่ใช่ https = ไม่แสดง', () => {
  const g = fresh();
  const docs = boot(g).sampleDocs;
  assert.deepEqual(Object.keys(docs), ['econ', 'site']);
  assert.deepEqual({ url: docs.econ.url, folder: docs.econ.folder }, { url: ECON, folder: false });
  assert.deepEqual({ url: docs.site.url, folder: docs.site.folder }, { url: SITE, folder: true });
  assert.match(docs.econ.title, /^ตัวอย่างเอกสารยืนยันประเภทผู้ประกอบการเศรษฐกิจฐานราก$/);
  assert.match(docs.site.title, /^ตัวอย่างแบบตรวจประเมินสถานที่ผลิต$/);
  g.setSetting('sampleDocEcon', 'https://drive.google.com/open?id=New_1&usp=sharing');
  g.setSetting('sampleDocSite', '');
  let again = boot(g).sampleDocs;
  assert.equal(again.econ.url, 'https://drive.google.com/file/d/New_1/view', 'ลิงก์ไฟล์แบบอื่นแปลงเป็นหน้าดูไฟล์');
  assert.equal(again.site, undefined, 'เว้นว่าง = ไม่แสดง');
  g.setSetting('sampleDocEcon', 'javascript:alert(1)');
  g.setSetting('sampleDocSite', 'http://example.com/a.pdf');
  again = boot(g).sampleDocs;
  assert.deepEqual(again, {}, 'ลิงก์ที่ไม่ใช่ https ถูกทิ้ง');
});

test('ทุกประเภทรางวัลมีช่องแนบที่ผูกตัวอย่างครบ 2 ชนิด ชนิดละ 1 ช่อง', () => {
  const g = fresh();
  const want = { annual: { econ: '1.1a', site: '1.2c' }, best: { econ: '1a', site: '4b' }, product: { econ: '3.1a', site: '1.2a' }, export: { econ: '3.1a', site: '1.2a' } };
  for (const a of boot(g).awards) {
    const got = {};
    for (const s of a.sections) for (const it of s.items) for (const f of it.files || []) {
      if (!f.sample) continue;
      assert.ok(g.ctx.QA_SAMPLE_DOCS[f.sample], 'ชนิดตัวอย่างที่ไม่รู้จัก: ' + f.sample);
      assert.equal(got[f.sample], undefined, a.code + ' มีช่อง ' + f.sample + ' ซ้ำ');
      got[f.sample] = f.key;
    }
    assert.deepEqual(got, want[a.id], 'ประเภท ' + a.code);
  }
});

test('หน้าแรก: หัวข้อ "ตัวอย่างเอกสาร" มีลิงก์ครบ และหายไปเมื่อไม่มีลิงก์', () => {
  const g = fresh();
  const html = landing(boot(g));
  assert.match(html, /<h3>ตัวอย่างเอกสาร<\/h3>/);
  assert.equal(html.split('href="' + ECON + '"').length - 1, 1);
  assert.equal(html.split('href="' + SITE + '"').length - 1, 1);
  assert.match(html, /aria-label="เปิดดูตัวอย่างแบบตรวจประเมินสถานที่ผลิต \(เปิดแท็บใหม่\)"/);
  assert.ok(html.indexOf('<h3>ตัวอย่างเอกสาร</h3>') > html.indexOf('id="prepare"'), 'อยู่ในส่วนเอกสารที่ควรเตรียม');
  // ลำดับคงที่แม้คีย์มาสลับกัน (google.script.run ไม่รักษาลำดับคีย์ — KBS-157)
  const B = boot(g);
  B.sampleDocs = { site: B.sampleDocs.site, econ: B.sampleDocs.econ };
  const swapped = landing(B);
  assert.ok(swapped.indexOf('data-sample="econ"') > 0 && swapped.indexOf('data-sample="econ"') < swapped.indexOf('data-sample="site"'), 'ข้อ 1.1 ต้องอยู่ก่อนแบบตรวจสถานที่ผลิต');
  g.setSetting('sampleDocEcon', '');
  g.setSetting('sampleDocSite', '');
  assert.doesNotMatch(landing(boot(g)), /<h3>ตัวอย่างเอกสาร<\/h3>/);
});

test('ฟอร์ม: ช่องแนบที่มีตัวอย่างแสดงลิงก์เฉพาะตอนที่ยังแนบไฟล์ได้', () => {
  const src = read('src/js_form.html');
  assert.match(src, /\(canUp \? sampleHtml\(slot\) : ''\)/, 'ใบที่ส่งแล้วและไม่ถูกขอเอกสาร ไม่ต้องเห็นลิงก์ตัวอย่าง');
  assert.match(src, /function sampleHtml\(slot\) \{\s+var doc = slot\.sample && \(B\.sampleDocs \|\| \{\}\)\[slot\.sample\];\s+if \(!doc\) return '';/);
  assert.match(src, /rel="noopener noreferrer" data-sample="/);
});
