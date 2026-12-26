/* Six Love — 3D table, input, bots and online tables. Rules live in engine.js. */
(() => {
const E = Engine;
const $ = id => document.getElementById(id);
const BOTS = ['Bigga', 'Pauline', 'Tallman', 'Dexter'];
const GAME_KEYS = ['v', 'mode', 'scoring', 'phase', 'n', 'game', 'hands', 'first', 'L', 'R', 'turn', 'poseD6', 'scores', 'last', 'res', 'champ'];
const TYPE_NOTES = {
  'partner|sixlove': 'You and the player across from you. Win six games before the other side wins one — if they score, the game bruk and it is love all again.',
  'partner|straight': 'You and the player across from you. First team to six games.',
  'cut|sixlove': 'Every player for themselves. First to six games — but once everybody has won one, the score goes back to love.',
  'cut|straight': 'Every player for themselves. First to six games.',
};

/* ---------- app state ---------- */
let S = null;                 // current table state (engine fields + seats, host, code)
let online = false;
let net = null;               // {db, user, uid, canWrite}
let ref = null, unsub = null, wq = Promise.resolve();
let sock = null, fake = null, retryT = 0;   // WebSocket table server (outside Claude)
const wsOn = () => online && !!net && net.kind === 'ws';
let pick = { mode: 'partner', scoring: 'sixlove', pub: 'no' };
let kickArm = '';             // the Remove button that was tapped once
let autoSit = false;          // joined from the public list: take the first free seat
let sel = -1;                 // selected tile in my hand
let seatsPanel = false;       // lobby card opened from the in-game menu
let myName = '';
// Sound choices, picked in the Patois sound menu. vol 0 is mute.
const snd = { vol: '2', slam: 'table', pass: 'knock', win: 'horn', turn: 'yes' };
try {
  if (localStorage.getItem('sixlove.sound') === 'off') snd.vol = '0';      // setting from before this menu
  const saved = JSON.parse(localStorage.getItem('sixlove.snd') || '{}');
  for (const k in snd) if (typeof saved[k] === 'string') snd[k] = saved[k];
} catch (e) {}
try { myName = localStorage.getItem('sixlove.name') || ''; } catch (e) {}
let autoT = 0, nextT = 0;
const names = {};
const myUid = () => (online ? net.uid : 'me');
const mySeat = () => (S ? S.seats.indexOf(myUid()) : -1);
const viewSeat = () => Math.max(0, mySeat());
const rel = seat => (seat - viewSeat() + 4) % 4;
const seatName = seat => {
  const uid = S.seats[seat];
  if (!uid) return BOTS[seat];
  if (seat === mySeat()) return 'You';
  if (wsOn()) return (S.names && S.names[seat]) || 'Player ' + (seat + 1);
  return names[uid] || 'Player ' + (seat + 1);
};
// Labels show my own name too; sentences keep saying "You".
const seatLabel = seat => (seat === mySeat() && myName.trim() && !(online && !wsOn()) ? myName.trim() + ' (you)' : seatName(seat));
const sideName = side => {
  if (S.mode !== 'partner') return seatName(side);
  const m = mySeat();
  if (m < 0) return seatName(side) + ' & ' + seatName(side + 2);
  return side === m % 2 ? 'Us' : 'Them';
};
try { Object.assign(pick, JSON.parse(localStorage.getItem('sixlove.pick') || '{}')); } catch (e) {}

/* ---------- three.js scene ---------- */
const TL = 2, TW = 1, TT = 0.32;
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x120d08);
scene.fog = new THREE.Fog(0x120d08, 60, 130);
const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 300);
scene.add(new THREE.HemisphereLight(0xfff1d6, 0x2a1c10, 0.8));
const sun = new THREE.DirectionalLight(0xffe6bd, 0.85);
sun.position.set(7, 24, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
sun.shadow.bias = -0.0006;
scene.add(sun);

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.encoding = THREE.sRGBEncoding;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
const woodTex = canvasTex(1024, 1024, (g, w, h) => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const planks = 6, pw = w / planks;
  for (let i = 0; i < planks; i++) {
    const l = 30 + rnd() * 8;
    g.fillStyle = `hsl(${24 + rnd() * 6},52%,${l}%)`;
    g.fillRect(i * pw, 0, pw, h);
    for (let k = 0; k < 90; k++) {
      g.strokeStyle = `rgba(${rnd() < 0.5 ? '40,20,5' : '255,210,150'},${0.04 + rnd() * 0.08})`;
      g.lineWidth = 0.6 + rnd() * 1.6;
      const x = i * pw + rnd() * pw;
      g.beginPath(); g.moveTo(x, 0);
      g.bezierCurveTo(x + rnd() * 16 - 8, h * 0.3, x + rnd() * 16 - 8, h * 0.7, x + rnd() * 10 - 5, h);
      g.stroke();
    }
    g.fillStyle = 'rgba(20,10,2,.55)';
    g.fillRect(i * pw - 1.5, 0, 3, h);
  }
});
const table = new THREE.Mesh(new THREE.BoxGeometry(27, 1, 27), new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.62 }));
table.position.y = -0.5; table.receiveShadow = true; scene.add(table);
const rim = new THREE.Mesh(new THREE.BoxGeometry(28, 0.9, 28), new THREE.MeshStandardMaterial({ color: 0x2e1a0b, roughness: 0.7 }));
rim.position.y = -0.62; scene.add(rim);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x0b0705, roughness: 1 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -9; scene.add(floor);

const PIPS = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 1, 2, 6, 7, 8] };
function faceTex(a, b) {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f7f1e1'; g.fillRect(0, 0, w, h);
   
    g.strokeStyle = '#2a2620'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(128, 14); g.lineTo(128, 114); g.stroke();
    [a, b].forEach((v, i) => {
      for (const p of PIPS[v]) {
        const x = i * 128 + 30 + (p % 3) * 34, y = 30 + Math.floor(p / 3) * 34;
        g.fillStyle = '#15130f'; g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(x - 4, y - 4, 4, 0, 7); g.fill();
      }
    });
    g.fillStyle = '#c9a227'; g.beginPath(); g.arc(128, 64, 8, 0, 7); g.fill();
    g.strokeStyle = '#7a5c10'; g.lineWidth = 2; g.stroke();
  });
}
const ivory = new THREE.MeshStandardMaterial({ color: 0xf3ecd9, roughness: 0.4 });
const blank = new THREE.MeshStandardMaterial({ color: 0xf7f1e1, roughness: 0.4 });
// A box with rounded edges and corners. Keeps BoxGeometry's six material groups.
function roundedBox(w, h, d, rad, k) {
  const n = 2 * k + 1, g = new THREE.BoxGeometry(1, 1, 1, n, n, n);
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, v = new THREE.Vector3(), half = 0.5 / n;
  for (let i = 0; i < pos.count; i++) {
    const sx = Math.sign(pos.getX(i)), sy = Math.sign(pos.getY(i)), sz = Math.sign(pos.getZ(i));
    v.set(pos.getX(i) - sx * half, pos.getY(i) - sy * half, pos.getZ(i) - sz * half).normalize();
    const x = sx * (w / 2 - rad) + v.x * rad, y = sy * (h / 2 - rad) + v.y * rad, z = sz * (d / 2 - rad) + v.z * rad;
    pos.setXYZ(i, x, y, z); nor.setXYZ(i, v.x, v.y, v.z);
    uv.setXY(i, x / w + 0.5, 0.5 - z / d);              // seen from above, so the pips stay undistorted
  }
  return g;
}
const tileGeo = roundedBox(TL, TT, TW, 0.14, 4);
const tiles = new Map();
for (const t of E.ALL) {
  const face = new THREE.MeshStandardMaterial({ map: faceTex(E.hi(t), E.lo(t)), roughness: 0.35 });
  const mesh = new THREE.Mesh(tileGeo, [ivory, ivory, face, ivory, ivory, ivory]);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.userData.t = t;
  scene.add(mesh);
  tiles.set(t, { t, mesh, face, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scale: 1, hud: false });
}
function mkMarker() {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.06, 40), new THREE.MeshBasicMaterial({ color: 0xf6c331, transparent: true, opacity: 0.7 }));
  m.visible = false; scene.add(m); return m;
}
const markers = { L: mkMarker(), R: mkMarker() };

