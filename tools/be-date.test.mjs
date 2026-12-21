// KBS-98: กรอกวันที่เป็น วัน / เดือน / ปี พ.ศ. ทุกช่อง (แอปผู้สมัคร + ระบบเจ้าหน้าที่)
// ค่าที่ระบบเก็บยังเป็น ปปปป-ดด-วว (ค.ศ.) ในช่องซ่อน โค้ดเดิมที่อ่าน .value และฟัง input/change จึงใช้ได้เหมือนเดิม
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { SRC, STAFF, SHARED } from './staff-files.mjs';

const FILE = join(SRC, 'bedate.html');
function load() {
  const src = readFileSync(FILE, 'utf8');
  const js = /<script>([\s\S]*)<\/script>/.exec(src)[1];
  const ctx = { document: { addEventListener() {} } };
  runInNewContext(js + '\nthis.QaDate = QaDate;', ctx);
  return ctx.QaDate;
}
const sel = (html, cls) => new RegExp('<select[^>]*data-qadate="' + cls + '"[^>]*>([\\s\\S]*?)</select>').exec(html);
const picked = (html, cls) => (/<option value="(\d+)"[^>]*selected/.exec(sel(html, cls)[1]) || [])[1];

test('วันที่เดิม (ค.ศ.) แสดงเป็น วัน เดือนไทย ปี พ.ศ. · ค่าในช่องซ่อนยังเป็น ปปปป-ดด-วว', () => {
  const Q = load();
  const h = Q.html({ id: 'ap-establishedDate', value: '2010-05-01', min: '1950-01-01', max: '2026-12-21', attrs: ' data-ap="establishedDate"' });
  assert.doesNotMatch(h, /type="date"/);
  assert.match(h, /<input type="hidden" id="ap-establishedDate" data-ap="establishedDate" value="2010-05-01">/);
  assert.equal(picked(h, 'd'), '1');
  assert.equal(picked(h, 'm'), '5');
  assert.match(sel(h, 'm')[1], /<option value="5" selected>พฤษภาคม<\/option>/);
  assert.equal(picked(h, 'y'), '2553');
  assert.match(sel(h, 'y')[1], /<option value="2569">2569<\/option>/, 'ปีล่าสุดคือปีปัจจุบัน (พ.ศ.)');
  assert.match(sel(h, 'y')[1], /<option value="2493">2493<\/option>/, 'ปีแรกคือ 2493 (ค.ศ. 1950)');
  assert.doesNotMatch(sel(h, 'y')[1], /value="2570"|value="2492"/);
  assert.match(h, /<select[^>]*id="ap-establishedDate-d"[^>]*aria-label="วัน"/, 'label for ชี้ช่องวัน');
  assert.match(h, /aria-label="เดือน"/);
  assert.match(h, /aria-label="ปี พ\.ศ\."/);
  assert.match(h, /role="group"/);
});

test('ค่าเดิมที่กรอกปี พ.ศ. ไว้ (2568-03-05) ยังเลือกปี 2568 ถูก', () => {
  const Q = load();
  const h = Q.html({ id: 'x', value: '2568-03-05', min: '1950-01-01', max: '2026-12-21' });
  assert.equal(picked(h, 'y'), '2568');
  assert.equal(picked(h, 'm'), '3');
  assert.equal(picked(h, 'd'), '5');
});

test('ว่างไว้ = ยังไม่เลือก · ปิดช่อง · ต้องกรอก · คำอธิบาย ส่งต่อให้ทุกช่องเลือก', () => {
  const Q = load();
  const h = Q.html({ id: 'x', value: '', min: '1950-01-01', max: '2026-12-21', disabled: true, required: true, describedby: 'hint-x err-x' });
  for (const k of ['d', 'm', 'y']) {
    assert.equal(picked(h, k), undefined);
    assert.match(sel(h, k)[1], /^<option value="" selected>/, 'ตัวเลือกว่างถูกเลือกไว้');
    assert.match(sel(h, k)[0], / disabled/);
    assert.match(sel(h, k)[0], /aria-required="true"/);
    assert.match(sel(h, k)[0], /aria-describedby="hint-x err-x"/);
  }
  assert.match(h, /value="">/);
});

test('เลือกได้เฉพาะช่วงที่อนุญาต: เดือนและวันหลังวันสุดท้าย / ก่อนวันแรกเลือกไม่ได้', () => {
  const Q = load();
  const h = Q.html({ id: 'due', value: '2027-01-10', min: '2026-12-22', max: '2027-02-19' });
  assert.deepEqual(sel(h, 'y')[1].match(/value="\d+"/g), ['value="2570"', 'value="2569"']);
  assert.match(sel(h, 'm')[1], /<option value="3" disabled>มีนาคม/, 'ปี 2570 เลือกได้ถึง ก.พ.');
  assert.match(sel(h, 'm')[1], /<option value="1" selected>มกราคม/);
  const feb = Q.html({ id: 'due', value: '2027-02-01', min: '2026-12-22', max: '2027-02-19' });
  assert.match(sel(feb, 'd')[1], /<option value="20" disabled>20/);
  assert.match(sel(feb, 'd')[1], /<option value="19">19/);
  assert.match(sel(feb, 'd')[1], /<option value="29" disabled>29/, 'ก.พ. 2570 มี 28 วัน');
  const dec = Q.html({ id: 'due', value: '2026-12-25', min: '2026-12-22', max: '2027-02-19' });
  assert.match(sel(dec, 'd')[1], /<option value="21" disabled>21/);
  assert.match(sel(dec, 'm')[1], /<option value="11" disabled>พฤศจิกายน/);
});

test('รวมค่าเป็น ปปปป-ดด-วว (ค.ศ.) · วันที่ไม่มีจริงหรือเลือกไม่ครบ = ว่าง', () => {
  const Q = load();
  assert.equal(Q.compose(1, 5, 2553), '2010-05-01');
  assert.equal(Q.compose(29, 2, 2567), '2024-02-29');
  assert.equal(Q.compose(29, 2, 2569), '');
  assert.equal(Q.compose(31, 4, 2569), '');
  assert.equal(Q.compose('', 4, 2569), '');
  assert.equal(Q.compose(1, '', 2569), '');
  assert.equal(Q.compose(1, 4, ''), '');
});

test('ไม่มีช่อง type="date" เหลือ · ทั้งสองระบบโหลดไฟล์ร่วม bedate.html', () => {
  const pages = [
    ...readdirSync(SRC).filter((n) => n.endsWith('.html')).map((n) => join(SRC, n)),
    ...readdirSync(STAFF).filter((n) => n.endsWith('.html')).map((n) => join(STAFF, n))
  ];
  for (const p of pages) assert.doesNotMatch(readFileSync(p, 'utf8'), /type="date"|type: 'date' \?|'date' \? ' type="date"/, p);
  assert.ok(SHARED.includes('bedate.html'), 'เป็นไฟล์ร่วม');
  assert.match(readFileSync(join(SRC, 'index.html'), 'utf8'), /include\('bedate'\)/);
  assert.match(readFileSync(join(STAFF, 's_index.html'), 'utf8'), /include\('bedate'\)/);
  assert.match(readFileSync(join(STAFF, 'StaffCode.gs'), 'utf8'), /\|bedate\)\$/, 'ระบบเจ้าหน้าที่อนุญาตให้ include ไฟล์นี้');
  assert.match(readFileSync(join(SRC, 'js_form.html'), 'utf8'), /QaDate\.html\(/);
  assert.match(readFileSync(join(STAFF, 's_score.html'), 'utf8'), /QaDate\.html\(/);
});
