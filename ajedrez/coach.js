// El entrenador: clasifica cada jugada y explica en español POR QUÉ es buena o mala.
import { Chess } from './vendor/chess.js';

export const PIECE = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey' };
const FEM = { r: true, q: true };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const tu = (t) => `tu ${PIECE[t]}`;
const el = (t) => `${FEM[t] ? 'la' : 'el'} ${PIECE[t]}`;

export const CLASSES = {
  best: { label: 'Mejor jugada', icon: '★' },
  excellent: { label: 'Excelente', icon: '!' },
  good: { label: 'Buena', icon: '✓' },
  inaccuracy: { label: 'Imprecisión', icon: '?!' },
  mistake: { label: 'Error', icon: '?' },
  blunder: { label: 'Error grave', icon: '??' },
};

// Notación española: C caballo, A alfil, T torre, D dama, R rey.
export const es = (san) => String(san).replace(/[NBRQK]/g, (c) => ({ N: 'C', B: 'A', R: 'T', Q: 'D', K: 'R' }[c]));

export const uciToObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export function toCp(e) {
  if (!e) return 0;
  if (e.cp != null) return e.cp;
  if (e.mate != null) return e.mate > 0 ? 10000 - e.mate * 10 : -10000 - e.mate * 10;
  return 0;
}

// Probabilidad de ganar (0-100) a partir de centipeones, desde las blancas.
export function winPct(cp) {
  const c = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function moveAccuracy(loss) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

export function classify(loss, isBest) {
  if (isBest) return 'best';
  if (loss < 2) return 'excellent';
  if (loss < 5) return 'good';
  if (loss < 10) return 'inaccuracy';
  if (loss < 20) return 'mistake';
  return 'blunder';
}

// Posición terminada (mate, ahogado, tablas): no hace falta el motor.
export function terminalEval(fen) {
  const c = new Chess(fen);
  if (!c.isGameOver()) return null;
  if (c.isCheckmate()) return { best: null, pv: [], mate: null, cp: c.turn() === 'w' ? -10000 : 10000 };
  return { best: null, pv: [], mate: null, cp: 0 };
}

export function pvSan(fen, pv, n = 4) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, n)) {
    try { out.push(es(c.move(uciToObj(u)).san)); } catch { break; }
  }
  return out;
}

// "12. Cf3 Cc6 13. d4" a partir de una línea del motor.
export function lineText(fen, pv, n = 5) {
  const sans = pvSan(fen, pv, n);
  let num = Number(fen.split(' ')[5]) || 1;
  let white = fen.split(' ')[1] === 'w';
  const parts = [];
  sans.forEach((s, i) => {
    if (white) parts.push(`${num}. ${s}`);
    else parts.push(i === 0 ? `${num}… ${s}` : s);
    if (!white) num++;
    white = !white;
  });
  return parts.join(' ');
}

// Piezas de `color` atacadas y sin defensa (o atacadas por una pieza de menos valor).
function hanging(board, color) {
  const opp = color === 'w' ? 'b' : 'w';
  const out = [];
  for (const row of board.board()) {
    for (const p of row) {
      if (!p || p.color !== color || p.type === 'k') continue;
      const atk = board.attackers(p.square, opp);
      if (!atk.length) continue;
      const def = board.attackers(p.square, color);
      const minAtk = Math.min(...atk.map((s) => VAL[board.get(s).type]));
      if (!def.length || minAtk < VAL[p.type]) out.push({ sq: p.square, type: p.type, defended: def.length > 0 });
    }
  }
  return out.sort((a, b) => VAL[b.type] - VAL[a.type]);
}

