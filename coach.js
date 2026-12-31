/* The coach: engine wrapper, game analysis, lesson facts and the lesson texts.
   Browser global `Coach`, or require() in node (pure parts). Needs chess.js. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./chess.js'));
  else root.Coach = factory(root.Chess);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  const VAL = C.VALUE;
  const MOVETIME = 500, DEPTH = 13, TIMEOUT = 20000;

  /* ---------- scores ---------- */

  /* Win chance (0-100) for the side the score belongs to. */
  function winPct(score) {
    if (score.mate !== undefined && score.mate !== null) return score.mate > 0 ? 100 : 0;
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1);
  }
  /* Engine scores are from the side to move; turn one into White's win chance. */
  const whiteWin = (score, turn) => (turn === 'w' ? winPct(score) : 100 - winPct(score));

  function parseInfo(line) {
    if (!line.startsWith('info ') || /\b(lowerbound|upperbound)\b/.test(line)) return null;
    const score = line.match(/\bscore (cp|mate) (-?\d+)/);
    const pv = line.match(/\bpv (.+)$/);
    if (!score || !pv) return null;
    const multipv = line.match(/\bmultipv (\d+)/);
    const out = { multipv: multipv ? Number(multipv[1]) : 1, pv: pv[1].trim().split(/\s+/) };
    out[score[1]] = Number(score[2]);
    return out;
  }

  /* ---------- static exchange evaluation ---------- */

  /* Best material the side to move can win by capturing on sq (never negative). */
  function exchange(s, sq) {
    if (!s.b[sq]) return 0;
    const captures = C.legalMoves(s).filter(m => m.to === sq && (!m.promo || m.promo === 'Q'));
    if (!captures.length) return 0;
    captures.sort((a, b) => VAL[C.typeOf(s.b[a.from])] - VAL[C.typeOf(s.b[b.from])]);
    const m = captures[0], next = C.apply(s, m);
    const gain = VAL[C.typeOf(next.cap)] + (m.promo ? VAL.Q - VAL.P : 0);
    return Math.max(0, gain - exchange(next, sq));
  }
  /* Material won or lost by playing capture m, in pawns. */
  function see(s, m) {
    const next = C.apply(s, m);
    let gain = next.cap ? VAL[C.typeOf(next.cap)] : 0;
    if (m.promo) gain += VAL[m.promo] - VAL.P;
    return gain - exchange(next, m.to);
  }

  /* ---------- themes ---------- */

  function isFork(s, m) {
    const next = C.apply(s, m), me = s.t, them = C.other(me);
    const value = VAL[C.typeOf(next.b[m.to])];
    let targets = 0;
    next.b.forEach((p, sq) => {
      if (C.colorOf(p) !== them || !C.attackers(next.b, sq, me).includes(m.to)) return;
      const t = C.typeOf(p);
      if (t === 'K') targets++;
      else if (t !== 'P' && (VAL[t] > value || !C.attackers(next.b, sq, them).length)) targets++;
    });
    return targets >= 2 && exchange(next, m.to) === 0;
  }

  const sqName = C.sqName;
  const officers = s => s.b.filter(p => p && !'PK'.includes(C.typeOf(p))).length;

  /* ctx: {before, after, best, reply, bestMate, replyMate, playedMate, ply, castled} */
  function classify(ctx) {
    const { before, after, best, reply } = ctx;
    if (ctx.bestMate > 0 && ctx.bestMate <= 3 && !ctx.playedMate) return 'missed-mate';
    if (ctx.replyMate > 0 && ctx.replyMate <= 3) return 'allowed-mate';
    if (reply && after.b[reply.to] && see(after, reply) >= 2) return 'hung-piece';
    if (best && before.b[best.to] && see(before, best) >= 2) return 'missed-capture';
    if (best && isFork(before, best)) return 'missed-fork';
    const file = C.kingSquare(after.b, before.t) % 8;
    if (ctx.ply > 20 && !ctx.castled && officers(before) > 4 && file >= 2 && file <= 5) return 'king-safety';
    if (ctx.ply < 16) return 'opening';
    if (officers(before) <= 4) return 'endgame';
    return 'better-plan';
  }

  const THEMES = {
    'missed-mate': {
      title: 'Finding checkmate',
      simple: { why: 'There was a checkmate waiting and the game went on. A checkmate ends the game at once, so it beats taking any piece.', habit: 'Look at every check first. Can the king get away?' },
      full: { why: 'A forced mate was on the board and a quieter move was chosen. When the enemy king has few squares, calculate every check to the end before looking at material.', habit: 'Checks first, then captures, then everything else.' }
    },
    'allowed-mate': {
      title: 'Keeping your king alive',
      simple: { why: 'This move gave the other side a way to checkmate. Your king needs a guard or a way to escape.', habit: 'Before you move, ask: can they checkmate me next?' },
      full: { why: 'The move allowed a forced mate. Before committing, check every check the opponent has in reply and follow it until your king is safe.', habit: 'After choosing a move, list their checks.' }
    },
    'hung-piece': {
      title: 'Pieces left to be taken',
      simple: { why: 'After this move one of your pieces could be taken for too little in return. Pieces are safest when a friend is guarding them.', habit: 'Before you let go of the piece, ask: what can take it?' },
      full: { why: 'The move let the opponent win material by force. Count attackers and defenders on the square, and check what the moved piece was guarding before it left.', habit: 'Blunder check: what is now loose or under-defended?' }
    },
    'missed-capture': {
      title: 'Free pieces',
      simple: { why: 'You could have won material here. Sometimes the other side leaves a present on the board.', habit: 'On your turn, ask: can I take something for free?' },
      full: { why: 'A winning capture was available. After each opponent move, check what it stopped defending before returning to your own plan.', habit: 'Ask what their last move left unguarded.' }
    },
    'missed-fork': {
      title: 'Forks',
      simple: { why: 'One of your pieces could have attacked two things at once. They can usually only save one of them.', habit: 'Look for one move that attacks two pieces.' },
      full: { why: 'A double attack was on offer. Loose pieces and an exposed king are the usual signs, and knights and queens are the usual tools.', habit: 'Two loose targets mean look for a fork.' }
    },
    'king-safety': {
      title: 'King safety',
      simple: { why: 'Your king was still in the middle, where it is easier to attack. Castling tucks it into a safer corner.', habit: 'Castle early, before the fighting gets close.' },
      full: { why: 'The king stayed uncastled into the middlegame and the position turned against it. Finish development and castle before opening the centre.', habit: 'Ask where your king will live before attacking.' }
    },
    'opening': {
      title: 'The first moves',
      simple: { why: 'The first moves get your knights and bishops out, fight for the middle and keep your king safe. Look at which of those the better move helps, or what it stops.', habit: 'Before each early move, ask: what do they want to do next?' },
      full: { why: 'Early moves are judged by development, the centre and king safety, but also by what they allow. Compare the two moves on those four points and see where yours fell short.', habit: 'Before a natural developing move, check what it allows.' }
    },
    'endgame': {
      title: 'Endgames',
      simple: { why: 'With only a few pieces left, your king and pawns become very important. There was a stronger move here.', habit: 'In the endgame, bring your king out to help.' },
      full: { why: 'In a thinned-out position each tempo counts. Activate the king and think about which pawn can promote and who gets there first.', habit: 'Count the race before pushing.' }
    },
    'better-plan': {
      title: 'Stronger moves',
      simple: { why: 'Your move was allowed, but there was a much stronger one. Good players look for a second idea before choosing.', habit: 'Found a good move? Look for a better one.' },
      full: { why: 'The position asked for more than the move played. Compare at least two candidate moves and picture the best reply to each.', habit: 'Two candidates, one reply each, then choose.' }
    }
  };

  /* ---------- analysis ---------- */

  const moveNumber = ply => Math.floor(ply / 2) + 1;
  const mateOf = line => (line && line.mate !== undefined ? line.mate : 0);

  function words(state, uci) {
    const m = C.uciToMove(state, uci);
    if (!m) return null;
    const d = C.describe(state, m);
    return { uci, san: d.san, text: d.text };
  }

  /* "That lets the bishop take your rook on a1" */
  function replyWords(state, move) {
    const d = C.describe(state, move);
    const piece = C.NAME[C.typeOf(state.b[move.from])];
    if (d.mate) return `That lets the ${piece} give checkmate on ${C.sqName(move.to)}`;
    if (d.next.cap) return `That lets the ${piece} take your ${C.NAME[C.typeOf(d.next.cap)]} on ${C.sqName(move.to)}`;
    if (d.check) return `That lets the ${piece} give check from ${C.sqName(move.to)}`;
    return `They can answer ${piece} to ${C.sqName(move.to)}, and there is something stronger for you`;
  }

  /* Moves within 6 win% of the best (only mating moves when the best one mates). */
  function goodMoves(lines) {
    if (!lines.length) return [];
    const top = winPct(lines[0]);
    return lines.filter(l => top - winPct(l) <= 6 && (!(mateOf(lines[0]) > 0) || mateOf(l) > 0)).map(l => l.pv[0]);
  }

  /* evals[i] = {lines:[{pv,cp|mate}]} or {end:{winner,how}} for the position after i moves. */
  function analyse(ucis, evals) {
    const game = C.replay(ucis);
    const n = game.hist.length;
    const white = [];
    for (let i = 0; i <= n; i++) {
      const e = evals[i];
      if (e.end) white.push(e.end.winner === 'w' ? 100 : e.end.winner === 'b' ? 0 : 50);
      else white.push(whiteWin(e.lines[0], game.states[i].t));
    }
    const sides = { w: [], b: [] };
    const castled = { w: false, b: false };
    for (let ply = 0; ply < n; ply++) {
      const h = game.hist[ply], side = h.color, state = game.states[ply];
      const lines = evals[ply].lines || [];
      const before = side === 'w' ? white[ply] : 100 - white[ply];
      const after = side === 'w' ? white[ply + 1] : 100 - white[ply + 1];
      const isBest = lines.length > 0 && lines[0].pv[0] === h.uci;
      if (h.castle) castled[side] = true;
      const loss = isBest || h.mate ? 0 : Math.max(0, before - after);
      sides[side].push({ ply, h, state, lines, before, after, loss, isBest, castled: castled[side] });
    }

    const moments = [];
    for (const side of ['w', 'b']) {
      sides[side]
        .filter(x => x.loss >= 12 && x.before >= 8 && x.after <= 92 && x.lines.length)
        .sort((a, b) => b.loss - a.loss)
        .slice(0, 3)
        .forEach(x => {
          const moment = buildMoment(x, game, evals);
          if (moment) moments.push(moment);
        });
    }
    moments.sort((a, b) => a.ply - b.ply);

    const summary = {};
    for (const side of ['w', 'b']) {
      summary[side] = {
        strong: sides[side].filter(x => x.loss < 5).length,
        total: sides[side].length,
        good: goodMoment(sides[side]),
        worst: worstMove(sides[side])
      };
    }
    return { v: 2, plies: n, evals: white.map(Math.round), moments, summary };
  }

  function buildMoment(x, game, evals) {
    const { ply, h, state, lines } = x;
    const after = game.states[ply + 1];
    const next = evals[ply + 1];
    const replyLine = next.lines && next.lines[0];
    const bestUci = lines[0].pv[0];
    const best = C.uciToMove(state, bestUci);
    const reply = replyLine ? C.uciToMove(after, replyLine.pv[0]) : null;
    if (!best || bestUci === h.uci) return null;
    const theme = classify({
      before: state, after, best, reply, ply, castled: x.castled,
      bestMate: mateOf(lines[0]),
      replyMate: mateOf(replyLine),
      playedMate: h.mate || (mateOf(replyLine) < 0 && mateOf(replyLine) >= -3)
    });
    return {
      ply, side: h.color, fen: C.toFEN(state), theme, loss: Math.round(x.loss),
      played: { uci: h.uci, san: h.san, text: h.text },
      best: words(state, bestUci),
      reply: reply ? Object.assign(words(after, replyLine.pv[0]), { effect: replyWords(after, reply) }) : null,
      good: goodMoves(lines).filter(u => u !== h.uci),
      facts: {
        stopsMate: mateOf(replyLine) === 1 && !canMate(C.apply(state, best)),
        before: Math.round(x.before), after: Math.round(x.after),
        bestMate: Math.max(0, mateOf(lines[0])), replyMate: Math.max(0, mateOf(replyLine)),
        best: moveFacts(state, best), reply: reply ? moveFacts(after, reply) : null,
        king: sqName(C.kingSquare(state.b, state.t))
      },
      phase: officers(state) <= 4 ? 'endgame' : ply < 16 ? 'opening' : 'middlegame'
    };
  }

  const canMate = s => C.legalMoves(s).some(m => C.describe(s, m).mate);

  /* What a move does, worked out from the board alone. */
  function moveFacts(s, m) {
    const next = C.apply(s, m), me = s.t, them = C.other(me);
    const type = C.typeOf(s.b[m.from]), d = C.describe(s, m);
    const out = {};
    if (d.mate) out.mate = true;
    else if (d.check) out.check = true;
    if (next.cap) { out.cap = C.NAME[C.typeOf(next.cap)]; out.gain = see(s, m); }
    if (m.castle) out.castle = true;
    if (isFork(s, m)) {
      out.fork = [];
      next.b.forEach((p, sq) => {
        if (C.colorOf(p) !== them || !C.attackers(next.b, sq, me).includes(m.to)) return;
        const t = C.typeOf(p);
        if (t === 'K' || (t !== 'P' && (VAL[t] > VAL[type] || !C.attackers(next.b, sq, them).length))) out.fork.push(C.NAME[t]);
      });
    }
    /* was it about to be taken, and is it safe now? */
    const threatened = (b, sq, piece) => {
      const by = C.attackers(b, sq, them);
      return by.length > 0 && (!C.attackers(b, sq, me).length || by.some(a => VAL[C.typeOf(b[a])] < VAL[piece]));
    };
    if (type !== 'K' && type !== 'P' && threatened(s.b, m.from, type) && !threatened(next.b, m.to, type)) out.rescue = C.NAME[type];
    for (let sq = 0; sq < 64 && !out.guard; sq++) {
      const p = s.b[sq];
      if (sq === m.from || C.colorOf(p) !== me || C.typeOf(p) === 'K') continue;
      if (C.attackers(s.b, sq, them).length && !C.attackers(s.b, sq, me).length && C.attackers(next.b, sq, me).includes(m.to)) {
        out.guard = { piece: C.NAME[C.typeOf(p)], square: sqName(sq) };
      }
    }
    const home = me === 'w' ? 7 : 0;
    if ((type === 'N' || type === 'B') && Math.floor(m.from / 8) === home) out.develop = true;
    if (type === 'P' && ['d4', 'e4', 'd5', 'e5'].includes(sqName(m.to))) out.centre = true;
    return out;
  }

  function worstMove(list) {
    let pick = null;
    for (const x of list) if (x.loss >= 5 && x.lines.length && (!pick || x.loss > pick.loss)) pick = x;
    if (!pick) return null;
    const best = words(pick.state, pick.lines[0].pv[0]);
    return best ? { ply: pick.ply, played: { uci: pick.h.uci, san: pick.h.san, text: pick.h.text }, best, facts: moveFacts(pick.state, C.uciToMove(pick.state, best.uci)) } : null;
  }

  /* One true good thing about this side's play. */
  function goodMoment(list) {
    const at = (kind, x) => ({
      kind, ply: x.ply, move: moveNumber(x.ply), san: x.h.san, text: x.h.text
    });
    const mate = list.find(x => x.h.mate);
    if (mate) return at('mate', mate);
    let pick = null, size = 1.5;
    for (const x of list) {
      if (!x.h.cap || x.loss >= 5) continue;
      const gain = see(x.state, C.uciToMove(x.state, x.h.uci));
      if (gain > size) { pick = x; size = gain; }
    }
    if (pick) return Object.assign(at('capture', pick), { gain: size });
    let gap = 15;
    for (const x of list) {
      if (!x.isBest || x.lines.length < 2) continue;
      const d = winPct(x.lines[0]) - winPct(x.lines[1]);
      if (d >= gap) { pick = x; gap = d; }
    }
    if (pick) return at('only', pick);
    let run = [], longest = [];
    for (const x of list) {
      if (x.loss < 5) { run.push(x); if (run.length > longest.length) longest = run.slice(); }
      else run = [];
    }
    if (longest.length >= 2) {
      const end = longest[longest.length - 1];
      return Object.assign(at('run', longest[0]), { last: moveNumber(end.ply), count: longest.length, lastSan: end.h.san, lastText: end.h.text });
    }
    const solid = list.find(x => x.loss < 5);
    if (solid) return at('solid', solid);
    return list.length ? Object.assign(at('played', list[0]), { count: list.length }) : { kind: 'played', count: 0 };
  }

  /* ---------- words ---------- */

  /* "Bishop takes knight on f6, check" -> "took their knight on f6 with your bishop" (past) or "take ..." (base).
     mine / theirs say whose pieces are meant; check and mate are left to the caller. */
  function phrase(text, past, mine, theirs) {
    mine = mine || 'your'; theirs = theirs || 'their';
    const bare = text.replace(/, (check|checkmate|stalemate)$/, '');
    let m = bare.match(/^Castles on the (king|queen) side/);
    if (m) return `${past ? 'castled' : 'castle'} on the ${m[1]} side`;
    const made = (bare.match(/, becomes a (\w+)/) || [])[1];
    const tail = made ? ` and ${past ? 'made' : 'make'} it a ${made}` : '';
    m = bare.match(/^(\w+) takes (\w+) on ([a-h][1-8])/);
    if (m) return `${past ? 'took' : 'take'} ${theirs} ${m[2]} on ${m[3]} with ${mine} ${m[1].toLowerCase()}${tail}`;
    m = bare.match(/^(\w+) to ([a-h][1-8])/);
    if (m) return `${past ? 'moved' : 'move'} ${mine} ${m[1].toLowerCase()} to ${m[2]}${tail}`;
    return bare.toLowerCase();
  }
  const said = (move, past, mine, theirs) => `${phrase(move.text, past, mine, theirs)} (${move.san})`;
  const worth = n => (n <= 1 ? 'a pawn' : `about ${n} pawns`);
  const list = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

  /* Why a move is good, finishing the sentence "... which". */
  function because(f) {
    if (f.mate) return 'would be checkmate';
    if (f.fork) return `would attack their ${list(f.fork)} at the same time`;
    if (f.cap && f.gain > 0) return `would win material worth ${worth(f.gain)}`;
    if (f.rescue) return `would get your ${f.rescue} out of danger`;
    if (f.castle) return 'would put your king somewhere safer';
    if (f.guard) return `would protect your ${f.guard.piece} on ${f.guard.square}`;
    if (f.check) return 'would give check and make them answer you';
    if (f.cap) return `would trade off their ${f.cap}`;
    if (f.develop) return 'would bring a new piece into the game';
    if (f.centre) return 'would fight for the middle of the board';
    return 'would have kept more of your chances';
  }

  const standing = pct => (pct >= 80 ? 'you were winning' : pct >= 60 ? 'you were ahead' : pct > 40 ? 'it was about even' : pct > 20 ? 'they were ahead' : 'they were winning');
  const ordinal = n => ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n] || `${n}th`;

  function goodText(g) {
    const move = { text: g.text, san: g.san };
    switch (g.kind) {
      case 'mate': return `On move ${g.move} you ${said(move, true)}, and that was checkmate. Their king had no way out.`;
      case 'capture': return `On move ${g.move} you ${said(move, true)}. That won you material worth ${worth(g.gain)}.`;
      case 'only': return `On move ${g.move} you ${said(move, true)}. It was clearly the best move there; every other choice was much weaker.`;
      case 'run': return `From move ${g.move} to move ${g.last} you played ${g.count} strong moves in a row. It started when you ${said(move, true)} and ran until you ${said({ text: g.lastText, san: g.lastSan }, true)}.`;
      case 'solid': return `On move ${g.move} you ${said(move, true)}. The move checker was happy with that one.`;
      default:
        if (!g.count) return 'You did not get a move in this game.';
        return g.count === 1 ? `You made your first move: you ${said(move, true)}.` : `You stayed in for ${g.count} moves, starting when you ${said(move, true)}. Every one is practice.`;
    }
  }

  /* The slip itself: what was played, what it allowed or missed, and what was better. */
  function slipText(m) {
    const f = m.facts, n = moveNumber(m.ply);
    const better = `Better was to ${said(m.best)}, which ${f.stopsMate ? 'would have stopped that checkmate' : because(f.best)}.`;
    const out = [`On move ${n} you ${said(m.played, true)}.`];
    const answer = () => said(m.reply, false, 'their', 'your');
    switch (m.theme) {
      case 'missed-mate':
        out.push(f.bestMate <= 1 ? `There was a checkmate right there: you could ${said(m.best)}.`
          : `You could ${said(m.best)} instead, and checkmate follows in ${f.bestMate} moves.`);
        break;
      case 'allowed-mate':
        out.push(f.replyMate <= 1 ? `That let them ${answer()}, which is checkmate.` : `That let them ${answer()}, the start of a checkmate in ${f.replyMate} moves.`, better);
        break;
      case 'hung-piece':
        out.push(`That let them ${answer()} and win material${f.reply && f.reply.gain > 0 ? ` worth ${worth(f.reply.gain)}` : ''}.`, better);
        break;
      case 'missed-capture':
        out.push(`You could ${said(m.best)} instead and come out ahead by ${worth(f.best.gain)}.`);
        break;
      case 'missed-fork':
        out.push(`You could ${said(m.best)} instead and attack their ${list(f.best.fork || ['pieces'])} at the same time.`);
        break;
      default:
        if (m.theme === 'king-safety') out.push(`Your king was still on ${f.king} and had not castled.`);
        out.push(better);
        if (m.reply && f.reply && (f.reply.cap || f.reply.check || f.reply.fork)) out.push(`After your move they could ${answer()}.`);
    }
    const was = standing(f.before), now = standing(f.after);
    if (was !== now) out.push(`Before that move ${was}; after it ${now}.`);
    return out.join(' ');
  }

  function themeCounts(moments) {
    const out = {};
    for (const m of moments) out[m.theme] = (out[m.theme] || 0) + 1;
    return out;
  }

  function talk(analysis, players, names, level) {
    const top = analysis.moments.slice().sort((a, b) => b.loss - a.loss)[0];
    if (top) {
      const colour = top.side === 'w' ? 'White' : 'Black';
      const why = top.facts.stopsMate ? 'would have stopped the checkmate' : because(top.facts.best).replace(/\byour\b/g, 'their');
      return {
        ply: top.ply,
        question: `${names[players[top.side]]} had ${colour} here, on move ${moveNumber(top.ply)}, and ${said(top.played, true, 'their', 'the')}. What would you two try instead, and why?`,
        answer: `A stronger choice was to ${said(top.best, false, 'the', 'the')}. It ${why}. The idea to remember: ${THEMES[top.theme].simple.habit}`
      };
    }
    const ply = Math.floor(analysis.plies / 2);
    const pct = analysis.evals[ply];
    return {
      ply,
      question: `Look at the position after move ${Math.ceil(ply / 2)} together. Which side would you rather play, and why?`,
      answer: Math.abs(pct - 50) < 8 ? 'The move checker thinks it was about even.'
        : `The move checker prefers ${pct > 50 ? 'White' : 'Black'} here.`
    };
  }

  /* The lesson, made only of computed facts. players = {w:id, b:id};
     opts = {level: {id: 'simple'|'full'}, earlier: {id: {theme: games before this one where it came up}}, winner, how} */
  function standardNotes(analysis, players, names, opts) {
    const o = opts || {}, level = o.level || {}, earlier = o.earlier || {};
    const top = analysis.moments.slice().sort((a, b) => b.loss - a.loss)[0];
    let headline = 'A steady game, with a few things to keep doing';
    if (o.winner && o.how === 'checkmate') headline = `${names[o.winner]} finished it with checkmate on move ${moveNumber(analysis.plies - 1)}`;
    else if (top) headline = `The game turned on move ${moveNumber(top.ply)}`;
    const out = { headline, talk: talk(analysis, players, names, level) };
    for (const side of ['w', 'b']) {
      const who = players[side], lv = level[who] === 'simple' ? 'simple' : 'full';
      const mine = analysis.moments.filter(m => m.side === side).sort((a, b) => b.loss - a.loss);
      const summary = analysis.summary[side];
      const n = out[who] = { well: goodText(summary.good), work: '', about: '', habit: 'Keep checking what the other side can do before you move.' };
      if (mine.length) {
        const m = mine[0], theme = THEMES[m.theme];
        n.work = slipText(m);
        const before = (earlier[who] || {})[m.theme] || 0;
        if (before) n.work += ` This is the ${ordinal(before + 1)} game where "${theme.title.toLowerCase()}" has come up.`;
        n.about = theme[lv].why;
        n.habit = theme[lv].habit;
      } else if (summary.worst) {
        const w = summary.worst;
        n.work = `No big slips this time. The move to look at again is move ${moveNumber(w.ply)}, where you ${said(w.played, true)}. Better was to ${said(w.best)}, which ${because(w.facts)}.`;
      } else n.work = summary.total ? 'No slips to report: every move you made was close to the best the move checker could find.' : 'Play a few moves and there will be something to work on.';
    }
    return out;
  }

  /* Easier puzzles first for the young player. */
  function difficulty(m) {
    const order = ['missed-mate', 'missed-capture', 'missed-fork', 'allowed-mate', 'hung-piece', 'king-safety', 'opening', 'endgame', 'better-plan'];
    return m.theme === 'missed-mate' && m.best.san.endsWith('#') ? -1 : order.indexOf(m.theme);
  }

  /* ---------- the computer opponent ---------- */

  /* Stockfish's own Skill Level 0 is still far too strong for a beginner, so the two easy levels also
     play a random legal move now and then, and otherwise pick among the engine's top lines.
     The other levels play the engine's own move, weakened by its Skill Level. */
  const LEVELS = {
    beginner: { name: 'Beginner', about: 'Makes lots of mistakes. Good for learning the moves.', depth: 1, movetime: 1000, skill: 0, multipv: 3, randomChance: 0.38, weights: [1, 1, 1], minThinkMs: 900 },
    easy: { name: 'Easy', about: 'Takes free pieces, but still slips up.', depth: 2, movetime: 1000, skill: 0, multipv: 3, randomChance: 0.15, weights: [3, 2, 1], minThinkMs: 800 },
    medium: { name: 'Medium', about: 'Plays like a friendly club player.', depth: 8, movetime: 400, skill: 6, multipv: 1, randomChance: 0, weights: null, minThinkMs: 700 },
    hard: { name: 'Hard', about: 'Strong. Punishes loose pieces.', depth: 14, movetime: 700, skill: 15, multipv: 1, randomChance: 0, weights: null, minThinkMs: 600 },
    expert: { name: 'Expert', about: 'Full strength. Very hard to beat.', depth: 30, movetime: 1000, skill: 20, multipv: 1, randomChance: 0, weights: null, minThinkMs: 600 }
  };
  const LEVEL_IDS = Object.keys(LEVELS);

  /* The computer's move. lines: engine lines [{pv}], legal: the legal moves (UCI), rand: () => [0,1),
     best: the engine's own bestmove. Always a legal move, or null when there is none. */
  function chooseBotMove(lines, legal, level, rand, best) {
    rand = rand || Math.random;
    legal = (legal || []).filter(Boolean);
    if (!legal.length) return null;
    const ok = new Set(legal);
    const any = () => legal[Math.min(legal.length - 1, Math.floor(rand() * legal.length))];
    if (level.randomChance && rand() < level.randomChance) return any();
    if (level.weights) {
      const options = [];
      for (const l of lines || []) {
        const u = l && l.pv && l.pv[0];
        if (u && ok.has(u) && !options.includes(u)) options.push(u);
        if (options.length >= level.weights.length) break;
      }
      if (options.length) {
        const w = options.map((_, i) => level.weights[i]);
        let r = rand() * w.reduce((a, b) => a + b, 0);
        for (let i = 0; i < options.length; i++) { r -= w[i]; if (r < 0) return options[i]; }
        return options[options.length - 1];
      }
    }
    if (best && ok.has(best)) return best;
    const first = (lines || []).find(l => l && l.pv && ok.has(l.pv[0]));
    return first ? first.pv[0] : any();
  }

  /* Taking back in a game against the computer goes back to the human's turn, undoing the
     computer's reply too. Returns the new number of moves, or -1 when there is nothing to take back. */
  function botUndoTarget(plies, humanColour) {
    const humanToMove = (plies % 2 === 0) === (humanColour === 'w');
    const target = humanToMove ? plies - 2 : plies - 1;
    return target >= (humanColour === 'w' ? 0 : 1) ? target : -1;
  }

  /* Games between the two players only: games against the computer never count here. */
  const isDuel = g => !!g && g.mode !== 'computer';
  function duelTally(games) {
    const t = { blue: 0, coral: 0, draw: 0 };
    for (const g of games) if (isDuel(g) && g.result && t[g.result] !== undefined) t[g.result]++;
    return t;
  }
  /* Finished games against the computer, by the human who played. */
  function botRecord(games) {
    const out = { blue: { played: 0, won: 0, lost: 0, drawn: 0 }, coral: { played: 0, won: 0, lost: 0, drawn: 0 } };
    for (const g of games) {
      if (!g || g.mode !== 'computer' || !g.bot || !g.result || !out[g.bot.side]) continue;
      const human = g.bot.side === 'blue' ? 'coral' : 'blue', r = out[human];
      r.played++;
      if (g.result === 'draw') r.drawn++;
      else if (g.result === human) r.won++;
      else r.lost++;
    }
    return out;
  }

  /* ---------- engine ---------- */

  class Engine {
    /* makeWorker(url) is for tests; the browser uses a real Worker */
    constructor(url, timeout, makeWorker) {
      this.url = url || './stockfish.js';
      this.timeout = timeout || TIMEOUT;
      this.makeWorker = makeWorker || null;
      this.worker = null;
      this.chain = Promise.resolve();
      this.onLine = null;
      this.onFail = null;
    }

    /* Send commands and wait for a line that `done` accepts. Silence for `timeout` ms is a failure. */
    ask(commands, done) {
      return new Promise((resolve, reject) => {
        let timer = null;
        const finish = (fn, value) => {
          clearTimeout(timer);
          this.onLine = this.onFail = null;
          fn(value);
        };
        const fail = why => { this.kill(); finish(reject, new Error(why)); };
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => fail('engine timeout'), this.timeout); };
        this.onFail = () => fail('engine failed');
        this.onLine = line => { arm(); if (done(line)) finish(resolve, line); };
        arm();
        try { commands.forEach(c => this.worker.postMessage(c)); }
        catch (e) { fail('engine failed'); }
      });
    }

    async start() {
      if (this.worker) return;
      this.worker = this.makeWorker ? this.makeWorker(this.url) : new Worker(this.url);
      this.worker.onmessage = e => { if (this.onLine) this.onLine(String(e.data)); };
      this.worker.onerror = e => { if (e.preventDefault) e.preventDefault(); if (this.onFail) this.onFail(); };
      await this.ask(['uci'], l => l === 'uciok');
      await this.ask(['setoption name MultiPV value 3', 'isready'], l => l === 'readyok');
    }

    kill() {
      if (this.worker) this.worker.terminate();
      this.worker = null;
    }

    /* Run one job after the ones already asked for. */
    queue(run) {
      const result = this.chain.then(run);
      this.chain = result.catch(() => {});
      return result;
    }

    /* One search, not queued: {best, lines}. opts.options are UCI options set first, e.g. {'Skill Level': 5}. */
    async go(fen, o) {
      await this.start();
      const set = Object.keys(o.options || {}).map(k => `setoption name ${k} value ${o.options[k]}`);
      if (set.length) await this.ask(set.concat('isready'), l => l === 'readyok');
      const lines = [];
      let best = null;
      await this.ask([`position fen ${fen}`, `go depth ${o.depth} movetime ${o.movetime}`], l => {
        const info = parseInfo(l);
        if (info) lines[info.multipv - 1] = info;
        if (!l.startsWith('bestmove')) return false;
        best = l.split(/\s+/)[1] || null;
        return true;
      });
      return { best: best && best !== '(none)' ? best : null, lines: lines.filter(Boolean) };
    }

    /* Best lines for a position, one search at a time. */
    search(fen, opts) {
      const o = Object.assign({ depth: DEPTH, movetime: MOVETIME }, opts);
      return this.queue(async () => {
        const out = (await this.go(fen, o)).lines;
        if (!out.length) throw new Error('engine gave no lines');
        return out;
      });
    }

    /* The engine's own move and its lines, for the computer opponent. */
    think(fen, opts) {
      const o = Object.assign({ depth: DEPTH, movetime: MOVETIME }, opts);
      return this.queue(() => this.go(fen, o));
    }

    /* Set a UCI option, in turn with the searches. */
    option(name, value) {
      return this.queue(async () => {
        await this.start();
        await this.ask([`setoption name ${name} value ${value}`, 'isready'], l => l === 'readyok');
      });
    }

    /* Analyse a whole game. opts: {onProgress(i, total), cancelled()} -> analysis, or null if cancelled. */
    async analyseGame(ucis, opts) {
      const o = opts || {};
      const game = C.replay(ucis);
      const evals = [];
      const total = game.states.length;
      for (let i = 0; i < total; i++) {
        if (o.cancelled && o.cancelled()) return null;
        if (o.onProgress) o.onProgress(i + 1, total);
        const s = game.states[i];
        const end = i === total - 1 && game.result ? game.result : C.outcome(s);
        evals.push(end ? { end } : { lines: await this.search(C.toFEN(s)) });
      }
      return analyse(ucis, evals);
    }
  }

  return {
    winPct, whiteWin, parseInfo, exchange, see, isFork, classify, analyse, goodMoves, goodText, goodMoment,
    replyWords, standardNotes, themeCounts, difficulty, moveNumber, moveFacts, phrase, because, slipText, ordinal,
    THEMES, Engine, LEVELS, LEVEL_IDS, chooseBotMove, botUndoTarget, isDuel, duelTally, botRecord
  };
});
