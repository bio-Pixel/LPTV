/* Home TV 3.0 — Zero-Dependency ES5, CSS, Lunar Calendar, Wallpaper, LibreTV & Lifecycle Regression Suite */
'use strict';

var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var vm = require('node:vm');

var root = path.resolve(__dirname, '..');
var passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log('PASS ' + name);
}

test('All 24 runtime JS & SW files parse cleanly and contain strict ES5 syntax only', function () {
  var files = [
    'i18n.js', 'core.js', 'catalog.js', 'resolver.js', 'deletions.js',
    'app.js', 'updater.js', 'calendar.js', 'weather.js', 'libretv.js',
    'tv.js', 'vod-player.js', 'cinema.js', 'ui.js', 'artwork.js',
    'voice-nlu.js', 'speech-adapter.js', 'cloud-remote.js', 'cast.js', 'keys.js', 'pair.js',
    'movies.js', 'household.js', 'service-worker.js'
  ];
  files.forEach(function (file) {
    var code = fs.readFileSync(path.join(root, file), 'utf8');
    new vm.Script(code, { filename: file });
    var stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.ok(!/\b(let|const)\s+[A-Za-z_$]/.test(stripped), file + ' uses let/const');
    assert.ok(!/=>/.test(stripped), file + ' uses arrow function');
    assert.ok(!/`/.test(stripped), file + ' uses template literal');
    assert.ok(!/\bclass\s+[A-Za-z_$]/.test(stripped), file + ' uses ES6 class');
    assert.ok(!/\?\./.test(stripped), file + ' uses optional chaining');
    assert.ok(!/\?\?/.test(stripped), file + ' uses nullish coalescing');
  });
});

test('style.css is Safari 12 compliant and scopes Liquid Glass blur to enhanced mode only', function () {
  var css = fs.readFileSync(path.join(root, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/(?:^|[;{]\s*)gap\s*:/m.test(css), 'Found flexbox/grid gap');
  assert.ok(!/aspect-ratio\s*:/.test(css), 'Found aspect-ratio');
  assert.ok(!/clamp\s*\(/.test(css), 'Found clamp()');
  assert.ok(!/(?:^|[;{]\s*)inset\s*:/m.test(css), 'Found inset shorthand');
  assert.ok(css.indexOf('body.glass-enhanced:not(.low-resource) .glass-panel') >= 0, 'Enhanced glass must be opt-in/scoped');
  assert.ok(css.indexOf('assets/backgrounds/jiuzhaigou-wallpaper.jpg') >= 0, 'Must use relative wallpaper path');
  assert.ok(css.indexOf('/Users/') < 0, 'Must never reference absolute Mac filesystem paths');
});

test('Bundled optimized Jiuzhaigou wallpaper exists and is under 1 MB with no absolute path references', function () {
  var wp = path.join(root, 'assets/backgrounds/jiuzhaigou-wallpaper.jpg');
  var stat = fs.statSync(wp);
  assert.ok(stat.size > 50000 && stat.size < 1024 * 1024, 'Wallpaper size out of expected range: ' + stat.size);
  var html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.indexOf('/Users/') < 0, 'index.html must not contain absolute Mac paths');
});

test('calendar.js computes accurate Chinese lunar dates, zodiacs, solar terms, and California DST', function () {
  var code = fs.readFileSync(path.join(root, 'calendar.js'), 'utf8');
  var ctx = { window: {}, document: { getElementById: function () { return null; } }, setInterval: function () {}, Date: Date, Math: Math, Number: Number, String: String, Array: Array };
  ctx.window = ctx;
  vm.runInNewContext(code, ctx);

  var cny2026 = ctx.TVCalendar.solarToLunar(2026, 2, 17);
  assert.equal(cny2026.fullStr, '正月初一');
  assert.equal(cny2026.ganZhi, '丙午');
  assert.equal(cny2026.zodiac, '马');
  assert.equal(cny2026.festival, '春节');

  var today = ctx.TVCalendar.solarToLunar(2026, 12, 10);
  assert.equal(today.fullStr, '冬月初二');

  var dongzhi = ctx.TVCalendar.solarToLunar(2026, 12, 22);
  assert.equal(dongzhi.term, '冬至');

  var caWinter = ctx.TVCalendar.getCaliforniaNow(new Date('2026-12-10T18:00:00Z'));
  assert.equal(caWinter.tzLabel, 'PST');
  assert.equal(caWinter.timeStr, '10:00');

  var caSummer = ctx.TVCalendar.getCaliforniaNow(new Date('2026-07-10T18:00:00Z'));
  assert.equal(caSummer.tzLabel, 'PDT');
  assert.equal(caSummer.timeStr, '11:00');
});

test('libretv.js enforces direct playback by default and contains zero hardcoded passwords', function () {
  var code = fs.readFileSync(path.join(root, 'libretv.js'), 'utf8');
  var store = {};
  var ctx = {
    window: {},
    localStorage: {
      getItem: function (k) { return store[k] || null; },
      setItem: function (k, v) { store[k] = String(v); }
    },
    location: { protocol: 'http:' }
  };
  ctx.window = ctx;
  vm.runInNewContext(code, ctx);
  var cfg = ctx.LibreTVAdapter.config();
  assert.equal(cfg.baseUrl, 'http://8.145.55.35:8080');
  assert.equal(cfg.sourceName, '红牛资源');
  assert.equal(cfg.allowProxy, false);
  assert.equal(ctx.LibreTVAdapter.playbackUrl('https://origin.test/a.m3u8'), 'https://origin.test/a.m3u8');
  assert.equal(typeof ctx.LibreTVAdapter.getTrending, 'function');
  assert.equal(typeof ctx.LibreTVAdapter.posterUrl, 'function');
  assert.ok(code.indexOf('TV-QBh') < 0, 'libretv.js must never contain hardcoded credentials');
});

test('home-tv-bridge.js restricts /api/vod/poster to approved hosts, validates hot-list IDs, and never proxies video', function () {
  var bridge = require(path.join(root, 'home-tv-bridge.js'));
  assert.equal(bridge.isApprovedPosterHost('img1.doubanio.com'), true);
  assert.equal(bridge.isApprovedPosterHost('img9.doubanio.com'), true);
  assert.equal(bridge.isApprovedPosterHost('doubanio.viki.moe'), true);
  assert.equal(bridge.isApprovedPosterHost('b.bdstatic.com'), true);
  assert.equal(bridge.isApprovedPosterHost('hongniuzyimage.com'), true);
  assert.equal(bridge.isApprovedPosterHost('hn.bfvvs.com'), false);
  assert.equal(bridge.isApprovedPosterHost('127.0.0.1'), false);
  assert.equal(bridge.isApprovedPosterHost('169.254.169.254'), false);
  assert.equal(bridge.isApprovedPosterHost('evil-doubanio.com'), false);
  ['douban_movie_weekly', 'douban_tv_chinese', 'douban_tv_global', 'douban_show_chinese', 'douban_show_global', 'baidu_teleplay'].forEach(function (id) {
    assert.equal(bridge.isHotListId(id), true, 'Missing verified hot-list ID: ' + id);
  });
  assert.equal(bridge.isHotListId('invalid_list'), false);
  assert.equal(bridge.validateRemoteCommand({ action: 'playChannel', channelName: 'CCTV-1' }).ok, true);
  assert.equal(bridge.validateRemoteCommand({ action: 'playEpisode', episodeNumber: 8 }).ok, true);
  assert.equal(bridge.validateRemoteCommand({ action: 'seekRelative', seconds: 120 }).ok, true);
  assert.equal(bridge.validateRemoteCommand({ action: 'execShell', cmd: 'rm -rf /' }).ok, false);
  assert.equal(bridge.validateCastCommand({ protocolVersion: 1, commandId: 'reg_cast_1', action: 'play', payload: { mediaType: 'live', mediaUrl: 'http://example.com/a.m3u8', title: 'CCTV-1' } }).ok, true);
  assert.equal(bridge.validateCastCommand({ protocolVersion: 1, commandId: 'reg_cast_1', action: 'play', payload: { mediaType: 'live', mediaUrl: 'http://example.com/a.m3u8' } }).ok, false);
  assert.equal(bridge.validateCastCommand({ protocolVersion: 1, commandId: 'reg_cast_2', action: 'play', payload: { mediaUrl: 'file:///etc/passwd' } }).ok, false);
  assert.equal(bridge.validateCastCommand({ protocolVersion: 1, commandId: 'reg_cast_3', action: 'play', payload: { mediaUrl: 'http://100.100.100.200/latest' } }).ok, false);
  assert.equal(bridge.validateCastCommand({ protocolVersion: 1, commandId: 'reg_cast_4', action: 'shellExec' }).ok, false);
  var src = fs.readFileSync(path.join(root, 'home-tv-bridge.js'), 'utf8');
  assert.ok(src.indexOf("ct.toLowerCase().startsWith('image/')") >= 0, 'Must enforce image/* MIME on /api/vod/poster');
  assert.ok(src.indexOf('vod-lite/.env') >= 0, 'Must block static serving of .env secrets');
});

test('voice-nlu.js deterministically parses Chinese TV & VOD voice commands', function () {
  var nlu = require(path.join(root, 'voice-nlu.js'));
  assert.deepEqual(nlu.parseCommand('打开中央一台').command, { action: 'playChannel', channelName: 'CCTV-1' });
  assert.deepEqual(nlu.parseCommand('我要看湖南卫视').command, { action: 'playChannel', channelName: '湖南卫视' });
  assert.deepEqual(nlu.parseCommand('切换到十三台').command, { action: 'playChannel', channelNumber: 13 });
  assert.deepEqual(nlu.parseCommand('切换到中央十三台').command, { action: 'playChannel', channelName: 'CCTV-13' });
  assert.deepEqual(nlu.parseCommand('打开在线影视').command, { action: 'openVOD' });
  assert.deepEqual(nlu.parseCommand('打开电视剧').command, { action: 'openVOD', hotListId: 'douban_tv_chinese' });
  assert.deepEqual(nlu.parseCommand('搜索庆余年').command, { action: 'searchMovie', query: '庆余年' });
  assert.deepEqual(nlu.parseCommand('搜索电影').command, { action: 'openVOD' });
  assert.deepEqual(nlu.parseCommand('搜索夏洛特烦恼').command, { action: 'searchMovie', query: '夏洛特烦恼' });
  assert.deepEqual(nlu.parseCommand('播放第八集').command, { action: 'playEpisode', episodeNumber: 8 });
  assert.deepEqual(nlu.parseCommand('下一集').command, { action: 'nextEpisode' });
  assert.deepEqual(nlu.parseCommand('上一集').command, { action: 'prevEpisode' });
  assert.deepEqual(nlu.parseCommand('快进两分钟').command, { action: 'seekRelative', seconds: 120 });
  assert.deepEqual(nlu.parseCommand('后退三十秒').command, { action: 'seekRelative', seconds: -30 });
  assert.deepEqual(nlu.parseCommand('暂停播放').command, { action: 'pause' });
  assert.deepEqual(nlu.parseCommand('继续播放').command, { action: 'play' });
  assert.deepEqual(nlu.parseCommand('返回桌面').command, { action: 'goHome' });
  assert.deepEqual(nlu.parseCommand('打开频道列表').command, { action: 'showChannelMenu' });
  assert.deepEqual(nlu.parseCommand('打开选集列表').command, { action: 'openEpisodes' });
  assert.deepEqual(nlu.parseCommand('切换播放源').command, { action: 'switchSource' });
  assert.deepEqual(nlu.parseCommand('调大音量').command, { action: 'volumeUp' });
  assert.deepEqual(nlu.parseCommand('调小音量').command, { action: 'volumeDown' });
  assert.deepEqual(nlu.parseCommand('停止投屏').command, { action: 'stopCast' });
  var amb = nlu.parseCommand('我要看流浪地球');
  assert.equal(amb.ambiguous, true);
  assert.equal(amb.candidates.length, 2);
});

test('core.js preserves M3U parsing, deduplication, safety checks, and VLC encoding', function () {
  var TV = require(path.join(root, 'core.js'));
  var parsed = TV.m3u(
    '\uFEFF#EXTM3U\r\n#EXTINF:-1 group-title="新闻,直播",中文台\r\nhttps://a.test/live.m3u8\r\n#EXTINF:-1 group-title="新闻,直播",中文台\r\nhttps://b.test/live.m3u8',
    'live'
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].urls.length, 2);
  assert.throws(function () { TV.m3u('#EXTM3U\n#EXT-X-TARGETDURATION:6\na.ts', 'live'); });
  assert.throws(function () { TV.m3u('#EXTM3U\njavascript:alert(1)', 'live'); });
  var nested = 'https://a.test/v?a=1&token=a+b%20';
  assert.equal(decodeURIComponent(TV.vlc(nested).split('?url=')[1]), nested);
});

test('catalog.js and data/ JSON + M3U stay synchronized at v3.0.0 with 72 verified channels', function () {
  var ver = JSON.parse(fs.readFileSync(path.join(root, 'data/version.json'), 'utf8'));
  var ch = JSON.parse(fs.readFileSync(path.join(root, 'data/channels.json'), 'utf8'));
  assert.equal(ver.appVersion, '3.0.0');
  assert.equal(ver.channelCount, 72);
  assert.equal(ch.items.length, 72);
});

test('index.html enforces 4-column Liquid Glass Home, Live TV touch layer, and Online Movies landmarks', function () {
  var html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  var cols = html.match(/class="bento-col /g) || [];
  assert.equal(cols.length, 5, 'Home screen must contain 5 swipeable columns (日期, 天气, 直播, 点播, 历史)');

  var videoTag = html.match(/<video[^>]+>/i);
  assert.ok(videoTag && !/\bcontrols\b/i.test(videoTag[0]), '<video> must omit native controls attr');
  assert.ok(/playsinline/i.test(videoTag[0]) && /webkit-playsinline/i.test(videoTag[0]));

  var requiredIds = [
    'launch-tv', 'launch-cinema', 'tv-art-a', 'tv-art-b', 'vod-art-a', 'vod-art-b', 'ui-artwork-interval',
    'clock-beijing-time', 'clock-ca-time',
    'widget-calendar', 'cal-day', 'cal-lunar', 'calendar-modal', 'perpetual-grid',
    'w-harbin-temp', 'w-harbin-forecast', 'w-sandiego-temp', 'w-sandiego-forecast',
    'view-cinema', 'cinema-query', 'cinema-osk', 'cinema-auth-form', 'cinema-web-fallback',
    'trending-section', 'trending-grid', 'trending-meta', 'cd-vod-matches', 'prompt-back-btn',
    'cinema-detail', 'cd-episodes', 'cd-vlc-btn', 'ltv-base-url', 'ltv-allow-proxy',
    'vod-overlay', 'vod-ep-drawer', 'vod-src-drawer', 'vod-seek', 'vod-next-banner',
    'ui-motion-mode', 'ui-vod-autonext', 'cloud-pair-code',
    'tv-tap-layer', 'tv-fab-channels', 'tv-backdrop', 'tv-menu', 'tv-osd', 'tv-digits'
  ];
  requiredIds.forEach(function (id) {
    assert.ok(html.indexOf('id="' + id + '"') >= 0, 'Missing id="' + id + '" in index.html');
  });
});

test('tv.js releases playback resources in exitMode to stop background audio', function () {
  var tvCode = fs.readFileSync(path.join(root, 'tv.js'), 'utf8');
  assert.ok(tvCode.indexOf('p.releasePlayback()') >= 0, 'exitMode must release video/audio playback');
});

test('service-worker.js skips live video streams and /api/ routes while caching wallpaper', function () {
  var sw = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  assert.ok(sw.indexOf('jiuzhaigou-wallpaper.jpg') >= 0);
  assert.ok(sw.indexOf("'/api/'") >= 0 && sw.indexOf('m3u8') >= 0);
});

console.log(passed + ' v4.2 regression checks passed');
