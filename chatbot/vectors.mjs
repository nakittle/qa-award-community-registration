/**
 * เวกเตอร์ของคลังความรู้ (ค้นด้วยความหมาย) · ทำครั้งเดียว ใช้ซ้ำจนกว่าเนื้อหาจะเปลี่ยน
 *   node chatbot/vectors.mjs   สร้าง kb.json + vectors.json สำหรับ deploy (ใช้คีย์ Gemini ราว 0.01 ดอลลาร์)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const textOf = (c) => c.title + '\n' + c.text;

export async function loadVectors(kb, provider, kind = 'gemini') {
  const texts = kb.map(textOf);
  const cache = here('results/vectors-' + kind + '-' + createHash('sha256').update(texts.join('\0')).digest('hex').slice(0, 12) + '.json');
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'));
  const vectors = [];
  for (let i = 0; i < texts.length; i += 20) vectors.push(...await provider.embed(texts.slice(i, i + 20)));
  if (vectors.length !== texts.length) throw new Error('จำนวนเวกเตอร์ไม่ครบ');
  // ความยาว 1 และทศนิยม 4 ตำแหน่ง: ไฟล์เล็กลงโดยลำดับผลค้นไม่เปลี่ยน
  const out = vectors.map((v) => { const n = Math.hypot(...v) || 1; return v.map((x) => Math.round(x / n * 1e4) / 1e4); });
  mkdirSync(here('results'), { recursive: true });
  writeFileSync(cache, JSON.stringify(out));
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { buildKb } = await import('./build-kb.mjs');
  const { gemini } = await import('./providers.mjs');
  process.loadEnvFile(here('.env'));
  const kb = buildKb(), vectors = await loadVectors(kb, gemini({ key: process.env.GEMINI_API_KEY }));
  writeFileSync(here('kb.json'), JSON.stringify(kb));
  writeFileSync(here('vectors.json'), JSON.stringify(vectors));
  console.log('พร้อม deploy: ' + kb.length + ' ชิ้น');
}
