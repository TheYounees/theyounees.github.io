package az.jarvis.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.role.RoleManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.pm.ApplicationInfo;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioManager;
import android.os.BatteryManager;
import android.provider.AlarmClock;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.KeyEvent;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * JARVIS APK qabığı.
 * Veb tətbiq assets/www içindədir və https://appassets.androidplatform.net ünvanından verilir.
 * Brauzerdə olmayan native imkanlar (nitq tanıma, TTS, fənər, vibrasiya, fayl seçimi) JS körpüsü ilə açılır.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_FILE = 1001;
    private static final int REQ_PERMS = 1002;

    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;

    private SpeechRecognizer recognizer;
    private boolean wakeRunning = false;
    private boolean wakeEnabled = false;
    private String sttLang = "az-AZ";
    private boolean sttFallbackTried = false;

    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingSpeech = null;
    private float pendingRate = 1f;
    private float pendingPitch = 0.92f;

    private CameraManager cameraManager;
    private String torchCameraId = null;

    private long lastLevelEmit = 0;
    private String pendingDriveUrl = null;
    private boolean pendingWake = false;
    private LocationManager locationManager;
    private Location lastLocation;
    private boolean locationRequested = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().setStatusBarColor(0xFF05080C);
        getWindow().setNavigationBarColor(0xFF05080C);

        cameraManager = (CameraManager) getSystemService(CAMERA_SERVICE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF05080C);

        web = new WebView(this);
        web.setBackgroundColor(0xFF05080C);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);

        // Debug körpüsü yalnız debuggable buraxılışda açılır — istifadəçi məlumatları qorunur.
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost())) {
                    return assetResponse(uri.getPath());
                }
                return null;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                flushDriveUrl();
                flushWake();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleExternal(request.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleExternal(Uri.parse(url));
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "Şəkil seç"), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        web.addJavascriptInterface(new Bridge(), "JarvisNative");
        handleIntent(getIntent());
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        requestAppPermissions();
        initTts();
        web.loadUrl("https://" + HOST + "/index.html?v=24");
    }

    private void requestAppPermissions() {
        ArrayList<String> wanted = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.RECORD_AUDIO);
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.CAMERA);
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (wanted.isEmpty()) return;
        requestPermissions(wanted.toArray(new String[0]), REQ_PERMS);
    }

    /* ---------------- asset xidməti ---------------- */

    private WebResourceResponse assetResponse(String path) {
        String clean = (path == null) ? "index.html" : path;
        while (clean.startsWith("/")) clean = clean.substring(1);
        if (clean.isEmpty()) clean = "index.html";
        if (clean.contains("..")) {
            return new WebResourceResponse("text/plain", "utf-8",
                    new ByteArrayInputStream("404".getBytes()));
        }
        try {
            InputStream is = getAssets().open("www/" + clean);
            String mime = mimeFor(clean);
            boolean textual = mime.startsWith("text/") || mime.contains("javascript")
                    || mime.contains("json") || mime.contains("xml") || mime.contains("svg");
            WebResourceResponse response = new WebResourceResponse(mime, textual ? "utf-8" : null, is);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            headers.put("Access-Control-Allow-Origin", "*");
            response.setResponseHeaders(headers);
            return response;
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8",
                    new ByteArrayInputStream("404".getBytes()));
        }
    }

    private String mimeFor(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "application/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".webmanifest")) return "application/manifest+json";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".woff2")) return "font/woff2";
        if (name.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    /* ---------------- xarici keçidlər ---------------- */

    private boolean handleExternal(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (scheme == null) return false;
        if (HOST.equals(uri.getHost())) return false;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            /* uyğun tətbiq yoxdur */
        }
        return true;
    }

    /* ---------------- JS körpüsü ---------------- */

    private class Bridge {

        @JavascriptInterface
        public boolean available() {
            return true;
        }

        @JavascriptInterface
        public String deviceInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("model", Build.MANUFACTURER + " " + Build.MODEL);
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("app", "NOVA APK");
                try {
                    o.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                } catch (Exception e) {
                    o.put("version", "");
                }
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void startListening() {
            runOnUiThread(() -> startRecognition(false));
        }

        @JavascriptInterface
        public void stopListening() {
            runOnUiThread(MainActivity.this::destroyRecognizer);
        }

        @JavascriptInterface
        public void startWakeWord() {
            runOnUiThread(() -> {
                wakeEnabled = true;
                wakeRunning = true;
                JarvisWakeService.setWakeEnabled(MainActivity.this, false);
                startRecognition(true);
            });
        }

        @JavascriptInterface
        public void stopWakeWord() {
            runOnUiThread(() -> {
                wakeEnabled = false;
                wakeRunning = false;
                destroyRecognizer();
                JarvisWakeService.setWakeEnabled(MainActivity.this, false);
            });
        }

        @JavascriptInterface
        public void speak(final String text, final float rate, final float pitch) {
            runOnUiThread(() -> {
                pendingSpeed(rate, pitch);
                if (!ttsReady || tts == null) {
                    pendingSpeech = text;
                    return;
                }
                pendingSpeech = null;
                tts.setSpeechRate(clamp(rate, 0.4f, 2f));
                tts.setPitch(clamp(pitch, 0.4f, 2f));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis-" + System.currentTimeMillis());
            });
        }

        @JavascriptInterface
        public void stopSpeaking() {
            runOnUiThread(() -> {
                pendingSpeech = null;
                if (tts != null) tts.stop();
            });
        }

        @JavascriptInterface
        public boolean torch(boolean on) {
            return setTorch(on);
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(ms);
                }
            } catch (Exception ignored) {
                /* vibrasiya yoxdur */
            }
        }

        @JavascriptInterface
        public void openUrl(String url) {
            handleExternal(Uri.parse(url));
        }

        @JavascriptInterface
        public boolean openApp(String name) {
            try {
                String pkg = resolvePackage(name);
                return pkg != null && launchPackage(pkg);
            } catch (Exception e) {
                return false;
            }
        }

        /** Adı səlis uyğunlaşdırır: "pubg" → PUBG MOBILE, "vatsap" → WhatsApp və s. */
        @JavascriptInterface
        public String openAppSmart(String query) {
            String q = query == null ? "" : query.trim();
            if (q.isEmpty()) return "{\"ok\":false,\"reason\":\"empty\"}";
            try {
                String alias = aliasFor(q.toLowerCase().trim());
                if (alias != null && launchPackage(alias)) {
                    return appJson(true, alias, labelOf(alias));
                }
                java.util.List<String[]> apps = installedApps();
                String[] labels = new String[apps.size()];
                String[] pkgs = new String[apps.size()];
                for (int i = 0; i < apps.size(); i++) {
                    labels[i] = apps.get(i)[0];
                    pkgs[i] = apps.get(i)[1];
                }
                int best = AppMatch.pick(q, labels, pkgs);
                if (best >= 0 && launchPackage(pkgs[best])) {
                    return appJson(true, pkgs[best], labels[best]);
                }
            } catch (Exception e) {
                return "{\"ok\":false,\"reason\":\"error\"}";
            }
            return "{\"ok\":false,\"reason\":\"not_found\"}";
        }

        /** Səs səviyyəsi: up, down, set (0–100), mute, unmute. Nəticə yoxlanılır. */
        @JavascriptInterface
        public String volume(String direction, int level) {
            try {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return "{\"ok\":false,\"error\":\"Səs xidməti əlçatan deyil.\"}";
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                String dir = direction == null ? "up" : direction.toLowerCase();
                int target = cur;
                if ("set".equals(dir) && level >= 0) {
                    target = Math.round(max * Math.min(100, Math.max(0, level)) / 100f);
                } else if ("up".equals(dir)) {
                    target = Math.min(max, cur + 2);
                } else if ("down".equals(dir)) {
                    target = Math.max(0, cur - 2);
                } else if ("mute".equals(dir)) {
                    target = 0;
                } else if ("unmute".equals(dir)) {
                    target = Math.max(1, max / 3);
                }
                am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
                int now = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                JSONObject o = new JSONObject();
                // Sistem dəyişikliyi qəbul etməyibsə, uğur kimi göstərmirik.
                if (now != target) {
                    o.put("ok", false);
                    o.put("level", max > 0 ? Math.round(now * 100f / max) : 0);
                    o.put("error", "Sistem səs səviyyəsini dəyişməyə icazə vermədi (Rahatsız etmə rejimi?).");
                } else {
                    o.put("ok", true);
                    o.put("level", max > 0 ? Math.round(now * 100f / max) : 0);
                }
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"Səs səviyyəsini dəyişmək alınmadı.\"}";
            }
        }

        /** Media: play, pause, next, previous — media düymələri kimi göndərilir. */
        @JavascriptInterface
        public String media(String command) {
            try {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return "{\"ok\":false,\"error\":\"Media xidməti əlçatan deyil.\"}";
                String cmd = command == null ? "play" : command.toLowerCase();
                int code;
                if ("pause".equals(cmd) || "stop".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_PAUSE;
                else if ("next".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_NEXT;
                else if ("previous".equals(cmd) || "prev".equals(cmd)) code = KeyEvent.KEYCODE_MEDIA_PREVIOUS;
                else code = KeyEvent.KEYCODE_MEDIA_PLAY;
                long now = android.os.SystemClock.uptimeMillis();
                am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0));
                am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0));
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("command", cmd);
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"Media əmri göndərilmədi.\"}";
            }
        }

        /** Tətbiq içində axtarış: YouTube/Spotify/Xəritə dəstəklənir. */
        @JavascriptInterface
        public String searchInApp(String app, String query) {
            try {
                String key = app == null ? "" : app.toLowerCase().trim();
                String q = query == null ? "" : query.trim();
                String pkg = null;
                String url = null;
                String label = app == null ? "" : app;
                if (key.contains("youtube") || key.contains("yutub") || key.contains("revanced") || key.contains("vanced")) {
                    // Cihazda stock YouTube ilə yanaşı ReVanced də ola bilər — istifadəçinin seçimi üstündür.
                    String yt = preferredYouTubePackage();
                    if (yt == null) {
                        return "{\"ok\":false,\"error\":\"Cihazda YouTube və ya ReVanced tapılmadı.\"}";
                    }
                    String ytLabel = labelOf(yt);
                    try {
                        Intent vi = new Intent(Intent.ACTION_VIEW,
                                Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(q)));
                        vi.setPackage(yt);
                        vi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(vi);
                        JSONObject o = new JSONObject();
                        o.put("ok", true);
                        o.put("label", ytLabel);
                        o.put("package", yt);
                        o.put("query", q);
                        o.put("revanced", yt.toLowerCase().contains("revanced"));
                        return o.toString();
                    } catch (Exception e) {
                        // Bəzi ReVanced build-ləri xarici axtarış intent-ini qəbul etmir.
                        // Bu halda tətbiqi açırıq və daxili axtarışın dəstəklənmədiyini açıq bildiririk.
                        if (launchPackage(yt)) {
                            JSONObject o = new JSONObject();
                            o.put("ok", true);
                            o.put("label", ytLabel);
                            o.put("package", yt);
                            o.put("note", "in-app-search-unsupported");
                            return o.toString();
                        }
                        return "{\"ok\":false,\"error\":\"YouTube açılmadı.\"}";
                    }
                } else if (key.contains("spotify")) {
                    pkg = "com.spotify.music";
                    label = "Spotify";
                    url = "https://open.spotify.com/search/" + Uri.encode(q);
                } else if (key.contains("xerite") || key.contains("maps")) {
                    pkg = "com.google.android.apps.maps";
                    label = "Xəritə";
                    url = "https://www.google.com/maps/search/" + Uri.encode(q);
                }
                if (url == null) {
                    // Digər tətbiqlərdə daxili axtarış üçün ümumi API yoxdur — tətbiqi açırıq.
                    String resolved = resolvePackage(key);
                    if (resolved != null && launchPackage(resolved)) {
                        JSONObject o = new JSONObject();
                        o.put("ok", true);
                        o.put("label", labelOf(resolved));
                        o.put("note", "in-app-search-unsupported");
                        return o.toString();
                    }
                    return "{\"ok\":false,\"error\":\"Tətbiq tapılmadı.\"}";
                }
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                if (pkg != null && isPackageInstalled(pkg)) i.setPackage(pkg);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("label", label);
                o.put("query", q);
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"Axtarış açılmadı.\"}";
            }
        }

        /** Kamera tətbiqini açır (şəkil çəkmək üçün sistem kamerası). */
        @JavascriptInterface
        public String camera() {
            try {
                Intent i = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return "{\"ok\":true}";
            } catch (Exception e) {
                try {
                    Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                    return "{\"ok\":true}";
                } catch (Exception ignored) {
                    return "{\"ok\":false,\"error\":\"Kamera açılmadı.\"}";
                }
            }
        }

        @JavascriptInterface
        public void dial(String number) {
            try {
                Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + number));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void sendSms(String number, String message) {
            try {
                Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + number));
                if (message != null && !message.isEmpty()) i.putExtra("sms_body", message);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void share(String text) {
            try {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, text);
                Intent chooser = Intent.createChooser(i, "Paylaş");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void clipboard(String text) {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("NOVA", text));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void notify(String title, String text) {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm == null) return;
                String chId = "jarvis_msg";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    NotificationChannel ch = new NotificationChannel(chId, "NOVA bildirişləri", NotificationManager.IMPORTANCE_DEFAULT);
                    nm.createNotificationChannel(ch);
                }
                Notification.Builder b = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                        ? new Notification.Builder(MainActivity.this, chId)
                        : new Notification.Builder(MainActivity.this);
                b.setContentTitle(title == null ? "NOVA" : title)
                 .setContentText(text == null ? "" : text)
                 .setSmallIcon(android.R.drawable.ic_dialog_info)
                 .setAutoCancel(true);
                nm.notify((int) (System.currentTimeMillis() % 100000), b.build());
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String battery() {
            try {
                BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
                int level = bm != null ? bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) : -1;
                Intent status = registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                int plugged = status != null ? status.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1) : -1;
                JSONObject o = new JSONObject();
                o.put("level", level);
                o.put("charging", plugged > 0);
                return o.toString();
            } catch (Exception e) {
                return "{\"level\":-1,\"charging\":false}";
            }
        }

        @JavascriptInterface
        public void openSettings(String panel) {
            try {
                String key = panel == null ? "" : panel.toLowerCase();
                String action = Settings.ACTION_SETTINGS;
                if (key.contains("bluetooth")) action = Settings.ACTION_BLUETOOTH_SETTINGS;
                else if (key.contains("wifi") || key.contains("wi-fi")) action = Settings.ACTION_WIFI_SETTINGS;
                else if (key.contains("sound") || key.contains("səs")) action = Settings.ACTION_SOUND_SETTINGS;
                else if (key.contains("display") || key.contains("ekran")) action = Settings.ACTION_DISPLAY_SETTINGS;
                else if (key.contains("battery") || key.contains("batareya")) action = Intent.ACTION_POWER_USAGE_SUMMARY;
                else if (key.contains("app") || key.contains("tətbiq")) action = Settings.ACTION_APPLICATION_SETTINGS;
                Intent i = new Intent(action);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void setAlarm(int hour, int minute) {
            try {
                Intent i = new Intent(AlarmClock.ACTION_SET_ALARM);
                i.putExtra(AlarmClock.EXTRA_HOUR, hour);
                i.putExtra(AlarmClock.EXTRA_MINUTES, minute);
                i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String getLocation() {
            try {
                Location l = lastLocation;
                if (l == null) l = lastKnownLocation();
                if (l == null) return "{\"ok\":false}";
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("lat", l.getLatitude());
                o.put("lng", l.getLongitude());
                o.put("acc", Math.round(l.getAccuracy()));
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":false}";
            }
        }

        @JavascriptInterface
        public void requestLocation() {
            runOnUiThread(() -> startLocationUpdates(true));
        }

        @JavascriptInterface
        public boolean navigate(String destination, String app) {
            try {
                String dest = destination == null ? "" : destination.trim();
                if (dest.isEmpty()) return false;
                String[] target = NavLinks.resolve(app, dest);
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target[0]));
                if (target[1] != null && !target[1].isEmpty() && isPackageInstalled(target[1])) {
                    i.setPackage(target[1]);
                }
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(i);
                    return true;
                } catch (Exception noApp) {
                    // Tətbiq yoxdursa brauzer/xəritə versiyası
                    Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse(NavLinks.googleWeb(dest)));
                    web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(web);
                    return true;
                }
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean requestAssistantRole() {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    RoleManager rm = getSystemService(RoleManager.class);
                    if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) {
                        if (rm.isRoleHeld(RoleManager.ROLE_ASSISTANT)) return true;
                        startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT), 2001);
                        return true;
                    }
                }
                Intent i = new Intent("android.settings.VOICE_INPUT_SETTINGS");
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return true;
            } catch (Exception e) {
                try {
                    Intent i = new Intent(Settings.ACTION_SETTINGS);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                    return true;
                } catch (Exception ignored) { return false; }
            }
        }

        @JavascriptInterface
        public void openAssistantSettings() {
            try {
                Intent i = new Intent("android.settings.VOICE_INPUT_SETTINGS");
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                try {
                    Intent i = new Intent(Settings.ACTION_SETTINGS);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception ignored) {}
            }
        }

        @JavascriptInterface
        public boolean isDefaultAssistant() {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    RoleManager rm = getSystemService(RoleManager.class);
                    return rm != null && rm.isRoleHeld(RoleManager.ROLE_ASSISTANT);
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public void openOverlaySettings() {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        }

        /** Giriş vəziyyəti telefon yaddaşında saxlanılır — hər açılışda soruşulmasın. */
        @JavascriptInterface
        public void setAuth(boolean ok) {
            try {
                getSharedPreferences("jarvis_auth", MODE_PRIVATE).edit().putBoolean("ok", ok).apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean isAuthedNative() {
            try {
                return getSharedPreferences("jarvis_auth", MODE_PRIVATE).getBoolean("ok", false);
            } catch (Exception e) {
                return false;
            }
        }

        /** Veb yaddaşının ehtiyat nüsxəsi (telefon yaddaşı). */
        @JavascriptInterface
        public void savePrefs(String json) {
            try {
                getSharedPreferences("jarvis_web", MODE_PRIVATE).edit().putString("state", json == null ? "" : json).apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String loadPrefs() {
            try {
                return getSharedPreferences("jarvis_web", MODE_PRIVATE).getString("state", "");
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String permissionState() {
            JSONObject o = new JSONObject();
            try {
                o.put("mic", checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED);
                o.put("camera", checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED);
                o.put("location", checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                if (Build.VERSION.SDK_INT >= 33) {
                    o.put("notifications", checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
                } else {
                    o.put("notifications", true);
                }
                o.put("overlay", Settings.canDrawOverlays(MainActivity.this));
            } catch (Exception ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public boolean hasMicPermission() {
            return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestPermissionsNow() {
            runOnUiThread(MainActivity.this::requestAppPermissions);
        }

        /** İcazə mərkəzi: hər icazənin real vəziyyəti (uydurma yox). */
        @JavascriptInterface
        public String permissionReport() {
            org.json.JSONArray arr = new org.json.JSONArray();
            try {
                arr.put(permRow("mic", "Mikrofon", runtimeState(Manifest.permission.RECORD_AUDIO),
                        "Səsli əmr və oyanma sözü üçün."));
                arr.put(permRow("camera", "Kamera", runtimeState(Manifest.permission.CAMERA),
                        "Kameranı birbaşa açmaq üçün."));
                arr.put(permRow("location", "Məkan", runtimeState(Manifest.permission.ACCESS_FINE_LOCATION),
                        "Yaxınlıq, hava və naviqasiya üçün."));
                if (Build.VERSION.SDK_INT >= 33) {
                    arr.put(permRow("notifications", "Bildirişlər",
                            runtimeState(Manifest.permission.POST_NOTIFICATIONS), "Xatırlatma və nəticə bildirişləri."));
                } else {
                    arr.put(permRow("notifications", "Bildirişlər", "granted", "Android 12 və aşağıda avtomatik verilir."));
                }
                arr.put(permRow("overlay", "Üst qat",
                        Settings.canDrawOverlays(MainActivity.this) ? "granted" : "settings",
                        "Digər tətbiqlərin üzərində kiçik pəncərə üçün."));
                arr.put(permRow("battery", "Batareya optimizasiyası",
                        ignoresBatteryOptimizations() ? "granted" : "settings",
                        "Oyanma sözünün arxa planda işləməsi üçün."));
                arr.put(permRow("usage", "İstifadə statistikası",
                        hasUsageAccess() ? "granted" : "settings",
                        "Hansı tətbiqin açıq olduğunu bilmək üçün."));
                arr.put(permRow("accessibility", "Accessibility xidməti",
                        accessibilityEnabled() ? "granted" : "unsupported",
                        "Bu build-də NOVA Accessibility xidməti yoxdur; ekran avtomatlaşdırması üçün əlavə xidmət tələb olunur."));
                arr.put(permRow("listener", "Bildiriş dinləyicisi",
                        notificationListenerEnabled() ? "granted" : "unsupported",
                        "Bu build-də bildiriş dinləyici xidməti yoxdur; əlavə xidmət tələb olunur."));
                arr.put(permRow("shizuku", "Shizuku", "unsupported",
                        isPackageInstalled("moe.shizuku.privileged.api")
                                ? "Shizuku quraşdırılıb, lakin NOVA tərəfində inteqrasiya hələ yoxdur."
                                : "Shizuku quraşdırılmayıb; NOVA bu build-də ADB/Shizuku əmrlərini icra etmir."));
            } catch (Exception ignored) {}
            return arr.toString();
        }

        /** İcazə üçün uyğun sistem ayarını açır — icazə səssizcə verilmir. */
        @JavascriptInterface
        public void openPermissionSettings(String key) {
            String k = key == null ? "" : key;
            try {
                Intent i;
                if ("overlay".equals(k)) {
                    i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                } else if ("battery".equals(k)) {
                    i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                } else if ("usage".equals(k)) {
                    i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                } else if ("accessibility".equals(k)) {
                    i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                } else if ("listener".equals(k)) {
                    i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
                } else {
                    i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                }
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                toast("Ayar səhifəsi açılmadı.");
            }
        }

        /** Quraşdırılmış tətbiqlərin real siyahısı (ad, paket, növ). */
        @JavascriptInterface
        public String installedAppsJson() {
            org.json.JSONArray arr = new org.json.JSONArray();
            try {
                for (String[] app : installedApps()) {
                    org.json.JSONObject o = new org.json.JSONObject();
                    o.put("label", app[0]);
                    o.put("package", app[1]);
                    o.put("kind", appKind(app[0], app[1]));
                    arr.put(o);
                }
            } catch (Exception ignored) {}
            return arr.toString();
        }

        /** Cihazdakı YouTube variantları — ReVanced daxil. */
        @JavascriptInterface
        public String youtubeVariants() {
            org.json.JSONArray arr = new org.json.JSONArray();
            String active = preferredYouTubePackage();
            try {
                for (String[] app : youtubeCandidates()) {
                    org.json.JSONObject o = new org.json.JSONObject();
                    o.put("label", app[0]);
                    o.put("package", app[1]);
                    o.put("revanced", app[1].toLowerCase().contains("revanced"));
                    o.put("active", app[1].equals(active));
                    arr.put(o);
                }
            } catch (Exception ignored) {}
            return arr.toString();
        }

        /** İstifadəçinin seçdiyi YouTube paketi (məs. ReVanced). */
        @JavascriptInterface
        public void setPreferredApp(String key, String pkg) {
            try {
                getSharedPreferences(PREFS_APPS, MODE_PRIVATE).edit()
                        .putString(key == null ? "" : key, pkg == null ? "" : pkg).apply();
            } catch (Exception ignored) {}
        }

        /** Ehtiyat nüsxəni fayl kimi yazır (Downloads/NOVA). Sirr fayla düşmür. */
        @JavascriptInterface
        public String exportDataFile(String name, String content) {
            try {
                String safe = (name == null || name.trim().isEmpty())
                        ? "nova-yaddas.json" : name.replaceAll("[^A-Za-z0-9._-]", "_");
                byte[] bytes = (content == null ? "{}" : content).getBytes(StandardCharsets.UTF_8);
                String path;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/NOVA");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return jsonResult(false, "Yaddaş əlçatmazdır.", null);
                    try (java.io.OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os == null) return jsonResult(false, "Fayl açıla bilmədi.", null);
                        os.write(bytes);
                    }
                    path = "Downloads/NOVA/" + safe;
                } else {
                    File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "NOVA");
                    if (!dir.exists() && !dir.mkdirs()) return jsonResult(false, "Qovluq yaradıla bilmədi.", null);
                    File file = new File(dir, safe);
                    try (FileOutputStream fos = new FileOutputStream(file)) {
                        fos.write(bytes);
                    }
                    path = file.getAbsolutePath();
                }
                return jsonResult(true, null, path);
            } catch (Exception e) {
                return jsonResult(false, "Fayl yazıla bilmədi: " + e.getMessage(), null);
            }
        }

        /** Sistem fayl seçicisini açır; seçilmiş JSON məzmunu JS-ə ötürülür. */
        @JavascriptInterface
        public String pickJsonFile() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain"});
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(i, REQ_PICK_JSON);
                } catch (Exception e) {
                    toast("Fayl seçicisi açılmadı.");
                }
            });
            return "{\"ok\":true}";
        }
    }

    private void toast(final String text) {
        runOnUiThread(() -> android.widget.Toast.makeText(MainActivity.this, text, android.widget.Toast.LENGTH_SHORT).show());
    }

    private static String jsonResult(boolean ok, String error, String path) {
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("ok", ok);
            if (error != null) o.put("error", error);
            if (path != null) o.put("path", path);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    /** Seçilmiş JSON faylını oxuyub JS-ə verir (böyük fayllar üçün 4 MB limit). */
    private void handlePickedJson(Intent data) {
        if (data == null || data.getData() == null) return;
        final Uri uri = data.getData();
        new Thread(() -> {
            String text = null;
            String name = "";
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in != null) {
                    BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
                    StringBuilder sb = new StringBuilder();
                    char[] buf = new char[8192];
                    int n;
                    while ((n = reader.read(buf)) > 0) {
                        if (sb.length() + n > 4 * 1024 * 1024) break;
                        sb.append(buf, 0, n);
                    }
                    text = sb.toString();
                }
            } catch (Exception ignored) {}
            try {
                android.database.Cursor c = getContentResolver().query(uri, null, null, null, null);
                if (c != null) {
                    int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0 && c.moveToFirst()) name = c.getString(idx);
                    c.close();
                }
            } catch (Exception ignored) {}
            final String content = text;
            final String fileName = name == null ? "" : name;
            web.post(() -> {
                try {
                    if (content == null) {
                        web.evaluateJavascript("window.__jarvisImportFile && window.__jarvisImportFile('', '');", null);
                    } else {
                        web.evaluateJavascript(
                                "window.__jarvisImportFile(" + org.json.JSONObject.quote(fileName) + ","
                                        + org.json.JSONObject.quote(content) + ");", null);
                    }
                } catch (Exception ignored) {}
            });
        }).start();
    }

    private static final int REQ_PICK_JSON = 2002;

    private boolean isPackageInstalled(String pkg) {
        try { getPackageManager().getPackageInfo(pkg, 0); return true; }
        catch (Exception e) { return false; }
    }

    private Location lastKnownLocation() {
        try {
            if (locationManager == null) locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null;
            Location best = null;
            String[] providers = new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER};
            for (String p : providers) {
                try {
                    Location l = locationManager.getLastKnownLocation(p);
                    if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                } catch (Exception ignored) {}
            }
            return best;
        } catch (Exception e) {
            return null;
        }
    }

    private void startLocationUpdates(boolean requestPermission) {
        try {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                if (requestPermission) requestAppPermissions();
                return;
            }
            if (locationManager == null) locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
            if (!locationRequested) {
                locationRequested = true;
                LocationListener listener = new LocationListener() {
                    @Override public void onLocationChanged(Location l) { if (l != null) lastLocation = l; }
                    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
                    @Override public void onProviderEnabled(String provider) {}
                    @Override public void onProviderDisabled(String provider) {}
                };
                try { locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 60000, 30, listener, getMainLooper()); } catch (Exception ignored) {}
                try { locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 60000, 30, listener, getMainLooper()); } catch (Exception ignored) {}
            }
            Location l = lastKnownLocation();
            if (l != null) lastLocation = l;
        } catch (Exception ignored) {}
    }

    private String aliasFor(String key) {
        return AppMatch.alias(key);
    }

    private static final String PREFS_APPS = "nova_apps";

    private String preferredApp(String key) {
        try {
            return getSharedPreferences(PREFS_APPS, MODE_PRIVATE).getString(key, "");
        } catch (Exception e) {
            return "";
        }
    }

    /** Cihazdakı bütün YouTube paketləri — stock, ReVanced və fork-lar. */
    private java.util.List<String[]> youtubeCandidates() {
        java.util.List<String[]> out = new java.util.ArrayList<>();
        for (String[] app : installedApps()) {
            String pkg = app[1].toLowerCase();
            String label = app[0].toLowerCase();
            if (pkg.contains("youtube") || pkg.contains("revanced") || pkg.contains("vanced")
                    || label.contains("youtube") || label.contains("revanced")) {
                out.add(app);
            }
        }
        return out;
    }

    /** Seçilmiş YouTube paketi → ReVanced → stock → ilk tapılan. */
    private String preferredYouTubePackage() {
        java.util.List<String[]> cands = youtubeCandidates();
        if (cands.isEmpty()) return null;
        String pref = preferredApp("youtube");
        for (String[] c : cands) if (c[1].equals(pref)) return pref;
        for (String[] c : cands) if (c[1].toLowerCase().contains("revanced")) return c[1];
        for (String[] c : cands) if ("com.google.android.youtube".equals(c[1])) return c[1];
        return cands.get(0)[1];
    }

    private static String appKind(String label, String pkg) {
        String s = ((label == null ? "" : label) + " " + (pkg == null ? "" : pkg)).toLowerCase();
        if (s.contains("youtube") || s.contains("revanced") || s.contains("vanced")) return "youtube";
        if (s.contains("whatsapp") || s.contains("telegram") || s.contains("viber") || s.contains("messenger")
                || s.contains("signal") || s.contains("instagram") || s.contains("tiktok")) return "mesaj";
        if (s.contains("chrome") || s.contains("firefox") || s.contains("opera") || s.contains("browser")
                || s.contains("brave") || s.contains("edge")) return "brauzer";
        if (s.contains("spotify") || s.contains("music") || s.contains("vlc") || s.contains("player")) return "media";
        if (s.contains("file") || s.contains("files") || s.contains("fayl")) return "fayl";
        return "digər";
    }

    private String runtimeState(String permission) {
        try {
            return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED ? "granted" : "denied";
        } catch (Exception e) {
            return "denied";
        }
    }

    private static org.json.JSONObject permRow(String key, String label, String state, String detail) {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            o.put("key", key);
            o.put("label", label);
            o.put("state", state);
            o.put("detail", detail == null ? "" : detail);
            o.put("action", "denied".equals(state) ? "runtime" : ("settings".equals(state) ? "settings" : ""));
        } catch (Exception ignored) {}
        return o;
    }

    private boolean ignoresBatteryOptimizations() {
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private boolean hasUsageAccess() {
        try {
            android.app.AppOpsManager aom = (android.app.AppOpsManager) getSystemService(APP_OPS_SERVICE);
            int mode = aom.checkOpNoThrow(android.app.AppOpsManager.OPSTR_GET_USAGE_STATS,
                    android.os.Process.myUid(), getPackageName());
            return mode == android.app.AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean accessibilityEnabled() {
        try {
            String enabled = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return enabled != null && enabled.toLowerCase().contains(getPackageName().toLowerCase());
        } catch (Exception e) {
            return false;
        }
    }

    private boolean notificationListenerEnabled() {
        try {
            String enabled = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
            return enabled != null && enabled.toLowerCase().contains(getPackageName().toLowerCase());
        } catch (Exception e) {
            return false;
        }
    }

    /** Quraşdırılmış (launcher-i olan) tətbiqlərin adları və paketləri. */
    private java.util.List<String[]> installedApps() {
        java.util.List<String[]> out = new java.util.ArrayList<>();
        try {
            android.content.pm.PackageManager pm = getPackageManager();
            Intent main = new Intent(Intent.ACTION_MAIN);
            main.addCategory(Intent.CATEGORY_LAUNCHER);
            for (android.content.pm.ResolveInfo ri : pm.queryIntentActivities(main, 0)) {
                if (ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg == null || pkg.equals(getPackageName())) continue;
                String label = String.valueOf(ri.loadLabel(pm));
                boolean dup = false;
                for (String[] row : out) if (row[1].equals(pkg)) { dup = true; break; }
                if (!dup) out.add(new String[]{label, pkg});
            }
        } catch (Exception ignored) {}
        return out;
    }

    private String resolvePackage(String name) {
        if (name == null) return null;
        String key = name.toLowerCase().trim();
        if (key.isEmpty()) return null;
        if (key.contains(".")) return key;
        // YouTube üçün istifadəçinin seçdiyi paket (ReVanced ola bilər) üstündür.
        if (key.contains("youtube") || key.contains("yutub") || key.contains("revanced") || key.contains("vanced")) {
            String yt = preferredYouTubePackage();
            if (yt != null) return yt;
        }
        String alias = aliasFor(key);
        if (alias != null) return alias;
        java.util.List<String[]> apps = installedApps();
        String[] labels = new String[apps.size()];
        String[] pkgs = new String[apps.size()];
        for (int i = 0; i < apps.size(); i++) {
            labels[i] = apps.get(i)[0];
            pkgs[i] = apps.get(i)[1];
        }
        int best = AppMatch.pick(key, labels, pkgs);
        if (best >= 0) return pkgs[best];
        return null;
    }

    private String labelOf(String pkg) {
        try {
            android.content.pm.PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)));
        } catch (Exception e) {
            return pkg;
        }
    }

    private static String appJson(boolean ok, String pkg, String label) {
        String l = label == null ? "" : label.replace("\\", " ").replace("\"", "'");
        return "{\"ok\":" + ok + ",\"package\":\"" + pkg + "\",\"label\":\"" + l + "\"}";
    }

    private boolean launchPackage(String pkg) {
        try {
            Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void pendingSpeed(float rate, float pitch) {
        this.pendingRate = rate;
        this.pendingPitch = pitch;
    }

    private static float clamp(float v, float min, float max) {
        return Math.max(min, Math.min(max, v));
    }

    /* ---------------- nitqin tanınması ---------------- */

    private void startRecognition(final boolean wakeMode) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            if (!wakeMode) {
                emit("error", "Bu cihazda nitq tanınması xidməti yoxdur. Google tətbiqini yeniləyin.");
                emit("end", "");
            }
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (!wakeMode) {
                emit("error", "Mikrofon icazəsi verilməyib.");
                emit("end", "");
            }
            requestAppPermissions();
            return;
        }

        destroyRecognizer();

        recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override
            public void onReadyForSpeech(Bundle params) {
                if (!wakeMode) emit("start", "");
            }

            @Override
            public void onBeginningOfSpeech() {
            }

            @Override
            public void onRmsChanged(float rmsdB) {
                long now = System.currentTimeMillis();
                if (now - lastLevelEmit < 120) return;
                lastLevelEmit = now;
                emit("level", String.valueOf(rmsdB));
            }

            @Override
            public void onBufferReceived(byte[] buffer) {
            }

            @Override
            public void onEndOfSpeech() {
            }

            @Override
            public void onError(int error) {
                if (wakeMode) {
                    restartWakeSoon();
                    return;
                }
                if ((error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED
                        || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
                        && !sttFallbackTried) {
                    sttFallbackTried = true;
                    sttLang = "tr-TR";
                    startRecognition(false);
                    return;
                }
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    emit("error", "Səs eşitmədim.");
                } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    emit("error", "Mikrofon icazəsi verilməyib.");
                } else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) {
                    emit("error", "Nitq xidməti üçün internet lazımdır.");
                } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                    emit("error", "Nitq xidməti məşğuldur, bir az sonra cəhd edin.");
                } else {
                    emit("error", "Nitq tanınmadı (xəta " + error + ").");
                }
                emit("end", "");
            }

            @Override
            public void onResults(Bundle results) {
                ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                String text = (list != null && !list.isEmpty()) ? list.get(0) : "";
                if (wakeMode) {
                    String lower = text.toLowerCase(new Locale("az"));
                    if (lower.contains("jarvis") || lower.contains("carvis") || lower.contains("jarviz")
                            || lower.contains("çarvis")) {
                        wakeRunning = false;
                        emit("wake", text);
                    } else {
                        restartWakeSoon();
                    }
                    return;
                }
                emit("final", text);
                emit("end", text);
            }

            @Override
            public void onPartialResults(Bundle partialResults) {
                ArrayList<String> list = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (list != null && !list.isEmpty()) emit("interim", list.get(0));
            }

            @Override
            public void onEvent(int eventType, Bundle params) {
            }
        });

        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, sttLang);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, sttLang);
        intent.putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());

        try {
            recognizer.startListening(intent);
        } catch (Exception e) {
            if (wakeMode) {
                restartWakeSoon();
            } else {
                emit("error", "Mikrofonu işə salmaq alınmadı.");
                emit("end", "");
            }
        }
    }

    private void restartWakeSoon() {
        if (!wakeRunning) return;
        if (web == null) return;
        web.postDelayed(() -> {
            if (wakeRunning) startRecognition(true);
        }, 500);
    }

    private void destroyRecognizer() {
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (Exception ignored) {
                /* artıq bağlanıb */
            }
            recognizer = null;
        }
    }

    /* ---------------- TTS ---------------- */

    private void initTts() {
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS || tts == null) {
                emit("error", "Səs sintezi işə düşmədi. Google TTS quraşdırın.");
                return;
            }
            int result = tts.setLanguage(new Locale("az", "AZ"));
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                result = tts.setLanguage(new Locale("tr", "TR"));
            }
            if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.getDefault());
            }
            // Daha canli, təbii səs seçimi (premium/natural varsa).
            try {
                java.util.Set<android.speech.tts.Voice> voices = tts.getVoices();
                if (voices != null && !voices.isEmpty()) {
                    android.speech.tts.Voice best = null;
                    int bestScore = -1000;
                    for (android.speech.tts.Voice v : voices) {
                        if (v == null) continue;
                        String name = String.valueOf(v.getName()).toLowerCase();
                        Locale loc = v.getLocale();
                        boolean azOrTr = loc != null && (loc.getLanguage().equals("az") || loc.getLanguage().equals("tr"));
                        int score = 0;
                        if (azOrTr) score += 10;
                        if (name.contains("natural") || name.contains("premium") || name.contains("neural") || name.contains("wavenet")) score += 8;
                        if (name.contains("google") || name.contains("microsoft")) score += 4;
                        if (name.contains("compact") || name.contains("basic")) score -= 3;
                        if (score > bestScore) { bestScore = score; best = v; }
                    }
                    if (best != null) tts.setVoice(best);
                }
            } catch (Exception ignored) { /* voice seçimi dəstəklənmir */ }
            tts.setSpeechRate(pendingRate);
            tts.setPitch(pendingPitch);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {
                }

                @Override
                public void onDone(String utteranceId) {
                    emit("speakEnd", "");
                }

                @Override
                public void onError(String utteranceId) {
                    emit("speakEnd", "");
                }
            });
            ttsReady = true;
            if (pendingSpeech != null) {
                String text = pendingSpeech;
                pendingSpeech = null;
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis-" + System.currentTimeMillis());
            }
        });
    }

    /* ---------------- fənər ---------------- */

    private boolean setTorch(boolean on) {
        try {
            if (torchCameraId == null) torchCameraId = findTorchCamera();
            if (torchCameraId == null) return false;
            cameraManager.setTorchMode(torchCameraId, on);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String findTorchCamera() {
        try {
            for (String id : cameraManager.getCameraIdList()) {
                CameraCharacteristics c = cameraManager.getCameraCharacteristics(id);
                Boolean flash = c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer facing = c.get(CameraCharacteristics.LENS_FACING);
                boolean isBack = facing != null && facing == CameraCharacteristics.LENS_FACING_BACK;
                if (Boolean.TRUE.equals(flash) && isBack) return id;
            }
            for (String id : cameraManager.getCameraIdList()) {
                CameraCharacteristics c = cameraManager.getCameraCharacteristics(id);
                if (Boolean.TRUE.equals(c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))) return id;
            }
        } catch (Exception ignored) {
            /* kamera yoxdur */
        }
        return null;
    }

    /* ---------------- JS-ə hadisə göndərmə ---------------- */

    private void emit(String type, String payload) {
        if (web == null) return;
        String functionName = "on" + Character.toUpperCase(type.charAt(0)) + type.substring(1);
        String arg = payload == null ? "\"\"" : JSONObject.quote(payload);
        final String js = "window.__jarvisNative && window.__jarvisNative." + functionName + "(" + arg + ");";
        web.post(() -> {
            try {
                web.evaluateJavascript(js, null);
            } catch (Exception ignored) {
                /* səhifə hazır deyil */
            }
        });
    }

    /* ---------------- həyat dövrü ---------------- */

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        try {
            if (intent == null) return;
            if (Intent.ACTION_ASSIST.equals(intent.getAction()) || intent.getBooleanExtra("wake", false)) {
                pendingWake = true;
                flushWake();
            }
            if (intent.getData() == null) return;
            Uri data = intent.getData();
            if ("azjarvis".equals(data.getScheme()) && "oauth".equals(data.getHost())) {
                pendingDriveUrl = data.toString();
                flushDriveUrl();
            }
        } catch (Exception ignored) {}
    }

    private void flushDriveUrl() {
        if (pendingDriveUrl == null || web == null) return;
        final String url = pendingDriveUrl;
        pendingDriveUrl = null;
        web.post(() -> {
            try {
                web.evaluateJavascript(
                        "window.__jarvisNative && window.__jarvisNative.onDriveRedirect && window.__jarvisNative.onDriveRedirect("
                                + JSONObject.quote(url) + ");", null);
            } catch (Exception ignored) {}
        });
    }

    private void flushWake() {
        if (!pendingWake || web == null) return;
        pendingWake = false;
        web.post(() -> {
            try {
                web.evaluateJavascript("window.__jarvisWake && window.__jarvisWake();", null);
            } catch (Exception ignored) {}
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        if (requestCode == REQ_PICK_JSON) {
            if (resultCode == RESULT_OK) handlePickedJson(data);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (web != null && web.canGoBack()) {
                web.goBack();
                return true;
            }
            moveTaskToBack(true);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Arxa planda isəyən service-i dayandırırıq və lokal oyanma sözünü bərpa edirik.
        JarvisWakeService.setWakeEnabled(this, false);
        try {
            SharedPreferences sp = getSharedPreferences("jarvis", MODE_PRIVATE);
            if (sp.getBoolean("wakeTriggered", false)) {
                sp.edit().putBoolean("wakeTriggered", false).apply();
                emit("wake", "");
            }
        } catch (Exception ignored) {}
        if (wakeEnabled && !wakeRunning) {
            wakeRunning = true;
            startRecognition(true);
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            startLocationUpdates(false);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (tts != null) tts.stop();
        // Oyanma sözü aktivdirsə, arxa planda service ilə davam etsin.
        if (wakeEnabled) {
            JarvisWakeService.setWakeEnabled(this, true);
        }
        wakeRunning = false;
        destroyRecognizer();
    }

    @Override
    protected void onDestroy() {
        wakeRunning = false;
        destroyRecognizer();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
                /* bağlanıb */
            }
        }
        if (web != null) {
            try {
                web.destroy();
            } catch (Exception ignored) {
                /* bağlanıb */
            }
        }
        super.onDestroy();
    }
}
