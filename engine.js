// Jamaican dominoes rules engine. Pure functions over a plain-JSON state.
// Tile id = hi*10 + lo (hi >= lo). A placed tile is coded id*10 + near,
// where near is the half that touches the previous tile on that arm.
const Engine = (() => {
  const ALL = [];
  for (let a = 0; a <= 6; a++) for (let b = 0; b <= a; b++) ALL.push(a * 10 + b);
  const hi = t => Math.floor(t / 10), lo = t => t % 10;
  const pips = t => hi(t) + lo(t);
  const isDouble = t => hi(t) === lo(t);
  const has = (t, v) => hi(t) === v || lo(t) === v;
  const other = (t, v) => (hi(t) === v ? lo(t) : hi(t));
  const clone = s => JSON.parse(JSON.stringify(s));
  const hand = (s, seat) => s.hands['h' + seat];
  const sideOf = (s, seat) => (s.mode === 'partner' ? seat % 2 : seat);
  const TARGET = 6;

  function newMatch(mode, scoring) {
    return {
      v: 1, mode, scoring, phase: 'lobby', n: 0, game: 0,
      hands: { h0: [], h1: [], h2: [], h3: [] },
      first: -1, L: [], R: [], turn: 0, poseD6: true,
      scores: mode === 'partner' ? [0, 0] : [0, 0, 0, 0],
      last: { k: 'none', s: -1, t: -1, side: '', n: 0 },
      res: { k: 'none', w: -1, counts: [0, 0, 0, 0], bruk: false, six: false },
      champ: -1,
    };
  }

  function deal(state, rng = Math.random) {
    const s = clone(state);
    const d = ALL.slice();
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    for (let p = 0; p < 4; p++) s.hands['h' + p] = d.slice(p * 7, p * 7 + 7).sort((a, b) => b - a);
    s.first = -1; s.L = []; s.R = [];
    if (s.poseD6) for (let p = 0; p < 4; p++) if (hand(s, p).includes(66)) s.turn = p;
    s.phase = 'play'; s.game++; s.n++;
    s.res = { k: 'none', w: -1, counts: [0, 0, 0, 0], bruk: false, six: false };
    s.last = { k: 'deal', s: s.turn, t: -1, side: '', n: s.n };
    return s;
  }

  // Open values at the two ends, or null before the pose.
  function ends(s) {
    if (s.first < 0) return null;
    const far = code => other(Math.floor(code / 10), code % 10);
    return [
      s.L.length ? far(s.L[s.L.length - 1]) : hi(s.first),
      s.R.length ? far(s.R[s.R.length - 1]) : lo(s.first),
    ];
  }

  function legalMoves(s, seat) {
    const h = hand(s, seat), e = ends(s), out = [];
    if (!e) {
      if (s.poseD6) return h.includes(66) ? [{ t: 66, side: 'R' }] : [];
      return h.map(t => ({ t, side: 'R' }));
    }
    for (const t of h) {
      if (has(t, e[0])) out.push({ t, side: 'L' });
      if (has(t, e[1]) && !(e[0] === e[1] && has(t, e[0]))) out.push({ t, side: 'R' });
    }
    return out;
  }

  const counts = s => [0, 1, 2, 3].map(p => hand(s, p).reduce((a, t) => a + pips(t), 0));

  function finish(s, kind, w) {
    s.res = { k: kind, w, counts: counts(s), bruk: false, six: false };
    s.phase = 'over';
    if (w < 0) { s.poseD6 = true; return s; }          // drawn game: double six poses again
    const side = sideOf(s, w);
    s.turn = w; s.poseD6 = false;
    if (s.scoring === 'sixlove') {
      if (s.mode === 'partner') {
        if (s.scores[1 - side] > 0) { s.scores = [0, 0]; s.res.bruk = true; }
        else s.scores[side]++;
      } else {
        s.scores[side]++;
        if (s.scores.every(x => x > 0)) { s.scores = [0, 0, 0, 0]; s.res.bruk = true; }
      }
      if (s.res.bruk) s.poseD6 = true;
    } else s.scores[side]++;
    if (s.scores[side] >= TARGET) {
      s.phase = 'match'; s.champ = side;
      s.res.six = s.scores.every((x, i) => i === side || x === 0);
    }
    return s;
  }

  function play(state, seat, t, side) {
    if (state.phase !== 'play' || state.turn !== seat) return null;
    if (!legalMoves(state, seat).some(m => m.t === t && m.side === side)) return null;
    const s = clone(state), e = ends(s);
    s.hands['h' + seat] = hand(s, seat).filter(x => x !== t);
    if (!e) s.first = t;
    else if (side === 'L') s.L.push(t * 10 + e[0]);
    else s.R.push(t * 10 + e[1]);
    s.n++;
    s.last = { k: 'play', s: seat, t, side, n: s.n };
    if (!hand(s, seat).length) return finish(s, 'domino', seat);
    if ([0, 1, 2, 3].every(p => !legalMoves(s, p).length)) {
      const c = counts(s), min = Math.min(...c);
      const low = [0, 1, 2, 3].filter(p => c[p] === min);
      const oneSide = low.every(p => sideOf(s, p) === sideOf(s, low[0]));
      return finish(s, oneSide ? 'block' : 'draw', oneSide ? low[0] : -1);
    }
    s.turn = (seat + 1) % 4;
    return s;
  }

  function pass(state, seat) {
    if (state.phase !== 'play' || state.turn !== seat || legalMoves(state, seat).length) return null;
    const s = clone(state);
    s.n++;
    s.last = { k: 'pass', s: seat, t: -1, side: '', n: s.n };
    s.turn = (seat + 1) % 4;
    return s;
  }

  function rematch(state) {
    const s = newMatch(state.mode, state.scoring);
    s.n = state.n; s.game = 0;
    return s;
  }

  // Simple bot: shed heavy tiles and doubles, and keep the ends on numbers it still holds.
  function botMove(s, seat, rng = Math.random) {
    const moves = legalMoves(s, seat);
    if (!moves.length) return null;
    const h = hand(s, seat), e = ends(s);
    let best = null, bestScore = -1e9;
    for (const m of moves) {
      const rest = h.filter(x => x !== m.t);
      let open;
      if (!e) open = [hi(m.t), lo(m.t)];
      else open = m.side === 'L' ? [other(m.t, e[0]), e[1]] : [e[0], other(m.t, e[1])];
      const keep = rest.filter(x => has(x, open[0]) || has(x, open[1])).length;
      const sc = pips(m.t) + (isDouble(m.t) ? 5 : 0) + keep * 2.5 + rng() * 1.5;
      if (sc > bestScore) { bestScore = sc; best = m; }
    }
    return best;
  }

  return { ALL, TARGET, hi, lo, pips, isDouble, has, other, hand, sideOf, newMatch, deal, ends, legalMoves, counts, play, pass, rematch, botMove };
})();
if (typeof module !== 'undefined') module.exports = Engine;
