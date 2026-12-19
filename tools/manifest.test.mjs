// สิทธิ์ใน appsscript.json ต้องตรงกับบริการ Google ที่โค้ดใช้ — ทั้งสองโปรเจกต์ (KBS-59, KBS-71)
// Google จำลองไม่ตรวจสิทธิ์: ขาด scope แล้วจะล้มเฉพาะบนระบบจริง จึงเทียบโค้ดกับ manifest ตรงนี้
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SRC, STAFF, staffGsFiles } from './staff-files.mjs';

/** บริการที่ไม่ต้องขอสิทธิ์ · ScriptApp ใช้ได้เฉพาะ getService (ลิงก์เว็บแอป) คำสั่งอื่นต้องขอสิทธิ์ */
const FREE = ['CacheService', 'HtmlService', 'LockService', 'PropertiesService', 'ScriptApp.getService', 'Utilities'];
/** บริการ → สิทธิ์ที่ต้องขอ — ใช้บริการใหม่ต้องเพิ่มที่นี่และใน manifest ของโปรเจกต์นั้น */
const PROJECTS = [
  {
    name: 'แอปผู้สมัคร',
    files: readdirSync(SRC).filter((n) => n.endsWith('.gs')).map((n) => join(SRC, n)),
    manifest: join(SRC, 'appsscript.json'),
    scope: { SpreadsheetApp: 'spreadsheets', 'SpreadsheetApp.getUi': 'script.container.ui', DriveApp: 'drive', MailApp: 'script.send_mail' },
    extra: ['spreadsheets.currentonly'] // ซ้ำกับ spreadsheets แต่อยู่มาตั้งแต่ติดตั้งครั้งแรก
  },
  {
    name: 'ระบบเจ้าหน้าที่',
    files: staffGsFiles(),
    manifest: join(STAFF, 'appsscript.json'),
    scope: { SpreadsheetApp: 'spreadsheets', DriveApp: 'drive.readonly', MailApp: 'script.send_mail', Session: 'userinfo.email' },
    extra: []
  }
];

/** บริการ Google ที่โค้ดเรียก (ตัดคอมเมนต์ออก) เช่น MailApp, ScriptApp.getService, SpreadsheetApp.getUi */
function usedServices(files) {
  const code = files.map((f) => readFileSync(f, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  return [...new Set([...code.matchAll(/\b([A-Z]\w*(?:App|Service)|Session|Utilities|Drive|Sheets|Gmail)\.(\w+)/g)]
    .map((m) => (m[1] === 'ScriptApp' || m[2] === 'getUi' ? m[1] + '.' + m[2] : m[1])))].sort();
}

for (const p of PROJECTS) {
  test(`manifest ${p.name}: ขอสิทธิ์ครบทุกบริการ Google ที่โค้ดใช้ และไม่ขอเกิน`, () => {
    const used = usedServices(p.files);
    assert.deepEqual(used.filter((s) => !(s in p.scope) && !FREE.includes(s)), [], 'ใช้บริการที่ manifest ไม่ได้ขอสิทธิ์');
    const need = [...new Set(used.map((s) => p.scope[s]).filter(Boolean)), ...p.extra].map((s) => 'https://www.googleapis.com/auth/' + s);
    assert.deepEqual([...JSON.parse(readFileSync(p.manifest, 'utf8')).oauthScopes].sort(), need.sort());
  });
}