/* ---------- camera ---------- */
const cam = { az: 0, el: 1, zoom: 1, dist: 40 };
const V = { lim: 6.6, sideX: 9.5, fitX: 10.4 };      // narrower table plan on a phone held upright
const target = new THREE.Vector3(0, 0, 0.6);
let dirty = true;
function placeCamera(d) {
  camera.position.set(target.x + d * Math.sin(cam.az) * Math.cos(cam.el), d * Math.sin(cam.el), target.z + d * Math.cos(cam.az) * Math.cos(cam.el));
  camera.lookAt(target);
  camera.updateMatrixWorld();
}
function fitCamera() {
  const pts = [[-V.fitX, -11.4], [V.fitX, -11.4], [-V.fitX, 9.2], [V.fitX, 9.2]];
  const v = new THREE.Vector3();
  const fits = d => {
    placeCamera(d);
    return pts.every(([x, z]) => { v.set(x, 0.6, z).project(camera); return Math.abs(v.x) < 0.98 && v.y < 0.8 && v.y > -0.56; });
  };
  let lo = 12, hi = 140;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  cam.dist = hi;
  placeCamera(hi / cam.zoom);
}
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const tall = w / h < 0.8;
  cam.el = tall ? 1.12 : 0.92;
  Object.assign(V, tall ? { lim: 4.6, sideX: 6.9, fitX: 7.8 } : { lim: 6.6, sideX: 9.5, fitX: 10.4 });
  fitCamera();
  dirty = true;
}
addEventListener('resize', resize);

/* ---------- board layout: a snake that turns before it runs off the table ---------- */
function layout(s) {
  const out = new Map(), LIM = V.lim;
  if (s.first < 0) return { out, endL: { x: 0, z: 0 }, endR: { x: 0, z: 0 } };
  const fd = E.isDouble(s.first);
  out.set(s.first, { x: 0, z: 0, rot: fd ? Math.PI / 2 : 0 });
  const half0 = (fd ? TW : TL) / 2;
  const arm = (codes, h, v) => {
    let px = h * half0, pz = 0, dx = h, dz = 0, perp = fd ? TL / 2 : TW / 2, vertical = false, hdir = h;
    for (const code of codes) {
      const t = Math.floor(code / 10), near = code % 10, dbl = E.isDouble(t), len = dbl ? TW : TL;
      let turn = null, cx, cz;
      if (vertical) turn = [-hdir, 0];
      else if (!dbl && Math.abs(px + dx * len) > LIM) turn = [0, v];
      if (turn) {
        const [ex, ez] = turn, bx = px - dx * TW / 2, bz = pz - dz * TW / 2;
        cx = bx + ex * (perp + len / 2); cz = bz + ez * (perp + len / 2);
        px = bx + ex * (perp + len); pz = bz + ez * (perp + len);
        if (vertical) { hdir = -hdir; vertical = false; } else vertical = true;
        dx = ex; dz = ez;
      } else { cx = px + dx * len / 2; cz = pz + dz * len / 2; px += dx * len; pz += dz * len; }
      let rot = Math.atan2(-dz, dx);
      if (dbl) rot += Math.PI / 2; else if (E.hi(t) !== near) rot += Math.PI;
      out.set(t, { x: cx, z: cz, rot });
      perp = dbl ? TL / 2 : TW / 2;
    }
    return { x: px + dx * 1.3, z: pz + dz * 1.3 };
  };
  const endL = arm(s.L, -1, -1), endR = arm(s.R, 1, 1);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of out.values()) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  const ox = -(x0 + x1) / 2, oz = -(z0 + z1) / 2;
  for (const p of out.values()) { p.x += ox; p.z += oz; }
  for (const e of [endL, endR]) { e.x += ox; e.z += oz; }
  return { out, endL, endR };
}

/* ---------- where every tile should be ---------- */
const Y = new THREE.Vector3(0, 1, 0);
const hudBasis = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
const hudTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.22);
const OUTW = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const STAND = OUTW.map(([x, z]) => { const up = new THREE.Vector3(0, 1, 0), o = new THREE.Vector3(x, 0, z); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(up, o, up.clone().cross(o))); });
const FLAT = OUTW.map(([x, z]) => new THREE.Quaternion().setFromAxisAngle(Y, Math.atan2(-z, x)));
const anchor = r => [OUTW[r][0] * V.sideX, OUTW[r][1] * 10.4];
let ends3d = { endL: { x: 0, z: 0 }, endR: { x: 0, z: 0 } };
function computeTargets() {
  if (!S) {              // home screen: a loose pile
    let i = 0;
    for (const tl of tiles.values()) {
      const r = Math.floor(i / 7), c = i % 7;
      tl.pos.set((c - 3) * 2.25, TT / 2, (r - 1.5) * 1.3);
      tl.quat.setFromAxisAngle(Y, ((i * 37) % 9 - 4) * 0.03);
      tl.scale = 1; tl.hud = false; tl.mesh.material[2] = tl.face; tl.face.color.setScalar(1);
      i++;
    }
    return;
  }
  const lay = layout(S);
  ends3d = lay;
  const me = mySeat(), reveal = S.phase === 'over' || S.phase === 'match';
  const myMoves = S.phase === 'play' && S.turn === me ? E.legalMoves(S, me) : null;
  const D = 10, Hh = 2 * D * Math.tan(camera.fov * Math.PI / 360), Wd = Hh * camera.aspect;
  const w = Math.min(Wd * 0.94 / 7 / 1.12, Hh * 0.074);
  document.documentElement.style.setProperty('--handh', Math.round((2 * w / Hh + 0.035) * innerHeight) + 'px');
  const held = new Map();
  for (let p = 0; p < 4; p++) E.hand(S, p).forEach((t, i, a) => held.set(t, [p, i, a.length]));
  let pile = 0;
  for (const tl of tiles.values()) {
    const b = lay.out.get(tl.t), h = held.get(tl.t);
    tl.hud = false; tl.scale = 1; tl.mesh.material[2] = tl.face; tl.face.color.setScalar(1);
    if (b) {
      tl.pos.set(b.x, TT / 2, b.z); tl.quat.setFromAxisAngle(Y, b.rot);
    } else if (h && h[0] === me) {
      const [, i, n] = h;
      tl.hud = true; tl.scale = w;
      const lift = tl.t === sel ? w * 0.5 : 0;
      tl.pos.set((i - (n - 1) / 2) * w * 1.12, -Hh / 2 + Hh * 0.025 + w + lift, -D);
      camera.localToWorld(tl.pos);
      tl.quat.copy(camera.quaternion).multiply(hudTilt).multiply(hudBasis);
      if (myMoves && !myMoves.some(m => m.t === tl.t)) tl.face.color.setScalar(0.5);
    } else if (h) {
      const [p, i, n] = h, r = rel(p), off = (i - (n - 1) / 2) * 1.14, [ax, az] = anchor(r);
      const along = r % 2 === 0;
      if (reveal) { tl.pos.set(along ? off : ax, TT / 2, along ? az : off); tl.quat.copy(FLAT[r]); }
      else { tl.pos.set(along ? off : ax, TL / 2, along ? az : off); tl.quat.copy(STAND[r]); tl.mesh.material[2] = blank; }
    } else {
      const r = Math.floor(pile / 7), c = pile % 7; pile++;
      tl.pos.set((c - 3) * 2.25, TT / 2, (r - 1.5) * 1.3);
      tl.quat.setFromAxisAngle(Y, ((tl.t * 37) % 9 - 4) * 0.03);
      tl.mesh.material[2] = blank;
    }
    tl.mesh.castShadow = !tl.hud;
  }
  for (const k of ['L', 'R']) {
    const e = k === 'L' ? lay.endL : lay.endR;
    markers[k].position.set(e.x, 0.04, e.z);
    markers[k].visible = !!myMoves && sel >= 0 && S.first >= 0 && myMoves.some(m => m.t === sel && m.side === k);
  }
}

