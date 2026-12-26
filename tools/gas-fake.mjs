// จำลองบริการของ Google Apps Script ที่ระบบใช้ (Sheets, Drive, Mail, Properties, Lock, Utilities)
// เพื่อทดสอบโค้ดฝั่งเซิร์ฟเวอร์บนเครื่องโดยไม่แตะข้อมูลจริง
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function colToNum(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

class FakeRange {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr, nc }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) line.push(this.sheet.get(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  }
  getDisplayValues() {
    const fmt = (v) => {
      if (v === '' || v == null) return '';
      if (Object.prototype.toString.call(v) === '[object Date]') return v.shown || `${v.getDate()}/${v.getMonth() + 1}/${v.getFullYear()}`;
      if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
      return String(v);
    };
    return this.getValues().map((r) => r.map(fmt));
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((r) => r.length !== this.nc)) throw new Error('setValues: ขนาดข้อมูลไม่ตรงกับช่วง');
    vals.forEach((r, i) => r.forEach((v, j) => this.sheet.set(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.row, this.col, v); return this; }
  getValue() { return this.sheet.get(this.row, this.col); }
  getRow() { return this.row; }
  createTextFinder(text) {
    const range = this;
    let entire = false;
    return {
      matchEntireCell(b) { entire = b; return this; },
      findNext() {
        for (let r = 0; r < range.nr; r++) for (let c = 0; c < range.nc; c++) {
          const v = String(range.sheet.get(range.row + r, range.col + c));
          if (entire ? v === text : v.includes(text)) return new FakeRange(range.sheet, range.row + r, range.col + c, 1, 1);
        }
        return null;
      }
    };
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setNumberFormat(f) {
    if (f === '@') { this.sheet.textCols = this.sheet.textCols || new Set(); for (let c = 0; c < this.nc; c++) this.sheet.textCols.add(this.col + c); }
    return this;
  }
  setDataValidation() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.writes = 0; this.id = FakeSheet.seq = (FakeSheet.seq || 0) + 1; }
  get(r, c) { const row = this.rows[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    if (this.maxRows && r > this.maxRows) this.maxRows = r; // appendRow เมื่อตารางเต็ม: Sheets เพิ่มแถวให้
    if (typeof v === 'string' && v.length > 50000) throw new Error('Your input contains more than the maximum of 50000 characters in a single cell.');
    // คอลัมน์รูปแบบ "ข้อความธรรมดา": Sheets เก็บค่าตามจริง รวมถึง ' นำหน้า
    this.rows[r - 1][c - 1] = this.textCols && this.textCols.has(c) ? v : this.parse(v);
    this.writes++;
  }
  /** จำลองการแปลงค่าอัตโนมัติของ Google Sheets (เหมือนพิมพ์ลงเซลล์) */
  parse(v) {
    if (typeof v !== 'string') return v;
    if (v.startsWith("'")) return v.slice(1);
    if (v.startsWith('=')) { this.formulas = (this.formulas || 0) + 1; return v; }
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (/^(TRUE|FALSE)$/i.test(v)) return v.toUpperCase() === 'TRUE';
    let m;
    // Sheet ตั้งเขตเวลากรุงเทพ: วันที่ที่พิมพ์ลงเซลล์ = เวลากรุงเทพ ไม่ใช่เวลาของเครื่องที่รันเทสต์ (KBS-39)
    const bkk = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(Date.UTC(y, mo, d, h - 7, mi, s));
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(v))) return bkk(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(v))) return bkk(m[3] ? +m[3] : 2026, m[2] - 1, +m[1]);
    return v;
  }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--) if ((this.rows[i - 1] || []).some((v) => v !== '' && v != null)) return i;
    return 0;
  }
  getMaxRows() { return this.maxRows || Math.max(1000, this.rows.length); }
  insertRowsAfter(r, n) { this.maxRows = this.getMaxRows() + n; return this; }
  getLastColumn() { return Math.max(0, ...this.rows.slice(0, this.getLastRow()).map((r) => { let n = r.length; while (n > 0 && (r[n - 1] === '' || r[n - 1] == null)) n--; return n; })); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = /^([A-Z]+):([A-Z]+)$/.exec(a);
      if (m) return new FakeRange(this, 1, colToNum(m[1]), Math.max(1, this.getLastRow()), colToNum(m[2]) - colToNum(m[1]) + 1);
      throw new Error('fake getRange: ไม่รองรับ ' + a);
    }
    if (!(a >= 1 && b >= 1)) throw new Error('The starting row or column of the range is too small.'); // เหมือน Sheets จริง
    return new FakeRange(this, a, b, c || 1, d || 1);
  }
  /** เฉพาะเซลล์เดี่ยว เช่น ['J5', 'J9'] */
  getRangeList(list) {
    const cells = list.map((a) => { const m = /^([A-Z]+)(\d+)$/.exec(a); if (!m) throw new Error('fake getRangeList: ไม่รองรับ ' + a); return [Number(m[2]), colToNum(m[1])]; });
    return { setValue: (v) => { cells.forEach(([r, c]) => this.set(r, c, v)); } };
  }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, i) => this.set(r, i + 1, v)); return this; }
  insertColumnBefore(c) { this.rows.forEach((row) => { while (row.length < c - 1) row.push(''); row.splice(c - 1, 0, ''); }); this.writes++; return this; }
  deleteRow(r) { return this.deleteRows(r, 1); }
  deleteRows(r, n) {
    if (this.maxRows) { // เหมือน Sheets จริง: ลบแถวที่ไม่ได้ตรึงทั้งหมดไม่ได้
      if (this.maxRows - n <= 1) throw new Error("You can't delete all the rows on the sheet that are not frozen.");
      this.maxRows -= n;
    }
    this.rows.splice(r - 1, n);
    return this;
  }
  hideSheet() { this.hidden = true; return this; }
  clearContents() { this.rows = []; return this; }
  getSheetId() { return this.id; }
  setFrozenRows() { return this; }
  setFrozenColumns() { return this; }
  setColumnWidth(c, px) { (this.widths = this.widths || {})[c] = px; return this; }
  /** อ่านทั้งแท็บเป็น object (ใช้ในการทดสอบ) */
  objects() {
    const [head, ...body] = this.rows.slice(0, this.getLastRow());
    return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
  }
}

