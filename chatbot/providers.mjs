/**
 * ตัวต่อกับผู้ให้บริการ AI · เปลี่ยนเจ้าได้โดยไม่แตะคลังความรู้ การค้น หรือหน้าแชต
 * รูปแบบคำสั่งตรวจกับเอกสารเมื่อ 25 ธ.ค. 2569 Gemini เรียกจริงแล้ว 26 ธ.ค. 2569 · Cloudflare ยังไม่เคยเรียกจริง
 *   Gemini: aistudio.google.com/docs/text-generation, /docs/thinking, /docs/embeddings
 *   Cloudflare: developers.cloudflare.com/workers-ai/get-started/rest-api/
 */
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/';
const MAX_OUTPUT = 2000; // รวมโทเคนที่ใช้คิดก่อนตอบด้วย

export class AiError extends Error {
  constructor(status, detail) {
    super('AI ตอบกลับ ' + status + (detail ? ': ' + detail : ''));
    this.status = status;
    this.quota = status === 429 || status === 402;
  }
}

async function post(fetcher, url, headers, body) {
  const res = await fetcher(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const text = await res.text();
  // ข้อความ error ของผู้ให้บริการอาจมีคำถามของผู้ใช้ปน จึงเก็บเฉพาะรหัสและชนิด
  if (!res.ok) {
    let kind = '';
    try { const e = JSON.parse(text); kind = String(e.error?.status || e.errors?.[0]?.code || ''); } catch { /* ไม่ใช่ JSON */ }
    throw new AiError(res.status, kind);
  }
  return JSON.parse(text);
}

function must(value, what) {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) {
    throw new AiError(502, 'ไม่มี' + what + 'ในคำตอบ');
  }
  return value;
}

export function gemini({ key, model = 'gemini-3.6-flash', level, fetcher = fetch }) {
  const headers = { 'x-goog-api-key': key };
  // เอกสารแต่ละชิ้นส่งมาเป็น "ชื่อเรื่อง\nเนื้อหา" · รูปแบบคำนำหน้าตามเอกสารของ gemini-embedding-2
  const embedText = (text, query) => {
    if (query) return 'task: search result | query: ' + text;
    const cut = text.indexOf('\n');
    return 'title: ' + (cut > 0 ? text.slice(0, cut) : 'none') + ' | text: ' + text.slice(cut + 1);
  };
  const thinking = level || (/flash-lite|3\.6-flash/.test(model) ? 'minimal' : 'low'); // 3.7 และ 3.8 ไม่รับ minimal (ลองจริง 27 ธ.ค. 2569)
  return {
    name: 'gemini:' + model + ':' + thinking,
    async answer(system, input) {
      const out = await post(fetcher, GEMINI + 'interactions', { ...headers, 'Api-Revision': '2026-05-20' }, {
        // ค่าเริ่มต้นของ Google เก็บบทสนทนาไว้ 55 วัน และรอเก็บเสร็จก่อนส่งคำตอบ (ช้าลงราว 2–3 วินาที)
        store: false,
        model, system_instruction: system, input,
        generation_config: { max_output_tokens: MAX_OUTPUT, thinking_level: thinking },
      });
      const text = (out.steps || []).filter((s) => s.type === 'model_output')
        .flatMap((s) => s.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
      if (out.status === 'incomplete') throw new AiError(502, 'คำตอบถูกตัดกลางทาง'); // คำตอบครึ่งเดียวอาจพลิกความหมาย
      return { text: must(text.trim(), 'ข้อความ'), input: out.usage?.total_input_tokens, output: (out.usage?.total_output_tokens || 0) + (out.usage?.total_thought_tokens || 0) };
    },
    async embed(texts, query = false) {
      const out = await post(fetcher, GEMINI + 'models/gemini-embedding-2:batchEmbedContents', headers, {
        requests: texts.map((t) => ({ model: 'models/gemini-embedding-2', content: { parts: [{ text: embedText(t, query) }] }, output_dimensionality: 768 })),
      });
      return must(out.embeddings, 'เวกเตอร์').map((e) => e.values);
    },
  };
}

export function cloudflare({ account, token, model = '@cf/google/gemma-4-26b-a4b-it', fetcher = fetch }) {
  const run = async (name, body) => {
    const out = await post(fetcher, 'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/run/' + name, { Authorization: 'Bearer ' + token }, body);
    return out.result || out;
  };
  return cloudflareWith(run, model);
}

/** ใน Worker ใช้ env.AI.run ได้โดยไม่ต้องมี token */
export const cloudflareBinding = (ai, model) => cloudflareWith((name, body) => ai.run(name, body), model || '@cf/google/gemma-4-26b-a4b-it');

function cloudflareWith(run, model) {
  return {
    name: 'cloudflare:' + model,
    async answer(system, input) {
      const out = await run(model, {
        messages: [{ role: 'system', content: system }, { role: 'user', content: input }],
        max_completion_tokens: MAX_OUTPUT, temperature: 0.1, chat_template_kwargs: { enable_thinking: false },
      });
      if (out.choices?.[0]?.finish_reason === 'length') throw new AiError(502, 'คำตอบถูกตัดกลางทาง');
      const text = out.choices?.[0]?.message?.content ?? out.response;
      return { text: must(String(text || '').trim(), 'ข้อความ'), input: out.usage?.prompt_tokens, output: out.usage?.completion_tokens };
    },
    async embed(texts) {
      const out = await run('@cf/baai/bge-m3', { text: texts });
      return must(out.data, 'เวกเตอร์');
    },
  };
}
