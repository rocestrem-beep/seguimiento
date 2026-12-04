// Tablero: pulsar o arrastrar para mover, con coronación.
import { Chess } from './vendor/chess.js';

const FILES = 'abcdefgh';

export class Board {
  constructor(el) {
    this.el = el;
    el.classList.add('board');
    this.orientation = 'w';
    this.fen = new Chess().fen();
    this.movable = null; // 'w' | 'b' | null: quién puede mover con el ratón/dedo
    this.onMove = null;
    this.last = null; // [from, to]
    this.marks = {}; // { e4: 'hint' | 'good' | 'bad' }
    this.sel = null;
    this.drag = null;
    el.addEventListener('pointerdown', (e) => this._down(e));
    window.addEventListener('pointermove', (e) => this._dragMove(e));
    window.addEventListener('pointerup', (e) => this._up(e));
    this.render();
  }

  set(opts) {
    if (!('anim' in opts)) opts.anim = null;
    Object.assign(this, opts);
    this.sel = null;
    this.render();
  }

  _squares() {
    const out = [];
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const rank = this.orientation === 'w' ? 8 - i : i + 1;
        const file = this.orientation === 'w' ? FILES[j] : FILES[7 - j];
        out.push(file + rank);
      }
    }
    return out;
  }

  render() {
    const c = new Chess(this.fen);
    this.chess = c;
    const targets = this.sel ? c.moves({ square: this.sel, verbose: true }).map((m) => m.to) : [];
    let checkSq = null;
    if (c.inCheck()) {
      for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === c.turn()) checkSq = p.square;
    }
    let html = '';
    this._squares().forEach((sq, idx) => {
      const p = c.get(sq);
      const light = (FILES.indexOf(sq[0]) + Number(sq[1])) % 2 === 0;
      const cls = ['sq', light ? 'l' : 'd'];
      if (this.last && this.last.includes(sq)) cls.push('last');
      if (this.sel === sq) cls.push('sel');
      if (checkSq === sq) cls.push('check');
      if (this.marks[sq]) cls.push('m-' + this.marks[sq]);
      let coords = '';
      if (idx % 8 === 0) coords += `<em class="rk">${sq[1]}</em>`;
      if (idx >= 56) coords += `<em class="fl">${sq[0]}</em>`;
      const piece = p ? `<span class="pc c-${p.color} t-${p.type}"></span>` : '';
      const dot = targets.includes(sq) ? `<i class="${p ? 'cap' : 'dot'}"></i>` : '';
      html += `<div class="${cls.join(' ')}" data-sq="${sq}">${coords}${piece}${dot}</div>`;
    });
    this.el.innerHTML = html;
    if (this.anim) this._animate(this.anim);
    this.anim = null;
  }

  // Desliza la pieza de `from` a `to` (la posición ya está dibujada con la pieza en `to`).
  _animate([from, to]) {
    const sqs = this._squares();
    const a = sqs.indexOf(from);
    const b = sqs.indexOf(to);
    const sqEl = this.el.querySelector(`[data-sq="${to}"]`);
    const pc = sqEl?.querySelector('.pc');
    if (a < 0 || b < 0 || !pc || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = ((a % 8) - (b % 8)) * 100;
    const dy = (Math.floor(a / 8) - Math.floor(b / 8)) * 100;
    sqEl.classList.add('moving');
    pc.style.transform = `translate(${dx}%, ${dy}%)`;
    pc.getBoundingClientRect();
    pc.style.transition = 'transform .16s ease-out';
    pc.style.transform = '';
    pc.addEventListener('transitionend', () => sqEl.classList.remove('moving'), { once: true });
  }

  _canMove() {
    return this.movable && this.chess.turn() === this.movable && !this.chess.isGameOver();
  }

  _down(e) {
    const sqEl = e.target.closest('.sq');
    if (!sqEl || !this._canMove()) return;
    e.preventDefault();
    const sq = sqEl.dataset.sq;
    if (this.sel && this.sel !== sq && this._tryMove(this.sel, sq)) return;
    const p = this.chess.get(sq);
    if (p && p.color === this.chess.turn()) {
      this.sel = sq;
      this.render();
      this.drag = { sq, x0: e.clientX, y0: e.clientY, ghost: null };
    } else if (this.sel) {
      this.sel = null;
      this.render();
    }
  }

  _dragMove(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
      const pc = this.el.querySelector(`[data-sq="${d.sq}"] .pc`);
      if (!pc) return;
      d.ghost = pc.cloneNode(true);
      d.ghost.classList.add('ghost');
      const r = pc.getBoundingClientRect();
      d.ghost.style.width = r.width + 'px';
      d.ghost.style.height = r.height + 'px';
      document.body.appendChild(d.ghost);
      pc.style.opacity = '0.25';
    }
    d.ghost.style.left = e.clientX + 'px';
    d.ghost.style.top = e.clientY + 'px';
  }

  _up(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.ghost) return;
    d.ghost.remove();
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq');
    const to = target && this.el.contains(target) ? target.dataset.sq : null;
    if (to && to !== d.sq && this._tryMove(d.sq, to)) return;
    this.render();
  }

  _tryMove(from, to) {
    const ms = this.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!ms.length) return false;
    this.sel = null;
    if (ms.length > 1 || ms[0].promotion) {
      this._promo(from, to, ms[0].color);
      return true;
    }
    this.onMove?.(from + to);
    return true;
  }

  _promo(from, to, color) {
    this.render();
    const box = document.createElement('div');
    box.className = 'promo';
    box.innerHTML = ['q', 'r', 'b', 'n']
      .map((t) => `<button data-t="${t}"><span class="pc c-${color} t-${t}"></span></button>`)
      .join('');
    box.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const b = e.target.closest('button');
      box.remove();
      if (b) this.onMove?.(from + to + b.dataset.t);
      else this.render();
    });
    this.el.appendChild(box);
  }
}
