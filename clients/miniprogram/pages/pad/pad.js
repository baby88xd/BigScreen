const app = getApp();

const MIN_W = 2.6;
const MAX_W = 9;

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

Page({
  data: {
    empty: true,
    submitting: false,
    showDone: false,
    toast: '',
  },

  strokes: [],
  current: null,
  drawing: false,
  toastTimer: null,

  onReady() {
    this.initCanvas();
  },

  /* ---------------- canvas ---------------- */
  initCanvas() {
    const q = wx.createSelectorQuery().in(this);
    q.select('#pad')
      .fields({ node: true, size: true })
      .exec((res) => {
        const item = res && res[0];
        if (!item || !item.node || !item.width || !item.height) {
          setTimeout(() => this.initCanvas(), 200);
          return;
        }
        const canvas = item.node;
        const width = item.width;
        const height = item.height;
        const dpr = Math.min(wx.getSystemInfoSync().pixelRatio || 2, 2);

        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#ffffff';
        ctx.fillStyle = '#ffffff';

        this.canvas = canvas;
        this.ctx = ctx;
        this.dpr = dpr;
        this.cw = width;
        this.ch = height;
        this.strokes = [];
      });
  },

  /* ---------------- 手写 ---------------- */
  onStart(e) {
    if (!this.ctx) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const p = { x: t.x, y: t.y };
    this.drawing = true;
    this.current = [{ x: p.x, y: p.y, w: MIN_W }];
    this.strokes.push(this.current);
    this.lastPoint = p;
    this.lastMid = { x: p.x, y: p.y };
    this.lastTime = Date.now();
    this.lastWidth = MIN_W;
    if (this.data.empty) this.setData({ empty: false });
  },

  onMove(e) {
    if (!this.drawing || !this.current) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    const p = { x: t.x, y: t.y };
    const d = dist(this.lastPoint, p);
    if (d < 0.7) return;

    const now = Date.now();
    const dt = Math.max(now - this.lastTime, 1);
    const v = d / dt;
    const target = lerp(MAX_W, MIN_W, clamp(v / 1.5, 0, 1));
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
  },

  onEnd() {
    if (!this.drawing) return;
    this.drawing = false;
    const ctx = this.ctx;
    if (this.current && this.current.length === 1) {
      const p = this.current[0];
      ctx.beginPath();
      ctx.arc(p.x, p.y, (MIN_W + MAX_W) / 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (this.current && this.current.length > 1) {
      const pts = this.current;
      const last = pts[pts.length - 1];
      ctx.beginPath();
      ctx.moveTo(this.lastMid.x, this.lastMid.y);
      ctx.quadraticCurveTo(last.x, last.y, last.x, last.y);
      ctx.lineWidth = last.w * 0.85;
      ctx.stroke();
    }
    this.current = null;
  },

  /* ---------------- 重绘 ---------------- */
  redraw() {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.cw, this.ch);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    this.strokes.forEach((pts) => this.drawStroke(pts));
  },

  drawStroke(pts) {
    const ctx = this.ctx;
    if (!pts || !pts.length) return;
    if (pts.length === 1) {
      const p = pts[0];
      ctx.beginPath();
      ctx.arc(p.x, p.y, (MIN_W + MAX_W) / 4, 0, Math.PI * 2);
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
  },

  /* ---------------- 操作 ---------------- */
  onUndo() {
    if (!this.strokes.length) {
      this.toast('没有可撤销的笔画');
      return;
    }
    this.strokes.pop();
    this.redraw();
    if (!this.strokes.length) this.setData({ empty: true });
  },

  onClear() {
    this.clear();
  },

  clear() {
    this.strokes = [];
    this.current = null;
    this.drawing = false;
    this.redraw();
    this.setData({ empty: true });
  },

  /* ---------------- 导出裁剪图 ---------------- */
  exportCrop() {
    return new Promise((resolve) => {
      const canvas = this.canvas;
      const ctx = this.ctx;
      if (!canvas || !ctx) return resolve(null);

      const W = canvas.width;
      const H = canvas.height;
      let imgData;
      try {
        imgData = ctx.getImageData(0, 0, W, H);
      } catch (err) {
        return resolve(null);
      }
      const d = imgData.data;
      let minX = W;
      let minY = H;
      let maxX = -1;
      let maxY = -1;

      for (let y = 0; y < H; y++) {
        const row = y * W * 4;
        for (let x = 0; x < W; x++) {
          if (d[row + x * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return resolve(null);

      const pad = Math.round(8 * this.dpr);
      minX = Math.max(0, minX - pad);
      minY = Math.max(0, minY - pad);
      maxX = Math.min(W - 1, maxX + pad);
      maxY = Math.min(H - 1, maxY + pad);

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;

      wx.canvasToTempFilePath({
        canvas,
        x: minX,
        y: minY,
        width: w,
        height: h,
        destWidth: w,
        destHeight: h,
        fileType: 'png',
        success: (r) => resolve(r.tempFilePath),
        fail: () => resolve(null),
      });
    });
  },

  readBase64(filePath) {
    return new Promise((resolve) => {
      wx.getFileSystemManager().readFile({
        filePath,
        encoding: 'base64',
        success: (r) => resolve(r.data),
        fail: () => resolve(null),
      });
    });
  },

  /* ---------------- 提交 ---------------- */
  onSubmit() {
    if (this.data.submitting) return;
    if (!this.strokes || !this.strokes.length) {
      this.toast('请先写下名字');
      return;
    }
    const base = app.globalData.baseUrl;
    if (!base) {
      this.toast('未配置服务端地址');
      return;
    }

    this.setData({ submitting: true });

    this.exportCrop()
      .then((path) => {
        if (!path) throw new Error('导出图片失败');
        return this.readBase64(path);
      })
      .then((b64) => {
        if (!b64) throw new Error('读取图片失败');
        return new Promise((resolve, reject) => {
          wx.request({
            url: base + '/api/sign',
            method: 'POST',
            header: { 'Content-Type': 'application/json' },
            data: { image: 'data:image/png;base64,' + b64 },
            success: (res) => {
              if (res.statusCode === 200 && res.data && res.data.ok) resolve();
              else reject(new Error('服务端返回 ' + res.statusCode));
            },
            fail: () => reject(new Error('连不上服务端，检查 WiFi 和 IP')),
          });
        });
      })
      .then(() => {
        this.clear();
        this.setData({ showDone: true });
        setTimeout(() => this.setData({ showDone: false }), 1500);
      })
      .catch((err) => {
        this.toast(err.message || '提交失败');
      })
      .then(() => {
        this.setData({ submitting: false });
      });
  },

  toast(msg) {
    clearTimeout(this.toastTimer);
    this.setData({ toast: msg });
    this.toastTimer = setTimeout(() => this.setData({ toast: '' }), 1800);
  },
});
