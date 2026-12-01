/**
 * Buche del minigolf 3D, descritte come elenco di "pezzi".
 * Unità ≈ metri. y = altezza, la partenza è verso +z e la buca verso −z.
 * Il piano del prato è a y = 0 (salvo rampe e piattaforme).
 */

export type V3 = [number, number, number];
export type Mat = 'grass' | 'wall' | 'wood' | 'bumper' | 'stone' | 'track' | 'rail' | 'blade';
export type ZoneMat = 'sand' | 'ice' | 'boost' | 'lava' | 'conveyor' | 'wind' | 'jump';

export type Anim =
  | { kind: 'spin'; axis: V3; speed: number; pivot: V3 }
  | { kind: 'slide'; dir: V3; amp: number; period: number; phase?: number };

export interface BoxPiece {
  type: 'box';
  pos: V3;
  half: V3;
  /** Rotazione (radianti, ordine XYZ). */
  rot?: V3;
  mat: Mat;
  anim?: Anim;
  /** Pezzo solo decorativo (niente collisioni). */
  ghost?: boolean;
}
export interface CylPiece { type: 'cyl'; pos: V3; r: number; hh: number; mat: Mat; anim?: Anim }
export interface ZonePiece { type: 'zone'; x1: number; z1: number; x2: number; z2: number; y: number; mat: ZoneMat; dir?: [number, number]; power?: number }
/** Getto di fuoco che si accende e si spegne: acceso, brucia la pallina. */
export interface FlamePiece { type: 'flame'; pos: V3; r: number; period: number; on: number; phase: number }
/** Portale: entri in a, esci da b nella direzione out mantenendo la velocità. */
export interface PortalPiece { type: 'portal'; a: V3; b: V3; out: [number, number]; r: number; color: string }
export interface DecoPiece { type: 'deco'; kind: 'roof' | 'hub'; pos: V3; size: number; anim?: Anim }
export type Piece = BoxPiece | CylPiece | ZonePiece | DecoPiece | FlamePiece | PortalPiece;

export interface HoleDef {
  name: string;
  par: number;
  tee: V3;
  cup: V3;
  pieces: Piece[];
  /** Acqua sotto il campo: cadere costa 1 colpo come uscire dal campo, ma fa "splash". */
  water?: boolean;
}

const WALL_H = 0.42;
const WALL_T = 0.12;

/** Piccolo costruttore per scrivere le buche in modo leggibile. */
class B {
  p: Piece[] = [];

  /** Pavimento: rettangolo con la faccia superiore all'altezza y. */
  floor(x1: number, z1: number, x2: number, z2: number, y = 0, mat: Mat = 'grass') {
    const t = 0.3;
    this.p.push({ type: 'box', pos: [(x1 + x2) / 2, y - t, (z1 + z2) / 2], half: [Math.abs(x2 - x1) / 2, t, Math.abs(z2 - z1) / 2], mat });
    return this;
  }

  /** Sponda lungo un segmento (da y0 alta h). */
  wall(x1: number, z1: number, x2: number, z2: number, y0 = 0, h = WALL_H, mat: Mat = 'wall') {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const ang = Math.atan2(x2 - x1, z2 - z1);
    this.p.push({
      type: 'box', pos: [(x1 + x2) / 2, y0 + h / 2 - 0.05, (z1 + z2) / 2],
      half: [WALL_T, h / 2 + 0.05, len / 2 + WALL_T], rot: [0, ang, 0], mat,
    });
    return this;
  }

