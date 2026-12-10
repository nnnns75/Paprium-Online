# Paprium Online — conception

Date : 2026-12-06. Décisions de l'utilisateur : appli autonome, Linux natif, salons de 2 ou 3 joueurs.

## Intention

Jouer à Paprium (portage PC 0.1.0 de Marsupial Solutions, GPL-3) en ligne à 2 ou 3 joueurs, entre amis
Windows, Linux et Steam Deck, avec le lobby du NAS (comptes, présence) et le réseau Tailscale déjà en place
pour l'appli Type X Recomp. Le jeu ne permet pas plus de 3 joueurs (EA 4-Way Play / prise EXT du stick).

## Pièces

```
 Paprium Online (appli Tauri, Linux + Windows)
   compte (mêmes comptes que Type X) ─ws─► pap-tailnet ══ Tailscale ══► lobby NAS :8765 (salons)
   ROM du joueur → construction du jeu (traducteur Python + TinyCC) → pc_game.dll / pc_game.so
   lance pc_port (PAPNET_*) ; lit « [pap-net] … » sur sa sortie
 pc_port (fork GPL, Windows + Linux natif) + pc_net.c
   UDP 127.0.0.1:7210 ─► pap-tailnet ═► hôte (étoile : l'hôte relaie les entrées des invités)
```

### 1. pc_port en ligne (`targets/pc/pc_net.c`)

- Lockstep par délai : le jeu est déterministe (mêmes manettes ⇒ mêmes journaux, aucune horloge murale
  dans l'état). Chaque machine envoie sa manette pour la trame f+D ; la trame f ne part qu'avec les 3
  manettes connues.
- Topologie en étoile : l'hôte (joueur 1) reçoit les entrées des invités et diffuse la trame complète
  (P1,P2,P3). Un invité ne parle qu'à l'hôte : une seule route Tailscale par invité.
- Avant la première trame : l'hôte envoie à chacun sa sauvegarde (paprium.sav, 8 Ko, utilisée en
  mémoire sans écrire celle de l'invité) et les réglages qui touchent le jeu (console, Mega CD, 32X,
  CPU MATE, arcade, 3 joueurs, 6 boutons par joueur, triches Scum!), + empreinte de la ROM construite.
- Contrôle de désynchro : empreinte de la RAM de travail toutes les 60 trames, comparée par l'hôte ;
  divergence ⇒ message clair et fin de la partie.
- Hors ligne : rien ne change (aucune variable PAPNET_*).
- En ligne : Pause, Soft Reset, Console Reset et menus qui changent le jeu sont désactivés ou envoyés à
  tous ; manette locale = joueur 1 local, routée vers la place attribuée (1, 2 ou 3).
- Variables : PAPNET_MODE=host|join, PAPNET_SLOT=0..2, PAPNET_PLAYERS=2|3, PAPNET_PEERS (hôte : liste),
  PAPNET_HOST (invité), PAPNET_PORT, PAPNET_DELAY, PAPNET_NAMES.

### 2. Linux natif

- `pc_win.h` : petite couche POSIX à la place de <windows.h> (temps, fichiers, threads, dlopen,
  relance par exec) ; fibres par commutation de pile en assembleur x86-64 SysV.
- Jeu construit chez le joueur : même traducteur (Python, numpy facultatif), TinyCC Linux compilé depuis
  tcc-0.9.27 fourni ⇒ pc_game.so. Même C généré ⇒ même jeu que sous Windows (vérifié par les journaux).

### 3. pap-tailnet (Go + tsnet, dérivé de x2-tailnet)

- Relais lobby TCP 127.0.0.1:8765 identique ; relais UDP à plusieurs pairs : chaque pair a son port
  local 7211, 7212 côté hôte ; l'invité a 7211 vers l'hôte. Tag Tailscale tag:x2player, UDP 7210 à
  ajouter aux règles d'accès.

### 4. Lobby (hub.js sur le NAS)

- Ajout des salons : `room_create {game:'paprium', mode, delay}`, `room_join`, `room_leave`,
  `room_invite {to}`, `room_ready`, `room_start` (hôte), diffusion `room` (membres, places, prêts),
  `room_go {match, slot, peers}`. 3 places maximum. Pas de classement (jeu coopératif).
- Les messages existants (comptes, présence, défis Type X) ne changent pas.

### 5. Appli Paprium Online

- Pages : Accueil (ROM + construction, état), En ligne (compte, joueurs connectés, salons ouverts,
  salon courant : 3 places avec avatar/pseudo/manette prête, mode, délai, bouton Lancer), Jouer seul,
  Réglages (dossier, délai, plein écran), À propos.
- Français + anglais. Style : écran « cartouche » noir/néon propre à Paprium (pas la marque Taito).

## Hors sujet pour l'instant

Rollback, spectateurs, classement, chat.
