'use strict';
// Serveur du lobby Type X Recomp : HTTP (/health) + WebSocket sur le même port.
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { openStore } = require('./store');
const { createHub } = require('./hub');

const MAX_CONN = 64;
const AUTH_PER_MIN = 10;
const AUTH_TYPES = new Set(['login', 'register', 'resume']);
const PING_MS = Number(process.env.LOBBY_PING_MS) || 10000; // ping WebSocket de chaque client ; sans réponse au suivant, il est déconnecté

function start({ port = Number(process.env.LOBBY_PORT) || 8765, db = process.env.LOBBY_DB || '/app/data/lobby.db', quiet = false } = {}) {
  const store = openStore(db);
  let stopping = false;
  const hub = createHub(store);
  const attempts = new Map(); // ip -> [instants]
  const tooMany = (ip) => {
    const now = Date.now(), list = (attempts.get(ip) || []).filter((t) => now - t < 60000);
    list.push(now); attempts.set(ip, list);
    return list.length > AUTH_PER_MIN;
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ server, maxPayload: 70000 });
  wss.on('connection', (ws, req) => {
    if (wss.clients.size > MAX_CONN) { ws.close(1013, 'complet'); return; }
    const ip = req.socket.remoteAddress || '';
    const conn = {
      send: (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); },
      close: () => ws.close(4000, 'remplacé'),
      ip,
      ping: null,
    };
    const h = hub.connect(conn);
    ws.x2 = { conn, sent: 0, alive: true };
    ws.on('pong', () => {
      ws.x2.alive = true;
      if (ws.x2.sent) conn.ping = Math.max(1, Math.round(Number(process.hrtime.bigint() - ws.x2.sent) / 1e6));
    });
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m && AUTH_TYPES.has(m.type) && tooMany(ip)) {
        ws.send(JSON.stringify({ type: 'error', message: 'Trop de tentatives, réessayez dans une minute' }));
        return;
      }
      if (stopping) return;
      try { h.message(m); } catch (e) { if (!quiet) console.error('erreur', e); }
    });
    ws.on('close', () => { if (!stopping) h.close(); });
    ws.on('error', () => {});
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.x2) continue;
      if (!ws.x2.alive) { ws.terminate(); continue; } // pas de réponse au ping précédent : parti
      ws.x2.alive = false;
      ws.x2.sent = process.hrtime.bigint();
      try { ws.ping(); } catch { /* fermé entre-temps */ }
    }
    setTimeout(() => { if (!stopping) hub.pings(); }, 2000).unref();
  }, PING_MS);
  heartbeat.unref();
  return new Promise((resolve) => server.listen(port, () => {
    const p = server.address().port;
    if (!quiet) console.log(`Lobby en écoute sur le port ${p}`);
    resolve({
      port: p,
      close: () => new Promise((r) => { stopping = true; clearInterval(heartbeat); for (const c of wss.clients) c.terminate(); wss.close(); server.close(() => { store.close(); r(); }); }),
    });
  }));
}

if (require.main === module) start();
module.exports = { start };
