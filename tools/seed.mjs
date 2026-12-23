// สร้างข้อมูลปลอมสำหรับพัฒนา/ทดสอบระบบเจ้าหน้าที่ — ไม่มีข้อมูลจริง
//   - คำขอ ~300 รายการ สร้างผ่านโค้ดแอปผู้สมัครจริง (src/Api.gs) บน Sheet/Drive จำลอง แล้วปรับวันที่ย้อนหลัง
//   - ชื่อทุกชื่อขึ้นต้นด้วย "ทดสอบ" · อีเมล test-xxxx@example.com · เบอร์ 0800xxxxxx
//   - กระจายประเภทรางวัล ประเภทผลิตภัณฑ์ จังหวัด สถานะ ขั้นที่ร่างค้าง และวันที่
//   - คืน manifest (สิ่งที่ตั้งใจสร้าง) ให้เทสต์เทียบกับตัวเลขใน Dashboard
// ใช้:  node tools/seed.mjs [--n 300] [--seed 2570] [--out preview-data-staff/state.json]
process.env.TZ = 'Asia/Bangkok';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeGas, requiredSlots } from './gas-fake.mjs';

/** ตัวสุ่มแบบกำหนด seed ได้ (mulberry32) — ได้ข้อมูลชุดเดิมทุกครั้ง */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const R = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    weighted: (pairs) => {
      let x = next() * pairs.reduce((s, p) => s + p[1], 0);
      for (const [v, w] of pairs) { if ((x -= w) < 0) return v; }
      return pairs[pairs.length - 1][0];
    },
    shuffle: (arr) => { const a2 = arr.slice(); for (let i = a2.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a2[i], a2[j]] = [a2[j], a2[i]]; } return a2; }
  };
  return R;
}

export const STAFF_SEED = [
  { email: 'admin@example.com', name: 'ทดสอบ ผู้ดูแล', role: 'admin', regions: '', active: true },
  { email: 'viewer@example.com', name: 'ทดสอบ ผู้บริหาร', role: 'ผู้บริหาร', regions: '', active: true },
  { email: 'reviewer@example.com', name: 'ทดสอบ กรรมการ', role: 'reviewer', regions: '', active: true },
  { email: 'inactive@example.com', name: 'ทดสอบ เลิกใช้งาน', role: 'admin', regions: '', active: false }
];

