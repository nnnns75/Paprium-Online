/* Copyright (C) 2026 nnnns75 (Paprium Online)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The game in line: see pc_net.h. UDP, little-endian words, every packet starts with the header below. Pads are 12 bits (pc_io.h), sent as
 * 16-bit words. Each packet carries every pad the other side has not confirmed yet, so a lost packet costs nothing but the wait for the next.
 */
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
typedef int socklen_t;
#define CLOSE_SOCKET closesocket
#else
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
typedef int SOCKET;
#define INVALID_SOCKET (-1)
#define CLOSE_SOCKET close
#endif
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "pc_net.h"

#define PROTO 1
#define RING 1024u                  /* frames kept, a power of two */
#define BATCH 64                    /* most frames in one packet */
#define SEND_EVERY_MS 5
#define LOST_MS 10000               /* nothing from a player for this long: gone */
#define JOIN_MS 120000              /* everyone must have come by then */
#define HASH_EVERY 120u
#define HASHES 32
#define NAME 24

enum { T_HELLO = 1, T_WELCOME, T_SAVE, T_READY, T_GO, T_INPUT, T_FRAMES, T_DESYNC, T_BYE, T_PING, T_PONG, T_REFUSE };
enum { BYE_QUIT = 1, BYE_LOST = 2 };

typedef struct Peer {
    struct sockaddr_in addr;
    int known;                      /* a packet came from it */
    int gone;                       /* left: its pads are 0 from gone_from on */
    uint32_t gone_from;
    int ready;
    uint64_t last_heard;
    int64_t acked;                  /* host: the last frame this guest has; guest: unused */
    int64_t in_top;                 /* host: the last frame whose pad came from this guest, all before it too */
    int rtt;
    char name[NAME];
    uint32_t hash_frame[HASHES];
    uint64_t hash[HASHES];
} Peer;

static int wanted = -1, active, host, slot, players = 2, delay = 3;
static uint32_t match_id;
static SOCKET sock = INVALID_SOCKET;
static Peer peers[3];               /* by slot; the host is peers[0] on a guest */
static char err[400];
static PcNetIdle idle_fn;
static char names[3][NAME];

/* Pads, by frame: pad[s][f % RING], valid when tag[s][f % RING] == f + 1. */
static uint16_t pad[3][RING];
static uint32_t tag[3][RING];
static int64_t complete = -1;       /* host: frames put together; guest: frames received, all before too */
static int64_t local_top = -1;      /* the last frame this PC's pad was given for */
static uint64_t last_send;
static uint32_t my_hash_frame[HASHES];
static uint64_t my_hash[HASHES];
static uint32_t last_hash_frame;
static uint64_t last_hash;

static uint64_t now_ms(void)
{
#ifdef _WIN32
    return GetTickCount64();
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)ts.tv_nsec / 1000000u;
#endif
}

static void say(const char *word, const char *fmt, ...)
{
    va_list ap;
    printf("[pap-net] %s ", word);
    va_start(ap, fmt);
    vprintf(fmt, ap);
    va_end(ap);
    printf("\n");
    fflush(stdout);
}

static void fail(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(err, sizeof(err), fmt, ap);
    va_end(ap);
    say("end", "%s", err);
}

/* ---- packets */
typedef struct Buf {
    uint8_t b[1400];
    int n;
} Buf;

static void put8(Buf *p, unsigned v) { p->b[p->n++] = (uint8_t)v; }
static void put16(Buf *p, unsigned v) { put8(p, v & 0xFFu); put8(p, (v >> 8) & 0xFFu); }
static void put32(Buf *p, uint32_t v) { put16(p, v & 0xFFFFu); put16(p, v >> 16); }
static void put64(Buf *p, uint64_t v) { put32(p, (uint32_t)v); put32(p, (uint32_t)(v >> 32)); }
static void putn(Buf *p, const void *d, int n) { memcpy(p->b + p->n, d, (size_t)n); p->n += n; }

typedef struct In {
    const uint8_t *b;
    int n, at, bad;
} In;

