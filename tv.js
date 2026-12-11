/* Home TV 2.0 | Live TV Immersive Stage, iPad Touch Fix, OSD & Command Bus | ES5 */
(function (w, d) {
  'use strict';

  var p = w.TVPlayer;
  var v = d.getElementById('video');
  var page = 0;
  var PAGE_SIZE = 10;
  var hideTimer = null;
  var osdTimer = null;
  var msgTimer = null;
  var digitTimer = null;
  var digits = '';
  var previousFocus = null;
  var previousLiveChannel = null;
  var lastActiveLive = null;
  var actions = {};

  var CATEGORIES = [
    { key: '全部', i18n: 'catAll' },
    { key: '收藏', i18n: 'catFav' },
    { key: '最近观看', i18n: 'catRecent' },
    { key: 'CCTV', i18n: 'catCctv' },
    { key: '卫视', i18n: 'catWeishi' },
    { key: '地方台', i18n: 'catLocal' },
    { key: '新闻', i18n: 'catNews' },
    { key: '纪录片', i18n: 'catDoc' },
    { key: '其他', i18n: 'catOther' }
  ];

  function el(id) { return d.getElementById(id); }
  function t(key, fb) { return (w.TVI18n && w.TVI18n.t) ? w.TVI18n.t(key) : fb; }
  function mode() { return d.body.classList.contains('tv-mode'); }
  function channels() { return p.items().filter(function (x) { return x.kind === 'live'; }); }
  function selected(key) {
    return p.items().filter(function (x) {
      return TV.key(x) === key || x.name === key;
    })[0];
  }

  function padNum(n) {
    if (!n) { return '--'; }
    return n < 10 ? '0' + n : String(n);
  }

  function delayMs() {
    var input = el('tv-delay');
    var sec = input ? Number(input.value) : 8;
    if (!isFinite(sec) || sec < 2) { sec = 8; }
    return sec * 1000;
  }

  function digitTimeoutMs() {
    return (w.TVI18n && w.TVI18n.digitTimeout) ? w.TVI18n.digitTimeout() : 1500;
  }

  function showFallbackEnabled() {
    return (w.TVI18n && w.TVI18n.showFallbackBtn) ? w.TVI18n.showFallbackBtn() : true;
  }

  function resolutionText() {
    if (!v || !v.videoHeight) { return ''; }
    if (v.videoHeight >= 2100) { return '4K'; }
    if (v.videoHeight >= 1000) { return '1080p'; }
    if (v.videoHeight >= 700) { return '720p'; }
    return v.videoHeight + 'p';
  }

  // Unified iOS 12 WebKit & Desktop tap helper:
  // Handles touchstart/touchend directly (eliminating 300ms delay and <video> touch swallowing)
  // while deduplicating the synthetic click that follows touchend.
  function bindTap(node, handler) {
    if (!node) { return; }
    var startX = 0, startY = 0, startTime = 0, lastTouchAt = 0;

    node.addEventListener('touchstart', function (e) {
      if (!e.touches || e.touches.length !== 1) { startTime = 0; return; }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
    }, false);

    node.addEventListener('touchend', function (e) {
      if (!startTime || !e.changedTouches || !e.changedTouches.length) { return; }
      var dx = Math.abs(e.changedTouches[0].clientX - startX);
      var dy = Math.abs(e.changedTouches[0].clientY - startY);
      var dt = Date.now() - startTime;
      startTime = 0;
      if (dx < 20 && dy < 20 && dt < 700) {
        lastTouchAt = Date.now();
        e.preventDefault();
        handler(e);
      }
    }, false);

    node.addEventListener('click', function (e) {
      if (Date.now() - lastTouchAt < 550) { return; }
      handler(e);
    }, false);
  }

  function syncFallbackButton() {
    var fab = el('tv-fab-channels');
    var castFab = el('tv-fab-cast');
    var showCast = mode() &&
      (!el('tv-overlay') || el('tv-overlay').hidden) &&
      (!el('vod-overlay') || el('vod-overlay').hidden) &&
      (!el('play-prompt') || el('play-prompt').hidden);
    if (castFab) { castFab.hidden = !showCast; }
    if (!fab) { return; }
    var visible = mode() &&
      showFallbackEnabled() &&
      el('tv-overlay').hidden &&
      (!el('tv-osd') || el('tv-osd').hidden) &&
      (!el('play-prompt') || el('play-prompt').hidden);
    fab.hidden = !visible;
  }

  function message(s, delay) {
    clearTimeout(msgTimer);
    var node = el('tv-message');
    if (!node) { return; }
    node.textContent = s;
    node.hidden = false;
    if (delay) {
      msgTimer = setTimeout(function () { node.hidden = true; }, delay);
    }
  }

  function showOSD(statusText, duration) {
    var osd = el('tv-osd');
    var x = p.current();
    if (!osd || !x) { return; }

    el('osd-number').textContent = x.kind === 'live' ? padNum(x.channelNumber) : 'VOD';
    el('osd-name').textContent = x.name;
    el('osd-cat').textContent = x.group || (x.kind === 'live' ? t('liveTag', '直播') : t('vodTag', '点播'));

    var favBadge = el('osd-fav-badge');
    if (favBadge) { favBadge.hidden = !p.isFavorite(x); }

    el('osd-source').textContent = '线路 ' + (p.line() + 1) + ' / ' + x.urls.length;

    var res = resolutionText();
    var resEl = el('osd-res');
    if (resEl) {
      if (res) {
        resEl.textContent = res;
        resEl.hidden = false;
      } else {
        resEl.hidden = true;
      }
    }

    el('osd-status').textContent = statusText || '';

    if (mode() && el('tv-overlay').hidden) {
      osd.hidden = false;
      syncFallbackButton();
      clearTimeout(osdTimer);
      osdTimer = setTimeout(function () {
        osd.hidden = true;
        syncFallbackButton();
      }, duration || 3000);
    }
  }

  w.tvStatus = function (s) {
    var x = p.current();
    if (!x) { return; }
    if (mode()) {
      showOSD(s, 3000);
    }
    var dockFav = el('dock-fav');
    if (dockFav) {
      dockFav.textContent = p.isFavorite(x) ? ('★ ' + t('favDone', '已收藏')) : ('☆ ' + t('favAdd', '收藏'));
    }
    var dockLast = el('dock-last-ch');
    if (dockLast) {
      dockLast.hidden = !(previousLiveChannel && previousLiveChannel !== x);
    }
  };

  function updatePlayPrompt(show, customSub) {
    var prompt = el('play-prompt');
    if (!prompt) { return; }
    var x = p.current();
    if (!show || !x || !mode()) {
      prompt.hidden = true;
      syncFallbackButton();
      return;
    }
    el('prompt-badge').textContent = x.kind === 'live'
      ? (t('liveTag', '直播') + ' · CH ' + padNum(x.channelNumber))
      : t('vodTag', '点播');
    el('prompt-title').textContent = x.name;
    var defaultSub = x.kind === 'vod'
      ? '轻点播放开始观看，或直接用 VLC 打开；也可以返回影片选集。'
      : t('promptHint', '轻点播放开始观看，也可以直接打开频道菜单或用 VLC 播放。');
    el('prompt-sub').textContent = customSub || defaultSub;
    el('prompt-menu-btn').hidden = x.kind !== 'live';
    if (el('prompt-back-btn')) {
      el('prompt-back-btn').textContent = x.kind === 'vod' ? '返回选集' : t('btnBackHome', '返回桌面');
    }
    prompt.hidden = false;
    syncFallbackButton();
    if (el('tv-menu').hidden && el('prompt-play-btn')) {
      el('prompt-play-btn').focus();
    }
  }

  function hide() {
    clearTimeout(hideTimer);
    el('tv-overlay').hidden = true;
    el('tv-menu').hidden = true;
    if (mode() && p.isAutoplayBlocked && p.isAutoplayBlocked() && p.current()) {
      updatePlayPrompt(true, el('status') ? el('status').textContent : '');
    }
    syncFallbackButton();
    if (mode()) {
      if (el('play-prompt') && !el('play-prompt').hidden && el('prompt-play-btn')) {
        el('prompt-play-btn').focus();
      } else {
        v.focus();
      }
    }
  }

  function resetHideTimer() {
    clearTimeout(hideTimer);
    if (mode() && !el('tv-overlay').hidden) {
      hideTimer = setTimeout(hide, delayMs());
    }
  }

  function wake() {
    if (!mode()) { return; }
    if (el('tv-osd')) { el('tv-osd').hidden = true; }
    if (el('play-prompt')) { el('play-prompt').hidden = true; }
    el('tv-overlay').hidden = false;
    var x = p.current();
    if (el('tv-menu-btn')) { el('tv-menu-btn').hidden = !!(x && x.kind === 'vod'); }
    if (el('dock-fav') && x) {
      el('dock-fav').textContent = p.isFavorite(x) ? ('★ ' + t('favDone', '已收藏')) : ('☆ ' + t('favAdd', '收藏'));
    }
    if (el('dock-last-ch')) {
      el('dock-last-ch').hidden = !(previousLiveChannel && previousLiveChannel !== x);
    }
    syncFallbackButton();
    resetHideTimer();
  }

  function enterMode(focusTarget) {
    if (w.TVArtwork && w.TVArtwork.onHomeHidden) { w.TVArtwork.onHomeHidden(); }
    if (!mode()) {
      previousFocus = d.activeElement;
      d.body.classList.add('tv-mode');
      v.controls = false;
      v.removeAttribute('controls');
      v.tabIndex = 0;
    }
    var x = p.current();
    if (x) {
      if (x.kind === 'live') { lastActiveLive = x; }
      showOSD(el('status') ? el('status').textContent : '', 3000);
      if (p.isAutoplayBlocked && p.isAutoplayBlocked()) {
        updatePlayPrompt(true);
      }
    }
    if (focusTarget === 'menu') {
      menu();
    } else if (focusTarget === 'overlay') {
      wake();
      if (el('tv-menu-btn') && !el('tv-menu-btn').hidden) {
        el('tv-menu-btn').focus();
      } else if (el('dock-pause')) {
        el('dock-pause').focus();
      }
    } else {
      el('tv-overlay').hidden = true;
      el('tv-menu').hidden = true;
      syncFallbackButton();
      v.focus();
    }
  }

  function exitMode() {
    if (!mode()) { return; }
    clearTimeout(hideTimer);
    clearTimeout(osdTimer);
    clearTimeout(digitTimer);
    digits = '';
    // Stop video & audio immediately and release media resources while preserving last watched channel
    if (p && p.releasePlayback) {
      p.releasePlayback();
    } else if (v) {
      try { v.pause(); } catch (ignore) {}
      v.removeAttribute('src');
      try { v.load(); } catch (ignore) {}
    }
    if (w.TVVodPlayer && w.TVVodPlayer.cleanup) {
      w.TVVodPlayer.cleanup();
    }
    hide();
    if (el('tv-osd')) { el('tv-osd').hidden = true; }
    if (el('play-prompt')) { el('play-prompt').hidden = true; }
    if (el('tv-digits')) { el('tv-digits').hidden = true; }
    d.body.classList.remove('tv-mode');
    syncFallbackButton();
    if (w.TVUI && w.TVUI.onExitPlayer) {
      w.TVUI.onExitPlayer();
    }
    if (previousFocus && previousFocus.focus && d.body.contains(previousFocus)) {
      try { previousFocus.focus(); } catch (ignore) {}
    }
  }

  function toggle() {
    if (mode()) {
      exitMode();
    } else {
      enterMode('overlay');
    }
  }

  function matchCategory(x, cat) {
    if (cat === '全部') { return true; }
    if (cat === '收藏') { return p.isFavorite(x); }
    if (cat === '最近观看') {
      var k = TV.key(x);
      return p.history().some(function (h) { return h.key === k; });
    }
    if (cat === 'CCTV' || cat === '央视') {
      return /^CCTV|^CGTN/i.test(x.name) || x.group === '中央';
    }
    if (cat === '卫视') {
      return x.name.indexOf('卫视') >= 0;
    }
    if (cat === '地方台' || cat === '地方') {
      return (x.group === '地方' || x.group === '黑龙江' || x.group === '哈尔滨') && x.name.indexOf('卫视') < 0;
    }
    if (cat === '新闻') {
      return x.name.indexOf('新闻') >= 0 || x.name.indexOf('资讯') >= 0 || x.name === 'CCTV-13' || x.name === 'CGTN 英语' || x.name === '凤凰中文';
    }
    if (cat === '纪录片' || cat === '纪录') {
      return x.name.indexOf('纪录') >= 0 || x.name.indexOf('纪实') >= 0 || x.name.indexOf('科教') >= 0 || x.name === 'CCTV-9' || x.name === 'CCTV-10';
    }
    if (cat === '其他') {
      return x.group === '其他' || (!matchCategory(x, 'CCTV') && !matchCategory(x, '卫视') && !matchCategory(x, '地方台'));
    }
    return (x.group + ' ' + x.name).indexOf(cat) >= 0;
  }

  function renderCategoryRail() {
    var rail = el('tv-cat-rail');
    var select = el('tv-filter');
    if (!rail || !select) { return; }
    var active = select.value || '全部';
    rail.textContent = '';
    CATEGORIES.forEach(function (cat) {
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-cat-btn' + (active === cat.key ? ' is-active' : '');
      btn.textContent = t(cat.i18n, cat.key);
      btn.setAttribute('data-cat', cat.key);
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(active === cat.key));
      btn.onclick = function () {
        select.value = cat.key;
        page = 0;
        renderCategoryRail();
        draw();
        resetHideTimer();
      };
      rail.appendChild(btn);
    });
  }

  function draw() {
    var f = el('tv-filter').value || '全部';
    var rows = channels().filter(function (x) { return matchCategory(x, f); });
    if (f === '最近观看') {
      var histKeys = p.history().map(function (h) { return h.key; });
      rows.sort(function (a, b) {
        return histKeys.indexOf(TV.key(a)) - histKeys.indexOf(TV.key(b));
      });
    }

    var list = el('tv-list');
    list.textContent = '';

    var totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (page >= totalPages) { page = 0; }
    if (page < 0) { page = totalPages - 1; }

    var slice = rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    if (!slice.length) {
      var empty = d.createElement('p');
      empty.className = 'hint';
      empty.style.padding = '18px 10px';
      empty.textContent = f === '收藏'
        ? t('libEmptyFav', '暂无收藏频道')
        : (f === '最近观看' ? t('libEmptyHistory', '暂无最近观看记录') : '该分类下暂无频道');
      list.appendChild(empty);
    }

    slice.forEach(function (x) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'drawer-ch-btn';
      b.setAttribute('aria-current', String(x === p.current()));

      var left = d.createElement('span');
      left.className = 'drawer-ch-left';

      var num = d.createElement('span');
      num.className = 'drawer-ch-num';
      num.textContent = padNum(x.channelNumber);

      var name = d.createElement('span');
      name.className = 'drawer-ch-name';
      name.textContent = x.name;

      left.appendChild(num);
      left.appendChild(name);

      var right = d.createElement('span');
      right.className = 'drawer-ch-right';

      var cat = d.createElement('span');
      cat.className = 'drawer-ch-cat';
      cat.textContent = x.group;
      right.appendChild(cat);

      if (p.isFavorite(x)) {
        var fav = d.createElement('span');
        fav.className = 'drawer-ch-fav';
        fav.textContent = '★';
        fav.setAttribute('aria-label', '已收藏');
        right.appendChild(fav);
      }

      b.appendChild(left);
      b.appendChild(right);
      b.onclick = function () { play(x); };
      list.appendChild(b);
    });

    if (el('tv-prev-page')) { el('tv-prev-page').hidden = totalPages <= 1; }
    if (el('tv-more')) { el('tv-more').hidden = rows.length <= PAGE_SIZE; }
    if (el('tv-page-label')) { el('tv-page-label').textContent = (page + 1) + ' / ' + totalPages; }
  }

  function play(x) {
    if (!x) { return; }
    if (x.kind === 'live' && lastActiveLive && lastActiveLive !== x) {
      previousLiveChannel = lastActiveLive;
    }
    if (x.kind === 'live') { lastActiveLive = x; }
    updatePlayPrompt(false);
    p.play(x);
    if (!mode()) {
      enterMode('clean');
    } else {
      hide();
    }
    showOSD('正在连接 · 线路 ' + (p.line() + 1), 3000);
  }

  function menu() {
    if (!mode()) { enterMode('overlay'); }
    wake();
    el('tv-menu').hidden = false;
    renderCategoryRail();
    var f = el('tv-filter').value || '全部';
    var rows = channels().filter(function (x) { return matchCategory(x, f); });
    var curIdx = rows.indexOf(p.current());
    page = curIdx >= 0 ? Math.floor(curIdx / PAGE_SIZE) : 0;
    draw();
    var activeBtn = el('tv-list').querySelector('[aria-current="true"]') || el('tv-list').firstChild || el('tv-cat-rail').firstChild;
    if (activeBtn && activeBtn.focus) { activeBtn.focus(); }
  }

  function hideDigitsHud() {
    if (el('tv-digits')) { el('tv-digits').hidden = true; }
  }

  function showDigitsHud(str) {
    var hud = el('tv-digits');
    if (!hud) { message(str); return; }
    var n = Number(str);
    var match = channels().filter(function (i) { return i.channelNumber === n; })[0];
    el('tv-digits-value').textContent = str;
    el('tv-digits-preview').textContent = match ? match.name : t('digitNoMatch', '无对应频道');
    hud.hidden = false;
  }

  function commit() {
    clearTimeout(digitTimer);
    if (!digits) { return; }
    var n = Number(digits);
    digits = '';
    hideDigitsHud();
    var x = channels().filter(function (i) { return i.channelNumber === n; })[0];
    if (x) {
      play(x);
    } else {
      message('没有编号 ' + n + ' 的频道', 2500);
    }
  }

  function digit(n) {
    if (!mode()) { enterMode('clean'); }
    digits = (digits + String(n)).slice(-4);
    showDigitsHud(digits);
    clearTimeout(digitTimer);
    digitTimer = setTimeout(commit, digitTimeoutMs());
  }

  function step(n) {
    var rows = channels();
    if (!rows.length) { return; }
    var i = rows.indexOf(p.current());
    var target = rows[i < 0 ? 0 : (i + n + rows.length) % rows.length];
    play(target);
  }

  function lastChannel() {
    if (previousLiveChannel && channels().indexOf(previousLiveChannel) >= 0) {
      play(previousLiveChannel);
    } else {
      message('暂无上一个频道记录', 2000);
    }
  }

  function openLiveTV() {
    var liveList = channels();
    var cur = p.current();
    var target = (cur && cur.kind === 'live') ? cur : null;

    if (!target) {
      var hist = p.history();
      var i, found;
      for (i = 0; i < hist.length; i++) {
        if (hist[i].key.indexOf('live:') === 0) {
          found = selected(hist[i].key);
          if (found) { target = found; break; }
        }
      }
      if (!target && liveList.length) { target = liveList[0]; }
    }

    if (!target) {
      if (w.TVUI && w.TVUI.showView) { w.TVUI.showView('settings', 'updates'); }
      return;
    }

    enterMode('clean');
    if (p.current() !== target || !v.getAttribute('src')) {
      p.play(target);
    } else if (v.paused) {
      var pr;
      try {
        pr = v.play();
        if (pr && pr.catch) {
          pr.catch(function () { updatePlayPrompt(true); });
        }
      } catch (e) {
        updatePlayPrompt(true);
      }
    }
    showOSD(el('status') ? el('status').textContent : '', 3000);
  }

  // Centralized Action Bus (Touch, Keyboard, Bluetooth HID, Phone Remote, Future AI Voice)
  actions.playChannel = function (a) {
    if (a && a.channelNumber) {
      digits = String(a.channelNumber);
      commit();
      return '正在切换到 ' + a.channelNumber + ' 台';
    }
    var target = selected(a && (a.channelName || a.id));
    if (target) {
      play(target);
      return '已切换到 ' + target.name;
    }
    return '未找到频道';
  };
  actions.playChannelByNumber = function (a) { digits = String(a.number); commit(); };
  actions.nextChannel = function () { step(1); return '下一台'; };
  actions.previousChannel = function () { step(-1); return '上一台'; };
  actions.lastChannel = lastChannel;
  actions.switchSource = function () {
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      w.TVVodPlayer.toggleSourceDrawer();
      return '已打开点播换源列表';
    }
    if (el('next')) {
      el('next').click();
      wake();
      return '已切换直播线路 ' + (p.line() + 1);
    }
    return '当前无可用备用线路';
  };
  actions.searchMovie = function (a) {
    var q = a && String(a.query || a.text || '').replace(/^\s+|\s+$/g, '');
    if (!q) { return '请输入搜索关键词'; }
    if (mode()) { exitMode(); }
    if (el('cinema-detail')) { el('cinema-detail').hidden = true; }
    if (w.TVUI && w.TVUI.showView) { w.TVUI.showView('cinema'); }
    if (el('cinema-query')) { el('cinema-query').value = q; }
    if (w.TVCinema && w.TVCinema.search) {
      w.TVCinema.search(q);
      return '正在搜索《' + q + '》';
    }
    return '在线影视模块未就绪';
  };
  actions.search = actions.searchMovie;
  actions.togglePlay = function () {
    if (!v) { return false; }
    if (v.paused) { actions.play(); return '继续播放'; }
    actions.pause();
    return '已暂停';
  };
  actions.volumeUp = function () {
    if (!v) { return false; }
    v.muted = false;
    var nextVol = Math.min(1, Math.round(((v.volume || 0) + 0.1) * 10) / 10);
    try { v.volume = nextVol; } catch (ignore) {}
    var pct = Math.round(v.volume * 100);
    message('音量 ' + pct + '%（iOS 设备请同时使用硬件音量键）', 2200);
    return '音量 ' + pct + '%';
  };
  actions.volumeDown = function () {
    if (!v) { return false; }
    var nextVol = Math.max(0, Math.round(((v.volume || 0) - 0.1) * 10) / 10);
    try { v.volume = nextVol; } catch (ignore) {}
    var pct = Math.round(v.volume * 100);
    message('音量 ' + pct + '%', 2200);
    return '音量 ' + pct + '%';
  };
  actions.keepSource = function () { if (el('keep-source') && !el('keep-source').hidden) { el('keep-source').click(); } };
  actions.showChannelMenu = menu;
  actions.hideChannelMenu = hide;
  actions.toggleFullscreen = toggle;
  actions.enterNativeFullscreen = function () { el('full').click(); };
  actions.openLiveTV = openLiveTV;
  actions.openVOD = function () {
    exitMode();
    if (p && p.releasePlayback) { p.releasePlayback(); }
    if (w.TVUI) { w.TVUI.showView('cinema'); }
  };
  actions.openFavorites = function () { openLiveTV(); el('tv-filter').value = '收藏'; menu(); };
  actions.openHistory = function () { openLiveTV(); el('tv-filter').value = '最近观看'; menu(); };
  actions.openSettings = function (a) { exitMode(); if (w.TVUI) { w.TVUI.showView('settings', a && a.section); } };
  actions.stop = function () { p.stop(); exitMode(); };
  actions.toggleFavorite = function () {
    var x = p.current();
    if (!x) { return; }
    var nowFav = p.toggleFavorite(x);
    message(x.name + (nowFav ? ' · 已加入收藏' : ' · 已取消收藏'), 2200);
    if (mode()) { showOSD(nowFav ? '已收藏' : '已取消收藏', 2500); }
    if (!el('tv-menu').hidden) { draw(); }
  };

  actions.play = function () {
    updatePlayPrompt(false);
    if (!v.getAttribute('src')) {
      el('retry').click();
    } else {
      var promise;
      try {
        promise = v.play();
        if (promise && promise.catch) {
          promise.catch(function () {
            updatePlayPrompt(true);
            w.tvStatus('请轻点播放');
          });
        }
      } catch (e) {
        updatePlayPrompt(true);
      }
    }
  };
  actions.pause = function () { v.pause(); };
  actions.digit = function (a) { digit(a.number); };

  actions.ok = function () {
    if (digits) { commit(); return; }
    if (mode() && el('play-prompt') && !el('play-prompt').hidden) {
      if (d.activeElement && el('play-prompt').contains(d.activeElement)) {
        d.activeElement.click();
      } else {
        actions.play();
      }
      return;
    }
    if (mode() && el('tv-overlay').hidden) {
      menu();
      return;
    }
    if (d.activeElement && d.activeElement !== d.body) {
      d.activeElement.click();
    }
  };

  actions.goBack = function () {
    if (digits) {
      digits = '';
      clearTimeout(digitTimer);
      hideDigitsHud();
      return;
    }
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      var epDrawer = el('vod-ep-drawer');
      var srcDrawer = el('vod-src-drawer');
      if ((epDrawer && !epDrawer.hidden) || (srcDrawer && !srcDrawer.hidden)) {
        if (epDrawer) { epDrawer.hidden = true; }
        if (srcDrawer) { srcDrawer.hidden = true; }
        return;
      }
      if (el('vod-overlay') && !el('vod-overlay').hidden) {
        w.TVVodPlayer.hide();
        return;
      }
      w.TVVodPlayer.exitToDetail();
      return;
    }
    if (!el('tv-menu').hidden) {
      hide();
      return;
    }
    if (mode() && !el('tv-overlay').hidden) {
      hide();
      return;
    }
    if (mode()) {
      exitMode();
      return;
    }
    if (w.TVCalendar && w.TVCalendar.isModalOpen && w.TVCalendar.isModalOpen()) {
      w.TVCalendar.closeModal();
      return;
    }
    if (el('cinema-detail') && !el('cinema-detail').hidden) {
      el('cinema-detail').hidden = true;
      if (w.TVCinema && w.TVCinema.onCloseDetail) { w.TVCinema.onCloseDetail(); }
      return;
    }
    if (el('movie-detail') && !el('movie-detail').hidden) {
      el('movie-detail').hidden = true;
      return;
    }
    if (w.TVUI && w.TVUI.goBack) {
      w.TVUI.goBack();
    } else {
      el('settings').hidden = true;
      el('manage').focus();
    }
  };

  actions.goHome = function () {
    if (mode()) { exitMode(); }
    if (el('movie-detail')) { el('movie-detail').hidden = true; }
    if (w.TVUI && w.TVUI.showView) {
      w.TVUI.showView('home');
    } else {
      el('settings').hidden = true;
    }
  };

  actions.playEpisode = function (a) {
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive() && a && a.episodeNumber) {
      return w.TVVodPlayer.playEpisode(a.episodeNumber, true) ? ('正在播放第 ' + a.episodeNumber + ' 集') : '未找到该剧集';
    }
    return '当前未在剧集播放中';
  };

  actions.nextEpisode = function () {
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      return w.TVVodPlayer.nextEpisode() ? '已切换至下一集' : '已是最后一集';
    }
    return '当前未在剧集播放中';
  };

  actions.prevEpisode = function () {
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      return w.TVVodPlayer.prevEpisode() ? '已切换至上一集' : '已是第一集';
    }
    return '当前未在剧集播放中';
  };

  actions.openEpisodes = function () {
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      w.TVVodPlayer.toggleEpisodeDrawer();
      return '已打开选集列表';
    }
    return '当前未在剧集播放中';
  };

  actions.seekRelative = function (a) {
    var sec = a && Number(a.seconds);
    if (!isFinite(sec) || !sec) { return false; }
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      w.TVVodPlayer.seekRelative(sec);
      return (sec > 0 ? '快进 ' : '后退 ') + Math.abs(sec) + ' 秒';
    }
    return false;
  };

  actions.mute = function (a) {
    if (!v) { return false; }
    v.muted = (a && typeof a.muted === 'boolean') ? a.muted : !v.muted;
    msg(v.muted ? '已静音' : '已取消静音');
    return v.muted ? '已静音' : '已取消静音';
  };

  actions.setLanguage = function (a) {
    if (w.TVI18n && a && a.lang) { w.TVI18n.setLang(a.lang); }
  };

  actions.setLowResource = function (a) {
    if (w.TVI18n && a) { w.TVI18n.setLowResource(!!a.enabled); }
  };

  w.TVControl = {
    actions: actions,
    run: function (a) {
      if (a && Object.prototype.hasOwnProperty.call(actions, a.action)) {
        return actions[a.action](a);
      }
      return false;
    },
    listActions: function () { return Object.keys(actions); },
    getState: function () {
      var cur = p.current();
      return {
        immersive: mode(),
        menuOpen: !el('tv-menu').hidden,
        currentChannel: cur ? { name: cur.name, kind: cur.kind, channelNumber: cur.channelNumber, line: p.line() } : null,
        previousChannel: previousLiveChannel ? previousLiveChannel.name : null,
        paused: v.paused
      };
    },
    wake: wake,
    enterMode: enterMode,
    exitMode: exitMode,
    showOSD: showOSD,
    updatePlayPrompt: updatePlayPrompt,
    syncFallbackButton: syncFallbackButton,
    refreshDrawer: function () {
      renderCategoryRail();
      if (!el('tv-menu').hidden) { draw(); }
      syncFallbackButton();
    }
  };

  CATEGORIES.forEach(function (cat) {
    var o = d.createElement('option');
    o.value = cat.key;
    o.textContent = cat.key;
    el('tv-filter').appendChild(o);
  });

  if (el('tv-mode')) { el('tv-mode').onclick = toggle; }
  if (el('tv-exit')) { el('tv-exit').onclick = exitMode; }
  if (el('tv-menu-btn')) {
    el('tv-menu-btn').onclick = function () {
      if (el('tv-menu').hidden) { menu(); } else { el('tv-menu').hidden = true; resetHideTimer(); }
    };
  }
  if (el('dock-last-ch')) { el('dock-last-ch').onclick = lastChannel; }
  if (el('dock-fav')) { el('dock-fav').onclick = actions.toggleFavorite; }
  if (el('dock-pause')) {
    el('dock-pause').onclick = function () {
      if (v.paused) { actions.play(); } else { actions.pause(); }
      resetHideTimer();
    };
  }
  function copyActiveMediaUrl() {
    var u = p && p.currentUrl ? p.currentUrl() : '';
    if (!u || !p || !p.copyText) {
      msg('当前没有可复制的播放地址');
      return;
    }
    p.copyText(u, function (ok) {
      if (el('prompt-copy-btn')) { el('prompt-copy-btn').textContent = ok ? '✓ 已复制' : '复制失败'; }
      msg(ok ? '已复制播放地址，可粘贴到 VLC 独立测试' : '复制失败，请从详情页长按地址复制');
    });
  }

  if (el('prompt-play-btn')) { el('prompt-play-btn').onclick = actions.play; }
  if (el('prompt-menu-btn')) { el('prompt-menu-btn').onclick = menu; }
  if (el('prompt-copy-btn')) { el('prompt-copy-btn').onclick = copyActiveMediaUrl; }
  if (el('dock-copy')) { el('dock-copy').onclick = copyActiveMediaUrl; }
  if (el('prompt-back-btn')) { el('prompt-back-btn').onclick = exitMode; }

  el('tv-filter').onchange = function () {
    page = 0;
    renderCategoryRail();
    draw();
    resetHideTimer();
  };

  el('tv-more').onclick = function () {
    page++;
    draw();
    resetHideTimer();
  };

  if (el('tv-prev-page')) {
    el('tv-prev-page').onclick = function () {
      page--;
      draw();
      resetHideTimer();
    };
  }

  // CRITICAL iPAD FIX #1: Dedicated transparent full-screen touch capture layer above <video>
  // Live TV: single tap opens Channel Selection Overlay without pausing playback.
  // VOD: single tap wakes player controls & Copy/VLC dock (without showing Live TV channel drawer).
  bindTap(el('tv-tap-layer'), function () {
    if (!mode()) { return; }
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      if (el('vod-overlay') && el('vod-overlay').hidden) { w.TVVodPlayer.wake(); }
      else { w.TVVodPlayer.hide(); }
      return;
    }
    if (el('tv-overlay').hidden) {
      var cur = p && p.current ? p.current() : null;
      if (cur && cur.kind === 'vod') {
        wake();
      } else {
        menu();
      }
    } else {
      hide();
    }
  });

  // CRITICAL iPAD FIX #2: Guaranteed fallback bottom-left Channel Menu handle
  bindTap(el('tv-fab-channels'), function (e) {
    if (e && e.stopPropagation) { e.stopPropagation(); }
    menu();
  });

  // CRITICAL iPAD FIX #3: Tapping outside the channel drawer / controls closes the overlay cleanly
  bindTap(el('tv-backdrop'), function () {
    if (mode() && !el('tv-overlay').hidden) {
      hide();
    }
  });

  // Keep channel menu alive while user is actively scrolling or tapping inside it
  if (el('tv-overlay')) {
    el('tv-overlay').addEventListener('touchstart', resetHideTimer, false);
    el('tv-overlay').addEventListener('click', resetHideTimer, false);
  }
  if (el('tv-list')) {
    el('tv-list').addEventListener('scroll', resetHideTimer, false);
  }

  // CRITICAL iPAD FIX #4: Recover cleanly into app-level TV mode when exiting native iOS fullscreen
  v.addEventListener('webkitendfullscreen', function () {
    if (mode()) {
      v.controls = false;
      v.removeAttribute('controls');
      syncFallbackButton();
      showOSD('已返回应用电视模式 · 轻点画面选台', 3200);
    }
  }, false);

  var recoveryToastTimer = null;
  function showRecoveryToast(msg, autoHideMs) {
    var box = el('tv-recovery-toast');
    if (!box) {
      box = d.createElement('div');
      box.id = 'tv-recovery-toast';
      box.className = 'tv-recovery-toast';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      d.body.appendChild(box);
    }
    clearTimeout(recoveryToastTimer);
    if (!msg || !mode()) {
      box.hidden = true;
      return;
    }
    box.textContent = msg;
    box.hidden = false;
    if (autoHideMs && autoHideMs > 0) {
      recoveryToastTimer = setTimeout(function () { box.hidden = true; }, autoHideMs);
    }
  }

  if (p.onStateChange) {
    p.onStateChange(function (type, payload) {
      if (type === 'playing') {
        updatePlayPrompt(false);
        showRecoveryToast('', 0);
        if (mode()) { showOSD('正在播放 · 线路 ' + (p.line() + 1), 2800); }
      } else if (type === 'recovered') {
        updatePlayPrompt(false);
        showRecoveryToast((payload && payload.message) || '直播连接已恢复', 2200);
      } else if (type === 'buffering') {
        // Non-blocking toast only — never interrupt playback with a modal dialog
        updatePlayPrompt(false);
        showRecoveryToast((payload && payload.message) || '正在缓冲…', 0);
      } else if (type === 'recovering') {
        updatePlayPrompt(false);
        showRecoveryToast((payload && payload.message) || '正在恢复直播连接…', 0);
      } else if (type === 'switchingSource') {
        updatePlayPrompt(false);
        showRecoveryToast((payload && payload.message) || '正在尝试备用源…', 0);
      } else if (type === 'metadata') {
        if (mode()) { showOSD(el('status') ? el('status').textContent : '', 2600); }
      } else if (type === 'autoplayBlocked') {
        showRecoveryToast('', 0);
        if (mode() && v && v.paused) { updatePlayPrompt(true, el('status') ? el('status').textContent : ''); }
      } else if (type === 'exhausted') {
        showRecoveryToast('', 0);
        // Only show final failure prompt if playback is genuinely stopped/failed, never over progressing video
        if (mode() && p.playbackState && p.playbackState() === 'FAILED') {
          updatePlayPrompt(true, el('status') ? el('status').textContent : '');
        }
      } else if (type === 'released' || type === 'stop') {
        showRecoveryToast('', 0);
      }
    });
  }

  // Delay setting (default 8s for comfortable iPad channel browsing)
  el('tv-delay').value = localStorage.getItem('tv-delay') || 8;
  el('tv-delay').onchange = function () {
    this.value = Math.min(30, Math.max(2, Number(this.value) || 8));
    localStorage.setItem('tv-delay', this.value);
  };

  // Channel renumber (persists custom number preference so remote updates never overwrite it)
  el('tv-renumber').onclick = function () {
    var x = p.current();
    var n = Number(el('tv-number').value);
    var ok = x && x.kind === 'live' && n >= 1 && n <= 9999 && n === Math.floor(n) &&
      !channels().some(function (y) { return y !== x && y.channelNumber === n; });
    if (ok) {
      x.channelNumber = n;
      if (w.TVUpdater && w.TVUpdater.recordCustomNumber) {
        w.TVUpdater.recordCustomNumber(TV.key(x), n);
      }
      p.save();
      p.render();
    }
    el('tv-settings-status').textContent = ok ? '编号已保存（后续远程更新将保留此编号）' : '请选择直播频道并输入未占用的编号';
  };

  // Fallback keyboard handler if keys.js is absent
  d.addEventListener('keydown', function (e) {
    if (!w.tvKeys && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) {
      if (!el('tv-menu').hidden && /^(ArrowUp|ArrowDown)$/.test(e.key)) {
        e.preventDefault();
        var buttons = el('tv-list').querySelectorAll('button');
        var at = Array.prototype.indexOf.call(buttons, d.activeElement);
        if (buttons.length) {
          buttons[(at + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length].focus();
          resetHideTimer();
        }
        return;
      }
      if (/^\d$/.test(e.key)) { digit(e.key); }
      else if (e.key === 'Enter' && digits) { commit(); }
      else if (e.key === 'Escape') { actions.goBack(); }
    }
  });
}(window, document));
