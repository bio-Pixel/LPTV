#!/usr/bin/env node
'use strict';

/**
 * Pan Home TV — Local Pan Home Gateway (Intel i3 LAN Resolver, HLS/MP4 Relay & Bounded Prebuffer)
 * Zero external dependencies (Node.js 16+ built-ins only).
 *
 * Security invariants:
 * - LAN / loopback clients only (rejects public internet peers).
 * - Scoped playback-session tokens for all media relay/prebuffer requests (never an open proxy).
 * - Validates upstream URLs & redirects against private/loopback SSRF targets.
 * - Preserves TLS certificate validation (rejectUnauthorized: true) and HLS encryption keys as-is.
 * - Keeps LOCAL_LIBRETV_PASSWORD strictly in server-side env/.env, never in frontend/logs.
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const dns = require('dns');
const { URL } = require('url');

// Load local .env if present (without overriding existing process.env)
(function loadEnvFile() {
  const candidates = [
    path.join(__dirname, '.env'),
    path.join(process.cwd(), '.env')
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const k = trimmed.slice(0, eq).trim();
        let v = trimmed.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        }
        if (process.env[k] === undefined) process.env[k] = v;
      }
      break;
    } catch {}
  }
}());

const PORT = parseInt(process.env.GATEWAY_PORT || process.env.PORT || '8081', 10);
const BIND_HOST = process.env.GATEWAY_HOST || '0.0.0.0';
const LOCAL_LIBRETV_URL = (process.env.LOCAL_LIBRETV_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const CLOUD_CONTROL_URL = (process.env.CLOUD_CONTROL_URL || 'http://8.145.55.35:8081').replace(/\/+$/, '');
const MAX_RAM_CACHE_BYTES = Math.max(16, parseInt(process.env.MAX_RAM_CACHE_MB || '128', 10)) * 1024 * 1024;
const MAX_DISK_CACHE_BYTES = Math.max(0, parseInt(process.env.MAX_DISK_CACHE_MB || '512', 10)) * 1024 * 1024;
const DISK_CACHE_DIR = process.env.DISK_CACHE_DIR || path.join(os.tmpdir(), 'pan-home-gateway-cache');
const STATIC_ROOT = process.env.STATIC_ROOT || path.resolve(__dirname, '..');
const SESSION_TTL_MS = 2 * 3600 * 1000;
const MAX_SESSIONS = 12;
const MAX_PREFETCH_CONCURRENCY = 2;

const PREBUFFER_PROFILES = {
  fast: { label: '快速 (5s)', targetSec: 5 },
  balanced: { label: '均衡 (15s)', targetSec: 15 },
  stable: { label: '稳定 (30s)', targetSec: 30 },
  extended: { label: '长缓存 (60s)', targetSec: 60 }
};

const APPROVED_POSTER_HOSTS = [
  'doubanio.com', 'douban.com', 'doubanio.viki.moe', 'bdstatic.com',
  'hongniuzyimage.com', 'hongniuzy2.com', 'mdzyapi.com', 'guangsuapi.com',
  'apibdzy.com', 'ffzyapi.com', 'bfzy2.tv', 'tmdb.org', 'themoviedb.org'
];

const HOT_LIST_IDS = new Set([
  'douban_movie_weekly', 'douban_tv_chinese', 'douban_tv_global',
  'douban_show_chinese', 'douban_show_global', 'baidu_teleplay'
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.m3u': 'audio/x-mpegurl; charset=utf-8'
};

// Persistent HTTP/HTTPS connection pooling with strict TLS validation
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 15000 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 15000, rejectUnauthorized: true });

// Lightweight 60s DNS lookup cache
const dnsCache = new Map();
function cachedLookup(hostname, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  const now = Date.now();
  const hit = dnsCache.get(hostname);
  if (hit && hit.expiresAt > now) {
    if (opts && opts.all) return cb(null, [{ address: hit.address, family: hit.family }]);
    return cb(null, hit.address, hit.family);
  }
  dns.lookup(hostname, { family: 4 }, (err, address, family) => {
    if (err) return dns.lookup(hostname, opts, cb);
    dnsCache.set(hostname, { address, family, expiresAt: now + 60000 });
    if (opts && opts.all) return cb(null, [{ address, family }]);
    return cb(null, address, family);
  });
}

// ==================== Local LibreTV v2.24.3 Session State ====================
let localPassword = process.env.LOCAL_LIBRETV_PASSWORD || '';
let localCookie = '';
let localVerified = false;
let localVersion = 'unknown';
let localSources = [];
let lastLibreTvLatencyMs = 0;
let lastLibreTvSuccessAt = 0;
let lastLibreTvError = '';

// ==================== Scoped LAN Media Sessions & Bounded Cache ====================
const mediaSessions = new Map(); // sessionId -> sessionObj
const ramCache = new Map(); // cacheKey -> { buf, contentType, sessionId, durationSec, ts }
let ramCacheBytes = 0;
let diskCacheBytes = 0;

const metrics = {
  startedAt: Date.now(),
  cacheHits: 0,
  cacheMisses: 0,
  upstreamBytes: 0,
  upstreamTimeMs: 0,
  downstreamBytes: 0,
  downstreamTimeMs: 0,
  lastUpstreamKbps: 0,
  lastDownstreamKbps: 0
};

function isLanPeer(remoteAddr) {
  const ip = String(remoteAddr || '').replace(/^::ffff:/, '');
  if (!ip || ip === '127.0.0.1' || ip === '::1') return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^10\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  return false;
}

function isPublicHttpUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return false;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

function isApprovedPosterHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h === '127.0.0.1') return false;
  return APPROVED_POSTER_HOSTS.some((d) => h === d || h.endsWith('.' + d));
}

function applyCors(req, res) {
  const origin = String(req.headers.origin || '');
  if (origin && (/^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1|localhost|8\.145\.55\.35)(:\d+)?$/i.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Remote-Token, X-Gateway-Token, Range');
  }
}

function sendJSON(req, res, status, obj) {
  applyCors(req, res);
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > (maxBytes || 65536)) {
        req.destroy();
        reject(Object.assign(new Error('请求体过大'), { httpStatus: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const txt = Buffer.concat(chunks).toString('utf8').trim();
        resolve(txt ? JSON.parse(txt) : {});
      } catch {
        reject(Object.assign(new Error('JSON 格式无效'), { httpStatus: 400 }));
      }
    });
    req.on('error', (err) => reject(Object.assign(err, { httpStatus: 400 })));
  });
}

// ==================== Local LibreTV HTTP Client ====================
function libreTvRequest(method, apiPath, bodyObj, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(LOCAL_LIBRETV_URL + apiPath);
    const mod = u.protocol === 'https:' ? https : http;
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = { 'Accept': 'application/json' };
    if (localCookie) headers['Cookie'] = localCookie;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const t0 = Date.now();
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method,
      headers,
      agent: u.protocol === 'https:' ? httpsAgent : httpAgent,
      timeout: timeoutMs || 10000
    }, (res) => {
      const setCookie = res.headers['set-cookie'];
      if (Array.isArray(setCookie) && setCookie.length) {
        localCookie = setCookie.map((c) => c.split(';')[0]).join('; ');
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const latencyMs = Date.now() - t0;
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          lastLibreTvLatencyMs = latencyMs;
          lastLibreTvSuccessAt = Date.now();
          lastLibreTvError = '';
        }
        resolve({ status: res.statusCode || 502, json, text, latencyMs });
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('本地 LibreTV 响应超时')); });
    req.on('error', (err) => { lastLibreTvError = err.message; reject(err); });
    if (payload) req.write(payload);
    req.end();
  });
}

async function ensureLocalAuth(forceLogin) {
  const st = await libreTvRequest('GET', '/api/status', null, 5000);
  if (st.json) {
    localVersion = st.json.version || localVersion;
    localVerified = !!st.json.verified;
    if (Array.isArray(st.json.defaultSources)) {
      localSources = st.json.defaultSources;
    }
    if (!st.json.passwordRequired || (localVerified && !forceLogin)) {
      return { ok: true, status: st.json, latencyMs: st.latencyMs };
    }
  }
  if (!localPassword) {
    return { ok: false, error: '未配置 LOCAL_LIBRETV_PASSWORD', status: st.json, latencyMs: st.latencyMs };
  }
  const login = await libreTvRequest('POST', '/api/auth', { password: localPassword }, 6000);
  if (login.status === 200 && login.json && login.json.success) {
    localVerified = true;
    const st2 = await libreTvRequest('GET', '/api/status', null, 5000);
    if (st2.json && Array.isArray(st2.json.defaultSources)) {
      localSources = st2.json.defaultSources;
    }
    return { ok: true, status: st2.json || st.json, latencyMs: st2.latencyMs };
  }
  localVerified = false;
  return { ok: false, error: '本地 LibreTV 认证失败 (HTTP ' + login.status + ')', latencyMs: login.latencyMs };
}

// ==================== Bounded RAM Cache & Session Eviction ====================
function evictSessionCache(sessionId) {
  for (const [k, v] of ramCache.entries()) {
    if (v.sessionId === sessionId) {
      ramCacheBytes = Math.max(0, ramCacheBytes - v.buf.length);
      ramCache.delete(k);
    }
  }
  const sess = mediaSessions.get(sessionId);
  if (sess && sess.abortControllers) {
    for (const ac of sess.abortControllers) {
      try { ac.destroy(); } catch {}
    }
    sess.abortControllers.clear();
  }
}

function putRamCache(key, buf, contentType, sessionId, durationSec) {
  if (!buf || buf.length === 0 || buf.length > 16 * 1024 * 1024) return;
  if (ramCache.has(key)) {
    const prev = ramCache.get(key);
    ramCacheBytes = Math.max(0, ramCacheBytes - prev.buf.length);
    ramCache.delete(key);
  }
  while (ramCacheBytes + buf.length > MAX_RAM_CACHE_BYTES && ramCache.size > 0) {
    const oldestKey = ramCache.keys().next().value;
    const old = ramCache.get(oldestKey);
    if (old) ramCacheBytes = Math.max(0, ramCacheBytes - old.buf.length);
    ramCache.delete(oldestKey);
  }
  ramCache.set(key, {
    buf,
    contentType,
    sessionId,
    durationSec: durationSec || 0,
    ts: Date.now()
  });
  ramCacheBytes += buf.length;
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [sid, s] of mediaSessions.entries()) {
    if (s.expiresAt < now || (now - s.lastAccessAt) > 20 * 60 * 1000) {
      evictSessionCache(sid);
      mediaSessions.delete(sid);
    }
  }
}

// ==================== Upstream Fetch with Redirect Validation & Connection Reuse ====================
function fetchUpstreamBuffer(targetUrl, referer, rangeHeader, sessionObj, redirectsLeft) {
  const hops = typeof redirectsLeft === 'number' ? redirectsLeft : 4;
  return new Promise((resolve, reject) => {
    if (!isPublicHttpUrl(targetUrl)) {
      return reject(new Error('拒绝非公网或非法上游地址'));
    }
    const u = new URL(targetUrl);
    const mod = u.protocol === 'https:' ? https : http;
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 4.4.2) PanHomeGateway/1.0',
      'Accept': '*/*'
    };
    if (referer) headers['Referer'] = referer;
    if (rangeHeader) headers['Range'] = rangeHeader;

    const t0 = Date.now();
    const upReq = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers,
      agent: u.protocol === 'https:' ? httpsAgent : httpAgent,
      lookup: cachedLookup,
      timeout: 15000
    }, (upRes) => {
      const code = upRes.statusCode || 502;
      if ((code === 301 || code === 302 || code === 303 || code === 307 || code === 308) && upRes.headers.location && hops > 0) {
        upRes.resume();
        let nextUrl;
        try { nextUrl = new URL(upRes.headers.location, targetUrl).toString(); } catch {
          return reject(new Error('重定向地址无效'));
        }
        if (!isPublicHttpUrl(nextUrl)) return reject(new Error('重定向至非法内网地址，已拦截'));
        return resolve(fetchUpstreamBuffer(nextUrl, referer, rangeHeader, sessionObj, hops - 1));
      }
      const chunks = [];
      let total = 0;
      upRes.on('data', (c) => {
        total += c.length;
        if (total > 24 * 1024 * 1024) {
          upReq.destroy();
          reject(new Error('单分片超过 24 MB 上限'));
          return;
        }
        chunks.push(c);
      });
      upRes.on('end', () => {
        if (sessionObj && sessionObj.abortControllers) sessionObj.abortControllers.delete(upReq);
        const body = Buffer.concat(chunks);
        const dt = Math.max(1, Date.now() - t0);
        metrics.upstreamBytes += body.length;
        metrics.upstreamTimeMs += dt;
        metrics.lastUpstreamKbps = Math.round((body.length * 8) / dt);
        resolve({ status: code, headers: upRes.headers, body, finalUrl: targetUrl });
      });
    });
    if (sessionObj && sessionObj.abortControllers) sessionObj.abortControllers.add(upReq);
    upReq.on('timeout', () => {
      if (sessionObj && sessionObj.abortControllers) sessionObj.abortControllers.delete(upReq);
      upReq.destroy();
      reject(new Error('上游拉流超时'));
    });
    upReq.on('error', (err) => {
      if (sessionObj && sessionObj.abortControllers) sessionObj.abortControllers.delete(upReq);
      reject(err);
    });
    upReq.end();
  });
}

