/* Home TV 4.0 | Dedicated VOD Playback Experience (Episodes, Seek, Auto-Next, Multi-Source, Progress) | ES5 */
(function (w, d) {
  'use strict';

  var PROGRESS_KEY = 'home-tv-vod-progress-v1';
  var AUTONEXT_KEY = 'home-tv-vod-autonext';
  var EP_PAGE_SIZE = 24;
  var SPEEDS = [1, 1.25, 1.5, 2, 0.75];

  var v = d.getElementById('video');
  var p = w.TVPlayer;
  var adapter = w.LibreTVAdapter;

  var session = null; // { title, seriesKey, vodId, sourceKey, sourceName, episodes, currentIndex, matches, baseMeta, poster }
  var epPage = 0;
  var speedIdx = 0;
  var pendingResumeSec = 0;
  var seeking = false;
  var hideTimer = null;
  var saveTimer = null;
  var nextTimer = null;
  var nextRemaining = 0;
  var autoNextSec = 5;

  function el(id) { return d.getElementById(id); }

  function loadAutoNextSetting() {
    try {
      var raw = w.localStorage.getItem(AUTONEXT_KEY);
      if (raw !== null) {
        var n = parseInt(raw, 10);
        if (n === 0 || n === 5 || n === 10) { autoNextSec = n; }
      }
    } catch (ignore) {}
  }

  function saveAutoNextSetting(sec) {
    var n = parseInt(sec, 10);
    if (n !== 0 && n !== 5 && n !== 10) { n = 5; }
    autoNextSec = n;
    try { w.localStorage.setItem(AUTONEXT_KEY, String(autoNextSec)); } catch (ignore) {}
    if (el('ui-vod-autonext')) { el('ui-vod-autonext').value = String(autoNextSec); }
  }

  loadAutoNextSetting();

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) { return '00:00'; }
    var total = Math.floor(sec);
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var mm = m < 10 ? '0' + m : String(m);
    var ss = s < 10 ? '0' + s : String(s);
    return h > 0 ? (h + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }

  function seriesKeyFor(title) {
    return 'vod:' + String(title || '').replace(/\s+/g, '').toLowerCase();
  }

  // ---------------- Watch History & Progress Store ----------------

  function loadAllProgress() {
    try {
      var parsed = JSON.parse(w.localStorage.getItem(PROGRESS_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (ignore) {
      return {};
    }
  }

  function saveAllProgress(map) {
    try {
      // Keep at most 60 recent series/movies
      var keys = Object.keys(map);
      if (keys.length > 60) {
        keys.sort(function (a, b) { return (map[b].updatedAt || 0) - (map[a].updatedAt || 0); });
        var trimmed = {};
        keys.slice(0, 60).forEach(function (k) { trimmed[k] = map[k]; });
        map = trimmed;
      }
      w.localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    } catch (ignore) {}
  }

  function getProgress(title) {
    if (!title) { return null; }
    var all = loadAllProgress();
    return all[seriesKeyFor(title)] || null;
  }

  function saveCurrentProgress(markCompleted) {
    if (!session || !v) { return; }
    var all = loadAllProgress();
    var key = session.seriesKey;
    var prev = all[key] || { watched: {} };
    var watched = prev.watched && typeof prev.watched === 'object' ? prev.watched : {};
    var idx = session.currentIndex;
    var ep = session.episodes[idx];
    var curTime = isFinite(v.currentTime) ? Math.floor(v.currentTime) : (prev.time || 0);
    var dur = isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : (prev.duration || 0);
    var completed = !!markCompleted || (dur > 60 && curTime >= dur - 20);
    if (curTime > 15 || completed) {
      watched[String(idx)] = true;
    }

    all[key] = {
      seriesKey: key,
      title: session.title,
      vodId: session.vodId || '',
      sourceKey: session.sourceKey || '',
      sourceName: session.sourceName || '',
      poster: session.poster || '',
      episodeIndex: idx,
      episodeName: ep ? ep.name : ('第 ' + (idx + 1) + ' 集'),
      totalEpisodes: session.episodes.length,
      time: completed ? 0 : curTime,
      duration: dur,
      watched: watched,
      completed: completed,
      updatedAt: Date.now()
    };
    saveAllProgress(all);
  }

  function getContinueList() {
    var all = loadAllProgress();
    return Object.keys(all).map(function (k) { return all[k]; }).sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  // ---------------- Dedicated VOD Overlay UI ----------------

  function isActive() {
    return !!(session && d.body.classList.contains('tv-mode') && d.body.classList.contains('vod-playing'));
  }

  function cancelAutoNext() {
    if (nextTimer) { w.clearInterval(nextTimer); nextTimer = null; }
    nextRemaining = 0;
    if (el('vod-next-banner')) { el('vod-next-banner').hidden = true; }
  }

  function clearHideTimer() {
    if (hideTimer) { w.clearTimeout(hideTimer); hideTimer = null; }
  }

  function resetHideTimer() {
    clearHideTimer();
    if (!isActive()) { return; }
    var epOpen = el('vod-ep-drawer') && !el('vod-ep-drawer').hidden;
    var srcOpen = el('vod-src-drawer') && !el('vod-src-drawer').hidden;
    var delay = (epOpen || srcOpen) ? 14000 : 6000;
    hideTimer = w.setTimeout(function () {
      if (isActive() && !v.paused && !seeking) {
        hideOverlay();
      }
    }, delay);
  }

  function hideOverlay() {
    clearHideTimer();
    if (el('vod-overlay')) { el('vod-overlay').hidden = true; }
    if (el('vod-ep-drawer')) { el('vod-ep-drawer').hidden = true; }
    if (el('vod-src-drawer')) { el('vod-src-drawer').hidden = true; }
  }

  function wakeOverlay() {
    if (!isActive()) { return; }
    syncVodHud();
    if (el('vod-overlay')) { el('vod-overlay').hidden = false; }
    resetHideTimer();
  }

  function updateClock() {
    if (!el('vod-clock')) { return; }
    var now = new Date();
    var h = now.getHours();
    var m = now.getMinutes();
    el('vod-clock').textContent = (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function resolutionText() {
    if (!v || !v.videoWidth || !v.videoHeight) { return ''; }
    var h = v.videoHeight;
    if (h >= 2160) { return '4K'; }
    if (h >= 1080) { return '1080p'; }
    if (h >= 720) { return '720p'; }
    return h + 'p';
  }

  function syncVodHud() {
    if (!session) { return; }
    var idx = session.currentIndex;
    var total = session.episodes.length;
    var ep = session.episodes[idx];
    if (el('vod-title')) { el('vod-title').textContent = session.title; }
    if (el('vod-ep-label')) {
      el('vod-ep-label').textContent = (ep ? ep.name : ('第 ' + (idx + 1) + ' 集')) + ' · 共 ' + total + ' 集';
    }
    if (el('vod-src-badge')) {
      el('vod-src-badge').textContent = session.sourceName || '直连源';
    }
    var res = resolutionText();
    if (el('vod-res-badge')) {
      el('vod-res-badge').textContent = res;
      el('vod-res-badge').hidden = !res;
    }
    if (el('vod-prev-ep')) { el('vod-prev-ep').disabled = idx <= 0; }
    if (el('vod-next-ep')) { el('vod-next-ep').disabled = idx >= total - 1; }
    if (el('vod-ep-btn')) { el('vod-ep-btn').textContent = '选集 (' + (idx + 1) + '/' + total + ')'; }
    if (el('vod-src-btn')) {
      var matchCount = session.matches ? session.matches.length : 0;
      el('vod-src-btn').hidden = matchCount <= 1;
      el('vod-src-btn').textContent = '换源 (' + matchCount + ')';
    }
    if (el('vod-play-pause')) {
      el('vod-play-pause').textContent = (v && !v.paused) ? '暂停' : '播放';
    }
    if (el('vod-speed-btn')) {
      el('vod-speed-btn').textContent = SPEEDS[speedIdx] + 'x';
    }
    if (el('vod-mute-btn') && v) {
      el('vod-mute-btn').textContent = v.muted ? '取消静音' : '静音';
    }
    if (el('vod-vlc-btn') && ep) {
      el('vod-vlc-btn').href = w.TV ? w.TV.vlc(ep.url) : '#';
    }
    syncTimeline();
    updateClock();
  }

  function syncTimeline() {
    if (!v || seeking) { return; }
    var cur = isFinite(v.currentTime) ? v.currentTime : 0;
    var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    if (el('vod-time-cur')) { el('vod-time-cur').textContent = formatTime(cur); }
    if (el('vod-time-total')) { el('vod-time-total').textContent = dur > 0 ? formatTime(dur) : '--:--'; }
    var bar = el('vod-seek');
    if (bar) {
      if (dur > 0) {
        bar.max = String(Math.floor(dur));
        bar.value = String(Math.floor(cur));
        bar.disabled = false;
      } else {
        bar.max = '100';
        bar.value = '0';
        bar.disabled = true;
      }
    }
  }

  function showVodToast(text) {
    var box = el('tv-message');
    if (!box) { return; }
    box.textContent = text;
    box.hidden = false;
    w.setTimeout(function () { box.hidden = true; }, 2600);
  }

  // ---------------- Episode Selection Drawer (Paginated, Video Keeps Playing) ----------------

  function renderEpisodeDrawer() {
    if (!session) { return; }
    var grid = el('vod-ep-grid');
    var pager = el('vod-ep-pages');
    if (!grid || !pager) { return; }

    var total = session.episodes.length;
    var totalPages = Math.max(1, Math.ceil(total / EP_PAGE_SIZE));
    if (epPage >= totalPages) { epPage = totalPages - 1; }
    if (epPage < 0) { epPage = 0; }

    pager.textContent = '';
    if (totalPages > 1) {
      pager.hidden = false;
      var i;
      for (i = 0; i < totalPages; i++) {
        (function (pg) {
          var start = pg * EP_PAGE_SIZE + 1;
          var end = Math.min(total, (pg + 1) * EP_PAGE_SIZE);
          var btn = d.createElement('button');
          btn.type = 'button';
          btn.className = 'glass-chip' + (pg === epPage ? ' is-selected-chip' : '');
          btn.textContent = start + '-' + end;
          btn.onclick = function () {
            epPage = pg;
            renderEpisodeDrawer();
            resetHideTimer();
          };
          pager.appendChild(btn);
        }(i));
      }
    } else {
      pager.hidden = true;
    }

    var prog = getProgress(session.title);
    var watchedMap = (prog && prog.watched) || {};
    grid.textContent = '';

    var sliceStart = epPage * EP_PAGE_SIZE;
    var sliceEnd = Math.min(total, sliceStart + EP_PAGE_SIZE);
    var j;
    for (j = sliceStart; j < sliceEnd; j++) {
      (function (idx) {
        var ep = session.episodes[idx];
        var b = d.createElement('button');
        b.type = 'button';
        var isCurrent = idx === session.currentIndex;
        var isWatched = !!watchedMap[String(idx)];
        b.className = 'vod-ep-item' + (isCurrent ? ' is-playing' : '') + (isWatched && !isCurrent ? ' is-watched' : '');
        b.textContent = ep.name + (isCurrent ? ' · 播放中' : (isWatched ? ' ✓' : ''));
        b.onclick = function () {
          closeDrawers();
          playEpisode(idx, false);
        };
        grid.appendChild(b);
      }(j));
    }
  }

  function closeDrawers() {
    if (el('vod-ep-drawer')) { el('vod-ep-drawer').hidden = true; }
    if (el('vod-src-drawer')) { el('vod-src-drawer').hidden = true; }
  }

  function toggleEpisodeDrawer() {
    if (!isActive()) { return; }
    wakeOverlay();
    var drawer = el('vod-ep-drawer');
    if (!drawer) { return; }
    var willOpen = drawer.hidden;
    closeDrawers();
    if (willOpen) {
      epPage = Math.floor(session.currentIndex / EP_PAGE_SIZE);
      renderEpisodeDrawer();
      drawer.hidden = false;
      var activeBtn = drawer.querySelector('.vod-ep-item.is-playing') || drawer.querySelector('button');
      if (activeBtn) { try { activeBtn.focus(); } catch (ignore) {} }
    }
    resetHideTimer();
  }

  // ---------------- Source Switching Drawer (Preserves & Matches Episode Index) ----------------

  function renderSourceDrawer() {
    if (!session) { return; }
    var list = el('vod-src-list');
    if (!list) { return; }
    list.textContent = '';
    var matches = session.matches || [];
    matches.forEach(function (m) {
      var b = d.createElement('button');
      b.type = 'button';
      var active = m.sourceKey === session.sourceKey && String(m.vodId) === String(session.vodId);
      b.className = 'vod-src-item' + (active ? ' is-playing' : '');
      b.textContent = (m.sourceName || '片源') + (m.remarks ? (' · ' + m.remarks) : '') + (active ? '（当前）' : '');
      b.onclick = function () {
        if (active) { closeDrawers(); return; }
        switchSource(m);
      };
      list.appendChild(b);
    });
  }

  function switchSource(matchItem) {
    if (!session || !adapter) { return; }
    saveCurrentProgress(false);
    var targetEpIndex = session.currentIndex;
    showVodToast('正在切换至「' + (matchItem.sourceName || '备用源') + '」…');
    closeDrawers();

    adapter.getDetail(matchItem, function (err, detail) {
      if (err || !detail || !detail.episodes || !detail.episodes.length) {
        showVodToast('切换片源失败：' + (err || '该源暂无可播剧集'));
        return;
      }
      session.vodId = matchItem.vodId;
      session.sourceKey = matchItem.sourceKey || '';
      session.sourceName = detail.sourceName || matchItem.sourceName || '';
      session.episodes = detail.episodes;
      // Match episode index safely (never assume episode counts are identical across sources)
      var matchedIdx = Math.min(targetEpIndex, detail.episodes.length - 1);
      if (matchedIdx < 0) { matchedIdx = 0; }
      playEpisode(matchedIdx, false);
      showVodToast('已切换至 ' + session.sourceName + ' · ' + detail.episodes[matchedIdx].name);
    });
  }

  function toggleSourceDrawer() {
    if (!isActive() || !session.matches || session.matches.length <= 1) { return; }
    wakeOverlay();
    var drawer = el('vod-src-drawer');
    if (!drawer) { return; }
    var willOpen = drawer.hidden;
    closeDrawers();
    if (willOpen) {
      renderSourceDrawer();
      drawer.hidden = false;
      var btn = drawer.querySelector('button');
      if (btn) { try { btn.focus(); } catch (ignore) {} }
    }
    resetHideTimer();
  }

  // ---------------- Core Playback & Auto-Next ----------------

  function playEpisode(index, isOneBased) {
    if (!session || !session.episodes || !session.episodes.length) { return false; }
    cancelAutoNext();
    var idx = isOneBased ? (Number(index) - 1) : Number(index);
    if (!isFinite(idx) || idx < 0 || idx >= session.episodes.length) {
      showVodToast('未找到第 ' + (isOneBased ? index : (idx + 1)) + ' 集（共 ' + session.episodes.length + ' 集）');
      return false;
    }

    if (session.currentIndex !== idx) {
      saveCurrentProgress(false);
    }

    session.currentIndex = idx;
    var ep = session.episodes[idx];
    var playUrl = adapter ? adapter.playbackUrl(ep.url) : ep.url;

    // Check saved resume position for this exact episode
    var prog = getProgress(session.title);
    if (prog && prog.episodeIndex === idx && prog.time > 5 && !prog.completed) {
      pendingResumeSec = prog.time;
    } else {
      pendingResumeSec = 0;
    }

    // Release previous playback cleanly before loading next episode
    if (p && p.releasePlayback) { p.releasePlayback(); }

    var epLabel = session.title + (session.episodes.length > 1 ? (' · ' + ep.name) : '');
    var vodItem = p && p.addMovie ? p.addMovie({
      name: epLabel,
      kind: 'vod',
      group: session.sourceName || '在线影视',
      urls: [playUrl]
    }) : null;

    if (vodItem && p) {
      d.body.classList.add('vod-playing');
      p.play(vodItem, 0);
      if (w.TVControl && w.TVControl.enterMode) {
        w.TVControl.enterMode('clean');
      }
      // Hide Live TV overlays strictly when in VOD mode
      if (el('tv-overlay')) { el('tv-overlay').hidden = true; }
      if (el('tv-menu')) { el('tv-menu').hidden = true; }
      if (el('tv-fab-channels')) { el('tv-fab-channels').hidden = true; }
      syncVodHud();
      wakeOverlay();
      saveCurrentProgress(false);
      startProgressSaver();
      return true;
    }
    return false;
  }

  function startProgressSaver() {
    if (saveTimer) { w.clearInterval(saveTimer); }
    saveTimer = w.setInterval(function () {
      if (isActive() && v && !v.paused) {
        saveCurrentProgress(false);
      }
    }, 8000);
  }

  function stopProgressSaver() {
    if (saveTimer) { w.clearInterval(saveTimer); saveTimer = null; }
  }

  function startAutoNextCountdown() {
    if (!isActive() || !session) { return; }
    saveCurrentProgress(true);
    var nextIdx = session.currentIndex + 1;
    if (nextIdx >= session.episodes.length) {
      showVodToast('已播放完最后一集');
      wakeOverlay();
      return;
    }
    if (autoNextSec <= 0) {
      wakeOverlay();
      return;
    }

    cancelAutoNext();
    nextRemaining = autoNextSec;
    var nextEp = session.episodes[nextIdx];
    var banner = el('vod-next-banner');
    var label = el('vod-next-text');
    if (banner && label) {
      label.textContent = nextRemaining + ' 秒后自动播放下一集：' + nextEp.name;
      banner.hidden = false;
    }
    nextTimer = w.setInterval(function () {
      nextRemaining--;
      if (nextRemaining <= 0) {
        cancelAutoNext();
        playEpisode(nextIdx, false);
      } else if (label) {
        label.textContent = nextRemaining + ' 秒后自动播放下一集：' + nextEp.name;
      }
    }, 1000);
  }

  function openSession(detail, startEpIdx, matches, baseMeta) {
    if (!detail || !detail.episodes || !detail.episodes.length) { return; }
    speedIdx = 0;
    if (v) { try { v.playbackRate = 1; } catch (ignore) {} }

    var saved = getProgress(detail.title);
    var idx = typeof startEpIdx === 'number' && startEpIdx >= 0 ? startEpIdx : (saved ? Math.min(saved.episodeIndex || 0, detail.episodes.length - 1) : 0);

    session = {
      title: detail.title,
      seriesKey: seriesKeyFor(detail.title),
      vodId: detail.vodId || '',
      sourceKey: detail.sourceKey || (matches && matches[0] && matches[0].sourceKey) || '',
      sourceName: detail.sourceName || '在线影视',
      poster: detail.poster || detail.cover || '',
      episodes: detail.episodes,
      currentIndex: idx,
      matches: Array.isArray(matches) ? matches : [],
      baseMeta: baseMeta || null
    };

    if (el('cinema-detail')) { el('cinema-detail').hidden = true; }
    playEpisode(idx, false);
  }

  function cleanupVodMode() {
    cancelAutoNext();
    clearHideTimer();
    stopProgressSaver();
    saveCurrentProgress(false);
    hideOverlay();
    d.body.classList.remove('vod-playing');
    session = null;
    if (v) { try { v.playbackRate = 1; } catch (ignore) {} }
  }

  function exitToDetail() {
    cleanupVodMode();
    if (w.TVControl && w.TVControl.exitMode) {
      w.TVControl.exitMode();
    }
    if (el('cinema-detail')) { el('cinema-detail').hidden = false; }
  }

  function exitToHome() {
    cleanupVodMode();
    if (w.TVControl && w.TVControl.exitMode) {
      w.TVControl.exitMode();
    }
    if (w.TVUI && w.TVUI.showView) {
      w.TVUI.showView('home');
    }
  }

  function seekRelative(deltaSec) {
    if (!v || !isActive()) { return; }
    var cur = isFinite(v.currentTime) ? v.currentTime : 0;
    var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    var target = Math.max(0, dur > 0 ? Math.min(dur - 1, cur + deltaSec) : cur + deltaSec);
    try { v.currentTime = target; } catch (ignore) {}
    syncTimeline();
    wakeOverlay();
    showVodToast((deltaSec >= 0 ? '快进 ' : '后退 ') + Math.abs(deltaSec) + ' 秒 · ' + formatTime(target));
  }

  // ---------------- Event Wiring ----------------

  function wire() {
    if (v) {
      v.addEventListener('timeupdate', function () {
        if (isActive()) { syncTimeline(); }
      });
      v.addEventListener('loadedmetadata', function () {
        if (!isActive()) { return; }
        syncVodHud();
        if (pendingResumeSec > 5 && isFinite(v.duration) && pendingResumeSec < v.duration - 15) {
          var resumeAt = pendingResumeSec;
          pendingResumeSec = 0;
          try { v.currentTime = resumeAt; } catch (ignore) {}
          showVodToast('已为您续播至 ' + formatTime(resumeAt));
        } else {
          pendingResumeSec = 0;
        }
      });
      v.addEventListener('play', function () { if (isActive()) { syncVodHud(); resetHideTimer(); } });
      v.addEventListener('pause', function () { if (isActive()) { saveCurrentProgress(false); syncVodHud(); } });
      v.addEventListener('ended', function () { if (isActive()) { startAutoNextCountdown(); } });
    }

    var seekBar = el('vod-seek');
    if (seekBar) {
      seekBar.addEventListener('input', function () {
        seeking = true;
        if (el('vod-time-cur')) { el('vod-time-cur').textContent = formatTime(Number(this.value)); }
        resetHideTimer();
      });
      seekBar.addEventListener('change', function () {
        seeking = false;
        if (v) { try { v.currentTime = Number(this.value); } catch (ignore) {} }
        saveCurrentProgress(false);
        resetHideTimer();
      });
    }

    if (el('vod-back-detail')) { el('vod-back-detail').onclick = exitToDetail; }
    if (el('vod-home-btn')) { el('vod-home-btn').onclick = exitToHome; }
    if (el('vod-rw')) { el('vod-rw').onclick = function () { seekRelative(-15); }; }
    if (el('vod-fw')) { el('vod-fw').onclick = function () { seekRelative(15); }; }
    if (el('vod-play-pause')) {
      el('vod-play-pause').onclick = function () {
        if (!v) { return; }
        if (v.paused) { v.play(); } else { v.pause(); }
        syncVodHud();
        resetHideTimer();
      };
    }
    if (el('vod-prev-ep')) {
      el('vod-prev-ep').onclick = function () {
        if (session && session.currentIndex > 0) { playEpisode(session.currentIndex - 1, false); }
      };
    }
    if (el('vod-next-ep')) {
      el('vod-next-ep').onclick = function () {
        if (session && session.currentIndex + 1 < session.episodes.length) { playEpisode(session.currentIndex + 1, false); }
      };
    }
    if (el('vod-ep-btn')) { el('vod-ep-btn').onclick = toggleEpisodeDrawer; }
    if (el('vod-ep-close')) { el('vod-ep-close').onclick = function () { closeDrawers(); resetHideTimer(); }; }
    if (el('vod-src-btn')) { el('vod-src-btn').onclick = toggleSourceDrawer; }
    if (el('vod-src-close')) { el('vod-src-close').onclick = function () { closeDrawers(); resetHideTimer(); }; }
    if (el('vod-speed-btn')) {
      el('vod-speed-btn').onclick = function () {
        speedIdx = (speedIdx + 1) % SPEEDS.length;
        if (v) { try { v.playbackRate = SPEEDS[speedIdx]; } catch (ignore) {} }
        syncVodHud();
        resetHideTimer();
      };
    }
    if (el('vod-mute-btn')) {
      el('vod-mute-btn').onclick = function () {
        if (v) { v.muted = !v.muted; syncVodHud(); resetHideTimer(); }
      };
    }
    if (el('vod-full-btn')) {
      el('vod-full-btn').onclick = function () {
        if (w.TVControl && w.TVControl.run) { w.TVControl.run({ action: 'toggleFullscreen' }); }
      };
    }
    if (el('vod-copy-btn')) {
      el('vod-copy-btn').onclick = function () {
        var u = p && p.currentUrl ? p.currentUrl() : '';
        if (u && p && p.copyText) {
          p.copyText(u, function (ok) {
            showVodToast(ok ? '已复制直连播放地址，可粘贴到 VLC 播放' : '复制失败');
          });
        }
      };
    }
    if (el('vod-next-now')) {
      el('vod-next-now').onclick = function () {
        cancelAutoNext();
        if (session && session.currentIndex + 1 < session.episodes.length) {
          playEpisode(session.currentIndex + 1, false);
        }
      };
    }
    if (el('vod-next-cancel')) { el('vod-next-cancel').onclick = cancelAutoNext; }
    if (el('vod-backdrop')) { el('vod-backdrop').onclick = hideOverlay; }
    if (el('vod-overlay')) {
      el('vod-overlay').addEventListener('click', resetHideTimer, false);
      el('vod-overlay').addEventListener('touchstart', resetHideTimer, false);
    }
    if (el('ui-vod-autonext')) {
      el('ui-vod-autonext').value = String(autoNextSec);
      el('ui-vod-autonext').onchange = function () { saveAutoNextSetting(this.value); };
    }

    w.setInterval(updateClock, 30000);
  }

  w.TVVodPlayer = {
    openSession: openSession,
    isActive: isActive,
    playEpisode: playEpisode,
    nextEpisode: function () { return session ? playEpisode(session.currentIndex + 1, false) : false; },
    prevEpisode: function () { return session ? playEpisode(session.currentIndex - 1, false) : false; },
    seekRelative: seekRelative,
    toggleEpisodeDrawer: toggleEpisodeDrawer,
    toggleSourceDrawer: toggleSourceDrawer,
    wake: wakeOverlay,
    hide: hideOverlay,
    cleanup: cleanupVodMode,
    exitToDetail: exitToDetail,
    exitToHome: exitToHome,
    getProgress: getProgress,
    getSavedProgress: getProgress,
    getContinueList: getContinueList,
    setAutoNextSec: saveAutoNextSetting,
    getCastContext: function () {
      if (!session || !session.episodes || !session.episodes.length) { return null; }
      var idx = session.currentIndex || 0;
      var ep = session.episodes[idx] || session.episodes[0];
      if (!ep || !ep.url) { return null; }
      var playUrl = adapter ? adapter.playbackUrl(ep.url) : ep.url;
      var curMs = (v && isFinite(v.currentTime) && v.currentTime > 1) ? Math.floor(v.currentTime * 1000) : 0;
      var epList = session.episodes.map(function (eItem) {
        return {
          name: eItem.name || '',
          url: adapter ? adapter.playbackUrl(eItem.url) : eItem.url
        };
      });
      var srcs = (session.matches || []).map(function (m) {
        return {
          sourceKey: m.sourceKey || '',
          sourceName: m.sourceName || '默认源',
          vodId: String(m.vodId || m.id || '')
        };
      }).filter(function (s) { return !!s.vodId; });
      if (!srcs.length && session.vodId) {
        srcs.push({ sourceKey: session.sourceKey || '', sourceName: session.sourceName || '默认源', vodId: String(session.vodId) });
      }
      return {
        mediaType: 'vod',
        mediaUrl: playUrl,
        title: session.title || '在线影视',
        poster: session.poster || '',
        vodId: String(session.vodId || session.title || ''),
        episodeId: String(idx),
        episodeTitle: ep.name || ('第 ' + (idx + 1) + ' 集'),
        episodeIndex: idx,
        totalEpisodes: epList.length,
        sourceId: session.sourceKey || '',
        sourceName: session.sourceName || '红牛资源',
        sourceIndex: 0,
        startPosition: Math.floor(curMs / 1000),
        startPositionMs: curMs,
        preservePaused: v ? !!v.paused : false,
        episodes: epList,
        sources: srcs
      };
    },
    info: function () {
      if (!session) { return null; }
      var ep = session.episodes[session.currentIndex];
      return {
        title: session.title,
        episodeIndex: session.currentIndex,
        episodeNumber: session.currentIndex + 1,
        episodeName: ep ? ep.name : '',
        totalEpisodes: session.episodes.length,
        sourceName: session.sourceName,
        paused: v ? v.paused : true,
        time: v && isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0,
        duration: v && isFinite(v.duration) ? Math.floor(v.duration) : 0
      };
    }
  };

  if (d.readyState === 'loading') { d.addEventListener('DOMContentLoaded', wire); }
  else { wire(); }
}(window, document));
