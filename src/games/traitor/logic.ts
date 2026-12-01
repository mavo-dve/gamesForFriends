/**
 * Infiltrato a bordo — regole, mappa e calcoli condivisi.
 * File senza dipendenze: lo usano sia il gioco nel browser sia i giocatori finti (scripts/bot-traitor.mjs).
 */

// ------------------------------------------------------------------ numeri del gioco

export const PR = 22; // raggio del personaggio
export const SPEED = 270; // unità al secondo
export const VISION = 340;
export const VISION_IMPOSTOR = 470;
export const VISION_DARK = 120; // con le luci sabotate
export const KILL_RANGE = 95;
export const REPORT_RANGE = 130;
export const USE_RANGE = 90;
export const INTRO_MS = 5000;
export const RESULT_MS = 9500; // 3,5 s di riepilogo dei voti + 6 s di espulsione
export const TALLY_MS = 3500;
export const SABOTAGE_MS = 30000;
export const SABOTAGE_COOLDOWN_MS = 45000;
export const EMERGENCY_COOLDOWN_MS = 15000;
export const OFFLINE_MS = 15000;

// ------------------------------------------------------------------ casualità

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
export function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function shuffle<T>(arr: T[], rand: () => number) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ------------------------------------------------------------------ mappa

export interface Area { id: string; name: string; x: number; y: number; w: number; h: number; color: string; corridor?: boolean }
export type TaskKind = 'wires' | 'sequence' | 'charge' | 'calibrate' | 'download';
export interface Station { id: string; area: string; x: number; y: number; kind: TaskKind; label: string }

export const MAP_W = 2700;
export const MAP_H = 1850;

export const ROOMS: Area[] = [
  { id: 'mensa', name: 'Mensa', x: 1000, y: 650, w: 600, h: 450, color: '#2b3a55' },
  { id: 'motori', name: 'Motori', x: 150, y: 650, w: 450, h: 450, color: '#3d2f2a' },
  { id: 'ponte', name: 'Ponte di comando', x: 2050, y: 650, w: 450, h: 420, color: '#233a4a' },
  { id: 'lab', name: 'Laboratorio', x: 400, y: 120, w: 500, h: 330, color: '#2a3d3a' },
  { id: 'comms', name: 'Comunicazioni', x: 1100, y: 100, w: 400, h: 300, color: '#30304a' },
  { id: 'serra', name: 'Serra', x: 1700, y: 120, w: 500, h: 330, color: '#26402a' },
  { id: 'reattore', name: 'Reattore', x: 350, y: 1300, w: 500, h: 380, color: '#47292f' },
  { id: 'magazzino', name: 'Magazzino', x: 1050, y: 1300, w: 500, h: 400, color: '#3a3528' },
  { id: 'infermeria', name: 'Infermeria', x: 1750, y: 1300, w: 450, h: 380, color: '#2c3f48' },
];

const C = 140; // larghezza corridoio
const O = 40; // quanto il corridoio entra nelle stanze
const hc = (id: string, x1: number, x2: number, yc: number): Area => ({ id, name: '', x: x1 - O, y: yc - C / 2, w: x2 - x1 + 2 * O, h: C, color: '#1d2433', corridor: true });
const vc = (id: string, xc: number, y1: number, y2: number): Area => ({ id, name: '', x: xc - C / 2, y: y1 - O, w: C, h: y2 - y1 + 2 * O, color: '#1d2433', corridor: true });

export const CORRIDORS: Area[] = [
  hc('c-mensa-motori', 600, 1000, 875),
  hc('c-mensa-ponte', 1600, 2050, 860),
  vc('c-mensa-comms', 1300, 400, 650),
  vc('c-mensa-magazzino', 1300, 1100, 1300),
  vc('c-motori-lab', 500, 450, 650),
  vc('c-motori-reattore', 500, 1100, 1300),
  vc('c-ponte-serra', 2130, 450, 650),
  vc('c-ponte-infermeria', 2130, 1070, 1300),
  hc('c-lab-comms', 900, 1100, 270),
  hc('c-comms-serra', 1500, 1700, 270),
  hc('c-reattore-magazzino', 850, 1050, 1490),
  hc('c-magazzino-infermeria', 1550, 1750, 1490),
];

export const AREAS = [...ROOMS, ...CORRIDORS];

/** Collegamenti stanza ↔ corridoio (per il percorso dei giocatori finti). */
export const LINKS: [string, string][] = CORRIDORS.flatMap((c) => {
  const [, a, b] = c.id.split('-');
  return [[a, c.id], [c.id, b]] as [string, string][];
});

