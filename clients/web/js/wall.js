(function () {
  'use strict';

  const canvas = document.getElementById('wall');
  const ctx = canvas.getContext('2d');
  const countEl = document.getElementById('count');
  const offlineEl = document.getElementById('offline');
  const qrUrlEl = document.getElementById('qrUrl');

  const SPRITE_H = 300; // 精灵基准高度（用于统一发光尺度）

  // 大屏可用 URL 参数临时调整签名密度、尺寸和字体。
  const QS = new URLSearchParams(location.search);
  const TU = ShapeFactory.TUNING;
  const FILL = Number(QS.get('fill')) || TU.fill;
  const GROW_QS = QS.has('grow') ? Number(QS.get('grow')) : null;
  const GLOW_K = QS.has('glow') ? Number(QS.get('glow')) : TU.glow;
  const FONT_WEIGHT = Number(QS.get('w')) || TU.weight;
  const FONT_KEY = QS.get('font') || TU.font;
  const REP = Math.max(1, Math.round(Number(QS.get('rep')) || TU.rep));

  const settings = {
    showQR: true,
    showCount: true,
    title: 'SIGN IN WALL',
    subtitle: '写下你的名字，让它飞上大屏',
    maxItems: 300,
    formation: null,
  };

  let W = 0;
  let H = 0;
  let DPR = 1;
  let bg = null;
  let total = 0;
  let loading = 0; // 正在解码的签名图数量
  let snapshotVersion = 0;
  let pendingGather = false; // 刷新页面时若正处于聚拢状态，等图片加载完再摆位
  // 名字大小随人数收敛：原来按 7 个人调的尺寸，100 人时会糊满屏幕
  let sizeK = 1;

  const items = [];
  const queue = [];

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  /* ---------------- 聚拢造型状态 ---------------- */
  const form = {
    active: false,
    kind: 'text',
    text: '2027',
    sequenceIndex: 0,
    intervalSec: 15,
    loop: false,
    fillText: '',
    scale: 1,
    points: [], // 目标点云
    area: 0,
    stroke: 0,
    nameTh: 40, // 名字高度，由面积和名字数算出
  };
  let formToken = 0;
  let formMask = null;
  let formFill = null;
  let formInk = null;
  let formInkDirty = false;
  let sequence = ['2027'];
  let sequenceStart = 0;
  let sequenceTimer = null;
  let liveSettingsReceived = false;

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

  function syncFormSpec(f) {
    if (!f) return;
    form.kind = f.kind || 'text';
    sequence = form.kind === 'text' ? ShapeFactory.splitFormationText(f.text) : [];
    form.text = sequence[0] || '';
    form.sequenceIndex = 0;
    form.intervalSec = clamp(Math.round(Number(f.intervalSec) || 15), 1, 3600);
    form.loop = f.loop === true;
    const fillText = typeof f.fillText === 'string' ? f.fillText.trim() : '';
    if (fillText !== form.fillText) {
      form.fillText = fillText;
      formFill = null;
      formInkDirty = true;
    }
    form.scale = Number(f.scale) || 1;
  }

  function showSequenceStage(animate, force) {
    clearTimeout(sequenceTimer);
    sequenceTimer = null;
    if (form.kind !== 'text' || sequence.length < 2) return gather(animate);

    const interval = form.intervalSec * 1000;
    const elapsed = Math.max(0, performance.now() - sequenceStart);
    const step = Math.floor(elapsed / interval);
    const index = form.loop ? step % sequence.length : Math.min(sequence.length - 1, step);
    const changed = index !== form.sequenceIndex;
    form.sequenceIndex = index;
    form.text = sequence[index];
    if (form.loop || index + 1 < sequence.length) {
      sequenceTimer = setTimeout(() => showSequenceStage(true, false), Math.max(1, (step + 1) * interval - elapsed));
    }
    if (force || changed) return gather(animate);
  }

  function startGather(animate, startedAt, serverTime) {
    clearTimeout(sequenceTimer);
    sequenceTimer = null;
    formToken++;
    // Compare server timestamps before converting elapsed time to the browser's monotonic clock.
    const elapsed = startedAt > 0 && serverTime > 0 ? Math.max(0, serverTime - startedAt) : 0;
    sequenceStart = performance.now() - elapsed;
    if (queue.length || loading || !items.length) {
      pendingGather = true;
      return;
    }
    pendingGather = false;
    return showSequenceStage(animate, true);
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
    // 造型按画布尺寸算，窗口变了要重排
    if (form.active && items.length) gather(false);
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
    g.shadowBlur = 52 * GLOW_K;
    g.drawImage(img, pad, pad, w, h);

    g.shadowColor = 'rgba(90, 170, 255, 0.8)';
    g.shadowBlur = 24 * GLOW_K;
    g.drawImage(img, pad, pad, w, h);

    g.shadowColor = 'rgba(170, 215, 255, 0.95)';
    g.shadowBlur = 9 * GLOW_K;
    g.drawImage(img, pad, pad, w, h);

    g.shadowBlur = 0;
    g.drawImage(img, pad, pad, w, h);

    return c;
  }

  function strengthenThinInk(g, w, h) {
    const pixels = g.getImageData(0, 0, w, h);
    const data = pixels.data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];

    let ink = 0;
    let core = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        ink += alpha[i];
        if (x > 0 && x + 1 < w && y > 0 && y + 1 < h) {
          core += Math.min(alpha[i], alpha[i - 1], alpha[i + 1], alpha[i - w], alpha[i + w]);
        }
      }
    }
    if (!ink) return;

    // Recover hairline strokes at their displayed size without thickening dense handwriting.
    const strength = clamp(1 - core / (ink * 0.46), 0, 1);
    if (strength < 0.04) return;
    const reach = 0.47 * strength;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let peak = i;
        if (x > 0 && alpha[i - 1] > alpha[peak]) peak = i - 1;
        if (x + 1 < w && alpha[i + 1] > alpha[peak]) peak = i + 1;
        if (y > 0 && alpha[i - w] > alpha[peak]) peak = i - w;
        if (y + 1 < h && alpha[i + w] > alpha[peak]) peak = i + w;
        const a = alpha[i];
        const boosted = a + a * (1 - a / 255) * strength * 1.35;
        const edge = alpha[peak] * reach;
        if (edge > boosted) {
          data[i * 4] = data[peak * 4];
          data[i * 4 + 1] = data[peak * 4 + 1];
          data[i * 4 + 2] = data[peak * 4 + 2];
        }
        data[i * 4 + 3] = Math.max(boosted, edge);
      }
    }
    g.putImageData(pixels, 0, 0);
  }

  function settledInk(sprite, width, height) {
    const w = Math.max(1, Math.round(width * DPR));
    const h = Math.max(1, Math.round(height * DPR));
    if (sprite.settled && sprite.settled.width === w && sprite.settled.height === h) {
      return sprite.settled;
    }

    let source = sprite.ink;
    // Downsample in steps so thin strokes survive a large reduction.
    while (source.width > w * 2 || source.height > h * 2) {
      const half = document.createElement('canvas');
      half.width = Math.max(w, Math.ceil(source.width / 2));
      half.height = Math.max(h, Math.ceil(source.height / 2));
      const g = half.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, half.width, half.height);
      source = half;
    }
    const result = document.createElement('canvas');
    result.width = w;
    result.height = h;
    const g = result.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, 0, 0, w, h);
    strengthenThinInk(g, w, h);
    sprite.settled = result;
    return result;
  }

  /* ---------------- 位置 ---------------- */
  // occupied 传入"已经占好的新位置"：散开时其它名字还在造型里，
  // 不能拿它们当参照，否则 100 个名字会全挤到同一片空地上
  function pickPos(w, h, occupied) {
    const occ = occupied || items;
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
      for (let j = 0; j < occ.length; j++) {
        const d = Math.hypot(occ[j].x - x, occ[j].y - y);
        if (d < minD) minD = d;
      }
      const score = (occ.length ? minD : 1e9) * (0.72 + Math.random() * 0.55);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
    return best || { x: W / 2, y: H / 2 };
  }

  /* ---------------- 补间 ---------------- */
  function tweenTo(it, x, y, th, rot, alpha, dur, after, delay, baseTo) {
    const base = baseTo == null ? (after === 'gathered' ? 1 : it.baseAlpha0) : baseTo;
    it.onFormation = !dur && after === 'gathered';
    if (!dur) {
      it.x = x;
      it.y = y;
      it.th = th;
      it.rot = rot;
      it.alpha = alpha;
      it.baseAlpha = base;
      it.state = after;
      if (after === 'float') {
        it.tx = x;
        it.ty = y;
      }
      return;
    }
    it.tw = {
      x0: it.x,
      y0: it.y,
      th0: it.th,
      r0: it.rot,
      a0: it.alpha,
      b0: it.baseAlpha,
      x1: x,
      y1: y,
      th1: th,
      r1: rot,
      a1: alpha,
      b1: base,
      t0: performance.now() + (delay || 0),
      dur: dur,
    };
    it.state = 'tween';
    it.after = after;
  }

  /* ---------------- 添加签名 ---------------- */
  function enqueue(meta, animate) {
    queue.push({ meta, animate });
  }

  // 一个人可能占多份（REP>1），超限时要整组一起退场，否则会剩半个人
  function trimItems() {
    if (items.length <= settings.maxItems * REP) return;
    const keep = {};
    let seen = 0;
    for (let i = items.length - 1; i >= 0 && seen < settings.maxItems; i--) {
      if (!keep[items[i].id]) {
        keep[items[i].id] = 1;
        seen++;
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      if (!keep[items[i].id]) {
        releasePlacement(items[i]);
        items.splice(i, 1);
      }
    }
  }

  function releasePlacement(it) {
    if (it.onFormation) formInkDirty = true;
    it.placement = null;
  }

  function loadOne(meta, animate) {
    const img = new Image();
    const version = snapshotVersion;
    loading++;
    img.onload = function () {
      if (version !== snapshotVersion) return;
      loading--;
      const sprite = { ink: img, canvas: null };
      const aspect = img.width / img.height;

      let th = H * (0.052 + Math.random() * 0.072) * sizeK;
      const maxW = W * 0.34;
      if (th * aspect > maxW) th = maxW / aspect;
      th = Math.max(th, 18);

      // 精灵画布含发光留白（约 0.31 * th），算位置时要把这块算进去，否则会贴边
      const padK = 92 / SPRITE_H;
      const pos = pickPos(th * aspect + th * padK, th * (1 + padK));
      let needRebuild = false;

      // 一份真身 + (REP-1) 份只在聚拢时现形的复制品
      for (let c = 0; c < REP; c++) {
        const ghost = c > 0;
        const baseAlpha = ghost ? 0 : 0.5 + Math.random() * 0.5;
        const it = {
          uid: meta.id + '#' + c,
          id: meta.id,
          sprite: sprite,
          aspect: aspect,
          th: th,
          x: pos.x + (Math.random() - 0.5) * 30,
          y: pos.y + (Math.random() - 0.5) * 30,
          tx: pos.x,
          ty: pos.y,
          sx: pos.x,
          sy: pos.y,
          vx: (Math.random() - 0.5) * 0.22,
          vy: (Math.random() - 0.5) * 0.22,
          rot: (Math.random() - 0.5) * 0.15,
          alpha: ghost ? 0 : 1,
          baseAlpha: baseAlpha,
          baseAlpha0: baseAlpha,
          state: 'float',
          t0: 0,
          dur: 1,
        };

        // 已经在聚拢状态：新名字直接从下方飞进造型里的空位
        if (form.active) {
          it.x = W * 0.5 + (Math.random() - 0.5) * W * 0.3;
          it.y = H + 160;
          it.alpha = 0;
          items.push(it);
          if (!placeIn(it, true)) needRebuild = true;
          continue;
        }

        if (animate && !ghost) {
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
      }

      trimItems();
      if (needRebuild) gather(true);
      maybeGatherNow();
    };
    img.onerror = function () {
      if (version !== snapshotVersion) return;
      loading--;
      maybeGatherNow();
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
    maybeGatherNow();
  }

  /* ---------------- 聚拢 / 散开 ---------------- */
  function growFor(kind) {
    if (GROW_QS != null) return GROW_QS;
    return kind === 'text' ? TU.textGrow : 0;
  }

  function loadLogo() {
    return new Promise(function (resolve) {
      if (form.kind !== 'logo') {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = '/logo.png?v=' + Date.now();
    });
  }

  async function buildFormation() {
    const token = ++formToken;
    const img = await loadLogo();
    if (token !== formToken) return null;

    const list = items.filter((it) => it.state !== 'out');
    const n = list.length;
    if (!n) return null;
    const spec = { kind: form.kind, text: form.text, weight: FONT_WEIGHT, font: FONT_KEY };
    const mask = ShapeFactory.createMask(spec, canvas.width, canvas.height, img, growFor(form.kind) * 2 * DPR);
    const res = ShapeFactory.sample(spec, W, H, n, { mask });
    if (!res.points.length) {
      if (form.active) scatter(true);
      return null;
    }

    const aspect = clamp(list.reduce((sum, it) => sum + it.aspect, 0) / n, 1.6, 8);
    const byArea = Math.sqrt((res.area * FILL) / (n * aspect));
    const preferred = clamp(Math.min(H * 0.033, W * 0.023), 10, 48);
    const target = clamp(Math.min(preferred, byArea) * form.scale, 7, 88);
    const placements = ShapeFactory.layoutSignatures(mask, W, H, list.map((it) => it.aspect), target);
    form.points = placements || res.points;
    form.area = res.area;
    form.stroke = res.stroke;
    form.nameTh = placements ? placements[0].height : Math.max(3, target * 0.5);
    formMask = mask;
    formFill = null;
    formInkDirty = true;
    return list.map((it, i) => ({
      it,
      p: placements ? placements[i] : { ...res.points[i], height: form.nameTh },
    }));
  }

  function moveIntoFormation(it, p, duration, delay) {
    it.placement = { ...p, aspect: it.aspect };
    tweenTo(it, p.x, p.y, p.height, 0, 1, duration, 'gathered', delay);
  }

  function placeIn(it, animate) {
    if (!formMask) return false;
    const occupied = items.filter((other) => other !== it && other.placement).map((other) => other.placement);
    const result = ShapeFactory.layoutSignatures(formMask, W, H, [it.aspect], form.nameTh, occupied);
    if (!result) return false;
    form.points.push(result[0]);
    moveIntoFormation(it, result[0], animate ? 900 + Math.random() * 500 : 0);
    return true;
  }

  async function gather(animate) {
    if (!items.length) {
      if (queue.length || loading) pendingGather = true;
      return;
    }
    const placements = await buildFormation();
    if (!placements) return;

    form.active = true;
    document.body.classList.add('gathering');

    // 从中心往外依次落位：中心先到、边缘稍后，像涟漪一样铺开
    const cx = W / 2;
    const cy = H / 2;
    const maxD = Math.max(1, Math.hypot(cx, cy));
    const hasNext = sequence.length > 1 && (form.loop || form.sequenceIndex + 1 < sequence.length);
    const speed = hasNext ? Math.min(1, form.intervalSec / 3) : 1;
    placements.forEach(function ({ it, p }) {
      const d = Math.hypot(p.x - cx, p.y - cy);
      moveIntoFormation(
        it, p, animate ? (1100 + Math.random() * 500) * speed : 0, animate ? (d / maxD) * 420 * speed : 0
      );
    });
  }

  function resetFormation() {
    formToken++;
    clearTimeout(sequenceTimer);
    sequenceTimer = null;
    pendingGather = false;
    form.active = false;
    form.points = [];
    formMask = null;
    formFill = null;
    formInk = null;
    document.body.classList.remove('gathering');
  }

  function scatter(animate) {
    resetFormation();
    // 先算新位置再一起动，避免"别人还在造型里"导致全挤到同一块空地
    const placed = [];
    items.forEach(function (it) {
      it.placement = null;
      let th = H * (0.052 + Math.random() * 0.072) * sizeK;
      const maxW = W * 0.34;
      if (th * it.aspect > maxW) th = maxW / it.aspect;
      th = Math.max(th, 18);
      const pos = pickPos(th * it.aspect, th, placed);
      placed.push({ x: pos.x, y: pos.y });
      it.vx = (Math.random() - 0.5) * 0.22;
      it.vy = (Math.random() - 0.5) * 0.22;
      tweenTo(
        it,
        pos.x,
        pos.y,
        th,
        (Math.random() - 0.5) * 0.15,
        1,
        animate ? 900 + Math.random() * 500 : 0,
        'float',
        animate ? Math.random() * 220 : 0
      );
    });
  }

  function maybeGatherNow() {
    if (!pendingGather || loading > 0 || queue.length || !items.length) return;
    pendingGather = false;
    showSequenceStage(false, true);
  }

  /* ---------------- 绘制 ---------------- */
  function drawItem(it, scale) {
    const alpha = clamp(it.alpha, 0, 1) * (it.baseAlpha == null ? 1 : it.baseAlpha);
    if (alpha <= 0) return;
    const sp = it.sprite;
    if (!sp.canvas) sp.canvas = makeSprite(sp.ink);
    const k = (it.th / SPRITE_H) * scale;
    const w = sp.canvas.width * k;
    const h = sp.canvas.height * k;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    ctx.drawImage(sp.canvas, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  function buildFormFill() {
    const layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    const g = layer.getContext('2d');
    ShapeFactory.drawFillText(g, form.fillText, W, H);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(formMask, 0, 0, W, H);
    return layer;
  }

  function drawFormation() {
    if (!formMask || !items.length) return;
    if (!formInk || formInk.width !== canvas.width || formInk.height !== canvas.height) {
      formInk = document.createElement('canvas');
      formInk.width = canvas.width;
      formInk.height = canvas.height;
    }

    // 背景文字补足空余的细笔画，为每份签名留下独立的阅读空间。
    if (formInkDirty) {
      const g = formInk.getContext('2d');
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      g.clearRect(0, 0, W, H);
      const settled = items.filter((it) => it.state === 'gathered');
      const fillAlpha = 0.48 * clamp((settled.length / items.length - 0.48) * 1.92, 0, 1);
      if (form.fillText && fillAlpha > 0) {
        if (!formFill) formFill = buildFormFill();
        g.globalAlpha = fillAlpha;
        g.drawImage(formFill, 0, 0, W, H);
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'destination-out';
        for (const it of settled) {
          const width = it.th * it.aspect;
          const gap = Math.max(2, it.th * 0.1);
          g.fillRect(it.x - width / 2 - gap, it.y - it.th / 2 - gap, width + gap * 2, it.th + gap * 2);
        }
        g.globalCompositeOperation = 'source-over';
      }
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (!it.onFormation) continue;
        const width = it.th * it.aspect;
        const ink = settledInk(it.sprite, width, it.th);
        const x = Math.round((it.x - width / 2) * DPR) / DPR;
        const y = Math.round((it.y - it.th / 2) * DPR) / DPR;
        g.globalAlpha = clamp(it.alpha, 0, 1);
        g.drawImage(ink, x, y, ink.width / DPR, ink.height / DPR);
      }
      g.globalAlpha = 1;
      formInkDirty = false;
    }
    ctx.drawImage(formInk, 0, 0, W, H);
  }

  function loop(now) {
    if (form.active && formInk && !formInkDirty && !queue.length && items.length &&
        items.every((it) => it.state === 'gathered')) {
      requestAnimationFrame(loop);
      return;
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (bg) ctx.drawImage(bg, 0, 0, W, H);

    pump();
    if (pendingGather) {
      requestAnimationFrame(loop);
      return;
    }
    if (form.active) drawFormation();

    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];

      if (it.state === 'out') {
        it.alpha -= 0.035;
        if (form.active && it.onFormation) formInkDirty = true;
        if (it.alpha <= 0) {
          items.splice(i, 1);
          continue;
        }
        if (form.active && it.onFormation) continue;
        drawItem(it, 1);
        continue;
      }

      if (it.state === 'tween') {
        const tw = it.tw;
        const p = clamp((now - tw.t0) / tw.dur, 0, 1);
        if (p <= 0) {
          drawItem(it, 1);
          continue;
        }
        const e = easeInOut(p);
        it.x = tw.x0 + (tw.x1 - tw.x0) * e;
        it.y = tw.y0 + (tw.y1 - tw.y0) * e;
        it.th = tw.th0 + (tw.th1 - tw.th0) * e;
        it.rot = tw.r0 + (tw.r1 - tw.r0) * e;
        it.alpha = tw.a0 + (tw.a1 - tw.a0) * e;
        it.baseAlpha = tw.b0 + (tw.b1 - tw.b0) * e;
        if (p >= 1) {
          it.state = it.after;
          it.x = tw.x1;
          it.y = tw.y1;
          it.th = tw.th1;
          it.rot = tw.r1;
          it.alpha = tw.a1;
          it.baseAlpha = tw.b1;
          if (it.state === 'float') {
            it.tx = it.x;
            it.ty = it.y;
          } else if (it.state === 'gathered') {
            it.onFormation = true;
            formInkDirty = true;
            continue;
          }
        }
        drawItem(it, 1);
        continue;
      }

      if (it.state === 'gathered') continue;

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

    requestAnimationFrame(loop);
  }

  /* ---------------- 实时事件 ---------------- */
  function removeById(id) {
    // 已上屏的淡出（REP>1 时一个人有多份，要全部退场）
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].id === id) {
        items[i].state = 'out';
        releasePlacement(items[i]);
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
        // 重连时服务端会发全量快照，用它替换之前的画面和仍在加载的签名。
        snapshotVersion++;
        loading = 0;
        items.length = 0;
        queue.length = 0;
        resetFormation();
        liveSettingsReceived = true;
        if (msg.settings) {
          applySettings(msg.settings);
          syncFormSpec(settings.formation);
        }
        total = msg.list.length;
        countEl.textContent = String(total);
        // 人越多名字越小，否则 100 个名字的包围盒加起来比屏幕还大
        sizeK = clamp(Math.sqrt(42 / Math.max(1, total)), 0.5, 1.05);
        msg.list.forEach(function (m) {
          enqueue(m, false);
        });
        // 刷新页面时若正处于聚拢状态，等图片加载完自动摆回去
        if (settings.formation && settings.formation.active) {
          startGather(false, settings.formation.startedAt, msg.serverTime);
        }
      } else if (msg.type === 'sign') {
        total++;
        countEl.textContent = String(total);
        enqueue(msg.item, true);
      } else if (msg.type === 'clear') {
        snapshotVersion++;
        loading = 0;
        total = 0;
        countEl.textContent = '0';
        items.forEach(function (it) {
          it.state = 'out';
        });
        queue.length = 0;
        resetFormation();
      } else if (msg.type === 'undo') {
        removeById(msg.id);
      } else if (msg.type === 'delete') {
        removeById(msg.id);
      } else if (msg.type === 'settings') {
        applySettings(msg.data);
        if (!form.active && !pendingGather) syncFormSpec(settings.formation);
      } else if (msg.type === 'gather') {
        settings.formation = msg.formation;
        syncFormSpec(msg.formation);
        startGather(true, msg.formation.startedAt, msg.serverTime);
      } else if (msg.type === 'scatter') {
        if (settings.formation) settings.formation.active = false;
        scatter(true);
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
        if (cfg.settings && !liveSettingsReceived) {
          applySettings(cfg.settings);
          syncFormSpec(settings.formation);
        }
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
        sizeK = clamp(Math.sqrt(42 / Math.max(1, total)), 0.5, 1.05);
        (d.list || []).forEach(function (m) {
          enqueue(m, false);
        });
      })
      .catch(function () {});
  } else {
    connect();
  }

  initQR();

  /* 空格键隐藏/显示二维码，方便临时遮挡；G 聚拢、Esc 散开（现场没有鼠标时用） */
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space') {
      const box = document.getElementById('qrBox');
      if (box) box.classList.toggle('hide');
    } else if (e.code === 'KeyG') {
      if (settings.formation) syncFormSpec(settings.formation);
      startGather(true);
    } else if (e.code === 'Escape') {
      scatter(true);
    }
  });

  // 调试/自动化入口：window.wallFormation.gather() / .scatter()
  window.wallFormation = {
    gather: function (spec) {
      if (spec) syncFormSpec(spec);
      return startGather(true);
    },
    scatter: function () {
      scatter(true);
    },
    state: form,
    items: items,
    debug: function () {
      let x0 = 1e9;
      let y0 = 1e9;
      let x1 = -1e9;
      let y1 = -1e9;
      form.points.forEach(function (p) {
        if (p.x < x0) x0 = p.x;
        if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      });
      let asp = 0;
      if (items.length) {
        asp = items.reduce(function (a, b) {
          return a + b.aspect;
        }, 0) / items.length;
      }
      const th = form.nameTh || 0;
      // 覆盖率估算：名字墨迹约占自身包围盒 14%（实测手写体），除以造型墨迹面积
      const cov = form.area ? (items.length * 0.14 * th * asp * th) / form.area : 0;
      return {
        pendingGather: pendingGather,
        loading: loading,
        queue: queue.length,
        items: items.length,
        sizeK: Math.round(sizeK * 100) / 100,
        fill: FILL,
        rep: REP,
        font: FONT_KEY,
        grow: growFor(form.kind),
        points: form.points.length,
        area: Math.round(form.area),
        bbox: form.points.length
          ? Math.round(x1 - x0) + 'x' + Math.round(y1 - y0) + '@' + Math.round((x0 + x1) / 2) + ',' + Math.round((y0 + y1) / 2)
          : '',
        stroke: Math.round(form.stroke * 10) / 10,
        nameTh: Math.round(th),
        thOverStroke: form.stroke ? Math.round((th / form.stroke) * 100) / 100 : 0,
        asp: Math.round(asp * 10) / 10,
        cov: Math.round(cov * 100) / 100,
      };
    },
  };
})();
