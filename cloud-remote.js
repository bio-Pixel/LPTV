/* Home TV 4.0 | Cloud Mobile Remote Client (iOS 12 HTTP Long-Polling + Secure Pairing) | ES5 */
(function (w, d) {
  'use strict';

  var DEV_KEY = 'home-tv-cloud-remote-device-v1';
  var deviceId = '';
  var deviceToken = '';
  var pairCode = '';
  var pairExpiresAt = 0;
  var pairedRemoteCount = 0;
  var polling = false;
  var pollXhr = null;
  var retryTimer = null;
  var expiryTimer = null;

  function el(id) { return d.getElementById(id); }

  function loadDevice() {
    try {
      var saved = JSON.parse(w.localStorage.getItem(DEV_KEY) || '{}');
      if (saved && saved.deviceId && saved.deviceToken) {
        deviceId = String(saved.deviceId);
        deviceToken = String(saved.deviceToken);
      }
    } catch (ignore) {}
  }

  function saveDevice() {
    try {
      w.localStorage.setItem(DEV_KEY, JSON.stringify({
        deviceId: deviceId,
        deviceToken: deviceToken
      }));
    } catch (ignore) {}
  }

  function apiReq(method, path, body, done) {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open(method, path, true);
      xhr.timeout = 26000;
      if (deviceToken) { xhr.setRequestHeader('X-Device-Token', deviceToken); }
      if (body !== null && body !== undefined) {
        xhr.setRequestHeader('Content-Type', 'application/json');
      }
      xhr.onload = function () {
        var data = null;
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (ignore) {}
        if (xhr.status >= 200 && xhr.status < 300 && data) {
          done(null, data, xhr.status);
        } else {
          done((data && data.error) || ('HTTP ' + xhr.status), data, xhr.status);
        }
      };
      xhr.onerror = function () { done('网络断开', null, 0); };
      xhr.ontimeout = function () { done('timeout', null, 0); };
      xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
    } catch (e) {
      done(e.message, null, 0);
    }
    return xhr;
  }

  function currentDeviceState() {
    var mode = 'home';
    var title = '';
    if (w.TVVodPlayer && w.TVVodPlayer.isActive && w.TVVodPlayer.isActive()) {
      mode = 'vod';
      var info = w.TVVodPlayer.info();
      title = info ? (info.title + ' · ' + info.episodeName) : '在线影视';
    } else if (d.body && d.body.classList && d.body.classList.contains('tv-mode')) {
      mode = 'live';
      var cur = w.TVPlayer && w.TVPlayer.current ? w.TVPlayer.current() : null;
      title = cur ? cur.name : '电视直播';
    } else if (w.TVUI && w.TVUI.currentView) {
      mode = w.TVUI.currentView();
    }
    return { mode: mode, title: title };
  }

  function remoteAccessUrl() {
    if (!w.location || !/^https?:$/i.test(w.location.protocol)) { return ''; }
    var base = w.location.origin + '/remote';
    return pairCode ? (base + '?code=' + encodeURIComponent(pairCode)) : base;
  }

  function renderPairingUi() {
    var codeEl = el('cloud-pair-code');
    var homeCodeEl = el('home-pair-code');
    var homeDotEl = el('home-pair-dot');
    var homeSubEl = el('home-pair-sub');
    var urlEl = el('cloud-pair-url');
    var statusEl = el('cloud-pair-status');
    var unpairBtn = el('cloud-unpair-btn');

    var formattedCode = pairCode ? (pairCode.slice(0, 3) + ' ' + pairCode.slice(3)) : '------';
    if (codeEl) {
      codeEl.textContent = formattedCode;
    }
    if (homeCodeEl) {
      homeCodeEl.textContent = formattedCode;
    }
    if (homeSubEl) {
      homeSubEl.textContent = pairedRemoteCount > 0
        ? ('已连 ' + pairedRemoteCount + ' 台 · 新设备可直接配对')
        : '/remote · 点击刷新配对码';
    }
    if (homeDotEl) {
      homeDotEl.className = 'clock-pair-dot' + (pairedRemoteCount > 0 ? ' is-paired' : '');
    }
    if (urlEl) {
      var u = remoteAccessUrl();
      urlEl.textContent = u || '请通过云端服务访问';
      if (urlEl.tagName === 'A') { urlEl.href = u || '#'; }
    }
    if (statusEl) {
      if (pairedRemoteCount > 0) {
        statusEl.textContent = '已配对 ' + pairedRemoteCount + ' 台手机遥控器 · 在线就绪';
        statusEl.className = 'status-line is-ok';
      } else if (pairCode && Date.now() < pairExpiresAt) {
        var mins = Math.max(1, Math.ceil((pairExpiresAt - Date.now()) / 60000));
        statusEl.textContent = '等待手机配对（配对码约 ' + mins + ' 分钟内有效）';
        statusEl.className = 'status-line';
      } else {
        statusEl.textContent = '点击「刷新配对码」生成 6 位临时配对码';
        statusEl.className = 'status-line';
      }
    }
    if (unpairBtn) {
      unpairBtn.hidden = pairedRemoteCount <= 0;
    }
  }

  function detectClientType() {
    var ua = (w.navigator && w.navigator.userAgent) || '';
    if (/iPad/i.test(ua)) { return 'ipad-safari'; }
    if (/Changhong|CHiQ/i.test(ua)) { return 'changhong-tv'; }
    if (/Android.*TV|TV/i.test(ua)) { return 'android-tv-apk'; }
    return 'web-browser';
  }

  function registerOrRefresh(forceNewCode) {
    if (!w.location || !/^https?:$/i.test(w.location.protocol)) { return; }
    var payload = {
      deviceId: deviceId || undefined,
      clientType: detectClientType(),
      forceNewCode: !!forceNewCode,
      state: currentDeviceState()
    };
    apiReq('POST', '/api/remote/register', payload, function (err, data) {
      if (err || !data) {
        if (el('cloud-pair-status')) {
          el('cloud-pair-status').textContent = '云端遥控暂不可用：' + (err || '未连接');
        }
        return;
      }
      deviceId = data.deviceId;
      deviceToken = data.deviceToken;
      pairCode = data.pairCode || '';
      pairExpiresAt = data.pairExpiresAt || 0;
      pairedRemoteCount = Number(data.pairedCount) || 0;
      saveDevice();
      renderPairingUi();
      startPolling();
    });
  }

  function unpairAll() {
    if (!deviceId || !deviceToken) { return; }
    apiReq('POST', '/api/remote/unpair', { deviceId: deviceId }, function (err, data) {
      if (!err && data) {
        pairedRemoteCount = 0;
        pairCode = data.pairCode || '';
        pairExpiresAt = data.pairExpiresAt || 0;
        renderPairingUi();
      }
    });
  }

  function executeRemoteCommand(cmdObj, cmdId) {
    var ok = false;
    var msg = '已执行';
    try {
      if (w.TVControl && w.TVControl.run && cmdObj && typeof cmdObj.action === 'string') {
        var res = w.TVControl.run(cmdObj);
        ok = res !== false;
        if (typeof res === 'string' && res) { msg = res; }
      } else {
        ok = false;
        msg = '电视控制总线未就绪';
      }
    } catch (e) {
      ok = false;
      msg = '执行异常：' + e.message;
    }

    if (cmdId) {
      apiReq('POST', '/api/remote/ack', {
        deviceId: deviceId,
        cmdId: cmdId,
        ok: ok,
        message: msg,
        state: currentDeviceState()
      }, function () {});
    }
  }

  function stopPolling() {
    polling = false;
    if (retryTimer) { w.clearTimeout(retryTimer); retryTimer = null; }
    if (pollXhr) { try { pollXhr.abort(); } catch (ignore) {} pollXhr = null; }
  }

  function pollOnce() {
    if (!polling || !deviceId || !deviceToken) { return; }
    var st = currentDeviceState();
    var qs = '?deviceId=' + encodeURIComponent(deviceId) +
      '&mode=' + encodeURIComponent(st.mode) +
      '&title=' + encodeURIComponent(st.title.slice(0, 80));

    pollXhr = apiReq('GET', '/api/remote/poll' + qs, null, function (err, data, status) {
      pollXhr = null;
      if (!polling) { return; }
      if (status === 401 || status === 404) {
        // Re-register cleanly if server restarted and cleared in-memory pair table
        deviceToken = '';
        registerOrRefresh(true);
        return;
      }
      if (!err && data) {
        var uiChanged = false;
        if (typeof data.pairedCount === 'number' && data.pairedCount !== pairedRemoteCount) {
          pairedRemoteCount = data.pairedCount;
          uiChanged = true;
        }
        if (data.pairCode && data.pairCode !== pairCode) {
          pairCode = data.pairCode;
          pairExpiresAt = data.pairExpiresAt || 0;
          uiChanged = true;
        }
        if (uiChanged) { renderPairingUi(); }
        if (Array.isArray(data.events) && data.events.length) {
          data.events.forEach(function (ev) {
            if (ev && ev.type === 'remote_disconnected') {
              if (ev.pairCode) {
                pairCode = ev.pairCode;
                pairExpiresAt = ev.pairExpiresAt || 0;
              }
              pairedRemoteCount = typeof ev.pairedCount === 'number' ? ev.pairedCount : 0;
              renderPairingUi();
              var toast = el('tv-message');
              if (toast) {
                toast.textContent = '手机遥控器已断开连接，已生成新配对码';
                toast.hidden = false;
                w.setTimeout(function () { toast.hidden = true; }, 3500);
              }
            }
          });
        }
        if (Array.isArray(data.commands) && data.commands.length) {
          data.commands.forEach(function (entry) {
            executeRemoteCommand(entry.command, entry.cmdId);
          });
        }
        retryTimer = w.setTimeout(pollOnce, 120);
      } else {
        retryTimer = w.setTimeout(pollOnce, err === 'timeout' ? 150 : 3500);
      }
    });
  }

  function startPolling() {
    if (polling) { return; }
    polling = true;
    pollOnce();
  }

  function init() {
    loadDevice();
    if (el('cloud-pair-refresh')) {
      el('cloud-pair-refresh').onclick = function () { registerOrRefresh(true); };
    }
    if (el('widget-remote-pair')) {
      el('widget-remote-pair').onclick = function () { registerOrRefresh(true); };
    }
    if (el('cloud-unpair-btn')) {
      el('cloud-unpair-btn').onclick = unpairAll;
    }
    if (el('cloud-pair-copy')) {
      el('cloud-pair-copy').onclick = function () {
        var u = remoteAccessUrl();
        if (u && w.TVPlayer && w.TVPlayer.copyText) {
          w.TVPlayer.copyText(u, function (ok) {
            if (el('cloud-pair-status')) {
              el('cloud-pair-status').textContent = ok ? '已复制手机遥控链接：' + u : '复制失败';
            }
          });
        }
      };
    }

    if (expiryTimer) { w.clearInterval(expiryTimer); }
    expiryTimer = w.setInterval(renderPairingUi, 30000);

    registerOrRefresh(false);
  }

  w.TVCloudRemote = {
    refreshCode: function () { registerOrRefresh(true); },
    unpairAll: unpairAll,
    stop: stopPolling,
    status: function () {
      return {
        deviceId: deviceId,
        pairCode: pairCode,
        pairedRemoteCount: pairedRemoteCount,
        remoteUrl: remoteAccessUrl()
      };
    }
  };

  if (d.readyState === 'loading') { d.addEventListener('DOMContentLoaded', init); }
  else { init(); }
}(window, document));
