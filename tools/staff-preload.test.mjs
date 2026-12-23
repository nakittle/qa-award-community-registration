// KBS-143: โหลดไฟล์หลักฐานไว้เบื้องหลัง — ส่วนกลาง (Staff.read, PdfView.warm) และหน้าให้คะแนน · หน้านำเสนออยู่ใน present.test.mjs
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';
import { makeDom, escH, flush } from './dom-fake.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 40, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const plain = (x) => JSON.parse(JSON.stringify(x));
const page = (...names) => names.map((f) => readFileSync(new URL('../' + f + '.html', import.meta.url), 'utf8').replace(/<\/?script>/g, '')).join('\n');
const MB = 1048576;

/* ---------------- Staff.read: Google ไม่ว่าง → รอแล้วอ่านใหม่เอง ---------------- */
/** รัน s_core.html จริง · reply(ชื่อ, ครั้งที่) คืนค่า หรือ Error · เวลารอไม่ผ่านไปจนกว่าจะเรียก tick() */
function core(reply) {
  const { doc } = makeDom(), calls = [], waits = [];
  const run = () => {
    const h = {}, r = new Proxy({}, { get: (_, k) => (k === 'withSuccessHandler' ? (f) => { h.ok = f; return r; } : k === 'withFailureHandler' ? (f) => { h.no = f; return r; } : (...a) => {
      calls.push([k, ...a]);
      const n = calls.length;
      setImmediate(() => { const x = reply(k, n); if (x instanceof Error) h.no(x); else h.ok(x); });
    }) });
    return r;
  };
  const ctx = {
    document: doc, window: { BOOT: { awards: [], productGroups: [] }, addEventListener() {} }, google: { script: { get run() { return run(); } } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, console, setTimeout: (f, ms) => waits.push({ f, ms }), clearTimeout() {}
  };
  runInNewContext(page('staff/s_core') + '\n;globalThis.Staff = Staff;', ctx);
  return { Staff: ctx.Staff, calls, waits, tick: async () => { waits.splice(0).forEach((w) => w.f()); await flush(); } };
}
const settle = (p) => { const s = {}; p.then((v) => { s.value = v; }, (e) => { s.error = e; }); return s; };

test('Staff.read (KBS-143): Google ไม่ว่าง → รอนานขึ้นทีละรอบแล้วอ่านใหม่เอง · ผู้ใช้ไม่เห็นข้อผิดพลาด', async () => {
  const c = core((name, n) => (n === 1 ? new Error('There are too many scripts running simultaneously for this Google user account.') : n === 2 ? new Error('Exception: มีการส่งคำขอพร้อมกันมากเกินไป: สเปรดชีต') : { ok: name }));
  const s = settle(c.Staff.read('apiReviewFile', 'QA70-A-0001', 'f1'));
  await flush();
  assert.equal(c.calls.length, 1);
  const first = c.waits[0].ms;
  assert.ok(first >= 1000 && first <= 3000, 'รอรอบแรก 1–3 วินาที: ' + first);
  await c.tick();
  assert.equal(c.calls.length, 2);
  assert.ok(c.waits[0].ms >= 2000 && c.waits[0].ms <= 6000, 'รอบถัดไปรอนานขึ้น: ' + c.waits[0].ms);
  await c.tick();
  assert.deepEqual(plain(s.value), { ok: 'apiReviewFile' });
  assert.deepEqual(plain(c.calls[2]), plain(c.calls[0]), 'ส่งคำสั่งเดิมซ้ำ');
});

test('Staff.read (KBS-143): ข้อผิดพลาดอื่นแจ้งทันที · Google ไม่ว่างนานเกินไปก็เลิกและแจ้ง · ออกจากหน้าระหว่างรอไม่เรียกต่อ', async () => {
  const other = core(() => new Error('Error: ไม่พบไฟล์นี้ในคำขอ'));
  const a = settle(other.Staff.read('apiReviewFile', 'x', 'f'));
  await flush();
  assert.equal(a.error.message, 'ไม่พบไฟล์นี้ในคำขอ');
  assert.equal(other.calls.length, 1);

  const busy = core(() => new Error('Service invoked too many times'));
  const b = settle(busy.Staff.read('apiReviewFile', 'x', 'f'));
  await flush();
  for (let i = 0; i < 20 && !b.error; i++) await busy.tick();
  assert.match(b.error.message, /ระบบกำลังทำงานหนัก/);
  assert.ok(busy.calls.length >= 4 && busy.calls.length <= 8, 'ไม่ลองไม่รู้จบ: ' + busy.calls.length);

  const gone = core(() => new Error('Service unavailable'));
  const d = settle(gone.Staff.read('apiReviewFile', 'x', 'f'));
  await flush();
  gone.Staff.S.nav++; // เปลี่ยนเมนู
  await gone.tick();
  assert.equal(d.error.stale, true);
  assert.equal(gone.calls.length, 1, 'ไม่เรียกเซิร์ฟเวอร์ให้หน้าที่ปิดไปแล้ว');
});

test('PdfView.warm (KBS-143): โหลดตัวอ่าน PDF ไว้ก่อนครั้งเดียว ไฟล์แรกที่เปิดไม่ต้องรอโหลดซ้ำ · โหลดไม่สำเร็จไม่มี error หลุด', async () => {
  let n = 0;
  const ctx = { Staff: { call: async () => { n++; return new Promise(() => {}); } }, console: { warn() {} } };
  runInNewContext(page('src/pdf') + '\n;globalThis.PdfView = PdfView;', ctx);
  ctx.PdfView.warm(); ctx.PdfView.warm();
  ctx.PdfView.read({}, new Uint8Array(1), 'ในหน้านี้');
  assert.equal(n, 1);
  const bad = { Staff: { call: () => Promise.reject(new Error('เครือข่ายขัดข้อง')) }, console: { warn() {} } };
  runInNewContext(page('src/pdf') + '\n;globalThis.PdfView = PdfView;', bad);
  bad.PdfView.warm();
  await flush(); // node --test ถือว่า unhandled rejection = ไม่ผ่าน
});

/* ---------------- หน้าให้คะแนน ---------------- */
function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
let base = null; // คำตอบจริงของ apiReviewOpen (อ่านครั้งเดียว แต่ละเทสต์ใช้สำเนา)
async function openData() {
  if (!base) {
    const g = await makeStaffGas({ fakeClock: true });
    g.importState(JSON.parse(STATE));
    g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
    const admin = login(g, 'admin@example.com'), rev = login(g, 'reviewer@example.com');
    const id = SEED.manifest.find((m) => m.status === 'submitted' && m.award === 'A').id;
    g.call('apiAssign', admin, [{ id, from: '' }], 'reviewer@example.com', '');
    base = plain(g.call('apiReviewOpen', rev, id));
  }
  return plain(base);
}
const itemsOf = (d) => d.criteria.sections.flatMap((s) => s.items);
/** แทนไฟล์ทั้งคำขอ: files = {เลขข้อ หรือ 'photos': [[id, ชื่อ, MB]]} ใส่ในช่องแรกที่ใช้กับใบนี้ */
function putFiles(d, files) {
  d.files = {};
  if (files.photos) { d.criteria.photos = [{ key: 'ph-x' }]; d.slots['ph-x'] = { show: true, must: false, label: 'ภาพรวม' }; } // ประเภท B, P, E มีภาพประกอบแยกจากข้อ
  for (const [id, list] of Object.entries(files)) {
    const slots = id === 'photos' ? d.criteria.photos : itemsOf(d).find((x) => x.id === id).files;
    const s = slots.find((x) => d.slots[x.key].show);
    d.files[s.key] = list.map(([fid, name, mb = 0.01]) => ({ id: fid, name, sizeKb: mb * 1024, uploadedAt: '', extra: false }));
  }
  return d;
}
/** ข้อที่มีช่องแนบไฟล์ใช้กับใบนี้ ตามลำดับเกณฑ์ */
const withSlots = (d) => itemsOf(d).filter((x) => (x.files || []).some((s) => d.slots[s.key].show)).map((x) => x.id);

/** เปิดหน้าให้คะแนน · ไฟล์ค้างที่ gate จนกว่าจะปล่อย (auto = ตอบทันที) */
function scoreUi(open, { auto = false } = {}) {
  const { doc, byId, shell } = makeDom();
  const calls = [], gate = [], revoked = [], timers = [];
  let blobN = 0, warm = 0;
  const seen = { now: 0, most: 0 }, sizes = {};
  const send = (name, ...a) => {
    calls.push([name, ...a]);
    if (name === 'apiReviewOpen') return new Promise((r) => setImmediate(() => { const d = open(); Object.values(d.files).flat().forEach((f) => { sizes[f.id] = f; }); r(d); }));
    assert.equal(name, 'apiReviewFile', 'ไม่ได้คาดว่าจะเรียก ' + name);
    seen.most = Math.max(seen.most, ++seen.now);
    return new Promise((res, rej) => {
      const f = sizes[a[1]], done = (fn) => () => { if (g.sent) return; g.sent = true; seen.now--; fn(); };
      const g = { id: a[1], go: done(() => res({ id: f.id, name: f.name, mime: /\.pdf$/.test(f.name) ? 'application/pdf' : 'image/jpeg', preview: true, size: f.sizeKb * 1024, b64: 'AAAA' })), fail: (m, more) => done(() => rej(Object.assign(new Error(m), more)))() };
      if (auto) setImmediate(g.go); else gate.push(g);
    });
  };
  const day = (v) => String(v || '');
  const Staff = {
    esc: escH, icon: (n) => '<i data-i="' + n + '"></i>', views: {}, onReset() {}, announce() {}, toast() {}, shell, modal: async () => null, call: send, read: send,
    fmt: { n: String, d1: String, date: day, dateShort: day, dateTime: day, time: day }, S: { view: 'score', me: { role: 'reviewer' }, token: 't' }, B: { productGroups: [] }
  };
  const ctx = {
    Staff, Review: { awardCell: () => '', pill: () => '' }, QaDate: { html: () => '' }, document: doc, window: { addEventListener() {}, scrollTo() {}, innerHeight: 900 }, console,
    URL: { createObjectURL: () => 'blob:sc-' + (++blobN), revokeObjectURL: (u) => revoked.push(u) },
    Blob: class { constructor(p, o) { this.type = o && o.type; } arrayBuffer() { return Promise.resolve(new ArrayBuffer(3)); } },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    // ตัวจับเวลาไม่เดินเอง: ตรวจได้ว่าไฟล์มาจากคิวเบื้องหลัง ไม่ใช่จากการเปิดให้เองหลังรอ 0.3 วินาที
    setTimeout: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }
  };
  runInNewContext(page('src/pdf', 'staff/s_score') + '\n;globalThis.Score = Score; globalThis.PdfView = PdfView;', ctx);
  const reads = [];
  ctx.PdfView.warm = () => { warm++; };
  ctx.PdfView.mount = () => ({ disconnect() {} });
  ctx.PdfView.read = async (x) => { reads.push(x.name); x.doc = { destroy() {} }; x.pages = [{ w: 2, h: 3, tall: true }]; };
  return {
    P: ctx.Score.P, view: Staff.views.score, calls, gate, revoked, timers, reads, seen, el: (id) => byId.get(id) || null, warm: () => warm,
    async open() { Staff.views.score.show({ id: 'QA70-A-0001' }); await flush(); },
    async go(id) { ctx.Score.goItem(ctx.Score.flat().findIndex((x) => x.it.id === id)); await flush(); },
    async review() { ctx.Score.goItem(-1); await flush(); },
    /** เวลาที่ตั้งไว้ผ่านไป (เปิดไฟล์แรกของข้อให้เอง) */
    async tick() { timers.splice(0).forEach((t) => t.f()); await flush(); },
    asked: () => calls.filter((c) => c[0] === 'apiReviewFile').map((c) => c[2]),
    /** ปล่อยไฟล์ที่ค้างทีละไฟล์จนหมดคิว */
    async drain() { while (gate.length) { gate.shift().go(); await flush(); } },
    load: () => byId.get('sc-load').textContent,
    body: () => byId.get('sc-evf').innerHTML
  };
}

