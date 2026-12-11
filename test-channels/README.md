# CGTN 英语测试频道

2026-12-09 检测。Yonsm 公网精选的 217 条候选中发现 CGTN 官网域名，随后读取 CGTN 官方网页脚本所引用的接口，独立核对两条线路：

- 项目：https://yonsm.github.io/IPTV/online/gwjx.m3u8
- 官方播放器：https://www.cgtn.com/tv
- 官方接口：https://news.cgtn.com/tv/channel-en.json

两条线路的媒体清单与实际两个视频分片均获取成功；实际运行 FFprobe 得到 H.264 视频、AAC 音频、1280×720。所导出的 `_1.m3u8` 是检测过的 720p 变体，而不是随意猜测的网址。channels.m3u 与 home-tv.json 包含相同的一个频道、两条线路。

网络条件：本次连接出现 198.18.0.0/15 非公网合成 peer，以及 IPv4-mapped IPv6。不能证明中国电信家庭网络、VPN 关闭或公网直连；映射 IPv6 不计为原生 IPv6 成功，报告中标为失败。只是当前执行环境下的视频清单/分片/编码检测通过。尚未测试 iPad 真机、连续播放或广告情况，不能保证在你家网络可用。

使用：刷新 Home TV → 管理片库 → 导入 CGTN 测试频道 → 电视直播 → CGTN 英语 → 播放；如失败，换备用线路或用 VLC。也可在 VLC 直接打开 channels.m3u。

两条线路通过同一官方节目源，并不保证独立故障域。直播地址可能改变，检测仅对该时刻有效。这里提供官网公开播放器的链接供个人试播，没有复制/再分发媒体内容，也不宣称获得了媒体再分发许可。没有将未知第三方转播地址、运营商专网或组播列表加入测试清单。

report.json 保留检测细节；official-endpoints.snapshot.json 为本次读取的官方接口快照。