/* ---------- seat labels ---------- */
const seatEls = [0, 1, 2, 3].map(() => {
  const el = document.createElement('div');
  el.className = 'seat'; el.hidden = true;
  for (const c of ['av', 'nm', 'ct', 'bub']) { const s = document.createElement('span'); s.className = c; el.appendChild(s); }
  $('seats').appendChild(el);
  return el;
});
function drawSeats() {
  const show = S && S.phase !== 'lobby';
  const v = new THREE.Vector3();
  for (let p = 0; p < 4; p++) {
    const el = seatEls[p];
    el.hidden = !show;
    if (!show) continue;
    const r = rel(p), me = p === mySeat(), nm = seatLabel(p);
    el.className = 'seat' + (S.mode === 'partner' ? ' t' + (p % 2) : '') + (me ? ' me' : '') + (S.phase === 'play' && S.turn === p ? ' turn' : '');
    el.children[0].textContent = nm[0].toUpperCase();
    el.children[1].textContent = nm + (S.seats[p] ? '' : ' · bot');
    el.children[2].textContent = S.phase === 'play' ? E.hand(S, p).length : S.res.counts[p] + ' pips';
    if (!me) {
      const [ax, az] = anchor(r);
      v.set(ax, 2.9, az).project(camera);
      el.style.left = Math.min(innerWidth - 60, Math.max(60, (v.x + 1) / 2 * innerWidth)) + 'px';
      el.style.top = Math.max(64, (1 - v.y) / 2 * innerHeight - 14) + 'px';
    } else { el.style.left = ''; el.style.top = ''; }
  }
}
function bubble(seat, text) {
  const b = seatEls[seat].children[3];
  b.textContent = text; b.classList.add('on');
  setTimeout(() => b.classList.remove('on'), 1700);
}

/* ---------- sound ---------- */
// Everything runs through one compressor, so it is loud on phone speakers without distorting.
let actx = null, bus = null, noiseBuf = null;
const VOLS = { 0: 0, 1: 0.12, 2: 1.8, 3: 4.5 };
const soundOn = () => snd.vol !== '0';
const setVol = () => { if (bus) bus.gain.value = VOLS[snd.vol] === undefined ? VOLS[2] : VOLS[snd.vol]; };
function wakeAudio() {
  if (!actx) {
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      bus = actx.createGain(); setVol();
      const c = actx.createDynamicsCompressor(), out = actx.createGain();
      c.threshold.value = -16; c.knee.value = 6; c.ratio.value = 12; c.attack.value = 0.002; c.release.value = 0.12;
      out.gain.value = 0.8;
      bus.connect(c); c.connect(out); out.connect(actx.destination);
      noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { actx = null; }
  }
  if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
}
addEventListener('pointerdown', wakeAudio, true);
addEventListener('keydown', wakeAudio, true);
function env(at, vol, len) {
  const t = actx.currentTime + at, g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  g.connect(bus);
  return [g, t];
}
function tone(at, type, f0, f1, vol, len) {
  if (!actx || !bus || !soundOn()) return;
  const [g, t] = env(at, vol, len), o = actx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len);
  o.connect(g); o.start(t); o.stop(t + len + 0.02);
}
function noise(at, freq, q, vol, len) {
  if (!actx || !bus || !soundOn()) return;
  const [g, t] = env(at, vol, len), n = actx.createBufferSource(), f = actx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  n.buffer = noiseBuf; n.connect(f); f.connect(g); n.start(t, Math.random() * 0.4, len + 0.02);
}
const notes = (at, step, type, vol, len, fs) => fs.forEach((f, i) => tone(at + i * step, type, f, f, vol, len));
const SLAMS = {
  table(big) {                                 // tile crack, wooden body, table boom
    noise(0.16, 3200, 0.8, 1.3, 0.05);
    noise(0.16, 900, 1, 0.9, 0.12);
    tone(0.16, 'triangle', 240, 90, 1, 0.16);
    tone(0.16, 'sine', 110, 45, big ? 1.4 : 0.9, big ? 0.45 : 0.25);
    if (big) for (let i = 0; i < 5; i++) noise(0.24 + i * 0.05, 2600 + i * 300, 3, 0.4 - i * 0.06, 0.03);   // the other tiles rattle
  },
  zinc(big) {                                  // sheet metal: clashing high partials that ring on
    const len = big ? 0.9 : 0.4;
    noise(0.16, 4200, 0.7, 1.4, 0.09);
    for (const [f, v] of [[311, 0.5], [487, 0.4], [743, 0.35], [1129, 0.3], [1873, 0.2]]) tone(0.16, 'square', f, f * 0.985, v * 0.6, len * (400 / (f + 200)) + 0.08);
    noise(0.2, 2400, 4, big ? 0.7 : 0.4, len * 0.6);
  },
  rum(big) {                                   // tile on the bar, glasses ring
    noise(0.16, 2600, 1, 1.1, 0.05);
    tone(0.16, 'triangle', 200, 90, 0.8, 0.12);
    const g = big ? [2093, 2637, 3136, 2349] : [2093, 2794];
    g.forEach((f, i) => { tone(0.18 + i * 0.07, 'sine', f, f, 0.45, 0.5); tone(0.18 + i * 0.07, 'sine', f * 2.76, f * 2.76, 0.15, 0.2); });
  },
  bass(big) {                                  // sound-system bass drop
    noise(0.16, 1800, 0.8, 0.9, 0.04);
    tone(0.16, 'sine', 160, 38, 1.6, big ? 1 : 0.5);
    tone(0.16, 'triangle', 120, 55, 0.8, big ? 0.6 : 0.3);        // audible on phone speakers
  },
};
const PASSES = {
  knock() {                                    // two knuckles on the table
    for (const at of [0, 0.17]) { tone(at, 'triangle', 340, 170, 1, 0.12); noise(at, 1100, 2, 0.8, 0.06); }
  },
  teeth() {                                    // kiss teeth: a long wet hiss that slides up and cuts off
    for (let i = 0; i < 14; i++) noise(i * 0.04, 2600 + i * 230, 5, 1.1 + (i % 2) * 0.5, 0.075);
    noise(0.57, 1500, 3, 1.4, 0.03);
  },
  wah() { [[0, 311, 294], [0.24, 294, 277], [0.48, 277, 196]].forEach(([t, f0, f1], i) => tone(t, 'sawtooth', f0, f1, 0.6, i === 2 ? 0.65 : 0.22)); },
  bell() { for (const at of [0, 0.16]) { tone(at, 'square', 562, 555, 0.5, 0.2); tone(at, 'square', 845, 838, 0.4, 0.16); } },
};
const drum = (at, f, v) => { tone(at, 'sine', f * 1.5, f, v, 0.28); noise(at, f * 5, 1.5, v * 0.4, 0.04); };
const WINS = {
  horn(at, match) {                            // dancehall air horn
    for (const [d, len] of match ? [[0, 0.16], [0.22, 0.16], [0.44, 0.8]] : [[0, 0.14], [0.2, 0.4]]) for (const f of [466, 587, 698]) tone(at + d, 'sawtooth', f, f * 0.97, 0.35, len);
  },
  drum(at, match) {                            // Nyabinghi heartbeat with the repeater on top
    for (let i = 0; i < (match ? 4 : 2); i++) {
      const t = at + i * 0.62;
      drum(t, 75, 1.2); drum(t + 0.2, 75, 0.9);
      for (const [d, f] of [[0.31, 260], [0.39, 310], [0.5, 260]]) drum(t + d, f, 0.6);
    }
  },
  siren(at, match) {                           // dub siren sweeps
    for (let i = 0; i < (match ? 7 : 4); i++) tone(at + i * 0.17, 'square', i % 2 ? 1150 : 520, i % 2 ? 520 : 1150, 0.35, 0.2);
  },
  chime(at, match) { notes(at, 0.12, 'triangle', 0.6, 0.4, match ? [523, 659, 784, 1047, 784, 1047, 1319] : [523, 659, 784, 1047]); },
};
const sfx = {
  slam(big) { (SLAMS[snd.slam] || SLAMS.table)(big); },
  pass() { (PASSES[snd.pass] || PASSES.knock)(); },
  shuffle() { for (let i = 0; i < 18; i++) noise(i * 0.055 + Math.random() * 0.03, 1800 + Math.random() * 2400, 2.5, 0.35 + Math.random() * 0.4, 0.05); },
  turn() { if (snd.turn === 'yes') notes(0, 0.11, 'sine', 0.45, 0.3, [660, 880]); },
  win(at, match) { (WINS[snd.win] || WINS.horn)(at, match); },       // match: the long version
  lose(at) { notes(at, 0.18, 'triangle', 0.5, 0.35, [392, 330, 262]); },
  bruk(at) { noise(at, 500, 0.6, 1.3, 0.5); tone(at, 'sawtooth', 220, 50, 0.6, 0.6); },
};

