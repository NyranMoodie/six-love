// Six Love table server. One Durable Object per table code holds the game,
// deals, runs the bots and only ever sends a player their own hand.
import { DurableObject } from 'cloudflare:workers';
import E from '../public/engine.js';

const GAME_KEYS = ['v', 'mode', 'scoring', 'phase', 'n', 'game', 'hands', 'first', 'L', 'R', 'turn', 'poseD6', 'scores', 'last', 'res', 'champ'];
const MODES = ['partner', 'cut'], SCORINGS = ['sixlove', 'straight'];
const BOT_MS = 1000, PASS_MS = 1400, AWAY_MS = 75000, NEXT_MS = 15000;
const LIST_MS = 10 * 60000, STALE_MS = 25 * 60000;      // public tables re-list themselves; silent ones drop off

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/ping') {
      return new Response('six-love', { headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/api/tables') {
      const list = await lobby(env).list();
      return Response.json(list, { headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    }
    const m = /^\/ws\/([A-Z]{4})$/.exec(url.pathname);
    if (m) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      return env.TABLES.get(env.TABLES.idFromName(m[1])).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

const lobby = env => env.LOBBY.get(env.LOBBY.idFromName('main'));

// The public lobby: one object holding a short listing for each open public table.
export class Lobby extends DurableObject {
  async put(t) { await this.ctx.storage.put('t:' + t.code, Object.assign({}, t, { ts: Date.now() })); }
  async drop(code) { await this.ctx.storage.delete('t:' + code); }
  async list() {
    const out = [], old = [], now = Date.now();
    for (const [k, t] of await this.ctx.storage.list({ prefix: 't:' })) {
      if (now - t.ts > STALE_MS) old.push(k); else out.push(t);
    }
    for (const k of old) await this.ctx.storage.delete(k);
    // Tables still waiting to start come first, then the newest.
    return out.sort((a, b) => a.playing - b.playing || b.ts - a.ts).slice(0, 50).map(({ ts, ...t }) => t);
  }
}

export class Table extends DurableObject {
  async fetch(req) {
    const code = new URL(req.url).pathname.slice(4);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ code, pid: '' });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async load() {
    if (this.s === undefined) this.s = (await this.ctx.storage.get('s')) || null;
    return this.s;
  }

  // What one player may see: their own hand, everyone else's tile counts.
  view(pid) {
    const s = this.s, v = {};
    for (const k of GAME_KEYS) v[k] = s[k];
    v.code = s.code;
    v.pub = !!s.pub;
    v.seats = s.seats.map((p, i) => (p === pid ? p : p ? 'x' + i : ''));
    v.host = s.host === pid ? pid : 'x';
    v.names = s.seats.map(p => (p ? s.names[p] || '' : ''));
    v.hc = [0, 1, 2, 3].map(p => s.hands['h' + p].length);
    if (s.phase === 'play') {
      v.hands = {};
      for (let p = 0; p < 4; p++) v.hands['h' + p] = s.seats[p] === pid ? s.hands['h' + p] : [];
    }
    return v;
  }

  players() {
    return this.ctx.getWebSockets().filter(ws => (ws.deserializeAttachment() || {}).pid);
  }

  async commit(next) {
    if (next) this.s = Object.assign({}, this.s, next);
    if (next && next.last.k === 'deal') this.s.left = {};      // new hands: anyone may sit anywhere again
    await this.ctx.storage.put('s', this.s);
    for (const ws of this.players()) {
      try { ws.send(JSON.stringify({ t: 'state', s: this.view(ws.deserializeAttachment().pid) })); } catch (e) {}
    }
    await this.arm();
    await this.publish();
  }

  // Keep the public lobby in step: listed while public, somebody is here and a seat is free.
  async publish() {
    const s = this.s;
    if (!s || (!s.pub && !this.listed)) return;
    const people = s.seats.filter(Boolean).length;
    const entry = s.pub && people < 4 && this.players().length
      ? { code: s.code, host: s.names[s.host] || 'Player', mode: s.mode, scoring: s.scoring, people, playing: s.phase !== 'lobby' } : null;
    const key = JSON.stringify(entry);
    if (key === this.listed && Date.now() - this.listedAt < LIST_MS / 2) return;
    try {
      if (entry) await lobby(this.env).put(entry); else await lobby(this.env).drop(s.code);
      this.listed = key; this.listedAt = Date.now();
    } catch (e) {}                                 // a lobby hiccup must never stop the game
  }

  // One timer drives bots, forced passes, players who walked away and the next deal.
  async arm() {
    const s = this.s;
    let ms = null;
    if (s && this.players().length) {
      if (s.phase === 'play') ms = !s.seats[s.turn] ? BOT_MS : E.legalMoves(s, s.turn).length ? AWAY_MS : PASS_MS;
      else if (s.phase === 'over') ms = NEXT_MS;
      else if (s.pub) ms = LIST_MS;              // waiting to start: stay listed
    }
    if (ms == null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Date.now() + ms);
  }

  async alarm() {
    const s = await this.load();
    if (!s || !this.players().length) return;
    let next = null;
    if (s.phase === 'play') {
      const mv = E.botMove(s, s.turn);
      next = mv ? E.play(s, s.turn, mv.t, mv.side) : E.pass(s, s.turn);
    } else if (s.phase === 'over') next = E.deal(s);
    if (next) await this.commit(next);
    else { await this.publish(); await this.arm(); }
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const att = ws.deserializeAttachment() || {};
    let s = await this.load();

    if (m.t === 'hello') {
      const pid = String(m.uid || '').slice(0, 64);
      if (pid.length < 8) return;
      const name = String(m.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16) || 'Player';
      if (!s) {
        if (!m.create) {
          ws.send(JSON.stringify({ t: 'err', fatal: true, m: 'No table with code ' + att.code }));
          ws.close(1000, 'no table');
          return;
        }
        const mode = MODES.includes(m.create.mode) ? m.create.mode : 'partner';
        const scoring = SCORINGS.includes(m.create.scoring) ? m.create.scoring : 'sixlove';
        s = this.s = Object.assign(E.newMatch(mode, scoring), { code: att.code, seats: [pid, '', '', ''], host: pid, names: {}, pub: m.create.pub === true });
      }
      s.names[pid] = name;
      ws.serializeAttachment({ code: att.code, pid });
      return this.commit();
    }

    const pid = att.pid;
    if (!s || !pid) return;
    const seat = s.seats.indexOf(pid);

    if (m.t === 'sit') {
      const to = m.seat | 0;
      if (to < 0 || to > 3 || (s.seats[to] && s.seats[to] !== pid)) return;
      // Sitting down shows that seat's hand, so a player gets one seat per deal, even after leaving.
      if (s.phase === 'play') {
        const held = seat >= 0 ? seat : (s.left || {})[pid];
        if (held !== undefined && held !== to) {
          ws.send(JSON.stringify({ t: 'err', m: 'You can change seats after this game' }));
          return;
        }
      }
      if (seat >= 0) s.seats[seat] = '';
      s.seats[to] = pid;
      if (!s.seats.includes(s.host)) s.host = pid;
      return this.commit();
    }
    if (m.t === 'leave') {
      if (seat >= 0 && s.phase === 'play') s.left = Object.assign({}, s.left, { [pid]: seat });
      if (seat >= 0) s.seats[seat] = '';
      if (s.host === pid) s.host = s.seats.find(Boolean) || '';
      ws.serializeAttachment({ code: att.code, pid: '' });
      await this.commit();
      ws.close(1000, 'left');
      return;
    }
    if (m.t === 'type') {
      if (s.host !== pid || s.phase !== 'lobby') return;
      const mode = MODES.includes(m.mode) ? m.mode : s.mode, scoring = SCORINGS.includes(m.scoring) ? m.scoring : s.scoring;
      const fresh = E.newMatch(mode, scoring);
      fresh.n = s.n + 1;
      return this.commit(fresh);
    }
    if (m.t === 'public') {
      if (s.host !== pid) return;
      s.pub = m.on === true;
      if (!s.pub) this.listed = this.listed || 'unknown';      // make sure an old listing is removed
      return this.commit();
    }
    if (m.t === 'start') {
      if (s.host !== pid || s.phase !== 'lobby') return;
      return this.commit(E.deal(s));
    }
    if (seat < 0) return;
    if (m.t === 'play') {
      const next = E.play(s, seat, m.tile | 0, m.side === 'L' ? 'L' : 'R');
      if (next) return this.commit(next);
      return;
    }
    if (m.t === 'next') {
      if (s.phase === 'over') return this.commit(E.deal(s));
      if (s.phase === 'match') {
        const fresh = E.deal(E.rematch(s)), patch = {};
        for (const k of GAME_KEYS) patch[k] = fresh[k];
        return this.commit(patch);
      }
    }
  }

  async webSocketClose(ws) {
    try { ws.serializeAttachment({ pid: '' }); } catch (e) {}      // no longer counts as here
    try { ws.close(); } catch (e) {}
    if (await this.load()) { await this.arm(); await this.publish(); }
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }
}
