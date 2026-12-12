#!/usr/bin/env node
/**
 * Home TV — Same-Origin LibreTV v2.24.3 Backend Adapter (/api/vod/*)
 * Zero external npm dependencies (Node.js built-ins only).
 *
 * Architecture:
 *   Home TV ES5 frontend (iPad mini 2 / iOS 12.5.8)
 *     -> Same-origin /api/vod/* adapter (this server)
 *     -> Persistent authenticated HTTP session (ltv_session cookie) to LibreTV v2.24.3
 *     -> Direct playback from authorized origin CDN (.m3u8 / .mp4) — ZERO video proxying
 *
 * Verified LibreTV v2.24.3 API routes used upstream:
 *   - POST /api/auth       (JSON { password }, returns Set-Cookie: ltv_session)
 *   - GET  /api/auth       (verifies session -> { success: true, verified: true })
 *   - GET  /api/status     (returns version, verified, defaultSources: SourceConfig[])
 *   - GET  /api/hot-list   (?id=douban_movie_weekly | douban_tv_chinese | ...)
 *   - POST /api/search     (JSON { wd, sources: SourceConfig[], filterAdult: true })
 *   - GET  /api/detail     (?id=<vodId>&source=<URL-encoded JSON SourceConfig>)
 *   - GET  /api/proxy      (used ONLY behind image-only /api/vod/poster allowlist)
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const ROOT_DIR = __dirname;
const PORT = Math.max(1, Math.min(65535, parseInt(process.env.PORT || '8091', 10) || 8091));
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
const UPSTREAM_TIMEOUT_MS = 15000;
const MAX_POSTER_BYTES = 512 * 1024; // 512 KB cap for poster thumbnails only
const SESSION_COOKIE_NAME = 'htv_vod_session';
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 1 year remembered login

// Load optional server-side secrets from protected local .env (never served or committed)
function loadLocalEnv() {
  const candidates = [
    path.join(ROOT_DIR, '.env'),
    path.join(ROOT_DIR, 'vod-lite', '.env')
  ];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && !(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable local env
    }
  }
}

loadLocalEnv();

const LIBRETV_UPSTREAM = String(process.env.LIBRETV_BASE_URL || 'http://8.145.55.35:8080').replace(/\/+$/, '');
const UPSTREAM_URL = new URL(LIBRETV_UPSTREAM);
const CONFIGURED_PASSWORD = String(process.env.LIBRETV_PASSWORD || '');
// Server-side opt-in auto-auth for personal TV box (keeps password strictly on server, NEVER in frontend JS or Git)
const AUTO_LOGIN_TRUSTED = String(process.env.AUTO_LOGIN_TRUSTED_NETWORK || '').toLowerCase() === 'true' && !!CONFIGURED_PASSWORD;
const SESSION_SECRET = crypto
  .createHash('sha256')
  .update('home-tv-vod-bridge:' + (process.env.SESSION_SECRET || CONFIGURED_PASSWORD || crypto.randomBytes(24).toString('hex')))
  .digest();

// Verified LibreTV v2.24.3 hot-list IDs (src/lib/douban-weekly.ts)
const HOT_LISTS = [
  { id: 'douban_movie_weekly', label: '一周口碑电影' },
  { id: 'douban_tv_chinese', label: '华语剧集' },
  { id: 'douban_tv_global', label: '全球剧集' },
  { id: 'douban_show_chinese', label: '国内综艺' },
  { id: 'douban_show_global', label: '国外综艺' },
  { id: 'baidu_teleplay', label: '百度热播剧' }
];
const HOT_LIST_ID_SET = new Set(HOT_LISTS.map((x) => x.id));

// Strictly approved poster image hosts (Douban, 60s mirror, Baidu teleplay, and 4 verified VOD sources)
const APPROVED_POSTER_HOSTS = [
  /\.doubanio\.com$/i,
  /^doubanio\.viki\.moe$/i,
  /\.bdstatic\.com$/i,
  /^hongniuzyimage\.com$/i,
  /\.hongniuzyimage\.com$/i,
  /^mdzypic\.com$/i,
  /\.mdzypic\.com$/i,
  /^guangsuimage\.com$/i,
  /\.guangsuimage\.com$/i,
  /^bdzyimg\d*\.com$/i,
  /\.bdzyimg\d*\.com$/i
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.m3u': 'audio/x-mpegurl; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

// Block serving sensitive local/dev files
const BLOCKED_PREFIXES = ['.env', '.git', '.dev', 'vod-lite/.env', 'tests/', 'home-tv-bridge.js'];

// Simple per-IP login rate limit (10 attempts per 10 min)
const loginAttempts = new Map();
function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 10;
}
function clearLoginRateLimit(ip) {
  loginAttempts.delete(ip);
}

function isApprovedPosterHost(hostname) {
  return APPROVED_POSTER_HOSTS.some((re) => re.test(String(hostname || '')));
}

function isHotListId(id) {
  return HOT_LIST_ID_SET.has(String(id || ''));
}

function sha256Buf(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest();
}

function safePasswordMatch(input, expected) {
  if (!expected) return false;
  return crypto.timingSafeEqual(sha256Buf(input), sha256Buf(expected));
}

function signBrowserSession() {
  const exp = String(Date.now() + SESSION_TTL_MS);
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(exp).digest('hex');
  return exp + '.' + sig;
}

function verifyBrowserSession(cookieHeader) {
  const raw = String(cookieHeader || '');
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k !== SESSION_COOKIE_NAME) continue;
    const dot = v.indexOf('.');
    if (dot <= 0) return false;
    const expStr = v.slice(0, dot);
    const sigHex = v.slice(dot + 1);
    const exp = parseInt(expStr, 10);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(expStr).digest('hex');
    if (sigHex.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sigHex, 'utf8'), Buffer.from(expected, 'utf8'));
  }
  return false;
}

function sendJSON(res, status, obj, extraHeaders) {
  const headers = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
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
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('请求体不是有效 JSON'), { httpStatus: 400 }));
      }
    });
    req.on('error', (err) => reject(Object.assign(err, { httpStatus: 400 })));
  });
}

// =====================================================================
// Persistent Server-Side HTTP Session to LibreTV v2.24.3
// =====================================================================
const upstreamState = {
  cookie: '',
  verified: false,
  version: '',
  passwordRequired: true,
  defaultSources: [],
  lastVerifiedAt: 0,
  lastAuthError: '',
  loginPromise: null
};

function upstreamRequest(method, targetPath, bodyObj, opts) {
  const options = opts || {};
  const lib = UPSTREAM_URL.protocol === 'https:' ? https : http;
  const payload = bodyObj !== undefined && bodyObj !== null ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;

  return new Promise((resolve, reject) => {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (iPad; CPU OS 12_5_8 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      'Accept': options.binary ? 'image/*,*/*' : 'application/json'
    };
    if (options.useCookie !== false && upstreamState.cookie) {
      headers['Cookie'] = upstreamState.cookie;
    }
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }

    const req = lib.request({
      hostname: UPSTREAM_URL.hostname,
      port: UPSTREAM_URL.port || (UPSTREAM_URL.protocol === 'https:' ? 443 : 80),
      path: targetPath,
      method,
      headers,
      timeout: options.timeoutMs || UPSTREAM_TIMEOUT_MS
    }, (upRes) => {
      const chunks = [];
      let bytes = 0;
      const limit = options.maxBytes || (2 * 1024 * 1024);

      if (options.requireImage && upRes.statusCode === 200) {
        const ct = String(upRes.headers['content-type'] || '');
        if (!ct.toLowerCase().startsWith('image/')) {
          upRes.resume();
          return resolve({
            status: 403,
            headers: upRes.headers,
            json: { error: '仅允许转发海报图片，禁止视频代理' },
            buffer: Buffer.alloc(0)
          });
        }
      }

      upRes.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > limit) {
          req.destroy();
          reject(Object.assign(new Error('上游响应超出大小限制'), { httpStatus: 413 }));
          return;
        }
        chunks.push(chunk);
      });

      upRes.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        if (!options.binary) {
          try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
        }
        resolve({
          status: upRes.statusCode || 502,
          headers: upRes.headers,
          buffer: buf,
          json
        });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(Object.assign(new Error('连接 LibreTV 上游超时'), { httpStatus: 504 }));
    });
    req.on('error', (err) => {
      reject(Object.assign(new Error('无法连接 LibreTV 上游：' + err.message), { httpStatus: 502 }));
    });

    if (payload) req.write(payload);
    req.end();
  });
}

