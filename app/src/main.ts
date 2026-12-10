import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { t, toggleLang } from './i18n';
import { Lobby, type Msg, type Player, type Room } from './lobby';

// ---------------------------------------------------------------- état
type Info = { data: string; kit: string | null; os: string; version: string; rom: boolean; built: boolean; building: boolean; playing: boolean };
const S = {
  net: { state: 'starting', ip: '', error: '' } as { state: string; ip: string; error: string },
  info: null as Info | null,
  players: [] as Player[],
  rooms: [] as Room[],
  roomId: '' as string,
  build: null as null | { step: string; pct: number; text: string },
  game: { running: false, online: false, match: 0, status: '', ping: -1, wait: -1 },
  log: [] as string[],
  toasts: [] as { id: number; text: string; kind: string; action?: { label: string; run: () => void } }[],
  newMode: localStorage.getItem('papon-mode') || 'coop',
  newDelay: Number(localStorage.getItem('papon-delay')) || 4,
};
let toastSeq = 0;
let lastNetError = '';
const app = document.getElementById('app')!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const myRoom = () => S.rooms.find((r) => r.id === S.roomId) || null;

function toast(text: string, kind = 'info', action?: { label: string; run: () => void }, ms = 6000) {
  const id = ++toastSeq;
  S.toasts.push({ id, text, kind, action });
  render();
  setTimeout(() => { S.toasts = S.toasts.filter((x) => x.id !== id); render(); }, ms);
}
function addLog(line: string) {
  S.log.push(line);
  if (S.log.length > 200) S.log.splice(0, S.log.length - 200);
}

// ---------------------------------------------------------------- lobby
const lobby = new Lobby(onLobby);
function onLobby(m: Msg) {
  switch (m.type) {
    case 'welcome': toast(`${t().login} : ${m.pseudo}`, 'ok', undefined, 2500); break;
    case '_closed': S.players = []; S.rooms = []; S.roomId = ''; break;
    case 'players': S.players = m.players; break;
    case 'rooms': S.rooms = m.rooms; if (S.roomId && !myRoom()) S.roomId = ''; break;
    case 'room_joined': S.roomId = m.room; break;
    case 'room_closed': S.roomId = ''; toast(`${t().roomClosed} : ${m.reason}`, 'warn'); break;
    case 'room_invite':
      toast(t().invitedBy(m.from), 'info', { label: t().join, run: () => lobby.send({ type: 'room_join', room: m.room }) }, 20000);
      break;
    case 'room_go': startOnline(m); break;
    case 'error': toast(m.message, 'error'); break;
    case 'kicked': toast(m.reason, 'warn'); break;
  }
  render();
}

async function startOnline(m: Msg) {
  if (!S.info?.built) { toast(t().needGame, 'error'); lobby.send({ type: 'room_leave' }); return; }
  try {
    await invoke('set_peers', { ips: m.peers });
    S.log = [];
    S.game = { running: true, online: true, match: m.match, status: t().st_wait, ping: -1, wait: -1 };
    await invoke('launch', { net: { mode: m.slot === 0 ? 'host' : 'join', slot: m.slot, players: m.players, delay: m.delay, match: m.match,
      names: m.names, gamemode: m.mode } });
  } catch (e) {
    S.game.running = false;
    toast(String(e), 'error');
    lobby.send({ type: 'room_end', match: m.match });
  }
  render();
}

