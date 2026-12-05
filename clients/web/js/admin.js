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
  let listError = '';
  let listRevision = 0;
  let settingsRevision = 0;
  let filter = '';
  let savedMaxItems = 300;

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
      emptyEl.textContent = listError || (allItems.length ? '没有匹配的记录' : '还没有人签到');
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
        updateList(allItems.filter(function (x) {
          return x.id !== item.id;
        }));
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
        listRevision++;
        item.name = d.item.name;
        render();
      })
      .catch(function (err) {
        alert(err.message);
      });
  }

  /* ---------------- 列表加载 ---------------- */
  function updateList(items) {
    listRevision++;
    allItems = items;
    listError = '';
    render();
    schedulePreview();
  }

  function load() {
    const revision = ++listRevision;
    fetch('/api/list')
      .then(async function (r) {
        const d = await r.json();
        if (!r.ok || !Array.isArray(d.list)) throw new Error(d.error || '无法读取签到记录');
        return d.list;
      })
      .then(function (list) {
        if (revision === listRevision) updateList(list.slice().reverse());
      })
      .catch(function (err) {
        if (revision !== listRevision || allItems.length) return;
        listError = '无法读取签到记录。' + err.message;
        render();
      });
  }

  /* ---------------- 设置 ---------------- */
  function fillSettings(s) {
    if (!s) return;
    settingsRevision++;
    setShowQR.checked = !!s.showQR;
    setShowCount.checked = !!s.showCount;
    setTitle.value = s.title || '';
    setSubtitle.value = s.subtitle || '';
    setPadHint.value = s.padHint || '';
    savedMaxItems = Math.ceil(Number(s.maxItems) || 300);
    setMaxItems.value = s.maxItems || 300;
    setIdleClear.value = s.padIdleClear || 75;
    if (s.formation) fillFormation(s.formation);
    else schedulePreview();
  }

  function loadSettings() {
    const revision = ++settingsRevision;
    fetch('/api/settings')
      .then(function (r) {
        return r.json();
      })
      .then(function (s) {
        if (revision === settingsRevision) fillSettings(s);
      })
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

  /* ---------------- 聚拢造型 ---------------- */
  const formToggle = document.getElementById('formToggle');
  const formBody = document.getElementById('formBody');
  const formChev = document.getElementById('formChev');
  const formKind = document.getElementById('formKind');
  const formText = document.getElementById('formText');
  const formInterval = document.getElementById('formInterval');
  const formPlayback = document.getElementById('formPlayback');
  const formPlaybackHint = document.getElementById('formPlaybackHint');
  const formFillText = document.getElementById('formFillText');
  const formScale = document.getElementById('formScale');
  const formScaleVal = document.getElementById('formScaleVal');
  const formLogo = document.getElementById('formLogo');
  const formTextField = document.getElementById('formTextField');
  const formIntervalField = document.getElementById('formIntervalField');
  const formLogoField = document.getElementById('formLogoField');
  const formPreview = document.getElementById('formPreview');
  const btnGather = document.getElementById('btnGather');
  const btnScatter = document.getElementById('btnScatter');
  const formHint = document.getElementById('formHint');

  let logoImg = null;
  let logoMissing = false;

  function limitText(value, max) {
    return Array.from(value).slice(0, max).join('');
  }

  function normalizeInterval(value) {
    const seconds = Number(value);
    if (value == null || value === '' || !Number.isFinite(seconds)) return 15;
    return Math.max(1, Math.min(3600, Math.round(seconds)));
  }

  function currentForm() {
    return {
      kind: formKind.value,
      text: limitText(formText.value, 240),
      fillText: limitText(formFillText.value, 60),
      intervalSec: normalizeInterval(formInterval.value),
      loop: formPlayback.value === 'loop',
      scale: Number(formScale.value) || 1,
    };
  }

  // 预览专用：造型字体要和大屏保持一致，否则预览的形状和现场对不上。
  // 字体不进 settings，只在这里补上。
  function currentSpec() {
    const f = currentForm();
    if (f.kind === 'text') {
      const stages = ShapeFactory.splitFormationText(f.text);
      f.text = stages[0] || '';
      f.stageCount = stages.length;
    }
    f.font = ShapeFactory.TUNING.font;
    f.weight = ShapeFactory.TUNING.weight;
    return f;
  }

  function formHintShow(msg, ok) {
    formHint.textContent = msg;
    formHint.style.color = ok === false ? '#ff9a9a' : '#6ee7a0';
    formHint.classList.add('show');
    clearTimeout(formHintShow._t);
    formHintShow._t = setTimeout(function () {
      formHint.classList.remove('show');
    }, 2000);
  }

  function syncKindFields() {
    const kind = formKind.value;
    formTextField.hidden = kind !== 'text';
    formIntervalField.hidden = kind !== 'text';
    formLogoField.hidden = kind !== 'logo';
  }

  function syncPlaybackHint() {
    formPlaybackHint.textContent = formPlayback.value === 'loop'
      ? '播放完最后一段后，从第一段继续。'
      : '按顺序播放一次，最后一段留在大屏上。';
  }

  function drawPreviewDots(g, points, radius, color) {
    g.fillStyle = color;
    g.beginPath();
    points.forEach(function (p) {
      g.moveTo(p.x + radius, p.y);
      g.arc(p.x, p.y, radius, 0, Math.PI * 2);
    });
    g.fill();
  }

  function drawPreview() {
    const g = formPreview.getContext('2d');
    const w = formPreview.width;
    const h = formPreview.height;
    g.clearRect(0, 0, w, h);

    const spec = currentSpec();
    let prompt = '';
    if (spec.kind === 'text' && !spec.text.trim()) prompt = '请输入文字';
    if (spec.kind === 'logo' && !logoImg) {
      prompt = logoMissing ? '还没有上传图片' : '图片加载中…';
    }
    if (prompt) {
      g.fillStyle = '#05070e';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#aebfda';
      g.font = '13px sans-serif';
      g.textAlign = 'center';
      g.fillText(prompt, w / 2, h / 2);
      return;
    }

    const tu = ShapeFactory.TUNING;
    const shown = Math.min(allItems.length, savedMaxItems);
    const n = shown * tu.rep;
    const grow = spec.kind === 'text' ? tu.textGrow : 0;
    const mask = ShapeFactory.createMask(spec, w, h, logoImg, grow);

    g.save();
    if (spec.fillText.trim()) {
      g.save();
      g.globalAlpha = 0.58;
      ShapeFactory.drawFillText(g, spec.fillText, w, h);
      g.restore();
    }
    if (n) {
      const sampled = ShapeFactory.sample(spec, w, h, n, { mask });
      const radius = 1.7 * spec.scale;
      drawPreviewDots(g, sampled.points, radius, '#c7dcff');
    }
    if (n || spec.fillText.trim()) {
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(mask, 0, 0, w, h);
    }
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = '#05070e';
    g.fillRect(0, 0, w, h);
    g.restore();

    const label = shown === allItems.length ? shown + ' 人上屏' : shown + ' / ' + allItems.length + ' 人上屏';
    g.fillStyle = '#aebfda';
    g.font = '11px sans-serif';
    g.textAlign = 'left';
    const stageLabel = spec.stageCount > 1 ? ' · 第 1 / ' + spec.stageCount + ' 段' : '';
    g.fillText(label + stageLabel, 8, h - 8);
  }

  let previewTimer = null;
  function schedulePreview() {
    formScaleVal.textContent = (Number(formScale.value) || 1).toFixed(1) + '×';
    clearTimeout(previewTimer);
    previewTimer = setTimeout(drawPreview, 180);
  }

  function loadLogoImage(then) {
    fetch('/api/config')
      .then(function (r) {
        return r.json();
      })
      .then(function (cfg) {
        logoMissing = !cfg.hasLogo;
        if (!cfg.hasLogo) {
          logoImg = null;
          if (then) then();
          return;
        }
        const img = new Image();
        img.onload = function () {
          logoImg = img;
          logoMissing = false;
          if (then) then();
        };
        img.onerror = function () {
          logoImg = null;
          logoMissing = true;
          if (then) then();
        };
        img.src = '/logo.png?v=' + Date.now();
      })
      .catch(function () {
        if (then) then();
      });
  }

  function fillFormation(f) {
    if (!f) return;
    formKind.value = f.kind || 'text';
    formText.value = limitText(f.text == null ? '' : f.text, 240);
    formFillText.value = limitText(f.fillText == null ? '' : f.fillText, 60);
    formInterval.value = normalizeInterval(f.intervalSec);
    formPlayback.value = f.loop === true ? 'loop' : 'once';
    formScale.value = Number(f.scale) || 1;
    syncKindFields();
    syncPlaybackHint();
    schedulePreview();
  }

  formToggle.addEventListener('click', function () {
    const willOpen = formBody.hidden;
    formBody.hidden = !willOpen;
    formChev.classList.toggle('open', willOpen);
    if (willOpen) schedulePreview();
  });

  formKind.addEventListener('change', function () {
    syncKindFields();
    schedulePreview();
  });
  function bindTextPreview(field, max) {
    field.addEventListener('input', function (e) {
      if (e.isComposing) return;
      const clipped = limitText(field.value, max);
      if (clipped !== field.value) field.value = clipped;
      schedulePreview();
    });
  }

  bindTextPreview(formText, 240);
  bindTextPreview(formFillText, 60);
  formPlayback.addEventListener('change', syncPlaybackHint);
  formScale.addEventListener('input', schedulePreview);

  formLogo.addEventListener('change', function () {
    const f = formLogo.files && formLogo.files[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) {
      formHintShow('图片请小于 4MB', false);
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      fetch('/api/logo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: reader.result }),
      })
        .then(function (r) {
          return r.json();
        })
        .then(function (d) {
          if (!d.ok) throw new Error(d.error || '上传失败');
          const img = new Image();
          img.onload = function () {
            logoImg = img;
            logoMissing = false;
            drawPreview();
            formHintShow('图片已上传');
          };
          img.src = '/logo.png?v=' + Date.now();
        })
        .catch(function (e) {
          formHintShow(e.message || '上传失败', false);
        });
    };
    reader.readAsDataURL(f);
  });

  function postFormation(url, payload, okMsg) {
    btnGather.disabled = true;
    btnScatter.disabled = true;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || '下发失败');
        formHintShow(okMsg);
        if (d.formation) fillFormation(d.formation);
      })
      .catch(function (e) {
        formHintShow(e.message || '下发失败', false);
      })
      .then(function () {
        btnGather.disabled = false;
        btnScatter.disabled = false;
      });
  }

  btnGather.addEventListener('click', function () {
    if (!allItems.length) {
      formHintShow('还没有人签到，先让别人签一个', false);
      return;
    }
    const spec = currentForm();
    if (spec.kind === 'text' && !ShapeFactory.splitFormationText(spec.text).length) {
      formHintShow('请输入至少一段文字', false);
      return;
    }
    if (spec.kind === 'logo' && !logoImg) {
      formHintShow('请先上传并加载图片', false);
      return;
    }
    postFormation('/api/gather', spec, '已下发，大屏开始聚拢');
  });

  btnScatter.addEventListener('click', function () {
    postFormation('/api/scatter', {}, '已散开');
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
    btnClear.disabled = true;
    fetch('/api/clear', { method: 'POST' })
      .then(function (r) {
        return r.json().then(function (d) {
          if (!r.ok || !d.ok) throw new Error(d.error || '清屏归档失败');
        });
      })
      .then(load)
      .catch(function (err) {
        alert(err.message || '清屏归档失败');
      })
      .finally(function () {
        btnClear.disabled = false;
      });
  });

  searchEl.addEventListener('input', function () {
    filter = searchEl.value.trim();
    render();
  });

  /* ---------------- 实时同步 ---------------- */
  function connect() {
    const es = new EventSource('/api/events');
    let awaitingFirstSnapshot = true;
    es.onerror = function () {
      if (!awaitingFirstSnapshot) return;
      awaitingFirstSnapshot = false;
      load();
      loadSettings();
    };
    es.onmessage = function (e) {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (_) {
        return;
      }

      if (msg.type === 'init') {
        awaitingFirstSnapshot = false;
        updateList((msg.list || []).slice().reverse());
        fillSettings(msg.settings);
      } else if (msg.type === 'sign') {
        const exists = allItems.some(function (item) {
          return item.id === msg.item.id;
        });
        if (!exists) {
          updateList([msg.item, ...allItems]);
        }
      } else if (msg.type === 'clear') {
        updateList([]);
      } else if (msg.type === 'delete' || msg.type === 'undo') {
        updateList(allItems.filter(function (x) {
          return x.id !== msg.id;
        }));
      } else if (msg.type === 'rename') {
        const it = allItems.find(function (x) {
          return x.id === msg.id;
        });
        if (it) {
          listRevision++;
          it.name = msg.name;
          render();
        }
      } else if (msg.type === 'settings') {
        fillSettings(msg.data);
      } else if (msg.type === 'gather' && msg.formation) {
        fillFormation(msg.formation);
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

  connect();
  loadLogoImage(function () {
    schedulePreview();
  });

  // ?settings=1 直接展开设置面板；?formation=1 直接展开聚拢面板
  if (/[?&]settings=1/.test(location.search)) {
    settingsBody.hidden = false;
    chev.classList.add('open');
  }
  if (/[?&]formation=1/.test(location.search)) {
    formBody.hidden = false;
    formChev.classList.add('open');
  }
})();
