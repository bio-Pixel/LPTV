# LPTV — Liquid Glass Smart TV, Cloud Voice Remote & Native Android Cast

面向老旧平板（如 **iPad mini 2 / iOS 12.5.8 Safari**）、现代手机/桌面浏览器与 **Android 4.4.2（API 19）旧电视** 打造的苹果风格液态玻璃家庭电视生态系统。纯原生 HTML / CSS / ES5 JavaScript + 超轻量原生 Java APK，零前端框架、零常驻电脑依赖、零广告。

- 统一投屏协议规范：[docs/CAST_PROTOCOL.md](docs/CAST_PROTOCOL.md)
- 原生电视投屏端 USB 安装与验收：[android-cast/USB_INSTALL_AND_TEST.md](android-cast/USB_INSTALL_AND_TEST.md)
- LibreTV 集成架构：[LIBRETV_INTEGRATION.md](LIBRETV_INTEGRATION.md)
- 独立部署指南：[DEPLOYMENT.md](DEPLOYMENT.md)
- 完整更新日志：[CHANGELOG.md](CHANGELOG.md)

---

## 核心特性（v4.5.0）

### 1. Apple 风格 Liquid Glass 桌面与移动竖屏适配
- **四栏平衡桌面（横屏）+ 专属手机竖屏响应式排版**：
  - 电视直播（动态台标/节目主题封面）与在线影视（随机轮播实时热门海报）。
  - 独立手机遥控配对码模块、双时区时钟（纯本地自动夏令时）、离线中国农历万年历（1900–2100 干支、生肖、24 节气与传统节日）。
  - 双城实时天气与未来 3 日预报（Open-Meteo，本地缓存，离线展示更新时间）。
- **双级液态玻璃渲染**：现代浏览器启用 `backdrop-filter` 液态玻璃；iOS 12 或低资源模式自动切换轻量化模拟玻璃，流畅不掉帧。
- **独立主屏幕图标**：电视端与手机遥控端均支持 Safari「添加到主屏幕」以独立全屏 App 形态启动。

### 2. 直播稳定播放引擎（旧设备优化）
- **显式 9 状态机 + 会话 ID 定时器隔离**，以真实播放进度（`currentTime`）为唯一判据，杜绝瞬时缓冲误杀与过时弹窗。
- **设备分级策略**：旧款 iPad 自动启用稳定模式（45 秒起播超时、25 秒缓冲容忍、3 次同源退避重连 `3s → 6s → 12s`），缓冲与恢复全程使用顶部轻量非阻塞提示。
- 支持 iPad 触摸单点呼出频道表、数字选台、蓝牙 HID 实体遥控器按键学习与 VLC 备用播放。

### 3. 在线影视（LibreTV 集成）与无缝多源切换
- 零依赖同源桥接 [home-tv-bridge.js](home-tv-bridge.js)，服务端维护持久化会话，**零前端明文密码、零视频流代理**（播放直连已授权原站媒体服务器）。
- 支持豆瓣/百度实时热门片单、多源聚合搜索、海报详情、分页选集、播放进度记忆与自动连播下一集。

### 4. 持久化云端投屏 & 原生 Android 4.4.2 接收端 APK
- **一次连接，全程控制**：建立投屏会话后，换台、搜索点播、选集、切源、拖拽进度条、语音指令全部自动发往目标电视，无需重复点击投屏；支持「停止播放并清空」保留电视连接。
- **无缝切源与 Latest-Request-Wins 防卡死**：切换片源自动读取电视权威毫秒进度与暂停状态，支持中英文集数智能匹配，快速连切自动合并过时队列。
- **原生 Android 投屏接收端（`android-cast/`）**：纯 Java + `MediaPlayer` + `SurfaceView`，`minSdkVersion 19`（Android 4.4.2），体积仅 **76 KB**，零 WebView、零 Play Services，支持电视原装实体遥控器直接控制及硬件/Wi-Fi/键码诊断。

### 5. 云端手机语音遥控器（`/remote`）
- 6 位单次有效配对码、安全单设备独立解绑、按住说话三通道语音适配器（浏览器语音识别 / 服务端语音识别接口 / 键盘听写兜底）及确定性中文指令解析。

---

## 本地运行与测试

### 1. 启动同源桥接服务（完整支持直播、点播与云端投屏）
```sh
git clone https://github.com/bio-Pixel/LPTV.git
cd LPTV
LIBRETV_BASE_URL=http://<your-libretv-host>:8080 PORT=8091 node home-tv-bridge.js
```
浏览器访问 `http://127.0.0.1:8091/`，手机遥控器访问 `http://127.0.0.1:8091/remote`（局域网测试可加 `BIND_HOST=0.0.0.0`）。

### 2. 纯静态模式（仅桌面与直播界面）
```sh
cd LPTV
python3 -m http.server 8080 --bind 0.0.0.0
```

### 3. 运行自动化回归测试
```sh
node tests/regression-ui.cjs
```

### 4. 容器化部署
参考 [deploy/compose.yaml](deploy/compose.yaml) 配置环境变量（`.env` 文件已加入 `.gitignore`，切勿提交至版本库）。
