<div align="center">

<img src="docs/icon.png" alt="Ikon B.O.K" width="120">

# B.O.K (Best Of Karaoke)

### B.O.K TV + B.O.K Remote

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Versi](https://img.shields.io/badge/Versi-2.2.5-brightgreen.svg)](https://github.com/khaliefk/karaoke/releases/tag/v2.2.5)
[![Platform](https://img.shields.io/badge/Platform-Android%20TV%20%2B%20Android-blue.svg)](https://karaoke.khaliefk.web.id)
[![Unduh](https://img.shields.io/badge/Unduh-karaoke.khaliefk.web.id-orange.svg)](https://karaoke.khaliefk.web.id)

</div>

Dua aplikasi Android untuk karaoke di rumah. TV menampilkan video dan suara. HP jadi remote.

<p align="center">
  <img src="docs/screenshots/remote-home.jpg" alt="B.O.K Remote, sedang diputar" width="240">
  <img src="docs/screenshots/remote-musik.jpg" alt="B.O.K Remote, cari lagu" width="240">
  <img src="docs/screenshots/remote-lirik.jpg" alt="B.O.K Remote, mode lirik" width="240">
</p>

Preview TV, Mode Lirik:

<p align="center"><img src="docs/screenshots/tv-lirik.jpg" width="720" alt="B.O.K di TV, Mode Lirik"></p>

- **B.O.K TV** (`com.khalief.karaoke.tv`): layar display di TV. Video karaoke YouTube tampil fullscreen, suara keluar dari TV. Tidak ada menu di TV, cuma layar tunggu berisi QR dan kode 6 digit.
- **B.O.K Remote** (`com.khalief.karaoke.remote`): remote di HP. Cari lagu, pilih lagu, antrean, putar, jeda, lanjut, sebelumnya, berikutnya, putar ulang, dan volume. HP tidak memutar suara atau video sama sekali, semua suara dan video hanya di TV.

## APK

File jadi ada di `apks/`:

- `bok-tv.apk` (1.053.976 byte) - pasang di TV
- `bok-remote.apk` (374.200 byte) - pasang di HP

Versi 2.0.1 ditandatangani keystore rilis resmi. Versi 2 tidak bisa menimpa versi 1 karena tanda tangannya berbeda. Pengguna versi 1 hapus aplikasi lama dulu, lalu pasang B.O.K. Lagu hasil unduhan di TV ikut terhapus saat aplikasi lama dihapus.

## Cara pasang

Izinkan dulu pemasangan dari sumber tidak dikenal, baru pasang APK-nya:

- **Di TV** (Android TV / Google TV): Settings, lalu Device Preferences, Security & Restrictions, Unknown Sources. Nyalakan untuk aplikasi yang dipakai memasang APK (misal file manager atau browser).
- **Di HP**: Settings, Apps, akses khusus, Install aplikasi tak dikenal. Nyalakan untuk aplikasi yang dipakai memasang APK.

Salin APK ke perangkat lewat USB, file manager, atau kirim dari HP ke TV lewat aplikasi kirim file.

## Cara pakai

1. HP dan TV harus di WiFi yang sama. TV juga butuh internet, karena video diambil dari YouTube.
2. Buka **B.O.K TV** di TV. Layar tunggu muncul berisi QR besar dan kode 6 digit.
3. Buka **B.O.K Remote** di HP. Izinkan kamera kalau diminta, lalu arahkan kamera ke QR di TV.
4. Setelah terhubung, ketik judul lagu di kolom pencarian, lalu ketuk lagu untuk langsung diputar, atau ketuk tombol + untuk masuk antrean.
5. Kontrol lagu yang sedang jalan dari HP: jeda, lanjut, sebelumnya, berikutnya, putar ulang, dan geser volume. Antrean bisa dihapus satu-satu atau dibersihkan sekaligus.
6. Kalau koneksi putus atau ganti TV, ketuk "Scan Ulang QR TV" di HP.

Pencarian lagu tidak pakai API key. Aplikasi mencoba instance Invidious lalu Piped secara berantai sampai ada yang menjawab. Kalau semua gagal, muncul pesan "pencarian gagal, cek internet / coba lagi". Coba lagi beberapa detik kemudian.

Kode pairing hanya bisa dibaca layar TV sendiri. Perangkat lain di WiFi yang sama tidak bisa mengambilnya lewat jaringan, dan kode salah 5 kali mengunci perangkat itu 60 detik.

## Cara kerja

TV menjalankan server HTTP (port 8080) dan WebSocket (port 8081) di jaringan lokal. Halaman web yang sama dipakai dua mode: `?mode=tv` untuk TV dan `?mode=phone` untuk HP. Antrean dan status pemutar disimpan di halaman TV. HP hanya mengirim perintah lewat WebSocket, TV menyiarkan status balik ke HP. QR berisi alamat controller plus kode 6 digit, server TV memeriksa kode itu sebelum menerima koneksi HP.

## Build ulang

Gradle tidak bisa jalan di VM ini. Sandbox memblokir koneksi TCP antar proses Java, dan daemon Gradle butuh koneksi itu. Build memakai tool Android langsung lewat `build.sh`:

```bash
./build.sh
```

Hasilnya build rilis `apks/bok-tv.apk` dan `apks/bok-remote.apk`, ditandatangani keystore rilis. `FORCE_DEBUG=1 ./build.sh` menghasilkan build bridge versi 1 (`apks/karaoke-tv-debug.apk` dan `apks/karaoke-remote-debug.apk`) untuk pengguna lama.

Yang dibutuhkan: JDK 17 di `~/.local/jdk17` dan Android SDK (platform 34 + build-tools 34.0.0) di `~/.local/android-sdk`. Library ada di `libs/` (NanoHTTPD, Java-WebSocket, SLF4J, ZXing core). Hasil build masuk ke `apks/`.

## Unduh

- [B.O.K 2.2.5 di GitHub Releases](https://github.com/khaliefk/karaoke/releases/tag/v2.2.5) - bok-tv.apk untuk TV, bok-remote.apk untuk HP
- [karaoke.khaliefk.web.id](https://karaoke.khaliefk.web.id) - halaman unduhan resmi
- [v1.4.12](https://github.com/khaliefk/karaoke/releases/tag/v1.4.12) - versi terakhir dari versi 1, untuk pengguna lama yang belum pindah

## Lisensi

MIT. Bebas dipakai, diubah, dan disebar ulang, asalkan mencantumkan nama pemegang hak cipta dan teks lisensinya. Rincian ada di file `LICENSE`.
