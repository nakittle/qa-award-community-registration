/**
 * โหมดนำเสนอต่อคณะกรรมการใหญ่ (KBS-105): ทีละสถานประกอบการ แทน PowerPoint ที่ผู้สมัครเคยทำเอง
 * ภาพประกอบ 3 ภาพ (KBS-104) และแบบฟอร์มประวัติความเป็นมา → ทุกข้อเรียงตามเกณฑ์ พร้อมไฟล์แนบ คะแนนล่าสุด และความเห็น (KBS-120) → สรุป
 *
 * สิทธิ์ (ตรวจฝั่งเซิร์ฟเวอร์ทุกครั้ง): ผู้ดูแลและผู้บริหาร · เฉพาะคำขอที่กรรมการส่งผลแล้ว (D9 — ผู้บริหารเห็นชื่อเฉพาะคำขอที่เสร็จสิ้น)
 * ไม่ส่งข้อมูลติดต่อหรือที่อยู่ของผู้สมัคร และไม่ส่งอีเมลกรรมการ · ไฟล์ส่งผ่านเว็บแอป (base64) ไม่เปิดแชร์ใน Drive
 */
var PRESENT_ROLES = ['admin', 'viewer'];

function presentAward_(code) {
  var c = String(code == null ? '' : code).trim();
  for (var i = 0; i < QA_AWARD_ORDER.length; i++) if (QA_AWARDS[QA_AWARD_ORDER[i]].code === c) return QA_AWARDS[QA_AWARD_ORDER[i]];
  throw new Error('ประเภทรางวัลไม่ถูกต้อง');
}

/** คำขอของประเภทนี้ที่ส่งผลแล้ว เรียงคะแนนมากไปน้อย (ใช้ข้อมูลชุดเดียวกับหน้าติดตามการให้คะแนน) */
function apiPresentList(token, awardCode, opts) {
  requireStaff_(token, PRESENT_ROLES);
  var award = presentAward_(awardCode);
  var full = progressCached_(!!(opts && opts.refresh));
  var apps = full.apps.filter(function (a) { return a.award === award.code && a.st === 'done' && typeof a.total === 'number'; })
    .map(function (a) {
      return { id: a.id, name: a.name || '', product: a.product, province: a.province, region: a.province ? qaRegionOf_(a.province) : 0,
        total: a.total, result: a.result || '', upd: a.upd || '', secs: (a.secs || []).map(function (s) { return s[1]; }) };
    });
  apps.sort(function (x, y) { return y.total - x.total || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0); });
  return {
    generatedAt: full.generatedAt, award: { code: award.code, title: award.title, short: award.short },
    threshold: reviewThreshold_(award.code), sections: full.sections[award.code], apps: apps
  };
}

/** ตรวจสิทธิ์ + คำขอต้องส่งผลแล้ว */
function presentAccess_(token, appId) {
  var ax = reviewAccess_(token, appId, PRESENT_ROLES);
  if (ax.rec.obj.statusKey !== 'done') throw new Error('คำขอ ' + ax.id + ' กรรมการยังไม่ส่งผล ยังนำเสนอไม่ได้');
  return ax;
}

/** ชื่อตัวเลือก/ระดับที่กรรมการเลือก */
function presentLabel_(it, v) {
  if (!v) return '';
  if (it.type === 'gate') return v.pass ? 'ผ่าน' : 'ไม่ผ่าน';
  if (it.type === 'checks') return (v.checks || []).map(function (c) { return (reviewOption_(it, c) || {}).label || ''; }).filter(String).join(' · ');
  if (it.type === 'level') {
    if (v.level === 'below') return 'ต่ำกว่าเกณฑ์';
    return ((it.levels || []).filter(function (l) { return l.id === v.level; })[0] || {}).label || '';
  }
  return (reviewOption_(it, v.choice) || {}).label || '';
}

/** ที่ผู้สมัครเลือกในใบสมัคร (r = ผลประเมินตนเองจาก reviewSelf_) · ข้อเลือกได้หลายรายการ: เฉพาะรายการที่กรรมการไม่ได้เลือกตาม (รายการที่ตรงกันอยู่ใน label แล้ว) */
function presentSelfLabel_(it, a, r, v) {
  if (it.type === 'checks') return ((a && a.checks) || []).filter(function (c) { return ((v && v.checks) || []).indexOf(c) < 0; }).map(function (c) { return (reviewOption_(it, c) || {}).label || ''; }).filter(String).join(' · ');
  if (it.type === 'level') return ((it.levels || []).filter(function (l) { return l.id === r.choice; })[0] || {}).label || '';
  return (reviewOption_(it, it.type === 'gate' ? a && a.choice : r.choice) || {}).label || '';
}

function presentFiles_(list, slot) {
  return (list || []).map(function (f) { return { id: f.id, name: f.name, sizeKb: f.sizeKb, slot: slot || '', extra: !!f.extra }; });
}

/** ไฟล์ของช่องที่ขอใหม่ได้: ไฟล์ที่ส่งเพิ่มล่าสุดมาก่อน (สไลด์ภาพรวมใช้ไฟล์แรก) ไฟล์เดิมลบไม่ได้จึงยังอยู่ต่อท้าย (KBS-111) */
function presentNewest_(list, slot) {
  list = list || [];
  return presentFiles_(list.filter(function (f) { return f.extra; }).reverse().concat(list.filter(function (f) { return !f.extra; })), slot);
}

