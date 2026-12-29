import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export async function launch(profile, port) {
  const p = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--hide-scrollbars', '--lang=th', 'about:blank'], { stdio: 'ignore' });
  let list; for (let i = 0; i < 60; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.some(t => t.type === 'page')) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let n = 0; const wait = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const w = wait.get(m.id); wait.delete(m.id); m.error ? w[1](new Error(JSON.stringify(m.error))) : w[0](m.result); } };
  const send = (method, params = {}) => new Promise((a, b) => { wait.set(++n, [a, b]); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable');
  return { p, send, ev, close: async () => { try { await send('Browser.close'); } catch {} p.kill(); } };
}
