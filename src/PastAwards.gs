/**
 * ผลิตภัณฑ์ที่เคยได้รับรางวัล (KBS-183): ผลิตภัณฑ์ที่เคยได้รางวัลประเภทใดแล้ว ส่งสมัครประเภทเดิมอีกไม่ได้
 * ใช้กับรางวัลด้านผลิตภัณฑ์ 2 ประเภท: P (เศรษฐกิจฐานราก) และ E (ส่งออก) · เคยได้ P สมัคร E ได้ และกลับกัน · A และ B ไม่ใช้กฎนี้
 *
 * รายชื่ออยู่ในแท็บ SHEET_PAST_AWARDS ของ Sheet (ทีมงานเพิ่ม แก้ ลบเองได้ ไม่ต้อง deploy · ไม่เก็บในโค้ด เพราะ repo เปิดสาธารณะ)
 * จับคู่ด้วยเลขสารบบ/เลขอนุญาตเท่านั้น หลังล้างรูปแบบทั้งสองฝั่ง (pastRegKeys_) · ไม่เทียบชื่อ เพราะพิมพ์ไม่เหมือนกันได้
 * ตรวจตอนเปิด บันทึก และส่งใบสมัคร: เปิดกับบันทึกส่งคำเตือนกลับหน้าเว็บ · ส่ง = ปฏิเสธ (submitProblems_ ใน Api.gs)
 * อ่านแท็บไม่ได้ หรือไม่มีแท็บ = ไม่บล็อกใคร (ผู้สมัครทั้งหมดต้องยังส่งได้) และไม่ทำให้บันทึกล้ม
 */

var SHEET_PAST_AWARDS = 'ผลิตภัณฑ์ที่เคยได้รับรางวัล';
/** หัวคอลัมน์ที่เมนูตั้งค่าระบบสร้างให้ · ระบบใช้ 3 คอลัมน์แรก ที่เหลือไว้ให้ทีมงานอ่าน */
var PAST_AWARD_HEADERS = ['เลขสารบบ/เลขอนุญาต', 'รางวัลที่ได้รับ', 'ปีที่ได้รับ (พ.ศ.)', 'ผลิตภัณฑ์', 'สถานประกอบการ', 'จังหวัด'];
/** รหัสรางวัลที่ใช้กฎนี้ → คำในช่อง "รางวัลที่ได้รับ" (ใส่รหัส P หรือ E ตรง ๆ ก็ได้) */
var PAST_AWARD_NAMES = { P: /เศรษฐกิจฐานราก/, E: /ส่งออก/ };
var PAST_AWARD_TTL = 300; // วินาที — แก้แท็บแล้วมีผลภายใน 5 นาที (บันทึกอัตโนมัติไม่ต้องอ่านแท็บทุกครั้ง)
var PAST_KEY_MIN = 5; // เลขที่ล้างแล้วสั้นกว่านี้ไม่ใช้เทียบ (กันจับคู่ผิดจากข้อความสั้น ๆ)
var PAST_HEAD_ROWS = 5; // หาแถวหัวคอลัมน์ใน 5 แถวแรก (วางจาก Excel ที่มีบรรทัดชื่อเรื่องได้)

/** เลขไทยและเลขเต็มความกว้าง → เลขอารบิก */
function pastDigits_(s) {
  return String(s == null ? '' : s).replace(/[๐-๙０-９]/g, function (c) {
    var n = c.charCodeAt(0);
    return String(n >= 0xFF10 ? n - 0xFF10 : n - 0x0E50);
  });
}

/** เหลือเฉพาะตัวเลขและตัวอักษรอังกฤษพิมพ์ใหญ่ (ตัดช่องว่าง ขีด จุด ทับ วงเล็บ และข้อความไทย เช่น "อย." "เลขที่") */
function pastClean_(s) {
  return pastDigits_(s).toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/**
 * ข้อความในช่องเลขสารบบ/เลขอนุญาต → เลขที่ใช้เทียบ (ไม่ซ้ำ)
 *  - ทั้งช่อง และแต่ละส่วนที่คั่นด้วย , ; ขึ้นบรรทัดใหม่ "และ" "หรือ" (กรอกหลายเลขในช่องเดียว)
 *  - เลข 13 หลักที่อยู่ในข้อความ (เลขสารบบอาหารและเลขที่ใบรับจดแจ้งเครื่องสำอาง) แม้มีคำอื่นติดมา เช่น "FDA No. 10-1-12345-6-0001"
 */
function pastRegKeys_(text) {
  var t = pastDigits_(text), seen = Object.create(null), out = [];
  var add = function (k) { if (k.length >= PAST_KEY_MIN && !seen[k]) { seen[k] = true; out.push(k); } };
  add(pastClean_(t));
  t.split(/[,;\n\r]|และ|หรือ/).forEach(function (part) { add(pastClean_(part)); });
  (t.match(/\d(?:[\s.\-\u2010-\u2015\/]*\d){12}/g) || []).forEach(function (m) { add(m.replace(/\D/g, '')); });
  return out;
}

/** ค่าในช่อง "รางวัลที่ได้รับ" → 'P' | 'E' | '' */
function pastAwardCode_(v) {
  var s = String(v == null ? '' : v).trim();
  var up = s.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(PAST_AWARD_NAMES, up)) return up;
  var hit = Object.keys(PAST_AWARD_NAMES).filter(function (k) { return PAST_AWARD_NAMES[k].test(s); });
  return hit.length === 1 ? hit[0] : '';
}

