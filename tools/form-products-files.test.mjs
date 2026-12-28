// KBS-139: ใบสมัครชุดปรับ 23 ธ.ค. 2569 — 3 ผลิตภัณฑ์หลัก · ช่องแนบรายผลิตภัณฑ์ · เลือกแล้วมีคะแนนต้องแนบไฟล์
// ประวัติ/โลโก้/ภาพอยู่ในข้อเกณฑ์ (A 4.1 · P 3.5 · E 3.10) เหลือ B ที่แนบขั้นแรก · Google จำลอง ไม่แตะข้อมูลจริง
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });
const PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const REF = Date.UTC(2027, 0, 15);
const AP = { productType: 'food', name: 'วิสาหกิจชุมชนทดสอบ', chairman: 'นายก', address: '1 ม.1', province: 'นนทบุรี', siteLicense: '12-1-1',
  establishedDate: '2010-01-01', productName: 'น้ำพริกเผา', productRegNo: '12-1-1-1', coordinator: 'นางข', phone: '0811111111' };
const ORDER = ['annual', 'best', 'product', 'export'];

const G = makeGas();
G.asOwner(() => G.ctx.setup());
const C = G.ctx;
const item = (key, id) => C.QA_AWARDS[key].sections.flatMap((s) => [...s.items]).find((x) => x.id === id);
const allItems = (key) => C.QA_AWARDS[key].sections.flatMap((s) => [...s.items]);
const ctxOf = (ap) => ({ productType: ap.productType, herbForm: ap.herbForm, applicant: ap, refMs: REF });
/** ช่องแนบไฟล์ของข้อตามคำตอบ → {key: {show, must, label}} */
function slots(key, id, ans, ap = AP, files = {}) {
  const it = item(key, id);
  const res = it.type === 'gate' ? null : C.qaItemResult(it, ans, ctxOf(ap), C.QA_LEVEL_PCT);
  return Object.fromEntries(plain(C.qaItemSlots(it, { applicant: ap, answers: { [id]: ans }, files }, res)).map((s) => [s.key, s]));
}
const must = (o) => Object.values(o).filter((s) => s.must).map((s) => s.key);
const shown = (o) => Object.values(o).filter((s) => s.show).map((s) => s.key);

/* ---------- ข้อมูลผู้สมัคร ---------- */

test('รางวัลสถานประกอบการกรอกผลิตภัณฑ์ที่ผลิตมากที่สุดได้ 3 อันดับ · รางวัลผลิตภัณฑ์กรอกรายการเดียว', () => {
  for (const k of ['annual', 'best']) {
    const aw = C.QA_AWARDS[k];
    assert.equal(aw.productLabel, 'ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 1', k);
    assert.deepEqual(plain(aw.moreProducts), [
      { key: 'productName2', label: 'ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 2 (ถ้ามี)', regKey: 'productRegNo2' },
      { key: 'productName3', label: 'ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 3 (ถ้ามี)', regKey: 'productRegNo3' }], k);
  }
  for (const k of ['product', 'export']) assert.equal(C.QA_AWARDS[k].moreProducts, undefined, k);
});

