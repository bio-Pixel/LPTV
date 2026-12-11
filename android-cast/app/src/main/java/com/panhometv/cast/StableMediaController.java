package com.panhometv.cast;

import android.content.Context;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.ViewGroup;
import java.util.ArrayList;
import java.util.List;

/**
 * Single-instance native MediaPlayer controller (Universal Cast Lite v0.4).
 * Tuned for Changhong CHiQ 55Q2F & HiSilicon Hi3798MV100 (Android 4.4.2 / API 19).
 *
 * Key stability guarantees:
 * - Strict 12-state machine: IDLE, RESOLVING_SOURCE, PREPARING, SEEKING, PLAYING, PAUSED,
 *   BUFFERING, SWITCHING_SOURCE, RECOVERING, STOPPING, FAILED, ENDED
 * - Safe OnPrepared -> SEEKING -> OnSeekComplete -> PLAYING ordering (prevents API 19 HLS stall)
 * - Full raw native error preservation (what, extra, stage, timestamp) across STOPPED/IDLE
 * - Bounded resource & seek auditing counters for all-day (8h+) stability
 */
public final class StableMediaController implements SurfaceHolder.Callback {

    public interface Listener {
        void onStateChanged(String state, String toastMessage);
        void onTelemetryChanged(boolean immediate);
        void onPlaybackStoppedToStandby();
    }

    public static final class EpisodeItem {
        public final String name;
        public final String url;
        public EpisodeItem(String name, String url) { this.name = name; this.url = url; }
    }

    private static final long[] RETRY_DELAYS_MS = new long[] { 3000L, 6000L, 12000L };

    private final Context ctx;
    private final SurfaceView surfaceView;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final long appStartMs = System.currentTimeMillis();

    private DeviceProfile profile;
    private MediaPlayer player;
    private boolean surfaceReady = false;
    private int sessionId = 0;
    private String state = "IDLE";

    private String mediaType = "live";
    private String title = "";
    private String episodeTitle = "";
    private int episodeIndex = 0;
    private int totalEpisodes = 0;
    private String sourceName = "线路 1";
    private int sourceIndex = 0;
    private int startPositionMs = 0;
    private int lastValidPositionMs = 0;
    private boolean preservePausedOnPrepare = false;
    private boolean pendingStartAfterSeek = false;
    private String posterUrl = "";
    private String vodId = "";
    private final List<String> urls = new ArrayList<String>();
    private final List<EpisodeItem> episodes = new ArrayList<EpisodeItem>();

    // Bounded runtime health & resource audit counters
    private int playerCreatedCount = 0;
    private int playerReleasedCount = 0;
    private int activePlayerCount = 0;
    private int sameSourceRetries = 0;
    private int totalRecoveryCount = 0;
    private int bufferingCount = 0;
    private long bufferingStartedAt = 0;
    private long totalBufferingMs = 0;
    private int seekCount = 0;
    private String lastSeekLog = "无";
    private long sessionStartMs = 0;
    private long firstFrameMs = 0;
    private long lastTelemetryPushMs = 0;
    private int videoWidth = 0;
    private int videoHeight = 0;
    private int revision = 0;
    private int bufferedPercent = -1;
    private String playbackMode = "auto";
    private boolean localTakeoverMode = false;

    // Raw native error preservation (NEVER erased on STOPPED/IDLE)
    private int lastErrorWhat = 0;
    private int lastErrorExtra = 0;
    private String lastErrorStage = "";
    private String lastErrorMessage = "";
    private long lastErrorTimeMs = 0;

    private boolean buffering = false;
    private boolean wasRecovering = false;
    private int lastProgressPos = -1;
    private long lastProgressAt = 0;
    private boolean pendingStartAfterSurface = false;

    private Runnable loadTimeoutTask;
    private Runnable bufferTimeoutTask;
    private Runnable bufferShowDebounceTask;
    private Runnable seekFallbackTask;
    private Runnable retryTask;
    private Runnable watchdogTask;

