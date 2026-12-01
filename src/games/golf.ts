import type { GameModule, GameContext, PlayerInfo } from './types';
import { h } from '../ui/dom';
import { mulberry32 } from '../core/random';
import { HOLES, mirror, W, H, type HoleDef, type Pt, type Rect } from './golf-holes';

/**
 * Minigolf. Tutti i giocatori della stanza fanno le stesse buche (scelte e specchiate col seme)
 * nello stesso momento, e vedono le palline degli altri come "fantasmi" se sono sulla stessa buca.
 *
 * Fisica a passo fisso (1/240 s) indipendente dagli FPS: va uguale a 60 e a 120 Hz.
 * Tiro: trascina all'indietro (ovunque sullo schermo) e rilascia, come una fionda.
 */

const BALL_R = 10;
const CUP_R = 16;
const STEP = 1 / 240;
const MAX_SPEED = 1300;
const MAX_DRAG = 260; // unità di campo trascinate per la potenza massima
const STOP_SPEED = 8;
const SINK_SPEED = 470;
const WALL_PAD = 7;
const GRASS = { c: 70, k: 0.9 };
const SAND = { c: 380, k: 3.5 };

interface Live { h: number; s: number; tot: number; x: number; y: number; done: boolean }
interface Seg { ax: number; ay: number; bx: number; by: number; pad: number; vx: number; vy: number; e: number }