// ---------------------------------------------------------------- évènements de l'appli
listen<{ step: string; pct: number; text: string }>('build', (e) => {
  S.build = e.payload;
  if (e.payload.step === 'done') { S.build = null; toast(t().romOk, 'ok'); refreshInfo(); }
  if (e.payload.step === 'error') { toast(`${t().buildFail} : ${e.payload.text}`, 'error', undefined, 15000); }
  render();
});
listen<{ line: string; err?: boolean }>('game', (e) => {
  const l = e.payload.line;
  addLog(l);
  if (l.startsWith('Paprium Online: ')) lastNetError = l.slice(16);
  const st = /^\[pap-net\] stats ping (-?\d+) wait (\d+)/.exec(l);
  if (st) { S.game.ping = Number(st[1]); S.game.wait = Number(st[2]); render(); return; }
  const w = /^\[pap-net\] (\w+)/.exec(l);
  if (w) {
    const k = ('st_' + w[1]) as 'st_wait';
    if (k in t()) S.game.status = t()[k];
    if (w[1] === 'end' || w[1] === 'left') toast(l.replace('[pap-net] ', ''), 'warn');
  }
  render();
});
listen<{ code: number }>('game_exit', async (e) => {
  if (S.game.online) {
    await invoke('set_peers', { ips: [] }).catch(() => {});
    lobby.send({ type: 'room_end', match: S.game.match });
  }
  if (lastNetError) toast(`${t().gameOver} : ${lastNetError}`, 'error', undefined, 15000);
  else if (e.payload.code !== 0 && e.payload.code !== -1) toast(`${t().gameOver} (${e.payload.code})`, 'warn');
  lastNetError = '';
  S.game = { running: false, online: false, match: 0, status: '', ping: -1, wait: -1 };
  render();
});

async function refreshInfo() { S.info = await invoke<Info>('info'); render(); }
async function pollNet() {
  try {
    const st = await invoke<{ state: string; ip?: string; error?: string }>('tailnet_status');
    const n = { state: st.state, ip: st.ip || '', error: st.error || '' };
    const changed = JSON.stringify(n) !== JSON.stringify(S.net);
    S.net = n;
    if (st.state === 'running' && st.ip) { lobby.setIp(st.ip); lobby.connect(); }
    if (changed) render();
  } catch { /* rien */ }
}

async function importRom() {
  const f = await open({ multiple: false, filters: [{ name: 'Paprium ROM', extensions: ['bin', 'md', 'gen'] }] });
  if (!f) return;
  try { S.build = { step: 'check', pct: 1, text: '' }; render(); await invoke('build_game', { path: f }); }
  catch (e) { S.build = null; toast(String(e), 'error'); render(); }
}
async function rebuild() {
  if (!S.info) return;
  try { S.build = { step: 'check', pct: 1, text: '' }; render(); await invoke('build_game', { path: S.info.data + (S.info.os === 'windows' ? '\\rom\\paprium.bin' : '/rom/paprium.bin') }); }
  catch (e) { S.build = null; toast(String(e), 'error'); render(); }
}
async function playSolo() {
  try { S.log = []; S.game = { running: true, online: false, match: 0, status: '', ping: -1, wait: -1 }; await invoke('launch', { net: null }); }
  catch (e) { S.game.running = false; toast(String(e), 'error'); }
  render();
}
async function showLog() {
  const log = await invoke<string>('build_log');
  S.log = log.split('\n').slice(-60);
  render();
}

// ---------------------------------------------------------------- rendu
const LOGO = `<div class="logo"><img class="pix" src="/logo-pixel.png" alt=""><img class="titre" src="/titre-paprium.png" alt="PAPRIUM"><span class="onl">ONLINE</span></div>`;

function viewLogin() {
  const L = t();
  return `<div class="login card neon">
    ${LOGO}<p class="tag">${L.tagline}</p>
    <form id="login">
      <label>${L.pseudo}<input name="pseudo" autocomplete="username" maxlength="20" required></label>
      <label>${L.password}<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="row"><button class="btn hot" data-act="login">${L.login}</button><button class="btn" data-act="register">${L.register}</button></div>
      <p class="hint">${L.loginHint}</p>
    </form>
    ${lobby.online ? '' : `<p class="hint warn">${S.net.state === 'running' ? L.lobbyOffline : netText()}</p>`}
  </div>`;
}

function netText() {
  const L = t();
  return S.net.state === 'running' ? L.netOk : S.net.state === 'missing' ? L.netMissing : S.net.state === 'error' ? `${L.netError} : ${S.net.error}` : L.netStarting;
}

function pingCls(p: number | null) { return p == null ? '' : p < 60 ? 'good' : p < 120 ? 'mid' : 'bad'; }

