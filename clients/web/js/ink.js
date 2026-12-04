/* 手写引擎：二次贝塞尔平滑 + 速度/压感变宽做笔锋 */
(function () {
  'use strict';

  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  class InkPad {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.opts = Object.assign(
        {
          color: '#ffffff',
          minWidth: 2.2,
          maxWidth: 10.5,
          minDistance: 0.7,
          dpr: Math.min(window.devicePixelRatio || 1, 2),
          usePressure: true,
        },
        opts || {}
      );
      this.strokes = [];
      this.current = null;
      this.drawing = false;
      this.cssW = 0;
      this.cssH = 0;
      this.onChange = null;
      this.rotMode = null;
      this.offX = 0;
      this.offY = 0;

      this.canvas.style.touchAction = 'none';
      this.resize();
      this.bind();
    }

    /* ---- 尺寸 / DPR ---- */
    resize() {
      // 用 offsetWidth 而不是 getBoundingClientRect：
      // 页面被整体旋转 90° 时，rect 的宽高会互换，offset 尺寸才是布局真实值
      const w = Math.round(this.canvas.offsetWidth);
      const h = Math.round(this.canvas.offsetHeight);
      if (!w || !h) return;
      if (w === this.cssW && h === this.cssH) return;

      const sx = this.cssW ? w / this.cssW : 1;
      const sy = this.cssH ? h / this.cssH : 1;
      if (this.cssW && (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001)) {
        this.strokes.forEach((s) => s.forEach((p) => ((p.x *= sx), (p.y *= sy))));
      }
      this.cssW = w;
      this.cssH = h;

      const dpr = this.opts.dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx = this.canvas.getContext('2d');
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.applyPen();
      this.redraw();
    }

    applyPen() {
      const c = this.ctx;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.strokeStyle = this.opts.color;
      c.fillStyle = this.opts.color;
    }

    /* ---- 事件 ---- */
    bind() {
      const c = this.canvas;
      const opts = { passive: false };
      c.addEventListener('pointerdown', (e) => this.down(e), opts);
      c.addEventListener('pointermove', (e) => this.move(e), opts);
      c.addEventListener('pointerup', (e) => this.up(e), opts);
      c.addEventListener('pointercancel', (e) => this.up(e), opts);
      c.addEventListener('pointerleave', (e) => {
        if (this.drawing) this.up(e);
      });
      c.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    /**
     * 页面整体旋转时告诉引擎怎么把屏幕坐标换算回画布坐标
     * mode: null | 'cw'(rotate 90deg) | 'ccw'(rotate -90deg)
     * offX / offY: 画布相对旋转舞台左上角的偏移（布局坐标，不受 transform 影响）
     */
    setRotation(mode, offX, offY) {
      this.rotMode = mode || null;
      this.offX = offX || 0;
      this.offY = offY || 0;
    }

    pos(e) {
      const cx = e.clientX;
      const cy = e.clientY;
      const vp = window.visualViewport;
      const vw = vp ? vp.width : document.documentElement.clientWidth;
      const vh = vp ? vp.height : document.documentElement.clientHeight;

      if (this.rotMode === 'cw') {
        // 舞台 rotate(90deg)：屏幕 y → 局部 x，屏幕 x → 局部 y（反向）
        return { x: cy - this.offX, y: vw - cx - this.offY };
      }
      if (this.rotMode === 'ccw') {
        // 舞台 rotate(-90deg)
        return { x: vh - cy - this.offX, y: cx - this.offY };
      }

      const r = this.canvas.getBoundingClientRect();
      return { x: cx - r.left, y: cy - r.top };
    }

    down(e) {
      if (this.drawing) return;
      e.preventDefault();
      const p = this.pos(e);
      this.drawing = true;
      this.lastPoint = p;
      this.lastTime = performance.now();
      this.lastWidth = this.opts.minWidth * 0.7;
      this.lastMid = { x: p.x, y: p.y };
      this.current = [{ x: p.x, y: p.y, w: this.opts.minWidth * 0.7 }];
      this.strokes.push(this.current);
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      this.changed();
    }

    move(e) {
      if (!this.drawing || !this.current) return;
      e.preventDefault();
      const p = this.pos(e);
      const d = dist(this.lastPoint, p);
      if (d < this.opts.minDistance) return;

      const now = performance.now();
      const dt = Math.max(now - this.lastTime, 1);
      const v = d / dt; // px / ms

      let target = lerp(this.opts.maxWidth, this.opts.minWidth, clamp(v / 2.4, 0, 1));
      if (this.opts.usePressure && e.pointerType === 'pen' && e.pressure > 0.02) {
        target = lerp(this.opts.minWidth * 0.9, this.opts.maxWidth * 1.2, e.pressure);
      }
      this.lastWidth = lerp(this.lastWidth, target, 0.5);

      const cur = { x: p.x, y: p.y, w: this.lastWidth };
      const m = mid(this.lastPoint, cur);

      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(this.lastMid.x, this.lastMid.y);
      ctx.quadraticCurveTo(this.lastPoint.x, this.lastPoint.y, m.x, m.y);
      ctx.lineWidth = cur.w;
      ctx.stroke();

      this.lastMid = m;
      this.current.push(cur);
      this.lastPoint = p;
      this.lastTime = now;
    }

    up(e) {
      if (!this.drawing) return;
      this.drawing = false;
      if (this.current && this.current.length === 1) {
        // 单点：画个圆
        const p = this.current[0];
        const r = (this.opts.minWidth + this.opts.maxWidth) / 4;
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (this.current && this.current.length > 1) {
        // 收笔补一段到终点
        const pts = this.current;
        const last = pts[pts.length - 1];
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.moveTo(this.lastMid.x, this.lastMid.y);
        ctx.quadraticCurveTo(last.x, last.y, last.x, last.y);
        ctx.lineWidth = last.w * 0.55;
        ctx.stroke();
      }
      this.current = null;
      this.changed();
    }

    changed() {
      if (typeof this.onChange === 'function') this.onChange(this.strokes.length);
    }

    /* ---- 重绘 ---- */
    redraw() {
      const ctx = this.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, this.cssW, this.cssH);
      this.applyPen();
      this.strokes.forEach((s) => this.drawStroke(s));
    }

    drawStroke(pts) {
      const ctx = this.ctx;
      if (!pts || !pts.length) return;
      if (pts.length === 1) {
        const p = pts[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, (this.opts.minWidth + this.opts.maxWidth) / 4, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      let lastMid = pts[0];
      for (let i = 1; i < pts.length; i++) {
        const cur = pts[i];
        const m = i < pts.length - 1 ? mid(cur, pts[i + 1]) : cur;
        ctx.beginPath();
        ctx.moveTo(lastMid.x, lastMid.y);
        ctx.quadraticCurveTo(cur.x, cur.y, m.x, m.y);
        ctx.lineWidth = cur.w;
        ctx.stroke();
        lastMid = m;
      }
    }

    /* ---- 操作 ---- */
    undo() {
      this.strokes.pop();
      this.redraw();
      this.changed();
    }

    clear() {
      this.strokes = [];
      this.current = null;
      this.drawing = false;
      this.redraw();
      this.changed();
    }

    isEmpty() {
      return this.strokes.length === 0;
    }

    /* ---- 导出：按笔迹包围盒裁剪成透明 PNG ---- */
    exportPNG(padding) {
      const pad = (padding == null ? 8 : padding) * this.opts.dpr;
      const c = this.canvas;
      const W = c.width;
      const H = c.height;
      if (!W || !H) return null;

      const data = this.ctx.getImageData(0, 0, W, H).data;
      let minX = W,
        minY = H,
        maxX = -1,
        maxY = -1;
      for (let y = 0; y < H; y++) {
        const row = y * W * 4;
        for (let x = 0; x < W; x++) {
          if (data[row + x * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return null;

      minX = Math.max(0, minX - pad);
      minY = Math.max(0, minY - pad);
      maxX = Math.min(W - 1, maxX + pad);
      maxY = Math.min(H - 1, maxY + pad);
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;

      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const octx = out.getContext('2d');
      octx.drawImage(c, minX, minY, w, h, 0, 0, w, h);
      return out;
    }
  }

  window.InkPad = InkPad;
})();
