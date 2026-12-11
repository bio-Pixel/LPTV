# LibreTV — iOS 12.5.8 Compatibility Investigation Report

**Date**: 2026-12-10
**Target Device**: iPad mini 2 · iOS 12.5.8 · Safari 12.1.2 / WebKit 605.1.15
**Audited Deployment**: `http://8.145.55.35:8080/` (LibreTV `v2.24.3`, Next.js `15.1.0`, React `19.0.0`)

---

## 1. Evidence Status (Honest Distinction)

- **Collected Evidence (Direct Read-Only Inspection)**:
  - Live HTTP responses and all 17 client JavaScript chunks from `http://8.145.55.35:8080/` were inspected using an iPad iOS 12.5.8 Safari User-Agent.
  - Upstream `LibreSpark/LibreTV` `package.json` and `next.config.ts` were verified.
  - Live configured VOD source (`https://www.hongniuzy2.com/api.php/provide/vod`) and a sample HLS manifest (`https://hn.bfvvs.com/play/.../index.m3u8`) were inspected read-only.
- **Not Yet Collected**:
  - **Direct Safari Web Inspector console stack trace from the physical iPad mini 2 has not yet been captured.** Therefore, while the incompatible syntax and APIs listed below are **confirmed present in the live production bundles**, the exact first runtime exception thrown inside iPad Safari should still be treated as *strongly evidenced, pending physical Web Inspector log confirmation*.

---

## 2. Live Bundle Audit Findings (`http://8.145.55.35:8080/`)

The SSR HTML (`8.8 KB`) loads **17 client JS chunks (~700 KB total)** without legacy transpilation targets. Static inspection of the live served chunks revealed multiple features unsupported by **iOS 12.5.8 (Safari 12.1.2 / WebKit 605.1.15)**:

| Live Production Chunk | Size | Unsupported Feature Observed | Minimum iOS Safari Required | Likely Failure Mode on iOS 12.5.8 |
|---|---:|---|---|---|
| `605-55d117944d7e8f66.js` | 112 KB | Optional chaining (`?.`), nullish coalescing (`??`) | **iOS 13.4** | Immediate JS parse `SyntaxError` |
| `412-addc5cde8b6b3914.js` | 10 KB | Optional chaining (`?.`), nullish coalescing (`??`) | **iOS 13.4** | Immediate JS parse `SyntaxError` |
| `266-8ace7261ddb98988.js` | 8 KB | Optional chaining (`?.`), nullish coalescing (`??`) | **iOS 13.4** | Immediate JS parse `SyntaxError` |
| `page-30a723e15f8316e3.js` | 33 KB | Optional chaining (`?.`) | **iOS 13.4** | Page bundle fails to parse |
| `polyfills-42372ed130431b0a.js` | 110 KB | Nullish coalescing (`??`), `Object.hasOwn` | **iOS 13.4 / 15.4** | Polyfill bundle itself fails to parse |
| `255-19006f0c93e97bab.js` | 169 KB | `Array.prototype.at`, `Object.hasOwn` | **iOS 15.4** | Runtime `TypeError` during React/Next execution |
| `598-49c000803b3cfc97.js` | 79 KB | `AbortSignal.timeout`, `Object.hasOwn` | **iOS 16.0 / 15.4** | Runtime `TypeError` during API fetch |

Additionally, `package.json` confirms LibreTV 2.24.3 ships **Next.js 15.1.0**, **React 19.0.0**, **ArtPlayer 5**, **hls.js 1.5**, **Dexie 4**, and **TanStack Query 5**. None of these target Safari 12 / ES5. When client hydration or page execution fails in Next.js App Router, the framework renders its global error boundary (`A critical application error has occurred. Please refresh the page and try again.`).

### Conclusion on Frontend Architecture
Patching Next.js 15 / React 19 to support iOS 12.5.8 is impractical and fragile. Keeping the existing LibreTV deployment untouched for Mac/modern browsers while building an **independent pure ES5 + native HTML5/CSS lightweight VOD app** is the cleanest, lowest-risk solution.

---

## 3. Configured VOD Source & Media Decoding Audit (Separate from Frontend)

Inspecting `http://8.145.55.35:8080/api/status` confirmed:
- `passwordRequired: true`
- `defaultSources`: `[{ key: "env_0", name: "红牛资源", url: "https://www.hongniuzy2.com/api.php/provide/vod" }]`
- No `Access-Control-Allow-Origin` header is sent by LibreTV's `/api/status`.

Inspecting `https://www.hongniuzy2.com/api.php/provide/vod` confirmed standard Apple CMS JSON format:
- **Search / List**: `?ac=list&wd=<keyword>&pg=<page>` returns `{ code, page, pagecount, total, list: [{ vod_id, vod_name, type_name, vod_remarks, vod_play_from, ... }] }`.
- **Detail**: `?ac=videolist&ids=<vod_id>` returns full metadata plus **two source groups** separated by `$$$`:
  1. `hnyun`: HTML web player pages (`https://hn.bfvvs.com/play/<id>`) — **NOT playable in native `<video>`**.
  2. `hnm3u8`: Direct HTTPS HLS playlists (`https://hn.bfvvs.com/play/<id>/index.m3u8`) — **playable directly in native Safari `<video>`**.

Inspecting one sample `hnm3u8` manifest (`https://hn.bfvvs.com/play/bkRoYjra/index.m3u8`):
- `HTTP/2 200`, `content-type: application/vnd.apple.mpegurl`, `access-control-allow-origin: *`
- Standard `#EXT-X-VERSION:3` with `AES-128` (`URI="enc.key"`) and MPEG-TS (`.ts`) segments over HTTPS.
- Edge cache header (`ohc-cache-hit: hrb4ct70`) indicates direct mainland China CDN delivery without needing Alibaba Cloud proxying.

### Real-Device Decoding Caveat (Must Be Verified on iPad mini 2)
Even though the frontend is 100% ES5 and HLS v3 + AES-128 is natively supported by iOS 12 Safari:
- Individual titles may vary in video codec (H.264 High@L4.1 vs HEVC/H.265, which iPad mini 2 A7 cannot hardware-decode), audio codec, bitrate, or TLS cipher suite on non-standard segment ports (e.g., `:65`).
- Therefore, **frontend compatibility and media decoding compatibility must be verified separately on the physical iPad mini 2**, with **VLC (`vlc-x-callback://`)** preserved as an instant fallback.

---

## 4. Phase 1 ECS Server Inspection Status (Awaiting SSH Credentials)

SSH credentials to Alibaba Cloud ECS (`8.145.55.35`) have not yet been provided. Once SSH access is available (or run directly by you), execute the read-only pre-flight checks in [SECURITY_AND_DEPLOY.md](SECURITY_AND_DEPLOY.md) before starting the independent `home-tv-vod-lite` container.
