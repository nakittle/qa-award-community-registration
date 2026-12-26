/**
 * Cloudflare Worker ของ chatbot · ตั้งค่าอยู่ใน chatbot/cloudflare/
 * env: GEMINI_API_KEY (secret) · PER_PERSON, EVERYONE (ตัวจำกัดจำนวนคำถามของ Cloudflare) · ALLOWED_ORIGIN (regex ไม่ใส่ = เฉพาะหน้าเว็บ Apps Script)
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
const MAX_BYTES = 32000; // ภาษาไทยตัวละ 3 ไบต์ handler.mjs ตรวจจำนวนตัวอักษรซ้ำอีกชั้น

/** เกินเพดานของ Cloudflare → ข้อความให้ผู้ใช้ · นับแยกแต่ละศูนย์ข้อมูลและเป็นค่าโดยประมาณ เพดานเงินจริงอยู่ที่ Gemini */
async function tooMany(env, who) {
  if (env.PER_PERSON && !(await env.PER_PERSON.limit({ key: who })).success) return 'ถามติดกันหลายครั้ง กรุณารอ 1 นาทีแล้วลองใหม่';
  if (env.EVERYONE && !(await env.EVERYONE.limit({ key: 'all' })).success) return 'ขณะนี้มีผู้ใช้จำนวนมาก กรุณารอ 1 นาทีแล้วลองใหม่ หรือดูคำถามที่พบบ่อยในหน้านี้';
  return '';
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const ok = (env.ALLOWED_ORIGIN ? new RegExp(env.ALLOWED_ORIGIN) : ORIGIN).test(origin);
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (ok) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' });
    if (!ok) return new Response('{"error":"ไม่อนุญาต"}', { status: 403, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const send = (status, data) => new Response(JSON.stringify(data), { status, headers });
    const who = req.headers.get('CF-Connecting-IP') || 'unknown';
    if (req.method !== 'POST') return send(405, { error: 'ใช้ POST เท่านั้น' });
    if (!(Number(req.headers.get('Content-Length')) <= MAX_BYTES)) return send(413, { error: 'ข้อความยาวเกินกำหนด' });
    const busy = await tooMany(env, who);
    if (busy) return send(429, { error: busy });
    const provider = env.GEMINI_API_KEY ? gemini({ key: env.GEMINI_API_KEY }) : null; // ไม่มีคีย์ = แสดงหัวข้อใกล้เคียง
    const { status, data } = await handleChat({
      index, vectors, provider, embedder: provider, limit, count: (mode, code) => console.log(JSON.stringify({ mode, code })),
    }, { method: req.method, body: await req.text(), who });
    return send(status, data);
  },
};
