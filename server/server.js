'use strict';
/**
 * 手写签到墙 - 本地零依赖服务端
 * 只用 Node 内置模块，不需要 npm install。
 *   node server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'clients', 'web');
const DATA_DIR = path.join(ROOT, 'data');
const SIGN_DIR = path.join(DATA_DIR, 'signs');
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive');
const META_FILE = path.join(DATA_DIR, 'signs.jsonl');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LOGO_FILE = path.join(DATA_DIR, 'logo.png');
const MAX_BODY = 8 * 1024 * 1024;

fs.mkdirSync(SIGN_DIR, { recursive: true });
fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

/* ---------- 设置 ---------- */
const FORM_KINDS = ['text', 'heart', 'ring', 'star', 'logo'];
const DEFAULT_FORMATION_INTERVAL = 15;
const DEFAULT_FORMATION = {
  active: false,   // 大屏当前是否处于聚拢状态
  kind: 'text',    // text | heart | ring | star | logo
  text: '十八',    // kind=text 时的文字/数字，支持换行
  fillText: '',   // 可选的造型填充文字，支持换行
  scale: 1,        // 名字大小倍率
  intervalSec: DEFAULT_FORMATION_INTERVAL,
  loop: false,
  startedAt: 0,    // 轮播从服务端收到聚拢指令时开始
};

const DEFAULT_SETTINGS = {
  showQR: true,          // 大屏右下角二维码
  showCount: true,       // 大屏右上角签到人数
  title: 'SIGN IN WALL',
  subtitle: '写下你的名字，让它飞上大屏',
  padHint: '请在此写下您的名字',
  maxItems: 300,         // 大屏最多同时显示多少个名字
  padIdleClear: 75,      // 平板空闲多少秒自动清空（防上一位挡住下一位）
  formation: DEFAULT_FORMATION,
};

function normFormation(f) {
  const src = f && typeof f === 'object' ? f : {};
  const fillText = typeof src.fillText === 'string' ? src.fillText.replace(/\r\n?/g, '\n').trim() : '';
  const intervalSec = typeof src.intervalSec === 'number' || (typeof src.intervalSec === 'string' && src.intervalSec.trim())
    ? Number(src.intervalSec)
    : NaN;
  const startedAt = Number(src.startedAt);
  return {
    active: !!src.active,
    kind: FORM_KINDS.indexOf(src.kind) >= 0 ? src.kind : 'text',
    text: Array.from(String(src.text == null ? '' : src.text)).slice(0, 240).join(''),
    fillText: Array.from(fillText).slice(0, 60).join('').trimEnd(),
    scale: Math.min(3, Math.max(0.4, Number(src.scale) || 1)),
    intervalSec: Number.isFinite(intervalSec) ? Math.min(3600, Math.max(1, Math.round(intervalSec))) : DEFAULT_FORMATION_INTERVAL,
    loop: src.loop === true,
    startedAt: Number.isSafeInteger(startedAt) && startedAt > 0 ? startedAt : 0,
  };
}

function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const out = { ...DEFAULT_SETTINGS, ...raw };
    out.formation = normFormation({ ...DEFAULT_FORMATION, ...(raw.formation || {}) });
    return out;
  } catch (_) {
    return { ...DEFAULT_SETTINGS, formation: { ...DEFAULT_FORMATION } };
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...(patch || {}) };
  next.showQR = !!next.showQR;
  next.showCount = !!next.showCount;
  next.title = String(next.title == null ? '' : next.title).slice(0, 60);
  next.subtitle = String(next.subtitle == null ? '' : next.subtitle).slice(0, 80);
  next.padHint = String(next.padHint == null ? '' : next.padHint).slice(0, 40);
  next.maxItems = Math.min(800, Math.max(20, Number(next.maxItems) || 300));
  next.padIdleClear = Math.min(1800, Math.max(10, Number(next.padIdleClear) || 75));
  next.formation = normFormation({ ...DEFAULT_FORMATION, ...(next.formation || {}) });
  writeAtomic(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

/* ---------- 局域网地址 ---------- */
function lanList() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push({ name, address: ni.address });
    }
  }
  return out;
}
function score(ip) {
  if (/^192\.168\./.test(ip)) return 3;
  if (/^10\./.test(ip)) return 2;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  return 1;
}
function bestIP() {
  const list = lanList().sort((a, b) => score(b.address) - score(a.address));
  return list[0] ? list[0].address : '127.0.0.1';
}
const LAN_IP = bestIP();
const BASE_URL = `http://${LAN_IP}:${PORT}`;