function extractSessionCookie(setCookieHeader) {
  if (!Array.isArray(setCookieHeader) || !setCookieHeader.length) return '';
  return setCookieHeader
    .map((line) => String(line).split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function sanitizeSources(rawSources) {
  if (!Array.isArray(rawSources)) return [];
  return rawSources
    .filter((s) => s && typeof s.key === 'string' && typeof s.name === 'string' && /^https?:\/\//i.test(String(s.url || '')))
    .map((s) => {
      const cfg = {
        key: s.key,
        name: s.name,
        url: s.url,
        isAdult: !!s.isAdult
      };
      if (typeof s.detail === 'string' && /^https?:\/\//i.test(s.detail)) {
        cfg.detail = s.detail;
      }
      return cfg;
    });
}

async function authenticateUpstream(passwordOverride) {
  const pw = passwordOverride !== undefined ? String(passwordOverride) : CONFIGURED_PASSWORD;
  if (!pw) {
    upstreamState.verified = false;
    upstreamState.lastAuthError = '服务端未配置 LIBRETV_PASSWORD，请先登录';
    return { ok: false, status: 401, error: upstreamState.lastAuthError };
  }

  // 1. POST /api/auth with JSON { password }
  const loginRes = await upstreamRequest('POST', '/api/auth', { password: pw }, { useCookie: false });
  if (loginRes.status === 503) {
    upstreamState.verified = false;
    upstreamState.lastAuthError = (loginRes.json && loginRes.json.error) || 'LibreTV 服务端未配置 PASSWORD';
    return { ok: false, status: 503, error: upstreamState.lastAuthError };
  }
  if (loginRes.status === 429) {
    upstreamState.verified = false;
    upstreamState.lastAuthError = (loginRes.json && loginRes.json.error) || 'LibreTV 登录尝试过多，请稍后重试';
    return { ok: false, status: 429, error: upstreamState.lastAuthError };
  }
  if (loginRes.status !== 200 || !loginRes.json || !loginRes.json.success) {
    upstreamState.verified = false;
    upstreamState.lastAuthError = (loginRes.json && loginRes.json.error) || ('LibreTV 认证失败 (HTTP ' + loginRes.status + ')');
    return { ok: false, status: loginRes.status === 401 ? 401 : 502, error: upstreamState.lastAuthError };
  }

  const cookieStr = extractSessionCookie(loginRes.headers['set-cookie']);
  if (!cookieStr) {
    upstreamState.verified = false;
    upstreamState.lastAuthError = 'LibreTV 未返回会话 Cookie';
    return { ok: false, status: 502, error: upstreamState.lastAuthError };
  }
  upstreamState.cookie = cookieStr;

  // 2. Verify session explicitly via GET /api/auth
  const verifyRes = await upstreamRequest('GET', '/api/auth', null, { useCookie: true });
  if (verifyRes.status !== 200 || !verifyRes.json || verifyRes.json.verified !== true) {
    upstreamState.cookie = '';
    upstreamState.verified = false;
    upstreamState.lastAuthError = '会话校验失败 (GET /api/auth 未返回 verified: true)';
    return { ok: false, status: 401, error: upstreamState.lastAuthError };
  }

  // 3. Refresh status & verified defaultSources via GET /api/status
  const statusRes = await upstreamRequest('GET', '/api/status', null, { useCookie: true });
  if (statusRes.status === 200 && statusRes.json) {
    upstreamState.version = String(statusRes.json.version || '');
    upstreamState.passwordRequired = statusRes.json.passwordRequired !== false;
    upstreamState.defaultSources = sanitizeSources(statusRes.json.defaultSources);
  }

  upstreamState.verified = true;
  upstreamState.lastVerifiedAt = Date.now();
  upstreamState.lastAuthError = '';
  return { ok: true, status: 200 };
}

async function ensureUpstreamSession(forceReauth) {
  if (!forceReauth && upstreamState.cookie && upstreamState.verified && (Date.now() - upstreamState.lastVerifiedAt < 5 * 60 * 1000)) {
    return { ok: true, status: 200 };
  }

  // Deduplicate concurrent upstream authentication attempts
  if (upstreamState.loginPromise) {
    return upstreamState.loginPromise;
  }

  upstreamState.loginPromise = (async () => {
    try {
      // If we already have a cookie, verify it via GET /api/auth before logging in again
      if (!forceReauth && upstreamState.cookie) {
        const check = await upstreamRequest('GET', '/api/auth', null, { useCookie: true });
        if (check.status === 200 && check.json && check.json.verified === true) {
          upstreamState.verified = true;
          upstreamState.lastVerifiedAt = Date.now();
          if (!upstreamState.defaultSources.length) {
            const st = await upstreamRequest('GET', '/api/status', null, { useCookie: true });
            if (st.status === 200 && st.json) {
              upstreamState.version = String(st.json.version || '');
              upstreamState.defaultSources = sanitizeSources(st.json.defaultSources);
            }
          }
          return { ok: true, status: 200 };
        }
        upstreamState.cookie = '';
        upstreamState.verified = false;
      }

      if (CONFIGURED_PASSWORD) {
        return await authenticateUpstream(CONFIGURED_PASSWORD);
      }

      return { ok: false, status: 401, error: 'LibreTV 上游尚未登录' };
    } finally {
      upstreamState.loginPromise = null;
    }
  })();

  return upstreamState.loginPromise;
}

async function authedUpstreamRequest(method, targetPath, bodyObj, opts) {
  const ready = await ensureUpstreamSession(false);
  if (!ready.ok) {
    return { status: ready.status, json: { error: ready.error }, headers: {}, buffer: Buffer.alloc(0) };
  }

  let res = await upstreamRequest(method, targetPath, bodyObj, Object.assign({}, opts, { useCookie: true }));
  // Re-authenticate once if LibreTV rotated/expired ltv_session
  if (res.status === 401 && CONFIGURED_PASSWORD) {
    const retryReady = await ensureUpstreamSession(true);
    if (retryReady.ok) {
      res = await upstreamRequest(method, targetPath, bodyObj, Object.assign({}, opts, { useCookie: true }));
    }
  }
  return res;
}

// =====================================================================
// Static File Server
// =====================================================================
function serveStatic(res, pathname) {
  let rel = '';
  try {
    rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  if (BLOCKED_PREFIXES.some((p) => rel === p || rel.startsWith(p) || rel.includes('/.env') || rel.includes('..'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  const full = path.resolve(ROOT_DIR, rel);
  if (!full.startsWith(ROOT_DIR + path.sep) && full !== path.join(ROOT_DIR, 'index.html')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    const isCode = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isCode ? 'no-cache' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(buf);
  });
}

function browserCookieString(req, token, maxAgeSeconds) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https';
  return SESSION_COOKIE_NAME + '=' + token +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAgeSeconds +
    (isHttps ? '; Secure' : '');
}

function isBrowserAuthorized(req) {
  return AUTO_LOGIN_TRUSTED || verifyBrowserSession(req.headers.cookie);
}

// =====================================================================
// /api/vod/* Route Handlers
// =====================================================================
async function handleVodStatus(req, res) {
  const browserVerified = isBrowserAuthorized(req);

  // Refresh public /api/status metadata (and verify persistent upstream session if authorized)
  try {
    if (browserVerified && CONFIGURED_PASSWORD && !upstreamState.verified) {
      await ensureUpstreamSession(false);
    }
    const stRes = await upstreamRequest('GET', '/api/status', null, { useCookie: true });
    if (stRes.status === 200 && stRes.json) {
      upstreamState.version = String(stRes.json.version || upstreamState.version || '2.24.3');
      upstreamState.passwordRequired = stRes.json.passwordRequired !== false;
      upstreamState.verified = !!stRes.json.verified;
      upstreamState.defaultSources = sanitizeSources(stRes.json.defaultSources);
    }
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, {
      error: err.message,
      reachable: false,
      verified: false
    });
  }

  return sendJSON(res, 200, {
    app: 'home-tv-vod-bridge',
    version: upstreamState.version || '2.24.3',
    passwordRequired: !AUTO_LOGIN_TRUSTED,
    verified: browserVerified && upstreamState.verified,
    browserVerified,
    upstreamVerified: upstreamState.verified,
    defaultSources: upstreamState.defaultSources,
    hotLists: HOT_LISTS
  });
}

async function handleVodAuth(req, res) {
  if (req.method === 'GET') {
    const browserVerified = isBrowserAuthorized(req);
    if (browserVerified && upstreamState.cookie) {
      await ensureUpstreamSession(false);
    }
    return sendJSON(res, 200, {
      success: true,
      verified: browserVerified && upstreamState.verified,
      upstreamVerified: upstreamState.verified
    });
  }

  if (req.method === 'DELETE') {
    return sendJSON(res, 200, { success: true }, {
      'Set-Cookie': browserCookieString(req, '', 0)
    });
  }

  if (req.method !== 'POST') {
    return sendJSON(res, 405, { error: 'Method Not Allowed' });
  }

  const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'local';
  if (!checkLoginRateLimit(clientIp)) {
    return sendJSON(res, 429, { success: false, error: '尝试次数过多，请 10 分钟后再试' });
  }

  let body;
  try {
    body = await readJsonBody(req, 4096);
  } catch (err) {
    return sendJSON(res, err.httpStatus || 400, { success: false, error: err.message });
  }

  const password = String((body && body.password) || '');
  if (!password) {
    return sendJSON(res, 400, { success: false, error: '请输入访问密码' });
  }

  try {
    if (CONFIGURED_PASSWORD) {
      if (!safePasswordMatch(password, CONFIGURED_PASSWORD)) {
        return sendJSON(res, 401, { success: false, error: '密码错误' });
      }
      const up = await ensureUpstreamSession(false);
      if (!up.ok) {
        return sendJSON(res, up.status || 502, { success: false, error: up.error });
      }
    } else {
      const up = await authenticateUpstream(password);
      if (!up.ok) {
        return sendJSON(res, up.status || 401, { success: false, error: up.error });
      }
    }

    clearLoginRateLimit(clientIp);
    const token = signBrowserSession();
    return sendJSON(res, 200, {
      success: true,
      verified: true,
      upstreamVerified: true,
      version: upstreamState.version,
      defaultSources: upstreamState.defaultSources
    }, {
      'Set-Cookie': browserCookieString(req, token, Math.floor(SESSION_TTL_MS / 1000))
    });
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, { success: false, error: err.message });
  }
}

async function handleVodTrending(req, res, reqUrl) {
  if (!isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未登录，请先输入访问密码' });
  }
  const id = (reqUrl.searchParams.get('id') || 'douban_movie_weekly').trim();
  if (!isHotListId(id)) {
    return sendJSON(res, 400, { error: '未知榜单: ' + id.slice(0, 30) });
  }

  try {
    const upRes = await authedUpstreamRequest('GET', '/api/hot-list?id=' + encodeURIComponent(id), null);
    if (upRes.status !== 200) {
      return sendJSON(res, upRes.status, {
        error: (upRes.json && upRes.json.error) || ('榜单接口返回 HTTP ' + upRes.status),
        httpStatus: upRes.status
      });
    }
    const items = Array.isArray(upRes.json && upRes.json.items) ? upRes.json.items : [];
    const normalized = items
      .filter((x) => x && x.title && x.cover)
      .map((x) => ({
        id: String(x.id || ''),
        title: String(x.title || ''),
        cover: String(x.cover || ''),
        rating: x.rating !== undefined && x.rating !== null ? String(x.rating) : '',
        isTv: !!x.isTv
      }));
    return sendJSON(res, 200, { id, count: normalized.length, items: normalized });
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, { error: err.message });
  }
}

async function handleVodSearch(req, res) {
  if (req.method !== 'POST') {
    return sendJSON(res, 405, { error: 'Method Not Allowed' });
  }
  if (!isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未登录，请先输入访问密码' });
  }

  let body;
  try {
    body = await readJsonBody(req, 16384);
  } catch (err) {
    return sendJSON(res, err.httpStatus || 400, { error: err.message });
  }

  const wd = String((body && body.wd) || '').trim();
  if (!wd || wd.length > 100) {
    return sendJSON(res, 400, { error: '搜索关键词无效' });
  }

  try {
    // Ensure we have verified defaultSources from LibreTV /api/status (never trust client-supplied URLs)
    const ready = await ensureUpstreamSession(false);
    if (!ready.ok) {
      return sendJSON(res, ready.status || 401, { error: ready.error });
    }
    if (!upstreamState.defaultSources.length) {
      return sendJSON(res, 503, { error: 'LibreTV 未配置可用点播源' });
    }

    // Filter to requested sourceKey if supplied (and not 'all'), otherwise search ALL verified defaultSources
    const requestedKey = typeof body.sourceKey === 'string' ? body.sourceKey.trim() : '';
    const sources = (requestedKey && requestedKey !== 'all')
      ? upstreamState.defaultSources.filter((s) => s.key === requestedKey)
      : upstreamState.defaultSources;
    if (!sources.length) {
      return sendJSON(res, 400, { error: '未找到已授权的点播源: ' + requestedKey });
    }

    const upRes = await authedUpstreamRequest('POST', '/api/search', {
      wd,
      sources,
      filterAdult: true
    });
    if (upRes.status !== 200) {
      return sendJSON(res, upRes.status, {
        error: (upRes.json && upRes.json.error) || ('搜索接口返回 HTTP ' + upRes.status)
      });
    }
    const payload = upRes.json || { list: [], failures: [] };
    return sendJSON(res, 200, {
      list: Array.isArray(payload.list) ? payload.list : [],
      failures: Array.isArray(payload.failures) ? payload.failures : [],
      searchedSources: sources.map((s) => ({ key: s.key, name: s.name }))
    });
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, { error: err.message });
  }
}

async function handleVodDetail(req, res, reqUrl) {
  if (!isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未登录，请先输入访问密码' });
  }
  const vodId = (reqUrl.searchParams.get('id') || '').trim();
  const sourceKey = (reqUrl.searchParams.get('sourceKey') || '').trim();
  const sourceName = (reqUrl.searchParams.get('sourceName') || '').trim();
  const rawSource = (reqUrl.searchParams.get('source') || '').trim();
  if (!vodId || /^(undefined|null)$/i.test(vodId) || !/^[\w-]+$/.test(vodId)) {
    return sendJSON(res, 400, { error: '缺少或无效的视频 ID (id)', stage: 'detail_validate' });
  }

  try {
    const ready = await ensureUpstreamSession(false);
    if (!ready.ok) {
      return sendJSON(res, ready.status || 401, { error: ready.error });
    }
    let source = null;
    if (sourceKey && !/^(undefined|null|local-i3|cloud)$/i.test(sourceKey)) {
      source = upstreamState.defaultSources.find((s) => s.key === sourceKey) || null;
    }
    if (!source && rawSource && rawSource !== '[object Object]' && !/^(undefined|null|local-i3|cloud)$/i.test(rawSource)) {
      try {
        const parsedSrc = JSON.parse(rawSource);
        if (parsedSrc && typeof parsedSrc === 'object') {
          source = upstreamState.defaultSources.find((s) =>
            (parsedSrc.key && s.key === parsedSrc.key) ||
            (parsedSrc.url && s.url === parsedSrc.url) ||
            (parsedSrc.name && s.name === parsedSrc.name)
          ) || null;
        }
      } catch {
        source = upstreamState.defaultSources.find((s) => s.key === rawSource || s.name === rawSource) || null;
      }
    }
    if (!source && sourceName) {
      source = upstreamState.defaultSources.find((s) => s.name === sourceName) || null;
    }
    if (!source && !sourceKey && !rawSource && !sourceName) {
      source = upstreamState.defaultSources[0] || null;
    }
    if (!source) {
      return sendJSON(res, 400, {
        error: '云端解析器上未找到匹配的已授权片源配置（sourceKey=' + (sourceKey || '空') + ', sourceName=' + (sourceName || '空') + '）',
        stage: 'detail_source_resolve',
        resolverId: 'cloud'
      });
    }

    const qs = '?id=' + encodeURIComponent(vodId) + '&source=' + encodeURIComponent(JSON.stringify(source));
    const upRes = await authedUpstreamRequest('GET', '/api/detail' + qs, null);
    if (upRes.status !== 200) {
      return sendJSON(res, upRes.status, {
        error: (upRes.json && upRes.json.error) || ('详情接口返回 HTTP ' + upRes.status)
      });
    }
    return sendJSON(res, 200, upRes.json || { episodes: [], videoInfo: {} });
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, { error: err.message });
  }
}

