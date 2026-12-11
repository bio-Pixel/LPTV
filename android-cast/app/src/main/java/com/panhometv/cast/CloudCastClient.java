package com.panhometv.cast;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Outbound-only Cloud Cast v1 client for Pan Home TV.
 * Connects to Alibaba Cloud Home TV hub via authenticated HTTP/HTTPS long-polling.
 */
public final class CloudCastClient {

    public interface Callback {
        void onCloudStatus(boolean online, String pairCode, int pairedCount, String statusText);
        void onCastCommand(String cmdId, JSONObject envelope);
        void onChannelsLoaded(List<ChannelEntry> channels);
    }

    public static final class ChannelEntry {
        public final int number;
        public final String name;
        public final String group;
        public final List<String> urls;
        public ChannelEntry(int number, String name, String group, List<String> urls) {
            this.number = number; this.name = name; this.group = group; this.urls = urls;
        }
    }

    private static final String PREF = "pan_home_cast_cfg";
    private static final String DEFAULT_SERVER = "http://8.145.55.35:8081";

    private final Context ctx;
    private final Callback cb;
    private final ExecutorService ioExec = Executors.newSingleThreadExecutor();
    private volatile boolean running = false;
    private Thread worker;

    private String serverUrl;
    private String deviceName;
    private String deviceId = "";
    private String deviceToken = "";
    private String pairCode = "";
    private int pairedCount = 0;

    // 3-layer explicit diagnostics (never swallow errors silently!)
    private volatile String lastRegisterDiag = "尚未注册";
    private volatile String lastChannelsDiag = "尚未拉取";
    private volatile String lastPollDiag = "尚未轮询";

    public CloudCastClient(Context ctx, Callback cb) {
        this.ctx = ctx.getApplicationContext();
        this.cb = cb;
        SharedPreferences sp = this.ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        this.serverUrl = sp.getString("serverUrl", DEFAULT_SERVER);
        this.deviceName = sp.getString("deviceName", DeviceProfile.defaultFriendlyDeviceName());
        this.deviceId = sp.getString("deviceId", "");
        this.deviceToken = sp.getString("deviceToken", "");
    }

    public String getServerUrl() { return serverUrl; }
    public String getDeviceName() { return deviceName; }
    public String getPairCode() { return pairCode; }
    public String getDeviceId() { return deviceId; }
    public String getCloudDiagnostics() {
        return "设备ID: " + (deviceId.length() > 0 ? deviceId : "未注册") + " | 配对码: " + (pairCode.length() > 0 ? pairCode : "无") +
                "\n注册状态: " + lastRegisterDiag +
                "\n频道拉取: " + lastChannelsDiag +
                "\n长轮询: " + lastPollDiag;
    }

    public void forceReregisterAsync() {
        new Thread(new Runnable() {
            @Override public void run() {
                deviceId = "";
                deviceToken = "";
                pairCode = "";
                ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
                        .remove("deviceId").remove("deviceToken").apply();
                if (registerDevice(true)) {
                    fetchChannels();
                }
            }
        }, "PanCastRereg").start();
    }

    public void updateSettings(String newServerUrl, String newDeviceName) {
        if (newServerUrl != null && (newServerUrl.startsWith("http://") || newServerUrl.startsWith("https://"))) {
            serverUrl = newServerUrl.replaceAll("/+$", "");
        }
        if (newDeviceName != null && newDeviceName.trim().length() > 0) {
            deviceName = newDeviceName.trim();
        }
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
                .putString("serverUrl", serverUrl)
                .putString("deviceName", deviceName)
                .apply();
        restart();
    }

    public void start() {
        if (running) return;
        running = true;
        worker = new Thread(new Runnable() {
            @Override public void run() { loop(); }
        }, "PanCastPoll");
        worker.setDaemon(true);
        worker.start();
    }

    public void stop() {
        running = false;
        if (worker != null) {
            worker.interrupt();
            worker = null;
        }
    }

    public void restart() {
        stop();
        start();
    }

    public void refreshPairCodeAsync() {
        new Thread(new Runnable() {
            @Override public void run() { registerDevice(true); }
        }, "PanCastRefresh").start();
    }

