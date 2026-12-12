/* Pan Home TV | Persistent Cast Session & Unified Playback-Target Manager (Protocol v1.1) | Strict ES5 & iOS 12 Compatible */
(function (w, d) {
  'use strict';

  var RECEIVERS_KEY = 'pan-home-tv-cast-receivers-v1';
  var SESSION_KEY = 'pan-home-tv-cast-session-v1';
  var EP_PAGE_SIZE = 24;

  var receivers = [];
  var playbackTarget = 'LOCAL'; // 'LOCAL' | 'CAST'
  var activeReceiver = null;
  var castSessionId = '';
  var sequenceId = 0;
  var activeStatus = null;
  var activeMedia = null; // Stores episodes[], sources[], poster, vodId, watchedEps{}
  var pendingMedia = null;

  var pollTimer = null;
  var tickTimer = null;
  var confirmTimer = null;
  var activeCastOpId = 0;
  var sourceSwitchSeq = 0;
  var sourceUiState = {}; // sourceName -> 'active' | 'switching' | 'restoring' | 'failed' | 'unavailable'
  var sourceDetailCache = {}; // "sourceKey:vodId" -> { episodes, sourceName, ts }
  var isDraggingSeek = false;
  var seekLockUntil = 0;
  var consoleOpen = false;
  var epPage = 0;
  var connState = 'IDLE'; // IDLE | CONNECTED | RECONNECTING | OFFLINE

  function el(id) { return d.getElementById(id); }

  function loadStorage() {
    try {
      var r = JSON.parse(w.localStorage.getItem(RECEIVERS_KEY) || '[]');
      if (Array.isArray(r)) { receivers = r; }
    } catch (ignore) { receivers = []; }
    try {
      var s = JSON.parse(w.localStorage.getItem(SESSION_KEY) || 'null');
      if (s && s.activeReceiver && s.activeReceiver.remoteToken) {
        activeReceiver = s.activeReceiver;
        castSessionId = s.castSessionId || ('cs_' + Date.now());
        sequenceId = Number(s.sequenceId) || 0;
        activeMedia = s.activeMedia || null;
        playbackTarget = 'CAST';
        connState = 'RECONNECTING';
      }
    } catch (ignore) {}
  }

  function saveReceivers() {
    try { w.localStorage.setItem(RECEIVERS_KEY, JSON.stringify(receivers)); } catch (ignore) {}
  }

  function saveSession() {
    try {
      if (playbackTarget === 'CAST' && activeReceiver) {
        // Keep stored episodes bounded to avoid localStorage quota issues on old iOS
        var mediaCopy = activeMedia ? {
          mediaType: activeMedia.mediaType,
          title: activeMedia.title,
          poster: activeMedia.poster || '',
          vodId: activeMedia.vodId || '',
          sourceName: activeMedia.sourceName || '',
          sourceIndex: activeMedia.sourceIndex || 0,
          episodeIndex: activeMedia.episodeIndex || 0,
          watchedEps: activeMedia.watchedEps || {},
          episodes: (activeMedia.episodes || []).slice(0, 120),
          sources: (activeMedia.sources || []).slice(0, 8)
        } : null;
        w.localStorage.setItem(SESSION_KEY, JSON.stringify({
          activeReceiver: activeReceiver,
          castSessionId: castSessionId,
          sequenceId: sequenceId,
          activeMedia: mediaCopy
        }));
      } else {
        w.localStorage.removeItem(SESSION_KEY);
      }
    } catch (ignore) {}
  }

  function upsertReceiver(r) {
    for (var i = 0; i < receivers.length; i++) {
      if (receivers[i].deviceId === r.deviceId) {
        receivers[i] = r;
        saveReceivers();
        return;
      }
    }
    receivers.push(r);
    saveReceivers();
  }

  function removeReceiverLocal(deviceId) {
    receivers = receivers.filter(function (x) { return x.deviceId !== deviceId; });
    saveReceivers();
  }

  function apiReq(method, path, body, token, done) {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open(method, path, true);
      xhr.timeout = 12000;
      if (token) { xhr.setRequestHeader('X-Remote-Token', token); }
      if (body !== null && body !== undefined) {
        xhr.setRequestHeader('Content-Type', 'application/json');
      }
      var reqBody = body ? JSON.stringify(body) : null;
      if (w.TVVodStore && w.TVVodStore.addTrafficStat) {
        w.TVVodStore.addTrafficStat('signaling', (reqBody ? reqBody.length : 0) + path.length + 120);
      }
      xhr.onload = function () {
        if (w.TVVodStore && w.TVVodStore.addTrafficStat && xhr.responseText) {
          w.TVVodStore.addTrafficStat('signaling', xhr.responseText.length);
        }
        var data = null;
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
        if (xhr.status >= 200 && xhr.status < 300 && data) {
          done(null, data, xhr.status);
        } else {
          done((data && data.error) || ('HTTP ' + xhr.status), data, xhr.status);
        }
      };
      xhr.onerror = function () { done('网络连接失败', null, 0); };
      xhr.ontimeout = function () { done('请求超时', null, 0); };
      xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
    } catch (e) {
      done(e.message, null, 0);
    }
  }

  function fmtMs(ms) {
    var s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    if (h > 0) {
      return h + ':' + (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
    }
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function formatStateLabel(st) {
    if (!st) { return '正在连接电视…'; }
    var isVod = st.mediaType === 'vod';
    var s = st.playerState || 'IDLE';
    if (s === 'RESOLVING_SOURCE') { return '正在解析片源…'; }
    if (s === 'PREPARING' || s === 'LOADING') { return isVod ? (st.episodeTitle ? ('正在加载 ' + st.episodeTitle + '…') : '正在加载影片…') : '正在连接直播…'; }
    if (s === 'SEEKING') { return '正在调整播放进度…'; }
    if (s === 'BUFFERING') { return '正在缓冲…'; }
    if (s === 'RECOVERING') { return (isVod ? '正在恢复视频播放…' : '正在恢复直播连接…') + (st.recoveryAttempts > 0 ? (' (' + st.recoveryAttempts + ')') : ''); }
    if (s === 'SWITCHING_SOURCE') { return isVod ? '正在切换播放源…' : '正在尝试备用直播源…'; }
    if (s === 'STOPPING') { return '正在停止…'; }
    if (s === 'PAUSED') { return '已暂停'; }
    if (s === 'PLAYING') { return '正在播放'; }
    if (s === 'FAILED') { return '播放失败' + (st.errorMessage ? (' · ' + st.errorMessage) : ''); }
    if (s === 'STOPPED' || s === 'IDLE') { return '空闲 · 等待选片或选台'; }
    return '待机就绪';
  }

  function extractEpisodeNumber(name) {
    var s = String(name || '');
    var m = s.match(/(\d{1,4})/);
    if (m) { return parseInt(m[1], 10); }
    var cn = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
    var cm = s.match(/第?([一二两三四五六七八九十百]+)集?/);
    if (cm) {
      var str = cm[1], total = 0, cur = 0, i, ch;
      for (i = 0; i < str.length; i++) {
        ch = str.charAt(i);
        if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
        else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
        else if (cn[ch] !== undefined) { cur = cn[ch]; }
      }
      if (total + cur > 0) { return total + cur; }
    }
    return -1;
  }

  function matchEpisodeIndex(newEpisodes, curTitle, curIdx) {
    if (!newEpisodes || !newEpisodes.length) { return 0; }
    var i;
    if (curTitle) {
      for (i = 0; i < newEpisodes.length; i++) {
        if (newEpisodes[i].name === curTitle) { return i; }
      }
      var targetNum = extractEpisodeNumber(curTitle);
      if (targetNum > 0) {
        for (i = 0; i < newEpisodes.length; i++) {
          if (extractEpisodeNumber(newEpisodes[i].name) === targetNum) { return i; }
        }
      }
    }
    return Math.max(0, Math.min(curIdx || 0, newEpisodes.length - 1));
  }

  function buildCurrentMediaContext(customCtx) {
    if (customCtx && customCtx.mediaUrl) { return customCtx; }
    // Unified Entry Point: if Local VOD Player is active, transfer FULL VOD context (poster, episodes, sources, exact position, paused state)!
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive() && w.TVVodPlayer.getCastContext) {
      var vodCtx = w.TVVodPlayer.getCastContext();
      if (vodCtx && vodCtx.mediaUrl) { return vodCtx; }
    }
    var p = w.TVPlayer;
    if (!p) { return null; }
    var cur = p.current ? p.current() : null;
    if (!cur) { return null; }
    var lineIdx = p.line ? p.line() : 0;
    var url = (cur.urls && cur.urls[lineIdx]) || (p.currentUrl ? p.currentUrl() : '');
    if (!url) { return null; }
    var v = el('video');
    var startMs = (cur.kind === 'vod' && v && isFinite(v.currentTime)) ? Math.floor(v.currentTime * 1000) : 0;
    var ctx = {
      mediaType: cur.kind === 'vod' ? 'vod' : 'live',
      mediaUrl: url,
      backupUrls: (cur.urls || []).filter(function (u) { return u !== url; }).slice(0, 5),
      title: cur.name || 'LPTV',
      channelId: (cur.kind || 'live') + ':' + (cur.name || ''),
      channelNumber: cur.channelNumber || 0,
      sourceName: '线路 ' + (lineIdx + 1),
      sourceIndex: lineIdx,
      startPosition: Math.floor(startMs / 1000),
      startPositionMs: startMs
    };
    if (cur.kind === 'vod' && w.TVVodPlayer && w.TVVodPlayer.info) {
      var info = w.TVVodPlayer.info();
      if (info) {
        ctx.title = info.title || ctx.title;
        ctx.episodeTitle = info.episodeName || '';
        ctx.episodeIndex = info.episodeIndex || 0;
        ctx.totalEpisodes = info.totalEpisodes || 0;
        ctx.sourceName = info.sourceName || ctx.sourceName;
      }
    }
    return ctx;
  }

  function syncHomeCastButton() {
    var hb = el('home-cast-btn');
    if (hb) {
      if (playbackTarget === 'CAST' && activeReceiver) {
        hb.textContent = '投屏中 · ' + (activeReceiver.deviceName || '电视');
        hb.className = 'btn-glass-sm btn-orange-outline is-casting-active';
      } else {
        hb.textContent = '投屏';
        hb.className = 'btn-glass-sm btn-orange-outline';
      }
    }
    if (w.TVCinema && w.TVCinema.syncDetailCastButtons) {
      w.TVCinema.syncDetailCastButtons();
    }
  }

  function ensurePickerModal() {
    if (el('cast-modal')) { return el('cast-modal'); }
    var wrap = d.createElement('div');
    wrap.id = 'cast-modal';
    wrap.className = 'cast-modal';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="cast-modal-card">' +
        '<div class="cast-modal-head">' +
          '<strong class="cast-modal-title">选择投屏电视（Pan Home Cast）</strong>' +
          '<button type="button" id="cast-modal-close" class="btn-glass">关闭</button>' +
        '</div>' +
        '<p id="cast-modal-status" class="status-line" style="margin-bottom:10px;">连接一次后，换台、点播选集与进度控制都将自动发往该电视。</p>' +
        '<div id="cast-receiver-list"></div>' +
        '<div class="inline-form" style="margin-top:12px;">' +
          '<input id="cast-pair-input" type="tel" maxlength="6" placeholder="输入电视 6 位配对码" style="flex:1;">' +
          '<button type="button" id="cast-pair-btn" class="btn-glass btn-orange-outline">配对电视</button>' +
        '</div>' +
      '</div>';
    d.body.appendChild(wrap);
    el('cast-modal-close').onclick = function () { wrap.hidden = true; };
    wrap.onclick = function (e) { if (e.target === wrap) { wrap.hidden = true; } };
    el('cast-pair-btn').onclick = pairNewReceiver;
    return wrap;
  }

  function ensureMiniBar() {
    if (el('cast-mini-bar')) { return el('cast-mini-bar'); }
    var bar = d.createElement('div');
    bar.id = 'cast-mini-bar';
    bar.className = 'cast-mini-bar';
    bar.hidden = true;
    bar.innerHTML =
      '<div class="cast-mini-left" id="cast-mini-expand-area">' +
        '<span class="cast-mini-dot" id="cast-mini-dot"></span>' +
        '<div class="cast-mini-meta">' +
          '<div id="cast-mini-title" class="cast-mini-title">正在投屏</div>' +
          '<div id="cast-mini-sub" class="cast-mini-sub">连接中…</div>' +
        '</div>' +
      '</div>' +
      '<div class="cast-mini-actions">' +
        '<button type="button" id="cast-mini-play" class="btn-glass-sm btn-orange-outline">暂停</button>' +
        '<button type="button" id="cast-mini-console" class="btn-glass-sm">控制台</button>' +
        '<button type="button" id="cast-mini-stop" class="btn-glass-sm">停止投屏</button>' +
      '</div>';
    d.body.appendChild(bar);
    el('cast-mini-expand-area').onclick = function () { openConsole(); };
    el('cast-mini-console').onclick = function () { openConsole(); };
    el('cast-mini-play').onclick = function () { togglePlayPause(); };
    el('cast-mini-stop').onclick = function () { stopCasting(); };
    return bar;
  }

  function ensureConsoleModal() {
    if (el('cast-console-modal')) { return el('cast-console-modal'); }
    var modal = d.createElement('div');
    modal.id = 'cast-console-modal';
    modal.className = 'cast-console-modal';
    modal.hidden = true;
    modal.innerHTML =
      '<div class="cast-console-sheet">' +
        '<div class="cast-console-head">' +
          '<div>' +
            '<div id="cast-con-tv" class="cast-con-tv">客厅电视</div>' +
            '<div id="cast-con-conn" class="cast-con-conn">已连接</div>' +
          '</div>' +
          '<div class="cast-con-head-btns">' +
            '<button type="button" id="cast-con-switch-tv" class="btn-glass-sm">切换电视</button>' +
            '<button type="button" id="cast-con-min" class="btn-glass-sm">最小化</button>' +
          '</div>' +
        '</div>' +
        '<div class="cast-console-hero">' +
          '<img id="cast-con-poster" class="cast-con-poster" alt="" hidden>' +
          '<div class="cast-con-info">' +
            '<h3 id="cast-con-title" class="cast-con-title">准备就绪</h3>' +
            '<div id="cast-con-ep" class="cast-con-ep"></div>' +
            '<div class="cast-con-badges">' +
              '<span id="cast-con-state" class="osd-pill">正在播放</span>' +
              '<span id="cast-con-source" class="osd-pill">线路 1</span>' +
              '<span id="cast-con-res" class="osd-res-pill" hidden>1080p</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="cast-seek-wrap" class="cast-seek-wrap" hidden>' +
          '<div class="cast-seek-times">' +
            '<span id="cast-time-cur">00:00</span>' +
            '<span id="cast-seek-hint" class="cast-seek-hint"></span>' +
            '<span id="cast-time-dur">00:00</span>' +
          '</div>' +
          '<input id="cast-seek-slider" class="cast-seek-slider" type="range" min="0" max="1000" value="0" aria-label="电视播放进度">' +
        '</div>' +
        '<div class="cast-con-controls">' +
          '<button type="button" id="cast-con-prev" class="btn-glass">上一台</button>' +
          '<button type="button" id="cast-con-rw" class="btn-glass" hidden>-15s</button>' +
          '<button type="button" id="cast-con-play" class="btn-glass btn-orange-outline">暂停</button>' +
          '<button type="button" id="cast-con-fw" class="btn-glass" hidden>+30s</button>' +
          '<button type="button" id="cast-con-next" class="btn-glass">下一台</button>' +
          '<button type="button" id="cast-con-vdown" class="btn-glass">音量-</button>' +
          '<button type="button" id="cast-con-vup" class="btn-glass">音量+</button>' +
          '<button type="button" id="cast-con-src" class="btn-glass">换源</button>' +
          '<button type="button" id="cast-con-repair" class="btn-glass">修复当前播放</button>' +
          '<button type="button" id="cast-con-handoff-tv" class="btn-glass">电视转本地播放</button>' +
          '<button type="button" id="cast-con-resume-local" class="btn-glass btn-orange-outline">断开并本机续播</button>' +
          '<button type="button" id="cast-con-clear" class="btn-glass">停止播放并清空</button>' +
          '<button type="button" id="cast-con-stop" class="btn-glass">停止投屏</button>' +
        '</div>' +
        '<div class="cast-sub-section" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<span class="cast-sub-title" style="margin:0;">视频传输模式：</span>' +
          '<select id="cast-delivery-select" class="glass-select" style="min-width:160px;padding:6px 10px;">' +
            '<option value="direct">Mode A：直连片源（默认）</option>' +
            '<option value="lan_relay">Mode B：Intel i3 局域网中转</option>' +
            '<option value="lan_prebuffer">Mode C：Intel i3 局域网预缓冲</option>' +
          '</select>' +
          '<select id="cast-prebuf-select" class="glass-select" style="min-width:110px;padding:6px 10px;">' +
            '<option value="fast">快速 5s</option>' +
            '<option value="balanced">均衡 15s</option>' +
            '<option value="stable">稳定 30s</option>' +
            '<option value="extended">长缓存 60s</option>' +
          '</select>' +
          '<span id="cast-mode-hint" class="hint" style="margin:0;font-size:12px;"></span>' +
        '</div>' +
        '<details id="cast-health-details" class="cast-sub-section">' +
          '<summary class="cast-sub-title" style="cursor:pointer;">播放诊断与健康面板</summary>' +
          '<div style="display:flex;justify-content:flex-end;margin:6px 0;">' +
            '<button type="button" id="cast-copy-diag" class="btn-glass-sm">复制诊断日志（已脱敏）</button>' +
          '</div>' +
          '<pre id="cast-health-pre" class="diag-pre">等待电视上报遥测…</pre>' +
        '</details>' +
        '<div id="cast-sources-wrap" class="cast-sub-section" hidden>' +
          '<div class="cast-sub-title">切换片源</div>' +
          '<div id="cast-sources-list" class="cast-sources-list"></div>' +
        '</div>' +
        '<div id="cast-ep-section" class="cast-sub-section" hidden>' +
          '<div class="cast-sub-head">' +
            '<span class="cast-sub-title" id="cast-ep-heading">全部选集</span>' +
            '<div id="cast-ep-pages" class="cast-ep-pages"></div>' +
          '</div>' +
          '<div id="cast-ep-grid" class="cast-ep-grid"></div>' +
        '</div>' +
      '</div>';
    d.body.appendChild(modal);

    el('cast-con-min').onclick = function () { closeConsole(); };
    modal.onclick = function (e) { if (e.target === modal) { closeConsole(); } };
    el('cast-con-switch-tv').onclick = function () { closeConsole(); openPicker(null); };
    el('cast-con-play').onclick = function () { togglePlayPause(); };
    el('cast-con-rw').onclick = function () { sendCastCommand('seek', { deltaMs: -15000 }); };
    el('cast-con-fw').onclick = function () { sendCastCommand('seek', { deltaMs: 30000 }); };
    el('cast-con-prev').onclick = function () { handlePrevAction(); };
    el('cast-con-next').onclick = function () { handleNextAction(); };
    el('cast-con-vdown').onclick = function () { sendCastCommand('setVolume', { delta: -1 }); };
    el('cast-con-vup').onclick = function () { sendCastCommand('setVolume', { delta: 1 }); };
    el('cast-con-src').onclick = function () {
      if (activeMedia && activeMedia.mediaType === 'vod' && activeMedia.sources && activeMedia.sources.length > 1) {
        var nextIdx = ((activeMedia.sourceIndex || 0) + 1) % activeMedia.sources.length;
        switchVodSourceOnTv(activeMedia.sources[nextIdx], nextIdx);
      } else {
        sendCastCommand('switchSource', {});
      }
    };
    el('cast-con-repair').onclick = function () {
      if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在修复当前播放（保持连接与进度）…'; }
      sendCastCommand('repairPlayback', {}, function () {
        w.setTimeout(function () {
          if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = ''; }
          pollReceiverStatus();
        }, 1200);
      });
    };
    el('cast-con-handoff-tv').onclick = function () { handoffToTvLocal(); };
    el('cast-con-resume-local').onclick = function () { disconnectAndResumeLocally(); };
    el('cast-con-clear').onclick = function () { clearPlaybackKeepConnection(); };
    el('cast-con-stop').onclick = function () { stopCasting(); };
    var delSel = el('cast-delivery-select');
    var pbSel = el('cast-prebuf-select');
    if (delSel && w.TVResolverHub) {
      delSel.value = w.TVResolverHub.getState().deliveryMode || 'direct';
      if (pbSel) {
        pbSel.value = w.TVResolverHub.getState().prebufferProfile || 'balanced';
        pbSel.hidden = delSel.value !== 'lan_prebuffer';
      }
      function applyDeliverySwitch() {
        var nextDelivery = delSel.value;
        var nextProf = pbSel ? pbSel.value : 'balanced';
        w.TVResolverHub.setDeliveryMode(nextDelivery);
        w.TVResolverHub.setPrebufferProfile(nextProf);
        if (pbSel) { pbSel.hidden = nextDelivery !== 'lan_prebuffer'; }
        // Preserve current TV, series, episode, provider, playback position & paused state!
        if (activeReceiver && activeMedia && activeMedia.mediaType === 'vod' && activeMedia.episodes && activeMedia.episodes.length) {
          var curIdx = (activeStatus && typeof activeStatus.episodeIndex === 'number') ? activeStatus.episodeIndex : (activeMedia.episodeIndex || 0);
          var ep = activeMedia.episodes[curIdx] || activeMedia.episodes[0];
          if (ep && ep.url) {
            var posMs = (activeStatus && activeStatus.positionMs) || 0;
            var wasPaused = !!(activeStatus && activeStatus.playerState === 'PAUSED');
            if (el('cast-mode-hint')) { el('cast-mode-hint').textContent = '正在无感切换传输链路并保持进度…'; }
            w.TVResolverHub.resolveDeliveryUrl(ep.url, { deliveryMode: nextDelivery, prebufferProfile: nextProf }, function (res) {
              if (el('cast-mode-hint')) {
                el('cast-mode-hint').textContent = res.fallbackNotice || ('已切换至 ' + (res.deliveryMode === 'direct' ? '直连模式' : (res.deliveryMode === 'lan_prebuffer' ? ('Intel i3 预缓冲 ' + nextProf) : 'Intel i3 局域网中转')));
              }
              sendCastCommand('play', {
                mediaType: 'vod',
                mediaUrl: res.url,
                backupUrls: res.viaLocalGateway ? [ep.url] : [],
                title: activeMedia.title,
                poster: activeMedia.poster || '',
                vodId: activeMedia.vodId || '',
                episodeId: String(curIdx),
                episodeTitle: ep.name || ('第 ' + (curIdx + 1) + ' 集'),
                episodeIndex: curIdx,
                totalEpisodes: activeMedia.episodes.length,
                sourceName: activeMedia.sourceName || '线路 1',
                startPositionMs: posMs,
                preservePaused: wasPaused,
                episodes: activeMedia.episodes,
                sources: activeMedia.sources || []
              });
            });
          }
        } else if (el('cast-mode-hint')) {
          el('cast-mode-hint').textContent = '已保存传输模式，下次点播投屏生效';
        }
      }
      delSel.onchange = applyDeliverySwitch;
      if (pbSel) { pbSel.onchange = applyDeliverySwitch; }
    }
    if (el('cast-copy-diag')) {
      el('cast-copy-diag').onclick = function () {
        var txt = sanitizeDiagLog(el('cast-health-pre') ? el('cast-health-pre').textContent : '');
        if (w.TVPlayer && w.TVPlayer.copyText) {
          w.TVPlayer.copyText(txt, function (ok) {
            el('cast-copy-diag').textContent = ok ? '✓ 已复制脱敏日志' : '复制失败';
            w.setTimeout(function () { if (el('cast-copy-diag')) { el('cast-copy-diag').textContent = '复制诊断日志（已脱敏）'; } }, 2000);
          });
        }
      };
    }

    var slider = el('cast-seek-slider');
    slider.addEventListener('mousedown', function () { isDraggingSeek = true; });
    slider.addEventListener('touchstart', function () { isDraggingSeek = true; });
    slider.addEventListener('input', function () {
      isDraggingSeek = true;
      var dur = (activeStatus && activeStatus.durationMs) || 0;
      if (dur > 0) {
        var previewMs = Math.floor((Number(slider.value) / 1000) * dur);
        if (el('cast-time-cur')) { el('cast-time-cur').textContent = fmtMs(previewMs); }
        if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '松手跳转至 ' + fmtMs(previewMs); }
      }
    });
    function commitSeek() {
      if (!isDraggingSeek) { return; }
      isDraggingSeek = false;
      var dur = (activeStatus && activeStatus.durationMs) || 0;
      if (dur <= 0) { return; }
      var targetMs = Math.floor((Number(slider.value) / 1000) * dur);
      seekLockUntil = Date.now() + 3000;
      if (activeStatus) { activeStatus.positionMs = targetMs; }
      if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在调整播放进度…'; }
      sendCastCommand('seek', { positionMs: targetMs }, function () {
        w.setTimeout(function () {
          if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = ''; }
          pollReceiverStatus();
        }, 900);
      });
    }
    slider.addEventListener('change', commitSeek);
    slider.addEventListener('mouseup', commitSeek);
    slider.addEventListener('touchend', commitSeek);
    return modal;
  }

  function openConsole() {
    if (playbackTarget !== 'CAST' || !activeReceiver) { openPicker(null); return; }
    var m = ensureConsoleModal();
    consoleOpen = true;
    m.hidden = false;
    renderAllUi();
    pollReceiverStatus();
  }

  function closeConsole() {
    consoleOpen = false;
    if (el('cast-console-modal')) { el('cast-console-modal').hidden = true; }
  }

  function togglePlayPause() {
    var paused = activeStatus && activeStatus.playerState === 'PAUSED';
    sendCastCommand(paused ? 'resume' : 'pause', {});
  }

  function handlePrevAction() {
    var isVod = (activeStatus && activeStatus.mediaType === 'vod') || (activeMedia && activeMedia.mediaType === 'vod');
    if (isVod) {
      if (activeMedia && activeMedia.episodes && activeMedia.episodes.length) {
        var curIdx = (activeStatus && typeof activeStatus.episodeIndex === 'number') ? activeStatus.episodeIndex : (activeMedia.episodeIndex || 0);
        if (curIdx > 0) { selectEpisodeOnTv(curIdx - 1); return; }
      }
      sendCastCommand('previousEpisode', {});
    } else {
      sendCastCommand('changeChannel', { delta: -1 });
    }
  }

  function handleNextAction() {
    var isVod = (activeStatus && activeStatus.mediaType === 'vod') || (activeMedia && activeMedia.mediaType === 'vod');
    if (isVod) {
      if (activeMedia && activeMedia.episodes && activeMedia.episodes.length) {
        var curIdx = (activeStatus && typeof activeStatus.episodeIndex === 'number') ? activeStatus.episodeIndex : (activeMedia.episodeIndex || 0);
        if (curIdx + 1 < activeMedia.episodes.length) { selectEpisodeOnTv(curIdx + 1); return; }
      }
      sendCastCommand('nextEpisode', {});
    } else {
      sendCastCommand('changeChannel', { delta: 1 });
    }
  }

  function selectEpisodeOnTv(idx) {
    if (!activeMedia || !activeMedia.episodes || !activeMedia.episodes[idx]) { return; }
    var ep = activeMedia.episodes[idx];
    activeMedia.episodeIndex = idx;
    activeMedia.watchedEps = activeMedia.watchedEps || {};
    activeMedia.watchedEps[idx] = true;
    saveSession();
    sendCastCommand('play', {
      mediaType: 'vod',
      mediaUrl: ep.url,
      title: activeMedia.title || '在线影视',
      poster: activeMedia.poster || '',
      vodId: activeMedia.vodId || '',
      episodeId: String(idx),
      episodeTitle: ep.name || ('第 ' + (idx + 1) + ' 集'),
      episodeIndex: idx,
      totalEpisodes: activeMedia.episodes.length,
      sourceName: activeMedia.sourceName || '默认源',
      startPosition: 0,
      startPositionMs: 0,
      episodes: activeMedia.episodes
    });
    renderConsoleEpisodes();
  }

  function clearPlaybackKeepConnection() {
    if (!activeReceiver) { return; }
    sourceSwitchSeq++;
    activeCastOpId++;
    sourceUiState = {};
    if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在停止播放并清空队列…'; }
    sendCastCommand('clearPlayback', {}, function () {
      activeMedia = null;
      activeStatus = {
        playerState: 'IDLE',
        mediaType: '',
        title: '',
        episodeTitle: '',
        positionMs: 0,
        durationMs: 0,
        seekable: false
      };
      if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = ''; }
      // Preserve device pairing, activeReceiver, and playbackTarget='CAST'!
      saveSession();
      renderAllUi();
    });
  }

  function switchVodSourceOnTv(srcObj, srcIdx) {
    if (!w.LibreTVAdapter || !w.LibreTVAdapter.getDetail || !srcObj || !activeReceiver) { return; }
    var mySeq = ++sourceSwitchSeq;
    var reqName = srcObj.sourceName || '备用源';
    sourceUiState = {};
    sourceUiState[reqName] = 'switching';
    if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在切换片源：' + reqName + '…'; }
    renderConsoleSources();

    // Step 1: Fetch authoritative live position & paused state from TV receiver before switching!
    apiReq('GET', '/api/cast/status', null, activeReceiver.remoteToken, function (stErr, stData) {
      if (mySeq !== sourceSwitchSeq) { return; }
      var liveSt = (!stErr && stData && stData.castStatus) ? stData.castStatus : (activeStatus || {});
      var curPosMs = liveSt.positionMs || 0;
      var wasPaused = liveSt.playerState === 'PAUSED';
      var curEpIdx = typeof liveSt.episodeIndex === 'number' ? liveSt.episodeIndex : ((activeMedia && activeMedia.episodeIndex) || 0);
      var curEpTitle = liveSt.episodeTitle || ((activeMedia && activeMedia.episodes && activeMedia.episodes[curEpIdx] && activeMedia.episodes[curEpIdx].name) || '');

      var cacheKey = (srcObj.sourceKey || '') + ':' + String(srcObj.vodId || '');
      var cached = sourceDetailCache[cacheKey];

      function dispatchResolved(eps, resolvedSourceName) {
        if (mySeq !== sourceSwitchSeq) { return; }
        if (!eps || !eps.length) {
          sourceUiState[reqName] = 'unavailable';
          if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = reqName + ' 暂不可用，已保留当前播放源。'; }
          renderConsoleSources();
          return;
        }
        var matchedIdx = matchEpisodeIndex(eps, curEpTitle, curEpIdx);
        var targetEp = eps[matchedIdx];
        sourceUiState[reqName] = curPosMs > 3000 ? 'restoring' : 'switching';
        if (el('cast-seek-hint')) {
          el('cast-seek-hint').textContent = curPosMs > 3000
            ? ('正在切换到 ' + resolvedSourceName + ' 并恢复至 ' + fmtMs(curPosMs) + '…')
            : ('正在切换到 ' + resolvedSourceName + '…');
        }
        renderConsoleSources();

        activeMedia.episodes = eps;
        activeMedia.sourceName = resolvedSourceName;
        activeMedia.sourceIndex = srcIdx;
        activeMedia.episodeIndex = matchedIdx;
        saveSession();

        sendCastCommand('play', {
          mediaType: 'vod',
          mediaUrl: targetEp.url,
          title: activeMedia.title || '在线影视',
          poster: activeMedia.poster || '',
          vodId: String(srcObj.vodId || ''),
          episodeId: String(matchedIdx),
          episodeIndex: matchedIdx,
          episodeTitle: targetEp.name || ('第 ' + (matchedIdx + 1) + ' 集'),
          totalEpisodes: eps.length,
          sourceId: srcObj.sourceKey || '',
          sourceName: resolvedSourceName,
          sourceIndex: srcIdx,
          startPosition: Math.floor(curPosMs / 1000),
          startPositionMs: curPosMs,
          preservePaused: wasPaused,
          episodes: eps,
          sources: activeMedia.sources || []
        }, function (cmdErr) {
          if (mySeq !== sourceSwitchSeq) { return; }
          if (cmdErr) {
            sourceUiState[reqName] = 'failed';
            if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '切换失败：' + cmdErr; }
          } else {
            sourceUiState = {};
            if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = ''; }
          }
          renderAllUi();
        });
      }

      if (cached && (Date.now() - cached.ts) < 600000) {
        dispatchResolved(cached.episodes, cached.sourceName);
        return;
      }

      // Correct 2-argument LibreTVAdapter.getDetail(itemObj, callback)!
      w.LibreTVAdapter.getDetail({
        vodId: String(srcObj.vodId || ''),
        sourceKey: srcObj.sourceKey || '',
        sourceName: reqName,
        name: (activeMedia && activeMedia.title) || ''
      }, function (err, detail) {
        if (mySeq !== sourceSwitchSeq) { return; }
        if (err || !detail || !detail.episodes || !detail.episodes.length) {
          sourceUiState[reqName] = 'failed';
          if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = reqName + ' 解析失败，已保留原片源。'; }
          renderConsoleSources();
          return;
        }
        var eps = detail.episodes.map(function (e) {
          return { name: e.name || '', url: w.LibreTVAdapter.playbackUrl(e.url) };
        });
        var sName = srcObj.sourceName || detail.sourceName || reqName;
        sourceDetailCache[cacheKey] = { episodes: eps, sourceName: sName, ts: Date.now() };
        dispatchResolved(eps, sName);
      });
    });
  }

  function renderConsoleEpisodes() {
    var sec = el('cast-ep-section');
    var grid = el('cast-ep-grid');
    var pagesEl = el('cast-ep-pages');
    if (!sec || !grid) { return; }
    var eps = (activeMedia && activeMedia.episodes && activeMedia.episodes.length > 1) ? activeMedia.episodes : null;
    if (!eps) { sec.hidden = true; return; }
    sec.hidden = false;

    var curIdx = (activeStatus && typeof activeStatus.episodeIndex === 'number') ? activeStatus.episodeIndex : (activeMedia.episodeIndex || 0);
    var totalPages = Math.ceil(eps.length / EP_PAGE_SIZE);
    if (epPage >= totalPages) { epPage = Math.floor(curIdx / EP_PAGE_SIZE); }
    if (el('cast-ep-heading')) {
      el('cast-ep-heading').textContent = '全部选集（第 ' + (curIdx + 1) + ' / ' + eps.length + ' 集）';
    }
    if (pagesEl) {
      pagesEl.innerHTML = '';
      if (totalPages > 1) {
        for (var pIdx = 0; pIdx < totalPages; pIdx++) {
          (function (pi) {
            var pb = d.createElement('button');
            pb.type = 'button';
            pb.className = 'btn-glass-sm' + (pi === epPage ? ' btn-orange-outline' : '');
            var startNo = pi * EP_PAGE_SIZE + 1;
            var endNo = Math.min(eps.length, (pi + 1) * EP_PAGE_SIZE);
            pb.textContent = startNo + '-' + endNo;
            pb.onclick = function () { epPage = pi; renderConsoleEpisodes(); };
            pagesEl.appendChild(pb);
          }(pIdx));
        }
      }
    }
    grid.innerHTML = '';
    var start = epPage * EP_PAGE_SIZE;
    var end = Math.min(eps.length, start + EP_PAGE_SIZE);
    var watched = (activeMedia && activeMedia.watchedEps) || {};
    for (var i = start; i < end; i++) {
      (function (idx) {
        var btn = d.createElement('button');
        btn.type = 'button';
        btn.className = 'cast-ep-pill' + (idx === curIdx ? ' is-active' : '') + (watched[idx] ? ' is-watched' : '');
        btn.textContent = eps[idx].name || ('第 ' + (idx + 1) + ' 集');
        btn.onclick = function () { selectEpisodeOnTv(idx); };
        grid.appendChild(btn);
      }(i));
    }
  }

  function renderConsoleSources() {
    var wrap = el('cast-sources-wrap');
    var list = el('cast-sources-list');
    if (!wrap || !list) { return; }
    var srcs = (activeMedia && activeMedia.sources && activeMedia.sources.length > 1) ? activeMedia.sources : null;
    if (!srcs) { wrap.hidden = true; return; }
    wrap.hidden = false;
    list.innerHTML = '';
    var confirmedName = (activeStatus && activeStatus.sourceName) || (activeMedia && activeMedia.sourceName) || '';
    srcs.forEach(function (s, idx) {
      var stTag = sourceUiState[s.sourceName] || '';
      var isConfirmed = s.sourceName === confirmedName && !stTag;
      var suffix = '';
      if (stTag === 'switching') { suffix = ' · 正在切换'; }
      else if (stTag === 'restoring') { suffix = ' · 正在恢复进度'; }
      else if (stTag === 'unavailable') { suffix = ' · 暂不可用'; }
      else if (stTag === 'failed') { suffix = ' · 切换失败'; }
      else if (isConfirmed) { suffix = ' · 当前播放'; }
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-glass-sm' + (isConfirmed || stTag === 'switching' || stTag === 'restoring' ? ' btn-orange-outline' : '');
      btn.textContent = s.sourceName + suffix;
      // Keep every available source responsive even while another source is loading!
      btn.onclick = function () { switchVodSourceOnTv(s, idx); };
      list.appendChild(btn);
    });
  }

  function renderAllUi() {
    syncHomeCastButton();
    var mini = ensureMiniBar();
    if (playbackTarget !== 'CAST' || !activeReceiver) {
      mini.hidden = true;
      closeConsole();
      return;
    }
    mini.hidden = false;

    var st = activeStatus || {};
    var isVod = st.mediaType === 'vod' || (!st.mediaType && activeMedia && activeMedia.mediaType === 'vod');
    var title = st.title || (activeMedia && activeMedia.title) || '准备投屏';
    var epTitle = st.episodeTitle || '';
    var stateLabel = connState === 'RECONNECTING' ? '控制端重连中…' : formatStateLabel(st);
    var paused = st.playerState === 'PAUSED';

    el('cast-mini-title').textContent = (activeReceiver.deviceName || '电视') + ' · ' + title + (epTitle ? (' · ' + epTitle) : '');
    var subParts = [stateLabel];
    if (st.seekable && st.durationMs > 0) { subParts.push(fmtMs(st.positionMs) + ' / ' + fmtMs(st.durationMs)); }
    else if (st.sourceName) { subParts.push(st.sourceName); }
    el('cast-mini-sub').textContent = subParts.join(' · ');
    el('cast-mini-play').textContent = paused ? '继续' : '暂停';
    el('cast-mini-dot').className = 'cast-mini-dot' + (connState === 'CONNECTED' ? ' is-ok' : ' is-warn');

    if (consoleOpen && el('cast-console-modal')) {
      el('cast-con-tv').textContent = activeReceiver.deviceName || '长虹电视';
      el('cast-con-conn').textContent = connState === 'CONNECTED' ? '已连接 · 电视独立播放中（可锁屏）' : (connState === 'RECONNECTING' ? '网络重连中…' : '电视离线');
      el('cast-con-title').textContent = title;
      el('cast-con-ep').textContent = isVod && epTitle
        ? (epTitle + (st.totalEpisodes > 1 ? (' · 共 ' + st.totalEpisodes + ' 集') : ''))
        : (isVod ? '影视点播' : '电视直播');
      el('cast-con-state').textContent = stateLabel;
      el('cast-con-source').textContent = st.sourceName || (activeMedia && activeMedia.sourceName) || '线路 1';

      var resEl = el('cast-con-res');
      if (st.videoWidth > 0 && st.videoHeight > 0) {
        resEl.textContent = st.videoWidth + 'x' + st.videoHeight;
        resEl.hidden = false;
      } else {
        resEl.hidden = true;
      }

      var posterEl = el('cast-con-poster');
      var posterUrl = st.poster || (activeMedia && activeMedia.poster) || '';
      if (posterUrl) {
        if (posterEl.getAttribute('src') !== posterUrl) { posterEl.src = posterUrl; }
        posterEl.hidden = false;
      } else {
        posterEl.hidden = true;
      }

      el('cast-con-play').textContent = paused ? '继续' : '暂停';
      el('cast-con-prev').textContent = isVod ? '上一集' : '上一台';
      el('cast-con-next').textContent = isVod ? '下一集' : '下一台';
      var canSeek = !!(st.seekable && st.durationMs > 10000);
      el('cast-con-rw').hidden = !canSeek;
      el('cast-con-fw').hidden = !canSeek;
      el('cast-seek-wrap').hidden = !canSeek;

      if (canSeek && !isDraggingSeek && Date.now() > seekLockUntil) {
        var posMs = Math.min(st.durationMs, Math.max(0, st.positionMs || 0));
        el('cast-time-cur').textContent = fmtMs(posMs);
        el('cast-time-dur').textContent = fmtMs(st.durationMs);
        el('cast-seek-slider').value = String(Math.round((posMs / st.durationMs) * 1000));
      }

      renderConsoleSources();
      renderConsoleEpisodes();
      var healthPre = el('cast-health-pre');
      if (healthPre) {
        var hubSt = (w.TVResolverHub && w.TVResolverHub.getState) ? w.TVResolverHub.getState() : null;
        var delMap = { direct: 'Mode A: 直连片源', lan_relay: 'Mode B: Intel i3 局域网中转', lan_prebuffer: 'Mode C: Intel i3 局域网预缓冲' };
        var resName = hubSt ? (hubSt.activeResolver === 'local-i3' ? 'Intel i3 本地解析' : '阿里云远程解析') : '阿里云远程解析';
        var delName = hubSt ? (delMap[hubSt.deliveryMode] || hubSt.deliveryMode) : 'Mode A: 直连片源';
        var lStats = (hubSt && hubSt.localHealth && hubSt.localHealth.stats) ? hubSt.localHealth.stats : null;
        var traffic = (w.TVVodStore && w.TVVodStore.getTrafficStats) ? w.TVVodStore.getTrafficStats() : null;
        var lastSyncStr = st.updatedAt ? new Date(st.updatedAt).toLocaleTimeString() : 'N/A';
        healthPre.textContent =
          '解析线路: ' + resName + '  |  传输模式: ' + delName + '\n' +
          '本地网关(i3): ' + (hubSt && hubSt.localHealth.available ? ('在线 ' + hubSt.localHealth.latencyMs + 'ms') : '离线/未启用') + '  |  云端解析: ' + (hubSt && hubSt.cloudHealth.available ? ('在线 ' + hubSt.cloudHealth.latencyMs + 'ms') : '待测') + '\n' +
          '当前设备: ' + ((activeReceiver && activeReceiver.deviceName) || 'N/A') + '  |  Android: ' + (st.androidRelease || 'N/A') + ' (API ' + (st.sdkInt || 'N/A') + ')\n' +
          '播放器: ' + (st.playerName || 'Android MediaPlayer (API 19 Native)') + '  |  解码: ' + (st.decodeMode || 'HW (SurfaceView)') + '\n' +
          '协议/分辨率: ' + (st.protocol || 'N/A') + ' / ' + (st.videoWidth > 0 ? (st.videoWidth + 'x' + st.videoHeight) : 'N/A') + '  |  已缓冲: ' + (typeof st.bufferedSec === 'number' ? (st.bufferedSec + 's') : 'N/A') + '\n' +
          'Intel i3 缓存: ' + (lStats ? (lStats.bufferedSec + 's (' + lStats.cachedSegments + '片) · 命中率 ' + (lStats.cacheHitRatio !== null ? (lStats.cacheHitRatio + '%') : 'N/A') + ' · 活跃会话 ' + lStats.activeSessions) : 'N/A') + '\n' +
          'Intel i3 吞吐/资源: 上游 ' + (lStats && lStats.upstreamThroughputKbps ? (lStats.upstreamThroughputKbps + ' kbps') : 'N/A') + ' | 局域网 ' + (lStats && lStats.downstreamThroughputKbps ? (lStats.downstreamThroughputKbps + ' kbps') : 'N/A') + ' | CPU~' + (lStats ? (lStats.cpuPercentEst + '%') : 'N/A') + ' | 空闲内存 ' + (lStats ? (lStats.freeRamMb + 'MB') : 'N/A') + '\n' +
          '卡顿次数: ' + (st.bufferingCount || 0) + ' (累计 ' + Math.round((st.totalBufferingMs || 0) / 1000) + 's)  |  Seek: ' + (st.seekCount || 0) + '  |  电视内存: ' + (st.freeRamMb ? (st.freeRamMb + ' MB') : 'N/A') + '\n' +
          '会话进度: ' + (st.episodeTitle || ('第' + ((st.episodeIndex || 0) + 1) + '集')) + ' @ ' + fmtMs(st.positionMs || 0) + ' / ' + fmtMs(st.durationMs || 0) + ' (rev ' + (st.revision || 0) + ' · ' + lastSyncStr + ')\n' +
          '最近原生错误: what=' + (st.errorWhat || st.errorCode || 0) + ' extra=' + (st.errorExtra || 0) + ' stage=' + (st.errorStage || '-') + (st.errorMessage ? (' (' + st.errorMessage + ')') : '') + '\n' +
          '控制信令: ' + (traffic ? Math.round((traffic.signalingBytes || 0) / 1024) : 0) + ' KB (' + (traffic ? (traffic.signalingRequests || 0) : 0) + ' 次) | 阿里云视频中转: 0 KB (禁止)';
      }
    }
  }

  function setModalStatus(msg) {
    if (el('cast-modal-status')) { el('cast-modal-status').textContent = msg; }
  }

  function renderReceiverList() {
    var listEl = el('cast-receiver-list');
    if (!listEl) { return; }
    listEl.innerHTML = '';
    if (!receivers.length) {
      var empty = d.createElement('p');
      empty.className = 'hint';
      empty.textContent = '尚未配对任何电视。请在长虹电视打开 Pan Home TV Cast，输入下方 6 位配对码。';
      listEl.appendChild(empty);
      return;
    }
    receivers.forEach(function (rec) {
      var row = d.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.marginBottom = '8px';

      var isCurrent = activeReceiver && activeReceiver.deviceId === rec.deviceId && playbackTarget === 'CAST';
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'cast-receiver-item';
      btn.style.marginBottom = '0';
      btn.style.flex = '1';
      btn.textContent = (rec.deviceName || 'Pan Home Cast 电视') + (isCurrent ? ' · 当前投屏目标' : ' · 检测中…');
      btn.onclick = function () { connectAndCastTo(rec, pendingMedia); };

      var unpair = d.createElement('button');
      unpair.type = 'button';
      unpair.className = 'btn-glass';
      unpair.style.marginLeft = '8px';
      unpair.textContent = '解绑';
      unpair.onclick = function () { unpairReceiver(rec); };

      row.appendChild(btn);
      row.appendChild(unpair);
      listEl.appendChild(row);

      apiReq('GET', '/api/cast/status', null, rec.remoteToken, function (err, data, status) {
        if (status === 401 || status === 403) {
          rec.online = false;
          btn.textContent = (rec.deviceName || '电视') + ' · 会话已失效（请重新配对）';
        } else if (!err && data) {
          rec.online = !!data.deviceOnline;
          if (data.deviceName) { rec.deviceName = data.deviceName; }
          var modelTag = data.sdkInt ? (' [API ' + data.sdkInt + ']') : '';
          var playTag = (data.castStatus && data.castStatus.title && data.castStatus.playerState === 'PLAYING')
            ? (' · 正在播放 ' + data.castStatus.title) : '';
          btn.textContent = rec.deviceName + modelTag + (isCurrent ? ' · 当前目标' : '') + (rec.online ? ' · 在线' : ' · 离线') + playTag;
        }
      });
    });
  }

  function pairNewReceiver() {
    var input = el('cast-pair-input');
    var code = input ? String(input.value || '').replace(/\s+/g, '') : '';
    if (!/^\d{6}$/.test(code)) {
      setModalStatus('请输入电视屏幕上的 6 位数字配对码。');
      return;
    }
    setModalStatus('正在安全配对电视…');
    apiReq('POST', '/api/remote/pair', { code: code }, null, function (err, data) {
      if (err || !data || !data.remoteToken) {
        setModalStatus('配对失败：' + (err || '配对码无效或已过期'));
        return;
      }
      var rec = {
        deviceId: data.deviceId,
        deviceName: data.deviceName || '长虹电视 (Pan Home Cast)',
        clientType: data.clientType || 'android-cast-receiver',
        remoteToken: data.remoteToken,
        online: !!data.deviceOnline
      };
      upsertReceiver(rec);
      if (input) { input.value = ''; }
      setModalStatus('配对成功：' + rec.deviceName + '！点击下方设备立即投屏。');
      renderReceiverList();
    });
  }

  function unpairReceiver(rec) {
    apiReq('POST', '/api/remote/unpair', {}, rec.remoteToken, function () {
      removeReceiverLocal(rec.deviceId);
      if (activeReceiver && activeReceiver.deviceId === rec.deviceId) {
        exitCastSession();
      }
      renderReceiverList();
      setModalStatus('已彻底解除该电视的配对授权。');
    });
  }

  function stopTimers() {
    if (pollTimer) { w.clearInterval(pollTimer); pollTimer = null; }
    if (tickTimer) { w.clearInterval(tickTimer); tickTimer = null; }
    if (confirmTimer) { w.clearTimeout(confirmTimer); confirmTimer = null; }
  }

  function startSessionLoops() {
    stopTimers();
    pollTimer = w.setInterval(pollReceiverStatus, 2500);
    // Smoothly advance VOD progress bar 1s between 2.5s polls
    tickTimer = w.setInterval(function () {
      if (playbackTarget !== 'CAST' || !activeStatus || isDraggingSeek) { return; }
      if (activeStatus.playerState === 'PLAYING' && activeStatus.seekable && activeStatus.durationMs > 0) {
        activeStatus.positionMs = Math.min(activeStatus.durationMs, (activeStatus.positionMs || 0) + 1000);
        renderAllUi();
      }
    }, 1000);
  }

  function exitCastSession() {
    stopTimers();
    playbackTarget = 'LOCAL';
    activeReceiver = null;
    activeStatus = null;
    activeMedia = null;
    castSessionId = '';
    connState = 'IDLE';
    saveSession();
    renderAllUi();
  }

  function sanitizeDiagLog(text) {
    return String(text || '')
      .replace(/(token|cookie|password|auth|sign|sig|key|secret)=([^&\s]+)/gi, '$1=[REDACTED]')
      .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
  }

  function syncRemoteStateToVodStore(st, media) {
    if (!st || !w.TVVodStore) { return; }
    var m = media || activeMedia;
    if ((st.mediaType || (m && m.mediaType)) !== 'vod') { return; }
    var title = st.title || (m && m.title) || '';
    if (!title) { return; }
    var epIdx = typeof st.episodeIndex === 'number' ? st.episodeIndex : (m ? (m.episodeIndex || 0) : 0);
    var epName = st.episodeTitle || (m && m.episodes && m.episodes[epIdx] && m.episodes[epIdx].name) || ('第 ' + (epIdx + 1) + ' 集');
    var epNum = w.TVVodStore.parseEpisodeNumber ? w.TVVodStore.parseEpisodeNumber(epName, epIdx) : (epIdx + 1);
    var sid = w.TVVodStore.buildSeriesId({ title: title, vodId: (m && m.vodId) || '' });
    var posSec = st.positionMs ? Math.floor(st.positionMs / 1000) : 0;
    var durSec = st.durationMs ? Math.floor(st.durationMs / 1000) : 0;

    w.TVVodStore.updatePlaybackSession({
      sessionId: st.sessionId || castSessionId || ('cs_' + sid),
      seriesId: sid,
      episodeId: sid + ':e' + epNum,
      episodeNumber: epNum,
      episodeIndex: epIdx,
      episodeName: epName,
      sourceId: (m && m.sourceKey) || st.sourceName || '',
      sourceName: st.sourceName || (m && m.sourceName) || '',
      positionMs: st.positionMs || 0,
      durationMs: st.durationMs || 0,
      playbackMode: st.playbackMode || w.TVVodStore.getPlaybackMode(),
      activeDeviceId: (activeReceiver && activeReceiver.deviceId) || 'tv',
      status: st.playerState || 'PLAYING',
      revision: typeof st.revision === 'number' ? st.revision : undefined,
      updatedAt: st.updatedAt || Date.now(),
      title: title,
      poster: st.poster || (m && m.poster) || '',
      vodId: (m && m.vodId) || '',
      totalEpisodes: st.totalEpisodes || (m && m.episodes ? m.episodes.length : 0)
    });

    if (st.playerState === 'PLAYING' || st.playerState === 'PAUSED' || st.playerState === 'BUFFERING' || st.playerState === 'ENDED') {
      w.TVVodStore.upsertSeriesProgress({
        seriesId: sid,
        title: title,
        poster: st.poster || (m && m.poster) || '',
        vodId: (m && m.vodId) || '',
        sourceKey: (m && m.sourceKey) || '',
        sourceName: st.sourceName || (m && m.sourceName) || '',
        episodeIndex: epIdx,
        episodeNumber: epNum,
        episodeName: epName,
        totalEpisodes: st.totalEpisodes || (m && m.episodes ? m.episodes.length : 0),
        time: posSec,
        duration: durSec,
        completed: st.playerState === 'ENDED',
        sources: (m && m.sources) || [],
        updatedAt: Date.now()
      });
    }
    if (st.playerState === 'FAILED' && (st.errorWhat || st.errorCode)) {
      w.TVVodStore.recordPlaybackAttempt({
        seriesId: sid,
        title: title,
        episodeName: epName,
        provider: st.sourceName || '',
        ok: false,
        errorCode: st.errorWhat || st.errorCode || 0,
        errorExtra: st.errorExtra || 0,
        errorStage: st.errorStage || 'TV_PLAYBACK',
        reason: st.errorMessage || ('TV Error ' + (st.errorWhat || st.errorCode)),
        device: (activeReceiver && activeReceiver.deviceName) || 'tv'
      });
    }
  }

  function pollReceiverStatus() {
    if (playbackTarget !== 'CAST' || !activeReceiver) { return; }
    apiReq('GET', '/api/cast/status', null, activeReceiver.remoteToken, function (err, data, status) {
      if (status === 401 || status === 403) {
        exitCastSession();
        return;
      }
      if (err || !data) {
        connState = 'RECONNECTING';
        renderAllUi();
        return;
      }
      connState = data.deviceOnline ? 'CONNECTED' : 'OFFLINE';
      if (data.deviceName) { activeReceiver.deviceName = data.deviceName; }
      if (data.castStatus) {
        activeStatus = data.castStatus;
        if (activeMedia && typeof activeStatus.episodeIndex === 'number') {
          activeMedia.episodeIndex = activeStatus.episodeIndex;
          activeMedia.watchedEps = activeMedia.watchedEps || {};
          activeMedia.watchedEps[activeStatus.episodeIndex] = true;
        }
        syncRemoteStateToVodStore(activeStatus, data.activeMedia || activeMedia);
      }
      // Authoritative context restore from backend (survives browser refresh & cross-device control!)
      if (data.activeMedia && (!activeMedia || activeMedia.vodId !== data.activeMedia.vodId || !(activeMedia.episodes && activeMedia.episodes.length))) {
        activeMedia = data.activeMedia;
        activeMedia.watchedEps = activeMedia.watchedEps || {};
      } else if (data.activeMedia === null && activeStatus && (activeStatus.playerState === 'IDLE' || activeStatus.playerState === 'STOPPED')) {
        activeMedia = null;
      }
      renderAllUi();
    });
  }

  function sendCastCommand(action, payload, done) {
    if (!activeReceiver) { if (done) { done('未连接投屏电视'); } return; }
    sequenceId++;
    var env = {
      protocolVersion: 1,
      castSessionId: castSessionId || ('cs_' + Date.now()),
      sequenceId: sequenceId,
      commandId: 'cast_' + Date.now() + '_' + sequenceId + '_' + Math.floor(Math.random() * 10000),
      expiresAt: Date.now() + 60000,
      action: action,
      payload: payload || {}
    };
    saveSession();
    apiReq('POST', '/api/cast/command', env, activeReceiver.remoteToken, function (err, data, status) {
      if (status === 401 || status === 403) {
        exitCastSession();
      } else if (!err && data && data.castStatus) {
        activeStatus = data.castStatus;
        connState = data.deviceOnline ? 'CONNECTED' : 'OFFLINE';
        renderAllUi();
      }
      if (done) { done(err, data); }
    });
  }

  function connectAndCastTo(rec, customMedia) {
    var media = buildCurrentMediaContext(customMedia);
    var alreadyConnected = (playbackTarget === 'CAST' && activeReceiver && activeReceiver.deviceId === rec.deviceId);
    if (!media || !media.mediaUrl) {
      // Allow binding the TV as persistent target even from Home screen!
      activeReceiver = rec;
      playbackTarget = 'CAST';
      castSessionId = castSessionId || ('cs_' + Date.now());
      connState = rec.online ? 'CONNECTED' : 'RECONNECTING';
      saveSession();
      startSessionLoops();
      pollReceiverStatus();
      if (el('cast-modal')) { el('cast-modal').hidden = true; }
      renderAllUi();
      return;
    }

    var opId = ++activeCastOpId;
    if (alreadyConnected) {
      // Already connected persistent session -> switch content immediately without modal!
      activeMedia = {
        mediaType: media.mediaType,
        title: media.title,
        poster: media.poster || '',
        vodId: media.vodId || '',
        sourceName: media.sourceName || '线路 1',
        sourceIndex: media.sourceIndex || 0,
        episodeIndex: media.episodeIndex || 0,
        watchedEps: (activeMedia && activeMedia.vodId === media.vodId && activeMedia.watchedEps) ? activeMedia.watchedEps : {},
        episodes: media.episodes || [],
        sources: media.sources || []
      };
      activeMedia.watchedEps[activeMedia.episodeIndex] = true;
      activeStatus = {
        mediaType: media.mediaType,
        playerState: 'LOADING',
        title: media.title,
        poster: media.poster || '',
        episodeTitle: media.episodeTitle || '',
        episodeIndex: media.episodeIndex || 0,
        totalEpisodes: media.totalEpisodes || (media.episodes ? media.episodes.length : 0),
        sourceName: media.sourceName || '线路 1',
        positionMs: media.startPositionMs || 0,
        durationMs: 0,
        seekable: media.mediaType === 'vod'
      };
      epPage = Math.floor((media.episodeIndex || 0) / EP_PAGE_SIZE);
      saveSession();
      renderAllUi();
      if (media.mediaType === 'vod') { openConsole(); }
      sendCastCommand('play', media);
      return;
    }

    // Initial connection: wait for confirmed PLAYING telemetry before stopping local decoding!
    setModalStatus('已发送至 ' + rec.deviceName + '，等待电视确认真正起播（确认前保持本机播放）…');
    sequenceId++;
    var env = {
      protocolVersion: 1,
      castSessionId: 'cs_' + Date.now(),
      sequenceId: sequenceId,
      commandId: 'cast_' + Date.now() + '_' + sequenceId + '_' + Math.floor(Math.random() * 10000),
      expiresAt: Date.now() + 60000,
      action: 'play',
      payload: media
    };
    apiReq('POST', '/api/cast/command', env, rec.remoteToken, function (err) {
      if (opId !== activeCastOpId) { return; }
      if (err) {
        setModalStatus('投屏指令发送失败：' + err + '（已保留本机播放）');
        return;
      }
      var startWait = Date.now();
      function checkConfirmed() {
        if (opId !== activeCastOpId) { return; }
        apiReq('GET', '/api/cast/status', null, rec.remoteToken, function (e2, d2) {
          if (opId !== activeCastOpId) { return; }
          var st = (!e2 && d2 && d2.castStatus) ? d2.castStatus : null;
          if (st && st.playerState === 'PLAYING') {
            activeReceiver = rec;
            playbackTarget = 'CAST';
            castSessionId = env.castSessionId;
            connState = 'CONNECTED';
            activeStatus = st;
            activeMedia = {
              mediaType: media.mediaType,
              title: media.title,
              poster: media.poster || '',
              vodId: media.vodId || '',
              sourceName: media.sourceName || '线路 1',
              sourceIndex: media.sourceIndex || 0,
              episodeIndex: media.episodeIndex || 0,
              watchedEps: {},
              episodes: media.episodes || [],
              sources: media.sources || []
            };
            activeMedia.watchedEps[activeMedia.episodeIndex] = true;
            epPage = Math.floor((media.episodeIndex || 0) / EP_PAGE_SIZE);
            saveSession();
            // ONLY NOW stop local video decoding!
            if (w.TVPlayer && w.TVPlayer.releasePlayback) {
              w.TVPlayer.releasePlayback();
            }
            if (el('cast-modal')) { el('cast-modal').hidden = true; }
            startSessionLoops();
            renderAllUi();
            if (media.mediaType === 'vod') { openConsole(); }
            return;
          }
          if (st && st.playerState === 'FAILED') {
            setModalStatus('电视端播放失败：' + (st.errorMessage || ('错误码 ' + st.errorCode)) + '（已保留本机播放）');
            return;
          }
          if (Date.now() - startWait > 35000) {
            setModalStatus('等待电视起播超时（35秒），已保留本机播放。');
            return;
          }
          setModalStatus('电视正在缓冲起播（' + formatStateLabel(st) + '）…');
          confirmTimer = w.setTimeout(checkConfirmed, 1200);
        });
      }
      confirmTimer = w.setTimeout(checkConfirmed, 900);
    });
  }

  function castMedia(ctx) {
    if (playbackTarget === 'CAST' && activeReceiver) {
      connectAndCastTo(activeReceiver, ctx);
    } else {
      openPicker(ctx);
    }
  }

  function routePlay(item, lineIdx) {
    if (!item || playbackTarget !== 'CAST' || !activeReceiver) { return; }
    var idx = typeof lineIdx === 'number' ? lineIdx : 0;
    var url = item.urls && item.urls[idx];
    if (!url) { return; }
    connectAndCastTo(activeReceiver, {
      mediaType: item.kind === 'vod' ? 'vod' : 'live',
      mediaUrl: url,
      backupUrls: (item.urls || []).filter(function (u) { return u !== url; }).slice(0, 5),
      title: item.name || 'LPTV',
      channelId: (item.kind || 'live') + ':' + (item.name || ''),
      channelNumber: item.channelNumber || 0,
      sourceName: '线路 ' + (idx + 1),
      sourceIndex: idx,
      startPosition: 0,
      startPositionMs: 0
    });
  }

  function fetchFinalTvStateThen(done) {
    if (!activeReceiver) { done(activeStatus, activeMedia, false); return; }
    var settled = false;
    var timer = w.setTimeout(function () {
      if (settled) { return; }
      settled = true;
      done(activeStatus, activeMedia, true); // fallback to last synced state
    }, 2200);
    apiReq('GET', '/api/cast/status', null, activeReceiver.remoteToken, function (err, data) {
      if (settled) { return; }
      settled = true;
      w.clearTimeout(timer);
      if (!err && data) {
        var finalSt = data.castStatus || activeStatus;
        var finalMedia = data.activeMedia || activeMedia;
        if (finalSt) {
          activeStatus = finalSt;
          syncRemoteStateToVodStore(finalSt, finalMedia);
        }
        done(finalSt, finalMedia, !data.deviceOnline);
      } else {
        done(activeStatus, activeMedia, true);
      }
    });
  }

  function stopCasting() {
    if (!activeReceiver) { exitCastSession(); return; }
    var rec = activeReceiver;
    fetchFinalTvStateThen(function (finalSt, finalMedia) {
      if (finalSt) { syncRemoteStateToVodStore(finalSt, finalMedia); }
      sendCastCommand('stop', {}, function () {
        exitCastSession();
      });
      w.setTimeout(function () {
        if (activeReceiver === rec) { exitCastSession(); }
      }, 1500);
    });
  }

  /**
   * "断开投屏并在此设备继续播放":
   * 1. Fetch TV's final authoritative PlaybackSession (e.g. Episode 12, not initial Episode 9).
   * 2. Persist latest episode + progress to TVVodStore.
   * 3. Stop TV & exit Cast mode.
   * 4. Open local TVVodPlayer at the exact latest episode & position!
   */
  function disconnectAndResumeLocally() {
    if (!activeReceiver) { exitCastSession(); return; }
    if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在向电视获取最新剧集与进度…'; }
    fetchFinalTvStateThen(function (finalSt, finalMedia, wasOffline) {
      var st = finalSt || activeStatus;
      var media = finalMedia || activeMedia;
      if (st) { syncRemoteStateToVodStore(st, media); }
      var resumeCtx = null;
      if (media && media.mediaType === 'vod' && media.episodes && media.episodes.length) {
        var latestIdx = (st && typeof st.episodeIndex === 'number') ? st.episodeIndex : (media.episodeIndex || 0);
        resumeCtx = {
          sessionId: (st && st.sessionId) || castSessionId,
          title: (st && st.title) || media.title,
          poster: (st && st.poster) || media.poster || '',
          vodId: media.vodId || '',
          sourceId: media.sourceKey || '',
          sourceName: (st && st.sourceName) || media.sourceName || '',
          episodeIndex: latestIdx,
          positionMs: (st && st.positionMs) || 0,
          episodes: media.episodes,
          sources: media.sources || []
        };
      }
      sendCastCommand('stop', {}, function () {
        closeConsole();
        exitCastSession();
        if (resumeCtx && w.TVVodPlayer && w.TVVodPlayer.resumeFromRemoteSession) {
          var startPaused = (w.TVVodStore && w.TVVodStore.getDisconnectResumeMode)
            ? (w.TVVodStore.getDisconnectResumeMode() === 'paused')
            : true;
          w.TVVodPlayer.resumeFromRemoteSession(resumeCtx, startPaused);
          if (wasOffline && w.alert) {
            // Non-blocking toast preferred
            var toast = el('vod-toast');
            if (toast) {
              toast.textContent = '电视已离线，已按最近一次同步状态恢复至第 ' + (resumeCtx.episodeIndex + 1) + ' 集（进度可能略有误差）';
              toast.hidden = false;
            }
          }
        }
      });
    });
  }

  /**
   * "切换为本地播放" (TV Local Handoff):
   * Ends external cast control session while keeping current playback running natively on TV under TV remote control!
   */
  function handoffToTvLocal() {
    if (!activeReceiver) { exitCastSession(); return; }
    if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '正在将播放控制权移交电视本地遥控器…'; }
    fetchFinalTvStateThen(function (finalSt, finalMedia) {
      if (finalSt) { syncRemoteStateToVodStore(finalSt, finalMedia); }
      sendCastCommand('handoffLocal', { keepPlaying: true }, function (err) {
        if (err) {
          if (el('cast-seek-hint')) { el('cast-seek-hint').textContent = '移交电视本地播放失败，已保留原投屏会话：' + err; }
          return;
        }
        closeConsole();
        exitCastSession();
      });
    });
  }

  function openPicker(customCtx) {
    pendingMedia = customCtx || null;
    var modal = ensurePickerModal();
    setModalStatus('选择已配对的电视，或输入电视屏幕上的 6 位配对码。');
    modal.hidden = false;
    renderReceiverList();
  }

  loadStorage();

  // Restore active Cast session from receiver's authoritative state on page load/refresh
  if (playbackTarget === 'CAST' && activeReceiver) {
    startSessionLoops();
    pollReceiverStatus();
    renderAllUi();
  }

  w.TVCast = {
    openPicker: openPicker,
    openConsole: openConsole,
    castMedia: castMedia,
    routePlay: routePlay,
    clearPlayback: clearPlaybackKeepConnection,
    stopCasting: stopCasting,
    disconnectAndResumeLocally: disconnectAndResumeLocally,
    handoffToTvLocal: handoffToTvLocal,
    sendCommand: sendCastCommand,
    isCasting: function () { return playbackTarget === 'CAST' && !!activeReceiver; },
    isActiveTarget: function () { return playbackTarget === 'CAST' && !!activeReceiver; },
    activeReceiverName: function () { return (activeReceiver && activeReceiver.deviceName) || '客厅电视'; },
    activeStatus: function () { return activeStatus; },
    receivers: function () { return receivers.slice(); }
  };

  // Bind Cast buttons across Home, Live TV dock/FAB/prompt, Channel Menu, VOD Detail & VOD Player
  ['home-cast-btn', 'tv-fab-cast', 'prompt-cast-btn', 'dock-cast-btn', 'tv-menu-cast-btn', 'vod-cast-btn', 'vod-top-cast-btn', 'cd-cast-btn', 'cd-cast-main-btn'].forEach(function (id) {
    var b = el(id);
    if (b) {
      b.onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        if (id === 'home-cast-btn' && playbackTarget === 'CAST' && activeReceiver) {
          openConsole();
          return;
        }
        if (id === 'cd-cast-btn' || id === 'cd-cast-main-btn') {
          var ctx = (w.TVCinema && w.TVCinema.getCastContext) ? w.TVCinema.getCastContext() : null;
          if (!ctx) {
            if (el('cd-stream-diag')) {
              el('cd-stream-diag').textContent = '请等待影片选集加载完成后再投屏（当前尚无可用播放源）。';
              el('cd-stream-diag').hidden = false;
            }
            return;
          }
          castMedia(ctx);
          return;
        }
        openPicker(null);
      };
    }
  });

  if (w.TVControl && w.TVControl.actions) {
    w.TVControl.actions.stopCast = function () {
      if (w.TVCast && w.TVCast.isCasting()) {
        w.TVCast.stopCasting();
        return '已停止投屏';
      }
      return '当前未在投屏';
    };
  }
}(window, document));
