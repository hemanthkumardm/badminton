package com.family.smashfam;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.view.KeyEvent;

public class WatchMediaButtonReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !WatchScoreService.isRunning) return;
        KeyEvent event = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
        if (event == null) return;
        Intent svc = new Intent(context, WatchScoreService.class);
        svc.setAction(Intent.ACTION_MEDIA_BUTTON);
        svc.putExtra(Intent.EXTRA_KEY_EVENT, event);
        context.startService(svc);
    }
}