    public void sendAckAsync(final String cmdId, final boolean ok, final String msg) {
        if (deviceId.length() == 0 || deviceToken.length() == 0) return;
        ioExec.execute(new Runnable() {
            @Override public void run() {
                try {
                    JSONObject body = new JSONObject();
                    body.put("deviceId", deviceId);
                    body.put("cmdId", cmdId);
                    body.put("ok", ok);
                    body.put("message", msg);
                    httpJson("POST", serverUrl + "/api/remote/ack", body.toString(), 6000);
                } catch (Exception ignore) {}
            }
        });
    }

    public void reportStatusAsync(final StableMediaController ctrl) {
        if (deviceId.length() == 0 || deviceToken.length() == 0 || ctrl == null) return;
        ioExec.execute(new Runnable() {
            @Override public void run() {
                try {
                    JSONObject body = new JSONObject();
                    body.put("deviceId", deviceId);
                    body.put("sessionId", "tv_" + deviceId + "_" + ctrl.getSessionId());
                    body.put("revision", ctrl.getRevision());
                    body.put("playbackMode", ctrl.getPlaybackMode());
                    body.put("mediaSessionId", ctrl.getSessionId());
                    body.put("playerState", ctrl.getState());
                    body.put("mediaType", ctrl.getMediaType());
                    body.put("title", ctrl.getTitle());
                    body.put("poster", ctrl.getPosterUrl());
                    body.put("vodId", ctrl.getVodId());
                    body.put("episodeTitle", ctrl.getEpisodeTitle());
                    body.put("episodeIndex", ctrl.getEpisodeIndex());
                    body.put("totalEpisodes", ctrl.getTotalEpisodes());
                    body.put("sourceName", ctrl.getSourceName());
                    body.put("sourceIndex", ctrl.getSourceIndex());
                    body.put("positionMs", ctrl.getPositionMs());
                    body.put("durationMs", ctrl.getDurationMs());
                    body.put("positionSec", ctrl.getPositionSec());
                    body.put("durationSec", ctrl.getDurationSec());
                    body.put("seekable", ctrl.isSeekable());
                    body.put("buffering", ctrl.isBuffering());
                    body.put("recoveryAttempts", ctrl.getRecoveryAttempts());
                    body.put("errorCode", ctrl.getLastErrorWhat());
                    body.put("errorWhat", ctrl.getLastErrorWhat());
                    body.put("errorExtra", ctrl.getLastErrorExtra());
                    body.put("errorStage", ctrl.getLastErrorStage());
                    body.put("androidRelease", Build.VERSION.RELEASE);
                    body.put("sdkInt", Build.VERSION.SDK_INT);
                    body.put("playerName", "Android MediaPlayer (API 19 Native)");
                    body.put("decodeMode", "HW (SurfaceView)");
                    body.put("protocol", ctrl.getProtocol());
                    body.put("activePlayerCount", ctrl.getActivePlayerCount());
                    body.put("viaRelay", ctrl.getCurrentUrl().contains("/api/relay/stream"));
                    if (ctrl.getBufferedSec() >= 0) {
                        body.put("bufferedSec", ctrl.getBufferedSec());
                    }
                    body.put("errorMessage", ctrl.getLastErrorMessage());
                    body.put("bufferingCount", ctrl.getBufferingCount());
                    body.put("totalBufferingMs", ctrl.getTotalBufferingMs());
                    body.put("seekCount", ctrl.getSeekCount());
                    body.put("playerCreatedCount", ctrl.getPlayerCreatedCount());
                    body.put("playerReleasedCount", ctrl.getPlayerReleasedCount());
                    body.put("uptimeSec", ctrl.getUptimeSec());
                    body.put("healthStatus", ctrl.assessHealth());
                    body.put("videoWidth", ctrl.getVideoWidth());
                    body.put("videoHeight", ctrl.getVideoHeight());
                    body.put("wifiDbm", DiagnosticsHelper.getWifiDbm(ctx));
                    body.put("freeRamMb", DiagnosticsHelper.getFreeRamMb(ctx));
                    body.put("statusTimestamp", System.currentTimeMillis());
                    httpJson("POST", serverUrl + "/api/cast/status", body.toString(), 6000);
                } catch (Exception ignore) {}
            }
        });
    }

