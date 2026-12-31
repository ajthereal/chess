/* The Wizard board: giant living stone pieces on a marble board, in a vast dark torch-lit chamber.
   Same interface as Board in index.html: new WizardBoard(host, handlers), draw(state, o), dispose().
   Squares are 0..63 with 0 = a8. view(sq) = flip ? 63 - sq : sq, and view index 0 is the top left from the viewer.
   World: the board top is y = 0, one square is one unit, the viewer sits on the +z side. */
import * as THREE from './three.min.js';

const BORDER = 0.55, THICK = 0.36, SIZE = 8 + 2 * BORDER;
const PX = 2048, PPU = PX / SIZE;                 /* board texture pixels per unit */
const SWING = 420, IMPACT = 0.68, FINISH = 300;   /* capture: raise, slam, step in */
const CRACK = 130, RUBBLE = 2100, DUST = 900, SHAKE = 250;
const STEP1 = .2, STEP2 = .22, FLOOR = -THICK - STEP1 - STEP2;
/* tests can slow the animations down to look at them: window.__wizardSlow = 10 */
const slow = () => (typeof window.__wizardSlow === 'number' && window.__wizardSlow > 0 ? window.__wizardSlow : 1);
/* with reduced motion (or window.__wizardStill in tests) the torches hold still and nothing is drawn between changes */
const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const still = () => window.__wizardStill === true || !!(reduced && reduced.matches);

const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const clamp01 = t => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;
const angleLerp = (a, b, t) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const worldOf = v => new THREE.Vector3(v % 8 - 3.5, 0, Math.floor(v / 8) - 3.5);
/* a small seeded random, so the stone looks the same every time */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texture(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}

