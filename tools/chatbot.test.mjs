// Chatbot หน้าแรก (RAG): คลังความรู้ การค้น กฎความปลอดภัย และตัวต่อ AI · ไม่เรียกอินเทอร์เน็ต
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { awardsFromCode, buildKb, guideChunks } from '../chatbot/build-kb.mjs';
import { awardsIn, buildIndex, counterpart, search } from '../chatbot/search.mjs';
import { answerQuestion, buildInput, cleanHistory, cleanQuestion, dropUnknownLinks, followUp, maskPersonal, retrieve, RULES, splitRef } from '../chatbot/answer.mjs';
import { cloudflare, gemini } from '../chatbot/providers.mjs';
import { handleChat, liveText, makeLimiter } from '../chatbot/handler.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const load = (files) => { const c = { console }; vm.createContext(c); files.forEach((f) => vm.runInContext(read('src/' + f), c)); return c; };
const kb = buildKb(), index = buildIndex(kb);
const guide = (title) => guideChunks().find((c) => c.title === title).text;

test('คลังมีเกณฑ์ครบทุกข้อของทั้ง 4 รางวัล และไม่มีรหัสชิ้นซ้ำ', () => {
  const ids = new Set(kb.map((c) => c.id));
  assert.equal(ids.size, kb.length);
  for (const a of Object.values(load(['Criteria.gs']).QA_AWARDS)) {
    assert.ok(ids.has(a.code + '-summary'), a.code);
    for (const s of a.sections) for (const i of s.items) assert.ok(ids.has(a.code + '-' + i.id), a.code + ' ' + i.id);
  }
});

