import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeStaffGas } from './staff-files.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const css = read('src/css.html').replace(/\/\*[\s\S]*?\*\//g, '');
const root = css.match(/:root\s*\{([^}]+)\}/)[1];
const definitions = source => new Set(Array.from(source.matchAll(/(--[\w-]+)\s*:/g), m => m[1]));
const legacy = `emerald emerald-600 emerald-50 emerald-100 navy navy-900 blue-900 blue-700
  gold-1 gold-2 gold-3 forest forest-2 mint mint-2 amber-bg amber-tx red red-bg
  ink ink-2 ink-3 line bg radius shadow muted`.split(/\s+/);

test('shared :root retains legacy aliases', () => {
  const aliases = definitions(root);
  for (const name of legacy) assert.ok(aliases.has('--' + name), name);
});

test('each app resolves its CSS variables without the other app’s files', () => {
  const shared = definitions(css);
  for (const dir of ['src', 'staff']) {
    const names = readdirSync(new URL('../' + dir, import.meta.url))
      .filter(name => (dir === 'src' ? /^js_.*\.html$/ : /\.html$/).test(name));
    const files = names.map(name => [dir + '/' + name, read(dir + '/' + name)]);
    const known = new Set(shared);
    for (const [, source] of files) for (const name of definitions(source)) known.add(name);
    for (const [file, source] of [['src/css.html', css], ...files]) {
      for (const [, name] of source.matchAll(/var\(\s*(--[\w-]+)/g)) {
        assert.ok((file === 'src/css.html' ? shared : known).has(name), file + ' references ' + name);
      }
    }
  }
});

test('DESIGN_SYSTEM.md documents every palette token', () => {
  const documented = new Set(read('DESIGN_SYSTEM.md').match(/--c-[\w-]+/g));
  for (const name of definitions(css)) if (name.startsWith('--c-')) assert.ok(documented.has(name), name);
});

test('staff CSS uses defined tokens and keeps literal colours inside its first :root', () => {
  const staff = read('staff/s_css.html').replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens = staff.match(/^\s*<style>\s*:root\s*\{[^}]*\}/);
  assert.ok(tokens, 'expected the staff token block first');
  const known = definitions(root + staff);
  for (const [, name] of staff.matchAll(/var\(\s*(--[\w-]+)/g)) {
    assert.ok(known.has(name), 'staff/s_css.html references ' + name);
  }
  // Exclude ID selectors, including future IDs made up of hexadecimal letters.
  const rules = staff.slice(tokens[0].length).replace(/[^{}]+(?=\{)/g, '');
  assert.doesNotMatch(rules, /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?)\(/i);
});

test('staff chart series, grid and award marks have sufficient contrast on cards', () => {
  const staff = read('staff/s_css.html');
  const tokens = new Map(Array.from((root + staff).matchAll(/(--[\w-]+):\s*([^;]+);/g), m => [m[1], m[2]]));
  function luminance(name) {
    const value = tokens.get(name);
    const alias = value.match(/^var\((--[\w-]+)\)$/);
    if (alias) return luminance(alias[1]);
    assert.match(value, /^#[\da-f]{6}$/i);
    const [r, g, b] = value.slice(1).match(/../g).map(hex => {
      const x = parseInt(hex, 16) / 255;
      return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  for (const token of ['chart-created', 'chart-submitted', 'chart-draft', 'chart-cutoff', 'chart-grid',
    'award-a', 'award-b', 'award-p', 'award-e']) {
    const ratio = (luminance('--surface-bg') + .05) / (luminance('--' + token) + .05);
    assert.ok(ratio >= (token.startsWith('award') ? 4.5 : 3), token + ' ' + ratio);
  }
});

test('staff shell keeps role menus, names, icons and the score parent', () => {
  const context = { window: { BOOT: { siteTitle: 'A & B' }, addEventListener() {} } };
  runInNewContext(read('staff/s_core.html').replace(/<\/?script>/g, ''), context);
  const { S, views, header, icon } = context.Staff;
  assert.doesNotMatch(header(), /data-nav|s-logout/);
  for (const name of ('file-text calendar pencil check-circle x alert-circle chevron-left log-out mail clock menu ' +
    'external-link list-checks user chart-column refresh-cw percent printer folder presentation maximize zoom-in zoom-out image').split(' ')) {
    assert.match(icon(name, 16), /^<svg .*width="16" height="16".*stroke="currentColor" stroke-width="2".*aria-hidden="true">.+<\/svg>$/, name);
  }
  assert.equal(icon('constructor'), '');
  assert.equal(icon('menu', '24" onclick="bad'), icon('menu', 20));
  for (const [role, ids] of Object.entries({
    admin: ['intake', 'manage', 'assign', 'cases', 'mywork', 'progress', 'stats', 'present'], viewer: ['intake', 'progress', 'stats', 'present'], reviewer: ['mywork', 'progress']
  })) {
    S.me = { role, email: 'a"b', name: '<b>', roleLabel: role };
    for (const id of ids) {
      S.view = id;
      const html = header();
      assert.deepEqual(Array.from(html.matchAll(/data-nav="(\w+)"/g), m => m[1]), ids);
      assert.match(html, /title="a&quot;b">&lt;b&gt;/);
      assert.equal(html.match(/aria-current="page"/g).length, 1);
      assert.ok(html.includes('data-nav="' + id + '"') && html.split('data-nav="' + id + '"')[1].split('>')[0].includes('aria-current'));
      if (id !== 'intake' && role !== 'viewer') {
        S.view = 'score';
        views.score = { parent: () => id };
        assert.equal(header(), html);
      }
    }
  }
});

test('staff sidebar starts by window width and follows it on resize; filters and modal errors stay accessible', () => {
  let wide = true;
  const handlers = {};
  const side = { collapsed: null, classList: { toggle(name, on) { if (name === 'is-collapsed') side.collapsed = on; } } };
  const button = { expanded: null, setAttribute(name, value) { if (name === 'aria-expanded') button.expanded = value; } };
  const context = {
    window: {
      BOOT: { siteTitle: 'T' }, addEventListener(name, fn) { handlers[name] = fn; },
      matchMedia: query => ({ matches: /1536px/.test(query) ? wide : true })
    },
    document: { getElementById: id => id === 's-sidebar' ? side : id === 's-collapse' ? button : null }
  };
  const core = read('staff/s_core.html');
  runInNewContext(core.replace(/<\/?script>/g, ''), context);
  const { S, header } = context.Staff;
  S.me = { role: 'admin', email: 'a@example.com', name: 'A', roleLabel: 'admin' };
  S.view = 'intake';
  assert.doesNotMatch(header(), /staff-sidebar is-collapsed/);
  assert.match(header(), /id="s-collapse"[^>]*aria-expanded="true"/);
  wide = false;
  handlers.resize();
  assert.equal(side.collapsed, true);
  assert.equal(button.expanded, 'false');
  assert.match(header(), /staff-sidebar is-collapsed/);
  wide = true;
  handlers.resize();
  assert.equal(side.collapsed, false);
  assert.equal(button.expanded, 'true');
  // กดพับ/ขยายเองแล้วต้องไม่ถูกขนาดหน้าต่างเปลี่ยนกลับ
  assert.match(core, /getElementById\('s-collapse'\)\.addEventListener\('click', function \(\) \{\s*picked = true;/);
  assert.match(core, /if \(!picked && collapsed !== null && autoCollapsed\(\) !== collapsed\)/);
  // ช่องเหตุผลในกล่องยืนยัน: เว้นว่างแล้วต้องบอกเครื่องอ่านจอว่าช่องนี้ผิด
  assert.match(core, /whyEl\.setAttribute\('aria-invalid', 'true'\)/);
  // ตัวกรองหน้าติดตามการให้คะแนนใช้ช่องกรอกมาตรฐาน (สูงอย่างน้อย 44px)
  assert.match(read('staff/s_progress.html'), /<select class="input" id="' \+ id \+ '">/);
});

test('วันที่จัดตั้งที่กรอกปี พ.ศ. แสดงปีถูก และค่าที่ไม่ใช่วันที่ไม่ทำให้หน้าให้คะแนนเปิดไม่ได้ (KBS-74)', () => {
  let html;
  const context = {
    window: { BOOT: { productGroups: [], awards: [] }, addEventListener() {}, scrollTo() {} },
    document: { getElementById() { return null; }, querySelectorAll() { return []; } },
    setTimeout() {}, clearTimeout() {}
  };
  for (const page of ['s_core', 's_review', 's_score']) {
    runInNewContext(read('staff/' + page + '.html').replace(/<\/?script>/g, ''), context);
  }
  const { Staff, Score } = context;
  Staff.shell = markup => { html = markup; };
  Staff.call = () => new Promise(() => {});
  Staff.S.view = 'score';
  const founded = date => {
    Score.P().data = { app: { id: 'QA70-A-0001', award: 'A', applicant: { establishedDate: date } }, role: 'reviewer', canEdit: true,
      review: { status: 'todo', items: {}, adminItems: [] }, criteria: { sections: [{ items: [{ id: '1', title: 'x', type: 'gate', warnYears: 3 }], max: 0 }] },
      answers: {}, self: { 1: { ok: true } }, origItems: {}, summary: {}, thresholds: {}, files: {} };
    Score.goItem(0);
    return html.match(/วันที่จัดตั้ง<\/span><div class="v">([^<]*)</)[1];
  };
  assert.equal(founded('2010-05-01'), '1 พ.ค. 2553');
  assert.equal(founded('2553-05-01'), '1 พ.ค. 2553');
  for (const bad of ['ไม่ใช่วันที่', '2010-13-45', '01/05/2553']) assert.equal(founded(bad), '—');
  // วันที่จากแท็บอื่นที่คนแก้มือใน Sheet ใช้ตัวแสดงเดียวกัน
  assert.equal(Staff.fmt.dateShort('25/12/2569'), '—');
  assert.equal(Staff.fmt.dateShort(''), '');
});

test('staff assignment, work and scoring use registered Lucide icons', () => {
  const context = { window: { BOOT: {}, addEventListener() {} } };
  runInNewContext(read('staff/s_core.html').replace(/<\/?script>/g, ''), context);
  for (const file of ['staff/s_review.html', 'staff/s_manage.html', 'staff/s_cases.html', 'staff/s_score.html', 'staff/s_stats.html']) {
    const source = read(file);
    const calls = [...source.matchAll(/\bStaff\.icon\s*\(\s*([^,)]+)/g)];
    assert.ok(calls.length, file);
    for (const [, arg] of calls) {
      const literal = arg.trim().match(/^(['"])([\w-]+)\1$/);
      assert.ok(literal, file + ' needs a static icon name: ' + arg);
      assert.match(context.Staff.icon(literal[2]), /^<svg .*aria-hidden="true">.+<\/svg>$/, file + ': ' + arg);
    }
    assert.doesNotMatch(source, /[↻‹›✓×✎↗▸🔒]/u);
  }
});

const SHARED_JS = (await makeStaffGas()).ctx.staffSharedJs_(); // สูตรที่เซิร์ฟเวอร์ส่งไปหน้าเว็บ (KBS-84)
/** สคริปต์จริงของหน้ามอบหมายงาน งานของฉัน ให้คะแนน ติดตาม และสถิติรายข้อ (ไม่ต้องมีเบราว์เซอร์) · shown() = HTML ที่วาดล่าสุด */
function staffPages(boot) {
  let html;
  const context = {
    window: { BOOT: { productGroups: [], awards: [], ...boot }, addEventListener() {}, scrollTo() {} },
    document: { getElementById() { return null; }, querySelectorAll() { return []; } },
    setTimeout() {}, clearTimeout() {}
  };
  runInNewContext(SHARED_JS, context);
  for (const page of ['staff/s_core', 'staff/s_review', 'staff/s_manage', 'staff/s_cases', 'src/pdf', 'staff/s_score', 'staff/s_progress', 'staff/s_stats']) {
    runInNewContext(read(page + '.html').replace(/<\/?script>/g, ''), context);
  }
  context.Staff.shell = markup => { html = markup; };
  context.Staff.call = context.Staff.api = () => new Promise(() => {});
  return { Staff: context.Staff, Score: context.Score, Review: context.Review, Stats: context.Stats, shown: () => html };
}

test('คำขอสมุนไพรที่เลือกรูปแบบแล้ว ไม่แสดงว่า "ยังไม่เลือกรูปแบบ" (KBS-72)', async () => {
  const g = await makeStaffGas();
  const { Staff, Score, Review, shown } = staffPages({ productGroups: g.ctx.STAFF_PRODUCT_GROUPS });
  const row = { id: 'QA70-A-0001', award: 'A', status: 'todo', product: 'herb', checked: 0, total: 1, assignedAt: '2026-12-19' };
  // แท็บใบสมัครบอกแค่ "สมุนไพร" — หน้ามอบหมายงานและงานของฉันไม่รู้รูปแบบ
  Review.A.data = { apps: [row], reviewers: [], region: { from: '', none: [] } };
  Staff.S.view = 'assign';
  Staff.views.assign.show();
  assert.match(shown(), /class="p-sub">สมุนไพร<\/small>/);
  assert.match(shown(), /<option value="herb">สมุนไพร<\/option>/);
  assert.doesNotMatch(shown(), /ยังไม่เลือกรูปแบบ/);
  Review.W.data = { items: [row] };
  Staff.S.view = 'mywork';
  Staff.views.mywork.show();
  assert.match(shown(), />สมุนไพร · มอบหมาย/);
  // หน้าให้คะแนนรู้รูปแบบจากใบสมัคร
  Staff.S.view = 'score';
  const item = { id: '1', title: 'x', type: 'level', max: 1, levels: [], byType: { herb: 'ใช้แบบตรวจสมุนไพร' } };
  Score.P().data = { app: { ...row, product: 'herb_internal', applicant: { productType: 'herb', herbForm: 'internal' } }, role: 'reviewer', canEdit: true,
    review: { status: 'doing', items: {}, adminItems: [] }, criteria: { sections: [{ items: [item], max: 1 }] },
    answers: {}, self: { 1: { lo: 0, hi: 0 } }, origItems: {}, summary: {}, thresholds: {}, files: {} };
  Score.goItem(0);
  assert.match(shown(), /<b>สมุนไพร \(ใช้ภายใน\):<\/b> ใช้แบบตรวจสมุนไพร/);
  assert.doesNotMatch(shown(), /ยังไม่เลือกรูปแบบ/);
});

test('หน้าของผู้ดูแล: ชื่อที่ผู้สมัครพิมพ์ถูก escape · การ์ดรวมกันเท่าทุกคำขอ · ปุ่มตรงกับสถานะ (KBS-83)', () => {
  const { Staff, Review, shown } = staffPages({ awards: [{ code: 'A' }], productGroups: [{ key: 'food', label: 'อาหาร' }] });
  const bad = '"><img src=x onerror=alert(1)>';
  const person = (email, role, active, regions, name = email) => ({ email, name, role, regions, active, load: 1 });
  const row = (n, o) => ({ id: 'QA70-A-000' + n, award: 'A', product: 'food', province: 'เลย', region: 8, sent: '2026-12-19', name: 'กลุ่ม ' + n, productName: 'ของ ' + n,
    folder: 'f' + n, reviewer: 'r@example.com', status: 'todo', checked: 0, items: 21, score: null, result: '', ...o });
  Staff.S.me = { email: 'me@example.com', role: 'admin' };
  Review.A.data = {
    region: { from: '2026-12-28', none: [3, 13] },
    reviewers: [person('r@example.com', 'reviewer', true, [8], bad), person('old@example.com', 'reviewer', false, []), person('me@example.com', 'admin', true, [1, 4])],
    apps: [row(1, { name: bad, productName: bad, reviewer: '', status: 'none' }), row(2), row(3, { reviewer: 'me@example.com', status: 'doing', checked: 2 }),
      row(4, { status: 'done', score: 84.5, result: 'pass', checked: 21 }), row(5, { status: 'withdraw', withdrew: ['r@example.com'] }),
      row(6, { reviewer: 'old@example.com' }), row(7, { name: '', productName: '', province: '', region: null, folder: '' })]
  };
  const open = (view) => { Staff.S.view = view; Staff.views[view].show(); return shown(); };
  for (const view of ['assign', 'manage']) {
    const html = open(view);
    assert.doesNotMatch(html, /<img/, view);
    assert.equal(html.split('&lt;img src=x onerror=alert(1)&gt;').length - 1 >= 3, true, view + ': ชื่อสถานประกอบการ ผลิตภัณฑ์ และกรรมการ');
    assert.match(html, /เขต 8/);
    assert.match(html, /ไม่ระบุ/);
    assert.match(html, /<select class="input" id="[rm]-f-region"><option value="all" selected>ทุกเขต<\/option><option value="8">เขต 8<\/option><option value="none">ไม่ระบุ<\/option><\/select>/, view);
  }
  // ตารางมอบหมายงาน: ประเภทรางวัลอยู่ใต้เลขคำขอ ให้ชื่อสถานประกอบการกับผลิตภัณฑ์มีที่พอที่จอ 1280
  const plain = (s) => s.replace(/<[^>]+>/g, '').trim();
  const assign = open('assign');
  assert.deepEqual([...assign.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].map((m) => plain(m[1])),
    ['เลขคำขอ', 'สถานประกอบการ', 'ชื่อผลิตภัณฑ์', 'จังหวัด', 'เขตสุขภาพ', 'ส่งเมื่อ', 'กรรมการ', 'สถานะ', 'คะแนน']);
  assert.match(assign, /<th scope="row"><b class="r-id tnum">QA70-A-0002<\/b><span class="r-aw">.*?ประจำปี<\/span><\/th>/);
  // คนที่ไม่ได้ดูแลเขตของคำขอเลือกได้ มีคำกำกับว่านอกเขต (KBS-171 · เดิมเลือกไม่ได้ KBS-83)
  const options = () => Object.fromEntries([...open('assign').matchAll(/<option value="([^"]+@[^"]+)"( disabled)?>(.*?)<\/option>/g)].filter((m) => / · /.test(m[3]))
    .map((m) => [m[1], (m[2] ? 'ปิด ' : '') + m[3].split(' · ').slice(1).join(' · ')]));
  Review.A.sel = { 'QA70-A-0002': true };
  assert.deepEqual(options(), { 'r@example.com': 'เขต 8 · งาน 1', 'old@example.com': 'ปิด ทุกเขต · งาน 1 · ไม่ใช้งาน', 'me@example.com': 'เขต 1, 4 · งาน 1 · นอกเขตของคำขอ' });
  Review.A.sel = { 'QA70-A-0002': true, 'QA70-A-0007': true }; // 0007 ไม่รู้จังหวัด
  assert.equal(options()['r@example.com'], 'เขต 8 · งาน 1 · นอกเขตของคำขอ');
  Review.A.sel = {};
  open('manage');
  const html = shown();
  const cards = Object.fromEntries([...html.matchAll(/data-card="(\w+)".*?class="v[^"]*">(\d+)</gs)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(cards, { none: 1, again: 2, wait: 3, done: 1 });
  const rows = Object.fromEntries([...html.matchAll(/<tr data-id="QA70-A-000(\d)">(.*?)<\/tr>/gs)].map((m) => [m[1], m[2]]));
  const buttons = (n) => [...rows[n].matchAll(/<(button|a) [^>]*>(.*?)<\/\1>/gs)].map((m) => m[2].replace(/<svg.*?<\/svg>/gs, '').trim());
  // "เปิดให้แก้ไข" (KBS-163): ทุกคำขอที่ยังไม่ส่งผลคะแนนและไม่ได้รอเอกสารเพิ่มเติม
  assert.deepEqual(buttons(1), ['มอบหมาย', 'เปิดให้แก้ไข', 'Google Drive']);
  assert.deepEqual(buttons(2), ['เปลี่ยนกรรมการ', 'แก้คะแนน', 'เปิดให้แก้ไข', 'Google Drive']);
  assert.deepEqual(buttons(3), ['เปลี่ยนกรรมการ', 'ให้คะแนน', 'เปิดให้แก้ไข', 'Google Drive'], 'งานของตัวเอง');
  assert.deepEqual(buttons(4), ['เปลี่ยนกรรมการ', 'แก้คะแนน', 'Google Drive'], 'ส่งผลคะแนนแล้ว ต้องปลดล็อกผลคะแนนก่อน');
  assert.deepEqual(buttons(5), ['เปลี่ยนกรรมการ', 'ดูคะแนน', 'เปิดให้แก้ไข', 'Google Drive'], 'ขอถอนตัวแล้วแก้ไม่ได้');
  assert.deepEqual(buttons(7), ['เปลี่ยนกรรมการ', 'แก้คะแนน', 'เปิดให้แก้ไข']);
  assert.match(rows[1], /<button class="btn btn-sm btn-ghost" type="button" data-reopen="QA70-A-0001" aria-label="เปิดให้แก้ไขคำขอ QA70-A-0001">/);
  assert.doesNotMatch(html, /m-reopened/, 'ไม่มีคำขอรอส่งใหม่ ไม่ขึ้นแถบ');
  // คำขอที่เปิดให้แก้ไขและยังไม่ส่งใหม่: แถบเหนือรายการ ชื่อที่ผู้สมัครพิมพ์ถูก escape
  Review.A.data.reopened = [{ id: 'QA70-A-0009', award: 'A', name: bad, productName: '', province: 'เลย' }];
  const again = open('manage');
  assert.match(again, /<div class="s-msg m-reopened" role="note"><strong>.*? เปิดให้ผู้สมัครแก้ไข รอส่งใหม่ 1 คำขอ<\/strong>/s);
  assert.match(again, /<li><b class="tnum">QA70-A-0009<\/b> — &quot;&gt;&lt;img src=x onerror=alert\(1\)&gt; · เลย<\/li>/);
  assert.doesNotMatch(again, /<img/);
  Review.A.data.reopened = [];
  assert.match(rows[7], /ยังไม่มีโฟลเดอร์/);
  assert.match(rows[2], /href="https:\/\/drive\.google\.com\/drive\/folders\/f2" target="_blank" rel="noopener"/);
  assert.match(rows[4], /84\.5.*ผ่านเกณฑ์/s);
  assert.match(rows[6], /ไม่ใช้งาน/);
  assert.match(rows[3], /ตรวจแล้ว 2\/21 ข้อ/);
});

test('หน้าสถิติรายข้อ: ตัวเลขตรงกับข้อมูล · แยกที่ผู้สมัครประเมินกับที่กรรมการให้ · ผู้บริหารส่งออกไม่ได้ (KBS-84)', () => {
  const AW = ['A', 'B', 'P', 'E'].map((code) => ({ code }));
  const { Staff, Stats, shown } = staffPages({ awards: AW, productGroups: [{ key: 'food', label: 'อาหาร' }, { key: 'herb', label: 'สมุนไพร' }] });
  const opt = (id, points) => ({ id, label: 'ตัวเลือก ' + id, points: String(points) });
  const secs = [
    { title: 'คุณสมบัติ', max: 0, items: [{ id: '1.1', type: 'gate', title: 'เป็นผู้ประกอบการ', max: 0, options: [] }] },
    { title: 'ผลิตภัณฑ์', max: 14, items: [
      { id: '2.1', type: 'choice', title: 'ฉลาก <img src=x>', max: 4, options: [opt('ok', 4), opt('no', 0)] },
      { id: '2.2', type: 'checks', title: 'มาตรฐาน', max: 10, options: [opt('th', 4), opt('intl', 6)] }] }
  ];
  const row = (award, done, v, o) => ({ award, done, product: 'food', region: 8, v, ...o });
  const ok = [1, 1, [], 1, []];
  Stats.T.data = {
    at: '2026-12-20T10:00:00', role: 'admin', unreadable: 0,
    awards: { A: secs, B: secs, P: secs, E: secs },
    rows: [
      row('B', true, [ok, [4, 4, ['ok'], 0, ['no']], [10, 10, ['th', 'intl'], 4, ['th']]]),
      row('B', true, [ok, [4, 4, ['ok'], 4, ['ok']], [0, 0, [], 4, ['th']]], { region: 1, product: 'herb' }),
      row('B', true, [[1, 1, [], 0, []], [4, 4, ['ok'], null, []], [10, 10, ['th', 'intl'], null, []]]), // ไม่ผ่านคุณสมบัติ ข้ามข้ออื่น
      row('B', false, [[1, 1, [], null, []], [0, 0, ['no'], null, []], [10, 10, ['th', 'intl'], null, []]], { region: 0 }),
      row('A', false, [[1, 1, [], null, []], [4, 4, ['ok'], null, []], [4, 4, ['th'], null, []]])
    ]
  };
  const open = (role) => { Staff.S.me = { email: 'a@example.com', role }; Staff.S.view = 'stats'; Staff.views.stats.show(); return shown(); };
  const plain = (s) => s.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const kpis = (html) => [...html.matchAll(/class="k">(.*?)<\/span><span class="v tnum">(.*?)<\/span>/gs)].map((m) => [plain(m[1]), plain(m[2]).replace(/ /g, '')]);
  const line = (html, id) => plain(new RegExp('<tr data-id="' + id.replace('.', '\\.') + '">(.*?)</tr>', 's').exec(html)[1]);
  const picks = (html, id) => [...new RegExp('<tr class="t-opts" data-of="' + id.replace('.', '\\.') + '".*?</table>', 's').exec(html)[0].matchAll(/<tr>(<th scope="row">.*?)<\/tr>/gs)].map((m) => plain(m[1]));
  let html = open('admin');
  // เริ่มที่ประเภทแรกที่มีผลคะแนน (A มีแต่คำขอที่ยังไม่ส่งผล)
  assert.deepEqual([...html.matchAll(/data-award="(\w+)" aria-pressed="(true|false)"/g)].map((m) => m[1] + m[2]), ['Afalse', 'Btrue', 'Pfalse', 'Efalse']);
  assert.deepEqual(kpis(html), [['คำขอที่นับ', '3/4'], ['ข้อที่ได้ไม่ถึงครึ่ง', '1/2'], ['ข้อที่ผู้สมัครประเมินสูงไป', '2/2'], ['ไม่ผ่านคุณสมบัติ', '1']]);
  // เฉลี่ยจาก 2 คำขอที่กรรมการให้คะแนนข้อนี้ คำขอที่ข้ามไม่นับทั้งสองฝ่าย
  assert.equal(line(html, '2.1'), '2.1 ฉลาก &lt;img src=x&gt; เต็ม 4 คะแนน · นับ 2 คำขอ 4.0 100% 2.0 50% −2.0');
  assert.equal(line(html, '2.2'), '2.2 มาตรฐาน เต็ม 10 คะแนน · นับ 2 คำขอ 5.0 50% 4.0 40% −1.0');
  assert.match(html, /aria-label="ผู้สมัคร 50% กรรมการ 40% ของคะแนนเต็ม"/);
  assert.deepEqual(picks(html, '2.2'), ['ตัวเลือก th 4 คะแนน 1 50% 2 100%', 'ตัวเลือก intl 6 คะแนน 1 50% 0 0%', 'ไม่ได้ตอบหรือไม่เลือกข้อใด 1 50% 0 0%']);
  assert.equal(line(html, '1.1'), '1.1 เป็นผู้ประกอบการ 3/3 100% 2/3 67%');
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /id="t-export"/);
  assert.match(html, /class="p-print">รางวัล B Best of the best · เขตสุขภาพ ทุกเขต · ผลิตภัณฑ์ ทุกประเภท · คำขอที่ส่งผลแล้ว · ข้อมูลเมื่อ 20 ธ\.ค\. 2569 10:00 น\./);
  assert.match(html, /<option value="all" selected>ทุกเขต<\/option><option value="1">เขต 1<\/option><option value="8">เขต 8<\/option><option value="none">ไม่ระบุ<\/option>/);
  // เฉพาะที่ผู้สมัครประเมิน: นับทุกคำขอ ไม่มีคอลัมน์กรรมการ
  Stats.T.f.all = true;
  html = open('admin');
  assert.deepEqual(kpis(html)[0], ['คำขอที่นับ', '4/4']);
  assert.equal(line(html, '2.1'), '2.1 ฉลาก &lt;img src=x&gt; เต็ม 4 คะแนน 3.0 75%');
  assert.doesNotMatch(html, /<th scope="col"[^>]*>กรรมการ/);
  // ตัวกรองที่ไม่เหลือคำขอส่งผล: บอกตรง ๆ ไม่แสดง 0 คะแนน
  Object.assign(Stats.T.f, { all: false, award: 'A' });
  html = open('admin');
  assert.match(html, /ยังไม่มีคำขอ.*ส่งผลคะแนน/);
  assert.doesNotMatch(html, /class="s-kpi|NaN/);
  // ผู้บริหาร: ไม่มีปุ่มส่งออก และเลือกดูคำขอที่ยังไม่ส่งผลไม่ได้
  Stats.T.data = { ...Stats.T.data, role: 'viewer' };
  Stats.T.f.award = 'B';
  html = open('viewer');
  assert.doesNotMatch(html, /t-export|id="t-f-all"/);
  assert.match(html, /id="t-print"/);
});

test('หน้าให้คะแนน: หัวข้อตรวจทานตรงกับสถานะ · แถบเตือนบอกว่าข้อมูลเปลี่ยนเพราะอะไร · ปุ่มไฟล์มีชื่อไฟล์ (KBS-79)', () => {
  const { Staff, Score, shown } = staffPages();
  Staff.S.view = 'score';
  const gate = { id: '1.1', title: 'g', type: 'gate' };
  const item = { id: '2.1', title: 'x', type: 'choice', max: 1, files: [{ key: 'slot', label: 's' }], options: [{ id: 'a', label: 'a', points: 1 }] };
  const review = { status: 'doing', items: {}, adminItems: [], submittedAt: '' };
  const p = Score.P();
  const d = p.data = { app: { id: 'QA70-A-0001', award: 'A', applicant: {} }, review, role: 'reviewer', canEdit: true,
    criteria: { sections: [{ items: [gate], max: 0 }, { items: [item], max: 1 }] },
    answers: {}, self: { 1.1: { ok: true }, 2.1: { answered: true, lo: 1, hi: 1 } }, origItems: {}, summary: {}, thresholds: {},
    slots: { slot: { show: true, must: false, label: 's' } },
    files: { slot: [{ id: 'f1', name: 'แผน "ผลิต".pdf' }] } };
  const lead = () => { Score.goItem(-1); return /<h2 id="sc-rv-h">(.*?)<\/h2>(?:<p>(.*?)<\/p>)?/.exec(shown()).slice(1).map((x) => x && x.replace(/&quot;/g, '"')); };

  assert.deepEqual(lead(), ['ตรวจทานก่อนส่งผล', 'ยังขาด 2 ข้อ · กดเลขข้อเพื่อไปให้คะแนน ต้องครบทุกข้อจึงส่งผลได้']);
  review.items = { 1.1: { pass: false, note: 'n' } };
  assert.match(lead()[1], /มีข้อคุณสมบัติที่ไม่ผ่าน ส่งผลได้โดยไม่ต้องให้คะแนนด้านอื่น/);
  review.items = { 1.1: { pass: true }, 2.1: { choice: 'a' } };
  assert.deepEqual(lead(), ['ตรวจทานก่อนส่งผล', 'ให้คะแนนครบทุกข้อแล้ว ตรวจทานแล้วกด "ส่งผลคะแนน"']);
  d.docReqs = [{ status: 'open', items: ['2.1'], due: '2026-12-25', at: '2026-12-18T12:00:00', by: 'คุณ', message: 'm' }];
  assert.equal(lead()[1], 'ให้คะแนนครบทุกข้อแล้ว', 'รอเอกสารอยู่ ยังกดส่งผลไม่ได้');
  d.docReqs = [];
  review.status = 'done';
  review.submittedAt = '2026-12-19T21:05:30';
  d.canEdit = false;
  assert.deepEqual(lead(), ['ผลคะแนนที่ส่งแล้ว', 'ส่งผลเมื่อ 19 ธ.ค. 2569 21:05 น.']);
  d.role = 'admin';
  d.canEdit = true;
  assert.equal(lead()[1], 'ส่งผลเมื่อ 19 ธ.ค. 2569 21:05 น. · ผู้ดูแลแก้คะแนนได้ ต้องใส่เหตุผล');
  review.status = 'withdraw';
  d.canEdit = false;
  assert.deepEqual(lead(), ['คะแนนที่ให้ไว้ก่อนขอถอนตัว', undefined]);

  review.status = 'doing';
  d.canEdit = true;
  Score.goItem(1);
  assert.match(shown(), /data-pv="f1"[^>]* aria-label="ดูตัวอย่าง แผน &quot;ผลิต&quot;\.pdf"/);
  assert.match(shown(), /data-dl="f1"[^>]* aria-label="ดาวน์โหลด แผน &quot;ผลิต&quot;\.pdf"/);
  for (const [why, text] of [['docs', 'ผู้สมัครส่งเอกสารเพิ่มแล้ว'], ['edit', 'มีการแก้ไขจากอีกหน้าจอ']]) {
    p.conflict = why;
    Score.goItem(1);
    assert.match(shown(), new RegExp('class="sc-save err".*' + text + ' — ยังไม่ได้บันทึก'));
    assert.match(shown(), new RegExp('sc-conflict" role="alert"><span>' + text + ' .*id="sc-reload"'));
  }
});

test('หน้าให้คะแนน 3 ส่วน (KBS-135): แถบข้อบอกสถานะและคะแนนรวม · หลักฐานเปิดไฟล์แรกให้ · ยืนยันตามใบสมัครด้วยปุ่มเดียว', () => {
  const { Staff, Score, shown } = staffPages();
  Staff.S.view = 'score';
  const opts = [{ id: 'a', label: 'มาก', points: 5 }, { id: 'b', label: 'น้อย', points: 2 }, { id: 'x', label: 'ผิด', points: 0, disqualify: true }];
  const items = {
    g: { id: '1.1', title: 'คุณสมบัติ', type: 'gate', files: [] },
    c: { id: '2.1', title: 'เลือกข้อเดียว', type: 'choice', max: 5, options: opts, files: [{ key: 's1', label: 'ภาพ <1>' }, { key: 's2', label: 'เอกสาร' }] },
    k: { id: '2.2', title: 'หลายข้อ', type: 'checks', max: 5, options: [{ id: 'p', label: 'ปลูกเอง', points: 3 }, { id: 'q', label: 'พืชท้องถิ่น', points: 2 }], files: [] },
    l: { id: '2.3', title: 'ระดับ', type: 'level', max: 10, levels: [{ id: 'hi', label: 'ดีมาก', lo: 6, hi: 10 }], files: [] },
    m: { id: '2.4', title: 'ไม่ได้ตอบ', type: 'choice', max: 5, options: opts, files: [] }
  };
  const review = { status: 'doing', items: {}, adminItems: [], submittedAt: '' };
  const p = Score.P();
  const d = p.data = { app: { id: 'QA70-A-0001', award: 'A', applicant: {} }, review, role: 'reviewer', canEdit: true,
    criteria: { sections: [{ short: 'คุณสมบัติ', items: [items.g], max: 0 }, { short: 'ผลิตภัณฑ์', items: [items.c, items.k, items.l, items.m], max: 25 }] },
    answers: { 2.1: { choice: 'a' }, 2.2: { checks: ['p', 'q'] } }, origItems: {}, summary: {}, thresholds: {},
    self: { 1.1: { ok: true }, 2.1: { answered: true, lo: 5, hi: 5, choice: 'a' }, 2.2: { answered: true, lo: 5, hi: 5 }, 2.3: { answered: true, lo: 6, hi: 10, choice: 'hi' }, 2.4: { answered: false, lo: 0, hi: 0 } },
    slots: { s1: { show: true, must: false, label: 'ภาพ <1>' }, s2: { show: true, must: false, label: 'เอกสาร' }, ph: { show: true, must: true, label: 'ภาพผลิตภัณฑ์' } },
    files: { s1: [{ id: 'w', name: 'แผน.docx', sizeKb: 20 }], s2: [{ id: 'f1', name: 'ใบรับ.pdf', sizeKb: 20 }, { id: 'f2', name: 'ภาพ.jpg', sizeKb: 20 }] } };
  const chips = () => Object.fromEntries([...shown().matchAll(/<button type="button" class="sc-chip([^"]*)"[^>]* data-goitem="([^"]+)"/g)].map((m) => [m[2], m[1].trim()]));
  const at = (id) => { Score.goItem(Score.flat().findIndex((x) => x.it.id === id)); return shown(); };

  let html = at('2.1');
  assert.deepEqual(chips(), { 1.1: '', 2.1: '', 2.2: '', 2.3: '', 2.4: '' }, 'ยังไม่ตรวจ');
  assert.match(html, /data-goitem="2\.1" aria-current="step"/);
  assert.match(html, /class="s-card sc-crit".*class="s-card sc-ev".*class="s-card sc-score"/s, 'เกณฑ์ หลักฐาน คะแนน ตามลำดับ');
  assert.match(html, /class="sc-pick">.*มาก.*5 คะแนน/s, 'คำตอบผู้สมัครพร้อมคะแนน');
  assert.match(html, /value="a"[^>]*>.*?ผู้สมัครเลือก.*?value="b"/s);
  // หลักฐาน: ไฟล์แรกที่แสดงในหน้าได้ ไม่ใช่ไฟล์ Word · เดินหน้าถอยหลังได้ครบทุกไฟล์
  assert.match(html, /id="sc-pv".*ใบรับ\.pdf.*ไฟล์ 2 จาก 3.*id="sc-fprev".*id="sc-fnext".*id="sc-wide"/s);
  assert.doesNotMatch(html, /data-pv-close/, 'ในข้อมีไฟล์เปิดอยู่เสมอ');
  p.shown['2.1'] = 'w';
  html = at('2.1');
  assert.match(html, /แผน\.docx.*ไฟล์ 1 จาก 3.*id="sc-fprev"[^>]* disabled.*ไม่สามารถแสดงตัวอย่าง/s);
  assert.doesNotMatch(html, /กำลังโหลดไฟล์/, 'ไฟล์ Word ไม่ต้องโหลดเพื่อบอกว่าแสดงไม่ได้');

  // ยืนยันตามใบสมัคร: ข้อที่คะแนนชัดเจนเท่านั้น
  const ok = (id) => (/id="sc-ok"[^>]*>(?:<svg.*?<\/svg>)?\s*(.*?)</s.exec(at(id)) || [])[1];
  assert.equal(ok('1.1'), 'ยืนยันว่าผ่าน แล้วไปข้อถัดไป');
  assert.equal(ok('2.1'), 'ยืนยัน 5 คะแนน แล้วไปข้อถัดไป');
  assert.equal(ok('2.2'), 'ยืนยัน 5 คะแนน แล้วไปข้อถัดไป');
  assert.equal(ok('2.3'), undefined, 'ระดับเป็นช่วงคะแนน กรรมการเลือกเอง');
  assert.equal(ok('2.4'), undefined, 'ผู้สมัครไม่ได้ตอบ');
  assert.match(at('2.1'), /class="btn btn-ghost" type="button" id="sc-next"/, 'ปุ่มหลักมีปุ่มเดียว');
  assert.match(at('2.4'), /class="btn btn-primary" type="button" id="sc-next"/);
  d.role = 'admin';
  assert.equal(ok('2.1'), undefined, 'ผู้ดูแลต้องใส่เหตุผล ยืนยันปุ่มเดียวไม่ได้');
  d.role = 'reviewer';
  d.self['2.1'].disqualify = true;
  assert.equal(ok('2.1'), undefined, 'ตัวเลือกที่ตัดสิทธิ์ต้องเลือกเอง');
  d.self['2.1'].disqualify = false;
  d.self['1.1'].ok = false;
  assert.equal(ok('1.1'), undefined, 'ระบบตรวจว่าไม่ครบ ต้องเลือกเอง');
  p.local['2.2'] = { note: 'พิมพ์ความเห็นก่อน' };
  assert.equal(ok('2.2'), 'ยืนยัน 5 คะแนน แล้วไปข้อถัดไป', 'พิมพ์ความเห็นก่อนยืนยันได้');
  p.local = {};

  // สถานะของข้อ และคะแนนรวมรายด้าน
  review.items = { 1.1: { pass: false, note: 'n' }, 2.1: { choice: 'a' }, 2.2: { checks: ['p'] }, 2.3: { level: 'hi', score: 7 }, 2.4: { choice: 'b' } };
  html = at('2.1');
  assert.deepEqual(chips(), { 1.1: 'bad', 2.1: 'same', 2.2: 'diff', 2.3: 'same', 2.4: 'diff' });
  assert.match(html, /<span>คุณสมบัติ<\/span><span class="tnum">ผ่าน <b>0<\/b>\/1<\/span>.*<span>ผลิตภัณฑ์<\/span><span class="tnum"><b>17<\/b>\/25<\/span>/s);
  assert.match(html, /id="sc-sum"[^>]*>17<\/b>\/25/);
  assert.match(html, /<b class="tnum" id="sc-count">5\/5<\/b>/);
  assert.equal(ok('2.1'), undefined, 'ให้คะแนนแล้วใช้ปุ่มข้อถัดไป');
  review.items['2.1'] = { choice: 'x' };
  at('2.1');
  assert.equal(chips()['2.1'], 'bad', 'ตัวเลือกตัดสิทธิ์');
  // ภาพประกอบในหน้าตรวจทานยังเปิดเมื่อกด และปิดได้
  d.criteria.photos = [{ key: 'ph', label: 'ภาพผลิตภัณฑ์' }];
  d.files.ph = [{ id: 'ph1', name: 'a.jpg', sizeKb: 5 }];
  Score.goItem(-1);
  assert.doesNotMatch(shown(), /id="sc-pv"/);
  p.shown.photos = 'ph1';
  Score.goItem(-1);
  assert.match(shown(), /id="sc-pv".*data-pv-close/s);
});

test('งานของฉัน: ชื่อสถานประกอบการ/ผลิตภัณฑ์ คะแนนรวมล่าสุด (ไม่มีคำว่าผู้สมัครประเมิน — KBS-171) และผู้รับมอบหมาย · งานของคนอื่นในเขตเห็นแต่เปิดไม่ได้ · ไม่มี "ตรวจแล้ว กี่ข้อ" (KBS-169)', () => {
  const { Staff, Score, Review, shown } = staffPages();
  const mine = { id: 'QA70-A-0001', award: 'A', status: 'doing', product: 'food', checked: 2, total: 21, assignedAt: '2026-12-19', name: '<i>กลุ่ม</i>', productName: 'น้ำพริก & แกง', score: { lo: 61, hi: 67 }, by: 'เอ' };
  const other = { id: 'QA70-A-0002', award: 'A', status: 'todo', product: 'food', assignedAt: '2026-12-20', submittedAt: '', name: 'กลุ่มสอง', productName: '', score: { lo: 80, hi: 80 }, by: '<บี>' };
  const pool = { id: 'QA70-A-0003', award: 'A', product: 'food', province: 'เลย', region: 8, sent: '2026-12-19', name: 'กลุ่มสาม', productName: 'ชาใบหม่อน', score: null };
  const draw = (role, card) => {
    Staff.S.me = { email: 'a@example.com', role, name: 'เอ' };
    Review.W.card = card || 'all';
    Review.W.data = { items: [mine], others: [other], region: { regions: [8], pool: [pool], mates: [] } };
    Staff.S.view = 'mywork';
    Staff.views.mywork.show();
    return shown();
  };
  const opens = (html) => [...html.matchAll(/data-open="([^"]+)"[^>]*>([^<]*)/g)].map((m) => [m[1], m[2]]);
  const item = (html, id) => html.split('<li class="r-item').find((x) => x.includes('>' + id + '<'));
  let html = draw('reviewer');
  assert.doesNotMatch(html, /ตรวจแล้ว/, 'ไม่แสดงจำนวนข้อที่ตรวจแล้ว');
  assert.match(item(html, mine.id), /&lt;i&gt;กลุ่ม&lt;\/i&gt;.*น้ำพริก &amp; แกง/s, 'ชื่อที่ผู้สมัครพิมพ์ถูก escape');
  assert.match(item(html, mine.id), /<span>คะแนนรวม<\/span><b class="tnum">61–67</);
  assert.doesNotMatch(html, /ผู้สมัครประเมิน/, 'คะแนนรวมเป็นคะแนนล่าสุดของกรรมการ ไม่ใช้คำว่าผู้สมัครประเมิน (KBS-171)');
  assert.match(item(html, mine.id), /ผู้รับมอบหมาย.*>เอ<.*\(คุณ\)/s);
  assert.match(item(html, other.id), /กลุ่มสอง.*ไม่ระบุชื่อผลิตภัณฑ์/s);
  assert.match(item(html, other.id), />80</);
  assert.match(item(html, other.id), /ผู้รับมอบหมาย.*&lt;บี&gt;/s);
  assert.doesNotMatch(item(html, other.id), /\(คุณ\)|data-open|data-pass/);
  assert.deepEqual(opens(html), [[mine.id, 'ทำต่อ']], 'กรรมการเปิดได้เฉพาะงานของตัวเอง');
  assert.match(html, /งานทั้งหมด<\/h2><p>2 รายการ · ของคุณ 1 · ของคนอื่นในเขต 1<\/p>/);
  const cards = Object.fromEntries([...html.matchAll(/data-card="(todo|doing|done)".*?class="v[^"]*"[^>]*>(\d+)/gs)].map((m) => [m[1], m[2]]));
  assert.deepEqual(cards, { todo: '0', doing: '1', done: '0' }, 'การ์ดนับเฉพาะงานของตัวเอง');
  // ตารางรอแบ่งงาน
  const table = html.slice(html.indexOf('id="w-pool-h"'), html.indexOf('</table>'));
  assert.match(table, /<th scope="col">สถานประกอบการ \/ ผลิตภัณฑ์<\/th>.*<th class="n" scope="col">คะแนนรวม<\/th>/s);
  assert.match(table, /กลุ่มสาม.*ชาใบหม่อน.*<td class="n tnum">—<\/td>/s, 'อ่านคะแนนไม่ได้แสดงขีด');
  // กรองด้วยการ์ด = เฉพาะงานของตัวเอง · ผู้ดูแลที่ระบุเขตเปิดดูงานของคนอื่นได้
  assert.doesNotMatch(draw('reviewer', 'doing'), /QA70-A-0002/);
  assert.doesNotMatch(draw('reviewer', 'todo'), /QA70-A-000[12]<|class="r-item/);
  assert.deepEqual(opens(draw('admin')), [[mine.id, 'ทำต่อ'], [other.id, 'ดูคำขอ']]);
  // ไม่มีงานของตัวเอง แต่มีงานของคนอื่นในเขต → ยังเห็นรายการ
  Review.W.data = { items: [], others: [other] };
  Review.W.card = 'all';
  Staff.S.me.role = 'reviewer';
  Staff.views.mywork.show();
  assert.match(shown(), /class="r-item.*QA70-A-0002/s);
  assert.doesNotMatch(shown(), /ยังไม่มีงานที่ได้รับมอบหมาย/);
  assert.match(shown(), /id="r-due"/);

  // หน้าให้คะแนน: คะแนนรวมที่ผู้สมัครประเมินเห็นตั้งแต่เปิดครั้งแรก
  Staff.S.view = 'score';
  const data = (self) => ({ app: { id: mine.id, award: 'A', product: 'food', applicant: {}, self }, role: 'reviewer', canEdit: true,
    review: { status: 'todo', items: {}, adminItems: [] }, criteria: { sections: [{ items: [{ id: '2.1', title: 'x', type: 'level', max: 100, levels: [] }], max: 100 }] },
    answers: {}, self: { '2.1': { lo: 61, hi: 67, answered: true } }, origItems: {}, summary: {}, thresholds: {}, files: {} });
  Score.P().data = data({ lo: 61, hi: 67 });
  Score.goItem(0);
  assert.match(shown(), /class="sc-tot sc-self-tot">ผู้สมัครประเมินตนเอง <span class="tnum"><b>61–67<\/b>\/100<\/span><\/div><div class="sc-tot">คะแนนรวม <span class="tnum"><b id="sc-sum">61–67<\/b>\/100<\/span><small class="sc-tot-n">ยังไม่ยืนยัน 1 ข้อ นับตามผู้สมัคร<\/small>/);
  Score.goItem(-1);
  assert.match(shown(), /sc-self-tot/, 'หน้าตรวจทานก็เห็น');
  Score.P().data = data(null);
  Score.goItem(0);
  assert.doesNotMatch(shown(), /sc-self-tot/, 'อ่านคะแนนไม่ได้ไม่แสดง 0');
});

test('หน้าให้คะแนน (KBS-171): ช่องเลือกไว้ตามผู้สมัคร · คะแนนรวมเริ่มที่ของผู้สมัครและเปลี่ยนตามคำตอบ · ข้อที่เป็นช่วงกรรมการเลือกเอง · แยกข้อที่ยืนยันตามผู้สมัครได้', () => {
  const { Staff, Score, shown } = staffPages();
  Staff.S.view = 'score';
  const items = [
    { id: 'g1', title: 'คุณสมบัติ', type: 'gate' },
    { id: 'c1', title: 'เลือก', type: 'choice', max: 5, options: [{ id: 'a', label: 'ก', points: 5 }, { id: 'b', label: 'ข', points: 3 }] },
    { id: 'k1', title: 'หลายข้อ', type: 'checks', max: 3, options: [{ id: 'x', label: 'เอกซ์', points: 2 }, { id: 'y', label: 'วาย', points: 1 }] },
    { id: 'L1', title: 'ระดับ', type: 'level', max: 12, levels: [{ id: 'excellent', label: 'ดีมาก', lo: 11, hi: 12 }, { id: 'good', label: 'ดี', lo: 9, hi: 10 }] },
    { id: 'c2', title: 'ไม่ได้ตอบ', type: 'choice', max: 5, options: [{ id: 'a', label: 'ก', points: 5 }, { id: 'z', label: 'ไม่มี', points: 0 }] }
  ];
  const data = (role, saved) => ({ app: { id: 'QA70-A-0001', award: 'A', product: 'food', applicant: {}, self: { lo: 16, hi: 17 } }, role, canEdit: true,
    review: { status: 'todo', items: saved || {}, adminItems: [] }, criteria: { sections: [{ items: items.slice(0, 1), max: 0 }, { items: items.slice(1), max: 25 }] },
    answers: { c1: { choice: 'b' }, k1: { checks: ['x'] } },
    self: { g1: { ok: true }, c1: { lo: 3, hi: 3, answered: true, choice: 'b' }, k1: { lo: 2, hi: 2, answered: true }, L1: { lo: 11, hi: 12, answered: true, choice: 'excellent' }, c2: { lo: 0, hi: 0, answered: false } },
    origItems: {}, summary: {}, thresholds: {}, files: {} });
  const at = (id) => { Score.goItem(items.findIndex((x) => x.id === id)); return shown(); };
  const total = (html) => html.match(/id="sc-sum">([^<]*)</)[1];
  const checked = (html) => [...html.matchAll(/<input type="(?:radio|checkbox)"[^>]*value="([^"]*)" checked/g)].map((m) => m[1]);
  const left = () => JSON.parse(JSON.stringify(Score.unconfirmed())); // ค่าจากหน้าเว็บจำลองอยู่คนละ realm

  Score.P().data = data('reviewer');
  let html = at('c1');
  assert.equal(total(html), '16–17', 'เริ่มต้นเท่ากับที่ผู้สมัครประเมิน: 3 + 2 + 11–12 + 0');
  assert.match(html, /ยังไม่ยืนยัน 5 ข้อ นับตามผู้สมัคร/);
  assert.deepEqual(checked(html), ['b'], 'ตัวเลือกของผู้สมัครถูกเลือกไว้ให้');
  assert.match(html, /id="sc-now"[^>]*>ตอนนี้: <b>ยังไม่ให้คะแนน<\/b> · คะแนนรวมนับข้อนี้ตามผู้สมัคร <b class="tnum">3<\/b>/);
  assert.match(html, /id="sc-ok".*ยืนยัน 3 คะแนน.*ช่องด้านล่างเลือกไว้ตามผู้สมัคร ยังไม่บันทึกจนกว่าจะยืนยัน/s);
  assert.deepEqual(checked(at('g1')), ['pass']);
  assert.deepEqual(checked(at('k1')), ['x']);
  html = at('L1');
  assert.deepEqual(checked(html), ['excellent'], 'ข้อที่เป็นช่วง: เลือกระดับให้ แต่ยังไม่เลือกคะแนน');
  assert.match(html, /ระบบเลือกระดับตามผู้สมัครไว้ให้ · คะแนนในช่วงต้องเลือกเองด้านล่าง/);
  assert.match(html, /data-pt="L1"/, 'มีปุ่มคะแนน 11 และ 12 ให้เลือก');
  assert.doesNotMatch(html, /id="sc-ok"/, 'ข้อที่เป็นช่วงไม่มีปุ่มยืนยันในคลิกเดียว');
  html = at('c2');
  assert.deepEqual(checked(html), [], 'ผู้สมัครไม่ได้ตอบ ไม่มีค่าเริ่มต้น');
  assert.doesNotMatch(html, /คะแนนรวมนับข้อนี้ตามผู้สมัคร/);
  assert.deepEqual(left(), { auto: ['g1', 'c1', 'k1'], manual: ['L1', 'c2'] });

  // กรรมการเปลี่ยนคำตอบ → คะแนนรวมเปลี่ยน · เลือกคะแนนในช่วงแล้วช่วงแคบลง
  Score.P().data = data('reviewer', { c1: { choice: 'a' } });
  html = at('c1');
  assert.equal(total(html), '18–19');
  assert.deepEqual(checked(html), ['a']);
  assert.match(html, /ยังไม่ยืนยัน 4 ข้อ นับตามผู้สมัคร/);
  Score.P().data = data('reviewer', { c1: { choice: 'a' }, L1: { level: 'good', score: 9 }, g1: { pass: true }, k1: { checks: ['x', 'y'] }, c2: { choice: 'z' } });
  html = at('L1');
  assert.equal(total(html), '17', 'ให้ครบทุกข้อ = คะแนนของกรรมการล้วน: 5 + 3 + 9 + 0');
  assert.doesNotMatch(html, /sc-tot-n/);
  assert.deepEqual(left(), { auto: [], manual: [] });
  Score.goItem(-1);
  assert.match(shown(), /<b id="sc-total">17<\/b>/);

  // พิมพ์แค่ความเห็นในข้อที่เลือกไว้ตามผู้สมัคร: บอกให้ยืนยันก่อน
  Score.P().data = data('reviewer');
  Score.P().local = { c1: { note: 'ดูแล้ว' } };
  assert.match(Score.itemErr('c1'), /กดยืนยันคะแนนตามผู้สมัคร หรือเลือกคะแนนเองก่อน/);
  assert.deepEqual(checked(at('c1')), ['b'], 'ความเห็นที่พิมพ์ไว้ไม่ทำให้ค่าเริ่มต้นหาย');
  Score.P().local = {};

  // ผู้ดูแล: ไม่เลือกไว้ให้และยืนยันตามผู้สมัครไม่ได้ (ต้องใส่เหตุผลทุกข้อ) แต่คะแนนรวมคิดแบบเดียวกัน
  Score.P().data = data('admin');
  html = at('c1');
  assert.deepEqual(checked(html), []);
  assert.equal(total(html), '16–17');
  assert.deepEqual(left(), { auto: [], manual: ['g1', 'c1', 'k1', 'L1', 'c2'] });
});

test('staff review markup keeps actions, locked states and escaped evidence', () => {
  const { Staff, Score, Review } = staffPages();
  let html;
  Staff.shell = markup => { html = markup; };
  const row = { id: 'QA70-A-0001', award: 'A', status: 'doing', checked: 0, total: 1 };
  Review.A.data = { apps: [row], reviewers: [], region: { from: '', none: [] } };
  Review.A.sel[row.id] = true;
  Staff.S.view = 'assign';
  Staff.views.assign.show();
  assert.match(html, /id="r-all".*data-pick="QA70-A-0001".*id="r-why".*id="r-go"/);
  Review.W.data = { items: [row] };
  Staff.S.view = 'mywork';
  Staff.views.mywork.show();
  assert.match(html, /<button [^>]*data-card="doing"[^>]*>.*<svg .*data-open="QA70-A-0001"/);
  // ขอถอนตัวแล้วไม่นับเป็น "ยังไม่เริ่ม" แต่ยังเห็นใน "งานทั้งหมด" (KBS-68)
  const cards = () => Object.fromEntries([...html.matchAll(/data-card="(todo|doing|done)".*?class="v[^"]*"[^>]*>(\d+)/gs)].map(m => [m[1], m[2]]));
  Review.W.data = { items: [{ ...row, status: 'withdraw' }, { ...row, id: 'QA70-A-0002', status: 'todo' }] };
  Staff.views.mywork.show();
  assert.deepEqual(cards(), { todo: '1', doing: '0', done: '0' });
  assert.match(html, /งานทั้งหมด.*QA70-A-0001.*ขอถอนตัว/s);
  Review.W.card = 'todo';
  Staff.views.mywork.show();
  assert.match(html, /QA70-A-0002/);
  assert.doesNotMatch(html, /QA70-A-0001/);

  Staff.S.view = 'score';
  const p = Score.P();
  const item = { id: '1', title: '<title>', type: 'choice', max: 1,
    files: [{ key: 'slot' }], options: [{ id: 'no', label: '<option>', disqualify: true }] };
  const review = { status: 'doing', items: {}, adminItems: [] };
  p.data = { app: row, review, role: 'reviewer', canEdit: true, criteria: { sections: [{ items: [item], max: 1 }] },
    answers: {}, self: { 1: { answered: true, lo: 1, hi: 1 } }, origItems: {}, summary: {}, thresholds: {},
    slots: { slot: { show: true, must: false, label: 'slot' } },
    files: { slot: [{ id: '"file', name: '<file>.pdf', extra: true }] } };
  Score.goItem(0);
  assert.match(html, /data-pv="&quot;file"/);
  assert.match(html, /&lt;file&gt;\.pdf.*ส่งเพิ่ม/);
  assert.match(html, /data-ask="1".*id="sc-wd".*class="sc-bar".*id="sc-prev".*id="sc-next"/);
  Score.goItem(-1);
  assert.match(html, /ยังขาด .*data-goitem="1"/);
  p.data.docReqs = [{ status: 'open', items: ['1'], due: '2026-12-22', at: '2026-12-15', message: '<message>' }];
  Score.goItem(0);
  assert.match(html, /class="sc-ask".*&lt;message&gt;.*id="sc-ask-cancel".*class="sc-asked"/);
  assert.doesNotMatch(html, /data-ask=/);
  Score.goItem(-1);
  assert.match(html, /class="sc-ask-list".*id="sc-submit" disabled/);
  p.data.docReqs[0].status = 'returned';
  p.data.docReqs[0].returnedAt = '2026-12-16';
  Score.goItem(-1);
  assert.match(html, /ส่งกลับแล้ว.*data-ask=/);
  p.local['1'] = { choice: 'no' };
  p.data.noteBelowSelf = true;
  Score.goItem(0);
  assert.match(html, /sc-opt on bad.*checked.*<svg .*&lt;option&gt;.*ตัดสิทธิ์.*ต่ำกว่าผู้สมัครประเมิน/);
  assert.match(html, /ต้องใส่ความเห็น/);
  p.local = {};
  p.pend['1'] = { choice: 'no', note: 'test' };
  Score.goItem(0);
  assert.match(html, /รอบันทึก/);
  p.saving = true;
  Score.goItem(0);
  assert.match(html, /กำลังบันทึก/);
  p.saving = false;
  p.save = { st: 'err', msg: '<err>' };
  Score.goItem(-1);
  assert.match(html, /บันทึกไม่สำเร็จ.*&lt;err&gt;.*id="sc-retry">/);
  p.pend = {};
  p.conflict = true;
  Score.goItem(0);
  assert.match(html, /id="sc-reload".*type="radio"[^>]*disabled/);
  p.conflict = false;
  p.save = { st: 'ok', at: 1 };
  review.items['1'] = { choice: 'no', note: 'test' };
  Score.goItem(-1);
  assert.match(html, /class="sc-save ok".*<svg .*บันทึกแล้ว.*class="sc-complete".*<svg .*ครบ/);
  review.status = 'done';
  p.data.canEdit = false;
  Score.goItem(-1);
  assert.match(html, /ส่งผลแล้ว.*id="sc-comment"[^>]*disabled/);
  assert.doesNotMatch(html, /id="sc-(submit|wd|unlock)"/);
  p.data.role = 'admin';
  p.data.canEdit = true;
  Score.goItem(-1);
  assert.match(html, /id="sc-unlock"/);
  review.status = 'withdraw';
  p.data.canEdit = false;
  p.shown['1'] = '"file';
  Score.goItem(0);
  assert.match(html, /ขอถอนตัวแล้ว.*type="radio"[^>]*disabled/);
  assert.doesNotMatch(html, /data-ask=|id="sc-wd"/);
  assert.match(html, /id="sc-pv".*data-pv=.*data-dl=/s, 'ผู้ดูแลยังเปิดไฟล์ได้');
  // กรรมการที่ขอถอนตัว: เห็นชื่อไฟล์ แต่ไม่มีปุ่มเปิดหรือตัวอย่างที่ค้างอยู่ (KBS-68)
  p.data.role = 'reviewer';
  Score.goItem(0);
  assert.match(html, /เปิดไฟล์ของคำขอนี้ไม่ได้.*&lt;file&gt;\.pdf/s);
  assert.doesNotMatch(html, /data-pv=|data-dl=|id="sc-pv"/);
});

test('motion: scroll-driven animation อยู่หลัง @supports และ no-preference · ระบบเจ้าหน้าที่ไม่ใช้ · ลดการเคลื่อนไหวปิดทั้งหมด (KBS-78)', () => {
  const block = (source, at) => { // เนื้อในวงเล็บปีกกาที่เปิดหลังตำแหน่ง at
    const open = source.indexOf('{', at);
    for (let i = open, depth = 0; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
    }
    throw new Error('วงเล็บปีกกาไม่ครบ');
  };
  const supportsAt = css.indexOf('@supports (animation-timeline: scroll())');
  assert.ok(supportsAt > 0, 'ต้องมี @supports (animation-timeline: scroll())');
  const scrollRules = block(css, supportsAt);
  const count = source => (source.match(/(?<!\()animation-timeline\s*:/g) || []).length; // ไม่นับเงื่อนไขของ @supports เอง
  assert.ok(count(scrollRules) >= 4, 'ต้องมีกฎที่ผูกกับการเลื่อน');
  assert.equal(count(css), count(scrollRules), 'animation-timeline ต้องอยู่ใน @supports ทั้งหมด');
  const calm = Array.from(css.matchAll(/@media \(prefers-reduced-motion: no-preference\)/g), m => block(css, m.index));
  assert.ok(calm.some(body => body.includes(scrollRules)), '@supports ต้องอยู่ใน prefers-reduced-motion: no-preference');
  const reduce = block(css, css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduce, /animation: none !important;\s*transition: none !important;/);

  for (const file of readdirSync(new URL('../staff/', import.meta.url))) {
    assert.doesNotMatch(read('staff/' + file), /animation-timeline|view-timeline|scroll-timeline/, 'staff/' + file + ' ต้องไม่ใช้ animation ที่ผูกกับการเลื่อน');
  }
  // animation ที่วนไม่จบมีได้แค่วงโหลดกับโครงรอข้อมูล และไม่มีเส้นโค้งที่เด้งเกินปลายทาง
  const all = css + read('staff/s_css.html').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of all.matchAll(/animation:[^;}]*infinite[^;}]*/g)) assert.match(m[0], /\b(spin|skeleton[\w-]*|[\w-]*pulse[\w-]*)\b/, 'วนไม่จบ: ' + m[0]);
  for (const m of all.matchAll(/cubic-bezier\(([^)]+)\)/g)) {
    const [, y1, , y2] = m[1].split(',').map(Number);
    assert.ok(y1 >= 0 && y1 <= 1 && y2 >= 0 && y2 <= 1, 'เส้นโค้งเด้ง: ' + m[0]);
  }
  // เนื้อหาที่รอเลื่อนเข้าจอต้องเห็นครบตอนพิมพ์ และสถานะซ่อนอยู่ใน keyframe เท่านั้น
  assert.match(block(css, css.indexOf('@media print')), /\.landing, \.landing \* \{ animation: none !important; \}/);
  assert.match(css, /@keyframes reveal \{ from \{ opacity: 0;/);
  assert.doesNotMatch(css.replace(/@keyframes [\w-]+ \{[^\n]*\n/g, '').replace(/@starting-style \{[\s\S]*?\n\s*\}\n/g, ''), /\.landing[^{}]*\{[^}]*opacity: 0[;\s]/, 'ห้ามซ่อนเนื้อหาหน้าแรกนอก keyframe');
  const doc = read('DESIGN_SYSTEM.md');
  for (const token of ['--dur-overlay', '--dur-focal', '--dur-ceremony', '--ease-emphasis']) {
    assert.ok(definitions(root).has(token), token + ' ต้องประกาศใน :root');
    assert.ok(doc.includes('`' + token + '`'), token + ' ต้องอยู่ใน DESIGN_SYSTEM.md');
  }
});

test('motion หน้าแรก: เหรียญลอยขึ้น · แต่ละส่วนปรากฏแบบใช้เวลาครั้งเดียว และเนื้อหาไม่ค้างซ่อน (KBS-92)', () => {
  // เหรียญ: ใช้ transform เพราะ medal-drift คุม translate อยู่แล้ว
  assert.match(css, /@keyframes medal-arrive \{ from \{ opacity: 0; scale: \.84; transform: translateY\(var\(--space-6\)\); \} \}/);
  const rule = css.match(/\.landing \.reveal \{([^}]*)\}/);
  assert.ok(rule, 'ต้องมีกฎ .landing .reveal');
  assert.match(rule[1], /animation: reveal \d+ms|animation: reveal var\(--dur-/, 'ต้องใช้เวลา ไม่ผูกกับระยะเลื่อน');
  assert.match(rule[1], /backwards/);
  assert.doesNotMatch(css, /animation: reveal linear/, 'ต้องไม่เหลือแบบผูกกับการเลื่อน');
  assert.match(css, /\.landing \.reveal:not\(\.shown\)[^{]*\{ animation-play-state: paused; \}/);

  // Landing.mount() ใน DOM จำลอง: 4 ชิ้นเรียงตามหน้า
  const landing = (viewEnter, withObserver = true) => {
    const node = () => {
      const set = new Set();
      const listeners = {};
      return { set, listeners, classList: { add: c => set.add(c), contains: c => set.has(c), toggle: (c, on) => on ? set.add(c) : set.delete(c) },
        addEventListener: (type, fn) => { listeners[type] = fn; }, closest: () => null, querySelector: () => null, querySelectorAll: () => [] };
    };
    const items = [node(), node(), node(), node()], main = node(), app = node(), medal = node(), observers = [];
    if (viewEnter) app.set.add('view-enter');
    class Observer {
      constructor(callback, options = {}) { this.callback = callback; this.options = options; this.targets = []; observers.push(this); }
      observe(el) { this.targets.push(el); }
      unobserve(el) { this.targets = this.targets.filter(t => t !== el); }
      disconnect() { this.targets = []; }
      fire(el) { this.callback([{ target: el, isIntersecting: true }], this); }
    }
    const window = { addEventListener() {}, removeEventListener() {}, innerHeight: 800, pageYOffset: 0, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    if (withObserver) window.IntersectionObserver = Observer;
    const document = {
      documentElement: { scrollHeight: 4000 }, getElementById: id => id === 'app' ? app : null,
      querySelector: q => q === '.hero .medal-art' ? medal : q === '.landing' ? main : null,
      querySelectorAll: q => q.includes('.award-card') ? items : []
    };
    const context = { window, document, IntersectionObserver: Observer, clearInterval() {}, setInterval() {}, requestAnimationFrame() {}, App: {} };
    runInNewContext(read('src/js_landing.html').replace(/<\/?script>/g, '') + '\n;globalThis.Landing = Landing;', context);
    context.Landing.mount();
    return { items, main, observer: observers.find(o => o.targets.includes(items[0])), Landing: context.Landing };
  };
  const shown = page => page.items.map(el => el.set.has('shown'));

  const page = landing(true);
  assert.ok(page.items.every(el => el.set.has('reveal')), 'ทุกชิ้นรอเล่น');
  assert.deepEqual(shown(page), [false, false, false, false]);
  page.observer.fire(page.items[0]);
  assert.deepEqual(shown(page), [true, false, false, false]);
  // กดเมนูข้ามไปส่วนล่าง: ชิ้นที่อยู่ก่อนหน้าต้องแสดงด้วย ไม่ค้างซ่อนเมื่อเลื่อนกลับขึ้นไป
  page.observer.fire(page.items[2]);
  assert.deepEqual(shown(page), [true, true, true, false]);
  assert.deepEqual(page.observer.targets, [page.items[3]], 'ชิ้นที่แสดงแล้วเลิกติดตาม จึงเล่นครั้งเดียว');
  // กด Tab ไปชิ้นที่ยังไม่ปรากฏ: ต้องเห็นทันที
  page.main.listeners.focusin({ target: { closest: q => q === '.reveal' ? page.items[3] : null } });
  assert.deepEqual(shown(page), [true, true, true, true]);

  assert.ok(landing(true, false).items.every(el => !el.set.has('reveal')), 'ไม่มี IntersectionObserver: เห็นครบตั้งแต่แรก');
  assert.ok(landing(false).items.every(el => !el.set.has('reveal')), 'วาดซ้ำในหน้าเดิม: ไม่เล่นซ้ำ');
});

test('App.icon uses only known names and sizes', () => {
  const context = { window: {}, document: { addEventListener() {} } };
  runInNewContext(read('src/js_core.html').replace(/<\/?script>/g, ''), context);
  const { icon } = context.App;
  const names = `award file-text calendar paperclip pencil help-circle check check-circle x alert-triangle
    alert-circle info chevron-left chevron-right chevron-down arrow-right upload download trash log-out
    mail shield-check clock search menu eye loader plus external-link list-checks user building map-pin phone`;
  for (const name of names.split(/\s+/)) {
    assert.match(icon(name, 24), /^<svg .*width="24" height="24" viewBox="0 0 24 24".*stroke="currentColor" stroke-width="2".*aria-hidden="true">.+<\/svg>$/, name);
  }
  assert.equal(icon('constructor'), '');
  assert.equal(icon('check', '24" onclick="bad'), icon('check', 20));
});