test('เซิร์ฟเวอร์เก็บผลิตภัณฑ์อันดับ 2 และ 3 · คอลัมน์ "ผลิตภัณฑ์" แสดงครบทุกรายการ · ไม่บังคับ', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('owner@example.com', true).token;
  const ap = { ...AP, productName2: 'แกงไตปลา\nแห้ง', productName3: 'กะปิหวาน' };
  const { id } = g.call('apiCreateApp', tok, 'annual');
  g.call('apiSaveApp', tok, id, { applicant: ap, answers: {} }, g.ctx.findApp_(id).obj.updatedAt);
  const got = plain(g.call('apiGetApp', tok, id)).data.applicant;
  assert.deepEqual([got.productName, got.productName2, got.productName3], ['น้ำพริกเผา', 'แกงไตปลา แห้ง', 'กะปิหวาน']);
  assert.equal(g.ctx.findApp_(id).obj.productName, 'น้ำพริกเผา / แกงไตปลา แห้ง / กะปิหวาน');
  const p = g.call('apiCreateApp', tok, 'product').id;
  g.call('apiSaveApp', tok, p, { applicant: ap, answers: {} }, g.ctx.findApp_(p).obj.updatedAt);
  assert.equal(g.ctx.findApp_(p).obj.productName, 'น้ำพริกเผา', 'รางวัลผลิตภัณฑ์มีรายการเดียว');
  assert.equal(plain(g.call('apiGetApp', tok, p)).data.applicant.productName2, undefined);
  const sum = { gates: { ok: 0, total: 0, issues: [] }, invalidAnswers: [], unansweredRequired: [], disqualify: [], missingRequiredFiles: [], missingFields: [] };
  assert.deepEqual(plain(C.submitProblems_(C.QA_AWARDS.annual, { applicant: AP, consent: true, sampleAck: true }, sum)), []);
  // เลขสารบบของอันดับ 2, 3 บังคับเมื่อกรอกชื่อ (KBS-144)
  const regProbs = (more) => plain(C.submitProblems_(C.QA_AWARDS.annual, C.cleanData_(C.QA_AWARDS.annual, { applicant: { ...AP, ...more }, consent: true, sampleAck: true }), sum));
  assert.deepEqual(regProbs({ productName2: 'แกงไตปลา' }), ['กรอกข้อมูลผู้สมัครยังไม่ครบ (1 ช่อง)']);
  assert.deepEqual(regProbs({ productName2: 'แกงไตปลา', productRegNo2: '12-1-2', productName3: 'กะปิ' }), ['กรอกข้อมูลผู้สมัครยังไม่ครบ (1 ช่อง)']);
  assert.deepEqual(regProbs({ productName2: 'แกงไตปลา', productRegNo2: '12-1-2', productName3: 'กะปิ', productRegNo3: '12-1-3' }), []);
  assert.deepEqual(regProbs({ productRegNo3: '12-1-3' }), [], 'มีเลขแต่ไม่มีชื่อ ไม่บังคับ');
});

