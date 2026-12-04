import { Chess } from './vendor/chess.js';
import { Engine } from './engine.js';
import { Board } from './board.js';
import * as coach from './coach.js';
import { playSound, toggleSound, soundOn } from './sound.js';

const ENGINE_URL = './vendor/stockfish-19-lite-single.js';
const ANALYSIS_DEPTH = 12;
const START_FEN = new Chess().fen();
const analyst = new Engine(ENGINE_URL);
let opponentEngine = null;
const opponent = () => (opponentEngine ||= new Engine(ENGINE_URL));

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (el, on) => el.classList.toggle('hidden', !on);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const DAY = 86400000;

const LEVELS = [null,
  { name: 'Principiante', skill: 0, depth: 1 }, { name: 'Novato', skill: 3, depth: 2 },
  { name: 'Aficionado', skill: 6, depth: 4 }, { name: 'Club', skill: 9, depth: 6 },
  { name: 'Club fuerte', skill: 12, depth: 8 }, { name: 'Experto', skill: 15, depth: 10 },
  { name: 'Maestro', skill: 18, depth: 12 }, { name: 'Máximo', skill: 20, depth: 15 }];

// ---------- Datos guardados en el dispositivo ----------
const KEY = 'alfil.v1';
let stored = {};
try { stored = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { stored = {}; }
const data = Object.assign({ games: [], puzzles: [], lossStreak: 0, settings: { color: 'w', level: 3, mode: 'coach' }, importUser: {} }, stored);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* sin espacio o sin permiso */ } };

const evalCache = new Map();
function evalFen(fen) {
  if (!evalCache.has(fen)) evalCache.set(fen, Promise.resolve(coach.terminalEval(fen) || analyst.analyse(fen, { depth: ANALYSIS_DEPTH })));
  return evalCache.get(fen);
}

function addPuzzle(p) {
  if (data.puzzles.some((x) => x.fen === p.fen)) return false;
  data.puzzles.push({ id: crypto.randomUUID(), box: 0, due: Date.now(), created: Date.now(), tries: 0, ok: 0, ...p });
  return true;
}

// ---------- Piezas comunes de interfaz ----------
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };

// Piezas capturadas por cada bando y ventaja de material.
function material(fen) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const t = ch.toLowerCase();
    if (t in VAL) count[ch === t ? 'b' : 'w'][t]++;
  }
  const out = {};
  for (const side of ['w', 'b']) {
    const opp = side === 'w' ? 'b' : 'w';
    const caps = [];
    let pts = 0;
    for (const t of ['p', 'n', 'b', 'r', 'q']) {
      const n = Math.max(0, START_COUNT[t] - count[opp][t]);
      if (n) caps.push({ t, n });
    }
    for (const t in VAL) pts += count[side][t] * VAL[t];
    out[side] = { caps, pts };
  }
  return out;
}

function playerBar({ name, meta, color, fen, bot, right = '' }) {
  const m = material(fen);
  const opp = color === 'w' ? 'b' : 'w';
  const capColor = opp;
  const groups = m[color].caps.map(({ t, n }) => `<span class="grp">${`<span class="pc mini c-${capColor} t-${t}"></span>`.repeat(n)}</span>`).join('');
  const diff = m[color].pts - m[opp].pts;
  const av = bot ? '<span class="pav bot"><span class="pc c-b t-b"></span></span>' : `<span class="pav">${esc(name.charAt(0).toUpperCase())}</span>`;
  return `${av}<div class="pinfo"><div class="pname">${esc(name)}${meta ? `<small>${esc(meta)}</small>` : ''}</div>
    <div class="caps">${groups}${diff > 0 ? `<span class="adv">+${diff}</span>` : ''}</div></div>${right}`;
}

function clsBadge(cls) {
  if (!cls) return '';
  return `<span class="b-${cls}" title="${coach.CLASSES[cls].label}">${coach.CLASSES[cls].icon}</span>`;
}

function movesHtml(list, current) {
  let html = '';
  for (let i = 0; i < list.length; i += 2) {
    html += `<div class="mrow"><span class="mn">${i / 2 + 1}.</span>`;
    for (const j of [i, i + 1]) {
      const m = list[j];
      html += m ? `<span class="mv ${current === j + 1 ? 'cur' : ''}" data-ply="${j + 1}">${esc(coach.es(m.san))}${clsBadge(m.cls)}</span>` : '<span></span>';
    }
    html += '</div>';
  }
  return html || '<p class="moves-empty">Aún no hay jugadas.</p>';
}

function coachCard(r, extra = '') {
  if (!r) return '';
  const c = coach.CLASSES[r.cls];
  return `<div class="verdict v-${r.cls}"><span class="vi">${c.icon}</span><div><b>${esc(r.san)}</b> <span class="cl">${c.label}</span></div></div>
    <ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>${extra}`;
}

function setEvalBar(el, cpWhite, orientation) {
  el.firstElementChild.style.height = (cpWhite == null ? 50 : coach.winPct(cpWhite)) + '%';
  el.classList.toggle('flip', orientation === 'b');
}

function summaryOf(reviews) {
  if (!reviews.length) return null;
  const counts = { inaccuracy: 0, mistake: 0, blunder: 0 };
  let acc = 0;
  for (const r of reviews) {
    acc += coach.moveAccuracy(r.loss);
    if (r.cls in counts) counts[r.cls]++;
  }
  return { accuracy: Math.round(acc / reviews.length), ...counts };
}