// ==================== HLS Playlist Rewriter & Asynchronous Prebufferer ====================
function parseAndRewriteHls(playlistText, baseUrl, session) {
  const lines = playlistText.split(/\r?\n/);
  const segments = [];
  let pendingDuration = 0;

  const makeScopedUrl = (rawRef) => {
    const resolved = new URL(rawRef, baseUrl).toString();
    if (!isPublicHttpUrl(resolved)) return rawRef;
    return '/api/lan/stream/' + encodeURIComponent(session.sessionId) +
      '?token=' + encodeURIComponent(session.token) +
      '&u=' + encodeURIComponent(resolved);
  };

  const outLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#EXTINF:')) {
      const m = trimmed.match(/^#EXTINF:([0-9.]+)/);
      pendingDuration = m ? parseFloat(m[1]) : 4;
      return line;
    }
    // Rewrite URI="..." in #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA without stripping encryption!
    if (trimmed.startsWith('#EXT-X-KEY:') || trimmed.startsWith('#EXT-X-MAP:') || trimmed.startsWith('#EXT-X-MEDIA:')) {
      return line.replace(/URI="([^"]+)"/g, (full, uri) => {
        try { return 'URI="' + makeScopedUrl(uri) + '"'; } catch { return full; }
      });
    }
    if (trimmed.startsWith('#')) return line;
    try {
      const resolved = new URL(trimmed, baseUrl).toString();
      if (isPublicHttpUrl(resolved)) {
        segments.push({ url: resolved, durationSec: pendingDuration || 4 });
        pendingDuration = 0;
        return makeScopedUrl(trimmed);
      }
    } catch {}
    return line;
  });

  if (segments.length > 0) {
    session.segments = segments;
  }
  return outLines.join('\n');
}