/* ---------- effects ---------- */
const calm = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
const fx = { shake: 0, rings: [] };
const ringGeo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
function impact(t, big) {                      // shock ring and a table shake as the tile lands
  setTimeout(() => {
    if (!S || calm.matches) return;
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: big ? 0xf6c331 : 0xffe9bd, transparent: true, opacity: 0.8, depthWrite: false }));
    m.position.set(tiles.get(t).pos.x, 0.05, tiles.get(t).pos.z);
    scene.add(m); fx.rings.push({ m, age: 0, size: big ? 6 : 3 });
    fx.shake = big ? 0.5 : 0.2;
  }, 160);
}
function stepFx(dt) {
  fx.shake = fx.shake < 0.005 ? 0 : fx.shake * Math.exp(-dt * 9);
  fx.rings = fx.rings.filter(r => {
    r.age += dt / 0.45;
    if (r.age >= 1) { scene.remove(r.m); r.m.material.dispose(); return false; }
    r.m.scale.setScalar(1 + r.size * (1 - (1 - r.age) ** 2)); r.m.material.opacity = 0.8 * (1 - r.age);
    return true;
  });
}
let boomT = 0;
function boom(text, tone) {
  const b = $('boom');
  b.textContent = text; b.className = tone + ' on';
  clearTimeout(boomT); boomT = setTimeout(() => b.classList.remove('on'), 1900);
}
function confetti(n) {
  if (calm.matches) return;
  const box = document.createElement('div'); box.className = 'confetti';
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.style.cssText = `left:${Math.random() * 100}%;background:${['#f6c331', '#17a05a', '#f7efd9', '#0c0a08'][i % 4]};animation-delay:${Math.random() * 0.7}s;animation-duration:${1.6 + Math.random() * 1.4}s;--r:${Math.random() * 1400 - 700}deg;--x:${Math.random() * 160 - 80}px`;
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}
function celebrate() {
  const r = S.res, me = mySeat();
  const mine = r.w >= 0 && me >= 0 && E.sideOf(S, r.w) === E.sideOf(S, me);
  if (S.phase === 'match') { boom(r.six ? 'SIX LOVE!' : 'MATCH!', 'gold'); sfx[mine || me < 0 ? 'win' : 'lose'](0.5, true); if (mine || me < 0) confetti(140); }
  else if (r.bruk) { boom('GAME BRUK!', 'red'); sfx.bruk(0.4); if (mine) sfx.win(1); }
  else if (r.k === 'draw') { boom('DRAWN', 'red'); sfx.lose(0.5); }
  else {
    boom(r.k === 'block' ? 'BLOCK!' : 'DOMINO!', mine ? 'gold' : 'red');
    if (mine || me < 0) { sfx.win(0.5); confetti(50); } else sfx.lose(0.5);
  }
}

/* ---------- UI ---------- */
let toastT = 0;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
function seg(id, key, get, set) {
  const box = $(id);
  box.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) set(key, b.dataset.v); });
  return () => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === get()[key])); };
}
const paintHome = [
  seg('segMode', 'mode', () => pick, setPick),
  seg('segScore', 'scoring', () => pick, setPick),
  seg('segPub', 'pub', () => pick, setPick),
];
function setPick(k, v) {
  pick[k] = v;
  try { localStorage.setItem('sixlove.pick', JSON.stringify(pick)); } catch (e) {}
  render();
}
const paintLobby = [
  seg('lMode', 'mode', () => S, setTableType),
  seg('lScore', 'scoring', () => S, setTableType),
  seg('lPub', 'pub', () => ({ pub: S.pub ? 'yes' : 'no' }), (k, v) => { if (S && S.host === myUid() && wsOn()) send({ t: 'public', on: v === 'yes' }); }),
];
function setTableType(k, v) {
  if (!S || S.host !== myUid() || S.phase !== 'lobby' || S[k] === v) return;
  if (wsOn()) { send({ t: 'type', mode: k === 'mode' ? v : S.mode, scoring: k === 'scoring' ? v : S.scoring }); return; }
  const m = E.newMatch(k === 'mode' ? v : S.mode, k === 'scoring' ? v : S.scoring);
  m.n = S.n + 1;
  commit(gamePatch(m));
}

