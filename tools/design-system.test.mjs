import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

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
    'external-link list-checks user chart-column refresh-cw percent printer').split(' ')) {
    assert.match(icon(name, 16), /^<svg .*width="16" height="16".*stroke="currentColor" stroke-width="2".*aria-hidden="true">.+<\/svg>$/, name);
  }
  assert.equal(icon('constructor'), '');
  assert.equal(icon('menu', '24" onclick="bad'), icon('menu', 20));
  for (const [role, ids] of Object.entries({
    admin: ['intake', 'assign', 'progress'], viewer: ['intake', 'progress'], reviewer: ['mywork', 'progress']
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
