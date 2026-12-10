#!/bin/bash
# Construit build/Paprium-Online.AppImage : le runtime WebKit de l'AppImage Type X (sans ses fichiers à elle),
# l'appli, pap-tailnet et le dossier du jeu (build/kit-linux + fichiers du paquet officiel).
set -e
P=$HOME/Downloads/paprium-online
TB=$HOME/Downloads/typex-build/main-build
SRC=$TB/appx/squashfs-root
R=$P/build/appdir
OFF=$HOME/Downloads/Paprium_PC_0.1.0
[ -d "$R" ] && rm -r -- "$P/build/appdir"
mkdir -p "$R"
tar -C "$SRC" --exclude='./usr/lib/Type X Recomp' --exclude='./usr/bin' --exclude='./Type X Recomp.desktop' --exclude='./Type X Recomp.png' \
  --exclude='./typex2-launcher.png' --exclude='./.DirIcon' --exclude='./usr/share/applications' --exclude='*/typex2-launcher.png' -cf - . | tar -C "$R" -xf -
mkdir -p "$R/usr/bin" "$R/usr/share/applications" "$R/usr/lib/Paprium Online" "$R/usr/share/icons/hicolor/128x128/apps"
cp "$P/app/src-tauri/target/release/paprium-online" "$R/usr/bin/"
cp "$P/tailnet/dist/pap-tailnet" "$R/usr/lib/Paprium Online/"
J="$R/usr/lib/Paprium Online/jeu"
cp -a "$P/build/kit-linux" "$J"
cp "$OFF/gamecontrollerdb.txt" "$OFF/little_man_firmware.bin" "$J/"
cat > "$R/usr/share/applications/paprium-online.desktop" <<'DESK'
[Desktop Entry]
Categories=Game;
Comment=Paprium PC en ligne à 2 ou 3 joueurs
Exec=paprium-online
StartupWMClass=paprium-online
Icon=paprium-online
Name=Paprium Online
Terminal=false
Type=Application
DESK
cp "$P/app/src-tauri/icons/128x128.png" "$R/usr/share/icons/hicolor/128x128/apps/paprium-online.png"
ln -s usr/share/applications/paprium-online.desktop "$R/paprium-online.desktop"
ln -s usr/share/icons/hicolor/128x128/apps/paprium-online.png "$R/paprium-online.png"
ln -s paprium-online.png "$R/.DirIcon"
rm -f "$P/build/app.sqfs"
mksquashfs "$R" "$P/build/app.sqfs" -root-owned -noappend -comp zstd -b 1M >/dev/null
cat "$TB/runtime.bin" "$P/build/app.sqfs" > "$P/build/Paprium-Online.AppImage"
chmod +x "$P/build/Paprium-Online.AppImage"
rm -f "$P/build/app.sqfs"
ls -la "$P/build/Paprium-Online.AppImage"
