/**
 * Rissa in arena — regole condivise (browser e giocatori finti).
 * Ogni sparo è un "evento" (chi, dove, direzione, quando): tutti calcolano gli stessi proiettili
 * e ognuno decide da solo se è stato colpito.
 * Coordinate: x da −17 a 17, z da −12 a 12 (unità ≈ metri).
 */

export const HX = 17, HZ = 12;
export const PLAYER_R = 0.45;
export const HIT_R = 0.6;
export const GAS_START = 40000;
export const GAS_END = 130000;
export const GAS_MIN_R = 2.5;
export const REGEN_DELAY = 3000;

export type Rect = [number, number, number, number]; // x1, z1, x2, z2
export const WALLS: Rect[] = [
  [-9, -1, -6, 1], [6, -1, 9, 1], [-1, -8, 1, -5], [-1, 5, 1, 8],
  [-13, -8, -11, -5], [11, -8, 13, -5], [-13, 5, -11, 8], [11, 5, 13, 8],
  [-4, -4, -3, -3], [3, -4, 4, -3], [-4, 3, -3, 4], [3, 3, 4, 4],
  [-6, -10, -2, -9], [2, -10, 6, -9], [-6, 9, -2, 10], [2, 9, 6, 10],
];
export const BUSHES: Rect[] = [
  [-12.5, -2, -10, 2], [10, -2, 12.5, 2], [-2, -12, 2, -10.6], [-2, 10.6, 2, 12],
  [-7.5, -6.5, -5, -4], [5, 4, 7.5, 6.5], [-7.5, 4, -5, 6.5], [5, -6.5, 7.5, -4], [-1.3, -1.3, 1.3, 1.3],
];
export const SPAWNS: [number, number][] = [[-15, -10], [15, 10], [15, -10], [-15, 10], [-8, -11], [8, 11], [-15.5, 0], [15.5, 0]];
export const CUBE_SPOTS: [number, number][] = [[-7.5, 0], [7.5, 0], [0, -3.5], [0, 3.5]];

export const inRect = (x: number, z: number, r: Rect, pad = 0) => x >= r[0] - pad && x <= r[2] + pad && z >= r[1] - pad && z <= r[3] + pad;
export const inBush = (x: number, z: number) => BUSHES.some((b) => inRect(x, z, b));

// ------------------------------------------------------------------ eroi

export type HeroId = 'freccia' | 'brace' | 'botto' | 'roccia';
export interface Hero {
  id: HeroId; name: string; role: string; color: string;
  hp: number; speed: number; reload: number; // secondi per ricaricare un colpo
  range: number; dmg: number;
  superName: string; superDesc: string; superCharge: number; // colpi a segno per caricare la super
}
export const HEROES: Record<HeroId, Hero> = {
  freccia: { id: 'freccia', name: 'Freccia', role: 'Tiratrice', color: '#22c55e', hp: 3800, speed: 6.0, reload: 1.35, range: 11, dmg: 820, superName: 'Pioggia di frecce', superDesc: '5 frecce che attraversano i nemici', superCharge: 4 },
  brace: { id: 'brace', name: 'Brace', role: 'Lanciafiamme', color: '#f97316', hp: 5000, speed: 6.3, reload: 0.9, range: 4.3, dmg: 640, superName: 'Anello di fuoco', superDesc: 'brucia tutto quello che ha intorno', superCharge: 5 },
  botto: { id: 'botto', name: 'Botto', role: 'Bombarolo', color: '#a855f7', hp: 4100, speed: 5.9, reload: 1.5, range: 8.5, dmg: 1150, superName: 'Bombone', superDesc: 'una bomba enorme che scavalca i muri', superCharge: 4 },
  roccia: { id: 'roccia', name: 'Roccia', role: 'Carro armato', color: '#64748b', hp: 6800, speed: 5.5, reload: 1.45, range: 5.6, dmg: 380, superName: 'Carica', superDesc: 'scatta in avanti travolgendo i nemici', superCharge: 6 },
};
export const HERO_IDS = Object.keys(HEROES) as HeroId[];

// ------------------------------------------------------------------ geometria