function schedulePrebuffer(session, currentUrl) {
  if (!session || session.mode !== 'prebuffer' || !session.segments || !session.segments.length) return;
  const idx = session.segments.findIndex((s) => s.url === currentUrl);
  if (idx < 0) return;

  const targetSec = (PREBUFFER_PROFILES[session.profile] || PREBUFFER_PROFILES.balanced).targetSec;
  let accSec = 0;
  const toPrefetch = [];
  for (let i = idx + 1; i < session.segments.length && accSec < targetSec; i++) {
    const seg = session.segments[i];
    const key = session.sessionId + '|' + seg.url;
    accSec += seg.durationSec || 4;
    if (!ramCache.has(key) && !session.inFlightUrls.has(seg.url)) {
      toPrefetch.push(seg);
    }
  }

  for (const seg of toPrefetch) {
    if (session.inFlightUrls.size >= MAX_PREFETCH_CONCURRENCY) break;
    session.inFlightUrls.add(seg.url);
    fetchUpstreamBuffer(seg.url, session.referer, '', session, 3)
      .then((res) => {
        session.inFlightUrls.delete(seg.url);
        if (mediaSessions.has(session.sessionId) && res.status === 200 && res.body.length > 0) {
          const ct = String(res.headers['content-type'] || 'video/mp2t');
          putRamCache(session.sessionId + '|' + seg.url, res.body, ct, session.sessionId, seg.durationSec);
        }
      })
      .catch(() => {
        session.inFlightUrls.delete(seg.url);
      });
  }
}

