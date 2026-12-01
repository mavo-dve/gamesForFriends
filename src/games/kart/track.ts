/**
 * Piste dei kart: un anello di punti di controllo (x, z, altezza) trasformato in una curva liscia
 * e campionato ogni 2 metri. File senza dipendenze (lo usano anche test e giocatori finti).
 */

export const HALF = 6.5; // metà larghezza dell'asfalto
export const GRASS = 3.2; // erba prima delle barriere
export const WALL = HALF + GRASS;
const STEP = 2;

export interface TrackDef {
  id: string;
  name: string;
  points: [number, number, number][];
  boosts: number[]; // posizioni (0..1 del giro) delle pedane turbo
  items: number[]; // posizioni delle file di casse
  theme: { grass: string; sky: [string, string]; fog: string; trees: string[]; rocks?: boolean };
}

export const TRACKS: TrackDef[] = [
  {
    id: 'lago', name: 'Lungolago',
    points: [[-120, -80, 0], [0, -96, 0], [120, -82, 2], [172, -22, 6], [162, 48, 8], [112, 82, 4], [62, 58, 2], [18, 92, 3], [-42, 114, 6], [-112, 98, 4], [-166, 42, 1], [-172, -28, 0]],
    boosts: [0.06, 0.43, 0.8], items: [0.2, 0.6],
    theme: { grass: '#5fae4a', sky: ['#4ea8ff', '#cdeaff'], fog: '#cfe8ff', trees: ['#2f8f3a', '#3fa84a', '#2a7d33'] },
  },
  {
    id: 'canyon', name: 'Canyon rosso',
    points: [[0, -100, 0], [92, -112, 3], [152, -62, 8], [134, 2, 10], [72, 14, 6], [58, 64, 2], [122, 94, 5], [96, 146, 12], [2, 136, 9], [-62, 94, 4], [-44, 32, 2], [-104, 2, 0], [-136, -62, 1], [-72, -104, 0]],
    boosts: [0.05, 0.35, 0.72], items: [0.15, 0.55, 0.88],
    theme: { grass: '#c98a4b', sky: ['#ff9a5a', '#ffe0b8'], fog: '#f3c9a0', trees: ['#8a5a2b', '#a0612c', '#6d8f3a'], rocks: true },
  },
];

export interface Track {
  def: TrackDef;
  n: number;
  x: Float64Array; y: Float64Array; z: Float64Array;
  tx: Float64Array; tz: Float64Array; // direzione di marcia
  nx: Float64Array; nz: Float64Array; // verso destra
  length: number;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function buildTrack(def: TrackDef): Track {
  const P = def.points, m = P.length;
  // curva fitta, poi ricampiono a passo costante
  const dense: [number, number, number][] = [];
  for (let i = 0; i < m; i++) {
    const a = P[(i - 1 + m) % m], b = P[i], c = P[(i + 1) % m], d = P[(i + 2) % m];
    for (let k = 0; k < 60; k++) {
      const t = k / 60;
      dense.push([catmull(a[0], b[0], c[0], d[0], t), catmull(a[1], b[1], c[1], d[1], t), catmull(a[2], b[2], c[2], d[2], t)]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[cum.length - 1];
  const n = Math.round(length / STEP);
  const x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * length;
    while (cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length];
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    x[i] = a[0] + (b[0] - a[0]) * f; z[i] = a[1] + (b[1] - a[1]) * f; y[i] = a[2] + (b[2] - a[2]) * f;
  }
  const tx = new Float64Array(n), tz = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    let dx = x[b] - x[a], dz = z[b] - z[a];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    tx[i] = dx; tz[i] = dz;
    // destra rispetto alla marcia, coerente con avanti = (sin h, cos h) → destra = (−cos h, sin h) = (−tz, tx)
    nx[i] = -dz; nz[i] = dx;
  }
  return { def, n, x, y, z, tx, tz, nx, nz, length };
}

/** Campione più vicino cercando attorno a `hint` (così non si salta da un tratto all'altro della pista). */
export function nearest(t: Track, px: number, pz: number, hint: number, window = 40) {
  let best = hint, bd = Infinity;
  for (let k = -window; k <= window; k++) {
    const i = (((hint + k) % t.n) + t.n) % t.n;
    const d = (t.x[i] - px) ** 2 + (t.z[i] - pz) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
export function nearestGlobal(t: Track, px: number, pz: number) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < t.n; i++) { const d = (t.x[i] - px) ** 2 + (t.z[i] - pz) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}

/** Distanza laterale dal centro (positiva = a destra) e altezza della pista in quel punto. */
export function frame(t: Track, i: number, px: number, pz: number) {
  const lat = (px - t.x[i]) * t.nx[i] + (pz - t.z[i]) * t.nz[i];
  const along = (px - t.x[i]) * t.tx[i] + (pz - t.z[i]) * t.tz[i];
  const j = along >= 0 ? (i + 1) % t.n : (i - 1 + t.n) % t.n;
  const f = Math.min(1, Math.abs(along) / 2);
  return { lat, y: t.y[i] + (t.y[j] - t.y[i]) * f };
}

/** Posizione sulla griglia di partenza (due file, dietro la linea). */
export function gridSlot(t: Track, slot: number) {
  const row = Math.floor(slot / 2), side = slot % 2 ? 1 : -1;
  const i = (t.n - 3 - row * 3 + t.n) % t.n;
  return { x: t.x[i] + t.nx[i] * side * 2.6, z: t.z[i] + t.nz[i] * side * 2.6, h: Math.atan2(t.tx[i], t.tz[i]), idx: i };
}
