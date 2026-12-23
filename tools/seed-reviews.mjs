// ข้อมูลการให้คะแนนปลอม สำหรับ preview ระบบเจ้าหน้าที่ (KBS-30) — เรียกโค้ดระบบเจ้าหน้าที่จริงผ่าน g.call
// มอบหมาย → ให้คะแนน/ส่งผล → ขอเอกสาร (บางรายเลยกำหนด/ผู้สมัครส่งกลับแล้ว) แล้วปรับเวลาให้กระจายเหมือนใช้งานจริง
// ใช้: POST /admin/seed-reviews ของ npm run staff:preview (ไม่ใช้ในเทสต์ — เทสต์สร้างสถานการณ์เอง)
import { randomBytes } from 'node:crypto';
import { rng } from './seed.mjs';

const REVIEWERS = [
  ['reviewer@example.com', 'ทดสอบ กรรมการ', ''],
  ['reviewer2@example.com', 'ทดสอบ กรรมการ สอง', '1-6'],
  ['reviewer3@example.com', 'ทดสอบ กรรมการ สาม', '7-13']
];

/** session ตรง ๆ (ไม่ส่งอีเมลรหัส) */
function token(g, email) {
  const t = randomBytes(32).toString('hex');
  const now = Date.now();
  g.ctx.staffCache_().put('sess:' + t, JSON.stringify({ email, iat: now, exp: now + 3600000 }), 3600);
  return t;
}
const bkkIso = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 19);

/** คะแนนสุ่มรายข้อ (bias: 0 = ต่ำ, 1 = สูง) ใส่ความเห็นทุกข้อ (ผ่านแม้ตั้ง reviewNoteBelowSelf = TRUE) */
function scoreItems(award, R, bias, failGate) {
  const out = {};
  const pick = (arr) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor((1 - Math.min(1, Math.max(0, bias + (R.next() - 0.5) * 0.6))) * arr.length)))];
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue; // ผู้ดูแลตรวจที่ "ตรวจประวัติคดี" (KBS-142)
    if (it.type === 'gate') { out[it.id] = failGate && it === failGate ? { pass: false, note: 'ทดสอบ หลักฐานไม่ครบ' } : { pass: true }; continue; }
    if (it.type === 'checks') { const n = Math.max(1, Math.round(it.options.length * Math.min(1, bias + R.next() * 0.4))); out[it.id] = { checks: it.options.slice(0, n).map((o) => o.id), note: 'ทดสอบ' }; continue; }
    if (it.type === 'level') { const lv = pick(it.levels); out[it.id] = { level: lv.id, score: R.int(lv.lo, lv.hi), note: 'ทดสอบ' }; continue; }
    const os = it.options.filter((o) => !o.disqualify);
    out[it.id] = { choice: pick(os).id, note: 'ทดสอบ' };
  }
  return out;
}

