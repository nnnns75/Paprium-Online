PAPRIUM ONLINE 1.0
==================

Paprium PC online, for 2 or 3 players, on Windows and Linux (Steam Deck included).
Windows and Linux players can play together in the same game.

This package holds NO part of the game. You need your own copy of the Paprium ROM (the file
Paprium PC 0.1.0 expects, paprium.bin).

1. FIRST START
   - Windows: unzip the folder, start paprium-online.exe. Windows may say "Windows protected
     your PC": click "More info", then "Run anyway".
   - Linux / Steam Deck: start Paprium-Online.AppImage (or run ./installer.sh to add it to the
     applications menu; on Steam Deck, then add it to Steam as a "non-Steam game" for Game
     Mode). Python 3 is needed (SteamOS already has it).
   - Click "Import my ROM" and pick your paprium.bin. The app builds the game on your PC
     (15 to 60 seconds), once.

2. ACCOUNT
   The same account as the Type X Recomp lobby. No account yet: pick a name and a password,
   then "Create account". The connection goes through a private network (built-in
   Tailscale): nothing to open on your router.

3. ROOMS (2 OR 3 PLAYERS)
   - "Create a room": pick the mode and the delay.
       Coop (2 players)          : the normal game for two.
       3-Player Mode (3 players) : player 3 on the EA 4-Way Play.
       Arcade Multiplayer (2-3)  : the Pocket's Arcade Mode, for 2 or 3.
     Delay (frames): 4 by default; raise it if the game stutters (slow network).
   - Others join your room from the list, or you invite them from "Players online". Everyone
     clicks "I'm ready", then the host starts the game.
   - The host is player 1: their settings and save are used by everyone (the guests' saves
     are neither used nor changed).
   - A guest who leaves: the game goes on without them. The host leaves: the game ends.
   - In an online game the menus that would change the game (Soft Reset, cheats, console...)
     are blocked.

4. PLAY SOLO
   "Play solo" starts Paprium PC as usual. Keys and pads are set in the game (F4).

5. YOUR FILES
   Windows: %LOCALAPPDATA%\io.github.paprium-online
   Linux  : ~/.local/share/io.github.paprium-online

6. COMMAND LINE
   paprium-online --build-rom PATH/paprium.bin  : builds the game with no window.

LICENCES
   Paprium PC (Marsupial Solutions) is GPL-3; its parts (TinyCC, Python, SDL2, Nuked-OPN2/PSG,
   Z80, firmware...) under their licences, in the licences/ folder.
   Paprium Online (online mode, Linux port, app): GPL-3.0-or-later, 2026, nnnns75.
   Paprium is a trademark of WaterMelon. This project is not affiliated with or endorsed by it.