    private void loop() {
        int backoffSec = 3;
        while (running) {
            try {
                if (deviceId.length() == 0 || deviceToken.length() == 0 || pairCode.length() == 0) {
                    if (!registerDevice(false)) {
                        sleepSec(backoffSec);
                        backoffSec = Math.min(20, backoffSec * 2);
                        continue;
                    }
                    fetchChannels();
                    backoffSec = 3;
                }
                String pollUrl = serverUrl + "/api/remote/poll?deviceId=" + deviceId + "&mode=cast";
                HttpResp r = httpJson("GET", pollUrl, null, 28000);
                if (r.code == 401 || r.code == 404) {
                    deviceToken = "";
                    pairCode = "";
                    continue;
                }
                if (r.code == 200 && r.body != null) {
                    backoffSec = 3;
                    lastPollDiag = "HTTP 200 正常";
                    JSONObject j = new JSONObject(r.body);
                    if (j.has("pairCode") && j.optString("pairCode").length() == 6) {
                        pairCode = j.optString("pairCode");
                    }
                    if (j.has("pairedCount")) {
                        pairedCount = j.optInt("pairedCount", pairedCount);
                    }
                    cb.onCloudStatus(true, pairCode, pairedCount, "已连接云端投屏中心");
                    JSONArray cmds = j.optJSONArray("commands");
                    if (cmds != null && cmds.length() > 0) {
                        // Latest-Request-Wins batch coalescing: find last play/clearPlayback/stop index
                        int lastMediaIdx = -1;
                        for (int i = 0; i < cmds.length(); i++) {
                            JSONObject item = cmds.optJSONObject(i);
                            JSONObject env = item != null ? item.optJSONObject("command") : null;
                            String act = env != null ? env.optString("action", "") : "";
                            if ("play".equals(act) || "clearPlayback".equals(act) || "stop".equals(act)) {
                                lastMediaIdx = i;
                            }
                        }
                        for (int i = 0; i < cmds.length(); i++) {
                            JSONObject item = cmds.optJSONObject(i);
                            if (item == null) continue;
                            String cmdId = item.optString("cmdId", "");
                            JSONObject env = item.optJSONObject("command");
                            if (env == null) continue;
                            String act = env.optString("action", "");
                            if (i < lastMediaIdx && ("play".equals(act) || "seek".equals(act) || "switchSource".equals(act) || "selectEpisode".equals(act))) {
                                sendAckAsync(cmdId, true, "已由更新指令替代");
                                continue;
                            }
                            cb.onCastCommand(cmdId, env);
                        }
                    }
                } else {
                    lastPollDiag = "HTTP " + r.code;
                    cb.onCloudStatus(false, pairCode, pairedCount, "云端连接异常 (HTTP " + r.code + ")");
                    sleepSec(backoffSec);
                    backoffSec = Math.min(20, backoffSec * 2);
                }
            } catch (Exception e) {
                lastPollDiag = e.getClass().getSimpleName() + ": " + e.getMessage();
                cb.onCloudStatus(false, pairCode, pairedCount, "正在重连云端: " + e.getClass().getSimpleName());
                sleepSec(backoffSec);
                backoffSec = Math.min(20, backoffSec * 2);
            }
        }
    }

