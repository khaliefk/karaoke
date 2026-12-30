package com.khalief.karaoke.tv;

import fi.iki.elonen.NanoHTTPD;
import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.util.Collection;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Server karaoke di TV: HTTP port 8080 (UI web + QR + info) dan
 * WebSocket port 8081 (relay perintah HP ke halaman TV dan sebaliknya).
 * Kode ini sengaja bebas dari API Android supaya bisa diuji di JVM biasa.
 */
public class KaraokeServer {

    public interface AssetProvider {
        InputStream open(String path) throws IOException;
    }

    public interface QrProvider {
        byte[] getQrPng() throws Exception;
    }

    /** Mic HP (v1.3.0): suara mentah dari HP diteruskan ke sisi native TV
        untuk diputar via AudioTrack. Server tetap bebas API Android. */
    public interface MicListener {
        void onMicAudio(byte[] data, int length);
        void onMicState(boolean on);
        /** Volume mic 0.0-1.0, berlaku langsung walau mic sedang ON. */
        void onMicVolume(float volume);
    }

    private volatile MicListener micListener;

    public void setMicListener(MicListener l) { micListener = l; }

    public static final int HTTP_PORT = 8080;
    public static final int WS_PORT = 8081;

    /** v1.3.9: pasangan port (HTTP, WS) yang dicoba berurutan. Kalau 8080/8081
        dipakai aplikasi lain di TV, server pindah ke pasangan berikut supaya
        QR tetap muncul, bukan mati diam-diam. */
    public static final int[][] PORT_PAIRS = {{8080, 8081}, {8082, 8083}, {18080, 18081}, {8888, 8889}};

    /* Rotasi kode pairing: selagi tidak ada HP terhubung, kode diganti
       berkala supaya tiap sesi dapat QR baru (minta user 6 Nov 2026).
       Default 30 detik, bisa di-override buat tes:
       -Dkaraoke.code.rotationMs=3000 */
    public static final long CODE_ROTATION_MS = rotationMs();
    public static final long CODE_GRACE_MS = 60000;

    private static long rotationMs() {
        try {
            return Long.parseLong(System.getProperty("karaoke.code.rotationMs", "30000"));
        } catch (Exception e) {
            return 30000;
        }
    }

    public static String newCode() {
        return String.format("%06d", 100000 + new java.security.SecureRandom().nextInt(900000));
    }

    private final String ip;
    private volatile String code;
    private volatile String prevCode;
    private volatile long prevCodeUntil;
    private volatile long codeChangedAt;
    private final java.util.concurrent.atomic.AtomicInteger phoneCount =
            new java.util.concurrent.atomic.AtomicInteger(0);
    private final java.util.concurrent.ScheduledExecutorService rotator;
    private final AssetProvider assets;
    private final QrProvider qr;
    private KaraokeHttpServer http;
    private KaraokeWsServer ws;
    private int httpPort = -1;
    private int wsPort = -1;

    public KaraokeServer(String ip, String code, AssetProvider assets, QrProvider qr) {
        this.ip = ip;
        this.code = code;
        this.assets = assets;
        this.qr = qr;
        this.codeChangedAt = System.currentTimeMillis();
        java.util.concurrent.ThreadFactory daemon = new java.util.concurrent.ThreadFactory() {
            @Override
            public Thread newThread(Runnable r) {
                Thread t = new Thread(r, "karaoke-code-rotation");
                t.setDaemon(true);
                return t;
            }
        };
        this.rotator = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(daemon);
        this.rotator.scheduleAtFixedRate(new Runnable() {
            @Override
            public void run() { rotationTick(); }
        }, 1, 1, java.util.concurrent.TimeUnit.SECONDS);
    }

    /** Coba tiap pasangan port sampai satu berhasil. Mengembalikan port HTTP
        yang dipakai. Kalau semua gagal, lempar IOException terakhir. */
    public int start() throws IOException {
        IOException last = null;
        for (int[] pair : PORT_PAIRS) {
            int hp = pair[0];
            int wp = pair[1];
            if (!portFree(hp) || !portFree(wp)) continue;
            KaraokeHttpServer h = new KaraokeHttpServer(hp, assets, qr, this);
            KaraokeWsServer w = new KaraokeWsServer(new InetSocketAddress(wp), this);
            try {
                h.start();
            } catch (IOException e) {
                last = e;
                try { h.stop(); } catch (Exception ignored) {}
                continue;
            }
            w.start();
            if (!w.waitStarted(2000)) {
                last = w.startError != null
                        ? new IOException(w.startError.getMessage())
                        : new IOException("websocket tidak bisa jalan di port " + wp);
                try { h.stop(); } catch (Exception ignored) {}
                try { w.stop(100); } catch (Exception ignored) {}
                continue;
            }
            http = h;
            ws = w;
            httpPort = hp;
            wsPort = wp;
            return httpPort;
        }
        if (last != null) throw last;
        throw new IOException("semua port dicoba sudah dipakai");
    }

