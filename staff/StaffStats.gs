/**
 * สถิติรายข้อ (KBS-84): คะแนนที่ผู้สมัครประเมินตนเองเทียบกับคะแนนที่กรรมการให้ ทุกข้อของเกณฑ์ทั้ง 4 ประเภทรางวัล
 * ใช้ดูว่าผู้ประกอบการส่วนใหญ่ขาดเรื่องใด และเก็บเป็นข้อมูลพัฒนาผู้ประกอบการรอบต่อไป
 *
 * สิทธิ์ (ตรวจฝั่งเซิร์ฟเวอร์ทุกครั้ง):
 *  - ผู้ดูแล (admin)    ทุกคำขอที่ส่งแล้ว · คำขอที่กรรมการยังไม่ส่งผลมีเฉพาะส่วนที่ผู้สมัครประเมิน · ส่งออกได้
 *  - ผู้บริหาร (viewer) เฉพาะคำขอที่ส่งผลแล้ว (D9) คำขออื่นส่งไปแค่ไว้นับ
 *  - กรรมการ (reviewer) ดูไม่ได้
 * ไม่มีเลขคำขอ ชื่อ จังหวัด หรือข้อมูลติดต่อของผู้สมัครทั้งในข้อมูลที่ส่งไปหน้าเว็บและแท็บที่ส่งออก
 *
 * หน้าเว็บและแท็บส่งออกคิดตัวเลขด้วย statRows_/statItem_ ชุดเดียวกัน (staffSharedJs_ ส่งไปหน้าเว็บ)
 */

/** แท็บที่ส่งออกแยกตามปีของรางวัล รอบปีถัดไปจึงไม่เขียนทับสถิติของปีก่อน */
function statSheetName_() { return 'สถิติรายข้อ ' + String(getSetting_('awardYear', '2570')).trim(); }

function apiItemStats(token) {
  var me = requireStaff_(token, ['admin', 'viewer']);
  guardReviews_();
  return itemStats_(me.role === 'admin');
}

/* ---------------- รวบรวม ---------------- */

/**
 * {at (เวลาของข้อมูล), role, awards, rows, unreadable, sheet (แท็บที่จะส่งออก เฉพาะผู้ดูแล)}
 * awards: {A: [{title, max, items: [{id, type, title, max, options: [{id, label, points}]}]}], …}
 * rows: [{award, product, region (0 = ไม่รู้จังหวัด), done (กรรมการส่งผลแล้ว), v}] · v เรียงตามข้อใน awards
 *   v ของแต่ละข้อ = [ผู้สมัครต่ำสุด, สูงสุด, ตัวเลือกที่ผู้สมัครเลือก, กรรมการให้ (null = ไม่ได้ให้คะแนนข้อนี้), ตัวเลือกที่กรรมการเลือก]
 *   ข้อคุณสมบัติใช้ 1 = ผ่าน, 0 = ไม่ผ่าน · ไม่มี v = ยังไม่ส่งผล (ผู้บริหาร) หรืออ่านข้อมูลไม่ได้
 */
function itemStats_(forAdmin) {
  var revSh = staffSs_().getSheetByName(SHEET_REVIEWS);
  var rv = revSh && revSh.getLastRow() > 0 ? reviewRows_(revSh) : { byId: bag_() }, cases = caseRows_();
  var sh = sheet_(SHEET_APPS), last = sh.getLastRow();
  var filesBy = null, rows = [], unreadable = 0;
  (last < 2 ? [] : sh.getRange(2, 1, last - 1, APP_COLS.length).getValues()).forEach(function (r) {
    var o = rowToObj_(APP_COLS, r);
    var award = intakeAward_(o);
    if (!o.id || !award || o.status !== STATUS_SUBMITTED) return;
    var id = String(o.id), data = readJson_(o.json);
    var ok = !!data && typeof data === 'object';
    var ap = ok && data.applicant && typeof data.applicant === 'object' ? data.applicant : {};
    var rec = rv.byId[id], done = !!(rec && rec.obj.reviewer && rec.obj.statusKey === 'done');
    var prov = staffProvinceOf_(ap.province || o.province);
    var row = { award: award.code, product: intakeProduct_(ap, o.productType), region: (prov && qaRegionOf_(prov)) || 0, done: done };
    rows.push(row);
    if (!done && !forAdmin) return;
    try {
      var items = done ? reviewItemsOf_(rec.obj) : {}; // เซลล์ว่าง = ส่งผลโดยไม่มีคะแนนรายข้อ ไม่ใช่ข้อมูลเสีย (KBS-180)
      if (!ok || !items || typeof items !== 'object' || Array.isArray(items)) throw new Error('ข้อมูล JSON เสีย');
      if (done) items = caseMerge_(award, items, cases[id]);
      if (filesBy === null) filesBy = intakeFiles_();
      var fmap = bag_();
      (filesBy[id] || []).forEach(function (f) { (fmap[f.slot] = fmap[f.slot] || []).push(f); });
      row.v = statVector_(award, data, fmap, items, ap.productType, o.submittedAt);
    } catch (err) {
      unreadable++;
      console.warn('item stats: อ่านคะแนนของคำขอ ' + id + ' ไม่ได้ (' + (err && err.message || err) + ')');
    }
  });
  var awards = {};
  QA_AWARD_ORDER.forEach(function (k) {
    awards[QA_AWARDS[k].code] = QA_AWARDS[k].sections.map(function (s) {
      return { title: s.short || s.title, max: s.max, items: s.items.map(function (it) {
        return { id: it.id, type: it.type, title: it.title, max: it.max || 0, options: statOptions_(it) };
      }) };
    });
  });
  var out = { at: staffNow_(), role: forAdmin ? 'admin' : 'viewer', awards: awards, rows: rows, unreadable: unreadable };
  if (forAdmin) out.sheet = statSheetName_();
  return out;
}

