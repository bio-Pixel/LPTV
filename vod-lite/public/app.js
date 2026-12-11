/* Home TV VOD Lite — Legacy iOS 12.5.8 Safari Compatible Client | Strict ES5 */
(function (w, d) {
  'use strict';

  var TERMS_KEY = 'htv-vod-lite-terms';
  var HOME_KEY = 'htv-vod-lite-home-url';
  var POSTERS_KEY = 'htv-vod-lite-posters';

  var state = {
    verified: false,
    sources: [],
    query: '',
    page: 1,
    pagecount: 1,
    results: [],
    detail: null,
    sourceIdx: 0,
    episodeIdx: 0,
    terms: [],
    showPosters: false
  };

  var activeXhr = null;
  var reqSeq = 0;
  var lastKeyAt = 0;

  var OSK = [
    'A','B','C','D','E','F','G','H','I','J',
    'K','L','M','N','O','P','Q','R','S','T',
    'U','V','W','X','Y','Z','0','1','2','3',
    '4','5','6','7','8','9'
  ];

  function el(id) { return d.getElementById(id); }

  function vlcUrl(u) {
    return 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(u);
  }

  function loadPrefs() {
    try {
      var savedTerms = JSON.parse(w.localStorage.getItem(TERMS_KEY) || '[]');
      if (Array.isArray(savedTerms)) { state.terms = savedTerms; }
      state.showPosters = w.localStorage.getItem(POSTERS_KEY) === '1';
    } catch (ignore) {}
    if (el('poster-toggle')) { el('poster-toggle').checked = state.showPosters; }

    // Remember optional ?home=<url> parameter so "返回 Home TV" returns seamlessly
    var m = String(w.location.search || '').match(/[?&]home=([^&]+)/);
    var homeUrl = '';
    if (m && m[1]) {
      try {
        var decoded = decodeURIComponent(m[1]);
        if (/^https?:\/\//i.test(decoded)) {
          homeUrl = decoded;
          w.localStorage.setItem(HOME_KEY, decoded);
        }
      } catch (ignore) {}
    } else {
      try { homeUrl = w.localStorage.getItem(HOME_KEY) || ''; } catch (ignore) {}
    }

    var backLink = el('return-home-tv');
    if (backLink) {
      if (homeUrl) {
        backLink.href = homeUrl;
      } else {
        backLink.onclick = function (e) {
          e.preventDefault();
          releaseVideo();
          if (w.history && w.history.length > 1) { w.history.back(); }
        };
      }
    }
  }

  function saveTerm(q) {
    if (!q) { return; }
    state.terms = [q].concat(state.terms.filter(function (x) { return x !== q; })).slice(0, 8);
    try { w.localStorage.setItem(TERMS_KEY, JSON.stringify(state.terms)); } catch (ignore) {}
    renderTerms();
  }

  function api(method, path, body, done) {
    reqSeq++;
    var seq = reqSeq;
    if (activeXhr) {
      try { activeXhr.abort(); } catch (ignore) {}
      activeXhr = null;
    }
    var xhr = new XMLHttpRequest();
    activeXhr = xhr;
    xhr.open(method, path, true);
    xhr.timeout = 12000;
    if (body !== null && body !== undefined) {
      xhr.setRequestHeader('Content-Type', 'application/json');
    }
    xhr.onload = function () {
      if (seq !== reqSeq) { return; }
      activeXhr = null;
      var parsed = null;
      try { parsed = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
      if (xhr.status === 401) {
        state.verified = false;
        showView('auth');
        if (el('auth-error')) { el('auth-error').textContent = (parsed && parsed.error) || '请重新登录'; }
        done((parsed && parsed.error) || '未登录', null, 401);
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        done((parsed && parsed.error) || ('请求失败：HTTP ' + xhr.status), parsed, xhr.status);
        return;
      }
      done(null, parsed || {}, xhr.status);
    };
    xhr.onerror = function () {
      if (seq !== reqSeq) { return; }
      activeXhr = null;
      done('网络请求失败，请检查网络连接', null, 0);
    };
    xhr.ontimeout = function () {
      if (seq !== reqSeq) { return; }
      activeXhr = null;
      done('请求超时，请重试', null, 0);
    };
    xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
  }

  function releaseVideo() {
    var v = el('video');
    if (!v) { return; }
    try { v.pause(); } catch (ignore) {}
    v.removeAttribute('src');
    try { v.load(); } catch (ignore) {}
  }

  function showView(name) {
    if (name !== 'player') { releaseVideo(); }
    el('auth-view').hidden = name !== 'auth';
    el('browse-view').hidden = name !== 'browse';
    el('detail-view').hidden = name !== 'detail';
    el('player-view').hidden = name !== 'player';
    el('logout-btn').hidden = !state.verified;

    if (name === 'auth' && el('auth-password')) {
      el('http-warn').hidden = w.location.protocol !== 'http:';
      w.setTimeout(function () { try { el('auth-password').focus(); } catch (ignore) {} }, 0);
    } else if (name === 'browse' && el('search-input')) {
      w.setTimeout(function () { try { el('search-input').focus(); } catch (ignore) {} }, 0);
    } else if (name === 'detail' && el('detail-back')) {
      w.setTimeout(function () { try { el('detail-back').focus(); } catch (ignore) {} }, 0);
    } else if (name === 'player' && el('btn-play-pause')) {
      w.setTimeout(function () { try { el('btn-play-pause').focus(); } catch (ignore) {} }, 0);
    }
  }

  function renderTerms() {
    var box = el('history-chips');
    if (!box) { return; }
    box.textContent = '';
    state.terms.forEach(function (term) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = term;
      b.onclick = function () {
        el('search-input').value = term;
        runSearch(term, 1);
      };
      box.appendChild(b);
    });
  }

  function renderOSK() {
    var box = el('osk-box');
    if (!box || box.children.length) { return; }
    OSK.forEach(function (ch) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'osk-key';
      b.textContent = ch;
      b.onclick = function () { el('search-input').value += ch; };
      box.appendChild(b);
    });
    var del = d.createElement('button');
    del.type = 'button';
    del.className = 'osk-key osk-wide';
    del.textContent = '退格';
    del.onclick = function () { el('search-input').value = el('search-input').value.slice(0, -1); };
    var clr = d.createElement('button');
    clr.type = 'button';
    clr.className = 'osk-key osk-wide';
    clr.textContent = '清空';
    clr.onclick = function () { el('search-input').value = ''; };
    var go = d.createElement('button');
    go.type = 'button';
    go.className = 'osk-key osk-wide btn-orange';
    go.textContent = '搜索';
    go.onclick = function () { runSearch(el('search-input').value, 1); };
    box.appendChild(del);
    box.appendChild(clr);
    box.appendChild(go);
  }

  function renderResults() {
    var grid = el('results-grid');
    grid.textContent = '';
    state.results.forEach(function (item) {
      var card = d.createElement('button');
      card.type = 'button';
      card.className = 'vod-card';

      if (state.showPosters && item.pic) {
        var img = d.createElement('img');
        img.className = 'vod-poster';
        img.alt = '';
        img.src = item.pic;
        img.onerror = function () { img.style.display = 'none'; };
        card.appendChild(img);
      }

      var badges = d.createElement('div');
      badges.className = 'vod-badges';
      if (item.typeName) {
        var t1 = d.createElement('span');
        t1.className = 'tag';
        t1.textContent = item.typeName;
        badges.appendChild(t1);
      }
      if (item.hasNativeStream) {
        var t2 = d.createElement('span');
        t2.className = 'tag tag-ok';
        t2.textContent = '原生 HLS';
        badges.appendChild(t2);
      }
      card.appendChild(badges);

      var title = d.createElement('strong');
      title.className = 'vod-title';
      title.textContent = item.name;
      card.appendChild(title);

      var meta = d.createElement('span');
      meta.className = 'vod-meta';
      meta.textContent = [item.year, item.area, item.remarks].filter(Boolean).join(' · ') || item.sourceName;
      card.appendChild(meta);

      card.onclick = function () { openDetail(item); };
      grid.appendChild(card);
    });

    el('pager').hidden = state.pagecount <= 1;
    el('prev-page').disabled = state.page <= 1;
    el('next-page').disabled = state.page >= state.pagecount;
    el('page-info').textContent = state.page + ' / ' + state.pagecount;
  }

  function runSearch(keyword, pg) {
    var wd = String(keyword || '').replace(/^\s+|\s+$/g, '');
    if (!wd) {
      el('browse-status').textContent = '请输入片名关键词进行搜索。';
      return;
    }
    state.query = wd;
    state.page = pg || 1;
    saveTerm(wd);
    el('browse-status').textContent = '正在搜索「' + wd + '」…';
    api('GET', '/api/search?wd=' + encodeURIComponent(wd) + '&pg=' + state.page, null, function (err, data) {
      if (err) {
        el('browse-status').textContent = err;
        return;
      }
      state.results = Array.isArray(data.list) ? data.list : [];
      state.page = data.page || 1;
      state.pagecount = data.pagecount || 1;
      el('browse-status').textContent = state.results.length
        ? ('共找到 ' + (data.total || state.results.length) + ' 条结果（第 ' + state.page + ' / ' + state.pagecount + ' 页）')
        : '没有找到匹配的影片，请尝试更简短的关键词。';
      renderResults();
    });
  }

  function renderDetail() {
    var det = state.detail;
    if (!det) { return; }
    var info = det.videoInfo || {};
    el('detail-title').textContent = info.title || '';
    el('detail-meta').textContent = [info.year, info.area, info.typeName, info.remarks, info.sourceName].filter(Boolean).join(' · ');
    el('detail-desc').textContent = info.desc || '暂无简介。';

    var coverWrap = el('detail-cover-wrap');
    coverWrap.textContent = '';
    if (state.showPosters && info.cover) {
      var img = d.createElement('img');
      img.className = 'detail-cover';
      img.alt = '';
      img.src = info.cover;
      coverWrap.appendChild(img);
      coverWrap.hidden = false;
    } else {
      coverWrap.hidden = true;
    }

    var sources = Array.isArray(det.playSources) ? det.playSources : [];
    var sBar = el('sources-bar');
    sBar.textContent = '';
    sources.forEach(function (src, idx) {
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'source-btn' + (idx === state.sourceIdx ? ' is-active' : '');
      btn.textContent = src.name + (src.nativeCompatible ? (' · 原生 ' + src.format.toUpperCase()) : ' · 仅网页播放');
      btn.onclick = function () {
        state.sourceIdx = idx;
        renderDetail();
      };
      sBar.appendChild(btn);
    });

    var epGrid = el('episodes-grid');
    epGrid.textContent = '';
    var activeSrc = sources[state.sourceIdx];
    if (!activeSrc || !activeSrc.episodes || !activeSrc.episodes.length) {
      epGrid.textContent = '该播放源暂无剧集。';
      return;
    }

    activeSrc.episodes.forEach(function (ep, idx) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'ep-btn';
      b.textContent = ep.name;
      b.onclick = function () {
        state.episodeIdx = idx;
        playEpisode(idx);
      };
      epGrid.appendChild(b);
    });
  }

  function openDetail(item) {
    el('browse-status').textContent = '正在加载《' + item.name + '》剧集…';
    api('GET', '/api/detail?id=' + encodeURIComponent(item.vodId) + '&source=' + encodeURIComponent(item.sourceKey || ''), null, function (err, data) {
      if (err) {
        el('browse-status').textContent = err;
        return;
      }
      el('browse-status').textContent = '';
      state.detail = data;
      state.sourceIdx = 0;
      state.episodeIdx = 0;
      renderDetail();
      showView('detail');
    });
  }

  function playEpisode(idx) {
    var det = state.detail;
    if (!det || !det.playSources || !det.playSources[state.sourceIdx]) { return; }
    var src = det.playSources[state.sourceIdx];
    if (idx < 0 || idx >= src.episodes.length) { return; }
    state.episodeIdx = idx;
    var ep = src.episodes[idx];
    var v = el('video');

    showView('player');
    el('player-title').textContent = (det.videoInfo.title || '') + ' · ' + ep.name;
    el('player-sub').textContent = src.name + ' · ' + (ep.nativeCompatible ? '直连原生播放 (' + ep.format.toUpperCase() + ')' : '非原生直链');
    el('btn-vlc').href = vlcUrl(ep.url);
    el('btn-prev-ep').disabled = idx <= 0;
    el('btn-next-ep').disabled = idx >= src.episodes.length - 1;

    releaseVideo();
    if (!ep.nativeCompatible) {
      el('player-status').textContent = '当前线路为网页播放器地址，Safari 原生 <video> 无法直接播放。请返回选择「原生 HLS」线路或尝试用 VLC 打开。';
      return;
    }

    el('player-status').textContent = '正在直连媒体服务器加载 ' + ep.format.toUpperCase() + '…';
    v.src = ep.url;
    v.load();
    try {
      var pr = v.play();
      if (pr && pr.catch) {
        pr.catch(function () {
          el('player-status').textContent = '视频已就绪，请轻点视频播放按钮或「播放 / 暂停」开始播放。';
        });
      }
    } catch (e) {
      el('player-status').textContent = '请轻点视频播放按钮开始播放。';
    }
  }

  function boot() {
    loadPrefs();
    renderTerms();
    renderOSK();

    api('GET', '/api/status', null, function (err, data) {
      if (err) {
        showView('auth');
        el('auth-error').textContent = err;
        return;
      }
      state.verified = !!data.verified;
      state.sources = Array.isArray(data.defaultSources) ? data.defaultSources : [];
      if (state.sources.length) {
        el('source-badge').textContent = state.sources.map(function (s) { return s.name; }).join(' · ');
      }
      if (!data.configured) {
        showView('auth');
        el('auth-error').textContent = '服务端尚未配置 VOD_PASSWORD，请联系管理员在 .env 中设置后重启容器。';
        return;
      }
      if (state.verified) {
        showView('browse');
        el('browse-status').textContent = '已连接 · 输入片名开始搜索（支持遥控器方向键与触摸操作）';
      } else {
        showView('auth');
      }
    });
  }

  // Wire UI handlers
  el('auth-form').onsubmit = function (e) {
    e.preventDefault();
    var pw = el('auth-password').value;
    el('auth-password').value = '';
    el('auth-error').textContent = '正在验证…';
    api('POST', '/api/auth', { password: pw }, function (err) {
      if (err) { el('auth-error').textContent = err; return; }
      el('auth-error').textContent = '';
      state.verified = true;
      showView('browse');
      el('browse-status').textContent = '登录成功 · 输入片名开始搜索';
    });
  };

  el('logout-btn').onclick = function () {
    api('DELETE', '/api/auth', null, function () {
      state.verified = false;
      state.results = [];
      showView('auth');
    });
  };

  el('search-form').onsubmit = function (e) {
    e.preventDefault();
    runSearch(el('search-input').value, 1);
  };

  el('osk-toggle').onclick = function () {
    el('osk-box').hidden = !el('osk-box').hidden;
  };

  el('poster-toggle').onchange = function () {
    state.showPosters = !!this.checked;
    try { w.localStorage.setItem(POSTERS_KEY, state.showPosters ? '1' : '0'); } catch (ignore) {}
    renderResults();
  };

  el('prev-page').onclick = function () { if (state.page > 1) { runSearch(state.query, state.page - 1); } };
  el('next-page').onclick = function () { if (state.page < state.pagecount) { runSearch(state.query, state.page + 1); } };
  el('detail-back').onclick = function () { showView('browse'); };
  el('player-back').onclick = function () { showView('detail'); };
  el('btn-prev-ep').onclick = function () { playEpisode(state.episodeIdx - 1); };
  el('btn-next-ep').onclick = function () { playEpisode(state.episodeIdx + 1); };

  el('btn-play-pause').onclick = function () {
    var v = el('video');
    if (v.paused) {
      try { v.play(); } catch (ignore) {}
    } else {
      v.pause();
    }
  };

  el('btn-fullscreen').onclick = function () {
    var v = el('video');
    try {
      if (v.webkitEnterFullscreen) { v.webkitEnterFullscreen(); }
      else if (v.requestFullscreen) { v.requestFullscreen(); }
      else { el('player-status').textContent = '请使用视频控件上的全屏按钮'; }
    } catch (e) {
      el('player-status').textContent = '请先开始播放后再进入全屏';
    }
  };

  var videoEl = el('video');
  videoEl.addEventListener('playing', function () {
    el('player-status').textContent = '正在直连播放' + (videoEl.videoHeight ? (' · ' + videoEl.videoHeight + 'p') : '');
  });
  videoEl.addEventListener('error', function () {
    if (videoEl.getAttribute('src')) {
      el('player-status').textContent = '浏览器无法直接解码当前视频源（可能为编码、TLS 证书或网络限制）。请尝试切换其他线路，或点击「用 VLC 打开」。';
    }
  });

  // Spatial Focus Navigation for Bluetooth HID Remote & Keyboard
  function moveFocus(dir) {
    var scope = !el('player-view').hidden ? el('player-view')
      : !el('detail-view').hidden ? el('detail-view')
      : !el('auth-view').hidden ? el('auth-view')
      : d;
    var nodes = Array.prototype.filter.call(scope.querySelectorAll('button,a[href],input'), function (n) {
      var r = n.getBoundingClientRect ? n.getBoundingClientRect() : null;
      return !n.disabled && !n.hidden && r && r.width > 0 && r.height > 0;
    });
    if (!nodes.length) { return; }
    var active = d.activeElement;
    if (nodes.indexOf(active) < 0) { nodes[0].focus(); return; }
    var r = active.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var horiz = dir === 'left' || dir === 'right';
    var sign = (dir === 'left' || dir === 'up') ? -1 : 1;
    var best = null, bestScore = Infinity;
    nodes.forEach(function (n) {
      if (n === active) { return; }
      var b = n.getBoundingClientRect();
      var dx = (b.left + b.width / 2) - cx;
      var dy = (b.top + b.height / 2) - cy;
      var primary = (horiz ? dx : dy) * sign;
      var secondary = Math.abs(horiz ? dy : dx);
      if (primary <= 4) { return; }
      var score = primary + 2.5 * secondary;
      if (score < bestScore) { bestScore = score; best = n; }
    });
    if (best) {
      best.focus();
      try { best.scrollIntoView({ block: 'nearest' }); } catch (ignore) {}
    }
  }

  d.addEventListener('keydown', function (e) {
    var k = e.key || '';
    if (e.target && e.target.tagName === 'INPUT') {
      if (k === 'Escape') { e.preventDefault(); e.target.blur(); }
      return;
    }
    var now = Date.now();
    if (now - lastKeyAt < 130) { return; }
    if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault(); lastKeyAt = now;
      moveFocus(k.replace('Arrow', '').toLowerCase());
    } else if (k === 'Escape' || k === 'Backspace') {
      e.preventDefault(); lastKeyAt = now;
      if (!el('player-view').hidden) { showView('detail'); }
      else if (!el('detail-view').hidden) { showView('browse'); }
    } else if (k === ' ' && !el('player-view').hidden) {
      e.preventDefault(); lastKeyAt = now;
      el('btn-play-pause').click();
    } else if (k === 'h' || k === 'Home') {
      e.preventDefault(); lastKeyAt = now;
      el('return-home-tv').click();
    }
  });

  w.addEventListener('pagehide', releaseVideo);
  boot();
}(window, document));
