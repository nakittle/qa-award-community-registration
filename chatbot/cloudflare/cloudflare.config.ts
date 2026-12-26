import { bindings, defineConfig } from 'cf/config';

// บริการตอบแชตบน Cloudflare (แผนฟรี) · วิธีใช้อยู่ใน docs/แผน Chatbot หน้าแรก (RAG).md
export default defineConfig({
  worker: {
    name: 'qa-award-chat',
    entrypoint: '../worker.mjs',
    compatibilityDate: '2026-12-26',
    workersDev: true,
    previewUrls: false,
    // เก็บเฉพาะผลรวมที่ worker.mjs พิมพ์เอง ไม่เก็บรายละเอียดคำขอ เพราะมี IP และที่มาของผู้ถาม
    observability: { logs: { enabled: true, invocationLogs: false }, traces: { enabled: false } },
    env: {
      GEMINI_API_KEY: bindings.secret(), // ใส่ในหน้าเว็บ Cloudflare เท่านั้น ห้ามเขียนในไฟล์นี้
      // คนละเพดาน: ต่อเครือข่าย 10 ครั้งต่อนาที และรวมทุกคน 60 ครั้งต่อนาที กันคนนอกยิงคำถามจนเสียเงิน
      PER_PERSON: bindings.rateLimit({ namespace: '2570001', simple: { limit: 10, period: 60 } }),
      EVERYONE: bindings.rateLimit({ namespace: '2570002', simple: { limit: 60, period: 60 } }),
    },
  },
});
