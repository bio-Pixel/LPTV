/* Pan Home TV | Dual-Resolver (Cloud + Intel i3 Local) & Delivery Route Hub (Direct / LAN Relay / LAN Prebuffer) | Strict ES5 */
(function (w) {
  'use strict';

  var PREF_KEY = 'home-tv-resolver-pref-v1';
  var DEFAULT_LOCAL_GW = 'http://192.168.10.70:8081';

  var state = {
    resolverPref: 'auto',         // 'auto' | 'local-i3' | 'cloud'
    activeResolver: 'cloud',      // 'local-i3' | 'cloud'
    deliveryMode: 'direct',       // 'direct' | 'lan_relay' | 'lan_prebuffer'
    prebufferProfile: 'balanced', // 'fast' | 'balanced' | 'stable' | 'extended'
    localGatewayUrl: DEFAULT_LOCAL_GW,
    localCooldownUntil: 0,
    lastFallbackNotice: '',
    localHealth: {
      id: 'local-i3',
      name: 'Intel i3 本地解析',
      available: false,
      verified: false,
      latencyMs: null,
      lastSuccessAt: 0,
      lastError: '未测试',
      stats: null
    },
    cloudHealth: {
      id: 'cloud',
      name: '阿里云远程解析',
      available: false,
      verified: false,
      latencyMs: null,
      lastSuccessAt: 0,
      lastError: '未测试'
    },
    activeLanSession: null // { sessionId, token, streamUrl, originalUrl, mode, profile }
  };

  var listeners = [];

  function emit(tag, payload) {
    listeners.forEach(function (fn) {
      try { fn(tag, payload); } catch (ignore) {}
    });
  }

  function loadPrefs() {
    try {
      var saved = JSON.parse(w.localStorage.getItem(PREF_KEY) || '{}');
      if (saved.resolverPref === 'auto' || saved.resolverPref === 'local-i3' || saved.resolverPref === 'cloud') {
        state.resolverPref = saved.resolverPref;
      }
      if (saved.deliveryMode === 'direct' || saved.deliveryMode === 'lan_relay' || saved.deliveryMode === 'lan_prebuffer') {
        state.deliveryMode = saved.deliveryMode;
      }
      if (saved.prebufferProfile === 'fast' || saved.prebufferProfile === 'balanced' || saved.prebufferProfile === 'stable' || saved.prebufferProfile === 'extended') {
        state.prebufferProfile = saved.prebufferProfile;
      }
      if (saved.localGatewayUrl && /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1|localhost)/i.test(saved.localGatewayUrl)) {
        state.localGatewayUrl = saved.localGatewayUrl.replace(/\/+$/, '');
      }
    } catch (ignore) {}
    // If page itself is served from the local gateway, default activeResolver to local-i3
    try {
      if (w.location && /^192\.168\.|^10\.|^127\.0\.0\.1|^localhost/i.test(w.location.hostname || '')) {
        state.localGatewayUrl = w.location.origin;
        if (state.resolverPref !== 'cloud') {
          state.activeResolver = 'local-i3';
        }
      }
    } catch (ignore) {}
  }

  function savePrefs() {
    try {
      w.localStorage.setItem(PREF_KEY, JSON.stringify({
        resolverPref: state.resolverPref,
        deliveryMode: state.deliveryMode,
        prebufferProfile: state.prebufferProfile,
        localGatewayUrl: state.localGatewayUrl
      }));
    } catch (ignore) {}
  }

  function isServedFromLocalGateway() {
    try {
      return !!(w.location && /^192\.168\.|^10\.|^127\.0\.0\.1|^localhost/i.test(w.location.hostname || ''));
    } catch (ignore) {
      return false;
    }
  }

  function getCloudBase() {
    if (!isServedFromLocalGateway()) { return ''; }
    return 'http://8.145.55.35:8081';
  }

  function getLocalBase() {
    if (isServedFromLocalGateway()) { return ''; }
    return state.localGatewayUrl;
  }

  function getActiveVodBase() {
    if (state.resolverPref === 'cloud') {
      state.activeResolver = 'cloud';
      return getCloudBase();
    }
    if (state.resolverPref === 'local-i3') {
      state.activeResolver = 'local-i3';
      return getLocalBase();
    }
    // If page itself is already served by the local Intel i3 gateway, ALWAYS stay same-origin in auto mode!
    if (isServedFromLocalGateway()) {
      state.activeResolver = 'local-i3';
      return '';
    }
    // Auto mode from cloud page: prefer local-i3 ONLY when verified available and not in cooldown
    if (state.localHealth.available && state.localHealth.verified && Date.now() >= state.localCooldownUntil) {
      state.activeResolver = 'local-i3';
      return getLocalBase();
    }
    state.activeResolver = 'cloud';
    return getCloudBase();
  }

  function xhrJson(method, url, body, timeoutMs, cb) {
    var xhr = new XMLHttpRequest();
    var t0 = Date.now();
    try {
      xhr.open(method, url, true);
      xhr.timeout = timeoutMs || 4500;
      if (body !== null && body !== undefined) {
        xhr.setRequestHeader('Content-Type', 'application/json');
      }
      xhr.onload = function () {
        var latency = Date.now() - t0;
        var data = null;
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
        if (xhr.status >= 200 && xhr.status < 300 && data) {
          cb(null, data, latency, xhr.status);
        } else {
          cb((data && data.error) || ('HTTP ' + xhr.status), data, latency, xhr.status);
        }
      };
      xhr.onerror = function () { cb('网络不可达或受 CORS/混合内容限制', null, Date.now() - t0, 0); };
      xhr.ontimeout = function () { cb('连接超时', null, Date.now() - t0, 0); };
      xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
    } catch (e) {
      cb(e.message || '请求异常', null, Date.now() - t0, 0);
    }
  }

  function testLocal(cb) {
    // Mixed-content guard: HTTPS page cannot call plain HTTP LAN IP directly
    try {
      if (w.location && w.location.protocol === 'https:' && state.localGatewayUrl.indexOf('http://') === 0) {
        state.localHealth.available = false;
        state.localHealth.verified = false;
        state.localHealth.lastError = '当前为 HTTPS 页面，浏览器拦截对 HTTP 局域网地址的直连请求';
        emit('health', state);
        if (cb) { cb(state.localHealth); }
        return;
      }
    } catch (ignore) {}

    xhrJson('GET', getLocalBase() + '/api/gateway/health', null, 3500, function (err, data, latency) {
      if (!err && data && data.ok) {
        state.localHealth.available = !!data.reachable;
        state.localHealth.verified = !!data.libreTvVerified;
        state.localHealth.latencyMs = latency;
        state.localHealth.lastSuccessAt = Date.now();
        state.localHealth.lastError = data.lastError || '';
        state.localHealth.stats = data;
        state.localCooldownUntil = 0;
        if (state.resolverPref === 'auto' && state.localHealth.available && state.localHealth.verified) {
          state.activeResolver = 'local-i3';
        }
      } else {
        state.localHealth.available = false;
        state.localHealth.verified = false;
        state.localHealth.latencyMs = latency;
        state.localHealth.lastError = err || '本地网关未启动';
        if (state.resolverPref === 'auto') {
          state.activeResolver = 'cloud';
        }
      }
      emit('health', state);
      if (cb) { cb(state.localHealth); }
    });
  }

  function testCloud(cb) {
    xhrJson('GET', getCloudBase() + '/api/vod/status', null, 5000, function (err, data, latency) {
      if (!err && data && data.reachable) {
        state.cloudHealth.available = true;
        state.cloudHealth.verified = !!data.verified;
        state.cloudHealth.latencyMs = latency;
        state.cloudHealth.lastSuccessAt = Date.now();
        state.cloudHealth.lastError = '';
      } else {
        state.cloudHealth.available = false;
        state.cloudHealth.verified = false;
        state.cloudHealth.latencyMs = latency;
        state.cloudHealth.lastError = err || '云端解析不可达';
      }
      emit('health', state);
      if (cb) { cb(state.cloudHealth); }
    });
  }

  function autoPickFastest(cb) {
    var pending = 2;
    function finish() {
      pending--;
      if (pending > 0) { return; }
      if (state.localHealth.available && state.localHealth.verified) {
        if (!state.cloudHealth.available || (state.localHealth.latencyMs || 9999) <= (state.cloudHealth.latencyMs || 9999) + 20) {
          state.activeResolver = 'local-i3';
        } else {
          state.activeResolver = 'cloud';
        }
      } else {
        state.activeResolver = 'cloud';
      }
      emit('health', state);
      if (cb) { cb(state); }
    }
    testLocal(finish);
    testCloud(finish);
  }

  function closeActiveLanSession() {
    if (!state.activeLanSession) { return; }
    var s = state.activeLanSession;
    state.activeLanSession = null;
    xhrJson('DELETE', getLocalBase() + '/api/lan/session/' + encodeURIComponent(s.sessionId) + '?token=' + encodeURIComponent(s.token), null, 2000, function () {});
  }

  /**
   * Resolve delivery URL for a playback operation according to selected deliveryMode:
   * - direct: returns rawUrl immediately (Mode A)
   * - lan_relay / lan_prebuffer: creates scoped Intel i3 session (Mode B / Mode C),
   *   automatically falling back to direct playback on failure with 60s cooldown!
   */
  function resolveDeliveryUrl(rawUrl, opts, cb) {
    opts = opts || {};
    var mode = opts.deliveryMode || state.deliveryMode;
    if (!rawUrl || mode === 'direct' || Date.now() < state.localCooldownUntil) {
      cb({ url: rawUrl, deliveryMode: 'direct', viaLocalGateway: false, fallbackNotice: '' });
      return;
    }

    var gwMode = mode === 'lan_prebuffer' ? 'prebuffer' : 'relay';
    var profile = opts.prebufferProfile || state.prebufferProfile || 'balanced';
    closeActiveLanSession();

    xhrJson('POST', getLocalBase() + '/api/lan/session', {
      url: rawUrl,
      mode: gwMode,
      profile: profile
    }, 3500, function (err, data) {
      if (!err && data && data.ok && data.streamUrl) {
        state.activeLanSession = {
          sessionId: data.sessionId,
          token: data.token,
          streamUrl: data.streamUrl,
          originalUrl: rawUrl,
          mode: gwMode,
          profile: profile
        };
        cb({
          url: data.streamUrl,
          originalUrl: rawUrl,
          deliveryMode: mode,
          prebufferProfile: profile,
          viaLocalGateway: true,
          fallbackNotice: ''
        });
        return;
      }
      // Automatic fallback to Direct mode with 60s cooldown (never ping-pong or route video via Alibaba Cloud!)
      state.localCooldownUntil = Date.now() + 60000;
      state.localHealth.available = false;
      state.localHealth.lastError = err || '本地网关不可用';
      state.lastFallbackNotice = '本地线路不可用，已切换至直连模式';
      emit('fallback', { reason: state.localHealth.lastError, notice: state.lastFallbackNotice });
      cb({
        url: rawUrl,
        originalUrl: rawUrl,
        deliveryMode: 'direct',
        viaLocalGateway: false,
        fallbackNotice: state.lastFallbackNotice
      });
    });
  }

  loadPrefs();
  if (isServedFromLocalGateway()) {
    w.setTimeout(function () { testLocal(); }, 50);
  }

  w.TVResolverHub = {
    getState: function () { return state; },
    getActiveVodBase: getActiveVodBase,
    getLocalBase: getLocalBase,
    getCloudBase: getCloudBase,
    setResolverPref: function (pref) {
      if (pref === 'auto' || pref === 'local-i3' || pref === 'cloud') {
        state.resolverPref = pref;
        getActiveVodBase();
        savePrefs();
        emit('pref', state);
      }
    },
    setDeliveryMode: function (mode) {
      if (mode === 'direct' || mode === 'lan_relay' || mode === 'lan_prebuffer') {
        state.deliveryMode = mode;
        savePrefs();
        emit('pref', state);
      }
    },
    setPrebufferProfile: function (prof) {
      if (prof === 'fast' || prof === 'balanced' || prof === 'stable' || prof === 'extended') {
        state.prebufferProfile = prof;
        savePrefs();
        emit('pref', state);
      }
    },
    setLocalGatewayUrl: function (url) {
      var clean = String(url || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
      if (/^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1|localhost)/i.test(clean)) {
        state.localGatewayUrl = clean;
        state.localCooldownUntil = 0;
        savePrefs();
        emit('pref', state);
        return true;
      }
      return false;
    },
    testLocal: testLocal,
    testCloud: testCloud,
    autoPickFastest: autoPickFastest,
    resolveDeliveryUrl: resolveDeliveryUrl,
    closeActiveLanSession: closeActiveLanSession,
    onChange: function (fn) {
      if (typeof fn === 'function' && listeners.indexOf(fn) < 0) { listeners.push(fn); }
    }
  };
}(window));
