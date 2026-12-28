// KBS-105: โหมดนำเสนอรายสถานประกอบการต่อคณะกรรมการใหญ่ — ผู้ดูแลและผู้บริหาร · เฉพาะคำขอที่กรรมการส่งผลแล้ว
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { makeStaffGas } from './staff-files.mjs';
import { allClean } from './case-helper.mjs';
import { seedState } from './seed.mjs';
import { makeDom, escH, flush } from './dom-fake.mjs';

const END_DAY = '2026-12-18';
const SEED = seedState({ n: 120, seed: 2570, endDay: END_DAY });
const STATE = JSON.stringify(SEED.state);
const SENT = SEED.manifest.filter((m) => m.status === 'submitted');
const plain = (x) => JSON.parse(JSON.stringify(x));
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function login(g, email) {
  g.call('apiRequestCode', email);
  const m = g.mails.filter((x) => x.to === email).pop();
  g.clock.advance(61 * 1000);
  return g.call('apiVerifyCode', email, /\b(\d{6})\b/.exec(m.body)[1]).token;
}
function full(award, pick) {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ข้อของผู้ดูแล (KBS-142)
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: pick === 'top' ? it.options.map((o) => o.id) : [it.options[it.options.length - 1].id] };
    else if (it.type === 'level') { const lv = it.levels[pick === 'top' ? 0 : it.levels.length - 1]; out[it.id] = { level: lv.id, score: pick === 'top' ? lv.hi : lv.lo }; }
    else { const os = it.options.filter((o) => !o.disqualify); const o = pick === 'top' ? os[0] : os[os.length - 1]; out[it.id] = { choice: o.id }; }
  }
  return out;
}
const filesOf = (g, id) => {
  const sh = g.sheets.get('ไฟล์แนบ'), head = sh.rows[0];
  const col = (k) => head.findIndex((h) => h === k);
  return sh.rows.slice(1).filter((r) => String(r[col('เลขคำขอ')]) === id)
    .map((r) => ({ slot: String(r[col('ช่องไฟล์')]), fileId: String(r[col('fileId')]) }));
};

/** A: ส่งผลสูง (มีความเห็น) · ส่งผลต่ำ · ยังให้คะแนนไม่เสร็จ — ทุกคำขอมีภาพประกอบครบ (seed) */
async function setup() {
  const g = await makeStaffGas({ fakeClock: true, fileBytes: () => [0xff, 0xd8, 0xff, 0xe0, 0, 0x10] });
  g.importState(JSON.parse(STATE));
  allClean(g);
  g.clock.offset = Date.parse(END_DAY + 'T12:00:00+07:00') - Date.now();
  const admin = login(g, 'admin@example.com');
  const rev = login(g, 'reviewer@example.com');
  const viewer = login(g, 'viewer@example.com');
  const A = SENT.filter((m) => m.award === 'A' && filesOf(g, m.id).some((f) => f.slot === 'ph-product')).slice(0, 3);
  assert.equal(A.length, 3, 'seed มีคำขอ A ที่แนบภาพประกอบ');
  g.call('apiAssign', admin, A.map((a) => ({ id: a.id, from: '' })), 'reviewer@example.com', '');
  const award = g.ctx.QA_AWARDS.annual;
  const score = (id, items, patch, submit) => {
    let r = g.call('apiReviewSave', rev, id, { items, ...patch }, g.call('apiReviewOpen', rev, id).review.updatedAt);
    if (submit) r = g.call('apiReviewSubmit', rev, id, r.review.updatedAt);
    return r;
  };
  const top = full(award, 'top');
  top['2.1'] = { ...top['2.1'], note: 'ห้องผลิตสะอาด แยกโซนชัดเจน' };
  score(A[0].id, top, { comment: 'เหมาะเป็นต้นแบบของจังหวัด' }, true);
  score(A[1].id, full(award, 'low'), {}, true);
  score(A[2].id, { '1.1': { pass: true } }, {}, false);
  return { g, admin, rev, viewer, A };
}

test('รายการนำเสนอ: เฉพาะคำขอที่ส่งผลแล้ว เรียงคะแนนมากไปน้อย ผู้ดูแลและผู้บริหารได้ชุดเดียวกัน · กรรมการเปิดไม่ได้', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const L = plain(g.call('apiPresentList', admin, 'A'));
  assert.deepEqual(L.apps.map((a) => a.id), [A[0].id, A[1].id], 'เฉพาะที่ส่งผลแล้ว คะแนนสูงก่อน');
  assert.equal(L.award.code, 'A');
  assert.equal(L.threshold, 70);
  const a = L.apps[0];
  assert.equal(a.total, 100);
  assert.equal(a.result, 'pass');
  assert.match(a.name, /^ทดสอบ วิสาหกิจชุมชน/);
  assert.ok(a.product && a.province && a.region >= 1 && a.region <= 13, 'ผลิตภัณฑ์ จังหวัด เขตสุขภาพ');
  assert.equal(a.secs.length, L.sections.length, 'คะแนนรายด้านครบทุกด้านที่มีคะแนน');
  assert.deepEqual(plain(g.call('apiPresentApp', viewer, a.id)).sections.filter((s) => s.max > 0).map((s) => s.score), a.secs, 'คะแนนรายด้านตรงกับรายละเอียด');
  assert.deepEqual(plain(g.call('apiPresentList', viewer, 'A')).apps, L.apps, 'ผู้บริหารเห็นชุดเดียวกัน');
  assert.deepEqual(plain(g.call('apiPresentList', admin, 'B')).apps, [], 'ประเภทที่ยังไม่มีผล');
  throws(() => g.call('apiPresentList', rev, 'A'), /สิทธิ์/);
  throws(() => g.call('apiPresentList', admin, 'X'), /ประเภทรางวัล/);
  const json = JSON.stringify(L);
  assert.equal(/0800\d{6}|test-\d{4}@|ทดสอบ ผู้ประสาน/.test(json), false, 'ไม่มีเบอร์ อีเมล ผู้ประสานงาน');
});

test('รายละเอียดสถานประกอบการ: คะแนนรายข้อ (ตนเอง/กรรมการ) ความเห็น ไฟล์หลักฐานต่อข้อ และภาพประกอบ 3 ภาพ', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const d = plain(g.call('apiPresentApp', viewer, A[0].id));
  assert.equal(d.app.id, A[0].id);
  assert.match(d.app.name, /^ทดสอบ วิสาหกิจชุมชน/);
  assert.equal(d.total, 100);
  assert.equal(d.result, 'pass');
  assert.equal(d.threshold, 70);
  assert.equal(d.comment, 'เหมาะเป็นต้นแบบของจังหวัด');
  assert.deepEqual(d.photos.map((p) => p.key), ['ph-product', 'ph-sign', 'ph-wide']);
  assert.ok(d.photos.every((p) => p.files.length >= 1 && p.files[0].id), 'ภาพครบ 3 ช่อง');
  const items = d.sections.flatMap((s) => s.items);
  const i21 = items.find((x) => x.id === '2.1');
  assert.equal(i21.rv, i21.max, 'กรรมการให้เต็ม');
  assert.equal(i21.note, 'ห้องผลิตสะอาด แยกโซนชัดเจน');
  assert.ok(typeof i21.self === 'object' && 'lo' in i21.self && 'hi' in i21.self, 'คะแนนประเมินตนเองเป็นช่วง');
  assert.ok(i21.label, 'ระดับ/ตัวเลือกที่กรรมการเลือก');
  const gate = items.find((x) => x.type === 'gate');
  assert.equal(gate.pass, true);
  assert.ok(items.some((x) => x.files.length > 0), 'มีไฟล์หลักฐานต่อข้อ');
  // KBS-120: ครบทุกข้อตามลำดับเกณฑ์ · แบบฟอร์มประวัติแยกมาอยู่ต้นลำดับ ไม่ซ้ำในข้อ 4.1
  assert.deepEqual(items.map((x) => x.id), plain(g.ctx.QA_AWARDS.annual.sections).flatMap((s) => s.items.map((x) => x.id)), 'ทุกข้อตามลำดับเกณฑ์');
  const hist = filesOf(g, A[0].id).filter((f) => f.slot === '4.1a').map((f) => f.fileId);
  assert.ok(hist.length, 'seed มีแบบฟอร์มประวัติ');
  assert.deepEqual(d.history.map((f) => f.id), hist);
  assert.equal(items.find((x) => x.id === '4.1').history, true);
  assert.ok(!items.some((x) => x.files.some((f) => hist.includes(f.id))), 'ประวัติไม่ขึ้นซ้ำในข้อ');
  assert.ok(items.every((x) => x.files.every((f) => f.slot)), 'ไฟล์บอกชื่อช่องแนบ');
  for (const s of d.sections.filter((x) => x.max > 0)) assert.equal(s.score, s.items.reduce((n, x) => n + (x.rv || 0), 0), s.title);
  const json = JSON.stringify(d);
  assert.equal(/0800\d{6}|test-\d{4}@|ทดสอบ ผู้ประสาน|ทดสอบ \d+ หมู่/.test(json), false, 'ไม่มีข้อมูลติดต่อหรือที่อยู่');
  assert.equal(json.includes('reviewer@example.com'), false, 'ไม่มีอีเมลกรรมการ');
  throws(() => g.call('apiPresentApp', admin, A[2].id), /ยังไม่ส่งผล/);
  throws(() => g.call('apiPresentApp', rev, A[0].id), /สิทธิ์/);
});

test('ไฟล์ในโหมดนำเสนอ: เปิดได้เฉพาะไฟล์ของคำขอที่ส่งผลแล้ว และไม่เปิดแชร์ใน Drive', async () => {
  const { g, admin, rev, viewer, A } = await setup();
  const ph = filesOf(g, A[0].id).find((f) => f.slot === 'ph-product');
  const f = plain(g.call('apiPresentFile', viewer, A[0].id, ph.fileId));
  assert.equal(f.id, ph.fileId);
  assert.match(f.mime, /^image\//);
  assert.equal(f.preview, true);
  assert.ok(f.b64.length > 0);
  const other = filesOf(g, A[1].id)[0];
  throws(() => g.call('apiPresentFile', admin, A[0].id, other.fileId), /ไม่พบไฟล์นี้ในคำขอ/);
  throws(() => g.call('apiPresentFile', admin, A[2].id, filesOf(g, A[2].id)[0].fileId), /ยังไม่ส่งผล/);
  throws(() => g.call('apiPresentFile', rev, A[0].id, ph.fileId), /สิทธิ์/);
});

test('คะแนนบนสไลด์ (KBS-120): ผู้ดูแลแก้หลังกรรมการส่งผล → รายชื่อและรายละเอียดเป็นค่าที่แก้ล่าสุด', async () => {
  const { g, admin, viewer, A } = await setup();
  const open = g.call('apiReviewOpen', admin, A[0].id);
  const it = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).find((x) => x.id === '2.1'), low = it.levels[it.levels.length - 1];
  g.call('apiReviewSave', admin, A[0].id, { items: { 2.1: { level: low.id, score: low.lo, note: 'แก้ตามมติที่ประชุม' } }, reason: 'มติที่ประชุม', reasons: { 2.1: 'มติที่ประชุม' } }, open.review.updatedAt);
  const d = plain(g.call('apiPresentApp', viewer, A[0].id)), x = d.sections.flatMap((s) => s.items).find((i) => i.id === '2.1');
  assert.equal(x.rv, low.lo);
  assert.equal(x.note, 'แก้ตามมติที่ประชุม');
  assert.equal(d.total, 100 - it.max + low.lo);
  assert.equal(plain(g.call('apiPresentList', viewer, 'A', { refresh: true })).apps.find((a) => a.id === A[0].id).total, d.total, 'รายชื่อตรงกับสไลด์');
});

test('รายการนำเสนอ (KBS-138): คำขอที่ไม่ผ่านคุณสมบัติอยู่ท้ายรายการแม้คะแนนสูงกว่า · ผ่านกลับมาแล้วเรียงตามคะแนนเหมือนเดิม', async () => {
  const { g, admin, viewer, A } = await setup();
  const setGate = (v) => g.call('apiReviewSave', admin, A[0].id, { items: { 1.1: v }, reason: 'มติที่ประชุม', reasons: { 1.1: 'มติที่ประชุม' } }, g.call('apiReviewOpen', admin, A[0].id).review.updatedAt);
  const list = () => plain(g.call('apiPresentList', viewer, 'A', { refresh: true })).apps.map((a) => [a.id, a.result]);
  assert.deepEqual(list().map((x) => x[0]), [A[0].id, A[1].id]);
  setGate({ pass: false, note: 'ใบอนุญาตหมดอายุ' });
  const L = plain(g.call('apiPresentList', viewer, 'A', { refresh: true })).apps;
  assert.deepEqual(L.map((a) => a.id), [A[1].id, A[0].id], 'ไม่ผ่านคุณสมบัติอยู่ท้าย');
  assert.equal(L[1].result, 'notQualified');
  assert.ok(L[1].total > L[0].total, 'คะแนนรวมยังสูงกว่า');
  setGate({ pass: true });
  assert.deepEqual(list(), [[A[0].id, 'pass'], [A[1].id, 'fail']]);
});