static unsigned get8(In *i) { if (i->at + 1 > i->n) { i->bad = 1; return 0; } return i->b[i->at++]; }
static unsigned get16(In *i) { unsigned a = get8(i); return a | get8(i) << 8; }
static uint32_t get32(In *i) { uint32_t a = get16(i); return a | (uint32_t)get16(i) << 16; }
static uint64_t get64(In *i) { uint64_t a = get32(i); return a | (uint64_t)get32(i) << 32; }
static void getn(In *i, void *d, int n) { if (i->at + n > i->n) { i->bad = 1; memset(d, 0, (size_t)n); return; } memcpy(d, i->b + i->at, (size_t)n); i->at += n; }

static void head(Buf *p, int type)
{
    p->n = 0;
    putn(p, "PAP1", 4);
    put8(p, (unsigned)type);
    put8(p, (unsigned)slot);
    put32(p, match_id);
}

static void send_to(const Buf *p, const Peer *to)
{
    sendto(sock, (const char *)p->b, p->n, 0, (const struct sockaddr *)&to->addr, sizeof(to->addr));
}

/* One packet if there is one: its type and sender's slot, or -1. */
static int receive(In *in, uint8_t *buf, int size, struct sockaddr_in *from, int *from_slot)
{
    socklen_t len = sizeof(*from);
    int n = (int)recvfrom(sock, (char *)buf, size, 0, (struct sockaddr *)from, &len);
    unsigned type;
    if (n < 10 || memcmp(buf, "PAP1", 4) != 0)
        return -1;
    in->b = buf;
    in->n = n;
    in->at = 4;
    in->bad = 0;
    type = get8(in);
    *from_slot = (int)get8(in);
    if (get32(in) != match_id || *from_slot > 2)
        return -1;
    return (int)type;
}

static int wait_readable(int ms)
{
    fd_set set;
    struct timeval tv;
    FD_ZERO(&set);
    FD_SET(sock, &set);
    tv.tv_sec = ms / 1000;
    tv.tv_usec = (ms % 1000) * 1000;
    return select((int)sock + 1, &set, NULL, NULL, &tv) > 0;
}

/* ---- set-up */
int pc_net_wanted(void)
{
    if (wanted < 0) {
        const char *m = getenv("PAPNET_MODE");
        wanted = m && (!strcmp(m, "host") || !strcmp(m, "join"));
    }
    return wanted;
}

int pc_net_active(void) { return active; }
int pc_net_is_host(void) { return host; }
int pc_net_slot(void) { return slot; }
int pc_net_players(void) { return players; }
const char *pc_net_error(void) { return err; }
void pc_net_set_idle(PcNetIdle idle) { idle_fn = idle; }
const char *pc_net_name(int s) { return s >= 0 && s < 3 && names[s][0] ? names[s] : (s == 0 ? "player 1" : s == 1 ? "player 2" : "player 3"); }

static int env_int(const char *name, int dflt, int lo, int hi)
{
    const char *v = getenv(name);
    int x = v && *v ? atoi(v) : dflt;
    return x < lo ? lo : x > hi ? hi : x;
}

static int parse_addr(const char *text, struct sockaddr_in *a)
{
    char host_part[128];
    const char *colon = strrchr(text, ':');
    int port = 7210;
    memset(a, 0, sizeof(*a));
    a->sin_family = AF_INET;
    if (colon) {
        snprintf(host_part, sizeof(host_part), "%.*s", (int)(colon - text), text);
        port = atoi(colon + 1);
    } else {
        snprintf(host_part, sizeof(host_part), "%s", text);
    }
    a->sin_port = htons((unsigned short)port);
    return inet_pton(AF_INET, host_part, &a->sin_addr) == 1 ? 0 : -1;
}