// Host only: one Remove button per other person, with a second tap to confirm.
function paintKick(host) {
  const box = $('lKick'); box.textContent = '';
  if (!host || !wsOn()) return;
  for (let p = 0; p < 4; p++) for (const waiting of [false, true]) {
    const uid = waiting ? S.next && S.next[p] : S.seats[p];
    if (!uid || uid === myUid()) continue;
    const name = (waiting ? S.nextNames : S.names)[p], key = p + '|' + waiting + '|' + name;
    const b = document.createElement('button');
    b.className = 'link';
    b.textContent = kickArm === key ? 'Tap again to remove ' + name : 'Remove ' + name;
    b.onclick = () => {
      if (kickArm === key) { kickArm = ''; send({ t: 'kick', seat: p, waiting, name }); }
      else { kickArm = key; setTimeout(() => { if (kickArm === key) { kickArm = ''; render(); } }, 4000); }
      render();
    };
    box.appendChild(b);
  }
}
function render() {
  dirty = true;
  const inGame = S && S.phase !== 'lobby';
  $('home').hidden = !!S;
  $('lobby').hidden = !(S && online && (S.phase === 'lobby' || seatsPanel));
  $('top').hidden = !inGame;
  $('status').hidden = !inGame;
  if (!S) {
    paintHome.forEach(f => f());
    $('typeNote').textContent = TYPE_NOTES[pick.mode + '|' + pick.scoring];
    $('over').hidden = true; $('menu').hidden = true;
    drawSeats();
    return;
  }
  const me = mySeat();
  if (online && !wsOn()) fetchNames();
  // lobby card
  if (!$('lobby').hidden) {
    $('lCode').textContent = S.code;
    $('lKick').hidden = $('lNameBox').hidden = $('lPub').hidden = !wsOn();
    if (document.activeElement !== $('lname')) $('lname').value = myName;
    const box = $('lSeats');
    while (box.children.length < 4) box.appendChild(document.createElement('button'));
    [2, 3, 1, 0].forEach((p, i) => {                       // drawn as the table: across, left, right, near
      const b = box.children[i]; b.dataset.seat = p;
      b.className = (S.mode === 'partner' ? 't' + (p % 2) : '') + (p === me ? ' mine' : '');
      b.textContent = '';
      const a = document.createElement('span'), c = document.createElement('small');
      const wait = !S.seats[p] && S.next && S.next[p];
      a.textContent = S.seats[p] ? seatLabel(p) : wait ? (wait === myUid() ? 'You' : S.nextNames[p] || 'Player') : 'Bot · ' + BOTS[p];
      c.textContent = (S.mode === 'partner' ? (p % 2 ? 'Green team' : 'Gold team') : 'Seat ' + (p + 1)) + (S.seats[p] ? '' : wait ? ' — joins next game' : ' — tap to sit');
      b.append(a, c);
    });
    paintLobby.forEach(f => f());
    const host = S.host === myUid();
    for (const b of [...$('lMode').children, ...$('lScore').children]) b.disabled = !host || S.phase !== 'lobby';
    for (const b of $('lPub').children) b.disabled = !host;
    paintKick(host);
    $('lNote').textContent = TYPE_NOTES[S.mode + '|' + S.scoring];
    const start = $('bStart');
    if (S.phase === 'lobby') { start.textContent = host ? 'Deal the first game' : 'Waiting for the host to deal'; start.disabled = !host; }
    else { start.textContent = 'Back to the table'; start.disabled = false; }
    $('bLobbyLeave').hidden = S.phase !== 'lobby';
  }
  if (!inGame) { $('over').hidden = true; drawSeats(); return; }
  // top bar
  const sc = $('scores'); sc.textContent = '';
  const max = Math.max(...S.scores);
  S.scores.forEach((x, i) => {
    const c = document.createElement('div'), b = document.createElement('b');
    c.className = 'chip' + (S.mode === 'partner' ? ' t' + i : '') + (x === max && x > 0 ? ' lead' : '');
    b.textContent = x || 'love';
    c.append(sideName(i) + ' ', b);
    sc.appendChild(c);
  });
  $('mode').textContent = (S.mode === 'partner' ? 'Partner' : 'Cut-throat') + ' · ' + (S.scoring === 'sixlove' ? 'six love' : 'to six');
  $('bCode').hidden = !online; $('bCode').textContent = online ? S.code : '';
  $('mSeats').hidden = !online;
  // status line
  const st = $('statusText'), sides = $('sides');
  sides.hidden = true; st.className = '';
  if (S.phase === 'play') {
    if (S.turn === me) {
      const moves = E.legalMoves(S, me);
      st.className = 'mine';
      if (!moves.length) st.textContent = 'No play — you pass';
      else if (S.first < 0) st.textContent = S.poseD6 ? 'You pose — play the double six' : 'You pose — play any tile';
      else {
        const mine = moves.filter(m => m.t === sel);
        if (mine.length === 2) {
          const e = E.ends(S);
          sides.hidden = false; st.textContent = 'Which end?';
          $('bL').textContent = '◀ ' + e[0] + ' end'; $('bR').textContent = e[1] + ' end ▶';
        } else st.textContent = 'Your play';
      }
    } else st.textContent = seatName(S.turn) + (S.seats[S.turn] ? ' to play' : ' thinking…');
    if (me < 0) st.textContent += S.next && S.next.includes(myUid()) ? ' · you join when this game ends' : ' · you are watching';
  } else st.textContent = S.phase === 'match' ? 'Match over' : 'Game over';
  // result card
  const ov = $('over');
  ov.hidden = S.phase === 'play' || seatsPanel;
  if (!ov.hidden) {
    const r = S.res, match = S.phase === 'match';
    $('oKick').textContent = match ? (r.six ? 'Six love!' : 'Match') : 'Game ' + S.game;
    let title, sub;
    if (r.k === 'draw') { title = 'Drawn game'; sub = 'Lowest count tied at ' + Math.min(...r.counts) + '. Double six poses again.'; }
    else {
      title = r.k === 'domino' ? seatName(r.w) + (r.w === me ? ' win!' : ' wins!') : 'Game block';
      sub = r.k === 'domino' ? 'Last tile down.' : seatName(r.w) + ' low with ' + r.counts[r.w] + '.';
      if (r.bruk) sub += ' Game bruk — back to love all.';
    }
    if (match) {
      const us = S.mode === 'partner' ? sideName(S.champ) : seatName(S.champ);
      title = r.six ? us + ' give six love!' : us + ' take the match';
      sub = 'Final score ' + S.scores.map(x => x || 'love').join(' – ') + '.';
    }
    $('oTitle').textContent = title; $('oSub').textContent = sub;
    const nb = $('bNext');
    nb.hidden = me < 0;
    nb.textContent = match ? 'Play another match' : 'Next game';
  }
  drawSeats();
}

