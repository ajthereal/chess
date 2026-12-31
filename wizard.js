/* The Wizard board: a 3D board of stone pieces in a candlelit hall.
   Same interface as Board in index.html: new WizardBoard(host, handlers), draw(state, o), dispose().
   Squares are 0..63 with 0 = a8. view(sq) = flip ? 63 - sq : sq, and view index 0 is the top left from the viewer.
   World: the board top is y = 0, one square is one unit, the viewer sits on the +z side. */
import * as THREE from './three.min.js';

const BORDER = 0.62, THICK = 0.42, SIZE = 8 + 2 * BORDER;
const PX = 2048, PPU = PX / SIZE;                 /* board texture pixels per unit */
const GLIDE = 450, SWING = 350, IMPACT = 0.7, FINISH = 260, SHARDS = 1200;
const FLOOR = -THICK - 0.24;
/* tests can slow the animations down to look at them: window.__wizardSlow = 10 */
const slow = () => (typeof window.__wizardSlow === 'number' && window.__wizardSlow > 0 ? window.__wizardSlow : 1);
/* with reduced motion (or window.__wizardStill in tests) the candles hold still and nothing is drawn between changes */
const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const still = () => window.__wizardStill === true || !!(reduced && reduced.matches);

const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = t => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;
const angleLerp = (a, b, t) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const worldOf = v => new THREE.Vector3(v % 8 - 3.5, 0, Math.floor(v / 8) - 3.5);
/* a small seeded random, so the wood and stone look the same every time */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texture(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}

/* ---------- procedural pictures ---------- */
function stoneCanvas(seed, size) {
  const c = canvas(size, size), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = '#c9c5bd'; x.fillRect(0, 0, size, size);
  for (let i = 0; i < 26; i++) {
    const gx = r() * size, gy = r() * size, rad = size * (.08 + r() * .22), v = 150 + r() * 90 | 0;
    const g = x.createRadialGradient(gx, gy, 0, gx, gy, rad);
    g.addColorStop(0, `rgba(${v},${v - 4},${v - 10},.45)`); g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    x.fillStyle = g; x.fillRect(0, 0, size, size);
  }
  for (let i = 0; i < size * size / 9; i++) {
    const v = r() < .5 ? 120 + r() * 60 | 0 : 215 + r() * 40 | 0;
    x.fillStyle = `rgba(${v},${v},${v - 6},${.25 + r() * .35})`;
    x.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2);
  }
  x.strokeStyle = 'rgba(70,64,58,.35)'; x.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    let px = r() * size, py = r() * size;
    x.beginPath(); x.moveTo(px, py);
    for (let k = 0; k < 6; k++) { px += (r() - .5) * size * .18; py += (r() - .5) * size * .18; x.lineTo(px, py); }
    x.stroke();
  }
  return c;
}
function grain(x, x0, y0, w, h, base, dark, r, vertical) {
  x.save();
  x.beginPath(); x.rect(x0, y0, w, h); x.clip();
  x.fillStyle = base; x.fillRect(x0, y0, w, h);
  const long = vertical ? h : w, across = vertical ? w : h;
  for (let i = 0; i < across * .7; i++) {
    const at = r() * across, wave = 1 + r() * 3, amp = r() * across * .03, phase = r() * 6;
    x.strokeStyle = dark; x.globalAlpha = .05 + r() * .16; x.lineWidth = .6 + r() * 1.6;
    x.beginPath();
    for (let s = 0; s <= 24; s++) {
      const t = s / 24 * long, off = at + Math.sin(t / long * Math.PI * wave + phase) * amp;
      if (vertical) { if (s) x.lineTo(x0 + off, y0 + t); else x.moveTo(x0 + off, y0 + t); }
      else if (s) x.lineTo(x0 + t, y0 + off); else x.moveTo(x0 + t, y0 + off);
    }
    x.stroke();
  }
  x.globalAlpha = 1;
  x.restore();
}
function woodCanvas(seed) {
  const c = canvas(512, 128), x = c.getContext('2d');
  grain(x, 0, 0, 512, 128, '#5a3520', '#1e0f06', rng(seed), false);
  return c;
}
function floorCanvas() {
  const c = canvas(512, 512), x = c.getContext('2d'), r = rng(7);
  x.fillStyle = '#2a211b'; x.fillRect(0, 0, 512, 512);
  const n = 4, s = 512 / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 70 + r() * 30 | 0;
    x.fillStyle = `rgb(${v},${v - 8},${v - 16})`;
    x.fillRect(i * s + 3, j * s + 3, s - 6, s - 6);
    for (let k = 0; k < 120; k++) {
      const w = 60 + r() * 50 | 0;
      x.fillStyle = `rgba(${w},${w - 6},${w - 12},.35)`;
      x.fillRect(i * s + 3 + r() * (s - 8), j * s + 3 + r() * (s - 8), 2 + r() * 5, 2 + r() * 5);
    }
  }
  return c;
}
function glowCanvas(flame) {
  const c = canvas(64, flame ? 128 : 64), x = c.getContext('2d');
  if (flame) {
    let g = x.createRadialGradient(32, 80, 0, 32, 80, 32);
    g.addColorStop(0, 'rgba(255,170,70,.55)'); g.addColorStop(1, 'rgba(255,120,30,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 128);
    x.save(); x.translate(32, 82); x.scale(1, 2.6);
    g = x.createRadialGradient(0, 0, 0, 0, 0, 9);
    g.addColorStop(0, 'rgba(255,255,235,1)'); g.addColorStop(.45, 'rgba(255,210,110,.95)'); g.addColorStop(1, 'rgba(255,120,20,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, 9, 0, Math.PI * 2); x.fill();
    x.restore();
  } else {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.3, 'rgba(255,220,150,.8)'); g.addColorStop(1, 'rgba(255,140,40,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  }
  return c;
}

/* ---------- geometry helpers ---------- */
function place(geo, o) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(o.x || 0, o.y || 0, o.z || 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0)),
    new THREE.Vector3(o.sx || o.s || 1, o.sy || o.s || 1, o.sz || o.s || 1));
  geo.applyMatrix4(m);
  return geo;
}
/* Join geometries into one, so each piece is a single draw call. colors: optional [r,g,b] per part. */
function merge(parts) {
  const pos = [], nor = [], uv = [], col = [];
  const anyColour = parts.some(p => p.color);
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    const c = part.color ? new THREE.Color(part.color) : new THREE.Color(1, 1, 1);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      if (u) uv.push(u.getX(i), u.getY(i)); else uv.push(0, 0);
      if (anyColour) col.push(c.r, c.g, c.b);
    }
    if (g !== part.geo) g.dispose();
    part.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (anyColour) out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}
