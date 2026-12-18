# ฟังก์ชันหน้าเว็บ (Front-end)
กลับ: [[QA Award 2570 - ภาพรวม]]

หน้าเว็บเป็นหน้าเดียว สลับมุมมอง: หน้าแรก (home) → คำขอของฉัน (portal) → ใบสมัคร (form)

## assets.html — `QA_IMG` (รูปที่ฝังในหน้าเว็บ)
- `QA_IMG.fda` โลโก้ อย. · `QA_IMG.award` ตราเหรียญ อย. ควอลิตี้ อวอร์ด — เป็น data URI สร้างจาก `assets/` ด้วย `npm run assets` (**ห้ามแก้ไฟล์นี้เอง**)
- ฝังแทนการลิงก์ เพราะเว็บ อย. ไม่ให้เว็บอื่นโหลดรูป (`Cross-Origin-Resource-Policy: same-origin`)

## js_core.html — `App` (ส่วนกลาง)
- `api(name, …args)` เรียกฟังก์ชันเซิร์ฟเวอร์ คืน Promise
- `ask(ข้อความ, ปุ่ม)` กล่องยืนยันในหน้าเว็บ (**ใช้แทน confirm()** ซึ่งอาจถูกบล็อกใน iframe ของ Apps Script)
- `toast(ข้อความ, isErr)` แจ้งเตือนมุมล่าง · `errMsg(e)` ข้อความ error ภาษาไทย (แปลงข้อความอังกฤษของ Google เช่น `NetworkError`, `too many simultaneous invocations` เป็นภาษาไทย)
- `saveEmail(email, remember)` / `clearEmail()` จำอีเมล: ค่าเริ่มต้นจำเฉพาะแท็บนี้ (ปิดแท็บแล้วหาย) จำถาวรเฉพาะเมื่อติ๊ก "จำอีเมลไว้ในเครื่องนี้"
- `thDate(iso)` วันที่แบบไทย 1 พ.ค. 2553 · `range(lo, hi)` แสดง 9–10 · `num(n)` ใส่ลูกน้ำ
- `logo(cls)` โลโก้หัว/ท้ายเว็บ: `logoUrl` ในแท็บตั้งค่า ถ้าว่างใช้ `QA_IMG.fda`
- `header()`, `footer()`, `render()`, `go(view)`, `scrollToId(id)`, `start()`

## js_landing.html — `Landing` (หน้าแรก)
`hero` (ตราเหรียญ `QA_IMG.award` + ข้อความ) · `banners` · `menu` (เมนูลัด 6 ปุ่ม) · `awards`/`awardCard` (ดูเกณฑ์) · `news` · `schedule` · `prepare` (เอกสารดาวน์โหลด) · `faq` · `cta` — ข้อความทั้งหมดมาจากแท็บ "เนื้อหาเว็บ"/"ตั้งค่า"

## js_portal.html — `Portal` (เข้าสู่ระบบ / คำขอของฉัน)
- `login(email, silent, remember)` เข้าระบบ โหลดรายการคำขอ
- `logout()` **รอให้งานบันทึก/อัปโหลดที่ค้างเสร็จก่อน** แล้วจึงล้างอีเมล
- `listView`, `appRow`, `chooser` (ปุ่มสร้างคำขอ 4 ประเภท ปิดเมื่อปิดรับสมัคร)
- `openApp(id)` เปิดคำขอ · `createApp(award)` → ยืนยัน → `doCreate`

## js_form.html — `Form` (ใบสมัคร)
- `open(r)` / `leave()` เปิด/ออกจากใบสมัคร (`leave` รอทั้งคิวงานที่ค้าง)
- **บันทึกอัตโนมัติ**: `markDirty` → รอ 1.5 วินาที → `flush` → `apiSaveApp` · บันทึกล้มเหลว (เน็ตหลุด/ระบบหนาแน่น) → **ลองใหม่เอง** 2, 4, 8, 16, 30 วินาที (`retryN`) แจ้งผู้ใช้ครั้งแรกครั้งเดียว
- `enqueue(fn)` คิวงานส่งเซิร์ฟเวอร์ทีละอย่าง (บันทึก/แนบ/ลบ/ส่ง) — แต่ละงาน**จับอีเมลไว้ตอนเข้าคิว** กันเปลี่ยนอีเมลกลางทาง
- `busy()` มีงานค้างไหม (ใช้เตือนตอนปิดแท็บ) · `reloadLatest` โหลดข้อมูลล่าสุดเมื่อถูกแก้จากหน้าจออื่น
- ขั้นตอน: `stepApplicant` → `stepSection` (ทีละด้าน) → `stepReview`
- วาดข้อ: `itemHtml`, `optionsHtml`, `fieldsHtml`, `calcHtml`/`calcOut`, `levelHtml`/`levelOut`, `slotHtml` (ไฟล์แนบ), `ptsPill` (คะแนนของข้อ), `panel` (แผงคะแนนด้านขวา)
- `problems()` รายการที่ยังส่งไม่ได้ (คลิกแล้วพาไปขั้นตอนนั้น)
- `uploadFiles` ตรวจชนิด/ขนาด/จำนวนไฟล์ครบ `B.maxFiles` (100, นับรวมที่กำลังอัปโหลดด้วย `fileTotal`) แล้วอ่านไฟล์ **เมื่อถึงคิว** (มือถือไม่ค้าง) · `deleteFile` → ยืนยัน → `doDelete`
- `submit()` → ยืนยัน → `doSubmit` (ปุ่มส่งกดไม่ได้ระหว่างไฟล์กำลังอัปโหลด)
- ช่องตัวเลขเป็นช่องข้อความ (inputmode ตัวเลข) จึงพิมพ์ 120,000 ได้ · ช่องข้อความมี maxlength ตรงกับเซิร์ฟเวอร์