static int open_socket(int port, char *error, size_t size)
{
    struct sockaddr_in a;
#ifdef _WIN32
    WSADATA w;
    u_long nb = 1;
    if (WSAStartup(MAKEWORD(2, 2), &w) != 0) {
        snprintf(error, size, "the network could not be started");
        return -1;
    }
#endif
    sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (sock == INVALID_SOCKET) {
        snprintf(error, size, "no UDP socket");
        return -1;
    }
    memset(&a, 0, sizeof(a));
    a.sin_family = AF_INET;
    a.sin_port = htons((unsigned short)port);
    a.sin_addr.s_addr = htonl(INADDR_ANY);
    if (bind(sock, (struct sockaddr *)&a, sizeof(a)) != 0) {
        snprintf(error, size, "the UDP port %d is taken (another game still running?)", port);
        CLOSE_SOCKET(sock);
        sock = INVALID_SOCKET;
        return -1;
    }
#ifdef _WIN32
    ioctlsocket(sock, FIONBIO, &nb);
#else
    fcntl(sock, F_SETFL, fcntl(sock, F_GETFL, 0) | O_NONBLOCK);
#endif
    return 0;
}

static void read_names(void)
{
    const char *v = getenv("PAPNET_NAMES");
    int s = 0;
    memset(names, 0, sizeof(names));
    while (v && *v && s < 3) {
        const char *c = strchr(v, ',');
        int n = c ? (int)(c - v) : (int)strlen(v);
        snprintf(names[s], NAME, "%.*s", n < NAME - 1 ? n : NAME - 1, v);
        s++;
        v = c ? c + 1 : NULL;
    }
}

static void put_game(Buf *p, const PcNetGame *g)
{
    const int32_t *w = &g->region;
    int k;
    for (k = 0; k < (int)(sizeof(*g) / 4); k++)
        put32(p, (uint32_t)w[k]);
}

static void get_game(In *in, PcNetGame *g)
{
    int32_t *w = &g->region;
    int k;
    for (k = 0; k < (int)(sizeof(*g) / 4); k++)
        w[k] = (int32_t)get32(in);
}

static int idle(const char *text)
{
    return idle_fn ? idle_fn(text) : 0;
}