export const STATIONS: Station[] = [
  { id: 's1', area: 'motori', x: 230, y: 720, kind: 'charge', label: 'Rifornisci il motore' },
  { id: 's2', area: 'motori', x: 230, y: 1030, kind: 'calibrate', label: 'Allinea il motore' },
  { id: 's3', area: 'lab', x: 640, y: 180, kind: 'sequence', label: 'Analizza i campioni' },
  { id: 's4', area: 'lab', x: 840, y: 390, kind: 'wires', label: 'Collega i cavi' },
  { id: 's5', area: 'comms', x: 1300, y: 160, kind: 'download', label: 'Scarica i dati' },
  { id: 's6', area: 'comms', x: 1450, y: 340, kind: 'calibrate', label: "Calibra l'antenna" },
  { id: 's7', area: 'serra', x: 1790, y: 190, kind: 'charge', label: 'Annaffia le piante' },
  { id: 's8', area: 'serra', x: 2140, y: 390, kind: 'wires', label: 'Collega i cavi' },
  { id: 's9', area: 'ponte', x: 2430, y: 860, kind: 'calibrate', label: 'Imposta la rotta' },
  { id: 's10', area: 'ponte', x: 2110, y: 720, kind: 'download', label: 'Scarica i dati' },
  { id: 's11', area: 'reattore', x: 420, y: 1610, kind: 'sequence', label: 'Avvia il reattore' },
  { id: 's12', area: 'reattore', x: 790, y: 1360, kind: 'wires', label: 'Collega i cavi' },
  { id: 's13', area: 'infermeria', x: 2130, y: 1610, kind: 'charge', label: 'Scansione medica' },
  { id: 's14', area: 'magazzino', x: 1110, y: 1640, kind: 'charge', label: 'Ricarica le batterie' },
  { id: 's15', area: 'magazzino', x: 1490, y: 1360, kind: 'sequence', label: 'Inventario' },
  { id: 's16', area: 'mensa', x: 1060, y: 1040, kind: 'wires', label: 'Collega i cavi' },
];

/** Quadro elettrico: qui si riparano le luci sabotate. */
export const LIGHTS_PANEL = { x: 1490, y: 1640, area: 'magazzino' };
export const EMERGENCY = { x: 1300, y: 875, r: 60 };

export function spawnPoint(i: number, n: number) {
  const a = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2;
  return { x: EMERGENCY.x + Math.cos(a) * 150, y: EMERGENCY.y + Math.sin(a) * 150 };
}

// ------------------------------------------------------------------ movimento