  /** Sponde lungo una spezzata [x, z]. */
  walls(pts: [number, number][], closed = true, y0 = 0, h = WALL_H) {
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.wall(a[0], a[1], b[0], b[1], y0, h);
    }
    return this;
  }

  /** Rampa lungo z: alta y1 in z1 e y2 in z2. */
  ramp(x1: number, x2: number, z1: number, z2: number, y1: number, y2: number, mat: Mat = 'grass') {
    const t = 0.3;
    const dz = z2 - z1, dy = y2 - y1;
    const len = Math.hypot(dz, dy);
    // normale della faccia superiore (verso l'alto) nel piano z-y
    let nz = -dy / len, ny = dz / len;
    if (ny < 0) { nz = -nz; ny = -ny; }
    const cy = (y1 + y2) / 2, cz = (z1 + z2) / 2;
    this.p.push({
      type: 'box', pos: [(x1 + x2) / 2, cy - ny * t, cz - nz * t],
      half: [Math.abs(x2 - x1) / 2, t, len / 2 + 0.03], rot: [Math.atan(-dy / dz), 0, 0], mat, // atan: faccia d’erba sempre in alto
    });
    return this;
  }

  zone(x1: number, z1: number, x2: number, z2: number, mat: ZoneMat, y = 0, dir?: [number, number], power?: number) {
    this.p.push({ type: 'zone', x1: Math.min(x1, x2), z1: Math.min(z1, z2), x2: Math.max(x1, x2), z2: Math.max(z1, z2), y, mat, dir, power });
    return this;
  }

  /** Getto di fuoco: acceso per `on` (0..1) del periodo. */
  flame(x: number, z: number, period = 2.4, on = 0.45, phase = 0, y = 0) {
    this.p.push({ type: 'flame', pos: [x, y, z], r: 0.5, period, on, phase });
    return this;
  }

  portal(a: V3, b: V3, out: [number, number], color = '#a855f7') {
    this.p.push({ type: 'portal', a, b, out, r: 0.42, color });
    return this;
  }

  bumper(x: number, z: number, r = 0.4, y = 0) {
    this.p.push({ type: 'cyl', pos: [x, y + 0.25, z], r, hh: 0.25, mat: 'bumper' });
    return this;
  }

  /** Barra che gira attorno a un perno verticale. */
  spinner(x: number, z: number, len: number, speed: number, y = 0) {
    const pivot: V3 = [x, y + 0.2, z];
    this.p.push({ type: 'box', pos: pivot, half: [len, 0.14, 0.09], mat: 'blade', anim: { kind: 'spin', axis: [0, 1, 0], speed, pivot } });
    this.p.push({ type: 'cyl', pos: [x, y + 0.3, z], r: 0.16, hh: 0.3, mat: 'stone' });
    return this;
  }

  /** Muro che scorre avanti e indietro lungo x. */
  slider(x1: number, x2: number, z: number, amp: number, period: number, phase = 0, y = 0) {
    this.p.push({
      type: 'box', pos: [(x1 + x2) / 2, y + 0.22, z], half: [Math.abs(x2 - x1) / 2, 0.22, 0.14], mat: 'wood',
      anim: { kind: 'slide', dir: [1, 0, 0], amp, period, phase },
    });
    return this;
  }

  /** Mulino a vento con galleria al centro e pale che girano davanti all'ingresso (lato +z). */
  windmill(x: number, z: number, speed = 1.5, y = 0) {
    const hw = 1.2, hd = 0.8, ht = 2.2, gap = 0.42;
    // due fianchi + tetto della galleria
    this.p.push({ type: 'box', pos: [x - (hw + gap) / 2, y + ht / 2, z], half: [(hw - gap) / 2, ht / 2, hd], mat: 'stone' });
    this.p.push({ type: 'box', pos: [x + (hw + gap) / 2, y + ht / 2, z], half: [(hw - gap) / 2, ht / 2, hd], mat: 'stone' });
    this.p.push({ type: 'box', pos: [x, y + (ht + 0.55) / 2, z], half: [gap, (ht - 0.55) / 2, hd], mat: 'stone' });
    this.p.push({ type: 'deco', kind: 'roof', pos: [x, y + ht, z], size: 1.75 });
    const hub: V3 = [x, y + 1.62, z + hd + 0.14];
    this.p.push({ type: 'deco', kind: 'hub', pos: hub, size: 0.18 });
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const r = 0.78;
      this.p.push({
        type: 'box', pos: [hub[0] + Math.sin(a) * r, hub[1] - Math.cos(a) * r, hub[2]],
        half: [0.17, 0.72, 0.05], rot: [0, 0, a], mat: 'blade',
        anim: { kind: 'spin', axis: [0, 0, 1], speed, pivot: hub },
      });
    }
    return this;
  }

  /**
   * Giro della morte: pista a elica (si sposta di `lat` lungo x durante il giro) con sponde laterali.
   * Si entra in (x0, 0, zc) andando verso −z e si esce in (x0 + lat, 0, zc).
   */
  loop(x0: number, zc: number, R = 1.05, lat = 1.45, hw = 0.55) {
    const N = 40;
    const t = 0.08;
    const seg = ((2 * Math.PI * (R + t)) / N) * 0.62;
    for (let i = 0; i < N; i++) {
      const th = ((i + 0.5) / N) * Math.PI * 2;
      const x = x0 + (lat * th) / (Math.PI * 2);
      const cy = R, cz = zc;
      // punto della superficie interna e direzione verso il centro
      const py = cy - Math.cos(th) * R, pz = cz - Math.sin(th) * R;
      const iny = Math.cos(th), inz = Math.sin(th);
      this.p.push({ type: 'box', pos: [x, py - iny * t, pz - inz * t], half: [hw, t, seg], rot: [th, 0, 0], mat: 'track' });
      for (const s of [-1, 1]) {
        this.p.push({ type: 'box', pos: [x + s * (hw + 0.04), py + iny * 0.12, pz + inz * 0.12], half: [0.04, 0.2, seg], rot: [th, 0, 0], mat: 'rail' });
      }
    }
    return this;
  }
}