    public int getHttpPort() { return httpPort; }
    public int getWsPort() { return wsPort; }

    /** Cek cepat apakah port TCP bebas (bind lalu lepas). */
    private static boolean portFree(int port) {
        ServerSocket s = null;
        try {
            s = new ServerSocket(port);
            return true;
        } catch (IOException e) {
            return false;
        } finally {
            if (s != null) {
                try { s.close(); } catch (IOException ignored) {}
            }
        }
    }

    public void stop() {
        try { rotator.shutdownNow(); } catch (Exception ignored) {}
        try { if (http != null) http.stop(); } catch (Exception ignored) {}
        try { if (ws != null) ws.stop(1000); } catch (Exception ignored) {}
    }

    public String getCode() { return code; }
    public String getIp() { return ip; }

    public boolean isPhoneConnected() { return phoneCount.get() > 0; }

    /** Sisa detik sampai kode diganti; -1 kalau rotasi dijeda (HP terhubung). */
    public int getCodeExpiresIn() {
        if (phoneCount.get() > 0) return -1;
        long left = CODE_ROTATION_MS - (System.currentTimeMillis() - codeChangedAt);
        return (int) Math.max(0, left / 1000);
    }

    /** Kode yang diterima saat auth: kode aktif, atau kode lama yang masih
        dalam masa tenggang (HP yang scan tepat sebelum rotasi tetap bisa masuk). */
    public boolean checkCode(String got) {
        if (got == null) return false;
        if (got.equals(code)) return true;
        return prevCode != null && got.equals(prevCode)
                && System.currentTimeMillis() < prevCodeUntil;
    }

    /** Ganti kode sekarang (dipanggil timer saat idle, dan langsung saat
        HP terakhir putus supaya QR baru langsung tersedia). */
    /* Batas percobaan auth per alamat IP: 5x gagal berturut-turut
       mengunci IP itu 60 detik. Tanpa ini perangkat iseng di WiFi yang
       sama bisa menebak kode 6 digit tanpa henti. */
    private static final int AUTH_MAX_FAILS = 5;
    private static final long AUTH_BLOCK_MS = 60000;
    private static final long AUTH_MIN_GAP_MS = 400;
    private final ConcurrentHashMap<String, long[]> authFails = new ConcurrentHashMap<>();

    /** true kalau IP ini sedang dikunci atau mencoba terlalu cepat. */
    synchronized boolean authBlocked(String ip) {
        long[] st = authFails.get(ip);
        if (st == null) return false;
        long now = System.currentTimeMillis();
        if (now < st[1]) return true;
        return now - st[2] < AUTH_MIN_GAP_MS;
    }

    synchronized void authFailed(String ip) {
        long now = System.currentTimeMillis();
        long[] st = authFails.get(ip);
        if (st == null) {
            st = new long[3];
            authFails.put(ip, st);
        }
        st[0]++;
        st[2] = now;
        if (st[0] >= AUTH_MAX_FAILS) {
            st[0] = 0;
            st[1] = now + AUTH_BLOCK_MS;
        }
    }

    synchronized void authSucceeded(String ip) {
        authFails.remove(ip);
    }

    /* Batas laju proxy pencarian: 30 permintaan per menit per IP. */
    private static final int SEARCH_MAX_PER_MIN = 30;
    private final ConcurrentHashMap<String, java.util.ArrayDeque<Long>> searchHits =
            new ConcurrentHashMap<>();

    synchronized boolean searchAllowed(String ip) {
        long now = System.currentTimeMillis();
        java.util.ArrayDeque<Long> dq = searchHits.get(ip);
        if (dq == null) {
            dq = new java.util.ArrayDeque<>();
            searchHits.put(ip, dq);
        }
        while (!dq.isEmpty() && now - dq.peekFirst() > 60000) dq.pollFirst();
        if (dq.size() >= SEARCH_MAX_PER_MIN) return false;
        dq.addLast(now);
        return true;
    }

    public synchronized void rotateCodeNow() {
        prevCode = code;
        prevCodeUntil = System.currentTimeMillis() + CODE_GRACE_MS;
        code = newCode();
        codeChangedAt = System.currentTimeMillis();
    }

