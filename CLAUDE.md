# CLAUDE.md — QA Award 2570 (ผลิตภัณฑ์สุขภาพชุมชน)

ใช้กับทุก session ที่ทำงานใน repo นี้ (แอปผู้สมัคร + ระบบเจ้าหน้าที่) · ตอบผู้ใช้เป็นภาษาไทย

## โปรเจกต์
- Google Apps Script 2 โปรเจกต์ ใช้ Google Sheet เดียวกัน
  - **แอปผู้สมัคร** `src/` → clasp `.clasp.json` (rootDir `src`) · ลิงก์จริงใช้งานแล้ว
    deployment id `AKfycbwIqXWlezx0LyU634lSkZ8c66wavqq_QzraJTAn2x-aMDHcD16FAVyVd-DjFw0_8uyBVg` (เวอร์ชันล่าสุด @25, 21 ธ.ค. 69 — ดูของจริงด้วย `npx clasp list-deployments`)
    · Sheet id = `parentId` ใน `.clasp.json`
  - **ระบบเจ้าหน้าที่** `staff/` + ไฟล์ร่วมจาก `src/` → build เป็น `staff-dist/` → clasp `-P .clasp-staff.json` (ไฟล์ที่ราก repo, rootDir `staff-dist` · ตั้งค่าและ deploy แล้ว)
    deployment id `AKfycbyu5Y-xYEQAa7ryFGsico_m19DpcTb7HtTwejoUYY2PdkRCsKSkyfN0AUR4lAIhMhxm` (เวอร์ชันล่าสุด @18, 21 ธ.ค. 69 — ดูของจริงด้วย `npx clasp -P .clasp-staff.json list-deployments`)
- ไฟล์ร่วม (ทั้งสองโปรเจกต์ใช้): `src/Criteria.gs` `Store.gs` `Config.gs` `Regions.gs` `ReviewTabs.gs` `PdfLib.gs` `css.html` `assets.html` `bedate.html` `pdf.html` `pdflib.html` `pdfworker.html` — รายการอยู่ที่ `SHARED` ใน `tools/staff-files.mjs`
- เกณฑ์ทางการ A, B ฉบับ 22.12.69 · P, E ฉบับ 18.12.69 · รางวัล A ประจำปี / B Best of the best / P เศรษฐกิจฐานราก / E ส่งออก · เลขคำขอ `QA70-A-0001`
- เอกสารทีม (Obsidian vault) อยู่ใน `docs/` — แผนระบบเจ้าหน้าที่: `docs/แผนระบบเจ้าหน้าที่ (ให้คะแนน + Dashboard).md`

## ข้อห้ามเรื่องข้อมูล (สำคัญที่สุด)
- หลังเปิดรับสมัคร **ห้ามเปิดดูข้อมูลผู้สมัครจริง** (Sheet/Drive/อีเมล) — debug จากเลขคำขอ + ข้อความ error + ภาพหน้าจอเท่านั้น
- ห้ามใส่ชื่อ/เบอร์/ที่อยู่/ไฟล์ของผู้สมัครใน Linear, Obsidian, Git, แชท
- ทดสอบด้วยข้อมูลปลอมบนเครื่อง (Google จำลอง `tools/gas-fake.mjs`) · บนระบบจริงใช้อีเมลจริงของทีมงานที่เปิดอ่านได้ (เข้าระบบต้องรับรหัสทางอีเมล — KBS-32) เช่น `ชื่อ+uat1@gmail.com` · ห้ามใช้อีเมลผู้สมัคร · ลบข้อมูล UAT ก่อนเปิดรับ (TESTING.md 3.3)
- ห้าม commit `~/.clasprc.json` หรือไฟล์ export (`*.xlsx`, `*.csv`)

