// KBS-162: อีเมลทุกฉบับส่งเป็น HTML ด้วย — Google ตัดบรรทัดของข้อความล้วนเองที่ราว 78 ตัวอักษร
// วันที่และเบอร์โทรจึงขาดครึ่ง · ฉบับ HTML ล็อกวันที่ เบอร์โทร และเลขคำขอไว้ในบรรทัดเดียว
// ข้อมูลปลอมทั้งหมด — รันด้วย npm test
process.env.TZ = 'Asia/Bangkok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeGas } from './gas-fake.mjs';
import { makeStaffGas } from './staff-files.mjs';

const KEEP = (t) => '<span style="white-space:nowrap">' + t + '</span>';
function fresh() {
  const g = makeGas({ fakeClock: true });
  g.asOwner(() => g.ctx.setup());
  return g;
}

test('วันที่ เบอร์โทร และเลขคำขอ อยู่ในกรอบห้ามตัดบรรทัด', () => {
  const h = (s) => fresh().ctx.mailLineHtml_(s);
  assert.equal(h('ส่งภายในวันที่ 12 กุมภาพันธ์ 2570 เท่านั้น'), 'ส่งภายใน' + KEEP('วันที่ 12 กุมภาพันธ์ 2570') + ' เท่านั้น');
  assert.equal(h('ครบกำหนด 5 ม.ค. 2570 เวลา 16.30 น. นะ'), 'ครบกำหนด ' + KEEP('5 ม.ค. 2570 เวลา 16.30 น.') + ' นะ');
  assert.equal(h('ติดต่อคุณทดสอบ โทร 000 000 0000'), 'ติดต่อคุณทดสอบ ' + KEEP('โทร 000 000 0000'));
  assert.equal(h('ติดต่อ โทร. 0 0000 0000 ได้'), 'ติดต่อ ' + KEEP('โทร. 0 0000 0000') + ' ได้');
  assert.equal(h('นนทบุรี 11000 โทร 0000000000'), 'นนทบุรี 11000 ' + KEEP('โทร 0000000000'));
  assert.equal(h('คำขอ QA70-P-0018 ของคุณ'), 'คำขอ ' + KEEP('QA70-P-0018') + ' ของคุณ');
  // ตัวเลขอื่นไม่ถูกจับเป็นเบอร์โทร
  for (const s of ['คะแนน 96 / 100', 'มูลค่า 720000 บาท', 'รหัส 100200300400500', 'ปี 2570 จำนวน 26 ไฟล์']) assert.equal(h(s), s, s);
});

test('จัดหน้า: ย่อหน้า หัวข้อตัวหนา ลิงก์กดได้ รหัส 6 หลักตัวใหญ่ และอักขระ HTML ถูกแปลง', () => {
  const C = fresh().ctx;
  const html = C.mailHtml_(['หัวเรื่อง', '', 'เลขคำขอ: QA70-A-0001', 'ชื่อ: <b>ร้าน</b> & "เพื่อน"', '', '    123456', '', 'เปิดระบบ: https://example.com/a?b=1&c=2 ได้เลย', '', ''].join('\n'));
  assert.match(html, /^<div style="[^"]*font-size:15px[^"]*">/);
  assert.equal(html.split('<p ').length - 1, 4, 'บรรทัดว่างคั่นย่อหน้า บรรทัดว่างท้ายไม่สร้างย่อหน้าเปล่า');
  assert.ok(html.includes('<strong>เลขคำขอ:</strong> ' + KEEP('QA70-A-0001') + '<br><strong>ชื่อ:</strong> &lt;b&gt;ร้าน&lt;/b&gt; &amp; &quot;เพื่อน&quot;'));
  assert.match(html, /<span style="font-size:28px;[^"]*white-space:nowrap">123456<\/span>/);
  assert.ok(html.includes('<strong>เปิดระบบ:</strong> <a href="https://example.com/a?b=1&amp;c=2" style="color:#1a5fb4">https://example.com/a?b=1&amp;c=2</a> ได้เลย'));
  assert.doesNotMatch(html, /<b>|<script/i);
  // ตัวเลขในลิงก์ไม่ถูกครอบเป็นเบอร์โทร
  assert.ok(C.mailLineHtml_('https://example.com/d/0123456789').endsWith('>https://example.com/d/0123456789</a>'));
  assert.equal(C.mailHtml_(''), C.mailHtml_(null));
});

test('ทุกอีเมลของแอปผู้สมัครมีฉบับ HTML · ข้อความล้วนยังเป็นชุดเดิม', () => {
  const g = fresh();
  g.setSetting('adminEmails', 'admin@x.com');
  g.setSetting('sampleContact', 'ผู้ประสานงานทดสอบ โทร 000 000 0000');
  g.ctx.settingsCache_ = null;
  g.call('apiRequestCode', 'new@applicant.com');
  g.ctx.notifySubmitted_({ id: 'QA70-P-0001', email: 'owner@example.com', name: 'n', productName: 'p', fileCount: 1, province: 'นนทบุรี', json: '{}' }, g.ctx.QA_AWARDS.product, { lo: 1, hi: 1 });
  assert.equal(g.mails.length, 3);
  for (const m of g.mails) {
    assert.equal(m.html, g.ctx.mailHtml_(m.body), m.subject);
    assert.doesNotMatch(m.body, /<|\u00a0/, 'ข้อความล้วนไม่มี HTML');
  }
  const [otp, mine, admin] = g.mails;
  assert.equal(mine.to, 'owner@example.com');
  assert.ok(mine.html.includes('ภายใน' + KEEP('วันที่ 12 กุมภาพันธ์ 2570')));
  assert.ok(mine.html.includes('โปรดติดต่อผู้ประสานงานทดสอบ ' + KEEP('โทร 000 000 0000')));
  assert.ok(mine.html.includes(KEEP('QA70-P-0001')));
  assert.match(otp.html, /letter-spacing:6px;white-space:nowrap">\d{6}<\/span>/);
  assert.ok(otp.html.includes(KEEP('โทร 000 000 0000')));
  assert.ok(admin.html.includes('ภายใน' + KEEP('วันที่ 12 กุมภาพันธ์ 2570')));
  assert.ok(admin.html.includes('โปรดติดต่อผู้ประสานงานทดสอบ ' + KEEP('โทร 000 000 0000')));
  assert.ok(admin.html.includes(KEEP('QA70-P-0001')));
});

test('ไม่มีที่ไหนเรียก MailApp.sendEmail ตรง ๆ นอกจาก sendMail_ (ทั้งสองแอป)', async () => {
  for (const dir of ['src', 'staff']) {
    for (const f of fs.readdirSync(new URL('../' + dir + '/', import.meta.url)).filter((n) => /\.gs$/.test(n))) {
      const n = (fs.readFileSync(new URL('../' + dir + '/' + f, import.meta.url), 'utf8').match(/MailApp\.sendEmail\(/g) || []).length;
      assert.equal(n, dir + '/' + f === 'src/Config.gs' ? 1 : 0, dir + '/' + f);
    }
  }
  const g = await makeStaffGas({ fakeClock: true });
  assert.equal(typeof g.ctx.sendMail_, 'function', 'ระบบเจ้าหน้าที่ใช้ตัวส่งเดียวกัน (Config.gs เป็นไฟล์ร่วม)');
});
