#!/usr/bin/env node
/**
 * Home TV VOD Lite — Restricted Server-Side VOD API Adapter & Legacy iOS 12 Static Server
 * Zero external npm dependencies (Node.js built-ins only).
 *
 * Security design:
 * - Fail-closed password authentication with constant-time SHA-256 comparison & HMAC session cookie
 * - Strict server-side allowlist of approved VOD API destinations (client cannot supply arbitrary URLs)
 * - DNS-resolved SSRF guard blocking loopback, RFC1918, link-local, CGNAT & Alibaba Cloud metadata (100.100.100.200)
 * - Per-IP rate limiting on both authentication and API search/detail endpoints
 * - NO video proxy endpoint (iPad plays directly from authorized media origins; zero ECS video traffic)
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const dns = require('node:dns');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const APP_VERSION = '1.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_COOKIE = 'htv_vod_session';
const SESSION_TTL_SEC = 7 * 24 * 3600;
const UPSTREAM_TIMEOUT_MS = 10000;
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024; // 2 MB
const CACHE_TTL_MS = 60 * 1000;
const CACHE_MAX = 120;

// Load local .env if present (without overriding existing process.env)
function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(__dirname, '.env'));

const PORT = Math.max(1, Math.min(65535, parseInt(process.env.PORT || '8089', 10) || 8089));
const HOST = process.env.HOST || '0.0.0.0';
const VOD_PASSWORD = String(process.env.VOD_PASSWORD || process.env.PASSWORD || '');
const SESSION_SECRET = String(
  process.env.SESSION_SECRET ||
  (VOD_PASSWORD ? crypto.createHash('sha256').update('htv-vod-lite:' + VOD_PASSWORD).digest('hex') : crypto.randomBytes(32).toString('hex'))
);
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// Approved outbound VOD sources (server-side allowlist ONLY)
function loadApprovedSources() {
  const fallback = [
    {
      key: 'hongniu',
      name: '红牛资源',
      url: 'https://www.hongniuzy2.com/api.php/provide/vod'
    }
  ];
  if (!process.env.VOD_SOURCES_JSON) return fallback;
  try {
    const parsed = JSON.parse(process.env.VOD_SOURCES_JSON);
    if (!Array.isArray(parsed) || !parsed.length) return fallback;
    const clean = parsed
      .filter((s) => s && typeof s.key === 'string' && typeof s.name === 'string' && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
      .map((s) => ({
        key: s.key.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'src',
        name: s.name.trim().slice(0, 40),
        url: s.url.trim().replace(/\/+$/, '')
      }));
    return clean.length ? clean : fallback;
  } catch {
    return fallback;
  }
}

const APPROVED_SOURCES = loadApprovedSources();

// ---------------- Security Helpers ----------------

function isPasswordConfigured() {
  return VOD_PASSWORD.length >= 6;
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest();
}

function verifyPassword(input) {
  if (!isPasswordConfigured()) return false;
  return crypto.timingSafeEqual(sha256(input), sha256(VOD_PASSWORD));
}

function signSession() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = exp + '.' + nonce;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return payload + '.' + sig;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(expStr + '.' + nonce).digest('hex');
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'));
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthenticated(req) {
  if (!isPasswordConfigured()) return false;
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[SESSION_COOKIE]);
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// Rate limit buckets (in-memory, bounded)
const authLimiter = new Map();
const apiLimiter = new Map();

function checkRateLimit(bucket, ip, maxCount, windowMs) {
  const now = Date.now();
  if (bucket.size > 2000) bucket.clear();
  let rec = bucket.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
    bucket.set(ip, rec);
  }
  rec.count++;
  return rec.count <= maxCount;
}

function isPrivateOrBlockedIp(ip) {
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT + Alibaba Cloud metadata 100.100.100.200
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (v === 6) {
    const low = ip.toLowerCase();
    if (low === '::' || low === '::1') return true;
    if (low.startsWith('fc') || low.startsWith('fd')) return true; // ULA
    if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) return true; // link-local
    return false;
  }
  return true;
}

function assertSafeUpstreamUrl(rawUrl) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(rawUrl);
    } catch {
      return reject(new Error('Invalid upstream URL'));
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return reject(new Error('Unsupported upstream protocol'));
    }
    if (u.hostname === 'localhost' || u.hostname.endsWith('.local') || u.hostname.endsWith('.internal')) {
      return reject(new Error('Blocked internal hostname'));
    }
    if (net.isIP(u.hostname)) {
      if (isPrivateOrBlockedIp(u.hostname)) return reject(new Error('Blocked private IP'));
      return resolve(u);
    }
    dns.lookup(u.hostname, { all: true }, (err, addresses) => {
      if (err || !addresses || !addresses.length) {
        return reject(new Error('DNS resolution failed'));
      }
      for (const addr of addresses) {
        if (isPrivateOrBlockedIp(addr.address)) {
          return reject(new Error('Upstream resolved to blocked IP'));
        }
      }
      resolve(u);
    });
  });
}

function fetchUpstreamJSON(targetUrl, redirectsLeft) {
  const left = typeof redirectsLeft === 'number' ? redirectsLeft : 2;
  return assertSafeUpstreamUrl(targetUrl).then((u) => new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; HomeTV-VOD-Lite/1.0)',
        'Accept': 'application/json,text/plain,*/*'
      },
      timeout: UPSTREAM_TIMEOUT_MS
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && left > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, u).toString();
        return resolve(fetchUpstreamJSON(nextUrl, left - 1));
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error('Upstream HTTP ' + res.statusCode));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_UPSTREAM_BYTES) {
          req.destroy();
          reject(new Error('Upstream response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(text));
        } catch {
          reject(new Error('Upstream returned invalid JSON'));
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Upstream request timed out'));
    });
    req.on('error', (err) => reject(err));
  }));
}