    private void rotationTick() {
        try {
            if (phoneCount.get() == 0
                    && System.currentTimeMillis() - codeChangedAt >= CODE_ROTATION_MS) {
                rotateCodeNow();
            }
        } catch (Exception ignored) {}
    }

    void phoneConnected() {
        phoneCount.incrementAndGet();
    }

    void phoneDisconnected() {
        if (phoneCount.decrementAndGet() <= 0) {
            phoneCount.set(0);
            /* HP terakhir putus: sesi selesai, QR baru langsung,
               dan TV balik ke menu awal */
            rotateCodeNow();
            ws.sendToTv("{\"type\":\"peer_left\"}");
        }
    }

    public String controllerUrl() {
        int p = httpPort > 0 ? httpPort : HTTP_PORT;
        return "http://" + ip + ":" + p + "/?mode=phone&code=" + code;
    }

    /** Info buat halaman web dan aplikasi remote. Kode pairing dan IP
        hanya disertakan untuk pemanggil dari TV itu sendiri (loopback):
        kode itu rahasia yang hanya boleh terlihat di layar TV. Klien di
        jaringan lokal cuma menerima port WS dan status koneksi. */
    public String infoJson(boolean includeCode) {
        int wp = wsPort > 0 ? wsPort : WS_PORT;
        StringBuilder b = new StringBuilder("{");
        if (includeCode) {
            b.append("\"code\":\"").append(code).append("\",\"ip\":\"").append(ip).append("\",");
        }
        b.append("\"wsPort\":").append(wp)
                .append(",\"phoneConnected\":").append(isPhoneConnected())
                .append(",\"codeExpiresIn\":").append(getCodeExpiresIn()).append("}");
        return b.toString();
    }

    static boolean isLoopback(String ip) {
        return ip != null && (ip.equals("127.0.0.1") || ip.equals("::1")
                || ip.startsWith("127.") || ip.equals("0:0:0:0:0:0:0:1"));
    }