/* A turned profile: pairs [radius, height], bottom to top. */
function lathe(pairs, segments) {
  return new THREE.LatheGeometry(pairs.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), segments || 28);
}
function arc(cx, cy, r, from, to, n) {
  const out = [];
  for (let i = 0; i <= n; i++) { const a = from + (to - from) * i / n; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return out;
}
const foot = r => [[0, 0], [r, 0], [r, .05], [r * .93, .075], [r * .86, .09], [r * .72, .12]];

/* Piece bodies: front is +z. Heights: pawn .66, rook .78, knight .86, bishop .92, queen 1.02, king 1.12. */
const HEIGHT = { P: .66, R: .78, N: .86, B: .92, Q: 1.02, K: 1.14 };
function bodyGeometry(type) {
  if (type === 'P') {
    const head = arc(0, .52, .13, -Math.PI / 2, Math.PI / 2, 10).map(([r, y]) => [Math.abs(r), y]);
    const g = lathe([...foot(.3), [.17, .17], [.12, .3], [.11, .36], [.17, .38], [.17, .41], [.1, .43], ...head.filter(([, y]) => y > .42)]);
    const shield = place(new THREE.CylinderGeometry(.13, .13, .04, 18), { x: -.2, y: .28, z: .06, rz: Math.PI / 2, ry: .35 });
    const boss = place(new THREE.SphereGeometry(.04, 10, 6), { x: -.235, y: .28, z: .07 });
    return merge([{ geo: g }, { geo: shield }, { geo: boss }]);
  }
  if (type === 'R') {
    const g = lathe([...foot(.32), [.22, .18], [.19, .3], [.18, .52], [.2, .56], [.25, .58], [.25, .7], [.18, .7], [.18, .66], [0, .66]]);
    const parts = [{ geo: g }];
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      parts.push({ geo: place(new THREE.BoxGeometry(.1, .09, .08), { x: Math.sin(a) * .21, y: .74, z: Math.cos(a) * .21, ry: a }) });
    }
    return merge(parts);
  }
  if (type === 'N') {
    const base = lathe([...foot(.31), [.22, .16], [.2, .2], [0, .2]]);
    const s = new THREE.Shape();
    const pts = [[-.19, .16], [.16, .16], [.14, .3], [.05, .43], [.2, .48], [.3, .55], [.3, .64], [.21, .72], [.09, .8], [.06, .9], [.01, .95], [-.05, .86],
      [-.14, .82], [-.21, .7], [-.25, .52], [-.25, .3]];
    s.moveTo(pts[0][0], pts[0][1]);
    for (const [px, py] of pts.slice(1)) s.lineTo(px, py);
    s.closePath();
    const head = new THREE.ExtrudeGeometry(s, { depth: .18, bevelEnabled: true, bevelThickness: .035, bevelSize: .03, bevelSegments: 2, curveSegments: 4 });
    head.translate(0, 0, -.09);
    head.rotateY(-Math.PI / 2);
    const mane = place(new THREE.BoxGeometry(.06, .5, .1), { x: 0, y: .6, z: -.2, rx: -.25 });
    const eyes = [-1, 1].map(side => ({ geo: place(new THREE.SphereGeometry(.028, 8, 6), { x: side * .12, y: .72, z: .12 }) }));
    return merge([{ geo: base }, { geo: head }, { geo: mane }, ...eyes]);
  }
  if (type === 'B') {
    const hood = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12; hood.push([.16 * Math.sin(Math.PI * (.12 + t * .88)) * (1 - t * .35), .5 + t * .34]); }
    const g = lathe([...foot(.3), [.18, .18], [.12, .34], [.11, .42], [.19, .45], [.19, .48], [.12, .5], ...hood, [0, .84]]);
    /* the mitre is narrower front to back, so it reads as a bishop from above too */
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > .5) pos.setZ(i, pos.getZ(i) * .62);
    g.computeVertexNormals();
    const ball = place(new THREE.SphereGeometry(.05, 12, 8), { y: .88 });
    const band = place(new THREE.BoxGeometry(.34, .05, .06), { y: .62, z: 0 });
    return merge([{ geo: g }, { geo: ball }, { geo: band }]);
  }
  if (type === 'Q') {
    const g = lathe([...foot(.32), [.2, .18], [.13, .38], [.11, .56], [.2, .6], [.2, .63], [.12, .66], [.12, .72], [.2, .84], [.22, .88], [.16, .88], [.12, .86], [0, .86]]);
    const parts = [{ geo: g }, { geo: place(new THREE.SphereGeometry(.08, 14, 10), { y: .93 }) }];
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      parts.push({ geo: place(new THREE.ConeGeometry(.045, .16, 6), { x: Math.sin(a) * .2, y: .95, z: Math.cos(a) * .2, rx: Math.cos(a) * .35, rz: -Math.sin(a) * .35 }) });
    }
    return merge(parts);
  }
  /* king */
  const g = lathe([...foot(.33), [.21, .18], [.14, .4], [.12, .6], [.22, .64], [.22, .67], [.13, .7], [.13, .76], [.21, .86], [.21, .9], [.1, .93], [0, .93]]);
  return merge([{ geo: g },
    { geo: place(new THREE.BoxGeometry(.08, .3, .08), { y: 1.05 }) },
    { geo: place(new THREE.BoxGeometry(.28, .075, .08), { y: 1.1 }) },
    { geo: place(new THREE.BoxGeometry(.08, .075, .28), { y: .95 }) }]);
}

