/**
 * โหมดนำเสนอต่อคณะกรรมการใหญ่ (KBS-105): ทีละสถานประกอบการ แทน PowerPoint ที่ผู้สมัครเคยทำเอง
 * ภาพประกอบ 3 ภาพ (KBS-104) · คะแนนรวมเทียบเส้นรางวัล · คะแนนรายข้อ (ประเมินตนเอง / กรรมการ) · ความเห็นกรรมการ · ไฟล์หลักฐาน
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

function presentFiles_(list) {
  return (list || []).map(function (f) { return { id: f.id, name: f.name, sizeKb: f.sizeKb }; });
}

/** ภาพของช่อง: ภาพที่ส่งเพิ่มล่าสุดมาก่อน (สไลด์ใช้ไฟล์แรก) ภาพเดิมลบไม่ได้จึงยังอยู่ต่อท้าย (KBS-111) */
function presentPhotos_(list) {
  list = list || [];
  return presentFiles_(list.filter(function (f) { return f.extra; }).reverse().concat(list.filter(function (f) { return !f.extra; })));
}

/** รายละเอียด 1 สถานประกอบการสำหรับสไลด์ */
function apiPresentApp(token, appId) {
  var ax = presentAccess_(token, appId);
  var items = readJson_(ax.rec.obj.items);
  if (!items || typeof items !== 'object' || Array.isArray(items)) throw new Error('อ่านคะแนนของคำขอ ' + ax.id + ' ไม่ได้ กรุณาแจ้งผู้ดูแลระบบ');
  var files = reviewFilesMap_(ax.id, docReqFirstAt_(docReqRows_(ax.tabs.docs, ax.id)));
  var self = reviewSelf_(ax.award, ax.data, files, ax.app.submittedAt);
  var sum = reviewSummary_(ax.award, items, ax.productType);
  var ap = ax.applicant, prov = staffProvinceOf_(ap.province || ax.app.province) || '';
  var sections = ax.award.sections.map(function (sec, si) {
    var sr = sum.sections[si];
    return {
      title: sec.short || sec.title, max: sec.max, score: sr.score,
      items: sec.items.map(function (it) {
        var v = items[it.id], s = self[it.id] || {};
        var out = { id: it.id, title: it.title, type: it.type, max: it.max || 0, label: presentLabel_(it, v), note: v && v.note ? String(v.note) : '',
          files: [] };
        (it.files || []).forEach(function (fd) { out.files = out.files.concat(presentFiles_(files[fd.key])); });
        if (it.type === 'gate') { out.pass = v ? !!v.pass : null; out.selfOk = !!s.ok; }
        else {
          var r = v ? reviewItemScore_(it, v, ax.productType) : null;
          out.rv = r ? r.score : null;
          out.dq = !!(r && r.disqualify);
          out.self = { lo: s.lo || 0, hi: s.hi || 0, answered: !!s.answered };
        }
        return out;
      })
    };
  });
  return {
    app: { id: ax.id, name: String(ap.name || ax.app.name || '').slice(0, 120), productName: String(ap.productName || '').slice(0, 200),
      product: intakeProduct_(ap, ax.app.productType), province: prov, region: prov ? qaRegionOf_(prov) : 0, submittedAt: dayKey_(ax.app.submittedAt) },
    award: { code: ax.award.code, title: ax.award.title, short: ax.award.short },
    total: sum.total, max: sum.max, result: sum.result, threshold: reviewThreshold_(ax.award.code),
    gates: { total: sum.gates.total, pass: sum.gates.pass }, disqualify: sum.disqualify,
    comment: String(ax.rec.obj.comment || ''),
    photos: (ax.award.photos || []).map(function (p) { return { key: p.key, label: p.label, files: presentPhotos_(files[p.key]) }; }),
    sections: sections
  };
}

/** ไฟล์ของคำขอที่ส่งผลแล้ว (ภาพประกอบ / หลักฐาน) */
function apiPresentFile(token, appId, fileId) {
  return reviewFileOut_(presentAccess_(token, appId), fileId);
}
