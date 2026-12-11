package com.panhometv.cast;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Pan Home TV Cast — Ultra-lightweight native Android 4.4.2 (API 19) Cast Receiver.
 * Zero WebView, zero Play Services, pure SurfaceView + MediaPlayer + physical remote support.
 */
public class CastActivity extends Activity implements StableMediaController.Listener, CloudCastClient.Callback {

    private static final int BG_DARK = 0xFF0B0D12;
    private static final int CARD_BG = 0xFF151923;
    private static final int ORANGE = 0xFFFF8A2B;
    private static final int TEXT_MAIN = 0xFFF3F5F8;
    private static final int TEXT_SUB = 0xFFB0BAC9;

    private final Handler main = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private FrameLayout playerLayer;
    private SurfaceView surfaceView;
    private TextView osdText;
    private TextView recoveryToast;
    private TextView digitHud;

    private LinearLayout standbyLayer;
    private TextView pairCodeView;
    private TextView cloudStatusView;
    private TextView deviceMetaView;

    private ScrollView diagLayer;
    private TextView diagTextView;
    private TextView remoteKeyView;
    private EditText testUrlInput;
    private EditText serverUrlInput;

    // Embedded WebView Portal + Maintenance Toolbar (lazy-created only when opened, zero overhead in pure native Cast mode!)
    private LinearLayout webPortalLayer;
    private WebView portalWebView;
    private TextView webStatusText;
    private boolean inWebPortal = false;

    private StableMediaController mediaCtrl;
    private CloudCastClient cloudClient;
    private final List<CloudCastClient.ChannelEntry> channels = new ArrayList<CloudCastClient.ChannelEntry>();
    private int currentChannelIdx = 0;