// ---------------- Short LRU Cache ----------------
const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.exp) {
    cache.delete(key);
    return null;
  }
  return hit.val;
}

function cacheSet(key, val) {
  if (cache.size >= CACHE_MAX) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
  cache.set(key, { val, exp: Date.now() + CACHE_TTL_MS });
}

// ---------------- Apple CMS Response Normalization ----------------

function cleanText(s, maxLen) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen || 600);
}

function safeMediaUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : '';
}

function classifyMediaUrl(url) {
  if (/\.m3u8(\?|$)/i.test(url)) return { format: 'hls', nativeCompatible: true };
  if (/\.mp4(\?|$)/i.test(url)) return { format: 'mp4', nativeCompatible: true };
  return { format: 'web', nativeCompatible: false };
}

function parsePlaySources(playFromRaw, playUrlRaw) {
  const fromNames = String(playFromRaw || '').split('$$$');
  const urlGroups = String(playUrlRaw || '').split('$$$');
  const sources = [];

  for (let i = 0; i < urlGroups.length; i++) {
    const groupStr = urlGroups[i] || '';
    const sourceName = (fromNames[i] || ('线路 ' + (i + 1))).trim();
    const parts = groupStr.split('#');
    const episodes = [];
    let nativeCount = 0;
    let format = 'web';

    for (let j = 0; j < parts.length; j++) {
      const part = parts[j].trim();
      if (!part) continue;
      const pos = part.indexOf('$');
      const epName = pos >= 0 ? part.slice(0, pos).trim() : ('第 ' + (j + 1) + ' 集');
      const epUrl = safeMediaUrl(pos >= 0 ? part.slice(pos + 1) : part);
      if (!epUrl) continue;
      const cls = classifyMediaUrl(epUrl);
      if (cls.nativeCompatible) {
        nativeCount++;
        format = cls.format;
      }
      episodes.push({
        name: epName.slice(0, 48),
        url: epUrl,
        format: cls.format,
        nativeCompatible: cls.nativeCompatible
      });
    }

    if (episodes.length) {
      sources.push({
        name: sourceName,
        format: nativeCount > 0 ? format : 'web',
        nativeCompatible: nativeCount > 0,
        episodes
      });
    }
  }

  // Prioritize native Safari HLS/MP4 sources (e.g. hnm3u8) ahead of web embed pages (e.g. hnyun)
  sources.sort((a, b) => Number(b.nativeCompatible) - Number(a.nativeCompatible));
  return sources;
}

function findSource(sourceKey) {
  if (!sourceKey) return APPROVED_SOURCES[0];
  return APPROVED_SOURCES.find((s) => s.key === sourceKey || s.name === sourceKey) || null;
}

// ---------------- HTTP Helpers ----------------

function applyHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const origin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : '';
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}

