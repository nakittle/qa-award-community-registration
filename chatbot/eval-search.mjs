/** วัดว่าการค้นเจอชิ้นความรู้ที่ถูกต้องไหม · ไม่ใช้อินเทอร์เน็ต  (node chatbot/eval-search.mjs) */
import { readFileSync } from 'node:fs';
import { buildKb } from './build-kb.mjs';
import { buildIndex, search } from './search.mjs';

const file = process.argv[2] || 'questions.json';
const questions = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).filter((q) => q.source.length);
const index = buildIndex(buildKb());
const rank = questions.map((q) => search(index, q.q, 200).findIndex((r) => q.source.includes(r.chunk.id)) + 1);
for (const k of [1, 3, 6, 8]) {
  const hit = rank.filter((r) => r && r <= k).length;
  console.log('เจอใน ' + k + ' อันดับแรก: ' + hit + '/' + questions.length + ' (' + Math.round(hit * 100 / questions.length) + '%)');
}
questions.forEach((q, i) => {
  if (rank[i] && rank[i] <= 6) return;
  console.log('\nพลาด (อันดับ ' + (rank[i] || '-') + '): ' + q.q + '\n  ควรเจอ ' + q.source.join(', ') +
    '\n  ได้ ' + search(index, q.q, 6).map((r) => r.chunk.id).join(' | '));
});