/* Weapons: the grip is at the origin, pointing up (+y). Vertex coloured. */
const STEEL = 0xc7ccd6, WOOD = 0x6e4526, GOLD = 0xd9a93f, DARK = 0x3a2a20;
function weaponGeometry(type) {
  const parts = [];
  const add = (geo, color, o) => parts.push({ geo: place(geo, o || {}), color });
  if (type === 'K' || type === 'R') {        /* sword */
    add(new THREE.CylinderGeometry(.022, .022, .12, 8), DARK, { y: .02 });
    add(new THREE.BoxGeometry(.16, .03, .04), GOLD, { y: .09 });
    add(new THREE.BoxGeometry(.045, .38, .014), STEEL, { y: .29 });
    add(new THREE.ConeGeometry(.032, .07, 4), STEEL, { y: .51, ry: Math.PI / 4, sz: .35 });
    add(new THREE.SphereGeometry(.03, 8, 6), GOLD, { y: -.05 });
  } else if (type === 'Q' || type === 'B') { /* staff with an orb */
    add(new THREE.CylinderGeometry(.018, .022, .7, 8), WOOD, { y: .2 });
    add(new THREE.SphereGeometry(type === 'Q' ? .055 : .04, 12, 8), GOLD, { y: .58 });
    if (type === 'B') add(new THREE.TorusGeometry(.06, .014, 6, 12, Math.PI), WOOD, { y: .6, x: .05, rz: Math.PI / 2 });
  } else if (type === 'N') {                 /* spear */
    add(new THREE.CylinderGeometry(.016, .016, .7, 8), WOOD, { y: .22 });
    add(new THREE.ConeGeometry(.04, .14, 6), STEEL, { y: .63 });
    add(new THREE.BoxGeometry(.09, .02, .02), STEEL, { y: .55 });
  } else {                                   /* pawn: a club */
    add(new THREE.CylinderGeometry(.045, .018, .3, 8), WOOD, { y: .12 });
    add(new THREE.SphereGeometry(.05, 8, 6), WOOD, { y: .27 });
  }
  return merge(parts);
}
/* where the hand is, on the piece's right (viewer's left when it faces +z it is -x; we use +x so it shows) */
const HAND = { P: [.2, .3, .08], R: [.27, .4, .06], N: [.27, .42, .05], B: [.23, .44, .06], Q: [.24, .5, .06], K: [.26, .52, .06] };
const REST = .22;

export class WizardBoard {
  constructor(host, handlers) {
    this.host = host;
    this.handlers = handlers || {};
    this.opts = {};
    this.state = null;
    this.meshes = new Map();       /* square -> piece group */
    this.fx = [];                  /* shards and sparks in the air */
    this.anim = null;
    this.flash = null;
    this.frames = [];
    this.tick = 0;
    this.disposed = false;
    this.cache = { body: {}, weapon: {}, mat: {} };
    this.disposables = [];

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const el = renderer.domElement;
    el.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
    el.setAttribute('aria-label', 'Chess board');
    host.innerHTML = '';
    host.appendChild(el);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x120c08);
    this.scene.fog = new THREE.Fog(0x120c08, 18, 38);
    this.camera = new THREE.PerspectiveCamera(32, 1, .5, 80);
    try { this.build(); }
    catch (e) { renderer.dispose(); renderer.forceContextLoss(); el.remove(); throw e; }