static int start_host(const char *image, int interp, const PcNetGame *game, const uint8_t *save, int has_save, char *error, size_t size)
{
    uint8_t buf[1500];
    uint64_t t0 = now_ms(), last = 0;
    int need = players - 1, s;
    say("wait", "%d guest(s) on UDP port %d", need, env_int("PAPNET_PORT", 7210, 1, 65535));
    for (;;) {
        In in;
        struct sockaddr_in from;
        int from_slot, type, ready = 0, k;
        uint64_t now = now_ms();
        char text[200];
        for (s = 1; s < players; s++)
            ready += peers[s].ready;
        if (ready == need)
            break;
        if (now - t0 > JOIN_MS) {
            for (s = 1; s < players && peers[s].ready; s++) {
            }
            snprintf(error, size, "%s did not join in time", pc_net_name(s));
            return -1;
        }
        if (now - last >= 100) {        /* the welcome and the save again, to each guest that came and is not ready */
            last = now;
            for (s = 1; s < players; s++) {
                Buf p;
                if (!peers[s].known || peers[s].ready)
                    continue;
                head(&p, T_WELCOME);
                put8(&p, (unsigned)players);
                put8(&p, (unsigned)delay);
                put_game(&p, game);
                put8(&p, (unsigned)has_save);
                for (k = 0; k < 3; k++)
                    putn(&p, names[k], NAME);
                send_to(&p, &peers[s]);
                for (k = 0; has_save && k < PC_NET_SAVE_BYTES / 1024; k++) {
                    head(&p, T_SAVE);
                    put8(&p, (unsigned)k);
                    putn(&p, save + k * 1024, 1024);
                    send_to(&p, &peers[s]);
                }
            }
            snprintf(text, sizeof(text), "Online: waiting for the players (%d of %d here)", 1 + ready, players);
            if (idle(text)) {
                snprintf(error, size, "you left before the start");
                return -1;
            }
        }
        if (!wait_readable(15))
            continue;
        while ((type = receive(&in, buf, sizeof(buf), &from, &from_slot)) >= 0) {
            Peer *p;
            if (from_slot < 1 || from_slot >= players)
                continue;
            p = &peers[from_slot];
            if (type == T_HELLO) {
                char their_image[17] = {0}, their_name[NAME];
                unsigned their_interp, proto;
                getn(&in, their_image, 16);
                their_interp = get8(&in);
                getn(&in, their_name, NAME);
                their_name[NAME - 1] = 0;
                proto = get16(&in);
                if (in.bad)
                    continue;
                if (proto != PROTO || strncmp(their_image, image, 16) != 0 || (int)their_interp != interp) {
                    Buf r;
                    head(&r, T_REFUSE);
                    put8(&r, proto != PROTO ? 1u : strncmp(their_image, image, 16) ? 2u : 3u);
                    p->addr = from;
                    send_to(&r, p);
                    snprintf(error, size, "%s cannot play with this PC: %s", their_name[0] ? their_name : pc_net_name(from_slot),
                             proto != PROTO ? "another version of Paprium Online" : strncmp(their_image, image, 16) ? "another build of the game" :
                             "one of you plays without the built game (interpreter)");
                    return -1;
                }
                if (!p->known)
                    say("joined", "%d %s", from_slot, their_name);
                p->addr = from;
                p->known = 1;
                p->last_heard = now_ms();
                if (their_name[0] && !names[from_slot][0])
                    snprintf(names[from_slot], NAME, "%s", their_name);
                if (!has_save) {
                    /* nothing more to send than the welcome, which goes out at the next pass */
                }
            } else if (type == T_READY && p->known) {
                unsigned mask = get8(&in);
                if (!in.bad && (mask == 0xFFu || !has_save))
                    p->ready = 1;
            } else if (type == T_BYE) {
                snprintf(error, size, "%s left before the start", pc_net_name(from_slot));
                return -1;
            }
        }
    }
    for (s = 1; s < players; s++) {
        Buf p;
        head(&p, T_GO);
        send_to(&p, &peers[s]);
        send_to(&p, &peers[s]);
        peers[s].last_heard = now_ms();
        peers[s].acked = -1;
        peers[s].in_top = delay - 1;
    }
    say("go", "players %d delay %d", players, delay);
    return 0;
}

static int start_guest(const char *image, int interp, PcNetGame *game, uint8_t *save, int *has_save, char *error, size_t size)
{
    uint8_t buf[1500];
    uint64_t t0 = now_ms(), last = 0;
    unsigned parts = 0;
    int welcomed = 0, saving = 0;
    const char *host_text = getenv("PAPNET_HOST");
    Peer *h = &peers[0];
    if (!host_text || parse_addr(host_text, &h->addr) != 0) {
        snprintf(error, size, "no host address (PAPNET_HOST)");
        return -1;
    }
    h->known = 1;
    say("wait", "the host at %s", host_text);
    for (;;) {
        In in;
        struct sockaddr_in from;
        int from_slot, type;
        uint64_t now = now_ms();
        if (now - t0 > JOIN_MS) {
            snprintf(error, size, "the host (%s) could not be reached", pc_net_name(0));
            return -1;
        }
        if (now - last >= 200) {
            Buf p;
            last = now;
            if (!welcomed) {
                head(&p, T_HELLO);
                putn(&p, image, 16);
                put8(&p, (unsigned)interp);
                putn(&p, names[slot], NAME);
                put16(&p, PROTO);
            } else {
                head(&p, T_READY);
                put8(&p, saving ? parts : 0xFFu);
            }
            send_to(&p, h);
            if (idle(welcomed ? "Online: receiving the host's game" : "Online: joining the host")) {
                snprintf(error, size, "you left before the start");
                return -1;
            }
        }
        if (!wait_readable(15))
            continue;
        while ((type = receive(&in, buf, sizeof(buf), &from, &from_slot)) >= 0) {
            if (from_slot != 0)
                continue;
            if (type == T_WELCOME) {
                int k;
                char who[3][NAME];
                players = (int)get8(&in);
                delay = (int)get8(&in);
                get_game(&in, game);
                saving = (int)get8(&in);
                for (k = 0; k < 3; k++) {
                    getn(&in, who[k], NAME);
                    who[k][NAME - 1] = 0;
                }
                if (in.bad || players < 2 || players > 3 || delay < 1 || delay > 15 || slot >= players)
                    continue;
                for (k = 0; k < 3; k++)
                    if (who[k][0])
                        snprintf(names[k], NAME, "%s", who[k]);
                if (!welcomed)
                    say("welcome", "players %d delay %d save %s", players, delay, saving ? "host's" : "blank");
                welcomed = 1;
                *has_save = saving;
            } else if (type == T_SAVE && welcomed) {
                unsigned k = get8(&in);
                if (k < PC_NET_SAVE_BYTES / 1024u && in.at + 1024 <= in.n) {
                    getn(&in, save + k * 1024u, 1024);
                    parts |= 1u << k;
                }
            } else if (type == T_REFUSE) {
                unsigned why = get8(&in);
                snprintf(error, size, "the host refused this PC: %s", why == 1 ? "another version of Paprium Online" : why == 2 ? "another build of the game" :
                         "one of you plays without the built game (interpreter)");
                return -1;
            } else if ((type == T_GO || type == T_FRAMES) && welcomed && (!saving || parts == 0xFFu)) {
                h->last_heard = now_ms();
                say("go", "players %d delay %d", players, delay);
                return 0;
            } else if (type == T_BYE) {
                snprintf(error, size, "the host left before the start");
                return -1;
            }
        }
    }
}

