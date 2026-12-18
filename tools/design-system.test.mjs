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
