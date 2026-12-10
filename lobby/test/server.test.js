const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { start } = require('../server');

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const got = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw); got.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  return {
    ws, got,
    open: () => new Promise((r) => ws.once('open', r)),
    say: (o) => ws.send(JSON.stringify(o)),
    wait: (type, pred = () => true) => {
      const old = got.find((m) => m.type === type && pred(m));
      if (old) { got.splice(got.indexOf(old), 1); return Promise.resolve(old); }
      return new Promise((res) => waiters.push({ pred: (m) => m.type === type && pred(m) && (got.splice(got.indexOf(m), 1), true), res }));
    },
  };
}

test('serveur complet : santé, inscription, défi, résultat compté', async () => {
  const srv = await start({ port: 0, db: ':memory:', quiet: true });
  try {
    const health = await new Promise((r) => http.get(`http://127.0.0.1:${srv.port}/health`, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => r(b)); }));
    assert.equal(health, 'ok');
    const a = client(srv.port), b = client(srv.port);
    await a.open(); await b.open();
    a.say({ type: 'register', pseudo: 'Nico', password: 'motdepasse' });
    await a.wait('welcome');
    a.say({ type: 'games', ids: ['hsf2'] }); a.say({ type: 'tailnet', ip: '100.64.0.1' });
    b.say({ type: 'register', pseudo: 'Ryuji', password: 'motdepasse' });
    await b.wait('welcome');
    b.say({ type: 'games', ids: ['hsf2'] }); b.say({ type: 'tailnet', ip: '100.64.0.2' });
    assert.equal((await a.wait('online')).pseudo, 'Ryuji');
    await a.wait('players', (m) => m.players.length === 2 && m.players.every((p) => p.games.length === 1));
    a.say({ type: 'challenge', to: 'Ryuji', game: 'hsf2' });
    await b.wait('challenge');
    b.say({ type: 'accept', from: 'Nico' });
    const m = await a.wait('match');
    a.say({ type: 'result', match: m.match, round: 0, won: true });
    b.say({ type: 'result', match: m.match, round: 0, won: false });
    assert.equal((await a.wait('round')).state, 'counted');
    a.ws.close(); b.ws.close();
  } finally { await srv.close(); }
});

test('11e tentative de connexion en une minute : refusée', async () => {
  const srv = await start({ port: 0, db: ':memory:', quiet: true });
  try {
    const a = client(srv.port);
    await a.open();
    for (let i = 0; i < 10; i++) { a.say({ type: 'login', pseudo: 'Nico', password: 'mauvaismdp' }); await a.wait('error'); }
    a.say({ type: 'login', pseudo: 'Nico', password: 'mauvaismdp' });
    assert.equal((await a.wait('error')).message, 'Trop de tentatives, réessayez dans une minute');
    a.ws.close();
  } finally { await srv.close(); }
});

test('message non JSON ignoré, connexion gardée', async () => {
  const srv = await start({ port: 0, db: ':memory:', quiet: true });
  try {
    const a = client(srv.port);
    await a.open();
    a.ws.send('pas du json');
    a.say({ type: 'register', pseudo: 'Nico', password: 'motdepasse' });
    assert.equal((await a.wait('welcome')).pseudo, 'Nico');
    a.ws.close();
  } finally { await srv.close(); }
});
