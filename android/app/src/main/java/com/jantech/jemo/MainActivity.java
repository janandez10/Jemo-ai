package com.jantech.jemo;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Jemo AI — a thin native shell around the Jemo web app.
 * The free Render server sleeps when idle, so the app shows a "waking up" screen and polls /health
 * until the server answers, then opens the app. Image attach uses the system picker (no permissions).
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 71;
    private static final String SERVER = BuildConfig.SERVER_URL.replaceAll("/+$", "");

    private WebView web;
    private LinearLayout splash;
    private TextView status;
    private ValueCallback<Uri[]> filePathCallback;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile boolean waking = false;
    private boolean loaded = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0d1014"));

        web = new WebView(this);
        web.setVisibility(View.INVISIBLE);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " JemoAndroid/" + BuildConfig.VERSION_NAME);
        web.setBackgroundColor(Color.parseColor("#0d1014"));
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (SERVER.startsWith(u.getScheme() + "://" + u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true; // external links open in the phone's browser
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (!url.startsWith("data:")) { loaded = true; web.setVisibility(View.VISIBLE); splash.setVisibility(View.GONE); }
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { loaded = false; web.setVisibility(View.INVISIBLE); wake(); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = cb;
                try { startActivityForResult(p.createIntent(), REQ_FILE); }
                catch (Exception e) { filePathCallback = null; return false; }
                return true;
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setBackgroundColor(Color.parseColor("#0d1014"));
        TextView logo = new TextView(this);
        logo.setText("J"); logo.setTextColor(Color.WHITE); logo.setTextSize(40); logo.setTypeface(Typeface.DEFAULT_BOLD); logo.setGravity(Gravity.CENTER);
        logo.setBackgroundColor(Color.parseColor("#0f766e"));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(160, 160); lp.bottomMargin = 40;
        splash.addView(logo, lp);
        TextView name = new TextView(this);
        name.setText("Jemo AI"); name.setTextColor(Color.WHITE); name.setTextSize(24); name.setTypeface(Typeface.DEFAULT_BOLD); name.setGravity(Gravity.CENTER);
        splash.addView(name);
        status = new TextView(this);
        status.setText("Starting…"); status.setTextColor(Color.parseColor("#8b95a5")); status.setTextSize(14); status.setGravity(Gravity.CENTER); status.setPadding(40, 20, 40, 30);
        splash.addView(status);
        splash.addView(new ProgressBar(this));
        Button retry = new Button(this);
        retry.setText("Retry"); retry.setOnClickListener(v -> wake());
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT); rp.topMargin = 30;
        splash.addView(retry, rp);
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        if (saved != null) web.restoreState(saved);
        wake();
    }

    /** Poll /health (the free server can take ~50 s to wake), then load the app. */
    private void wake() {
        if (waking) return;
        waking = true;
        splash.setVisibility(View.VISIBLE);
        new Thread(() -> {
            long start = System.currentTimeMillis();
            boolean ok = false;
            int n = 0;
            while (System.currentTimeMillis() - start < 120000) {
                n++;
                final int secs = (int) ((System.currentTimeMillis() - start) / 1000);
                ui.post(() -> status.setText(secs < 4 ? "Connecting to Jemo…" : "Waking the server… " + secs + "s\n(the free server sleeps when idle)"));
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(SERVER + "/health").openConnection();
                    c.setConnectTimeout(8000); c.setReadTimeout(15000);
                    ok = c.getResponseCode() == 200;
                    c.disconnect();
                } catch (Exception ignored) {}
                if (ok) break;
                try { Thread.sleep(3000); } catch (InterruptedException e) { break; }
            }
            final boolean up = ok;
            ui.post(() -> {
                waking = false;
                if (up) web.loadUrl(SERVER + "/");
                else status.setText("Can't reach Jemo. Check your internet, then tap Retry.");
            });
        }).start();
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE && filePathCallback != null) {
            filePathCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            filePathCallback = null;
        } else super.onActivityResult(req, res, data);
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); if (loaded) web.saveState(out); }

    @Override public void onBackPressed() {
        if (loaded && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