    private boolean registerDevice(boolean forceNewCode) {
        try {
            DeviceProfile prof = DeviceProfile.resolve(ctx);
            JSONObject body = new JSONObject();
            body.put("clientType", "android-cast-receiver");
            body.put("deviceName", deviceName);
            body.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
            body.put("sdkInt", Build.VERSION.SDK_INT);
            body.put("profile", prof.id);
            body.put("installUuid", DeviceProfile.getOrCreateInstallUuid(ctx));
            body.put("appVersion", "0.5");
            if (deviceId.length() > 0) body.put("deviceId", deviceId);
            if (forceNewCode) body.put("forceNewCode", true);
            long t0 = System.currentTimeMillis();
            HttpResp r = httpJson("POST", serverUrl + "/api/remote/register", body.toString(), 9000);
            long ms = System.currentTimeMillis() - t0;
            if (r.code == 200 && r.body != null) {
                JSONObject j = new JSONObject(r.body);
                deviceId = j.optString("deviceId", deviceId);
                deviceToken = j.optString("deviceToken", deviceToken);
                pairCode = j.optString("pairCode", pairCode);
                pairedCount = j.optInt("pairedCount", 0);
                lastRegisterDiag = "HTTP 200 (" + ms + "ms)";
                ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
                        .putString("deviceId", deviceId)
                        .putString("deviceToken", deviceToken)
                        .apply();
                cb.onCloudStatus(true, pairCode, pairedCount, "已连接云端 · 准备投屏");
                return true;
            }
            lastRegisterDiag = "HTTP " + r.code + " (" + ms + "ms) " + (r.body != null ? r.body.substring(0, Math.min(80, r.body.length())) : "");
            cb.onCloudStatus(false, pairCode, pairedCount, "注册失败 (HTTP " + r.code + ")");
        } catch (Exception e) {
            lastRegisterDiag = e.getClass().getSimpleName() + ": " + e.getMessage();
            cb.onCloudStatus(false, pairCode, pairedCount, "无法连接云端: " + e.getMessage());
        }
        return false;
    }

    private void fetchChannels() {
        try {
            long t0 = System.currentTimeMillis();
            HttpResp r = httpJson("GET", serverUrl + "/api/cast/channels", null, 9000);
            long ms = System.currentTimeMillis() - t0;
            if (r.code == 200 && r.body != null) {
                JSONObject root = new JSONObject(r.body);
                JSONArray arr = root.optJSONArray("items");
                if (arr != null) {
                    List<ChannelEntry> list = new ArrayList<ChannelEntry>();
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o == null || !"live".equals(o.optString("kind", "live"))) continue;
                        JSONArray uArr = o.optJSONArray("urls");
                        List<String> urls = new ArrayList<String>();
                        if (uArr != null) {
                            for (int k = 0; k < uArr.length(); k++) {
                                String u = uArr.optString(k, "");
                                if (u.startsWith("http://") || u.startsWith("https://")) urls.add(u);
                            }
                        }
                        if (!urls.isEmpty()) {
                            list.add(new ChannelEntry(o.optInt("channelNumber", i + 1), o.optString("name", ""), o.optString("group", ""), urls));
                        }
                    }
                    lastChannelsDiag = "HTTP 200 · 加载 " + list.size() + " 台 (" + ms + "ms)";
                    cb.onChannelsLoaded(list);
                    return;
                }
                lastChannelsDiag = "HTTP 200 但 items 为空";
            } else {
                lastChannelsDiag = "HTTP " + r.code + " (" + ms + "ms)";
            }
        } catch (Exception e) {
            lastChannelsDiag = e.getClass().getSimpleName() + ": " + e.getMessage();
        }
    }

    private static final class HttpResp {
        final int code; final String body;
        HttpResp(int code, String body) { this.code = code; this.body = body; }
    }

    private HttpResp httpJson(String method, String urlStr, String jsonBody, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        if (conn instanceof HttpsURLConnection) {
            ((HttpsURLConnection) conn).setSSLSocketFactory(Tls12SocketFactory.createDefault());
        }
        conn.setRequestMethod(method);
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(timeoutMs);
        // Prevent legacy Android 4.4 / HiSilicon HttpURLConnection stale keep-alive EOF bugs
        conn.setRequestProperty("Connection", "close");
        conn.setRequestProperty("User-Agent", "PanHomeCast/0.4 (Android API " + Build.VERSION.SDK_INT + ")");
        if (deviceToken.length() > 0) {
            conn.setRequestProperty("X-Device-Token", deviceToken);
        }
        if (jsonBody != null) {
            byte[] bytes = jsonBody.getBytes("UTF-8");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setFixedLengthStreamingMode(bytes.length);
            OutputStream os = conn.getOutputStream();
            os.write(bytes);
            os.close();
        }
        int code = conn.getResponseCode();
        InputStream in = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
        String resp = "";
        if (in != null) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) baos.write(buf, 0, n);
            in.close();
            resp = baos.toString("UTF-8");
        }
        conn.disconnect();
        return new HttpResp(code, resp);
    }

    private void sleepSec(int sec) {
        try { Thread.sleep(sec * 1000L); } catch (InterruptedException ignore) {}
    }
}
