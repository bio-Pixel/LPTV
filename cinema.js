/* Home TV 3.2 | Integrated Online Movies UI: Real Trending Now + LibreTV Search, Detail & Direct Playback | ES5 */
(function (w, d) {
  'use strict';

  var adapter = w.LibreTVAdapter;
  var player = w.TVPlayer;
  var TERMS_KEY = 'tv-film-terms';
  var PAGE_SIZE = 12;

  var activeTab = 'trending'; // trending | search | continue | favorites | history
  var activeHotListId = 'douban_movie_weekly'; // Verified LibreTV /api/hot-list ID
  var trendingItems = [];
  var trendingLoaded = false;
  var trendingHttpStatus = 0;
  var trendingStats = { total: 0, postersLoaded: 0, postersFailed: 0 };

  var results = [];
  var page = 0;
  var terms = [];
  var selectedSourceKey = 'all';
  var sourceDiagMap = {};
  var currentDetail = null;
  var currentVodMatches = [];
  var selectedEpIdx = 0;

  var OSK_KEYS = [
    'A','B','C','D','E','F','G','H','I','J',
    'K','L','M','N','O','P','Q','R','S','T',
    'U','V','W','X','Y','Z','0','1','2','3',
    '4','5','6','7','8','9'
  ];

  function el(id) { return d.getElementById(id); }

  function loadTerms() {
    try {
      var arr = JSON.parse(w.localStorage.getItem(TERMS_KEY) || '[]');
      terms = Array.isArray(arr) ? arr : [];
    } catch (ignore) { terms = []; }
  }

  function saveTerm(q) {
    if (!q) { return; }
    terms = [q].concat(terms.filter(function (x) { return x !== q; })).slice(0, 10);
    try { w.localStorage.setItem(TERMS_KEY, JSON.stringify(terms)); } catch (ignore) {}
    renderTerms();
  }

  function postersEnabled() {
    if (w.TVI18n && w.TVI18n.lowResource && w.TVI18n.lowResource()) { return false; }
    return adapter ? adapter.config().showPosters : true;
  }

  function setStatus(text, isError) {
    var node = el('cinema-status');
    if (!node) { return; }
    node.textContent = text || '';
    node.className = 'cinema-status' + (isError ? ' is-error' : '');
  }

  function updateConnectionBanner() {
    if (!adapter) { return; }
    var st = adapter.status();
    var cfg = adapter.config();
    var pill = el('cinema-conn-pill');
    var homeSub = el('home-cinema-sub');
    var loginBox = el('cinema-auth-box');
    var fallbackLink = el('cinema-web-fallback');
    var httpWarn = el('cinema-http-warn');

    if (fallbackLink) { fallbackLink.href = adapter.webUrl(); }
    if (httpWarn) { httpWarn.hidden = !adapter.isInsecureHttp(); }

    if (st.reachable && st.verified) {
      var srcs = adapter.sources();
      var srcLabel = srcs.length > 1
        ? (srcs.length + ' 个已授权源')
        : (srcs.map(function (s) { return s.name; }).join(' · ') || cfg.sourceName);
      if (pill) {
        pill.textContent = 'LibreTV ' + (st.version ? 'v' + st.version + ' · ' : '') + srcLabel + ' · 已认证';
        pill.className = 'conn-pill is-ok';
      }
      if (homeSub) { homeSub.textContent = srcLabel || 'ON DEMAND'; }
      if (loginBox) { loginBox.hidden = true; }
      renderSourceBar();
    } else if (st.reachable && st.passwordRequired && !st.verified) {
      if (pill) {
        pill.textContent = 'LibreTV ' + (st.version ? 'v' + st.version + ' · ' : '') + '需要访问密码';
        pill.className = 'conn-pill is-warn';
      }
      if (homeSub) { homeSub.textContent = '需要登录'; }
      if (loginBox) { loginBox.hidden = false; }
    } else {
      if (pill) {
        pill.textContent = st.mixedContentBlocked ? 'HTTPS 混合内容受限' : '未连接 LibreTV（检查同源桥接或使用网页入口）';
        pill.className = 'conn-pill is-offline';
      }
      if (homeSub) { homeSub.textContent = cfg.sourceName || 'ON DEMAND'; }
      if (loginBox) { loginBox.hidden = true; }
    }
  }

  function renderSourceBar() {
    var bar = el('cinema-sources-bar');
    if (!bar || !adapter) { return; }
    var srcs = adapter.sources();
    bar.textContent = '';
    if (!srcs.length) { bar.hidden = true; return; }
    bar.hidden = false;

    var allBtn = d.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'glass-chip' + (selectedSourceKey === 'all' ? ' is-selected-chip' : '');
    allBtn.textContent = '全部 ' + srcs.length + ' 源';
    allBtn.onclick = function () {
      selectedSourceKey = 'all';
      renderSourceBar();
      if (activeTab === 'search' && el('cinema-query') && el('cinema-query').value.replace(/^\s+|\s+$/g, '')) {
        runSearch(el('cinema-query').value);
      }
    };
    bar.appendChild(allBtn);

    srcs.forEach(function (s) {
      var diag = sourceDiagMap[s.key];
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'glass-chip' + (selectedSourceKey === s.key ? ' is-selected-chip' : '') + (diag && diag.failed ? ' is-source-warn' : '');
      var suffix = '';
      if (diag) {
        suffix = diag.failed ? ' · 超时' : (' · ' + diag.count);
      }
      b.textContent = s.name + suffix;
      b.onclick = function () {
        selectedSourceKey = s.key;
        renderSourceBar();
        if (activeTab === 'search' && el('cinema-query') && el('cinema-query').value.replace(/^\s+|\s+$/g, '')) {
          runSearch(el('cinema-query').value);
        }
      };
      bar.appendChild(b);
    });
  }

  function renderTerms() {
    var box = el('cinema-terms-bar');
    if (!box) { return; }
    box.textContent = '';
    if (!terms.length) { box.hidden = true; return; }
    box.hidden = false;
    terms.slice(0, 8).forEach(function (term) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'glass-chip';
      b.textContent = term;
      b.onclick = function () {
        if (el('cinema-query')) { el('cinema-query').value = term; }
        runSearch(term);
      };
      box.appendChild(b);
    });
  }

  function renderOSK() {
    var box = el('cinema-osk');
    if (!box || box.children.length) { return; }
    OSK_KEYS.forEach(function (ch) {
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.className = 'osk-key';
      btn.textContent = ch;
      btn.onclick = function () {
        var inp = el('cinema-query');
        if (inp) { inp.value += ch; }
      };
      box.appendChild(btn);
    });
    var backBtn = d.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'osk-key osk-wide';
    backBtn.textContent = '退格';
    backBtn.onclick = function () {
      var inp = el('cinema-query');
      if (inp) { inp.value = inp.value.slice(0, -1); }
    };
    var clearBtn = d.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'osk-key osk-wide';
    clearBtn.textContent = '清空';
    clearBtn.onclick = function () {
      var inp = el('cinema-query');
      if (inp) { inp.value = ''; }
    };
    var goBtn = d.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'osk-key osk-wide osk-go';
    goBtn.textContent = '搜索';
    goBtn.onclick = function () {
      var inp = el('cinema-query');
      if (inp) { runSearch(inp.value); }
    };
    box.appendChild(backBtn);
    box.appendChild(clearBtn);
    box.appendChild(goBtn);
  }

  // ---------------- Milestone 1: Trending Now (Verified LibreTV /api/hot-list) ----------------

  function hotListTitle(id) {
    return adapter && adapter.hotListLabel ? adapter.hotListLabel(id) : id;
  }

  function updateTrendingDiag() {
    var meta = el('trending-meta');
    if (!meta) { return; }
    if (!trendingItems.length) { meta.textContent = ''; return; }
    var useP = postersEnabled();
    meta.textContent = hotListTitle(activeHotListId) +
      ' · HTTP ' + (trendingHttpStatus || 200) +
      ' · 共 ' + trendingStats.total + ' 部' +
      (useP ? (' · 海报已加载 ' + trendingStats.postersLoaded + '/' + trendingStats.total) : ' · 省电无图模式');
  }

  function renderTrending() {
    var wrap = el('trending-section');
    var grid = el('trending-grid');
    var empty = el('trending-empty');
    if (!wrap || !grid) { return; }

    wrap.hidden = activeTab !== 'trending';
    if (activeTab !== 'trending') { return; }

    grid.textContent = '';
    trendingStats = { total: trendingItems.length, postersLoaded: 0, postersFailed: 0 };

    if (!trendingItems.length) {
      if (empty) { empty.hidden = false; }
      updateTrendingDiag();
      return;
    }
    if (empty) { empty.hidden = true; }

    var usePosters = postersEnabled();

    trendingItems.forEach(function (movie) {
      var card = d.createElement('button');
      card.type = 'button';
      card.className = 'poster-card';
      card.setAttribute('data-movie-id', movie.id);

      var media = d.createElement('div');
      media.className = 'poster-frame';

      if (usePosters && movie.poster) {
        var img = d.createElement('img');
        img.className = 'poster-img';
        img.alt = movie.title;
        img.setAttribute('loading', 'lazy');
        img.onload = function () {
          trendingStats.postersLoaded++;
          updateTrendingDiag();
        };
        img.onerror = function () {
          trendingStats.postersFailed++;
          img.style.display = 'none';
          var fb = d.createElement('span');
          fb.className = 'poster-fallback';
          fb.textContent = movie.title;
          media.appendChild(fb);
          updateTrendingDiag();
        };
        img.src = movie.poster;
        media.appendChild(img);
      } else {
        var ph = d.createElement('span');
        ph.className = 'poster-fallback';
        ph.textContent = movie.title;
        media.appendChild(ph);
      }

      if (movie.rating) {
        var rate = d.createElement('span');
        rate.className = 'poster-rating';
        rate.textContent = '★ ' + movie.rating;
        media.appendChild(rate);
      }

      var typeTag = d.createElement('span');
      typeTag.className = 'poster-type-tag';
      typeTag.textContent = movie.typeName;
      media.appendChild(typeTag);

      card.appendChild(media);

      var title = d.createElement('strong');
      title.className = 'poster-title';
      title.textContent = movie.title;
      card.appendChild(title);

      var sub = d.createElement('span');
      sub.className = 'poster-sub';
      sub.textContent = (movie.year ? (movie.year + ' · ') : '') + 'ID ' + movie.id;
      card.appendChild(sub);

      card.onclick = function () { openTrendingMovie(movie); };
      grid.appendChild(card);
    });

    updateTrendingDiag();
  }

  function loadTrending(force) {
    if (!adapter) { return; }
    var st = adapter.status();
    if (!st.reachable) {
      trendingItems = [];
      renderTrending();
      if (el('trending-empty-text')) {
        el('trending-empty-text').textContent = st.lastError || '无法连接 LibreTV 服务，无法获取热门推荐。';
      }
      return;
    }
    if (st.passwordRequired && !st.verified) {
      trendingItems = [];
      renderTrending();
      if (el('trending-empty-text')) {
        el('trending-empty-text').textContent = '请先在上方输入 LibreTV 访问密码登录，即可加载实时「热门推荐」电影与剧集。';
      }
      return;
    }
    if (trendingLoaded && !force && trendingItems.length) {
      renderTrending();
      return;
    }

    var listName = hotListTitle(activeHotListId);
    setStatus('正在通过同源适配器获取 LibreTV「' + listName + '」（' + activeHotListId + '）…');
    if (el('trending-empty-text')) { el('trending-empty-text').textContent = '正在加载实时榜单数据…'; }
    adapter.getHotList(activeHotListId, function (err, items, code) {
      trendingHttpStatus = code || 0;
      updateConnectionBanner();
      if (err) {
        trendingItems = [];
        trendingLoaded = false;
        renderTrending();
        if (el('trending-empty-text')) { el('trending-empty-text').textContent = '榜单加载失败：' + err; }
        setStatus(err, true);
        if (code === 401 && el('cinema-auth-box')) { el('cinema-auth-box').hidden = false; }
        return;
      }
      trendingItems = items || [];
      trendingLoaded = true;
      renderTrending();
      setStatus(trendingItems.length
        ? ('已获取「' + listName + '」' + trendingItems.length + ' 部真实片单（HTTP ' + (code || 200) + '），选择任意海报检索红牛资源可播线路。')
        : '当前榜单返回空列表。');
    });
  }

  // ---------------- Milestone 2 & 3: Selectable Movie Details + VOD Search + Direct Playback ----------------

  function openTrendingMovie(movie) {
    currentVodMatches = [];
    // Immediately display modal with metadata + poster while searching configured VOD source (红牛资源)
    showDetailModal({
      title: movie.title,
      cover: movie.cover,
      poster: movie.poster,
      rating: movie.rating,
      doubanId: movie.id,
      typeName: movie.typeName,
      year: movie.year,
      desc: '正在向已授权片源（' + (adapter ? adapter.config().sourceName : '红牛资源') + '）检索可播放线路与剧集…',
      sourceName: '豆瓣推荐',
      episodes: [],
      searching: true
    });

    if (!adapter) { return; }
    // Search ALL authorized LibreTV sources in parallel so multi-source switching works without re-searching
    adapter.search(movie.title, function (err, matches, code) {
      if (err) {
        if (el('cd-desc')) { el('cd-desc').textContent = '检索可播片源失败：' + err; }
        if (el('cd-episodes')) { el('cd-episodes').textContent = '检索失败，请检查登录状态或手动搜索。'; }
        if (code === 401 && el('cinema-auth-box')) { el('cinema-auth-box').hidden = false; }
        return;
      }
      currentVodMatches = matches || [];
      if (!currentVodMatches.length) {
        if (el('cd-desc')) {
          el('cd-desc').textContent = '该影片在豆瓣热门推荐中，但当前已授权点播源暂未收录匹配片源。您可返回尝试缩短关键词手动搜索。';
        }
        if (el('cd-episodes')) {
          el('cd-episodes').textContent = '当前授权源暂无可播剧集（非每部推荐影片均在点播源有资源）。';
        }
        if (el('cd-play-btn')) { el('cd-play-btn').disabled = true; }
        return;
      }

      var exact = currentVodMatches.filter(function (m) { return m.name === movie.title; });
      var best = exact[0] || currentVodMatches[0];
      renderVodMatchChips(currentVodMatches, (best.sourceKey || '') + ':' + best.vodId, movie);
      loadVodDetailIntoModal(best, movie);
    }, 'all');
  }

  function renderVodMatchChips(matches, activeCompositeKey, baseMeta) {
    var box = el('cd-vod-matches');
    if (!box) { return; }
    box.textContent = '';
    if (!matches || matches.length <= 1) { box.hidden = true; return; }
    box.hidden = false;
    var label = d.createElement('span');
    label.className = 'cd-matches-label';
    label.textContent = '切换片源：';
    box.appendChild(label);
    matches.slice(0, 8).forEach(function (m) {
      var cid = (m.sourceKey || '') + ':' + m.vodId;
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'glass-chip' + (cid === activeCompositeKey ? ' is-selected-chip' : '');
      b.textContent = (m.sourceName || '片源') + (m.name && baseMeta && m.name !== baseMeta.title ? (' · ' + m.name) : '') + (m.remarks ? (' · ' + m.remarks) : '');
      b.onclick = function () {
        renderVodMatchChips(matches, cid, baseMeta);
        loadVodDetailIntoModal(m, baseMeta);
      };
      box.appendChild(b);
    });
  }

  function loadVodDetailIntoModal(vodItem, baseMeta) {
    if (el('cd-episodes')) { el('cd-episodes').textContent = '正在加载《' + vodItem.name + '》剧集与直连播放地址…'; }
    adapter.getDetail(vodItem, function (err, detail) {
      if (err || !detail) {
        if (el('cd-episodes')) { el('cd-episodes').textContent = '加载剧集失败：' + (err || '未知错误'); }
        return;
      }
      if (baseMeta) {
        if (baseMeta.poster) {
          detail.fallbackPoster = detail.poster || '';
          detail.poster = baseMeta.poster;
        }
        if (!detail.rating && baseMeta.rating) { detail.rating = baseMeta.rating; }
        if (!detail.doubanId && baseMeta.id) { detail.doubanId = baseMeta.id; }
      }
      showDetailModal(detail, true);
    });
  }

  function localVodItems() {
    if (!player) { return []; }
    return player.items().filter(function (x) { return x.kind === 'vod'; });
  }

  function formatTime(sec) {
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function formatRelTime(ts) {
    if (!ts) { return ''; }
    var diffMin = Math.floor((Date.now() - ts) / 60000);
    if (diffMin < 1) { return '刚刚'; }
    if (diffMin < 60) { return diffMin + ' 分钟前'; }
    var diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) { return diffHr + ' 小时前'; }
    return Math.floor(diffHr / 24) + ' 天前';
  }

  function currentList() {
    var local = localVodItems();
    var favs = player ? player.favorites() : [];
    var store = w.TVVodStore;

    if (activeTab === 'continue') {
      if (store && store.getContinueWatchingList) {
        return store.getContinueWatchingList().map(function (r) {
          var pct = (r.duration > 0 && r.time > 0) ? Math.min(99, Math.round((r.time / r.duration) * 100)) : 0;
          return {
            seriesProgress: r,
            seriesId: r.seriesId,
            name: r.title,
            title: r.title,
            poster: r.poster || '',
            typeName: r.episodeName || ('第 ' + ((r.episodeIndex || 0) + 1) + ' 集'),
            year: formatRelTime(r.updatedAt),
            remarks: (r.time > 5 ? (formatTime(r.time) + (pct ? (' · ' + pct + '%') : '')) : '待续播'),
            sourceName: r.sourceName || '在线影视',
            vodId: r.vodId || '',
            sourceKey: r.sourceKey || '',
            sources: r.sources || []
          };
        });
      }
      return [];
    }
    if (activeTab === 'watchlist') {
      if (store && store.loadWatchlist) {
        return store.loadWatchlist().map(function (wItem) {
          var badge = wItem.hasNewEpisodes ? '有新剧集' : (wItem.isCompleted ? '已完结' : '追剧中');
          var epInfo = '看到第' + (wItem.watchedEpisodeNumber || 0) + '集' + (wItem.latestEpisodeCount ? (' / 更至' + wItem.latestEpisodeCount + '集') : '');
          return {
            watchlistItem: wItem,
            seriesId: wItem.seriesId,
            name: wItem.title,
            title: wItem.title,
            poster: wItem.poster || '',
            typeName: badge,
            year: wItem.year || '',
            remarks: epInfo,
            sourceName: (wItem.sourceCount || 1) + ' 个片源',
            vodId: wItem.vodId || '',
            sourceKey: wItem.sourceKey || ''
          };
        });
      }
      return [];
    }
    if (activeTab === 'favorites') {
      return local.filter(function (x) { return favs.indexOf(TV.key(x)) >= 0; }).map(function (item) {
        return { local: item, name: item.name, typeName: item.group, year: '', remarks: item.urls.length + ' 条线路', sourceName: '已收藏' };
      });
    }
    if (activeTab === 'history') {
      if (store && store.getContinueWatchingList) {
        return store.getContinueWatchingList().map(function (r) {
          return {
            seriesProgress: r,
            seriesId: r.seriesId,
            isHistoryCard: true,
            name: r.title,
            title: r.title,
            poster: r.poster || '',
            typeName: r.episodeName || ('第 ' + ((r.episodeIndex || 0) + 1) + ' 集'),
            year: formatRelTime(r.updatedAt),
            remarks: r.time > 5 ? formatTime(r.time) : '已看',
            sourceName: r.sourceName || '历史',
            vodId: r.vodId || '',
            sourceKey: r.sourceKey || '',
            sources: r.sources || []
          };
        });
      }
      return [];
    }
    return results;
  }

  function renderGrid() {
    var grid = el('cinema-grid');
    var pager = el('cinema-pager');
    var empty = el('cinema-empty');
    if (!grid) { return; }

    var isTrending = activeTab === 'trending';
    grid.hidden = isTrending;
    if (isTrending) {
      if (empty) { empty.hidden = true; }
      if (pager) { pager.hidden = true; }
      renderTrending();
      return;
    }

    if (el('trending-section')) { el('trending-section').hidden = true; }

    var list = currentList();
    grid.textContent = '';

    var totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (page >= totalPages) { page = 0; }

    if (!list.length) {
      if (empty) {
        empty.hidden = false;
        var emptyText = el('cinema-empty-text');
        if (emptyText) {
          if (activeTab === 'continue') { emptyText.textContent = '暂无正在续播的影片。观看影片后会自动按电视剧聚合保存进度。'; }
          else if (activeTab === 'watchlist') { emptyText.textContent = '暂无追剧清单。在影片详情页点击「+ 加入追剧」即可追踪更新。'; }
          else if (activeTab === 'favorites') { emptyText.textContent = '暂无收藏的影视内容。打开影片详情点按「收藏」即可加入。'; }
          else if (activeTab === 'history') { emptyText.textContent = '暂无影视观看记录。'; }
          else { emptyText.textContent = '输入片名搜索 LibreTV 已授权片源（默认聚合四源）或切换至「热门推荐」。'; }
        }
      }
      if (pager) { pager.hidden = true; }
      return;
    }

    if (empty) { empty.hidden = true; }
    var usePosters = postersEnabled();

    list.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).forEach(function (item) {
      var card = d.createElement('button');
      card.type = 'button';
      card.className = 'poster-card';

      var media = d.createElement('div');
      media.className = 'poster-frame';
      var imgSrc = item.poster || item.pic || '';
      if (usePosters && imgSrc) {
        var img = d.createElement('img');
        img.className = 'poster-img';
        img.alt = item.name;
        img.setAttribute('loading', 'lazy');
        img.onerror = function () { img.style.display = 'none'; };
        img.src = imgSrc;
        media.appendChild(img);
      } else {
        var ph = d.createElement('span');
        ph.className = 'poster-fallback';
        ph.textContent = item.name;
        media.appendChild(ph);
      }
      var tag = d.createElement('span');
      tag.className = 'poster-type-tag';
      tag.textContent = item.typeName || item.sourceName || '点播';
      media.appendChild(tag);
      card.appendChild(media);

      var title = d.createElement('strong');
      title.className = 'poster-title';
      title.textContent = item.name;
      card.appendChild(title);

      var meta = d.createElement('span');
      meta.className = 'poster-sub';
      var srcBadge = item.sourceCount > 1 ? ('聚合 ' + item.sourceCount + ' 源') : (item.sourceName || '点播');
      meta.textContent = [item.year, item.remarks, srcBadge].filter(Boolean).join(' · ') || '点播';
      card.appendChild(meta);

      if (item.isHistoryCard && item.seriesId) {
        var delBtn = d.createElement('span');
        delBtn.className = 'poster-del-chip';
        delBtn.textContent = '删除';
        delBtn.onclick = function (ev) {
          if (ev && ev.stopPropagation) { ev.stopPropagation(); }
          if (w.TVVodStore && w.TVVodStore.deleteHistoryItem) {
            w.TVVodStore.deleteHistoryItem(item.seriesId);
            renderGrid();
            renderHomeContinueShelf();
          }
        };
        card.appendChild(delBtn);
      }

      card.onclick = function () { openDetail(item); };
      grid.appendChild(card);
    });

    if (pager) { pager.hidden = list.length <= PAGE_SIZE; }
    if (el('cinema-prev')) { el('cinema-prev').disabled = page <= 0; }
    if (el('cinema-next')) { el('cinema-next').disabled = (page + 1) * PAGE_SIZE >= list.length; }
    if (el('cinema-page-label')) { el('cinema-page-label').textContent = (page + 1) + ' / ' + totalPages; }
  }

  function runSearch(keyword) {
    var q = String(keyword || '').replace(/^\s+|\s+$/g, '');
    activeTab = 'search';
    syncTabButtons();
    page = 0;

    var localMatches = localVodItems().filter(function (x) {
      return !q || x.name.toLowerCase().indexOf(q.toLowerCase()) >= 0;
    }).map(function (item) {
      return { local: item, name: item.name, typeName: item.group, year: '', remarks: item.urls.length + ' 条线路', sourceName: '本地片库' };
    });

    results = localMatches;
    renderGrid();

    if (!q) {
      setStatus(localMatches.length ? ('本机点播片库共 ' + localMatches.length + ' 部') : '输入关键词开始搜索 LibreTV 片库');
      return;
    }

    saveTerm(q);
    if (!adapter) { return; }

    function executeRemoteSearch() {
      var scopeName = selectedSourceKey === 'all' ? '全部已授权源' : selectedSourceKey;
      setStatus('正在向 LibreTV 搜索「' + q + '」（' + scopeName + '）…');
      adapter.search(q, function (err, remoteItems, code, failures, searchedSources) {
        updateConnectionBanner();
        if (err) {
          setStatus(err, true);
          if (code === 401 && el('cinema-auth-box')) {
            el('cinema-auth-box').hidden = false;
            if (el('cinema-password')) { el('cinema-password').focus(); }
          }
          return;
        }
        sourceDiagMap = {};
        (searchedSources || adapter.sources()).forEach(function (s) {
          sourceDiagMap[s.key] = { count: 0, failed: false };
        });
        (remoteItems || []).forEach(function (item) {
          if (item.sourceKey) {
            if (!sourceDiagMap[item.sourceKey]) { sourceDiagMap[item.sourceKey] = { count: 0, failed: false }; }
            sourceDiagMap[item.sourceKey].count++;
          }
        });
        (failures || []).forEach(function (f) {
          if (f && f.sourceKey) {
            if (!sourceDiagMap[f.sourceKey]) { sourceDiagMap[f.sourceKey] = { count: 0, failed: true }; }
            sourceDiagMap[f.sourceKey].failed = true;
          }
        });
        renderSourceBar();

        var rawRemote = remoteItems || [];
        var aggregated = (w.TVVodStore && w.TVVodStore.aggregateSearchResults)
          ? w.TVVodStore.aggregateSearchResults(rawRemote).map(function (g) {
              g.name = g.title;
              return g;
            })
          : rawRemote;
        results = localMatches.concat(aggregated);
        renderGrid();
        var note = '共找到 ' + results.length + ' 部聚合影片（来自 ' + rawRemote.length + ' 条源结果）';
        if (failures && failures.length) {
          note += '（' + failures.length + ' 个源超时或异常，其余源正常）';
        }
        setStatus(note);
        if (results.length && el('cinema-grid') && el('cinema-grid').firstChild) {
          try { el('cinema-grid').firstChild.focus(); } catch (ignore) {}
        }
      }, selectedSourceKey);
    }

    if (!adapter.status().reachable) {
      setStatus('正在连接 LibreTV 并搜索「' + q + '」…');
      adapter.checkStatus(function () {
        updateConnectionBanner();
        executeRemoteSearch();
      });
    } else {
      executeRemoteSearch();
    }
  }

  function openDetail(item) {
    currentVodMatches = [];
    if (el('cd-vod-matches')) { el('cd-vod-matches').hidden = true; }
    if (item.local) {
      showDetailModal({
        title: item.local.name,
        typeName: item.local.group,
        year: '',
        desc: '本机点播影片，直接通过原生 HLS/MP4 或 VLC 播放。',
        sourceName: '本机片库',
        localItem: item.local,
        episodes: item.local.urls.map(function (u, i) { return { name: '线路 ' + (i + 1), url: u }; })
      });
      return;
    }

    if (!adapter) { return; }
    // If opened from Continue Watching / History / Watchlist without vodId, resolve via search automatically
    if (!item.vodId && (item.seriesProgress || item.watchlistItem)) {
      openTrendingDetail({ title: item.name || item.title, cover: item.poster || '' });
      return;
    }
    // Use pre-aggregated multi-provider sources[] directly (no duplicate search!)
    if (Array.isArray(item.sources) && item.sources.length > 0) {
      currentVodMatches = item.sources.slice();
    } else {
      var siblings = results.filter(function (r) { return !r.local && r.name === item.name; });
      currentVodMatches = siblings.length > 1 ? siblings : [item];
    }
    var primaryMatch = currentVodMatches[0] || item;
    var preserve = currentVodMatches.length > 1;
    if (preserve) {
      renderVodMatchChips(currentVodMatches, (primaryMatch.sourceKey || '') + ':' + primaryMatch.vodId, { title: item.name, poster: item.poster });
    }
    setStatus('正在加载《' + item.name + '》（' + (primaryMatch.sourceName || item.sourceName || '片源') + '）剧集与直连线路…');
    adapter.getDetail(primaryMatch, function (err, detail, code) {
      updateConnectionBanner();
      if (err) {
        setStatus(err, true);
        if (code === 401 && el('cinema-auth-box')) { el('cinema-auth-box').hidden = false; }
        return;
      }
      if (item.poster && !detail.poster) { detail.poster = item.poster; }
      if (item.seriesId) { detail.seriesId = item.seriesId; }
      setStatus('');
      showDetailModal(detail, preserve);
    });
  }

  function showDetailModal(detail, preserveMatches) {
    currentDetail = detail;
    selectedEpIdx = 0;
    if (w.TVVodStore && w.TVVodStore.getSeriesProgress && detail && detail.episodes && detail.episodes.length) {
      var savedProg = w.TVVodStore.getSeriesProgress(detail.seriesId || detail.title, detail.title);
      if (savedProg && typeof savedProg.episodeIndex === 'number' && savedProg.episodeIndex >= 0 && savedProg.episodeIndex < detail.episodes.length) {
        selectedEpIdx = savedProg.episodeIndex;
      }
    }
    var modal = el('cinema-detail');
    if (!modal) { return; }

    if (el('cd-watchlist-btn') && w.TVVodStore && w.TVVodStore.isInWatchlist) {
      var tracked = w.TVVodStore.isInWatchlist(detail.seriesId || detail.title);
      el('cd-watchlist-btn').textContent = tracked ? '✓ 追剧中' : '+ 加入追剧';
    }

    if (!preserveMatches && el('cd-vod-matches')) {
      el('cd-vod-matches').hidden = true;
    }

    el('cd-title').textContent = detail.title;
    el('cd-meta').textContent = [
      detail.rating ? ('★ ' + detail.rating) : '',
      detail.year,
      detail.area,
      detail.typeName,
      detail.remarks,
      detail.sourceName,
      detail.doubanId ? ('ID ' + detail.doubanId) : ''
    ].filter(Boolean).join(' · ');
    el('cd-desc').textContent = detail.desc || '选择下方剧集即可直接播放。';

    var coverWrap = el('cd-cover-wrap');
    if (coverWrap) {
      coverWrap.textContent = '';
      var imgSrc = detail.poster || detail.cover || '';
      if (postersEnabled() && imgSrc) {
        var img = d.createElement('img');
        img.alt = detail.title;
        img.className = 'cd-cover';
        img.onerror = function () {
          if (detail.fallbackPoster && img.src !== detail.fallbackPoster) {
            img.src = detail.fallbackPoster;
            detail.fallbackPoster = '';
          } else {
            coverWrap.hidden = true;
          }
        };
        img.src = imgSrc;
        coverWrap.appendChild(img);
        coverWrap.hidden = false;
      } else {
        coverWrap.hidden = true;
      }
    }

    var modeNote = el('cd-playback-mode');
    if (modeNote && adapter) {
      modeNote.textContent = adapter.config().allowProxy
        ? '服务端代理播放（消耗云流量）'
        : '直连原站 HLS/MP4 · 零阿里云视频流量';
    }

    var epGrid = el('cd-episodes');
    epGrid.textContent = '';
    var hasEps = !!(detail.episodes && detail.episodes.length);
    if (el('cd-play-btn')) { el('cd-play-btn').disabled = !hasEps; }

    if (detail.searching) {
      epGrid.textContent = '正在检索可播放剧集…';
    } else if (!hasEps) {
      epGrid.textContent = '该影片暂未返回可直接播放的 HTTP(S) 剧集地址。';
    } else {
      detail.episodes.forEach(function (ep, idx) {
        var b = d.createElement('button');
        b.type = 'button';
        b.className = 'ep-pill' + (idx === 0 ? ' is-selected' : '');
        b.textContent = ep.name;
        b.onclick = function () {
          selectedEpIdx = idx;
          syncEpSelection();
          playSelectedEpisode();
        };
        epGrid.appendChild(b);
      });
    }

    syncEpSelection();
    modal.hidden = false;
    // Always place initial/ready focus directly onto the Play button ("立即播放"), never stuck on "返回列表"
    if (hasEps && el('cd-play-btn')) {
      w.setTimeout(function () {
        try { el('cd-play-btn').focus(); } catch (ignore) {}
      }, 20);
    } else if (!preserveMatches && el('cd-close-btn')) {
      w.setTimeout(function () {
        try { el('cd-close-btn').focus(); } catch (ignore) {}
      }, 20);
    }
  }

  function syncEpSelection() {
    var epGrid = el('cd-episodes');
    if (epGrid) {
      Array.prototype.forEach.call(epGrid.children, function (btn, idx) {
        btn.className = 'ep-pill' + (idx === selectedEpIdx ? ' is-selected' : '');
      });
    }
    var vlcBtn = el('cd-vlc-btn');
    var copyBtn = el('cd-copy-btn');
    var diagEl = el('cd-stream-diag');
    var curEp = currentDetail && currentDetail.episodes && currentDetail.episodes[selectedEpIdx];
    if (vlcBtn) {
      if (curEp) {
        vlcBtn.href = w.TV ? w.TV.vlc(curEp.url) : '#';
        vlcBtn.hidden = false;
      } else {
        vlcBtn.href = '#';
        vlcBtn.hidden = true;
      }
    }
    if (copyBtn) {
      copyBtn.hidden = !curEp;
      copyBtn.textContent = '复制播放地址';
    }
    if (diagEl) {
      if (curEp) {
        var fmt = /\.m3u8(\?|$|#)/i.test(curEp.url) ? 'HLS (M3U8)' : (/\.mp4(\?|$|#)/i.test(curEp.url) ? 'MP4' : '直链');
        diagEl.textContent = '直连地址（' + fmt + '）：' + curEp.url;
        diagEl.hidden = false;
      } else {
        diagEl.textContent = '';
        diagEl.hidden = true;
      }
    }
    syncDetailCastButtons();
  }

  function syncDetailCastButtons() {
    var castActive = !!(w.TVCast && w.TVCast.isActiveTarget && w.TVCast.isActiveTarget());
    var recName = (w.TVCast && w.TVCast.activeReceiverName) ? w.TVCast.activeReceiverName() : '客厅电视';
    var st = (w.TVCast && w.TVCast.activeStatus) ? w.TVCast.activeStatus() : null;
    var sameTitle = !!(castActive && st && currentDetail && st.title && st.title === currentDetail.title);
    var label = sameTitle ? ('正在' + recName + '播放') : (castActive ? ('在' + recName + '播放') : '投屏到电视');
    if (el('cd-cast-main-btn')) { el('cd-cast-main-btn').textContent = label; }
    if (el('cd-cast-btn')) { el('cd-cast-btn').textContent = label; }
  }

  function isPlayableMediaUrl(u) {
    if (!u || typeof u !== 'string') { return false; }
    if (!/^https?:\/\//i.test(u)) { return false; }
    if (/\.html?(\?|$)/i.test(u)) { return false; }
    return true;
  }

  function buildCastContext(epIndexOverride) {
    if (!currentDetail || !currentDetail.episodes || !currentDetail.episodes.length) { return null; }
    var idx = typeof epIndexOverride === 'number' ? epIndexOverride : selectedEpIdx;
    var savedPosSec = 0;
    // Resume previously watched episode & position when available and no explicit override was requested
    if (typeof epIndexOverride !== 'number' && w.TVVodPlayer && w.TVVodPlayer.getSavedProgress) {
      var saved = w.TVVodPlayer.getSavedProgress(currentDetail.vodId || currentDetail.title);
      if (saved && typeof saved.episodeIndex === 'number' && saved.episodeIndex >= 0 && saved.episodeIndex < currentDetail.episodes.length) {
        idx = saved.episodeIndex;
        savedPosSec = saved.time > 5 ? Math.floor(saved.time) : 0;
      }
    }
    if (idx < 0 || idx >= currentDetail.episodes.length) { idx = 0; }
    var ep = currentDetail.episodes[idx];
    var playUrl = adapter ? adapter.playbackUrl(ep.url) : ep.url;
    if (!isPlayableMediaUrl(playUrl)) {
      // Find first playable episode URL
      for (var i = 0; i < currentDetail.episodes.length; i++) {
        var cand = adapter ? adapter.playbackUrl(currentDetail.episodes[i].url) : currentDetail.episodes[i].url;
        if (isPlayableMediaUrl(cand)) { idx = i; ep = currentDetail.episodes[i]; playUrl = cand; break; }
      }
    }
    if (!isPlayableMediaUrl(playUrl)) { return null; }
    var epList = currentDetail.episodes.map(function (eItem) {
      return {
        name: eItem.name || '',
        url: adapter ? adapter.playbackUrl(eItem.url) : eItem.url
      };
    }).filter(function (eItem) { return isPlayableMediaUrl(eItem.url); });

    var sources = (currentVodMatches || []).map(function (m) {
      return {
        sourceKey: m.sourceKey || '',
        sourceName: m.sourceName || '默认源',
        vodId: m.vodId || m.id || '',
        sourceConfig: m.sourceConfig || null
      };
    });

    return {
      mediaType: 'vod',
      mediaUrl: playUrl,
      title: currentDetail.title || '在线影视',
      poster: currentDetail.poster || currentDetail.pic || '',
      vodId: String(currentDetail.vodId || currentDetail.id || currentDetail.title || ''),
      episodeId: String(idx),
      episodeTitle: ep.name || ('第 ' + (idx + 1) + ' 集'),
      episodeIndex: idx,
      totalEpisodes: epList.length,
      sourceId: currentDetail.sourceKey || '',
      sourceName: currentDetail.sourceName || '红牛资源',
      sourceIndex: 0,
      startPosition: savedPosSec,
      startPositionMs: savedPosSec * 1000,
      episodes: epList,
      sources: sources
    };
  }

  function playSelectedEpisode() {
    if (!currentDetail || !currentDetail.episodes || !currentDetail.episodes[selectedEpIdx]) { return; }
    // Persistent Cast target: automatically cast directly to connected TV without re-opening picker!
    if (w.TVCast && w.TVCast.isActiveTarget && w.TVCast.isActiveTarget()) {
      var castCtx = buildCastContext(selectedEpIdx);
      if (castCtx) {
        w.TVCast.castMedia(castCtx);
        if (el('cinema-detail')) { el('cinema-detail').hidden = true; }
        return;
      }
    }
    // Launch Dedicated VOD Player (with episode drawer, seek bar, auto-next, multi-source & progress resume)
    if (w.TVVodPlayer && w.TVVodPlayer.openSession && !currentDetail.localItem) {
      w.TVVodPlayer.openSession(currentDetail, selectedEpIdx, currentVodMatches, null);
      return;
    }

    var ep = currentDetail.episodes[selectedEpIdx];
    var playUrl = adapter ? adapter.playbackUrl(ep.url) : ep.url;

    // Stop any running Live TV before starting VOD (prevent simultaneous playback!)
    if (player && player.releasePlayback) { player.releasePlayback(); }

    var vodItem;
    if (currentDetail.localItem) {
      vodItem = currentDetail.localItem;
    } else {
      var epName = currentDetail.title + (currentDetail.episodes.length > 1 ? ' · ' + ep.name : '');
      // Ephemeral descriptor: NEVER write temporary episode URLs into local library!
      vodItem = {
        ephemeral: true,
        name: epName,
        seriesId: currentDetail.seriesId || '',
        seriesTitle: currentDetail.title,
        episodeName: ep.name || '',
        sourceKey: currentDetail.sourceKey || '',
        sourceName: currentDetail.sourceName || '在线影视',
        kind: 'vod',
        group: currentDetail.typeName || '在线影视',
        urls: [playUrl]
      };
    }

    if (vodItem && player) {
      if (el('cinema-detail')) { el('cinema-detail').hidden = true; }
      player.play(vodItem, currentDetail.localItem ? selectedEpIdx : 0);
      if (w.TVControl && w.TVControl.enterMode) {
        w.TVControl.enterMode('clean');
      }
    }
  }

  function syncTabButtons() {
    var btns = d.querySelectorAll('[data-cinema-tab]');
    Array.prototype.forEach.call(btns, function (b) {
      var active = b.getAttribute('data-cinema-tab') === activeTab;
      b.className = 'glass-tab' + (active ? ' is-active' : '');
      b.setAttribute('aria-pressed', String(active));
    });
    var kindBtns = d.querySelectorAll('[data-hotlist-id]');
    Array.prototype.forEach.call(kindBtns, function (b) {
      var active = b.getAttribute('data-hotlist-id') === activeHotListId;
      b.className = 'btn-glass-sm' + (active ? ' btn-orange-outline' : '');
      b.setAttribute('aria-pressed', String(active));
    });
  }

  function onOpen() {
    loadTerms();
    renderTerms();
    renderOSK();
    syncTabButtons();
    if (el('cinema-posters-toggle') && adapter) {
      el('cinema-posters-toggle').checked = adapter.config().showPosters;
    }
    if (adapter) {
      updateConnectionBanner();
      adapter.checkStatus(function () {
        updateConnectionBanner();
        if (activeTab === 'trending') {
          loadTrending(false);
        } else {
          renderGrid();
        }
      });
    }
  }

  function wireEvents() {
    if (el('cinema-back')) {
      el('cinema-back').onclick = function () {
        if (adapter) { adapter.cancel(); }
        if (w.TVUI) { w.TVUI.showView('home'); }
      };
    }

    if (el('cinema-search-form')) {
      el('cinema-search-form').onsubmit = function (e) {
        e.preventDefault();
        runSearch(el('cinema-query').value);
      };
    }

    if (el('cinema-osk-toggle')) {
      el('cinema-osk-toggle').onclick = function () {
        var osk = el('cinema-osk');
        if (osk) { osk.hidden = !osk.hidden; }
      };
    }

    if (el('cinema-auth-form')) {
      el('cinema-auth-form').onsubmit = function (e) {
        e.preventDefault();
        var passInput = el('cinema-password');
        var pw = passInput ? passInput.value : '';
        if (passInput) { passInput.value = ''; }
        setStatus('正在向 LibreTV 验证密码…');
        adapter.login(pw, function (err) {
          if (err) {
            setStatus(err, true);
            return;
          }
          setStatus('登录成功，正在加载实时热门推荐与已授权片源…');
          adapter.checkStatus(function () {
            updateConnectionBanner();
            loadTrending(true);
          });
        });
      };
    }

    if (el('cinema-check-btn')) {
      el('cinema-check-btn').onclick = function () {
        setStatus('正在刷新 LibreTV 服务状态…');
        adapter.checkStatus(function (err) {
          updateConnectionBanner();
          if (err) { setStatus(err, true); }
          else { loadTrending(true); }
        });
      };
    }

    if (el('cinema-posters-toggle')) {
      el('cinema-posters-toggle').onchange = function () {
        if (adapter) { adapter.setConfig({ showPosters: this.checked }); }
        if (activeTab === 'trending') { renderTrending(); }
        else { renderGrid(); }
      };
    }

    Array.prototype.forEach.call(d.querySelectorAll('[data-cinema-tab]'), function (btn) {
      btn.onclick = function () {
        activeTab = btn.getAttribute('data-cinema-tab');
        page = 0;
        syncTabButtons();
        if (activeTab === 'trending') {
          if (trendingLoaded && trendingItems.length) {
            setStatus('已获取 ' + trendingItems.length + ' 部实时热门推荐（来源：LibreTV / 豆瓣），选择任意海报查看详情与可播线路。', false);
          } else {
            setStatus('', false);
          }
          loadTrending(false);
        } else {
          renderGrid();
        }
      };
    });

    Array.prototype.forEach.call(d.querySelectorAll('[data-hotlist-id]'), function (btn) {
      btn.onclick = function () {
        var nextId = btn.getAttribute('data-hotlist-id');
        if (nextId === activeHotListId && trendingItems.length) { return; }
        activeHotListId = nextId;
        trendingLoaded = false;
        syncTabButtons();
        loadTrending(true);
      };
    });

    if (el('trending-refresh-btn')) {
      el('trending-refresh-btn').onclick = function () {
        trendingLoaded = false;
        loadTrending(true);
      };
    }

    if (el('cinema-prev')) { el('cinema-prev').onclick = function () { page--; renderGrid(); }; }
    if (el('cinema-next')) { el('cinema-next').onclick = function () { page++; renderGrid(); }; }

    if (el('cd-close-btn')) {
      el('cd-close-btn').onclick = function () {
        el('cinema-detail').hidden = true;
      };
    }
    if (el('cd-play-btn')) { el('cd-play-btn').onclick = playSelectedEpisode; }
    if (el('cd-copy-btn')) {
      el('cd-copy-btn').onclick = function () {
        var ep = currentDetail && currentDetail.episodes && currentDetail.episodes[selectedEpIdx];
        if (!ep || !player || !player.copyText) { return; }
        player.copyText(ep.url, function (ok) {
          el('cd-copy-btn').textContent = ok ? '✓ 已复制地址' : '复制失败';
          setStatus(ok ? ('已复制直连播放地址（可粘贴至 VLC 测试）：' + ep.url) : '剪贴板复制失败，请长按下方地址手动复制。', !ok);
        });
      };
    }
    if (el('cd-watchlist-btn')) {
      el('cd-watchlist-btn').onclick = function () {
        if (!currentDetail || !w.TVVodStore || !w.TVVodStore.toggleWatchlist) { return; }
        var added = w.TVVodStore.toggleWatchlist({
          seriesId: currentDetail.seriesId || '',
          title: currentDetail.title,
          year: currentDetail.year || '',
          typeName: currentDetail.typeName || '',
          poster: currentDetail.poster || currentDetail.cover || '',
          vodId: currentDetail.vodId || '',
          sourceKey: currentDetail.sourceKey || '',
          sourceName: currentDetail.sourceName || '',
          sourceCount: currentVodMatches ? currentVodMatches.length : 1,
          totalEpisodes: currentDetail.episodes ? currentDetail.episodes.length : 0,
          remarks: currentDetail.remarks || ''
        });
        el('cd-watchlist-btn').textContent = added ? '✓ 追剧中' : '+ 加入追剧';
        renderHomeContinueShelf();
      };
    }
    if (el('cinema-clear-history')) {
      el('cinema-clear-history').onclick = function () {
        if (!w.TVVodStore || !w.TVVodStore.clearAllHistory) { return; }
        if (w.confirm && !w.confirm('确认清空全部点播观看历史吗？（不会删除收藏和追剧列表）')) { return; }
        w.TVVodStore.clearAllHistory();
        renderGrid();
        renderHomeContinueShelf();
      };
    }
    if (el('cd-fav-btn')) {
      el('cd-fav-btn').onclick = function () {
        if (!currentDetail || !player) { return; }
        var ep = currentDetail.episodes && currentDetail.episodes[selectedEpIdx];
        var item = currentDetail.localItem || (ep ? player.addMovie({
          name: currentDetail.title,
          kind: 'vod',
          group: currentDetail.typeName || '在线影视',
          urls: [ep.url]
        }) : null);
        if (item) {
          var fav = player.toggleFavorite(item);
          el('cd-fav-btn').textContent = fav ? '★ 已收藏' : '☆ 收藏';
        }
      };
    }
  }

  function renderHomeContinueShelf() {
    var wrap = el('home-vod-continue-section');
    var rail = el('home-vod-continue-rail');
    if (!wrap || !rail || !w.TVVodStore || !w.TVVodStore.getContinueWatchingList) { return; }
    var list = w.TVVodStore.getContinueWatchingList();
    rail.textContent = '';
    if (!list.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    list.slice(0, 6).forEach(function (r) {
      var card = d.createElement('div');
      card.className = 'home-continue-card';
      card.setAttribute('tabindex', '0');

      var posterHtml = r.poster
        ? '<img class="home-continue-poster" src="' + String(r.poster).replace(/"/g, '&quot;') + '" alt="">'
        : '<div class="home-continue-poster home-continue-poster-ph">' + String(r.title || '').slice(0, 4) + '</div>';
      var pct = (r.duration > 0 && r.time > 0) ? Math.min(100, Math.round((r.time / r.duration) * 100)) : 0;
      var epStr = r.episodeName || ('第 ' + ((r.episodeIndex || 0) + 1) + ' 集');
      var progStr = r.time > 5 ? (formatTime(r.time) + (r.duration > 0 ? (' / ' + formatTime(r.duration)) : '')) : '待续播';

      card.innerHTML =
        posterHtml +
        '<div class="home-continue-body">' +
          '<div class="home-continue-title"></div>' +
          '<div class="home-continue-meta"></div>' +
          '<div class="home-continue-bar"><span style="width:' + pct + '%;"></span></div>' +
          '<div class="home-continue-actions">' +
            '<button type="button" class="btn-glass-sm btn-orange-outline hc-resume">继续播放</button>' +
            '<button type="button" class="btn-glass-sm hc-eps">选集</button>' +
            '<button type="button" class="btn-glass-sm hc-src">换源</button>' +
          '</div>' +
        '</div>';
      card.querySelector('.home-continue-title').textContent = r.title;
      card.querySelector('.home-continue-meta').textContent = epStr + ' · ' + progStr + ' · ' + (r.sourceName || '在线影视') + ' · ' + formatRelTime(r.updatedAt);

      function openSeries(autoPlay) {
        if (w.TVUI && w.TVUI.showView) { w.TVUI.showView('cinema'); }
        openDetail({
          seriesProgress: r,
          seriesId: r.seriesId,
          name: r.title,
          title: r.title,
          poster: r.poster || '',
          vodId: r.vodId || '',
          sourceKey: r.sourceKey || '',
          sourceName: r.sourceName || '',
          sources: r.sources || []
        });
        if (autoPlay && r.vodId && adapter) {
          adapter.getDetail({ vodId: r.vodId, sourceKey: r.sourceKey || '', sourceName: r.sourceName || '', name: r.title }, function (err, detail) {
            if (!err && detail && detail.episodes && detail.episodes.length && w.TVVodPlayer && w.TVVodPlayer.openSession) {
              if (r.poster && !detail.poster) { detail.poster = r.poster; }
              detail.seriesId = r.seriesId;
              w.TVVodPlayer.openSession(detail, r.episodeIndex || 0, r.sources || [], null, { resumeSec: r.time || 0 });
            }
          });
        }
      }

      card.querySelector('.hc-resume').onclick = function (e) { e.stopPropagation(); openSeries(true); };
      card.querySelector('.hc-eps').onclick = function (e) { e.stopPropagation(); openSeries(false); };
      card.querySelector('.hc-src').onclick = function (e) { e.stopPropagation(); openSeries(false); };
      card.onclick = function () { openSeries(false); };
      rail.appendChild(card);
    });
  }

  w.TVCinema = {
    onOpen: onOpen,
    search: runSearch,
    loadTrending: loadTrending,
    renderHomeContinueShelf: renderHomeContinueShelf,
    getCastContext: buildCastContext,
    syncDetailCastButtons: syncDetailCastButtons,
    trendingStats: function () { return trendingStats; },
    updateConnectionBanner: updateConnectionBanner,
    onCloseDetail: function () {
      var target = activeTab === 'trending'
        ? (el('trending-grid') && el('trending-grid').firstChild)
        : (el('cinema-grid') && el('cinema-grid').firstChild);
      if (target) { try { target.focus(); } catch (ignore) {} }
    }
  };

  if (el('view-cinema')) {
    loadTerms();
    wireEvents();
    updateConnectionBanner();
    renderHomeContinueShelf();
  }
}(window, document));
