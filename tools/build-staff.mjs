// ประกอบโค้ดระบบเจ้าหน้าที่ไว้ใน staff-dist/ (ไม่ขึ้น git) เพื่อให้ clasp push ขึ้นโปรเจกต์ที่ 2
//   staff/*            โค้ดของระบบเจ้าหน้าที่
//   src/<ไฟล์ร่วม>      ดู SHARED ใน tools/staff-files.mjs — แก้ที่ src/ เท่านั้น แล้ว build ใหม่
// ใช้: npm run staff:build   (npm run staff:push จะ build ให้เองก่อน push)
import { rmSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { SRC, STAFF, DIST, SHARED, checkNames } from './staff-files.mjs';

checkNames();
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
const own = readdirSync(STAFF).filter((n) => /\.(gs|html|json)$/.test(n) && !/^\.clasp/.test(n));
for (const n of own) copyFileSync(join(STAFF, n), join(DIST, n));
for (const n of SHARED) copyFileSync(join(SRC, n), join(DIST, n));
console.log('staff-dist/: ' + own.length + ' ไฟล์จาก staff/ + ' + SHARED.length + ' ไฟล์ร่วมจาก src/ (' + SHARED.join(', ') + ')');