int pc_net_start(const char *image, int interp, PcNetGame *game, uint8_t *save, int *has_save, char *error, size_t error_size)
{
    char img[17];
    int rc, s, f;
    if (!pc_net_wanted())
        return 0;
    host = !strcmp(getenv("PAPNET_MODE"), "host");
    players = env_int("PAPNET_PLAYERS", 2, 2, 3);
    slot = host ? 0 : env_int("PAPNET_SLOT", 1, 1, 2);
    delay = env_int("PAPNET_DELAY", 3, 1, 15);
    match_id = (uint32_t)strtoul(getenv("PAPNET_MATCH") ? getenv("PAPNET_MATCH") : "0", NULL, 10);
    read_names();
    memset(img, 0, sizeof(img));
    snprintf(img, sizeof(img), "%s", image ? image : "");
    if (open_socket(env_int("PAPNET_PORT", 7210, 1, 65535), error, error_size) != 0)
        return -1;
    rc = host ? start_host(img, interp, game, save, *has_save, error, error_size) : start_guest(img, interp, game, save, has_save, error, error_size);
    if (rc != 0) {
        say("end", "%s", error);
        return -1;
    }
    /* The first frames, before any pad can arrive: nothing held, on every PC. */
    for (s = 0; s < 3; s++)
        for (f = 0; f < delay; f++) {
            pad[s][f] = 0;
            tag[s][f] = (uint32_t)f + 1u;
        }
    complete = -1;
    local_top = delay - 1;
    if (!host)
        peers[0].in_top = delay - 1;
    active = 1;
    return 0;
}

/* ---- the frames */
static int have(int s, uint32_t f) { return tag[s][f % RING] == f + 1u; }
static void set_pad(int s, uint32_t f, unsigned v) { pad[s][f % RING] = (uint16_t)v; tag[s][f % RING] = f + 1u; }

static void bye_all(int reason)
{
    Buf p;
    int s;
    if (sock == INVALID_SOCKET)
        return;
    head(&p, T_BYE);
    put8(&p, (unsigned)reason);
    for (s = 0; s < 3; s++)
        if (s != slot && peers[s].known) {
            send_to(&p, &peers[s]);
            send_to(&p, &peers[s]);
        }
}

static void hash_seen(int s, uint32_t frame, uint64_t h)
{
    peers[s].hash_frame[(frame / HASH_EVERY) % HASHES] = frame;
    peers[s].hash[(frame / HASH_EVERY) % HASHES] = h;
}

