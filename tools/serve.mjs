// เซิร์ฟเวอร์ preview บนเครื่อง: รันโค้ด src/*.gs จริงบน Google Sheet/Drive/Mail จำลอง
//   http://127.0.0.1:5173/            หน้าเว็บ (เหมือน /exec)
//   http://127.0.0.1:5173/?page=apply หน้าสมัคร
//   http://127.0.0.1:5173/admin       ดู "หลังบ้าน" จำลอง: แท็บใน Sheet, ไฟล์ใน Drive, อีเมลที่ระบบส่ง
// ข้อมูลเก็บใน preview-data/ (ไม่ขึ้น git) ล้างได้จากหน้า /admin
// โค้ด .gs ถูกโหลดใหม่ทุกครั้งที่ไฟล์ใน src/ เปลี่ยน — แก้โค้ดแล้วรีเฟรชเบราว์เซอร์ได้เลย
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeGas } from './gas-fake.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DATA = join(ROOT, 'preview-data');
const FILES = join(DATA, 'files');
const STATE = join(DATA, 'state.json');
const port = Number(process.env.PORT || 5173);
const LATENCY = Number(process.env.LATENCY ?? 400); // หน่วงเวลาเหมือน google.script.run จริง (ms)

mkdirSync(FILES, { recursive: true });

let g = null, loadedAt = 0;
function srcMtime() { return Math.max(...readdirSync(SRC).map((f) => statSync(join(SRC, f)).mtimeMs)); }
function gas() {
  if (g && srcMtime() <= loadedAt) return g;
  loadedAt = srcMtime();
  g = makeGas({
    quiet: false,
    strictTerms: true,
    fileUrl: (id) => '/files/' + id,
    folderUrl: (id) => '/admin#/folders/' + id, // มี /folders/<id> แบบลิงก์ Drive จริง ระบบจึงใช้โฟลเดอร์เดิมของคำขอซ้ำได้
    onFile: (id, blob) => writeFileSync(join(FILES, id), Buffer.from(blob.bytes))
  });
  if (existsSync(STATE)) g.importState(JSON.parse(readFileSync(STATE, 'utf8')));
  else { g.asOwner(() => g.ctx.setup()); g.setSetting('applicantUrl', 'https://preview.invalid/exec'); persist(); } // ให้เมนู "ทดสอบระบบ" ผ่านทุกข้อ (KBS-77)
  return g;
}
function persist() { writeFileSync(STATE, JSON.stringify(g.exportState())); }

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** ประกอบหน้าเว็บแบบเดียวกับ doGet + HtmlService template */
function renderPage(page) {
  const ctx = gas().ctx;
  ctx.settingsCache_ = null;
  const boot = ctx.safeJson_(ctx.bootData_(page));
  const include = (n) => readFileSync(join(SRC, n + '.html'), 'utf8');
  let html = include('index')
    .replace(/<\?!= include\('([\w-]+)'\) \?>/g, (_, n) => include(n))
    .replace('<?!= boot ?>', () => boot)
    .replace('<?!= sharedJs ?>', () => ctx.sharedJs_());
  if (/<\?/.test(html)) throw new Error('มี scriptlet ที่ไม่ได้แทนค่า');
  const shim = readFileSync(join(ROOT, 'tools', 'gsr-shim.js'), 'utf8');
  let extra = `<script>${shim}</script>`;
  if (existsSync(join(ROOT, 'tools', 'e2e.js'))) extra += `<script>${readFileSync(join(ROOT, 'tools', 'e2e.js'), 'utf8')}</script>`;
  return html.replace('<script>window.BOOT', () => extra + '\n<script>window.BOOT');
}