test('หน้าให้คะแนน (KBS-143): เข้าคำขอแล้วโหลดไฟล์ทั้งคำขอเอง ครั้งละ 2 ไฟล์ · ข้อที่ดูอยู่มาก่อน แล้ววนจนครบ · ไฟล์ Word ไม่โหลด · บอกจำนวนที่โหลดแล้ว', async () => {
  const d = await openData(), [a, b, c, e] = withSlots(d);
  putFiles(d, { [a]: [['a1', 'ก.pdf'], ['a2', 'ข.jpg']], [b]: [['b1', 'ค.docx'], ['b2', 'ง.pdf']], [c]: [['c1', 'จ.jpg']], [e]: [['e1', 'ฉ.pdf']], photos: [['ph1', 'ช.jpg']] });
  d.review.items = Object.fromEntries(itemsOf(d).slice(0, itemsOf(d).findIndex((x) => x.id === c)).map((x) => [x.id, { pass: true }])); // ให้คะแนนถึงข้อก่อน c แล้ว → เปิดที่ c
  const ui = scoreUi(() => plain(d));
  await ui.open();
  assert.ok(ui.el('sc-item-h'), 'ให้คะแนนได้เลย ไม่รอไฟล์');
  assert.deepEqual(ui.asked(), ['c1', 'e1'], 'ข้อที่ดูอยู่ก่อน แล้วข้อถัดไป · โหลดเบื้องหลังพร้อมกันไม่เกิน 2');
  assert.match(ui.load(), /โหลดไฟล์แล้ว 0\/6/);
  ui.gate.shift().go(); await flush();
  assert.match(ui.load(), /โหลดไฟล์แล้ว 1\/6/);
  await ui.drain();
  assert.deepEqual(ui.asked(), ['c1', 'e1', 'ph1', 'a1', 'a2', 'b2'], 'ถึงภาพประกอบในหน้าตรวจทานแล้ววนกลับมาข้อแรก · ไม่มีไฟล์ Word');
  assert.equal(ui.seen.most, 2);
  assert.match(ui.load(), /ไฟล์พร้อมดูครบ 6 ไฟล์/);
  assert.equal(ui.warm(), 1, 'มี PDF → โหลดตัวอ่าน PDF ไว้เลย');
});

