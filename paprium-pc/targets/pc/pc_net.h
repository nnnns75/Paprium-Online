/* Copyright (C) 2026 nnnns75 (Paprium Online)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The game in line, for 2 or 3 players, Windows and Linux alike.
 *
 * The machine is deterministic: the same pads give the same frames, byte for byte, on every PC (no wall clock enters the game). So each PC runs
 * the whole game and only the pads travel: a lockstep with a delay. The pad a player holds at frame f is played at frame f + delay on every PC.
 * The PCs form a star around the host (player 1): each guest sends its pads to the host, the host puts the frame together (player 1, 2, 3) and
 * sends it to every guest. A guest talks to the host only.
 *
 * Before the first frame the host sends each guest what must be equal: the console and add-ons, the Scum! settings, each pad's three or six
 * buttons, and its save (the cart's 8 KB, used in memory: a guest's own save is neither used nor written). Every 120 frames each guest sends a
 * hash of work RAM; the host compares it with its own, and a difference ends the game for all, with the frame it happened on.
 *
 * A guest who leaves (quits, or 10 s with nothing from them) goes on as a pad with nothing held, so the others play on. When the host leaves,
 * the game ends for all.
 *
 * Set by the environment (the Paprium Online launcher sets these; with no PAPNET_MODE nothing here runs):
 *   PAPNET_MODE     host | join
 *   PAPNET_PLAYERS  2 | 3 (host)
 *   PAPNET_SLOT     1 | 2: the guest's place (player 2 or 3)
 *   PAPNET_HOST     ip:port of the host (guest)
 *   PAPNET_PORT     the local UDP port, 7210 by default
 *   PAPNET_DELAY    frames of delay, 1 to 15, 3 by default (the host's counts)
 *   PAPNET_MATCH    a number that names the match: packets of another match are dropped
 *   PAPNET_NAMES    the players' names, "a,b,c", for the messages
 * Lines for the launcher on the output: "[pap-net] <word> ...".
 */
#ifndef PC_NET_H
#define PC_NET_H

#include <stddef.h>
#include <stdint.h>

/* What must be equal on every PC, as the host has it. */
typedef struct PcNetGame {
    int32_t region, console, x32, megacd, cpumate;
    int32_t cheats, arcade_mode, arcade_coins, attract_only, three_players, arcade_stage;
    int32_t three_button[3];
} PcNetGame;

#define PC_NET_SAVE_BYTES 8192

int pc_net_wanted(void);                /* the environment asks for a game in line */
int pc_net_active(void);                /* a game in line is running */
int pc_net_is_host(void);
int pc_net_slot(void);                  /* this PC's player: 0, 1 or 2 */
int pc_net_players(void);

/* Connects, and puts game and save equal on every PC: the host sends its own, a guest's are replaced by the host's. image is the translation's
   image hash and interp 1 when the game runs in the interpreter: both must be the same everywhere. Returns 0, or -1 with the reason in error. */
int pc_net_start(const char *image, int interp, PcNetGame *game, uint8_t *save, int *has_save, char *error, size_t error_size);

/* The pads of frame, every player's, when local is what this PC's player holds now (played at frame + delay). Waits for the others as long as
   needed; while it waits it calls the idle function, about every 15 ms, with a line to show (or NULL); a nonzero answer means the player quit.
   Returns 0, or -1 when the game in line is over (pc_net_error says why). */
typedef int (*PcNetIdle)(const char *text);
void pc_net_set_idle(PcNetIdle idle);
int pc_net_frame(uint32_t frame, uint32_t local, uint32_t pads[3]);

/* After frame's end: work RAM's hash, every 120 frames, for the check. */
void pc_net_frame_end(uint32_t frame, uint64_t ram_hash);

/* While the game is paused on this PC: keeps the others' link alive. */
void pc_net_pump(void);

/* Says goodbye to the others. */
void pc_net_stop(void);

const char *pc_net_error(void);
int pc_net_ping_ms(void);               /* the round trip to the host (a guest) or the worst guest's (the host), or -1 */
const char *pc_net_name(int slot);

#endif /* PC_NET_H */
