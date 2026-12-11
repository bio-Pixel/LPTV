/* Home TV UI Edition | Core Playback & Library Engine | ES5 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], favorites: [], history: [], catalogVersion: '' };
  var tab = 'live';
  var limit = 60;
  var current = null;
  var line = 0;
  var timer = null;
  var stamp = 0;
  var video = $('video');
  var storageKey = 'home-tv-v1';
  var busy = false;
  var ready = false;
  var resolveRequest = null;
  var loadTicket = 0;
  var resolving = false;
  var autoplayBlocked = false;
  var listeners = [];
  var hlsInstance = null;
  var hlsLoading = false;
  var hlsQueue = [];
  var hlsRecovered = false;
  var activeUrl = '';
  var playbackEngine = 'HTML5 原生';

  function isChromiumOrFirefox() {
    var ua = (navigator && navigator.userAgent) || '';
    return /Chrome|Chromium|Edg|Firefox|OPR/i.test(ua);
  }

  function supportsNativeHls() {
    if (!video || !video.canPlayType) { return false; }
    // Chrome/Chromium/Electron on macOS may report "maybe" without actually playing HLS natively;
    // prefer hls.js on Chromium/Firefox whenever MediaSource is available.
    if (isChromiumOrFirefox() && typeof window.MediaSource !== 'undefined') { return false; }
    return !!(video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL'));
  }

  function isHlsUrl(url) {
    return /\.m3u8(\?|$|#)/i.test(String(url || ''));
  }

  function destroyHls() {
    hlsRecovered = false;
    if (hlsInstance) {
      try { hlsInstance.destroy(); } catch (ignore) {}
      hlsInstance = null;
    }
  }

  function ensureHlsJs(done) {
    if (window.Hls) { done(window.Hls); return; }
    hlsQueue.push(done);
    if (hlsLoading) { return; }
    hlsLoading = true;
    var s = document.createElement('script');
    s.src = 'vendor/hls.min.js?v=3.4.0';
    s.async = true;
    s.onload = function () {
      hlsLoading = false;
      var q = hlsQueue.slice();
      hlsQueue = [];
      q.forEach(function (fn) { try { fn(window.Hls || null); } catch (ignore) {} });
    };
    s.onerror = function () {
      hlsLoading = false;
      var q = hlsQueue.slice();
      hlsQueue = [];
      q.forEach(function (fn) { try { fn(null); } catch (ignore) {} });
    };
    document.head.appendChild(s);
  }

  function copyText(text, done) {
    var val = String(text || '');
    if (!val) { if (done) { done(false); } return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(function () {
        if (done) { done(true); }
      }, function () {
        fallbackCopy(val, done);
      });
      return;
    }
    fallbackCopy(val, done);
  }

  function fallbackCopy(val, done) {
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      if (ta.setSelectionRange) { ta.setSelectionRange(0, val.length); }
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (ignore) { ok = false; }
    if (done) { done(ok); }
  }

  function t(key, fallbackText) {
    if (window.TVI18n && window.TVI18n.t) {
      return window.TVI18n.t(key);
    }
    return fallbackText;
  }

  function emit(type, detail) {
    var i;
    for (i = 0; i < listeners.length; i++) {
      try { listeners[i](type, detail || {}); } catch (ignore) {}
    }
  }

  function say(s) {
    var statusEl = $('status');
    if (statusEl) { statusEl.textContent = s; }
    if (window.tvStatus) { window.tvStatus(s); }
    emit('status', { text: s });
  }

  function notice(s) {
    var noticeEl = $('notice');
    if (noticeEl) { noticeEl.textContent = s; }
  }

  function numberChannels() {
    var used = {}, next = 1;
    state.items.forEach(function (x) {
      if (x.kind === 'live' && x.channelNumber && !used[x.channelNumber]) {
        used[x.channelNumber] = true;
      } else {
        x.channelNumber = 0;
      }
    });
    state.items.forEach(function (x) {
      if (x.kind === 'live' && !x.channelNumber) {
        while (used[next]) { next++; }
        x.channelNumber = next;
        used[next] = true;
      }
    });
  }

  function save() {
    numberChannels();
    state.schemaVersion = 2;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch (e) {
      notice('本地保存失败（空间不足或隐私模式），本次修改仅在当前页面有效。请导出备份。');
    }
    emit('data');
  }

  function normalize(d) {
    if (!d || !Array.isArray(d.items)) { throw Error('备份格式错误'); }
    var items = TV.merge([], d.items);
    var keys = items.map(TV.key);
    var f = [];
    var h = [];
    (Array.isArray(d.favorites) ? d.favorites : []).forEach(function (k) {
      if (typeof k === 'string' && keys.indexOf(k) >= 0 && f.indexOf(k) < 0) {
        f.push(k);
      }
    });
    (Array.isArray(d.history) ? d.history : []).slice(0, 100).forEach(function (x) {
      if (x && keys.indexOf(x.key) >= 0 && isFinite(x.time) && x.time >= 0) {
        h.push({ key: x.key, time: Number(x.time), date: Number(x.date) || 0 });
      }
    });
    return {
      items: items,
      favorites: f,
      history: h,
      catalogVersion: typeof d.catalogVersion === 'string' ? d.catalogVersion : ''
    };
  }

  try {
    if (window.TVVodStore && window.TVVodStore.migratePollutedLibrary) {
      window.TVVodStore.migratePollutedLibrary(storageKey);
    }
    var stored = localStorage.getItem(storageKey);
    if (stored) { state = normalize(JSON.parse(stored)); }
  } catch (e) {
    notice('无法读取本地数据。可重新导入备份；当前为空片库。');
  }

  function el(tag, text) {
    var n = document.createElement(tag);
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function historyItem(k) {
    var i;
    for (i = 0; i < state.history.length; i++) {
      if (state.history[i].key === k) { return state.history[i]; }
    }
    return null;
  }

  function record() {
    if (!current || !ready || current.ephemeral) { return; }
    var k = TV.key(current);
    var h = historyItem(k);
    if (!h) {
      h = { key: k, time: 0, date: 0 };
      state.history.unshift(h);
    }
    if (current.kind === 'vod' && isFinite(video.currentTime)) {
      h.time = video.currentTime;
    }
    h.date = Date.now();
    state.history.sort(function (a, b) { return b.date - a.date; });
    state.history = state.history.slice(0, 100);
    save();
  }

  function isFavorite(item) {
    if (!item) { return false; }
    return state.favorites.indexOf(TV.key(item)) >= 0;
  }

  function toggleFavorite(item) {
    if (!item) { return false; }
    var key = TV.key(item);
    var at = state.favorites.indexOf(key);
    var nowFav;
    if (at < 0) {
      state.favorites.push(key);
      nowFav = true;
    } else {
      state.favorites.splice(at, 1);
      nowFav = false;
    }
    save();
    render();
    emit('favorite', { item: item, favorited: nowFav });
    return nowFav;
  }

  function formatChannelNum(n) {
    if (!n) { return ''; }
    return n < 10 ? '0' + n : String(n);
  }

  function renderGroupPills(groups, currentGroup) {
    var rail = $('group-pills');
    if (!rail) { return; }
    rail.textContent = '';
    var allBtn = el('button', t('libAllGroups', '所有分类'));
    allBtn.type = 'button';
    allBtn.className = 'pill-btn' + (!currentGroup ? ' is-active' : '');
    allBtn.setAttribute('aria-pressed', String(!currentGroup));
    allBtn.onclick = function () {
      $('group').value = '';
      limit = 60;
      render();
    };
    rail.appendChild(allBtn);

    groups.forEach(function (g) {
      var btn = el('button', g);
      btn.type = 'button';
      btn.className = 'pill-btn' + (currentGroup === g ? ' is-active' : '');
      btn.setAttribute('aria-pressed', String(currentGroup === g));
      btn.onclick = function () {
        $('group').value = g;
        limit = 60;
        render();
      };
      rail.appendChild(btn);
    });
  }

  function render() {
    var groupSelect = $('group');
    var searchInput = $('search');
    var cards = $('cards');
    if (!groupSelect || !searchInput || !cards) { return; }

    var group = groupSelect.value;
    var search = searchInput.value.toLowerCase();
    var groups = [];
    var list = [];
    var i, x, k;

    cards.textContent = '';
    for (i = 0; i < state.items.length; i++) {
      x = state.items[i];
      k = TV.key(x);
      if ((tab === 'live' || tab === 'vod') && x.kind !== tab) { continue; }
      if (tab === 'favorites' && state.favorites.indexOf(k) < 0) { continue; }
      if (tab === 'history' && !historyItem(k)) { continue; }
      if (groups.indexOf(x.group) < 0) { groups.push(x.group); }
      if ((!group || x.group === group) && (x.name.toLowerCase().indexOf(search) >= 0 || (x.channelNumber && String(x.channelNumber).indexOf(search) >= 0))) {
        list.push(x);
      }
    }

    groupSelect.textContent = '';
    var opt = el('option', t('libAllGroups', '所有分类'));
    opt.value = '';
    groupSelect.appendChild(opt);
    groups.sort().forEach(function (g) {
      var o = el('option', g);
      o.value = g;
      groupSelect.appendChild(o);
    });
    var activeGroup = groups.indexOf(group) >= 0 ? group : '';
    groupSelect.value = activeGroup;
    renderGroupPills(groups, activeGroup);

    if (tab === 'history') {
      list.sort(function (a, b) {
        return historyItem(TV.key(b)).date - historyItem(TV.key(a)).date;
      });
    }

    var subEl = $('library-subtitle');
    if (subEl) {
      subEl.textContent = list.length + ' ' + (tab === 'live' ? t('channelUnit', '个频道') : t('itemUnit', '项内容'));
    }

    if (!list.length) {
      var emptyMsg;
      if (!state.items.length) {
        emptyMsg = '片库还是空的。点击“设置”，添加你已验证的直播地址或导入 M3U。';
      } else if (tab === 'favorites' && !search && !activeGroup) {
        emptyMsg = t('libEmptyFav', '还没有收藏节目。');
      } else if (tab === 'history' && !search && !activeGroup) {
        emptyMsg = t('libEmptyHistory', '还没有观看记录。');
      } else {
        emptyMsg = '没有匹配的节目。';
      }
      var emptyBox = el('p', emptyMsg);
      emptyBox.className = 'empty-state-box';
      cards.appendChild(emptyBox);
    }

    list.slice(0, limit).forEach(function (item) {
      var card = el('article');
      var key = TV.key(item);
      var fav = state.favorites.indexOf(key) >= 0;
      var isCurrent = current && TV.key(current) === key;

      card.className = 'card' + (isCurrent ? ' is-playing' : '');

      var head = el('div');
      head.className = 'card-head';
      if (item.kind === 'live' && item.channelNumber) {
        var badge = el('span', formatChannelNum(item.channelNumber));
        badge.className = 'ch-num-tag';
        head.appendChild(badge);
      } else {
        var vTag = el('span', t('vodTag', '点播'));
        vTag.className = 'kind-tag';
        head.appendChild(vTag);
      }
      var rightTag = el('span', isCurrent ? t('playingTag', '播放中') : (item.kind === 'live' ? item.group : item.group));
      rightTag.className = 'kind-tag' + (isCurrent ? ' is-live' : '');
      head.appendChild(rightTag);
      card.appendChild(head);

      card.appendChild(el('h3', item.name));

      var hist = historyItem(key);
      var resumeNote = '';
      if (item.kind === 'vod' && hist && hist.time > 5) {
        var mins = Math.floor(hist.time / 60);
        var secs = Math.floor(hist.time % 60);
        resumeNote = ' · ' + mins + ':' + (secs < 10 ? '0' : '') + secs;
      }

      var summary = el('p', item.group + ' · ' + item.urls.length + ' 条线路' + resumeNote + (item.note ? ' · ' + item.note : ''));
      summary.className = 'channel-summary';
      summary.title = summary.textContent;
      card.appendChild(summary);

      var actionsRow = el('div');
      actionsRow.className = 'card-actions';

      var b = el('button', t('btnPlay', '播放'));
      b.type = 'button';
      b.onclick = function () {
        play(item);
        if (window.TVUI && window.TVUI.enterPlayer) {
          window.TVUI.enterPlayer();
        }
      };

      var f = el('button', fav ? t('favDone', '已收藏') : t('favAdd', '收藏'));
      f.type = 'button';
      f.setAttribute('aria-pressed', String(fav));
      f.setAttribute('aria-label', (fav ? '取消收藏 ' : '收藏 ') + item.name);
      f.onclick = function () {
        toggleFavorite(item);
      };

      var dBtn = el('button', t('btnDelete', '删除'));
      dBtn.type = 'button';
      dBtn.onclick = function () {
        if (!window.confirm('删除“' + item.name + '”？')) { return; }
        if (window.recordDeletion) { window.recordDeletion(item); }
        if (window.TVUpdater && window.TVUpdater.recordUserDeletion) {
          window.TVUpdater.recordUserDeletion(key);
        }
        if (current && TV.key(current) === key) { stop(); }
        state.items = state.items.filter(function (v) { return TV.key(v) !== key; });
        state.favorites = state.favorites.filter(function (v) { return v !== key; });
        state.history = state.history.filter(function (v) { return v.key !== key; });
        save();
        render();
      };

      actionsRow.appendChild(b);
      actionsRow.appendChild(f);
      actionsRow.appendChild(dBtn);
      card.appendChild(actionsRow);
      cards.appendChild(card);
    });

    var moreBtn = $('more');
    if (moreBtn) { moreBtn.hidden = list.length <= limit; }
    emit('render');
  }

  var triedLines = {};
  var livePoll = null;
  var liveTicket = -1;
  var bufferTimer = null;
  var retryTimer = null;
  var sustainedTimer = null;
  var playbackState = 'IDLE'; // IDLE | LOADING | PLAYING | BUFFERING | RECOVERING | SWITCHING_SOURCE | PAUSED | FAILED | STOPPED
  var sameSourceRetryCount = 0;
  var bufferingCount = 0;
  var sessionStartMs = 0;
  var firstFrameMs = 0;
  var lastProgressTime = 0;
  var lastProgressStamp = 0;
  var wasRecovering = false;
  var lastMediaErrorCode = 0;
  var diagEvents = [];
  var MAX_DIAG_EVENTS = 25;

  var PROFILES = {
    legacy: {
      id: 'legacy',
      label: '旧设备稳定模式（iPad mini 2）',
      loadTimeoutMs: 45000,
      bufferToleranceMs: 25000,
      maxSameSourceRetries: 3,
      retryDelaysMs: [3000, 6000, 12000]
    },
    modern: {
      id: 'modern',
      label: '现代设备模式',
      loadTimeoutMs: 15000,
      bufferToleranceMs: 10000,
      maxSameSourceRetries: 2,
      retryDelaysMs: [2000, 5000]
    }
  };

  function detectLegacyHardware() {
    var ua = (navigator && navigator.userAgent) || '';
    var isOldIOS = /OS (1[0-3])_/i.test(ua) && /iPad|iPhone|iPod/i.test(ua);
    var lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
    return isOldIOS || lowMem;
  }

  var profilePref = 'auto';
  try {
    var savedProf = localStorage.getItem('home-tv-playback-profile');
    if (savedProf === 'legacy' || savedProf === 'modern' || savedProf === 'auto') {
      profilePref = savedProf;
    }
  } catch (ignore) {}

  function activeProfile() {
    var key = profilePref === 'auto' ? (detectLegacyHardware() ? 'legacy' : 'modern') : profilePref;
    return PROFILES[key] || PROFILES.legacy;
  }

  function setPlaybackProfile(mode) {
    if (mode !== 'auto' && mode !== 'legacy' && mode !== 'modern') { return activeProfile(); }
    profilePref = mode;
    try { localStorage.setItem('home-tv-playback-profile', mode); } catch (ignore) {}
    logDiag('PROFILE', 'mode=' + mode + ' active=' + activeProfile().id);
    emit('profile', { pref: profilePref, active: activeProfile() });
    return activeProfile();
  }

  function logDiag(tag, detail) {
    diagEvents.push({
      ts: new Date().toISOString().slice(11, 19),
      sid: loadTicket,
      state: playbackState,
      tag: tag,
      detail: String(detail || '')
    });
    if (diagEvents.length > MAX_DIAG_EVENTS) {
      diagEvents.splice(0, diagEvents.length - MAX_DIAG_EVENTS);
    }
  }

  function setPlaybackState(next, detail) {
    if (playbackState === next && !detail) { return; }
    playbackState = next;
    logDiag('STATE', next + (detail ? (' · ' + detail) : ''));
    emit('state', { state: next, detail: detail || '', sessionId: loadTicket });
  }

  function clearAllTimers() {
    window.clearTimeout(timer);
    timer = null;
    window.clearTimeout(livePoll);
    livePoll = null;
    liveTicket = -1;
    window.clearTimeout(bufferTimer);
    bufferTimer = null;
    window.clearTimeout(retryTimer);
    retryTimer = null;
    window.clearTimeout(sustainedTimer);
    sustainedTimer = null;
  }

  function clearLivePoll() {
    window.clearTimeout(livePoll);
    livePoll = null;
    liveTicket = -1;
  }

  function clearTimer() {
    window.clearTimeout(timer);
    timer = null;
  }

  function clearBufferTimer() {
    window.clearTimeout(bufferTimer);
    bufferTimer = null;
  }

  function bufferedAheadSec() {
    try {
      if (!video || !video.buffered || !video.buffered.length) { return 0; }
      var ct = video.currentTime || 0;
      for (var i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= ct + 0.5 && video.buffered.end(i) >= ct) {
          return Math.max(0, Math.round((video.buffered.end(i) - ct) * 10) / 10);
        }
      }
      return Math.max(0, Math.round((video.buffered.end(video.buffered.length - 1) - ct) * 10) / 10);
    } catch (ignore) {
      return 0;
    }
  }

  function getDiagnostics() {
    var prof = activeProfile();
    return {
      state: playbackState,
      sessionId: loadTicket,
      profilePref: profilePref,
      profile: prof.id,
      loadTimeoutSec: Math.round(prof.loadTimeoutMs / 1000),
      bufferToleranceSec: Math.round(prof.bufferToleranceMs / 1000),
      maxSameSourceRetries: prof.maxSameSourceRetries,
      channel: current ? current.name : '',
      kind: current ? current.kind : '',
      lineIndex: line + 1,
      totalLines: current && current.urls ? current.urls.length : 0,
      url: activeUrl || (current && current.urls && current.urls[line]) || '',
      engine: playbackEngine,
      readyState: video ? video.readyState : 0,
      networkState: video ? video.networkState : 0,
      currentTime: video && isFinite(video.currentTime) ? Math.round(video.currentTime * 10) / 10 : 0,
      bufferedSec: bufferedAheadSec(),
      videoWidth: video ? (video.videoWidth || 0) : 0,
      videoHeight: video ? (video.videoHeight || 0) : 0,
      mediaErrorCode: lastMediaErrorCode,
      firstFrameMs: firstFrameMs,
      sameSourceRetryCount: sameSourceRetryCount,
      bufferingCount: bufferingCount,
      events: diagEvents.slice()
    };
  }

  function scheduleSustainedReset(sid) {
    window.clearTimeout(sustainedTimer);
    sustainedTimer = window.setTimeout(function () {
      if (sid !== loadTicket || playbackState !== 'PLAYING') { return; }
      if (sameSourceRetryCount > 0) {
        sameSourceRetryCount = 0;
        logDiag('SUSTAINED', 'retries reset after 20s stable playback');
      }
    }, 20000);
  }

  function markPlaybackProgress(sourceTag) {
    if (!current || resolving) { return; }
    var sid = loadTicket;
    var wasRec = wasRecovering || playbackState === 'BUFFERING' || playbackState === 'RECOVERING' || playbackState === 'SWITCHING_SOURCE';
    ready = true;
    autoplayBlocked = false;
    lastMediaErrorCode = 0;
    clearTimer();
    clearBufferTimer();
    window.clearTimeout(retryTimer);
    retryTimer = null;
    if (!firstFrameMs && sessionStartMs) {
      firstFrameMs = Date.now() - sessionStartMs;
    }
    lastProgressTime = video.currentTime || 0;
    lastProgressStamp = Date.now();
    if (playbackState !== 'PLAYING') {
      setPlaybackState('PLAYING', sourceTag || 'progress');
      scheduleSustainedReset(sid);
      if (wasRec) {
        wasRecovering = false;
        var isVodProg = current && current.kind === 'vod';
        emit('recovered', { message: isVodProg ? '视频播放已恢复' : '直播连接已恢复', item: current, line: line });
      }
    }
    monitorLive();
  }

  function enterBuffering(reasonTag) {
    if (!current || resolving || video.paused || document.hidden) { return; }
    if (playbackState === 'FAILED' || playbackState === 'STOPPED' || playbackState === 'RECOVERING' || playbackState === 'SWITCHING_SOURCE') { return; }
    var sid = loadTicket;
    var prof = activeProfile();
    bufferingCount++;
    if (playbackState !== 'BUFFERING') {
      setPlaybackState('BUFFERING', reasonTag);
      emit('buffering', { message: '正在缓冲…', reason: reasonTag, sessionId: sid });
    }
    if (bufferTimer !== null) { return; }
    var startTimePos = video.currentTime || 0;
    bufferTimer = window.setTimeout(function () {
      bufferTimer = null;
      if (sid !== loadTicket || !current || video.paused || document.hidden) { return; }
      // Never interrupt if playback actually progressed while timer was pending
      if (Math.abs((video.currentTime || 0) - startTimePos) >= 0.15 || (Date.now() - lastProgressStamp) < 4000) {
        markPlaybackProgress('buffer-self-healed');
        return;
      }
      attemptRecovery('持续缓冲超过 ' + Math.round(prof.bufferToleranceMs / 1000) + ' 秒', sid);
    }, prof.bufferToleranceMs);
  }

  // Progress-driven watchdog (uses actual currentTime progression only; never relies on buggy iOS 12 webkitDecodedFrameCount)
  function monitorLive() {
    if (!current || current.kind !== 'live' || resolving || document.hidden || video.paused || liveTicket === loadTicket) { return; }
    var sid = loadTicket;
    lastProgressTime = video.currentTime || 0;
    lastProgressStamp = Date.now();
    liveTicket = sid;

    function poll() {
      if (sid !== loadTicket || liveTicket !== sid) { return; }
      if (!current || video.paused || document.hidden || video.ended) { clearLivePoll(); return; }
      var now = Date.now();
      var curT = video.currentTime || 0;
      if (Math.abs(curT - lastProgressTime) >= 0.1) {
        lastProgressTime = curT;
        lastProgressStamp = now;
        if (playbackState === 'BUFFERING') {
          markPlaybackProgress('poll-progress');
        }
      } else {
        var prof = activeProfile();
        var stalledMs = now - lastProgressStamp;
        if (stalledMs >= 6000 && playbackState === 'PLAYING') {
          enterBuffering('progress-stalled-6s');
        }
        if (stalledMs >= prof.bufferToleranceMs) {
          clearLivePoll();
          attemptRecovery('直播画面约 ' + Math.round(prof.bufferToleranceMs / 1000) + ' 秒未推进', sid);
          return;
        }
      }
      livePoll = window.setTimeout(poll, 3000);
    }

    livePoll = window.setTimeout(poll, 3000);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      clearAllTimers();
    } else if (current && !video.paused && playbackState === 'PLAYING') {
      monitorLive();
    }
  });

  function sourceButtons() {
    var keep = $('keep-source');
    var cctv = $('cctv-official');
    if (keep) { keep.hidden = !(current && current.kind === 'live' && current.urls.length > 1); }
    if (cctv) { cctv.hidden = !(current && current.kind === 'live' && current.name === 'CCTV-2'); }
    emit('source');
  }

  var keepBtn = $('keep-source');
  if (keepBtn) {
    keepBtn.onclick = function () {
      if (!current || current.kind !== 'live') { return; }
      try {
        localStorage.setItem('tv-good-source:' + TV.key(current), current.urls[line]);
        say('已记住线路 ' + (line + 1) + '，下次选台优先播放');
      } catch (e) {
        say('本机未能保存首选线路');
      }
    };
  }

  function preferred(item) {
    try {
      return Math.max(0, item.urls.indexOf(localStorage.getItem('tv-good-source:' + TV.key(item))));
    } catch (ignore) {
      return 0;
    }
  }

  function updateVlcLinks(href) {
    var vlc = $('vlc');
    var pVlc = $('prompt-vlc-btn');
    if (vlc) { vlc.href = href; }
    if (pVlc) { pVlc.href = href; }
  }

  function releasePlayback() {
    clearAllTimers();
    record();
    if (current) { remember(); }
    cancelResolve();
    destroyHls();
    activeUrl = '';
    autoplayBlocked = false;
    wasRecovering = false;
    sameSourceRetryCount = 0;
    try { video.pause(); } catch (ignore) {}
    video.removeAttribute('src');
    try { video.load(); } catch (ignore) {}
    setPlaybackState('STOPPED', 'released');
    emit('released');
  }

  function stop() {
    releasePlayback();
    current = null;
    sourceButtons();
    if ($('now')) { $('now').textContent = '已停止播放'; }
    say('请选择节目');
    updateVlcLinks('#');
    setPlaybackState('IDLE', 'stopped');
    emit('stop');
  }

  function arm() {
    if (document.hidden || liveTicket === loadTicket || timer !== null || playbackState === 'PLAYING') { return; }
    var sid = loadTicket;
    var prof = activeProfile();
    timer = window.setTimeout(function () {
      timer = null;
      if (sid !== loadTicket || !current || playbackState === 'PLAYING') { return; }
      // Double-check actual playback progress before declaring startup timeout
      if (!video.paused && video.readyState >= 3 && (video.currentTime || 0) > 0.2) {
        markPlaybackProgress('startup-timer-verified-playing');
        return;
      }
      if (!video.paused) {
        attemptRecovery('起播等待超过 ' + Math.round(prof.loadTimeoutMs / 1000) + ' 秒', sid);
      } else {
        autoplayBlocked = true;
        setPlaybackState('PAUSED', 'autoplay-blocked');
        say('尚未开始播放，请轻点视频播放按钮，或重试 / 备用线路。');
        emit('autoplayBlocked');
      }
    }, prof.loadTimeoutMs);
  }

  function cancelResolve() {
    loadTicket++;
    resolving = false;
    if (resolveRequest) {
      resolveRequest.abort();
      resolveRequest = null;
    }
  }

  function load(isRecoveryReload) {
    triedLines[line] = true;
    autoplayBlocked = false;
    sourceButtons();
    clearAllTimers();
    remember();
    ready = false;
    cancelResolve();
    sessionStartMs = Date.now();
    firstFrameMs = 0;
    lastProgressTime = 0;
    lastProgressStamp = Date.now();
    if (!isRecoveryReload) {
      sameSourceRetryCount = 0;
      bufferingCount = 0;
      wasRecovering = false;
      setPlaybackState('LOADING', 'line ' + (line + 1));
    }
    try { video.pause(); } catch (ignore) {}
    var original = current.urls[line];
    var ticket = loadTicket;
    updateVlcLinks(TV.vlc(original));
    emit('loading', { item: current, line: line, isRecovery: !!isRecoveryReload });

    if (/^rtmp:/i.test(original)) {
      video.removeAttribute('src');
      video.load();
      autoplayBlocked = true;
      say('线路 ' + (line + 1) + ' / ' + current.urls.length + ' · 北邮 RTMP，请点「用 VLC 打开」');
      emit('autoplayBlocked');
      return;
    }

    function attemptVideoPlay() {
      var p;
      try {
        p = video.play();
        if (p && p.catch) {
          p.catch(function () {
            if (ticket !== loadTicket) { return; }
            clearTimer();
            autoplayBlocked = true;
            say('播放地址已就绪（' + playbackEngine + '），请点击开始播放；仍失败可切换线路或用 VLC。');
            emit('autoplayBlocked');
          });
        }
      } catch (e) {
        autoplayBlocked = true;
        say('请轻点视频内的播放按钮');
        emit('autoplayBlocked');
      }
    }

    function start(url) {
      if (ticket !== loadTicket || !current) { return; }
      resolving = false;
      destroyHls();
      activeUrl = url;
      updateVlcLinks(TV.vlc(url));

      // Platform-specific HLS strategy:
      // 1. iPad Safari & Mac Safari -> 100% native HTML5 HLS (never loads hls.js)
      // 2. Mac Chrome / Edge / Firefox -> lazy-load self-hosted hls.js via MSE
      if (isHlsUrl(url) && !supportsNativeHls() && typeof window.MediaSource !== 'undefined') {
        playbackEngine = 'hls.js (MSE)';
        say('线路 ' + (line + 1) + ' / ' + current.urls.length + ' · 正在加载 HLS 引擎…');
        ensureHlsJs(function (HlsLib) {
          if (ticket !== loadTicket || !current) { return; }
          if (HlsLib && HlsLib.isSupported && HlsLib.isSupported()) {
            try {
              hlsInstance = new HlsLib({
                enableWorker: true,
                lowLatencyMode: false,
                maxBufferLength: 20,
                maxMaxBufferLength: 40,
                manifestLoadingTimeOut: 12000,
                fragLoadingTimeOut: 15000
              });
              hlsInstance.on(HlsLib.Events.MANIFEST_PARSED, function () {
                if (ticket !== loadTicket) { return; }
                say('线路 ' + (line + 1) + ' / ' + current.urls.length + ' · hls.js 已就绪，正在起播…');
                attemptVideoPlay();
              });
              hlsInstance.on(HlsLib.Events.ERROR, function (ev, data) {
                if (ticket !== loadTicket || !data || !data.fatal) { return; }
                if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && !hlsRecovered) {
                  hlsRecovered = true;
                  try { hlsInstance.recoverMediaError(); return; } catch (ignore) {}
                }
                var detail = data.details || data.type || '未知错误';
                destroyHls();
                attemptRecovery('HLS 播放错误（' + detail + '）', ticket);
              });
              hlsInstance.loadSource(url);
              hlsInstance.attachMedia(video);
              arm();
              return;
            } catch (e) {
              destroyHls();
            }
          }
          playbackEngine = 'HTML5 原生';
          video.src = url;
          video.load();
          attemptVideoPlay();
          arm();
        });
        return;
      }

      playbackEngine = isHlsUrl(url) ? 'Safari 原生 HLS' : 'HTML5 原生';
      video.src = url;
      video.load();
      say('线路 ' + (line + 1) + ' / ' + current.urls.length + ' · 正在连接（' + playbackEngine + '）…');
      attemptVideoPlay();
      arm();
    }

    if (window.TVResolver && window.TVResolver.needs(original)) {
      resolving = true;
      video.removeAttribute('src');
      video.load();
      say('正在获取最新播放地址…');
      resolveRequest = window.TVResolver.resolve(original, function (error, url) {
        if (ticket !== loadTicket || !current) { return; }
        resolveRequest = null;
        resolving = false;
        if (error) { fallback(error); return; }
        start(url);
      });
    } else {
      start(original);
    }
  }

  function play(item, source) {
    if (!item) { return; }
    sameSourceRetryCount = 0;
    bufferingCount = 0;
    wasRecovering = false;
    triedLines = {};
    record();
    ready = false;
    current = item;
    line = typeof source === 'number' && source >= 0 && source < item.urls.length ? source : preferred(item);
    remember();
    if ($('now')) { $('now').textContent = item.name; }
    emit('play', { item: item, line: line });
    // Persistent Playback-Target Manager: if CAST is active, route directly to TV without local decoding!
    if (window.TVCast && window.TVCast.isActiveTarget && window.TVCast.isActiveTarget()) {
      releasePlayback();
      window.TVCast.routePlay(item, line);
      return;
    }
    load(false);
  }

  function nextAvailable() {
    var i, n;
    for (i = 1; i < current.urls.length; i++) {
      n = (line + i) % current.urls.length;
      if (!triedLines[n]) { return n; }
    }
    return -1;
  }

  // Bounded recovery priority:
  // 1. Same-source reconnect with backoff (3s -> 6s -> 12s on legacy; 2s -> 5s on modern)
  // 2. Authorized backup source switch only after same-source retries are exhausted
  // 3. Final FAILED state only after all retries and backup sources genuinely fail
  function attemptRecovery(reason, sid) {
    if (!current) { return; }
    if (typeof sid === 'number' && sid !== loadTicket) { return; }
    // Never interrupt genuinely progressing playback
    if (playbackState === 'PLAYING' && !video.paused && (Date.now() - lastProgressStamp) < 4000) {
      logDiag('IGNORE_RECOVERY', 'playback is progressing: ' + reason);
      return;
    }
    clearAllTimers();
    var prof = activeProfile();
    var activeSid = loadTicket;

    if (sameSourceRetryCount < prof.maxSameSourceRetries) {
      sameSourceRetryCount++;
      wasRecovering = true;
      var delay = prof.retryDelaysMs[Math.min(sameSourceRetryCount - 1, prof.retryDelaysMs.length - 1)] || 3000;
      var isVodRec = current && current.kind === 'vod';
      var prefixRec = isVodRec ? '正在恢复视频播放…' : '正在恢复直播连接…';
      var msg = '自动重连 ' + sameSourceRetryCount + '/' + prof.maxSameSourceRetries;
      setPlaybackState('RECOVERING', reason + ' -> ' + msg + ' (' + Math.round(delay / 1000) + 's)');
      say(prefixRec + ' ' + msg);
      emit('recovering', {
        message: prefixRec + '（' + msg + '）',
        attempt: sameSourceRetryCount,
        maxAttempts: prof.maxSameSourceRetries,
        reason: reason
      });
      retryTimer = window.setTimeout(function () {
        retryTimer = null;
        if (activeSid !== loadTicket || !current) { return; }
        load(true);
      }, delay);
      return;
    }

    fallback(reason);
  }

  function fallback(reason) {
    if (!current) { return; }
    clearAllTimers();
    var next = nextAvailable();
    if (next !== -1) {
      line = next;
      sameSourceRetryCount = 0;
      wasRecovering = true;
      var isVodSw = current && current.kind === 'vod';
      var swMsg = isVodSw ? ('正在切换播放源…（线路 ' + (line + 1) + '）') : ('正在尝试备用直播源…（线路 ' + (line + 1) + '）');
      setPlaybackState('SWITCHING_SOURCE', reason + ' -> line ' + (line + 1));
      emit('switchingSource', { message: swMsg, line: line, reason: reason });
      load(true);
      if (!/^rtmp:/i.test(current.urls[line])) {
        say(swMsg);
      }
    } else {
      try { video.pause(); } catch (ignore) {}
      autoplayBlocked = true;
      wasRecovering = false;
      setPlaybackState('FAILED', reason);
      if (current && current.kind === 'vod' && window.TVVodStore) {
        window.TVVodStore.recordPlaybackAttempt({
          seriesId: current.seriesId || '',
          title: current.seriesTitle || current.name || '',
          episodeName: current.episodeName || '',
          provider: current.sourceName || current.group || '',
          sourceKey: current.sourceKey || '',
          ok: false,
          errorCode: lastMediaErrorCode || 0,
          errorStage: 'LOCAL_PLAYBACK',
          reason: reason,
          device: 'local'
        });
        if (current.sourceKey || current.sourceName) {
          window.TVVodStore.reportSourceMetric(current.sourceKey || current.sourceName, current.seriesId || '', {
            ok: false,
            httpErrorCode: lastMediaErrorCode || 0
          });
        }
      }
      say(reason + '。已尝试全部自动恢复与备用源，可点击重试、换源或切换 VLC。');
      emit('exhausted', { reason: reason, diagnostics: getDiagnostics() });
    }
  }

  video.addEventListener('error', function () {
    if (current && !resolving && video.getAttribute('src')) {
      lastMediaErrorCode = (video.error && video.error.code) || 0;
      logDiag('MEDIA_ERROR', 'code=' + lastMediaErrorCode);
      // If native HLS errored on a desktop browser that supports MSE, retry once with hls.js
      if (!hlsInstance && isHlsUrl(activeUrl) && typeof window.MediaSource !== 'undefined') {
        var retryUrl = activeUrl;
        var ticket = loadTicket;
        video.removeAttribute('src');
        playbackEngine = 'hls.js (MSE)';
        ensureHlsJs(function (HlsLib) {
          if (ticket !== loadTicket || !current) { return; }
          if (HlsLib && HlsLib.isSupported && HlsLib.isSupported()) {
            try {
              var isVodHls = current && current.kind === 'vod';
              hlsInstance = new HlsLib({
                enableWorker: true,
                maxBufferLength: isVodHls ? 30 : 12,
                maxMaxBufferLength: isVodHls ? 60 : 24,
                maxBufferHole: 0.5
              });
              hlsInstance.on(HlsLib.Events.MANIFEST_PARSED, function () {
                if (ticket !== loadTicket) { return; }
                var pr = video.play();
                if (pr && pr.catch) { pr.catch(function () { autoplayBlocked = true; emit('autoplayBlocked'); }); }
              });
              hlsInstance.on(HlsLib.Events.ERROR, function (ev, data) {
                if (ticket !== loadTicket || !data || !data.fatal) { return; }
                destroyHls();
                attemptRecovery('HLS 播放错误（' + (data.details || data.type || '错误') + '）', ticket);
              });
              hlsInstance.loadSource(retryUrl);
              hlsInstance.attachMedia(video);
              return;
            } catch (ignore) { destroyHls(); }
          }
          attemptRecovery('媒体解码错误（code ' + lastMediaErrorCode + '）', ticket);
        });
        return;
      }
      attemptRecovery('媒体加载错误（code ' + lastMediaErrorCode + '）', loadTicket);
    }
  });

  video.addEventListener('playing', function () {
    if (!current || resolving) { return; }
    markPlaybackProgress('playing');
    say('正在播放 · 线路 ' + (line + 1));
    record();
    emit('playing', { item: current, line: line });
  });

  video.addEventListener('canplay', function () {
    if (!current || resolving) { return; }
    logDiag('CANPLAY', 'readyState=' + video.readyState);
    if (!video.paused) { clearTimer(); }
  });

  video.addEventListener('loadeddata', function () {
    if (!current || resolving) { return; }
    logDiag('LOADEDDATA', 'readyState=' + video.readyState);
  });

  video.addEventListener('waiting', function () {
    enterBuffering('waiting');
  });

  video.addEventListener('stalled', function () {
    enterBuffering('stalled');
  });

  video.addEventListener('suspend', function () {
    if (current && !resolving) {
      logDiag('SUSPEND', 'networkState=' + video.networkState);
    }
  });

  video.addEventListener('pause', function () {
    if (video.paused) {
      clearAllTimers();
      if (current && playbackState !== 'FAILED' && playbackState !== 'STOPPED' && playbackState !== 'RECOVERING') {
        setPlaybackState('PAUSED', 'user-or-system-pause');
      }
    }
    record();
    emit('pause');
  });

  video.addEventListener('loadedmetadata', function () {
    if (!current || resolving) { return; }
    ready = true;
    logDiag('METADATA', (video.videoWidth || 0) + 'x' + (video.videoHeight || 0));
    if (current && current.kind === 'vod') {
      var h = historyItem(TV.key(current));
      if (h && h.time > 5 && isFinite(video.duration) && h.time < video.duration - 5) {
        try { video.currentTime = h.time; } catch (e) {}
      }
    }
    emit('metadata');
  });

  video.addEventListener('timeupdate', function () {
    if (!current || resolving || video.paused) { return; }
    var curT = video.currentTime || 0;
    if (Math.abs(curT - lastProgressTime) >= 0.1 || playbackState === 'LOADING' || playbackState === 'BUFFERING' || playbackState === 'RECOVERING') {
      markPlaybackProgress('timeupdate');
    }
    if (Date.now() - stamp > 10000) {
      stamp = Date.now();
      record();
    }
  });

  video.addEventListener('ended', function () {
    clearAllTimers();
    if (current && current.kind === 'vod') {
      var h = historyItem(TV.key(current));
      if (h) { h.time = 0; save(); }
      setPlaybackState('STOPPED', 'vod-ended');
      emit('ended');
    } else if (current && current.kind === 'live') {
      // Live HLS stream unexpectedly ended -> recover seamlessly
      attemptRecovery('直播流意外结束', loadTicket);
    }
  });

  $('retry').onclick = function () {
    sameSourceRetryCount = 0;
    triedLines = {};
    if (current) {
      record();
      load(false);
    } else {
      say('先从片库选择节目');
    }
  };

  $('next').onclick = function () {
    sameSourceRetryCount = 0;
    triedLines = {};
    if (current) {
      record();
      line = (line + 1) % current.urls.length;
      if (window.TVCast && window.TVCast.isActiveTarget && window.TVCast.isActiveTarget()) {
        window.TVCast.routePlay(current, line);
        return;
      }
      load(false);
    }
  };

  $('stop').onclick = stop;

  $('full').onclick = function () {
    try {
      if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      } else if (video.requestFullscreen) {
        video.requestFullscreen();
      } else {
        say('请使用视频控件中的全屏按钮');
      }
    } catch (e) {
      say('开始播放后再进入全屏');
    }
  };

  function handleVlcClick(e) {
    if (!current) {
      e.preventDefault();
      say('先选择一个节目');
      return;
    }
    record();
    video.pause();
    say('正在请求 VLC。若未打开，请在 VLC 中手动粘贴该节目地址；网页不能检测是否安装。');
  }

  $('vlc').onclick = handleVlcClick;
  if ($('prompt-vlc-btn')) { $('prompt-vlc-btn').onclick = handleVlcClick; }

  $('manage').onclick = function () {
    if (window.TVUI && window.TVUI.showView) {
      window.TVUI.showView('settings');
    } else {
      $('settings').hidden = !$('settings').hidden;
      if (!$('settings').hidden) { $('settings').scrollIntoView(); }
    }
  };

  function setTab(nextTab) {
    tab = nextTab;
    limit = 60;
    if ($('group')) { $('group').value = ''; }
    var tabs = document.querySelectorAll('[data-tab]');
    Array.prototype.forEach.call(tabs, function (n) {
      n.setAttribute('aria-pressed', String(n.getAttribute('data-tab') === nextTab));
    });
    render();
  }

  var tabs = document.querySelectorAll('[data-tab]');
  Array.prototype.forEach.call(tabs, function (b) {
    b.onclick = function () {
      var targetTab = b.getAttribute('data-tab');
      setTab(targetTab);
    };
  });

  $('search').oninput = function () { limit = 60; render(); };
  $('group').onchange = function () { limit = 60; render(); };
  $('more').onclick = function () { limit += 60; render(); };

  $('manual').onsubmit = function (e) {
    e.preventDefault();
    var lines = $('urls').value.split(/\r?\n/).filter(function (v) { return v.replace(/\s/g, '') !== ''; });
    var n = {
      name: $('name').value.replace(/^\s+|\s+$/g, ''),
      kind: $('kind').value,
      group: $('category').value,
      urls: lines
    };
    if (!n.name || !lines.length || lines.some(function (v) { return !TV.url(v); })) {
      notice('请填写名称和完整 HTTP(S) 地址，每行一条。');
      return;
    }
    try {
      state.items = TV.merge(state.items, [n]);
      save();
      render();
      notice('节目已保存。');
    } catch (err) {
      notice(err.message);
    }
  };

  function ingest(text, isJSON) {
    try {
      if (text.length > 2097152) { throw Error('文件超过 2 MB'); }
      if (isJSON) {
        var imported = JSON.parse(text);
        var d = normalize(imported);
        state.items = TV.merge(state.items, d.items, imported.catalog_type === 'ipad-reviewed' ? 4 : 20);
        state.favorites = state.favorites.concat(d.favorites).filter(function (k, i, a) { return a.indexOf(k) === i; });
        d.history.forEach(function (h) {
          var old = historyItem(h.key);
          if (!old) { state.history.push(h); }
          else if (h.date > old.date) { old.time = h.time; old.date = h.date; }
        });
        state.history.sort(function (a, b) { return b.date - a.date; });
        state.history = state.history.slice(0, 100);
      } else {
        state.items = TV.merge(state.items, TV.m3u(text, $('importKind').value));
      }
      save();
      render();
      notice('导入完成，共 ' + state.items.length + ' 个节目。');
    } catch (e) {
      notice('导入失败：' + e.message);
    }
  }

  $('paste').onclick = function () { ingest($('playlist').value, false); };

  $('file').onchange = function () {
    var file = this.files[0];
    if (!file) { return; }
    if (file.size > 2097152) { notice('文件超过 2 MB'); return; }
    var r = new FileReader();
    r.onload = function () { ingest(String(r.result), /\.json$/i.test(file.name)); };
    r.onerror = function () { notice('文件读取失败'); };
    r.readAsText(file, 'UTF-8');
    this.value = '';
  };

  $('fetch').onclick = function () {
    if (busy) { return; }
    var u = TV.url($('remote').value);
    if (!u) { notice('请输入完整 HTTP(S) 地址'); return; }
    busy = true;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', u, true);
    xhr.timeout = 15000;
    xhr.onload = function () {
      busy = false;
      if (xhr.status >= 200 && xhr.status < 300) {
        ingest(xhr.responseText, false);
      } else {
        notice('下载失败：HTTP ' + xhr.status);
      }
    };
    xhr.onerror = xhr.ontimeout = function () {
      busy = false;
      notice('下载失败：可能是网络、跨域或 HTTPS/HTTP 限制。可先下载文件，再导入。');
    };
    xhr.onprogress = function (e) {
      if (e.loaded > 2097152) {
        xhr.abort();
        busy = false;
        notice('列表超过 2 MB，已停止下载');
      }
    };
    xhr.send();
    notice('正在下载列表…');
  };

  function applyFamilyOrder(c) {
    var ranks = {};
    c.items.forEach(function (x) { ranks[TV.key(x)] = x; });
    var builtin = [], personal = [];
    state.items.forEach(function (x) {
      var match = ranks[TV.key(x)];
      if (match) {
        x.channelNumber = match.channelNumber;
        x.group = match.group;
        builtin.push(x);
      } else {
        personal.push(x);
      }
    });
    builtin.sort(function (a, b) { return a.channelNumber - b.channelNumber; });
    var used = {};
    var highest = Math.max.apply(null, c.items.map(function (x) { return x.channelNumber; }));
    var next = highest + 1;
    personal.forEach(function (x) { if (x.kind === 'live' && x.channelNumber >= next) { used[x.channelNumber] = true; } });
    personal.forEach(function (x) { if (x.kind === 'live' && x.channelNumber <= highest) { while (used[next]) { next++; } x.channelNumber = next++; } });
    state.items = builtin.concat(personal);
  }

  function applyCatalog(force) {
    var c = window.HOME_TV_CATALOG;
    if (!c || !Array.isArray(c.items)) {
      if (force) { notice('频道配置未加载，请刷新页面；如仍失败，重新上传完整应用文件。'); }
      return;
    }
    if (!force && state.catalogVersion === c.version) { return; }
    try {
      if (c.retiredNames) {
        state.items = state.items.filter(function (x) { return x.kind !== 'live' || c.retiredNames.indexOf(x.name) < 0; });
        state.favorites = state.favorites.filter(function (k) { return k.indexOf('live:') !== 0 || c.retiredNames.indexOf(k.slice(5)) < 0; });
        state.history = state.history.filter(function (h) { return h.key.indexOf('live:') !== 0 || c.retiredNames.indexOf(h.key.slice(5)) < 0; });
      }
      if (c.version && c.version.indexOf('family-74-restored') === 0) {
        var reportItems = {};
        var removedKeys = [];
        c.items.forEach(function (x) { reportItems[TV.key(x)] = x; });
        state.items = state.items.filter(function (x) {
          if (x.kind !== 'live') { return true; }
          var updated = reportItems[TV.key(x)];
          var removed = (c.removedLines && c.removedLines[x.name]) || [];
          x.urls = x.urls.filter(function (u) { return removed.indexOf(u) < 0; });
          if (updated) {
            x.urls = updated.urls.concat(x.urls.filter(function (u) { return updated.urls.indexOf(u) < 0; }));
          }
          if (x.note === '北邮 RTMP 线路请用 VLC 播放') { x.note = ''; }
          if (!x.urls.length) { removedKeys.push(TV.key(x)); return false; }
          return true;
        });
        state.favorites = state.favorites.filter(function (k) { return removedKeys.indexOf(k) < 0; });
        state.history = state.history.filter(function (h) { return removedKeys.indexOf(h.key) < 0; });
        if (!state.catalogVersion || force) { state.items = TV.merge(state.items, c.items); }
      } else if (force || !state.catalogVersion || !c.retiredNames) {
        state.items = TV.merge(state.items, c.items);
      }
      if (c.version === 'family-order-2' && state.catalogVersion !== c.version) { applyFamilyOrder(c); }
      state.catalogVersion = c.version;
      save();
      render();
      notice('内置频道已更新，共 ' + c.items.length + ' 个。原有收藏和历史已保留；新增频道请在 iPad 上试播。');
    } catch (e) {
      notice('内置频道更新失败：' + e.message);
    }
  }

  $('loadTest').onclick = function () {
    if (window.TVUpdater && window.TVUpdater.clearDeletedList) {
      window.TVUpdater.clearDeletedList();
    }
    applyCatalog(true);
  };

  function mergeRemoteCatalog(remoteData, opts) {
    var options = opts || {};
    var deletedKeys = Array.isArray(options.deletedKeys) ? options.deletedKeys : [];
    var customNumbers = options.customNumbers || {};
    var removedLines = remoteData.removedLines || {};
    var cleanedRemote = [];
    var remoteByKey = {};
    var i, item, k;

    for (i = 0; i < remoteData.items.length; i++) {
      item = TV.clean(remoteData.items[i]);
      if (!item) { continue; }
      k = TV.key(item);
      if (deletedKeys.indexOf(k) >= 0) { continue; }
      if (customNumbers[k]) { item.channelNumber = customNumbers[k]; }
      cleanedRemote.push(item);
      remoteByKey[k] = item;
    }

    if (!cleanedRemote.length) {
      throw Error('没有可合并的有效频道');
    }

    // Update existing items non-destructively (keep personal channels, custom numbers, favorites, history)
    var existingByKey = {};
    state.items.forEach(function (x) {
      var xk = TV.key(x);
      var updated = remoteByKey[xk];
      var removed = removedLines[x.name] || [];
      if (x.kind === 'live' && removed.length) {
        x.urls = x.urls.filter(function (u) { return removed.indexOf(u) < 0; });
      }
      if (updated) {
        x.urls = updated.urls.concat(x.urls.filter(function (u) { return updated.urls.indexOf(u) < 0; })).slice(0, 20);
        x.group = updated.group || x.group;
        if (updated.note) { x.note = updated.note; }
        if (customNumbers[xk]) {
          x.channelNumber = customNumbers[xk];
        } else if (!x.channelNumber && updated.channelNumber) {
          x.channelNumber = updated.channelNumber;
        }
      }
      existingByKey[xk] = true;
    });

    // Append new remote channels not previously present and not user-deleted
    cleanedRemote.forEach(function (rItem) {
      var rk = TV.key(rItem);
      if (!existingByKey[rk]) {
        if (state.items.length < 2000) {
          state.items.push(rItem);
        }
      }
    });

    // Re-apply custom channel numbers safely
    Object.keys(customNumbers).forEach(function (ck) {
      var desired = customNumbers[ck];
      state.items.forEach(function (x) {
        if (TV.key(x) === ck && x.kind === 'live') {
          x.channelNumber = desired;
        }
      });
    });

    state.catalogVersion = String(remoteData.version || state.catalogVersion || 'family-74-v2.0');
    save();
    render();
    return { total: state.items.length, version: state.catalogVersion };
  }

  function restoreSnapshot(snap) {
    if (!snap || !Array.isArray(snap.items)) { return; }
    state.items = TV.merge([], snap.items);
    if (snap.version) { state.catalogVersion = String(snap.version); }
    save();
    render();
  }

  $('export').onclick = function () {
    record();
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    var u = URL.createObjectURL(blob);
    var a = el('a', '打开备份文件');
    a.href = u;
    a.download = 'home-tv-backup.json';
    a.target = '_blank';
    notice('轻点下方保存备份；iOS 12 若打开文本，请用分享 → 存储到“文件”。');
    $('notice').appendChild(document.createElement('br'));
    $('notice').appendChild(a);
  };

  function clearHistoryAction() {
    if (window.confirm('清空观看历史？')) {
      state.history = [];
      save();
      render();
    }
  }

  $('clearHistory').onclick = clearHistoryAction;
  if ($('lib-clear-history')) { $('lib-clear-history').onclick = clearHistoryAction; }

  window.addEventListener('pagehide', record);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { record(); }
  });

  applyCatalog(false);
  save();
  render();

  function remember() {
    if (!current || current.ephemeral) { return; }
    try {
      localStorage.setItem('tv-last', JSON.stringify({ key: TV.key(current), url: current.urls[line] }));
    } catch (ignore) {}
  }

  window.TVPlayer = {
    items: function () { return state.items; },
    favorites: function () { return state.favorites; },
    history: function () { return state.history; },
    current: function () { return current; },
    currentUrl: function () { return activeUrl || (current && current.urls && current.urls[line]) || ''; },
    engine: function () { return playbackEngine; },
    copyText: copyText,
    line: function () { return line; },
    catalogVersion: function () { return state.catalogVersion || 'family-74-v2.0'; },
    play: play,
    stop: stop,
    releasePlayback: releasePlayback,
    save: save,
    render: render,
    mergeRemoteCatalog: mergeRemoteCatalog,
    restoreSnapshot: restoreSnapshot,
    setTab: setTab,
    getTab: function () { return tab; },
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    isAutoplayBlocked: function () { return autoplayBlocked; },
    playbackState: function () { return playbackState; },
    profile: function () { return activeProfile(); },
    profilePref: function () { return profilePref; },
    setProfile: setPlaybackProfile,
    diagnostics: getDiagnostics,
    onStateChange: function (fn) {
      if (typeof fn === 'function' && listeners.indexOf(fn) < 0) {
        listeners.push(fn);
      }
    },
    addMovie: function (item) {
      if (!item || item.ephemeral) { return item || null; }
      var copy = {};
      Object.keys(item).forEach(function (k) { copy[k] = item[k]; });
      copy.userImported = true;
      state.items = TV.merge(state.items, [copy]);
      save();
      render();
      return state.items.filter(function (x) { return TV.key(x) === TV.key(copy); })[0];
    }
  };

  try {
    var last = JSON.parse(localStorage.getItem('tv-last'));
    if (last) {
      current = state.items.filter(function (x) { return TV.key(x) === last.key; })[0] || null;
      if (current) {
        line = Math.max(0, current.urls.indexOf(last.url));
        if ($('now')) { $('now').textContent = current.name; }
        say('上次观看 · 点击播放 / 重试继续');
        updateVlcLinks(TV.vlc(current.urls[line]));
      }
    }
  } catch (ignore) {}

  sourceButtons();
}());