/* ---------- state changes ---------- */
function gamePatch(s) { const p = {}; for (const k of GAME_KEYS) p[k] = s[k]; return p; }
function commit(patch) {
  if (!online) { setState(Object.assign({}, S, patch)); return; }
  if (net.canWrite === false) { toast('You have view-only access to this table'); return; }
  const r = ref;
  wq = wq.then(() => r.update(Object.assign({ ts: Date.now() }, patch))).catch(e => {
    toast(e && e.code === 'invalid_argument' ? 'You need Contributor access to play at this table' : 'Could not reach the table — try again');
  });
}
function setState(next) {
  const prev = S;
  S = next;
  if (S && (!prev || prev.n !== S.n)) {
    const l = S.last;
    if (!prev && !online && l.k === 'deal') sfx.shuffle();
    if (prev && l.n === S.n) {
      const ended = S.phase !== 'play';
      if (l.k === 'deal') sfx.shuffle();
      if (l.k === 'play') { const big = ended || E.isDouble(l.t); sfx.slam(big); impact(l.t, big); }
      if (l.k === 'pass') { sfx.pass(); bubble(l.s, 'PASS'); }
      if (ended && prev.phase === 'play') celebrate();
      else if (online && S.turn === mySeat() && l.k !== 'deal' && E.legalMoves(S, S.turn).length) setTimeout(() => sfx.turn(), 450);
      if (l.k === 'deal' && S.poseD6 && prev.phase !== 'lobby' && prev.res.bruk) toast('Game bruk — double six poses');
    }
    sel = -1;
    if (prev && prev.phase === 'lobby' && S.phase === 'play') seatsPanel = false;
  }
  render();
  schedule();
}
function act(seat, mv) {
  if (wsOn()) { if (mv && seat === mySeat()) send({ t: 'play', tile: mv.t, side: mv.side }); return; }
  const ns = mv ? E.play(S, seat, mv.t, mv.side) : E.pass(S, seat);
  if (ns) commit(gamePatch(ns));
}
function schedule() {
  clearTimeout(autoT); clearTimeout(nextT);
  const me = mySeat();
  if (!S || me < 0 || wsOn()) return;      // the table server runs bots and timers itself
  const humans = [0, 1, 2, 3].filter(p => S.seats[p]), rank = humans.indexOf(me), n = S.n;
  if (S.phase === 'over') {            // deal the next game if nobody presses the button
    nextT = setTimeout(() => { if (S && S.n === n && S.phase === 'over') commit(gamePatch(E.deal(S))); }, 14000 + rank * 4000);
    return;
  }
  if (S.phase !== 'play') return;
  const seat = S.turn, bot = !S.seats[seat];
  let delay = null;
  if (bot) delay = rank === 0 ? 850 + Math.random() * 750 : 9000 + rank * 3000;
  else if (seat === me) delay = E.legalMoves(S, me).length ? (online ? 75000 : null) : 1400;
  else delay = online ? 85000 + rank * 5000 : null;      // cover for a player who walked away
  if (delay == null) return;
  autoT = setTimeout(() => {
    if (!S || S.n !== n || S.phase !== 'play') return;
    act(seat, E.botMove(S, seat));
  }, delay);
}

/* ---------- my moves ---------- */
function tapTile(t) {
  const me = mySeat();
  if (!S || S.phase !== 'play' || S.turn !== me) return;
  const moves = E.legalMoves(S, me).filter(m => m.t === t);
  if (!moves.length) { toast(S.first < 0 && S.poseD6 ? 'Double six must pose' : "That one can't play"); return; }
  if (moves.length === 1) { act(me, moves[0]); return; }
  sel = sel === t ? -1 : t;
  render();
}
function playSide(side) {
  const me = mySeat();
  if (sel < 0 || !S || S.turn !== me) return;
  const mv = E.legalMoves(S, me).find(m => m.t === sel && m.side === side);
  if (mv) act(me, mv);
}
$('bL').onclick = () => playSide('L');
$('bR').onclick = () => playSide('R');

