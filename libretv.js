/* Home TV 3.3 | Dedicated LibreTV v2.24.3 Same-Origin /api/vod Adapter (ES5, Direct Playback Only) */
(function (w) {
  'use strict';

  var CONFIG_KEY = 'home-tv-libretv-config';
  var DEFAULT_BASE = 'http://8.145.55.35:8080';
  var DEFAULT_SOURCE_NAME = '红牛资源';

  var HOT_LISTS = [
    { id: 'douban_movie_weekly', label: '一周口碑电影' },
    { id: 'douban_tv_chinese', label: '华语剧集' },
    { id: 'douban_tv_global', label: '全球剧集' },
    { id: 'douban_show_chinese', label: '国内综艺' },
    { id: 'douban_show_global', label: '国外综艺' },
    { id: 'baidu_teleplay', label: '百度热播剧' }
  ];

  var cfg = {
    baseUrl: DEFAULT_BASE,
    sourceName: DEFAULT_SOURCE_NAME,
    customSourceUrl: '',
    allowProxy: false, // Video proxy STRICTLY disabled by default (direct playback only)
    showPosters: true
  };

  var statusInfo = {
    reachable: false,
    usingSameOrigin: false,
    usingVodBridge: false,
    app: '',
    version: '',
    passwordRequired: true,
    verified: false,
    upstreamVerified: false,
    defaultSources: [],
    hotLists: HOT_LISTS,
    lastChecked: 0,
    lastError: '',
    lastHttpStatus: 0,
    mixedContentBlocked: false
  };

  var activeReq = null;
  var reqSeq = 0;

  function loadCfg() {
    try {
      var saved = JSON.parse(w.localStorage.getItem(CONFIG_KEY) || '{}');
      if (saved && typeof saved === 'object') {
        if (typeof saved.baseUrl === 'string' && saved.baseUrl) { cfg.baseUrl = saved.baseUrl.replace(/\/+$/, ''); }
        if (typeof saved.sourceName === 'string') { cfg.sourceName = saved.sourceName; }
        if (typeof saved.customSourceUrl === 'string') { cfg.customSourceUrl = saved.customSourceUrl; }
        if (typeof saved.allowProxy === 'boolean') { cfg.allowProxy = saved.allowProxy; }
        if (typeof saved.showPosters === 'boolean') { cfg.showPosters = saved.showPosters; }
      }
    } catch (ignore) {}
  }

  function saveCfg() {
    try { w.localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch (ignore) {}
  }

  loadCfg();

  function apiOrigin() {
    if (w.TVResolverHub && w.TVResolverHub.getActiveVodBase) {
      return w.TVResolverHub.getActiveVodBase();
    }
    return statusInfo.usingSameOrigin ? '' : cfg.baseUrl.replace(/\/+$/, '');
  }

  function isMixedContent() {
    if (statusInfo.usingSameOrigin) { return false; }
    return w.location && w.location.protocol === 'https:' && /^http:\/\//i.test(cfg.baseUrl);
  }

  function isInsecureHttp() {
    if (statusInfo.usingSameOrigin) {
      return !!(w.location && w.location.protocol === 'http:');
    }
    return /^http:\/\//i.test(cfg.baseUrl);
  }

  function cancelPending() {
    reqSeq++;
    if (activeReq) {
      try { activeReq.abort(); } catch (ignore) {}
      activeReq = null;
    }
  }

  function classifyHttpError(status, parsed, reqPath) {
    var serverMsg = parsed && parsed.error ? String(parsed.error) : '';
    var isDetail = reqPath && reqPath.indexOf('/detail') >= 0;
    var isTrending = reqPath && (reqPath.indexOf('/trending') >= 0 || reqPath.indexOf('/hot-list') >= 0);
    if (status === 400) {
      if (isDetail) { return 'HTTP 400（影片详情参数错误）：' + (serverMsg || '缺少影片 ID 或片源配置'); }
      if (isTrending) { return 'HTTP 400（榜单 ID 无效）：' + (serverMsg || '请检查榜单参数'); }
      return 'HTTP 400（请求参数无效）：' + (serverMsg || '请检查请求参数');
    }
    if (status === 401) { return 'HTTP 401（未登录或会话过期）：' + (serverMsg || '请先输入访问密码登录'); }
    if (status === 404) { return 'HTTP 404（未找到资源）：' + (serverMsg || '当前片源暂无可播地址'); }
    if (status === 429) { return 'HTTP 429（请求过于频繁）：' + (serverMsg || '请 10 分钟后再试'); }
    if (status === 502) { return 'HTTP 502（推荐或点播上游响应失败）：' + (serverMsg || '上游服务暂时异常'); }
    if (status === 503) { return 'HTTP 503（服务端未配置密码或点播源）：' + (serverMsg || '请检查服务端环境变量'); }
    if (status === 504) { return 'HTTP 504（上游超时）：' + (serverMsg || '连接上游超时'); }
    return 'HTTP ' + status + (serverMsg ? ('：' + serverMsg) : '（请求失败）');
  }

  function rawRequest(fullUrl, method, body, done, keepConcurrent) {
    var id = 0;
    if (!keepConcurrent) {
      cancelPending();
      id = reqSeq;
    }
    var xhr = new XMLHttpRequest();
    if (!keepConcurrent) { activeReq = xhr; }
    try {
      xhr.open(method, fullUrl, true);
      xhr.withCredentials = true;
      xhr.timeout = 15000;
      if (body !== null && body !== undefined) {
        xhr.setRequestHeader('Content-Type', 'application/json');
      }
      xhr.onload = function () {
        if (!keepConcurrent && id !== reqSeq) { return; }
        if (!keepConcurrent) { activeReq = null; }
        statusInfo.lastHttpStatus = xhr.status;
        var parsed = null;
        try { parsed = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
        if (xhr.status === 401) {
          statusInfo.verified = false;
          done(classifyHttpError(401, parsed), parsed, 401);
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          done(classifyHttpError(xhr.status, parsed, fullUrl), parsed, xhr.status);
          return;
        }
        if (!parsed) {
          done('HTTP ' + xhr.status + '：服务返回非 JSON 响应', null, xhr.status);
          return;
        }
        done(null, parsed, xhr.status);
      };
      xhr.onerror = function () {
        if (!keepConcurrent && id !== reqSeq) { return; }
        if (!keepConcurrent) { activeReq = null; }
        statusInfo.lastHttpStatus = 0;
        var msg = statusInfo.usingSameOrigin
          ? '网络连接失败（HTTP 0）：同源后端适配器不可达，请确认服务正在运行。'
          : '跨域或网络失败（HTTP 0）：目标 LibreTV 不允许跨源访问或网络不可达，请通过同源 /api/vod 适配器访问。';
        done(msg, null, 0);
      };
      xhr.ontimeout = function () {
        if (!keepConcurrent && id !== reqSeq) { return; }
        if (!keepConcurrent) { activeReq = null; }
        statusInfo.lastHttpStatus = 0;
        done('请求超时（>15s），请稍后重试。', null, 0);
      };
      xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
    } catch (e) {
      if (!keepConcurrent) { activeReq = null; }
      done('请求异常：' + e.message, null, 0);
    }
  }

  function request(method, path, body, done, keepConcurrent) {
    if (isMixedContent()) {
      statusInfo.mixedContentBlocked = true;
      done('HTTPS 混合内容受限：当前页面为 HTTPS，无法直接请求 HTTP ' + cfg.baseUrl + '。请通过同源 HTTPS 服务访问。', null, 0);
      return;
    }
    statusInfo.mixedContentBlocked = false;
    rawRequest(apiOrigin() + path, method, body, done, keepConcurrent);
  }

  function applyStatusResponse(data, sameOrigin, vodBridge) {
    statusInfo.lastChecked = Date.now();
    statusInfo.reachable = true;
    statusInfo.usingSameOrigin = !!sameOrigin;
    statusInfo.usingVodBridge = !!vodBridge;
    statusInfo.lastError = '';
    statusInfo.app = String(data.app || 'libretv');
    statusInfo.version = String(data.version || '');
    statusInfo.passwordRequired = data.passwordRequired !== false;
    statusInfo.verified = !statusInfo.passwordRequired || !!data.verified;
    statusInfo.upstreamVerified = typeof data.upstreamVerified === 'boolean' ? data.upstreamVerified : statusInfo.verified;
    statusInfo.defaultSources = Array.isArray(data.defaultSources) ? data.defaultSources : [];
    statusInfo.hotLists = Array.isArray(data.hotLists) && data.hotLists.length ? data.hotLists : HOT_LISTS;
  }

  // Probe relative same-origin /api/vod/status first, then same-origin /api/status, then configured baseUrl
  function checkStatus(done) {
    var canTrySameOrigin = !!(w.location && /^https?:$/i.test(w.location.protocol));

    function tryConfigured() {
      statusInfo.usingSameOrigin = false;
      statusInfo.usingVodBridge = false;
      request('GET', '/api/status', null, function (err, data, code) {
        statusInfo.lastChecked = Date.now();
        if (err) {
          statusInfo.reachable = false;
          statusInfo.lastError = err;
          if (done) { done(err, statusInfo, code); }
          return;
        }
        applyStatusResponse(data, false, false);
        if (done) { done(null, statusInfo, 200); }
      }, true);
    }

    if (canTrySameOrigin) {
      rawRequest('/api/vod/status', 'GET', null, function (err, data, code) {
        if (!err && data && typeof data.passwordRequired === 'boolean') {
          applyStatusResponse(data, true, true);
          if (done) { done(null, statusInfo, code || 200); }
          return;
        }
        // Fallback for standalone vod-lite or direct same-origin LibreTV deployment
        rawRequest('/api/status', 'GET', null, function (err2, data2, code2) {
          if (!err2 && data2 && typeof data2.passwordRequired === 'boolean') {
            applyStatusResponse(data2, true, false);
            if (done) { done(null, statusInfo, code2 || 200); }
          } else {
            tryConfigured();
          }
        }, true);
      }, true);
    } else {
      tryConfigured();
    }
  }

  function login(password, done) {
    if (!password) {
      if (done) { done('请输入 LibreTV 访问密码', null, 400); }
      return;
    }
    var authPath = statusInfo.usingVodBridge ? '/api/vod/auth' : '/api/auth';
    request('POST', authPath, { password: String(password) }, function (err, data, code) {
      if (err) { if (done) { done(err, data, code); } return; }
      if (data && data.success) {
        statusInfo.verified = true;
        statusInfo.upstreamVerified = true;
        statusInfo.reachable = true;
        if (Array.isArray(data.defaultSources) && data.defaultSources.length) {
          statusInfo.defaultSources = data.defaultSources;
        }
        if (data.version) { statusInfo.version = String(data.version); }
        if (done) { done(null, data, code || 200); }
      } else {
        if (done) { done((data && data.error) || '登录失败', data, code); }
      }
    }, true);
  }

  function logout(done) {
    var authPath = statusInfo.usingVodBridge ? '/api/vod/auth' : '/api/auth';
    request('DELETE', authPath, null, function (err) {
      statusInfo.verified = false;
      if (done) { done(err); }
    }, true);
  }

  function isVodLite() {
    return statusInfo.app === 'home-tv-vod-lite';
  }

  function posterUrl(rawCover) {
    var clean = w.TV ? w.TV.url(rawCover) : String(rawCover || '');
    if (!clean) { return ''; }
    var re = /(doubanio\.com|doubanio\.viki\.moe|bdstatic\.com|hongniuzyimage\.com|mdzypic\.com|guangsuimage\.com|bdzyimg\d*\.com)/i;
    if (statusInfo.usingVodBridge && re.test(clean)) {
      return '/api/vod/poster?url=' + encodeURIComponent(clean);
    }
    if (statusInfo.usingSameOrigin && !isVodLite() && re.test(clean)) {
      return '/api/proxy?url=' + encodeURIComponent(clean);
    }
    return clean;
  }

  function hotListLabel(id) {
    var i;
    var lists = statusInfo.hotLists || HOT_LISTS;
    for (i = 0; i < lists.length; i++) {
      if (lists[i].id === id) { return lists[i].label; }
    }
    return id;
  }

  // Verified LibreTV v2.24.3 Hot List API:
  //   Same-origin bridge -> GET /api/vod/trending?id=<hotListId>
  //   Upstream LibreTV   -> GET /api/hot-list?id=<hotListId>
  // Maps exact fields: id, title, cover (poster field is `cover`), rating, isTv
  function getHotList(listId, done) {
    var id = String(listId || 'douban_movie_weekly');
    var path = statusInfo.usingVodBridge
      ? ('/api/vod/trending?id=' + encodeURIComponent(id))
      : ('/api/hot-list?id=' + encodeURIComponent(id));
    request('GET', path, null, function (err, data, code) {
      if (err) { done(err, [], code); return; }
      var raw = Array.isArray(data.items) ? data.items : [];
      var items = raw.map(function (x) {
        var cover = w.TV ? w.TV.url(x.cover) : String(x.cover || '');
        var isTv = !!x.isTv;
        return {
          id: String(x.id || ''),
          title: String(x.title || '未命名'),
          cover: cover,
          poster: posterUrl(cover),
          rating: x.rating !== undefined && x.rating !== null ? String(x.rating) : '',
          isTv: isTv,
          typeName: isTv ? '剧集 / 综艺' : '电影'
        };
      });
      done(null, items, code || 200);
    }, true);
  }

  // Backward-compatible alias
  function getTrending(listIdOrType, doneOrTag, pageSize, maybeDone) {
    var cb = typeof doneOrTag === 'function' ? doneOrTag : maybeDone;
    var id = listIdOrType === 'tv' ? 'douban_tv_chinese'
      : (listIdOrType === 'movie' || !listIdOrType ? 'douban_movie_weekly' : String(listIdOrType));
    getHotList(id, cb);
  }

  function resolveAuthorizedSources() {
    var list = [];
    if (statusInfo.defaultSources.length) {
      list = statusInfo.defaultSources.filter(function (s) { return s && (s.url || isVodLite()); });
    }
    if (!list.length && cfg.customSourceUrl && /^https?:\/\//i.test(cfg.customSourceUrl)) {
      list.push({
        key: 'authorized_default',
        name: cfg.sourceName || DEFAULT_SOURCE_NAME,
        url: cfg.customSourceUrl,
        isAdult: false
      });
    }
    return list;
  }

  function parseEpisodes(rawEpisodes) {
    var out = [];
    if (!Array.isArray(rawEpisodes)) { return out; }
    rawEpisodes.forEach(function (entry, idx) {
      var str = String(entry || '').replace(/^\s+|\s+$/g, '');
      if (!str) { return; }
      var pos = str.indexOf('$');
      var name = pos >= 0 ? str.slice(0, pos) : ('第 ' + (idx + 1) + ' 集');
      var url = pos >= 0 ? str.slice(pos + 1) : str;
      url = w.TV ? w.TV.url(url) : url;
      if (!url) { return; }
      out.push({ name: name, url: url });
    });
    return out;
  }

  function search(keyword, done, sourceKey) {
    var wd = String(keyword || '').replace(/^\s+|\s+$/g, '');
    if (!wd) { done('请输入片名关键词', [], 400); return; }

    function handleSearchResult(err, data, code, fallbackName) {
      if (err) { done(err, [], code); return; }
      var rawList = Array.isArray(data.list) ? data.list : [];
      var items = rawList.map(function (x) {
        var pic = w.TV ? w.TV.url(x.pic || x.vod_pic) : '';
        return {
          vodId: String(x.vodId || x.vod_id || ''),
          name: String(x.name || x.vod_name || '未命名影片'),
          pic: pic,
          poster: posterUrl(pic),
          typeName: String(x.typeName || x.type_name || ''),
          year: String(x.year || x.vod_year || ''),
          area: String(x.area || ''),
          remarks: String(x.remarks || ''),
          sourceKey: String(x.sourceKey || ''),
          sourceName: String(x.sourceName || fallbackName || DEFAULT_SOURCE_NAME),
          sourceUrl: String(x.sourceUrl || '')
        };
      });
      done(null, items, code || 200, data.failures || [], data.searchedSources || []);
    }

    if (statusInfo.usingVodBridge) {
      var payload = { wd: wd };
      if (sourceKey && sourceKey !== 'all') { payload.sourceKey = String(sourceKey); }
      request('POST', '/api/vod/search', payload, function (err, data, code) {
        handleSearchResult(err, data, code, DEFAULT_SOURCE_NAME);
      });
      return;
    }

    if (isVodLite()) {
      var srcKey = (sourceKey && sourceKey !== 'all') ? sourceKey : ((statusInfo.defaultSources[0] && statusInfo.defaultSources[0].key) || '');
      request('GET', '/api/search?wd=' + encodeURIComponent(wd) + (srcKey ? ('&source=' + encodeURIComponent(srcKey)) : ''), null, function (err, data, code) {
        handleSearchResult(err, data, code, DEFAULT_SOURCE_NAME);
      });
      return;
    }

    var allSources = resolveAuthorizedSources();
    var sources = (sourceKey && sourceKey !== 'all')
      ? allSources.filter(function (s) { return s.key === sourceKey; })
      : allSources;
    if (!sources.length) {
      done('未检测到已授权点播源。请先登录 LibreTV。', [], 503);
      return;
    }
    request('POST', '/api/search', { wd: wd, sources: sources, filterAdult: true }, function (err, data, code) {
      handleSearchResult(err, data, code, sources[0].name);
    });
  }

  function findSourceForItem(item) {
    var sources = resolveAuthorizedSources();
    var i;
    for (i = 0; i < sources.length; i++) {
      if (sources[i].key === item.sourceKey || sources[i].name === item.sourceName) {
        return sources[i];
      }
    }
    if (item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)) {
      return { key: item.sourceKey || 'src', name: item.sourceName || DEFAULT_SOURCE_NAME, url: item.sourceUrl, isAdult: false };
    }
    return sources[0] || null;
  }

  function getDetail(item, done) {
    if (!item) { done('缺少影片对象', null, 400); return; }
    var vodId = String(item.vodId || item.mediaId || '').replace(/^\s+|\s+$/g, '');
    if (!vodId || /^(undefined|null)$/i.test(vodId)) {
      done('HTTP 400（影片详情参数错误）：缺少有效的影片 ID，无法请求详情', null, 400);
      return;
    }
    var src = findSourceForItem(item);
    var srcKey = String(item.sourceKey || (src && src.key) || '').replace(/^\s+|\s+$/g, '');
    var srcName = String(item.sourceName || (src && src.name) || DEFAULT_SOURCE_NAME);
    var path;

    if (statusInfo.usingVodBridge) {
      path = '/api/vod/detail?id=' + encodeURIComponent(vodId) +
        (srcKey ? ('&sourceKey=' + encodeURIComponent(srcKey)) : '') +
        (srcName ? ('&sourceName=' + encodeURIComponent(srcName)) : '') +
        (src ? ('&source=' + encodeURIComponent(JSON.stringify(src))) : '');
    } else if (isVodLite()) {
      path = '/api/detail?id=' + encodeURIComponent(vodId) + '&source=' + encodeURIComponent(srcKey);
    } else {
      if (!src) { done('HTTP 400（影片详情参数错误）：缺少该影片对应的源配置', null, 400); return; }
      srcName = src.name || srcName;
      path = '/api/detail?id=' + encodeURIComponent(vodId) + '&source=' + encodeURIComponent(JSON.stringify(src));
    }

    request('GET', path, null, function (err, data, code) {
      if (err) { done(err, null, code); return; }
      var info = data.videoInfo || {};
      var cover = w.TV ? w.TV.url(info.cover || item.pic) : '';
      var detail = {
        vodId: vodId,
        sourceKey: data.sourceKey || srcKey,
        sourceName: String(info.sourceName || data.sourceName || srcName),
        sourceConfig: data.sourceConfig || src || null,
        resolverId: data.resolverId || '',
        title: String(info.title || item.name),
        cover: cover,
        poster: posterUrl(cover),
        desc: String(info.desc || '').replace(/<[^>]+>/g, '').slice(0, 800),
        typeName: String(info.typeName || item.typeName || ''),
        year: String(info.year || item.year || ''),
        area: String(info.area || item.area || ''),
        director: String(info.director || ''),
        actor: String(info.actor || ''),
        remarks: String(info.remarks || item.remarks || ''),
        episodes: parseEpisodes(data.episodes)
      };
      done(null, detail, code || 200);
    }, true);
  }

  // Direct media playback by default (zero ECS video proxy!)
  function playbackUrl(directUrl) {
    if (cfg.allowProxy && statusInfo.verified && directUrl && !statusInfo.usingSameOrigin) {
      return cfg.baseUrl.replace(/\/+$/, '') + '/api/proxy?url=' + encodeURIComponent(directUrl);
    }
    return directUrl;
  }

  w.LibreTVAdapter = {
    DEFAULT_BASE: DEFAULT_BASE,
    DEFAULT_SOURCE_NAME: DEFAULT_SOURCE_NAME,
    HOT_LISTS: HOT_LISTS,
    hotListLabel: hotListLabel,
    config: function () { return { baseUrl: cfg.baseUrl, sourceName: cfg.sourceName, customSourceUrl: cfg.customSourceUrl, allowProxy: cfg.allowProxy, showPosters: cfg.showPosters }; },
    setConfig: function (next) {
      if (next && typeof next.baseUrl === 'string') {
        var cleaned = next.baseUrl.replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
        if (/^https?:\/\/[^\s<>]+$/i.test(cleaned)) { cfg.baseUrl = cleaned; }
      }
      if (next && typeof next.sourceName === 'string') { cfg.sourceName = next.sourceName.replace(/^\s+|\s+$/g, ''); }
      if (next && typeof next.customSourceUrl === 'string') { cfg.customSourceUrl = next.customSourceUrl.replace(/^\s+|\s+$/g, ''); }
      if (next && typeof next.allowProxy === 'boolean') { cfg.allowProxy = next.allowProxy; }
      if (next && typeof next.showPosters === 'boolean') { cfg.showPosters = next.showPosters; }
      saveCfg();
    },
    status: function () { return statusInfo; },
    webUrl: function () {
      var base = cfg.baseUrl + '/';
      if (isVodLite() && w.location && /^https?:\/\//i.test(w.location.href)) {
        return base + '?home=' + encodeURIComponent(w.location.href);
      }
      return base;
    },
    posterUrl: posterUrl,
    isMixedContent: isMixedContent,
    isInsecureHttp: isInsecureHttp,
    cancel: cancelPending,
    checkStatus: checkStatus,
    login: login,
    logout: logout,
    getHotList: getHotList,
    getTrending: getTrending,
    search: search,
    getDetail: getDetail,
    playbackUrl: playbackUrl,
    sources: resolveAuthorizedSources
  };
}(window));
