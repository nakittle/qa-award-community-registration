// ทดสอบอัตโนมัติแบบผู้ใช้จริง (E2E) ของระบบเจ้าหน้าที่ — เปิด http://127.0.0.1:5174/?e2e=1 ระหว่าง npm run staff:preview
// พิมพ์อีเมล/รหัส คลิกตัวกรอง/ปุ่มบนหน้าเว็บจริง ส่งไปโค้ด staff/*.gs จริงบน Sheet จำลอง (ข้อมูลปลอม 300 คำขอ)
// ผลลัพธ์อยู่ใน window.E2E_RESULT ด้วย
(function () {
  if (!/[?&]e2e=1/.test(location.search)) return;

  var results = [];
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
        if (v) return resolve(v);
        if (Date.now() > end) return reject(new Error('หมดเวลารอ: ' + label));
        setTimeout(tick, 60);
      })();
    });
  }
  function click(sel) { var e = typeof sel === 'string' ? $(sel) : sel; assert(e, 'ไม่พบ ' + sel); e.click(); }
  function type(sel, v) {
    var e = $(sel); assert(e, 'ไม่พบช่อง ' + sel);
    e.focus(); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function server(name) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (res, rej) { google.script.run.withSuccessHandler(res).withFailureHandler(rej)[name].apply(null, args); });
  }
  // รหัสของการรันครั้งนี้ — ตัวช่วย /dev/* รับคำสั่งเฉพาะจากแท็บที่ถือสิทธิ์รัน E2E (KBS-45)
  var RUN = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  async function dev(path, params) {
    var body = new URLSearchParams(params || {});
    body.set('run', RUN);
    var r = await fetch('/dev/' + path, { method: 'POST', body: body });
    if (!r.ok) throw new Error('ตัวช่วย /dev/' + path + ' ถูกปฏิเสธ (' + r.status + ') — มี E2E อีกแท็บรันอยู่หรือไม่');
    return r;
  }
  async function lastCode(email) { return (await (await fetch('/dev/last-code?email=' + encodeURIComponent(email))).json()).code; }
  /** กล่องยืนยันในหน้าเว็บ (Staff.modal): รอให้ขึ้น ตรวจข้อความ แล้วกด ok = ยืนยัน / ไม่ใช่ = ยกเลิก */
  async function dialog(re, ok) {
    var box = await waitFor(function () { return $('.sc-modal'); }, 'กล่องยืนยันในหน้า ' + re);
    assert(box.getAttribute('role') === 'dialog' && re.test(box.innerText), 'ข้อความในกล่องยืนยัน: ' + box.innerText);
    assert(box.contains(document.activeElement), 'โฟกัสต้องอยู่ในกล่องยืนยัน');
    click('.sc-modal [data-m="' + (ok ? 1 : 0) + '"]');
    await waitFor(function () { return !$('.sc-modal'); }, 'กล่องยืนยันปิด');
  }
  /** คำสั่งถัดไปล้มด้วยข้อความดิบแบบของจริง: เน็ตหลุดแล้ว google.script.run ส่งมาเป็นข้อความล้วน ไม่ใช่ Error (ทดสอบบน /exec — KBS-62) */
  function failOnce(raw) {
    var real = google.script.run, fail;
    var run = new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function () { return run; };
      if (name === 'withFailureHandler') return function (f) { fail = f; return run; };
      return function () { google.script.run = real; setTimeout(function () { fail(raw); }, 30); };
    } });
    google.script.run = run;
  }
  function toastText() { var t = $('#toast'); return t && t.style.display !== 'none' ? t.textContent : ''; }
  function clearToast() { var t = $('#toast'); if (t) t.style.display = 'none'; }
  function kpi(label) {
    var box = $$('.s-kpi').filter(function (b) { return b.querySelector('.k').textContent.indexOf(label) === 0; })[0];
    return box ? box.querySelector('.v').textContent.trim() : '';
  }
  var nf = function (n) { return Number(n).toLocaleString('th-TH'); };
  function noOverflow() {
    var over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    assert(over <= 1, 'หน้าเลื่อนแนวนอนได้ ' + over + 'px ที่ความกว้าง ' + innerWidth + 'px');
  }
  /** คำอธิบายใต้ช่องในกล่อง ต้องอยู่พ้นกรอบโฟกัสของช่อง (เส้น 3px ห่าง 2px) */
  function hintClear(sel) {
    var hint = $(sel).nextElementSibling;
    while (hint && !hint.offsetHeight) hint = hint.nextElementSibling;
    var gap = hint.getBoundingClientRect().top - $(sel).getBoundingClientRect().bottom;
    assert(gap > 5, 'กรอบโฟกัสทับคำอธิบายใต้ช่อง ' + sel + ' (ห่าง ' + gap + 'px)');
  }

  async function toLogin() {
    if (Staff.S.me) click('#s-logout');
    else if ($('#s-change')) click('#s-change');
    await waitFor(function () { return $('#s-email'); }, 'หน้าเข้าสู่ระบบ');
  }
  async function askCode(email) {
    await dev('clear-otp', { only: 'day' }); // หนึ่งรอบเข้าระบบเกิน 5 ครั้งต่อคน — เพดานต่อวันมีกรณีทดสอบแยก (KBS-46)
    await toLogin();
    type('#s-email', email);
    click('#s-email-form button[type="submit"]');
    await waitFor(function () { return $('#s-code'); }, 'ช่องใส่รหัส');
  }
  async function login(email) {
    await askCode(email);
    var code = await lastCode(email);
    assert(code, 'ไม่ได้รับอีเมลรหัสถึง ' + email);
    type('#s-code', code);
    click('#s-code-form button[type="submit"]');
    await waitFor(function () { return $('#s-logout'); }, 'เข้าสู่ระบบ');
  }
  async function dashboard() {
    await waitFor(function () { return $('#s-kpis') && $('#card-trend'); }, 'Dashboard โหลด', 12000);
  }
  async function refresh() {
    var before = Staff.S.token && text('#s-upd');
    await dev('age-cache'); // แทนการรอ 10 วินาทีจริง (กติการีเฟรชถี่อยู่ใน staff.test.mjs)
    click('#s-refresh');
    await waitFor(function () { return !$('#s-refresh') || !$('#s-refresh').disabled; }, 'รีเฟรชเสร็จ', 12000);
    return before;
  }

  // กลุ่มที่ไม่ขึ้นต่อกัน: ?e2e=1&part=review หรือ &part=intake,progress,session (ไม่ใส่ = ทั้งหมด)
  // รันพร้อมกันได้ถ้าเปิด preview คนละพอร์ต คนละโฟลเดอร์ข้อมูล (PORT + PREVIEW_DATA)
  var T = [], group = '';
  function part(name) { group = name; }
  function test(name, fn) { T.push({ name: name, fn: fn, part: group }); }
  function picked() {
    var want = new URLSearchParams(location.search).get('part');
    if (!want) return T;
    want = want.split(',');
    want.forEach(function (w) { if (!T.some(function (t) { return t.part === w; })) throw new Error('ไม่มีกลุ่ม E2E ชื่อ ' + w); });
    return T.filter(function (t) { return t.part === '*' || want.indexOf(t.part) >= 0; });
  }

  /* ---------------- เข้าระบบ ---------------- */
  part('intake');

  test('อีเมลผิดรูปแบบ: แจ้งเตือนและไม่เรียกเซิร์ฟเวอร์', async function () {
    await toLogin();
    type('#s-email', 'not-an-email');
    click('#s-email-form button[type="submit"]');
    await waitFor(function () { return /รูปแบบอีเมลไม่ถูกต้อง/.test(text('#s-login-msg')); }, 'ข้อความเตือน');
    assert($('#s-email'), 'ต้องอยู่หน้าเดิม');
  });

  test('อีเมลไม่อยู่ในรายชื่อได้ข้อความเดียวกับอีเมลจริง และไม่มีอีเมลรหัส', async function () {
    await askCode('admin@example.com');
    var known = text('#s-login-msg');
    click('#s-change');
    await waitFor(function () { return $('#s-email'); }, 'กลับไปช่องอีเมล');
    await askCode('stranger@example.com');
    assert(text('#s-login-msg') === known, 'ข้อความต่างกัน: "' + text('#s-login-msg') + '" กับ "' + known + '"');
    assert(/ถ้าอีเมลนี้มีสิทธิ์/.test(known), 'ข้อความไม่ถูกต้อง: ' + known);
    assert(!(await lastCode('stranger@example.com')), 'ไม่ควรส่งรหัสถึงอีเมลที่ไม่มีสิทธิ์');
  });

  test('รหัสครบเพดานของวัน (KBS-46): ทุกอีเมลได้ข้อความเดียวกันและอยู่หน้ากรอกอีเมล · เพิ่มเพดานแล้วขอได้ทันที', async function () {
    async function refused(email) {
      await toLogin();
      type('#s-email', email);
      click('#s-email-form button[type="submit"]');
      await waitFor(function () { return /ส่งรหัสครบจำนวน/.test(text('#s-login-msg')); }, 'ข้อความครบเพดาน ' + email);
      assert($('#s-email') && $('#s-email').value === email, 'ต้องอยู่หน้ากรอกอีเมลพร้อมอีเมลที่พิมพ์ไว้');
      return text('#s-login-msg');
    }
    await dev('clear-otp');
    await askCode('admin@example.com'); // ฉบับที่ 1 ของวัน
    assert(/วันละไม่เกิน 5 ครั้ง/.test(text('#s-login-msg')), 'ต้องบอกจำนวนครั้งต่อวัน: ' + text('#s-login-msg'));
    await dev('setting', { key: 'staffCodesPerDay', value: '1' });
    try {
      var staff = await refused('viewer@example.com'), nobody = await refused('stranger@example.com');
      assert(staff === nobody, 'ข้อความต่างกัน: "' + staff + '" กับ "' + nobody + '"');
    } finally { await dev('setting', { key: 'staffCodesPerDay', value: '' }); }
    type('#s-email', 'viewer@example.com');
    click('#s-email-form button[type="submit"]');
    await waitFor(function () { return $('#s-code'); }, 'เพิ่มเพดานแล้วไปหน้าใส่รหัส');
  });

  test('รหัสผิดแจ้ง "รหัสไม่ถูกต้องหรือหมดอายุ" (ไม่บอกจำนวนครั้งที่เหลือ — KBS-41) แล้วใส่รหัสถูกเข้าระบบได้ (ผู้ดูแล)', async function () {
    await askCode('admin@example.com');
    var code = await lastCode('admin@example.com');
    type('#s-code', code === '000000' ? '000001' : '000000');
    click('#s-code-form button[type="submit"]');
    await waitFor(function () { return /^รหัสไม่ถูกต้องหรือหมดอายุ/.test(text('#s-login-msg')); }, 'แจ้งรหัสผิด');
    assert(!/ใส่ได้อีก/.test(text('#s-login-msg')), 'ต้องไม่บอกจำนวนครั้งที่เหลือ');
    type('#s-code', 'ab12');
    assert($('#s-code').value === '12', 'ช่องรหัสรับเฉพาะตัวเลข');
    type('#s-code', code);
    click('#s-code-form button[type="submit"]');
    await dashboard();
    assert(/ผู้ดูแล/.test(text('.s-user')), 'ต้องแสดงบทบาทผู้ดูแล');
    assert(/การรับสมัคร/.test(text('.s-nav')), 'ต้องมีเมนูการรับสมัคร');
  });

  /* ---------------- Dashboard ---------------- */

  test('ตัวเลขหลักตรงกับเซิร์ฟเวอร์ และไม่มีชื่อ/อีเมล/เบอร์โทรผู้สมัครบนหน้า', async function () {
    await dashboard();
    var d = await server('apiIntakeDashboard', Staff.S.token);
    var k = d.filters.all.kpi;
    assert(kpi('คำขอทั้งหมด') === nf(k.total), 'คำขอทั้งหมด ' + kpi('คำขอทั้งหมด') + ' ≠ ' + k.total);
    assert(kpi('ส่งแล้ว') === nf(k.submitted), 'ส่งแล้ว');
    assert(kpi('ร่าง') === nf(k.drafts), 'ร่าง');
    assert(kpi('อีเมลผู้สมัคร') === nf(k.emails), 'อีเมลผู้สมัคร');
    assert(/^\d+(\.\d)?%$/.test(kpi('อัตราส่ง')), 'อัตราส่ง ' + kpi('อัตราส่ง'));
    $$('details').forEach(function (x) { x.open = true; });
    var main = text('#main');
    assert(main.indexOf('ทดสอบ') < 0, 'พบชื่อผู้สมัคร (ทดสอบ…) บนหน้า');
    assert(main.indexOf('@') < 0, 'พบอีเมลบนหน้า');
    assert(!/0800\d{6}/.test(main), 'พบเบอร์โทรบนหน้า');
    $$('details').forEach(function (x) { x.open = false; });
    assert($('#ch-trend svg') && $$('#ch-trend svg circle, #ch-trend svg rect').length > 10, 'กราฟแนวโน้มต้องแสดง');
    assert(/ปิดรับ/.test(text('#card-trend')), 'ต้องมีเส้นวันปิดรับ');
    noOverflow();
  });

  test('แนวโน้ม: สลับรายวัน/สะสม', async function () {
    var before = $('#ch-trend').innerHTML;
    click('[data-mode="cum"]');
    await waitFor(function () { return $('[data-mode="cum"][aria-pressed="true"]'); }, 'ปุ่มสะสมถูกเลือก');
    assert($('#ch-trend').innerHTML !== before, 'กราฟต้องเปลี่ยน');
    assert(document.activeElement === $('[data-mode="cum"]'), 'โฟกัสต้องอยู่ที่ปุ่มเดิม');
    click('[data-mode="daily"]');
    await waitFor(function () { return $('[data-mode="daily"][aria-pressed="true"]'); }, 'กลับรายวัน');
  });

  test('ตัวกรองประเภทรางวัล: ตัวเลขเปลี่ยนตามประเภท แต่วันปิดรับยังเป็นของทั้งระบบ', async function () {
    var d = await server('apiIntakeDashboard', Staff.S.token);
    click('[data-filter="P"]');
    await waitFor(function () { return $('[data-filter="P"][aria-pressed="true"]'); }, 'เลือก P');
    assert(kpi('คำขอทั้งหมด') === nf(d.filters.P.kpi.total), 'คำขอ P ' + kpi('คำขอทั้งหมด') + ' ≠ ' + d.filters.P.kpi.total);
    assert(kpi('ส่งแล้ว') === nf(d.filters.P.kpi.submitted), 'ส่งแล้ว P');
    assert(/อีก \d+ วัน|วันนี้/.test(kpi('วันปิดรับ')), 'วันปิดรับ');
    assert($('[data-score="P"][aria-pressed="true"]') || /เศรษฐกิจฐานราก/.test(text('#card-score')), 'คะแนนต้องเป็นของประเภท P');
    click('[data-filter="all"]');
    await waitFor(function () { return kpi('คำขอทั้งหมด') === nf(d.filters.all.kpi.total); }, 'ล้างตัวกรอง');
  });

  test('พื้นที่: ดูทุกจังหวัด / จังหวัดที่ยังไม่มีผู้ส่ง / เขตสุขภาพ', async function () {
    var d = await server('apiIntakeDashboard', Staff.S.token);
    var sent = d.filters.all.provinces.filter(function (p) { return p.submitted > 0; }).length;
    var rows = function () { return $$('#card-province tbody tr').length; };
    assert(rows() === 10, 'แสดง 10 อันดับแรก แต่มี ' + rows());
    click('[data-provall]');
    await waitFor(function () { return rows() === sent; }, 'แสดงทุกจังหวัด (' + sent + ')');
    click('[data-provall]');
    await waitFor(function () { return rows() === 10; }, 'กลับ 10 อันดับ');
    click('[data-provzero]');
    await waitFor(function () { return $('#card-province .s-tags'); }, 'รายชื่อจังหวัดที่ยังไม่มีผู้ส่ง');
    assert($$('#card-province .s-tags > *').length === 77 - sent, 'จำนวนจังหวัดที่ยังไม่มีผู้ส่ง');
    click('[data-prov="region"]');
    await waitFor(function () { return $('[data-prov="region"][aria-pressed="true"]') && $('#card-province .s-bars'); }, 'มุมมองเขตสุขภาพ');
    assert($$('#card-province .s-bar').length >= 10, 'ต้องแสดงหลายเขต');
    click('[data-prov="province"]');
  });

  test('Dashboard รวมเรียกรางวัล A ว่า "สถานประกอบการประจำปี" ทั้งตัวกรอง กราฟ และตาราง (KBS-202)', async function () {
    assert($('[data-filter="A"]').textContent === 'A สถานประกอบการประจำปี', 'ตัวกรอง: ' + $('[data-filter="A"]').textContent);
    assert($('#card-award .s-bar .lb').textContent.indexOf('สถานประกอบการประจำปี') >= 0 && $('#card-award tbody th').textContent === 'A สถานประกอบการประจำปี', 'การ์ดประเภทรางวัล: ' + text('#card-award'));
    noOverflow();
  });

  test('คะแนนประเมินตนเอง: สลับประเภท + ตารางแทนกราฟ', async function () {
    click('[data-score="B"]');
    await waitFor(function () { return $('[data-score="B"][aria-pressed="true"]'); }, 'เลือก B');
    assert(/Best of the best/.test(text('#card-score')), 'ต้องแสดงประเภท B');
    var det = $('#card-score details');
    det.open = true;
    assert(det.querySelectorAll('tbody tr').length === 10, 'ตารางช่วงคะแนน 10 ช่วง');
    det.open = false;
    click('[data-score="A"]');
  });

  test('ขั้นที่ร่างค้าง: ผลรวมเท่ากับจำนวนร่าง', async function () {
    var d = await server('apiIntakeDashboard', Staff.S.token);
    var f = d.filters.all.funnel;
    assert(f[0] + f[1] + f[2] + f[3] === d.filters.all.kpi.drafts, 'ผลรวมขั้น ≠ ร่าง');
    var nums = $$('#card-funnel .s-steps .val').map(function (b) { return b.firstChild.textContent.trim(); });
    assert(nums.join('|') === f.map(nf).join('|'), 'ตัวเลขบนหน้า ' + nums.join('|') + ' ≠ ' + f.join('|'));
  });

  test('รีเฟรช: อัปเดตเวลา · รีเฟรชไม่สำเร็จแสดงข้อมูลเดิมพร้อมป้ายเตือน', async function () {
    await refresh();
    assert(/อัปเดตเมื่อสักครู่/.test(text('#s-upd')), 'เวลาอัปเดต: ' + text('#s-upd'));
    clearToast();
    await dev('fail', { n: 1 });
    await refresh();
    await waitFor(function () { return /ข้อมูลอาจไม่เป็นปัจจุบัน/.test(text('#s-upd')); }, 'ป้ายข้อมูลอาจไม่เป็นปัจจุบัน');
    assert(/รีเฟรชไม่สำเร็จ/.test(toastText()), 'ต้องแจ้งว่ารีเฟรชไม่สำเร็จ');
    clearToast();
    failOnce('NetworkError: การเชื่อมต่อล้มเหลวเนื่องจาก HTTP 0');
    click('#s-refresh');
    await waitFor(function () { return /เชื่อมต่ออินเทอร์เน็ตไม่ได้/.test(toastText()); }, 'แจ้งว่าเน็ตหลุดเป็นภาษาที่เข้าใจได้');
    assert(!/NetworkError|HTTP/.test(toastText()), 'ต้องไม่แสดงข้อความดิบ: ' + toastText());
    clearToast();
    failOnce('Exception: Service invoked too many times in a short time: Spreadsheets.');
    click('#s-refresh');
    await waitFor(function () { return /ระบบกำลังทำงานหนัก/.test(toastText()); }, 'แจ้งว่าระบบหนาแน่นเป็นภาษาไทย');
    assert($('#s-kpis'), 'ข้อมูลเดิมยังแสดงอยู่');
    await refresh();
    await waitFor(function () { return !/ข้อมูลอาจไม่เป็นปัจจุบัน/.test(text('#s-upd')); }, 'ป้ายหายหลังรีเฟรชสำเร็จ');
  });

  test('ปิดรับสมัคร: แสดงสถานะปิดรับ', async function () {
    await dev('setting', { key: 'isOpen', value: 'FALSE' });
    try {
      await refresh();
      await waitFor(function () { return /ปิดรับสมัคร/.test(text('.s-head')); }, 'สถานะปิดรับ');
      assert(/ปิดรับสมัคร/.test(text('#card-files')), 'การ์ดระบบต้องแสดงปิดรับ');
    } finally {
      await dev('setting', { key: 'isOpen', value: 'TRUE' });
    }
    await refresh();
    await waitFor(function () { return /เปิดรับสมัคร/.test(text('.s-head')); }, 'กลับเป็นเปิดรับ');
  });

  test('ยังไม่มีคำขอในระบบ: แสดงข้อความแทนกราฟ ไม่พัง', async function () {
    await dev('scenario', { name: 'empty' });
    try {
      await refresh();
      await waitFor(function () { return /ยังไม่มีคำขอในระบบ/.test(text('#main')); }, 'ข้อความยังไม่มีคำขอ');
      assert(kpi('คำขอทั้งหมด') === '0', 'คำขอทั้งหมดต้องเป็น 0');
      assert(kpi('อัตราส่ง') === '—', 'อัตราส่งต้องเป็น —');
      assert(!$('#main .s-error'), 'ต้องไม่มีการ์ดที่แสดงผิดพลาด');
    } finally {
      await dev('scenario', { name: 'restore' });
    }
    await refresh();
    await waitFor(function () { return kpi('คำขอทั้งหมด') !== '0'; }, 'ข้อมูลกลับมา');
  });

  test('ข้อมูลแปลกจากผู้สมัคร (KBS-40): Dashboard ไม่พัง แสดงแถบเตือนและกลุ่ม "ไม่อยู่ในรายการ"', async function () {
    await dev('scenario', { name: 'odd' });
    try {
      await refresh();
      var warn = await waitFor(function () { return $('#main .s-warn'); }, 'แถบเตือนข้อมูลผิดรูปแบบ');
      assert(/อ่านข้อมูลไม่ได้ 1 คำขอ/.test(warn.innerText), 'ต้องบอกจำนวนคำขอที่อ่านไม่ได้: ' + warn.innerText);
      assert(/ประเภทรางวัลไม่อยู่ในรายการ 1 แถว/.test(warn.innerText), 'ต้องบอกจำนวนแถวที่ข้าม');
      assert(!/QA70-/.test(warn.innerText), 'ห้ามแสดงเลขคำขอ');
      assert(/ไม่อยู่ในรายการ \/ อ่านไม่ได้/.test(text('#card-product')), 'การ์ดประเภทผลิตภัณฑ์ต้องมีกลุ่มไม่อยู่ในรายการ');
      assert(!$('#main .s-error'), 'ต้องไม่มีการ์ดที่แสดงผิดพลาด');
      noOverflow();
    } finally {
      await dev('scenario', { name: 'restore' });
    }
    await refresh();
    await waitFor(function () { return !$('#main .s-warn'); }, 'แถบเตือนหายเมื่อข้อมูลกลับปกติ');
  });

  test('ข้อมูลเก่ากว่า 1 ปี (KBS-44): กราฟสะสมรวมยอดยกมา แถวสุดท้ายเท่ากับตัวเลขรวม', async function () {
    await dev('scenario', { name: 'old' });
    try {
      await refresh();
      await waitFor(function () { return /แสดงย้อนหลัง 1 ปี/.test(text('#card-trend')); }, 'บรรทัดแจ้งยอดยกมา');
      assert(/สร้าง 5 · ส่ง 2/.test(text('#card-trend')), 'ต้องบอกยอดยกมา: ' + text('#card-trend .s-chart-note'));
      click('[data-mode="cum"]');
      await waitFor(function () { return $('[data-mode="cum"][aria-pressed="true"]'); }, 'โหมดสะสม');
      var rows = $$('#card-trend tbody tr'), last = rows[rows.length - 1].querySelectorAll('td');
      var k = Staff.S && Intake.st.data.filters.all.kpi;
      assert(last[2].textContent.trim() === nf(k.total), 'สร้างสะสมวันสุดท้าย ' + last[2].textContent + ' ≠ ' + k.total);
      assert(last[3].textContent.trim() === nf(k.submitted), 'ส่งสะสมวันสุดท้าย ' + last[3].textContent + ' ≠ ' + k.submitted);
      assert(!$('#main .s-error'), 'ต้องไม่มีการ์ดที่แสดงผิดพลาด');
      click('[data-mode="daily"]');
    } finally {
      await dev('scenario', { name: 'restore' });
    }
    await refresh();
    await waitFor(function () { return !/แสดงย้อนหลัง 1 ปี/.test(text('#card-trend')); }, 'บรรทัดแจ้งหายเมื่อข้อมูลกลับปกติ');
  });

  test('ไม่มีการ์ดใดแสดงผิดพลาด และไม่มีข้อผิดพลาดใน console', async function () {
    assert(!$('#main .s-error'), 'มีการ์ดแสดงผิดพลาด: ' + text('#main .s-error'));
    assert(!window.__e2eErrors.length, 'ข้อผิดพลาด: ' + window.__e2eErrors.join(' | '));
  });

  /* ---------------- มอบหมายงาน + งานของฉัน (KBS-47) ---------------- */

  function assignRows() { return $$('.r-tbl tbody tr'); }
  /** เรียกทันทีหลังสั่งเปลี่ยนหน้า (วาดหน้าเสร็จแล้ว ยังไม่ได้คำตอบจากเซิร์ฟเวอร์) */
  function entering(page) { assert($('#main').classList.contains('view-enter'), 'เปลี่ยนไปหน้า' + page + 'แล้วเนื้อหาต้องเลื่อนขึ้น (KBS-81)'); }
  async function assignPage() {
    click('[data-nav="assign"]');
    entering('มอบหมายงาน');
    await waitFor(function () { return ($('.r-tbl tbody tr') || $('#main .s-empty')) && !$('#r-reload').disabled; }, 'รายการมอบหมายโหลด', 12000);
    assert(!$('#main').classList.contains('view-enter'), 'วาดซ้ำในหน้าเดิมต้องไม่เลื่อนขึ้นอีก (KBS-81)');
  }
  function pickRows(n) {
    assignRows().slice(0, n).forEach(function (tr) { var c = tr.querySelector('[data-pick]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  function revOption(email) { return $$('#r-rev option').filter(function (o) { return o.value === email; })[0]; }
  /** งานของฉัน (KBS-169, KBS-171): เห็นชื่อสถานประกอบการ/ผลิตภัณฑ์ คะแนนรวมล่าสุด และผู้รับมอบหมาย · ไม่มีจำนวนข้อที่ตรวจแล้ว ไม่มีคำว่าผู้สมัครประเมิน ไม่มีข้อมูลติดต่อ */
  function workCards() {
    $$('.r-item').forEach(function (li) {
      var t = li.innerText;
      assert(/ทดสอบ .+ · /.test(li.querySelector('.r-who').innerText), 'ต้องมีชื่อสถานประกอบการและผลิตภัณฑ์: ' + t);
      assert(/^คะแนนรวม\s*\d[\d.–]*$/.test(li.querySelector('.r-score').innerText.trim()) && !/ผู้สมัครประเมิน/.test(t), 'ต้องมีคะแนนรวมล่าสุด ไม่มีคำว่าผู้สมัครประเมิน (KBS-171): ' + t);
      assert(/ผู้รับมอบหมาย\s*ทดสอบ (กรรมการ|ผู้ดูแล|ผู้บริหาร)/.test(t), 'ต้องมีชื่อผู้รับมอบหมาย: ' + t);
      assert(!/ตรวจแล้ว/.test(t), 'ต้องไม่แสดงจำนวนข้อที่ตรวจแล้ว: ' + t);
    });
    noContact();
  }

  part('review');
  test('ผู้ดูแลมอบหมายงาน: กรองประเภท A เลือก 2 รายการ มอบหมายให้กรรมการ · ตารางมีชื่อและเขตสุขภาพ ไม่มีข้อมูลติดต่อผู้สมัคร', async function () {
    await dev('reviews-clear');
    await login('admin@example.com');
    assert(/มอบหมายงาน/.test(text('.s-nav')), 'ผู้ดูแลต้องเห็นเมนูมอบหมายงาน');
    await assignPage();
    assert(/ส่งอีเมลแจ้ง/.test(text('.r-lead')), 'ต้องบอกก่อนมอบหมายว่าระบบส่งอีเมลแจ้ง (KBS-80): ' + text('.r-lead'));
    click('[data-award="A"]');
    await waitFor(function () { return $('[data-award="A"][aria-pressed="true"]'); }, 'กรองประเภท A');
    assert(assignRows().length > 2, 'ต้องมีคำขอ A ที่ส่งแล้ว');
    assert(assignRows().every(function (tr) { return tr.querySelector('.s-code').textContent === 'A'; }), 'ทุกแถวต้องเป็นประเภท A');
    assert(assignRows().every(function (tr) { return /ยังไม่มอบหมาย/.test(tr.innerText); }), 'เริ่มต้นต้องยังไม่มอบหมาย');
    noContact();
    // 3 คอลัมน์ที่เพิ่ม และค้นหาด้วยชื่อ (KBS-83)
    var heads = $$('.r-tbl thead th').map(function (th) { return th.textContent.trim(); });
    var firstId = assignRows()[0].querySelector('.r-id').textContent;
    var one = Review.A.data.apps.filter(function (a) { return a.id === firstId; })[0];
    var cell = function (h) {
      assert(heads.indexOf(h) >= 0, 'ไม่พบคอลัมน์ ' + h + ': ' + heads.join(' | '));
      return assignRows()[0].children[heads.indexOf(h)].innerText.trim();
    };
    assert(one.name && cell('สถานประกอบการ') === one.name, 'ชื่อสถานประกอบการ: ' + cell('สถานประกอบการ'));
    assert(one.productName && cell('ชื่อผลิตภัณฑ์').indexOf(one.productName) === 0, 'ชื่อผลิตภัณฑ์: ' + cell('ชื่อผลิตภัณฑ์'));
    assert(one.region && cell('เขตสุขภาพ') === 'เขต ' + one.region, 'เขตสุขภาพ: ' + cell('เขตสุขภาพ'));
    for (var q of [one.name, one.productName]) {
      type('#r-f-q', q);
      await waitFor(function () { return assignRows().length && assignRows().every(function (tr) { return tr.innerText.indexOf(q) >= 0; }); }, 'ค้นหาด้วยชื่อ ' + q);
    }
    type('#r-f-q', '');
    await waitFor(function () { return assignRows().length > 2; }, 'ล้างคำค้น');
    pickRows(2);
    await waitFor(function () { return $('#r-rev'); }, 'แถบมอบหมาย');
    assert(/เลือก 2 รายการ/.test(text('.r-bar')), 'แถบต้องบอกจำนวนที่เลือก');
    assert(!revOption('reviewer@example.com').disabled, 'กรรมการที่ดูแลทุกเขตต้องเลือกได้');
    assert(revOption('reviewer@example.com').parentNode.label === 'กรรมการ' && revOption('admin@example.com').parentNode.label === 'ผู้ดูแล' &&
      !revOption('admin@example.com').disabled, 'ผู้ดูแลต้องเลือกเป็นกรรมการได้ แยกกลุ่มจากกรรมการ (KBS-83)');
    assert(!revOption('inactive@example.com'), 'ผู้ดูแลที่ปิดใช้งานและไม่มีงานต้องไม่อยู่ในรายชื่อ');
    noOverflow(); // แถบมอบหมายติดขอบล่างต้องไม่ทำให้หน้าเลื่อนแนวนอน
    var ids = assignRows().slice(0, 2).map(function (tr) { return tr.querySelector('.r-id').textContent; });
    $('#r-rev').value = 'reviewer@example.com';
    $('#r-rev').dispatchEvent(new Event('change', { bubbles: true }));
    var load = Review.A.data.reviewers.filter(function (r) { return r.email === 'reviewer@example.com'; })[0].load;
    var shown = function () {
      ids.forEach(function (id) {
        var tr = assignRows().filter(function (r) { return r.querySelector('.r-id').textContent === id; })[0];
        assert(tr && /ทดสอบ กรรมการ/.test(tr.innerText) && /ยังไม่เริ่ม/.test(tr.innerText), id + ' ต้องแสดงชื่อกรรมการและสถานะยังไม่เริ่ม');
      });
      var now = Review.A.data.reviewers.filter(function (r) { return r.email === 'reviewer@example.com'; })[0].load;
      assert(now === load + 2, 'จำนวนงานของกรรมการต้องเพิ่มเป็น ' + (load + 2) + ': ' + now);
    };
    await dev('slow', { name: 'apiAssignList', ms: 1500 });
    click('#r-go');
    await waitFor(function () { return /มอบหมายสำเร็จ 2 รายการ/.test(text('.r-result')); }, 'ผลการมอบหมาย', 12000);
    assert($('#r-reload').disabled, 'ขณะนี้ต้องยังโหลดรายการใหม่ไม่เสร็จ');
    assert(/ส่งอีเมลแจ้งกรรมการแล้ว/.test(text('.r-result')) && !$('.r-result.partial'), 'ต้องบอกว่าส่งอีเมลแล้ว: ' + text('.r-result'));
    shown(); // ตารางเปลี่ยนทันที ไม่รอโหลดรายการใหม่ (KBS-79)
    await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการใหม่');
    shown();
    assert(!$('.r-bar'), 'มอบหมายแล้วต้องล้างที่เลือก');
    noOverflow();
  });

  test('เขตสุขภาพที่ดูแล (KBS-83, KBS-171): กรองคำขอตามเขต · กรรมการที่ดูแลเขตอื่นยังเลือกได้ มีคำกำกับว่านอกเขตของคำขอ', async function () {
    click('[data-award="all"]');
    var regions = $$('#r-f-region option').map(function (o) { return o.value; });
    assert(regions[0] === 'all' && regions.length > 3 && regions.slice(1).every(function (r) { return r === 'none' || r >= 1 && r <= 13; }), 'ตัวกรองเขต: ' + regions.join());
    var reload = async function () {
      click('#r-reload');
      await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการใหม่', 12000);
    };
    /** เลือกคำขอ 1 รายการแรกที่แสดง → ตัวเลือกของ reviewer@ ในแถบมอบหมาย */
    var choice = async function () {
      pickRows(1);
      await waitFor(function () { return $('#r-rev'); }, 'แถบมอบหมาย');
      var o = revOption('reviewer@example.com');
      click('#r-clear');
      return { off: o.disabled, text: o.textContent };
    };
    var only = function (r) {
      pickValue('#r-f-region', r);
      assert(document.activeElement.id === 'r-f-region', 'กรองแล้วโฟกัสต้องอยู่ที่เดิม');
      var at = $$('.r-tbl thead th').map(function (th) { return th.textContent.trim(); }).indexOf('เขตสุขภาพ');
      assert(assignRows().length && assignRows().every(function (tr) { return tr.children[at].textContent === 'เขต ' + r; }), 'ทุกแถวต้องอยู่เขต ' + r);
      return choice();
    };
    var prev = (await (await dev('staff-regions', { email: 'reviewer@example.com', regions: 'เขต ' + regions[1] + ' และ ' + regions[2] })).json()).prev;
    try {
      await reload();
      var own = await only(regions[2]), other = await only(regions[3]);
      assert(!own.off && own.text.indexOf('· เขต ' + regions[1] + ', ' + regions[2] + ' ·') > 0, 'เขตที่ดูแลต้องเลือกได้: ' + own.text);
      assert(!other.off && /· นอกเขตของคำขอ/.test(other.text) && !/นอกเขต/.test(own.text), 'เขตอื่นเลือกได้ มีคำกำกับว่านอกเขต (KBS-171): ' + other.text);
    } finally {
      await dev('staff-regions', { email: 'reviewer@example.com', regions: prev });
      pickValue('#r-f-region', 'all');
      await reload();
    }
    var all = await choice();
    assert(!all.off && all.text.indexOf('· ทุกเขต ·') > 0, 'เว้นว่าง = ทุกเขต: ' + all.text);
    noOverflow();
  });

  test('มอบหมายชนกับอีกหน้าจอ: ไม่เขียนทับ แจ้งให้โหลดใหม่', async function () {
    click('[data-award="A"]');
    await waitFor(function () { return $('[data-award="A"][aria-pressed="true"]'); }, 'กรองประเภท A');
    $('#r-f-status').value = 'none';
    $('#r-f-status').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(function () { return $('#r-f-status') && $('#r-f-status').value === 'none'; }, 'กรองยังไม่มอบหมาย');
    var id = assignRows()[0].querySelector('.r-id').textContent;
    // อีกหน้าจอมอบหมายคำขอเดียวกันไปก่อน
    await server('apiAssign', Staff.S.token, [{ id: id, from: '' }], 'reviewer@example.com', '');
    pickRows(1);
    await waitFor(function () { return $('#r-rev'); }, 'แถบมอบหมาย');
    $('#r-rev').value = 'reviewer@example.com';
    assert($('.r-result'), 'กล่องผลของครั้งก่อนต้องยังอยู่');
    click('#r-go');
    assert(!$('.r-result'), 'เริ่มมอบหมายครั้งใหม่ต้องล้างผลครั้งก่อนทันที (KBS-80)');
    await waitFor(function () { return /ข้าม 1 รายการ/.test(text('.r-result')); }, 'ผลการมอบหมาย', 12000);
    assert(!/อีเมล/.test(text('.r-result')), 'ไม่ได้มอบหมายรายการใดต้องไม่พูดถึงอีเมล: ' + text('.r-result'));
    assert(/หน้าจออื่น/.test(text('.r-result')), 'ต้องบอกว่ามีการมอบหมายจากหน้าจออื่น: ' + text('.r-result'));
    assert(/ยังไม่ได้มอบหมาย/.test(text('.r-result')) && !/สำเร็จ/.test(text('.r-result')), 'ไม่มีรายการที่มอบหมายได้ ต้องไม่บอกว่าสำเร็จ: ' + text('.r-result'));
    // รายการที่ข้ามยังเลือกค้างไว้ · มอบหมายให้คนเดิมซ้ำต้องบอกเหตุผล (KBS-79)
    await waitFor(function () { return !$('#r-reload').disabled && $('#r-rev'); }, 'โหลดรายการใหม่', 12000);
    assert($('#r-rev').value === '', 'มอบหมายแล้วต้องล้างกรรมการที่เลือก: ' + $('#r-rev').value);
    $('#r-rev').value = 'reviewer@example.com';
    $('#r-rev').dispatchEvent(new Event('change', { bubbles: true }));
    click('#r-go');
    await waitFor(function () { return /อยู่แล้ว/.test(text('.r-result')); }, 'เหตุผลที่ข้าม', 12000);
    assert(text('.r-result').indexOf(id + ' — มอบหมายให้กรรมการคนนี้อยู่แล้ว') >= 0, 'ต้องบอกเลขคำขอและเหตุผล: ' + text('.r-result'));
    await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการใหม่', 12000);
  });

  test('เปลี่ยนกรรมการของคำขอที่มอบหมายแล้ว: ยืนยันในหน้า ยกเลิกแล้วไม่เปลี่ยน (KBS-62)', async function () {
    var prev = (await (await dev('staff-role', { email: 'viewer@example.com', role: 'reviewer' })).json()).prev; // กรรมการคนที่สอง
    var row = function (id) { return assignRows().filter(function (r) { return r.querySelector('.r-id').textContent === id; })[0]; };
    var give = async function (id, email) {
      var c = row(id).querySelector('[data-pick]');
      if (!c.checked) { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); }
      await waitFor(function () { return $('#r-rev'); }, 'แถบมอบหมาย');
      $('#r-rev').value = email;
      $('#r-rev').dispatchEvent(new Event('change', { bubbles: true }));
      click('#r-go');
    };
    var given = function () { return waitFor(function () { return /มอบหมายสำเร็จ 1 รายการ/.test(text('.r-result')) && !$('#r-reload').disabled; }, 'ผลการมอบหมาย', 12000); };
    try {
      if ($('#r-clear')) click('#r-clear'); // รายการที่ถูกข้ามในกรณีก่อนหน้ายังเลือกค้างไว้
      $('#r-f-status').value = 'assigned';
      $('#r-f-status').dispatchEvent(new Event('change', { bubbles: true }));
      click('#r-reload');
      await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการและรายชื่อกรรมการใหม่', 12000);
      var id = assignRows()[0].querySelector('.r-id').textContent;
      await give(id, 'viewer@example.com');
      await dialog(/เปลี่ยนกรรมการ/, false);
      assert(/ทดสอบ กรรมการ/.test(row(id).innerText) && !$('#r-go').disabled, 'ยกเลิกแล้วต้องไม่เปลี่ยนกรรมการ');
      await give(id, 'viewer@example.com');
      await dialog(/เปลี่ยนกรรมการ[\s\S]*ทดสอบ ผู้บริหาร/, true);
      await given();
      assert(/ทดสอบ ผู้บริหาร/.test(row(id).innerText), 'ยืนยันแล้วต้องเปลี่ยนกรรมการ: ' + row(id).innerText);
      click('#r-result-x');
      await dev('mail-quota', { n: 0 });
      await give(id, 'reviewer@example.com'); // คืนให้กรรมการคนเดิม (กรณีถัดไปใช้งาน 3 รายการ)
      await dialog(/เปลี่ยนกรรมการ/, true);
      await given();
      assert($('.r-result.partial') && /ส่งอีเมลแจ้งกรรมการไม่สำเร็จ.*โควตา.*แจ้งกรรมการเอง/.test(text('.r-result')), 'ส่งอีเมลไม่ได้ต้องบอกให้ผู้ดูแลแจ้งเอง (KBS-80): ' + text('.r-result'));
      assert(!/ส่งอีเมลแจ้งกรรมการแล้ว/.test(text('.r-result')), 'ต้องไม่บอกว่าส่งแล้ว');
      noOverflow();
    } finally {
      await dev('mail-quota', { n: 100 });
      await dev('staff-role', { email: 'viewer@example.com', role: prev });
    }
  });

  test('กรรมการเห็นงานที่ได้รับมอบหมายใน "งานของฉัน" กรองตามสถานะได้', async function () {
    await login('reviewer@example.com');
    await waitFor(function () { return $$('.r-item').length === 3; }, 'งาน 3 รายการ', 12000);
    var todo = $('[data-card="todo"] .v').textContent.trim();
    assert(todo === '3', 'การ์ดยังไม่เริ่มต้องเป็น 3: ' + todo);
    workCards();
    assert(/\(คุณ\)/.test(text('.r-by')) && !$('.r-other'), 'งานของตัวเองต้องบอกว่าเป็นของคุณ');
    assert(/ยังไม่กำหนดวันส่งผลคะแนน/.test(text('#r-due')), 'ยังไม่ตั้ง reviewDueDate');
    // งานของประเภทที่กรองไว้ถูกย้ายไปหมดแล้ว โหลดใหม่ → เห็นงานที่เหลือ (KBS-95)
    Review.W.award = 'E';
    click('#r-wreload');
    await waitFor(function () { return !Review.W.loading && $$('.r-item').length === 3; }, 'แสดงงานที่เหลือหลังประเภทที่กรองไม่มีงาน');
    click('[data-card="done"]');
    await waitFor(function () { return /ไม่มีรายการในสถานะนี้/.test(text('#main')); }, 'การ์ดส่งผลแล้วว่าง');
    click('[data-card="done"]');
    await waitFor(function () { return $$('.r-item').length === 3; }, 'กลับมาทั้งหมด');
    workCards();
    noOverflow();
  });

  /** นับคำสั่งอ่านที่ยังรอคำตอบ (KBS-143) → {files: จำนวนไฟล์ที่ขอ, most: พร้อมกันมากที่สุด, stop} */
  function watchReads(re) {
    var real = window.fetch, now = 0, w = { files: 0, most: 0, stop: function () { window.fetch = real; } };
    window.fetch = function (url) {
      var p = real.apply(window, arguments), end = function () { now--; };
      if (re.test(String(url))) { w.most = Math.max(w.most, ++now); if (/File$/.test(String(url))) w.files++; p.then(end, end); }
      return p;
    };
    return w;
  }

  /* ---------------- หน้าให้คะแนน (KBS-49) ---------------- */
  function scoreOpen() { return Score.P(); }
  async function scoreReady() {
    await waitFor(function () { return Staff.S.view === 'score' && scoreOpen().data && $('#sc-save'); }, 'หน้าให้คะแนนโหลด', 12000);
  }
  async function toItem(pred) {
    var i = Score.flat().findIndex(pred);
    assert(i >= 0, 'ไม่พบข้อที่ต้องการในเกณฑ์');
    Score.goItem(i);
    await waitFor(function () { return $('#sc-score'); }, 'ช่องให้คะแนน');
    return Score.flat()[i].it;
  }
  async function savedOk() { await waitFor(function () { return $('#sc-save.ok[aria-live="polite"] .t svg.icon[aria-hidden="true"]') && /บันทึกแล้ว/.test(text('#sc-save .t')); }, 'บันทึกอัตโนมัติ', 12000); }
  function noPersonal() {
    var main = text('#main');
    assert(main.indexOf('@') < 0, 'พบอีเมลบนหน้าให้คะแนน');
    assert(!/0800\d{6}/.test(main), 'พบเบอร์โทรบนหน้าให้คะแนน');
    assert(!/drive\.google\.com|docs\.google\.com/.test(document.getElementById('main').innerHTML), 'ต้องไม่มีลิงก์ Drive ของไฟล์ผู้สมัคร');
  }
  var scoreId = '';
  /** กลับ "งานของฉัน" แล้วเปิดคำขอเดิมใหม่ (อ่านค่าจากเซิร์ฟเวอร์อีกครั้ง) */
  async function reopen() {
    click('#sc-back');
    await waitFor(function () { return !Review.W.loading && $$('.r-item').length === 3; }, 'กลับงานของฉัน', 12000);
    click($$('.r-item').filter(function (r) { return r.innerText.indexOf(scoreId) >= 0; })[0].querySelector('[data-open]'));
    await scoreReady();
  }

  test('กรรมการเปิดหน้าให้คะแนนจาก "งานของฉัน": เกณฑ์ หลักฐาน ช่องคะแนน ยังไม่ให้คะแนน ≠ 0', async function () {
    await login('reviewer@example.com');
    await waitFor(function () { return $$('.r-item [data-open]').length === 3; }, 'ปุ่มเปิดงาน 3 รายการ', 12000);
    scoreId = $('.r-item [data-open]').getAttribute('data-open');
    click('.r-item [data-open]');
    await scoreReady();
    assert(text('.sc-head h1').indexOf(scoreId) >= 0, 'หัวหน้าต้องเป็นเลขคำขอ ' + scoreId);
    assert(/ตรวจแล้ว 0\/\d+ ข้อ/.test(text('.sc-map')), 'ต้องแสดงความคืบหน้า');
    assert(/ผู้สมัครประเมินตนเอง\s*\d[\d.–]*\/100/.test(text('.sc-self-tot')), 'เปิดครั้งแรกต้องเห็นคะแนนรวมที่ผู้สมัครประเมิน (KBS-169): ' + text('.sc-map'));
    assert(text('#sc-sum') === text('.sc-self-tot b') && /ยังไม่ยืนยัน \d+ ข้อ นับตามผู้สมัคร/.test(text('.sc-tot-n')), 'คะแนนรวมเริ่มต้นต้องเท่ากับที่ผู้สมัครประเมิน (KBS-171): ' + text('.sc-map'));
    assert($('.s-nav [aria-current]') && /งานของฉัน/.test(text('.s-nav [aria-current]')), 'เมนูงานของฉันต้องยังเป็นหน้าปัจจุบัน');
    assert($('.sc-crit .sc-ans') && $('#sc-score fieldset'), 'ต้องมีคำตอบผู้สมัครและช่องให้คะแนน');
    assert(/ยังไม่ให้คะแนน/.test(text('.sc-now')), 'ข้อที่ยังไม่ตรวจต้องขึ้น "ยังไม่ให้คะแนน"');
    // checks: "ไม่เข้าเกณฑ์รายการใดเลย" = 0 คะแนน ต่างจากยังไม่ให้คะแนน
    var ck = await toItem(function (x) { return x.it.type === 'checks'; });
    click('[data-cknone="' + ck.id + '"]');
    await savedOk();
    await waitFor(function () { return /\b0\/\d+ คะแนน/.test(text('.sc-now')); }, 'แสดง 0 คะแนน');
    var st = await server('apiReviewOpen', Staff.S.token, scoreId);
    assert(JSON.stringify(st.review.items[ck.id].checks) === '[]', 'ต้องบันทึกเป็น 0 (checks ว่าง)');
    noPersonal();
    noOverflow();
  });

  test('ให้คะแนนแล้วบันทึกอัตโนมัติ: ออกแล้วเปิดใหม่ค่ายังอยู่ · ความคืบหน้าใน "งานของฉัน" เปลี่ยน', async function () {
    var g = await toItem(function (x) { return x.it.type === 'gate'; }), label = $('#sc-save');
    click('[data-f="sc-' + g.id + ':pass"]');
    await savedOk();
    assert($('#sc-save') === label, 'ป้ายสถานะบันทึกต้องเป็นชิ้นเดิม โปรแกรมอ่านจอจึงอ่านข้อความใหม่ (KBS-81)');
    assert(label.classList.contains('just'), 'เพิ่งบันทึกเสร็จ เครื่องหมายถูกต้องขยายขึ้น (KBS-81)');
    Score.goItem(Score.P().idx);
    assert($('#sc-save.ok') && !$('#sc-save.just'), 'ย้ายข้อแล้วเครื่องหมายถูกต้องไม่เล่นซ้ำ (KBS-81)');
    var n = Object.keys((await server('apiReviewOpen', Staff.S.token, scoreId)).review.items).length;
    click('#sc-back');
    entering('งานของฉัน');
    await waitFor(function () { return !Review.W.loading && $$('.r-item').length === 3; }, 'กลับงานของฉัน', 12000);
    var row = $$('.r-item').filter(function (r) { return r.innerText.indexOf(scoreId) >= 0; })[0];
    assert(n === 2 && /กำลังให้คะแนน/.test(row.innerText) && !/ตรวจแล้ว/.test(row.innerText), 'งานของฉันต้องอัปเดต: ' + row.innerText);
    click(row.querySelector('[data-open]'));
    await scoreReady();
    await toItem(function (x) { return x.it.id === g.id; });
    assert($('[data-f="sc-' + g.id + ':pass"]').checked, 'ค่าที่บันทึกต้องยังอยู่หลังเปิดใหม่');
  });

  test('ล้างคะแนน: ถามยืนยันในหน้า ยกเลิกแล้วค่ายังอยู่ · ยืนยันแล้วล้างบนเซิร์ฟเวอร์ (KBS-62)', async function () {
    var g = await toItem(function (x) { return x.it.type === 'gate' && scoreOpen().data.review.items[x.it.id]; });
    var saved = async function () { return (await server('apiReviewOpen', Staff.S.token, scoreId)).review.items[g.id]; };
    click('[data-clear]');
    await dialog(/ล้างคะแนนข้อ/, false);
    assert($('[data-f="sc-' + g.id + ':pass"]').checked && (await saved()), 'ยกเลิกแล้วค่าต้องยังอยู่');
    click('[data-clear]');
    await dialog(/ล้างคะแนนข้อ/, true);
    await waitFor(function () { return /ยังไม่ให้คะแนน/.test(text('.sc-now')); }, 'กลับเป็นยังไม่ให้คะแนน');
    await savedOk();
    assert(!(await saved()), 'ยืนยันแล้วต้องล้างค่าบนเซิร์ฟเวอร์');
  });

  test('ออกจากหน้าทั้งที่มีข้อที่ยังบันทึกไม่ได้: ถามยืนยันในหน้า (KBS-62)', async function () {
    var g = await toItem(function (x) { return x.it.type === 'gate' && !scoreOpen().data.review.items[x.it.id]; });
    click('[data-f="sc-' + g.id + ':fail"]'); // ไม่ผ่านคุณสมบัติต้องมีเหตุผล จึงยังบันทึกไม่ได้
    await waitFor(function () { return text('#sc-err'); }, 'แจ้งให้ใส่เหตุผล');
    click('#sc-back');
    await dialog(/ยังไม่ได้บันทึก/, false);
    assert(Staff.S.view === 'score' && $('[data-f="sc-' + g.id + ':fail"]').checked, 'ยกเลิกแล้วต้องอยู่หน้าเดิมและค่าที่เลือกยังอยู่');
    click('#sc-back');
    await dialog(/ยังไม่ได้บันทึก/, true);
    await waitFor(function () { return Staff.S.view === 'mywork' && !Review.W.loading && $$('.r-item').length === 3; }, 'กลับงานของฉัน', 12000);
    click($$('.r-item [data-open]').filter(function (b) { return b.getAttribute('data-open') === scoreId; })[0]);
    await scoreReady();
    assert(!scoreOpen().data.review.items[g.id], 'ค่าที่ไม่ผ่านการตรวจต้องไม่ถูกบันทึก');
  });

  /* ---------------- แก้คะแนนระหว่างรอเซิร์ฟเวอร์ (KBS-95) ---------------- */
  /** กักคำสั่งบันทึกคะแนนไว้ · send() = ปล่อยไปถึงเซิร์ฟเวอร์ · drop() = เน็ตหลุดก่อนถึงเซิร์ฟเวอร์ */
  function holdSaves() {
    var real = window.fetch, held = [];
    window.fetch = function (url, o) {
      if (!/apiReviewSave$/.test(String(url)) || held.off) return real.apply(this, arguments);
      return new Promise(function (res, rej) {
        held.push({ send: function () { real(url, o).then(res, rej); }, drop: function () { rej(new TypeError('Failed to fetch')); } });
      });
    };
    held.next = function (n) { return waitFor(function () { return held.length >= n; }, 'คำสั่งบันทึกที่ ' + n); };
    held.end = function () { window.fetch = real; held.off = true; };
    return held;
  }
  async function onServer(id) { return (await server('apiReviewOpen', Staff.S.token, scoreId)).review.items[id]; }
  function okOpts(it) { return it.options.filter(function (o) { return !o.disqualify; }); }
  /** ข้อแบบเลือก 1 ข้อ ที่มีตัวเลือกไม่ตัดสิทธิ์อย่างน้อย 2 ตัว · skip = ข้ามข้อนี้ */
  function twoWay(skip) { return function (x) { return x.it.type === 'choice' && x.it.id !== skip && okOpts(x.it).length > 1; }; }
  function pickOpt(it, i) { click('[data-f="sc-' + it.id + ':' + okOpts(it)[i].id + '"]'); }
  function optId(it, i) { return okOpts(it)[i].id; }
  function openScore() { click($$('.r-item [data-open]').filter(function (x) { return x.getAttribute('data-open') === scoreId; })[0]); }

  test('เปลี่ยนคะแนนแล้วเปลี่ยนกลับระหว่างบันทึก: เก็บค่าที่เห็นบนจอ (KBS-95)', async function () {
    var it = await toItem(twoWay());
    pickOpt(it, 0);
    await savedOk();
    var held = holdSaves();
    try {
      pickOpt(it, 1);
      await held.next(1);
      pickOpt(it, 0);
      held[0].send();
      await held.next(2);
      held[1].send();
      await savedOk();
      assert($('[data-f="sc-' + it.id + ':' + optId(it, 0) + '"]').checked, 'บนจอต้องเป็นค่าล่าสุดที่เลือก');
      assert((await onServer(it.id)).choice === optId(it, 0), 'เซิร์ฟเวอร์ต้องเก็บค่าล่าสุดที่เลือก');
      // เน็ตหลุดระหว่างบันทึก แล้วเปลี่ยนกลับ: ค่าเก่าที่ส่งไม่สำเร็จต้องไม่กลับมา
      pickOpt(it, 1);
      await held.next(3);
      pickOpt(it, 0);
      held[2].drop();
      await waitFor(function () { return $('#sc-save.err'); }, 'แจ้งว่าบันทึกไม่สำเร็จ');
      held.end();
      click('#sc-retry');
      await savedOk();
      assert((await onServer(it.id)).choice === optId(it, 0), 'ค่าที่ส่งไม่สำเร็จกลับมาทับค่าล่าสุด');
    } finally { held.end(); }
  });

  test('ออกจากหน้าระหว่างบันทึก: คะแนนข้อถัดไปไม่หาย เปิดใหม่ทันทีเห็นครบ (KBS-95)', async function () {
    var held = holdSaves();
    try {
      var a = await toItem(twoWay());
      pickOpt(a, 1);
      await held.next(1);
      var b = await toItem(twoWay(a.id));
      pickOpt(b, 1);
      click('[data-nav="mywork"]');
      await waitFor(function () { return Staff.S.view === 'mywork' && $$('.r-item').length === 3; }, 'กลับงานของฉัน', 12000);
      openScore();
      held[0].send();
      await held.next(2);
      held[1].send();
      await scoreReady();
      var items = scoreOpen().data.review.items;
      assert(items[a.id].choice === optId(a, 1) && items[b.id] && items[b.id].choice === optId(b, 1), 'เปิดใหม่ต้องเห็นคะแนนที่เพิ่งให้ทั้งสองข้อ: ' + JSON.stringify([items[a.id], items[b.id]]));
    } finally { held.end(); }
  });

  test('ออกจากระบบระหว่างบันทึก: คะแนนที่ยังไม่ได้ส่งถูกบันทึกก่อน (KBS-95)', async function () {
    var held = holdSaves();
    try {
      var a = await toItem(twoWay());
      pickOpt(a, 0);
      await held.next(1);
      var b = await toItem(twoWay(a.id));
      pickOpt(b, 0);
      click('#s-logout');
      await waitFor(function () { return $('#s-email'); }, 'หน้าเข้าสู่ระบบ');
      held[0].send();
      await held.next(2);
      held[1].send();
      held.end();
      await sleep(300);
      await dev('clear-otp');
      await login('reviewer@example.com');
      await waitFor(function () { return $$('.r-item [data-open]').length === 3; }, 'งานของฉัน', 12000);
      openScore();
      await scoreReady();
      var items = scoreOpen().data.review.items;
      assert(items[a.id].choice === optId(a, 0) && items[b.id].choice === optId(b, 0), 'คะแนนหลังออกจากระบบ: ' + JSON.stringify([items[a.id], items[b.id]]));
    } finally { held.end(); }
  });

  test('ข้อเลือกได้หลายรายการ: พิมพ์แค่ความเห็นยังไม่นับเป็น 0 คะแนน (KBS-95)', async function () {
    var it = await toItem(function (x) { return x.it.type === 'checks' && !scoreOpen().data.review.items[x.it.id]; });
    type('#sc-note', 'ขอดูเอกสารก่อน');
    await sleep(1600); // เกินเวลาบันทึกอัตโนมัติของช่องข้อความ
    assert(!(await onServer(it.id)), 'ยังไม่ได้เลือกรายการใด ต้องไม่บันทึกเป็น 0 คะแนน');
    // ช่องเลือกไว้ตามผู้สมัคร (KBS-171) ก็ยังไม่บันทึก: ต้องยืนยันหรือเลือกเองก่อน
    assert(/เลือกรายการ|กดยืนยันคะแนนตามผู้สมัคร หรือเลือกคะแนนเองก่อน/.test(text('#sc-err')), 'ต้องบอกให้เลือกรายการหรือยืนยันก่อน: ' + text('#sc-err'));
    click($$('[data-ck]').filter(function (c) { return !c.checked; })[0] || $('[data-ck]'));
    var want = $$('[data-ck]').filter(function (c) { return c.checked; }).length;
    await savedOk();
    var v = await onServer(it.id);
    assert(want > 0 && v.checks.length === want && v.note === 'ขอดูเอกสารก่อน', 'เลือกแล้วความเห็นที่พิมพ์ไว้ต้องอยู่: ' + JSON.stringify(v));
  });

  test('เอาเครื่องหมายออกจนหมด: ระบบไม่ติ๊กค่าของผู้สมัครกลับให้ ข้อนั้นกลับเป็นยังไม่ให้คะแนนและต้องเลือกเอง (KBS-179)', async function () {
    var mine = function (id) { return ((scoreOpen().data.answers[id] || {}).checks || []); };
    var it = await toItem(function (x) { return x.it.type === 'checks' && mine(x.it.id).length > 0; });
    var ticked = function () { return $$('[data-ck]').filter(function (c) { return c.checked; }); };
    // ติ๊กทุกรายการก่อน ให้มีค่าที่บันทึกแล้วแน่นอน
    for (var n = 0; n < 12; n++) { var off = $$('[data-ck]').filter(function (c) { return !c.checked; })[0]; if (!off) break; click(off); }
    for (n = 0; n < 30 && ((await onServer(it.id)) || { checks: [] }).checks.length !== it.options.length; n++) await sleep(300);
    assert((await onServer(it.id)).checks.length === it.options.length, 'ติ๊กครบทุกรายการแล้วต้องบันทึก');
    for (n = 0; n < 12; n++) { var on1 = ticked()[0]; if (!on1) break; click(on1); }
    assert(!ticked().length && !$('[data-cknone]').checked, 'เอาออกจนหมดแล้วต้องไม่มีช่องใดถูกติ๊กกลับ: ' + ticked().map(function (c) { return c.value; }).join(','));
    assert(!$('#sc-ok') && /ยังไม่ให้คะแนน/.test(text('.sc-now')), 'ข้อกลับเป็นยังไม่ให้คะแนน และไม่มีปุ่มยืนยันตามผู้สมัคร: ' + text('.sc-now'));
    for (n = 0; n < 30 && (await onServer(it.id)); n++) await sleep(300);
    assert(!(await onServer(it.id)), 'เซิร์ฟเวอร์ต้องไม่มีคะแนนของข้อนี้แล้ว');
    var un = Score.unconfirmed(), has = function (list) { return list.indexOf(it.id) >= 0; };
    assert(has(un.manual) && !has(un.auto), 'ข้อที่ล้างเองต้องไม่ถูกยืนยันตามผู้สมัครตอนกดส่ง');
    // เลือกตามผู้สมัครกลับ (เทสต์ถัดไปใช้คะแนนของข้อนี้ตามเดิม)
    mine(it.id).forEach(function (id) { click($$('[data-ck]').filter(function (c) { return c.value === id; })[0]); });
    for (n = 0; n < 30 && ((await onServer(it.id)) || { checks: [] }).checks.length !== mine(it.id).length; n++) await sleep(300);
    assert((await onServer(it.id)).checks.length === mine(it.id).length, 'เลือกเองใหม่แล้วต้องบันทึก');
  });

  test('กดส่งผลระหว่างบันทึก แล้วแก้ข้ออื่นค้างไว้: ไม่ส่งด้วยค่าเก่า · ผลรวมไม่ขัดกับคะแนน (KBS-95)', async function () {
    var g = await toItem(function (x) { return x.it.type === 'gate'; });
    if (!scoreOpen().data.review.items[g.id]) { // ช่อง "ผ่าน" อาจเลือกไว้ตามผู้สมัครโดยยังไม่บันทึก (KBS-171)
      click('[data-f="sc-' + g.id + ':pass"]');
      await savedOk();
    }
    var held = holdSaves();
    try {
      var a = await toItem(twoWay()), now = scoreOpen().data.review.items[a.id];
      pickOpt(a, now && now.choice === optId(a, 0) ? 1 : 0);
      Score.goItem(-1);
      assert(/รอบันทึกคะแนนล่าสุด/.test(text('.sc-rv-tbl tfoot')), 'ระหว่างรอบันทึกต้องไม่แสดงผลของคะแนนเก่า: ' + text('.sc-rv-tbl tfoot'));
      click('#sc-submit');
      await held.next(1);
      await toItem(function (x) { return x.it.id === g.id; });
      click('[data-f="sc-' + g.id + ':fail"]');
      clearToast();
      held[0].send();
      await waitFor(function () { return toastText() || $('.sc-modal'); }, 'หยุดส่งผล');
      assert(!$('.sc-modal') && toastText().indexOf('ยังบันทึกไม่ได้: ข้อ ' + g.id) >= 0, 'ต้องบอกว่าข้อไหนยังไม่ครบ ไม่เปิดกล่องยืนยันส่ง: ' + toastText());
      click('[data-f="sc-' + g.id + ':pass"]');
      clearToast();
    } finally { held.end(); }
  });

  test('ให้คะแนนต่ำกว่าที่ผู้สมัครประเมิน (D10): ไม่ใส่ความเห็นก็บันทึก ใส่แล้วเก็บไว้ · แท็บตั้งค่าบังคับได้', async function () {
    var lv = await toItem(function (x) { var s = scoreOpen().data.self[x.it.id]; return x.it.type === 'level' && s && s.answered && s.lo > 0 && !scoreOpen().data.review.items[x.it.id]; });
    // เลือกระดับหนึ่งก่อน: ปุ่มคะแนนในช่วงต้องขึ้น แล้วเปลี่ยนเป็น "ต่ำกว่าเกณฑ์" (0 คะแนน)
    var top = lv.levels[0];
    click('[data-f="sc-' + lv.id + ':' + top.id + '"]');
    if (top.lo !== top.hi) await waitFor(function () { return $('[data-pt="' + lv.id + '"]'); }, 'ปุ่มคะแนนในช่วง');
    click('[data-f="sc-' + lv.id + ':below"]');
    var label = function () { return text('label[for="sc-note"]'); };
    var saved = async function () { return (await server('apiReviewOpen', Staff.S.token, scoreId)).review.items[lv.id]; };
    await waitFor(function () { return /ต่ำกว่าที่ผู้สมัครประเมิน \(ไม่บังคับ\)/.test(label()); }, 'ป้ายช่องความเห็นบอกว่าไม่บังคับ');
    await savedOk();
    assert(!text('#sc-err'), 'ต้องไม่มีข้อผิดพลาด: ' + text('#sc-err'));
    var it = await saved();
    assert(it && it.score === 0 && !it.note, 'ต้องบันทึก 0 คะแนนโดยไม่มีความเห็น: ' + JSON.stringify(it));
    type('#sc-note', 'ภาพถ่ายไม่ครอบคลุมพื้นที่ผลิต');
    await savedOk();
    assert(document.activeElement && document.activeElement.id === 'sc-note', 'บันทึกระหว่างพิมพ์ต้องไม่ทำให้ช่องหลุดโฟกัส');
    it = await saved();
    assert(it.score === 0 && it.note === 'ภาพถ่ายไม่ครอบคลุมพื้นที่ผลิต', 'ต้องเก็บความเห็นที่ใส่: ' + JSON.stringify(it));
    // ตั้งให้บังคับในแท็บตั้งค่า → เปิดคำขอใหม่แล้วต้องมีความเห็นจึงบันทึก
    await dev('setting', { key: 'reviewNoteBelowSelf', value: 'TRUE' });
    try {
      await reopen();
      await toItem(function (x) { return x.it.id === lv.id; });
      assert(/ต่ำกว่าที่ผู้สมัครประเมิน \*/.test(label()), 'ป้ายต้องบอกว่าบังคับ: ' + label());
      type('#sc-note', '');
      await waitFor(function () { return /ต้องใส่ความเห็น/.test(text('#sc-err')); }, 'ข้อความให้ใส่ความเห็น');
      assert($('#sc-note').getAttribute('aria-invalid') === 'true', 'ช่องความเห็นต้องถูกทำเครื่องหมาย');
      assert(/ยังไม่บันทึก/.test(text('#sc-save')), 'แถบสถานะต้องบอกว่ายังไม่บันทึก');
      await sleep(1200);
      it = await saved();
      assert(it.note === 'ภาพถ่ายไม่ครอบคลุมพื้นที่ผลิต', 'ค่าที่ไม่ผ่านการตรวจต้องไม่ถูกบันทึก: ' + JSON.stringify(it));
      type('#sc-note', 'ไม่มีภาพพื้นที่ผลิต');
      await savedOk();
      assert((await saved()).note === 'ไม่มีภาพพื้นที่ผลิต', 'ใส่ความเห็นแล้วต้องบันทึก');
    } finally { await dev('setting', { key: 'reviewNoteBelowSelf', value: '' }); }
    await reopen();
  });

  // หน้า E2E ติดข้อจำกัดเดียวกับหน้า /exec จริง: เบราว์เซอร์ไม่แสดง PDF ในกรอบของ Apps Script (KBS-62) → หน้าเว็บวาดเอง (KBS-124)
  test('ดูไฟล์หลักฐานผ่านเว็บแอป: รูปและ PDF ทุกหน้าแสดงในหน้า · เปิดในแท็บใหม่ได้ · ไม่มีลิงก์ Drive', async function () {
    var pagesOf = function (id) { return (Number(String(id).replace(/\D/g, '').slice(-9)) || 0) % 3 + 1; }; // ตาม fakePdf ใน serve-staff.mjs
    var open = async function (re, ok) {
      var hit = null;
      Score.flat().forEach(function (x, i) {
        (x.it.files || []).forEach(function (s) {
          (scoreOpen().data.files[s.key] || []).forEach(function (f) { if (!hit && re.test(f.name) && (!ok || ok(f.id))) hit = { i: i, id: f.id }; });
        });
      });
      assert(hit, 'ข้อมูลจำลองต้องมีไฟล์ ' + re);
      Score.goItem(hit.i);
      var b = await waitFor(function () { return $('[data-pv="' + hit.id + '"]'); }, 'ปุ่มดูตัวอย่าง');
      assert(re.test(b.getAttribute('aria-label')) && re.test($('[data-dl="' + hit.id + '"]').getAttribute('aria-label')), 'ปุ่มไฟล์ต้องบอกชื่อไฟล์ให้โปรแกรมอ่านจอ');
      b.focus();
      click(b);
      await waitFor(function () { return $('#sc-pv a[href^="blob:"]') || $('#sc-pv .sc-file-msg.err'); }, 'โหลดไฟล์', 12000);
      assert(!$('#sc-pv .sc-file-msg.err'), 'เปิดไฟล์ไม่ได้: ' + text('#sc-pv'));
      noPersonal();
      return $('#sc-pv a[href^="blob:"]');
    };
    var a = await open(/\.pdf$/, function (id) { return pagesOf(id) > 1; });
    assert(a.target === '_blank' && /noopener/.test(a.rel) && /เปิด PDF ในแท็บใหม่/.test(a.innerText), 'ปุ่มเปิด PDF: ' + a.outerHTML);
    var inked = function (cv) {
      if (!cv || !cv.width) return false;
      var px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (var i = 0; i < px.length; i += 4) if (px[i + 3] === 255 && px[i] < 80) return true;
      return false;
    };
    await waitFor(function () { return inked($('#sc-pdf canvas')); }, 'หน้า PDF แสดงในหน้าให้คะแนน', 20000);
    assert(document.activeElement === $('#sc-pdf'), 'โหลดเสร็จแล้วโฟกัสต้องไปที่กรอบ PDF (เลื่อนอ่านด้วยแป้นพิมพ์ได้เลย)');
    var box = $('#sc-pdf'), pages = $$('#sc-pdf canvas');
    assert(text('.sc-pv-h small') === pages.length + ' หน้า' && pages.every(function (c, n) { return c.getAttribute('aria-label') === 'หน้า ' + (n + 1) + ' จาก ' + pages.length; }), 'บอกจำนวนหน้าและเลขหน้า');
    assert(box.scrollWidth <= box.clientWidth && box.scrollHeight > box.clientHeight, 'หน้า PDF เต็มความกว้าง เลื่อนอ่านในกรอบ');
    box.scrollTop = box.scrollHeight;
    await waitFor(function () { return inked(pages[pages.length - 1]); }, 'หน้าสุดท้ายของ PDF', 10000);
    var head = new Uint8Array(await (await fetch(a.href)).arrayBuffer()).slice(0, 5);
    assert(String.fromCharCode.apply(null, head) === '%PDF-', 'ไฟล์ที่เปิดต้องเป็น PDF ตัวจริง');
    a = await open(/\.jpg$/);
    await waitFor(function () { var im = $('#sc-pv img.sc-pv-img'); return im && im.complete && im.naturalWidth > 0 && /^blob:/.test(im.src); }, 'รูปแสดงในหน้า', 12000);
    // ช่องที่ไม่มีไฟล์ใช้ข้อความที่แยกกัน
    $$('.sc-file-msg').forEach(function (m) { assert(/ไม่มีไฟล์แนบ|ขาดไฟล์จำเป็น|ไม่มีช่องแนบไฟล์|ไม่สามารถแสดงตัวอย่าง/.test(m.innerText), 'ข้อความไฟล์ไม่ตรงแบบ: ' + m.innerText); });
  });

  test('หน้าตรวจ 3 ส่วน: ไฟล์แรกเปิดเอง ขยายหลักฐาน แถบข้อ และยืนยันตามที่ผู้สมัครเลือก (KBS-135)', async function () {
    var d = function () { return scoreOpen().data; };
    var filesOf = function (it) { return (it.files || []).reduce(function (a, s) { return a.concat(d().files[s.key] || []); }, []); };
    // ไฟล์แรกเปิดเอง โฟกัสอยู่ที่หัวข้อ ไม่ถูกดึงไปที่กรอบไฟล์
    var it = await toItem(function (x) { return x.it.type !== 'gate' && filesOf(x.it).length > 1; });
    await waitFor(function () { return $('#sc-pv a[href^="blob:"]') && ($('#sc-pdf canvas') || $('#sc-pv img.sc-pv-img') || $('#sc-pv .sc-file-msg')); }, 'ไฟล์แรกเปิดเอง', 20000);
    assert(document.activeElement === $('#sc-item-h'), 'ไฟล์เปิดเองต้องไม่ย้ายโฟกัสจากหัวข้อ: ' + document.activeElement.id);
    // ถัดไป/ก่อนหน้า วนดูไฟล์ของข้อโดยโฟกัสไม่หลุดจากปุ่ม
    var total = filesOf(it).length, at = function () { return (/ไฟล์ (\d+) จาก (\d+)/.exec(text('.sc-pv-t')) || []).slice(1).join('/'); };
    assert(at() === '1/' + total && $('#sc-fprev').disabled, 'เริ่มที่ไฟล์แรก: ' + at());
    $('#sc-fnext').focus();
    click('#sc-fnext');
    await waitFor(function () { return at() === '2/' + total; }, 'ไฟล์ถัดไป');
    await waitFor(function () { return $('#sc-pv a[href^="blob:"]'); }, 'โหลดไฟล์ที่สอง', 12000);
    assert(/^sc-f(next|prev)$/.test(document.activeElement.id), 'โฟกัสต้องอยู่ที่ปุ่มเปลี่ยนไฟล์: ' + document.activeElement.id);
    // ขยายหลักฐาน: เหลือหลักฐานเต็มความกว้าง · Esc กลับ (จอแคบไม่มีปุ่มนี้)
    if ($('#sc-wide').offsetHeight) {
      $('#sc-wide').focus();
      click('#sc-wide');
      assert($('#sc-wide').getAttribute('aria-pressed') === 'true' && !$('.sc-crit').offsetHeight && !$('#sc-score').offsetHeight, 'ขยายแล้วต้องเหลือแต่หลักฐาน');
      $('#sc-wide').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert($('#sc-wide').getAttribute('aria-pressed') === 'false' && $('.sc-crit').offsetHeight && $('#sc-score').offsetHeight && document.activeElement === $('#sc-wide'), 'Esc ต้องกลับมาเห็นเกณฑ์และคะแนน');
    }
    noOverflow();
    // ยืนยันตามที่ผู้สมัครเลือก: บันทึก ไปข้อถัดไป แถบข้อและคะแนนรวมเปลี่ยนตาม
    var all = Score.flat(), i = all.findIndex(function (x, n) {
      if (n >= all.length - 1 || x.it.type === 'gate' || x.it.adminCheck || d().review.items[x.it.id] || !(d().self[x.it.id] || {}).hi) return false;
      Score.goItem(n);
      return !!$('#sc-ok');
    });
    assert(i >= 0, 'ต้องมีข้อที่ยืนยันคะแนนตามผู้สมัครได้');
    it = all[i].it;
    var pts = +/ยืนยัน (\d+) คะแนน/.exec(text('#sc-ok'))[1], sum = function () { return text('#sc-sum'); }, before = sum();
    var left = function () { return +(/ยังไม่ยืนยัน (\d+) ข้อ/.exec(text('.sc-tot-n')) || [0, 0])[1]; }, todo = left();
    // KBS-171: ช่องเลือกไว้ตามผู้สมัคร แต่ยังไม่บันทึกจนกว่าจะยืนยัน
    assert($('#sc-score .sc-fs input:checked') && !d().review.items[it.id] && /ยังไม่ให้คะแนน/.test(text('.sc-now')) && /คะแนนรวมนับข้อนี้ตามผู้สมัคร/.test(text('.sc-now')), 'ช่องต้องเลือกไว้ตามผู้สมัครและยังไม่บันทึก: ' + text('.sc-now'));
    assert($('#sc-next').className.indexOf('btn-ghost') >= 0, 'มีปุ่มหลักปุ่มเดียว');
    assert(pts === d().self[it.id].hi, 'คะแนนบนปุ่มต้องเป็นคะแนนที่ผู้สมัครประเมิน: ' + pts);
    click('#sc-ok');
    assert(Score.P().idx === i + 1, 'ยืนยันแล้วต้องไปข้อถัดไป');
    await savedOk();
    var chip = $('.sc-chip[data-goitem="' + it.id + '"]');
    assert(chip.classList.contains('same') && /ยืนยัน/.test(chip.textContent), 'แถบข้อต้องขึ้นว่ายืนยัน: ' + chip.outerHTML);
    assert(sum() === before && left() === todo - 1, 'ยืนยันตามผู้สมัคร: คะแนนรวมเท่าเดิม ข้อที่ยังไม่ยืนยันลดลง 1 (KBS-171): ' + before + ' → ' + sum() + ' · ' + todo + ' → ' + left());
    assert((await server('apiReviewOpen', Staff.S.token, scoreId)).review.items[it.id], 'คะแนนที่ยืนยันต้องอยู่บนเซิร์ฟเวอร์');
    // กลับมาข้อเดิมจากแถบข้อ แล้วล้าง (เทสต์ถัดไปใช้ข้อที่ยังไม่ตรวจ)
    Score.goItem(i);
    assert($('.sc-chip[aria-current="step"]').getAttribute('data-goitem') === it.id && !$('#sc-ok'), 'ข้อที่ตรวจแล้วไม่มีปุ่มยืนยันซ้ำ');
    click('[data-clear]');
    await dialog(/ล้างคะแนนข้อ/, true);
    await waitFor(function () { return $('#sc-ok') && sum() === before; }, 'ล้างแล้วกลับเป็นยังไม่ตรวจ');
    await savedOk();
  });

  test('โหลดไฟล์ทั้งคำขอไว้เบื้องหลัง (KBS-143): ครั้งละ 2 ไฟล์ บอกจำนวนที่โหลดแล้ว · ไปข้ออื่นไฟล์ขึ้นโดยไม่เรียกเซิร์ฟเวอร์อีก', async function () {
    var w = watchReads(/\/api\/apiReviewFile$/);
    try {
      await reopen();
      assert(/^โหลดไฟล์แล้ว \d+\/\d+/.test(text('#sc-load')), 'หน้าใช้ได้ระหว่างโหลดไฟล์: ' + text('#sc-load'));
      var file = function (id) { return scoreOpen().files[id] || {}; };
      await waitFor(function () { return /^ไฟล์พร้อมดูครบ|ที่เหลือโหลดเมื่อไปถึงข้อนั้น/.test(text('#sc-load')) && !Object.keys(scoreOpen().files).some(function (k) { return file(k).state === 'loading'; }); }, 'โหลดไฟล์ทั้งคำขอ', 60000);
      assert(w.files > 2 && w.most === 2, 'พร้อมกัน 2 ไฟล์: ' + w.most + ' จาก ' + w.files);
      var had = w.files, all = /ครบ/.test(text('#sc-load')), seen = 0, items = Score.flat();
      for (var i = 0; i < items.length && seen < 5; i++) {
        var list = (items[i].it.files || []).reduce(function (a, s) { return a.concat(scoreOpen().data.files[s.key] || []); }, []);
        if (!list.length || file(list[0].id).state !== 'ok') continue;
        Score.goItem(i);
        await waitFor(function () { return $('#sc-pv a[href^="blob:"]'); }, 'ไฟล์ของข้อ ' + items[i].it.id, 5000);
        seen++;
      }
      assert(seen > 1 && (w.files === had || !all), 'ไม่โหลดซ้ำ: ' + had + ' → ' + w.files);
      noOverflow();
    } finally { w.stop(); }
  });

  test('แก้จากอีกหน้าจอพร้อมกัน: ไม่เขียนทับ แสดงคำเตือน โหลดข้อมูลล่าสุดได้', async function () {
    var d = scoreOpen().data;
    var other = Score.flat().filter(function (x) { return x.it.type === 'choice' && !x.it.adminCheck && !d.review.items[x.it.id]; });
    assert(other.length >= 2, 'ต้องมีข้อ choice ที่ยังไม่ตรวจ 2 ข้อ');
    var a = other[0].it, b = other[1].it;
    // อีกหน้าจอบันทึกข้อ b ไปก่อน
    var pick = function (it) { return it.options.filter(function (o) { return !o.disqualify; })[0].id; };
    await server('apiReviewSave', Staff.S.token, scoreId, { items: (function () { var o = {}; o[b.id] = { choice: pick(b) }; return o; })() }, d.review.updatedAt);
    await toItem(function (x) { return x.it.id === a.id; });
    click('[data-f="sc-' + a.id + ':' + pick(a) + '"]');
    await waitFor(function () { return $('.sc-conflict'); }, 'คำเตือนแก้ไขจากอีกหน้าจอ', 12000);
    assert(/อีกหน้าจอ/.test(text('#sc-save')), 'แถบสถานะต้องบอกว่ายังไม่บันทึก');
    assert($('#sc-score input').disabled, 'ช่องคะแนนต้องล็อกจนกว่าจะโหลดใหม่');
    click('#sc-reload');
    await dialog(/จะหายไป/, false);
    assert($('.sc-conflict'), 'ยกเลิกแล้วต้องยังไม่โหลดใหม่');
    click('#sc-reload');
    await dialog(/จะหายไป/, true);
    await waitFor(function () { return !$('.sc-conflict') && scoreOpen().data.review.items[b.id]; }, 'โหลดข้อมูลล่าสุด', 12000);
    assert(!scoreOpen().data.review.items[a.id], 'ค่าที่ชนต้องไม่ถูกบันทึก');
  });

  /** ให้คะแนนทุกข้อที่ยังไม่ตรวจของคำขอที่เปิดอยู่ (ผ่านทุกข้อ) */
  /** only = เลขข้อที่จะให้คะแนน (ไม่ใส่ = ทุกข้อที่ยังไม่ให้) */
  async function scoreRest(only) {
    var d = scoreOpen().data, items = {};
    d.criteria.sections.forEach(function (s) {
      s.items.forEach(function (it) {
        if (it.adminCheck || d.review.items[it.id] || only && only.indexOf(it.id) < 0) return; // ข้อประวัติคดีผู้ดูแลตรวจ (KBS-142)
        if (it.type === 'gate') items[it.id] = { pass: true };
        else if (it.type === 'checks') items[it.id] = { checks: it.options.map(function (o) { return o.id; }) };
        else if (it.type === 'level') items[it.id] = { level: it.levels[0].id, score: it.levels[0].hi };
        else items[it.id] = { choice: it.options.filter(function (o) { return !o.disqualify; })[0].id };
      });
    });
    if (Object.keys(items).length) await server('apiReviewSave', Staff.S.token, d.app.id, { items: items }, d.review.updatedAt);
  }

  test('ตรวจทานและส่ง: ยืนยันแล้วล็อก แก้ไม่ได้', async function () {
    var d = scoreOpen().data;
    await scoreRest();
    click('#sc-back');
    await waitFor(function () { return !Review.W.loading && $$('.r-item [data-open]').length === 3; }, 'กลับงานของฉัน', 12000);
    click($$('.r-item [data-open]').filter(function (b) { return b.getAttribute('data-open') === scoreId; })[0]);
    await scoreReady();
    click('[data-sec="review"]');
    await waitFor(function () { return $('#sc-submit'); }, 'หน้าตรวจทาน');
    var rows = $$('.sc-rv-tbl tbody tr');
    assert(rows.length === d.criteria.sections.length && rows.every(function (row, i) {
      if (d.criteria.sections[i].items.some(function (it) { return it.adminCheck; })) return /รอผู้ดูแลตรวจ/.test(row.innerText);
      var status = row.querySelector('.sc-complete');
      return status && status.querySelector('svg.icon[aria-hidden="true"]') && status.innerText.trim() === 'ครบ';
    }) && !/ยังขาด/.test(text('.sc-rv-tbl')), 'ต้องให้คะแนนครบทุกด้าน');
    assert(/ให้คะแนนครบทุกข้อแล้ว/.test(text('.sc-review')), 'ครบแล้วต้องไม่บอกว่ายังต้องให้คะแนน: ' + text('.sc-review .s-card-h'));
    // พิมพ์ความเห็นรวมแล้วส่งผลต่อทันที
    $('#sc-comment').value = 'ความเห็นรวมทดสอบ';
    $('#sc-comment').dispatchEvent(new Event('input', { bubbles: true }));
    await savedOk();
    assert($('#sc-save.just'), 'บันทึกความเห็นรวมแล้วเครื่องหมายถูกต้องขยายขึ้น (KBS-81)');
    click('#sc-submit');
    await waitFor(function () { return $('.sc-modal [data-m="1"]'); }, 'กล่องยืนยัน');
    assert($('.sc-modal').getAttribute('role') === 'dialog', 'กล่องยืนยันต้องเป็น dialog');
    click('.sc-modal [data-m="1"]');
    await null; // หน้าวาดใหม่ทันทีที่กดยืนยัน ตรวจเลย ไม่วนรอ: ถ้าเบราว์เซอร์หน่วงตัวจับเวลา คำตอบจะมาถึงก่อนแล้วมองไม่ทัน (KBS-82)
    assert(Score.P().busy && $('#sc-save.ok') && !$('#sc-save.just'), 'กดส่งผลแล้วเครื่องหมายถูกต้องไม่เล่นซ้ำ (KBS-81)');
    assert($('#sc-comment').disabled, 'ระหว่างส่งผลต้องพิมพ์เพิ่มไม่ได้ ข้อความจะหาย (KBS-95)');
    await waitFor(function () { return /ส่งผลแล้ว/.test(text('.sc-head')); }, 'ล็อกหลังส่ง', 12000);
    assert(!$('#sc-submit') && $('#sc-comment').disabled && $('#sc-comment').value === 'ความเห็นรวมทดสอบ', 'ส่งแล้วต้องแก้ไม่ได้ และความเห็นรวมต้องยังอยู่');
    assert(/^ผลคะแนนที่ส่งแล้ว\s+ส่งผลเมื่อ /.test(text('.sc-review .s-card-h')), 'ส่งแล้วหัวข้อต้องบอกว่าส่งผลเมื่อไร: ' + text('.sc-review .s-card-h'));
    var err = '';
    try { await server('apiReviewSave', Staff.S.token, scoreId, { comment: 'x' }, scoreOpen().data.review.updatedAt); } catch (e) { err = e.message; }
    assert(/ส่งผล|ล็อก/.test(err), 'เซิร์ฟเวอร์ต้องปฏิเสธการแก้หลังส่ง: ' + err);
    noOverflow();
  });

  test('ผู้ดูแลเปิดจาก "มอบหมายงาน" แก้คะแนนพร้อมเหตุผล เห็นคะแนนกรรมการเดิมเป็นสีเทา', async function () {
    await dev('clear-otp'); // ผู้ดูแลขอรหัสหลายครั้งในการรันเดียว — ไม่ให้ติดเพดาน 5 ครั้ง/ชั่วโมงในเทสต์ถัดไป
    await login('admin@example.com');
    await assignPage();
    click('[data-award="A"]');
    await waitFor(function () { return $('.r-tbl [data-open="' + scoreId + '"]'); }, 'ปุ่มเปิดคำขอที่มอบหมายแล้ว', 12000);
    var opener = $('.r-tbl [data-open="' + scoreId + '"]'), tones = [];
    opener.focus();
    Array.prototype.forEach.call(opener.closest('tr').children, function (c) { var t = getComputedStyle(c).backgroundColor; if (tones.indexOf(t) < 0) tones.push(t); });
    assert(tones.length === 1 && tones[0] !== 'rgba(0, 0, 0, 0)', 'แถวที่ชี้หรือโฟกัสต้องมีสีเดียวกันทุกช่อง รวมช่องแรก: ' + tones.join(' · '));
    click('.r-tbl [data-open="' + scoreId + '"]');
    await scoreReady();
    assert(/มอบหมายงาน/.test(text('#sc-back')), 'ปุ่มกลับต้องไปหน้ามอบหมายงาน');
    var d = scoreOpen().data;
    var it = await toItem(function (x) { return x.it.type === 'choice' && !x.it.adminCheck && x.it.options.filter(function (o) { return !o.disqualify; }).length > 1; }); // ข้อที่ผู้ดูแลตรวจไม่มีปุ่ม (KBS-142)
    var cur = d.review.items[it.id].choice;
    var to = it.options.filter(function (o) { return !o.disqualify && o.id !== cur; })[0].id;
    click('[data-f="sc-' + it.id + ':' + to + '"]');
    await waitFor(function () { return $('#sc-reason'); }, 'ช่องเหตุผลของผู้ดูแล');
    assert(/เหตุผล/.test(text('#sc-err')), 'ต้องบอกให้ใส่เหตุผล: ' + text('#sc-err'));
    type('#sc-note', 'ผู้ดูแลตรวจซ้ำ');
    type('#sc-reason', 'ตรวจเอกสารซ้ำตามมติที่ประชุม');
    $('#sc-reason').blur();
    await waitFor(function () { return $('.sc-orig'); }, 'คะแนนกรรมการเดิม', 12000);
    assert(/แก้โดยผู้ดูแล/.test(text('.sc-admin')), 'ต้องมีป้ายแก้โดยผู้ดูแล');
    assert(getComputedStyle($('.sc-orig')).color !== getComputedStyle($('.sc-now b')).color, 'คะแนนเดิมต้องเป็นสีต่างจากคะแนนปัจจุบัน');
    var st = await server('apiReviewOpen', Staff.S.token, scoreId);
    assert(st.review.items[it.id].choice === to && st.review.adminItems.indexOf(it.id) >= 0, 'ต้องบันทึกค่าที่ผู้ดูแลแก้');
    // แก้ความเห็นรวมแต่ยังไม่ใส่เหตุผล แล้วกดเมนูอื่น → ถามก่อน (KBS-95)
    Score.goItem(-1);
    type('#sc-comment', 'ผู้ดูแลพิมพ์เพิ่ม');
    click('[data-nav="manage"]');
    await dialog(/ความเห็นรวม[^]*ยังไม่ได้บันทึก/, false);
    assert(Staff.S.view === 'score' && $('#sc-comment').value === 'ผู้ดูแลพิมพ์เพิ่ม', 'ยกเลิกแล้วต้องอยู่หน้าเดิมและข้อความยังอยู่');
    type('#sc-comment', st.review.comment);
    noPersonal();
    noOverflow();
  });

  /* ---------------- ขอเอกสารเพิ่มเติม (KBS-50) ---------------- */
  var askId = '';
  function modalBtn(m) { return $('.sc-modal [data-m="' + m + '"]'); }

  test('ขอเอกสารเพิ่มเติม: เลือกข้อ ข้อความ กำหนดส่ง → ดูตัวอย่างอีเมล → ยืนยัน → รอเอกสารเพิ่ม', async function () {
    await dev('clear-otp');
    await login('reviewer@example.com');
    await waitFor(function () { return !Review.W.loading && $$('.r-item [data-open]').length === 3; }, 'งานของฉัน', 12000);
    var btn = $$('.r-item [data-open]').filter(function (b) { return b.getAttribute('data-open') !== scoreId; })[0];
    askId = btn.getAttribute('data-open');
    click(btn);
    await scoreReady();
    var it = await toItem(function (x) { return x.it.type === 'level'; });
    click('[data-ask]');
    await waitFor(function () { return $('.sc-modal #sc-ask-msg'); }, 'กล่องขอเอกสาร');
    assert($('.sc-modal').getAttribute('role') === 'dialog', 'ต้องเป็น dialog');
    var checked = $$('[name="sc-ask-item"]').filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    assert(JSON.stringify(checked) === JSON.stringify([it.id]), 'ข้อปัจจุบันต้องถูกเลือกไว้ให้: ' + checked);
    var last = scoreOpen().data.docReqLast;
    assert(last > scoreOpen().data.today && $('#sc-ask-due').value === last, 'กำหนดส่งเริ่มต้นเป็นวันสุดท้ายที่ผู้สมัครส่งเอกสารเพิ่มได้ (KBS-140): ' + $('#sc-ask-due').value + ' / ' + last);
    hintClear('#sc-ask-due-g');
    assert($$('#sc-ask-due-g select').length === 3 && $('#sc-ask-due-g [data-qadate="y"]').selectedOptions[0].text === String(Number(last.slice(0, 4)) + 543), 'กำหนดส่งเลือกเป็น วัน / เดือน / ปี พ.ศ. (KBS-98)');
    assert(!$('.sc-modal input[type="date"]'), 'ไม่มีช่องวันที่ของเบราว์เซอร์');
    click(modalBtn('1'));
    await waitFor(function () { return /ข้อความ/.test(text('#sc-m-err')); }, 'แจ้งให้พิมพ์ข้อความ');
    assert($('.sc-modal #sc-ask-msg'), 'ข้อมูลไม่ครบต้องไม่ปิดกล่อง');
    $('#sc-ask-msg').value = 'ขอภาพถ่ายพื้นที่บรรจุเพิ่มเติม';
    assert(!$('[name="sc-ask-item"][value="photos"]'), 'ประเภท A ขอภาพที่ข้อ 4.1 ไม่มีรายการภาพแยก (KBS-139)');
    click('[name="sc-ask-item"][value="4.1"]');
    click(modalBtn('1'));
    await waitFor(function () { return $('.sc-modal .sc-mail'); }, 'ตัวอย่างอีเมล', 12000);
    var mail = text('.sc-mail');
    assert(mail.indexOf(askId) >= 0 && mail.indexOf('ข้อ ' + it.id) >= 0 && /ขอภาพถ่ายพื้นที่บรรจุ/.test(mail), 'ตัวอย่างต้องมีเลขคำขอ ข้อ และข้อความ');
    assert(mail.indexOf('ข้อ 4.1') >= 0, 'ตัวอย่างต้องมีข้อ 4.1');
    assert(!/@|คะแนน/.test(mail), 'ตัวอย่างต้องไม่มีอีเมล/คะแนน');
    assert((await server('apiReviewOpen', Staff.S.token, askId)).docReqs.length === 0, 'ดูตัวอย่างต้องยังไม่บันทึก');
    // แก้ไข → กลับไปกล่องเดิมพร้อมค่าที่กรอก
    click(modalBtn('back'));
    await waitFor(function () { return $('.sc-modal #sc-ask-msg'); }, 'กลับไปแก้ไข');
    assert($('#sc-ask-msg').value === 'ขอภาพถ่ายพื้นที่บรรจุเพิ่มเติม', 'ค่าเดิมต้องยังอยู่');
    assert($('[name="sc-ask-item"][value="4.1"]').checked, 'ข้อที่เลือกไว้ต้องยังเลือกอยู่');
    click(modalBtn('1'));
    await waitFor(function () { return $('.sc-modal .sc-mail'); }, 'ตัวอย่างอีเมล', 12000);
    click(modalBtn('1'));
    await waitFor(function () { return $('.sc-ask') && !$('.sc-modal'); }, 'แถบรอเอกสาร', 12000);
    assert(/รอเอกสารเพิ่ม/.test(text('.sc-head')), 'หัวหน้าต้องมีป้ายรอเอกสารเพิ่ม');
    assert($('.sc-asked'), 'ข้อที่ขอต้องมีข้อความแจ้งในฝั่งหลักฐาน');
    assert(!$('[data-ask]'), 'ค้างได้ครั้งละ 1 — ปุ่มขอต้องหาย');
    var st = await server('apiReviewOpen', Staff.S.token, askId);
    assert(st.review.status === 'waiting' && st.docReqs.length === 1 && st.docReqs[0].items[0] === it.id, 'ต้องบันทึกการขอ');
    click('[data-sec="review"]');
    await waitFor(function () { return $('.sc-ask-list'); }, 'ประวัติการขอในหน้าตรวจทาน');
    assert(!$('#sc-submit') || $('#sc-submit').disabled, 'ระหว่างรอเอกสารส่งผลไม่ได้');
    // KBS-139: ภาพอยู่ในข้อ 4.1 — ช่องแยกรายผลิตภัณฑ์มีชื่อผลิตภัณฑ์กำกับ
    click('.sc-ask [data-goitem="4.1"]');
    await waitFor(function () { return $('.sc-slot'); }, 'ลิงก์ไปข้อ 4.1');
    var heads = $$('.sc-slot-h').map(function (h) { return h.innerText; });
    assert(heads.some(function (h) { return /ผลิตภัณฑ์ทั้งหมด/.test(h); }) && heads.some(function (h) { return /อันดับ 1 · /.test(h); }), 'ช่องภาพรวมและภาพรายผลิตภัณฑ์: ' + heads.join(' | '));
    assert(!$('.sc-photos'), 'ประเภท A ไม่มีส่วนภาพแยก');
    noPersonal();
    noOverflow();
    click('#sc-back');
    await waitFor(function () { return !Review.W.loading && $$('.r-item').length === 3; }, 'กลับงานของฉัน', 12000);
    var row = $$('.r-item').filter(function (r) { return r.innerText.indexOf(askId) >= 0; })[0];
    assert(/รอเอกสารเพิ่ม/.test(row.innerText), 'งานของฉันต้องขึ้นรอเอกสารเพิ่ม: ' + row.innerText);
  });

  test('ยกเลิกการขอเอกสาร: ต้องมีเหตุผล → กลับเป็นกำลังให้คะแนน ขอใหม่ได้', async function () {
    click($$('.r-item [data-open]').filter(function (b) { return b.getAttribute('data-open') === askId; })[0]);
    await scoreReady();
    await waitFor(function () { return $('#sc-ask-cancel'); }, 'ปุ่มยกเลิกการขอ');
    click('#sc-ask-cancel');
    await waitFor(function () { return $('.sc-modal #sc-m-why'); }, 'กล่องยกเลิก');
    click(modalBtn('1'));
    await waitFor(function () { return /เหตุผล/.test(text('#sc-m-err')); }, 'แจ้งให้ใส่เหตุผล');
    $('#sc-m-why').value = 'ผู้สมัครส่งเอกสารทางอื่นแล้ว';
    // ผู้สมัครกดส่งเอกสารกลับระหว่างที่กล่องเปิดอยู่ (เซิร์ฟเวอร์จริงทดสอบใน docreturn.test.mjs) → บอกสาเหตุ มีปุ่มโหลดใหม่ (KBS-79)
    failOnce('Error: ผู้สมัครส่งเอกสารเพิ่มแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนแก้ต่อ (ระบบไม่ได้บันทึกครั้งนี้)');
    click(modalBtn('1'));
    await waitFor(function () { return /^ผู้สมัครส่งเอกสารเพิ่มแล้ว/.test(text('#sc-m-err')); }, 'สาเหตุในกล่อง');
    assert($('#sc-m-why').value, 'กล่องต้องไม่ปิดเอง ข้อความที่พิมพ์ไว้ต้องยังอยู่');
    click(modalBtn('0'));
    await waitFor(function () { return /ผู้สมัครส่งเอกสารเพิ่มแล้ว/.test(text('.sc-conflict')); }, 'แถบให้โหลดข้อมูลล่าสุด');
    assert(document.activeElement && document.activeElement.id === 'sc-reload', 'โฟกัสต้องไปที่ปุ่มโหลดข้อมูลล่าสุด');
    assert(!$('#sc-ask-cancel'), 'ข้อมูลเก่าแล้วต้องยังยกเลิกการขอไม่ได้');
    click('#sc-reload');
    await waitFor(function () { return !$('.sc-conflict') && $('#sc-ask-cancel'); }, 'โหลดข้อมูลล่าสุด', 12000);
    click('#sc-ask-cancel');
    await waitFor(function () { return $('.sc-modal #sc-m-why'); }, 'กล่องยกเลิก');
    $('#sc-m-why').value = 'ผู้สมัครส่งเอกสารทางอื่นแล้ว';
    click(modalBtn('1'));
    await waitFor(function () { return !$('.sc-modal') && !$('.sc-ask'); }, 'ยกเลิกแล้ว', 12000);
    assert($('[data-ask]'), 'ขอใหม่ได้');
    var st = await server('apiReviewOpen', Staff.S.token, askId);
    assert(st.review.status === 'doing' && st.docReqs[0].status === 'cancel', 'สถานะต้องกลับเป็นกำลังให้คะแนน');
  });

  test('session หมดอายุขณะเปิดกล่องยืนยัน: กล่องปิดเอง ไม่ค้างทับหน้าเข้าสู่ระบบ (KBS-62)', async function () {
    click('[data-ask]');
    await waitFor(function () { return $('.sc-modal #sc-ask-msg'); }, 'กล่องขอเอกสาร');
    if (!$('[name="sc-ask-item"]:checked')) click('[name="sc-ask-item"]');
    $('#sc-ask-msg').value = 'ขอภาพถ่ายเพิ่มเติม';
    await dev('kill-sessions');
    clearToast();
    click(modalBtn('1'));
    await waitFor(function () { return $('#s-email'); }, 'กลับหน้าเข้าสู่ระบบ', 12000);
    await sleep(200);
    assert(!$('.sc-modal'), 'กล่องยังค้างทับหน้าเข้าสู่ระบบ: ' + text('.sc-modal'));
    assert(/^หมดเวลาเข้าระบบ/.test(toastText()), 'ต้องแจ้งหมดเวลาเข้าระบบ: ' + toastText());
    assert(document.activeElement && document.activeElement !== document.body, 'โฟกัสต้องไม่หลุดหลังกล่องปิด');
  });

  test('กดขอถอนตัวผิด: ผู้ดูแลมอบหมายคืนให้คนเดิมหลังยืนยัน ตารางเปลี่ยนทันที คะแนนเดิมยังอยู่ (KBS-79)', async function () {
    await dev('clear-otp');
    var openAsk = async function () {
      await login('reviewer@example.com');
      await waitFor(function () { return !Review.W.loading && $$('.r-item [data-open]').length === 3; }, 'งานของฉัน', 12000);
      click($$('.r-item [data-open]').filter(function (b) { return b.getAttribute('data-open') === askId; })[0]);
      await scoreReady();
    };
    await openAsk();
    var g = await toItem(function (x) { return x.it.type === 'gate'; });
    click('[data-f="sc-' + g.id + ':pass"]');
    await savedOk();
    click('#sc-wd');
    await waitFor(function () { return $('.sc-modal #sc-m-why'); }, 'กล่องขอถอนตัว');
    $('#sc-m-why').value = 'กดผิด';
    click(modalBtn('1'));
    await waitFor(function () { return /ขอถอนตัวแล้ว/.test(text('.sc-head')); }, 'ขอถอนตัว', 12000);
    click('[data-sec="review"]');
    await waitFor(function () { return $('.sc-review'); }, 'หน้าตรวจทาน');
    assert(/^คะแนนที่ให้ไว้ก่อนขอถอนตัว$/.test(text('.sc-review .s-card-h').trim()), 'หัวข้อหลังขอถอนตัว: ' + text('.sc-review .s-card-h'));

    await login('admin@example.com');
    await assignPage();
    await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการ', 12000);
    click('[data-award="A"]');
    $('#r-f-status').value = 'assigned';
    $('#r-f-status').dispatchEvent(new Event('change', { bubbles: true }));
    var row = function () { return assignRows().filter(function (r) { return r.querySelector('.r-id').textContent === askId; })[0]; };
    assert(/ขอถอนตัว/.test(row().innerText), 'ผู้ดูแลต้องเห็นว่าขอถอนตัว: ' + row().innerText);
    var give = async function () {
      var c = row().querySelector('[data-pick]');
      if (!c.checked) { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); }
      await waitFor(function () { return $('#r-rev'); }, 'แถบมอบหมาย');
      assert(/เคยขอถอนตัว/.test(revOption('reviewer@example.com').textContent), 'รายชื่อต้องบอกว่าใครเคยขอถอนตัว: ' + revOption('reviewer@example.com').textContent);
      $('#r-rev').value = 'reviewer@example.com';
      $('#r-rev').dispatchEvent(new Event('change', { bubbles: true }));
      click('#r-go');
    };
    await give();
    await dialog(new RegExp('ขอถอนตัว[\\s\\S]*' + askId + '[\\s\\S]*ส่วนได้เสีย'), false);
    assert(/ขอถอนตัว/.test(row().innerText) && !$('#r-go').disabled, 'ยกเลิกแล้วต้องไม่เปลี่ยน: ' + row().innerText);
    await dev('slow', { name: 'apiAssignList', ms: 1500 });
    await give();
    await dialog(/ทดสอบ กรรมการ[\s\S]*คะแนนที่ให้ไว้ยังอยู่/, true);
    await waitFor(function () { return /มอบหมายสำเร็จ 1 รายการ/.test(text('.r-result')); }, 'ผลการมอบหมาย', 12000);
    assert($('#r-reload').disabled && /กำลังให้คะแนน/.test(row().innerText), 'ตารางต้องเปลี่ยนทันที: ' + row().innerText);
    await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการใหม่', 12000);
    assert(/ทดสอบ กรรมการ/.test(row().innerText) && /กำลังให้คะแนน/.test(row().innerText), 'ได้งานคืน: ' + row().innerText);
    noOverflow();

    await openAsk();
    var d = scoreOpen().data;
    assert(d.canEdit && d.review.status === 'doing' && d.review.items[g.id].pass === true, 'กรรมการต้องทำต่อจากคะแนนเดิมได้: ' + JSON.stringify(d.review));
  });

  test('กรรมการไม่ใช้งานแล้ว: ตารางมอบหมายงานติดป้ายเฉพาะคำขอที่ยังไม่ส่งผล (KBS-82)', async function () {
    var email = 'reviewer@example.com', prev;
    var flagged = function () {
      return assignRows().filter(function (r) { return /ไม่ใช้งาน/.test(r.innerText); })
        .map(function (r) { return r.querySelector('.r-id').textContent; }).sort().join();
    };
    var reload = async function () {
      click('#r-reload');
      await waitFor(function () { return !$('#r-reload').disabled; }, 'โหลดรายการใหม่', 12000);
    };
    await dev('clear-otp');
    await login('admin@example.com');
    await assignPage();
    $('#r-f-status').value = 'assigned';
    $('#r-f-status').dispatchEvent(new Event('change', { bubbles: true }));
    var mine = Review.A.data.apps.filter(function (a) { return a.reviewer === email; });
    var open = mine.filter(function (a) { return a.status !== 'done'; }).map(function (a) { return a.id; }).sort().join();
    assert(open && mine.some(function (a) { return a.status === 'done'; }), 'ต้องมีทั้งคำขอที่ส่งผลแล้วและยังไม่ส่งผล');
    assert(!flagged(), 'กรรมการที่ใช้งานอยู่ต้องไม่มีป้าย: ' + flagged());
    prev = (await (await dev('staff-active', { email: email, active: 'FALSE' })).json()).prev;
    try {
      await reload();
      assert(flagged() === open, 'ปิดใช้งานแล้วต้องติดป้าย ' + open + ' เท่านั้น: ' + flagged());
      noOverflow();
    } finally {
      await dev('staff-active', { email: email, active: prev });
    }
    // ไม่ได้เป็นกรรมการแล้ว (เปลี่ยนบทบาทหรือลบแถว) ก็ทำต่อไม่ได้เหมือนกัน
    prev = (await (await dev('staff-role', { email: email, role: 'viewer' })).json()).prev;
    try {
      await reload();
      assert(flagged() === open, 'เปลี่ยนบทบาทแล้วต้องติดป้าย ' + open + ': ' + flagged());
    } finally {
      await dev('staff-role', { email: email, role: prev });
    }
    await reload();
    assert(!flagged(), 'คืนสิทธิ์แล้วป้ายต้องหายไป: ' + flagged());
  });

  test('ปลดล็อกผลคะแนน: บอกก่อนว่าเหตุผลส่งถึงกรรมการทางอีเมล · หน้าติดตามการให้คะแนนเห็นสถานะใหม่ทันที (KBS-80)', async function () {
    await dev('clear-otp');
    await login('admin@example.com');
    await progressPage();
    var done = Progress.P.data.apps.filter(function (a) { return a.st === 'done'; }).length;
    assert(done && kpi('ครบแล้ว') === nf(done), 'ต้องมีคำขอที่ส่งผลแล้ว: ' + kpi('ครบแล้ว'));
    await assignPage();
    await waitFor(function () { return $('.r-tbl [data-open="' + scoreId + '"]'); }, 'ปุ่มเปิดคำขอ', 12000);
    click('.r-tbl [data-open="' + scoreId + '"]');
    await scoreReady();
    click('[data-sec="review"]');
    click(await waitFor(function () { return $('#sc-unlock'); }, 'ปุ่มปลดล็อก'));
    await waitFor(function () { return $('.sc-modal #sc-m-why'); }, 'กล่องปลดล็อก');
    assert(/อีเมลแจ้งกรรมการ/.test(text('.sc-modal .sc-m-body')), 'ต้องบอกว่าเหตุผลส่งถึงกรรมการ: ' + text('.sc-modal .sc-m-body'));
    $('#sc-m-why').value = 'กรรมการขอแก้คะแนน';
    clearToast();
    click(modalBtn('1'));
    await waitFor(function () { return /ปลดล็อกแล้ว/.test(toastText()); }, 'ปลดล็อก', 12000);
    assert(/ส่งอีเมลแจ้งกรรมการแล้ว/.test(toastText()), 'ต้องบอกว่าส่งอีเมลแล้ว: ' + toastText());
    assert(/กำลังให้คะแนน/.test(text('.sc-head')), 'สถานะหลังปลดล็อก: ' + text('.sc-head'));
    click('[data-nav="progress"]');
    await waitFor(function () { return kpi('ครบแล้ว') === nf(done - 1); }, 'หน้าติดตามโหลดใหม่ทันที (ครบแล้ว ' + nf(done - 1) + ')', 12000);
  });

  /* ---------------- จัดการคำขอ (KBS-83) ---------------- */
  async function manageReady() {
    await waitFor(function () { return Staff.S.view === 'manage' && $('.m-tbl tbody tr') && !$('#m-reload').disabled; }, 'หน้าจัดการคำขอโหลด', 12000);
  }
  async function managePage() {
    click('[data-nav="manage"]');
    entering('จัดการคำขอ');
    await manageReady();
  }
  function manageRows() { return $$('.m-tbl tbody tr'); }
  function rowId(r) { return r.querySelector('.r-id').textContent; }
  function manageRow(id) { return manageRows().filter(function (r) { return rowId(r) === id; })[0]; }
  /** เลือกค่าใน select เหมือนผู้ใช้: โฟกัสอยู่ที่ช่องนั้นก่อนค่าเปลี่ยน */
  function pickValue(sel, v) { var el = $(sel); el.focus(); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }
  async function card(key) {
    if ($('[data-card="' + key + '"]').getAttribute('aria-pressed') !== 'true') click('[data-card="' + key + '"]');
    await waitFor(function () { return $('[data-card="' + key + '"][aria-pressed="true"]'); }, 'กรองการ์ด ' + key);
  }
  async function noCard() {
    var on = $('[data-card][aria-pressed="true"]');
    if (on) click(on);
    await waitFor(function () { return !$('[data-card][aria-pressed="true"]') && manageRows().length; }, 'เลิกกรองการ์ด');
  }
  async function reviewerBox(id) {
    click('[data-assign="' + id + '"]');
    await waitFor(function () { return $('.sc-modal #m-rev'); }, 'กล่องเลือกกรรมการ');
    assert(document.activeElement === $('#m-rev'), 'โฟกัสเริ่มที่รายชื่อกรรมการ');
  }
  async function assigned() {
    await waitFor(function () { return !$('.sc-modal') && $('.r-result') && !$('#m-reload').disabled; }, 'มอบหมายและโหลดรายการใหม่', 12000);
  }

  test('จัดการคำขอ: การ์ด ตัวกรอง ชื่อ เขตสุขภาพ คะแนน และลิงก์ Google Drive ตรงกับข้อมูล ไม่มีข้อมูลติดต่อ (KBS-83)', async function () {
    await dev('seed-reviews');
    await dev('clear-otp');
    await login('admin@example.com');
    await managePage();
    var d = await server('apiAssignList', Staff.S.token), byId = {};
    d.apps.forEach(function (a) { byId[a.id] = a; });
    var away = '';
    var group = function (a) {
      if (a.status === 'none' || a.status === 'done') return a.status;
      return a.status === 'withdraw' || a.reviewer === away ? 'again' : 'wait';
    };
    var cards = function () {
      [['none', 'ยังไม่มอบหมาย'], ['again', 'ต้องมอบหมายใหม่'], ['wait', 'รอผลคะแนน'], ['done', 'ส่งผลแล้ว']].forEach(function (c) {
        var n = d.apps.filter(function (a) { return group(a) === c[0]; }).length;
        assert(n > 0 && kpi(c[1]) === nf(n), c[1] + ' ' + kpi(c[1]) + ' ≠ ' + n);
      });
    };
    cards();
    noContact();
    noOverflow();
    var res = { pass: 'ผ่านเกณฑ์', fail: 'ไม่ผ่านเกณฑ์', notQualified: 'ไม่ผ่านคุณสมบัติ', casePending: 'รอตรวจประวัติคดี' };
    await card('done');
    manageRows().forEach(function (r) {
      var a = byId[rowId(r)], t = r.innerText;
      assert(a.status === 'done', rowId(r) + ' ยังไม่ส่งผล');
      [a.name, a.productName, a.province, 'เขต ' + a.region].forEach(function (v) { assert(v && t.indexOf(v) >= 0, a.id + ' ไม่มี ' + v + ': ' + t); });
      assert(r.querySelector('.m-score b').textContent === Staff.fmt.d1(a.score), a.id + ' คะแนน ' + r.querySelector('.m-score').innerText + ' ≠ ' + a.score);
      assert(r.querySelector('.m-score').innerText.trim().slice(-res[a.result].length) === res[a.result], a.id + ' ผล ' + r.querySelector('.m-score').innerText);
      var link = r.querySelector('a[href]');
      assert(link.href === 'https://drive.google.com/drive/folders/' + a.folder && link.target === '_blank' && /noopener/.test(link.rel), a.id + ' ลิงก์ Drive: ' + link.outerHTML);
    });
    await noCard();
    var root = (await server('apiDriveRoot', Staff.S.token)).id;
    await waitFor(function () { return $('#m-root a'); }, 'ปุ่มโฟลเดอร์รวม');
    assert(root && $('#m-root a').href === 'https://drive.google.com/drive/folders/' + root, 'โฟลเดอร์รวม: ' + $('#m-root a').href);
    var one = d.apps[0];
    pickValue('#m-f-region', String(one.region));
    await waitFor(function () { return manageRows().length && manageRows().every(function (r) { return byId[rowId(r)].region === one.region; }); }, 'กรองเขตสุขภาพ');
    assert(document.activeElement.id === 'm-f-region', 'กรองแล้วโฟกัสต้องอยู่ที่เดิม');
    type('#m-f-q', one.name);
    await waitFor(function () { return manageRows().length && manageRows().every(function (r) { return r.innerText.indexOf(one.name) >= 0; }); }, 'ค้นหาด้วยชื่อ');
    click('#m-clear');
    await waitFor(function () { return manageRows().length > 1 && !$('#m-clear'); }, 'ล้างตัวกรอง');
    // กรรมการไม่ใช้งานแล้ว: งานที่ยังไม่ส่งผลของคนนั้นย้ายไปการ์ด "ต้องมอบหมายใหม่"
    var prev = (await (await dev('staff-active', { email: 'reviewer2@example.com', active: 'FALSE' })).json()).prev;
    try {
      away = 'reviewer2@example.com';
      click('#m-reload');
      await manageReady();
      cards();
      await card('again');
      assert(manageRows().every(function (r) { return /ไม่ใช้งาน|ขอถอนตัว/.test(r.innerText); }), 'ทุกแถวต้องบอกว่าทำไมต้องมอบหมายใหม่');
    } finally {
      await dev('staff-active', { email: 'reviewer2@example.com', active: prev });
    }
    await noCard();
    click('#m-reload');
    await manageReady();
  });

  test('จัดการคำขอ: ผู้ดูแลมอบหมายให้ตัวเอง แล้วให้คะแนนใน "งานของฉัน" ได้เหมือนกรรมการ (KBS-83)', async function () {
    await card('none');
    var id = rowId(manageRows()[0]);
    assert(!manageRow(id).querySelector('[data-score]'), 'ยังไม่มอบหมายต้องไม่มีปุ่มคะแนน');
    await reviewerBox(id);
    assert(!$('#sc-m-why'), 'ยังไม่มีใครให้คะแนน ต้องไม่ถามเหตุผล');
    hintClear('#m-rev');
    click(modalBtn('1'));
    await waitFor(function () { return /เลือก/.test(text('#sc-m-err')); }, 'แจ้งให้เลือกกรรมการ');
    assert(document.activeElement === $('#m-rev') && $('#m-rev').getAttribute('aria-invalid') === 'true', 'โฟกัสไปช่องที่ขาด');
    pickValue('#m-rev', 'admin@example.com');
    assert($('#m-note').textContent, 'เลือกตัวเองต้องมีคำอธิบาย');
    hintClear('#m-rev');
    click(modalBtn('1'));
    await assigned();
    assert(text('.r-result').indexOf(id) >= 0 && /ทดสอบ ผู้ดูแล/.test(text('.r-result')) && /ส่งอีเมลแจ้ง/.test(text('.r-result')), 'ผลการมอบหมาย: ' + text('.r-result'));
    await noCard();
    assert(/ทดสอบ ผู้ดูแล/.test(manageRow(id).innerText) && /ยังไม่เริ่ม/.test(manageRow(id).innerText), 'ตารางต้องเปลี่ยน: ' + manageRow(id).innerText);

    click('[data-nav="mywork"]');
    await waitFor(function () { return !Review.W.loading && $$('.r-item').length === 1; }, 'งานของฉันของผู้ดูแล', 12000);
    workCards();
    click('.r-item [data-open]');
    await scoreReady();
    assert(scoreOpen().data.role === 'reviewer' && $('#sc-wd'), 'ผู้ดูแลที่ได้รับมอบหมายต้องทำงานแบบกรรมการ');
    var g = await toItem(function (x) { return x.it.type === 'gate'; });
    click('[data-f="sc-' + g.id + ':pass"]');
    assert(!$('#sc-reason'), 'งานของตัวเองต้องไม่ถามเหตุผลที่ผู้ดูแลแก้');
    await savedOk();
    await managePage();
    assert(/กำลังให้คะแนน/.test(manageRow(id).innerText) && /ตรวจแล้ว 1\//.test(manageRow(id).innerText), 'ความคืบหน้าในตาราง: ' + manageRow(id).innerText);
    assert(/^ให้คะแนน$/.test(manageRow(id).querySelector('[data-score]').innerText.trim()), 'ปุ่มของงานตัวเอง: ' + manageRow(id).querySelector('[data-score]').innerText);
    click('[data-score="' + id + '"]');
    await scoreReady();
    assert(/จัดการคำขอ/.test(text('#sc-back')) && /จัดการคำขอ/.test(text('.breadcrumbs')) && /จัดการคำขอ/.test(text('.s-nav [aria-current]')), 'ต้องกลับหน้าจัดการคำขอได้');
    // KBS-171: กดส่งทั้งที่ยังมีข้อไม่ได้ยืนยัน · ข้อที่ยืนยันตามผู้สมัครไม่ได้ (คะแนนเป็นช่วง ไม่ได้ตอบ) ต้องให้เองก่อน
    var manual = Score.unconfirmed().manual;
    if (manual.length) {
      click('[data-sec="review"]');
      click(await waitFor(function () { return $('#sc-submit'); }, 'หน้าตรวจทาน'));
      await waitFor(function () { return new RegExp('ยังมี ' + manual.length + ' ข้อที่ต้องให้คะแนนเอง: ข้อ ' + manual[0]).test(toastText()) && Score.flat()[Score.P().idx].it.id === manual[0] && !$('.sc-modal'); }, 'บอกข้อที่ต้องให้คะแนนเองและพาไปข้อแรก: ' + toastText());
      clearToast();
    }
    await scoreRest(manual);
    click('#sc-back');
    await manageReady();
    assert(document.activeElement.getAttribute('data-score') === id, 'กลับมาแล้วต้องอยู่ที่แถวเดิม');
    // ส่งผลแล้วกลับเป็นผู้ดูแล: แก้ต่อได้ แต่ต้องใส่เหตุผลเหมือนแก้งานของคนอื่น
    click('[data-score="' + id + '"]');
    await scoreReady();
    click('[data-sec="review"]');
    var auto = Score.unconfirmed(), had = Object.keys(scoreOpen().data.review.items).length, sumBefore = text('#sc-total');
    assert(auto.auto.length > 0 && !auto.manual.length && /ยังขาด/.test(text('.sc-rv-tbl')), 'ต้องเหลือเฉพาะข้อที่ยืนยันตามผู้สมัครได้: ' + JSON.stringify(auto));
    click(await waitFor(function () { return $('#sc-submit'); }, 'หน้าตรวจทาน'));
    var ask = new RegExp('มีข้อที่ยังไม่ได้ตรวจสอบ ' + auto.auto.length + ' ข้อ[\\s\\S]*จะยืนยันคะแนนตามที่ผู้สมัครกรอกมาในข้อที่เหลือใช่หรือไม่');
    // KBS-180: กล่องบอกว่าแต่ละข้อจะบันทึกเป็นอะไร ไม่ใช่แค่เลขข้อ
    await waitFor(function () { return $('.sc-modal .sc-confirm-list'); }, 'รายการในกล่องยืนยัน');
    var lis = $$('.sc-modal .sc-confirm-list li');
    assert(lis.length === auto.auto.length && lis.every(function (li, i) { return li.textContent.indexOf('ข้อ ' + auto.auto[i] + ' ') === 0 && /ผ่าน|คะแนน/.test(li.textContent); }), 'กล่องต้องบอกว่าแต่ละข้อจะบันทึกเป็นอะไร: ' + text('.sc-confirm-list'));
    await dialog(ask, false);
    assert(Object.keys((await server('apiReviewOpen', Staff.S.token, id)).review.items).length === had, 'ตอบยกเลิก: ต้องไม่บันทึกอะไร');
    click('#sc-submit');
    await dialog(ask, true);
    // ตอบใช่: บันทึกข้อที่เหลือตามผู้สมัคร แล้วถามยืนยันส่งผลตามปกติ
    await waitFor(function () { return modalBtn('1') && /ยืนยันส่งผลคะแนน/.test(text('.sc-modal')); }, 'กล่องยืนยันส่งผลหลังยืนยันตามผู้สมัคร', 12000);
    var open = await server('apiReviewOpen', Staff.S.token, id);
    // ค่าที่บันทึกต้องตรงกับคำตอบของผู้สมัครจริง — เทียบกับคำตอบในใบสมัครโดยตรง ไม่ใช้ผลของ Score.unconfirmed() เป็นตัวตัดสิน (KBS-182)
    var sortedIds = function (x) { return JSON.stringify((x || []).slice().sort()); };
    var wrong = auto.auto.filter(function (k) {
      var it = Score.flat().filter(function (x) { return x.it.id === k; })[0].it, v = open.review.items[k] || {}, s = open.self[k] || {}, a = open.answers[k] || {};
      if (it.type === 'gate') return !(v.pass === true && s.ok);
      if (it.type === 'checks') return sortedIds(v.checks) !== sortedIds((a.checks || []).filter(function (c) { return it.options.some(function (o) { return o.id === c; }); }));
      if (it.type === 'level') return !(s.below ? v.level === 'below' : v.level === s.choice && v.score === s.lo && s.lo === s.hi);
      return v.choice !== (it.type === 'choice' ? a.choice : s.choice);
    });
    assert(!wrong.length, 'ข้อที่ยืนยันรวดเดียวต้องบันทึกค่าเดียวกับที่ผู้สมัครเลือก ข้อที่ไม่ตรง: ' + wrong.join(', '));
    assert(open.summary.complete && auto.auto.every(function (k) { return open.review.items[k]; }) && open.review.status !== 'done', 'ข้อที่เหลือต้องบันทึกเป็นคะแนนของกรรมการ ยังไม่ส่งผลจนกว่าจะยืนยัน');
    assert(text('#sc-total') === sumBefore && !/ยังขาด/.test(text('.sc-rv-tbl')), 'ยืนยันตามผู้สมัครแล้วคะแนนรวมต้องเท่าเดิม: ' + sumBefore + ' → ' + text('#sc-total'));
    click(modalBtn('1'));
    await waitFor(function () { return /ส่งผลแล้ว/.test(text('.sc-head')); }, 'ส่งผล', 12000);
    assert(scoreOpen().data.role === 'admin' && $('#sc-unlock') && /ผู้ดูแลแก้คะแนนได้ ต้องใส่เหตุผล/.test(text('.sc-review')), 'ส่งผลแล้วต้องกลับเป็นผู้ดูแล: ' + text('.sc-review .s-card-h'));
    click('#sc-back');
    await manageReady();
    assert(/ส่งผลแล้ว/.test(manageRow(id).innerText) && /^แก้คะแนน$/.test(manageRow(id).querySelector('[data-score]').innerText.trim()), 'แถวหลังส่งผล: ' + manageRow(id).innerText);
  });

  test('จัดการคำขอ: แก้คะแนนจากปุ่มในแถว · เปลี่ยนกรรมการหลังส่งผลแล้วต้องใส่เหตุผล คนใหม่เริ่มใหม่ (KBS-83)', async function () {
    await card('done');
    var a = Review.A.data.apps.filter(function (x) { return x.status === 'done' && x.result !== 'notQualified' && x.reviewer !== 'reviewer3@example.com' && x.region >= 7 && x.region <= 13 && manageRow(x.id); })[0]; // reviewer3 ดูแลเขต 7–13 (seed-reviews.mjs)
    assert(a, 'ต้องมีคำขอที่ส่งผลแล้วในเขต 7–13 ให้ทดสอบเปลี่ยนเป็น reviewer3');
    assert(/^แก้คะแนน$/.test(manageRow(a.id).querySelector('[data-score]').innerText.trim()), 'ปุ่มแก้คะแนน');
    click('[data-score="' + a.id + '"]');
    await scoreReady();
    assert(scoreOpen().data.role === 'admin' && scoreOpen().data.canEdit, 'ผู้ดูแลต้องแก้คะแนนได้');
    var it = await toItem(function (x) { return x.it.type === 'choice' && !x.it.adminCheck && x.it.options.filter(function (o) { return !o.disqualify; }).length > 1; }); // ข้อที่ผู้ดูแลตรวจไม่มีปุ่ม (KBS-142)
    var cur = scoreOpen().data.review.items[it.id].choice;
    click('[data-f="sc-' + it.id + ':' + it.options.filter(function (o) { return !o.disqualify && o.id !== cur; })[0].id + '"]');
    await waitFor(function () { return $('#sc-reason'); }, 'ช่องเหตุผลของผู้ดูแล');
    type('#sc-reason', 'ตรวจซ้ำ');
    $('#sc-reason').blur();
    await savedOk();
    click('#sc-back');
    await manageReady();
    var now = (await server('apiAssignList', Staff.S.token)).apps.filter(function (x) { return x.id === a.id; })[0];
    assert(manageRow(a.id).querySelector('.m-score b').textContent === Staff.fmt.d1(now.score), 'คะแนนหลังแก้: ' + manageRow(a.id).innerText + ' ≠ ' + now.score);

    click('[data-assign="' + a.id + '"]');
    await dialog(/ส่งผลแล้ว[\s\S]*ให้คะแนนใหม่/, false);
    assert(/ส่งผลแล้ว/.test(manageRow(a.id).innerText), 'ยกเลิกแล้วต้องไม่เปลี่ยน');
    await reviewerBox(a.id);
    pickValue('#m-rev', 'reviewer3@example.com');
    click(modalBtn('1'));
    await waitFor(function () { return /เหตุผล/.test(text('#sc-m-err')); }, 'แจ้งให้ใส่เหตุผล');
    $('#sc-m-why').value = 'ทดสอบ มติที่ประชุมให้ประเมินใหม่';
    click(modalBtn('1'));
    await assigned();
    await noCard();
    var t = manageRow(a.id).innerText;
    assert(/ทดสอบ กรรมการ สาม/.test(t) && /ยังไม่เริ่ม/.test(t) && !manageRow(a.id).querySelector('.m-score b'), 'คนใหม่ต้องเริ่มให้คะแนนใหม่: ' + t);

    // คนที่ขอถอนตัวไว้: เตือนในกล่องก่อนยืนยัน
    await card('again');
    var w = Review.A.data.apps.filter(function (x) { return x.status === 'withdraw'; })[0];
    assert(/^ดูคะแนน$/.test(manageRow(w.id).querySelector('[data-score]').innerText.trim()), 'ขอถอนตัวแล้วดูได้อย่างเดียว');
    await reviewerBox(w.id);
    assert(!text('#m-note').trim(), 'ยังไม่เลือกต้องไม่มีคำเตือน');
    pickValue('#m-rev', w.reviewer);
    assert(/ขอถอนตัว[\s\S]*ส่วนได้เสีย/.test(text('#m-note')), 'ต้องเตือนว่าคนนี้ขอถอนตัวไว้: ' + text('#m-note'));
    click(modalBtn('1'));
    await assigned();
    await noCard();
    assert(!/ขอถอนตัว/.test(manageRow(w.id).innerText), 'ได้งานคืนแล้ว: ' + manageRow(w.id).innerText);
    noContact();
    noOverflow();
  });

  test('KBS-163 จัดการคำขอ: เปิดให้ผู้สมัครแก้ไข ต้องใส่เหตุผล · คำขอย้ายไปแถบ "รอส่งใหม่" · ส่งผลแล้วไม่มีปุ่ม', async function () {
    await noCard();
    await card('done');
    assert(manageRows().length && !$('.m-tbl [data-reopen]'), 'คำขอที่ส่งผลคะแนนแล้วต้องไม่มีปุ่มเปิดให้แก้ไข');
    await card('none');
    var id = rowId(manageRows()[manageRows().length - 1]);
    var btn = manageRow(id).querySelector('[data-reopen]');
    assert(btn && /^เปิดให้แก้ไข$/.test(btn.innerText.trim()) && /คำขอ /.test(btn.getAttribute('aria-label')), 'ปุ่มเปิดให้แก้ไขท้ายแถว');
    // ยกเลิก: ไม่เปลี่ยนอะไร
    click(btn);
    await dialog(/เปิดให้ผู้สมัครแก้ไขคำขอ[\s\S]*ใบสมัครกลับเป็นร่าง[\s\S]*ส่งอีเมลแจ้งผู้สมัคร/, false);
    assert(manageRow(id) && !$('.m-reopened'), 'ยกเลิกแล้วคำขอยังอยู่ในรายการ');
    // ไม่ใส่เหตุผล: กล่องไม่ปิด
    click('[data-reopen="' + id + '"]');
    await waitFor(function () { return $('.sc-modal #sc-m-why'); }, 'กล่องเปิดให้แก้ไข');
    assert($('.sc-modal').contains(document.activeElement), 'โฟกัสอยู่ในกล่อง');
    click(modalBtn('1'));
    await waitFor(function () { return /กรุณาใส่เหตุผลที่เปิดให้แก้ไข/.test(text('#sc-m-err')) && $('#sc-m-why').getAttribute('aria-invalid') === 'true'; }, 'แจ้งให้ใส่เหตุผล');
    $('#sc-m-why').value = 'ทดสอบ ผู้สมัครแจ้งว่าแนบไฟล์ผิด';
    click(modalBtn('1'));
    await assigned();
    assert(new RegExp('เปิดให้ผู้สมัครแก้ไขคำขอ ' + id + ' แล้ว').test(text('.r-result')) && /ส่งอีเมลแจ้งผู้สมัครแล้ว/.test(text('.r-result')), 'ผลลัพธ์: ' + text('.r-result'));
    await noCard();
    assert(!manageRow(id), 'คำขอออกจากตารางคำขอที่ส่งแล้ว');
    var box = $('.m-reopened');
    assert(box && box.getAttribute('role') === 'note' && /รอส่งใหม่ 1 คำขอ/.test(box.innerText) && box.innerText.indexOf(id) >= 0 && /ยังไม่นับว่าส่งแล้ว/.test(box.innerText), 'แถบรอส่งใหม่: ' + (box && box.innerText));
    var d = await server('apiAssignList', Staff.S.token);
    assert(d.reopened.length === 1 && d.reopened[0].id === id && !d.apps.some(function (x) { return x.id === id; }), 'เซิร์ฟเวอร์: คำขออยู่ในรายการรอส่งใหม่');
    noContact();
    noOverflow();
  });

  /* ---------------- ติดตามการให้คะแนน (KBS-30) ---------------- */
  async function progressPage() {
    click('[data-nav="progress"]');
    await waitFor(function () { return Progress.P.data && !Progress.P.loading && ($('#p-kpis') || $('#main .s-empty')); }, 'หน้าติดตามการให้คะแนนโหลด', 15000);
  }
  function noContact() {
    var main = text('#main');
    assert(main.indexOf('@') < 0, 'พบอีเมลบนหน้า');
    assert(!/0800\d{6}/.test(main), 'พบเบอร์โทรบนหน้า');
    assert(!/ทดสอบ (ประธาน|ผู้ประสาน)|หมู่ \d/.test(main), 'พบชื่อบุคคลหรือที่อยู่ของผู้สมัครบนหน้า');
  }
  function cardErrors() { return $$('#main .s-error').map(function (e) { return e.textContent; }); }

  test('ขอภาพประกอบใหม่ (B): ภาพอยู่นอกข้อเกณฑ์ ขอแยกได้ · ดูภาพในหน้าตรวจทาน (KBS-111, KBS-139)', async function () {
    await dev('clear-otp');
    await login('admin@example.com');
    var b = (await server('apiAssignList', Staff.S.token)).apps.filter(function (a) { return a.award === 'B' && !a.reviewer; })[0];
    assert(b, 'ต้องมีคำขอ B ที่ยังไม่มอบหมาย');
    await server('apiAssign', Staff.S.token, [{ id: b.id, from: '' }], 'reviewer@example.com', '');
    await login('reviewer@example.com');
    await waitFor(function () { return $('.r-item [data-open="' + b.id + '"]'); }, 'งาน B', 12000);
    click('.r-item [data-open="' + b.id + '"]');
    await scoreReady();
    click('[data-ask]');
    await waitFor(function () { return $('.sc-modal #sc-ask-msg'); }, 'กล่องขอเอกสาร');
    $$('[name="sc-ask-item"]').forEach(function (x) { if (x.checked) x.click(); });
    click('[name="sc-ask-item"][value="photos"]');
    $('#sc-ask-msg').value = 'ขอภาพป้ายชื่อใหม่';
    click(modalBtn('1'));
    await waitFor(function () { return $('.sc-modal .sc-mail'); }, 'ตัวอย่างอีเมล', 12000);
    var mail = text('.sc-mail');
    assert(/- ภาพประกอบการนำเสนอ/.test(mail) && !/photos/.test(mail), 'ตัวอย่างต้องเรียกชื่อภาพประกอบ ไม่ใช่รหัส');
    click(modalBtn('1'));
    await waitFor(function () { return $('.sc-ask') && !$('.sc-modal'); }, 'แถบรอเอกสาร', 12000);
    click('.sc-ask [data-goitem="photos"]');
    await waitFor(function () { return document.activeElement && document.activeElement.id === 'sc-photos-h'; }, 'ลิงก์ไปที่ภาพประกอบ');
    var heads = $$('.sc-photos .sc-slot-h').map(function (h) { return h.innerText; });
    assert(heads.length >= 5 && /โลโก้/.test(heads[0]) && /ขอภาพใหม่แล้ว/.test(text('.sc-photos')), 'โลโก้ ภาพรวม ภาพรายผลิตภัณฑ์ ป้าย มุมกว้าง: ' + heads.join(' | '));
    assert(!/photos/.test(text('#main')), 'ไม่แสดงรหัส photos บนจอ');
    var pv = $('.sc-photos [data-pv]');
    assert(pv, 'คำขอในข้อมูลจำลองต้องมีภาพประกอบให้เปิดดู');
    click(pv);
    await waitFor(function () { return $('.sc-photos .sc-pv-img'); }, 'ตัวอย่างภาพ', 12000);
    click('.sc-photos [data-pv-close]');
    await waitFor(function () { return !$('.sc-photos .sc-pv'); }, 'ปิดตัวอย่างภาพ');
    noPersonal();
    noOverflow();
  });

  part('progress');
  test('ติดตามการให้คะแนน (ผู้ดูแล): ตัวเลขตรงกับเซิร์ฟเวอร์ ครบทุกการ์ด ไม่มีข้อมูลติดต่อผู้สมัคร', async function () {
    await dev('seed-reviews');
    await login('admin@example.com');
    await progressPage();
    var d = await server('apiProgressDashboard', Staff.S.token, {});
    var n = function (st) { return d.apps.filter(function (a) { return a.st === st; }).length; };
    assert(kpi('ส่งแล้ว') === nf(d.apps.length), 'ส่งแล้ว ' + kpi('ส่งแล้ว') + ' ≠ ' + d.apps.length);
    assert(kpi('ครบแล้ว') === nf(n('done')), 'ครบแล้ว ' + kpi('ครบแล้ว') + ' ≠ ' + n('done'));
    assert(kpi('มอบหมายแล้ว') === nf(d.apps.length - n('none')) + '/' + nf(d.apps.length), 'มอบหมายแล้ว ' + kpi('มอบหมายแล้ว'));
    assert(n('done') > 5 && d.apps.some(function (a) { return a.doc; }), 'ข้อมูลจำลองต้องมีผลคะแนนและการขอเอกสาร');
    ['rev', 'aw', 'doc', 'near', 'self', 'cut', 'rank', 'items', 'act'].forEach(function (c) { assert($('#card-' + c), 'ไม่พบการ์ด ' + c); });
    // KBS-103: ตารางคะแนนรายข้อ = คำขอที่ส่งผลแล้วของประเภทที่เลือก · ผลรวมรายข้อเท่าคะแนนรวม · ปุ่มเปิดในตารางอันดับ
    var aw = (/คะแนนรายข้อ · (\w)/.exec(text('#card-items h2')) || [])[1];
    var cols = d.items[aw], doneAw = d.apps.filter(function (a) { return a.award === aw && a.st === 'done' && a.it; });
    assert(aw && cols.length && doneAw.length, 'ต้องมีคำขอที่ส่งผลแล้วในการ์ดรายข้อ');
    var rowsI = $$('#card-items tbody tr:not(.p-group)');
    assert(rowsI.length === doneAw.length, 'แถวรายข้อ ' + rowsI.length + ' ≠ ' + doneAw.length);
    assert(rowsI.every(function (r) { return r.querySelectorAll('td.n').length === cols.length + 2; }), 'ทุกแถวมีครบทุกข้อ + อันดับ + รวม');
    doneAw.forEach(function (a) { var t = a.it.reduce(function (s, v) { return s + (v || 0); }, 0); assert(Math.abs(t - a.total) < 0.05, a.id + ' รายข้อรวม ' + t + ' ≠ ' + a.total); });
    assert($('#card-items tfoot .p-avg') && $$('#card-items thead abbr').length === cols.length, 'หัวข้อและแถวเฉลี่ย');
    assert($$('#card-rank [data-open]').length >= 1 && $$('#card-items [data-open]').length === doneAw.length, 'ต้องมีปุ่มเปิดในตารางอันดับและรายข้อ');
    assert(!cardErrors().length, 'การ์ดแสดงผิดพลาด: ' + cardErrors().join(' | '));
    assert($('#ch-dumb svg circle'), 'ต้องวาดกราฟประเมินตนเองเทียบกรรมการ');
    assert($$('#card-rev tbody tr').length >= 2, 'ตารางรายกรรมการ');
    assert(/ยังไม่กำหนดวันส่งผล/.test(text('#p-kpis')), 'ยังไม่ตั้ง reviewDueDate ต้องบอกว่ายังไม่กำหนด');
    assert(/ผลเบื้องต้น/.test(text('.s-head')), 'ต้องติดป้ายผลเบื้องต้น');
    noContact();
    noOverflow();
  });

  test('ติดตามการให้คะแนน: กรองประเภท B / แท็บเอกสารเลยกำหนด / เปิดคำขอแล้วกลับมาหน้าเดิม', async function () {
    var d = Progress.P.data;
    click('[data-f-award="B"]');
    await waitFor(function () { return $('[data-f-award="B"][aria-pressed="true"]'); }, 'กรองประเภท B');
    var b = d.apps.filter(function (a) { return a.award === 'B'; });
    assert(kpi('ส่งแล้ว') === nf(b.length), 'ส่งแล้ว (B) ' + kpi('ส่งแล้ว') + ' ≠ ' + b.length);
    assert(/ผลเบื้องต้น · B/.test(text('#card-rank h2')), 'ผลเบื้องต้นต้องเป็นของประเภท B');
    assert(/คะแนนรายข้อ · B/.test(text('#card-items h2')), 'คะแนนรายข้อต้องเป็นของประเภท B');
    assert(/เส้นรางวัล 80/.test(text('#card-rank')), 'เส้นรางวัล B = 80');
    click('[data-clear]');
    await waitFor(function () { return $('[data-f-award="all"][aria-pressed="true"]'); }, 'ล้างตัวกรอง');
    // ผลวิเคราะห์: กดประเภทที่ยังไม่มีผลคะแนน → ปุ่มเปลี่ยนตาม และบอกว่ายังไม่มี (KBS-79)
    var none = null;
    Object.keys(d.apps.reduce(function (o, a) { if (a.province) o[a.province] = 1; return o; }, {})).some(function (pv) {
      var have = function (aw) { return d.apps.some(function (a) { return a.province === pv && a.award === aw && a.st === 'done'; }); };
      var empty = ['A', 'B', 'P', 'E'].filter(function (aw) { return !have(aw); });
      if (empty.length && empty.length < 4) none = { province: pv, award: empty[0] };
      return none;
    });
    assert(none, 'ข้อมูลจำลองต้องมีจังหวัดที่บางประเภทยังไม่มีผล');
    $('#p-f-province').value = none.province;
    $('#p-f-province').dispatchEvent(new Event('change', { bubbles: true }));
    click('[data-aw="' + none.award + '"]');
    assert($('[data-aw="' + none.award + '"]').getAttribute('aria-pressed') === 'true', 'ปุ่มประเภท ' + none.award + ' ต้องถูกเลือก');
    assert(/ยังไม่มีคำขอประเภทนี้ที่ส่งผลคะแนน/.test(text('#card-rank')), 'ต้องบอกว่ายังไม่มีผล: ' + text('#card-rank'));
    click('[data-clear]');
    await waitFor(function () { return $('#p-f-province').value === 'all'; }, 'ล้างตัวกรอง');
    click('[data-doctab="overdue"]');
    await waitFor(function () { return $('[data-doctab="overdue"][aria-pressed="true"]'); }, 'แท็บเลยกำหนด');
    var rows = $$('#card-doc tbody tr');
    assert(rows.length && rows.every(function (r) { return /เลยกำหนด/.test(r.innerText); }), 'ทุกแถวต้องเลยกำหนด');
    var id = rows[0].querySelector('[data-open]').getAttribute('data-open');
    click(rows[0].querySelector('[data-open]'));
    await scoreReady();
    assert(/ติดตามการให้คะแนน/.test(text('#sc-back')), 'ปุ่มกลับต้องพากลับหน้าติดตาม: ' + text('#sc-back'));
    assert(text('.sc-head').indexOf(id) >= 0, 'ต้องเปิดคำขอ ' + id);
    click('#sc-back');
    await waitFor(function () { return $('#p-kpis'); }, 'กลับหน้าติดตาม', 12000);
  });

  test('ส่งออกผล: ยืนยันก่อน → เขียนแท็บใน Sheet ตามตัวกรอง (ผู้ดูแลเท่านั้น)', async function () {
    click('[data-f-award="A"]');
    await waitFor(function () { return $('[data-f-award="A"][aria-pressed="true"]'); }, 'กรองประเภท A');
    var nA = Progress.P.data.apps.filter(function (a) { return a.award === 'A'; }).length;
    click('#p-export');
    await waitFor(function () { return $('#p-exp-go'); }, 'กล่องยืนยันส่งออก');
    assert(text('.p-exp').indexOf('ส่งออก ' + nf(nA) + ' คำขอ') >= 0, 'ต้องบอกจำนวนที่จะส่งออก: ' + text('.p-exp'));
    assert(/ไม่มีอีเมล เบอร์โทร หรือที่อยู่/.test(text('.p-exp')), 'ต้องบอกว่าไม่มีข้อมูลติดต่อ');
    click('#p-exp-go');
    await waitFor(function () { return /ส่งออกแล้ว/.test(text('.p-exp')); }, 'ส่งออกเสร็จ', 15000);
    assert(text('.p-exp').indexOf('ส่งออกแล้ว ' + nf(nA) + ' คำขอ') >= 0, 'จำนวนที่ส่งออก: ' + text('.p-exp'));
    // รีเฟรชอัตโนมัติระหว่างส่งออก: ผลการส่งออกต้องยังขึ้น ไม่ค้างที่ "กำลังส่งออก…" (KBS-95)
    click('#p-exp-x');
    click('#p-export');
    await waitFor(function () { return $('#p-exp-go'); }, 'กล่องยืนยันส่งออกอีกครั้ง');
    click('#p-exp-go');
    Staff.S.writes++;
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(function () { return /ส่งออกแล้ว/.test(text('.p-exp')); }, 'ส่งออกเสร็จหลังรีเฟรชอัตโนมัติ', 15000);
    var a = $('.p-exp a');
    assert(a && /#gid=/.test(a.href) && a.target === '_blank', 'ต้องมีลิงก์เปิดแท็บใน Sheet');
    click('#p-exp-x');
    click('[data-f-award="all"]');
    noOverflow();
  });

  async function statsPage() {
    click('[data-nav="stats"]');
    entering('สถิติรายข้อ');
    await waitFor(function () { return Stats.T.data && !Stats.T.loading && $('.t-tbl'); }, 'หน้าสถิติรายข้อโหลด', 15000);
  }
  function statCells(id) { return $$('tr[data-id="' + id + '"] > td').map(function (c) { return c.innerText.replace(/\s+/g, ' ').trim(); }); }
  /** คำนวณจากข้อมูลของเซิร์ฟเวอร์อีกทาง ไม่ใช้ statItem_: เฉลี่ยของข้อลำดับ i จากคำขอที่กรรมการให้คะแนนข้อนั้น */
  function statMeans(rows, i) {
    var v = rows.map(function (r) { return r.v[i]; }).filter(function (x) { return x[3] !== null; });
    var mean = function (f) { return v.reduce(function (s, x) { return s + f(x); }, 0) / v.length; };
    return { n: v.length, self: mean(function (x) { return (x[0] + x[1]) / 2; }), rv: mean(function (x) { return x[3]; }), v: v };
  }

  test('สถิติรายข้อ (ผู้ดูแล): ทุกข้อตรงกับคำขอที่ส่งผลแล้ว กดดูตัวเลือกได้ กรองตามเขตสุขภาพและผลิตภัณฑ์ได้ (KBS-84)', async function () {
    await statsPage();
    var d = await server('apiItemStats', Staff.S.token), d1 = Staff.fmt.d1;
    var aw = ['A', 'B', 'P', 'E'].filter(function (a) { return d.rows.some(function (r) { return r.award === a && r.done; }); })[0];
    assert($$('[data-award][aria-pressed="true"]').length === 1 && $('[data-award="' + aw + '"][aria-pressed="true"]'), 'ต้องเริ่มที่ประเภทแรกที่มีผลคะแนน (' + aw + ')');
    $('[data-award="B"]').focus();
    click('[data-award="B"]');
    assert(document.activeElement === $('[data-award="B"]'), 'กดประเภทรางวัลแล้วโฟกัสต้องอยู่ที่ปุ่มเดิม');
    var done = d.rows.filter(function (r) { return r.award === 'B' && r.done; }), all = d.rows.filter(function (r) { return r.award === 'B'; });
    assert(done.length > 3 && kpi('คำขอที่นับ') === nf(done.length) + '/' + nf(all.length), 'คำขอที่นับ ' + kpi('คำขอที่นับ') + ' ≠ ' + done.length + '/' + all.length);
    // ครบทุกข้อของเกณฑ์ และคะแนนเฉลี่ยของทุกข้อตรงกับที่คำนวณเอง
    var i = 0, sum = { self: 0, rv: 0 }, scored = 0, pick = null;
    d.awards.B.forEach(function (sec) {
      sec.items.forEach(function (it) {
        var m = statMeans(done, i++), c = statCells(it.id);
        assert(c.length, 'ไม่พบข้อ ' + it.id);
        if (it.type === 'gate') { assert(c[1].indexOf(nf(Math.round(m.rv * m.n)) + '/' + nf(m.n)) === 0, 'ข้อ ' + it.id + ' ' + c.join(' | ')); return; }
        var want = [d1(m.self) + ' ' + Math.round(m.self / it.max * 100) + '%', d1(m.rv) + ' ' + Math.round(m.rv / it.max * 100) + '%', Staff.fmt.signed(m.rv - m.self)];
        assert(c.slice(0, 3).join('|') === want.join('|'), 'ข้อ ' + it.id + ' แสดง ' + c.join('|') + ' ต้องเป็น ' + want.join('|'));
        sum.self += m.self; sum.rv += m.rv; scored++;
        if (!pick && it.type !== 'checks') pick = { it: it, m: m };
      });
    });
    var foot = $$('.t-tbl tfoot td').map(function (c) { return c.innerText.trim().split(/\s+/)[0]; });
    assert(foot[0] === d1(sum.self) && foot[1] === d1(sum.rv), 'รวมทุกข้อ ' + foot.join('|') + ' ต้องเป็น ' + d1(sum.self) + '|' + d1(sum.rv));
    assert($$('.t-item').length === scored, 'จำนวนข้อที่กดดูได้ ' + $$('.t-item').length + ' ≠ ' + scored);
    // กดชื่อข้อ → ตัวเลือกของข้อนั้นเท่านั้น จำนวนที่เลือกรวมกับที่ไม่ได้ตอบ = จำนวนคำขอที่นับ
    var opts = function () { return $('tr.t-opts[data-of="' + pick.it.id + '"]'); };
    assert(opts().hidden, 'ตัวเลือกต้องพับอยู่ก่อน');
    click('[data-item="' + pick.it.id + '"]');
    assert(!opts().hidden && $$('tr.t-opts:not([hidden])').length === 1 && $('[data-item="' + pick.it.id + '"]').getAttribute('aria-expanded') === 'true', 'ต้องกางเฉพาะข้อที่กด');
    var nums = Array.prototype.map.call(opts().querySelectorAll('.t-pick > tbody > tr'), function (r) { return [1, 2].map(function (k) { return Number(r.cells[k].innerText.trim().split(/\s+/)[0]); }); });
    [0, 1].forEach(function (k) {
      var t = nums.reduce(function (s, x) { return s + x[k]; }, 0);
      assert(t === pick.m.n, (k ? 'กรรมการ' : 'ผู้สมัคร') + 'เลือกรวม ' + t + ' ≠ ' + pick.m.n);
    });
    click('#t-all');
    assert($$('tr.t-opts:not([hidden])').length === scored && /ซ่อน/.test(text('#t-all')), 'แสดงตัวเลือกทุกข้อ');
    click('#t-all');
    assert(!$$('tr.t-opts:not([hidden])').length, 'ซ่อนตัวเลือกทุกข้อ');
    // จอแคบแต่ละข้อเป็นการ์ด: ข้อที่ชี้หรือโฟกัสอยู่ต้องมีสีเต็มการ์ด ไม่ใช่เป็นช่อง ๆ (เจอบน iPhone จำลอง)
    var card = $('#card-items'), btn = $('[data-item="' + pick.it.id + '"]'), clear = 'rgba(0, 0, 0, 0)', bg = function (e) { return getComputedStyle(e).backgroundColor; };
    card.style.width = '340px';
    btn.focus();
    var tint = bg(btn.closest('tr')), cells = Array.prototype.map.call(btn.closest('tr').children, bg);
    card.style.width = '';
    assert(tint !== clear && cells.every(function (c) { return c === clear; }), 'จอแคบ: สีของข้อที่เลือก ' + tint + ' · ช่อง ' + cells.join(' '));
    // เขตสุขภาพ
    var region = String(done.filter(function (r) { return r.region; })[0].region);
    pickValue('#t-f-region', region);
    var inR = done.filter(function (r) { return String(r.region) === region; });
    assert(kpi('คำขอที่นับ').split('/')[0] === nf(inR.length), 'เขต ' + region + ': ' + kpi('คำขอที่นับ') + ' ≠ ' + inR.length);
    assert(document.activeElement === $('#t-f-region'), 'เลือกเขตแล้วโฟกัสต้องอยู่ที่ช่องเดิม');
    pickValue('#t-f-region', 'all');
    var product = done[0].product, inP = done.filter(function (r) { return r.product === product; });
    pickValue('#t-f-product', product);
    assert(inP.length < done.length && kpi('คำขอที่นับ').split('/')[0] === nf(inP.length), 'ผลิตภัณฑ์ ' + product + ': ' + kpi('คำขอที่นับ') + ' ≠ ' + inP.length);
    pickValue('#t-f-product', 'all');
    // ดูเฉพาะที่ผู้สมัครประเมิน: นับคำขอที่ยังไม่ส่งผลด้วย ไม่มีคอลัมน์กรรมการ ประเภทรางวัลไม่เปลี่ยน
    pickValue('#t-f-all', 'all');
    assert($('[data-award="B"][aria-pressed="true"]') && kpi('คำขอที่นับ') === nf(all.length) + '/' + nf(all.length), 'ทุกคำขอ: ' + kpi('คำขอที่นับ'));
    assert(!/กรรมการ/.test(text('#card-items thead')), 'ต้องไม่มีคอลัมน์กรรมการ');
    noOverflow();
    pickValue('#t-f-all', 'done');
    assert(!cardErrors().length, 'การ์ดแสดงผิดพลาด: ' + cardErrors().join(' | '));
    noContact();
    noOverflow();
  });

  test('สถิติรายข้อ: ยืนยันก่อนส่งออกเป็นแท็บใน Sheet · โหลดใหม่แล้วโฟกัสไม่หลุด (KBS-84)', async function () {
    var n = Stats.T.data.rows.filter(function (r) { return r.done; }).length;
    click('#t-export');
    assert(document.activeElement === $('#p-exp-go'), 'โฟกัสต้องไปที่ปุ่มยืนยัน');
    assert(text('.p-exp').indexOf(nf(n) + ' คำขอที่ส่งผลแล้ว') >= 0 && /แท็บ "สถิติรายข้อ 2570".*เขียนทับ/.test(text('.p-exp')) && /แยกแท็บตามปี/.test(text('.p-exp')), 'ข้อความก่อนส่งออก: ' + text('.p-exp'));
    click('#p-exp-x');
    assert(!$('.p-exp') && document.activeElement === $('#t-export'), 'ยกเลิกแล้วโฟกัสกลับปุ่มส่งออก');
    failOnce('NetworkError: Connection failure due to HTTP 0');
    click('#t-export');
    click('#p-exp-go');
    await waitFor(function () { return $('.p-exp[role="alert"]'); }, 'แจ้งว่าส่งออกไม่สำเร็จ');
    assert(/ส่งออกไม่สำเร็จ/.test(text('.p-exp')) && !/NetworkError/.test(text('.p-exp')), 'ข้อความผิดพลาด: ' + text('.p-exp'));
    click('#p-exp-x');
    click('#t-export');
    click('#p-exp-go');
    await waitFor(function () { return /ส่งออกแล้ว/.test(text('.p-exp')); }, 'ส่งออกเสร็จ', 15000);
    assert(text('.p-exp').indexOf('ส่งออกแล้ว ' + nf(n) + ' คำขอ') >= 0 && /"สถิติรายข้อ 2570"/.test(text('.p-exp')), 'ผลการส่งออก: ' + text('.p-exp'));
    var a = $('.p-exp a');
    assert(a && /#gid=/.test(a.href) && a.target === '_blank' && document.activeElement === a, 'ต้องมีลิงก์เปิดแท็บใน Sheet และโฟกัสอยู่ที่ลิงก์');
    click('#p-exp-x');
    $('#t-reload').focus();
    click('#t-reload');
    await waitFor(function () { return !Stats.T.loading && document.activeElement === $('#t-reload'); }, 'โฟกัสกลับปุ่มโหลดใหม่');
    noOverflow();
  });

  test('ผู้บริหารเห็นภาพรวมและผลเบื้องต้น ไม่เห็นรายกรรมการ/ความเคลื่อนไหว/ปุ่มเปิดคำขอ/ส่งออก', async function () {
    await login('viewer@example.com');
    await dashboard();
    await progressPage();
    assert($('#p-kpis') && $('#card-rank') && $('#card-self'), 'ต้องเห็นตัวเลขและผลเบื้องต้น');
    ['rev', 'act', 'near'].forEach(function (c) { assert(!$('#card-' + c), 'ผู้บริหารต้องไม่เห็นการ์ด ' + c); });
    assert(!$('[data-open]') && !$('#p-export'), 'ผู้บริหารต้องไม่มีปุ่มเปิดคำขอ/ส่งออก');
    assert(!/ทดสอบ กรรมการ/.test(text('#main')), 'ผู้บริหารต้องไม่เห็นชื่อกรรมการ');
    var pending = Progress.P.data.apps.filter(function (a) { return a.st !== 'done'; });
    assert(pending.length && pending.every(function (a) { return !('id' in a) && !('self' in a) && !('name' in a); }),
      'คำขอที่ยังไม่เสร็จสิ้นต้องไม่มีเลขคำขอ/ชื่อ/คะแนนประเมินตนเองส่งมาที่หน้าเว็บ (D9)');
    assert(!cardErrors().length, 'การ์ดแสดงผิดพลาด: ' + cardErrors().join(' | '));
    var err = '';
    try { await server('apiProgressExport', Staff.S.token, {}); } catch (e) { err = e.message; }
    assert(/ไม่มีสิทธิ์/.test(err), 'เซิร์ฟเวอร์ต้องปฏิเสธการส่งออก: ' + err);
    noContact();
    noOverflow();
  });

  test('สถิติรายข้อ (ผู้บริหาร): ดูได้อย่างเดียว ไม่ได้รับคะแนนของคำขอที่ยังไม่ส่งผล (KBS-84)', async function () {
    await statsPage();
    assert($('#card-items') && $('#card-weak') && $('#t-print'), 'ต้องเห็นตารางและพิมพ์ได้');
    assert(!$('#t-export') && !$('#t-f-all'), 'ผู้บริหารต้องไม่มีปุ่มส่งออกและตัวเลือกดูคำขอที่ยังไม่ส่งผล');
    var open = Stats.T.data.rows.filter(function (r) { return !r.done; });
    assert(open.length && open.every(function (r) { return !('v' in r); }), 'คำขอที่ยังไม่ส่งผลต้องไม่มีคะแนนส่งมาที่หน้าเว็บ');
    assert(Stats.T.data.rows.every(function (r) { return !('id' in r) && !('name' in r) && !('province' in r); }), 'ต้องไม่มีเลขคำขอ ชื่อ หรือจังหวัด');
    var err = '';
    try { await server('apiItemStatsExport', Staff.S.token, {}); } catch (e) { err = e.message; }
    assert(/ไม่มีสิทธิ์/.test(err), 'เซิร์ฟเวอร์ต้องปฏิเสธการส่งออก: ' + err);
    assert(!cardErrors().length, 'การ์ดแสดงผิดพลาด: ' + cardErrors().join(' | '));
    noContact();
    noOverflow();
  });

  /** เปิดเมนูนำเสนอ แล้วเลือกประเภทแรกที่มีคำขอส่งผลแล้ว */
  async function presentPage() {
    click('[data-nav="present"]');
    // ครั้งแรกยังไม่มีประเภทที่เลือก (KBS-143) · กลับมาอีกครั้งจำประเภทเดิม
    await waitFor(function () { return $('#main [data-award]') && (!Present.P.award || Present.P.data || Present.P.error); }, 'หน้านำเสนอโหลด', 15000);
    var codes = ['A', 'B', 'P', 'E'];
    for (var c = 0; c < codes.length && !$('[data-pick]'); c++) {
      click('[data-award="' + codes[c] + '"]');
      await waitFor(function () { return Present.P.data && Present.P.award === codes[c]; }, 'รายชื่อประเภท ' + codes[c], 15000);
    }
  }
  function presentKey(k) { document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); }

  test('นำเสนอคณะกรรมการ (KBS-105, ผู้บริหาร): เลือก 20 อันดับแรก → สไลด์เต็มจอ ลูกศรเปลี่ยนสไลด์ ภาพประกอบ คะแนนรายข้อ ความเห็น · ซูมเอกสาร · Esc ออกแล้วโฟกัสกลับ', async function () {
    await presentPage();
    var apps = Present.P.data.apps;
    assert(apps.length, 'ต้องมีคำขอที่ส่งผลแล้วอย่างน้อย 1 ประเภท');
    // มีอันดับ → รอตรวจประวัติคดี (KBS-142) → ไม่ผ่านคุณสมบัติ (KBS-138)
    var out = function (a) { return a.result === 'notQualified' ? 2 : a.result === 'casePending' ? 1 : 0; }, ranked = apps.filter(function (a) { return !out(a); });
    assert(apps.every(function (a, i) { var b = apps[i - 1]; return !i || (out(a) === out(b) ? b.total >= a.total : out(a) > out(b)); }), 'เรียงคะแนนมากไปน้อย รอตรวจและไม่ผ่านคุณสมบัติอยู่ท้าย');
    var want = Math.min(20, ranked.length);
    assert($$('[data-pick]:checked').length === want && text('#pr-count') === String(want), 'ค่าเริ่มต้นเลือก ' + want + ' อันดับแรก');
    if (ranked.length > 1) {
      click('[data-pick="' + apps[1].id + '"]');
      assert(text('#pr-count') === String(want - 1) && /เริ่มนำเสนอ/.test(text('#pr-start')), 'ยกเลิกเลือกแล้วจำนวนลด');
    }
    var n = $$('[data-pick]:checked').length;
    click('#pr-start');
    await waitFor(function () { return $('#pr-deck'); }, 'เปิดโหมดนำเสนอ');
    assert($('#pr-deck').getAttribute('role') === 'dialog' && $('#app').inert, 'สไลด์เป็น dialog และหน้าข้างหลังกดไม่ได้');
    var key = presentKey;
    var ready = function () { return !Present.P.deck.loading && !$('#pr-slide [aria-busy]'); };
    var toStep = async function (i) { var s = $('#pr-step'); s.value = String(i); s.dispatchEvent(new Event('change')); await waitFor(ready, 'ไฟล์ของลำดับที่ ' + i, 20000); };
    await waitFor(function () { return $$('.pr-toc [data-jump]').length === n; }, 'อ่านคะแนนล่าสุดแล้วขึ้นรายชื่อ', 15000);
    key('ArrowRight');
    await waitFor(function () { return $('.pr-sum .pr-total') && $$('.pr-fig img').length === 3; }, 'สไลด์ภาพรวมพร้อมภาพประกอบ 3 ภาพ', 20000);
    assert(text('.pr-name') === (apps[0].name || 'ไม่ระบุ') && text('.pr-total').indexOf(Staff.fmt.d1(apps[0].total)) === 0, 'ชื่อและคะแนนรวมของอันดับ 1');
    assert(/เส้นรางวัล/.test(text('.pr-line')) && $$('.pr-score .s-bar').length > 0, 'เส้นได้รางวัลและคะแนนรายด้าน');
    // KBS-120: ประวัติก่อน แล้วทุกข้อตามลำดับเกณฑ์
    var steps = Present.P.det[Present.P.deck.apps[0].id].steps, first = steps.findIndex(function (s) { return s.kind === 'item'; });
    assert(steps[1].kind === 'hist' && first === 2 && steps[2].x.id === steps[2].sec.items[0].id, 'ประวัติมาก่อนข้อแรก');
    key('ArrowRight');
    await waitFor(function () { return ready() && $('.pr-k-hist .pr-doc'); }, 'สไลด์ประวัติความเป็นมา', 20000);
    key('ArrowDown');
    await waitFor(function () { return ready() && $('.pr-panel'); }, 'สไลด์ข้อแรก', 20000);
    assert(text('.pr-no') === steps[2].x.id, 'ข้อแรก: ' + text('.pr-no'));
    // PDF ต้องวาดเองในกรอบของ Google (KBS-62) — หา PDF ในรายแรกแล้วตรวจว่ามีตัวหนังสือบน canvas
    var pdfAt = steps.findIndex(function (s) { return s.kind === 'item' && s.files.some(function (f) { return /\.pdf$/.test(f.name); }); });
    assert(pdfAt > 0, 'ข้อมูลจำลองต้องมี PDF ในรายแรก');
    await toStep(pdfAt);
    for (var h = 0; h < 12 && !$('#pr-slide canvas'); h++) { key('ArrowRight'); await waitFor(ready, 'หน้าถัดไป', 20000); }
    await waitFor(function () {
      var cv = $('#pr-slide canvas');
      if (!cv || !cv.width) return false;
      var px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (var i = 0; i < px.length; i += 4) if (px[i + 3] === 255 && px[i] < 80) return true;
      return false;
    }, 'หน้า PDF แสดงบนสไลด์', 20000);
    // KBS-134: หน้าละ 1 ชิ้น · ซูมแล้ววาดใหม่และเลื่อนดูได้ · ผู้บริหารปรับคะแนนไม่ได้
    assert($$('#pr-slide .pr-doc').length === 1, 'แสดงเอกสารหน้าละ 1 ชิ้น');
    assert(!$('#pr-adj'), 'ผู้บริหารต้องไม่มีปุ่มปรับคะแนน');
    var pan = $('#pr-slide .pr-pan'), cv = $('#pr-slide canvas'), wide = cv.width;
    assert(text('#pr-slide .pr-zoom-n') === '100%' && pan.scrollWidth <= pan.clientWidth && pan.scrollHeight <= pan.clientHeight, 'เริ่มที่พอดีจอ ไม่มีแถบเลื่อน');
    click('#pr-slide [data-zact="in"]'); key('+'); key('+');
    assert(text('#pr-slide .pr-zoom-n') === '200%' && pan.scrollHeight > pan.clientHeight * 1.5 && pan.scrollTop > 0, 'ซูม 200% แล้วเลื่อนดูได้');
    await waitFor(function () { return cv.width > wide * 1.5; }, 'วาดหน้า PDF ใหม่ให้คมที่ 200%', 10000);
    key('0');
    assert(text('#pr-slide .pr-zoom-n') === '100%' && pan.scrollHeight <= pan.clientHeight, 'กลับมาพอดีจอ');
    click('#pr-slide [data-zoom]');
    await waitFor(function () { return !$('#pr-view').hidden && $('#pr-view-b canvas') && $('#pr-view-b canvas').width > 0; }, 'ขยายหน้า PDF', 10000);
    key('Escape');
    assert($('#pr-view').hidden && $('#pr-deck'), 'Esc ปิดเฉพาะกรอบขยาย');
    click('#pr-slide [data-zoom]');
    var full = $('#pr-view-b canvas').getBoundingClientRect().width;
    click('#pr-view [data-zact="in"]');
    assert(text('#pr-view .pr-zoom-n') === '125%' && Math.abs($('#pr-view-b canvas').getBoundingClientRect().width / full - 1.25) < .02, 'ซูมในกรอบขยาย');
    key('Escape');
    await toStep(steps.length - 2);
    assert(/ประเมินตนเอง/.test(text('.pr-items thead')) && /คะแนน/.test(text('.pr-items thead')) && $('.pr-items tbody tr'), 'สรุปคะแนนทุกข้อ');
    key('ArrowRight');
    await waitFor(function () { return $('.pr-talk'); }, 'สไลด์ความเห็นกรรมการ');
    assert(/ความเห็นของกรรมการ/.test(text('.pr-talk')) && /ประเด็นพิจารณา/.test(text('.pr-talk')), 'หัวข้อความเห็นและประเด็น');
    key('ArrowLeft');
    await waitFor(function () { return $('.pr-items'); }, 'ย้อนกลับด้วยลูกศรซ้าย');
    key('End');
    var lastId = Present.P.deck.apps[n - 1].id;
    await waitFor(function () { return Present.P.deck.n === n - 1 && Present.P.det[lastId] && Present.P.det[lastId].state === 'ok'; }, 'รายสุดท้ายโหลดเสร็จ', 15000);
    key('End');
    await waitFor(function () { return $('.pr-talk') && $('#pr-next').disabled && !$('#pr-prev').disabled; }, 'สไลด์สุดท้ายปุ่มถัดไปกดไม่ได้');
    key('Home');
    await waitFor(function () { return $('.pr-cover') && $$('.pr-toc [data-jump]').length === n; }, 'หน้าแรกมีรายชื่อครบ');
    noContact();
    assert(!/@example\.com/.test(text('#pr-deck')), 'ไม่มีอีเมลกรรมการบนสไลด์');
    key('Escape');
    await waitFor(function () { return !$('#pr-deck'); }, 'Esc ออกจากโหมดนำเสนอ');
    assert(!$('#app').inert && document.activeElement === $('#pr-start'), 'ออกแล้วโฟกัสกลับปุ่มเริ่มนำเสนอ');
    var err = '';
    try { await server('apiPresentList', 'bad', 'A'); } catch (e) { err = e.message; }
    assert(/หมดเวลาเข้าระบบ/.test(err), 'ไม่มี token เปิดไม่ได้: ' + err);
    noOverflow();
  });

  test('สไลด์ภาพรวมของรางวัล B เห็นภาพครบ 4 กรอบ (KBS-202)', async function () {
    await presentPage();
    var was = Present.P.award;
    click('[data-award="B"]');
    await waitFor(function () { return Present.P.award === 'B' && Present.P.data && $('[data-pick]'); }, 'รายชื่อประเภท B', 15000);
    click('#pr-start');
    await waitFor(function () { var D = Present.P.deck; return D && !D.loading && $('.pr-toc [data-jump]'); }, 'เปิดโหมดนำเสนอ', 15000);
    presentKey('ArrowRight');
    await waitFor(function () { return $$('.pr-fig').length === 4 && !$('#pr-slide [aria-busy]'); }, 'ภาพประกอบ 4 กรอบ', 20000);
    var size = $$('.pr-fig .pr-zoom').map(function (z) { var r = z.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
    assert(size.length === 4 && size.every(function (s) { return s[0] > 80 && s[1] > 60; }), 'ทุกกรอบต้องเห็นภาพ: ' + JSON.stringify(size));
    presentKey('Escape');
    await waitFor(function () { return !$('#pr-deck'); }, 'ออกจากโหมดนำเสนอ');
    if (was !== 'B') { click('[data-award="' + was + '"]'); await waitFor(function () { return Present.P.award === was && Present.P.data; }, 'กลับประเภทเดิม', 15000); }
  });

  test('ผู้ดูแลปรับคะแนนบนสไลด์ (KBS-134): ต้องมีเหตุผล · ยังไม่บันทึกไปข้ออื่นไม่ได้ · บันทึกแล้วคะแนนเปลี่ยนทันที · ปรับกลับค่าเดิม', async function () {
    await login('admin@example.com');
    await presentPage();
    click('#pr-start');
    await waitFor(function () { var D = Present.P.deck, x = D && !D.loading && Present.P.det[D.apps[0].id]; return x && x.state === 'ok'; }, 'รายแรกโหลดเสร็จ', 20000);
    presentKey('ArrowRight');
    var a = Present.P.deck.apps[0], before = a.total, x = Present.P.det[a.id];
    var at = x.steps.findIndex(function (s) { return s.kind === 'item' && s.x.type === 'level' && s.x.rv > 0; });
    assert(at > 0, 'รายแรกต้องมีข้อแบบระดับที่ได้คะแนน');
    var id = x.steps[at].x.id, was = x.steps[at].x.edit.v, sel = $('#pr-step');
    sel.value = String(at); sel.dispatchEvent(new Event('change'));
    var put = async function (level, score, why) {
      click('#pr-adj');
      click('#pr-edit [data-f="level:' + level + '"]');
      if ($('#pr-edit [data-f="score:' + score + '"]')) click('#pr-edit [data-f="score:' + score + '"]');
      if (why) type('#pr-why', why);
      click('#pr-save');
    };
    await put('below', 0, '');
    assert(/เหตุผล/.test(text('#pr-err')), 'ต้องใส่เหตุผล: ' + text('#pr-err'));
    $('#pr-slide').focus();
    presentKey('ArrowDown'); presentKey('End');
    assert(text('.pr-no') === id && /ยังไม่ได้บันทึก/.test(text('#pr-err')), 'ฟอร์มที่ยังไม่บันทึกต้องไม่หาย');
    type('#pr-why', 'ทดสอบปรับคะแนนบนสไลด์');
    click('#pr-save');
    await waitFor(function () { return !$('#pr-edit') && $('.pr-saved'); }, 'บันทึกคะแนน', 15000);
    assert(Math.abs(before - was.score - a.total) < .05 && text('.pr-pt').indexOf('0.0') === 0, 'คะแนนรวม ' + before + ' → ' + a.total);
    await put(was.level, was.score, 'ปรับกลับค่าเดิม');
    await waitFor(function () { return !$('#pr-edit') && $('.pr-saved'); }, 'บันทึกค่าเดิม', 15000);
    assert(a.total === before, 'กลับเป็น ' + before + ' ได้ ' + a.total);
    presentKey('Escape');
    await waitFor(function () { return !$('#pr-deck'); }, 'ออกจากโหมดนำเสนอ');
  });

  test('โหลดไฟล์ทั้งประเภทไว้ล่วงหน้า (KBS-143): เปิดเมนูยังไม่โหลด · เลือกประเภทแล้วโหลดเอง ไม่เกิน 6 คำสั่งพร้อมกัน · นำเสนอแล้วไฟล์ขึ้นโดยไม่เรียกเซิร์ฟเวอร์อีก', async function () {
    await login('admin@example.com');
    var w = watchReads(/\/api\/apiPresent(App|File)$/);
    try {
      click('[data-nav="present"]');
      await waitFor(function () { return /เลือกประเภทรางวัลที่จะนำเสนอ/.test(text('#main')); }, 'ให้เลือกประเภทก่อน');
      assert(!$('[data-award][aria-pressed="true"]') && !$('#pr-start') && !w.most, 'ยังไม่เลือกประเภท ต้องยังไม่โหลดอะไร');
      await presentPage();
      click('#pr-none');
      assert(/ยังไม่ได้เลือก/.test(text('#pr-load')), text('#pr-load'));
      $$('[data-pick]').slice(0, 3).forEach(function (c) { click('#' + c.id); });
      await waitFor(function () { return /โหลดไฟล์ครบแล้ว พร้อมนำเสนอ 3\/3 ราย/.test(text('#pr-load')); }, 'โหลดครบ 3 ราย', 60000);
      assert(w.most > 1 && w.most <= 6, 'พร้อมกันไม่เกิน 6: ' + w.most);
      assert($('#pr-load-b').getAttribute('aria-valuenow') === '3', 'แถบบอกจำนวนรายที่พร้อม');
      var pdfs = function () { return Object.keys(Present.P.F).filter(function (k) { return Present.P.F[k].doc; }).length; };
      assert(w.files > 3 && !pdfs(), 'หน้าเลือกต้องยังไม่เปิดอ่าน PDF: ' + pdfs());
      noOverflow();
      var had = w.files, near = 0;
      var go = function (sel, v) { $(sel).value = String(v); $(sel).dispatchEvent(new Event('change')); };
      click('#pr-start');
      await waitFor(function () { return Present.P.deck && !Present.P.deck.loading; }, 'เริ่มนำเสนอ', 20000);
      for (var n = 1; n <= 3; n++) {
        go('#pr-jump', n);
        await waitFor(function () { var x = Present.P.det[Present.P.deck.apps[n - 1].id]; return x && x.state === 'ok'; }, 'รายละเอียดรายที่ ' + n, 20000);
        for (var k = 0; k < 6; k++) {
          go('#pr-step', k);
          await waitFor(function () { return !$('#pr-slide [aria-busy]'); }, 'ไฟล์ของลำดับที่ ' + k, 5000);
          near = Math.max(near, pdfs());
        }
      }
      assert(w.files === had, 'ไฟล์ต้องไม่โหลดซ้ำระหว่างนำเสนอ: ' + had + ' → ' + w.files);
      var all = Object.keys(Present.P.F).filter(function (f) { return Present.P.F[f].mime === 'application/pdf'; }).length;
      assert(near > 0 && near < all, 'เปิดอ่าน PDF เฉพาะที่ใกล้ใช้: ' + near + ' จาก ' + all);
      presentKey('Escape');
      await waitFor(function () { return !$('#pr-deck'); }, 'ออกจากโหมดนำเสนอ');
      assert(!pdfs() && /3\/3 ราย/.test(text('#pr-load')), 'ออกแล้วปิด PDF ทุกไฟล์ แต่ไฟล์ที่โหลดไว้ยังอยู่');
    } finally { w.stop(); }
  });

  test('อันดับตรงกับหน้าติดตามการให้คะแนน (KBS-138): ปรับอันดับ 1 จนไม่ผ่านคุณสมบัติ → ไม่มีอันดับ อยู่ท้าย รายอื่นเลื่อนขึ้น · ไม่เลือกไว้ให้แต่ติ๊กเพิ่มได้ · ปรับกลับแล้วเหมือนเดิม', async function () {
    await login('admin@example.com');
    await presentPage();
    var award = Present.P.award;
    /** "เลขคำขอ อันดับ" ทุกแถวของตาราง */
    var cells = function (sel) { return $$(sel + ' tbody tr:not(.p-group)').map(function (r) { return /QA70-\w-\d+/.exec(r.querySelector('th').innerText)[0] + ' ' + r.querySelector('td.n').innerText.trim(); }); };
    var here = function () { return cells('.pr-tbl'); };
    var ids = function (list, ranked) { return list.filter(function (x) { return / —$/.test(x) !== ranked; }).map(function (x) { return x.split(' ')[0]; }); };
    var same = async function (what) {
      var mine = here();
      await progressPage();
      click('#p-refresh');
      await waitFor(function () { return Progress.P.data && !Progress.P.loading && $('[data-aw="' + award + '"]'); }, 'โหลดหน้าติดตามใหม่', 15000);
      click('[data-aw="' + award + '"]');
      var there = cells('#card-rank');
      assert(mine.length && mine.slice().sort().join() === there.slice().sort().join(), what + ' อันดับสองหน้าไม่ตรงกัน: ' + mine.slice(0, 4) + ' … กับ ' + there.slice(0, 4));
      await presentPage();
    };
    /** เปิดสไลด์ของรายนี้ ปรับข้อคุณสมบัติข้อแรก แล้วคืนหัวสไลด์ภาพรวม */
    var gate = async function (id, pass, why) {
      var go = function (sel, v) { $(sel).value = String(v); $(sel).dispatchEvent(new Event('change')); };
      click('#pr-start');
      await waitFor(function () { return Present.P.deck && !Present.P.deck.loading; }, 'เริ่มนำเสนอ', 20000);
      go('#pr-jump', Present.P.deck.apps.findIndex(function (a) { return a.id === id; }) + 1);
      await waitFor(function () { var x = Present.P.det[id]; return x && x.state === 'ok'; }, 'โหลดรายละเอียด', 20000);
      go('#pr-step', Present.P.det[id].steps.findIndex(function (s) { return s.kind === 'item' && s.x.type === 'gate'; }));
      click('#pr-adj');
      click('#pr-edit [data-f="pass:' + pass + '"]');
      type('#pr-why', why);
      click('#pr-save');
      await waitFor(function () { return !$('#pr-edit') && $('.pr-saved'); }, 'บันทึกคุณสมบัติ', 15000);
      go('#pr-step', 0);
      var top = text('.pr-top');
      presentKey('Escape');
      await waitFor(function () { return !$('#pr-deck'); }, 'ออกจากโหมดนำเสนอ');
      return top;
    };
    var before = here(), order = ids(before, true), first = order[0];
    assert(order.length > 2, 'ข้อมูลจำลองต้องมีรายที่มีอันดับอย่างน้อย 3 ราย');
    await same('ก่อนปรับ');
    var top = await gate(first, 0, 'ทดสอบไม่ผ่านคุณสมบัติ');
    assert(/ไม่ผ่านคุณสมบัติ/.test(top) && !/อันดับ/.test(top), 'หัวสไลด์ต้องไม่มีอันดับ: ' + top);
    assert(ids(here(), true).join() === order.slice(1).join() && here()[0] === order[1] + ' 1', 'รายอื่นเลื่อนขึ้น: ' + here().slice(0, 3));
    assert(ids(here(), false).indexOf(first) >= 0 && $('.pr-tbl .p-group'), 'รายที่ไม่ผ่านคุณสมบัติอยู่ท้ายใต้หัวข้อกลุ่ม');
    await same('หลังปรับ');
    click('#pr-top');
    var want = Math.min(20, order.length - 1), box = '[data-pick="' + first + '"]';
    assert(text('#pr-count') === String(want) && !$(box).checked, 'เลือกไว้ให้ ' + want + ' ราย ไม่รวมรายที่ไม่ผ่านคุณสมบัติ');
    noOverflow();
    click(box);
    assert(text('#pr-count') === String(want + 1) && $(box).checked, 'ติ๊กเพิ่มเองได้');
    top = await gate(first, 1, 'ทดสอบปรับกลับ');
    assert(new RegExp('อันดับ\\s*1\\s*จาก\\s*' + order.length).test(top), 'ได้อันดับคืน: ' + top);
    assert(here().join() === before.join(), 'ตารางกลับเป็นเหมือนเดิม: ' + here().slice(0, 3));
  });

  test('กรรมการเห็น "ความคืบหน้าของฉัน" เฉพาะงานตัวเอง ไม่เห็นผลเบื้องต้น', async function () {
    await login('reviewer@example.com');
    await waitFor(function () { return /งานของฉัน/.test(text('#main h1')); }, 'หน้างานของฉัน');
    assert(/ความคืบหน้าของฉัน/.test(text('.s-nav')), 'ต้องมีเมนูความคืบหน้าของฉัน');
    var err = '';
    try { await server('apiItemStats', Staff.S.token); } catch (e) { err = e.message; }
    assert(!$('[data-nav="stats"]') && /ไม่มีสิทธิ์/.test(err), 'กรรมการต้องไม่เห็นสถิติรายข้อของทุกคำขอ: ' + err);
    await progressPage();
    assert(/ความคืบหน้าของฉัน/.test(text('#main h1')), 'หัวข้อ');
    var d = await server('apiProgressDashboard', Staff.S.token, {});
    assert(kpi('ได้รับมอบหมาย') === nf(d.apps.length) && d.apps.length > 0, 'ได้รับมอบหมาย ' + kpi('ได้รับมอบหมาย') + ' ≠ ' + d.apps.length);
    assert(d.apps.every(function (a) { return a.total == null && a.name == null; }), 'กรรมการต้องไม่ได้คะแนน/ชื่อจากเซิร์ฟเวอร์');
    ['rev', 'act', 'near', 'rank', 'self', 'cut'].forEach(function (c) { assert(!$('#card-' + c), 'กรรมการต้องไม่เห็นการ์ด ' + c); });
    assert($('#card-doc') && $('#card-aw'), 'ต้องเห็นเอกสารที่ขอและความคืบหน้าตามรางวัล');
    noContact();
    noOverflow();
  });

  /* ---------------- บทบาท + session ---------------- */

  /* ---------------- ตรวจประวัติคดี (KBS-142) ---------------- */
  part('cases');
  var caseId = '';
  async function casesPage() {
    click('[data-nav="cases"]');
    entering('ตรวจประวัติคดี');
    await waitFor(function () { return $('.r-tbl [data-case]') && !$('#c-reload').disabled; }, 'รายการตรวจประวัติคดีโหลด', 12000);
  }
  function caseRow(id) { return $('tr[data-id="' + id + '"]'); }
  /** เลือกผล (key) ใส่รายละเอียด (note) แล้วกดบันทึก · key ว่าง = ไม่เลือก */
  async function caseModal(key, note) {
    await waitFor(function () { return $('.sc-modal input[name="c-res"]'); }, 'กล่องผลตรวจ');
    if (key) $('.sc-modal input[value="' + key + '"]').click();
    if (note) type('#c-note', note);
    click('.sc-modal [data-m="1"]');
  }

  test('ตรวจประวัติคดี (ผู้ดูแล): การ์ดกรองได้ บันทึกหลายคำขอพร้อมกัน พบคดีต้องมีรายละเอียด แก้และล้างผลได้', async function () {
    await dev('reviews-clear');
    await dev('clear-otp');
    await login('admin@example.com');
    await casesPage();
    var all = Cases.C.data.apps, a = all.filter(function (x) { return x.award === 'A'; }), told = all.filter(function (x) { return x.told; }).length;
    caseId = a[0].id;
    assert(kpi('ยังไม่ตรวจ') === nf(all.length) && kpi('ไม่พบประวัติ') === '0' && kpi('พบประวัติ') === '0', 'การ์ดเริ่มต้น ' + kpi('ยังไม่ตรวจ') + ' ≠ ' + all.length);
    assert(!told || text('.r-k3').indexOf('ผู้สมัครแจ้งว่าเคยมีคดี ' + told) >= 0, 'ต้องบอกจำนวนที่ผู้สมัครแจ้งเอง');
    click('[data-award="A"]');
    assert($$('.r-tbl tbody tr').length === Math.min(a.length, 100), 'กรองประเภท A');
    a.slice(0, 3).forEach(function (x) { $('[data-pick="' + x.id + '"]').click(); });
    assert(/เลือก 3 รายการ/.test(text('.r-bar')), 'แถบต้องบอกจำนวนที่เลือก');
    click('#c-go');
    await caseModal('');
    await waitFor(function () { return /กรุณาเลือกผลตรวจ/.test(text('#sc-m-err')); }, 'ต้องเลือกผลก่อน');
    assert(!/ไม่อยู่ในตัวกรอง/.test(text('.sc-modal')), 'ทุกคำขอที่เลือกเห็นอยู่ ไม่ต้องเตือน');
    click('.sc-modal [data-m="0"]');
    click('[data-award="B"]');
    click('#c-go');
    await waitFor(function () { return /มี 3 คำขอที่เลือกไว้แต่ไม่อยู่ในตัวกรอง/.test(text('.sc-modal')); }, 'เตือนคำขอที่เลือกไว้แต่มองไม่เห็น');
    assert(!$('.sc-modal input[value="accused"]'), 'ประเภท A ไม่มีผล "เคยถูกกล่าวหา" ที่ไม่ตัดสิทธิ์');
    noOverflow();
    await caseModal('clean');
    await waitFor(function () { return /บันทึกผล "ไม่พบประวัติ" แล้ว 3 รายการ/.test(text('.r-result')); }, 'ผลการบันทึก', 12000);
    await waitFor(function () { return kpi('ไม่พบประวัติ') === '3' && kpi('ยังไม่ตรวจ') === nf(all.length - 3); }, 'การ์ดหลังบันทึก', 12000);
    assert(!$('.r-bar'), 'บันทึกแล้วต้องล้างที่เลือก');
    click('[data-award="A"]');

    click('[data-case="' + a[1].id + '"]');
    await caseModal('case');
    await waitFor(function () { return /เลขที่หนังสือหรือรายละเอียดของคดี/.test(text('#sc-m-err')) && document.activeElement === $('#c-note'); }, 'พบคดีต้องมีรายละเอียด');
    await caseModal('case', 'ทดสอบ หนังสือเลขที่ 1');
    await waitFor(function () { return kpi('พบประวัติ') === '1' && /มีคดีที่ตัดสิทธิ์/.test(caseRow(a[1].id).innerText); }, 'บันทึกว่าพบคดี', 12000);
    assert(/ทดสอบ หนังสือเลขที่ 1/.test(caseRow(a[1].id).innerText), 'แถวต้องแสดงรายละเอียด');
    click('[data-card="found"]');
    assert($$('.r-tbl tbody tr').length === 1, 'กรองด้วยการ์ด');
    click('[data-card="found"]');
    click('[data-case="' + a[1].id + '"]');
    await caseModal('clean');
    await waitFor(function () { return kpi('พบประวัติ') === '0' && kpi('ไม่พบประวัติ') === '3'; }, 'แก้ผล', 12000);

    click('[data-case="' + caseId + '"]');
    await waitFor(function () { return $('.sc-modal #c-note'); }, 'กล่องผลตรวจ');
    $('.sc-modal input[name="c-res"][value=""]').click();
    type('#c-note', 'ทดสอบ บันทึกผิดคำขอ');
    click('.sc-modal [data-m="1"]');
    await waitFor(function () { return kpi('ไม่พบประวัติ') === '2' && /ยังไม่ตรวจ/.test(caseRow(caseId).innerText); }, 'ล้างผล', 12000);
    noContact();
    noOverflow();
  });

  test('กรรมการไม่ให้คะแนนข้อประวัติคดี ส่งผลได้ก่อน · ผู้ดูแลตรวจแล้วจึงได้ผลรางวัล', async function () {
    var base = await server('apiAssign', Staff.S.token, [{ id: caseId, from: '' }], 'reviewer@example.com', '');
    assert(base.assigned === 1, 'มอบหมายคำขอทดสอบ');
    await login('reviewer@example.com');
    await waitFor(function () { return $('[data-open="' + caseId + '"]'); }, 'งานของฉัน', 12000);
    assert(!$('[data-nav="cases"]'), 'กรรมการไม่มีเมนูตรวจประวัติคดี');
    var err = '';
    try { await server('apiCaseList', Staff.S.token); } catch (e) { err = e.message; }
    assert(/ไม่มีสิทธิ์/.test(err), 'เซิร์ฟเวอร์ต้องปฏิเสธกรรมการ: ' + err);
    click('[data-open="' + caseId + '"]');
    await scoreReady();
    var x = await toItem(function (y) { return y.it.adminCheck; });
    assert(/ผลตรวจของผู้ดูแล/.test(text('#sc-score')) && /รอผู้ดูแลตรวจ/.test(text('#sc-score')) && !$('#sc-score input, #sc-score textarea'), 'ข้อ ' + x.id + ' ต้องไม่มีช่องให้คะแนน: ' + text('#sc-score'));
    await scoreRest();
    click('#sc-back');
    await waitFor(function () { return !Review.W.loading && $('[data-open="' + caseId + '"]'); }, 'กลับงานของฉัน', 12000);
    click('[data-open="' + caseId + '"]');
    await scoreReady();
    click('[data-sec="review"]');
    await waitFor(function () { return $('#sc-submit'); }, 'หน้าตรวจทาน');
    assert(!$('#sc-submit').disabled && /รอผู้ดูแลตรวจ/.test(text('.sc-rv-tbl')), 'ส่งผลได้โดยไม่ต้องรอผู้ดูแล');
    click('#sc-submit');
    await waitFor(function () { return $('.sc-modal [data-m="1"]'); }, 'กล่องยืนยัน');
    assert(/รอผู้ดูแลตรวจประวัติคดี/.test(text('.sc-modal')), 'กล่องยืนยันต้องบอกว่ารอผลตรวจ: ' + text('.sc-modal'));
    click('.sc-modal [data-m="1"]');
    await waitFor(function () { return /ส่งผลแล้ว/.test(text('.sc-head')); }, 'ส่งผล', 12000);

    await login('admin@example.com');
    var res = async function () {
      await progressPage();
      click('#p-refresh');
      await waitFor(function () { return Progress.P.data && !Progress.P.loading && Progress.P.data.apps.some(function (a) { return a.id === caseId && a.st === 'done'; }); }, 'ติดตามการให้คะแนน', 15000);
      return Progress.P.data.apps.filter(function (a) { return a.id === caseId; })[0].result;
    };
    var r = await res();
    assert(r === 'casePending', 'ยังไม่ตรวจ = รอตรวจประวัติคดี ได้ ' + r);
    assert(/รอผู้ดูแลตรวจประวัติคดี/.test(text('#card-rank')), 'ตารางผลเบื้องต้นแยกกลุ่มที่รอตรวจ: ' + text('#card-rank').slice(0, 300));
    await casesPage();
    click('[data-case="' + caseId + '"]');
    await caseModal('clean');
    await waitFor(function () { return /ไม่พบประวัติ/.test(caseRow(caseId).innerText); }, 'บันทึกผลตรวจ', 12000);
    r = await res();
    assert(r === 'pass', 'ตรวจแล้วต้องได้ผลรางวัล ได้ ' + r);
    await dev('reviews-clear');
  });

  /* ---------------- มอบหมายตามเขตสุขภาพ (KBS-141) ---------------- */
  part('region');
  var REV = 'reviewer@example.com', MATE = 'viewer@example.com', area = null;
  /** เขต a: กรรมการ 2 คน (MATE ถูกเปลี่ยนเป็นกรรมการชั่วคราว) · เขต b: REV คนเดียว */
  async function areaOn() {
    await dev('reviews-clear');
    await login('admin@example.com');
    await assignPage();
    assert(/ยังไม่ได้ตั้งวันเปิดรับ/.test(text('.r-region')), 'ไม่ตั้ง openDate ต้องบอกว่ายังไม่มอบหมายตามเขต: ' + text('.r-region'));
    var n = {};
    Review.A.data.apps.forEach(function (a) { if (a.region) n[a.region] = (n[a.region] || 0) + 1; });
    var top = Object.keys(n).map(Number).sort(function (x, y) { return n[y] - n[x]; });
    assert(n[top[1]] >= 2 && n[top[0]] >= 3, 'ข้อมูลจำลองต้องมีเขตที่มีหลายคำขอ');
    area = { a: top[0], b: top[1], na: n[top[0]], nb: n[top[1]], back: [] };
    var set = async function (path, key, email, value) {
      var p = { email: email }; p[key] = value;
      var prev = (await (await dev(path, p)).json()).prev;
      area.back.push(function () { var q = { email: email }; q[key] = prev; return dev(path, q); });
    };
    // กรรมการอื่นที่ระบุเขตไว้ (seed-reviews เพิ่มให้ 2 คน) ต้องไม่นับเป็นคนของเขต
    var rest = Review.A.data.reviewers.filter(function (r) { return r.role === 'reviewer' && r.regions.length && r.email !== REV && r.email !== MATE; });
    for (var i = 0; i < rest.length; i++) await set('staff-regions', 'regions', rest[i].email, '');
    await set('staff-role', 'role', MATE, 'reviewer');
    await set('staff-regions', 'regions', MATE, String(area.a));
    await set('staff-regions', 'regions', REV, area.a + ', ' + area.b);
    await dev('setting', { key: 'openDate', value: '2026-01-01' });
    area.back.push(function () { return dev('setting', { key: 'openDate', value: '' }); });
  }
  async function areaOff() {
    for (var i = 0; area && i < area.back.length; i++) await area.back[i]();
    await dev('reviews-clear');
    area = null;
  }
  async function workReady(n) {
    await waitFor(function () { return Staff.S.view === 'mywork' && !Review.W.loading && Review.W.data && $$('.r-item:not(.r-other)').length === n; }, 'งานของฉัน ' + n + ' รายการ', 12000);
  }
  function poolRows() { return $$('.r-pool tbody tr'); }

  test('มอบหมายตามเขตสุขภาพ: เขตที่มีกรรมการคนเดียวได้งานเอง เขตที่มีหลายคนแบ่งกันเอง ผู้ดูแลเห็นว่าต้องมอบหมายเองที่ใด', async function () {
    await areaOn();
    click('#r-reload');
    await waitFor(function () { return !$('#r-reload').disabled && /ระบบมอบหมายคำขอตามเขตสุขภาพให้เอง รวมใบที่ส่งก่อนวันเปิดรับ/.test(text('.r-region')); }, 'โหลดรายการใหม่', 12000);
    var apps = Review.A.data.apps;
    var inA = apps.filter(function (a) { return a.region === area.a; }), inB = apps.filter(function (a) { return a.region === area.b; });
    assert(inB.every(function (a) { return a.reviewer === REV && a.status === 'todo'; }), 'เขตที่มีคนเดียวต้องถูกมอบหมายแล้ว');
    assert(inA.every(function (a) { return !a.reviewer && a.pool; }), 'เขตที่มีสองคนต้องรอแบ่งกัน');
    var note = text('.r-region');
    assert(/ยังไม่มีผู้รับผิดชอบ ผู้ดูแลต้องมอบหมายเอง/.test(note), 'ต้องบอกเขตที่ยังไม่มีกรรมการ: ' + note);
    $('#r-f-region').value = String(area.a);
    $('#r-f-region').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(function () { return assignRows().length === Math.min(area.na, 100); }, 'กรองเขต');
    assert(assignRows().every(function (tr) { return /กรรมการในเขตแบ่งกันเอง/.test(tr.innerText); }), 'คอลัมน์กรรมการต้องบอกว่าแบ่งกันเอง');
    $('#r-f-status').value = 'admin';
    $('#r-f-status').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(function () { return !assignRows().length; }, 'เขตที่แบ่งกันเองไม่อยู่ในรายการที่ผู้ดูแลต้องมอบหมาย');
    noContact();
    noOverflow();
  });

  test('แบ่งงานในเขต: เลือกคำขอแล้วรับเอง · ส่งต่อให้คนในเขต · งานที่ส่งต่อยังเห็นพร้อมชื่อคนทำ (KBS-169) · ไม่เห็นอีเมลหรือข้อมูลติดต่อ', async function () {
    try {
      await login(REV);
      await workReady(area.nb);
      assert(poolRows().length === area.na && !$('.r-bar'), 'ต้องเห็นคำขอที่รอแบ่งทั้งเขต: ' + poolRows().length);
      assert(!$('[data-pass]'), 'เขตที่ดูแลคนเดียวไม่มีปุ่มส่งต่อ');
      assert(/สถานประกอบการ \/ ผลิตภัณฑ์/.test(text('.r-pool thead')) && /คะแนนรวม/.test(text('.r-pool thead')) && !/ผู้สมัครประเมิน/.test(text('.r-pool')), 'ตารางรอแบ่งงานต้องมีชื่อและคะแนนรวม');
      assert(poolRows().every(function (tr) { return /ทดสอบ/.test(tr.querySelector('.r-name').innerText) && /^\d[\d.–]*$/.test(tr.querySelector('td.tnum').innerText.trim()); }), 'ทุกแถวที่รอแบ่งต้องมีชื่อและคะแนน: ' + poolRows()[0].innerText);
      $$('[data-wpick]').slice(0, 2).forEach(function (c) { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
      assert(/เลือก 2 รายการ/.test(text('.r-bar')), 'แถบต้องบอกจำนวนที่เลือก');
      click('#w-go');
      await waitFor(function () { return /กรุณาเลือกคนในเขต/.test(toastText()); }, 'ต้องเลือกคนก่อน');
      clearToast();
      var pick = function (sel, re) {
        var o = Array.prototype.filter.call($(sel).options, function (x) { return re.test(x.textContent); })[0];
        assert(o && !o.disabled, 'ไม่พบตัวเลือก ' + re + ' ใน ' + $(sel).innerText);
        $(sel).value = o.value;
        $(sel).dispatchEvent(new Event('change', { bubbles: true }));
      };
      pick('#w-who', /^รับเอง/);
      noOverflow();
      click('#w-go');
      await waitFor(function () { return /มอบหมาย 2 รายการให้คุณแล้ว/.test(text('.r-result')); }, 'ผลการรับงาน', 12000);
      await workReady(area.nb + 2);
      assert(poolRows().length === area.na - 2 && $$('[data-pass]').length === 2, 'รับแล้วหายจากรายการที่รอแบ่ง และส่งต่อได้');
      workCards();

      var id = $('[data-pass]').getAttribute('data-pass');
      click('[data-pass]');
      await waitFor(function () { return $('.sc-modal #w-to'); }, 'กล่องส่งต่อ');
      assert(!/รับเอง/.test($('#w-to').innerText), 'ส่งต่อให้ตัวเองไม่ได้');
      click('.sc-modal [data-m="1"]');
      await waitFor(function () { return /กรุณาเลือกคนในเขต/.test(text('#sc-m-err')); }, 'ต้องเลือกคนในกล่อง');
      pick('#w-to', /ทดสอบ ผู้บริหาร/);
      click('.sc-modal [data-m="1"]');
      await waitFor(function () { return /มอบหมาย 1 รายการให้ ทดสอบ ผู้บริหารแล้ว · ส่งอีเมลแจ้งแล้ว/.test(text('.r-result')); }, 'ผลการส่งต่อ', 12000);
      await workReady(area.nb + 1);
      // งานที่ส่งต่อไปแล้วยังอยู่ใน "งานทั้งหมด" พร้อมชื่อคนที่ทำ · กรรมการเปิดให้คะแนนแทนไม่ได้
      var gave = $$('.r-other');
      assert(gave.length === 1 && gave[0].innerText.indexOf(id) >= 0 && /ผู้รับมอบหมาย\s*ทดสอบ ผู้บริหาร/.test(gave[0].innerText) && !/\(คุณ\)/.test(gave[0].innerText), 'งานที่ส่งต่อต้องยังเห็นพร้อมชื่อคนทำ: ' + (gave[0] || {}).innerText);
      assert(!gave[0].querySelector('[data-open], [data-pass]'), 'งานของคนอื่นไม่มีปุ่มเปิดหรือส่งต่อ');
      assert(/ของคุณ \d+ · ของคนอื่นในเขต 1/.test(text('.r-work .s-card-h')), 'หัวรายการต้องแยกจำนวน: ' + text('.r-work .s-card-h'));
      workCards();
      noOverflow();
      click('[data-card="todo"]');
      await waitFor(function () { return !$('.r-other') && $$('.r-item').length === area.nb + 1; }, 'การ์ดกรองเฉพาะงานของตัวเอง');
      click('[data-card="todo"]');
      await waitFor(function () { return $$('.r-other').length === 1; }, 'กลับมางานทั้งหมด');

      await login(MATE);
      await workReady(1);
      assert(text('.r-item:not(.r-other)').indexOf(id) >= 0 && poolRows().length === area.na - 2, 'คนที่รับต่อต้องเห็นงานและรายการที่รอแบ่งเดียวกัน');
      assert($$('.r-other').length === 1 && /ผู้รับมอบหมาย\s*ทดสอบ กรรมการ/.test(text('.r-other')), 'ต้องเห็นงานที่คนอื่นในเขตรับไว้ เฉพาะเขตของตัวเอง: ' + text('.r-other'));
      workCards();
      noOverflow();
    } finally {
      await areaOff();
    }
  });

  /* ---------------- ปุ่มที่ข้ออื่นไม่ได้กด (KBS-190) ---------------- */
  // วัดด้วยการดักทุกปุ่มระหว่างรันทั้งชุด 26 ธ.ค. 69 แล้วเก็บปุ่มที่ไม่เคยถูกกดมาไว้ที่นี่ · รันกลุ่มนี้กลุ่มเดียวได้: ?e2e=1&part=sweep
  part('sweep');
  function choose(sel, v) { var el = $(sel); assert(el, 'ไม่พบ ' + sel); el.value = v; assert(el.value === v, 'ไม่มีตัวเลือก ' + v + ' ใน ' + sel); el.dispatchEvent(new Event('change', { bubbles: true })); }
  function tick(sel, on) { var el = $(sel); assert(el && !el.disabled, 'ติ๊กไม่ได้ ' + sel); if (el.checked !== on) el.click(); }
  /** ค่าที่ใช้กรองได้จริง: ค่าของ get ที่มีจำนวนน้อยกว่าทั้งหมด */
  function someOf(list, get) { var n = {}; list.forEach(function (x) { var v = get(x); if (v) n[v] = (n[v] || 0) + 1; }); return Object.keys(n).filter(function (k) { return n[k] < list.length; })[0]; }
  async function printed(sel) {
    var real = window.print, n = 0;
    window.print = function () { n++; };
    try { click(sel); await sleep(80); } finally { window.print = real; }
    assert(n === 1, sel + ' ต้องเปิดหน้าต่างพิมพ์ 1 ครั้ง: ' + n);
  }

  test('ปุ่มที่เหลือ · เข้าระบบ เมนู และจัดการคำขอ: ขอรหัสใหม่ พับเมนู ข้ามไปเนื้อหา แสดงเพิ่ม และตัวกรอง (KBS-190)', async function () {
    await dev('reviews-clear');
    await dev('seed-reviews');
    await askCode('admin@example.com');
    click('#s-resend');
    await waitFor(function () { return $('#s-resend') && !$('#s-resend').disabled && text('#s-login-msg'); }, 'ผลของการขอรหัสใหม่');
    assert($('#s-code') && !/undefined|Error:/.test(text('#s-login-msg')), 'ขอรหัสใหม่แล้วอยู่หน้าใส่รหัส: ' + text('#s-login-msg'));
    await login('admin@example.com');
    await managePage();
    var skip = $('a.s-skip');
    assert(skip && skip.getAttribute('href') === '#main' && $('#main'), 'ลิงก์ข้ามไปเนื้อหาหลัก');
    var col = $('#s-collapse');
    if (col && col.offsetWidth) {
      var was = col.getAttribute('aria-expanded');
      col.click();
      await waitFor(function () { return $('#s-collapse').getAttribute('aria-expanded') !== was; }, 'พับเมนู');
      $('#s-collapse').click();
      await waitFor(function () { return $('#s-collapse').getAttribute('aria-expanded') === was; }, 'ขยายเมนูกลับ');
    }
    var all = Review.A.data.apps, before = manageRows().length;
    assert(all.length > before, 'ข้อมูลจำลองต้องเกิน 1 หน้า');
    click('#m-more');
    assert(manageRows().length === Math.min(all.length, before * 2), 'แสดงเพิ่ม: ' + before + ' → ' + manageRows().length + ' จาก ' + all.length);
    var product = someOf(all, function (a) { return a.product; });
    choose('#m-f-product', product);
    await waitFor(function () { return manageRows().length === Math.min(100, all.filter(function (a) { return a.product === product; }).length); }, 'กรองประเภทผลิตภัณฑ์ ' + product);
    click('#m-clear');
    var rev = someOf(all, function (a) { return a.reviewer; });
    choose('#m-f-reviewer', rev);
    await waitFor(function () { return manageRows().length === Math.min(100, all.filter(function (a) { return a.reviewer === rev; }).length); }, 'กรองกรรมการ');
    click('#m-clear');
    // ลิงก์ Drive: ชี้โฟลเดอร์ของคำขอแถวนั้น เปิดแท็บใหม่ ไม่ส่งสิทธิ์หน้าเดิม
    manageRows().forEach(function (r) {
      var a = r.querySelector('a[href*="drive.google.com"]'), app = all.filter(function (x) { return x.id === rowId(r); })[0];
      if (!app.folder) return assert(!a, 'ไม่มีโฟลเดอร์ ต้องไม่มีลิงก์ ' + app.id);
      assert(a && a.href === 'https://drive.google.com/drive/folders/' + app.folder && a.target === '_blank' && /noopener/.test(a.rel), 'ลิงก์ Drive ของ ' + app.id + ': ' + (a && a.href));
    });
    noOverflow();
  });

  test('ปุ่มที่เหลือ · มอบหมายงาน: เลือกทั้งหมดที่ตรงตัวกรอง แสดงเพิ่ม และตัวกรอง (KBS-190)', async function () {
    await assignPage();
    var all = Review.A.data.apps;
    choose('#r-f-status', 'all');
    var before = assignRows().length;
    if ($('#r-more')) { click('#r-more'); assert(assignRows().length > before, 'แสดงเพิ่ม'); }
    var product = someOf(all, function (a) { return a.product; }), want = all.filter(function (a) { return a.product === product; });
    choose('#r-f-product', product);
    await waitFor(function () { return assignRows().length === Math.min(100, want.length); }, 'กรองประเภทผลิตภัณฑ์');
    tick('#r-all', true);
    var sel = function () { return Object.keys(Review.A.sel).sort().join(); };
    assert(sel() === want.map(function (a) { return a.id; }).sort().join(), 'เลือกทั้งหมดต้องได้เฉพาะที่ตรงตัวกรอง ' + want.length + ' รายการ ได้ ' + Object.keys(Review.A.sel).length);
    assert(text('.r-bar').indexOf(nf(want.length)) >= 0, 'แถบบอกจำนวนที่เลือก: ' + text('.r-bar'));
    tick('#r-all', false);
    assert(!sel(), 'เอาออกแล้วไม่เหลือที่เลือก');
    choose('#r-f-product', 'all');
    var rev = someOf(all, function (a) { return a.reviewer; });
    choose('#r-f-reviewer', rev);
    await waitFor(function () { return assignRows().length === Math.min(100, all.filter(function (a) { return a.reviewer === rev; }).length); }, 'กรองกรรมการ');
    noOverflow();
  });

  test('ปุ่มที่เหลือ · ตรวจประวัติคดี: ค้นหา ตัวกรอง เลือกทั้งหมด ล้าง แสดงเพิ่ม โหลดใหม่ (KBS-190)', async function () {
    await casesPage();
    var all = Cases.C.data.apps, rows = function () { return $$('tr[data-id]'); }, before = rows().length;
    if ($('#c-more')) { click('#c-more'); assert(rows().length > before, 'แสดงเพิ่ม'); }
    var region = someOf(all, function (a) { return a.region; }), want = all.filter(function (a) { return String(a.region) === region; });
    choose('#c-f-region', region);
    await waitFor(function () { return rows().length === Math.min(100, want.length); }, 'กรองเขต');
    tick('#c-all', true);
    assert(Object.keys(Cases.C.sel).length === want.length, 'เลือกทั้งหมดตามตัวกรอง: ' + Object.keys(Cases.C.sel).length + '/' + want.length);
    click('#c-clear');
    assert(!Object.keys(Cases.C.sel).length && !$('#c-clear'), 'ล้างที่เลือกแล้วแถบหาย');
    var prov = want[0].province;
    choose('#c-f-province', prov);
    await waitFor(function () { return rows().length === Math.min(100, all.filter(function (a) { return a.province === prov && String(a.region) === region; }).length); }, 'กรองจังหวัด');
    var id = want[0].id;
    type('#c-f-q', id.slice(-4));
    await waitFor(function () { return rows().length && rows().every(function (r) { return r.getAttribute('data-id').indexOf(id.slice(-4)) >= 0 || r.innerText.indexOf(id.slice(-4)) >= 0; }); }, 'ค้นหาเลขคำขอ');
    click('#c-reload');
    await waitFor(function () { return $('#c-reload') && !$('#c-reload').disabled && Cases.C.data; }, 'โหลดใหม่', 12000);
    noOverflow();
  });

  test('ปุ่มที่เหลือ · หน้าให้คะแนน: ข้อถัดไป/ก่อนหน้า ไฟล์ถัดไป/ก่อนหน้า ดาวน์โหลด เลือกคะแนนในช่วง และเหตุผลแก้ความเห็น (KBS-190)', async function () {
    await login('reviewer@example.com');
    await waitFor(function () { return Staff.S.view === 'mywork' && !Review.W.loading && Review.W.data; }, 'งานของฉัน', 12000);
    // ตัวกรองประเภทใน "งานของฉัน"
    var items = Review.W.data.items, award = someOf(items, function (a) { return a.award; });
    if (award) {
      click('[data-waward="' + award + '"]');
      await waitFor(function () { return $$('.r-item').length === items.concat(Review.W.data.others).filter(function (a) { return a.award === award; }).length; }, 'กรองประเภท ' + award);
      click($$('[data-waward]').filter(function (b) { return /ทั้งหมด/.test(b.textContent); })[0]);
    }
    // ประเภท B: ประเภทเดียวที่มีข้อแบบเลือกระดับแล้วเลือกคะแนนในช่วง
    var mine = items.filter(function (a) { return a.award === 'B' && (a.status === 'todo' || a.status === 'doing'); })[0];
    assert(mine, 'ข้อมูลจำลองต้องมีงานประเภท B ที่ยังให้คะแนนได้');
    click($$('[data-open]').filter(function (b) { return b.getAttribute('data-open') === mine.id; })[0]);
    await scoreReady();
    Score.goItem(0);
    await waitFor(function () { return $('#sc-next'); }, 'ข้อแรก');
    assert($('#sc-prev').disabled, 'ข้อแรกย้อนกลับไม่ได้');
    click('#sc-next');
    await waitFor(function () { return Score.P().idx === 1; }, 'ข้อถัดไป');
    click('#sc-prev');
    await waitFor(function () { return Score.P().idx === 0; }, 'ข้อก่อนหน้า');
    // ข้อที่มีหลายไฟล์
    var d = scoreOpen().data, multi = Score.flat().findIndex(function (x) { return x.it.id && (x.it.files || []).reduce(function (n, f) { return n + (d.files[f.key] || []).length; }, 0) > 1; });
    assert(multi >= 0, 'ต้องมีข้อที่มีหลายไฟล์');
    {
      Score.goItem(multi);
      await waitFor(function () { return $('#sc-fnext') && !$('#sc-fnext').disabled; }, 'ปุ่มไฟล์ถัดไป', 12000);
      var at = function () { return /ไฟล์ (\d+) จาก/.exec(text('.sc-pv-t'))[1]; };
      assert(at() === '1' && $('#sc-fprev').disabled, 'เริ่มที่ไฟล์แรก');
      click('#sc-fnext');
      await waitFor(function () { return at() === '2'; }, 'ไฟล์ที่ 2', 12000);
      click('#sc-fprev');
      await waitFor(function () { return at() === '1'; }, 'กลับไฟล์แรก', 12000);
    }
    // เปิดในแท็บใหม่ และดาวน์โหลด
    var tab = await waitFor(function () { return $$('.sc-pv-act a[target="_blank"]')[0]; }, 'ลิงก์เปิดในแท็บใหม่', 15000);
    assert(/^blob:/.test(tab.href) && /noopener/.test(tab.rel), 'เปิดในแท็บใหม่ใช้ไฟล์ที่ตรวจสิทธิ์แล้ว ไม่ใช่ลิงก์ Drive: ' + tab.href);
    var got = '', real = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) got = this.download + '|' + this.href; else real.call(this); };
    try { click('[data-dl]'); await waitFor(function () { return got; }, 'ดาวน์โหลดไฟล์', 12000); } finally { HTMLAnchorElement.prototype.click = real; }
    assert(/\.\w+\|blob:/.test(got), 'ดาวน์โหลดต้องมีชื่อไฟล์พร้อมนามสกุล: ' + got);
    // เลือกคะแนนในช่วงของระดับ
    var lv = Score.flat().findIndex(function (x) { return x.it.type === 'level' && x.it.levels.some(function (l) { return l.hi > l.lo; }); });
    assert(lv >= 0, 'ประเภท B ต้องมีข้อที่ให้คะแนนเป็นช่วง');
    {
      Score.goItem(lv);
      await waitFor(function () { return $('#sc-score'); }, 'ข้อระดับ');
      var it = Score.flat()[lv].it, wide = it.levels.filter(function (l) { return l.hi > l.lo; })[0];
      click('[data-f="sc-' + it.id + ':' + wide.id + '"]');
      await waitFor(function () { return $$('[data-pt]').length === wide.hi - wide.lo + 1; }, 'ช่องคะแนนในช่วง ' + wide.lo + '–' + wide.hi);
      click($$('[data-pt]').filter(function (r) { return Number(r.value) === wide.lo; })[0]);
      await savedOk();
      await waitFor(function () { return (scoreOpen().data.review.items[it.id] || {}).score === wide.lo; }, 'บันทึกคะแนนที่เลือก', 12000);
    }
    // ไปหน้าตรวจทานจากปุ่มในหน้า แล้วกลับด้วยเส้นทางด้านบน
    var gate = Score.flat().findIndex(function (x) { return x.it.type === 'gate' && !x.it.adminCheck; }), gid = Score.flat()[gate].it.id;
    Score.goItem(gate);
    await waitFor(function () { return $('[data-f="sc-' + gid + ':fail"]'); }, 'ข้อคุณสมบัติ');
    click('[data-f="sc-' + gid + ':fail"]');
    await waitFor(function () { return $('[data-goreview]'); }, 'ไม่ผ่านคุณสมบัติแล้วมีปุ่มไปตรวจทาน');
    click('[data-goreview]');
    await waitFor(function () { return Score.P().idx === -1 && $('#sc-comment'); }, 'หน้าตรวจทาน');
    // ไม่ผ่านต้องมีเหตุผลจึงบันทึก ออกจากหน้าตอนนี้ระบบจะถามก่อน → เลือกผ่านกลับแล้วค่อยออก
    Score.goItem(gate);
    await waitFor(function () { return $('[data-f="sc-' + gid + ':pass"]'); }, 'กลับข้อคุณสมบัติ');
    click('[data-f="sc-' + gid + ':pass"]');
    await waitFor(function () { return !$('[data-goreview]'); }, 'ผ่านแล้วปุ่มหาย');
    await savedOk();
    click('#s-parent');
    await waitFor(function () { return Staff.S.view === 'mywork'; }, 'กลับงานของฉันจากเส้นทางด้านบน', 12000);
  });

  test('ปุ่มที่เหลือ · ผู้ดูแลแก้ความเห็นรวมต้องมีเหตุผล · ติดตาม สถิติ พิมพ์ (KBS-190)', async function () {
    await login('admin@example.com');
    await managePage();
    var done = Review.A.data.apps.filter(function (a) { return a.status === 'done'; })[0];
    assert(done, 'ข้อมูลจำลองต้องมีคำขอที่ส่งผลแล้ว');
    type('#m-f-q', done.id);
    await waitFor(function () { return manageRow(done.id) && manageRows().length === 1; }, 'ค้นหาคำขอ');
    click(manageRow(done.id).querySelector('[data-score]'));
    await scoreReady();
    click('[data-sec="review"]');
    await waitFor(function () { return $('#sc-comment'); }, 'ช่องความเห็นรวม');
    var old = scoreOpen().data.review.comment;
    type('#sc-comment', 'ความเห็นที่ผู้ดูแลแก้');
    await waitFor(function () { return $('#sc-creason'); }, 'ช่องเหตุผล');
    await sleep(1600);
    assert((await server('apiReviewOpen', Staff.S.token, done.id)).review.comment === old, 'ยังไม่ใส่เหตุผล ต้องไม่บันทึก');
    type('#sc-creason', 'แก้คำผิด');
    for (var n = 0; n < 40 && (await server('apiReviewOpen', Staff.S.token, done.id)).review.comment !== 'ความเห็นที่ผู้ดูแลแก้'; n++) await sleep(250);
    assert((await server('apiReviewOpen', Staff.S.token, done.id)).review.comment === 'ความเห็นที่ผู้ดูแลแก้', 'ใส่เหตุผลแล้วต้องบันทึก');
    click('#sc-back');
    await manageReady();

    click('[data-nav="progress"]');
    await waitFor(function () { return $('#p-print') && $('#p-f-product'); }, 'หน้าติดตาม', 15000);
    await printed('#p-print');
    var opt = $$('#p-f-product option').filter(function (o) { return o.value !== 'all'; })[0].value;
    choose('#p-f-product', opt);
    await sleep(200);
    assert($('#p-f-product').value === opt && !cardErrors().length, 'กรองประเภทผลิตภัณฑ์แล้วไม่พัง');
    noOverflow();
    click('[data-nav="stats"]');
    await waitFor(function () { return $('#t-print') && $('.t-tbl'); }, 'หน้าสถิติ', 15000);
    await printed('#t-print');
  });

  test('ปุ่มที่เหลือ · โหมดนำเสนอ: ปุ่มถัดไป ก่อนหน้า ข้ามข้อ เต็มจอ สารบัญ ดูภาพทั้งหมด ยกเลิกปรับคะแนน และออก (KBS-190)', async function () {
    await presentPage();
    var apps = Present.P.data.apps, pass = apps.filter(function (a) { return a.result === 'pass'; }).length;
    click('#pr-pass');
    assert(text('#pr-count') === nf(pass) && $$('[data-pick]:checked').length === pass, 'เฉพาะที่ผ่านเกณฑ์ ' + pass + ' ราย: ' + text('#pr-count'));
    click('#pr-reload');
    await waitFor(function () { return $('#pr-reload') && !$('#pr-reload').disabled && Present.P.data; }, 'โหลดรายชื่อใหม่', 15000);
    if (!$$('[data-pick]:checked').length) click('#pr-top');
    if (!$$('[data-pick]:checked').length) click('[data-pick]');
    click('#pr-start');
    var ready = function () { var D = Present.P.deck; return D && !D.loading && !$('#pr-slide [aria-busy]'); };
    await waitFor(function () { return ready() && $('.pr-toc [data-jump]'); }, 'หน้าแรกพร้อมสารบัญ', 20000);
    var pos = function () { return text('#pr-pos'); }, first = pos();
    assert($('#pr-prev').disabled, 'หน้าแรกย้อนกลับไม่ได้');
    click('.pr-toc [data-jump]');
    await waitFor(function () { return ready() && $('.pr-sum'); }, 'สารบัญพาไปรายนั้น', 20000);
    click('#pr-prev');
    await waitFor(function () { return ready() && pos() === first; }, 'ปุ่มก่อนหน้า', 20000);
    click('#pr-next');
    await waitFor(function () { return ready() && $('.pr-sum'); }, 'ปุ่มถัดไป', 20000);
    if ($('[data-photos]')) {
      click('[data-photos]');
      await waitFor(function () { return $('#pr-view') && !$('#pr-view').hidden; }, 'ดูภาพทั้งหมด', 12000);
      presentKey('Escape');
      await waitFor(function () { return $('#pr-view').hidden; }, 'ปิดกรอบภาพ');
    }
    click('#pr-skip');
    await waitFor(function () { return ready() && !$('.pr-sum'); }, 'ปุ่มข้ามไปข้อถัดไป', 20000);
    for (var i = 0; i < 6 && !$('.pr-panel'); i++) { click('#pr-skip'); await waitFor(ready, 'ข้ามข้อ', 20000); }
    // ปรับคะแนนแล้วยกเลิก: ไม่บันทึก
    var edit = await waitFor(function () { return $('#pr-edit') || $('.pr-panel button'); }, 'ปุ่มปรับคะแนน');
    edit.click();
    await waitFor(function () { return $('#pr-cancel'); }, 'ฟอร์มปรับคะแนน');
    click('#pr-cancel');
    await waitFor(function () { return !$('#pr-cancel'); }, 'ยกเลิกแล้วฟอร์มปิด');
    if ($('#pr-fs')) { click('#pr-fs'); await sleep(250); assert($('#pr-deck'), 'กดเต็มจอแล้วสไลด์ยังอยู่'); }
    click('#pr-exit');
    await waitFor(function () { return !$('#pr-deck'); }, 'ปุ่มออก');
    assert(!$('#app').inert, 'ออกแล้วหน้าหลักกดได้');
  });

  test('ปุ่มที่เหลือ · งานรอแบ่งในเขต: เลือกทั้งหมด และล้างที่เลือก (KBS-190)', async function () {
    await dev('clear-otp'); // เพดานต่อชั่วโมงเต็มแล้วเมื่อรันทั้งชุด
    try {
      await areaOn();
      click('#r-reload');
      await waitFor(function () { return !$('#r-reload').disabled; }, 'มอบหมายตามเขต', 12000);
      await login(MATE);
      await waitFor(function () { return Review.W.data && !Review.W.loading && poolRows().length; }, 'รายการรอแบ่ง', 12000);
      tick('#w-all', true);
      assert(Object.keys(Review.W.sel).length === Review.W.data.region.pool.length, 'เลือกทั้งหมด');
      click('#w-clear');
      assert(!Object.keys(Review.W.sel).length && !$('.r-bar'), 'ล้างที่เลือก');
    } finally { await areaOff(); }
  });

  part('session');
  test('ผู้บริหารดู Dashboard ได้', async function () {
    await login('viewer@example.com');
    await dashboard();
    assert(/ผู้บริหาร/.test(text('.s-user')), 'บทบาทผู้บริหาร');
    assert(!/จัดการคำขอ|มอบหมายงาน|งานของฉัน/.test(text('.s-nav')), 'ผู้บริหารดูได้อย่างเดียว: ' + text('.s-nav'));
  });

  test('กรรมการเห็นเมนู "งานของฉัน" กับ "ความคืบหน้าของฉัน" เท่านั้น และเรียกข้อมูลการรับสมัครตรง ๆ ไม่ได้', async function () {
    await login('reviewer@example.com');
    await waitFor(function () { return /งานของฉัน/.test(text('#main h1')); }, 'หน้างานของฉัน');
    var navIds = $$('.s-nav [data-nav]').map(function (b) { return b.getAttribute('data-nav'); });
    assert(navIds.join() === 'mywork,progress', 'เมนูของกรรมการต้องมี 2 รายการตามลำดับ: ' + navIds.join());
    assert(!/การรับสมัคร|จัดการคำขอ|มอบหมายงาน/.test(text('.s-nav')), 'กรรมการต้องไม่เห็นเมนูของผู้ดูแล: ' + text('.s-nav'));
    Staff.go('manage');
    assert(/งานของฉัน/.test(text('#main h1')), 'เปิดหน้าจัดการคำขอผ่าน URL/โค้ดไม่ได้');
    Staff.go('intake');
    await sleep(100);
    assert(!$('#s-kpis'), 'เปิดหน้าการรับสมัครผ่าน URL/โค้ดไม่ได้');
    var err = '';
    try { await server('apiIntakeDashboard', Staff.S.token); } catch (e) { err = e.message; }
    assert(/ไม่มีสิทธิ์/.test(err), 'เซิร์ฟเวอร์ต้องปฏิเสธ: ' + err);
  });

  test('จอเตี้ย (KBS-86): ผู้ดูแลเห็นเมนูครบถึงปุ่มออกจากระบบโดยไม่ต้องเลื่อน · เตี้ยกว่านั้นเลื่อนขึ้นลงได้ทางเดียว', async function () {
    await dev('clear-otp'); // ผู้ดูแลเข้าระบบครบ 5 ครั้ง/ชั่วโมงในการรันเดียว — ไม่ให้กรณีถัดไปติดเพดาน
    await login('admin@example.com');
    // เปิดหน้าเดียวกันซ้อนในกรอบตามพื้นที่หน้าเว็บของจอจริง (ใช้การเข้าระบบของแท็บนี้)
    var f = document.createElement('iframe');
    f.src = location.pathname;
    f.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1280px;height:510px';
    document.body.appendChild(f);
    var el = function (s) { return f.contentDocument.querySelector(s); };
    async function menuAt(w, h, width) {
      f.style.width = w + 'px';
      f.style.height = h + 'px';
      await waitFor(function () { return f.contentWindow.innerHeight === h && Math.round(el('.staff-sidebar').getBoundingClientRect().width) === width; }, 'เมนูที่จอ ' + w + '×' + h);
      var side = el('.staff-sidebar'), at = ' ที่จอ ' + w + '×' + h;
      Array.prototype.forEach.call(side.querySelectorAll('[data-nav], #s-collapse, #s-logout'), function (b) {
        var r = b.getBoundingClientRect();
        assert(r.height >= 44 && r.width >= 44, 'ปุ่ม ' + b.title + ' ต้องกดง่าย: ' + Math.round(r.width) + '×' + Math.round(r.height) + at);
      });
      assert(side.scrollWidth <= side.clientWidth, 'เมนูล้นแนวนอน ' + (side.scrollWidth - side.clientWidth) + 'px' + at);
      return { over: side.scrollHeight - side.clientHeight, at: at, nav: el('[data-nav="stats"]').offsetHeight };
    }
    try {
      await waitFor(function () { return el('#s-logout') && el('[data-nav="stats"]'); }, 'เมนูในกรอบ', 12000);
      // 1080p ขยาย 150% · โน้ตบุ๊ก 1366×768 · 1080p ขยาย 125% (เมนูแบบขยาย)
      for (var s of [[1280, 510, 80], [1366, 590, 80], [1536, 640, 256]]) {
        var m = await menuAt(s[0], s[1], s[2]);
        assert(m.over <= 0 && el('#s-logout').getBoundingClientRect().bottom <= s[1], 'เมนูล้น ' + m.over + 'px' + m.at);
      }
      var low = await menuAt(1280, 360, 80);
      assert(low.over > 0, 'จอเตี้ยมากเมนูต้องเลื่อนได้');
      el('#s-logout').focus(); // WebKit เลื่อนตามโฟกัสในเฟรมถัดไป ไม่ใช่ทันที
      await waitFor(function () { return el('#s-logout').getBoundingClientRect().bottom <= 360; }, 'เลื่อนถึงปุ่มออกจากระบบ');
      assert((await menuAt(1536, 800, 256)).nav === 48, 'จอสูงพอต้องเหมือนเดิม');
      // กดพับแล้วขยายเองที่จอเตี้ย: แถบเลื่อนที่โผล่ระหว่างขยายต้องไม่ค้างจนเมนูล้น
      await menuAt(1536, 640, 256);
      el('#s-collapse').click();
      await menuAt(1536, 640, 80);
      el('#s-collapse').click();
      var again = await menuAt(1536, 640, 256);
      assert(again.over <= 0 && el('#s-logout').getBoundingClientRect().bottom <= 640, 'พับแล้วขยาย เมนูล้น ' + again.over + 'px' + again.at);
      assert((await menuAt(1536, 360, 256)).over > 0, 'เมนูแบบขยายบนจอเตี้ยมากต้องเลื่อนได้ (menuAt ตรวจว่าไม่ล้นแนวนอน)');
    } finally { f.remove(); }
  });

  test('ออกจากระบบแล้ว token เดิมใช้ไม่ได้', async function () {
    await login('admin@example.com');
    var t = Staff.S.token;
    await waitFor(function () { return $('#s-live').textContent === 'เข้าสู่ระบบแล้ว'; }, 'ประกาศหลังเข้าระบบ');
    click('#s-logout');
    await waitFor(function () { return $('#s-email'); }, 'หน้าเข้าสู่ระบบ');
    assert(!sessionStorage.getItem('qa_staff_token'), 'ต้องลบ token ในแท็บ');
    await sleep(500);
    assert(!$('#s-live').textContent, 'ต้องล้างข้อความของโปรแกรมอ่านหน้าจอ (KBS-82): ' + $('#s-live').textContent);
    var err = '';
    try { await server('apiMe', t); } catch (e) { err = e.message; }
    assert(/หมดเวลาเข้าระบบ/.test(err), 'token เดิมต้องใช้ไม่ได้: ' + err);
  });

  test('session หมดอายุระหว่างใช้งาน: กลับหน้าเข้าสู่ระบบพร้อมแจ้งเตือน', async function () {
    await login('admin@example.com');
    await dashboard();
    await dev('kill-sessions');
    clearToast();
    await refresh();
    await waitFor(function () { return $('#s-email'); }, 'กลับหน้าเข้าสู่ระบบ');
    assert(/หมดเวลาเข้าระบบ/.test(toastText()), 'ต้องแจ้งหมดเวลาเข้าระบบ');
    assert(!Staff.S.me, 'ต้องล้างข้อมูลผู้ใช้');
    assert(!$('#s-live').textContent, 'ต้องล้างข้อความของโปรแกรมอ่านหน้าจอ (KBS-82): ' + $('#s-live').textContent);
  });

  test('กดรีเฟรชแล้วออกจากระบบทันที: คำตอบที่มาช้าไม่วาด Dashboard ทับหน้าเข้าสู่ระบบ (KBS-42)', async function () {
    await login('admin@example.com');
    await dashboard();
    await dev('slow', { name: 'apiIntakeDashboard', ms: 1500 });
    click('#s-refresh');
    click('#s-logout');
    await waitFor(function () { return $('#s-email'); }, 'หน้าเข้าสู่ระบบ');
    await sleep(2500); // รอให้คำตอบที่ช้ากลับมาก่อน
    assert($('#s-email'), 'ต้องอยู่หน้าเข้าสู่ระบบ');
    assert(!$('#s-kpis') && !$('.s-user'), 'Dashboard ต้องไม่โผล่ทับหน้าเข้าสู่ระบบ');
    assert(Intake.st.data === null, 'ต้องล้างข้อมูล Dashboard ในหน้าเว็บ');
    await login('viewer@example.com'); // ผู้ใช้คนถัดไปโหลดข้อมูลใหม่ได้ ไม่ค้างสถานะกำลังโหลด
    await dashboard();
  });

  test('ผู้บริหารถูกเปลี่ยนเป็นกรรมการระหว่างใช้งาน: รีเฟรชแล้วล้างตัวเลขและไปหน้า "งานของฉัน" (KBS-42)', async function () {
    await login('viewer@example.com');
    await dashboard();
    var prev = (await (await dev('staff-role', { email: 'viewer@example.com', role: 'reviewer' })).json()).prev;
    try {
      clearToast();
      click('#s-refresh');
      await waitFor(function () { return /งานของฉัน/.test(text('#main h1')); }, 'ไปหน้างานของฉัน');
      assert(!$('#s-kpis'), 'ต้องไม่เห็นตัวเลขเดิม');
      assert(Intake.st.data === null, 'ต้องล้างข้อมูล Dashboard ในหน้าเว็บ');
      assert(Staff.S.me && Staff.S.me.role === 'reviewer', 'ต้องใช้บทบาทใหม่จากเซิร์ฟเวอร์: ' + (Staff.S.me && Staff.S.me.role));
      assert(!/การรับสมัคร/.test(text('.s-nav')), 'ต้องไม่เห็นเมนูการรับสมัคร');
      assert(/สิทธิ์/.test(toastText()), 'ต้องแจ้งว่าสิทธิ์เปลี่ยน: ' + toastText());
    } finally {
      await dev('staff-role', { email: 'viewer@example.com', role: prev });
    }
  });

  // ต้องเป็นกรณีสุดท้าย รันทุกกลุ่ม
  part('*');
  test('ตลอดการรัน: ไม่มีข้อความดิบ "Error:" บนหน้าจอ และไม่ใช้กล่อง confirm/alert ของเบราว์เซอร์ (KBS-62)', async function () {
    assert(!rawErrors.length, 'ข้อความดิบบนหน้าจอ: ' + rawErrors.join(' | '));
    assert(!window.__e2eErrors.length, 'ข้อผิดพลาดของหน้าเว็บที่ไม่มีใครรับ: ' + window.__e2eErrors.join(' | '));
    assert(!nativeDialogs.length, 'กล่องของเบราว์เซอร์: ' + nativeDialogs.join(' | '));
  });

  /* ---------------- รัน + รายงาน ---------------- */
  // ของจริงส่งข้อความผิดพลาดมาเป็น "Error: …" และเบราว์เซอร์กำลังเลิกรองรับ confirm()/alert() ในกรอบของ Apps Script
  var rawErrors = [], nativeDialogs = [];
  ['alert', 'confirm', 'prompt'].forEach(function (k) { window[k] = function (m) { nativeDialogs.push(k + '(' + m + ')'); return false; }; });
  function watchRawErrors() {
    var see = function (s) { var m = /(?:\w*Error|Exception): .{0,60}/.exec(s || ''); if (m && rawErrors.indexOf(m[0]) < 0) rawErrors.push(m[0]); };
    new MutationObserver(function (list) {
      list.forEach(function (x) {
        if (x.type === 'characterData') see(x.target.data);
        else Array.prototype.forEach.call(x.addedNodes, function (n) { see(n.textContent); });
      });
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  window.__e2eErrors = [];
  window.addEventListener('error', function (e) { window.__e2eErrors.push(e.message); });
  /* ---------------- รันได้ทีละแท็บ (KBS-45) ---------------- */
  var WAIT_MAX_MS = 10 * 60 * 1000;
  function waitBox(msg) {
    var b = $('#e2e-wait');
    if (!msg) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('div');
      b.id = 'e2e-wait';
      b.setAttribute('role', 'status');
      b.style.cssText = 'position:fixed;right:12px;top:12px;z-index:999;background:#fdf4dc;color:#7a5310;border:2px solid #e0b44c;border-radius:12px;padding:12px 16px;max-width:420px;font:15px Sarabun,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.2)';
      document.body.appendChild(b);
    }
    b.textContent = msg;
  }
  async function acquire() {
    var t0 = Date.now();
    for (;;) {
      if ((await (await dev('e2e-lock')).json()).ok) { waitBox(''); window.E2E_WAITING = false; return true; }
      window.E2E_WAITING = true;
      waitBox('E2E: รอแท็บอื่นที่กำลังรัน E2E อยู่ให้จบก่อน แล้วจะเริ่มเอง (รอมาแล้ว ' + Math.round((Date.now() - t0) / 1000) + ' วินาที)');
      if (Date.now() - t0 > WAIT_MAX_MS) { waitBox(''); return false; }
      await sleep(2000);
    }
  }
  function release() { navigator.sendBeacon('/dev/e2e-unlock', new URLSearchParams({ run: RUN })); }

  async function run() {
    // รอจนหน้านิ่ง: หน้าเข้าสู่ระบบ หรือ Dashboard (กรณีรีโหลดแล้วมี token ค้าง หน้าจะขึ้น "กำลังตรวจสอบการเข้าระบบ…" ก่อน)
    await waitFor(function () { return window.Staff && ($('#s-email') || (Staff.S.me && $('#s-logout'))); }, 'หน้าเว็บโหลด', 15000);
    var list;
    try { list = picked(); } catch (e) { results.push({ name: 'เลือกกลุ่ม E2E', ok: false, error: e.message, ms: 0 }); return report(); }
    if (!(await acquire())) {
      results.push({ name: 'รอแท็บอื่นที่กำลังรัน E2E', ok: false, error: 'รอเกิน 10 นาที — ปิดแท็บ E2E อื่นแล้วรีโหลดหน้านี้', ms: WAIT_MAX_MS });
      return report();
    }
    watchRawErrors();
    var beat = setInterval(function () { dev('e2e-lock').catch(function () {}); }, 5000);
    window.addEventListener('pagehide', release);
    try {
      await dev('clear-otp'); // รันซ้ำได้โดยไม่ติดเพดานขอรหัส 5 ครั้ง/ชั่วโมง
      for (var i = 0; i < list.length; i++) {
        var t = list[i], t0 = Date.now();
        try { await t.fn(); results.push({ name: t.name, ok: true, ms: Date.now() - t0 }); }
        catch (e) { results.push({ name: t.name, ok: false, error: e.message, ms: Date.now() - t0 }); console.error('E2E ✗', t.name, e); }
      }
    } finally {
      clearInterval(beat);
      await dev('e2e-unlock').catch(function () {});
    }
    report();
  }
  function report() {
    var pass = results.filter(function (r) { return r.ok; }).length;
    window.E2E_RESULT = { pass: pass, fail: results.length - pass, results: results };
    var box = document.createElement('div');
    box.id = 'e2e-report';
    box.style.cssText = 'position:fixed;right:12px;top:12px;z-index:999;background:#fff;border:2px solid ' + (pass === results.length ? '#047857' : '#b42318') + ';border-radius:12px;padding:12px 16px;max-width:520px;max-height:80vh;overflow:auto;font:14px Sarabun,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.2)';
    box.innerHTML = '<b style="font-size:16px">E2E: ผ่าน ' + pass + '/' + results.length + '</b><ol style="padding-left:20px;margin:8px 0 0">' +
      results.map(function (r) { return '<li style="color:' + (r.ok ? '#047857' : '#b42318') + '">' + (r.ok ? '✓ ' : '✗ ') + Staff.esc(r.name) + (r.ok ? '' : '<br><small>' + Staff.esc(r.error) + '</small>') + '</li>'; }).join('') + '</ol>';
    document.body.appendChild(box);
  }
  window.addEventListener('load', function () { setTimeout(run, 300); });
})();