    this.onDown = e => this.pointer(e);
    el.addEventListener('pointerdown', this.onDown);
    this.onLost = e => { e.preventDefault(); this.stop(); if (this.handlers.lost) this.handlers.lost(); };
    el.addEventListener('webglcontextlost', this.onLost);
    this.onVisible = () => { if (!document.hidden) this.wake(); };
    document.addEventListener('visibilitychange', this.onVisible);
    this.resizer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { this.measure(); this.wake(); }) : null;
    if (this.resizer) this.resizer.observe(host);
    if (document.fonts && document.fonts.load) {
      document.fonts.load('400 60px "Lilita One"').then(() => { if (!this.disposed) { this.paintBase(); this.paintKey = ''; this.paint(); this.wake(); } }, () => {});
    }
    window.__wizardSquareXY = sq => this.squareXY(sq);
    window.__wizardInfo = () => ({ busy: !!(this.anim || this.fx.length), pieces: this.meshes.size, calls: this.renderer.info.render.calls, flash: !!this.flash });
  }

  /* ---------- the hall ---------- */
  keep(x) { this.disposables.push(x); return x; }
  build() {
    const scene = this.scene;
    /* board: one box, its top face carries the squares, frame, letters and highlights */
    this.base = canvas(PX, PX);
    this.paintBase();
    this.boardCanvas = canvas(PX, PX);
    this.boardTex = this.keep(texture(this.boardCanvas));
    this.boardTex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const woodTex = this.keep(texture(woodCanvas(3)));
    const side = this.keep(new THREE.MeshStandardMaterial({ map: woodTex, roughness: .7 }));
    const top = this.keep(new THREE.MeshStandardMaterial({ map: this.boardTex, roughness: .62, metalness: 0 }));
    const board = new THREE.Mesh(this.keep(new THREE.BoxGeometry(SIZE, THICK, SIZE)), [side, side, top, side, side, side]);
    board.position.y = -THICK / 2;
    board.receiveShadow = true;
    scene.add(board);
    const plinthMat = this.keep(new THREE.MeshStandardMaterial({ color: 0x2b170c, map: woodTex, roughness: .8 }));
    const plinth = new THREE.Mesh(this.keep(new THREE.BoxGeometry(SIZE + .5, .24, SIZE + .5)), plinthMat);
    plinth.position.y = -THICK - .12;
    scene.add(plinth);
    /* tap target */
    this.pickPlane = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(8, 8)), this.keep(new THREE.MeshBasicMaterial()));
    this.pickPlane.rotation.x = -Math.PI / 2;
    this.pickPlane.visible = false;
    scene.add(this.pickPlane);

    /* floor, walls, pillars */
    const floorTex = this.keep(texture(floorCanvas(), 9));
    const floor = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(60, 60)), this.keep(new THREE.MeshStandardMaterial({ map: floorTex, roughness: .95 })));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR;
    scene.add(floor);
    const wallTex = this.keep(texture(stoneCanvas(11, 256), 1));
    wallTex.repeat.set(6, 3);
    const stone = [];
    stone.push({ geo: place(new THREE.BoxGeometry(44, 16, 1), { y: 7, z: -13 }) });
    stone.push({ geo: place(new THREE.BoxGeometry(1, 16, 40), { x: -15, y: 7, z: 0 }) });
    stone.push({ geo: place(new THREE.BoxGeometry(1, 16, 40), { x: 15, y: 7, z: 0 }) });
    for (const [px, pz] of [[-8.5, -9.5], [8.5, -9.5], [-11, -2], [11, -2], [-11, 6], [11, 6]]) {
      stone.push({ geo: place(new THREE.CylinderGeometry(.75, .85, 16, 14), { x: px, y: 7, z: pz }) });
      stone.push({ geo: place(new THREE.BoxGeometry(2, .5, 2), { x: px, y: FLOOR + .25, z: pz }) });
    }
    const walls = new THREE.Mesh(this.keep(merge(stone)), this.keep(new THREE.MeshStandardMaterial({ color: 0x6b5d50, map: wallTex, roughness: .95 })));
    scene.add(walls);
    const windows = [];
    for (const wx of [-4.2, 0, 4.2]) windows.push({ geo: place(new THREE.PlaneGeometry(1.6, 4.2), { x: wx, y: 5.2, z: -12.45 }) });
    const glass = new THREE.Mesh(this.keep(merge(windows)), this.keep(new THREE.MeshBasicMaterial({ color: 0x1f3550, fog: false })));
    scene.add(glass);

    /* candles: wax merged into one mesh, a flame sprite each */
    const flameTex = this.keep(texture(glowCanvas(true)));
    const flameMat = this.keep(new THREE.SpriteMaterial({ map: flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    const wax = [];
    this.flames = [];
    const spots = [[-5.45, -5.3, 1.5], [5.45, -5.3, 1.1], [-5.45, 5.3, .9], [5.45, 5.3, 1.3]];
    for (const [cx, cz, h] of spots) {
      wax.push({ geo: place(new THREE.CylinderGeometry(.42, .5, .14, 14), { x: cx, y: FLOOR + .07, z: cz }), color: 0x8f6a2c });
      wax.push({ geo: place(new THREE.CylinderGeometry(.17, .19, h, 14), { x: cx, y: FLOOR + .14 + h / 2, z: cz }), color: 0xf3e6c8 });
      wax.push({ geo: place(new THREE.CylinderGeometry(.012, .012, .08, 4), { x: cx, y: FLOOR + .18 + h, z: cz }), color: 0x111111 });
      const f = new THREE.Sprite(flameMat);
      f.position.set(cx, FLOOR + .3 + h, cz);
      f.scale.set(.55, 1.1, 1);
      f.userData.base = f.position.y;
      scene.add(f);
      this.flames.push(f);
    }
    scene.add(new THREE.Mesh(this.keep(merge(wax)), this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, emissive: 0x3a2508 }))));

    /* light */
    this.hemi = new THREE.HemisphereLight(0xffd9a8, 0x24160c, 1.15);
    scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0x9fb4ff, 0);
    scene.add(this.ambient);
    const sun = new THREE.DirectionalLight(0xffe3bf, 2.1);
    sun.position.set(-4, 13, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -6.5, right: 6.5, top: 6.5, bottom: -6.5, near: 4, far: 30 });
    sun.shadow.bias = -.0008;
    sun.shadow.normalBias = .02;
    scene.add(sun);
    this.sun = sun;
    this.candles = [];
    for (const i of [0, 3]) {
      const [cx, cz, h] = spots[i];
      const l = new THREE.PointLight(0xff9a3c, 60, 22, 1.6);
      l.position.set(cx * .92, FLOOR + .5 + h, cz * .92);
      l.userData.base = 60;
      scene.add(l);
      this.candles.push(l);
    }

    /* shared things for pieces */
    const stoneTex = this.keep(texture(stoneCanvas(5, 256)));
    this.stoneTex = stoneTex;
    this.weaponMat = this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .45, metalness: .55 }));
    this.shardGeo = this.keep(new THREE.TetrahedronGeometry(.1));
    this.sparkTex = this.keep(texture(glowCanvas(false)));
  }

  material(team, colour) {
    const key = team + colour;
    if (!this.cache.mat[key]) {
      /* the side's colour in stone; White's pieces paler, Black's darker */
      const tint = new THREE.Color(team).lerp(new THREE.Color(0x8f8a84), .22);
      if (colour === 'w') tint.lerp(new THREE.Color(0xf4efe6), .3); else tint.lerp(new THREE.Color(0x221f1d), .5);
      this.cache.mat[key] = this.keep(new THREE.MeshStandardMaterial({ color: tint, map: this.stoneTex, bumpMap: this.stoneTex, bumpScale: 1.2, roughness: .85 }));
    }
    return this.cache.mat[key];
  }
  piece(p, team, turned) {
    const type = p.toUpperCase(), colour = p === type ? 'w' : 'b';
    const body = this.cache.body[type] || (this.cache.body[type] = this.keep(bodyGeometry(type)));
    const weapon = this.cache.weapon[type] || (this.cache.weapon[type] = this.keep(weaponGeometry(type)));
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(body, this.material(team, colour));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    const arm = new THREE.Group();
    arm.position.set(...HAND[type]);
    arm.rotation.x = REST;
    arm.rotation.z = -.12;
    arm.add(new THREE.Mesh(weapon, this.weaponMat));
    group.add(arm);
    /* knights look a little to the side so their profile shows */
    const rest = (turned ? Math.PI : 0) + (type === 'N' ? (colour === 'w' ? .85 : -.85) : 0);
    group.rotation.y = rest;
    Object.assign(group.userData, { rest, arm, body: mesh, type, height: HEIGHT[type] });
    return group;
  }

  /* ---------- drawing ---------- */
  view(sq) { return this.opts.flip ? 63 - sq : sq; }
  at(sq) { return worldOf(this.view(sq)); }
  codeOf(state, o, sq) {
    const p = state.b[sq];
    if (!p) return '';
    const colour = p === p.toUpperCase() ? 'w' : 'b';
    return p + o.team(colour) + !!(o.turned && o.turned(colour));
  }
  draw(state, o) {
    if (this.disposed) return;
    const first = !this.state, flipped = first || this.opts.flip !== o.flip;
    const key = Array.from({ length: 64 }, (_, sq) => this.codeOf(state, o, sq)).join(',') + o.flip;
    const same = key === this.drawnKey;
    /* a redraw of the same position (a tap, a clock) lets a running move finish */
    if (this.anim && !same) this.finish();
    this.opts = o;
    this.state = state;
    this.drawnKey = key;
    if (!same) {
      let skip = null;
      if (o.animate && !flipped) skip = this.start(o.animate, state);
      this.sync(state, skip);
    }
    const check = typeof o.check === 'number' ? o.check : -1;
    if (check >= 0 && check !== this.lastCheck && !first) this.lightning();
    this.lastCheck = check;
    this.measure();
    this.paint();
    this.wake();
  }
  /* put a mesh on every occupied square, matching the state exactly; squares in skip are being animated */
  sync(state, skip) {
    const o = this.opts;
    for (let sq = 0; sq < 64; sq++) {
      if (skip && skip.has(sq)) continue;
      const code = this.codeOf(state, o, sq);
      let g = this.meshes.get(sq);
      if (g && g.userData.code !== code) { this.scene.remove(g); this.meshes.delete(sq); g = null; }
      if (!code) continue;
      if (!g) {
        const colour = C_colour(state.b[sq]);
        g = this.piece(state.b[sq], o.team(colour), !!(o.turned && o.turned(colour)));
        g.userData.code = code;
        this.scene.add(g);
        this.meshes.set(sq, g);
      }
      g.position.copy(this.at(sq));
      g.rotation.y = g.userData.rest;
      g.userData.arm.rotation.x = REST;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /* ---------- the board picture ---------- */
  paintBase() {
    const x = this.base.getContext('2d'), r = rng(42);
    const B = BORDER * PPU, S = PPU;
    grain(x, 0, 0, PX, PX, '#4b2a17', '#160903', r, false);
    /* bevel lines of the frame */
    x.strokeStyle = 'rgba(232,201,138,.55)'; x.lineWidth = 6;
    x.strokeRect(B * .32, B * .32, PX - B * .64, PX - B * .64);
    x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = 10;
    x.strokeRect(B - 5, B - 5, 8 * S + 10, 8 * S + 10);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const dark = (row + col) % 2 === 1;
      grain(x, B + col * S, B + row * S, S, S, dark ? '#7b4a2a' : '#e3c493', dark ? '#3d1f0c' : '#a77a45', r, (row + col) % 4 < 2);
      x.fillStyle = 'rgba(0,0,0,.18)';
      x.fillRect(B + col * S, B + row * S + S - 2, S, 2);
      x.fillRect(B + col * S + S - 2, B + row * S, 2, S);
    }
    this.baseFlip = null;
  }
  letters(x) {
    const o = this.opts, B = BORDER * PPU, S = PPU;
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];
    if (o.flip) { files.reverse(); ranks.reverse(); }
    x.font = `400 ${Math.round(B * .5)}px "Lilita One", Georgia, serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#ecd29b';
    x.shadowColor = 'rgba(0,0,0,.7)'; x.shadowBlur = 6;
    const put = (text, cx, cy, turn) => { x.save(); x.translate(cx, cy); x.rotate(turn); x.fillText(text, 0, 0); x.restore(); };
    const both = this.table();      /* at one table the far side gets its own letters, turned to face it */
    for (let i = 0; i < 8; i++) {
      const c = B + i * S + S / 2;
      put(files[i], c, PX - B / 2, 0);
      put(ranks[i], B / 2, c, 0);
      if (both) { put(files[i], c, B / 2, Math.PI); put(ranks[i], PX - B / 2, c, Math.PI); }
    }
    x.shadowBlur = 0;
  }
  paint() {
    const o = this.opts, state = this.state;
    if (!state) return;
    const key = JSON.stringify([o.flip, this.table(), o.last, o.sel, o.targets, o.check, o.hint, o.targets && o.targets.map(t => !!state.b[t])]);
    if (key === this.paintKey) return;
    this.paintKey = key;
    const x = this.boardCanvas.getContext('2d'), B = BORDER * PPU, S = PPU;
    x.drawImage(this.base, 0, 0);
    this.letters(x);
    const box = sq => { const v = this.view(sq); return [B + v % 8 * S, B + Math.floor(v / 8) * S]; };
    const glow = (sq, inner, outer) => {
      const [x0, y0] = box(sq), g = x.createRadialGradient(x0 + S / 2, y0 + S / 2, S * .08, x0 + S / 2, y0 + S / 2, S * .72);
      g.addColorStop(0, inner); g.addColorStop(1, outer);
      x.fillStyle = g; x.fillRect(x0, y0, S, S);
    };
    if (o.last) for (const sq of o.last) { const [x0, y0] = box(sq); x.fillStyle = 'rgba(255,205,70,.38)'; x.fillRect(x0, y0, S, S); }
    for (const sq of o.hint || []) glow(sq, 'rgba(255,230,90,.95)', 'rgba(255,200,60,.35)');
    if (o.sel >= 0) glow(o.sel, 'rgba(255,214,110,.95)', 'rgba(255,140,40,.45)');
    if (o.check >= 0) glow(o.check, 'rgba(255,60,40,1)', 'rgba(180,0,0,.25)');
    for (const sq of o.targets || []) {
      const [x0, y0] = box(sq), cx = x0 + S / 2, cy = y0 + S / 2;
      if (state.b[sq]) {
        x.strokeStyle = 'rgba(255,190,80,.95)'; x.lineWidth = S * .07;
        x.beginPath(); x.arc(cx, cy, S * .42, 0, Math.PI * 2); x.stroke();
      } else {
        const g = x.createRadialGradient(cx, cy, 0, cx, cy, S * .17);
        g.addColorStop(0, 'rgba(255,225,140,.95)'); g.addColorStop(.7, 'rgba(255,170,60,.8)'); g.addColorStop(1, 'rgba(255,150,40,0)');
        x.fillStyle = g; x.beginPath(); x.arc(cx, cy, S * .17, 0, Math.PI * 2); x.fill();
      }
    }
    this.boardTex.needsUpdate = true;
  }

  /* ---------- camera ---------- */
  measure() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    const table = this.table();
    const key = w + 'x' + h + table;
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    this.renderer.setSize(w, h, false);
    const cam = this.camera;
    cam.aspect = w / h;
    if (table) {
      cam.fov = 46;
      cam.up.set(0, 0, -1);
      cam.position.set(0, 11, 0);
    } else {
      const tilt = 47 * Math.PI / 180, d = 14;
      cam.fov = 32;
      cam.up.set(0, 1, 0);
      cam.position.set(0, Math.cos(tilt) * d, Math.sin(tilt) * d);
    }
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    /* lens shift: scale and move the picture so the board and its frame fill the box exactly */
    const e = SIZE / 2, pts = [];
    for (const px of [-e, e]) for (const pz of [-e, e]) { pts.push([px, 0, pz]); if (!table && pz > 0) pts.push([px, -THICK, pz]); }
    for (const px of [-3.5, 3.5]) pts.push([px, 1.15, -3.5]);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [px, py, pz] of pts) {
      const v = new THREE.Vector3(px, py, pz).project(cam);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    const margin = table ? .01 : .02;
    const s = Math.min((2 - 2 * margin) / (x1 - x0), (2 - 2 * margin) / (y1 - y0));
    const m = cam.projectionMatrix.elements;
    m[0] *= s; m[5] *= s;
    m[8] = s * (x0 + x1) / 2; m[9] = s * (y0 + y1) / 2;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }
  table() { const o = this.opts; return o.table !== undefined ? !!o.table : !!(o.turned && o.turned('w') !== o.turned('b')); }

  /* ---------- taps ---------- */
  pick(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width) return -1;
    const ndc = new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    this.scene.updateMatrixWorld();
    ray.setFromCamera(ndc, this.camera);
    const bodies = [...this.meshes.values()].map(g => g.userData.body);
    const hit = ray.intersectObjects(bodies, false)[0];
    if (hit) for (const [sq, g] of this.meshes) if (g.userData.body === hit.object) return sq;
    const floor = ray.intersectObject(this.pickPlane, false)[0];
    if (!floor) return -1;
    const col = Math.floor(floor.point.x + 4), row = Math.floor(floor.point.z + 4);
    if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
    const v = row * 8 + col;
    return this.opts.flip ? 63 - v : v;
  }
  pointer(e) {
    if (!this.handlers.down) return;
    e.preventDefault();
    const sq = this.pick(e.clientX, e.clientY);
    if (sq >= 0) this.handlers.down(sq);
  }
  /* for tests: a point on screen that a tap turns into this square */
  squareXY(sq) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const c = this.at(sq);
    const g = this.meshes.get(sq), h = g ? g.userData.height : 0;
    const tries = [[0, .02, 0], [0, h * .5, 0], [0, h * .8, 0], [.25, .02, -.25], [-.25, .02, -.25], [0, .02, -.35], [.3, .02, .3], [-.3, .02, .3]];
    let first = null;
    for (const [dx, dy, dz] of tries) {
      const v = new THREE.Vector3(c.x + dx, dy, c.z + dz).project(this.camera);
      const p = { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
      if (!first) first = p;
      if (this.pick(p.x, p.y) === sq) return p;
    }
    return first;
  }

  /* ---------- moves, captures, lightning ---------- */
  start(a, state) {
    const mover = this.meshes.get(a.from);
    if (!mover) return null;
    const capSq = a.ep !== undefined ? a.ep : a.to;
    const victim = capSq !== a.from ? this.meshes.get(capSq) || null : null;
    if (victim) this.meshes.delete(capSq);
    this.meshes.delete(a.from);
    this.meshes.set(a.to, mover);
    const skip = new Set([a.to]);
    let rook = null;
    if (a.rook) {
      rook = this.meshes.get(a.rook[0]) || null;
      if (rook) { this.meshes.delete(a.rook[0]); this.meshes.set(a.rook[1], rook); skip.add(a.rook[1]); }
    }
    const from = mover.position.clone(), to = this.at(a.to), hop = mover.userData.type === 'N' ? .7 : .32;
    const vpos = victim ? victim.position.clone() : null;
    const dir = vpos ? vpos.clone().sub(from).setY(0) : null;
    const reach = dir ? vpos.clone().sub(dir.clone().normalize().multiplyScalar(Math.min(.62, dir.length() * .5))) : to;
    const faceYaw = dir ? Math.atan2(dir.x, dir.z) : mover.userData.rest;
    const rest = mover.userData.rest, arm = mover.userData.arm;
    const rFrom = rook ? rook.position.clone() : null, rTo = rook ? this.at(a.rook[1]) : null;
    const t0 = performance.now(), total = victim ? GLIDE + SWING + FINISH : GLIDE, speed = slow();
    let struck = false;
    const hopAt = (p, a0, b0, t, height) => { p.lerpVectors(a0, b0, ease(t)); p.y = Math.sin(Math.PI * t) * height; };
    this.anim = {
      step: now => {
        const t = (now - t0) / speed;
        const g = clamp01(t / GLIDE);
        hopAt(mover.position, from, reach, g, hop);
        if (rook) hopAt(rook.position, rFrom, rTo, g, .25);
        if (victim) {
          mover.rotation.y = angleLerp(rest, faceYaw, clamp01(g / .35));
          const u = clamp01((t - GLIDE) / SWING);
          if (t > GLIDE) {
            arm.rotation.x = u < .45 ? lerp(REST, -1.15, ease(u / .45)) : u < IMPACT ? lerp(-1.15, 1.45, Math.pow((u - .45) / (IMPACT - .45), 2)) : lerp(1.45, REST, ease((u - IMPACT) / (1 - IMPACT)));
          }
          if (!struck && u >= IMPACT) { struck = true; this.shatter(victim); }
          if (t > GLIDE + SWING) {
            const f = clamp01((t - GLIDE - SWING) / FINISH);
            hopAt(mover.position, reach, to, f, .12);
            mover.rotation.y = angleLerp(faceYaw, rest, ease(f));
          }
        }
        this.renderer.shadowMap.needsUpdate = true;
        return t >= total;
      },
      end: () => {
        if (victim && !struck) this.scene.remove(victim);
        mover.rotation.y = rest;
        arm.rotation.x = REST;
      }
    };
    return skip;
  }
  /* snap whatever is moving to where it belongs */
  finish() {
    if (this.anim) { this.anim.end(); this.anim = null; }
    for (const f of this.fx) f.dispose();
    this.fx = [];
    if (this.state) this.sync(this.state);
  }
  shatter(victim) {
    this.scene.remove(victim);
    const mat = victim.userData.body.material.clone();
    mat.transparent = true;
    mat.bumpMap = null;
    const n = 18, h = victim.userData.height, origin = victim.position.clone();
    const shards = new THREE.InstancedMesh(this.shardGeo, mat, n);
    const r = Math.random, parts = [];
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, out = 1.2 + r() * 2.2;
      parts.push({
        p: new THREE.Vector3(origin.x + Math.cos(a) * .12, .05 + r() * h, origin.z + Math.sin(a) * .12),
        v: new THREE.Vector3(Math.cos(a) * out, 1.5 + r() * 3, Math.sin(a) * out),
        q: new THREE.Quaternion(), w: new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(), spin: 6 + r() * 12, s: .55 + r() * .9
      });
    }
    shards.castShadow = false;
    this.scene.add(shards);
    const m = 60, sp = new Float32Array(m * 3), sv = [];
    for (let i = 0; i < m; i++) {
      sp.set([origin.x, .15 + r() * h * .8, origin.z], i * 3);
      const a = r() * Math.PI * 2, out = 1 + r() * 3.5;
      sv.push([Math.cos(a) * out, 1 + r() * 4, Math.sin(a) * out]);
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const sparkMat = new THREE.PointsMaterial({ size: .28, map: this.sparkTex, color: 0xffc46b, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    this.scene.add(sparks);
    const speed = slow(), t0 = performance.now(), m4 = new THREE.Matrix4(), dq = new THREE.Quaternion(), scale = new THREE.Vector3();
    let last = t0;
    const fx = {
      step: now => {
        const t = (now - t0) / speed, dt = Math.min(.05, (now - last) / 1000) / speed;
        last = now;
        const fade = 1 - clamp01((t - SHARDS * .55) / (SHARDS * .45));
        for (let i = 0; i < n; i++) {
          const s = parts[i];
          s.v.y -= 9.8 * dt;
          s.p.addScaledVector(s.v, dt);
          if (s.p.y < .04) { s.p.y = .04; s.v.y *= -.3; s.v.x *= .6; s.v.z *= .6; }
          s.q.multiply(dq.setFromAxisAngle(s.w, s.spin * dt));
          m4.compose(s.p, s.q, scale.setScalar(s.s));
          shards.setMatrixAt(i, m4);
        }
        shards.instanceMatrix.needsUpdate = true;
        mat.opacity = fade;
        for (let i = 0; i < m; i++) {
          sv[i][1] -= 6 * dt;
          sp[i * 3] += sv[i][0] * dt; sp[i * 3 + 1] += sv[i][1] * dt; sp[i * 3 + 2] += sv[i][2] * dt;
        }
        sparkGeo.attributes.position.needsUpdate = true;
        sparkMat.opacity = 1 - clamp01(t / (SHARDS * .7));
        return t >= SHARDS;
      },
      dispose: () => {
        this.scene.remove(shards); this.scene.remove(sparks);
        shards.dispose(); mat.dispose(); sparkGeo.dispose(); sparkMat.dispose();
      }
    };
    fx.step(t0);
    this.fx.push(fx);
  }
  lightning() {
    this.flash = performance.now();
    if (this.handlers.thunder) this.handlers.thunder();
  }

  /* ---------- the frame loop ---------- */
  wake() {
    this.dirty = true;
    if (this.disposed || this.raf) return;
    this.raf = requestAnimationFrame(now => this.frame(now));
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  frame(now) {
    this.raf = 0;
    if (this.disposed || document.hidden || !this.host.isConnected || !this.host.getClientRects().length) return;
    const busy = !!(this.anim || this.fx.length || (this.flash && now - this.flash < 700));
    const calm = !busy && still();
    if (calm && !this.dirty) return;             /* sleeps until the next change */
    this.raf = requestAnimationFrame(n => this.frame(n));
    this.tick++;
    if (!busy && !calm && this.tick % 2) return; /* nothing moving but candles: 30 frames a second */
    this.dirty = false;
    if (this.anim && this.anim.step(now)) { this.anim = null; this.sync(this.state); }
    this.fx = this.fx.filter(f => { if (f.step(now)) { f.dispose(); return false; } return true; });
    /* candles */
    const s = now / 1000;
    this.candles.forEach((l, i) => {
      const n = Math.sin(s * 7.3 + i * 2) * .5 + Math.sin(s * 13.1 + i) * .3 + Math.sin(s * 23.7 + i * 5) * .2;
      l.intensity = l.userData.base * (.86 + .12 * n);
    });
    this.flames.forEach((f, i) => {
      const n = Math.sin(s * 9 + i * 1.7) * .5 + Math.sin(s * 17 + i) * .5;
      f.scale.set(.55 + .04 * n, 1.1 + .1 * n, 1);
      f.position.y = f.userData.base + .02 * n;
    });
    /* lightning: two quick strikes */
    let bolt = 0;
    if (this.flash) {
      const t = now - this.flash;
      bolt = Math.max(0, 1 - Math.abs(t - 40) / 90) + .7 * Math.max(0, 1 - Math.abs(t - 260) / 110);
      if (t > 700) this.flash = null;
    }
    this.ambient.intensity = bolt * 3.2;
    this.hemi.intensity = 1.15 + bolt * 1.5;
    this.sun.intensity = 2.1 + bolt * 2.5;
    /* the chosen piece floats a little */
    const sel = this.opts.sel;
    if (!this.anim) {
      for (const [sq, g] of this.meshes) {
        const lift = sq === sel ? (calm ? .07 : .07 + Math.sin(s * 4) * .025) : 0;
        if (Math.abs(g.position.y - lift) > .001) { g.position.y = lift; this.renderer.shadowMap.needsUpdate = true; }
      }
    }
    this.renderer.render(this.scene, this.camera);
    this.frames.push(now);
    while (this.frames.length && now - this.frames[0] > 1000) this.frames.shift();
    window.__wizardFps = this.frames.length;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.anim = null;
    for (const f of this.fx) f.dispose();
    this.fx = [];
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('webglcontextlost', this.onLost);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.resizer) this.resizer.disconnect();
    for (const x of this.disposables) x.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
    delete window.__wizardSquareXY;
    delete window.__wizardInfo;
  }
}
const C_colour = p => (p === p.toUpperCase() ? 'w' : 'b');
