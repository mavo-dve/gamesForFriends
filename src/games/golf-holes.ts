/**
 * Le buche del minigolf. Il campo "logico" è 600 × 1000 (verticale):
 * in orizzontale il gioco lo ruota, quindi le buche vanno disegnate in verticale
 * con la partenza in basso e la buca in alto (più o meno).
 *
 * Coordinate: x verso destra, y verso il basso. Rettangoli = [x, y, larghezza, altezza].
 */

export type Pt = [number, number];
export type Rect = [number, number, number, number];

export interface HoleDef {
  name: string;
  par: number;
  /** Perimetro del campo (le sponde). */
  shape: Pt[];
  tee: Pt;
  cup: Pt;
  /** Blocchi di legno fissi. */
  blocks?: Rect[];
  /** Funghi rimbalzanti: [x, y, raggio]. */
  bumpers?: [number, number, number][];
  sand?: Rect[];
  water?: Rect[];
  /** Blocchi che scorrono avanti e indietro: si spostano di ±dx/±dy in `period` secondi. */
  movers?: { rect: Rect; dx: number; dy: number; period: number }[];
  /** Barre che girano attorno al centro: len = metà lunghezza, speed in rad/s. */
  spinners?: { x: number; y: number; len: number; speed: number }[];
}

export const W = 600;
export const H = 1000;

const box = (x1: number, y1: number, x2: number, y2: number): Pt[] => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

export const HOLES: HoleDef[] = [
  {
    name: 'Rettilineo', par: 2,
    shape: box(110, 80, 490, 920),
    tee: [300, 830], cup: [300, 190],
    bumpers: [[300, 520, 22]],
  },
  {
    name: 'Funghi', par: 2,
    shape: box(60, 60, 540, 940),
    tee: [300, 850], cup: [300, 160],
    bumpers: [[300, 470, 38], [170, 350, 26], [430, 350, 26], [210, 620, 20], [390, 620, 20]],
  },
  {
    name: 'Curva a L', par: 3,
    shape: [[60, 60], [540, 60], [540, 360], [300, 360], [300, 940], [60, 940]],
    tee: [180, 850], cup: [450, 200],
    sand: [[60, 60, 150, 140]],
    bumpers: [[180, 520, 24]],
  },
  {
    name: 'Laghetto', par: 3,
    shape: box(60, 60, 540, 940),
    tee: [300, 860], cup: [190, 180],
    water: [[60, 420, 330, 160]],
    sand: [[400, 160, 140, 130]],
  },
  {
    name: 'Zig-zag', par: 3,
    shape: box(60, 60, 540, 940),
    tee: [150, 860], cup: [150, 170],
    blocks: [[60, 320, 330, 26], [210, 620, 330, 26]],
    sand: [[400, 440, 140, 110]],
  },
  {
    name: 'Il mulino', par: 3,
    shape: box(100, 60, 500, 940),
    tee: [300, 860], cup: [300, 150],
    spinners: [{ x: 300, y: 500, len: 165, speed: 1.6 }],
    blocks: [[100, 280, 90, 26], [410, 280, 90, 26]],
  },
  {
    name: 'Porta scorrevole', par: 3,
    shape: box(60, 60, 540, 940),
    tee: [300, 860], cup: [300, 170],
    blocks: [[60, 470, 190, 26], [350, 470, 190, 26]],
    movers: [{ rect: [250, 470, 100, 26], dx: 150, dy: 0, period: 3.2 }],
    sand: [[60, 60, 120, 190]],
  },
  {
    name: 'Isola', par: 3,
    shape: box(60, 60, 540, 940),
    tee: [300, 860], cup: [300, 270],
    water: [[140, 140, 320, 60], [140, 200, 60, 200], [400, 200, 60, 200], [200, 340, 60, 60], [340, 340, 60, 60]],
    bumpers: [[200, 620, 24], [400, 620, 24]],
  },
  {
    name: 'Gran finale', par: 4,
    shape: [[60, 60], [540, 60], [540, 940], [380, 940], [380, 300], [220, 300], [220, 940], [60, 940]],
    tee: [460, 860], cup: [140, 840],
    spinners: [{ x: 300, y: 180, len: 105, speed: 2.2 }],
    sand: [[60, 560, 160, 90]],
    bumpers: [[460, 520, 22]],
  },
];

/** Specchia la buca da sinistra a destra (per variare il percorso col seme). */
export function mirror(def: HoleDef): HoleDef {
  const mx = (x: number) => W - x;
  const mr = ([x, y, w, h]: Rect): Rect => [W - x - w, y, w, h];
  return {
    ...def,
    shape: def.shape.map(([x, y]) => [mx(x), y]),
    tee: [mx(def.tee[0]), def.tee[1]],
    cup: [mx(def.cup[0]), def.cup[1]],
    blocks: def.blocks?.map(mr),
    bumpers: def.bumpers?.map(([x, y, r]) => [mx(x), y, r]),
    sand: def.sand?.map(mr),
    water: def.water?.map(mr),
    movers: def.movers?.map((m) => ({ ...m, rect: mr(m.rect), dx: -m.dx })),
    spinners: def.spinners?.map((s) => ({ ...s, x: mx(s.x), speed: -s.speed })),
  };
}
