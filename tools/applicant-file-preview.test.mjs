// KBS-101: ผู้สมัครเปิดดูไฟล์หลักฐานที่แนบเอง (รูป/PDF แสดงตัวอย่างในหน้า ไฟล์อื่นดาวน์โหลด)
// ส่งผ่านเว็บแอปเป็น base64 — ไม่เปิดแชร์ไฟล์ใน Drive · เจ้าของคำขอเท่านั้น และเฉพาะไฟล์ของคำขอนั้น
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { makeGas } from './gas-fake.mjs';
import { SHARED } from './staff-files.mjs';

const OWNER = 'owner@example.com', OTHER = 'other@example.com';
const PDF = Buffer.from('%PDF-1.4 ทดสอบ').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const OOXML = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]), Buffer.alloc(22), Buffer.from('[Content_Types].xml'), Buffer.from([0x50, 0x4b, 0x01, 0x02]), Buffer.from('[Content_Types].xml')]).toString('base64');
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const throws = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

function setup() {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const tok = (email) => g.ctx.createSession_(email, true).token;
  const owner = tok(OWNER), other = tok(OTHER);
  const mk = (t) => {
    const { id } = g.call('apiCreateApp', t, 'annual');
    g.call('apiSaveApp', t, id, { applicant: { name: 'วิสาหกิจชุมชนทดสอบ', province: 'นนทบุรี' }, answers: {} }, g.ctx.findApp_(id).obj.updatedAt);
    return id;
  };
  const id = mk(owner), otherId = mk(other);
  const pdf = g.call('apiUpload', owner, id, '1.1a', 'ใบอนุญาต.pdf', 'application/pdf', PDF).file;
  const jpg = g.call('apiUpload', owner, id, '1.2a', 'รูปสถานที่.jpg', 'image/jpeg', JPG).file;
  const doc = g.call('apiUpload', owner, id, '4.1a', 'แบบฟอร์มประวัติ.docx', DOCX, OOXML).file;
  const foreign = g.call('apiUpload', other, otherId, '1.1a', 'ของคนอื่น.pdf', 'application/pdf', PDF).file;
  return { g, owner, other, id, otherId, pdf, jpg, doc, foreign };
}

test('เจ้าของคำขอเปิดไฟล์ที่แนบได้: ได้เนื้อไฟล์ ชื่อ ชนิด และบอกว่าแสดงตัวอย่างได้ไหม', () => {
  const { g, owner, id, pdf, jpg, doc } = setup();
  const r = g.call('apiGetFile', owner, id, pdf.id);
  assert.equal(r.name, 'ใบอนุญาต.pdf');
  assert.equal(r.mime, 'application/pdf');
  assert.equal(Buffer.from(r.b64, 'base64').toString(), '%PDF-1.4 ทดสอบ');
  assert.equal(r.preview, true);
  const img = g.call('apiGetFile', owner, id, jpg.id);
  assert.equal(img.mime, 'image/jpeg');
  assert.equal(img.preview, true);
  const d = g.call('apiGetFile', owner, id, doc.id);
  assert.equal(d.preview, false, 'Word แสดงในหน้าไม่ได้ → ดาวน์โหลด');
  assert.equal(d.name, 'แบบฟอร์มประวัติ.docx');
  assert.ok(!('url' in r) && !('fileId' in r), 'ไม่ส่งลิงก์ Drive');
});

test('ไฟล์ AI: แบบที่ฝัง PDF ดูได้ในหน้าเหมือน PDF และดาวน์โหลดได้ชื่อ .ai · แบบ PostScript ดาวน์โหลด (KBS-126)', () => {
  const { g, owner, id } = setup();
  const up = (name, text) => g.call('apiUpload', owner, id, '1.5a', name, 'application/illustrator', Buffer.from(text).toString('base64')).file;
  const pick = (f) => { const r = g.call('apiGetFile', owner, id, f.id); return [r.name, r.mime, r.preview]; };
  assert.deepEqual(pick(up('ฉลาก.ai', '%PDF-1.6 illustrator')), ['ฉลาก.ai', 'application/pdf', true]);
  assert.deepEqual(pick(up('ฉลากเก่า.ai', '%!PS-Adobe-3.0')), ['ฉลากเก่า.ai', 'application/illustrator', false]);
});