function viewPlayers() {
  const L = t(), r = myRoom();
  const list = S.players.filter((p) => p.pseudo !== lobby.me).sort((a, b) => Number(b.games.includes('paprium')) - Number(a.games.includes('paprium')) || a.pseudo.localeCompare(b.pseudo));
  return `<section class="card players"><h2>${L.players} <span class="count">${S.players.length}</span></h2>
    ${list.length ? '' : `<p class="hint">${L.noPlayers}</p>`}
    <ul>${list.map((p) => {
      const has = p.games.includes('paprium');
      const inv = r && has && !r.playing && r.members.length < 3 && !r.members.some((m) => m.pseudo === p.pseudo);
      return `<li class="${has ? '' : 'dim'}"><span class="dot ${p.status}"></span><b>${esc(p.pseudo)}</b>
        ${has ? `<span class="chip">${L.hasGame}</span>` : ''}${p.status === 'match' ? `<span class="chip warn">${L.inGame}</span>` : ''}
        ${p.ping != null ? `<span class="ping ${pingCls(p.ping)}">${p.ping} ${L.ms}</span>` : ''}
        ${inv ? `<button class="btn tiny" data-invite="${esc(p.pseudo)}">${L.invite}</button>` : ''}</li>`;
    }).join('')}</ul></section>`;
}

const modeOpts = (sel: string, dis = false) => ['coop', 'trio', 'arcade'].map((m) =>
  `<button class="seg ${m === sel ? 'on' : ''}" data-mode="${m}" ${dis ? 'disabled' : ''}>${t()[('mode_' + m) as 'mode_coop']}</button>`).join('');

function viewRooms() {
  const L = t();
  return `<section class="card rooms"><h2>${L.rooms}</h2>
    <div class="create">
      <div class="segs">${modeOpts(S.newMode)}</div>
      <p class="hint">${L[('modeHelp_' + S.newMode) as 'modeHelp_coop']}</p>
      <div class="row"><label class="delay">${L.delay} <input type="range" min="1" max="8" value="${S.newDelay}" data-newdelay> <b>${S.newDelay}</b> ${L.frames}</label>
      <button class="btn hot" data-act="create" ${S.info?.built ? '' : 'disabled'}>${L.create}</button></div>
      ${S.info?.built ? '' : `<p class="hint warn">${L.needGame}</p>`}
    </div>
    ${S.rooms.length ? '' : `<p class="hint">${L.noRooms}</p>`}
    <div class="roomlist">${S.rooms.map((r) => `<div class="roomrow">
      <div class="slots">${[0, 1, 2].map((i) => { const m = r.members[i]; return `<span class="mini p${i + 1} ${m ? 'on' : ''}">${m ? esc(m.pseudo) : '—'}</span>`; }).join('')}</div>
      <span class="chip">${L[('mode_' + r.mode) as 'mode_coop']}</span><span class="chip">${L.delay} ${r.delay}</span>
      ${r.playing ? `<span class="chip warn">${L.playing}</span>` : r.members.length >= 3 ? `<span class="chip">${L.full}</span>`
        : `<button class="btn" data-join="${r.id}" ${S.info?.built ? '' : 'disabled'}>${L.join}</button>`}
    </div>`).join('')}</div></section>`;
}