export function seedReviews(g, { seed = 30 } = {}) {
  const R = rng(seed);
  const C = g.ctx;
  for (const t of ['การให้คะแนน', 'ประวัติการให้คะแนน', 'ขอเอกสารเพิ่ม', 'ส่งออกผลคะแนน', 'ตรวจประวัติคดี']) g.sheets.delete(t);
  const staff = g.sheets.get('เจ้าหน้าที่');
  for (const [email, name, regions] of REVIEWERS) if (!staff.rows.some((r) => String(r[0]).toLowerCase() === email)) staff.rows.push([email, name, 'reviewer', regions, 'TRUE', 'ข้อมูลทดสอบ']);
  const admin = token(g, 'admin@example.com');
  const tok = Object.fromEntries(REVIEWERS.map(([e]) => [e, token(g, e)]));
  const awardOf = Object.fromEntries(C.QA_AWARD_ORDER.map((k) => [C.QA_AWARDS[k].code, C.QA_AWARDS[k]]));
  const list = g.call('apiAssignList', admin).apps;
  // ผลตรวจประวัติคดี: ส่วนใหญ่ไม่พบประวัติ · บางส่วนยังไม่ตรวจ · 2 รายมีคดี · 1 รายเคยถูกกล่าวหา (P/E)
  const Q = rng(seed + 1), checked = list.filter(() => Q.chance(0.85)), saveCase = (apps, key, note) => {
    for (let i = 0; i < apps.length; i += C.CASE_SAVE_MAX) g.call('apiCaseSave', admin, apps.slice(i, i + C.CASE_SAVE_MAX).map((a) => ({ id: a.id, saw: '' })), key, note);
  };
  const cases = checked.slice(0, 2), told = checked.slice(2).filter((a) => a.award === 'P' || a.award === 'E').slice(0, 1);
  saveCase(cases, 'case', 'ทดสอบ หนังสือ สสจ. พบคดีสิ้นสุดย้อนหลัง 1 ปี');
  saveCase(told, 'accused', 'ทดสอบ หนังสือ สสจ. พบว่าเคยถูกกล่าวหา');
  saveCase(checked.filter((a) => !cases.includes(a) && !told.includes(a)), 'clean', '');
  const plan = [];
  for (const a of list) {
    if (R.chance(0.1)) continue; // ยังไม่มอบหมาย
    const who = REVIEWERS[R.chance(0.4) ? 0 : a.region <= 6 ? 1 : 2][0];
    plan.push({ a, who, st: R.weighted([['done', 46], ['doing', 18], ['waiting', 10], ['todo', 24], ['withdraw', 2]]) });
  }
  for (const who of Object.keys(tok)) {
    const ids = plan.filter((p) => p.who === who).map((p) => ({ id: p.a.id, from: '' }));
    for (let i = 0; i < ids.length; i += 300) g.call('apiAssign', admin, ids.slice(i, i + 300), who, '');
  }
  const today = bkkIso(Date.now()).slice(0, 10);
  const addDays = (key, n) => new Date(Date.parse(key + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  for (const p of plan) {
    if (p.st === 'todo') continue;
    try { scoreOne(p); } catch (e) { console.warn('seed-reviews ' + p.a.id + ': ' + e.message); }
  }
  function scoreOne(p) {
    const award = awardOf[p.a.award];
    const t = tok[p.who];
    const open = g.call('apiReviewOpen', t, p.a.id);
    if (p.st === 'withdraw') { g.call('apiReviewWithdraw', t, p.a.id, 'ทดสอบ มีส่วนได้เสีย', open.review.updatedAt); return; }
    const gates = award.sections.flatMap((s) => s.items).filter((i) => i.type === 'gate' && !i.adminCheck);
    const failGate = p.st === 'done' && R.chance(0.07) ? R.pick(gates) : null;
    let items = scoreItems(award, R, R.weighted([[0.35, 1], [0.6, 3], [0.8, 3], [0.95, 1]]), failGate);
    if (p.st !== 'done') { const keys = Object.keys(items); items = Object.fromEntries(keys.slice(0, R.int(1, keys.length - 1)).map((k) => [k, items[k]])); }
    let r = g.call('apiReviewSave', t, p.a.id, { items }, open.review.updatedAt);
    if (p.st === 'done') g.call('apiReviewSubmit', t, p.a.id, r.review.updatedAt);
    if (p.st === 'waiting') {
      const asks = award.sections.flatMap((s) => s.items).filter((i) => i.type !== 'gate' && !i.adminCheck).slice(0, 6);
      g.call('apiDocRequest', t, p.a.id, { items: [R.pick(asks).id], message: 'ทดสอบ ขอเอกสารเพิ่มเติม', due: addDays(today, R.int(2, 7)) }, r.review.updatedAt);
    }
  }
  // กระจายเวลา: มอบหมาย 1–10 วันก่อน · เริ่มหลังมอบหมาย · ใช้เวลาให้คะแนน 15 นาที – 3 วัน
  const sh = g.sheets.get('การให้คะแนน');
  const H = sh.rows[0];
  const col = (l) => { const i = H.indexOf(l); if (i < 0) throw new Error('seed-reviews: ไม่พบคอลัมน์ ' + l); return i; };
  for (const row of sh.rows.slice(1)) {
    const asg = Date.now() - R.int(1, 10) * 86400000 - R.int(0, 8) * 3600000;
    row[col('มอบหมายเมื่อ')] = bkkIso(asg);
    if (row[col('เริ่มเมื่อ')]) {
      const st = asg + R.int(1, 48) * 3600000;
      row[col('เริ่มเมื่อ')] = bkkIso(Math.min(st, Date.now() - 3600000));
      if (row[col('ส่งเมื่อ')]) row[col('ส่งเมื่อ')] = bkkIso(Math.min(Date.now() - 60000, Math.min(st, Date.now() - 3600000) + R.weighted([[R.int(15, 90), 5], [R.int(90, 600), 3], [R.int(600, 4320), 2]]) * 60000));
    }
    row[col('updatedAt')] = row[col('ส่งเมื่อ')] || row[col('เริ่มเมื่อ')] || row[col('มอบหมายเมื่อ')];
  }
  // ขอเอกสาร: บางรายเลยกำหนด · บางรายผู้สมัครส่งกลับแล้ว (รอกรรมการเปิด)
  const docs = g.sheets.get('ขอเอกสารเพิ่ม');
  if (docs) {
    const DH = docs.rows[0];
    for (const l of ['ขอเมื่อ', 'กำหนดส่ง', 'ผู้สมัครส่งกลับเมื่อ', 'สถานะ']) if (DH.indexOf(l) < 0) throw new Error('seed-reviews: ไม่พบคอลัมน์ ' + l);
    docs.rows.slice(1).forEach((row, i) => {
      const asked = addDays(today, -R.int(3, 12));
      row[DH.indexOf('ขอเมื่อ')] = asked + 'T10:00:00';
      if (i % 3 === 0) row[DH.indexOf('กำหนดส่ง')] = addDays(today, -R.int(1, 3));
      else if (i % 3 === 1) {
        const back = bkkIso(Date.now() - R.int(2, 30) * 3600000);
        row[DH.indexOf('ผู้สมัครส่งกลับเมื่อ')] = back;
        row[DH.indexOf('สถานะ')] = 'ส่งกลับแล้ว';
        const rr = sh.rows.find((r) => r[0] === row[0]);
        rr[col('สถานะ')] = 'กำลังให้คะแนน';
        rr[col('updatedAt')] = back;
      }
    });
  }
  C.progressCacheClear_();
  return { assigned: plan.length, done: plan.filter((p) => p.st === 'done').length };
}