/* ---------- procedural pictures ---------- */
/* marble-like stone: a base colour, soft clouds, fine speckle and wandering veins */
function stone(x, x0, y0, w, h, o, r) {
  x.save();
  x.beginPath(); x.rect(x0, y0, w, h); x.clip();
  x.fillStyle = o.base; x.fillRect(x0, y0, w, h);
  const big = Math.max(w, h);
  for (let i = 0; i < (o.clouds || 10); i++) {
    const gx = x0 + r() * w, gy = y0 + r() * h, rad = big * (.15 + r() * .4);
    const g = x.createRadialGradient(gx, gy, 0, gx, gy, rad);
    g.addColorStop(0, r() < .5 ? o.cloudA : o.cloudB); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(x0, y0, w, h);
  }
  const dots = w * h / (o.speckle || 40);
  for (let i = 0; i < dots; i++) {
    x.fillStyle = r() < .5 ? o.dotA : o.dotB;
    x.globalAlpha = .2 + r() * .5;
    x.fillRect(x0 + r() * w, y0 + r() * h, 1 + r() * 1.6, 1 + r() * 1.6);
  }
  x.globalAlpha = 1;
  x.lineCap = 'round';
  for (let i = 0; i < (o.veins || 0); i++) {
    let px = x0 + r() * w, py = y0 + r() * h, a = r() * Math.PI * 2;
    const steps = 18 + r() * 20 | 0, len = big * .05;
    x.strokeStyle = o.vein; x.globalAlpha = .25 + r() * .45; x.lineWidth = .6 + r() * (o.veinWidth || 1.6);
    x.beginPath(); x.moveTo(px, py);
    for (let k = 0; k < steps; k++) { a += (r() - .5) * .9; px += Math.cos(a) * len; py += Math.sin(a) * len; x.lineTo(px, py); }
    x.stroke();
  }
  x.globalAlpha = 1;
  x.restore();
}
const MARBLE = { base: '#c2beb6', cloudA: 'rgba(225,222,216,.28)', cloudB: 'rgba(160,156,150,.18)', clouds: 6, dotA: 'rgba(140,136,130,1)', dotB: 'rgba(235,233,228,1)', vein: 'rgba(120,116,110,1)', veins: 3, veinWidth: 1.2, speckle: 70 };
const SLATE = { base: '#343a42', cloudA: 'rgba(66,74,84,.3)', cloudB: 'rgba(22,26,32,.3)', clouds: 6, dotA: 'rgba(15,18,22,1)', dotB: 'rgba(95,104,114,1)', vein: 'rgba(110,120,130,1)', veins: 1, veinWidth: .8, speckle: 50 };
const FRAME = { base: '#26221e', cloudA: 'rgba(60,52,44,.5)', cloudB: 'rgba(10,8,6,.6)', dotA: 'rgba(8,6,5,1)', dotB: 'rgba(80,72,62,1)', vein: 'rgba(90,80,68,1)', veins: 30, veinWidth: 1, speckle: 30 };
function pieceStone(white, size) {
  const c = canvas(size, size), x = c.getContext('2d');
  /* grey levels: the material colour carries the hue, this only adds veins and depth */
  stone(x, 0, 0, size, size, white
    ? { base: '#f2f0ec', cloudA: 'rgba(255,255,255,.7)', cloudB: 'rgba(214,208,198,.6)', dotA: 'rgba(200,195,188,1)', dotB: 'rgba(255,255,255,1)', vein: 'rgba(160,152,142,1)', veins: 7, veinWidth: 1.2, speckle: 90 }
    : { base: '#9a9a9e', cloudA: 'rgba(150,150,156,.5)', cloudB: 'rgba(60,60,64,.6)', dotA: 'rgba(40,40,44,1)', dotB: 'rgba(190,190,196,1)', vein: 'rgba(200,200,206,1)', veins: 4, veinWidth: .8, speckle: 18 }, rng(white ? 5 : 9));
  return c;
}
function floorCanvas() {
  const c = canvas(512, 512), x = c.getContext('2d'), r = rng(7);
  x.fillStyle = '#0d0c0b'; x.fillRect(0, 0, 512, 512);
  const n = 2, s = 512 / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 34 + r() * 14 | 0;
    stone(x, i * s + 4, j * s + 4, s - 8, s - 8, { base: `rgb(${v},${v - 3},${v - 6})`, cloudA: 'rgba(70,62,54,.35)', cloudB: 'rgba(0,0,0,.4)', dotA: 'rgba(10,9,8,1)', dotB: 'rgba(80,74,66,1)', vein: 'rgba(12,10,9,1)', veins: 3, speckle: 30 }, r);
  }
  return c;
}
function wallCanvas() {
  const c = canvas(256, 256), x = c.getContext('2d'), r = rng(11);
  x.fillStyle = '#141210'; x.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) for (let col = -1; col < 2; col++) {
    const w = 128, h = 64, ox = col * w + (row % 2 ? 64 : 0), v = 40 + r() * 18 | 0;
    stone(x, ox + 3, row * h + 3, w - 6, h - 6, { base: `rgb(${v},${v - 4},${v - 8})`, cloudA: 'rgba(90,80,70,.3)', cloudB: 'rgba(0,0,0,.35)', dotA: 'rgba(10,9,8,1)', dotB: 'rgba(90,84,76,1)', vein: 'rgba(0,0,0,1)', veins: 0, speckle: 25 }, r);
  }
  return c;
}
function glowCanvas(kind) {
  const c = canvas(64, kind === 'flame' ? 128 : 64), x = c.getContext('2d');
  if (kind === 'flame') {
    let g = x.createRadialGradient(32, 84, 0, 32, 84, 32);
    g.addColorStop(0, 'rgba(255,150,50,.6)'); g.addColorStop(1, 'rgba(255,90,20,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 128);
    for (const [dx, sy, sz] of [[0, 2.8, 12], [-6, 2, 7], [6, 2.2, 7]]) {
      x.save(); x.translate(32 + dx, 86); x.scale(1, sy);
      g = x.createRadialGradient(0, 0, 0, 0, 0, sz);
      g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(.4, 'rgba(255,190,80,.95)'); g.addColorStop(1, 'rgba(255,90,10,0)');
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, sz, 0, Math.PI * 2); x.fill();
      x.restore();
    }
  } else if (kind === 'smoke') {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  } else if (kind === 'soft') {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  } else {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.3, 'rgba(255,220,150,.8)'); g.addColorStop(1, 'rgba(255,140,40,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  }
  return c;
}
/* glowing cracks, used as the light map of a piece in the instant before it breaks */
function crackCanvas() {
  const c = canvas(256, 256), x = c.getContext('2d'), r = rng(23);
  x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256);
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (let i = 0; i < 9; i++) {
    let px = r() * 256, py = 256;
    x.beginPath(); x.moveTo(px, py);
    while (py > 0) { px += (r() - .5) * 40; py -= 10 + r() * 22; x.lineTo(px, py); }
    x.strokeStyle = 'rgba(255,170,70,.9)'; x.lineWidth = 6; x.stroke();
    x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke();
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
/* Join geometries into one, so each piece is a single draw call. color: optional per part; alpha: optional per part. */
function merge(parts) {
  const pos = [], nor = [], uv = [], col = [];
  const anyColour = parts.some(p => p.color !== undefined), anyAlpha = parts.some(p => p.alpha !== undefined);
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    const c = part.color !== undefined ? new THREE.Color(part.color) : new THREE.Color(1, 1, 1);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      if (u) uv.push(u.getX(i), u.getY(i)); else uv.push(0, 0);
      if (anyColour || anyAlpha) {
        col.push(c.r, c.g, c.b);
        if (anyAlpha) col.push(typeof part.alpha === 'function' ? part.alpha(p.getX(i), p.getY(i), p.getZ(i)) : part.alpha === undefined ? 1 : part.alpha);
      }
    }
    if (g !== part.geo) g.dispose();
    part.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (anyColour || anyAlpha) out.setAttribute('color', new THREE.Float32BufferAttribute(col, anyAlpha ? 4 : 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}
/* A turned profile: pairs [radius, height], bottom to top. */
const v2 = pairs => pairs.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y));
function lathe(pairs, segments, phiStart, phiLength) {
  return new THREE.LatheGeometry(v2(pairs), segments || 32, phiStart || 0, phiLength === undefined ? Math.PI * 2 : phiLength);
}
/* a stepped plinth every piece stands on */
const foot = r => [[0, 0], [r, 0], [r, .07], [r * .96, .095], [r * .9, .11], [r * .9, .14], [r * .8, .17]];

/* Piece bodies: front is +z. Tall statues, about four fifths of a square wide at the foot. */
const HEIGHT = { P: .92, R: 1.02, N: 1.16, B: 1.24, Q: 1.36, K: 1.52 };
function bodyGeometry(type) {
  if (type === 'P') {
    /* a small soldier in a round helmet with a crest, shield on the arm */
    const g = lathe([...foot(.35), [.22, .2], [.16, .32], [.15, .42], [.21, .5], [.22, .54], [.17, .58], [.1, .61],
      [.12, .63], [.17, .66], [.215, .69], [.215, .715], [.16, .73], [.15, .79], [.12, .85], [.07, .885], [0, .895]]);
    const crest = place(new THREE.BoxGeometry(.05, .09, .24), { y: .9 });
    const shield = place(new THREE.CylinderGeometry(.17, .17, .045, 20), { x: -.26, y: .42, z: .05, rz: Math.PI / 2, ry: .3 });
    const boss = place(new THREE.SphereGeometry(.05, 12, 8), { x: -.29, y: .42, z: .06 });
    return merge([{ geo: g }, { geo: crest }, { geo: shield }, { geo: boss }]);
  }
  if (type === 'R') {
    /* a squat tower with five battlements */
    const g = lathe([...foot(.39), [.3, .2], [.28, .28], [.27, .68], [.31, .74], [.33, .78], [.33, .88], [.25, .88], [.25, .82], [0, .82]]);
    const parts = [{ geo: g }];
    for (const y of [.42, .58]) parts.push({ geo: place(new THREE.TorusGeometry(.275, .016, 6, 32), { y, rx: Math.PI / 2 }) });
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2 + Math.PI / 5;
      parts.push({ geo: place(new THREE.BoxGeometry(.15, .15, .1), { x: Math.sin(a) * .28, y: .955, z: Math.cos(a) * .28, ry: a }) });
    }
    return merge(parts);
  }
  if (type === 'N') {
    const base = lathe([...foot(.38), [.27, .2], [.25, .25], [0, .25]]);
    /* the horse head in profile, facing +x before it is turned to face +z */
    const pts = [[-.24, .22], [.2, .22], [.18, .38], [.08, .52], [.2, .58], [.33, .64], [.42, .7], [.41, .8], [.31, .84], [.18, .9], [.1, 1.0],
      [.12, 1.12], [.04, 1.04], [-.02, 1.13], [-.08, 1.02], [-.18, .96], [-.27, .82], [-.31, .62], [-.3, .4]];
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (const [px, py] of pts.slice(1)) s.lineTo(px, py);
    s.closePath();
    const head = new THREE.ExtrudeGeometry(s, { depth: .2, bevelEnabled: true, bevelThickness: .045, bevelSize: .035, bevelSegments: 2, curveSegments: 4 });
    head.translate(0, 0, -.1);
    head.rotateY(-Math.PI / 2);
    const mane = place(new THREE.BoxGeometry(.09, .6, .1), { x: 0, y: .72, z: -.27, rx: -.18 });
    const eyes = [-1, 1].map(side => ({ geo: place(new THREE.SphereGeometry(.035, 8, 6), { x: side * .15, y: .84, z: .14 }) }));
    return merge([{ geo: base }, { geo: head }, { geo: mane }, ...eyes]);
  }
  if (type === 'B') {
    /* a tall mitre split by a deep notch */
    const g = lathe([...foot(.37), [.23, .2], [.15, .44], [.13, .6], [.23, .64], [.23, .69], [.14, .72], [0, .72]]);
    const mitre = [];
    for (let i = 0; i <= 14; i++) { const t = i / 14; mitre.push([.2 * Math.sin(Math.PI * (.08 + t * .92)) * (1 - t * .25) + .001, .71 + t * .5]); }
    mitre[0][0] = .15;
    const parts = [{ geo: g }];
    for (const side of [-1, 1]) {
      /* half a mitre, its open face closed by a flat cap, leaned outwards to open the notch */
      const half = lathe(mitre, 20, side > 0 ? 0 : Math.PI, Math.PI);
      const shape = new THREE.Shape();
      shape.moveTo(0, mitre[0][1]);
      for (const [r, y] of mitre) shape.lineTo(r, y);
      for (const [r, y] of [...mitre].reverse()) shape.lineTo(-r, y);
      const cap = new THREE.ShapeGeometry(shape);
      cap.rotateY(side > 0 ? -Math.PI / 2 : Math.PI / 2);
      for (const geo of [half, cap]) {
        geo.translate(0, -.71, 0); geo.rotateZ(-side * .2); geo.translate(side * .012, .71, 0);
        parts.push({ geo });
      }
    }
    parts.push({ geo: place(new THREE.TorusGeometry(.17, .022, 6, 28), { y: .74, rx: Math.PI / 2 }) });
    return merge(parts);
  }
  if (type === 'Q') {
    const g = lathe([...foot(.38), [.24, .2], [.16, .46], [.13, .72], [.23, .77], [.23, .81], [.14, .85], [.14, .92], [.25, 1.08], [.27, 1.12], [.2, 1.12], [.15, 1.08], [0, 1.08]]);
    const parts = [{ geo: g }, { geo: place(new THREE.SphereGeometry(.095, 16, 12), { y: 1.2 }) }];
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2, x = Math.sin(a), z = Math.cos(a);
      parts.push({ geo: place(new THREE.ConeGeometry(.055, .22, 6), { x: x * .235, y: 1.2, z: z * .235, rx: z * .3, rz: -x * .3 }) });
      parts.push({ geo: place(new THREE.SphereGeometry(.035, 8, 6), { x: x * .27, y: 1.31, z: z * .27 }) });
    }
    return merge(parts);
  }
  /* king: a crowned figure with a tall cross on top, the cross seen from the front and from above */
  const g = lathe([...foot(.39), [.25, .2], [.17, .46], [.14, .78], [.25, .83], [.25, .87], [.15, .91], [.15, .97], [.25, 1.12], [.25, 1.17], [.13, 1.2], [0, 1.2]]);
  return merge([{ geo: g },
    { geo: place(new THREE.BoxGeometry(.1, .34, .1), { y: 1.35 }) },
    { geo: place(new THREE.BoxGeometry(.3, .09, .1), { y: 1.4 }) },
    { geo: place(new THREE.BoxGeometry(.1, .09, .3), { y: 1.4 }) }]);
}