    @SuppressWarnings("deprecation")
    public StableMediaController(Context ctx, SurfaceView sv, Listener l) {
        this.ctx = ctx.getApplicationContext();
        this.surfaceView = sv;
        this.listener = l;
        this.profile = DeviceProfile.resolve(this.ctx);
        SurfaceHolder holder = sv.getHolder();
        if (this.profile.pushBuffersSurface) {
            try { holder.setType(SurfaceHolder.SURFACE_TYPE_PUSH_BUFFERS); } catch (Exception ignore) {}
        }
        holder.addCallback(this);
    }

    public void reloadProfile() {
        this.profile = DeviceProfile.resolve(this.ctx);
    }

    public int getRevision() { return revision; }
    public String getPlaybackMode() { return playbackMode; }
    public void setPlaybackMode(String mode) {
        if (mode != null && mode.length() > 0) {
            this.playbackMode = mode;
            this.revision++;
        }
    }
    public boolean isLocalTakeoverMode() { return localTakeoverMode; }
    public void handoffToLocalMode() {
        localTakeoverMode = true;
        revision++;
        if (listener != null) {
            listener.onStateChanged(state, "已切换为电视本地播放 · 请使用电视遥控器控制");
        }
    }
    public int getBufferedSec() {
        int dur = getDurationSec();
        if (bufferedPercent < 0 || dur <= 0) return -1;
        int cur = getPositionSec();
        int totalBuf = Math.round((dur * bufferedPercent) / 100f);
        return Math.max(0, totalBuf - cur);
    }
    public String getProtocol() {
        String u = (sourceIndex >= 0 && sourceIndex < urls.size()) ? urls.get(sourceIndex) : "";
        if (u != null && u.toLowerCase().contains(".m3u8")) return "HLS";
        if (u != null && u.toLowerCase().contains(".mp4")) return "MP4";
        return u != null && u.length() > 0 ? "HTTP" : "N/A";
    }
    public String getCurrentUrl() {
        return (sourceIndex >= 0 && sourceIndex < urls.size()) ? urls.get(sourceIndex) : "";
    }

    public DeviceProfile getProfile() { return profile; }
    public String getState() { return state; }
    public String getMediaType() { return mediaType; }
    public String getTitle() { return title; }
    public String getEpisodeTitle() { return episodeTitle; }
    public int getEpisodeIndex() { return episodeIndex; }
    public int getTotalEpisodes() { return totalEpisodes; }
    public String getSourceName() { return sourceName; }
    public int getSourceIndex() { return sourceIndex; }
    public int getVideoWidth() { return videoWidth; }
    public int getVideoHeight() { return videoHeight; }
    public int getLastErrorCode() { return lastErrorWhat; }
    public int getLastErrorWhat() { return lastErrorWhat; }
    public int getLastErrorExtra() { return lastErrorExtra; }
    public String getLastErrorStage() { return lastErrorStage; }
    public String getLastErrorMessage() { return lastErrorMessage; }
    public boolean isBuffering() { return buffering; }
    public int getRecoveryAttempts() { return sameSourceRetries; }
    public int getTotalRecoveryCount() { return totalRecoveryCount; }
    public int getBufferingCount() { return bufferingCount; }
    public long getTotalBufferingMs() { return totalBufferingMs; }
    public int getSeekCount() { return seekCount; }
    public String getLastSeekLog() { return lastSeekLog; }
    public int getPlayerCreatedCount() { return playerCreatedCount; }
    public int getPlayerReleasedCount() { return playerReleasedCount; }
    public int getActivePlayerCount() { return activePlayerCount; }
    public long getFirstFrameMs() { return firstFrameMs; }
    public long getUptimeSec() { return (System.currentTimeMillis() - appStartMs) / 1000L; }
    public boolean isSurfaceReady() { return surfaceReady; }
    public int getSessionId() { return sessionId; }
    public String getPosterUrl() { return posterUrl; }
    public String getVodId() { return vodId; }
    public boolean isVod() { return "vod".equals(mediaType); }

