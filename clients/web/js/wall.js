(function () {
  'use strict';

  const canvas = document.getElementById('wall');
  const ctx = canvas.getContext('2d');
  const countEl = document.getElementById('count');
  const offlineEl = document.getElementById('offline');
  const qrUrlEl = document.getElementById('qrUrl');

  const SPRITE_H = 300; // 精灵基准高度（用于统一发光尺度）

  const settings = {
    showQR: true,
    showCount: true,
    title: 'SIGN IN WALL',
    subtitle: '写下你的名字，让它飞上大屏',
    maxItems: 300,
  };

  let W = 0;
  let H = 0;
  let DPR = 1;
  let bg = null;
  let total = 0;

  const items = [];
  const queue = [];

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  /* ---------------- 设置 ---------------- */
  function applySettings(s) {
    if (!s) return;
    Object.keys(settings).forEach(function (k) {
      if (s[k] !== undefined) settings[k] = s[k];
    });

    const logo = document.getElementById('logo');
    const sub = document.getElementById('sub');
    if (logo) logo.textContent = settings.title;
    if (sub) sub.textContent = settings.subtitle;

    const qrBox = document.getElementById('qrBox');
    if (qrBox) qrBox.classList.toggle('hide', !settings.showQR);

    const hudRight = document.querySelector('.hud-right');
    if (hudRight) hudRight.style.display = settings.showCount ? '' : 'none';
  }

  /* ---------------- 尺寸 / 背景 ---------------- */
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildBg();
  }

  function buildBg() {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext('2d');
    g.setTransform(DPR, 0, 0, DPR, 0, 0);

    const lg = g.createLinearGradient(0, 0, W * 0.4, H);
    lg.addColorStop(0, '#03070f');
    lg.addColorStop(0.45, '#061027');
    lg.addColorStop(1, '#02050d');
    g.fillStyle = lg;
    g.fillRect(0, 0, W, H);

    const rg = g.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.46, Math.max(W, H) * 0.72);
    rg.addColorStop(0, 'rgba(32, 84, 205, 0.30)');
    rg.addColorStop(0.45, 'rgba(18, 52, 145, 0.13)');
    rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);

    g.strokeStyle = 'rgba(84, 142, 240, 0.055)';
    g.lineWidth = 1;
    const step = 96;
    g.beginPath();
    for (let x = 0; x < W; x += step) {
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, H);
    }
    for (let y = 0; y < H; y += step) {
      g.moveTo(0, y + 0.5);
      g.lineTo(W, y + 0.5);
    }
    g.stroke();

    // 柔和光斑，避免背景过于平板
    const glow = (cx, cy, r, color) => {
      const rg2 = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg2.addColorStop(0, color);
      rg2.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg2;
      g.fillRect(0, 0, W, H);
    };
    glow(W * 0.22, H * 0.75, Math.max(W, H) * 0.42, 'rgba(40, 95, 220, 0.10)');
    glow(W * 0.82, H * 0.22, Math.max(W, H) * 0.38, 'rgba(30, 70, 190, 0.09)');

    bg = c;
  }

  /* ---------------- 发光精灵 ---------------- */
  function makeSprite(img) {
    const scale = SPRITE_H / img.height;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = SPRITE_H;
    const pad = 56;
    const c = document.createElement('canvas');
    c.width = w + pad * 2;
    c.height = h + pad * 2;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';

    // 三层叠加：宽光晕 → 紧光晕 → 清晰本体
    g.shadowColor = 'rgba(60, 140, 255, 0.55)';
    g.shadowBlur = 52;
    g.drawImage(img, pad, pad, w, h);

    g.shadowColor = 'rgba(90, 170, 255, 0.8)';
    g.shadowBlur = 24;
    g.drawImage(img, pad, pad, w, h);

    g.shadowColor = 'rgba(170, 215, 255, 0.95)';
    g.shadowBlur = 9;
    g.drawImage(img, pad, pad, w, h);

    g.shadowBlur = 0;
    g.drawImage(img, pad, pad, w, h);

    return { canvas: c, baseH: h };
  }

  /* ---------------- 位置 ---------------- */
  function pickPos(w, h) {
    const mx = w / 2 + W * 0.055;
    const topPad = h / 2 + H * 0.155;
    const botPad = h / 2 + H * 0.075;
    const qrX = W - 300;
    const qrY = H - 300;
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < 14; i++) {
      const x = mx + Math.random() * Math.max(1, W - mx * 2);
      const y = topPad + Math.random() * Math.max(1, H - topPad - botPad);
      // 右下角留给二维码
      if (x > qrX && y > qrY) continue;
      let minD = Infinity;
      for (let j = 0; j < items.length; j++) {
        const d = Math.hypot(items[j].x - x, items[j].y - y);
        if (d < minD) minD = d;
      }
      const score = (items.length ? minD : 1e9) * (0.72 + Math.random() * 0.55);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
    return best || { x: W / 2, y: H / 2 };
  }

  /* ---------------- 添加签名 ---------------- */
  function enqueue(meta, animate) {
    queue.push({ meta, animate });
  }

  function loadOne(meta, animate) {
    const img = new Image();
    img.onload = function () {
      const sprite = makeSprite(img);
      const aspect = img.width / img.height;

      let th = H * (0.052 + Math.random() * 0.072);
      const maxW = W * 0.34;
      if (th * aspect > maxW) th = maxW / aspect;
      th = Math.max(th, 18);

      // 精灵画布含发光留白（约 0.31 * th），算位置时要把这块算进去，否则会贴边
      const padK = 92 / SPRITE_H;
      const pos = pickPos(th * aspect + th * padK, th * (1 + padK));
      const it = {
        id: meta.id,
        sprite: sprite,
        aspect: aspect,
        th: th,
        x: pos.x,
        y: pos.y,
        tx: pos.x,
        ty: pos.y,
        sx: pos.x,
        sy: pos.y,
        vx: (Math.random() - 0.5) * 0.22,
        vy: (Math.random() - 0.5) * 0.22,
        rot: (Math.random() - 0.5) * 0.15,
        alpha: 1,
        baseAlpha: 0.5 + Math.random() * 0.5,
        state: 'float',
        t0: 0,
        dur: 1,
      };

      if (animate) {
        it.state = 'fly';
        it.x = W * 0.5 + (Math.random() - 0.5) * W * 0.26;
        it.y = H + 200;
        it.sx = it.x;
        it.sy = it.y;
        it.alpha = 0;
        it.t0 = performance.now() + Math.random() * 90;
        it.dur = 880 + Math.random() * 520;
      }

      items.push(it);
      if (items.length > settings.maxItems) items.shift();
    };
    img.onerror = function () {
      /* 忽略单张加载失败 */
    };
    img.src = meta.url;
  }

  function pump() {
    let n = 0;
    while (queue.length && n < 3) {
      const q = queue.shift();
      loadOne(q.meta, q.animate);
      n++;
    }
  }

  /* ---------------- 绘制 ---------------- */
  function drawItem(it, scale) {
    const sp = it.sprite;
    const k = (it.th / sp.baseH) * scale;
    const w = sp.canvas.width * k;
    const h = sp.canvas.height * k;
    ctx.save();
    ctx.globalAlpha = clamp(it.alpha, 0, 1) * (it.baseAlpha == null ? 1 : it.baseAlpha);
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    ctx.drawImage(sp.canvas, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  let last = 0;
  function loop(now) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (bg) ctx.drawImage(bg, 0, 0, W, H);

    pump();

    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];

      if (it.state === 'out') {
        it.alpha -= 0.035;
        if (it.alpha <= 0) {
          items.splice(i, 1);
          continue;
        }
        drawItem(it, 1);
        continue;
      }

      if (it.state === 'fly') {
        const p = clamp((now - it.t0) / it.dur, 0, 1);
        const e = easeOutCubic(p);
        it.x = it.sx + (it.tx - it.sx) * e;
        it.y = it.sy + (it.ty - it.sy) * e;
        it.alpha = Math.min(1, p * 2.4);
        if (p >= 1) {
          it.state = 'float';
          it.x = it.tx;
          it.y = it.ty;
          it.alpha = 1;
        }
        drawItem(it, 0.62 + 0.38 * e);
        continue;
      }

      // 漂移
      it.x += it.vx;
      it.y += it.vy;
      const hw = (it.th * it.aspect) / 2;
      const hh = it.th / 2;
      if (it.x < hw) {
        it.x = hw;
        it.vx = Math.abs(it.vx);
      } else if (it.x > W - hw) {
        it.x = W - hw;
        it.vx = -Math.abs(it.vx);
      }
      if (it.y < hh + 6) {
        it.y = hh + 6;
        it.vy = Math.abs(it.vy);
      } else if (it.y > H - hh - 6) {
        it.y = H - hh - 6;
        it.vy = -Math.abs(it.vy);
      }
      drawItem(it, 1);
    }

    last = now;
    requestAnimationFrame(loop);
  }

  /* ---------------- 实时事件 ---------------- */
  function removeById(id) {
    // 已上屏的淡出
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].id === id) {
        items[i].state = 'out';
        break;
      }
    }
    // 还在排队没加载的，直接扔掉
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].meta && queue[i].meta.id === id) queue.splice(i, 1);
    }
    total = Math.max(0, total - 1);
    countEl.textContent = String(total);
  }

  function connect() {
    const es = new EventSource('/api/events');

    es.onopen = function () {
      offlineEl.classList.remove('show');
    };

    es.onerror = function () {
      offlineEl.classList.add('show');
    };

    es.onmessage = function (e) {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (_) {
        return;
      }

      if (msg.type === 'init') {
        total = msg.list.length;
        countEl.textContent = String(total);
        msg.list.forEach(function (m) {
          enqueue(m, false);
        });
      } else if (msg.type === 'sign') {
        total++;
        countEl.textContent = String(total);
        enqueue(msg.item, true);
      } else if (msg.type === 'clear') {
        total = 0;
        countEl.textContent = '0';
        items.forEach(function (it) {
          it.state = 'out';
        });
        queue.length = 0;
      } else if (msg.type === 'undo') {
        removeById(msg.id);
      } else if (msg.type === 'delete') {
        removeById(msg.id);
      } else if (msg.type === 'settings') {
        applySettings(msg.data);
      }
    };
  }

  /* ---------------- 二维码 ---------------- */
  function initQR() {
    fetch('/api/config')
      .then(function (r) {
        return r.json();
      })
      .then(function (cfg) {
        if (cfg.settings) applySettings(cfg.settings);
        const el = document.getElementById('qrcode');
        new QRCode(el, {
          text: cfg.padUrl,
          width: 132,
          height: 132,
          colorDark: '#0b1220',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M,
        });
        if (qrUrlEl) qrUrlEl.textContent = cfg.padUrl.replace(/^https?:\/\//, '');
      })
      .catch(function () {});
  }

  /* ---------------- 启动 ---------------- */
  resize();
  let rt = null;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(resize, 150);
  });
  requestAnimationFrame(loop);

  // ?static=1 只拉一次数据、不建立实时连接（截图 / 录屏 / 低配机器用）
  const STATIC_MODE = /[?&]static=1/.test(location.search);
  if (STATIC_MODE) {
    fetch('/api/list')
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        total = d.count || 0;
        countEl.textContent = String(total);
        (d.list || []).forEach(function (m) {
          enqueue(m, false);
        });
      })
      .catch(function () {});
  } else {
    connect();
  }

  initQR();

  /* 空格键隐藏/显示二维码，方便临时遮挡 */
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space') {
      const box = document.getElementById('qrBox');
      if (box) box.classList.toggle('hide');
    }
  });
})();