/** ข้อมูลของฟอร์มปรับคะแนนบนสไลด์ (KBS-134): ค่าดิบที่บันทึกไว้ และตัวเลือกตามเกณฑ์ · ส่งให้ผู้ดูแลเท่านั้น */
function presentEdit_(it, v, productType) {
  var out = { v: v || null };
  if (it.type !== 'gate' && it.options) out.options = it.options.map(function (o) { return { id: o.id, label: o.label, points: o.points || 0, dq: !!o.disqualify }; });
  if (it.levels) {
    out.levels = it.levels.map(function (l) { return { id: l.id, label: l.label, lo: l.lo, hi: l.hi }; });
    out.belowDq = (it.belowDisqualify || []).indexOf(productType) >= 0;
  }
  return out;
}

/** รายละเอียด 1 สถานประกอบการสำหรับสไลด์ · ผู้ดูแลได้ edit เพิ่ม (บันทึกผ่าน apiReviewSave ตัวเดิม ซึ่งตรวจสิทธิ์ เหตุผล และการแก้ชนกันเอง) */
function apiPresentApp(token, appId) {
  var ax = presentAccess_(token, appId);
  var items = readJson_(ax.rec.obj.items), canEdit = ax.staff.role === 'admin';
  if (!items || typeof items !== 'object' || Array.isArray(items)) throw new Error('อ่านคะแนนของคำขอ ' + ax.id + ' ไม่ได้ กรุณาแจ้งผู้ดูแลระบบ');
  var files = reviewFilesMap_(ax.id, docReqFirstAt_(docReqRows_(ax.tabs.docs, ax.id)));
  var self = reviewSelf_(ax.award, ax.data, files, ax.app.submittedAt);
  var sum = reviewSummary_(ax.award, items, ax.productType);
  var ap = ax.applicant, prov = staffProvinceOf_(ap.province || ax.app.province) || '';
  var answers = ax.data.answers || {}, history = [];
  var sections = ax.award.sections.map(function (sec, si) {
    var sr = sum.sections[si];
    return {
      title: sec.short || sec.title, max: sec.max, score: sr.score,
      items: sec.items.map(function (it) {
        var v = items[it.id], s = self[it.id] || {};
        var out = { id: it.id, title: it.title, type: it.type, max: it.max || 0, label: presentLabel_(it, v), note: v && v.note ? String(v.note) : '',
          selfLabel: presentSelfLabel_(it, answers[it.id], s, v), info: [], files: [], slots: 0 };
        (it.fields || []).forEach(function (f) {
          var t = String((answers[it.id] || {})[f.key] || '').trim();
          if (t) out.info.push({ label: f.label, text: t.slice(0, 300) });
        });
        (it.files || []).forEach(function (fd) {
          // แบบฟอร์มประวัติเป็นไฟล์ของข้อเกณฑ์ (A 4.1 · B 1 · P 3.5 · E 3.10) แต่นำเสนอเป็นลำดับแรกของราย ไม่ขึ้นซ้ำในข้อนั้น (KBS-120)
          if (fd.profile) { out.history = true; history = history.concat(presentNewest_(files[fd.key], fd.label)); }
          else { out.slots++; out.files = out.files.concat(presentFiles_(files[fd.key], fd.label)); }
        });
        if (it.type === 'gate') { out.pass = v ? !!v.pass : null; out.selfOk = !!s.ok; }
        else {
          var r = v ? reviewItemScore_(it, v, ax.productType) : null;
          out.rv = r ? r.score : null;
          out.dq = !!(r && r.disqualify);
          out.self = { lo: s.lo || 0, hi: s.hi || 0, answered: !!s.answered };
        }
        if (canEdit) out.edit = presentEdit_(it, v, ax.productType);
        return out;
      })
    };
  });
  var res = {
    app: { id: ax.id, name: String(ap.name || ax.app.name || '').slice(0, 120), productName: String(ap.productName || '').slice(0, 200),
      product: intakeProduct_(ap, ax.app.productType), province: prov, region: prov ? qaRegionOf_(prov) : 0, submittedAt: dayKey_(ax.app.submittedAt) },
    award: { code: ax.award.code, title: ax.award.title, short: ax.award.short },
    total: sum.total, max: sum.max, result: sum.result, threshold: reviewThreshold_(ax.award.code),
    gates: { total: sum.gates.total, pass: sum.gates.pass }, disqualify: sum.disqualify,
    comment: String(ax.rec.obj.comment || ''),
    photos: (ax.award.photos || []).map(function (p) { return { key: p.key, label: p.label, files: presentNewest_(files[p.key], p.label) }; }),
    history: history, sections: sections
  };
  if (canEdit) res.edit = { base: String(ax.rec.obj.updatedAt || ''), noteBelowSelf: reviewNoteBelowSelfOn_() };
  return res;
}

/** ไฟล์ของคำขอที่ส่งผลแล้ว (ภาพประกอบ / หลักฐาน) */
function apiPresentFile(token, appId, fileId) {
  return reviewFileOut_(presentAccess_(token, appId), fileId);
}

/** ตัวอ่าน PDF ของสไลด์และหน้าให้คะแนน (PdfLib.gs) */
function apiPresentPdfLib(token) {
  requireStaff_(token); // ทุกบทบาท: กรรมการใช้ในหน้าให้คะแนน (KBS-124) · ไม่มีข้อมูลผู้สมัคร
  return pdfLib_();
}