function summaryHtml(s) {
  if (!s) return '';
  return `<div class="stats">
    <div><b>${s.accuracy}%</b><small>precisión</small></div>
    <div class="${s.inaccuracy ? 'c-inaccuracy' : ''}"><b>${s.inaccuracy}</b><small>imprecisiones</small></div>
    <div class="${s.mistake ? 'c-mistake' : ''}"><b>${s.mistake}</b><small>errores</small></div>
    <div class="${s.blunder ? 'c-blunder' : ''}"><b>${s.blunder}</b><small>graves</small></div></div>`;
}

function soundFor(san) {
  if (san.includes('#')) return 'end';
  if (san.includes('+')) return 'check';
  if (san.includes('x')) return 'capture';
  return 'move';
}

// ---------- Navegación: inicio + tres pantallas ----------
let currentTab = 'home';
const TITLES = { home: '', play: 'Jugar', analyze: 'Analizar', train: 'Entrenar' };
$$('[data-go]').forEach((b) => b.addEventListener('click', () => goTab(b.dataset.go)));
$('#brand').addEventListener('click', () => goTab('home'));
$('#top-back').addEventListener('click', () => goTab('home'));
function goTab(tab) {
  currentTab = tab;
  $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + tab));
  $('#top-title').textContent = TITLES[tab];
  show($('#top-back'), tab !== 'home');
  show($('#brand'), tab === 'home');
  updateLock();
  if (tab === 'home') renderHome();
  if (tab === 'train') renderTrain();
  if (tab === 'analyze' && !an.rec) renderAnalyzeHome();
  window.scrollTo(0, 0);
}

function updateDueBadge() {
  const n = data.puzzles.filter((p) => p.due <= Date.now()).length;
  const b = $('#due-badge');
  b.textContent = n === 1 ? '1 pendiente' : `${n} pendientes`;
  show(b, n > 0);
}

function renderHome() {
  const due = data.puzzles.filter((p) => p.due <= Date.now()).length;
  const played = data.games.filter((x) => x.outcome).length;
  const accs = data.games.filter((x) => x.summary).slice(0, 10).map((x) => x.summary.accuracy);
  const avg = accs.length ? Math.round(accs.reduce((a, b) => a + b, 0) / accs.length) + '%' : '—';
  $('#tile-train-sub').textContent = due ? `Tienes ${plural(due, 'ejercicio', 'ejercicios')} para hoy` : 'Repasa tus propios errores';
  $('#home-stats').innerHTML = `<div><b>${played}</b><small>partidas</small></div>
    <div><b>${avg}</b><small>precisión media</small></div>
    <div><b>${data.puzzles.filter((p) => p.box >= 4).length}<span class="muted">/${data.puzzles.length}</span></b><small>errores dominados</small></div>`;
  updateDueBadge();
}

const soundBtn = $('#b-sound');
const paintSound = () => { soundBtn.innerHTML = `<svg><use href="#i-${soundOn() ? 'sound' : 'mute'}"/></svg>`; };
soundBtn.addEventListener('click', () => { toggleSound(); paintSound(); });
paintSound();

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const d = e.key === 'ArrowRight' ? 1 : -1;
  if (currentTab === 'play' && play.game) { e.preventDefault(); playNav(d > 0 ? 'next' : 'prev'); }
  if (currentTab === 'analyze' && an.rec) { e.preventDefault(); setPly(an.ply + d, d > 0); }
});

// =====================================================================
// JUGAR
// =====================================================================
const play = { game: null, moves: [], userColor: 'w', level: 3, coachMode: true, over: null, orientation: 'w', evalW: null, hint: null, view: null, anim: null };
const playBoard = new Board($('#play-board'));
playBoard.onMove = (uci) => userMove(uci);

function segInit(id, value, onChange) {
  const el = $(id);
  const set = (v) => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  set(value);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    set(b.dataset.v);
    onChange(b.dataset.v);
  });
}

const st = data.settings;
const MODE_DESC = {
  coach: 'Después de cada jugada verás si fue buena y por qué. También puedes pedir pistas.',
  serious: 'Sin pistas ni evaluación. Al terminar podrás analizarla entera.',
};
segInit('#s-color', st.color, (v) => { st.color = v; save(); });
segInit('#s-mode', st.mode, (v) => { st.mode = v; $('#s-mode-desc').textContent = MODE_DESC[v]; save(); });
$('#s-mode-desc').textContent = MODE_DESC[st.mode];
const LEVEL_COLORS = ['#2fb47c', '#5bbf6a', '#9cc54a', '#e2c13a', '#f2a43a', '#f2803a', '#ec5a4b', '#c43b6a'];
const LEVEL_DESC = ['Aprendiendo a mover las piezas.', 'Conoces las reglas y quieres practicar.', 'Juegas de vez en cuando.', 'Juegas a menudo y conoces aperturas.',
  'Jugador de club con experiencia.', 'Un rival exigente.', 'Muy fuerte: castiga cada error.', 'La fuerza completa del motor.'];
function renderLevels() {
  $('#s-levels').innerHTML = LEVELS.slice(1).map((l, i) => `<button data-l="${i + 1}" class="${st.level === i + 1 ? 'on' : ''}"><span class="lv" style="background:${LEVEL_COLORS[i]}">${i + 1}</span><span>${l.name}</span></button>`).join('');
  $('#s-level-name').textContent = `${LEVELS[st.level].name}: ${LEVEL_DESC[st.level - 1].toLowerCase()}`;
}
$('#s-levels').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  st.level = Number(b.dataset.l);
  save();
  renderLevels();
});
renderLevels();

function renderIdlePlay() {
  playBoard.set({ fen: START_FEN, orientation: st.color === 'b' ? 'b' : 'w', movable: null, last: null, marks: {} });
  const bottom = st.color === 'b' ? 'b' : 'w';
  const top = bottom === 'w' ? 'b' : 'w';
  $('#p-top').innerHTML = playerBar({ name: 'Alfil', meta: `Nivel ${st.level}`, color: top, fen: START_FEN, bot: true });
  $('#p-bot').innerHTML = playerBar({ name: 'Tú', color: bottom, fen: START_FEN });
  $('#play-evalbar').classList.add('off');
}