    /** Host tujuan boleh HTTP polos hanya kalau alamat lokal/privat.
        Ke internet wajib HTTPS. */
    static boolean cleartextAllowed(String host) {
        if (host == null) return false;
        if (isLoopback(host) || host.equals("localhost")) return true;
        if (host.startsWith("192.168.") || host.startsWith("10.")) return true;
        if (host.startsWith("172.")) {
            String[] p = host.split("\\.");
            if (p.length == 4) {
                try {
                    int second = Integer.parseInt(p[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {}
            }
        }
        return false;
    }

    /* ---------- HTTP ---------- */

    static class KaraokeHttpServer extends NanoHTTPD {
        private final AssetProvider assets;
        private final QrProvider qr;
        private final KaraokeServer parent;

        KaraokeHttpServer(int port, AssetProvider assets, QrProvider qr, KaraokeServer parent) {
            super(port);
            this.assets = assets;
            this.qr = qr;
            this.parent = parent;
        }

        @Override
        public Response serve(IHTTPSession session) {
            String uri = session.getUri();
            if (uri.equals("/") || uri.equals("/index.html")) {
                return serveAsset("index.html", "text/html");
            }
            if (uri.equals("/app.js")) {
                return serveAsset("app.js", "text/javascript");
            }
            if (uri.equals("/style.css")) {
                return serveAsset("style.css", "text/css");
            }
            if (uri.equals("/qr.png")) {
                /* QR berisi alamat + kode pairing: hanya untuk layar TV
                   sendiri, bukan untuk perangkat lain di WiFi. */
                if (!isLoopback(session.getRemoteIpAddress())) {
                    return newFixedLengthResponse(Response.Status.FORBIDDEN,
                            "text/plain", "forbidden");
                }
                try {
                    byte[] png = qr.getQrPng();
                    return newFixedLengthResponse(Response.Status.OK, "image/png",
                            new ByteArrayInputStream(png), png.length);
                } catch (Exception e) {
                    return newFixedLengthResponse(Response.Status.INTERNAL_ERROR,
                            "text/plain", "qr error: " + e.getMessage());
                }
            }
            if (uri.equals("/qris-donasi.jpg")) {
                return serveAsset("qris-donasi.jpg", "image/jpeg");
            }
            if (uri.equals("/api/info")) {
                return newFixedLengthResponse(Response.Status.OK,
                        "application/json",
                        parent.infoJson(isLoopback(session.getRemoteIpAddress())));
            }
            if (uri.equals("/api/lyric-captions") || uri.equals("/api/lyric-kugou")
                    || uri.equals("/api/lyric-align")) {
                if (!parent.searchAllowed(session.getRemoteIpAddress())) {
                    return newFixedLengthResponse(Response.Status.TOO_MANY_REQUESTS,
                            "application/json", "{}");
                }
                if (uri.equals("/api/lyric-captions")) return lyricCaptionsProxy(session);
                if (uri.equals("/api/lyric-kugou")) return lyricKugouProxy(session);
                return lyricAlignProxy(session);
            }
            if (uri.equals("/api/search")) {
                if (!parent.searchAllowed(session.getRemoteIpAddress())) {
                    return newFixedLengthResponse(Response.Status.TOO_MANY_REQUESTS,
                            "application/json", "[]");
                }
                return searchProxy(session);
            }
            return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "not found");
        }

        /* Proxy pencarian: HP cuma manggil server TV (same-origin, bebas CORS),
           server TV yang fetch ke instance Invidious. Instance publik sering
           mati / matikan API-nya, jadi dicoba berantai dan jawabannya divalidasi
           (harus JSON array berisi videoId, bukan halaman HTML error).
           Daftar host bisa di-override buat tes lokal:
           -Dkaraoke.search.hosts=http://127.0.0.1:18080,https://... */
        private static final String[] SEARCH_HOSTS = searchHosts();

        private static String[] searchHosts() {
            String prop = System.getProperty("karaoke.search.hosts");
            if (prop != null && !prop.trim().isEmpty()) {
                return prop.trim().split("\\s*,\\s*");
            }
            return new String[] {
                "https://yt.chocolatemoo53.com",
                "https://invidious.materialio.us"
            };
        }


        /* ---------- Proxy lirik (v2.2.3) ----------
           Caption YouTube lewat instance Invidious yang sama dengan
           pencarian, KuGou langsung (CORS-nya tertutup buat browser,
           makanya lewat server TV). Semua masukan divalidasi, ukuran
           jawaban dibatasi, hanya HTTPS ke host yang ditulis di sini. */

        private String param(IHTTPSession session, String name) {
            try {
                java.util.List<String> vals = session.getParameters().get(name);
                if (vals != null && !vals.isEmpty()) return vals.get(0);
            } catch (Exception ignored) {}
            return null;
        }

        private String fetchText(String urlStr, int maxBytes) {
            return fetchText(urlStr, maxBytes, 8000);
        }

        private String fetchText(String urlStr, int maxBytes, int readTimeoutMs) {
            java.net.HttpURLConnection conn = null;
            try {
                java.net.URL url = new java.net.URL(urlStr);
                if ("http".equals(url.getProtocol()) && !cleartextAllowed(url.getHost())) {
                    return null;
                }
                conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(readTimeoutMs);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 KaraokeRemote/1.0");
                if (conn.getResponseCode() != 200) return null;
                java.io.InputStream in = conn.getInputStream();
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > maxBytes) return null;
                    out.write(buf, 0, n);
                }
                return out.toString("UTF-8");
            } catch (Exception e) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private static String jsonEsc(String t) {
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < t.length(); i++) {
                char c = t.charAt(i);
                if (c == '"') b.append("\\\"");
                else if (c == '\\') b.append("\\\\");
                else if (c == '\n') b.append("\\n");
                else if (c == '\r') b.append("\\r");
                else if (c == '\t') b.append("\\t");
                else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                else b.append(c);
            }
            return b.toString();
        }

        /* Sinkron otomatis: layanan alignment di Altare. Server
           menahan respons sampai 60 detik, lewat itu membalas
           pending dan klien polling lagi (proses lagu baru bisa
           menit-menitan). Hasil tersimpan per videoId di server,
           lagu yang sama berikutnya instan. */
        private Response lyricAlignProxy(IHTTPSession session) {
            String v = param(session, "v");
            String q = param(session, "q");
            String durS = param(session, "dur");
            long dur = 0;
            try { dur = Long.parseLong(durS); } catch (Exception ignored) {}
            if (v == null || !v.matches("[A-Za-z0-9_-]{6,20}")
                    || q == null || q.trim().isEmpty() || q.length() > 120
                    || dur < 30 || dur > 900) {
                return newFixedLengthResponse(Response.Status.BAD_REQUEST,
                        "application/json", "{}");
            }
            try {
                String url = "https://drive.khaliefk.web.id/karaoke-align/align?v="
                        + v + "&q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8")
                        + "&dur=" + dur;
                String body = fetchText(url, 512 * 1024, 90000);
                if (body == null || (body.indexOf("\"lines\"") < 0
                        && body.indexOf("\"pending\"") < 0
                        && body.indexOf("\"superseded\"") < 0)) {
                    return newFixedLengthResponse(Response.Status.NOT_FOUND,
                            "application/json", "{}");
                }
                return newFixedLengthResponse(Response.Status.OK,
                        "application/json", body);
            } catch (Exception e) {
                return newFixedLengthResponse(Response.Status.NOT_FOUND,
                        "application/json", "{}");
            }
        }

