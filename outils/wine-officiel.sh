#!/bin/bash
# Construit le jeu avec les outils du paquet officiel sous Wine, puis une partie sans fenêtre de N trames.
set -e
P=$HOME/Downloads/Paprium_PC_0.1.0
W=$HOME/Downloads/paprium-online/essais/win
N=${1:-1200}
wine() { flatpak run --filesystem=home --command=wine org.winehq.Wine "$@"; }
cd $W
cp -n ../../rom/paprium.bin paprium.bin
if [ ! -f pc_game.dll ]; then
  rm -rf b && mkdir b && cd b
  wine "$P/tools/pc_boot_image.exe" ..\\paprium.bin boot_image.json
  wine "$P/tools/python/python.exe" -I -B -X utf8 "Z:$P/tools/translator/pl_translate.py" --rules "Z:$P/tools/rules.json" --rom ..\\paprium.bin --boot boot_image.json --out tr | tail -2
  cd tr/gen
  for f in pt_rt.h pt_port.h pt_flags.h pc_game_exports.c pc_port_import.def; do cp "$P/tools/rt/$f" .; done
  wine "$P/tools/tcc/tcc.exe" "-BZ:$P/tools/tcc" -shared -w -DPT_PC_BUILD -DPT_GAME_DLL -I. -o ..\\..\\..\\pc_game.dll $(ls gen_*.c | sort) pc_game_exports.c pc_port_import.def
  cd $W
  sha256sum pc_game.dll
fi
rm -rf run && mkdir run
cp $P/pc_port.exe $P/SDL2.dll .
wine pc_port.exe --rom paprium.bin --run-dir run --frames $N --game-dll pc_game.dll 2>&1 | grep -a "RESULT" | head -2