test('ตัวอ่าน PDF (KBS-120, KBS-124): เจ้าหน้าที่ที่เข้าระบบแล้วทุกบทบาท · ถอดแล้วได้ PDF.js ที่ครบไฟล์', async () => {
  const { g, rev, viewer } = await setup();
  throws(() => g.call('apiPresentPdfLib', 'bad'), /หมดเวลาเข้าระบบ/);
  const r = plain(g.call('apiPresentPdfLib', viewer));
  assert.deepEqual(plain(g.call('apiPresentPdfLib', rev)), r, 'กรรมการใช้ในหน้าให้คะแนน');
  for (const k of ['lib', 'worker']) assert.match(gunzipSync(Buffer.from(r[k], 'base64')).toString('utf8'), /Copyright \d+ Mozilla Foundation[\s\S]*export\{/, k);
  for (const f of ['pdflib', 'pdfworker']) assert.match(readFileSync(new URL('../src/' + f + '.html', import.meta.url), 'utf8').slice(0, 300), /PDF\.js [\d.]+ .*Apache License 2\.0/, 'มีข้อความลิขสิทธิ์');
  assert.doesNotMatch(readFileSync(new URL('../staff/s_index.html', import.meta.url), 'utf8'), /pdf(lib|worker)/, 'ไม่โหลดพร้อมหน้าเว็บ');
});

test('หน้าเว็บ: เมนูนำเสนอสำหรับผู้ดูแลและผู้บริหาร · ปุ่มลูกศรเปลี่ยนสไลด์ · Esc ออก · เลือกได้ 20 รายการแรกเป็นค่าเริ่มต้น', () => {
  const core = readFileSync(new URL('../staff/s_core.html', import.meta.url), 'utf8');
  assert.match(core, /id: 'present', label: 'นำเสนอคณะกรรมการ'/);
  assert.equal((core.match(/id: 'present'/g) || []).length, 2, 'ผู้ดูแลและผู้บริหาร');
  const page = readFileSync(new URL('../staff/s_present.html', import.meta.url), 'utf8');
  assert.match(page, /ArrowRight/);
  assert.match(page, /ArrowLeft/);
  assert.match(page, /Escape/);
  assert.match(page, /DEFAULT_PICK = 20/);
  const idx = readFileSync(new URL('../staff/s_index.html', import.meta.url), 'utf8');
  assert.match(idx, /include\('s_present'\)/);
});

/* ---------------- หน้าเว็บ (KBS-110): รัน s_present.html ใน vm กับ DOM จำลอง (dom-fake.mjs) ----------------
   API ตอบกลับใน setImmediate (ไม่ใช่ microtask) เพื่อให้เห็นการเรียกซ้ำเป็นรอบ ๆ แทนที่จะค้างทั้งเทสต์ */
/** เปิดหน้า "นำเสนอคณะกรรมการ" ด้วยข้อมูลจริงจาก fake GAS (routes แทนคำตอบบาง API ได้) */
function presentUi(g, token, routes = {}) {
  const { doc, byId, shell } = makeDom();
  const calls = [], held = [], announced = [], toasts = [], revoked = [];
  const fire = (el, type, more = {}) => { const ev = { type, target: el, preventDefault() {}, ...more }; for (let e = el; e; e = e.parent) (e.on[type] || []).forEach((f) => f(ev)); return ev; };
  let blobN = 0;
  const Staff = {
    esc: escH, icon: (n) => '<i data-i="' + n + '"></i>',
    fmt: { d1: (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1)), n: (v) => String(v) },
    views: {}, onReset() {}, announce: (t) => announced.push(t), toast: (m) => toasts.push(m), shell,
    S: { view: 'present' }, B: { awards: [{ code: 'A' }, { code: 'B' }], siteTitle: 'QA Award' },
    read: (...a) => Staff.call(...a),
    call(name, ...args) {
      calls.push([name, ...args]);
      const run = routes[name] || ((a, res) => res(plain(g.call(name, token, ...a))));
      return new Promise((res, rej) => setImmediate(() => {
        try { run(args, res, rej, (h) => held.push({ name, args, res, rej, ...h })); } catch (e) { rej(e); }
      }));
    }
  };
  const Review = {
    AWARD_CHIP: { A: 'ประจำปี', B: 'Best of the best', P: 'เศรษฐกิจฐานราก', E: 'ส่งออก' },
    pageHead: (t, l, id) => (id ? '<button type="button" id="' + id + '">โหลดใหม่</button>' : ''),
    awardChips: (cur) => Staff.B.awards.map((a) => '<button type="button" data-award="' + a.code + '" aria-pressed="' + (cur === a.code) + '"></button>').join(''), errBox: (m) => '<div role="alert">' + escH(m) + '</div>', loadingBox: () => '<div class="loading"></div>',
    orNone: (v) => (v ? escH(v) : '<span class="r-muted">ไม่ระบุ</span>'), productLabel: {}, restoreFilter() {}
  };
  const ctx = {
    Staff, Review, document: doc, window: { scrollY: 0, scrollTo() {}, QA_IMG: {}, addEventListener() {}, removeEventListener() {} }, QA_IMG: {},
    URL: { createObjectURL: () => 'blob:pr-' + (++blobN), revokeObjectURL: (u) => revoked.push(u) },
    Blob: class { constructor(p, o) { this.type = o && o.type; } arrayBuffer() { return ui.noBlob ? Promise.reject(new Error('NotReadableError')) : Promise.resolve(new ArrayBuffer(3)); } },
    getComputedStyle: () => ({ paddingLeft: '0px' }),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'), console: { ...console, warn() {} }, setTimeout, clearTimeout,
    // รูปแนวตั้ง/แนวนอน และ PDF จำลอง: กำหนดจากเทสต์ (ค่าเริ่มต้นแนวนอน · ไม่มีตัวอ่าน PDF)
    Image: class { set src(u) { this.naturalWidth = 3; this.naturalHeight = 2; setImmediate(() => this.onload()); } }
  };
  const src = ['src/pdf', 'staff/s_present'].map((f) => readFileSync(new URL('../' + f + '.html', import.meta.url), 'utf8').replace(/<\/?script>/g, '')).join('\n');
  runInNewContext(src + '\n;globalThis.Present = Present; globalThis.PdfView = PdfView;', ctx);
  const ui = {
    P: ctx.Present.P, pdf: ctx.PdfView, view: Staff.views.present, doc, calls, held, announced, toasts, revoked,
    el: (id) => byId.get(id) || null,
    fire, click: (el) => fire(el, 'click'),
    /** กดตัวเลือกในฟอร์มปรับคะแนน (f = data-f) · พิมพ์เหตุผล */
    choose(f, checked = true) { const el = byId.get('pr-panel').querySelectorAll('input[data-f]').find((x) => x.getAttribute('data-f') === f); assert.ok(el, 'มีตัวเลือก ' + f); el.checked = checked; el.focus(); fire(el, 'change'); },
    why(t) { const el = byId.get('pr-why'); el.value = t; el.focus(); fire(el, 'input'); },
    /** ปุ่มซูม: out / in / fit */
    zoom(act, root = 'pr-slide') { const b = byId.get(root).querySelector('button[data-zact="' + act + '"]'); assert.equal(b.disabled, false, 'ปุ่ม ' + act + ' กดได้'); fire(b, 'click'); },
    key(k, opt = {}) {
      const ev = { key: k, shiftKey: !!opt.shift, target: doc.activeElement || doc.body, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      doc.keys.slice().forEach((f) => f(ev));
      return ev;
    },
    slide: () => byId.get('pr-slide').innerHTML,
    count: (name, id) => calls.filter((c) => c[0] === name && (id === undefined || c[1] === id)).length,
    /** กดเลือกประเภทรางวัล (KBS-143: ไม่มีประเภทที่เลือกไว้ให้) */
    async award(code = 'A') { ui.click(byId.get('main').querySelector('button[data-award="' + code + '"]')); await flush(); },
    /** ออกจากเมนูแบบเดียวกับ leaveView ใน s_core */
    leave() { Staff.views.present.leave(); Staff.S.view = ''; },
    async show() { Staff.S.view = 'present'; Staff.views.present.show(); await flush(); if (!ui.P.award) await ui.award(); },
    async open(ids) {
      await ui.show();
      if (ids) ui.P.pick.A = Object.fromEntries(ids.map((id) => [id, true]));
      const start = byId.get('pr-start'); start.focus(); ui.click(start);
      await flush(30);
    },
    pos: () => byId.get('pr-pos').textContent,
    steps: (n) => ui.P.det[ui.P.deck.apps[n].id].steps,
    /** ไปรายที่ n (เริ่ม 0) ลำดับ kind หรือเลขข้อ ผ่านช่องเลือกบนแถบควบคุม */
    async to(n, want) {
      const pick = async (id, v) => { const el = byId.get(id); el.value = String(v); el.on.change.forEach((f) => f({ target: el })); await flush(30); };
      await pick('pr-jump', n + 1);
      if (want) await pick('pr-step', ui.steps(n).findIndex((s) => s.kind === want || (s.x && s.x.id === want)));
    }
  };
  return ui;
}
const zoomBtns = (ui) => ui.el('pr-slide').querySelectorAll('button[data-zoom]');
const officeFile = (id) => ({ id, name: id + '.docx', sizeKb: 1, slot: 'เอกสาร', extra: false });
/** คำตอบ apiPresentApp ที่แทนไฟล์ของข้อ (files = {เลขข้อ: [ไฟล์]}) · ข้ออื่นไม่มีไฟล์ */
const withFiles = (g, token, files, history = []) => (a, res) => {
  const d = plain(g.call('apiPresentApp', token, ...a));
  d.history = history;
  d.sections.forEach((s) => s.items.forEach((x) => { x.files = files[x.id] || []; }));
  res(d);
};

test('สไลด์ (12): รายละเอียดรายแรกโหลดเสร็จขณะอยู่หน้าแรก ไม่กลายเป็นข้อผิดพลาด และภาพประกอบโหลดได้', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin);
  await ui.open();
  assert.equal(ui.P.deck.n, -1, 'ยังอยู่หน้าแรก');
  const x = ui.P.det[A[0].id];
  assert.equal(x && x.state, 'ok', 'โหลดสำเร็จต้องเป็น ok ไม่ใช่ err (' + (x && x.msg) + ')');
  assert.ok(ui.count('apiPresentPdfLib') <= 3, 'ตัวอ่าน PDF ที่โหลดไม่สำเร็จไม่ถูกขอซ้ำทุกไฟล์');
  const photos = x.d.photos.map((p) => p.files[0].id);
  assert.ok(photos.length && photos.every((f) => ui.P.F[f] && ui.P.F[f].state === 'ok'), 'ภาพประกอบโหลดสำเร็จ');
});

test('สไลด์ (19): เซิร์ฟเวอร์ปฏิเสธต่อเนื่อง → เรียก API ครั้งเดียว จนกว่าจะกด "ลองอีกครั้ง"', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin, { apiPresentApp: (a, res, rej) => rej(new Error('คำขอนี้ถูกปลดล็อกแล้ว')) });
  await ui.open();
  await ui.to(0);
  const n = ui.count('apiPresentApp', A[0].id);
  await flush(30);
  assert.equal(ui.count('apiPresentApp', A[0].id), n, 'ไม่วนเรียกซ้ำเอง');
  assert.ok(n <= 3, 'หน้าเลือก 1 ครั้ง อ่านใหม่ตอนเริ่ม 1 ครั้ง ลองใหม่เมื่อถึงรายนั้น 1 ครั้ง: ' + n);
  assert.match(ui.slide(), /คำขอนี้ถูกปลดล็อกแล้ว/);
  const again = ui.el('pr-slide').querySelector('button[data-again]');
  assert.ok(again, 'มีปุ่มลองอีกครั้ง');
  ui.click(again);
  await flush(12);
  assert.equal(ui.count('apiPresentApp', A[0].id), n + 1, 'กดลองอีกครั้ง = เรียกเพิ่ม 1 ครั้ง');
  assert.equal(ui.P.det[A[0].id].state, 'err');
});

