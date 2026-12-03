// Motor Stockfish (WebAssembly) en un Web Worker, hablando UCI.
// Todo corre en el dispositivo del usuario: análisis ilimitado y sin coste de servidor.

export class Engine {
  constructor(url) {
    this.worker = new Worker(url);
    this.handlers = [];
    this.worker.onmessage = (e) => {
      const line = String(e.data);
      for (const h of [...this.handlers]) h(line);
    };
    this.chain = this._cmd(['uci'], (l) => l === 'uciok')
      .then(() => this._cmd(['isready'], (l) => l === 'readyok'));
  }

  _cmd(cmds, done, onLine) {
    return new Promise((resolve) => {
      const h = (l) => {
        if (onLine) onLine(l);
        if (done(l)) {
          this.handlers = this.handlers.filter((x) => x !== h);
          resolve(l);
        }
      };
      this.handlers.push(h);
      for (const c of cmds) this.worker.postMessage(c);
    });
  }

  _enqueue(fn) {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => {});
    return p;
  }

  // Devuelve { best, pv, cp, mate } con la puntuación desde el punto de vista de las blancas.
  analyse(fen, { depth = 12, skill = 20 } = {}) {
    return this._enqueue(async () => {
      await this._cmd([`setoption name Skill Level value ${skill}`, 'isready'], (l) => l === 'readyok');
      let last = { pv: [] };
      const bm = await this._cmd(
        [`position fen ${fen}`, `go depth ${depth}`],
        (l) => l.startsWith('bestmove'),
        (l) => {
          if (!l.startsWith('info') || !l.includes(' score ')) return;
          if (l.includes('bound')) return;
          if (/ multipv (\d+)/.test(l) && !/ multipv 1 /.test(l)) return;
          const s = l.match(/ score (cp|mate) (-?\d+)/);
          const pv = l.match(/ pv (.+)$/);
          if (s) last = { type: s[1], val: Number(s[2]), pv: pv ? pv[1].trim().split(/\s+/) : last.pv };
        },
      );
      const best = bm.split(/\s+/)[1];
      const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
      return {
        best: best && best !== '(none)' ? best : null,
        pv: last.pv || [],
        cp: last.type === 'cp' ? sign * last.val : null,
        mate: last.type === 'mate' ? sign * last.val : null,
      };
    });
  }
}
