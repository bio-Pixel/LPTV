/* Home TV 4.0 | Deterministic Chinese Natural-Language Television Command Parser | Strict ES5 + CommonJS */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TVVoiceNLU = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CN_DIGITS = {
    '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
    '五': 5, '六': 6, '七': 7, '八': 8, '九': 9
  };

  function parseChineseNumber(raw) {
    var s = String(raw || '').replace(/^\s+|\s+$/g, '');
    if (!s) { return NaN; }
    if (/^\d+$/.test(s)) { return parseInt(s, 10); }
    var total = 0;
    var current = 0;
    var i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (ch === '百') {
        total += (current || 1) * 100;
        current = 0;
      } else if (ch === '十') {
        total += (current || 1) * 10;
        current = 0;
      } else if (ch in CN_DIGITS) {
        current = CN_DIGITS[ch];
      } else {
        return NaN;
      }
    }
    return total + current;
  }

  var CHANNEL_ALIASES = [
    { re: /(中央|央视|CCTV)\s*[-－]?\s*([一二三四五六七八九十\d]+)\s*(台|套|综合|财经|综艺|中文国际|体育|电影|国防|电视剧|纪录|科教|戏曲|社会|新闻|少儿|音乐|农业)?/i, kind: 'cctv' },
    { re: /湖南卫视/i, name: '湖南卫视' },
    { re: /浙江卫视/i, name: '浙江卫视' },
    { re: /东方卫视/i, name: '东方卫视' },
    { re: /江苏卫视/i, name: '江苏卫视' },
    { re: /北京卫视/i, name: '北京卫视' },
    { re: /深圳卫视/i, name: '深圳卫视' },
    { re: /广东卫视/i, name: '广东卫视' },
    { re: /安徽卫视/i, name: '安徽卫视' },
    { re: /黑龙江卫视/i, name: '黑龙江卫视' },
    { re: /山东卫视/i, name: '山东卫视' },
    { re: /四川卫视/i, name: '四川卫视' },
    { re: /湖北卫视/i, name: '湖北卫视' },
    { re: /辽宁卫视/i, name: '辽宁卫视' },
    { re: /凤凰卫视|凤凰中文/i, name: '凤凰中文' },
    { re: /凤凰资讯/i, name: '凤凰资讯' }
  ];

  function parseCommand(inputText) {
    var text = String(inputText || '').replace(/[。！？，、,.!?\s]+$/g, '').replace(/^\s+/g, '');
    if (!text) {
      return { ok: false, error: '未识别到语音内容', rawText: text };
    }

    // 1. Navigation & Global System Actions
    if (/^(返回桌面|回到桌面|回桌面|回主页|返回主页|打开桌面|首页|主页)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'goHome' }, summary: '返回桌面' };
    }
    if (/^(返回|上一页|退出|关闭菜单|关闭)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'goBack' }, summary: '返回上一级' };
    }
    if (/^(打开)?(在线影视|影视点播|看电影|搜索电影|点播|电影频道)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'openVOD' }, summary: '打开在线影视' };
    }
    if (/^(打开)?(电视剧|看电视剧|热门剧集|剧集)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'openVOD', hotListId: 'douban_tv_chinese' }, summary: '打开热门电视剧' };
    }
    if (/^(切换播放源|切换线路|换源|换个源|换线路)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'switchSource' }, summary: '切换播放源' };
    }
    if (/^(调大音量|音量加|声音大一点|加大音量)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'volumeUp' }, summary: '调大音量' };
    }
    if (/^(调小音量|音量减|声音小一点|减小音量)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'volumeDown' }, summary: '调小音量' };
    }
    if (/^(打开)?(电视直播|看电视|直播)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'openLiveTV' }, summary: '打开电视直播' };
    }
    if (/^(打开)?(频道列表|频道菜单|选台|节目单)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'showChannelMenu' }, summary: '打开频道列表' };
    }
    if (/^(打开)?(选集列表|选集|剧集列表|切换剧集)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'openEpisodes' }, summary: '打开选集列表' };
    }

    // 2. Playback State Controls
    if (/^(暂停播放|暂停|停一下|先暂停)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'pause' }, summary: '暂停播放' };
    }
    if (/^(继续播放|开始播放|播放|恢复播放)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'play' }, summary: '继续播放' };
    }
    if (/^(静音|关闭声音)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'mute', muted: true }, summary: '静音' };
    }
    if (/^(取消静音|打开声音|恢复声音)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'mute', muted: false }, summary: '取消静音' };
    }

    // 3. Episode Switching (下一集 / 上一集 / 播放第八集)
    if (/^(下一集|下集|播下一集|看下一集)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'nextEpisode' }, summary: '播放下一集' };
    }
    if (/^(上一集|上集|播上一集|看上一集)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'prevEpisode' }, summary: '播放上一集' };
    }
    var epMatch = text.match(/(?:播放|看|切换到|换到|跳到)?\s*第\s*([一二两三四五六七八九十百\d]+)\s*集/);
    if (epMatch) {
      var epNum = parseChineseNumber(epMatch[1]);
      if (isFinite(epNum) && epNum >= 1 && epNum <= 999) {
        return { ok: true, rawText: text, command: { action: 'playEpisode', episodeNumber: epNum }, summary: '播放第 ' + epNum + ' 集' };
      }
    }

    // 4. Relative Seek (快进两分钟 / 后退三十秒 / 快进1分30秒)
    var seekMatch = text.match(/(快进|前进|往后跳|后退|快退|倒退|往前跳)\s*([一二两三四五六七八九十百\d]+)?\s*(小时|分钟|分|秒钟|秒)?\s*([一二两三四五六七八九十\d]+)?\s*(秒钟|秒)?/);
    if (seekMatch && (seekMatch[2] || seekMatch[3])) {
      var dir = /(后退|快退|倒退|往前跳)/.test(seekMatch[1]) ? -1 : 1;
      var val1 = seekMatch[2] ? parseChineseNumber(seekMatch[2]) : 1;
      var unit1 = seekMatch[3] || '秒';
      var sec = 0;
      if (isFinite(val1)) {
        if (unit1 === '小时') { sec += val1 * 3600; }
        else if (unit1 === '分钟' || unit1 === '分') { sec += val1 * 60; }
        else { sec += val1; }
      }
      if (seekMatch[4]) {
        var val2 = parseChineseNumber(seekMatch[4]);
        if (isFinite(val2)) { sec += val2; }
      }
      if (sec > 0 && sec <= 7200) {
        var signed = dir * sec;
        return { ok: true, rawText: text, command: { action: 'seekRelative', seconds: signed }, summary: (dir > 0 ? '快进 ' : '后退 ') + sec + ' 秒' };
      }
    }

    // 5. Channel Up / Down
    if (/^(下一个频道|下一台|换下一个台|频道加)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'nextChannel' }, summary: '下一个频道' };
    }
    if (/^(上一个频道|上一台|换上一个台|频道减)$/i.test(text)) {
      return { ok: true, rawText: text, command: { action: 'previousChannel' }, summary: '上一个频道' };
    }

    // 6. Named TV Channels (打开中央一台 / 我要看湖南卫视)
    var i, alias, m;
    for (i = 0; i < CHANNEL_ALIASES.length; i++) {
      alias = CHANNEL_ALIASES[i];
      m = text.match(alias.re);
      if (m) {
        if (alias.kind === 'cctv') {
          var num = parseChineseNumber(m[2]);
          if (isFinite(num) && num >= 1 && num <= 17) {
            var chName = 'CCTV-' + num + (/5\+/.test(text) ? '+' : '');
            return { ok: true, rawText: text, command: { action: 'playChannel', channelName: chName }, summary: '切换到 ' + chName };
          }
        } else {
          return { ok: true, rawText: text, command: { action: 'playChannel', channelName: alias.name }, summary: '切换到 ' + alias.name };
        }
      }
    }

    // 7. Numeric TV Channel (切换到十三台 / 打开13频道)
    var numChMatch = text.match(/(?:切换到|换到|打开|我要看|看)?\s*第?\s*([一二两三四五六七八九十百\d]+)\s*(?:号台|号频道|频道|台)$/);
    if (numChMatch) {
      var chNo = parseChineseNumber(numChMatch[1]);
      if (isFinite(chNo) && chNo >= 1 && chNo <= 9999) {
        return { ok: true, rawText: text, command: { action: 'playChannel', channelNumber: chNo }, summary: '切换到 ' + chNo + ' 台' };
      }
    }

    // 7.5 Stop Casting (停止投屏 / 结束投屏)
    if (/^(停止投屏|结束投屏|退出投屏|断开投屏|关闭投屏)$/.test(text)) {
      return { ok: true, rawText: text, command: { action: 'stopCast' }, summary: '停止投屏' };
    }

    // 8. Movie / Series Search (搜索夏洛特烦恼 / 找一下流浪地球)
    var searchMatch = text.match(/^(?:搜索|搜一下|搜|查找|找一下|帮我找|想看电影|想看电视剧)\s*(.+)$/);
    if (searchMatch && searchMatch[1]) {
      var q = searchMatch[1].replace(/^\s+|\s+$/g, '');
      if (q) {
        return { ok: true, rawText: text, command: { action: 'searchMovie', query: q }, summary: '搜索影片《' + q + '》' };
      }
    }

    // 9. Ambiguous "我要看 XXX" -> Offer disambiguation (Live TV channel vs Online Movie search)
    var watchMatch = text.match(/^(?:我要看|我想看|打开|播放)\s*(.+)$/);
    if (watchMatch && watchMatch[1]) {
      var target = watchMatch[1].replace(/^\s+|\s+$/g, '');
      if (/卫视|台|新闻|综合|财经|体育|纪录/.test(target)) {
        return { ok: true, rawText: text, command: { action: 'playChannel', channelName: target }, summary: '切换频道：' + target };
      }
      return {
        ok: true,
        ambiguous: true,
        rawText: text,
        summary: '请选择要执行的操作：',
        candidates: [
          { label: '在「在线影视」搜索《' + target + '》', command: { action: 'searchMovie', query: target } },
          { label: '在「电视直播」查找频道「' + target + '」', command: { action: 'playChannel', channelName: target } }
        ]
      };
    }

    return {
      ok: false,
      rawText: text,
      error: '暂未识别为电视指令：「' + text + '」。可尝试说“打开中央一台”、“搜索流浪地球”、“播放第八集”或“快进两分钟”。'
    };
  }

  return {
    parseChineseNumber: parseChineseNumber,
    parseCommand: parseCommand
  };
}));
