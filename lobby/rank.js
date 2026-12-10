'use strict';
// Rangs façon Tekken 7, mêmes règles que la section (12) de x2-utf8fix.c (rk_need, rk_apply).
const NAMES = ['Beginner', '9th kyu', '8th kyu', '7th kyu', '6th kyu', '5th kyu', '4th kyu', '3rd kyu', '2nd kyu', '1st kyu',
  '1st dan', '2nd dan', '3rd dan', 'Initiate', 'Mentor', 'Expert', 'Grand Master', 'Brawler', 'Marauder', 'Fighter', 'Vanguard',
  'Warrior', 'Vindicator', 'Juggernaut', 'Usurper', 'Vanquisher', 'Destroyer', 'Savior', 'Overlord', 'Genbu', 'Byakko', 'Seiryu', 'Suzaku',
  'Mighty Ruler', 'Revered Ruler', 'Divine Ruler', 'Eternal Ruler', 'Fujin', 'Raijin', 'Yaksa', 'Ryujin', 'Emperor', 'Tekken King',
  'Tekken God', 'True Tekken God', 'Tekken God Prime'];
const LAST = NAMES.length - 1;

function need(r) {
  return r === 0 ? 100 : r <= 9 ? 200 : r <= 12 ? 300 : r <= 16 ? 450 : r <= 20 ? 600 : r <= 24 ? 750
    : r <= 28 ? 900 : r <= 32 ? 1050 : r <= 36 ? 1200 : r <= 40 ? 1350 : 1500;
}
const ord = (k) => (k % 100 >= 11 && k % 100 <= 13 ? 'th' : k % 10 === 1 ? 'st' : k % 10 === 2 ? 'nd' : k % 10 === 3 ? 'rd' : 'th');
function label(r) {
  if (r <= 0) return 'Beginner';
  if (r <= 9) return `${10 - r}${ord(10 - r)} kyu`;
  return `${r - 9}${ord(r - 9)} Dan`;
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Résultat d'un combat ; `stat` n'est pas modifié. */
function apply(stat, won, oppRank) {
  let { rank, pts, wins, losses } = stat;
  const old = rank, diff = oppRank - rank;
  let delta;
  if (won) {
    delta = clamp(100 + 25 * diff, 25, 250);
    pts += delta; wins++;
    while (rank < LAST && pts >= need(rank)) { pts -= need(rank); rank++; }
    if (rank === LAST && pts > need(rank)) pts = need(rank);
  } else {
    delta = -clamp(70 - 15 * diff, 10, 200);
    pts += delta; losses++;
    if (pts < 0) {
      if (rank > 10) { rank--; pts = need(rank) / 2; } else pts = 0;
    }
  }
  return { rank, pts, wins, losses, delta, promoted: rank > old, demoted: rank < old };
}

module.exports = { NAMES, need, label, apply };
