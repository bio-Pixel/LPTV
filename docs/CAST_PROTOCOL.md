# Pan Home TV — Unified Cast Protocol Specification (`v1`)

This document defines the shared casting and control protocol used by:
- **Pan Home TV Web App** (iPad mini 2 / iPad Pro / Desktop browsers)
- **Pan Home Remote** (`/remote` mobile & voice controller)
- **Pan Home TV Cast** (`com.panhometv.cast` native Android 4.4.2 / API 19 receiver)
- **Home TV Cloud Hub** (`home-tv-bridge.js` on Alibaba Cloud)

## 1. Architecture & Bandwidth Policy

- **Control plane only through Alibaba Cloud**: registration, pairing, commands, acknowledgements, channel lists, and playback telemetry.
- **Zero cloud video relaying**: the Android receiver fetches authorized HLS (`.m3u8`) and MP4 media directly from origin media servers.
- **Outbound-only receiver connection**: the Changhong TV connects outbound to Alibaba Cloud over HTTP/HTTPS long-polling (no router port forwarding, no wireless ADB, no Mac required).

## 2. Device Types & Authentication

- Receiver registers with `POST /api/remote/register`:
  ```json
  {
    "clientType": "android-cast-receiver",
    "deviceName": "长虹客厅电视 (CHiQ 55Q2F)",
    "appVersion": "0.1.0"
  }
  ```
- Response includes `deviceId`, `deviceToken` (header `X-Device-Token`), single-use 6-digit `pairCode`, and `pairExpiresAt`.
- Controllers (iPad / phone / web) pair via `POST /api/remote/pair` with `{ "code": "123456" }` -> receives an isolated `remoteToken` (`X-Remote-Token`, 24h TTL).
- Single-use pairing code is immediately rotated on pairing and on explicit unpairing (`POST /api/remote/unpair`).
- Explicit disconnect revokes ONLY the disconnecting controller's `remoteToken`, leaving other controllers and the TV's physical remote unaffected.

## 3. Versioned Command Envelope (`protocolVersion: 1`)

Endpoint: `POST /api/cast/command` (Header: `X-Remote-Token`)

```json
{
  "protocolVersion": 1,
  "commandId": "cmd_1733890000_ab12cd",
  "expiresAt": 1733890060000,
  "action": "play",
  "payload": {
    "mediaType": "live",
    "mediaUrl": "https://authorized-media.example/live.m3u8",
    "backupUrls": ["https://backup.example/live.m3u8"],
    "title": "CCTV-1",
    "channelId": "live:CCTV-1",
    "channelNumber": 1,
    "startPosition": 0
  }
}
```

For VOD (`mediaType: "vod"`), `payload` additionally carries:
- `vodId`: movie or series identifier
- `episodeId` / `episodeIndex` / `episodeTitle` / `totalEpisodes`
- `sourceId` / `sourceName`
- `startPosition` (seconds)
- `episodes` (optional bounded queue of upcoming episode URLs so TV auto-next works even if phone/iPad locks)

### Supported Actions (Strict Allowlist)
| Action | Description |
| :--- | :--- |
| `play` | Load and play authorized `mediaUrl` (`http://` or `https://` only) |
| `pause` | Pause active media |
| `resume` | Resume active media |
| `stop` | Explicitly stop playback and return receiver to standby |
| `seek` | Seek to `{ positionSec }` or `{ deltaSec }` (VOD/seekable only) |
| `changeChannel` | Switch live TV by `{ channelNumber }` or `{ channelName }` or `{ delta: 1\|-1 }` |
| `nextEpisode` | Advance to next episode in receiver queue |
| `previousEpisode` | Return to previous episode |
| `selectEpisode` | Jump to `{ episodeIndex, mediaUrl, episodeTitle }` |
| `switchSource` | Switch to `{ sourceIndex, mediaUrl, sourceName }` |
| `setVolume` | Set `{ delta: 1\|-1 }` or `{ level: 0..100 }` via Android `AudioManager` |
| `getStatus` | Request immediate telemetry push |

## 4. Command Receipt vs. Confirmed Playback