test('สไลด์ (15): อันดับมาจากรายชื่อทั้งหมด ไม่ใช่ลำดับในชุดที่เลือก', async () => {
  const { g, admin } = await setup();
  const apps = [90, 80, 70, 60, 50].map((t, i) => ({ id: 'QA70-A-900' + i, name: 'ราย ' + i, product: 'food', province: '', region: 0, total: t, result: t >= 70 ? 'pass' : 'fail', secs: [] }));
  const ui = presentUi(g, admin, {
    apiPresentList: (a, res) => res({ generatedAt: 0, award: { code: 'A' }, threshold: 70, sections: [], apps: plain(apps) }),
    apiPresentApp: (a, res, rej, hold) => hold({})
  });
  await ui.open([apps[2].id, apps[4].id]);
  await ui.to(0);
  assert.match(ui.slide(), /อันดับ <b class="tnum">3<\/b> จาก 5/);
  await ui.to(1);
  assert.match(ui.slide(), /อันดับ <b class="tnum">5<\/b> จาก 5/);
});

/** รายชื่อจำลอง: rows = [[คะแนน, ผล], …] */
const listOf = (rows) => rows.map(([total, result], i) => ({ id: 'QA70-A-' + (9000 + i), name: 'ราย ' + i, product: 'food', province: '', region: 0, total, result, secs: [] }));
const listUi = (g, token, apps) => presentUi(g, token, {
  apiPresentList: (a, res) => res({ generatedAt: 0, award: { code: 'A' }, threshold: 70, sections: [], apps: plain(apps) }),
  apiPresentApp: (a, res, rej, hold) => hold({})
});
const mainHtml = (ui) => ui.doc.getElementById('main').innerHTML;
/** ช่องอันดับในตารางหน้าเลือก ตามลำดับแถว */
const rankCells = (ui) => [...mainHtml(ui).matchAll(/data-pick="([^"]+)"[^>]*><\/td><td class="n tnum">([^<]*)<\/td>/g)].map((m) => [m[1], m[2]]);

test('อันดับ (KBS-138): ไม่ผ่านคุณสมบัติไม่มีอันดับ อยู่ท้ายรายการใต้แถวหัวข้อ · จำนวนที่เทียบนับเฉพาะรายที่มีอันดับ', async () => {
  const { g, admin } = await setup();
  const apps = listOf([[95, 'notQualified'], [90, 'pass'], [80, 'pass'], [60, 'fail'], [40, 'notQualified']]);
  const ui = listUi(g, admin, apps), id = (i) => apps[i].id;
  await ui.open([id(0), id(2), id(3)]);
  assert.deepEqual(rankCells(ui), [[id(1), '1'], [id(2), '2'], [id(3), '3'], [id(0), '—'], [id(4), '—']]);
  const html = mainHtml(ui), at = html.indexOf('p-group');
  assert.ok(at > html.indexOf(id(3)) && at < html.indexOf(id(0)), 'หัวข้อกลุ่มคั่นก่อนรายที่ไม่ผ่านคุณสมบัติ');
  assert.match(html.slice(at), /ไม่ผ่านคุณสมบัติ \/ เข้าข้อตัดสิทธิ์/);
  assert.deepEqual(ui.P.deck.apps.map((a) => a.id), [id(2), id(3), id(0)], 'นำเสนอรายที่ไม่ผ่านคุณสมบัติท้ายสุด');
  assert.match(ui.slide(), new RegExp('ราย 0</button> <span class="tnum">95\\.0</span> <span class="pr-cut">ไม่ผ่านคุณสมบัติ</span>'), 'หน้าแรกบอกด้วย');
  assert.equal((ui.slide().match(/pr-cut/g) || []).length, 1);
  await ui.to(0);
  assert.match(ui.slide(), /อันดับ <b class="tnum">2<\/b> จาก 3</);
  await ui.to(2);
  assert.match(ui.slide(), /<span class="pr-cut">ไม่ผ่านคุณสมบัติ<\/span>/);
  assert.doesNotMatch(ui.slide(), /อันดับ/);
});

test('ค่าเริ่มต้น (KBS-138): 20 รายการแรกไม่รวมรายที่ไม่ผ่านคุณสมบัติ แต่ติ๊กเพิ่มเองได้ · ปุ่มเลือกอันดับแรกใช้กติกาเดียวกัน', async () => {
  const { g, admin } = await setup();
  const show = async (ui) => { await ui.show(); return () => Object.keys(ui.P.pick.A).sort(); };
  const nq = [[99, 'notQualified'], [98, 'notQualified']];
  const many = listOf([...nq, ...Array.from({ length: 23 }, (_, i) => [90 - i, i < 21 ? 'pass' : 'fail'])]);
  let ui = listUi(g, admin, many), picks = await show(ui);
  const first20 = many.slice(2, 22).map((a) => a.id);
  assert.deepEqual(picks(), first20, 'ครบ 20 จากรายที่มีอันดับ');
  assert.match(mainHtml(ui), /เลือก 20 อันดับแรก/);
  const ck = ui.el('pr-ck-' + many[0].id);
  ck.checked = true; ui.fire(ck, 'change');
  assert.deepEqual(picks(), [many[0].id, ...first20], 'ติ๊กรายที่ไม่ผ่านคุณสมบัติเพิ่มเองได้');
  ui.click(ui.el('pr-top'));
  assert.deepEqual(picks(), first20);

  const few = listOf([...nq, [80, 'pass'], [50, 'fail']]);
  ui = listUi(g, admin, few); picks = await show(ui);
  assert.deepEqual(picks(), [few[2].id, few[3].id], 'มีอันดับไม่ถึง 20 ก็ไม่เติมด้วยรายที่ไม่ผ่านคุณสมบัติ');
  assert.match(mainHtml(ui), /เลือก 2 อันดับแรก/);

  ui = listUi(g, admin, listOf(nq)); picks = await show(ui);
  assert.deepEqual(picks(), []);
  assert.equal(ui.el('pr-top').disabled, true, 'ไม่มีรายที่มีอันดับ → ปุ่มกดไม่ได้');
  assert.equal(ui.el('pr-start').disabled, true);
});

test('สไลด์ (16): คุณสมบัติ 3 สถานะ (ผ่าน / ไม่ผ่าน / ไม่ได้ประเมิน) และความเห็นของข้อคุณสมบัติที่ผ่าน', async () => {
  const { g, admin, rev, A } = await setup();
  const gates = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).filter((x) => x.type === 'gate').map((x) => x.id);
  const items = { [gates[0]]: { pass: true, note: 'ใบอนุญาตครบ ยังไม่หมดอายุ' }, [gates[1]]: { pass: false, note: 'ไม่พบหลักฐานคุณภาพการผลิต' } };
  let r = g.call('apiReviewSave', rev, A[2].id, { items }, g.call('apiReviewOpen', rev, A[2].id).review.updatedAt);
  g.call('apiReviewSubmit', rev, A[2].id, r.review.updatedAt);
  const d = plain(g.call('apiPresentApp', admin, A[2].id));
  const gi = d.sections.flatMap((s) => s.items).filter((x) => x.type === 'gate');
  assert.deepEqual(gi.map((x) => x.pass), [true, false, null, null, null, true], 'ข้อที่ไม่ได้ประเมินเป็น null · ข้อ 1.6 ผู้ดูแลตรวจแล้ว (KBS-142)');
  assert.equal(d.result, 'notQualified');

  const ui = presentUi(g, admin);
  await ui.open([A[2].id]);
  await ui.to(0);
  assert.match(ui.slide(), /ไม่ได้ประเมิน 3 ข้อ/, 'ภาพรวมบอกจำนวนข้อที่ไม่ได้ประเมิน');
  await ui.to(0, 'items');
  const html = ui.slide();
  assert.match(html, new RegExp('<span class="ok">' + gates[0] + ' ผ่าน</span>'));
  assert.match(html, new RegExp('<span class="no">' + gates[1] + ' ไม่ผ่าน</span>'));
  assert.match(html, new RegExp('<span class="na">' + gates[2] + ' ไม่ได้ประเมิน</span>'));
  await ui.to(0, gates[0]);
  assert.match(ui.slide(), /ใบอนุญาตครบ ยังไม่หมดอายุ/, 'ความเห็นข้อคุณสมบัติที่ผ่านอยู่ในสไลด์ของข้อ');
  await ui.to(0, 'talk');
  assert.match(ui.slide(), /ไม่พบหลักฐานคุณภาพการผลิต/);
  assert.doesNotMatch(ui.slide(), /ใบอนุญาตครบ ยังไม่หมดอายุ/, 'ประเด็นพิจารณามีเฉพาะข้อที่มีปัญหา');
  const css = readFileSync(new URL('../staff/s_css.html', import.meta.url), 'utf8');
  assert.match(css, /\.pr-gate \.na \{ color: var\(--muted-text\)/);
});

test('สไลด์ (13, KBS-143): โหลดรายชื่อใหม่แล้วรายละเอียดที่คะแนนเปลี่ยนถูกโหลดใหม่ ไฟล์เดิมใช้ต่อ · รายที่หายไปคืน blob · ออกจากหน้าระหว่างโหลดไม่ค้างสถานะ', async () => {
  const { g, admin, A } = await setup();
  let bump = null, gone = ''; // จำลองผู้ดูแลแก้คะแนน A[0] · รายที่ถูกปลดล็อก
  const ui = presentUi(g, admin, {
    apiPresentList: (a, res) => {
      const L = plain(g.call('apiPresentList', admin, ...a));
      if (gone) L.apps = L.apps.filter((x) => x.id !== gone);
      if (bump) L.apps.forEach((x) => { if (x.id === bump.id) { x.total = bump.total; x.upd = '2026-12-18T13:00'; } });
      res(L);
    },
    apiPresentApp: (a, res) => {
      const d = plain(g.call('apiPresentApp', admin, ...a));
      if (bump && a[0] === bump.id) d.total = bump.total;
      res(d);
    }
  });
  await ui.open();
  assert.equal(ui.P.det[A[0].id].state, 'ok');
  await ui.to(1); // รายที่สองโหลดแล้วด้วย
  assert.equal(ui.P.det[A[1].id].state, 'ok');
  const urls = (id) => Object.values(ui.P.F).filter((f) => f.app === id).map((f) => f.url), files = () => ui.count('apiPresentFile');
  assert.ok(urls(A[0].id).length, 'ไฟล์รู้ว่าเป็นของคำขอใด');
  ui.key('Escape');
  await flush(60);
  bump = { id: A[0].id, total: 90 };
  const had = ui.count('apiPresentApp', A[0].id), other = ui.count('apiPresentApp', A[1].id), loaded = files();
  ui.view.show(); await flush(30); // เปิดเมนูอีกครั้ง (ไม่กดโหลดใหม่) จำประเภทเดิม
  assert.equal(ui.count('apiPresentApp', A[0].id), had + 1, 'คะแนนเปลี่ยน → อ่านรายละเอียดใหม่');
  assert.equal(ui.count('apiPresentApp', A[1].id), other, 'รายที่ไม่เปลี่ยนใช้ของเดิม');
  assert.equal(files(), loaded, 'ไฟล์ที่โหลดไว้แล้วไม่โหลดซ้ำ');
  const start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(0);
  assert.equal(ui.P.det[A[0].id].d.total, 90);
  assert.match(ui.slide(), /<span class="tnum">90\.0<\/span>/, 'สไลด์แสดงคะแนนใหม่');
  ui.key('Escape');
  const second = urls(A[1].id), before = ui.count('apiPresentApp', A[0].id);
  gone = A[1].id;
  ui.click(ui.el('pr-reload')); await flush(30);
  assert.equal(ui.count('apiPresentApp', A[0].id), before + 1, 'กดโหลดใหม่ → อ่านรายละเอียดใหม่ทุกราย');
  assert.equal(files(), loaded);
  assert.ok(second.length && second.every((u) => ui.revoked.includes(u)), 'รายที่ไม่อยู่ในรายชื่อแล้ว คืน blob');

  // ออกจากเมนูระหว่างโหลด → คำตอบเก่าไม่ทำให้ค้าง "กำลังโหลด"
  const ui2 = presentUi(g, admin, { apiPresentApp: (a, res, rej, hold) => hold({}) });
  await ui2.open();
  assert.equal(ui2.P.det[A[0].id].state, 'loading');
  ui2.leave();
  ui2.held.forEach((h) => h.rej(Object.assign(new Error('คำตอบเก่า'), { stale: true })));
  await flush();
  assert.equal(ui2.P.det[A[0].id], undefined, 'ไม่ค้างสถานะกำลังโหลด');
  const n = ui2.count('apiPresentApp', A[0].id);
  await ui2.open();
  assert.ok(ui2.count('apiPresentApp', A[0].id) > n, 'กลับเข้ามาแล้วโหลดใหม่');
});

