/* Home TV 3.5 | Dynamic Content-Aware Artwork Engine for Home Launcher Tiles | Strict ES5 & iOS 12 Safe */
(function (w, d) {
  'use strict';

  var CACHE_KEY = 'home-tv-artwork-vod-cache';
  var INTERVAL_KEY = 'home-tv-artwork-interval';
  var CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes (never poll LibreTV on every rotation)
  var DEFAULT_INTERVAL_SEC = 25;
  var TRANSITION_CLEANUP_MS = 780;

  var TV_BUNDLED = [
    { id: 'cctv', src: 'assets/tv-artwork/tv-cctv.svg', label: '中央电视台' },
    { id: 'satellite', src: 'assets/tv-artwork/tv-satellite.svg', label: '卫视直播' },
    { id: 'news', src: 'assets/tv-artwork/tv-news.svg', label: '实时新闻' },
    { id: 'doc', src: 'assets/tv-artwork/tv-doc.svg', label: '纪录探索' },
    { id: 'sports', src: 'assets/tv-artwork/tv-sports.svg', label: '体育赛事' },
    { id: 'cinema', src: 'assets/tv-artwork/tv-cinema.svg', label: '电视直播' }
  ];

  var intervalSec = DEFAULT_INTERVAL_SEC;
  var homeActive = false;
  var tvTilePaused = false;
  var vodTilePaused = false;
  var tvTimer = null;
  var vodTimer = null;
  var vodFetching = false;

  var tvState = {
    activeLayer: 'a',
    currentSrc: '',
    lastChannelKey: '',
    pool: [],
    lastIndex: -1,
    cleanupTimer: null
  };

  var vodState = {
    activeLayer: 'a',
    currentSrc: '',
    currentItem: null,
    pool: [],
    lastIndex: -1,
    cleanupTimer: null
  };

  function el(id) { return d.getElementById(id); }

  function padNum(n) {
    if (!n) { return ''; }
    return n < 10 ? '0' + n : String(n);
  }

  function loadIntervalSetting() {
    try {
      var raw = w.localStorage.getItem(INTERVAL_KEY);
      if (raw !== null) {
        var n = parseInt(raw, 10);
        if (n === 0 || n === 20 || n === 25 || n === 30 || n === 60) {
          intervalSec = n;
        }
      }
    } catch (ignore) {}
  }

  function saveIntervalSetting(sec) {
    var n = parseInt(sec, 10);
    if (n !== 0 && n !== 20 && n !== 25 && n !== 30 && n !== 60) {
      n = DEFAULT_INTERVAL_SEC;
    }
    intervalSec = n;
    try { w.localStorage.setItem(INTERVAL_KEY, String(intervalSec)); } catch (ignore) {}
    if (el('ui-artwork-interval')) { el('ui-artwork-interval').value = String(intervalSec); }
    if (homeActive) {
      stopTimers();
      scheduleTimers();
    }
  }

  function isReducedMotion() {
    if (w.TVI18n && w.TVI18n.lowResource && w.TVI18n.lowResource()) { return true; }
    if (d.body && d.body.classList && d.body.classList.contains('low-resource')) { return true; }
    try {
      if (w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches) { return true; }
    } catch (ignore) {}
    return false;
  }

  function effectiveIntervalMs() {
    if (intervalSec <= 0 || isReducedMotion()) { return 0; }
    return intervalSec * 1000;
  }

  // ---------------- Dual-Layer Crossfade Engine (Preload Next, Release Old) ----------------

  function setTileHasArt(tileId, hasArt) {
    var tile = el(tileId);
    if (!tile) { return; }
    if (hasArt) { tile.classList.add('has-artwork'); }
    else { tile.classList.remove('has-artwork'); }
  }

  function crossfadeTile(tileId, layerAId, layerBId, stateObj, nextSrc, onReady, onFail) {
    if (!nextSrc) {
      if (onFail) { onFail(); }
      return;
    }
    if (nextSrc === stateObj.currentSrc) {
      setTileHasArt(tileId, true);
      if (onReady) { onReady(); }
      return;
    }

    var preloader = new w.Image();
    preloader.onload = function () {
      preloader.onload = null;
      preloader.onerror = null;

      var layerA = el(layerAId);
      var layerB = el(layerBId);
      if (!layerA || !layerB) { return; }

      var nextKey = stateObj.activeLayer === 'a' ? 'b' : 'a';
      var incoming = nextKey === 'a' ? layerA : layerB;
      var outgoing = nextKey === 'a' ? layerB : layerA;

      if (stateObj.cleanupTimer) {
        w.clearTimeout(stateObj.cleanupTimer);
        stateObj.cleanupTimer = null;
      }

      incoming.src = nextSrc;
      incoming.className = 'tile-art-img is-active';
      outgoing.className = 'tile-art-img';

      stateObj.activeLayer = nextKey;
      stateObj.currentSrc = nextSrc;
      setTileHasArt(tileId, true);

      // Release obsolete image reference after transition finishes to keep iPad mini 2 RAM low
      stateObj.cleanupTimer = w.setTimeout(function () {
        stateObj.cleanupTimer = null;
        if (outgoing && !outgoing.classList.contains('is-active')) {
          outgoing.removeAttribute('src');
        }
      }, TRANSITION_CLEANUP_MS);

      if (onReady) { onReady(); }
    };
    preloader.onerror = function () {
      preloader.onload = null;
      preloader.onerror = null;
      if (onFail) { onFail(); }
    };
    preloader.src = nextSrc;
  }

  function pickNextIndex(len, lastIdx, randomInitial) {
    if (len <= 0) { return -1; }
    if (len === 1) { return 0; }
    if (randomInitial && lastIdx < 0) {
      return Math.floor(Math.random() * len);
    }
    var next = Math.floor(Math.random() * len);
    if (next === lastIdx) {
      next = (lastIdx + 1) % len;
    }
    return next;
  }

  // ---------------- 1. Dynamic Live TV Tile ----------------

  function resolveLastLiveChannel() {
    var p = w.TVPlayer;
    if (!p) { return null; }
    var cur = p.current();
    if (cur && cur.kind === 'live') { return cur; }
    var hist = p.history ? p.history() : [];
    var items = p.items ? p.items() : [];
    var i, j;
    for (i = 0; i < hist.length; i++) {
      if (hist[i].key && hist[i].key.indexOf('live:') === 0) {
        for (j = 0; j < items.length; j++) {
          if (w.TV && w.TV.key(items[j]) === hist[i].key) { return items[j]; }
        }
      }
    }
    for (j = 0; j < items.length; j++) {
      if (items[j].kind === 'live') { return items[j]; }
    }
    return null;
  }

  function primaryTvArtworkId(ch) {
    if (!ch) { return 'cctv'; }
    var n = String(ch.name || '');
    var g = String(ch.group || '');
    var combined = n + ' ' + g;
    if (/体育|CCTV-?5|足球|篮球/i.test(combined)) { return 'sports'; }
    if (/纪录|纪实|探索|科教|CCTV-?9|CCTV-?10/i.test(combined)) { return 'doc'; }
    if (/新闻|资讯|财经|CCTV-?13|CCTV-?2|CCTV-?4/i.test(combined)) { return 'news'; }
    if (/卫视|凤凰/i.test(combined)) { return 'satellite'; }
    if (/CCTV|中央|央视/i.test(combined)) { return 'cctv'; }
    return 'cinema';
  }

  function buildTvPool(ch) {
    var pool = [];
    // Priority 1 & 2: Channel artwork / banner / logo if present on channel record
    if (ch && ch.artwork && /^https?:\/\//i.test(ch.artwork)) {
      pool.push({ src: ch.artwork, badge: ch.group || '正在推荐' });
    }
    if (ch && ch.logo && /^https?:\/\//i.test(ch.logo)) {
      pool.push({ src: ch.logo, badge: ch.group || '官方台标' });
    }
    // Priority 3 & 4: Channel-matched bundled broadcast artwork first, then remaining bundled TV artworks
    var primaryId = primaryTvArtworkId(ch);
    var i;
    for (i = 0; i < TV_BUNDLED.length; i++) {
      if (TV_BUNDLED[i].id === primaryId) {
        pool.push({ src: TV_BUNDLED[i].src, badge: (ch && ch.group) || TV_BUNDLED[i].label });
      }
    }
    for (i = 0; i < TV_BUNDLED.length; i++) {
      if (TV_BUNDLED[i].id !== primaryId) {
        pool.push({ src: TV_BUNDLED[i].src, badge: TV_BUNDLED[i].label });
      }
    }
    return pool;
  }

  function updateLiveTvLabels(ch) {
    var foot = el('home-tv-ready');
    var badge = el('tv-art-badge');
    if (ch) {
      var num = ch.channelNumber ? (padNum(ch.channelNumber) + ' ') : '';
      if (foot) { foot.textContent = '上次观看 · ' + num + ch.name; }
      if (badge) {
        badge.textContent = (ch.channelNumber ? ('CH ' + padNum(ch.channelNumber) + ' · ') : '') + (ch.group || '直播');
        badge.hidden = false;
      }
    } else {
      if (foot) { foot.textContent = 'LIVE TV'; }
      if (badge) { badge.hidden = true; }
    }
  }

  function refreshLiveTvTile(forceChannelPrimary) {
    var ch = resolveLastLiveChannel();
    var chKey = ch && w.TV ? w.TV.key(ch) : '';
    updateLiveTvLabels(ch);

    var channelChanged = chKey !== tvState.lastChannelKey;
    if (channelChanged || !tvState.pool.length) {
      tvState.lastChannelKey = chKey;
      tvState.pool = buildTvPool(ch);
      tvState.lastIndex = -1;
    }

    if (!tvState.pool.length) {
      setTileHasArt('launch-tv', false);
      return;
    }

    // On channel change or explicit primary refresh, show index 0 (channel-matched artwork);
    // otherwise rotate to a non-repeating artwork in the TV pool
    var nextIdx = (forceChannelPrimary || channelChanged || tvState.lastIndex < 0)
      ? 0
      : pickNextIndex(tvState.pool.length, tvState.lastIndex, false);
    tvState.lastIndex = nextIdx;
    var chosen = tvState.pool[nextIdx];

    crossfadeTile('launch-tv', 'tv-art-a', 'tv-art-b', tvState, chosen.src, null, function () {
      // Fallback to original minimalist TV icon if no working image yet
      if (!tvState.currentSrc) { setTileHasArt('launch-tv', false); }
    });
  }

  // ---------------- 2. Dynamic Online Movies Tile (Cached LibreTV Recommendations) ----------------

  function loadVodCache() {
    try {
      var raw = JSON.parse(w.localStorage.getItem(CACHE_KEY) || 'null');
      if (raw && Array.isArray(raw.items) && raw.items.length) {
        return raw;
      }
    } catch (ignore) {}
    return null;
  }

  function saveVodCache(items) {
    try {
      w.localStorage.setItem(CACHE_KEY, JSON.stringify({
        updatedAt: Date.now(),
        items: items.slice(0, 20)
      }));
    } catch (ignore) {}
  }

  function mapPosterUrl(item) {
    if (w.LibreTVAdapter && w.LibreTVAdapter.posterUrl && item.cover) {
      return w.LibreTVAdapter.posterUrl(item.cover);
    }
    return item.poster || item.cover || '';
  }

  function applyVodPosterItem(item, attemptCount) {
    if (!item) { return; }
    var src = mapPosterUrl(item);
    crossfadeTile('launch-cinema', 'vod-art-a', 'vod-art-b', vodState, src, function () {
      vodState.currentItem = item;
      var badge = el('vod-art-badge');
      var foot = el('home-cinema-sub');
      if (badge) {
        badge.textContent = '热门推荐' + (item.rating ? (' · ★ ' + item.rating) : '');
        badge.hidden = false;
      }
      if (foot) {
        foot.textContent = '《' + item.title + '》';
      }
    }, function () {
      // If a poster fails, try up to 2 other cached items before keeping previous working image / icon fallback
      var tries = attemptCount || 0;
      if (tries < 2 && vodState.pool.length > 1) {
        var nextIdx = pickNextIndex(vodState.pool.length, vodState.lastIndex, false);
        vodState.lastIndex = nextIdx;
        applyVodPosterItem(vodState.pool[nextIdx], tries + 1);
      } else if (!vodState.currentSrc) {
        setTileHasArt('launch-cinema', false);
      }
    });
  }

  function rotateVodTile(randomInitial) {
    if (!vodState.pool.length) { return; }
    var nextIdx = pickNextIndex(vodState.pool.length, vodState.lastIndex, !!randomInitial);
    if (nextIdx < 0) { return; }
    vodState.lastIndex = nextIdx;
    applyVodPosterItem(vodState.pool[nextIdx], 0);
  }

  function fetchVodRecommendationsIfNeeded() {
    var cached = loadVodCache();
    var fresh = cached && (Date.now() - cached.updatedAt < CACHE_TTL_MS);

    if (cached && cached.items.length && !vodState.pool.length) {
      vodState.pool = cached.items;
      rotateVodTile(true);
    }
    if (fresh || vodFetching || !w.LibreTVAdapter) { return; }

    vodFetching = true;
    w.LibreTVAdapter.checkStatus(function (err, st) {
      if (err || !st || !st.reachable || !st.verified) {
        vodFetching = false;
        return;
      }
      var merged = [];
      var seen = {};
      function addItems(list) {
        if (!Array.isArray(list)) { return; }
        list.forEach(function (x) {
          if (!x || !x.title || !x.cover) { return; }
          var key = x.title;
          if (seen[key]) { return; }
          seen[key] = true;
          merged.push({
            id: String(x.id || ''),
            title: String(x.title),
            cover: String(x.cover),
            rating: String(x.rating || ''),
            isTv: !!x.isTv
          });
        });
      }

      // Fetch weekly movies (10) + Chinese TV series (10) -> up to 20 cached posters
      w.LibreTVAdapter.getHotList('douban_movie_weekly', function (e1, movies) {
        if (!e1 && movies) { addItems(movies); }
        w.LibreTVAdapter.getHotList('douban_tv_chinese', function (e2, tvList) {
          vodFetching = false;
          if (!e2 && tvList) { addItems(tvList); }
          if (merged.length) {
            vodState.pool = merged.slice(0, 20);
            saveVodCache(vodState.pool);
            if (!vodState.currentSrc) {
              rotateVodTile(true);
            }
          }
        });
      });
    });
  }

  // ---------------- 3. Smart Rotation Lifecycle (Pause on Focus / Hidden, Stop on Leave) ----------------

  function stopTimers() {
    if (tvTimer) { w.clearInterval(tvTimer); tvTimer = null; }
    if (vodTimer) { w.clearInterval(vodTimer); vodTimer = null; }
  }

  function isLauncherVisible() {
    if (!homeActive || d.hidden) { return false; }
    if (d.body && d.body.classList && d.body.classList.contains('tv-mode')) { return false; }
    var home = el('view-home');
    return !!(home && !home.hidden);
  }

  function scheduleTimers() {
    stopTimers();
    var ms = effectiveIntervalMs();
    if (!ms || !isLauncherVisible()) { return; }

    // Slightly stagger TV & Movie tile rotations so both tiles don't crossfade on the exact same tick
    tvTimer = w.setInterval(function () {
      if (!isLauncherVisible() || tvTilePaused) { return; }
      refreshLiveTvTile(false);
    }, ms + 3000);

    vodTimer = w.setInterval(function () {
      if (!isLauncherVisible() || vodTilePaused) { return; }
      rotateVodTile(false);
    }, ms);
  }

  function onHomeShown() {
    homeActive = true;
    tvTilePaused = false;
    vodTilePaused = false;
    refreshLiveTvTile(true);
    fetchVodRecommendationsIfNeeded();
    if (vodState.currentItem && el('home-cinema-sub')) {
      el('home-cinema-sub').textContent = '《' + vodState.currentItem.title + '》';
    } else if (vodState.pool.length && !vodState.currentSrc) {
      rotateVodTile(true);
    }
    scheduleTimers();
  }

  function onHomeHidden() {
    homeActive = false;
    stopTimers();
  }

  function bindTilePause(tileId, setPaused) {
    var tile = el(tileId);
    if (!tile) { return; }
    tile.addEventListener('focus', function () { setPaused(true); });
    tile.addEventListener('blur', function () { setPaused(false); });
    tile.addEventListener('mouseenter', function () { setPaused(true); });
    tile.addEventListener('mouseleave', function () { setPaused(false); });
    tile.addEventListener('touchstart', function () { setPaused(true); }, false);
    tile.addEventListener('touchend', function () { setPaused(false); }, false);
  }

  function init() {
    loadIntervalSetting();
    if (el('ui-artwork-interval')) {
      el('ui-artwork-interval').value = String(intervalSec);
      el('ui-artwork-interval').onchange = function () {
        saveIntervalSetting(this.value);
      };
    }

    bindTilePause('launch-tv', function (paused) { tvTilePaused = paused; });
    bindTilePause('launch-cinema', function (paused) { vodTilePaused = paused; });

    d.addEventListener('visibilitychange', function () {
      if (d.hidden) { stopTimers(); }
      else if (isLauncherVisible()) { scheduleTimers(); }
    });

    if (w.TVPlayer && w.TVPlayer.onStateChange) {
      w.TVPlayer.onStateChange(function (type) {
        if (type === 'play' || type === 'released') {
          var ch = resolveLastLiveChannel();
          updateLiveTvLabels(ch);
        }
      });
    }

    onHomeShown();
  }

  w.TVArtwork = {
    onHomeShown: onHomeShown,
    onHomeHidden: onHomeHidden,
    refreshLiveTvTile: refreshLiveTvTile,
    rotateVodTile: rotateVodTile,
    setIntervalSec: saveIntervalSetting,
    getIntervalSec: function () { return intervalSec; },
    stats: function () {
      return {
        homeActive: homeActive,
        intervalSec: intervalSec,
        tvSrc: tvState.currentSrc,
        vodSrc: vodState.currentSrc,
        vodPoolSize: vodState.pool.length
      };
    }
  };

  if (d.readyState === 'loading') {
    d.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}(window, document));
