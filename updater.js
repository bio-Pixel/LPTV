/* Home TV 2.0 | Remote Channel Database Versioning, Safe Updater & SW Manager | ES5 */
(function (w, d) {
  'use strict';

  var APP_VERSION = '3.0.0';
  var CFG_KEY = 'home-tv-update-config';
  var META_KEY = 'home-tv-update-meta';
  var LAST_GOOD_KEY = 'home-tv-last-good-channels';
  var DELETED_KEY = 'home-tv-deleted-channels';
  var CUSTOM_NUM_KEY = 'home-tv-custom-numbers';

  var config = { baseUrl: '' };
  var meta = {
    appVersion: APP_VERSION,
    channelVersion: '',
    checkedAt: 0,
    updatedAt: 0,
    remoteAppVersion: '',
    remoteChannelVersion: '',
    remoteNotes: '',
    channelsUrl: 'data/channels.json'
  };
  var busy = false;
  var listeners = [];

  function readJSON(k, fallback) {
    try {
      var raw = w.localStorage.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch (ignore) {
      return fallback;
    }
  }

  function writeJSON(k, val) {
    try {
      w.localStorage.setItem(k, JSON.stringify(val));
      return true;
    } catch (ignore) {
      return false;
    }
  }

  config = readJSON(CFG_KEY, config);
  meta = readJSON(META_KEY, meta);
  if (!meta.channelsUrl) { meta.channelsUrl = 'data/channels.json'; }

  function emit(type, detail) {
    var i;
    for (i = 0; i < listeners.length; i++) {
      try { listeners[i](type, detail || {}); } catch (ignore) {}
    }
  }

  function el(id) { return d.getElementById(id); }

  function normalizeBase(raw) {
    var s = String(raw || '').replace(/^\s+|\s+$/g, '');
    if (!s || s === './' || s === '.') { return ''; }
    if (!/^https?:\/\/[^\s<>]+$/i.test(s)) { return null; }
    return s.replace(/\/+$/, '');
  }

  function resolveUrl(relPath) {
    var base = config.baseUrl ? (config.baseUrl + '/') : './';
    var clean = String(relPath || '').replace(/^\/+/, '');
    if (/^https?:\/\//i.test(relPath)) { return relPath; }
    return base + clean;
  }

  function currentChannelVersion() {
    if (w.TVPlayer && w.TVPlayer.catalogVersion) {
      return w.TVPlayer.catalogVersion() || meta.channelVersion || 'family-74-v2.0';
    }
    return meta.channelVersion || 'family-74-v2.0';
  }

  function getDeletedKeys() {
    var arr = readJSON(DELETED_KEY, []);
    return Array.isArray(arr) ? arr : [];
  }

  function recordUserDeletion(key) {
    if (!key) { return; }
    var arr = getDeletedKeys();
    if (arr.indexOf(key) < 0) {
      arr.push(key);
      writeJSON(DELETED_KEY, arr.slice(-500));
    }
  }

  function clearDeletedList() {
    writeJSON(DELETED_KEY, []);
  }

  function getCustomNumbers() {
    var obj = readJSON(CUSTOM_NUM_KEY, {});
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
  }

  function recordCustomNumber(key, num) {
    if (!key || !isFinite(num) || num < 1 || num > 9999) { return; }
    var obj = getCustomNumbers();
    obj[key] = Math.floor(num);
    writeJSON(CUSTOM_NUM_KEY, obj);
  }

  function saveLastGoodSnapshot() {
    if (!w.TVPlayer || !w.TVPlayer.items) { return false; }
    var snap = {
      savedAt: Date.now(),
      version: currentChannelVersion(),
      items: w.TVPlayer.items()
    };
    return writeJSON(LAST_GOOD_KEY, snap);
  }

  function getLastGoodSnapshot() {
    var snap = readJSON(LAST_GOOD_KEY, null);
    return (snap && Array.isArray(snap.items) && snap.items.length) ? snap : null;
  }

  function hasNewChannelVersion() {
    var cur = currentChannelVersion();
    if (!meta.remoteChannelVersion || meta.remoteChannelVersion === cur) { return false; }
    if (meta.remoteLegacyVersion && meta.remoteLegacyVersion === cur) { return false; }
    return true;
  }

  function hasNewAppVersion() {
    return !!(meta.remoteAppVersion && meta.remoteAppVersion !== APP_VERSION);
  }

  function fetchJSON(url, done) {
    var xhr = new XMLHttpRequest();
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    xhr.open('GET', url + sep + 't=' + Date.now(), true);
    xhr.timeout = 10000;
    xhr.onload = function () {
      if (xhr.status < 200 || xhr.status >= 300) {
        done('服务器返回 HTTP ' + xhr.status);
        return;
      }
      if (xhr.responseText.length > 2097152) {
        done('更新数据过大（超过 2 MB）');
        return;
      }
      try {
        done(null, JSON.parse(xhr.responseText));
      } catch (e) {
        done('更新文件格式无效');
      }
    };
    xhr.onerror = function () {
      done('无法连接更新地址（网络不可达或跨域受限），继续使用本机缓存频道库。');
    };
    xhr.ontimeout = function () {
      done('检查更新超时，继续使用本机缓存频道库。');
    };
    try {
      xhr.send();
    } catch (e) {
      done('请求更新失败，继续使用本机缓存。');
    }
  }

  function checkForUpdates(done) {
    if (busy) { return; }
    busy = true;
    emit('checking');
    fetchJSON(resolveUrl('data/version.json'), function (err, data) {
      busy = false;
      if (err) {
        emit('error', { message: err });
        if (done) { done(err); }
        return;
      }
      meta.checkedAt = Date.now();
      meta.remoteAppVersion = String(data.appVersion || APP_VERSION);
      meta.remoteChannelVersion = String(data.channelVersion || '');
      meta.remoteLegacyVersion = String(data.legacyVersion || '');
      meta.remoteNotes = String(data.notes || '').slice(0, 200);
      if (data.channelsUrl) { meta.channelsUrl = String(data.channelsUrl); }
      writeJSON(META_KEY, meta);
      emit('checked', {
        hasChannelUpdate: hasNewChannelVersion(),
        hasAppUpdate: hasNewAppVersion(),
        remote: data
      });
      if (done) { done(null, data); }
    });
  }

  function applyChannelUpdate(done) {
    if (busy) { return; }
    busy = true;
    emit('updating');
    fetchJSON(resolveUrl(meta.channelsUrl || 'data/channels.json'), function (err, data) {
      busy = false;
      if (err) {
        emit('error', { message: err });
        if (done) { done(err); }
        return;
      }
      if (!data || !Array.isArray(data.items) || !data.items.length) {
        var msg = '远程频道库为空或格式无效，已保留当前频道库。';
        emit('error', { message: msg });
        if (done) { done(msg); }
        return;
      }
      // Backup current working catalog before merging
      saveLastGoodSnapshot();
      try {
        var result = w.TVPlayer.mergeRemoteCatalog(data, {
          deletedKeys: getDeletedKeys(),
          customNumbers: getCustomNumbers()
        });
        meta.channelVersion = String(data.version || meta.remoteChannelVersion || currentChannelVersion());
        meta.remoteChannelVersion = meta.channelVersion;
        meta.updatedAt = Date.now();
        writeJSON(META_KEY, meta);
        emit('updated', result);
        if (done) { done(null, result); }
      } catch (e) {
        var failMsg = '更新合并失败：' + e.message + '，已保持原片库。';
        emit('error', { message: failMsg });
        if (done) { done(failMsg); }
      }
    });
  }

  function rollbackLastGood() {
    var snap = getLastGoodSnapshot();
    if (!snap || !w.TVPlayer || !w.TVPlayer.restoreSnapshot) {
      return { ok: false, message: '尚未保存可回滚的上次可用频道库。' };
    }
    w.TVPlayer.restoreSnapshot(snap);
    meta.channelVersion = snap.version || meta.channelVersion;
    writeJSON(META_KEY, meta);
    emit('rolledBack', snap);
    return { ok: true, count: snap.items.length, version: snap.version };
  }

  var swStatus = '未检测';

  function registerServiceWorker() {
    var secure = w.location.protocol === 'https:' ||
      w.location.hostname === 'localhost' ||
      w.location.hostname === '127.0.0.1';
    if (!('serviceWorker' in navigator)) {
      swStatus = '当前浏览器不支持 Service Worker，已启用 localStorage 本地缓存';
      emit('sw', { status: swStatus });
      return;
    }
    if (!secure) {
      swStatus = '局域网 HTTP 模式（离线壳需 HTTPS；频道库已通过 localStorage 本地缓存）';
      emit('sw', { status: swStatus });
      return;
    }
    navigator.serviceWorker.register('./service-worker.js').then(function () {
      swStatus = '离线应用壳已就绪（缓存界面与频道库，不缓存直播流）';
      emit('sw', { status: swStatus });
    }).catch(function () {
      swStatus = '离线应用壳注册受限，已降级为 localStorage 本地缓存';
      emit('sw', { status: swStatus });
    });
  }

  function clearShellCache(done) {
    if (!('caches' in w)) {
      if (done) { done('当前环境无浏览器壳缓存'); }
      return;
    }
    w.caches.keys().then(function (names) {
      var targets = names.filter(function (n) { return n.indexOf('home-tv-shell-') === 0; });
      return Promise.all(targets.map(function (n) { return w.caches.delete(n); }));
    }).then(function () {
      if (done) { done('已清理离线应用壳缓存，刷新页面将重新加载最新界面。'); }
    }).catch(function () {
      if (done) { done('清理缓存失败，请重试。'); }
    });
  }

  w.TVUpdater = {
    appVersion: function () { return APP_VERSION; },
    channelVersion: currentChannelVersion,
    meta: function () { return meta; },
    getBaseUrl: function () { return config.baseUrl || ''; },
    setBaseUrl: function (raw) {
      var norm = normalizeBase(raw);
      if (norm === null) { return false; }
      config.baseUrl = norm;
      writeJSON(CFG_KEY, config);
      emit('config');
      return true;
    },
    hasNewChannelVersion: hasNewChannelVersion,
    hasNewAppVersion: hasNewAppVersion,
    checkForUpdates: checkForUpdates,
    applyChannelUpdate: applyChannelUpdate,
    saveLastGoodSnapshot: saveLastGoodSnapshot,
    getLastGoodSnapshot: getLastGoodSnapshot,
    rollbackLastGood: rollbackLastGood,
    recordUserDeletion: recordUserDeletion,
    getDeletedKeys: getDeletedKeys,
    clearDeletedList: clearDeletedList,
    recordCustomNumber: recordCustomNumber,
    getCustomNumbers: getCustomNumbers,
    swStatus: function () { return swStatus; },
    clearShellCache: clearShellCache,
    onEvent: function (fn) {
      if (typeof fn === 'function' && listeners.indexOf(fn) < 0) {
        listeners.push(fn);
      }
    }
  };

  // Wire Settings -> Channels & Updates UI if present
  function bindSettingsUI() {
    var baseInput = el('update-base-url');
    if (baseInput) { baseInput.value = config.baseUrl || ''; }

    function refreshPanel(msg) {
      if (el('ver-app')) { el('ver-app').textContent = APP_VERSION; }
      if (el('ver-channels')) { el('ver-channels').textContent = currentChannelVersion(); }
      if (el('ver-remote')) {
        el('ver-remote').textContent = meta.remoteChannelVersion
          ? (meta.remoteAppVersion + ' / ' + meta.remoteChannelVersion)
          : '尚未检查';
      }
      if (el('sw-status-text')) { el('sw-status-text').textContent = swStatus; }
      if (el('rollback-channels')) { el('rollback-channels').disabled = !getLastGoodSnapshot(); }
      if (el('apply-channel-update')) {
        el('apply-channel-update').hidden = !meta.remoteChannelVersion;
      }
      if (msg && el('update-status')) { el('update-status').textContent = msg; }
      // Update subtle badge on Home screen if an update is detected
      var homeDot = el('home-update-pill');
      if (homeDot) {
        if (hasNewChannelVersion() || hasNewAppVersion()) {
          homeDot.hidden = false;
          homeDot.textContent = hasNewChannelVersion()
            ? ('发现频道库更新 · ' + meta.remoteChannelVersion)
            : ('发现新版界面 · v' + meta.remoteAppVersion);
        } else {
          homeDot.hidden = true;
        }
      }
    }

    if (el('save-update-base')) {
      el('save-update-base').onclick = function () {
        if (!baseInput) { return; }
        if (w.TVUpdater.setBaseUrl(baseInput.value)) {
          refreshPanel(config.baseUrl ? ('已保存更新源：' + config.baseUrl) : '已恢复为同源站点更新（./）');
        } else {
          refreshPanel('请输入完整的 HTTP(S) 站点地址，或留空使用当前站点');
        }
      };
    }

    if (el('check-updates')) {
      el('check-updates').onclick = function () {
        refreshPanel('正在检查远程版本…');
        checkForUpdates(function (err, data) {
          if (err) { refreshPanel(err); return; }
          if (hasNewChannelVersion()) {
            refreshPanel('发现新频道库 ' + data.channelVersion + '（共 ' + (data.channelCount || '') + ' 个频道），可点「下载并合并频道库」。');
          } else if (hasNewAppVersion()) {
            refreshPanel('发现新应用版本 v' + data.appVersion + '，刷新页面即可加载。');
          } else {
            refreshPanel('当前已是最新（应用 v' + APP_VERSION + ' · 频道库 ' + currentChannelVersion() + '）。');
          }
        });
      };
    }

    if (el('apply-channel-update')) {
      el('apply-channel-update').onclick = function () {
        refreshPanel('正在安全下载并合并频道库…');
        applyChannelUpdate(function (err, res) {
          if (err) { refreshPanel(err); return; }
          refreshPanel('频道库已更新至 ' + currentChannelVersion() + '（当前共 ' + res.total + ' 个节目，已保留收藏、历史与自定义编号）。');
        });
      };
    }

    if (el('rollback-channels')) {
      el('rollback-channels').onclick = function () {
        var r = rollbackLastGood();
        refreshPanel(r.ok ? ('已恢复上次可用频道库（' + r.version + '，共 ' + r.count + ' 个节目）。') : r.message);
      };
    }

    if (el('clear-sw-cache')) {
      el('clear-sw-cache').onclick = function () {
        clearShellCache(function (msg) { refreshPanel(msg); });
      };
    }

    w.TVUpdater.onEvent(function (ev, info) {
      if (ev === 'sw') { refreshPanel(); }
      else if (ev === 'checked' || ev === 'updated' || ev === 'rolledBack') { refreshPanel(); }
      else if (ev === 'error' && info && info.message) { refreshPanel(info.message); }
    });

    refreshPanel();
  }

  // Ensure initial last-good snapshot exists once catalog is loaded
  if (!getLastGoodSnapshot() && w.TVPlayer && w.TVPlayer.items && w.TVPlayer.items().length) {
    saveLastGoodSnapshot();
  }

  bindSettingsUI();
  registerServiceWorker();

  // Lightweight silent check 4s after launch (never blocks UI or playback)
  w.setTimeout(function () {
    if (!d.hidden && !busy) {
      checkForUpdates();
    }
  }, 4000);
}(window, document));
