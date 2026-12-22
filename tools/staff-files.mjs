// รายการไฟล์ของระบบเจ้าหน้าที่ (โปรเจกต์ Apps Script ที่ 2)
// ไฟล์ใน staff/ + ไฟล์ที่ใช้ร่วมกับแอปผู้สมัครจาก src/ (เกณฑ์ คอลัมน์ Sheet ค่าตั้งค่า สี/ฟอนต์ โลโก้)
// ใช้ทั้งตอน build (tools/build-staff.mjs), ทดสอบ (tools/staff.test.mjs) และ preview (tools/serve-staff.mjs)
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SRC = join(ROOT, 'src');
export const STAFF = join(ROOT, 'staff');
export const DIST = join(ROOT, 'staff-dist');

/** ไฟล์จาก src/ ที่ระบบเจ้าหน้าที่ใช้ด้วย — ห้ามมีฟังก์ชันสาธารณะที่แก้ข้อมูล (เว็บแอปเจ้าหน้าที่เปิดให้ทุกคนเรียก google.script.run ได้) */
export const SHARED = ['Criteria.gs', 'Store.gs', 'Config.gs', 'Regions.gs', 'ReviewTabs.gs', 'PdfLib.gs', 'css.html', 'assets.html', 'bedate.html', 'pdf.html', 'pdflib.html', 'pdfworker.html'];

/** ไฟล์ .gs ทั้งหมดตามลำดับที่โหลด: ไฟล์ร่วมก่อน แล้วไฟล์ของ staff/ */
export function staffGsFiles() {
  const own = readdirSync(STAFF).filter((n) => n.endsWith('.gs')).sort().map((n) => join(STAFF, n));
  return SHARED.filter((n) => n.endsWith('.gs')).map((n) => join(SRC, n)).concat(own);
}

/** ชื่อไฟล์ใน staff/ ต้องไม่ซ้ำกับไฟล์ร่วม (Apps Script ใช้ชื่อไฟล์เดียวกันไม่ได้) */
export function checkNames() {
  const clash = readdirSync(STAFF).filter((n) => SHARED.includes(n));
  if (clash.length) throw new Error('ชื่อไฟล์ใน staff/ ซ้ำกับไฟล์ร่วมจาก src/: ' + clash.join(', '));
}

/** Apps Script จำลองที่โหลดโค้ดชุดเดียวกับที่จะ push ขึ้นโปรเจกต์เจ้าหน้าที่ */
export async function makeStaffGas(opts = {}) {
  const { makeGas } = await import('./gas-fake.mjs');
  checkNames();
  return makeGas({ ...opts, files: staffGsFiles(), htmlDirs: [STAFF, SRC] });
}
