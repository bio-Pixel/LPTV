/* Home TV UI Edition | On-Demand Cinema & LibreTV Adapter | ES5 */
(function (w, d) {
  'use strict';

  var p = w.TVPlayer;
  var c = w.TVControl;
  var cfg = {};
  var results = [];
  var page = 0;
  var PAGE_SIZE = 8;
  var chosen = null;
  var chosenSourceIdx = 0;
  var request = null;
  var terms = [];
  var sequence = 0;

  var TYPES = ['全部', '电影', '电视剧', '纪录片', '动画', '继续观看', '收藏', '最近观看'];

  function el(id) { return d.getElementById(id); }
  function status(s) { if (el('movie-status')) { el('movie-status').textContent = s; } }
  function read(k, f) {
    try { return JSON.parse(localStorage.getItem(k)) || f; }
    catch (ignore) { return f; }
  }

  cfg = read('tv-film-service', {});
  terms = read('tv-film-terms', []);

  function postersAllowed() {
    if (w.TVI18n && w.TVI18n.lowResource && w.TVI18n.lowResource()) { return false; }
    return !!cfg.posters;
  }

  function renderTermsChips() {
    if (el('movie-terms')) {
      el('movie-terms').textContent = '';
      terms.forEach(function (term) {
        var o = d.createElement('option');
        o.value = term;
        el('movie-terms').appendChild(o);
      });
    }
    var box = el('movie-term-chips');
    if (!box) { return; }
    box.textContent = '';
    if (!terms.length) { box.hidden = true; return; }
    box.hidden = false;
    terms.slice(0, 8).forEach(function (term) {
      var chip = d.createElement('button');
      chip.type = 'button';
      chip.className = 'term-chip';
      chip.textContent = term;
      chip.onclick = function () {
        el('movie-query').value = term;
        search(term);
      };
      box.appendChild(chip);
    });
  }

  function renderTypePills() {
    var rail = el('movie-type-pills');
    var select = el('movie-type');
    if (!rail || !select) { return; }
    var currentType = select.value || '全部';
    rail.textContent = '';
    TYPES.forEach(function (tp) {
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn' + (currentType === tp ? ' is-active' : '');
      btn.setAttribute('aria-pressed', String(currentType === tp));
      btn.textContent = tp;
      btn.onclick = function () {
        select.value = tp;
        page = 0;
        renderTypePills();
        draw();
      };
      rail.appendChild(btn);
    });
  }

  function tracks(raw) {
    var episodes = [];
    String(raw || '').split('$$$').forEach(function (line) {
      line.split('#').forEach(function (part, i) {
        var pos = part.indexOf('$');
        var name = pos >= 0 ? part.slice(0, pos) : '第 ' + (i + 1) + ' 集';
        var url = TV.url(pos >= 0 ? part.slice(pos + 1) : part);
        if (!url) { return; }
        var e = episodes.filter(function (x) { return x.name === name; })[0];
        if (!e) { e = { name: name, urls: [] }; episodes.push(e); }
        if (e.urls.indexOf(url) < 0) { e.urls.push(url); }
      });
    });
    return episodes;
  }

  function parse(data) {
    if (!Array.isArray(data.list)) { throw Error('搜索响应格式不兼容'); }
    return data.list.map(function (x) {
      return {
        id: String(x.vodId || x.vod_id),
        name: x.name || x.vod_name,
        type: x.typeName || x.type_name || '',
        year: x.year || x.vod_year || '',
        pic: TV.url(x.pic || x.vod_pic),
        episodes: tracks(x.vod_play_url)
      };
    });
  }

  w.MovieAdapter = { parse: parse };

  function cancel() {
    sequence++;
    if (request) { request.abort(); request = null; }
  }

  function api(method, path, body, done, error) {
    cancel();
    var id = sequence;
    var x = new XMLHttpRequest();
    request = x;
    try {
      x.open(method, cfg.base + path);
      x.withCredentials = true;
      x.timeout = 10000;
      if (body) { x.setRequestHeader('Content-Type', 'application/json'); }
      x.onload = function () {
        if (id !== sequence) { return; }
        try {
          if (x.status < 200 || x.status >= 300) { throw Error('HTTP ' + x.status); }
          done(JSON.parse(x.responseText));
        } catch (e) { error(e.message); }
      };
      x.onerror = x.ontimeout = function () {
        if (id === sequence) { error('服务无响应，请检查网络、证书和跨域设置'); }
      };
      x.send(body ? JSON.stringify(body) : null);
    } catch (e) { error(e.message); }
  }

  function source() {
    return { key: 'personal', name: '授权片库', url: cfg.source };
  }

  function local(q) {
    return p.items().filter(function (x) {
      return x.kind === 'vod' && x.name.toLowerCase().indexOf(q.toLowerCase()) >= 0;
    }).map(function (x) {
      return {
        id: TV.key(x),
        name: x.name,
        type: x.group,
        year: '',
        local: x,
        episodes: [{ name: '立即播放', urls: x.urls }]
      };
    });
  }

  function renderContinueShelf() {
    var wrap = el('vod-continue-wrap');
    var rail = el('vod-continue-rail');
    if (!wrap || !rail) { return; }
    rail.textContent = '';
    var hist = p.history();
    var items = p.items();
    var added = 0;

    hist.forEach(function (h) {
      if (h.key.indexOf('vod:') !== 0 || h.time <= 5) { return; }
      var item = items.filter(function (x) { return TV.key(x) === h.key; })[0];
      if (!item) { return; }
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'shelf-card';
      var mins = Math.floor(h.time / 60);
      var secs = Math.floor(h.time % 60);

      var top = d.createElement('div');
      top.className = 'shelf-card-top';
      var tag = d.createElement('span');
      tag.className = 'kind-tag';
      tag.textContent = item.group || '点播';
      var timeTag = d.createElement('span');
      timeTag.className = 'ch-num-tag';
      timeTag.textContent = mins + ':' + (secs < 10 ? '0' : '') + secs;
      top.appendChild(tag);
      top.appendChild(timeTag);

      var title = d.createElement('strong');
      title.className = 'shelf-card-title';
      title.textContent = item.name;

      var sub = d.createElement('span');
      sub.className = 'shelf-card-sub';
      sub.textContent = item.urls.length + ' 条线路 · 点击续播';

      btn.appendChild(top);
      btn.appendChild(title);
      btn.appendChild(sub);
      btn.onclick = function () {
        p.play(item);
        if (w.TVUI && w.TVUI.enterPlayer) { w.TVUI.enterPlayer(); }
      };
      rail.appendChild(btn);
      added++;
    });

    wrap.hidden = added === 0;
  }

  function filtered() {
    var type = el('movie-type').value;
    var h = p.history();
    var rows = results.filter(function (x) {
      var key = x.local && TV.key(x.local);
      if (type === '收藏') { return p.favorites().indexOf(key) >= 0; }
      if (type === '最近观看' || type === '继续观看') {
        return h.some(function (r) {
          return r.key === key && (type !== '继续观看' || r.time > 0);
        });
      }
      return type === '全部' || x.type.indexOf(type) >= 0;
    });
    if (type === '最近观看' || type === '继续观看') {
      var keys = h.map(function (r) { return r.key; });
      rows.sort(function (a, b) { return keys.indexOf(a.id) - keys.indexOf(b.id); });
    }
    return rows;
  }

  function draw() {
    var rows = filtered();
    var list = el('movie-results');
    var emptyCard = el('vod-empty-state');
    var pager = el('movie-pager');
    list.textContent = '';

    renderContinueShelf();

    var totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (page * PAGE_SIZE >= rows.length) { page = 0; }

    var showPosters = postersAllowed();

    rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).forEach(function (x) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'vod-card';

      if (showPosters && x.pic) {
        var img = d.createElement('img');
        img.className = 'vod-card-poster';
        img.width = 180;
        img.height = 180;
        img.alt = '';
        img.src = x.pic;
        b.appendChild(img);
      } else {
        var accent = d.createElement('span');
        accent.className = 'vod-card-accent';
        accent.setAttribute('aria-hidden', 'true');
        b.appendChild(accent);
      }

      var title = d.createElement('strong');
      title.className = 'vod-card-title';
      title.textContent = x.name;
      b.appendChild(title);

      var meta = d.createElement('span');
      meta.className = 'vod-card-meta';
      meta.textContent = [x.year, x.type || '点播', x.local ? (x.local.urls.length + ' 条线路') : 'LibreTV'].filter(Boolean).join(' · ');
      b.appendChild(meta);

      b.onclick = function () { detail(x); };
      list.appendChild(b);
    });

    if (emptyCard) {
      var noLocalAndNoCfg = !rows.length && !el('movie-query').value.trim();
      emptyCard.hidden = !noLocalAndNoCfg;
    }

    el('movie-prev').disabled = !page;
    el('movie-next').disabled = (page + 1) * PAGE_SIZE >= rows.length;
    if (pager) { pager.hidden = rows.length <= PAGE_SIZE; }
    if (el('movie-page-info')) {
      el('movie-page-info').textContent = (page + 1) + ' / ' + totalPages;
    }
    status(rows.length + ' 部 · 第 ' + (page + 1) + ' 页' + (cfg.on ? ' · 已启用 LibreTV' : ' · 个人片库'));
  }

  function renderEpisodeSources(ep) {
    var wrap = el('episode-sources-wrap');
    var box = el('episode-sources');
    if (!wrap || !box) { return; }
    box.textContent = '';
    chosenSourceIdx = 0;
    if (!ep || !ep.urls || ep.urls.length <= 1) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    ep.urls.forEach(function (u, idx) {
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = idx === chosenSourceIdx ? 'is-selected' : '';
      btn.textContent = '线路 ' + (idx + 1);
      btn.onclick = function () {
        chosenSourceIdx = idx;
        Array.prototype.forEach.call(box.children, function (child, j) {
          child.className = j === idx ? 'is-selected' : '';
        });
      };
      box.appendChild(btn);
    });
  }

  function selectEpisodeIndex(idx) {
    if (!chosen || idx < 0 || idx >= chosen.episodes.length) { return; }
    el('episode').selectedIndex = idx;
    var grid = el('episode-grid');
    if (grid) {
      Array.prototype.forEach.call(grid.children, function (child, i) {
        child.className = 'episode-btn' + (i === idx ? ' is-selected' : '');
      });
    }
    renderEpisodeSources(chosen.episodes[idx]);
  }

  function search(q) {
    cancel();
    chosen = null;
    el('movie-detail').hidden = true;
    page = 0;
    results = local(q);
    draw();
    if (!q) { return; }
    terms = [q].concat(terms.filter(function (x) { return x !== q; })).slice(0, 12);
    localStorage.setItem('tv-film-terms', JSON.stringify(terms));
    renderTermsChips();
    if (cfg.on) {
      status('正在搜索…');
      api('POST', '/api/search', { wd: q, sources: [source()] }, function (data) {
        results = results.concat(parse(data));
        draw();
        if (data.failures && data.failures.length) {
          status('服务报告数据源不可用，仍可播放个人片库');
        }
      }, status);
    }
  }

  function detail(x, onReady) {
    cancel();
    chosen = x;
    el('movie-detail').hidden = true;

    function display() {
      if (!x.episodes.length) { status('此片没有可用的 HTTP(S) 剧集'); return; }
      el('movie-title').textContent = x.name;
      el('movie-desc').textContent = [x.year, x.type, x.desc].filter(Boolean).join(' · ') || '点击下方剧集开始观看。';
      if (el('movie-detail-meta')) {
        el('movie-detail-meta').textContent = x.episodes.length + ' 集' + (x.year ? ' · ' + x.year : '') + (x.type ? ' · ' + x.type : '');
      }

      var posterBox = el('movie-detail-poster');
      if (posterBox) {
        posterBox.textContent = '';
        if (postersAllowed() && x.pic) {
          var img = d.createElement('img');
          img.src = x.pic;
          img.alt = '';
          posterBox.appendChild(img);
          posterBox.hidden = false;
        } else {
          posterBox.hidden = true;
        }
      }

      var select = el('episode');
      select.textContent = '';
      var grid = el('episode-grid');
      if (grid) { grid.textContent = ''; }

      x.episodes.forEach(function (ep, idx) {
        var o = d.createElement('option');
        o.textContent = ep.name;
        select.appendChild(o);

        if (grid) {
          var b = d.createElement('button');
          b.type = 'button';
          b.className = 'episode-btn' + (idx === 0 ? ' is-selected' : '');
          b.textContent = ep.name;
          b.onclick = function () {
            selectEpisodeIndex(idx);
            playEpisode(idx);
          };
          grid.appendChild(b);
        }
      });

      selectEpisodeIndex(0);
      el('prev-episode').hidden = x.episodes.length <= 1;
      el('next-episode').hidden = x.episodes.length <= 1;
      el('movie-detail').hidden = false;
      el('play-episode').focus();
      if (onReady) { onReady(); }
    }

    if (x.episodes.length || x.local) { display(); return; }
    status('正在加载详情…');
    api('GET', '/api/detail?id=' + encodeURIComponent(x.id) + '&source=' + encodeURIComponent(JSON.stringify(source())), null, function (data) {
      x.desc = String((data.videoInfo || {}).desc || '').slice(0, 800);
      x.episodes = (data.episodes || []).map(function (e, i) {
        var a = tracks(e);
        return a.length ? { name: e.indexOf('$') >= 0 ? a[0].name : '第 ' + (i + 1) + ' 集', urls: a[0].urls } : null;
      }).filter(Boolean);
      display();
    }, status);
  }

  function playEpisode(i) {
    if (!chosen || i < 0 || i >= chosen.episodes.length) { return; }
    var e = chosen.episodes[i];
    selectEpisodeIndex(i);
    var x = chosen.local || p.addMovie({
      name: chosen.name + (chosen.episodes.length > 1 ? ' · ' + e.name : ''),
      kind: 'vod',
      group: chosen.type || '影视',
      urls: e.urls
    });
    p.play(x, chosenSourceIdx);
    if (w.TVUI && w.TVUI.enterPlayer) {
      w.TVUI.enterPlayer();
    }
  }

  el('play-episode').onclick = function () { playEpisode(el('episode').selectedIndex); };
  el('prev-episode').onclick = function () { playEpisode(el('episode').selectedIndex - 1); };
  el('next-episode').onclick = function () { playEpisode(el('episode').selectedIndex + 1); };
  if (el('dock-prev-ep')) { el('dock-prev-ep').onclick = function () { playEpisode(el('episode').selectedIndex - 1); }; }
  if (el('dock-next-ep')) { el('dock-next-ep').onclick = function () { playEpisode(el('episode').selectedIndex + 1); }; }
  if (el('movie-detail-close')) {
    el('movie-detail-close').onclick = function () {
      el('movie-detail').hidden = true;
      if (el('movie-results') && el('movie-results').firstChild) {
        el('movie-results').firstChild.focus();
      }
    };
  }

  el('movie-prev').onclick = function () { page--; draw(); };
  el('movie-next').onclick = function () { page++; draw(); };
  el('movie-type').onchange = function () { page = 0; renderTypePills(); draw(); };
  el('movie-search').onsubmit = function (e) { e.preventDefault(); search(el('movie-query').value.trim()); };

  Array.prototype.forEach.call(d.querySelectorAll('[data-tab]'), function (b) {
    b.addEventListener('click', function () {
      if (el('cinema').getAttribute('aria-hidden') === 'true') { return; }
      var isVod = b.getAttribute('data-tab') === 'vod';
      el('cinema').hidden = !isVod;
      cancel();
      if (isVod) {
        el('movie-query').value = '';
        renderTypePills();
        renderTermsChips();
        search('');
      }
    });
  });

  if (!c.actions.searchMovie) {
    c.actions.searchMovie = function (a) {
      if (d.body.classList.contains('tv-mode') && c.exitMode) { c.exitMode(); }
      if (w.TVUI && w.TVUI.showView) { w.TVUI.showView('cinema'); }
      if (w.TVCinema && w.TVCinema.search) {
        w.TVCinema.search((a && (a.query || a.text)) || '');
      }
    };
  }

  c.actions.playMovie = function (a) {
    var x = results.filter(function (r) { return r.id === a.movieId; })[0];
    if (x) { detail(x, function () { playEpisode(Number(a.episode) || 0); }); }
  };

  c.actions.nextEpisode = function () { playEpisode(el('episode').selectedIndex + 1); };
  c.actions.previousEpisode = function () { playEpisode(el('episode').selectedIndex - 1); };

  el('movie-base').value = cfg.base || '';
  el('movie-source').value = cfg.source || '';
  el('movie-enabled').checked = !!cfg.on;
  el('movie-posters').checked = !!cfg.posters;

  function config() {
    var base = TV.url(el('movie-base').value).replace(/\/+$/, '');
    var src = TV.url(el('movie-source').value);
    var on = el('movie-enabled').checked;
    if (on && (!base || !src)) {
      el('movie-connection').textContent = '请填写两个完整的 HTTP(S) 地址';
      return false;
    }
    cancel();
    cfg = { base: base, source: src, on: on, posters: el('movie-posters').checked };
    localStorage.setItem('tv-film-service', JSON.stringify(cfg));
    el('movie-connection').textContent = '已保存';
    return true;
  }

  el('movie-config').onclick = config;
  el('movie-test').onclick = function () {
    if (!config() || !cfg.on) { return; }
    var pass = el('movie-password').value;
    el('movie-password').value = '';
    function result(s) { el('movie-connection').textContent = s; }
    function check() {
      api('GET', '/api/status', null, function (data) {
        if (typeof data.passwordRequired !== 'boolean') { throw Error('服务版本不兼容'); }
        result(data.passwordRequired && !data.verified ? '需要服务密码' : '服务连接成功');
      }, result);
    }
    if (pass) {
      if (!/^https:\/\//i.test(cfg.base)) { result('请使用 HTTPS 登录'); return; }
      api('POST', '/api/auth', { password: pass }, check, result);
    } else {
      check();
    }
  };

  w.TVMovies = {
    onOpen: function () {
      cancel();
      renderTypePills();
      renderTermsChips();
      el('movie-query').value = '';
      search('');
    },
    refresh: function () {
      renderTypePills();
      renderTermsChips();
      if (!el('cinema').hidden) { draw(); }
    }
  };

  renderTypePills();
  renderTermsChips();
}(window, document));