test('หน้าให้คะแนน (KBS-143): ไฟล์ที่โหลดไว้แล้วเปิดทันทีโดยไม่เรียกเซิร์ฟเวอร์อีก · รูปแสดงตั้งแต่วาดหน้า · PDF ไม่ต้องรอ 0.3 วินาที', async () => {
  const d = await openData(), [a, b, c] = withSlots(d);
  putFiles(d, { [a]: [['a1', 'ก.pdf']], [b]: [['b1', 'ข.pdf']], [c]: [['c1', 'ค.jpg']] });
  const ui = scoreUi(() => plain(d), { auto: true });
  await ui.open(); await flush(20);
  await ui.go(a); await ui.tick();
  assert.deepEqual(ui.reads, ['ก.pdf'], 'เปิดอ่านเฉพาะ PDF ที่ดูอยู่ ไม่เปิดทุกไฟล์ (ประหยัดหน่วยความจำ)');
  await ui.go(c);
  assert.match(ui.body(), /<img class="sc-pv-img"/);
  await ui.go(b);
  const t = ui.timers.filter((x) => x.ms <= 300);
  assert.deepEqual(t.map((x) => x.ms), [0], 'โหลดแล้ว → เปิดเลย');
  await ui.tick();
  assert.match(ui.body(), /id="sc-pdf"/);
  assert.deepEqual(ui.asked().slice().sort(), ['a1', 'b1', 'c1'], 'ไฟล์ละครั้งเดียว');
});