        /* kind=manual: caption buatan manusia saja. kind=auto: caption
           otomatis saja. Bahasa diutamakan en lalu id (caption terjemahan tidak bisa dinyanyikan). */
        private Response lyricCaptionsProxy(IHTTPSession session) {
            String v = param(session, "v");
            String kind = param(session, "kind");
            if (v == null || !v.matches("[A-Za-z0-9_-]{6,20}")
                    || !("manual".equals(kind) || "auto".equals(kind))) {
                return newFixedLengthResponse(Response.Status.BAD_REQUEST,
                        "application/json", "{}");
            }
            boolean wantAuto = "auto".equals(kind);
            for (String host : SEARCH_HOSTS) {
                String list = fetchText(host + "/api/v1/captions/" + v, 256 * 1024);
                if (list == null || list.indexOf("\"captions\"") < 0) continue;
                String[] langs = {"en", "id"};
                for (String lang : langs) {
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                        "\\{\\s*\"label\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*\"languageCode\"\\s*:\\s*\""
                        + lang + "(?:-[A-Za-z]+)?\"\\s*,\\s*\"url\"\\s*:\\s*\"([^\"]+)\"")
                        .matcher(list);
                    while (m.find()) {
                        String label = m.group(1);
                        boolean isAuto = label.toLowerCase().contains("auto-generated");
                        if (isAuto != wantAuto) continue;
                        String path = m.group(2).replace("\\/", "/");
                        if (!path.startsWith("/api/v1/captions/")) continue;
                        String vtt = fetchText(host + path, 512 * 1024);
                        if (vtt == null || !vtt.contains("-->")) continue;
                        String body = "{\"label\":\"" + jsonEsc(label)
                                + "\",\"auto\":" + isAuto
                                + ",\"vtt\":\"" + jsonEsc(vtt) + "\"}";
                        return newFixedLengthResponse(Response.Status.OK,
                                "application/json", body);
                    }
                }
                /* Bahasa lain apa pun, asal jenisnya cocok. */
                java.util.regex.Matcher m2 = java.util.regex.Pattern.compile(
                    "\\{\\s*\"label\"\\s*:\\s*\"([^\"]+)\"[^}]*\"url\"\\s*:\\s*\"([^\"]+)\"")
                    .matcher(list);
                while (m2.find()) {
                    String label = m2.group(1);
                    boolean isAuto = label.toLowerCase().contains("auto-generated");
                    if (isAuto != wantAuto) continue;
                    String path = m2.group(2).replace("\\/", "/");
                    if (!path.startsWith("/api/v1/captions/")) continue;
                    String vtt = fetchText(host + path, 512 * 1024);
                    if (vtt == null || !vtt.contains("-->")) continue;
                    String body = "{\"label\":\"" + jsonEsc(label)
                            + "\",\"auto\":" + isAuto
                            + ",\"vtt\":\"" + jsonEsc(vtt) + "\"}";
                    return newFixedLengthResponse(Response.Status.OK,
                            "application/json", body);
                }
            }
            return newFixedLengthResponse(Response.Status.NOT_FOUND,
                    "application/json", "{}");
        }

        private Response lyricKugouProxy(IHTTPSession session) {
            String q = param(session, "q");
            String durS = param(session, "dur");
            if (q == null || q.trim().isEmpty() || q.length() > 120) {
                return newFixedLengthResponse(Response.Status.BAD_REQUEST,
                        "text/plain", "");
            }
            long durMs = 0;
            try { durMs = Long.parseLong(durS) * 1000L; } catch (Exception ignored) {}
            try {
                String kw = java.net.URLEncoder.encode(q.trim(), "UTF-8");
                String search = fetchText("https://lyrics.kugou.com/search?ver=1&man=yes"
                        + "&client=mobi&keyword=" + kw + "&duration=" + durMs, 512 * 1024);
                if (search == null) throw new Exception("search");
                java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                    "\"id\"\\s*:\\s*\"?(\\d+)\"?,\\s*\"product_from\"[^}]*?\"accesskey\"\\s*:\\s*\"([A-Za-z0-9]+)\"")
                    .matcher(search);
                if (!m.find()) throw new Exception("no candidate");
                String dl = fetchText("https://lyrics.kugou.com/download?ver=1&client=pc"
                        + "&id=" + m.group(1) + "&accesskey=" + m.group(2)
                        + "&fmt=lrc&charset=utf8", 512 * 1024);
                if (dl == null) throw new Exception("download");
                String lrc = dl;
                java.util.regex.Matcher cm = java.util.regex.Pattern.compile(
                    "\"content\"\\s*:\\s*\"([A-Za-z0-9+/=\\r\\n]+)\"").matcher(dl);
                if (cm.find()) {
                    byte[] raw = base64Decode(cm.group(1));
                    if (raw != null) lrc = new String(raw, "UTF-8");
                }
                if (!lrc.contains("[")) throw new Exception("not lrc");
                return newFixedLengthResponse(Response.Status.OK, "text/plain", lrc);
            } catch (Exception e) {
                return newFixedLengthResponse(Response.Status.NOT_FOUND,
                        "text/plain", "");
            }
        }

        private static byte[] base64Decode(String s) {
            String alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            int acc = 0, bits = 0;
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '=') break;
                int v = alpha.indexOf(c);
                if (v < 0) continue;
                acc = (acc << 6) | v;
                bits += 6;
                if (bits >= 8) {
                    bits -= 8;
                    out.write((acc >> bits) & 0xff);
                }
            }
            return out.toByteArray();
        }

        private Response searchProxy(IHTTPSession session) {
            String q = null;
            try {
                java.util.List<String> vals = session.getParameters().get("q");
                if (vals != null && !vals.isEmpty()) q = vals.get(0);
            } catch (Exception ignored) {}
            if (q == null || q.trim().isEmpty()) {
                return newFixedLengthResponse(Response.Status.OK,
                        "application/json", "[]");
            }
            String query;
            try {
                query = java.net.URLEncoder.encode(q.trim(), "UTF-8");
            } catch (Exception e) {
                return newFixedLengthResponse(Response.Status.OK,
                        "application/json", "[]");
            }
            for (String host : SEARCH_HOSTS) {
                String body = fetchJson(host + "/api/v1/search?q=" + query + "&type=video");
                if (body != null) {
                    return newFixedLengthResponse(Response.Status.OK,
                            "application/json", body);
                }
            }
            return newFixedLengthResponse(Response.Status.OK,
                    "application/json", "[]");
        }

        private String fetchJson(String urlStr) {
            java.net.HttpURLConnection conn = null;
            try {
                java.net.URL url = new java.net.URL(urlStr);
                if ("http".equals(url.getProtocol()) && !cleartextAllowed(url.getHost())) {
                    return null;
                }
                conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(5000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", "KaraokeRemote/1.0");
                conn.setRequestProperty("Accept", "application/json");
                if (conn.getResponseCode() != 200) return null;
                java.io.InputStream in = conn.getInputStream();
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > 2 * 1024 * 1024) return null;
                    out.write(buf, 0, n);
                }
                String body = out.toString("UTF-8").trim();
                if (!body.startsWith("[")) return null;
                if (body.indexOf("\"videoId\"") < 0) return null;
                return body;
            } catch (Exception e) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private Response serveAsset(String name, String mime) {
            try {
                InputStream in = assets.open(name);
                Response r = newChunkedResponse(Response.Status.OK, mime, in);
                /* v1.4.2: jangan biarkan WebView menyimpan file web lama.
                   Sesudah TV update, halaman baru harus dapat file baru,
                   bukan cache dari server lama. */
                r.addHeader("Cache-Control", "no-store");
                return r;
            } catch (IOException e) {
                return newFixedLengthResponse(Response.Status.NOT_FOUND,
                        "text/plain", "missing asset: " + name);
            }
        }
    }

    /* ---------- WebSocket relay ---------- */

    static class KaraokeWsServer extends WebSocketServer {
        private final KaraokeServer parent;
        private final Set<WebSocket> authed =
                Collections.newSetFromMap(new ConcurrentHashMap<WebSocket, Boolean>());
        private final Map<WebSocket, String> roles = new ConcurrentHashMap<>();
        /* v1.3.9: penanda hasil start. Java-WebSocket tidak melempar saat
           bind gagal, melainkan memanggil onError tanpa koneksi. start()
           di luar memakai dua flag ini untuk tahu apakah server WS
           benar-benar listen. */
        volatile boolean startedOk = false;
        volatile Exception startError = null;

        /** Tunggu sampai onStart terpanggil (server WS benar-benar listen),
            atau sampai onError tanpa koneksi (gagal bind). */
        boolean waitStarted(long timeoutMs) {
            long end = System.currentTimeMillis() + timeoutMs;
            while (System.currentTimeMillis() < end) {
                if (startedOk) return true;
                if (startError != null) return false;
                try { Thread.sleep(50); } catch (InterruptedException e) { return false; }
            }
            return startedOk;
        }
        /* Koneksi mic native HP (auth dengan "mic":true): ditandai supaya
           saat koneksi ini putus, TV tahu mic berhenti walau UI HP masih
           terhubung. */
        private final Set<WebSocket> micConns =
                Collections.newSetFromMap(new ConcurrentHashMap<WebSocket, Boolean>());

        KaraokeWsServer(InetSocketAddress addr, KaraokeServer parent) {
            super(addr);
            this.parent = parent;
        }

        /** Kirim pesan ke semua halaman TV yang sudah auth. */
        void sendToTv(String message) {
            for (WebSocket c : getConnections()) {
                if (authed.contains(c) && "tv".equals(roles.get(c)) && c.isOpen()) {
                    try { c.send(message); } catch (Exception ignored) {}
                }
            }
        }

        private static String remoteIp(WebSocket conn) {
            try {
                java.net.InetSocketAddress a = conn.getRemoteSocketAddress();
                if (a != null && a.getAddress() != null) return a.getAddress().getHostAddress();
            } catch (Exception ignored) {}
            return "";
        }

        @Override
        public void onOpen(WebSocket conn, ClientHandshake handshake) {
            // klien wajib kirim {type:"auth", ...} dulu, kalau tidak pesannya dibuang
        }

        @Override
        public void onClose(WebSocket conn, int code, String reason, boolean remote) {
            String role = roles.get(conn);
            authed.remove(conn);
            roles.remove(conn);
            /* Koneksi mic putus (HP mati / stream dimatikan): matikan
               pemutaran mic di TV + hilangkan indikator di layar TV.
               v1.3.1: hanya kalau tidak ada lagi koneksi mic lain -
               kalau HP baru saja auth mic pengganti, jangan kirim
               mic-off palsu yang mematikan mic yang baru jalan. */
            if (micConns.remove(conn) && micConns.isEmpty()) {
                MicListener l = parent.micListener;
                if (l != null) {
                    try { l.onMicState(false); } catch (Exception ignored) {}
                }
                sendToTv("{\"type\":\"mic\",\"on\":false}");
            }
            if ("phone".equals(role)) {
                parent.phoneDisconnected();
            }
        }

        @Override
        public void onMessage(WebSocket conn, String message) {
            if (!authed.contains(conn)) {
                String type = jsonField(message, "type");
                if (!"auth".equals(type)) {
                    conn.close(4001, "auth required");
                    return;
                }
                String role = jsonField(message, "role");
                String remoteIp = remoteIp(conn);
                if ("tv".equals(role)) {
                    /* Peran TV hanya untuk halaman TV di perangkat ini
                       sendiri. Tanpa pemeriksaan ini, perangkat lain di
                       WiFi bisa mengaku sebagai TV dan mengendalikan
                       pemutaran tanpa kode pairing. */
                    if (!isLoopback(remoteIp)) {
                        conn.close(4001, "tv role is local only");
                        return;
                    }
                    authed.add(conn);
                    roles.put(conn, "tv");
                    conn.send("{\"type\":\"hello\",\"ok\":true}");
                    return;
                }
                if ("phone".equals(role)) {
                    if (parent.authBlocked(remoteIp)) {
                        conn.close(4001, "too many attempts");
                        return;
                    }
                    String got = jsonField(message, "code");
                    if (parent.checkCode(got)) {
                        parent.authSucceeded(remoteIp);
                        authed.add(conn);
                        roles.put(conn, "phone");
                        if (Boolean.TRUE.equals(jsonBool(message, "mic"))) {
                            /* Hanya satu HP dalam satu sesi: koneksi mic
                               lama yang masih tercatat (mis. soket
                               setengah mati) dibuang supaya tidak
                               menyangkut saat HP sambung ulang mic. */
                            for (WebSocket old : new java.util.ArrayList<>(micConns)) {
                                if (old != conn && old.isOpen()) {
                                    try { old.close(4000, "mic replaced"); }
                                    catch (Exception ignored) {}
                                }
                            }
                            micConns.add(conn);
                        }
                        parent.phoneConnected();
                        conn.send("{\"type\":\"hello\",\"ok\":true}");
                    } else {
                        parent.authFailed(remoteIp);
                        conn.close(4001, "bad code");
                    }
                    return;
                }
                conn.close(4001, "bad auth");
                return;
            }
            /* Mic HP on/off: beri tahu sisi native TV (putar/berhenti
               AudioTrack) lalu teruskan ke halaman TV untuk indikator. */
            if ("mic".equals(jsonField(message, "type"))) {
                Boolean on = jsonBool(message, "on");
                if (on != null && parent.micListener != null) {
                    try { parent.micListener.onMicState(on); } catch (Exception ignored) {}
                }
            }
            /* Volume mic (0-100): beri tahu sisi native TV, diterapkan
               sebagai gain AudioTrack mic, berlaku langsung saat mic ON. */
            if ("mic_vol".equals(jsonField(message, "type"))) {
                Integer v = jsonInt(message, "value");
                if (v != null && parent.micListener != null) {
                    float vol = Math.max(0, Math.min(100, v)) / 100f;
                    try { parent.micListener.onMicVolume(vol); } catch (Exception ignored) {}
                }
            }
            // relay ke semua klien lain yang sudah auth
            Collection<WebSocket> all = getConnections();
            for (WebSocket c : all) {
                if (c != conn && authed.contains(c) && c.isOpen()) {
                    c.send(message);
                }
            }
        }

        /* Frame biner dari HP: suara mic mentah (PCM 16-bit mono 16kHz,
           10ms per frame). Diteruskan ke sisi native TV saja, TIDAK
           di-relay ke halaman web (halaman cuma butuh indikator on/off). */
        @Override
        public void onMessage(WebSocket conn, ByteBuffer bytes) {
            if (!authed.contains(conn)) return;
            if (!"phone".equals(roles.get(conn))) return;
            if (!micConns.contains(conn)) return; // hanya koneksi mic
            MicListener l = parent.micListener;
            if (l == null) return;
            byte[] data = new byte[bytes.remaining()];
            bytes.get(data);
            try { l.onMicAudio(data, data.length); } catch (Exception ignored) {}
        }

        @Override
        public void onError(WebSocket conn, Exception ex) {
            // v1.3.9: error tanpa koneksi = gagal start (mis. port sudah
            // dipakai). Simpan supaya start() di luar bisa pindah port.
            if (conn == null) {
                startError = ex;
                return;
            }
            // koneksi bermasalah: bersihkan dari daftar. v1.3.1: kalau
            // yang rusak itu koneksi mic, beri tahu TV seperti onClose
            // (dulu cuma dihapus diam-diam, mic bisa nyangkut jalan).
            if (conn != null) {
                authed.remove(conn);
                roles.remove(conn);
                if (micConns.remove(conn) && micConns.isEmpty()) {
                    MicListener l = parent.micListener;
                    if (l != null) {
                        try { l.onMicState(false); } catch (Exception ignored) {}
                    }
                    sendToTv("{\"type\":\"mic\",\"on\":false}");
                }
            }
        }

        @Override
        public void onStart() {
            // server WS jalan
            startedOk = true;
        }
    }

    /** Ambil nilai field string sederhana dari JSON datar. Cukup untuk pesan auth. */
    static String jsonField(String json, String name) {
        if (json == null) return null;
        String key = "\"" + name + "\"";
        int i = json.indexOf(key);
        if (i < 0) return null;
        int c = json.indexOf(':', i + key.length());
        if (c < 0) return null;
        int q1 = json.indexOf('"', c);
        if (q1 < 0) return null;
        int q2 = json.indexOf('"', q1 + 1);
        if (q2 < 0) return null;
        return json.substring(q1 + 1, q2);
    }

    /** Ambil nilai field boolean sederhana dari JSON datar ("on":true). */
    static Boolean jsonBool(String json, String name) {
        if (json == null) return null;
        String key = "\"" + name + "\"";
        int i = json.indexOf(key);
        if (i < 0) return null;
        int c = json.indexOf(':', i + key.length());
        if (c < 0) return null;
        int j = c + 1;
        while (j < json.length() && Character.isWhitespace(json.charAt(j))) j++;
        if (json.startsWith("true", j)) return Boolean.TRUE;
        if (json.startsWith("false", j)) return Boolean.FALSE;
        return null;
    }

    /** Ambil nilai field angka bulat dari JSON datar ("value":75). */
    static Integer jsonInt(String json, String name) {
        if (json == null) return null;
        String key = "\"" + name + "\"";
        int i = json.indexOf(key);
        if (i < 0) return null;
        int c = json.indexOf(':', i + key.length());
        if (c < 0) return null;
        int j = c + 1;
        while (j < json.length() && Character.isWhitespace(json.charAt(j))) j++;
        int k = j;
        if (k < json.length() && json.charAt(k) == '-') k++;
        while (k < json.length() && Character.isDigit(json.charAt(k))) k++;
        if (k == j) return null;
        try { return Integer.parseInt(json.substring(j, k)); }
        catch (Exception e) { return null; }
    }
}
