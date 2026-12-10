// Le lobby (serveur du NAS, joint par pap-tailnet sur 127.0.0.1:8775) : comptes, joueurs, salons.
export type Player = { pseudo: string; status: string; games: string[]; ping: number | null };
export type Member = { pseudo: string; slot: number; ready: boolean; ping: number | null };
export type Room = { id: string; game: string; host: string; mode: string; delay: number; playing: boolean; members: Member[] };
export type Msg = { type: string; [k: string]: any };

const URL = 'ws://127.0.0.1:8775';
const TOKEN = 'papon-token';

export class Lobby {
  sock: WebSocket | null = null;
  me = '';
  online = false;
  ip = '';
  private timer = 0;
  private pinger = 0;
  constructor(private on: (m: Msg) => void) {}

  connect() {
    if (this.sock) return;
    const s = new WebSocket(URL);
    this.sock = s;
    s.onopen = () => {
      this.online = true;
      const tok = localStorage.getItem(TOKEN);
      if (tok) this.send({ type: 'resume', token: tok });
      this.on({ type: '_open' });
      this.pinger = window.setInterval(() => this.send({ type: 'ping', t: Date.now() }), 20000);
    };
    s.onmessage = (e) => {
      let m: Msg;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'welcome') {
        this.me = m.pseudo;
        localStorage.setItem(TOKEN, m.token);
        this.send({ type: 'games', ids: ['paprium'] });
        if (this.ip) this.send({ type: 'tailnet', ip: this.ip });
      }
      if (m.type === 'error' && /Session expirée|expired/i.test(m.message)) localStorage.removeItem(TOKEN);
      if (m.type === 'kicked') localStorage.removeItem(TOKEN);
      this.on(m);
    };
    s.onclose = () => {
      clearInterval(this.pinger);
      this.sock = null; this.online = false; this.me = '';
      this.on({ type: '_closed' });
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.connect(), 3000);
    };
    s.onerror = () => {};
  }
  send(o: Msg) { if (this.sock && this.sock.readyState === 1) this.sock.send(JSON.stringify(o)); }
  setIp(ip: string) { if (ip !== this.ip) { this.ip = ip; if (this.me) this.send({ type: 'tailnet', ip }); } }
  logout() { this.send({ type: 'logout' }); localStorage.removeItem(TOKEN); this.me = ''; }
}
