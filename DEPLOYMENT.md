# Home TV 2.0 — Independent Deployment & Remote Maintenance Guide

Home TV is a **100% static web application** designed so an **iPad mini 2 (iOS 12.5.8)** works as an independent living-room television box while **your Mac is completely turned off**.

---

## 1. Three-Layer Independent Architecture

| Layer | Responsibility | Runs When Watching TV? |
|---|---|---|
| **1. Source Management (GitHub)** | Version control for HTML/CSS/ES5 JS and `data/channels.json` + `data/version.json` | No (only used during edits/updates on Mac) |
| **2. Static Hosting (Production URL)** | Serves lightweight static files (~120 KB total) over HTTP/HTTPS to the iPad | Only when loading/updating app shell (cached offline via Service Worker + `localStorage`) |
| **3. Media Delivery (Original Servers)** | Delivers HLS/MP4 streams directly to iPad Safari / VLC | Yes — direct connection from iPad, zero Mac proxy |

> **Security Rule**: Before pushing to a public GitHub repository, inspect `data/channels.json`, `catalog.js`, and `data/channels.m3u`. **Never commit** private tokens, personal auth keys, private NAS credentials, or personal backup files (`*backup*.json` is already ignored in `.gitignore`). If your channel list contains personal/signed links, use a **private repository** or host `data/channels.json` only on your home LAN NAS/router.

---

## 2. Deployment Options (Mainland China / No-VPN Friendly)

Because GitHub Pages (`*.github.io`) and `raw.githubusercontent.com` can be intermittent or unreachable from mainland China without a VPN, **Home TV decouples GitHub from production hosting**. Choose the hosting option that works reliably on your actual home broadband (verify directly on the iPad without VPN):

### Option A — Home Router / Home NAS Static Web Server (Zero Cloud Cost, LAN Direct)
- Best for 100% reliability without VPN and for keeping personal channel lists strictly inside your home Wi-Fi.
- Enable the static web server on your NAS or router and copy the static files listed below into its web root.
- Open `http://<NAS-LAN-IP>/` on the iPad Safari and add to Home Screen.
- Advantage: HTTP page + HTTP/HTTPS IPTV streams avoid HTTPS mixed-content blocking! (Note: iOS 12 Service Worker requires HTTPS, so on HTTP LAN the app relies on `localStorage` for channel database caching.)

### Option B — Mainland-Friendly Static Hosting Connected to GitHub
Connect your GitHub repository (private or public) to a static hosting provider with mainland China edge nodes or accessible routes (check provider terms, custom domain, ICP filing, and TLS 1.2 compatibility for iOS 12):
- **Tencent Cloud EdgeOne Pages / COS Static Website** (GitHub-connected or CLI upload)
- **Alibaba Cloud ESA Pages / OSS Static Website**
- **Cloudflare Pages** (connect GitHub repo, set build command empty, publish root directory — test direct connectivity on your home ISP without VPN, as routes vary by ISP/region)

### Option C — GitHub Pages (Included Workflow)
This repository already includes [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml).
1. Create a GitHub repository (confirm visibility before pushing).
2. Push to `main`.
3. In GitHub repo **Settings → Pages → Source**, select **GitHub Actions**.
4. The workflow assembles a clean static bundle (excluding `.dev/`, `tests/`, `.DS_Store`, and private backups) and publishes it automatically.
5. **Important**: Test accessibility from your iPad on home Wi-Fi **without VPN**. If `*.github.io` is slow or blocked, use Option A or Option B and point Home TV's Update Source URL to that host.

---

## 3. Production Static File Manifest

Upload these files preserving directory structure:

```text
index.html
style.css
manifest.json
icon.png
service-worker.js
remote.html
wifi-remote.html
i18n.js
core.js
catalog.js
resolver.js
deletions.js
app.js
updater.js
tv.js
ui.js
keys.js
pair.js
movies.js
household.js
data/
├── version.json
├── channels.json
├── channels.m3u
└── config.json
channels/README.md
scanner/README.md
```

---

## 4. Remote Channel Database Update Workflow

Once deployed, you can maintain channels from your Mac without touching the iPad's files:

1. Edit `data/channels.json` (and optionally sync `data/channels.m3u` and `catalog.js`).
2. Bump `channelVersion` and `updatedAt` in `data/version.json` (e.g., `"family-74-v2.1"`).
3. `git commit` and `git push` to GitHub → your static host publishes the updated `data/` files.
4. On the iPad, open **Home TV → Settings (gear icon) → 频道与更新 → 检查更新** (or tap the subtle top-right update badge on the Home screen).
5. Tap **下载并合并频道库**.

### Non-Destructive Update Guarantees
When updating channels, Home TV automatically:
- Saves a snapshot of your current working channels to `home-tv-last-good-channels` before merging (1-click **恢复上次可用频道库** rollback).
- **Never overwrites**: Favorites (`home-tv-v1`), Watch History, User-Added Channels, Custom Channel Numbers (`home-tv-custom-numbers`), User-Deleted Channel Preferences (`home-tv-deleted-channels`), Remote Key Mappings (`tv-keys`), or UI Settings.
- **Offline/Failure Recovery**: If the hosting server is unreachable or returns invalid JSON, Home TV keeps your cached channel database untouched.

### Configurable Hosting / Mirror URL
In **Settings → 频道与更新 → 静态托管与更新源地址**, you can leave the field blank (uses same-origin `./data/`, recommended) or specify any external HTTP(S) mirror base URL hosting `data/version.json` and `data/channels.json` (must allow CORS `Access-Control-Allow-Origin` if cross-origin).

---

## 5. Offline Application Shell & iOS 12.5.8 Caveats

- `service-worker.js` caches only the lightweight application shell (HTML, CSS, JS, icons, `data/version.json`, `data/channels.json`).
- **Live video streams (`.m3u8`, `.ts`, `.mp4`, cross-origin URLs) are NEVER cached.**
- **iOS 12 Limitations**:
  - Service Workers only activate over **HTTPS** (or `localhost`). On HTTP LAN deployments, Service Worker is gracefully skipped and channel data remains cached in `localStorage`.
  - iOS Safari may evict cached web app storage if the device is low on storage or unused for weeks. Always keep a periodic JSON backup via **Settings → 导入与备份 → 导出完整备份**.
  - **HTTPS Mixed Content**: If Home TV is hosted on `https://`, Safari 12 will block plain `http://` IPTV streams. Either use HTTPS stream sources, open them via **用 VLC 打开**, or host Home TV on HTTP inside your trusted home LAN.
