/* 造型库：把文字 / 图形 / 图片统一转成"点云"。
   管线：画一张白色掩膜 → 扫描 alpha 采样候选点 → 最远点采样(FPS)把点铺均匀。
   大屏只需要拿到 [{x, y}] 就能把名字摆上去，新增造型只要在 drawMask 里加一个分支。 */
(function () {
  'use strict';

  const FONT_STACK =
    '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Heiti SC", "Segoe UI", sans-serif';

  // 造型字体候选。掩膜要的是"笔画粗、字形有笔势"：
  // 微软雅黑的「八」两笔几乎垂直，填满名字后像两根立柱，换行楷/琥珀会好认得多
  const FONTS = {
    yahei: '"Microsoft YaHei", "PingFang SC", sans-serif',
    hei: '"SimHei", "Heiti SC", "Microsoft YaHei", sans-serif',
    kai: '"KaiTi", "STKaiti", "Kaiti SC", "Microsoft YaHei", serif',
    xingkai: '"STXingkai", "华文行楷", "KaiTi", "Microsoft YaHei", serif',
    hupo: '"STHupo", "华文琥珀", "SimHei", "Microsoft YaHei", sans-serif',
    song: '"SimSun", "Songti SC", "Microsoft YaHei", serif',
  };

  const HEART_SEG = 240;   // 心形曲线分段
  const MASK_SCALE = 0.5;  // 掩膜按半分辨率绘制，采样快一倍
  const MAX_CANDIDATES = 6000; // 候选点上限，最远点采样是 O(N*M)，太大会卡

  // 聚拢效果的调参常量，大屏和后台预览共用这一份，避免两边算得不一样。
  // 大屏可以用 ?fill= / ?cap= / ?rep= 等 URL 参数临时覆盖。
  const TUNING = {
    fill: 1.6,      // 签名包围盒总面积 / 造型墨迹面积
    strokeCap: 0.7, // 签名高度相对笔画宽度的上限
    textGrow: 0,
    glow: 0.7,      // 发光强度系数
    surplus: 0.08,  // 备用点占当前人数的比例
    font: 'yahei',
    rep: 1,
    weight: 700,
  };

  const d2 = (a, b) => {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  };

  /* ================= 造型绘制（白色实心，作为掩膜） ================= */

  function splitFormationText(text) {
    return String(text == null ? '' : text).split(/[,，]/).map((part) => part.trim()).filter(Boolean);
  }

  function drawText(g, text, w, h, weight, fontKey) {
    const lines = String(text == null ? '' : text)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const wt = weight || 700;
    const family = FONTS[fontKey] || FONT_STACK;

    const fontSize = 100;
    const lineHeight = 116;
    g.font = wt + ' ' + fontSize + 'px ' + family;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';

    // 用实际字形边界居中，数字和不同字体不会因为字面留白而缩小或偏移。
    const layout = lines.map(function (line, i) {
      const m = g.measureText(line);
      return {
        line,
        y: i * lineHeight,
        left: -(m.actualBoundingBoxLeft ?? 0),
        right: m.actualBoundingBoxRight ?? m.width,
        ascent: m.actualBoundingBoxAscent ?? fontSize * 0.85,
        descent: m.actualBoundingBoxDescent ?? fontSize * 0.15,
      };
    });
    const width = Math.max(1, ...layout.map((l) => l.right - l.left));
    const top = Math.min(...layout.map((l) => l.y - l.ascent));
    const bottom = Math.max(...layout.map((l) => l.y + l.descent));
    const scale = Math.min((w * 0.87) / width, (h * 0.70) / Math.max(1, bottom - top));
    g.translate(w / 2, h / 2 - ((top + bottom) / 2) * scale);
    g.scale(scale, scale);
    layout.forEach(function (l) {
      g.fillText(l.line, -(l.left + l.right) / 2, l.y);
    });
  }

  // 经典心形参数方程：x = 16sin³t，y = 13cost − 5cos2t − 2cos3t − cos4t
  // 数学坐标下 x∈[-16,16]、y∈[-17,12]，所以纵向中心要补 2.5s
  function drawHeart(g, w, h) {
    const s = Math.min((w * 0.74) / 32, (h * 0.72) / 29);
    const cx = w / 2;
    const cy = h / 2 - 2.5 * s;
    g.beginPath();
    for (let i = 0; i <= HEART_SEG; i++) {
      const t = (i / HEART_SEG) * Math.PI * 2;
      const x = 16 * Math.pow(Math.sin(t), 3);
      const y =
        13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      const px = cx + x * s;
      const py = cy - y * s;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  }

  // 圆环：实心圆会被名字糊成一团，留空才认得出是环
  function drawRing(g, w, h) {
    const R = Math.min(w, h) * 0.35;
    const t = Math.max(6, R * 0.17);
    g.beginPath();
    g.arc(w / 2, h / 2, R - t / 2, 0, Math.PI * 2);
    g.lineWidth = t;
    g.stroke();
  }

  function drawStar(g, w, h) {
    const R = Math.min(w, h) * 0.37;
    const r = R * 0.42;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 ? r : R;
      const x = w / 2 + Math.cos(ang) * rad;
      const y = h / 2 + Math.sin(ang) * rad;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
  }

  function drawLogo(g, img, w, h) {
    if (!img || !img.width || !img.height) return;
    const k = Math.min((w * 0.74) / img.width, (h * 0.72) / img.height);
    const dw = Math.max(1, Math.round(img.width * k));
    const dh = Math.max(1, Math.round(img.height * k));
    const x = Math.round((w - dw) / 2);
    const y = Math.round((h - dh) / 2);
    g.drawImage(img, x, y, dw, dh);

    // 已有透明度的图片直接用原轮廓。四角接近白色的不透明图片按墨迹取形。
    const pixels = g.getImageData(x, y, dw, dh);
    const data = pixels.data;
    const corners = [0, (dw - 1) * 4, (dh - 1) * dw * 4, data.length - 4];
    function inkAt(i) {
      return 255 - Math.min(data[i], data[i + 1], data[i + 2]);
    }
    if (corners.some((i) => inkAt(i) > 24 || data[i + 3] < 250)) return;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return;
    }
    for (let i = 0; i < data.length; i += 4) {
      data[i + 3] = Math.max(0, (inkAt(i) - 24) * 3);
    }
    g.putImageData(pixels, x, y);
  }

  function drawMask(g, spec, w, h, img) {
    const kind = (spec && spec.kind) || 'text';
    g.save();
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.strokeStyle = '#fff';
    g.lineCap = 'round';
    g.lineJoin = 'round';

    if (kind === 'heart') drawHeart(g, w, h);
    else if (kind === 'ring') drawRing(g, w, h);
    else if (kind === 'star') drawStar(g, w, h);
    else if (kind === 'logo') drawLogo(g, img, w, h);
    else drawText(g, spec && spec.text, w, h, spec && spec.weight, spec && spec.font);

    g.restore();
  }

  function createMask(spec, w, h, image, grow = 0) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: spec && spec.kind === 'logo' });
    drawMask(g, spec, w, h, image);
    return dilate(c, grow);
  }

  function drawFillText(g, text, w, h) {
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return;
    const size = Math.max(3, h * 0.014);
    const rowHeight = size * 1.28;
    g.save();
    g.font = '500 ' + size + 'px ' + FONT_STACK;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = '#bdd3f3';
    const widths = lines.map((line) => g.measureText(line).width + size * 0.8);
    for (let row = 0; row * rowHeight < h; row++) {
      const line = row % lines.length;
      const step = widths[line];
      const offset = (row % 2) * step / 2;
      for (let x = -offset; x < w; x += step) {
        g.fillText(lines[line], x, (row + 0.5) * rowHeight);
      }
    }
    g.restore();
  }

  /* ================= 采样 ================= */

  // 膨胀掩膜：沿圆周多次偏移绘制，把细笔画变粗。
  // 笔画粗了，墨迹面积变大 → 名字反而更小更密，字形更像"实心块"，远看更容易认。
  function dilate(src, r) {
    if (!(r > 0)) return src;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext('2d');
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      g.drawImage(src, Math.cos(a) * r, Math.sin(a) * r);
    }
    g.drawImage(src, 0, 0);
    return out;
  }

  // 估笔画粗细：从墨迹里随机取点，量四个方向的连通长度，取最小值。
  // 横竖笔画量出来就是笔宽；斜笔画四个方向都偏长，取最小仍能近似。
  // 这个值决定名字能多大 —— 名字高度超过笔宽，一个名字就会横跨到隔壁笔画上。
  function strokeWidth(data, mw, mh, pts) {
    if (!pts.length) return 0;
    const sampleN = Math.min(pts.length, 180);
    const runs = [];
    for (let k = 0; k < sampleN; k++) {
      const p = pts[Math.floor((k * pts.length) / sampleN)];
      const x = Math.round(p.x * MASK_SCALE);
      const y = Math.round(p.y * MASK_SCALE);
      if (x < 1 || y < 1 || x >= mw - 1 || y >= mh - 1) continue;
      const dirs = [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ];
      let best = Infinity;
      for (let d = 0; d < 4; d++) {
        const dx = dirs[d][0];
        const dy = dirs[d][1];
        let len = 1;
        for (let s = 1; s < 200; s++) {
          const nx = x + dx * s;
          const ny = y + dy * s;
          if (nx < 0 || ny < 0 || nx >= mw || ny >= mh) break;
          if (data[(ny * mw + nx) * 4 + 3] <= 128) break;
          len++;
        }
        for (let s = 1; s < 200; s++) {
          const nx = x - dx * s;
          const ny = y - dy * s;
          if (nx < 0 || ny < 0 || nx >= mw || ny >= mh) break;
          if (data[(ny * mw + nx) * 4 + 3] <= 128) break;
          len++;
        }
        // 斜方向量到的长度要除以 √2 才是垂直厚度
        const w = d < 2 ? len : len / Math.SQRT2;
        if (w < best) best = w;
      }
      if (best < Infinity) runs.push(best / MASK_SCALE);
    }
    if (!runs.length) return 0;
    runs.sort((a, b) => a - b);
    return runs[Math.floor(runs.length / 2)];
  }

  function collect(data, mw, mh, step) {
    const out = [];
    for (let y = 0; y < mh; y += step) {
      for (let x = 0; x < mw; x += step) {
        if (data[(y * mw + x) * 4 + 3] > 128) {
          out.push({ x: x / MASK_SCALE, y: y / MASK_SCALE });
        }
      }
    }
    return out;
  }

  function insetCandidates(data, mw, mh, points, radius) {
    return points.filter(function (p) {
      const x = Math.round(p.x * MASK_SCALE);
      const y = Math.round(p.y * MASK_SCALE);
      if (x < radius || x + radius >= mw || y < radius || y + radius >= mh) return false;
      const i = y * mw + x;
      const v = radius * mw;
      return data[(i - radius) * 4 + 3] > 128 && data[(i + radius) * 4 + 3] > 128 &&
        data[(i - v) * 4 + 3] > 128 && data[(i + v) * 4 + 3] > 128;
    });
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  // 最远点采样：每次挑离已选点最远的那个，出来的点天然均匀。
  // 种子固定取"离重心最远的点"，这样同样的造型 + 同样的人数每次摆出来一样，
  // 现场彩排看到什么，正式就是什么。
  function farthest(pts, n) {
    const M = pts.length;
    if (M <= n) return pts.slice();

    let cx = 0;
    let cy = 0;
    for (let i = 0; i < M; i++) {
      cx += pts[i].x;
      cy += pts[i].y;
    }
    cx /= M;
    cy /= M;

    let seed = 0;
    let sd = -1;
    for (let i = 0; i < M; i++) {
      const d = (pts[i].x - cx) * (pts[i].x - cx) + (pts[i].y - cy) * (pts[i].y - cy);
      if (d > sd) {
        sd = d;
        seed = i;
      }
    }

    const out = [pts[seed]];
    const best = new Float64Array(M);
    for (let i = 0; i < M; i++) best[i] = d2(pts[i], out[0]);
    best[seed] = -1;

    while (out.length < n) {
      let bi = -1;
      let bv = -1;
      for (let i = 0; i < M; i++) {
        if (best[i] > bv) {
          bv = best[i];
          bi = i;
        }
      }
      if (bi < 0) break;
      const p = pts[bi];
      out.push(p);
      best[bi] = -1;
      for (let i = 0; i < M; i++) {
        const d = d2(pts[i], p);
        if (d < best[i]) best[i] = d;
      }
    }
    return out;
  }

  // 相邻点间距的中位数 —— 名字大小按它定，比"面积/个数"更适应细长造型（圆环、文字笔画）
  function medianSpacing(pts) {
    const n = pts.length;
    if (n < 2) return 60;
    const ds = [];
    for (let i = 0; i < n; i++) {
      let m = Infinity;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = d2(pts[i], pts[j]);
        if (d < m) m = d;
      }
      ds.push(Math.sqrt(m));
    }
    ds.sort((a, b) => a - b);
    return ds[Math.floor(n / 2)];
  }

  /**
   * 采样造型
   * @param {{kind:string, text:string}} spec
   * @param {number} W 画布宽
   * @param {number} H 画布高
   * @param {number} count 至少要几个点（当前名字数）
   * @param {{image?:HTMLImageElement, mask?:HTMLCanvasElement, surplus?:number}} opts
   * @returns {{points:Array<{x:number,y:number}>, spacing:number}}
   */
  function sample(spec, W, H, count, opts) {
    opts = opts || {};
    const need = Math.max(1, Math.round(count));
    const want = need + Math.max(0, opts.surplus || 0);

    const mw = Math.max(4, Math.round(W * MASK_SCALE));
    const mh = Math.max(4, Math.round(H * MASK_SCALE));
    const c = document.createElement('canvas');
    c.width = mw;
    c.height = mh;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (opts.mask) g.drawImage(opts.mask, 0, 0, mw, mh);
    else drawMask(g, spec, mw, mh, opts.image);
    const mask = opts.mask ? c : dilate(c, opts.grow);

    let data;
    try {
      data = mask.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, mw, mh).data;
    } catch (_) {
      return { points: [], spacing: 0, area: 0 };
    }

    // 逐级加密，直到候选点够用；点数够就停，避免无谓的全图扫描
    let pts = [];
    let step = 6;
    const steps = [6, 5, 4, 3, 2, 1];
    for (let i = 0; i < steps.length; i++) {
      step = steps[i];
      pts = collect(data, mw, mh, step);
      if (pts.length >= want * 2.2) break;
    }
    if (!pts.length) return { points: [], spacing: 0, area: 0 };

    // 一个候选点代表 cell×cell 的真实像素，乘点数就是造型的墨迹面积
    const cell = step / MASK_SCALE;
    const area = pts.length * cell * cell;
    const stroke = strokeWidth(data, mw, mh, pts);

    // 留出边距，让笔迹更多地落在笔画内部。点数不够时再用原候选点。
    const radius = Math.round(Math.min(stroke * 0.20, Math.sqrt(area / want) * 0.20) * MASK_SCALE);
    if (radius > 1) {
      const inset = insetCandidates(data, mw, mh, pts, radius);
      if (inset.length >= want * 1.5) pts = inset;
    }
    if (pts.length > MAX_CANDIDATES) pts = shuffle(pts).slice(0, MAX_CANDIDATES);

    const picked = farthest(pts, Math.min(want, pts.length));

    // 造型容不下更多独立落点时，复用轮廓内的点。
    while (picked.length < want) {
      picked.push(pts[picked.length % pts.length]);
    }

    // 抖动一下，避免网格感
    const jitter = Math.min(cell * 0.32, 5);
    for (let i = 0; i < picked.length; i++) {
      const x = picked[i].x + (Math.random() - 0.5) * jitter;
      const y = picked[i].y + (Math.random() - 0.5) * jitter;
      const px = Math.floor(x * MASK_SCALE);
      const py = Math.floor(y * MASK_SCALE);
      if (px >= 0 && px < mw && py >= 0 && py < mh && data[(py * mw + px) * 4 + 3] > 128) {
        picked[i] = { x, y };
      }
    }

    return {
      points: picked,
      spacing: medianSpacing(picked.slice(0, need)),
      area: area,
      stroke: stroke,
    };
  }

  // The mask guides placement; the complete signature can extend a little past a stroke.
  function layoutSignatures(mask, w, h, aspects, targetHeight, occupied = []) {
    if (!mask || !w || !h || !aspects.length || !(targetHeight > 0) || !Number.isFinite(targetHeight)) return null;

    const rasterScale = Math.min(1, 900 / Math.max(w, h));
    const rasterW = Math.max(1, Math.round(w * rasterScale));
    const rasterH = Math.max(1, Math.round(h * rasterScale));
    const raster = document.createElement('canvas');
    raster.width = rasterW;
    raster.height = rasterH;
    const g = raster.getContext('2d', { willReadFrequently: true });
    g.drawImage(mask, 0, 0, rasterW, rasterH);

    const pixels = g.getImageData(0, 0, rasterW, rasterH).data;
    const stride = rasterW + 1;
    const integral = new Uint32Array(stride * (rasterH + 1));
    let x0 = rasterW;
    let x1 = -1;
    let y0 = rasterH;
    let y1 = -1;
    for (let y = 0; y < rasterH; y++) {
      let row = 0;
      for (let x = 0; x < rasterW; x++) {
        const alpha = pixels[(y * rasterW + x) * 4 + 3];
        row += alpha;
        const at = (y + 1) * stride + x + 1;
        integral[at] = integral[at - stride] + row;
        if (alpha >= 96) {
          x0 = Math.min(x, x0);
          y0 = Math.min(y, y0);
          x1 = Math.max(x, x1);
          y1 = Math.max(y, y1);
        }
      }
    }
    if (x1 < x0 || y1 < y0) return null;

    const boundsArea = (x1 - x0 + 1) * (y1 - y0 + 1);
    const step = Math.max(1, Math.round(Math.sqrt(boundsArea / 6500)));
    const xScale = w / rasterW;
    const yScale = h / rasterH;
    const candidates = [];
    for (let y = y0; y <= y1; y += step) {
      const offset = Math.round((y - y0) / step) % 2 ? Math.floor(step / 2) : 0;
      for (let x = x0 + offset; x <= x1; x += step) {
        if (pixels[(y * rasterW + x) * 4 + 3] >= 96) {
          candidates.push({ x: (x + 0.5) * xScale, y: (y + 0.5) * yScale, ix: x, iy: y });
        }
      }
    }
    if (candidates.length < aspects.length) return null;

    const ordered = aspects.map((aspect, index) => ({ index, aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : 1 }));
    ordered.sort((a, b) => b.aspect - a.aspect);
    const spread = Math.max(1, Math.sqrt(boundsArea * xScale * yScale / (aspects.length + occupied.length)) * 0.65);
    const spreadLimit = 4 * spread * spread;
    const distanceWeight = 0.64 / spreadLimit;
    let initialHeight = targetHeight;
    if (ordered.length >= 300) {
      const maskArea = integral[integral.length - 1] * xScale * yScale / 255;
      const aspectSum = ordered.reduce((total, item) => total + item.aspect, 0);
      // Leave packing room for shape gaps and avoid retrying obviously oversized dense layouts.
      initialHeight = Math.min(initialHeight, Math.sqrt(maskArea / aspectSum) * 0.68);
    }

    // Try a common height first and shrink the whole layout only when it cannot fit.
    for (let attempt = 0; attempt < 12; attempt++) {
      const height = initialHeight * Math.pow(0.87, attempt);
      const gap = Math.max(1, height * 0.14);
      const bucket = Math.max(8, height * 2);
      const columns = Math.ceil(w / bucket) + 1;
      const groups = new Map();
      const distance = new Float64Array(candidates.length).fill(spreadLimit);
      const result = new Array(aspects.length);

      function makeBox(l, t, r, b) {
        const box = { l: l - gap / 2, t: t - gap / 2, r: r + gap / 2, b: b + gap / 2 };
        box.col = Math.floor(box.l / bucket);
        box.row = Math.floor(box.t / bucket);
        box.lastCol = Math.floor(box.r / bucket);
        box.lastRow = Math.floor(box.b / bucket);
        return box;
      }

      function intersects(box) {
        for (let row = box.row; row <= box.lastRow; row++) {
          for (let col = box.col; col <= box.lastCol; col++) {
            const group = groups.get(row * columns + col);
            if (group && group.some((other) => box.l < other.r && box.r > other.l && box.t < other.b && box.b > other.t)) return true;
          }
        }
        return false;
      }

      function reserve(point, box) {
        for (let row = box.row; row <= box.lastRow; row++) {
          for (let col = box.col; col <= box.lastCol; col++) {
            const key = row * columns + col;
            let group = groups.get(key);
            if (!group) {
              group = [];
              groups.set(key, group);
            }
            group.push(box);
          }
        }
        for (let i = 0; i < candidates.length; i++) {
          const nextDistance = d2(point, candidates[i]);
          if (nextDistance < distance[i]) distance[i] = nextDistance;
        }
      }

      for (const item of occupied) {
        const halfWidth = item.height * item.aspect / 2;
        const halfHeight = item.height / 2;
        reserve(item, makeBox(item.x - halfWidth, item.y - halfHeight, item.x + halfWidth, item.y + halfHeight));
      }

      let placed = 0;
      for (const item of ordered) {
        const halfWidth = height * item.aspect / 2;
        const halfHeight = height / 2;
        const leftOffset = Math.floor(0.5 - halfWidth / xScale);
        const topOffset = Math.floor(0.5 - halfHeight / yScale);
        const rightOffset = Math.ceil(0.5 + halfWidth / xScale);
        const bottomOffset = Math.ceil(0.5 + halfHeight / yScale);
        const maxAlpha = 255 * (rightOffset - leftOffset) * (bottomOffset - topOffset);
        let best = null;
        let quality = -Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const point = candidates[i];
          const left = point.x - halfWidth;
          const top = point.y - halfHeight;
          const right = point.x + halfWidth;
          const bottom = point.y + halfHeight;
          if (left < gap || top < gap || right > w - gap || bottom > h - gap) continue;
          const l = point.ix + leftOffset;
          const t = (point.iy + topOffset) * stride;
          const r = point.ix + rightOffset;
          const b = (point.iy + bottomOffset) * stride;
          const sum = integral[b + r] - integral[b + l] - integral[t + r] + integral[t + l];
          const fit = sum / maxAlpha;
          if (fit < 0.48) continue;
          const score = fit + distanceWeight * distance[i];
          if (score <= quality) continue;
          const box = makeBox(left, top, right, bottom);
          if (intersects(box)) continue;
          best = { point, box };
          quality = score;
        }
        if (!best) break;

        const { point, box } = best;
        reserve(point, box);
        result[item.index] = { x: point.x, y: point.y, height };
        placed++;
      }
      if (placed === ordered.length) return result;
    }
    return null;
  }

  window.ShapeFactory = {
    sample: sample,
    drawMask: drawMask,
    createMask: createMask,
    splitFormationText: splitFormationText,
    drawFillText: drawFillText,
    layoutSignatures: layoutSignatures,
    KINDS: ['text', 'heart', 'ring', 'star', 'logo'],
    FONTS: FONTS,
    TUNING: TUNING,
  };
})();
