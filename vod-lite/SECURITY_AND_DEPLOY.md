# Home TV VOD Lite — Isolated Deployment, Security & Verification Runbook

**Status**: Phase 1–3 implementation and local automated/browser testing are **COMPLETE**. Phase 4 (Alibaba Cloud ECS deployment) and Phase 5–6 (physical iPad mini 2 & post-deployment ECS verification) are **READY TO EXECUTE** once SSH credentials are provided or run directly by you.

---

## 1. Strict Server Protection Guarantees (Shiny `:3838` & LibreTV `:8080`)

This deployment package is strictly isolated:
- **Independent directory**: `/opt/home-tv-vod-lite` (never touches `/opt/libretv`, Shiny app files, R environments, or Nginx configs).
- **Independent Docker container**: `home-tv-vod-lite` (strict resource caps: **`0.25 CPU`**, **`128 MB RAM`**, `read_only: true`, `no-new-privileges: true`, non-root `node` user).
- **Independent port**: `8089` (configurable via `.env` `HOST_PORT`, completely separate from Shiny `3838` and LibreTV `8080`).
- **Zero changes** to Shiny (`3838`), Nginx, Docker daemon, system packages, or unrelated containers.

---

## 2. Phase 1 — Read-Only ECS Pre-Flight Inspection (Run Before Deploy)

Execute these read-only commands on your Alibaba Cloud ECS (`8.145.55.35`) before deploying:

```bash
# 1. OS, CPU, RAM, Disk
uname -a
uptime
free -h
df -h / /opt

# 2. Verify Shiny (:3838) and LibreTV (:8080) are healthy BEFORE touching anything
curl -sS -o /dev/null -w "Shiny :3838 HTTP %{http_code}\n" http://127.0.0.1:3838/
curl -sS http://127.0.0.1:8080/api/status && echo ""

# 3. Inspect existing Docker containers (read-only)
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# 4. Verify port 8089 is free (if occupied, pick another free port in .env)
ss -tlnp | grep -E ':(3838|8080|8089)\b' || echo "Port 8089 is free"

# 5. Inspect Nginx sites (read-only; DO NOT edit or restart)
ls -la /etc/nginx/conf.d/ /etc/nginx/sites-enabled/ 2>/dev/null || true
```

---

## 3. Phase 4 — Isolated Production Deployment

### Step 1: Copy `vod-lite/` to `/opt/home-tv-vod-lite`
From your Mac (never copy `.env` if created locally):
```bash
rsync -av --exclude='.env' --exclude='tests/' \
  /Users/panxu/Documents/Antigravity/home-tv-ui/vod-lite/ \
  <user>@8.145.55.35:/opt/home-tv-vod-lite/
```

### Step 2: Configure Password Privately on ECS
On the ECS server:
```bash
cd /opt/home-tv-vod-lite
cp .env.example .env
chmod 600 .env
nano .env
```
Set a strong `VOD_PASSWORD` (minimum 6 characters; you may reuse your LibreTV password or choose a separate one). Optionally set `ALLOWED_ORIGINS` to your Home TV origin (e.g., `http://192.168.10.51:8080`) if calling the API cross-origin from Home TV.

### Step 3: Build & Start ONLY the Independent `home-tv-vod-lite` Container
```bash
cd /opt/home-tv-vod-lite
docker compose up -d --build
```

> **Firewall / Security Group Note**: If accessing directly via `http://8.145.55.35:8089/`, verify whether your Alibaba Cloud Security Group permits TCP `8089` (ideally restricted to your home IP or served via a future dedicated HTTPS subdomain). Do **not** open broad port ranges.

### Expected Access URLs (Two Parallel VOD Experiences)
1. **Modern browsers / Mac (unchanged)**: `http://8.145.55.35:8080/` (`libretv` container)
2. **Legacy iPad mini 2 (iOS 12.5.8) & Home TV**: `http://8.145.55.35:8089/` (`home-tv-vod-lite` container)

---

## 4. Home TV Integration Instructions