    public String assessHealth() {
        long freeRam = DiagnosticsHelper.getFreeRamMb(ctx);
        if ("FAILED".equals(state)) return "片源响应异常";
        if ("RECOVERING".equals(state) || "SWITCHING_SOURCE".equals(state)) return "播放器恢复中";
        if (freeRam > 0 && freeRam < 90) return "内存压力较高";
        if ("BUFFERING".equals(state) || bufferingCount >= 4) return "网络波动";
        return "正常";
    }

    public int getPositionMs() {
        try {
            if (player != null && ("PLAYING".equals(state) || "PAUSED".equals(state) || "BUFFERING".equals(state) || "SEEKING".equals(state))) {
                int p = Math.max(0, player.getCurrentPosition());
                if (p > 0) lastValidPositionMs = p;
                return p;
            }
        } catch (Exception ignore) {}
        return isVod() ? lastValidPositionMs : 0;
    }

    public int getDurationMs() {
        try {
            if (player != null && ("PLAYING".equals(state) || "PAUSED".equals(state) || "BUFFERING".equals(state) || "SEEKING".equals(state))) {
                int d = player.getDuration();
                return d > 0 ? d : 0;
            }
        } catch (Exception ignore) {}
        return 0;
    }

    public int getPositionSec() { return getPositionMs() / 1000; }
    public int getDurationSec() { return getDurationMs() / 1000; }

    public boolean isSeekable() {
        return isVod() && getDurationMs() > 10000;
    }

    public void playMedia(String type, String mediaTitle, String poster, String vId, String epTitle, int epIdx, int epTotal,
                          String srcName, List<String> mediaUrls, List<EpisodeItem> epList, int startMs, boolean preservePaused) {
        cancelTimers();
        sessionId++;
        this.mediaType = "vod".equalsIgnoreCase(type) ? "vod" : "live";
        this.title = mediaTitle != null ? mediaTitle : "";
        this.posterUrl = poster != null ? poster : "";
        this.vodId = vId != null ? vId : "";
        this.episodeTitle = epTitle != null ? epTitle : "";
        this.episodeIndex = Math.max(0, epIdx);
        this.totalEpisodes = Math.max(0, epTotal);
        this.sourceName = (srcName != null && srcName.length() > 0) ? srcName : "线路 1";
        this.sourceIndex = 0;
        this.startPositionMs = Math.max(0, startMs);
        this.lastValidPositionMs = this.startPositionMs;
        this.preservePausedOnPrepare = preservePaused && isVod();
        this.urls.clear();
        if (mediaUrls != null) {
            for (int i = 0; i < mediaUrls.size(); i++) {
                String u = mediaUrls.get(i);
                if (u != null && (u.startsWith("http://") || u.startsWith("https://"))) {
                    this.urls.add(u);
                }
            }
        }
        this.episodes.clear();
        if (epList != null) { this.episodes.addAll(epList); }
        this.sameSourceRetries = 0;
        this.bufferingCount = 0;
        this.totalBufferingMs = 0;
        this.wasRecovering = false;

        if (this.urls.isEmpty()) {
            recordError(-2, 0, "PLAY_INIT", "没有有效的媒体播放地址");
            setState("FAILED", "没有有效的媒体播放地址");
            return;
        }
        startCurrentSource(false);
    }

    /**
     * Manual Repair Current Playback (修复当前播放):
     * Reinitializes ONLY the current media session at the exact last valid position & playing/paused state,
     * preserving pairing, Cast session, episode and source.
     */
    public boolean repairCurrentPlayback() {
        if (urls.isEmpty()) return false;
        int curPos = getPositionMs();
        boolean wasPaused = "PAUSED".equals(state);
        if (isVod() && curPos > 2000) {
            startPositionMs = curPos;
        }
        preservePausedOnPrepare = wasPaused && isVod();
        sameSourceRetries = 0;
        wasRecovering = true;
        setState("RECOVERING", isVod() ? "正在修复当前视频播放…" : "正在修复当前直播连接…");
        startCurrentSource(true);
        return true;
    }