export function walkable(x: number, y: number) {
  for (const a of AREAS) {
    // i corridoi si restringono solo di lato, così si collegano senza buchi alle stanze
    const horiz = a.w > a.h;
    const px = a.corridor && horiz ? 0 : PR, py = a.corridor && !horiz ? 0 : PR;
    if (x >= a.x + px && x <= a.x + a.w - px && y >= a.y + py && y <= a.y + a.h - py) return true;
  }
  return false;
}
export function areaAt(x: number, y: number): Area | undefined {
  return ROOMS.find((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h)
    ?? CORRIDORS.find((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
}

/** Sposta di (dx, dy) scivolando lungo le pareti. */
export function moveWithWalls(x: number, y: number, dx: number, dy: number) {
  if (walkable(x + dx, y + dy)) return { x: x + dx, y: y + dy };
  if (walkable(x + dx, y)) return { x: x + dx, y };
  if (walkable(x, y + dy)) return { x, y: y + dy };
  return { x, y };
}

/** Percorso a tappe (centri di stanze e corridoi) per andare da un punto a un altro. */
export function route(fx: number, fy: number, tx: number, ty: number): { x: number; y: number }[] {
  const from = areaAt(fx, fy)?.id, to = areaAt(tx, ty)?.id;
  if (!from || !to || from === to) return [{ x: tx, y: ty }];
  const prev = new Map<string, string>([[from, '']]);
  const q = [from];
  while (q.length) {
    const cur = q.shift()!;
    if (cur === to) break;
    for (const [a, b] of LINKS) {
      const nx = a === cur ? b : b === cur ? a : null;
      if (nx && !prev.has(nx)) { prev.set(nx, cur); q.push(nx); }
    }
  }
  const path: string[] = [];
  for (let cur = to; cur && cur !== from; cur = prev.get(cur)!) path.unshift(cur);
  const pts = path.map((id) => { const a = AREAS.find((x) => x.id === id)!; return { x: a.x + a.w / 2, y: a.y + a.h / 2 }; });
  pts.pop();
  pts.push({ x: tx, y: ty });
  return pts;
}

// ------------------------------------------------------------------ ruoli e compiti

export interface Setup { impostors: string[]; tasks: Record<string, string[]> }

export function makeSetup(uids: string[], seed: number, wantImpostors: number, tasksEach: number): Setup {
  const sorted = [...uids].sort();
  const rand = mulberry32(seed ^ 0x5eed);
  const nImp = Math.max(1, Math.min(wantImpostors, Math.floor(sorted.length / 3) || 1));
  const impostors = shuffle(sorted, rand).slice(0, nImp).sort();
  const tasks: Record<string, string[]> = {};
  for (const u of sorted) {
    const r = mulberry32(seed ^ hashStr(u));
    tasks[u] = shuffle(STATIONS.map((s) => s.id), r).slice(0, tasksEach);
  }
  return { impostors, tasks };
}

// ------------------------------------------------------------------ stato condiviso

export interface Kill { by: string; x: number; y: number; at: number; m: number }
export interface Meeting { n: number; caller: string; body: string | null; startAt: number; voteEnd: number; closedAt?: number; result?: string }
export interface Shared {
  startAt?: number;
  kills?: Record<string, Kill>;
  tasks?: Record<string, Record<string, boolean>>;
  meeting?: Meeting;
  votes?: Record<string, Record<string, string>>;
  ejected?: Record<string, string>;
  emerg?: Record<string, number>;
  sabotage?: { until: number; by: string; at: number; fixed?: boolean };
  chat?: Record<string, Record<string, { u: string; t: string; at: number }>>;
  over?: { winner: 'crew' | 'impostors'; reason: string; at: number };
}

export interface LivePos { x: number; y: number; f: number; m: number; t: number }

export function deadSet(sh: Shared): Set<string> {
  const d = new Set<string>(Object.keys(sh.kills ?? {}));
  for (const u of Object.values(sh.ejected ?? {})) if (u && u !== 'none') d.add(u);
  return d;
}

/** La riunione è ancora in corso (voto o schermata del risultato)? */
export function meetingActive(m: Meeting | undefined, now: number) {
  if (!m) return false;
  return now < (m.closedAt ?? m.voteEnd) + RESULT_MS;
}

/** Conta i voti: chi ne ha di più (da solo) viene espulso; pareggio o "salta" → nessuno. */
export function tally(votes: Record<string, string> | undefined, alive: Set<string>) {
  const count = new Map<string, number>();
  for (const [voter, target] of Object.entries(votes ?? {})) {
    if (!alive.has(voter)) continue;
    count.set(target, (count.get(target) ?? 0) + 1);
  }
  let best = 'none', bestN = 0, tie = false;
  for (const [t, n] of count) {
    if (n > bestN) { best = t; bestN = n; tie = false; } else if (n === bestN) tie = true;
  }
  if (tie || best === 'skip' || !alive.has(best)) return { result: 'none', count };
  return { result: best, count };
}

export function taskProgress(sh: Shared, setup: Setup, players: string[]) {
  const crew = players.filter((u) => !setup.impostors.includes(u));
  let done = 0, total = 0;
  for (const u of crew) {
    const mine = setup.tasks[u] ?? [];
    total += mine.length;
    done += mine.filter((id) => sh.tasks?.[u]?.[id]).length;
  }
  return { done, total };
}

/** Chi ha vinto (o null). `gone` = giocatori disconnessi, contati come fuori gioco. */
export function checkWinner(sh: Shared, setup: Setup, players: string[], gone: Set<string>): Shared['over'] | null {
  const dead = deadSet(sh);
  const out = (u: string) => dead.has(u) || gone.has(u);
  const impAlive = setup.impostors.filter((u) => !out(u)).length;
  const crewAlive = players.filter((u) => !setup.impostors.includes(u) && !out(u)).length;
  const now = Date.now();
  if (impAlive === 0) return { winner: 'crew', reason: 'Tutti gli infiltrati sono stati scoperti', at: now };
  if (impAlive >= crewAlive) return { winner: 'impostors', reason: "Gli infiltrati hanno preso il controllo della base", at: now };
  const { done, total } = taskProgress(sh, setup, players);
  if (total > 0 && done >= total) return { winner: 'crew', reason: "L'equipaggio ha completato tutti i compiti", at: now };
  return null;
}