// ------------------------------------------------------------------ buche

function h1(): HoleDef {
  const b = new B()
    .floor(-1.5, 8, 1.5, -8)
    .walls([[-1.5, 8], [1.5, 8], [1.5, -8], [-1.5, -8]])
    .bumper(0, 0.5, 0.38)
    .bumper(-0.9, -3, 0.25)
    .bumper(0.9, -3, 0.25);
  return { name: 'Benvenuto', par: 2, tee: [0, 0, 6.5], cup: [0, 0, -6], pieces: b.p };
}

function h2(): HoleDef {
  const b = new B()
    .floor(-1.6, 9, 1.6, 3)
    .ramp(-1.6, 1.6, 3, 1, 0, 0.6)
    .floor(-1.6, 1, 1.6, -1, 0.6)
    .ramp(-1.6, 1.6, -1, -3, 0.6, 0)
    .floor(-1.6, -3, 1.6, -9)
    .zone(-1.6, -4, -0.5, -6.2, 'sand')
    .zone(0.5, -4.5, 1.6, -7.5, 'sand');
  b.wall(-1.6, 9, 1.6, 9).wall(-1.6, -9, 1.6, -9);
  b.wall(-1.6, 9, -1.6, -9, -0.2, 1.1).wall(1.6, 9, 1.6, -9, -0.2, 1.1);
  return { name: 'Collinetta', par: 2, tee: [0, 0, 7.5], cup: [0, 0, -7], pieces: b.p };
}

function h3(): HoleDef {
  const b = new B()
    .floor(-1.5, 8, 1.5, -2)
    .floor(-1.5, -2, 9, -6)
    .walls([[-1.5, 8], [1.5, 8], [1.5, -2], [9, -2], [9, -6], [-1.5, -6]])
    .zone(-1.5, 1, 1.5, -6, 'ice')
    .zone(1.5, -2, 4.5, -6, 'ice')
    .zone(5.6, -2, 6.6, -3.2, 'sand')
    .bumper(3.2, -4, 0.3);
  return { name: 'Pista di ghiaccio', par: 3, tee: [0, 0, 6.5], cup: [7.6, 0, -4], pieces: b.p };
}

function h4(): HoleDef {
  const b = new B()
    .floor(-1.2, 10, 1.2, -2)
    .walls([[-1.2, -2], [-1.2, 10], [1.2, 10], [1.2, -2]], false)
    .zone(-0.6, 6, 0.6, 4.2, 'boost', 0, [0, -1])
    .zone(-0.6, 2, 0.6, 0.2, 'boost', 0, [0, -1])
    .floor(-0.5, -2, 0.5, -7, 0, 'wood')
    .floor(-2.2, -7, 2.2, -12)
    .walls([[-0.5, -7], [-2.2, -7], [-2.2, -12], [2.2, -12], [2.2, -7], [0.5, -7]], false)
    .bumper(-1.4, -11.2, 0.3)
    .bumper(1.4, -11.2, 0.3);
  return { name: 'Turbo sul ponte', par: 3, tee: [0, 0, 8.6], cup: [0, 0, -9.6], pieces: b.p, water: true };
}

function h5(): HoleDef {
  const b = new B()
    .floor(-3, 8, 3, -8)
    .walls([[-3, 8], [3, 8], [3, -8], [-3, -8]])
    .windmill(0, 0, 1.4)
    .zone(-3, 1.6, -1.3, -1.6, 'sand')
    .zone(1.3, 1.6, 3, -1.6, 'sand')
    .bumper(-2.1, -3.2, 0.3)
    .bumper(2.1, -3.2, 0.3);
  // le pareti accanto al mulino obbligano a passare dalla galleria o dalla sabbia
  b.wall(-3, 0.8, -1.25, 0.8).wall(1.25, 0.8, 3, 0.8);
  return { name: 'Il mulino', par: 3, tee: [0, 0, 6.5], cup: [0, 0, -5.8], pieces: b.p };
}

