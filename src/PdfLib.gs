/**
 * ตัวอ่าน PDF ของหน้าเว็บ — ใช้ร่วมกันระหว่างแอปผู้สมัครกับระบบเจ้าหน้าที่ (KBS-128)
 * Chrome/Edge ไม่แสดง PDF ในกรอบของ Apps Script (KBS-62) หน้าเว็บจึงวาดเองด้วย PdfView (pdf.html)
 * PDF.js บีบด้วย gzip เป็น base64 (tools/pdfjs.mjs) ไม่มีข้อมูลผู้สมัคร · ฟังก์ชันสาธารณะของแต่ละแอปตรวจการเข้าระบบก่อนเรียก
 */
function pdfLib_() {
  var read = function (name) { return include(name).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ''); };
  return { lib: read('pdflib'), worker: read('pdfworker') };
}