async function handleVodPoster(req, res, reqUrl) {
  if (!isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未登录' });
  }
  const raw = reqUrl.searchParams.get('url') || '';
  let target;
  try {
    target = new URL(raw);
  } catch {
    return sendJSON(res, 400, { error: '无效的海报地址' });
  }
  if ((target.protocol !== 'https:' && target.protocol !== 'http:') || !isApprovedPosterHost(target.hostname)) {
    return sendJSON(res, 403, { error: '仅允许加载授权海报域名，禁止代理视频或其他地址' });
  }

  try {
    const upRes = await authedUpstreamRequest(
      'GET',
      '/api/proxy?url=' + encodeURIComponent(target.toString()),
      null,
      { binary: true, requireImage: true, maxBytes: MAX_POSTER_BYTES }
    );
    if (upRes.status !== 200) {
      return sendJSON(res, upRes.status, (upRes.json || { error: '海报加载失败 (HTTP ' + upRes.status + ')' }));
    }
    res.writeHead(200, {
      'Content-Type': upRes.headers['content-type'] || 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(upRes.buffer);
  } catch (err) {
    return sendJSON(res, err.httpStatus || 502, { error: err.message });
  }
}

// =====================================================================
// Cloud Mobile Remote Hub (/api/remote/* + /remote)
// Secure device pairing, strict device isolation, allowlisted commands,
// iOS 12-compatible HTTP long-polling + real command acknowledgement.
// =====================================================================
const PAIR_CODE_TTL_MS = 10 * 60 * 1000;   // 10-minute short-lived pairing code
const REMOTE_TTL_MS = 24 * 60 * 60 * 1000; // 24-hour remote session expiry
const POLL_HOLD_MS = 18000;                // 18s long-poll hold
const ACK_WAIT_MS = 4000;                  // 4s wait for TV execution ACK
const ONLINE_WINDOW_MS = 45000;

const ALLOWED_REMOTE_ACTIONS = new Set([
  'up', 'down', 'left', 'right', 'ok', 'goBack', 'goHome',
  'showChannelMenu', 'openEpisodes', 'openVOD', 'openLiveTV',
  'nextChannel', 'previousChannel', 'playChannel', 'switchSource',
  'nextEpisode', 'prevEpisode', 'playEpisode',
  'searchMovie', 'search', 'seekRelative',
  'play', 'pause', 'togglePlay', 'mute', 'volumeUp', 'volumeDown',
  'toggleFullscreen', 'digit', 'stopCast'
]);

const MAX_STT_BYTES = 2 * 1024 * 1024; // 2 MB cap (~15s short voice command)
const sttRateMap = new Map();
function checkSttRateLimit(key) {
  const now = Date.now();
  const entry = sttRateMap.get(key);
  if (!entry || now > entry.resetAt) {
    sttRateMap.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 20;
}

const remoteDevices = new Map();  // deviceId -> { deviceId, deviceToken, pairCode, pairExpiresAt, lastSeen, state, queue, pollRes, pollTimer, remotes: Set }
const pairCodeIndex = new Map();  // pairCode -> deviceId
const remoteSessions = new Map(); // remoteToken -> { remoteToken, deviceId, expiresAt }
const pendingAcks = new Map();    // cmdId -> { resolve, timer }

function genPairCode() {
  for (let i = 0; i < 20; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!pairCodeIndex.has(code)) return code;
  }
  return String(crypto.randomInt(100000, 1000000));
}

function validateRemoteCommand(cmd) {
  if (!cmd || typeof cmd !== 'object' || typeof cmd.action !== 'string') {
    return { ok: false, error: '指令缺少 action 字段' };
  }
  if (!ALLOWED_REMOTE_ACTIONS.has(cmd.action)) {
    return { ok: false, error: '不允许的指令类型：' + cmd.action.slice(0, 32) };
  }
  const clean = { action: cmd.action };
  if (cmd.channelName !== undefined) clean.channelName = String(cmd.channelName).slice(0, 60);
  if (cmd.channelNumber !== undefined) {
    const n = parseInt(cmd.channelNumber, 10);
    if (!Number.isFinite(n) || n < 1 || n > 9999) return { ok: false, error: '频道号无效' };
    clean.channelNumber = n;
  }
  if (cmd.episodeNumber !== undefined) {
    const ep = parseInt(cmd.episodeNumber, 10);
    if (!Number.isFinite(ep) || ep < 1 || ep > 999) return { ok: false, error: '剧集号无效' };
    clean.episodeNumber = ep;
  }
  if (cmd.query !== undefined) clean.query = String(cmd.query).slice(0, 100);
  if (cmd.text !== undefined) clean.text = String(cmd.text).slice(0, 100);
  if (cmd.seconds !== undefined) {
    const s = parseInt(cmd.seconds, 10);
    if (!Number.isFinite(s) || Math.abs(s) > 7200) return { ok: false, error: '跳转秒数超出范围' };
    clean.seconds = s;
  }
  if (cmd.number !== undefined) clean.number = String(cmd.number).replace(/[^\d]/g, '').slice(0, 4);
  if (cmd.muted !== undefined) clean.muted = !!cmd.muted;
  return { ok: true, command: clean };
}

const CAST_ALLOWED_ACTIONS = new Set([
  'play', 'pause', 'resume', 'stop', 'clearPlayback', 'repairPlayback', 'handoffLocal', 'setPlaybackMode',
  'seek', 'changeChannel', 'nextEpisode', 'previousEpisode', 'selectEpisode', 'switchSource',
  'setVolume', 'getStatus'
]);
const castSeenCommandIds = new Map(); // commandId -> seenAt (5-minute replay window)

function isSafeCastMediaUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim() || urlStr.length > 2048) return false;
  let u;
  try { u = new URL(urlStr.trim()); } catch (_) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = (u.hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0' ||
      h.startsWith('169.254.') || h === '100.100.100.200' || h.endsWith('.local')) {
    return false;
  }
  return true;
}

