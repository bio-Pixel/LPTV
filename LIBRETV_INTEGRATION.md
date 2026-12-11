# Home TV — Verified LibreTV v2.24.3 Same-Origin `/api/vod/*` Adapter & Security Architecture

## 1. Verified LibreTV v2.24.3 Upstream Contract

Audited directly against LibreTV v2.24.3 source (`/tmp/libretv-2.24.3`, commit `f1e98e9d0977bd135ac125c7cabe86ebdca89935`) and tested live against `http://8.145.55.35:8080`:

| Upstream Endpoint | Method | Auth | Verified Live Behavior |
|---|---|---|---|
| `/api/auth` | `POST` | Public (rate-limited) | Body `{ "password": "..." }` → `HTTP 200` `{ "success": true }`, sets `HttpOnly; SameSite=Lax` cookie `ltv_session`. |
| `/api/auth` | `GET` | `ltv_session` Cookie | Verifies active session → `HTTP 200` `{ "success": true, "verified": true }`. |
| `/api/status` | `GET` | Public / Cookie | Returns `{ passwordRequired: true, verified: true/false, version: "2.24.3", defaultSources: [SourceConfig] }`. |
| `/api/hot-list?id=<id>` | `GET` | `ltv_session` Cookie | Verified trending lists (`douban_movie_weekly`, `douban_tv_chinese`, `douban_tv_global`, `douban_show_chinese`, `douban_show_global`, `baidu_teleplay`). Returns `{ items: [{ id, title, cover, rating?, isTv }] }`. Poster field is `cover`. Returns `400` on invalid ID, `401` if unauthenticated, `503` if password unconfigured, `502` if upstream 60s API fails. |
| `/api/search` | `POST` | `ltv_session` Cookie | Non-streaming JSON `{ wd, sources: SourceConfig[], filterAdult: true }` → `{ list: SearchResultItem[], failures: [] }`. |
| `/api/detail?id=<vodId>&source=<JSON>` | `GET` | `ltv_session` Cookie | `source` is URL-encoded JSON `SourceConfig` (`{ key, name, url, detail?, isAdult? }`). Returns `{ episodes: string[], videoInfo: VideoInfo }`. |

---

## 2. Same-Origin Backend Adapter (`/api/vod/*`) with Persistent Upstream Session

Home TV implements a zero-dependency Node.js adapter in [home-tv-bridge.js](home-tv-bridge.js):

```text
Home TV ES5 Frontend (iPad mini 2 / iOS 12.5.8)
  ──(relative /api/vod/*)──▶ home-tv-bridge.js (persistent ltv_session HTTP cookie)
                                  ──(authenticated JSON)──▶ LibreTV v2.24.3
  ──(direct HTTPS .m3u8/.mp4)──▶ Authorized Origin Media CDN (zero ECS video proxy!)
```

### Internal Relative Routes Exposed by `home-tv-bridge.js`
| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/vod/status` | `GET` | Public | Reports `version`, `verified`, `upstreamVerified`, verified `defaultSources`, and the 6 supported `hotLists`. |
| `/api/vod/auth` | `POST` / `GET` / `DELETE` | Public / Session | Authenticates browser (`htv_vod_session` `HttpOnly; SameSite=Lax` cookie, constant-time SHA-256 check, 10/10m rate limit) and ensures persistent upstream `ltv_session` is verified via `GET /api/auth`. |
| `/api/vod/trending?id=<hotListId>` | `GET` | `htv_vod_session` | Validates `id` against the 6 verified `HOT_LIST_IDS` (`400` on invalid ID), calls upstream `GET /api/hot-list?id=...` reusing persistent `ltv_session`, returns exact HTTP status codes (`400`/`401`/`502`/`503`) without mislabeling errors as CORS. |
| `/api/vod/search` | `POST` | `htv_vod_session` | Accepts `{ wd, sourceKey? }`, injects ONLY server-approved `defaultSources` (`SourceConfig` from `/api/status`, preventing client SSRF), calls non-streaming `POST /api/search`. |
| `/api/vod/detail?id=<vodId>&sourceKey=<key>` | `GET` | `htv_vod_session` | Resolves `sourceKey` from server-approved `defaultSources`, serializes `source` JSON for upstream `GET /api/detail`, returns `{ episodes, videoInfo }`. |
| `/api/vod/poster?url=<encoded>` | `GET` | `htv_vod_session` | Image-only poster bridge allowlisted strictly to `*.doubanio.com`, `doubanio.viki.moe`, `*.bdstatic.com`, `hongniuzyimage.com` (`image/*` MIME, `<= 512 KB`). Rejects all video/other hosts with `HTTP 403`. |

- Unexposed routes (including `/api/proxy`) return `HTTP 404`.
- Direct playback only: video streams (`.m3u8` / `.mp4`) bypass the adapter and Alibaba Cloud ECS completely.

---

## 3. Running & Independent Production Protection

### Local / LAN Launch
```sh
cd /Users/panxu/Documents/Antigravity/home-tv-ui
LIBRETV_BASE_URL=http://8.145.55.35:8080 PORT=8091 node home-tv-bridge.js
```
Store `LIBRETV_PASSWORD` only in a `chmod 600` gitignored `.env` (or server environment variable) — never in frontend JS, HTML, README, or GitHub. For LAN iPad testing, add `BIND_HOST=0.0.0.0`.

### Production ECS Protection
- Never stop, restart, or modify Shiny (`:3838`), Nginx website configs, Docker daemon, or `/opt/libretv`.
- For Mac-independent production use, run `home-tv-bridge.js` as a dedicated low-resource container (`0.25 CPU / 128 MB RAM`) talking to LibreTV over internal loopback/container network (`http://127.0.0.1:8080` or `http://libretv:8080`) so credentials never traverse public unencrypted HTTP.