$('#s-start').addEventListener('click', startGame);
function startGame() {
  Object.assign(play, {
    game: new Chess(), moves: [], over: null, evalW: null, hint: null, view: null, anim: null,
    userColor: st.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : st.color,
    level: st.level, coachMode: st.mode === 'coach',
  });
  play.orientation = play.userColor;
  $('#g-title').textContent = `Alfil · nivel ${play.level}`;
  $('#g-mode').textContent = play.coachMode ? 'Con entrenador' : 'Sin ayudas';
  show($('#play-setup'), false);
  show($('#play-game'), true);
  playSound('move');
  renderPlay();
  updateLock();
  afterTurnChange();
}

// Posición que se está mirando (null = la actual).
function viewedPly() { return play.view == null ? play.moves.length : play.view; }

function renderPlay() {
  const g = play.game;
  const ply = viewedPly();
  const live = ply === play.moves.length;
  const shown = ply === 0 ? START_FEN : play.moves[ply - 1].fenAfter;
  const lastMv = play.moves[ply - 1];
  const marks = {};
  if (live && play.hint) { marks[play.hint.slice(0, 2)] = 'hint'; marks[play.hint.slice(2, 4)] = 'hint'; }
  playBoard.set({
    fen: shown,
    orientation: play.orientation,
    movable: live && !play.over ? play.userColor : null,
    last: lastMv ? [lastMv.uci.slice(0, 2), lastMv.uci.slice(2, 4)] : null,
    marks,
    anim: play.anim,
  });
  play.anim = null;
  playBoard.el.classList.toggle('viewing', !live);

  const engineSide = play.userColor === 'w' ? 'b' : 'w';
  const thinking = !play.over && g.turn() === engineSide ? '<span class="thinking"><i></i><i></i><i></i></span>' : '';
  const myTurn = !play.over && g.turn() === play.userColor && live ? '<span class="turn">Tu turno</span>' : '';
  const botHtml = playerBar({ name: 'Alfil', meta: `Nivel ${play.level} · ${LEVELS[play.level].name}`, color: engineSide, fen: shown, bot: true, right: thinking });
  const meHtml = playerBar({ name: 'Tú', color: play.userColor, fen: shown, right: myTurn });
  const topIsEngine = play.orientation === play.userColor;
  $('#p-top').innerHTML = topIsEngine ? botHtml : meHtml;
  $('#p-bot').innerHTML = topIsEngine ? meHtml : botHtml;

  const ev = $('#play-evalbar');
  ev.classList.toggle('off', !play.coachMode);
  if (play.coachMode) setEvalBar(ev, play.evalW, play.orientation);

  const [bStart, bPrev, bNext, bEnd] = $$('#play-nav button');
  bStart.disabled = bPrev.disabled = ply === 0;
  bNext.disabled = live;
  bEnd.disabled = live;
  bEnd.classList.toggle('live', !live);

  show($('#b-hint'), play.coachMode && !play.over);
  show($('#b-resign'), !play.over);
  show($('#b-flip'), !play.over);
  show($('#end-analyze'), !!play.over);
  show($('#end-new'), !!play.over);
  renderCoachPanel(live, ply);
}

function renderCoachPanel(live, ply) {
  const el = $('#play-coach');
  if (play.over && live) { el.innerHTML = ''; return renderResult(); }
  $('#play-result')?.remove();
  if (!live) {
    const m = play.moves[ply - 1];
    const review = m?.review;
    el.innerHTML = `<div class="viewing-note"><span>Viendo ${ply === 0 ? 'la posición inicial' : `la jugada ${Math.ceil(ply / 2)}${ply % 2 ? '' : '…'} ${esc(coach.es(m.san))}`}</span>
      <button class="btn link" id="to-live">Volver</button></div>${review && play.coachMode ? `<div class="vgap">${shortCard(review)}</div>` : ''}`;
    $('#to-live').addEventListener('click', () => { play.view = null; renderPlay(); });
    return;
  }
  if (!play.coachMode) { el.innerHTML = lastMoveText(); return; }
  const lastUser = [...play.moves].reverse().find((m) => m.by === 'user');
  if (!lastUser) { el.innerHTML = '<p class="muted">Haz tu jugada. Te diré qué tal ha ido y por qué.</p>'; return; }
  if (!lastUser.review) { el.innerHTML = `<p class="muted">Analizando ${esc(coach.es(lastUser.san))}…</p>`; return; }
  el.innerHTML = shortCard(lastUser.review);
}

// En partida, un solo comentario por jugada: lo justo para no tener que desplazar nada.
function shortCard(r) { return coachCard({ ...r, notes: r.notes.slice(0, 1) }); }
function lastMoveText() {
  const m = play.moves[play.moves.length - 1];
  if (!m) return '<p class="muted">Empieza la partida.</p>';
  return `<p class="muted">${m.by === 'user' ? 'Has jugado' : 'Alfil ha jugado'} <b class="ink">${esc(coach.es(m.san))}</b></p>`;
}

// La pantalla de partida no se desplaza: todo cabe en una sola vista.
function updateLock() {
  document.body.classList.toggle('lock', currentTab === 'play' && !!play.game);
  if (document.body.classList.contains('lock')) window.scrollTo(0, 0);
}