function validateCastCommand(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: '无效的投屏指令' };
  const ver = body.protocolVersion === undefined ? 1 : Number(body.protocolVersion);
  if (ver !== 1) return { ok: false, error: '不支持的协议版本：' + ver };
  const action = String(body.action || '');
  if (!CAST_ALLOWED_ACTIONS.has(action)) return { ok: false, error: '未授权的投屏动作：' + action };

  const now = Date.now();
  if (body.expiresAt !== undefined) {
    const exp = Number(body.expiresAt);
    if (!Number.isFinite(exp) || exp < now - 5000) return { ok: false, error: '投屏指令已过期' };
  }
  const commandId = String(body.commandId || ('cast_' + now + '_' + crypto.randomBytes(4).toString('hex'))).slice(0, 64);
  // Prune replay cache occasionally
  if (castSeenCommandIds.size > 500) {
    for (const [k, ts] of castSeenCommandIds.entries()) {
      if (now - ts > 300000) castSeenCommandIds.delete(k);
    }
  }
  if (castSeenCommandIds.has(commandId)) {
    return { ok: false, status: 409, error: '检测到重复指令（防重放拦截）' };
  }
  castSeenCommandIds.set(commandId, now);

  const rawP = (body.payload && typeof body.payload === 'object') ? body.payload : {};
  const payload = {};
  if (action === 'play' || action === 'selectEpisode' || action === 'switchSource') {
    if (rawP.mediaUrl !== undefined) {
      if (!isSafeCastMediaUrl(rawP.mediaUrl)) return { ok: false, error: '不支持或受限的媒体 URL 协议/地址' };
      payload.mediaUrl = rawP.mediaUrl.trim();
    } else if (action === 'play') {
      return { ok: false, error: 'play 指令缺少有效的 mediaUrl' };
    }
    if (Array.isArray(rawP.backupUrls)) {
      payload.backupUrls = rawP.backupUrls.filter(isSafeCastMediaUrl).slice(0, 6);
    }
    if (rawP.mediaType) {
      const mt = String(rawP.mediaType).toLowerCase();
      payload.mediaType = mt === 'vod' ? 'vod' : 'live';
    }
    if (rawP.title) payload.title = String(rawP.title).slice(0, 120);
    if (rawP.poster && typeof rawP.poster === 'string') payload.poster = rawP.poster.slice(0, 1024);
    if (rawP.channelId) payload.channelId = String(rawP.channelId).slice(0, 80);
    if (rawP.channelNumber !== undefined) payload.channelNumber = parseInt(rawP.channelNumber, 10) || 0;
    if (rawP.vodId) payload.vodId = String(rawP.vodId).slice(0, 80);
    if (rawP.episodeId) payload.episodeId = String(rawP.episodeId).slice(0, 80);
    if (rawP.episodeTitle) payload.episodeTitle = String(rawP.episodeTitle).slice(0, 80);
    if (rawP.episodeIndex !== undefined) payload.episodeIndex = Math.max(0, parseInt(rawP.episodeIndex, 10) || 0);
    if (rawP.totalEpisodes !== undefined) payload.totalEpisodes = Math.max(0, parseInt(rawP.totalEpisodes, 10) || 0);
    if (rawP.sourceId) payload.sourceId = String(rawP.sourceId).slice(0, 60);
    if (rawP.sourceName) payload.sourceName = String(rawP.sourceName).slice(0, 60);
    if (rawP.sourceIndex !== undefined) payload.sourceIndex = Math.max(0, parseInt(rawP.sourceIndex, 10) || 0);
    if (rawP.preservePaused !== undefined) payload.preservePaused = !!rawP.preservePaused;
    if (rawP.startPositionMs !== undefined) {
      payload.startPositionMs = Math.max(0, parseInt(rawP.startPositionMs, 10) || 0);
      payload.startPosition = Math.floor(payload.startPositionMs / 1000);
    } else if (rawP.startPosition !== undefined) {
      payload.startPosition = Math.max(0, parseInt(rawP.startPosition, 10) || 0);
      payload.startPositionMs = payload.startPosition * 1000;
    }
    if (Array.isArray(rawP.episodes)) {
      payload.episodes = rawP.episodes.slice(0, 120).map((ep) => ({
        name: String((ep && ep.name) || '').slice(0, 60),
        url: (ep && isSafeCastMediaUrl(ep.url)) ? ep.url.trim() : ''
      })).filter((ep) => !!ep.url);
    }
    if (Array.isArray(rawP.sources)) {
      payload.sources = rawP.sources.slice(0, 8).map((s) => ({
        sourceKey: String((s && s.sourceKey) || '').slice(0, 40),
        sourceName: String((s && s.sourceName) || '').slice(0, 60),
        vodId: String((s && s.vodId) || '').slice(0, 80)
      })).filter((s) => !!s.vodId);
    }
  } else if (action === 'seek') {
    if (rawP.positionMs !== undefined) {
      payload.positionMs = Math.max(0, parseInt(rawP.positionMs, 10) || 0);
      payload.positionSec = Math.floor(payload.positionMs / 1000);
    } else if (rawP.positionSec !== undefined) {
      payload.positionSec = Math.max(0, parseInt(rawP.positionSec, 10) || 0);
      payload.positionMs = payload.positionSec * 1000;
    }
    if (rawP.deltaMs !== undefined) {
      payload.deltaMs = Math.max(-7200000, Math.min(7200000, parseInt(rawP.deltaMs, 10) || 0));
      payload.deltaSec = Math.round(payload.deltaMs / 1000);
    } else if (rawP.deltaSec !== undefined) {
      payload.deltaSec = Math.max(-7200, Math.min(7200, parseInt(rawP.deltaSec, 10) || 0));
      payload.deltaMs = payload.deltaSec * 1000;
    }
  } else if (action === 'changeChannel') {
    if (rawP.channelNumber !== undefined) payload.channelNumber = parseInt(rawP.channelNumber, 10) || 0;
    if (rawP.channelName) payload.channelName = String(rawP.channelName).slice(0, 60);
    if (rawP.delta !== undefined) payload.delta = rawP.delta >= 0 ? 1 : -1;
  } else if (action === 'setVolume') {
    if (rawP.delta !== undefined) payload.delta = rawP.delta >= 0 ? 1 : -1;
    if (rawP.level !== undefined) payload.level = Math.max(0, Math.min(100, parseInt(rawP.level, 10) || 0));
  }

  return {
    ok: true,
    envelope: {
      protocolVersion: 1,
      commandId,
      sequenceId: body.sequenceId !== undefined ? (parseInt(body.sequenceId, 10) || 0) : 0,
      castSessionId: body.castSessionId ? String(body.castSessionId).slice(0, 64) : '',
      action,
      payload,
      sentAt: now
    }
  };
}

function flushDevicePoll(dev, extraEvent) {
  if (!dev) return;
  if (extraEvent) {
    dev.events = dev.events || [];
    dev.events.push(extraEvent);
    if (dev.events.length > 8) dev.events.shift();
  }
  if (!dev.pollRes || dev.pollRes.writableEnded) return;
  if (dev.pollTimer) { clearTimeout(dev.pollTimer); dev.pollTimer = null; }
  const out = dev.queue.splice(0, 16);
  const evs = (dev.events || []).splice(0, 8);
  const targetRes = dev.pollRes;
  dev.pollRes = null;
  sendJSON(targetRes, 200, {
    commands: out,
    events: evs,
    pairedCount: dev.remotes.size,
    pairCode: dev.pairCode,
    pairExpiresAt: dev.pairExpiresAt
  });
}

function refreshDevicePairCode(dev) {
  if (dev.pairCode && pairCodeIndex.get(dev.pairCode) === dev.deviceId) {
    pairCodeIndex.delete(dev.pairCode);
  }
  dev.pairCode = genPairCode();
  dev.pairExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
  pairCodeIndex.set(dev.pairCode, dev.deviceId);
}

