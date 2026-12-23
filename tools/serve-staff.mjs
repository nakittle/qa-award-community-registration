// เซิร์ฟเวอร์ preview ของระบบเจ้าหน้าที่: รันโค้ด staff/*.gs + ไฟล์ร่วมจาก src/ บน Google Sheet/Drive/Mail จำลอง
//   http://127.0.0.1:5174/          หน้าเว็บเจ้าหน้าที่ (ไม่มีกรอบ)
//   http://127.0.0.1:5174/exec      หน้าเว็บในกรอบคนละโดเมนที่จำกัดสิทธิ์ เหมือนลิงก์ /exec จริง (ดูด้วยตาก่อนส่งงาน — KBS-62)
//   http://127.0.0.1:5174/?e2e=1    ทดสอบแบบผู้ใช้จริงอัตโนมัติ (tools/staff-e2e.js)
//   http://127.0.0.1:5174/admin     หลังบ้านจำลอง: รหัสที่ส่งทางอีเมล, รายชื่อเจ้าหน้าที่, ตั้งค่า, ล้าง/สร้างข้อมูลปลอมใหม่
// ข้อมูลปลอมจาก tools/seed.mjs (300 คำขอ ชื่อขึ้นต้น "ทดสอบ") เก็บใน preview-data-staff/ (ไม่ขึ้น git)
// เจ้าหน้าที่ทดสอบ: admin@example.com · viewer@example.com · reviewer@example.com · inactive@example.com (ปิดใช้งาน)
process.env.TZ = 'Asia/Bangkok';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { ROOT, SRC, STAFF, SHARED, makeStaffGas } from './staff-files.mjs';
import { seedState, STAFF_SEED } from './seed.mjs';
import { seedReviews } from './seed-reviews.mjs';

const DATA = join(ROOT, 'preview-data-staff' + (process.env.PREVIEW_DATA ? '-' + process.env.PREVIEW_DATA.replace(/[^\w-]/g, '') : '')); // เปิดหลายตัวพร้อมกัน: คนละ PORT + PREVIEW_DATA
const STATE = join(DATA, 'state.json');
const port = Number(process.env.PORT || 5174);
const LATENCY = Number(process.env.LATENCY ?? 300);
// หน้า /exec จริงอยู่ในกรอบ <iframe sandbox="…"> ของ Apps Script คนละโดเมนกับหน้าหลัก (คัดจากหน้าจริง 19 ธ.ค. 2569 — KBS-62)
// เช่น เบราว์เซอร์ไม่แสดง PDF ในหน้า · E2E ได้สิทธิ์ชุดเดียวกันทาง CSP (ต่างจากกรอบจริงข้อเดียว: แท็บใหม่ที่เปิดจากหน้า E2E ติดข้อจำกัดไปด้วย)
const FRAME_SANDBOX = 'allow-downloads allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-top-navigation-by-user-activation allow-storage-access-by-user-activation';
mkdirSync(DATA, { recursive: true });

