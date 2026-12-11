package com.panhometv.cast;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.UUID;

/**
 * Universal Android TV / Set-Top Box Hardware Detection & Compatibility Profile Manager.
 * Uses Build.VERSION.SDK_INT as primary API truth (handles spoofed RELEASE strings like KOT49H / 8.0).
 */
public final class DeviceProfile {

    public static final String PREF = "pan_home_cast_cfg";
    public static final String[] PROFILE_IDS = new String[] { "auto", "changhong", "hisilicon", "generic", "legacy" };
    public static final String[] PROFILE_LABELS = new String[] {
        "自动识别", "长虹兼容模式", "海思兼容模式", "通用原生播放器", "老旧设备稳定模式"
    };

    public final String id;
    public final String label;
    public final long loadTimeoutMs;
    public final long bufferToleranceMs;
    public final int maxRetries;
    public final boolean pushBuffersSurface;

    private DeviceProfile(String id, String label, long loadMs, long bufMs, int retries, boolean pushBuf) {
        this.id = id;
        this.label = label;
        this.loadTimeoutMs = loadMs;
        this.bufferToleranceMs = bufMs;
        this.maxRetries = retries;
        this.pushBuffersSurface = pushBuf;
    }

    public static String getOrCreateInstallUuid(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        String id = sp.getString("installUuid", "");
        if (id == null || id.length() < 8) {
            id = "u_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            sp.edit().putString("installUuid", id).apply();
        }
        return id;
    }

    public static String detectRawHardwareProfile() {
        String sig = (Build.MANUFACTURER + " " + Build.BRAND + " " + Build.MODEL + " " +
                Build.HARDWARE + " " + Build.BOARD + " " + Build.DEVICE + " " + Build.FINGERPRINT).toLowerCase();
        if (sig.contains("hi3798") || sig.contains("hs_3798") || sig.contains("hisilicon") || sig.contains("hi37")) {
            return "hisilicon";
        }
        if (sig.contains("changhong") || sig.contains("chiq") || sig.contains("55q2f")) {
            return "changhong";
        }
        if (Build.VERSION.SDK_INT <= 19) {
            return "legacy";
        }
        return "generic";
    }

    public static String defaultFriendlyDeviceName() {
        String p = detectRawHardwareProfile();
        if ("hisilicon".equals(p)) return "海思电视盒子 (" + Build.MODEL + ")";
        if ("changhong".equals(p)) return "客厅长虹电视 (" + Build.MODEL + ")";
        return Build.MANUFACTURER + " " + Build.MODEL;
    }

    public static String getSavedProfilePref(Context ctx) {
        return ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString("compatProfile", "auto");
    }

    public static void saveProfilePref(Context ctx, String pref) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit().putString("compatProfile", pref).apply();
    }

    public static boolean isVersionSpoofed() {
        // E.g. Hi3798MV100 reports RELEASE="8.0" while actual SDK_INT=19 (KitKat KOT49H)
        return Build.VERSION.SDK_INT <= 19 && Build.VERSION.RELEASE != null &&
                !Build.VERSION.RELEASE.startsWith("4.");
    }

    public static DeviceProfile resolve(Context ctx) {
        String pref = getSavedProfilePref(ctx);
        String eff = "auto".equals(pref) ? detectRawHardwareProfile() : pref;
        if ("hisilicon".equals(eff)) {
            return new DeviceProfile("hisilicon", "海思兼容模式 (Hi3798 / API " + Build.VERSION.SDK_INT + ")", 45000L, 25000L, 3, true);
        }
        if ("changhong".equals(eff)) {
            return new DeviceProfile("changhong", "长虹兼容模式 (API " + Build.VERSION.SDK_INT + ")", 50000L, 28000L, 3, true);
        }
        if ("legacy".equals(eff)) {
            return new DeviceProfile("legacy", "老旧设备稳定模式 (API " + Build.VERSION.SDK_INT + ")", 50000L, 28000L, 3, true);
        }
        return new DeviceProfile("generic", "通用原生播放器 (API " + Build.VERSION.SDK_INT + ")", 25000L, 15000L, 2, false);
    }
}