async function handleRemoteRegister(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  let body;
  try { body = await readJsonBody(req, 4096); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }
  const clientTypeReq = String((body && body.clientType) || 'web-browser').slice(0, 40);
  // Standalone android-cast-receiver registers outbound without browser session cookie (rate-limited by IP)
  if (clientTypeReq !== 'android-cast-receiver' && !isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未授权设备注册' });
  }
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'local';
  if (clientTypeReq === 'android-cast-receiver' && !checkLoginRateLimit('reg:' + ip)) {
    return sendJSON(res, 429, { error: '注册请求过于频繁' });
  }

  const reqDevId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  const reqToken = String(req.headers['x-device-token'] || '');
  let dev = (reqDevId && remoteDevices.get(reqDevId)) || null;

  if (dev && dev.deviceToken !== reqToken) {
    dev = null; // Prevent hijacking an existing deviceId without its secret token
  }
  if (!dev) {
    const deviceId = (clientTypeReq === 'android-cast-receiver' ? 'cast_' : 'tv_') + crypto.randomBytes(8).toString('hex');
    const deviceToken = crypto.randomBytes(24).toString('hex');
    dev = {
      deviceId,
      deviceToken,
      clientType: clientTypeReq,
      deviceName: String((body && body.deviceName) || (clientTypeReq === 'android-cast-receiver' ? 'Pan Home Cast 电视' : 'LPTV 电视')).slice(0, 60),
      deviceModel: String((body && body.deviceModel) || '').slice(0, 60),
      sdkInt: parseInt((body && body.sdkInt) || 0, 10) || 0,
      profile: String((body && body.profile) || 'auto').slice(0, 32),
      appVersion: String((body && body.appVersion) || '').slice(0, 24),
      protocolVersion: 1,
      pairCode: '',
      pairExpiresAt: 0,
      lastSeen: Date.now(),
      state: (body && body.state) || { mode: 'home', title: '' },
      castStatus: {
        protocolVersion: 1,
        playerState: 'IDLE',
        mediaType: '',
        title: '',
        episodeTitle: '',
        episodeIndex: 0,
        totalEpisodes: 0,
        sourceName: '',
        sourceIndex: 0,
        positionMs: 0,
        durationMs: 0,
        positionSec: 0,
        durationSec: 0,
        seekable: false,
        buffering: false,
        recoveryAttempts: 0,
        errorCode: 0,
        errorMessage: '',
        videoWidth: 0,
        videoHeight: 0,
        wifiDbm: 0,
        freeRamMb: 0,
        updatedAt: Date.now()
      },
      queue: [],
      events: [],
      pollRes: null,
      pollTimer: null,
      remotes: new Set()
    };
    remoteDevices.set(deviceId, dev);
    refreshDevicePairCode(dev);
  } else {
    dev.lastSeen = Date.now();
    if (body && body.clientType) dev.clientType = clientTypeReq;
    if (body && body.deviceName) dev.deviceName = String(body.deviceName).slice(0, 60);
    if (body && body.deviceModel) dev.deviceModel = String(body.deviceModel).slice(0, 60);
    if (body && body.sdkInt) dev.sdkInt = parseInt(body.sdkInt, 10) || dev.sdkInt;
    if (body && body.profile) dev.profile = String(body.profile).slice(0, 32);
    if (body && body.appVersion) dev.appVersion = String(body.appVersion).slice(0, 24);
    if (body && body.state) dev.state = body.state;
    if (body.forceNewCode || !dev.pairCode || Date.now() > dev.pairExpiresAt) {
      refreshDevicePairCode(dev);
    }
  }

  return sendJSON(res, 200, {
    deviceId: dev.deviceId,
    deviceToken: dev.deviceToken,
    clientType: dev.clientType,
    deviceName: dev.deviceName,
    deviceModel: dev.deviceModel || '',
    sdkInt: dev.sdkInt || 0,
    profile: dev.profile || 'auto',
    appVersion: dev.appVersion || '',
    protocolVersion: 1,
    pairCode: dev.pairCode,
    pairExpiresAt: dev.pairExpiresAt,
    pairedCount: dev.remotes.size
  });
}

async function handleRemotePair(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'local';
  if (!checkLoginRateLimit('pair:' + ip)) {
    return sendJSON(res, 429, { error: '配对尝试过多，请 10 分钟后再试' });
  }
  let body;
  try { body = await readJsonBody(req, 4096); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }

  const code = String((body && body.code) || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return sendJSON(res, 400, { error: '请输入 6 位数字配对码' });

  const deviceId = pairCodeIndex.get(code);
  const dev = deviceId ? remoteDevices.get(deviceId) : null;
  if (!dev || dev.pairCode !== code || Date.now() > dev.pairExpiresAt) {
    return sendJSON(res, 401, { error: '配对码无效或已过期，请在电视端刷新配对码' });
  }

  // Consume one-time pairing code, issue isolated remote token, and immediately rotate a fresh code for additional devices
  pairCodeIndex.delete(code);
  refreshDevicePairCode(dev);

  const remoteToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + REMOTE_TTL_MS;
  remoteSessions.set(remoteToken, { remoteToken, deviceId: dev.deviceId, expiresAt });
  dev.remotes.add(remoteToken);
  clearLoginRateLimit('pair:' + ip);
  flushDevicePoll(dev); // Notify TV immediately of new paired remote & rotated code

  return sendJSON(res, 200, {
    success: true,
    deviceId: dev.deviceId,
    deviceName: dev.deviceName || 'LPTV 电视',
    clientType: dev.clientType || 'web-browser',
    remoteToken,
    expiresAt,
    deviceOnline: (Date.now() - dev.lastSeen) < ONLINE_WINDOW_MS,
    state: dev.state,
    castStatus: dev.castStatus || null
  });
}

function handleRemotePoll(req, res, reqUrl) {
  const deviceId = (reqUrl.searchParams.get('deviceId') || '').trim();
  const token = String(req.headers['x-device-token'] || '');
  const dev = remoteDevices.get(deviceId);
  if (!dev || dev.deviceToken !== token) {
    return sendJSON(res, 401, { error: '设备令牌无效' });
  }
  dev.lastSeen = Date.now();
  const mode = reqUrl.searchParams.get('mode');
  const title = reqUrl.searchParams.get('title');
  if (mode) dev.state = { mode: mode.slice(0, 24), title: String(title || '').slice(0, 80) };

  if (dev.queue.length > 0 || (dev.events && dev.events.length > 0)) {
    const out = dev.queue.splice(0, 16);
    const evs = (dev.events || []).splice(0, 8);
    return sendJSON(res, 200, {
      commands: out,
      events: evs,
      pairedCount: dev.remotes.size,
      pairCode: dev.pairCode,
      pairExpiresAt: dev.pairExpiresAt
    });
  }

  // Replace any stale long-poll connection
  if (dev.pollRes && !dev.pollRes.writableEnded) {
    flushDevicePoll(dev);
  }
  dev.pollRes = res;
  dev.pollTimer = setTimeout(() => flushDevicePoll(dev), POLL_HOLD_MS);
  req.on('close', () => {
    if (dev.pollRes === res) {
      if (dev.pollTimer) { clearTimeout(dev.pollTimer); dev.pollTimer = null; }
      dev.pollRes = null;
    }
  });
}

async function handleRemoteCommand(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const token = String(req.headers['x-remote-token'] || '');
  const sess = remoteSessions.get(token);
  if (!sess || Date.now() > sess.expiresAt) {
    if (sess) remoteSessions.delete(token);
    return sendJSON(res, 401, { error: '遥控会话未配对或已过期，请重新配对' });
  }
  const dev = remoteDevices.get(sess.deviceId);
  if (!dev || !dev.remotes.has(token)) {
    return sendJSON(res, 403, { error: '该设备已解除配对' });
  }

  let body;
  try { body = await readJsonBody(req, 8192); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }

  const verdict = validateRemoteCommand(body && body.command ? body.command : body);
  if (!verdict.ok) return sendJSON(res, 400, { error: verdict.error });

  const cmdId = 'cmd_' + crypto.randomBytes(6).toString('hex');
  dev.queue.push({ cmdId, command: verdict.command, remoteToken: token, sentAt: Date.now() });
  if (dev.queue.length > 32) dev.queue.shift();
  flushDevicePoll(dev);

  const ackResult = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAcks.delete(cmdId);
      resolve({ acked: false, ok: true, message: '指令已发送（等待电视响应）' });
    }, ACK_WAIT_MS);
    pendingAcks.set(cmdId, { resolve, timer });
  });

  return sendJSON(res, 200, {
    cmdId,
    acked: ackResult.acked,
    ok: ackResult.ok,
    message: ackResult.message,
    deviceOnline: (Date.now() - dev.lastSeen) < ONLINE_WINDOW_MS,
    state: dev.state
  });
}

async function handleRemoteAck(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const token = String(req.headers['x-device-token'] || '');
  let body;
  try { body = await readJsonBody(req, 4096); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }

  const dev = remoteDevices.get(String((body && body.deviceId) || ''));
  if (!dev || dev.deviceToken !== token) return sendJSON(res, 401, { error: '设备令牌无效' });
  dev.lastSeen = Date.now();
  if (body.state) dev.state = body.state;

  const entry = pendingAcks.get(String(body.cmdId || ''));
  if (entry) {
    clearTimeout(entry.timer);
    pendingAcks.delete(String(body.cmdId || ''));
    entry.resolve({ acked: true, ok: body.ok !== false, message: String(body.message || '已执行') });
  }
  return sendJSON(res, 200, { success: true });
}

function handleRemoteStatus(req, res) {
  const remoteToken = String(req.headers['x-remote-token'] || '');
  const sess = remoteSessions.get(remoteToken);
  if (!sess || Date.now() > sess.expiresAt) {
    return sendJSON(res, 401, { connected: false, error: '未配对或会话已过期' });
  }
  const dev = remoteDevices.get(sess.deviceId);
  if (!dev || !dev.remotes.has(remoteToken)) {
    return sendJSON(res, 403, { connected: false, error: '设备已解除配对' });
  }
  return sendJSON(res, 200, {
    connected: true,
    deviceId: dev.deviceId,
    clientType: dev.clientType || 'web-browser',
    deviceOnline: (Date.now() - dev.lastSeen) < ONLINE_WINDOW_MS,
    lastSeenMsAgo: Date.now() - dev.lastSeen,
    state: dev.state,
    expiresAt: sess.expiresAt
  });
}

async function handleRemoteUnpair(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const devToken = String(req.headers['x-device-token'] || '');
  const remToken = String(req.headers['x-remote-token'] || '');

  if (remToken && remoteSessions.has(remToken)) {
    const sess = remoteSessions.get(remToken);
    remoteSessions.delete(remToken);
    const dev = remoteDevices.get(sess.deviceId);
    if (dev) {
      dev.remotes.delete(remToken);
      // Clear ONLY pending commands belonging to this disconnected remote
      dev.queue = dev.queue.filter((entry) => entry.remoteToken !== remToken);
      // Invalidate old pairing code & generate a brand-new single-use pairing code on TV
      refreshDevicePairCode(dev);
      flushDevicePoll(dev, {
        type: 'remote_disconnected',
        pairedCount: dev.remotes.size,
        pairCode: dev.pairCode,
        pairExpiresAt: dev.pairExpiresAt
      });
    }
    return sendJSON(res, 200, { success: true, revoked: true });
  }

  let body = {};
  try { body = await readJsonBody(req, 4096); } catch {}
  const dev = remoteDevices.get(String((body && body.deviceId) || ''));
  if (!dev || dev.deviceToken !== devToken) return sendJSON(res, 401, { error: '未授权解除配对' });

  for (const rt of dev.remotes) remoteSessions.delete(rt);
  dev.remotes.clear();
  dev.queue = [];
  refreshDevicePairCode(dev);
  return sendJSON(res, 200, { success: true, pairCode: dev.pairCode, pairExpiresAt: dev.pairExpiresAt });
}