    private StringBuilder digitBuf = new StringBuilder();
    private Runnable digitCommitTask;
    private Runnable osdHideTask;
    private Runnable toastHideTask;
    private boolean inPlayback = false;
    private boolean inDiag = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG_DARK);

        buildPlayerLayer();
        buildStandbyLayer();
        buildDiagnosticsLayer();

        root.addView(playerLayer);
        root.addView(standbyLayer);
        root.addView(diagLayer);
        setContentView(root);

        mediaCtrl = new StableMediaController(this, surfaceView, this);
        cloudClient = new CloudCastClient(this, this);
        cloudClient.start();
        refreshStandbyMeta();
    }

    private void buildPlayerLayer() {
        playerLayer = new FrameLayout(this);
        playerLayer.setBackgroundColor(Color.BLACK);
        playerLayer.setVisibility(View.GONE);

        surfaceView = new SurfaceView(this);
        FrameLayout.LayoutParams svLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER);
        playerLayer.addView(surfaceView, svLp);

        osdText = new TextView(this);
        osdText.setTextColor(TEXT_MAIN);
        osdText.setTextSize(20);
        osdText.setPadding(24, 14, 24, 14);
        osdText.setBackgroundColor(0xCC0D1018);
        osdText.setVisibility(View.GONE);
        FrameLayout.LayoutParams osdLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.LEFT);
        osdLp.setMargins(28, 24, 28, 0);
        playerLayer.addView(osdText, osdLp);

        recoveryToast = new TextView(this);
        recoveryToast.setTextColor(TEXT_MAIN);
        recoveryToast.setTextSize(17);
        recoveryToast.setPadding(24, 12, 24, 12);
        recoveryToast.setBackgroundColor(0xDD141824);
        recoveryToast.setVisibility(View.GONE);
        FrameLayout.LayoutParams toastLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        toastLp.setMargins(0, 24, 0, 0);
        playerLayer.addView(recoveryToast, toastLp);

        digitHud = new TextView(this);
        digitHud.setTextColor(ORANGE);
        digitHud.setTextSize(42);
        digitHud.setTypeface(Typeface.DEFAULT_BOLD);
        digitHud.setPadding(24, 10, 24, 10);
        digitHud.setBackgroundColor(0xCC0D1018);
        digitHud.setVisibility(View.GONE);
        FrameLayout.LayoutParams digLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.RIGHT);
        digLp.setMargins(0, 24, 32, 0);
        playerLayer.addView(digitHud, digLp);
    }

    private void buildStandbyLayer() {
        standbyLayer = new LinearLayout(this);
        standbyLayer.setOrientation(LinearLayout.VERTICAL);
        standbyLayer.setGravity(Gravity.CENTER);
        standbyLayer.setPadding(56, 36, 56, 36);
        standbyLayer.setBackgroundColor(BG_DARK);

        TextView brand = new TextView(this);
        brand.setText("PAN HOME TV · CAST RECEIVER");
        brand.setTextColor(ORANGE);
        brand.setTextSize(15);
        brand.setTypeface(Typeface.DEFAULT_BOLD);
        standbyLayer.addView(brand);

        TextView readyTitle = new TextView(this);
        readyTitle.setText("准备投屏");
        readyTitle.setTextColor(TEXT_MAIN);
        readyTitle.setTextSize(38);
        readyTitle.setTypeface(Typeface.DEFAULT_BOLD);
        readyTitle.setPadding(0, 8, 0, 8);
        standbyLayer.addView(readyTitle);

        LinearLayout codeCard = new LinearLayout(this);
        codeCard.setOrientation(LinearLayout.VERTICAL);
        codeCard.setGravity(Gravity.CENTER);
        codeCard.setPadding(48, 22, 48, 22);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(CARD_BG);
        cardBg.setCornerRadius(20);
        cardBg.setStroke(2, 0x33FFFFFF);
        codeCard.setBackground(cardBg);

        TextView codeHint = new TextView(this);
        codeHint.setText("请在 iPad / 手机 LPTV 点击「投屏」，输入下方 6 位配对码");
        codeHint.setTextColor(TEXT_SUB);
        codeHint.setTextSize(15);
        codeCard.addView(codeHint);

        pairCodeView = new TextView(this);
        pairCodeView.setText("------");
        pairCodeView.setTextColor(ORANGE);
        pairCodeView.setTextSize(54);
        pairCodeView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        pairCodeView.setPadding(0, 8, 0, 4);
        codeCard.addView(pairCodeView);

        cloudStatusView = new TextView(this);
        cloudStatusView.setText("正在连接云端投屏服务…");
        cloudStatusView.setTextColor(TEXT_SUB);
        cloudStatusView.setTextSize(14);
        codeCard.addView(cloudStatusView);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cardLp.setMargins(0, 14, 0, 18);
        standbyLayer.addView(codeCard, cardLp);

        deviceMetaView = new TextView(this);
        deviceMetaView.setTextColor(TEXT_SUB);
        deviceMetaView.setTextSize(14);
        deviceMetaView.setGravity(Gravity.CENTER);
        deviceMetaView.setPadding(0, 0, 0, 20);
        standbyLayer.addView(deviceMetaView);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);

        Button btnLive = makeTvButton("直接看 CCTV-1");
        btnLive.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                playDirectLiveUrl("CCTV-1 综合", "http://ottrrs.hl.chinamobile.com/PLTV/88888888/224/3221226016/index.m3u8");
            }
        });
        Button btnRefresh = makeTvButton("刷新配对码");
        btnRefresh.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                cloudStatusView.setText("正在刷新配对码…");
                cloudClient.refreshPairCodeAsync();
            }
        });
        Button btnDiag = makeTvButton("诊断与手动测试");
        btnDiag.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { openDiagnostics(); }
        });
        Button btnWeb = makeTvButton("网页门户与维护");
        btnWeb.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { openWebPortal(); }
        });

        btnRow.addView(btnLive);
        btnRow.addView(btnRefresh);
        btnRow.addView(btnDiag);
        btnRow.addView(btnWeb);
        standbyLayer.addView(btnRow);
        btnLive.requestFocus();
    }

    private void ensureWebPortalBuilt() {
        if (webPortalLayer != null) return;
        webPortalLayer = new LinearLayout(this);
        webPortalLayer.setOrientation(LinearLayout.VERTICAL);
        webPortalLayer.setBackgroundColor(BG_DARK);
        webPortalLayer.setVisibility(View.GONE);

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setBackgroundColor(CARD_BG);
        toolbar.setPadding(16, 10, 16, 10);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);

        Button bLocal = makeTvButton("切换本地播放");
        bLocal.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { handoffToLocalPlaybackFromUi(); }
        });
        Button bReload = makeTvButton("刷新网页");
        bReload.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { reloadPortalWebView(); }
        });
        Button bClearCache = makeTvButton("清除网页缓存");
        bClearCache.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { clearPortalCacheOnly(); }
        });
        Button bReset = makeTvButton("重置网页数据");
        bReset.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { confirmResetPortalData(); }
        });
        Button bDiag = makeTvButton("播放诊断");
        bDiag.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { closeWebPortal(); openDiagnostics(); }
        });
        Button bHome = makeTvButton("返回首页");
        bHome.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { closeWebPortal(); }
        });

        toolbar.addView(bLocal);
        toolbar.addView(bReload);
        toolbar.addView(bClearCache);
        toolbar.addView(bReset);
        toolbar.addView(bDiag);
        toolbar.addView(bHome);

        webStatusText = new TextView(this);
        webStatusText.setTextColor(TEXT_SUB);
        webStatusText.setTextSize(13);
        webStatusText.setPadding(18, 6, 18, 6);
        webStatusText.setText("内嵌网页维护工具：清除网页缓存仅清理静态资源缓存，默认保留 Cookie、登录状态、收藏与观看历史。");

        portalWebView = new WebView(this);
        WebSettings ws = portalWebView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        portalWebView.setWebViewClient(new WebViewClient());
        portalWebView.addJavascriptInterface(new Object() {
            @JavascriptInterface public void reloadPage() {
                main.post(new Runnable() { @Override public void run() { reloadPortalWebView(); } });
            }
            @JavascriptInterface public void clearWebCache() {
                main.post(new Runnable() { @Override public void run() { clearPortalCacheOnly(); } });
            }
            @JavascriptInterface public void resetAllWebData() {
                main.post(new Runnable() { @Override public void run() { confirmResetPortalData(); } });
            }
            @JavascriptInterface public void handoffLocal() {
                main.post(new Runnable() { @Override public void run() { handoffToLocalPlaybackFromUi(); } });
            }
        }, "PanHomeTVNative");

        webPortalLayer.addView(toolbar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        webPortalLayer.addView(webStatusText, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        webPortalLayer.addView(portalWebView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(webPortalLayer);
    }

    private void openWebPortal() {
        ensureWebPortalBuilt();
        inWebPortal = true;
        inDiag = false;
        inPlayback = false;
        standbyLayer.setVisibility(View.GONE);
        diagLayer.setVisibility(View.GONE);
        playerLayer.setVisibility(View.GONE);
        webPortalLayer.setVisibility(View.VISIBLE);
        if (portalWebView.getUrl() == null || portalWebView.getUrl().length() == 0) {
            portalWebView.loadUrl(cloudClient.getServerUrl());
        }
    }

    private void closeWebPortal() {
        inWebPortal = false;
        if (webPortalLayer != null) webPortalLayer.setVisibility(View.GONE);
        standbyLayer.setVisibility(View.VISIBLE);
    }

    private void reloadPortalWebView() {
        if (portalWebView == null) return;
        cloudClient.reportStatusAsync(mediaCtrl);
        webStatusText.setText("正在刷新网页并保留观看状态…");
        portalWebView.reload();
    }

    private void clearPortalCacheOnly() {
        if (portalWebView == null) return;
        // Clear ONLY WebView HTTP/resource cache — NEVER delete Cookies, localStorage, IndexedDB, favorites or history!
        portalWebView.clearCache(true);
        webStatusText.setText("已清除 WebView 网页静态缓存（已保留登录状态、Cookie、收藏、观看历史与片源配置），正在重新加载…");
        portalWebView.reload();
    }

    private void confirmResetPortalData() {
        new AlertDialog.Builder(this)
                .setTitle("重置网页数据（二次确认）")
                .setMessage("此操作将清除所有本地网页数据（包括 Cookie、localStorage、收藏、观看历史与片源配置），确定继续吗？")
                .setPositiveButton("确定彻底重置", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        if (portalWebView != null) {
                            portalWebView.clearCache(true);
                            try { WebStorage.getInstance().deleteAllData(); } catch (Exception ignore) {}
                            try { CookieManager.getInstance().removeAllCookie(); } catch (Exception ignore) {}
                            webStatusText.setText("已重置全部网页数据，正在重新加载…");
                            portalWebView.loadUrl(cloudClient.getServerUrl());
                        }
                    }
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void handoffToLocalPlaybackFromUi() {
        if (mediaCtrl.getCurrentUrl() != null && mediaCtrl.getCurrentUrl().length() > 0) {
            closeWebPortal();
            enterPlaybackView();
            mediaCtrl.handoffToLocalMode();
            cloudClient.reportStatusAsync(mediaCtrl);
        } else {
            if (webStatusText != null) webStatusText.setText("当前无正在进行的投屏视频可接管，请先播放影片或直播。");
        }
    }

    private void buildDiagnosticsLayer() {
        diagLayer = new ScrollView(this);
        diagLayer.setBackgroundColor(BG_DARK);
        diagLayer.setVisibility(View.GONE);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(40, 28, 40, 36);

        TextView head = new TextView(this);
        head.setText("Pan Home TV Cast · 硬件 / 网络 / 遥控器诊断与手动播流测试");
        head.setTextColor(ORANGE);
        head.setTextSize(20);
        head.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(head);

        diagTextView = new TextView(this);
        diagTextView.setTextColor(TEXT_MAIN);
        diagTextView.setTextSize(14);
        diagTextView.setTypeface(Typeface.MONOSPACE);
        diagTextView.setBackgroundColor(CARD_BG);
        diagTextView.setPadding(18, 14, 18, 14);
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dLp.setMargins(0, 12, 0, 12);
        box.addView(diagTextView, dLp);

        remoteKeyView = new TextView(this);
        remoteKeyView.setText("实体遥控器键值监听：按长虹遥控器任意键可查看真实 KeyCode");
        remoteKeyView.setTextColor(ORANGE);
        remoteKeyView.setTextSize(14);
        remoteKeyView.setPadding(0, 4, 0, 12);
        box.addView(remoteKeyView);

        TextView urlLabel = new TextView(this);
        urlLabel.setText("手动输入已授权 HLS (M3U8) 或 MP4 测试地址：");
        urlLabel.setTextColor(TEXT_SUB);
        urlLabel.setTextSize(14);
        box.addView(urlLabel);

        testUrlInput = new EditText(this);
        testUrlInput.setText("http://ottrrs.hl.chinamobile.com/PLTV/88888888/224/3221226016/index.m3u8");
        testUrlInput.setTextColor(TEXT_MAIN);
        testUrlInput.setBackgroundColor(CARD_BG);
        testUrlInput.setPadding(14, 10, 14, 10);
        testUrlInput.setSingleLine(true);
        box.addView(testUrlInput);

        LinearLayout testRow = new LinearLayout(this);
        testRow.setOrientation(LinearLayout.HORIZONTAL);
        testRow.setPadding(0, 10, 0, 14);
        Button btnPlayUrl = makeTvButton("播放此地址");
        btnPlayUrl.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                String u = testUrlInput.getText().toString().trim();
                if (u.startsWith("http://") || u.startsWith("https://")) {
                    playDirectLiveUrl("手动测试流", u);
                }
            }
        });
        Button btnNetTest = makeTvButton("云端连通/测速");
        btnNetTest.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { runNetworkTestAsync(); }
        });
        Button btnRereg = makeTvButton("重新注册并拉频道");
        btnRereg.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                cloudClient.forceReregisterAsync();
                refreshDiagnosticsText("已触发重新注册并拉取频道，2秒后请再次点击刷新…");
            }
        });
        Button btnProfile = makeTvButton("切换兼容策略");
        btnProfile.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                String cur = DeviceProfile.getSavedProfilePref(CastActivity.this);
                int idx = 0;
                for (int i = 0; i < DeviceProfile.PROFILE_IDS.length; i++) {
                    if (DeviceProfile.PROFILE_IDS[i].equals(cur)) { idx = i; break; }
                }
                String next = DeviceProfile.PROFILE_IDS[(idx + 1) % DeviceProfile.PROFILE_IDS.length];
                DeviceProfile.saveProfilePref(CastActivity.this, next);
                mediaCtrl.reloadProfile();
                refreshDiagnosticsText("已切换策略为：" + DeviceProfile.PROFILE_LABELS[(idx + 1) % DeviceProfile.PROFILE_LABELS.length]);
            }
        });
        Button btnBack = makeTvButton("返回待机界面");
        btnBack.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { closeDiagnostics(); }
        });
        testRow.addView(btnPlayUrl);
        testRow.addView(btnNetTest);
        testRow.addView(btnRereg);
        testRow.addView(btnProfile);
        testRow.addView(btnBack);
        box.addView(testRow);

        TextView srvLabel = new TextView(this);
        srvLabel.setText("云端 Home TV 服务地址（无需重启即可生效）：");
        srvLabel.setTextColor(TEXT_SUB);
        srvLabel.setTextSize(14);
        box.addView(srvLabel);

        serverUrlInput = new EditText(this);
        serverUrlInput.setText("http://8.145.55.35:8081");
        serverUrlInput.setTextColor(TEXT_MAIN);
        serverUrlInput.setBackgroundColor(CARD_BG);
        serverUrlInput.setPadding(14, 10, 14, 10);
        serverUrlInput.setSingleLine(true);
        box.addView(serverUrlInput);

        Button btnSaveSrv = makeTvButton("保存服务地址并重连");
        btnSaveSrv.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                cloudClient.updateSettings(serverUrlInput.getText().toString().trim(), null);
                refreshDiagnosticsText("已更新服务地址并重新连接…");
            }
        });
        box.addView(btnSaveSrv);

        diagLayer.addView(box);
    }

    private Button makeTvButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(TEXT_MAIN);
        b.setTextSize(16);
        b.setFocusable(true);
        b.setPadding(24, 12, 24, 12);

        GradientDrawable normal = new GradientDrawable();
        normal.setColor(CARD_BG);
        normal.setCornerRadius(14);
        normal.setStroke(2, 0x33FFFFFF);

        GradientDrawable focused = new GradientDrawable();
        focused.setColor(0xFF232938);
        focused.setCornerRadius(14);
        focused.setStroke(4, ORANGE);

        StateListDrawable sld = new StateListDrawable();
        sld.addState(new int[] { android.R.attr.state_focused }, focused);
        sld.addState(new int[] { android.R.attr.state_pressed }, focused);
        sld.addState(new int[] {}, normal);
        b.setBackground(sld);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(8, 6, 8, 6);
        b.setLayoutParams(lp);
        return b;
    }

    private void refreshStandbyMeta() {
        String meta = Build.MANUFACTURER + " " + Build.MODEL +
                " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")" +
                " · 可用内存 " + DiagnosticsHelper.getFreeRamMb(this) + " MB\n" +
                DiagnosticsHelper.getWifiSummary(this);
        deviceMetaView.setText(meta);
    }

    private void openDiagnostics() {
        inDiag = true;
        serverUrlInput.setText(cloudClient.getServerUrl());
        standbyLayer.setVisibility(View.GONE);
        playerLayer.setVisibility(View.GONE);
        diagLayer.setVisibility(View.VISIBLE);
        refreshDiagnosticsText("");
    }

    private void closeDiagnostics() {
        inDiag = false;
        diagLayer.setVisibility(View.GONE);
        standbyLayer.setVisibility(inPlayback ? View.GONE : View.VISIBLE);
        playerLayer.setVisibility(inPlayback ? View.VISIBLE : View.GONE);
        refreshStandbyMeta();
    }

    private void refreshDiagnosticsText(String extraNet) {
        DisplayMetrics dm = new DisplayMetrics();
        getWindowManager().getDefaultDisplay().getMetrics(dm);
        StringBuilder sb = new StringBuilder();
        sb.append(DiagnosticsHelper.buildHardwareReport(this, dm)).append("\n");
        sb.append("--- 播放健康与资源监控 ---\n");
        sb.append("健康评估: ").append(mediaCtrl.assessHealth())
          .append(" | 运行时长: ").append(mediaCtrl.getUptimeSec()).append("s")
          .append(" | 播放器(建/释/活): ").append(mediaCtrl.getPlayerCreatedCount()).append("/")
          .append(mediaCtrl.getPlayerReleasedCount()).append("/").append(mediaCtrl.getActivePlayerCount()).append("\n");
        sb.append("播放状态: ").append(mediaCtrl.getState())
          .append(" | Surface: ").append(mediaCtrl.isSurfaceReady() ? "就绪" : "未就绪")
          .append(" | 分辨率: ").append(mediaCtrl.getVideoWidth()).append("x").append(mediaCtrl.getVideoHeight())
          .append(" | 首帧: ").append(mediaCtrl.getFirstFrameMs()).append("ms\n");
        sb.append("缓冲: ").append(mediaCtrl.getBufferingCount()).append("次 (累计 ")
          .append(mediaCtrl.getTotalBufferingMs() / 1000).append("s) | 恢复: ")
          .append(mediaCtrl.getTotalRecoveryCount()).append("次 | Seek: ")
          .append(mediaCtrl.getSeekCount()).append("次 [").append(mediaCtrl.getLastSeekLog()).append("]\n");
        sb.append("最近原生错误(保留): what=").append(mediaCtrl.getLastErrorWhat())
          .append(" extra=").append(mediaCtrl.getLastErrorExtra())
          .append(" stage=").append(mediaCtrl.getLastErrorStage())
          .append(" msg=").append(mediaCtrl.getLastErrorMessage()).append("\n");
        sb.append("--- 云端与频道状态 ---\n");
        sb.append("云端地址: ").append(cloudClient.getServerUrl()).append(" | 已加载频道: ").append(channels.size()).append("\n");
        sb.append(cloudClient.getCloudDiagnostics());
        if (extraNet != null && extraNet.length() > 0) {
            sb.append("\n").append(extraNet);
        }
        diagTextView.setText(sb.toString());
    }

    private void runNetworkTestAsync() {
        refreshDiagnosticsText("正在测试 DNS 与云端延迟…");
        new Thread(new Runnable() {
            @Override public void run() {
                final String res = DiagnosticsHelper.runNetworkProbe(cloudClient.getServerUrl());
                main.post(new Runnable() {
                    @Override public void run() { refreshDiagnosticsText(res); }
                });
            }
        }).start();
    }

    private void enterPlaybackView() {
        inPlayback = true;
        inDiag = false;
        diagLayer.setVisibility(View.GONE);
        standbyLayer.setVisibility(View.GONE);
        playerLayer.setVisibility(View.VISIBLE);
    }

    private void enterStandbyView() {
        inPlayback = false;
        playerLayer.setVisibility(View.GONE);
        diagLayer.setVisibility(View.GONE);
        standbyLayer.setVisibility(View.VISIBLE);
        refreshStandbyMeta();
    }

    private void playDirectLiveUrl(String title, String url) {
        enterPlaybackView();
        mediaCtrl.playMedia("live", title, "", "", "", 0, 0, "线路 1", Collections.singletonList(url), null, 0, false);
        showOsd(title + " · 正在连接直播…", 3200);
    }

    private void playChannelIndex(int idx) {
        if (channels.isEmpty()) return;
        currentChannelIdx = ((idx % channels.size()) + channels.size()) % channels.size();
        CloudCastClient.ChannelEntry ch = channels.get(currentChannelIdx);
        enterPlaybackView();
        mediaCtrl.playMedia("live", ch.number + " " + ch.name, "", "", "", 0, 0, "线路 1", ch.urls, null, 0, false);
        showOsd("CH " + ch.number + " · " + ch.name + "（" + ch.group + "）", 3200);
    }

    private void playChannelByNumber(int num) {
        for (int i = 0; i < channels.size(); i++) {
            if (channels.get(i).number == num) {
                playChannelIndex(i);
                return;
            }
        }
        showOsd("未找到频道 " + num, 2500);
    }

    private void showOsd(String text, long ms) {
        if (osdHideTask != null) main.removeCallbacks(osdHideTask);
        osdText.setText(text);
        osdText.setVisibility(View.VISIBLE);
        osdHideTask = new Runnable() {
            @Override public void run() { osdText.setVisibility(View.GONE); }
        };
        main.postDelayed(osdHideTask, ms);
    }

    private void showRecoveryToast(String msg, boolean autoHide) {
        if (toastHideTask != null) main.removeCallbacks(toastHideTask);
        if (msg == null || msg.length() == 0) {
            recoveryToast.setVisibility(View.GONE);
            return;
        }
        recoveryToast.setText(msg);
        recoveryToast.setVisibility(View.VISIBLE);
        if (autoHide) {
            toastHideTask = new Runnable() {
                @Override public void run() { recoveryToast.setVisibility(View.GONE); }
            };
            main.postDelayed(toastHideTask, 2400);
        }
    }

    @Override
    public void onStateChanged(final String state, final String toastMessage) {
        main.post(new Runnable() {
            @Override public void run() {
                if ("PLAYING".equals(state)) {
                    showRecoveryToast(toastMessage, true);
                    showOsd(mediaCtrl.getTitle() + (mediaCtrl.getEpisodeTitle().length() > 0 ? (" · " + mediaCtrl.getEpisodeTitle()) : "") + " · " + mediaCtrl.getSourceName(), 2800);
                } else if ("BUFFERING".equals(state) || "RECOVERING".equals(state) || "SWITCHING_SOURCE".equals(state)) {
                    showRecoveryToast(toastMessage, false);
                } else if ("FAILED".equals(state)) {
                    showRecoveryToast(toastMessage, false);
                } else if ("STOPPED".equals(state)) {
                    showRecoveryToast("", false);
                }
            }
        });
    }

    @Override
    public void onTelemetryChanged(boolean immediate) {
        if (cloudClient != null) cloudClient.reportStatusAsync(mediaCtrl);
    }

    @Override
    public void onPlaybackStoppedToStandby() {
        main.post(new Runnable() {
            @Override public void run() { enterStandbyView(); }
        });
    }

    @Override
    public void onCloudStatus(final boolean online, final String code, final int pairedCount, final String statusText) {
        main.post(new Runnable() {
            @Override public void run() {
                if (code != null && code.length() == 6) {
                    pairCodeView.setText(code.substring(0, 3) + " " + code.substring(3));
                }
                cloudStatusView.setText(statusText + (pairedCount > 0 ? (" · 已配对 " + pairedCount + " 台控制端") : ""));
                cloudStatusView.setTextColor(online ? 0xFF86EFAC : ORANGE);
            }
        });
    }

    @Override
    public void onChannelsLoaded(final List<CloudCastClient.ChannelEntry> list) {
        main.post(new Runnable() {
            @Override public void run() {
                channels.clear();
                channels.addAll(list);
            }
        });
    }

    @Override
    public void onCastCommand(final String cmdId, final JSONObject env) {
        // Immediate command receipt ACK (controller still waits for PLAYING telemetry before stopping local video)
        cloudClient.sendAckAsync(cmdId, true, "电视已收到指令");
        main.post(new Runnable() {
            @Override public void run() { handleCastEnvelope(env); }
        });
    }

    private void handleCastEnvelope(JSONObject env) {
        String action = env.optString("action", "");
        JSONObject p = env.optJSONObject("payload");
        if (p == null) p = new JSONObject();

        if ("play".equals(action)) {
            String url = p.optString("mediaUrl", "");
            if (!(url.startsWith("http://") || url.startsWith("https://"))) return;
            List<String> allUrls = new ArrayList<String>();
            allUrls.add(url);
            JSONArray backups = p.optJSONArray("backupUrls");
            if (backups != null) {
                for (int i = 0; i < backups.length(); i++) {
                    String b = backups.optString(i, "");
                    if (b.startsWith("http://") || b.startsWith("https://")) allUrls.add(b);
                }
            }
            List<StableMediaController.EpisodeItem> eps = new ArrayList<StableMediaController.EpisodeItem>();
            JSONArray epArr = p.optJSONArray("episodes");
            if (epArr != null) {
                for (int i = 0; i < epArr.length(); i++) {
                    JSONObject eo = epArr.optJSONObject(i);
                    if (eo != null) {
                        String eu = eo.optString("url", "");
                        if (eu.startsWith("http://") || eu.startsWith("https://")) {
                            eps.add(new StableMediaController.EpisodeItem(eo.optString("name", "第" + (i + 1) + "集"), eu));
                        }
                    }
                }
            }
            enterPlaybackView();
            int startMs = p.has("startPositionMs") ? p.optInt("startPositionMs", 0) : (p.optInt("startPosition", 0) * 1000);
            boolean preservePaused = p.optBoolean("preservePaused", false);
            mediaCtrl.playMedia(
                    p.optString("mediaType", "live"),
                    p.optString("title", "投屏内容"),
                    p.optString("poster", ""),
                    p.optString("vodId", ""),
                    p.optString("episodeTitle", ""),
                    p.optInt("episodeIndex", 0),
                    p.optInt("totalEpisodes", eps.size()),
                    p.optString("sourceName", "线路 1"),
                    allUrls, eps, startMs, preservePaused);
        } else if ("pause".equals(action)) {
            mediaCtrl.pause();
        } else if ("resume".equals(action)) {
            mediaCtrl.resume();
        } else if ("clearPlayback".equals(action)) {
            mediaCtrl.clearPlaybackAndStandby();
        } else if ("repairPlayback".equals(action)) {
            mediaCtrl.repairCurrentPlayback();
        } else if ("handoffLocal".equals(action)) {
            mediaCtrl.handoffToLocalMode();
            cloudClient.reportStatusAsync(mediaCtrl);
        } else if ("setPlaybackMode".equals(action)) {
            mediaCtrl.setPlaybackMode(p.optString("playbackMode", "auto"));
            cloudClient.reportStatusAsync(mediaCtrl);
        } else if ("stop".equals(action)) {
            mediaCtrl.stopAndRelease(true);
        } else if ("seek".equals(action)) {
            if (p.has("positionMs")) mediaCtrl.seekToMs(p.optInt("positionMs", 0));
            else if (p.has("positionSec")) mediaCtrl.seekToSec(p.optInt("positionSec", 0));
            else if (p.has("deltaMs")) mediaCtrl.seekDeltaMs(p.optInt("deltaMs", 0));
            else if (p.has("deltaSec")) mediaCtrl.seekDeltaSec(p.optInt("deltaSec", 0));
        } else if ("changeChannel".equals(action)) {
            if (p.has("channelNumber") && p.optInt("channelNumber", 0) > 0) {
                playChannelByNumber(p.optInt("channelNumber"));
            } else if (p.has("delta")) {
                playChannelIndex(currentChannelIdx + (p.optInt("delta", 1) >= 0 ? 1 : -1));
            }
        } else if ("nextEpisode".equals(action)) {
            mediaCtrl.nextEpisode();
        } else if ("previousEpisode".equals(action)) {
            mediaCtrl.previousEpisode();
        } else if ("selectEpisode".equals(action)) {
            mediaCtrl.selectEpisode(p.optInt("episodeIndex", 0));
        } else if ("switchSource".equals(action)) {
            mediaCtrl.switchSourceNext();
        } else if ("setVolume".equals(action)) {
            adjustVolume(p.optInt("delta", 0));
        } else if ("getStatus".equals(action)) {
            cloudClient.reportStatusAsync(mediaCtrl);
        }
    }

    private void adjustVolume(int delta) {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC,
                        delta >= 0 ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER,
                        AudioManager.FLAG_SHOW_UI);
            }
        } catch (Exception ignore) {}
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (inDiag && remoteKeyView != null) {
            String act = event.getAction() == KeyEvent.ACTION_DOWN ? "DOWN" : "UP";
            remoteKeyView.setText("实体遥控键值：" + KeyEvent.keyCodeToString(event.getKeyCode()) +
                    " (code=" + event.getKeyCode() + " · " + act + " · repeat=" + event.getRepeatCount() + ")");
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (inDiag) {
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                closeDiagnostics();
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }
        if (inPlayback) {
            if (keyCode >= KeyEvent.KEYCODE_0 && keyCode <= KeyEvent.KEYCODE_9) {
                handleNumericKey(keyCode - KeyEvent.KEYCODE_0);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                mediaCtrl.stopAndRelease(true);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                if (digitBuf.length() > 0) {
                    commitDigits();
                } else {
                    showOsd(mediaCtrl.getTitle() + " · " + mediaCtrl.getState() + " · " + mediaCtrl.getSourceName(), 3200);
                }
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                mediaCtrl.togglePlayPause();
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_CHANNEL_UP) {
                if ("live".equals(mediaCtrl.getMediaType())) { playChannelIndex(currentChannelIdx - 1); return true; }
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN || keyCode == KeyEvent.KEYCODE_CHANNEL_DOWN) {
                if ("live".equals(mediaCtrl.getMediaType())) { playChannelIndex(currentChannelIdx + 1); return true; }
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT && mediaCtrl.isSeekable()) {
                mediaCtrl.seekDeltaSec(-15);
                showOsd("快退 15 秒", 1600);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT && mediaCtrl.isSeekable()) {
                mediaCtrl.seekDeltaSec(15);
                showOsd("快进 15 秒", 1600);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MENU) {
                mediaCtrl.switchSourceNext();
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_NEXT) {
                mediaCtrl.nextEpisode();
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
                mediaCtrl.previousEpisode();
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    private void handleNumericKey(int d) {
        if (digitBuf.length() >= 4) digitBuf.setLength(0);
        digitBuf.append(d);
        digitHud.setText(digitBuf.toString());
        digitHud.setVisibility(View.VISIBLE);
        if (digitCommitTask != null) main.removeCallbacks(digitCommitTask);
        digitCommitTask = new Runnable() {
            @Override public void run() { commitDigits(); }
        };
        main.postDelayed(digitCommitTask, 1500);
    }

    private void commitDigits() {
        if (digitCommitTask != null) main.removeCallbacks(digitCommitTask);
        digitHud.setVisibility(View.GONE);
        if (digitBuf.length() == 0) return;
        try {
            int ch = Integer.parseInt(digitBuf.toString());
            digitBuf.setLength(0);
            playChannelByNumber(ch);
        } catch (Exception ignore) {
            digitBuf.setLength(0);
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (mediaCtrl != null && inPlayback) {
            mediaCtrl.stopAndRelease(false);
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (mediaCtrl != null) mediaCtrl.stopAndRelease(false);
        if (cloudClient != null) cloudClient.stop();
    }
}
