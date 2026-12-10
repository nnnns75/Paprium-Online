#!/usr/bin/env python3
"""Paprium Online : construit les programmes du joueur (pc_port qui charge le jeu construit chez le joueur, pc_boot_image) pour une cible.
   PC_TARGET=linux|windows PC_CC=... python3 construire.py SORTIE"""
import os, sys
HOME = os.path.expanduser('~')
SRC = os.path.join(HOME, 'Downloads/paprium-online/src')
sys.path.insert(0, os.path.join(SRC, 'targets/pc'))
import pc_build  # noqa: E402
out = os.path.abspath(sys.argv[1])
os.makedirs(out, exist_ok=True)
SC = os.path.join(HOME, 'Downloads/Paprium_PC_0.1.0/source/sound_cores')
cores = {'z80': SC + '/z80', 'fm': SC + '/fm', 'psg': SC + '/psg'}
tree = os.path.join(HOME, 'Downloads/paprium-online/pocket/firmware')
sdl = os.environ.get('PC_SDL', 'system')
ROM_SHA = 'f9192ac55b915ac65765688bd4944c98d4ebe2ea994e6d312e2e6e52f7e79d09'
IMAGE = '370B489E08CD2F0D'
exe = pc_build.build_player_program(tree, out, sdl, ROM_SHA, IMAGE, cores, workers=4)
boot = pc_build.build_player_boot_image(tree, out, workers=4)
print('programme', exe)
print('outil de démarrage', boot)
if pc_build.WINDOWS:
    pc_build.game_dll_def(os.path.join(out, 'pc_port_import.def'), 'pc_port.exe', 'import')