const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
function tap(x, y) {
  if (!S || mySeat() < 0) return;
  ptr.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const mine = E.hand(S, mySeat()).map(t => tiles.get(t).mesh);
  const hits = ray.intersectObjects([...mine, ...Object.values(markers).filter(m => m.visible)]);
  if (!hits.length) { if (sel >= 0) { sel = -1; render(); } return; }
  const o = hits[0].object;
  if (o === markers.L) playSide('L'); else if (o === markers.R) playSide('R'); else tapTile(o.userData.t);
}
const ptrs = new Map();
let drag = null, pinch = 0;
canvas.addEventListener('pointerdown', e => {
  ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  drag = { x: e.clientX, y: e.clientY, az: cam.az, el: cam.el, moved: false };
  pinch = 0;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
});
canvas.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) { cam.zoom = Math.min(2.6, Math.max(1, cam.zoom * d / pinch)); fitCamera(); dirty = true; }
    pinch = d; if (drag) drag.moved = true;
    return;
  }
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 9) return;
  drag.moved = true;
  cam.az = Math.min(0.7, Math.max(-0.7, drag.az - dx * 0.005));
  cam.el = Math.min(1.4, Math.max(0.55, drag.el + dy * 0.005));
  fitCamera(); dirty = true;
});
const up = e => {
  if (!ptrs.delete(e.pointerId)) return;
  if (drag && !drag.moved && e.type === 'pointerup') tap(e.clientX, e.clientY);
  if (!ptrs.size) drag = null;
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', e => { e.preventDefault(); cam.zoom = Math.min(2.6, Math.max(1, cam.zoom * (e.deltaY < 0 ? 1.08 : 0.92))); fitCamera(); dirty = true; }, { passive: false });

/* ---------- solo ---------- */
function startSolo() {
  online = false;
  const s = Object.assign(E.newMatch(pick.mode, pick.scoring), { seats: ['me', '', '', ''], host: 'me', code: '' });
  setState(E.deal(s));
}

/* ---------- online tables ---------- */
async function initNet() {
  const note = $('netNote');
  if (!(await initClaude(note)) && !(await initWs(note))) {
    note.textContent = 'Online tables are not available in this view — you can still play the bots.';
  }
  const m = /^#table-([A-Z]{4})$/.exec(location.hash);
  if (net && m && !S) joinTable(m[1]);
}
// Inside Claude: the page's shared database and the viewer's identity.
async function initClaude(note) {
  try {
    if (!window.claude || !window.claude.use) return false;
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    const uid = db && user ? await user.id() : null;
    if (!uid) return false;
    $('pname').hidden = true;               // names come from the viewer's profile here
    net = { kind: 'claude', db, user, uid, canWrite: await user.can('data.write') };
    $('bCreate').disabled = net.canWrite === false; $('bJoin').disabled = false;
    note.textContent = net.canWrite === false
      ? 'You can watch online tables. To play, ask the owner for Contributor access.'
      : 'Online tables work for people this page is shared with as Contributor or above.';
    return true;
  } catch (e) { return false; }
}
// On the open web: the Cloudflare table server in src/worker.js.
async function initWs(note) {
  try {
    const base = (window.SIX_LOVE_SERVER || location.origin).replace(/\/+$/, '');
    const r = await fetch(base + '/api/ping', { cache: 'no-store' });
    if (!r.ok || (await r.text()) !== 'six-love') return false;
    let uid = '';
    try { uid = localStorage.getItem('sixlove.uid') || ''; } catch (e) {}
    if (uid.length < 8) {
      uid = window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'p' + Date.now() + String(Math.random()).slice(2);
      try { localStorage.setItem('sixlove.uid', uid); } catch (e) {}
    }
    net = { kind: 'ws', uid, http: base, base: base.replace(/^http/, 'ws'), canWrite: true };
    $('bCreate').disabled = false; $('bJoin').disabled = false;
    note.textContent = 'Online tables are open: start one and send the code or link to anyone.';
    $('bPublic').hidden = $('segPub').hidden = $('pubLab').hidden = false;
    loadTables();
    return true;
  } catch (e) { return false; }
}
function send(o) {
  if (sock && sock.readyState === 1) sock.send(JSON.stringify(o));
  else toast('Not connected to the table — one moment');
}
// The server only sends my hand. Give every other seat stand-in tiles so the table still shows them.
function hydrate(s) {
  if (s.phase !== 'play') { fake = null; return s; }
  const me = s.seats.indexOf(net.uid), others = [0, 1, 2, 3].filter(p => p !== me);
  const gone = new Set([s.first, ...s.L.map(c => Math.floor(c / 10)), ...s.R.map(c => Math.floor(c / 10)), ...(me >= 0 ? s.hands['h' + me] : [])]);
  fake = fake || { h0: [], h1: [], h2: [], h3: [] };
  const l = s.last;
  if (l.k === 'play' && l.s !== me) {          // make the played tile leave from the seat that played it
    const q = others.find(p => fake['h' + p].includes(l.t)), z = fake['h' + l.s][0];
    if (q !== undefined && q !== l.s && z !== undefined) {
      fake['h' + q][fake['h' + q].indexOf(l.t)] = z;
      fake['h' + l.s].shift();
      const a = tiles.get(l.t).mesh, b = tiles.get(z).mesh, p0 = a.position.clone(), q0 = a.quaternion.clone();
      a.position.copy(b.position); a.quaternion.copy(b.quaternion); b.position.copy(p0); b.quaternion.copy(q0);
    }
  }
  const used = new Set();
  for (const p of others) {
    fake['h' + p] = fake['h' + p].filter(t => !gone.has(t) && !used.has(t)).slice(0, s.hc[p]);
    fake['h' + p].forEach(t => used.add(t));
  }
  if (me >= 0) fake['h' + me] = [];
  const pool = E.ALL.filter(t => !gone.has(t) && !used.has(t));
  for (const p of others) {
    while (fake['h' + p].length < s.hc[p] && pool.length) fake['h' + p].push(pool.shift());
    s.hands['h' + p] = fake['h' + p].slice();
  }
  return s;
}
/* ---------- public lobby ---------- */
let listT = 0;
async function loadTables() {
  clearTimeout(listT);
  if (!net || net.kind !== 'ws' || S) return;
  let list = null;
  try {
    const q = await fetch(net.http + '/api/tables', { cache: 'no-store' });
    if (q.ok) list = await q.json();
  } catch (e) {}
  const box = $('pubList');
  if (Array.isArray(list)) {
    $('bPublic').textContent = 'Public tables' + (list.length ? ' (' + list.length + ')' : '');
    box.textContent = '';
    for (const t of list) {
      const row = document.createElement('button'), a = document.createElement('span'), c = document.createElement('small');
      a.textContent = t.host + "'s table";
      c.textContent = (t.mode === 'partner' ? 'Partner' : 'Cut-throat') + ' · ' + (t.scoring === 'sixlove' ? 'six love' : 'to six')
        + ' · ' + t.people + ' of 4 seated · ' + (t.playing ? 'playing now' : 'waiting to start');
      row.append(a, c);
      row.onclick = () => { $('public').hidden = true; autoSit = true; joinTable(t.code); };
      box.appendChild(row);
    }
    $('pubNote').textContent = list.length ? 'Tap a table to sit down.' : 'No public tables right now. Start one and others can find it here.';
  } else $('pubNote').textContent = 'Could not load the list. Trying again…';
  if (!$('public').hidden) listT = setTimeout(loadTables, 5000);
}
function wsOpen(code, create) {
  clearTimeout(retryT);
  if (sock) { const old = sock; sock = null; try { old.close(); } catch (e) {} }
  online = true;
  const s = new WebSocket(net.base + '/ws/' + code);
  let first = true;
  sock = s;
  s.onopen = () => s.send(JSON.stringify({ t: 'hello', uid: net.uid, name: myName.trim(), create: create ? { mode: pick.mode, scoring: pick.scoring, pub: pick.pub === 'yes' } : null }));
  s.onmessage = e => {
    if (sock !== s) return;
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m.t === 'state') {
      if (first) {
        first = false;
        try { location.hash = 'table-' + code; } catch (err) {}
        const free = m.s.seats.findIndex((p, i) => !p && !(m.s.next && m.s.next[i]));
        if (autoSit && !m.s.seats.includes(net.uid) && free >= 0) send({ t: 'sit', seat: free });
        else autoSit = false;
        if (!S && !autoSit) seatsPanel = m.s.phase !== 'lobby' && !m.s.seats.includes(net.uid);
      }
      setState(hydrate(m.s));
    } else if (m.t === 'err') {
      toast(m.m);
      if (m.fatal) {
        autoSit = false; seatsPanel = false; sel = -1; sock = null; online = false; fake = null; S = null;
        try { history.replaceState(null, '', location.pathname + location.search); } catch (err) {}
        render(); loadTables();
      }
    }
  };
  s.onclose = () => {
    if (sock !== s) return;
    sock = null;
    if (S) { toast('Connection dropped — reconnecting'); retryT = setTimeout(() => { if (online && !sock) wsOpen(code, false); }, 2000); }
    else { online = false; toast('Could not reach the table'); }
  };
}
function fetchNames() {
  const need = S.seats.filter(u => u && u !== net.uid && !(u in names));
  if (!need.length) return;
  need.forEach(u => (names[u] = ''));
  net.user.profiles(need).then(ps => {
    for (const u of need) names[u] = ((ps && ps[u] && ps[u].name) || '').split(' ')[0];
    render();
  }).catch(() => {});
}
function watch(code) {
  if (unsub) unsub();
  online = true; wq = Promise.resolve();
  ref = net.db.doc('tables/' + code);
  try { location.hash = 'table-' + code; } catch (e) {}
  const slow = setTimeout(() => toast('Still trying to reach the table…'), 10000);
  unsub = ref.onSnapshot(snap => {
    clearTimeout(slow);
    if (!snap.exists) return;
    const d = JSON.parse(JSON.stringify(snap.data()));
    if (!Array.isArray(d.seats) || !d.hands) return;
    setState(d);
  }, () => { clearTimeout(slow); toast('Lost the table connection'); });
}
async function createTable() {
  if (!net) return;
  if (net.kind === 'ws') {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) code += A[Math.floor(Math.random() * A.length)];
    wsOpen(code, true);
    return;
  }
  $('bCreate').disabled = true;
  try {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) code += A[Math.floor(Math.random() * A.length)];
    const s = Object.assign(E.newMatch(pick.mode, pick.scoring), { seats: [net.uid, '', '', ''], host: net.uid, code, ts: Date.now() });
    await net.db.doc('tables/' + code).set(s);
    watch(code);
  } catch (e) { toast('Could not start a table — you may need Contributor access'); }
  $('bCreate').disabled = false;
}
async function joinTable(code) {
  if (!net) return;
  code = (code || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 4) { toast('Enter the four-letter table code'); return; }
  if (net.kind === 'ws') { wsOpen(code, false); return; }
  try {
    const snap = await net.db.doc('tables/' + code).get();
    if (!snap.exists) { toast('No table with code ' + code); return; }
    watch(code);
    seatsPanel = snap.data().phase !== 'lobby' && !snap.data().seats.includes(net.uid);
  } catch (e) { toast('Could not reach that table'); }
}
// Sitting down is a race between players, so it goes through a short lease.
function changeSeat(to) {
  if (wsOn()) { if (to >= 0) send({ t: 'sit', seat: to }); return Promise.resolve(); }
  const r = ref, uid = net.uid;
  wq = wq.then(async () => {
    const lease = await r.acquire({ holder: uid, ttlMs: 4000 });
    if (!lease.acquired) { toast('Somebody else is sitting down — try again'); return; }
    const snap = await r.get();
    if (!snap.exists) return;
    const seats = snap.data().seats.slice();
    if (to >= 0 && seats[to] && seats[to] !== uid) { toast('That seat was just taken'); return; }
    const cur = seats.indexOf(uid);
    if (cur >= 0) seats[cur] = '';
    if (to >= 0) seats[to] = uid;
    await r.update({ seats, ts: Date.now() });
  }).catch(() => toast('Could not change seats — you may need Contributor access'));
  return wq;
}
async function leave() {
  clearTimeout(autoT); clearTimeout(nextT); clearTimeout(retryT);
  if (wsOn()) {
    const old = sock;
    sock = null; fake = null;
    if (old) { try { old.send(JSON.stringify({ t: 'leave' })); } catch (e) {} setTimeout(() => { try { old.close(); } catch (e) {} }, 400); }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  } else if (online && ref) {
    if (mySeat() >= 0 && net.canWrite !== false) await changeSeat(-1);
    if (unsub) unsub();
    unsub = null; ref = null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  }
  online = false; seatsPanel = false; autoSit = false; S = null; sel = -1;
  render();
  setTimeout(loadTables, 600);
}
function copyLink() {
  const url = location.href.split('#')[0] + '#table-' + S.code;
  navigator.clipboard.writeText(url).then(() => toast('Table link copied'), () => toast('Table code: ' + S.code));
}

