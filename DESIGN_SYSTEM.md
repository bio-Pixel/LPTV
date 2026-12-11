# Home TV — TV-First Design System & Architecture

## 1. Design Philosophy

Home TV UI Edition is designed as a **10-foot living-room television operating system** for an iPad mini 2 (iOS 12.5.8, Safari/WebKit) connected to a television display and controlled from 2–4 meters away.

Core principles:
- **Television First, Website Never**: No cramped web headers, dense toolbars, or permanent sidebars during playback. Live TV enters an immersive full-viewport stage immediately.
- **Remote-Control First**: Every screen, shelf, overlay, and modal is navigable with directional keys (`Up`, `Down`, `Left`, `Right`, `OK`, `Back`, `Menu`, `Home`, `Ch+`, `Ch-`, `0–9`, `Play/Pause`), with large touch targets as a seamless fallback.
- **Restrained Living-Room Aesthetics ("Obsidian Cinema")**: Deep near-black surfaces minimize glare in dim rooms; warm amber focus states provide unmistakable 10-foot visibility; crisp typography carries hierarchy without decorative clutter.
- **iOS 12 / A7 Hardware Respect**: Pure ES5 JavaScript, native HTML/CSS, zero external fonts or frameworks, no `backdrop-filter` blur, no flexbox `gap`, no heavy shadows or expensive animations.

---

## 2. Color Palette

| Token | Hex / Value | Usage | Contrast / Notes |
|---|---|---|---|
| `--bg-canvas` | `#0B0D12` | App root background | Deep obsidian, low glare |
| `--bg-surface-1` | `#131722` | Navigation rail, sidebars, settings panes | Clear elevation step 1 |
| `--bg-surface-2` | `#1A202E` | Content cards, buttons, inputs | Interactive card surface |
| `--bg-surface-3` | `#242C3E` | Active / hovered interactive surface | Subtle state lift |
| `--bg-overlay` | `rgba(9, 12, 18, 0.92)` | Channel menu drawer, player HUD | High readability over video without GPU blur |
| `--bg-overlay-soft` | `rgba(9, 12, 18, 0.78)` | OSD banner, numeric HUD | Translucent broadcast bar |
| `--border-subtle` | `#252D3F` | 1px hairlines, dividers | Crisp structure |
| `--border-strong` | `#39455F` | Active inputs, secondary badges | Clear boundaries |
| `--text-primary` | `#F4F6FA` | Titles, channel names, primary labels | >16:1 on canvas |
| `--text-secondary` | `#A4B0C3` | Metadata, descriptions, subtitles | >7.5:1 on canvas |
| `--text-muted` | `#748199` | Hints, inactive labels | >4.6:1 on canvas |
| `--accent-focus` | `#F5B942` | Keyboard/remote focus outline, channel numbers, active highlights | Warm TV amber, high visibility at 4m |
| `--accent-focus-ink` | `#15120A` | Text on amber primary buttons | >10:1 contrast |
| `--accent-live` | `#E5484D` | Live indicator dot / badge | Instant broadcast recognition |
| `--accent-ok` | `#3DD68C` | Playing status, connected remote, saved source | Calm emerald confirmation |

---

## 3. Typography (10-Foot Scale)

System native font stack (zero downloads):
`-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif`

Tabular numerals (`font-variant-numeric: tabular-nums`) are used for channel numbers, clocks, digit entry, and playback counts.

| Role | 1024×768 (4:3 iPad) | 1280×720 (720p TV) | 1920×1080 (1080p TV) | Weight |
|---|---|---|---|---|
| OSD / Digit HUD Number | `52px` | `56px` | `68px` | 700 |
| Hero / Screen Title | `28px` | `32px` | `38px` | 700 |
| Section / Shelf Heading | `20px` | `22px` | `26px` | 600 |
| Card Title / Channel Name | `18px` | `20px` | `23px` | 600 |
| Body / Button Text | `16px` | `18px` | `20px` | 500 |
| Metadata / Pill | `14px` | `15px` | `17px` | 500 |

---

## 4. Layout & Safe Areas

- **Overscan-Safe Viewport Padding**:
  - `1024×768`: `20px 28px`
  - `1280×720`: `24px 36px`
  - `1920×1080`: `36px 56px`
- **4:3 vs 16:9 Adaptation**:
  - `1024×768` (4:3 iPad): Compact top bar, 5-tile destination strip scales cleanly without overflow, 3-column library/VOD grids, 380px channel overlay drawer.
  - `1280×720` (16:9 HD TV): Balanced 10-foot proportions, 4-column grids, wide horizontal shelves, 420px channel overlay drawer.
  - `1920×1080` (16:9 Full HD TV): Scaled typography and spacing for sofa distance, 4–5 column grids, 480px channel overlay drawer.
- **Safari 12 CSS Compliance**:
  - No `gap` on flexbox containers (uses explicit element `margin` and negative container margins).
  - No CSS `inset`, `aspect-ratio`, `clamp()`, or `backdrop-filter`.
  - Uses `-webkit-overflow-scrolling: touch` for scrollable rails and lists.

---

## 5. Interactive States & Focus System

- **Focus Ring**: `3px solid #F5B942` with `2px` offset and background shift to `--bg-surface-3`.
- **View-Scoped Spatial Navigation**: Directional movement (`ArrowUp/Down/Left/Right`) searches only focusable controls within the highest active layer:
  1. Channel Selection Overlay (`#tv-menu`)
  2. Live TV / Player Control Dock (`#tv-overlay`)
  3. VOD Detail Overlay (`#movie-detail`)
  4. Active Screen View (`Home`, `VOD`, `Favorites`, `History`, `Settings`) + Top Navigation Bar
