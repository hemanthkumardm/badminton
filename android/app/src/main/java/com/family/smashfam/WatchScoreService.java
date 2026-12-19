package com.family.smashfam;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.view.KeyEvent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class WatchScoreService extends Service {
    public static final String ACTION_START = "com.family.smashfam.WATCH_START";
    public static final String ACTION_STOP = "com.family.smashfam.WATCH_STOP";
    public static final String ACTION_UPDATE = "com.family.smashfam.WATCH_UPDATE";
    public static final String ACTION_NEXT_POINT = "com.family.smashfam.ACTION_NEXT_POINT";
    public static final String ACTION_PREV_POINT = "com.family.smashfam.ACTION_PREV_POINT";
    public static final String ACTION_KEEP_PLAYING = "com.family.smashfam.ACTION_KEEP_PLAYING";
    public static final String ACTION_USER_PAUSE_TAP = "com.family.smashfam.ACTION_USER_PAUSE_TAP";

    private static final String CHANNEL_FG = "smashfam_watch_media_v2";
    private static final String CHANNEL_ALERTS = "smashfam_watch_alerts";
    private static final int NOTIF_FG_ID = 7001;
    private static final int NOTIF_ALERT_ID = 7002;

    public static volatile boolean isRunning = false;
    public static volatile String currentRole = "view";
    public static volatile String currentMatchId = "";
    public static volatile int currentScoreA = 0;
    public static volatile int currentScoreB = 0;
    public static volatile String currentTitle = "";
    public static volatile String lastError = "";
    public static volatile boolean currentWinByTwo = false;

    private Bitmap redArt;
    private Bitmap blueArt;
    private Bitmap neutralArt;

    private String baseUrl = "";
    private String cookieHeader = "";
    private String playerId = "";
    private String playerName = "";
    private String fallbackRole = "all";
    private boolean speakScores = true;
    private boolean notifyEveryPoint = false;

    private MediaSession mediaSession;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private AudioTrack silentTrack;
    private Thread audioThread;
    private volatile boolean audioLoopActive = false;

    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private PowerManager.WakeLock wakeLock;
    private ScheduledExecutorService poller;
    private ExecutorService actionExecutor;
    private Handler sharedHandler;
    private Runnable pendingSharedNext;
    private Runnable pendingSharedPrev;

    private long mediaPos = 1000L;
    private long lastNextButtonMs = 0L;
    private long lastPrevButtonMs = 0L;
    private long lastPauseClickMs = 0L;
    private int lastAnnouncedA = -1;
    private int lastAnnouncedB = -1;
    private String lastMatchId = "";
    private String lastRoleShown = "";
    private int currentTargetPoints = 21;
    private volatile boolean forceUiRefresh = false;

    @Override
    public void onCreate() {
        super.onCreate();
        redArt = createTeamBitmap(Color.rgb(225, 29, 72));
        blueArt = createTeamBitmap(Color.rgb(2, 132, 199));
        neutralArt = createTeamBitmap(Color.rgb(16, 185, 129));
        createNotificationChannels();
        initMediaSession();
        initAudioKeepAlive();
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                tts.setLanguage(Locale.US);
                tts.setSpeechRate(1.1f);
                ttsReady = true;
            }
        });
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SmashFam:WatchBridge");
            wakeLock.acquire(4 * 60 * 60 * 1000L);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_STICKY;
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_NEXT_POINT.equals(action)) {
            handleWatchButton(true);
            return START_STICKY;
        }
        if (ACTION_PREV_POINT.equals(action)) {
            handleWatchButton(false);
            return START_STICKY;
        }
        if (ACTION_USER_PAUSE_TAP.equals(action)) {
            handlePausePlayClick();
            return START_STICKY;
        }
        if (ACTION_KEEP_PLAYING.equals(action)) {
            keepMediaSessionPlaying();
            if (!currentMatchId.isEmpty()) {
                updateUiFromState(currentScoreA + " - " + currentScoreB, roleTitle());
            } else {
                updateUiFromState("0 - 0", roleTitle());
            }
            return START_STICKY;
        }
        if (Intent.ACTION_MEDIA_BUTTON.equals(action)) {
            handleRawMediaKeyIntent(intent);
            return START_STICKY;
        }

        if (intent.hasExtra("baseUrl")) baseUrl = safeStr(intent.getStringExtra("baseUrl"));
        if (intent.hasExtra("cookieHeader")) cookieHeader = safeStr(intent.getStringExtra("cookieHeader"));
        if (intent.hasExtra("playerId")) playerId = safeStr(intent.getStringExtra("playerId"));
        if (intent.hasExtra("playerName")) playerName = safeStr(intent.getStringExtra("playerName"));
        if (intent.hasExtra("fallbackRole")) fallbackRole = safeStr(intent.getStringExtra("fallbackRole"));
        String passedMatchId = intent.hasExtra("matchId") ? safeStr(intent.getStringExtra("matchId")) : "";
        if (!passedMatchId.isEmpty()) {
            boolean isNewMatch = !passedMatchId.equals(currentMatchId);
            currentMatchId = passedMatchId;
            lastMatchId = passedMatchId;
            if (isNewMatch) {
                currentScoreA = intent.getIntExtra("scoreA", 0);
                currentScoreB = intent.getIntExtra("scoreB", 0);
                lastAnnouncedA = currentScoreA;
                lastAnnouncedB = currentScoreB;
            }
            currentTargetPoints = intent.getIntExtra("targetPoints", currentTargetPoints);
            currentWinByTwo = intent.getBooleanExtra("winByTwo", currentWinByTwo);
            currentRole = fallbackRole.isEmpty() ? "all" : fallbackRole;
            lastRoleShown = currentRole;
        } else if (!fallbackRole.isEmpty() && currentMatchId.isEmpty()) {
            currentRole = fallbackRole;
        }
        if (intent.hasExtra("speakScores")) speakScores = intent.getBooleanExtra("speakScores", true);
        if (intent.hasExtra("notifyEveryPoint")) notifyEveryPoint = intent.getBooleanExtra("notifyEveryPoint", false);

        boolean wasUpdate = ACTION_UPDATE.equals(action);
        if (!wasUpdate) {
            lastError = "";
            String initTitle = !currentMatchId.isEmpty() ? (currentScoreA + " - " + currentScoreB) : ("Ready · " + roleTitle());
            String initSub = !currentMatchId.isEmpty() ? roleTitle() : "Bluetooth Watch active";
            Notification notif = buildForegroundNotification(initTitle, initSub);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_FG_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_FG_ID, notif);
            }
            isRunning = true;
            startSilentAudioLoop();
            startPoller();
            updateMediaMetadata(initTitle, initSub);
        } else {
            lastError = "";
            forceUiRefresh = true;
            if (!currentMatchId.isEmpty()) {
                updateUiFromState(currentScoreA + " - " + currentScoreB, roleTitle());
            }
            if (poller != null && !poller.isShutdown()) {
                poller.execute(this::pollStateSafe);
            }
        }
        return START_STICKY;
    }

    private String safeStr(String s) {
        return s == null ? "" : s;
    }

    private void createNotificationChannels() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel fg = new NotificationChannel(
            CHANNEL_FG,
            "Badminton Watch Live Score",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        fg.setSound(null, null);
        fg.enableVibration(false);
        fg.setShowBadge(false);
        fg.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(fg);

        NotificationChannel alert = new NotificationChannel(
            CHANNEL_ALERTS,
            "Match Score & Game Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        alert.enableVibration(true);
        nm.createNotificationChannel(alert);
    }

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "SmashFamWatchSession");
        mediaSession.setFlags(
            MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        Intent mbIntent = new Intent(this, WatchMediaButtonReceiver.class);
        mbIntent.setAction(Intent.ACTION_MEDIA_BUTTON);
        PendingIntent mbPending = PendingIntent.getBroadcast(
            this,
            99,
            mbIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        mediaSession.setMediaButtonReceiver(mbPending);
        mediaSession.setPlaybackToLocal(
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
        );
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
                if (handleRawMediaKeyIntent(mediaButtonIntent)) return true;
                return super.onMediaButtonEvent(mediaButtonIntent);
            }

            @Override
            public void onSkipToNext() {
                handleWatchButton(true);
            }

            @Override
            public void onSkipToPrevious() {
                handleWatchButton(false);
            }

            @Override
            public void onPlay() {
                handlePausePlayClick();
            }

            @Override
            public void onPause() {
                handlePausePlayClick();
            }

            @Override
            public void onSeekTo(long pos) {
                keepMediaSessionPlaying();
            }
        });
        mediaSession.setActive(true);
        keepMediaSessionPlaying();
    }

    private boolean handleRawMediaKeyIntent(Intent mediaButtonIntent) {
        if (mediaButtonIntent == null) return false;
        KeyEvent event = mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
        if (event == null || event.getAction() != KeyEvent.ACTION_DOWN) return false;
        int keyCode = event.getKeyCode();
        if (keyCode == KeyEvent.KEYCODE_MEDIA_NEXT) {
            handleWatchButton(true);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
            handleWatchButton(false);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY ||
            keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE ||
            keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
            handlePausePlayClick();
            return true;
        }
        return false;
    }

    private void keepMediaSessionPlaying() {
        mediaPos = (mediaPos + 1500L) % 175000L;
        PlaybackState state = new PlaybackState.Builder()
            .setActions(
                PlaybackState.ACTION_SKIP_TO_NEXT
                    | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackState.ACTION_PLAY
                    | PlaybackState.ACTION_PAUSE
                    | PlaybackState.ACTION_PLAY_PAUSE
                    | PlaybackState.ACTION_SEEK_TO
            )
            .setState(PlaybackState.STATE_PLAYING, mediaPos, 1.0f, SystemClock.elapsedRealtime())
            .build();
        if (mediaSession != null) {
            mediaSession.setPlaybackState(state);
        }
    }

    private Bitmap createTeamBitmap(int color) {
        Bitmap bmp = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        c.drawColor(color);
        Paint p = new Paint();
        p.setColor(Color.WHITE);
        p.setAlpha(60);
        c.drawCircle(64, 64, 42, p);
        return bmp;
    }

    private Bitmap currentArtBitmap() {
        if ("red".equals(currentRole) && redArt != null) return redArt;
        if ("blue".equals(currentRole) && blueArt != null) return blueArt;
        return neutralArt;
    }

    private void initAudioKeepAlive() {
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .build();
            audioManager.requestAudioFocus(focusRequest);
        }
    }

    private void startSilentAudioLoop() {
        if (audioLoopActive) return;
        audioLoopActive = true;
        audioThread = new Thread(() -> {
            int sampleRate = 44100;
            int minBuf = AudioTrack.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            int bufSize = Math.max(minBuf, 44100 / 2 * 4);
            try {
                silentTrack = new AudioTrack.Builder()
                    .setAudioAttributes(
                        new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    .setAudioFormat(
                        new AudioFormat.Builder()
                            .setSampleRate(sampleRate)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .build()
                    )
                    .setBufferSizeInBytes(bufSize)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build();
                // 16 Hz ultra-low carrier wave (~-45 dBFS): inaudible on phone speakers, keeps Android AudioFlinger + AVRCP active
                int numFrames = sampleRate / 4; // 0.25s stereo chunk
                short[] carrierPcm = new short[numFrames * 2];
                for (int i = 0; i < numFrames; i++) {
                    short val = (short) Math.round(180.0 * Math.sin(2.0 * Math.PI * 16.0 * i / sampleRate));
                    carrierPcm[i * 2] = val;
                    carrierPcm[i * 2 + 1] = val;
                }
                silentTrack.play();
                while (audioLoopActive) {
                    silentTrack.write(carrierPcm, 0, carrierPcm.length);
                }
            } catch (Exception ignored) {
            } finally {
                if (silentTrack != null) {
                    try {
                        silentTrack.stop();
                        silentTrack.release();
                    } catch (Exception ignored) {
                    }
                    silentTrack = null;
                }
            }
        }, "SilentWatchKeepAlive");
        audioThread.setDaemon(true);
        audioThread.start();
    }

    private void startPoller() {
        if (sharedHandler == null) {
            sharedHandler = new Handler(Looper.getMainLooper());
        }
        if (actionExecutor == null || actionExecutor.isShutdown()) {
            actionExecutor = Executors.newSingleThreadExecutor();
        }
        if (poller != null && !poller.isShutdown()) return;
        poller = Executors.newSingleThreadScheduledExecutor();
        poller.scheduleWithFixedDelay(this::pollStateSafe, 0, 1200, TimeUnit.MILLISECONDS);
    }

    private void runActionAsync(Runnable task) {
        if (actionExecutor == null || actionExecutor.isShutdown()) {
            actionExecutor = Executors.newSingleThreadExecutor();
        }
        actionExecutor.execute(task);
    }

    private void handlePausePlayClick() {
        keepMediaSessionPlaying();
        long now = System.currentTimeMillis();
        long diff = now - lastPauseClickMs;
        if (lastPauseClickMs > 0 && diff >= 120 && diff <= 1100) {
            lastPauseClickMs = 0L;
            String matchId = currentMatchId;
            if (!matchId.isEmpty() && ("red".equals(currentRole) || "blue".equals(currentRole) || "all".equals(currentRole))) {
                currentScoreA = 0;
                currentScoreB = 0;
                lastAnnouncedA = 0;
                lastAnnouncedB = 0;
                lastError = "";
                updateUiFromState("0 - 0", roleTitle());
                speak("Scores reset. Zero to zero.");
                runActionAsync(() -> postScoreAction(matchId, "reset", false, "all".equals(currentRole)));
            }
            return;
        }
        if (diff > 150) {
            lastPauseClickMs = now;
        }
    }

    private void handleWatchButton(boolean isNext) {
        long now = System.currentTimeMillis();
        if (isNext) {
            if (now - lastNextButtonMs < 90) return;
            lastNextButtonMs = now;
        } else {
            if (now - lastPrevButtonMs < 90) return;
            lastPrevButtonMs = now;
        }

        String matchId = currentMatchId;
        String role = currentRole;
        if (matchId.isEmpty()) return;

        if ("all".equals(role)) {
            if (sharedHandler == null) {
                sharedHandler = new Handler(Looper.getMainLooper());
            }
            if (isNext) {
                if (pendingSharedNext != null) {
                    sharedHandler.removeCallbacks(pendingSharedNext);
                    pendingSharedNext = null;
                    applyWatchScoreAction(matchId, "sub_b", false, true);
                } else {
                    pendingSharedNext = () -> {
                        pendingSharedNext = null;
                        applyWatchScoreAction(matchId, "point_b", true, true);
                    };
                    sharedHandler.postDelayed(pendingSharedNext, 320);
                }
            } else {
                if (pendingSharedPrev != null) {
                    sharedHandler.removeCallbacks(pendingSharedPrev);
                    pendingSharedPrev = null;
                    applyWatchScoreAction(matchId, "sub_a", false, true);
                } else {
                    pendingSharedPrev = () -> {
                        pendingSharedPrev = null;
                        applyWatchScoreAction(matchId, "point_a", true, true);
                    };
                    sharedHandler.postDelayed(pendingSharedPrev, 320);
                }
            }
            return;
        }

        if ("red".equals(role)) {
            applyWatchScoreAction(matchId, isNext ? "point_a" : "sub_a", isNext, false);
        } else if ("blue".equals(role)) {
            applyWatchScoreAction(matchId, isNext ? "point_b" : "sub_b", isNext, false);
        }
    }

    private int capForTarget(int target) {
        if (target == 21) return 30;
        if (target == 15) return 21;
        if (target == 11) return 15;
        return target + 6;
    }

    private boolean isScoreWinner(int a, int b) {
        int maxScore = Math.max(a, b);
        if (maxScore < currentTargetPoints) return false;
        if (!currentWinByTwo) return a != b;
        int cap = capForTarget(currentTargetPoints);
        return maxScore >= cap || Math.abs(a - b) >= 2;
    }

    private synchronized void applyWatchScoreAction(String matchId, String action, boolean autoNext, boolean sharedMode) {
        if (!matchId.equals(currentMatchId)) return;
        if (isScoreWinner(currentScoreA, currentScoreB) && ("point_a".equals(action) || "point_b".equals(action))) {
            runActionAsync(() -> postScoreAction(matchId, action, autoNext, sharedMode));
            return;
        }
        int nextA = currentScoreA;
        int nextB = currentScoreB;
        if ("point_a".equals(action)) nextA = currentScoreA + 1;
        else if ("sub_a".equals(action)) nextA = Math.max(0, currentScoreA - 1);
        else if ("point_b".equals(action)) nextB = currentScoreB + 1;
        else if ("sub_b".equals(action)) nextB = Math.max(0, currentScoreB - 1);

        currentScoreA = nextA;
        currentScoreB = nextB;
        lastAnnouncedA = nextA;
        lastAnnouncedB = nextB;
        lastError = "";
        String heading = nextA + " - " + nextB;
        updateUiFromState(heading, roleTitle());
        speak("Red " + nextA + ", Blue " + nextB);

        runActionAsync(() -> postScoreAction(matchId, action, autoNext, sharedMode));
    }

    private String effectiveCookieHeader() {
        String raw = cookieHeader == null ? "" : cookieHeader.trim();
        if (!playerId.isEmpty() && !raw.contains("badminton_player_id=")) {
            return raw.isEmpty() ? "badminton_player_id=" + playerId : raw + "; badminton_player_id=" + playerId;
        }
        return raw;
    }

    private String readStream(InputStream is) {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        } catch (Exception ignored) {
        }
        return sb.toString();
    }

    private void postScoreAction(String matchId, String action, boolean autoNext, boolean sharedMode) {
        if (baseUrl.isEmpty()) return;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/matches/" + matchId + "/score");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setUseCaches(false);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            String cookies = effectiveCookieHeader();
            if (!cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
            JSONObject body = new JSONObject();
            body.put("action", action);
            body.put("autoNext", autoNext);
            body.put("sharedMode", sharedMode);
            if (!playerId.isEmpty()) {
                body.put("playerId", playerId);
            }
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            String respText = code >= 200 && code < 300
                ? readStream(conn.getInputStream())
                : readStream(conn.getErrorStream());

            if (code >= 200 && code < 300) {
                lastError = "";
                JSONObject json = respText.isEmpty() ? new JSONObject() : new JSONObject(respText);
                JSONObject nextMatch = json.optJSONObject("nextMatch");
                JSONObject match = json.optJSONObject("match");

                if (nextMatch != null) {
                    String winner = match != null && "A".equals(match.optString("winner")) ? "Red" : "Blue";
                    int pA = match != null ? match.optInt("score_a", 0) : currentScoreA;
                    int pB = match != null ? match.optInt("score_b", 0) : currentScoreB;
                    String nextId = nextMatch.optString("id");
                    synchronized (this) {
                        currentMatchId = nextId;
                        lastMatchId = nextId;
                        currentScoreA = 0;
                        currentScoreB = 0;
                        lastAnnouncedA = 0;
                        lastAnnouncedB = 0;
                        currentTargetPoints = nextMatch.optInt("target_points", currentTargetPoints);
                        currentWinByTwo = nextMatch.optBoolean("win_by_two", currentWinByTwo);
                        currentRole = resolveTeamRole(nextMatch);
                    }
                    String alertMsg = winner + " won " + pA + "-" + pB + "! Game 2: 0-0";
                    updateUiFromState("0 - 0", roleTitle());
                    sendAlertNotification("🏆 Game Saved", alertMsg);
                    speak(winner + " won " + pA + " to " + pB + ". Next game zero zero.");
                } else if (match != null) {
                    int sA = match.optInt("score_a", currentScoreA);
                    int sB = match.optInt("score_b", currentScoreB);
                    String status = match.optString("status");
                    synchronized (this) {
                        currentScoreA = sA;
                        currentScoreB = sB;
                        lastAnnouncedA = sA;
                        lastAnnouncedB = sB;
                    }
                    if ("completed".equals(status)) {
                        String winner = "A".equals(match.optString("winner")) ? "Red" : "Blue";
                        updateUiFromState("🏆 " + sA + " - " + sB, winner + " won!");
                        speak(winner + " won " + sA + " to " + sB);
                        pollStateSafe();
                    } else {
                        updateUiFromState(sA + " - " + sB, roleTitle());
                    }
                } else {
                    pollStateSafe();
                }
            } else {
                String msg = "HTTP " + code;
                try {
                    if (!respText.isEmpty()) {
                        JSONObject errObj = new JSONObject(respText);
                        String e = errObj.optString("error", "");
                        if (!e.isEmpty()) msg = e;
                    }
                } catch (Exception ignored) {
                }
                lastError = msg;
                pollStateSafe();
                updateUiFromState(currentScoreA + " - " + currentScoreB, "⚠ " + msg);
                if (code == 403) {
                    speak("Wrong team watch");
                }
            }
        } catch (Exception e) {
            lastError = "Net: " + e.getClass().getSimpleName();
            pollStateSafe();
            updateUiFromState(currentScoreA + " - " + currentScoreB, "⚠ " + lastError);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void pollStateSafe() {
        if (baseUrl.isEmpty()) return;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/state");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setUseCaches(false);
            String cookies = effectiveCookieHeader();
            if (!cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
            int code = conn.getResponseCode();
            if (code != 200) {
                lastError = "State HTTP " + code;
                return;
            }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            JSONObject state = new JSONObject(sb.toString());
            JSONArray matches = state.optJSONArray("matches");
            if (matches == null) return;

            JSONObject liveMatch = null;
            for (int i = 0; i < matches.length(); i++) {
                JSONObject m = matches.getJSONObject(i);
                if ("live".equals(m.optString("status"))) {
                    liveMatch = m;
                    break;
                }
            }

            if (liveMatch == null) {
                String idleRole = fallbackRole.isEmpty() ? "view" : fallbackRole;
                boolean wasActiveOrForced = forceUiRefresh || !lastMatchId.isEmpty() || !idleRole.equals(lastRoleShown);
                forceUiRefresh = false;
                currentMatchId = "";
                currentScoreA = 0;
                currentScoreB = 0;
                currentRole = idleRole;
                lastMatchId = "";
                lastRoleShown = idleRole;
                lastAnnouncedA = -1;
                lastAnnouncedB = -1;
                if (wasActiveOrForced || currentTitle.isEmpty()) {
                    updateUiFromState("Waiting for live match", roleTitle());
                } else {
                    keepMediaSessionPlaying();
                }
                return;
            }

            String liveId = liveMatch.optString("id");
            int sA = liveMatch.optInt("score_a", 0);
            int sB = liveMatch.optInt("score_b", 0);
            int target = liveMatch.optInt("target_points", 21);
            currentTargetPoints = target;
            currentWinByTwo = liveMatch.optBoolean("win_by_two", false);

            String computedRole = resolveTeamRole(liveMatch);
            currentRole = computedRole;
            currentMatchId = liveId;
            currentScoreA = sA;
            currentScoreB = sB;

            boolean matchChanged = !lastMatchId.isEmpty() && !lastMatchId.equals(liveId);
            if (matchChanged) {
                JSONObject prevMatch = findMatchById(matches, lastMatchId);
                if (prevMatch != null && "completed".equals(prevMatch.optString("status"))) {
                    String winner = "A".equals(prevMatch.optString("winner")) ? "Red" : "Blue";
                    int pA = prevMatch.optInt("score_a", 0);
                    int pB = prevMatch.optInt("score_b", 0);
                    String alertMsg = winner + " won " + pA + "-" + pB + "! Next game 0-0 live";
                    sendAlertNotification("🏆 Game Saved", alertMsg);
                    speak(winner + " won " + pA + " to " + pB + ". Starting next game.");
                }
            }

            boolean roleChanged = !computedRole.equals(lastRoleShown);
            boolean scoreChanged = forceUiRefresh || roleChanged || matchChanged || !liveId.equals(lastMatchId) || sA != lastAnnouncedA || sB != lastAnnouncedB;
            forceUiRefresh = false;
            lastRoleShown = computedRole;
            lastMatchId = liveId;

            if (scoreChanged) {
                lastAnnouncedA = sA;
                lastAnnouncedB = sB;
                String title = sA + " - " + sB;
                String artist = roleTitle();
                updateUiFromState(title, artist);
                if (!matchChanged && !roleChanged && (sA > 0 || sB > 0)) {
                    speak("Red " + sA + ", Blue " + sB);
                    if (notifyEveryPoint) {
                        sendAlertNotification("🏸 " + title, artist);
                    }
                }
            } else {
                keepMediaSessionPlaying();
            }
        } catch (Exception e) {
            currentTitle = "Sync retry (" + e.getClass().getSimpleName() + ")";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String resolveTeamRole(JSONObject liveMatch) {
        if ("all".equals(fallbackRole)) return "all";
        if (!playerId.isEmpty()) {
            if (arrayContains(liveMatch.optJSONArray("team_a_ids"), playerId)) return "red";
            if (arrayContains(liveMatch.optJSONArray("team_b_ids"), playerId)) return "blue";
        }
        return fallbackRole.isEmpty() ? "view" : fallbackRole;
    }

    private boolean arrayContains(JSONArray arr, String val) {
        if (arr == null) return false;
        for (int i = 0; i < arr.length(); i++) {
            if (val.equals(arr.optString(i))) return true;
        }
        return false;
    }

    private JSONObject findMatchById(JSONArray matches, String id) {
        for (int i = 0; i < matches.length(); i++) {
            JSONObject m = matches.optJSONObject(i);
            if (m != null && id.equals(m.optString("id"))) return m;
        }
        return null;
    }

    private String roleTitle() {
        String who = playerName.isEmpty() ? "" : playerName + " · ";
        if ("red".equals(currentRole)) return who + "RED (⏭+1 ⏮-1 ⏯×2:Reset)";
        if ("blue".equals(currentRole)) return who + "BLUE (⏭+1 ⏮-1 ⏯×2:Reset)";
        if ("all".equals(currentRole)) return who + "SHARED (⏮Red ⏭Blue · 2×Undo)";
        return who + "VIEW ONLY";
    }

    private void updateUiFromState(String title, String subtitle) {
        currentTitle = title;
        updateMediaMetadata(title, subtitle);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIF_FG_ID, buildForegroundNotification(title, subtitle));
        }
    }

    private void updateMediaMetadata(String title, String artist) {
        if (mediaSession == null) return;
        MediaMetadata.Builder mb = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, "DBS OJIs · Target " + currentTargetPoints)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, 180000L);
        Bitmap art = currentArtBitmap();
        if (art != null) {
            mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        }
        mediaSession.setMetadata(mb.build());
        keepMediaSessionPlaying();
    }

    private PendingIntent serviceActionIntent(String action, int reqCode) {
        Intent i = new Intent(this, WatchScoreService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this,
            reqCode,
            i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Notification buildForegroundNotification(String title, String subtitle) {
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        boolean isShared = "all".equals(currentRole);
        Notification.Action prevAction = new Notification.Action.Builder(
            android.R.drawable.ic_media_previous,
            isShared ? "Red +1" : "Undo -1",
            serviceActionIntent(ACTION_PREV_POINT, 101)
        ).build();
        Notification.Action playAction = new Notification.Action.Builder(
            android.R.drawable.ic_media_pause,
            "2×Reset",
            serviceActionIntent(ACTION_USER_PAUSE_TAP, 102)
        ).build();
        Notification.Action nextAction = new Notification.Action.Builder(
            android.R.drawable.ic_media_next,
            isShared ? "Blue +1" : "Point +1",
            serviceActionIntent(ACTION_NEXT_POINT, 103)
        ).build();

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_FG)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setLargeIcon(currentArtBitmap())
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setContentIntent(pi)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(prevAction)
            .addAction(playAction)
            .addAction(nextAction);
        if (mediaSession != null) {
            builder.setStyle(
                new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2)
            );
        }
        return builder.build();
    }

    private void sendAlertNotification(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        Notification n = new Notification.Builder(this, CHANNEL_ALERTS)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setAutoCancel(true)
            .build();
        nm.notify(NOTIF_ALERT_ID, n);
    }

    private void speak(String text) {
        if (!speakScores || !ttsReady || tts == null) return;
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "score_" + System.currentTimeMillis());
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        audioLoopActive = false;
        if (sharedHandler != null) sharedHandler.removeCallbacksAndMessages(null);
        if (poller != null) poller.shutdownNow();
        if (actionExecutor != null) actionExecutor.shutdownNow();
        if (audioThread != null) audioThread.interrupt();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        if (audioManager != null && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        }
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
