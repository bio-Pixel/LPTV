/* Pan Home TV | Unified VOD Store: Series/Episode/SourceVariant, PlaybackSession, SourceHealth, Safe Migration & Traffic Stats | ES5 */
(function (w) {
  'use strict';

  var PROGRESS_KEY = 'home-tv-vod-progress-v1';
  var SERIES_KEY = 'home-tv-vod-series-v1';
  var WATCHLIST_KEY = 'home-tv-vod-watchlist-v1';
  var ATTEMPTS_KEY = 'home-tv-playback-attempts-v1';
  var HEALTH_KEY = 'home-tv-source-health-v1';
  var SESSION_KEY = 'home-tv-playback-session-v1';
  var MIGRATION_KEY = 'home-tv-vod-migration-v1';
  var PLAYBACK_MODE_KEY = 'home-tv-cast-playback-mode-v1';
  var RESUME_BEHAVIOR_KEY = 'home-tv-disconnect-resume-mode-v1';
  var TRAFFIC_KEY = 'home-tv-traffic-stats-v1';

  var MAX_SERIES = 80;
  var MAX_ATTEMPTS = 120;

  function readJson(key, fallback) {
    try {
      var raw = w.localStorage.getItem(key);
      if (!raw) { return fallback; }
      var parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (ignore) {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try {
      w.localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (ignore) {
      return false;
    }
  }

  // ---------------- Episode & Series Normalization ----------------

  function chineseNumToInt(str) {
    if (!str) { return NaN; }
    if (/^\d+$/.test(str)) { return parseInt(str, 10); }
    var map = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
    var total = 0, current = 0, i, ch;
    for (i = 0; i < str.length; i++) {
      ch = str.charAt(i);
      if (ch === '百') {
        total += (current || 1) * 100;
        current = 0;
      } else if (ch === '十') {
        total += (current || 1) * 10;
        current = 0;
      } else if (typeof map[ch] === 'number') {
        current = map[ch];
      } else {
        return NaN;
      }
    }
    total += current;
    return total > 0 ? total : NaN;
  }

  function parseEpisodeNumber(name, fallbackIdx) {
    var s = String(name || '').trim();
    var m = s.match(/(?:第\s*([0-9一二两三四五六七八九十百零〇]+)\s*[集话期回])|(?:(?:EP|E)\s*0*(\d+))|(?:\b0*(\d{1,4})\b)/i);
    if (m) {
      if (m[1]) {
        var n1 = chineseNumToInt(m[1]);
        if (!isNaN(n1)) { return n1; }
      }
      if (m[2]) { return parseInt(m[2], 10); }
      if (m[3]) { return parseInt(m[3], 10); }
    }
    return typeof fallbackIdx === 'number' ? (fallbackIdx + 1) : 1;
  }

  function parseSeasonNumber(title) {
    var s = String(title || '');
    var m = s.match(/(?:第\s*([0-9一二两三四五六七八九十]+)\s*季)|(?:S0*(\d{1,2})\b)|(?:Season\s*0*(\d{1,2}))/i);
    if (m) {
      if (m[1]) {
        var n = chineseNumToInt(m[1]);
        if (!isNaN(n)) { return n; }
      }
      if (m[2]) { return parseInt(m[2], 10); }
      if (m[3]) { return parseInt(m[3], 10); }
    }
    return 1;
  }

  function normalizeTitle(title) {
    return String(title || '')
      .replace(/（[^）]*）|\([^)]*\)|\[[^\]]*\]|【[^】]*】/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  function normalizeYear(y) {
    var m = String(y || '').match(/(19|20)\d{2}/);
    return m ? parseInt(m[0], 10) : 0;
  }

  function normalizeKind(typeName) {
    var t = String(typeName || '').toLowerCase();
    if (t.indexOf('电影') >= 0 || t.indexOf('片') >= 0 && t.indexOf('纪录') < 0 && t.indexOf('动漫') < 0) {
      return 'movie';
    }
    if (t.indexOf('动漫') >= 0 || t.indexOf('动画') >= 0) { return 'anime'; }
    if (t.indexOf('综艺') >= 0) { return 'variety'; }
    if (t.indexOf('纪录') >= 0) { return 'doc'; }
    return 'tv';
  }

  // Build deterministic Series ID: prefer external Douban/TMDB ID; else title + year + season + kind
  function buildSeriesId(meta) {
    if (!meta) { return 'series:unknown'; }
    if (meta.seriesId && String(meta.seriesId).indexOf('series:') === 0) {
      return String(meta.seriesId);
    }
    if (meta.doubanId) {
      return 'series:douban:' + String(meta.doubanId).trim();
    }
    var nt = normalizeTitle(meta.title || meta.name || '');
    var yr = normalizeYear(meta.year);
    var sn = meta.seasonNumber || parseSeasonNumber(meta.title || meta.name || '');
    var kd = normalizeKind(meta.typeName || meta.type || '');
    return 'series:' + nt + (yr ? (':' + yr) : '') + ':s' + sn + ':' + kd;
  }

  // Backward-compatible progress key helper
  function legacySeriesKey(title) {
    return 'vod:' + String(title || '').replace(/\s+/g, '').toLowerCase();
  }

  // ---------------- Cross-Source Aggregation (Series -> Episode -> SourceVariant) ----------------

  function scorePoster(url) {
    var u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) { return 0; }
    var score = 10;
    if (/doubanio\.com|tmdb\.org/i.test(u)) { score += 50; }
    if (/^https:\/\//i.test(u)) { score += 10; }
    if (/placeholder|default|nopic|loading|404/i.test(u)) { score -= 30; }
    return score;
  }

  function extractLatestEpCount(remarks) {
    var s = String(remarks || '');
    var m = s.match(/(?:更新至|全|共)?\s*(\d{1,4})\s*[集话期]/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function isCompletedRemarks(remarks) {
    var s = String(remarks || '');
    return /全\d+集|已完结|完结|HD|蓝光|超清|正片/i.test(s);
  }

  /**
   * Aggregate raw multi-provider search results into unified Series cards.
   * Never merges different years, different seasons, or different media kinds purely by title.
   */
  function aggregateSearchResults(rawItems) {
    var groups = {};
    var order = [];
    (rawItems || []).forEach(function (item) {
      if (!item || !item.title) { return; }
      var title = String(item.title).trim();
      var year = normalizeYear(item.year);
      var season = parseSeasonNumber(title);
      var kind = normalizeKind(item.typeName || '');
      var nt = normalizeTitle(title);

      // Group key: doubanId if present; otherwise normalizedTitle + year (if known) + season + kind
      var key = item.doubanId
        ? ('douban:' + String(item.doubanId))
        : (nt + '|' + (year || 'ny') + '|s' + season + '|' + kind);

      // If this item has no year, see if there is exactly ONE existing group with same nt+season+kind
      if (!item.doubanId && !year && !groups[key]) {
        var matchingKeys = order.filter(function (k) {
          var g = groups[k];
          return g.normalizedTitle === nt && g.seasonNumber === season && g.kind === kind;
        });
        if (matchingKeys.length === 1) {
          key = matchingKeys[0];
        }
      }

      if (!groups[key]) {
        var sid = buildSeriesId({
          doubanId: item.doubanId,
          title: title,
          year: year,
          seasonNumber: season,
          typeName: item.typeName
        });
        groups[key] = {
          id: sid,
          seriesId: sid,
          title: title,
          normalizedTitle: nt,
          year: year ? String(year) : '',
          seasonNumber: season,
          kind: kind,
          typeName: item.typeName || '',
          poster: item.poster || '',
          posterScore: scorePoster(item.poster),
          remarks: item.remarks || '',
          totalEpisodes: extractLatestEpCount(item.remarks),
          isCompleted: isCompletedRemarks(item.remarks),
          doubanId: item.doubanId || '',
          rating: item.rating || '',
          sourceIds: [],
          sources: [], // raw provider match objects
          // Primary representative fields for UI compatibility
          vodId: item.vodId || '',
          sourceKey: item.sourceKey || '',
          sourceName: item.sourceName || '',
          sourceUrl: item.sourceUrl || ''
        };
        order.push(key);
      }

      var g = groups[key];
      var srcKey = item.sourceKey || item.sourceName || ('src_' + g.sources.length);
      var dup = g.sources.some(function (s) { return s.sourceKey === srcKey && String(s.vodId) === String(item.vodId); });
      if (!dup) {
        g.sources.push(item);
        if (g.sourceIds.indexOf(srcKey) < 0) { g.sourceIds.push(srcKey); }
      }
      var ps = scorePoster(item.poster);
      if (ps > g.posterScore) {
        g.poster = item.poster;
        g.posterScore = ps;
      }
      if (!g.year && year) { g.year = String(year); }
      if (!g.typeName && item.typeName) { g.typeName = item.typeName; }
      var epCount = extractLatestEpCount(item.remarks);
      if (epCount > g.totalEpisodes) {
        g.totalEpisodes = epCount;
        g.remarks = item.remarks;
      } else if (!g.remarks && item.remarks) {
        g.remarks = item.remarks;
      }
      if (isCompletedRemarks(item.remarks)) { g.isCompleted = true; }
    });

    return order.map(function (k) {
      var g = groups[k];
      g.sourceCount = g.sources.length;
      return g;
    });
  }

  /**
   * Build Series -> Episode -> SourceVariant normalized view from a detail + matches list.
   */
  function buildSeriesEntity(detail, matches) {
    if (!detail) { return null; }
    var sid = buildSeriesId(detail);
    var season = parseSeasonNumber(detail.title);
    var eps = (detail.episodes || []).map(function (ep, idx) {
      var epNum = parseEpisodeNumber(ep.name, idx);
      var epId = sid + ':s' + season + 'e' + epNum;
      return {
        id: epId,
        seriesId: sid,
        seasonNumber: season,
        episodeNumber: epNum,
        index: idx,
        name: ep.name || ('第 ' + epNum + ' 集'),
        variants: [{
          id: epId + ':' + (detail.sourceKey || 'default'),
          episodeId: epId,
          provider: detail.sourceName || '默认源',
          sourceKey: detail.sourceKey || '',
          url: ep.url || '',
          healthStatus: getSourceHealthLabel(detail.sourceKey || detail.sourceName || '', sid)
        }]
      };
    });
    return {
      id: sid,
      title: detail.title || '',
      year: normalizeYear(detail.year) || undefined,
      poster: detail.poster || '',
      typeName: detail.typeName || '',
      seasonNumber: season,
      totalEpisodes: eps.length,
      sourceIds: (matches || []).map(function (m) { return m.sourceKey || m.sourceName || ''; }).filter(Boolean),
      episodes: eps
    };
  }

  // ---------------- Series Watch History & Continue Watching ----------------

  function loadAllProgress() {
    var parsed = readJson(PROGRESS_KEY, {});
    return parsed && typeof parsed === 'object' ? parsed : {};
  }

  function saveAllProgress(map) {
    var keys = Object.keys(map);
    if (keys.length > MAX_SERIES) {
      keys.sort(function (a, b) { return (map[b].updatedAt || 0) - (map[a].updatedAt || 0); });
      var trimmed = {};
      keys.slice(0, MAX_SERIES).forEach(function (k) { trimmed[k] = map[k]; });
      map = trimmed;
    }
    writeJson(PROGRESS_KEY, map);
  }

  function getSeriesProgress(seriesIdOrTitle, titleFallback) {
    var all = loadAllProgress();
    if (seriesIdOrTitle && all[seriesIdOrTitle]) { return all[seriesIdOrTitle]; }
    var legacyKey = legacySeriesKey(titleFallback || seriesIdOrTitle);
    if (all[legacyKey]) { return all[legacyKey]; }
    // Also search by normalized title
    var nt = normalizeTitle(titleFallback || seriesIdOrTitle);
    var keys = Object.keys(all);
    for (var i = 0; i < keys.length; i++) {
      var r = all[keys[i]];
      if (r && (r.seriesId === seriesIdOrTitle || normalizeTitle(r.title) === nt)) {
        return r;
      }
    }
    return null;
  }

  function upsertSeriesProgress(rec) {
    if (!rec || !rec.title) { return null; }
    var all = loadAllProgress();
    var sid = buildSeriesId(rec);
    var legacyKey = legacySeriesKey(rec.title);
    var existing = all[sid] || all[legacyKey] || null;
    // Migrate legacy key into unified sid key to prevent duplicates
    if (all[legacyKey] && legacyKey !== sid) {
      delete all[legacyKey];
    }
    var watched = (existing && existing.watched && typeof existing.watched === 'object') ? existing.watched : {};
    if (rec.watched && typeof rec.watched === 'object') {
      Object.keys(rec.watched).forEach(function (k) { if (rec.watched[k]) { watched[k] = true; } });
    }
    var epIdx = typeof rec.episodeIndex === 'number' ? rec.episodeIndex : (existing ? (existing.episodeIndex || 0) : 0);
    var epNum = typeof rec.episodeNumber === 'number' ? rec.episodeNumber : parseEpisodeNumber(rec.episodeName, epIdx);
    if ((rec.time || 0) > 15 || rec.completed) {
      watched[String(epIdx)] = true;
    }
    var merged = {
      seriesId: sid,
      seriesKey: sid,
      title: rec.title,
      year: rec.year || (existing && existing.year) || '',
      typeName: rec.typeName || (existing && existing.typeName) || '',
      poster: (scorePoster(rec.poster) >= scorePoster(existing && existing.poster)) ? (rec.poster || (existing && existing.poster) || '') : existing.poster,
      vodId: rec.vodId || (existing && existing.vodId) || '',
      doubanId: rec.doubanId || (existing && existing.doubanId) || '',
      sourceKey: rec.sourceKey || (existing && existing.sourceKey) || '',
      sourceName: rec.sourceName || (existing && existing.sourceName) || '',
      sourceUrl: rec.sourceUrl || (existing && existing.sourceUrl) || '',
      seasonNumber: rec.seasonNumber || parseSeasonNumber(rec.title),
      episodeIndex: epIdx,
      episodeNumber: epNum,
      episodeName: rec.episodeName || ('第 ' + epNum + ' 集'),
      totalEpisodes: Math.max(rec.totalEpisodes || 0, (existing && existing.totalEpisodes) || 0),
      time: typeof rec.time === 'number' ? Math.max(0, Math.floor(rec.time)) : (existing ? (existing.time || 0) : 0),
      duration: typeof rec.duration === 'number' && rec.duration > 0 ? Math.floor(rec.duration) : (existing ? (existing.duration || 0) : 0),
      watched: watched,
      completed: !!rec.completed,
      sources: (rec.sources && rec.sources.length) ? rec.sources.slice(0, 6) : ((existing && existing.sources) || []),
      updatedAt: rec.updatedAt || Date.now()
    };
    all[sid] = merged;
    saveAllProgress(all);
    // Keep watchlist progress in sync if series is tracked
    syncWatchlistProgress(merged);
    return merged;
  }

  function getContinueWatchingList() {
    var all = loadAllProgress();
    var seen = {};
    var list = [];
    Object.keys(all).forEach(function (k) {
      var item = all[k];
      if (!item || !item.title) { return; }
      var nt = normalizeTitle(item.title) + '|' + (item.seasonNumber || 1);
      if (seen[nt]) {
        if ((item.updatedAt || 0) > (seen[nt].updatedAt || 0)) {
          seen[nt] = item;
        }
      } else {
        seen[nt] = item;
      }
    });
    Object.keys(seen).forEach(function (nt) { list.push(seen[nt]); });
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    return list;
  }

  function deleteHistoryItem(seriesId) {
    var all = loadAllProgress();
    var removed = false;
    Object.keys(all).forEach(function (k) {
      if (k === seriesId || (all[k] && (all[k].seriesId === seriesId || all[k].seriesKey === seriesId))) {
        delete all[k];
        removed = true;
      }
    });
    if (removed) { saveAllProgress(all); }
    return removed;
  }

  function clearAllHistory() {
    saveAllProgress({});
  }

  // ---------------- Watchlist (我的追剧) ----------------

  function loadWatchlist() {
    var list = readJson(WATCHLIST_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveWatchlist(list) {
    writeJson(WATCHLIST_KEY, list.slice(0, 100));
  }

  function isInWatchlist(seriesIdOrTitle) {
    var list = loadWatchlist();
    var nt = normalizeTitle(seriesIdOrTitle);
    return list.some(function (x) {
      return x.seriesId === seriesIdOrTitle || normalizeTitle(x.title) === nt;
    });
  }

  function toggleWatchlist(meta) {
    if (!meta || !meta.title) { return false; }
    var sid = buildSeriesId(meta);
    var nt = normalizeTitle(meta.title);
    var list = loadWatchlist();
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].seriesId === sid || normalizeTitle(list[i].title) === nt) {
        idx = i;
        break;
      }
    }
    if (idx >= 0) {
      list.splice(idx, 1);
      saveWatchlist(list);
      return false;
    }
    var prog = getSeriesProgress(sid, meta.title);
    list.unshift({
      seriesId: sid,
      title: meta.title,
      year: meta.year || '',
      typeName: meta.typeName || '',
      poster: meta.poster || '',
      vodId: meta.vodId || '',
      sourceKey: meta.sourceKey || '',
      sourceName: meta.sourceName || '',
      sourceCount: meta.sourceCount || (meta.sources ? meta.sources.length : 1),
      watchedEpisodeNumber: prog ? (prog.episodeNumber || (prog.episodeIndex + 1)) : 0,
      latestEpisodeCount: meta.totalEpisodes || extractLatestEpCount(meta.remarks) || 0,
      isCompleted: !!meta.isCompleted || isCompletedRemarks(meta.remarks),
      hasNewEpisodes: false,
      addedAt: Date.now(),
      updatedAt: Date.now()
    });
    saveWatchlist(list);
    return true;
  }

  function syncWatchlistProgress(prog) {
    if (!prog || !prog.title) { return; }
    var list = loadWatchlist();
    var changed = false;
    var nt = normalizeTitle(prog.title);
    list.forEach(function (item) {
      if (item.seriesId === prog.seriesId || normalizeTitle(item.title) === nt) {
        item.watchedEpisodeNumber = prog.episodeNumber || ((prog.episodeIndex || 0) + 1);
        if (prog.totalEpisodes && prog.totalEpisodes > (item.latestEpisodeCount || 0)) {
          item.latestEpisodeCount = prog.totalEpisodes;
        }
        item.hasNewEpisodes = (item.latestEpisodeCount || 0) > (item.watchedEpisodeNumber || 0);
        if (!item.poster && prog.poster) { item.poster = prog.poster; }
        item.updatedAt = Date.now();
        changed = true;
      }
    });
    if (changed) { saveWatchlist(list); }
  }

  // ---------------- PlaybackAttempt & SourceFailure Log (NEVER creates library items) ----------------

  function loadAttempts() {
    var list = readJson(ATTEMPTS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function recordPlaybackAttempt(attempt) {
    if (!attempt) { return; }
    var list = loadAttempts();
    list.unshift({
      id: 'att_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      seriesId: attempt.seriesId || '',
      title: attempt.title || '',
      episodeName: attempt.episodeName || '',
      provider: attempt.provider || '',
      sourceKey: attempt.sourceKey || '',
      ok: !!attempt.ok,
      errorCode: attempt.errorCode || 0,
      errorExtra: attempt.errorExtra || 0,
      errorStage: attempt.errorStage || '',
      reason: String(attempt.reason || '').slice(0, 160),
      device: attempt.device || 'local',
      timestamp: Date.now()
    });
    if (list.length > MAX_ATTEMPTS) { list = list.slice(0, MAX_ATTEMPTS); }
    writeJson(ATTEMPTS_KEY, list);
  }

  // ---------------- SourceHealthManager ----------------

  function loadHealthMap() {
    var m = readJson(HEALTH_KEY, {});
    return m && typeof m === 'object' ? m : {};
  }

  function healthKey(providerKey, seriesId) {
    return String(providerKey || 'default') + '::' + String(seriesId || 'global');
  }

  function reportSourceMetric(providerKey, seriesId, metric) {
    if (!providerKey) { return null; }
    var map = loadHealthMap();
    var keys = [healthKey(providerKey, seriesId), healthKey(providerKey, 'global')];
    var latest = null;
    keys.forEach(function (k) {
      var rec = map[k] || {
        provider: providerKey,
        seriesId: k.indexOf('::global') > 0 ? 'global' : (seriesId || ''),
        tested: false,
        lastSuccessAt: 0,
        firstFrameMs: 0,
        segmentLatencyMs: 0,
        httpErrorCode: 0,
        bufferingCount: 0,
        totalBufferingMs: 0,
        consecutiveFailures: 0,
        recentSuccesses: 0,
        updatedAt: 0
      };
      rec.tested = true;
      rec.updatedAt = Date.now();
      if (metric.ok === true) {
        rec.lastSuccessAt = Date.now();
        rec.consecutiveFailures = 0;
        rec.recentSuccesses = Math.min(20, (rec.recentSuccesses || 0) + 1);
        rec.httpErrorCode = 0;
      } else if (metric.ok === false) {
        rec.consecutiveFailures = (rec.consecutiveFailures || 0) + 1;
        if (metric.httpErrorCode) { rec.httpErrorCode = metric.httpErrorCode; }
      }
      if (typeof metric.firstFrameMs === 'number' && metric.firstFrameMs > 0) {
        rec.firstFrameMs = Math.round(metric.firstFrameMs);
      }
      if (typeof metric.segmentLatencyMs === 'number' && metric.segmentLatencyMs > 0) {
        rec.segmentLatencyMs = Math.round(metric.segmentLatencyMs);
      }
      if (typeof metric.bufferingDelta === 'number' && metric.bufferingDelta > 0) {
        rec.bufferingCount = (rec.bufferingCount || 0) + metric.bufferingDelta;
      }
      if (typeof metric.bufferingMsDelta === 'number' && metric.bufferingMsDelta > 0) {
        rec.totalBufferingMs = (rec.totalBufferingMs || 0) + Math.round(metric.bufferingMsDelta);
      }
      map[k] = rec;
      if (!latest) { latest = rec; }
    });
    // Bound map size to 160 entries
    var allKeys = Object.keys(map);
    if (allKeys.length > 160) {
      allKeys.sort(function (a, b) { return (map[b].updatedAt || 0) - (map[a].updatedAt || 0); });
      var trimmed = {};
      allKeys.slice(0, 160).forEach(function (k) { trimmed[k] = map[k]; });
      map = trimmed;
    }
    writeJson(HEALTH_KEY, map);
    return latest;
  }

  function getSourceHealth(providerKey, seriesId) {
    if (!providerKey) { return { status: 'untested', label: '未测试', tested: false }; }
    var map = loadHealthMap();
    // Prefer series-specific record; fall back to global only if recent (< 6h)
    var rec = map[healthKey(providerKey, seriesId)] || map[healthKey(providerKey, 'global')];
    if (!rec || !rec.tested) {
      return { status: 'untested', label: '未测试', tested: false };
    }
    // Stale (> 12h) failures should not permanently ban a provider
    var ageMs = Date.now() - (rec.updatedAt || 0);
    if (ageMs > 12 * 3600 * 1000) {
      return { status: 'untested', label: '未测试', tested: false, raw: rec };
    }
    if (rec.consecutiveFailures >= 3 && ageMs < 30 * 60 * 1000) {
      return { status: 'unavailable', label: '暂时不可用', tested: true, raw: rec };
    }
    if (rec.consecutiveFailures >= 1 || rec.bufferingCount >= 4 || rec.totalBufferingMs >= 20000) {
      return { status: 'unstable', label: '不稳定', tested: true, raw: rec };
    }
    if ((rec.firstFrameMs && rec.firstFrameMs > 4500) || rec.bufferingCount >= 2) {
      return { status: 'fair', label: '一般', tested: true, raw: rec };
    }
    if (rec.lastSuccessAt > 0) {
      return { status: 'smooth', label: '流畅', tested: true, raw: rec };
    }
    return { status: 'untested', label: '未测试', tested: false, raw: rec };
  }

  function getSourceHealthLabel(providerKey, seriesId) {
    return getSourceHealth(providerKey, seriesId).label;
  }

  // ---------------- Unified PlaybackSession ----------------

  function getPlaybackSession() {
    return readJson(SESSION_KEY, null);
  }

  function updatePlaybackSession(patch) {
    if (!patch || typeof patch !== 'object') { return null; }
    var prev = getPlaybackSession() || {};
    // Guard against stale revisions within the same sessionId
    if (prev.sessionId && patch.sessionId && prev.sessionId === patch.sessionId) {
      if (typeof patch.revision === 'number' && typeof prev.revision === 'number' && patch.revision < prev.revision) {
        return prev;
      }
    }
    var nextRev = typeof patch.revision === 'number'
      ? patch.revision
      : ((prev.sessionId === patch.sessionId ? (prev.revision || 0) : 0) + 1);
    var merged = {
      sessionId: patch.sessionId || prev.sessionId || ('ps_' + Date.now()),
      seriesId: patch.seriesId || prev.seriesId || buildSeriesId(patch),
      episodeId: patch.episodeId || prev.episodeId || '',
      seasonNumber: typeof patch.seasonNumber === 'number' ? patch.seasonNumber : (prev.seasonNumber || 1),
      episodeNumber: typeof patch.episodeNumber === 'number' ? patch.episodeNumber : (prev.episodeNumber || 1),
      episodeIndex: typeof patch.episodeIndex === 'number' ? patch.episodeIndex : (prev.episodeIndex || 0),
      episodeName: patch.episodeName || prev.episodeName || '',
      sourceId: patch.sourceId || patch.sourceKey || prev.sourceId || '',
      sourceName: patch.sourceName || prev.sourceName || '',
      positionMs: typeof patch.positionMs === 'number' ? Math.max(0, Math.floor(patch.positionMs)) : (prev.positionMs || 0),
      durationMs: typeof patch.durationMs === 'number' ? Math.max(0, Math.floor(patch.durationMs)) : (prev.durationMs || 0),
      playbackMode: patch.playbackMode || prev.playbackMode || getPlaybackMode(),
      activeDeviceId: patch.activeDeviceId || prev.activeDeviceId || 'local',
      status: patch.status || prev.status || 'IDLE',
      revision: nextRev,
      updatedAt: patch.updatedAt || Date.now(),
      title: patch.title || prev.title || '',
      poster: patch.poster || prev.poster || '',
      vodId: patch.vodId || prev.vodId || '',
      totalEpisodes: typeof patch.totalEpisodes === 'number' ? patch.totalEpisodes : (prev.totalEpisodes || 0)
    };
    writeJson(SESSION_KEY, merged);
    return merged;
  }

  function clearPlaybackSession() {
    try { w.localStorage.removeItem(SESSION_KEY); } catch (ignore) {}
  }

  // ---------------- Playback Mode & Disconnect Resume Preferences ----------------

  function getPlaybackMode() {
    try {
      var m = w.localStorage.getItem(PLAYBACK_MODE_KEY);
      if (m === 'auto' || m === 'tv_direct' || m === 'lan_relay' || m === 'legacy_cast') { return m; }
    } catch (ignore) {}
    return 'auto';
  }

  function setPlaybackMode(mode) {
    if (mode !== 'auto' && mode !== 'tv_direct' && mode !== 'lan_relay' && mode !== 'legacy_cast') {
      mode = 'auto';
    }
    try { w.localStorage.setItem(PLAYBACK_MODE_KEY, mode); } catch (ignore) {}
    return mode;
  }

  function getDisconnectResumeMode() {
    try {
      var m = w.localStorage.getItem(RESUME_BEHAVIOR_KEY);
      if (m === 'paused' || m === 'play') { return m; }
    } catch (ignore) {}
    return 'paused';
  }

  function setDisconnectResumeMode(mode) {
    mode = mode === 'play' ? 'play' : 'paused';
    try { w.localStorage.setItem(RESUME_BEHAVIOR_KEY, mode); } catch (ignore) {}
    return mode;
  }

  // ---------------- Observable Traffic Stats ----------------

  function getTrafficStats() {
    var st = readJson(TRAFFIC_KEY, null);
    if (!st || typeof st !== 'object') {
      st = { lanBytes: 0, vodPublicBytes: 0, ossBytes: 0, signalingBytes: 0, signalingRequests: 0, updatedAt: Date.now() };
    }
    return st;
  }

  function addTrafficStat(bucket, bytes) {
    var st = getTrafficStats();
    var b = Math.max(0, Number(bytes) || 0);
    if (bucket === 'lan') { st.lanBytes += b; }
    else if (bucket === 'vod_public') { st.vodPublicBytes += b; }
    else if (bucket === 'oss') { st.ossBytes += b; }
    else if (bucket === 'signaling') {
      st.signalingBytes += b;
      st.signalingRequests = (st.signalingRequests || 0) + 1;
    }
    st.updatedAt = Date.now();
    writeJson(TRAFFIC_KEY, st);
  }

  // ---------------- Safe One-Time Migration: Clean Polluted Single-Episode Cards ----------------

  function isPollutedEpisodeCard(item) {
    if (!item || item.kind !== 'vod' || item.userImported === true) { return false; }
    var name = String(item.name || '');
    // Match auto-generated episode pollution like "多喜一家人 · 第9集", "剧名 · EP01", "剧名 · 立即播放"
    return /\s*·\s*(?:第\s*[0-9一二两三四五六七八九十百零〇]+\s*[集话期回]|(?:EP|E)\s*\d+|\d{1,4}\b|HD|超清|高清|蓝光|正片|国语|中字)/i.test(name);
  }

  function splitPollutedName(name) {
    var s = String(name || '');
    var idx = s.indexOf('·');
    if (idx < 0) { return { title: s.trim(), episodeName: '第1集' }; }
    return {
      title: s.slice(0, idx).trim(),
      episodeName: s.slice(idx + 1).trim()
    };
  }

  function migratePollutedLibrary(storageKey) {
    var sk = storageKey || 'home-tv-v3';
    var rawStateStr = null;
    try { rawStateStr = w.localStorage.getItem(sk); } catch (ignore) {}
    if (!rawStateStr) { return { ran: false, migratedCount: 0, mergedProgressCount: 0 }; }

    var state;
    try { state = JSON.parse(rawStateStr); } catch (ignore) { return { ran: false, migratedCount: 0, mergedProgressCount: 0 }; }
    if (!state || !Array.isArray(state.items)) { return { ran: false, migratedCount: 0, mergedProgressCount: 0 }; }

    var polluted = [];
    var cleanItems = [];
    state.items.forEach(function (item) {
      if (isPollutedEpisodeCard(item)) {
        polluted.push(item);
      } else {
        cleanItems.push(item);
      }
    });

    if (!polluted.length) {
      return { ran: true, migratedCount: 0, mergedProgressCount: 0 };
    }

    // 1. Always create a pre-migration backup before modifying storage!
    var backupKey = sk + '-backup-pre-vod-migration';
    try {
      if (!w.localStorage.getItem(backupKey)) {
        w.localStorage.setItem(backupKey, rawStateStr);
      }
    } catch (ignore) {}

    // 2. Merge any valid watch history from polluted single-episode cards into unified Series progress
    var hist = Array.isArray(state.history) ? state.history : [];
    var pollutedKeys = {};
    var mergedProgressCount = 0;

    polluted.forEach(function (item) {
      var k = 'vod:' + String(item.name || '').trim().toLowerCase();
      pollutedKeys[k] = item;
      var parts = splitPollutedName(item.name);
      var epNum = parseEpisodeNumber(parts.episodeName, 0);
      var hMatch = hist.filter(function (h) { return h && h.key === k; })[0];
      if (hMatch && hMatch.time > 5 && parts.title) {
        upsertSeriesProgress({
          title: parts.title,
          sourceName: item.group || '在线影视',
          episodeIndex: Math.max(0, epNum - 1),
          episodeNumber: epNum,
          episodeName: parts.episodeName,
          time: hMatch.time,
          updatedAt: hMatch.at || Date.now()
        });
        mergedProgressCount++;
      }
    });

    // 3. Remove polluted items from state.items and state.history (keep user-imported items intact!)
    state.items = cleanItems;
    state.history = hist.filter(function (h) { return !h || !pollutedKeys[h.key]; });
    if (Array.isArray(state.favorites)) {
      state.favorites = state.favorites.filter(function (fk) { return !pollutedKeys[fk]; });
    }

    try { w.localStorage.setItem(sk, JSON.stringify(state)); } catch (ignore) {}

    var report = {
      ran: true,
      migratedCount: polluted.length,
      mergedProgressCount: mergedProgressCount,
      backupKey: backupKey,
      migratedAt: Date.now()
    };
    writeJson(MIGRATION_KEY, report);
    return report;
  }

  // Expose unified store
  w.TVVodStore = {
    parseEpisodeNumber: parseEpisodeNumber,
    parseSeasonNumber: parseSeasonNumber,
    normalizeTitle: normalizeTitle,
    buildSeriesId: buildSeriesId,
    aggregateSearchResults: aggregateSearchResults,
    buildSeriesEntity: buildSeriesEntity,
    getSeriesProgress: getSeriesProgress,
    upsertSeriesProgress: upsertSeriesProgress,
    getContinueWatchingList: getContinueWatchingList,
    deleteHistoryItem: deleteHistoryItem,
    clearAllHistory: clearAllHistory,
    loadWatchlist: loadWatchlist,
    isInWatchlist: isInWatchlist,
    toggleWatchlist: toggleWatchlist,
    recordPlaybackAttempt: recordPlaybackAttempt,
    loadAttempts: loadAttempts,
    reportSourceMetric: reportSourceMetric,
    getSourceHealth: getSourceHealth,
    getSourceHealthLabel: getSourceHealthLabel,
    getPlaybackSession: getPlaybackSession,
    updatePlaybackSession: updatePlaybackSession,
    clearPlaybackSession: clearPlaybackSession,
    getPlaybackMode: getPlaybackMode,
    setPlaybackMode: setPlaybackMode,
    getDisconnectResumeMode: getDisconnectResumeMode,
    setDisconnectResumeMode: setDisconnectResumeMode,
    getTrafficStats: getTrafficStats,
    addTrafficStat: addTrafficStat,
    isPollutedEpisodeCard: isPollutedEpisodeCard,
    migratePollutedLibrary: migratePollutedLibrary,
    getMigrationReport: function () { return readJson(MIGRATION_KEY, null); }
  };
}(window));