/**
 * opts.files       ไฟล์ .gs ที่จะโหลด (ค่าเริ่มต้น = src/*.gs ทั้งหมด) — ระบบเจ้าหน้าที่ส่งรายการของตัวเอง
 * opts.htmlDirs    โฟลเดอร์ที่ HtmlService.createHtmlOutputFromFile หาไฟล์ (ค่าเริ่มต้น = src/)
 * opts.fakeClock   true = ใช้นาฬิกาที่เลื่อนได้ (g.clock.advance(ms) / g.clock.set(ms)) ทั้งในโค้ด .gs และ CacheService
 * opts.activeUser  อีเมลที่ Session.getActiveUser() คืน (ค่าเริ่มต้น '' = ผู้ใช้นิรนาม เหมือนเว็บแอป Execute as Me)
 *                  g.asOwner(fn) = รัน fn เหมือนเจ้าของเปิดเมนูใน Sheet เอง (activeUser = effectiveUser และ getUi() ใช้ได้)
 * opts.mailQuota   ค่าที่ MailApp.getRemainingDailyQuota() คืน
 */
export function makeGas(opts = {}) {
  const sheets = new Map();
  const props = new Map();
  const mails = [];
  const sleeps = [];
  const flushes = []; // SpreadsheetApp.flush() แต่ละครั้ง {lockHeld} — Sheet จำลองเขียนทันที จึงตรวจได้แค่ว่าเรียกตอนถือล็อก (KBS-37)
  const drive = { folders: new Map(), files: new Map(), seq: 0 };
  const lockState = { busy: false };
  let sheetOpen = false; // true เฉพาะระหว่าง g.asOwner()
  const clock = { offset: 0, advance(ms) { clock.offset += ms; }, set(ms) { clock.offset = ms - Date.now(); } };
  const now = () => Date.now() + clock.offset;
  // CacheService: เก็บค่าได้ไม่เกิน 6 ชั่วโมง (21600 วินาที) และไม่เกิน 100 KB ต่อคีย์ เหมือนของจริง
  // ของจริงเก็บได้ราว 1,000 รายการ เกินแล้วไล่รายการเก่าออก → จำลองด้วยการลบรายการที่หมดอายุ แล้วรายการที่เขียนเก่าสุด
  const CACHE_MAX_ITEMS = 1000;
  const cache = new Map();
  const cacheApi = {
    get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp <= now()) { cache.delete(k); return null; } return e.v; },
    put: (k, v, ttl = 600) => {
      if (String(k).length > 250) throw new Error('CacheService: คีย์ยาวเกิน 250 ตัวอักษร');
      if (ttl < 1 || ttl > 21600) throw new Error('CacheService: expirationInSeconds ต้องอยู่ระหว่าง 1–21600 (ได้ ' + ttl + ')');
      // เพดานนับเป็นไบต์ (UTF-8) ไม่ใช่จำนวนตัวอักษร — ภาษาไทยใช้ 3 ไบต์/ตัว (KBS-44)
      if (Buffer.byteLength(String(v), 'utf8') > 100 * 1024) throw new Error('CacheService: ค่ายาวเกิน 100 KB');
      cache.delete(k); // เขียนซ้ำ = ใหม่สุด
      cache.set(k, { v: String(v), exp: now() + ttl * 1000 });
      if (cache.size > CACHE_MAX_ITEMS) for (const [ck, e] of cache) if (e.exp <= now()) cache.delete(ck);
      for (const ck of cache.keys()) { if (cache.size <= CACHE_MAX_ITEMS) break; cache.delete(ck); }
    },
    remove: (k) => { cache.delete(k); }
  };
  const digestBytes = (alg, value) => Array.from(createHash(alg).update(typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value)).digest()).map((b) => (b > 127 ? b - 256 : b));

  const ss = {
    getId: () => 'SS1',
    getUrl: () => 'https://docs.google.com/spreadsheets/d/SS1/edit',
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = new FakeSheet(n); sheets.set(n, s); return s; }
  };
  const alerts = []; // ข้อความในกล่อง ui.alert ตามลำดับ
  const answers = []; // คำตอบที่เตรียมไว้: 'YES' หรือ {button, text}
  const ui = {
    // alert(ข้อความ) หรือ alert(หัวข้อ, ข้อความ, ปุ่ม) · คำตอบของกล่องที่มีปุ่มมาจาก g.answers ตามลำดับ
    Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO', CLOSE: 'CLOSE' },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO', YES_NO_CANCEL: 'YES_NO_CANCEL' },
    alert: (...a) => {
      if (a.length < 3) { alerts.push(a.map(String).join('\n')); return 'OK'; }
      alerts.push(a[0] + '\n' + a[1]);
      if (!answers.length) throw new Error('fake ui.alert: ไม่มีคำตอบใน g.answers สำหรับ ' + a[0]);
      return answers.shift();
    },
    prompt: (title, msg) => {
      alerts.push(title + '\n' + msg);
      if (!answers.length) throw new Error('fake ui.prompt: ไม่มีคำตอบใน g.answers สำหรับ ' + title);
      const x = answers.shift();
      return { getSelectedButton: () => x.button, getResponseText: () => x.text };
    },
    createMenu() { return { addItem() { return this; }, addToUi() {} }; }
  };
  const dv = { requireValueInList() { return this; }, build() { return {}; } };

  const fileUrl = opts.fileUrl || ((id) => 'https://drive.google.com/file/d/' + id);
  const folderUrl = opts.folderUrl || ((id) => 'https://drive.google.com/drive/folders/' + id);
  // Drive จำลอง: โฟลเดอร์/ไฟล์มี parent ตัวเดียว (เหมือน Drive ปัจจุบัน) · iterator แบบ hasNext/next
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => { if (i >= arr.length) throw new Error('no more'); return arr[i++]; } }; };
  const parentIter = (pid) => iter(pid && drive.folders.has(pid) ? [drive.folders.get(pid)] : []);
  function makeFile(fid, blob, parent) {
    const file = {
      id: fid, blob, trashed: false, parent,
      getId: () => fid, getName: () => blob.name, getUrl: () => fileUrl(fid), getMimeType: () => blob.mime,
      // เนื้อไฟล์: ไบต์ที่อัปโหลดจริง หรือ opts.fileBytes(file) (สถานะที่โหลดจากไฟล์ไม่มีเนื้อไฟล์ — KBS-49)
      getSize: () => (file.blob.bytes ? file.blob.bytes.length : file.blob.length || 0),
      getBlob: () => {
        const bytes = file.blob.bytes || (opts.fileBytes ? opts.fileBytes(file) : []);
        return { getBytes: () => bytes, getContentType: () => file.blob.mime, getName: () => file.blob.name };
      },
      setTrashed(t) { file.trashed = t; file.withParent = false; }, isTrashed: () => file.trashed,
      getParents: () => parentIter(file.parent),
      moveTo(dest) { file.parent = dest.id; return file; }
    };
    drive.files.set(fid, file);
    return file;
  }
  /**
   * ถังขยะเหมือน Drive จริง (ลองจริง 20 ธ.ค. 69 — KBS-88): ลบโฟลเดอร์ → ของข้างในที่มีอยู่แล้วอยู่ในถังขยะด้วย
   * ของที่สร้างในโฟลเดอร์นั้นทีหลังสร้างได้ตามปกติและไม่ขึ้นว่าอยู่ในถังขยะ · กู้โฟลเดอร์ → กลับมาเฉพาะของที่ไปถังขยะพร้อมโฟลเดอร์
   */
  /**
   * drive.trashDepth (KBS-186): จำนวนชั้นข้างในที่ได้สถานะถังขยะทันทีเมื่อลบโฟลเดอร์ · ไม่ตั้ง = ทุกชั้น
   * ข้อสันนิษฐาน ยังไม่ได้ยืนยันบน Drive จริง: ชั้นลึกขึ้นสถานะช้ากว่า (เมนูทดสอบระบบ 26 ธ.ค. 69: ลบโฟลเดอร์สถานประกอบการแล้วระบบยังรับไฟล์) · กู้คืนไม่จำกัดชั้น
   */
  function trashInside(id, t, depth = 0) {
    if (t && depth >= (drive.trashDepth ?? Infinity)) return;
    for (const x of [...drive.folders.values(), ...drive.files.values()]) {
      if (x.parent !== id || (t ? x.trashed : !x.withParent)) continue;
      x.trashed = x.withParent = t;
      if (drive.folders.has(x.id)) trashInside(x.id, t, depth + 1);
    }
  }
  /**
   * ตัวที่ได้จาก getFolderById/getFileById จำสถานะถังขยะตอนเปิด (พบบน Drive จริง 23 ธ.ค. 69 — KBS-132):
   * ย้ายไปถังขยะผ่านตัวอื่นแล้ว ตัวเดิมยังตอบว่าไม่อยู่ในถังขยะ ต้องเปิดใหม่จึงเห็นค่าล่าสุด
   */
  function opened(item) {
    let seen = item.trashed;
    return Object.create(item, {
      isTrashed: { value: () => seen },
      setTrashed: { value: (t) => { item.setTrashed(t); seen = t; } }
    });
  }
  function folder(name, existingId, parent) {
    const id = existingId || 'fold' + ++drive.seq;
    const f = {
      id, name, parent: parent || null, trashed: false,
      getId: () => id,
      getName: () => f.name,
      setName(n) { f.name = n; return f; },
      setTrashed(t) { f.trashed = t; f.withParent = false; trashInside(id, t); },
      isTrashed: () => f.trashed,
      getUrl: () => folderUrl(id),
      getParents: () => parentIter(f.parent),
      moveTo(dest) {
        for (let p = dest; p; p = drive.folders.get(p.parent)) if (p.id === id) throw new Error('ย้ายโฟลเดอร์ไปไว้ใต้ตัวเองไม่ได้');
        f.parent = dest.id; return f;
      },
      get files() { return [...drive.files.values()].filter((x) => x.parent === id); },
      folders: () => [...drive.folders.values()].filter((x) => x.parent === id),
      getFolders: () => iter(f.folders()),
      getFoldersByName: (n) => iter(f.folders().filter((x) => x.name === n)),
      getFiles: () => iter(f.files),
      createFolder: (n) => folder(n, null, id),
      createFile: (blob) => {
        const fid = 'file' + ++drive.seq;
        if (opts.onFile) opts.onFile(fid, blob);
        return makeFile(fid, blob, id);
      }
    };
    drive.folders.set(id, f);
    return f;
  }
  /** เส้นทางของโฟลเดอร์/ไฟล์จากราก เช่น ['QA Award', 'เขตสุขภาพที่ 04', 'นนทบุรี', ...] (ใช้ในการทดสอบ) */
  drive.path = (idOrItem) => {
    const item = typeof idOrItem === 'string' ? drive.folders.get(idOrItem) || drive.files.get(idOrItem) : idOrItem;
    const out = [item.blob ? item.blob.name : item.name];
    for (let p = drive.folders.get(item.parent); p; p = drive.folders.get(p.parent)) out.unshift(p.name);
    return out;
  };

  const globals = {
    CacheService: { getScriptCache: () => cacheApi },
    Session: {
      getActiveUser: () => ({ getEmail: () => opts.activeUser || '' }),
      getEffectiveUser: () => ({ getEmail: () => opts.effectiveUser || 'owner@example.com' })
    },
    console: opts.quiet === false ? console : { log() {}, warn() {}, error() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: (id) => { if (id !== 'SS1') throw new Error('ไม่พบไฟล์'); return ss; },
      getUi: () => { // ของจริงใช้ได้เฉพาะจาก Sheet ที่เปิดอยู่ — เรียกจากเว็บแอปล้มด้วยข้อความนี้ (KBS-71)
        if (!sheetOpen) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        return ui;
      },
      newDataValidation: () => dv,
      flush: () => { flushes.push({ lockHeld: lockState.busy }); }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); },
        deleteProperty: (k) => { props.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { if (lockState.busy) return false; lockState.busy = true; return true; },
        waitLock: () => { if (lockState.busy) throw new Error('lock timeout'); lockState.busy = true; },
        releaseLock: () => { lockState.busy = false; }
      })
    },
    DriveApp: {
      createFolder: (n) => folder(n),
      getFolderById: (id) => { const f = drive.folders.get(id); if (!f) throw new Error('No item with the given ID could be found'); return opened(f); },
      getFileById: (id) => { const f = drive.files.get(id); if (!f) throw new Error('no file'); return opened(f); }
    },
    MailApp: {
      getRemainingDailyQuota: () => (opts.mailQuota ?? 100),
      sendEmail: (to, subject, body, options) => {
        if (opts.mailFails) throw new Error('quota');
        mails.push({ to, subject, body, html: (options && options.htmlBody) || '', lockHeld: lockState.busy });
      }
    },
    Utilities: {
      // ใช้เขตเวลาที่ส่งมาจริง (เหมือน Apps Script) ไม่ใช่เวลาของเครื่องที่รันเทสต์ (KBS-39)
      formatDate: (d, tz, fmt) => {
        if (Object.prototype.toString.call(d) !== '[object Date]') throw new Error('formatDate: ต้องเป็น Date');
        const p = (n, w = 2) => String(n).padStart(w, '0');
        const parts = {};
        new Intl.DateTimeFormat('en-US', { timeZone: tz || 'Asia/Bangkok', hourCycle: 'h23', year: 'numeric', month: '2-digit',
          day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).forEach((x) => { parts[x.type] = x.value; });
        const map = { yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour,
          mm: parts.minute, ss: parts.second, SSS: p(d.getUTCMilliseconds(), 3) };
        return String(fmt || "yyyy-MM-dd'T'HH:mm:ss").replace(/'([^']*)'|yyyy|SSS|MM|dd|HH|mm|ss/g, (m, lit) => (lit !== undefined ? lit : map[m]));
      },
      getUuid: () => randomUUID(),
      // ไม่หยุดรอจริง: บันทึกไว้ และเลื่อนนาฬิกาจำลองถ้าใช้ fakeClock (เทสต์วัดเวลาตอบได้)
      sleep: (ms) => { sleeps.push(ms); if (opts.fakeClock) clock.advance(ms); },
      DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, value) => digestBytes(alg, value),
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (data, mime, name) => {
        const bytes = typeof data === 'string' ? Array.from(Buffer.from(data)) : data;
        return { bytes, mime, name, length: bytes.length, getBytes: () => bytes };
      }
    },
    // ไม่มี ScriptApp: getService().getUrl() ของจริงคืนลิงก์ที่เปิดไม่ได้เมื่อเรียกจากเมนูใน Sheet (KBS-77)
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' },
      createHtmlOutputFromFile: (n) => {
        const dir = (opts.htmlDirs || [SRC]).find((d) => existsSync(join(d, n + '.html')));
        if (!dir) throw new Error('ไม่พบไฟล์ HTML ' + n);
        return { getContent: () => readFileSync(join(dir, n + '.html'), 'utf8') };
      }
    }
  };

  const isDate = (x) => Object.prototype.toString.call(x) === '[object Date]';
  /** google.script.run ส่ง Date กลับหน้าเว็บไม่ได้ (หน้าเว็บจะได้ null) — ให้ fail ดัง ๆ ในการทดสอบ */
  function assertSerializable(x, path) {
    if (typeof x === 'function') throw new Error('google.script.run: มีฟังก์ชันใน return value ที่ ' + path + ' (ของจริงหน้าเว็บจะได้ข้อผิดพลาด — KBS-73)');
    if (isDate(x)) throw new Error('google.script.run: มี Date ใน return value ที่ ' + path + ' (หน้าเว็บจะได้ null)');
    if (x && typeof x === 'object') for (const k of Object.keys(x)) assertSerializable(x[k], path + '.' + k);
  }

  if (opts.fakeClock) {
    // Date ในโค้ด .gs เดินตาม clock (new Date() / Date.now()) — ใช้ทดสอบรหัสหมดอายุ/เวลาเข้าระบบ
    const RealDate = Date;
    globals.Date = class extends RealDate {
      constructor(...a) { if (a.length) super(...a); else super(now()); }
      static now() { return now(); }
    };
  }
  const ctx = vm.createContext(globals);
  const files = opts.files || readdirSync(SRC).filter((n) => n.endsWith('.gs')).sort().map((n) => join(SRC, n));
  for (const f of files) {
    vm.runInContext(readFileSync(f, 'utf8'), ctx, { filename: f.split(/[\\/]/).pop() });
  }
  return {
    ctx, sheets, props, mails, alerts, answers, drive, lockState, clock, cache, sleeps, flushes,
    /** รัน fn ในฐานะเจ้าของที่เปิดเมนูใน Sheet (ฟังก์ชันเมนูปฏิเสธผู้ใช้เว็บแอป — KBS-33) */
    asOwner(fn) {
      const prev = opts.activeUser;
      opts.activeUser = opts.effectiveUser || 'owner@example.com';
      sheetOpen = true;
      try { return fn(); } finally { opts.activeUser = prev; sheetOpen = false; }
    },
    /** เรียกฟังก์ชันฝั่งเซิร์ฟเวอร์ — เคลียร์แคชตั้งค่าเหมือนเริ่ม execution ใหม่ของ Apps Script */
    call(name, ...args) {
      // เทสต์ที่ไม่ได้ทดสอบหน้าข้อกำหนดถือว่ายอมรับแล้ว · preview ตั้ง strictTerms ให้หน้าเว็บต้องส่งเอง (KBS-127)
      if (name === 'apiCreateApp' && args.length === 2 && !opts.strictTerms) args.push(ctx.TERMS_VERSION);
      ctx.settingsCache_ = null;
      ctx.tabChecked_ = {};
      lockState.busy = false; // แต่ละ execution เริ่มใหม่ (ล็อกค้างจากครั้งก่อนไม่มีใน Apps Script จริง)
      const r = ctx[name](...JSON.parse(JSON.stringify(args)));
      assertSerializable(r, name);
      return JSON.parse(JSON.stringify(r ?? null));
    },
    /** บันทึก/โหลดสถานะ (ใช้กับเซิร์ฟเวอร์ preview) — ไม่รวมเนื้อไฟล์ */
    exportState() {
      const enc = (v) => (isDate(v) ? { $date: v.getTime() } : v);
      return {
        sheets: [...sheets.values()].map((sh) => ({ name: sh.name, rows: sh.rows.map((r) => r.map(enc)), textCols: [...(sh.textCols || [])] })),
        props: [...props.entries()],
        cache: [...cache.entries()],
        mails,
        drive: {
          seq: drive.seq,
          folders: [...drive.folders.values()].map((f) => ({ id: f.id, name: f.name, trashed: f.trashed, withParent: f.withParent, parent: f.parent })),
          files: [...drive.files.values()].map((x) => ({ id: x.id, name: x.blob.name, mime: x.blob.mime, size: x.blob.length, trashed: x.trashed, withParent: x.withParent, parent: x.parent }))
        }
      };
    },
    importState(st) {
      const dec = (v) => (v && typeof v === 'object' && '$date' in v ? new Date(v.$date) : v);
      for (const s of st.sheets) { const sh = ss.insertSheet(s.name); sh.rows = s.rows.map((r) => r.map(dec)); sh.textCols = new Set(s.textCols); }
      for (const [k, v] of st.props) props.set(k, v);
      for (const [k, e] of st.cache || []) cache.set(k, e);
      mails.push(...st.mails);
      drive.seq = st.drive.seq;
      for (const f of st.drive.folders) { Object.assign(folder(f.name, f.id, f.parent), { trashed: f.trashed, withParent: f.withParent }); }
      for (const x of st.drive.files) {
        // สถานะเก่า (ก่อน KBS-31) ไม่มี parent ของไฟล์ — หาจากรายการไฟล์ในโฟลเดอร์
        const parent = x.parent || (st.drive.folders.find((f) => (f.files || []).includes(x.id)) || {}).id || null;
        Object.assign(makeFile(x.id, { name: x.name, mime: x.mime, length: x.size }, parent), { trashed: x.trashed, withParent: x.withParent });
      }
    },
    setSetting(key, value) {
      const st = sheets.get('ตั้งค่า');
      const i = st.rows.findIndex((r) => r[0] === key);
      if (i < 0) st.rows.push([key, value, '']);
      else st.set(i + 1, 2, value);
    }
  };
}

