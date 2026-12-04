/**
 * 用 Edge 的 CDP 截图（能真实等待动画/图片加载，headless --screenshot 做不到）
 * 用法: node tools/shot.js <url> <out.png> [waitMs] [width] [height]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const url = process.argv[2] || 'http://127.0.0.1:3000/wall';
const out = process.argv[3] || path.join(os.tmpdir(), 'shot.png');
const wait = Number(process.argv[4] || 4000);
const W = Number(process.argv[5] || 1920);
const H = Number(process.argv[6] || 1080);
const PORT = 9333;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));

const child = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--window-size=' + W + ',' + (H + 138),
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitPort() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return;
    } catch (_) {}
    await sleep(200);
  }
  throw new Error('devtools port not ready');
}

(async () => {
  try {
    await waitPort();
    const tab = await (
      await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, {
        method: 'PUT',
      })
    ).json();

    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg.result || {});
        pending.delete(msg.id);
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
    await send('Page.navigate', { url });

    await sleep(wait);

    const shotParams = { format: 'png', captureBeyondViewport: false };
    // 可选局部截图：第 7 个参数 "x,y,w,h"
    const clipArg = process.argv[7];
    if (clipArg) {
      const p = clipArg.split(',').map(Number);
      if (p.length === 4 && p.every((n) => !isNaN(n))) {
        shotParams.clip = { x: p[0], y: p[1], width: p[2], height: p[3], scale: 2 };
      }
    }

    const shot = await send('Page.captureScreenshot', shotParams);
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('saved ' + out + ' (' + W + 'x' + H + ')');
    ws.close();
  } catch (e) {
    console.error('shot failed: ' + e.message);
    process.exitCode = 1;
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
