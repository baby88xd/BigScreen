(function () {
  'use strict';

  const signsEl = document.getElementById('signs');
  const emptyEl = document.getElementById('empty');
  const countEl = document.getElementById('count');
  const btnClear = document.getElementById('btnClear');
  const btnUndo = document.getElementById('btnUndo');
  const btnRefresh = document.getElementById('btnRefresh');

  const seen = new Set();

  function updateEmpty() {
    const n = signsEl.children.length;
    emptyEl.style.display = n ? 'none' : 'block';
    countEl.textContent = String(n);
    btnUndo.disabled = n === 0;
  }

  function makeCard(item, index) {
    const div = document.createElement('div');
    div.className = 'sign';
    div.dataset.id = item.id;

    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = String(index);

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = 'signature';
    img.loading = 'lazy';

    div.appendChild(idx);
    div.appendChild(img);
    return div;
  }

  function renderList(list) {
    signsEl.innerHTML = '';
    seen.clear();
    // 最新在前
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      seen.add(item.id);
      signsEl.appendChild(makeCard(item, i + 1));
    }
    updateEmpty();
  }

  function prepend(item) {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    const index = signsEl.children.length + 1;
    signsEl.insertBefore(makeCard(item, index), signsEl.firstChild);
    updateEmpty();
  }

  function removeById(id) {
    const el = signsEl.querySelector('[data-id="' + id + '"]');
    if (el) el.remove();
    seen.delete(id);
    updateEmpty();
  }

  function load() {
    fetch('/api/list')
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        renderList(d.list || []);
      })
      .catch(function () {});
  }

  /* ---------- 操作 ---------- */
  btnRefresh.addEventListener('click', load);

  btnUndo.addEventListener('click', function () {
    if (!signsEl.children.length) return;
    btnUndo.disabled = true;
    fetch('/api/undo', { method: 'POST' })
      .then(function (r) {
        return r.json();
      })
      .then(function () {
        load();
      })
      .catch(function () {
        btnUndo.disabled = false;
      });
  });

  btnClear.addEventListener('click', function () {
    if (!signsEl.children.length) return;
    const n = signsEl.children.length;
    if (!confirm('确定清屏吗？\n\n' + n + ' 条签名会从大屏移除，图片归档到 data/archive/，不会真的删除。')) {
      return;
    }
    fetch('/api/clear', { method: 'POST' })
      .then(function (r) {
        return r.json();
      })
      .then(function () {
        signsEl.innerHTML = '';
        seen.clear();
        updateEmpty();
      })
      .catch(function () {});
  });

  /* ---------- 实时同步 ---------- */
  function connect() {
    const es = new EventSource('/api/events');
    es.onmessage = function (e) {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'sign') {
        prepend(msg.item);
      } else if (msg.type === 'clear') {
        signsEl.innerHTML = '';
        seen.clear();
        updateEmpty();
      } else if (msg.type === 'undo') {
        removeById(msg.id);
      }
    };
  }

  /* ---------- 二维码 ---------- */
  fetch('/api/config')
    .then(function (r) {
      return r.json();
    })
    .then(function (cfg) {
      new QRCode(document.getElementById('qrcode'), {
        text: cfg.padUrl,
        width: 84,
        height: 84,
        colorDark: '#0b1220',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M,
      });
    })
    .catch(function () {});

  load();
  connect();
})();
