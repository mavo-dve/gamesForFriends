/**
 * Biliardo — fisica del tavolo e regole della palla 8.
 * Niente dipendenze e niente trigonometria nella simulazione (solo + − × ÷ e radice quadrata):
 * così tutti i browser ottengono esattamente lo stesso risultato dallo stesso tiro.
 * Coordinate in metri: origine al centro, x lungo il tavolo, y lungo il lato corto.
 */

export const L = 2.24;
export const W = 1.12;
export const HX = L / 2;
export const HY = W / 2;
export const R = 0.028575;
export const MAX_SPEED = 6.2;
export const STEP = 1 / 480;
const E_BALL = 0.94;
const E_RAIL = 0.76;
const FR_C = 0.2;
const FR_K = 0.15;
const STOP_V = 0.006;
const CG = 0.085; // spazio lasciato dalle sponde vicino alle buche d'angolo
const SG = 0.064; // metà apertura delle buche centrali
export const HEAD_X = -L / 4; // linea di battuta
export const FOOT_X = L / 4; // punto del triangolo

export interface Ball { id: number; x: number; y: number }
export type BallTuple = [number, number, number];
export interface Shot { dx: number; dy: number; power: number; spin: number; cx: number; cy: number }

export const POCKETS: { x: number; y: number; r: number }[] = [
  { x: -HX - 0.012, y: -HY - 0.012, r: 0.062 }, { x: HX + 0.012, y: -HY - 0.012, r: 0.062 },
  { x: -HX - 0.012, y: HY + 0.012, r: 0.062 }, { x: HX + 0.012, y: HY + 0.012, r: 0.062 },
  { x: 0, y: -HY - 0.03, r: 0.056 }, { x: 0, y: HY + 0.03, r: 0.056 },
];

/** Sponde come segmenti (le estremità fanno da "becchi" delle buche). */
export const RAILS: [number, number, number, number][] = [
  [-HX + CG, HY, -SG, HY], [SG, HY, HX - CG, HY],
  [-HX + CG, -HY, -SG, -HY], [SG, -HY, HX - CG, -HY],
  [-HX, -HY + CG, -HX, HY - CG], [HX, -HY + CG, HX, HY - CG],
];

export const groupOf = (id: number): 'solids' | 'stripes' | 'eight' | 'cue' => (id === 0 ? 'cue' : id < 8 ? 'solids' : id > 8 ? 'stripes' : 'eight');

// ------------------------------------------------------------------ casualità e triangolo

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Triangolo regolamentare: l'8 al centro, negli angoli dietro una piena e una rigata. */
export function rack(seed: number): BallTuple[] {
  const rand = mulberry32(seed);
  const others = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
  for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
  // posizioni nel triangolo (riga k ha k+1 bilie)
  const slots: [number, number][] = [];
  const dx = R * 2 * 0.8661 + 0.0004;
  for (let k = 0; k < 5; k++) for (let j = 0; j <= k; j++) slots.push([FOOT_X + k * dx, (j - k / 2) * (2 * R + 0.0004)]);
  const ids: number[] = new Array(15);
  ids[4] = 8; // centro della terza riga
  const solid = others.find((x) => x < 8)!, stripe = others.find((x) => x > 8)!;
  const corners = rand() < 0.5 ? [solid, stripe] : [stripe, solid];
  ids[10] = corners[0]; ids[14] = corners[1];
  const rest = others.filter((x) => x !== solid && x !== stripe);
  for (let i = 0; i < 15; i++) if (ids[i] === undefined) ids[i] = rest.shift()!;
  const out: BallTuple[] = [[0, HEAD_X, 0]];
  slots.forEach(([x, y], i) => out.push([ids[i], x, y]));
  return out;
}

// ------------------------------------------------------------------ simulazione

export type SimEvent = { type: 'ball'; v: number } | { type: 'rail'; v: number } | { type: 'pocket'; id: number };

export class Table {
  id: number[] = [];
  x: number[] = [];
  y: number[] = [];
  vx: number[] = [];
  vy: number[] = [];
  alive: boolean[] = [];
  potted: number[] = [];
  firstHit: number | null = null;
  t = 0;
  private spin = 0;
  private dir0x = 0;
  private dir0y = 0;
  private spinDone = false;

  constructor(balls: BallTuple[]) {
    for (const [id, x, y] of balls) { this.id.push(id); this.x.push(x); this.y.push(y); this.vx.push(0); this.vy.push(0); this.alive.push(true); }
  }

  cueIndex() { return this.id.indexOf(0); }

