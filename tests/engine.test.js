// node --test tests/engine.test.js
// The real stockfish.js, run in a vm context that stands in for a Web Worker, driven through Coach.Engine
// and the computer opponent's move choice: the same code path the browser uses.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const C = require('../chess.js');
const Coach = require('../coach.js');

/* Load stockfish.js once (a few seconds); each fake worker talks to it in turn. */
function workerMaker() {
  let current = null;
  const ctx = { console, setTimeout, clearTimeout, performance, Date, Math, close() {} };
  ctx.postMessage = m => { if (current && current.onmessage) current.onmessage({ data: String(m) }); };
  ctx.self = ctx;
  ctx.global = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'stockfish.js'), 'utf8'), ctx);
  return () => {
    const w = {
      onmessage: null, onerror: null, dead: false,
      postMessage(c) { setTimeout(() => { if (!w.dead) ctx.onmessage({ data: c }); }, 0); },
      terminate() { w.dead = true; if (current === w) current = null; }
    };
    current = w;
    return w;
  };
}
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const make = workerMaker();
const engine = new Coach.Engine('./stockfish.js', 20000, make);
const MATE_IN_1 = '6k1/5ppp/8/8/8/8/8/R6K w - - 0 1';      /* Ra8 mates */

/* exactly what the play screen does for the computer's turn */
async function botMove(fen, id, rand) {
  const level = Coach.LEVELS[id], state = C.fromFEN(fen);
  const legal = C.legalMoves(state).map(C.moveToUci);
  const found = await engine.think(fen, { depth: level.depth, movetime: level.movetime, options: { 'Skill Level': level.skill, MultiPV: level.multipv } });
  return { found, legal, move: Coach.chooseBotMove(found.lines, legal, level, rand, found.best) };
}

test('every level plays a legal move, and Expert finds the mate in one', { timeout: 60000 }, async () => {
  const rand = seeded(5);
  for (const id of Coach.LEVEL_IDS) {
    for (const fen of [C.START_FEN, MATE_IN_1]) {
      const { found, legal, move } = await botMove(fen, id, rand);
      assert.ok(legal.includes(move), `${id} ${fen}: ${move}`);
      assert.ok(found.best && legal.includes(found.best), `${id}: engine bestmove ${found.best}`);
      if (Coach.LEVELS[id].weights) assert.ok(found.lines.length >= 1, `${id}: lines to pick from`);
    }
  }
  for (const id of ['hard', 'expert']) assert.strictEqual((await botMove(MATE_IN_1, id, rand)).move, 'a1a8', id);
});

test('the lesson search still works after the bot options, and options can be set on their own', { timeout: 30000 }, async () => {
  await engine.option('Skill Level', 20);
  await engine.option('MultiPV', 3);
  const lines = await engine.search(C.START_FEN, { depth: 4, movetime: 300 });
  assert.ok(lines.length === 3 && lines.every(l => C.uciToMove(C.init(), l.pv[0])), JSON.stringify(lines));
});

test('a broken engine fails instead of hanging', { timeout: 10000 }, async () => {
  const broken = new Coach.Engine('./stockfish.js', 3000, () => {
    const w = { onmessage: null, onerror: null, terminate() {}, postMessage() { setTimeout(() => w.onerror && w.onerror({}), 0); } };
    return w;
  });
  await assert.rejects(broken.think(C.START_FEN, { depth: 1, movetime: 100 }), /engine failed/);
  const silent = new Coach.Engine('./stockfish.js', 300, () => ({ onmessage: null, onerror: null, terminate() {}, postMessage() {} }));
  await assert.rejects(silent.think(C.START_FEN, { depth: 1, movetime: 100 }), /engine timeout/);
});

test.after(() => engine.kill());
