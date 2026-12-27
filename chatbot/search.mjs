/**
 * ค้นชิ้นความรู้ด้วยคำที่ตรงกัน (BM25 บนตัวอักษรไทย 3 ตัวติดกัน) — ไม่ใช้อินเทอร์เน็ต ไม่ใช้โควตา AI
 * ภาษาไทยไม่เว้นวรรคระหว่างคำ จึงตัดเป็นช่วง 3 ตัวอักษรแทนการตัดคำ · อังกฤษ/ตัวเลขใช้ทั้งคำ
 * ไฟล์นี้ใช้ได้ทั้งใน Node และ Cloudflare Worker
 */
const K1 = 1.2, B = 0.6, SEARCH_WEIGHT = 2;

export function normalize(text) {
  return String(text).normalize('NFC').toLowerCase()
    .replace(/ํา/g, 'ำ').replace(/เเ/g, 'แ')
    .replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50))
    .replace(/ฯ|ๆ/g, ' ');
}

/** คำพูดทั่วไป → คำที่ใช้ในเอกสารทางการ (เติมต่อท้ายคำถาม ไม่แทนที่) */
const SPOKEN = [
  [/แล[็]?[บป]|\blab\b/, 'ห้องปฏิบัติการ ผลวิเคราะห์'],
  [/gmp|ตรวจโรงงาน|ตรวจสถานที่/, 'ผลการตรวจประเมินสถานที่ผลิต'],
  [/ต่างประเทศ|เมืองนอก|export/, 'ส่งออก ต่างประเทศ'],
  [/เปิดกิจการ|เปิดร้าน|เพิ่งเปิด|เพิ่งเริ่ม|ก่อตั้ง/, 'ระยะเวลาของการประกอบการ ติดต่อกันอย่างน้อย 2 ปี'],
  [/โดนจับ|โดนปรับ|โดนคดี|โดนฟ้อง|โดนดำเนินคดี|เคยผิด/, 'ถูกดำเนินคดี คดีสิ้นสุด'],
  [/สินค้า|ของตัวอย่าง/, 'ผลิตภัณฑ์'],
  [/รูป/, 'ภาพ'],
  [/เอกสาร.{0,15}(อะไร|ไร|บ้าง|ต่างกัน)|(เตรียม|ใช้|ใช)เอกสาร/, 'รายการบังคับ เอกสารบังคับที่ต้องแนบทั้งหมด'],
  [/เสียตัง|เสียเงิน|กี่บาท/, 'ค่าใช้จ่าย'],
  [/อั[พป]โหลด|ใส่ไฟล์/, 'แนบไฟล์'],
  [/สาธารณสุขจังหวัด|สสจ/, 'ต้องแจ้ง สสจ. สำนักงานสาธารณสุขจังหวัด หนังสือยืนยันประวัติคดี'],
  [/ทั้ง.{2,40}และ|ทั้งคู่|ทั้งสอง|หลายราง|หลายประเภท|มากกว่า (1|หนึ่ง)/, 'หลายประเภท แยกใบสมัคร จำนวนใบสมัคร'],
  [/csr|ช่วยเหลือสังคม|ตอบแทนสังคม/, 'กิจกรรมความรับผิดชอบต่อสังคม'],
  [/กี่ใบ|ลงอันไหน|ลงอะไรดี|สมัครอันไหน/, 'จำนวนใบสมัคร แยกใบสมัคร ประเภทรางวัล เลือกประเภท'],
  [/qa\d\d-[abpe]-\d+|ถึงไหนแล้ว/, 'สถานะใบสมัคร ใบสมัครของฉัน'],
];
/** คำลงท้ายและคำถามที่ไม่ช่วยค้น */
const FILLER = /ได้หรือเปล่า|หรือเปล่า|หรือไม่|รึเปล่า|ได้ไหม|ได้มั้ย|ได้มั๊ย|ได้ป่าว|ไหมคะ|ไหมครับ|ไหม|มั้ย|มั๊ย|หน่อย|นะคะ|นะครับ|ครับ|ค่ะ|คะ|จ้า|ยังไงดี|ทำไงดี|ยังไง|อย่างไร|ช่วย|อยากทราบ|ขอถาม|สอบถาม/g;

export function expand(question) {
  const q = normalize(question);
  return q.replace(FILLER, ' ') + ' ' + SPOKEN.filter(([re]) => re.test(q)).map(([, add]) => add).join(' ');
}

export function tokens(text) {
  const out = [], s = normalize(text);
  for (const run of s.match(/[\u0e00-\u0e7f]+|[a-z]+(?:[-.][a-z0-9]+)*|\d+(?:[.,]\d+)*/g) || []) {
    if (!/[\u0e00-\u0e7f]/.test(run)) { out.push(run); continue; }
    if (run.length <= 3) out.push(run);
    for (let i = 0; i + 3 <= run.length; i++) out.push(run.slice(i, i + 3));
  }
  return out;
}