test('สไลด์ (14): เปิดไฟล์แล้วเปลี่ยนสไลด์ก่อนโหลดเสร็จ → ไม่แสดงไฟล์ของรายเดิมทับสไลด์ใหม่', async () => {
  const { g, admin, A } = await setup();
  const real = filesOf(g, A[0].id).find((f) => f.slot === 'ph-product').fileId, get = () => plain(g.call('apiPresentFile', admin, A[0].id, real));
  const ui = presentUi(g, admin, {
    apiPresentApp: withFiles(g, admin, { '1.2': [officeFile('W')] }),
    apiPresentFile: (a, res, rej, hold) => (a[1] === 'W' ? hold({ go: () => res({ ...get(), id: 'W', name: 'W.docx', mime: 'application/msword' }) }) : res(get()))
  });
  await ui.open();
  await ui.to(0, '1.2');
  assert.equal(ui.count('apiPresentFile'), new Set(ui.calls.filter((c) => c[0] === 'apiPresentFile').map((c) => c[2])).size, 'แต่ละไฟล์โหลดครั้งเดียว');
  assert.equal(ui.held.length, 0, 'ไฟล์ Word ไม่โหลดจนกว่าจะกดเปิด');
  const b = ui.el('pr-slide').querySelector('button[data-file]');
  assert.ok(b, 'ไฟล์ Word มีปุ่มเปิดไฟล์');
  ui.click(b);
  await flush();
  assert.equal(ui.held.length, 1, 'ไฟล์กำลังโหลด');
  ui.key('ArrowDown');
  ui.held[0].go();
  await flush(30);
  assert.match(ui.pos(), /^ข้อ 1\.3 /);
  assert.equal(ui.el('pr-view').hidden, true, 'ไม่เปิดกรอบไฟล์บนสไลด์ใหม่');
  ui.key('ArrowUp');
  ui.click(ui.el('pr-slide').querySelector('button[data-file]'));
  await flush(30);
  assert.equal(ui.el('pr-view').hidden, false, 'กดอีกครั้งเปิดได้ทันที');
  assert.match(ui.el('pr-view').innerHTML, /target="_blank"/);
});

test('สไลด์ (18): กรอบขยายเป็น dialog มีวง Tab ของตัวเอง พื้นหลัง inert และปิดแล้วโฟกัสกลับปุ่มที่เปิด', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin);
  await ui.open();
  await ui.to(0);
  assert.equal(zoomBtns(ui).length, 3, 'ภาพประกอบ 3 ภาพกดขยายได้');
  const b = zoomBtns(ui)[1];
  b.focus(); ui.click(b);
  const v = ui.el('pr-view');
  assert.equal(v.hidden, false, 'เปิดกรอบขยาย');
  assert.equal(v.getAttribute('role'), 'dialog');
  assert.equal(v.getAttribute('aria-modal'), 'true');
  assert.ok(ui.el(v.getAttribute('aria-labelledby')), 'มีชื่อ dialog');
  assert.equal(ui.el('pr-slide').inert, true, 'สไลด์ข้างหลัง inert');
  assert.equal(ui.el('pr-ctrl').inert, true, 'แถบควบคุมข้างหลัง inert');
  const x = ui.el('pr-view-x'), first = v.querySelector('button[data-zact="in"]');
  assert.equal(ui.doc.activeElement, x);
  let ev = ui.key('Tab');
  assert.ok(ev.defaultPrevented && ui.doc.activeElement === first, 'Tab จากปุ่มสุดท้ายวนกลับปุ่มแรกในกรอบ (ซูมเข้า)');
  ev = ui.key('Tab', { shift: true });
  assert.ok(ev.defaultPrevented && ui.doc.activeElement === x, 'Shift+Tab จากปุ่มแรกวนไปปุ่มสุดท้ายในกรอบ');
  ui.key('ArrowDown');
  assert.equal(v.hidden, false, 'ลูกศรลงในกรอบขยาย = เลื่อนอ่าน ไม่เปลี่ยนสไลด์');
  ui.key('Escape');
  assert.equal(v.hidden, true);
  assert.equal(ui.el('pr-slide').inert, false);
  assert.equal(ui.el('pr-ctrl').inert, false);
  assert.equal(ui.doc.activeElement, b, 'โฟกัสกลับปุ่มที่เปิด');
  assert.ok(ui.P.deck, 'Esc ครั้งแรกปิดเฉพาะกรอบ');
});

test('ลำดับสไลด์ (KBS-120): ภาพรวม → ประวัติ → ทุกข้อเริ่มที่ 1.1 → สรุป → ความเห็น · ข้อไม่มีไฟล์ก็ยังมีสไลด์', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, { apiPresentApp: withFiles(g, admin, {}, [officeFile('H')]) });
  await ui.open();
  const ids = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items.map((x) => x.id)), seen = [];
  ui.key('ArrowRight');
  for (let i = 0; i < ids.length + 4; i++) { await flush(12); seen.push([ui.P.deck.n, ui.P.deck.k, ui.pos()]); if (i < ids.length + 3) ui.key('ArrowRight'); }
  assert.deepEqual(seen.map((x) => x[2]), ['ภาพรวม', 'ประวัติ', ...ids.map((id, i) => 'ข้อ ' + id + ' (' + (i + 1) + '/' + ids.length + ')'), 'สรุป', 'สรุป']);
  ui.key('ArrowRight'); await flush(12);
  assert.deepEqual([ui.P.deck.n, ui.pos()], [1, 'ภาพรวม'], 'หมดรายแรกแล้วต่อรายที่สอง');
  await ui.to(0, '4.1');
  assert.match(ui.slide(), /แสดงไว้ต้นลำดับของรายนี้/, 'ข้อประวัติชี้กลับไปต้นลำดับ');
  ui.key('End'); await flush();
  assert.equal(ui.el('pr-next').disabled, true);
});

test('หน้าของข้อ (KBS-120, KBS-134): PDF และรูปแนวตั้งแสดงหน้าละ 1 ชิ้น ไม่วางคู่ · → ทีละหน้า · ↓ ข้ามข้อ · ← กลับมาหน้าสุดท้าย · ไฟล์ยังไม่มาถึงไม่ข้ามเอง', async () => {
  const { g, admin } = await setup();
  const f = (id, name) => ({ id, name, sizeKb: 1, slot: 'หลักฐาน', extra: false }), waiting = {};
  const ui = presentUi(g, admin, {
    apiPresentApp: withFiles(g, admin, { '2.1': [f('P5', 'ก.pdf'), f('J1', 'ข.jpg')], '2.2': [f('X', 'ค.pdf')] }),
    apiPresentFile: (a, res, rej) => {
      const go = () => (a[1] === 'X' ? rej(new Error('เปิดไฟล์ไม่ได้')) : res({ id: a[1], name: a[1], mime: a[1] === 'P5' ? 'application/pdf' : 'image/jpeg', size: 10, preview: true, b64: 'AAAA' }));
      if (a[1] === 'P5') waiting.go = go; else go();
    }
  });
  let destroyed = 0;
  ui.pdf.read = async (x) => { x.doc = { destroy() { destroyed++; }, getPage: async () => ({ getViewport: () => ({ width: 2, height: 3 }) }) }; x.pages = Array.from({ length: 5 }, () => ({ tall: true, w: 2, h: 3 })); };
  await ui.open();
  await ui.to(0, '2.1');
  assert.match(ui.slide(), /aria-busy="true"/);
  ui.key('ArrowRight');
  assert.match(ui.pos(), /^ข้อ 2\.1 /, 'กำลังโหลด → ไม่ข้ามไฟล์');
  assert.match(ui.toasts.join(), /กำลังโหลดไฟล์/);
  waiting.go(); await flush(30);
  const canv = () => ui.el('pr-slide').querySelectorAll('canvas[data-pdf]').map((c) => c.getAttribute('data-pdf'));
  assert.match(ui.pos(), /หน้า 1\/6$/, 'PDF 5 หน้า + รูป 1');
  assert.deepEqual(canv(), ['P5:0'], 'หน้าแนวตั้งไม่วางคู่');
  // KBS-123: กรอบหน้า PDF ใช้ PageDown เลื่อนอ่าน ไม่เปลี่ยนสไลด์
  ui.click(zoomBtns(ui)[0]);
  assert.ok(ui.el('pr-view-b'), 'เปิดกรอบหน้า PDF');
  assert.equal(ui.key('PageDown').defaultPrevented, false);
  assert.equal(ui.el('pr-view').hidden, false);
  ui.key('Escape');
  ui.key('ArrowRight');
  assert.deepEqual(canv(), ['P5:1']);
  for (let i = 0; i < 3; i++) ui.key('ArrowRight');
  assert.deepEqual(canv(), ['P5:4']);
  ui.key('ArrowRight');
  assert.match(ui.pos(), /หน้า 6\/6$/);
  assert.match(ui.slide(), /<img /);
  ui.key('ArrowRight'); await flush(30);
  assert.match(ui.pos(), /^ข้อ 2\.2 /);
  assert.match(ui.slide(), /เปิดไฟล์ไม่ได้/);
  const n = ui.count('apiPresentFile');
  await flush(30);
  assert.equal(ui.count('apiPresentFile'), n, 'ไฟล์ที่โหลดไม่สำเร็จไม่วนโหลดเอง');
  ui.key('ArrowLeft');
  assert.match(ui.pos(), /^ข้อ 2\.1 .*หน้า 6\/6$/, 'ย้อนกลับมาหน้าสุดท้ายของข้อก่อน');
  ui.key('ArrowDown'); ui.key('ArrowUp');
  assert.match(ui.pos(), /^ข้อ 2\.1 .*หน้า 1\/6$/, '↑ ไปต้นข้อก่อน');
  ui.leave();
  assert.equal(destroyed, 1, 'ออกจากหน้าแล้วคืนหน่วยความจำของ PDF');
});

test('เริ่มนำเสนอ (KBS-120): อ่านรายชื่อและคะแนนใหม่ทุกครั้ง · รายที่ถูกปลดล็อกตัดออก · โหลดไม่สำเร็จกดลองอีกครั้งได้', async () => {
  const { g, admin, A } = await setup();
  let mode = 'ok';
  const ui = presentUi(g, admin, {
    apiPresentList: (a, res, rej) => {
      if (mode === 'err') return rej(new Error('เครือข่ายขัดข้อง'));
      const L = plain(g.call('apiPresentList', admin, ...a));
      if (mode === 'less') L.apps = L.apps.filter((x) => x.id !== A[1].id);
      res(L);
    }
  });
  await ui.show();
  mode = 'err';
  const start = ui.el('pr-start'); start.focus(); ui.click(start); await flush();
  assert.match(ui.slide(), /เครือข่ายขัดข้อง/);
  ui.key('ArrowRight');
  assert.equal(ui.P.deck.n, -1, 'ยังไม่มีคะแนนล่าสุด → ไม่เริ่มสไลด์');
  mode = 'less';
  ui.click(ui.el('pr-slide').querySelector('button[data-relist]')); await flush(30);
  assert.deepEqual(ui.P.deck.apps.map((a) => a.id), [A[0].id]);
  assert.match(ui.toasts.join(), /ตัดออก 1 ราย/);
  assert.deepEqual(plain(ui.calls.filter((c) => c[0] === 'apiPresentList').pop().slice(1)), ['A', { refresh: true }]);
});

/** กรอบอื่นเหลือภาพเดียว (A, B มีภาพรายผลิตภัณฑ์ต่อท้ายภาพรวม — KBS-139) */
const onlySign = (d, files) => { d.photos.forEach((p, i) => { p.files = i === 1 ? files : p.files.slice(0, 1); }); };
/** ช่องภาพช่องที่ 2 (เห็นป้ายชื่อ) มีหลายภาพ · ไฟล์ปลอมตอบเป็นรูป ยกเว้นที่กำหนดให้ค้างหรือล้ม */
const manyPhotos = (g, token, files) => ({
  apiPresentApp: (a, res) => { const d = plain(g.call('apiPresentApp', token, ...a)); onlySign(d, files); res(d); }
});
const photoFile = (id, extra = false) => ({ id, name: id + '.jpg', sizeKb: 1, slot: 'ภาพสถานที่ผลิต เห็นป้ายชื่อ', extra });
const imgOut = (id) => ({ id, name: id + '.jpg', mime: 'image/jpeg', size: 3, preview: true, b64: 'AAAA' });

