package com.panhometv.cast;

import android.app.ActivityManager;
import android.content.Context;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.util.DisplayMetrics;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

public final class DiagnosticsHelper {

    public static long getFreeRamMb(Context ctx) {
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            if (am != null) {
                am.getMemoryInfo(mi);
                return mi.availMem / (1024L * 1024L);
            }
        } catch (Exception ignore) {}
        return -1;
    }

    public static long getTotalRamMb(Context ctx) {
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            if (am != null) {
                am.getMemoryInfo(mi);
                return mi.totalMem / (1024L * 1024L);
            }
        } catch (Exception ignore) {}
        return -1;
    }

    @SuppressWarnings("deprecation")
    public static long getFreeStorageMb() {
        try {
            StatFs sf = new StatFs(Environment.getDataDirectory().getPath());
            long avail = (long) sf.getAvailableBlocks() * (long) sf.getBlockSize();
            return avail / (1024L * 1024L);
        } catch (Exception ignore) {}
        return -1;
    }

    public static int getWifiDbm(Context ctx) {
        try {
            WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                WifiInfo wi = wm.getConnectionInfo();
                if (wi != null) return wi.getRssi();
            }
        } catch (Exception ignore) {}
        return 0;
    }

    public static String getWifiSummary(Context ctx) {
        try {
            WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                WifiInfo wi = wm.getConnectionInfo();
                if (wi != null && wi.getNetworkId() != -1) {
                    return "Wi-Fi: " + wi.getSSID() + " | 信号 " + wi.getRssi() + " dBm | 链路速率 " + wi.getLinkSpeed() + " Mbps";
                }
            }
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkInfo ni = cm != null ? cm.getActiveNetworkInfo() : null;
            if (ni != null && ni.isConnected()) {
                return "网络: " + ni.getTypeName() + "（已连接）";
            }
        } catch (Exception ignore) {}
        return "网络: 未连接或无 Wi-Fi 权限";
    }

    @SuppressWarnings("deprecation")
    public static String getDecoderSummary() {
        StringBuilder sb = new StringBuilder();
        boolean h264 = false, hevc = false, aac = false;
        int hwCount = 0;
        try {
            int count = MediaCodecList.getCodecCount();
            for (int i = 0; i < count; i++) {
                MediaCodecInfo info = MediaCodecList.getCodecInfoAt(i);
                if (info.isEncoder()) continue;
                String name = info.getName().toLowerCase();
                boolean isSw = name.startsWith("omx.google.") || name.startsWith("c2.android.");
                String[] types = info.getSupportedTypes();
                for (int j = 0; j < types.length; j++) {
                    String t = types[j].toLowerCase();
                    if (t.contains("avc")) { h264 = true; if (!isSw) hwCount++; }
                    if (t.contains("hevc")) { hevc = true; }
                    if (t.contains("mp4a-latm")) { aac = true; }
                }
            }
        } catch (Exception ignore) {}
        sb.append("H.264=").append(h264 ? "支持" : "无")
          .append(" (硬解器:").append(hwCount).append(")")
          .append(" | AAC=").append(aac ? "支持" : "无")
          .append(" | HEVC=").append(hevc ? "支持" : "无");
        return sb.toString();
    }

    @SuppressWarnings("deprecation")
    public static String buildHardwareReport(Context ctx, DisplayMetrics dm) {
        DeviceProfile prof = DeviceProfile.resolve(ctx);
        StringBuilder sb = new StringBuilder();
        sb.append("设备型号: ").append(Build.MANUFACTURER).append(" / ").append(Build.BRAND).append(" / ").append(Build.MODEL).append("\n");
        sb.append("硬件平台: HW=").append(Build.HARDWARE).append(" | BOARD=").append(Build.BOARD).append(" | DEV=").append(Build.DEVICE).append("\n");
        sb.append("系统版本: 报告 Android ").append(Build.VERSION.RELEASE)
          .append(" | 实际 API ").append(Build.VERSION.SDK_INT);
        if (DeviceProfile.isVersionSpoofed()) {
            sb.append(" [固件伪装版本号, 按 API ").append(Build.VERSION.SDK_INT).append(" 兼容运行]");
        }
        sb.append("\n");
        sb.append("固件指纹: ").append(Build.FINGERPRINT).append("\n");
        sb.append("兼容策略: ").append(prof.label).append(" (安装ID: ").append(DeviceProfile.getOrCreateInstallUuid(ctx)).append(")\n");
        sb.append("CPU 架构: ").append(Build.CPU_ABI).append(" / ").append(Build.CPU_ABI2).append("\n");
        sb.append("内存状态: 可用 ").append(getFreeRamMb(ctx)).append(" MB / 总计 ").append(getTotalRamMb(ctx)).append(" MB | 存储可用 ").append(getFreeStorageMb()).append(" MB\n");
        if (dm != null) {
            sb.append("屏幕分辨率: ").append(dm.widthPixels).append("x").append(dm.heightPixels).append("\n");
        }
        sb.append("Android 解码器枚举: ").append(getDecoderSummary()).append("\n");
        sb.append(getWifiSummary(ctx));
        return sb.toString();
    }

    /**
     * Bounded on-demand network & TLS probe (max 64 KB download to protect cloud bandwidth).
     */
    public static String runNetworkProbe(String baseUrl) {
        StringBuilder sb = new StringBuilder();
        try {
            URL u = new URL(baseUrl);
            long tDns = System.currentTimeMillis();
            InetAddress addr = InetAddress.getByName(u.getHost());
            long dnsMs = System.currentTimeMillis() - tDns;
            sb.append("DNS: ").append(u.getHost()).append(" -> ").append(addr.getHostAddress()).append(" (").append(dnsMs).append("ms)\n");

            long tHttp = System.currentTimeMillis();
            HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/data/version.json").openConnection();
            if (conn instanceof HttpsURLConnection) {
                ((HttpsURLConnection) conn).setSSLSocketFactory(Tls12SocketFactory.createDefault());
            }
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            int code = conn.getResponseCode();
            InputStream in = conn.getInputStream();
            byte[] buf = new byte[4096];
            int total = 0, n;
            while ((n = in.read(buf)) > 0 && total < 65536) { total += n; }
            in.close();
            conn.disconnect();
            long httpMs = System.currentTimeMillis() - tHttp;
            double kbps = httpMs > 0 ? ((total * 8.0) / httpMs) : 0;
            sb.append("云端连通: HTTP ").append(code).append(" | 延迟 ").append(httpMs).append("ms | 实测吞吐 ").append(Math.round(kbps)).append(" kbps\n");
        } catch (Exception e) {
            sb.append("云端探测失败: ").append(e.getClass().getSimpleName()).append(": ").append(e.getMessage()).append("\n");
        }
        return sb.toString();
    }
}
