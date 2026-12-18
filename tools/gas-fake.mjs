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
      if (Object.prototype.toString.call(v) === '[object Date]') return `${v.getDate()}/${v.getMonth() + 1}/${v.getFullYear()}`;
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
  constructor(name) { this.name = name; this.rows = []; this.writes = 0; }
  get(r, c) { const row = this.rows[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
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
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(v))) return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(v))) return new Date(m[3] ? +m[3] : 2026, m[2] - 1, +m[1]);
    return v;
  }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--) if ((this.rows[i - 1] || []).some((v) => v !== '' && v != null)) return i;
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.rows.slice(0, this.getLastRow()).map((r) => { let n = r.length; while (n > 0 && (r[n - 1] === '' || r[n - 1] == null)) n--; return n; })); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = /^([A-Z]+):([A-Z]+)$/.exec(a);
      if (m) return new FakeRange(this, 1, colToNum(m[1]), Math.max(1, this.getLastRow()), colToNum(m[2]) - colToNum(m[1]) + 1);
      throw new Error('fake getRange: ไม่รองรับ ' + a);
    }
    return new FakeRange(this, a, b, c || 1, d || 1);
  }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, i) => this.set(r, i + 1, v)); return this; }
  deleteRow(r) { this.rows.splice(r - 1, 1); return this; }
  setFrozenRows() { return this; }
  setFrozenColumns() { return this; }
  /** อ่านทั้งแท็บเป็น object (ใช้ในการทดสอบ) */
  objects() {
    const [head, ...body] = this.rows.slice(0, this.getLastRow());
    return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
  }
}

/**
 * opts.files       ไฟล์ .gs ที่จะโหลด (ค่าเริ่มต้น = src/*.gs ทั้งหมด) — ระบบเจ้าหน้าที่ส่งรายการของตัวเอง
 * opts.htmlDirs    โฟลเดอร์ที่ HtmlService.createHtmlOutputFromFile หาไฟล์ (ค่าเริ่มต้น = src/)
 * opts.fakeClock   true = ใช้นาฬิกาที่เลื่อนได้ (g.clock.advance(ms)) ทั้งในโค้ด .gs และ CacheService
 * opts.activeUser  อีเมลที่ Session.getActiveUser() คืน (ค่าเริ่มต้น '' = ผู้ใช้นิรนาม เหมือนเว็บแอป Execute as Me)
 * opts.mailQuota   ค่าที่ MailApp.getRemainingDailyQuota() คืน
 */
