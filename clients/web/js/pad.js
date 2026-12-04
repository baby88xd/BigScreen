(function () {
  'use strict';

  const canvas = document.getElementById('pad');
  const placeholder = document.getElementById('placeholder');
  const toastEl = document.getElementById('toast');
  const doneEl = document.getElementById('done');
  const btnSubmit = document.getElementById('btnSubmit');
  const btnClear = document.getElementById('btnClear');
  const btnUndo = document.getElementById('btnUndo');

  const pad = new InkPad(canvas, {
    color: '#ffffff',
    minWidth: 2.4,
    maxWidth: 8.6,
    usePressure: true,
  });

  pad.onChange = function (n) {
    placeholder.classList.toggle('hide', n > 0);
    resetIdle();
  };

  /* 布局稳定后再校正一次尺寸 */
  const fixSize = function () {
    pad.resize();
  };
  requestAnimationFrame(fixSize);
  setTimeout(fixSize, 120);
  setTimeout(fixSize, 500);

  /* ---------- 竖屏转横屏（微信浏览器不跟随系统旋转时靠它） ---------- */
  const stageEl = document.getElementById('stage');
  const flipBtn = document.getElementById('flipBtn');

  function isPortrait() {
    return window.innerHeight > window.innerWidth;
  }

  // 元素相对某个祖先的布局偏移（累加 offsetLeft/Top，不受 transform 影响）
  function offsetWithin(el, ancestor) {
    let x = 0;
    let y = 0;
    let n = el;
    while (n && n !== ancestor) {
      x += n.offsetLeft;
      y += n.offsetTop;
      n = n.offsetParent;
    }
    return { x: x, y: y };
  }

  function savedRot() {
    try {
      // 默认 ccw：配合"手机顶部朝左"的横放习惯，按钮落在物理下方
      return localStorage.getItem('pad-rot') === 'cw' ? 'cw' : 'ccw';
    } catch (e) {
      return 'ccw';
    }
  }

  function applyOrientation() {
    // 系统允许旋转（已经是横屏）：用原生布局
    if (!isPortrait()) {
      document.body.classList.remove('force-landscape', 'rev');
      stageEl.style.width = '';
      stageEl.style.height = '';
      pad.setRotation(null, 0, 0);
      fixSize();
      return;
    }

    // 竖屏：把舞台转 90°，铺满视口
    const mode = savedRot();
    const vp = window.visualViewport;
    const vw = Math.round(vp ? vp.width : document.documentElement.clientWidth);
    const vh = Math.round(vp ? vp.height : document.documentElement.clientHeight);

    stageEl.style.width = vh + 'px';
    stageEl.style.height = vw + 'px';
    document.body.classList.add('force-landscape');
    document.body.classList.toggle('rev', mode === 'ccw');

    requestAnimationFrame(function () {
      const o = offsetWithin(canvas, stageEl);
      pad.setRotation(mode, o.x, o.y);
      fixSize();
      setTimeout(fixSize, 60);
      setTimeout(fixSize, 280);
    });
  }

  flipBtn.addEventListener('click', function () {
    const next = savedRot() === 'cw' ? 'ccw' : 'cw';
    try {
      localStorage.setItem('pad-rot', next);
    } catch (e) {}
    applyOrientation();
  });

  let reflowTimer = null;
  function onViewportChange() {
    clearTimeout(reflowTimer);
    reflowTimer = setTimeout(function () {
      fixSize();
      applyOrientation();
    }, 120);
  }

  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', function () {
    setTimeout(function () {
      fixSize();
      applyOrientation();
    }, 280);
  });

  applyOrientation();

  /* ---------- 服务端设置 ---------- */
  let idleMs = 75000;

  fetch('/api/settings')
    .then(function (r) {
      return r.json();
    })
    .then(function (s) {
      const sec = Number(s.padIdleClear);
      if (sec > 0) idleMs = sec * 1000;
      if (s.padHint) {
        const hintEl = document.querySelector('.hint');
        if (hintEl) hintEl.textContent = s.padHint;
      }
    })
    .catch(function () {});

  /* ---------- 提示 ---------- */
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 1800);
  }

  function showDone() {
    doneEl.classList.add('show');
    setTimeout(function () {
      doneEl.classList.remove('show');
    }, 1500);
  }

  /* ---------- 空闲自动清理：防止上一位没提交挡住下一位 ---------- */
  let idleTimer = null;
  function resetIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      if (!pad.isEmpty()) pad.clear();
    }, idleMs);
  }
  resetIdle();

  /* ---------- 按钮 ---------- */
  btnClear.addEventListener('click', function () {
    pad.clear();
  });

  btnUndo.addEventListener('click', function () {
    if (pad.isEmpty()) {
      toast('没有可撤销的笔画');
      return;
    }
    pad.undo();
  });

  let submitting = false;
  btnSubmit.addEventListener('click', async function () {
    if (submitting) return;
    if (pad.isEmpty()) {
      toast('请先写下名字');
      return;
    }

    const out = pad.exportPNG(10);
    if (!out) {
      toast('请先写下名字');
      return;
    }

    submitting = true;
    btnSubmit.disabled = true;
    const oldLabel = btnSubmit.textContent;
    btnSubmit.textContent = '提交中…';

    try {
      const res = await fetch('/api/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: out.toDataURL('image/png') }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '服务端返回异常');
      pad.clear();
      showDone();
    } catch (err) {
      toast('提交失败：' + (err.message || '网络异常'));
    } finally {
      submitting = false;
      btnSubmit.disabled = false;
      btnSubmit.textContent = oldLabel;
    }
  });

  /* 防止双击缩放 / 页面回弹 */
  document.addEventListener('gesturestart', function (e) {
    e.preventDefault();
  });
  document.addEventListener(
    'touchmove',
    function (e) {
      if (e.target === canvas) e.preventDefault();
    },
    { passive: false }
  );
})();
