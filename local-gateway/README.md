# Pan Home Gateway (Intel i3 Local Resolver & LAN Prebuffer)

Lightweight zero-dependency Node.js gateway for your home LAN Intel Core i3 laptop (`192.168.10.70:8081`).

## Features
- **LAN-Only Security**: Accepts requests strictly from local network (`192.168.*`, `10.*`, `172.16-31.*`, `127.0.0.1`). Never expose port 8081 to the public internet.
- **Local LibreTV v2.24.3 Adapter**: Authenticates server-side against `http://127.0.0.1:8080` using `LOCAL_LIBRETV_PASSWORD` from `.env` (never exposed to frontend or Git).
- **Mode B (Local LAN Relay)** & **Mode C (Local LAN Prebuffering)**: Scoped per-session HLS/MP4 relay with `#EXTINF`-based prefetching (`fast` 5s / `balanced` 15s / `stable` 30s / `extended` 60s), HTTP Range support, persistent HTTP/HTTPS connection pooling, and bounded RAM cache (default 128 MB).

## Quick Setup on Intel i3 Laptop

### 1. Prepare `.env`
```bash
cd local-gateway
cp .env.example .env
# Edit .env and set LOCAL_LIBRETV_PASSWORD=<your local LibreTV password>
```

### 2. Run via Docker (Recommended if Docker is already running LibreTV)
```bash
cd local-gateway
docker compose up -d
curl http://127.0.0.1:8081/api/gateway/health
```

### 3. Or Run Directly via Node.js (Windows / Linux)
- **Windows**: Double-click `start-windows.bat` (or run `node local-gateway.js` in PowerShell).
- **Linux**: `chmod +x start-linux.sh && ./start-linux.sh` (or install `pan-home-gateway.service` via systemd for auto-start on reboot).

## Recommended Network & Power Settings
1. **DHCP IP Reservation**: In your router's LAN DHCP settings, bind the Intel i3 laptop's MAC address to static IP `192.168.10.70`.
2. **Ethernet**: Connect the i3 laptop to the router via Ethernet cable where practical (TV can stay on Wi-Fi).
3. **Screen-Off Without Sleep**:
   - **Windows**: Power Options → "When plugged in, turn off screen after 5 min", "Put computer to sleep: Never" (and optionally set "When I close the lid (Plugged in): Do nothing").
   - **Linux**: `systemd-inhibit --what=idle:sleep node local-gateway.js` or configure `HandleLidSwitchExternalPower=ignore` in `/etc/systemd/logind.conf`.

## Local Access URLs
- Same-origin Home TV (recommended at home): `http://192.168.10.70:8081/`
- Gateway Health Check: `http://192.168.10.70:8081/api/gateway/health`
- Gateway Stats: `http://192.168.10.70:8081/api/lan/stats`

## Rollback / Stop
- Docker: `docker compose down`
- Node.js: Stop the process (`Ctrl+C` or `systemctl stop pan-home-gateway`). Pan Home TV automatically falls back to Alibaba Cloud (`http://8.145.55.35:8081/`) when the laptop is off.
