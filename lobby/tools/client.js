'use strict';
// Client de test : node tools/client.js <ws://hôte:port> <pseudo> <mot de passe>
// Se connecte, affiche la réponse et la liste des joueurs, puis se déconnecte.
const WebSocket = require('ws');
const [url, pseudo, password] = process.argv.slice(2);
if (!url || !pseudo || !password) { console.error('usage : client.js <ws://hôte:port> <pseudo> <mot de passe>'); process.exit(2); }
const ws = new WebSocket(url);
ws.on('open', () => ws.send(JSON.stringify({ type: 'login', pseudo, password })));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.type === 'error') { console.log('erreur :', m.message); ws.close(); }
  if (m.type === 'welcome') console.log('connecté :', m.pseudo, JSON.stringify(m.profile.total));
  if (m.type === 'players') { console.log('en ligne :', m.players.map((p) => p.pseudo).join(', ')); ws.close(); }
});
ws.on('error', (e) => { console.error('connexion impossible :', e.message); process.exit(1); });
