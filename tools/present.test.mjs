// KBS-105: โหมดนำเสนอรายสถานประกอบการต่อคณะกรรมการใหญ่ — ผู้ดูแลและผู้บริหาร · เฉพาะคำขอที่กรรมการส่งผลแล้ว
// ข้อมูลปลอมจาก tools/seed.mjs — ไม่แตะข้อมูลจริง · รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { makeStaffGas } from './staff-files.mjs';
import { seedState } from './seed.mjs';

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

test('ตัวอ่าน PDF (KBS-120, KBS-124): เจ้าหน้าที่ที่เข้าระบบแล้วทุกบทบาท · ถอดแล้วได้ PDF.js ที่ครบไฟล์', async () => {
  const { g, rev, viewer } = await setup();
  throws(() => g.call('apiPresentPdfLib', 'bad'), /หมดเวลาเข้าระบบ/);
  const r = plain(g.call('apiPresentPdfLib', viewer));
  assert.deepEqual(plain(g.call('apiPresentPdfLib', rev)), r, 'กรรมการใช้ในหน้าให้คะแนน');
  for (const k of ['lib', 'worker']) assert.match(gunzipSync(Buffer.from(r[k], 'base64')).toString('utf8'), /Copyright \d+ Mozilla Foundation[\s\S]*export\{/, k);
  for (const f of ['s_pdflib', 's_pdfworker']) assert.match(readFileSync(new URL('../staff/' + f + '.html', import.meta.url), 'utf8').slice(0, 300), /PDF\.js [\d.]+ .*Apache License 2\.0/, 'มีข้อความลิขสิทธิ์');
  assert.doesNotMatch(readFileSync(new URL('../staff/s_index.html', import.meta.url), 'utf8'), /s_pdf(lib|worker)/, 'ไม่โหลดพร้อมหน้าเว็บ');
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

/* ---------------- หน้าเว็บ (KBS-110): รัน s_present.html ใน vm กับ DOM จำลองขนาดเล็ก ----------------
   DOM จำลองแยกแท็กจาก innerHTML เป็นลูกแบบแบน (ไม่ซ้อน) พอสำหรับหา id ปุ่ม และลำดับ Tab
   API ตอบกลับใน setImmediate (ไม่ใช่ microtask) เพื่อให้เห็นการเรียกซ้ำเป็นรอบ ๆ แทนที่จะค้างทั้งเทสต์ */
const TAG_RE = /<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g;
function makeDom() {
  const byId = new Map();
  const doc = { activeElement: null, fullscreenEnabled: false, fullscreenElement: null, keys: [] };
  const sel1 = (piece) => {
    const p = piece.trim(), not = [], has = [];
    if (p[0] === '#') return (el) => el.attrs.id === p.slice(1);
    if (p[0] === '.') return (el) => el.classList.contains(p.slice(1));
    const tag = (/^\w+/.exec(p) || [''])[0].toUpperCase();
    for (const m of p.matchAll(/:not\(\[([\w-]+)\]\)/g)) not.push(m[1]);
    for (const m of p.replace(/:not\(\[[\w-]+\]\)/g, '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) has.push([m[1], m[2]]);
    return (el) => (!tag || el.tagName === tag) && not.every((a) => !(a in el.attrs)) &&
      has.every(([a, v]) => a in el.attrs && (v === undefined || el.attrs[a] === v));
  };
  const matcher = (sel) => { const fs = sel.split(',').map(sel1); return (el) => fs.some((f) => f(el)); };
  class El {
    constructor(tag, attrs = {}, parent = null) {
      this.tagName = tag.toUpperCase(); this.attrs = { ...attrs }; this.parent = parent; this.kids = []; this.html = '';
      this.inert = false; this.style = {}; this.on = {}; this.connected = true; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.clientWidth = 0;
      const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
      this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
        toggle: (c, on) => ((on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c)) };
      if (attrs.id) byId.set(attrs.id, this);
    }
    get id() { return this.attrs.id || ''; }
    set id(v) { this.attrs.id = v; byId.set(v, this); }
    get hidden() { return 'hidden' in this.attrs; }
    set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
    get disabled() { return 'disabled' in this.attrs; }
    set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
    get isConnected() { return this.connected; }
    get offsetParent() { for (let e = this; e; e = e.parent) if (e.hidden) return null; return {}; }
    get innerHTML() { return this.html; }
    set innerHTML(h) {
      this.kids.forEach((k) => k.detach());
      this.kids = []; this.html = h;
      for (const m of h.matchAll(TAG_RE)) {
        const attrs = {};
        for (const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] === undefined ? '' : a[2];
        this.kids.push(new El(m[1], attrs, this));
      }
    }
    set textContent(t) { this.html = String(t); }
    get textContent() { return this.html; }
    detach() { this.connected = false; if (byId.get(this.id) === this) byId.delete(this.id); this.kids.forEach((k) => k.detach()); }
    remove() { this.detach(); if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); }
    appendChild(el) { el.parent = this; el.connected = true; this.kids.push(el); return el; }
    all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
    querySelectorAll(sel) { return this.all().filter(matcher(sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) { const m = matcher(sel); for (let e = this; e; e = e.parent) if (m(e)) return e; return null; }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    setAttribute(k, v) { if (k === 'id') this.id = String(v); else this.attrs[k] = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }
    focus() { doc.activeElement = this; }
    requestFullscreen() { return Promise.resolve(); }
  }
  const body = new El('body'), app = body.appendChild(new El('div', { id: 'app' }, body));
  let main = app.appendChild(new El('main', { id: 'main' }, app));
  Object.assign(doc, {
    body,
    createElement: (t) => new El(t, {}, null),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => (sel[0] === '#' ? byId.get(sel.slice(1)) || null : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (t, f) => { if (t === 'keydown') doc.keys.push(f); },
    removeEventListener: (t, f) => { doc.keys = doc.keys.filter((x) => x !== f); },
    exitFullscreen: () => Promise.resolve()
  });
  const shell = (html) => { main.remove(); main = app.appendChild(new El('main', { id: 'main' }, app)); main.innerHTML = html; };
  return { doc, byId, shell };
}

const escH = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

/** เปิดหน้า "นำเสนอคณะกรรมการ" ด้วยข้อมูลจริงจาก fake GAS (routes แทนคำตอบบาง API ได้) */
function presentUi(g, token, routes = {}) {
  const { doc, byId, shell } = makeDom();
  const calls = [], held = [], announced = [], toasts = [], revoked = [];
  let blobN = 0;
  const Staff = {
    esc: escH, icon: (n) => '<i data-i="' + n + '"></i>',
    fmt: { d1: (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1)), n: (v) => String(v) },
    views: {}, onReset() {}, announce: (t) => announced.push(t), toast: (m) => toasts.push(m), shell,
    S: { view: 'present' }, B: { awards: [{ code: 'A' }], siteTitle: 'QA Award' },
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
    pageHead: (t, l, id) => '<button type="button" id="' + id + '">โหลดใหม่</button>',
    awardChips: () => '', errBox: (m) => '<div role="alert">' + escH(m) + '</div>', loadingBox: () => '<div class="loading"></div>',
    orNone: (v) => (v ? escH(v) : '<span class="r-muted">ไม่ระบุ</span>'), productLabel: {}, restoreFilter() {}
  };
  const ctx = {
    Staff, Review, document: doc, window: { scrollY: 0, scrollTo() {}, QA_IMG: {}, addEventListener() {}, removeEventListener() {} }, QA_IMG: {},
    URL: { createObjectURL: () => 'blob:pr-' + (++blobN), revokeObjectURL: (u) => revoked.push(u) },
    Blob: class { constructor(p, o) { this.type = o && o.type; } },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'), console: { ...console, warn() {} }, setTimeout, clearTimeout,
    // รูปแนวตั้ง/แนวนอน และ PDF จำลอง: กำหนดจากเทสต์ (ค่าเริ่มต้นแนวนอน · ไม่มีตัวอ่าน PDF)
    Image: class { set src(u) { this.naturalWidth = 3; this.naturalHeight = 2; setImmediate(() => this.onload()); } }
  };
  const src = ['s_pdf', 's_present'].map((f) => readFileSync(new URL('../staff/' + f + '.html', import.meta.url), 'utf8').replace(/<\/?script>/g, '')).join('\n');
  runInNewContext(src + '\n;globalThis.Present = Present; globalThis.PdfView = PdfView;', ctx);
  const ui = {
    P: ctx.Present.P, pdf: ctx.PdfView, view: Staff.views.present, doc, calls, held, announced, toasts, revoked,
    el: (id) => byId.get(id) || null,
    click(el) { const ev = { target: el, preventDefault() {} }; for (let e = el; e; e = e.parent) (e.on.click || []).forEach((f) => f(ev)); },
    key(k, opt = {}) {
      const ev = { key: k, shiftKey: !!opt.shift, target: doc.activeElement || doc.body, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      doc.keys.slice().forEach((f) => f(ev));
      return ev;
    },
    slide: () => byId.get('pr-slide').innerHTML,
    count: (name, id) => calls.filter((c) => c[0] === name && (id === undefined || c[1] === id)).length,
    async open(ids) {
      Staff.views.present.show(); await flush();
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
  assert.ok(ui.count('apiPresentPdfLib') <= 2, 'ตัวอ่าน PDF ที่โหลดไม่สำเร็จไม่ถูกขอซ้ำทุกไฟล์');
  const photos = x.d.photos.map((p) => p.files[0].id);
  assert.ok(photos.length && photos.every((f) => ui.P.F[f] && ui.P.F[f].state === 'ok'), 'ภาพประกอบโหลดสำเร็จ');
});

test('สไลด์ (19): เซิร์ฟเวอร์ปฏิเสธต่อเนื่อง → เรียก API ครั้งเดียว จนกว่าจะกด "ลองอีกครั้ง"', async () => {
  const { g, admin, A } = await setup();
  const ui = presentUi(g, admin, { apiPresentApp: (a, res, rej) => rej(new Error('คำขอนี้ถูกปลดล็อกแล้ว')) });
  await ui.open();
  await ui.to(0);
  assert.equal(ui.count('apiPresentApp', A[0].id), 1, 'ไม่วนเรียกซ้ำเอง');
  assert.match(ui.slide(), /คำขอนี้ถูกปลดล็อกแล้ว/);
  const again = ui.el('pr-slide').querySelector('button[data-again]');
  assert.ok(again, 'มีปุ่มลองอีกครั้ง');
  ui.click(again);
  await flush(12);
  assert.equal(ui.count('apiPresentApp', A[0].id), 2, 'กดลองอีกครั้ง = เรียกเพิ่ม 1 ครั้ง');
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

test('สไลด์ (16): คุณสมบัติ 3 สถานะ (ผ่าน / ไม่ผ่าน / ไม่ได้ประเมิน) และความเห็นของข้อคุณสมบัติที่ผ่าน', async () => {
  const { g, admin, rev, A } = await setup();
  const gates = g.ctx.QA_AWARDS.annual.sections.flatMap((s) => s.items).filter((x) => x.type === 'gate').map((x) => x.id);
  const items = { [gates[0]]: { pass: true, note: 'ใบอนุญาตครบ ยังไม่หมดอายุ' }, [gates[1]]: { pass: false, note: 'ไม่พบหลักฐานคุณภาพการผลิต' } };
  let r = g.call('apiReviewSave', rev, A[2].id, { items }, g.call('apiReviewOpen', rev, A[2].id).review.updatedAt);
  g.call('apiReviewSubmit', rev, A[2].id, r.review.updatedAt);
  const d = plain(g.call('apiPresentApp', admin, A[2].id));
  const gi = d.sections.flatMap((s) => s.items).filter((x) => x.type === 'gate');
  assert.deepEqual(gi.map((x) => x.pass), [true, false, null, null, null, null], 'ข้อที่ไม่ได้ประเมินเป็น null');
  assert.equal(d.result, 'notQualified');

  const ui = presentUi(g, admin);
  await ui.open([A[2].id]);
  await ui.to(0);
  assert.match(ui.slide(), /ไม่ได้ประเมิน 4 ข้อ/, 'ภาพรวมบอกจำนวนข้อที่ไม่ได้ประเมิน');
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

test('สไลด์ (13): โหลดรายชื่อใหม่แล้วรายละเอียดที่คะแนนเปลี่ยนถูกโหลดใหม่ blob เก่าถูกคืน · ออกจากหน้าระหว่างโหลดไม่ค้างสถานะ', async () => {
  const { g, admin, A } = await setup();
  let bump = null; // จำลองผู้ดูแลแก้คะแนน A[0]
  const ui = presentUi(g, admin, {
    apiPresentList: (a, res) => {
      const L = plain(g.call('apiPresentList', admin, ...a));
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
  const oldUrls = Object.values(ui.P.F).filter((f) => f.app === A[0].id).map((f) => f.url);
  assert.ok(oldUrls.length, 'ไฟล์รู้ว่าเป็นของคำขอใด');
  ui.key('Escape');
  bump = { id: A[0].id, total: 90 };
  ui.view.show(); await flush(); // เปิดเมนูอีกครั้ง (ไม่กดโหลดใหม่)
  assert.equal(ui.P.det[A[0].id], undefined, 'คะแนนเปลี่ยน → ทิ้งรายละเอียดเดิม');
  assert.equal(ui.P.det[A[1].id].state, 'ok', 'รายที่ไม่เปลี่ยนเก็บไว้');
  for (const u of oldUrls) assert.ok(ui.revoked.includes(u), 'คืน blob เก่า');
  const start = ui.el('pr-start'); start.focus(); ui.click(start); await flush(30);
  await ui.to(0);
  assert.equal(ui.P.det[A[0].id].d.total, 90);
  assert.match(ui.slide(), /<span class="tnum">90\.0<\/span>/, 'สไลด์แสดงคะแนนใหม่');
  ui.key('Escape');
  ui.click(ui.el('pr-reload')); await flush();
  assert.equal(ui.P.det[A[1].id], undefined, 'กดโหลดใหม่ → ทิ้งรายละเอียดทั้งหมดของประเภทนี้');

  // ออกจากเมนูระหว่างโหลด → คำตอบเก่าไม่ทำให้ค้าง "กำลังโหลด"
  const ui2 = presentUi(g, admin, { apiPresentApp: (a, res, rej, hold) => hold({}) });
  await ui2.open();
  assert.equal(ui2.P.det[A[0].id].state, 'loading');
  ui2.view.leave();
  ui2.held.forEach((h) => h.rej(Object.assign(new Error('คำตอบเก่า'), { stale: true })));
  await flush();
  assert.equal(ui2.P.det[A[0].id], undefined, 'ไม่ค้างสถานะกำลังโหลด');
  const n = ui2.count('apiPresentApp', A[0].id);
  await ui2.open();
  assert.equal(ui2.count('apiPresentApp', A[0].id), n + 1, 'กลับเข้ามาแล้วโหลดใหม่');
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
  const x = ui.el('pr-view-x'), link = v.querySelector('a[href]');
  assert.equal(ui.doc.activeElement, x);
  let ev = ui.key('Tab');
  assert.ok(ev.defaultPrevented && ui.doc.activeElement === link, 'Tab จากปุ่มสุดท้ายวนกลับปุ่มแรกในกรอบ');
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

test('หน้าของข้อ (KBS-120): PDF หลายหน้าและรูปแนวตั้งวางคู่ · → ทีละหน้า · ↓ ข้ามข้อ · ← กลับมาหน้าสุดท้าย · ไฟล์ยังไม่มาถึงไม่ข้ามเอง', async () => {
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
  assert.match(ui.pos(), /หน้า 1\/4$/, '5 หน้าแนวตั้ง = 3 หน้าจอ + รูป 1');
  assert.deepEqual(canv(), ['P5:0', 'P5:1']);
  // KBS-123: กรอบหน้า PDF ใช้ PageDown เลื่อนอ่าน ไม่เปลี่ยนสไลด์
  ui.click(zoomBtns(ui)[0]);
  assert.ok(ui.el('pr-view-b'), 'เปิดกรอบหน้า PDF');
  assert.equal(ui.key('PageDown').defaultPrevented, false);
  assert.equal(ui.el('pr-view').hidden, false);
  ui.key('Escape');
  ui.key('ArrowRight'); ui.key('ArrowRight');
  assert.deepEqual(canv(), ['P5:4']);
  ui.key('ArrowRight');
  assert.match(ui.pos(), /หน้า 4\/4$/);
  assert.match(ui.slide(), /<img /);
  ui.key('ArrowRight'); await flush(30);
  assert.match(ui.pos(), /^ข้อ 2\.2 /);
  assert.match(ui.slide(), /เปิดไฟล์ไม่ได้/);
  const n = ui.count('apiPresentFile');
  await flush(30);
  assert.equal(ui.count('apiPresentFile'), n, 'ไฟล์ที่โหลดไม่สำเร็จไม่วนโหลดเอง');
  ui.key('ArrowLeft');
  assert.match(ui.pos(), /^ข้อ 2\.1 .*หน้า 4\/4$/, 'ย้อนกลับมาหน้าสุดท้ายของข้อก่อน');
  ui.key('ArrowDown'); ui.key('ArrowUp');
  assert.match(ui.pos(), /^ข้อ 2\.1 .*หน้า 1\/4$/, '↑ ไปต้นข้อก่อน');
  ui.view.leave(); ui.P.award = 'A';
  ui.key('Escape'); ui.view.show(); await flush(12); ui.click(ui.el('pr-reload')); await flush(12);
  assert.equal(destroyed, 1, 'โหลดใหม่แล้วคืนหน่วยความจำของ PDF');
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
  ui.view.show(); await flush();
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

/** ช่องภาพช่องที่ 2 (เห็นป้ายชื่อ) มีหลายภาพ · ไฟล์ปลอมตอบเป็นรูป ยกเว้นที่กำหนดให้ค้างหรือล้ม */
const manyPhotos = (g, token, files) => ({
  apiPresentApp: (a, res) => { const d = plain(g.call('apiPresentApp', token, ...a)); d.photos[1].files = files; res(d); }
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
  assert.equal(ui.count('apiPresentFile', undefined) > 0 && ui.calls.some((c) => c[0] === 'apiPresentFile' && c[2] === 'ph2'), false, 'ภาพที่เหลือโหลดเมื่อเปิดดู');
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
