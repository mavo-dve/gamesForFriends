import { h } from '../../ui/dom';
import type { TaskKind } from './logic';

/**
 * I minigiochi dei compiti. Ognuno apre un pannello sopra la mappa;
 * onDone viene chiamato quando il compito è completato.
 */
export function openTask(parent: HTMLElement, kind: TaskKind, label: string, onDone: () => void, onClose: () => void) {
  const body = h('div', { class: 'tt-task-body' });
  const closeBtn = h('button', { class: 'tt-x', 'aria-label': 'Chiudi', onclick: () => close() }, '✕');
  const panel = h('div', { class: 'tt-task' }, h('div', { class: 'tt-task-head' }, h('b', {}, label), closeBtn), body);
  const backdrop = h('div', { class: 'tt-task-wrap' }, panel);
  parent.append(backdrop);
  let cleanup: (() => void) | null = null;
  let finished = false;

  function done() {
    if (finished) return;
    finished = true;
    panel.classList.add('ok');
    body.append(h('div', { class: 'tt-task-ok' }, '✔ Fatto!'));
    onDone();
    setTimeout(() => close(), 650);
  }
  function close() {
    cleanup?.();
    backdrop.remove();
    onClose();
  }

  if (kind === 'wires') cleanup = wires(body, done);
  else if (kind === 'sequence') cleanup = sequence(body, done);
  else if (kind === 'charge') cleanup = charge(body, done);
  else if (kind === 'calibrate') cleanup = calibrate(body, done);
  else cleanup = download(body, done);

  return { close };
}

// ------------------------------------------------------------------ collega i cavi

function wires(body: HTMLElement, done: () => void) {
  const colors = ['#ff4d4d', '#ffd23f', '#3fa9ff', '#c05cff'];
  const right = [...colors].sort(() => Math.random() - 0.5);
  const W = 300, H = 240, ys = [40, 95, 150, 205];
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.classList.add('tt-wires');
  const lines = document.createElementNS(NS, 'g');
  svg.append(lines);
  const mk = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  colors.forEach((c, i) => {
    svg.append(mk('rect', { x: 0, y: ys[i] - 9, width: 34, height: 18, rx: 4, fill: c }));
    svg.append(mk('circle', { cx: 40, cy: ys[i], r: 11, fill: c, stroke: '#fff', 'stroke-width': 3, 'data-l': i, class: 'tt-node' }));
  });
  right.forEach((c, i) => {
    svg.append(mk('rect', { x: W - 34, y: ys[i] - 9, width: 34, height: 18, rx: 4, fill: c }));
    svg.append(mk('circle', { cx: W - 40, cy: ys[i], r: 11, fill: c, stroke: '#fff', 'stroke-width': 3, 'data-r': i, class: 'tt-node' }));
  });
  body.append(h('p', { class: 'tt-hint' }, 'Trascina ogni cavo sul connettore dello stesso colore'), svg);

  const connected = new Set<number>();
  let drag: { i: number; line: SVGLineElement } | null = null;
  const pt = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const down = (e: PointerEvent) => {
    const t = e.target as Element;
    const li = t.getAttribute('data-l');
    if (li === null || connected.has(+li)) return;
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    const i = +li;
    const line = mk('line', { x1: 40, y1: ys[i], x2: 40, y2: ys[i], stroke: colors[i], 'stroke-width': 9, 'stroke-linecap': 'round' }) as SVGLineElement;
    lines.append(line);
    drag = { i, line };
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const p = pt(e);
    drag.line.setAttribute('x2', String(p.x)); drag.line.setAttribute('y2', String(p.y));
  };
  const up = (e: PointerEvent) => {
    if (!drag) return;
    const p = pt(e);
    const j = ys.findIndex((y) => Math.hypot(W - 40 - p.x, y - p.y) < 30);
    if (j >= 0 && right[j] === colors[drag.i]) {
      drag.line.setAttribute('x2', String(W - 40)); drag.line.setAttribute('y2', String(ys[j]));
      connected.add(drag.i);
      if (connected.size === colors.length) done();
    } else drag.line.remove();
    drag = null;
  };
  svg.addEventListener('pointerdown', down);
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', up);
  return () => {};
}

// ------------------------------------------------------------------ sequenza