/** ตัวเลือกของข้อพร้อมคะแนน · ข้อแบบระดับเพิ่ม "ต่ำกว่าเกณฑ์" · ข้อคุณสมบัติไม่มี (นับแค่ผ่าน/ไม่ผ่าน) */
function statOptions_(it) {
  if (it.type === 'gate') return [];
  if (it.type === 'level') {
    return it.levels.map(function (l) { return { id: l.id, label: l.label, points: l.lo + '–' + l.hi }; })
      .concat([{ id: 'below', label: 'ต่ำกว่าเกณฑ์', points: '0' }]);
  }
  return it.options.map(function (o) { return { id: o.id, label: o.label, points: String(o.points || 0) }; });
}

function statVector_(award, data, files, items, productType, submittedAt) {
  var self = reviewSelf_(award, data, files, submittedAt), answers = data.answers || {}, out = [];
  award.sections.forEach(function (sec) {
    sec.items.forEach(function (it) {
      var s = self[it.id], v = items[it.id] || null;
      if (it.type === 'gate') {
        out.push([s.ok ? 1 : 0, s.ok ? 1 : 0, [], v ? (v.pass ? 1 : 0) : null, []]);
        return;
      }
      var mine = it.type === 'checks' ? (answers[it.id] || {}).checks : [s.below ? 'below' : s.choice];
      var given = !v ? [] : it.type === 'checks' ? v.checks : [it.type === 'level' ? v.level : v.choice];
      out.push([s.lo, s.hi, statPicks_(it, mine), v ? reviewItemScore_(it, v, productType).score : null, statPicks_(it, given)]);
    });
  });
  return out;
}

/** เฉพาะตัวเลือกที่มีอยู่จริงในเกณฑ์ ไม่ซ้ำ */
function statPicks_(it, picked) {
  var list = Array.isArray(picked) ? picked : [];
  return statOptions_(it).map(function (o) { return o.id; }).filter(function (id) { return list.indexOf(id) >= 0; });
}

/* ---------------- สูตร (ใช้ทั้งเซิร์ฟเวอร์และหน้าเว็บ — ห้ามเรียกฟังก์ชันอื่นของเซิร์ฟเวอร์) ---------------- */

/** คำขอที่นับ · f = {region: 'all'|'1'..'13'|'none', product: 'all'|key, all: true = รวมที่กรรมการยังไม่ส่งผล} */
function statRows_(rows, award, f) {
  return rows.filter(function (r) {
    return r.award === award && r.v && (f.all || r.done) &&
      (f.region === 'all' || String(r.region || 'none') === f.region) && (f.product === 'all' || r.product === f.product);
  });
}

/**
 * สถิติของข้อที่ i จากคำขอชุดเดียวกันทั้งสองฝ่าย · ข้อที่กรรมการไม่ได้ให้คะแนน (ไม่ผ่านคุณสมบัติ) ไม่นับ
 * self, rv = ค่าเฉลี่ย (ผู้สมัครใช้กึ่งกลางของช่วงที่ประเมิน) · lower/same/higher = กรรมการให้ต่ำกว่า/อยู่ใน/สูงกว่าช่วงที่ประเมิน
 * selfPick, rvPick = {ตัวเลือก: จำนวนคำขอ} · selfNone, rvNone = ไม่ได้เลือกข้อใด
 * selfOnly = ดูเฉพาะที่ผู้สมัครประเมิน (นับทุกคำขอ)
 */
function statItem_(rows, i, selfOnly) {
  var s = { n: 0, self: null, rv: null, lower: 0, same: 0, higher: 0, selfPick: {}, rvPick: {}, selfNone: 0, rvNone: 0 };
  var mine = 0, given = 0;
  function count(into, ids) { ids.forEach(function (id) { into[id] = (into[id] || 0) + 1; }); }
  rows.forEach(function (r) {
    var v = r.v[i];
    if (!selfOnly && v[3] === null) return;
    s.n++;
    mine += (v[0] + v[1]) / 2;
    count(s.selfPick, v[2]);
    if (!v[2].length) s.selfNone++;
    if (selfOnly) return;
    given += v[3];
    count(s.rvPick, v[4]);
    if (!v[4].length) s.rvNone++;
    s[v[3] < v[0] ? 'lower' : v[3] > v[1] ? 'higher' : 'same']++;
  });
  if (s.n) {
    s.self = mine / s.n;
    if (!selfOnly) s.rv = given / s.n;
  }
  return s;
}