    public void pause() {
        try {
            if (player != null && player.isPlaying()) {
                player.pause();
                cancelTimers();
                setState("PAUSED", "已暂停");
            }
        } catch (Exception ignore) {}
    }

    public void resume() {
        try {
            if (player != null && "PAUSED".equals(state)) {
                player.start();
                setState("PLAYING", "");
                armWatchdog(sessionId);
            }
        } catch (Exception ignore) {}
    }

    public void togglePlayPause() {
        if ("PAUSED".equals(state)) resume();
        else if ("PLAYING".equals(state)) pause();
    }

    public void seekToMs(int targetMs, String triggerReason) {
        if (!isSeekable() || player == null) return;
        int prevMs = getPositionMs();
        int dur = getDurationMs();
        int clamped = Math.max(0, Math.min(dur > 2000 ? dur - 2000 : targetMs, targetMs));
        try {
            seekCount++;
            lastSeekLog = triggerReason + " " + (prevMs / 1000) + "s->" + (clamped / 1000) + "s";
            lastValidPositionMs = clamped;
            setState("SEEKING", "正在调整播放进度…");
            player.seekTo(clamped);
            armSeekFallback(sessionId);
        } catch (Exception e) {
            recordError(-3, 0, "SEEK", e.getMessage());
        }
    }

    public void seekToMs(int targetMs) { seekToMs(targetMs, "user-seek"); }
    public void seekDeltaMs(int deltaMs) { if (isSeekable()) seekToMs(getPositionMs() + deltaMs, "user-delta"); }
    public void seekToSec(int targetSec) { seekToMs(targetSec * 1000, "user-seek"); }
    public void seekDeltaSec(int deltaSec) { seekDeltaMs(deltaSec * 1000); }

    public void switchSourceNext() {
        if (urls.size() <= 1) return;
        if (isVod()) {
            int curMs = getPositionMs();
            if (curMs > 2000) startPositionMs = curMs;
            preservePausedOnPrepare = "PAUSED".equals(state);
        }
        sourceIndex = (sourceIndex + 1) % urls.size();
        sourceName = "线路 " + (sourceIndex + 1);
        sameSourceRetries = 0;
        wasRecovering = true;
        setState("SWITCHING_SOURCE", isVod() ? ("正在切换播放源…（" + sourceName + "）") : ("正在尝试备用直播源…（" + sourceName + "）"));
        startCurrentSource(true);
    }

    public boolean nextEpisode() {
        if (episodes.isEmpty() || episodeIndex + 1 >= episodes.size()) return false;
        return selectEpisode(episodeIndex + 1);
    }

    public boolean previousEpisode() {
        if (episodes.isEmpty() || episodeIndex - 1 < 0) return false;
        return selectEpisode(episodeIndex - 1);
    }

    public boolean selectEpisode(int idx) {
        if (idx < 0 || idx >= episodes.size()) return false;
        EpisodeItem ep = episodes.get(idx);
        episodeIndex = idx;
        episodeTitle = ep.name;
        startPositionMs = 0;
        lastValidPositionMs = 0;
        preservePausedOnPrepare = false;
        urls.clear();
        urls.add(ep.url);
        sourceIndex = 0;
        sameSourceRetries = 0;
        startCurrentSource(false);
        return true;
    }

    public void clearPlaybackAndStandby() {
        setState("STOPPING", "");
        cancelTimers();
        sessionId++;
        pendingStartAfterSurface = false;
        pendingStartAfterSeek = false;
        preservePausedOnPrepare = false;
        releasePlayer();
        endBufferingTimer();
        wasRecovering = false;
        title = "";
        posterUrl = "";
        vodId = "";
        episodeTitle = "";
        episodeIndex = 0;
        totalEpisodes = 0;
        sourceName = "";
        sourceIndex = 0;
        startPositionMs = 0;
        lastValidPositionMs = 0;
        urls.clear();
        episodes.clear();
        setState("IDLE", "");
        if (listener != null) listener.onPlaybackStoppedToStandby();
    }