const PDF = Buffer.from('%PDF-1.4 seed').toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]), Buffer.alloc(22), Buffer.from('[Content_Types].xml')]).toString('base64');
const FILE_KINDS = [
  { kind: 'pdf', ext: 'pdf', mime: 'application/pdf', b64: PDF },
  { kind: 'image', ext: 'jpg', mime: 'image/jpeg', b64: JPG },
  { kind: 'office', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', b64: DOCX }
];
const AI_KIND = { kind: 'image', ext: 'ai', mime: 'application/illustrator', b64: PDF }; // Word แนบได้เฉพาะแบบฟอร์มประวัติ ช่องอื่นใช้ .ai แทน (KBS-126)
const STAGES = ['applicant', 'gates', 'files', 'ready'];

const bkk = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const addDays = (key, n) => new Date(Date.parse(key + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/**
 * @param {object} o
 * @param {number} o.n        จำนวนคำขอ (ค่าเริ่มต้น 300)
 * @param {number} o.seed     seed ของตัวสุ่ม
 * @param {string} o.endDay   วันล่าสุดของข้อมูล (yyyy-mm-dd, ค่าเริ่มต้น = วันนี้ตามเวลาไทย)
 * @param {number} o.spanDays จำนวนวันย้อนหลังที่กระจายวันสร้าง
 * @param {number} o.closeInDays วันปิดรับ = endDay + ค่านี้
 */
export function seedState({ n = 300, seed = 2570, endDay = bkk(Date.now()), spanDays = 35, closeInDays = 12 } = {}) {
  const R = rng(seed);
  const g = makeGas();
  g.asOwner(() => g.ctx.setup());
  // API รับ token ของ session (KBS-32) — สร้าง session ตรง ๆ แล้วลบแท็บ "การเข้าระบบ" ทิ้งตอนท้าย
  const tokens = new Map();
  const tok = (email) => { if (!tokens.has(email)) tokens.set(email, g.ctx.createSession_(email, true).token); return tokens.get(email); };
  const ver = (id) => g.ctx.findApp_(id).obj.updatedAt; // เวอร์ชันล่าสุดของฟอร์ม (บันทึก/ส่งต้องส่งเวอร์ชัน — KBS-37)
  const C = g.ctx;
  C.storageUsedKb_ = () => ({ total: 0, email: 0 }); // เพดานพื้นที่อ่านแท็บไฟล์แนบทั้งแท็บทุกครั้งที่แนบ — ข้อมูลปลอมไม่ต้องตรวจ (เพดานทดสอบใน storage-cap.test.mjs)
  const refMs = C.refDateMs_();
  const provinces = R.shuffle(PROVINCES_77).slice(0, 58); // ใช้ 58 จังหวัด → มีจังหวัดที่ยังไม่มีผู้ส่ง
  const manifest = [];
  const emails = [];

  const codeOf = (awardId) => C.QA_AWARDS[awardId].code;
  const itemsOf = (award) => award.sections.flatMap((s) => s.items);
  const ctxOf = (ap) => ({ productType: ap.productType, herbForm: ap.herbForm, applicant: ap, refMs });
  const result = (item, ans, ap) => C.qaItemResult(item, ans, ctxOf(ap), C.QA_LEVEL_PCT);

  /** คำตอบที่ได้คะแนนและไม่ตัดสิทธิ์ (ลองสุ่มหลายครั้ง) */
  function goodAnswer(item, ap) {
    for (let t = 0; t < 30; t++) {
      let a = null;
      const okOpts = (item.options || []).filter((o) => !o.disqualify);
      if (item.type === 'choice') a = { choice: R.pick(okOpts).id };
      else if (item.type === 'checks') a = { checks: R.shuffle(item.options).slice(0, R.int(1, item.options.length)).map((o) => o.id) };
      else if (item.type === 'level') {
        const th = C.QA_LEVEL_PCT[ap.productType];
        a = th ? { pct: String(R.int(th[th.length - 1], 100)) } : { choice: R.pick(item.levels).id };
      } else if (item.type === 'calc') {
        const k = item.calc.kind;
        if (k === 'ratio') { const tot = R.int(1, 12); a = { total: String(tot), passed: String(R.int(1, tot)) }; }
        else if (k === 'years') a = { date: `${R.int(2004, 2022)}-0${R.int(1, 9)}-1${R.int(0, 9)}` };
        else if (k === 'product') a = { price: String(R.int(20, 600)), qty: String(R.int(100, 60000)) };
        else if (k === 'value') a = { value: String(R.weighted([[R.int(1, 9), 1], [R.int(10, 999), 2], [R.int(1000, 2000000), 3]])) };
      }
      if (!a) return null;
      for (const f of item.fields || []) if (f.required) a[f.key] = 'ลาว, กัมพูชา, เวียดนาม'; // ชื่อประเทศที่ส่งออก (KBS-139)
      const r = result(item, a, ap);
      if (r.answered && !r.disqualify) return a;
    }
    return null;
  }

  /** คำตอบที่เข้าข่ายตัดสิทธิ์ของข้อนี้ หรือ null */
  function badAnswer(item, ap) {
    const cands = [];
    for (const o of item.options || []) if (o.disqualify) cands.push(item.type === 'calc' ? null : { choice: o.id });
    if (item.type === 'calc' && item.calc.kind === 'years') cands.push({ date: addDays(bkk(refMs), -200) });
    if (item.type === 'level' && (item.belowDisqualify || []).includes(ap.productType) && C.QA_LEVEL_PCT[ap.productType]) {
      cands.push({ pct: String(C.QA_LEVEL_PCT[ap.productType].slice(-1)[0] - R.int(5, 30)) });
    }
    const ok = cands.filter((a) => a && result(item, a, ap).disqualify);
    return ok.length ? R.pick(ok) : null;
  }

  for (let i = 1; i <= n; i++) {
    const num = String(i).padStart(4, '0');
    const awardId = R.weighted([['annual', 40], ['best', 20], ['product', 28], ['export', 12]]);
    const award = C.QA_AWARDS[awardId];
    let stage = R.weighted([['submitted', 62], ['applicant', 12], ['gates', 10], ['files', 7], ['ready', 9]]);
    const productType = R.weighted([['food', 40], ['herb', 30], ['cosmetic', 20], ['hazard', 10]]);
    const herbForm = productType === 'herb' ? R.pick(['external', 'internal']) : '';
    let provinceIn = R.pick(provinces);
    if (R.chance(0.03)) provinceIn = provinceIn === 'กรุงเทพมหานคร' ? 'กทม' : 'จ.' + provinceIn; // ผู้สมัครพิมพ์ไม่ตรงรายการ
    if (R.chance(0.01)) provinceIn = 'ทดสอบจังหวัดอื่น';
    if (provinceIn === 'ทดสอบจังหวัดอื่น') stage = 'applicant'; // จังหวัดนอกรายการส่งไม่ได้ (KBS-31) จึงค้างที่ขั้นข้อมูลผู้สมัคร

    let email;
    if (emails.length && R.chance(0.15)) email = R.pick(emails);
    else { email = `test-${num}@example.com`; emails.push(email); }

    const ap = {
      productType, herbForm, name: `ทดสอบ วิสาหกิจชุมชน ${num}`, nameEn: `Test Group ${num}`, chairman: `ทดสอบ ประธาน ${num}`,
      address: `ทดสอบ ${i} หมู่ 1`, province: provinceIn, siteLicense: `TEST-${num}`, establishedDate: `${R.int(1998, 2022)}-0${R.int(1, 9)}-1${R.int(0, 9)}`,
      productName: `ทดสอบ ผลิตภัณฑ์ ${num}`, productRegNo: `TEST-REG-${num}`, coordinator: `ทดสอบ ผู้ประสาน ${num}`, phone: '0800' + String(i).padStart(6, '0')
    };
    if (!herbForm) delete ap.herbForm;
    // A, B: ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 2 และ 3 (ถ้ามี) → มีช่องแนบภาพและฉลากเพิ่มตามรายการ (KBS-139)
    const more = award.moreProducts ? R.int(0, 2) : 0;
    for (let k = 0; k < more; k++) {
      ap[award.moreProducts[k].key] = `ทดสอบ ผลิตภัณฑ์ ${num} อันดับ ${k + 2}`;
      ap[award.moreProducts[k].regKey] = `TEST-REG-${num}-${k + 2}`; // เลขสารบบบังคับเมื่อกรอกชื่อ (KBS-144)
    }
    if (stage === 'applicant') {
      const keys = R.shuffle(['productType', 'chairman', 'address', 'province', 'siteLicense', 'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone']);
      const drop = keys.slice(0, R.int(1, 4));
      if (productType === 'herb' && R.chance(0.3)) drop.splice(0, drop.length, 'herbForm');
      // เครื่องสำอางและวัตถุอันตรายไม่มีช่องเลขที่ใบอนุญาตสถานที่ผลิต (KBS-140) → เว้นช่องอื่นแทน (ไม่ดึงเลขสุ่มเพิ่ม ข้อมูลชุดเดิมจึงไม่เลื่อน)
      const at = drop.indexOf('siteLicense');
      if (at >= 0 && ['cosmetic', 'hazard'].includes(productType) && !drop.includes('productType')) drop[at] = keys.find((k) => k !== 'siteLicense' && !drop.includes(k));
      for (const k of drop) delete ap[k];
      if (!ap.productType) delete ap.herbForm;
    }

    const { id } = g.call('apiCreateApp', tok(email), awardId);
    const answers = {};
    const uploads = []; // [slotKey]
    const items = itemsOf(award);
    const gates = items.filter((it) => it.type === 'gate');
    const scored = items.filter((it) => it.type !== 'gate');
    const brokenGate = stage === 'gates' ? R.pick(gates) : null;
    const disq = [];
    let skipFileOf = null, skipAnswerOf = null;
    const mustOf = (it) => requiredSlots(C, awardId, { applicant: ap, answers }).filter((s) => s.item === it.id).map((s) => s.key);
    if (stage === 'files') {
      const fileItems = scored.filter((it) => (it.files || []).length && !it.requireAnswer);
      const reqItems = scored.filter((it) => it.requireAnswer);
      const disqItems = scored.filter((it) => badAnswer(it, ap));
      const how = R.weighted([['file', 4], ['answer', reqItems.length ? 2 : 0], ['disq', disqItems.length ? 4 : 0]]);
      if (how === 'file') { // เลือกคำตอบที่มีคะแนนแล้วไม่แนบหลักฐาน
        const it = R.pick(fileItems);
        for (let t = 0; t < 30 && !mustOf(it).length; t++) answers[it.id] = goodAnswer(it, ap) || {};
        skipFileOf = it.id;
      } else if (how === 'answer') skipAnswerOf = R.pick(reqItems).id;
      else { const it = R.pick(disqItems); answers[it.id] = badAnswer(it, ap); disq.push(it.id); }
    }
    const fillAll = stage !== 'applicant';
    // ข้อคุณสมบัติ: ตัวเลือกแรกที่ไม่ตัดสิทธิ์ · ข้อที่เลือกได้หลายรายการเก็บใน checks (KBS-139)
    const gateAnswer = (it) => { const ok = it.options.filter((o) => !o.disqualify); return it.multi ? { checks: ok.slice(0, R.int(1, 2)).map((o) => o.id) } : { choice: ok[0].id }; };
    for (const it of gates) {
      const slots = mustOf(it);
      if (it === brokenGate) {
        // ทำให้ไม่ครบ 1 อย่าง: ไม่แนบไฟล์จำเป็น หรือไม่เลือกตัวเลือก
        if (it.options && (R.chance(0.5) || !slots.length)) uploads.push(...slots);
        else if (it.options) answers[it.id] = gateAnswer(it);
        continue;
      }
      if (!fillAll && R.chance(0.6)) continue;
      if (it.options) answers[it.id] = gateAnswer(it);
      uploads.push(...slots);
    }
    for (const it of scored) {
      if (!answers[it.id] && it.id !== skipAnswerOf && !(fillAll ? !it.requireAnswer && R.chance(0.12) : R.chance(0.5))) {
        const a = goodAnswer(it, ap);
        if (a) answers[it.id] = a;
      }
      const slots = mustOf(it);
      if (it.id !== skipFileOf && (fillAll || R.chance(0.3))) uploads.push(...slots);
      const st = C.qaItemSlots(it, { applicant: ap, answers, files: {} }, result(it, answers[it.id], ap));
      if (it.id !== skipFileOf) for (const s of st) if (s.show && !slots.includes(s.key) && R.chance(0.25)) uploads.push(s.key);
    }
    if (fillAll) uploads.push(...mustOf({ id: 'photos' })); // B: ภาพประกอบอยู่ขั้นข้อมูลผู้สมัคร (แบบฟอร์มประวัติเป็นไฟล์ของข้อ 1)

    const data = { applicant: ap, answers, consent: stage === 'submitted' || R.chance(0.5) };
    data.sampleAck = data.consent; // รางวัลผลิตภัณฑ์ต้องรับทราบการส่งผลิตภัณฑ์ 3 ชิ้น (KBS-100) · ไม่สุ่มเพิ่ม ลำดับสุ่มเดิมไม่เปลี่ยน
    // KBS-31: ต้องบันทึกชื่อสถานประกอบการ + จังหวัดในรายการก่อน จึงแนบไฟล์ได้ (หน้าเว็บก็บังคับแบบเดียวกัน)
    g.call('apiSaveApp', tok(email), id, data, ver(id));
    const canUpload = !!g.ctx.qaProvinceOf_(ap.province || '') && !!ap.name;
    const files = { count: 0, kb: 0, kinds: { pdf: 0, image: 0, office: 0, other: 0 } };
    const slotDef = (key) => [...items.flatMap((it) => it.files || []), ...(award.photos || [])].find((f) => f.key === key);
    for (const slot of canUpload ? uploads : []) {
      const copies = R.chance(0.15) ? 2 : 1, def = slotDef(slot);
      for (let c = 0; c < copies; c++) {
        let fk = R.weighted([[FILE_KINDS[0], 70], [FILE_KINDS[1], 22], [FILE_KINDS[2], 8]]);
        if (fk.kind === 'office' && !def.template) fk = AI_KIND;
        if (def.image) fk = FILE_KINDS[1]; // ช่องภาพรับเฉพาะ JPG, PNG
        const up = g.call('apiUpload', tok(email), id, slot, `ทดสอบ-${slot}-${c + 1}.${fk.ext}`, fk.mime, fk.b64);
        const kb = Math.round(Math.exp(R.next() * Math.log(9000 / 40)) * 40); // 40 KB – 9 MB
        setFileSize(g, up.file.id, kb);
        files.count++; files.kb += kb; files.kinds[fk.kind]++;
      }
    }

    g.call('apiSaveApp', tok(email), id, data, ver(id));
    let mid = null;
    if (stage === 'submitted') {
      const r = g.call('apiSubmit', tok(email), id, data, ver(id));
      mid = (r.scoreLo + r.scoreHi) / 2;
    }

    // วันที่: คนสมัครมากขึ้นช่วงท้าย · ส่งหลังสร้าง 0–6 วัน
    const back = Math.floor(Math.pow(R.next(), 1.6) * spanDays);
    const created = addDays(endDay, -back);
    const sent = stage === 'submitted' ? addDays(created, Math.min(back, R.weighted([[0, 3], [1, 3], [2, 2], [3, 1], [6, 1]]))) : '';
    const hh = String(R.int(8, 21)).padStart(2, '0'), mm = String(R.int(0, 59)).padStart(2, '0');
    setDates(g, id, `${created}T${hh}:${mm}:00.000`, sent ? `${sent}T${hh}:${mm}:30.000` : '');

    const provinceKey = !ap.province ? '' : ap.province === 'กทม' ? 'กรุงเทพมหานคร' : ap.province.replace(/^จ\./, '');
    manifest.push({
      id, award: codeOf(awardId), email, status: stage === 'submitted' ? 'submitted' : 'draft',
      stage: stage === 'submitted' ? null : STAGES.indexOf(stage),
      created, sent,
      product: !ap.productType ? 'none' : ap.productType === 'herb' ? (ap.herbForm ? 'herb_' + ap.herbForm : 'herb') : ap.productType,
      province: provinceKey === 'ทดสอบจังหวัดอื่น' ? '' : provinceKey,
      provinceOther: provinceKey === 'ทดสอบจังหวัดอื่น',
      mid, disq, files
    });
  }

  // ค่าตั้งค่า + รายชื่อเจ้าหน้าที่ทดสอบ
  const closeDate = addDays(endDay, closeInDays);
  g.setSetting('closeDate', closeDate);
  g.setSetting('docRequestLastDate', addDays(endDay, 40)); // วันสุดท้ายส่งเอกสารเพิ่ม (KBS-140) ให้อยู่หลังวันของข้อมูลจำลองเสมอ
  const sh = g.sheets.get('เจ้าหน้าที่') || g.ctx.ss_().insertSheet('เจ้าหน้าที่');
  sh.appendRow(['อีเมล', 'ชื่อ', 'บทบาท', 'เขตสุขภาพที่ดูแล', 'ใช้งานอยู่', 'หมายเหตุ']);
  for (const s of STAFF_SEED) sh.appendRow([s.email, s.name, s.role, s.regions, s.active ? 'TRUE' : 'FALSE', 'ข้อมูลทดสอบ']);
  g.props.set('SPREADSHEET_ID', 'SS1');
  g.mails.length = 0; // ไม่ต้องเก็บอีเมลยืนยันของผู้สมัครปลอม
  g.sheets.delete(g.ctx.SHEET_SESSIONS);
  return { state: g.exportState(), manifest, endDay, closeDate, staff: STAFF_SEED };
}

function setFileSize(g, fileId, kb) {
  const sh = g.sheets.get('ไฟล์แนบ');
  const head = sh.rows[0];
  const fi = head.indexOf('fileId'), si = head.indexOf('ขนาด (KB)');
  const row = sh.rows.find((r) => r[fi] === fileId);
  row[si] = kb;
}

function setDates(g, id, created, sent) {
  const sh = g.sheets.get('ใบสมัคร');
  const head = sh.rows[0];
  const row = sh.rows.find((r) => r[0] === id);
  row[head.indexOf('สร้างเมื่อ')] = created;
  row[head.indexOf('แก้ไขล่าสุด')] = sent || created;
  row[head.indexOf('ส่งเมื่อ')] = sent;
}

// รายชื่อ 77 จังหวัด (ตรงกับ src/js_form.html) — แอปผู้สมัครไม่มีตัวแปรนี้ฝั่งเซิร์ฟเวอร์
const PROVINCES_77 = ['กรุงเทพมหานคร', 'กระบี่', 'กาญจนบุรี', 'กาฬสินธุ์', 'กำแพงเพชร', 'ขอนแก่น', 'จันทบุรี', 'ฉะเชิงเทรา', 'ชลบุรี', 'ชัยนาท',
  'ชัยภูมิ', 'ชุมพร', 'เชียงราย', 'เชียงใหม่', 'ตรัง', 'ตราด', 'ตาก', 'นครนายก', 'นครปฐม', 'นครพนม', 'นครราชสีมา', 'นครศรีธรรมราช',
  'นครสวรรค์', 'นนทบุรี', 'นราธิวาส', 'น่าน', 'บึงกาฬ', 'บุรีรัมย์', 'ปทุมธานี', 'ประจวบคีรีขันธ์', 'ปราจีนบุรี', 'ปัตตานี',
  'พระนครศรีอยุธยา', 'พะเยา', 'พังงา', 'พัทลุง', 'พิจิตร', 'พิษณุโลก', 'เพชรบุรี', 'เพชรบูรณ์', 'แพร่', 'ภูเก็ต', 'มหาสารคาม',
  'มุกดาหาร', 'แม่ฮ่องสอน', 'ยโสธร', 'ยะลา', 'ร้อยเอ็ด', 'ระนอง', 'ระยอง', 'ราชบุรี', 'ลพบุรี', 'ลำปาง', 'ลำพูน', 'เลย',
  'ศรีสะเกษ', 'สกลนคร', 'สงขลา', 'สตูล', 'สมุทรปราการ', 'สมุทรสงคราม', 'สมุทรสาคร', 'สระแก้ว', 'สระบุรี', 'สิงห์บุรี',
  'สุโขทัย', 'สุพรรณบุรี', 'สุราษฎร์ธานี', 'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อ่างทอง', 'อำนาจเจริญ', 'อุดรธานี',
  'อุตรดิตถ์', 'อุทัยธานี', 'อุบลราชธานี'];

// ---- CLI ----
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const out = resolve(arg('out', 'preview-data-staff/state.json'));
  const t0 = Date.now();
  const r = seedState({ n: Number(arg('n', 300)), seed: Number(arg('seed', 2570)) });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(r.state));
  const sub = r.manifest.filter((m) => m.status === 'submitted').length;
  console.log(`seed: ${r.manifest.length} คำขอ (ส่งแล้ว ${sub}, ร่าง ${r.manifest.length - sub}) · ปิดรับ ${r.closeDate} · ${Date.now() - t0} ms → ${out}`);
  console.log('เจ้าหน้าที่ทดสอบ: ' + STAFF_SEED.map((s) => `${s.email} (${s.role}${s.active ? '' : ', ปิดใช้งาน'})`).join(', '));
}
