/* Pan Home TV v4.7.0 | Automated Verification Suite for VOD Architecture Upgrade (A-M) */
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var http = require('http');

var root = path.resolve(__dirname, '..');
var passed = 0;

function test(name, fn) {
  try {
    var r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(function () {
        console.log('PASS ' + name);
        passed++;
      });
    }
    console.log('PASS ' + name);
    passed++;
  } catch (e) {
    console.error('FAIL ' + name + '\n', e && e.stack ? e.stack : e);
    process.exitCode = 1;
  }
  return Promise.resolve();
}

function loadVodStore() {
  var store = {};
  var ctx = {
    window: null,
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; },
      clear: function () { store = {}; }
    },
    Date: Date,
    Math: Math,
    JSON: JSON,
    Object: Object,
    Array: Array,
    String: String,
    Number: Number,
    parseInt: parseInt,
    isNaN: isNaN
  };
  ctx.window = ctx;
  var code = fs.readFileSync(path.join(root, 'vod-store.js'), 'utf8');
  vm.runInNewContext(code, ctx, { filename: 'vod-store.js' });
  return { TVVodStore: ctx.TVVodStore, rawStorage: store };
}

(async function main() {
  await test('A1: Polluted single-episode cards are backed up, cleaned, and watch progress merged without deleting user-imported movies', function () {
    var env = loadVodStore();
    var initialState = {
      items: [
        { name: 'CCTV-1 综合', kind: 'live', group: 'CCTV', urls: ['http://a.test/1.m3u8'] },
        { name: '多喜一家人 · 第9集', kind: 'vod', group: '红牛资源', urls: ['http://bad.test/9.m3u8'] },
        { name: '多喜一家人 · 第11集', kind: 'vod', group: '红牛资源', urls: ['http://bad.test/11.m3u8'] },
        { name: '多喜一家人 · 第12集', kind: 'vod', group: '红牛资源', urls: ['http://bad.test/12.m3u8'] },
        { name: '我的家庭纪录片', kind: 'vod', group: '本地导入', userImported: true, urls: ['http://lan.test/home.mp4'] }
      ],
      favorites: ['vod:多喜一家人 · 第9集', 'vod:我的家庭纪录片'],
      history: [
        { key: 'vod:多喜一家人 · 第12集', time: 1120, at: 1700000000000 }
      ]
    };
    env.rawStorage['home-tv-v3'] = JSON.stringify(initialState);

    var report = env.TVVodStore.migratePollutedLibrary('home-tv-v3');
    assert.equal(report.migratedCount, 3, 'Should remove exactly 3 polluted episode cards');
    assert.equal(report.mergedProgressCount, 1, 'Should merge valid watch record from ep 12');
    assert.ok(env.rawStorage['home-tv-v3-backup-pre-vod-migration'], 'Must create pre-migration backup');

    var cleaned = JSON.parse(env.rawStorage['home-tv-v3']);
    assert.equal(cleaned.items.length, 2, 'Should keep live channel + user-imported movie');
    assert.equal(cleaned.items[1].name, '我的家庭纪录片', 'Must NOT delete user-imported local movie');

    var cont = env.TVVodStore.getContinueWatchingList();
    assert.equal(cont.length, 1, 'Merged watch record should appear as 1 unified Series');
    assert.equal(cont[0].title, '多喜一家人');
    assert.equal(cont[0].episodeNumber, 12);
    assert.equal(cont[0].time, 1120);
  });

  await test('A2: Playback failure logs to PlaybackAttempt only and never creates library items', function () {
    var env = loadVodStore();
    env.TVVodStore.recordPlaybackAttempt({
      seriesId: 'series:duoxi',
      title: '多喜一家人',
      episodeName: '第12集',
      provider: '红牛资源',
      ok: false,
      errorCode: 1,
      errorExtra: 5003,
      errorStage: 'PREPARING',
      reason: 'Native MediaPlayer Error 5003'
    });
    var attempts = env.TVVodStore.loadAttempts();
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].errorExtra, 5003);
    assert.equal(env.rawStorage['home-tv-v3'], undefined, 'Must not touch local library storage');
  });

  await test('B: Cross-source aggregation merges 4 providers into 1 Series card, never merges different years or seasons', function () {
    var env = loadVodStore();
    var raw = [
      { vodId: '101', title: '多喜一家人', year: '2024', typeName: '国产剧', remarks: '更新至12集', poster: 'https://img9.doubanio.com/a.jpg', sourceKey: 'env_0', sourceName: '红牛资源' },
      { vodId: '202', title: '多喜一家人', year: '2024', typeName: '国产剧', remarks: '更新至14集', poster: 'http://low.test/b.jpg', sourceKey: 'env_1', sourceName: '魔都资源' },
      { vodId: '303', title: '多喜一家人', year: '2024', typeName: '国产剧', remarks: '更新至13集', poster: '', sourceKey: 'env_2', sourceName: '光速资源' },
      { vodId: '404', title: '多喜一家人', year: '2024', typeName: '国产剧', remarks: '更新至12集', poster: '', sourceKey: 'env_3', sourceName: '百度资源' },
      { vodId: '505', title: '多喜一家人', year: '2010', typeName: '国产剧', remarks: '全30集', poster: '', sourceKey: 'env_0', sourceName: '红牛资源' },
      { vodId: '606', title: '多喜一家人 第2季', year: '2025', typeName: '国产剧', remarks: '全24集', poster: '', sourceKey: 'env_0', sourceName: '红牛资源' }
    ];
    var cards = env.TVVodStore.aggregateSearchResults(raw);
    assert.equal(cards.length, 3, '4 providers of 2024 S1 = 1 card, plus 2010 version + 2025 S2 = 3 cards total');
    assert.equal(cards[0].sourceCount, 4);
    assert.equal(cards[0].poster, 'https://img9.doubanio.com/a.jpg', 'Should pick highest quality poster');
    assert.equal(cards[0].totalEpisodes, 14, 'Should reflect freshest provider episode count');
  });

  await test('C & D: Episode number normalization & PlaybackSession monotonic revision guard', function () {
    var env = loadVodStore();
    assert.equal(env.TVVodStore.parseEpisodeNumber('第01集'), 1);
    assert.equal(env.TVVodStore.parseEpisodeNumber('第1集'), 1);
    assert.equal(env.TVVodStore.parseEpisodeNumber('EP09'), 9);
    assert.equal(env.TVVodStore.parseEpisodeNumber('第十二集'), 12);

    var s1 = env.TVVodStore.updatePlaybackSession({
      sessionId: 'cs_100',
      seriesId: 'series:duoxi',
      episodeIndex: 11,
      episodeNumber: 12,
      positionMs: 650000,
      revision: 12,
      activeDeviceId: 'tv_changhong',
      status: 'PLAYING'
    });
    assert.equal(s1.episodeNumber, 12);
    // Stale Ep 9 update with lower revision MUST be ignored!
    var s2 = env.TVVodStore.updatePlaybackSession({
      sessionId: 'cs_100',
      seriesId: 'series:duoxi',
      episodeIndex: 8,
      episodeNumber: 9,
      positionMs: 10000,
      revision: 3,
      activeDeviceId: 'local',
      status: 'PAUSED'
    });
    assert.equal(s2.episodeNumber, 12, 'Stale lower revision must not overwrite Episode 12');
    assert.equal(s2.positionMs, 650000);
  });

  await test('E: SourceHealthManager never fabricates speed for untested sources and tracks real status', function () {
    var env = loadVodStore();
    assert.equal(env.TVVodStore.getSourceHealthLabel('env_0', 'series:duoxi'), '未测试');
    env.TVVodStore.reportSourceMetric('env_0', 'series:duoxi', { ok: true, firstFrameMs: 1200 });
    assert.equal(env.TVVodStore.getSourceHealthLabel('env_0', 'series:duoxi'), '流畅');
    env.TVVodStore.reportSourceMetric('env_1', 'series:duoxi', { ok: false, httpErrorCode: 503 });
    env.TVVodStore.reportSourceMetric('env_1', 'series:duoxi', { ok: false, httpErrorCode: 503 });
    env.TVVodStore.reportSourceMetric('env_1', 'series:duoxi', { ok: false, httpErrorCode: 503 });
    assert.equal(env.TVVodStore.getSourceHealthLabel('env_1', 'series:duoxi'), '暂时不可用');
  });

  await test('F: Bridge API supports handoffLocal, revision guard, traffic stats, and blocks unauthorized relay', async function () {
    var bridge = require(path.join(root, 'home-tv-bridge.js'));
    var srv = bridge.createServer();
    await new Promise(function (resolve) { srv.listen(0, '127.0.0.1', resolve); });
    var port = srv.address().port;

    function reqJson(method, p, body, headers) {
      return new Promise(function (resolve, reject) {
        var data = body ? JSON.stringify(body) : null;
        var h = Object.assign({}, headers || {});
        if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(data); }
        var r = http.request({ hostname: '127.0.0.1', port: port, path: p, method: method, headers: h }, function (res) {
          var chunks = [];
          res.on('data', function (c) { chunks.push(c); });
          res.on('end', function () {
            var json = {};
            try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (ignore) {}
            resolve({ status: res.statusCode, json: json });
          });
        });
        r.on('error', reject);
        if (data) r.write(data);
        r.end();
      });
    }

    try {
      // 1. Register & pair TV
      var reg = await reqJson('POST', '/api/remote/register', { clientType: 'android-cast-receiver', deviceName: 'Changhong-Test', sdkInt: 19 });
      assert.equal(reg.status, 200);
      var pair = await reqJson('POST', '/api/remote/pair', { code: reg.json.pairCode, deviceName: 'iPad-Test' });
      assert.equal(pair.status, 200);
      var remToken = pair.json.remoteToken;

      // 2. Post rev 5 (Ep 12), then stale rev 2 (Ep 9) -> stale ignored!
      var st1 = await reqJson('POST', '/api/cast/status', {
        deviceId: reg.json.deviceId,
        sessionId: 'cs_ep12',
        revision: 5,
        playerState: 'PLAYING',
        mediaType: 'vod',
        title: '多喜一家人',
        episodeIndex: 11,
        episodeTitle: '第12集',
        positionMs: 720000
      }, { 'X-Device-Token': reg.json.deviceToken });
      assert.equal(st1.status, 200);

      var stStale = await reqJson('POST', '/api/cast/status', {
        deviceId: reg.json.deviceId,
        sessionId: 'cs_ep12',
        revision: 2,
        playerState: 'PAUSED',
        episodeIndex: 8,
        positionMs: 1000
      }, { 'X-Device-Token': reg.json.deviceToken });
      assert.equal(stStale.json.ignoredStale, true);

      var getSt = await reqJson('GET', '/api/cast/status', null, { 'X-Remote-Token': remToken });
      assert.equal(getSt.json.castStatus.episodeIndex, 11, 'Authoritative status must remain Ep 12');

      // 3. Traffic stats endpoint
      var tr = await reqJson('GET', '/api/cast/traffic', null, {});
      assert.equal(tr.status, 200);
      assert.equal(tr.json.relayEnabled, false, 'Cloud bridge must keep LAN relay OFF by default');

      // 4. Unauthorized relay request rejected (401), authorized relay returns 503 when disabled
      var relUnauth = await reqJson('POST', '/api/relay/register', { url: 'https://example.com/a.m3u8' }, {});
      assert.equal(relUnauth.status, 401);
      var relDisabled = await reqJson('POST', '/api/relay/register', { url: 'https://example.com/a.m3u8' }, { 'X-Remote-Token': remToken });
      assert.equal(relDisabled.status, 503);
    } finally {
      await new Promise(function (resolve) { srv.close(resolve); });
    }
  });

  console.log(passed + ' VOD architecture checks passed');
}());