You can use `vod-lite` with Home TV in two seamless ways:
1. **Inside Home TV's Online Movies (`在线影视`) module**:
   - Open Home TV → **Settings → LibreTV 影视**
   - Set **LibreTV 服务地址** to `http://8.145.55.35:8089` (with `ALLOWED_ORIGINS` set in `/opt/home-tv-vod-lite/.env` to match Home TV's origin, OR deploy both on the same origin!)
   - Home TV's `libretv.js` automatically detects `app: "home-tv-vod-lite"`, uses its restricted `/api/search` & `/api/detail` endpoints, and plays direct `.m3u8` URLs natively!
2. **Standalone iOS 12 Web App Link**:
   - Open `http://8.145.55.35:8089/?home=<your-home-tv-url>` on iPad mini 2. The top-left `← 返回 Home TV` button returns directly to Home TV.

---

## 5. HTTPS & Mixed-Content Recommendations (Without Touching Existing Nginx)

- If Home TV is hosted on **HTTP** (e.g., home NAS `http://192.168.x.x/`) and `vod-lite` is on `http://8.145.55.35:8089/`, there is no mixed-content conflict — however, passwords travel over HTTP, so only authenticate on trusted networks.
- If Home TV is hosted on **HTTPS**, Safari 12 blocks `https://` → `http://8.145.55.35:8089/` requests (mixed content).
- **Recommended Zero-Risk HTTPS Path (requires your explicit authorization before touching Nginx)**: Add a separate new domain/subdomain (e.g. `vod.yourdomain.com`) with a TLS 1.2+ certificate in an isolated new config file proxying to `127.0.0.1:8089`, set `BIND_ADDR=127.0.0.1` and `COOKIE_SECURE=true` in `/opt/home-tv-vod-lite/.env`, and leave existing Shiny (`:3838`) Nginx site configs completely untouched.

---

## 6. Security Assessment & Expected Resource Footprint

| Control | Implementation | Verification |
|---|---|---|
| **Password Auth** | Fail-closed when `VOD_PASSWORD` unset; constant-time SHA-256 (`timingSafeEqual`); `HttpOnly; SameSite=Lax` HMAC-SHA256 cookie | Automated test PASS |
| **Brute-Force Defense** | 10 failed auth attempts / 10 min per IP → `429` | Implemented in `server.js` |
| **API Rate Limit** | 60 API requests / min per IP → `429` | Implemented in `server.js` |
| **Anti-SSRF & Allowlist** | Client never passes URLs; DNS lookup blocks `127/8`, `::1`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, and Alibaba Cloud metadata `100.100.100.200` | Automated test PASS |
| **Zero Open Video Proxy** | `/api/proxy/*` does not exist (`404`); iPad fetches `.m3u8` / `.ts` directly from media CDN (`hn.bfvvs.com`) | Automated + Browser test PASS |
| **Container Isolation** | Non-root `node` user, `read_only: true`, `no-new-privileges: true`, `0.25 CPU`, `128 MB RAM` cap | Defined in `compose.yaml` |

**Estimated Runtime Resource Usage**:
- Idle RAM: ~25–35 MB (hard limit: `128 MB` out of `8 GiB` total = 1.5%)
- CPU: <1% idle, brief spikes <5% during JSON parsing (hard limit: `0.25 CPU` out of `4 vCPU`)
- Disk: ~130 MB (`node:20-alpine` image + ~35 KB app files)
- ECS Public Bandwidth: Metadata JSON only (~5–20 KB per search; **0 bytes of video traffic**)

---

## 7. Phase 5 — Physical iPad mini 2 (iOS 12.5.8) Testing Checklist (Pending Real Device)

Desktop Chromium tests passed (`0` console errors), but **real iPad mini 2 hardware verification is still required**:
- [ ] Open `http://8.145.55.35:8089/` in iPad mini 2 Safari (iOS 12.5.8) — confirm page loads cleanly with zero crash/error screen.
- [ ] Enter password and confirm login succeeds and persists across page refresh.
- [ ] Search Chinese title (e.g. `熊出没`), confirm fast rendering with posters OFF and ON.
- [ ] Open a title detail page, verify `hnm3u8 · 原生 HLS` is selected first and episodes are easy to tap / navigate via Bluetooth remote.
- [ ] Tap Episode 1 — verify **native inline HLS video + audio decoding** on iPad mini 2 hardware (separate from frontend compatibility!).
- [ ] Tap **全屏播放** (`webkitEnterFullscreen`), verify fullscreen playback and clean exit.
- [ ] Test **用 VLC 打开** fallback on an incompatible or slow stream.
- [ ] Switch episodes 5+ times and tap **← 返回选集** — verify memory remains stable and audio stops immediately.
- [ ] Tap **← 返回 Home TV** — confirm clean return to Home TV launcher.

---

## 8. Phase 6 — Post-Deployment Verification & Instant Rollback

### Post-Deployment Verification Commands (Run on ECS After `docker compose up -d`)
```bash
# Confirm Shiny (:3838) and LibreTV (:8080) remain 100% healthy & untouched
curl -sS -o /dev/null -w "Shiny :3838 HTTP %{http_code}\n" http://127.0.0.1:3838/
curl -sS http://127.0.0.1:8080/api/status && echo ""

# Confirm new VOD Lite (:8089) is healthy & unauthenticated search is blocked (401)
curl -sS http://127.0.0.1:8089/api/status && echo ""
curl -sS -o /dev/null -w "Unauth search HTTP %{http_code}\n" "http://127.0.0.1:8089/api/search?wd=test"

# Check CPU, RAM & Disk usage
docker stats --no-stream home-tv-vod-lite libretv
df -h / /opt
```

### Zero-Impact Rollback (Removes ONLY `home-tv-vod-lite`)
```bash
cd /opt/home-tv-vod-lite
docker compose down --rmi local
# Optional: rm -rf /opt/home-tv-vod-lite
```
This leaves Shiny (`:3838`), Nginx, Docker daemon, and existing LibreTV (`:8080`) completely untouched.
