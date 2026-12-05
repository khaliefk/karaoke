package com.khalief.karaoke.remote;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;

import org.json.JSONObject;

/**
 * Activity HP: scan QR di TV, lalu tampilkan remote karaoke di WebView.
 * HP murni remote: tidak ada suara dan tidak ada video di sini.
 * Semua kontrol (cari, antrean, play/pause, volume) ada di halaman web,
 * activity ini hanya menyediakan kamera + WebView + jembatan scan ulang.
 */
public class MainActivity extends Activity {

    private static final int REQ_CAMERA = 100;
    private static final int REQ_SCAN = 101;
    private static final int REQ_MIC = 102;

    private WebView webView;
    private LinearLayout scanView;
    private TextView scanText;
    private long updateDownloadId = -1;
    private long installLaunchedId = -1;
    private BroadcastReceiver downloadReceiver;
    /* Mic HP (v1.3.0): alamat TV + kode pairing dari QR yang di-scan,
       dipakai MicStreamer untuk sambung WebSocket sendiri ke TV. */
    private String tvIp;
    private String pairCode;
    /* v1.3.9: port aktual TV. Server TV bisa pindah port kalau 8080/8081
       kepakai; QR membawa port HTTP-nya, /api/info membawa port WS-nya. */
    private int tvHttpPort = 8080;
    private int tvWsPort = 8081;
    private boolean pendingMic;
    private MicStreamer micStreamer;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashHandler();
        setContentView(R.layout.activity_main);
        showMigrationDialog();

