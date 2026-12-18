// สร้าง src/assets.html จากรูปใน assets/ (ฝังเป็น data URI)
// เหตุผล: เว็บ อย. ส่ง Cross-Origin-Resource-Policy: same-origin จึงลิงก์รูปจากเว็บ อย. ตรง ๆ ไม่ได้
// และ clasp push เฉพาะโฟลเดอร์ src/ — แก้รูปใน assets/ แล้วรัน `npm run assets`
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  fda: ['fda-logo.png', 'image/png'],          // โลโก้ อย. (หัว/ท้ายเว็บ) จากส่วนหัวเว็บ qualityaward.fda.moph.go.th
  award: ['award-coin.webp', 'image/webp']     // ตราเหรียญ อย. ควอลิตี้ อวอร์ด ตัดจากภาพหน้าแรกเว็บเดียวกัน
};

const img = {};
for (const [key, [file, mime]] of Object.entries(FILES)) {
  img[key] = 'data:' + mime + ';base64,' + readFileSync(join(ROOT, 'assets', file)).toString('base64');
}

const out = '<!-- ไฟล์นี้สร้างโดย tools/assets.mjs (npm run assets) ห้ามแก้เอง -->\n' +
  '<script>\nvar QA_IMG = ' + JSON.stringify(img, null, 1) + ';\n</script>\n';
writeFileSync(join(ROOT, 'src', 'assets.html'), out);
console.log('src/assets.html', out.length, 'bytes');