test('หน้าให้คะแนน (KBS-143): กระโดดไปข้ออื่น → ไฟล์ของข้อนั้นแทรกหัวคิว และเริ่มได้แม้มีไฟล์อื่นโหลดอยู่ครบ 2 ไฟล์', async () => {
  const d = await openData(), ids = withSlots(d).slice(0, 6);
  putFiles(d, Object.fromEntries(ids.map((id, i) => [id, [['f' + i, i + '.jpg'], ['g' + i, i + 'ข.jpg']]])));
  const ui = scoreUi(() => plain(d));
  await ui.open(); await ui.go(ids[0]);
  assert.deepEqual(ui.asked(), ['f0', 'g0']);
  await ui.go(ids[4]);
  assert.deepEqual(ui.asked(), ['f0', 'g0'], 'กำลังไล่ผ่านหลายข้อ: ยังไม่แทรกทันที');
  await ui.tick();
  assert.deepEqual(ui.asked(), ['f0', 'g0', 'f4'], 'หยุดที่ข้อนี้ → โหลดไฟล์ที่ต้องดูเลย');
  ui.gate.shift().go(); ui.gate.shift().go(); await flush();
  assert.deepEqual(ui.asked().slice(3), ['g4'], 'คิวต่อไปเริ่มจากข้อที่ดูอยู่');
  await ui.drain();
  assert.deepEqual(ui.asked().slice(4), ['f5', 'g5', 'f1', 'g1', 'f2', 'g2', 'f3', 'g3']);
});

test('หน้าให้คะแนน (KBS-143): รวมเกิน 150 MB หยุดโหลดล่วงหน้าและบอก · ไปถึงข้อนั้นโหลดต่อและคืนไฟล์เก่า · ไม่โหลดวนซ้ำ', async () => {
  const d = await openData(), ids = withSlots(d).slice(0, 5);
  putFiles(d, Object.fromEntries(ids.map((id, i) => [id, [['f' + i, i + '.jpg', 40]]])));
  const ui = scoreUi(() => plain(d), { auto: true });
  const kept = () => Object.values(ui.P().files).filter((f) => f.state === 'ok').reduce((n, f) => n + f.size, 0) / MB;
  await ui.open(); await ui.go(ids[0]); await flush(30);
  assert.deepEqual(ui.asked(), ['f0', 'f1', 'f2']);
  assert.match(ui.load(), /โหลดไฟล์แล้ว 3\/5 · ที่เหลือโหลดเมื่อไปถึงข้อนั้น/);
  await ui.go(ids[3]); await flush(30);
  assert.ok(ui.P().files.f3 && ui.P().files.f3.state === 'ok');
  assert.ok(kept() <= 150, 'ไม่เกินเพดาน: ' + kept());
  const n = ui.asked().length;
  await flush(30);
  assert.equal(ui.asked().length, n, 'หยุดนิ่ง ไม่ทิ้งแล้วโหลดใหม่วนไป');
});

