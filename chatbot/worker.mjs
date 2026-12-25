/**
 * Cloudflare Worker ของ chatbot (ยังไม่ได้ deploy)
 * env: GEMINI_API_KEY (secret) · ALLOWED_ORIGIN (regex ไม่ใส่ = เฉพาะหน้าเว็บ Apps Script)
 * รัน node chatbot/vectors.mjs (สร้าง kb.json และ vectors.json) ก่อน deploy ทุกครั้งที่เกณฑ์หรือคู่มือเปลี่ยน
 */
import kb from './kb.json';
import vectors from './vectors.json';
import { buildIndex } from './search.mjs';
import { gemini } from './providers.mjs';
import { handleChat, makeLimiter } from './handler.mjs';

const index = buildIndex(kb), limit = makeLimiter();
// หน้าเว็บ Apps Script รันในกรอบของ googleusercontent.com
const ORIGIN = /^https:\/\/[a-z0-9-]+-script\.googleusercontent\.com$/;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const ok = (env.ALLOWED_ORIGIN ? new RegExp(env.ALLOWED_ORIGIN) : ORIGIN).test(origin);
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (ok) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' });
    if (!ok) return new Response('{"error":"ไม่อนุญาต"}', { status: 403, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const provider = env.GEMINI_API_KEY ? gemini({ key: env.GEMINI_API_KEY }) : null; // ไม่มีคีย์ = แสดงหัวข้อใกล้เคียง
    const { status, data } = await handleChat({
      index, vectors, provider, embedder: provider, limit, count: (mode, code) => console.log(JSON.stringify({ mode, code })),
    }, { method: req.method, body: await req.text(), who: req.headers.get('CF-Connecting-IP') });
    return new Response(JSON.stringify(data), { status, headers });
  },
};