// ==================== Streaming MP4 Relay (Range-Aware, Zero Full-File Download) ====================
function streamMp4Proxy(req, res, targetUrl, session, redirectsLeft) {
  const hops = typeof redirectsLeft === 'number' ? redirectsLeft : 4;
  if (!isPublicHttpUrl(targetUrl)) {
    return sendJSON(req, res, 403, { error: '拒绝非公网地址' });
  }
  const u = new URL(targetUrl);
  const mod = u.protocol === 'https:' ? https : http;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 4.4.2) PanHomeGateway/1.0',
    'Referer': session.referer
  };
  if (req.headers.range) headers['Range'] = String(req.headers.range);

  const t0 = Date.now();
  const upReq = mod.request({
    protocol: u.protocol,
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search,
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    headers,
    agent: u.protocol === 'https:' ? httpsAgent : httpAgent,
    lookup: cachedLookup,
    timeout: 15000
  }, (upRes) => {
    const code = upRes.statusCode || 502;
    if ((code === 301 || code === 302 || code === 303 || code === 307 || code === 308) && upRes.headers.location && hops > 0) {
      upRes.resume();
      try {
        const nextUrl = new URL(upRes.headers.location, targetUrl).toString();
        return streamMp4Proxy(req, res, nextUrl, session, hops - 1);
      } catch {
        return sendJSON(req, res, 502, { error: 'MP4 重定向无效' });
      }
    }
    const outHeaders = {
      'Content-Type': upRes.headers['content-type'] || 'video/mp4',
      'Accept-Ranges': upRes.headers['accept-ranges'] || 'bytes'
    };
    if (upRes.headers['content-length']) outHeaders['Content-Length'] = upRes.headers['content-length'];
    if (upRes.headers['content-range']) outHeaders['Content-Range'] = upRes.headers['content-range'];
    applyCors(req, res);
    res.writeHead(code, outHeaders);
    let sent = 0;
    upRes.on('data', (chunk) => {
      sent += chunk.length;
      metrics.upstreamBytes += chunk.length;
      metrics.downstreamBytes += chunk.length;
    });
    upRes.on('end', () => {
      const dt = Math.max(1, Date.now() - t0);
      metrics.lastDownstreamKbps = Math.round((sent * 8) / dt);
    });
    upRes.pipe(res);
  });

  req.on('close', () => { try { upReq.destroy(); } catch {} });
  upReq.on('timeout', () => { upReq.destroy(); if (!res.headersSent) sendJSON(req, res, 504, { error: 'MP4 拉流超时' }); });
  upReq.on('error', (e) => { if (!res.headersSent) sendJSON(req, res, 502, { error: 'MP4 拉流失败: ' + e.message }); });
  upReq.end();
}

// ==================== Gateway Stats & Health ====================
function getStatsSnapshot() {
  pruneExpiredSessions();
  const totalReqs = metrics.cacheHits + metrics.cacheMisses;
  let bufferedSec = 0;
  for (const v of ramCache.values()) {
    bufferedSec += v.durationSec || 0;
  }
  const load = os.loadavg ? os.loadavg()[0] : 0;
  const cpus = os.cpus ? os.cpus().length : 1;
  return {
    resolverId: 'local-i3',
    resolverName: 'Intel i3 本地解析',
    libreTvUrl: LOCAL_LIBRETV_URL,
    libreTvVersion: localVersion,
    libreTvVerified: localVerified,
    apiLatencyMs: lastLibreTvLatencyMs,
    lastSuccessAt: lastLibreTvSuccessAt,
    lastError: lastLibreTvError,
    sourceCount: localSources.length,
    activeSessions: mediaSessions.size,
    cachedSegments: ramCache.size,
    bufferedSec: Math.round(bufferedSec),
    cacheHitRatio: totalReqs > 0 ? Math.round((metrics.cacheHits / totalReqs) * 100) : null,
    cacheHits: metrics.cacheHits,
    cacheMisses: metrics.cacheMisses,
    ramCacheBytes,
    ramCacheLimitBytes: MAX_RAM_CACHE_BYTES,
    diskCacheBytes,
    diskCacheLimitBytes: MAX_DISK_CACHE_BYTES,
    upstreamThroughputKbps: metrics.lastUpstreamKbps || null,
    downstreamThroughputKbps: metrics.lastDownstreamKbps || null,
    upstreamBytes: metrics.upstreamBytes,
    downstreamBytes: metrics.downstreamBytes,
    cpuPercentEst: Math.min(100, Math.round((load / Math.max(1, cpus)) * 100)),
    totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeRamMb: Math.round(os.freemem() / (1024 * 1024)),
    platform: os.platform() + ' ' + os.arch(),
    uptimeSec: Math.floor((Date.now() - metrics.startedAt) / 1000)
  };
}

