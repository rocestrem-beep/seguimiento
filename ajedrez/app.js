import { Chess } from './vendor/chess.js';
import { Engine } from './engine.js';
import { Board } from './board.js';
import * as coach from './coach.js';

const ENGINE_URL = './vendor/stockfish-19-lite-single.js';
const ANALYSIS_DEPTH = 12;
const analyst = new Engine(ENGINE_URL);
let opponentEngine = null;
const opponent = () => (opponentEngine ||= new Engine(ENGINE_URL));

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (el, on) => el.classList.toggle('hidden', !on);
const DAY = 86400000;

const LEVELS = [null,
  { name: 'Principiante', skill: 0, depth: 1 }, { name: 'Novato', skill: 3, depth: 2 },
  { name: 'Aficionado', skill: 6, depth: 4 }, { name: 'Club', skill: 9, depth: 6 },
  { name: 'Club fuerte', skill: 12, depth: 8 }, { name: 'Experto', skill: 15, depth: 10 },
  { name: 'Maestro', skill: 18, depth: 12 }, { name: 'Máximo', skill: 20, depth: 15 }];

// ---------- Datos guardados en el dispositivo ----------
const KEY = 'alfil.v1';
const data = Object.assign(
  { games: [], puzzles: [], lossStreak: 0, settings: { color: 'w', level: 3, mode: 'coach' }, importUser: {} },
  JSON.parse(localStorage.getItem(KEY) || '{}'),
);
const save = () => localStorage.setItem(KEY, JSON.stringify(data));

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

// ---------- Utilidades de interfaz ----------
function clsBadge(cls) {
  if (!cls) return '';
  return `<span class="b-${cls}" title="${coach.CLASSES[cls].label}">${coach.CLASSES[cls].icon}</span>`;
}

function movesHtml(list, current, startNum = 1) {
  // list: [{ san, cls }]
  let html = '';
  for (let i = 0; i < list.length; i += 2) {
    html += `<div class="mrow"><span class="mn">${startNum + i / 2}.</span>`;
    for (const j of [i, i + 1]) {
      const m = list[j];
      html += m ? `<span class="mv ${current === j + 1 ? 'cur' : ''}" data-ply="${j + 1}">${esc(coach.es(m.san))}${clsBadge(m.cls)}</span>` : '<span></span>';
    }
    html += '</div>';
  }
  return html || '<p class="muted">Todavía no hay jugadas.</p>';
}

function coachCard(r, extra = '') {
  if (!r) return '';
  const c = coach.CLASSES[r.cls];
  return `<div class="verdict v-${r.cls}"><span class="vi">${c.icon}</span><div><b>${esc(r.san)}</b> <span class="cl">${c.label}</span></div></div>
    <ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>${extra}`;
}

