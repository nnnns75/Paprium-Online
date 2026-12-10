# Paprium Online

**Paprium PC en ligne, à 2 ou 3 joueurs, sous Windows et Linux (Steam Deck compris).**
Un joueur Windows et un joueur Linux peuvent être dans la même partie.

*English below.*

Projet non officiel, ni affilié ni approuvé par WaterMelon (Paprium) ni par Marsupial Solutions (Paprium PC).
**Aucune partie du jeu n'est fournie** : chaque joueur importe sa propre copie de la ROM de Paprium
(celle qu'attend Paprium PC 0.1.0), et l'appli construit le jeu sur son PC.

## Ce que ça fait

- **Appli « Paprium Online »** (Tauri 2, français / anglais) : compte, joueurs en ligne, salons de 3 places,
  import de la ROM, jeu seul.
- **Salons** : l'hôte choisit le mode et le délai.
  - *Coop* : le jeu normal à 2.
  - *3-Player Mode* : le joueur 3 sur l'EA 4-Way Play (3 joueurs).
  - *Arcade Multiplayer* : l'Arcade Mode du Pocket, à 2 ou 3.
- **Jeu en ligne** : le jeu est déterministe (mêmes manettes → mêmes images, octet pour octet), donc seules les
  manettes voyagent : *lockstep* avec délai, en étoile autour de l'hôte (joueur 1). L'hôte envoie ses réglages
  et sa sauvegarde ; la mémoire est comparée toutes les 120 images. Un invité qui part laisse une manette
  vide ; si l'hôte part, la partie s'arrête. L'appli affiche la latence et le temps d'attente réseau.
- **Réseau** : un nœud Tailscale intégré (`pap-tailnet`, tsnet) relie les joueurs et le lobby, sans rien ouvrir
  sur la box.
- **Linux natif** : portage de `pc_port` (pas de Wine), fibres x86-64, TinyCC Linux pour construire le jeu.

## Installer et jouer

Voir [docs/LISEZMOI.txt](docs/LISEZMOI.txt) (aussi dans les archives des
[Releases](https://github.com/nnnns75/Paprium-Online/releases)).

## Contenu du dépôt

| Dossier | Contenu |
|---|---|
| `paprium-pc/` | Paprium PC (GPL-3) modifié : portage Linux, `targets/pc/pc_net.c` (jeu en ligne). Base : voir `UPSTREAM-COMMIT.txt` de [thekoalakoa/paprium-pc](https://github.com/thekoalakoa/paprium-pc). |
| `app/` | L'appli (Tauri 2 : Rust + TypeScript). |
| `tailnet/` | `pap-tailnet`, relais Tailscale en étoile (Go) ; `cmd/pap-ping` : mesure de latence. |
| `lobby/` | Serveur du lobby (Node 22, WebSocket) avec les salons ; tests `node --test test/*.test.js`. |
| `deps/tinycc/` | Correctif TinyCC 0.9.27 (en-tête `PT_GNU_STACK`, exigé par glibc ≥ 2.41) et `stdint.h` minimal. |
| `outils/` | Scripts de construction, d'essai en ligne local (`net3.sh`) et de paquets. |
| `docs/` | LISEZMOI / README des archives, installateur Linux. |

Le firmware de la cartouche vient de [thekoalakoa/paprium-pocket](https://github.com/thekoalakoa/paprium-pocket) v0.3.0.

## Construire

- **Jeu (pc_port)** : `PC_TARGET=linux|windows PC_CC=… PC_SDL=… python3 outils/construire.py DOSSIER`
  (Windows : compilation croisée llvm-mingw, voir l'en-tête de `outils/construire.py` et `CONCEPTION.md`).
- **Appli** : `npm ci && npx tauri build --no-bundle` (Linux) ; `outils/app-windows.sh` (Windows, croisé).
- **pap-tailnet** : `tailnet/build.sh`, avec le secret OAuth Tailscale dans `X2_TAILNET_KEY`
  (jamais dans le dépôt).
- **Paquets** : `outils/appimage.sh` puis `outils/paquets.sh`.

## Licences

GPL-3.0 ou ultérieure (voir `LICENSE`), comme Paprium PC. Composants tiers sous leurs licences : TinyCC (LGPL),
SDL2 (zlib), Nuked-OPN2/PSG, Z80, Python (dans le paquet Windows), police Saira (OFL, `app/public/fonts`).
Fond d'écran d'après la bannière « Paprium PC Port » de the-retrogamer.com ; lettrage PAPRIUM © WaterMelon.

---

## English

**Paprium PC online for 2 or 3 players, on Windows and Linux (Steam Deck included); Windows and Linux players
can share a game.** Unofficial, not affiliated with or endorsed by WaterMelon or Marsupial Solutions.
**No game data is included**: each player imports their own Paprium ROM (the one Paprium PC 0.1.0 expects) and
the app builds the game on their PC.

- App (Tauri 2, French/English): account, players online, 3-seat rooms, ROM import, solo play.
- Modes: Coop (2), 3-Player Mode (3, EA 4-Way Play), Arcade Multiplayer (2-3). Host picks the mode and delay.
- Online play: deterministic delay-based lockstep, star around the host; the host's settings and save are used;
  RAM hashes compared every 120 frames; latency and network wait shown in the app.
- Network: built-in Tailscale node (`pap-tailnet`), nothing to open on the router.
- Native Linux port of `pc_port` (no Wine).

Install and play: see [docs/README.txt](docs/README.txt) and the
[Releases](https://github.com/nnnns75/Paprium-Online/releases). Licence: GPL-3.0-or-later.
