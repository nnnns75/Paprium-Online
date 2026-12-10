const test = require('node:test');
const assert = require('node:assert/strict');
const rank = require('../rank');

test('points à atteindre par rang (rk_need)', () => {
  assert.equal(rank.need(0), 100);
  assert.equal(rank.need(9), 200);
  assert.equal(rank.need(12), 300);
  assert.equal(rank.need(45), 1500);
  assert.equal(rank.NAMES.length, 46);
  assert.equal(rank.label(0), 'Beginner');
  assert.equal(rank.label(7), '3rd kyu');
  assert.equal(rank.label(14), '5th Dan');
});

test('victoire 5th Dan contre 3rd kyu : +25 (cas vu en jeu)', () => {
  const before = { rank: 14, pts: 300, wins: 42, losses: 17 };
  const r = rank.apply(before, true, 7);
  assert.deepEqual({ rank: r.rank, pts: r.pts, wins: r.wins, losses: r.losses, delta: r.delta }, { rank: 14, pts: 325, wins: 43, losses: 17, delta: 25 });
  assert.deepEqual(before, { rank: 14, pts: 300, wins: 42, losses: 17 }, "l'entrée n'est pas modifiée");
});

test('Beginner bat Beginner : promotion en 9th kyu', () => {
  const r = rank.apply({ rank: 0, pts: 0, wins: 0, losses: 0 }, true, 0);
  assert.equal(r.rank, 1); assert.equal(r.pts, 0); assert.equal(r.delta, 100); assert.equal(r.promoted, true);
});

test('défaite avant le 1er dan : pas de rétrogradation', () => {
  const r = rank.apply({ rank: 7, pts: 0, wins: 0, losses: 0 }, false, 7);
  assert.equal(r.rank, 7); assert.equal(r.pts, 0); assert.equal(r.losses, 1); assert.equal(r.demoted, false);
});

test('défaite au 2nd Dan sous zéro : rétrogradation à mi-barre', () => {
  const r = rank.apply({ rank: 11, pts: 10, wins: 0, losses: 0 }, false, 11);
  assert.equal(r.rank, 10); assert.equal(r.pts, 150); assert.equal(r.delta, -70); assert.equal(r.demoted, true);
});

test('dernier rang plafonné', () => {
  const r = rank.apply({ rank: 45, pts: 1490, wins: 0, losses: 0 }, true, 45);
  assert.equal(r.rank, 45); assert.ok(r.pts <= rank.need(45));
});