/** Distanza percorribile da (x, z) in direzione (dx, dz) prima di toccare un muro o il bordo (raggio r). */
export function rayDist(x: number, z: number, dx: number, dz: number, max: number, r = 0.15) {
  let best = max;
  for (const w of WALLS) {
    const x1 = w[0] - r, z1 = w[1] - r, x2 = w[2] + r, z2 = w[3] + r;
    let tmin = 0, tmax = best;
    if (Math.abs(dx) < 1e-9) { if (x < x1 || x > x2) continue; } else {
      let a = (x1 - x) / dx, b = (x2 - x) / dx; if (a > b) [a, b] = [b, a];
      tmin = Math.max(tmin, a); tmax = Math.min(tmax, b);
    }
    if (Math.abs(dz) < 1e-9) { if (z < z1 || z > z2) continue; } else {
      let a = (z1 - z) / dz, b = (z2 - z) / dz; if (a > b) [a, b] = [b, a];
      tmin = Math.max(tmin, a); tmax = Math.min(tmax, b);
    }
    if (tmin <= tmax && tmin < best) best = tmin;
  }
  // bordi dell'arena
  if (dx > 0) best = Math.min(best, (HX - r - x) / dx); else if (dx < 0) best = Math.min(best, (-HX + r - x) / dx);
  if (dz > 0) best = Math.min(best, (HZ - r - z) / dz); else if (dz < 0) best = Math.min(best, (-HZ + r - z) / dz);
  return Math.max(0, best);
}
export const lineOfSight = (x1: number, z1: number, x2: number, z2: number) => {
  const d = Math.hypot(x2 - x1, z2 - z1);
  return d < 1e-6 || rayDist(x1, z1, (x2 - x1) / d, (z2 - z1) / d, d, 0.05) >= d - 1e-3;
};

/** Sposta un giocatore evitando muri e bordi. */
export function moveCircle(x: number, z: number, dx: number, dz: number) {
  let nx = Math.max(-HX + PLAYER_R, Math.min(HX - PLAYER_R, x + dx));
  let nz = Math.max(-HZ + PLAYER_R, Math.min(HZ - PLAYER_R, z + dz));
  for (const w of WALLS) {
    const cx = Math.max(w[0], Math.min(w[2], nx)), cz = Math.max(w[1], Math.min(w[3], nz));
    const ex = nx - cx, ez = nz - cz, d = Math.hypot(ex, ez);
    if (d < PLAYER_R) {
      if (d > 1e-6) { nx = cx + (ex / d) * PLAYER_R; nz = cz + (ez / d) * PLAYER_R; }
      else { // dentro il muro: esco dal lato più vicino
        const opts = [[w[0] - PLAYER_R, nz], [w[2] + PLAYER_R, nz], [nx, w[1] - PLAYER_R], [nx, w[3] + PLAYER_R]];
        opts.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z));
        [nx, nz] = opts[0];
      }
    }
  }
  return { x: nx, z: nz };
}

// ------------------------------------------------------------------ spari

export interface ShotEvent { id: string; o: string; h: HeroId; s: 0 | 1; x: number; z: number; a: number; t: number; tx?: number; tz?: number; m?: number }
export type Proj =
  | { kind: 'bullet'; x: number; z: number; dx: number; dz: number; speed: number; len: number; r: number; dmg: number; pierce: boolean; t0: number; idx: number }
  | { kind: 'cone'; x: number; z: number; a: number; half: number; range: number; speed: number; dmg: number; t0: number; idx: number }
  | { kind: 'lob'; x: number; z: number; tx: number; tz: number; flight: number; radius: number; dmg: number; t0: number; idx: number }
  | { kind: 'ring'; x: number; z: number; radius: number; dmg: number; t0: number; idx: number }
  | { kind: 'dash'; x: number; z: number; dx: number; dz: number; len: number; dur: number; dmg: number; t0: number; idx: number };

