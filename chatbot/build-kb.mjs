/**
 * สร้างคลังความรู้ของ chatbot → chatbot/kb.json  (node chatbot/build-kb.mjs)
 * ทุกแหล่งอยู่ใน docs/ และเผยแพร่ได้: docs/criteria (เกณฑ์ 4 ประเภท) · docs/Flow ผู้สมัคร.md (ตัดเรื่องหลังบ้าน) · docs/Chatbot/ (คู่มือตอบผู้สมัคร)
 * ห้ามเพิ่มเอกสารเจ้าหน้าที่ บันทึกการตัดสินใจ หรือข้อมูลจาก Sheet/Drive ของผู้สมัคร
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');

export const AWARD_FILES = [
  ['A', 'docs/criteria/1-establishment-health-products.md'],
  ['B', 'docs/criteria/2-establishment-best.md'],
  ['P', 'docs/criteria/3-product-promotion.md'],
  ['E', 'docs/criteria/4-product-export.md'],
];

export function cleanMarkdown(md) {
  return md
    .replace(/^>.*$/gm, '') // หมายเหตุของผู้จัดทำเอกสาร ไม่ใช่เนื้อหาเกณฑ์
    .replace(/\[\[[^\]]*?\\?\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/<br\s*\/?>/g, ' ').replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\*\*/g, '').replace(/\\([*.|])/g, '$1')
    .replace(/^\|[\s:|-]+\|$/gm, '')
    .replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

export function awardsFromCode() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(read('src/Criteria.gs'), ctx);
  return Object.fromEntries(Object.values(ctx.QA_AWARDS).map((a) => [a.code, a]));
}

/** เงื่อนไขของช่องแนบ: บังคับเสมอ / เฉพาะบางผลิตภัณฑ์ / เมื่อเลือกตัวเลือกที่มีคะแนน */
function fileNote(f) {
  const notes = [f.hiddenFor ? 'บังคับ' + f.hint : f.rank > 1 ? 'บังคับเมื่อกรอกผลิตภัณฑ์อันดับ ' + f.rank
    : f.required ? 'บังคับ' : 'บังคับเมื่อเลือกตัวเลือกที่มีคะแนน'];
  if (f.image) notes.push(f.ai ? 'เฉพาะไฟล์ JPG/PNG/AI' : 'เฉพาะรูปภาพ JPG/PNG');
  return ' (' + notes.join(' · ') + ')';
}

/** สิ่งที่ใบสมัครจริงบอกในข้อนั้น: คำชี้แจง ข้อที่ต้องตอบ และไฟล์แนบ */
function formLines(item) {
  const files = (item.files || []).filter((f) => !f.retired), out = [];
  if (item.desc) out.push('คำชี้แจงในใบสมัคร: ' + item.desc);
  if (item.requireAnswer) out.push('ต้องตอบข้อนี้ก่อนจึงส่งใบสมัครได้');
  if (files.length) out.push('ไฟล์แนบในใบสมัคร: ' + files.map((f) => f.label + fileNote(f)).join(', '));
  return out.map((l) => '\n' + l).join('');
}

/** รายการไฟล์บังคับทั้งหมดของรางวัล ("สมัครรางวัล E ใช้เอกสารอะไร") · ไฟล์ชื่อเดียวกันหลายข้อรวมเป็นบรรทัดเดียว */
function filesChunk(award, name) {
  const lines = new Map();
  const add = (f, no) => {
    if (f.retired || !f.required) return;
    const key = f.label + fileNote(f).replace('(บังคับ · ', '(').replace(' (บังคับ)', '').replace('(บังคับ', '(');
    lines.set(key, [...(lines.get(key) || []), ...(no ? [no] : [])]);
  };
  award.sections.forEach((s) => s.items.forEach((i) => (i.files || []).forEach((f) => add(f, i.id))));
  (award.photos || []).forEach((f) => add(f));
  return { id: award.code + '-files', award: award.code, title: name + ' เอกสารบังคับที่ต้องแนบทั้งหมด',
    keywords: 'ใช้เอกสารอะไรบ้าง เตรียมเอกสารอะไร เอกสารที่ควรเตรียม ต้องแนบอะไรบ้าง รายการเอกสาร หลักฐานที่ต้องใช้ ไฟล์แนบ',
    text: 'รายการบังคับของรางวัล ' + award.code + ' ขาดรายการใดส่งใบสมัครไม่ได้\n' + [...lines].map(([l, nos]) => '- ' + l + (nos.length ? ' ข้อ ' + nos.join(', ') : '')).join('\n') +
      '\nข้อที่ให้คะแนนข้ออื่น แนบหลักฐานเฉพาะข้อที่เลือกตัวเลือกที่มีคะแนน · ข้อประวัติการดำเนินคดีไม่ต้องแนบเอกสาร' };
}

/**
 * จุดที่เอกสารเกณฑ์พิมพ์ไม่ตรงกับที่ใช้จริง และเจ้าของระบบยืนยันแล้ว · แก้เฉพาะข้อความที่บอตอ่าน ไม่แก้เอกสารทางการ
 * เอกสารออกฉบับแก้ไขแล้วไม่พบข้อความเดิม = โยน error ให้มาลบรายการนั้นออก
 */
const CONFIRMED = {
  'A-3.2': ['เฉลี่ยมากกว่า 3 หัวข้อ', 'เฉลี่ยตั้งแต่ 3 หัวข้อขึ้นไป'], // 26 ธ.ค. 2569: 3 หัวข้อพอดีได้ 1 คะแนน ตรงกับใบสมัคร
};