// before / after: evaluaciones del motor antes y después de la jugada.
export function review({ fenBefore, uci, before, after }) {
  const board = new Chess(fenBefore);
  const mover = board.turn();
  const persp = mover === 'w' ? 1 : -1;
  const castleRights = fenBefore.split(' ')[2];
  const mv = board.move(uciToObj(uci));
  const cpB = toCp(before) * persp;
  const cpA = toCp(after) * persp;
  const loss = Math.max(0, winPct(cpB) - winPct(cpA));
  const isBest = !!before.best && before.best === uci;
  const cls = classify(loss, isBest);
  const bestSan = before.best ? pvSan(fenBefore, [before.best], 1)[0] : null;
  const notes = [];
  const bad = loss >= 8;
  const givesMate = board.isCheckmate();
  const mateAgainst = after.mate != null && after.mate * persp < 0;
  const hadMate = before.mate != null && before.mate * persp > 0;
  const keepsMate = after.mate != null && after.mate * persp > 0;
  const mentioned = new Set();

  if (givesMate) notes.push('¡Jaque mate! Partida ganada.');
  else if (mateAgainst) {
    const rep = pvSan(board.fen(), after.pv, 1)[0];
    notes.push(`¡Cuidado! Esta jugada permite al rival dar mate en ${Math.abs(after.mate)}${rep ? `, empezando por ${rep}` : ''}.`);
  }
  if (!givesMate && hadMate && !keepsMate) {
    notes.push(`Tenías mate en ${before.mate * persp} empezando por ${bestSan}. Antes de mover, revisa siempre jaques y capturas.`);
  }

  // ¿Qué gana el rival con su mejor respuesta?
  if (!givesMate && !mateAgainst && bad && after.pv[0]) {
    const rb = new Chess(board.fen());
    let rep = null;
    try { rep = rb.move(uciToObj(after.pv[0])); } catch { rep = null; }
    if (rep && rep.captured) {
      mentioned.add(rep.to);
      if (rep.to === mv.to) notes.push(`${cap(tu(rep.captured))} en ${rep.to} se queda sin protección suficiente: el rival responde ${es(rep.san)} y gana material.`);
      else notes.push(`Tras tu jugada, el rival responde ${es(rep.san)} y se come ${tu(rep.captured)} de ${rep.to}.`);
    } else if (rep && rep.san.includes('+')) {
      notes.push(`El rival puede responder ${es(rep.san)} con jaque y su posición mejora mucho.`);
    } else if (rep) {
      const threats = hanging(rb, mover).filter((h) => h.type !== 'p');
      if (threats.length >= 2) notes.push(`El rival responde ${es(rep.san)} y ataca dos piezas a la vez (${threats.slice(0, 2).map((t) => `${tu(t.type)} de ${t.sq}`).join(' y ')}).`);
      else if (threats.length === 1) notes.push(`El rival responde ${es(rep.san)} y ataca ${tu(threats[0].type)} de ${threats[0].sq}.`);
      else notes.push(`La respuesta fuerte del rival es ${es(rep.san)}.`);
    }
  }

  // ¿Dejó escapar material?
  if (!givesMate && !hadMate && bad && before.best && !isBest) {
    const bb = new Chess(fenBefore);
    const bm = bb.move(uciToObj(before.best));
    if (bm.captured && !mv.captured) notes.push(`Dejaste escapar material: con ${es(bm.san)} te comías ${el(bm.captured)} rival.`);
  }

  if (['inaccuracy', 'mistake', 'blunder'].includes(cls) && bestSan && !hadMate) {
    notes.push(`Mejor era ${bestSan}. Línea: ${lineText(fenBefore, before.pv, 5)}.`);
  }

  // Piezas que quedan colgando
  if (!givesMate && loss >= 5) {
    const h = hanging(board, mover).find((x) => !mentioned.has(x.sq));
    if (h) notes.push(`Ojo: ${tu(h.type)} en ${h.sq} está atacad${FEM[h.type] ? 'a' : 'o'} ${h.defended ? 'por una pieza de menos valor' : 'y sin defensa'}.`);
  }

  // Consejos de apertura
  const moveNo = Number(fenBefore.split(' ')[5]) || 1;
  if (moveNo <= 6 && mv.piece === 'q' && loss >= 2) {
    notes.push('Consejo: sacar la dama muy pronto permite al rival atacarla mientras desarrolla sus piezas. Saca antes caballos y alfiles.');
  }
  const canCastle = mover === 'w' ? /[KQ]/.test(castleRights) : /[kq]/.test(castleRights);
  if (moveNo <= 15 && mv.piece === 'k' && !/[kq]/.test(mv.flags) && canCastle) {
    notes.push('Consejo: mover el rey sin enrocar te quita el enroque y deja al rey más expuesto.');
  }

  if (!notes.length) {
    notes.push({
      best: '¡Has encontrado la mejor jugada!',
      excellent: 'Muy buena jugada, casi tan precisa como la mejor.',
      good: `Jugada correcta.${bestSan ? ` Lo más preciso era ${bestSan}.` : ''}`,
      inaccuracy: `Hay algo mejor: ${bestSan}.`,
      mistake: `Esta jugada empeora tu posición. Mejor era ${bestSan}.`,
      blunder: `Esta jugada pierde mucho. Mejor era ${bestSan}.`,
    }[cls]);
  }

  // Máximo 3 notas, sin repetir la mejor jugada dos veces.
  let out = [...notes];
  if (bestSan && notes.some((n) => !n.startsWith('Mejor era') && n.includes(bestSan))) {
    const line = notes.find((n) => n.startsWith('Mejor era'));
    out = notes.filter((n) => n !== line);
  }
  notes.length = 0;
  notes.push(...out.slice(0, 3));
  return { cls, loss, isBest, san: es(mv.san), best: before.best, bestSan, notes };
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