- **Focus Memory**: Entering an overlay or modal records the triggering element and restores focus automatically on `Back` / `Escape`.
- **Minimum Touch / Remote Target**: `48px–56px` height across all buttons, pills, and list items.

---

## 6. Component Specifications

### Top TV Launcher Bar (`#tv-topbar`)
- Hidden completely in `body.tv-mode` (immersive playback).
- Contains Home TV wordmark, 6 navigation destinations (`首页`, `电视直播`, `影视点播`, `收藏`, `观看历史`, `设置`), optional "Now Playing" return chip, language toggle (`中/EN`), and live clock.

### Home Launcher (`#view-home`)
- **Continue Watching Hero**: Displays last watched channel or VOD item with one-click resume, channel badge, and quick jump actions.
- **Destination Tiles**: 5 prominent horizontal launcher tiles with crisp SVG icons and live item counts.
- **Curated Shelves**: Horizontal rows for `继续观看 / 最近观看`, `我的收藏`, and `推荐频道` (populated dynamically from the user's actual library).

### Immersive Player & Live TV (`#theater-stage` / `body.tv-mode`)
- Full-viewport black canvas (`100vw × 100vh`) with single shared `<video id="video">` (`playsinline webkit-playsinline`).
- **Autoplay Blocked Prompt (`#play-prompt`)**: Appears cleanly over video if iOS blocks unmuted autoplay, offering a single large focused `点击播放` button plus `频道菜单` and `VLC 打开`.
- **Broadcast OSD (`#tv-osd`)**: Bottom bar appearing ~3 seconds on channel/source change with large tabular channel number, channel name, category, favorite badge, source route (`线路 X / Y`), resolution pill (e.g., `720p` / `1080p`), and playback status.
- **Player Action Dock (`#tv-dock`)**: Appears when controls are awake: `频道列表`, `播放/暂停`, `切换线路`, `收藏`, `记住线路`, `原生全屏`, `VLC 打开`, `上一集`/`下一集` (VOD), `返回`.
- **Channel Selection Overlay (`#tv-menu`)**: Left-side translucent two-pane IPTV drawer (category rail on left: `全部`, `收藏`, `CCTV`, `卫视`, `地方台`, `新闻`, `纪录片`, `其他`; paginated channel list on right with channel number, name, current indicator, favorite indicator).
- **Numeric Tuning HUD (`#tv-digits`)**: Upper-right dark pill showing large entered digits and live channel name preview.

### On-Demand Cinema (`#view-vod`)
- Category pill bar (`全部`, `电影`, `电视剧`, `纪录片`, `动画`, `继续观看`, `收藏`, `最近观看`), search bar with history chips, Continue Watching shelf, and responsive card grid.
- Low-resource mode displays crisp typographic cards without image downloads; optional poster mode renders lightweight fixed-dimension thumbnails.
- Cinema Detail panel with metadata, large focusable episode grid buttons, source selector, and resume playback.

### TV Settings (`#view-settings`)
- Two-pane layout: left category menu (`播放与界面`, `遥控器与配对`, `影视点播服务`, `频道与片库`, `导入与备份`), right focused settings panel.
- Preserves all existing settings controls, localStorage keys, and workflows.

---

## 7. Centralized Command Architecture (`window.TVControl`)

All input channels—touch, keyboard, Bluetooth HID remote, WebRTC phone remote (`remote.html`), LAN Wi-Fi remote (`wifi-remote.html`), and future AI voice assistants—invoke actions through `window.TVControl.run(command)`:

| Command | Payload | Behavior |
|---|---|---|
| `goHome` | — | Exit playback overlay, open Home launcher |
| `openLiveTV` | — | Enter immersive Live TV and restore last channel |
| `openVOD` | — | Open On-Demand cinema view |
| `openFavorites` | — | Open Favorites view |
| `openHistory` | — | Open Recently Watched view |
| `openSettings` | `{ section? }` | Open Settings (optional pane) |
| `playChannel` | `{ channelName \| id }` | Tune channel and enter immersive mode |
| `playChannelByNumber` | `{ number }` | Tune channel by numeric ID |
| `nextChannel` / `previousChannel` | — | Channel Up / Down |
| `digit` | `{ number }` | Append digit to numeric tuner |
| `showChannelMenu` / `hideChannelMenu` | — | Open / close channel overlay |
| `togglePlay` / `play` / `pause` / `stop` | — | Playback transport |
| `switchSource` / `keepSource` | — | Cycle fallback URL / remember good source |
| `toggleFavorite` | — | Favorite / unfavorite active channel or media |
| `toggleFullscreen` | — | Toggle app-level immersive TV mode |
| `enterNativeFullscreen` | — | Trigger iOS `webkitEnterFullscreen` |
| `search` / `searchMovie` | `{ text }` | Search channels or VOD |
| `playMovie` | `{ movieId, episode? }` | Open VOD detail and play episode |
| `nextEpisode` / `previousEpisode` | — | Switch VOD episode |
| `up` / `down` / `left` / `right` / `ok` / `goBack` | — | Spatial navigation & confirmation |
| `setLanguage` | `{ lang: 'zh' \| 'en' }` | Switch UI language |
| `setLowResource` | `{ enabled: boolean }` | Toggle low-resource visual mode |
