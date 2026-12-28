// ทดสอบอัตโนมัติแบบผู้ใช้จริง (E2E) — เปิด http://127.0.0.1:5173/?e2e=1 ระหว่าง npm run preview
// คลิก/พิมพ์/แนบไฟล์ผ่านหน้าเว็บจริง ส่งไปโค้ด Api.gs จริงบน Sheet จำลอง แล้วแสดงผลผ่าน/ไม่ผ่าน
// ผลลัพธ์อยู่ใน window.E2E_RESULT ด้วย
(function () {
  if (!/[?&]e2e=1/.test(location.search)) return;

  var results = [];
  var RUN = Date.now().toString(36);
  var productId = null;
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  function text(s) { var e = $(s); return e ? e.innerText : ''; }
  function assert(cond, msg) { if (!cond) throw new Error(msg); }

  function waitFor(fn, label, ms) {
    var end = Date.now() + (ms || 8000);
    return new Promise(function (resolve, reject) {
      (function tick() {
        var v;
        try { v = fn(); } catch (e) { v = null; }
        // หน้ารายการคำขอผูกปุ่มหลังวาดด้วย setTimeout 0: ให้ผูกเสร็จก่อนแล้วค่อยทำต่อ (Safari/Firefox เจอบ่อย — KBS-85)
        if (v) return setTimeout(function () { resolve(v); }, 5);
        if (Date.now() > end) return reject(new Error('หมดเวลารอ: ' + label));
        setTimeout(tick, 60);
      })();
    });
  }
  function click(sel) { var e = typeof sel === 'string' ? $(sel) : sel; assert(e, 'ไม่พบ ' + sel); e.click(); }
  function type(sel, v) {
    var e = $(sel); assert(e, 'ไม่พบช่อง ' + sel);
    e.focus(); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function attach(slot, files) {
    var inp = $('input[data-up="' + slot + '"]'); assert(inp, 'ไม่พบช่องแนบไฟล์ ' + slot);
    var dt = new DataTransfer();
    files.forEach(function (f) { dt.items.add(f); });
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  /** PDF จริง n หน้า มีแถบสีเข้มทุกหน้า (ตัวอ่านในหน้าเว็บต้องวาดได้ — KBS-128) */
  function pdfDoc(n) {
    var ink = '0.1 0.1 0.4 rg 40 60 220 280 re f', kids = [], out = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '3 0 obj\n<< /Length ' + ink.length + ' >>\nstream\n' + ink + '\nendstream\nendobj\n';
    for (var i = 0; i < n; i++) {
      kids.push((4 + i) + ' 0 R');
      out += (4 + i) + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << >> /Contents 3 0 R >>\nendobj\n';
    }
    return out + '2 0 obj\n<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>\nendobj\ntrailer\n<< /Size ' + (4 + n) + ' /Root 1 0 R >>\n%%EOF\n';
  }
  function inked(cv) {
    if (!cv || !cv.width) return false;
    var px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    for (var i = 0; i < px.length; i += 4) if (px[i + 3] === 255 && px[i] < 80) return true;
    return false;
  }
  function pdf(name) { return new File(['%PDF-1.4\n% e2e ' + name + '\n'], name, { type: 'application/pdf' }); }
  function png(name) { return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])], name, { type: 'image/png' }); }
  function server(name) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (res, rej) { google.script.run.withSuccessHandler(res).withFailureHandler(rej)[name].apply(null, args); });
  }
  function toastText() { var t = $('#toast'); return t && t.style.display !== 'none' ? t.textContent : ''; }
  function clearToast() { var t = $('#toast'); if (t) t.style.display = 'none'; }
  function pill(id) { return text('[data-pts="' + id + '"]'); }
  // คะแนนรายด้านในแผง อ่านจากแถวของด้านนั้นด้วย textContent — จอแคบกว่า 1024px พับรายละเอียดไว้ innerText จึงมองไม่เห็น
  function panelRow(title) {
    var row = $$('#panel-details .bar-row').filter(function (r) { return r.querySelector('.t span').textContent.trim() === title; })[0];
    return row ? row.querySelector('.t b').textContent.trim() : '';
  }
  function saved() { return waitFor(function () { return /บันทึกแล้ว/.test(text('#save-state')); }, 'บันทึกอัตโนมัติ', 15000); }
  function goStepTitled(t) {
    var b = $$('.step').filter(function (x) { return x.textContent.indexOf(t) >= 0; })[0];
    assert(b, 'ไม่พบขั้นตอน ' + t); b.click();
  }
  /** รหัสล่าสุดในอีเมลจำลอง */
  async function lastCode(email) { return (await (await fetch('/admin/last-code?email=' + encodeURIComponent(email))).json()).code; }
  function fresh() { App.clearSession(); App.S.auth = null; App.S.app = null; App.go('portal'); }
  var tokens = {}; // อีเมล → token ของ session ล่าสุด (ใช้เรียกเซิร์ฟเวอร์ตรง ๆ ในการตรวจผล)
  /** เข้าระบบผ่านหน้าเว็บจริง: กรอกอีเมล → อ่านรหัสจากอีเมลจำลอง → กรอกรหัส (opts.remember ค่าเริ่มต้น = จำเครื่อง) */
  async function login(email, opts) {
    await fetch('/admin/clear-otp', { method: 'POST' });
    fresh();
    await waitFor(function () { return $('#email'); }, 'ช่องอีเมล');
    await sleep(50);
    $('#email').value = email;
    click('#login-form button[type="submit"]');
    await waitFor(function () { return $('#otp'); }, 'ช่องรหัส', 15000);
    await sleep(50); // ปุ่มผูก event หลังวาดหน้า (setTimeout 0)
    $('#otp').value = await lastCode(email);
    if (opts && opts.remember === false) $('#remember').checked = false;
    click('#code-form button[type="submit"]');
    await waitFor(function () { return $('.choose-grid'); }, 'รายการคำขอ', 15000);
    tokens[email.trim().toLowerCase()] = App.S.token;
  }
  function tok(email) { return tokens[email.trim().toLowerCase()]; }
  async function okModal() {
    await waitFor(function () { return $('.modal [data-ans="1"]'); }, 'กล่องยืนยัน');
    click('.modal [data-ans="1"]');
  }
  /** หน้าข้อกำหนด: ติ๊กครบ 2 ช่องแล้วกดเริ่มกรอก (KBS-127) */
  async function acceptTerms() {
    await waitFor(function () { return $('#terms-accept'); }, 'หน้าข้อกำหนด');
    click('#terms-1'); click('#terms-2');
    click('#terms-accept');
  }
  async function create(award) {
    click('[data-new="' + award + '"]');
    if (App.award(award).notice) await okModal();
    await acceptTerms();
    await waitFor(function () { return $('.form-band') && $('#step-body'); }, 'เปิดใบสมัคร');
    return $('.form-band .pill').textContent;
  }
  async function backToList() {
    click('.back-link');
    await waitFor(function () { return $('.choose-grid'); }, 'กลับรายการ');
  }
  var APPLICANT = {
    name: 'วิสาหกิจชุมชน E2E', nameEn: 'E2E Group', chairman: 'นายทดสอบ ระบบ', province: 'นนทบุรี', address: '99 ม.1 ต.ทดสอบ',
    siteLicense: '12-1-00001', establishedDate: '2010-05-01', productName: 'น้ำพริกเผา', productRegNo: '12-1-00001-2-0001',
    coordinator: 'นางสาวประสาน งาน', phone: '0812345678'
  };
  async function fillApplicant(productType, herbForm) {
    click('input[data-ap="productType"][value="' + productType + '"]');
    if (herbForm) { await waitFor(function () { return $('input[data-ap="herbForm"]'); }, 'ตัวเลือกสมุนไพร'); click('input[data-ap="herbForm"][value="' + herbForm + '"]'); }
    var ap = { productType: productType };
    Object.keys(APPLICANT).forEach(function (k) { if (!qaApplicantHidden(k, ap)) type('[data-ap="' + k + '"]', APPLICANT[k]); });
  }
  /** คำ (คั่นด้วยช่องว่าง) ที่เบราว์เซอร์ตัดขึ้นบรรทัดใหม่กลางคำ */
  function brokenWords(el) {
    var out = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), node;
    function check(word, at) {
      var r = document.createRange(), tops = {};
      r.setStart(node, at); r.setEnd(node, at + word.length);
      Array.prototype.forEach.call(r.getClientRects(), function (c) { tops[Math.round(c.top)] = 1; });
      if (Object.keys(tops).length > 1) out.push(word);
      return word;
    }
    while ((node = walk.nextNode())) node.data.replace(/\S+/g, check);
    return out;
  }
  /** ช่องแนบไฟล์ที่ต้องแนบของคำตอบชุดนี้ [{key, image}] (KBS-139) */
  function mustSlots(aw, data) {
    var ap = data.applicant, out = [], c = { productType: ap.productType, herbForm: ap.herbForm, applicant: ap, refMs: Date.now() };
    aw.sections.forEach(function (s) { s.items.forEach(function (it) {
      var st = qaItemSlots(it, data, it.type === 'gate' ? null : qaItemResult(it, data.answers[it.id], c, App.B.levelPct));
      (it.files || []).forEach(function (f, i) { if (st[i].must) out.push(f); });
    }); });
    return out.concat((aw.photos || []).filter(function (p) { return qaSlotState(p, ap, {}).must; }));
  }
  /** คำขอใหม่ที่กรอกและแนบครบพร้อมส่ง — เรียกเซิร์ฟเวอร์ตรง ๆ เหมือนทำจากอีกหน้าจอ */
  async function readyApp(award, data) {
    var t = tok(EMAIL), id = (await server('apiCreateApp', t, award, Terms.VERSION)).id;
    await server('apiSaveApp', t, id, data, (await server('apiGetApp', t, id)).updatedAt);
    var PDF64 = btoa('%PDF-1.4\n% e2e'), PNG64 = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)); // ภาพประกอบ (KBS-104)
    await Promise.all(mustSlots(App.award(award), data).map(function (f) {
      return server('apiUpload', t, id, f.key, f.key + (f.image ? '.png' : '.pdf'), f.image ? 'image/png' : 'application/pdf', f.image ? PNG64 : PDF64);
    }));
    return id;
  }
  async function readyCopy(srcId) {
    var src = await server('apiGetApp', tok(EMAIL), srcId);
    return readyApp(src.award, src.data);
  }
  function must(box) { return !box.hidden && !box.querySelector('[data-slot-req]').hidden; }
  /** แนบไฟล์ทุกช่องจำเป็นที่ยังว่างบนขั้นนี้ → รหัสช่องที่แนบ */
  async function attachRequired() {
    var slots = $$('.slot').filter(function (s) { return must(s) && !s.querySelector('.file'); }).map(function (s) { return s.getAttribute('data-slot-box'); });
    slots.forEach(function (s) { attach(s, [$('input[data-up="' + s + '"]').accept.indexOf('.pdf') < 0 ? png(s + '.png') : pdf(s + '.pdf')]); });
    await waitFor(function () { return !$('.uploading'); }, 'อัปโหลดเสร็จ', 20000);
    return slots;
  }

  /* ---------------- กรณีทดสอบ ---------------- */
  var T = [];
  function test(name, fn) { T.push({ name: name, fn: fn }); }

  test('หน้าแรกแสดงครบ และปุ่มดูเกณฑ์ทำงาน', async function () {
    App.go('home');
    // KBS-76: จอแคบ ชื่อเว็บต้องขึ้นบรรทัดใหม่ระหว่างคำ (เดิมได้ "อย. ควอลิตี้ อ" / "วอร์ด 2570")
    var brand = $('.brand b'), broken = [];
    for (var em = 4; em <= 12; em += 0.5) { brand.style.width = em + 'em'; broken = broken.concat(brokenWords(brand)); }
    brand.style.width = '';
    assert(!broken.length, 'ชื่อเว็บในหัวเว็บถูกตัดกลางคำ: ' + broken.join(', '));
    assert($$('.award-card').length === 4, 'ต้องมีการ์ดรางวัล 4 ใบ');
    var steps = $$('#process .process-list > li');
    var titles = ['ยืนยันอีเมล', 'เลือกประเภทรางวัล', 'กรอกข้อมูลและแนบหลักฐาน', 'ตรวจทานและส่ง', 'ติดตามสถานะ'];
    assert(steps.length === 5, 'ต้องมีขั้นตอนสมัคร 5 ขั้น');
    titles.forEach(function (title, i) {
      assert(steps[i].querySelector('h3').textContent === title && steps[i].querySelector('p').textContent.trim(), 'ขั้นที่ ' + (i + 1) + ' ต้องเป็น ' + title + ' และมีคำอธิบาย');
    });
    assert($$('.faq details').length > 0, 'ต้องมี FAQ');
    var b = $('[data-crit="annual"]'); b.click();
    assert(!$('#crit-annual').classList.contains('hidden'), 'กดดูเกณฑ์แล้วต้องแสดง');
    assert(/คุณสมบัติ/.test(text('#crit-annual')), 'เกณฑ์ต้องมีหัวข้อคุณสมบัติ');
    assert(b.getAttribute('aria-expanded') === 'true' && b.textContent === 'ซ่อนเกณฑ์', 'ปุ่มต้องบอกว่าเกณฑ์เปิดอยู่');
    b.click();
    assert($('#crit-annual').classList.contains('hidden') && b.getAttribute('aria-expanded') === 'false' && b.textContent === 'ดูเกณฑ์โดยย่อ', 'กดซ่อนเกณฑ์แล้วต้องปิด');
  });

  test('อีเมลผิดรูปแบบถูกปฏิเสธ', async function () {
    fresh();
    await waitFor(function () { return $('#email'); }, 'ช่องอีเมล');
    await sleep(50);
    $('#email').value = 'a@b';
    click('#login-form button[type="submit"]');
    await waitFor(function () { return /รูปแบบอีเมล/.test(toastText()); }, 'ข้อความแจ้งอีเมลผิด');
    await waitFor(function () { return $('#email'); }, 'กลับมาหน้ากรอกอีเมล');
    clearToast();
  });

  var EMAIL = 'e2e-' + RUN + '@example.com';
  var annualId;

  test('เข้าระบบใหม่ → ยังไม่มีคำขอ เลือกได้ 4 ประเภท', async function () {
    await login(EMAIL.toUpperCase());
    assert(App.S.email === EMAIL, 'อีเมลต้องเป็นตัวพิมพ์เล็ก');
    assert($$('[data-new]').length === 4, 'ต้องมีปุ่มสร้าง 4 ประเภท');
    assert(!$('.app-list'), 'ยังไม่ควรมีรายการ');
    assert(/ยังไม่มีใบสมัครในอีเมลนี้/.test(text('#app')), 'หน้าว่างใช้คำว่าใบสมัคร (KBS-118)');
  });

  test('มาจากปุ่ม "สมัครประเภทนี้": เน้นประเภทนั้นพร้อมป้ายบอก · เข้าทางอื่นไม่ค้างไฮไลต์', async function () {
    App.go('home');
    await waitFor(function () { return $('[data-go="portal"][data-award="export"]'); }, 'ปุ่มสมัครประเภทส่งออก');
    click('[data-go="portal"][data-award="export"]');
    await waitFor(function () { return $('.choose.hl'); }, 'กรอบที่เลือก');
    assert($$('.choose.hl').length === 1 && $('.choose.hl').getAttribute('data-new') === 'export', 'ต้องเน้นเฉพาะประเภทส่งออก');
    assert(/ประเภทที่คุณเลือกไว้/.test(text('.choose.hl')), 'ต้องมีป้ายบอกว่าเป็นประเภทที่เลือกไว้');
    App.go('home');
    await waitFor(function () { return $('.cta[data-go="portal"]'); }, 'ปุ่มใบสมัครของฉัน');
    click('.cta[data-go="portal"]');
    await waitFor(function () { return $('.choose-grid'); }, 'รายการประเภท');
    await sleep(50); // หน้า "ใบสมัครของฉัน" ผูกปุ่มหลังวาดเสร็จ 1 tick (setTimeout(bind, 0))
    assert(!$('.choose.hl'), 'เข้าจากปุ่ม "ใบสมัครของฉัน" ต้องไม่เน้นกรอบใด');
    // ดูและดาวน์โหลดเกณฑ์ PDF ของแต่ละประเภท (KBS-146) · ประเภทที่ยังไม่ใส่ลิงก์ในแท็บตั้งค่าไม่มีปุ่ม
    App.B.awards.forEach(function (a) {
      var p = (App.B.criteriaPdf || {})[a.id], ls = [].slice.call($('[data-new="' + a.id + '"]').parentNode.querySelectorAll('.choose-pdf a'));
      assert(ls.map(function (l) { return l.getAttribute('href'); }).join() === (p ? [p.view, p.download].join() : ''), 'ลิงก์เกณฑ์ประเภท ' + a.code + ' ไม่ตรง');
    });
  });

  test('ข้อกำหนดก่อนกรอกใบสมัคร: 6 ข้อ ต้องติ๊กครบ 2 ช่อง ยังไม่สร้างใบสมัครจนกดยอมรับ (KBS-127)', async function () {
    click('[data-new="annual"]');
    await waitFor(function () { return $('#terms-accept'); }, 'หน้าข้อกำหนด');
    assert(!$('.modal'), 'ประเภทที่ไม่มีเงื่อนไขพิเศษไม่ต้องยืนยันซ้ำ');
    assert($$('.terms-list > li').length === 6, 'ต้องมี 6 ข้อ');
    assert(text('.terms-award').indexOf(App.award('annual').title) >= 0, 'บอกประเภทที่เลือก');
    assert(document.activeElement === $('#qa-title'), 'โปรแกรมอ่านหน้าจอเริ่มที่หัวเรื่อง');
    assert(document.documentElement.scrollWidth <= window.innerWidth, 'ต้องไม่ล้นจอด้านข้าง');
    var ok = $('#terms-accept');
    assert(ok.disabled && !$('#terms-1').checked && !$('#terms-2').checked, 'เริ่มต้นยังไม่ติ๊กและกดไม่ได้');
    click('#terms-1'); assert(ok.disabled, 'ติ๊กช่องเดียวยังกดไม่ได้');
    click('#terms-2'); assert(!ok.disabled, 'ติ๊กครบแล้วกดได้');
    click('#terms-1'); assert(ok.disabled, 'เอาติ๊กออกแล้วกดไม่ได้');
    var made = null;
    try { made = await server('apiCreateApp', tok(EMAIL), 'annual'); } catch (e) { assert(/ยอมรับข้อกำหนด/.test(e.message), e.message); }
    assert(!made, 'ข้ามหน้านี้แล้วเรียกเซิร์ฟเวอร์ตรงต้องสร้างไม่ได้');
    click('.terms-actions [data-go="portal"]');
    await waitFor(function () { return $('.choose-grid'); }, 'กลับไปเลือกประเภท');
    assert((await server('apiLogin', tok(EMAIL))).apps.length === 0, 'ยังไม่ยอมรับต้องไม่มีใบสมัคร');
    await sleep(50);
  });

  test('KBS-97 Best of the best: เงื่อนไขเคยได้รางวัล 3 ปี เด่นในการ์ด · popup แจ้งก่อนสร้างคำขอ · ยกเลิกแล้วไม่มีคำขอ', async function () {
    var notice = App.award('best').notice;
    assert(/อย่างน้อย 3 ปี \(ครั้ง\)$/.test(notice), 'ประเภท B ต้องมีเงื่อนไข: ' + notice);
    assert(text('[data-new="best"] .choose-notice') === notice, 'การ์ดเลือกประเภท B ต้องแสดงเงื่อนไข');
    assert($$('.choose-notice').length === 1, 'ประเภทอื่นไม่มีเงื่อนไขนี้');
    assert(getComputedStyle($('.choose-notice')).fontWeight >= 700, 'ข้อความเงื่อนไขต้องเป็นตัวหนา');
    click('[data-new="best"]');
    await waitFor(function () { return $('.modal .modal-notice'); }, 'popup เงื่อนไข');
    assert(text('.modal .modal-notice') === notice, 'popup ต้องแจ้งเงื่อนไข: ' + text('.modal .modal-notice'));
    assert($('.modal').getAttribute('aria-describedby') === 'modal-notice', 'โปรแกรมอ่านหน้าจออ่านเงื่อนไขด้วย');
    assert(text('.modal [data-ans="1"]') === 'มีคุณสมบัติครบ ดำเนินการต่อ', 'ปุ่มยืนยันต้องย้ำว่ามีคุณสมบัติ');
    click('.modal [data-ans="0"]');
    await waitFor(function () { return !$('.modal'); }, 'ปิด popup');
    assert(!$('.app-list') && $('.choose-grid'), 'ยกเลิกแล้วต้องไม่สร้างคำขอ');
    click('[data-new="best"]');
    await okModal();
    await waitFor(function () { return $('#terms-accept'); }, 'ยืนยันแล้วไปหน้าข้อกำหนด');
    assert(text('.terms-award').indexOf(App.award('best').title) >= 0, 'หน้าข้อกำหนดบอกประเภทที่เลือก');
    click('.terms-actions [data-go="portal"]');
    await waitFor(function () { return $('.choose-grid'); }, 'กลับไปเลือกประเภท');
    App.go('home');
    await waitFor(function () { return $('.award-card .award-notice'); }, 'การ์ดหน้าแรก');
    assert($$('.award-card .award-notice').length === 1 && text('.award-card .award-notice') === notice, 'หน้าแรกแสดงเงื่อนไขในการ์ด B');
    App.go('portal');
    await waitFor(function () { return $('.choose-grid'); }, 'กลับหน้าใบสมัครของฉัน');
    await sleep(50);
  });

  test('KBS-98 หน้าแรก: หัวข้อ "ดาวน์โหลด" ใต้รายการ PDF เกณฑ์มีระยะห่าง ไม่ชิดรายการ', async function () {
    var box = document.createElement('div');
    box.className = 'landing';
    box.innerHTML = '<section class="section"><div class="card"><h3>เกณฑ์รางวัล (PDF)</h3><ul class="dl-list"><li><span>ก</span><span>ข</span></li></ul><h3 id="t-dl-h">ดาวน์โหลด</h3><ul class="dl-list"><li><span>ค</span><span>ง</span></li></ul></div></section>';
    document.body.appendChild(box);
    try {
      var gap = parseFloat(getComputedStyle($('#t-dl-h')).marginTop);
      var first = parseFloat(getComputedStyle(box.querySelector('.card h3')).marginTop);
      assert(gap >= 16, 'หัวข้อดาวน์โหลดต้องเว้นจากรายการก่อนหน้า: ' + gap + 'px');
      assert(first === 0, 'หัวข้อแรกในการ์ดไม่ต้องเว้นด้านบน: ' + first + 'px');
    } finally { box.remove(); }
  });

  test('KBS-175 เมนูด้านบนมี "ระบบเจ้าหน้าที่" เมื่อตั้ง staffUrl: เปิดลิงก์ในแท็บใหม่ · ไม่ตั้ง = ไม่มีเมนู', async function () {
    var real = window.open, was = App.B.settings.staffUrl, opened = [];
    try {
      App.go('home');
      App.B.settings.staffUrl = '';
      App.render();
      assert(!$('[data-staff-site]'), 'ไม่ตั้ง staffUrl ต้องไม่มีเมนูระบบเจ้าหน้าที่');
      App.B.settings.staffUrl = 'https://example.com/staff/exec';
      App.render();
      var b = $('#nav [data-staff-site]');
      assert(b && b.textContent.trim() === 'ระบบเจ้าหน้าที่' && /เปิดในแท็บใหม่/.test(b.getAttribute('aria-label')) && !b.querySelector('svg'), 'ต้องมีเมนูระบบเจ้าหน้าที่ในเมนูหลัก เป็นข้อความล้วนไม่มีสัญลักษณ์');
      assert(b === $$('#nav > *').pop(), 'ต้องอยู่ท้ายเมนู');
      window.open = function (url, target, features) { opened.push([url, target, features].join('|')); return null; };
      if (!b.offsetWidth) click('[data-toggle-nav]'); // จอแคบ: เปิดเมนูก่อน
      assert($('#nav [data-staff-site]').offsetWidth > 0, 'เมนูต้องมองเห็น');
      click('#nav [data-staff-site]');
      assert(opened.join() === 'https://example.com/staff/exec|_blank|noopener', 'ต้องเปิดลิงก์ระบบเจ้าหน้าที่ในแท็บใหม่: ' + opened.join());
      assert(App.S.view === 'home', 'กดแล้วหน้าเว็บผู้สมัครต้องอยู่ที่เดิม');
      assert(document.documentElement.scrollWidth <= document.documentElement.clientWidth, 'เพิ่มเมนูแล้วหน้าต้องไม่เลื่อนแนวนอน');
    } finally {
      window.open = real;
      App.B.settings.staffUrl = was;
      App.render();
    }
  });

  test('ผู้ช่วยตอบคำถาม: ไม่ตั้ง chatUrl = ไม่มีปุ่ม · ตั้งแล้วถามได้ ปิดเบอร์โทรก่อนส่ง · บริการล่มยังพิมพ์ใหม่ได้ · ออกจากหน้าแรกปุ่มหาย', async function () {
    var real = window.fetch, was = App.B.settings.chatUrl, sent = [], fail = false;
    function said(re) { return waitFor(function () { return re.test(text('.qa-chat-log')); }, 'ข้อความแชต ' + re); }
    try {
      App.go('home');
      App.B.settings.chatUrl = '';
      App.render();
      await waitFor(function () { return $('main.landing') && (!$('.qa-chat-open') || $('.qa-chat-open').hidden); }, 'ไม่มีปุ่มแชต');
      window.fetch = function (url, opt) {
        if (!/^https:\/\/chat\.invalid\//.test(String(url))) return real.apply(window, arguments);
        sent.push({ url: String(url), body: JSON.parse(opt.body) });
        if (fail) return Promise.reject(new TypeError('Failed to fetch'));
        return Promise.resolve(new Response(JSON.stringify({ mode: 'ai', text: 'คำตอบ <b>จำลอง</b>', sources: [{ title: 'หัวข้อจำลอง' }], topics: [] }), { status: 200 }));
      };
      App.B.settings.chatUrl = 'https://chat.invalid';
      App.render();
      var open = await waitFor(function () { var b = $('.qa-chat-open'); return b && !b.hidden && b; }, 'ปุ่มถามผู้ช่วย');
      assert(/ถามผู้ช่วย/.test(open.textContent), 'ปุ่มต้องมีชื่อ');
      open.click();
      assert(!$('.qa-chat').hidden && document.activeElement === $('#qa-chat-q'), 'เปิดแล้วต้องพิมพ์ได้ทันที');
      type('#qa-chat-q', 'โทรหา 081-234-5678 ได้ไหม');
      click('.qa-chat-form [type=submit]');
      await said(/คำตอบ <b>จำลอง<\/b>/); // ข้อความจากบริการแสดงเป็นตัวหนังสือ ไม่ใช่ HTML
      await said(/หัวข้อจำลอง/);
      assert(sent[0].url === 'https://chat.invalid/chat' && sent[0].body.question === 'โทรหา [เบอร์โทร] ได้ไหม', 'ต้องปิดเบอร์โทรก่อนส่ง: ' + JSON.stringify(sent[0]));
      assert(!/token|session/i.test(Object.keys(sent[0].body).join()), 'ห้ามส่งข้อมูลเข้าระบบไปบริการแชต');
      fail = true;
      type('#qa-chat-q', 'ปิดรับวันไหน');
      click('.qa-chat-form [type=submit]');
      await said(/เชื่อมต่อผู้ช่วยไม่ได้/);
      assert($('#qa-chat-q').value === 'ปิดรับวันไหน', 'คำถามต้องยังอยู่ให้ส่งใหม่');
      assert(document.documentElement.scrollWidth <= document.documentElement.clientWidth, 'แชตต้องไม่ทำให้หน้าเลื่อนแนวนอน');
      click('[data-chat-close]');
      assert($('.qa-chat').hidden && document.activeElement === $('.qa-chat-open'), 'ปิดแล้วโฟกัสกลับที่ปุ่ม');
      App.go('portal');
      await waitFor(function () { return $('.qa-chat-open').hidden && !$('#app').inert; }, 'ออกจากหน้าแรกปุ่มต้องหาย');
    } finally {
      window.fetch = real;
      App.B.settings.chatUrl = was;
      App.go('home');
    }
  });

  test('KBS-102 เมนูเกี่ยวกับรางวัล: เปิดรายการ → รู้จักรางวัล → หลักเกณฑ์การใช้ตรา → กลับไปประเภทรางวัลบนหน้าแรก', async function () {
    if (!App.S.token) await login(EMAIL); // รันข้อนี้ข้อเดียว (?only=) ก็ผ่านได้
    App.go('home');
    await waitFor(function () { return $('.landing') && $('#qa-trigger'); }, 'เมนูเกี่ยวกับรางวัล');
    await sleep(50);
    var trig = $('#qa-trigger'), burger = $('[data-toggle-nav]');
    var esc = function () { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); };
    if (burger.getClientRects().length) { // จอแคบ: ไม่มีปุ่มเปิดรายการ รายการย่อยอยู่ในเมนูสามขีดเลย (KBS-156)
      click(burger);
      assert($('#nav.open') && $('#qa-links [data-go="about"]').getClientRects().length && !trig.getClientRects().length, 'เปิดเมนูแล้วเห็นรายการย่อยทันที');
      esc();
      assert(!$('#nav.open') && document.activeElement === burger, 'จอแคบ: Esc ปิดเมนูและคืนโฟกัสปุ่มสามขีด');
      click(burger);
    } else {
      assert(trig.getAttribute('aria-expanded') === 'false', 'เริ่มต้นปิด');
      trig.focus(); click(trig);
      assert(trig.getAttribute('aria-expanded') === 'true', 'กดแล้วเปิด');
      esc();
      assert(trig.getAttribute('aria-expanded') === 'false' && document.activeElement === trig, 'Esc ปิดและคืนโฟกัส');
    }
    click('#qa-links [data-go="about"]');
    await waitFor(function () { return $('main.qa-info'); }, 'หน้ารู้จักรางวัล');
    assert(document.activeElement === $('#qa-title'), 'โฟกัสหัวเรื่อง');
    assert(/รู้จัก อย\. ควอลิตี้ อวอร์ด/.test(text('#qa-title')), 'หัวเรื่องหน้ารู้จัก');
    assert($('#qa-links [data-go="about"]').getAttribute('aria-current') === 'page', 'เมนูบอกหน้าปัจจุบัน');
    assert($$('.qa-goals > li').length === 5, 'วัตถุประสงค์ 5 ข้อ');
    assert(document.documentElement.scrollWidth <= window.innerWidth, 'ไม่มีเลื่อนแนวนอน');
    click('.qa-intro [data-go="emblem"]');
    await waitFor(function () { return /หลักเกณฑ์การใช้/.test(text('#qa-title')); }, 'หน้าหลักเกณฑ์');
    assert($$('.qa-names li').length === 3, 'ชื่อที่อนุญาต 3 แบบ');
    assert($('.qa-example') && $('.qa-bad'), 'ตัวอย่างถูกและผิด');
    click('#qa-links [data-scroll="awards"]');
    await waitFor(function () { return $('#awards') && !$('main.qa-info'); }, 'กลับหน้าแรกส่วนประเภทรางวัล');
    assert(document.activeElement === $('#awards'), 'โฟกัสส่วนประเภทรางวัล');
    App.go('portal');
    await waitFor(function () { return $('[data-new="annual"]'); }, 'กลับหน้าใบสมัครของฉัน');
  });

  /** กดปุ่มจริง: ดาวน์โหลดได้ไฟล์ Word/PDF ที่เปิดได้ · ตัวอย่างเปิดในกล่อง ปิดด้วย Esc แล้วโฟกัสกลับปุ่มเดิม (KBS-114) */
  async function checkHistoryForm(root, kind) {
    var got = [], click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) got.push({ name: this.download, url: this.href }); else click.call(this); };
    try {
      root.querySelector('[data-hf-get="' + kind + '"]').click();
      var viewBtn = root.querySelector('[data-hf-view="' + kind + '"]');
      viewBtn.focus(); viewBtn.click();
      assert($('.hf-view[role="dialog"] .hf-paper'), 'เปิดตัวอย่างในกล่อง');
      assert(/ข้อมูลสมมติ/.test(text('.hf-note')) && $$('.hf-paper section').length >= 8, 'ตัวอย่างครบทุกหัวข้อ');
      $('[data-hf-sample="' + kind + '"]').click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert(!$('.hf-view') && document.activeElement === viewBtn, 'Esc ปิดตัวอย่างและคืนโฟกัส');
    } finally { HTMLAnchorElement.prototype.click = click; }
    assert(got.length === 2 && /^แบบฟอร์มประวัติความเป็นมา-.*\.docx$/.test(got[0].name) && /^ตัวอย่างการกรอก-.*\.pdf$/.test(got[1].name), 'ชื่อไฟล์: ' + got.map(function (g) { return g.name; }).join());
    var heads = await Promise.all(got.map(function (g) { return fetch(g.url).then(function (r) { return r.text(); }).then(function (t) { return t.slice(0, 4); }); }));
    assert(heads[0].slice(0, 2) === 'PK' && heads[1] === '%PDF', 'เนื้อไฟล์ต้องเป็น Word และ PDF: ' + JSON.stringify(heads));
  }

  test('KBS-114 หน้าแรก: แบบฟอร์มประวัติ 2 ชุด ดาวน์โหลดและดูตัวอย่างได้', async function () {
    App.go('home');
    await waitFor(function () { return $('.hist-forms'); }, 'ส่วนแบบฟอร์มประวัติ');
    assert($$('.hf-card').length === 2, 'ต้องมี 2 ชุด');
    assert($$('.hf-card:first-child .hf-for b').map(function (b) { return b.textContent; }).join('') === 'AB' &&
      $$('.hf-card:last-child .hf-for b').map(function (b) { return b.textContent; }).join('') === 'PE', 'ชุดสถานประกอบการ = A B · ชุดผลิตภัณฑ์ = P E');
    await checkHistoryForm($$('.hf-card')[0], 'place');
    await checkHistoryForm($$('.hf-card')[1], 'product');
    // ตัวอย่างเอกสาร (KBS-152): ลิงก์ตรงกับค่าในแท็บตั้งค่า เปิดแท็บใหม่ อยู่ในส่วนเอกสารที่ควรเตรียม
    var sd = App.B.sampleDocs || {};
    assert(sd.econ && sd.site, 'ต้องมีลิงก์ตัวอย่างเอกสารทั้ง 2 รายการจากค่าเริ่มต้น');
    ['econ', 'site'].forEach(function (k) {
      var a = $('#prepare .dl-list a[data-sample="' + k + '"]');
      assert(a && a.getAttribute('href') === sd[k].url, 'หน้าแรก: ลิงก์ตัวอย่าง ' + k + ' ไม่ตรง');
      assert(/เปิดแท็บใหม่/.test(a.getAttribute('aria-label')) && a.closest('li').textContent.indexOf(sd[k].title) === 0, 'หน้าแรก: ชื่อและคำบอกเปิดแท็บใหม่ของ ' + k);
    });
    App.go('portal');
    await waitFor(function () { return $('[data-new="annual"]'); }, 'กลับหน้าใบสมัครของฉัน');
  });

  test('สร้างคำขอประจำปี: เลขคำขอและขั้นตอนถูกต้อง', async function () {
    annualId = await create('annual');
    assert(/^QA70-A-\d{4}$/.test(annualId), 'เลขคำขอผิด: ' + annualId);
    var made = (await server('apiGetApp', tok(EMAIL), annualId)).data.terms;
    assert(made && made.v === Terms.VERSION && made.at, 'เก็บเวลาและฉบับที่ยอมรับไว้กับใบสมัคร (KBS-127)');
    assert($$('.step').length === 6, 'ต้องมี 6 ขั้นตอน (ข้อมูลผู้สมัคร + 4 หมวด + ตรวจทาน)');
    // KBS-139: ขั้นแรกไม่มีช่องแนบไฟล์แล้ว (ย้ายไปข้อ 4.1) · เลือกประเภทผลิตภัณฑ์ก่อนเลขที่ใบอนุญาต · ผลิตภัณฑ์ที่ผลิตมากที่สุด 3 อันดับ
    assert(!$('.profile-files') && !$('[data-up]'), 'ขั้นแรกต้องไม่มีช่องแนบไฟล์');
    var order = $$('#step-body [data-ap]').map(function (e) { return e.getAttribute('data-ap'); });
    assert(order.indexOf('productType') < order.indexOf('siteLicense'), 'เลือกประเภทก่อนกรอกเลขที่ใบอนุญาต: ' + order);
    assert($$('#step-body label').map(function (l) { return l.innerText.trim(); }).filter(function (l) { return /ผลิตมากที่สุด/.test(l); }).join('|').replace(/\s*\*\s*(จำเป็น)?/g, '') ===
      'ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 1 (โปรดระบุให้ตรงตามที่ได้รับอนุญาต)|ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 2 (ถ้ามี) (โปรดระบุให้ตรงตามที่ได้รับอนุญาต)|ผลิตภัณฑ์ที่ผลิตมากที่สุดอันดับ 3 (ถ้ามี) (โปรดระบุให้ตรงตามที่ได้รับอนุญาต)',
      'ชื่อผลิตภัณฑ์ 3 ช่อง ทุกช่องบอกว่าให้ตรงตามที่ได้รับอนุญาต (KBS-172)');
    // KBS-174: จอกว้าง ช่องเลขสารบบแคบกว่าช่องชื่อผลิตภัณฑ์ และป้ายชื่อผลิตภัณฑ์อยู่บรรทัดเดียว · ที่ไม่พอเลขสารบบลงแถวถัดไป กว้างเท่ากัน
    var nameBox = $('[data-ap="productName"]').closest('.field'), regBox = $('[data-ap="productRegNo"]').closest('.field');
    var lines = function (k) { var l = $('label[for="ap-' + k + '"]'); return Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)); };
    if (window.innerWidth >= 1200) {
      assert(regBox.offsetWidth < nameBox.offsetWidth && regBox.offsetTop === nameBox.offsetTop, 'ช่องเลขสารบบต้องแคบกว่าและอยู่แถวเดียวกับชื่อผลิตภัณฑ์: ' + nameBox.offsetWidth + ' / ' + regBox.offsetWidth);
      assert(['productName', 'productName2', 'productName3', 'productRegNo'].every(function (k) { return lines(k) === 1; }), 'ป้ายในส่วนผลิตภัณฑ์ต้องอยู่บรรทัดเดียว: ' + ['productName', 'productName2', 'productName3', 'productRegNo'].map(lines));
    } else if (window.innerWidth < 768) {
      assert(regBox.offsetTop > nameBox.offsetTop && regBox.offsetWidth === nameBox.offsetWidth, 'จอแคบต้องเรียงเป็นคอลัมน์เดียว');
    }
  });

  test('KBS-31 ข้อมูลผู้สมัครยังไม่ครบ: ไปขั้นถัดไป/แนบไฟล์ไม่ได้ · จังหวัดเลือกจากรายการ', async function () {
    var sel = $('select[data-ap="province"]');
    assert(sel, 'จังหวัดต้องเป็นรายการให้เลือก');
    assert(sel.options.length === 78, 'ต้องมี 77 จังหวัด + ตัวเลือกว่าง: ' + sel.options.length);
    click('[data-nav="1"]');
    await waitFor(function () { return $('#ap-gate'); }, 'แจ้งให้กรอกข้อมูลผู้สมัครก่อน');
    assert(/ชื่อสถานประกอบการ/.test(text('#ap-gate')) && /จังหวัด/.test(text('#ap-gate')), 'ต้องบอกช่องที่ขาด: ' + text('#ap-gate'));
    assert(/ข้อมูลผู้สมัคร/.test(text('.step.on')), 'ต้องยังอยู่ขั้นข้อมูลผู้สมัคร');
    clearToast();
    goStepTitled('ตรวจทาน');
    await sleep(80);
    assert(/ข้อมูลผู้สมัคร/.test(text('.step.on')), 'กดขั้นตอนข้าม ก็ต้องยังอยู่ขั้นข้อมูลผู้สมัคร');
    clearToast();
  });

  test('KBS-140 เลขที่ใบอนุญาตสถานที่ผลิต: เครื่องสำอางและวัตถุอันตรายไม่มีช่องให้กรอก เลือกอาหารหรือสมุนไพรแล้วกลับมาบังคับ', async function () {
    var pick = async function (t) { click('input[data-ap="productType"][value="' + t + '"]'); await waitFor(function () { return $('input[data-ap="productType"][value="' + t + '"]').checked; }, 'เลือก ' + t); };
    for (var t of ['cosmetic', 'hazard', 'food', 'herb']) {
      await pick(t);
      var must = t === 'food' || t === 'herb', inp = $('[data-ap="siteLicense"]');
      assert(!!inp === must, t + ': ช่องเลขที่ใบอนุญาตต้อง' + (must ? 'มี' : 'ไม่มี'));
      if (must) assert(inp.getAttribute('aria-required') === 'true' && inp.closest('.field').querySelector('.req'), t + ': ต้องเป็นช่องบังคับ');
      var st = qaSlotState(App.award('annual').sections[0].items[1].files[0], { productType: t }, {});
      assert(st.must === must && st.show === must, t + ': ช่องไฟล์ใบอนุญาตสถานที่ผลิต');
    }
  });

  test('KBS-98 วันที่กรอกเป็น วัน / เดือนไทย / ปี พ.ศ. · ระบบเก็บเป็น ค.ศ. เหมือนเดิม · ไม่มีวันที่ที่ไม่มีจริง', async function () {
    function pick(sel, v) { var e = $(sel); assert(e, 'ไม่พบ ' + sel); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
    var g = '#ap-establishedDate-g';
    assert(!$('input[type="date"]'), 'ต้องไม่มีช่องวันที่ของเบราว์เซอร์ (แสดง ค.ศ. ตามเครื่อง)');
    assert($$(g + ' select').length === 3 && $('label[for="ap-establishedDate-d"]'), 'ต้องมีช่อง วัน เดือน ปี และ label ชี้ช่องวัน');
    var years = $(g + ' [data-qadate="y"]').options;
    var thisYear = Number(new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 4)) + 543;
    assert(Number(years[1].value) === thisYear && years[1].text === String(thisYear), 'ปีแรกในรายการต้องเป็นปีนี้ (พ.ศ.): ' + years[1].text);
    assert($(g + ' [data-qadate="m"]').options[8].text === 'สิงหาคม', 'ชื่อเดือนภาษาไทย');
    assert($(g + ' [data-qadate="d"]').getAttribute('aria-invalid') === 'true', 'ยังไม่กรอก ช่องเลือกต้องแสดงว่าขาด (ต่อจากเทสต์ก่อน)');
    pick(g + ' [data-qadate="d"]', 31); pick(g + ' [data-qadate="m"]', 8);
    assert($('#ap-establishedDate').value === '', 'ยังไม่เลือกปี = ยังไม่มีค่า');
    pick(g + ' [data-qadate="y"]', 2553);
    assert($('#ap-establishedDate').value === '2010-08-31', 'เก็บเป็น ค.ศ.: ' + $('#ap-establishedDate').value);
    assert($(g + ' [data-qadate="d"]').getAttribute('aria-invalid') === 'false', 'กรอกครบแล้วไม่แสดงว่าขาด');
    pick(g + ' [data-qadate="m"]', 2);
    assert($(g + ' [data-qadate="d"]').value === '28' && $('#ap-establishedDate').value === '2010-02-28', 'เปลี่ยนเป็น ก.พ. 2553 วันที่ 31 ต้องเหลือ 28: ' + $('#ap-establishedDate').value);
    assert($(g + ' [data-qadate="d"] option[value="29"]').disabled, 'ก.พ. 2553 ไม่มีวันที่ 29');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.data.applicant.establishedDate === '2010-02-28', 'บันทึกถึงเซิร์ฟเวอร์เป็น ค.ศ.: ' + r.data.applicant.establishedDate);
    var box = $(g).getBoundingClientRect(), field = $(g).closest('.field').getBoundingClientRect();
    assert(box.right <= field.right + 1, 'ช่องวันที่ต้องไม่ล้นกรอบ');
  });

  test('ข้อมูลผู้สมัคร: สมุนไพรต้องถามรูปแบบ และบันทึกอัตโนมัติถึงเซิร์ฟเวอร์', async function () {
    await fillApplicant('herb', 'internal');
    // KBS-144: เลขสารบบอยู่คู่ชื่อผลิตภัณฑ์แต่ละอันดับ บังคับเมื่อกรอกชื่อ
    var regMark = function (k) { var m = $('[data-req-of="' + k + '"]'); return m && !m.hidden; };
    assert($('#ap-productRegNo2') && !regMark('productRegNo2'), 'ยังไม่กรอกชื่ออันดับ 2 เลขสารบบไม่บังคับ');
    type('[data-ap="productName2"]', 'น้ำพริกตาแดง');
    assert(regMark('productRegNo2') && $('#ap-productRegNo2').getAttribute('aria-required') === 'true', 'กรอกชื่ออันดับ 2 แล้วเลขสารบบบังคับ');
    var order = $$('[data-ap]').map(function (el) { return el.getAttribute('data-ap'); }).filter(function (k) { return /^(productName|productRegNo)/.test(k); });
    assert(order.join() === 'productName,productRegNo,productName2,productRegNo2,productName3,productRegNo3', 'ชื่อและเลขสารบบเรียงคู่กัน: ' + order.join());
    type('[data-ap="productRegNo2"]', '12-1-00001-2-0002');
    // เบอร์โทรศัพท์: พิมพ์ได้เฉพาะตัวเลขและ -
    type('[data-ap="phone"]', '081-234 5678 ต่อ');
    assert($('#ap-phone').value === '081-2345678' && $('#ap-phone').type === 'tel', 'ตัดตัวอักษรอื่นออก: ' + $('#ap-phone').value);
    type('[data-ap="phone"]', APPLICANT.phone);
    assert(/วันที่จัดตั้ง \/ ได้รับอนุญาต/.test(text('#step-body')) && !/ครั้งแรก/.test(text('#step-body')), 'ตัดคำว่าครั้งแรก');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.data.applicant.productName2 === 'น้ำพริกตาแดง' && r.data.applicant.productRegNo2 === '12-1-00001-2-0002', 'ผลิตภัณฑ์อันดับ 2 ไม่ถูกบันทึก');
    assert(r.data.applicant.name === APPLICANT.name, 'ชื่อไม่ถูกบันทึก');
    assert(r.data.applicant.phone === '0812345678', 'เบอร์โทรเพี้ยน: ' + r.data.applicant.phone);
    assert(r.data.applicant.herbForm === 'internal', 'รูปแบบสมุนไพรไม่ถูกบันทึก');
  });

  test('บันทึกไม่สำเร็จชั่วคราว (เน็ตหลุด/ระบบหนาแน่น): ลองบันทึกใหม่เอง ไม่ต้องพิมพ์ซ้ำ', async function () {
    var realFetch = window.fetch, fails = 0;
    window.fetch = function (url, opt) {
      if (String(url).indexOf('/api/apiSaveApp') >= 0 && fails < 2) { fails++; return Promise.reject(new TypeError('Failed to fetch')); }
      return realFetch.apply(this, arguments);
    };
    try {
      type('[data-ap="nameEn"]', 'Retry Test Co.');
      await waitFor(function () { return /บันทึกไม่สำเร็จ/.test(text('#save-state')); }, 'แสดงสถานะบันทึกไม่สำเร็จ', 15000);
      assert(/ลองบันทึกใหม่อัตโนมัติ/.test(toastText()), 'ต้องบอกผู้ใช้ว่าระบบจะลองใหม่เอง: ' + toastText());
      clearToast();
      await waitFor(function () { return /บันทึกแล้ว/.test(text('#save-state')); }, 'ลองใหม่จนบันทึกสำเร็จ', 20000);
    } finally { window.fetch = realFetch; }
    assert(fails === 2, 'ควรล้มเหลว 2 ครั้งก่อนสำเร็จ แต่ล้มเหลว ' + fails);
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.data.applicant.nameEn === 'Retry Test Co.', 'ข้อมูลที่ลองใหม่ต้องถึงเซิร์ฟเวอร์');
  });

  test('แนบไฟล์: ปฏิเสธชนิดผิด ไฟล์ใหญ่เกิน 10 MB และไฟล์ที่เปลี่ยนนามสกุล', async function () {
    click('[data-nav="1"]');
    await waitFor(function () { return $('input[data-up="1.1a"]'); }, 'ขั้นคุณสมบัติ');
    // ตัวอย่างเอกสารที่ช่องแนบ (KBS-152): ข้อ 1.1 และผลตรวจสถานที่ผลิตในข้อ 1.2 เท่านั้น
    var sdoc = App.B.sampleDocs;
    assert($('[data-slot-box="1.1a"] .slot-sample a').getAttribute('href') === sdoc.econ.url, 'ช่อง 1.1a ต้องมีลิงก์ตัวอย่างเอกสารยืนยันผู้ประกอบการ');
    assert($('[data-slot-box="1.2c"] .slot-sample a').getAttribute('href') === sdoc.site.url, 'ช่อง 1.2c ต้องมีลิงก์ตัวอย่างแบบตรวจสถานที่ผลิต');
    assert($$('#step-body .slot-sample').length === 2 && !$('[data-slot-box="1.2b"] .slot-sample'), 'ช่องอื่นต้องไม่มีลิงก์ตัวอย่าง');
    assert($('[data-slot-box="1.1a"] .slot-sample a').offsetHeight >= 44, 'ลิงก์ตัวอย่างต้องสูงอย่างน้อย 44px ให้กดง่ายบนมือถือ');
    attach('1.1a', [new File(['MZ'], 'virus.exe', { type: 'application/x-msdownload' })]);
    await waitFor(function () { return /PDF, JPG, PNG/.test(toastText()); }, 'แจ้งชนิดไฟล์ผิด');
    clearToast();
    attach('1.1a', [new File([new Uint8Array(10 * 1024 * 1024 + 10)], 'big.pdf', { type: 'application/pdf' })]);
    await waitFor(function () { return /ใหญ่เกิน/.test(toastText()); }, 'แจ้งไฟล์ใหญ่');
    clearToast();
    // .docx ที่เปลี่ยนชื่อเป็น .pdf → เซิร์ฟเวอร์ตรวจเนื้อไฟล์แล้วปฏิเสธ
    attach('1.1a', [new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0])], 'แบบฟอร์ม.pdf', { type: 'application/pdf' })]);
    await waitFor(function () { return /ไม่ใช่ไฟล์ PDF/.test(toastText()); }, 'แจ้งเนื้อไฟล์ไม่ใช่ PDF');
    clearToast();
    await waitFor(function () { return !$('[data-slot-box="1.1a"] .uploading, [data-slot-box="1.1a"] .spinner'); }, 'อัปโหลดจบ');
    assert(/ยังไม่มีไฟล์/.test(text('[data-slot-box="1.1a"]')), 'ไม่ควรมีไฟล์ถูกแนบ');
  });

  test('แนบได้เฉพาะ JPG PNG AI PDF · Word เฉพาะแบบฟอร์มประวัติ และจุดแนบไฟล์บอกชนิดกับเพดาน 10 MB (KBS-126)', async function () {
    var box = '[data-slot-box="1.1a"]', hist = '[data-slot-box="4.1a"]';
    assert(/PDF, JPG, PNG หรือ AI · ไม่เกิน 10 MB ต่อไฟล์/.test(text(box + ' .slot-hint')), 'จุดแนบไฟล์ต้องบอกชนิดและเพดาน 10 MB: ' + text(box + ' .slot-hint'));
    var accept = $('input[data-up="1.1a"]').getAttribute('accept');
    assert(accept === '.pdf,.jpg,.jpeg,.png,.ai', 'ช่องเลือกไฟล์: ' + accept);
    // .docx จริง = ZIP ที่มี [Content_Types].xml
    var zipHead = [0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0].concat(new Array(22).fill(0));
    var ct = Array.prototype.map.call('[Content_Types].xml', function (c) { return c.charCodeAt(0); });
    var office = function (name) { return new File([new Uint8Array(zipHead.concat(ct))], name, { type: '' }); };
    for (var i = 0; i < 2; i++) {
      attach('1.1a', [office(['แผนธุรกิจ.docx', 'ยอดขาย.xlsx'][i])]);
      await waitFor(function () { return /รับเฉพาะไฟล์ PDF, JPG, PNG หรือ AI กรุณาบันทึกเป็น PDF/.test(toastText()); }, 'แจ้งให้บันทึกเป็น PDF');
      clearToast();
    }
    attach('1.1a', [new File([pdfDoc(1)], 'ฉลาก.ai', { type: 'application/postscript' })]);
    await waitFor(function () { return $$(box + ' .file').length === 1 && !$(box + ' .uploading'); }, 'แนบไฟล์ AI', 15000);
    assert(!/ไม่ใช่ไฟล์|รับเฉพาะ/.test(toastText()), 'ไม่ควรถูกปฏิเสธ: ' + toastText());
    click(box + ' [data-view]');
    await waitFor(function () { return inked($('.file-view .fv-pdf canvas')) && $('.file-view a[download]'); }, 'ไฟล์ AI ที่ฝัง PDF แสดงในหน้าเหมือน PDF', 20000);
    assert($('.file-view a[download]').getAttribute('download') === 'ฉลาก.ai', 'ดาวน์โหลดได้ชื่อ .ai');
    click('.file-view [data-fv-close]');
    // แบบฟอร์มประวัติในข้อ 4.1 (KBS-139): แนบ Word ได้
    goStepTitled('เศรษฐกิจ');
    await waitFor(function () { return $(hist); }, 'ช่องแบบฟอร์มประวัติ');
    assert(/PDF, JPG, PNG, AI หรือ Word/.test(text(hist + ' .info .slot-hint')), 'ช่องประวัติบอกว่ารับ Word: ' + text(hist + ' .info .slot-hint'));
    attach('4.1a', [office('ประวัติ.docx')]);
    await waitFor(function () { return $$(hist + ' .file').length === 1 && !$(hist + ' .uploading'); }, 'แนบ Word ในแบบฟอร์มประวัติ', 15000);
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.files['1.1a'][0].name === 'ฉลาก.ai' && r.files['4.1a'][0].name === 'ประวัติ.docx', 'ไฟล์บนเซิร์ฟเวอร์: ' + JSON.stringify([r.files['1.1a'], r.files['4.1a']]));
    // ลบออก ให้กรณีถัดไปเริ่มจากช่องว่าง
    click(hist + ' [data-del]');
    await okModal();
    await waitFor(function () { return !$(hist + ' .file'); }, 'ลบไฟล์ Word');
    goStepTitled('คุณสมบัติ');
    await waitFor(function () { return $(box + ' [data-del]'); }, 'กลับขั้นคุณสมบัติ');
    click(box + ' [data-del]');
    await okModal();
    await waitFor(function () { return !$(box + ' .file'); }, 'ลบไฟล์ AI');
  });

  test('คุณสมบัติ: แนบครบ + เลือกประเภทผู้ประกอบการ + ตอบข้อ 1.6 → ผ่านทุกข้อ, ลบไฟล์/มีคดี → ไม่ผ่าน', async function () {
    click('input[data-opt="1.1"][value="community"]'); click('input[data-opt="1.1"][value="sme"]');
    assert($$('input[data-opt="1.1"]:checked').length === 2, 'ข้อ 1.1 ต้องเลือกได้หลายรายการ (KBS-139)');
    // ภาพฉลากแยกตามผลิตภัณฑ์ที่กรอก: อันดับ 3 ไม่ได้กรอกจึงไม่มีช่อง
    assert(/อันดับ 1 · น้ำพริกเผา/.test(text('[data-slot-box="1.3a"] legend')) && /อันดับ 2 · น้ำพริกตาแดง/.test(text('[data-slot-box="1.3b"] legend')), 'ช่องฉลากต้องมีชื่อผลิตภัณฑ์');
    assert(getComputedStyle($('[data-slot-box="1.3c"]')).display === 'none', 'ไม่กรอกอันดับ 3 ต้องไม่มีช่องฉลากอันดับ 3');
    var slots = await attachRequired();
    assert(slots.length === 8, 'ควรมีไฟล์จำเป็น 8 ช่อง แต่พบ ' + slots.length + ': ' + slots);
    // KBS-125 ประวัติการดำเนินคดี: เลือก 1 จาก 2 ช่อง ไม่มีช่องแนบไฟล์ · ช่องไม่บังคับไม่มีคำว่า (ถ้ามี) (KBS-96)
    assert(!$('[data-slot-box="1.6a"]'), 'ข้อ 1.6 ต้องไม่มีช่องแนบไฟล์');
    assert(!$$('.slot legend').some(function (l) { return /ถ้ามี/.test(l.textContent); }), 'หัวช่องแนบไฟล์ต้องไม่มีคำว่า (ถ้ามี)');
    assert(pill('1.6') === 'ยังไม่ครบ', 'ยังไม่ตอบ ข้อ 1.6 ต้องยังไม่ครบ: ' + pill('1.6'));
    assert($$('input[data-opt="1.6"]').length === 2, 'ข้อ 1.6 ต้องมี 2 ช่องให้เลือก');
    click('input[data-opt="1.6"][value="certify"]');
    await waitFor(function () { return pill('1.6') === 'ผ่าน'; }, 'ไม่มีคดี ข้อ 1.6 ผ่าน');
    ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6'].forEach(function (id) { assert(pill(id) === 'ผ่าน', 'ข้อ ' + id + ' ยังไม่ผ่าน: ' + pill(id)); });
    assert(/6\/6/.test(text('#panel')), 'แผงคะแนนต้องแสดงคุณสมบัติ 6/6');
    click('input[data-opt="1.6"][value="case"]');
    await waitFor(function () { return pill('1.6') === 'ตัดสิทธิ์'; }, 'มีคดี ข้อ 1.6 ถูกตัดสิทธิ์');
    click('input[data-opt="1.6"][value="certify"]');
    await waitFor(function () { return pill('1.6') === 'ผ่าน'; }, 'เลือกไม่มีคดีอีกครั้ง');
    click('[data-slot-box="1.5a"] [data-del]');
    await okModal();
    await waitFor(function () { return pill('1.5') === 'ยังไม่ครบ'; }, 'ลบไฟล์แล้วข้อ 1.5 ไม่ผ่าน');
    attach('1.5a', [new File([pdfDoc(3)], '1.5a-new.pdf', { type: 'application/pdf' }), png('ภาพ.png')]);
    await waitFor(function () { return pill('1.5') === 'ผ่าน' && $$('[data-slot-box="1.5a"] .file').length === 2; }, 'แนบใหม่ 2 ไฟล์');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.files['1.5a'].length === 2, 'เซิร์ฟเวอร์ต้องมี 2 ไฟล์ในข้อ 1.5');
    assert(r.data.answers['1.1'].checks.join() === 'community,sme', 'เซิร์ฟเวอร์ต้องเก็บข้อ 1.1 ครบ 2 รายการ: ' + JSON.stringify(r.data.answers['1.1']));
    assert(r.data.answers['1.6'] && r.data.answers['1.6'].choice === 'certify', 'เซิร์ฟเวอร์ต้องเก็บคำตอบข้อ 1.6: ' + JSON.stringify(r.data.answers['1.6']));
  });

  test('KBS-101 ดูไฟล์ที่แนบ: รูปและ PDF ทุกหน้าแสดงในกล่อง (KBS-128) · มีปุ่มเปิดในแท็บใหม่และดาวน์โหลด · ไฟล์เสียหายบอกเหตุผล · Esc ปิดแล้วโฟกัสกลับปุ่มเดิม', async function () {
    var box = '[data-slot-box="1.5a"]';
    var btns = $$(box + ' [data-view]');
    assert(btns.length === 2, 'ทุกไฟล์มีปุ่มดู: ' + btns.length);
    var imgBtn = btns.filter(function (b) { return /ภาพ\.png/.test(b.getAttribute('aria-label')); })[0];
    assert(imgBtn, 'ปุ่มดูมีชื่อไฟล์ใน aria-label');
    imgBtn.focus(); click(imgBtn);
    await waitFor(function () { return $('.file-view .fv-img'); }, 'แสดงรูปในกล่อง');
    var dlg = $('.file-view');
    assert(dlg.getAttribute('role') === 'dialog' && dlg.getAttribute('aria-modal') === 'true', 'เป็น dialog');
    assert(/ภาพ\.png/.test(text('#fv-title')), 'หัวกล่องเป็นชื่อไฟล์');
    assert(/^blob:/.test($('.fv-img').src), 'รูปมาจาก blob ในหน้า ไม่ใช่ลิงก์ Drive');
    var dl = $('.fv-actions a[download]');
    assert(dl && /\.png$/.test(dl.getAttribute('download')), 'มีปุ่มดาวน์โหลดพร้อมชื่อไฟล์');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(function () { return !$('.file-view'); }, 'Esc ปิดกล่อง');
    assert(document.activeElement === imgBtn, 'โฟกัสกลับปุ่มดูเดิม');
    var pdfBtn = $$(box + ' [data-view]').filter(function (b) { return /\.pdf/.test(b.getAttribute('aria-label')); })[0];
    click(pdfBtn);
    await waitFor(function () { return inked($('.file-view .fv-pdf canvas')); }, 'แสดง PDF ในกล่อง', 20000);
    var view = $('.file-view .fv-pdf'), pages = $$('.file-view .fv-pdf canvas');
    assert(pages.length === 3 && pages[2].getAttribute('aria-label') === 'หน้า 3 จาก 3', 'ครบทุกหน้า: ' + pages.length);
    assert(/3 หน้า/.test(text('#fv-title')), 'หัวกล่องบอกจำนวนหน้า: ' + text('#fv-title'));
    assert(view.scrollWidth <= view.clientWidth && view.scrollHeight > view.clientHeight && view.tabIndex === 0, 'เต็มความกว้าง เลื่อนอ่านในกรอบได้ด้วยแป้นพิมพ์');
    // จอเตี้ย: กล่องสูงไม่พอ ต้องเลื่อนเฉพาะในกรอบ PDF ไม่มีแถบเลื่อนซ้อนสองแถบ (KBS-129)
    var modal = $('.modal.file-view'), body = $('.file-view .fv-body');
    modal.style.maxHeight = '400px';
    assert(body.scrollHeight <= body.clientHeight && view.scrollHeight > view.clientHeight && view.clientHeight > 100, 'จอเตี้ยต้องเลื่อนในกรอบ PDF ที่เดียว: ' + [body.scrollHeight, body.clientHeight, view.clientHeight].join('/'));
    modal.style.maxHeight = '';
    view.scrollTop = view.scrollHeight;
    await waitFor(function () { return inked(pages[2]); }, 'หน้าสุดท้ายของ PDF', 10000);
    assert($('.fv-actions a[target="_blank"]') && $('.fv-actions a[download]'), 'PDF มีปุ่มเปิดในแท็บใหม่และดาวน์โหลด');
    click('[data-fv-close]');
    await waitFor(function () { return !$('.file-view'); }, 'ปุ่มปิดปิดกล่อง');
    // ไฟล์ที่มีแค่หัว PDF (เสียหาย): บอกเหตุผลและยังดาวน์โหลดได้
    click('[data-slot-box="1.1a"] [data-view]');
    await waitFor(function () { return /แสดงไฟล์ PDF นี้ในหน้านี้ไม่ได้/.test(text('.file-view .fv-msg')); }, 'บอกว่าแสดง PDF ที่เสียหายไม่ได้', 20000);
    assert(!$('.file-view .fv-pdf') && $('.fv-actions a[download]'), 'ไฟล์เสียหายยังดาวน์โหลดได้');
    click('[data-fv-close]');
  });

  test('แนบไฟล์ครบเพดานต่อคำขอ: แจ้งเตือนและไม่อัปโหลดเพิ่ม', async function () {
    var real = App.B.maxFiles;
    assert(real === 100, 'เพดานไฟล์ต่อคำขอควรเป็น 100 แต่เป็น ' + real);
    var have = $$('.file').length;
    App.B.maxFiles = have; // ลดเพดานชั่วคราว ไม่ต้องอัปโหลดจริง 100 ไฟล์ (เซิร์ฟเวอร์มีทดสอบ 100 ไฟล์แยก)
    try {
      clearToast();
      attach('1.1a', [pdf('over-limit.pdf')]);
      await waitFor(function () { return /ครบ \d+ ไฟล์/.test(toastText()); }, 'แจ้งไฟล์ครบเพดาน');
      await sleep(600);
      assert($$('.file').length === have, 'ต้องไม่มีไฟล์เพิ่ม');
      assert(!$('.uploading'), 'ต้องไม่เริ่มอัปโหลด');
    } finally { App.B.maxFiles = real; clearToast(); }
  });

  test('สถานที่ผลิต (สมุนไพรใช้ภายใน): ร้อยละ → ระดับ และอ้างอิงแบบตรวจถูกต้อง', async function () {
    click('[data-nav="1"]');
    await waitFor(function () { return $('[data-pct="2.1"]'); }, 'ขั้นสถานที่ผลิต');
    assert(/F-HB3-77/.test(text('[data-item="2.1"]')), 'ต้องอ้างอิงแบบ F-HB3-77');
    assert(['2.1', '2.2', '2.3', '2.4', '2.5'].every(function (id) { return $('[data-item="' + id + '"] .item-h .req'); }), 'ข้อ 2.1–2.5 ต้องมีเครื่องหมายต้องตอบ (KBS-52)');
    // KBS-139: ดูวิธีการให้คะแนนของประเภทที่เลือกเท่านั้น (สมุนไพร 85/75/60) · บังคับแนบไฟล์ทุกข้อ
    var guide = $('[data-guide="2.1"]'), panel = document.getElementById(guide.getAttribute('aria-controls'));
    assert(guide.getAttribute('aria-expanded') === 'false' && panel.hidden, 'วิธีการให้คะแนนพับไว้ก่อน');
    click(guide);
    assert(guide.getAttribute('aria-expanded') === 'true' && !panel.hidden && /ตั้งแต่ร้อยละ 85/.test(panel.innerText) && /F-HB3-77/.test(panel.innerText), 'ต้องเป็นเกณฑ์ของสมุนไพรใช้ภายใน: ' + panel.innerText);
    assert(!/เครื่องสำอาง|วัตถุอันตราย|อาหาร/.test(panel.innerText), 'ต้องไม่มีประเภทอื่น: ' + panel.innerText);
    click(guide);
    assert(panel.hidden, 'กดอีกครั้งพับกลับ');
    var siteSlots = await attachRequired();
    assert(siteSlots.join() === '2.1a,2.2a,2.3a,2.4a,2.5a', 'ข้อ 2 บังคับแนบไฟล์ทุกข้อแม้ยังไม่ตอบ: ' + siteSlots);
    type('[data-pct="2.1"]', '85'); type('[data-pct="2.2"]', '75'); type('[data-pct="2.3"]', '60'); type('[data-pct="2.4"]', '59.9'); type('[data-pct="2.5"]', '100');
    assert(/ดีมาก/.test(text('[data-level-out="2.1"]')), '85 ต้องเป็นดีมาก');
    assert(/ระดับดี /.test(text('[data-level-out="2.2"]')), '75 ต้องเป็นดี');
    assert(/พอใช้/.test(text('[data-level-out="2.3"]')), '60 ต้องเป็นพอใช้');
    assert(/ต่ำกว่า/.test(text('[data-level-out="2.4"]')), '59.9 ต้องต่ำกว่าเกณฑ์');
    assert(pill('2.4') === '0 / 12', 'ข้อ 2.4 ต้องได้ 0');
    assert(panelRow('สถานที่ผลิต') === '37–42/60', 'ด้านสถานที่ผลิตต้องได้ 37–42/60 แต่แผงแสดง ' + panelRow('สถานที่ผลิต'));
    // จอแคบ: รายละเอียดรายด้านพับอยู่ กดปุ่มแล้วต้องเห็น กดอีกครั้งพับกลับ
    var toggle = $('.panel-toggle'), shown = function () { return getComputedStyle($('#panel-details')).display !== 'none'; };
    if (getComputedStyle(toggle).display !== 'none') {
      assert(toggle.getAttribute('aria-expanded') === 'false' && !shown(), 'จอแคบต้องพับรายละเอียดคะแนนไว้ก่อน');
      click(toggle);
      assert(toggle.getAttribute('aria-expanded') === 'true' && shown() && /37–42/.test(text('#panel')), 'กดแล้วต้องเห็นคะแนนรายด้าน');
      click(toggle);
      assert(toggle.getAttribute('aria-expanded') === 'false' && !shown(), 'กดอีกครั้งต้องพับกลับ');
    } else assert(shown(), 'จอกว้างต้องเห็นคะแนนรายด้านเสมอ');
  });

  test('ด้านผลิตภัณฑ์: checks ไม่เกินคะแนนเต็ม และข้อคำนวณ', async function () {
    click('[data-nav="1"]');
    await waitFor(function () { return $('[data-item="3.4"]'); }, 'ขั้นผลิตภัณฑ์');
    $$('input[data-opt="3.4"]').forEach(function (i) { i.click(); });
    assert(pill('3.4') === '6 / 6', 'ข้อ 3.4 ต้องได้ 6/6 แต่ได้ ' + pill('3.4'));
    // KBS-139: มีคะแนน = บังคับไฟล์ · เลือก "ไม่มีข้อมูล" = 0 คะแนน ไม่ต้องแนบ และล้างรายการที่ติ๊กไว้
    assert(must($('[data-slot-box="3.4a"]')), 'ได้คะแนนแล้วต้องบังคับแนบไฟล์');
    click('[data-none="3.4"]');
    assert(pill('3.4') === '0 / 6' && !$$('input[data-opt="3.4"]:checked').length && !must($('[data-slot-box="3.4a"]')), 'ไม่มีข้อมูล = 0 คะแนน ไม่บังคับไฟล์: ' + pill('3.4'));
    assert(document.activeElement === $('[data-none="3.4"]') && $('[data-none="3.4"]').checked, 'โฟกัสยังอยู่ที่ตัวเลือกเดิม');
    $$('input[data-opt="3.4"]').forEach(function (i) { i.click(); });
    assert(pill('3.4') === '6 / 6' && !$('[data-none="3.4"]').checked, 'ติ๊กรายการแล้ว "ไม่มีข้อมูล" ต้องหลุด');
    // KBS-144: 3.3 ไม่มีตัวเลือก "ไม่มีข้อมูล" · ตัวอย่างในช่องกรอก 13 / 10
    assert(!$('[data-none="3.3"]'), 'ข้อ 3.3 ต้องไม่มีตัวเลือกไม่มีข้อมูล');
    assert($('[data-calc="3.3"][data-key="total"]').placeholder === 'เช่น 13' && $('[data-calc="3.3"][data-key="passed"]').placeholder === 'เช่น 10', 'ตัวอย่างในช่องกรอก 3.3');
    assert(/จำนวนผลิตภัณฑ์ที่มีผลวิเคราะห์ผ่านมาตรฐาน/.test(text('[data-item="3.3"]')), 'ชื่อช่องผลวิเคราะห์');
    type('[data-calc="3.3"][data-key="total"]', '3'); type('[data-calc="3.3"][data-key="passed"]', '2');
    assert(/66\.7/.test(text('[data-calc-out="3.3"]')), 'ต้องคำนวณร้อยละ 66.7');
    assert(pill('3.3') === '2 / 3', 'ข้อ 3.3 ต้องได้ 2');
    type('[data-calc="3.3"][data-key="passed"]', '9');
    assert(pill('3.3') === '3 / 3', 'ผ่านมากกว่าทั้งหมด ต้องนับเป็นครบ');
    click('input[data-opt="3.2"][value="avg2"]');
    assert(pill('3.2') === '2 / 4', 'ข้อ 3.2');
    click('[data-none="3.1"]');
    var done = await attachRequired();
    assert(done.join() === '3.3a,3.4a', 'แนบเฉพาะข้อที่ได้คะแนน: ' + done);
  });

  test('KBS-139 ด้านเศรษฐกิจ: อายุกิจการเลือกเอง ไม่แสดงวันจัดตั้ง · ข้อ 4.7 ไม่มีช่องกรอก · แบบฟอร์มประวัติอยู่ในข้อ 4.1', async function () {
    click('[data-nav="1"]');
    await waitFor(function () { return $('input[data-opt="4.2"]'); }, 'ขั้นเศรษฐกิจ');
    assert(!$('[data-calc-out="4.2"]') && !/2553/.test(text('[data-item="4.2"]')), 'ต้องไม่แสดงวันที่จัดตั้งหรือผลคำนวณ');
    click('input[data-opt="4.2"][value="y10"]');
    assert(pill('4.2') === '3 / 3', 'เลือกมากกว่า 10 ปี ต้องได้ 3: ' + pill('4.2'));
    click('input[data-opt="4.7"][value="y3"]');
    assert(!$('[data-field="4.7"]'), 'ข้อ 4.7 ต้องไม่มีช่องกรอก');
    ['4.2a', '4.7a'].forEach(function (k) { assert(must($('[data-slot-box="' + k + '"]')), k + ' ต้องบังคับแนบ'); attach(k, [pdf(k + '.pdf')]); });
    await waitFor(function () { return !$('.uploading') && $('[data-slot-box="4.2a"] .file') && $('[data-slot-box="4.7a"] .file'); }, 'แนบหลักฐาน 4.2 และ 4.7', 20000);
    assert(/ชุดรางวัลสถานประกอบการ/.test(text('[data-slot-box="4.1a"] .slot-template')), 'รางวัลประจำปีต้องได้ชุดสถานประกอบการ');
    await checkHistoryForm($('[data-slot-box="4.1a"]'), 'place');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.data.answers['4.2'].choice === 'y10', 'คำตอบ 4.2 ไม่ถูกบันทึก');
  });

  test('ออกจากฟอร์มทันทีหลังพิมพ์ ข้อมูลไม่หาย', async function () {
    goStepTitled('ข้อมูลผู้สมัคร');
    await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'ขั้นข้อมูลผู้สมัคร');
    type('[data-ap="nameEn"]', 'E2E Group Quick Leave');
    await backToList();
    await waitFor(function () { return /E2E/.test(text('.app-list')); }, 'รายการโหลด');
    click('[data-open="' + annualId + '"]');
    await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'เปิดใบสมัครอีกครั้ง');
    assert($('[data-ap="nameEn"]').value === 'E2E Group Quick Leave', 'ค่าที่พิมพ์ก่อนออกหายไป');
    assert($('input[data-ap="herbForm"]:checked').value === 'internal', 'รูปแบบสมุนไพรหาย');
  });

  test('KBS-139 ข้อ 4.1 แบบฟอร์มประวัติและภาพแยกรายผลิตภัณฑ์: ยังไม่แนบส่งไม่ได้ · ช่องภาพไม่รับ PDF · แนบครบแล้วขั้นนี้ครบ', async function () {
    var keys = ['ph-product', 'ph-product1', 'ph-product2', 'ph-sign', 'ph-wide'];
    var box = function (k) { return '[data-slot-box="' + k + '"]'; };
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit'); }, 'หน้าตรวจทาน');
    var links = $$('[data-step-link]').filter(function (a) { return /^ข้อ 4\.1 .*ยังไม่ได้แนบไฟล์/.test(a.textContent); });
    assert(links.length === 7, 'ต้องแจ้งแบบฟอร์มประวัติ โลโก้ และภาพ 5 ช่องที่ยังไม่แนบ: ' + text('.notice.red'));
    links[0].click();
    await waitFor(function () { return $(box('ph-product')) && $(box('4.1a')); }, 'คลิกแล้วไปข้อ 4.1');
    assert(/เศรษฐกิจ/.test(text('.step.on')), 'ต้องอยู่ขั้นเศรษฐกิจ: ' + text('.step.on'));
    assert(must($(box('4.1a'))) && must($(box('4.1b'))), 'แบบฟอร์มประวัติและโลโก้จำเป็น (KBS-144)');
    assert($('input[data-up="4.1b"]').accept === '.jpg,.jpeg,.png,.ai' && /JPG, PNG หรือ AI/.test(text(box('4.1b'))), 'โลโก้รับรูปและ AI (KBS-200)');
    attach('4.1b', [new File([pdfDoc(1)], 'โลโก้.ai', { type: 'application/postscript' })]);
    await waitFor(function () { return !$('.uploading') && /โลโก้\.ai/.test(text(box('4.1b') + ' .file')); }, 'แนบโลโก้ AI', 20000);
    attach('4.1a', [pdf('ประวัติ.pdf')]);
    await waitFor(function () { return !$('.uploading') && $$(box('4.1a') + ' .file').length === 1; }, 'แนบแบบฟอร์มประวัติ', 20000);
    keys.forEach(function (k) {
      var inp = $('input[data-up="' + k + '"]');
      assert(inp && inp.accept === '.jpg,.jpeg,.png' && must($(box(k))), k + ' ต้องจำเป็นและรับเฉพาะรูป: ' + (inp && inp.accept));
    });
    assert(/ทั้งหมดที่ได้รับอนุญาตและมีการผลิต/.test(text(box('ph-product'))) && /1 ภาพ/.test(text(box('ph-product'))), 'ภาพรวมผลิตภัณฑ์ใน 1 ภาพ');
    assert(/อันดับ 2 · น้ำพริกตาแดง/.test(text(box('ph-product2') + ' legend')) && getComputedStyle($(box('ph-product3'))).display === 'none', 'ภาพแยกตามผลิตภัณฑ์ที่กรอก');
    attach('ph-product', [pdf('สินค้า.pdf')]);
    await waitFor(function () { return /รับเฉพาะรูปภาพ/.test(toastText()); }, 'ปฏิเสธ PDF ในช่องภาพ');
    keys.forEach(function (k) { attach(k, [png(k + '.png')]); });
    await waitFor(function () { return !$('.uploading') && keys.every(function (k) { return $$(box(k) + ' .file').length === 1; }); }, 'แนบรูปครบ 5 ช่อง', 20000);
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(keys.every(function (k) { return (r.files[k] || []).length === 1; }), 'เซิร์ฟเวอร์ต้องมีภาพครบ: ' + JSON.stringify(Object.keys(r.files)));
    var st = $$('[data-step]').filter(function (b) { return /เศรษฐกิจ/.test(b.textContent); })[0];
    assert(st && /ครบแล้ว|เว้นข้อไม่บังคับ/.test(st.textContent), 'ขั้นเศรษฐกิจต้องไม่มีข้อที่ขาด: ' + (st && st.textContent));
  });

  test('ตรวจทาน: ปุ่มส่งต้องรอติ๊กรับรอง แล้วส่งสำเร็จ', async function () {
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit'); }, 'หน้าตรวจทาน');
    assert(/ครบถ้วนแล้ว/.test(text('#step-body')), 'ควรแจ้งว่าครบถ้วน: ' + text('.notice.red'));
    assert(/ต่ำกว่าระดับพอใช้/.test(text('#step-body')), 'ควรเตือนข้อ 2.4 ต่ำกว่าเกณฑ์');
    assert($('#submit').disabled, 'ยังไม่ติ๊กรับรอง ปุ่มต้องกดไม่ได้');
    assert(/คะแนนเต็ม/.test(text('#step-body thead')), 'หัวตาราง "คะแนนเต็ม"');
    // KBS-144: A ส่งผลิตภัณฑ์อันดับ 1–3 ที่กรอก อย่างละ 1 ชิ้น
    assert(/"น้ำพริกเผา" และ "น้ำพริกตาแดง" อย่างละ 1 ชิ้น/.test(text('#sample-ship')), 'บอกชื่อผลิตภัณฑ์ที่กรอกและจำนวน: ' + text('#sample-ship'));
    click('#consent');
    await sleep(100);
    assert($('#submit').disabled, 'ยังไม่ติ๊กรับทราบการส่งผลิตภัณฑ์ ปุ่มต้องกดไม่ได้');
    click('#sample-ack');
    await waitFor(function () { return $('#submit') && !$('#submit').disabled; }, 'ปุ่มส่งเปิด');
    click('#submit');
    await waitFor(function () { return $('.modal'); }, 'กล่องยืนยันส่ง');
    click('.modal [data-ans="0"]');
    await sleep(100);
    assert(!$('.modal') && $('#submit') && !$('#submit').disabled, 'กดยกเลิกแล้วต้องยังไม่ส่ง');
    click('#submit');
    await okModal();
    await waitFor(function () { return /ส่งใบสมัครเรียบร้อยแล้ว/.test(text('#step-body')); }, 'ส่งสำเร็จ');
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.status === 'ส่งแล้ว', 'สถานะบนเซิร์ฟเวอร์ต้องเป็นส่งแล้ว');
    // KBS-164: ระบบส่งอีเมลยืนยันถึงผู้สมัคร · หน้านี้บอกสิ่งที่ต้องทำต่อด้วย (KBS-162)
    assert(/ระบบส่งอีเมลยืนยันไปที่ /.test(text('.tracking-note')) && text('.tracking-note').indexOf(EMAIL) >= 0, 'ต้องบอกว่าส่งอีเมลยืนยันไปที่อีเมลใด: ' + text('.tracking-note'));
    var after = text('.application-tracking #sample-ship');
    assert(/อย่างละ 1 ชิ้น/.test(after) && after.indexOf(annualId) >= 0 && /ผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อ/.test(after), 'หลังส่งต้องบอกวิธีส่งผลิตภัณฑ์: ' + after);
    assert(!$('#sample-ack') && !/ทางอีเมล|เปิดใบสมัครนี้เพื่อดู/.test(after), 'หลังส่งไม่มีช่องติ๊กและไม่มีบรรทัดบอกล่วงหน้า');
    assert(/แจ้งสำนักงานสาธารณสุขจังหวัด/.test(text('.application-tracking .pho-notice')), 'หลังส่งต้องบอกให้แจ้ง สสจ.');
  });

  test('ส่งแล้ว: อ่านอย่างเดียว และรายการแสดงสถานะ/คะแนน', async function () {
    goStepTitled('คุณสมบัติ');
    await waitFor(function () { return $('[data-item="1.1"]'); }, 'ขั้นคุณสมบัติ');
    assert(!$('[data-up]') && !$('[data-del]'), 'ต้องไม่มีปุ่มแนบ/ลบ');
    assert(!$('.slot-sample'), 'ใบที่ส่งแล้วไม่ต้องแสดงลิงก์ตัวอย่างเอกสาร (KBS-152)');
    assert($$('#step-body input').every(function (i) { return i.disabled; }), 'ช่องกรอกต้องปิด');
    await backToList();
    var row = $('[data-open="' + annualId + '"]').closest('.app-row').innerText;
    assert(/ตรวจเอกสาร/.test(row), 'รายการต้องแสดงสถานะพิจารณา "ตรวจเอกสาร" (KBS-51)');
    assert(/ดูใบสมัคร/.test(row), 'ปุ่มต้องเป็นดูใบสมัคร');
  });

  test('KBS-51 ขอเอกสารเพิ่มเติม: แถบเหลือง · แนบเฉพาะข้อที่ขอ · ลบได้เฉพาะไฟล์ใหม่ · ส่งกลับแล้วเป็นตรวจเอกสาร', async function () {
    // จำลองระบบเจ้าหน้าที่ขอเอกสาร (แท็บ "ขอเอกสารเพิ่ม" ใน Sheet เดียวกัน)
    var last = function (v) { return fetch('/admin/setting', { method: 'POST', body: new URLSearchParams({ key: 'docRequestLastDate', value: v }) }); };
    await last('31/12/2590');
    await sleep(1100); // ภาพเพิ่งแนบก่อนส่งใบสมัคร: ให้เวลาขอเป็นคนละวินาที ภาพเดิมจึงไม่นับเป็นไฟล์ส่งเพิ่ม (KBS-111)
    await fetch('/admin/docreq', { method: 'POST', body: new URLSearchParams({ id: annualId, items: '1.2, 2.1, 4.1', message: 'ขอภาพถ่ายพื้นที่บรรจุเพิ่มเติม', due: '2026-12-31' }) });
    await login(EMAIL);
    var row = $('[data-open="' + annualId + '"]').closest('.app-row').innerText;
    assert(/ขอเอกสารเพิ่มเติม/.test(row) && /ส่งเอกสารเพิ่ม/.test(row), 'รายการต้องแสดงขอเอกสารเพิ่มเติม: ' + row);
    click('[data-open="' + annualId + '"]');
    await waitFor(function () { return $('#doc-req') && $('[data-item="1.2"].item-asked'); }, 'แถบขอเอกสาร + เปิดที่ข้อแรกที่ขอ', 12000);
    assert(/ขอภาพถ่ายพื้นที่บรรจุ/.test(text('#doc-req')) && /31 ธ\.ค\. 2569/.test(text('#doc-req')), 'แถบต้องมีข้อความและกำหนดส่ง');
    assert(/ขอเอกสารเพิ่มเติม/.test(text('.form-band')), 'หัวต้องแสดงสถานะขอเอกสารเพิ่มเติม');
    assert($('#doc-return').disabled, 'ยังไม่แนบไฟล์ ปุ่มส่งต้องกดไม่ได้');
    var ups = $$('[data-up]').map(function (i) { return i.closest('[data-item]').getAttribute('data-item'); });
    assert(ups.length && ups.every(function (id) { return id === '1.2'; }), 'แนบได้เฉพาะข้อที่ขอ: ' + ups);
    assert(!$('[data-del]'), 'ไฟล์เดิมลบไม่ได้');
    assert($$('#step-body input:not([type="file"])').every(function (i) { return i.disabled; }), 'แก้คำตอบไม่ได้');
    attach($('[data-item="1.2"] [data-up]').getAttribute('data-up'), [pdf('extra-1.pdf'), pdf('extra-2.pdf')]);
    await waitFor(function () { return !$('.uploading') && text('#doc-req-n') === '2'; }, 'แนบเพิ่ม 2 ไฟล์', 20000);
    assert(!$('#doc-return').disabled, 'แนบแล้วปุ่มส่งต้องกดได้');
    assert($$('[data-item="1.2"] [data-del]').length === 2 && /ส่งเพิ่ม/.test(text('[data-item="1.2"]')), 'ไฟล์ใหม่มีป้ายส่งเพิ่มและลบได้');
    click($$('[data-item="1.2"] [data-del]')[0]);
    await okModal();
    await waitFor(function () { return text('#doc-req-n') === '1'; }, 'ลบไฟล์ใหม่');
    click('[data-ask-item="2.1"]');
    await waitFor(function () { return $('[data-item="2.1"] [data-up]'); }, 'ลิงก์ไปข้อ 2.1');
    assert(/ขอเอกสารเพิ่มเติม/.test(text('#doc-req')), 'ทุกขั้นตอนมีแถบขอเอกสาร');
    // พ้นวันสุดท้าย (KBS-140): เห็นข้อความแทนปุ่ม แนบไม่ได้ · เลื่อนวันแล้วแนบต่อได้
    await last('01/01/2560');
    await backToList();
    click('[data-open="' + annualId + '"]');
    await waitFor(function () { return $('#doc-req'); }, 'เปิดใบสมัครหลังพ้นวันสุดท้าย', 12000);
    assert(/พ้นกำหนดส่งเอกสารเพิ่มเติมแล้ว/.test(text('#doc-req')) && !$('#doc-return') && !$('[data-up]') && !$('[data-del]'), 'พ้นวันสุดท้ายแล้วต้องแนบ ลบ หรือส่งไม่ได้: ' + text('#doc-req'));
    await last('31/12/2590');
    await backToList();
    click('[data-open="' + annualId + '"]');
    await waitFor(function () { return $('#doc-return'); }, 'เลื่อนวันสุดท้ายแล้วส่งได้อีก', 12000);
    // ขอภาพใหม่ที่ข้อ 4.1 (KBS-139): เปิดเฉพาะช่องที่ใช้กับใบนี้ของข้อนั้น
    click('[data-ask-item="4.1"]');
    await waitFor(function () { return $('[data-item="4.1"] [data-up]'); }, 'ลิงก์ไปข้อ 4.1');
    assert($$('[data-up]').every(function (i) { return i.closest('[data-item]').getAttribute('data-item') === '4.1'; }), 'แนบได้เฉพาะข้อ 4.1');
    assert(getComputedStyle($('[data-slot-box="ph-product3"]')).display === 'none', 'อันดับที่ไม่ได้กรอกไม่มีช่อง');
    attach('ph-sign', [png('sign-new.png')]);
    await waitFor(function () { return !$('.uploading') && text('#doc-req-n') === '2'; }, 'แนบภาพใหม่', 20000);
    assert(/ส่งเพิ่ม/.test(text('[data-slot-box="ph-sign"]')) && $$('[data-slot-box="ph-sign"] [data-del]').length === 1, 'ภาพใหม่มีป้ายส่งเพิ่ม ลบได้เฉพาะภาพใหม่');
    assert(document.documentElement.scrollWidth <= window.innerWidth + 1, 'หน้าไม่ล้นแนวนอน');
    click('#doc-return');
    await okModal();
    await waitFor(function () { return !$('#doc-req') && /ตรวจเอกสาร/.test(text('.form-band')); }, 'ส่งเอกสารเพิ่มแล้ว', 12000);
    assert(/ส่งเอกสารเพิ่มเติมแล้ว/.test(toastText()), 'ต้องแจ้งว่าส่งแล้ว');
    assert(!$('[data-up]') && !$('[data-del]'), 'ส่งแล้วแนบ/ลบไม่ได้');
    var r = await server('apiGetApp', tok(EMAIL), annualId);
    assert(r.review.stage === 'review' && !r.review.request, 'เซิร์ฟเวอร์ต้องกลับเป็นตรวจเอกสาร');
    clearToast();
    await backToList();
    assert(/ตรวจเอกสาร/.test($('[data-open="' + annualId + '"]').closest('.app-row').innerText), 'รายการกลับเป็นตรวจเอกสาร');
  });

  test('Best of the best: ใบอนุญาตไม่ถึง 2 ปี → ตัดสิทธิ์ ส่งไม่ได้', async function () {
    var id = await create('best');
    assert(/^QA70-B-/.test(id), 'เลขคำขอ B');
    // B ไม่มีข้อประวัติในเกณฑ์: แบบฟอร์มประวัติ โลโก้ และภาพอยู่ขั้นข้อมูลผู้สมัคร (KBS-139) · แนบได้เมื่อกรอกชื่อและจังหวัดแล้ว (KBS-107)
    ['1b', 'ph-logo', 'ph-product', 'ph-product1', 'ph-sign', 'ph-wide'].forEach(function (k) { assert($('.profile-files [data-slot-box="' + k + '"]'), 'ขั้นแรกต้องมีช่อง ' + k); });
    assert($$('input[data-up]').every(function (i) { return i.disabled; }) && !$('#profile-gate').hidden, 'ช่องแนบไฟล์ต้องกดไม่ได้จนกว่าจะกรอกชื่อและจังหวัด');
    assert(getComputedStyle($('[data-slot-box="ph-product2"]')).display === 'none', 'ยังไม่กรอกอันดับ 2');
    await fillApplicant('cosmetic');
    type('[data-ap="productName2"]', 'สบู่สมุนไพร');
    type('[data-ap="productRegNo2"]', '12-1-6500000001');
    assert($$('input[data-up]').every(function (i) { return !i.disabled; }) && $('#profile-gate').hidden, 'กรอกแล้วแนบไฟล์ได้');
    assert(getComputedStyle($('[data-slot-box="ph-product2"]')).display !== 'none' && /อันดับ 2 · สบู่สมุนไพร/.test(text('[data-slot-box="ph-product2"] legend')), 'พิมพ์ชื่ออันดับ 2 แล้วช่องภาพขึ้นทันที');
    assert(must($('[data-slot-box="1b"]')) && must($('[data-slot-box="ph-logo"]')), 'ประวัติและโลโก้จำเป็น (KBS-146)');
    goStepTitled('มาตรฐาน');
    await waitFor(function () { return $('input[data-opt="5"]'); }, 'ขั้นมาตรฐาน');
    assert(!$('[data-item="5"] [data-calc]') && $$('input[data-opt="5"]').length === 3, 'ข้อ 5 เลือกเอง ไม่มีช่องวันที่ (KBS-146)');
    click('input[data-opt="5"][value="gt3"]');
    assert(pill('5') === '10 / 10', 'มากกว่า 3 ปีได้ 10: ' + pill('5'));
    click('input[data-opt="5"][value="lt2"]');
    assert(/^ตัดสิทธิ์/.test(pill('5')), 'น้อยกว่า 2 ปีถูกตัดสิทธิ์: ' + pill('5'));
    click('input[data-opt="4"][value="excellent"]');
    assert(pill('4') === '11–15 / 15', 'เครื่องสำอางเลือกระดับเอง ต้องได้ช่วง 11–15');
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit'); }, 'หน้าตรวจทาน');
    assert(/ข้อ 5 — เลือกตัวเลือกที่ทำให้ถูกตัดสิทธิ์/.test(text('#step-body')), 'ต้องแจ้งข้อ 5 ตัดสิทธิ์');
    assert(/ข้อ 6 — ข้อนี้ต้องตอบ/.test(text('#step-body')), 'ข้อ 6 ไม่ตอบต้องส่งไม่ได้');
    assert($('#sample-ack') && /"สบู่สมุนไพร" อย่างละ 1 ชิ้น/.test(text('#sample-ship')), 'B ส่งผลิตภัณฑ์ที่กรอก อย่างละ 1 ชิ้น (KBS-146): ' + text('#sample-ship'));
    click('#consent');
    click('#sample-ack');
    await sleep(100);
    assert($('#submit').disabled, 'มีปัญหาอยู่ ปุ่มส่งต้องกดไม่ได้');
    var link = $$('[data-step-link]').filter(function (a) { return /ข้อ 5/.test(a.textContent); })[0];
    link.click();
    await waitFor(function () { return $('input[data-opt="5"]'); }, 'คลิกปัญหาแล้วไปขั้นที่เกี่ยวข้อง');
    await waitFor(function () { return document.activeElement.id === 'title-5'; }, 'KBS-76 ต้องไปที่ข้อ 5 เลย ไม่หยุดที่หัวขั้น');
    var top5 = $('[data-item="5"]').getBoundingClientRect().top;
    assert(top5 >= -1 && top5 < window.innerHeight - 100, 'KBS-76 ข้อ 5 ต้องอยู่ในจอ (top ' + Math.round(top5) + ' จอสูง ' + window.innerHeight + ')');
    await saved();
    await backToList();
  });

  test('KBS-111 ขอภาพประกอบใหม่ (B): เปิดเฉพาะช่องภาพในขั้นข้อมูลผู้สมัคร แบบฟอร์มประวัติไม่ได้ขอ', async function () {
    var id = await readyApp('best', { consent: true, sampleAck: true, applicant: Object.assign({ productType: 'food' }, APPLICANT), answers: { '1': { choice: 'sme' }, '4': { pct: '95' }, '5': { choice: 'gt3' }, '6': { choice: 'clean' }, '7': { choice: 'y3' } } });
    var cur = await server('apiGetApp', tok(EMAIL), id);
    await server('apiSubmit', tok(EMAIL), id, cur.data, cur.updatedAt);
    await sleep(1100); // ภาพเดิมแนบคนละวินาทีกับเวลาขอ
    await fetch('/admin/docreq', { method: 'POST', body: new URLSearchParams({ id: id, items: 'photos', message: 'ขอภาพป้ายชื่อใหม่', due: '2026-12-31' }) });
    await login(EMAIL);
    click('[data-open="' + id + '"]');
    await waitFor(function () { return $('#doc-req') && $('.profile-files .notice.asked'); }, 'แถบขอเอกสาร + ขั้นข้อมูลผู้สมัคร', 12000);
    var link = $('[data-ask-item="photos"]');
    assert(link.textContent === 'ภาพประกอบการนำเสนอ', 'ลิงก์ต้องเรียกชื่อภาพประกอบ: ' + link.textContent);
    click(link);
    await waitFor(function () { return document.activeElement.id === 'profile-h'; }, 'ลิงก์ไปภาพประกอบ');
    var ups = $$('[data-up]').filter(function (i) { return !i.closest('.slot').hidden; }).map(function (i) { return i.getAttribute('data-up'); });
    assert(ups.join() === 'ph-logo,ph-product,ph-product1,ph-sign,ph-wide', 'เปิดเฉพาะช่องภาพ: ' + ups);
    attach('ph-sign', [png('sign-new.png')]);
    await waitFor(function () { return !$('.uploading') && text('#doc-req-n') === '1'; }, 'แนบภาพใหม่', 20000);
    assert(/ส่งเพิ่ม/.test(text('[data-slot-box="ph-sign"]')) && $$('[data-slot-box="ph-sign"] [data-del]').length === 1, 'ลบได้เฉพาะภาพใหม่');
    await backToList();
  });

  /** ข้อ 1.4 ของ P, E: 2 ช่องเหมือน A ข้อ 1.6 เคยถูกลงโทษ = ตัดสิทธิ์ ไม่เคย = ผ่าน (KBS-130) */
  async function punishChoice() {
    await waitFor(function () { return $('input[data-opt="1.4"]'); }, 'ข้อ 1.4');
    var opts = $$('input[data-opt="1.4"]');
    assert(opts.length === 2 && opts.every(function (o) { return o.type === 'radio'; }), 'ข้อ 1.4 ต้องมี 2 ช่องให้เลือก: ' + opts.length);
    assert(!$('[data-slot-box^="1.4"]'), 'ข้อ 1.4 ต้องไม่มีช่องแนบไฟล์');
    assert(pill('1.4') === 'ยังไม่ครบ', 'ยังไม่ตอบข้อ 1.4: ' + pill('1.4'));
    click('input[data-opt="1.4"][value="case"]');
    await waitFor(function () { return pill('1.4') === 'ตัดสิทธิ์'; }, 'เคยถูกลงโทษ ข้อ 1.4 ถูกตัดสิทธิ์');
    click('input[data-opt="1.4"][value="certify"]');
    await waitFor(function () { return pill('1.4') === 'ผ่าน'; }, 'ไม่เคยถูกลงโทษ ข้อ 1.4 ผ่าน');
  }

  test('ผลิตภัณฑ์ส่งออก: กรอกชื่อประเทศและเลือกจำนวนเอง (KBS-139) · รายได้ สัดส่วน คำนวณอัตโนมัติ · ไม่ส่งออกถูกตัดสิทธิ์', async function () {
    var id = await create('export');
    assert(/^QA70-E-\d{4}$/.test(id), 'เลขคำขอผิด: ' + id);
    await fillApplicant('food');
    goStepTitled('คุณสมบัติ');
    await punishChoice();
    goStepTitled('สู่สากล');
    await waitFor(function () { return $('input[data-opt="3.15"]'); }, 'ขั้นสู่สากล');
    click('input[data-opt="3.15"][value="c2"]');
    assert(pill('3.15') === '4 / 6' && must($('[data-slot-box="3.15a"]')), '2 ประเทศต้องได้ 4 และบังคับแนบไฟล์: ' + pill('3.15'));
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit'); }, 'หน้าตรวจทาน');
    assert(/ข้อ 3\.15 ชื่อประเทศ.*ยังไม่ได้กรอก/.test(text('#step-body')), 'เลือกจำนวนแล้วต้องกรอกชื่อประเทศ: ' + text('.notice.red'));
    goStepTitled('สู่สากล');
    await waitFor(function () { return $('[data-field="3.15"]'); }, 'ช่องชื่อประเทศ');
    type('[data-field="3.15"][data-key="countries"]', 'ลาว, กัมพูชา');
    type('[data-calc="3.16"][data-key="value"]', '500,001');
    assert(pill('3.16') === '6 / 6', 'มากกว่า 500,000 ต้องได้ 6: ' + pill('3.16'));
    type('[data-calc="3.17"][data-key="passed"]', '30,000'); type('[data-calc="3.17"][data-key="total"]', '1,000,000');
    assert(/ร้อยละ 3/.test(text('[data-calc-out="3.17"]')), 'ต้องคำนวณร้อยละ 3: ' + text('[data-calc-out="3.17"]'));
    assert(pill('3.17') === '4 / 6', 'ร้อยละ 3 ต้องได้ 4: ' + pill('3.17'));
    assert(!$('[data-item="3.18"] [data-calc]'), 'ข้อ 3.18 ไม่มีช่องวันที่ (KBS-146)');
    click('input[data-opt="3.18"][value="y2"]');
    assert(pill('3.18') === '4 / 6', 'ต่อเนื่อง 2 ปีได้ 4: ' + pill('3.18'));
    goStepTitled('คุณสมบัติเฉพาะ');
    await waitFor(function () { return $('input[data-opt="3.2"]'); }, 'ขั้นคุณสมบัติเฉพาะ');
    click('input[data-opt="3.2"][value="no"]');
    assert(pill('3.2') === 'ตัดสิทธิ์', 'ไม่ส่งออกต้องตัดสิทธิ์');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), id);
    assert(r.data.answers['3.15'].countries === 'ลาว, กัมพูชา' && r.data.answers['3.15'].choice === 'c2', 'ชื่อประเทศไม่ถูกบันทึก');
    assert(r.data.answers['3.16'].value === '500001', 'เซิร์ฟเวอร์ต้องตัดจุลภาค: ' + r.data.answers['3.16'].value);
    await backToList();
  });

  test('ผลิตภัณฑ์ดีเด่น: มูลค่าจำหน่าย และฉลากไม่ถูกต้องถูกตัดสิทธิ์', async function () {
    productId = await create('product');
    assert(!$('[data-ap="productName2"]') && !$('.profile-files'), 'รางวัลผลิตภัณฑ์กรอกรายการเดียว และไม่มีช่องไฟล์ขั้นแรก');
    await fillApplicant('food');
    goStepTitled('คุณสมบัติ');
    await punishChoice();
    goStepTitled('เกณฑ์เฉพาะ');
    await waitFor(function () { return $('[data-calc="3.14"]'); }, 'ขั้นเกณฑ์เฉพาะ');
    assert(/ชุดรางวัลผลิตภัณฑ์/.test(text('[data-slot-box="3.5a"] .slot-template')), 'รางวัลผลิตภัณฑ์ต้องได้ชุดผลิตภัณฑ์ (KBS-114)');
    type('[data-calc="3.14"][data-key="price"]', '120'); type('[data-calc="3.14"][data-key="qty"]', '3,001');
    assert(pill('3.14') === '3 / 3', '120×3001 = 360,120 ต้องได้ 3');
    click('input[data-opt="3.2"][value="bad"]');
    assert(pill('3.2') === 'ตัดสิทธิ์', 'ข้อ 3.2 ฉลากไม่ถูกต้องต้องตัดสิทธิ์');
    await saved();
  });

  test('KBS-100 ผลิตภัณฑ์ดีเด่น: หน้าตรวจทานแจ้งส่งผลิตภัณฑ์ 3 ชิ้นพร้อมที่อยู่ · ติ๊กรับทราบแล้วบันทึกถึงเซิร์ฟเวอร์', async function () {
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#sample-ack'); }, 'ช่องรับทราบการส่งผลิตภัณฑ์');
    var box = text('#sample-ship');
    assert(/ภายในวันที่ 12 กุมภาพันธ์ 2570/.test(box) && /ผลิตภัณฑ์ที่มีวันหมดอายุสั้น โปรดติดต่อ/.test(box) && !/ยังไม่ต้องส่ง/.test(box) && /ระบบจะส่งรายละเอียดนี้ไปทางอีเมลด้วย/.test(box), 'ต้องบอกวันสุดท้ายและผู้ติดต่อของผลิตภัณฑ์หมดอายุสั้น (KBS-140): ' + box);
    assert(/แจ้งสำนักงานสาธารณสุขจังหวัด/.test(text('#step-body .pho-notice')), 'ก่อนส่งต้องบอกให้แจ้ง สสจ.');
    assert(/3 ชิ้น/.test(box) && box.indexOf(productId) >= 0 && box.indexOf(APPLICANT.productName) >= 0, 'ต้องบอกจำนวน เลขคำขอ และชื่อผลิตภัณฑ์: ' + box);
    assert(/ติวานนท์/.test(text('#sample-ship .ship-to')) && getComputedStyle($('#sample-ship .ship-to')).whiteSpace === 'pre-line', 'ที่อยู่จัดส่งแสดงตามบรรทัด');
    assert($('#sample-ack').getAttribute('aria-describedby') === 'sample-ship' && $('label[for="sample-ack"]'), 'ช่องติ๊กมี label และผูกกับคำอธิบาย');
    assert(!$('#sample-ack').checked, 'เริ่มต้นยังไม่ติ๊ก');
    var order = $('#sample-ack').compareDocumentPosition($('#submit'));
    assert(order & Node.DOCUMENT_POSITION_FOLLOWING, 'ช่องรับทราบอยู่ก่อนปุ่มส่ง');
    click('#sample-ack');
    await saved();
    var r = await server('apiGetApp', tok(EMAIL), productId);
    assert(r.data.sampleAck === true, 'บันทึกการรับทราบถึงเซิร์ฟเวอร์');
    assert($('#sample-ack').checked, 'วาดใหม่แล้วยังติ๊กอยู่');
  });

  test('แก้จากสองหน้าจอ: หน้าจอที่ข้อมูลเก่าโหลดข้อมูลล่าสุด ไม่เขียนทับ', async function () {
    var latest = await server('apiGetApp', tok(EMAIL), productId);
    latest.data.applicant.nameEn = 'From Phone';
    await server('apiSaveApp', tok(EMAIL), productId, latest.data, latest.updatedAt); // อีกหน้าจอบันทึกก่อน
    goStepTitled('ข้อมูลผู้สมัคร');
    await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'ขั้นข้อมูลผู้สมัคร');
    type('[data-ap="nameEn"]', 'From Laptop');
    await waitFor(function () { return /หน้าจออื่น/.test(toastText()); }, 'แจ้งว่าถูกแก้จากหน้าจออื่น', 15000);
    await waitFor(function () { return $('[data-ap="nameEn"]') && $('[data-ap="nameEn"]').value === 'From Phone'; }, 'โหลดข้อมูลล่าสุด');
    clearToast();
    var r = await server('apiGetApp', tok(EMAIL), productId);
    assert(r.data.applicant.nameEn === 'From Phone', 'ข้อมูลอีกหน้าจอถูกเขียนทับ');
    type('[data-ap="nameEn"]', 'After Reload');
    await saved();
    r = await server('apiGetApp', tok(EMAIL), productId);
    assert(r.data.applicant.nameEn === 'After Reload', 'หลังโหลดใหม่ต้องบันทึกต่อได้');
  });

  test('KBS-37 สองแท็บ: อีกหน้าจอแก้เบอร์ → หน้านี้ (ข้อมูลเก่า) แนบไฟล์ → แก้ต่อแล้วต้องไม่ทับเบอร์ของอีกหน้าจอ', async function () {
    var latest = await server('apiGetApp', tok(EMAIL), productId);
    latest.data.applicant.phone = '0899999999';
    await server('apiSaveApp', tok(EMAIL), productId, latest.data, latest.updatedAt); // อีกหน้าจอบันทึกก่อน
    goStepTitled('คุณสมบัติ');
    await waitFor(function () { return $('input[data-up]'); }, 'ขั้นคุณสมบัติ');
    var inputs = $$('input[data-up]'), slot = inputs[inputs.length - 1].getAttribute('data-up');
    attach(slot, [pdf('tab-b.pdf')]);
    await waitFor(function () { return $$('.fname').some(function (e) { return e.textContent === 'tab-b.pdf'; }); }, 'แนบไฟล์เสร็จ', 15000);
    goStepTitled('ข้อมูลผู้สมัคร');
    await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'ขั้นข้อมูลผู้สมัคร');
    type('[data-ap="nameEn"]', 'Tab B');
    await waitFor(function () { return /หน้าจออื่น/.test(toastText()); }, 'แจ้งว่าถูกแก้จากหน้าจออื่น', 15000);
    await waitFor(function () { return $('[data-ap="phone"]') && $('[data-ap="phone"]').value === '0899999999'; }, 'โหลดเบอร์ล่าสุด');
    clearToast();
    var r = await server('apiGetApp', tok(EMAIL), productId);
    assert(r.data.applicant.phone === '0899999999', 'เบอร์ของอีกหน้าจอถูกเขียนทับ');
    assert((r.files[slot] || []).some(function (f) { return f.name === 'tab-b.pdf'; }), 'ไฟล์ที่แนบต้องอยู่');
  });

  /* KBS-76: หน้านี้ยังเป็นร่าง แต่คำขอถูกส่งหรือแก้ไขไปแล้วที่อื่น */
  async function openDraft(id) {
    if ($('.back-link')) await backToList(); else { App.S.apps = null; App.go('portal'); }
    await waitFor(function () { return $('[data-open="' + id + '"]'); }, 'รายการมี ' + id, 15000);
    click('[data-open="' + id + '"]');
    await waitFor(function () { return text('.form-band .pill') === id && $('[data-ap="nameEn"]'); }, 'เปิดร่าง ' + id);
    clearToast();
  }
  async function submitElsewhere(id) {
    var cur = await server('apiGetApp', tok(EMAIL), id);
    await server('apiSubmit', tok(EMAIL), id, cur.data, cur.updatedAt);
  }
  /** แบบฟอร์มที่ค้างอยู่ต้องเปลี่ยนเป็นหน้าสรุปแบบอ่านอย่างเดียวเอง */
  async function becomesSummary(why) {
    await waitFor(function () { return /ส่งใบสมัครเรียบร้อยแล้ว/.test(text('#step-body')); }, why + ' → หน้าสรุปแบบส่งแล้ว');
    assert(/ส่งแล้ว/.test(text('.app-header-actions')) && !$('#save-draft') && !$('#submit'), why + ' → ต้องเป็นอ่านอย่างเดียว');
  }

  test('KBS-76 อีกหน้าจอส่งคำขอไปแล้ว: พิมพ์หรือแนบไฟล์ในหน้าที่ค้างอยู่ → เป็นหน้าสรุป ไม่ลองบันทึกซ้ำ', async function () {
    var ids = await Promise.all([readyCopy(annualId), readyCopy(annualId)]), typed = ids[0], attached = ids[1];
    var realFetch = window.fetch, saves = 0;
    window.fetch = function (url) { if (/\/api\/apiSaveApp/.test(String(url))) saves++; return realFetch.apply(this, arguments); };
    try {
      await openDraft(typed);
      await submitElsewhere(typed);
      type('[data-ap="nameEn"]', 'Old Tab');
      await becomesSummary('พิมพ์ต่อ');
      assert(/ส่งแล้ว/.test(toastText()) && /ไม่ถูกบันทึก/.test(toastText()), 'ต้องบอกเหตุผล: ' + toastText());
      var before = saves;
      await sleep(2600); // เดิมลองบันทึกใหม่ครั้งแรกที่ 2 วินาที แล้วลองไปเรื่อย ๆ
      assert(saves === before, 'ต้องไม่ลองบันทึกซ้ำ (บันทึกเพิ่ม ' + (saves - before) + ' ครั้ง)');
    } finally { window.fetch = realFetch; }
    await openDraft(attached);
    goStepTitled('คุณสมบัติ');
    await waitFor(function () { return $('input[data-up]'); }, 'ขั้นคุณสมบัติ');
    await submitElsewhere(attached);
    attach($('input[data-up]').getAttribute('data-up'), [pdf('after-submit.pdf')]);
    await becomesSummary('แนบไฟล์');
    assert(!/after-submit/.test(JSON.stringify((await server('apiGetApp', tok(EMAIL), attached)).files)), 'ไฟล์ที่แนบหลังส่งต้องไม่เข้าคำขอ');
  });

  test('KBS-76 ส่งสำเร็จแต่คำตอบมาไม่ถึง (เน็ตหลุด): กดส่งอีกครั้งต้องเห็นว่าส่งแล้ว ไม่ค้างเป็นร่าง', async function () {
    var id = await readyCopy(annualId), realFetch = window.fetch, lost = 0;
    await openDraft(id);
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit') && !$('#submit').disabled; }, 'พร้อมส่ง');
    window.fetch = function (url) {
      var r = realFetch.apply(this, arguments);
      if (!/\/api\/apiSubmit/.test(String(url)) || lost++) return r;
      return r.then(function () { throw new TypeError('Failed to fetch'); }); // ถึงเซิร์ฟเวอร์แล้ว แต่หน้าเว็บไม่ได้คำตอบ
    };
    try {
      click('#submit'); await okModal();
      await waitFor(function () { return /เชื่อมต่ออินเทอร์เน็ตไม่ได้/.test(toastText()) && $('#submit') && !$('#submit').disabled; }, 'แจ้งว่าเน็ตหลุด กดส่งใหม่ได้');
      click('#submit'); await okModal();
      await becomesSummary('กดส่งอีกครั้ง');
    } finally { window.fetch = realFetch; }
  });

  test('KBS-163 เจ้าหน้าที่เปิดให้แก้ไขใบที่ส่งแล้ว: รายการและทุกขั้นเตือนให้กดส่งอีกครั้ง · ไม่มีปุ่มลบ · ส่งใหม่ด้วยเลขคำขอเดิม', async function () {
    var id = await readyCopy(annualId);
    await submitElsewhere(id);
    // สิ่งที่ปุ่ม "เปิดให้แก้ไข" ของผู้ดูแลทำ: สถานะกลับเป็นร่าง เวลาส่งครั้งแรกยังอยู่
    await fetch('/admin/unlock', { method: 'POST', body: new URLSearchParams({ id: id }) });
    if ($('.back-link')) await backToList();
    App.S.apps = null; App.go('portal');
    var row = function () { var b = $('[data-open="' + id + '"]'); return b ? b.closest('.app-row') : null; };
    await waitFor(function () { return row() && /เจ้าหน้าที่เปิดให้แก้ไข ต้องกดส่งอีกครั้ง/.test(row().innerText); }, 'รายการบอกว่าต้องกดส่งอีกครั้ง', 15000);
    assert(/แก้ไขต่อ/.test(row().innerText) && !row().querySelector('[data-delete]'), 'ใบที่เคยส่งแล้ว แก้ไขต่อได้ แต่ไม่มีปุ่มลบ: ' + row().innerText);
    click('[data-open="' + id + '"]');
    await waitFor(function () { return text('.form-band .pill') === id && $('#reopened'); }, 'เปิดใบสมัครที่เปิดให้แก้ไข', 12000);
    var note = text('#reopened');
    assert(/เจ้าหน้าที่เปิดให้แก้ไขใบสมัครนี้/.test(note) && /ต้องกด ส่งใบสมัคร อีกครั้ง/.test(note.replace(/\s+/g, ' ')) && /ถ้าไม่กดส่งอีกครั้ง ระบบจะถือว่ายังไม่ได้ส่งใบสมัคร/.test(note), 'แถบเตือน: ' + note);
    assert($('#reopened').getAttribute('role') === 'region' && $('#reopened').getAttribute('aria-label'), 'แถบเตือนมีชื่อให้โปรแกรมอ่านหน้าจอ');
    assert(!$('[data-ap="nameEn"]').disabled && $('#save-draft'), 'แก้ไขและบันทึกร่างได้');
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit') && $('#reopened'); }, 'ขั้นตรวจทานยังมีแถบเตือน');
    if ($('#sample-ack') && !$('#sample-ack').checked) click('#sample-ack');
    await waitFor(function () { return !$('#submit').disabled; }, 'พร้อมส่งอีกครั้ง');
    assert($('.notice').scrollWidth <= $('.notice').clientWidth + 1, 'แถบเตือนไม่ล้นจอ');
    click('#submit'); await okModal();
    await becomesSummary('ส่งอีกครั้งหลังเปิดให้แก้ไข');
    assert(!$('#reopened') && text('.form-band .pill') === id, 'ส่งแล้วแถบเตือนหาย เลขคำขอเดิม');
    assert((await server('apiGetApp', tok(EMAIL), id)).status === 'ส่งแล้ว', 'สถานะกลับเป็นส่งแล้ว');
  });

  test('KBS-76 บันทึกล้มเหลวแล้วกดส่งสำเร็จ: กลับหน้ารายการต้องไม่เตือนว่ายังบันทึกไม่สำเร็จ', async function () {
    var id = await readyCopy(annualId), realFetch = window.fetch, fails = 0;
    await openDraft(id);
    goStepTitled('ตรวจทาน');
    await waitFor(function () { return $('#submit') && !$('#submit').disabled; }, 'พร้อมส่ง');
    window.fetch = function (url) {
      // เน็ตกลับมาตอนกดส่ง: ก่อนส่งจริง หน้าเว็บส่งชุดที่ไม่รู้ผลซ้ำเพื่อให้รู้ว่าบันทึกไปแล้วหรือยัง (KBS-94)
      if (/\/api\/apiSaveApp/.test(String(url)) && !$('#submit[aria-busy]')) { fails++; return Promise.reject(new TypeError('Failed to fetch')); }
      return realFetch.apply(this, arguments);
    };
    try {
      click('#consent'); click('#consent'); // เอาออกแล้วติ๊กใหม่ → บันทึกอัตโนมัติ (ล้มเหลว)
      await waitFor(function () { return fails && /บันทึกไม่สำเร็จ/.test(text('#save-state')); }, 'บันทึกล้มเหลว');
      click('#submit'); await okModal();
      await waitFor(function () { return /ส่งใบสมัครเรียบร้อยแล้ว/.test(text('#step-body')); }, 'ส่งสำเร็จ');
      clearToast();
      await backToList();
      await waitFor(function () { return $('[data-open="' + id + '"]'); }, 'รายการโหลด', 15000);
      await sleep(300);
      assert(!/บันทึกไม่สำเร็จ/.test(toastText()), 'ส่งแล้ว ต้องไม่เตือนว่ายังบันทึกไม่สำเร็จ: ' + toastText());
    } finally { window.fetch = realFetch; }
  });

  test('KBS-76 อีกหน้าจอส่ง/แก้คำขอ แล้วหน้านี้พิมพ์และกลับหน้ารายการ: บอกว่าไม่ถูกบันทึก ไม่เด้งกลับเข้าฟอร์ม', async function () {
    var t = tok(EMAIL), id = await readyCopy(annualId);
    async function leaveAfterTyping(draft) {
      type('[data-ap="nameEn"]', 'Stale Leave');
      await backToList();
      await waitFor(function () { return /ไม่ถูกบันทึก/.test(toastText()); }, 'บอกว่าการแก้ไขล่าสุดไม่ถูกบันทึก');
      assert(toastText().indexOf(draft) >= 0, 'ต้องบอกเลขคำขอ: ' + toastText());
      await sleep(800);
      assert(App.S.view === 'portal' && $('.choose-grid'), 'ต้องอยู่หน้ารายการ ไม่เด้งกลับเข้าแบบฟอร์ม');
    }
    await openDraft(id);
    await submitElsewhere(id);
    await leaveAfterTyping(id);
    assert(/ดูใบสมัคร/.test(text('[data-open="' + id + '"]')), 'รายการต้องแสดงว่าส่งแล้ว');
    click('[data-open="' + productId + '"]');
    await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'เปิดร่าง ' + productId);
    clearToast();
    var other = await server('apiGetApp', t, productId);
    other.data.applicant.nameEn = 'From Other Screen';
    await server('apiSaveApp', t, productId, other.data, other.updatedAt);
    await leaveAfterTyping(productId);
    assert((await server('apiGetApp', t, productId)).data.applicant.nameEn === 'From Other Screen', 'ข้อมูลของอีกหน้าจอต้องไม่ถูกเขียนทับ');
    clearToast();
    click('[data-open="' + productId + '"]'); // เทสต์ถัดไปเริ่มจากแบบฟอร์มที่เปิดอยู่
    await waitFor(function () { return $('[data-ap="nameEn"]') && $('[data-ap="nameEn"]').value === 'From Other Screen'; }, 'เปิดร่างอีกครั้งได้ข้อมูลล่าสุด');
  });

  test('แนบไฟล์แล้วออกจากระบบทันที: ไฟล์ยังเข้าคำขอเดิม · token เดิมใช้ไม่ได้ · ไม่จำเครื่องถ้าไม่เลือก', async function () {
    goStepTitled('คุณสมบัติ');
    await waitFor(function () { return $('input[data-up]'); }, 'ขั้นคุณสมบัติ');
    var slot = $('input[data-up]').getAttribute('data-up');
    attach(slot, [pdf('late-1.pdf'), pdf('late-2.pdf')]);
    click('.back-link');
    await waitFor(function () { return $('#logout'); }, 'หน้ารายการ', 15000);
    click('#logout');
    await waitFor(function () { return $('#email'); }, 'กลับหน้าเข้าสู่ระบบ', 15000);
    assert(!localStorage.getItem('qa_session') && !sessionStorage.getItem('qa_session'), 'ออกจากระบบแล้วต้องไม่เหลือ session');
    var err = '';
    try { await server('apiLogin', tok(EMAIL)); } catch (e) { err = e.message; }
    assert(/หมดเวลาเข้าระบบ/.test(err), 'token เดิมต้องใช้ไม่ได้หลังออกจากระบบ');
    await login(EMAIL, { remember: false });
    assert(!localStorage.getItem('qa_session'), 'ไม่ได้เลือกจำเครื่อง ต้องไม่เก็บถาวร');
    assert(JSON.parse(sessionStorage.getItem('qa_session')).email === EMAIL, 'ต้องจำในแท็บนี้');
    var r = await server('apiGetApp', tok(EMAIL), productId);
    assert((r.files[slot] || []).length === 2, 'ไฟล์ที่ค้างในคิวต้องเข้าคำขอเดิมครบ 2 ไฟล์ แต่มี ' + (r.files[slot] || []).length);
  });

  test('อีเมลอื่นมองไม่เห็นคำขอ และเปิดตรง ๆ ไม่ได้', async function () {
    await login('other-' + RUN + '@example.com');
    assert(!$('.app-list'), 'อีเมลอื่นต้องไม่มีรายการ');
    var err = '';
    try { await server('apiGetApp', tok('other-' + RUN + '@example.com'), annualId); } catch (e) { err = e.message; }
    assert(/ไม่พบใบสมัคร/.test(err), 'เปิดคำขอของคนอื่นต้องไม่ได้');
    err = '';
    try { await server('apiGetApp', EMAIL, annualId); } catch (e) { err = e.message; }
    assert(/หมดเวลาเข้าระบบ/.test(err), 'รู้แค่อีเมล (ไม่มีรหัส) ต้องเปิดคำขอไม่ได้');
  });

  test('ข้อความอันตรายแสดงเป็นตัวอักษร ไม่รันสคริปต์', async function () {
    window.__xss = 0;
    await create('annual');
    type('[data-ap="name"]', '<img src=x onerror="window.__xss=1">');
    await saved();
    await backToList();
    await sleep(300);
    assert(/<img src=x/.test(text('.app-list')), 'ชื่อต้องแสดงเป็นข้อความ');
    assert(!window.__xss, 'สคริปต์ถูกรัน (XSS)');
  });

  test('ปิดรับสมัคร: สร้างคำขอใหม่ไม่ได้ แต่ยังเปิดดูคำขอเดิมได้', async function () {
    await fetch('/admin/setting', { method: 'POST', body: new URLSearchParams({ key: 'isOpen', value: 'FALSE' }) });
    try {
      await login(EMAIL);
      assert(/ปิดรับสมัคร/.test(text('.portal')), 'ต้องแจ้งปิดรับสมัคร');
      assert($$('[data-new]').every(function (b) { return b.disabled; }), 'ปุ่มสร้างต้องกดไม่ได้');
      click('[data-open="' + annualId + '"]');
      await waitFor(function () { return /ส่งใบสมัครเรียบร้อยแล้ว/.test(text('#step-body')); }, 'เปิดคำขอเดิมได้');
    } finally {
      await fetch('/admin/setting', { method: 'POST', body: new URLSearchParams({ key: 'isOpen', value: 'TRUE' }) });
    }
    App.B.window = { open: true };
    await backToList();
  });

  test('KBS-32 รหัสผิดแจ้งเตือนแล้วใส่ใหม่ได้ · เปลี่ยนอีเมล/ขอซ้ำใช้รหัสเดิม · ออกจากระบบทุกเครื่องแล้วหน้าเว็บกลับไปหน้าเข้าสู่ระบบ', async function () {
    await fetch('/admin/clear-otp', { method: 'POST' });
    fresh();
    await waitFor(function () { return $('#email'); }, 'ช่องอีเมล');
    await sleep(50);
    $('#email').value = EMAIL;
    click('#login-form button[type="submit"]');
    await waitFor(function () { return $('#otp'); }, 'ช่องรหัส', 15000);
    await sleep(50); // ปุ่มผูก event หลังวาดหน้า (setTimeout 0)
    assert(/ส่งรหัส 6 หลักไปที่/.test(text('#otp-msg')), 'ต้องบอกว่าส่งรหัสไปที่อีเมลไหน');
    assert($('#remember').checked, 'จำเครื่องเป็นค่าเริ่มต้น');
    var code = await lastCode(EMAIL);
    $('#remember').checked = false; // เครื่องที่ใช้ร่วมกัน: ไม่จำเครื่อง
    $('#otp').value = code === '000000' ? '111111' : '000000';
    click('#code-form button[type="submit"]');
    await waitFor(function () { return /ไม่ถูกต้อง/.test(toastText()); }, 'แจ้งรหัสผิด');
    clearToast();
    assert($('#otp'), 'รหัสผิดแล้วยังอยู่หน้ากรอกรหัส');
    await sleep(50);
    assert(!$('#remember').checked, 'KBS-55 รหัสผิดแล้วช่อง "จำเครื่อง" ต้องไม่กลับมาติ๊กเอง');
    click('#change-email');
    await waitFor(function () { return $('#email') && $('#email').value === EMAIL; }, 'กลับไปกรอกอีเมล (อีเมลเดิมยังอยู่)');
    await sleep(50);
    click('#login-form button[type="submit"]');
    await waitFor(function () { return $('#otp'); }, 'ช่องรหัส', 15000);
    await sleep(50); // ปุ่มผูก event หลังวาดหน้า (setTimeout 0)
    assert(/เมื่อสักครู่/.test(text('#otp-msg')), 'ขอซ้ำภายใน 1 นาที ต้องใช้รหัสเดิม');
    assert(!$('#remember').checked, 'KBS-55 เปลี่ยนอีเมล/ขอรหัสใหม่ ต้องคงค่า "ไม่จำเครื่อง"');
    $('#remember').checked = true;
    $('#otp').value = code.slice(0, 3) + ' ' + code.slice(3);
    click('#code-form button[type="submit"]');
    await waitFor(function () { return $('.choose-grid'); }, 'รายการคำขอ', 15000);
    assert(JSON.parse(localStorage.getItem('qa_session')).email === EMAIL, 'จำเครื่อง = เก็บใน localStorage');
    // ออกจากระบบทุกเครื่อง (เช่น จากอีกเครื่อง) → คำสั่งถัดไปบนหน้านี้ถูกปฏิเสธ แล้วพากลับหน้าเข้าสู่ระบบ
    await server('apiLogoutAll', App.S.token);
    click('[data-open="' + annualId + '"]');
    await waitFor(function () { return $('#email'); }, 'กลับหน้าเข้าสู่ระบบ', 15000);
    assert(/^หมดเวลาเข้าระบบ/.test(toastText()), 'ต้องแจ้งว่าหมดเวลาเข้าระบบ ไม่มี "Error:" นำหน้า (KBS-73): ' + toastText());
    assert(!App.S.token && !localStorage.getItem('qa_session'), 'ต้องลบ session ในเครื่อง');
    assert($('#email').value === EMAIL, 'เติมอีเมลเดิมให้');
    clearToast();
  });

  test('KBS-55 ออกทุกเครื่องไม่สำเร็จต้องไม่บอกว่าสำเร็จ · โหลดรายการล้มไม่ขอซ้ำไม่สิ้นสุด · บันทึกล้มแล้วออกจากฟอร์ม เปิดใหม่กู้ข้อมูลคืน', async function () {
    await login(EMAIL);
    var realFetch = window.fetch, failOn = {}, calls = {};
    window.fetch = function (url) {
      var m = /\/api\/(\w+)/.exec(String(url)), fn = m && m[1];
      if (fn) calls[fn] = (calls[fn] || 0) + 1;
      if (fn && failOn[fn]) return Promise.reject(new TypeError('Failed to fetch'));
      return realFetch.apply(this, arguments);
    };
    try {
      // 1) ออกจากระบบทุกเครื่องไม่สำเร็จ
      failOn.apiLogoutAll = true;
      click('#logout-all');
      await okModal();
      await waitFor(function () { return /ออกจากระบบทุกเครื่องไม่สำเร็จ/.test(toastText()); }, 'แจ้งว่าออกทุกเครื่องไม่สำเร็จ');
      assert(App.S.token && $('#logout-all'), 'ยังต้องอยู่ในระบบเพื่อกดลองใหม่');
      failOn.apiLogoutAll = false; clearToast();
      // 2) โหลดรายการคำขอไม่สำเร็จ → ปุ่มลองใหม่ ไม่ขอซ้ำเอง
      failOn.apiLogin = true; calls.apiLogin = 0;
      App.S.apps = null; App.go('portal');
      await waitFor(function () { return $('#load-retry'); }, 'ปุ่มลองโหลดใหม่');
      await sleep(1500);
      assert(calls.apiLogin === 1, 'โหลดรายการล้มแล้วต้องไม่ขอซ้ำเอง (ขอไป ' + calls.apiLogin + ' ครั้ง)');
      failOn.apiLogin = false;
      click('#load-retry');
      await waitFor(function () { return $('.choose-grid'); }, 'ลองใหม่แล้วโหลดรายการได้', 15000);
      // 3) บันทึกไม่สำเร็จ → กลับหน้ารายการ → เปิดคำขอเดิมอีกครั้ง → ข้อมูลที่พิมพ์ยังอยู่ และบันทึกต่อจนสำเร็จ
      var id = await create('product');
      await saved();
      failOn.apiSaveApp = true;
      type('[data-ap="nameEn"]', 'E2E Unsaved Restore');
      click('.back-link');
      await waitFor(function () { return $('.choose-grid'); }, 'กลับรายการ');
      await waitFor(function () { return /ยังบันทึกไม่สำเร็จ/.test(toastText()); }, 'เตือนว่ายังบันทึกไม่สำเร็จ');
      clearToast();
      click('[data-open="' + id + '"]');
      await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'เปิดคำขออีกครั้ง');
      assert($('[data-ap="nameEn"]').value === 'E2E Unsaved Restore', 'ข้อมูลที่ยังไม่บันทึกต้องถูกกู้คืน');
      assert(/กู้ข้อมูล/.test(toastText()), 'ต้องบอกว่ากู้ข้อมูลคืนแล้ว: ' + toastText());
      failOn.apiSaveApp = false;
      await waitFor(function () { return /บันทึกแล้ว/.test(text('#save-state')); }, 'บันทึกต่อจนสำเร็จ', 20000);
      var r = await server('apiGetApp', tok(EMAIL), id);
      assert(r.data.applicant.nameEn === 'E2E Unsaved Restore', 'ข้อมูลที่กู้คืนต้องถึงเซิร์ฟเวอร์');
      await backToList();
    } finally { window.fetch = realFetch; }
  });

  test('KBS-131 ลบแบบร่าง: ถามก่อน เริ่มที่ปุ่มยกเลิก · ลบแล้วหายจากรายการพร้อมไฟล์ · ใบที่ส่งแล้วไม่มีปุ่มลบ', async function () {
    var id = await readyCopy(productId), t = tok(EMAIL);
    App.S.apps = null; App.go('portal');
    var del = '[data-delete="' + id + '"]';
    await waitFor(function () { return $(del); }, 'ปุ่มลบแบบร่าง', 15000);
    var rows = $$('.app-row');
    rows.forEach(function (r) {
      var draft = !!r.querySelector('.badge-draft');
      assert(!!r.querySelector('[data-delete]') === draft, 'ปุ่มลบต้องมีเฉพาะร่าง: ' + r.innerText);
    });
    assert(rows.some(function (r) { return !r.querySelector('[data-delete]'); }), 'ต้องมีใบที่ส่งแล้วให้ตรวจ');
    var files = (await server('apiGetApp', t, id)).files, n = 0;
    Object.keys(files).forEach(function (k) { n += files[k].length; });
    click(del);
    await waitFor(function () { return $('.modal'); }, 'กล่องยืนยัน');
    assert(text('.modal').indexOf(id) >= 0 && /กู้คืนไม่ได้/.test(text('.modal-notice')) && text('.modal-notice').indexOf(n + ' ไฟล์') >= 0, 'บอกเลขและจำนวนไฟล์: ' + text('.modal'));
    assert(document.activeElement === $('.modal [data-ans="0"]') && $('.modal [data-ans="1"]').classList.contains('btn-danger'), 'เริ่มที่ปุ่มยกเลิก ปุ่มลบสีแดง');
    click('.modal [data-ans="0"]');
    await sleep(100);
    assert($(del) && !$(del).disabled, 'ยกเลิกแล้วต้องไม่ลบ');
    click(del);
    await okModal();
    await waitFor(function () { return !$(del); }, 'หายจากรายการ', 15000);
    assert(toastText().indexOf('ลบแบบร่าง ' + id + ' แล้ว') >= 0, 'แจ้งว่าลบแล้ว: ' + toastText());
    assert($$('.app-row').length === rows.length - 1 && document.activeElement === $('#list-title'), 'ใบอื่นอยู่ครบ และโฟกัสอยู่ที่หัวรายการ');
    var gone = '';
    try { await server('apiGetApp', t, id); } catch (e) { gone = e.message; }
    assert(/ถูกลบแล้ว/.test(gone), 'เซิร์ฟเวอร์ต้องลบแล้ว: ' + gone);
    clearToast();
  });

  test('KBS-131 อีกหน้าจอลบแบบร่างที่เปิดค้างอยู่: กลับไปหน้ารายการ บอกว่าถูกลบ ไม่ลองบันทึกซ้ำ', async function () {
    var id = await readyCopy(productId);
    await openDraft(id);
    await server('apiDeleteApp', tok(EMAIL), id);
    type('[data-ap="nameEn"]', 'After Delete');
    await waitFor(function () { return /ถูกลบจากหน้าจออื่นแล้ว/.test(toastText()); }, 'แจ้งว่าถูกลบ', 15000);
    await waitFor(function () { return $('.choose-grid') && !$('.form-band'); }, 'กลับหน้ารายการ', 15000);
    assert(!$('[data-open="' + id + '"]') && !Form.busy(), 'ต้องไม่มีใบนี้ และไม่มีงานบันทึกค้าง');
    clearToast();
  });

  test('ระบบไม่ว่าง: หน้าเว็บรอคิวแล้วส่งซ้ำเอง ทุกคำสั่งสำเร็จ ไม่ซ้ำ และบอกว่ากำลังรอคิว (KBS-94)', async function () {
    var realFetch = window.fetch, calls = {}, busy = {}, realRandom = Math.random, sawQueue = {};
    var THAI = 'Exception: มีการส่งคำขอพร้อมกันมากเกินไป: สเปรดชีต', OURS = 'Error: ระบบกำลังทำงานหนัก กรุณาลองใหม่อีกครั้ง (รหัสอ้างอิง AB12CD)';
    window.fetch = function (url) {
      var m = /\/api\/(api\w+)/.exec(String(url)), fn = m && m[1];
      if (fn) calls[fn] = (calls[fn] || 0) + 1;
      if (fn && busy[fn] > 0) {
        busy[fn]--;
        return Promise.resolve(new Response(JSON.stringify({ ok: false, error: busy[fn] % 2 ? THAI : OURS })));
      }
      return realFetch.apply(this, arguments);
    };
    Math.random = function () { return 0; }; // รอสั้นที่สุด ให้เทสต์จบเร็ว
    var watch = setInterval(function () {
      if (/รอคิวให้/.test(toastText())) sawQueue.toast = true;
      if (/รอคิวบันทึก/.test(text('#save-state'))) sawQueue.save = true;
    }, 30);
    try {
      busy = { apiRequestCode: 1, apiVerifyCode: 1, apiLogin: 2 };
      await login('queue-' + RUN + '@example.com');
      assert(sawQueue.toast, 'ต้องบอกว่ากำลังรอคิว');
      assert(!/รอคิว/.test(toastText()), 'สำเร็จแล้วต้องเลิกบอกว่ารอคิว');
      busy = { apiCreateApp: 1 }; calls.apiGetApp = 0;
      var id = await create('annual');
      assert(!calls.apiGetApp, 'สร้างแล้วต้องเปิดฟอร์มจากคำตอบเดียว ไม่เรียกเปิดใบสมัครซ้ำ (KBS-149)');
      var token = App.S.token;
      assert((await server('apiLogin', token)).apps.length === 1, 'ต้องได้คำขอเดียว');
      // บันทึกรอคิวระหว่างที่ยังแก้ต่อ → ส่งชุดล่าสุดครั้งเดียว
      await fillApplicant('food');
      await saved();
      busy = { apiSaveApp: 3 }; calls.apiSaveApp = 0;
      type('[data-ap="nameEn"]', 'A'); click('#save-draft');
      for (var i = 0; i < 6; i++) { await sleep(250); type('[data-ap="nameEn"]', 'B' + i); document.dispatchEvent(new Event('visibilitychange')); var b = $('#save-draft'); if (b) { b.disabled = false; b.click(); } }
      await saved();
      assert(sawQueue.save, 'ป้ายสถานะต้องบอกว่ารอคิวบันทึก');
      assert(calls.apiSaveApp === 5, 'ไม่ว่าง 3 ครั้ง แล้วบันทึกสำเร็จ 2 ครั้ง แต่ส่งไป ' + calls.apiSaveApp + ' ครั้ง');
      assert((await server('apiGetApp', token, id)).data.applicant.nameEn === 'B5', 'ต้องได้ข้อมูลล่าสุด');
      // แนบไฟล์
      click('[data-nav="1"]');
      await waitFor(function () { return $('input[data-up="1.1a"]'); }, 'ขั้นคุณสมบัติ');
      busy = { apiUpload: 2 };
      attach('1.1a', [pdf('queue.pdf')]);
      await waitFor(function () { return $('[data-slot-box="1.1a"] .file') && !$('[data-slot-box="1.1a"] .uploading'); }, 'แนบไฟล์หลังรอคิว', 15000);
      assert((await server('apiGetApp', token, id)).files['1.1a'].length === 1, 'ต้องได้ไฟล์เดียว');
      // ออกจากใบสมัครขณะรอคิวบันทึก แล้วเปิดใหม่ทันที ต้องได้ข้อมูลที่เพิ่งพิมพ์
      click('[data-step="0"]');
      await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'ขั้นข้อมูลผู้สมัคร');
      busy = { apiSaveApp: 2 };
      type('[data-ap="nameEn"]', 'Reopen While Queued');
      click('.back-link');
      await waitFor(function () { return $('[data-open="' + id + '"]'); }, 'รายการ');
      click('[data-open="' + id + '"]');
      await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'เปิดคำขออีกครั้ง', 15000);
      assert($('[data-ap="nameEn"]').value === 'Reopen While Queued', 'ต้องเห็นข้อมูลที่เพิ่งบันทึก: ' + $('[data-ap="nameEn"]').value);
      await backToList();
    } finally { window.fetch = realFetch; Math.random = realRandom; clearInterval(watch); }
  });

  test('แนบไฟล์พร้อมกัน 2 ไฟล์: ช่องเดียวกันเรียงตามลำดับ ไฟล์แรกของหมวดไปก่อน บันทึกไม่ซ้อนกับการแนบ (KBS-148)', async function () {
    var realFetch = window.fetch, live = [], log = [];
    window.fetch = function (url, opt) {
      var m = /\/api\/(api(?:Upload|SaveApp))/.exec(String(url));
      if (!m) return realFetch.apply(this, arguments);
      var call = { fn: m[1], slot: m[1] === 'apiUpload' ? JSON.parse(opt.body)[2] : '', beside: live.slice() };
      live.push(call); log.push(call);
      var end = function () { live.splice(live.indexOf(call), 1); };
      var p = realFetch.apply(this, arguments);
      p.then(end, end);
      return p;
    };
    try {
      await login('lanes-' + RUN + '@example.com');
      var id = await create('annual');
      await fillApplicant('food');
      await saved();
      click('[data-nav="1"]');
      await waitFor(function () { return $('input[data-up="1.1a"]'); }, 'ขั้นคุณสมบัติ');
      var others = $$('input[data-up]').map(function (x) { return x.getAttribute('data-up'); }).filter(function (k) { return k !== '1.1a'; }).slice(0, 3);
      assert(others.length === 3, 'ต้องมีช่องแนบไฟล์อย่างน้อย 4 ช่อง');
      log.length = 0;
      attach('1.1a', [pdf('p1.pdf'), pdf('p2.pdf'), pdf('p3.pdf')]);
      others.forEach(function (s) { attach(s, [$('input[data-up="' + s + '"]').accept.indexOf('.pdf') < 0 ? png(s + '.png') : pdf(s + '.pdf')]); });
      click('[data-step="0"]');
      await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'ขั้นข้อมูลผู้สมัคร');
      type('[data-ap="nameEn"]', 'Two Lanes'); click('#save-draft');
      var uploads = function () { return log.filter(function (c) { return c.fn === 'apiUpload'; }); };
      await waitFor(function () { return uploads().length === 6 && !live.length; }, 'แนบครบ 6 ไฟล์', 30000);
      await saved();
      assert(!uploads()[0].beside.length && !uploads()[1].beside.length, 'ไฟล์แรกของหมวดต้องเสร็จก่อน (ยังไม่มีโฟลเดอร์)');
      assert(uploads().some(function (c) { return c.beside.length === 1; }), 'ต้องแนบพร้อมกันได้ 2 ไฟล์');
      assert(log.some(function (c) { return c.fn === 'apiSaveApp'; }), 'ต้องมีการบันทึกระหว่างแนบ');
      log.forEach(function (c) {
        assert(c.beside.length <= 1, 'พร้อมกันได้ไม่เกิน 2 คำสั่ง');
        c.beside.forEach(function (b) {
          assert(c.fn === 'apiUpload' && b.fn === 'apiUpload', 'การบันทึกต้องไม่ซ้อนกับคำสั่งอื่น');
          assert(b.slot !== c.slot, 'ช่องเดียวกันต้องแนบทีละไฟล์');
        });
      });
      var r = await server('apiGetApp', App.S.token, id);
      assert(r.files['1.1a'].map(function (f) { return f.name; }).join() === 'p1.pdf,p2.pdf,p3.pdf', 'ลำดับไฟล์ต้องตรงกับที่เลือก');
      others.forEach(function (s) { assert(r.files[s].length === 1, 'ช่อง ' + s + ' ต้องมี 1 ไฟล์'); });
      assert(r.data.applicant.nameEn === 'Two Lanes', 'ข้อมูลที่แก้ระหว่างแนบต้องบันทึก');
      await backToList();
    } finally { window.fetch = realFetch; }
  });

  test('บันทึกอัตโนมัติ: หยุดพิมพ์ 4 วินาทีจึงบันทึก และห่างกันอย่างน้อย 10 วินาที (KBS-94)', async function () {
    var realFetch = window.fetch, at = [];
    window.fetch = function (url) { if (/apiSaveApp/.test(String(url))) at.push(Date.now()); return realFetch.apply(this, arguments); };
    try {
      await login('gap-' + RUN + '@example.com');
      await create('annual');
      click('#save-draft');
      await sleep(10500); // พ้นระยะห่างจากการบันทึกก่อนหน้า
      at = [];
      var t0 = Date.now();
      type('[data-ap="nameEn"]', 'one');
      await waitFor(function () { return at.length === 1; }, 'บันทึกครั้งแรก', 6000);
      assert(at[0] - t0 >= 3900, 'บันทึกเร็วเกินไป: ' + (at[0] - t0));
      await saved();
      type('[data-ap="nameEn"]', 'two');
      await waitFor(function () { return at.length === 2; }, 'บันทึกครั้งที่สอง', 12000);
      assert(at[1] - at[0] >= 9900, 'ห่างกันแค่ ' + (at[1] - at[0]));
      await saved();
      await backToList();
    } finally { window.fetch = realFetch; }
  });

  /** ดักคำสั่งที่ส่งไปเซิร์ฟเวอร์ · hook(ชื่อ, ส่งจริง) คืน Promise ของคำตอบ หรือ undefined = ส่งตามปกติ */
  async function withHook(hook, fn) {
    var realFetch = window.fetch;
    window.fetch = function (url) {
      var me = this, args = arguments, m = /\/api\/(api\w+)/.exec(String(url));
      var send = function () { return realFetch.apply(me, args); };
      return m && hook(m[1], send) || send();
    };
    try { await fn(); } finally { window.fetch = realFetch; }
  }
  function gate() { var g = {}; g.p = new Promise(function (ok) { g.open = ok; }); return g; }
  function lost() { throw new TypeError('Failed to fetch'); }

  test('บันทึกสำเร็จแต่คำตอบมาไม่ถึง แล้วพิมพ์ต่อ: ข้อความที่พิมพ์ต่อต้องไม่หาย (KBS-94)', async function () {
    var n = 0, g = gate();
    await login('lost-' + RUN + '@example.com');
    var id = await create('annual');
    await withHook(function (name, send) { if (name === 'apiSaveApp' && ++n === 1) return send().then(function () { return g.p; }).then(lost); }, async function () {
      type('[data-ap="nameEn"]', 'A'); click('#save-draft');
      await waitFor(function () { return n === 1; }, 'ส่งครั้งแรก');
      type('[data-ap="nameEn"]', 'A and B');
      await sleep(400);
      g.open();
      await waitFor(function () { return /บันทึกแล้ว/.test(text('#save-state')); }, 'บันทึกชุดที่พิมพ์ต่อ', 20000);
    });
    assert($('[data-ap="nameEn"]').value === 'A and B', 'ข้อความบนจอหาย: ' + $('[data-ap="nameEn"]').value);
    assert((await server('apiGetApp', App.S.token, id)).data.applicant.nameEn === 'A and B', 'เซิร์ฟเวอร์ต้องได้ชุดล่าสุด');
    clearToast();
  });

  test('ออกจากใบสมัครตอนบันทึกไม่สำเร็จ แล้วเปิดใหม่ทันที: ต้องเห็นข้อมูลล่าสุด ไม่ใช่ข้อมูลก่อนแก้ (KBS-94)', async function () {
    var id = $('.form-band .pill').textContent, n = 0;
    await withHook(function (name, send) {
      if (name === 'apiSaveApp' && ++n === 1) return Promise.reject(new TypeError('Failed to fetch'));
      if (name === 'apiGetApp') return send().then(function (r) { return sleep(3000).then(function () { return r; }); }); // คำตอบมาช้ากว่ารอบลองบันทึกใหม่ (2 วินาที)
    }, async function () {
      type('[data-ap="nameEn"]', 'Typed Before Leaving');
      await backToList();
      await waitFor(function () { return n === 1 && $('[data-open="' + id + '"]'); }, 'บันทึกครั้งแรกล้ม');
      click('[data-open="' + id + '"]');
      await waitFor(function () { return $('[data-ap="nameEn"]'); }, 'เปิดใหม่', 15000);
    });
    assert($('[data-ap="nameEn"]').value === 'Typed Before Leaving', 'ได้ข้อมูลเก่า: ' + $('[data-ap="nameEn"]').value);
    clearToast();
  });

  test('ไม่ขึ้น "บันทึกแล้ว" ขณะที่ข้อมูลชุดล่าสุดยังบันทึกไม่เสร็จ (KBS-94)', async function () {
    var n = 0, a = gate(), b = gate();
    await saved();
    await withHook(function (name, send) { if (name === 'apiSaveApp') { n++; return (n === 1 ? a : b).p.then(send); } }, async function () {
      type('[data-ap="nameEn"]', 'First'); click('#save-draft');
      await waitFor(function () { return n === 1; }, 'ส่งชุดแรก');
      type('[data-ap="nameEn"]', 'Second'); click('#save-draft');
      a.open();
      await waitFor(function () { return n === 2; }, 'ส่งชุดที่สอง');
      await sleep(100);
      assert(!/บันทึกแล้ว/.test(text('#save-state')), 'ขึ้นบันทึกแล้วเร็วเกินไป');
      b.open();
      await saved();
    });
  });

  test('KBS-183 ผลิตภัณฑ์ที่เคยได้รับรางวัลประเภทเดิม: เตือนในส่วนผลิตภัณฑ์หลังบันทึก ส่งไม่ได้ และเปลี่ยนเลขสารบบแล้วคำเตือนหาย', async function () {
    var past = function (body) { return fetch('/admin/past-award', { method: 'POST', body: new URLSearchParams(body) }); };
    var WON = '10-1-99999-5-0001', TYPED = 'อย. ๑๐ ๑ ๙๙๙๙๙ ๕ ๐๐๐๑'; // เลขสมมติ · ผู้สมัครพิมพ์เลขไทย มีคำนำหน้า และเว้นวรรคแทนขีด
    await past({ reg: WON, award: 'เศรษฐกิจฐานราก', year: '2567' });
    var id = '';
    try {
      if (!App.S.token) await login(EMAIL); // รันข้อนี้ข้อเดียว (?only=) ก็ผ่านได้
      if ($('.back-link')) await backToList(); else { App.S.apps = null; App.go('portal'); await waitFor(function () { return $('.choose-grid'); }, 'หน้ารายการ', 15000); }
      id = await create('product');
      await fillApplicant('food');
      var box = function () { return $('#past-award'); };
      assert(box() && box().hidden && box().getAttribute('role') === 'alert', 'ยังไม่กรอกเลขที่เคยได้รางวัล ต้องไม่มีคำเตือน');
      type('[data-ap="productRegNo"]', TYPED);
      await waitFor(function () { return box() && !box().hidden; }, 'คำเตือนหลังบันทึกอัตโนมัติ', 20000);
      assert(/เคยได้รับรางวัล.*เศรษฐกิจฐานราก.*เมื่อปี 2567.*อีกไม่ได้/.test(text('#past-award')), 'ข้อความคำเตือน: ' + text('#past-award'));
      assert(box().closest('section').querySelector('[data-ap="productRegNo"]'), 'คำเตือนต้องอยู่ในส่วนผลิตภัณฑ์');
      assert($('[data-ap="productRegNo"]').value === TYPED, 'ต้องไม่แก้ข้อความที่ผู้สมัครพิมพ์: ' + $('[data-ap="productRegNo"]').value);
      assert(box().scrollWidth <= box().clientWidth + 1, 'คำเตือนต้องไม่ล้นกรอบ');
      // เซิร์ฟเวอร์ไม่รับส่ง แม้เรียกตรง ๆ
      var me = App.S.token; // บัญชีที่ล็อกอินอยู่ตอนนี้ (ข้อก่อนหน้าอาจสลับบัญชี) เป็นเจ้าของใบที่เพิ่งสร้าง
      var cur = await server('apiGetApp', me, id), err = '';
      assert(cur.pastAward && cur.pastAward.year === '2567', 'เปิดใบสมัครใหม่ต้องได้คำเตือนเดิม');
      try { await server('apiSubmit', me, id, Object.assign({}, cur.data, { consent: true, sampleAck: true }), cur.updatedAt); } catch (e) { err = String(e && e.message || e); }
      assert(/เคยได้รับรางวัล/.test(err), 'ส่งต้องถูกปฏิเสธด้วยเหตุผลนี้: ' + err);
      // เปลี่ยนเป็นเลขอื่น → คำเตือนหายเองหลังบันทึก
      type('[data-ap="productRegNo"]', '10-1-99999-5-0002');
      await waitFor(function () { return box() && box().hidden; }, 'คำเตือนหายหลังเปลี่ยนเลข', 20000);
      // รางวัลประเภทอื่นไม่ใช้กฎนี้: เลขเดียวกันในรายชื่อ P ไม่กระทบใบ E
      type('[data-ap="productRegNo"]', WON);
      await waitFor(function () { return box() && !box().hidden; }, 'คำเตือนกลับมา', 20000);
    } finally {
      await past({ clear: '1' });
      // ข้อถัดไปเริ่มจากใบสมัครที่เปิดค้างอยู่: ทิ้งร่างนี้เปิดไว้ โดยใส่เลขที่ไม่อยู่ในรายชื่อให้คำเตือนหาย
      if (id && $('[data-ap="productRegNo"]')) {
        type('[data-ap="productRegNo"]', '10-1-99999-5-0002');
        await waitFor(function () { return $('#past-award') && $('#past-award').hidden; }, 'คำเตือนหายก่อนจบข้อ', 20000).catch(function () {});
      }
    }
  });

  test('ออกจากระบบขณะกำลังเปิดคำขอ: คำตอบที่มาช้าต้องไม่แสดงใบสมัคร (KBS-94)', async function () {
    var id = $('.form-band .pill').textContent, g = gate(), got = false;
    await backToList();
    await waitFor(function () { return $('[data-open="' + id + '"]'); }, 'รายการ');
    await withHook(function (name, send) { if (name === 'apiGetApp') return send().then(function (r) { got = true; return g.p.then(function () { return r; }); }); }, async function () {
      var open = $('[data-open="' + id + '"]');
      click('#logout');
      open.click(); // ปุ่มเปิดยังกดได้ระหว่างรอออกจากระบบ
      await waitFor(function () { return $('#login-form') && got; }, 'ออกจากระบบ');
      g.open();
      await sleep(400);
    });
    assert(App.S.view === 'portal' && !App.S.app && $('#login-form'), 'ต้องอยู่หน้าเข้าสู่ระบบ ไม่ใช่ใบสมัคร');
  });

  test('session ถูกยกเลิกตอนโหลดรายการ: หน้าเข้าสู่ระบบต้องกดได้ (KBS-94)', async function () {
    await login('revoked-' + RUN + '@example.com');
    await server('apiLogoutAll', App.S.token); // ออกทุกเครื่องจากเครื่องอื่น
    App.S.apps = null;
    App.render();
    await waitFor(function () { return $('#login-form'); }, 'กลับหน้าเข้าสู่ระบบ');
    await sleep(200);
    assert(!$('#email').disabled && !$('#login-form [type="submit"]').disabled, 'ช่องอีเมลและปุ่มส่งรหัสต้องใช้ได้');
    clearToast();
  });

  test('KBS-113 เปิดเฉพาะเจ้าหน้าที่: คนทั่วไปเห็นหน้า "ยังไม่เปิดรับสมัคร" · อีเมลทดสอบเข้าระบบแล้วใช้ได้ครบ', async function () {
    var set = function (k, v) { return fetch('/admin/setting', { method: 'POST', body: new URLSearchParams({ key: k, value: v }) }); };
    var tester = 'tester-' + RUN + '@example.com', stranger = 'stranger-' + RUN + '@example.com', frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:800px;z-index:900';
    var q = function (s) { return frame.contentDocument.querySelector(s); };
    var body = function () { return frame.contentDocument.body.innerText; };
    var load = function (url) { return new Promise(function (r) { frame.onload = r; frame.src = url; }); };
    var ask = async function (email) {
      await fetch('/admin/clear-otp', { method: 'POST' });
      await waitFor(function () { return q('#login-form'); }, 'ฟอร์มอีเมล');
      await sleep(50);
      q('#email').value = email;
      q('#login-form button[type="submit"]').click();
      await waitFor(function () { return q('#code-form'); }, 'ช่องรหัส', 15000);
      return q('#otp-msg').textContent.split(email).join('X');
    };
    await login('old-' + RUN + '@example.com'); // เข้าระบบไว้ก่อนปิด และจำเครื่อง
    await set('staffOnly', 'TRUE'); await set('testEmails', tester); await set('openDate', '15/01/2590');
    document.body.appendChild(frame);
    try {
      await load('/?page=apply');
      await waitFor(function () { return /ยังไม่เปิดรับสมัคร/.test(body()) && q('[data-go="portal"]'); }, 'หน้ายังไม่เปิดรับ (session เดิมถูกปฏิเสธ)', 15000);
      assert(!localStorage.getItem('qa_session'), 'session ที่ใช้ไม่ได้ต้องถูกลบ');
      assert(!q('.nav') && !q('.landing') && !q('.choose-grid'), 'ต้องไม่มีเมนูและเนื้อหา');
      assert(/พบกันเร็ว ๆ นี้/.test(body()) && !/ม\.ค\. 25/.test(body()), 'ข้อความพบกันเร็ว ๆ นี้ ไม่บอกวันเปิดรับ');
      assert(!frame.contentWindow.BOOT.awards.length, 'ห้ามส่งเกณฑ์');
      q('[data-go="portal"]').click();
      var no = await ask(stranger);
      assert(!(await lastCode(stranger)), 'ห้ามส่งรหัสให้คนนอกรายชื่อ');
      q('#change-email').click();
      var yes = await ask(tester);
      assert(no === yes, 'ข้อความต้องเหมือนกัน: ' + no + ' / ' + yes);
      await sleep(50);
      q('#otp').value = await lastCode(tester);
      q('#code-form button[type="submit"]').click();
      await waitFor(function () { return q('.choose-grid'); }, 'รายการคำขอ', 15000);
      assert(q('.choose-grid').children.length === 4, 'เลือกได้ 4 ประเภท');
      q('.brand').click();
      await waitFor(function () { return q('.landing') && q('.nav'); }, 'หน้าแรกชุดเต็ม');
      await load('/');
      await waitFor(function () { return q('.landing'); }, 'เปิดใหม่แล้วเข้าหน้าแรกได้จาก session ที่จำไว้', 15000);
    } finally {
      await set('staffOnly', 'FALSE'); await set('testEmails', ''); await set('openDate', '');
      frame.remove();
      fresh();
    }
  });

  // ปุ่มที่ข้ออื่นเรียกผ่านฟังก์ชันหรือไม่ได้กด — วัดด้วยการดักทุกปุ่มระหว่างรันทั้งชุด 26 ธ.ค. 69 (KBS-190)
  test('KBS-190 ปุ่มที่เหลือ: คำถามที่พบบ่อย เมนู ขอรหัสใหม่ จำเครื่อง ยื่นใหม่ แก้ไขร่างล่าสุด ลิงก์ไปขั้น และเอกสารตัวอย่าง', async function () {
    var mail = 'sweep-' + RUN + '@example.com', id = '';
    var samples = function (where) {
      var a = $$('a[data-sample]').filter(function (x) { return x.getClientRects().length; });
      assert(a.length, 'ต้องมีลิงก์เอกสารตัวอย่าง' + where);
      var base = $('base[target]').target; // ทุกลิงก์เปิดแท็บใหม่ด้วย <base target> (Drive เปิดในกรอบของ Google ไม่ได้)
      a.forEach(function (x) { assert(/^https:\/\//.test(x.href) && (x.target || base) === '_blank' && /noopener/.test(x.rel), 'ลิงก์ตัวอย่าง' + where + ': ' + x.href + ' ' + x.target); });
    };
    fresh();
    App.go('home');
    await waitFor(function () { return $('.landing'); }, 'หน้าแรก');
    var boxes = $$('.landing details');
    assert(boxes.length >= 11, 'ต้องมีเกณฑ์ 4 ประเภทและคำถามที่พบบ่อย: ' + boxes.length);
    for (var b = 0; b < boxes.length; b++) {
      var d = boxes[b], sm = d.querySelector('summary');
      if (d.open) sm.click();
      sm.click(); // เนื้อหาเลื่อนเปิดแบบมีภาพเคลื่อนไหว จึงรอจนเห็น
      await waitFor(function () { return d.open && sm.nextElementSibling.getClientRects().length && d.offsetHeight > sm.offsetHeight + 10; }, 'กดแล้วเห็นเนื้อหา: ' + sm.innerText);
      sm.click();
      assert(!d.open, 'กดซ้ำแล้วต้องปิด: ' + sm.innerText);
    }
    samples('หน้าแรก');
    // เมนูบนหัวเว็บทุกปุ่มพาไปหน้าของตัวเอง
    var keys = $$('.site-header [data-go]').map(function (b) { return b.getAttribute('data-go'); }).filter(function (k, i, all) { return all.indexOf(k) === i; });
    assert(keys.indexOf('home') >= 0 && keys.indexOf('portal') >= 0, 'เมนู: ' + keys.join());
    for (var i = 0; i < keys.length; i++) {
      click('.site-header [data-go="' + keys[i] + '"]');
      await waitFor(function () { return App.S.view === keys[i]; }, 'เมนู ' + keys[i]);
    }

    await fetch('/admin/clear-otp', { method: 'POST' });
    fresh();
    await waitFor(function () { return $('#email'); }, 'ช่องอีเมล');
    await sleep(50);
    $('#email').value = mail;
    click('#login-form button[type="submit"]');
    await waitFor(function () { return $('#otp') && !$('#resend').disabled; }, 'ช่องรหัส', 15000);
    await sleep(50);
    var one = await lastCode(mail);
    click('#remember');
    var keep = $('#remember').checked;
    click('#resend');
    await waitFor(function () { return $('#resend') && $('#resend').disabled; }, 'กำลังขอรหัสใหม่');
    await waitFor(function () { return $('#resend') && !$('#resend').disabled; }, 'ได้รหัสใหม่', 15000);
    await sleep(50);
    var two = await lastCode(mail);
    assert(one && two && $('#remember').checked === keep && !keep, 'ขอรหัสใหม่แล้วช่องจำเครื่องต้องคงที่เลือกไว้');
    $('#otp').value = two;
    click('#code-form button[type="submit"]');
    await waitFor(function () { return $('.choose-grid'); }, 'เข้าระบบด้วยรหัสใหม่', 15000);
    assert(!localStorage.getItem('qa_session'), 'ไม่ติ๊กจำเครื่อง ต้องไม่เก็บ session ถาวร');

    click('#new-request');
    assert(document.activeElement === $('#choose-title'), 'ยื่นสมัครใหม่ต้องพาไปหัวข้อเลือกประเภท');
    id = await create('product');
    await backToList();
    assert($('[data-resume]').getAttribute('data-resume') === id, 'ปุ่มแก้ไขร่างล่าสุดชี้ใบที่เพิ่งสร้าง');
    click('[data-resume]');
    await waitFor(function () { return $('.form-band') && App.S.app && App.S.app.id === id; }, 'เปิดร่างล่าสุด', 15000);
    await fillApplicant('food');
    // ทุกขั้น: เอกสารตัวอย่างที่มีในขั้นนั้นเปิดได้ · ขั้นสุดท้ายเป็นหน้าตรวจทาน
    var n = $$('[data-step]').length, seen = 0;
    for (var s = 0; s < n; s++) {
      click('[data-step="' + s + '"]');
      await waitFor(function () { return App.S.step === s; }, 'ขั้นที่ ' + (s + 1));
      if ($$('a[data-sample]').some(function (x) { return x.getClientRects().length; })) { samples('ขั้นที่ ' + (s + 1)); seen++; }
      var ref = $('.profile-ref [data-step-link]');
      if (ref) {
        ref.click();
        await waitFor(function () { return App.S.step === 0; }, 'ลิงก์ไปขั้นข้อมูลผู้สมัคร');
        click('[data-step="' + s + '"]');
        await waitFor(function () { return App.S.step === s; }, 'กลับขั้นที่ ' + (s + 1));
      }
    }
    assert(seen, 'ใบสมัครประเภท P ต้องมีเอกสารตัวอย่าง');
    var again = $('.terms-again summary');
    again.click();
    assert(again.parentNode.open, 'อ่านข้อกำหนดอีกครั้ง');
    // รายการที่ยังขาดทุกแถวต้องพาไปขั้นของตัวเอง
    var total = $$('.issues [data-step-link]').length;
    assert(total > 0, 'ใบที่ยังไม่ครบต้องมีรายการที่ขาด');
    for (var k = 0; k < total; k++) {
      var a = $$('.issues [data-step-link]')[k], to = Number(a.getAttribute('data-step-link')), item = a.getAttribute('data-go-item');
      a.click();
      await waitFor(function () { return App.S.step === to && $('#step-body'); }, 'รายการที่ขาดแถว ' + (k + 1) + ' ไปขั้น ' + (to + 1) + (item ? ' ข้อ ' + item : ''));
      click('[data-step="' + (n - 1) + '"]');
      await waitFor(function () { return $$('.issues [data-step-link]').length === total; }, 'กลับหน้าตรวจทาน');
    }
    click('.recap-edit');
    await waitFor(function () { return App.S.step === 0; }, 'ปุ่มแก้ไขข้อมูลผู้สมัคร');
    await backToList();
    click('.breadcrumbs [data-go="home"]');
    await waitFor(function () { return $('.landing'); }, 'เส้นทางกลับหน้าแรก');
    fresh();
  });

  // ต้องเป็นกรณีสุดท้าย
  test('ตลอดการรัน: ไม่มีข้อความดิบ "Error:" บนหน้าจอ (KBS-73)', async function () {
    assert(!rawErrors.length, 'ข้อความดิบบนหน้าจอ: ' + rawErrors.join(' | '));
  });

  /* ---------------- รัน + รายงาน ---------------- */
  // ของจริงส่งข้อความผิดพลาดมาเป็น "Error: …" (tools/serve.mjs ทำเหมือนกัน) — หน้าเว็บต้องตัดออกก่อนแสดง
  var rawErrors = [];
  function watchRawErrors() {
    var see = function (s) { var m = /(?:\w*Error|Exception): .{0,60}/.exec(s || ''); if (m && rawErrors.indexOf(m[0]) < 0) rawErrors.push(m[0]); };
    new MutationObserver(function (list) {
      list.forEach(function (x) {
        if (x.type === 'characterData') see(x.target.data);
        else Array.prototype.forEach.call(x.addedNodes, function (n) { see(n.textContent); });
      });
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  async function run() {
    await waitFor(function () { return window.App && $('#app .site-header, #app .form-band'); }, 'หน้าเว็บโหลด');
    watchRawErrors();
    window.alert = function (m) { console.warn('alert:', m); };
    window.confirm = function () { throw new Error('ห้ามใช้ confirm() — อาจถูกบล็อกใน iframe ของ Apps Script'); };
    var only = new URLSearchParams(location.search).get('only'); // ?e2e=1&only=KBS-94 รันเฉพาะข้อที่ชื่อมีคำนี้ (ก่อนเปิด PR ต้องรันครบ)
    if (only) T = T.filter(function (t) { return t.name.indexOf(only) >= 0; });
    for (var i = 0; i < T.length; i++) {
      var t = T[i], t0 = Date.now();
      try { await t.fn(); results.push({ name: t.name, ok: true, ms: Date.now() - t0 }); }
      catch (e) { results.push({ name: t.name, ok: false, error: e.message, ms: Date.now() - t0 }); console.error('E2E ✗', t.name, e); }
    }
    var pass = results.filter(function (r) { return r.ok; }).length;
    window.E2E_RESULT = { pass: pass, fail: results.length - pass, results: results };
    var box = document.createElement('div');
    box.id = 'e2e-report';
    box.style.cssText = 'position:fixed;right:12px;top:12px;z-index:999;background:#fff;border:2px solid ' + (pass === results.length ? '#047857' : '#b42318') + ';border-radius:12px;padding:12px 16px;max-width:520px;max-height:80vh;overflow:auto;font:14px Sarabun,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.2)';
    box.innerHTML = '<b style="font-size:16px">E2E: ผ่าน ' + pass + '/' + results.length + '</b><ol style="padding-left:20px;margin:8px 0 0">' +
      results.map(function (r) { return '<li style="color:' + (r.ok ? '#047857' : '#b42318') + '">' + (r.ok ? '✓ ' : '✗ ') + App.esc(r.name) + (r.ok ? '' : '<br><small>' + App.esc(r.error) + '</small>') + '</li>'; }).join('') + '</ol>';
    document.body.appendChild(box);
  }
  window.addEventListener('load', function () { setTimeout(run, 300); });
})();