async function handleCastCommand(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const remoteToken = String(req.headers['x-remote-token'] || '');
  const sess = remoteSessions.get(remoteToken);
  if (!sess || Date.now() > sess.expiresAt) return sendJSON(res, 401, { error: '投屏控制会话无效或已过期，请重新配对' });
  const dev = remoteDevices.get(sess.deviceId);
  if (!dev || !dev.remotes.has(remoteToken)) return sendJSON(res, 403, { error: '设备已解除配对' });

  let body;
  try { body = await readJsonBody(req, 65536); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }
  const v = validateCastCommand(body);
  if (!v.ok) return sendJSON(res, v.status || 400, { error: v.error });

  const cmdId = v.envelope.commandId;
  const act = v.envelope.action;
  // Latest-Request-Wins queue coalescing: supersede obsolete unconsumed media commands immediately
  if (act === 'play' || act === 'clearPlayback' || act === 'stop') {
    dev.queue = dev.queue.filter((entry) => {
      if (entry.kind !== 'cast' || !entry.command) return true;
      const oldAct = entry.command.action;
      return !(oldAct === 'play' || oldAct === 'seek' || oldAct === 'switchSource' || oldAct === 'selectEpisode');
    });
  } else if (act === 'seek') {
    dev.queue = dev.queue.filter((entry) => !(entry.kind === 'cast' && entry.command && entry.command.action === 'seek'));
  }

  // Persist authoritative active media context on backend so any controller refresh restores full UI
  if (act === 'play') {
    dev.activeMedia = {
      mediaType: v.envelope.payload.mediaType || 'live',
      title: v.envelope.payload.title || '',
      poster: v.envelope.payload.poster || '',
      vodId: v.envelope.payload.vodId || '',
      sourceId: v.envelope.payload.sourceId || '',
      sourceName: v.envelope.payload.sourceName || '',
      sourceIndex: v.envelope.payload.sourceIndex || 0,
      episodeIndex: v.envelope.payload.episodeIndex || 0,
      episodes: v.envelope.payload.episodes || [],
      sources: v.envelope.payload.sources || []
    };
  } else if (act === 'clearPlayback' || act === 'stop') {
    dev.activeMedia = null;
    clearRelayCacheForDevice(dev.deviceId);
  } else if (act === 'handoffLocal') {
    // TV continues playing natively under TV remote; external Cast control session ends cleanly
  } else if (act === 'setPlaybackMode' && v.envelope.payload && v.envelope.payload.playbackMode) {
    dev.playbackMode = String(v.envelope.payload.playbackMode).slice(0, 24);
  }

  dev.queue.push({
    cmdId,
    kind: 'cast',
    command: v.envelope,
    remoteToken,
    ts: Date.now()
  });
  if (dev.queue.length > 32) dev.queue.shift();

  const ackPromise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAcks.delete(cmdId);
      resolve({ acked: false, ok: true, message: '指令已发送，等待电视确认播放' });
    }, 3500);
    pendingAcks.set(cmdId, { resolve, timer });
  });
  flushDevicePoll(dev);
  const ack = await ackPromise;
  return sendJSON(res, 200, {
    success: true,
    protocolVersion: 1,
    commandId: cmdId,
    received: ack.acked,
    ok: ack.ok,
    message: ack.message,
    deviceOnline: (Date.now() - dev.lastSeen) < ONLINE_WINDOW_MS,
    castStatus: dev.castStatus || null
  });
}

async function handleCastStatus(req, res) {
  if (req.method === 'POST') {
    const devToken = String(req.headers['x-device-token'] || '');
    let body;
    try { body = await readJsonBody(req, 8192); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }
    const dev = remoteDevices.get(String((body && body.deviceId) || ''));
    if (!dev || dev.deviceToken !== devToken) return sendJSON(res, 401, { error: '设备令牌无效' });
    dev.lastSeen = Date.now();
    const cur = dev.castStatus || {};
    const incomingSid = String(body.sessionId || cur.sessionId || '').slice(0, 80);
    const incomingRev = body.revision !== undefined ? (parseInt(body.revision, 10) || 0) : ((cur.revision || 0) + 1);
    // Guard against stale revisions within the same PlaybackSession
    if (cur.sessionId && incomingSid && cur.sessionId === incomingSid && typeof cur.revision === 'number' && incomingRev < cur.revision) {
      return sendJSON(res, 200, { success: true, ignoredStale: true, revision: cur.revision });
    }
    const posMs = body.positionMs !== undefined ? Math.max(0, parseInt(body.positionMs, 10) || 0)
      : (body.positionSec !== undefined ? Math.max(0, (parseInt(body.positionSec, 10) || 0) * 1000) : (cur.positionMs || 0));
    const durMs = body.durationMs !== undefined ? Math.max(0, parseInt(body.durationMs, 10) || 0)
      : (body.durationSec !== undefined ? Math.max(0, (parseInt(body.durationSec, 10) || 0) * 1000) : (cur.durationMs || 0));
    dev.castStatus = {
      protocolVersion: 1,
      sessionId: incomingSid,
      revision: incomingRev,
      playbackMode: String(body.playbackMode || dev.playbackMode || cur.playbackMode || 'auto').slice(0, 24),
      mediaSessionId: body.mediaSessionId !== undefined ? (parseInt(body.mediaSessionId, 10) || 0) : (cur.mediaSessionId || 0),
      playerState: String(body.playerState || cur.playerState || 'IDLE').slice(0, 24),
      mediaType: String(body.mediaType !== undefined ? body.mediaType : (cur.mediaType || '')).toLowerCase().slice(0, 16),
      title: String(body.title !== undefined ? body.title : (cur.title || '')).slice(0, 120),
      poster: String(body.poster !== undefined ? body.poster : (cur.poster || '')).slice(0, 1024),
      vodId: String(body.vodId !== undefined ? body.vodId : (cur.vodId || '')).slice(0, 80),
      episodeTitle: String(body.episodeTitle !== undefined ? body.episodeTitle : (cur.episodeTitle || '')).slice(0, 80),
      episodeIndex: body.episodeIndex !== undefined ? (parseInt(body.episodeIndex, 10) || 0) : (cur.episodeIndex || 0),
      totalEpisodes: body.totalEpisodes !== undefined ? (parseInt(body.totalEpisodes, 10) || 0) : (cur.totalEpisodes || 0),
      sourceName: String(body.sourceName !== undefined ? body.sourceName : (cur.sourceName || '')).slice(0, 60),
      sourceIndex: body.sourceIndex !== undefined ? (parseInt(body.sourceIndex, 10) || 0) : (cur.sourceIndex || 0),
      positionMs: posMs,
      durationMs: durMs,
      positionSec: Math.floor(posMs / 1000),
      durationSec: Math.floor(durMs / 1000),
      seekable: body.seekable !== undefined ? !!body.seekable : !!cur.seekable,
      buffering: body.buffering !== undefined ? !!body.buffering : !!cur.buffering,
      recoveryAttempts: body.recoveryAttempts !== undefined ? (parseInt(body.recoveryAttempts, 10) || 0) : (cur.recoveryAttempts || 0),
      errorCode: body.errorCode !== undefined ? (parseInt(body.errorCode, 10) || 0) : (cur.errorCode || 0),
      errorWhat: body.errorWhat !== undefined ? (parseInt(body.errorWhat, 10) || 0) : (cur.errorWhat || 0),
      errorExtra: body.errorExtra !== undefined ? (parseInt(body.errorExtra, 10) || 0) : (cur.errorExtra || 0),
      errorStage: String(body.errorStage !== undefined ? body.errorStage : (cur.errorStage || '')).slice(0, 40),
      errorMessage: String(body.errorMessage !== undefined ? body.errorMessage : (cur.errorMessage || '')).slice(0, 160),
      bufferingCount: body.bufferingCount !== undefined ? (parseInt(body.bufferingCount, 10) || 0) : (cur.bufferingCount || 0),
      totalBufferingMs: body.totalBufferingMs !== undefined ? (parseInt(body.totalBufferingMs, 10) || 0) : (cur.totalBufferingMs || 0),
      seekCount: body.seekCount !== undefined ? (parseInt(body.seekCount, 10) || 0) : (cur.seekCount || 0),
      playerCreatedCount: body.playerCreatedCount !== undefined ? (parseInt(body.playerCreatedCount, 10) || 0) : (cur.playerCreatedCount || 0),
      playerReleasedCount: body.playerReleasedCount !== undefined ? (parseInt(body.playerReleasedCount, 10) || 0) : (cur.playerReleasedCount || 0),
      activePlayerCount: body.activePlayerCount !== undefined ? (parseInt(body.activePlayerCount, 10) || 0) : (cur.activePlayerCount || 0),
      uptimeSec: body.uptimeSec !== undefined ? (parseInt(body.uptimeSec, 10) || 0) : (cur.uptimeSec || 0),
      healthStatus: String(body.healthStatus !== undefined ? body.healthStatus : (cur.healthStatus || '正常')).slice(0, 40),
      androidRelease: String(body.androidRelease !== undefined ? body.androidRelease : (cur.androidRelease || '')).slice(0, 24),
      sdkInt: body.sdkInt !== undefined ? (parseInt(body.sdkInt, 10) || 0) : (cur.sdkInt || 0),
      webViewVersion: String(body.webViewVersion !== undefined ? body.webViewVersion : (cur.webViewVersion || 'N/A')).slice(0, 40),
      playerName: String(body.playerName !== undefined ? body.playerName : (cur.playerName || 'Android MediaPlayer')).slice(0, 48),
      decodeMode: String(body.decodeMode !== undefined ? body.decodeMode : (cur.decodeMode || 'HW (SurfaceView)')).slice(0, 32),
      protocol: String(body.protocol !== undefined ? body.protocol : (cur.protocol || '')).slice(0, 16),
      videoCodec: String(body.videoCodec !== undefined ? body.videoCodec : (cur.videoCodec || '')).slice(0, 24),
      bitrateKbps: body.bitrateKbps !== undefined ? (parseInt(body.bitrateKbps, 10) || 0) : (cur.bitrateKbps || 0),
      throughputKbps: body.throughputKbps !== undefined ? (parseInt(body.throughputKbps, 10) || 0) : (cur.throughputKbps || 0),
      bufferedSec: body.bufferedSec !== undefined ? (parseInt(body.bufferedSec, 10) || 0) : cur.bufferedSec,
      droppedFrames: body.droppedFrames !== undefined ? (parseInt(body.droppedFrames, 10) || 0) : cur.droppedFrames,
      viaRelay: body.viaRelay !== undefined ? !!body.viaRelay : !!cur.viaRelay,
      videoWidth: body.videoWidth !== undefined ? (parseInt(body.videoWidth, 10) || 0) : (cur.videoWidth || 0),
      videoHeight: body.videoHeight !== undefined ? (parseInt(body.videoHeight, 10) || 0) : (cur.videoHeight || 0),
      wifiDbm: body.wifiDbm !== undefined ? (parseInt(body.wifiDbm, 10) || 0) : (cur.wifiDbm || 0),
      freeRamMb: body.freeRamMb !== undefined ? (parseInt(body.freeRamMb, 10) || 0) : (cur.freeRamMb || 0),
      statusTimestamp: body.statusTimestamp !== undefined ? (parseInt(body.statusTimestamp, 10) || Date.now()) : Date.now(),
      updatedAt: Date.now()
    };
    return sendJSON(res, 200, { success: true, revision: incomingRev });
  }

  if (req.method === 'GET') {
    const remoteToken = String(req.headers['x-remote-token'] || '');
    const sess = remoteSessions.get(remoteToken);
    if (!sess || Date.now() > sess.expiresAt) return sendJSON(res, 401, { connected: false, error: '未配对或会话已过期' });
    const dev = remoteDevices.get(sess.deviceId);
    if (!dev || !dev.remotes.has(remoteToken)) return sendJSON(res, 403, { connected: false, error: '设备已解除配对' });
    return sendJSON(res, 200, {
      connected: true,
      deviceId: dev.deviceId,
      deviceName: dev.deviceName || 'LPTV 电视',
      deviceModel: dev.deviceModel || '',
      sdkInt: dev.sdkInt || 0,
      profile: dev.profile || 'auto',
      appVersion: dev.appVersion || '',
      protocolVersion: 1,
      clientType: dev.clientType || 'web-browser',
      deviceOnline: (Date.now() - dev.lastSeen) < ONLINE_WINDOW_MS,
      lastSeenMsAgo: Date.now() - dev.lastSeen,
      castStatus: dev.castStatus || null,
      activeMedia: dev.activeMedia || null
    });
  }

  return sendJSON(res, 405, { error: 'Method Not Allowed' });
}

