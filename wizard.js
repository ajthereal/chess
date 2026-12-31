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
/* cinematic captures, in real milliseconds: the camera swoops down, holds the blow, then flies back */
const CINE_IN = 450, CINE_HOLD = 950, CINE_OUT = 650, CINE_CRACK = 60;
/* checkmate: the camera circles the king, lightning strikes, the king topples */
const MATE_IN = 600, MATE_BOLT = 650, MATE_FALL = 850, MATE_DROP = 560, MATE_OUT = 2750;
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
const UP = new THREE.Vector3(0, 1, 0);
/* time scale at the moment of a blow: x is the time from the weapon's contact, in the pieces' own milliseconds */
function slowmo(x) {
  const lo = -40, hi = CINE_CRACK + 40, edge = 25;
  if (x < lo - edge || x > hi + edge) return 1;
  return .3 + .7 * (x < lo ? (lo - x) / edge : x > hi ? (x - hi) / edge : 0);
}
function lerpPose(a, b, u) {
  return {
    pos: a.pos.clone().lerp(b.pos, u), look: a.look.clone().lerp(b.look, u), up: a.up.clone().lerp(b.up, u),
    fov: lerp(a.fov, b.fov, u), near: lerp(a.near, b.near, u), scale: lerp(a.scale, b.scale, u), lx: lerp(a.lx, b.lx, u), ly: lerp(a.ly, b.ly, u), w: lerp(a.w, b.w, u)
  };
}
/* the shortest distance between two segments */
function segDist(p1, q1, p2, q2) {
  const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s, t;
  if (a < 1e-9 && e < 1e-9) return r.length();
  if (a < 1e-9) { s = 0; t = clamp01(f / e); }
  else {
    const c = d1.dot(r);
    if (e < 1e-9) { t = 0; s = clamp01(-c / a); }
    else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-9 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t));
}
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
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
  } else if (kind === 'torch') {
    /* a small flame inside a warm halo, for the torches far off on the walls */
    let g = x.createRadialGradient(32, 36, 0, 32, 36, 32);
    g.addColorStop(0, 'rgba(255,170,70,.55)'); g.addColorStop(1, 'rgba(255,90,20,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    x.save(); x.translate(32, 38); x.scale(1, 2);
    g = x.createRadialGradient(0, 0, 0, 0, 0, 9);
    g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(.45, 'rgba(255,190,80,.95)'); g.addColorStop(1, 'rgba(255,90,10,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, 9, 0, Math.PI * 2); x.fill();
    x.restore();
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

/* Piece symbols: one picture holds a round badge for every piece, white on the top row and black below,
   each glyph drawn as a plain shape in a 100 by 100 box so it looks the same on every device. */
const GLYPHS = 'KQRBNP';
function glyph(x, type, ink, cut) {
  const poly = pts => { x.beginPath(); x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]); x.closePath(); x.fill(); };
  const dot = (cx, cy, r) => { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill(); };
  const round = (x0, y0, x1, y1, r) => { x.beginPath(); x.roundRect(x0, y0, x1 - x0, y1 - y0, r); x.fill(); };
  x.fillStyle = ink;
  round(22, 78, 78, 90, 4);                                           /* every piece stands on a base */
  if (type === 'P') {
    poly([33, 79, 41, 56, 59, 56, 67, 79]);
    round(35, 51, 65, 58, 3);
    dot(50, 39, 14);
  } else if (type === 'R') {
    poly([31, 79, 34, 46, 66, 46, 69, 79]);
    poly([26, 47, 26, 18, 37, 18, 37, 28, 45, 28, 45, 18, 55, 18, 55, 28, 63, 28, 63, 18, 74, 18, 74, 47]);
  } else if (type === 'B') {
    round(31, 66, 69, 74, 3);
    x.beginPath(); x.moveTo(35, 67); x.bezierCurveTo(26, 46, 40, 28, 50, 17); x.bezierCurveTo(60, 28, 74, 46, 65, 67); x.closePath(); x.fill();
    dot(50, 13, 6);
    x.strokeStyle = cut; x.lineWidth = 6; x.lineCap = 'round';      /* the slit in the mitre */
    x.beginPath(); x.moveTo(42, 50); x.lineTo(58, 33); x.stroke();
  } else if (type === 'N') {
    poly([28, 79, 33, 62, 45, 50, 32, 55, 22, 49, 22, 42, 37, 26, 43, 21, 45, 11, 52, 18, 60, 19, 71, 33, 76, 56, 72, 79]);
    x.fillStyle = cut; dot(43, 31, 3.6);
  } else if (type === 'Q') {
    poly([30, 79, 33, 64, 67, 64, 70, 79]);
    poly([29, 66, 16, 30, 33, 51, 33, 22, 44, 47, 50, 16, 56, 47, 67, 22, 67, 51, 84, 30, 71, 66]);
    for (const [cx, cy] of [[16, 28], [33, 20], [50, 13], [67, 20], [84, 28]]) dot(cx, cy, 6);
  } else {
    poly([30, 79, 33, 68, 67, 68, 70, 79]);
    x.beginPath(); x.moveTo(31, 70); x.bezierCurveTo(18, 56, 20, 38, 36, 40); x.bezierCurveTo(44, 41, 48, 46, 50, 50);
    x.bezierCurveTo(52, 46, 56, 41, 64, 40); x.bezierCurveTo(80, 38, 82, 56, 69, 70); x.closePath(); x.fill();
    round(45.5, 6, 54.5, 42, 2);                                      /* the cross */
    round(36, 14, 64, 23, 2);
  }
}
const CELL = 128;
function badgeAtlas(teamW, teamB) {
  const c = canvas(CELL * 6, CELL * 2), x = c.getContext('2d');
  for (let row = 0; row < 2; row++) {
    const white = row === 0, bg = white ? '#f6f1e7' : '#1d1d23', ink = white ? '#1c1a19' : '#f6f1e7';
    for (let col = 0; col < 6; col++) {
      const cx = col * CELL + CELL / 2, cy = row * CELL + CELL / 2, r = CELL / 2 - 5;
      x.save();
      /* a dark edge, a thick rim in the side's colour, then the face */
      x.fillStyle = 'rgba(0,0,0,.85)'; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
      x.fillStyle = white ? teamW : teamB; x.beginPath(); x.arc(cx, cy, r - 3, 0, Math.PI * 2); x.fill();
      x.fillStyle = bg; x.beginPath(); x.arc(cx, cy, r - 13, 0, Math.PI * 2); x.fill();
      x.translate(cx - 36, cy - 37); x.scale(.72, .72);
      glyph(x, GLYPHS[col], ink, bg);
      x.restore();
    }
  }
  return c;
}
const BADGE_VERT = `
attribute vec3 iPos; attribute vec2 iCell; attribute float iTurn;
uniform float uSize, uTurnMix;
varying vec2 vUv;
void main() {
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float a = iTurn * uTurnMix, c = cos(a), s = sin(a);
  vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * uSize;
  vUv = (iCell + uv) / vec2(6.0, 2.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(iPos + right * p.x + up * p.y, 1.0);
}`;
const BADGE_FRAG = `
uniform sampler2D map; uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(map, vUv);
  if (c.a < .03) discard;
  gl_FragColor = vec4(c.rgb, c.a * uOpacity);
}`;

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
const HEIGHT = { P: .74, R: 1.02, N: 1.16, B: 1.31, Q: 1.4, K: 1.62 };
function bodyGeometry(type) {
  if (type === 'P') {
    /* a small soldier in a round helmet with a crest, shield on the arm */
    const g = lathe([...foot(.35), [.22, .2], [.16, .32], [.15, .42], [.21, .5], [.22, .54], [.17, .58], [.1, .61],
      [.12, .63], [.17, .66], [.215, .69], [.215, .715], [.16, .73], [.15, .79], [.12, .85], [.07, .885], [0, .895]]);
    const crest = place(new THREE.BoxGeometry(.05, .09, .24), { y: .9 });
    const shield = place(new THREE.CylinderGeometry(.17, .17, .045, 20), { x: -.26, y: .42, z: .05, rz: Math.PI / 2, ry: .3 });
    const boss = place(new THREE.SphereGeometry(.05, 12, 8), { x: -.29, y: .42, z: .06 });
    /* the smallest and shortest statue on the board */
    return merge([{ geo: g }, { geo: crest }, { geo: shield }, { geo: boss }]).scale(.86, .8, .86);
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
    for (let i = 0; i <= 14; i++) { const t = i / 14; mitre.push([.21 * Math.sin(Math.PI * (.08 + t * .92)) * (1 - t * .2) + .001, .71 + t * .6]); }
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
        /* the two halves stand apart: a dark slit runs right through the tall pointed mitre */
        geo.translate(0, -.71, 0); geo.rotateZ(-side * .09); geo.translate(side * .045, .71, 0);
        parts.push({ geo });
      }
    }
    parts.push({ geo: place(new THREE.TorusGeometry(.17, .022, 6, 28), { y: .74, rx: Math.PI / 2 }) });
    return merge(parts);
  }
  if (type === 'Q') {
    /* a wide open crown, a ring of spikes clearly wider than the king's head */
    const g = lathe([...foot(.38), [.24, .2], [.16, .46], [.13, .72], [.23, .77], [.23, .81], [.14, .85], [.14, .92], [.3, 1.08], [.33, 1.12], [.25, 1.12], [.17, 1.08], [0, 1.08]]);
    const parts = [{ geo: g }, { geo: place(new THREE.SphereGeometry(.1, 16, 12), { y: 1.2 }) }];
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2, x = Math.sin(a), z = Math.cos(a);
      parts.push({ geo: place(new THREE.ConeGeometry(.065, .26, 6), { x: x * .3, y: 1.22, z: z * .3, rx: z * .42, rz: -x * .42 }) });
      parts.push({ geo: place(new THREE.SphereGeometry(.042, 8, 6), { x: x * .36, y: 1.35, z: z * .36 }) });
    }
    return merge(parts);
  }
  /* king: a crowned figure with a tall cross on top, the cross seen from the front and from above */
  /* a narrow closed crown under a big cross, the tallest statue */
  const g = lathe([...foot(.39), [.25, .2], [.17, .46], [.14, .78], [.25, .83], [.25, .87], [.15, .91], [.15, .97], [.21, 1.1], [.21, 1.17], [.12, 1.2], [0, 1.2]]);
  return merge([{ geo: g },
    { geo: place(new THREE.BoxGeometry(.12, .44, .12), { y: 1.4 }) },
    { geo: place(new THREE.BoxGeometry(.38, .11, .12), { y: 1.47 }) },
    { geo: place(new THREE.BoxGeometry(.12, .11, .38), { y: 1.47 }) }]);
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
const HAND = { P: [.24, .35, .07], R: [.34, .5, .06], N: [.31, .5, .05], B: [.28, .56, .06], Q: [.29, .62, .06], K: [.31, .66, .06] };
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
    /* two clocks: ct runs with real time (the camera), vt can slow down at the moment of a blow (the pieces) */
    this.ct = 0; this.vt = 0; this.timeScale = 1; this.lastReal = performance.now();
    this.cine = null;              /* a camera sequence in progress */
    this.cineW = 0;                /* how far the camera is from the play view, 0 to 1 */
    this.mateNext = false;         /* a mate sequence follows the move being played */
    this.fallen = null;            /* the mated king: {sq, dir, a}, a from standing 0 to fallen 1 */
    this.dying = new Set();        /* captured statues still standing until the blow lands */
    this.shotCount = 0;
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
    window.__wizardInfo = () => ({
      busy: !!(this.anim || this.fx.length || this.cine), pieces: this.meshes.size, calls: this.renderer.info.render.calls, flash: !!this.flash,
      icons: this.badges.visible ? this.badges.geometry.instanceCount : 0,
      cinema: this.cine ? { kind: this.cine.kind, shot: this.cine.name, t: Math.round(this.cineT()), w: +this.cineW.toFixed(2), cam: this.camera.position.toArray().map(v => +v.toFixed(2)) } : null,
      fallen: this.fallen ? +this.fallen.a.toFixed(2) : null,
      sel: typeof this.opts.sel === 'number' ? this.opts.sel : -1
    });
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
    /* a vast hall: four walls with tall arches open to the night, a ring of pillars, torches all around */
    const hall = [], night = [], torches = [];
    hall.push({ geo: place(new THREE.BoxGeometry(60, 30, 1), { y: 14, z: -20 }) });
    hall.push({ geo: place(new THREE.BoxGeometry(60, 30, 1), { y: 14, z: 20 }) });
    hall.push({ geo: place(new THREE.BoxGeometry(1, 30, 50), { x: -19, y: 14 }) });
    hall.push({ geo: place(new THREE.BoxGeometry(1, 30, 50), { x: 19, y: 14 }) });
    const walls4 = [[0, -19.5, 0, 1], [0, 19.5, 0, -1], [-18.5, 0, 1, 0], [18.5, 0, -1, 0]];
    for (const [ox, oz, nx, nz] of walls4) {
      const ry = Math.atan2(nx, nz), tx = nz, tz = -nx;   /* along the wall, seen from inside */
      const at = (u, y, d, geo, o) => place(geo, Object.assign({ x: ox + tx * u + nx * d, y, z: oz + tz * u + nz * d, ry }, o));
      for (const u of [-16, -8, 0, 8, 16]) {
        hall.push({ geo: at(u, FLOOR + 4.5, .5, new THREE.BoxGeometry(1.5, 9, 1.4)) });
        hall.push({ geo: at(u, FLOOR + 9.25, .55, new THREE.BoxGeometry(2, .5, 1.7)) });
        hall.push({ geo: at(u, FLOOR + .3, .6, new THREE.BoxGeometry(2, .6, 1.8)) });
        torches.push([ox + tx * u + nx * 1.5, FLOOR + 6.2, oz + tz * u + nz * 1.5]);
      }
      for (const u of [-12, -4, 4, 12]) {
        hall.push({ geo: at(u, FLOOR + 9, .5, new THREE.TorusGeometry(3.3, .6, 6, 18, Math.PI)) });
        hall.push({ geo: at(u, FLOOR + 12.9, .55, new THREE.BoxGeometry(1, 1.3, 1.5)) });          /* keystone */
        night.push({ geo: at(u, FLOOR + 4.5, .08, new THREE.PlaneGeometry(5.4, 9)) });
        night.push({ geo: at(u, FLOOR + 9, .08, new THREE.CircleGeometry(2.7, 16, 0, Math.PI)) });
      }
      hall.push({ geo: at(0, FLOOR + 14.2, .45, new THREE.BoxGeometry(40, .7, .9)) });             /* a cornice */
    }
    const pillar = (px, pz) => {
      hall.push({ geo: place(new THREE.CylinderGeometry(.85, .95, 24, 16), { x: px, y: FLOOR + 12, z: pz }) });
      hall.push({ geo: place(new THREE.BoxGeometry(2.3, .6, 2.3), { x: px, y: FLOOR + .3, z: pz }) });
      hall.push({ geo: place(new THREE.CylinderGeometry(1.15, 1.15, .35, 16), { x: px, y: FLOOR + .78, z: pz }) });
      hall.push({ geo: place(new THREE.BoxGeometry(2.2, .5, 2.2), { x: px, y: FLOOR + 10.5, z: pz }) });
      /* a torch on the side facing the board */
      const l = Math.hypot(px, pz);
      torches.push([px - px / l * 1.15, FLOOR + 3.6, pz - pz / l * 1.15]);
    };
    const ring = [[-7.5, -7.5], [7.5, -7.5], [-7.5, 0], [7.5, 0], [-7.5, 7.5], [7.5, 7.5], [0, -7.5]];
    for (const [px, pz] of ring) pillar(px, pz);
    const walls = new THREE.Mesh(this.keep(merge(hall)), this.keep(new THREE.MeshStandardMaterial({ color: 0x8c8278, map: wallTex, roughness: .95 })));
    scene.add(walls);
    /* the openings of the arches: deep blue night beyond */
    scene.add(new THREE.Mesh(this.keep(merge(night)), this.keep(new THREE.MeshBasicMaterial({ color: 0x0e1a2e, fog: false }))));
    /* wall torches: one batch of flames and one of warm halos that light the stone around them */
    const tp = new Float32Array(torches.length * 3);
    torches.forEach((t, i) => tp.set(t, i * 3));
    const torchGeo = this.keep(new THREE.BufferGeometry());
    torchGeo.setAttribute('position', new THREE.BufferAttribute(tp, 3));
    this.haloMat = this.keep(new THREE.PointsMaterial({ size: 7, map: this.keep(texture(glowCanvas('soft'))), color: 0xff7a26, opacity: .3, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.torchMat = this.keep(new THREE.PointsMaterial({ size: 1.3, map: this.keep(texture(glowCanvas('torch'))), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    scene.add(new THREE.Points(torchGeo, this.haloMat));
    scene.add(new THREE.Points(torchGeo, this.torchMat));
    /* iron holders under the wall torches */
    const holders = torches.map(([tx, ty, tz]) => ({ geo: place(lathe([[0, 0], [.08, 0], [.22, .25], [.25, .32], [0, .28]], 10), { x: tx, y: ty - .55, z: tz }), color: 0x2a2624 }));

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
    scene.add(new THREE.Mesh(this.keep(merge(iron.concat(holders))), this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .4, emissive: 0x200800 }))));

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

    /* the flash of a blow: a warm light that bursts out of a breaking statue */
    this.boomLight = new THREE.PointLight(0xffb060, 0, 7, 2);
    scene.add(this.boomLight);

    /* piece symbols: one batch of camera-facing badges floating over the statues' heads */
    const quad = new THREE.PlaneGeometry(1, 1), bg = this.keep(new THREE.InstancedBufferGeometry());
    bg.index = quad.index;
    bg.setAttribute('position', quad.attributes.position);
    bg.setAttribute('uv', quad.attributes.uv);
    this.keep(quad);
    this.badgeAttr = {
      iPos: new THREE.InstancedBufferAttribute(new Float32Array(40 * 3), 3),
      iCell: new THREE.InstancedBufferAttribute(new Float32Array(40 * 2), 2),
      iTurn: new THREE.InstancedBufferAttribute(new Float32Array(40), 1)
    };
    for (const [k, a] of Object.entries(this.badgeAttr)) { a.setUsage(THREE.DynamicDrawUsage); bg.setAttribute(k, a); }
    bg.instanceCount = 0;
    this.badgeMat = this.keep(new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, uSize: { value: .8 }, uOpacity: { value: 1 }, uTurnMix: { value: 1 } },
      vertexShader: BADGE_VERT, fragmentShader: BADGE_FRAG, transparent: true, depthTest: false, depthWrite: false
    }));
    this.badges = new THREE.Mesh(bg, this.badgeMat);
    this.badges.frustumCulled = false;
    this.badges.renderOrder = 10;
    scene.add(this.badges);
  }
  /* the badge picture, painted again only when the sides' colours change */
  badgeTexture(teamW, teamB) {
    const key = teamW + teamB;
    if (key === this.badgeKey) return;
    this.badgeKey = key;
    if (this.badgeTex) this.badgeTex.dispose();
    this.badgeTex = new THREE.CanvasTexture(badgeAtlas(teamW, teamB));
    this.badgeTex.anisotropy = 4;
    this.badgeMat.uniforms.map.value = this.badgeTex;
  }
  /* every frame: each badge floats over its statue's head, following it as it moves */
  placeBadges() {
    const on = this.opts.icons !== false && !!this.badgeTex, w = this.cineW;
    this.badges.visible = on && w < .98;
    if (!this.badges.visible) return;
    const { iPos, iCell, iTurn } = this.badgeAttr, table = this.table();
    let n = 0;
    const add = g => {
      if (!g.visible || n >= 40) return;
      const u = g.userData, white = u.code ? u.code[0] === u.code[0].toUpperCase() : true;
      /* seen from the side, over the head; seen from straight above, lower, so it stays over its own square */
      iPos.setXYZ(n, g.position.x, Math.max(0, g.position.y) + (table ? u.height * .6 : u.height + .26), g.position.z);
      iCell.setXY(n, GLYPHS.indexOf(u.type), white ? 1 : 0);
      iTurn.setX(n, u.turned ? Math.PI : 0);
      n++;
    };
    for (const [sq, g] of this.meshes) if (!(this.fallen && this.fallen.sq === sq && this.fallen.a > 0)) add(g);
    for (const g of this.dying) add(g);
    for (const a of Object.values(this.badgeAttr)) a.needsUpdate = true;
    this.badges.geometry.instanceCount = n;
    this.badgeMat.uniforms.uOpacity.value = 1 - smooth(0, .6, w);
    this.badgeMat.uniforms.uTurnMix.value = 1 - w;
    this.badgeMat.uniforms.uSize.value = this.table() ? .72 : .8;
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
    Object.assign(group.userData, { rest, arm, body: mesh, ring, team, type, turned, height: HEIGHT[type] });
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
    /* a redraw of the same position (a tap, a clock) lets a running move or camera sequence finish */
    if ((this.anim || this.cine) && !same) this.finish();
    this.opts = o;
    this.state = state;
    this.drawnKey = key;
    this.badgeTexture(o.team('w'), o.team('b'));
    const check = typeof o.check === 'number' ? o.check : -1;
    if (!same) {
      /* checkmate: the beaten king lies on the board, fallen away from the piece that gave mate */
      this.fallen = o.mate && check >= 0 ? { sq: check, dir: this.fallDir(o, check), a: 1 } : null;
      let skip = null;
      if (o.animate && !flipped) skip = this.start(o.animate, state);
      this.sync(state, skip);
    }
    if (check >= 0 && check !== this.lastCheck && !first) {
      /* with a camera sequence the lightning waits for the blow, or for the king's fall */
      if (this.mateNext) { /* the mate sequence strikes */ }
      else if (this.cine) this.cine.boltAtImpact = true;
      else this.lightning();
    }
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
      g.userData.arm.rotation.x = REST;
      g.userData.ring.position.y = 0;
      if (this.fallen && this.fallen.sq === sq && g.userData.type === 'K') this.poseKing(g);
      else {
        g.position.copy(this.at(sq));
        g.rotation.set(0, g.userData.rest, 0);
        g.userData.ring.visible = true;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }
  fallDir(o, king) {
    const k = this.at(king), d = o.last ? k.clone().sub(this.at(o.last[1])) : new THREE.Vector3(0, 0, -1);
    d.y = 0;
    return d.lengthSq() > .01 ? d.normalize() : new THREE.Vector3(0, 0, 1);
  }
  /* the mated king tips over its foot's edge, top first, towards fallen.dir */
  poseKing(g) {
    const f = this.fallen, d = f.dir, base = this.at(f.sq), sign = f.a < 0 ? -1 : 1, R = .36;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(d.z, 0, -d.x), f.a * (Math.PI / 2 - .1));
    g.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), g.userData.rest));
    const pivot = base.clone().addScaledVector(d, R * sign);
    g.position.copy(pivot).add(d.clone().multiplyScalar(-R * sign).applyQuaternion(q));
    g.userData.ring.visible = Math.abs(f.a) < .02;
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
    this.playPose = { pos: cam.position.clone(), look: new THREE.Vector3(), up: cam.up.clone(), fov: cam.fov, near: .5, scale: s, lx: s * (f.x0 + f.x1) / 2, ly: s * (f.y0 + f.y1) / 2, w: 0 };
    if (!this.cine) this.applyCamera(this.playPose, 0, 0);
  }
  applyCamera(p, ox, oy, jolt) {
    const cam = this.camera;
    cam.position.copy(p.pos);
    if (jolt) cam.position.add(jolt);
    cam.up.copy(p.up).normalize();
    cam.lookAt(p.look);
    cam.fov = p.fov; cam.near = p.near;
    cam.updateProjectionMatrix();
    const m = cam.projectionMatrix.elements;
    m[0] *= p.scale; m[5] *= p.scale;
    m[8] = p.lx + ox; m[9] = p.ly + oy;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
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
    /* a tap during a camera sequence skips to its end: the play view comes back and nothing is chosen */
    if (this.cine || this.mateNext || (this.anim && this.anim.cinema)) { e.preventDefault(); this.skip(); return; }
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
  cinemaOn() { return this.opts.cinema !== false && !(reduced && reduced.matches); }
  start(a, state) {
    const mover = this.meshes.get(a.from);
    if (!mover) return null;
    const vnow = this.clock(), cinema = this.cinemaOn();
    const capSq = a.ep !== undefined ? a.ep : a.to;
    const victim = capSq !== a.from ? this.meshes.get(capSq) || null : null;
    if (victim) { this.meshes.delete(capSq); this.dying.add(victim); }
    this.meshes.delete(a.from);
    this.meshes.set(a.to, mover);
    const skip = new Set([a.to]);
    let rook = null;
    if (a.rook) {
      rook = this.meshes.get(a.rook[0]) || null;
      if (rook) { this.meshes.delete(a.rook[0]); this.meshes.set(a.rook[1], rook); skip.add(a.rook[1]); }
    }
    /* checkmate: the king stands until the mate sequence (or the end of the move) knocks it over */
    if (this.fallen) { this.fallen.a = 0; this.mateNext = cinema; }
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
    const film = cinema && !!victim, delay = film ? CINE_IN : 0;
    const t0 = vnow + delay, total = victim ? glide + SWING + FINISH : glide, impactAt = glide + SWING * IMPACT;
    let struck = false;
    /* pieces slide on the board; a knight leaps */
    const slide = (p, a0, b0, t, leap) => { p.lerpVectors(a0, b0, ease(t)); p.y = leap ? Math.sin(Math.PI * t) * .8 : 0; };
    this.dust(knight ? null : [from, reach], glide, mover, delay);
    if (rook) this.dust([rFrom, rTo], glide, rook, delay);
    if (film) this.captureFilm(mover, from, reach, to, vpos, glide);
    this.anim = {
      cinema: film,
      step: now => {
        const t = now - t0;
        const g = clamp01(t / glide);
        slide(mover.position, from, reach, g, knight);
        /* a little grinding wobble while it moves */
        const wob = g > 0 && g < 1 && !knight ? Math.sin(t * .09) * .025 * Math.sin(Math.PI * g) : 0;
        mover.rotation.z = wob;
        if (rook) { slide(rook.position, rFrom, rTo, g, false); rook.rotation.z = wob; }
        if (victim) {
          /* time slows right around the blow */
          if (film) this.timeScale = slowmo(t - impactAt);
          mover.rotation.y = angleLerp(rest, faceYaw, clamp01(g / .35));
          const u = clamp01((t - glide) / SWING);
          if (t > glide) {
            /* raise the weapon high, then slam it down */
            arm.rotation.x = u < .5 ? lerp(REST, -1.5, easeOut(u / .5)) : u < IMPACT ? lerp(-1.5, 1.55, Math.pow((u - .5) / (IMPACT - .5), 2)) : lerp(1.55, REST, ease((u - IMPACT) / (1 - IMPACT)));
            /* the whole statue leans into the blow */
            mover.rotation.x = u < .5 ? lerp(0, -.08, u / .5) : u < IMPACT ? lerp(-.08, .14, (u - .5) / (IMPACT - .5)) : lerp(.14, 0, (u - IMPACT) / (1 - IMPACT));
          }
          if (!struck && u >= IMPACT) { struck = true; this.blow(victim, dir, film); }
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
        if (victim && !struck) { this.scene.remove(victim); this.dying.delete(victim); }
        mover.rotation.set(0, rest, 0);
        arm.rotation.x = REST;
        if (rook) rook.rotation.set(0, rook.userData.rest, 0);
      }
    };
    return skip;
  }
  /* the blow lands: the statue breaks, the sound is told when, and the camera knows what comes next */
  blow(victim, dir, film) {
    this.shatter(victim, dir, film);
    if (this.handlers.impact) this.handlers.impact({ kind: 'capture', cinema: film, check: this.opts.check >= 0, mate: !!this.fallen });
    const c = this.cine;
    if (!film || !c) return;
    const t = this.cineT();
    c.struck = t;
    if (c.boltAtImpact) this.lightning();
    if (this.mateNext) this.startMate(t + CINE_HOLD);
    else this.addShot(t + CINE_HOLD, CINE_OUT, null, 'play');
  }
  /* snap whatever is moving to where it belongs, and bring the play view back */
  finish() {
    if (this.anim) { this.anim.end(); this.anim = null; }
    for (const f of this.fx) f.dispose();
    this.fx = [];
    this.shake = null;
    this.boom = null;
    this.boomLight.intensity = 0;
    this.timeScale = 1;
    this.mateNext = false;
    for (const g of this.dying) this.scene.remove(g);
    this.dying.clear();
    if (this.fallen) this.fallen.a = 1;
    this.endCine();
    if (this.state) this.sync(this.state);
  }
  skip() {
    this.finish();
    this.glows();
    this.paint();
    this.wake();
  }

  /* ---------- the camera director ---------- */
  /* A sequence is a track of shots. Each shot is a function of the sequence's time giving a camera pose;
     the camera eases from one shot into the next over that shot's blend time. A null shot is the play view. */
  startCine(kind) {
    this.cine = { kind, t0: this.ct, name: 'play', track: [{ at: 0, blend: 1, shot: null, name: 'play' }], events: [], updates: [], hidden: [] };
    this.shotCount++;
  }
  cineT() { return this.cine ? this.ct - this.cine.t0 : 0; }
  addShot(at, blend, shot, name) { this.cine.track.push({ at, blend, shot, name }); }
  endCine() {
    if (!this.cine) return;
    for (const g of this.cine.hidden) g.visible = true;
    this.cine = null;
    this.cineW = 0;
    if (this.playPose) this.applyCamera(this.playPose, 0, 0);
  }
  cinePose() {
    const c = this.cine, t = this.cineT(), track = c.track;
    let i = 0;
    while (i + 1 < track.length && track[i + 1].at <= t) i++;
    const seg = track[i], shot = s => (s.shot ? s.shot(t) : this.playPose);
    c.name = seg.name;
    if (i === 0) return shot(seg);
    const u = ease(clamp01((t - seg.at) / seg.blend)), a = shot(track[i - 1]), b = shot(seg);
    if (!seg.shot && i === track.length - 1) {
      /* on the way back: the statues hidden from the camera return halfway, the sequence ends on arrival */
      if (u > .5) { for (const g of c.hidden) g.visible = true; c.hidden = []; }
      if (u >= 1) c.done = true;
    }
    return lerpPose(a, b, u);
  }
  /* statues standing between the camera and what it films, or right in front of the lens, step aside for the shot */
  blockers(samples, exclude) {
    const out = [];
    for (const g of this.meshes.values()) {
      if (exclude.has(g) || !g.visible) continue;
      const b = g.position.clone().setY(.1), top = b.clone().setY(g.userData.height * .92);
      if (samples.some(({ cam, targets }) => segDist(cam, cam, b, top) < .8 || targets.some(x => segDist(cam, x, b, top) < .4))) out.push(g);
    }
    return out;
  }
  hide(list) { for (const g of list) { g.visible = false; this.cine.hidden.push(g); } }
  /* the capture, filmed from the board itself: one of four framings, chosen in turn, unless another sees more */
  captureFilm(mover, from, reach, to, vpos, glide) {
    this.startCine('capture');
    const V = vpos, d = V.clone().sub(from).setY(0).normalize(), h = mover.userData.height;
    const live = () => mover.position.clone().setY(0);
    const struck = () => (this.cine && this.cine.struck !== undefined ? this.cine.struck : 1e9);
    const keep = p => { p.x = Math.max(-6.2, Math.min(6.2, p.x)); p.z = Math.max(-6.2, Math.min(6.2, p.z)); p.y = Math.max(.18, p.y); return p; };
    const framing = (kind, sign) => (t, M) => {
      M = M || live();
      const k = smooth(0, 2800, t), phi = (k - .5) * .35 * sign;
      const s0 = new THREE.Vector3(d.z, 0, -d.x).multiplyScalar(sign);
      const side = s0.clone().multiplyScalar(Math.cos(phi)).addScaledVector(d, Math.sin(phi));
      const c = M.clone().add(V).multiplyScalar(.5), gap = M.distanceTo(V);
      const punch = 5 * smooth(struck(), struck() + 260, t);   /* a hard push in at the blow */
      let pos, look, fov;
      if (kind === 'side') {
        pos = c.clone().addScaledVector(side, 2.7 + .32 * gap - .5 * k).addScaledVector(d, -.3).setY(.5 - .12 * k);
        look = c.clone().setY(.62); fov = 42 - 6 * k - punch;
      } else if (kind === 'shoulder') {
        /* behind the attacker and well off to one side, so the victim shows past its shoulder */
        pos = M.clone().addScaledVector(d, -1.9).addScaledVector(side, 1.5).setY(h * .72 + .2 - .12 * k);
        look = V.clone().setY(.5); fov = 44 - 7 * k - punch;
      } else if (kind === 'hero') {
        pos = V.clone().addScaledVector(d, .9).addScaledVector(side, 1.75).setY(.22);
        look = M.clone().setY(h * .72); fov = 52 - 8 * k - punch;
      } else {
        pos = c.clone().addScaledVector(side, 4.8 - .9 * k).addScaledVector(d, -1.4).setY(.9 - .2 * k);
        look = c.clone().setY(.45); fov = 33 - 5 * k - punch * .6;
      }
      return { pos: keep(pos), look, up: UP, fov, near: .08, scale: 1, lx: 0, ly: 0, w: 1 };
    };
    /* where the attacker will be at a few moments of the shot, to find what would stand in the way */
    const moments = [[CINE_IN, from], [CINE_IN + glide * .5, from.clone().lerp(reach, .5)], [CINE_IN + glide + 300, reach], [CINE_IN + glide + 1300, to]];
    const exclude = new Set([mover, ...this.dying]);
    const kinds = ['side', 'shoulder', 'hero', 'wide'], first = typeof window.__wizardShot === 'number' ? window.__wizardShot % 4 : this.shotCount % 4;  /* tests may pick one */
    let best = null;
    for (let n = 0; n < 4; n++) {
      const kind = kinds[(first + n) % 4];
      for (const sign of [1, -1]) {
        const shot = framing(kind, sign);
        const samples = moments.map(([t, M]) => ({ cam: shot(t, M).pos, targets: [V.clone().setY(.5), M.clone().setY(h * .6)] }));
        const hidden = this.blockers(samples, exclude);
        /* each later framing has to see clearly better to be chosen */
        const cost = hidden.length + n * 2.5;
        if (!best || cost < best.cost) best = { cost, kind, shot, hidden };
      }
    }
    this.hide(best.hidden);
    this.addShot(0, CINE_IN, best.shot, best.kind);
  }
  /* checkmate: circle the beaten king low and slow, lightning, and down it goes */
  startMate(tm) {
    this.mateNext = false;
    if (!this.cine) this.startCine('mate');
    const c = this.cine, f = this.fallen, king = f && this.meshes.get(f.sq);
    if (!f || !king) { this.addShot(tm, CINE_OUT, null, 'play'); return; }
    c.kind = 'mate';
    const K = this.at(f.sq), d = f.dir;
    /* start side-on to the fall, on the side nearer the players' view, and drift around */
    let side = new THREE.Vector3(d.z, 0, -d.x);
    if (side.z < 0) side.negate();
    const a0 = Math.atan2(side.x, side.z), turn = side.x * d.z - side.z * d.x > 0 ? -1 : 1;
    const shot = t => {
      const u = t - tm, k = smooth(0, MATE_OUT + CINE_OUT, u), a = a0 + turn * u * .00022;
      const r = 4.3 - .8 * k, pos = K.clone().add(new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r));
      pos.x = Math.max(-6.2, Math.min(6.2, pos.x)); pos.z = Math.max(-6.2, Math.min(6.2, pos.z));
      pos.y = 1.35 - .7 * k;
      const look = K.clone().addScaledVector(d, .55 * clamp01(f.a)).setY(.62 - .32 * clamp01(f.a));
      return { pos, look, up: UP, fov: 42 - 6 * k, near: .08, scale: 1, lx: 0, ly: 0, w: 1 };
    };
    const samples = [0, 900, 1800, 2800].map(u => ({ cam: shot(tm + u).pos, targets: [K.clone().setY(.7), K.clone().addScaledVector(d, .8).setY(.3)] }));
    const mater = this.opts.last ? this.meshes.get(this.opts.last[1]) : null;
    this.hide(this.blockers(samples, new Set([king, mater])));
    this.addShot(tm, MATE_IN, shot, 'mate');
    const fall = tm + MATE_FALL, land = fall + MATE_DROP;
    c.events.push({ at: tm + MATE_BOLT, fn: () => { this.lightning(); if (this.handlers.impact) this.handlers.impact({ kind: 'bolt' }); } });
    c.events.push({ at: land, fn: () => {
      if (!(reduced && reduced.matches)) this.shake = { t0: this.ct, dur: 480, amp: 8, world: .07 };
      const head = K.clone().addScaledVector(d, 1.35);
      this.boom = { t0: this.ct, peak: 22, at: head.clone().setY(.4) };
      const r = Math.random, smoke = this.cloud(40, 1, 0xa39888, () => {
        const ang = r() * Math.PI * 2, p = K.clone().addScaledVector(d, .3 + r() * 1.2);
        p.y = .08;
        return { p, v: new THREE.Vector3(Math.cos(ang) * (1.4 + r() * 2), .25 + r() * .8, Math.sin(ang) * (1.4 + r() * 2)) };
      }, 1500, 40);
      this.fx.push(smoke);
      if (this.handlers.impact) this.handlers.impact({ kind: 'fall' });
    } });
    c.updates.push(t => {
      const x = t - fall;
      /* a shudder, then it tips, gathers speed like a falling tower, bounces once and lies still */
      f.a = x < -320 ? 0 : x < 0 ? -.035 * Math.sin(Math.PI * (x + 320) / 320) : x < MATE_DROP ? Math.pow(x / MATE_DROP, 2) : x < MATE_DROP + 240 ? 1 - .07 * Math.sin(Math.PI * (x - MATE_DROP) / 240) : 1;
      this.poseKing(king);
      this.renderer.shadowMap.needsUpdate = true;
    });
    this.addShot(tm + MATE_OUT, CINE_OUT, null, 'play');
  }
  /* advance the clocks: ct with real time, vt slowed by the time scale (and by window.__wizardSlow in tests) */
  clock() {
    const real = performance.now(), d = Math.max(0, real - this.lastReal);
    this.lastReal = Math.max(this.lastReal, real);
    const k = d / slow();
    this.ct += k;
    this.vt += k * this.timeScale;
    return this.vt;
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
    const start = Float32Array.from(pos), t0 = this.vt;
    return {
      step: now => {
        const t = now - t0;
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
  dust(path, glide, piece, delay) {
    if (!path) return;
    const [a, b] = path, n = 26, r = Math.random, wait = delay || 0;
    const fx = this.cloud(n, .32, 0x8c837a, i => {
      const t = i / n, p = a.clone().lerp(b, ease(t)), ang = r() * Math.PI * 2;
      p.x += Math.cos(ang) * .32; p.z += Math.sin(ang) * .32; p.y = .05;
      return { p, v: new THREE.Vector3(Math.cos(ang) * .6, .25 + r() * .3, Math.sin(ang) * .6), at: wait + t * glide };
    }, wait + glide + 650, 120);
    fx.step(this.vt);
    this.fx.push(fx);
  }
  /* the blow lands: cracks glow, the statue bursts into chunks that lie as rubble, then sink away.
     big: the filmed version, more and larger chunks, a ring of dust racing over the squares and a flash */
  shatter(victim, dir, big) {
    const body = victim.userData.body, h = victim.userData.height, origin = victim.position.clone().setY(0);
    const crack = big ? CINE_CRACK : CRACK;
    const crackMat = body.material.clone();
    crackMat.emissive = new THREE.Color(0xffb070);
    crackMat.emissiveMap = this.crackTex;
    crackMat.emissiveIntensity = 0;
    body.material = crackMat;
    victim.userData.arm.visible = false;
    const mat = body.material.clone();
    mat.emissiveMap = null; mat.emissiveIntensity = 0; mat.bumpMap = null;
    mat.transparent = true;
    const n = big ? 40 : 24, r = Math.random, parts = [], power = big ? 1.4 : 1;
    /* filmed: nothing is thrown straight at the camera */
    const lensAt = big ? Math.atan2(this.camera.position.z - origin.z, this.camera.position.x - origin.x) : null;
    for (let i = 0; i < n; i++) {
      /* thrown away from the attacker, who steps into the square */
      let a = dir ? Math.atan2(dir.z, dir.x) + (r() - .5) * 3 : r() * Math.PI * 2;
      if (lensAt !== null) { const off = angleLerp(lensAt, a, 1) - lensAt; if (Math.abs(off) < .9) a = lensAt + Math.sign(off || 1) * (.9 + r() * .5); }
      const out = (.9 + r() * 1.8) * power, bigOne = i < (big ? 18 : 14);
      const s = (bigOne ? 1 + r() * .9 : .45 + r() * .4) * (big ? 1.25 : 1);
      parts.push({
        p: new THREE.Vector3(origin.x + Math.cos(a) * .14, .1 + r() * h * .9, origin.z + Math.sin(a) * .14),
        v: new THREE.Vector3(Math.cos(a) * out, (.8 + r() * 2.4) * (big ? 1.2 : 1), Math.sin(a) * out),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)),
        w: new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(), spin: 5 + r() * 10, s,
        k: new THREE.Vector3(.7 + r() * .6, .6 + r() * .9, .7 + r() * .6), rest: false
      });
    }
    const chunks = new THREE.InstancedMesh(this.chunkGeo, mat, n);
    chunks.castShadow = false;
    chunks.visible = false;
    this.scene.add(chunks);
    const m = big ? 110 : 46, sp = new Float32Array(m * 3), sv = [];
    for (let i = 0; i < m; i++) {
      sp.set([origin.x, .2 + r() * h * .7, origin.z], i * 3);
      const a = r() * Math.PI * 2, out = (1 + r() * 3.5) * power;
      sv.push([Math.cos(a) * out, 1 + r() * 4, Math.sin(a) * out]);
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const sparkMat = new THREE.PointsMaterial({ size: big ? .2 : .34, map: this.sparkTex, color: 0xffc46b, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    this.scene.add(sparks);
    let smoke = null, ring = null;
    /* rubble falls to the board, or off it onto the steps of the dais and the floor */
    const ground = (x, z) => { const e = Math.max(Math.abs(x), Math.abs(z)); return e < SIZE / 2 ? 0 : e < SIZE / 2 + .4 ? -THICK : e < SIZE / 2 + 1 ? -THICK - STEP1 : FLOOR; };
    const t0 = this.vt, m4 = new THREE.Matrix4(), dq = new THREE.Quaternion(), scale = new THREE.Vector3(), down = new THREE.Vector3();
    let last = t0, broken = false;
    const fx = {
      step: now => {
        /* physics runs on the animation's own clock (slowed at the blow, and in tests), in small steps */
        const t = now - t0, dtAll = Math.min(.1, (now - last) / 1000), steps = Math.ceil(dtAll / .02) || 1, dt = dtAll / steps;
        last = now;
        if (t < crack) {
          /* the instant of the blow: cracks flash across the stone, the statue shudders */
          crackMat.emissiveIntensity = 3 * Math.sin(Math.PI * t / crack) + .5;
          victim.position.x = origin.x + (r() - .5) * .04;
          return false;
        }
        if (!broken) {
          broken = true;
          this.scene.remove(victim);
          this.dying.delete(victim);
          crackMat.dispose();
          chunks.visible = true;
          if (!(reduced && reduced.matches)) this.shake = big ? { t0: this.ct, dur: 560, amp: 11, world: .1 } : { t0: this.ct, dur: SHAKE, amp: 5 };
          this.boom = { t0: this.ct, peak: big ? 45 : 16, at: origin.clone().setY(h * .55) };
          smoke = this.cloud(big ? 52 : 34, big ? 1.35 : 1, 0xa39888, () => {
            const a = r() * Math.PI * 2, p = origin.clone();
            p.x += Math.cos(a) * .2; p.z += Math.sin(a) * .2; p.y = .1 + r() * h * .6;
            return { p, v: new THREE.Vector3(Math.cos(a) * (1 + r() * 1.5) * power, .3 + r() * 1.2, Math.sin(a) * (1 + r() * 1.5) * power) };
          }, big ? 1500 : DUST, 40);
          if (big) ring = this.cloud(44, .8, 0x9a8f80, i => {
            const a = i / 44 * Math.PI * 2 + r() * .2, p = origin.clone();
            p.x += Math.cos(a) * .3; p.z += Math.sin(a) * .3; p.y = .08;
            return { p, v: new THREE.Vector3(Math.cos(a) * (4 + r() * 1.5), .15 + r() * .3, Math.sin(a) * (4 + r() * 1.5)) };
          }, 1300, 30);
        }
        const tb = t - crack, sinkAt = RUBBLE - 600;
        for (let i = 0; i < n; i++) {
          const s = parts[i];
          for (let k = 0; k < steps && !s.rest; k++) {
            const floorY = ground(s.p.x, s.p.z) + .07 * s.s * s.k.y;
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
          /* in a close shot, a chunk flying right at the lens is left out rather than filling the picture */
          const lens = big && this.cineW > .5 ? clamp01((down.distanceTo(this.camera.position) - .6) / 1) : 1;
          m4.compose(down, s.q, scale.copy(s.k).multiplyScalar(s.s * (1 - sink * .4) * lens));
          chunks.setMatrixAt(i, m4);
        }
        chunks.instanceMatrix.needsUpdate = true;
        mat.opacity = 1 - clamp01((tb - sinkAt - 200) / 400);
        for (let i = 0; i < m; i++) {
          sv[i][1] -= 7 * dtAll;
          sp[i * 3] += sv[i][0] * dtAll; sp[i * 3 + 1] += sv[i][1] * dtAll; sp[i * 3 + 2] += sv[i][2] * dtAll;
        }
        sparkGeo.attributes.position.needsUpdate = true;
        sparkMat.opacity = 1 - clamp01(tb / (big ? 1200 : 900));
        if (smoke && smoke.step(now)) { smoke.dispose(); smoke = null; }
        if (ring && ring.step(now)) { ring.dispose(); ring = null; }
        return tb >= RUBBLE && !smoke && !ring;
      },
      dispose: () => {
        this.scene.remove(victim);
        this.dying.delete(victim);
        this.scene.remove(chunks); this.scene.remove(sparks);
        if (smoke) smoke.dispose();
        if (ring) ring.dispose();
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
    const busy = !!(this.anim || this.fx.length || this.cine || (this.flash && now - this.flash < 700));
    const calm = !busy && still();
    if (calm && !this.dirty) { this.clock(); return; }   /* sleeps until the next change */
    this.raf = requestAnimationFrame(n => this.frame(n));
    this.tick++;
    if (!busy && !calm && this.tick % 2) return; /* nothing moving but fire and dust: 30 frames a second */
    const dt = Math.min(.1, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    this.dirty = false;
    const vnow = this.clock();
    if (this.anim && this.anim.step(vnow)) {
      this.anim = null;
      this.timeScale = 1;
      /* a mating move without a capture: the mate sequence starts once the piece arrives */
      if (this.mateNext) this.startMate(this.cine ? this.cineT() : 0);
      else if (this.fallen && !this.cine) this.fallen.a = 1;
      this.sync(this.state);
      this.glows();
    }
    this.fx = this.fx.filter(f => { if (f.step(vnow)) { f.dispose(); return false; } return true; });
    if (this.cine) {
      const c = this.cine, t = this.cineT();
      for (const e of c.events) if (!e.done && t >= e.at) { e.done = true; e.fn(); }
      for (const u of c.updates) u(t);
    }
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
      this.torchMat.size = 1.3 * (1 + .07 * Math.sin(s * 11) + .04 * Math.sin(s * 23));
      this.haloMat.opacity = .3 * (1 + .1 * Math.sin(s * 7.7));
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
    /* close to the board the statues get a little more cool fill, so both sides read against the dark hall */
    this.hemi.intensity = .55 + .3 * this.cineW + bolt * 1.5;
    this.key.intensity = 2.6 + bolt * 2.5;
    /* the flash of a breaking statue */
    if (this.boom) {
      const t = this.ct - this.boom.t0;
      this.boomLight.position.copy(this.boom.at);
      this.boomLight.intensity = this.boom.peak * Math.exp(-t / 170) * clamp01(t / 25);
      if (t > 1200) { this.boom = null; this.boomLight.intensity = 0; }
    }
    /* the chosen piece rises off the board */
    const sel = this.opts.sel;
    if (!this.anim && !this.cine) {
      for (const [sq, g] of this.meshes) {
        if (this.fallen && this.fallen.sq === sq) continue;
        const lift = sq === sel ? (calm ? .16 : .16 + Math.sin(s * 4) * .03) : 0;
        if (Math.abs(g.position.y - lift) > .001) { g.position.y = lift; g.userData.ring.position.y = -lift; this.renderer.shadowMap.needsUpdate = true; }
      }
    }
    /* the camera: the play view, or the shot of a sequence; the ground shakes when a statue breaks */
    let pose = this.playPose;
    this.cineW = 0;
    if (this.cine) { pose = this.cinePose(); this.cineW = pose.w; }
    if (pose) {
      let ox = 0, oy = 0, jolt = null;
      if (this.shake) {
        const t = this.ct - this.shake.t0;
        if (t > this.shake.dur) this.shake = null;
        else {
          const fade = 1 - t / this.shake.dur, amp = this.shake.amp * fade, w = this.renderer.domElement.clientWidth || 300;
          ox = Math.sin(t * .21) * amp * 2 / w; oy = Math.cos(t * .17) * amp * 2 / w;
          if (this.shake.world && this.cineW > .5) {
            const j = this.shake.world * fade * fade;
            jolt = new THREE.Vector3(Math.sin(t * .13) * j, Math.sin(t * .19 + 1) * j, Math.cos(t * .11) * j);
          }
        }
      }
      this.applyCamera(pose, ox, oy, jolt);
    }
    if (this.cine && this.cine.done && !this.anim) this.endCine();
    this.placeBadges();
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
    if (this.badgeTex) this.badgeTex.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
    delete window.__wizardSquareXY;
    delete window.__wizardInfo;
  }
}
const C_colour = p => (p === p.toUpperCase() ? 'w' : 'b');
