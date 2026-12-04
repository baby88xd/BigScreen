/**
 * 验证「实时推送 + 飞入动画」
 * 用法: node tools/wall-live-test.js [baseUrl] [outPrefix]
 * 产出两张图: xxx-fly.png（飞行中）、xxx-settled.png（到位后）
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const prefix = process.argv[3] || path.join(os.tmpdir(), 'wall-live');
const PORT = 9336;
const W = 1920;
const H = 1080;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'walllive-'));
const child = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--window-size=' + W + ',' + (H + 138),
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postOne() {
  const dir = path.join(__dirname, '..', 'data', 'signs');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
  if (!files.length) throw new Error('data/signs 里没有图片');
  const b64 = fs.readFileSync(path.join(dir, files[0])).toString('base64');
  const r = await fetch(BASE + '/api/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: 'data:image/png;base64,' + b64 }),
  });
  return r.json();
}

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
      await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(BASE + '/wall')}`, {
        method: 'PUT',
      })
    ).json();

    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m.result || {});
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
    await send('Emulation.setDeviceMetricsOverride', {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Page.navigate', { url: BASE + '/wall' });
    await sleep(4000); // 等历史名字全部到位

    await postOne();
    await sleep(420); // 飞行中

    let shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(prefix + '-fly.png', Buffer.from(shot.data, 'base64'));
    console.log('saved ' + prefix + '-fly.png');

    await sleep(1600); // 到位后
    shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(prefix + '-settled.png', Buffer.from(shot.data, 'base64'));
    console.log('saved ' + prefix + '-settled.png');

    ws.close();
  } catch (e) {
    console.error('failed: ' + e.message);
    process.exitCode = 1;
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
