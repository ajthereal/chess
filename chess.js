/* Chess rules. Browser global `Chess`, or require() in node.
   Board: 64 squares, 0 = a8 ... 63 = h1. White pieces 'PNBRQK', black 'pnbrqk', empty ''. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Chess = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NAME = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
  const VALUE = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 };
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  const colorOf = p => (!p ? null : p === p.toUpperCase() ? 'w' : 'b');
  const typeOf = p => p.toUpperCase();
  const other = c => (c === 'w' ? 'b' : 'w');
  const sqName = i => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));
  const sqIndex = n => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
  const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

  function fromFEN(fen) {
    const [place, turn, castle, ep, half, full] = fen.trim().split(/\s+/);
    const b = [];
    for (const ch of place) {
      if (ch === '/') continue;
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) b.push('');
      else b.push(ch);
    }
    return {
      b, t: turn || 'w', c: !castle || castle === '-' ? '' : castle,
      ep: !ep || ep === '-' ? -1 : sqIndex(ep), h: Number(half || 0), f: Number(full || 1)
    };
  }
  const init = () => fromFEN(START_FEN);

  function toFEN(s) {
    let out = '';
    for (let r = 0; r < 8; r++) {
      let gap = 0;
      for (let f = 0; f < 8; f++) {
        const p = s.b[r * 8 + f];
        if (!p) { gap++; continue; }
        if (gap) { out += gap; gap = 0; }
        out += p;
      }
      if (gap) out += gap;
      if (r < 7) out += '/';
    }
    return `${out} ${s.t} ${s.c || '-'} ${s.ep >= 0 ? sqName(s.ep) : '-'} ${s.h} ${s.f}`;
  }

  /* Squares of the pieces of colour `by` that attack square i. */
  function attackers(b, i, by) {
    const f = i % 8, r = Math.floor(i / 8), out = [];
    const mine = t => (by === 'w' ? t : t.toLowerCase());
    const check = (F, R, t) => { if (onBoard(F, R) && b[R * 8 + F] === mine(t)) out.push(R * 8 + F); };
    const pawnRank = by === 'w' ? r + 1 : r - 1;
    check(f - 1, pawnRank, 'P'); check(f + 1, pawnRank, 'P');
    for (const [a, c] of KNIGHT) check(f + a, r + c, 'N');
    for (const [a, c] of DIAG.concat(ORTH)) check(f + a, r + c, 'K');
    const ray = (dirs, types) => {
      for (const [a, c] of dirs) {
        let F = f + a, R = r + c;
        while (onBoard(F, R)) {
          const p = b[R * 8 + F];
          if (p) { if (colorOf(p) === by && types.includes(typeOf(p))) out.push(R * 8 + F); break; }
          F += a; R += c;
        }
      }
    };
    ray(DIAG, 'BQ'); ray(ORTH, 'RQ');
    return out;
  }
  const attacked = (b, i, by) => attackers(b, i, by).length > 0;
  const kingSquare = (b, c) => b.indexOf(c === 'w' ? 'K' : 'k');
  const inCheck = (s, c = s.t) => {
    const k = kingSquare(s.b, c);
    return k >= 0 && attacked(s.b, k, other(c));
  };

  function pseudoMoves(s) {
    const out = [], b = s.b, me = s.t, op = other(me);
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p || colorOf(p) !== me) continue;
      const f = i % 8, r = Math.floor(i / 8), u = typeOf(p);
      const add = (to, extra) => out.push(Object.assign({ from: i, to }, extra));
      if (u === 'P') {
        const d = me === 'w' ? -1 : 1, lastRank = me === 'w' ? 0 : 7, startRank = me === 'w' ? 6 : 1;
        const push = to => {
          if (Math.floor(to / 8) === lastRank) for (const q of 'QRBN') add(to, { promo: q });
          else add(to);
        };
        const one = i + d * 8;
        if (onBoard(f, r + d) && !b[one]) {
          push(one);
          if (r === startRank && !b[one + d * 8]) add(one + d * 8, { dbl: true });
        }
        for (const a of [-1, 1]) {
          if (!onBoard(f + a, r + d)) continue;
          const to = (r + d) * 8 + f + a;
          if (b[to] && colorOf(b[to]) === op) push(to);
          else if (to === s.ep) add(to, { ep: true });
        }
      } else if (u === 'N' || u === 'K') {
        for (const [a, c] of u === 'N' ? KNIGHT : DIAG.concat(ORTH)) {
          if (!onBoard(f + a, r + c)) continue;
          const to = (r + c) * 8 + f + a;
          if (colorOf(b[to]) !== me) add(to);
        }
        const R = me === 'w' ? 7 : 0;
        if (u === 'K' && i === R * 8 + 4 && !inCheck(s, me)) {
          const rook = me === 'w' ? 'R' : 'r';
          if (s.c.includes(me === 'w' ? 'K' : 'k') && b[R * 8 + 7] === rook &&
              !b[R * 8 + 5] && !b[R * 8 + 6] && !attacked(b, R * 8 + 5, op)) add(R * 8 + 6, { castle: 'K' });
          if (s.c.includes(me === 'w' ? 'Q' : 'q') && b[R * 8] === rook &&
              !b[R * 8 + 3] && !b[R * 8 + 2] && !b[R * 8 + 1] && !attacked(b, R * 8 + 3, op)) add(R * 8 + 2, { castle: 'Q' });
        }
      } else {
        const dirs = u === 'B' ? DIAG : u === 'R' ? ORTH : DIAG.concat(ORTH);
        for (const [a, c] of dirs) {
          let F = f + a, R = r + c;
          while (onBoard(F, R)) {
            const to = R * 8 + F;
            if (!b[to]) add(to);
            else { if (colorOf(b[to]) === op) add(to); break; }
            F += a; R += c;
          }
        }
      }
    }
    return out;
  }

  /* Returns a new state. state.cap is the captured piece, if any. */
  function apply(s, m) {
    const b = s.b.slice(), p = b[m.from], me = s.t;
    const epSquare = m.to + (me === 'w' ? 8 : -8);
    const cap = m.ep ? b[epSquare] : b[m.to];
    b[m.to] = m.promo ? (me === 'w' ? m.promo : m.promo.toLowerCase()) : p;
    b[m.from] = '';
    if (m.ep) b[epSquare] = '';
    if (m.castle) {
      const R = me === 'w' ? 7 : 0;
      const [rf, rt] = m.castle === 'K' ? [7, 5] : [0, 3];
      b[R * 8 + rt] = b[R * 8 + rf];
      b[R * 8 + rf] = '';
    }
    let c = s.c;
    const strip = k => { c = c.replace(k, ''); };
    if (p === 'K') { strip('K'); strip('Q'); }
    if (p === 'k') { strip('k'); strip('q'); }
    for (const i of [m.from, m.to]) {
      if (i === 63) strip('K');
      if (i === 56) strip('Q');
      if (i === 7) strip('k');
      if (i === 0) strip('q');
    }
    let ep = -1;
    if (m.dbl) {
      const enemy = me === 'w' ? 'p' : 'P', f = m.to % 8;
      if ((f > 0 && b[m.to - 1] === enemy) || (f < 7 && b[m.to + 1] === enemy)) ep = (m.from + m.to) / 2;
    }
    return {
      b, t: other(me), c, ep,
      h: typeOf(p) === 'P' || cap ? 0 : s.h + 1,
      f: me === 'b' ? s.f + 1 : s.f, cap: cap || ''
    };
  }

  const legalMoves = s => pseudoMoves(s).filter(m => !inCheck(apply(s, m), s.t));

  function perft(s, depth) {
    if (depth === 0) return 1;
    let n = 0;
    for (const m of legalMoves(s)) n += depth === 1 ? 1 : perft(apply(s, m), depth - 1);
    return n;
  }

  const moveToUci = m => sqName(m.from) + sqName(m.to) + (m.promo ? m.promo.toLowerCase() : '');
  function uciToMove(s, uci) {
    if (!uci || uci.length < 4) return null;
    return legalMoves(s).find(m => moveToUci(m) === uci) || null;
  }

  function insufficient(b) {
    const rest = [];
    b.forEach((p, i) => { if (p && typeOf(p) !== 'K') rest.push({ t: typeOf(p), shade: (i % 8 + Math.floor(i / 8)) % 2 }); });
    if (rest.length === 0) return true;
    if (rest.length === 1) return rest[0].t === 'N' || rest[0].t === 'B';
    return rest.every(x => x.t === 'B' && x.shade === rest[0].shade);
  }

  const positionKey = s => s.b.join(',') + s.t + s.c + s.ep;

  /* san, plain English `text`, the next state and check flags for move m. */
  function describe(s, m, all) {
    all = all || legalMoves(s);
    const p = s.b[m.from], u = typeOf(p), next = apply(s, m);
    const replies = legalMoves(next), check = inCheck(next);
    let san, text;
    if (m.castle) {
      san = m.castle === 'K' ? 'O-O' : 'O-O-O';
      text = m.castle === 'K' ? 'Castles on the king side' : 'Castles on the queen side';
    } else {
      let dis = '';
      if (u !== 'P') {
        const same = all.filter(o => o.to === m.to && o.from !== m.from && s.b[o.from] === p);
        if (same.length) {
          const sameFile = same.some(o => o.from % 8 === m.from % 8);
          const sameRank = same.some(o => Math.floor(o.from / 8) === Math.floor(m.from / 8));
          dis = !sameFile ? sqName(m.from)[0] : !sameRank ? sqName(m.from)[1] : sqName(m.from);
        }
      }
      san = (u === 'P' ? (next.cap ? sqName(m.from)[0] : '') : u + dis) + (next.cap ? 'x' : '') + sqName(m.to) +
        (m.promo ? '=' + m.promo : '');
      const piece = NAME[u][0].toUpperCase() + NAME[u].slice(1);
      text = next.cap ? `${piece} takes ${NAME[typeOf(next.cap)]} on ${sqName(m.to)}` : `${piece} to ${sqName(m.to)}`;
      if (m.ep) text += ' (en passant)';
      if (m.promo) text += `, becomes a ${NAME[m.promo]}`;
    }
    const mate = check && !replies.length, stalemate = !check && !replies.length;
    if (mate) { san += '#'; text += ', checkmate'; }
    else if (check) { san += '+'; text += ', check'; }
    else if (stalemate) text += ', stalemate';
    return { san, text, next, check, mate, stalemate };
  }

  /* SAN list for a line of UCI moves starting at state s. */
  function sanLine(s, ucis) {
    const out = [];
    for (const u of ucis) {
      const m = uciToMove(s, u);
      if (!m) break;
      const d = describe(s, m);
      out.push(d.san);
      s = d.next;
    }
    return out;
  }

  /* null while the game goes on, else {winner: 'w'|'b'|null, how}. `seen` counts positionKey()s. */
  function outcome(s, seen) {
    if (!legalMoves(s).length) return inCheck(s) ? { winner: other(s.t), how: 'checkmate' } : { winner: null, how: 'stalemate' };
    if (seen && seen[positionKey(s)] >= 3) return { winner: null, how: 'repetition' };
    if (s.h >= 100) return { winner: null, how: 'fifty' };
    if (insufficient(s.b)) return { winner: null, how: 'material' };
    return null;
  }

  /* Replay a game from a list of UCI moves. Stops at the first illegal one. */
  function replay(ucis, start) {
    let s = start ? fromFEN(start) : init();
    const states = [s], hist = [], seen = { [positionKey(s)]: 1 };
    let result = null;
    for (const uci of ucis) {
      const all = legalMoves(s);
      const m = all.find(x => moveToUci(x) === uci);
      if (!m) break;
      const d = describe(s, m, all);
      hist.push({
        uci, san: d.san, text: d.text, color: s.t, piece: typeOf(s.b[m.from]), from: m.from, to: m.to,
        cap: d.next.cap ? typeOf(d.next.cap) : '', promo: m.promo || '', check: d.check, mate: d.mate, castle: m.castle || ''
      });
      s = d.next;
      states.push(s);
      const k = positionKey(s);
      seen[k] = (seen[k] || 0) + 1;
      result = outcome(s, seen);
    }
    return { states, state: s, hist, result };
  }

  return {
    NAME, VALUE, START_FEN, colorOf, typeOf, other, sqName, sqIndex, init, fromFEN, toFEN, attackers, attacked,
    kingSquare, inCheck, pseudoMoves, legalMoves, apply, perft, moveToUci, uciToMove, describe, sanLine,
    insufficient, positionKey, outcome, replay
  };
});