function h6(): HoleDef {
  const b = new B()
    .floor(-1.5, 9, 1.5, 1)
    .walls([[-1.5, 1], [-1.5, 9], [1.5, 9], [1.5, 1.8]], false)
    .zone(-0.7, 4.2, 0.7, 2.2, 'boost', 0, [0, -1])
    .ramp(-1.5, 1.5, 1, -1, 0, 0.55)
    .floor(-2.5, -4, 2.5, -11)
    .walls([[-2.5, -4], [-2.5, -11], [2.5, -11], [2.5, -4]], false)
    .bumper(0, -10.2, 0.3);
  // un ponticello stretto per chi preferisce non saltare
  b.floor(2.2, 1.2, 2.7, -4.2, 0, 'wood');
  b.floor(1.5, 1.8, 2.7, 1.2);
  b.wall(1.5, 1.8, 2.7, 1.8);
  return { name: 'Salto nel vuoto', par: 3, tee: [0, 0, 7.6], cup: [0, 0, -8.4], pieces: b.p, water: true };
}

function h7(): HoleDef {
  const b = new B()
    .floor(-3, 9, 3, -9)
    .walls([[-3, 9], [3, 9], [3, -9], [-3, -9]])
    .slider(-3, -0.6, 5.2, 1.1, 2.6)
    .slider(0.6, 3, 5.2, 1.1, 2.6)
    .bumper(0, 2.4, 0.5)
    .bumper(-1.7, 0.4, 0.38)
    .bumper(1.7, 0.4, 0.38)
    .bumper(0, -1.6, 0.32)
    .spinner(0, -4.6, 1.7, 1.7)
    .zone(-3, -6, -1.8, -9, 'sand')
    .zone(1.8, -6, 3, -9, 'sand');
  return { name: 'Flipper', par: 3, tee: [0, 0, 7.6], cup: [0, 0, -7.4], pieces: b.p };
}

function h8(): HoleDef {
  const b = new B()
    .floor(-0.8, 9, 2.3, -9)
    .walls([[-0.8, 9], [2.3, 9], [2.3, -9], [-0.8, -9]])
    .wall(0.72, 9, 0.72, 0.15, 0, 0.42)
    .zone(-0.55, 5, 0.55, 2.4, 'boost', 0, [0, -1])
    .loop(0, -1);
  return { name: 'Giro della morte', par: 3, tee: [0, 0, 7.6], cup: [1.45, 0, -7], pieces: b.p };
}

function h9(): HoleDef {
  const b = new B()
    .floor(-1.5, 11, 1.5, 7, 1.5)
    .ramp(-1.5, 1.5, 7, 4, 1.5, 0)
    .floor(-2.6, 4, 2.6, -11)
    .walls([[-2.6, 4], [-2.6, -11], [2.6, -11], [2.6, 4]], false)
    .spinner(0, 1.8, 1.5, -1.9)
    .windmill(0, -3.2, 1.8)
    .zone(-0.6, -5.4, 0.6, -7, 'boost', 0, [0, -1])
    .zone(-2.6, -7.5, -1.4, -11, 'ice')
    .zone(1.4, -7.5, 2.6, -11, 'ice')
    .bumper(-0.9, -9.8, 0.26)
    .bumper(0.9, -9.8, 0.26);
  b.wall(-1.5, 11, 1.5, 11, 1.5);
  b.wall(-1.5, 11, -1.5, 7, 1.2, 0.8).wall(1.5, 11, 1.5, 7, 1.2, 0.8);
  b.wall(-1.5, 7, -1.5, 4, -0.1, 1.9).wall(1.5, 7, 1.5, 4, -0.1, 1.9);
  b.wall(-2.6, 4, -1.5, 4).wall(1.5, 4, 2.6, 4);
  b.wall(-2.6, -2.4, -1.25, -2.4).wall(1.25, -2.4, 2.6, -2.4);
  return { name: 'Gran finale', par: 4, tee: [0, 1.5, 9.5], cup: [0, 0, -8.8], pieces: b.p };
}


function h10(): HoleDef {
  const b = new B()
    .floor(-2.4, 9, 2.4, -9)
    .walls([[-2.4, 9], [2.4, 9], [2.4, -9], [-2.4, -9]])
    .zone(-2.4, 5.5, -0.9, -5.5, 'lava')
    .zone(0.9, 5.5, 2.4, -5.5, 'lava')
    .zone(-0.9, 3.2, 0.9, -3.2, 'ice')
    .flame(0, 4.1, 2.2, 0.45, 0)
    .flame(0, 0, 2.2, 0.45, 0.75)
    .flame(0, -4.1, 2.2, 0.45, 1.5)
    .bumper(-1.5, -7.2, 0.28)
    .bumper(1.5, -7.2, 0.28);
  return { name: 'Inferno', par: 3, tee: [0, 0, 7.6], cup: [0, 0, -7.3], pieces: b.p };
}

