/* Home TV 2.0 | Bilingual i18n & UI Preferences | ES5 */
(function (w, d) {
  'use strict';

  var PREFS_KEY = 'home-tv-ui-prefs';
  var prefs = {
    lang: 'zh',
    lowResource: false,
    digitTimeout: 1500,
    showFallbackBtn: true
  };

  try {
    var saved = JSON.parse(w.localStorage.getItem(PREFS_KEY) || '{}');
    if (saved && typeof saved === 'object') {
      if (saved.lang === 'zh' || saved.lang === 'en') { prefs.lang = saved.lang; }
      if (typeof saved.lowResource === 'boolean') { prefs.lowResource = saved.lowResource; }
      if (typeof saved.showFallbackBtn === 'boolean') { prefs.showFallbackBtn = saved.showFallbackBtn; }
      if (isFinite(saved.digitTimeout) && saved.digitTimeout >= 800 && saved.digitTimeout <= 5000) {
        prefs.digitTimeout = Math.floor(saved.digitTimeout);
      }
    }
  } catch (ignore) {}

  var DICT = {
    zh: {
      homeTvTitle: '电视',
      homeCinemaTitle: '在线影视',
      homeCinemaSub: '即将推出',
      homeHint: '方向键选择 · 确认进入 · 轻点画面选台',
      comingTitle: '在线影视',
      comingBadge: '即将推出 · COMING SOON',
      comingDesc: '在线电影与剧集点播将在后续版本推出，当前版本专注提供稳定、纯净的家庭电视直播体验。',
      btnReturnHome: '返回桌面',
      btnEnterTv: '进入电视',
      liveTag: '直播',
      vodTag: '点播',
      playingTag: '播放中',
      favAdd: '收藏',
      favDone: '已收藏',
      btnPlay: '播放',
      btnDelete: '删除',
      btnBackHome: '返回桌面',
      btnChannelMenu: '频道列表',
      btnLastChannel: '回看上一台',
      btnPlayPause: '播放 / 暂停',
      btnNextSource: '切换线路',
      btnKeepSource: '记住此线路',
      btnNativeFull: '原生全屏',
      btnVlc: '用 VLC 打开',
      btnStop: '停止',
      btnPrevPage: '上一页',
      btnNextPage: '下一页',
      btnShowMore: '显示更多',
      fabChannels: '频道',
      promptTapPlay: '点击开始播放',
      promptHint: 'iOS 播放需要轻点一次，也可以直接打开频道列表或用 VLC 打开。',
      menuTitle: '频道列表',
      menuHint: '↑↓ 选台 · ←→ 分类 · OK 确认 · 轻点右侧关闭',
      catAll: '全部',
      catFav: '收藏',
      catRecent: '最近观看',
      catCctv: 'CCTV',
      catWeishi: '卫视',
      catLocal: '地方台',
      catNews: '新闻',
      catDoc: '纪录片',
      catOther: '其他',
      digitLabel: '数字换台',
      digitNoMatch: '无对应频道',
      libAllGroups: '所有分类',
      libEmptyFav: '暂无收藏频道。在播放界面点按「收藏」即可加入。',
      libEmptyHistory: '暂无观看记录。开始播放频道后会自动记录。',
      settingsTitle: '系统设置',
      setSubNotice: '本应用独立运行于 iPad，不依赖常驻 Mac；仅播放您已获授权的直播与个人媒体。',
      setTabDisplay: '播放与界面',
      setTabUpdates: '频道与更新',
      setTabRemote: '遥控器诊断',
      setTabBackup: '导入与备份',
      setTabAdvanced: '扩展与说明',
      setLangLabel: '界面语言 / Language',
      setLowResLabel: '低资源模式（禁用过渡动效，适合旧款 iPad）',
      setFallbackBtnLabel: '播放时显示左下角轻量化「频道」快捷按钮（推荐 iPad 开启）',
      setAutoHideLabel: '频道菜单自动隐藏等待（秒）',
      setDigitTimeoutLabel: '数字选台确认等待（毫秒）',
      setChannelNumTitle: '当前直播频道编号',
      setSaveNum: '保存当前频道编号',
      setDisplayHeading: '播放与界面偏好',
      setUpdatesHeading: '版本与远程频道更新',
      setCheckUpdatesBtn: '检查更新',
      setApplyUpdateBtn: '下载并合并频道库',
      setRollbackBtn: '恢复上次可用频道库',
      setClearSwBtn: '清理离线壳缓存',
      setSaveBaseBtn: '保存更新源地址',
      setRemoteSummary: '遥控器诊断与配对',
      setHidTitle: '蓝牙键盘 / HID 实体遥控器按键诊断与学习',
      setLearnBtn: '学习按键',
      setResetBtn: '恢复默认',
      setExportMapBtn: '导出配置',
      setImportMapBtn: '导入配置',
      setPhoneTitle: '手机遥控器',
      setPairBtn: '生成邀请',
      setAcceptBtn: '接受手机回复',
      setDisconnectBtn: '断开配对',
      setCatalogTitle: '频道库管理',
      setCatalogUpdateBtn: '恢复内置 74 频道',
      setManualTitle: '添加节目 / 更新同名节目',
      setManualSaveBtn: '保存节目',
      setBackupImportTitle: '导入 M3U / JSON 备份',
      setBackupPasteBtn: '导入文字',
      setBackupFetchBtn: '读取列表',
      setBackupExportTitle: '导出备份与数据维护',
      setBackupExportBtn: '导出完整备份',
      setBackupClearBtn: '清空历史',
      setVodSummary: '影视服务适配器（后续版本）',
      setVodSaveBtn: '保存配置',
      setVodTestBtn: '测试服务连接'
    },
    en: {
      homeTvTitle: 'Live TV',
      homeCinemaTitle: 'On Demand',
      homeCinemaSub: 'Coming Soon',
      homeHint: 'D-Pad to navigate · OK to enter · Tap screen for channels',
      comingTitle: 'On Demand',
      comingBadge: 'COMING SOON',
      comingDesc: 'Online movies and television series will arrive in a future release. This edition focuses on a reliable living-room Live TV experience.',
      btnReturnHome: 'Back to Home',
      btnEnterTv: 'Watch Live TV',
      liveTag: 'LIVE',
      vodTag: 'VOD',
      playingTag: 'PLAYING',
      favAdd: 'Favorite',
      favDone: 'Favorited',
      btnPlay: 'Play',
      btnDelete: 'Delete',
      btnBackHome: 'Home',
      btnChannelMenu: 'Channels',
      btnLastChannel: 'Last Channel',
      btnPlayPause: 'Play / Pause',
      btnNextSource: 'Switch Source',
      btnKeepSource: 'Remember Source',
      btnNativeFull: 'iOS Fullscreen',
      btnVlc: 'Open in VLC',
      btnStop: 'Stop',
      btnPrevPage: 'Prev',
      btnNextPage: 'Next',
      btnShowMore: 'Show More',
      fabChannels: 'Channels',
      promptTapPlay: 'Tap to Play',
      promptHint: 'iOS requires one tap to start playback, or open the channel list / VLC.',
      menuTitle: 'Channels',
      menuHint: '↑↓ Channel · ←→ Category · OK Select · Tap outside to close',
      catAll: 'All',
      catFav: 'Favorites',
      catRecent: 'Recent',
      catCctv: 'CCTV',
      catWeishi: 'Satellite',
      catLocal: 'Local',
      catNews: 'News',
      catDoc: 'Documentary',
      catOther: 'Other',
      digitLabel: 'CHANNEL',
      digitNoMatch: 'No channel found',
      libAllGroups: 'All Categories',
      libEmptyFav: 'No favorite channels yet. Tap Favorite while watching to pin one.',
      libEmptyHistory: 'No watch history yet. Start watching to record channels.',
      settingsTitle: 'Settings',
      setSubNotice: 'Runs independently on iPad with zero Mac server required. Plays only your authorized streams.',
      setTabDisplay: 'Display & TV',
      setTabUpdates: 'Channels & Updates',
      setTabRemote: 'Remote Diagnostics',
      setTabBackup: 'Import & Backup',
      setTabAdvanced: 'Advanced & Docs',
      setLangLabel: 'Interface Language / 界面语言',
      setLowResLabel: 'Low-Resource Mode (disable transitions for older iPads)',
      setFallbackBtnLabel: 'Show subtle corner Channels button while watching (recommended on iPad)',
      setAutoHideLabel: 'Channel Menu Auto-Hide Delay (seconds)',
      setDigitTimeoutLabel: 'Numeric Channel Entry Timeout (ms)',
      setChannelNumTitle: 'Current Live Channel Number',
      setSaveNum: 'Save Channel Number',
      setDisplayHeading: 'Display & Playback Preferences',
      setUpdatesHeading: 'Versioning & Remote Channel Updates',
      setCheckUpdatesBtn: 'Check for Updates',
      setApplyUpdateBtn: 'Download & Merge Channels',
      setRollbackBtn: 'Rollback Last Working DB',
      setClearSwBtn: 'Clear Offline Shell Cache',
      setSaveBaseBtn: 'Save Update Source URL',
      setRemoteSummary: 'Remote Diagnostics & Pairing',
      setHidTitle: 'Bluetooth Keyboard / HID Remote Diagnostics & Learning',
      setLearnBtn: 'Learn Key',
      setResetBtn: 'Reset Defaults',
      setExportMapBtn: 'Export Map',
      setImportMapBtn: 'Import Map',
      setPhoneTitle: 'Phone Remote Control',
      setPairBtn: 'Generate Invite',
      setAcceptBtn: 'Accept Reply',
      setDisconnectBtn: 'Disconnect',
      setCatalogTitle: 'Channel Library Management',
      setCatalogUpdateBtn: 'Restore Built-in 74 Channels',
      setManualTitle: 'Add / Update Channel',
      setManualSaveBtn: 'Save Channel',
      setBackupImportTitle: 'Import M3U / JSON Backup',
      setBackupPasteBtn: 'Import Text',
      setBackupFetchBtn: 'Fetch Remote M3U',
      setBackupExportTitle: 'Export Backup & Maintenance',
      setBackupExportBtn: 'Export Full Backup',
      setBackupClearBtn: 'Clear History',
      setVodSummary: 'VOD Adapter (Future Release)',
      setVodSaveBtn: 'Save Config',
      setVodTestBtn: 'Test Connection'
    }
  };

  function savePrefs() {
    try { w.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (ignore) {}
  }

  function t(key) {
    var table = DICT[prefs.lang] || DICT.zh;
    if (Object.prototype.hasOwnProperty.call(table, key)) { return table[key]; }
    return DICT.zh[key] || key;
  }

  function apply(root) {
    var scope = root || d;
    d.documentElement.lang = prefs.lang === 'en' ? 'en' : 'zh-CN';
    var nodes = scope.querySelectorAll('[data-i18n]');
    var i, n, key;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      key = n.getAttribute('data-i18n');
      if (key) { n.textContent = t(key); }
    }
    var ph = scope.querySelectorAll('[data-i18n-placeholder]');
    for (i = 0; i < ph.length; i++) {
      n = ph[i];
      key = n.getAttribute('data-i18n-placeholder');
      if (key) { n.placeholder = t(key); }
    }
    if (d.body) {
      if (prefs.lowResource) { d.body.classList.add('low-resource'); }
      else { d.body.classList.remove('low-resource'); }
    }
  }

  w.TVI18n = {
    t: t,
    apply: apply,
    lang: function () { return prefs.lang; },
    setLang: function (lang) {
      if (lang !== 'zh' && lang !== 'en') { return; }
      prefs.lang = lang;
      savePrefs();
      apply(d);
      if (w.TVUI && w.TVUI.refresh) { w.TVUI.refresh(); }
    },
    lowResource: function () { return prefs.lowResource; },
    setLowResource: function (enabled) {
      prefs.lowResource = !!enabled;
      savePrefs();
      apply(d);
      if (w.TVUI && w.TVUI.refresh) { w.TVUI.refresh(); }
    },
    showFallbackBtn: function () { return prefs.showFallbackBtn; },
    setShowFallbackBtn: function (enabled) {
      prefs.showFallbackBtn = !!enabled;
      savePrefs();
      if (w.TVControl && w.TVControl.syncFallbackButton) {
        w.TVControl.syncFallbackButton();
      }
    },
    digitTimeout: function () { return prefs.digitTimeout; },
    setDigitTimeout: function (ms) {
      var val = Math.floor(Number(ms) || 1500);
      if (val < 800) { val = 800; }
      if (val > 5000) { val = 5000; }
      prefs.digitTimeout = val;
      savePrefs();
    }
  };
}(window, document));