/* ---------------- ส่งออก (ผู้ดูแล) ---------------- */

/**
 * เขียนสถิติทุกข้อของทุกประเภทรางวัลลงแท็บ "สถิติรายข้อ <ปี>" (เขียนทับทุกครั้ง) นับเฉพาะคำขอที่ส่งผลแล้ว
 * filter: {region: 'all'|'1'..'13'|'none', product: 'all'|key}
 */
function apiItemStatsExport(token, filter) {
  var me = requireStaff_(token, ['admin']);
  var f = statFilter_(filter);
  guardReviews_();
  var d = itemStats_(true);
  var cols = [ // [หัวคอลัมน์, ความกว้าง px ตอนสร้างแท็บ]
    ['ประเภทรางวัล', 95], ['ด้าน', 150], ['ข้อ', 50], ['เกณฑ์', 380], ['คะแนนเต็ม', 80], ['จำนวนคำขอ', 85],
    ['ผู้สมัครประเมินตนเอง (เฉลี่ย)', 190], ['กรรมการให้ (เฉลี่ย)', 130], ['ส่วนต่าง', 75], ['กรรมการให้ (% ของคะแนนเต็ม)', 195],
    ['กรรมการให้ต่ำกว่าที่ประเมิน (คำขอ)', 220], ['ผ่านคุณสมบัติตามข้อมูลผู้สมัคร', 205], ['กรรมการให้ผ่านคุณสมบัติ', 165], ['ตัวเลือก (ผู้สมัคร / กรรมการ)', 620]
  ];
  var body = [], counted = [], total = 0;
  QA_AWARD_ORDER.forEach(function (k) {
    var code = QA_AWARDS[k].code, rows = statRows_(d.rows, code, f), i = 0;
    total += rows.length;
    counted.push(code + ' ' + rows.length);
    d.awards[code].forEach(function (sec) {
      sec.items.forEach(function (it) {
        var s = statItem_(rows, i++), gate = it.type === 'gate', has = s.n > 0 && !gate;
        var picks = it.options.map(function (o) { return o.label + ' (' + o.points + ' คะแนน) ' + (s.selfPick[o.id] || 0) + '/' + (s.rvPick[o.id] || 0); });
        if (!gate) picks.push('ไม่ได้เลือก ' + s.selfNone + '/' + s.rvNone);
        body.push([code, sec.title, it.id, it.title, gate ? '' : it.max, s.n,
          has ? round2_(s.self) : '', has ? round2_(s.rv) : '', has ? round2_(s.rv - s.self) : '', has ? round1_(s.rv / it.max * 100) : '',
          has ? s.lower : '', gate && s.n ? Math.round(s.self * s.n) : '', gate && s.n ? Math.round(s.rv * s.n) : '', picks.join(' · ')
        ].map(cellSafe_));
      });
    });
  });
  var prod = STAFF_PRODUCT_GROUPS.filter(function (p) { return p.key === f.product; })[0];
  var title = 'สถิติรายข้อ ผู้สมัครประเมินตนเองเทียบกับกรรมการ · ส่งออกเมื่อ ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') + ' น. โดย ' + (me.name || me.email) +
    ' · ตัวกรอง: เขตสุขภาพ ' + (f.region === 'all' ? 'ทุกเขต' : f.region === 'none' ? 'ไม่ระบุ' : f.region) + ' · ผลิตภัณฑ์ ' + (prod ? prod.label : 'ทั้งหมด') +
    ' · นับเฉพาะคำขอที่ส่งผลแล้ว ' + total + ' คำขอ (' + counted.join(', ') + ')' +
    (d.unreadable ? ' · อ่านข้อมูลไม่ได้ ' + d.unreadable + ' คำขอ ไม่ได้นับ' : '');
  var out = staffExport_(d.sheet, cols, title, body);
  out.count = total;
  return out;
}

function round2_(n) { return Math.round(n * 100) / 100; }

function statFilter_(filter) {
  var f = filter && typeof filter === 'object' && !Array.isArray(filter) ? filter : {};
  var region = String(f.region || 'all'), product = String(f.product || 'all');
  if (region !== 'all' && region !== 'none' && !Object.prototype.hasOwnProperty.call(QA_REGIONS, region)) throw new Error('ตัวกรองเขตสุขภาพไม่ถูกต้อง');
  if (product !== 'all' && !STAFF_PRODUCT_GROUPS.some(function (p) { return p.key === product; })) throw new Error('ตัวกรองประเภทผลิตภัณฑ์ไม่ถูกต้อง');
  return { region: region, product: product };
}
