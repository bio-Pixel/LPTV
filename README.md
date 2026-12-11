# Home TV 3.2 — Liquid Glass Smart TV & Live LibreTV Trending Edition

面向 **iPad mini 2（iOS 12.5.8 / Safari）** 外接长虹电视打造的独立苹果风格液态玻璃家庭电视系统。纯原生 HTML / CSS / ES5 JavaScript，零框架、零常驻 Mac 依赖、零广告。

- LibreTV v2.24.3 连通性诊断、热门推荐与安全架构：[LIBRETV_INTEGRATION.md](LIBRETV_INTEGRATION.md)
- **iOS 12.5.8 独立轻量影视服务（VOD Lite）**：[vod-lite/COMPATIBILITY_REPORT.md](vod-lite/COMPATIBILITY_REPORT.md) · [vod-lite/SECURITY_AND_DEPLOY.md](vod-lite/SECURITY_AND_DEPLOY.md) · 截图 [screenshots/vod-lite/](screenshots/vod-lite/)
- 独立部署与 GitHub 维护指南：[DEPLOYMENT.md](DEPLOYMENT.md)
- 更新日志：[CHANGELOG.md](CHANGELOG.md)
- 验证截图：[screenshots/trending/](screenshots/trending/) · [screenshots/v3/](screenshots/v3/)

---

## v3.2 实时 LibreTV 热门推荐与完整观影闭环

1. **已定位并解决 LibreTV 连通性问题**
   - 根因：线上 `LibreTV v2.24.3`（`http://8.145.55.35:8080`）不返回 `Access-Control-Allow-Origin` 响应头且 `ltv_session` Cookie 为 `HttpOnly; SameSite=Lax`，跨域前端 XHR 会被浏览器拦截；同时 iOS 12.5.8 不支持 `<img referrerpolicy="no-referrer">`，豆瓣海报直接加载会返回 `403`。
   - 方案：新增零依赖同源桥接服务 [home-tv-bridge.js](home-tv-bridge.js)，仅转发 `/api/status`、`/api/auth`、`/api/douban`、`/api/search`、`/api/detail` 及白名单图片接口 `/api/poster`（仅限 `*.doubanio.com` / `hongniuzyimage.com`、`image/*`、`<= 512 KB`），**零视频流代理、零硬编码密码、保留完整密码鉴权**。
2. **在线影视新增「热门推荐 / TRENDING NOW」**
   - 接入 LibreTV 真实推荐接口 `GET /api/douban?type=movie|tv&tag=热门`，支持「热门电影 / 热门剧集」切换与手动刷新，实时显示 `16/16` 海报加载统计、评分、分类与影片 ID（绝不使用假数据或硬编码列表）。
3. **可选海报详情 + 自动片源匹配 + 直连播放**
   - 点击任意海报立即展示影片标题、真实海报、评分与简介，同时自动检索 LibreTV 已授权片源（`红牛资源`）：
     - 若有匹配片源（如《泥面人》），自动拉取选集与原站直连 `.m3u8` 播放地址，点击「立即播放」进入统一全屏播放器（含「点击开始播放」「用 VLC 打开」「返回选集」按钮），退出后自动清空 `<video src>` 释放内存。
     - 若推荐影片暂未被当前点播源收录（如《神之乐团》），明确提示「当前授权源暂无可播剧集」，绝不误导。

---

## v3.0 核心基础特性

1. **苹果风格 Liquid Glass 四栏电视桌面 + 九寨沟雪山壁纸**
   - 内置优化去 EXIF 的九寨沟实拍壁纸（`assets/backgrounds/jiuzhaigou-wallpaper.jpg`，440 KB，相对路径打包，永不引用 Mac 绝对路径），雪山主峰与蓝天透过半透明玻璃清晰可见。
   - **双级玻璃渲染**：现代浏览器启用真实液态玻璃（`backdrop-filter` + 顶部高光细边）；iOS 12 / iPad mini 2 或低资源模式自动切换为**轻量化模拟玻璃**（零实时模糊 GPU 开销，同样保持透景与层次），也可在「设置 → 播放与界面」手动切换。
   - **克制橙色焦点体系（`#FF8A2B`）**：细橙色外框指示遥控器当前焦点（不整卡填满橙色），橙色仅用于焦点、当前日期与关键状态。
   - **四栏视觉平衡布局**（优先优化 `1024×768` 4:3 iPad 横屏，同时适配 `1280×720` 与 `1920×1080`）：
     - **第 1 栏**：全高立式玻璃磁贴 **电视直播 / LIVE TV**（直达直播并恢复上次频道）。
     - **第 2 栏**：全高立式玻璃磁贴 **在线影视 / ON DEMAND**（直达集成的 LibreTV 模块）。
     - **第 3 栏**：三层纵向堆叠玻璃组件 — **北京时间**（`Asia/Shanghai`）、**加州时间**（`America/Los_Angeles`，纯本地自动夏令时 PST/PDT）与 **北京日历**（公历、大号橙色日期、离线精确农历、干支生肖、节气与传统节日，点击打开月视图万年历弹窗）。
     - **第 4 栏**：两层纵向堆叠实况天气玻璃组件 — **哈尔滨** 与 **圣地亚哥**（通过 Open-Meteo 实时获取摄氏度温度、天气状况、极简线框图标、当日高低温及未来 3 日预报，每 45 分钟刷新并本地缓存，离线显示上次更新时间，绝不伪造数据）。