const STAFF_CELLS = { '/dev/staff-role': ['บทบาท', 'role'], '/dev/staff-active': ['ใช้งานอยู่', 'active'], '/dev/staff-regions': ['เขตสุขภาพที่ดูแล', 'regions'] };
let g = null, loadedAt = 0, backup = null, failNext = 0, slowNext = null;
// E2E รันได้ทีละแท็บ (KBS-45): ทุกแท็บใช้ข้อมูลจำลองชุดเดียวกัน ถ้ารันซ้อน ตัวช่วย /dev/* จะชนกันจนล้มปลอม
// แท็บที่ถือสิทธิ์ต่ออายุทุก 5 วินาที · หมดอายุเองถ้าไม่ต่อเกิน 90 วินาที (เผื่อแท็บเบื้องหลังที่ timer ถูกหน่วง)
const E2E_LOCK_MS = 90 * 1000;
let e2eLock = null; // { run, beat }
const e2eHolder = () => (e2eLock && Date.now() - e2eLock.beat < E2E_LOCK_MS ? e2eLock.run : null);
function mtime() {
  const own = readdirSync(STAFF).map((f) => statSync(join(STAFF, f)).mtimeMs);
  return Math.max(...own, ...SHARED.map((f) => statSync(join(SRC, f)).mtimeMs));
}
async function gas() {
  if (g && mtime() <= loadedAt) return g;
  const prev = g ? g.exportState() : null;
  loadedAt = mtime();
  g = await makeStaffGas({ quiet: false, fileBytes: fakeFileBytes });
  if (prev) g.importState(prev);
  else if (existsSync(STATE)) g.importState(JSON.parse(readFileSync(STATE, 'utf8')));
  else { console.log('สร้างข้อมูลปลอม 300 คำขอ…'); g.importState(seedState().state); persist(); }
  return g;
}
/* ---- เนื้อไฟล์ปลอมให้ดูตัวอย่างในหน้าให้คะแนนได้ (KBS-49) — สถานะที่เก็บไว้ไม่มีเนื้อไฟล์ ---- */
/** เลขจาก id ไฟล์: ใช้เลือกจำนวนหน้าและแนวของไฟล์ปลอม (โหมดนำเสนอแสดงหน้าละ 1 ชิ้น — KBS-134) */
const fileNo = (id) => Number(String(id).replace(/\D/g, '').slice(-9)) || 0;
function fakePdf(id) {
  const label = String(id).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, ''), n = fileNo(id) % 3 + 1, objs = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: n }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < n; i++) {
    const stream = `BT /F1 20 Tf 60 760 Td (Fake evidence file - preview only) Tj 0 -32 Td /F1 14 Tf (${label}  page ${i + 1} of ${n}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Array.from(Buffer.from(out, 'latin1'));
}
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function fakePng(seed) {
  const [w, h] = seed % 4 === 1 ? [240, 320] : [320, 200], raw = Buffer.alloc((w * 3 + 1) * h);
  const hue = [[4, 120, 87], [44, 71, 112], [168, 116, 28]][seed % 3];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * (w * 3 + 1) + 1 + x * 3, stripe = ((x + y) >> 4) & 1;
      raw[i] = stripe ? hue[0] : 236; raw[i + 1] = stripe ? hue[1] : 245; raw[i + 2] = stripe ? hue[2] : 242;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Array.from(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function fakeFileBytes(file) {
  const mime = file.blob.mime || '';
  if (/pdf/.test(mime)) return fakePdf(file.id);
  if (/^image\//.test(mime)) return fakePng(fileNo(file.id));
  return Array.from(Buffer.from('fake office file ' + file.id));
}

function persist() { writeFileSync(STATE, JSON.stringify(g.exportState())); }

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** ประกอบหน้าเว็บแบบเดียวกับ doGet + HtmlService template */
async function renderPage(e2e) {
  const ctx = (await gas()).ctx;
  ctx.settingsCache_ = null;
  const include = (n) => readFileSync(existsSync(join(STAFF, n + '.html')) ? join(STAFF, n + '.html') : join(SRC, n + '.html'), 'utf8');
  let html = include('s_index')
    .replace(/<\?!= include\('([\w-]+)'\) \?>/g, (_, n) => include(n))
    .replace('<?!= boot ?>', () => ctx.staffJson_(ctx.staffBoot_()))
    .replace('<?!= shared ?>', () => ctx.staffSharedJs_());
  if (/<\?/.test(html)) throw new Error('มี scriptlet ที่ไม่ได้แทนค่า');
  let extra = `<script>${readFileSync(join(ROOT, 'tools', 'gsr-shim.js'), 'utf8')}</script>`;
  if (e2e) extra += `<script>${readFileSync(join(ROOT, 'tools', 'staff-e2e.js'), 'utf8')}</script>`;
  return html.replace('<script>window.BOOT', () => extra + '\n<script>window.BOOT');
}

function framePage(host) {
  const other = /^localhost\b/.test(host) ? '127.0.0.1' : 'localhost'; // คนละชื่อ = คนละโดเมนสำหรับเบราว์เซอร์
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ระบบเจ้าหน้าที่ (ในกรอบแบบ /exec จริง)</title>
<style>iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style></head><body><iframe title="ระบบเจ้าหน้าที่" sandbox="${FRAME_SANDBOX}" src="http://${other}:${port}/"></iframe></body></html>`;
}

function lastCode(email) {
  const m = g.mails.filter((x) => x.to === email).pop();
  const hit = m && /\b(\d{6})\b/.exec(m.body);
  return hit ? hit[1] : '';
}