test('ภาพประกอบหลายภาพ (KBS-122): บอกจำนวนที่เหลือ กดดูได้ทุกภาพของช่อง ด้วยปุ่ม ลูกศร และรีโมต แล้วโฟกัสกลับที่เดิม', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, { ...manyPhotos(g, admin, [photoFile('ph1'), photoFile('ph2', true), photoFile('ph3')]), apiPresentFile: (a, res) => res(imgOut(a[1])) });
  await ui.open(); await ui.to(0);
  const more = ui.el('pr-slide').querySelectorAll('button[data-photos]');
  assert.equal(more.length, 1, 'ช่องที่มีภาพเดียวไม่มีปุ่ม');
  assert.match(ui.slide(), /ดูทั้งหมด 3 ภาพ/);
  assert.ok(['ph2', 'ph3'].every((id) => ui.P.F[id] && ui.P.F[id].state === 'ok'), 'ภาพที่เหลือโหลดไว้แล้ว เปิดดูไม่ต้องรอ (KBS-143)');
  more[0].focus(); ui.click(more[0]); await flush(30);
  const v = ui.el('pr-view');
  assert.equal(v.hidden, false);
  assert.match(v.innerHTML, /เห็นป้ายชื่อ · ภาพ 1\/3/);
  assert.equal(ui.el('pr-ph-prev').disabled, true, 'ภาพแรกย้อนไม่ได้');
  ui.click(ui.el('pr-ph-next')); await flush(30);
  assert.match(v.innerHTML, /ภาพ 2\/3/);
  assert.match(v.innerHTML, /ส่งเพิ่ม/);
  assert.match(v.innerHTML, /<img /);
  assert.equal(ui.doc.activeElement, ui.el('pr-ph-next'), 'กดต่อได้ทันที');
  assert.ok(ui.key('PageDown').defaultPrevented); await flush(30);
  assert.match(v.innerHTML, /ภาพ 3\/3/);
  assert.equal(ui.el('pr-ph-next').disabled, true);
  ui.key('ArrowLeft'); await flush(30);
  assert.match(v.innerHTML, /ภาพ 2\/3/);
  assert.equal(ui.P.deck.k, 0, 'ยังอยู่สไลด์เดิม');
  ui.key('Escape');
  assert.equal(v.hidden, true);
  assert.equal(ui.doc.activeElement, more[0], 'โฟกัสกลับปุ่มที่เปิด');
  // กดที่ตัวภาพก็ดูได้ครบ · ภาพสุดท้ายกดถัดไป = สไลด์ถัดไปตามเดิม
  ui.click(zoomBtns(ui)[1]); await flush(30);
  assert.match(v.innerHTML, /ภาพ 1\/3/);
  for (let i = 0; i < 3; i++) { ui.key('ArrowRight'); await flush(30); }
  assert.equal(v.hidden, true);
  assert.equal(ui.P.deck.k, 1, 'หมดภาพแล้วไปสไลด์ถัดไป');
});

test('รีโมตพรีเซนต์ในกรอบขยายภาพ (KBS-123): หมดภาพแล้ว PageDown/PageUp เปลี่ยนสไลด์เหมือนลูกศร', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, { ...manyPhotos(g, admin, [photoFile('ph1'), photoFile('ph2')]), apiPresentFile: (a, res) => res(imgOut(a[1])) });
  await ui.open(); await ui.to(0);
  const v = ui.el('pr-view'), more = () => ui.el('pr-slide').querySelector('button[data-photos]');
  ui.click(more()); await flush(30);
  ui.key('PageDown'); await flush(30);
  assert.match(v.innerHTML, /ภาพ 2\/2/);
  assert.ok(ui.key('PageDown').defaultPrevented); await flush(30);
  assert.equal(v.hidden, true, 'ภาพสุดท้าย → ปิดกรอบ');
  assert.equal(ui.P.deck.k, 1, 'และไปสไลด์ถัดไป');
  await ui.to(0);
  ui.click(more()); await flush(30);
  ui.key('PageUp'); await flush(30);
  assert.equal(v.hidden, true);
  assert.equal(ui.P.deck.n, -1, 'ภาพแรกย้อน = สไลด์ก่อนหน้า');
  // ช่องที่มีภาพเดียวก็ไม่ค้าง
  await ui.to(0);
  ui.click(zoomBtns(ui)[0]); await flush(30);
  assert.equal(v.hidden, false);
  ui.key('PageDown'); await flush(30);
  assert.equal(v.hidden, true);
  assert.equal(ui.P.deck.k, 1);
});

test('โลโก้ที่เป็นไฟล์ AI (KBS-200): วาดหน้าแรกบนสไลด์ภาพรวมและในกรอบขยาย ไม่ใช้ <img> · AI ที่แสดงไม่ได้มีปุ่มเปิดไฟล์', async () => {
  const { g, admin } = await setup();
  const ai = (id) => ({ ...photoFile(id), name: id + '.ai' });
  const file = (mime) => (a, res) => res(/^ai/.test(a[1]) ? { id: a[1], name: a[1] + '.ai', mime, size: 3, b64: 'AAAA' } : imgOut(a[1]));
  const ui = presentUi(g, admin, { ...manyPhotos(g, admin, [ai('ai1'), photoFile('ph2'), ai('ai3')]), apiPresentFile: file('application/pdf') });
  ui.pdf.read = async (x) => { x.doc = { destroy() {}, getPage: async () => ({ getViewport: () => ({ width: 4, height: 2 }) }) }; x.pages = [{ w: 4, h: 2 }]; };
  await ui.open(); await ui.to(0); await flush(30);
  assert.match(ui.slide(), /<canvas data-fig="ai1"/);
  assert.doesNotMatch(ui.slide(), /กำลังโหลดภาพ/);
  ui.click(ui.el('pr-slide').querySelector('button[data-photos]')); await flush(30);
  const v = ui.el('pr-view');
  assert.match(v.innerHTML, /ภาพ 1\/3[^]*<canvas data-pdf="ai1:0"/);
  ui.click(ui.el('pr-ph-next')); await flush(30);
  assert.match(v.innerHTML, /ภาพ 2\/3[^]*<img /);
  ui.click(ui.el('pr-ph-next')); await flush(30);
  assert.match(v.innerHTML, /ภาพ 3\/3[^]*<canvas data-pdf="ai3:0"/);

  const old = presentUi(g, admin, { ...manyPhotos(g, admin, [ai('ai1')]), apiPresentFile: file('application/illustrator') });
  await old.open(); await old.to(0); await flush(30);
  assert.match(old.slide(), /ไฟล์ชนิดนี้แสดงบนสไลด์ไม่ได้[^]*data-file="ai1"/);
});

test('ภาพประกอบหลายภาพ (KBS-122): ภาพที่โหลดช้าไม่ขึ้นทับหลังปิดกรอบหรือเปลี่ยนภาพ · โหลดไม่สำเร็จลองใหม่ได้', async () => {
  const { g, admin } = await setup();
  let bad = true;
  const ui = presentUi(g, admin, { ...manyPhotos(g, admin, ['ph1', 'ph2', 'ph3'].map((x) => photoFile(x))), apiPresentFile: (a, res, rej, hold) => {
    if (a[1] === 'ph2') return hold({ go: () => res(imgOut('ph2')) });
    if (a[1] === 'ph3' && bad) return rej(new Error('Drive ขัดข้อง'));
    res(imgOut(a[1]));
  } });
  await ui.open(); await ui.to(0);
  const open = () => ui.click(ui.el('pr-slide').querySelector('button[data-photos]')), v = ui.el('pr-view');
  open(); ui.key('ArrowRight'); await flush(30);
  assert.match(v.innerHTML, /aria-busy="true"/);
  ui.key('ArrowRight'); await flush(30);
  assert.match(v.innerHTML, /ภาพ 3\/3[\s\S]*Drive ขัดข้อง/);
  bad = false;
  ui.click(v.querySelector('button[data-photo-again]')); await flush(30);
  assert.match(v.innerHTML, /ภาพ 3\/3[\s\S]*<img /);
  ui.held[0].go(); await flush(30);
  assert.match(v.innerHTML, /ภาพ 3\/3/, 'ภาพที่ 2 มาช้า ไม่ขึ้นทับภาพที่ 3');
  ui.key('Escape'); await flush(30);
  assert.equal(v.hidden, true);
});

/* ---------------- ซูมเอกสาร (KBS-134) ---------------- */
/** PDF ปลอมขนาดหน้า w × h (จุด) · นับจำนวนครั้งที่วาดซ้อนกัน */
function fakePdfPages(ui, n, w, h) {
  const seen = { now: 0, most: 0 };
  ui.pdf.read = async (x) => {
    x.doc = { destroy() {}, getPage: async () => ({
      getViewport: ({ scale }) => ({ width: w * scale, height: h * scale }),
      render: () => { seen.most = Math.max(seen.most, ++seen.now); return { promise: new Promise((r) => setImmediate(() => { seen.now--; r(); })) }; }
    }) };
    x.pages = Array.from({ length: n }, () => ({ tall: h > w, w, h }));
  };
  return seen;
}
const docFile = (id, name) => ({ id, name, sizeKb: 1, slot: 'หลักฐาน', extra: false });
const zoomTxt = (ui, root = 'pr-slide') => /class="pr-zoom-n[^"]*"[^>]*>([^<]*)</.exec(ui.el(root).innerHTML) && ui.el(root).querySelector('.pr-zoom-n').textContent;
const panOf = (ui, root = 'pr-slide') => ui.el(root).querySelector('.pr-pan');

