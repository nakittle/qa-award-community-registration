// ตัวช่วยเทสต์เรื่องผลตรวจประวัติคดีของผู้ดูแล (KBS-142) — ข้อมูลปลอมเท่านั้น

const TAB = 'ตรวจประวัติคดี';

/** คะแนนสูงสุดทุกข้อที่กรรมการให้ได้ (ไม่รวมข้อที่ผู้ดูแลตรวจ) */
export function fullScore(award, note = 'ทดสอบ') {
  const out = {};
  for (const s of award.sections) for (const it of s.items) {
    if (it.adminCheck) continue;
    if (it.type === 'gate') out[it.id] = { pass: true };
    else if (it.type === 'checks') out[it.id] = { checks: it.options.map((o) => o.id), note };
    else if (it.type === 'level') out[it.id] = { level: it.levels[0].id, score: it.levels[0].hi, note };
    else out[it.id] = { choice: it.options.filter((o) => !o.disqualify)[0].id, note };
  }
  return out;
}

export function clearCases(g) { g.sheets.delete(TAB); }

/** ทุกคำขอที่ส่งแล้ว "ไม่พบประวัติ" — ให้เทสต์ของหน้าอื่นมีผลรางวัลครบโดยไม่ต้องผ่านหน้าตรวจประวัติคดี */
export function allClean(g, at = '2026-12-18T09:00:00') {
  const C = g.ctx, apps = g.sheets.get(C.SHEET_APPS), st = C.colIndex_(C.APP_COLS, 'status');
  C.ensureTab_(C.SHEET_CASES, C.CASE_COLS);
  const sh = g.sheets.get(TAB);
  sh.rows.length = 1;
  for (const r of apps.rows.slice(1)) {
    if (r[st] === C.STATUS_SUBMITTED) sh.rows.push(C.objToRow_(C.CASE_COLS, { appId: r[0], result: C.CASE_RESULT.clean, note: '', by: 'admin@example.com', at }));
  }
}
