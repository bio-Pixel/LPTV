/* Home TV 2.0 | Layer-Aware Spatial Navigation & HID Remote Mapping | ES5 */
(function (w, d) {
  'use strict';

  var c = w.TVControl;
  var actions = c.actions;
  var listen = false;
  var last = 0;
  var custom = {};

  var choices = {
    previousChannel: '上一台',
    nextChannel: '下一台',
    lastChannel: '回看上一台',
    up: '向上',
    down: '向下',
    left: '向左',
    right: '向右',
    ok: '确认',
    goBack: '返回',
    togglePlay: '播放或暂停',
    showChannelMenu: '频道菜单',
    toggleFullscreen: '电视模式',
    goHome: '返回桌面',
    openSettings: '打开设置',
    switchSource: '备用线路',
    toggleFavorite: '收藏当前频道'
  };

  var defaults = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Enter: 'ok',
    Escape: 'goBack',
    Backspace: 'goBack',
    BrowserBack: 'goBack',
    GoBack: 'goBack',
    ' ': 'togglePlay',
    MediaPlayPause: 'togglePlay',
    MediaPlay: 'play',
    MediaPause: 'pause',
    m: 'showChannelMenu',
    ContextMenu: 'showChannelMenu',
    f: 'toggleFullscreen',
    h: 'goHome',
    Home: 'goHome',
    PageUp: 'previousChannel',
    ChannelUp: 'previousChannel',
    PageDown: 'nextChannel',
    ChannelDown: 'nextChannel',
    l: 'lastChannel',
    s: 'switchSource',
    ',': 'openSettings',
    '*': 'toggleFavorite'
  };

  function el(id) { return d.getElementById(id); }

  function parse(s) {
    var obj = JSON.parse(s), map = {};
    Object.keys(obj).forEach(function (k) {
      if (k.length > 100 || !Object.prototype.hasOwnProperty.call(choices, obj[k])) {
        throw Error('Invalid key map');
      }
      map[k] = obj[k];
    });
    return map;
  }

  try { custom = parse(localStorage.getItem('tv-keys') || '{}'); } catch (ignore) {}

  function activeScope() {
    var immersive = d.body.classList.contains('tv-mode');
    if (immersive) {
      if (el('tv-menu') && !el('tv-menu').hidden) { return el('tv-menu'); }
      if (el('play-prompt') && !el('play-prompt').hidden) { return el('play-prompt'); }
      if (el('tv-overlay') && !el('tv-overlay').hidden) { return el('tv-overlay'); }
      return el('theater-stage') || d;
    }
    if (el('calendar-modal') && !el('calendar-modal').hidden) {
      return el('calendar-modal');
    }
    if (el('cinema-detail') && !el('cinema-detail').hidden) {
      return el('cinema-detail');
    }
    if (el('view-cinema') && !el('view-cinema').hidden) {
      return el('view-cinema');
    }
    if (el('settings') && !el('settings').hidden) {
      return el('settings');
    }
    if (el('view-home') && !el('view-home').hidden) {
      return el('view-home');
    }
    return d;
  }

  function isFocusable(n) {
    if (!n || n.disabled || n.hidden) { return false; }
    if (n.classList && (n.classList.contains('sr-select') || n.classList.contains('sr-only-btn') || n.classList.contains('tv-tap-layer'))) {
      return false;
    }
    var rect = n.getBoundingClientRect ? n.getBoundingClientRect() : null;
    return !!(n.getClientRects && n.getClientRects().length && rect && rect.width > 0 && rect.height > 0);
  }

  function scrollIntoComfort(node) {
    if (!node || !node.scrollIntoView) { return; }
    try {
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch (e) {
      try { node.scrollIntoView(false); } catch (ignore) {}
    }
  }

  function move(dir) {
    var immersive = d.body.classList.contains('tv-mode');
    var menuOpen = el('tv-menu') && !el('tv-menu').hidden;
    var overlayHidden = !el('tv-overlay') || el('tv-overlay').hidden;
    var promptOpen = el('play-prompt') && !el('play-prompt').hidden;

    // While watching fullscreen TV with no overlay:
    // Up/Down switches channel directly; Left/Right opens channel menu or player controls.
    if (immersive && overlayHidden && !promptOpen) {
      if (dir === 'up' || dir === 'down') {
        actions[dir === 'up' ? 'previousChannel' : 'nextChannel']();
      } else {
        actions.showChannelMenu();
      }
      return;
    }

    if (immersive && !overlayHidden) { c.wake(); }

    if (menuOpen) {
      var active = d.activeElement;
      if (dir === 'left' && el('tv-list').contains(active)) {
        var activeCat = el('tv-cat-rail').querySelector('.is-active') || el('tv-cat-rail').firstChild;
        if (activeCat) { activeCat.focus(); scrollIntoComfort(activeCat); return; }
      }
      if (dir === 'right' && el('tv-cat-rail').contains(active)) {
        var curCh = el('tv-list').querySelector('[aria-current="true"]') || el('tv-list').firstChild;
        if (curCh) { curCh.focus(); scrollIntoComfort(curCh); return; }
      }
    }

    var root = activeScope();
    var selector = 'button,input,select,textarea,a[href],summary,[tabindex="0"]';
    var nodes = Array.prototype.filter.call(root.querySelectorAll(selector), isFocusable);
    if (!nodes.length) { return; }

    var activeEl = d.activeElement;
    if (nodes.indexOf(activeEl) < 0) {
      nodes[0].focus();
      scrollIntoComfort(nodes[0]);
      return;
    }

    var r = activeEl.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var horizontal = dir === 'left' || dir === 'right';
    var sign = (dir === 'left' || dir === 'up') ? -1 : 1;
    var best = null;
    var score = Infinity;

    nodes.forEach(function (n) {
      if (n === activeEl) { return; }
      var b = n.getBoundingClientRect();
      var dx = (b.left + b.width / 2) - cx;
      var dy = (b.top + b.height / 2) - cy;
      var primary = (horizontal ? dx : dy) * sign;
      var secondary = Math.abs(horizontal ? dy : dx);
      if (primary <= 4) { return; }
      var weight = secondary > (horizontal ? r.height : r.width) * 1.5 ? 3.5 : 2.2;
      var s = primary + weight * secondary;
      if (s < score) {
        score = s;
        best = n;
      }
    });

    if (best) {
      best.focus();
      scrollIntoComfort(best);
    }
  }

  ['up', 'down', 'left', 'right'].forEach(function (dir) {
    actions[dir] = function () { move(dir); };
  });

  actions.togglePlay = function () {
    actions[el('video').paused ? 'play' : 'pause']();
  };

  actions.search = function (a) {
    if (d.body.classList.contains('tv-mode') && c.exitMode) { c.exitMode(); }
    if (w.TVUI && w.TVUI.showView) {
      w.TVUI.showView('settings', 'updates');
    }
    if (el('channel-manager-details')) { el('channel-manager-details').open = true; }
    if (el('search')) {
      el('search').value = String(a.text || '').slice(0, 120);
      el('search').oninput();
    }
  };

  Object.keys(choices).forEach(function (k) {
    var o = d.createElement('option');
    o.value = k;
    o.textContent = choices[k];
    el('key-action').appendChild(o);
  });

  function report(e) {
    var out = el('key-event');
    if (out) {
      out.textContent = e.type + '  key=' + e.key + '  code=' + e.code + '  keyCode=' + e.keyCode + '  which=' + e.which + '  长按=' + !!e.repeat;
    }
  }

  el('learn').onclick = function () {
    listen = true;
    el('key-event').textContent = '请按要绑定的按键';
  };

  el('reset-map').onclick = function () {
    custom = {};
    localStorage.removeItem('tv-keys');
    el('key-event').textContent = '已恢复默认遥控器映射';
  };

  el('export-map').onclick = function () {
    el('key-config').value = JSON.stringify(custom);
  };

  el('import-map').onclick = function () {
    try {
      custom = parse(el('key-config').value);
      localStorage.setItem('tv-keys', JSON.stringify(custom));
      el('key-event').textContent = '配置已保存';
    } catch (err) {
      el('key-event').textContent = '配置格式无效';
    }
  };

  w.tvKeys = true;

  d.addEventListener('keyup', report);
  d.addEventListener('keydown', function (e) {
    report(e);
    var id = e.code || e.key || String(e.which);
    var k = e.key || '';
    var a;

    if (listen) {
      e.preventDefault();
      custom[id] = el('key-action').value;
      localStorage.setItem('tv-keys', JSON.stringify(custom));
      listen = false;
      el('key-event').textContent = '已绑定 ' + id + ' → ' + choices[custom[id]];
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) { return; }

    if (/INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) {
      if (k === 'Escape') {
        e.preventDefault();
        e.target.blur();
      } else if (k === 'Enter' && e.target.tagName === 'INPUT' && !e.target.form) {
        e.preventDefault();
        move('down');
      }
      return;
    }

    if (e.target.tagName === 'SELECT' && k !== 'Escape') {
      if (k === 'ArrowRight') { e.preventDefault(); move('down'); }
      return;
    }

    a = custom[id] || defaults[k.length === 1 ? k.toLowerCase() : k] || defaults[k];
    if (!a && !/^\d$/.test(k)) { return; }

    e.preventDefault();
    var now = Date.now();
    if (e.repeat && a !== 'up' && a !== 'down' && a !== 'left' && a !== 'right') { return; }
    if (now - last < (a === 'ok' ? 220 : 130) && a) { return; }
    last = now;

    c.run(a ? { action: a } : { action: 'digit', number: k });
  });
}(window, document));