2. **修复返回桌面后直播声音继续播放**
   - 返回桌面或切换至在线影视时立即执行 `TVPlayer.releasePlayback()`：暂停播放、清除 `<video src>`、调用 `video.load()` 释放媒体资源、清理全部定时器，同时保存上次观看频道与线路；再次进入直播自动恢复。
   - 保留 v2.0 全部 iPad 触摸换台修复（无原生 `<video controls>`、`#tv-tap-layer` 单点即开选台、`#tv-backdrop` 点外部关闭、`#tv-fab-channels` 左下角兜底按钮、`webkitendfullscreen` 恢复）。
3. **LibreTV v2.24.3 在线影视集成（直连优先、零硬编码密码）**
   - 独立适配器 [libretv.js](libretv.js) 对接真实 `/api/status`、`/api/auth`、`/api/search`、`/api/detail` 接口，默认配置 `http://8.145.55.35:8080` 与 `红牛资源`（可在设置中修改，绝不硬编码密码）。
   - 完整玻璃风格影视界面 [cinema.js](cinema.js)：大号搜索栏、遥控器友好屏幕键盘（A–Z / 0–9）、搜索历史、继续观看、收藏、观看历史、分页封面/省电无图切换、剧集选择与 VLC 跳转。
   - **默认直连原站播放**（阿里云服务端代理默认关闭，保护科研 Shiny 服务及公网带宽），并提供清晰的「临时网页入口 · LibreTV」降级按钮。

---

## 本地运行与测试

### 1. 推荐：启动同源 LibreTV 桥接服务（完整支持在线影视热门推荐、搜索与播放）
```sh
cd /Users/panxu/Documents/Antigravity/home-tv-ui
LIBRETV_BASE_URL=http://8.145.55.35:8080 PORT=8091 node home-tv-bridge.js
```
浏览器访问 `http://127.0.0.1:8091/`（局域网 iPad 测试可加 `BIND_HOST=0.0.0.0`）。

### 2. 纯静态模式（仅测试桌面与电视直播）
```sh
cd /Users/panxu/Documents/Antigravity/home-tv-ui
python3 -m http.server 8080 --bind 0.0.0.0
```

- 运行前端回归测试：`node tests/regression-ui.cjs`
- 运行 VOD Lite 回归测试：`node vod-lite/tests/test-vod-lite.cjs`
- **脱离 Mac 独立部署**：详见 [DEPLOYMENT.md](DEPLOYMENT.md)（支持家庭 NAS、国内可直连静态托管或 GitHub Pages）。
- **隐私提醒**：`assets/backgrounds/jiuzhaigou-original.jpg`（含原始 EXIF 的 6 MB 原图）及本地备份/密钥文件已列入 `.gitignore`。在将仓库设为公开前，请确认您是否希望公开优化后的壁纸照片及频道列表。

---

## 桌面测试 vs iPad mini 2 真机测试说明

### 已通过的桌面自动化与浏览器验证
- **回归测试（`node tests/regression-ui.cjs`）**：10 / 10 通过（18 个 JS/SW 文件严格 ES5 语法、Safari 12 CSS 审计、去 EXIF 壁纸与零绝对路径检查、农历与加州夏令时精确度、`libretv.js` 直连默认配置与零密码、`tv.js` 退出释放音频、Service Worker 过滤、`index.html` 四栏契约）。
- **桌面浏览器多分辨率验证**：
  - `1024×768`、`1280×720`、`1920×1080` 四栏高度精确对齐（0px 溢出），九寨沟雪山清晰透出。
  - 实时 Open-Meteo 天气验证成功（哈尔滨 `-21°` / 圣地亚哥 `17°` + 3 日预报）、万年历弹窗与节气（大雪/冬至）验证通过。
  - Live TV 返回桌面后验证 `<video>` 的 `src` 为 `null`（彻底静音释放），同时桌面磁贴更新为上次频道。
  - 在线影视、屏幕键盘、LibreTV 设置（代理默认关闭）与轻量化玻璃模式切换均验证通过。

### 需在真实 iPad mini 2（iOS 12.5.8）执行的实机验收清单
1. **壁纸与轻量化玻璃流畅度**：确认自动启用 `glass-light` 模式（无掉帧），雪山与文字在 2–4 米客厅距离清晰可读。
2. **直播点击换台与返回静音**：播放 CCTV-1 时单点画面打开频道表切台；点「返回桌面」确认电视声音立即完全停止；重新点「电视直播」确认自动恢复上次频道。
3. **国内无 VPN 天气刷新**：在家庭 Wi-Fi（关闭 VPN）测试哈尔滨与圣地亚哥天气是否正常通过 Open-Meteo 刷新。
4. **LibreTV 连接与权限**：根据 [LIBRETV_INTEGRATION.md](LIBRETV_INTEGRATION.md) 核查 ECS 8080 端口或配置同源 HTTPS 反代后，在真机测试密码登录、搜索「红牛资源」、选集直连播放与 VLC 跳转。
5. **蓝牙遥控器实测**：在「设置 → 遥控器诊断」验证实体蓝牙按键事件与方向键导航（小米专有蓝牙遥控器以真机实测为准）。
6. **关机 Mac 独立运行**：将静态文件部署到独立站点/NAS，彻底关闭 Mac 后从 iPad 主屏幕启动验证全流程。