/* The host: a guest's hash against its own, when both are known. 1 when they differ. */
static int hash_differs(int s, uint32_t frame)
{
    unsigned k = (frame / HASH_EVERY) % HASHES;
    return my_hash_frame[k] == frame && peers[s].hash_frame[k] == frame && frame && my_hash[k] != peers[s].hash[k];
}

static void desync(uint32_t frame, int who)
{
    fail("the game went out of step at frame %u (%s): the game in line stops", (unsigned)frame, pc_net_name(who));
}

/* Host: put frames together while every pad is there. */
static void host_compose(void)
{
    for (;;) {
        uint32_t f = (uint32_t)(complete + 1);
        int s, ok = have(0, f);
        for (s = 1; s < players && ok; s++)
            if (!peers[s].gone || f < peers[s].gone_from)
                ok = have(s, f);
        if (!ok)
            return;
        for (s = 1; s < players; s++)
            if (peers[s].gone && f >= peers[s].gone_from)
                set_pad(s, f, 0);
        for (s = players; s < 3; s++)
            set_pad(s, f, 0);
        complete = f;
    }
}

static void host_send(int force)
{
    uint64_t now = now_ms();
    int s;
    if (!force && now - last_send < SEND_EVERY_MS)
        return;
    last_send = now;
    for (s = 1; s < players; s++) {
        Peer *p = &peers[s];
        Buf b;
        int64_t first = p->acked + 1, f;
        int n = 0, k;
        if (p->gone)
            continue;
        if (first < 0)
            first = 0;
        n = complete >= first ? (int)(complete - first + 1) : 0;
        if (n > BATCH)
            n = BATCH;                          /* the rest goes with the next packets, as the guest's ack moves on */
        head(&b, T_FRAMES);
        put32(&b, (uint32_t)p->in_top);
        put32(&b, (uint32_t)first);
        put8(&b, (unsigned)n);
        for (f = first; f < first + n; f++)
            for (k = 0; k < 3; k++)
                put16(&b, pad[k][(uint32_t)f % RING]);
        put64(&b, now);
        send_to(&b, p);
    }
}

static void guest_send(int force)
{
    uint64_t now = now_ms();
    Peer *h = &peers[0];
    Buf b;
    int64_t first = h->in_top + 1, f;
    int n;
    if (!force && now - last_send < SEND_EVERY_MS)
        return;
    last_send = now;
    n = local_top >= first ? (int)(local_top - first + 1) : 0;
    if (n > BATCH)
        n = BATCH;
    head(&b, T_INPUT);
    put32(&b, (uint32_t)complete);
    put32(&b, (uint32_t)first);
    put8(&b, (unsigned)n);
    for (f = first; f < first + n; f++)
        put16(&b, pad[slot][(uint32_t)f % RING]);
    put32(&b, last_hash_frame);
    put64(&b, last_hash);
    put64(&b, now);
    send_to(&b, h);
    {   /* once a second, the guest's own round trip to the host (pc_net_ping_ms) */
        static uint64_t last_ping;
        if (now - last_ping >= 1000) {
            Buf q;
            last_ping = now;
            head(&q, T_PING);
            put64(&q, now);
            send_to(&q, h);
        }
    }
}

