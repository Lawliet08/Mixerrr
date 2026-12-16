package com.mixerrr.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.ClipData;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;

/**
 * Hosts the Mixerrr web app in a WebView. The bundled files are served from
 * https://appassets.androidplatform.net so the page is a secure context
 * (needed for the microphone, AudioWorklet and ES modules).
 */
public class MainActivity extends Activity {
    private static final String TAG = "Mixerrr";
    private static final String START_URL = "https://appassets.androidplatform.net/assets/www/index.html";
    private static final int REQ_MIC = 1;
    private static final int REQ_FILES = 2;
    private static final int REQ_STORAGE = 3;

    private WebView web;
    private SharedPreferences prefs;
    private boolean lightBars;
    private PermissionRequest pendingMic;
    private ValueCallback<Uri[]> pendingFiles;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        // the colours of the theme chosen last time, so the window matches it before the page loads
        prefs = getSharedPreferences("mixerrr", MODE_PRIVATE);
        int bg = prefs.getInt("themeBg", 0xFF0F1016);
        lightBars = prefs.getBoolean("themeLight", false);
        getWindow().setBackgroundDrawable(new ColorDrawable(bg));

        web = new WebView(this);
        web.setBackgroundColor(bg);
        setContentView(web);
        applyBarColors(bg);
        hideSystemBars();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse r = loader.shouldInterceptRequest(request.getUrl());
                // the asset loader does not know .woff2 on every Android version: name the font type here
                String path = request.getUrl().getPath();
                if (r != null && path != null && path.endsWith(".woff2")) r.setMimeType("font/woff2");
                return r;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                // external links open in the browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsAudio = false;
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsAudio = true;
                    }
                    if (!wantsAudio) {
                        request.deny();
                        return;
                    }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        pendingMic = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                boolean images = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image")) images = true;
                if (images) {
                    i.setType("image/*");
                } else {
                    // audio, MIDI files and .mixerrr backups (which have no registered type)
                    i.setType("*/*");
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"audio/*", "audio/midi", "audio/x-midi", "application/zip", "application/octet-stream"});
                }
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(Intent.createChooser(i, images ? "Choose a picture" : "Choose a file"), REQ_FILES);
                } catch (Exception e) {
                    pendingFiles = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "MixerrrAndroid");

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(START_URL);
    }

    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                // dark icons when the bars are swiped in over a light theme
                int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(lightBars ? light : 0, light);
            }
        } else {
            int flags = View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (lightBars) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(flags);
        }
    }

    /** The status and navigation bars take the theme's background (before Android 15, which draws apps edge to edge). */
    @SuppressWarnings("deprecation")
    private void applyBarColors(int bg) {
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(bg);
            getWindow().setNavigationBarColor(bg);
        }
    }

    private static boolean isNight(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        // the phone switched between dark and light mode: "Match my phone" follows it
        if (web != null) web.evaluateJavascript("window.mixerrrSystemTheme && mixerrrSystemTheme(" + isNight(c) + ")", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MIC && pendingMic != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingMic.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                pendingMic.deny();
            }
            pendingMic = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILES || pendingFiles == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                result = new Uri[n];
                for (int i = 0; i < n; i++) result[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }
        pendingFiles.onReceiveValue(result);
        pendingFiles = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /**
     * Lets the page save and share exported files (WebView can't download blob: URLs), and
     * encode AAC with the phone's own encoder for .m4a export.
     */
    private class Bridge {
        /** Whether the phone is in dark mode, for the "Match my phone" theme. */
        @JavascriptInterface
        public boolean systemDark() {
            return isNight(getResources().getConfiguration());
        }

        /**
         * The page switched themes: colour the window and system bars to match, and remember the
         * colours so the next launch starts in them.
         */
        @JavascriptInterface
        public void themeColors(String bgHex, boolean light) {
            final int bg;
            try {
                bg = Color.parseColor(expandHex(bgHex));
            } catch (Exception e) {
                return;
            }
            prefs.edit().putInt("themeBg", bg).putBoolean("themeLight", light).apply();
            runOnUiThread(() -> {
                lightBars = light;
                getWindow().setBackgroundDrawable(new ColorDrawable(bg));
                web.setBackgroundColor(bg);
                applyBarColors(bg);
                hideSystemBars();
            });
        }

        /** '#rgb' -> '#rrggbb' (Color.parseColor only reads the long form). */
        private String expandHex(String h) {
            h = h == null ? "" : h.trim();
            if (h.length() == 4 && h.charAt(0) == '#') {
                return "#" + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2) + h.charAt(3) + h.charAt(3);
            }
            return h;
        }

        /**
         * A light touch of the phone's vibration motor, the same kind the keyboard uses. It follows
         * the system's touch-feedback setting and needs no permission.
         */
        @JavascriptInterface
        public void haptic(String kind) {
            final int c;
            switch (kind == null ? "" : kind) {
                case "tap": c = HapticFeedbackConstants.KEYBOARD_TAP; break;
                case "press": c = HapticFeedbackConstants.VIRTUAL_KEY; break;
                case "confirm": c = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY; break;
                case "reject": c = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS; break;
                default: c = HapticFeedbackConstants.CLOCK_TICK;
            }
            web.post(() -> web.performHapticFeedback(c));
        }

        private File temp;
        private OutputStream tempOut;
        private String name;
        private String mime = "application/octet-stream";
        private Uri lastUri;
        private String lastMime;

        @JavascriptInterface
        public synchronized void beginFile(String fileName, String mimeType) {
            closeTemp();
            name = fileName.replaceAll("[\\\\/:*?\"<>|]", "_");
            mime = mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType;
            try {
                temp = File.createTempFile("export", ".tmp", getCacheDir());
                tempOut = new FileOutputStream(temp);
            } catch (IOException e) {
                Log.e(TAG, "beginFile", e);
                temp = null;
            }
        }

        @JavascriptInterface
        public synchronized void appendChunk(String base64) {
            if (tempOut == null) return;
            try {
                tempOut.write(Base64.decode(base64, Base64.DEFAULT));
            } catch (IOException e) {
                Log.e(TAG, "appendChunk", e);
                closeTemp();
            }
        }

        /** Returns where the file was saved, or "" on failure. */
        @JavascriptInterface
        public synchronized String endFile() {
            if (tempOut == null || temp == null) return "";
            try {
                tempOut.close();
                tempOut = null;
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Mixerrr");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) return "";
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        copy(temp, out);
                    }
                    lastUri = uri;
                    where = "Downloads/Mixerrr/" + name;
                } else {
                    File dir;
                    if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
                        dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Mixerrr");
                    } else {
                        runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE));
                        dir = getExternalFilesDir(Environment.DIRECTORY_MUSIC);
                    }
                    if (dir == null) return "";
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                    File dest = uniqueFile(dir, name);
                    try (OutputStream out = new FileOutputStream(dest)) {
                        copy(temp, out);
                    }
                    try {
                        lastUri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", dest);
                    } catch (IllegalArgumentException e) {
                        lastUri = null;
                    }
                    where = dest.getAbsolutePath();
                }
                lastMime = mime;
                return where;
            } catch (IOException e) {
                Log.e(TAG, "endFile", e);
                return "";
            } finally {
                closeTemp();
            }
        }

        /** Opens the share sheet for the file saved last. */
        @JavascriptInterface
        public void shareFile(String title) {
            final Uri uri = lastUri;
            final String type = lastMime;
            if (uri == null) return;
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(type);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.setClipData(ClipData.newRawUri(title, uri));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivity(Intent.createChooser(send, "Share " + title));
                } catch (Exception e) {
                    Log.e(TAG, "share", e);
                }
            });
        }

        private File uniqueFile(File dir, String fileName) {
            File f = new File(dir, fileName);
            int dot = fileName.lastIndexOf('.');
            String base = dot > 0 ? fileName.substring(0, dot) : fileName;
            String ext = dot > 0 ? fileName.substring(dot) : "";
            int i = 1;
            while (f.exists()) f = new File(dir, base + " (" + (i++) + ")" + ext);
            return f;
        }

        private void copy(File src, OutputStream out) throws IOException {
            try (java.io.InputStream in = new java.io.FileInputStream(src)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
        }

        private void closeTemp() {
            try {
                if (tempOut != null) tempOut.close();
            } catch (IOException ignored) {
            }
            tempOut = null;
            if (temp != null) //noinspection ResultOfMethodCallIgnored
                temp.delete();
            temp = null;
        }

        // ---- AAC (for .m4a): 16-bit PCM in, raw AAC frames out; the page builds the file ----

        private MediaCodec aac;
        private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        private byte[] csd;
        private int aacRate, aacChannels;
        private long aacFrames;

        @JavascriptInterface
        public synchronized boolean aacBegin(int sampleRate, int channels, int bitrate) {
            aacRelease();
            try {
                MediaFormat f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, channels);
                f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
                f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
                f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 1 << 16);
                aac = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
                aac.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                aac.start();
                aacRate = sampleRate;
                aacChannels = channels;
                aacFrames = 0;
                csd = null;
                return true;
            } catch (Exception e) {
                Log.e(TAG, "aacBegin", e);
                aacRelease();
                return false;
            }
        }

        /** Encodes base64 16-bit interleaved PCM; returns finished frames as comma-separated base64. */
        @JavascriptInterface
        public synchronized String aacEncode(String base64) {
            if (aac == null) return "";
            byte[] pcm = Base64.decode(base64, Base64.DEFAULT);
            StringBuilder out = new StringBuilder();
            int off = 0, frame = 2 * aacChannels;
            try {
                while (off < pcm.length) {
                    int idx = aac.dequeueInputBuffer(10000);
                    if (idx >= 0) {
                        ByteBuffer in = aac.getInputBuffer(idx);
                        in.clear();
                        int n = Math.min(in.remaining(), pcm.length - off);
                        n -= n % frame;
                        in.put(pcm, off, n);
                        aac.queueInputBuffer(idx, 0, n, aacFrames * 1000000L / aacRate, 0);
                        aacFrames += n / frame;
                        off += n;
                    }
                    drain(out, false);
                }
                drain(out, false);
            } catch (Exception e) {
                Log.e(TAG, "aacEncode", e);
            }
            return out.toString();
        }

        /** Flushes the encoder; returns the last frames. */
        @JavascriptInterface
        public synchronized String aacEnd() {
            if (aac == null) return "";
            StringBuilder out = new StringBuilder();
            try {
                int idx = -1;
                for (int tries = 0; idx < 0 && tries < 200; tries++) {
                    idx = aac.dequeueInputBuffer(10000);
                    if (idx < 0) drain(out, false);
                }
                if (idx >= 0) {
                    aac.queueInputBuffer(idx, 0, 0, aacFrames * 1000000L / aacRate, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                    drain(out, true);
                }
            } catch (Exception e) {
                Log.e(TAG, "aacEnd", e);
            }
            aacRelease();
            return out.toString();
        }

        /** The AudioSpecificConfig (base64), once encoding has started. */
        @JavascriptInterface
        public synchronized String aacConfig() {
            return csd == null ? "" : Base64.encodeToString(csd, Base64.NO_WRAP);
        }

        private void drain(StringBuilder out, boolean untilEnd) {
            int idle = 0;
            while (true) {
                int idx = aac.dequeueOutputBuffer(info, untilEnd ? 10000 : 0);
                if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (!untilEnd || ++idle > 300) return;
                    continue;
                }
                if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    ByteBuffer c = aac.getOutputFormat().getByteBuffer("csd-0");
                    if (c != null && csd == null) {
                        csd = new byte[c.remaining()];
                        c.get(csd);
                    }
                    continue;
                }
                if (idx < 0) continue;
                ByteBuffer o = aac.getOutputBuffer(idx);
                if (o != null && info.size > 0) {
                    byte[] b = new byte[info.size];
                    o.position(info.offset);
                    o.get(b, 0, info.size);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        if (csd == null) csd = b;
                    } else {
                        out.append(Base64.encodeToString(b, Base64.NO_WRAP)).append(',');
                    }
                }
                aac.releaseOutputBuffer(idx, false);
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
            }
        }

        private void aacRelease() {
            if (aac == null) return;
            try {
                aac.stop();
            } catch (Exception ignored) {
            }
            try {
                aac.release();
            } catch (Exception ignored) {
            }
            aac = null;
        }
    }
}