function playNav(where) {
  if (!play.game) return;
  const ply = viewedPly();
  const n = play.moves.length;
  let next = { start: 0, prev: ply - 1, next: ply + 1, end: n }[where];
  next = Math.max(0, Math.min(n, next));
  if (next === ply) return;
  if (next === ply + 1) {
    const m = play.moves[next - 1];
    play.anim = [m.uci.slice(0, 2), m.uci.slice(2, 4)];
    playSound(soundFor(m.san));
  }
  play.view = next === n ? null : next;
  renderPlay();
}
$$('#play-nav button').forEach((b) => b.addEventListener('click', () => playNav(b.dataset.pnav)));

function userMove(uci) {
  if (play.over || play.view != null || play.game.turn() !== play.userColor) return;
  applyMove(uci, 'user');
}

function applyMove(uci, by) {
  const g = play.game;
  const fenBefore = g.fen();
  let m;
  try { m = g.move(coach.uciToObj(uci)); } catch { return; }
  const rec = { uci, san: m.san, fenBefore, fenAfter: g.fen(), by, review: null };
  play.moves.push(rec);
  play.hint = null;
  if (play.view == null) play.anim = by === 'engine' ? [m.from, m.to] : null;
  playSound(soundFor(m.san));
  if (by === 'user' && play.coachMode) reviewUserMove(rec);
  if (g.isGameOver()) return endGame();
  renderPlay();
  updateLock();
  afterTurnChange();
}

async function reviewUserMove(rec) {
  const [b, a] = await Promise.all([evalFen(rec.fenBefore), evalFen(rec.fenAfter)]);
  if (!play.moves.includes(rec)) return;
  rec.review = coach.review({ fenBefore: rec.fenBefore, uci: rec.uci, before: b, after: a });
  play.evalW = coach.toCp(a);
  if (play.over) {
    const reviews = play.moves.filter((m) => m.by === 'user' && m.review).map((m) => m.review);
    play.over.rec.summary = summaryOf(reviews);
    save();
  }
  renderPlay();
}

async function afterTurnChange() {
  const g = play.game;
  if (play.over) return;
  if (g.turn() === play.userColor) {
    if (play.coachMode) evalFen(g.fen()); // se adelanta el análisis para revisar tu próxima jugada al instante
    return;
  }
  const fen = g.fen();
  const lv = LEVELS[play.level];
  const t0 = Date.now();
  const r = await opponent().analyse(fen, { depth: lv.depth, skill: lv.skill });
  await sleep(Math.max(0, 600 - (Date.now() - t0)));
  if (play.over || play.game !== g || g.fen() !== fen || !r.best) return;
  applyMove(r.best, 'engine');
  const fenNow = g.fen();
  if (play.coachMode && !play.over) {
    evalFen(fenNow).then((e) => {
      if (play.game !== g || g.fen() !== fenNow) return;
      play.evalW = coach.toCp(e);
      renderPlay();
    });
  }
}

$('#b-flip').addEventListener('click', () => { play.orientation = play.orientation === 'w' ? 'b' : 'w'; renderPlay(); });
$('#b-hint').addEventListener('click', async () => {
  const g = play.game;
  if (!g || g.turn() !== play.userColor) return;
  play.view = null;
  const fen = g.fen();
  const e = await evalFen(fen);
  if (g.fen() !== fen || !e.best) return;
  play.hint = e.best;
  renderPlay();
});
let resignTimer = null;
$('#b-resign').addEventListener('click', (e) => {
  const b = e.currentTarget;
  const label = b.querySelector('span');
  const reset = () => { resignTimer = null; label.textContent = 'Rendirse'; b.classList.remove('warn'); };
  if (resignTimer) { clearTimeout(resignTimer); reset(); endGame('resign'); return; }
  label.textContent = '¿Seguro?';
  b.classList.add('warn');
  resignTimer = setTimeout(reset, 3000);
});

function endGame(reason) {
  const g = play.game;
  let winner = null;
  let why;
  if (reason === 'resign') { winner = play.userColor === 'w' ? 'b' : 'w'; why = 'por abandono'; }
  else if (g.isCheckmate()) { winner = g.turn() === 'w' ? 'b' : 'w'; why = 'por jaque mate'; }
  else if (g.isStalemate()) why = 'por rey ahogado';
  else if (g.isThreefoldRepetition()) why = 'por triple repetición';
  else if (g.isInsufficientMaterial()) why = 'por material insuficiente';
  else why = 'por la regla de los 50 movimientos';
  const result = winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2';
  const outcome = !winner ? 'draw' : winner === play.userColor ? 'win' : 'loss';
  const botName = `Alfil nivel ${play.level}`;
  g.setHeader('Event', 'Partida en Alfil');
  g.setHeader('Date', new Date().toLocaleDateString('sv-SE').replace(/-/g, '.'));
  g.setHeader('White', play.userColor === 'w' ? 'Tú' : botName);
  g.setHeader('Black', play.userColor === 'b' ? 'Tú' : botName);
  g.setHeader('Result', result);

  const reviews = play.moves.filter((m) => m.by === 'user' && m.review).map((m) => m.review);
  let newPuzzles = 0;
  for (const m of play.moves) {
    if (m.by === 'user' && m.review && ['mistake', 'blunder'].includes(m.review.cls) && m.review.best) {
      if (addPuzzle({ fen: m.fenBefore, best: m.review.best, bestSan: m.review.bestSan, played: coach.es(m.san), notes: m.review.notes, source: 'Partida contra Alfil' })) newPuzzles++;
    }
  }
  const rec = {
    id: crypto.randomUUID(), date: Date.now(), source: 'alfil', sourceLabel: 'Alfil', pgn: g.pgn(), userColor: play.userColor,
    white: play.userColor === 'w' ? 'Tú' : botName, black: play.userColor === 'b' ? 'Tú' : botName,
    result, outcome, summary: play.coachMode ? summaryOf(reviews) : null, analysis: null,
  };
  data.games.unshift(rec);
  data.lossStreak = outcome === 'loss' ? data.lossStreak + 1 : 0;
  save();
  updateDueBadge();
  play.over = { outcome, why, rec, newPuzzles };
  play.view = null;
  if (reason === 'resign') playSound('end');
  renderPlay();
}

