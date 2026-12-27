/**
 * ให้ AI ตอบคำถามทดสอบจริง แล้วตรวจข้อเท็จจริงอัตโนมัติ (คำถามสมมติทั้งหมด ไม่มีข้อมูลผู้สมัคร)
 *   node chatbot/eval-answer.mjs gemini            ชุดหลัก 40 ข้อ
 *   node chatbot/eval-answer.mjs cloudflare all    รวมชุดที่ไม่ใช้ปรับจูน
 * คีย์อยู่ใน chatbot/.env (ไม่ขึ้น git) ดู chatbot/.env.example · ผลอยู่ใน chatbot/results/ ให้คนอ่านทวนอีกครั้ง
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { awardsFromCode, buildKb } from './build-kb.mjs';
import { buildIndex } from './search.mjs';
import { answerQuestion } from './answer.mjs';
import { cloudflare, gemini } from './providers.mjs';
import { loadVectors } from './vectors.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
if (existsSync(here('.env'))) process.loadEnvFile(here('.env'));
const [kind = 'gemini', scope = 'main'] = process.argv.slice(2), env = process.env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function make() {
  if (kind === 'gemini' && env.GEMINI_API_KEY) return gemini({ key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, level: env.GEMINI_THINKING || undefined });
  if (kind === 'cloudflare' && env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    return cloudflare({ account: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, model: env.CLOUDFLARE_MODEL || undefined });
  }
  console.error('ยังไม่มีคีย์ของ ' + kind + ' — คัดลอก chatbot/.env.example เป็น chatbot/.env แล้วใส่คีย์');
  process.exit(1);
}

const provider = make(), kb = buildKb(), index = buildIndex(kb);
mkdirSync(here('results'), { recursive: true });

let vectors;
try { vectors = await loadVectors(kb, provider, kind); } catch (err) { console.log('ค้นด้วยความหมายไม่ได้ (' + err.message + ') ใช้การค้นด้วยคำอย่างเดียว'); }

const load = (f) => JSON.parse(readFileSync(here(f), 'utf8'));
const EXTRA = ['heldout', 'fresh', 'judge', 'cross', 'spoken', 'trap', 'docs'];
/** ครบทุกข้อเกณฑ์: เฉลยคะแนนเต็มมาจาก src/Criteria.gs จึงตรงกับใบสมัครเสมอ */
const itemQuestions = () => Object.values(awardsFromCode()).flatMap((a) => a.sections.flatMap((s) => s.items).map((i) => ({
  q: 'รางวัล ' + a.code + ' เรื่อง' + i.title + ' เต็มกี่คะแนน แล้วต้องแนบอะไร', source: [a.code + '-' + i.id],
  must: i.max ? [i.max + ' คะแนน'] : ['ผ่าน|คุณสมบัติ|ไม่มีคะแนน|ไม่ได้กำหนด'], critical: !!i.max })));
const questions = scope === 'items' ? itemQuestions() : EXTRA.includes(scope) ? load('questions-' + scope + '.json') : scope === 'all' ? [...load('questions.json'), ...load('questions-heldout.json')] : load('questions.json');
// เริ่มข้อใหม่ตามเพดานของแต่ละเจ้า ไม่รอข้อก่อนหน้าตอบเสร็จ: Gemini ฟรีราว 15 ครั้งต่อนาที · Cloudflare 300 ครั้งต่อนาที
const GAP = Number(env.EVAL_GAP_MS) || (kind === 'gemini' ? 4200 : 300); // คีย์เสียเงินใช้ EVAL_GAP_MS=500
// ถามซ้ำข้อเดิมเพื่อดูว่าตอบเหมือนกันทุกครั้งไหม: EVAL_REPEAT=3
const runs = questions.flatMap((q) => Array(Number(env.EVAL_REPEAT) || 1).fill(q));
let stop = '';
const rows = (await Promise.all(runs.map(async (q, i) => {
  await sleep(i * GAP);
  if (stop) return null;
  const t0 = Date.now(), ask = () => answerQuestion({ index, vectors, embedder: provider, provider }, q.q);
  let r = await ask();
  if (r.error?.quota) { await sleep(60000); r = await ask(); }
  if (r.error) { stop = stop || r.error.message; return null; }
  const plain = r.text.replace(/\s+/g, ' ');
  const missing = q.must.filter((m) => !m.split('|').some((x) => plain.includes(x)));
  const wrong = (q.mustNot || []).filter((m) => m.split('|').some((x) => plain.includes(x)));
  if (wrong.length) missing.push('ห้ามตอบ: ' + wrong.join(', '));
  const found = !q.source.length || r.chunks.some((c) => q.source.includes(c.id));
  console.log((missing.length ? q.critical ? '✗ สำคัญ ' : '✗ ' : '✓ ') + q.q + (missing.length ? '  ← ขาด ' + missing.join(', ') : ''));
  return { ...q, text: r.text, missing, found, ms: Date.now() - t0, usage: r.usage };
}))).filter(Boolean);
if (stop) console.error('หยุดก่อนครบ: ' + stop);
const critical = rows.filter((r) => r.critical && r.missing.length);
const ok = rows.filter((r) => !r.missing.length).length, sum = (k) => rows.reduce((n, r) => n + (r.usage?.[k] || 0), 0);
const head = provider.name + ' · ถูกตามตัวตรวจ ' + ok + '/' + rows.length + ' (ทั้งชุด ' + runs.length + ' ข้อ) · ข้อสำคัญผิด ' + critical.length +
  ' · ค้นเจอแหล่งที่ถูก ' + rows.filter((r) => r.found).length + ' · เฉลี่ย ' + Math.round(rows.reduce((n, r) => n + r.ms, 0) / (rows.length || 1)) + ' ms' +
  ' · โทเคนเฉลี่ยเข้า ' + Math.round(sum('input') / (rows.length || 1)) + ' ออก ' + Math.round(sum('output') / (rows.length || 1));
const file = here('results/' + provider.name.replace(/[^\w.-]+/g, '-') + '-' + scope + '.md');
writeFileSync(file, '# ' + head + '\n\nตัวตรวจดูเพียงว่ามีคำสำคัญครบ ต้องให้คนอ่านทวนว่าไม่มีข้อเท็จจริงผิดปนอยู่\n' + rows.map((r) =>
  '\n## ' + (r.missing.length ? '✗' : '✓') + ' ' + r.q + (r.critical ? ' (ข้อสำคัญ)' : '') + (r.manual ? ' (ต้องอ่านเอง)' : '') + '\n' + r.text + '\n' + (r.missing.length ? '\n> ขาด: ' + r.missing.join(', ') + '\n' : '')).join(''));
console.log('\n' + head + '\nอ่านคำตอบทั้งหมดที่ ' + file);
if (rows.length < runs.length || ok / rows.length < 0.9 || critical.length) process.exitCode = 1;
