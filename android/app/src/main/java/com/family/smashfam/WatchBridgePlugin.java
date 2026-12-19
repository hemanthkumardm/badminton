package com.family.smashfam;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Build.VERSION_CODES;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "WatchBridge",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class WatchBridgePlugin extends Plugin {

    @PluginMethod
    public void startService(PluginCall call) {
        if (Build.VERSION.SDK_INT >= VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED &&
            getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsCallback");
        }
        launchServiceIntent(call, WatchScoreService.ACTION_START);
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        if (WatchScoreService.isRunning) {
            Intent intent = new Intent(getContext(), WatchScoreService.class);
            intent.setAction(WatchScoreService.ACTION_KEEP_PLAYING);
            getContext().startService(intent);
        }
    }

    @PluginMethod
    public void updateConfig(PluginCall call) {
        if (!WatchScoreService.isRunning) {
            call.resolve(buildStatusObject());
            return;
        }
        launchServiceIntent(call, WatchScoreService.ACTION_UPDATE);
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        Intent intent = new Intent(getContext(), WatchScoreService.class);
        intent.setAction(WatchScoreService.ACTION_STOP);
        getContext().stopService(intent);
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    private void launchServiceIntent(PluginCall call, String action) {
        Intent intent = new Intent(getContext(), WatchScoreService.class);
        intent.setAction(action);
        intent.putExtra("baseUrl", call.getString("baseUrl", ""));
        intent.putExtra("cookieHeader", call.getString("cookieHeader", ""));
        intent.putExtra("playerId", call.getString("playerId", ""));
        intent.putExtra("playerName", call.getString("playerName", ""));
        intent.putExtra("fallbackRole", call.getString("fallbackRole", "all"));
        intent.putExtra("matchId", call.getString("matchId", ""));
        intent.putExtra("scoreA", call.getInt("scoreA", 0));
        intent.putExtra("scoreB", call.getInt("scoreB", 0));
        intent.putExtra("targetPoints", call.getInt("targetPoints", 21));
        intent.putExtra("winByTwo", Boolean.TRUE.equals(call.getBoolean("winByTwo", false)));
        intent.putExtra("speakScores", Boolean.TRUE.equals(call.getBoolean("speakScores", true)));
        intent.putExtra("notifyEveryPoint", Boolean.TRUE.equals(call.getBoolean("notifyEveryPoint", false)));

        if (WatchScoreService.ACTION_START.equals(action)) {
            getContext().startForegroundService(intent);
        } else {
            getContext().startService(intent);
        }
        call.resolve(buildStatusObject());
    }

    private JSObject buildStatusObject() {
        JSObject obj = new JSObject();
        obj.put("running", WatchScoreService.isRunning);
        obj.put("role", WatchScoreService.currentRole);
        obj.put("matchId", WatchScoreService.currentMatchId);
        obj.put("scoreA", WatchScoreService.currentScoreA);
        obj.put("scoreB", WatchScoreService.currentScoreB);
        obj.put("title", WatchScoreService.currentTitle);
        obj.put("lastError", WatchScoreService.lastError);
        return obj;
    }
}