  shoot(s: Shot) {
    const c = this.cueIndex();
    this.x[c] = s.cx; this.y[c] = s.cy;
    const l = Math.sqrt(s.dx * s.dx + s.dy * s.dy) || 1;
    const p = Math.max(0.02, Math.min(1, s.power));
    const sp = p * p * 0.35 + p * 0.65; // un po' più dolce in basso per i tocchi delicati
    this.vx[c] = (s.dx / l) * sp * MAX_SPEED;
    this.vy[c] = (s.dy / l) * sp * MAX_SPEED;
    this.dir0x = s.dx / l; this.dir0y = s.dy / l;
    this.spin = Math.max(-1, Math.min(1, s.spin));
  }

  moving() {
    for (let i = 0; i < this.id.length; i++) if (this.alive[i] && (this.vx[i] !== 0 || this.vy[i] !== 0)) return true;
    return false;
  }

  step(ev?: SimEvent[]) {
    const n = this.id.length;
    this.t += STEP;
    for (let i = 0; i < n; i++) {
      if (!this.alive[i]) continue;
      this.x[i] += this.vx[i] * STEP;
      this.y[i] += this.vy[i] * STEP;
    }
    // urti tra bilie
    for (let i = 0; i < n; i++) {
      if (!this.alive[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (!this.alive[j]) continue;
        const dx = this.x[j] - this.x[i], dy = this.y[j] - this.y[i];
        const d2 = dx * dx + dy * dy;
        if (d2 >= 4 * R * R || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        const ov = (2 * R - d) / 2;
        this.x[i] -= nx * ov; this.y[i] -= ny * ov;
        this.x[j] += nx * ov; this.y[j] += ny * ov;
        const vn = (this.vx[i] - this.vx[j]) * nx + (this.vy[i] - this.vy[j]) * ny;
        if (vn <= 0) continue;
        const jimp = ((1 + E_BALL) * vn) / 2;
        this.vx[i] -= jimp * nx; this.vy[i] -= jimp * ny;
        this.vx[j] += jimp * nx; this.vy[j] += jimp * ny;
        ev?.push({ type: 'ball', v: vn });
        const ci = this.id[i] === 0 ? i : this.id[j] === 0 ? j : -1;
        if (ci >= 0 && this.firstHit === null) this.firstHit = this.id[ci === i ? j : i];
        // effetto: dopo il primo urto la bianca va avanti (colpo alto) o torna indietro (colpo basso)
        if (ci >= 0 && !this.spinDone && this.spin !== 0) {
          this.spinDone = true;
          const k = this.spin * vn * 0.6;
          this.vx[ci] += this.dir0x * k; this.vy[ci] += this.dir0y * k;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!this.alive[i]) continue;
      // sponde
      for (const [ax, ay, bx, by] of RAILS) {
        const ex = bx - ax, ey = by - ay;
        const len2 = ex * ex + ey * ey;
        let u = ((this.x[i] - ax) * ex + (this.y[i] - ay) * ey) / len2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const px = ax + ex * u, py = ay + ey * u;
        const dx = this.x[i] - px, dy = this.y[i] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R * R || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        this.x[i] = px + nx * R; this.y[i] = py + ny * R;
        const vn = this.vx[i] * nx + this.vy[i] * ny;
        if (vn < 0) {
          this.vx[i] -= (1 + E_RAIL) * vn * nx; this.vy[i] -= (1 + E_RAIL) * vn * ny;
          ev?.push({ type: 'rail', v: -vn });
        }
      }
      // buche
      let pocketed = Math.abs(this.x[i]) > HX + 0.07 || Math.abs(this.y[i]) > HY + 0.07;
      for (const p of POCKETS) {
        const dx = this.x[i] - p.x, dy = this.y[i] - p.y;
        if (dx * dx + dy * dy < p.r * p.r) pocketed = true;
      }
      if (pocketed) {
        this.alive[i] = false; this.vx[i] = 0; this.vy[i] = 0;
        this.potted.push(this.id[i]);
        ev?.push({ type: 'pocket', id: this.id[i] });
        continue;
      }
      // attrito
      const vx = this.vx[i], vy = this.vy[i];
      if (vx === 0 && vy === 0) continue;
      const sp = Math.sqrt(vx * vx + vy * vy);
      const ns = sp - (FR_C + FR_K * sp) * STEP;
      if (ns < STOP_V) { this.vx[i] = 0; this.vy[i] = 0; }
      else { this.vx[i] = (vx * ns) / sp; this.vy[i] = (vy * ns) / sp; }
    }
  }

  balls(): BallTuple[] {
    const out: BallTuple[] = [];
    for (let i = 0; i < this.id.length; i++) if (this.alive[i]) out.push([this.id[i], round5(this.x[i]), round5(this.y[i])]);
    return out;
  }
}
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

export interface ShotResult { balls: BallTuple[]; potted: number[]; firstHit: number | null; cuePotted: boolean; duration: number }

/** Simula un tiro fino alla fine (per decidere il risultato senza animazione). */
export function runShot(balls: BallTuple[], shot: Shot): ShotResult {
  const t = new Table(balls);
  t.shoot(shot);
  let steps = 0;
  while (t.moving() && steps < 40 / STEP) { t.step(); steps++; }
  return { balls: t.balls(), potted: t.potted, firstHit: t.firstHit, cuePotted: t.potted.includes(0), duration: steps * STEP };
}

// ------------------------------------------------------------------ posizionare la bianca

export function freeSpot(balls: BallTuple[], x: number, y: number, kitchen: boolean) {
  const mx = HX - R - 0.002, my = HY - R - 0.002;
  if (x < -mx || x > (kitchen ? HEAD_X : mx) || y < -my || y > my) return false;
  for (const [id, bx, by] of balls) if (id !== 0 && (bx - x) * (bx - x) + (by - y) * (by - y) < 4 * R * R * 1.02) return false;
  return true;
}
export function placeCue(balls: BallTuple[], x: number, y: number): BallTuple[] {
  return [[0, x, y], ...balls.filter((b) => b[0] !== 0)];
}
/** Primo punto libero vicino a (x, y) (per rimettere l'8 o la bianca). */
export function nearestFree(balls: BallTuple[], x: number, y: number, kitchen = false): [number, number] {
  for (let r = 0; r < 0.6; r += 0.01) for (let a = 0; a < 16; a++) {
    const px = x + r * [1, 0.92, 0.71, 0.38, 0, -0.38, -0.71, -0.92, -1, -0.92, -0.71, -0.38, 0, 0.38, 0.71, 0.92][a];
    const py = y + r * [0, 0.38, 0.71, 0.92, 1, 0.92, 0.71, 0.38, 0, -0.38, -0.71, -0.92, -1, -0.92, -0.71, -0.38][a];
    if (freeSpot(balls, px, py, kitchen)) return [px, py];
  }
  return [x, y];
}

// ------------------------------------------------------------------ regole

export type Group = 'solids' | 'stripes';
export interface PoolState {
  balls: BallTuple[];
  players: string[];
  turn: string;
  groups: Record<string, Group> | null;
  inHand: boolean;
  kitchen: boolean;
  broke: boolean;
  shot: number;
  turnStart: number;
  msg: string;
  winner?: string;
  // solo
  shots?: number;
  penalties?: number;
}

export function newGame(players: string[], seed: number, now: number): PoolState {
  const sorted = [...players].sort();
  return {
    balls: rack(seed), players: sorted, turn: sorted[seed % sorted.length], groups: null,
    inHand: true, kitchen: true, broke: false, shot: 0, turnStart: now, msg: 'Spacco! Puoi spostare la bianca dietro la linea', shots: 0, penalties: 0,
  };
}

const remaining = (balls: BallTuple[], g: Group) => balls.filter(([id]) => groupOf(id) === g).length;

/** Regole della palla 8 (versione da bar, semplificata ma completa). */
export function applyRules(st: PoolState, shooter: string, res: ShotResult, nameOf: (u: string) => string, now: number): PoolState {
  const opp = st.players.find((p) => p !== shooter) ?? shooter;
  const isBreak = !st.broke;
  const g = st.groups?.[shooter];
  const onEight = !!g && remaining(st.balls, g) === 0;
  const objPotted = res.potted.filter((id) => id !== 0);
  let foul = res.cuePotted || res.firstHit === null;
  let why = res.cuePotted ? 'la bianca è finita in buca' : res.firstHit === null ? 'non hai colpito nessuna bilia' : '';
  if (!foul && !isBreak) {
    const fg = groupOf(res.firstHit!);
    const legal = g ? (onEight ? res.firstHit === 8 : fg === g) : res.firstHit !== 8;
    if (!legal) { foul = true; why = g ? `hai colpito prima ${res.firstHit === 8 ? "l'8" : 'una bilia avversaria'}` : "hai colpito prima l'8"; }
  }
  let balls = res.balls;
  const next: PoolState = { ...st, broke: true, shot: st.shot + 1, kitchen: false, turnStart: now };

  if (objPotted.includes(8)) {
    if (isBreak) {
      const [x, y] = nearestFree(balls, FOOT_X, 0);
      balls = [...balls, [8, x, y]];
    } else {
      const win = onEight && !foul;
      next.winner = win ? shooter : opp;
      next.balls = res.cuePotted ? placeCue(balls, HEAD_X, 0) : balls;
      next.msg = win ? `${nameOf(shooter)} imbuca l'8 e vince! 🏆` : `${nameOf(shooter)} imbuca l'8 ${onEight ? 'con un fallo' : 'troppo presto'}: vince ${nameOf(opp)}`;
      return next;
    }
  }

  // assegnazione dei gruppi a tavolo aperto
  let groups = st.groups ?? null; // Firebase non salva i null: rileggendo arriva undefined
  if (!groups && !isBreak && !foul) {
    const first = objPotted.find((id) => id !== 8);
    if (first !== undefined) {
      const mine = groupOf(first) as Group;
      groups = { [shooter]: mine, [opp]: mine === 'solids' ? 'stripes' : 'solids' };
    }
  }
  next.groups = groups;
  const myG = groups?.[shooter];
  const scored = isBreak ? objPotted.length > 0 : myG ? objPotted.some((id) => groupOf(id) === myG) : false;
  const keep = !foul && scored;
  next.turn = keep ? shooter : opp;
  next.inHand = foul;
  if (res.cuePotted || !balls.some((b) => b[0] === 0)) {
    const [x, y] = nearestFree(balls, HEAD_X, 0);
    balls = placeCue(balls, x, y);
  }
  next.balls = balls;
  const assigned = !st.groups && groups ? ` · ${nameOf(shooter)} ha le ${groups[shooter] === 'solids' ? 'piene' : 'rigate'}` : '';
  next.msg = foul ? `Fallo: ${why}. Palla in mano a ${nameOf(opp)}`
    : keep ? `${nameOf(shooter)} continua${assigned}`
    : `Tocca a ${nameOf(opp)}${assigned}`;
  return next;
}

/** Modalità da solo: imbuca tutte le bilie con meno tiri possibile (la bianca in buca costa +1). */
export function applySolo(st: PoolState, res: ShotResult, now: number): PoolState {
  let balls = res.balls;
  const next: PoolState = { ...st, broke: true, shot: st.shot + 1, kitchen: false, turnStart: now, shots: (st.shots ?? 0) + 1, inHand: false };
  if (res.cuePotted) {
    next.penalties = (st.penalties ?? 0) + 1;
    const [x, y] = nearestFree(balls, HEAD_X, 0);
    balls = placeCue(balls, x, y);
    next.inHand = true;
  }
  next.balls = balls;
  const left = balls.filter((b) => b[0] !== 0).length;
  const n = res.potted.filter((id) => id !== 0).length;
  next.msg = res.cuePotted ? 'Bianca in buca: +1 tiro di penalità' : n ? `${n === 1 ? 'Dentro!' : `${n} bilie in un colpo!`} Ne restano ${left}` : `Ne restano ${left}`;
  if (left === 0) next.winner = st.players[0];
  return next;
}

// ------------------------------------------------------------------ anteprima della mira

/** Dove va la bianca tirando in (dx, dy): prima bilia colpita, punto di contatto e direzioni dopo l'urto. */
export function aimPreview(balls: BallTuple[], cx: number, cy: number, dx: number, dy: number) {
  const l = Math.sqrt(dx * dx + dy * dy) || 1;
  dx /= l; dy /= l;
  let best = Infinity, hit: BallTuple | null = null;
  for (const b of balls) {
    if (b[0] === 0) continue;
    const ox = b[1] - cx, oy = b[2] - cy;
    const proj = ox * dx + oy * dy;
    if (proj <= 0) continue;
    const perp2 = ox * ox + oy * oy - proj * proj;
    if (perp2 > 4 * R * R) continue;
    const t = proj - Math.sqrt(4 * R * R - perp2);
    if (t < best) { best = t; hit = b; }
  }
  // sponda
  const tx = dx > 0 ? (HX - R - cx) / dx : dx < 0 ? (-HX + R - cx) / dx : Infinity;
  const ty = dy > 0 ? (HY - R - cy) / dy : dy < 0 ? (-HY + R - cy) / dy : Infinity;
  const tRail = Math.min(tx, ty);
  if (!hit || tRail < best) return { end: [cx + dx * tRail, cy + dy * tRail] as [number, number], hit: null };
  const gx = cx + dx * best, gy = cy + dy * best;
  let nx = hit[1] - gx, ny = hit[2] - gy;
  const nl = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= nl; ny /= nl;
  const dot = dx * nx + dy * ny;
  return { end: [gx, gy] as [number, number], hit: hit[0], obj: [hit[1], hit[2]] as [number, number], objDir: [nx, ny] as [number, number], cueDir: [dx - dot * nx, dy - dot * ny] as [number, number], cut: dot };
}
