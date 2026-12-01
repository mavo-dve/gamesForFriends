import { type Track, nearest, frame, HALF, WALL } from './track.ts';

/**
 * Fisica arcade del kart. Avanti = (sin h, cos h), destra = (−cos h, sin h).
 * Ogni giocatore simula solo il proprio kart; gli altri arrivano da Firebase.
 */

export const MAX_V = 27;
export const BOOST_V = 37;
export const GRASS_V = 12;

export interface Kart {
  x: number; y: number; z: number; h: number;
  vx: number; vz: number;
  idx: number; lap: number; half: boolean;
  drift: number; // 0 = no, ±1 = verso
  charge: number;
  boost: number; // secondi di turbo rimasti
  spin: number; // secondi di testacoda
  wall: number; // ultimo urto (per il suono)
  onGrass: boolean;
  steerVis: number; // per inclinare le ruote nel disegno
}
export interface Input { steer: number; brake: boolean; drift: boolean }

export function newKart(x: number, z: number, h: number, idx: number): Kart {
  return { x, y: 0, z, h, vx: 0, vz: 0, idx, lap: 0, half: false, drift: 0, charge: 0, boost: 0, spin: 0, wall: 0, onGrass: false, steerVis: 0 };
}

export const speedOf = (k: Kart) => k.vx * Math.sin(k.h) + k.vz * Math.cos(k.h);
/** Avanzamento totale (giri + frazione) per fare la classifica. */
export const progress = (k: Kart, t: Track) => k.lap + k.idx / t.n - (k.idx > t.n * 0.75 && !k.half && k.lap === 0 ? 1 : 0);

export type KartEvent = 'lap' | 'wall' | 'miniturbo' | 'superturbo' | 'driftStart';

export function stepKart(k: Kart, inp: Input, dt: number, t: Track, racing: boolean, events?: KartEvent[]) {
  const fx = Math.sin(k.h), fz = Math.cos(k.h);
  const rx = -fz, rz = fx;
  let vf = k.vx * fx + k.vz * fz;
  let vl = k.vx * rx + k.vz * rz;

  if (k.spin > 0) {
    k.spin -= dt;
    k.h += 9 * dt;
    k.vx *= 1 - 2.5 * dt; k.vz *= 1 - 2.5 * dt;
  } else {
    const maxV = k.boost > 0 ? BOOST_V : k.onGrass ? GRASS_V : MAX_V;
    let acc: number;
    if (!racing) acc = -vf * 3;
    else if (inp.brake) acc = vf > -5 ? -26 : 0;
    else acc = vf < maxV ? (k.boost > 0 ? 34 : 13 * (1 - vf / (maxV * 1.15))) + 2 : -(vf - maxV) * 2.5;
    vf += acc * dt;

    // derapata: si attiva col tasto e una curva decisa, la carica cresce col tempo
    const wantDrift = inp.drift && racing && vf > 11;
    if (wantDrift && !k.drift && Math.abs(inp.steer) > 0.35) { k.drift = Math.sign(inp.steer); k.charge = 0; events?.push('driftStart'); }
    if (k.drift && (!wantDrift || vf < 8)) {
      if (k.charge > 1.7) { k.boost = Math.max(k.boost, 1.25); events?.push('superturbo'); }
      else if (k.charge > 0.85) { k.boost = Math.max(k.boost, 0.65); events?.push('miniturbo'); }
      k.drift = 0; k.charge = 0;
    }
    const steerAmt = Math.min(1, Math.abs(vf) / 9) * Math.sign(vf || 1);
    let turn: number;
    if (k.drift) {
      const s = k.drift * (0.65 + 0.45 * inp.steer * k.drift);
      turn = s * 1.9 * steerAmt;
      k.charge += dt * (inp.steer * k.drift > 0.3 ? 1.35 : 0.8);
    } else turn = inp.steer * 2.05 * steerAmt * (k.boost > 0 ? 0.8 : 1);
    k.h -= turn * dt;
    k.steerVis += (inp.steer - k.steerVis) * Math.min(1, dt * 10);

    // aderenza: la velocità laterale sparisce in fretta (meno in derapata)
    const grip = k.drift ? 2.2 : k.onGrass ? 5 : 9;
    vl *= Math.exp(-grip * dt);
    const nfx = Math.sin(k.h), nfz = Math.cos(k.h);
    k.vx = nfx * vf + -nfz * vl;
    k.vz = nfz * vf + nfx * vl;
  }
  if (k.boost > 0) k.boost -= dt;

  k.x += k.vx * dt; k.z += k.vz * dt;

  // pista: campione vicino, erba e barriere
  const prev = k.idx;
  k.idx = nearest(t, k.x, k.z, k.idx);
  const f = frame(t, k.idx, k.x, k.z);
  k.y = f.y;
  k.onGrass = Math.abs(f.lat) > HALF;
  const lim = WALL - 0.9;
  if (Math.abs(f.lat) > lim) {
    const s = Math.sign(f.lat);
    const push = Math.abs(f.lat) - lim;
    k.x -= t.nx[k.idx] * s * push; k.z -= t.nz[k.idx] * s * push;
    const vo = (k.vx * t.nx[k.idx] + k.vz * t.nz[k.idx]) * s;
    if (vo > 0) {
      k.vx -= t.nx[k.idx] * s * vo * 1.4; k.vz -= t.nz[k.idx] * s * vo * 1.4;
      if (vo > 4) { k.vx *= 0.8; k.vz *= 0.8; events?.push('wall'); k.wall = 0; }
    }
  }

  // giri: metà pista superata + passaggio sul traguardo
  if (k.idx > t.n * 0.45 && k.idx < t.n * 0.55) k.half = true;
  if (prev > t.n * 0.85 && k.idx < t.n * 0.15 && k.half) { k.lap++; k.half = false; events?.push('lap'); }
}

/** Urto tra due kart (spinge solo il mio, l'altro lo gestisce il suo proprietario). */
export function bump(k: Kart, ox: number, oz: number, ovx = 0, ovz = 0) {
  const dx = k.x - ox, dz = k.z - oz;
  const d = Math.hypot(dx, dz);
  if (d > 2.1 || d < 1e-3) return false;
  const nx = dx / d, nz = dz / d;
  k.x += nx * (2.1 - d); k.z += nz * (2.1 - d);
  const rel = (k.vx - ovx) * nx + (k.vz - ovz) * nz;
  if (rel < 0) { k.vx -= nx * rel * 1.2; k.vz -= nz * rel * 1.2; }
  return true;
}

/** Guida automatica: segue la pista guardando avanti, con una sua corsia preferita. */
export function aiInput(k: Kart, t: Track, lane: number, skill: number): Input {
  const look = 7 + Math.floor(Math.max(0, speedOf(k)) / 4);
  const i = (k.idx + look) % t.n;
  const tx = t.x[i] + t.nx[i] * lane, tz = t.z[i] + t.nz[i] * lane;
  const want = Math.atan2(tx - k.x, tz - k.z);
  let d = want - k.h;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  // curva più avanti: rallenta un po'
  const j = (k.idx + 20) % t.n;
  const bend = Math.abs(t.tx[k.idx] * t.tz[j] - t.tz[k.idx] * t.tx[j]);
  const brake = speedOf(k) > MAX_V * (0.98 - bend * 0.6) * skill + 2;
  return { steer: Math.max(-1, Math.min(1, -d * 2.4)), brake, drift: false };
}