test('ซูมบนสไลด์ (KBS-134): ปุ่มและคีย์ถึง 400% · PDF วาดใหม่ให้คม · เลื่อนดูได้ · เปลี่ยนหน้าแล้วพอดีจอ · ไฟล์ที่มาทีหลังไม่ทำให้ซูมหาย', async () => {
  const { g, admin } = await setup();
  let late = null;
  const ui = presentUi(g, admin, {
    apiPresentApp: withFiles(g, admin, { '2.1': [docFile('P', 'ก.pdf'), docFile('J', 'ข.jpg')] }),
    apiPresentFile: (a, res) => { const go = () => res({ id: a[1], name: a[1], mime: a[1] === 'P' ? 'application/pdf' : 'image/jpeg', size: 10, preview: true, b64: 'AAAA' }); if (a[1] === 'J') late = go; else go(); }
  });
  const drawn = fakePdfPages(ui, 2, 600, 800);
  await ui.open(); await ui.to(0, '2.1');
  const c = () => ui.el('pr-slide').querySelector('canvas[data-pdf]'), btn = (k) => ui.el('pr-slide').querySelector('button[data-zact="' + k + '"]');
  assert.deepEqual([c().style.width, c().style.height], ['450px', '600px'], '100% = พอดีกรอบ');
  assert.equal(zoomTxt(ui), '100%');
  assert.deepEqual(['out', 'in', 'fit'].map((k) => btn(k).disabled), [true, false, true]);
  for (const k of ['out', 'in']) assert.match(btn(k).getAttribute('aria-label'), /^ซูม/);
  ui.zoom('in'); await flush();
  assert.equal(zoomTxt(ui), '125%');
  assert.equal(c().style.width, '562px');
  for (let i = 0; i < 9; i++) ui.key('+');
  await flush(20);
  assert.equal(zoomTxt(ui), '400%');
  assert.deepEqual([c().style.width, c().style.height, c().width], ['1800px', '2400px', 1800], 'วาด PDF ใหม่เท่าขนาดบนจอ');
  assert.equal(drawn.most, 1, 'กดซูมรัว ๆ ไม่วาดซ้อนบน canvas เดียวกัน');
  assert.equal(btn('in').disabled, true);
  // ↓ เลื่อนเอกสารก่อน ยังไม่ข้ามข้อ · Shift+ลูกศร เลื่อนซ้ายขวา
  const pan = panOf(ui), y = pan.scrollTop, x = pan.scrollLeft;
  assert.ok(y > 0 && x > 0, 'ซูมแล้วจุดกลางอยู่ที่เดิม');
  ui.key('ArrowDown');
  assert.ok(pan.scrollTop > y); assert.match(ui.pos(), /^ข้อ 2\.1 /);
  ui.key('ArrowRight', { shift: true });
  assert.ok(pan.scrollLeft > x); assert.match(ui.pos(), /หน้า 1\//, 'Shift+→ ไม่เปลี่ยนหน้า');
  late(); await flush(30);
  assert.equal(zoomTxt(ui), '400%', 'ไฟล์อื่นโหลดเสร็จแล้วซูมคงเดิม');
  ui.key('PageDown'); await flush(20);
  assert.match(ui.pos(), /หน้า 2\/3$/, 'รีโมตเปลี่ยนหน้าได้ขณะซูม');
  assert.equal(zoomTxt(ui), '100%', 'หน้าใหม่เริ่มที่พอดีจอ');
  ui.key('+'); ui.key('+'); ui.key('-');
  assert.equal(zoomTxt(ui), '125%');
  ui.key('0');
  assert.equal(zoomTxt(ui), '100%');
  ui.key('+'); ui.key(' '); await flush(20);
  assert.match(ui.pos(), /หน้า 3\/3$/, 'Space เปลี่ยนหน้าได้ขณะซูม');
  ui.zoom('in');
  assert.equal(ui.el('pr-slide').querySelector('img[data-img]').style.width, '1000px', 'รูป 3:2 ในกรอบ 800 × 600 ที่ 125%');
});

test('ลากเลื่อนเอกสารที่ซูม (KBS-134): ลากแล้วปล่อยไม่เปิดกรอบขยาย · กดเฉย ๆ เปิดตามเดิม', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, { apiPresentApp: withFiles(g, admin, { '2.1': [docFile('J', 'ข.jpg')] }), apiPresentFile: (a, res) => res(imgOut(a[1])) });
  await ui.open(); await ui.to(0, '2.1');
  ui.zoom('in'); ui.zoom('in'); ui.zoom('in');
  const pan = panOf(ui), img = ui.el('pr-slide').querySelector('img[data-img]'), b = zoomBtns(ui)[0], [l, t] = [pan.scrollLeft, pan.scrollTop];
  ui.fire(img, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 300, clientY: 300 });
  ui.fire(img, 'pointermove', { pointerType: 'mouse', buttons: 1, clientX: 250, clientY: 260 });
  assert.deepEqual([pan.scrollLeft, pan.scrollTop], [l + 50, t + 40]);
  ui.fire(img, 'pointerup', { pointerType: 'mouse', buttons: 0, clientX: 250, clientY: 260 });
  ui.click(b);
  assert.equal(ui.el('pr-view').hidden, true, 'ปล่อยหลังลากไม่ใช่การกดขยาย');
  await new Promise((r) => setTimeout(r, 5));
  ui.click(b);
  assert.equal(ui.el('pr-view').hidden, false);
});

test('ซูมในกรอบขยาย (KBS-134): รูปและ PDF · canvas ไม่เกินขนาดปลอดภัย · รีโมตยังเปลี่ยนภาพและสไลด์ · ภาพใหม่เริ่มที่พอดีจอ', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, {
    apiPresentApp: (a, res) => withFiles(g, admin, { '1.1': [docFile('P', 'ยาว.pdf')] })(a, (d) => { onlySign(d, [photoFile('ph1'), photoFile('ph2')]); res(d); }),
    apiPresentFile: (a, res) => res(a[1] === 'P' ? { id: 'P', name: 'ยาว.pdf', mime: 'application/pdf', size: 10, preview: true, b64: 'AAAA' } : imgOut(a[1]))
  });
  fakePdfPages(ui, 1, 600, 6000);
  await ui.open(); await ui.to(0);
  ui.click(ui.el('pr-slide').querySelector('button[data-photos]')); await flush(20);
  const img = () => ui.el('pr-view').querySelector('img[data-img]');
  assert.equal(img().style.width, '800px');
  ui.zoom('in', 'pr-view');
  assert.equal(img().style.width, '1000px');
  assert.equal(ui.key('PageDown').defaultPrevented, true); await flush(20);
  assert.match(ui.el('pr-view').innerHTML, /ภาพ 2\/2/);
  assert.equal(zoomTxt(ui, 'pr-view'), '100%');
  ui.key('+'); ui.key('PageDown'); await flush(20);
  assert.equal(ui.el('pr-view').hidden, true, 'หมดภาพแล้วไปสไลด์ถัดไปแม้ซูมอยู่');
  await ui.to(0, '1.1');
  ui.click(zoomBtns(ui)[0]); await flush(20);
  const c = ui.el('pr-view').querySelector('canvas[data-pdf]');
  assert.equal(c.style.width, '800px', 'หน้า PDF เต็มความกว้างกรอบ');
  for (let i = 0; i < 9; i++) ui.key('+');
  await flush(30);
  assert.deepEqual([c.style.width, c.style.height], ['3200px', '32000px']);
  assert.ok(c.width > 0 && c.width * c.height <= 16e6 && Math.max(c.width, c.height) <= 8192, c.width + ' × ' + c.height);
  const pan = panOf(ui, 'pr-view'), y = pan.scrollTop;
  ui.el('pr-view').querySelector('button[data-zact="out"]').focus();
  ui.key('ArrowDown');
  assert.ok(pan.scrollTop > y, '↓ เลื่อนอ่านแม้โฟกัสอยู่ที่ปุ่มซูม');
  const y2 = pan.scrollTop;
  assert.equal(ui.key('PageDown').defaultPrevented, true);
  assert.ok(pan.scrollTop > y2, 'กรอบหน้า PDF ใช้ PageDown เลื่อนอ่าน ไม่เปลี่ยนสไลด์ (KBS-123)');
  assert.equal(ui.el('pr-view').hidden, false);
});

/* ---------------- ปรับคะแนนบนสไลด์ (KBS-134) ---------------- */
const itemOf = (d, id) => d.sections.flatMap((s) => s.items).find((x) => x.id === id);
const critOf = (g, id) => plain(g.ctx.QA_AWARDS.annual.sections).flatMap((s) => s.items).find((x) => x.id === id);

test('ปรับคะแนน (KBS-134): เซิร์ฟเวอร์ส่งค่าดิบและเวลาแก้ล่าสุดให้ผู้ดูแลเท่านั้น · ผู้บริหารไม่ได้ข้อมูลและบันทึกไม่ได้', async () => {
  const { g, admin, viewer, A } = await setup();
  const d = plain(g.call('apiPresentApp', admin, A[0].id)), v = plain(g.call('apiPresentApp', viewer, A[0].id)), open = plain(g.call('apiReviewOpen', admin, A[0].id));
  assert.deepEqual(d.edit, { base: open.review.updatedAt, noteBelowSelf: false });
  for (const s of d.sections) for (const x of s.items) {
    if (x.byAdmin) assert.equal(x.edit, undefined, x.id + ' แก้ที่เมนูตรวจประวัติคดีเท่านั้น');
    else assert.deepEqual(x.edit.v, open.review.items[x.id], x.id);
  }
  const lv = critOf(g, '2.1').levels;
  assert.deepEqual(itemOf(d, '2.1').edit.levels, lv.map((l) => ({ id: l.id, label: l.label, lo: l.lo, hi: l.hi })));
  assert.equal(JSON.stringify(d).includes('@'), false, 'ไม่มีอีเมล');
  assert.equal(v.edit, undefined);
  assert.ok(v.sections.every((s) => s.items.every((x) => !('edit' in x))), 'ผู้บริหารไม่ได้ค่าดิบ');
  throws(() => g.call('apiReviewSave', viewer, A[0].id, { items: { 1.1: { pass: false, note: 'x' } }, reasons: { 1.1: 'x' } }, d.edit.base), /สิทธิ์/);
  const ui = presentUi(g, viewer);
  await ui.open(); await ui.to(0, '2.1');
  assert.equal(ui.el('pr-adj'), null, 'ผู้บริหารไม่มีปุ่มปรับคะแนน');
});

test('ปรับคะแนน (KBS-134): ต้องเปลี่ยนค่าและใส่เหตุผล · บันทึกแล้วคะแนนข้อ ด้าน รวม และรายชื่อเปลี่ยนทันที · ความเห็นเดิมและประวัติครบ', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin);
  await ui.open(); await ui.to(0, '2.1');
  const it = critOf(g, '2.1'), low = it.levels[it.levels.length - 1];
  ui.click(ui.el('pr-adj'));
  assert.ok(ui.el('pr-edit'), 'ฟอร์มอยู่ในแผงผล');
  ui.click(ui.el('pr-save'));
  assert.match(ui.el('pr-err').textContent, /ยังเหมือนเดิม/);
  ui.choose('level:' + low.id);
  ui.click(ui.el('pr-save'));
  assert.match(ui.el('pr-err').textContent, /เลือกคะแนน/);
  ui.choose('score:' + low.lo);
  assert.equal(ui.doc.activeElement.getAttribute('data-f'), 'score:' + low.lo, 'โฟกัสอยู่ที่ตัวเลือกเดิม');
  ui.click(ui.el('pr-save'));
  assert.match(ui.el('pr-err').textContent, /เหตุผล/);
  assert.equal(ui.doc.activeElement, ui.el('pr-why'));
  assert.equal(ui.count('apiReviewSave'), 0);
  ui.why('มติที่ประชุมคณะกรรมการ');
  ui.click(ui.el('pr-save')); await flush(30);
  assert.equal(ui.el('pr-edit'), null, 'ปิดฟอร์ม');
  const panel = ui.el('pr-panel').innerHTML;
  assert.match(panel, /บันทึกคะแนนแล้ว/);
  assert.ok(panel.includes('<p class="pr-pt"><span class="tnum">' + low.lo.toFixed(1) + '</span>'), 'แผงผลแสดงคะแนนใหม่');
  assert.match(ui.pos(), /^ข้อ 2\.1 /, 'อยู่ข้อเดิม');
  const total = 100 - it.max + low.lo, now = plain(g.call('apiReviewOpen', admin, A[0].id));
  assert.deepEqual(now.review.items['2.1'], { level: low.id, score: low.lo, note: 'ห้องผลิตสะอาด แยกโซนชัดเจน' }, 'ความเห็นเดิมของข้อยังอยู่');
  assert.deepEqual(now.review.adminItems, ['2.1']);
  assert.ok(g.sheets.get('ประวัติการให้คะแนน').rows.some((r) => r.includes('มติที่ประชุมคณะกรรมการ')), 'เหตุผลอยู่ในประวัติ');
  assert.equal(ui.P.det[A[0].id].d.total, total);
  assert.equal(ui.P.deck.apps[0].total, total);
  assert.equal(ui.P.data.apps.find((a) => a.id === A[0].id).total, total);
  assert.match(ui.doc.getElementById('main').innerHTML, new RegExp('<b>' + total + '\\.0</b>'), 'ตารางหน้าเลือกเปลี่ยนด้วย');
  assert.equal(ui.doc.activeElement, ui.el('pr-adj'));
  await ui.to(0, 'items');
  assert.match(ui.slide(), new RegExp('สรุปคะแนน ' + total + '\\.0/100'));
  const got = ui.calls.filter((c) => c[0] === 'apiPresentFile').map((c) => c[2]);
  assert.equal(new Set(got).size, got.length, 'ไม่โหลดไฟล์ซ้ำ');
});

test('ปรับคะแนน (KBS-134): ครบทุกชนิดข้อ · ไม่ผ่านคุณสมบัติที่ยังไม่มีความเห็น ใช้เหตุผลเป็นความเห็นของข้อ', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin);
  await ui.open();
  const all = plain(g.ctx.QA_AWARDS.annual.sections).flatMap((s) => s.items), of = (t, f = () => true) => all.find((x) => x.type === t && f(x));
  const save = async (id, picks) => {
    await ui.to(0, id);
    ui.click(ui.el('pr-adj'));
    picks.forEach((p) => ui.choose(...[].concat(p)));
    ui.why('ปรับข้อ ' + id);
    ui.click(ui.el('pr-save')); await flush(30);
    assert.equal(ui.el('pr-edit'), null, id + ': ' + (ui.el('pr-err') || {}).textContent);
    return plain(g.call('apiReviewOpen', admin, A[0].id)).review.items[id];
  };
  const checks = of('checks', (x) => x.options.length > 1), keep = checks.options.map((o) => o.id).slice(1);
  assert.deepEqual(await save(checks.id, [['check:' + checks.options[0].id, false]]), { checks: keep });
  assert.deepEqual(await save(checks.id, [['none:', true]]), { checks: [] }, 'ไม่เข้าเกณฑ์รายการใดเลย = 0');
  for (const t of ['choice', 'calc']) {
    const it = of(t), o = it && it.options.filter((x) => !x.disqualify).pop();
    if (it) assert.deepEqual(await save(it.id, ['choice:' + o.id]), { choice: o.id }, t);
  }
  const lvl = of('level', (x) => x.id !== '2.1');
  assert.deepEqual(await save(lvl.id, ['level:below']), { level: 'below', score: 0 });
  const gate = of('gate');
  assert.deepEqual(await save(gate.id, ['pass:0']), { pass: false, note: 'ปรับข้อ ' + gate.id });
  assert.match(ui.el('pr-panel').innerHTML, /pr-verdict no/);
  assert.equal(ui.P.deck.apps[0].result, 'notQualified');
});