function viewRoom(r: Room) {
  const L = t(), host = r.host === lobby.me, me = r.members.find((m) => m.pseudo === lobby.me);
  const n = r.members.length;
  const canStart = host && !r.playing && n >= 2 && r.members.every((m) => m.ready) && !(r.mode === 'trio' && n !== 3) && !(r.mode === 'coop' && n !== 2);
  return `<section class="card room neon"><h2>${L.room} <span class="sub">${esc(r.host)}</span></h2>
    <div class="bigslots">${[0, 1, 2].map((i) => {
      const m = r.members[i];
      const dis = r.mode === 'coop' && i === 2;
      return `<div class="slot p${i + 1} ${m ? 'on' : ''} ${dis ? 'off' : ''}">
        <div class="pn">${L.player} ${i + 1}${i === 0 ? ` · ${L.host}` : ''}</div>
        <div class="who">${m ? esc(m.pseudo) : dis ? '—' : L.freeSlot}</div>
        ${m ? `<div class="st ${m.ready ? 'ok' : ''}">${m.ready ? L.ready : L.notReady}</div>` : ''}
        ${m && m.ping != null ? `<div class="ping ${pingCls(m.ping)}">${m.ping} ${L.ms}</div>` : ''}
        ${host && m && i > 0 && !r.playing ? `<button class="btn tiny" data-kick="${esc(m.pseudo)}">${L.kick}</button>` : ''}
      </div>`;
    }).join('')}</div>
    <div class="settings">
      <div class="segs">${modeOpts(r.mode, !host || r.playing)}</div>
      <p class="hint">${L[('modeHelp_' + r.mode) as 'modeHelp_coop']}</p>
      <label class="delay">${L.delay} <input type="range" min="1" max="8" value="${r.delay}" data-delay ${host && !r.playing ? '' : 'disabled'}> <b>${r.delay}</b> ${L.frames}</label>
      <p class="hint">${L.delayHelp}</p>
    </div>
    <div class="row actions">
      ${host ? `<button class="btn hot big" data-act="start" ${canStart && !S.game.running ? '' : 'disabled'}>${L.start}</button>`
        : me ? `<button class="btn ${me.ready ? '' : 'hot'}" data-act="ready">${me.ready ? L.imNotReady : L.imReady}</button><span class="hint">${L.waitHost}</span>` : ''}
      <button class="btn" data-act="leave" ${r.playing && S.game.running ? 'disabled' : ''}>${L.leave}</button>
    </div>
    ${r.playing ? `<p class="playing">${S.game.status || L.gameRunning}</p>` : ''}
    ${r.playing && S.game.ping >= 0 ? `<p class="hint netstats"><span class="ping ${pingCls(S.game.ping)}">${L.latency} ${S.game.ping} ${L.ms}</span> · <span class="${S.game.wait > 250 ? 'warn' : ''}">${L.netWait(S.game.wait)}</span></p>` : ''}
  </section>`;
}

function viewGame() {
  const L = t(), i = S.info;
  const b = S.build;
  return `<section class="card game"><h2>${L.myGame}</h2>
    ${!i?.kit ? `<p class="hint warn">Kit ?</p>` : ''}
    ${b && b.step !== 'error' ? `<div class="bar"><div style="width:${b.pct}%"></div></div><p class="hint">${L.building} ${esc(b.text)}</p>`
      : i?.built ? `<p class="ok">✔ ${L.romOk}</p>` : `<p class="hint">${L.romMissing}</p>`}
    <div class="row wrap">
      ${i?.built ? `<button class="btn hot" data-act="solo" ${S.game.running ? 'disabled' : ''}>${L.solo}</button>` : ''}
      <button class="btn ${i?.built ? '' : 'hot'}" data-act="import" ${b && b.step !== 'error' ? 'disabled' : ''}>${L.importRom}</button>
      ${i?.rom ? `<button class="btn" data-act="rebuild" ${b && b.step !== 'error' ? 'disabled' : ''}>${L.rebuild}</button>` : ''}
      ${b?.step === 'error' ? `<button class="btn" data-act="log">${L.showLog}</button>` : ''}
      ${S.game.running ? `<button class="btn warn" data-act="stop">${L.stop}</button>` : ''}
      <button class="btn ghost" data-act="folder">${L.openFolder}</button>
    </div>
    ${S.log.length ? `<details ${S.game.running ? 'open' : ''}><summary>${L.console}</summary><pre>${esc(S.log.slice(-40).join('\n'))}</pre></details>` : ''}
  </section>`;
}

