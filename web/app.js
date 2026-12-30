/* Karaoke for TV + Remote, satu file JS untuk dua mode.
   mode=tv    : jalan di WebView TV, pegang antrean + player YouTube.
   mode=phone : jalan di WebView HP, kirim perintah + cari lagu. */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var MODE = params.get('mode') === 'phone' ? 'phone' : 'tv';
  var CODE = params.get('code') || '';
  var WS_PORT = 8081;
  /* Versi aplikasi — UBAH BARENG android:versionName di kedua
     AndroidManifest.xml (tv + remote) tiap kali rilis baru. */
  var APP_VERSION = '2.2.8';
  document.body.classList.add(MODE === 'tv' ? 'mode-tv' : 'mode-phone');

  function $(id) { return document.getElementById(id); }

  /* Ikon SVG inline digambar sendiri (21 Des 2026). Dulu ikon berupa
     glyph Unicode (prev/play/unduh/hapus/mic/dll) yang tampil sebagai
     kotak tofu berisi angka heksadesimal di font yang tidak punya
     glyph-nya. SVG ikut currentColor: mati redup, aktif/ditekan
     cahaya hijau glow mengikuti bentuk ikon, tanpa background. */
  var ICON_PATHS = {
    mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 10.5a6.5 6.5 0 0 0 13 0"/><path d="M12 17v4"/><path d="M8.5 21h7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    download: '<path d="M12 4v11"/><path d="m6.5 10.5 5.5 5.5 5.5-5.5"/><path d="M4.5 20h15"/>',
    loader: '<path d="M12 3a9 9 0 1 0 9 9"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    theme: '<path d="M5 7h9M18 7h1M5 17h3M12 17h7"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>'
  };
  function icon(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + (ICON_PATHS[name] || '') + '</svg>';
  }
  function setNowTitle(title) {
    var nt = $('nowTitle'); if (!nt) return;
    nt.innerHTML = icon('play');
    var sp = document.createElement('span'); sp.textContent = title || '';
    nt.appendChild(sp);
  }
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  /* Ukuran file buat tab Download + progres unduhan. */
  function fmtSize(bytes) {
    bytes = parseInt(bytes, 10);
    if (isNaN(bytes) || bytes < 0) bytes = 0;
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  /* ---------- Tema tampilan Remote (v1.3.8, mode HP saja) ----------
     Pilihan: system (ikut HP) / dark / light. Disimpan di aplikasi
     native lewat bridge Android (SharedPreferences) supaya layar
     pilihan native ikut ganti; kalau bridge tidak ada (dibuka di
     browser biasa), pakai localStorage. */
  var THEME_KEY = 'karaoke-theme';
  var themeMode = 'system'; // pilihan user: system | dark | light
  var themeMedia = null;    // matchMedia gelap/terang sistem

  function themeBridgeGet() {
    try {
      if (window.Android && window.Android.getTheme) {
        var t = window.Android.getTheme();
        if (t === 'dark' || t === 'light' || t === 'system') return t;
      }
    } catch (e) {}
    return null;
  }
  function themeBridgeSet(mode) {
    try {
      if (window.Android && window.Android.setTheme) window.Android.setTheme(mode);
    } catch (e) {}
  }
  function themeStoredGet() {
    var b = themeBridgeGet();
    if (b) return b;
    try {
      var s = localStorage.getItem(THEME_KEY);
      if (s === 'dark' || s === 'light' || s === 'system') return s;
    } catch (e) {}
    return 'system';
  }
  function themeStoredSet(mode) {
    themeBridgeSet(mode);
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) {}
  }
  function themeIsDark() {
    if (themeMode === 'dark') return true;
    if (themeMode === 'light') return false;
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) { return true; }
  }
  function applyTheme() {
    if (MODE !== 'phone') return;
    document.body.classList.toggle('theme-light', !themeIsDark());
    var label = themeMode === 'system' ? 'Sistem' : themeMode === 'dark' ? 'Gelap' : 'Terang';
    var b = $('btnTheme');
    if (b) b.innerHTML = icon('theme') + '<span>Tema: ' + label + '</span>';
    var opts = document.querySelectorAll('.theme-opt');
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      var on = o.getAttribute('data-theme-opt') === themeMode;
      o.classList.toggle('active', on);
      var c = o.querySelector('.theme-check');
      if (c) c.innerHTML = on ? icon('check') : '';
    }
  }
  function setTheme(mode) {
    if (mode !== 'dark' && mode !== 'light' && mode !== 'system') return;
    themeMode = mode;
    themeStoredSet(mode);
    applyTheme();
  }
  function initTheme() {
    if (MODE !== 'phone') return;
    themeMode = themeStoredGet();
    applyTheme();
    try {
      if (window.matchMedia) {
        themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
        var onChange = function () { if (themeMode === 'system') applyTheme(); };
        if (themeMedia.addEventListener) themeMedia.addEventListener('change', onChange);
        else if (themeMedia.addListener) themeMedia.addListener(onChange);
      }
    } catch (e) {}
    var tb = $('btnTheme');
    if (tb) tb.onclick = function () { $('themeModal').classList.remove('hidden'); };
    var tc = $('btnThemeClose');
    if (tc) tc.onclick = function () { $('themeModal').classList.add('hidden'); };
    var opts = document.querySelectorAll('.theme-opt');
    for (var i = 0; i < opts.length; i++) {
      (function (el) {
        el.onclick = function () {
          setTheme(el.getAttribute('data-theme-opt'));
          $('themeModal').classList.add('hidden');
        };
      })(opts[i]);
    }
    var tm = $('themeModal');
    if (tm) tm.addEventListener('click', function (e) { if (e.target === tm) tm.classList.add('hidden'); });
  }

  /* ---------- WebSocket ---------- */
  var ws = null, wsOk = false, authFailed = false, manualDisconnect = false;

  function wsUrl() { return 'ws://' + location.hostname + ':' + WS_PORT; }

  function connect() {
    if (authFailed || manualDisconnect) return;
    try { ws = new WebSocket(wsUrl()); } catch (e) { setTimeout(connect, 2000); return; }
    ws.onopen = function () {
      wsOk = true;
      send({ type: 'auth', role: MODE, code: CODE });
      if (MODE === 'phone') { loadSavedPlaylist(); renderPlaylist(); send({ type: 'get_state' }); lyricPushSettings(); }
      var d = $('btnDisconnect'); if (d) d.classList.remove('hidden');
      setConn(true, 'Terhubung ke TV');
    };
    ws.onmessage = function (ev) {
      var msg = null;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      onMsg(msg);
    };
    ws.onclose = function (ev) {
      wsOk = false;
      /* v1.3.1: mic ikut mati saat koneksi putus, apapun penyebabnya.
         Matikan stream native + reset UI, supaya toggle bisa di-ON-kan
         lagi setelah sambung ulang (bug v1.3.0: mic nyangkut OFF
         dengan pesan gagal setelah layanan putus). */
      stopMicNative();
      setMicUi(false, '');
      if (ev && ev.code === 4001) {
        authFailed = true;
        setConn(false, 'Kode pairing salah. Scan ulang QR di TV.');
        var b = $('btnRescan'); if (b) b.classList.remove('hidden');
        var d = $('btnDisconnect'); if (d) d.classList.add('hidden');
        return;
      }
      if (manualDisconnect) {
        setConn(false, 'Terputus dari TV. Scan ulang QR untuk sambung lagi.');
        var b2 = $('btnRescan'); if (b2) b2.classList.remove('hidden');
        renderPlaylist(); // tampilkan playlist tersimpan
        return;
      }
      setConn(false, 'Koneksi putus. Menghubungkan ulang…');
      renderPlaylist(); // tampilkan playlist tersimpan selama reconnect
      setTimeout(connect, 2000);
    };
    ws.onerror = function () { /* onclose yang urus reconnect */ };
  }

  /* v1.4.2: halaman HP wajib tahu port WS asli sebelum connect.
     Server TV bisa pindah port WS kalau 8081 kepakai (jatuh ke
     8083/18081/8889); port itu cuma ada di /api/info. Dulu halaman HP
     langsung connect ke 8081 yang ditulis mati di atas, jadi kalau
     server pindah port, HP nyambung ke server lama (atau ke port
     kosong) dan auth ditolak 4001 "bad code" walau kode di QR benar.
     Tanya /api/info dulu; kalau fetch gagal, pakai port HTTP + 1. */
  function connectWithWsPort() {
    var fallback = 8081;
    try {
      var hp = parseInt(location.port, 10);
      if (hp > 0) fallback = hp + 1;
    } catch (e) {}
    fetch('/api/info?t=' + Date.now()).then(function (r) { return r.json(); }).then(function (info) {
      if (typeof info.wsPort === 'number' && info.wsPort > 0) WS_PORT = info.wsPort;
      else WS_PORT = fallback;
      connect();
    }).catch(function () { WS_PORT = fallback; connect(); });
  }

  /* Putus manual dari TV: tutup socket, matikan auto-reconnect. TV tetap
     jalan (lagu/antrean dipegang halaman TV), cuma HP-nya yang putus.
     Sambung lagi lewat tombol "Scan Ulang QR TV" (halaman di-load ulang). */
  function disconnectTv() {
    manualDisconnect = true;
    wsOk = false;
    try { if (ws) ws.close(); } catch (e) {}
    stopMicNative(); // mic ikut mati saat putus dari TV
    setMicUi(false, '');
    setConn(false, 'Terputus dari TV. Scan ulang QR untuk sambung lagi.');
    var d = $('btnDisconnect'); if (d) d.classList.add('hidden');
    var b = $('btnRescan'); if (b) b.classList.remove('hidden');
    var card = $('npCard');
    var homeEmpty = $('homeEmpty'); if (card) card.classList.add('hidden');
    /* v1.4.1: jangan kosongkan daftar, tampilkan playlist tersimpan
       supaya user bisa kirim ulang begitu sambung lagi. */
    renderPlaylist();
    setSearchStatus('Putus dari TV. TV tetap jalan, cuma HP-nya yang putus.');
  }

  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  /* ================= Mode Lirik =================
     Rantai sumber lirik, urut prioritas, gagal lanjut ke bawah:
     1. Sinkron otomatis: audio karaoke diselaraskan ke rekaman
        original di server Altare, tanda waktu LRCLIB dipetakan ke
        garis waktu video ini. Prosesnya jalan di latar, lirik rantai
        lama tampil dulu, hasil jadi label berganti sendiri.
     2. LRCLIB sinkron (API publik, tanpa kunci)
     3. Caption manual YouTube video itu sendiri (via proxy TV)
     4. KuGou sinkron (via proxy TV, CORS-nya tertutup buat browser)
     5. Caption otomatis YouTube (ditandai, bisa salah dengar)
     6. Lirik polos tanpa timing (LRCLIB plain / lyrics.ovh),
        barisnya dibagi rata sepanjang durasi lagu
     TV menampilkan
     lirik menutupi video, player YouTube tetap hidup di belakang jadi
     audio jalan terus. HP mengatur lewat tab Lirik: mode Video/Lirik,
     gaya, warna aksen, warna background, delay per lagu. Setting
     tersimpan localStorage di HP dan TV, dikirim HP -> TV lewat WS
     'lyric_settings', TV membalas lewat broadcast state.lyric. */
  var LYRIC_SET_KEY = 'karaokeLyricSettings.v1';
  var LYRIC_DELAY_KEY = 'karaokeLyricDelay.v1';
  var LYRIC_CACHE_KEY = 'karaokeLyricCache.v5'; // v5: buang hasil alignment lama yang salah kelas versi
  var LYRIC_STYLES = ['blok', 'tebal', 'garis', 'glow', 'baris'];
  var LYRIC_COLORS = ['#fbbf24', '#4ade80', '#38bdf8', '#fb7185', '#fb923c', '#c084fc', '#ffffff'];
  var LYRIC_BGS = ['#000000', '#070b09', '#0b1026', '#1a0b2e', '#260b12', '#101418', '#2a1a05'];
  /* Rentang delay sinkron (detik): 1 menit kiri-kanan, intro video
     karaoke YouTube bisa panjang sekali. */
  var LYRIC_DELAY_MAX = 60;
  /* Default lagu yang belum pernah diatur: 0 detik semua sumber.
     Delay yang sudah diatur user per lagu tidak ditimpa. */
  var LYRIC_DELAY_DEFAULT = 0;
  function lyricClampDelay(d) {
    d = parseFloat(d);
    if (isNaN(d)) return 0;
    return Math.round(Math.max(-LYRIC_DELAY_MAX, Math.min(LYRIC_DELAY_MAX, d)) * 10) / 10;
  }
  var lyricSet = { mode: 'video', style: 'blok', color: '#fbbf24', bg: '#070b09' };
  var lyricDelays = {};
  var lyricLines = null;        // [{t, text}] lagu sekarang, null = belum ada
  var lyricSource = '';         // label sumber yang sedang dipakai
  var lyricStatus = 'idle';     // idle | loading | ok | notfound | error
  var lyricSongKey = '';        // kunci lagu yang liriknya dimuat
  var lyricFetchSeq = 0;
  var lyricActiveIdx = -2, lyricWordIdx = -2;
  var lyricSourceIdx = -1;      // posisi sumber sekarang di rantai 0..5
  var lyricAlignSeq = 0;        // batalkan upgrade alignment saat user pindah sumber manual
  var lyricCtx = null;          // {song, q, dur, plain} lagu sekarang
  var lyricNextBusy = false;
  var lyricNotice = '';         // pesan sekilas tombol Sumber lain
  var lyricLocalChangeAt = 0;   // HP: jangan ditimpa broadcast sesaat
  var phonePosAt = 0, phonePosBase = 0, phonePlaying = false;

  function lyricLoadStored() {
    try {
      var s = JSON.parse(localStorage.getItem(LYRIC_SET_KEY) || '{}');
      if (s.mode === 'lirik' || s.mode === 'video') lyricSet.mode = s.mode;
      if (LYRIC_STYLES.indexOf(s.style) >= 0) lyricSet.style = s.style;
      if (LYRIC_COLORS.indexOf(s.color) >= 0) lyricSet.color = s.color;
      if (LYRIC_BGS.indexOf(s.bg) >= 0) lyricSet.bg = s.bg;
    } catch (e) {}
    try { lyricDelays = JSON.parse(localStorage.getItem(LYRIC_DELAY_KEY) || '{}') || {}; }
    catch (e) { lyricDelays = {}; }
  }
  function lyricSaveStored() {
    try { localStorage.setItem(LYRIC_SET_KEY, JSON.stringify(lyricSet)); } catch (e) {}
    try { localStorage.setItem(LYRIC_DELAY_KEY, JSON.stringify(lyricDelays)); } catch (e) {}
  }
  function lyricCurrentSong() {
    if (MODE === 'tv') {
      if (current) return { key: current.videoId || current.title, title: current.title || '', videoId: current.videoId || '' };
      if (localPlaying) return { key: 'local:' + (localId || localTitle), title: localTitle || '' };
      return null;
    }
    if (lastState && lastState.current)
      return { key: lastState.current.videoId || lastState.current.title, title: lastState.current.title || '', videoId: lastState.current.videoId || '' };
    if (lastState && lastState.local && (lastState.local.playing || lastState.local.paused))
      return { key: 'local:' + (lastState.local.id || lastState.local.title), title: lastState.local.title || '' };
    return null;
  }
  function lyricDelay() {
    var s = lyricCurrentSong();
    if (!s) return LYRIC_DELAY_DEFAULT;
    if (Object.prototype.hasOwnProperty.call(lyricDelays, s.key))
      return lyricClampDelay(lyricDelays[s.key]);
    return LYRIC_DELAY_DEFAULT;
  }
  function lyricApplyVisual() {
    document.body.setAttribute('data-lyric-style', lyricSet.style);
    document.body.style.setProperty('--lyric-acc', lyricSet.color);
    document.body.style.setProperty('--lyric-bg', lyricSet.bg);
    var scr = $('lyricScreen');
    if (scr) scr.classList.toggle('hidden', !(MODE === 'tv' && lyricSet.mode === 'lirik' && playerVisible()));
    var nb = $('lyricNextP'), nt = $('lyricNextTv');
    if (nb) nb.onclick = function () {
      lyricNextSource();
      var s2 = lyricCurrentSong();
      send({ type: 'lyric_next_source', songKey: s2 ? s2.key : '' });
    };
    if (nt) nt.onclick = function () { lyricNextSource(); };
    var mv = $('lyricModeVideo'), ml = $('lyricModeLirik');
    if (mv) mv.classList.toggle('sel', lyricSet.mode === 'video');
    if (ml) ml.classList.toggle('sel', lyricSet.mode === 'lirik');
    var opts = document.querySelectorAll('button[data-lyric-style]');
    for (var i = 0; i < opts.length; i++)
      opts[i].classList.toggle('sel', opts[i].getAttribute('data-lyric-style') === lyricSet.style);
    var cols = document.querySelectorAll('[data-lyric-color]');
    for (var j = 0; j < cols.length; j++)
      cols[j].classList.toggle('sel', cols[j].getAttribute('data-lyric-color') === lyricSet.color);
    var bgs = document.querySelectorAll('[data-lyric-bg]');
    for (var k = 0; k < bgs.length; k++)
      bgs[k].classList.toggle('sel', bgs[k].getAttribute('data-lyric-bg') === lyricSet.bg);
    lyricRenderDelay();
    lyricRenderStatus();
  }
  function lyricRenderDelay() {
    var d = lyricDelay();
    var v = $('lyricDelayVal');
    if (v) v.textContent = (d > 0 ? '+' : '') + d.toFixed(1).replace('.', ',') + ' dtk';
    var sl = $('lyricDelaySlider');
    if (sl && document.activeElement !== sl) sl.value = Math.round(d * 1000);
  }
  function lyricRenderStatus() {
    var song = lyricCurrentSong();
    var msg = '';
    if (!song) msg = 'Putar lagu dulu, liriknya muncul di sini.';
    else if (lyricStatus === 'loading') msg = 'Mencari lirik…';
    else if (lyricStatus === 'notfound') msg = 'Lirik lagu ini tidak ketemu di semua sumber. Tetap bisa balik ke mode Video.';
    else if (lyricStatus === 'error') msg = 'Gagal mengambil lirik, cek internet TV/HP. Mode Video tetap jalan.';
    else if (lyricStatus === 'ok' && lyricSet.mode === 'video') msg = 'Lirik ketemu (' + lyricSource + '). Ketuk "Lirik saja" buat menampilkannya di TV.';
    else if (lyricStatus === 'ok') msg = lyricSource;
    if (lyricNotice) msg = lyricNotice;
    var st = $('lyricStatusTv'); if (st) st.textContent = MODE === 'tv' ? msg : '';
    var sp = $('lyricStatusP'); if (sp) sp.textContent = msg;
    var tp = $('lyricTitleP');
    if (tp) tp.textContent = song ? song.title : 'Belum ada lagu yang diputar';
    var tt = $('lyricTitleTv');
    if (tt) tt.textContent = song ? song.title : '';
    ['lyricNextTv', 'lyricNextP'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.disabled = !song || lyricNextBusy || lyricStatus === 'loading';
      b.classList.toggle('busy', lyricNextBusy);
    });
  }
  function lyricIdxFromLabel(label) {
    if (/Sinkron otomatis/.test(label || '')) return 0;
    if (/LRCLIB/.test(label || '')) return 1;
    if (label === 'Caption YouTube') return 2;
    if (/KuGou/.test(label || '')) return 3;
    if (/Caption otomatis/.test(label || '')) return 4;
    if (/polos/.test(label || '')) return 5;
    return -1;
  }
  function lyricCleanTitle(title) {
    var t = ' ' + (title || '') + ' ';
    t = t.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
    t = t.replace(/\b(karaoke|official|video|audio|lyrics?|lirik|instrumental|no vocal|minus one|hd|4k|mv|music video|cover|version|versi|tanpa vokal)\b/gi, ' ');
    t = t.replace(/[|•·]+/g, ' ').replace(/\s+/g, ' ').trim();
    return t;
  }
  function lyricParseLrc(lrc) {
    var out = [];
    String(lrc || '').split(/\r?\n/).forEach(function (row) {
      var m = row.match(/\[(\d+):(\d+(?:[.:]\d+)?)\]\s*(.*)/);
      if (!m) return;
      var t = parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.'));
      var text = m[3].trim();
      if (text) out.push({ t: t, text: text });
    });
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }
  function lyricCacheGet(key) {
    try {
      var c = JSON.parse(localStorage.getItem(LYRIC_CACHE_KEY) || '{}');
      return c[key] || null;
    } catch (e) { return null; }
  }
  function lyricCacheSet(key, val) {
    try {
      var c = JSON.parse(localStorage.getItem(LYRIC_CACHE_KEY) || '{}');
      c[key] = val;
      var keys = Object.keys(c);
      while (keys.length > 60) { delete c[keys.shift()]; }
      localStorage.setItem(LYRIC_CACHE_KEY, JSON.stringify(c));
    } catch (e) {}
  }
  function lyricEnsureSong() {
    var song = lyricCurrentSong();
    if (!song) {
      if (lyricSongKey) { lyricSongKey = ''; lyricLines = null; lyricSource = ''; lyricStatus = 'idle'; lyricActiveIdx = -2; lyricSourceIdx = -1; lyricCtx = null; lyricNotice = ''; lyricRenderStage(true); }
      lyricRenderStatus();
      return;
    }
    if (song.key === lyricSongKey) { lyricRenderStatus(); return; }
    lyricSongKey = song.key;
    lyricLines = null; lyricActiveIdx = -2; lyricWordIdx = -2;
    lyricSourceIdx = -1; lyricNotice = ''; lyricNextBusy = false;
    lyricCtx = { song: song, q: lyricCleanTitle(song.title),
                 dur: MODE === 'tv' ? duration : (lastState ? lastState.duration : 0),
                 plain: undefined };
    var cached = lyricCacheGet(song.key);
    if (cached && cached.lines && cached.lines.length) {
      lyricLines = cached.lines;
      lyricSource = cached.source || '';
      lyricSourceIdx = typeof cached.idx === 'number' ? cached.idx : lyricIdxFromLabel(lyricSource);
      lyricStatus = 'ok';
      lyricRenderStage(true); lyricRenderStatus(); lyricRenderDelay(); lyricShowSource();
      /* Cache tetap divalidasi ke Sinkron otomatis di latar,
         termasuk cache alignment sendiri. Hasil server bisa
         diperbaiki sesudah cache klien tersimpan; tanpa validasi
         ulang, hasil lama yang salah bertahan selamanya. */
      lyricAlignUpgrade(lyricCtx, song.key);
      return;
    }
    lyricStatus = 'loading'; lyricSource = '';
    lyricRenderStage(true); lyricRenderStatus(); lyricRenderDelay();
    var seq = ++lyricFetchSeq;
    if (!lyricCtx.q && !song.videoId) { lyricStatus = 'notfound'; lyricRenderStatus(); return; }
    /* Sinkron otomatis jalan di latar (bisa 15-60 detik lagu baru),
       rantai lama tampil dulu tanpa layar tunggu. Hasil alignment
       jadi, label berganti dan posisi melompat benar sendiri. */
    lyricAlignUpgrade(lyricCtx, song.key);
    lyricChain(lyricCtx).then(function (res) {
      if (seq !== lyricFetchSeq) return;
      if (lyricSourceIdx === 0 && lyricStatus === 'ok') return;
      lyricLines = res && res.lines.length ? res.lines : null;
      lyricSource = res ? res.source : '';
      lyricSourceIdx = res ? res.idx : -1;
      lyricStatus = lyricLines ? 'ok' : 'notfound';
      lyricCacheSet(song.key, { lines: lyricLines || [], source: lyricSource, idx: lyricSourceIdx });
      lyricRenderStage(true); lyricRenderStatus(); lyricRenderDelay(); lyricShowSource();
      if (MODE === 'tv') broadcast();
    }).catch(function () {
      if (seq !== lyricFetchSeq) return;
      if (lyricSourceIdx === 0 && lyricStatus === 'ok') return;
      lyricStatus = 'error'; lyricSource = '';
      lyricRenderStage(true); lyricRenderStatus();
      if (MODE === 'tv') broadcast();
    });
  }
  /* Label sumber kecil, muncul sekilas lalu tenggelam. */
  var lyricSourceTimer = null;
  function lyricShowSource() {
    ['lyricSourceTv', 'lyricSourceP'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.textContent = lyricSource;
      el.classList.remove('fade');
    });
    if (lyricSourceTimer) clearTimeout(lyricSourceTimer);
    lyricSourceTimer = setTimeout(function () {
      ['lyricSourceTv', 'lyricSourceP'].forEach(function (id) {
        var el = $(id); if (el) el.classList.add('fade');
      });
    }, 4000);
  }
  function lyricFetchJson(url, ms) {
    return fetchTimeout(url, ms || 8000).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    });
  }
  function lyricFetchText(url, ms) {
    return fetchTimeout(url, ms || 8000).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.text();
    });
  }
  /* Caption VTT -> [{t,end,text}]. Tag karaoke per kata dibuang,
     penanda musik/kurung siku dibuang. Caption otomatis bergulir:
     cue berikutnya yang diawali teks cue ini menggantikannya, tapi
     waktu mulai cue paling awal dipertahankan. */
  function lyricParseVtt(vtt) {
    var out = [];
    String(vtt || '').split(/\r?\n\r?\n/).forEach(function (block) {
      var m = block.match(/(\d+):(\d\d):(\d\d[.,]\d+)\s*-->\s*(\d+):(\d\d):(\d\d[.,]\d+)/);
      if (!m) return;
      var t = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3].replace(',', '.'));
      var end = (+m[4]) * 3600 + (+m[5]) * 60 + parseFloat(m[6].replace(',', '.'));
      var rows = block.split(/\r?\n/);
      var ti = 0;
      while (ti < rows.length && rows[ti].indexOf('-->') < 0) ti++;
      var text = rows.slice(ti + 1).join(' ')
        .replace(/<[^>]+>/g, '').replace(/\[[^\]]*\]/g, ' ')
        .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ').trim();
      if (text) out.push({ t: t, end: Math.max(end, t), text: text });
    });
    var dedup = [];
    out.forEach(function (ln) {
      var prev = dedup[dedup.length - 1];
      if (prev && ln.text.indexOf(prev.text) === 0 && ln.text.length > prev.text.length) {
        prev.text = ln.text; prev.end = ln.end; return;
      }
      if (prev && prev.text === ln.text) { prev.end = ln.end; return; }
      dedup.push(ln);
    });
    return dedup;
  }
  /* Caption otomatis sering datang per kata/frasa pendek. Gabungkan
     segmen yang rapat jadi baris wajar: jeda kecil, baris belum
     kepanjangan, dan belum lewat tanda akhir kalimat. Segmen sangat
     pendek boleh menunggu jeda lebih lama. */
  function lyricGroupAuto(lines) {
    var out = [];
    (lines || []).forEach(function (ln) {
      var cur = out[out.length - 1];
      if (cur) {
        var gap = ln.t - cur.end;
        var short = cur.text.length < 14;
        var joinable = gap <= (short ? 2.5 : 1.2) &&
          cur.text.length + 1 + ln.text.length <= 48 &&
          ln.end - cur.t <= 8 &&
          !/[.!?…]$/.test(cur.text);
        if (joinable) {
          cur.text += ' ' + ln.text;
          cur.end = ln.end;
          return;
        }
      }
      out.push({ t: ln.t, end: ln.end, text: ln.text });
    });
    return out;
  }
  /* Gerbang kualitas caption: ASR di lagu bahasa lain/instrumental
     bisa cuma menghasilkan huruf tunggal berjarak puluhan detik
     (kasus Sihol Sukses: "n / a / o"). Hasil begitu dianggap sumber
     gagal, rantai lanjut ke lirik polos / kosong rapi. */
  function lyricCaptionOk(lines) {
    if (!lines || lines.length < 4) return false;
    var chars = 0, words = 0, tiny = 0, single = 0;
    lines.forEach(function (ln) {
      var tx = ln.text.trim();
      chars += tx.length;
      words += tx.split(/\s+/).length;
      if (tx.length <= 3) tiny++;
      if (tx.length <= 1) single++;
    });
    if (words < 12) return false;
    if (tiny / lines.length >= 0.5) return false;
    if (single / lines.length >= 0.3) return false;
    if (chars / lines.length < 6) return false;
    var span = lines[lines.length - 1].t - lines[0].t;
    if (lines.length > 1 && span / (lines.length - 1) > 12) return false;
    return true;
  }
  /* Lirik polos: baris dibagi rata sepanjang durasi (perkiraan). */
  function lyricPlainLines(text, dur) {
    var rows = String(text || '').split(/\r?\n/)
      .map(function (r) { return r.trim(); })
      .filter(function (r) { return r && !/^\[.*\]$/.test(r); });
    if (rows.length < 4) return [];
    var span = dur > 30 ? dur : rows.length * 4;
    return rows.map(function (r, i) {
      return { t: Math.round(i * span / rows.length * 10) / 10, text: r };
    });
  }
  /* Alignment lagu baru bisa makan menit-menitan (Hotel California
     224 detik). Server menahan respons 60 detik lalu membalas
     pending, klien polling lagi sampai 7 menit. Hasil tersimpan di
     server per videoId, polling sesudah selesai instan. */
  function lyricSrcAlign(ctx, shouldContinue) {
    if (!ctx.song.videoId || !ctx.q) return Promise.resolve(null);
    var url = '/api/lyric-align?v=' +
        encodeURIComponent(ctx.song.videoId) + '&q=' +
        encodeURIComponent(ctx.q) + '&dur=' +
        Math.round(ctx.dur || 0);
    var deadline = Date.now() + 420000;
    function attempt() {
      if (shouldContinue && !shouldContinue()) return Promise.resolve(null);
      return fetchTimeout(url, 80000).then(function (r) {
        if (r.status === 404) return null;   // ditolak server
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      }).then(function (d) {
        if (!d) return null;
        if (Array.isArray(d.lines)) {
          var lines = d.lines.filter(function (ln) {
            return ln && typeof ln.t === 'number' && ln.text;
          });
          return lines.length >= 4
            ? { lines: lines, source: 'Sinkron otomatis' } : null;
        }
        if ((d.pending || d.superseded) && Date.now() < deadline) {
          return new Promise(function (res) {
            setTimeout(res, 8000);
          }).then(attempt);
        }
        return null;
      }).catch(function () {
        if (Date.now() < deadline &&
            (!shouldContinue || shouldContinue())) {
          return new Promise(function (res) {
            setTimeout(res, 8000);
          }).then(attempt);
        }
        return null;
      });
    }
    return attempt();
  }
  /* Upgrade latar ke Sinkron otomatis. Gagal/ditolak diam saja,
     lirik yang sedang tampil dipertahankan. User pindah sumber
     manual membatalkan upgrade ini. */
  function lyricAlignUpgrade(ctx, key) {
    var aseq = ++lyricAlignSeq;
    lyricSrcAlign(ctx, function () {
      return aseq === lyricAlignSeq && key === lyricSongKey;
    }).then(function (res) {
      if (!res || aseq !== lyricAlignSeq || key !== lyricSongKey) return;
      if (lyricSourceIdx === 0 && lyricLines &&
          JSON.stringify(lyricLines) === JSON.stringify(res.lines)) return;
      res.idx = 0;
      lyricNotice = '';
      lyricApplyResult(res);
    });
  }
  function lyricSrcLrclib(q, dur) {
    if (!q) return Promise.resolve(null);
    return lyricFetchJson('https://lrclib.net/api/search?q=' + encodeURIComponent(q), 10000)
      .then(function (arr) {
        if (!Array.isArray(arr)) return null;
        var best = null, bestPlain = null;
        arr.forEach(function (it) {
          if (!it) return;
          if (it.syncedLyrics) {
            if (!best) best = it;
            else if (dur > 0 && it.duration && best.duration &&
                Math.abs(it.duration - dur) < Math.abs(best.duration - dur)) best = it;
          }
          if (!bestPlain && it.plainLyrics) bestPlain = it;
        });
        var lines = best ? lyricParseLrc(best.syncedLyrics) : [];
        return {
          synced: lines.length >= 4 ? { lines: lines, source: 'Lirik: LRCLIB' } : null,
          plain: bestPlain ? bestPlain.plainLyrics : ''
        };
      }).catch(function () { return null; });
  }
  function lyricSrcCaption(song, kind) {
    if (!song.videoId) return Promise.resolve(null);
    return lyricFetchJson('/api/lyric-captions?v=' + encodeURIComponent(song.videoId) +
        '&kind=' + kind, 12000)
      .then(function (d) {
        if (!d || !d.vtt) return null;
        var lines = lyricParseVtt(d.vtt);
        if (kind === 'auto') lines = lyricGroupAuto(lines);
        if (!lyricCaptionOk(lines)) return null;
        return { lines: lines,
                 source: kind === 'auto' ? 'Caption otomatis YouTube' : 'Caption YouTube' };
      }).catch(function () { return null; });
  }
  function lyricSrcKugou(q, dur) {
    if (!q) return Promise.resolve(null);
    return lyricFetchText('/api/lyric-kugou?q=' + encodeURIComponent(q) +
        '&dur=' + Math.round(dur || 0), 12000)
      .then(function (lrc) {
        var lines = lyricParseLrc(lrc).filter(function (ln) {
          return !/^(Written by|Lyrics by|Composed by|Produced by|Composer|Lyricist)/i.test(ln.text);
        });
        return lines.length >= 4 ? { lines: lines, source: 'Lirik: KuGou' } : null;
      }).catch(function () { return null; });
  }
  function lyricSrcOvh(song, dur) {
    var parts = String(song.title || '').split(/\s[-–—]\s/);
    if (parts.length < 2) return Promise.resolve(null);
    var artist = lyricCleanTitle(parts[0]);
    var title = lyricCleanTitle(parts.slice(1).join(' - '));
    if (!artist || !title) return Promise.resolve(null);
    return lyricFetchJson('https://api.lyrics.ovh/v1/' + encodeURIComponent(artist) +
        '/' + encodeURIComponent(title), 10000)
      .then(function (d) {
        var lines = d && d.lyrics ? lyricPlainLines(d.lyrics, dur) : [];
        return lines.length ? { lines: lines, source: 'Lirik polos (tanpa sinkron)' } : null;
      }).catch(function () { return null; });
  }
  /* Satu langkah sumber di rantai. ctx.plain diisi langkah 1. */
  function lyricStep(ctx, idx) {
    if (idx === 0) return lyricSrcAlign(ctx, function () {
      return ctx === lyricCtx;
    });
    if (idx === 1) return lyricSrcLrclib(ctx.q, ctx.dur).then(function (r) {
      if (r) ctx.plain = r.plain || '';
      return r && r.synced ? r.synced : null;
    });
    if (idx === 2) return lyricSrcCaption(ctx.song, 'manual');
    if (idx === 3) return lyricSrcKugou(ctx.q, ctx.dur);
    if (idx === 4) return lyricSrcCaption(ctx.song, 'auto');
    var plainStep = function () {
      var lines = lyricPlainLines(ctx.plain, ctx.dur);
      if (lines.length) return { lines: lines, source: 'Lirik polos (tanpa sinkron)' };
      return lyricSrcOvh(ctx.song, ctx.dur);
    };
    if (ctx.plain === undefined)
      return lyricSrcLrclib(ctx.q, ctx.dur).then(function (r) {
        ctx.plain = r ? (r.plain || '') : '';
        return plainStep();
      });
    return Promise.resolve(plainStep());
  }
  /* Coba langkah-langkah dalam urutan, berhenti di yang berhasil. */
  function lyricTrySteps(ctx, order) {
    if (!order.length) return Promise.resolve(null);
    var idx = order[0];
    return lyricStep(ctx, idx).then(function (r) {
      if (r && r.lines && r.lines.length) { r.idx = idx; return r; }
      return lyricTrySteps(ctx, order.slice(1));
    }).catch(function () { return lyricTrySteps(ctx, order.slice(1)); });
  }
  /* Rantai fallback lengkap, urut prioritas user. */
  /* Rantai lama tanpa alignment, alignment jalan paralel di latar. */
  function lyricChain(ctx) { return lyricTrySteps(ctx, [1, 2, 3, 4, 5]); }
  function lyricApplyResult(res) {
    lyricLines = res.lines; lyricSource = res.source; lyricSourceIdx = res.idx;
    lyricStatus = 'ok'; lyricActiveIdx = -2; lyricWordIdx = -2;
    lyricCacheSet(lyricSongKey, { lines: lyricLines, source: lyricSource, idx: lyricSourceIdx });
    lyricRenderStage(true); lyricRenderStatus(); lyricRenderDelay(); lyricShowSource();
    if (MODE === 'tv') broadcast();
  }
  /* Tombol Sumber lain: coba sumber berikutnya berputar sampai
     kembali ke sebelum sumber sekarang. Tidak ada yang berhasil,
     lirik sekarang dipertahankan dan diberi tanda jelas. */
  function lyricNextSource() {
    var song = lyricCurrentSong();
    if (!song || !lyricCtx || lyricNextBusy || lyricStatus === 'loading') return;
    lyricLocalChangeAt = Date.now();
    lyricAlignSeq++;
    var order = [];
    for (var i = 1; i <= 6; i++) {
      var idx = (lyricSourceIdx + i) % 6;
      if (idx !== lyricSourceIdx) order.push(idx);
    }
    if (lyricSourceIdx < 0) order = [0, 1, 2, 3, 4, 5];
    lyricNextBusy = true;
    lyricNotice = 'Mencari sumber lain…';
    lyricRenderStatus();
    var seq = ++lyricFetchSeq, key = lyricSongKey;
    lyricTrySteps(lyricCtx, order).then(function (res) {
      if (seq !== lyricFetchSeq || key !== lyricSongKey) return;
      lyricNextBusy = false;
      if (res) {
        lyricNotice = '';
        lyricApplyResult(res);
      } else {
        lyricNotice = lyricLines
          ? 'Sumber lain tidak ketemu, tetap di ' + lyricSource + '.'
          : 'Lirik lagu ini tidak ketemu di semua sumber. Tetap bisa balik ke mode Video.';
        lyricStatus = lyricLines ? 'ok' : 'notfound';
        lyricRenderStatus(); lyricShowSource();
        if (MODE === 'tv') broadcast();
      }
    });
  }
  /* TV pindah sumber lewat tombol TV: HP mengikuti langkah yang sama. */
  function lyricGoToSource(idx) {
    if (!lyricCtx || lyricNextBusy || idx === lyricSourceIdx) return;
    lyricAlignSeq++;
    lyricNextBusy = true; lyricNotice = 'Mencari sumber lain…'; lyricRenderStatus();
    var seq = ++lyricFetchSeq, key = lyricSongKey;
    lyricTrySteps(lyricCtx, [idx]).then(function (res) {
      if (seq !== lyricFetchSeq || key !== lyricSongKey) return;
      lyricNextBusy = false; lyricNotice = '';
      if (res) lyricApplyResult(res); else lyricRenderStatus();
    });
  }
  function lyricPosition() {
    if (MODE === 'tv') {
      if (localPlaying) { var p = localPosition(); return p ? p.position : position; }
      if (player && playerReady) { try { return player.getCurrentTime() || 0; } catch (e) {} }
      return position;
    }
    if (!phonePlaying) return phonePosBase;
    return phonePosBase + (Date.now() - phonePosAt) / 1000;
  }
  function lyricStageEl() { return MODE === 'tv' ? $('lyricStageTv') : $('lyricStageP'); }
  function lyricRenderStage(force) {
    var stage = lyricStageEl();
    if (!stage) return;
    var t = lyricPosition() + lyricDelay();
    var idx = -1;
    if (lyricLines) {
      for (var i = 0; i < lyricLines.length; i++) {
        if (lyricLines[i].t <= t) idx = i; else break;
      }
    }
    var wordIdx = -1;
    if (lyricLines && idx >= 0) {
      var start = lyricLines[idx].t;
      var end = idx + 1 < lyricLines.length ? lyricLines[idx + 1].t : start + 5;
      var words = lyricLines[idx].text.split(/\s+/).length;
      wordIdx = Math.min(words - 1, Math.max(0, Math.floor((t - start) / Math.max(.1, end - start) * words)));
    }
    if (!force && idx === lyricActiveIdx && wordIdx === lyricWordIdx) return;
    lyricActiveIdx = idx; lyricWordIdx = wordIdx;
    stage.innerHTML = '';
    if (!lyricLines) return;
    for (var j = Math.max(0, idx - 1); j < Math.min(lyricLines.length, idx + 3); j++) {
      if (idx < 0 && j > 2) break;
      var d = document.createElement('div');
      d.className = 'lyric-line' + (j === idx ? ' active' : j < idx ? ' done' : '');
      if (j === idx) {
        lyricLines[j].text.split(/\s+/).forEach(function (w, wi) {
          var s = document.createElement('span');
          s.className = 'lyric-word' + (wi <= wordIdx ? ' on' : '');
          s.textContent = w;
          d.appendChild(s);
          d.appendChild(document.createTextNode(' '));
        });
      } else {
        d.textContent = lyricLines[j].text;
      }
      stage.appendChild(d);
    }
  }
  function lyricTick() {
    if (lyricSet.mode === 'lirik' || MODE === 'phone') {
      lyricEnsureSong();
      lyricRenderStage(false);
    }
    requestAnimationFrame(lyricTick);
  }
  function lyricPushSettings() {
    lyricLocalChangeAt = Date.now();
    lyricSaveStored();
    lyricApplyVisual();
    lyricRenderStage(true);
    if (MODE === 'phone') {
      var song = lyricCurrentSong();
      send({ type: 'lyric_settings', mode: lyricSet.mode, style: lyricSet.style,
             color: lyricSet.color, bg: lyricSet.bg,
             songKey: song ? song.key : '', delay: lyricDelay() });
    } else {
      broadcast();
    }
  }
  function lyricSetDelay(d) {
    var song = lyricCurrentSong();
    if (!song) return;
    d = lyricClampDelay(d);
    lyricDelays[song.key] = d;
    lyricPushSettings();
  }
  function initLyric() {
    lyricLoadStored();
    var crow = $('lyricColorRow');
    if (crow) LYRIC_COLORS.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'btn lyric-swatch'; b.style.background = c;
      b.setAttribute('data-lyric-color', c); b.title = c;
      b.onclick = function () { lyricSet.color = c; lyricPushSettings(); };
      crow.appendChild(b);
    });
    var brow = $('lyricBgRow');
    if (brow) LYRIC_BGS.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'btn lyric-swatch'; b.style.background = c;
      b.setAttribute('data-lyric-bg', c); b.title = c;
      b.onclick = function () { lyricSet.bg = c; lyricPushSettings(); };
      brow.appendChild(b);
    });
    var opts = document.querySelectorAll('button[data-lyric-style]');
    for (var i = 0; i < opts.length; i++) (function (el) {
      el.onclick = function () { lyricSet.style = el.getAttribute('data-lyric-style'); lyricPushSettings(); };
    })(opts[i]);
    var mv = $('lyricModeVideo'), ml = $('lyricModeLirik');
    if (mv) mv.onclick = function () { lyricSet.mode = 'video'; lyricPushSettings(); };
    if (ml) ml.onclick = function () { lyricSet.mode = 'lirik'; lyricPushSettings(); };
    var dbtns = document.querySelectorAll('[data-lyric-delay]');
    for (var j = 0; j < dbtns.length; j++) (function (el) {
      el.onclick = function () { lyricSetDelay(lyricDelay() + parseFloat(el.getAttribute('data-lyric-delay'))); };
    })(dbtns[j]);
    var dr = $('lyricDelayReset');
    if (dr) dr.onclick = function () { lyricSetDelay(LYRIC_DELAY_DEFAULT); };
    var sl = $('lyricDelaySlider');
    if (sl) sl.addEventListener('input', function () { lyricSetDelay(parseInt(sl.value, 10) / 1000); });
    /* Menu setting collapsible: tampil nama saja, tap kebuka, tap
       lagi hide. Keadaan buka/tutup diingat selama sesi. */
    var heads = document.querySelectorAll('.lyric-collapse-head');
    for (var h = 0; h < heads.length; h++) (function (head) {
      var body = $(head.getAttribute('data-target'));
      if (!body) return;
      var key = 'karaokeLyricCollapse.' + head.getAttribute('data-target');
      var open = false;
      try { open = sessionStorage.getItem(key) === '1'; } catch (e) {}
      body.classList.toggle('hidden', !open);
      head.classList.toggle('open', open);
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      head.onclick = function () {
        open = !open;
        body.classList.toggle('hidden', !open);
        head.classList.toggle('open', open);
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
        try { sessionStorage.setItem(key, open ? '1' : '0'); } catch (e) {}
      };
    })(heads[h]);
    lyricApplyVisual();
    requestAnimationFrame(lyricTick);
  }

  /* ================= MODE TV ================= */
  var queue = [], current = null, history = [];
  var playing = false, position = 0, duration = 0, volume = 80;
  var player = null, playerReady = false, ytLoaded = false, pendingVideo = null;
  var hadPhone = false;   // pernah ada HP terhubung sejak halaman dimuat
  var lastCode = '';      // kode pairing terakhir yang ditampilkan di layar tunggu

  /* ---------- Transpose file lokal (bukan rilis) ----------
     Musik lokal diputar native (MediaPlayer + PlaybackParams pitch),
     BUKAN YouTube: lagu YouTube tidak bisa di-transpose (iframe
     cross-origin, API-nya tidak punya kontrol pitch). Tempo tetap,
     cuma nada yang berubah -6..+6 semitone. Mic HP tidak kena efek. */
  var localSongs = [];        // [{id, title, source, isVideo}] dari Android.localList()
  var localPlaying = false;
  var localPaused = false;    // lagu lokal dijeda (pause), belum di-stop
  var localId = null, localTitle = '';
  var localSemi = 0;          // semitone saat ini (-6..+6)
  var LOCAL_MIN = -6, LOCAL_MAX = 6;
  var localIsVideo = false;   // yang sedang diputar itu video atau audio
  var localFolderName = '';   // nama folder pilihan user ('' = folder bawaan)
  var localSongsRev = 0;      // naik tiap daftar lagu di-scan ulang
  var localSongsSentRev = -1; // revisi daftar yang terakhir dikirim ke HP

  function localBridge() {
    try {
      if (window.Android && window.Android.localPlay) return window.Android;
    } catch (e) {}
    return null;
  }
  function fmtSemi(n) { return (n > 0 ? '+' : '') + n; }
  function clampSemi(n) {
    n = parseInt(n, 10);
    if (isNaN(n)) return 0;
    return Math.max(LOCAL_MIN, Math.min(LOCAL_MAX, n));
  }
  function refreshLocalList(force) {
    var b = localBridge();
    if (!b) return;
    try {
      var raw = (force && b.localRefreshList) ? b.localRefreshList() : b.localList();
      var arr = JSON.parse(raw || '[]');
      /* v1.4.7: penjelajah folder ditutup — daftar lagu modal TV
         cuma dari folder unduhan, tanpa pilih folder. */
      if (Array.isArray(arr)) {
        localSongs = arr.filter(function (it) { return it.source === 'download'; });
        localSongsRev++;
      }
    } catch (e) {}
    var sel = $('localSongSel');
    if (!sel) return;
    sel.innerHTML = '';
    localSongs.forEach(function (it) {
      var o = document.createElement('option');
      o.value = it.id;
      o.textContent = it.title + (it.isVideo ? ' (video)' : '');
      sel.appendChild(o);
    });
    if (!localSongs.length) {
      var o2 = document.createElement('option');
      o2.value = '';
      o2.textContent = '(tidak ada lagu lokal)';
      sel.appendChild(o2);
    }
    refreshLocalFolderInfo();
  }
  /* Nama folder buat broadcast ke HP. v1.4.7: folder pilihan sudah
     tidak ada lagi (daftar lagu cuma dari folder unduhan), jadi
     namanya hampir selalu kosong. */
  function refreshLocalFolderInfo() {
    var b = localBridge();
    if (!b || !b.localFolderInfo) return;
    try {
      var info = JSON.parse(b.localFolderInfo() || '{}');
      localFolderName = info.folder || info.mediaFolder || '';
    } catch (e) {}
  }
  function updateLocalUi() {
    var v = $('localSemiVal'); if (v) v.textContent = fmtSemi(localSemi);
    var vp = $('localSemiValP'); if (vp) vp.textContent = fmtSemi(localSemi);
    var st = $('localStatus');
    if (st) st.textContent = localPlaying
      ? 'Memutar: ' + localTitle + ' · nada ' + fmtSemi(localSemi) + ' · loop'
      : 'Berhenti · nada ' + fmtSemi(localSemi);
    var stp = $('localStatusP');
    if (stp) stp.textContent = localPlaying
      ? 'Memutar di TV: ' + localTitle + ' · nada ' + fmtSemi(localSemi)
      : 'Belum memutar · nada ' + fmtSemi(localSemi);
    /* Tombol "Tampilkan video" cuma muncul saat video lokal diputar
       dan layarnya sedang disembunyikan (diketuk). */
    var sv = $('btnLocalShowVideo');
    if (sv) sv.classList.toggle('hidden', !(localPlaying && localIsVideo));
  }
  function localSetSemi(n) {
    n = clampSemi(n);
    localSemi = n;
    var b = localBridge();
    if (b) { try { localSemi = b.localTranspose(n) | 0; } catch (e) {} }
    updateLocalUi();
    if (localPlaying) {
      var nx = $('nextTitle');
      if (nx) nx.textContent = 'File lokal · nada ' + fmtSemi(localSemi);
    }
    broadcast();
  }
  function stopLocal() {
    var b = localBridge();
    if (b) { try { b.localStop(); } catch (e) {} }
    localPlaying = false; localPaused = false; localId = null; localTitle = ''; localIsVideo = false;
    updateLocalUi();
    /* v1.4.10: lagu lokal berhenti -> balik ke layar tunggu. Aman
       di semua jalur: playNow() memanggil showTv('player') sesudah
       ini, resetSession() juga memanggil showTv('wait') sendiri. */
    showTv('wait');
  }

  /* ---------- Kontrol lagu lokal dari Remote HP ----------
     Tombol play/pause/next/prev/replay + bilah progres di Remote
     sekarang berlaku juga buat lagu download, mirip kontrol stream:
     dijeda (posisi dipertahankan), dilanjutkan, pindah lagu, loncat.
     Volume sudah berlaku buat keduanya dari dulu. */
  function pauseLocal() {
    var b = localBridge();
    if (b) { try { b.localPause(); } catch (e) {} }
    localPaused = true;
    broadcast();
  }
  function resumeLocal() {
    var b = localBridge();
    if (b) { try { b.localResume(); } catch (e) {} }
    localPaused = false;
    broadcast();
  }
  function localIndex() {
    for (var k = 0; k < localSongs.length; k++) {
      if (localSongs[k].id === localId) return k;
    }
    return -1;
  }
  function localPosition() {
    var b = localBridge();
    if (b && b.localState) {
      try {
        var st = JSON.parse(b.localState() || '{}');
        if (typeof st.position === 'number') return st.position;
      } catch (e) {}
    }
    return 0;
  }
  function localNext() {
    if (!localSongs.length) refreshLocalList(true);
    var i = localIndex();
    if (i < 0 || !localSongs.length) return;
    var n = localSongs[(i + 1) % localSongs.length];
    if (n) playLocal(n.id);
  }
  function localPrev() {
    if (!localSongs.length) refreshLocalList(true);
    var i = localIndex();
    if (i < 0 || !localSongs.length) return;
    if (localPosition() > 5) { localReplay(); return; }
    var p = localSongs[(i - 1 + localSongs.length) % localSongs.length];
    if (p) playLocal(p.id);
  }
  function localReplay() {
    var b = localBridge();
    if (b) { try { b.localSeekTo(0); b.localResume(); } catch (e) {} }
    localPaused = false;
    broadcast();
  }
  function localSeekTo(sec) {
    var b = localBridge();
    if (b) { try { b.localSeekTo(Math.max(0, sec | 0)); } catch (e) {} }
    broadcast();
  }
  /* Hapus file unduhan yang dipilih di modal TV. Dua ketuk: ketuk
     pertama bersiap (tombol berubah), ketuk kedua dalam 5 detik
     benar-benar menghapus file di TV. Cuma file unduhan yang bisa
     dihapus. */
  var localDelArmed = false, localDelTimer = null;
  function deleteSelectedLocal() {
    var sel = $('localSongSel');
    var btn = $('btnLocalDelete');
    if (!sel || !sel.value) return;
    var id = sel.value;
    var it = null;
    for (var i = 0; i < localSongs.length; i++) {
      if (localSongs[i].id === id) it = localSongs[i];
    }
    if (!it || it.source !== 'download') {
      var st = $('localStatus');
      if (st) st.textContent = 'Hanya file unduhan yang bisa dihapus.';
      return;
    }
    if (!localDelArmed) {
      localDelArmed = true;
      if (btn) btn.textContent = 'Yakin hapus?';
      if (localDelTimer) clearTimeout(localDelTimer);
      localDelTimer = setTimeout(function () {
        localDelArmed = false;
        if (btn) btn.textContent = 'Hapus';
      }, 5000);
      return;
    }
    if (localDelTimer) { clearTimeout(localDelTimer); localDelTimer = null; }
    localDelArmed = false;
    if (btn) btn.textContent = 'Hapus';
    if (localPlaying && localId === id) stopLocal();
    var b = localBridge();
    var ok = false;
    if (b && b.localDeleteDownload) {
      try { ok = !!JSON.parse(b.localDeleteDownload(id) || '{}').ok; } catch (e) {}
    }
    var st2 = $('localStatus');
    if (st2) st2.textContent = ok ? 'File dihapus: ' + it.title : 'File gagal dihapus.';
    refreshLocalList();
    updateLocalUi();
    broadcast();
  }
  function playLocal(id) {
    var b = localBridge();
    if (!b) return;
    /* lagu lokal = mode terpisah: matikan dulu player YouTube, dan
       batalkan pemuatan stream yang tertunda supaya tidak mulai
       sendiri sesudahnya. */
    pendingVideo = null;
    if (player && playerReady) { try { player.stopVideo(); } catch (e) {} }
    playing = false;
    var ok = false;
    try { ok = !!b.localPlay(id); } catch (e) {}
    if (!ok) {
      var st = $('localStatus');
      if (st) st.textContent = 'Gagal memutar file lokal.';
      return;
    }
    /* v1.4.10: lagu stream yang sedang jalan diganti lagu lokal.
       Simpan ke history seperti playNow, lalu kosongkan current
       supaya status tayang dan now bar tidak ketimpa judul stream. */
    if (current) history.push(current);
    current = null;
    localPlaying = true; localPaused = false; localId = id;
    localTitle = '';
    localIsVideo = false;
    for (var i = 0; i < localSongs.length; i++) {
      if (localSongs[i].id === id) {
        localTitle = localSongs[i].title;
        localIsVideo = !!localSongs[i].isVideo;
      }
    }
    try { b.localTranspose(localSemi); } catch (e) {}
    updateLocalUi();
    /* v1.4.10: selama lagu lokal diputar, layar TV menampilkan layar
       player (judul lagu lokal di now bar), bukan halaman QR. Jadi
       kalau lapisan video sempat tersembunyi, yang terlihat adalah
       info lagu, bukan QR pairing. */
    setNowTitle(localTitle);
    var nx = $('nextTitle'); if (nx) nx.textContent = 'File lokal · nada ' + fmtSemi(localSemi);
    showTv('player');
    broadcast();
  }
  function openLocalModal() {
    refreshLocalList();
    updateLocalUi();
    pollDownloadState();
    if (localDlPoll) clearInterval(localDlPoll);
    localDlPoll = setInterval(pollDownloadState, 1000);
    var m = $('localModal'); if (!m) return;
    m.classList.remove('hidden');
    var c = $('btnLocalClose'); if (c) c.focus();
  }
  function closeLocalModal() {
    var m = $('localModal'); if (m) m.classList.add('hidden');
    if (localDlPoll) { clearInterval(localDlPoll); localDlPoll = null; }
    showTvChrome(true);
  }

  /* ---------- Unduh video ke TV (MP4) ----------
     HP cuma memerintah (perintah 'download' lewat WebSocket); resolve
     stream + unduh dikerjakan TV sendiri di thread background
     (VideoDownloader). Progres datang dari native lewat
     __downloadProgress (live, bukan cuma status akhir), diteruskan
     ke HP lewat broadcast state. Daftar unduhan = file di folder
     download TV, jadi tidak hilang walau HP sempat putus. */
  var lastDownload = { state: 'idle' };
  var dlLastBcAt = 0, dlLastBcPct = -1;
  var localDlPoll = null; // polling state saat modal File Lokal dibuka
  function dlProgressText(d) {
    if (!d || d.state !== 'downloading') return '';
    var pct = (d.total > 0) ? Math.floor(d.downloaded * 100 / d.total) : 0;
    var mb = fmtSize(d.downloaded) + (d.total > 0 ? ' / ' + fmtSize(d.total) : '');
    return (d.total > 0 ? pct + '% · ' : '') + mb;
  }
  /* Bukti isi file saat selesai: ukuran potongan video + audio yang
     digabung TV. Kalau Video 0 MB, file-nya memang cuma suara. */
  function dlDoneSizes(d) {
    if (!d || !d.videoBytes) return '';
    var s = ' · Video ' + fmtSize(d.videoBytes);
    if (d.audioBytes > 0) s += ' + Audio ' + fmtSize(d.audioBytes);
    return s;
  }
  /* Bar + teks progres di modal File Lokal TV. */
  function updateDownloadUi() {
    var d = lastDownload;
    var wrap = $('localDownloadProgress');
    var bar = $('localDownloadProgressBar');
    var txt = $('localDownloadProgressText');
    var st = $('localDownloadStatus');
    if (d.state === 'downloading') {
      if (wrap) wrap.classList.remove('hidden');
      var pct = (d.total > 0) ? Math.floor(d.downloaded * 100 / d.total) : 0;
      if (bar) bar.style.width = (d.total > 0 ? pct : 0) + '%';
      if (txt) txt.textContent = dlProgressText(d);
      if (st) st.textContent = 'Mengunduh ke TV: ' + (d.title || '') + ' · ' + dlProgressText(d);
    } else {
      if (wrap) wrap.classList.add('hidden');
      if (bar) bar.style.width = '0%';
      if (txt) txt.textContent = '';
      if (st) {
        if (d.state === 'done') st.textContent = 'Selesai diunduh: ' + (d.title || d.file || '') + dlDoneSizes(d) + ', sudah ada di daftar.';
        else if (d.state === 'failed') st.textContent = 'Unduhan gagal, ketuk unduh lagi.';
        else st.textContent = '';
      }
    }
  }
  /* Satu pintu masuk semua kabar progres (push native + polling
     modal): update UI, kirim ke HP (throttle supaya WS tidak
     dibanjiri tiap potongan kecil), daftar di-scan ulang kalau
     unduhan selesai. */
  function applyDownloadProgress(d) {
    if (!d || typeof d !== 'object') return;
    var prevState = lastDownload.state;
    lastDownload = d;
    updateDownloadUi();
    if (d.state === 'done') {
      refreshLocalList();
      broadcast();
      return;
    }
    if (d.state === 'failed') { broadcast(); return; }
    if (d.state === 'downloading') {
      var pct = (d.total > 0) ? Math.floor(d.downloaded * 100 / d.total) : -1;
      var now = Date.now();
      if (prevState !== 'downloading' || pct !== dlLastBcPct || now - dlLastBcAt >= 1500) {
        dlLastBcAt = now; dlLastBcPct = pct;
        broadcast();
      }
    }
  }
  /* Dipanggil native (MainActivity) tiap progres berubah + saat
     selesai/gagal. */
  window.__downloadProgress = function (d) { applyDownloadProgress(d); };
  /* Baca state unduhan langsung dari native (dipakai polling modal
     + sinkronisasi ulang saat Remote sambung lagi). */
  function pollDownloadState() {
    var b = localBridge();
    if (!b || !b.localDownloadState) return;
    try {
      var d = JSON.parse(b.localDownloadState() || '{}');
      if (d && d.state) applyDownloadProgress(d);
    } catch (e) {}
  }
  /* Perintah unduh dari HP sampai ke halaman TV: teruskan ke native. */
  function startLocalDownload(videoId, title) {
    var b = localBridge();
    if (!b || !b.localDownload) {
      /* TV belum siap (atau versi TV lama tanpa bridge unduh):
         jangan diam — laporkan gagal supaya HP tidak menggantung. */
      lastDownload = { state: 'failed', videoId: videoId, title: title || '',
        error: 'error', message: 'TV belum siap, coba lagi sebentar lagi.' };
      updateDownloadUi();
      broadcast();
      return;
    }
    try {
      var r = JSON.parse(b.localDownload(videoId, title || '') || '{}');
      if (!r.ok) {
        lastDownload = { state: 'failed', videoId: videoId, title: title || '',
          error: r.reason || 'error',
          message: r.reason === 'busy' ? 'TV sedang mengunduh lagu lain, tunggu selesai dulu.'
            : 'Unduhan tidak bisa dimulai.' };
        updateDownloadUi();
        broadcast();
        return;
      }
      lastDownload = { state: 'downloading', videoId: videoId, title: title || '', downloaded: 0, total: -1 };
      updateDownloadUi();
      broadcast();
    } catch (e) {
      lastDownload = { state: 'failed', videoId: videoId, title: title || '', error: 'error', message: 'Unduhan tidak bisa dimulai.' };
      updateDownloadUi();
      broadcast();
    }
  }

  /* Overlay TV saat lagu diputar: tampil 5 detik, lalu tenggelam
     (fade + geser turun, CSS .chrome-hidden). Muncul lagi 5 detik
     saat navigasi D-pad, ketuk layar, atau keadaan berubah (lagu
     ganti, antrean berubah, nada berubah, mic berubah, jeda/lanjut).
     Selama tenggelam fokus dilepas dan pointer-events mati, jadi
     tidak menelan klik/fokus yang menghalangi video; Keluar/Nada
     dimunculkan lagi dengan remot (tekanan pertama hanya
     memunculkan + memfokuskan Nada, tidak langsung mengaktifkan). */
  var chromeTimer = null, chromeSig = null, chromeMicOn = false;
  function playerVisible() {
    var p = $('playerScreen');
    return !!(p && !p.classList.contains('hidden'));
  }
  function anyModalOpen() {
    var ms = document.querySelectorAll('.about-modal');
    for (var i = 0; i < ms.length; i++) {
      if (!ms[i].classList.contains('hidden')) return true;
    }
    return false;
  }
  function hideTvChrome() {
    chromeTimer = null;
    if (!playerVisible()) return;
    var tv = $('tvView'); if (tv) tv.classList.add('chrome-hidden');
    var bar = $('nowBar');
    if (bar && document.activeElement && bar.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }
  function showTvChrome(focusBtn) {
    if (MODE !== 'tv' || !playerVisible()) return;
    var tv = $('tvView'); if (tv) tv.classList.remove('chrome-hidden');
    if (chromeTimer) clearTimeout(chromeTimer);
    chromeTimer = setTimeout(hideTvChrome, 5000);
    if (focusBtn) {
      var b = $('btnLocalPlayer');
      if (b) { try { b.focus(); } catch (e) {} }
    }
  }
  function chromeStateSig() {
    return [current ? (current.videoId + '|' + current.title) : '',
      queue.length, queue.length ? queue[0].title : '',
      localPlaying ? localTitle : '', localSemi, playing, localPaused,
      chromeMicOn].join('~');
  }
  function chromeStateChanged() {
    var sig = chromeStateSig();
    if (sig === chromeSig) return;
    var first = chromeSig === null;
    chromeSig = sig;
    if (!first && playerVisible()) showTvChrome(false);
  }

  function showTv(id) {
    $('waitScreen').classList.toggle('hidden', id !== 'wait');
    $('playerScreen').classList.toggle('hidden', id !== 'player');
    if (id === 'player') {
      chromeSig = chromeStateSig();
      showTvChrome(false);
    } else {
      if (chromeTimer) { clearTimeout(chromeTimer); chromeTimer = null; }
      var tv = $('tvView'); if (tv) tv.classList.remove('chrome-hidden');
    }
    lyricApplyVisual();
    lyricEnsureSong();
  }

  /* HP terakhir putus: sesi selesai — matikan lagu, bersihkan antrean,
     balik ke menu awal (QR). Dipanggil saat server kirim peer_left,
     dan sebagai cadangan oleh polling /api/info kalau pesan itu kelewat. */
  function resetSession() {
    if (player && playerReady) {
      try { player.stopVideo(); }
      catch (e) { try { player.pauseVideo(); } catch (e2) {} }
    }
    pendingVideo = null;
    current = null; playing = false; position = 0; duration = 0;
    queue = []; history = [];
    if (localPlaying) stopLocal(); // Transpose: matikan pemutar lokal
    setMicBadge(false); // mic ikut mati saat sesi selesai
    showTv('wait');
    broadcast();
  }

  /* Indikator mic HP (v1.3.0): badge kecil di pojok layar TV. */
  function setMicBadge(on) {
    chromeMicOn = !!on;
    var b = $('micBadge');
    if (b) b.classList.toggle('hidden', !on);
    chromeStateChanged();
  }

  function loadYTApi() {
    if (MODE !== 'tv') return; // HP tidak boleh memuat pemutar media apa pun
    if (ytLoaded || window.YT) return;
    ytLoaded = true;
    var s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  }

  window.onYouTubeIframeAPIReady = function () {
    if (pendingVideo) createPlayer(pendingVideo);
  };

  function createPlayer(videoId) {
    pendingVideo = null;
    /* JANGAN PERNAH ada dua player di div yang sama: hancurkan dulu.
       Tanpa ini, player lama tetap jalan tapi tak terpegang (orphan),
       sementara `player` menunjuk ke player baru yang gagal init —
       semua perintah sesudahnya (ganti lagu, next, pause, seek) hilang. */
    if (player) { try { player.destroy(); } catch (e) {} player = null; playerReady = false; }
    player = new YT.Player('player', {
      videoId: videoId,
      playerVars: { autoplay: 1, controls: 0, fs: 0, rel: 0, modestbranding: 1, playsinline: 1 },
      events: {
        onReady: function (e) {
          playerReady = true;
          try { e.target.setVolume(volume); } catch (err) {}
          /* v1.4.10: lagu lokal sedang jalan -> jangan autoplay stream.
             Player ini dibuat untuk lagu stream yang sudah dibatalkan
             saat lagu lokal diputar. */
          if (localPlaying) return;
          e.target.playVideo();
          /* lagu yang diminta saat player masih init: putar sekarang */
          if (pendingVideo) { var v = pendingVideo; pendingVideo = null; loadVideoByIdSafe(v); }
        },
        onStateChange: function (e) {
          /* v1.4.10: stopVideo() dari playLocal memicu ENDED juga.
             Kalau lagu lokal sedang jalan, jangan lanjut ke antrean
             stream, kalau tidak stream hidup lagi di atas lagu lokal. */
          if (e.data === YT.PlayerState.ENDED) { if (!localPlaying) playNext(); }
          else if (e.data === YT.PlayerState.PLAYING) { playing = true; broadcast(); }
          else if (e.data === YT.PlayerState.PAUSED) { playing = false; broadcast(); }
        },
        onError: function () { playNext(); }
      }
    });
  }

  function loadVideoByIdSafe(videoId) {
    try {
      player.loadVideoById(videoId);
    } catch (e) {
      /* player rusak: bangun ulang dari nol (destroy dulu di createPlayer) */
      createPlayer(videoId);
    }
  }

  function loadVideo(v) {
    if (!player) { pendingVideo = v.videoId; loadYTApi(); if (window.YT && window.YT.Player) createPlayer(v.videoId); return; }
    /* player ada tapi belum ready (internet lambat = init bisa makan detik):
       JANGAN panggil loadVideoById dulu — simpan, onReady yang eksekusi.
       Dulu di sini langsung dipanggil dan throw-nya bikin player ganda. */
    if (!playerReady) { pendingVideo = v.videoId; return; }
    loadVideoByIdSafe(v.videoId);
  }

  function playNow(v) {
    if (current) history.push(current);
    /* Transpose: lagu YouTube menggantikan pemutar lokal */
    if (localPlaying) stopLocal();
    current = v;
    playing = true;
    loadVideo(v);
    updateNowBar();
    showTv('player');
    broadcast();
  }

  function playNext() {
    if (queue.length > 0) { playNow(queue.shift()); return; }
    current = null; playing = false; position = 0; duration = 0;
    showTv('wait');
    broadcast();
  }

  function playPrev() {
    if (position > 5) { replay(); return; }
    if (history.length > 0) {
      /* v1.4.10: lagu stream sebelumnya diminta user -> lagu lokal
         yang sedang jalan berhenti dulu. */
      if (localPlaying) stopLocal();
      if (current) queue.unshift(current);
      var prev = history.pop();
      current = prev;
      loadVideo(prev);
      updateNowBar();
      broadcast();
      return;
    }
    replay();
  }

  function replay() {
    /* v1.4.10: ulang lagu stream -> lagu lokal berhenti dulu, kalau
       memang ada player stream. Tanpa player, tidak ada yang
       diulang dan lagu lokal dibiarkan jalan. */
    if (localPlaying && player) stopLocal();
    if (player && playerReady) { try { player.seekTo(0, true); player.playVideo(); } catch (e) {} }
    position = 0; playing = true; broadcast();
  }

  function updateNowBar() {
    chromeStateChanged();
    if (!current) return;
    setNowTitle(current.title);
    $('nextTitle').textContent = queue.length > 0 ? 'Berikutnya: ' + queue[0].title : 'Antrean kosong, tambah lagu dari HP';
  }

  function broadcast() {
    updateNowBar();
    /* Daftar lagu lokal dikirim ke HP cuma kalau ada perubahan
       (scan ulang / ganti folder), supaya broadcast tiap detik
       tidak membawa daftar yang sama berulang-ulang. */
    var includeSongs = localSongsRev !== localSongsSentRev;
    if (includeSongs) localSongsSentRev = localSongsRev;
    /* State unduhan selalu dibaca dari native (bukan ingatan
       halaman), supaya Remote yang baru sambung langsung dapat
       progres yang benar, dan unduhan yang jalan terus terlihat
       walau HP sempat putus. */
    var dl = lastDownload;
    var lp = null;
    try {
      var lb0 = localBridge();
      if (lb0 && lb0.localDownloadState) {
        var ds = JSON.parse(lb0.localDownloadState() || '{}');
        if (ds && ds.state) { dl = ds; lastDownload = ds; }
      }
      /* Posisi + durasi lagu lokal buat bilah progres Remote. */
      if (lb0 && lb0.localState) {
        try { lp = JSON.parse(lb0.localState() || '{}'); } catch (e2) {}
      }
    } catch (e) {}
    send({ type: 'state', current: current, queue: queue, playing: playing,
           position: position, duration: duration, volume: volume,
           lyric: { mode: lyricSet.mode, style: lyricSet.style,
                    color: lyricSet.color, bg: lyricSet.bg,
                    delay: lyricDelay(), status: lyricStatus,
                    source: lyricSource, sourceIdx: lyricSourceIdx,
                    songKey: lyricSongKey },
           /* Transpose: status pemutar lokal buat Remote */
           local: { playing: localPlaying && !localPaused, paused: localPaused,
                    id: localId, title: localTitle,
                    semitones: localSemi, isVideo: localIsVideo,
                    position: (lp && typeof lp.position === 'number') ? lp.position : 0,
                    duration: (lp && typeof lp.duration === 'number') ? lp.duration : 0,
                    folder: localFolderName, download: dl,
                    songs: includeSongs ? localSongs.slice(0, 200) : undefined } });
  }

  function tvCommand(msg) {
    switch (msg.type) {
      case 'play':
        if (msg.videoId) playNow({ videoId: msg.videoId, title: msg.title || '', thumb: msg.thumb || '' });
        break;
      case 'queue_add':
        if (msg.videoId) { queue.push({ videoId: msg.videoId, title: msg.title || '', thumb: msg.thumb || '' }); broadcast(); }
        break;
      case 'pause':
        /* Lagu lokal jalan -> jeda lagu lokal; kalau tidak, jeda stream. */
        if (localPlaying) { pauseLocal(); break; }
        if (player && playerReady) { try { player.pauseVideo(); } catch (e) {} }
        playing = false; broadcast();
        break;
      case 'resume':
        /* Lagu lokal dijeda -> lanjutkan lagu lokal; kalau tidak,
           lanjutkan stream. */
        if (localPlaying) { resumeLocal(); break; }
        if (player && playerReady) { try { player.playVideo(); } catch (e) {} }
        playing = true; broadcast();
        break;
      case 'next':
        if (localPlaying) { localNext(); break; }
        playNext(); break;
      case 'prev':
        if (localPlaying) { localPrev(); break; }
        playPrev(); break;
      case 'replay':
        if (localPlaying) { localReplay(); break; }
        replay(); break;
      case 'seek':
        var s = parseFloat(msg.value);
        if (localPlaying) { if (!isNaN(s)) localSeekTo(s); break; }
        if (!isNaN(s) && player && playerReady) {
          try { player.seekTo(Math.max(0, s), true); } catch (e) {}
          position = Math.max(0, s); broadcast();
        }
        break;
      case 'volume':
        volume = Math.max(0, Math.min(100, parseInt(msg.value, 10) || 0));
        if (player && playerReady) {
          try { if (volume > 0) player.unMute(); } catch (e) {}
          try { player.setVolume(volume); } catch (e) {}
        }
        /* Transpose: volume musik ikut ke pemutar lokal */
        var lb = localBridge();
        if (lb) { try { lb.localVolume(volume); } catch (e) {} }
        broadcast();
        break;
      case 'queue_remove':
        var i = parseInt(msg.index, 10);
        if (!isNaN(i) && i >= 0 && i < queue.length) { queue.splice(i, 1); broadcast(); }
        break;
      case 'queue_clear':
        queue = []; broadcast();
        break;
      /* ---------- Transpose file lokal (bukan rilis) ---------- */
      case 'local_play':
        if (msg.id) playLocal(msg.id);
        break;
      case 'local_stop':
        if (localPlaying) { stopLocal(); broadcast(); }
        break;
      case 'transpose':
        localSetSemi(msg.value);
        break;
      case 'transpose_delta':
        localSetSemi(localSemi + (parseInt(msg.delta, 10) || 0));
        break;
      /* ---------- Unduh video ke TV (MP4) ---------- */
      case 'download':
        if (msg.videoId) startLocalDownload(msg.videoId, msg.title || '');
        break;
      case 'delete_download':
        /* Hapus file unduhan di TV (dari tab Download HP / modal TV):
           kalau file itu sedang diputar lokal, hentikan dulu. Daftar
           di-scan ulang lalu dikirim ke HP lewat broadcast. */
        if (msg.id) {
          if (localPlaying && localId === msg.id) stopLocal();
          var delB = localBridge();
          if (delB && delB.localDeleteDownload) {
            try { delB.localDeleteDownload(msg.id); } catch (e) {}
          }
          refreshLocalList(true);
          broadcast();
        }
        break;
      case 'lyric_settings':
        if (msg.mode === 'lirik' || msg.mode === 'video') lyricSet.mode = msg.mode;
        if (LYRIC_STYLES.indexOf(msg.style) >= 0) lyricSet.style = msg.style;
        if (LYRIC_COLORS.indexOf(msg.color) >= 0) lyricSet.color = msg.color;
        if (LYRIC_BGS.indexOf(msg.bg) >= 0) lyricSet.bg = msg.bg;
        if (msg.songKey && typeof msg.delay === 'number')
          lyricDelays[msg.songKey] = lyricClampDelay(msg.delay);
        lyricSaveStored();
        lyricApplyVisual();
        lyricEnsureSong();
        lyricRenderStage(true);
        broadcast();
        break;
      case 'lyric_next_source':
        lyricEnsureSong();
        if (!msg.songKey || msg.songKey === lyricSongKey) lyricNextSource();
        break;
      case 'get_state':
        /* Remote baru sambung (atau buka tab Download): baca ulang
           folder lokal dari disk, bukan cache — unduhan yang sudah
           selesai tetap muncul walau HP sempat putus. */
        refreshLocalList(true);
        broadcast();
        break;
    }
  }

  function initTv() {
    initLyric();
    $('tvView').classList.remove('hidden');
    showTv('wait');
    /* v1.4.8: popup donasi "Traktir Kopi" tiap aplikasi dibuka.
       Tutup -> kembali ke layar tunggu biasa; tidak muncul lagi
       sampai aplikasi dibuka ulang. */
    var dc = $('btnDonateClose');
    if (dc) dc.onclick = function () { var m = $('donateModal'); if (m) m.classList.add('hidden'); };
    var dm = $('donateModal');
    if (dm) dm.classList.remove('hidden');
    /* tombol Keluar: layar QR + bar bawah player, dua-duanya panggil
       bridge Android yang mematikan service lalu menutup aplikasi */
    var ex1 = $('btnExitWait'); if (ex1) ex1.onclick = exitApp;
    var ex2 = $('btnExitPlayer'); if (ex2) ex2.onclick = exitApp;
    var ab = $('btnAboutWait'); if (ab) ab.onclick = openAbout;
    /* Transpose file lokal: tombol + modal di layar tunggu dan
       tombol kecil di bar bawah player. Di browser biasa (tanpa bridge
       Android) tombolnya tetap ada tapi tidak memutar apa-apa. */
    var lw = $('btnLocalWait'); if (lw) lw.onclick = openLocalModal;
    var lp = $('btnLocalPlayer'); if (lp) lp.onclick = openLocalModal;
    /* Overlay 5 detik: D-pad/ketuk memunculkan lagi. Tekanan pertama
       saat tenggelam hanya memunculkan + fokus ke Nada, supaya Enter
       tidak langsung mengaktifkan Keluar yang tidak terlihat. */
    document.addEventListener('keydown', function (e) {
      if (!playerVisible() || anyModalOpen()) return;
      var tv = $('tvView');
      var hidden = tv && tv.classList.contains('chrome-hidden');
      var nav = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
        'Enter', ' ', 'MediaPlayPause', 'MediaPlay', 'MediaPause',
        'MediaNextTrack', 'MediaPreviousTrack'].indexOf(e.key) >= 0;
      if (!nav) return;
      if (hidden) {
        e.preventDefault();
        e.stopPropagation();
        showTvChrome(true);
      } else {
        showTvChrome(false);
        /* Navigasi fokus eksplisit Nada <-> Keluar: WebView TV lama
           tidak selalu punya spatial navigation, Keluar wajib
           terjangkau remot. */
        var ae = document.activeElement;
        if (ae && (ae.id === 'btnLocalPlayer' || ae.id === 'btnExitPlayer')) {
          if (e.key === 'ArrowRight' && ae.id === 'btnLocalPlayer') {
            e.preventDefault(); $('btnExitPlayer').focus();
          } else if (e.key === 'ArrowLeft' && ae.id === 'btnExitPlayer') {
            e.preventDefault(); $('btnLocalPlayer').focus();
          }
        }
      }
    }, true);
    var tap = $('playerTap');
    if (tap) tap.addEventListener('click', function () { showTvChrome(false); });
    var bar = $('nowBar');
    if (bar) bar.addEventListener('focusin', function () { showTvChrome(false); });
    var lc = $('btnLocalClose'); if (lc) lc.onclick = closeLocalModal;
    var lsv = $('btnLocalShowVideo');
    if (lsv) lsv.onclick = function () {
      var b = localBridge();
      if (b && b.localShowVideo) { try { b.localShowVideo(); } catch (e) {} }
    };
    var lplay = $('btnLocalPlay');
    if (lplay) lplay.onclick = function () {
      var sel = $('localSongSel');
      if (sel && sel.value) playLocal(sel.value);
    };
    var lstop = $('btnLocalStop'); if (lstop) lstop.onclick = function () { if (localPlaying) { stopLocal(); broadcast(); } };
    var ldel = $('btnLocalDelete'); if (ldel) ldel.onclick = deleteSelectedLocal;
    var ldown = $('btnLocalDown'); if (ldown) ldown.onclick = function () { localSetSemi(localSemi - 1); };
    var lup = $('btnLocalUp'); if (lup) lup.onclick = function () { localSetSemi(localSemi + 1); };
    var lreset = $('btnLocalReset'); if (lreset) lreset.onclick = function () { localSetSemi(0); };
    var tv = $('tvVersion'); if (tv) tv.textContent = 'v' + installedName();
    checkForUpdate(false); // cek update tiap aplikasi dibuka
    /* polling /api/info tiap detik: tampilkan kode pairing terbaru +
       hitung mundur rotasi QR, dan jadi cadangan kalau pesan peer_left
       kelewat saat WS TV sedang reconnect */
    function refreshQrInfo() {
      fetch('/api/info').then(function (r) { return r.json(); }).then(function (info) {
        if (info.code) {
          $('pairCode').textContent = String(info.code).split('').join(' ');
          if (info.code !== lastCode) {
            lastCode = info.code;
            $('qrImg').src = '/qr.png?t=' + Date.now();
          }
        }
        if (info.ip) $('waitIp').textContent = 'TV: ' + info.ip + ' · port ' + location.port;
        /* v1.3.9: server TV bisa pindah port WS kalau 8081 kepakai.
           /api/info selalu membawa wsPort aktual; pakai itu supaya
           halaman HP tetap nyambung walau port pindah. */
        if (typeof info.wsPort === 'number' && info.wsPort > 0 && info.wsPort !== WS_PORT) {
          WS_PORT = info.wsPort;
        }
        var cd = $('qrCountdown');
        if (cd) {
          if (info.phoneConnected) cd.textContent = 'HP terhubung — QR dijeda';
          else if (typeof info.codeExpiresIn === 'number') cd.textContent = 'QR baru dalam ' + info.codeExpiresIn + ' dtk';
          else cd.textContent = '';
        }
        if (!info.phoneConnected && hadPhone && current) {
          hadPhone = false;
          resetSession();
        }
      }).catch(function () {});
    }
    refreshQrInfo();
    setInterval(refreshQrInfo, 1000);
    // posisi player tiap 1 detik saat jalan
    setInterval(function () {
      if (player && playerReady && playing) {
        try {
          position = player.getCurrentTime() || 0;
          duration = player.getDuration() || 0;
        } catch (e) {}
        broadcast();
      } else if (localPlaying && !localPaused) {
        /* Lagu lokal jalan: kirim posisi ke HP tiap detik supaya
           bilah progres + waktu di Remote ikut jalan. */
        broadcast();
      }
    }, 1000);
    /* v1.3.4: kabari native kalau halaman TV sudah jalan, supaya layar
       tunggu native diganti WebView. Kalau WebView TV rusak/blank,
       panggilan ini tidak pernah sampai dan layar native tetap tampil. */
    if (window.Android && window.Android.onPageReady) {
      try { window.Android.onPageReady(); } catch (e) {}
    }
  }

  /* ================= MODE PHONE ================= */
  var lastState = null;
  var volDragging = false;

  /* ---------- Playlist tersimpan (v1.4.1) ----------
     Playlist = kumpulan lagu PILIHAN user yang tersimpan di HP
     (localStorage), BUKAN cerminan antrean TV. Aturannya:
     - Lagu masuk playlist saat user menekan tombol tambah di tab Musik:
       langsung disimpan saat itu juga, tidak menunggu gema
       state dari TV — jadi tetap ada walau koneksi putus.
     - Antrean TV yang mengecil saat lagu diputar TIDAK PERNAH
       menimpa playlist (bug v1.4.0: simpanan ketimpa antrean
       live yang menyusut, playlist terasa hilang).
     - Playlist TIDAK dikirim otomatis ke TV: cuma dikirim kalau
       user menekan tombol "Putar playlist" di tab Playlist.
     - "Putar playlist" = memainkan playlist: antrean TV
       dibersihkan dulu lalu diisi playlist, lagu pertama
       langsung diputar (anti ganda, tekan dua kali hasilnya
       sama). Tambah manual satu-satu dari tab Cari tetap bisa. */
  var PLAYLIST_KEY = 'karaokePlaylist.v1';
  var savedPlaylist = [];      // [{videoId, title, thumb}]
  var liveQueue = [];          // antrean TV terakhir dari state

  /* ---------- Unduhan MP4 ke TV ----------
     Daftar unduhan = file di folder download TV (datang lewat
     broadcast state, sumber "download"), BUKAN simpanan di HP:
     buka tab Download / sambung ulang selalu baca ulang dari TV,
     jadi daftar tidak hilang walau HP sempat putus. */
  var dlButtons = {};          // videoId -> tombol unduh di hasil pencarian
  var addButtons = {};         // videoId -> tombol + di hasil pencarian
  var phoneLocalSongs = [];    // daftar lagu lokal terakhir dari TV
  var lastDownloadP = { state: 'idle' }; // progres unduhan terakhir dari TV
  var pendingDl = null;      // unduhan yang baru diketuk tombol unduh, menunggu kabar TV
  var pendingDlTimer = null; // pengawas: TV diam 12 detik = beri tahu user

  function loadSavedPlaylist() {
    savedPlaylist = [];
    try {
      var raw = localStorage.getItem(PLAYLIST_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          savedPlaylist = arr.filter(function (it) { return it && it.videoId; })
            .map(function (it) { return { videoId: it.videoId, title: it.title || '', thumb: it.thumb || '' }; });
        }
      }
    } catch (e) {}
  }

  function storeSavedPlaylist() {
    try { localStorage.setItem(PLAYLIST_KEY, JSON.stringify(savedPlaylist)); } catch (e) {}
  }

  /* Tambah satu lagu ke playlist tersimpan (dedupe by videoId).
     Dipanggil saat user menekan tombol tambah — langsung simpan, jangan
     tunggu gema state dari TV. */
  function addToSavedPlaylist(it) {
    if (!it || !it.videoId) return false;
    for (var i = 0; i < savedPlaylist.length; i++) {
      if (savedPlaylist[i].videoId === it.videoId) return false;
    }
    savedPlaylist.push({ videoId: it.videoId, title: it.title || '', thumb: it.thumb || '' });
    storeSavedPlaylist();
    return true;
  }

  function inSavedPlaylist(videoId) {
    for (var i = 0; i < savedPlaylist.length; i++) {
      if (savedPlaylist[i].videoId === videoId) return true;
    }
    return false;
  }

  /* Ikon tambah menyala hijau selama lagu sudah masuk playlist/antrean
     tersimpan; mati redup kalau belum (state yang memang ada). */
  function updateAddButtons() {
    for (var vid in addButtons) {
      if (addButtons[vid]) addButtons[vid].classList.toggle('lit', inSavedPlaylist(vid));
    }
  }

  function removeFromSavedPlaylist(videoId) {
    for (var i = 0; i < savedPlaylist.length; i++) {
      if (savedPlaylist[i].videoId === videoId) { savedPlaylist.splice(i, 1); storeSavedPlaylist(); return true; }
    }
    return false;
  }

  /* Cari indeks lagu di antrean TV (buat hapus/putar yang tepat —
     indeks baris playlist TIDAK SAMA dengan indeks antrean TV). */
  function findLiveIndex(videoId) {
    for (var i = 0; i < liveQueue.length; i++) {
      if (liveQueue[i].videoId === videoId) return i;
    }
    return -1;
  }

  function clearSavedPlaylist() {
    savedPlaylist = [];
    try { localStorage.removeItem(PLAYLIST_KEY); } catch (e) {}
  }

  function setPlaylistStatus(t) { var el = $('playlistStatus'); if (el) el.textContent = t || ''; }

  /* Daftar yang tampil di tab Playlist = playlist tersimpan,
     terhubung atau tidak. Antrean TV yang sedang jalan hanya
     tampil sebagai baris status di bawah (v1.4.0 dulu menampilkan
     antrean TV saat terhubung — begitu antrean kosong karena lagu
     habis / sesi reset, playlist terasa hilang padahal simpanannya
     ada). */
  function renderPlaylist() {
    var list = $('queueList');
    $('queueCount').textContent = savedPlaylist.length;
    var tabCount = $('tabPlaylistCount');
    if (tabCount) { tabCount.textContent = savedPlaylist.length; tabCount.classList.toggle('hidden', !savedPlaylist.length); }
    updateAddButtons();
    list.innerHTML = '';
    if (!savedPlaylist.length) {
      var empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'Playlist kosong. Cari lagu di tab Musik lalu ketuk tombol tambah.';
      list.appendChild(empty);
    } else {
      savedPlaylist.forEach(function (it, idx) {
        var row = document.createElement('div');
        row.className = 'queue-item';
        var img = document.createElement('img');
        img.src = it.thumb || '';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        var t = document.createElement('div');
        t.className = 'result-title';
        t.textContent = (idx + 1) + '. ' + it.title;
        t.style.flex = '1';
        var rm = document.createElement('button');
        rm.className = 'queue-remove';
        rm.innerHTML = icon('close'); rm.title = 'Hapus dari playlist'; rm.setAttribute('aria-label', 'Hapus dari playlist');
        rm.onclick = function (ev) {
          ev.stopPropagation();
          /* hapus dari simpanan; kalau lagu itu juga ada di antrean
             TV, hapus juga dari sana supaya tidak ikut keputar */
          removeFromSavedPlaylist(it.videoId);
          if (wsOk) {
            var li = findLiveIndex(it.videoId);
            if (li >= 0) send({ type: 'queue_remove', index: li });
          }
          renderPlaylist();
        };
        row.appendChild(img); row.appendChild(t); row.appendChild(rm);
        /* ketuk baris = putar lagu itu sekarang (tetap di playlist) */
        row.onclick = function () {
          if (!wsOk) { setPlaylistStatus('Belum terhubung ke TV. Sambungkan dulu (scan QR).'); return; }
          var li2 = findLiveIndex(it.videoId);
          if (li2 >= 0) send({ type: 'queue_remove', index: li2 });
          send({ type: 'play', videoId: it.videoId, title: it.title, thumb: it.thumb });
          setSearchStatus('Memutar dari playlist: ' + it.title);
        };
        list.appendChild(row);
      });
    }
    /* baris status: apa yang sedang terjadi di TV (kalau terhubung) */
    if (wsOk) {
      var live = liveQueue.length ? 'Antrean TV: ' + liveQueue.length + ' lagu menunggu.' : 'Antrean TV kosong.';
      var now = (lastState && lastState.current && lastState.current.title)
        ? ' Sedang memutar: ' + lastState.current.title : '';
      setPlaylistStatus(savedPlaylist.length
        ? 'Tersimpan di HP (' + savedPlaylist.length + ' lagu). ' + live + now
        : live + now);
    } else {
      setPlaylistStatus(savedPlaylist.length
        ? 'Tersimpan di HP, belum dikirim ke TV. Sambungkan ke TV lalu ketuk "Putar playlist".'
        : '');
    }
  }

  /* ---------- Tab Download (unduhan MP4 di TV) ----------
     Daftar = file sumber "download" dari daftar lagu TV terakhir.
     Dibaca ulang tiap tab dibuka (get_state) dan tiap broadcast
     membawa daftar baru, jadi tetap benar walau HP sempat putus.
     Ketuk file = putar lokal di TV (transpose tetap jalan). */
  function renderDownloads() {
    var list = $('downloadList');
    if (!list) return;
    var items = phoneLocalSongs.filter(function (it) { return it.source === 'download'; });
    var c = $('tabDownloadCount'); if (c) { c.textContent = items.length; c.classList.toggle('hidden', !items.length); }
    var dc = $('downloadCount'); if (dc) dc.textContent = items.length;
    list.innerHTML = '';
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = 'Belum ada unduhan. Ketuk ikon unduh di hasil pencarian untuk mengunduh video ke TV.';
      list.appendChild(empty);
      return;
    }
    items.forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'queue-item';
      var wrap = document.createElement('div');
      wrap.style.flex = '1'; wrap.style.minWidth = '0';
      var t = document.createElement('div');
      t.className = 'result-title';
      t.textContent = it.title + (it.isVideo ? ' (video)' : '');
      var meta = document.createElement('div');
      meta.className = 'dl-size';
      meta.textContent = (it.size > 0 ? fmtSize(it.size) : '');
      wrap.appendChild(t); wrap.appendChild(meta);
      row.appendChild(wrap);
      /* Tombol hapus file dari TV. Dua ketuk: ketuk pertama bersiap
         (tombol berubah), ketuk kedua dalam 5 detik benar-benar
         menghapus. Daftar diperbarui lewat broadcast dari TV. */
      var del = document.createElement('button');
      del.className = 'result-del';
      del.innerHTML = icon('close'); del.setAttribute('aria-label', 'Hapus file dari TV');
      del.title = 'Hapus file dari TV';
      var delArmed = false, delTimer = null;
      del.onclick = function (ev) {
        ev.stopPropagation();
        if (!wsOk) { setSearchStatus('Belum terhubung ke TV. Sambungkan dulu (scan QR).'); return; }
        if (!delArmed) {
          delArmed = true;
          del.textContent = 'Yakin?';
          del.classList.add('armed');
          delTimer = setTimeout(function () {
            delArmed = false; del.innerHTML = icon('close'); del.classList.remove('armed');
          }, 5000);
          return;
        }
        if (delTimer) { clearTimeout(delTimer); delTimer = null; }
        delArmed = false;
        send({ type: 'delete_download', id: it.id });
        setSearchStatus('Menghapus: ' + it.title);
      };
      row.appendChild(del);
      row.onclick = function () {
        if (!wsOk) { setSearchStatus('Belum terhubung ke TV. Sambungkan dulu (scan QR).'); return; }
        send({ type: 'local_play', id: it.id });
        setSearchStatus('Memutar lokal: ' + it.title);
      };
      list.appendChild(row);
    });
  }

  /* Bar + teks progres unduhan di tab Download (live dari TV). */
  function updateDownloadTab() {
    var d = lastDownloadP || { state: 'idle' };
    var st = $('downloadStatus');
    var wrap = $('downloadProgress');
    var bar = $('downloadProgressBar');
    var txt = $('downloadProgressText');
    if (d.state === 'downloading') {
      if (wrap) wrap.classList.remove('hidden');
      var pct = (d.total > 0) ? Math.floor(d.downloaded * 100 / d.total) : 0;
      if (bar) bar.style.width = (d.total > 0 ? pct : 0) + '%';
      if (txt) txt.textContent = dlProgressText(d);
      if (st) st.textContent = 'Mengunduh ke TV: ' + (d.title || '') + ' · ' + dlProgressText(d);
    } else {
      if (wrap) wrap.classList.add('hidden');
      if (bar) bar.style.width = '0%';
      if (txt) txt.textContent = '';
      if (st) {
        if (d.state === 'done') st.textContent = 'Selesai diunduh: ' + (d.title || d.file || '') + dlDoneSizes(d) + ', sudah ada di daftar bawah.';
        else if (d.state === 'failed') st.textContent = 'Unduhan gagal, ketuk unduh lagi.';
        else st.textContent = '';
      }
    }
  }

  /* Tombol unduh di hasil pencarian mengikuti progres TV: yang sedang
     diunduh jadi ikon loader berputar dan tidak bisa ditekan dua kali. */
  function updateDlButtons() {
    var d = lastDownloadP || { state: 'idle' };
    for (var vid in dlButtons) {
      var btn = dlButtons[vid];
      if (!btn) continue;
      if (d.videoId === vid && d.state === 'downloading') {
        btn.disabled = true; btn.innerHTML = icon('loader', 'spin'); btn.classList.add('lit');
      } else if (d.videoId === vid && d.state === 'done') {
        btn.disabled = false; btn.innerHTML = icon('download'); btn.classList.add('lit');
      } else {
        btn.disabled = false; btn.innerHTML = icon('download'); btn.classList.remove('lit');
      }
    }
  }

  /* Putar playlist: antrean TV dibersihkan dulu lalu diisi ulang
     dari playlist, lagu pertama langsung diputar. Tekan dua kali
     hasilnya sama — tidak pernah menggandakan (bug v1.4.0: cuma
     queue_add tanpa clear dan tanpa play, jadi antrean menumpuk
     dan TV yang lagi idle tidak mulai memutar). */
  function playSavedPlaylist() {
    if (!savedPlaylist.length) { setPlaylistStatus('Playlist kosong, belum ada lagu tersimpan.'); return; }
    if (!wsOk) { setPlaylistStatus('Belum terhubung ke TV. Sambungkan dulu (scan QR), baru ketuk Putar playlist.'); return; }
    var items = savedPlaylist.slice();
    var rest = items.slice(1);
    setPlaylistStatus('Memutar playlist (' + items.length + ' lagu)…');
    send({ type: 'queue_clear' });
    setTimeout(function () {
      send({ type: 'play', videoId: items[0].videoId, title: items[0].title, thumb: items[0].thumb });
      if (!rest.length) { setPlaylistStatus('1 lagu diputar dari playlist.'); return; }
      rest.forEach(function (it, i) {
        setTimeout(function () {
          send({ type: 'queue_add', videoId: it.videoId, title: it.title, thumb: it.thumb });
          if (i === rest.length - 1) {
            setPlaylistStatus(items.length + ' lagu diputar dari playlist.');
          }
        }, i * 150);
      });
    }, 300);
  }

  /* ---------- Mic HP (v1.3.0) ---------- */
  /* Satu tombol ON/OFF, tanpa setting lain. ON = mic HP aktif, suara
     dikirim ke TV (keluar lewat speaker TV). OFF = pakai mic wireless
     beneran di sisi TV. Status asli datang dari native lewat
     window.__micState (izin ditolak / gagal jalan ikut dilaporkan). */
  var micOn = false, micBusy = false, micTimer = null;
  var micVol = 50; // volume mic 0-100%, default 50% (v1.3.1, dulu 100%)

  /* Kirim volume mic ke TV (server teruskan ke AudioTrack mic).
     Berlaku langsung saat mic ON; kalau mic OFF, nilainya disimpan
     di TV dan dipakai saat mic dinyalakan lagi. */
  function sendMicVolume() {
    send({ type: 'mic_vol', value: micVol });
  }

  function setMicUi(on, msg) {
    var b = $('btnMic');
    if (b) {
      b.innerHTML = icon('mic') + '<span>Mic HP: ' + (on ? 'ON' : 'OFF') + '</span>';
      b.classList.toggle('on', !!on);
    }
    var s = $('micStatus');
    if (s) s.textContent = msg || '';
  }

  function stopMicNative() {
    try {
      if (window.Android && window.Android.setMicOn) window.Android.setMicOn(false);
    } catch (e) {}
  }

  /* Dipanggil native (MainActivity) saat status mic berubah. */
  window.__micState = function (s) {
    micBusy = false;
    if (micTimer) { clearTimeout(micTimer); micTimer = null; }
    if (s === 'on') {
      micOn = true;
      setMicUi(true, 'Mic HP nyala — suaramu keluar dari speaker TV.');
    } else if (s === 'denied') {
      micOn = false;
      setMicUi(false, 'Izin mic ditolak. Nyalakan izin Mic di Pengaturan HP kalau mau pakai mic.');
    } else if (s === 'error') {
      micOn = false;
      setMicUi(false, 'Mic gagal jalan, coba lagi.');
    } else {
      micOn = false;
      setMicUi(false, '');
    }
  };

  function toggleMic() {
    if (micBusy) return;
    if (micOn) {
      /* OFF: langsung tampilkan OFF, native mematikan stream. */
      micOn = false;
      setMicUi(false, '');
      stopMicNative();
      return;
    }
    /* ON: tunggu konfirmasi native (izin / koneksi), jangan gantung. */
    if (!window.Android || !window.Android.setMicOn) {
      setMicUi(false, 'Mic belum didukung di versi ini.');
      return;
    }
    micBusy = true;
    setMicUi(false, 'Menyalakan mic…');
    if (micTimer) clearTimeout(micTimer);
    micTimer = setTimeout(function () {
      if (micBusy) { micBusy = false; setMicUi(false, 'Mic gagal jalan, coba lagi.'); }
    }, 5000);
    try { window.Android.setMicOn(true); sendMicVolume(); }
    catch (e) { micBusy = false; setMicUi(false, 'Mic gagal jalan, coba lagi.'); }
  }

  function setConn(ok, text) {
    var dot = $('connDot');
    if (dot) dot.className = 'conn-dot ' + (ok ? 'on' : 'off');
    var m = $('connMsg');
    if (m) m.textContent = text || (ok ? 'Terhubung ke TV' : 'Tidak terhubung');
  }

  function setSearchStatus(t) { var el = $('searchStatus'); if (el) el.textContent = t || ''; }

  function fetchTimeout(url, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms);
    return fetch(url, { signal: ctrl.signal }).finally(function () { clearTimeout(timer); });
  }

  /* Instance Invidious yang masih hidup (dicek 6 Nov 2026):
     - yt.chocolatemoo53.com (api=true, cors=true di registry resmi)
     - invidious.materialio.us (hasil JSON ok, tapi CORS-nya cuma
       mengizinkan origin sendiri -> dari HP langsung bakal gagal CORS,
       makanya pencarian utama lewat proxy server TV /api/search).
     Yang sudah MATI semua: vid.puffyan.us (timeout), inv.nadeko.net
     (API dimatikan, 403), yewtu.be (balikin HTML), piped.video +
     piped.adminforge.de (API mati). Piped sudah tidak dipakai. */
  var INVIDIOUS = ['https://yt.chocolatemoo53.com', 'https://invidious.materialio.us'];

  function pickThumb(thumbs) {
    if (!thumbs || !thumbs.length) return '';
    var best = thumbs[0];
    for (var i = 0; i < thumbs.length; i++) {
      var t = thumbs[i];
      var w = t.width || 0;
      if (w >= 200 && w <= 480) return t.url;
      if (w > (best.width || 0)) best = t;
    }
    return best.url || '';
  }

  function normInv(x) {
    return { videoId: x.videoId, title: x.title || '', channel: x.author || '',
             duration: x.lengthSeconds || 0, thumb: pickThumb(x.videoThumbnails) };
  }

  function showSearchResult(items) {
    if (items && items.length) {
      setSearchStatus(items.length + ' lagu ketemu. Ketuk untuk langsung putar, tombol tambah untuk masuk antrean.');
      renderResults(items);
      return true;
    }
    return false;
  }

  function doSearch() {
    var q = ($('searchInput').value || '').trim();
    if (!q) { setSearchStatus('Ketik judul lagu dulu.'); return; }
    if (!/karaoke/i.test(q)) q += ' karaoke';
    setSearchStatus('Mencari…');
    /* Skeleton shimmer selama menunggu hasil (tes UI 2026-12). */
    $('results').innerHTML = '';
    for (var si = 0; si < 4; si++) {
      var sk = document.createElement('div'); sk.className = 'skel-item';
      sk.innerHTML = '<div class="skel-thumb"></div><div class="skel-lines">' +
        '<div class="skel-line"></div><div class="skel-line short"></div></div>';
      $('results').appendChild(sk);
    }
    /* Jalur utama: proxy server TV (/api/search) — same-origin, bebas CORS,
       server yang fetch ke instance Invidious. Kalau proxy kosong/gagal,
       fallback ke fetch langsung dari HP (instance cadangan). */
    fetchTimeout('/api/search?q=' + encodeURIComponent(q), 20000)
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (d) {
        var arr = Array.isArray(d) ? d : [];
        var items = arr.filter(function (x) { return x.type === 'video' && x.videoId; }).map(normInv);
        if (showSearchResult(items)) return true;
        return searchChain(q).then(showSearchResult);
      })
      .catch(function () { return searchChain(q).then(showSearchResult); })
      .then(function (ok) {
        if (!ok) { $('results').innerHTML = ''; setSearchStatus('Pencarian gagal, cek internet / coba lagi.'); }
      });
  }

  function searchChain(q) {
    var chain = [];
    INVIDIOUS.forEach(function (base) {
      chain.push(function () {
        return fetchTimeout(base + '/api/v1/search?q=' + encodeURIComponent(q) + '&type=video', 8000)
          .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
          .then(function (d) {
            var arr = Array.isArray(d) ? d : [];
            return arr.filter(function (x) { return x.type === 'video' && x.videoId; }).map(normInv);
          });
      });
    });
    var p = Promise.resolve(null);
    chain.forEach(function (fn) {
      p = p.then(function (found) {
        if (found && found.length) return found;
        return fn().catch(function () { return null; }).then(function (items) {
          return (items && items.length) ? items : null;
        });
      });
    });
    return p.then(function (items) { return items || []; });
  }

  function renderResults(items) {
    var box = $('results');
    box.innerHTML = '';
    dlButtons = {}; // tombol unduh lama (hasil pencarian sebelumnya) dibuang
    addButtons = {};
    items.slice(0, 20).forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'result-item';
      var img = document.createElement('img');
      img.src = it.thumb || '';
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      var info = document.createElement('div');
      info.className = 'result-info';
      var t = document.createElement('div');
      t.className = 'result-title';
      t.textContent = it.title;
      var meta = document.createElement('div');
      meta.className = 'result-meta';
      meta.textContent = it.channel + (it.duration ? ' · ' + fmt(it.duration) : '');
      info.appendChild(t); info.appendChild(meta);
      var add = document.createElement('button');
      add.className = 'result-add';
      add.innerHTML = icon('plus'); add.setAttribute('aria-label', 'Tambah ke antrean');
      add.title = 'Tambah ke antrean';
      addButtons[it.videoId] = add;
      if (inSavedPlaylist(it.videoId)) add.classList.add('lit');
      add.onclick = function (ev) {
        ev.stopPropagation();
        var added = addToSavedPlaylist(it);
        if (wsOk) send({ type: 'queue_add', videoId: it.videoId, title: it.title, thumb: it.thumb });
        setSearchStatus(added
          ? (wsOk ? 'Ditambahkan ke antrean dan playlist: ' : 'Disimpan ke playlist (TV belum terhubung): ') + it.title
          : 'Sudah ada di playlist: ' + it.title);
        renderPlaylist();
      };
      /* Tombol unduh: TV yang mengunduh video ini sebagai MP4 ke
         folder download-nya; HP cuma memerintah. */
      var dl = document.createElement('button');
      dl.className = 'result-dl';
      dl.innerHTML = icon('download'); dl.setAttribute('aria-label', 'Unduh ke TV');
      dl.title = 'Unduh ke TV (MP4)';
      dlButtons[it.videoId] = dl;
      dl.onclick = function (ev) {
        ev.stopPropagation();
        if (!wsOk) { setSearchStatus('Belum terhubung ke TV. Sambungkan dulu (scan QR).'); return; }
        dl.disabled = true; dl.innerHTML = icon('loader', 'spin'); dl.classList.add('lit');
        send({ type: 'download', videoId: it.videoId, title: it.title });
        setSearchStatus('Mengunduh ke TV: ' + it.title);
        /* Unduhan yang dikirim tapi tidak pernah dikabari TV jangan
           menggantung: kalau 12 detik tidak ada kabar progres dari
           TV, beri tahu user dan jangan biarkan status lama. */
        if (pendingDlTimer) clearTimeout(pendingDlTimer);
        pendingDl = { videoId: it.videoId, title: it.title };
        pendingDlTimer = setTimeout(function () {
          pendingDlTimer = null;
          if (pendingDl && (!lastDownloadP || lastDownloadP.videoId !== pendingDl.videoId
              || lastDownloadP.state === 'idle')) {
            setSearchStatus('TV tidak merespon unduhan "' + pendingDl.title + '". Pastikan TV menyala dan tersambung, lalu ketuk tombol unduh lagi.');
            pendingDl = null;
          }
        }, 12000);
      };
      row.appendChild(img); row.appendChild(info); row.appendChild(dl); row.appendChild(add);
      row.onclick = function () {
        send({ type: 'play', videoId: it.videoId, title: it.title, thumb: it.thumb });
        setSearchStatus('Memutar: ' + it.title);
      };
      box.appendChild(row);
    });
    updateDlButtons();
  }

  function renderState(s) {
    lastState = s;
    /* Mode Lirik HP: posisi buat sinkron + adopsi setting dari TV
       (kecuali baru saja diubah di HP ini). */
    var locPos = s.local && (s.local.playing || s.local.paused);
    phonePosBase = locPos ? (s.local.position || 0) : (s.position || 0);
    phonePosAt = Date.now();
    phonePlaying = locPos ? !!s.local.playing : !!s.playing;
    if (s.lyric && Date.now() - lyricLocalChangeAt > 2000) {
      var changed = false;
      if ((s.lyric.mode === 'lirik' || s.lyric.mode === 'video') && s.lyric.mode !== lyricSet.mode) { lyricSet.mode = s.lyric.mode; changed = true; }
      if (LYRIC_STYLES.indexOf(s.lyric.style) >= 0 && s.lyric.style !== lyricSet.style) { lyricSet.style = s.lyric.style; changed = true; }
      if (LYRIC_COLORS.indexOf(s.lyric.color) >= 0 && s.lyric.color !== lyricSet.color) { lyricSet.color = s.lyric.color; changed = true; }
      if (LYRIC_BGS.indexOf(s.lyric.bg) >= 0 && s.lyric.bg !== lyricSet.bg) { lyricSet.bg = s.lyric.bg; changed = true; }
      if (changed) { lyricSaveStored(); lyricApplyVisual(); lyricRenderStage(true); }
    }
    lyricEnsureSong();
    if (s.lyric && typeof s.lyric.sourceIdx === 'number' && s.lyric.sourceIdx >= 0 &&
        s.lyric.songKey === lyricSongKey && s.lyric.sourceIdx !== lyricSourceIdx &&
        Date.now() - lyricLocalChangeAt > 2000)
      lyricGoToSource(s.lyric.sourceIdx);
    /* Transpose: panel file lokal di HP ikut status dari TV */
    var loc = s.local || null;
    if (loc) {
      var vp = $('localSemiValP'); if (vp) vp.textContent = fmtSemi(loc.semitones);
      var stp = $('localStatusP');
      if (stp) stp.textContent = loc.playing
        ? 'Memutar di TV · nada ' + fmtSemi(loc.semitones) + (loc.isVideo ? ' · video' : '')
        : (loc.paused ? 'Dijeda di TV · nada ' + fmtSemi(loc.semitones) : 'Belum memutar · nada ' + fmtSemi(loc.semitones));
      /* Judul lagu lokal yang sedang diputar (bukan pilihan dropdown:
         pilihan itu tidak berpengaruh ke lagu yang dimainkan). */
      var nt = $('localNowTitleP');
      if (nt) nt.textContent = (loc.playing || loc.paused) ? (loc.title || '') : 'Belum ada lagu lokal yang diputar';
      /* Daftar lagu datang dari TV cuma kalau ada perubahan (scan
         ulang / ganti folder); pilihan user dipertahankan. */
      if (loc.songs && Array.isArray(loc.songs)) {
        phoneLocalSongs = loc.songs.slice();
        renderDownloads();
      }
      if (typeof loc.folder === 'string') {
        var fi = $('localFolderInfoP');
        if (fi) fi.textContent = loc.folder ? ('Folder: ' + loc.folder) : 'Folder bawaan aplikasi';
      }
      /* Progres unduhan dari TV (live): tab Download + tombol unduh. */
      if (loc.download) {
        lastDownloadP = loc.download;
        updateDownloadTab();
        updateDlButtons();
        /* Kabar unduhan juga tampil di tab Cari (tempat tombol unduh
           ditekan): status di sana tadi cuma tebakan optimis, jadi
           kalau kabar asli datang, ganti dengan yang benar — progres
           live, selesai, atau gagal beserta alasannya. */
        if (pendingDl && loc.download.videoId === pendingDl.videoId) {
          if (pendingDlTimer) { clearTimeout(pendingDlTimer); pendingDlTimer = null; }
          if (loc.download.state === 'downloading') {
            setSearchStatus('Mengunduh ke TV: ' + (loc.download.title || pendingDl.title) + ' · ' + dlProgressText(loc.download));
          } else if (loc.download.state === 'done') {
            setSearchStatus('Selesai diunduh: ' + (loc.download.title || pendingDl.title) + ', ada di tab Download.');
            pendingDl = null;
          } else if (loc.download.state === 'failed') {
            setSearchStatus('Unduhan gagal, ketuk unduh lagi.');
            pendingDl = null;
          }
        }
      }
    }
    /* Kartu kontrol tampil buat stream maupun lagu download, isinya
       sama: judul, bilah progres + waktu, play/pause, next/prev,
       replay, volume. */
    var card = $('npCard');
    var homeEmpty = $('homeEmpty');
    var locActive = loc && (loc.playing || loc.paused);
    if (s.current || locActive) {
      card.classList.remove('hidden');
      if (homeEmpty) homeEmpty.classList.add('hidden');
      if (locActive) {
        $('npTitle').textContent = (loc.title || '') + (loc.paused ? ' (dijeda)' : '');
        var lp2 = loc.position || 0, ld2 = loc.duration || 0;
        $('npBar').style.width = (ld2 > 0 ? Math.min(100, (lp2 / ld2) * 100) : 0) + '%';
        $('npTime').textContent = fmt(lp2) + ' / ' + fmt(ld2);
        $('btnPlayPause').innerHTML = icon(loc.playing ? 'pause' : 'play');
        $('btnPlayPause').classList.toggle('playing', !!loc.playing);
      } else {
        $('npTitle').textContent = s.current.title || '';
        $('npBar').style.width = (s.duration > 0 ? Math.min(100, (s.position / s.duration) * 100) : 0) + '%';
        $('npTime').textContent = fmt(s.position) + ' / ' + fmt(s.duration);
        $('btnPlayPause').innerHTML = icon(s.playing ? 'pause' : 'play');
        $('btnPlayPause').classList.toggle('playing', !!s.playing);
      }
      /* jangan rebut slider saat user lagi geser: broadcast tiap detik
         sempat bikin jempol balik ke nilai lama, volume jadi susah diatur */
      if (typeof s.volume === 'number' && !volDragging) {
        $('volSlider').value = s.volume;
        $('volVal').textContent = s.volume;
      }
    } else {
      card.classList.add('hidden');
      if (homeEmpty) homeEmpty.classList.remove('hidden');
      $('btnPlayPause').innerHTML = icon('play');
      $('btnPlayPause').classList.remove('playing');
    }
    var q = s.queue || [];
    liveQueue = q;
    renderPlaylist();
  }

  function initPhone() {
    initLyric();
    $('phoneView').classList.remove('hidden');
    initTheme(); // tema Sistem/Gelap/Terang (v1.3.8)
    setConn(false, 'Menghubungkan ke TV…');
    /* Tes UI 2026-12: empat tab. Home = kontrol putar + volume +
       mic + transpose. Musik = cari lagu + hasil. Download =
       unduhan MP4 di TV. Playlist = antrean tersimpan di HP.
       State tiap tab (hasil cari, antrean, posisi scroll) tidak
       hilang saat pindah tab: DOM tidak dibuang, cuma disembunyikan. */
    var tabHome = $('tabHome'), tabCari = $('tabCari'), tabPlaylist = $('tabPlaylist'), tabDownload = $('tabDownload'), tabLirik = $('tabLirik');
    var tabBtnHome = $('tabBtnHome'), tabBtnCari = $('tabBtnCari'), tabBtnPlaylist = $('tabBtnPlaylist'), tabBtnDownload = $('tabBtnDownload'), tabBtnLirik = $('tabBtnLirik');
    var tabScroll = {}, tabNow = 'home';
    var tabOrder = ['home', 'cari', 'download', 'lirik', 'playlist'];
    function moveIndicator(name) {
      var ind = $('tabIndicator'); if (!ind) return;
      var idx = tabOrder.indexOf(name); if (idx < 0) idx = 0;
      ind.style.transform = 'translateX(' + (idx * 100) + '%)';
    }
    function showTab(name) {
      tabScroll[tabNow] = window.pageYOffset || 0;
      tabNow = name;
      if (tabHome) tabHome.classList.toggle('hidden', name !== 'home');
      if (tabCari) tabCari.classList.toggle('hidden', name !== 'cari');
      if (tabPlaylist) tabPlaylist.classList.toggle('hidden', name !== 'playlist');
      if (tabDownload) tabDownload.classList.toggle('hidden', name !== 'download');
      if (tabLirik) tabLirik.classList.toggle('hidden', name !== 'lirik');
      if (tabBtnHome) tabBtnHome.classList.toggle('active', name === 'home');
      if (tabBtnCari) tabBtnCari.classList.toggle('active', name === 'cari');
      if (tabBtnPlaylist) tabBtnPlaylist.classList.toggle('active', name === 'playlist');
      if (tabBtnDownload) tabBtnDownload.classList.toggle('active', name === 'download');
      if (tabBtnLirik) tabBtnLirik.classList.toggle('active', name === 'lirik');
      moveIndicator(name);
      window.scrollTo(0, tabScroll[name] || 0);
      if (name === 'download') {
        /* Buka tab Download = baca ulang daftar dari TV (bukan
           ingatan HP): unduhan yang sudah selesai tetap muncul
           walau HP sempat putus. */
        if (wsOk) send({ type: 'get_state' });
        renderDownloads();
        updateDownloadTab();
      }
    }
    if (tabBtnHome) tabBtnHome.onclick = function () { showTab('home'); };
    if (tabBtnCari) tabBtnCari.onclick = function () { showTab('cari'); };
    if (tabBtnPlaylist) tabBtnPlaylist.onclick = function () { showTab('playlist'); };
    if (tabBtnDownload) tabBtnDownload.onclick = function () { showTab('download'); };
    if (tabBtnLirik) tabBtnLirik.onclick = function () { showTab('lirik'); lyricEnsureSong(); lyricRenderStage(true); };
    moveIndicator('home');
    loadSavedPlaylist();
    renderPlaylist();
    $('btnDisconnect').onclick = disconnectTv;
    $('btnMic').onclick = toggleMic; // tombol mic HP (v1.3.0)
    /* slider volume mic: kirim langsung tiap geseran (tanpa debounce),
       sama seperti slider volume musik di bawah */
    var mv = $('micVolSlider');
    mv.addEventListener('input', function () {
      micVol = parseInt(this.value, 10);
      if (isNaN(micVol)) micVol = 50;
      micVol = Math.max(0, Math.min(100, micVol));
      $('micVolVal').textContent = micVol;
      sendMicVolume();
    });
    var abp = $('btnAboutPhone'); if (abp) abp.onclick = openAbout;
    var exp = $('btnExitPhone'); if (exp) exp.onclick = exitApp;
    var pv = $('phoneVersion'); if (pv) pv.textContent = 'v' + installedName();
    checkForUpdate(false); // cek update tiap aplikasi dibuka
    $('searchBtn').onclick = doSearch;
    $('searchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
    $('btnPlayPause').onclick = function () {
      if (!lastState) return;
      var lc = lastState.local;
      if (lc && lc.playing) { send({ type: 'pause' }); return; }
      if (lc && lc.paused) { send({ type: 'resume' }); return; }
      if (!lastState.current) return;
      send({ type: lastState.playing ? 'pause' : 'resume' });
    };
    /* Transpose file lokal: panel di HP kirim perintah nada ke TV.
       Tidak ada lagi tombol Putar/Stop di sini: lagu lokal diputar
       dari tab Download (ketuk file), nadanya diatur dari kartu ini. */
    var ldp = $('btnLocalDownP'); if (ldp) ldp.onclick = function () { send({ type: 'transpose_delta', delta: -1 }); };
    var lup2 = $('btnLocalUpP'); if (lup2) lup2.onclick = function () { send({ type: 'transpose_delta', delta: 1 }); };
    var lrp = $('btnLocalResetP'); if (lrp) lrp.onclick = function () { send({ type: 'transpose', value: 0 }); };
    $('btnNext').onclick = function () { send({ type: 'next' }); };
    $('btnPrev').onclick = function () { send({ type: 'prev' }); };
    $('btnReplay').onclick = function () { send({ type: 'replay' }); };
    /* Bersihkan = hapus antrean TV SEKALIGUS simpanan di HP. Kalau cuma
       antrean TV yang dibersihkan, simpanan lama akan muncul lagi. */
    $('btnClearQueue').onclick = function () { send({ type: 'queue_clear' }); clearSavedPlaylist(); };
    /* v1.4.1: tombol Putar playlist + hapus simpanan. */
    var playBtn = $('btnPlayPlaylist');
    if (playBtn) playBtn.onclick = playSavedPlaylist;
    var delBtn = $('btnDeleteSaved');
    if (delBtn) delBtn.onclick = function () {
      clearSavedPlaylist();
      renderPlaylist();
      setPlaylistStatus('Simpanan playlist dihapus. Antrean TV tidak berubah.');
    };
    /* ketuk bilah progres = loncat (seek) ke bagian lagu itu */
    $('npProgress').addEventListener('click', function (ev) {
      if (!lastState) return;
      var dur = 0;
      var lc = lastState.local;
      if (lc && (lc.playing || lc.paused) && lc.duration) dur = lc.duration;
      else if (lastState.current && lastState.duration) dur = lastState.duration;
      if (!dur) return;
      var r = this.getBoundingClientRect();
      var frac = (ev.clientX - r.left) / r.width;
      frac = Math.max(0, Math.min(1, frac));
      var sec = Math.floor(frac * dur);
      send({ type: 'seek', value: sec });
      setSearchStatus('Loncat ke ' + fmt(sec) + '.');
    });
    /* volume: kirim langsung tiap geseran (tanpa debounce), dan tandai
       saat jempol nempel di slider supaya broadcast tidak merebutnya */
    var vol = $('volSlider');
    vol.addEventListener('pointerdown', function () { volDragging = true; });
    vol.addEventListener('pointerup', function () { volDragging = false; });
    vol.addEventListener('pointercancel', function () { volDragging = false; });
    vol.addEventListener('change', function () { volDragging = false; });
    vol.addEventListener('input', function () {
      var v = parseInt(this.value, 10);
      $('volVal').textContent = v;
      send({ type: 'volume', value: v });
    });
  }

  function rescanQr() {
    if (window.Android && window.Android.rescan) { window.Android.rescan(); }
  }
  window.rescanQr = rescanQr;

  /* Keluar dari aplikasi TV: panggil bridge Android di MainActivity,
     yang mematikan service server lalu menutup activity. */
  function exitApp() {
    if (window.Android && window.Android.exitApp) { window.Android.exitApp(); }
  }
  window.exitApp = exitApp;

  /* ---------- Update di dalam aplikasi (v1.2.0, progress + Pasang otomatis v1.3.2) ---------- */
  /* version.json di repo adalah sumber versi terbaru. Aplikasi cek tiap
     dibuka; kalau ada yang baru, muncul dialog Update. Tombol Update
     download APK lewat DownloadManager, halaman web memantau progress
     tiap 500 ms (bar + persen di dialog), dan begitu download selesai
     installer sistem langsung dibuka otomatis. Tombol Pasang tetap ada
     sebagai cadangan kalau installer gagal kebuka sendiri. */
  var UPDATE_URL = 'https://raw.githubusercontent.com/khaliefk/karaoke/main/version.json';
  var pendingUpdate = null; // {version, code, url, notes} kalau ada update baru
  var updatePoll = null;      // interval pantau progress download
  var updateFinished = false; // sudah terminal (done/failed) untuk download ini
  var updateAutoFired = false; // installUpdate() otomatis sudah dipanggil

  function installedCode() {
    try {
      if (window.Android && window.Android.getVersionCode) return window.Android.getVersionCode() | 0;
    } catch (e) {}
    return 0;
  }

  function installedName() {
    try {
      if (window.Android && window.Android.getVersionName) {
        var v = window.Android.getVersionName();
        if (v) return v;
      }
    } catch (e) {}
    return APP_VERSION;
  }

  /* manual=true = dari tombol "Cek update" di About (tampilkan status).
     Diam kalau offline / tidak ada bridge / sudah versi terbaru. */
  function checkForUpdate(manual) {
    var statusEl = $('updateCheckStatus');
    function setStatus(t) { if (statusEl) statusEl.textContent = t || ''; }
    if (!window.Android || !window.Android.getVersionCode) {
      if (manual) setStatus('Tidak bisa cek update dari halaman ini.');
      return;
    }
    var installed = installedCode();
    if (!installed) {
      if (manual) setStatus('Tidak bisa cek update, versi aplikasi tidak terbaca.');
      return;
    }
    if (manual) setStatus('Mengecek update…');
    /* AbortController tidak ada di WebView lama; tanpa dia fetch tetap
       jalan, timeout manual di bawah yang memastikan status berakhir. */
    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) {}
    var settled = false;
    var timer = setTimeout(function () {
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      if (!settled) {
        settled = true;
        if (manual) setStatus('Tidak bisa cek update, cek internet lalu coba lagi.');
      }
    }, 8000);
    function done() { settled = true; clearTimeout(timer); }
    fetch(UPDATE_URL + '?t=' + Date.now(), ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (d) {
        if (settled) return;
        done();
        var code = parseInt(d.code, 10) || 0;
        if (code > installed) {
          pendingUpdate = {
            version: d.version || ('v' + code),
            code: code,
            url: MODE === 'tv' ? (d.tv || '') : (d.remote || ''),
            notes: d.notes || ''
          };
          if (!pendingUpdate.url) { if (manual) setStatus('Link update tidak tersedia.'); return; }
          if (manual) setStatus('Update tersedia: versi ' + pendingUpdate.version + '.');
          var dismissed = null;
          try { dismissed = window.localStorage.getItem('karaokeUpdateDismissed'); } catch (e) {}
          if (manual || String(code) !== dismissed) {
            /* Migrasi hanya untuk versi 1 (tanda tangan berganti, tidak
               bisa menimpa). Versi 2.x langsung download + pasang. */
            if (installed < 200) openMigrationModal();
            else openUpdateModal();
          }
        } else {
          if (manual) setStatus('Sudah versi terbaru (' + installedName() + ').');
        }
      }, function () {
        if (settled) return;
        done();
        if (manual) setStatus('Tidak bisa cek update, cek internet lalu coba lagi.');
      });
  }


  /* v1.4.12 (bridge): versi yang lebih baru dari versi 1 tidak bisa
     menimpa aplikasi ini (tanda tangan berganti), jadi arahkan ke
     halaman unduhan, bukan ke unduhan APK langsung. */
  function openMigrationModal() {
    var m = $('migrationModal'); if (!m) return;
    var am = $('aboutModal'); if (am) am.classList.add('hidden');
    var migOpen = $('btnMigrationOpen');
    if (migOpen) migOpen.onclick = function () {
      if (window.Android && window.Android.openExternal) window.Android.openExternal('https://karaoke.khaliefk.web.id');
      else window.open('https://karaoke.khaliefk.web.id', '_blank');
    };
    var migLater = $('btnMigrationLater');
    if (migLater) migLater.onclick = function () {
      closeMigrationModal();
      if (pendingUpdate) { try { window.localStorage.setItem('karaokeUpdateDismissed', String(pendingUpdate.code)); } catch (e) {} }
    };

  var um = $('updateModal'); if (um) um.classList.add('hidden');
    m.classList.remove('hidden');
    var b = $('btnMigrationOpen'); if (b) b.focus();
  }

  function closeMigrationModal() {
    var m = $('migrationModal'); if (m) m.classList.add('hidden');
  }

  function openUpdateModal() {
    var m = $('updateModal'); if (!m || !pendingUpdate) return;
    var am = $('aboutModal'); if (am) am.classList.add('hidden');
    $('updateTitle').textContent = 'Update tersedia';
    $('updateVersion').textContent = 'Versi ' + pendingUpdate.version + ' (yang terinstall ' + installedName() + ')';
    var n = $('updateNotes');
    n.textContent = pendingUpdate.notes || '';
    n.classList.toggle('hidden', !pendingUpdate.notes);
    if (!updatePoll) { // jangan reset kalau download sedang jalan
      $('updateStatus').textContent = '';
      hideUpdateProgress();
      setUpdateButton('update');
    }
    m.classList.remove('hidden');
    var b = $('btnUpdateNow'); if (b) b.focus(); // fokus ke Update (penting buat D-pad TV)
  }

  function closeUpdateModal(dismiss) {
    var m = $('updateModal'); if (m) m.classList.add('hidden');
    if (dismiss && pendingUpdate) {
      try { window.localStorage.setItem('karaokeUpdateDismissed', String(pendingUpdate.code)); } catch (e) {}
    }
  }

  function setUpdateProgress(pct, label) {
    var wrap = $('updateProgress'); if (!wrap) return;
    wrap.classList.remove('hidden');
    var bar = $('updateProgressBar');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    var t = $('updateProgressText'); if (t) t.textContent = label || '';
  }

  function hideUpdateProgress() {
    var wrap = $('updateProgress'); if (wrap) wrap.classList.add('hidden');
  }

  /* mode: 'update' | 'downloading' | 'install' | 'retry' */
  function setUpdateButton(mode) {
    var b = $('btnUpdateNow'); if (!b) return;
    if (mode === 'downloading') { b.textContent = 'Mengunduh…'; b.disabled = true; }
    else if (mode === 'install') { b.textContent = 'Pasang sekarang'; b.disabled = false; b.onclick = installUpdateNow; }
    else if (mode === 'retry') { b.textContent = 'Coba lagi'; b.disabled = false; b.onclick = doUpdate; }
    else { b.textContent = 'Update sekarang'; b.disabled = false; b.onclick = doUpdate; }
  }

  /* Tombol Pasang cadangan: buka lagi installer untuk APK yang sudah selesai di-download. */
  function installUpdateNow() {
    if (!window.Android || !window.Android.installUpdate) return;
    var ok = false;
    try { ok = !!window.Android.installUpdate(true); } catch (e) {}
    var st = $('updateStatus');
    if (st) st.textContent = ok ? 'Installer dibuka, ketuk Pasang.'
      : 'Installer tidak bisa dibuka. Coba lagi, atau pasang dari notifikasi download.';
  }

  function stopUpdatePoll() {
    if (updatePoll) { clearInterval(updatePoll); updatePoll = null; }
  }

  /* Download selesai: buka installer otomatis sekali, tombol Pasang tetap
     ada sebagai cadangan. Dipanggil polling dan callback native. */
  function onUpdateDone() {
    if (updateFinished) return;
    updateFinished = true;
    stopUpdatePoll();
    setUpdateProgress(100, 'Download selesai');
    setUpdateButton('install');
    var st = $('updateStatus');
    if (!updateAutoFired) {
      updateAutoFired = true;
      var ok = false;
      try { ok = !!(window.Android && window.Android.installUpdate && window.Android.installUpdate(false)); } catch (e) {}
      if (st) st.textContent = ok ? 'Download selesai. Installer dibuka, ketuk Pasang.'
        : 'Download selesai, tapi installer tidak terbuka otomatis. Ketuk Pasang sekarang.';
    } else if (st) {
      st.textContent = 'Download selesai. Installer dibuka, ketuk Pasang.';
    }
  }

  function onUpdateFailed() {
    if (updateFinished) return;
    updateFinished = true;
    stopUpdatePoll();
    var st = $('updateStatus');
    if (st) st.textContent = 'Download gagal. Cek internet lalu coba lagi.';
    setUpdateButton('retry');
  }

  function pollUpdateProgress() {
    if (!window.Android || !window.Android.getUpdateProgress) { stopUpdatePoll(); return; }
    var p = null;
    try { p = JSON.parse(window.Android.getUpdateProgress()); } catch (e) { return; }
    if (!p) return;
    if (p.state === 'done') { onUpdateDone(); return; }
    if (p.state === 'failed') { onUpdateFailed(); return; }
    if (p.state === 'downloading') {
      var pct = (p.total > 0) ? Math.floor(p.downloaded * 100 / p.total) : 0;
      setUpdateProgress(pct, p.total > 0 ? ('Mengunduh… ' + pct + '%') : 'Mengunduh…');
      var st = $('updateStatus');
      if (st) st.textContent = 'Mengunduh update…';
    }
  }

  /* Dipanggil native (cadangan polling) saat download selesai / gagal /
     installer gagal dibuka. */
  window.__updateState = function (state) {
    if (state === 'done' || state === 'installed') onUpdateDone();
    else if (state === 'failed') onUpdateFailed();
    else if (state === 'installFailed') {
      if (updateFinished) return;
      updateFinished = true;
      stopUpdatePoll();
      setUpdateProgress(100, 'Download selesai');
      setUpdateButton('install');
      var st = $('updateStatus');
      if (st) st.textContent = 'Download selesai, tapi installer tidak terbuka otomatis. Ketuk Pasang sekarang.';
    }
  };

  function doUpdate() {
    if (!pendingUpdate || !pendingUpdate.url) return;
    var st = $('updateStatus');
    if (window.Android && window.Android.canInstallUnknown && !window.Android.canInstallUnknown()) {
      if (st) st.textContent = 'Izinkan dulu install dari sumber tak dikenal, lalu ketuk Update lagi.';
      if (window.Android.openInstallSettings) window.Android.openInstallSettings();
      return;
    }
    if (window.Android && window.Android.startUpdate) {
      updateFinished = false;
      updateAutoFired = false;
      window.Android.startUpdate(pendingUpdate.url);
      setUpdateButton('downloading');
      setUpdateProgress(0, 'Mengunduh…');
      if (st) st.textContent = 'Mengunduh update…';
      stopUpdatePoll();
      if (window.Android.getUpdateProgress) {
        updatePoll = setInterval(pollUpdateProgress, 500);
      }
    }
  }
  window.checkForUpdate = checkForUpdate;

  /* ---------- About (TV + HP) ---------- */
  function openAbout() {
    var m = $('aboutModal'); if (!m) return;
    $('aboutTitle').textContent = MODE === 'tv' ? 'B.O.K TV' : 'B.O.K Remote';
    $('aboutVersion').textContent = 'Versi ' + installedName();
    var s = $('updateCheckStatus'); if (s) s.textContent = '';
    m.classList.remove('hidden');
    var c = $('btnAboutClose'); if (c) c.focus(); // fokus ke Tutup (penting buat D-pad TV)
  }
  function closeAbout() {
    var m = $('aboutModal'); if (m) m.classList.add('hidden');
  }
  window.openAbout = openAbout;
  window.closeAbout = closeAbout;

  /* ---------- dispatch ---------- */
  function onMsg(msg) {
    if (MODE === 'tv') {
      if (msg.type === 'state' || msg.type === 'hello') return; // dari TV sendiri / server
      if (msg.type === 'peer_left') { hadPhone = false; setMicBadge(false); resetSession(); return; }
      if (msg.type === 'mic') { setMicBadge(!!msg.on); return; } // indikator mic HP
      hadPhone = true; // perintah dari HP
      tvCommand(msg);
    } else {
      if (msg.type === 'state') renderState(msg);
      else if (msg.type === 'hello') send({ type: 'get_state' });
    }
  }

  if (MODE === 'tv') initTv(); else initPhone();
  /* tombol Tutup + ketuk area gelap di luar kartu = tutup dialog About */
  var bc = $('btnAboutClose'); if (bc) bc.onclick = closeAbout;
  var am = $('aboutModal');
  if (am) am.addEventListener('click', function (e) { if (e.target === am) closeAbout(); });
  var cu = $('btnCheckUpdate'); if (cu) cu.onclick = function () { checkForUpdate(true); };
  /* dialog Update: tombol Update / Nanti + ketuk area gelap = Nanti */
  var un = $('btnUpdateNow'); if (un) un.onclick = doUpdate;
  var ul = $('btnUpdateLater'); if (ul) ul.onclick = function () { closeUpdateModal(true); };
  var um = $('updateModal');
  if (um) um.addEventListener('click', function (e) { if (e.target === um) closeUpdateModal(true); });
  if (MODE === 'phone') connectWithWsPort(); else connect();
})();
