const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../store');

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const dataUrl = (mime, buf) => `data:${mime};base64,${buf.toString('base64')}`;
const day = 86400000;

test('inscription, connexion, mauvais mot de passe', () => {
  const s = openStore(':memory:');
  assert.deepEqual(s.register('Nico', 'motdepasse'), { ok: true });
  assert.deepEqual(s.login('Nico', 'motdepasse'), { ok: true });
  assert.equal(s.login('Nico', 'mauvais!!').error, 'Pseudo ou mot de passe incorrect');
  assert.equal(s.login('Inconnu', 'motdepasse').error, 'Pseudo ou mot de passe incorrect');
});

test('pseudo trop court et pseudo déjà pris refusés', () => {
  const s = openStore(':memory:');
  assert.match(s.register('ab', 'motdepasse').error, /^Pseudo \(3 à 16 caractères/);
  assert.match(s.register('Nico', 'court').error, /invalide$/);
  s.register('Nico', 'motdepasse');
  assert.equal(s.register('Nico', 'autremotdepasse').error, 'Pseudo déjà pris');
});

test('sessions : reprise, fermeture, expiration à 30 jours', () => {
  let t = 1_000_000;
  const s = openStore(':memory:', { now: () => t });
  s.register('Nico', 'motdepasse');
  const tok = s.newSession('Nico');
  assert.equal(s.resume(tok), 'Nico');
  assert.equal(s.resume('faux'), null);
  t += 29 * day; assert.equal(s.resume(tok), 'Nico');
  t += 2 * day; assert.equal(s.resume(tok), null);
  const tok2 = s.newSession('Nico');
  s.dropSession(tok2);
  assert.equal(s.resume(tok2), null);
});

test('avatar : PNG accepté, GIF refusé, trop lourd refusé sans perdre l\'ancien', () => {
  const s = openStore(':memory:');
  s.register('Nico', 'motdepasse');
  const url = dataUrl('image/png', PNG);
  const r = s.setAvatar('Nico', url);
  assert.equal(r.ok, true);
  assert.equal(r.hash, crypto.createHash('sha256').update(url).digest('hex').slice(0, 16));
  assert.equal(s.setAvatar('Nico', dataUrl('image/gif', Buffer.from('GIF89a'))).error, 'Image invalide (PNG, WebP ou JPEG)');
  const big = Buffer.concat([PNG, Buffer.alloc(49 * 1024)]);
  assert.equal(s.setAvatar('Nico', dataUrl('image/png', big)).error, 'Image trop lourde (48 Ko maximum)');
  assert.deepEqual(s.avatar('Nico'), { data: url, hash: r.hash });
  assert.equal(s.profile('Nico').avatarHash, r.hash);
});

test('changement de mot de passe', () => {
  const s = openStore(':memory:');
  s.register('Nico', 'motdepasse');
  assert.equal(s.setPassword('Nico', 'mauvais!!', 'nouveaumdp').error, 'Pseudo ou mot de passe incorrect');
  assert.deepEqual(s.setPassword('Nico', 'motdepasse', 'nouveaumdp'), { ok: true });
  assert.deepEqual(s.login('Nico', 'nouveaumdp'), { ok: true });
});

test("base de l'ancien serveur : les comptes restent utilisables", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-')), 'lobby.db');
  const old = new DatabaseSync(f);
  old.exec('CREATE TABLE users (pseudo TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, elo INTEGER NOT NULL DEFAULT 1000)');
  const salt = 'abcd';
  old.prepare('INSERT INTO users (pseudo, salt, hash) VALUES (?, ?, ?)').run('test', salt, crypto.scryptSync('motdepasse', salt, 32).toString('hex'));
  old.close();
  const s = openStore(f);
  assert.deepEqual(s.login('test', 'motdepasse'), { ok: true });
  assert.deepEqual(openStore(f).login('test', 'motdepasse'), { ok: true }, 'migration idempotente');
});

test('manche enregistrée : rangs, statistiques et derniers matchs', () => {
  const s = openStore(':memory:');
  s.register('Nico', 'motdepasse'); s.register('Ryuji', 'motdepasse');
  assert.deepEqual(s.stat('Nico', 'hsf2'), { rank: 0, pts: 0, wins: 0, losses: 0 });
  const m = s.createMatch('hsf2', 'Nico', 'Ryuji');
  const r = s.recordRound(m, 0, 'Nico');
  assert.equal(r.p1.delta, 100); assert.equal(r.p2.losses, 1);
  assert.equal(s.stat('Nico', 'hsf2').rank, 1);
  assert.equal(s.stat('Ryuji', 'hsf2').losses, 1);
  const p = s.profile('Nico');
  assert.deepEqual(p.stats, [{ game: 'hsf2', rank: 1, pts: 0, wins: 1, losses: 0 }]);
  assert.deepEqual(p.total, { wins: 1, losses: 0 });
  assert.deepEqual(p.best, { game: 'hsf2', rank: 1 });
  assert.equal(p.recent[0].won, true); assert.equal(p.recent[0].opponent, 'Ryuji'); assert.equal(p.recent[0].game, 'hsf2');
  assert.equal(s.profile('Ryuji').recent[0].won, false);
  s.endMatch(m);
});