## วิธีทำงาน
- งาน UI ทุกครั้งต้องอ่านและทำตาม [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) ทั้งหน้าที่สร้างใหม่และหน้าที่แก้ไข
- งานอยู่ใน Linear workspace `kbs-app` ทีม `Kbs-app` (`KBS-xx`) · สถานะใช้ภาษาอังกฤษ (Todo / In Progress / Done)
- 1 issue = 1 branch จาก `origin/main` ล่าสุด (ชื่อมี `kbs-xx`) → PR มีบรรทัด `Fixes KBS-xx` → **Squash merge**
- สถานะ Linear ใช้ **Backlog** กับ **In Review** เพิ่มจาก 3 สถานะข้างบน: เปิด PR แล้วย้าย issue เป็น In Review · งานที่ยังไม่กำหนดว่าจะทำเมื่อไรอยู่ Backlog
- **merge / push ขึ้น Apps Script / deploy ต้องได้คำอนุญาตจากผู้ใช้ทุกครั้ง** · deploy จาก `main` เท่านั้น · ห้ามแก้โค้ดใน Apps Script editor
- ทำงานที่ทำได้ไปก่อน งานที่ต้องให้ผู้ใช้ตัดสินใจ เก็บไว้ถามทีเดียว (ไม่หยุดรอ)
- แก้เอกสารใน PR เดียวกับโค้ด

## ทดสอบก่อนเปิด PR (ต้องผ่านทั้งหมด)
- `npm test` — unit test ทั้งแอปผู้สมัครและระบบเจ้าหน้าที่ (node --test, ไม่ต้องติดตั้ง package)
- แก้ `src/` หรือไฟล์ร่วม → `npm run preview` แล้วเปิด `http://127.0.0.1:5173/?e2e=1` (ผลอยู่ใน `window.E2E_RESULT`)
- แก้ `staff/` หรือไฟล์ร่วม → `npm run staff:preview` แล้วเปิด `http://127.0.0.1:5174/?e2e=1`
- ข้อมูลจำลองค้าง/เพี้ยน: POST `/admin/reset` ของ preview นั้น (ล้างเฉพาะ `preview-data*/` ในเครื่อง)
- ค่าที่ส่งกลับหน้าเว็บผ่าน `google.script.run` ห้ามมี `Date` (หน้าเว็บจะได้ null) — fake จะโยน error ให้
- วันที่/เวลาคิดเป็นเวลากรุงเทพเสมอ (`parseSettingDate_`, `qaYearsBetween`) ห้ามใช้ `getFullYear/getDate/setHours` ตามเวลาเครื่อง · เทสต์ต้องผ่านทั้ง `TZ=UTC` และ `TZ=Asia/Bangkok` (`tools/timezone.test.mjs`)

## คำสั่ง
| งาน | คำสั่ง |
|---|---|
| push แอปผู้สมัคร | `npm run push` (เทสต์ก่อน) |
| deploy แอปผู้สมัคร (ลิงก์เดิม) | `npx clasp deploy -i <deploymentId> -d "<คำอธิบาย>"` |
| push ระบบเจ้าหน้าที่ | `npm run staff:push` (เทสต์ → build → `clasp -P .clasp-staff.json push`) |
| deploy ระบบเจ้าหน้าที่ (ลิงก์เดิม · push ก่อนเสมอ) | `npx clasp -P .clasp-staff.json deploy -i <deploymentId> -d "<คำอธิบาย>"` |
| เปิด editor ระบบเจ้าหน้าที่ | `npm run staff:open` |
| ตรวจระบบเจ้าหน้าที่บน Sheet จริง (หลัง deploy · อ่านอย่างเดียว) | ให้เจ้าของรัน `checkStaffSystem` ใน editor แล้วส่งผลจาก Execution log มาให้ดูได้ (ไม่มีข้อมูลผู้สมัคร) |

clasp 3.4.1 ล็อกเวอร์ชันใน `package.json` (`npm install` ครั้งแรก แล้วใช้ `npx clasp` · 3.x: `open` → `open-script`, `npx clasp list-deployments` ดูเวอร์ชันที่ deploy · ห้าม `npm audit fix --force` — จะถอยไป 2.5.0) ล็อกอินด้วยบัญชีเจ้าของ Sheet แล้ว · Windows: ใช้ PowerShell/Git Bash