function setEvalBar(el, cpWhite, orientation) {
  const pct = cpWhite == null ? 50 : coach.winPct(cpWhite);
  const bar = el.firstElementChild;
  bar.style.height = pct + '%';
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
    <div class="${s.blunder ? 'c-blunder' : ''}"><b>${s.blunder}</b><small>errores graves</small></div></div>`;
}

// ---------- Pestañas ----------
let currentTab = 'play';
$$('.tabs button').forEach((b) => b.addEventListener('click', () => goTab(b.dataset.tab)));
function goTab(tab) {
  currentTab = tab;
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + tab));
  if (tab === 'train') renderTrain();
  if (tab === 'analyze' && !an.rec) renderHistory();
  window.scrollTo(0, 0);
}

function updateDueBadge() {
  const n = data.puzzles.filter((p) => p.due <= Date.now()).length;
  const b = $('#due-badge');
  b.textContent = n;
  show(b, n > 0);
}

// =====================================================================
// JUGAR
// =====================================================================
const play = { game: null, moves: [], userColor: 'w', level: 3, coachMode: true, over: null, orientation: 'w', evalW: null, hint: null };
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
  coach: 'Tras cada jugada tuya, el entrenador te dice si fue buena y por qué. Puedes deshacer y pedir pistas.',
  serious: 'Partida normal, sin ayudas. Al terminar puedes analizarla completa.',
};
segInit('#s-color', st.color, (v) => { st.color = v; save(); });
segInit('#s-mode', st.mode, (v) => { st.mode = v; $('#s-mode-desc').textContent = MODE_DESC[v]; save(); });
$('#s-mode-desc').textContent = MODE_DESC[st.mode];
$('#s-level').value = st.level;
$('#s-level-name').textContent = `${st.level} · ${LEVELS[st.level].name}`;
$('#s-level').addEventListener('input', (e) => {
  st.level = Number(e.target.value);
  $('#s-level-name').textContent = `${st.level} · ${LEVELS[st.level].name}`;
  save();
});

$('#s-start').addEventListener('click', startGame);
function startGame() {
  play.game = new Chess();
  play.moves = [];
  play.over = null;
  play.evalW = null;
  play.hint = null;
  play.userColor = st.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : st.color;
  play.orientation = play.userColor;
  play.level = st.level;
  play.coachMode = st.mode === 'coach';
  show($('#play-setup'), false);
  show($('#play-game'), true);
  renderPlay();
  afterTurnChange();
}

function renderPlay() {
  const g = play.game;
  const last = play.moves.at(-1);
  const marks = {};
  if (play.hint) { marks[play.hint.slice(0, 2)] = 'hint'; marks[play.hint.slice(2, 4)] = 'hint'; }
  playBoard.set({
    fen: g.fen(),
    orientation: play.orientation,
    movable: play.over ? null : play.userColor,
    last: last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : null,
    marks,
  });
  const engineSide = play.userColor === 'w' ? 'b' : 'w';
  const thinking = !play.over && g.turn() === engineSide ? '<span class="thinking"><i></i><i></i><i></i></span>' : '';
  const botHtml = `<span class="av bot">A</span><span class="pname">Alfil</span><span class="pmeta">Nivel ${play.level} · ${LEVELS[play.level].name}</span>${thinking}`;
  const meHtml = '<span class="av">T</span><span class="pname">Tú</span>';
  const topIsEngine = play.orientation === play.userColor;
  $('#p-top').innerHTML = topIsEngine ? botHtml : meHtml;
  $('#p-bot').innerHTML = topIsEngine ? meHtml : botHtml;

  const ev = $('#play-evalbar');
  ev.classList.toggle('off', !play.coachMode);
  if (play.coachMode) setEvalBar(ev, play.evalW, play.orientation);

  $('#play-moves').innerHTML = movesHtml(play.moves.map((m) => ({ san: m.san, cls: m.review?.cls })), play.moves.length);
  const mv = $('#play-moves');
  mv.scrollTop = mv.scrollHeight;

  show($('#b-undo'), play.coachMode && !play.over);
  show($('#b-hint'), play.coachMode && !play.over);
  show($('#b-resign'), !play.over);
  renderCoachPanel();
}

function renderCoachPanel() {
  const el = $('#play-coach');
  if (play.over) { el.innerHTML = endCardHtml(); return; }
  if (!play.coachMode) {
    el.innerHTML = '<p class="muted">Partida sin ayudas. Al terminar podrás analizarla jugada a jugada.</p>';
    return;
  }
  const lastUser = [...play.moves].reverse().find((m) => m.by === 'user');
  if (!lastUser) {
    el.innerHTML = `<p class="muted">Haz tu jugada. Te diré qué tal ha ido y por qué.</p>`;
    return;
  }
  if (!lastUser.review) {
    el.innerHTML = `<p class="muted">Analizando ${esc(coach.es(lastUser.san))}…</p>`;
    return;
  }
  const bad = ['mistake', 'blunder'].includes(lastUser.review.cls);
  el.innerHTML = coachCard(lastUser.review, bad ? '<div class="actions"><button class="btn" id="retry">Deshacer y probar otra</button></div>' : '');
  $('#retry')?.addEventListener('click', undo);
}

function userMove(uci) {
  if (play.over || play.game.turn() !== play.userColor) return;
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
  if (by === 'user' && play.coachMode) reviewUserMove(rec);
  if (g.isGameOver()) return endGame();
  renderPlay();
  afterTurnChange();
}

async function reviewUserMove(rec) {
  const [b, a] = await Promise.all([evalFen(rec.fenBefore), evalFen(rec.fenAfter)]);
  if (!play.moves.includes(rec)) return;
  rec.review = coach.review({ fenBefore: rec.fenBefore, uci: rec.uci, before: b, after: a });
  play.evalW = coach.toCp(a);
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
  await sleep(Math.max(0, 500 - (Date.now() - t0)));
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

function undo() {
  if (play.over) return;
  const g = play.game;
  if (play.moves.at(-1)?.by === 'engine') { g.undo(); play.moves.pop(); }
  if (play.moves.at(-1)?.by === 'user') { g.undo(); play.moves.pop(); }
  play.hint = null;
  renderPlay();
  afterTurnChange();
}

$('#b-undo').addEventListener('click', undo);
$('#b-flip').addEventListener('click', () => { play.orientation = play.orientation === 'w' ? 'b' : 'w'; renderPlay(); });
$('#b-hint').addEventListener('click', async () => {
  const g = play.game;
  if (g.turn() !== play.userColor) return;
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
  g.setHeader('Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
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
    id: crypto.randomUUID(), date: Date.now(), source: 'alfil', pgn: g.pgn(), userColor: play.userColor,
    white: play.userColor === 'w' ? 'Tú' : botName, black: play.userColor === 'b' ? 'Tú' : botName,
    result, outcome, summary: play.coachMode ? summaryOf(reviews) : null, analysis: null,
  };
  data.games.unshift(rec);
  data.lossStreak = outcome === 'loss' ? data.lossStreak + 1 : 0;
  save();
  updateDueBadge();
  play.over = { outcome, why, rec, newPuzzles };
  renderPlay();
}

function endCardHtml() {
  const { outcome, why, rec, newPuzzles } = play.over;
  const title = { win: 'Has ganado', loss: 'Has perdido', draw: 'Tablas' }[outcome];
  let html = `<h1>${title}</h1><p class="sub">${cap(why)}</p>${summaryHtml(rec.summary)}`;
  if (newPuzzles) html += `<p class="meta">${newPuzzles} ejercicio${newPuzzles > 1 ? 's' : ''} nuevo${newPuzzles > 1 ? 's' : ''} creado${newPuzzles > 1 ? 's' : ''} con tus errores.</p>`;
  if (data.lossStreak >= 3) {
    html += `<div class="tilt"><b>Llevas ${data.lossStreak} derrotas seguidas</b>Con frustración se cometen más errores. Prueba una pausa de 5 minutos o repasa tus ejercicios.</div>`;
  }
  html += `<div class="actions"><button class="btn primary" id="end-analyze">Analizar partida</button>
    ${data.lossStreak >= 3 ? '<button class="btn" id="end-train">Entrenar</button>' : ''}
    <button class="btn" id="end-new">Nueva partida</button></div>`;
  setTimeout(() => {
    $('#end-analyze')?.addEventListener('click', () => { goTab('analyze'); openAnalysis(rec); });
    $('#end-train')?.addEventListener('click', () => goTab('train'));
    $('#end-new')?.addEventListener('click', () => { show($('#play-game'), false); show($('#play-setup'), true); });
  });
  return html;
}

// =====================================================================
// ANALIZAR
// =====================================================================
const an = { rec: null, plies: [], evals: [], reviews: [], ply: 0, showBest: false, token: 0 };
const anBoard = new Board($('#an-board'));
let imported = [];

function renderHistory() {
  const el = $('#hist');
  if (!data.games.length) { el.innerHTML = '<p class="muted">Aún no hay partidas. Juega una o importa las tuyas.</p>'; return; }
  el.innerHTML = data.games.slice(0, 40).map((g, i) => {
    const res = { win: 'win', loss: 'loss', draw: 'draw' }[g.outcome] || '';
    const label = { win: 'Victoria', loss: 'Derrota', draw: 'Tablas' }[g.outcome] || g.result;
    const acc = g.summary ? `<span class="acc">${g.summary.accuracy}%</span>` : '';
    return `<button class="gitem" data-i="${i}"><span class="dot-res ${res}"></span>
      <span class="gname">${esc(g.white)} – ${esc(g.black)}<small>${label} · ${new Date(g.date).toLocaleDateString('es-ES')} · ${esc(g.sourceLabel || (g.source === 'alfil' ? 'Alfil' : g.source))}</small></span>${acc}</button>`;
  }).join('');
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
  list.innerHTML = '<p class="muted">Buscando partidas…</p>';
  try {
    imported = src === 'lichess' ? await fetchLichess(user) : await fetchChessCom(user);
  } catch (e) {
    list.innerHTML = `<p class="err">No he podido traer las partidas (${esc(e.message)}). Revisa el usuario o prueba a pegar el PGN.</p>`;
    return;
  }
  if (!imported.length) { list.innerHTML = '<p class="muted">No hay partidas recientes para ese usuario.</p>'; return; }
  list.innerHTML = imported.map((g, i) => {
    const done = data.games.find((x) => x.extId === g.extId);
    const label = { win: 'Victoria', loss: 'Derrota', draw: 'Tablas' }[g.outcome] || '—';
    return `<button class="gitem" data-i="${i}"><span class="dot-res ${g.outcome || ''}"></span>
      <span class="gname">${esc(g.white)} – ${esc(g.black)}<small>${label} · ${new Date(g.date).toLocaleDateString('es-ES')} · ${esc(g.sourceLabel)}</small></span>
      ${done?.summary ? `<span class="acc">${done.summary.accuracy}%</span>` : '<span class="go">Analizar</span>'}</button>`;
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
    rec, ply: hist.length, showBest: false, reviews: [],
    plies: hist.map((m) => ({ san: m.san, uci: m.lan, fenBefore: m.before, fenAfter: m.after, color: m.color })),
  });
  an.evals = rec.analysis?.evals ? rec.analysis.evals.slice() : [];
  show($('#an-home'), false);
  show($('#an-view'), true);
  const fens = [hist[0]?.before || c.fen(), ...an.plies.map((p) => p.fenAfter)];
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
  try { save(); } catch { rec.analysis = null; save(); }
  updateDueBadge();
  renderAnalysis();
}

function renderAnalysis() {
  const { rec, plies, ply } = an;
  const total = plies.length + 1;
  const doneCount = an.evals.filter(Boolean).length;
  const analysing = doneCount < total;

  // Tablero
  const cur = plies[ply - 1];
  const rv = an.reviews[ply - 1];
  if (an.showBest && cur && rv?.best) {
    anBoard.set({ fen: cur.fenBefore, orientation: rec.userColor, last: null, movable: null, marks: { [rv.best.slice(0, 2)]: 'good', [rv.best.slice(2, 4)]: 'good' } });
  } else {
    anBoard.set({ fen: cur ? cur.fenAfter : (plies[0]?.fenBefore || new Chess().fen()), orientation: rec.userColor, movable: null, last: cur ? [cur.uci.slice(0, 2), cur.uci.slice(2, 4)] : null, marks: {} });
  }
  const ev = an.evals[ply];
  setEvalBar($('#an-evalbar'), ev ? coach.toCp(ev) : null, rec.userColor);

  // Resumen
  const userRv = an.reviews.filter((r, i) => r && plies[i].color === rec.userColor);
  const head = `<h2>${esc(rec.white)} – ${esc(rec.black)}</h2><p class="meta">${esc(rec.result || '')}${rec.sourceLabel ? ' · ' + esc(rec.sourceLabel) : ''}</p>`;
  const prog = analysing
    ? `<div class="prog"><div style="width:${Math.round((doneCount / total) * 100)}%"></div></div><p class="muted">Analizando jugada ${doneCount} de ${total}…</p>`
    : (an.newPuzzles ? `<p class="meta">${an.newPuzzles} ejercicio${an.newPuzzles > 1 ? 's' : ''} nuevo${an.newPuzzles > 1 ? 's' : ''} con tus errores. <button class="btn ghost" id="an-train">Practicar</button></p>` : '');
  $('#an-summary').innerHTML = head + summaryHtml(summaryOf(userRv)) + prog;
  $('#an-train')?.addEventListener('click', () => goTab('train'));

  // Entrenador
  const coachEl = $('#an-coach');
  if (!cur) coachEl.innerHTML = '<p class="muted">Posición inicial. Avanza con las flechas o pulsa una jugada.</p>';
  else if (!rv) coachEl.innerHTML = `<p class="muted">Analizando ${esc(coach.es(cur.san))}…</p>`;
  else {
    const who = cur.color === rec.userColor ? 'Tu jugada' : 'Jugada del rival';
    const btn = rv.best && !rv.isBest ? `<div class="actions"><button class="btn" id="an-best">${an.showBest ? 'Volver a la partida' : `Ver ${esc(rv.bestSan)} en el tablero`}</button></div>` : '';
    coachEl.innerHTML = `<p class="eyebrow">${who}</p>` + coachCard(rv, btn);
    $('#an-best')?.addEventListener('click', () => { an.showBest = !an.showBest; renderAnalysis(); });
  }

  // Jugadas
  $('#an-moves').innerHTML = movesHtml(plies.map((p, i) => ({ san: p.san, cls: an.reviews[i]?.cls })), ply);
  $('#an-moves').querySelectorAll('.mv').forEach((m) => m.addEventListener('click', () => setPly(Number(m.dataset.ply))));
  $('#an-moves .cur')?.scrollIntoView({ block: 'nearest' });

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
      const x = ((i + 1) / n) * 600;
      html += `<circle cx="${x}" cy="${100 - coach.winPct(coach.toCp(an.evals[i + 1]))}" r="3.5" class="g-${r.cls}"/>`;
    }
  });
  html += `<line x1="${(an.ply / n) * 600}" y1="0" x2="${(an.ply / n) * 600}" y2="100" class="g-cur"/>`;
  svg.innerHTML = html;
}

$('#an-graph').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  setPly(Math.round(((e.clientX - r.left) / r.width) * an.plies.length));
});

function setPly(p) {
  an.ply = Math.max(0, Math.min(an.plies.length, p));
  an.showBest = false;
  renderAnalysis();
}
$$('[data-nav]').forEach((b) => b.addEventListener('click', () => {
  const n = b.dataset.nav;
  setPly(n === 'start' ? 0 : n === 'end' ? an.plies.length : an.ply + (n === 'next' ? 1 : -1));
}));
document.addEventListener('keydown', (e) => {
  if (currentTab !== 'analyze' || !an.rec || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'ArrowRight') setPly(an.ply + 1);
  if (e.key === 'ArrowLeft') setPly(an.ply - 1);
});
$('#an-back').addEventListener('click', () => {
  an.rec = null;
  an.token++;
  show($('#an-view'), false);
  show($('#an-home'), true);
  renderHistory();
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
    trBoard.set({ fen: new Chess().fen(), movable: null, last: null, marks: {}, orientation: 'w' });
    info.innerHTML = data.puzzles.length
      ? '<h2>Estás al día</h2><p class="muted">No tienes ejercicios pendientes hoy. Vuelve mañana o juega y analiza más partidas para crear nuevos.</p>'
      : '<h2>Aún no hay ejercicios</h2><p class="muted">Cada vez que cometas un error en una partida (jugando aquí o importada), se convertirá en un ejercicio para que lo practiques hasta dominarlo.</p>';
  } else {
    const side = p.fen.split(' ')[1];
    const marks = {};
    if (tr.state !== 'ask') { marks[p.best.slice(0, 2)] = 'good'; marks[p.best.slice(2, 4)] = 'good'; }
    trBoard.set({ fen: tr.state === 'ask' ? p.fen : tr.fenShown || p.fen, orientation: side, movable: tr.state === 'ask' ? side : null, last: tr.state === 'ask' ? null : tr.last, marks });
    const head = `<p class="eyebrow">${esc(p.source || '')}</p><h2>Juegan ${side === 'w' ? 'blancas' : 'negras'}. Encuentra la mejor jugada.</h2>
      <p class="muted">En la partida jugaste <b>${esc(p.played)}</b> y fue un error.</p>`;
    if (tr.state === 'ask') info.innerHTML = head + (tr.msg ? `<p class="muted">${tr.msg}</p>` : '') + '<div class="actions"><button class="btn" id="tr-show">Ver la solución</button></div>';
    else {
      const ok = tr.state === 'right';
      info.innerHTML = head + `<div class="verdict ${ok ? 'v-best' : 'v-blunder'}"><span class="vi">${ok ? '✓' : '✗'}</span><div>${tr.msg}</div></div>
        <ul class="notes">${(p.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
        <p class="muted">${ok ? `Volverá dentro de ${INTERVALS[p.box]} día${INTERVALS[p.box] === 1 ? '' : 's'}.` : 'Lo repetirás en unos minutos.'}</p>
        <div class="actions"><button class="btn primary" id="tr-next">Siguiente</button></div>`;
    }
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
  const san = coach.es(c.move(coach.uciToObj(uci)).san);
  tr.fenShown = c.fen();
  tr.last = [uci.slice(0, 2), uci.slice(2, 4)];
  if (uci === p.best) return grade(true, `¡Correcto! <b>${esc(san)}</b> es la mejor jugada.`);
  trBoard.set({ fen: c.fen(), movable: null, last: tr.last, marks: {} });
  $('#tr-info').insertAdjacentHTML('beforeend', '<p class="muted">Comprobando…</p>');
  const [b, a] = await Promise.all([evalFen(p.fen), evalFen(c.fen())]);
  if (tr.p !== p) return;
  const r = coach.review({ fenBefore: p.fen, uci, before: b, after: a });
  if (r.loss < 3) return grade(true, `¡Bien! <b>${esc(san)}</b> también funciona (lo mejor era ${esc(p.bestSan)}).`);
  tr.fenShown = p.fen;
  tr.last = null;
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
  const l = g.filter((x) => x.outcome === 'loss').length;
  const d = g.filter((x) => x.outcome === 'draw').length;
  const accs = data.games.filter((x) => x.summary).slice(0, 10).map((x) => x.summary.accuracy);
  const avg = accs.length ? Math.round(accs.reduce((a, b) => a + b, 0) / accs.length) : '—';
  const due = data.puzzles.filter((p) => p.due <= Date.now()).length;
  const mastered = data.puzzles.filter((p) => p.box >= 4).length;
  $('#tr-stats').innerHTML = `<h2>Tu progreso</h2>
    <div class="stats">
      <div><b>${avg}${accs.length ? '%' : ''}</b><small>precisión media</small></div>
      <div><b>${g.length}</b><small>${g.length ? `partidas · ${w} ganadas` : 'partidas'}</small></div>
      <div><b>${due}</b><small>ejercicios para hoy</small></div>
      <div><b>${mastered}<span class="of">/${data.puzzles.length}</span></b><small>errores dominados</small></div>
    </div>`;
}

updateDueBadge();

function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
