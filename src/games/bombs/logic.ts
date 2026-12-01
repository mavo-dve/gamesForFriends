/**
 * Arena delle bombe — regole condivise (browser e giocatori finti).
 * Lo stato della griglia a un certo istante si ricava SOLO dall'elenco delle bombe piazzate:
 * così ogni giocatore calcola le stesse esplosioni, casse distrutte e potenziamenti.
 */

export const W = 17;
export const H = 13;
export const FUSE = 2600;
export const FLAME = 650;
export const CHAIN_DELAY = 60;
export const SUDDEN_STEP = 380;
export const BASE_SPEED = 3.6; // celle al secondo
export const OFFLINE_MS = 10000;

export const EMPTY = 0, WALL = 1, CRATE = 2;
export type PowerUp = 'bomb' | 'fire' | 'speed';
export interface Bomb { id: string; x: number; y: number; o: string; r: number; at: number }
export interface Arena { cells: Uint8Array; power: Map<number, PowerUp>; spawns: [number, number][] }

export const cellIdx = (x: number, y: number) => y * W + x;
export const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;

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

const SPAWNS: [number, number][] = [[1, 1], [15, 11], [15, 1], [1, 11], [8, 1], [8, 11], [1, 5], [15, 7]];

export function makeArena(seed: number, players: number): Arena {
  const cells = new Uint8Array(W * H);
  const rand = mulberry32(seed ^ 0xb0b);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0)) cells[cellIdx(x, y)] = WALL;
  }
  const spawns = SPAWNS.slice(0, Math.max(2, players));
  const safe = new Set<number>();
  for (const [sx, sy] of SPAWNS) {
    safe.add(cellIdx(sx, sy));
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const x = sx + dx, y = sy + dy;
      if (inside(x, y) && Math.abs(dx) + Math.abs(dy) === 1) safe.add(cellIdx(x, y));
    }
  }
  const power = new Map<number, PowerUp>();
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = cellIdx(x, y);
    if (cells[i] !== EMPTY || safe.has(i)) continue;
    if (rand() < 0.72) {
      cells[i] = CRATE;
      const p = rand();
      if (p < 0.13) power.set(i, 'bomb'); else if (p < 0.26) power.set(i, 'fire'); else if (p < 0.33) power.set(i, 'speed');
    }
  }
  return { cells, power, spawns };
}

/** Ordine in cui cadono i muri della morte improvvisa (a spirale dall'esterno). */
export function suddenOrder(): number[] {
  const out: number[] = [];
  let x0 = 1, y0 = 1, x1 = W - 2, y1 = H - 2;
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) out.push(cellIdx(x, y0));
    for (let y = y0 + 1; y <= y1; y++) out.push(cellIdx(x1, y));
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push(cellIdx(x, y1));
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push(cellIdx(x0, y));
    x0++; y0++; x1--; y1--;
  }
  return out;
}
const SUDDEN = suddenOrder();

export interface Flame { cell: number; from: number; to: number; owner: string; center: boolean; dir: number }
export interface Board {
  cells: Uint8Array; // stato attuale (casse distrutte tolte, muri della morte improvvisa aggiunti)
  bombs: Bomb[]; // bombe non ancora esplose
  flames: Flame[]; // fiamme accese adesso
  allFlames: Flame[];
  revealed: Map<number, PowerUp>; // potenziamenti scoperti
  crateBroken: Map<number, number>; // cassa → momento in cui è saltata
  explodeAt: Map<string, number>;
  sudden: number[]; // muri caduti
  nextSudden: number; // prossima cella che cade (−1 se nessuna)
}

