/**
 * 在页面里执行 JS 并打印结果（调试用）
 * 用法: node tools/eval.js <url> "<js expression>" [waitMs]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const url = process.argv[2];
const expr = process.argv[3] || '1+1';
const wait = Number(process.argv[4] || 3000);
const PORT = 9334;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-'));
const child = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  try {
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
        if (r.ok) break;
      } catch (_) {}
      await sleep(200);
    }
    const tab = await (
      await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
    ).json();

    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m.result || m.error || {});
        pending.delete(m.id);
      }
    });
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', rej);
    });

    const send = (method, params) =>
      new Promise((resolve) => {
        const id = ++seq;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params: params || {} }));
      });

    await send('Page.enable');
    await send('Page.navigate', { url });
    await sleep(wait);

    const r = await send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    console.log(JSON.stringify(r.result ? r.result.value : r, null, 2));
    ws.close();
  } catch (e) {
    console.error('eval failed: ' + e.message);
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