    public void stopAndRelease(boolean notifyStandby) {
        setState("STOPPING", "");
        cancelTimers();
        sessionId++;
        pendingStartAfterSurface = false;
        pendingStartAfterSeek = false;
        releasePlayer();
        endBufferingTimer();
        wasRecovering = false;
        setState("STOPPED", "");
        if (notifyStandby && listener != null) listener.onPlaybackStoppedToStandby();
    }

    private void recordError(int what, int extra, String stage, String msg) {
        lastErrorWhat = what;
        lastErrorExtra = extra;
        lastErrorStage = stage != null ? stage : "";
        lastErrorMessage = msg != null ? msg : ("MediaPlayer error(" + what + "," + extra + ")");
        lastErrorTimeMs = System.currentTimeMillis();
    }

    private void endBufferingTimer() {
        if (buffering && bufferingStartedAt > 0) {
            totalBufferingMs += Math.max(0L, System.currentTimeMillis() - bufferingStartedAt);
        }
        buffering = false;
        bufferingStartedAt = 0;
    }

    private void releasePlayer() {
        if (player != null) {
            try { player.setOnPreparedListener(null); } catch (Exception ignore) {}
            try { player.setOnErrorListener(null); } catch (Exception ignore) {}
            try { player.setOnInfoListener(null); } catch (Exception ignore) {}
            try { player.setOnCompletionListener(null); } catch (Exception ignore) {}
            try { player.setOnSeekCompleteListener(null); } catch (Exception ignore) {}
            try { player.setOnVideoSizeChangedListener(null); } catch (Exception ignore) {}
            try { player.stop(); } catch (Exception ignore) {}
            try { player.reset(); } catch (Exception ignore) {}
            try { player.release(); } catch (Exception ignore) {}
            player = null;
            playerReleasedCount++;
            activePlayerCount = 0;
        }
    }

