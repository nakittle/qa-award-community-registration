// หน้าเว็บเจ้าหน้าที่อยู่ในกรอบ (iframe) ของ Apps Script คนละโดเมนกับหน้าหลัก (KBS-62)
// สิ่งที่เบราว์เซอร์จำกัดในกรอบนั้นตรวจด้วย E2E (preview ส่งสิทธิ์ชุดเดียวกับหน้า /exec) · ที่นี่กันการใช้ซ้ำแบบเร็ว ๆ
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { STAFF } from './staff-files.mjs';

const pages = readdirSync(STAFF).filter((f) => f.endsWith('.html'))
  .map((f) => ({ f, lines: readFileSync(join(STAFF, f), 'utf8').split(/\r?\n/) }));

test('ไม่ใช้กล่อง confirm()/alert()/prompt() ของเบราว์เซอร์ — ถูกบล็อกในกรอบได้ ให้ใช้ Staff.modal', () => {
  const hits = [];
  for (const { f, lines } of pages) {
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
      if (/(^|[^.\w$])(window\.)?(confirm|alert|prompt)\s*\(/.test(code)) hits.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('ไม่ฝังไฟล์ด้วย <iframe>/<embed> — ในกรอบของ Apps Script เบราว์เซอร์ไม่แสดง PDF และไม่มีข้อความสำรอง (ใช้ <object> ที่มีข้อความสำรอง)', () => {
  const hits = [];
  for (const { f, lines } of pages) lines.forEach((line, i) => { if (/<(iframe|embed)\b/.test(line)) hits.push(`${f}:${i + 1}`); });
  assert.deepEqual(hits, []);
});