function h11(): HoleDef {
  const b = new B()
    .floor(-2, 9, 2, 0.5)
    .walls([[-2, 9], [2, 9], [2, 0.5], [-2, 0.5]])
    .bumper(-1.1, 5, 0.3)
    .bumper(1.1, 3.6, 0.3)
    .portal([0, 0, 1.6], [5.5, 0, -1.6], [0, -1], '#a855f7')
    .floor(3, -0.5, 8, -11)
    .walls([[3, -0.5], [8, -0.5], [8, -11], [3, -11]])
    .spinner(5.5, -5.4, 1.3, 1.8)
    .zone(3, -8, 4.2, -11, 'sand')
    .zone(6.8, -8, 8, -11, 'sand');
  return { name: 'Portali', par: 3, tee: [0, 0, 7.6], cup: [5.5, 0, -9], pieces: b.p, water: true };
}

function h12(): HoleDef {
  const b = new B()
    .floor(-2, 9, 2, -9)
    .walls([[-2, 9], [2, 9], [2, -9], [-2, -9]])
    .zone(-0.8, 5.2, 0.8, 3.4, 'boost', 0, [0, -1])
    .zone(-1, 2.6, 1, 1.2, 'jump', 0, undefined, 7.5)
    .wall(-2, -0.6, 2, -0.6, 0, 1.0)
    .wall(-2, -3.4, -0.7, -3.4, 0, 0.42)
    .wall(0.7, -3.4, 2, -3.4, 0, 0.42)
    .zone(-2, -0.7, 2, -3.3, 'sand');
  return { name: 'Trampolino', par: 2, tee: [0, 0, 7.6], cup: [0, 0, -6.5], pieces: b.p };
}

function h13(): HoleDef {
  const b = new B()
    .floor(-3, 9, 3, -9)
    .walls([[-3, 9], [3, 9], [3, -9], [-3, -9]])
    .zone(-3, 5, 3, 3, 'conveyor', 0, [1, 0], 3.5)
    .zone(-3, 0.5, 3, -1.5, 'conveyor', 0, [-1, 0], 3.5)
    .zone(-3, -3, 3, -5.5, 'wind', 0, [1, 0], 9)
    .bumper(-2, 1.8, 0.3)
    .bumper(2, -2.2, 0.3)
    .zone(1.6, -6, 3, -9, 'sand');
  return { name: 'Nastri e vento', par: 3, tee: [0, 0, 7.6], cup: [-1.2, 0, -7.4], pieces: b.p };
}

export const HOLES: (() => HoleDef)[] = [h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11, h12, h13];

// ------------------------------------------------------------------ specchio

const mv = ([x, y, z]: V3): V3 => [-x, y, z];
function mirrorAnim(a?: Anim): Anim | undefined {
  if (!a) return a;
  if (a.kind === 'slide') return { ...a, dir: [-a.dir[0], a.dir[1], a.dir[2]] };
  // riflettere x inverte il verso delle rotazioni attorno a y e z
  return { ...a, pivot: mv(a.pivot), speed: a.axis[0] ? a.speed : -a.speed };
}

/** Specchia una buca da sinistra a destra (per variare il percorso col seme). */
export function mirror(def: HoleDef): HoleDef {
  return {
    ...def,
    tee: mv(def.tee),
    cup: mv(def.cup),
    pieces: def.pieces.map((p): Piece => {
      switch (p.type) {
        case 'box': return { ...p, pos: mv(p.pos), rot: p.rot ? [p.rot[0], -p.rot[1], -p.rot[2]] : undefined, anim: mirrorAnim(p.anim) };
        case 'cyl': return { ...p, pos: mv(p.pos), anim: mirrorAnim(p.anim) };
        case 'deco': return { ...p, pos: mv(p.pos), anim: mirrorAnim(p.anim) };
        case 'zone': return { ...p, x1: -p.x2, x2: -p.x1, dir: p.dir ? [-p.dir[0], p.dir[1]] : undefined };
        case 'flame': return { ...p, pos: mv(p.pos) };
        case 'portal': return { ...p, a: mv(p.a), b: mv(p.b), out: [-p.out[0], p.out[1]] };
      }
    }),
  };
}
