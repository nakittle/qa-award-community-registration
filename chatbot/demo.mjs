/**
 * ลอง chatbot บนหน้าแรกจริงในเครื่อง:  node chatbot/demo.mjs  →  http://127.0.0.1:5175/
 * ไม่มีคีย์ = แสดงหัวข้อใกล้เคียงจากคลัง (สิ่งเดียวกับที่ผู้สมัครเห็นเมื่อโควตาหมด) · มีคีย์ใน chatbot/.env = AI ตอบจริง
 * CHAT_PROVIDER=none = ไม่เรียก AI แม้มีคีย์ (ลองหน้าตาโดยไม่เสียเงิน) · DEMO_PORT = เปลี่ยนพอร์ตเมื่อ 5175 ถูกใช้อยู่
 * เปิดหน้าเว็บจำลองของโปรเจกต์ (tools/serve.mjs) ที่พอร์ต 5185 แล้วเติมหน้าต่างแชตให้ ไม่แก้ไฟล์ใน src/
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildKb } from './build-kb.mjs';
import { buildIndex } from './search.mjs';
import { handleChat, makeLimiter } from './handler.mjs';
import { cloudflare, gemini } from './providers.mjs';
import { loadVectors } from './vectors.mjs';
import { MASCOT, serveMascot } from './mascot.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
if (process.env.CHAT_PROVIDER !== 'none' && existsSync(here('.env'))) process.loadEnvFile(here('.env'));
const env = process.env, PORT = Number(env.DEMO_PORT) || 5175, INNER = PORT + 10;
const provider = env.CHAT_PROVIDER === 'none' ? null : env.GEMINI_API_KEY && env.CHAT_PROVIDER !== 'cloudflare' ? gemini({ key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined })
  : env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID ? cloudflare({ account: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, model: env.CLOUDFLARE_MODEL || undefined }) : null;
const kb = buildKb(), deps = { index: buildIndex(kb), provider, limit: makeLimiter() };
if (provider) {
  try { Object.assign(deps, { vectors: await loadVectors(kb, provider, provider.name.split(':')[0]), embedder: provider }); }
  catch (err) { console.warn('ค้นด้วยคำอย่างเดียว: ' + err.message); }
}

env.PORT = String(INNER);
await import('../tools/serve.mjs');

createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/mascot/')) return serveMascot(req, res);
    const parts = [];
    for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts);
    if (req.url === '/chat') {
      const r = await handleChat(deps, { method: req.method, body: body.toString('utf8'), who: 'demo' });
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(r.data));
      return;
    }
    const up = await fetch('http://127.0.0.1:' + INNER + req.url, {
      method: req.method, redirect: 'manual', headers: { 'content-type': req.headers['content-type'] || 'text/plain' },
      body: /GET|HEAD/.test(req.method) ? undefined : body,
    });
    const type = up.headers.get('content-type') || 'application/octet-stream', head = { 'Content-Type': type };
    if (up.headers.get('location')) head.Location = up.headers.get('location');
    let out = Buffer.from(await up.arrayBuffer());
    if (/text\/html/.test(type) && !req.url.startsWith('/admin')) {
      const widget = '<script>window.QA_CHAT_URL = "/chat"; window.QA_CHAT_MASCOT = ' +
        JSON.stringify(MASCOT) + ';</script>' + readFileSync(here('widget.html'), 'utf8');
      out = Buffer.from(out.toString('utf8').replace(/<\/body>/i, () => widget + '</body>'));
    }
    res.writeHead(up.status, head).end(out);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(String(err.message));
  }
}).listen(PORT, '127.0.0.1', () => console.log('ลอง chatbot ที่ http://127.0.0.1:' + PORT + '/ · ' + (provider ? provider.name : 'ไม่มีคีย์ AI: แสดงหัวข้อใกล้เคียง')));
