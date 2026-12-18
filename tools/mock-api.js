// API จำลองสำหรับ preview — เก็บข้อมูลใน localStorage ของเบราว์เซอร์
// ฟังก์ชันชื่อเดียวกับ src/Api.gs และตรวจเงื่อนไขหลัก ๆ แบบเดียวกัน
(function () {
  if (/[?&]page=apply/.test(location.search)) BOOT.page = 'apply';
  var KEY = 'qa_mock_db';
  function db() { try { return JSON.parse(localStorage.getItem(KEY)) || { apps: {}, seq: {} }; } catch (e) { return { apps: {}, seq: {} }; } }
  function save(d) { localStorage.setItem(KEY, JSON.stringify(d)); }
  function now() {
    var d = new Date(), p = function (n) { return ('0' + n).slice(-2); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function norm(e) {
    e = String(e || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
    return e;
  }
  function award(id) { for (var i = 0; i < BOOT.awards.length; i++) if (BOOT.awards[i].id === id) return BOOT.awards[i]; throw new Error('ไม่พบประเภทรางวัล'); }
  function own(d, email, id) {
    var a = d.apps[id];
    if (!a || a.email !== norm(email)) throw new Error('ไม่พบคำขอนี้ในอีเมลของคุณ');
    return a;
  }
  function sum(a) { return qaSummary(award(a.award), { applicant: a.data.applicant, answers: a.data.answers, files: a.files }, BOOT.refMs, BOOT.levelPct); }
  function row(a) {
    return { id: a.id, award: a.award, status: a.status, name: a.data.applicant.name || '', productName: a.data.applicant.productName || '',
      updatedAt: a.updatedAt, submittedAt: a.submittedAt || '', scoreLo: a.scoreLo || 0, scoreHi: a.scoreHi || 0 };
  }
  function copy(x) { return JSON.parse(JSON.stringify(x)); }

  window.MOCK_API = {
    apiLogin: function (email) {
      var e = norm(email), d = db();
      var apps = Object.keys(d.apps).map(function (k) { return d.apps[k]; }).filter(function (a) { return a.email === e; }).map(row);
      apps.sort(function (x, y) { return String(y.updatedAt).localeCompare(String(x.updatedAt)); });
      return { email: e, apps: apps, window: BOOT.window };
    },
    apiCreateApp: function (email, awardId) {
      var e = norm(email), aw = award(awardId), d = db();
      d.seq[aw.code] = (d.seq[aw.code] || 0) + 1;
      var id = 'QA' + String(BOOT.settings.awardYear).slice(-2) + '-' + aw.code + '-' + ('000' + d.seq[aw.code]).slice(-4);
      d.apps[id] = { id: id, award: aw.id, status: 'ร่าง', email: e, createdAt: now(), updatedAt: now(), data: { applicant: {}, answers: {}, consent: false }, files: {} };
      save(d);
      return { id: id };
    },
    apiGetApp: function (email, id) {
      var a = own(db(), email, id);
      return copy({ id: a.id, award: a.award, status: a.status, createdAt: a.createdAt, updatedAt: a.updatedAt, submittedAt: a.submittedAt || '', data: a.data, files: a.files });
    },
    apiSaveApp: function (email, id, data) {
      var d = db(), a = own(d, email, id);
      if (a.status === 'ส่งแล้ว') throw new Error('คำขอนี้ส่งแล้ว แก้ไขไม่ได้');
      a.data = copy(data);
      var s = sum(a);
      a.scoreLo = s.lo; a.scoreHi = s.hi; a.updatedAt = now();
      save(d);
      return { updatedAt: a.updatedAt };
    },
    apiSubmit: function (email, id, data) {
      var d = db(), a = own(d, email, id);
      if (a.status === 'ส่งแล้ว') throw new Error('คำขอนี้ส่งแล้ว');
      a.data = copy(data);
      if (!a.data.consent) throw new Error('กรุณาทำเครื่องหมายรับรองข้อมูลก่อนส่ง');
      var s = sum(a);
      if (s.gates.ok < s.gates.total) throw new Error('คุณสมบัติเบื้องต้นยังไม่ครบ');
      if (s.disqualify.length) throw new Error('มีข้อที่เข้าข่ายตัดสิทธิ์: ข้อ ' + s.disqualify.join(', '));
      if (s.missingRequiredFiles.length) throw new Error('ยังไม่ได้แนบไฟล์ที่จำเป็น');
      a.status = 'ส่งแล้ว'; a.submittedAt = a.updatedAt = now(); a.scoreLo = s.lo; a.scoreHi = s.hi;
      save(d);
      console.log('[mock] ส่งอีเมลยืนยันไปที่ ' + a.email);
      return { submittedAt: a.submittedAt, scoreLo: s.lo, scoreHi: s.hi };
    },
    apiUpload: function (email, id, slot, name, mime, b64) {
      var d = db(), a = own(d, email, id);
      if (a.status === 'ส่งแล้ว') throw new Error('คำขอนี้ส่งแล้ว แนบไฟล์เพิ่มไม่ได้');
      var bytes = Math.floor(String(b64).length * 3 / 4);
      if (bytes > BOOT.maxFileMb * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 10 MB');
      var f = { id: 'f' + Date.now() + Math.floor(Math.random() * 1000), name: name, sizeKb: Math.round(bytes / 1024), url: '#mock-file' };
      (a.files[slot] = a.files[slot] || []).push(f);
      a.updatedAt = now();
      save(d);
      return { slot: slot, file: f };
    },
    apiDeleteFile: function (email, id, fileId) {
      var d = db(), a = own(d, email, id);
      if (a.status === 'ส่งแล้ว') throw new Error('คำขอนี้ส่งแล้ว ลบไฟล์ไม่ได้');
      Object.keys(a.files).forEach(function (k) { a.files[k] = a.files[k].filter(function (f) { return f.id !== fileId; }); });
      save(d);
      return { ok: true };
    }
  };
})();
