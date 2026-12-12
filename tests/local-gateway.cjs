/* Pan Home TV v4.8.0 | Automated Verification for Local Pan Home Gateway & Dual-Resolver Hub */
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var http = require('http');

var root = path.resolve(__dirname, '..');
var gw = require(path.join(root, 'local-gateway', 'local-gateway.js'));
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

(async function main() {
  await test('1. LAN-only peer guard & SSRF URL validator', function () {
    assert.equal(gw.isLanPeer('127.0.0.1'), true);
    assert.equal(gw.isLanPeer('192.168.10.12'), true);
    assert.equal(gw.isLanPeer('10.0.0.5'), true);
    assert.equal(gw.isLanPeer('8.145.55.35'), false);
    assert.equal(gw.isLanPeer('1.1.1.1'), false);

    assert.equal(gw.isPublicHttpUrl('https://cdn.example.com/live/index.m3u8'), true);
    assert.equal(gw.isPublicHttpUrl('http://127.0.0.1:8080/secret'), false);
    assert.equal(gw.isPublicHttpUrl('http://192.168.10.1/admin'), false);
    assert.equal(gw.isPublicHttpUrl('http://169.254.169.254/latest/meta-data'), false);
    assert.equal(gw.isPublicHttpUrl('file:///etc/passwd'), false);
  });

  await test('2. HLS playlist rewriter preserves EXT-X-KEY encryption, resolves relative URLs, and records EXTINF durations', function () {
    var session = { sessionId: 'lan_test1', token: 'tok_abc', segments: [] };
    var sampleM3u8 = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-KEY:METHOD=AES-128,URI="enc.key"',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:6.500,',
      'seg001.ts',
      '#EXTINF:4.250,',
      'https://cdn.example.com/hls/seg002.ts',
      '#EXT-X-ENDLIST'
    ].join('\n');

    var rewritten = gw.parseAndRewriteHls(sampleM3u8, 'https://cdn.example.com/hls/index.m3u8', session);
    assert.ok(rewritten.indexOf('#EXT-X-KEY:METHOD=AES-128,URI="/api/lan/stream/lan_test1?token=tok_abc&u=') >= 0, 'Must preserve encryption key tag with scoped URI');
    assert.ok(rewritten.indexOf('#EXT-X-MAP:URI="/api/lan/stream/lan_test1?token=tok_abc&u=') >= 0, 'Must rewrite init segment URI');
    assert.equal(session.segments.length, 2);
    assert.equal(session.segments[0].url, 'https://cdn.example.com/hls/seg001.ts');
    assert.equal(session.segments[0].durationSec, 6.5);
    assert.equal(session.segments[1].durationSec, 4.25);
  });

  await test('3. Local Gateway HTTP server enforces session auth, blocks SSRF, serves stats & evicts on DELETE', async function () {
    var srv = gw.createGatewayServer();
    await new Promise(function (resolve) { srv.listen(0, '127.0.0.1', resolve); });
    var port = srv.address().port;

    function reqJson(method, p, body) {
      return new Promise(function (resolve, reject) {
        var data = body ? JSON.stringify(body) : null;
        var h = {};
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
      var st = await reqJson('GET', '/api/lan/stats');
      assert.equal(st.status, 200);
      assert.equal(st.json.resolverId, 'local-i3');
      assert.equal(st.json.activeSessions, 0);

      // SSRF blocked
      var badSess = await reqJson('POST', '/api/lan/session', { url: 'http://192.168.10.1/admin', mode: 'relay' });
      assert.equal(badSess.status, 400);

      // Valid session created
      var okSess = await reqJson('POST', '/api/lan/session', { url: 'https://cdn.example.com/a/index.m3u8', mode: 'prebuffer', profile: 'balanced' });
      assert.equal(okSess.status, 200);
      assert.ok(okSess.json.sessionId && okSess.json.token && okSess.json.streamUrl);

      // Wrong token rejected with 403
      var unauth = await reqJson('GET', '/api/lan/stream/' + okSess.json.sessionId + '?token=wrong');
      assert.equal(unauth.status, 403);

      // DELETE session cleans up
      var del = await reqJson('DELETE', '/api/lan/session/' + okSess.json.sessionId + '?token=' + okSess.json.token);
      assert.equal(del.status, 200);
      var st2 = await reqJson('GET', '/api/lan/stats');
      assert.equal(st2.json.activeSessions, 0);
    } finally {
      await new Promise(function (resolve) { srv.close(resolve); });
    }
  });

  await test('4. resolver-hub.js parses in strict ES5 and falls back automatically to direct mode on local failure', function () {
    var store = {};
    var ctx = {
      window: null,
      location: { protocol: 'http:', hostname: '8.145.55.35', origin: 'http://8.145.55.35:8081' },
      localStorage: {
        getItem: function (k) { return store[k] || null; },
        setItem: function (k, v) { store[k] = String(v); }
      },
      XMLHttpRequest: function () {
        this.open = function () {};
        this.setRequestHeader = function () {};
        this.send = function () { if (this.onerror) this.onerror(); };
      },
      Date: Date, JSON: JSON, Array: Array, Object: Object, String: String
    };
    ctx.window = ctx;
    var code = fs.readFileSync(path.join(root, 'resolver-hub.js'), 'utf8');
    vm.runInNewContext(code, ctx, { filename: 'resolver-hub.js' });

    ctx.TVResolverHub.setDeliveryMode('lan_prebuffer');
    var result = null;
    ctx.TVResolverHub.resolveDeliveryUrl('https://origin.test/ep1.m3u8', {}, function (r) { result = r; });
    assert.ok(result);
    assert.equal(result.deliveryMode, 'direct', 'Must automatically fall back to direct playback');
    assert.equal(result.url, 'https://origin.test/ep1.m3u8');
    assert.equal(result.fallbackNotice, '本地线路不可用，已切换至直连模式');
  });

  await test('5. VOD detail rejects undefined/local-i3/[object Object] & libretv.js formats detail params & HTTP 400 cleanly', function () {
    var reqUrls = [];
    var store = {};
    var ctx = {
      window: null,
      location: { protocol: 'http:', hostname: '192.168.10.70', origin: 'http://192.168.10.70:8081' },
      localStorage: {
        getItem: function (k) { return store[k] || null; },
        setItem: function (k, v) { store[k] = String(v); }
      },
      XMLHttpRequest: function () {
        this.open = function (m, u) { this._url = u; reqUrls.push(u); };
        this.setRequestHeader = function () {};
        this.send = function () {
          if (this._url.indexOf('/api/vod/status') >= 0) {
            this.status = 200;
            this.responseText = JSON.stringify({
              passwordRequired: true,
              verified: true,
              version: '2.24.3',
              defaultSources: [{ key: 'env_4', name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod', isAdult: false }]
            });
          } else {
            this.status = 400;
            this.responseText = JSON.stringify({ error: '测试详情错误' });
          }
          if (this.onload) this.onload();
        };
      },
      Date: Date, JSON: JSON, Array: Array, Object: Object, String: String,
      encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent
    };
    ctx.window = ctx;
    vm.runInNewContext(fs.readFileSync(path.join(root, 'libretv.js'), 'utf8'), ctx, { filename: 'libretv.js' });

    ctx.LibreTVAdapter.checkStatus(function () {});
    var missingErr = null;
    ctx.LibreTVAdapter.getDetail({ vodId: '', sourceKey: 'env_4' }, function (err) { missingErr = err; });
    assert.ok(missingErr && missingErr.indexOf('影片详情参数错误') >= 0, 'Must reject missing vodId before network call');

    var detailErr = null;
    ctx.LibreTVAdapter.getDetail({ vodId: '113846', sourceKey: 'env_4', sourceName: '光速资源' }, function (err) { detailErr = err; });
    var detailUrl = reqUrls[reqUrls.length - 1];
    assert.ok(detailUrl.indexOf('/api/vod/detail?id=113846') === 0, 'Must build valid id query param');
    assert.ok(detailUrl.indexOf('sourceKey=env_4') > 0, 'Must include sourceKey');
    assert.ok(detailUrl.indexOf('source=%7B') > 0, 'Must serialize source config as encoded JSON, never [object Object]');
    assert.ok(detailUrl.indexOf('[object') < 0, 'Must never contain [object Object]');
    assert.ok(detailErr && detailErr.indexOf('影片详情参数错误') >= 0 && detailErr.indexOf('榜单') < 0, 'Must not mislabel detail 400 as hot-list error');
  });

  await test('6. Local Gateway forwards POST /api/remote/pair & GET /api/cast/status to cloud Cast hub without socket hang up', async function () {
    var bridge = require(path.join(root, 'home-tv-bridge.js'));
    var cloudSrv = bridge.createServer();
    await new Promise(function (resolve) { cloudSrv.listen(0, '127.0.0.1', resolve); });
    var cloudPort = cloudSrv.address().port;

    // Reload local-gateway with CLOUD_CONTROL_URL pointing to our local cloudSrv
    process.env.CLOUD_CONTROL_URL = 'http://127.0.0.1:' + cloudPort;
    delete require.cache[require.resolve(path.join(root, 'local-gateway', 'local-gateway.js'))];
    var gw2 = require(path.join(root, 'local-gateway', 'local-gateway.js'));
    var localSrv = gw2.createGatewayServer();
    await new Promise(function (resolve) { localSrv.listen(0, '127.0.0.1', resolve); });
    var localPort = localSrv.address().port;

    function reqJson(port, method, p, body, headers) {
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
      // Register TV directly on cloud hub
      var reg = await reqJson(cloudPort, 'POST', '/api/remote/register', { clientType: 'android-cast-receiver', deviceName: 'Changhong-55Q2F' });
      assert.equal(reg.status, 200);

      // Pair through LOCAL GATEWAY (must NOT socket hang up!)
      var pairBad = await reqJson(localPort, 'POST', '/api/remote/pair', { code: '999999', deviceName: 'Local-iPad' });
      assert.equal(pairBad.status, 401, 'Invalid code must return 401 from cloud, not 502 socket hang up');

      var pairOk = await reqJson(localPort, 'POST', '/api/remote/pair', { code: reg.json.pairCode, deviceName: 'Local-iPad' });
      assert.equal(pairOk.status, 200, 'Valid pairing through local gateway must return 200');
      assert.ok(pairOk.json.remoteToken, 'Must receive remoteToken from cloud hub');

      // Authenticated GET /api/cast/status through local gateway
      var st = await reqJson(localPort, 'GET', '/api/cast/status', null, { 'X-Remote-Token': pairOk.json.remoteToken });
      assert.equal(st.status, 200);
      assert.equal(st.json.connected, true);

      // Independent Cloud Cast health check
      var ch = await reqJson(localPort, 'GET', '/api/gateway/cast-health');
      assert.equal(ch.status, 200);
      assert.equal(ch.json.ok, true);
      assert.equal(ch.json.registryAvailable, true);
    } finally {
      await new Promise(function (resolve) { localSrv.close(resolve); });
      await new Promise(function (resolve) { cloudSrv.close(resolve); });
    }
  });

  console.log(passed + ' local gateway & dual-resolver checks passed');
}());