function renderResult() {
  const { outcome, why, rec, newPuzzles } = play.over;
  const title = { win: 'Has ganado', loss: 'Has perdido', draw: 'Tablas' }[outcome];
  const acc = rec.summary ? ` · precisión ${rec.summary.accuracy}%` : '';
  let html = `<div class="res-line"><b>${title}</b><span class="muted">${cap(why)}${acc}</span></div>`;
  if (data.lossStreak >= 3) html += `<p class="meta">Llevas ${data.lossStreak} derrotas seguidas: quizá toca una pausa.</p>`;
  else if (newPuzzles) html += `<p class="meta">${plural(newPuzzles, 'ejercicio nuevo', 'ejercicios nuevos')} con tus errores</p>`;
  let box = $('#play-result');
  if (!box) {
    box = document.createElement('div');
    box.id = 'play-result';
    box.className = 'result';
    $('#play-game .pbody').prepend(box);
  }
  box.innerHTML = html;
}
$('#end-analyze').addEventListener('click', () => { goTab('analyze'); openAnalysis(play.over.rec); });
$('#end-new').addEventListener('click', () => {
    $('#play-result')?.remove();
    play.game = null;
    show($('#play-game'), false);
    show($('#play-setup'), true);
    renderIdlePlay();
    updateLock();
});

// =====================================================================
// ANALIZAR
// =====================================================================
const an = { rec: null, plies: [], evals: [], reviews: [], ply: 0, showBest: false, token: 0 };
const anBoard = new Board($('#an-board'));
let imported = [];

function gameItem(g, i, extra) {
  const letter = { win: 'G', loss: 'P', draw: '½' }[g.outcome] || '–';
  const label = { win: 'Victoria', loss: 'Derrota', draw: 'Tablas' }[g.outcome] || 'Sin resultado';
  return `<button class="gitem" data-i="${i}"><span class="res ${g.outcome || ''}" title="${label}">${letter}</span>
    <span class="gname">${esc(g.white)} – ${esc(g.black)}<small>${new Date(g.date).toLocaleDateString('es-ES')} · ${esc(g.sourceLabel || g.source)}</small></span>${extra}</button>`;
}

function renderAnalyzeHome() {
  anBoard.set({ fen: START_FEN, orientation: 'w', movable: null, last: null, marks: {} });
  $('#a-top').innerHTML = '';
  $('#a-bot').innerHTML = '';
  $('#an-evalbar').classList.add('off');
  const el = $('#hist');
  if (!data.games.length) { el.innerHTML = '<p class="empty">Aún no hay partidas. Juega una o importa las tuyas.</p>'; return; }
  el.innerHTML = data.games.slice(0, 40).map((g, i) => gameItem(g, i, g.summary ? `<span class="acc">${g.summary.accuracy}%</span>` : '<span class="go">Analizar</span>')).join('');
  el.querySelectorAll('.gitem').forEach((b) => b.addEventListener('click', () => openAnalysis(data.games[Number(b.dataset.i)])));
}

$('#pgn-go').addEventListener('click', () => {
  const pgn = $('#pgn-in').value.trim();
  const c = new Chess();
  try { c.loadPgn(pgn); } catch { $('#pgn-err').textContent = 'No he podido leer ese PGN. Revisa que esté completo.'; return; }
  if (!c.history().length) { $('#pgn-err').textContent = 'Ese PGN no tiene jugadas.'; return; }
  $('#pgn-err').textContent = '';
  const h = c.getHeaders();
  const uc = $('#pgn-color').value;
  const nm = (v, mine, def) => (v && v !== '?' ? v : mine ? 'Tú' : def);
  const rec = makeRecord({ pgn, userColor: uc, white: nm(h.White, uc === 'w', 'Blancas'), black: nm(h.Black, uc === 'b', 'Negras'), result: h.Result, source: 'pgn', sourceLabel: 'PGN pegado' });
  data.games.unshift(rec);
  save();
  openAnalysis(rec);
});

function makeRecord({ pgn, userColor, white, black, result, source, sourceLabel, extId, date }) {
  const r = result && result !== '*' ? result : null;
  let outcome = null;
  if (r === '1/2-1/2') outcome = 'draw';
  else if (r) outcome = (r === '1-0') === (userColor === 'w') ? 'win' : 'loss';
  return { id: crypto.randomUUID(), extId, date: date || Date.now(), source, sourceLabel, pgn, userColor, white: white || 'Blancas', black: black || 'Negras', result: r, outcome, summary: null, analysis: null };
}

const iu = data.importUser || {};
if (iu.src) $('#imp-src').value = iu.src;
if (iu.user) $('#imp-user').value = iu.user;

$('#imp-go').addEventListener('click', importGames);
$('#imp-user').addEventListener('keydown', (e) => { if (e.key === 'Enter') importGames(); });
async function importGames() {
  const src = $('#imp-src').value;
  const user = $('#imp-user').value.trim();
  const list = $('#imp-list');
  if (!user) return;
  data.importUser = { src, user };
  save();
  list.innerHTML = '<p class="empty">Buscando partidas…</p>';
  try {
    imported = src === 'lichess' ? await fetchLichess(user) : await fetchChessCom(user);
  } catch (e) {
    list.innerHTML = `<p class="err">No he podido traer las partidas (${esc(e.message)}). Revisa el usuario o pega el PGN.</p>`;
    return;
  }
  if (!imported.length) { list.innerHTML = '<p class="empty">No hay partidas recientes para ese usuario.</p>'; return; }
  list.innerHTML = imported.map((g, i) => {
    const done = data.games.find((x) => x.extId === g.extId);
    return gameItem(g, i, done?.summary ? `<span class="acc">${done.summary.accuracy}%</span>` : '<span class="go">Analizar</span>');
  }).join('');
  list.querySelectorAll('.gitem').forEach((b) => b.addEventListener('click', () => {
    const g = imported[Number(b.dataset.i)];
    let rec = data.games.find((x) => x.extId === g.extId);
    if (!rec) { rec = g; data.games.unshift(rec); save(); }
    openAnalysis(rec);
  }));
}