function confirmed(chunk) {
  const fix = CONFIRMED[chunk.id];
  if (!fix) return chunk;
  if (!chunk.text.includes(fix[0])) throw new Error('เอกสารเกณฑ์ ' + chunk.id + ' เปลี่ยนแล้ว ตรวจรายการ CONFIRMED ใน build-kb.mjs');
  return { ...chunk, text: chunk.text.replaceAll(fix[0], fix[1]) };
}

export function criteriaChunks() {
  const awards = awardsFromCode(), out = [];
  for (const [code, path] of AWARD_FILES) {
    const award = awards[code], name = 'รางวัล ' + code + ' ' + award.short;
    out.push(filesChunk(award, name));
    const items = Object.fromEntries(award.sections.flatMap((s) => s.items).map((i) => [i.id, i]));
    for (const part of read(path).split(/^(?=#{2,4} )/m)) {
      const head = part.match(/^#{2,4} (.*)\n/);
      if (!head) continue;
      const title = cleanMarkdown(head[1]), body = cleanMarkdown(part.slice(head[0].length));
      const no = title.match(/^(\d+(?:\.\d+)?)\.? /);
      if (title === 'สรุปคะแนน') {
        out.push({ id: code + '-summary', award: code, title: name + ' สรุปคะแนนทุกข้อ', keywords: 'คะแนนเต็ม กี่คะแนน มีกี่ข้อ เกณฑ์ทั้งหมด', text: body });
      } else if (no && items[no[1]]) {
        out.push({ id: code + '-' + no[1], award: code, item: no[1], title: name + ' ข้อ ' + title, text: body + formLines(items[no[1]]) });
      }
    }
  }
  return out.map(confirmed);
}

/** ไฟล์ทุกไฟล์ใน docs/Chatbot/ · หัวข้อ ## ละ 1 ชิ้น · วางไฟล์ใหม่ในโฟลเดอร์นี้แล้วบอตใช้ได้เลย */
export function guideChunks() {
  return readdirSync(new URL('docs/Chatbot/', root)).filter((f) => f.endsWith('.md')).sort()
    .flatMap((f) => read('docs/Chatbot/' + encodeURIComponent(f)).split(/^(?=## )/m).slice(1)).map((part) => {
      const lines = part.trim().split('\n');
      const pick = (label) => (lines.find((l) => l.startsWith(label)) || '').slice(label.length).trim();
      const title = lines[0].slice(3).trim();
      const chunk = { id: 'guide:' + title, title, keywords: pick('คำค้น:') };
      const link = pick('ลิงก์:');
      if (link) chunk.link = link;
      chunk.text = lines.slice(1).filter((l) => !/^(คำค้น|ลิงก์):/.test(l)).join('\n').trim();
      return chunk;
    });
}

// Flow ผู้สมัคร เขียนให้ทีมงานอ่าน · หัวข้อที่พูดถึงหลังบ้านไม่ใช้ทั้งหัวข้อ เพราะตัดทีละบรรทัดแล้วเหลือข้อมูลครึ่งเดียว
// ข้อเท็จจริงของหัวข้อที่ไม่ใช้อยู่ใน docs/Chatbot/คู่มือตอบผู้สมัคร.md แล้ว
const FLOW_SKIP = /^(ภาพรวม|อ้างอิงโค้ด)/;
const FLOW_INTERNAL = /sampleContact|แท็บ|Google Sheet|Drive|ผู้ดูแล|กรรมการ|เจ้าหน้าที่เป็นคน|เปิดเฉพาะเจ้าหน้าที่|เซิร์ฟเวอร์|HTML|สำเนา|ลิงก์จริง|เลยกำหนดในอีเมล|ควรแนะนำผู้สมัคร|KBS-|\[\[|`[a-z]/;

export function flowChunks() {
  const out = [];
  let parent = '';
  for (const part of read('docs/' + encodeURIComponent('Flow ผู้สมัคร.md')).replace(/```[\s\S]*?```\n?/g, '').split(/^(?=#{2,3} )/m).slice(1)) {
    const head = part.match(/^(#{2,3}) (.*)\n/), title = head[2].trim();
    if (head[1] === '##') parent = title;
    // "ระบบทำเอง" เป็นย่อหน้าท้ายหัวข้อ (และรายการใต้ย่อหน้านั้น) ตัดออกได้โดยเนื้อหาที่เหลือยังครบ
    const body = part.slice(head[0].length).replace(/^\*\*ระบบทำเอง[^\n]*\n(?:\s*\n?- [^\n]*\n)*/gm, '');
    if (FLOW_SKIP.test(parent) || FLOW_INTERNAL.test(body)) continue;
    const text = cleanMarkdown(body);
    if (text.length > 60) out.push({ id: 'flow:' + title, title: 'ขั้นตอนผู้สมัคร: ' + (head[1] === '###' ? parent + ' · ' : '') + title, text });
  }
  return out;
}

export const buildKb = () => [...guideChunks(), ...flowChunks(), ...criteriaChunks()];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const kb = buildKb();
  writeFileSync(fileURLToPath(new URL('chatbot/kb.json', root)), JSON.stringify(kb, null, 1) + '\n');
  const chars = kb.map((c) => c.text.length);
  console.log(kb.length + ' ชิ้น · รวม ' + chars.reduce((a, b) => a + b, 0) + ' ตัวอักษร · ยาวสุด ' + Math.max(...chars) +
    ' (' + kb[chars.indexOf(Math.max(...chars))].id + ')');
}