test('หน้าให้คะแนน (KBS-143): ไฟล์ที่โหลดเบื้องหลังไม่สำเร็จ ลองใหม่ให้เองเมื่อไปถึงข้อนั้น 1 ครั้ง แล้วให้กดเอง', async () => {
  const d = await openData(), [a, b] = withSlots(d);
  putFiles(d, { [a]: [['a1', 'ก.jpg']], [b]: [['b1', 'ข.jpg']] });
  const ui = scoreUi(() => plain(d));
  await ui.open(); await ui.go(a);
  const fail = async () => { const i = ui.gate.findIndex((x) => x.id === 'b1'); ui.gate.splice(i, 1)[0].fail('เปิดไฟล์ไม่ได้'); await flush(); };
  await fail();
  ui.gate.shift().go(); await flush();
  assert.match(ui.load(), /โหลดไฟล์แล้ว 1\/2 · ไม่สำเร็จ 1 ไฟล์/);
  const asked = () => ui.asked().filter((x) => x === 'b1').length;
  assert.equal(asked(), 1, 'ไม่วนโหลดเอง');
  await ui.go(b); await ui.tick();
  assert.equal(asked(), 2, 'ไปถึงข้อนั้น → ลองใหม่');
  await fail();
  assert.match(ui.body(), /เปิดไฟล์ไม่ได้[\s\S]*ลองอีกครั้ง/);
  await ui.go(a); await ui.go(b); await ui.tick();
  assert.equal(asked(), 2);
});

test('หน้าให้คะแนน (KBS-143): โหลดข้อมูลล่าสุดระหว่างที่ไฟล์ยังมาไม่ถึง → ไฟล์นั้นยังใช้ได้ ไม่ค้าง · ออกจากหน้าแล้วคิวหยุดและคืนหน่วยความจำ', async () => {
  const d = await openData(), ids = withSlots(d).slice(0, 4);
  putFiles(d, Object.fromEntries(ids.map((id, i) => [id, [['f' + i, i + '.jpg']]])));
  const ui = scoreUi(() => plain(d));
  await ui.open(); await ui.go(ids[0]);
  ui.P().conflict = 'edit';
  await ui.go(ids[0]);
  ui.el('sc-reload').on.click[0]({}); await flush(); await ui.tick();
  assert.equal(ui.calls.filter((c) => c[0] === 'apiReviewOpen').length, 2);
  ui.gate.shift().go(); await flush();
  assert.match(ui.body(), /<img class="sc-pv-img"/, 'ไฟล์ที่ขอก่อนโหลดใหม่ยังแสดงได้');
  assert.equal(ui.asked().filter((x) => x === 'f0').length, 1);
  const had = ui.P().files.f0.url, late = ui.gate.splice(0), n = ui.asked().length;
  ui.view.leave();
  assert.ok(ui.revoked.includes(had));
  late.forEach((g) => g.go()); await flush();
  assert.equal(ui.asked().length, n, 'ออกแล้วไม่โหลดต่อ');
  assert.deepEqual(Object.keys(ui.P().files), []);
});

test('หน้าให้คะแนน (KBS-143): กรรมการที่ขอถอนตัวแล้วไม่โหลดไฟล์ · คำขอที่ไม่มีไฟล์ไม่แสดงตัวนับ', async () => {
  const d = await openData(), [a] = withSlots(d);
  putFiles(d, { [a]: [['a1', 'ก.pdf']] });
  d.review.status = 'withdraw';
  let ui = scoreUi(() => plain(d));
  await ui.open(); await ui.tick();
  assert.deepEqual(ui.asked(), []);
  assert.equal(ui.el('sc-load').hidden, true);
  assert.equal(ui.warm(), 0);
  d.review.status = ''; d.files = {};
  ui = scoreUi(() => plain(d));
  await ui.open();
  assert.equal(ui.el('sc-load').hidden, true);
});