/** Trasforma uno sparo nei suoi proiettili (stesso risultato per tutti). */
export function expandShot(e: ShotEvent): Proj[] {
  const mul = e.m ?? 1;
  const H = HEROES[e.h];
  const out: Proj[] = [];
  const bullet = (a: number, speed: number, range: number, dmg: number, r: number, pierce: boolean, idx: number) => {
    const dx = Math.sin(a), dz = Math.cos(a);
    out.push({ kind: 'bullet', x: e.x, z: e.z, dx, dz, speed, len: rayDist(e.x, e.z, dx, dz, range, r), r, dmg: dmg * mul, pierce, t0: e.t, idx });
  };
  if (e.h === 'freccia') {
    if (!e.s) bullet(e.a, 24, H.range, H.dmg, 0.16, false, 0);
    else for (let k = 0; k < 5; k++) bullet(e.a + (k - 2) * 0.13, 26, H.range + 1, 760, 0.2, true, k);
  } else if (e.h === 'brace') {
    if (!e.s) out.push({ kind: 'cone', x: e.x, z: e.z, a: e.a, half: 0.38, range: H.range, speed: 14, dmg: H.dmg * mul, t0: e.t, idx: 0 });
    else out.push({ kind: 'ring', x: e.x, z: e.z, radius: 3.8, dmg: 1700 * mul, t0: e.t, idx: 0 });
  } else if (e.h === 'botto') {
    out.push({ kind: 'lob', x: e.x, z: e.z, tx: e.tx ?? e.x, tz: e.tz ?? e.z, flight: e.s ? 1.1 : 0.8, radius: e.s ? 3.2 : 2.1, dmg: (e.s ? 2100 : H.dmg) * mul, t0: e.t, idx: 0 });
  } else {
    if (!e.s) for (let k = 0; k < 5; k++) bullet(e.a + (k - 2) * 0.15, 19, H.range, H.dmg, 0.14, false, k);
    else {
      const dx = Math.sin(e.a), dz = Math.cos(e.a);
      out.push({ kind: 'dash', x: e.x, z: e.z, dx, dz, len: rayDist(e.x, e.z, dx, dz, 7.5, PLAYER_R), dur: 0.35, dmg: 1600 * mul, t0: e.t, idx: 0 });
    }
  }
  return out;
}

/** Quando (secondi dopo lo sparo) il proiettile ha fatto tutto il suo percorso. */
export function projLife(p: Proj) {
  if (p.kind === 'bullet') return p.len / p.speed;
  if (p.kind === 'cone') return p.range / p.speed;
  if (p.kind === 'lob') return p.flight + 0.35;
  if (p.kind === 'ring') return 0.5;
  return p.dur;
}

/**
 * Il proiettile ha colpito un bersaglio fermo in (px, pz) tra t1 e t2 (ms, ora del server)?
 * Restituisce il danno (0 se no).
 */
export function hitTest(p: Proj, px: number, pz: number, t1: number, t2: number): number {
  const s1 = Math.max(0, (t1 - p.t0) / 1000), s2 = (t2 - p.t0) / 1000;
  if (s2 < 0 || s1 > projLife(p)) return 0;
  if (p.kind === 'bullet') {
    const a = Math.min(p.len, s1 * p.speed), b = Math.min(p.len, s2 * p.speed);
    const rx = px - p.x, rz = pz - p.z;
    const along = rx * p.dx + rz * p.dz;
    if (along < a - HIT_R || along > b + HIT_R) return 0;
    const cl = Math.max(a, Math.min(b, along));
    const d = Math.hypot(rx - p.dx * cl, rz - p.dz * cl);
    return d < HIT_R + p.r ? p.dmg : 0;
  }
  if (p.kind === 'cone') {
    const d = Math.hypot(px - p.x, pz - p.z);
    const front = d / p.speed; // quando l'onda di fuoco arriva lì
    if (front < s1 || front > s2 || d > p.range + HIT_R) return 0;
    let da = Math.atan2(px - p.x, pz - p.z) - p.a;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > p.half + Math.atan2(HIT_R, Math.max(d, 0.5))) return 0;
    return lineOfSight(p.x, p.z, px, pz) ? p.dmg : 0;
  }
  if (p.kind === 'lob') {
    if (p.flight < s1 || p.flight > s2) return 0;
    return Math.hypot(px - p.tx, pz - p.tz) < p.radius + PLAYER_R * 0.5 ? p.dmg : 0;
  }
  if (p.kind === 'ring') {
    if (s1 > 0.05) return 0;
    const d = Math.hypot(px - p.x, pz - p.z);
    return d < p.radius && lineOfSight(p.x, p.z, px, pz) ? p.dmg : 0;
  }
  // carica: la sagoma di Roccia passa sopra al bersaglio
  const a = Math.min(p.len, (s1 / p.dur) * p.len), b = Math.min(p.len, (s2 / p.dur) * p.len);
  const rx = px - p.x, rz = pz - p.z, along = rx * p.dx + rz * p.dz;
  if (along < a - 1 || along > b + 1) return 0;
  return Math.hypot(rx - p.dx * along, rz - p.dz * along) < 1.1 ? p.dmg : 0;
}