/**
 * อ่านแท็บรายชื่อ → {P: {เลขที่ล้างแล้ว: ปีล่าสุด}, E: {...}, rows: จำนวนแถวที่ใช้ได้, problem: '' | สาเหตุที่ใช้รายชื่อไม่ได้}
 * หาคอลัมน์จากคำในหัวคอลัมน์ ไม่ยึดตำแหน่ง: วางจากไฟล์ Excel ของกองที่ลำดับคอลัมน์ต่างออกไปก็อ่านได้
 */
function pastAwardsRead_() {
  var out = { P: {}, E: {}, rows: 0, problem: '' };
  var sh = ss_().getSheetByName(SHEET_PAST_AWARDS);
  if (!sh) { out.problem = 'ไม่มีแท็บ "' + SHEET_PAST_AWARDS + '"'; return out; }
  var last = sh.getLastRow(), width = Math.min(sh.getLastColumn(), 30);
  if (last < 2 || width < 2) return out;
  var values = sh.getRange(1, 1, last, width).getValues();
  var find = function (row, re, skip) {
    for (var c = 0; c < row.length; c++) if (c !== skip && re.test(String(cellValue_(row[c]) == null ? '' : cellValue_(row[c])))) return c;
    return -1;
  };
  var head = -1, iReg = -1, iAward = -1, iYear = -1;
  for (var r = 0; r < Math.min(PAST_HEAD_ROWS, values.length) && head < 0; r++) {
    iReg = find(values[r], /เลขสารบบ|เลขอนุญาต|เลขที่จดแจ้ง|ทะเบียนตำรับ/, -1);
    iAward = iReg < 0 ? -1 : find(values[r], /รางวัล/, iReg);
    if (iReg >= 0 && iAward >= 0) { head = r; iYear = find(values[r], /ปี/, iAward); }
  }
  if (head < 0) { out.problem = 'แท็บ "' + SHEET_PAST_AWARDS + '" ไม่มีหัวคอลัมน์ "' + PAST_AWARD_HEADERS[0] + '" และ "' + PAST_AWARD_HEADERS[1] + '"'; return out; }
  for (var i = head + 1; i < values.length; i++) {
    var code = pastAwardCode_(cellValue_(values[i][iAward]));
    var keys = pastRegKeys_(cellValue_(values[i][iReg]));
    if (!code || !keys.length) continue;
    var year = iYear < 0 ? '' : pastDigits_(cellValue_(values[i][iYear])).replace(/[^0-9]/g, '').slice(0, 4);
    out.rows++;
    keys.forEach(function (k) {
      var had = Object.prototype.hasOwnProperty.call(out[code], k) ? String(out[code][k]) : null;
      if (had === null || year > had) out[code][k] = year; // ได้หลายปี เก็บปีล่าสุด
    });
  }
  return out;
}

/** รายชื่อที่จำไว้ PAST_AWARD_TTL วินาที · อ่านไม่ได้ = รายชื่อว่าง (ไม่บล็อกใคร) */
function pastAwards_() {
  var cache = CacheService.getScriptCache(), key = 'pastAwards:1';
  var hit = null;
  try { hit = JSON.parse(cache.get(key) || 'null'); } catch (e) { hit = null; }
  if (hit && hit.P && hit.E) return hit;
  var out;
  try {
    out = pastAwardsRead_();
  } catch (e) {
    console.warn('past awards: ' + e);
    return { P: {}, E: {}, rows: 0, problem: 'อ่านแท็บ "' + SHEET_PAST_AWARDS + '" ไม่ได้' };
  }
  try { cache.put(key, JSON.stringify(out), PAST_AWARD_TTL); } catch (e2) { /* ใหญ่เกินหรือแคชขัดข้อง = อ่านใหม่ครั้งหน้า */ }
  return out;
}

/**
 * ผลิตภัณฑ์ของใบสมัครนี้เคยได้รางวัลประเภทเดียวกับที่กำลังสมัครไหม → null | {year, text}
 * award = รายการใน QA_AWARDS · applicant = ข้อมูลผู้สมัครในใบ (ใช้ช่อง productRegNo) · text = ข้อความถึงผู้สมัคร ไม่มีชื่อจากรายชื่อ
 */
function pastAwardOf_(award, applicant) {
  if (!award || !Object.prototype.hasOwnProperty.call(PAST_AWARD_NAMES, award.code)) return null;
  var keys = pastRegKeys_(applicant && applicant.productRegNo);
  if (!keys.length) return null;
  var map = pastAwards_()[award.code] || {};
  for (var i = 0; i < keys.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(map, keys[i])) continue;
    var year = String(map[keys[i]] || '');
    return {
      year: year,
      text: 'ผลิตภัณฑ์เลขสารบบนี้เคยได้รับรางวัล' + award.short + (year ? ' เมื่อปี ' + year : '') + ' แล้ว จึงสมัครรางวัลประเภทนี้อีกไม่ได้ ' +
        'สมัครด้วยผลิตภัณฑ์อื่น หรือสมัครรางวัลประเภทอื่นได้ ถ้าเห็นว่าข้อมูลไม่ถูกต้อง กรุณาติดต่อเจ้าหน้าที่'
    };
  }
  return null;
}

/** pastAwardOf_ สำหรับแถวใบสมัคร (obj) — ประเภทรางวัลผิดหรืออ่านรายชื่อไม่ได้ = null ไม่ทำให้คำสั่งหลักล้ม */
function pastAwardFor_(obj, applicant) {
  try {
    return pastAwardOf_(award_(obj.award), applicant);
  } catch (e) {
    console.warn('past award ' + (obj && obj.id) + ': ' + e);
    return null;
  }
}
