#!/usr/bin/env python3
"""Verifikasi APK B.O.K tanpa Android SDK.

Dipakai di mesin build maupun di CI. Yang dicek:

  1. package, versionCode, versionName, minSdk, targetSdk dari AndroidManifest
     (biner AXML dibaca langsung, tidak butuh aapt).
  2. android:debuggable di <application> harus tidak ada.
  3. Skema tanda tangan: blok APK Signing Block (v2/v3) + META-INF (v1).
  4. Sidik jari sertifikat penanda tangan (SHA-256), dan apakah dua APK
     (tv + remote) ditandatangani kunci yang sama.
  5. Aset web di dalam APK (assets/app.js, index.html, style.css) harus
     identik byte-per-byte dengan sumber di repo - ini yang menangkap
     "APK-nya ketinggalan, sumbernya sudah diubah".

Contoh:
  tools/verify-apk.py apks/bok-tv.apk --expect-package com.khalief.karaoke.tv \\
      --expect-code 200 --assets tv/src/main/assets
  tools/verify-apk.py apks/bok-tv.apk apks/bok-remote.apk --same-signer
"""
import hashlib
import os
import struct
import sys
import zipfile

# ---------------------------------------------------------------- AXML

ANDROID_NS_RES = {
    0x0101021B: "versionCode",
    0x0101021C: "versionName",
    0x0101020C: "minSdkVersion",
    0x01010270: "targetSdkVersion",
    0x0101000F: "debuggable",
    0x01010001: "label",
    0x01010003: "name",
}


