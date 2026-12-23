/* DOM จำลองขนาดเล็กสำหรับรันหน้าเว็บของระบบเจ้าหน้าที่ใน vm (present.test.mjs, staff-preload.test.mjs)
   แยกแท็กจาก innerHTML เป็นลูกแบบซ้อนตามแท็กปิด พอสำหรับหา id ปุ่ม ลำดับ Tab และเหตุการณ์ที่ส่งขึ้นไปถึงกรอบ
   กรอบเอกสาร .pr-pan มีขนาดจำลอง PAN เพื่อตรวจการซูม (KBS-134) */
const TAG_RE = /<(\/?)(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g, VOID = /^(img|input|br)$/i;
export const PAN = { w: 800, h: 600 };
export function makeDom() {
  const byId = new Map();
  const doc = { activeElement: null, fullscreenEnabled: false, fullscreenElement: null, keys: [] };
  const sel1 = (piece) => {
    const p = piece.trim(), not = [], has = [];
    if (p[0] === '#') return (el) => el.attrs.id === p.slice(1);
    if (p[0] === '.') return (el) => el.classList.contains(p.slice(1));
    const tag = (/^\w+/.exec(p) || [''])[0].toUpperCase();
    for (const m of p.matchAll(/:not\(\[([\w-]+)\]\)/g)) not.push(m[1]);
    for (const m of p.replace(/:not\(\[[\w-]+\]\)/g, '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) has.push([m[1], m[2]]);
    return (el) => (!tag || el.tagName === tag) && not.every((a) => !(a in el.attrs)) &&
      has.every(([a, v]) => a in el.attrs && (v === undefined || el.attrs[a] === v));
  };
  const matcher = (sel) => { const fs = sel.split(',').map(sel1); return (el) => fs.some((f) => f(el)); };
  class El {
    constructor(tag, attrs = {}, parent = null) {
      this.tagName = tag.toUpperCase(); this.attrs = { ...attrs }; this.parent = parent; this.kids = []; this.html = '';
      this.inert = false; this.style = {}; this.on = {}; this.connected = true; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.clientWidth = 0;
      const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
      this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
        toggle: (c, on) => ((on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c)) };
      if (attrs.id) byId.set(attrs.id, this);
      if (cls.has('pr-pan')) {
        const size = (k) => Math.max(0, ...this.all().map((el) => parseFloat(el.style[k]) || 0));
        this.clientWidth = this.offsetWidth = PAN.w; this.clientHeight = this.offsetHeight = PAN.h; this.scrollLeft = 0;
        Object.defineProperties(this, { scrollWidth: { get: () => Math.max(PAN.w, size('width')) }, scrollHeight: { get: () => Math.max(PAN.h, size('height')) } });
      }
    }
    getContext() { return {}; }
    get id() { return this.attrs.id || ''; }
    set id(v) { this.attrs.id = v; byId.set(v, this); }
    get hidden() { return 'hidden' in this.attrs; }
    set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
    get disabled() { return 'disabled' in this.attrs; }
    set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
    get isConnected() { return this.connected; }
    get offsetParent() { for (let e = this; e; e = e.parent) if (e.hidden) return null; return {}; }
    get innerHTML() { return this.html; }
    set innerHTML(h) {
      this.kids.forEach((k) => k.detach());
      this.kids = []; this.html = h;
      let at = this;
      for (const m of h.matchAll(TAG_RE)) {
        if (m[1]) { for (let e = at; e !== this; e = e.parent) if (e.tagName === m[2].toUpperCase()) { e.html = h.slice(e.from, m.index); at = e.parent; break; } continue; }
        const attrs = {};
        for (const a of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] === undefined ? '' : a[2];
        const el = new El(m[2], attrs, at);
        at.kids.push(el);
        el.from = m.index + m[0].length;
        if (!VOID.test(m[2])) at = el;
      }
    }
    set textContent(t) { this.html = String(t); }
    get textContent() { return this.html; }
    detach() { this.connected = false; if (byId.get(this.id) === this) byId.delete(this.id); this.kids.forEach((k) => k.detach()); }
    remove() { this.detach(); if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); }
    appendChild(el) { el.parent = this; el.connected = true; this.kids.push(el); return el; }
    all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
    querySelectorAll(sel) { return this.all().filter(matcher(sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) { const m = matcher(sel); for (let e = this; e; e = e.parent) if (m(e)) return e; return null; }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    setAttribute(k, v) { if (k === 'id') this.id = String(v); else this.attrs[k] = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }
    contains(el) { for (let e = el; e; e = e.parent) if (e === this) return true; return false; }
    matches(sel) { return matcher(sel)(this); }
    scrollIntoView() {}
    focus() { doc.activeElement = this; }
    requestFullscreen() { return Promise.resolve(); }
  }
  const body = new El('body'), app = body.appendChild(new El('div', { id: 'app' }, body));
  let main = app.appendChild(new El('main', { id: 'main' }, app));
  Object.assign(doc, {
    body,
    createElement: (t) => new El(t, {}, null),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => (sel[0] === '#' ? byId.get(sel.slice(1)) || null : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (t, f) => { if (t === 'keydown') doc.keys.push(f); },
    removeEventListener: (t, f) => { doc.keys = doc.keys.filter((x) => x !== f); },
    exitFullscreen: () => Promise.resolve()
  });
  const shell = (html) => { main.remove(); main = app.appendChild(new El('main', { id: 'main' }, app)); main.innerHTML = html; };
  return { doc, byId, shell };
}

export const escH = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
