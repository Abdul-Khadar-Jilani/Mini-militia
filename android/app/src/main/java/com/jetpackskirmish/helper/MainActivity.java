package com.jetpackskirmish.helper;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

import java.util.List;

/** One screen: start/stop the server, show the address + QR friends need, open the game. */
public class MainActivity extends Activity {
    private static final int BG = 0xFF14182B, PANEL = 0xFF1F2747, ACCENT = 0xFFFFB03B, MUTED = 0xFF9AA3C7;

    private TextView status, address, help;
    private ImageView qr;
    private Button toggle, play;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String shownUrl = "";

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            refresh();
            handler.postDelayed(this, 1500);
        }
    };

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = dp(18);
        col.setPadding(pad, pad, pad, pad);

        TextView title = text("JETPACK SKIRMISH", 26, ACCENT, true);
        TextView sub = text("Game server for WiFi / hotspot play", 15, Color.WHITE, false);
        status = text("", 16, MUTED, true);
        toggle = button("Start server", true);
        address = text("", 22, Color.WHITE, true);
        address.setTextIsSelectable(true);
        qr = new ImageView(this);
        qr.setBackgroundColor(Color.WHITE);
        qr.setPadding(dp(8), dp(8), dp(8), dp(8));
        play = button("Play on this phone", false);
        Button hotspot = button("Open hotspot settings", false);
        help = text("", 14, MUTED, false);
        help.setGravity(Gravity.START);
        help.setText("How to play\n"
                + "1. Turn on this phone's hotspot (mobile data can be off), or connect everyone to the same WiFi.\n"
                + "2. Tap Start server. Keep it running (you can leave this app).\n"
                + "3. Friends join the hotspot/WiFi, scan the QR or type the address in Chrome or Safari.\n"
                + "4. Anyone taps Host game (name + optional password); others tap Join game and pick it from the list.\n"
                + "5. To play on this phone too, tap Play on this phone.");

        col.addView(title);
        col.addView(sub);
        col.addView(space(14));
        col.addView(status);
        col.addView(space(10));
        col.addView(toggle, wide());
        col.addView(space(16));
        col.addView(address);
        col.addView(space(8));
        col.addView(qr, new LinearLayout.LayoutParams(dp(220), dp(220)));
        col.addView(space(14));
        col.addView(play, wide());
        col.addView(space(8));
        col.addView(hotspot, wide());
        col.addView(space(16));
        col.addView(help);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.addView(col);
        setContentView(scroll);

        toggle.setOnClickListener(v -> {
            Intent i = new Intent(this, ServerService.class);
            if (ServerService.running()) {
                startService(i.setAction(ServerService.ACTION_STOP));
            } else {
                startForegroundService(i);
            }
            handler.postDelayed(this::refresh, 400);
        });
        play.setOnClickListener(v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("http://localhost:" + ServerService.port() + "/"))));
        hotspot.setOnClickListener(v -> {
            try { startActivity(new Intent(Settings.ACTION_WIRELESS_SETTINGS)); } catch (RuntimeException ignored) { }
        });

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    @Override protected void onResume() { super.onResume(); handler.post(tick); }
    @Override protected void onPause() { super.onPause(); handler.removeCallbacks(tick); }

    private void refresh() {
        boolean on = ServerService.running();
        toggle.setText(on ? "Stop server" : "Start server");
        play.setEnabled(on);
        play.setAlpha(on ? 1f : 0.4f);
        List<String> ips = HelperServer.lanIps();
        if (!on) {
            String err = ServerService.lastError;
            status.setText(err.isEmpty() ? "Server is stopped" : err);
            status.setTextColor(err.isEmpty() ? MUTED : 0xFFFF5A4E);
            address.setText("");
            qr.setVisibility(View.GONE);
            shownUrl = "";
            return;
        }
        HelperServer s = ServerService.server;
        int games = s != null ? s.gameCount() : 0;
        status.setText("● Running · " + games + (games == 1 ? " game hosted" : " games hosted"));
        status.setTextColor(0xFF3DDC84);
        if (ips.isEmpty()) {
            address.setText("No network yet.\nTurn on the hotspot or join a WiFi.");
            qr.setVisibility(View.GONE);
            shownUrl = "";
            return;
        }
        String url = "http://" + ips.get(0) + ":" + ServerService.port();
        StringBuilder all = new StringBuilder(url);
        for (int k = 1; k < ips.size(); k++) all.append("\nor http://").append(ips.get(k)).append(":").append(ServerService.port());
        address.setText(all.toString());
        if (!url.equals(shownUrl)) {
            shownUrl = url;
            Bitmap bmp = qrBitmap(url, dp(204));
            if (bmp != null) { qr.setImageBitmap(bmp); qr.setVisibility(View.VISIBLE); }
        }
    }

    private static Bitmap qrBitmap(String text, int size) {
        try {
            BitMatrix m = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size);
            int[] px = new int[size * size];
            for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) px[y * size + x] = m.get(x, y) ? Color.BLACK : Color.WHITE;
            return Bitmap.createBitmap(px, size, size, Bitmap.Config.ARGB_8888);
        } catch (Exception e) {
            return null;
        }
    }

    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(17);
        b.setTextColor(primary ? 0xFF2A1600 : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(primary ? ACCENT : PANEL);
        b.setBackground(bg);
        b.setPadding(dp(12), dp(14), dp(12), dp(14));
        return b;
    }

    private LinearLayout.LayoutParams wide() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private View space(int h) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(h)));
        return v;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
