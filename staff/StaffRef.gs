/**
 * ข้อมูลอ้างอิงของระบบเจ้าหน้าที่ (ไม่มีข้อมูลผู้สมัคร)
 *  - จังหวัด 77 จังหวัด (สะกดเหมือนรายการในฟอร์มผู้สมัคร src/js_form.html — มีเทสต์ตรวจ)
 *  - เขตสุขภาพ 1–13: ใช้ QA_REGIONS จาก src/Regions.gs (ไฟล์ร่วม)
 *  - ข้อมูลผู้สมัครที่ต้องกรอก (เหมือน REQUIRED_APPLICANT ใน src/Api.gs — มีเทสต์ตรวจ)
 */

// จังหวัด → เขตสุขภาพ อยู่ใน src/Regions.gs (QA_REGIONS) ใช้ร่วมกับแอปผู้สมัคร

/** [{name, region}] เรียงตามชื่อ */
function staffProvinces_() {
  var out = [];
  Object.keys(QA_REGIONS).forEach(function (r) {
    QA_REGIONS[r].forEach(function (p) { out.push({ name: p, region: Number(r) }); });
  });
  out.sort(function (a, b) { return a.name.localeCompare(b.name, 'th'); });
  return out;
}

/** ชื่อจังหวัดที่ผู้สมัครพิมพ์ → ชื่อในรายการ หรือ '' ถ้าไม่ตรง (index ไม่ใช้แล้ว — คงไว้ให้ผู้เรียกเดิม) */
function staffProvinceOf_(v, index) {
  return qaProvinceOf_(v);
}

var STAFF_REQUIRED_APPLICANT = ['productType', 'name', 'chairman', 'address', 'province', 'siteLicense',
  'establishedDate', 'productName', 'productRegNo', 'coordinator', 'phone'];

/** กลุ่มประเภทผลิตภัณฑ์ใน Dashboard (สมุนไพรแยกใช้ภายนอก/ภายใน) */
var STAFF_PRODUCT_GROUPS = [
  { key: 'food', label: 'อาหาร' },
  { key: 'herb_external', label: 'สมุนไพร (ใช้ภายนอก)' },
  { key: 'herb_internal', label: 'สมุนไพร (ใช้ภายใน)' },
  { key: 'herb', label: 'สมุนไพร (ยังไม่เลือกรูปแบบ)' },
  { key: 'cosmetic', label: 'เครื่องสำอาง' },
  { key: 'hazard', label: 'วัตถุอันตราย' },
  { key: 'none', label: 'ยังไม่ระบุประเภท' },
  { key: 'other', label: 'ไม่อยู่ในรายการ / อ่านไม่ได้' } // ค่าแปลกจากผู้สมัคร (KBS-40)
];

/** ขั้นที่ร่างค้าง (นับเฉพาะขั้นแรกที่ยังไม่ครบ ผลรวม = จำนวนร่าง) */
var STAFF_FUNNEL = [
  { key: 'applicant', label: 'ข้อมูลผู้สมัครยังไม่ครบ', hint: 'รวมจังหวัดที่ไม่อยู่ในรายการ' },
  { key: 'gates', label: 'คุณสมบัติเบื้องต้นยังไม่ครบ' },
  { key: 'files', label: 'ไฟล์จำเป็นหรือข้อที่ต้องตอบยังไม่ครบ', hint: 'รวมร่างที่มีข้อเข้าข่ายตัดสิทธิ์ หรือตัวเลขไม่ถูกต้อง' },
  { key: 'ready', label: 'พร้อมส่งแต่ยังไม่กดส่ง' }
];