function handleCastChannels(req, res) {
  if (req.method !== 'GET') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const devToken = String(req.headers['x-device-token'] || '');
  const remToken = String(req.headers['x-remote-token'] || '');
  let authorized = false;
  if (remToken && remoteSessions.has(remToken)) authorized = true;
  if (!authorized && devToken) {
    for (const d of remoteDevices.values()) {
      if (d.deviceToken === devToken) { authorized = true; break; }
    }
  }
  if (!authorized && !isBrowserAuthorized(req)) {
    return sendJSON(res, 401, { error: '未授权访问频道列表' });
  }
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'data/channels.json'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(raw);
  } catch (e) {
    sendJSON(res, 500, { error: '频道库读取失败' });
  }
}

// =====================================================================
// Authenticated Cloud Speech-to-Text Endpoint (Alibaba Cloud ISI)
// Zero permanent audio storage; disabled unless credentials configured in server .env
// =====================================================================
function isAliyunSttConfigured() {
  return !!(process.env.ALIYUN_ISI_APPKEY && process.env.ALIYUN_ISI_TOKEN);
}

function handleSttStatus(req, res) {
  return sendJSON(res, 200, {
    configured: isAliyunSttConfigured(),
    provider: 'aliyun-isi',
    maxSeconds: 15,
    maxBytes: MAX_STT_BYTES,
    supportedFormats: ['wav', 'pcm', 'opus', 'amr']
  });
}

async function handleRemoteStt(req, res, reqUrl) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'Method Not Allowed' });
  const token = String(req.headers['x-remote-token'] || '');
  const sess = remoteSessions.get(token);
  if (!sess || Date.now() > sess.expiresAt) {
    return sendJSON(res, 401, { error: '语音识别接口需要已配对的遥控会话' });
  }
  if (!checkSttRateLimit(token)) {
    return sendJSON(res, 429, { error: '语音识别请求过于频繁，请稍后再试' });
  }
  if (!isAliyunSttConfigured()) {
    return sendJSON(res, 503, {
      configured: false,
      error: '阿里云语音识别尚未在服务端启用（需先在 /opt/home-tv/.env 配置 ALIYUN_ISI_APPKEY 与 ALIYUN_ISI_TOKEN）'
    });
  }

  const fmtRaw = String(reqUrl.searchParams.get('format') || 'wav').toLowerCase();
  const format = /^(wav|pcm|opus|amr)$/.test(fmtRaw) ? fmtRaw : 'wav';
  const sampleRate = parseInt(reqUrl.searchParams.get('sample_rate') || '16000', 10) === 8000 ? 8000 : 16000;

  let audioBuf;
  try {
    audioBuf = await new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > MAX_STT_BYTES) {
          req.destroy();
          reject(Object.assign(new Error('语音文件超过 2 MB（15 秒）限制'), { httpStatus: 413 }));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', (err) => reject(Object.assign(err, { httpStatus: 400 })));
    });
  } catch (e) {
    return sendJSON(res, e.httpStatus || 400, { error: e.message });
  }

  if (!audioBuf || audioBuf.length < 256) {
    return sendJSON(res, 400, { error: '录音时长过短，请按住说话 1 秒以上' });
  }

  const t0 = Date.now();
  const appkey = encodeURIComponent(process.env.ALIYUN_ISI_APPKEY);
  const nlsPath = '/stream/v1/asr?appkey=' + appkey +
    '&format=' + format +
    '&sample_rate=' + sampleRate +
    '&enable_punctuation_prediction=true&enable_inverse_text_normalization=true';

  try {
    const result = await new Promise((resolve, reject) => {
      const upReq = https.request({
        hostname: process.env.ALIYUN_ISI_HOST || 'nls-gateway-cn-shanghai.aliyuncs.com',
        port: 443,
        path: nlsPath,
        method: 'POST',
        headers: {
          'X-NLS-Token': process.env.ALIYUN_ISI_TOKEN,
          'Content-Type': 'application/octet-stream',
          'Content-Length': audioBuf.length
        },
        timeout: 12000
      }, (upRes) => {
        const chunks = [];
        upRes.on('data', (c) => chunks.push(c));
        upRes.on('end', () => {
          let json = null;
          try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
          resolve({ status: upRes.statusCode || 502, json });
        });
      });
      upReq.on('timeout', () => { upReq.destroy(); reject(new Error('阿里云语音识别超时')); });
      upReq.on('error', reject);
      upReq.write(audioBuf);
      upReq.end();
    });
    // Explicitly release in-memory audio buffer immediately (zero disk storage)
    audioBuf = null;

    if (result.status !== 200 || !result.json || result.json.status !== 20000000) {
      return sendJSON(res, 502, {
        error: (result.json && result.json.message) || ('语音识别服务返回异常 (HTTP ' + result.status + ')'),
        latencyMs: Date.now() - t0
      });
    }
    return sendJSON(res, 200, {
      ok: true,
      text: String(result.json.result || '').trim(),
      latencyMs: Date.now() - t0,
      provider: 'aliyun-isi'
    });
  } catch (e) {
    audioBuf = null;
    return sendJSON(res, 502, { error: '阿里云语音识别失败：' + e.message, latencyMs: Date.now() - t0 });
  }
}

// ==================== Mode B: Optional Authorized Bounded LAN Relay & Traffic Stats ====================
const RELAY_ENABLED = process.env.ENABLE_LAN_RELAY === '1';
const RELAY_TTL_MS = 2 * 3600 * 1000;
const RELAY_MAX_CACHE_BYTES = 16 * 1024 * 1024;
const authorizedRelayGrants = new Map(); // grantId -> { url, baseOrigin, deviceId, referer, expiresAt }
const relaySegmentCache = new Map(); // cacheKey -> { buf, contentType, deviceId, ts }
let relayCacheBytes = 0;
const bridgeTrafficStats = {
  lanRelayBytes: 0,
  lanRelayRequests: 0,
  ossBytes: 0,
  signalingRequests: 0,
  startedAt: Date.now()
};

function clearRelayCacheForDevice(deviceId) {
  if (!deviceId) return;
  for (const [k, v] of relaySegmentCache.entries()) {
    if (v.deviceId === deviceId) {
      relayCacheBytes = Math.max(0, relayCacheBytes - v.buf.length);
      relaySegmentCache.delete(k);
    }
  }
}

function putRelayCache(key, buf, contentType, deviceId) {
  if (!buf || buf.length > 4 * 1024 * 1024) return;
  while (relayCacheBytes + buf.length > RELAY_MAX_CACHE_BYTES && relaySegmentCache.size > 0) {
    const oldestKey = relaySegmentCache.keys().next().value;
    const old = relaySegmentCache.get(oldestKey);
    if (old) relayCacheBytes = Math.max(0, relayCacheBytes - old.buf.length);
    relaySegmentCache.delete(oldestKey);
  }
  relaySegmentCache.set(key, { buf, contentType, deviceId, ts: Date.now() });
  relayCacheBytes += buf.length;
}

function isPublicHttpUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return false;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