export function makeGas(opts = {}) {
  const sheets = new Map();
  const props = new Map();
  const mails = [];
  const drive = { folders: new Map(), files: new Map(), seq: 0 };
  const lockState = { busy: false };
  const clock = { offset: 0, advance(ms) { clock.offset += ms; } };
  const now = () => Date.now() + clock.offset;
  // CacheService: เก็บค่าได้ไม่เกิน 6 ชั่วโมง (21600 วินาที) และไม่เกิน 100 KB ต่อคีย์ เหมือนของจริง
  const cache = new Map();
  const cacheApi = {
    get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp <= now()) { cache.delete(k); return null; } return e.v; },
    put: (k, v, ttl = 600) => {
      if (String(k).length > 250) throw new Error('CacheService: คีย์ยาวเกิน 250 ตัวอักษร');
      if (ttl < 1 || ttl > 21600) throw new Error('CacheService: expirationInSeconds ต้องอยู่ระหว่าง 1–21600 (ได้ ' + ttl + ')');
      if (String(v).length > 100 * 1024) throw new Error('CacheService: ค่ายาวเกิน 100 KB');
      cache.set(k, { v: String(v), exp: now() + ttl * 1000 });
    },
    remove: (k) => { cache.delete(k); }
  };
  const digestBytes = (alg, value) => Array.from(createHash(alg).update(typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value)).digest()).map((b) => (b > 127 ? b - 256 : b));

  const ss = {
    getId: () => 'SS1',
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = new FakeSheet(n); sheets.set(n, s); return s; }
  };
  const ui = {
    alert: () => {},
    createMenu() { return { addItem() { return this; }, addToUi() {} }; }
  };
  const dv = { requireValueInList() { return this; }, build() { return {}; } };

  const fileUrl = opts.fileUrl || ((id) => 'https://drive.google.com/file/d/' + id);
  const folderUrl = opts.folderUrl || ((id) => 'https://drive.google.com/drive/folders/' + id);
  function folder(name, existingId) {
    const id = existingId || 'fold' + ++drive.seq;
    const f = {
      id, name, files: [], trashed: false,
      getId: () => id,
      getName: () => name,
      setTrashed(t) { f.trashed = t; },
      getUrl: () => folderUrl(id),
      createFolder: (n) => folder(n),
      createFile: (blob) => {
        const fid = 'file' + ++drive.seq;
        const file = { id: fid, blob, trashed: false, getId: () => fid, getUrl: () => fileUrl(fid), setTrashed(t) { file.trashed = t; }, isTrashed: () => file.trashed, getMimeType: () => blob.mime };
        if (opts.onFile) opts.onFile(fid, blob);
        drive.files.set(fid, file);
        f.files.push(file);
        return file;
      }
    };
    drive.folders.set(id, f);
    return f;
  }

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
      getUi: () => ui,
      newDataValidation: () => dv
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); }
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
      getFolderById: (id) => { const f = drive.folders.get(id); if (!f) throw new Error('no folder'); return f; },
      getFileById: (id) => { const f = drive.files.get(id); if (!f) throw new Error('no file'); return f; }
    },
    MailApp: {
      getRemainingDailyQuota: () => (opts.mailQuota ?? 100),
      sendEmail: (to, subject, body) => {
        if (opts.mailFails) throw new Error('quota');
        mails.push({ to, subject, body, lockHeld: lockState.busy });
      }
    },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        if (Object.prototype.toString.call(d) !== '[object Date]') throw new Error('formatDate: ต้องเป็น Date');
        const p = (n, w = 2) => String(n).padStart(w, '0');
        const map = { yyyy: d.getFullYear(), MM: p(d.getMonth() + 1), dd: p(d.getDate()), HH: p(d.getHours()),
          mm: p(d.getMinutes()), ss: p(d.getSeconds()), SSS: p(d.getMilliseconds(), 3) };
        return String(fmt || "yyyy-MM-dd'T'HH:mm:ss").replace(/'([^']*)'|yyyy|SSS|MM|dd|HH|mm|ss/g, (m, lit) => (lit !== undefined ? lit : map[m]));
      },
      getUuid: () => randomUUID(),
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
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/FAKE/exec' }) },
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
    ctx, sheets, props, mails, drive, lockState, clock, cache,
    /** เรียกฟังก์ชันฝั่งเซิร์ฟเวอร์ — เคลียร์แคชตั้งค่าเหมือนเริ่ม execution ใหม่ของ Apps Script */
    call(name, ...args) {
      ctx.settingsCache_ = null;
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
          folders: [...drive.folders.values()].map((f) => ({ id: f.id, name: f.name, trashed: f.trashed, files: f.files.map((x) => x.id) })),
          files: [...drive.files.values()].map((x) => ({ id: x.id, name: x.blob.name, mime: x.blob.mime, size: x.blob.length, trashed: x.trashed }))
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
      const files = new Map();
      for (const x of st.drive.files) {
        const file = { id: x.id, blob: { name: x.name, mime: x.mime, length: x.size }, trashed: x.trashed, getId: () => x.id, getUrl: () => fileUrl(x.id), setTrashed(t) { file.trashed = t; }, isTrashed: () => file.trashed, getMimeType: () => x.mime };
        files.set(x.id, file); drive.files.set(x.id, file);
      }
      for (const f of st.drive.folders) { const fo = folder(f.name, f.id); fo.trashed = f.trashed; fo.files = f.files.map((id) => files.get(id)); }
    },
    setSetting(key, value) {
      const st = sheets.get('ตั้งค่า');
      const i = st.rows.findIndex((r) => r[0] === key);
      st.set(i + 1, 2, value);
    }
  };
}