const rectSegs = ([x, y, w, hh]: Rect, pad: number, vx = 0, vy = 0, e = 0.72): Seg[] => [
  { ax: x, ay: y, bx: x + w, by: y, pad, vx, vy, e },
  { ax: x + w, ay: y, bx: x + w, by: y + hh, pad, vx, vy, e },
  { ax: x + w, ay: y + hh, bx: x, by: y + hh, pad, vx, vy, e },
  { ax: x, ay: y + hh, bx: x, by: y, pad, vx, vy, e },
];
const inRect = (x: number, y: number, [rx, ry, rw, rh]: Rect) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
function inPoly(x: number, y: number, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function verdict(strokes: number, par: number) {
  if (strokes === 1) return 'Buca in uno! 🎉';
  const d = strokes - par;
  return ({ [-3]: 'Albatross! 🦅', [-2]: 'Eagle! 🦅', [-1]: 'Birdie! 🐦', 0: 'Par 👍', 1: 'Bogey', 2: 'Doppio bogey' } as Record<number, string>)[d] ?? `+${d}`;
}
const diffTxt = (d: number) => (d === 0 ? 'pari' : d > 0 ? `+${d}` : `${d}`);

export const golf: GameModule = {
  id: 'golf',
  name: 'Minigolf',
  emoji: '⛳',
  tagline: 'Buche con ostacoli, chi fa meno colpi',
  better: 'lower',
  maxPlayers: 8,
  settingsFields: [
    {
      key: 'holes', label: 'Buche', type: 'choice',
      options: [{ value: 3, label: '3' }, { value: 6, label: '6' }, { value: 9, label: '9' }],
    },
  ],
  defaultSettings: { holes: 6 },
  describeSettings: (s) => `${s.holes} buche`,

  start(ctx: GameContext) {
    // ---- percorso: stesse buche per tutti grazie al seme ----
    const rand = mulberry32(ctx.seed);
    const n = Math.min(HOLES.length, Number(ctx.settings.holes) || 6);
    // Fisher-Yates (non sort casuale: l'ordine dei confronti cambia tra browser e i percorsi diverrebbero diversi)
    const idx = HOLES.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    idx.length = n;
    idx.sort((a, b) => a - b);
    const course: HoleDef[] = idx.map((i) => (rand() < 0.5 ? mirror(HOLES[i]) : HOLES[i]));
    const totalPar = course.reduce((a, c) => a + c.par, 0);

    // ---- DOM ----
    const canvas = h('canvas', { class: 'golf-canvas' }) as HTMLCanvasElement;
    const hud = h('div', { class: 'golf-hud' });
    const peersBox = h('div', { class: 'golf-peers' });
    const banner = h('div', { class: 'golf-banner hidden' });
    const wrap = h('div', { class: 'golf' }, canvas, hud, ctx.mode === 'room' ? peersBox : null, banner);
    ctx.container.append(wrap);
    const g = canvas.getContext('2d')!;

    // ---- stato ----
    let holeI = 0;
    let hole = course[0];
    let statics: Seg[] = [];
    let strokes = 0;
    const cards: number[] = [];
    let bx = 0, by = 0, vx = 0, vy = 0;
    let lastX = 0, lastY = 0;
    let phase: 'intro' | 'play' | 'roll' | 'splash' | 'sunk' | 'over' = 'intro';
    let phaseT = 0; // secondi nella fase corrente
    let t = 0; // tempo della buca (ostacoli mobili)
    let sinkScale = 1;
    let aiming = false;
    let aimStart: Pt = [0, 0];
    let aimNow: Pt = [0, 0];
    let finished = false;
    const cap = () => hole.par + 4;
    const total = () => cards.reduce((a, b) => a + b, 0);
    const parSoFar = () => course.slice(0, cards.length).reduce((a, c) => a + c.par, 0);

    function loadHole(i: number) {
      holeI = i;
      hole = course[i];
      statics = [];
      const s = hole.shape;
      for (let k = 0; k < s.length; k++) {
        const [ax, ay] = s[k], [bx2, by2] = s[(k + 1) % s.length];
        statics.push({ ax, ay, bx: bx2, by: by2, pad: WALL_PAD, vx: 0, vy: 0, e: 0.72 });
      }
      for (const b of hole.blocks ?? []) statics.push(...rectSegs(b, 0));
      [bx, by] = hole.tee; vx = vy = 0;
      lastX = bx; lastY = by;
      strokes = 0; t = 0; sinkScale = 1;
      setPhase('intro');
      showBanner(`Buca ${i + 1} di ${course.length}`, `${hole.name} · Par ${hole.par}`);
      updateHud(); publish();
    }

    function setPhase(p: typeof phase) { phase = p; phaseT = 0; }
    function showBanner(big: string, small = '') {
      banner.replaceChildren(h('b', {}, big), h('span', {}, small));
      banner.classList.remove('hidden');
    }
    const hideBanner = () => banner.classList.add('hidden');

    function updateHud() {
      const d = total() - parSoFar();
      hud.replaceChildren(
        h('span', {}, h('b', {}, `Buca ${Math.min(holeI + 1, course.length)}/${course.length}`), ` · Par ${hole.par}`),
        h('span', {}, `Colpi ${strokes}`),
        h('span', {}, `Totale ${total()}${cards.length ? ` (${diffTxt(d)})` : ''}`),
      );
    }

    function publish() {
      ctx.publish({ h: holeI, s: strokes, tot: total(), x: Math.round(bx), y: Math.round(by), done: finished } satisfies Live);
    }

    // ---- ostacoli mobili (dipendono solo dal tempo della buca) ----
    function dynamicSegs(): Seg[] {
      const out: Seg[] = [];
      for (const m of hole.movers ?? []) {
        const w = (2 * Math.PI) / m.period;
        const s = Math.sin(w * t), c = Math.cos(w * t);
        const r: Rect = [m.rect[0] + m.dx * s, m.rect[1] + m.dy * s, m.rect[2], m.rect[3]];
        out.push(...rectSegs(r, 0, m.dx * w * c, m.dy * w * c));
      }
      return out;
    }
    const moverRect = (m: NonNullable<HoleDef['movers']>[number], time: number): Rect => {
      const s = Math.sin(((2 * Math.PI) / m.period) * time);
      return [m.rect[0] + m.dx * s, m.rect[1] + m.dy * s, m.rect[2], m.rect[3]];
    };

    function collideSeg(sg: Seg) {
      const ex = sg.bx - sg.ax, ey = sg.by - sg.ay;
      const len2 = ex * ex + ey * ey || 1;
      const u = Math.max(0, Math.min(1, ((bx - sg.ax) * ex + (by - sg.ay) * ey) / len2));
      const px = sg.ax + ex * u, py = sg.ay + ey * u;
      let dx = bx - px, dy = by - py;
      const r = BALL_R + sg.pad;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) return;
      let d = Math.sqrt(d2);
      if (d < 1e-6) { dx = -ey; dy = ex; d = Math.hypot(dx, dy); }
      const nx = dx / d, ny = dy / d;
      bx = px + nx * r; by = py + ny * r;
      let rx = vx - sg.vx, ry = vy - sg.vy;
      const vn = rx * nx + ry * ny;
      if (vn < 0) {
        rx -= (1 + sg.e) * vn * nx; ry -= (1 + sg.e) * vn * ny;
        vx = rx + sg.vx; vy = ry + sg.vy;
      }
    }

    function physicsStep() {
      t += STEP;
      if (phase !== 'roll') return;
      bx += vx * STEP; by += vy * STEP;

      for (const sg of statics) collideSeg(sg);
      for (const sg of dynamicSegs()) collideSeg(sg);
      for (const sp of hole.spinners ?? []) {
        const a = sp.speed * t;
        const cx = Math.cos(a) * sp.len, cy = Math.sin(a) * sp.len;
        // velocità della barra nel punto più vicino alla pallina: ω × r
        const ex = 2 * cx, ey = 2 * cy;
        const u = Math.max(0, Math.min(1, ((bx - (sp.x - cx)) * ex + (by - (sp.y - cy)) * ey) / (ex * ex + ey * ey)));
        const px = sp.x - cx + ex * u, py = sp.y - cy + ey * u;
        collideSeg({ ax: sp.x - cx, ay: sp.y - cy, bx: sp.x + cx, by: sp.y + cy, pad: 7, vx: -sp.speed * (py - sp.y), vy: sp.speed * (px - sp.x), e: 0.8 });
      }
      for (const [cx, cy, r] of hole.bumpers ?? []) {
        let dx = bx - cx, dy = by - cy;
        const d = Math.hypot(dx, dy), rr = r + BALL_R;
        if (d < rr && d > 1e-6) {
          dx /= d; dy /= d;
          bx = cx + dx * rr; by = cy + dy * rr;
          const vn = vx * dx + vy * dy;
          if (vn < 0) {
            vx -= 2.05 * vn * dx; vy -= 2.05 * vn * dy;
            const sp = Math.hypot(vx, vy);
            if (sp < 220) { vx = dx * 220; vy = dy * 220; }
          }
        }
      }

      // attrito: costante + proporzionale alla velocità (sabbia molto più forte)
      const f = (hole.sand ?? []).some((s) => inRect(bx, by, s)) ? SAND : GRASS;
      let sp = Math.hypot(vx, vy);
      const ns = Math.max(0, sp - (f.c + f.k * sp) * STEP);
      if (sp > 0) { vx *= ns / sp; vy *= ns / sp; }
      sp = ns;

      // buca: se passa abbastanza piano ci cade, vicino al bordo viene un po' attirata
      const cdx = hole.cup[0] - bx, cdy = hole.cup[1] - by;
      const cd = Math.hypot(cdx, cdy);
      if (cd < CUP_R) {
        if (sp < SINK_SPEED && cd < CUP_R - 3) return sink();
        vx += cdx * 14 * STEP * 60; vy += cdy * 14 * STEP * 60;
      }

      if ((hole.water ?? []).some((w) => inRect(bx, by, w))) {
        vx = vy = 0;
        setPhase('splash');
        strokes++;
        showBanner('Splash! 💦', 'Acqua: +1 colpo');
        updateHud();
        return;
      }

      if (sp < STOP_SPEED) {
        vx = vy = 0;
        if (!inPoly(bx, by, hole.shape)) { bx = lastX; by = lastY; } // sicurezza: non dovrebbe succedere
        if (strokes >= cap()) return endHole(false);
        setPhase('play');
        publish();
      }
    }

    function sink() {
      vx = vy = 0;
      bx = hole.cup[0]; by = hole.cup[1];
      endHole(true);
    }

    function endHole(sunk: boolean) {
      setPhase('sunk');
      cards.push(strokes);
      showBanner(sunk ? verdict(strokes, hole.par) : 'Limite di colpi', `${strokes} colpi · par ${hole.par}`);
      updateHud(); publish();
    }

    function nextHole() {
      if (holeI + 1 < course.length) return loadHole(holeI + 1);
      setPhase('over');
      finished = true;
      const tot = total();
      showBanner(`${tot} colpi`, `${diffTxt(tot - totalPar)} rispetto al par ${totalPar}`);
      publish();
      ctx.finish({ score: tot, label: `${tot} colpi (${diffTxt(tot - totalPar)})` });
    }

    function tickPhases(dt: number) {
      phaseT += dt;
      if (phase === 'intro' && phaseT > 1.3) { hideBanner(); setPhase('play'); }
      else if (phase === 'splash' && phaseT > 1.1) {
        hideBanner();
        bx = lastX; by = lastY;
        if (strokes >= cap()) return endHole(false);
        setPhase('play'); publish();
      } else if (phase === 'sunk') {
        sinkScale = Math.max(0, 1 - phaseT * 4);
        if (phaseT > 1.7) { hideBanner(); nextHole(); }
      } else if (phase === 'roll') publish();
    }

    // ---- vista: il campo 600×1000 si adatta e in orizzontale ruota ----
    let view = new DOMMatrix();
    let inv = new DOMMatrix();
    let scale = 1;
    let cssW = 0, cssH = 0;
    const dpr = () => Math.min(window.devicePixelRatio || 1, 2.5);

    function layout() {
      const r = wrap.getBoundingClientRect();
      cssW = r.width; cssH = r.height;
      canvas.width = Math.round(cssW * dpr()); canvas.height = Math.round(cssH * dpr());
      const rotated = cssW > cssH * 1.1;
      const vw = rotated ? H : W, vh = rotated ? W : H;
      const topPad = 40; // spazio per la barra in alto
      const botPad = ctx.mode === 'room' ? 30 : 4; // spazio per gli altri giocatori
      scale = Math.min(cssW / vw, (cssH - topPad - botPad) / vh) * 0.97;
      const ox = (cssW - vw * scale) / 2, oy = topPad + (cssH - topPad - botPad - vh * scale) / 2;
      // ruotato: la partenza (y grande) va a sinistra e la buca a destra
      view = rotated ? new DOMMatrix([0, scale, -scale, 0, ox + scale * H, oy]) : new DOMMatrix([scale, 0, 0, scale, ox, oy]);
      inv = view.inverse();
    }
    const ro = new ResizeObserver(layout);
    ro.observe(wrap);
    layout();

    const toWorld = (e: PointerEvent): Pt => {
      const r = canvas.getBoundingClientRect();
      const p = inv.transformPoint({ x: e.clientX - r.left, y: e.clientY - r.top });
      return [p.x, p.y];
    };
    const toScreen = (x: number, y: number) => view.transformPoint({ x, y });

    function aimVector() {
      const dx = aimStart[0] - aimNow[0], dy = aimStart[1] - aimNow[1];
      const len = Math.hypot(dx, dy);
      const power = Math.min(1, len / MAX_DRAG);
      return { power, nx: len ? dx / len : 0, ny: len ? dy / len : 0 };
    }

    const onDown = (e: PointerEvent) => {
      if (phase !== 'play') return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      aiming = true;
      aimStart = toWorld(e); aimNow = aimStart;
    };
    const onMove = (e: PointerEvent) => { if (aiming) aimNow = toWorld(e); };
    const onUp = () => {
      if (!aiming) return;
      aiming = false;
      const { power, nx, ny } = aimVector();
      if (phase !== 'play' || power < 0.04) return;
      lastX = bx; lastY = by;
      vx = nx * power * MAX_SPEED; vy = ny * power * MAX_SPEED;
      strokes++;
      setPhase('roll');
      updateHud();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', () => { aiming = false; });

    // ---- giocatori fantasma ----
    const ghosts = new Map<string, { live: Live; x: number; y: number }>();
    const others: PlayerInfo[] = ctx.players.filter((p) => p.uid !== ctx.me.uid);
    const stopPeers = ctx.onPeers((states) => {
      for (const p of others) {
        const s = states[p.uid] as Live | undefined;
        if (!s || typeof s.h !== 'number' || typeof s.x !== 'number') continue;
        const gh = ghosts.get(p.uid);
        if (!gh || gh.live.h !== s.h) ghosts.set(p.uid, { live: s, x: s.x, y: s.y });
        else gh.live = s;
      }
      peersBox.replaceChildren(...others.map((p) => {
        const s = ghosts.get(p.uid)?.live;
        const txt = !s ? 'in attesa' : s.done ? `finito · ${s.tot} colpi` : `buca ${s.h + 1} · ${s.tot + s.s} colpi`;
        return h('span', { class: 'golf-peer' }, h('i', { style: { background: p.color } }), `${p.name} `, h('small', {}, txt));
      }));
    });

    // ---- disegno ----
    function roundRect(r: Rect, rad: number) {
      g.beginPath();
      g.roundRect(r[0], r[1], r[2], r[3], rad);
    }
    function draw(now: number) {
      const d = dpr();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#0d1712';
      g.fillRect(0, 0, canvas.width, canvas.height);
      const m = view;
      g.setTransform(m.a * d, m.b * d, m.c * d, m.d * d, m.e * d, m.f * d);

      // prato con strisce
      const path = new Path2D();
      hole.shape.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      path.closePath();
      g.fillStyle = '#2f9a4c';
      g.fill(path);
      g.save();
      g.clip(path);
      g.fillStyle = 'rgba(255,255,255,0.05)';
      for (let y = 0; y < H; y += 120) g.fillRect(0, y, W, 60);
      g.restore();

      for (const s of hole.sand ?? []) { roundRect(s, 22); g.fillStyle = '#e6d08e'; g.fill(); }
      for (const w of hole.water ?? []) {
        roundRect(w, 16); g.fillStyle = '#2b78c9'; g.fill();
        g.save(); g.clip();
        g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 3;
        for (let y = w[1] + 14; y < w[1] + w[3]; y += 26) {
          g.beginPath();
          for (let x = w[0]; x <= w[0] + w[2]; x += 8) g.lineTo(x, y + Math.sin(x / 18 + now / 400) * 4);
          g.stroke();
        }
        g.restore();
      }

      // buca e tee
      g.beginPath(); g.arc(hole.tee[0], hole.tee[1], 18, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fill();
      g.beginPath(); g.arc(hole.cup[0], hole.cup[1], CUP_R + 3, 0, Math.PI * 2);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fill();
      g.beginPath(); g.arc(hole.cup[0], hole.cup[1], CUP_R, 0, Math.PI * 2);
      g.fillStyle = '#0a0a0a'; g.fill();

      // sponde
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.strokeStyle = '#7b5130'; g.lineWidth = WALL_PAD * 2;
      g.stroke(path);
      for (const b of hole.blocks ?? []) {
        g.fillStyle = '#7b5130'; g.fillRect(b[0], b[1], b[2], b[3]);
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(b[0], b[1], b[2], 5);
      }
      for (const mv of hole.movers ?? []) {
        const r = moverRect(mv, t);
        g.fillStyle = '#c0663a'; g.fillRect(r[0], r[1], r[2], r[3]);
        g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(r[0], r[1], r[2], 5);
      }
      for (const [x, y, r] of hole.bumpers ?? []) {
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = '#d64545'; g.fill();
        g.lineWidth = 4; g.strokeStyle = '#fbe3e3'; g.stroke();
      }
      for (const sp of hole.spinners ?? []) {
        const a = sp.speed * t, cx = Math.cos(a) * sp.len, cy = Math.sin(a) * sp.len;
        g.beginPath(); g.moveTo(sp.x - cx, sp.y - cy); g.lineTo(sp.x + cx, sp.y + cy);
        g.strokeStyle = '#e8e8e8'; g.lineWidth = 14; g.stroke();
        g.beginPath(); g.arc(sp.x, sp.y, 10, 0, Math.PI * 2); g.fillStyle = '#555'; g.fill();
      }

      // fantasmi (interpolati verso l'ultima posizione ricevuta)
      for (const p of others) {
        const gh = ghosts.get(p.uid);
        if (!gh || gh.live.h !== holeI || gh.live.done) continue;
        gh.x += (gh.live.x - gh.x) * 0.25; gh.y += (gh.live.y - gh.y) * 0.25;
        g.globalAlpha = 0.55;
        g.beginPath(); g.arc(gh.x, gh.y, BALL_R, 0, Math.PI * 2);
        g.fillStyle = p.color; g.fill();
        g.globalAlpha = 1;
      }

      // mira
      if (aiming && phase === 'play') {
        const { power, nx, ny } = aimVector();
        const len = 50 + power * 260;
        const hue = 120 - power * 120;
        g.strokeStyle = `hsl(${hue} 90% 60%)`;
        g.lineWidth = 5; g.setLineDash([2, 12]);
        g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + nx * len, by + ny * len); g.stroke();
        g.setLineDash([]);
        const ax = bx + nx * len, ay = by + ny * len;
        g.beginPath();
        g.moveTo(ax + nx * 14, ay + ny * 14);
        g.lineTo(ax - ny * 9, ay + nx * 9);
        g.lineTo(ax + ny * 9, ay - nx * 9);
        g.closePath(); g.fillStyle = `hsl(${hue} 90% 60%)`; g.fill();
        g.beginPath(); g.arc(bx, by, BALL_R + 10, -Math.PI / 2, -Math.PI / 2 + power * Math.PI * 2);
        g.lineWidth = 4; g.stroke();
      }

      // pallina
      if (sinkScale > 0) {
        g.beginPath(); g.arc(bx + 2, by + 3, BALL_R * sinkScale, 0, Math.PI * 2);
        g.fillStyle = 'rgba(0,0,0,0.3)'; g.fill();
        g.beginPath(); g.arc(bx, by, BALL_R * sinkScale, 0, Math.PI * 2);
        g.fillStyle = '#ffffff'; g.fill();
        g.lineWidth = 1.5; g.strokeStyle = '#c9c9c9'; g.stroke();
      }

      // in coordinate schermo: bandierina sempre dritta e nomi dei fantasmi
      g.setTransform(d, 0, 0, d, 0, 0);
      const c = toScreen(hole.cup[0], hole.cup[1]);
      const fs = Math.max(0.6, scale * 1.4);
      g.strokeStyle = '#eee'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(c.x, c.y - 34 * fs); g.stroke();
      g.beginPath(); g.moveTo(c.x, c.y - 34 * fs); g.lineTo(c.x + 20 * fs, c.y - 28 * fs); g.lineTo(c.x, c.y - 22 * fs);
      g.fillStyle = '#ff4d4d'; g.fill();
      g.font = '600 12px system-ui, sans-serif'; g.textAlign = 'center';
      for (const p of others) {
        const gh = ghosts.get(p.uid);
        if (!gh || gh.live.h !== holeI || gh.live.done) continue;
        const s = toScreen(gh.x, gh.y);
        g.fillStyle = p.color; g.fillText(p.name, s.x, s.y - BALL_R * scale - 6);
      }
    }

    // ---- ciclo principale: fisica a passo fisso ----
    let raf = 0;
    let prev = performance.now();
    let acc = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      acc += dt;
      while (acc >= STEP) { physicsStep(); acc -= STEP; }
      tickPhases(dt);
      draw(now);
      raf = requestAnimationFrame(frame);
    };

    loadHole(0);
    raf = requestAnimationFrame(frame);

    // solo in sviluppo: permette ai test automatici di leggere lo stato e tirare
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__golf = {
        state: () => ({ phase, holeI, strokes, cards: [...cards], bx, by, cup: hole.cup, name: hole.name }),
        shoot: (nx: number, ny: number, power: number) => {
          if (phase !== 'play') return false;
          lastX = bx; lastY = by;
          const l = Math.hypot(nx, ny) || 1;
          vx = (nx / l) * power * MAX_SPEED; vy = (ny / l) * power * MAX_SPEED;
          strokes++; setPhase('roll'); updateHud();
          return true;
        },
        /** fa avanzare il gioco di `sec` secondi senza aspettare i frame */
        sim: (sec: number) => {
          for (let i = 0; i < sec / STEP; i++) { physicsStep(); tickPhases(STEP); }
          draw(performance.now());
        },
      };
    }

    return {
      destroy() {
        cancelAnimationFrame(raf);
        ro.disconnect();
        stopPeers();
      },
    };
  },
};
