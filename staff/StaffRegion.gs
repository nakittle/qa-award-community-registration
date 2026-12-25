/**
 * มอบหมายตามเขตสุขภาพ (KBS-141): คำขอไปหากรรมการของเขตที่สถานประกอบการตั้งอยู่
 * ผู้ดูแลที่ระบุเขตไว้นับเป็นคนของเขตนั้นเหมือนกรรมการ (KBS-161) · คำว่า "กรรมการ" ด้านล่างจึงรวมผู้ดูแลกลุ่มนี้
 *
 *  - เขตมีกรรมการ 1 คน        → ระบบมอบหมายให้คนนั้นเอง
 *  - เขตมีกรรมการมากกว่า 1 คน → คำขอขึ้นใน "งานของฉัน" ของทุกคนในเขต แล้วแบ่งกันเอง (รับเอง มอบหมายให้คนในเขต หรือส่งต่อ)
 *  - เขตยังไม่มีกรรมการ       → ผู้ดูแลมอบหมายที่หน้า "มอบหมายงาน" เหมือนเดิม
 *
 * นับเฉพาะกรรมการและผู้ดูแลที่ใช้งานอยู่และระบุเขตไว้ในแท็บ "เจ้าหน้าที่" · เว้นว่าง = ผู้ดูแลมอบหมายให้ได้ทุกเขต แต่ไม่ใช่ผู้รับผิดชอบเขตใด
 * เปิดใช้เมื่อตั้งวันเปิดรับ (openDate ในแท็บตั้งค่า) · ไม่ตั้งหรืออ่านไม่ได้ = ปิด
 * นับใบสมัครที่ส่งแล้วทุกใบ รวมใบที่ส่งก่อนวันเปิดรับ (KBS-167): เจ้าหน้าที่ที่ทดสอบก่อนเปิดรับเห็นคำขอของเขตตัวเองเหมือนตอนเปิดรับจริง
 * ทำตอนเปิด "งานของฉัน" หรือ "มอบหมายงาน" ไม่ทำตอนผู้สมัครส่งใบ เพราะ lock ของสองโปรเจกต์ไม่กันกัน
 * (อีเมลแจ้งกรรมการในเขตส่งจากแอปผู้สมัครตอนส่งใบ — notifyRegion_ ใน src/Api.gs)
 */

var REGION_BY = { email: 'ระบบ', role: 'ระบบ' }; // "มอบหมายโดย" และผู้แก้ในแท็บประวัติ
var REGION_SYNC_MAX = 50; // มอบหมายเองต่อการเปิดหน้า 1 ครั้ง ที่เหลือทำครั้งถัดไป (กันหน้าแรกรอนาน)

/** → {on: ตั้งวันเปิดรับแล้ว (false = ปิด), teams: {เขต: [กรรมการและผู้ดูแลที่ใช้งานอยู่และระบุเขตนี้]}} */
function regionPlan_() {
  var d = parseSettingDate_(getSetting_('openDate', ''));
  var teams = {}, seen = bag_();
  staffList_().forEach(function (s) {
    if (!s.email || !canReview_(s) || seen[s.email]) return;
    seen[s.email] = true;
    s.regions.forEach(function (r) { (teams[r] = teams[r] || []).push(s); });
  });
  return { on: !!d, teams: teams };
}

/** กรรมการที่รับผิดชอบคำขอนี้ตามเขต · ยังไม่ตั้งวันเปิดรับ หรือเขตไม่มีกรรมการ = [] */
function regionTeamOf_(plan, a) {
  return plan.on && plan.teams[a.region] || [];
}

/** คำขอของเขตที่ me กับคนอื่นดูแลร่วมกัน */
function regionShared_(plan, me, a) {
  var team = regionTeamOf_(plan, a);
  return team.length > 1 && team.some(function (s) { return s.email === me.email; });
}

