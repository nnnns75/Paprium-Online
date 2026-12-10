'use strict';
// Stockage du lobby (SQLite intégré à Node) : comptes, sessions, avatars, statistiques, matchs.
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const rank = require('./rank');

const ERR_FORM = 'Pseudo (3 à 16 caractères : lettres, chiffres, _ ou -) ou mot de passe (8 caractères minimum) invalide';
const ERR_TAKEN = 'Pseudo déjà pris';
const ERR_LOGIN = 'Pseudo ou mot de passe incorrect';
const ERR_IMG = 'Image invalide (PNG, WebP ou JPEG)';
const ERR_BIG = 'Image trop lourde (48 Ko maximum)';
const SESSION_MS = 30 * 86400000;
const AVATAR_MAX = 48 * 1024;

const validPseudo = (p) => typeof p === 'string' && /^[A-Za-z0-9_-]{3,16}$/.test(p);
const validPw = (pw) => typeof pw === 'string' && pw.length >= 8 && pw.length <= 100;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function imageKind(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function openStore(file, { now = Date.now } = {}) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS users (pseudo TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, pseudo TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS stats (pseudo TEXT NOT NULL, game TEXT NOT NULL, rank INTEGER NOT NULL, pts INTEGER NOT NULL,
      wins INTEGER NOT NULL, losses INTEGER NOT NULL, PRIMARY KEY (pseudo, game));
    CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, game TEXT NOT NULL, p1 TEXT NOT NULL, p2 TEXT NOT NULL,
      started INTEGER NOT NULL, ended INTEGER);
    CREATE TABLE IF NOT EXISTS rounds (match TEXT NOT NULL, n INTEGER NOT NULL, winner TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (match, n));`);
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
  if (!cols.includes('created')) db.exec('ALTER TABLE users ADD COLUMN created INTEGER');

  const q = {
    user: db.prepare('SELECT pseudo, salt, hash, avatar FROM users WHERE pseudo = ?'),
    addUser: db.prepare('INSERT INTO users (pseudo, salt, hash, created) VALUES (?, ?, ?, ?)'),
    setPw: db.prepare('UPDATE users SET salt = ?, hash = ? WHERE pseudo = ?'),
    setAvatar: db.prepare('UPDATE users SET avatar = ? WHERE pseudo = ?'),
    addSession: db.prepare('INSERT INTO sessions (token_hash, pseudo, expires) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT pseudo, expires FROM sessions WHERE token_hash = ?'),
    dropSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purge: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
    stat: db.prepare('SELECT rank, pts, wins, losses FROM stats WHERE pseudo = ? AND game = ?'),
    putStat: db.prepare(`INSERT INTO stats (pseudo, game, rank, pts, wins, losses) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (pseudo, game) DO UPDATE SET rank = excluded.rank, pts = excluded.pts, wins = excluded.wins, losses = excluded.losses`),
    stats: db.prepare('SELECT game, rank, pts, wins, losses FROM stats WHERE pseudo = ? ORDER BY game'),
    addMatch: db.prepare('INSERT INTO matches (id, game, p1, p2, started) VALUES (?, ?, ?, ?, ?)'),
    match: db.prepare('SELECT id, game, p1, p2 FROM matches WHERE id = ?'),
    endMatch: db.prepare('UPDATE matches SET ended = ? WHERE id = ? AND ended IS NULL'),
    addRound: db.prepare('INSERT INTO rounds (match, n, winner, at) VALUES (?, ?, ?, ?)'),
    recent: db.prepare(`SELECT r.match, m.game, m.p1, m.p2, r.winner, r.at FROM rounds r JOIN matches m ON m.id = r.match
      WHERE m.p1 = ? OR m.p2 = ? ORDER BY r.at DESC, r.rowid DESC LIMIT 10`),
  };

  const checkPw = (u, pw) => !!u && validPw(pw) &&
    crypto.timingSafeEqual(Buffer.from(hashPw(pw, u.salt)), Buffer.from(u.hash));
  const stat = (pseudo, game) => {
    const s = q.stat.get(pseudo, game);
    return s ? { rank: s.rank, pts: s.pts, wins: s.wins, losses: s.losses } : { rank: 0, pts: 0, wins: 0, losses: 0 };
  };

  return {
    register(pseudo, pw) {
      if (!validPseudo(pseudo) || !validPw(pw)) return { error: ERR_FORM };
      if (q.user.get(pseudo)) return { error: ERR_TAKEN };
      const salt = crypto.randomBytes(16).toString('hex');
      q.addUser.run(pseudo, salt, hashPw(pw, salt), now());
      return { ok: true };
    },
    login(pseudo, pw) {
      if (!validPseudo(pseudo) || !validPw(pw)) return { error: ERR_LOGIN };
      return checkPw(q.user.get(pseudo), pw) ? { ok: true } : { error: ERR_LOGIN };
    },
    newSession(pseudo) {
      q.purge.run(now());
      const token = crypto.randomBytes(32).toString('hex');
      q.addSession.run(sha(token), pseudo, now() + SESSION_MS);
      return token;
    },
    resume(token) {
      if (typeof token !== 'string') return null;
      const s = q.session.get(sha(token));
      return s && s.expires > now() ? s.pseudo : null;
    },
    dropSession(token) { if (typeof token === 'string') q.dropSession.run(sha(token)); },
    setAvatar(pseudo, dataUrl) {
      const m = typeof dataUrl === 'string' && /^data:image\/(png|webp|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!m) return { error: ERR_IMG };
      const buf = Buffer.from(m[2], 'base64');
      if (imageKind(buf) !== m[1]) return { error: ERR_IMG };
      if (buf.length > AVATAR_MAX) return { error: ERR_BIG };
      q.setAvatar.run(dataUrl, pseudo);
      return { ok: true, hash: sha(dataUrl).slice(0, 16) };
    },
    avatar(pseudo) {
      const u = q.user.get(pseudo);
      return u && u.avatar ? { data: u.avatar, hash: sha(u.avatar).slice(0, 16) } : null;
    },
    setPassword(pseudo, old, neu) {
      if (!checkPw(q.user.get(pseudo), old)) return { error: ERR_LOGIN };
      if (!validPw(neu)) return { error: ERR_FORM };
      const salt = crypto.randomBytes(16).toString('hex');
      q.setPw.run(salt, hashPw(neu, salt), pseudo);
      return { ok: true };
    },
    exists(pseudo) { return !!q.user.get(pseudo); },
    stat,
    profile(pseudo) {
      const u = q.user.get(pseudo);
      if (!u) return null;
      const stats = q.stats.all(pseudo).map((s) => ({ game: s.game, rank: s.rank, pts: s.pts, wins: s.wins, losses: s.losses }));
      const total = stats.reduce((t, s) => ({ wins: t.wins + s.wins, losses: t.losses + s.losses }), { wins: 0, losses: 0 });
      const top = stats.reduce((b, s) => (!b || s.rank > b.rank || (s.rank === b.rank && s.pts > b.pts) ? s : b), null);
      const recent = q.recent.all(pseudo, pseudo).map((r) => ({
        match: r.match, game: r.game, opponent: r.p1 === pseudo ? r.p2 : r.p1, won: r.winner === pseudo, at: r.at,
      }));
      return { pseudo, avatarHash: u.avatar ? sha(u.avatar).slice(0, 16) : null, stats, total,
        best: top ? { game: top.game, rank: top.rank } : null, recent };
    },
    createMatch(game, p1, p2) {
      const id = 'm' + crypto.randomBytes(6).toString('hex');
      q.addMatch.run(id, game, p1, p2, now());
      return id;
    },
    /** Applique le combat `n` du match aux deux joueurs (rangs d'avant le combat), en une transaction. */
    recordRound(matchId, n, winner) {
      const m = q.match.get(matchId);
      if (!m || (winner !== m.p1 && winner !== m.p2)) return null;
      const a = stat(m.p1, m.game), b = stat(m.p2, m.game);
      const r1 = rank.apply(a, winner === m.p1, b.rank), r2 = rank.apply(b, winner === m.p2, a.rank);
      db.exec('BEGIN');
      try {
        q.addRound.run(matchId, n, winner, now());
        q.putStat.run(m.p1, m.game, r1.rank, r1.pts, r1.wins, r1.losses);
        q.putStat.run(m.p2, m.game, r2.rank, r2.pts, r2.wins, r2.losses);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return { p1: r1, p2: r2 };
    },
    endMatch(id) { q.endMatch.run(now(), id); },
    close() { db.close(); },
  };
}

module.exports = { openStore, ERR_LOGIN, ERR_FORM };