function handleCastTraffic(req, res) {
  return sendJSON(res, 200, {
    relayEnabled: RELAY_ENABLED,
    relayCacheBytes,
    activeGrants: authorizedRelayGrants.size,
    lanRelayBytes: bridgeTrafficStats.lanRelayBytes,
    lanRelayRequests: bridgeTrafficStats.lanRelayRequests,
    ossBytes: bridgeTrafficStats.ossBytes,
    signalingRequests: bridgeTrafficStats.signalingRequests,
    uptimeSec: Math.floor((Date.now() - bridgeTrafficStats.startedAt) / 1000)
  });
}

async function handleRelayRegister(req, res) {
  const remoteToken = String(req.headers['x-remote-token'] || '');
  const sess = remoteSessions.get(remoteToken);
  if (!sess || Date.now() > sess.expiresAt) {
    return sendJSON(res, 401, { error: '局域网代理需要有效的已配对会话' });
  }
  if (!RELAY_ENABLED) {
    return sendJSON(res, 503, {
      error: '当前云端实例默认关闭视频中转以节省公网流量；请在局域网主机以 ENABLE_LAN_RELAY=1 启动代理服务。'
    });
  }
  let body;
  try { body = await readJsonBody(req, 4096); } catch (e) { return sendJSON(res, e.httpStatus || 400, { error: e.message }); }
  const targetUrl = String((body && body.url) || '').trim();
  if (!isPublicHttpUrl(targetUrl)) {
    return sendJSON(res, 400, { error: '仅允许中转已授权的公网 HTTP/HTTPS 视频源地址' });
  }
  // Prune expired grants
  const now = Date.now();
  for (const [k, g] of authorizedRelayGrants.entries()) {
    if (g.expiresAt < now) authorizedRelayGrants.delete(k);
  }
  if (authorizedRelayGrants.size > 200) {
    const oldest = authorizedRelayGrants.keys().next().value;
    authorizedRelayGrants.delete(oldest);
  }
  const grantId = crypto.randomBytes(16).toString('hex');
  const parsed = new URL(targetUrl);
  authorizedRelayGrants.set(grantId, {
    url: targetUrl,
    baseOrigin: parsed.origin,
    deviceId: sess.deviceId,
    referer: String((body && body.referer) || parsed.origin + '/').slice(0, 256),
    expiresAt: now + RELAY_TTL_MS
  });
  return sendJSON(res, 200, {
    ok: true,
    grantId,
    relayUrl: '/api/relay/stream?grant=' + grantId
  });
}

async function handleRelayStream(req, res, reqUrl) {
  if (!RELAY_ENABLED) {
    return sendJSON(res, 503, { error: 'LAN Relay 未启用' });
  }
  const grantId = String(reqUrl.searchParams.get('grant') || '');
  const subUrl = reqUrl.searchParams.get('u');
  const grant = authorizedRelayGrants.get(grantId);
  if (!grant || Date.now() > grant.expiresAt) {
    return sendJSON(res, 403, { error: '代理授权已失效，请重新发起播放' });
  }
  const targetUrl = subUrl ? String(subUrl) : grant.url;
  if (!isPublicHttpUrl(targetUrl)) {
    return sendJSON(res, 403, { error: '拒绝非公网或非法目标地址' });
  }
  const rangeHeader = req.headers.range ? String(req.headers.range) : '';
  const cacheKey = grantId + '|' + targetUrl + '|' + rangeHeader;
  const cached = relaySegmentCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < 60000) {
    bridgeTrafficStats.lanRelayBytes += cached.buf.length;
    bridgeTrafficStats.lanRelayRequests++;
    res.writeHead(200, { 'Content-Type': cached.contentType, 'Content-Length': cached.buf.length, 'X-Relay-Cache': 'HIT' });
    return res.end(cached.buf);
  }

  const upstreamHeaders = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 4.4.2) PanHomeTV-Relay/1.0',
    'Referer': grant.referer
  };
  if (rangeHeader) upstreamHeaders.Range = rangeHeader;

  const fetchOnce = () => new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const mod = u.protocol === 'https:' ? https : http;
    const upReq = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
      timeout: 12000
    }, (upRes) => {
      const chunks = [];
      let total = 0;
      upRes.on('data', (c) => {
        total += c.length;
        if (total > 24 * 1024 * 1024) { upReq.destroy(); reject(new Error('单分片超过大小上限')); return; }
        chunks.push(c);
      });
      upRes.on('end', () => resolve({ status: upRes.statusCode || 502, headers: upRes.headers, body: Buffer.concat(chunks) }));
    });
    upReq.on('timeout', () => { upReq.destroy(); reject(new Error('上游超时')); });
    upReq.on('error', reject);
    upReq.end();
  });

  let upstream;
  try {
    upstream = await fetchOnce();
  } catch {
    try { upstream = await fetchOnce(); } catch (e2) {
      return sendJSON(res, 502, { error: '局域网代理拉取失败：' + e2.message });
    }
  }

  const ct = String(upstream.headers['content-type'] || 'application/octet-stream');
  const isM3u8 = /\.m3u8(\?|$)/i.test(targetUrl) || /mpegurl/i.test(ct);
  if (isM3u8 && upstream.status >= 200 && upstream.status < 300) {
    const text = upstream.body.toString('utf8');
    const rewritten = text.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;
      try {
        const resolved = new URL(trimmed, targetUrl).toString();
        return '/api/relay/stream?grant=' + encodeURIComponent(grantId) + '&u=' + encodeURIComponent(resolved);
      } catch {
        return line;
      }
    }).join('\n');
    const outBuf = Buffer.from(rewritten, 'utf8');
    bridgeTrafficStats.lanRelayBytes += outBuf.length;
    bridgeTrafficStats.lanRelayRequests++;
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': outBuf.length, 'Cache-Control': 'no-cache' });
    return res.end(outBuf);
  }

  if (upstream.status === 200 && upstream.body.length > 0) {
    putRelayCache(cacheKey, upstream.body, ct, grant.deviceId);
  }
  bridgeTrafficStats.lanRelayBytes += upstream.body.length;
  bridgeTrafficStats.lanRelayRequests++;
  const outHeaders = { 'Content-Type': ct, 'Content-Length': upstream.body.length };
  if (upstream.headers['content-range']) outHeaders['Content-Range'] = upstream.headers['content-range'];
  if (upstream.headers['accept-ranges']) outHeaders['Accept-Ranges'] = upstream.headers['accept-ranges'];
  res.writeHead(upstream.status, outHeaders);
  return res.end(upstream.body);
}

function createServer() {
  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const p = reqUrl.pathname;

    try {
      if (p === '/api/vod/status' && req.method === 'GET') return await handleVodStatus(req, res);
      if (p === '/api/vod/auth') return await handleVodAuth(req, res);
      if (p === '/api/vod/trending' && req.method === 'GET') return await handleVodTrending(req, res, reqUrl);
      if (p === '/api/vod/search') return await handleVodSearch(req, res);
      if (p === '/api/vod/detail' && req.method === 'GET') return await handleVodDetail(req, res, reqUrl);
      if (p === '/api/vod/poster' && req.method === 'GET') return await handleVodPoster(req, res, reqUrl);

      // Cloud Mobile Remote Hub endpoints
      if (p === '/api/remote/register') return await handleRemoteRegister(req, res);
      if (p === '/api/remote/pair') return await handleRemotePair(req, res);
      if (p === '/api/remote/poll' && req.method === 'GET') return handleRemotePoll(req, res, reqUrl);
      if (p === '/api/remote/command') return await handleRemoteCommand(req, res);
      if (p === '/api/remote/ack') return await handleRemoteAck(req, res);
      if (p === '/api/remote/status' && req.method === 'GET') return handleRemoteStatus(req, res);
      if (p === '/api/remote/unpair') return await handleRemoteUnpair(req, res);
      if (p === '/api/remote/stt/status' && req.method === 'GET') return handleSttStatus(req, res);
      if (p === '/api/remote/stt') return await handleRemoteStt(req, res, reqUrl);

      // Unified Cloud Cast Receiver & Controller endpoints
      if (p === '/api/cast/command') return await handleCastCommand(req, res);
      if (p === '/api/cast/status') return await handleCastStatus(req, res);
      if (p === '/api/cast/channels') return handleCastChannels(req, res);
      if (p === '/api/cast/traffic' && req.method === 'GET') return handleCastTraffic(req, res);

      // Mode B: Optional Authorized Bounded LAN Relay (requires paired token + explicit session grant; never open proxy)
      if (p === '/api/relay/register' && req.method === 'POST') return await handleRelayRegister(req, res);
      if (p === '/api/relay/stream' && (req.method === 'GET' || req.method === 'HEAD')) return await handleRelayStream(req, res, reqUrl);

      if (p.startsWith('/api/')) {
        return sendJSON(res, 404, { error: '未开放的 API 路径' });
      }

      if ((p === '/remote' || p === '/remote/') && (req.method === 'GET' || req.method === 'HEAD')) {
        return serveStatic(res, '/remote-cloud.html');
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        return serveStatic(res, p);
      }

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      if (!res.headersSent) {
        sendJSON(res, 500, { error: '服务器内部错误' });
      }
    }
  });
}

if (require.main === module) {
  const srv = createServer();
  srv.listen(PORT, BIND_HOST, async () => {
    console.log('Home TV + Same-Origin /api/vod & /remote Hub listening on http://' + BIND_HOST + ':' + PORT);
    console.log('Upstream LibreTV:', LIBRETV_UPSTREAM, '| Server password configured:', !!CONFIGURED_PASSWORD);
    console.log('Direct video playback mode: video streams bypass adapter & ECS completely.');
    if (CONFIGURED_PASSWORD) {
      try {
        const r = await ensureUpstreamSession(false);
        console.log('Persistent upstream LibreTV session:', r.ok ? ('VERIFIED (v' + upstreamState.version + ', ' + upstreamState.defaultSources.length + ' source)') : ('NOT READY: ' + r.error));
      } catch (err) {
        console.log('Persistent upstream LibreTV session: DEFERRED (' + (err && err.message || 'unreachable') + ')');
      }
    }
  });
}

module.exports = {
  createServer,
  isApprovedPosterHost,
  isHotListId,
  validateRemoteCommand,
  validateCastCommand,
  isSafeCastMediaUrl,
  HOT_LISTS
};
