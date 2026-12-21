// แทน google.script.run ในหน้า preview: เรียกโค้ด Api.gs จริงที่รันบนเซิร์ฟเวอร์ preview (tools/serve.mjs)
// รูปแบบการเรียกเหมือนของจริง: google.script.run.withSuccessHandler(f).withFailureHandler(g).apiX(...)
(function () {
  function runner(ok, fail) {
    return new Proxy({}, {
      get: function (_, name) {
        if (name === 'withSuccessHandler') return function (f) { return runner(f, fail); };
        if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          fetch('/api/' + String(name), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
            .then(function (r) { return r.json(); })
            .then(function (r) {
              if (r.ok) { if (ok) ok(r.result); }
              else if (fail) fail(new Error(r.error));
            })
            .catch(function () { if (fail) fail(new Error('NetworkError: การเชื่อมต่อล้มเหลวเนื่องจาก HTTP 0')); });
        };
      }
    });
  }
  window.google = { script: { run: runner(null, null) } };
})();
