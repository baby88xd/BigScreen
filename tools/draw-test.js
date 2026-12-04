/**
 * 在手写页模拟绘制，验证笔锋效果
 * 用法: node tools/draw-test.js [url] [out.png]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const url = process.argv[2] || 'http://127.0.0.1:3000/pad';
const out = process.argv[3] || path.join(os.tmpdir(), 'draw.png');
const PORT = 9335;
const W = Number(process.argv[4] || 1024);
const H = Number(process.argv[5] || 768);
const BASE = new URL(url).origin;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-'));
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
    await send('Page.navigate', { url });
    await sleep(2200);

    // 笔画 1：慢速曲线（应该更粗、有粗细变化）
    const slow = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      slow.push({
        x: W * 0.14 + t * W * 0.72,
        y: H * 0.34 + Math.sin(t * Math.PI * 2.2) * H * 0.11 * (1 - t * 0.35),
      });
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: slow[0].x,
      y: slow[0].y,
      button: 'left',
      clickCount: 1,
      buttons: 1,
    });
    for (const p of slow) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p.x,
        y: p.y,
        button: 'left',
        buttons: 1,
      });
      await sleep(9);
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: slow[slow.length - 1].x,
      y: slow[slow.length - 1].y,
      button: 'left',
      clickCount: 1,
      buttons: 0,
    });

    await sleep(300);

    // 笔画 2：快速折线（应该更细）
    const fast = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      fast.push({
        x: W * 0.18 + t * W * 0.64,
        y: H * 0.66 + (i % 2 === 0 ? -H * 0.07 : H * 0.07),
      });
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: fast[0].x,
      y: fast[0].y,
      button: 'left',
      clickCount: 1,
      buttons: 1,
    });
    for (const p of fast) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p.x,
        y: p.y,
        button: 'left',
        buttons: 1,
      });
      await sleep(1);
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: fast[fast.length - 1].x,
      y: fast[fast.length - 1].y,
      button: 'left',
      clickCount: 1,
      buttons: 0,
    });

    await sleep(500);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('saved ' + out);

    // 可选：画完直接点「确认签到」，验证提交链路
    if (process.argv[6] === 'submit') {
      const before = await (await fetch(BASE + '/api/list')).json();
      await send('Runtime.evaluate', {
        expression: "document.getElementById('btnSubmit').click()",
      });
      await sleep(1800);
      const after = await (await fetch(BASE + '/api/list')).json();
      console.log('submit: ' + before.count + ' -> ' + after.count);
      console.log(after.count > before.count ? 'PASS 提交成功' : 'FAIL 数量没变化');
    }

    ws.close();
  } catch (e) {
    console.error('failed: ' + e.message);
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
