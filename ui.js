/* Home TV 3.0 | Liquid Glass 4-Column Shell, Glass Level Auto-Detect & Settings | ES5 */
(function (w, d) {
  'use strict';

  var p = w.TVPlayer;
  var c = w.TVControl;
  var GLASS_KEY = 'home-tv-glass-mode';
  var MOTION_KEY = 'home-tv-motion-mode';
  var currentView = 'home';
  var activeSettingsPane = 'display';
  var glassMode = 'auto';
  var motionMode = 'auto';

  try {
    var gm = w.localStorage.getItem(GLASS_KEY);
    if (gm === 'auto' || gm === 'enhanced' || gm === 'light') { glassMode = gm; }
    var mm = w.localStorage.getItem(MOTION_KEY);
    if (mm === 'auto' || mm === 'full' || mm === 'reduced' || mm === 'off') { motionMode = mm; }
  } catch (ignore) {}

  function el(id) { return d.getElementById(id); }

  function padNum(n) {
    if (!n) { return ''; }
    return n < 10 ? '0' + n : String(n);
  }

  function isLegacyIOS() {
    var ua = (w.navigator && w.navigator.userAgent) || '';
    return /(iPad|iPhone|iPod).*OS (9|10|11|12)_/i.test(ua);
  }

  function applyGlassMode() {
    var lowRes = !!(w.TVI18n && w.TVI18n.lowResource && w.TVI18n.lowResource());
    var useEnhanced = false;
    if (!lowRes) {
      if (glassMode === 'enhanced') { useEnhanced = true; }
      else if (glassMode === 'light') { useEnhanced = false; }
      else { useEnhanced = !isLegacyIOS(); }
    }
    if (useEnhanced) {
      d.body.classList.add('glass-enhanced');
      d.body.classList.remove('glass-light');
    } else {
      d.body.classList.remove('glass-enhanced');
      d.body.classList.add('glass-light');
    }
    if (el('ui-glass-mode')) { el('ui-glass-mode').value = glassMode; }
    applyMotionMode();
  }

  function applyMotionMode() {
    var lowRes = !!(w.TVI18n && w.TVI18n.lowResource && w.TVI18n.lowResource());
    var effective = motionMode;
    if (lowRes) { effective = 'off'; }
    else if (effective === 'auto') { effective = isLegacyIOS() ? 'reduced' : 'full'; }
    d.body.classList.remove('motion-full');
    d.body.classList.remove('motion-reduced');
    d.body.classList.remove('motion-off');
    d.body.classList.add('motion-' + effective);
    if (el('ui-motion-mode')) { el('ui-motion-mode').value = motionMode; }
  }

  function updateNetworkIndicator() {
    var dot = el('home-net-dot');
    var label = el('home-net-label');
    if (!dot || !label) { return; }
    var online = w.navigator && typeof w.navigator.onLine === 'boolean' ? w.navigator.onLine : true;
    if (online) {
      dot.className = 'net-dot';
      label.textContent = '在线';
    } else {
      dot.className = 'net-dot is-offline';
      label.textContent = '离线';
    }
  }

  function findByKey(key) {
    var items = p.items(), i;
    for (i = 0; i < items.length; i++) {
      if (TV.key(items[i]) === key) { return items[i]; }
    }
    return null;
  }

  function renderHomeStatus() {
    var sub = el('home-tv-ready');
    if (!sub) { return; }
    var cur = p.current();
    var target = (cur && cur.kind === 'live') ? cur : null;
    if (!target) {
      var hist = p.history();
      var i, found;
      for (i = 0; i < hist.length; i++) {
        if (hist[i].key.indexOf('live:') === 0) {
          found = findByKey(hist[i].key);
          if (found) { target = found; break; }
        }
      }
    }
    if (!target) {
      var live = p.items().filter(function (x) { return x.kind === 'live'; });
      target = live[0] || null;
    }
    if (target) {
      sub.textContent = '上次观看 · ' + (target.channelNumber ? padNum(target.channelNumber) + ' ' : '') + target.name;
    } else {
      sub.textContent = 'LIVE TV';
    }
  }

  function syncLibreTVSettings() {
    if (!w.LibreTVAdapter) { return; }
    var cfg = w.LibreTVAdapter.config();
    if (el('ltv-base-url')) { el('ltv-base-url').value = cfg.baseUrl || ''; }
    if (el('ltv-source-name')) { el('ltv-source-name').value = cfg.sourceName || ''; }
    if (el('ltv-custom-source')) { el('ltv-custom-source').value = cfg.customSourceUrl || ''; }
    if (el('ltv-allow-proxy')) { el('ltv-allow-proxy').checked = !!cfg.allowProxy; }
  }

  function showSettingsPane(paneName) {
    activeSettingsPane = paneName || 'display';
    var tabs = d.querySelectorAll('[data-settings-pane]');
    var panes = d.querySelectorAll('[data-pane]');
    Array.prototype.forEach.call(tabs, function (btn) {
      var active = btn.getAttribute('data-settings-pane') === activeSettingsPane;
      btn.className = 'settings-tab' + (active ? ' is-active' : '');
      btn.setAttribute('aria-selected', String(active));
    });
    Array.prototype.forEach.call(panes, function (pane) {
      pane.hidden = pane.getAttribute('data-pane') !== activeSettingsPane;
    });
    if (activeSettingsPane === 'display' && p.current() && p.current().kind === 'live' && el('tv-number')) {
      el('tv-number').value = p.current().channelNumber || '';
    }
    if (activeSettingsPane === 'libretv') { syncLibreTVSettings(); }
  }

  function showView(view, subOption) {
    currentView = view || 'home';

    // Ensure no background TV/VOD audio leaks when navigating to Home, Cinema, or Settings
    if (p && p.releasePlayback && !d.body.classList.contains('tv-mode')) {
      p.releasePlayback();
    }

    if (el('view-home')) { el('view-home').hidden = currentView !== 'home'; }
    if (el('view-cinema')) { el('view-cinema').hidden = currentView !== 'cinema'; }
    if (el('settings')) { el('settings').hidden = currentView !== 'settings'; }

    if (currentView === 'home') {
      renderHomeStatus();
      if (w.TVCalendar && w.TVCalendar.refresh) { w.TVCalendar.refresh(); }
      if (w.TVArtwork && w.TVArtwork.onHomeShown) { w.TVArtwork.onHomeShown(); }
      if (el('launch-tv')) {
        w.setTimeout(function () {
          if (currentView === 'home' && !d.body.classList.contains('tv-mode')) {
            try { el('launch-tv').focus(); } catch (ignore) {}
          }
        }, 0);
      }
    } else if (currentView === 'cinema') {
      if (w.TVArtwork && w.TVArtwork.onHomeHidden) { w.TVArtwork.onHomeHidden(); }
      if (w.TVCinema && w.TVCinema.onOpen) { w.TVCinema.onOpen(); }
      if (el('cinema-query')) {
        w.setTimeout(function () {
          if (currentView === 'cinema') {
            try { el('cinema-query').focus(); } catch (ignore) {}
          }
        }, 0);
      }
    } else if (currentView === 'settings') {
      if (w.TVArtwork && w.TVArtwork.onHomeHidden) { w.TVArtwork.onHomeHidden(); }
      showSettingsPane(subOption || activeSettingsPane);
    }
  }

  function goBack() {
    if (currentView !== 'home') { showView('home'); }
  }

  function syncSettingsControls() {
    if (!w.TVI18n) { return; }
    if (el('ui-lang')) { el('ui-lang').value = w.TVI18n.lang(); }
    if (el('ui-low-resource')) { el('ui-low-resource').checked = w.TVI18n.lowResource(); }
    if (el('ui-fallback-btn')) { el('ui-fallback-btn').checked = w.TVI18n.showFallbackBtn(); }
    if (el('tv-digit-timeout')) { el('tv-digit-timeout').value = w.TVI18n.digitTimeout(); }
    applyGlassMode();
  }

  // Primary Column 1: 电视直播 (Live TV)
  if (el('launch-tv')) {
    el('launch-tv').onclick = function () {
      if (c) { c.run({ action: 'openLiveTV' }); }
    };
  }

  // Primary Column 2: 在线影视 (Integrated LibreTV)
  if (el('launch-cinema')) {
    el('launch-cinema').onclick = function () {
      if (c) { c.run({ action: 'openVOD' }); }
      else { showView('cinema'); }
    };
  }

  if (el('home-update-pill')) {
    el('home-update-pill').onclick = function () { showView('settings', 'updates'); };
  }

  if (el('weather-refresh-btn')) {
    el('weather-refresh-btn').onclick = function () {
      if (w.TVWeather && w.TVWeather.refresh) { w.TVWeather.refresh(); }
    };
  }

  if (el('settings-back')) {
    el('settings-back').onclick = function () { showView('home'); };
  }

  Array.prototype.forEach.call(d.querySelectorAll('[data-settings-pane]'), function (tabBtn) {
    tabBtn.onclick = function () { showSettingsPane(tabBtn.getAttribute('data-settings-pane')); };
  });

  if (el('ui-glass-mode')) {
    el('ui-glass-mode').onchange = function () {
      glassMode = this.value;
      try { w.localStorage.setItem(GLASS_KEY, glassMode); } catch (ignore) {}
      applyGlassMode();
    };
  }
  if (el('ui-motion-mode')) {
    el('ui-motion-mode').onchange = function () {
      motionMode = this.value;
      try { w.localStorage.setItem(MOTION_KEY, motionMode); } catch (ignore) {}
      applyMotionMode();
    };
  }
  if (el('ui-lang')) {
    el('ui-lang').onchange = function () {
      if (w.TVI18n) { w.TVI18n.setLang(this.value); syncSettingsControls(); }
    };
  }
  if (el('ui-low-resource')) {
    el('ui-low-resource').onchange = function () {
      if (w.TVI18n) { w.TVI18n.setLowResource(this.checked); applyGlassMode(); }
      if (w.TVArtwork && w.TVArtwork.onHomeHidden && this.checked) { w.TVArtwork.onHomeHidden(); }
    };
  }
  if (el('ui-fallback-btn')) {
    el('ui-fallback-btn').onchange = function () {
      if (w.TVI18n) { w.TVI18n.setShowFallbackBtn(this.checked); }
    };
  }
  if (el('tv-digit-timeout')) {
    el('tv-digit-timeout').onchange = function () {
      if (w.TVI18n) {
        w.TVI18n.setDigitTimeout(this.value);
        this.value = w.TVI18n.digitTimeout();
      }
    };
  }

  // LibreTV Settings Pane Wiring
  if (el('ltv-save-btn')) {
    el('ltv-save-btn').onclick = function () {
      if (!w.LibreTVAdapter) { return; }
      w.LibreTVAdapter.setConfig({
        baseUrl: el('ltv-base-url').value,
        sourceName: el('ltv-source-name').value,
        customSourceUrl: el('ltv-custom-source').value,
        allowProxy: !!el('ltv-allow-proxy').checked
      });
      if (el('ltv-settings-status')) {
        el('ltv-settings-status').textContent = '配置已保存在本机（不包含密码）。';
      }
      if (w.TVCinema) { w.TVCinema.updateConnectionBanner(); }
    };
  }

  if (el('ltv-test-btn')) {
    el('ltv-test-btn').onclick = function () {
      if (!w.LibreTVAdapter) { return; }
      el('ltv-save-btn').click();
      if (el('ltv-settings-status')) { el('ltv-settings-status').textContent = '正在连接 /api/status…'; }
      w.LibreTVAdapter.checkStatus(function (err, st) {
        if (w.TVCinema) { w.TVCinema.updateConnectionBanner(); }
        if (el('ltv-settings-status')) {
          if (err) { el('ltv-settings-status').textContent = err; }
          else {
            el('ltv-settings-status').textContent = '连接成功 · LibreTV v' + (st.version || '?') +
              (st.verified ? ' · 已认证' : (st.passwordRequired ? ' · 需要输入密码登录' : '')) +
              (st.defaultSources.length ? (' · 预置源: ' + st.defaultSources.map(function (s) { return s.name; }).join(', ')) : '');
          }
        }
      });
    };
  }

  if (el('ltv-logout-btn')) {
    el('ltv-logout-btn').onclick = function () {
      if (!w.LibreTVAdapter) { return; }
      w.LibreTVAdapter.logout(function () {
        if (w.TVCinema) { w.TVCinema.updateConnectionBanner(); }
        if (el('ltv-settings-status')) { el('ltv-settings-status').textContent = '已清除 LibreTV 会话状态。'; }
      });
    };
  }

  if (el('ui-playback-profile') && p && p.profilePref) {
    el('ui-playback-profile').value = p.profilePref();
    el('ui-playback-profile').onchange = function () {
      if (p && p.setProfile) {
        var active = p.setProfile(this.value);
        if (el('tv-settings-status')) {
          el('tv-settings-status').textContent = '已切换播放策略：' + active.label + '（起播 ' + Math.round(active.loadTimeoutMs / 1000) + 's · 缓冲 ' + Math.round(active.bufferToleranceMs / 1000) + 's）';
        }
      }
    };
  }
  function renderPlaybackDiag() {
    var pre = el('playback-diag-out');
    if (!pre || !p || !p.diagnostics) { return; }
    var dObj = p.diagnostics();
    var lines = [
      '状态: ' + dObj.state + '  |  会话ID: #' + dObj.sessionId + '  |  策略: ' + dObj.profile + ' (' + dObj.loadTimeoutSec + 's/' + dObj.bufferToleranceSec + 's)',
      '频道: ' + (dObj.channel || '无') + '  |  线路: ' + dObj.lineIndex + '/' + dObj.totalLines + '  |  引擎: ' + dObj.engine,
      '进度: ' + dObj.currentTime + 's  |  前向缓冲: ' + dObj.bufferedSec + 's  |  分辨率: ' + dObj.videoWidth + 'x' + dObj.videoHeight,
      'readyState: ' + dObj.readyState + '  |  networkState: ' + dObj.networkState + '  |  MediaError: ' + dObj.mediaErrorCode,
      '首帧耗时: ' + (dObj.firstFrameMs ? (dObj.firstFrameMs + 'ms') : '-') + '  |  同源重试: ' + dObj.sameSourceRetryCount + '/' + dObj.maxSameSourceRetries + '  |  缓冲次数: ' + dObj.bufferingCount,
      '--- 最近事件 ---'
    ];
    (dObj.events || []).slice(-10).forEach(function (ev) {
      lines.push('[' + ev.ts + ' #' + ev.sid + '] ' + ev.tag + ': ' + ev.detail);
    });
    pre.textContent = lines.join('\n');
  }
  if (el('playback-diag-refresh')) {
    el('playback-diag-refresh').onclick = renderPlaybackDiag;
  }
  if (el('playback-diag-copy')) {
    el('playback-diag-copy').onclick = function () {
      renderPlaybackDiag();
      var pre = el('playback-diag-out');
      if (pre && p && p.copyText) {
        p.copyText(pre.textContent, function (ok) {
          if (el('tv-settings-status')) { el('tv-settings-status').textContent = ok ? '已复制播放诊断信息' : '请手动复制上方诊断文本'; }
        });
      }
    };
  }

  if (p.onStateChange) {
    p.onStateChange(function (type) {
      if (type === 'data' || type === 'play' || type === 'stop' || type === 'released') {
        renderHomeStatus();
      }
    });
  }

  w.addEventListener('online', updateNetworkIndicator);
  w.addEventListener('offline', updateNetworkIndicator);

  w.TVUI = {
    showView: showView,
    showSettingsPane: showSettingsPane,
    currentView: function () { return currentView; },
    goBack: goBack,
    enterPlayer: function () { if (c && c.enterMode) { c.enterMode('clean'); } },
    onExitPlayer: function () {
      renderHomeStatus();
      if (currentView === 'home') {
        if (w.TVArtwork && w.TVArtwork.onHomeShown) { w.TVArtwork.onHomeShown(); }
        if (el('launch-tv')) {
          w.setTimeout(function () { try { el('launch-tv').focus(); } catch (ignore) {} }, 0);
        }
      }
    },
    refresh: function () {
      syncSettingsControls();
      renderHomeStatus();
      p.render();
      if (c && c.refreshDrawer) { c.refreshDrawer(); }
    }
  };

  if (w.TVI18n) { w.TVI18n.apply(d); }
  syncSettingsControls();
  syncLibreTVSettings();
  updateNetworkIndicator();
  showView('home');
}(window, document));
