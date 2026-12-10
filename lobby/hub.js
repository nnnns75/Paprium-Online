'use strict';
// Logique du lobby : connexions, présence, défis, matchs et résultats. Sans réseau (voir server.js).
const CHALLENGE_MS = 60000;
const CLAIM_MS = 120000;
const DELAY = 3;
// Salons (Paprium Online) : 2 ou 3 joueurs, sans classement. Seuls les clients qui annoncent un jeu de
// ROOM_GAMES les voient ; les autres (Type X Recomp) ne reçoivent rien de nouveau.
const ROOM_GAMES = new Set(['paprium']);
const ROOM_MAX = 3;
const ROOM_MODES = new Set(['coop', 'trio', 'arcade']); // coop : 2 joueurs ; trio : 3-Player Mode (3 requis) ; arcade : Multiplayer 2-3
const INVITE_MS = 60000;

function createHub(store, { timers = { set: setTimeout, clear: clearTimeout } } = {}) {
  const sessions = new Map(); // pseudo -> session { conn, pseudo, token, games, ip, match }
  const pending = new Map();  // "de>à" -> { from, to, game, timer }
  const matches = new Map();  // id -> { id, game, p1, p2, claims: Map(round -> {p: won}), timers: Map(round -> timer) }
  const rooms = new Map();    // id -> { id, game, host, mode, delay, members: [{ pseudo, ready }], playing, match }
  let roomSeq = 0;

  const send = (s, o) => { if (s) s.conn.send(o); };
  const status = (s) => (s.match || (s.room && rooms.get(s.room)?.playing) ? 'match' : 'online');
  // l'hôte (joueur 1) d'un match en cours annonce de quoi le regarder (mode spectateur) : le jeu,
  // l'adversaire, les rangs et son adresse Tailscale (les joueurs se l'échangent déjà en match)
  const watchInfo = (s) => {
    const mt = s.match ? matches.get(s.match) : null;
    if (!mt || mt.p1 !== s.pseudo || !s.ip) return undefined;
    return { match: mt.id, game: mt.game, opponent: mt.p2, ip: s.ip,
      ranks: [store.stat(mt.p1, mt.game).rank, store.stat(mt.p2, mt.game).rank] };
  };
  const players = () => [...sessions.values()].map((s) => {
    const p = store.profile(s.pseudo);
    const watch = watchInfo(s);
    return { pseudo: s.pseudo, avatarHash: p.avatarHash, status: status(s), games: s.games, best: p.best, ping: s.ping ?? null,
      ...(watch ? { watch } : {}) };
  });
  const broadcast = (o, except) => { for (const s of sessions.values()) if (s !== except) send(s, o); };
  const sendPlayers = () => broadcast({ type: 'players', players: players() });

  // ---- salons
  const roomView = (r) => ({ id: r.id, game: r.game, host: r.host, mode: r.mode, delay: r.delay, playing: r.playing,
    members: r.members.map((m, slot) => ({ pseudo: m.pseudo, slot, ready: m.ready, ping: sessions.get(m.pseudo)?.ping ?? null })) });
  const seesRooms = (s) => s.games.some((g) => ROOM_GAMES.has(g));
  function sendRooms() {
    const list = [...rooms.values()].map(roomView);
    for (const s of sessions.values()) if (seesRooms(s)) send(s, { type: 'rooms', rooms: list });
  }
  function leaveRoom(s, why) {
    const r = s.room ? rooms.get(s.room) : null;
    s.room = null;
    if (!r) return;
    if (r.host === s.pseudo) { // l'hôte part : le salon ferme
      rooms.delete(r.id);
      for (const m of r.members) {
        const o = sessions.get(m.pseudo);
        if (o && o !== s) { o.room = null; send(o, { type: 'room_closed', room: r.id, reason: why || "L'hôte a quitté le salon" }); }
      }
    } else {
      r.members = r.members.filter((m) => m.pseudo !== s.pseudo);
      if (!r.playing) for (const m of r.members) m.ready = false;
    }
    sendRooms(); sendPlayers();
  }
  function roomMessage(s, m) {
    const me = s.pseudo, err = (message) => send(s, { type: 'error', message });
    const r = s.room ? rooms.get(s.room) : null;
    const isHost = r && r.host === me;
    switch (m.type) {
      case 'rooms': return send(s, { type: 'rooms', rooms: [...rooms.values()].map(roomView) });
      case 'room_create': {
        if (!ROOM_GAMES.has(m.game) || !s.games.includes(m.game)) return err('Jeu inconnu');
        if (s.match) return err('Déjà en match');
        if (!s.ip) return err('Connexion Tailscale manquante');
        if (r) leaveRoom(s);
        const id = 'r' + (++roomSeq);
        rooms.set(id, { id, game: m.game, host: me, mode: ROOM_MODES.has(m.mode) ? m.mode : 'coop',
          delay: Number.isInteger(m.delay) && m.delay >= 1 && m.delay <= 15 ? m.delay : DELAY, members: [{ pseudo: me, ready: true }], playing: false, match: 0 });
        s.room = id;
        sendRooms(); sendPlayers();
        return send(s, { type: 'room_joined', room: id });
      }
      case 'room_join': {
        const t = rooms.get(m.room);
        if (!t) return err('Salon introuvable');
        if (t === r) return;
        if (!s.games.includes(t.game)) return err("Vous n'avez pas ce jeu");
        if (t.playing) return err('Partie en cours dans ce salon');
        if (t.members.length >= ROOM_MAX) return err('Salon complet (3 joueurs)');
        if (s.match) return err('Déjà en match');
        if (!s.ip) return err('Connexion Tailscale manquante');
        if (r) leaveRoom(s);
        t.members.push({ pseudo: me, ready: false });
        s.room = t.id;
        sendRooms(); sendPlayers();
        return send(s, { type: 'room_joined', room: t.id });
      }
      case 'room_leave': return leaveRoom(s);
      case 'room_invite': {
        const t = sessions.get(m.to);
        if (!r) return err("Vous n'êtes dans aucun salon");
        if (!t || t === s || !t.games.includes(r.game)) return err('Joueur introuvable ou sans le jeu');
        return send(t, { type: 'room_invite', from: me, room: r.id, game: r.game, expires: INVITE_MS });
      }
      case 'room_set': {
        if (!isHost || r.playing) return;
        if (ROOM_MODES.has(m.mode)) r.mode = m.mode;
        if (Number.isInteger(m.delay) && m.delay >= 1 && m.delay <= 15) r.delay = m.delay;
        for (const x of r.members) x.ready = x.pseudo === r.host;
        return sendRooms();
      }
      case 'room_ready': {
        if (!r || r.playing) return;
        const x = r.members.find((y) => y.pseudo === me);
        if (x) x.ready = m.ready !== false;
        return sendRooms();
      }
      case 'room_kick': {
        if (!isHost || m.pseudo === me) return;
        const o = sessions.get(m.pseudo);
        if (!o || o.room !== r.id) return;
        leaveRoom(o);
        return send(o, { type: 'room_closed', room: r.id, reason: "Exclu du salon par l'hôte" });
      }
      case 'room_start': {
        if (!isHost || r.playing) return;
        const n = r.members.length;
        if (n < 2) return err('Il faut au moins 2 joueurs');
        if (r.mode === 'trio' && n !== 3) return err('Le mode 3 joueurs demande 3 joueurs');
        if (r.mode === 'coop' && n !== 2) return err('Le mode coop se joue à 2 : choisissez Arcade ou 3 joueurs');
        if (!r.members.every((x) => x.ready)) return err('Tout le monde doit être prêt');
        const ss = r.members.map((x) => sessions.get(x.pseudo));
        if (ss.some((x) => !x || !x.ip)) return err('Connexion Tailscale manquante');
        r.playing = true;
        r.match = (Date.now() & 0x7fffffff) ^ (++roomSeq << 8);
        const names = r.members.map((x) => x.pseudo);
        ss.forEach((x, slot) => send(x, { type: 'room_go', room: r.id, game: r.game, match: r.match, slot, players: n, mode: r.mode,
          delay: r.delay, names, peers: slot === 0 ? ss.slice(1).map((y) => y.ip) : [ss[0].ip] }));
        sendRooms(); return sendPlayers();
      }
      case 'room_end': { // la partie est finie pour ce joueur ; l'hôte rouvre le salon
        if (!r || !r.playing || m.match !== r.match) return;
        if (isHost) {
          r.playing = false;
          for (const x of r.members) x.ready = x.pseudo === r.host;
          for (const x of r.members) { const o = sessions.get(x.pseudo); if (o && o !== s) send(o, { type: 'room_over', room: r.id, match: r.match }); }
          sendRooms(); sendPlayers();
        }
        return;
      }
      default:
    }
  }

  function dropPending(pseudo) {
    for (const [k, c] of pending) if (c.from === pseudo || c.to === pseudo) { timers.clear(c.timer); pending.delete(k); }
  }
  function endMatch(id) {
    const m = matches.get(id);
    if (!m) return;
    for (const t of m.timers.values()) timers.clear(t);
    matches.delete(id);
    store.endMatch(id);
    for (const p of [m.p1, m.p2]) { const s = sessions.get(p); if (s && s.match === id) s.match = null; }
  }

  function welcome(conn, pseudo, token) {
    const old = sessions.get(pseudo);
    const s = { conn, pseudo, token, games: [], ip: '', match: null, room: null, ping: conn.ping ?? null };
    if (old) { // même compte ailleurs : l'ancienne connexion est remplacée
      if (old.match) endMatch(old.match);
      if (old.room) leaveRoom(old, 'Hôte connecté ailleurs');
      dropPending(pseudo);
      old.replaced = true;
      send(old, { type: 'kicked', reason: 'Connecté ailleurs' });
      old.conn.close();
    }
    sessions.set(pseudo, s);
    send(s, { type: 'welcome', pseudo, token, profile: store.profile(pseudo) });
    if (!old) broadcast({ type: 'online', pseudo, avatarHash: store.profile(pseudo).avatarHash }, s);
    sendPlayers();
    return s;
  }

  function leave(s) {
    if (!s || s.replaced || sessions.get(s.pseudo) !== s) return;
    if (s.match) endMatch(s.match);
    dropPending(s.pseudo);
    if (s.room) leaveRoom(s);
    sessions.delete(s.pseudo);
    broadcast({ type: 'offline', pseudo: s.pseudo });
    sendPlayers();
  }

  function claim(s, m, round, won) {
    if (!m.claims.has(round)) {
      m.claims.set(round, {});
      m.timers.set(round, timers.set(() => { m.claims.delete(round); m.timers.delete(round); }, CLAIM_MS));
    }
    const c = m.claims.get(round);
    c[s.pseudo] = won;
    if (!(m.p1 in c) || !(m.p2 in c)) return;
    timers.clear(m.timers.get(round)); m.timers.delete(round); m.claims.delete(round);
    const a = sessions.get(m.p1), b = sessions.get(m.p2);
    if (c[m.p1] === c[m.p2]) {
      const o = { type: 'round', match: m.id, round, state: 'disputed' };
      send(a, o); send(b, o);
      return;
    }
    const r = store.recordRound(m.id, round, c[m.p1] ? m.p1 : m.p2);
    if (!r) return;
    send(a, { type: 'round', match: m.id, round, state: 'counted', me: r.p1 });
    send(b, { type: 'round', match: m.id, round, state: 'counted', me: r.p2 });
    sendPlayers();
  }

  // ping (ms) de chaque connexion, mesuré par server.js ; la liste n'est renvoyée que si un ping a
  // changé de plus de 10 ms (ou est apparu), au plus une fois par appel de pings()
  function pings() {
    let changed = false;
    for (const s of sessions.values()) {
      const p = s.conn.ping ?? null;
      if (p !== s.ping && (s.ping == null || p == null || Math.abs(p - s.ping) > 10)) { s.ping = p; changed = true; }
    }
    if (changed) sendPlayers();
  }

  function connect(conn) {
    let s = null;
    const err = (message) => conn.send({ type: 'error', message });
    return {
      message(m) {
        if (!m || typeof m.type !== 'string') return;
        if (m.type === 'ping') return conn.send({ type: 'pong', t: typeof m.t === 'number' ? m.t : 0 });
        if (!s || s.replaced) {
          s = null;
          if (m.type === 'register' || m.type === 'login') {
            const r = m.type === 'register' ? store.register(m.pseudo, m.password) : store.login(m.pseudo, m.password);
            if (r.error) return err(r.error);
            s = welcome(conn, m.pseudo, store.newSession(m.pseudo));
          } else if (m.type === 'resume') {
            const pseudo = store.resume(m.token);
            if (!pseudo) return err('Session expirée, reconnectez-vous');
            s = welcome(conn, pseudo, m.token);
          }
          return;
        }
        const me = s.pseudo;
        switch (m.type) {
          case 'logout': store.dropSession(s.token); leave(s); s = null; return;
          case 'games':
            s.games = Array.isArray(m.ids) ? m.ids.filter((g) => typeof g === 'string' && g.length <= 32).slice(0, 64) : [];
            if (seesRooms(s)) send(s, { type: 'rooms', rooms: [...rooms.values()].map(roomView) });
            return sendPlayers();
          case 'tailnet': s.ip = typeof m.ip === 'string' && /^[0-9a-f.:]{3,45}$/i.test(m.ip) ? m.ip : ''; return;
          case 'set_avatar': {
            const r = store.setAvatar(me, m.data);
            if (r.error) return err(r.error);
            send(s, { type: 'profile', ...store.profile(me) });
            return sendPlayers();
          }
          case 'set_password': {
            const r = store.setPassword(me, m.old, m.new);
            return r.error ? err(r.error) : send(s, { type: 'ok', what: 'password' });
          }
          case 'avatar': {
            const a = typeof m.pseudo === 'string' ? store.avatar(m.pseudo) : null;
            return send(s, { type: 'avatar', pseudo: m.pseudo, data: a ? a.data : null });
          }
          case 'profile': {
            const p = typeof m.pseudo === 'string' ? store.profile(m.pseudo) : null;
            return p ? send(s, { type: 'profile', ...p }) : err('Joueur introuvable');
          }
          case 'rooms': case 'room_create': case 'room_join': case 'room_leave': case 'room_invite': case 'room_set':
          case 'room_ready': case 'room_kick': case 'room_start': case 'room_end':
            return roomMessage(s, m);
          case 'challenge': {
            const t = sessions.get(m.to);
            if (!t || t === s) return err('Joueur introuvable');
            if (!s.games.includes(m.game) || !t.games.includes(m.game)) return err("Vous n'avez pas ce jeu tous les deux");
            if (s.match || t.match) return err('Un des joueurs est déjà en match');
            if (!s.ip || !t.ip) return err('Connexion Tailscale manquante');
            const key = me + '>' + t.pseudo;
            if (pending.has(key)) return;
            const c = { from: me, to: t.pseudo, game: m.game };
            c.timer = timers.set(() => {
              pending.delete(key);
              send(sessions.get(c.to), { type: 'challenge_gone', from: c.from });
              send(sessions.get(c.from), { type: 'challenge_gone', to: c.to });
            }, CHALLENGE_MS);
            pending.set(key, c);
            return send(t, { type: 'challenge', from: me, game: m.game, expires: CHALLENGE_MS });
          }
          case 'accept': case 'decline': {
            const key = m.from + '>' + me, c = pending.get(key);
            if (!c) return err('Défi expiré');
            timers.clear(c.timer); pending.delete(key);
            const o = sessions.get(c.from);
            if (!o) return err('Défi expiré');
            if (m.type === 'decline') return send(o, { type: 'declined', by: me });
            if (s.match || o.match) return err('Un des joueurs est déjà en match');
            if (s.room) leaveRoom(s);
            if (o.room) leaveRoom(o);
            dropPending(me); dropPending(c.from);
            const id = store.createMatch(c.game, c.from, me);
            matches.set(id, { id, game: c.game, p1: c.from, p2: me, claims: new Map(), timers: new Map() });
            o.match = id; s.match = id;
            for (const [x, y, side] of [[o, s, 1], [s, o, 2]]) {
              const mine = store.stat(x.pseudo, c.game), theirs = store.stat(y.pseudo, c.game);
              send(x, { type: 'match', match: id, game: c.game, side, peer: y.ip, delay: DELAY, me: { rank: mine.rank, pts: mine.pts },
                opponent: { pseudo: y.pseudo, rank: theirs.rank, pts: theirs.pts, avatarHash: store.profile(y.pseudo).avatarHash } });
            }
            return sendPlayers();
          }
          case 'result': {
            const mt = matches.get(m.match);
            if (!mt || (mt.p1 !== me && mt.p2 !== me) || !Number.isInteger(m.round) || m.round < 0) return;
            return claim(s, mt, m.round, m.won === true);
          }
          case 'match_end':
            if (s.match && s.match === m.match) { endMatch(m.match); sendPlayers(); }
            return;
          default:
        }
      },
      close() { leave(s); s = null; },
    };
  }

  return { connect, pings, online: () => sessions.size };
}

module.exports = { createHub };