// ==================== Static Frontend File Server ====================
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  if (rel.includes('..')) { res.writeHead(403); return res.end('Forbidden'); }
  const full = path.join(STATIC_ROOT, rel);
  if (!full.startsWith(STATIC_ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const ext = path.extname(full).toLowerCase();
  const data = fs.readFileSync(full);
  applyCors(req, res);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

// ==================== HTTP Server Router ====================
function createGatewayServer() {
  return http.createServer(async (req, res) => {
    if (!isLanPeer(req.socket && req.socket.remoteAddress)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end('{"error":"LAN access only"}');
    }

    if (req.method === 'OPTIONS') {
      applyCors(req, res);
      res.writeHead(204);
      return res.end();
    }

    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const p = reqUrl.pathname;

    try {
      // 1. Gateway Health & Diagnostics
      if (p === '/api/gateway/health' && req.method === 'GET') {
        let authInfo = { ok: false };
        try { authInfo = await ensureLocalAuth(false); } catch (e) { lastLibreTvError = e.message; }
        return sendJSON(req, res, 200, Object.assign({ ok: true, reachable: !!authInfo.ok }, getStatsSnapshot()));
      }

      if (p === '/api/gateway/cast-health' && req.method === 'GET') {
        const t0 = Date.now();
        const target = new URL(CLOUD_CONTROL_URL + '/api/cast/traffic');
        const mod = target.protocol === 'https:' ? https : http;
        const result = await new Promise((resolve) => {
          let connected = false;
          const upReq = mod.request({
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port || (target.protocol === 'https:' ? 443 : 80),
            path: target.pathname,
            method: 'GET',
            headers: { 'Accept': 'application/json', 'Connection': 'close' },
            agent: false,
            timeout: 8000
          }, (upRes) => {
            const chunks = [];
            upRes.on('data', (c) => chunks.push(c));
            upRes.on('end', () => {
              let json = null;
              try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
              resolve({
                ok: upRes.statusCode >= 200 && upRes.statusCode < 300,
                tcpConnected: true,
                httpStatus: upRes.statusCode || 502,
                latencyMs: Date.now() - t0,
                endpoint: CLOUD_CONTROL_URL,
                registryAvailable: !!(json && typeof json.uptimeSec === 'number'),
                lastSuccessAt: Date.now(),
                error: upRes.statusCode >= 200 && upRes.statusCode < 300 ? '' : ('HTTP ' + upRes.statusCode)
              });
            });
          });
          upReq.on('socket', (sock) => {
            sock.on('connect', () => { connected = true; });
          });
          upReq.on('timeout', () => {
            upReq.destroy();
            resolve({ ok: false, tcpConnected: connected, httpStatus: 504, latencyMs: Date.now() - t0, endpoint: CLOUD_CONTROL_URL, error: '云端投屏请求超时', errorCode: 'ETIMEDOUT' });
          });
          upReq.on('error', (e) => {
            resolve({ ok: false, tcpConnected: connected, httpStatus: 502, latencyMs: Date.now() - t0, endpoint: CLOUD_CONTROL_URL, error: '本地网关无法连接云端投屏服务: ' + e.message, errorCode: e.code || 'ERR' });
          });
          upReq.end();
        });
        return sendJSON(req, res, result.ok ? 200 : 502, result);
      }

      if (p === '/api/lan/stats' && req.method === 'GET') {
        return sendJSON(req, res, 200, getStatsSnapshot());
      }

      // 2. Normalized VOD Metadata APIs (same schema as cloud bridge)
      if (p === '/api/vod/status' && req.method === 'GET') {
        const info = await ensureLocalAuth(false);
        return sendJSON(req, res, 200, {
          reachable: !!info.ok || !!info.status,
          verified: localVerified,
          passwordRequired: !!(info.status && info.status.passwordRequired),
          version: localVersion,
          resolverId: 'local-i3',
          resolverName: 'Intel i3 本地解析',
          apiLatencyMs: info.latencyMs || lastLibreTvLatencyMs,
          sources: localSources,
          defaultSources: localSources
        });
      }

      if (p === '/api/vod/auth' && req.method === 'POST') {
        const body = await readJsonBody(req, 4096);
        if (body && body.password) localPassword = String(body.password);
        const info = await ensureLocalAuth(true);
        return sendJSON(req, res, info.ok ? 200 : 401, {
          success: !!info.ok,
          verified: localVerified,
          error: info.ok ? undefined : (info.error || '认证失败')
        });
      }

      if (p === '/api/vod/trending' && req.method === 'GET') {
        const id = String(reqUrl.searchParams.get('id') || 'douban_movie_weekly');
        if (!HOT_LIST_IDS.has(id)) return sendJSON(req, res, 400, { error: '不支持的榜单 ID' });
        await ensureLocalAuth(false);
        const r = await libreTvRequest('GET', '/api/hot-list?id=' + encodeURIComponent(id), null, 12000);
        return sendJSON(req, res, r.status, r.json || { items: [] });
      }

      if (p === '/api/vod/search' && req.method === 'POST') {
        const body = await readJsonBody(req, 16384);
        const wd = String((body && body.wd) || '').trim();
        if (!wd) return sendJSON(req, res, 400, { error: '请输入搜索关键词', stage: 'search_validate' });
        await ensureLocalAuth(false);
        const reqSourceKey = body && body.sourceKey ? String(body.sourceKey).trim() : '';
        let selectedSources;
        if (body && Array.isArray(body.sources) && body.sources.length) {
          selectedSources = body.sources;
        } else if (reqSourceKey && reqSourceKey !== 'all') {
          selectedSources = localSources.filter((s) => s.key === reqSourceKey);
          if (!selectedSources.length) {
            return sendJSON(req, res, 400, { error: '本地解析器中不存在片源: ' + reqSourceKey, stage: 'search_source_resolve' });
          }
        } else {
          selectedSources = localSources;
        }
        const r = await libreTvRequest('POST', '/api/search', {
          wd,
          sources: selectedSources,
          filterAdult: true
        }, 20000);
        const data = r.json || {};
        data.resolverId = 'local-i3';
        data.resolverName = 'Intel i3 本地解析';
        data.apiLatencyMs = r.latencyMs;
        data.searchedSources = selectedSources.map((s) => ({ key: s.key, name: s.name }));
        return sendJSON(req, res, r.status, data);
      }

      if (p === '/api/vod/detail' && req.method === 'GET') {
        const id = String(reqUrl.searchParams.get('id') || '').trim();
        const sourceKey = String(reqUrl.searchParams.get('sourceKey') || '').trim();
        const sourceName = String(reqUrl.searchParams.get('sourceName') || '').trim();
        const rawSource = String(reqUrl.searchParams.get('source') || '').trim();

        if (!id || /^(undefined|null)$/i.test(id)) {
          return sendJSON(req, res, 400, { error: '缺少有效的影片 ID (id)', stage: 'detail_validate' });
        }
        await ensureLocalAuth(false);

        let resolvedSource = null;
        if (sourceKey && !/^(undefined|null|local-i3|cloud)$/i.test(sourceKey)) {
          resolvedSource = localSources.find((s) => s.key === sourceKey) || null;
        }
        if (!resolvedSource && rawSource && rawSource !== '[object Object]' && !/^(undefined|null|local-i3|cloud)$/i.test(rawSource)) {
          try {
            const parsedSrc = JSON.parse(rawSource);
            if (parsedSrc && typeof parsedSrc === 'object') {
              resolvedSource = localSources.find((s) =>
                (parsedSrc.key && s.key === parsedSrc.key) ||
                (parsedSrc.url && s.url === parsedSrc.url) ||
                (parsedSrc.name && s.name === parsedSrc.name)
              ) || null;
            }
          } catch {
            // If rawSource was passed as a source key string (e.g. env_2), look it up safely
            resolvedSource = localSources.find((s) => s.key === rawSource || s.name === rawSource) || null;
          }
        }
        if (!resolvedSource && sourceName) {
          resolvedSource = localSources.find((s) => s.name === sourceName) || null;
        }
        if (!resolvedSource) {
          return sendJSON(req, res, 400, {
            error: '本地解析器上未找到匹配的已授权片源配置（sourceKey=' + (sourceKey || '空') + ', sourceName=' + (sourceName || '空') + '）',
            stage: 'detail_source_resolve',
            resolverId: 'local-i3'
          });
        }

        const qs = '?id=' + encodeURIComponent(id) + '&source=' + encodeURIComponent(JSON.stringify(resolvedSource));
        const r = await libreTvRequest('GET', '/api/detail' + qs, null, 15000);
        const data = r.json || {};
        data.resolverId = 'local-i3';
        data.sourceKey = resolvedSource.key;
        data.sourceName = resolvedSource.name;
        data.sourceConfig = resolvedSource;
        data.apiLatencyMs = r.latencyMs;
        return sendJSON(req, res, r.status, data);
      }

      if (p === '/api/vod/poster' && req.method === 'GET') {
        const rawUrl = String(reqUrl.searchParams.get('url') || '');
        if (!isPublicHttpUrl(rawUrl)) return sendJSON(req, res, 400, { error: '无效海报地址' });
        const pu = new URL(rawUrl);
        if (!isApprovedPosterHost(pu.hostname)) return sendJSON(req, res, 403, { error: '非白名单海报域名' });
        const img = await fetchUpstreamBuffer(rawUrl, pu.origin + '/', '', null, 2);
        applyCors(req, res);
        res.writeHead(img.status, {
          'Content-Type': img.headers['content-type'] || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
          'Content-Length': img.body.length
        });
        return res.end(img.body);
      }

      // 3. Mode B (Local LAN Relay) & Mode C (Local LAN Prebuffering) Session Management
      if (p === '/api/lan/session' && req.method === 'POST') {
        pruneExpiredSessions();
        const body = await readJsonBody(req, 8192);
        const mediaUrl = String((body && body.url) || '').trim();
        if (!isPublicHttpUrl(mediaUrl)) {
          return sendJSON(req, res, 400, { error: '仅允许为已授权的公网 HTTP/HTTPS 视频创建局域网会话' });
        }
        const mode = (body.mode === 'prebuffer') ? 'prebuffer' : 'relay';
        const profile = PREBUFFER_PROFILES[body.profile] ? body.profile : 'balanced';

        // Evict oldest session if at cap
        if (mediaSessions.size >= MAX_SESSIONS) {
          const oldestSid = mediaSessions.keys().next().value;
          evictSessionCache(oldestSid);
          mediaSessions.delete(oldestSid);
        }

        const sessionId = 'lan_' + crypto.randomBytes(8).toString('hex');
        const token = crypto.randomBytes(16).toString('hex');
        const parsed = new URL(mediaUrl);
        mediaSessions.set(sessionId, {
          sessionId,
          token,
          url: mediaUrl,
          referer: String((body && body.referer) || (parsed.origin + '/')).slice(0, 256),
          mode,
          profile,
          segments: [],
          inFlightUrls: new Set(),
          abortControllers: new Set(),
          createdAt: Date.now(),
          lastAccessAt: Date.now(),
          expiresAt: Date.now() + SESSION_TTL_MS
        });

        const hostHeader = req.headers.host || ('192.168.10.70:' + PORT);
        const streamPath = '/api/lan/stream/' + sessionId + '?token=' + token;
        return sendJSON(req, res, 200, {
          ok: true,
          sessionId,
          token,
          mode,
          profile,
          streamPath,
          streamUrl: 'http://' + hostHeader + streamPath
        });
      }

      if (p.startsWith('/api/lan/session/') && req.method === 'DELETE') {
        const sid = decodeURIComponent(p.slice('/api/lan/session/'.length));
        const token = String(reqUrl.searchParams.get('token') || '');
        const sess = mediaSessions.get(sid);
        if (sess && sess.token === token) {
          evictSessionCache(sid);
          mediaSessions.delete(sid);
        }
        return sendJSON(req, res, 200, { ok: true, cleared: true });
      }

      // 4. Scoped HLS / MP4 Media Stream Handler
      if (p.startsWith('/api/lan/stream/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const sid = decodeURIComponent(p.slice('/api/lan/stream/'.length));
        const token = String(reqUrl.searchParams.get('token') || '');
        const sess = mediaSessions.get(sid);
        if (!sess || sess.token !== token || Date.now() > sess.expiresAt) {
          return sendJSON(req, res, 403, { error: '局域网播放会话无效或已过期' });
        }
        sess.lastAccessAt = Date.now();
        const targetUrl = reqUrl.searchParams.get('u') ? String(reqUrl.searchParams.get('u')) : sess.url;
        if (!isPublicHttpUrl(targetUrl)) {
          return sendJSON(req, res, 403, { error: '目标媒体地址不合法' });
        }

        // MP4 / Range streaming directly without buffering whole file
        const isMp4Like = /\.(mp4|mkv|webm|mov)(\?|$)/i.test(targetUrl);
        if (isMp4Like) {
          return streamMp4Proxy(req, res, targetUrl, sess, 4);
        }

        // Check RAM cache for HLS segments
        const rangeHeader = req.headers.range ? String(req.headers.range) : '';
        const cacheKey = sid + '|' + targetUrl + (rangeHeader ? ('|' + rangeHeader) : '');
        const cached = ramCache.get(cacheKey);
        if (cached) {
          metrics.cacheHits++;
          const t0 = Date.now();
          applyCors(req, res);
          res.writeHead(200, {
            'Content-Type': cached.contentType,
            'Content-Length': cached.buf.length,
            'X-Pan-Cache': 'HIT'
          });
          res.end(req.method === 'HEAD' ? undefined : cached.buf);
          const dt = Math.max(1, Date.now() - t0);
          metrics.downstreamBytes += cached.buf.length;
          metrics.lastDownstreamKbps = Math.round((cached.buf.length * 8) / dt);
          if (sess.mode === 'prebuffer') schedulePrebuffer(sess, targetUrl);
          return;
        }

        metrics.cacheMisses++;
        let upstream;
        try {
          upstream = await fetchUpstreamBuffer(targetUrl, sess.referer, rangeHeader, sess, 4);
        } catch {
          try {
            upstream = await fetchUpstreamBuffer(targetUrl, sess.referer, rangeHeader, sess, 4);
          } catch (e2) {
            return sendJSON(req, res, 502, { error: '本地网关拉取上游媒体失败: ' + e2.message });
          }
        }

        const ct = String(upstream.headers['content-type'] || 'application/octet-stream');
        const isM3u8 = /\.m3u8(\?|$)/i.test(upstream.finalUrl) || /mpegurl/i.test(ct) || upstream.body.slice(0, 7).toString('utf8') === '#EXTM3U';
        if (isM3u8 && upstream.status >= 200 && upstream.status < 300) {
          const rewritten = parseAndRewriteHls(upstream.body.toString('utf8'), upstream.finalUrl, sess);
          const outBuf = Buffer.from(rewritten, 'utf8');
          applyCors(req, res);
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Content-Length': outBuf.length,
            'Cache-Control': 'no-cache',
            'X-Pan-Cache': 'MANIFEST'
          });
          res.end(req.method === 'HEAD' ? undefined : outBuf);
          // Warm first segment(s) asynchronously in prebuffer mode
          if (sess.mode === 'prebuffer' && sess.segments.length > 0) {
            schedulePrebuffer(sess, sess.segments[0].url);
          }
          return;
        }

        if (upstream.status === 200 && upstream.body.length > 0 && !rangeHeader) {
          putRamCache(cacheKey, upstream.body, ct, sid, 4);
        }
        const outHeaders = {
          'Content-Type': ct,
          'Content-Length': upstream.body.length,
          'X-Pan-Cache': 'MISS'
        };
        if (upstream.headers['content-range']) outHeaders['Content-Range'] = upstream.headers['content-range'];
        if (upstream.headers['accept-ranges']) outHeaders['Accept-Ranges'] = upstream.headers['accept-ranges'];
        applyCors(req, res);
        res.writeHead(upstream.status, outHeaders);
        res.end(req.method === 'HEAD' ? undefined : upstream.body);
        metrics.downstreamBytes += upstream.body.length;
        if (sess.mode === 'prebuffer') schedulePrebuffer(sess, targetUrl);
        return;
      }

      // 5. Control-plane forwarding for /api/remote/* and /api/cast/* to Alibaba Cloud Cast Hub (JSON control only, zero video)
      if (p.startsWith('/api/remote/') || p.startsWith('/api/cast/')) {
        const reqId = 'gw_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
        const t0 = Date.now();
        const maxBytes = p === '/api/remote/stt' ? (2 * 1024 * 1024) : 131072;
        const bodyBuf = await new Promise((resolve, reject) => {
          if (req.method === 'GET' || req.method === 'HEAD') return resolve(Buffer.alloc(0));
          const chunks = [];
          let total = 0;
          req.on('data', (c) => {
            total += c.length;
            if (total > maxBytes) {
              req.destroy();
              reject(Object.assign(new Error('控制请求体过大'), { httpStatus: 413 }));
              return;
            }
            chunks.push(c);
          });
          req.on('end', () => resolve(Buffer.concat(chunks)));
          req.on('error', (err) => reject(Object.assign(err, { httpStatus: 400 })));
        });

        const target = new URL(CLOUD_CONTROL_URL + req.url);
        const mod = target.protocol === 'https:' ? https : http;
        const fwdHeaders = {
          'Accept': 'application/json',
          'Connection': 'close',
          'X-Request-Id': reqId
        };
        if (req.headers['content-type']) fwdHeaders['Content-Type'] = req.headers['content-type'];
        if (req.headers['x-remote-token']) fwdHeaders['X-Remote-Token'] = req.headers['x-remote-token'];
        if (req.headers['x-device-token']) fwdHeaders['X-Device-Token'] = req.headers['x-device-token'];
        if (bodyBuf.length > 0) {
          fwdHeaders['Content-Length'] = bodyBuf.length;
        }

        let socketConnected = false;
        let headersReceived = false;
        const upReq = mod.request({
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: target.pathname + target.search,
          method: req.method,
          headers: fwdHeaders,
          // Use a fresh connection for control-plane requests to prevent stale keep-alive socket hang ups
          agent: false,
          timeout: 32000
        }, (upRes) => {
          headersReceived = true;
          const resChunks = [];
          upRes.on('data', (c) => resChunks.push(c));
          upRes.on('end', () => {
            const outBuf = Buffer.concat(resChunks);
            applyCors(req, res);
            res.writeHead(upRes.statusCode || 502, {
              'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
              'Content-Length': outBuf.length,
              'Cache-Control': 'no-store',
              'X-Request-Id': reqId
            });
            res.end(req.method === 'HEAD' ? undefined : outBuf);
          });
        });

        upReq.on('socket', (sock) => {
          sock.on('connect', () => { socketConnected = true; });
        });
        // IMPORTANT: Watch res.on('close') when response is NOT finished — NEVER req.on('close')!
        res.on('close', () => {
          if (!res.writableEnded) {
            try { upReq.destroy(); } catch {}
          }
        });
        upReq.on('timeout', () => {
          upReq.destroy();
          if (!res.headersSent) {
            sendJSON(req, res, 504, {
              error: '云端投屏请求超时',
              requestId: reqId,
              upstream: CLOUD_CONTROL_URL + p,
              elapsedMs: Date.now() - t0,
              socketConnected,
              headersReceived
            });
          }
        });
        upReq.on('error', (e) => {
          if (!res.headersSent) {
            const code = e.code || '';
            let label = '本地网关无法连接云端投屏服务';
            if (code === 'ECONNRESET' || /socket hang up/i.test(e.message || '')) {
              label = '云端投屏连接被重置';
            } else if (code === 'ETIMEDOUT') {
              label = '云端投屏请求超时';
            }
            sendJSON(req, res, 502, {
              error: label + ' (' + (code || e.message) + ')',
              errorCode: code || 'UPSTREAM_ERR',
              rawError: e.message || '',
              requestId: reqId,
              upstream: CLOUD_CONTROL_URL + p,
              elapsedMs: Date.now() - t0,
              socketConnected,
              headersReceived
            });
          }
        });
        if (bodyBuf.length > 0) upReq.write(bodyBuf);
        upReq.end();
        return;
      }

      if (p.startsWith('/api/')) {
        return sendJSON(req, res, 404, { error: '未知网关 API 路径' });
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        return serveStatic(req, res, p);
      }

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      if (!res.headersSent) {
        sendJSON(req, res, err.httpStatus || 500, { error: err.message || '网关内部错误' });
      }
    }
  });
}

if (require.main === module) {
  const srv = createGatewayServer();
  srv.listen(PORT, BIND_HOST, () => {
    console.log('[Pan Home Gateway] Listening on http://' + BIND_HOST + ':' + PORT);
    console.log('[Pan Home Gateway] Local LibreTV: ' + LOCAL_LIBRETV_URL + ' | RAM Cache Cap: ' + Math.round(MAX_RAM_CACHE_BYTES / 1048576) + ' MB');
  });
  process.on('SIGTERM', () => { srv.close(() => process.exit(0)); });
  process.on('SIGINT', () => { srv.close(() => process.exit(0)); });
}

module.exports = {
  createGatewayServer,
  parseAndRewriteHls,
  isLanPeer,
  isPublicHttpUrl,
  PREBUFFER_PROFILES
};