/** Posizione (x, altezza, z) di un proiettile per il disegno, oppure null se è finito. */
export function projPos(p: Proj, t: number): [number, number, number] | null {
  const s = (t - p.t0) / 1000;
  if (s < 0 || s > projLife(p)) return null;
  if (p.kind === 'bullet') { const d = Math.min(p.len, s * p.speed); return [p.x + p.dx * d, 0.9, p.z + p.dz * d]; }
  if (p.kind === 'lob') {
    const k = Math.min(1, s / p.flight);
    return [p.x + (p.tx - p.x) * k, 0.9 + Math.sin(Math.PI * k) * 3.2, p.z + (p.tz - p.z) * k];
  }
  return [p.x, 0, p.z];
}

// ------------------------------------------------------------------ gas

/** Raggio della zona sicura al tempo t (ms dall'inizio). Il centro è (0, 0). */
export function gasRadius(sinceStart: number) {
  const max = Math.hypot(HX, HZ) + 1;
  if (sinceStart < GAS_START) return max;
  const k = Math.min(1, (sinceStart - GAS_START) / (GAS_END - GAS_START));
  return max + (GAS_MIN_R - max) * k;
}

// ------------------------------------------------------------------ intelligenza artificiale

export interface AiSelf { x: number; z: number; hero: HeroId; hp: number; maxHp: number; ammo: number; superReady: boolean }
export interface AiFoe { x: number; z: number; hp: number }
export interface AiOut { mx: number; mz: number; aim: number; fire: boolean; superFire: boolean; tx?: number; tz?: number }

export function aiThink(me: AiSelf, foes: AiFoe[], cubes: [number, number][], since: number, rand: () => number, mem: { strafe: number; wander: number; wx: number; wz: number }): AiOut {
  const H = HEROES[me.hero];
  const lob = me.hero === 'botto';
  let target: AiFoe | null = null, bd = Infinity;
  for (const f of foes) {
    const d = Math.hypot(f.x - me.x, f.z - me.z);
    const seen = d < 3 || !inBush(f.x, f.z);
    if (!seen) continue;
    if (d > H.range + 4) continue; // troppo lontano: non lo inseguo per tutta la mappa
    if (!lob && d > 5 && !lineOfSight(me.x, me.z, f.x, f.z)) continue;
    if (d < bd) { bd = d; target = f; }
  }
  let mx = 0, mz = 0, aim = 0, fire = false, superFire = false;
  let tx: number | undefined, tz: number | undefined;
  const gasR = gasRadius(since);
  const dc = Math.hypot(me.x, me.z);
  if (dc > gasR - 2) { mx = -me.x / dc; mz = -me.z / dc; }
  else if (target) {
    const dx = target.x - me.x, dz = target.z - me.z, d = Math.hypot(dx, dz) || 1;
    aim = Math.atan2(dx, dz) + (rand() - 0.5) * 0.2;
    const want = H.range * (me.hero === 'roccia' || me.hero === 'brace' ? 0.55 : 0.75);
    const lowHp = me.hp < me.maxHp * 0.3;
    const toward = lowHp ? -1 : d > want ? 1 : d < want * 0.8 ? -1 : 0;
    if (rand() < 0.01) mem.strafe = -mem.strafe || 1;
    mx = (dx / d) * toward + (-dz / d) * mem.strafe * 0.7;
    mz = (dz / d) * toward + (dx / d) * mem.strafe * 0.7;
    const inRange = d < H.range + 0.5 && (lob || lineOfSight(me.x, me.z, target.x, target.z));
    if (inRange && me.ammo >= 1 && rand() < 0.08) { fire = true; tx = target.x; tz = target.z; }
    if (me.superReady && d < (me.hero === 'brace' ? 3.4 : H.range) && rand() < 0.3) { superFire = true; tx = target.x; tz = target.z; }
  } else {
    // nessuno in vista: prendo un cubo o gironzolo verso il centro
    let goal: [number, number] | null = null, gd = Infinity;
    for (const c of cubes) { const d = Math.hypot(c[0] - me.x, c[1] - me.z); if (d < gd) { gd = d; goal = c; } }
    if (!goal) {
      mem.wander -= 1;
      if (mem.wander <= 0) { mem.wander = 60 + rand() * 90; mem.wx = (rand() - 0.5) * 20; mem.wz = (rand() - 0.5) * 14; }
      goal = [mem.wx * Math.min(1, gasR / 20), mem.wz * Math.min(1, gasR / 20)];
    }
    const dx = goal[0] - me.x, dz = goal[1] - me.z, d = Math.hypot(dx, dz) || 1;
    if (d > 0.3) { mx = dx / d; mz = dz / d; }
    aim = Math.atan2(mx, mz);
  }
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  return { mx, mz, aim, fire, superFire, tx, tz };
}