async function fetchLichess(user) {
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=15&pgnInJson=true`, { headers: { Accept: 'application/x-ndjson' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'usuario no encontrado' : 'error ' + r.status);
  const lines = (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return lines.filter((g) => g.variant === 'standard' && g.pgn).map((g) => {
    const w = g.players.white.user?.name || 'Anónimo';
    const b = g.players.black.user?.name || 'Anónimo';
    const userColor = w.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
    const result = g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : g.status === 'started' ? '*' : '1/2-1/2';
    return makeRecord({ pgn: g.pgn, userColor, white: w, black: b, result, source: 'lichess', sourceLabel: `Lichess · ${g.speed}`, extId: 'li:' + g.id, date: g.createdAt });
  });
}

async function fetchChessCom(user) {
  const u = encodeURIComponent(user.toLowerCase());
  const r = await fetch(`https://api.chess.com/pub/player/${u}/games/archives`);
  if (!r.ok) throw new Error(r.status === 404 ? 'usuario no encontrado' : 'error ' + r.status);
  const archives = (await r.json()).archives || [];
  let games = [];
  for (const url of archives.slice(-2).reverse()) {
    const rr = await fetch(url);
    if (rr.ok) games = games.concat(((await rr.json()).games || []).reverse());
    if (games.length >= 15) break;
  }
  return games.filter((g) => g.rules === 'chess' && g.pgn).slice(0, 15).map((g) => {
    const userColor = g.white.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
    const h = (g.pgn.match(/\[Result "([^"]+)"\]/) || [])[1];
    return makeRecord({ pgn: g.pgn, userColor, white: g.white.username, black: g.black.username, result: h, source: 'chesscom', sourceLabel: `Chess.com · ${g.time_class}`, extId: 'cc:' + g.url, date: g.end_time * 1000 });
  });
}

async function openAnalysis(rec) {
  const c = new Chess();
  c.loadPgn(rec.pgn);
  const hist = c.history({ verbose: true });
  const token = ++an.token;
  Object.assign(an, {
    rec, ply: hist.length, showBest: false, reviews: [], newPuzzles: 0,
    plies: hist.map((m) => ({ san: m.san, uci: m.lan, fenBefore: m.before, fenAfter: m.after, color: m.color })),
  });
  an.startFen = hist[0]?.before || c.fen();
  an.evals = rec.analysis?.evals ? rec.analysis.evals.slice() : [];
  show($('#an-home'), false);
  show($('#an-view'), true);
  $('#an-evalbar').classList.remove('off');
  $('#an-title').textContent = `${rec.white} – ${rec.black}`;
  const fens = [an.startFen, ...an.plies.map((p) => p.fenAfter)];
  computeReviews();
  renderAnalysis();
  for (let i = an.evals.length; i < fens.length; i++) {
    const e = await evalFen(fens[i]);
    if (token !== an.token) return;
    an.evals[i] = { cp: e.cp, mate: e.mate, best: e.best, pv: e.pv.slice(0, 6) };
    computeReviews();
    renderAnalysis();
  }
  finishAnalysis(rec);
}

function computeReviews() {
  an.reviews = an.plies.map((p, i) => {
    if (!an.evals[i] || !an.evals[i + 1]) return null;
    return coach.review({ fenBefore: p.fenBefore, uci: p.uci, before: an.evals[i], after: an.evals[i + 1] });
  });
}

function finishAnalysis(rec) {
  const userReviews = an.reviews.filter((r, i) => r && an.plies[i].color === rec.userColor);
  rec.summary = summaryOf(userReviews);
  rec.analysis = { evals: an.evals };
  let added = 0;
  an.reviews.forEach((r, i) => {
    const p = an.plies[i];
    if (r && p.color === rec.userColor && ['mistake', 'blunder'].includes(r.cls) && r.best) {
      if (addPuzzle({ fen: p.fenBefore, best: r.best, bestSan: r.bestSan, played: coach.es(p.san), notes: r.notes, source: `${rec.white} – ${rec.black}` })) added++;
    }
  });
  an.newPuzzles = added;
  save();
  updateDueBadge();
  renderAnalysis();
}

function renderAnalysis(anim = null) {
  const { rec, plies, ply } = an;
  const total = plies.length + 1;
  const doneCount = an.evals.filter(Boolean).length;
  const analysing = doneCount < total;
  const cur = plies[ply - 1];
  const rv = an.reviews[ply - 1];
  const fen = cur ? cur.fenAfter : an.startFen;

  if (an.showBest && cur && rv?.best) {
    anBoard.set({ fen: cur.fenBefore, orientation: rec.userColor, last: null, movable: null, marks: { [rv.best.slice(0, 2)]: 'good', [rv.best.slice(2, 4)]: 'good' } });
  } else {
    anBoard.set({ fen, orientation: rec.userColor, movable: null, last: cur ? [cur.uci.slice(0, 2), cur.uci.slice(2, 4)] : null, marks: {}, anim });
  }
  const ev = an.evals[ply];
  setEvalBar($('#an-evalbar'), ev ? coach.toCp(ev) : null, rec.userColor);

  const userC = rec.userColor;
  const oppC = userC === 'w' ? 'b' : 'w';
  const nameOf = (c) => (c === 'w' ? rec.white : rec.black);
  const isBot = (c) => nameOf(c).startsWith('Alfil');
  $('#a-top').innerHTML = playerBar({ name: nameOf(oppC), color: oppC, fen, bot: isBot(oppC) });
  $('#a-bot').innerHTML = playerBar({ name: nameOf(userC), color: userC, fen, bot: isBot(userC) });

  const userRv = an.reviews.filter((r, i) => r && plies[i].color === userC);
  const prog = analysing
    ? `<div class="prog"><div style="width:${Math.round((doneCount / total) * 100)}%"></div></div><p class="meta">Analizando jugada ${doneCount} de ${total}…</p>`
    : (an.newPuzzles ? `<p class="meta">${plural(an.newPuzzles, 'ejercicio nuevo', 'ejercicios nuevos')} con tus errores · <button class="btn link" id="an-train">Practicar</button></p>` : '');
  $('#an-summary').innerHTML = summaryHtml(summaryOf(userRv)) + prog;
  $('#an-train')?.addEventListener('click', () => goTab('train'));

  const coachEl = $('#an-coach');
  if (!cur) coachEl.innerHTML = '<p class="muted">Posición inicial. Avanza con las flechas o pulsa una jugada.</p>';
  else if (!rv) coachEl.innerHTML = `<p class="muted">Analizando ${esc(coach.es(cur.san))}…</p>`;
  else {
    const who = cur.color === userC ? 'Tu jugada' : 'Jugada del rival';
    const btn = rv.best && !rv.isBest ? `<div class="actions"><button class="btn" id="an-best">${an.showBest ? 'Volver a la partida' : `Ver ${esc(rv.bestSan)} en el tablero`}</button></div>` : '';
    coachEl.innerHTML = `<p class="eyebrow">${who}</p>` + coachCard(rv, btn);
    $('#an-best')?.addEventListener('click', () => { an.showBest = !an.showBest; renderAnalysis(); });
  }

  const mvEl = $('#an-moves');
  mvEl.innerHTML = movesHtml(plies.map((p, i) => ({ san: p.san, cls: an.reviews[i]?.cls })), ply);
  mvEl.querySelectorAll('.mv').forEach((m) => m.addEventListener('click', () => setPly(Number(m.dataset.ply))));
  mvEl.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  const [bS, bP, bN, bE] = $$('[data-nav]');
  bS.disabled = bP.disabled = ply === 0;
  bN.disabled = bE.disabled = ply === plies.length;
  drawGraph();
}

function drawGraph() {
  const svg = $('#an-graph');
  const n = an.plies.length || 1;
  const pts = [];
  an.evals.forEach((e, i) => { if (e) pts.push([(i / n) * 600, 100 - coach.winPct(coach.toCp(e))]); });
  let html = '<rect x="0" y="0" width="600" height="100" class="g-bg"/>';
  if (pts.length > 1) html += `<polygon class="g-area" points="0,100 ${pts.map((p) => p.join(',')).join(' ')} ${pts.at(-1)[0]},100"/>`;
  html += '<line x1="0" y1="50" x2="600" y2="50" class="g-mid"/>';
  an.reviews.forEach((r, i) => {
    if (r && ['mistake', 'blunder'].includes(r.cls) && an.plies[i].color === an.rec.userColor) {
      html += `<circle cx="${((i + 1) / n) * 600}" cy="${100 - coach.winPct(coach.toCp(an.evals[i + 1]))}" r="4" class="g-${r.cls}"/>`;
    }
  });
  html += `<line x1="${(an.ply / n) * 600}" y1="0" x2="${(an.ply / n) * 600}" y2="100" class="g-cur"/>`;
  svg.innerHTML = html;
}

$('#an-graph').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  setPly(Math.round(((e.clientX - r.left) / r.width) * an.plies.length));
});