/** Calcola la situazione al tempo t. `suddenAt` = quando inizia la morte improvvisa. */
export function boardAt(arena: Arena, bombsIn: Bomb[], t: number, suddenAt: number): Board {
  const bombs = [...bombsIn].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const fallenAt = (i: number) => { const k = SUDDEN.indexOf(i); return k < 0 ? Infinity : suddenAt + k * SUDDEN_STEP; };
  const explodeAt = new Map<string, number>();
  for (const b of bombs) explodeAt.set(b.id, b.at + FUSE);
  const crateBroken = new Map<number, number>();
  const flames: Flame[] = [];
  const done = new Set<string>();
  const isWall = (i: number, when: number) => arena.cells[i] === WALL || fallenAt(i) <= when;
  const crateAt = (i: number, when: number) => arena.cells[i] === CRATE && !(crateBroken.has(i) && crateBroken.get(i)! < when);

  for (let guard = 0; guard < 500; guard++) {
    // prossima bomba da far esplodere (già piazzata in quel momento)
    let next: Bomb | null = null, nt = Infinity;
    for (const b of bombs) {
      if (done.has(b.id)) continue;
      let e = explodeAt.get(b.id)!;
      // piazzata dentro una fiamma accesa: esplode subito
      for (const f of flames) if (f.cell === cellIdx(b.x, b.y) && f.from <= b.at && b.at < f.to) e = Math.min(e, b.at + CHAIN_DELAY);
      // schiacciata da un muro che cade
      e = Math.min(e, Math.max(b.at, fallenAt(cellIdx(b.x, b.y))));
      explodeAt.set(b.id, e);
      if (e < nt || (e === nt && next && b.id < next.id)) { nt = e; next = b; }
    }
    if (!next || nt > t) break;
    done.add(next.id);
    const T = nt;
    const c0 = cellIdx(next.x, next.y);
    flames.push({ cell: c0, from: T, to: T + FLAME, owner: next.o, center: true, dir: -1 });
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy], dir) => {
      for (let r = 1; r <= next!.r; r++) {
        const x = next!.x + dx * r, y = next!.y + dy * r;
        if (!inside(x, y)) break;
        const i = cellIdx(x, y);
        if (isWall(i, T)) break;
        flames.push({ cell: i, from: T, to: T + FLAME, owner: next!.o, center: false, dir });
        if (crateAt(i, T)) { if (!crateBroken.has(i)) crateBroken.set(i, T); break; }
        // reazione a catena
        for (const b of bombs) {
          if (done.has(b.id) || b.x !== x || b.y !== y || b.at > T) continue;
          if (explodeAt.get(b.id)! > T + CHAIN_DELAY) explodeAt.set(b.id, T + CHAIN_DELAY);
        }
      }
    });
  }

  const cells = new Uint8Array(arena.cells);
  const revealed = new Map<number, PowerUp>();
  for (const [i, when] of crateBroken) if (when <= t) { cells[i] = EMPTY; const p = arena.power.get(i); if (p) revealed.set(i, p); }
  const sudden: number[] = [];
  let nextSudden = -1;
  if (t >= suddenAt - 3000) {
    for (let k = 0; k < SUDDEN.length; k++) {
      const when = suddenAt + k * SUDDEN_STEP;
      if (when <= t) { if (cells[SUDDEN[k]] !== WALL) sudden.push(SUDDEN[k]); cells[SUDDEN[k]] = WALL; revealed.delete(SUDDEN[k]); }
      else { nextSudden = SUDDEN[k]; break; }
    }
  }
  return {
    cells,
    bombs: bombs.filter((b) => !done.has(b.id)),
    flames: flames.filter((f) => f.from <= t && t < f.to),
    allFlames: flames,
    revealed, crateBroken, explodeAt, sudden, nextSudden,
  };
}

export const passable = (b: Board, x: number, y: number) => inside(x, y) && b.cells[cellIdx(x, y)] === EMPTY && !b.bombs.some((bb) => bb.x === x && bb.y === y);

/** Celle che bruceranno a breve (bombe innescate + fiamme accese), con il momento. */
export function dangerMap(arena: Arena, board: Board, t: number): Map<number, number> {
  const d = new Map<number, number>();
  for (const f of board.flames) d.set(f.cell, t);
  for (const b of board.bombs) {
    const when = board.explodeAt.get(b.id) ?? b.at + FUSE;
    const mark = (i: number) => d.set(i, Math.min(d.get(i) ?? Infinity, when));
    mark(cellIdx(b.x, b.y));
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let r = 1; r <= b.r; r++) {
        const x = b.x + dx * r, y = b.y + dy * r;
        if (!inside(x, y) || board.cells[cellIdx(x, y)] === WALL) break;
        mark(cellIdx(x, y));
        if (board.cells[cellIdx(x, y)] === CRATE) break;
      }
    }
  }
  if (board.nextSudden >= 0) d.set(board.nextSudden, t + 400);
  void arena;
  return d;
}

// ------------------------------------------------------------------ intelligenza artificiale

export interface AiMove { dir: [number, number] | null; bomb: boolean }
const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function bfs(board: Board, sx: number, sy: number, ok: (x: number, y: number, dist: number) => boolean, goal: (x: number, y: number, dist: number) => boolean, maxD = 30) {
  const seen = new Map<number, number>([[cellIdx(sx, sy), -1]]);
  const q: [number, number, number][] = [[sx, sy, 0]];
  while (q.length) {
    const [x, y, d] = q.shift()!;
    if (goal(x, y, d)) {
      // risalgo al primo passo
      let cur = cellIdx(x, y);
      let prev = seen.get(cur)!;
      if (prev === -1) return { first: null as [number, number] | null, dist: 0 };
      while (seen.get(prev)! !== -1) { cur = prev; prev = seen.get(cur)!; }
      return { first: [cur % W - sx, Math.floor(cur / W) - sy] as [number, number], dist: d };
    }
    if (d >= maxD) continue;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy, ni = cellIdx(nx, ny);
      if (seen.has(ni) || !passable(board, nx, ny) || !ok(nx, ny, d + 1)) continue;
      seen.set(ni, cellIdx(x, y));
      q.push([nx, ny, d + 1]);
    }
  }
  return null;
}