async function adminPage() {
  const gg = await gas();
  const st = gg.exportState();
  const staffSheet = st.sheets.find((s) => s.name === 'เจ้าหน้าที่');
  const staffRows = staffSheet ? staffSheet.rows.slice(1).map((r) => `<tr>${r.slice(0, 6).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : '';
  const settings = st.sheets.find((s) => s.name === 'ตั้งค่า').rows.slice(1).filter((r) => ['isOpen', 'closeDate', 'openDate'].includes(r[0]));
  const apps = st.sheets.find((s) => s.name === 'ใบสมัคร').rows.length - 1;
  const mails = st.mails.slice().reverse().slice(0, 20).map((m) => `<div class="mail"><b>ถึง:</b> ${esc(m.to)}<br><b>เรื่อง:</b> ${esc(m.subject)}<pre>${esc(m.body)}</pre></div>`).join('') || '<p>ยังไม่มีอีเมล</p>';
  const sessions = st.cache.filter(([k]) => k.startsWith('sess:')).length;
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>หลังบ้านจำลอง — ระบบเจ้าหน้าที่</title><style>
  body{font-family:Sarabun,system-ui,sans-serif;margin:0;padding:20px;background:#f8fafc;color:#0f172a;max-width:1100px}h1{margin:0 0 4px}.muted{color:#64748b}
  section{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;margin:12px 0}h2{font-size:18px;margin:0 0 8px}
  table{border-collapse:collapse;font-size:14px}th,td{border:1px solid #e2e8f0;padding:4px 8px;text-align:left}
  form{display:inline-flex;gap:6px;margin:4px 8px 4px 0}input,select,button{font:inherit;padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px}button{background:#0f6b55;color:#fff;border:0;cursor:pointer}button.red{background:#b42318}
  .mail{border-top:1px solid #e2e8f0;padding:8px 0}pre{white-space:pre-wrap;font-family:inherit;margin:4px 0 0}a.btn{background:#047857;color:#fff;padding:6px 12px;border-radius:8px;text-decoration:none;margin-right:6px}
  </style></head><body>
  <h1>หลังบ้านจำลอง — ระบบเจ้าหน้าที่ (เฉพาะบนเครื่อง)</h1><p class="muted">ข้อมูลปลอมทั้งหมด (ชื่อขึ้นต้น "ทดสอบ") เก็บใน preview-data-staff/ ไม่ขึ้น git · คำขอ ${apps} รายการ · session ที่ใช้อยู่ ${sessions}</p>
  <p><a class="btn" href="/" target="_blank">เปิดหน้าเว็บเจ้าหน้าที่</a><a class="btn" href="/?e2e=1" target="_blank">รันทดสอบอัตโนมัติ (E2E)</a></p>
  <section><h2>เข้าระบบ: รหัสที่ส่งทางอีเมลล่าสุด</h2>${STAFF_SEED.map((s) => `<div>${esc(s.email)} → <b>${esc(lastCode(s.email)) || '—'}</b></div>`).join('')}
  <form method="post" action="/admin/clear-otp"><button>ล้างเพดานขอรหัส (ต่อชั่วโมง/ต่อวัน)</button></form></section>
  <section><h2>แท็บ "เจ้าหน้าที่"</h2><table><tr><th>อีเมล</th><th>ชื่อ</th><th>บทบาท</th><th>เขตสุขภาพ</th><th>ใช้งานอยู่</th><th>หมายเหตุ</th></tr>${staffRows}</table></section>
  <section><h2>ตั้งค่า</h2>${settings.map((r) => `<div><code>${esc(r[0])}</code> = ${esc(r[1])}</div>`).join('')}
  <form method="post" action="/admin/setting"><select name="key"><option>isOpen</option><option>closeDate</option><option>openDate</option></select><input name="value" placeholder="เช่น FALSE หรือ 2027-01-31"><button>บันทึก</button></form>
  <form method="post" action="/admin/clear-cache"><button>ล้างแคช Dashboard</button></form>
  <form method="post" action="/admin/seed-reviews" onsubmit="return confirm('ล้างข้อมูลการให้คะแนนเดิม แล้วสร้างการมอบหมาย/คะแนน/ขอเอกสารจำลองใหม่?')"><button>สร้างข้อมูลการให้คะแนนจำลอง (KBS-30)</button></form>
  <form method="post" action="/admin/reset" onsubmit="return confirm('สร้างข้อมูลปลอมชุดใหม่ (ใช้เวลา ~10 วินาที)?')"><button class="red">ล้างและสร้างข้อมูลปลอมใหม่</button></form></section>
  <section><h2>อีเมลที่ระบบส่ง (20 ฉบับล่าสุด)</h2>${mails}</section>
  </body></html>`;
}

/** ล้างเพดานขอรหัส: ตัวนับต่อวัน (Script Property — KBS-46) และถ้าไม่ระบุ onlyDay ล้างรหัส/ตัวนับต่อชั่วโมงในแคชด้วย */
function clearOtp(gg, onlyDay) {
  gg.props.delete(gg.ctx.OTP_DAY_PROP);
  if (!onlyDay) for (const k of [...gg.cache.keys()]) if (/^otpn?:/.test(k)) gg.cache.delete(k);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (res, obj) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      const body = await readBody(req);
      await sleep(LATENCY);
      const gg = await gas();
      let out;
      try {
        if (failNext > 0) { failNext--; throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (จำลอง)'); }
        // เหมือน google.script.run: เรียกได้ทุกฟังก์ชันที่ชื่อไม่ลงท้าย _
        if (!/^[A-Za-z]\w*[^_]$/.test(name) || typeof gg.ctx[name] !== 'function') throw new Error('ไม่มีฟังก์ชัน ' + name);
        out = { ok: true, result: gg.call(name, ...JSON.parse(body)) };
      } catch (e) {
        out = { ok: false, error: String(e) }; // ของจริงส่ง "Error: ข้อความ" มาเป็น message (KBS-62)
      }
      persist();
      // E2E: เซิร์ฟเวอร์ทำงานเสร็จแล้วแต่คำตอบมาถึงหน้าเว็บช้า (KBS-42)
      if (slowNext && slowNext.name === name && slowNext.n-- > 0) await sleep(slowNext.ms);
      return json(res, out);
    }
    // ---- ตัวช่วยสำหรับ E2E (มีเฉพาะบนเครื่อง ไม่มีในระบบจริง) ----
    if (url.pathname === '/dev/last-code') { await gas(); return json(res, { code: lastCode(url.searchParams.get('email')) }); }
    if (req.method === 'POST' && url.pathname.startsWith('/dev/')) {
      const form = new URLSearchParams(await readBody(req));
      const run = form.get('run') || '', holder = e2eHolder();
      if (url.pathname === '/dev/e2e-lock') {
        if (holder && holder !== run) return json(res, { ok: false, busy: true });
        e2eLock = { run, beat: Date.now() };
        return json(res, { ok: true });
      }
      if (url.pathname === '/dev/e2e-unlock') {
        if (holder === run) e2eLock = null;
        return json(res, { ok: true });
      }
      if (holder && holder !== run) {
        res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: 'E2E อีกแท็บกำลังรันอยู่' }));
      }
      const gg = await gas();
      if (url.pathname === '/dev/fail') failNext = Number(form.get('n') || 1);
      if (url.pathname === '/dev/slow') slowNext = { name: form.get('name'), ms: Number(form.get('ms') || 1500), n: Number(form.get('n') || 1) };
      if (STAFF_CELLS[url.pathname]) { // แก้บทบาท / "ใช้งานอยู่" / เขตที่ดูแล ในแท็บ "เจ้าหน้าที่" → ตอบค่าเดิม (ไว้คืนค่า)
        const [head, key] = STAFF_CELLS[url.pathname];
        const sh = gg.sheets.get('เจ้าหน้าที่'), ci = sh.rows[0].indexOf(head);
        const row = sh.rows.find((r) => String(r[0]).toLowerCase() === form.get('email'));
        const prev = row[ci];
        row[ci] = form.get(key);
        persist();
        return json(res, { ok: true, prev });
      }
      if (url.pathname === '/dev/setting') { gg.setSetting(form.get('key'), form.get('value')); gg.cache.delete('intake:v1'); gg.ctx.progressCacheClear_(); }
      if (url.pathname === '/dev/mail-quota') { const left = Number(form.get('n')); gg.ctx.MailApp.getRemainingDailyQuota = () => left; } // KBS-80: โควตาอีเมลหมด
      if (url.pathname === '/dev/clear-otp') clearOtp(gg, form.get('only') === 'day');
      if (url.pathname === '/dev/reviews-clear') for (const t of ['การให้คะแนน', 'ประวัติการให้คะแนน', 'ขอเอกสารเพิ่ม', 'ตรวจประวัติคดี']) { gg.sheets.delete(t); gg.ctx.progressCacheClear_(); } // KBS-47
      if (url.pathname === '/dev/seed-reviews') seedReviews(gg); // KBS-30: มอบหมาย/คะแนน/ขอเอกสารจำลอง
      if (url.pathname === '/dev/age-cache') { // เหมือนรอ 11 วินาทีจริง: ให้ปุ่มรีเฟรชคำนวณใหม่ได้ (เซิร์ฟเวอร์ใช้ข้อมูลเดิมถ้ารีเฟรชถี่กว่า 10 วินาที)
        const e = gg.cache.get('intake:v1');
        if (e) { const d = JSON.parse(e.v); d.generatedAt -= 11000; e.v = JSON.stringify(d); e.exp -= 11000; }
      }
      if (url.pathname === '/dev/kill-sessions') for (const k of [...gg.cache.keys()]) if (k.startsWith('sess:')) gg.cache.delete(k);
      if (url.pathname === '/dev/scenario') {
        const name = form.get('name');
        if (name === 'empty' && !backup) {
          backup = gg.exportState();
          for (const t of ['ใบสมัคร', 'ไฟล์แนบ']) gg.sheets.get(t).rows.length = 1;
        }
        if (name === 'odd' && !backup) { // ข้อมูลแปลกจากผู้สมัคร (KBS-40) ปนกับข้อมูลปลอม
          backup = gg.exportState();
          const row = (id, award, status, applicant) => gg.sheets.get('ใบสมัคร').rows.push(gg.ctx.objToRow_(gg.ctx.APP_COLS, {
            id, award, status, email: 'odd@example.com', createdAt: '2026-12-10T10:00:00',
            submittedAt: status === 'ส่งแล้ว' ? '2026-12-11T10:00:00' : '', scoreLo: 60, scoreHi: 70, json: JSON.stringify({ applicant })
          }));
          row('QA70-A-9901', 'annual', 'ร่าง', { productType: 'drug' });
          row('QA70-A-9902', 'annual', 'ส่งแล้ว', { productType: 'food', province: { toString: 1 } });
          row('QA70-X-9903', 'xyz', 'ร่าง', {});
        }
        if (name === 'old' && !backup) { // คำขอเก่ากว่า 1 ปี ปนกับข้อมูลปลอม (KBS-44: ยอดยกมาของกราฟสะสม)
          backup = gg.exportState();
          for (let i = 0; i < 5; i++) gg.sheets.get('ใบสมัคร').rows.push(gg.ctx.objToRow_(gg.ctx.APP_COLS, {
            id: 'QA70-A-98' + String(i).padStart(2, '0'), award: 'annual', status: i < 2 ? 'ส่งแล้ว' : 'ร่าง', email: 'old' + i + '@example.com',
            createdAt: '2024-06-0' + (i + 1) + 'T10:00:00', submittedAt: i < 2 ? '2024-07-01T10:00:00' : '', json: '{}'
          }));
        }
        if (name === 'restore' && backup) {
          const keepCache = [...gg.cache.entries()];
          g = await makeStaffGas({ quiet: false, fileBytes: fakeFileBytes });
          g.importState(backup); backup = null;
          for (const [k, e] of keepCache) g.cache.set(k, e);
        }
        g.cache.delete('intake:v1');
      }
      persist();
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && url.pathname.startsWith('/admin/')) {
      const form = new URLSearchParams(await readBody(req));
      const gg = await gas();
      if (url.pathname === '/admin/setting') { gg.setSetting(form.get('key'), form.get('value')); gg.cache.delete('intake:v1'); gg.ctx.progressCacheClear_(); }
      if (url.pathname === '/admin/clear-otp') clearOtp(gg);
      if (url.pathname === '/admin/clear-cache') { gg.cache.delete('intake:v1'); gg.ctx.progressCacheClear_(); }
      if (url.pathname === '/admin/seed-reviews') console.log('ข้อมูลการให้คะแนนจำลอง:', seedReviews(gg));
      if (url.pathname === '/admin/reset') { rmSync(STATE, { force: true }); g = null; backup = null; await gas(); }
      persist();
      res.writeHead(303, { Location: '/admin' }).end();
      return;
    }
    if (url.pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(await adminPage());
      return;
    }
    if (url.pathname === '/exec') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(framePage(req.headers.host || ''));
      return;
    }
    if (url.pathname === '/') {
      const e2e = url.searchParams.get('e2e') === '1';
      const head = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
      if (e2e) head['Content-Security-Policy'] = 'sandbox ' + FRAME_SANDBOX;
      res.writeHead(200, head).end(await renderPage(e2e));
      return;
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(String(e.stack || e));
  }
}).listen(port, '127.0.0.1', async () => {
  await gas();
  console.log(`ระบบเจ้าหน้าที่ (preview): http://127.0.0.1:${port}/`);
  console.log(`แบบอยู่ในกรอบเหมือนจริง:   http://127.0.0.1:${port}/exec`);
  console.log(`หลังบ้านจำลอง:            http://127.0.0.1:${port}/admin`);
  console.log('เข้าระบบด้วย admin@example.com — ดูรหัสที่ /admin');
});
