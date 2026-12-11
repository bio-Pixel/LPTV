# IPTV Scanner 验证记录

2026-12-09。开发机本地测试，不是中国电信家庭网络直播实测。

13 项 Python 单元/集成测试全部通过：

- 解析 master 清单，720p 优先及相对 URI。
- fMP4 初始化片段 URI 解析。
- 拒绝 HTML、无分片清单、加密和字节范围清单，以及非 HTTP(S)、凭据和换行 URL。
- 音视频编码信息提取与缺少音轨时剔除。
- 未提供授权证据时拒绝导入。
- 按分数排列、去重、最多主线路加三条备用线路。
- 连接超时错误处理（模拟）。
- 拒绝将 IPv4-mapped IPv6 计为原生 IPv6 成功。
- 本地 HTTP 302 跟随，下载真实合成的 H.264/AAC 720p MPEG-TS 两个分片，实际运行 FFprobe。
- 本地 403、404、HTML 200 均剔除。
- 实际分片 404 时剔除。
- 伪装成分片的 HTML 内容剔除。
- IPv6 ::1 的真实 HTTP、302、分片下载及 FFprobe 验证通过。

合成视频通过项目目录中的 FFmpeg 4.4 创建；探测使用 FFprobe 4.4.1（测试工具未安装到系统，也未打包进交付）。使用临时文件、回环 HTTP/IPv6 服务，结束后清理。另有 Home TV 原有 12 项 ES5/导入/播放器事件模拟检查通过。

已追加 CGTN 官网公开播放器的两条线路测试，见 ../test-channels/README.md；仅清单、分片与编码通过，存在非公网合成 peer，不能算直连验证。未完成：中国电信家庭宽带与 VPN 关闭确认、原生互联网 IPv6、真实 iPad Safari/VLC 播放、持续稳定性、fMP4 端到端或独立音轨 HLS。NASA 官方页面查询未得出可分发的明确授权 HLS 地址，没有作为频道提供。

复现（在 scanner 目录）：

```sh
TEST_FFMPEG=/你的/ffmpeg TEST_FFPROBE=/你的/ffprobe python3 -m unittest -v test_scan.py
```

没有 FFmpeg/FFprobe 时，集成测试会跳过，不应将跳过写成通过。实际扫描的每个 URL/分片/IP/重定向证据写入执行时生成的 report.json。报告里的网络条件为用户声明，不能当作程序独立确认。