function render() {
  const L = t();
  const r = myRoom();
  const logged = !!lobby.me;
  const active = document.activeElement as HTMLInputElement | null;
  const keep = active && active.name ? { name: active.name, value: active.value } : null;
  const form = document.getElementById('login') as HTMLFormElement | null;
  const saved = form ? { p: (form.elements.namedItem('pseudo') as HTMLInputElement).value, w: (form.elements.namedItem('password') as HTMLInputElement).value } : null;
  app.innerHTML = `
    <header>${LOGO}
      <div class="right">
        <span class="net ${S.net.state}" title="${esc(S.net.ip)}"><span class="dot"></span>${esc(netText())}</span>
        ${logged ? `<span class="me">${esc(lobby.me)}</span><button class="btn ghost" data-act="logout">${L.logout}</button>` : ''}
        <button class="btn ghost" data-act="lang">${L.lang}</button>
      </div>
    </header>
    <main>${logged ? `<div class="grid"><div class="col">${r ? viewRoom(r) : viewRooms()}</div><div class="col side">${viewGame()}${viewPlayers()}</div></div>`
      : `<div class="grid one">${viewLogin()}<div class="col side">${viewGame()}</div></div>`}</main>
    <div class="toasts">${S.toasts.map((x) => `<div class="toast ${x.kind}">${esc(x.text)}${x.action ? ` <button class="btn tiny" data-toast="${x.id}">${esc(x.action.label)}</button>` : ''}</div>`).join('')}</div>`;
  const f2 = document.getElementById('login') as HTMLFormElement | null;
  if (f2 && saved) { (f2.elements.namedItem('pseudo') as HTMLInputElement).value = saved.p; (f2.elements.namedItem('password') as HTMLInputElement).value = saved.w; }
  if (keep) { const el = document.querySelector<HTMLInputElement>(`[name="${keep.name}"]`); if (el) { el.focus(); el.value = keep.value; } }
}

// ---------------------------------------------------------------- actions
app.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!el || el.disabled) return;
  const d = el.dataset;
  if (d.mode) {
    const r = myRoom();
    if (r) lobby.send({ type: 'room_set', mode: d.mode });
    else { S.newMode = d.mode; localStorage.setItem('papon-mode', d.mode); }
  } else if (d.join) lobby.send({ type: 'room_join', room: d.join });
  else if (d.invite) { lobby.send({ type: 'room_invite', to: d.invite }); toast(`${t().invite} → ${d.invite}`, 'ok', undefined, 2000); }
  else if (d.kick) lobby.send({ type: 'room_kick', pseudo: d.kick });
  else if (d.toast) { const x = S.toasts.find((y) => y.id === Number(d.toast)); x?.action?.run(); S.toasts = S.toasts.filter((y) => y !== x); }
  else switch (d.act) {
    case 'login': case 'register': {
      e.preventDefault();
      const f = document.getElementById('login') as HTMLFormElement;
      const p = (f.elements.namedItem('pseudo') as HTMLInputElement).value.trim(), w = (f.elements.namedItem('password') as HTMLInputElement).value;
      if (p && w) lobby.send({ type: d.act, pseudo: p, password: w });
      return;
    }
    case 'logout': lobby.logout(); S.roomId = ''; break;
    case 'lang': toggleLang(); break;
    case 'create': lobby.send({ type: 'room_create', game: 'paprium', mode: S.newMode, delay: S.newDelay }); break;
    case 'leave': lobby.send({ type: 'room_leave' }); S.roomId = ''; break;
    case 'ready': { const r = myRoom(); const me = r?.members.find((m) => m.pseudo === lobby.me); lobby.send({ type: 'room_ready', ready: !me?.ready }); break; }
    case 'start': lobby.send({ type: 'room_start' }); break;
    case 'import': importRom(); return;
    case 'rebuild': rebuild(); return;
    case 'solo': playSolo(); return;
    case 'stop': invoke('stop_game'); return;
    case 'log': showLog(); return;
    case 'folder': if (S.info) revealItemInDir(S.info.data + (S.info.os === 'windows' ? '\\paprium_pc.cfg' : '/paprium_pc.cfg')).catch(() => revealItemInDir(S.info!.data)); return;
  }
  render();
});
app.addEventListener('submit', (e) => e.preventDefault());
app.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.newdelay !== undefined) { S.newDelay = Number(el.value); localStorage.setItem('papon-delay', el.value); render(); }
  if (el.dataset.delay !== undefined) lobby.send({ type: 'room_set', delay: Number(el.value) });
});

render();
refreshInfo();
pollNet();
setInterval(pollNet, 3000);
