const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('../store');
const { createHub } = require('../hub');

function setup() {
  const store = openStore(':memory:');
  const hub = createHub(store, { timers: { set: () => 0, clear: () => {} } });
  let n = 0;
  const client = (pseudo, games = ['paprium']) => {
    const c = { got: [], closed: false, send(o) { this.got.push(o); }, close() { this.closed = true; } };
    c.h = hub.connect(c);
    c.say = (o) => c.h.message(o);
    c.last = (type) => [...c.got].reverse().find((m) => m.type === type);
    store.register(pseudo, 'motdepasse');
    c.say({ type: 'login', pseudo, password: 'motdepasse' });
    c.say({ type: 'games', ids: games });
    c.say({ type: 'tailnet', ip: '100.64.0.' + (++n) });
    return c;
  };
  return { client };
}

test('salon à 3 : création, entrée, prêts, départ ; chacun reçoit sa place et ses pairs', () => {
  const { client } = setup();
  const a = client('Nico'), b = client('Ryuji'), c = client('Kaz');
  a.say({ type: 'room_create', game: 'paprium', mode: 'trio', delay: 4 });
  const id = a.last('room_joined').room;
  b.say({ type: 'room_join', room: id });
  c.say({ type: 'room_join', room: id });
  assert.deepEqual(c.last('rooms').rooms[0].members.map((m) => [m.pseudo, m.slot, m.ready]), [['Nico', 0, true], ['Ryuji', 1, false], ['Kaz', 2, false]]);
  a.say({ type: 'room_start' });
  assert.equal(a.last('error').message, 'Tout le monde doit être prêt');
  b.say({ type: 'room_ready' }); c.say({ type: 'room_ready' });
  a.say({ type: 'room_start' });
  const ga = a.last('room_go'), gb = b.last('room_go'), gc = c.last('room_go');
  assert.equal(ga.slot, 0); assert.equal(gb.slot, 1); assert.equal(gc.slot, 2);
  assert.deepEqual(ga.peers, ['100.64.0.2', '100.64.0.3']);
  assert.deepEqual(gb.peers, ['100.64.0.1']);
  assert.deepEqual(gc.names, ['Nico', 'Ryuji', 'Kaz']);
  assert.equal(gc.delay, 4); assert.equal(gc.players, 3); assert.equal(gc.mode, 'trio');
  assert.equal(ga.match, gc.match);
  assert.equal(a.last('players').players.find((p) => p.pseudo === 'Kaz').status, 'match');
  const d = client('Majima');
  d.say({ type: 'room_join', room: id });
  assert.equal(d.last('error').message, 'Partie en cours dans ce salon');
  a.say({ type: 'room_end', match: ga.match });
  assert.equal(b.last('room_over').match, ga.match);
  assert.equal(a.last('rooms').rooms[0].playing, false);
});

test('modes : coop à 2 seulement, trio à 3 seulement', () => {
  const { client } = setup();
  const a = client('Alpha'), b = client('Bravo'), c = client('Charlie');
  a.say({ type: 'room_create', game: 'paprium', mode: 'trio' });
  const id = a.last('room_joined').room;
  b.say({ type: 'room_join', room: id }); b.say({ type: 'room_ready' });
  a.say({ type: 'room_start' });
  assert.equal(a.last('error').message, 'Le mode 3 joueurs demande 3 joueurs');
  a.say({ type: 'room_set', mode: 'coop' });
  assert.equal(a.last('rooms').rooms[0].members[1].ready, false, 'changer le mode remet les prêts à zéro');
  c.say({ type: 'room_join', room: id }); b.say({ type: 'room_ready' }); c.say({ type: 'room_ready' });
  a.say({ type: 'room_start' });
  assert.match(a.last('error').message, /coop se joue à 2/);
  a.say({ type: 'room_set', mode: 'arcade' }); b.say({ type: 'room_ready' }); c.say({ type: 'room_ready' });
  a.say({ type: 'room_start' });
  assert.equal(c.last('room_go').players, 3);
});

test("salon complet, départ de l'hôte, exclusion, invitation", () => {
  const { client } = setup();
  const a = client('Alpha'), b = client('Bravo'), c = client('Charlie'), d = client('Delta');
  a.say({ type: 'room_create', game: 'paprium' });
  const id = a.last('room_joined').room;
  for (const x of [b, c]) x.say({ type: 'room_join', room: id });
  d.say({ type: 'room_join', room: id });
  assert.equal(d.last('error').message, 'Salon complet (3 joueurs)');
  a.say({ type: 'room_kick', pseudo: 'Charlie' });
  assert.equal(c.last('room_closed').reason, "Exclu du salon par l'hôte");
  a.say({ type: 'room_invite', to: 'Delta' });
  assert.equal(d.last('room_invite').room, id);
  a.h.close();
  assert.equal(b.last('room_closed').room, id);
  assert.equal(b.last('rooms').rooms.length, 0);
});

test('les clients Type X (sans paprium) ne voient pas les salons', () => {
  const { client } = setup();
  const x = client('Xray', ['hsf2']), a = client('Alpha');
  a.say({ type: 'room_create', game: 'paprium' });
  assert.equal(x.last('rooms'), undefined);
  x.say({ type: 'room_create', game: 'paprium' });
  assert.equal(x.last('error').message, 'Jeu inconnu');
});