    private void startCurrentSource(boolean isRecovery) {
        cancelTimers();
        if (!surfaceReady) {
            pendingStartAfterSurface = true;
            setState("PREPARING", "正在初始化画面…");
            return;
        }
        pendingStartAfterSurface = false;
        pendingStartAfterSeek = false;
        final int sid = ++sessionId;
        releasePlayer();
        sessionStartMs = System.currentTimeMillis();
        firstFrameMs = 0;
        videoWidth = 0;
        videoHeight = 0;
        endBufferingTimer();
        lastProgressPos = -1;
        lastProgressAt = System.currentTimeMillis();

        final String url = urls.get(Math.min(sourceIndex, urls.size() - 1));
        if (!isRecovery) {
            String loadMsg = isVod()
                    ? (episodeTitle.length() > 0 ? ("正在加载 " + episodeTitle + "…") : "正在加载影片…")
                    : ("正在连接直播… " + title);
            setState("PREPARING", loadMsg);
        }

        try {
            final MediaPlayer mp = new MediaPlayer();
            player = mp;
            playerCreatedCount++;
            activePlayerCount = 1;
            mp.setAudioStreamType(AudioManager.STREAM_MUSIC);
            mp.setDisplay(surfaceView.getHolder());
            mp.setScreenOnWhilePlaying(true);

            mp.setOnSeekCompleteListener(new MediaPlayer.OnSeekCompleteListener() {
                @Override public void onSeekComplete(MediaPlayer m) {
                    if (sid != sessionId) return;
                    cancelSeekFallback();
                    if (pendingStartAfterSeek) {
                        pendingStartAfterSeek = false;
                        if (preservePausedOnPrepare) {
                            preservePausedOnPrepare = false;
                            setState("PAUSED", "");
                            return;
                        }
                        try { m.start(); } catch (Exception ignore) {}
                        setState("PLAYING", "");
                        armWatchdog(sid);
                        return;
                    }
                    if ("SEEKING".equals(state)) {
                        setState(m.isPlaying() ? "PLAYING" : "PAUSED", "");
                    } else if (listener != null) {
                        listener.onTelemetryChanged(true);
                    }
                }
            });

            mp.setOnBufferingUpdateListener(new MediaPlayer.OnBufferingUpdateListener() {
                @Override public void onBufferingUpdate(MediaPlayer m, int percent) {
                    if (sid != sessionId) return;
                    bufferedPercent = percent;
                }
            });

            mp.setOnVideoSizeChangedListener(new MediaPlayer.OnVideoSizeChangedListener() {
                @Override public void onVideoSizeChanged(MediaPlayer m, int w, int h) {
                    if (sid != sessionId || w <= 0 || h <= 0) return;
                    videoWidth = w;
                    videoHeight = h;
                    applyAspectRatio(w, h);
                    if (listener != null) listener.onTelemetryChanged(true);
                }
            });

            mp.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override public void onPrepared(MediaPlayer m) {
                    if (sid != sessionId) return;
                    cancelLoadTimeout();
                    if (firstFrameMs == 0) {
                        firstFrameMs = System.currentTimeMillis() - sessionStartMs;
                    }
                    endBufferingTimer();
                    wasRecovering = false;
                    // Safe Android 4.4.2 ordering: seekTo BEFORE start() and wait for OnSeekComplete!
                    if (startPositionMs > 3000 && isVod()) {
                        int target = startPositionMs;
                        startPositionMs = 0;
                        pendingStartAfterSeek = true;
                        seekCount++;
                        lastSeekLog = "initial-resume 0s->" + (target / 1000) + "s";
                        setState("SEEKING", "正在恢复播放进度…");
                        try {
                            m.seekTo(target);
                            armSeekFallback(sid);
                            return;
                        } catch (Exception ignore) {
                            pendingStartAfterSeek = false;
                        }
                    }
                    if (preservePausedOnPrepare) {
                        preservePausedOnPrepare = false;
                        setState("PAUSED", "");
                        return;
                    }
                    m.start();
                    setState("PLAYING", "");
                    armWatchdog(sid);
                }
            });

