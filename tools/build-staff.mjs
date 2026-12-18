// ประกอบโค้ดระบบเจ้าหน้าที่ไว้ใน staff-dist/ (ไม่ขึ้น git) เพื่อให้ clasp push ขึ้นโปรเจกต์ที่ 2
//   staff/*            โค้ดของระบบเจ้าหน้าที่
//   src/<ไฟล์ร่วม>      ดู SHARED ใน tools/staff-files.mjs — แก้ที่ src/ เท่านั้น แล้ว build ใหม่
// ใช้: npm run staff:build   (npm run staff:push จะ build ให้เองก่อน push)
//      node tools/build-staff.mjs <โฟลเดอร์>   ประกอบลงโฟลเดอร์อื่น (เทสต์ใช้โฟลเดอร์ชั่วคราว ไม่แตะ staff-dist/ — KBS-56)
//      โฟลเดอร์อื่นต้องยังไม่มีหรือว่างอยู่ (ไม่ลบไฟล์ของใครทิ้ง)
import { rmSync, mkdirSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SRC, STAFF, DIST, SHARED, checkNames } from './staff-files.mjs';

checkNames();
const out = process.argv[2] ? resolve(process.argv[2]) : DIST;
if (out === DIST) rmSync(DIST, { recursive: true, force: true });
else if (existsSync(out) && readdirSync(out).length) throw new Error('โฟลเดอร์ปลายทางต้องว่าง: ' + out);
mkdirSync(out, { recursive: true });
const own = readdirSync(STAFF).filter((n) => /\.(gs|html|json)$/.test(n) && !/^\.clasp/.test(n));
for (const n of own) copyFileSync(join(STAFF, n), join(out, n));
for (const n of SHARED) copyFileSync(join(SRC, n), join(out, n));
console.log((out === DIST ? 'staff-dist/' : out) + ': ' + own.length + ' ไฟล์จาก staff/ + ' + SHARED.length + ' ไฟล์ร่วมจาก src/ (' + SHARED.join(', ') + ')');
