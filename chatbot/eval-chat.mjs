/** ทดสอบบทสนทนาต่อเนื่องกับ Gemini จริง (node chatbot/eval-chat.mjs) · ส่งประวัติแบบเดียวกับหน้าเว็บ · ผลอยู่ใน chatbot/results/chat.md */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildKb } from './build-kb.mjs';
import { buildIndex } from './search.mjs';
import { answerQuestion } from './answer.mjs';
import { gemini } from './providers.mjs';
import { loadVectors } from './vectors.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
process.loadEnvFile(here('.env'));
const provider = gemini({ key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined });
const kb = buildKb(), index = buildIndex(kb), vectors = await loadVectors(kb, provider);
const talks = JSON.parse(readFileSync(here('conversations.json'), 'utf8'));
let total = 0, ok = 0, input = 0, output = 0;
const out = await Promise.all(talks.map(async (turns, n) => {
  await new Promise((r) => setTimeout(r, n * 400));
  let history = [], text = '\n## บทสนทนา ' + (n + 1) + '\n';
  for (const t of turns) {
    const r = await answerQuestion({ index, vectors, embedder: provider, provider, history }, t.q);
    if (r.error) throw r.error;
    const bad = t.must.filter((m) => !m.split('|').some((x) => r.text.includes(x))).concat((t.mustNot || []).filter((m) => r.text.includes(m)).map((m) => 'ห้าม: ' + m));
    total++;
    if (!bad.length) ok++;
    input += r.usage?.input || 0;
    output += r.usage?.output || 0;
    text += (bad.length ? '✗' : '✓') + ' **' + t.q + '**\n' + r.text + (bad.length ? '\n> ' + bad.join(', ') : '') + '\n';
    if (r.mode !== 'off') history = [...history, { q: t.q, a: r.mode === 'ai' ? r.text : '' }].slice(-3);
  }
  return text;
}));
const head = provider.name + ' · ผ่าน ' + ok + '/' + total + ' · โทเคนเฉลี่ยเข้า ' + Math.round(input / total) + ' ออก ' + Math.round(output / total);
writeFileSync(here('results/chat.md'), '# ' + head + '\n' + out.join(''));
console.log(head);
