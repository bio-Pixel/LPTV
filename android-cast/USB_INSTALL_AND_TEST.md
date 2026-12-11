# Pan Home TV Cast (`v0.1` · Android 4.4.2 / API 19) — USB 安装与真机验收指南

## 1. APK 交付物信息

- **文件路径**：`/Users/panxu/Documents/Antigravity/home-tv-ui/android-cast/build/PanHomeTV-Cast-v0.1-api19.apk`
- **包名**：`com.panhometv.cast`（`versionCode: 1`，`versionName: 0.1`）
- **兼容版本**：`minSdkVersion 19`（Android 4.4.2），`targetSdkVersion 28`，纯 Dalvik DEX（无 ARM64 依赖，兼容 ARMv7 Cortex-A7）
- **体积**：约 **76 KB**（零 WebView、零 Google Play Services、零广告/统计）
- **签名**：APK Signature Scheme v1 (JAR) + v2 双签（`CN=Pan Home TV Cast`，签名密钥独立保存在 `.private/` 且已加入 `.gitignore`）
- **权限**：仅申请 `INTERNET`、`ACCESS_NETWORK_STATE`、`ACCESS_WIFI_STATE`、`WAKE_LOCK`

## 2. 长虹 CHiQ 55Q2F USB 安装步骤（无需 ADB / 无需 Root）

1. **准备 U 盘**：使用 FAT32 格式 U 盘，将 `PanHomeTV-Cast-v0.1-api19.apk` 复制到 U 盘根目录。
2. **插入电视**：将 U 盘插入长虹 CHiQ 55Q2F 背面 USB 接口。
3. **开启未知来源**（若之前已为 Codex APK 开启则跳过）：进入电视「设置 → 安全/通用 → 允许安装未知来源应用」。
4. **安装 APK**：打开电视自带的「媒体中心 / 文件管理」找到 U 盘中的 `PanHomeTV-Cast-v0.1-api19.apk`，按遥控器 **OK** 键安装。
5. **启动应用**：在电视「我的应用」中找到金属房子图标 **Pan Home TV Cast** 启动（保持应用在前台打开即可接收投屏；电视关机或深度待机时无法接收指令）。
6. **升级与卸载**：后续版本使用同一把签名密钥编译，直接覆盖安装即可保留配置；如需卸载，在「电视设置 → 应用管理 → Pan Home TV Cast」中卸载。

## 3. 真机验收清单（请按顺序核对）

### A. 旧款 iPad mini 2（iOS 12.5.8）直播稳定性验收
- [ ] 打开 `http://8.145.55.35:8081/`，进入「设置 → 通用 → 直播稳定播放策略」，确认自动识别为 `legacy`（45s 起播 / 25s 缓冲容忍 / 同源重连 3 次）。
- [ ] 打开 CCTV-1 等慢起播频道，确认不再在 18 秒被误判超时弹出切源弹窗。
- [ ] 短暂缓冲时顶部仅出现非阻塞提示「正在缓冲…」，恢复后自动消失并提示「直播连接已恢复」。
- [ ] 连续播放 30 分钟 / 1 小时 / 3 小时，进入「设置 → 直播与播放状态诊断」刷新快照，确认无定时器堆积与异常报错。

### B. 长虹 CHiQ 55Q2F（Android 4.4.2）真机验收
- [ ] U 盘安装成功并正常启动待机页，显示 **准备投屏**、6 位配对码、云端在线状态、Wi-Fi 信号强度（dBm）及可用内存（MB）。
- [ ] 点击 **「诊断与手动测试」**：查看硬件解码器、内存、存储、Wi-Fi 信号；点击 **「云端连通/测速」** 确认 DNS 与 `8.145.55.35:8081` 连通；按长虹遥控器方向键/数字键/返回键/菜单键，确认顶部实时打印真实 `KeyCode`。
- [ ] 点击 **「直接看 CCTV-1」** 或在诊断页手动输入 M3U8/MP4 地址，验证原生 `MediaPlayer` 画面正常、16:9 满屏不拉伸。
- [ ] 在 iPad/手机打开 `http://8.145.55.35:8081/`，点击直播或点播页面的 **「投屏」**，输入电视 6 位配对码配对并投屏：确认电视真正起播（`PLAYING`）后 iPad 才停止本地解码，且锁屏 iPad 后电视继续播放不中断；点击 **「停止投屏」** 或语音说「停止投屏」后电视返回待机页。
- [ ] 彻底关闭 Mac 后复测以上流程，确认零 Mac 依赖。

## 4. 阿里云回滚说明
- 部署前已在阿里云备份至 `/opt/home-tv/backups/app-pre-v43.tgz`；如需回滚，仅需解压该备份至 `/opt/home-tv/app/` 并执行 `cd /opt/home-tv && docker compose up -d --force-recreate`（全程不触碰 Shiny `:3838`、Nginx 与 LibreTV `:8080`）。