/** Decide cosa fa un giocatore automatico che si trova nella cella (cx, cy). */
export function aiDecide(arena: Arena, board: Board, t: number, cx: number, cy: number, me: { bombsLeft: number; range: number; speed: number }, enemies: [number, number][], rand: () => number): AiMove {
  const danger = dangerMap(arena, board, t);
  const stepMs = 1000 / me.speed;
  const safeAt = (x: number, y: number, d: number) => { const w = danger.get(cellIdx(x, y)); return w === undefined || w > t + (d + 1.5) * stepMs + FLAME; };
  const canStep = (x: number, y: number, d: number) => { const w = danger.get(cellIdx(x, y)); return w === undefined || w > t + (d + 0.8) * stepMs || w + FLAME < t + d * stepMs; };
  const hereI = cellIdx(cx, cy);

  // 1) in pericolo: scappa verso la cella sicura più vicina
  if (danger.has(hereI)) {
    const r = bfs(board, cx, cy, canStep, (x, y, d) => !danger.has(cellIdx(x, y)) || safeAt(x, y, d), 12);
    return { dir: r?.first ?? null, bomb: false };
  }

  // 2) bomba utile e con via di fuga?
  const nearCrate = DIRS.some(([dx, dy]) => board.cells[cellIdx(cx + dx, cy + dy)] === CRATE);
  const enemyInLine = enemies.some(([ex, ey]) => (ex === cx && Math.abs(ey - cy) <= me.range) || (ey === cy && Math.abs(ex - cx) <= me.range));
  if (me.bombsLeft > 0 && (nearCrate || enemyInLine) && rand() < 0.85) {
    const hypo: Board = { ...board, bombs: [...board.bombs, { id: '~', x: cx, y: cy, o: '', r: me.range, at: t }], explodeAt: new Map(board.explodeAt).set('~', t + FUSE) };
    const d2 = dangerMap(arena, hypo, t);
    const esc = bfs({ ...hypo, bombs: board.bombs }, cx, cy, (x, y, d) => { const w = d2.get(cellIdx(x, y)); return w === undefined || w > t + (d + 1) * stepMs; }, (x, y) => !d2.has(cellIdx(x, y)), 8);
    if (esc && esc.dist <= 6) return { dir: null, bomb: true };
  }

  // 3) cerca qualcosa da fare: potenziamenti, poi casse, poi avversari
  const notDanger = (x: number, y: number) => !danger.has(cellIdx(x, y));
  const target = bfs(board, cx, cy, notDanger, (x, y) => board.revealed.has(cellIdx(x, y)), 14)
    ?? bfs(board, cx, cy, notDanger, (x, y, d) => d > 0 && DIRS.some(([dx, dy]) => board.cells[cellIdx(x + dx, y + dy)] === CRATE), 20)
    ?? bfs(board, cx, cy, notDanger, (x, y, d) => d > 0 && enemies.some(([ex, ey]) => Math.abs(ex - x) + Math.abs(ey - y) <= 1), 30);
  if (target?.first) return { dir: target.first, bomb: false };
  // gironzola
  const opts = DIRS.filter(([dx, dy]) => passable(board, cx + dx, cy + dy) && notDanger(cx + dx, cy + dy));
  return { dir: opts.length ? opts[Math.floor(rand() * opts.length)] : null, bomb: false };
}

// ------------------------------------------------------------------ movimento a griglia

export interface Mover { x: number; y: number; tx: number; ty: number; face: number }
/** Si muove da una cella all'altra; al centro di una cella sceglie la direzione dall'input. Si può tornare indietro a metà. */
export function stepMover(m: Mover, dir: [number, number] | null, speed: number, dt: number, board: Board) {
  const atCenter = m.x === m.tx && m.y === m.ty;
  if (dir) {
    const [dx, dy] = dir;
    m.face = dx > 0 ? 1 : dx < 0 ? 3 : dy > 0 ? 2 : 0;
    if (atCenter) {
      const nx = m.tx + dx, ny = m.ty + dy;
      if (passable(board, nx, ny)) { m.tx = nx; m.ty = ny; }
    } else {
      // inversione a metà strada
      const backX = Math.round(m.x - (m.tx - m.x) * 0.0001), backY = Math.round(m.y - (m.ty - m.y) * 0.0001);
      const goingX = m.tx - m.x, goingY = m.ty - m.y;
      if ((dx && Math.sign(dx) === -Math.sign(goingX)) || (dy && Math.sign(dy) === -Math.sign(goingY))) {
        m.tx = goingX ? (goingX > 0 ? Math.floor(m.x) : Math.ceil(m.x)) : backX;
        m.ty = goingY ? (goingY > 0 ? Math.floor(m.y) : Math.ceil(m.y)) : backY;
      }
    }
  }
  let move = speed * dt;
  const ddx = m.tx - m.x, ddy = m.ty - m.y;
  const dist = Math.abs(ddx) + Math.abs(ddy);
  if (dist <= move) { m.x = m.tx; m.y = m.ty; move -= dist; }
  else { m.x += Math.sign(ddx) * move; m.y += Math.sign(ddy) * move; }
}
