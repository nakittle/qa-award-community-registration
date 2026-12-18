# ระบบรับสมัคร อย. ควอลิตี้ อวอร์ด 2570 — ผลิตภัณฑ์สุขภาพชุมชน

เว็บแอป Google Apps Script สำหรับรับสมัครรางวัล 4 ประเภท ผู้สมัครเข้าผ่านลิงก์ `/exec` ของเว็บแอปโดยตรง (ไม่ใช้ Google Sites)

| ประเภท | เลขคำขอ | เกณฑ์ |
|---|---|---|
| สถานประกอบการดีเด่น ประเภทผลิตภัณฑ์สุขภาพชุมชน (ประจำปี) | `QA70-A-0001` | [docs/criteria/1-establishment-health-products.md](docs/criteria/1-establishment-health-products.md) |
| สถานประกอบการดีเด่น (Best of the best) | `QA70-B-0001` | [docs/criteria/2-establishment-best.md](docs/criteria/2-establishment-best.md) |
| ผลิตภัณฑ์ดีเด่น ประเภทส่งเสริมเศรษฐกิจฐานราก | `QA70-P-0001` | [docs/criteria/3-product-promotion.md](docs/criteria/3-product-promotion.md) |
| ผลิตภัณฑ์ดีเด่น ประเภทส่งออกผลิตภัณฑ์สุขภาพชุมชน | `QA70-E-0001` | [docs/criteria/4-product-export.md](docs/criteria/4-product-export.md) |

- หน้าแรกหน้าตาคล้ายเว็บ อย. Quality Award — เนื้อหา (ข่าว กำหนดการ FAQ ดาวน์โหลด แบนเนอร์) แก้ได้ในแท็บ **เนื้อหาเว็บ**
- ผู้สมัครเข้าระบบด้วย **อีเมลอย่างเดียว** (ไม่มีรหัสผ่าน/OTP) อีเมลเดียวยื่นได้หลายคำขอ บันทึกร่างอัตโนมัติ กลับมาทำต่อได้
- ใบสมัครสร้างขั้นตอนจากเกณฑ์ของแต่ละประเภท คำนวณคะแนนประเมินตนเองทันที แนบไฟล์ลง Google Drive
- กดส่งแล้วล็อกใบสมัคร ส่งอีเมลยืนยันถึงผู้สมัครและแจ้งผู้ดูแล

> **ข้อควรทราบเรื่องการเข้าระบบด้วยอีเมลอย่างเดียว:** ผู้ที่รู้อีเมลของผู้สมัครจะเปิดดู/แก้ไขคำขอที่ยังเป็นร่างของอีเมลนั้นได้
> ระบบแจ้งผู้สมัครไม่ให้เปิดเผยอีเมลที่ใช้สมัคร หากต้องการความปลอดภัยสูงขึ้นในอนาคต เพิ่มรหัส OTP ทางอีเมลได้ที่ `apiLogin`

รายละเอียดการออกแบบ: [docs/design.md](docs/design.md) · แผนการทดสอบ: [docs/TESTING.md](docs/TESTING.md)

---

## โครงสร้างโปรเจกต์

```
src/                    ← โค้ดที่ clasp push ขึ้น Apps Script (rootDir)
  appsscript.json       ← ตั้งค่าเว็บแอป (Execute as: Me, Access: Anyone)
  Code.gs               ← doGet / ประกอบหน้าเว็บ
  Criteria.gs           ← เกณฑ์ทั้ง 4 ประเภท + ฟังก์ชันคำนวณคะแนน (ใช้ทั้งเซิร์ฟเวอร์และหน้าเว็บ)
  Api.gs                ← ฟังก์ชันที่หน้าเว็บเรียก (เข้าระบบ สร้าง บันทึก แนบไฟล์ ส่ง)
  Store.gs              ← อ่าน/เขียน Google Sheet
  Settings.gs           ← เมนู setup และเนื้อหาเว็บเริ่มต้น
  Config.gs             ← ค่าตั้งค่าเริ่มต้น + อ่านแท็บ "ตั้งค่า" + ช่วงรับสมัคร (ใช้ร่วมกับระบบเจ้าหน้าที่)
  SelfTest.gs           ← เมนู "ทดสอบระบบ" บน Sheet
  index.html css.html js_*.html  ← หน้าเว็บ (หน้าแรก / คำขอของฉัน / ใบสมัคร)
staff/                  ← ระบบเจ้าหน้าที่ (Apps Script โปรเจกต์ที่ 2) — ดูหัวข้อ "ระบบเจ้าหน้าที่"
tools/                  ← ทดสอบและ preview บนเครื่อง (ไม่ขึ้น Apps Script)
docs/                   ← เกณฑ์ การออกแบบ แผนทดสอบ
```