test('ปรับคะแนน (KBS-138): ผู้ดูแลปรับจนไม่ผ่านคุณสมบัติ → อันดับหายและรายอื่นเลื่อนขึ้นทันที · ปรับกลับแล้วได้อันดับคืน', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin);
  await ui.open();
  const ranks = () => ui.P.data.apps.map((a) => [a.id, a.rank]);
  const gate = async (v, why) => {
    await ui.to(0, '1.1');
    ui.click(ui.el('pr-adj')); ui.choose('pass:' + v); ui.why(why);
    ui.click(ui.el('pr-save')); await flush(30);
    assert.equal(ui.el('pr-edit'), null, (ui.el('pr-err') || {}).textContent);
  };
  assert.deepEqual(ranks(), [[A[0].id, 1], [A[1].id, 2]]);
  await gate(0, 'ใบอนุญาตหมดอายุ');
  assert.equal(ui.P.deck.apps[0].total, 100, 'คะแนนรวมไม่เปลี่ยน เปลี่ยนเฉพาะผล');
  assert.deepEqual(ranks(), [[A[1].id, 1], [A[0].id, 0]]);
  assert.deepEqual(rankCells(ui), [[A[1].id, '1'], [A[0].id, '—']], 'ตารางหน้าเลือกเปลี่ยนด้วย');
  assert.deepEqual(ui.P.deck.apps.map((a) => a.id), [A[0].id, A[1].id], 'ลำดับสไลด์คงเดิม');
  await ui.to(0);
  assert.match(ui.slide(), /<span class="pr-cut">ไม่ผ่านคุณสมบัติ<\/span>/);
  await ui.to(1);
  assert.match(ui.slide(), /อันดับ <b class="tnum">1<\/b> จาก 1</);
  await gate(1, 'ตรวจใบอนุญาตฉบับใหม่แล้ว');
  assert.deepEqual(ranks(), [[A[0].id, 1], [A[1].id, 2]]);
  await ui.to(1);
  assert.match(ui.slide(), /อันดับ <b class="tnum">2<\/b> จาก 2</);
});

test('ปรับคะแนน (KBS-134): ตั้งค่าให้ต้องมีความเห็นเมื่อให้ต่ำกว่าที่ผู้สมัครประเมิน → ใช้เหตุผลเป็นความเห็นของข้อที่ยังไม่มี', async () => {
  const { g, admin, A } = await setup();
  g.setSetting('reviewNoteBelowSelf', 'TRUE');
  const ui = presentUi(g, admin);
  await ui.open();
  const d = ui.P.det[A[0].id].d, x = d.sections.flatMap((s) => s.items).find((i) => i.type === 'level' && !i.note && i.self.lo > 0);
  assert.equal(d.edit.noteBelowSelf, true);
  await ui.to(0, x.id);
  ui.click(ui.el('pr-adj')); ui.choose('level:below'); ui.why('หลักฐานไม่ชัดเจน');
  ui.click(ui.el('pr-save')); await flush(30);
  assert.equal(ui.el('pr-edit'), null, (ui.el('pr-err') || {}).textContent);
  assert.deepEqual(plain(g.call('apiReviewOpen', admin, A[0].id)).review.items[x.id], { level: 'below', score: 0, note: 'หลักฐานไม่ชัดเจน' });
});

test('ปรับคะแนน (KBS-134): มีคนแก้จากอีกหน้าจอ → บอกข้างฟอร์ม สิ่งที่พิมพ์ไม่หาย โหลดค่าล่าสุดแล้วบันทึกได้', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin);
  await ui.open(); await ui.to(0, '2.1');
  const it = critOf(g, '2.1'), low = it.levels[it.levels.length - 1], gate = plain(g.ctx.QA_AWARDS.annual.sections)[0].items[0].id;
  ui.click(ui.el('pr-adj'));
  ui.choose('level:' + low.id); ui.choose('score:' + low.lo); ui.why('มติที่ประชุม');
  g.call('apiReviewSave', admin, A[0].id, { items: { [gate]: { pass: true, note: 'แก้จากอีกหน้าจอ' } }, reasons: { [gate]: 'อีกหน้าจอ' } }, g.call('apiReviewOpen', admin, A[0].id).review.updatedAt);
  ui.click(ui.el('pr-save')); await flush(30);
  assert.match(ui.el('pr-err').textContent, /มีการแก้ไขจากอีกหน้าจอ/);
  const kept = () => { assert.match(ui.el('pr-panel').innerHTML, /มติที่ประชุม/); assert.ok(ui.el('pr-panel').querySelectorAll('input[data-f]').find((x) => x.getAttribute('data-f') === 'score:' + low.lo).hasAttribute('checked')); };
  kept();
  ui.click(ui.el('pr-reread')); await flush(30);
  assert.equal(itemOf(ui.P.det[A[0].id].d, gate).note, 'แก้จากอีกหน้าจอ', 'ได้ค่าล่าสุด');
  kept();
  ui.click(ui.el('pr-save')); await flush(30);
  assert.equal(ui.el('pr-edit'), null);
  const r = plain(g.call('apiReviewOpen', admin, A[0].id)).review.items;
  assert.equal(r['2.1'].score, low.lo);
  assert.equal(r[gate].note, 'แก้จากอีกหน้าจอ', 'ไม่เขียนทับของอีกหน้าจอ');
});

test('ปรับคะแนน (KBS-134): พิมพ์ในฟอร์มไม่เปลี่ยนสไลด์ · ยังไม่บันทึกแล้วไปข้ออื่น ออก หรือกด Esc ไม่ได้ · ดูหน้าอื่นของเอกสารได้ · ยกเลิกแล้วไปต่อได้', async () => {
  const { g, admin } = await setup();
  const ui = presentUi(g, admin, { apiPresentApp: withFiles(g, admin, { '2.1': [docFile('P', 'ก.pdf')] }), apiPresentFile: (a, res) => res({ id: a[1], name: a[1], mime: 'application/pdf', size: 10, preview: true, b64: 'AAAA' }) });
  fakePdfPages(ui, 3, 600, 800);
  await ui.open(); await ui.to(0, '2.1');
  const at = () => ui.pos();
  ui.click(ui.el('pr-adj'));
  ui.key('Escape');
  assert.equal(ui.el('pr-edit'), null, 'ยังไม่แก้อะไร: Esc ปิดฟอร์ม');
  assert.ok(ui.P.deck, 'ไม่ออกจากสไลด์');
  ui.click(ui.el('pr-adj'));
  ui.why('กำลังพิมพ์');
  for (const k of [' ', 'ArrowRight', 'ArrowDown', 'PageDown', 'Home', 'End', '+', '0']) assert.equal(ui.key(k).defaultPrevented, false, k);
  assert.match(at(), /^ข้อ 2\.1 .*หน้า 1\/3$/);
  assert.equal(zoomTxt(ui), '100%');
  // รีโมตขณะโฟกัสอยู่ที่ตัวเลือก: เปลี่ยนหน้าเอกสารของข้อเดิมได้ ฟอร์มยังอยู่
  const form = ui.el('pr-edit');
  ui.el('pr-panel').querySelector('input[data-f]').focus();
  ui.key('PageDown'); await flush(20);
  assert.match(at(), /หน้า 2\/3$/);
  assert.equal(ui.el('pr-edit'), form, 'ฟอร์มไม่ถูกวาดใหม่');
  assert.equal(ui.el('pr-why').value, 'กำลังพิมพ์');
  ui.el('pr-slide').focus();
  for (const go of [() => ui.key('ArrowDown'), () => ui.key('Home'), () => ui.key('Escape'), () => ui.click(ui.el('pr-exit')), () => ui.click(ui.el('pr-skip'))]) {
    ui.el('pr-err').textContent = '';
    go(); await flush();
    assert.match(at(), /^ข้อ 2\.1 /);
    assert.match(ui.el('pr-err').textContent, /ยังไม่ได้บันทึก/);
    ui.el('pr-slide').focus();
  }
  await ui.to(1);
  assert.equal(ui.P.deck.n, 0);
  assert.equal(ui.el('pr-jump').value, '1', 'ช่องเลือกกลับมาตรงกับสไลด์ที่แสดง');
  ui.click(ui.el('pr-cancel'));
  assert.equal(ui.el('pr-edit'), null);
  ui.key('ArrowDown'); await flush(20);
  assert.match(at(), /^ข้อ 2\.2 /);
});

test('ปรับคะแนน (KBS-134): บันทึกแล้วแต่โหลดคะแนนใหม่ไม่สำเร็จ → บอกว่าบันทึกแล้ว และลองโหลดอีกครั้งได้', async () => {
  const { g, admin, A } = await setup();
  let bad = false;
  const ui = presentUi(g, admin, { apiPresentApp: (a, res, rej) => (bad ? rej(new Error('เครือข่ายขัดข้อง')) : res(plain(g.call('apiPresentApp', admin, ...a)))) });
  await ui.open(); await ui.to(0, '1.1');
  ui.click(ui.el('pr-adj')); ui.choose('pass:0'); ui.why('เอกสารหมดอายุ');
  bad = true;
  ui.click(ui.el('pr-save')); await flush(30);
  assert.equal(plain(g.call('apiReviewOpen', admin, A[0].id)).review.items['1.1'].pass, false);
  assert.match(ui.slide(), /บันทึกคะแนนแล้ว[\s\S]*เครือข่ายขัดข้อง/);
  bad = false;
  ui.click(ui.el('pr-slide').querySelector('button[data-again]')); await flush(30);
  assert.equal(ui.P.deck.apps[0].result, 'notQualified', 'รายชื่อตรงกับรายละเอียดที่โหลดใหม่');
});

/* ---------------- โหลดไฟล์ทั้งประเภทไว้ล่วงหน้า (KBS-143) ---------------- */
/** n ราย · ไฟล์ต่อรายตาม files(i) = {เลขข้อ: [[id, ชื่อ, MB]]} · คำตอบของไฟล์ค้างที่ gate จนกว่าจะปล่อย (auto = ตอบทันที) */
async function typeUi(n, files, { auto = false } = {}) {
  const { g, admin, A } = await setup();
  const apps = listOf(Array.from({ length: n }, (_, i) => [95 - i, 'pass'])), real = plain(g.call('apiPresentApp', admin, A[0].id));
  const gate = [], seen = { now: 0, most: 0 }, meta = {}, opened = [], closed = [];
  let blocked = 0;
  const track = (a, res, rej) => {
    seen.most = Math.max(seen.most, ++seen.now);
    const once = (f) => { let sent = false; return (...x) => { if (sent) return; sent = true; seen.now--; f(...x); }; };
    return { ok: once(res), no: once((m) => rej(new Error(m))) };
  };
  const ui = presentUi(g, admin, {
    apiPresentList: (a, res) => res({ generatedAt: 0, award: { code: a[0] }, threshold: 70, sections: [], apps: a[0] === 'A' ? plain(apps) : [] }),
    apiPresentApp: (a, res, rej) => {
      const i = apps.findIndex((x) => x.id === a[0]), d = plain(real), f = files(i), t = track(a, res, rej);
      Object.assign(d.app, { id: a[0], name: apps[i].name }); d.total = apps[i].total; d.result = 'pass'; d.photos = []; d.history = [];
      d.sections.forEach((s) => { if (s.max > 0) s.score = apps[i].total; });
      apps[i].secs = d.sections.filter((s) => s.max > 0).map((s) => s.score);
      d.sections.forEach((s) => s.items.forEach((x) => { x.files = (f[x.id] || []).map(([id, name, mb = 0.01]) => (meta[id] = { id, name, sizeKb: mb * 1024, slot: 'หลักฐาน', extra: false })); }));
      setImmediate(() => t.ok(d));
    },
    apiPresentFile: (a, res, rej) => {
      const f = meta[a[1]], t = track(a, res, rej);
      const x = { id: a[1], fail: (m) => t.no(m), go: () => t.ok({ id: f.id, name: f.name, mime: /\.pdf$/.test(f.name) ? 'application/pdf' : 'image/jpeg', size: f.sizeKb * 1024, preview: true, b64: 'AAAA' }) };
      if (auto) setImmediate(x.go); else gate.push(x);
    }
  });
  ui.pdf.read = async (x) => {
    if (blocked) { blocked--; x.noLib = true; x.no = 'แสดงไฟล์ PDF นี้บนสไลด์ไม่ได้'; return; }
    opened.push(x.name); x.doc = { destroy() { closed.push(x.name); }, getPage: async () => ({ getViewport: () => ({ width: 2, height: 3 }) }) }; x.pages = [{ w: 2, h: 3, tall: true }];
  };
  let warm = 0;
  ui.pdf.warm = () => { warm++; };
  return Object.assign(ui, {
    apps, gate, seen, opened, closed, warm: () => warm, block: (k) => { blocked = k; },
    asked: () => ui.calls.filter((c) => c[0] === 'apiPresentFile').map((c) => c[2]),
    load: () => ui.el('pr-load').textContent,
    async drain() { while (gate.length) { gate.shift().go(); await flush(); } },
    async release(id) { const i = gate.findIndex((x) => x.id === id); assert.ok(i >= 0, 'กำลังโหลด ' + id); gate.splice(i, 1)[0].go(); await flush(); }
  });
}
const oneEach = (i) => ({ '1.1': [['a' + i, 'a' + i + '.pdf']], '2.1': [['b' + i, 'b' + i + '.jpg']] });