function adminPage() {
  const gg = gas();
  const st = gg.exportState();
  const fmt = (v) => (v && typeof v === 'object' && '$date' in v ? '📅 ' + new Date(v.$date).toLocaleString('th-TH') : v);
  const tables = st.sheets.map((sh) => {
    const [head = [], ...body] = sh.rows;
    return `<details ${sh.name === 'ใบสมัคร' ? 'open' : ''}><summary>แท็บ "${esc(sh.name)}" — ${body.length} แถว</summary><div class="scroll"><table><thead><tr><th>#</th>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
      body.map((r, i) => `<tr><td>${i + 2}</td>${head.map((_, j) => `<td>${esc(fmt(r[j]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      ${sh.name === 'ตั้งค่า' ? '<form method="post" action="/admin/setting" class="row"><select name="key">' + body.map((r) => `<option>${esc(r[0])}</option>`).join('') + '</select><input name="value" placeholder="ค่าใหม่ (เช่น FALSE, 31/03/2570)"><button>บันทึกค่า</button></form>' : ''}
      ${sh.name === 'ใบสมัคร' ? '<form method="post" action="/admin/unlock" class="row"><input name="id" placeholder="เลขคำขอ"><button>ปลดล็อก (สถานะ → ร่าง)</button></form>' : ''}</details>`;
  }).join('');
  // แสดงเป็นต้นไม้ตาม parent: ราก → เขตสุขภาพ → จังหวัด → สถานประกอบการ → คำขอ → หมวด (KBS-31)
  const tree = (pid) => st.drive.folders.filter((f) => (f.parent || null) === pid).map((f) => `<li id="/folders/${f.id}">📁 ${esc(f.name)} ${f.trashed ? '<i>(ถังขยะ)</i>' : ''}<ul>${tree(f.id)}${
    st.drive.files.filter((x) => x.parent === f.id).map((x) => `<li>${x.trashed ? '🗑️' : '📄'} <a href="/files/${x.id}">${esc(x.name)}</a> ${Math.round(x.size / 1024)} KB ${esc(x.mime)}</li>`).join('')}</ul></li>`).join('');
  const folders = tree(null);
  const mails = st.mails.slice().reverse().map((m) => `<div class="mail"><b>ถึง:</b> ${esc(m.to)}<br><b>เรื่อง:</b> ${esc(m.subject)}<pre>${esc(m.body)}</pre></div>`).join('') || '<p>ยังไม่มีอีเมล</p>';
  const props = st.props.map(([k, v]) => `<code>${esc(k)} = ${esc(v)}</code>`).join(' · ');
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>หลังบ้านจำลอง</title><style>
  body{font-family:Sarabun,system-ui,sans-serif;margin:0;padding:20px;background:#f8fafc;color:#0f172a}h1{margin:0 0 4px}.muted{color:#64748b}
  details{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:10px 14px;margin:12px 0}summary{font-weight:700;cursor:pointer}
  .scroll{overflow:auto;max-height:420px;margin-top:8px}table{border-collapse:collapse;font-size:13px}th,td{border:1px solid #e2e8f0;padding:4px 6px;text-align:left;vertical-align:top;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}th{background:#eef5f2;position:sticky;top:0}
  .row{display:flex;gap:8px;margin-top:10px}input,select,button{font:inherit;padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px}button{background:#0f6b55;color:#fff;border:0;cursor:pointer}button.red{background:#b42318}
  .mail{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:10px 14px;margin:8px 0}pre{white-space:pre-wrap;font-family:inherit;margin:6px 0 0}
  .bar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}a.btn{background:#047857;color:#fff;padding:6px 12px;border-radius:8px;text-decoration:none}
  </style></head><body>
  <h1>หลังบ้านจำลอง (เฉพาะบนเครื่อง)</h1><p class="muted">ข้อมูลนี้คือสิ่งที่จะเห็นใน Google Sheet / Drive / อีเมลจริง — เก็บใน preview-data/ ไม่ขึ้น git</p>
  <div class="bar"><a class="btn" href="/" target="_blank">เปิดหน้าเว็บ</a><a class="btn" href="/?page=apply" target="_blank">หน้าสมัคร</a><a class="btn" href="/?e2e=1" target="_blank">รันทดสอบอัตโนมัติ (E2E)</a>
  <form method="post" action="/admin/selftest"><button>รันเมนู "ทดสอบระบบ"</button></form>
  <form method="post" action="/admin/reset" onsubmit="return confirm('ล้างข้อมูลจำลองทั้งหมด?')"><button class="red">ล้างข้อมูลจำลอง</button></form></div>
  ${gg.lastSelfTest ? `<details open><summary>ผลเมนูทดสอบระบบ</summary><pre>${esc(gg.lastSelfTest.join('\n'))}</pre></details>` : ''}
  ${tables}
  <details><summary>Google Drive — ${st.drive.files.length} ไฟล์</summary><ul>${folders}</ul></details>
  <details><summary>อีเมลที่ระบบส่ง — ${st.mails.length} ฉบับ</summary>${mails}</details>
  <details><summary>Script Properties</summary><p>${props}</p></details>
  </body></html>`;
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
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      const body = await readBody(req);
      // google.script.run จำกัดขนาดคำขอ ~50 MB — ไฟล์ 10 MB แบบ base64 ≈ 13.4 MB
      if (body.length > 50 * 1024 * 1024) throw new Error('คำขอใหญ่เกินที่ google.script.run รับได้');
      await sleep(LATENCY);
      let out;
      try {
        if (!/^api[A-Z]\w*$/.test(name) || typeof gas().ctx[name] !== 'function') throw new Error('ไม่มีฟังก์ชัน ' + name);
        out = { ok: true, result: gas().call(name, ...JSON.parse(body)) };
      } catch (e) {
        out = { ok: false, error: String(e) }; // ของจริงส่ง "Error: ข้อความ" มาเป็น message (KBS-73 เหมือน serve-staff.mjs)
      }
      persist();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(out));
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/admin/')) {
      const form = new URLSearchParams(await readBody(req));
      const gg = gas();
      if (url.pathname === '/admin/reset') { rmSync(DATA, { recursive: true, force: true }); mkdirSync(FILES, { recursive: true }); g = null; gas(); }
      if (url.pathname === '/admin/setting') { gg.setSetting(form.get('key'), form.get('value')); gg.cache.delete('boot:v1'); gg.cache.delete('site:open'); }
      if (url.pathname === '/admin/past-award') { // KBS-183: เพิ่มหรือล้างรายชื่อผลิตภัณฑ์ที่เคยได้รับรางวัลในข้อมูลจำลอง (ใช้ใน E2E)
        const C = gg.ctx;
        C.ensureSheet_(C.ss_(), C.SHEET_PAST_AWARDS, C.PAST_AWARD_HEADERS);
        const sh = gg.sheets.get(C.SHEET_PAST_AWARDS);
        if (form.get('clear')) sh.rows.length = 1;
        else sh.rows.push([form.get('reg'), form.get('award'), form.get('year'), '', '', '']);
        gg.cache.delete('pastAwards:1');
      }
      if (url.pathname === '/admin/unlock') {
        const sh = gg.sheets.get('ใบสมัคร');
        const i = sh.rows.findIndex((r) => r[0] === form.get('id'));
        if (i > 0) sh.set(i + 1, 3, 'ร่าง');
      }
      // จำลองระบบเจ้าหน้าที่ขอเอกสารเพิ่ม (KBS-51): แถว "การให้คะแนน" (รอเอกสารเพิ่ม) + "ขอเอกสารเพิ่ม" (รอผู้สมัคร)
      if (url.pathname === '/admin/docreq') {
        const C = gg.ctx;
        const tab = (name, cols) => gg.sheets.get(name) || (() => { const s = C.ss_().insertSheet(name); s.appendRow(cols.map((c) => c[1])); return s; })();
        const id = form.get('id'), now = new Date(Date.now() + 7 * 3600e3 - 1000).toISOString().slice(0, 19); // 1 วินาทีก่อน (เวลาละเอียดระดับวินาที): ไฟล์ที่แนบต่อจากนี้นับเป็น "ส่งเพิ่ม" ไฟล์ที่แนบก่อนส่งใบสมัครไม่นับ
        const rv = tab(C.SHEET_REVIEWS, C.REVIEW_COLS);
        tab(C.SHEET_REVIEW_LOG, C.REVIEW_LOG_COLS);
        if (!rv.rows.some((r) => String(r[0]).replace(/^'/, '') === id)) {
          rv.appendRow(C.objToRow_(C.REVIEW_COLS, { appId: id, reviewer: 'reviewer@example.com', status: C.REVIEW_STATUS.waiting, updatedAt: now }));
        }
        tab(C.SHEET_DOC_REQ, C.DOC_REQ_COLS).appendRow(C.objToRow_(C.DOC_REQ_COLS, {
          appId: id, by: 'reviewer@example.com', at: now, items: form.get('items') || '2.1', message: form.get('message') || 'ขอเอกสารเพิ่มเติม (จำลอง)',
          due: form.get('due') || '2026-12-31', status: C.DOC_REQ_STATUS.open
        }));
      }
      if (url.pathname === '/admin/selftest') { gg.ctx.settingsCache_ = null; gg.lastSelfTest = gg.ctx.selfTest_(); }
      // E2E เข้าระบบซ้ำหลายรอบ: ล้างระยะรอ/เพดานการขอรหัส (เฉพาะข้อมูลจำลองในเครื่อง)
      if (url.pathname === '/admin/clear-otp') { for (const k of [...gg.cache.keys()]) if (k.startsWith('apotp')) gg.cache.delete(k); gg.props.delete('OTP_RATE'); }
      if (g) persist();
      res.writeHead(303, { Location: '/admin' }).end();
      return;
    }
    // รหัสเข้าระบบล่าสุดที่ส่งถึงอีเมลนั้น (อ่านจากอีเมลจำลอง — ใช้ใน E2E)
    if (url.pathname === '/admin/last-code') {
      const to = String(url.searchParams.get('email') || '').trim().toLowerCase();
      const m = gas().mails.filter((x) => x.to === to && /รหัสเข้าสู่ระบบ/.test(x.subject)).pop();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify({ code: m ? /\b(\d{6})\b/.exec(m.body)[1] : '' }));
      return;
    }
    if (url.pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(adminPage());
      return;
    }
    if (url.pathname.startsWith('/files/')) {
      const id = url.pathname.slice(7).replace(/[^\w]/g, '');
      const meta = gas().drive.files.get(id);
      if (!meta || !existsSync(join(FILES, id))) { res.writeHead(404).end('not found'); return; }
      const ext = String(meta.blob.name).split('.').pop().toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || meta.blob.mime || 'application/octet-stream' }).end(readFileSync(join(FILES, id)));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/exec') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(renderPage(url.searchParams.get('page') || 'home'));
      return;
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(String(e.stack || e));
  }
}).listen(port, '127.0.0.1', () => {
  gas();
  console.log(`preview:  http://127.0.0.1:${port}/`);
  console.log(`หลังบ้าน: http://127.0.0.1:${port}/admin`);
});