/** เขตที่มีกรรมการคนเดียว: มอบหมายคำขอที่ยังไม่มีผู้ดูแลให้คนนั้น → แถวการให้คะแนนล่าสุด (รูปแบบของ reviewRows_) */
function regionSync_(apps, plan) {
  var sh = staffSs_().getSheetByName(SHEET_REVIEWS);
  var rv = sh ? reviewRows_(sh) : { byId: bag_(), list: [] };
  var todo = function (rows) {
    return apps.filter(function (a) {
      var r = rows.byId[a.id];
      return regionTeamOf_(plan, a).length === 1 && !(r && r.obj.reviewer);
    }).slice(0, REGION_SYNC_MAX);
  };
  if (!todo(rv).length) return rv;
  try {
    return withLock_(function () {
      var tabs = ensureReviewTabs_(), rows = reviewRows_(tabs.reviews), now = staffNow_();
      todo(rows).forEach(function (a) {
        var email = regionTeamOf_(plan, a)[0].email;
        assignRow_(tabs.reviews, rows.byId[a.id], a.id, email, REGION_BY.email, now);
        reviewLog_(tabs.log, REGION_BY, a.id, 'กรรมการ', '', email, 'มอบหมายตามเขตสุขภาพที่ ' + a.region);
      });
      return reviewRows_(tabs.reviews);
    });
  } catch (e) {
    console.warn('region assign: ' + e); // คิวไม่ว่าง → หน้าเว็บยังเปิดได้ มอบหมายตอนเปิดครั้งหน้า
    return rv;
  }
}

/** รหัสแทนอีเมลเพื่อนร่วมเขต (หน้าเว็บของกรรมการเห็นแค่ชื่อ) */
function regionKey_(email) { return sha256_('region:' + email).slice(0, 16); }

/** ชื่อเจ้าหน้าที่ที่หน้าเว็บของกรรมการเห็น (ไม่ส่งอีเมล) */
function staffLabel_(s) { return s && s.name || 'กรรมการ (ไม่ได้ใส่ชื่อ)'; }

/**
 * คำขอของเขตที่ me ดูแล ซึ่งคนอื่นถืออยู่ (KBS-169): งานของเขตเดียวกันต้องเห็นตลอดว่าใครกำลังทำ
 * รวมคนนอกเขตที่ผู้ดูแลมอบหมายให้ · ไม่รวมคำขอที่ยังรอแบ่ง (อยู่ใน region.pool แล้ว) · ไม่ตั้งวันเปิดรับ หรือ me ไม่ได้ระบุเขต = []
 * → [{id, award, product, name, productName, score, status, assignedAt, submittedAt, by: ชื่อคนที่ถืออยู่}] — ไม่มีอีเมล
 * score = คะแนนรวมล่าสุดของคนที่ถืออยู่ (KBS-171 ดู reviewListScore_) ไม่มีคะแนนรายข้อ
 * ไม่รวมคำขอที่ me ขอถอนตัวไว้ (มีส่วนได้เสีย): ไม่เห็นว่าใครทำต่อและคะแนนเท่าไร (KBS-179)
 * seen = {cases, load, gone} ตัวอ่านที่ใช้ร่วมกันใน apiMyWork
 */
function regionOthers_(me, plan, apps, rv, region, seen) {
  if (!plan.on || !canReview_(me) || !me.regions.length) return [];
  var pooled = bag_(), names = null, out = [];
  if (region) region.pool.forEach(function (a) { pooled[a.id] = true; });
  apps.forEach(function (a) {
    var r = rv.byId[a.id], by = r ? r.obj.reviewer : '';
    if (!by || by === me.email || pooled[a.id] || me.regions.indexOf(a.region) < 0) return;
    if ((seen.gone()[a.id] || {})[me.email]) return;
    if (!names) {
      names = bag_();
      staffList_().forEach(function (s) { if (s.email && !names[s.email]) names[s.email] = staffLabel_(s); });
    }
    out.push({
      id: a.id, award: a.award, product: a.product, name: a.name, productName: a.productName, score: reviewListScore_(a, r.obj, seen.cases[a.id], seen.load), status: r.obj.statusKey,
      assignedAt: dayKey_(r.obj.assignedAt), submittedAt: dayKey_(r.obj.submittedAt), by: names[by] || 'เจ้าหน้าที่ที่ไม่อยู่ในรายชื่อ'
    });
  });
  return out;
}