def _stringpool(buf, off):
    _typ, hsz, _sz = struct.unpack_from("<HHI", buf, off)
    cnt, _styc, flags, sstart, _systart = struct.unpack_from("<IIIII", buf, off + 8)
    offsets = struct.unpack_from("<%dI" % cnt, buf, off + hsz)
    base = off + sstart
    utf8 = bool(flags & 0x100)
    out = []
    for o in offsets:
        p = base + o
        if utf8:
            n = buf[p]
            p += 1
            if n & 0x80:
                p += 1
            m = buf[p]
            p += 1
            if m & 0x80:
                m = ((m & 0x7F) << 8) | buf[p]
                p += 1
            out.append(buf[p:p + m].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", buf, p)[0]
            p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", buf, p)[0]
                p += 2
            out.append(buf[p:p + 2 * n].decode("utf-16-le", "replace"))
    return out


def read_manifest(path):
    """Kembalikan list (elemen, {atribut: nilai}) dari AndroidManifest biner."""
    buf = zipfile.ZipFile(path).read("AndroidManifest.xml")
    _typ, hsz, total = struct.unpack_from("<HHI", buf, 0)
    off = hsz
    strings, resmap, elements = [], [], []
    while off < total:
        ctype, chsz, csize = struct.unpack_from("<HHI", buf, off)
        if ctype == 0x0001:
            strings = _stringpool(buf, off)
        elif ctype == 0x0180:
            resmap = list(struct.unpack_from("<%dI" % ((csize - chsz) // 4), buf, off + chsz))
        elif ctype == 0x0102:  # START_ELEMENT
            _ns, name, astart, asize, acount = struct.unpack_from("<IIHHH", buf, off + 16)
            el = strings[name] if name < len(strings) else "?"
            attrs = {}
            for i in range(acount):
                a = off + 16 + astart + i * asize
                _ans, aname, _raw, _tvsz, _res0, dtype, data = struct.unpack_from(
                    "<IIIHBBI", buf, a)
                nm = strings[aname] if aname < len(strings) else "?"
                rid = resmap[aname] if aname < len(resmap) else 0
                key = ANDROID_NS_RES.get(rid) or nm
                attrs[key] = strings[data] if dtype == 0x03 and data < len(strings) else data
            elements.append((el, attrs))
        off += csize
    return elements


# ---------------------------------------------------------------- tanda tangan

V2_ID, V3_ID = 0x7109871A, 0xF05368C0


def _lp(buf, off):
    n = struct.unpack_from("<I", buf, off)[0]
    return buf[off + 4:off + 4 + n], off + 4 + n


def signing_info(path):
    data = open(path, "rb").read()
    eocd = data.rfind(b"PK\x05\x06")
    if eocd < 0:
        return {"v1": False, "blocks": [], "certs": []}
    cd_off = struct.unpack_from("<I", data, eocd + 16)[0]
    blocks, certs = [], []
    if data[cd_off - 16:cd_off] == b"APK Sig Block 42":
        size2 = struct.unpack_from("<Q", data, cd_off - 24)[0]
        start = cd_off - size2 - 8
        block = data[start + 8:cd_off - 24]
        p = 0
        while p < len(block):
            ln = struct.unpack_from("<Q", block, p)[0]
            bid = struct.unpack_from("<I", block, p + 8)[0]
            val = block[p + 12:p + 8 + ln]
            blocks.append(bid)
            if bid in (V2_ID, V3_ID):
                signers, _ = _lp(val, 0)
                q = 0
                while q < len(signers):
                    signer, q = _lp(signers, q)
                    signed, r = _lp(signer, 0)
                    _digests, r2 = _lp(signed, 0)
                    cs, _ = _lp(signed, r2)
                    c = 0
                    while c < len(cs):
                        cert, c = _lp(cs, c)
                        if cert not in certs:
                            certs.append(cert)
            p += 8 + ln
    v1 = any(n.upper().startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))
             for n in zipfile.ZipFile(path).namelist())
    names = {V2_ID: "v2", V3_ID: "v3", 0x1B93AD61: "v3.1", 0x42726577: "padding"}
    return {"v1": v1, "blocks": [names.get(b, hex(b)) for b in blocks],
            "certs": [hashlib.sha256(c).hexdigest() for c in certs]}


# ---------------------------------------------------------------- aset

def check_assets(apk, srcdir):
    z = zipfile.ZipFile(apk)
    problems = []
    entries = [n for n in z.namelist() if n.startswith("assets/")]
    for n in entries:
        local = os.path.join(srcdir, n[len("assets/"):])
        if not os.path.exists(local):
            problems.append("%s: ada di APK, tidak ada di sumber" % n)
            continue
        if hashlib.sha256(z.read(n)).digest() != hashlib.sha256(open(local, "rb").read()).digest():
            problems.append("%s: isi APK BEDA dengan sumber" % n)
    return len(entries), problems


# ---------------------------------------------------------------- main

def main(argv):
    apks, expect_pkg, expect_code, srcdir = [], None, None, None
    same_signer = False
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--expect-package":
            i += 1
            expect_pkg = argv[i]
        elif a == "--expect-code":
            i += 1
            expect_code = int(argv[i])
        elif a == "--assets":
            i += 1
            srcdir = argv[i]
        elif a == "--same-signer":
            same_signer = True
        else:
            apks.append(a)
        i += 1
    if not apks:
        print(__doc__)
        return 2

    ok = True
    sigs = {}
    for apk in apks:
        print("== " + apk + "  (%d bytes)" % os.path.getsize(apk))
        els = read_manifest(apk)
        top = dict(els)
        man = top.get("manifest", {})
        sdk = top.get("uses-sdk", {})
        app = top.get("application", {})
        print("   package    : %s" % man.get("package"))
        print("   versi      : %s (code %s)" % (man.get("versionName"), man.get("versionCode")))
        print("   sdk        : min %s / target %s" % (sdk.get("minSdkVersion"), sdk.get("targetSdkVersion")))
        if "debuggable" in app:
            print("   !!! debuggable ada di <application>")
            ok = False
        if expect_pkg and man.get("package") != expect_pkg:
            print("   !!! package tidak sesuai harapan %s" % expect_pkg)
            ok = False
        if expect_code is not None and man.get("versionCode") != expect_code:
            print("   !!! versionCode tidak sesuai harapan %s" % expect_code)
            ok = False

        sig = signing_info(apk)
        sigs[apk] = sig["certs"]
        print("   tanda tgn  : v1=%s  blok=%s" % ("ya" if sig["v1"] else "TIDAK", ", ".join(sig["blocks"]) or "-"))
        for c in sig["certs"]:
            print("   sertifikat : %s" % c)
        if not sig["certs"]:
            print("   !!! tidak ada sertifikat v2/v3")
            ok = False

        if srcdir:
            n, problems = check_assets(apk, srcdir)
            print("   aset web   : %d file, %s" % (n, "cocok" if not problems else "MASALAH"))
            for p in problems:
                print("   !!! " + p)
            if problems:
                ok = False
        print()

    if same_signer and len(apks) > 1:
        first = sigs[apks[0]]
        for apk in apks[1:]:
            if sigs[apk] != first:
                print("!!! %s dan %s ditandatangani kunci BERBEDA" % (apks[0], apk))
                ok = False
        else:
            print("penanda tangan: %d APK memakai kunci yang sama" % len(apks))

    print("HASIL:", "OK" if ok else "ADA MASALAH")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