## เริ่มต้นใช้งาน (ครั้งแรก — เจ้าของระบบทำครั้งเดียว)

ต้องมี [Node.js](https://nodejs.org) และ clasp

```
npm install -g @google/clasp
clasp login
```

เปิด Apps Script API ที่ https://script.google.com/home/usersettings ก่อน

1. **สร้าง Google Sheet + Apps Script ที่ผูกกัน**
   ```
   clasp create --type sheets --title "QA Award 2570 ผลิตภัณฑ์สุขภาพชุมชน" --rootDir src
   ```
   จะได้ไฟล์ `.clasp.json` (มี scriptId) — commit ไฟล์นี้เพื่อให้ทีมใช้โปรเจกต์เดียวกัน
   clasp 2.5 วางไฟล์นี้ไว้ใน `src/` ให้ย้ายมาไว้ที่ราก repo (`mv src/.clasp.json .`) ไม่งั้นจะหาโค้ดไม่เจอ
   ถ้า clasp สร้าง `src/appsscript.json` ทับ ให้ `git checkout src/appsscript.json` คืนค่า
   > ทำแล้วเมื่อ 18 ธ.ค. 2569 (KBS-13) ด้วยบัญชี อย. — ไม่ต้องสร้างใหม่ ใช้ `.clasp.json` ใน repo
2. **อัปโหลดโค้ด** `npm run push` (รันเทสต์ก่อน แล้ว `clasp push --force` ทับโค้ดบน Apps Script ให้ตรงกับในเครื่อง)
3. **ตั้งค่า** เปิด Sheet (`clasp open` แล้วเปิด container) → รีเฟรช → เมนู **QA Award > ตั้งค่าระบบ (ครั้งแรก)** → อนุญาตสิทธิ์
   ระบบจะสร้างแท็บ ใบสมัคร / ไฟล์แนบ / ตั้งค่า / เนื้อหาเว็บ และโฟลเดอร์ Drive สำหรับไฟล์แนบ
4. **กรอกแท็บ "ตั้งค่า"** อย่างน้อย `adminEmails`, `openDate`, `closeDate`, (`logoUrl` ไม่ต้องกรอก ถ้าว่างจะใช้โลโก้ อย. ที่ฝังในระบบ)
5. **Deploy** ใน Apps Script: Deploy > New deployment > Web app
   Execute as: **Me** · Who has access: **Anyone** → คัดลอก URL `/exec`
6. **ทดสอบ** เมนู **QA Award > ทดสอบระบบ** ต้องผ่านทุกข้อ แล้วทำ UAT ตาม [docs/TESTING.md](docs/TESTING.md)

## ระบบเจ้าหน้าที่ (ผู้ดูแล / กรรมการ / ผู้บริหาร)

เว็บแอปแยก (โปรเจกต์ Apps Script ที่ 2 ใน `staff/`) อ่าน Sheet เดิม · เข้าระบบด้วยอีเมล + รหัส 6 หลักทางอีเมล · ระยะ 1 มี Dashboard การรับสมัคร (ตัวเลขรวม ไม่มีข้อมูลส่วนบุคคล)

- ตั้งค่าครั้งแรก (สร้างโปรเจกต์, `SPREADSHEET_ID`, `setupStaff`, deploy, แท็บ "เจ้าหน้าที่"): [docs/ระบบเจ้าหน้าที่ (ติดตั้งและทดสอบ).md](docs/ระบบเจ้าหน้าที่%20(ติดตั้งและทดสอบ).md)
- ทดสอบบนเครื่อง: `npm run staff:preview` → http://127.0.0.1:5174/ (ข้อมูลปลอม 300 คำขอ) · อัปโหลด: `npm run staff:push`

## ลิงก์สำหรับผู้สมัคร

- แจกลิงก์ `/exec` ของ deployment หลัก (Execute as: Me · Who has access: Anyone) ให้ผู้สมัครโดยตรง ใช้ได้ทั้งคอมพิวเตอร์และมือถือแบบเต็มจอ
- ลิงก์ตรงไปหน้าสมัคร: `/exec?page=apply`
- เวลาอัปเดตโค้ด ให้ deploy **เวอร์ชันใหม่ใน deployment เดิม** เพื่อให้ URL ไม่เปลี่ยน
  - ทำด้วย `npx clasp deploy -i <deploymentId> -d "คำอธิบาย"`
  - หรือในหน้า Apps Script: Manage deployments > แก้ไข > Version: New
- ไม่ใช้ Google Sites แล้ว: กรอบฝังของ Sites มีความสูงคงที่ จึงเกิดแถบเลื่อนซ้อน และบนมือถือกรอบเตี้ยมาก
  - ระบบตั้ง `XFrameOptionsMode.DEFAULT` เว็บอื่นจึงฝังหน้านี้ไม่ได้

> หมายเหตุ: ผู้ที่ไม่ใช่เจ้าของสคริปต์จะเห็นแถบ "This application was created by a Google Apps Script user" ด้านบน ซึ่งเป็นข้อกำหนดของ Google ปิดไม่ได้

## งานผู้ดูแลระหว่างเปิดรับ

| ต้องการ | ทำที่ |
|---|---|
| ดูใบสมัคร คะแนน ไฟล์ | แท็บ **ใบสมัคร** (คอลัมน์ "โฟลเดอร์ไฟล์" ลิงก์ไป Drive) และแท็บ **ไฟล์แนบ** |
| ให้ผู้สมัครแก้ใบสมัครที่ส่งแล้ว | แก้คอลัมน์ **สถานะ** จาก `ส่งแล้ว` เป็น `ร่าง` |
| เปิด/ปิดรับสมัคร | แท็บ **ตั้งค่า**: `isOpen` = TRUE/FALSE, `closeDate` (เช่น `31/03/2570` หรือ `2027-03-31`) · ห้ามลบ/เปลี่ยนชื่อแท็บนี้หรือแถว `isOpen` — ระบบจะปิดรับไว้ก่อน |
| แก้ข่าว กำหนดการ FAQ ลิงก์ดาวน์โหลด แบนเนอร์ | แท็บ **เนื้อหาเว็บ** (คอลัมน์ "แสดง" = FALSE เพื่อซ่อน) — แบนเนอร์ใส่ URL รูปในคอลัมน์ ลิงก์/รูปภาพ |
| ตรวจว่าระบบยังทำงานปกติ | เมนู **QA Award > ทดสอบระบบ** |

อย่าแก้ชื่อแท็บ ลำดับคอลัมน์ หรือคอลัมน์ "ข้อมูลทั้งหมด (JSON)" ในแท็บใบสมัคร

**โควตาอีเมล:** บัญชี Gmail ทั่วไปส่งได้ ~100 ฉบับ/วัน (Google Workspace ~1,500) — 1 การส่งใบสมัครใช้ 2 ฉบับ (ผู้สมัคร + ผู้ดูแล)
ถ้าโควตาหมด ใบสมัครยังถูกบันทึกตามปกติ เพียงไม่ได้อีเมลยืนยัน

## ทำงานเป็นทีม (Linear + Git + Obsidian)

- **งาน** อยู่ใน Linear (workspace `kbs-app`, team `KBS`, project [QA Award 2570 – รอบ 1](https://linear.app/kbs-app/project/qa-award-2570-รอบ-1-landing-ใบสมคร-5e83d0a8cad0)): Todo = ยังไม่ได้ทำ → In Progress = กำลังทำ → Done = เสร็จแล้ว
- **ความรู้/การตัดสินใจ** อยู่ใน `docs/` — เปิดใน Obsidian ด้วย Open folder as vault → `docs` · หน้าแรก [docs/QA Award 2570 - ภาพรวม.md](docs/QA%20Award%202570%20-%20ภาพรวม.md)
- วิธีทำงานและกฎกันงานทับกัน: [docs/การทำงานเป็นทีม.md](docs/การทำงานเป็นทีม.md)

## ทำงานร่วมกันผ่าน Git

repo นี้เป็น private บน GitHub — ผู้ร่วมงานต้องได้รับเชิญเป็น collaborator ก่อน

```
git clone https://github.com/<owner>/qa-award-community-registration.git
cd qa-award-community-registration
clasp login        # ใช้บัญชี Google ที่เจ้าของระบบแชร์สิทธิ์ Editor ของ Apps Script ให้แล้ว
```

ขั้นตอนทำงาน:

1. แตก branch ใหม่จาก `main`: `git switch -c feature/ชื่องาน`
2. แก้โค้ดใน `src/` แล้วตรวจบนเครื่อง:
   ```
   npm test
   npm run preview
   ```
   - http://127.0.0.1:5173/ หน้าเว็บ (โค้ด `.gs` จริง รันบน Google Sheet/Drive/อีเมลจำลอง)
   - http://127.0.0.1:5173/admin หลังบ้านจำลอง: ดูแท็บ Sheet, ไฟล์ใน Drive, อีเมลที่ระบบส่ง, เปิด/ปิดรับสมัคร, ปลดล็อก, เมนูทดสอบระบบ, ล้างข้อมูล
   - http://127.0.0.1:5173/?e2e=1 ทดสอบแบบผู้ใช้จริงอัตโนมัติ (ต้องขึ้น "E2E: ผ่าน 25/25")
   - ข้อมูลจำลองอยู่ใน `preview-data/` (ไม่ขึ้น git) · แก้ไฟล์ใน `tools/` ต้องปิด-เปิด preview ใหม่
3. commit แล้ว push branch และเปิด Pull Request ให้อีกคนรีวิว
4. merge เข้า `main` แล้ว **คนเดียว** เป็นคน `clasp push` + deploy จาก `main` เท่านั้น
   (ถ้าต่างคนต่าง `clasp push` จาก branch ของตัวเอง โค้ดบน Apps Script จะทับกัน)

ข้อควรระวัง:
- อย่าแก้โค้ดในหน้า Apps Script editor โดยตรง — จะถูกทับตอน `clasp push` ครั้งถัดไป
- อย่า commit ข้อมูลผู้สมัคร ไฟล์ export จาก Sheet หรือ `~/.clasprc.json` (token ส่วนตัว)
- แก้เกณฑ์ที่ `src/Criteria.gs` ที่เดียว หน้าเว็บและการคำนวณฝั่งเซิร์ฟเวอร์ใช้ชุดเดียวกัน แล้วรัน `npm test`
- อย่าเรียง ลบ หรือแทรกแถว/คอลัมน์ในแท็บ "ใบสมัคร" และ "ไฟล์แนบ" — ใช้ Data > Filter views แทน
  (ระบบตรวจเลขคำขอก่อนเขียนทุกครั้ง แต่การแทรกคอลัมน์จะทำให้ข้อมูลเลื่อนช่อง)
- อย่าใช้ `confirm()`/`alert()` ในหน้าเว็บ — อาจถูกบล็อกใน iframe ของ Apps Script ให้ใช้ `App.ask()` แทน
