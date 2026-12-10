#!/bin/bash
# Assemble les deux versions finales : build/Paprium-Online-1.0-{Linux,Windows}(.zip).
# Avant : outils/appimage.sh (Linux), outils/app-windows.sh (dans sdk.sh) et outils/construire.py build/win-player.
set -e
P=$HOME/Downloads/paprium-online; OFF=$HOME/Downloads/Paprium_PC_0.1.0; V=1.0
L=$P/build/Paprium-Online-$V-Linux; W=$P/build/Paprium-Online-$V-Windows
[ -d "$L" ] && rm -r -- "$P/build/Paprium-Online-$V-Linux"
[ -d "$W" ] && rm -r -- "$P/build/Paprium-Online-$V-Windows"
mkdir -p "$L" "$W"
# Linux
cp "$P/build/Paprium-Online.AppImage" "$L/"
cp "$P/docs/LISEZMOI.txt" "$P/docs/README.txt" "$P/docs/installer.sh" "$L/"
cp "$P/app/src-tauri/icons/128x128.png" "$L/paprium-online.png"
cp -r "$OFF/licences" "$L/"; cp "$P/docs/Saira-OFL.txt" "$L/licences/"
# Windows
T=$P/app/src-tauri/target/x86_64-pc-windows-gnu/release
cp "$T/paprium-online.exe" "$T/WebView2Loader.dll" "$P/tailnet/dist/pap-tailnet.exe" "$W/"
J=$W/jeu; mkdir -p "$J/tools"
cp "$P/build/win-player/ship/pc_port.exe" "$P/deps/SDL2-2.32.10/x86_64-w64-mingw32/bin/SDL2.dll" "$OFF/gamecontrollerdb.txt" "$OFF/little_man_firmware.bin" "$J/"
cp -r "$OFF/tools/python" "$OFF/tools/tcc" "$OFF/tools/rt" "$OFF/tools/translator" "$OFF/tools/rules.json" "$OFF/tools/pc_boot_image.exe" "$J/tools/"
find "$J/tools" -name __pycache__ -prune -exec rm -r {} +
for f in LISEZMOI.txt README.txt; do sed 's/$/\r/' "$P/docs/$f" > "$W/$f"; done
cp -r "$OFF/licences" "$W/"; cp "$P/docs/Saira-OFL.txt" "$W/licences/"
cd "$P/build"
rm -f "Paprium-Online-$V-Linux.zip" "Paprium-Online-$V-Windows.zip"
python3 - "$V" <<'PY'
import os, sys, zipfile
v = sys.argv[1]
for side in ('Linux', 'Windows'):
    root = f'Paprium-Online-{v}-{side}'
    with zipfile.ZipFile(root + '.zip', 'w', zipfile.ZIP_DEFLATED) as z:
        for d, _, fs in os.walk(root):
            for f in sorted(fs):
                p = os.path.join(d, f)
                i = zipfile.ZipInfo.from_file(p, p)
                i.compress_type = zipfile.ZIP_DEFLATED
                i.external_attr = (0o755 if os.access(p, os.X_OK) else 0o644) << 16
                with open(p, 'rb') as fh:
                    z.writestr(i, fh.read())
PY
ls -la "$P/build/"Paprium-Online-$V-*.zip