const REQ_PDF = Buffer.from('%PDF-1.4 test file').toString('base64');
const REQ_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
/**
 * ช่องแนบไฟล์ที่ต้องแนบก่อนส่งของคำตอบชุดนี้ (qaItemSlots/qaSlotState ใน Criteria.gs — KBS-139) → [{key, image, item}]
 * C = g.ctx · data = {applicant, answers} · files = {slotKey: [..]} ที่แนบแล้ว
 */
export function requiredSlots(C, awardId, data, files = {}) {
  const award = C.QA_AWARDS[awardId], ap = data.applicant || {}, answers = data.answers || {}, out = [];
  const ctx = { productType: ap.productType, herbForm: ap.herbForm, applicant: ap, refMs: C.refDateMs_ ? C.refDateMs_() : Date.now() };
  const add = (slot, st, item) => { if (st.must && !(files[slot.key] || []).length) out.push({ key: slot.key, image: !!slot.image, item }); };
  for (const s of award.sections) for (const it of s.items) {
    const res = it.type === 'gate' ? null : C.qaItemResult(it, answers[it.id], ctx, C.QA_LEVEL_PCT);
    const st = C.qaItemSlots(it, { applicant: ap, answers, files }, res);
    (it.files || []).forEach((f, i) => add(f, st[i], it.id));
  }
  for (const p of award.photos || []) add(p, C.qaSlotState(p, ap, files), 'photos');
  return out;
}
/** แนบไฟล์ปลอมให้ครบทุกช่องที่ต้องแนบ · upload(slotKey, ชื่อไฟล์, mime, base64) · skip = ช่องที่ไม่แนบ */
export function attachRequired(C, awardId, data, upload, { files = {}, skip = [] } = {}) {
  const list = requiredSlots(C, awardId, data, files).filter((s) => !skip.includes(s.key));
  for (const s of list) upload(s.key, s.key + (s.image ? '.jpg' : '.pdf'), s.image ? 'image/jpeg' : 'application/pdf', s.image ? REQ_JPG : REQ_PDF);
  return list.map((s) => s.key);
}
