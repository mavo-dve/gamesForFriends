import type { GameContext, PlayerInfo } from '../types';
import { h } from '../../ui/dom';
import {
  CHOOSE_MS, SKIP_MS, CANVAS_W, CANVAS_H, WORDS, mulberry32, wordHash, maskOf, choicesFor, salt, phaseAt, totals, turnPoints, normalize,
  type Shared, type Turn, type Stroke, type Phase,
} from './logic.ts';

const COLORS = ['#111111', '#7c7c7c', '#ffffff', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#ec407a', '#6d4c41', '#26c6da'];
const SIZES = [4, 10, 22];

class Ding {
  muted = false;
  private ac: AudioContext | null = null;
  unlock() { if (!this.ac) { try { this.ac = new AudioContext(); } catch { return; } } if (this.ac.state === 'suspended') void this.ac.resume(); }
  tone(f: number, d = 0.15, v = 0.15, type: OscillatorType = 'triangle', delay = 0) {
    const ac = this.ac; if (!ac || this.muted) return;
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02);
  }
  correct() { [784, 988, 1319].forEach((f, i) => this.tone(f, 0.18, 0.16, 'triangle', i * 0.08)); }
  other() { this.tone(1046, 0.12, 0.1); }
  tick() { this.tone(1500, 0.04, 0.06, 'square'); }
  start() { [523, 784].forEach((f, i) => this.tone(f, 0.2, 0.14, 'triangle', i * 0.12)); }
  reveal() { [659, 523, 392].forEach((f, i) => this.tone(f, 0.22, 0.12, 'sine', i * 0.12)); }
  fanfare() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.25, 0.15, 'triangle', i * 0.13)); }
}