test('หน้าฟอร์ม: เลือกประเภทผลิตภัณฑ์ก่อนเลขที่ใบอนุญาตสถานที่ผลิต', () => {
  const js = read('src/js_form.html');
  const fn = js.slice(js.indexOf('function stepApplicant'), js.indexOf('function refreshApplicantErrors'));
  assert.match(fn, /f\.key === 'address'[\s\S]{0,80}productOptions\('productType'/);
  assert.ok(js.indexOf("key: 'address'") < js.indexOf("key: 'siteLicense'"), 'ที่ตั้ง → ประเภท → เลขที่ใบอนุญาต');
  assert.doesNotMatch(fn, /group\.start[\s\S]*f\.key === 'productName'\) \{\s*html \+= productOptions/);
});

/* ---------- ข้อ 1.1 / 1.2 ---------- */

test('ผู้ประกอบการเศรษฐกิจฐานรากเลือกได้หลายรายการ ทั้ง 4 รางวัล · ใบเดิมที่เลือกไว้รายการเดียวยังผ่าน', () => {
  for (const [k, id, file] of [['annual', '1.1', '1.1a'], ['best', '1', '1a'], ['product', '3.1', '3.1a'], ['export', '3.1', '3.1a']]) {
    const it = item(k, id), files = { [file]: [1] };
    assert.equal(it.multi, true, k);
    assert.equal(it.options.find((o) => o.id === 'nonfactory').label, 'ไม่เข้าข่ายโรงงาน', k + ' ไม่มีตัวอย่างต่อท้าย (KBS-146)');
    const gate = (a) => plain(C.qaGateResult(it, a, files, AP));
    assert.deepEqual(gate({}), { ok: false, reason: 'ยังไม่ได้เลือกตัวเลือก' }, k);
    assert.deepEqual(gate({ checks: [] }), { ok: false, reason: 'ยังไม่ได้เลือกตัวเลือก' }, k);
    assert.deepEqual(gate({ checks: ['community', 'sme'] }), { ok: true }, k);
    assert.deepEqual(gate({ choice: 'community' }), { ok: true }, k + ' ใบเดิม');
    assert.deepEqual(plain(C.cleanAnswer_(it, { checks: ['community', 'x', 'nonfactory'] })), { checks: ['community', 'nonfactory'] }, k);
    assert.deepEqual(plain(C.qaPicks(it, { choice: 'sme', checks: [] })), ['sme'], k);
  }
});

test('ใบอนุญาตสถานที่ผลิต: เครื่องสำอางและวัตถุอันตรายไม่มีช่องแนบ (เคยแนบไว้แล้วยังเห็น) · อาหารและสมุนไพรบังคับ', () => {
  for (const [k, id, key] of [['annual', '1.2', '1.2a'], ['best', '4', '4a'], ['product', '1.1', '1.1a'], ['export', '1.1', '1.1a']]) {
    for (const t of ['cosmetic', 'hazard']) {
      const ap = { ...AP, productType: t }, ans = k === 'best' ? { choice: 'good' } : {};
      const s = slots(k, id, ans, ap);
      assert.ok(!s[key].show && !s[key].must, `${k} ${t}`);
      assert.ok(slots(k, id, ans, ap, { [key]: [1] })[key].show, `${k} ${t} มีไฟล์เดิม`);
      assert.ok(must(s).length >= 1, `${k} ${t} ไฟล์อื่นยังบังคับ`);
    }
    for (const t of ['food', 'herb']) assert.ok(slots(k, id, {}, { ...AP, productType: t })[key].must, `${k} ${t}`);
  }
});

/* ---------- แนบแยกรายผลิตภัณฑ์ ---------- */

test('ภาพฉลากแยกช่องตามผลิตภัณฑ์ที่กรอก: อันดับ 1 เสมอ · อันดับ 2 และ 3 เมื่อกรอกชื่อ · ชื่อช่องมีชื่อผลิตภัณฑ์', () => {
  for (const [k, id, keys] of [['annual', '1.3', ['1.3a', '1.3b', '1.3c']], ['best', '2', ['2a', '2b', '2c']]]) {
    const one = slots(k, id, {});
    assert.deepEqual([shown(one), must(one)], [[keys[0]], [keys[0]]], k);
    assert.equal(one[keys[0]].label, 'ภาพฉลากทุกด้าน อันดับ 1 · น้ำพริกเผา');
    const two = slots(k, id, {}, { ...AP, productName2: ' แกงไตปลา ' });
    assert.deepEqual([shown(two), must(two)], [keys.slice(0, 2), keys.slice(0, 2)], k);
    assert.equal(two[keys[1]].label, 'ภาพฉลากทุกด้าน อันดับ 2 · แกงไตปลา');
    const g = (files) => plain(C.qaGateResult(item(k, id), {}, files, { ...AP, productName2: 'แกงไตปลา' }));
    assert.deepEqual(g({ [keys[0]]: [1] }), { ok: false, reason: 'ยังไม่ได้แนบ: ภาพฉลากทุกด้าน อันดับ 2 · แกงไตปลา' }, k);
    assert.deepEqual(g({ [keys[0]]: [1], [keys[1]]: [1] }), { ok: true }, k);
    // ลบชื่อออกหลังแนบแล้ว: ไฟล์ยังเห็น แต่ไม่บังคับ
    const gone = slots(k, id, {}, AP, { [keys[1]]: [1] });
    assert.ok(gone[keys[1]].show && !gone[keys[1]].must, k);
  }
});

test('ภาพผลิตภัณฑ์ของ A และ B: ภาพรวมทั้งหมดใน 1 ภาพ + ภาพแยกรายผลิตภัณฑ์ · P และ E มีช่องเดียว', () => {
  const find = (k) => plain(k === 'best' ? C.QA_AWARDS.best.photos : allItems(k).map((it) => it.files || [])).flat().filter((f) => /^ph-product/.test(f.key));
  for (const k of ['annual', 'best']) {
    const ph = find(k);
    assert.deepEqual(ph.map((f) => f.key), ['ph-product', 'ph-product1', 'ph-product2', 'ph-product3'], k);
    assert.equal(ph[0].label, 'ภาพผลิตภัณฑ์ทั้งหมดที่ได้รับอนุญาตและมีการผลิต', k);
    assert.match(ph[0].hint, /ถ่ายรวมให้อยู่ใน 1 ภาพ/, k);
    assert.ok(ph.every((f) => f.image && f.required), k);
    assert.deepEqual(ph.map((f) => f.rank), [undefined, 1, 2, 3], k);
  }
  for (const k of ['product', 'export']) assert.deepEqual(find(k).map((f) => f.key), ['ph-product'], k);
});

/* ---------- ประวัติ โลโก้ ภาพ ---------- */

test('A 4.1 · P 3.5 · E 3.10 แนบประวัติ โลโก้ และภาพในข้อนั้น ไม่มีช่องไฟล์ในขั้นข้อมูลผู้สมัคร', () => {
  for (const [k, id, hist, logo] of [['annual', '4.1', '4.1a', '4.1b'], ['product', '3.5', '3.5a', '3.5b'], ['export', '3.10', '3.10a', '3.10b']]) {
    const aw = C.QA_AWARDS[k];
    assert.deepEqual(plain(C.qaProfileSlots(aw)), [], k);
    assert.equal((aw.photos || []).length, 0, k);
    const none = slots(k, id, {});
    const base = { annual: [hist, logo, 'ph-product', 'ph-product1', 'ph-sign', 'ph-wide'], product: [hist, logo, 'ph-product', 'ph-sign', 'ph-wide'], export: [hist, 'ph-product', 'ph-sign', 'ph-wide'] }[k];
    assert.deepEqual(must(none), base, k + ' บังคับเสมอแม้ยังไม่ติ๊กตัวเลือก');
    if (k === 'export') assert.ok(none[logo].show && !none[logo].must, k + ' โลโก้บังคับเมื่อติ๊ก'); // A (KBS-144) และ P (KBS-146) บังคับเสมอ
    assert.equal(item(k, id).files.find((f) => f.key === logo).ai, true, k + ' โลโก้รับ AI ได้ (KBS-200)');
    const sum = C.qaSummary(aw, { applicant: AP, answers: {}, files: {} }, REF, C.QA_LEVEL_PCT);
    assert.deepEqual(plain(sum.missingProfile), [], k);
    assert.ok(sum.missingRequiredFiles.includes(id + ' แบบฟอร์มประวัติความเป็นมา'), k);
  }
  assert.ok(slots('annual', '4.1', { checks: ['history'] })['4.1b'].must, 'A: ติ๊กประวัติและโลโก้ = ต้องแนบโลโก้');
  for (const [k, id, logo] of [['product', '3.5', '3.5b'], ['export', '3.10', '3.10b']]) assert.ok(slots(k, id, { checks: ['product'] })[logo].must, k);
});

test('B ไม่มีข้อประวัติในเกณฑ์: แนบประวัติ โลโก้ และภาพที่ขั้นข้อมูลผู้สมัครเหมือนเดิม', () => {
  const best = C.QA_AWARDS.best;
  assert.deepEqual([...C.qaProfileSlots(best)].map((s) => s.key), ['1b', 'ph-logo', 'ph-product', 'ph-product1', 'ph-product2', 'ph-product3', 'ph-sign', 'ph-wide']);
  const sum = (ap) => plain(C.qaSummary(best, { applicant: ap, answers: {}, files: {} }, REF, C.QA_LEVEL_PCT).missingProfile);
  assert.deepEqual(sum({ ...AP, productName2: 'แกงไตปลา' }), ['แบบฟอร์มประวัติความเป็นมา', 'ไฟล์โลโก้', 'ภาพผลิตภัณฑ์ทั้งหมดที่ได้รับอนุญาตและมีการผลิต',
    'ภาพผลิตภัณฑ์ อันดับ 1 · น้ำพริกเผา', 'ภาพผลิตภัณฑ์ อันดับ 2 · แกงไตปลา', 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', 'ภาพสถานที่ผลิต มุมกว้าง'], 'โลโก้บังคับ (KBS-146)');
});

test('ช่องที่เลิกใช้ (ภาพชุดเดิมของ A 4.1, P 3.5, E 3.10) แสดงเฉพาะใบที่เคยแนบไว้', () => {
  for (const [k, id, key] of [['annual', '4.1', '4.1c'], ['annual', '4.1', '4.1d'], ['product', '3.5', '3.5c'], ['export', '3.10', '3.10c']]) {
    assert.equal(slots(k, id, { checks: ['photos', 'factory'] })[key].show, false, key);
    const old = slots(k, id, {}, AP, { [key]: [1] })[key];
    assert.ok(old.show && !old.must, key);
  }
});

test('ภาพในข้อเกณฑ์รับเฉพาะ JPG/PNG และเก็บในโฟลเดอร์ข้อมูลสถานประกอบการ', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = g.ctx.createSession_('owner@example.com', true).token;
  for (const [k, key] of [['annual', 'ph-product2'], ['product', 'ph-sign'], ['best', 'ph-product1']]) {
    const { id } = g.call('apiCreateApp', tok, k);
    g.call('apiSaveApp', tok, id, { applicant: { ...AP, productName2: 'ข' }, answers: {} }, g.ctx.findApp_(id).obj.updatedAt);
    throws(() => g.call('apiUpload', tok, id, key, 'a.pdf', 'application/pdf', PDF), /รับเฉพาะรูปภาพ JPG หรือ PNG/);
    const up = g.call('apiUpload', tok, id, key, 'a.jpg', 'image/jpeg', JPG);
    assert.equal(g.ctx.DriveApp.getFileById(up.file.id).getParents().next().getName(), '00 ข้อมูลสถานประกอบการ (ประวัติ ภาพถ่าย)', k);
  }
});

/* ---------- เลือกแล้วมีคะแนน = ต้องแนบไฟล์ ---------- */

test('ทุกข้อที่ให้คะแนนและมีช่องแนบ: เลือกตัวเลือกที่มีคะแนน = บังคับไฟล์ · ไม่ตอบหรือเลือก 0 คะแนน = ไม่บังคับ', () => {
  let n = 0;
  for (const k of ORDER) for (const it of allItems(k)) {
    if (it.type !== 'choice' && it.type !== 'checks') continue;
    const always = must(slots(k, it.id, {}));
    for (const o of it.options) {
      const s = slots(k, it.id, it.type === 'checks' ? { checks: [o.id] } : { choice: o.id });
      if (!shown(s).length) continue;
      if (o.points > 0) assert.ok(must(s).length > 0, `${k} ${it.id} ${o.id} ต้องมีไฟล์บังคับ`);
      else assert.deepEqual(must(s), always, `${k} ${it.id} ${o.id} 0 คะแนน`);
      n++;
    }
  }
  assert.ok(n > 60, 'ตรวจ ' + n + ' ตัวเลือก');
});

test('ข้อที่มีหลายช่อง บังคับเฉพาะช่องของตัวเลือกที่ติ๊ก (A 4.1)', () => {
  const base = must(slots('annual', '4.1', {}));
  assert.deepEqual(must(slots('annual', '4.1', { checks: ['csr'] })).filter((x) => !base.includes(x)), ['4.1e']);
  assert.deepEqual(must(slots('annual', '4.1', { checks: ['highlight'] })).filter((x) => !base.includes(x)), ['4.1f']);
});

test('ข้อคำนวณ: กรอกแล้วได้คะแนน = ต้องแนบไฟล์ · ส่งไม่ได้จนกว่าจะแนบ', () => {
  assert.deepEqual(must(slots('annual', '3.3', { total: '4', passed: '4' })), ['3.3a']);
  assert.deepEqual(must(slots('annual', '3.3', {})), []);
  const aw = C.QA_AWARDS.annual;
  const miss = (answers, files = {}) => plain(C.qaSummary(aw, { applicant: AP, answers, files }, REF, C.QA_LEVEL_PCT).missingRequiredFiles);
  assert.ok(miss({ '4.6': { choice: 'simple' } }).includes('4.6 ภาพหรือเอกสารบัญชี'));
  assert.ok(!miss({ '4.6': { choice: 'none' } }).some((m) => m.startsWith('4.6 ')));
  assert.ok(!miss({ '4.6': { choice: 'simple' } }, { '4.6a': [1] }).some((m) => m.startsWith('4.6 ')));
});

/* ---------- ข้อ 2 · 4.2 · 4.7 ---------- */

test('ด้านสถานที่ผลิต (A 2.1–2.5 · B 4) บังคับแนบไฟล์เสมอ และมีวิธีการให้คะแนนครบทุกประเภทผลิตภัณฑ์', () => {
  for (const [k, id] of [['annual', '2.1'], ['annual', '2.2'], ['annual', '2.3'], ['annual', '2.4'], ['annual', '2.5'], ['best', '4']]) {
    const it = item(k, id);
    assert.equal(it.type, 'level');
    assert.ok(must(slots(k, id, {})).length > 0, k + id);
    assert.ok(it.guide && it.guide.length > 30, id + ' มีคำอธิบายวิธีให้คะแนน');
    for (const r of ['food', 'herb_external', 'herb_internal', 'cosmetic', 'hazard']) assert.ok(it.refs[r], `${id} ${r}`);
  }
});

test('ปุ่มดูวิธีการให้คะแนนแสดงเฉพาะประเภทที่เลือก: อาหารมีช่วงร้อยละ เครื่องสำอางไม่มี', () => {
  const js = read('src/js_form.html');
  const src = js.slice(js.indexOf('function guideRows'), js.indexOf('function guideHtml'));
  const rows = new Function('App', src + '; return guideRows;')({ range: (a, b) => (a === b ? String(a) : a + '–' + b) });
  const it = plain(item('annual', '2.1'));
  assert.deepEqual(rows(it, 'food', [95, 89, 80]), [
    ['ดีมาก', 'ตั้งแต่ร้อยละ 95 ขึ้นไป', '11–12'], ['ดี', 'ร้อยละ 89 – 94.99', '9–10'], ['พอใช้', 'ร้อยละ 80 – 88.99', '6–8'], ['ต่ำกว่าเกณฑ์', 'ต่ำกว่าร้อยละ 80', 'ตัดสิทธิ์']]);
  assert.deepEqual(rows(it, 'herb', [85, 75, 60])[3], ['ต่ำกว่าเกณฑ์', 'ต่ำกว่าร้อยละ 60', '0']);
  assert.deepEqual(rows(it, 'cosmetic', undefined), [['ดีมาก', '', '11–12'], ['ดี', '', '9–10'], ['พอใช้', '', '6–8']]);
  assert.match(js, /ดูวิธีการให้คะแนน/);
});

test('A 4.2 ผู้สมัครเลือกอายุกิจการเอง ไม่คำนวณจากวันที่จัดตั้ง', () => {
  const it = item('annual', '4.2');
  assert.equal(it.type, 'choice');
  assert.equal(it.calc, undefined);
  assert.doesNotMatch(it.desc, /คำนวณ/);
  const r = (a) => { const x = C.qaItemResult(it, a, ctxOf(AP), C.QA_LEVEL_PCT); return [x.lo, x.answered]; };
  assert.deepEqual([r({}), r({ choice: 'lt10' }), r({ choice: 'y10' })], [[0, false], [1, true], [3, true]]);
  assert.doesNotMatch(read('src/js_form.html'), /applicant\.establishedDate'/);
});

test('A 4.7 และ B 9 ไม่มีช่องกรอกช่วงเวลา ให้ระบุในเอกสารที่แนบ', () => {
  for (const [k, id] of [['annual', '4.7'], ['best', '9']]) {
    assert.equal(item(k, id).fields, undefined, k);
    assert.match(item(k, id).desc, /ระบุช่วงเวลา.*ในเอกสาร/, k);
  }
});

test('E 3.15 กรอกชื่อประเทศ แล้วเลือกจำนวนประเทศเอง · เลือกแล้วไม่กรอกชื่อ = ยังส่งไม่ได้ (B 12 ใช้กติกาเดียวกัน)', () => {
  assert.deepEqual(plain(item('best', '12').fields), plain(item('export', '3.15').fields));
  const it = item('export', '3.15');
  assert.deepEqual([it.type, it.calc], ['choice', undefined]);
  assert.deepEqual(plain(it.options).map((o) => [o.id, o.points]), [['c3', 6], ['c2', 4], ['c1', 2], ['none', 0]]);
  assert.match(it.fields[0].label, /^ชื่อประเทศที่ส่งออก/);
  assert.deepEqual(plain(C.cleanAnswer_(it, { choice: 'c2', countries: 'ลาว, กัมพูชา', value: '2' })), { choice: 'c2', countries: 'ลาว, กัมพูชา' });
  const sum = (a) => plain(C.qaSummary(C.QA_AWARDS.export, { applicant: AP, answers: { '3.15': a }, files: {} }, REF, C.QA_LEVEL_PCT));
  const missing = [['3.15 ' + it.fields[0].label], [], [], []];
  [{ choice: 'c2' }, { choice: 'c2', countries: 'ลาว, กัมพูชา' }, { choice: 'none' }, {}].forEach((a, i) => assert.deepEqual(sum(a).missingFields, missing[i], JSON.stringify(a)));
  assert.equal(sum({ choice: 'c2', countries: 'ลาว, กัมพูชา' }).hi, 4);
  assert.ok(must(slots('export', '3.15', { choice: 'c1' })).includes('3.15a'));
  assert.ok(plain(C.submitProblems_(C.QA_AWARDS.export, { applicant: AP, consent: true, sampleAck: true }, sum({ choice: 'c2' }))).includes('ยังไม่ได้กรอก: ข้อ 3.15 ' + it.fields[0].label));
});

/* ---------- "ไม่มีข้อมูล" 0 คะแนน ---------- */

test('ทุกข้อที่ให้คะแนนและมีช่องแนบไฟล์ เลือก "ไม่มีข้อมูล" หรือตัวเลือก 0 คะแนนได้ แล้วไม่ต้องแนบไฟล์', () => {
  let n = 0;
  for (const k of ORDER) for (const it of allItems(k)) {
    if (it.type === 'gate' || it.type === 'level' || !(it.files || []).length || it.requireAnswer) continue;
    if (it.noApplicantNone) continue; // A 3.3: ผู้สมัครไม่มีตัวเลือก "ไม่มีข้อมูล" (KBS-144) — ตรวจในเทสต์ถัดไป
    if (it.files.some((f) => f.required)) continue; // แบบฟอร์มประวัติและภาพ: บังคับเสมอ
    const zero = it.type === 'checks' ? (it.none ? 'none' : null) : (it.options.find((o) => !o.points) || {}).id;
    assert.ok(zero, `${k} ${it.id} ต้องมีตัวเลือก 0 คะแนน`);
    const ans = plain(C.cleanAnswer_(it, { choice: zero }));
    assert.equal(ans.choice, zero, `${k} ${it.id} เซิร์ฟเวอร์เก็บคำตอบ`);
    if (it.type === 'calc' && zero !== 'none') continue; // 0 คะแนนตามตัวเลขที่กรอก
    const r = C.qaItemResult(it, ans, ctxOf(AP), C.QA_LEVEL_PCT);
    assert.deepEqual([r.answered, r.hi], [true, 0], `${k} ${it.id}`);
    assert.deepEqual(must(slots(k, it.id, ans)), [], `${k} ${it.id}`);
    n++;
  }
  assert.ok(n > 25, 'ตรวจ ' + n + ' ข้อ');
});

test('"ไม่มีข้อมูล" ไม่ปนกับคำตอบจริง: ติ๊กรายการแล้ว none หาย · ข้อคำนวณไม่เก็บตัวเลขค้าง · ข้อบังคับตอบไม่มีตัวเลือกนี้', () => {
  assert.deepEqual(plain(C.cleanAnswer_(item('annual', '3.1'), { choice: 'none', checks: [item('annual', '3.1').options[0].id, 'none'] })), { checks: [item('annual', '3.1').options[0].id] });
  assert.deepEqual(plain(C.cleanAnswer_(item('product', '3.14'), { choice: 'none', price: '4', qty: '4' })), { choice: 'none' });
  // A 3.3 ผู้สมัครเลือก "ไม่มีข้อมูล" ไม่ได้แล้ว: เซิร์ฟเวอร์ไม่เก็บ none เก็บตัวเลขที่กรอก (KBS-144)
  assert.equal(item('annual', '3.3').noApplicantNone, true);
  assert.deepEqual(plain(C.cleanAnswer_(item('annual', '3.3'), { choice: 'none', total: '4', passed: '4' })), { total: '4', passed: '4' });
  assert.ok(item('annual', '3.3').options.some((o) => o.id === 'none'), 'กรรมการยังเลือกไม่มีข้อมูลได้ ใบเดิมยังเปิดดูได้');
  // ตัวเลขที่ค้างอยู่ในหน้าเว็บก่อนบันทึก ไม่ทำให้ได้คะแนนหรือขึ้นข้อผิดพลาด
  const r = plain(C.qaItemResult(item('annual', '3.3'), { choice: 'none', total: 'x', passed: '4' }, ctxOf(AP), C.QA_LEVEL_PCT));
  assert.deepEqual([r.hi, r.answered, r.invalid], [0, true, undefined]);
  assert.deepEqual(plain(C.cleanAnswer_(item('annual', '3.3'), { choice: 'bogus', total: '4' })), { total: '4' });
  for (const [k, id] of [['annual', '2.1'], ['best', '5'], ['annual', '4.1'], ['product', '3.5'], ['export', '3.10']]) {
    assert.ok(!item(k, id).none && !(item(k, id).options || []).some((o) => o.id === 'none'), k + ' ' + id);
    assert.equal(plain(C.cleanAnswer_(item(k, id), { choice: 'none' })).choice, undefined, k + ' ' + id);
  }
});

/* ---------- หน้าแรก และระบบเจ้าหน้าที่ ---------- */

test('หน้าเว็บได้ฟังก์ชันช่องแนบไฟล์ชุดเดียวกับเซิร์ฟเวอร์', () => {
  for (const fn of ['qaItemSlots', 'qaPicks', 'qaGateResult', 'qaSummary', 'qaProfileSlots']) assert.match(C.sharedJs_(), new RegExp('function ' + fn + '\\('));
  const web = new Function(C.sharedJs_() + '; return { qaSummary: qaSummary };')();
  const data = { applicant: { ...AP, productName2: 'ข' }, answers: { '1.1': { checks: ['sme'] }, '4.6': { choice: 'simple' } }, files: { '1.1a': [1] } };
  for (const k of ORDER) assert.deepEqual(plain(web.qaSummary(plain(C.QA_AWARDS[k]), data, REF, plain(C.QA_LEVEL_PCT))), plain(C.qaSummary(C.QA_AWARDS[k], data, REF, C.QA_LEVEL_PCT)), k);
});

test('ระบบเจ้าหน้าที่: หน้าให้คะแนนได้สถานะช่องแนบไฟล์ของใบนั้น · ข้อ 1.1 ผ่านเมื่อเลือกหลายรายการ', async () => {
  const S = (await makeStaffGas()).ctx;
  const ap = { ...AP, productType: 'cosmetic', productName2: 'สบู่' };
  const st = plain(S.reviewSlots_(S.QA_AWARDS.annual, { applicant: ap, answers: { '4.6': { choice: 'simple' } } }, {}, ''));
  assert.deepEqual([st['1.2a'].show, st['1.2b'].must, st['1.3b'].label, st['4.6a'].must, st['4.7a'].must], [false, true, 'ภาพฉลากทุกด้าน อันดับ 2 · สบู่', true, false]);
  const b = plain(S.reviewSlots_(S.QA_AWARDS.best, { applicant: ap, answers: {} }, {}, ''));
  assert.ok(b['ph-product2'].must && !b['ph-product3'].show && b['ph-logo'].must);
  const self = S.reviewSelf_(S.QA_AWARDS.annual, { applicant: ap, answers: { '1.1': { checks: ['community', 'sme'] } } }, { '1.1a': [1] }, '');
  assert.equal(self['1.1'].ok, true);
  assert.equal(S.presentSelfLabel_(S.QA_AWARDS.annual.sections[0].items[0], { checks: ['community', 'nonfactory'] }, {}, null).split(' · ').length, 2);
  assert.doesNotMatch(read('staff/s_score.html'), /optionalFor/);
});
