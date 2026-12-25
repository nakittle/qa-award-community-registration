/**
 * รับคำถามจากหน้าเว็บ → JSON · ใช้ทั้งหน้าลองในเครื่อง (demo.mjs) และ Cloudflare Worker (worker.mjs)
 * ไม่บันทึกคำถาม คำตอบ หรือ IP ลง log · นับเฉพาะผลรวม (mode และรหัส error)
 */
import { answerQuestion, MAX_QUESTION } from './answer.mjs';

const MAX_BODY = 8000, PER_MINUTE = 10, PER_DAY = 300; // คนในสำนักงานหรือเครือข่ายมือถือเดียวกันใช้ IP ร่วมกัน เพดานต่อวันจึงต้องสูง
const LIVE_KEYS = { closeDate: 'ปิดรับสมัคร', sampleDue: 'วันสุดท้ายส่งผลิตภัณฑ์ตัวอย่าง', docLast: 'วันสุดท้ายส่งเอกสารเพิ่ม (เฉพาะใบสมัครที่ถูกขอ)', phone: 'โทรศัพท์', email: 'อีเมล', line: 'ช่องทางอื่น' };

/** จำกัดจำนวนคำถามต่อคนในหน่วยความจำ · Worker มีหลายเครื่อง จึงเป็นด่านแรกเท่านั้น เพดานจริงคือโควตาของผู้ให้บริการ */
export function makeLimiter(now = Date.now) {
  const seen = new Map();
  return (who) => {
    const t = now();
    if (seen.size > 5000) seen.clear();
    const times = (seen.get(who) || []).filter((x) => t - x < 86400000);
    if (times.length >= PER_DAY) return 'วันนี้มีคำถามจากเครือข่ายนี้มากเกินกำหนด กรุณาลองใหม่พรุ่งนี้ หรือดูคำถามที่พบบ่อยในหน้านี้';
    if (times.filter((x) => t - x < 60000).length >= PER_MINUTE) return 'ถามติดกันหลายครั้ง กรุณารอ 1 นาทีแล้วลองใหม่';
    times.push(t);
    seen.set(who, times);
    return '';
  };
}

/** ค่าปัจจุบันจากหน้าเว็บ (วันที่ ช่องทางติดต่อ) · รับเฉพาะช่องที่รู้จัก สั้น และไม่มีเครื่องหมายแท็ก */
export function liveText(live) {
  if (!live || typeof live !== 'object') return '';
  return Object.entries(LIVE_KEYS).filter(([k]) => typeof live[k] === 'string' && live[k].trim())
    .map(([k, label]) => '- ' + label + ': ' + live[k].replace(/[<>\s]+/g, ' ').trim().slice(0, 100)).join('\n');
}

export async function handleChat(deps, { method, body, who }) {
  const reply = (status, data) => ({ status, data });
  if (method !== 'POST') return reply(405, { error: 'ใช้ POST เท่านั้น' });
  if (typeof body !== 'string' || body.length > MAX_BODY) return reply(413, { error: 'ข้อความยาวเกินกำหนด' });
  let input;
  try { input = JSON.parse(body); } catch { return reply(400, { error: 'รูปแบบคำขอไม่ถูกต้อง' }); }
  const q = input && typeof input.question === 'string' ? input.question.trim() : '';
  if (!q) return reply(400, { error: 'กรุณาพิมพ์คำถาม' });
  if (q.length > MAX_QUESTION) return reply(400, { error: 'คำถามยาวเกิน ' + MAX_QUESTION + ' ตัวอักษร กรุณาย่อให้สั้นลง' });
  const limited = deps.limit ? deps.limit(who || 'unknown') : '';
  if (limited) return reply(429, { error: limited });
  const r = await answerQuestion({ ...deps, live: liveText(input.live), history: input.history }, q);
  if (deps.count) deps.count(r.mode, r.error ? r.error.status || 'network' : '');
  return reply(200, { mode: r.mode, text: r.text, sources: r.sources, topics: r.topics || [] });
}