test('เปิดไฟล์ได้เฉพาะเจ้าของ และเฉพาะไฟล์ของคำขอนั้น', () => {
  const { g, owner, other, id, otherId, pdf, foreign } = setup();
  throws(() => g.call('apiGetFile', other, id, pdf.id), /ไม่พบใบสมัคร|ไม่ใช่ของคุณ|ไม่มีสิทธิ์/);
  throws(() => g.call('apiGetFile', owner, id, foreign.id), /ไม่พบไฟล์นี้ในใบสมัคร/);
  throws(() => g.call('apiGetFile', owner, otherId, foreign.id), /ไม่พบใบสมัคร|ไม่ใช่ของคุณ|ไม่มีสิทธิ์/);
  for (const bad of ['', null, 'fold1', { x: 1 }]) throws(() => g.call('apiGetFile', owner, id, bad), /ไม่พบไฟล์/);
  throws(() => g.call('apiGetFile', 'nope', id, pdf.id), /เข้าสู่ระบบ|หมดเวลา/);
});

test('ไฟล์ที่ลบแล้ว / ถังขยะ / หายจาก Drive / ใหญ่เกิน → แจ้งเป็นภาษาไทย', () => {
  const { g, owner, id, pdf, jpg, doc } = setup();
  g.call('apiDeleteFile', owner, id, doc.id);
  throws(() => g.call('apiGetFile', owner, id, doc.id), /ไม่พบไฟล์นี้ในใบสมัคร/);
  g.drive.files.get(jpg.id).setTrashed(true);
  throws(() => g.call('apiGetFile', owner, id, jpg.id), /เปิดไฟล์ไม่ได้/);
  const f = g.drive.files.get(pdf.id);
  const real = f.getSize.bind(f);
  f.getSize = () => 12 * 1024 * 1024;
  throws(() => g.call('apiGetFile', owner, id, pdf.id), /ใหญ่เกิน/);
  f.getSize = real;
  g.drive.files.delete(pdf.id);
  throws(() => g.call('apiGetFile', owner, id, pdf.id), /เปิดไฟล์ไม่ได้/);
});

test('ชื่อไฟล์ที่ส่งกลับมีนามสกุลตรงกับชนิดไฟล์เสมอ (กันชื่อหลอกเช่น .hta)', () => {
  const { g, owner, id, pdf } = setup();
  const sh = g.sheets.get('ไฟล์แนบ');
  sh.rows.find((r) => r[7] === pdf.id)[sh.rows[0].indexOf('ชื่อไฟล์')] = 'ใบอนุญาต\u202e.hta';
  assert.equal(g.call('apiGetFile', owner, id, pdf.id).name, 'ใบอนุญาต.hta.pdf');
});

test('ตัวอ่าน PDF ในหน้าเว็บ (KBS-128): ต้องเข้าระบบ · ถอดแล้วได้ PDF.js ครบไฟล์ · ไฟล์เดียวกับระบบเจ้าหน้าที่ และไม่โหลดพร้อมหน้าแรก', () => {
  const { g, owner } = setup();
  throws(() => g.call('apiPdfLib', 'nope'), /เข้าสู่ระบบ|หมดเวลา/);
  const r = g.call('apiPdfLib', owner);
  for (const k of ['lib', 'worker']) assert.match(gunzipSync(Buffer.from(r[k], 'base64')).toString('utf8'), /Copyright \d+ Mozilla Foundation[\s\S]*export\{/, k);
  for (const f of ['PdfLib.gs', 'pdf.html', 'pdflib.html', 'pdfworker.html']) assert.ok(SHARED.includes(f), f + ' เป็นไฟล์ร่วม');
  const index = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(index, /include\('pdf'\)/);
  assert.doesNotMatch(index, /pdf(lib|worker)/, 'ตัวอ่าน 0.7 MB โหลดเมื่อกดดู PDF เท่านั้น');
});

test('หน้าเว็บ: รายการไฟล์มีปุ่ม "ดู" ที่ชี้ไฟล์ และเปิดตัวอย่างในกล่องที่ปิดได้', () => {
  const js = readFileSync(new URL('../src/js_form.html', import.meta.url), 'utf8');
  assert.match(js, /data-view="' \+\s*esc\(f\.id\)/, 'ปุ่มดูไฟล์ใน fileRow');
  assert.match(js, /App\.api\('apiGetFile'/, 'เรียก apiGetFile');
  assert.match(js, /URL\.revokeObjectURL/, 'คืนหน่วยความจำ blob เมื่อปิด');
  assert.match(js, /role="dialog"[^]*aria-modal="true"/, 'กล่องตัวอย่างเป็น dialog');
  assert.doesNotMatch(js, /<(object|iframe|embed)\b/, 'กรอบของ Apps Script ไม่ให้เบราว์เซอร์แสดง PDF (KBS-62) → วาดด้วย PdfView');
  const guard = readFileSync(new URL('../src/Guard.gs', import.meta.url), 'utf8');
  assert.match(guard, /function apiGetFile\(token, id, fileId\) \{ return guard_\('get-file', id, apiGetFile_, arguments\); \}/);
});