            mp.setOnInfoListener(new MediaPlayer.OnInfoListener() {
                @Override public boolean onInfo(MediaPlayer m, int what, int extra) {
                    if (sid != sessionId) return false;
                    if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) {
                        if (!buffering) {
                            buffering = true;
                            bufferingStartedAt = System.currentTimeMillis();
                            bufferingCount++;
                        }
                        armBufferTimeout(sid);
                        if (bufferShowDebounceTask != null) main.removeCallbacks(bufferShowDebounceTask);
                        bufferShowDebounceTask = new Runnable() {
                            @Override public void run() {
                                if (sid == sessionId && buffering) {
                                    setState("BUFFERING", "正在缓冲…");
                                }
                            }
                        };
                        main.postDelayed(bufferShowDebounceTask, 1500L);
                    } else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END || what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) {
                        endBufferingTimer();
                        if (bufferShowDebounceTask != null) { main.removeCallbacks(bufferShowDebounceTask); bufferShowDebounceTask = null; }
                        cancelBufferTimeout();
                        cancelLoadTimeout();
                        if (firstFrameMs == 0) {
                            firstFrameMs = System.currentTimeMillis() - sessionStartMs;
                        }
                        if (!"PLAYING".equals(state) && !"PAUSED".equals(state)) {
                            wasRecovering = false;
                            setState("PLAYING", "");
                        }
                    }
                    return false;
                }
            });

            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override public boolean onError(MediaPlayer m, int what, int extra) {
                    if (sid != sessionId) return true;
                    String stage = state;
                    recordError(what, extra, stage, "MediaPlayer(what=" + what + ", extra=" + extra + ") @" + stage);
                    attemptRecovery(sid, lastErrorMessage);
                    return true;
                }
            });

            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override public void onCompletion(MediaPlayer m) {
                    if (sid != sessionId) return;
                    cancelTimers();
                    if (isVod()) {
                        if (episodeIndex + 1 < episodes.size()) {
                            setState("PREPARING", "即将播放下一集…");
                            nextEpisode();
                        } else {
                            setState("ENDED", "本剧已播放完毕");
                        }
                    } else {
                        recordError(-4, 0, "LIVE_COMPLETION", "直播流意外中断");
                        attemptRecovery(sid, "直播流意外中断");
                    }
                }
            });

            mp.setDataSource(url);
            mp.prepareAsync();
            armLoadTimeout(sid);
        } catch (Exception e) {
            recordError(-1, 0, "DATA_SOURCE", e.getClass().getSimpleName() + ": " + e.getMessage());
            attemptRecovery(sid, lastErrorMessage);
        }
    }

    private void armLoadTimeout(final int sid) {
        cancelLoadTimeout();
        loadTimeoutTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || "PLAYING".equals(state)) return;
                recordError(-110, 0, "PREPARE_TIMEOUT", "起播等待超时(" + (profile.loadTimeoutMs / 1000) + "s)");
                attemptRecovery(sid, lastErrorMessage);
            }
        };
        main.postDelayed(loadTimeoutTask, profile.loadTimeoutMs);
    }

    private void armBufferTimeout(final int sid) {
        cancelBufferTimeout();
        bufferTimeoutTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || !buffering) return;
                recordError(-111, 0, "BUFFER_TIMEOUT", "持续缓冲超时(" + (profile.bufferToleranceMs / 1000) + "s)");
                attemptRecovery(sid, lastErrorMessage);
            }
        };
        main.postDelayed(bufferTimeoutTask, profile.bufferToleranceMs);
    }

    private void armSeekFallback(final int sid) {
        cancelSeekFallback();
        seekFallbackTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || player == null) return;
                if (pendingStartAfterSeek) {
                    pendingStartAfterSeek = false;
                    if (!preservePausedOnPrepare) {
                        try { player.start(); } catch (Exception ignore) {}
                        setState("PLAYING", "");
                        armWatchdog(sid);
                    } else {
                        preservePausedOnPrepare = false;
                        setState("PAUSED", "");
                    }
                } else if ("SEEKING".equals(state)) {
                    setState(player.isPlaying() ? "PLAYING" : "PAUSED", "");
                }
            }
        };
        main.postDelayed(seekFallbackTask, 6000L);
    }

    private void armWatchdog(final int sid) {
        if (watchdogTask != null) main.removeCallbacks(watchdogTask);
        lastProgressAt = System.currentTimeMillis();
        watchdogTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || player == null) return;
                if ("PLAYING".equals(state) || "BUFFERING".equals(state)) {
                    try {
                        int pos = player.getCurrentPosition();
                        long now = System.currentTimeMillis();
                        if (pos != lastProgressPos && pos > 0) {
                            lastProgressPos = pos;
                            lastValidPositionMs = pos;
                            lastProgressAt = now;
                            if (buffering) {
                                endBufferingTimer();
                                cancelBufferTimeout();
                                setState("PLAYING", "");
                            }
                            if (sameSourceRetries > 0 && (now - sessionStartMs) > 25000L) {
                                sameSourceRetries = 0;
                            }
                        } else if (now - lastProgressAt >= profile.bufferToleranceMs) {
                            recordError(-112, 0, "PROGRESS_STALL", "播放进度未推进(" + (profile.bufferToleranceMs / 1000) + "s)");
                            attemptRecovery(sid, lastErrorMessage);
                            return;
                        }
                        // Rate-limit periodic telemetry to every 6s (single-thread executor, zero thread storm!)
                        if (listener != null && (now - lastTelemetryPushMs) >= 6000L) {
                            lastTelemetryPushMs = now;
                            listener.onTelemetryChanged(false);
                        }
                    } catch (Exception ignore) {}
                    main.postDelayed(this, 3000L);
                }
            }
        };
        main.postDelayed(watchdogTask, 3000L);
    }

    private void attemptRecovery(final int sid, String reason) {
        if (sid != sessionId) return;
        if (isVod()) {
            int curMs = getPositionMs();
            if (curMs > 2000) startPositionMs = curMs;
            else if (lastValidPositionMs > 2000) startPositionMs = lastValidPositionMs;
        }
        cancelTimers();
        if (sameSourceRetries < profile.maxRetries) {
            sameSourceRetries++;
            totalRecoveryCount++;
            wasRecovering = true;
            long delay = RETRY_DELAYS_MS[Math.min(sameSourceRetries - 1, RETRY_DELAYS_MS.length - 1)];
            String recMsg = (isVod() ? "正在恢复视频播放…" : "正在恢复直播连接…") + " (" + sameSourceRetries + "/" + profile.maxRetries + ")";
            setState("RECOVERING", recMsg);
            retryTask = new Runnable() {
                @Override public void run() {
                    if (sid != sessionId) return;
                    startCurrentSource(true);
                }
            };
            main.postDelayed(retryTask, delay);
            return;
        }
        if (sourceIndex + 1 < urls.size()) {
            sourceIndex++;
            sourceName = "线路 " + (sourceIndex + 1);
            sameSourceRetries = 0;
            wasRecovering = true;
            setState("SWITCHING_SOURCE", isVod() ? ("正在切换播放源…（" + sourceName + "）") : ("正在尝试备用直播源…（" + sourceName + "）"));
            startCurrentSource(true);
            return;
        }
        releasePlayer();
        endBufferingTimer();
        wasRecovering = false;
        setState("FAILED", "播放失败：" + reason);
    }

    private void applyAspectRatio(int vidW, int vidH) {
        ViewGroup parent = (ViewGroup) surfaceView.getParent();
        if (parent == null || parent.getWidth() <= 0 || parent.getHeight() <= 0) return;
        int pw = parent.getWidth();
        int ph = parent.getHeight();
        float videoRatio = (float) vidW / (float) vidH;
        float screenRatio = (float) pw / (float) ph;
        int targetW = pw;
        int targetH = ph;
        if (videoRatio > screenRatio) {
            targetH = Math.round(pw / videoRatio);
        } else {
            targetW = Math.round(ph * videoRatio);
        }
        ViewGroup.LayoutParams lp = surfaceView.getLayoutParams();
        if (lp != null) {
            lp.width = targetW;
            lp.height = targetH;
            surfaceView.setLayoutParams(lp);
        }
    }

    private void cancelLoadTimeout() { if (loadTimeoutTask != null) { main.removeCallbacks(loadTimeoutTask); loadTimeoutTask = null; } }
    private void cancelBufferTimeout() { if (bufferTimeoutTask != null) { main.removeCallbacks(bufferTimeoutTask); bufferTimeoutTask = null; } }
    private void cancelSeekFallback() { if (seekFallbackTask != null) { main.removeCallbacks(seekFallbackTask); seekFallbackTask = null; } }

    private void cancelTimers() {
        cancelLoadTimeout();
        cancelBufferTimeout();
        cancelSeekFallback();
        if (bufferShowDebounceTask != null) { main.removeCallbacks(bufferShowDebounceTask); bufferShowDebounceTask = null; }
        if (retryTask != null) { main.removeCallbacks(retryTask); retryTask = null; }
        if (watchdogTask != null) { main.removeCallbacks(watchdogTask); watchdogTask = null; }
    }

    private void setState(String next, String toast) {
        state = next;
        revision++;
        lastTelemetryPushMs = System.currentTimeMillis();
        if (listener != null) {
            listener.onStateChanged(next, toast);
            listener.onTelemetryChanged(true);
        }
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        if (pendingStartAfterSurface && !urls.isEmpty()) {
            startCurrentSource(false);
        }
    }

    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (videoWidth > 0 && videoHeight > 0) applyAspectRatio(videoWidth, videoHeight);
    }

    @Override public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
    }
}
