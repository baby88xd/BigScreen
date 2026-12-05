/**
 * 聚拢链路测试：开大屏 → 等待 → 下发聚拢 → 截图 → 下发散开 → 截图
 * 用法: node tools/formation-test.js [baseUrl] [text]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const BASE = process.argv[2] || 'http://127.0.0.1:3001';
const TEXT = process.argv[3] || '十八';
const W = 1920;
const H = 1080;
const PORT = 9336;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'form-'));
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
      await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`, {
        method: 'PUT',
      })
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

    const shot = async (name) => {
      const s = await send('Page.captureScreenshot', { format: 'png' });
      const p = path.join(os.tmpdir(), name);
      fs.writeFileSync(p, Buffer.from(s.data, 'base64'));
      console.log('saved ' + p);
    };
    const state = async (label) => {
      const r = await send('Runtime.evaluate', {
        expression:
          '(function(){var f=window.wallFormation.state;var it=window.wallFormation.items;' +
          'var st={};it.forEach(function(i){st[i.state]=(st[i.state]||0)+1});' +
          'return JSON.stringify({active:f.active,kind:f.kind,text:f.text,n:it.length,states:st,' +
          'sequenceIndex:f.sequenceIndex,th:Math.round(f.nameTh||0)});})()',
        returnByValue: true,
      });
      console.log(label + ': ' + (r.result && r.result.value));
    };
    const post = async (p, body) => {
      const r = await fetch(BASE + p, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      return r.json();
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Page.navigate', { url: BASE + '/wall' });
    await sleep(6000);
    await state('floating');

    console.log('gather ->', JSON.stringify(await post('/api/gather', { kind: 'text', text: TEXT, scale: 1 })));
    await sleep(3200);
    await state('gathered');
    await shot('live-gather.png');

    // 聚拢状态下新来一个人，应该直接飞进空位，其他人不乱动
    const list = await (await fetch(BASE + '/api/list')).json();
    const src = list.list.length ? list.list[0].url : null;
    if (src) {
      const buf = Buffer.from(await (await fetch(BASE + src)).arrayBuffer());
      const r = await fetch(BASE + '/api/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: 'data:image/png;base64,' + buf.toString('base64') }),
      });
      console.log('sign while gathered ->', r.status, JSON.stringify(await r.json()).slice(0, 90));
    }
    await sleep(1800);
    await state('after-new-sign');
    await shot('live-new-sign.png');

    console.log('scatter ->', JSON.stringify(await post('/api/scatter')));
    await sleep(3000);
    await state('scattered');
    await shot('live-scatter.png');

    ws.close();
  } catch (e) {
    console.error('test failed: ' + e.message);
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
