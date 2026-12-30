// node --test tests/unit.test.js
const test = require('node:test');
const assert = require('node:assert');
const C = require('../chess.js');
const Coach = require('../coach.js');
const Store = require('../store.js');

const KIWI = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const move = (fen, uci) => { const s = C.fromFEN(fen); const m = C.uciToMove(s, uci); assert.ok(m, 'legal ' + uci); return [s, m]; };

test('perft start depth 3', () => assert.strictEqual(C.perft(C.init(), 3), 8902));
test('perft Kiwipete depth 2 and 3', () => {
  assert.strictEqual(C.perft(C.fromFEN(KIWI), 2), 2039);
  assert.strictEqual(C.perft(C.fromFEN(KIWI), 3), 97862);
});
test('en passant', () => {
  const r = C.replay(['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6']);
  assert.strictEqual(r.hist.length, 5);
  assert.strictEqual(r.hist[4].cap, 'P');
  assert.strictEqual(r.state.b[C.sqIndex('d5')], '');
  assert.match(r.hist[4].text, /en passant/);
});
test('castling both sides', () => {
  let [s, m] = move('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1');
  assert.strictEqual(C.describe(s, m).san, 'O-O');
  assert.strictEqual(C.toFEN(C.apply(s, m)), 'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1');
  [s, m] = move('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8');
  assert.strictEqual(C.describe(s, m).san, 'O-O-O');
});
test('promotion', () => {
  const [s, m] = move('8/P6k/8/8/8/8/7K/8 w - - 0 1', 'a7a8q');
  assert.strictEqual(C.apply(s, m).b[0], 'Q');
  assert.strictEqual(C.describe(s, m).san, 'a8=Q');
});
test('toFEN round trip and start', () => {
  assert.strictEqual(C.toFEN(C.init()), C.START_FEN);
  assert.strictEqual(C.toFEN(C.fromFEN(KIWI)), KIWI);
});
test('uci helpers and sanLine', () => {
  assert.deepStrictEqual(C.sanLine(C.init(), ['e2e4', 'e7e5', 'g1f3']), ['e4', 'e5', 'Nf3']);
  assert.strictEqual(C.moveToUci(C.uciToMove(C.init(), 'e2e4')), 'e2e4');
  assert.strictEqual(C.uciToMove(C.init(), 'e2e5'), null);
});
test('results', () => {
  const fool = C.replay(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.deepStrictEqual(fool.result, { winner: 'b', how: 'checkmate' });
  assert.strictEqual(fool.hist[3].san, 'Qh4#');
  assert.strictEqual(C.outcome(C.fromFEN('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).how, 'stalemate');
  assert.strictEqual(C.outcome(C.fromFEN('7k/8/8/8/8/8/6BK/8 w - - 0 1')).how, 'material');
  assert.strictEqual(C.outcome(C.fromFEN('7k/8/8/8/8/8/6RK/8 w - - 100 80')).how, 'fifty');
  const rep = C.replay(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
  assert.strictEqual(rep.result.how, 'repetition');
});
test('SEE', () => {
  const see = (fen, uci) => Coach.see(...move(fen, uci));
  assert.strictEqual(see('7k/8/8/3n4/8/8/8/3R3K w - - 0 1', 'd1d5'), 3, 'free knight');
  assert.strictEqual(see('7k/8/4p3/3p4/8/8/8/3Q3K w - - 0 1', 'd1d5'), -8, 'queen takes defended pawn');
  assert.strictEqual(see('7k/8/4p3/3n4/4P3/8/8/7K w - - 0 1', 'e4d5'), 2, 'pawn takes defended knight');
  assert.strictEqual(see('3r3k/8/8/3p4/8/8/3R4/3R3K w - - 0 1', 'd2d5'), 1, 'x-ray recapture');
  assert.strictEqual(see('7k/8/8/8/8/2n5/8/1Q5K b - - 0 1', 'c3b1'), 9, 'free queen, black to move');
});
test('win% sign for both sides', () => {
  assert.ok(Coach.winPct({ cp: 300 }) > 70);
  assert.ok(Coach.whiteWin({ cp: 300 }, 'w') > 70);
  assert.ok(Coach.whiteWin({ cp: 300 }, 'b') < 30);
  assert.strictEqual(Coach.whiteWin({ mate: 2 }, 'b'), 0);
  assert.strictEqual(Coach.whiteWin({ mate: -2 }, 'b'), 100);
  assert.strictEqual(Coach.whiteWin({ mate: 0 }, 'w'), 0);
});
test('parseInfo', () => {
  assert.deepStrictEqual(Coach.parseInfo('info depth 3 multipv 2 score mate -1 nodes 5 pv a2a3 b7b8'), { multipv: 2, pv: ['a2a3', 'b7b8'], mate: -1 });
  assert.strictEqual(Coach.parseInfo('info depth 3 score cp 3 upperbound pv a2a3'), null);
});

// Fool's mate with made-up engine output: g4 allows mate, ...Qh4 delivers it.
const FOOL = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
const fake = [
  { lines: [{ pv: ['e2e4'], cp: 30 }] },
  { lines: [{ pv: ['e7e5'], cp: 60 }] },
  { lines: [{ pv: ['d2d4'], cp: -50 }, { pv: ['e2e4'], cp: -55 }] },
  { lines: [{ pv: ['d8h4'], mate: 1 }] },
  { end: { winner: 'b', how: 'checkmate' } }
];
test('analyse finds the blunder and the mate', () => {
  const a = Coach.analyse(FOOL, fake);
  assert.strictEqual(a.plies, 4);
  assert.strictEqual(a.evals.length, 5);
  assert.strictEqual(a.evals[4], 0);
  const m = a.moments.find(x => x.ply === 2);
  assert.strictEqual(m.theme, 'allowed-mate');
  assert.strictEqual(m.side, 'w');
  assert.strictEqual(m.best.san, 'd4');
  assert.strictEqual(m.reply.san, 'Qh4#');
  assert.deepStrictEqual(m.good, ['d2d4', 'e2e4']);
  assert.strictEqual(a.summary.b.good.kind, 'mate');
  assert.match(Coach.goodText(a.summary.b.good), /moved your queen to h4 \(Qh4#\), and that was checkmate/);
});
test('themes', () => {
  const ctx = (fen, best, reply, extra) => {
    const before = C.fromFEN(fen), b = C.uciToMove(before, best);
    return Object.assign({ before, after: before, best: b, reply: reply || null, ply: 30, castled: true, bestMate: 0, replyMate: 0 }, extra);
  };
  assert.strictEqual(Coach.classify(ctx('7k/8/8/3n4/8/8/8/3R3K w - - 0 1', 'd1d5')), 'missed-capture');
  assert.strictEqual(Coach.classify(ctx('r3k3/8/8/3N4/8/8/8/7K w - - 0 1', 'd5c7')), 'missed-fork');
  assert.strictEqual(Coach.classify(ctx('6k1/5ppp/8/8/8/8/8/R6K w - - 0 1', 'a1a8', null, { bestMate: 1 })), 'missed-mate');
});
const names = { blue: 'Blue', coral: 'Coral' }, players = { w: 'blue', b: 'coral' };
const level = { blue: 'full', coral: 'simple' };
test('lesson notes use the moves of the game', () => {
  const a = Coach.analyse(FOOL, fake);
  const out = Coach.standardNotes(a, players, names, { level, winner: 'coral', how: 'checkmate' });
  assert.match(out.headline, /Coral finished it with checkmate on move 2/);
  assert.match(out.blue.work, /moved your pawn to g4 \(g4\)\. That let them move their queen to h4 \(Qh4#\), which is checkmate/);
  assert.match(out.blue.work, /Better was to move your pawn to d4 \(d4\)/);
  assert.match(out.coral.well, /moved your queen to h4 \(Qh4#\), and that was checkmate/);
  assert.strictEqual(out.blue.about, Coach.THEMES['allowed-mate'].full.why);
  assert.doesNotMatch(out.blue.work, /game where/, 'no history claim on the first game');
  const again = Coach.standardNotes(a, players, names, { level, earlier: { blue: { 'allowed-mate': 2 } } });
  assert.match(again.blue.work, /This is the third game where "keeping your king alive" has come up/);
});
test('move phrases', () => {
  assert.strictEqual(Coach.phrase('Bishop takes knight on f6, check', true), 'took their knight on f6 with your bishop');
  assert.strictEqual(Coach.phrase('Knight takes pawn on e5', false, 'their', 'your'), 'take your pawn on e5 with their knight');
  assert.strictEqual(Coach.phrase('Castles on the king side', true), 'castled on the king side');
  assert.strictEqual(Coach.phrase('Pawn to a8, becomes a queen', true), 'moved your pawn to a8 and made it a queen');
});
test('what a move does', () => {
  const f = Coach.moveFacts(...move('r3k3/8/8/3N4/8/8/8/7K w - - 0 1', 'd5c7'));
  assert.deepStrictEqual(f.fork.sort(), ['king', 'rook']);
  assert.match(Coach.because(f), /attack their rook and king|attack their king and rook/);
  assert.strictEqual(Coach.moveFacts(C.init(), C.uciToMove(C.init(), 'g1f3')).develop, true);
});
test('concurrency rule for move lists', () => {
  const c = Store.moveConflict;
  assert.strictEqual(c({ moves: ['a'] }, { moves: ['a', 'b'] }, ['a']), false, 'normal append');
  assert.strictEqual(c({ moves: ['a', 'b'] }, { moves: ['a', 'b'] }, ['a']), false, 'already there');
  assert.strictEqual(c({ moves: ['a', 'x'] }, { moves: ['a', 'b'] }, ['a']), true, 'other line');
  assert.strictEqual(c({ moves: ['a', 'b', 'c'] }, { moves: ['a', 'b'] }, ['a']), true, 'theirs longer');
  assert.strictEqual(c({ moves: [] }, { moves: ['a', 'b'] }, ['a']), true, 'taken back meanwhile');
  assert.strictEqual(c({ moves: ['a', 'b'] }, { moves: ['a'] }, ['a', 'b']), false, 'take back');
  assert.strictEqual(c({ moves: ['a', 'b', 'c'] }, { moves: ['a'] }, ['a', 'b']), true, 'take back too late');
  assert.strictEqual(c({ moves: ['a'], result: 'blue' }, { moves: ['a', 'b'] }, ['a']), true, 'game already over');
});
test('a finished game never changes', () => {
  const c = Store.moveConflict, done = { moves: ['a', 'b'], result: 'coral', how: 'checkmate' };
  assert.strictEqual(c(done, { result: 'blue', how: 'resign', endedAt: 1 }, ['a']), true, 'resigning offline');
  assert.strictEqual(c(done, { undoAsk: { by: 'blue' } }, ['a', 'b']), true);
  assert.strictEqual(c(done, { drawAsk: null, note: 'x' }, ['a', 'b']), false);
  assert.strictEqual(c(done, { result: 'coral', how: 'checkmate' }, ['a']), false, 'already there');
  assert.strictEqual(c(done, { moves: ['a', 'b'], note: 'x' }, ['a', 'b']), false);
});

/* A pretend server with revisions, for the store on its own. */
function pretend() {
  const docs = {};
  let rev = 0;
  const writes = [];
  const fail = code => Object.assign(new Error(code), { code });
  const put = (path, data) => { docs[path] = { data, rev: ++rev }; };
  return {
    docs, writes, put,
    db: {
      doc: path => ({
        get: async () => ({ exists: !!docs[path], rev: docs[path] && docs[path].rev, data: () => docs[path] && JSON.parse(JSON.stringify(docs[path].data)) }),
        set: async (d, o) => { writes.push(['set', path, o.ifRev]); if (o.ifRev === 0 && docs[path]) throw fail('conflict'); put(path, d); },
        update: async (d, o) => { writes.push(['update', path, o.ifRev]); if (!docs[path]) throw fail('missing'); if (o.ifRev != null && o.ifRev !== docs[path].rev) throw fail('conflict'); put(path, Object.assign({}, docs[path].data, d)); },
        delete: async () => { delete docs[path]; }
      }),
      collection: () => ({ onSnapshot: () => {} })
    }
  };
}
const settle = () => new Promise(r => setTimeout(r, 30));
test('store: offline changes meet the server safely', async () => {
  const server = pretend();
  const game = { moves: ['e2e4'], result: null };
  server.put('games/g', game);
  const store = Store.create({ storage: { getItem: () => JSON.stringify({ docs: { 'games/g': game }, synced: { 'games/g': 1 }, queue: {}, local: {} }), setItem: () => {} } });
  store.update('games/g', { result: 'coral', how: 'resign' });
  server.put('games/g', { moves: ['e2e4', 'e7e5'], result: 'blue', how: 'checkmate' });
  store.attach(server.db);
  await settle();
  assert.strictEqual(server.docs['games/g'].data.result, 'blue');
  assert.strictEqual(store.get('games/g').result, 'blue');
  assert.strictEqual(server.writes.length, 0);
});
test('store: settings never sent from here give way; new games are created once', async () => {
  const server = pretend();
  server.put('settings/family', { names: { blue: 'A' } });
  const store = Store.create({ storage: { getItem: () => null, setItem: () => {} } });
  store.set('settings/family', { names: { blue: 'B' } });
  store.set('games/n', { moves: ['e2e4'], result: null });
  store.attach(server.db);
  await settle();
  assert.strictEqual(server.docs['settings/family'].data.names.blue, 'A');
  assert.deepStrictEqual(server.writes, [['set', 'games/n', 0]]);
  store.set('games/n', { moves: ['e2e4', 'e7e5'], result: null });
  await settle();
  assert.strictEqual(server.writes[1][0], 'update');
  assert.ok(server.writes[1][2] > 0, 'written on top of a revision');
});