/* ---------- SSE 客户端池 ---------- */
const clients = new Set();
function broadcast(obj) {
  const payload = `data: ${JSON.stringify(obj)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch (_) {
      clients.delete(res);
    }
  }
}
setInterval(() => {
  for (const res of clients) {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      clients.delete(res);
    }
  }
}, 15000).unref();

/* ---------- 工具 ---------- */
function sendJSON(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('  文件删除失败:', file, err.message);
  }
}

function writeDurably(file, data) {
  const fd = fs.openSync(file, 'wx');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function writeAtomic(file, data) {
  const temp = file + '.' + newId() + '.tmp';
  try {
    writeDurably(temp, data);
    fs.renameSync(temp, file);
  } finally {
    removeFile(temp);
  }
}

function readMeta() {
  let raw;
  try {
    raw = fs.readFileSync(META_FILE, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('签到索引缺失: ' + META_FILE);
    throw err;
  }
  return raw.split('\n').filter((line) => line.trim()).map((line) => {
    const item = JSON.parse(line);
    if (!item || !item.id) throw new Error('签到索引含有无效记录: ' + META_FILE);
    return { ...item, url: `/signs/${item.id}.png` };
  });
}

function encodeMeta(list) {
  const body = list
    .map((x) => JSON.stringify({ id: x.id, ts: x.ts, name: x.name || '' }))
    .join('\n');
  return body ? body + '\n' : '';
}

function writeMeta(list) {
  writeAtomic(META_FILE, encodeMeta(list));
}

function signFiles() {
  return fs.readdirSync(SIGN_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.png'))
    .map((entry) => entry.name);
}

function archiveSigns() {
  const meta = readMeta();
  const files = signFiles();
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dest = fs.mkdtempSync(path.join(ARCHIVE_DIR, stamp + '-'));
  try {
    for (const file of files) fs.copyFileSync(path.join(SIGN_DIR, file), path.join(dest, file));
    writeAtomic(path.join(dest, 'signs.jsonl'), encodeMeta(meta));
    // 归档就绪后再提交清屏。中断时，活动索引或归档里始终有一份记录。
    writeMeta([]);
  } catch (err) {
    try {
      fs.rmSync(dest, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.warn('  未完成的归档:', dest, cleanupErr.message);
    }
    throw err;
  }
  for (const file of files) removeFile(path.join(SIGN_DIR, file));
  return { moved: files.length, archive: dest };
}
function serveFile(res, filePath) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    // 页面与样式脚本不缓存，改完刷新即生效；图片可以缓存
    const noCache = ext === '.html' || ext === '.js' || ext === '.css';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-store' : 'public, max-age=300',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}
function safeJoin(base, target) {
  const p = path.normalize(path.join(base, target));
  if (!p.startsWith(base)) return null;
  return p;
}

/* ---------- 路由 ---------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  // 允许局域网内任意来源（同源为主，这里放开便于调试）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    /* --- 配置 --- */
    if (pathname === '/api/config') {
      sendJSON(res, 200, {
        lanIp: LAN_IP,
        port: PORT,
        baseUrl: BASE_URL,
        padUrl: `${BASE_URL}/pad`,
        wallUrl: `${BASE_URL}/wall`,
        count: readMeta().length,
        hasLogo: fs.existsSync(LOGO_FILE),
        settings: readSettings(),
      });
      return;
    }

    /* --- 设置读写 --- */
    if (pathname === '/api/settings') {
      if (req.method === 'POST') {
        const raw = await readBody(req, 64 * 1024);
        let patch;
        try {
          patch = JSON.parse(raw.toString('utf8') || '{}');
        } catch (_) {
          sendJSON(res, 400, { ok: false, error: 'invalid json' });
          return;
        }
        const next = writeSettings(patch);
        broadcast({ type: 'settings', data: next });
        sendJSON(res, 200, { ok: true, settings: next });
      } else {
        sendJSON(res, 200, readSettings());
      }
      return;
    }

    /* --- 聚拢造型 --- */
    if (pathname === '/api/gather' && req.method === 'POST') {
      const raw = await readBody(req, 64 * 1024);
      let body = {};
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch (_) {
        sendJSON(res, 400, { ok: false, error: 'invalid json' });
        return;
      }
      const cur = readSettings();
      const formation = { ...cur.formation, ...body, active: true, startedAt: Date.now() };
      const next = writeSettings({ formation });
      broadcast({ type: 'gather', formation: next.formation, serverTime: Date.now() });
      sendJSON(res, 200, { ok: true, formation: next.formation });
      return;
    }

    /* --- 散开 --- */
    if (pathname === '/api/scatter' && req.method === 'POST') {
      const cur = readSettings();
      const next = writeSettings({ formation: { ...cur.formation, active: false, startedAt: 0 } });
      broadcast({ type: 'scatter' });
      sendJSON(res, 200, { ok: true, formation: next.formation });
      return;
    }

    /* --- 造型图片（校徽 / LOGO） --- */
    if (pathname === '/api/logo' && req.method === 'POST') {
      const raw = await readBody(req, 4 * 1024 * 1024);
      let body = {};
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch (_) {
        sendJSON(res, 400, { ok: false, error: 'invalid json' });
        return;
      }
      const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(body.image || '');
      if (!m) {
        sendJSON(res, 400, { ok: false, error: 'image must be png/jpeg base64' });
        return;
      }
      const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
      if (buf.length < 200) {
        sendJSON(res, 400, { ok: false, error: 'image too small' });
        return;
      }
      writeAtomic(LOGO_FILE, buf);
      sendJSON(res, 200, { ok: true, size: buf.length });
      return;
    }

    /* --- 造型图片读取 --- */
    if (pathname === '/logo.png') {
      serveFile(res, LOGO_FILE);
      return;
    }

    /* --- SSE 事件流 --- */
    if (pathname === '/api/events') {
      const snapshot = { type: 'init', list: readMeta(), settings: readSettings(), serverTime: Date.now() };
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      clients.add(res);
      // 连上先补发全量，刷新页面不丢历史；settings 一起带上，大屏能直接恢复聚拢状态
      res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      req.on('close', () => clients.delete(res));
      return;
    }

    /* --- 已签到列表 --- */
    if (pathname === '/api/list') {
      const meta = readMeta();
      sendJSON(res, 200, { count: meta.length, list: meta });
      return;
    }

    /* --- 提交签名 --- */
    if (pathname === '/api/sign' && req.method === 'POST') {
      const raw = await readBody(req);
      let payload;
      try {
        payload = JSON.parse(raw.toString('utf8'));
      } catch (_) {
        sendJSON(res, 400, { ok: false, error: 'invalid json' });
        return;
      }
      const dataUrl = payload && payload.image;
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl || '');
      if (!m) {
        sendJSON(res, 400, { ok: false, error: 'image must be data:image/png;base64' });
        return;
      }
      const buf = Buffer.from(m[1].replace(/\s/g, ''), 'base64');
      if (buf.length < 200) {
        sendJSON(res, 400, { ok: false, error: 'image too small' });
        return;
      }
      const id = newId();
      const ts = Date.now();
      const meta = { id, ts, name: String(payload.name || '').slice(0, 40) };
      const list = readMeta();
      const file = path.join(SIGN_DIR, `${id}.png`);
      writeAtomic(file, buf);
      try {
        writeMeta([...list, meta]);
      } catch (err) {
        removeFile(file);
        throw err;
      }
      const item = { ...meta, url: `/signs/${id}.png` };
      broadcast({ type: 'sign', item });
      sendJSON(res, 200, { ok: true, item });
      return;
    }

    /* --- 清屏（归档而非删除） --- */
    if (pathname === '/api/clear' && req.method === 'POST') {
      const archive = archiveSigns();
      broadcast({ type: 'clear' });
      sendJSON(res, 200, { ok: true, ...archive });
      return;
    }

    /* --- 撤销最后一个 --- */
    if (pathname === '/api/undo' && req.method === 'POST') {
      const meta = readMeta();
      if (!meta.length) {
        sendJSON(res, 200, { ok: true, removed: null });
        return;
      }
      const last = meta[meta.length - 1];
      writeMeta(meta.slice(0, -1));
      removeFile(path.join(SIGN_DIR, `${last.id}.png`));
      broadcast({ type: 'undo', id: last.id });
      sendJSON(res, 200, { ok: true, removed: last });
      return;
    }

    /* --- 删除指定签到 --- */
    if (pathname === '/api/delete' && req.method === 'POST') {
      const raw = await readBody(req, 64 * 1024);
      let body;
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch (_) {
        sendJSON(res, 400, { ok: false, error: 'invalid json' });
        return;
      }
      const id = String(body.id || '');
      if (!id) {
        sendJSON(res, 400, { ok: false, error: 'id required' });
        return;
      }
      const meta = readMeta();
      const idx = meta.findIndex((x) => x.id === id);
      if (idx < 0) {
        sendJSON(res, 404, { ok: false, error: 'not found' });
        return;
      }
      const removed = meta[idx];
      meta.splice(idx, 1);
      writeMeta(meta);
      removeFile(path.join(SIGN_DIR, `${id}.png`));
      broadcast({ type: 'delete', id });
      sendJSON(res, 200, { ok: true, removed });
      return;
    }

    /* --- 修改备注名 --- */
    if (pathname === '/api/rename' && req.method === 'POST') {
      const raw = await readBody(req, 64 * 1024);
      let body;
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch (_) {
        sendJSON(res, 400, { ok: false, error: 'invalid json' });
        return;
      }
      const id = String(body.id || '');
      const name = String(body.name == null ? '' : body.name).slice(0, 40);
      const meta = readMeta();
      const item = meta.find((x) => x.id === id);
      if (!item) {
        sendJSON(res, 404, { ok: false, error: 'not found' });
        return;
      }
      item.name = name;
      writeMeta(meta);
      broadcast({ type: 'rename', id, name });
      sendJSON(res, 200, { ok: true, item });
      return;
    }

    /* --- 签名图片 --- */
    if (pathname.startsWith('/signs/')) {
      const f = safeJoin(SIGN_DIR, pathname.slice('/signs/'.length));
      if (!f) {
        res.writeHead(403);
        res.end();
        return;
      }
      serveFile(res, f);
      return;
    }

    /* --- 页面 --- */
    const pages = { '/': 'index.html', '/pad': 'pad.html', '/wall': 'wall.html', '/admin': 'admin.html' };
    if (pages[pathname]) {
      serveFile(res, path.join(WEB_DIR, pages[pathname]));
      return;
    }

    /* --- 静态资源 --- */
    const f = safeJoin(WEB_DIR, pathname);
    if (f) {
      serveFile(res, f);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (e) {
    sendJSON(res, 500, { ok: false, error: String(e && e.message) });
  }
});

if (!fs.existsSync(META_FILE) && !signFiles().length) writeMeta([]);

server.listen(PORT, '0.0.0.0', () => {
  const line = '='.repeat(58);
  console.log('\n' + line);
  console.log('  手写签到墙 已启动');
  console.log(line);
  console.log(`  大屏展示 : http://localhost:${PORT}/wall`);
  console.log(`  平板签到 : ${BASE_URL}/pad`);
  console.log(`  后台管理 : http://localhost:${PORT}/admin`);
  console.log(`  数据目录 : ${DATA_DIR}`);
  console.log(line);
  const others = lanList().filter((x) => x.address !== LAN_IP);
  if (others.length) {
    console.log('  其他网卡地址（如果上面那个连不上，换这些试试）:');
    others.forEach((x) => console.log(`    ${x.address}  (${x.name})`));
  }
  console.log('  平板和大屏电脑需在同一个 WiFi / 局域网内');
  console.log('  关闭此窗口即停止服务\n');

  // 双击启动脚本时自动打开大屏页；带 --no-open 可关闭
  if (!process.argv.includes('--no-open')) {
    try {
      if (process.platform === 'win32') {
        require('child_process').exec(`start "" "http://localhost:${PORT}/wall"`);
      } else if (process.platform === 'darwin') {
        require('child_process').exec(`open "http://localhost:${PORT}/wall"`);
      }
    } catch (_) {}
  }
});