function sendJSON(req, res, statusCode, data) {
  applyHeaders(req, res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 16384) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== path.join(PUBLIC_DIR, 'index.html')) {
    applyHeaders(req, res);
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(full, (err, buf) => {
    if (err) {
      applyHeaders(req, res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    applyHeaders(req, res);
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(buf);
  });
}

// ---------------- Route Handler ----------------

async function handleRequest(req, res) {
  const ip = clientIp(req);
  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = reqUrl.pathname;

  if (req.method === 'OPTIONS') {
    applyHeaders(req, res);
    res.writeHead(204);
    res.end();
    return;
  }

  // Health / Status (public, never leaks upstream URLs or secrets)
  if (pathname === '/api/status' && req.method === 'GET') {
    return sendJSON(req, res, 200, {
      app: 'home-tv-vod-lite',
      version: APP_VERSION,
      passwordRequired: isPasswordConfigured(),
      configured: isPasswordConfigured(),
      verified: isAuthenticated(req),
      directPlaybackOnly: true,
      defaultSources: APPROVED_SOURCES.map((s) => ({ key: s.key, name: s.name }))
    });
  }

  // Authentication
  if (pathname === '/api/auth') {
    if (req.method === 'GET') {
      return sendJSON(req, res, 200, { success: true, verified: isAuthenticated(req) });
    }
    if (req.method === 'DELETE') {
      res.setHeader('Set-Cookie', SESSION_COOKIE + '=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
      return sendJSON(req, res, 200, { success: true });
    }
    if (req.method === 'POST') {
      if (!isPasswordConfigured()) {
        return sendJSON(req, res, 503, { success: false, error: '服务端未配置 VOD_PASSWORD（至少 6 位），已拒绝开放访问' });
      }
      if (!checkRateLimit(authLimiter, ip, 10, 10 * 60 * 1000)) {
        return sendJSON(req, res, 429, { success: false, error: '密码尝试次数过多，请 10 分钟后再试' });
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        return sendJSON(req, res, 400, { success: false, error: '请求格式错误' });
      }
      if (!verifyPassword(body.password || '')) {
        return sendJSON(req, res, 401, { success: false, error: '访问密码错误' });
      }
      authLimiter.delete(ip);
      const token = signSession();
      const secureFlag = process.env.COOKIE_SECURE === 'true' ||
        (process.env.COOKIE_SECURE !== 'false' && req.headers['x-forwarded-proto'] === 'https');
      res.setHeader(
        'Set-Cookie',
        SESSION_COOKIE + '=' + encodeURIComponent(token) +
        '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + SESSION_TTL_SEC +
        (secureFlag ? '; Secure' : '')
      );
      return sendJSON(req, res, 200, { success: true, verified: true });
    }
  }

  // Protected API Guard
  if (pathname.startsWith('/api/')) {
    if (!isPasswordConfigured()) {
      return sendJSON(req, res, 503, { error: '服务端未配置 VOD_PASSWORD' });
    }
    if (!isAuthenticated(req)) {
      return sendJSON(req, res, 401, { error: '请先输入访问密码登录' });
    }
    if (!checkRateLimit(apiLimiter, ip, 60, 60 * 1000)) {
      return sendJSON(req, res, 429, { error: '请求过于频繁，请稍后再试' });
    }
  }

  // Search: supports GET /api/search?wd=...&pg=1&source=hongniu AND POST /api/search
  if (pathname === '/api/search' && (req.method === 'GET' || req.method === 'POST')) {
    let wd = '';
    let pg = 1;
    let sourceKey = '';
    if (req.method === 'GET') {
      wd = String(reqUrl.searchParams.get('wd') || '').trim();
      pg = parseInt(reqUrl.searchParams.get('pg') || '1', 10) || 1;
      sourceKey = String(reqUrl.searchParams.get('source') || '').trim();
    } else {
      try {
        const body = await readJsonBody(req);
        wd = String(body.wd || '').trim();
        pg = parseInt(body.pg || '1', 10) || 1;
        sourceKey = String(body.source || (Array.isArray(body.sources) && body.sources[0] && body.sources[0].key) || '').trim();
      } catch {
        return sendJSON(req, res, 400, { error: '请求格式错误' });
      }
    }

    if (!wd || wd.length > 80) {
      return sendJSON(req, res, 400, { error: '请输入 1–80 字以内的片名关键词' });
    }
    pg = Math.max(1, Math.min(20, pg));

    const src = findSource(sourceKey);
    if (!src) {
      return sendJSON(req, res, 400, { error: '不支持未授权的点播源' });
    }

    const cacheKey = 'search:' + src.key + ':' + pg + ':' + wd;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJSON(req, res, 200, cached);

    try {
      const apiUrl = src.url + '?ac=videolist&wd=' + encodeURIComponent(wd) + '&pg=' + pg;
      const upstream = await fetchUpstreamJSON(apiUrl);
      const rawList = Array.isArray(upstream.list) ? upstream.list : [];
      const list = rawList.map((item) => {
        const parsedSources = parsePlaySources(item.vod_play_from, item.vod_play_url);
        const hasNative = parsedSources.some((s) => s.nativeCompatible);
        return {
          vodId: String(item.vod_id || ''),
          name: cleanText(item.vod_name, 120),
          typeName: cleanText(item.type_name || item.vod_class, 40),
          year: cleanText(item.vod_year, 16),
          area: cleanText(item.vod_area, 30),
          remarks: cleanText(item.vod_remarks, 60),
          pic: safeMediaUrl(item.vod_pic),
          sourceKey: src.key,
          sourceName: src.name,
          hasNativeStream: hasNative
        };
      });
      const payload = {
        page: Number(upstream.page) || pg,
        pagecount: Number(upstream.pagecount) || 1,
        total: Number(upstream.total) || list.length,
        source: { key: src.key, name: src.name },
        list
      };
      cacheSet(cacheKey, payload);
      return sendJSON(req, res, 200, payload);
    } catch (err) {
      return sendJSON(req, res, 502, { error: '查询点播源失败：' + err.message });
    }
  }

  // Detail: GET /api/detail?id=<vodId>&source=<key>
  if (pathname === '/api/detail' && req.method === 'GET') {
    const id = String(reqUrl.searchParams.get('id') || '').trim();
    const rawSource = String(reqUrl.searchParams.get('source') || '').trim();
    let sourceKey = rawSource;
    if (rawSource.startsWith('{')) {
      try { sourceKey = JSON.parse(rawSource).key || ''; } catch { sourceKey = ''; }
    }
    if (!id || !/^[0-9A-Za-z_-]{1,32}$/.test(id)) {
      return sendJSON(req, res, 400, { error: '无效的影片 ID' });
    }
    const src = findSource(sourceKey);
    if (!src) {
      return sendJSON(req, res, 400, { error: '不支持未授权的点播源' });
    }

    const cacheKey = 'detail:' + src.key + ':' + id;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJSON(req, res, 200, cached);

    try {
      const apiUrl = src.url + '?ac=videolist&ids=' + encodeURIComponent(id);
      const upstream = await fetchUpstreamJSON(apiUrl);
      const item = Array.isArray(upstream.list) ? upstream.list[0] : null;
      if (!item) {
        return sendJSON(req, res, 404, { error: '未找到该影片详情' });
      }
      const playSources = parsePlaySources(item.vod_play_from, item.vod_play_url);
      const bestNative = playSources.find((s) => s.nativeCompatible) || playSources[0] || { episodes: [] };

      const payload = {
        vodId: String(item.vod_id || id),
        videoInfo: {
          title: cleanText(item.vod_name, 120),
          cover: safeMediaUrl(item.vod_pic),
          desc: cleanText(item.vod_content || item.vod_blurb, 800),
          typeName: cleanText(item.type_name || item.vod_class, 40),
          year: cleanText(item.vod_year, 16),
          area: cleanText(item.vod_area, 30),
          director: cleanText(item.vod_director, 80),
          actor: cleanText(item.vod_actor, 160),
          remarks: cleanText(item.vod_remarks, 60),
          sourceKey: src.key,
          sourceName: src.name
        },
        playSources,
        // Backward-compatible flat episodes array for LibreTVAdapter consumers (native direct stream first!)
        episodes: bestNative.episodes.map((ep) => ep.name + '$' + ep.url)
      };
      cacheSet(cacheKey, payload);
      return sendJSON(req, res, 200, payload);
    } catch (err) {
      return sendJSON(req, res, 502, { error: '获取影片详情失败：' + err.message });
    }
  }

  // Reject any unknown /api/* route (including any attempted proxy abuse)
  if (pathname.startsWith('/api/')) {
    return sendJSON(req, res, 404, { error: 'API 端点不存在' });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, pathname);
  }

  applyHeaders(req, res);
  res.writeHead(405);
  res.end('Method Not Allowed');
}

function createServer() {
  return http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJSON(req, res, 500, { error: '服务内部错误' });
      }
    });
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log('Home TV VOD Lite v' + APP_VERSION + ' listening on http://' + HOST + ':' + PORT);
    console.log('Approved sources:', APPROVED_SOURCES.map((s) => s.key + '(' + s.name + ')').join(', '));
    console.log('Password configured:', isPasswordConfigured() ? 'YES' : 'NO (protected endpoints fail-closed until VOD_PASSWORD is set)');
  });
}

module.exports = {
  createServer,
  isPrivateOrBlockedIp,
  assertSafeUpstreamUrl,
  parsePlaySources,
  verifyPassword,
  signSession,
  verifySessionToken
};