test('โหลดทั้งประเภท (KBS-143): เปิดเมนูยังไม่โหลดอะไร ให้เลือกประเภทก่อน · เลือกแล้วโหลดไฟล์ของรายที่ติ๊กตามลำดับนำเสนอ ครั้งละ 6 · บอกจำนวนรายที่พร้อม', async () => {
  const ui = await typeUi(5, oneEach);
  ui.view.show(); await flush();
  assert.equal(ui.calls.length, 0, 'ยังไม่เลือกประเภท → ไม่เรียกเซิร์ฟเวอร์');
  assert.match(mainHtml(ui), /เลือกประเภทรางวัล/);
  assert.ok(!ui.el('pr-start') && !ui.el('pr-reload'), 'ยังไม่มีอะไรให้เริ่มหรือโหลดใหม่');
  await ui.award(); await flush(20);
  assert.equal(ui.warm(), 1, 'โหลดตัวอ่าน PDF ไว้ตั้งแต่เลือกประเภท');
  assert.deepEqual(ui.asked(), ['a0', 'b0', 'a1', 'b1', 'a2', 'b2'], 'เริ่มโหลดเองโดยไม่ต้องกดเริ่มนำเสนอ');
  assert.equal(ui.seen.most, 6);
  assert.match(ui.load(), /พร้อมนำเสนอ 0\/5 ราย/);
  await ui.release('a0'); await ui.release('b0');
  assert.match(ui.load(), /พร้อมนำเสนอ 1\/5 ราย/);
  assert.equal(ui.el('pr-start').disabled, false, 'เริ่มได้โดยไม่ต้องรอครบ');
  await ui.drain();
  assert.deepEqual(ui.asked(), ['a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3', 'b3', 'a4', 'b4']);
  assert.equal(ui.seen.most, 6, 'ไม่เกิน 6 คำสั่งพร้อมกัน รวมการอ่านรายละเอียด');
  assert.match(ui.load(), /โหลดไฟล์ครบแล้ว พร้อมนำเสนอ 5\/5 ราย/);
  assert.deepEqual(ui.opened, [], 'หน้าเลือกยังไม่เปิดอ่าน PDF');
});

test('โหลดทั้งประเภท (KBS-143): ติ๊กออกแล้วไม่โหลดรายนั้น ติ๊กเพิ่มแล้วโหลดเพิ่ม · เปลี่ยนเมนูแล้วหยุด กลับมาโหลดต่อจากเดิม', async () => {
  const ui = await typeUi(6, oneEach);
  await ui.show(); await flush(20);
  const tick = async (i, on) => { const ck = ui.el('pr-ck-' + ui.apps[i].id); ck.checked = on; ui.fire(ck, 'change'); await flush(20); };
  await tick(3, false);
  await ui.drain();
  assert.ok(!ui.asked().includes('a3'), 'รายที่ไม่ได้ติ๊กไม่โหลด');
  assert.match(ui.load(), /5\/5 ราย/);
  await tick(3, true);
  assert.deepEqual(ui.asked().slice(-2), ['a3', 'b3']);
  await ui.release('a3');
  ui.leave();
  const n = ui.asked().length, held = ui.gate.splice(0);
  held.forEach((x) => x.fail('คำตอบเก่า')); await flush(20);
  assert.equal(ui.asked().length, n, 'ออกจากเมนูแล้วหยุด');
  await ui.show(); await flush(20);
  assert.equal(ui.P.award, 'A', 'กลับมาใช้ประเภทเดิม');
  assert.deepEqual(ui.asked().slice(n), ['b3'], 'โหลดเฉพาะที่ยังไม่มี');
});

test('โหลดทั้งประเภท (KBS-143): เริ่มนำเสนอแล้วใช้ไฟล์ที่โหลดไว้ต่อ อ่านคะแนนใหม่ · กระโดดไปรายที่ยังไม่โหลด ไฟล์ของสไลด์นั้นแซงคิว', async () => {
  const ui = await typeUi(8, oneEach);
  await ui.show(); await flush(20);
  await ui.release('a0'); await ui.release('b0');
  const start = ui.el('pr-start'), before = ui.count('apiPresentApp', ui.apps[0].id);
  start.focus(); ui.click(start); await flush(30);
  assert.equal(ui.count('apiPresentApp', ui.apps[0].id), before + 1, 'คะแนนอ่านใหม่ตอนเริ่ม');
  await ui.to(0, '2.1');
  assert.match(ui.slide(), /<img /, 'ไฟล์ที่โหลดไว้แสดงทันที');
  const inflight = ui.seen.now;
  assert.equal(inflight, 6);
  await ui.to(6, '1.1');
  assert.ok(ui.asked().includes('a6'), 'มีไฟล์อื่นโหลดอยู่ครบ 6 ก็เริ่มไฟล์ของสไลด์ที่ดูอยู่ได้');
  assert.ok(ui.seen.most <= 9, 'เกินได้ไม่เกิน 3: ' + ui.seen.most);
  await ui.release('a6');
  assert.match(ui.slide(), /<canvas /);
  await ui.drain();
  assert.equal(new Set(ui.asked()).size, ui.asked().length, 'ไฟล์ละครั้งเดียว');
  assert.equal(ui.asked().length, 16, 'ระหว่างนำเสนอโหลดจนครบทุกราย');
});

test('โหลดทั้งประเภท (KBS-143): เพดาน 1 GB → หยุดก่อนรายไกล ๆ และบอก · นำเสนอไปถึงแล้วโหลดต่อโดยคืนรายที่ผ่านไปแล้ว', async () => {
  const ui = await typeUi(6, (i) => ({ '2.1': [['b' + i, 'b' + i + '.jpg', 300]] }), { auto: true });
  const kept = () => Object.keys(ui.P.F).filter((k) => ui.P.F[k].url).sort();
  await ui.show(); await flush(60);
  assert.deepEqual(kept(), ['b0', 'b1', 'b2'], '3 × 300 MB · ไฟล์ที่ 4 เกิน 1 GB');
  assert.match(ui.load(), /พร้อมนำเสนอ 3\/6 ราย · ครบ 1 GB แล้ว รายที่เหลือโหลดต่อระหว่างนำเสนอ/);
  const start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(2, '2.1'); await flush(60);
  assert.deepEqual(kept(), ['b2', 'b3', 'b4']);
  assert.deepEqual(ui.revoked.length, 2, 'คืนหน่วยความจำของ 2 รายแรก');
  const n = ui.asked().length;
  await flush(60);
  assert.equal(ui.asked().length, n, 'ไม่ทิ้งแล้วโหลดซ้ำวนไป');
});

test('โหลดทั้งประเภท (KBS-143): เปิดอ่าน PDF เฉพาะที่ใกล้ใช้ ห่างแล้วปิด · กลับมาเปิดใหม่จากไฟล์ที่โหลดไว้', async () => {
  const ids = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1'];
  const ui = await typeUi(2, (i) => Object.fromEntries(ids.map((id) => [id, [['p' + i + id, 'p' + i + '-' + id + '.pdf']]])), { auto: true });
  await ui.show(); await flush(40);
  const docs = () => Object.keys(ui.P.F).filter((k) => ui.P.F[k].doc).map((k) => k.slice(1)).sort();
  assert.equal(ui.asked().length, 14);
  const start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(0, '1.4');
  assert.deepEqual(docs(), ['01.3', '01.4', '01.5', '01.6'], 'ก่อนหน้า 1 ข้อ ถึงถัดไป 2 ข้อ');
  assert.match(ui.slide(), /<canvas /);
  await ui.to(1, '2.1');
  assert.deepEqual(docs(), ['11.6', '12.1']);
  assert.ok(ui.closed.includes('p0-1.4.pdf'), 'คืนหน่วยความจำของ PDF ที่ผ่านไปแล้ว');
  await ui.to(0, '1.4');
  assert.match(ui.slide(), /<canvas /);
  assert.equal(ui.asked().length, 14, 'เปิดใหม่ได้โดยไม่โหลดจากเซิร์ฟเวอร์อีก');
  ui.noBlob = true; // เครื่องหน่วยความจำเต็ม เบราว์เซอร์อ่านไฟล์ที่เก็บไว้ไม่ได้
  await ui.to(1, '1.2');
  assert.match(ui.slide(), /แสดงไฟล์ PDF นี้บนสไลด์ไม่ได้/, 'บอกเหตุผล ไม่ค้างเป็นกำลังโหลด');
  ui.noBlob = false;
  await ui.to(0, '1.1'); await ui.to(1, '1.2');
  assert.match(ui.slide(), /<canvas /, 'กลับมาที่ข้อนี้แล้วลองเปิดใหม่ให้');
  ui.key('Escape'); await flush();
  assert.deepEqual(docs(), [], 'ออกจากสไลด์แล้วปิดทุก PDF');
});

test('โหลดทั้งประเภท (KBS-143): ไฟล์ที่โหลดเบื้องหลังไม่สำเร็จบอกจำนวน · ถึงสไลด์นั้นลองใหม่ให้ 1 ครั้ง · ตัวอ่าน PDF ล้มแล้วเริ่มใหม่ใช้ไฟล์เดิม', async () => {
  const ui = await typeUi(2, oneEach);
  await ui.show(); await flush(20);
  ui.gate.splice(ui.gate.findIndex((x) => x.id === 'b1'), 1)[0].fail('Drive ขัดข้อง'); await flush();
  await ui.drain();
  assert.match(ui.load(), /พร้อมนำเสนอ 2\/2 ราย · โหลดไม่สำเร็จ 1 ไฟล์ ระบบจะลองใหม่เมื่อถึงสไลด์นั้น/);
  const asked = () => ui.asked().filter((x) => x === 'b1').length;
  assert.equal(asked(), 1);
  ui.block(9);
  let start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(1, '2.1');
  assert.equal(asked(), 2, 'ถึงสไลด์นั้น → ลองใหม่');
  ui.gate.shift().fail('Drive ขัดข้อง'); await flush(20);
  assert.match(ui.slide(), /Drive ขัดข้อง/);
  await ui.to(0, '1.1');
  assert.match(ui.slide(), /แสดงไฟล์ PDF นี้บนสไลด์ไม่ได้/);
  await ui.to(1, '2.1');
  assert.equal(asked(), 2, 'ไม่วนโหลดเอง');
  ui.key('Escape'); await flush();
  ui.block(0); ui.pdf.retry = () => true;
  const n = ui.asked().length;
  start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(0, '1.1');
  assert.match(ui.slide(), /<canvas /, 'ตัวอ่านกลับมาแล้วเปิดจากไฟล์ที่โหลดไว้');
  assert.equal(ui.asked().slice(n).includes('a0'), false);
});
