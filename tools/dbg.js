/**
 * 调试：导航后先取页面状态，再截图。用法同 shot.js
 * node tools/dbg.js <url> <out.png> [waitMs] [w] [h]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const url = process.argv[2] || 'http://127.0.0.1:3000/wall';
const out = process.argv[3] || path.join(os.tmpdir(), 'dbg.png');
const wait = Number(process.argv[4] || 6000);
const W = Number(process.argv[5] || 1920);
const H = Number(process.argv[6] || 1080);
const PORT = 9335;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbg-'));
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
    const logs = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m.result || m.error || {});
        pending.delete(m.id);
      }
      if (m.method === 'Runtime.consoleAPICalled') {
        logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value).join(' '));
      }
      if (m.method === 'Runtime.exceptionThrown') {
        logs.push('EXCEPTION: ' + JSON.stringify(m.params.exceptionDetails.text) + ' ' +
          (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description));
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

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Page.navigate', { url });
    await sleep(wait);

    const st = await send('Runtime.evaluate', {
      expression:
        '(function(){var f=window.wallFormation&&window.wallFormation.state;' +
        'var it=(window.wallFormation&&window.wallFormation.items)||[];' +
        'var a=it[0]||{};' +
        'var o={active:f&&f.active,pts:f&&f.points.length,sequenceIndex:f&&f.sequenceIndex,' +
        'kind:f&&f.kind,text:f&&f.text,innerW:innerWidth,innerH:innerHeight,' +
        'n:it.length,th:a.th&&Math.round(a.th),x:a.x&&Math.round(a.x),y:a.y&&Math.round(a.y),' +
        'asp:a.aspect&&Math.round(a.aspect*10)/10};' +
        'if(window.wallFormation&&window.wallFormation.debug)o.d=window.wallFormation.debug();' +
        'return JSON.stringify(o);})()',
      returnByValue: true,
    });
    console.log('state:', st.result && st.result.value);
    if (logs.length) console.log('logs:', logs.slice(0, 12).join('\n'));

    // 把大屏内部真实点云画出来，便于判断落位对不对
    const ov = await send('Runtime.evaluate', {
      expression:
        '(function(){var f=window.wallFormation.state;var c=document.createElement("canvas");' +
        'c.width=innerWidth;c.height=innerHeight;var g=c.getContext("2d");' +
        'g.fillStyle="#101010";g.fillRect(0,0,c.width,c.height);' +
        'g.fillStyle="#ff3b3b";f.points.forEach(function(p){g.beginPath();g.arc(p.x,p.y,3,0,6.283);g.fill();});' +
        'return c.toDataURL("image/png");})()',
      returnByValue: true,
    });
    if (ov.result && ov.result.value) {
      const p2 = out.replace(/\.png$/i, '') + '.pts.png';
      fs.writeFileSync(p2, Buffer.from(String(ov.result.value).split(',')[1], 'base64'));
      console.log('points: ' + p2);
    }

    // 把字形掩膜染红叠在名字上：红色露出来的地方没被名字盖住，
    // 名字溢出红区的部分就是"把笔画撑胖"的元凶。
    // 输出用半分辨率，否则 dataURL 太大会把调试通道拖死（NOMASK=1 可跳过）
    const mk = process.env.NOMASK
      ? null
      : await send('Runtime.evaluate', {
      expression:
        '(function(){var f=window.wallFormation.state;var wall=document.getElementById("wall");' +
        'var s=0.5,c=document.createElement("canvas");c.width=Math.round(innerWidth*s);' +
        'c.height=Math.round(innerHeight*s);' +
        'var g=c.getContext("2d");g.drawImage(wall,0,0,c.width,c.height);' +
        'var mw=Math.round(innerWidth*0.5),mh=Math.round(innerHeight*0.5);' +
        'var m=document.createElement("canvas");m.width=mw;m.height=mh;' +
        'var mg=m.getContext("2d",{willReadFrequently:true});' +
        'window.ShapeFactory.drawMask(mg,{kind:f.kind,text:f.text},mw,mh);' +
        'mg.globalCompositeOperation="source-in";mg.fillStyle="rgba(255,40,40,0.6)";' +
        'mg.fillRect(0,0,mw,mh);' +
        'g.drawImage(m,0,0,c.width,c.height);' +
        'return c.toDataURL("image/png");})()',
      returnByValue: true,
    });
    if (mk && mk.result && mk.result.value) {
      const p3 = out.replace(/\.png$/i, '') + '.mask.png';
      fs.writeFileSync(p3, Buffer.from(String(mk.result.value).split(',')[1], 'base64'));
      console.log('mask: ' + p3);
    }

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('saved ' + out);
    ws.close();
  } catch (e) {
    console.error('dbg failed: ' + e.message);
  } finally {
    try {
      child.kill();
    } catch (_) {}
    setTimeout(() => process.exit(), 300);
  }
})();