function setPly(p, forward = false) {
  const next = Math.max(0, Math.min(an.plies.length, p));
  if (next === an.ply) return;
  const stepping = forward && next === an.ply + 1;
  an.ply = next;
  an.showBest = false;
  const m = an.plies[next - 1];
  if (stepping && m) playSound(soundFor(m.san));
  renderAnalysis(stepping && m ? [m.uci.slice(0, 2), m.uci.slice(2, 4)] : null);
}
$$('[data-nav]').forEach((b) => b.addEventListener('click', () => {
  const n = b.dataset.nav;
  if (n === 'next') setPly(an.ply + 1, true);
  else setPly(n === 'start' ? 0 : n === 'end' ? an.plies.length : an.ply - 1);
}));
$('#an-back').addEventListener('click', () => {
  an.rec = null;
  an.token++;
  show($('#an-view'), false);
  show($('#an-home'), true);
  renderAnalyzeHome();
});

// =====================================================================
// ENTRENAR (repetición espaciada de tus propios errores)
// =====================================================================
const INTERVALS = [0, 1, 3, 7, 16, 35]; // días
const tr = { p: null, state: 'ask', msg: '' };
const trBoard = new Board($('#tr-board'));
trBoard.onMove = (uci) => answerPuzzle(uci);

function nextPuzzle() {
  const due = data.puzzles.filter((p) => p.due <= Date.now()).sort((a, b) => a.due - b.due);
  tr.p = due[0] || null;
  tr.state = 'ask';
  tr.msg = '';
}