/* Weapons: the grip is at the origin, pointing up (+y). Vertex coloured, metal. */
const STEEL = 0xe4e9f2, WOOD = 0x6a4224, GOLD = 0xf0bd4c, DARK = 0x2a2320;
function weaponGeometry(type) {
  const parts = [];
  const add = (geo, color, o) => parts.push({ geo: place(geo, o || {}), color });
  if (type === 'K') {                        /* a broad sword */
    add(new THREE.CylinderGeometry(.03, .03, .16, 8), DARK, { y: .02 });
    add(new THREE.BoxGeometry(.24, .045, .06), GOLD, { y: .12 });
    add(new THREE.BoxGeometry(.075, .52, .02), STEEL, { y: .4 });
    add(new THREE.ConeGeometry(.053, .11, 4), STEEL, { y: .71, ry: Math.PI / 4, sz: .3 });
    add(new THREE.SphereGeometry(.045, 10, 8), GOLD, { y: -.07 });
  } else if (type === 'R') {                 /* a war hammer */
    add(new THREE.CylinderGeometry(.026, .03, .74, 8), WOOD, { y: .25 });
    add(new THREE.BoxGeometry(.24, .12, .12), STEEL, { y: .62 });
    add(new THREE.BoxGeometry(.05, .16, .16), GOLD, { y: .62 });
    add(new THREE.ConeGeometry(.04, .1, 4), STEEL, { y: .73 });
  } else if (type === 'Q' || type === 'B') { /* a staff with a golden orb */
    add(new THREE.CylinderGeometry(.024, .03, .9, 8), WOOD, { y: .25 });
    add(new THREE.SphereGeometry(type === 'Q' ? .085 : .065, 14, 10), GOLD, { y: .76 });
    add(new THREE.TorusGeometry(.09, .016, 6, 16), GOLD, { y: .76, rx: Math.PI / 2 });
  } else if (type === 'N') {                 /* a lance */
    add(new THREE.CylinderGeometry(.022, .022, .95, 8), WOOD, { y: .3 });
    add(new THREE.ConeGeometry(.06, .22, 6), STEEL, { y: .88 });
    add(new THREE.ConeGeometry(.07, .1, 10), GOLD, { y: .72, rx: Math.PI });
  } else {                                   /* pawn: a spiked mace */
    add(new THREE.CylinderGeometry(.025, .025, .34, 8), WOOD, { y: .13 });
    add(new THREE.SphereGeometry(.075, 10, 8), STEEL, { y: .34 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      add(new THREE.ConeGeometry(.025, .07, 5), STEEL, { x: Math.sin(a) * .08, y: .34, z: Math.cos(a) * .08, rx: Math.cos(a) * Math.PI / 2, rz: -Math.sin(a) * Math.PI / 2 });
    }
    add(new THREE.ConeGeometry(.025, .07, 5), STEEL, { y: .43 });
  }
  return merge(parts);
}
/* where the hand is, on the piece's right (+x so it shows) */
const HAND = { P: [.27, .44, .08], R: [.34, .5, .06], N: [.31, .5, .05], B: [.28, .56, .06], Q: [.29, .62, .06], K: [.31, .66, .06] };
const REST = .22;
/* the glowing ring in the side's colour around each foot: a thin bright band and a soft halo on the board */
function ringGeometry() {
  const band = place(new THREE.TorusGeometry(.4, .024, 8, 48), { y: .03, rx: Math.PI / 2 });
  const halo = place(new THREE.RingGeometry(.39, .52, 48, 1), { y: .006, rx: -Math.PI / 2 });
  return merge([{ geo: band, alpha: 1 }, { geo: halo, alpha: (x, y, z) => (Math.hypot(x, z) < .45 ? .4 : 0) }]);
}

export class WizardBoard {
  constructor(host, handlers) {
    this.host = host;
    this.handlers = handlers || {};
    this.opts = {};
    this.state = null;
    this.meshes = new Map();       /* square -> piece group */
    this.fx = [];                  /* rubble, dust and sparks */
    this.anim = null;
    this.flash = null;
    this.shake = null;
    this.frames = [];
    this.tick = 0;
    this.disposed = false;
    this.cache = { body: {}, weapon: {}, mat: {}, ring: {} };
    this.disposables = [];

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const el = renderer.domElement;
    el.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
    el.setAttribute('aria-label', 'Chess board');
    host.innerHTML = '';
    host.appendChild(el);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060608);
    this.scene.fog = new THREE.Fog(0x060608, 24, 50);
    this.camera = new THREE.PerspectiveCamera(30, 1, .5, 90);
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
      document.fonts.load('400 60px "Lilita One"').then(() => { if (!this.disposed) { this.paintKey = ''; this.paint(); this.wake(); } }, () => {});
    }
    window.__wizardSquareXY = sq => this.squareXY(sq);
    window.__wizardInfo = () => ({ busy: !!(this.anim || this.fx.length), pieces: this.meshes.size, calls: this.renderer.info.render.calls, flash: !!this.flash });
  }

  /* ---------- the chamber ---------- */
  keep(x) { this.disposables.push(x); return x; }
  build() {
    const scene = this.scene;
    this.envMap = this.environment();
    /* board: one box, its top face carries the squares, frame, letters and highlights */
    this.base = canvas(PX, PX);
    this.paintBase();
    this.boardCanvas = canvas(PX, PX);
    this.boardTex = this.keep(texture(this.boardCanvas));
    this.boardTex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const darkStoneTex = this.keep(texture(wallCanvas(), 2));
    const side = this.keep(new THREE.MeshStandardMaterial({ color: 0x8a8076, map: darkStoneTex, roughness: .8 }));
    const top = this.keep(new THREE.MeshStandardMaterial({ map: this.boardTex, roughness: .42, metalness: 0, envMap: this.envMap, envMapIntensity: .35 }));
    const board = new THREE.Mesh(this.keep(new THREE.BoxGeometry(SIZE, THICK, SIZE)), [side, side, top, side, side, side]);
    board.position.y = -THICK / 2;
    board.receiveShadow = true;
    scene.add(board);
    /* a two-step dais */
    const dais = new THREE.Mesh(this.keep(merge([
      { geo: place(new THREE.BoxGeometry(SIZE + .8, STEP1, SIZE + .8), { y: -THICK - STEP1 / 2 }) },
      { geo: place(new THREE.BoxGeometry(SIZE + 2, STEP2, SIZE + 2), { y: -THICK - STEP1 - STEP2 / 2 }) }])),
    this.keep(new THREE.MeshStandardMaterial({ color: 0x6d655c, map: darkStoneTex, roughness: .85 })));
    dais.receiveShadow = true;
    scene.add(dais);
    /* tap target */
    this.pickPlane = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(8, 8)), this.keep(new THREE.MeshBasicMaterial()));
    this.pickPlane.rotation.x = -Math.PI / 2;
    this.pickPlane.visible = false;
    scene.add(this.pickPlane);

    /* floor of great flagstones, and a ring of tall pillars and arches far off in the dark */
    const floorTex = this.keep(texture(floorCanvas(), 14));
    const floor = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(70, 70)), this.keep(new THREE.MeshStandardMaterial({ map: floorTex, roughness: .9 })));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR;
    floor.receiveShadow = true;
    scene.add(floor);
    const wallTex = this.keep(texture(wallCanvas(), 1));
    wallTex.repeat.set(10, 5);
    const hall = [];
    hall.push({ geo: place(new THREE.BoxGeometry(60, 30, 1), { y: 14, z: -20 }) });
    hall.push({ geo: place(new THREE.BoxGeometry(1, 30, 50), { x: -19, y: 14 }) });
    hall.push({ geo: place(new THREE.BoxGeometry(1, 30, 50), { x: 19, y: 14 }) });
    const pillar = (px, pz) => {
      hall.push({ geo: place(new THREE.CylinderGeometry(.85, .95, 24, 16), { x: px, y: FLOOR + 12, z: pz }) });
      hall.push({ geo: place(new THREE.BoxGeometry(2.3, .6, 2.3), { x: px, y: FLOOR + .3, z: pz }) });
    };
    const ring = [[-7.5, -7.5], [7.5, -7.5], [-7.5, 0], [7.5, 0], [-7.5, 7.5], [7.5, 7.5], [0, -7.5]];
    for (const [px, pz] of ring) pillar(px, pz);
    for (const wx of [-12, -4, 4, 12]) {
      /* arches along the back wall */
      hall.push({ geo: place(new THREE.BoxGeometry(1.4, 9, 1.6), { x: wx - 4, y: FLOOR + 4.5, z: -19 }) });
      hall.push({ geo: place(new THREE.TorusGeometry(3.3, .6, 6, 16, Math.PI), { x: wx, y: FLOOR + 9, z: -19 }) });
    }
    const walls = new THREE.Mesh(this.keep(merge(hall)), this.keep(new THREE.MeshStandardMaterial({ color: 0x8c8278, map: wallTex, roughness: .95 })));
    scene.add(walls);
    /* the openings of the arches: deep blue night beyond */
    const night = [];
    for (const wx of [-12, -4, 4, 12]) night.push({ geo: place(new THREE.PlaneGeometry(5.4, 9), { x: wx, y: FLOOR + 4.5, z: -19.4 }) });
    scene.add(new THREE.Mesh(this.keep(merge(night)), this.keep(new THREE.MeshBasicMaterial({ color: 0x0c1626, fog: false }))));

    /* braziers: iron bowls of fire on stone pedestals at the corners of the dais */
    const flameTex = this.keep(texture(glowCanvas('flame')));
    const flameMat = this.keep(new THREE.SpriteMaterial({ map: flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    const iron = [];
    this.flames = [];
    const c = SIZE / 2 + .55;
    this.spots = [[-c, -c], [c, -c], [-c, c], [c, c]];
    for (const [bx, bz] of this.spots) {
      iron.push({ geo: place(new THREE.CylinderGeometry(.22, .3, 1.1, 10), { x: bx, y: FLOOR + .55, z: bz }), color: 0x5a524a });
      iron.push({ geo: place(lathe([[0, 0], [.12, 0], [.42, .22], [.5, .34], [.44, .36], [0, .3]], 14), { x: bx, y: FLOOR + 1.1, z: bz }), color: 0x2a2624 });
      iron.push({ geo: place(new THREE.SphereGeometry(.34, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), { x: bx, y: FLOOR + 1.3, z: bz, sy: .35 }), color: 0xff7a20 });
      for (const k of [0, 1]) {
        const f = new THREE.Sprite(flameMat);
        f.position.set(bx + (k ? .1 : -.08), FLOOR + 1.75 + k * .1, bz);
        f.scale.set(k ? .7 : .9, k ? 1.4 : 1.7, 1);
        Object.assign(f.userData, { y: f.position.y, w: f.scale.x, h: f.scale.y });
        scene.add(f);
        this.flames.push(f);
      }
    }
    scene.add(new THREE.Mesh(this.keep(merge(iron)), this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .4, emissive: 0x200800 }))));

    /* light: a cool soft light from high above, warm fire from two braziers, very little else */
    this.hemi = new THREE.HemisphereLight(0xa8b4d0, 0x2a2826, .55);
    scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xb0c4ff, 0);
    scene.add(this.ambient);
    const key = new THREE.DirectionalLight(0xdfe6ff, 2.6);
    key.position.set(-3, 15, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 6, far: 30 });
    key.shadow.bias = -.0008;
    key.shadow.normalBias = .025;
    scene.add(key);
    this.key = key;
    this.torches = [];
    for (const i of [0, 3]) {
      const [bx, bz] = this.spots[i];
      const l = new THREE.PointLight(0xff9a48, 20, 18, 1.5);
      l.position.set(bx * 1.05, FLOOR + 2.6, bz * 1.05);
      l.userData.base = 20;
      scene.add(l);
      this.torches.push(l);
    }

    /* dust drifting in the air above the board */
    const motes = 140, mp = new Float32Array(motes * 3), r = rng(31);
    for (let i = 0; i < motes; i++) mp.set([(r() - .5) * 13, r() * 5, (r() - .5) * 13], i * 3);
    const moteGeo = this.keep(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    this.softTex = this.keep(texture(glowCanvas('soft')));
    this.motes = new THREE.Points(moteGeo, this.keep(new THREE.PointsMaterial({ size: .07, map: this.softTex, color: 0xffd6a0, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
    this.motes.userData.seed = Array.from({ length: motes }, () => r() * 100);
    scene.add(this.motes);

    /* pulsing glows on the board: red under a king in check, gold under the chosen piece */
    const glowGeo = this.keep(place(new THREE.PlaneGeometry(1.7, 1.7), { rx: -Math.PI / 2 }));
    const glowMat = color => this.keep(new THREE.MeshBasicMaterial({ color, map: this.softTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    this.checkGlow = new THREE.Mesh(glowGeo, glowMat(0xff2a10));
    this.selGlow = new THREE.Mesh(glowGeo, glowMat(0xffc040));
    for (const m of [this.checkGlow, this.selGlow]) { m.position.y = .015; m.visible = false; m.renderOrder = 1; scene.add(m); }
    this.checkGlow.scale.setScalar(1.3);

    /* shared things for pieces */
    this.stoneTex = { w: this.keep(texture(pieceStone(true, 256))), b: this.keep(texture(pieceStone(false, 256))) };
    this.weaponMat = this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .28, metalness: .85, envMap: this.envMap, envMapIntensity: 1.4 }));
    this.ringGeo = this.keep(ringGeometry());
    this.chunkGeo = this.keep(new THREE.DodecahedronGeometry(.1, 0));
    this.sparkTex = this.keep(texture(glowCanvas('spark')));
    this.smokeTex = this.keep(texture(glowCanvas('smoke')));
    this.crackTex = this.keep(texture(crackCanvas()));
  }
  /* reflections for polished stone and metal: a small dark room with a cool skylight and two fires */
  environment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new THREE.Scene(), junk = [];
    const add = (geo, color, o) => { const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide }); junk.push(geo, m); room.add(place(new THREE.Mesh(geo, m), o)); };
    const box = new THREE.BoxGeometry(20, 12, 20);
    add(box, 0x0a0a0d, { y: 4 });
    const panel = (color, scale, o) => {
      const geo = new THREE.PlaneGeometry(1, 1), m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(scale), side: THREE.DoubleSide });
      junk.push(geo, m);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(o.x || 0, o.y || 0, o.z || 0); mesh.rotation.set(o.rx || 0, o.ry || 0, 0); mesh.scale.set(o.sx || 1, o.sy || 1, 1);
      room.add(mesh);
    };
    panel(0xc8d6ff, 3, { y: 9.9, rx: Math.PI / 2, sx: 7, sy: 7 });
    panel(0xff8a30, 6, { x: -9.9, y: 2, z: -4, ry: Math.PI / 2, sx: 2, sy: 2 });
    panel(0xff8a30, 6, { x: 9.9, y: 2, z: 4, ry: -Math.PI / 2, sx: 2, sy: 2 });
    panel(0x8090b0, 1, { z: -9.9, y: 3, sx: 12, sy: 3 });
    const target = pmrem.fromScene(room, .03);
    for (const x of junk) x.dispose();
    pmrem.dispose();
    this.keep(target);
    return target.texture;
  }

  material(colour) {
    if (!this.cache.mat[colour]) {
      /* White: polished pale marble, a touch warm. Black: dark basalt with a soft sheen. */
      const white = colour === 'w';
      this.cache.mat[colour] = this.keep(new THREE.MeshStandardMaterial({
        color: white ? 0xfff8ee : 0x2b2b30, map: this.stoneTex[colour], roughness: white ? .38 : .3, metalness: white ? 0 : .15,
        envMap: this.envMap, envMapIntensity: white ? .55 : 1.1, bumpMap: this.stoneTex[colour], bumpScale: white ? .4 : .8
      }));
    }
    return this.cache.mat[colour];
  }
  ringMaterial(team) {
    if (!this.cache.ring[team]) {
      this.cache.ring[team] = this.keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(team).multiplyScalar(1.25), vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
    }
    return this.cache.ring[team];
  }
  piece(p, team, turned) {
    const type = p.toUpperCase(), colour = p === type ? 'w' : 'b';
    const body = this.cache.body[type] || (this.cache.body[type] = this.keep(bodyGeometry(type)));
    const weapon = this.cache.weapon[type] || (this.cache.weapon[type] = this.keep(weaponGeometry(type)));
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(body, this.material(colour));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    const ring = new THREE.Mesh(this.ringGeo, this.ringMaterial(team));
    ring.renderOrder = 2;
    group.add(ring);
    const arm = new THREE.Group();
    arm.position.set(...HAND[type]);
    arm.rotation.x = REST;
    arm.rotation.z = -.12;
    const blade = new THREE.Mesh(weapon, this.weaponMat);
    blade.castShadow = true;
    arm.add(blade);
    group.add(arm);
    /* knights look to the side so their profile shows */
    const rest = (turned ? Math.PI : 0) + (type === 'N' ? (colour === 'w' ? 1.05 : -1.05) : 0);
    group.rotation.y = rest;
    Object.assign(group.userData, { rest, arm, body: mesh, ring, team, type, height: HEIGHT[type] });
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
    this.glows();
    this.measure();
    this.paint();
    this.wake();
  }
  glows() {
    const o = this.opts;
    this.checkGlow.visible = o.check >= 0;
    if (o.check >= 0) this.checkGlow.position.set(this.at(o.check).x, .015, this.at(o.check).z);
    /* the king in check: its ring burns red */
    for (const [sq, g] of this.meshes) g.userData.ring.material = sq === o.check ? this.ringMaterial('#ff2010') : this.ringMaterial(g.userData.team);
    this.selGlow.visible = o.sel >= 0;
    if (o.sel >= 0) this.selGlow.position.set(this.at(o.sel).x, .016, this.at(o.sel).z);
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
      g.rotation.set(0, g.userData.rest, 0);
      g.userData.arm.rotation.x = REST;
      g.userData.ring.position.y = 0;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /* ---------- the board picture ---------- */
  paintBase() {
    const x = this.base.getContext('2d'), r = rng(42);
    const B = BORDER * PPU, S = PPU;
    /* carved dark stone frame */
    stone(x, 0, 0, PX, PX, FRAME, r);
    x.strokeStyle = 'rgba(214,178,104,.7)'; x.lineWidth = 5;
    x.strokeRect(B * .18, B * .18, PX - B * .36, PX - B * .36);
    x.strokeStyle = 'rgba(214,178,104,.45)'; x.lineWidth = 2;
    x.strokeRect(B * .28, B * .28, PX - B * .56, PX - B * .56);
    /* light squares pale veined marble, dark squares deep slate */
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const dark = (row + col) % 2 === 1;
      stone(x, B + col * S, B + row * S, S, S, dark ? SLATE : MARBLE, r);
      /* a faint bevel on each block */
      const x0 = B + col * S, y0 = B + row * S;
      x.fillStyle = dark ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.22)';
      x.fillRect(x0, y0, S, 3); x.fillRect(x0, y0, 3, S);
      x.fillStyle = 'rgba(0,0,0,.28)';
      x.fillRect(x0, y0 + S - 3, S, 3); x.fillRect(x0 + S - 3, y0, 3, S);
    }
    /* crisp grooves between the blocks */
    x.strokeStyle = 'rgba(10,9,8,.85)'; x.lineWidth = 2.5;
    x.beginPath();
    for (let i = 0; i <= 8; i++) { x.moveTo(B + i * S, B); x.lineTo(B + i * S, B + 8 * S); x.moveTo(B, B + i * S); x.lineTo(B + 8 * S, B + i * S); }
    x.stroke();
    x.strokeStyle = 'rgba(214,178,104,.85)'; x.lineWidth = 6;
    x.strokeRect(B - 7, B - 7, 8 * S + 14, 8 * S + 14);
  }
  letters(x) {
    const o = this.opts, B = BORDER * PPU, S = PPU;
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];
    if (o.flip) { files.reverse(); ranks.reverse(); }
    x.font = `400 ${Math.round(B * .52)}px "Lilita One", Georgia, serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#e6c27a';
    x.shadowColor = 'rgba(0,0,0,.9)'; x.shadowBlur = 5; x.shadowOffsetY = 2;
    const put = (text, cx, cy, turn) => { x.save(); x.translate(cx, cy); x.rotate(turn); x.fillText(text, 0, 0); x.restore(); };
    const both = this.table();      /* at one table the far side gets its own letters, turned to face it */
    for (let i = 0; i < 8; i++) {
      const c = B + i * S + S / 2;
      put(files[i], c, PX - B * .56, 0);
      put(ranks[i], B * .56, c, 0);
      if (both) { put(files[i], c, B * .56, Math.PI); put(ranks[i], PX - B * .56, c, Math.PI); }
    }
    x.shadowBlur = 0; x.shadowOffsetY = 0;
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
    const edge = (sq, colour, w) => { const [x0, y0] = box(sq); x.strokeStyle = colour; x.lineWidth = w; x.strokeRect(x0 + w / 2, y0 + w / 2, S - w, S - w); };
    /* last move: a warm gold fill with a bright edge */
    if (o.last) for (const sq of o.last) { const [x0, y0] = box(sq); x.fillStyle = 'rgba(232,170,40,.62)'; x.fillRect(x0, y0, S, S); edge(sq, 'rgba(255,214,110,.95)', S * .045); }
    for (const sq of o.hint || []) { glow(sq, 'rgba(255,236,110,1)', 'rgba(255,200,60,.5)'); edge(sq, 'rgba(255,250,200,1)', S * .05); }
    if (o.sel >= 0) { glow(o.sel, 'rgba(255,236,150,1)', 'rgba(255,160,40,.7)'); edge(o.sel, 'rgba(255,255,230,1)', S * .06); }
    if (o.check >= 0) { glow(o.check, 'rgba(255,50,30,1)', 'rgba(170,0,0,.55)'); edge(o.check, 'rgba(255,90,60,1)', S * .05); }
    for (const sq of o.targets || []) {
      const [x0, y0] = box(sq), cx = x0 + S / 2, cy = y0 + S / 2;
      if (state.b[sq]) {
        /* a capture: the piece covers the middle, so the square burns red-orange with bright corner marks */
        glow(sq, 'rgba(255,90,30,.25)', 'rgba(255,70,20,.75)');
        const k = S * .3;
        for (const [ax, ay, sx, sy] of [[x0, y0, 1, 1], [x0 + S, y0, -1, 1], [x0, y0 + S, 1, -1], [x0 + S, y0 + S, -1, -1]]) {
          x.beginPath(); x.moveTo(ax, ay); x.lineTo(ax + sx * k, ay); x.lineTo(ax, ay + sy * k); x.closePath();
          x.fillStyle = 'rgba(255,150,60,1)'; x.fill();
          x.lineWidth = 3; x.strokeStyle = 'rgba(60,10,0,.6)'; x.stroke();
        }
      } else {
        /* a move: a large bright dot with a dark rim */
        x.fillStyle = 'rgba(25,12,0,.55)';
        x.beginPath(); x.arc(cx, cy + S * .015, S * .22, 0, Math.PI * 2); x.fill();
        const g = x.createRadialGradient(cx - S * .05, cy - S * .05, 0, cx, cy, S * .2);
        g.addColorStop(0, 'rgba(255,255,220,1)'); g.addColorStop(.45, 'rgba(255,214,70,1)'); g.addColorStop(1, 'rgba(255,150,10,1)');
        x.fillStyle = g; x.beginPath(); x.arc(cx, cy, S * .19, 0, Math.PI * 2); x.fill();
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
    const e = SIZE / 2, pts = [];
    for (const px of [-e, e]) for (const pz of [-e, e]) { pts.push([px, 0, pz]); if (!table && pz > 0) pts.push([px, -THICK, pz]); }
    /* the heads of the far pieces must stay in the picture */
    if (!table) for (const px of [-3.5, 0, 3.5]) pts.push([px, 1.4, -3.5]);
    const fit = () => {
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [px, py, pz] of pts) {
        const v = new THREE.Vector3(px, py, pz).project(cam);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      return { x0, x1, y0, y1, sx: 2 / (x1 - x0), sy: 2 / (y1 - y0) };
    };
    let f;
    if (table) {
      cam.fov = 40;
      cam.up.set(0, 0, -1);
      cam.position.set(0, 15, 0);
      f = fit();
    } else {
      /* look down steeply; the most top-down angle at which the board's width still fills the box */
      cam.fov = 30;
      cam.up.set(0, 1, 0);
      const d = 19;
      for (let deg = 25; deg <= 38; deg++) {
        const tilt = deg * Math.PI / 180;
        cam.position.set(0, Math.cos(tilt) * d, Math.sin(tilt) * d);
        f = fit();
        if (f.sx <= f.sy) break;
      }
    }
    /* lens shift: scale and move the picture so the board and its frame fill the box */
    const margin = table ? .008 : .004;
    const s = Math.min(f.sx, f.sy) * (1 - margin);
    const m = cam.projectionMatrix.elements;
    m[0] *= s; m[5] *= s;
    m[8] = s * (f.x0 + f.x1) / 2; m[9] = s * (f.y0 + f.y1) / 2;
    this.lens = [m[8], m[9]];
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
    let floorSq = -1;
    const floor = ray.intersectObject(this.pickPlane, false)[0];
    if (floor) {
      const col = Math.floor(floor.point.x + 4), row = Math.floor(floor.point.z + 4);
      if (col >= 0 && col <= 7 && row >= 0 && row <= 7) { const v = row * 8 + col; floorSq = this.opts.flip ? 63 - v : v; }
    }
    const bodies = [...this.meshes.values()].map(g => g.userData.body);
    const hit = ray.intersectObjects(bodies, false)[0];
    let bodySq = -1;
    if (hit) for (const [sq, g] of this.meshes) if (g.userData.body === hit.object) bodySq = sq;
    if (bodySq < 0) return floorSq;
    /* tall statues hide part of the square behind them: a tap there that means a move goes to that square */
    const targets = this.opts.targets || [];
    if (bodySq !== floorSq && floorSq >= 0 && !targets.includes(bodySq) && targets.includes(floorSq)) return floorSq;
    return bodySq;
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
    const tries = [[0, .02, 0], [0, h * .5, 0], [0, h * .8, 0], [.25, .02, .25], [-.25, .02, .25], [0, .02, .38], [.3, .02, -.3], [-.3, .02, -.3]];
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
    const knight = mover.userData.type === 'N';
    mover.userData.ring.position.y = 0;
    const from = mover.position.clone().setY(0), to = this.at(a.to);
    const vpos = victim ? victim.position.clone().setY(0) : null;
    const dir = vpos ? vpos.clone().sub(from) : null;
    const reach = dir ? vpos.clone().sub(dir.clone().normalize().multiplyScalar(Math.min(.66, dir.length() * .5))) : to;
    const faceYaw = dir ? Math.atan2(dir.x, dir.z) : mover.userData.rest;
    const rest = mover.userData.rest, arm = mover.userData.arm;
    const rFrom = rook ? rook.position.clone().setY(0) : null, rTo = rook ? this.at(a.rook[1]) : null;
    /* the stone grinds across the board: longer slides take a little longer */
    const glide = Math.min(800, 360 + 75 * from.distanceTo(reach));
    const t0 = performance.now(), total = victim ? glide + SWING + FINISH : glide, speed = slow();
    let struck = false;
    /* pieces slide on the board; a knight leaps */
    const slide = (p, a0, b0, t, leap) => { p.lerpVectors(a0, b0, ease(t)); p.y = leap ? Math.sin(Math.PI * t) * .8 : 0; };
    this.dust(knight ? null : [from, reach], glide, mover);
    if (rook) this.dust([rFrom, rTo], glide, rook);
    this.anim = {
      step: now => {
        const t = (now - t0) / speed;
        const g = clamp01(t / glide);
        slide(mover.position, from, reach, g, knight);
        /* a little grinding wobble while it moves */
        const wob = g > 0 && g < 1 && !knight ? Math.sin(t * .09) * .025 * Math.sin(Math.PI * g) : 0;
        mover.rotation.z = wob;
        if (rook) { slide(rook.position, rFrom, rTo, g, false); rook.rotation.z = wob; }
        if (victim) {
          mover.rotation.y = angleLerp(rest, faceYaw, clamp01(g / .35));
          const u = clamp01((t - glide) / SWING);
          if (t > glide) {
            /* raise the weapon high, then slam it down */
            arm.rotation.x = u < .5 ? lerp(REST, -1.5, easeOut(u / .5)) : u < IMPACT ? lerp(-1.5, 1.55, Math.pow((u - .5) / (IMPACT - .5), 2)) : lerp(1.55, REST, ease((u - IMPACT) / (1 - IMPACT)));
            /* the whole statue leans into the blow */
            mover.rotation.x = u < .5 ? lerp(0, -.08, u / .5) : u < IMPACT ? lerp(-.08, .14, (u - .5) / (IMPACT - .5)) : lerp(.14, 0, (u - IMPACT) / (1 - IMPACT));
          }
          if (!struck && u >= IMPACT) { struck = true; this.shatter(victim, dir); }
          if (t > glide + SWING) {
            const f = clamp01((t - glide - SWING) / FINISH);
            slide(mover.position, reach, to, f, false);
            mover.rotation.y = angleLerp(faceYaw, rest, ease(f));
          }
        }
        this.renderer.shadowMap.needsUpdate = true;
        return t >= total;
      },
      end: () => {
        if (victim && !struck) this.scene.remove(victim);
        mover.rotation.set(0, rest, 0);
        arm.rotation.x = REST;
        if (rook) rook.rotation.set(0, rook.userData.rest, 0);
      }
    };
    return skip;
  }
  /* snap whatever is moving to where it belongs */
  finish() {
    if (this.anim) { this.anim.end(); this.anim = null; }
    for (const f of this.fx) f.dispose();
    this.fx = [];
    this.shake = null;
    if (this.state) this.sync(this.state);
  }
  /* a soft cloud of grey points: emit(i) gives each point its start and its drift */
  cloud(n, size, color, emit, life, fadeIn) {
    const pos = new Float32Array(n * 3), vel = [], born = [];
    for (let i = 0; i < n; i++) { const e = emit(i); pos.set([e.p.x, e.p.y, e.p.z], i * 3); vel.push(e.v); born.push(e.at || 0); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ size, map: this.smokeTex, color, transparent: true, depthWrite: false, opacity: 0 });
    const pts = new THREE.Points(geo, mat);
    pts.renderOrder = 3;
    this.scene.add(pts);
    const start = Float32Array.from(pos), speed = slow(), t0 = performance.now();
    return {
      step: now => {
        const t = (now - t0) / speed;
        for (let i = 0; i < n; i++) {
          const age = (t - born[i]) / 1000;
          if (age < 0) { pos[i * 3 + 1] = -20; continue; }
          const v = vel[i], slowDown = 1 - Math.exp(-age * 3);
          pos[i * 3] = start[i * 3] + v.x * slowDown / 3;
          pos[i * 3 + 1] = start[i * 3 + 1] + v.y * slowDown / 3;
          pos[i * 3 + 2] = start[i * 3 + 2] + v.z * slowDown / 3;
        }
        geo.attributes.position.needsUpdate = true;
        mat.opacity = Math.min(clamp01(t / (fadeIn || 80)), 1 - clamp01((t - life * .4) / (life * .6))) * .75;
        return t >= life;
      },
      dispose: () => { this.scene.remove(pts); geo.dispose(); mat.dispose(); }
    };
  }
  /* dust kicked up at the base of a sliding piece */
  dust(path, glide, piece) {
    if (!path) return;
    const [a, b] = path, n = 26, r = Math.random;
    const fx = this.cloud(n, .32, 0x8c837a, i => {
      const t = i / n, p = a.clone().lerp(b, ease(t)), ang = r() * Math.PI * 2;
      p.x += Math.cos(ang) * .32; p.z += Math.sin(ang) * .32; p.y = .05;
      return { p, v: new THREE.Vector3(Math.cos(ang) * .6, .25 + r() * .3, Math.sin(ang) * .6), at: t * glide };
    }, glide + 650, 120);
    fx.step(performance.now());
    this.fx.push(fx);
  }
  /* the blow lands: cracks glow, the statue bursts into chunks that lie as rubble, then sink away */
  shatter(victim, dir) {
    const body = victim.userData.body, h = victim.userData.height, origin = victim.position.clone().setY(0);
    const crackMat = body.material.clone();
    crackMat.emissive = new THREE.Color(0xffb070);
    crackMat.emissiveMap = this.crackTex;
    crackMat.emissiveIntensity = 0;
    body.material = crackMat;
    victim.userData.arm.visible = false;
    const mat = body.material.clone();
    mat.emissiveMap = null; mat.emissiveIntensity = 0; mat.bumpMap = null;
    mat.transparent = true;
    const n = 24, r = Math.random, parts = [];
    for (let i = 0; i < n; i++) {
      /* thrown away from the attacker, who steps into the square */
      const a = dir ? Math.atan2(dir.z, dir.x) + (r() - .5) * 3 : r() * Math.PI * 2, out = .9 + r() * 1.8, big = i < 14;
      const s = big ? 1 + r() * .9 : .45 + r() * .4;
      parts.push({
        p: new THREE.Vector3(origin.x + Math.cos(a) * .14, .1 + r() * h * .9, origin.z + Math.sin(a) * .14),
        v: new THREE.Vector3(Math.cos(a) * out, .8 + r() * 2.4, Math.sin(a) * out),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)),
        w: new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(), spin: 5 + r() * 10, s, rest: false
      });
    }
    const chunks = new THREE.InstancedMesh(this.chunkGeo, mat, n);
    chunks.castShadow = false;
    chunks.visible = false;
    this.scene.add(chunks);
    const m = 46, sp = new Float32Array(m * 3), sv = [];
    for (let i = 0; i < m; i++) {
      sp.set([origin.x, .2 + r() * h * .7, origin.z], i * 3);
      const a = r() * Math.PI * 2, out = 1 + r() * 3.5;
      sv.push([Math.cos(a) * out, 1 + r() * 4, Math.sin(a) * out]);
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const sparkMat = new THREE.PointsMaterial({ size: .34, map: this.sparkTex, color: 0xffc46b, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    this.scene.add(sparks);
    let smoke = null;
    const speed = slow(), t0 = performance.now(), m4 = new THREE.Matrix4(), dq = new THREE.Quaternion(), scale = new THREE.Vector3(), down = new THREE.Vector3();
    let last = t0, broken = false;
    const fx = {
      step: now => {
        /* physics runs on the animation's own clock (slowed in tests), in small steps */
        const t = (now - t0) / speed, dtAll = Math.min(.1, (now - last) / 1000 / speed), steps = Math.ceil(dtAll / .02) || 1, dt = dtAll / steps;
        last = now;
        if (t < CRACK) {
          /* the instant of the blow: cracks flash across the stone, the statue shudders */
          crackMat.emissiveIntensity = 3 * Math.sin(Math.PI * t / CRACK) + .5;
          victim.position.x = origin.x + (r() - .5) * .04;
          return false;
        }
        if (!broken) {
          broken = true;
          this.scene.remove(victim);
          crackMat.dispose();
          chunks.visible = true;
          if (!(reduced && reduced.matches)) this.shake = { t0: now, speed };
          smoke = this.cloud(34, 1, 0xa39888, () => {
            const a = r() * Math.PI * 2, p = origin.clone();
            p.x += Math.cos(a) * .2; p.z += Math.sin(a) * .2; p.y = .1 + r() * h * .6;
            return { p, v: new THREE.Vector3(Math.cos(a) * (1 + r() * 1.5), .3 + r() * 1.2, Math.sin(a) * (1 + r() * 1.5)) };
          }, DUST, 40);
        }
        const tb = t - CRACK, sinkAt = RUBBLE - 600;
        for (let i = 0; i < n; i++) {
          const s = parts[i], floorY = .07 * s.s;
          for (let k = 0; k < steps && !s.rest; k++) {
            s.v.y -= 9.8 * dt;
            s.p.addScaledVector(s.v, dt);
            s.q.multiply(dq.setFromAxisAngle(s.w, s.spin * dt));
            if (s.p.y < floorY) {
              s.p.y = floorY; s.v.y *= -.28; s.v.x *= .5; s.v.z *= .5; s.spin *= .5;
              if (Math.abs(s.v.y) < .4) s.rest = true;
            }
          }
          /* after a moment on the board the rubble sinks into the stone */
          const sink = clamp01((tb - sinkAt) / 600);
          down.copy(s.p); down.y -= sink * .25 * s.s;
          m4.compose(down, s.q, scale.setScalar(s.s * (1 - sink * .4)));
          chunks.setMatrixAt(i, m4);
        }
        chunks.instanceMatrix.needsUpdate = true;
        mat.opacity = 1 - clamp01((tb - sinkAt - 200) / 400);
        for (let i = 0; i < m; i++) {
          sv[i][1] -= 7 * dtAll;
          sp[i * 3] += sv[i][0] * dtAll; sp[i * 3 + 1] += sv[i][1] * dtAll; sp[i * 3 + 2] += sv[i][2] * dtAll;
        }
        sparkGeo.attributes.position.needsUpdate = true;
        sparkMat.opacity = 1 - clamp01(tb / 900);
        if (smoke && smoke.step(now)) { smoke.dispose(); smoke = null; }
        return tb >= RUBBLE && !smoke;
      },
      dispose: () => {
        this.scene.remove(victim);
        this.scene.remove(chunks); this.scene.remove(sparks);
        if (smoke) smoke.dispose();
        chunks.dispose(); mat.dispose(); crackMat.dispose(); sparkGeo.dispose(); sparkMat.dispose();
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
    if (!busy && !calm && this.tick % 2) return; /* nothing moving but fire and dust: 30 frames a second */
    const dt = Math.min(.1, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    this.dirty = false;
    if (this.anim && this.anim.step(now)) { this.anim = null; this.sync(this.state); this.glows(); }
    this.fx = this.fx.filter(f => { if (f.step(now)) { f.dispose(); return false; } return true; });
    const s = now / 1000, live = !still();
    /* fire */
    if (live) {
      this.torches.forEach((l, i) => {
        const n = Math.sin(s * 7.3 + i * 2) * .5 + Math.sin(s * 13.1 + i) * .3 + Math.sin(s * 23.7 + i * 5) * .2;
        l.intensity = l.userData.base * (.84 + .16 * n);
      });
      this.flames.forEach((f, i) => {
        const n = Math.sin(s * 9 + i * 1.7) * .5 + Math.sin(s * 17 + i) * .5, u = f.userData;
        f.scale.set(u.w * (1 + .06 * n), u.h * (1 + .1 * n), 1);
        f.position.y = u.y + .03 * n;
      });
      /* dust drifts and rises slowly, and wraps around */
      const p = this.motes.geometry.attributes.position, seed = this.motes.userData.seed;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) + dt * .08;
        if (y > 5) y = 0;
        p.setXYZ(i, p.getX(i) + Math.sin(s * .3 + seed[i]) * dt * .06, y, p.getZ(i) + Math.cos(s * .27 + seed[i]) * dt * .06);
      }
      p.needsUpdate = true;
    }
    /* the glow under a king in check pulses; so does the chosen square */
    this.checkGlow.material.opacity = live ? .6 + .4 * Math.sin(s * 6) : .85;
    if (this.cache.ring['#ff2010']) this.cache.ring['#ff2010'].color.setRGB(1.4, .015 + (live ? .02 * Math.sin(s * 6) : 0), .01);
    this.selGlow.material.opacity = live ? .55 + .2 * Math.sin(s * 4) : .6;
    /* lightning: two quick strikes */
    let bolt = 0;
    if (this.flash) {
      const t = now - this.flash;
      bolt = Math.max(0, 1 - Math.abs(t - 40) / 90) + .7 * Math.max(0, 1 - Math.abs(t - 260) / 110);
      if (t > 700) this.flash = null;
    }
    this.ambient.intensity = bolt * 3.2;
    this.hemi.intensity = .55 + bolt * 1.5;
    this.key.intensity = 2.6 + bolt * 2.5;
    /* the chosen piece rises off the board */
    const sel = this.opts.sel;
    if (!this.anim) {
      for (const [sq, g] of this.meshes) {
        const lift = sq === sel ? (calm ? .16 : .16 + Math.sin(s * 4) * .03) : 0;
        if (Math.abs(g.position.y - lift) > .001) { g.position.y = lift; g.userData.ring.position.y = -lift; this.renderer.shadowMap.needsUpdate = true; }
      }
    }
    /* the ground shakes when a statue breaks */
    const m = this.camera.projectionMatrix.elements;
    if (this.lens) {
      let ox = 0, oy = 0;
      if (this.shake) {
        const t = (now - this.shake.t0) / this.shake.speed;
        if (t > SHAKE) this.shake = null;
        else {
          const amp = 5 * (1 - t / SHAKE), w = this.renderer.domElement.clientWidth || 300;
          ox = Math.sin(t * .21) * amp * 2 / w; oy = Math.cos(t * .17) * amp * 2 / w;
        }
      }
      m[8] = this.lens[0] + ox; m[9] = this.lens[1] + oy;
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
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