/**
 * ส่วน "คำขอในเขตที่รอแบ่งกัน" ของ "งานของฉัน" · ไม่ใช่กรรมการของเขตที่มีมากกว่า 1 คน = null
 * → {regions: เขตที่ดูแลร่วมกัน, pool: [{id, award, product, province, region, sent, name, productName, score}], mates: [{key, name, regions, load, me}]}
 * pool.score = ที่ผู้สมัครประเมินตนเอง (ยังไม่มีใครให้คะแนน · คนที่รับต่อจากคนที่ถอนตัวเริ่มใหม่) ข้อประวัติคดีใช้ผลของผู้ดูแลถ้าบันทึกแล้ว (KBS-179)
 */
function regionWork_(me, plan, apps, rv, seen) {
  if (!plan.on || !canReview_(me)) return null;
  var regions = me.regions.filter(function (r) { return (plan.teams[r] || []).length > 1; });
  if (!regions.length) return null;
  var load = bag_(), mates = [], listed = bag_(), pool = [];
  rv.list.forEach(function (r) {
    if (['todo', 'doing', 'waiting'].indexOf(r.obj.statusKey) >= 0) load[r.obj.reviewer] = (load[r.obj.reviewer] || 0) + 1;
  });
  regions.forEach(function (r) {
    plan.teams[r].forEach(function (s) {
      if (listed[s.email]) return;
      listed[s.email] = true;
      mates.push({ key: regionKey_(s.email), name: staffLabel_(s), regions: s.regions, load: load[s.email] || 0, me: s.email === me.email });
    });
  });
  mates.sort(function (a, b) { return b.me - a.me; });
  apps.forEach(function (a) {
    if (!regionShared_(plan, me, a)) return;
    var r = rv.byId[a.id], by = r ? r.obj.reviewer : '';
    if (by && (by === me.email || r.obj.statusKey !== 'withdraw')) return;
    if ((seen.gone()[a.id] || {})[me.email]) return; // ถอนตัวไว้แล้ว ไม่ต้องเห็นอีก
    pool.push({ id: a.id, award: a.award, product: a.product, province: a.province, region: a.region, sent: a.sent, name: a.name, productName: a.productName,
      score: reviewListScore_(a, null, seen.cases[a.id], seen.load) });
  });
  return { regions: regions, pool: pool, mates: mates };
}

/**
 * กรรมการแบ่งงานกันเองในเขต: รับเอง มอบหมายให้เพื่อนร่วมเขต หรือส่งต่องานของตัวเอง
 * ids: เลขคำขอ · who: key ของคนในเขต (regionWork_.mates) · reason: บังคับเมื่อส่งต่องานที่เริ่มให้คะแนนแล้ว
 * ทำได้เฉพาะคำขอที่ยังไม่มีผู้ดูแล คนก่อนขอถอนตัว หรือเป็นของตัวเองที่ยังไม่ส่งผล → ผลแบบเดียวกับ apiAssign
 * คำขอที่ตัวเองขอถอนตัวไว้ (มีส่วนได้เสีย) แบ่งหรือส่งต่อไม่ได้ ให้คนอื่นในเขตรับเองหรือผู้ดูแลมอบหมาย (KBS-179)
 */
function apiRegionAssign(token, ids, who, reason) {
  var me = requireStaff_(token, REVIEWER_ROLES); // ผู้ดูแลที่ระบุเขตแบ่งงานในเขตได้เหมือนกรรมการ (KBS-161)
  var wanted = assignWanted_(Array.isArray(ids) ? ids.map(function (id) { return { id: id }; }) : ids);
  var plan = regionPlan_(), to = null;
  me.regions.forEach(function (r) {
    (plan.teams[r] || []).forEach(function (s) { if (regionKey_(s.email) === String(who || '')) to = s; });
  });
  if (!to) throw new Error('ไม่พบกรรมการคนนี้ในเขตที่คุณดูแล กรุณาโหลดหน้านี้ใหม่');
  return assignTo_(me, to, wanted, reason, function (a, cur, status, withdrew) {
    if (!regionShared_(plan, me, a)) return 'ไม่ใช่คำขอที่กรรมการในเขตของคุณแบ่งกันเอง';
    if (withdrew[me.email]) return 'คุณขอถอนตัวจากคำขอนี้แล้ว จึงแบ่งหรือส่งต่อคำขอนี้ไม่ได้';
    if (cur && cur !== me.email && status !== 'withdraw') return 'มีคนในเขตดูแลคำขอนี้แล้ว กรุณาโหลดหน้านี้ใหม่';
    return '';
  });
}
