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

// ภาพเอกลักษณ์ไทยของหน้าแรก (KBS-112, KBS-119) แยกไฟล์เพราะใช้เฉพาะแอปผู้สมัคร ระบบเจ้าหน้าที่จึงไม่ต้องโหลด
// สร้างด้วยเครื่องมือสร้างภาพของ Codex ไม่ได้มาจากเว็บ · ต้นฉบับย่อและบีบอัดเป็น WebP แล้ว
// ภาพเปิด (KBS-145 ธีม Local to Global): ตลาดชุมชนริมน้ำถึงร้านในต่างประเทศ · ภาพสี่ภาคเดิม hero.webp / hero-small.webp เก็บไว้ใน assets/landing/ สำหรับย้อนกลับ
const SCENES = { hero: 'trade.webp', heroSmall: 'trade-small.webp', market: 'market.webp', prepare: 'prepare.webp', shop: 'shop.webp',
  voyage: 'voyage.webp', pier: 'pier.webp', workshop: 'workshop.webp', arrival: 'arrival.webp',
  kite: 'kite.webp', lantern: 'lantern.webp', gong: 'gong.webp', fish: 'fish.webp' };
const scenes = {};
for (const [key, file] of Object.entries(SCENES)) {
  scenes[key] = 'data:image/webp;base64,' + readFileSync(join(ROOT, 'assets', 'landing', file)).toString('base64');
}
const landing = '<!-- ไฟล์นี้สร้างโดย tools/assets.mjs (npm run assets) ห้ามแก้เอง -->\n' +
  '<script>\nvar QA_SCENES = ' + JSON.stringify(scenes, null, 1) + ';\n</script>\n';
writeFileSync(join(ROOT, 'src', 'landing_img.html'), landing);
console.log('src/landing_img.html', landing.length, 'bytes');

// แบบฟอร์มประวัติความเป็นมา 2 ชุด + ตัวอย่างที่กรอกแล้ว (KBS-114) · สร้างไฟล์ใหม่ด้วย tools/forms.py แล้วรันสคริปต์นี้
const samples = JSON.parse(readFileSync(join(ROOT, 'assets', 'forms', 'samples.json'), 'utf8'));
const forms = {};
for (const kind of ['place', 'product']) {
  const b64 = (file) => readFileSync(join(ROOT, 'assets', 'forms', file)).toString('base64');
  const { title, ...sample } = samples[kind];
  forms[kind] = { title, sample, formDocx: b64('form-' + kind + '.docx'), samplePdf: b64('sample-' + kind + '.pdf') };
}
const formsOut = '<!-- ไฟล์นี้สร้างโดย tools/assets.mjs (npm run assets) ห้ามแก้เอง -->\n' +
  '<script>\nvar QA_FORMS = ' + JSON.stringify(forms, null, 1).replace(/</g, '\\u003c') + ';\n</script>\n';
writeFileSync(join(ROOT, 'src', 'forms.html'), formsOut);
console.log('src/forms.html', formsOut.length, 'bytes');