/* Everything that came in. Returns -1 when the game in line is over. */
static int take_packets(void)
{
    uint8_t buf[1500];
    In in;
    struct sockaddr_in from;
    int from_slot, type;
    while ((type = receive(&in, buf, sizeof(buf), &from, &from_slot)) >= 0) {
        if (host) {
            Peer *p;
            if (from_slot < 1 || from_slot >= players)
                continue;
            p = &peers[from_slot];
            if (p->gone)
                continue;
            p->last_heard = now_ms();
            if (type == T_INPUT) {
                int64_t ack = (int32_t)get32(&in);
                uint32_t first = get32(&in), hf;
                unsigned n = get8(&in), k;
                uint64_t h, t;
                for (k = 0; k < n && !in.bad; k++) {
                    unsigned v = get16(&in);
                    if (!in.bad && !have(from_slot, first + k) && (int64_t)(first + k) > complete)
                        set_pad(from_slot, first + k, v & 0x0FFFu);
                }
                hf = get32(&in);
                h = get64(&in);
                t = get64(&in);
                (void)t;
                if (in.bad)
                    continue;
                if (ack > p->acked)
                    p->acked = ack;
                while (have(from_slot, (uint32_t)(p->in_top + 1)))
                    p->in_top++;
                if (hf) {
                    hash_seen(from_slot, hf, h);
                    if (hash_differs(from_slot, hf)) {
                        Buf d;
                        int s;
                        head(&d, T_DESYNC);
                        put32(&d, hf);
                        for (s = 1; s < players; s++)
                            if (!peers[s].gone) {
                                send_to(&d, &peers[s]);
                                send_to(&d, &peers[s]);
                            }
                        desync(hf, from_slot);
                        return -1;
                    }
                }
            } else if (type == T_PONG) {
                uint64_t t = get64(&in);
                if (!in.bad)
                    p->rtt = (int)(now_ms() - t);
            } else if (type == T_PING) {        /* a guest measures its round trip: its stamp goes back */
                uint64_t t = get64(&in);
                if (!in.bad) {
                    Buf b;
                    head(&b, T_PONG);
                    put64(&b, t);
                    send_to(&b, p);
                }
            } else if (type == T_BYE) {
                p->gone = 1;
                p->gone_from = (uint32_t)(complete + 1);
                say("left", "%d %s", from_slot, pc_net_name(from_slot));
            } else if (type == T_HELLO || type == T_READY) {
                Buf g;
                head(&g, T_GO);
                send_to(&g, p);
            }
        } else {
            Peer *h = &peers[0];
            if (from_slot != 0)
                continue;
            h->last_heard = now_ms();
            if (type == T_FRAMES) {
                int64_t in_top = (int32_t)get32(&in);
                uint32_t first = get32(&in);
                unsigned n = get8(&in), k, s;
                uint64_t t;
                for (k = 0; k < n && !in.bad; k++) {
                    unsigned v[3];
                    for (s = 0; s < 3; s++)
                        v[s] = get16(&in);
                    if (in.bad || (int64_t)(first + k) <= complete)
                        continue;
                    for (s = 0; s < 3; s++)
                        if (s != (unsigned)slot || !have(slot, first + k))
                            set_pad((int)s, first + k, v[s] & 0x0FFFu);
                    /* this PC's own pad: the host's copy is the one played, so a frame is the same everywhere */
                    pad[slot][(first + k) % RING] = (uint16_t)(v[slot] & 0x0FFFu);
                }
                t = get64(&in);
                if (in.bad)
                    continue;
                if (in_top > h->in_top)
                    h->in_top = in_top;
                {   /* the round trip, from the host's stamp echoed back: a pong */
                    Buf b;
                    head(&b, T_PONG);
                    put64(&b, t);
                    send_to(&b, h);
                }
            } else if (type == T_PING) {
                uint64_t t = get64(&in);
                Buf b;
                head(&b, T_PONG);
                put64(&b, t);
                send_to(&b, h);
            } else if (type == T_PONG) {
                uint64_t t = get64(&in);
                if (!in.bad)
                    h->rtt = (int)(now_ms() - t);
            } else if (type == T_DESYNC) {
                uint32_t f = get32(&in);
                desync(f, 0);
                return -1;
            } else if (type == T_BYE) {
                fail("%s (the host) left: the game in line is over", pc_net_name(0));
                return -1;
            }
        }
    }
    return 0;
}

/* A guest only completes frames in order; one received out of order (after a loss) is kept until the gap fills. */
static void guest_advance(void)
{
    for (;;) {
        uint32_t f = (uint32_t)(complete + 1);
        int s, ok = 1;
        for (s = 0; s < 3; s++)
            ok &= have(s, f);
        if (!ok)
            return;
        complete = f;
    }
}

