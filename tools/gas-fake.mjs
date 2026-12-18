// จำลองบริการของ Google Apps Script ที่ระบบใช้ (Sheets, Drive, Mail, Properties, Lock, Utilities)
// เพื่อทดสอบโค้ดฝั่งเซิร์ฟเวอร์บนเครื่องโดยไม่แตะข้อมูลจริง
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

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
  getDisplayValues() { return this.getValues().map((r) => r.map((v) => (v === '' || v == null ? '' : String(v)))); }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((r) => r.length !== this.nc)) throw new Error('setValues: ขนาดข้อมูลไม่ตรงกับช่วง');
    vals.forEach((r, i) => r.forEach((v, j) => this.sheet.set(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.row, this.col, v); return this; }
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
  setNumberFormat() { return this; }
  setDataValidation() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.writes = 0; }
  get(r, c) { const row = this.rows[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    // Sheets เก็บ "'..." เป็นข้อความโดยตัด ' ทิ้ง; ข้อความที่ขึ้นต้นด้วย = จะกลายเป็นสูตร
    if (typeof v === 'string' && v.startsWith("'")) v = v.slice(1);
    else if (typeof v === 'string' && v.startsWith('=')) this.formulas = (this.formulas || 0) + 1;
    this.rows[r - 1][c - 1] = v;
    this.writes++;
  }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--) if ((this.rows[i - 1] || []).some((v) => v !== '' && v != null)) return i;
    return 0;
  }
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

export function makeGas(opts = {}) {
  const sheets = new Map();
  const props = new Map();
  const mails = [];
  const drive = { folders: new Map(), files: new Map(), seq: 0 };
  const lockState = { busy: false };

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

  function folder(name) {
    const id = 'fold' + ++drive.seq;
    const f = {
      id, name, files: [], trashed: false,
      getId: () => id,
      getName: () => name,
      setTrashed(t) { f.trashed = t; },
      getUrl: () => 'https://drive.google.com/drive/folders/' + id,
      createFolder: (n) => folder(n),
      createFile: (blob) => {
        const fid = 'file' + ++drive.seq;
        const file = { id: fid, blob, trashed: false, getId: () => fid, getUrl: () => 'https://drive.google.com/file/d/' + fid, setTrashed(t) { file.trashed = t; }, isTrashed: () => file.trashed };
        drive.files.set(fid, file);
        f.files.push(file);
        return file;
      }
    };
    drive.folders.set(id, f);
    return f;
  }

  const globals = {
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
      getRemainingDailyQuota: () => 100,
      sendEmail: (to, subject, body) => {
        if (opts.mailFails) throw new Error('quota');
        mails.push({ to, subject, body });
      }
    },
    Utilities: {
      formatDate: (d) => {
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
      },
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (data, mime, name) => {
        const bytes = typeof data === 'string' ? Array.from(Buffer.from(data)) : data;
        return { bytes, mime, name, length: bytes.length, getBytes: () => bytes };
      }
    },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/FAKE/exec' }) },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile: (n) => ({ getContent: () => readFileSync(join(SRC, n + '.html'), 'utf8') })
    }
  };

  const ctx = vm.createContext(globals);
  for (const f of readdirSync(SRC).filter((n) => n.endsWith('.gs')).sort()) {
    vm.runInContext(readFileSync(join(SRC, f), 'utf8'), ctx, { filename: f });
  }
  return {
    ctx, sheets, props, mails, drive, lockState,
    /** เรียกฟังก์ชันฝั่งเซิร์ฟเวอร์ — เคลียร์แคชตั้งค่าเหมือนเริ่ม execution ใหม่ของ Apps Script */
    call(name, ...args) {
      ctx.settingsCache_ = null;
      return JSON.parse(JSON.stringify(ctx[name](...args) ?? null));
    },
    setSetting(key, value) {
      const st = sheets.get('ตั้งค่า');
      const i = st.rows.findIndex((r) => r[0] === key);
      st.set(i + 1, 2, value);
    }
  };
}