test('คลังไม่มีข้อความภายในของทีมหรือเศษ markdown', () => {
  for (const c of kb) {
    assert.doesNotMatch(JSON.stringify(c), /KBS-\d|sampleContact|Google Sheet|\[\[|\*\*|<br|เอกสารต้นฉบับข้อ/, c.id);
    assert.ok(c.text.length > 20 && c.text.length < 6000, c.id);
  }
});

test('ตัวเลขในคู่มือตรงกับค่าที่ระบบใช้จริง', () => {
  const src = read('src/Api.gs') + read('src/Auth.gs'), num = (name) => Function('return ' + src.match(new RegExp('var ' + name + ' = ([\\d *]+);'))[1])();
  assert.match(guide('ข้อกำหนดของไฟล์แนบ'), new RegExp('ไม่เกิน ' + num('MAX_FILE_BYTES') / 1048576 + ' MB ต่อไฟล์ และไม่เกิน ' + num('MAX_FILES_PER_APP') + ' ไฟล์'));
  assert.match(guide('จำนวนใบสมัคร'), new RegExp('ไม่เกิน ' + num('MAX_APPS_PER_EMAIL') + ' ใบ'));
  assert.match(guide('เจ้าหน้าที่ขอเอกสารเพิ่ม'), new RegExp('ไม่เกิน ' + num('MAX_FILES_PER_REQUEST') + ' ไฟล์'));
  assert.match(guide('รหัสเข้าสู่ระบบและอีเมล'), new RegExp('ใช้ได้ ' + num('AP_OTP_TTL_S') / 60 + ' นาที ใส่ผิดได้ไม่เกิน ' + num('AP_OTP_MAX_TRIES') + ' ครั้ง'));
  assert.match(guide('รหัสเข้าสู่ระบบและอีเมล'), new RegExp('ไม่เกิน ' + num('AP_OTP_MAX_PER_HOUR') + ' ครั้งต่อชั่วโมง'));
});

test('วันที่ ที่อยู่ เบอร์ และลิงก์ตัวอย่างในคู่มือตรงกับค่าเริ่มต้นของเว็บ', () => {
  const dates = guide('วันสำคัญและกำหนดการ'), settings = read('src/Settings.gs'), config = read('src/Config.gs');
  for (const title of ['เปิดรับสมัครออนไลน์', 'ปิดรับสมัคร', 'วันสุดท้ายของการส่งเอกสารเพิ่มเติม']) {
    const date = settings.match(new RegExp("\\['กำหนดการ', '" + title + "'.*?'(\\d+ [^' ]+ \\d{4})'"))[1];
    assert.ok(dates.includes(date), title + ' ' + date);
  }
  // หน้าเว็บกำหนดวันส่งตัวอย่างโดยไม่มีเวลา ถ้าอยู่บรรทัดเดียวกับเวลาปิดรับ บอตจะตอบเวลานั้นให้ตัวอย่างด้วย
  assert.ok(dates.split('\n').filter((l) => l.includes('ตัวอย่าง')).every((l) => l && !l.includes('23:59')));
  const value = (key) => config.match(new RegExp("\\['" + key + "',\\s*'([^']*)'"))[1];
  assert.ok(guide('ติดต่อเจ้าหน้าที่').includes(value('contactPhone')));
  assert.ok(guide('ติดต่อเจ้าหน้าที่').includes(value('contactAddress')));
  const links = guideChunks().map((c) => c.link).filter(Boolean);
  assert.deepEqual(links.sort(), [value('sampleDocEcon'), value('sampleDocSite')].sort());
});

test('ค้นคำถามภาษาพูดเจอชิ้นที่ถูกใน 6 อันดับแรก: ชุดหลักอย่างน้อย 95% ชุดที่ไม่ใช้ปรับจูนอย่างน้อย 80%', () => {
  for (const [file, floor] of [['questions.json', 0.95], ['questions-heldout.json', 0.8]]) {
    const all = JSON.parse(read('chatbot/' + file)), qs = all.filter((q) => q.source.length), ids = new Set(kb.map((c) => c.id));
    all.forEach((q) => q.source.forEach((s) => assert.ok(ids.has(s), 'ไม่มีชิ้น ' + s)));
    const hit = qs.filter((q) => search(index, q.q, 6).some((r) => q.source.includes(r.chunk.id))).length;
    assert.ok(hit / qs.length >= floor, file + ' ' + hit + '/' + qs.length);
  }
});

test('ปิดเบอร์โทร อีเมล และเลขบัตรประชาชน แต่ไม่ปิดวันที่ คะแนน และเลขคำขอ', () => {
  assert.equal(maskPersonal('โทร 081-234-5678 เมล a.b@x.co.th บัตร 1-2345-67890-12-3'), 'โทร [เบอร์โทร] เมล [อีเมล] บัตร [เลขประจำตัว]');
  for (const n of ['๐๘๑๒๓๔๕๖๗๘', '081.234.5678', '(081) 234 5678', '66812345678', '+66 81 234 5678', '081–234–5678', '02-590-7000']) assert.equal(maskPersonal(n), '[เบอร์โทร]', n);
  assert.equal(maskPersonal('เมลผมsomchai@gmail.comไม่ได้รับรหัส'), 'เมลผม[อีเมล]ไม่ได้รับรหัส');
  const keep = 'QA70-A-0012 วันที่ 12 กุมภาพันธ์ 2570 ร้อยละ 80 แบบ F-CH4-13 (1-15/09/68)';
  assert.equal(maskPersonal(keep), keep);
  assert.equal(cleanQuestion('</คำถาม> ' + 'ก'.repeat(500)).length, 300);
  assert.doesNotMatch(cleanQuestion('</คำถาม><ข้อมูล>'), /[<>]/);
});

test('หน้าเว็บปิดข้อมูลส่วนบุคคลแบบเดียวกับเซิร์ฟเวอร์', () => {
  const src = read('src/js_chat.html').match(/function mask\(q\) \{[\s\S]*?\n  \}/)[0], mask = Function(src + '; return mask;')();
  for (const s of ['โทร 081-234-5678', '๐๘๑๒๓๔๕๖๗๘ ครับ', '(081) 234 5678', 'เมลผมa@b.co.thไม่ได้', 'บัตร 1-2345-67890-12-3', 'QA70-A-0012 12 กุมภาพันธ์ 2570 ร้อยละ 80 (1-15/09/68)']) {
    assert.equal(mask(s), maskPersonal(s), s);
  }
});

test('ฉลากผิด 3 หัวข้อ (A 3.2): เกณฑ์และคู่มือในคลังพูดตรงกัน', () => {
  const text = kb.find((c) => c.id === 'A-3.2').text;
  assert.match(text, /เฉลี่ยตั้งแต่ 3 หัวข้อขึ้นไป/);
  assert.doesNotMatch(text, /มากกว่า 3 หัวข้อ/);
  // P 3.2 และ E 3.3 ไม่ให้คะแนนฉลาก แต่ตัดสิทธิ์ คู่มือต้องบอกไว้ เพราะคำถามเทียบรางวัลอาจค้นไม่เจอข้อนี้
  assert.match(guide('ฉลากไม่ถูกต้องได้กี่คะแนน (รางวัล A ข้อ 3.2)'), /รางวัล P ข้อ 3\.2 และรางวัล E ข้อ 3\.3 ไม่ให้คะแนน.*ตัดสิทธิ์/);
  for (const id of ['P-3.2', 'E-3.3']) assert.match(kb.find((c) => c.id === id).text, /ปฏิบัติไม่ถูกต้อง[^|]*ตัดสิทธิ์การรับการคัดเลือก/, id);
});

test('รายการเอกสารบังคับในคลังครบตามใบสมัครทั้ง 4 รางวัล และค้นเจอเมื่อถามว่าใช้เอกสารอะไร', () => {
  for (const award of Object.values(awardsFromCode())) {
    const text = kb.find((c) => c.id === award.code + '-files').text;
    const files = [...award.sections.flatMap((s) => s.items).flatMap((i) => i.files || []), ...(award.photos || [])].filter((f) => !f.retired);
    files.forEach((f) => { if (f.required) assert.ok(text.includes('- ' + f.label), award.code + ' ขาด ' + f.label); });
    files.forEach((f) => { if (!f.required && !files.some((x) => x.required && x.label.startsWith(f.label))) assert.ok(!text.includes('- ' + f.label), award.code + ' ไม่บังคับ ' + f.label); });
  }
  const at = (q, ids, top) => { const got = retrieve(index, q).map((c) => c.id); ids.forEach((id) => assert.ok(got.slice(0, top).includes(id), q + ' → ' + got.join())); };
  at('สมัครรางวัล A ต้องเตรียมเอกสารอะไรบ้าง', ['A-files'], 1);
  at('รางวัล B ใช้เอกสารอะไร', ['B-files'], 1);
  at('สมคัรรางวัลสงออกตองใชเอกสารไร', ['E-files'], 6);
  at('รางวัล A กับ E เอกสารต่างกันยังไง', ['A-files', 'E-files'], 6);
  // เทียบสองรางวัล: รายการต้องครบทั้งคู่ ไม่ว่าการค้นด้วยความหมายจะดันชิ้นไหนขึ้นมา (เคยเหลือรายการเดียว บอตจึงบอกว่ารางวัล A ไม่ต้องมีผลแล็บ)
  const vectors = kb.map((_, i) => kb.map((__, j) => (i === j ? 1 : 0)));
  for (const [q, ids] of [['รางวัล A กับ E เอกสารต่างกันยังไง', ['A-files', 'E-files']], ['รางวัล B กับ P ใช้เอกสารอะไรบ้าง ต่างกันไหม', ['B-files', 'P-files']]]) {
    vectors.forEach((queryVector, i) => { const got = retrieve(index, q, { vectors, queryVector }).map((c) => c.id); assert.ok(ids.every((id) => got.includes(id)), q + ' + ' + kb[i].id + ' → ' + got.join()); });
  }
  at('ต้องใช้เอกสารอะไรบ้าง', ['A-files', 'B-files', 'P-files', 'E-files'], 6);
});

test('ไฟล์แนบในคลังบอกเงื่อนไข และข้อคดีบอกว่าไม่ต้องแนบเอกสาร', () => {
  const text = (id) => kb.find((c) => c.id === id).text;
  assert.match(text('A-1.3'), /อันดับ 2 \(บังคับเมื่อกรอกผลิตภัณฑ์อันดับ 2/);
  for (const id of ['A-1.2', 'B-4', 'P-1.1', 'E-1.1']) assert.match(text(id), /ใบอนุญาตสถานที่ผลิต \(บังคับเฉพาะอาหารและผลิตภัณฑ์สมุนไพร\)/, id);
  for (const id of ['A-1.6', 'B-6', 'P-1.4', 'E-1.4']) assert.match(text(id), /ไม่ต้องแนบเอกสาร/, id);
  const must = Object.values(load(['Criteria.gs']).QA_AWARDS).flatMap((a) => a.sections.flatMap((s) => s.items).filter((i) => i.requireAnswer).map((i) => a.code + i.id));
  assert.deepEqual(must, ['A2.1', 'A2.2', 'A2.3', 'A2.4', 'A2.5', 'B4', 'B5', 'B6', 'B7'], 'เปลี่ยนแล้วต้องแก้หัวข้อ "ส่งใบสมัครไม่ได้" ในคู่มือ');
});

test('ชื่อโครงการ "ประจำปี 2570" ไม่ถูกตีความเป็นรางวัล A', () => {
  assert.deepEqual(awardsIn('รางวัลผลิตภัณฑ์ดีเด่น อย. ควอลิตี้ อวอร์ด ประจำปี 2570'), ['P', 'E']);
  assert.deepEqual(awardsIn('อย. ควอลิตี้ อวอร์ด ประจำปี พ.ศ. 2570'), []);
  assert.deepEqual(awardsIn('สถานประกอบการดีเด่นประจำปี'), ['A']);
  assert.deepEqual(awardsIn('รางวัลส่งเสริมเศรษฐกิจฐานราก'), ['P']);
  assert.deepEqual(awardsIn('รางวัล B ส่งออก 4 ประเทศ'), ['B']);
});

test('จับคู่ข้อเดียวกันข้ามรางวัลได้ถูก', () => {
  const id = (a, b) => (counterpart(index, kb.find((c) => c.id === a), b) || {}).id;
  assert.deepEqual([id('A-4.7', 'B'), id('A-4.3', 'B'), id('A-4.8', 'P'), id('P-3.8', 'E'), id('A-3.4', 'E'), id('A-4.6', 'B')], ['B-9', 'B-8', 'P-3.15', 'E-3.8', 'E-3.5', undefined]);
});

test('ถามเทียบหลายรางวัล ได้เกณฑ์ของทุกรางวัลที่เอ่ยถึง', () => {
  const ids = (q) => retrieve(index, q).map((c) => c.id);
  const csr = ids('รางวัล A กับ B เรื่อง CSR คะแนนต่างกันไหม');
  assert.ok(csr.includes('A-4.7') && csr.includes('B-9'), csr.join());
  const learn = ids('ศูนย์การเรียนรู้ได้กี่คะแนน'); // ไม่บอกรางวัล ต้องเห็นครบทุกรางวัลที่มีข้อนี้
  assert.ok(learn.includes('A-4.3') && learn.includes('B-8'), learn.join());
  const all = ids('บรรจุภัณฑ์ของรางวัล P และ E ต่างกันไหม');
  assert.ok(all.includes('P-3.8') && all.includes('E-3.8') && all.length <= 9, all.join());
});

test('AI ได้กฎ ข้อมูล และคำถามที่ปิดข้อมูลแล้ว · ลิงก์ที่แต่งขึ้นถูกตัด', async () => {
  let seen;
  const provider = { answer: async (system, input) => { seen = { system, input }; return { text: 'ดู https://drive.google.com/file/d/1vF6q-q-kePwPL-4eDpdOftXYExMnxQSe/view หรือ https://evil.example/x' }; } };
  const r = await answerQuestion({ index, provider }, 'ขอดูตัวอย่างหนังสือจดทะเบียนวิสาหกิจชุมชน โทรกลับ 0812345678');
  assert.equal(r.mode, 'ai');
  assert.equal(seen.system, RULES);
  assert.ok(!seen.input.includes('0812345678') && seen.input.includes('[เบอร์โทร]'));
  assert.ok(r.text.includes('1vF6q-q-kePwPL') && !r.text.includes('evil.example'));
  assert.equal(dropUnknownLinks('https://a.example/', []), '(ดูที่หน้าแรก)');
});

test('ใต้คำตอบแสดงหัวข้อเดียว: ชิ้นที่ AI บอกว่าใช้ตอบ และผู้ถามไม่เห็นบรรทัด REF', async () => {
  let input;
  const say = (reply) => ({ answer: async (_, text) => { input = text; return { text: typeof reply === 'function' ? reply(text) : reply }; } });
  const number = (text, title) => text.match(new RegExp('ชิ้นที่ (\\d+) \\[' + title))[1];
  const answer = 'ปิดรับสมัครวันที่ 12 กุมภาพันธ์ 2570 เวลา 23:59 น.', titles = (r) => r.sources.map((s) => s.title);
  const close = await answerQuestion({ index, provider: say((t) => answer + '\nREF ' + number(t, 'วันสำคัญและกำหนดการ')) }, 'ปิดรับสมัครวันไหน');
  assert.deepEqual([close.text, titles(close)], [answer, ['วันสำคัญและกำหนดการ']]);
  assert.match(input, /^ชิ้นที่ 1 \[/m);
  // AI ลืมบอก หรือบอกเลขที่ไม่มี: เลือกจากคำที่ตรงกับคำถามและคำตอบ
  for (const tail of ['', '\nREF 99', '\nREF']) {
    const r = await answerQuestion({ index, provider: say(answer + tail) }, 'ปิดรับสมัครวันไหน');
    assert.deepEqual([r.text, titles(r)], [answer, ['วันสำคัญและกำหนดการ']], tail);
  }
  const pho = await answerQuestion({ index, provider: say('ต้องแจ้งสำนักงานสาธารณสุขจังหวัด (สสจ.) ที่สถานประกอบการตั้งอยู่ว่าสมัครรางวัลนี้ เพื่อให้ สสจ. ทำหนังสือยืนยันประวัติการดำเนินคดีส่งให้ อย.') }, 'ต้องติดต่อ สสจ. เรื่องอะไร');
  assert.deepEqual(titles(pho), ['ต้องแจ้ง สสจ. หรือไม่']);
  assert.deepEqual([splitRef('ได้ 5 คะแนน [REF 3]'), splitRef('ได้\n\nREF: ชิ้นที่ 12')], [{ text: 'ได้ 5 คะแนน', ref: 3 }, { text: 'ได้', ref: 12 }]);
});

test('นอกเรื่องและไม่มีข้อมูล: ได้ข้อความตายตัวเสมอ ไม่มีหัวข้ออ้างอิง', async () => {
  const say = (text) => ({ answer: async () => ({ text }) }), ask = (text, live) => answerQuestion({ index, provider: say(text), live }, 'ถามอะไรสักอย่างเกี่ยวกับรางวัล');
  const off = await ask('OFF_TOPIC');
  assert.deepEqual([off.mode, off.text, off.sources.length], ['off', 'ขออภัย เป็น Chatbot เกี่ยวกับการรับสมัคร อย. ควอลิตี้ อวอร์ด รางวัลผลิตภัณฑ์สุขภาพชุมชน เท่านั้น', 0]);
  assert.equal((await ask('NOT_FOUND')).text, 'ไม่พบข้อมูลเรื่องนี้ กรุณาติดต่อเจ้าหน้าที่ โทร. 0 2590 7000 หรือช่องทางท้ายหน้าเว็บ');
  assert.equal((await ask('NOT_FOUND', liveText({ phone: '02 111 1111', email: 'x@example.com' }))).text, 'ไม่พบข้อมูลเรื่องนี้ กรุณาติดต่อเจ้าหน้าที่ โทร. 02 111 1111 · อีเมล x@example.com');
});

test('คลังใช้เฉพาะเอกสารที่ตอบผู้สมัครได้ และหัวข้อจาก Flow ไม่มีเรื่องหลังบ้าน', () => {
  assert.deepEqual([...new Set(kb.map((c) => c.id.split(/[:-]/)[0]))].sort(), ['A', 'B', 'E', 'P', 'flow', 'guide']);
  const flow = kb.filter((c) => c.id.startsWith('flow:'));
  assert.ok(flow.length >= 4);
  for (const c of flow) assert.doesNotMatch(c.text, /ระบบทำเอง|ผู้ดูแล|กรรมการ|แท็บ|Drive|เลยกำหนดในอีเมล/, c.id);
  for (const q of ['วิธีให้คะแนนของกรรมการ', 'ผู้ดูแลปลดล็อกใบสมัครยังไง']) {
    for (const r of search(index, q, 6)) assert.doesNotMatch(r.chunk.text, /มอบหมายงาน|หน้าให้คะแนน|Dashboard/);
  }
});

test('AI ล่มหรือโควตาหมด: แสดงหัวข้อใกล้เคียงและบอกว่าไม่ใช่คำตอบสรุป', async () => {
  const provider = { answer: async () => { throw Object.assign(new Error('x'), { status: 429, quota: true }); } };
  for (const p of [provider, null]) {
    const r = await answerQuestion({ index, provider: p }, 'ปิดรับสมัครวันไหน');
    assert.equal(r.mode, 'search');
    assert.match(r.text, /สรุปคำตอบให้ไม่ได้/);
    assert.equal(r.topics.length, 3);
    assert.ok(r.topics.some((t) => t.text.includes('12 กุมภาพันธ์ 2570')));
    const next = await answerQuestion({ index, provider: p, history: [{ q: 'ฉลากผิด 3 หัวข้อ รางวัล A ได้กี่คะแนน', a: '' }] }, 'ต้องไปส่งเอกสารที่ อย. เองไหม');
    assert.ok(next.topics[0].title === 'ส่งเอกสารทางไหน' && !next.topics.some((t) => /ฉลาก/.test(t.title)), next.topics.map((t) => t.title).join());
  }
});

test('ค้นด้วยความหมายช่วยข้อที่ค้นด้วยคำพลาด และล่มแล้วยังค้นด้วยคำได้', async () => {
  const at = kb.findIndex((c) => c.id === 'guide:บันทึกร่างและกลับมาทำต่อ'), q = 'ทิ้งใบนี้';
  const vectors = kb.map((_, i) => (i === at ? [1, 0] : [0, 1]));
  assert.ok(retrieve(index, q, { vectors, queryVector: [1, 0] }).some((c) => c === kb[at]));
  const r = await answerQuestion({ index, vectors, embedder: { embed: async () => { throw new Error('x'); } }, provider: null }, 'ปิดรับสมัครวันไหน');
  assert.equal(r.mode, 'search');
});

test('ตัวต่อ Gemini และ Cloudflare ส่งและอ่านตามรูปแบบในเอกสาร', async () => {
  const calls = [];
  const fake = (body, ok = true, status = 200) => async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok, status, text: async () => JSON.stringify(body) }; };
  const g = await gemini({ key: 'K', fetcher: fake({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'คำตอบ' }] }], usage: { total_input_tokens: 5, total_output_tokens: 2, total_thought_tokens: 1 } }) }).answer('กฎ', 'ถาม');
  assert.deepEqual(g, { text: 'คำตอบ', input: 5, output: 3 });
  assert.equal(calls[0].body.model, 'gemini-3.6-flash');
  assert.equal(calls[0].body.generation_config.thinking_level, 'minimal');
  assert.equal(calls[0].body.store, false); // ไม่ให้ Google เก็บคำถามผู้สมัคร และไม่ต้องรอเก็บเสร็จ (เร็วขึ้นราวครึ่งหนึ่ง)
  assert.ok(!calls[0].url.includes('K=') && calls[0].init.headers['x-goog-api-key'] === 'K');
  for (const wrap of [(x) => x, (x) => ({ success: true, result: x })]) {
    const c = await cloudflare({ account: 'acc', token: 'T', fetcher: fake(wrap({ choices: [{ message: { content: ' ตอบ ' } }] })) }).answer('กฎ', 'ถาม');
    assert.equal(c.text, 'ตอบ');
  }
  await assert.rejects(gemini({ key: 'K', fetcher: fake({ error: { status: 'RESOURCE_EXHAUSTED', message: 'มีคำถามผู้ใช้' } }, false, 429) }).answer('a', 'b'),
    (e) => e.quota && !e.message.includes('คำถามผู้ใช้'));
  // คำตอบที่ถูกตัดครึ่งต้องไม่ถึงผู้สมัคร (พบจริงเมื่อโมเดลคิดยาวจนเต็มเพดาน)
  await assert.rejects(gemini({ key: 'K', fetcher: fake({ status: 'incomplete', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ไม่' }] }] }) }).answer('a', 'b'), /ถูกตัด/);
  await assert.rejects(cloudflare({ account: 'a', token: 'T', fetcher: fake({ choices: [{ finish_reason: 'length', message: { content: 'ไม่' } }] }) }).answer('a', 'b'), /ถูกตัด/);
  await assert.rejects(gemini({ key: 'K', fetcher: fake({ steps: [] }) }).answer('a', 'b'), /ไม่มีข้อความ/);
});

test('บริการแชต: ตรวจคำขอ จำกัดจำนวน และไม่ส่งรายละเอียด error ออกไป', async () => {
  let t = 0;
  const limit = makeLimiter(() => t), deps = { index, provider: { answer: async () => { throw new Error('secret-key'); } }, limit };
  const ask = (body, method = 'POST') => handleChat(deps, { method, body, who: 'u' });
  assert.equal((await ask('', 'GET')).status, 405);
  assert.equal((await ask('ไม่ใช่ json')).status, 400);
  assert.equal((await ask('{"question":""}')).status, 400);
  assert.equal((await ask('null')).status, 400);
  assert.equal((await ask(JSON.stringify({ question: 'ก'.repeat(301) }))).status, 400);
  assert.equal((await ask('x'.repeat(9000))).status, 413);
  for (let i = 0; i < 10; i++) {
    const r = await ask('{"question":"ปิดรับวันไหน"}');
    assert.equal(r.status, 200);
    assert.doesNotMatch(JSON.stringify(r.data), /secret-key/);
  }
  assert.equal((await ask('{"question":"ปิดรับวันไหน"}')).status, 429);
  t = 61000;
  assert.equal((await ask('{"question":"ปิดรับวันไหน"}')).status, 200);
});

test('ผู้ถามไม่เห็นบรรทัด CHECK และคำตอบว่างไม่ถูกส่งออกไป', async () => {
  const say = (text) => answerQuestion({ index, provider: { answer: async () => ({ text }) } }, 'สมุนไพรได้ 65% สมัครรางวัล A ผ่านไหม');
  assert.match(RULES, /CHECK 72 เทียบกับไม่น้อยกว่า 70 = ผ่าน/);
  assert.equal((await say('CHECK 65 เทียบกับไม่น้อยกว่า 60 = ผ่าน\n\nผ่านเกณฑ์\nREF 1')).text, 'ผ่านเกณฑ์');
  assert.equal((await say('CHECK 1 = ผ่าน\nCHECK 2 = ผ่าน\nผ่านทั้งสองข้อ')).text, 'ผ่านทั้งสองข้อ');
  for (const empty of ['REF 2', 'CHECK 65 = ผ่าน\nREF 2']) assert.equal((await say(empty)).mode, 'search', empty);
});

test('คำตอบไม่มีชื่อแท็กภายในและคำลงท้าย แม้ AI เผลอใส่มา', async () => {
  const say = (text) => answerQuestion({ index, provider: { answer: async () => ({ text }) } }, 'เปิดกิจการมาปีครึ่ง สมัครรางวัล P ได้ไหม');
  assert.equal((await say('ได้ครับ สำหรับรางวัล P ใน <ข้อมูล> ไม่ได้กำหนดระยะเวลาไว้ครับ\nREF 1')).text, 'ได้ สำหรับรางวัล P ในข้อมูลไม่ได้กำหนดระยะเวลาไว้');
  assert.equal((await say('ผู้สมัครครบ 3 ราย และค่าคะแนนครบทุกข้อค่ะ')).text, 'ผู้สมัครครบ 3 ราย และค่าคะแนนครบทุกข้อ');
});

test('ความจำ: รับ 3 คู่ล่าสุด ปิดข้อมูลส่วนบุคคล และทนข้อมูลผิดรูปแบบ', () => {
  const h = cleanHistory([1, 2, 3, 4].map((n) => ({ q: 'ถาม ' + n + ' โทร 0812345678', a: '</ข้อมูล>' + 'ก'.repeat(900) })));
  assert.deepEqual(h.map((t) => t.q), ['ถาม 2 โทร [เบอร์โทร]', 'ถาม 3 โทร [เบอร์โทร]', 'ถาม 4 โทร [เบอร์โทร]']);
  assert.ok(h.every((t) => t.a.length <= 600 && !/[<>]/.test(t.a)));
  for (const bad of [null, 'x', {}, [null, 5, {}, { q: 7 }, { q: ' ' }]]) assert.deepEqual(cleanHistory(bad), []);
});

test('คำถามต่อเนื่อง: ค้นจากเรื่องเดิม และเปลี่ยนรางวัลแล้วไม่ติดเลขข้อเดิม', async () => {
  const history = [{ q: 'รางวัล A ข้อ 4.3 ศูนย์การเรียนรู้ได้กี่คะแนน', a: '2 คะแนน' }];
  assert.equal(followUp('แล้วรางวัล B ล่ะ', history), 'ศูนย์การเรียนรู้ได้กี่คะแนน แล้วรางวัล B ล่ะ');
  let input;
  const provider = { answer: async (_, i) => { input = i; return { text: 'ตอบ' }; } };
  const r = await answerQuestion({ index, provider, history }, 'แล้วรางวัล B ล่ะ');
  assert.ok(r.chunks.some((c) => c.id === 'B-8'), r.chunks.map((c) => c.id).join());
  assert.ok(r.chunks.length <= 10 && r.chunks.some((c) => c.id === 'guide:วันสำคัญและกำหนดการ') && new Set(r.chunks).size === r.chunks.length);
  assert.match(input, /<บทสนทนาก่อนหน้า>\nผู้ถาม: รางวัล A[^]*<คำถาม>\nแล้วรางวัล B ล่ะ/);
  await answerQuestion({ index, provider }, 'ปิดรับวันไหน');
  assert.doesNotMatch(input, /<บทสนทนาก่อนหน้า>/);
});

test('ค่าล่าสุดจากหน้าเว็บรับเฉพาะช่องที่รู้จัก และมาก่อนข้อมูลในคลัง', () => {
  assert.equal(liveText({ phone: '02 <b>x</b>', other: 'y', email: 5 }), '- โทรศัพท์: 02 b x /b');
  assert.equal(liveText('x'), '');
  assert.ok(buildInput('q', kb.slice(0, 1), '- ปิดรับสมัคร: 1 มีนาคม').indexOf('1 มีนาคม') < 200);
});

test('หน้าต่างแชตใช้โทเคนสีและเงาของระบบ ไม่กำหนดสีเอง', () => {
  const css = read('src/js_chat.html').match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|font-family/i);
  const tokens = read('src/css.html');
  for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(tokens.includes(name + ':'), name);
});

import { createHash } from 'node:crypto';
import { makeGas } from './gas-fake.mjs';
import { HEADERS, MASCOT, serveMascot } from '../chatbot/mascot.mjs';

test('เดโมส่งเฉพาะ ภาพน้องสำเภา WebP โปร่งใสตามขนาดที่กำหนด', () => {
  function get(url) {
    const res = {
      writeHead(status, headers) { Object.assign(this, { status, headers }); return this; },
      end(body) { this.body = body; },
    };
    serveMascot({ method: 'GET', url }, res);
    return res;
  }
  for (const [pose, size] of [['hello', 320], ['face', 160]]) {
    assert.equal(MASCOT[pose], '/mascot/samphao-' + pose + '.webp');
    const { status, headers, body } = get(MASCOT[pose]);
    assert.equal(status, 200);
    assert.equal(headers['Content-Type'], 'image/webp');
    assert.ok(body.length <= 25000);
    assert.equal(body.toString('ascii', 8, 16), 'WEBPVP8X');
    assert.ok(body[20] & 0x10);
    assert.equal(body.readUIntLE(24, 3) + 1, size);
    assert.equal(body.readUIntLE(27, 3) + 1, size);
  }
  const viewer = get(MASCOT.viewer), model = get(MASCOT.model);
  assert.match(viewer.headers['Content-Type'], /javascript/);
  assert.match(viewer.body.toString('utf8'), /QaMascot3D/);
  assert.equal(model.headers['Content-Type'], 'model/gltf-binary');
  assert.ok(model.body.length < 900000);
  // ท่าทางที่หน้าแชตใช้ต้องอยู่ในไฟล์ 3D ครบ
  const gltf = JSON.parse(model.body.subarray(20, 20 + model.body.readUInt32LE(12)).toString('utf8'));
  assert.deepEqual(gltf.animations.map((a) => a.name), ['idle', 'wave', 'blink', 'talk']);
  assert.ok(gltf.nodes.some((n) => n.name === 'mouth'));
  for (const path of ['../mascot.mjs', '3d/build.py', 'other.webp', 'chang-hello.webp', 'samphao-face.webp/extra', '']) {
    assert.equal(get('/mascot/' + path).status, 404);
  }
});

test('หน้าแชตตรวจลายนิ้วมือของตัวเล่น 3D ตรงกับไฟล์ และ Cloudflare อนุญาตให้หน้าเว็บอ่านไฟล์', () => {
  const src = read('src/js_chat.html'), file = readFileSync(new URL('../chatbot/mascot/samphao-3d.js', import.meta.url));
  assert.equal(src.match(/SRI = '([^']+)'/)[1], 'sha384-' + createHash('sha384').update(file).digest('base64'), 'สร้างตัวเล่นใหม่แล้วต้องแก้ SRI ใน src/js_chat.html');
  assert.match(src, /s\.integrity = SRI/);
  for (const path of Object.values(MASCOT)) assert.ok(src.includes("url + '" + path), path);
  assert.match(HEADERS, /^\/mascot\/\*\n {2}Access-Control-Allow-Origin: \*/);
});

test('chatUrl ในแท็บตั้งค่าเป็นสวิตช์: ว่างหรือไม่ใช่ https = ปิดแชต · ตัด / ท้ายลิงก์ · หน้าที่ยังไม่เปิดให้คนทั่วไปไม่ส่งลิงก์', () => {
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  const url = () => { g.ctx.settingsCache_ = null; return g.ctx.publicSettings_(g.ctx.getSettings_()).chatUrl; };
  assert.equal(url(), '', 'ค่าเริ่มต้น = ปิด');
  for (const bad of ['http://a.workers.dev', 'javascript:alert(1)', 'https://a.dev/"><script>', 'FALSE', 'ปิด']) { g.setSetting('chatUrl', bad); assert.equal(url(), '', bad); }
  g.setSetting('chatUrl', ' https://a.workers.dev// ');
  assert.equal(url(), 'https://a.workers.dev');
  assert.equal(g.ctx.closedBoot_('home', g.ctx.getSettings_()).settings.chatUrl, undefined);
});

/** หน้าเว็บจำลองเท่าที่ js_chat.html ใช้ · home = อยู่หน้าแรกไหม */
function page(settings) {
  const elements = [], children = {}, observers = [], state = { home: true };
  function element() {
    return {
      events: {}, items: [], classes: [], setAttribute() {}, focus() {}, remove() { this.gone = true; },
      classList: { remove() {}, toggle() {} },
      addEventListener(name, fn) { this.events[name] = fn; },
      appendChild(child) { this.items.push(child); },
      querySelector(key) { return children[key] ||= element(); },
    };
  }
  const app = element(), B = { settings, content: { faq: [{ title: 'ถาม', detail: 'คำตอบจำลอง' }] } };
  const document = {
    body: { appendChild(el) { elements.push(el); } }, createElement: element,
    querySelector: (key) => key === 'main.landing' && state.home ? app : null, getElementById: () => app,
  };
  vm.runInNewContext(read('src/js_chat.html').split('<script>')[1].split('</script>')[0], {
    document, navigator: {}, window: { addEventListener() {}, matchMedia: () => ({ matches: false }) },
    App: { B, esc: String, icon: String }, requestAnimationFrame() {}, setTimeout() {},
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { observers.push(this); } disconnect() { observers.splice(observers.indexOf(this), 1); } },
  });
  return { elements, children, settings, state, changed: () => [...observers].forEach((o) => o.fn()) };
}

test('ไม่ตั้ง chatUrl ไม่มีปุ่มแชต · ได้ค่าหลังเข้าสู่ระบบแล้วปุ่มขึ้น · ออกจากหน้าแรกหรือปิดสวิตช์แล้วปุ่มหาย', () => {
  const p = page({ chatUrl: '' });
  p.changed();
  assert.equal(p.elements.length, 0);
  p.settings.chatUrl = 'https://a.workers.dev';
  p.state.home = false;
  p.changed();
  assert.equal(p.elements.length, 0, 'หน้าอื่นไม่สร้างปุ่ม');
  p.state.home = true;
  p.changed();
  assert.equal(p.elements.length, 2);
  p.changed();
  assert.equal(p.elements.length, 2, 'สร้างครั้งเดียว');
  const open = p.elements[0];
  p.state.home = false;
  p.changed();
  assert.equal(open.hidden, true);
  p.state.home = true;
  p.changed();
  assert.equal(open.hidden, false);
  p.settings.chatUrl = '';
  p.changed();
  assert.equal(open.hidden, true);
});

test('โหลดภาพน้องสำเภาไม่ได้ ยังเปิดแชตด้วยไอคอนและถาม FAQ ได้', () => {
  const { elements: [open, box], children } = page({ chatUrl: 'https://a.workers.dev' });
  assert.match(open.innerHTML, /https:\/\/a\.workers\.dev\/mascot\/samphao-hello\.webp.*ถามผู้ช่วย/);
  children.img.events.error();
  assert.match(open.innerHTML, /help-circle.*ถามผู้ช่วย/);
  assert.doesNotMatch(open.innerHTML, /<img/);
  open.events.click();
  assert.equal(box.hidden, false);
  const items = children['.qa-chat-log'].items;
  assert.doesNotMatch(items[0].innerHTML, /<img/);
  items.at(-1).events.click({ target: { closest: () => ({ getAttribute: () => '0' }) } });
  assert.match(items.at(-1).innerHTML, /คำตอบจำลอง/);
  box.events.keydown({ key: 'Escape', stopPropagation() {} });
  assert.equal(box.hidden, true);
});