static int check_lost(void)
{
    uint64_t now = now_ms();
    int s;
    if (!host) {
        if (now - peers[0].last_heard > LOST_MS) {
            fail("nothing from %s (the host) for %d s: the game in line is over", pc_net_name(0), LOST_MS / 1000);
            return -1;
        }
        return 0;
    }
    for (s = 1; s < players; s++) {
        Peer *p = &peers[s];
        if (!p->gone && now - p->last_heard > LOST_MS) {
            p->gone = 1;
            p->gone_from = (uint32_t)(p->in_top + 1 > complete + 1 ? p->in_top + 1 : complete + 1);
            say("left", "%d %s (no news for %d s)", s, pc_net_name(s), LOST_MS / 1000);
        }
    }
    return 0;
}

int pc_net_frame(uint32_t frame, uint32_t local, uint32_t pads[3])
{
    uint64_t t0 = now_ms(), last_idle = t0;
    uint32_t mine = frame + (uint32_t)delay;
    int s;
    if (!active)
        return -1;
    /* This PC's pad, for frame + delay. A guest's copy is replaced by the host's when that comes. */
    if ((int64_t)mine > local_top) {
        set_pad(slot, mine, local & 0x0FFFu);
        local_top = mine;
    }
    if (host)
        host_compose();
    for (;;) {
        if (take_packets() != 0) {
            active = 0;
            return -1;
        }
        if (host) {
            host_compose();
            host_send(0);
        } else {
            guest_advance();
            guest_send(0);
        }
        if ((int64_t)frame <= complete)
            break;
        if (check_lost() != 0) {
            active = 0;
            return -1;
        }
        wait_readable(1);
        if (now_ms() - last_idle >= 15) {
            char text[160] = "";
            last_idle = now_ms();
            if (last_idle - t0 >= 400) {
                int who = 0;
                if (host) {
                    for (s = 1; s < players; s++)
                        if (!peers[s].gone && !have(s, frame)) {
                            who = s;
                            break;
                        }
                }
                snprintf(text, sizeof(text), "Online: waiting for %s ...", pc_net_name(who));
            }
            if (idle(text[0] ? text : NULL)) {
                fail("you left the game in line");
                bye_all(BYE_QUIT);
                active = 0;
                return -1;
            }
        }
    }
    if (host)
        host_send(1);
    else
        guest_send(1);
    for (s = 0; s < 3; s++)
        pads[s] = pad[s][frame % RING];
    if (now_ms() - t0 >= 400)
        idle(NULL);
    return 0;
}

void pc_net_frame_end(uint32_t frame, uint64_t ram_hash)
{
    unsigned k;
    int s;
    if (!active || frame % HASH_EVERY || !frame)
        return;
    k = (frame / HASH_EVERY) % HASHES;
    my_hash_frame[k] = frame;
    my_hash[k] = ram_hash;
    last_hash_frame = frame;
    last_hash = ram_hash;
    if (host)
        for (s = 1; s < players; s++)
            if (!peers[s].gone && hash_differs(s, frame)) {
                Buf d;
                int t;
                head(&d, T_DESYNC);
                put32(&d, frame);
                for (t = 1; t < players; t++)
                    if (!peers[t].gone)
                        send_to(&d, &peers[t]);
                desync(frame, s);
                active = 0;
                return;
            }
}

void pc_net_pump(void)
{
    if (!active)
        return;
    if (take_packets() != 0 || check_lost() != 0) {
        active = 0;
        return;
    }
    if (host) {
        host_compose();
        host_send(0);
    } else {
        guest_advance();
        guest_send(0);
    }
}

void pc_net_stop(void)
{
    if (sock == INVALID_SOCKET)
        return;
    bye_all(BYE_QUIT);
    CLOSE_SOCKET(sock);
    sock = INVALID_SOCKET;
    active = 0;
}

int pc_net_ping_ms(void)
{
    int s, worst = -1;
    if (!active)
        return -1;
    if (!host)
        return peers[0].rtt ? peers[0].rtt : -1;
    for (s = 1; s < players; s++)
        if (!peers[s].gone && peers[s].rtt > worst)
            worst = peers[s].rtt;
    return worst;
}