export function buildIndex(chunks) {
  const found = new Map(); // คำ → [ลำดับชิ้น, จำนวน, ...] ค้นเฉพาะชิ้นที่มีคำนั้น ไม่ต้องไล่ทุกชิ้น
  const lens = chunks.map((c, i) => {
    const tf = new Map();
    const add = (text, w) => { for (const t of tokens(text)) tf.set(t, (tf.get(t) || 0) + w); };
    add(c.title, SEARCH_WEIGHT);
    add(c.keywords || '', SEARCH_WEIGHT);
    add(c.text, 1);
    let len = 0;
    for (const [t, n] of tf) { len += n; if (found.has(t)) found.get(t).push(i, n); else found.set(t, [i, n]); }
    return len;
  });
  const avg = lens.reduce((n, x) => n + x, 0) / (lens.length || 1);
  // ส่วนที่คงที่ของสูตร BM25 และคำในชื่อข้อ คิดครั้งเดียวตอนเริ่ม · Cloudflare ฟรีให้เวลาประมวลผลคำถามละ 10 ms
  return { chunks, found, norm: lens.map((len) => K1 * (1 - B + B * len / avg)), names: new Map(chunks.filter((c) => c.item).map((c) => [c, words(c)])) };
}

/** รางวัลที่ผู้ถามเอ่ยถึง ['A','B','P','E'] · ไม่เอ่ย = [] */
export function awardsIn(question) {
  const q = normalize(question), hit = new Set();
  for (const m of q.matchAll(/(?:รางวัล|ประเภท|แบบ|กลุ่ม|ของ|แล้ว|ส่วน|กับ|และ|หรือ)\s*([abpe])(?![a-z0-9])/g)) hit.add(m[1].toUpperCase());
  if (hit.size) return [...hit]; // บอกตัวอักษรแล้ว ไม่ต้องเดาจากคำอื่น ("รางวัล B ส่งออก 4 ประเทศ" ไม่ได้ถามถึง E)
  if (/best of|เบสท์|เบสต์/.test(q)) hit.add('B');
  // "ประจำปี 2570" อยู่ในชื่อโครงการ ไม่ได้แปลว่ารางวัล A
  if (/ประจำปี(?!\s*(?:พ\.?\s*ศ\.?\s*)?25)/.test(q)) hit.add('A');
  if (/(?:รางวัล|ประเภท).{0,30}(?:ส่งเสริมเศรษฐกิจ|เศรษฐกิจฐานราก)/.test(q)) hit.add('P');
  if (/ส่งออก/.test(q)) hit.add('E');
  if (/ผลิตภัณฑ์ดีเด่น/.test(q) && !hit.has('P') && !hit.has('E')) { hit.add('P'); hit.add('E'); }
  return [...hit];
}

const words = (c) => new Set(tokens(c.title.replace(/^รางวัล .*? ข้อ [\d.]+ /, '').replace(/\(.*?\)/g, '')));
/** ข้อเดียวกันของอีกรางวัล (ชื่อข้อคล้ายกันอย่างน้อย 45%) เช่น A 4.7 กับ B 9 เรื่องความรับผิดชอบต่อสังคม · ไม่มี = undefined */
export function counterpart(index, chunk, award) {
  const mine = index.names.get(chunk) || words(chunk);
  let best, top = 0.45;
  for (const c of index.chunks) {
    if (c.award !== award || !c.item) continue;
    const other = index.names.get(c), same = [...mine].filter((t) => other.has(t)).length, score = same / Math.min(mine.size, other.size);
    if (score > top) { top = score; best = c; }
  }
  return best;
}

export function search(index, question, limit = 6) {
  const { chunks, found, norm } = index, N = chunks.length, scores = new Float64Array(N);
  const q = new Set(tokens(expand(question))), wanted = awardsIn(question);
  const item = normalize(question).match(/ข้อ\s*(\d+(?:\.\d+)?)/);
  for (const t of q) {
    const list = found.get(t);
    if (!list) continue;
    const n = list.length / 2, idf = Math.log(1 + (N - n + 0.5) / (n + 0.5)) * (K1 + 1);
    for (let k = 0; k < list.length; k += 2) scores[list[k]] += idf * list[k + 1] / (list[k + 1] + norm[list[k]]);
  }
  return chunks.map((c, i) => {
    let score = scores[i];
    if (wanted.length && c.award) score *= wanted.includes(c.award) ? 1.5 : 0.5;
    if (item && c.item === item[1]) score = score * 2 + 5;
    return { chunk: c, score };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}