        webView = findViewById(R.id.webview);
        scanView = findViewById(R.id.scan_view);
        scanText = findViewById(R.id.scan_text);
        Button scanBtn = findViewById(R.id.scan_btn);
        scanBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startScan();
            }
        });

        // v1.3.5: entri kode manual (IP + kode 6 digit dari layar TV).
        final EditText manualIp = findViewById(R.id.manual_ip);
        final EditText manualCode = findViewById(R.id.manual_code);
        Button manualBtn = findViewById(R.id.manual_btn);
        manualBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                connectManual(manualIp.getText().toString().trim(),
                        manualCode.getText().toString().trim());
            }
        });

        // v1.3.8: tema tampilan (Sistem/Gelap/Terang).
        Button themeBtn = findViewById(R.id.theme_btn);
        themeBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showThemeDialog();
            }
        });

        // v1.4.9: tombol "Jaga tetap hidup" di layar scan: buka lagi
        // dialog baterai tanpa batas + autostart kalau tadi dilewati
        // atau mau diubah.
        Button keepAliveBtn = findViewById(R.id.battery_btn);
        keepAliveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showKeepAliveDialog();
            }
        });

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.addJavascriptInterface(new JsBridge(), "Android");

        // Download update selesai -> buka installer sistem.
        // v1.3.2: receiver ini cuma cadangan. Jalur utama adalah polling
        // dari halaman web (getUpdateProgress) yang memanggil installUpdate()
        // begitu status done. Semua jalan keluar yang sama:
        // launchInstallForDownload(), sekali per download, dan halaman web
        // selalu diberi tahu hasilnya supaya dialog bisa menampilkan
        // tombol Pasang kalau installer gagal kebuka sendiri.
        downloadReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context ctx, Intent intent) {
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (id != updateDownloadId) return;
                int status = queryDownloadStatus(id);
                if (status == DownloadManager.STATUS_SUCCESSFUL) {
                    if (launchInstallForDownload(id, false)) {
                        notifyJsUpdateState("installed");
                    } else {
                        notifyJsUpdateState("installFailed");
                    }
                } else if (status == DownloadManager.STATUS_FAILED) {
                    notifyJsUpdateState("failed");
                }
            }
        };
        // Android 13+ (targetSdk 34): registerReceiver wajib bawa flag
        // RECEIVER_EXPORTED / RECEIVER_NOT_EXPORTED, kalau tidak aplikasi
        // crash di onCreate (SecurityException). Broadcast download ini
        // datang dari sistem, jadi NOT_EXPORTED sudah cukup.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(downloadReceiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE));
        }
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (request.isForMainFrame()) {
                    showScanView("Tidak bisa terhubung ke TV. "
                            + "Pastikan HP dan TV di WiFi yang sama, lalu scan ulang.");
                }
            }
        });

        // v1.3.7: JANGAN langsung buka kamera saat aplikasi dibuka.
        // Tampilkan layar pilihan: scan QR atau masukkan kode manual
        // (kode tampil di layar TV). User yang memilih.
        // Kalau peluncuran sebelumnya crash, tampilkan jejaknya dulu
        // (bisa di-screenshot); layar pilihan muncul setelah dialog
        // ditutup.
        final String lastCrash = getSharedPreferences("karaoke", MODE_PRIVATE)
                .getString("last_crash", null);
        if (lastCrash != null) {
            getSharedPreferences("karaoke", MODE_PRIVATE).edit()
                    .remove("last_crash").commit();
            showCrashDialog(lastCrash);
        } else {
            showScanView(null);
        }
    }

    /** v1.3.6: tangkap crash tak terduga, simpan jejak stack trace-nya
        supaya di peluncuran berikutnya bisa ditampilkan dan di-screenshot
        (bukan hilang tanpa kabar). Dipasang sekali per proses. */
    private static boolean crashHandlerInstalled = false;

    private void installCrashHandler() {
        if (crashHandlerInstalled) return;
        crashHandlerInstalled = true;
        final Context appCtx = getApplicationContext();
        final Thread.UncaughtExceptionHandler def =
                Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(
                new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread t, Throwable e) {
                try {
                    StringWriter sw = new StringWriter();
                    e.printStackTrace(new PrintWriter(sw));
                    String trace = sw.toString();
                    if (trace.length() > 1500) trace = trace.substring(0, 1500);
                    appCtx.getSharedPreferences("karaoke", MODE_PRIVATE).edit()
                            .putString("last_crash", trace).commit();
                } catch (Exception ignored) {}
                if (def != null) def.uncaughtException(t, e);
            }
        });
    }

    /** v1.3.6: tampilkan jejak crash terakhir dalam dialog yang bisa
        di-screenshot, untuk melacak kenapa aplikasi FC di HP tertentu. */
    private void showCrashDialog(String trace) {
        TextView tv = new TextView(this);
        tv.setText(trace);
        tv.setTextSize(11);
        tv.setPadding(24, 16, 24, 16);
        ScrollView sv = new ScrollView(this);
        sv.addView(tv);
        new AlertDialog.Builder(this)
                .setTitle("Aplikasi sempat berhenti")
                .setMessage("Screenshot layar ini dan kirim ke pengembang "
                        + "supaya bisa diperbaiki:")
                .setView(sv)
                .setPositiveButton("Tutup", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        // v1.3.7: kembali ke layar pilihan, jangan
                        // langsung buka kamera.
                        showScanView(null);
                    }
                })
                .show();
    }

    /** v1.3.7: tombol "Scan QR TV". Minta izin kamera dulu kalau belum
        ada; kalau sudah ada, langsung buka scanner. */
    private void startScan() {
        stopMicStream(); // scan ulang = sesi baru, mic lama harus mati
        micStreamer = null; // v1.3.1: buang streamer lama supaya start
        // berikutnya memakai kode pairing BARU dari QR yang di-scan
        if (checkSelfPermission(Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            launchScanner();
        } else {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }
    }

    private void launchScanner() {
        Intent i = new Intent(this, ScannerActivity.class);
        startActivityForResult(i, REQ_SCAN);
    }

    /** v1.3.5: sambung tanpa kamera. IP + kode dibaca user dari layar TV
        (layar tunggu native v1.3.4 menampilkannya), URL yang dibangun
        sama persis dengan isi QR. */
    /* v1.3.9: server TV bisa pindah port HTTP kalau 8080 kepakai. Coba tiap
       port kandidat sampai satu menjawab /api/info, lalu muat URL itu. */
    private static final int[] HTTP_PORTS = {8080, 8082, 18080, 8888};

    private void connectManual(final String ip, final String code) {
        if (!isValidIp(ip) || code == null || !code.matches("[0-9]{6}")) {
            Toast.makeText(this, "IP atau kode tidak valid. IP dan kode ada di layar TV.",
                    Toast.LENGTH_LONG).show();
            return;
        }
        stopMicStream();
        micStreamer = null;
        tvIp = ip;
        pairCode = code;
        showWebView();
        new Thread(new Runnable() {
            @Override public void run() {
                int foundPort = -1;
                int foundWs = -1;
                for (int p : HTTP_PORTS) {
                    int ws = probeInfoPort(ip, p);
                    if (ws > 0) { foundPort = p; foundWs = ws; break; }
                }
                final int port = foundPort > 0 ? foundPort : 8080;
                final int wsPort = foundWs > 0 ? foundWs : 8081;
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        tvHttpPort = port;
                        tvWsPort = wsPort;
                        webView.loadUrl("http://" + ip + ":" + port + "/?mode=phone&code=" + code);
                    }
                });
            }
        }).start();
    }

    /** Tanya /api/info di satu port. Mengembalikan wsPort kalau server
        menjawab, -1 kalau tidak. */
    private static int probeInfoPort(String ip, int port) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("http://" + ip + ":" + port + "/api/info").openConnection();
            c.setConnectTimeout(800);
            c.setReadTimeout(800);
            c.setRequestMethod("GET");
            if (c.getResponseCode() != 200) return -1;
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            JSONObject info = new JSONObject(new String(out.toByteArray(), "UTF-8"));
            int ws = info.optInt("wsPort", -1);
            return ws > 0 ? ws : -1;
        } catch (Exception e) {
            return -1;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /* v1.3.9: sesudah scan QR, tanya /api/info supaya MicStreamer tahu
       port WS aktual (server TV bisa pindah port). */
    private void fetchWsPort() {
        final String ip = tvIp;
        final int port = tvHttpPort;
        if (ip == null) return;
        new Thread(new Runnable() {
            @Override public void run() {
                int ws = probeInfoPort(ip, port);
                if (ws > 0) tvWsPort = ws;
            }
        }).start();
    }

    private static boolean isValidIp(String ip) {
        if (ip == null) return false;
        String[] parts = ip.split("\\.");
        if (parts.length != 4) return false;
        for (String p : parts) {
            if (p.length() == 0 || p.length() > 3) return false;
            for (int i = 0; i < p.length(); i++) {
                if (!Character.isDigit(p.charAt(i))) return false;
            }
            try {
                int v = Integer.parseInt(p);
                if (v < 0 || v > 255) return false;
            } catch (NumberFormatException e) {
                return false;
            }
        }
        return true;
    }

    private void showScanView(String message) {
        if (message != null) scanText.setText(message);
        applyScanTheme(); // v1.3.8: tema bisa berubah dari halaman web
        webView.setVisibility(View.GONE);
        scanView.setVisibility(View.VISIBLE);
        // v1.4.9: belum tersambung ke TV, penjaga tidak perlu jalan.
        KeepAliveService.stop(this);
    }

    /** v1.3.8: terapkan tema (Sistem/Gelap/Terang) ke layar pilihan.
        Dipanggil tiap kali layar pilihan tampil, supaya pilihan yang
        diubah dari halaman web langsung kebaca di sini. */
    private void applyScanTheme() {
        boolean dark = ThemeHelper.isDark(this);
        View root = findViewById(R.id.root_view);
        if (root != null) root.setBackgroundColor(ThemeHelper.bg(dark));
        if (scanText != null) scanText.setTextColor(ThemeHelper.text(dark));
        TextView label = findViewById(R.id.manual_label);
        if (label != null) label.setTextColor(ThemeHelper.muted(dark));
        EditText ip = findViewById(R.id.manual_ip);
        if (ip != null) {
            ip.setTextColor(ThemeHelper.text(dark));
            ip.setHintTextColor(ThemeHelper.hint(dark));
        }
        EditText code = findViewById(R.id.manual_code);
        if (code != null) {
            code.setTextColor(ThemeHelper.text(dark));
            code.setHintTextColor(ThemeHelper.hint(dark));
        }
        updateThemeButton();
    }

    private void updateThemeButton() {
        Button b = findViewById(R.id.theme_btn);
        if (b == null) return;
        boolean dark = ThemeHelper.isDark(this);
        b.setText("\uD83C\uDFA8 Tema: " + ThemeHelper.label(ThemeHelper.getTheme(this)));
        b.setBackgroundTintList(ColorStateList.valueOf(ThemeHelper.ghostBtn(dark)));
        b.setTextColor(ThemeHelper.ghostBtnText(dark));
        // v1.4.9: tombol "Jaga tetap hidup" ikut tema yang sama.
        Button kb = findViewById(R.id.battery_btn);
        if (kb != null) {
            kb.setBackgroundTintList(ColorStateList.valueOf(ThemeHelper.ghostBtn(dark)));
            kb.setTextColor(ThemeHelper.ghostBtnText(dark));
        }
    }

    /** v1.3.8: dialog pilih tema. Pilih langsung tersimpan + diterapkan. */
    private void showThemeDialog() {
        final String[] modes = {ThemeHelper.SYSTEM, ThemeHelper.DARK, ThemeHelper.LIGHT};
        String[] labels = {"Sistem (ikut HP)", "Gelap", "Terang"};
        String cur = ThemeHelper.getTheme(this);
        int checked = 0;
        for (int i = 0; i < modes.length; i++) {
            if (modes[i].equals(cur)) checked = i;
        }
        new AlertDialog.Builder(this)
                .setTitle("Tema tampilan")
                .setSingleChoiceItems(labels, checked,
                        new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        ThemeHelper.setTheme(MainActivity.this, modes[which]);
                        d.dismiss();
                        applyScanTheme();
                    }
                })
                .setNegativeButton("Batal", null)
                .show();
    }

    private void showWebView() {
        scanView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        // v1.4.9: mulai jaga koneksi + tawarkan baterai tanpa batas.
        KeepAliveService.start(this);
        maybePromptBattery();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                launchScanner();
            } else {
                Toast.makeText(this, "Izin kamera dibutuhkan untuk scan QR. "
                        + "Bisa pakai kode manual di bawah.",
                        Toast.LENGTH_LONG).show();
            }
        } else if (requestCode == REQ_MIC) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                if (pendingMic) startMicStream();
            } else {
                // ditolak: beri tahu halaman web, biar tombol balik OFF
                // dengan pesan sopan. JANGAN crash.
                jsMicState("denied");
            }
            pendingMic = false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_SCAN && resultCode == RESULT_OK && data != null) {
            String url = data.getStringExtra("url");
            if (url != null && url.startsWith("http") && url.contains("mode=phone")) {
                try {
                    Uri u = Uri.parse(url);
                    tvIp = u.getHost();
                    pairCode = u.getQueryParameter("code");
                    int p = u.getPort();
                    tvHttpPort = p > 0 ? p : 8080;
                    fetchWsPort();
                } catch (Exception ignored) {}
                showWebView();
                webView.loadUrl(url);
            } else {
                Toast.makeText(this, "QR ini bukan QR Karaoke for TV",
                        Toast.LENGTH_LONG).show();
            }
            return;
        }
        if (requestCode == REQ_SCAN && resultCode == RESULT_CANCELED && data != null
                && "camera".equals(data.getStringExtra("error"))) {
            // v1.3.5: kamera gagal total setelah 3x coba. Arahkan user
            // ke entri kode manual di bawah, jangan dibiarkan bingung.
            showScanView("Kamera tidak bisa dibuka di HP ini. "
                    + "Masukkan IP TV dan kode 6 digit di bawah.");
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        stopMicStream();
        // v1.4.9: user sengaja keluar (tombol Keluar / back), matikan
        // penjaga. Kalau activity hancur bukan karena keluar (misal
        // rotasi, yang sudah ditangani configChanges), service jalan
        // terus supaya koneksi tidak putus.
        if (isFinishing()) {
            KeepAliveService.stop(this);
        }
        if (downloadReceiver != null) {
            try { unregisterReceiver(downloadReceiver); } catch (Exception e) {}
            downloadReceiver = null;
        }
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    /* ---------- v1.4.9: jaga remote tetap hidup ---------- */

    /** Tawarkan "baterai tanpa batas" sekali, setelah remote pertama
        kali tersambung ke TV. Tanpa ini, Doze + optimasi baterai
        bisa tetap membekukan koneksi walau foreground service jalan.
        Dialog sistem yang muncul sesudahnya yang menentukan; kalau
        user memilih "Nanti", tombol "Jaga tetap hidup" di layar scan
        bisa membukanya lagi. */
    private void maybePromptBattery() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return;
        SharedPreferences prefs = getSharedPreferences("karaoke", MODE_PRIVATE);
        if (prefs.getBoolean("battery_prompted", false)) return;
        prefs.edit().putBoolean("battery_prompted", true).apply();
        new AlertDialog.Builder(this)
                .setTitle("Baterai tanpa batas?")
                .setMessage("Supaya remote tidak mati sendiri saat diminimize "
                        + "atau layar HP mati, izinkan aplikasi ini berjalan "
                        + "tanpa batasan baterai. Di layar berikutnya pilih "
                        + "Izinkan.")
                .setPositiveButton("Izinkan", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        openBatterySettings();
                    }
                })
                .setNegativeButton("Nanti", null)
                .show();
    }

    /** Layar sistem "optimasi baterai" untuk aplikasi ini. */
    private void openBatterySettings() {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception e) {
            try {
                startActivity(new Intent(
                        Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception ignored) {}
        }
    }

    /** Dialog dari tombol "Jaga tetap hidup" di layar scan. Dua
        langkah yang bikin remote awet: baterai tanpa batas, dan
        (khusus Xiaomi/Redmi/POCO) Autostart supaya sistem tidak
        mematikan aplikasi saat layar mati. */
    private void showKeepAliveDialog() {
        final boolean xiaomi = isXiaomi();
        final String[] items = xiaomi
                ? new String[]{"Baterai tanpa batas",
                        "Autostart (Xiaomi/POCO)", "Tutup"}
                : new String[]{"Baterai tanpa batas", "Tutup"};
        new AlertDialog.Builder(this)
                .setTitle("Jaga remote tetap hidup")
                .setItems(items, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        String item = items[which];
                        if (item.startsWith("Baterai")) {
                            openBatterySettings();
                        } else if (item.startsWith("Autostart")) {
                            openAutostartSettings();
                        }
                    }
                })
                .show();
    }

    /** HP Xiaomi/Redmi/POCO? Merek ini yang punya layar Autostart
        sendiri dan paling agresif membunuh aplikasi latar belakang. */
    private static boolean isXiaomi() {
        String m = Build.MANUFACTURER;
        if (m == null) return false;
        m = m.toLowerCase();
        return m.contains("xiaomi") || m.contains("redmi") || m.contains("poco");
    }

    /** Layar Autostart MIUI. Kalau komponennya tidak ada (ROM lain /
        MIUI versi lain), jatuh ke detail aplikasi di Pengaturan. */
    private void openAutostartSettings() {
        try {
            Intent i = new Intent();
            i.setComponent(new ComponentName("com.miui.securitycenter",
                    "com.miui.permcenter.autostart.AutoStartManagementActivity"));
            startActivity(i);
            return;
        } catch (Exception ignored) {}
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception ignored) {}
    }

    /* ---------- Mic HP (v1.3.0) ---------- */

    /** Dipanggil dari halaman web saat user menekan tombol mic ON/OFF. */
    private void setMic(boolean on) {
        if (!on) {
            stopMicStream();
            return;
        }
        if (tvIp == null || pairCode == null) {
            jsMicState("error");
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            startMicStream();
        } else {
            pendingMic = true;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
    }

    /* v1.3.1: SELALU buat MicStreamer baru dengan tvIp/pairCode saat
       ini. Streamer lama menyimpan kode pairing dari QR pertama;
       setelah scan ulang (kode berotasi) kode itu sudah mati dan
       mic tidak akan pernah bisa ON lagi sampai aplikasi di-restart
       (bug v1.3.0). MicStreamer.start() sendiri sudah idempotent. */
    private void startMicStream() {
        stopMicStream();
        micStreamer = new MicStreamer(tvIp, tvWsPort, pairCode, new MicStreamer.Listener() {
            @Override
            public void onMicState(final String state) {
                jsMicState(state);
            }
        });
        micStreamer.start();
    }

    private void stopMicStream() {
        if (micStreamer != null) micStreamer.stop();
    }

    /** Teruskan status mic ke halaman web (tombol + pesan). */
    private void jsMicState(final String state) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                try {
                    webView.evaluateJavascript(
                            "window.__micState && window.__micState('" + state + "')", null);
                } catch (Exception ignored) {}
            }
        });
    }

    /** Dipanggil dari halaman web saat user menekan "Scan Ulang QR TV". */

    /* v1.4.12 (bridge): versi terakhir dari versi 1. Popup migrasi ke
       versi 2 (B.O.K) yang tanda tangannya berganti, jadi tidak bisa
       menimpa aplikasi ini langsung. */
    private void showMigrationDialog() {
        new AlertDialog.Builder(this)
            .setTitle("Versi 1 berakhir")
            .setMessage("Ini adalah versi terakhir dari versi 1. Untuk dapat menikmati update ke versi berikutnya, harap hapus APK ini dan unduh versi terbaru di link ini:\n\nkaraoke.khaliefk.web.id\n\nVersi terbaru tetap gratis.")
            .setPositiveButton("Buka link", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://karaoke.khaliefk.web.id"))); } catch (Exception ignored) {}
                }
            })
            .setNeutralButton("Hapus aplikasi ini", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) {
                    try { startActivity(new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
                }
            })
            .setNegativeButton("Nanti saja", null)
            .show();
    }

    /* Dipakai halaman web (popup migrasi) buat membuka link di browser. */
    void openExternalUrl(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
    }

    private class JsBridge {
        @JavascriptInterface
        public void rescan() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    startScan();
                }
            });
        }

        /** Mic HP on/off (v1.3.0). Berjalan di thread binder, jadi
            dilempar ke UI thread dulu. */
        @JavascriptInterface
        public void setMicOn(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    setMic(on);
                }
            });
        }

        /** Dipanggil dari halaman web saat user menekan "Keluar". */
        @JavascriptInterface
        public void openExternal(final String url) {
            runOnUiThread(new Runnable() {
                @Override public void run() { openExternalUrl(url); }
            });
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    finish();
                }
            });
        }

        /** Versi terinstall, dipakai halaman web untuk bandingkan dengan version.json. */
        @JavascriptInterface
        public int getVersionCode() {
            return getAppVersionCode();
        }

        @JavascriptInterface
        public String getVersionName() {
            return getAppVersionName();
        }

        /** v1.3.8: tema tampilan (system/dark/light) untuk halaman web,
            dibaca dari SharedPreferences supaya sama dengan layar
            pilihan native. */
        @JavascriptInterface
        public String getTheme() {
            return ThemeHelper.getTheme(MainActivity.this);
        }

        /** v1.3.8: simpan pilihan tema dari halaman web. Layar pilihan
            native membacanya lagi tiap kali tampil. */
        @JavascriptInterface
        public void setTheme(final String mode) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    ThemeHelper.setTheme(MainActivity.this, mode);
                }
            });
        }

        /** Boleh install dari sumber tak dikenal? (Android 8+: toggle di Pengaturan) */
        @JavascriptInterface
        public boolean canInstallUnknown() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                return getPackageManager().canRequestPackageInstalls();
            }
            return true;
        }

        /** Buka halaman Pengaturan "install dari sumber tak dikenal" untuk aplikasi ini. */
        @JavascriptInterface
        public void openInstallSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName()));
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                    }
                }
            });
        }

        /** Download APK update lalu buka installer sistem ("Pasang"). */
        @JavascriptInterface
        public void startUpdate(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            && !getPackageManager().canRequestPackageInstalls()) {
                        openInstallSettings();
                        return;
                    }
                    startUpdateDownload(url);
                }
            });
        }

        /** Progress download update untuk halaman web, format JSON:
            {"state":"idle|downloading|done|failed","downloaded":0,"total":0} */
        @JavascriptInterface
        public String getUpdateProgress() {
            String s = "idle";
            long downloaded = 0;
            long total = 0;
            if (updateDownloadId >= 0) {
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    DownloadManager.Query q = new DownloadManager.Query();
                    q.setFilterById(updateDownloadId);
                    android.database.Cursor c = null;
                    try {
                        c = dm.query(q);
                        if (c != null && c.moveToFirst()) {
                            int status = c.getInt(c.getColumnIndex(DownloadManager.COLUMN_STATUS));
                            downloaded = c.getLong(c.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                            total = c.getLong(c.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                            if (status == DownloadManager.STATUS_SUCCESSFUL) s = "done";
                            else if (status == DownloadManager.STATUS_FAILED) s = "failed";
                            else s = "downloading";
                        }
                    } catch (Exception e) {
                    } finally {
                        if (c != null) c.close();
                    }
                }
            }
            return "{\"state\":\"" + s + "\",\"downloaded\":" + downloaded + ",\"total\":" + total + "}";
        }

        /** Buka installer untuk APK update yang sudah selesai di-download.
            force=false dipakai jalur otomatis (sekali per download);
            force=true dipakai tombol Pasang (boleh coba lagi). */
        @JavascriptInterface
        public boolean installUpdate(boolean force) {
            return launchInstallForDownload(updateDownloadId, force);
        }
    }

    /** Status download update, atau -1 kalau tidak ada catatannya. */
    private int queryDownloadStatus(long id) {
        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null || id < 0) return -1;
        DownloadManager.Query q = new DownloadManager.Query();
        q.setFilterById(id);
        android.database.Cursor c = null;
        try {
            c = dm.query(q);
            if (c != null && c.moveToFirst()) {
                return c.getInt(c.getColumnIndex(DownloadManager.COLUMN_STATUS));
            }
        } catch (Exception e) {
        } finally {
            if (c != null) c.close();
        }
        return -1;
    }

    /** Buka installer sistem untuk APK update yang sudah selesai di-download.
        Mengembalikan true kalau intent installer berhasil dilempar. Kalau
        gagal (misal URI tidak ketemu atau tidak ada activity yang menangani),
        mengembalikan false supaya halaman web bisa menampilkan tombol Pasang
        dan user tidak dibiarkan menunggu tanpa kabar. */
    private boolean launchInstallForDownload(long id, boolean force) {
        if (id < 0) return false;
        if (!force && id == installLaunchedId) return true;
        if (queryDownloadStatus(id) != DownloadManager.STATUS_SUCCESSFUL) return false;
        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return false;
        Uri uri = dm.getUriForDownloadedFile(id);
        if (uri == null) return false;
        try {
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(install);
            installLaunchedId = id;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Teruskan status update ke halaman web (dialog progress). */
    private void notifyJsUpdateState(final String state) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                try {
                    webView.evaluateJavascript(
                            "window.__updateState && window.__updateState('" + state + "')", null);
                } catch (Exception ignored) {}
            }
        });
    }

    private int getAppVersionCode() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return (int) getPackageManager().getPackageInfo(getPackageName(),
                        PackageManager.PackageInfoFlags.of(0)).getLongVersionCode();
            }
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private String getAppVersionName() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return getPackageManager().getPackageInfo(getPackageName(),
                        PackageManager.PackageInfoFlags.of(0)).versionName;
            }
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    private void startUpdateDownload(String url) {
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle("Karaoke update");
            req.setDescription("Mengunduh update...");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "karaoke-update.apk");
            req.setMimeType("application/vnd.android.package-archive");
            req.setAllowedOverRoaming(false);
            installLaunchedId = -1;
            updateDownloadId = dm.enqueue(req);
        } catch (Exception e) {
            // gagal mulai download: user bisa coba lagi dari tombol Update
        }
    }
}