function sequence(body: HTMLElement, done: () => void) {
  const nums = Array.from({ length: 10 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
  let next = 1;
  const grid = h('div', { class: 'tt-seq' });
  const status = h('p', { class: 'tt-hint' }, 'Tocca i numeri da 1 a 10, in ordine');
  const paint = () => grid.replaceChildren(...nums.map((n) => h('button', {
    class: `tt-seq-b${n < next ? ' on' : ''}`,
    onclick: (e: MouseEvent) => {
      if (n === next) { next++; paint(); if (next > 10) done(); }
      else if (n >= next) {
        next = 1; paint();
        grid.classList.remove('shake'); void grid.offsetWidth; grid.classList.add('shake');
      }
      (e.currentTarget as HTMLElement).blur();
    },
  }, String(n))));
  paint();
  body.append(status, grid);
  return () => {};
}

// ------------------------------------------------------------------ tieni premuto

function charge(body: HTMLElement, done: () => void) {
  const bar = h('div', { class: 'tt-bar' }, h('i'));
  const btn = h('button', { class: 'tt-big' }, 'Tieni premuto');
  body.append(h('p', { class: 'tt-hint' }, 'Tieni premuto finché la barra è piena'), bar, btn);
  let held = false, p = 0, last = performance.now(), raf = 0;
  const loop = (now: number) => {
    const dt = (now - last) / 1000; last = now;
    p = held ? Math.min(1, p + dt / 3) : Math.max(0, p - dt / 1.2);
    (bar.firstChild as HTMLElement).style.width = `${p * 100}%`;
    if (p >= 1) { done(); return; }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const on = (e: Event) => { e.preventDefault(); held = true; btn.classList.add('on'); };
  const off = () => { held = false; btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('pointercancel', off);
  return () => cancelAnimationFrame(raf);
}

// ------------------------------------------------------------------ calibra

function calibrate(body: HTMLElement, done: () => void) {
  const track = h('div', { class: 'tt-cal' }, h('span', { class: 'zone' }), h('i', { class: 'mark' }));
  const lights = h('div', { class: 'tt-lights' }, h('b'), h('b'), h('b'));
  const btn = h('button', { class: 'tt-big' }, 'FERMA');
  body.append(h('p', { class: 'tt-hint' }, "Ferma l'indicatore nella zona verde, 3 volte"), lights, track, btn);
  const zone = track.querySelector('.zone') as HTMLElement;
  const mark = track.querySelector('.mark') as HTMLElement;
  let hits = 0, pos = 0, dir = 1, raf = 0, last = performance.now();
  let zStart = 0, zWidth = 0;
  const newZone = () => {
    zWidth = 0.22 - hits * 0.05;
    zStart = 0.1 + Math.random() * (0.8 - zWidth);
    zone.style.left = `${zStart * 100}%`; zone.style.width = `${zWidth * 100}%`;
  };
  newZone();
  const loop = (now: number) => {
    const dt = (now - last) / 1000; last = now;
    pos += dir * dt * (0.7 + hits * 0.25);
    if (pos > 1) { pos = 1; dir = -1; } else if (pos < 0) { pos = 0; dir = 1; }
    mark.style.left = `${pos * 100}%`;
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  btn.onclick = () => {
    const ok = pos >= zStart && pos <= zStart + zWidth;
    if (ok) hits++; else hits = 0;
    [...lights.children].forEach((b, i) => b.classList.toggle('on', i < hits));
    track.classList.remove('miss', 'hit'); void track.offsetWidth; track.classList.add(ok ? 'hit' : 'miss');
    if (hits >= 3) { cancelAnimationFrame(raf); done(); } else newZone();
  };
  return () => cancelAnimationFrame(raf);
}

// ------------------------------------------------------------------ scarica dati

function download(body: HTMLElement, done: () => void) {
  const bar = h('div', { class: 'tt-bar' }, h('i'));
  const info = h('p', { class: 'tt-hint' }, 'Avvia il trasferimento e resta qui finché non finisce');
  const btn = h('button', { class: 'tt-big' }, 'Avvia');
  body.append(info, bar, btn);
  let raf = 0;
  btn.onclick = () => {
    btn.disabled = true;
    const t0 = performance.now(), dur = 5000;
    const loop = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      (bar.firstChild as HTMLElement).style.width = `${p * 100}%`;
      btn.textContent = `${Math.round(p * 100)}% · ${Math.ceil((dur - (now - t0)) / 1000)} s`;
      if (p >= 1) { done(); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  };
  return () => cancelAnimationFrame(raf);
}
