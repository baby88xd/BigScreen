(function () {
  'use strict';

  const signsEl = document.getElementById('signs');
  const emptyEl = document.getElementById('empty');
  const countEl = document.getElementById('count');
  const searchEl = document.getElementById('search');
  const btnClear = document.getElementById('btnClear');
  const btnUndo = document.getElementById('btnUndo');
  const btnRefresh = document.getElementById('btnRefresh');

  const settingsToggle = document.getElementById('settingsToggle');
  const settingsBody = document.getElementById('settingsBody');
  const chev = document.getElementById('chev');
  const btnSaveSettings = document.getElementById('btnSaveSettings');
  const saveHint = document.getElementById('saveHint');

  const setShowQR = document.getElementById('setShowQR');
  const setShowCount = document.getElementById('setShowCount');
  const setTitle = document.getElementById('setTitle');
  const setSubtitle = document.getElementById('setSubtitle');
  const setPadHint = document.getElementById('setPadHint');
  const setMaxItems = document.getElementById('setMaxItems');
  const setIdleClear = document.getElementById('setIdleClear');

  let allItems = []; // 最新在前
  let filter = '';

  /* ---------------- 工具 ---------------- */
  function fmtTime(ts) {
    const d = new Date(ts);
    const p = function (n) {
      return String(n).padStart(2, '0');
    };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function match(item) {
    if (!filter) return true;
    const f = filter.toLowerCase();
    if ((item.name || '').toLowerCase().indexOf(f) >= 0) return true;
    if (fmtTime(item.ts).indexOf(filter) >= 0) return true;
    return false;
  }

  function hint(msg, ok) {
    saveHint.textContent = msg;
    saveHint.style.color = ok === false ? '#ff9a9a' : '#6ee7a0';
    saveHint.classList.add('show');
    setTimeout(function () {
      saveHint.classList.remove('show');
    }, 1800);
  }

  /* ---------------- 渲染 ---------------- */
  function makeCard(item, index) {
    const card = document.createElement('div');
    card.className = 'sign';
    card.dataset.id = item.id;

    const thumb = document.createElement('div');
    thumb.className = 'thumb';

    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = String(index);

    const del = document.createElement('button');
    del.className = 'del';
    del.type = 'button';
    del.textContent = '×';
    del.title = '删除这条签到';
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      onDelete(item);
    });

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = item.name || '签名';
    img.loading = 'lazy';

    thumb.appendChild(idx);
    thumb.appendChild(del);
    thumb.appendChild(img);

    const name = document.createElement('div');
    name.className = 'name' + (item.name ? '' : ' empty');
    name.textContent = item.name || '点击添加姓名';
    name.title = '点击编辑姓名备注';
    name.addEventListener('click', function () {
      onRename(item);
    });

    card.appendChild(thumb);
    card.appendChild(name);
    return card;
  }

  function render() {
    const list = allItems.filter(match);
    signsEl.innerHTML = '';
    list.forEach(function (item, i) {
      signsEl.appendChild(makeCard(item, i + 1));
    });

    countEl.textContent = String(allItems.length);
    btnUndo.disabled = allItems.length === 0;

    if (list.length) {
      emptyEl.style.display = 'none';
    } else {
      emptyEl.style.display = 'block';
      emptyEl.textContent = allItems.length ? '没有匹配的记录' : '还没有人签到';
    }
  }

  /* ---------------- 单条操作 ---------------- */
  function onDelete(item) {
    const label = item.name ? '「' + item.name + '」' : '这条';
    if (!confirm('确定删除' + label + '签到记录吗？\n\n图片会一并删除，不可恢复。')) return;

    fetch('/api/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id }),
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || '删除失败');
        allItems = allItems.filter(function (x) {
          return x.id !== item.id;
        });
        render();
      })
      .catch(function (err) {
        alert(err.message);
      });
  }

  function onRename(item) {
    const v = prompt('给这条签到加个姓名备注（留空则清除）：', item.name || '');
    if (v === null) return;

    fetch('/api/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, name: v.trim() }),
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || '保存失败');
        item.name = d.item.name;
        render();
      })
      .catch(function (err) {
        alert(err.message);
      });
  }

  /* ---------------- 列表加载 ---------------- */
  function load() {
    fetch('/api/list')
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        allItems = (d.list || []).slice().reverse();
        render();
      })
      .catch(function () {});
  }

  /* ---------------- 设置 ---------------- */
  function fillSettings(s) {
    if (!s) return;
    setShowQR.checked = !!s.showQR;
    setShowCount.checked = !!s.showCount;
    setTitle.value = s.title || '';
    setSubtitle.value = s.subtitle || '';
    setPadHint.value = s.padHint || '';
    setMaxItems.value = s.maxItems || 300;
    setIdleClear.value = s.padIdleClear || 75;
  }

  function loadSettings() {
    fetch('/api/settings')
      .then(function (r) {
        return r.json();
      })
      .then(fillSettings)
      .catch(function () {});
  }

  settingsToggle.addEventListener('click', function () {
    const willOpen = settingsBody.hidden;
    settingsBody.hidden = !willOpen;
    chev.classList.toggle('open', willOpen);
  });

  btnSaveSettings.addEventListener('click', function () {
    const payload = {
      showQR: setShowQR.checked,
      showCount: setShowCount.checked,
      title: setTitle.value.trim(),
      subtitle: setSubtitle.value.trim(),
      padHint: setPadHint.value.trim(),
      maxItems: Number(setMaxItems.value) || 300,
      padIdleClear: Number(setIdleClear.value) || 75,
    };

    btnSaveSettings.disabled = true;
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || '保存失败');
        fillSettings(d.settings);
        hint('已保存，大屏实时生效');
      })
      .catch(function (err) {
        hint(err.message || '保存失败', false);
      })
      .then(function () {
        btnSaveSettings.disabled = false;
      });
  });

  /* ---------------- 工具栏 ---------------- */
  btnRefresh.addEventListener('click', function () {
    load();
    loadSettings();
  });

  btnUndo.addEventListener('click', function () {
    if (!allItems.length) return;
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
    if (!allItems.length) return;
    const n = allItems.length;
    if (
      !confirm(
        '确定清屏吗？\n\n' + n + ' 条签名会从大屏移除，图片归档到 data/archive/，不会真的删除。'
      )
    ) {
      return;
    }
    fetch('/api/clear', { method: 'POST' })
      .then(function (r) {
        return r.json();
      })
      .then(function () {
        allItems = [];
        render();
      })
      .catch(function () {});
  });

  searchEl.addEventListener('input', function () {
    filter = searchEl.value.trim();
    render();
  });

  /* ---------------- 实时同步 ---------------- */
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
        allItems.unshift(msg.item);
        render();
      } else if (msg.type === 'clear') {
        allItems = [];
        render();
      } else if (msg.type === 'delete' || msg.type === 'undo') {
        allItems = allItems.filter(function (x) {
          return x.id !== msg.id;
        });
        render();
      } else if (msg.type === 'rename') {
        const it = allItems.find(function (x) {
          return x.id === msg.id;
        });
        if (it) {
          it.name = msg.name;
          render();
        }
      } else if (msg.type === 'settings') {
        fillSettings(msg.data);
      }
    };
  }

  /* ---------------- 二维码 ---------------- */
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
  loadSettings();
  connect();

  // ?settings=1 直接展开设置面板
  if (/[?&]settings=1/.test(location.search)) {
    settingsBody.hidden = false;
    chev.classList.add('open');
  }
})();
