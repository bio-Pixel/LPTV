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

  if (el('ui-cast-mode') && w.TVVodStore) {
    el('ui-cast-mode').value = w.TVVodStore.getPlaybackMode();
    el('ui-cast-mode').onchange = function () {
      w.TVVodStore.setPlaybackMode(this.value);
      if (el('tv-settings-status')) { el('tv-settings-status').textContent = '已更新默认电视投屏模式：' + this.options[this.selectedIndex].text; }
    };
  }
  function renderResolverHealth() {
    var pre = el('resolver-health-pre');
    if (!pre || !w.TVResolverHub) { return; }
    var st = w.TVResolverHub.getState();
    var lh = st.localHealth;
    var ch = st.cloudHealth;
    var ls = lh.stats;
    var fmtTs = function (t) { return t ? new Date(t).toLocaleTimeString() : '无'; };
    pre.textContent =
      '当前生效解析线路: ' + (st.activeResolver === 'local-i3' ? 'Intel i3 本地解析' : '阿里云远程解析') + ' (偏好: ' + st.resolverPref + ')  |  传输模式: ' + st.deliveryMode + '\n' +
      '[Intel i3 本地] 可用: ' + (lh.available ? '是' : '否') + ' | 认证: ' + (lh.verified ? '已通过' : '未认证') + ' | 延迟: ' + (lh.latencyMs !== null ? (lh.latencyMs + 'ms') : 'N/A') + ' | 最近成功: ' + fmtTs(lh.lastSuccessAt) + (lh.lastError ? (' | 备注: ' + lh.lastError) : '') + '\n' +
      '[阿里云远程] 可用: ' + (ch.available ? '是' : '否') + ' | 认证: ' + (ch.verified ? '已通过' : '未认证') + ' | 延迟: ' + (ch.latencyMs !== null ? (ch.latencyMs + 'ms') : 'N/A') + ' | 最近成功: ' + fmtTs(ch.lastSuccessAt) + '\n' +
      (ls ? ('[i3 网关遥测] 缓存 ' + ls.bufferedSec + 's (' + ls.cachedSegments + '片) | 命中率 ' + (ls.cacheHitRatio !== null ? (ls.cacheHitRatio + '%') : 'N/A') + ' | RAM ' + Math.round((ls.ramCacheBytes || 0) / 1048576) + '/' + Math.round((ls.ramCacheLimitBytes || 0) / 1048576) + 'MB | CPU~' + ls.cpuPercentEst + '% | 空闲内存 ' + ls.freeRamMb + 'MB | 活跃会话 ' + ls.activeSessions) : '[i3 网关遥测] 等待测试连接（若笔记本未开机，自动无缝使用阿里云解析）');
  }
  if (w.TVResolverHub) {
    var rSt = w.TVResolverHub.getState();
    if (el('ui-resolver-pref')) {
      el('ui-resolver-pref').value = rSt.resolverPref;
      el('ui-resolver-pref').onchange = function () { w.TVResolverHub.setResolverPref(this.value); renderResolverHealth(); };
    }
    if (el('ui-delivery-mode')) {
      el('ui-delivery-mode').value = rSt.deliveryMode;
      el('ui-delivery-mode').onchange = function () { w.TVResolverHub.setDeliveryMode(this.value); renderResolverHealth(); };
    }
    if (el('ui-prebuf-profile')) {
      el('ui-prebuf-profile').value = rSt.prebufferProfile;
      el('ui-prebuf-profile').onchange = function () { w.TVResolverHub.setPrebufferProfile(this.value); renderResolverHealth(); };
    }
    if (el('ui-local-gw-url')) {
      el('ui-local-gw-url').value = rSt.localGatewayUrl;
      el('ui-local-gw-url').onchange = function () { w.TVResolverHub.setLocalGatewayUrl(this.value); renderResolverHealth(); };
    }
    if (el('btn-test-local')) {
      el('btn-test-local').onclick = function () {
        if (el('resolver-health-pre')) { el('resolver-health-pre').textContent = '正在测试 Intel i3 本地网关…'; }
        w.TVResolverHub.testLocal(renderResolverHealth);
      };
    }
    if (el('btn-test-cloud')) {
      el('btn-test-cloud').onclick = function () {
        if (el('resolver-health-pre')) { el('resolver-health-pre').textContent = '正在测试阿里云解析线路…'; }
        w.TVResolverHub.testCloud(renderResolverHealth);
      };
    }
    if (el('btn-test-cast-cloud')) {
      el('btn-test-cast-cloud').onclick = function () {
        var pre = el('resolver-health-pre');
        if (pre) { pre.textContent = '正在独立检测云端投屏控制中心连通性…'; }
        var xhr = new XMLHttpRequest();
        var t0 = Date.now();
        var isLocal = !!(w.location && /^192\.168\.|^10\.|^127\.0\.0\.1|^localhost/i.test(w.location.hostname || ''));
        var url = isLocal ? '/api/gateway/cast-health' : '/api/cast/traffic';
        xhr.open('GET', url, true);
        xhr.timeout = 8000;
        xhr.onload = function () {
          var ms = Date.now() - t0;
          var data = null;
          try { data = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
          if (pre) {
            if (xhr.status >= 200 && xhr.status < 300 && data) {
              pre.textContent =
                '[云端投屏控制检测] 状态: 正常 (HTTP ' + xhr.status + ') | 延迟: ' + (data.latencyMs || ms) + 'ms\n' +
                '权威控制中心: ' + (data.endpoint || 'http://8.145.55.35:8081') + ' | 设备注册表: ' + ((data.registryAvailable || typeof data.uptimeSec === 'number') ? '可用' : '未知') + '\n' +
                '最近成功时间: ' + new Date().toLocaleTimeString();
            } else {
              pre.textContent = '[云端投屏控制检测] 异常 (HTTP ' + xhr.status + ')：' + ((data && data.error) || '请检查网络连接');
            }
          }
        };
        xhr.onerror = xhr.ontimeout = function () {
          if (pre) { pre.textContent = '[云端投屏控制检测] 连接失败或超时，请检查本地网关与公网连接。'; }
        };
        xhr.send();
      };
    }
    if (el('btn-auto-fastest')) {
      el('btn-auto-fastest').onclick = function () {
        if (el('resolver-health-pre')) { el('resolver-health-pre').textContent = '正在并行测速并选择最快可用线路…'; }
        w.TVResolverHub.autoPickFastest(renderResolverHealth);
      };
    }
    w.TVResolverHub.onChange(renderResolverHealth);
    renderResolverHealth();
  }
  if (el('ui-disconnect-resume') && w.TVVodStore) {
    el('ui-disconnect-resume').value = w.TVVodStore.getDisconnectResumeMode();
    el('ui-disconnect-resume').onchange = function () {
      w.TVVodStore.setDisconnectResumeMode(this.value);
      if (el('tv-settings-status')) { el('tv-settings-status').textContent = '已更新断开投屏后的本机续播行为'; }
    };
  }
  if (el('ui-web-reload')) {
    el('ui-web-reload').onclick = function () {
      if (w.PanHomeTVNative && w.PanHomeTVNative.reloadPage) {
        w.PanHomeTVNative.reloadPage();
        return;
      }
      w.location.reload();
    };
  }
  if (el('ui-web-clear-cache')) {
    el('ui-web-clear-cache').onclick = function () {
      var note = el('ui-web-cache-note');
      if (w.PanHomeTVNative && w.PanHomeTVNative.clearWebCache) {
        w.PanHomeTVNative.clearWebCache();
        return;
      }
      var tasks = [];
      if (w.caches && w.caches.keys) {
        tasks.push(w.caches.keys().then(function (keys) {
          return Promise.all(keys.map(function (k) { return w.caches.delete(k); }));
        }));
      }
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        tasks.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
          return Promise.all(regs.map(function (r) { return r.unregister(); }));
        }));
      }
      var finish = function () {
        if (note) { note.textContent = '已清理应用网页静态缓存（已保留全部收藏、观看历史、登录状态与片源配置），正在重新加载…'; }
        w.setTimeout(function () { w.location.reload(); }, 400);
      };
      if (tasks.length && typeof Promise !== 'undefined' && Promise.all) {
        Promise.all(tasks).then(finish, finish);
      } else {
        finish();
      }
    };
  }
  if (el('ui-web-reset-all')) {
    el('ui-web-reset-all').onclick = function () {
      if (w.confirm && !w.confirm('危险操作（第 1 次确认）：重置网页数据将清除本地收藏、观看历史、追剧清单、配对记录及设置，是否继续？')) { return; }
      if (w.confirm && !w.confirm('二次确认：确定彻底重置全部本地网页数据吗？')) { return; }
      if (w.PanHomeTVNative && w.PanHomeTVNative.resetAllWebData) {
        w.PanHomeTVNative.resetAllWebData();
        return;
      }
      try { w.localStorage.clear(); } catch (ignore) {}
      try { w.sessionStorage.clear(); } catch (ignore) {}
      w.location.reload();
    };
  }

  if (p.onStateChange) {
    p.onStateChange(function (type) {
      if (type === 'data' || type === 'play' || type === 'stop' || type === 'released') {
        renderHomeStatus();
        if (w.TVCinema && w.TVCinema.renderHomeContinueShelf) { w.TVCinema.renderHomeContinueShelf(); }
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
      if (w.TVCinema && w.TVCinema.renderHomeContinueShelf) { w.TVCinema.renderHomeContinueShelf(); }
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
