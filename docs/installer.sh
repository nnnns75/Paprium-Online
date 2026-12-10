#!/bin/bash
# Installe Paprium Online dans ~/Applications et l'ajoute au menu des applications.
set -e
D="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/Applications/Paprium-Online" "$HOME/.local/share/applications"
cp "$D/Paprium-Online.AppImage" "$HOME/Applications/Paprium-Online/"
chmod +x "$HOME/Applications/Paprium-Online/Paprium-Online.AppImage"
cp "$D/paprium-online.png" "$HOME/Applications/Paprium-Online/icon.png"
cat > "$HOME/.local/share/applications/paprium-online.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Paprium Online
Comment=Paprium PC en ligne à 2 ou 3 joueurs
Exec="$HOME/Applications/Paprium-Online/Paprium-Online.AppImage"
Icon=$HOME/Applications/Paprium-Online/icon.png
Categories=Game;
Terminal=false
DESK
echo "Paprium Online installé : menu des applications > Jeux."
