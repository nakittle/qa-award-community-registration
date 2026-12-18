// สร้าง preview/index.html จากไฟล์ใน src/ เพื่อลองหน้าเว็บบนเครื่องโดยไม่ต้อง deploy
// ใช้ข้อมูลจำลองใน localStorage แทน Google Sheet (ดู tools/mock-api.js)
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const out = join(root, 'preview');

// รันไฟล์ .gs ทั้งหมดใน sandbox (ไม่มี SpreadsheetApp ฯลฯ — โค้ดจะใช้ค่าเริ่มต้นเอง)
const ctx = vm.createContext({ console, Date, JSON, Math });
for (const f of readdirSync(src).filter((n) => n.endsWith('.gs')).sort()) {
  vm.runInContext(readFileSync(join(src, f), 'utf8'), ctx, { filename: f });
}
const boot = vm.runInContext("safeJson_(bootData_('home'))", ctx);
const sharedJs = vm.runInContext('sharedJs_()', ctx);

const include = (name) => readFileSync(join(src, name + '.html'), 'utf8');
let html = include('index')
  .replace(/<\?!= include\('([\w-]+)'\) \?>/g, (_, n) => include(n))
  .replace('<?!= boot ?>', () => boot)
  .replace('<?!= sharedJs ?>', () => sharedJs);

const mock = readFileSync(join(root, 'tools', 'mock-api.js'), 'utf8');
html = html.replace('<script>App.start();</script>', () => `<script>\n${mock}\n</script>\n<script>App.start();</script>`);
if (/<\?/.test(html)) throw new Error('ยังมี scriptlet ที่ไม่ได้แทนค่าใน preview');

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), html);
console.log('preview/index.html พร้อมแล้ว (' + Math.round(html.length / 1024) + ' KB)');