1. **Command Receipt (`POST /api/remote/ack`)**: Receiver confirms it received and accepted `commandId`. **Controllers MUST NOT stop local playback on receipt alone.**
2. **Playback Telemetry (`POST /api/cast/status`, polled by controller via `GET /api/cast/status`)**:
   ```json
   {
     "protocolVersion": 1,
     "playerState": "PLAYING",
     "mediaType": "live",
     "title": "CCTV-1",
     "episodeTitle": "",
     "episodeIndex": 0,
     "totalEpisodes": 0,
     "sourceName": "线路 1",
     "sourceIndex": 0,
     "positionSec": 12,
     "durationSec": 0,
     "seekable": false,
     "buffering": false,
     "recoveryAttempts": 0,
     "errorCode": 0,
     "errorMessage": "",
     "videoWidth": 1920,
     "videoHeight": 1080,
     "wifiDbm": -54,
     "freeRamMb": 168
   }
   ```
3. Controllers stop local video decoding **only after** `playerState === "PLAYING"` is confirmed (and preserve local playback if receiver reports `FAILED` or times out).

## 5. Security Validation Rules

All commands are validated server-side and on-device:
- Reject missing/invalid `X-Remote-Token` (`401`) or unpaired device (`403`).
- Reject `protocolVersion !== 1` or actions outside the 12-action allowlist (`400`).
- Reject duplicate `commandId` within the 5-minute replay window (`409`) and expired `expiresAt` (`400`).
- Reject any `mediaUrl` whose scheme is not `http:` or `https:`, or targeting loopback (`127.0.0.1`, `localhost`), link-local (`169.254.*`), or Alibaba Cloud metadata (`100.100.100.200`).
- Never disable TLS certificate validation in the Android client.
- **Android 4.4.2 TLS Limitation**: Android API 19's default system trust store lacks modern ISRG Root X1 (Let's Encrypt) and disables TLS 1.2 by default unless explicitly enabled via `SSLSocketFactory`. Pan Home TV Cast enables TLS 1.2 via a custom `Tls12SocketFactory` without disabling certificate verification; if an HTTPS endpoint uses a root CA absent from Android 4.4.2's 2014 trust store, the diagnostic screen reports the exact `SSLHandshakeException` / `CertPathValidatorException` clearly rather than silently bypassing SSL.


## 6. Persistent Session, Millisecond Telemetry & LIVE/VOD State Separation (`v1.1` Compatible)

- **Persistent Playback Target (`LOCAL` vs `CAST`)**: Controllers persist `{ activeReceiver, castSessionId, sequenceId }` and route all live channel switches, VOD episode selections, source switches, seek, pause/resume, and voice commands through the active target without re-prompting for Cast.
- **Millisecond Units**: `seek` accepts `positionMs` / `deltaMs` (while preserving `positionSec` / `deltaSec` for backward compatibility); `play` accepts `startPositionMs`; `/api/cast/status` reports `positionMs`, `durationMs`, `mediaSessionId`, `statusTimestamp`, and `seekable`.
- **Command Sequencing**: Envelopes include monotonic `sequenceId` and `castSessionId` so rapid channel/episode changes never let obsolete commands override the latest selection.
- **Strict Media-Type State Messages**:
  - `live`: `正在连接直播…`, `正在缓冲…`, `正在恢复直播连接…`, `正在尝试备用直播源…`
  - `vod`: `正在加载影片…`, `正在加载第X集…`, `正在缓冲…`, `正在调整播放进度…`, `正在恢复视频播放…`, `正在切换播放源…`, `即将播放下一集…`


## 7. Seamless Source Switching, `clearPlayback` & Four Distinct Control Actions (`v1.2`)

- **Latest-Request-Wins Coalescing**: When a new `play`, `clearPlayback`, or `stop` command arrives, obsolete unconsumed `play`/`seek`/`switchSource`/`selectEpisode` commands are pruned from the queue. All callbacks validate `operationSeq` / `mediaSessionId`.
- **`preservePaused`**: When switching VOD sources while paused, `play` carries `preservePaused: true` + authoritative `startPositionMs` so the receiver seeks to the exact position and stays `PAUSED`.
- **Authoritative Context Restore**: `GET /api/cast/status` returns `activeMedia` (`poster`, `vodId`, `episodes`, `sources`) alongside live `castStatus`, allowing any refreshed browser or secondary controller to reconstruct the full VOD Cast Console.
- **Four Distinct Actions**:
  1. `暂停播放` (`pause`): Pauses current media on TV.
  2. `停止播放并清空` (`clearPlayback`): Stops TV playback, releases `MediaPlayer`, clears active media & episode queue, returns TV to standby, sets controller to empty state, **while keeping TV paired and active Cast target connected** (watch history preserved).
  3. `停止投屏` (`stop`): Stops TV playback and exits Cast target back to `LOCAL`.
  4. `解除配对` (`POST /api/remote/unpair`): Revokes controller's server-side token and clears saved pairing.
