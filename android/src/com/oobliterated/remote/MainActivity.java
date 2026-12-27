package com.oobliterated.remote;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.EditorInfo;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Casca Android (WebView) do Oobliterated Remote.
 *
 * O app em si é o PWA servido pela ponte do PC. Esta Activity só abre a ponte
 * em tela cheia, guarda o endereço escolhido e mostra uma tela nativa de
 * "sem conexão" (com campo para trocar o endereço) quando o PC não responde.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "oob";
    private static final String KEY_URL = "bridge_url";
    private static final String DEFAULT_URL = "http://192.168.3.136:8787";
    private static final String UA_SUFFIX = " OobliteratedRemote/1.0.3";
    private static final int REQ_NOTIF = 71;
    private static final String CHANNEL_ID = "oob_remote";
    private static final String KEY_NOTIF_ASKED = "notif_asked";

    private static final int BG = Color.parseColor("#09090B");
    private static final int SURFACE = Color.parseColor("#18181B");
    private static final int BORDER = Color.parseColor("#3F3F46");
    private static final int SILVER = Color.parseColor("#E4E4E7");
    private static final int MUTED = Color.parseColor("#A1A1AA");
    private static final int DIM = Color.parseColor("#71717A");

    private WebView web;
    private View errorView;
    private EditText urlInput;
    private TextView errorDetail;
    private String origin = "";
    private boolean mainFrameError = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorView = buildErrorView();
        errorView.setVisibility(View.GONE);
        root.addView(errorView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + UA_SUFFIX);

        // Notificações nativas do Android para o PWA (o WebView não tem Web Notifications).
        web.addJavascriptInterface(new NativeBridge(), "OobNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
                if (!scheme.equals("http") && !scheme.equals("https")) return true;
                if (sameOrigin(u, origin)) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                    // sem navegador externo: ignora o link
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!mainFrameError && sameOrigin(Uri.parse(url), origin)) hideError();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    mainFrameError = true;
                    String desc = error == null || error.getDescription() == null ? "" : error.getDescription().toString();
                    showError(desc);
                }
            }
        });

        loadStartUrl();
    }

    /* ---------------- URL / origem ---------------- */

    private String savedUrl() {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        return normalizeUrl(p.getString(KEY_URL, null));
    }

    private static String normalizeUrl(String raw) {
        String u = raw == null ? "" : raw.trim();
        if (u.isEmpty()) return DEFAULT_URL;
        if (!u.matches("(?i)^https?://.*")) u = "http://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        return u;
    }

    private static int effectivePort(Uri u, String scheme) {
        int port = u.getPort();
        if (port > 0) return port;
        return "https".equals(scheme) ? 443 : 80;
    }

    private static String originOf(Uri u) {
        if (u == null) return "";
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase();
        if (scheme.isEmpty() || host.isEmpty()) return "";
        int port = effectivePort(u, scheme);
        boolean def = (scheme.equals("http") && port == 80) || (scheme.equals("https") && port == 443);
        return scheme + "://" + host + (def ? "" : ":" + port);
    }

    private static boolean sameOrigin(Uri u, String expected) {
        if (u == null || expected == null || expected.isEmpty()) return false;
        return expected.equals(originOf(u));
    }

    private void loadStartUrl() {
        String url = savedUrl();
        origin = originOf(Uri.parse(url));
        mainFrameError = false;
        hideError();
        if (urlInput != null) urlInput.setText(url);
        web.loadUrl(url);
    }

    private void connectFromInput() {
        String url = normalizeUrl(urlInput.getText().toString());
        urlInput.setText(url);
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, url).apply();
        origin = originOf(Uri.parse(url));
        mainFrameError = false;
        hideError();
        web.loadUrl(url);
    }

    /* ---------------- tela de erro nativa ---------------- */

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private View buildErrorView() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(BG);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(24), dp(24), dp(24), dp(24));
        box.setClickable(true);
        box.setFocusable(true);

        TextView tag = new TextView(this);
        tag.setText("OOBLITERATED REMOTE");
        tag.setTextColor(MUTED);
        tag.setTextSize(12);
        tag.setLetterSpacing(0.18f);
        box.addView(tag);

        TextView title = new TextView(this);
        title.setText("Não consegui falar com o PC");
        title.setTextColor(SILVER);
        title.setTextSize(24);
        title.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = dp(10);
        box.addView(title, tp);

        TextView help = new TextView(this);
        help.setText("Confira se o celular está no mesmo Wi-Fi do PC (ou conectado ao Tailscale) e se a ponte está rodando — no PC, abra start-remote.cmd na pasta mobile-remote. Se o IP do PC mudou, digite o novo endereço abaixo.");
        help.setTextColor(MUTED);
        help.setTextSize(15);
        help.setLineSpacing(dp(2), 1f);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hp.topMargin = dp(12);
        box.addView(help, hp);

        TextView label = new TextView(this);
        label.setText("Endereço da ponte");
        label.setTextColor(SILVER);
        label.setTextSize(14);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(22);
        box.addView(label, lp);

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        urlInput.setHint("http://192.168.0.10:8787");
        urlInput.setTextColor(Color.parseColor("#F4F4F5"));
        urlInput.setHintTextColor(DIM);
        urlInput.setTextSize(16);
        GradientDrawable fieldBg = new GradientDrawable();
        fieldBg.setColor(SURFACE);
        fieldBg.setCornerRadius(dp(12));
        fieldBg.setStroke(dp(1), BORDER);
        urlInput.setBackground(fieldBg);
        urlInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams up = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        up.topMargin = dp(8);
        box.addView(urlInput, up);

        Button retry = new Button(this);
        retry.setText("Conectar");
        retry.setAllCaps(false);
        retry.setTextColor(BG);
        retry.setTextSize(16);
        retry.setTypeface(null, Typeface.BOLD);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(SILVER);
        btnBg.setCornerRadius(dp(12));
        retry.setBackground(btnBg);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        bp.topMargin = dp(18);
        box.addView(retry, bp);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                connectFromInput();
            }
        });
        urlInput.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                connectFromInput();
                return true;
            }
        });

        errorDetail = new TextView(this);
        errorDetail.setTextColor(DIM);
        errorDetail.setTextSize(12);
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.topMargin = dp(14);
        box.addView(errorDetail, ep);

        return box;
    }

    private void showError(String detail) {
        String d = detail == null ? "" : detail.trim();
        if (d.length() > 160) d = d.substring(0, 160);
        if (d.isEmpty()) {
            errorDetail.setVisibility(View.GONE);
        } else {
            errorDetail.setText("Detalhe técnico: " + d);
            errorDetail.setVisibility(View.VISIBLE);
        }
        errorView.setVisibility(View.VISIBLE);
    }

    private void hideError() {
        if (errorView != null) errorView.setVisibility(View.GONE);
    }

    /* ---------------- notificações nativas (bridge JS) ---------------- */

    private boolean notificationsGranted() {
        if (Build.VERSION.SDK_INT >= 33) {
            return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    private void deliverNativeNotifPermission(String result) {
        if (web == null) return;
        final String safe = "granted".equals(result) ? "granted" : "denied".equals(result) ? "denied" : "default";
        final String js = "window.__oobNativeNotifPermission && window.__oobNativeNotifPermission('" + safe + "')";
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) {
                    try {
                        web.evaluateJavascript(js, null);
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    private void openNotificationSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            startActivity(i);
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
            }
        }
    }

    private void requestNativeNotifPermission() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(KEY_NOTIF_ASKED, true).apply();
        if (notificationsGranted()) {
            deliverNativeNotifPermission("granted");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
        } else {
            // Antes do Android 13 o aviso é só nas configurações do app.
            deliverNativeNotifPermission("denied");
            openNotificationSettings();
        }
    }

    private void postNativeNotification(String title, String body, String tag) {
        if (!notificationsGranted()) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Oobliterated Remote", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Permissões, formulários e sessões concluídas");
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder nb;
        if (Build.VERSION.SDK_INT >= 26) {
            nb = new Notification.Builder(this, CHANNEL_ID);
        } else {
            nb = new Notification.Builder(this);
        }
        nb.setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setCategory(Notification.CATEGORY_MESSAGE);
        if (Build.VERSION.SDK_INT < 26) {
            nb.setPriority(Notification.PRIORITY_HIGH);
            nb.setDefaults(Notification.DEFAULT_ALL);
        }
        int id = tag == null || tag.isEmpty() ? (int) (System.currentTimeMillis() & 0x7FFFFFFF) : tag.hashCode();
        try {
            nm.notify(id, nb.build());
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF) {
            boolean ok = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            deliverNativeNotifPermission(ok ? "granted" : "denied");
        }
    }

    private final class NativeBridge {
        @JavascriptInterface
        public boolean notificationsAvailable() {
            return true;
        }

        @JavascriptInterface
        public String permission() {
            if (notificationsGranted()) return "granted";
            boolean asked = getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_NOTIF_ASKED, false);
            return asked ? "denied" : "default";
        }

        @JavascriptInterface
        public void requestPermission() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    requestNativeNotifPermission();
                }
            });
        }

        @JavascriptInterface
        public void notify(String title, String body, String tag) {
            final String t = title == null ? "" : title;
            final String b = body == null ? "" : body;
            final String tg = tag == null ? "" : tag;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    postNativeNotification(t, b, tg);
                }
            });
        }

        @JavascriptInterface
        public void openSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openNotificationSettings();
                }
            });
        }
    }

    /* ---------------- ciclo de vida ---------------- */

    @Override
    public void onBackPressed() {
        if (errorView != null && errorView.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.resumeTimers();
            // Voltou das configurações do Android? O PWA reavalia a permissão de notificações.
            web.evaluateJavascript("window.__oobNativeResume && window.__oobNativeResume()", null);
        }
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            try {
                web.removeJavascriptInterface("OobNative");
            } catch (Exception ignored) {
            }
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
