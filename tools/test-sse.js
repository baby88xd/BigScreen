/**
 * 链路自检：连上 SSE → 2 秒后提交一张已有签名 → 看是否收到 sign 事件
 * 用法: node tools/test-sse.js [baseUrl]
 */
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
let got = false;

const ac = new AbortController();

(async () => {
  try {
    const res = await fetch(BASE + '/api/events', { signal: ac.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = dec.decode(value, { stream: true });
      if (!text.trim()) continue;
      text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .forEach((l) => {
          const obj = JSON.parse(l.slice(5).trim());
          console.log('[SSE]', obj.type, obj.type === 'init' ? obj.list.length + ' items' : '');
          if (obj.type === 'sign') got = true;
        });
    }
  } catch (_) {}
})();

setTimeout(async () => {
  const dir = path.join(__dirname, '..', 'data', 'signs');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
  if (!files.length) {
    console.log('[POST] 没有可用的测试图片');
    return;
  }
  const b64 = fs.readFileSync(path.join(dir, files[0])).toString('base64');
  const r = await fetch(BASE + '/api/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: 'data:image/png;base64,' + b64 }),
  });
  const j = await r.json();
  console.log('[POST] ok=' + j.ok);
}, 2000);

setTimeout(() => {
  console.log(got ? '[RESULT] PASS 实时推送正常' : '[RESULT] FAIL 没收到 sign 事件');
  ac.abort();
  process.exit(got ? 0 : 1);
}, 5000);