function renderTrain() {
  if (!tr.p || (tr.state === 'ask' && tr.p.due > Date.now())) nextPuzzle();
  const p = tr.p;
  const info = $('#tr-info');
  $('#v-train').classList.toggle('empty', !p);
  if (!p) {
    trBoard.set({ fen: START_FEN, movable: null, last: null, marks: {}, orientation: 'w' });
    $('#t-top').innerHTML = '';
    $('#t-bot').innerHTML = '';
    info.innerHTML = `<div class="puzzle-head"><div class="side-to-move">${data.puzzles.length ? 'Estás al día' : 'Aún no hay ejercicios'}</div>
      <p class="muted">${data.puzzles.length ? 'No tienes ejercicios pendientes hoy. Vuelve mañana o juega más partidas.' : 'Cada error que cometas jugando aquí o en tus partidas importadas se convertirá en un ejercicio, y se repetirá hasta que lo domines.'}</p>
      <div class="actions"><button class="btn primary" id="tr-play">Jugar una partida</button></div></div>`;
    $('#tr-play').addEventListener('click', () => goTab('play'));
  } else {
    const side = p.fen.split(' ')[1];
    const marks = {};
    if (tr.state !== 'ask') { marks[p.best.slice(0, 2)] = 'good'; marks[p.best.slice(2, 4)] = 'good'; }
    const fen = tr.state === 'ask' ? p.fen : tr.fenShown || p.fen;
    trBoard.set({ fen, orientation: side, movable: tr.state === 'ask' ? side : null, last: tr.state === 'ask' ? null : tr.last, marks });
    const opp = side === 'w' ? 'b' : 'w';
    $('#t-top').innerHTML = playerBar({ name: 'Rival', color: opp, fen });
    $('#t-bot').innerHTML = playerBar({ name: 'Tú', color: side, fen });
    let html = `<div class="puzzle-head"><div class="side-to-move"><i class="${side}"></i>Juegan ${side === 'w' ? 'blancas' : 'negras'}</div>
      <p class="muted">En la partida jugaste <b>${esc(p.played)}</b> y fue un error. Encuentra la mejor jugada.</p>
      <p class="meta">${esc(p.source || '')}</p></div>`;
    if (tr.state === 'ask') {
      html += `${tr.msg ? `<p class="muted feedback">${tr.msg}</p>` : ''}<div class="actions"><button class="btn" id="tr-show">Ver la solución</button></div>`;
    } else {
      const ok = tr.state === 'right';
      html += `<div class="feedback"><div class="verdict ${ok ? 'v-best' : 'v-blunder'}"><span class="vi">${ok ? '✓' : '✗'}</span><div>${tr.msg}</div></div>
        <ul class="notes">${(p.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
        <p class="meta">${ok ? `Volverá dentro de ${plural(INTERVALS[p.box], 'día', 'días')}.` : 'Lo repetirás en unos minutos.'}</p></div>
        <div class="actions"><button class="btn primary" id="tr-next">Siguiente</button></div>`;
    }
    info.innerHTML = html;
    $('#tr-show')?.addEventListener('click', () => grade(false, `La solución era <b>${esc(p.bestSan)}</b>.`));
    $('#tr-next')?.addEventListener('click', () => { nextPuzzle(); renderTrain(); });
  }
  renderTrainStats();
  updateDueBadge();
}

async function answerPuzzle(uci) {
  const p = tr.p;
  if (!p || tr.state !== 'ask') return;
  const c = new Chess(p.fen);
  const mv = c.move(coach.uciToObj(uci));
  const san = coach.es(mv.san);
  playSound(soundFor(mv.san));
  tr.fenShown = c.fen();
  tr.last = [uci.slice(0, 2), uci.slice(2, 4)];
  if (uci === p.best) return grade(true, `¡Correcto! <b>${esc(san)}</b> es la mejor jugada.`);
  trBoard.set({ fen: c.fen(), movable: null, last: tr.last, marks: {} });
  $('#tr-info').insertAdjacentHTML('beforeend', '<p class="meta">Comprobando…</p>');
  const [b, a] = await Promise.all([evalFen(p.fen), evalFen(c.fen())]);
  if (tr.p !== p) return;
  const r = coach.review({ fenBefore: p.fen, uci, before: b, after: a });
  if (r.loss < 3) return grade(true, `¡Bien! <b>${esc(san)}</b> también funciona (lo mejor era ${esc(p.bestSan)}).`);
  grade(false, `${esc(san)} no es lo mejor. La solución era <b>${esc(p.bestSan)}</b>.`);
}

function grade(ok, msg) {
  const p = tr.p;
  p.tries++;
  if (ok) { p.ok++; p.box = Math.min(INTERVALS.length - 1, p.box + 1); p.due = Date.now() + INTERVALS[p.box] * DAY; }
  else { p.box = 0; p.due = Date.now() + 3 * 60000; tr.fenShown = p.fen; tr.last = null; }
  tr.state = ok ? 'right' : 'wrong';
  tr.msg = msg;
  save();
  renderTrain();
}

function renderTrainStats() {
  const g = data.games.filter((x) => x.outcome);
  const w = g.filter((x) => x.outcome === 'win').length;
  const accs = data.games.filter((x) => x.summary).slice(0, 10).map((x) => x.summary.accuracy);
  const avg = accs.length ? Math.round(accs.reduce((a, b) => a + b, 0) / accs.length) + '%' : '—';
  const due = data.puzzles.filter((p) => p.due <= Date.now()).length;
  const mastered = data.puzzles.filter((p) => p.box >= 4).length;
  $('#tr-stats').innerHTML = `<h3>Tu progreso</h3>
    <div class="stats">
      <div><b>${avg}</b><small>precisión</small></div>
      <div><b>${w}<span class="of">/${g.length}</span></b><small>ganadas</small></div>
      <div><b>${due}</b><small>para hoy</small></div>
      <div><b>${mastered}<span class="of">/${data.puzzles.length}</span></b><small>dominados</small></div>
    </div>`;
}

renderIdlePlay();
goTab('home');
