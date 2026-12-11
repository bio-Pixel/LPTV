/* Home TV VOD Lite — Security, ES5, SSRF, Auth & Live API Verification Suite */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

process.env.VOD_PASSWORD = 'test-strong-pass-2026';
process.env.ALLOWED_ORIGINS = 'http://127.0.0.1:8091';

const mod = require('../server.js');
const root = path.resolve(__dirname, '..');
let passed = 0;

function syncTest(name, fn) {
  fn();
  passed++;
  console.log('PASS ' + name);
}

async function asyncTest(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function req(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const h = Object.assign({}, headers || {});
    if (payload) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(payload);
    }
    const r = http.request({ hostname: '127.0.0.1', port, path: p, method, headers: h }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  syncTest('public/app.js is strict ES5 with zero modern JS syntax', () => {
    const code = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
    new vm.Script(code, { filename: 'public/app.js' });
    const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.ok(!/\b(let|const)\s+[A-Za-z_$]/.test(stripped), 'uses let/const');
    assert.ok(!/=>/.test(stripped), 'uses arrow');
    assert.ok(!/`/.test(stripped), 'uses template literal');
    assert.ok(!/\bclass\s+[A-Za-z_$]/.test(stripped), 'uses class');
    assert.ok(!/\?\./.test(stripped), 'uses optional chaining');
    assert.ok(!/\?\?/.test(stripped), 'uses nullish coalescing');
    assert.ok(!/\bfetch\s*\(/.test(stripped), 'must use XMLHttpRequest for iOS 12');
  });

  syncTest('public/style.css is Safari 12 compliant (no flex gap, backdrop-filter, inset, clamp)', () => {
    const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/(?:^|[;{]\s*)gap\s*:/m.test(css));
    assert.ok(!/backdrop-filter\s*:/.test(css));
    assert.ok(!/aspect-ratio\s*:/.test(css));
    assert.ok(!/clamp\s*\(/.test(css));
    assert.ok(!/(?:^|[;{]\s*)inset\s*:/m.test(css));
  });

  syncTest('SSRF guard blocks loopback, RFC1918, link-local, and Alibaba Cloud metadata IPs', () => {
    const blocked = ['127.0.0.1', '::1', '10.0.0.5', '172.16.2.1', '192.168.10.1', '169.254.169.254', '100.100.100.200', '0.0.0.0', 'fe80::1', 'fc00::1'];
    blocked.forEach((ip) => assert.equal(mod.isPrivateOrBlockedIp(ip), true, 'Expected blocked: ' + ip));
    assert.equal(mod.isPrivateOrBlockedIp('8.145.55.35'), false);
  });

  await asyncTest('assertSafeUpstreamUrl rejects localhost, private IPs, and non-HTTP schemes', async () => {
    await assert.rejects(() => mod.assertSafeUpstreamUrl('http://127.0.0.1:3838/'));
    await assert.rejects(() => mod.assertSafeUpstreamUrl('http://100.100.100.200/latest/meta-data/'));
    await assert.rejects(() => mod.assertSafeUpstreamUrl('http://localhost:8080/api/status'));
    await assert.rejects(() => mod.assertSafeUpstreamUrl('file:///etc/passwd'));
  });

  syncTest('parsePlaySources prioritizes native HLS (hnm3u8) ahead of web embed pages (hnyun)', () => {
    const sources = mod.parsePlaySources(
      'hnyun$$$hnm3u8',
      '第1集$https://hn.bfvvs.com/play/abc$$$第1集$https://hn.bfvvs.com/play/abc/index.m3u8'
    );
    assert.equal(sources.length, 2);
    assert.equal(sources[0].name, 'hnm3u8');
    assert.equal(sources[0].nativeCompatible, true);
    assert.equal(sources[0].format, 'hls');
    assert.equal(sources[1].name, 'hnyun');
    assert.equal(sources[1].nativeCompatible, false);
  });

  const server = mod.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    await asyncTest('Auth, anti-proxy, path-traversal, and CORS allowlist enforcement', async () => {
      const st0 = await req(port, 'GET', '/api/status');
      assert.equal(st0.status, 200);
      assert.equal(st0.json.passwordRequired, true);
      assert.equal(st0.json.verified, false);
      assert.equal(st0.json.directPlaybackOnly, true);
      // Never leak upstream URLs in status
      assert.ok(!st0.text.includes('hongniuzy2.com'));

      // Unauthenticated search rejected
      const unauth = await req(port, 'GET', '/api/search?wd=test');
      assert.equal(unauth.status, 401);

      // Wrong password rejected
      const bad = await req(port, 'POST', '/api/auth', { password: 'wrong' });
      assert.equal(bad.status, 401);

      // Path traversal blocked
      const trav = await req(port, 'GET', '/../server.js');
      assert.ok(trav.status === 403 || trav.status === 404);

      // CORS allows allowlisted origin, omits unapproved origin
      const okCors = await req(port, 'GET', '/api/status', null, { Origin: 'http://127.0.0.1:8091' });
      assert.equal(okCors.headers['access-control-allow-origin'], 'http://127.0.0.1:8091');
      const badCors = await req(port, 'GET', '/api/status', null, { Origin: 'https://evil.example' });
      assert.equal(badCors.headers['access-control-allow-origin'], undefined);

      // Correct password issues HttpOnly cookie
      const ok = await req(port, 'POST', '/api/auth', { password: 'test-strong-pass-2026' });
      assert.equal(ok.status, 200);
      const setCookie = ok.headers['set-cookie'][0];
      assert.ok(setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
      const cookie = setCookie.split(';')[0];

      // Unknown /api/proxy route rejected (no video proxy abuse!)
      const proxyAttempt = await req(port, 'GET', '/api/proxy/https%3A%2F%2Fexample.com', null, { Cookie: cookie });
      assert.equal(proxyAttempt.status, 404);

      // Unapproved source rejected
      const badSrc = await req(port, 'GET', '/api/search?wd=test&source=https://evil.test', null, { Cookie: cookie });
      assert.equal(badSrc.status, 400);

      // Live search & detail against configured Hongniu API
      const searchRes = await req(port, 'GET', '/api/search?wd=' + encodeURIComponent('熊出没'), null, { Cookie: cookie });
      assert.equal(searchRes.status, 200);
      assert.ok(Array.isArray(searchRes.json.list) && searchRes.json.list.length > 0, 'Expected live search results');
      const first = searchRes.json.list[0];
      const detailRes = await req(port, 'GET', '/api/detail?id=' + encodeURIComponent(first.vodId) + '&source=hongniu', null, { Cookie: cookie });
      assert.equal(detailRes.status, 200);
      assert.ok(Array.isArray(detailRes.json.playSources) && detailRes.json.playSources.length > 0);
      assert.equal(detailRes.json.playSources[0].nativeCompatible, true);
      assert.ok(/\.m3u8(\?|$)/i.test(detailRes.json.playSources[0].episodes[0].url));

      // Logout clears session
      const out = await req(port, 'DELETE', '/api/auth', null, { Cookie: cookie });
      assert.equal(out.status, 200);
    });
  } finally {
    server.close();
  }

  console.log(passed + ' vod-lite checks passed');
})().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
