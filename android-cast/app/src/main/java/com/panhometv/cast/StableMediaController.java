package com.panhometv.cast;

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
 * Single-instance native MediaPlayer controller tuned for Changhong CHiQ 55Q2F
 * (Android 4.4.2 / API 19, ~200 MB free RAM, 2.4GHz Wi-Fi).
 */
public final class StableMediaController implements SurfaceHolder.Callback {

    public interface Listener {
        void onStateChanged(String state, String toastMessage);
        void onTelemetryChanged();
        void onPlaybackStoppedToStandby();
    }

    public static final class EpisodeItem {
        public final String name;
        public final String url;
        public EpisodeItem(String name, String url) { this.name = name; this.url = url; }
    }

    private static final long LOAD_TIMEOUT_MS = 50000L;
    private static final long BUFFER_TOLERANCE_MS = 28000L;
    private static final int MAX_SAME_SOURCE_RETRIES = 3;
    private static final long[] RETRY_DELAYS_MS = new long[] { 3000L, 6000L, 12000L };

    private final SurfaceView surfaceView;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());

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
    private String posterUrl = "";
    private String vodId = "";
    private final List<String> urls = new ArrayList<String>();
    private final List<EpisodeItem> episodes = new ArrayList<EpisodeItem>();

    private int sameSourceRetries = 0;
    private int bufferingCount = 0;
    private long sessionStartMs = 0;
    private long firstFrameMs = 0;
    private int videoWidth = 0;
    private int videoHeight = 0;
    private int lastErrorCode = 0;
    private String lastErrorMessage = "";
    private boolean buffering = false;
    private boolean wasRecovering = false;
    private int lastProgressPos = -1;
    private long lastProgressAt = 0;
    private boolean pendingStartAfterSurface = false;

    private Runnable loadTimeoutTask;
    private Runnable bufferTimeoutTask;
    private Runnable bufferShowDebounceTask;
    private Runnable retryTask;
    private Runnable watchdogTask;

    public StableMediaController(SurfaceView sv, Listener l) {
        this.surfaceView = sv;
        this.listener = l;
        sv.getHolder().addCallback(this);
    }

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
    public int getLastErrorCode() { return lastErrorCode; }
    public String getLastErrorMessage() { return lastErrorMessage; }
    public boolean isBuffering() { return buffering; }
    public int getRecoveryAttempts() { return sameSourceRetries; }
    public int getBufferingCount() { return bufferingCount; }
    public long getFirstFrameMs() { return firstFrameMs; }
    public int getSessionId() { return sessionId; }
    public String getPosterUrl() { return posterUrl; }
    public String getVodId() { return vodId; }
    public boolean isVod() { return "vod".equals(mediaType); }

    public int getPositionMs() {
        try {
            if (player != null && ("PLAYING".equals(state) || "PAUSED".equals(state) || "BUFFERING".equals(state))) {
                int p = Math.max(0, player.getCurrentPosition());
                if (p > 0) lastValidPositionMs = p;
                return p;
            }
        } catch (Exception ignore) {}
        return isVod() ? lastValidPositionMs : 0;
    }

    public int getDurationMs() {
        try {
            if (player != null && ("PLAYING".equals(state) || "PAUSED".equals(state) || "BUFFERING".equals(state))) {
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
        this.wasRecovering = false;
        this.lastErrorCode = 0;
        this.lastErrorMessage = "";

        if (this.urls.isEmpty()) {
            setState("FAILED", "没有有效的媒体播放地址");
            return;
        }
        startCurrentSource(false);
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

    public void seekToMs(int targetMs) {
        if (!isSeekable() || player == null) return;
        int dur = getDurationMs();
        int clamped = Math.max(0, Math.min(dur > 2000 ? dur - 2000 : targetMs, targetMs));
        try {
            lastValidPositionMs = clamped;
            if (listener != null) listener.onStateChanged(state, "正在调整播放进度…");
            player.seekTo(clamped);
            if (listener != null) listener.onTelemetryChanged();
        } catch (Exception ignore) {}
    }

    public void seekDeltaMs(int deltaMs) {
        if (!isSeekable()) return;
        seekToMs(getPositionMs() + deltaMs);
    }

    public void seekToSec(int targetSec) { seekToMs(targetSec * 1000); }
    public void seekDeltaSec(int deltaSec) { seekDeltaMs(deltaSec * 1000); }

    public void switchSourceNext() {
        if (urls.size() <= 1) return;
        if (isVod()) {
            int curMs = getPositionMs();
            if (curMs > 2000) startPositionMs = curMs;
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
        urls.clear();
        urls.add(ep.url);
        sourceIndex = 0;
        sameSourceRetries = 0;
        startCurrentSource(false);
        return true;
    }

    public void clearPlaybackAndStandby() {
        cancelTimers();
        sessionId++;
        pendingStartAfterSurface = false;
        preservePausedOnPrepare = false;
        releasePlayer();
        buffering = false;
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
        if (listener != null) {
            listener.onPlaybackStoppedToStandby();
        }
    }

    public void stopAndRelease(boolean notifyStandby) {
        cancelTimers();
        sessionId++;
        pendingStartAfterSurface = false;
        releasePlayer();
        buffering = false;
        wasRecovering = false;
        setState("STOPPED", "");
        if (notifyStandby && listener != null) {
            listener.onPlaybackStoppedToStandby();
        }
    }

    private void releasePlayer() {
        if (player != null) {
            try { player.setOnPreparedListener(null); } catch (Exception ignore) {}
            try { player.setOnErrorListener(null); } catch (Exception ignore) {}
            try { player.setOnInfoListener(null); } catch (Exception ignore) {}
            try { player.setOnCompletionListener(null); } catch (Exception ignore) {}
            try { player.setOnVideoSizeChangedListener(null); } catch (Exception ignore) {}
            try { player.stop(); } catch (Exception ignore) {}
            try { player.reset(); } catch (Exception ignore) {}
            try { player.release(); } catch (Exception ignore) {}
            player = null;
        }
    }

    private void startCurrentSource(boolean isRecovery) {
        cancelTimers();
        if (!surfaceReady) {
            pendingStartAfterSurface = true;
            setState("LOADING", "正在初始化画面…");
            return;
        }
        pendingStartAfterSurface = false;
        final int sid = ++sessionId;
        releasePlayer();
        sessionStartMs = System.currentTimeMillis();
        firstFrameMs = 0;
        videoWidth = 0;
        videoHeight = 0;
        buffering = false;
        lastProgressPos = -1;
        lastProgressAt = System.currentTimeMillis();

        final String url = urls.get(Math.min(sourceIndex, urls.size() - 1));
        if (!isRecovery) {
            String loadMsg = isVod()
                    ? (episodeTitle.length() > 0 ? ("正在加载 " + episodeTitle + "…") : "正在加载影片…")
                    : ("正在连接直播… " + title);
            setState("LOADING", loadMsg);
        }

        try {
            final MediaPlayer mp = new MediaPlayer();
            player = mp;
            mp.setAudioStreamType(AudioManager.STREAM_MUSIC);
            mp.setDisplay(surfaceView.getHolder());
            mp.setScreenOnWhilePlaying(true);

            mp.setOnSeekCompleteListener(new MediaPlayer.OnSeekCompleteListener() {
                @Override public void onSeekComplete(MediaPlayer m) {
                    if (sid != sessionId) return;
                    if (listener != null) {
                        listener.onStateChanged(state, "");
                        listener.onTelemetryChanged();
                    }
                }
            });

            mp.setOnVideoSizeChangedListener(new MediaPlayer.OnVideoSizeChangedListener() {
                @Override public void onVideoSizeChanged(MediaPlayer m, int w, int h) {
                    if (sid != sessionId || w <= 0 || h <= 0) return;
                    videoWidth = w;
                    videoHeight = h;
                    applyAspectRatio(w, h);
                    if (listener != null) listener.onTelemetryChanged();
                }
            });

            mp.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override public void onPrepared(MediaPlayer m) {
                    if (sid != sessionId) return;
                    cancelLoadTimeout();
                    if (firstFrameMs == 0) {
                        firstFrameMs = System.currentTimeMillis() - sessionStartMs;
                    }
                    if (startPositionMs > 3000 && isVod()) {
                        try { m.seekTo(startPositionMs); } catch (Exception ignore) {}
                        startPositionMs = 0;
                    }
                    buffering = false;
                    wasRecovering = false;
                    if (preservePausedOnPrepare) {
                        preservePausedOnPrepare = false;
                        setState("PAUSED", "");
                        return;
                    }
                    m.start();
                    // Auto-dismiss buffering quietly without spamming "缓冲完成"
                    setState("PLAYING", "");
                    armWatchdog(sid);
                }
            });

            mp.setOnInfoListener(new MediaPlayer.OnInfoListener() {
                @Override public boolean onInfo(MediaPlayer m, int what, int extra) {
                    if (sid != sessionId) return false;
                    if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) {
                        buffering = true;
                        bufferingCount++;
                        armBufferTimeout(sid);
                        // Debounce short buffering (< 1.5s) to prevent visual flashing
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
                        buffering = false;
                        if (bufferShowDebounceTask != null) { main.removeCallbacks(bufferShowDebounceTask); bufferShowDebounceTask = null; }
                        cancelBufferTimeout();
                        cancelLoadTimeout();
                        if (firstFrameMs == 0) {
                            firstFrameMs = System.currentTimeMillis() - sessionStartMs;
                        }
                        if (!"PLAYING".equals(state)) {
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
                    lastErrorCode = what;
                    lastErrorMessage = "MediaPlayer error(" + what + "," + extra + ")";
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
                            setState("LOADING", "即将播放下一集…");
                            nextEpisode();
                        } else {
                            setState("STOPPED", "本剧已播放完毕");
                        }
                    } else {
                        attemptRecovery(sid, "直播流意外中断");
                    }
                }
            });

            mp.setDataSource(url);
            mp.prepareAsync();
            armLoadTimeout(sid);
        } catch (Exception e) {
            lastErrorCode = -1;
            lastErrorMessage = e.getMessage() != null ? e.getMessage() : "数据源初始化失败";
            attemptRecovery(sid, lastErrorMessage);
        }
    }

    private void armLoadTimeout(final int sid) {
        cancelLoadTimeout();
        loadTimeoutTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || "PLAYING".equals(state)) return;
                attemptRecovery(sid, "起播等待超时");
            }
        };
        main.postDelayed(loadTimeoutTask, LOAD_TIMEOUT_MS);
    }

    private void armBufferTimeout(final int sid) {
        cancelBufferTimeout();
        bufferTimeoutTask = new Runnable() {
            @Override public void run() {
                if (sid != sessionId || !buffering) return;
                attemptRecovery(sid, "持续缓冲超时");
            }
        };
        main.postDelayed(bufferTimeoutTask, BUFFER_TOLERANCE_MS);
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
                                buffering = false;
                                cancelBufferTimeout();
                                setState("PLAYING", "");
                            }
                            if (sameSourceRetries > 0 && (now - sessionStartMs) > 25000L) {
                                sameSourceRetries = 0;
                            }
                        } else if (now - lastProgressAt >= BUFFER_TOLERANCE_MS) {
                            attemptRecovery(sid, "播放进度长时间未推进");
                            return;
                        }
                    } catch (Exception ignore) {}
                    if (listener != null) listener.onTelemetryChanged();
                    main.postDelayed(this, 3000L);
                }
            }
        };
        main.postDelayed(watchdogTask, 3000L);
    }

    private void attemptRecovery(final int sid, String reason) {
        if (sid != sessionId) return;
        // CRITICAL VOD RECOVERY: preserve last valid playback position so episode never restarts from 00:00!
        if (isVod()) {
            int curMs = getPositionMs();
            if (curMs > 2000) startPositionMs = curMs;
            else if (lastValidPositionMs > 2000) startPositionMs = lastValidPositionMs;
        }
        cancelTimers();
        if (sameSourceRetries < MAX_SAME_SOURCE_RETRIES) {
            sameSourceRetries++;
            wasRecovering = true;
            long delay = RETRY_DELAYS_MS[Math.min(sameSourceRetries - 1, RETRY_DELAYS_MS.length - 1)];
            String recMsg = (isVod() ? "正在恢复视频播放…" : "正在恢复直播连接…") + " (" + sameSourceRetries + "/" + MAX_SAME_SOURCE_RETRIES + ")";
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
        buffering = false;
        wasRecovering = false;
        lastErrorMessage = reason;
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

    private void cancelLoadTimeout() {
        if (loadTimeoutTask != null) { main.removeCallbacks(loadTimeoutTask); loadTimeoutTask = null; }
    }

    private void cancelBufferTimeout() {
        if (bufferTimeoutTask != null) { main.removeCallbacks(bufferTimeoutTask); bufferTimeoutTask = null; }
    }

    private void cancelTimers() {
        cancelLoadTimeout();
        cancelBufferTimeout();
        if (bufferShowDebounceTask != null) { main.removeCallbacks(bufferShowDebounceTask); bufferShowDebounceTask = null; }
        if (retryTask != null) { main.removeCallbacks(retryTask); retryTask = null; }
        if (watchdogTask != null) { main.removeCallbacks(watchdogTask); watchdogTask = null; }
    }

    private void setState(String next, String toast) {
        state = next;
        if (listener != null) {
            listener.onStateChanged(next, toast);
            listener.onTelemetryChanged();
        }
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        if (pendingStartAfterSurface && !urls.isEmpty()) {
            startCurrentSource(false);
        }
    }

    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (videoWidth > 0 && videoHeight > 0) {
            applyAspectRatio(videoWidth, videoHeight);
        }
    }

    @Override public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
    }
}