/* ---------- buttons ---------- */
$('pname').value = $('lname').value = myName;
for (const id of ['pname', 'lname']) {
  $(id).addEventListener('input', () => {
    myName = $(id).value; dirty = true;
    try { localStorage.setItem('sixlove.name', myName); } catch (e) {}
  });
}
// The server takes a repeated hello as a rename.
$('lname').addEventListener('change', () => { if (S && wsOn()) { send({ t: 'hello', uid: net.uid, name: myName.trim() }); render(); } });
$('lname').addEventListener('keydown', e => { if (e.key === 'Enter') $('lname').blur(); });
$('bSolo').onclick = startSolo;
$('bCreate').onclick = createTable;
$('bPublic').onclick = () => { $('public').hidden = false; loadTables(); };
$('bPublicClose').onclick = () => { $('public').hidden = true; clearTimeout(listT); };
$('bPublicNew').onclick = () => { $('public').hidden = true; setPick('pub', 'yes'); createTable(); };
$('bJoin').onclick = () => joinTable($('code').value);
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') joinTable($('code').value); });
$('bRules').onclick = $('mRules').onclick = () => { $('rules').hidden = false; $('menu').hidden = true; };
$('bRulesClose').onclick = () => { $('rules').hidden = true; };
$('bMenu').onclick = () => { $('menu').hidden = !$('menu').hidden; };
const PREVIEW = { vol: () => sfx.slam(false), slam: () => sfx.slam(true), pass: () => sfx.pass(), win: () => sfx.win(0), turn: () => sfx.turn() };
const paintSnd = ['vol', 'slam', 'pass', 'win', 'turn'].map(k => seg('s_' + k, k, () => snd, (key, v) => {
  snd[key] = v; setVol();
  try { localStorage.setItem('sixlove.snd', JSON.stringify(snd)); } catch (e) {}
  paintSnd.forEach(f => f());
  PREVIEW[key]();
}));
paintSnd.forEach(f => f());
$('mSound').onclick = $('bSound').onclick = () => { $('sound').hidden = false; $('menu').hidden = true; };
$('bSoundClose').onclick = () => { $('sound').hidden = true; };
$('mSeats').onclick = () => { seatsPanel = true; $('menu').hidden = true; render(); };
$('mLeave').onclick = () => { $('menu').hidden = true; leave(); };
$('bLobbyLeave').onclick = leave;
$('bCopy').onclick = $('bCode').onclick = copyLink;
$('lSeats').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || !S) return;
  const p = +b.dataset.seat;
  if (S.seats[p] && S.seats[p] !== net.uid) { toast('That seat is taken'); return; }
  if (S.next && S.next[p] && S.next[p] !== net.uid) { toast('Somebody is already waiting for that seat'); return; }
  if (S.seats[p] !== net.uid) changeSeat(p);
});
$('bStart').onclick = () => {
  if (S.phase !== 'lobby') { seatsPanel = false; render(); return; }
  if (S.host !== myUid()) return;
  if (wsOn()) send({ t: 'start' }); else commit(gamePatch(E.deal(S)));
};
$('bNext').onclick = () => {
  if (!S || mySeat() < 0) return;
  if (wsOn()) { send({ t: 'next' }); return; }
  if (S.phase === 'over') commit(gamePatch(E.deal(S)));
  else if (S.phase === 'match') commit(gamePatch(E.deal(E.rematch(S))));
};

/* ---------- frame loop ---------- */
let lastT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016); lastT = now;
  if (dirty) { computeTargets(); drawSeats(); dirty = false; }
  const k = 1 - Math.exp(-dt * 9);
  for (const tl of tiles.values()) {
    const m = tl.mesh, d = m.position.distanceTo(tl.pos);
    if (tl.hud && d < 0.6) { m.position.copy(tl.pos); m.quaternion.copy(tl.quat); m.scale.setScalar(tl.scale); continue; }
    m.position.lerp(tl.pos, k);
    if (!tl.hud && d > 0.05) m.position.y += Math.min(2.2, d * 0.5) * k;     // arc, then drop onto the table
    m.quaternion.slerp(tl.quat, k);
    m.scale.setScalar(m.scale.x + (tl.scale - m.scale.x) * k);
  }
  const pulse = 0.45 + 0.3 * Math.sin(now / 180);
  markers.L.material.opacity = markers.R.material.opacity = pulse;
  stepFx(dt);
  const jx = (Math.random() - 0.5) * fx.shake, jy = (Math.random() - 0.5) * fx.shake;
  camera.position.x += jx; camera.position.y += jy;
  renderer.render(scene, camera);
  camera.position.x -= jx; camera.position.y -= jy;
}
function loop(now) { frame(now); if (!window.__noLoop) requestAnimationFrame(loop); }
window.__six = { frame, get S() { return S; }, tap, tiles, camera, sfx, snd, wakeAudio };

/* ---------- boot ---------- */
function start(saved) {
  resize();
  computeTargets();
  for (const tl of tiles.values()) { tl.mesh.position.copy(tl.pos); tl.mesh.quaternion.copy(tl.quat); }
  if (saved && saved.solo) { online = false; setState(saved.solo); } else render();
  initNet().then(() => { if (saved && saved.code && net && !S && !sock) joinTable(saved.code); });
  requestAnimationFrame(loop);
}
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) hot.snapshot(() => ({ code: online && S ? S.code : '', solo: !online && S ? S : null }));
if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