export function runDraw(ctx: GameContext, wrap: HTMLElement) {
  const shared = ctx.shared;
  if (!shared) { wrap.append(h('div', { class: 'golf-loading' }, 'Disegna e indovina si gioca solo in stanza.')); return { destroy() {} }; }
  const meId = ctx.me.uid;
  const byId = new Map<string, PlayerInfo>(ctx.players.map((p) => [p.uid, p]));
  const nameOf = (u: string) => byId.get(u)?.name ?? '?';
  const colorOf = (u: string) => byId.get(u)?.color ?? '#999';
  const uids = ctx.players.map((p) => p.uid);
  const rounds = Number(ctx.settings.rounds) || 2;
  const drawSec = Number(ctx.settings.time) || 80;
  const now = () => ctx.serverNow();
  const sound = new Ding();
  const myWords = new Map<number, string>(); // le parole che ho scelto io (le conosco solo io)
  try { const saved = JSON.parse(sessionStorage.getItem(`draw-${ctx.seed}`) ?? '{}'); for (const [k, v] of Object.entries(saved)) myWords.set(+k, String(v)); } catch { /* niente */ }
  const saveWords = () => { try { sessionStorage.setItem(`draw-${ctx.seed}`, JSON.stringify(Object.fromEntries(myWords))); } catch { /* niente */ } };

  // ---- DOM ----
  const timerEl = h('div', { class: 'dr-timer' });
  const wordEl = h('div', { class: 'dr-word' });
  const roundEl = h('div', { class: 'dr-round' });
  const canvas = h('canvas', { class: 'dr-canvas' }) as HTMLCanvasElement;
  const boardWrap = h('div', { class: 'dr-board' }, canvas);
  const g = canvas.getContext('2d')!;
  let color = COLORS[0], size = SIZES[1], eraser = false;
  const palette = h('div', { class: 'dr-palette' }, ...COLORS.map((c) => h('button', {
    class: 'dr-color', style: { background: c }, 'aria-label': `Colore ${c}`,
    onclick: (e: MouseEvent) => { color = c; eraser = false; markTools(e.currentTarget as HTMLElement); },
  })));
  const sizeBtns = SIZES.map((s) => h('button', { class: 'dr-size', onclick: () => { size = s; markTools(); } }, h('i', { style: { width: `${4 + s * 0.8}px`, height: `${4 + s * 0.8}px` } })));
  const eraserBtn = h('button', { class: 'dr-tool', title: 'Gomma', onclick: () => { eraser = !eraser; markTools(); } }, '🧽');
  const undoBtn = h('button', { class: 'dr-tool', title: 'Annulla', onclick: () => undo() }, '↶');
  const clearBtn = h('button', { class: 'dr-tool', title: 'Cancella tutto', onclick: () => clearAll() }, '🗑️');
  const tools = h('div', { class: 'dr-tools hidden' }, palette, h('div', { class: 'dr-sizes' }, ...sizeBtns, eraserBtn, undoBtn, clearBtn));
  const playersEl = h('div', { class: 'dr-players' });
  const chatEl = h('div', { class: 'dr-chat' });
  const input = h('input', { class: 'dr-input', placeholder: 'Scrivi la parola…', maxlength: 40, autocomplete: 'off', autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
  const sendBtn = h('button', { class: 'btn btn-primary btn-sm' }, 'Invia');
  const overlay = h('div', { class: 'dr-overlay hidden' });
  const muteBtn = h('button', { class: 'dr-mute', onclick: () => { sound.muted = !sound.muted; muteBtn.textContent = sound.muted ? '🔇' : '🔊'; } }, '🔊');
  wrap.append(
    h('div', { class: 'dr-main' },
      h('div', { class: 'dr-head' }, timerEl, wordEl, roundEl, muteBtn),
      boardWrap, tools),
    h('div', { class: 'dr-side' }, playersEl, chatEl, h('form', { class: 'dr-send', onsubmit: (e: Event) => { e.preventDefault(); send(); } }, input, sendBtn)),
    overlay);
  function markTools(colorBtn?: HTMLElement) {
    palette.querySelectorAll('.dr-color').forEach((b) => b.classList.toggle('on', !eraser && (colorBtn ? b === colorBtn : (b as HTMLElement).style.background === hexToRgb(color))));
    sizeBtns.forEach((b, i) => b.classList.toggle('on', SIZES[i] === size));
    eraserBtn.classList.toggle('on', eraser);
  }
  const hexToRgb = (hx: string) => { const n = parseInt(hx.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
  markTools();

  // ---- stato ----
  let sh: Shared = {};
  let phase: Phase = { kind: 'waiting', n: 0, drawer: '', phaseStart: 0, phaseEnd: 0 };
  let finished = false;
  const order = [...uids].sort();
  const rnd = mulberry32(ctx.seed);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  void shared.claim('order', order);
  void shared.claim('startAt', now() + 3000);
  const stop = shared.on((d) => { sh = d as Shared; onChange(); });

  // ---- lavagna ----
  let cssW = 1;
  function layout() {
    const r = boardWrap.getBoundingClientRect();
    cssW = Math.max(1, r.width);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssW * 0.75 * dpr);
    redraw();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(boardWrap);

  function strokePath(points: number[], c: string, w: number) {
    const k = canvas.width / CANVAS_W;
    g.strokeStyle = c; g.fillStyle = c;
    g.lineWidth = w * k; g.lineCap = 'round'; g.lineJoin = 'round';
    if (points.length === 2) { g.beginPath(); g.arc(points[0] * k, points[1] * k, (w * k) / 2, 0, Math.PI * 2); g.fill(); return; }
    g.beginPath();
    g.moveTo(points[0] * k, points[1] * k);
    for (let i = 2; i < points.length - 2; i += 2) {
      const mx = (points[i] + points[i + 2]) / 2, my = (points[i + 1] + points[i + 3]) / 2;
      g.quadraticCurveTo(points[i] * k, points[i + 1] * k, mx * k, my * k);
    }
    g.lineTo(points[points.length - 2] * k, points[points.length - 1] * k);
    g.stroke();
  }
  function redraw() {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height);
    const n = phase.n;
    const strokes = sh.strokes?.[n] ?? {};
    // i pezzi dello stesso tratto vanno uniti per avere curve lisce
    const byStroke = new Map<string, Stroke & { pts: number[] }>();
    for (const key of Object.keys(strokes).sort()) {
      const s = strokes[key];
      if (!s?.p) continue;
      const cur = byStroke.get(s.s);
      if (cur) cur.pts.push(...s.p.slice(2)); else byStroke.set(s.s, { ...s, pts: [...s.p] });
    }
    for (const s of byStroke.values()) if (!pending.has(s.s)) strokePath(s.pts, s.c, s.w);
    // il tratto che sto disegnando io (non ancora tutto inviato)
    for (const [, p] of pending) strokePath(p.pts, p.c, p.w);
  }

  // disegno (solo chi disegna)
  const pending = new Map<string, { pts: number[]; c: string; w: number; sent: number; seq: number }>();
  let current: string | null = null;
  const mySids: string[] = [];
  const amDrawer = () => phase.kind === 'drawing' && phase.drawer === meId;
  const toCanvas = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * CANVAS_W), Math.round(((e.clientY - r.top) / r.height) * CANVAS_H)];
  };
  canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    if (!amDrawer()) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    current = `${now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    mySids.push(current);
    pending.set(current, { pts: toCanvas(e), c: eraser ? '#ffffff' : color, w: eraser ? size * 2.2 : size, sent: 0, seq: 0 });
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    const p = pending.get(current)!;
    const [x, y] = toCanvas(e);
    const lx = p.pts[p.pts.length - 2], ly = p.pts[p.pts.length - 1];
    if (Math.hypot(x - lx, y - ly) < 3) return;
    p.pts.push(x, y);
    // disegno subito il pezzetto nuovo
    const k = canvas.width / CANVAS_W;
    g.strokeStyle = p.c; g.lineWidth = p.w * k; g.lineCap = 'round';
    g.beginPath(); g.moveTo(lx * k, ly * k); g.lineTo(x * k, y * k); g.stroke();
  });
  const endStroke = () => { if (current) { flush(current, true); current = null; } };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  function flush(sid: string, last = false) {
    const p = pending.get(sid);
    if (!p) return;
    const from = Math.max(0, p.sent - 2);
    if (p.pts.length > p.sent || last) {
      const chunk = p.pts.slice(from);
      if (chunk.length >= 2) {
        const key = `${sid}_${String(p.seq++).padStart(3, '0')}`;
        void shared!.set(`strokes/${phase.n}/${key}`, { s: sid, c: p.c, w: p.w, p: chunk } satisfies Stroke);
      }
      p.sent = p.pts.length;
    }
    if (last) setTimeout(() => { pending.delete(sid); }, 600);
  }
  const flushTimer = window.setInterval(() => { if (current) flush(current); }, 110);
  function undo() {
    const sid = mySids.pop();
    if (!sid || !amDrawer()) return;
    pending.delete(sid);
    const strokes = sh.strokes?.[phase.n] ?? {};
    for (const key of Object.keys(strokes)) if (key.startsWith(sid + '_')) void shared!.set(`strokes/${phase.n}/${key}`, null);
  }
  function clearAll() {
    if (!amDrawer()) return;
    mySids.length = 0; pending.clear();
    void shared!.set(`strokes/${phase.n}`, null);
  }

  // ---- tentativi ----
  function send() {
    sound.unlock();
    const txt = input.value.trim().slice(0, 40);
    if (!txt) return;
    input.value = '';
    const turn = sh.turns?.[phase.n];
    if (phase.kind !== 'drawing' || !turn?.hash || phase.drawer === meId) {
      if (phase.drawer === meId && phase.kind === 'drawing') return;
      void shared!.push(`chat/${phase.n}`, { u: meId, t: txt, at: now() });
      return;
    }
    if (sh.correct?.[phase.n]?.[meId]) return;
    if (wordHash(txt, salt(ctx.seed, phase.n)) === turn.hash) {
      void shared!.claim(`correct/${phase.n}/${meId}`, now());
      sound.correct();
      flashWord();
    } else void shared!.push(`chat/${phase.n}`, { u: meId, t: txt, at: now() });
  }
  const flashWord = () => { wordEl.classList.remove('pop'); void wordEl.offsetWidth; wordEl.classList.add('pop'); };

  // ---- cambi di stato ----
  let lastPhaseKey = '';
  let seenCorrect = new Set<string>();
  function onChange() {
    const t = now();
    phase = phaseAt(sh, uids, rounds, t);
    const key = `${phase.kind}-${phase.n}`;
    if (key !== lastPhaseKey) { lastPhaseKey = key; onPhase(); }
    // nuovi "ha indovinato"
    for (const u of Object.keys(sh.correct?.[phase.n] ?? {})) {
      const k = `${phase.n}-${u}`;
      if (!seenCorrect.has(k)) { seenCorrect.add(k); if (u !== meId) sound.other(); }
    }
    redraw();
    renderSide();
    renderHead();
  }

  function onPhase() {
    overlay.classList.add('hidden');
    tools.classList.toggle('hidden', !(phase.kind === 'drawing' && phase.drawer === meId));
    input.disabled = false;
    if (phase.kind === 'choosing') {
      if (phase.drawer === meId) showChoices();
      else showInfo(`✏️ ${nameOf(phase.drawer)} sta scegliendo cosa disegnare…`);
      mySids.length = 0; pending.clear();
    } else if (phase.kind === 'drawing') {
      sound.start();
      if (phase.drawer === meId) { input.disabled = true; input.placeholder = 'Stai disegnando!'; }
      else input.placeholder = 'Scrivi la parola…';
    } else if (phase.kind === 'reveal') {
      sound.reveal();
      showReveal();
    } else if (phase.kind === 'final') showFinal();
  }

  function showInfo(txt: string) {
    overlay.className = 'dr-overlay info';
    overlay.replaceChildren(h('div', { class: 'dr-card' }, h('b', {}, txt)));
  }
  function showChoices() {
    const words = choicesFor(ctx.seed, phase.n);
    const n = phase.n;
    const pick = (w: string) => {
      if (sh.turns?.[n]) return;
      myWords.set(n, w); saveWords();
      const start = now();
      void shared!.claim(`turns/${n}`, { drawer: meId, hash: wordHash(w, salt(ctx.seed, n)), mask: maskOf(w), start, dur: drawSec } satisfies Turn);
      overlay.classList.add('hidden');
    };
    overlay.className = 'dr-overlay choose';
    const bar = h('i');
    overlay.replaceChildren(h('div', { class: 'dr-card' },
      h('b', {}, 'Tocca a te! Scegli cosa disegnare'),
      h('div', { class: 'dr-choices' }, ...words.map((w) => h('button', { class: 'btn btn-primary', onclick: () => pick(w) }, w))),
      h('div', { class: 'dr-bar' }, bar)));
    const t0 = phase.phaseStart;
    const tick = () => {
      if (phase.kind !== 'choosing' || phase.n !== n) return;
      const left = t0 + CHOOSE_MS - now();
      bar.style.width = `${Math.max(0, (left / CHOOSE_MS) * 100)}%`;
      if (left <= 0) pick(words[0]); else requestAnimationFrame(tick);
    };
    tick();
  }
  function showReveal() {
    const n = phase.n;
    const turn = sh.turns?.[n];
    const pts = turn ? turnPoints(turn, sh.correct?.[n], uids) : {};
    const word = turn?.word ?? myWords.get(n);
    overlay.className = 'dr-overlay reveal';
    overlay.replaceChildren(h('div', { class: 'dr-card' },
      turn?.skipped ? h('b', {}, `${nameOf(phase.drawer)} ha saltato il turno`) : h('p', { class: 'muted' }, 'La parola era'),
      turn?.skipped ? null : h('div', { class: 'dr-reveal-word' }, word ?? '…'),
      h('div', { class: 'dr-pts' }, ...uids.filter((u) => pts[u]).sort((a, b) => pts[b] - pts[a]).map((u) => h('span', {}, h('i', { style: { background: colorOf(u) } }), `${nameOf(u)} +${pts[u]}`))),
      Object.keys(pts).length ? null : h('p', { class: 'muted' }, 'Nessuno ha indovinato 😅')));
  }
  function showFinal() {
    if (finished) return;
    finished = true;
    const tot = totals(sh, uids);
    const rank = [...uids].sort((a, b) => tot[b] - tot[a]);
    overlay.className = 'dr-overlay final';
    const podium = h('div', { class: 'dr-podium' }, ...[1, 0, 2].map((i) => rank[i] ? h('div', { class: `p${i + 1}` },
      h('span', { class: 'medal' }, ['🥇', '🥈', '🥉'][i]),
      h('b', { style: { color: colorOf(rank[i]) } }, nameOf(rank[i])),
      h('small', {}, `${tot[rank[i]]} punti`),
      h('div', { class: 'step' }, String(i + 1))) : h('div')));
    overlay.replaceChildren(h('div', { class: 'dr-card' }, h('b', {}, 'Fine partita!'), podium));
    sound.fanfare();
    confetti();
    const iWon = rank[0] === meId && (tot[meId] ?? 0) > 0;
    setTimeout(() => ctx.finish({ score: tot[meId] ?? 0, label: `${tot[meId] ?? 0} punti`, lb: { variant: 'vittorie', kind: 'wins', win: iWon } }), 4500);
  }
  function confetti() {
    const box = h('div', { class: 'dr-confetti' });
    for (let i = 0; i < 80; i++) box.append(h('i', { style: { left: `${Math.random() * 100}%`, background: COLORS[3 + (i % 9)], animationDelay: `${Math.random() * 1.2}s`, animationDuration: `${2 + Math.random() * 1.5}s` } }));
    overlay.append(box);
  }

  // ---- intestazione e lato ----
  function renderHead() {
    const t = now();
    const turn = sh.turns?.[phase.n];
    const totalTurns = rounds * Math.max(1, (sh.order ?? order).length);
    roundEl.textContent = phase.kind === 'final' ? 'Finale' : `Turno ${Math.min(phase.n + 1, totalTurns)}/${totalTurns}`;
    if (phase.kind === 'drawing' && turn && !turn.skipped) {
      const left = Math.max(0, Math.ceil((phase.phaseEnd - t) / 1000));
      timerEl.textContent = String(left);
      timerEl.classList.toggle('low', left <= 10);
      if (phase.drawer === meId) wordEl.replaceChildren(h('small', {}, 'Disegna: '), h('b', {}, myWords.get(phase.n) ?? '?'));
      else if (sh.correct?.[phase.n]?.[meId]) wordEl.replaceChildren(h('b', { class: 'ok' }, '✓ Indovinato! Aspetta gli altri'));
      else {
        const mask = [...(turn.mask ?? '')].map((ch, i) => (ch === ' ' ? ' ' : turn.hints?.[i] ?? '_')).join(' ');
        const letters = (turn.mask ?? '').replace(/ /g, '').length;
        wordEl.replaceChildren(h('b', { class: 'mask' }, mask), h('small', {}, ` ${letters}`));
      }
    } else {
      timerEl.textContent = phase.kind === 'choosing' ? '…' : '';
      timerEl.classList.remove('low');
      wordEl.replaceChildren(h('small', {}, phase.kind === 'waiting' ? 'Si parte…' : phase.kind === 'choosing' ? `${nameOf(phase.drawer)} sceglie la parola` : phase.kind === 'reveal' ? 'Fine turno' : 'Fine partita'));
    }
  }
  function renderSide() {
    const tot = totals(sh, uids);
    const correct = sh.correct?.[phase.n] ?? {};
    playersEl.replaceChildren(...[...uids].sort((a, b) => tot[b] - tot[a]).map((u) => h('div', { class: `dr-p${correct[u] ? ' ok' : ''}${u === meId ? ' me' : ''}` },
      h('i', { style: { background: colorOf(u) } }),
      h('span', { class: 'n' }, nameOf(u)),
      phase.drawer === u && phase.kind !== 'final' ? h('span', {}, '✏️') : correct[u] ? h('span', {}, '✅') : null,
      h('b', {}, String(tot[u] ?? 0)))));
    // chat: tentativi sbagliati + "ha indovinato"
    const lines: { at: number; el: HTMLElement }[] = [];
    for (const m of Object.values(sh.chat?.[phase.n] ?? {})) lines.push({ at: m.at, el: h('div', {}, h('b', { style: { color: colorOf(m.u) } }, nameOf(m.u) + ': '), m.t) });
    const turn = sh.turns?.[phase.n];
    for (const [u, at] of Object.entries(correct)) lines.push({ at, el: h('div', { class: 'sys' }, `✅ ${nameOf(u)} ha indovinato!${turn ? ` (+${turnPoints(turn, correct, uids)[u] ?? 0})` : ''}`) });
    if (phase.kind === 'drawing' && turn && !turn.skipped) lines.push({ at: turn.start - 1, el: h('div', { class: 'sys' }, `✏️ Disegna ${nameOf(turn.drawer)}`) });
    lines.sort((a, b) => a.at - b.at);
    const atBottom = chatEl.scrollTop + chatEl.clientHeight >= chatEl.scrollHeight - 30;
    chatEl.replaceChildren(...lines.map((l) => l.el));
    if (atBottom) chatEl.scrollTop = chatEl.scrollHeight;
  }

  // ---- compiti periodici: aiuti, svelamento, turni saltati ----
  let lastSec = -1;
  const loop = window.setInterval(() => {
    const t = now();
    const prevKey = lastPhaseKey;
    phase = phaseAt(sh, uids, rounds, t);
    if (`${phase.kind}-${phase.n}` !== prevKey) onChange();
    renderHead();
    const turn = sh.turns?.[phase.n];
    // chi disegna scopre qualche lettera col passare del tempo
    if (phase.kind === 'drawing' && phase.drawer === meId && turn && !turn.skipped) {
      const word = normalize(myWords.get(phase.n) ?? '');
      const frac = (t - turn.start) / (turn.dur * 1000);
      const letters = [...word].map((c, i) => [c, i] as const).filter(([c]) => c !== ' ');
      const wanted = (letters.length >= 4 && frac > 0.45 ? 1 : 0) + (letters.length >= 6 && frac > 0.7 ? 1 : 0);
      const have = Object.keys(turn.hints ?? {}).length;
      if (have < wanted) {
        const free = letters.filter(([, i]) => !turn.hints?.[i]);
        const [c, i] = free[Math.floor(Math.random() * free.length)];
        void shared!.set(`turns/${phase.n}/hints/${i}`, c);
      }
      const left = Math.ceil((phase.phaseEnd - t) / 1000);
      if (left <= 10 && left !== lastSec) { lastSec = left; sound.tick(); }
    } else if (phase.kind === 'drawing' && turn && !turn.skipped) {
      const left = Math.ceil((phase.phaseEnd - t) / 1000);
      if (left <= 10 && left !== lastSec) { lastSec = left; sound.tick(); }
    }
    // a fine turno chi ha disegnato svela la parola
    if (phase.kind === 'reveal' && phase.drawer === meId && turn && !turn.word && !turn.skipped && myWords.has(phase.n)) {
      void shared!.set(`turns/${phase.n}/word`, myWords.get(phase.n));
    }
    if (phase.kind === 'reveal' && turn?.word && overlay.querySelector('.dr-reveal-word')?.textContent === '…') showReveal();
    // chi deve disegnare non c'è: dopo un po' si salta il turno
    if (phase.kind === 'choosing' && t > phase.phaseStart + SKIP_MS) {
      void shared!.claim(`turns/${phase.n}`, { drawer: phase.drawer, start: t, dur: 0, skipped: true } satisfies Turn);
    }
  }, 250);

  // solo in sviluppo
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__draw = {
      state: () => ({ phase, sh, myWords: Object.fromEntries(myWords) }),
      guess: (w: string) => { input.value = w; send(); },
      // trova la parola provando tutta la lista (solo per i test automatici)
      cheat: () => { const turn = sh.turns?.[phase.n]; return turn?.hash ? WORDS.find((w) => wordHash(w, salt(ctx.seed, phase.n)) === turn.hash) : undefined; },
      pick: (i: number) => (overlay.querySelectorAll('.dr-choices button')[i] as HTMLButtonElement | undefined)?.click(),
      scribble: () => {
        // disegna una spirale per le prove
        const sid = `${now().toString(36)}zz`;
        const pts: number[] = [];
        for (let a = 0; a < 30; a += 0.25) pts.push(Math.round(500 + Math.cos(a) * a * 9), Math.round(375 + Math.sin(a) * a * 9));
        void shared!.set(`strokes/${phase.n}/${sid}_000`, { s: sid, c: color, w: size, p: pts } satisfies Stroke);
      },
    };
  }

  return {
    destroy() {
      clearInterval(loop);
      clearInterval(flushTimer);
      ro.disconnect();
      stop();
    },
  };
}
