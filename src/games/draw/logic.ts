/**
 * Disegna e indovina — regole condivise (browser e giocatori finti).
 * La parola non viene mai scritta in chiaro finché il turno non finisce:
 * nel database c'è solo un'impronta (hash) per controllare i tentativi.
 */

export const CHOOSE_MS = 12000;
export const SKIP_MS = 22000;
export const REVEAL_MS = 6000;
export const CANVAS_W = 1000;
export const CANVAS_H = 750;

export const WORDS: string[] = [
  // animali
  'gatto', 'cane', 'cavallo', 'mucca', 'maiale', 'pecora', 'gallina', 'pulcino', 'anatra', 'coniglio', 'topo', 'elefante', 'giraffa', 'leone', 'tigre',
  'zebra', 'scimmia', 'orso', 'panda', 'pinguino', 'delfino', 'balena', 'squalo', 'polpo', 'medusa', 'granchio', 'tartaruga', 'serpente', 'coccodrillo',
  'rana', 'farfalla', 'ape', 'formica', 'ragno', 'lumaca', 'chiocciola', 'gufo', 'aquila', 'pappagallo', 'fenicottero', 'canguro', 'koala', 'riccio',
  'volpe', 'lupo', 'cervo', 'cammello', 'dinosauro', 'drago', 'unicorno', 'pesce', 'cigno', 'pavone', 'zanzara', 'scoiattolo', 'pipistrello',
  // cibo
  'pizza', 'pasta', 'spaghetti', 'gelato', 'torta', 'panino', 'mela', 'banana', 'fragola', 'anguria', 'ananas', 'uva', 'limone', 'arancia', 'pera',
  'ciliegia', 'carota', 'pomodoro', 'patata', 'cipolla', 'fungo', 'formaggio', 'uovo', 'pane', 'cornetto', 'biscotto', 'caramella', 'cioccolato',
  'hamburger', 'patatine', 'popcorn', 'ciambella', 'sushi', 'lasagne', 'caffè', 'latte', 'tè', 'bibita', 'insalata', 'peperoncino', 'mais', 'cocco',
  // casa e oggetti
  'casa', 'porta', 'finestra', 'letto', 'divano', 'sedia', 'tavolo', 'lampada', 'specchio', 'orologio', 'sveglia', 'telefono', 'televisore', 'computer',
  'tastiera', 'chiave', 'lucchetto', 'ombrello', 'occhiali', 'cappello', 'scarpa', 'calzino', 'maglietta', 'pantaloni', 'guanto', 'sciarpa', 'borsa',
  'zaino', 'valigia', 'libro', 'matita', 'penna', 'forbici', 'righello', 'colla', 'pennello', 'martello', 'cacciavite', 'chiodo', 'scala', 'secchio',
  'scopa', 'candela', 'fiammifero', 'regalo', 'palloncino', 'bandiera', 'corona', 'anello', 'collana', 'spazzolino', 'dentifricio', 'sapone', 'asciugamano',
  'frigorifero', 'forno', 'pentola', 'padella', 'forchetta', 'cucchiaio', 'coltello', 'piatto', 'bicchiere', 'bottiglia', 'tazza', 'teiera',
  'chitarra', 'pianoforte', 'tamburo', 'tromba', 'violino', 'microfono', 'cuffie', 'macchina fotografica', 'telecomando', 'batteria', 'lampadina',
  // luoghi e natura
  'sole', 'luna', 'stella', 'nuvola', 'pioggia', 'neve', 'fulmine', 'arcobaleno', 'vulcano', 'montagna', 'isola', 'spiaggia', 'mare', 'fiume', 'lago',
  'cascata', 'deserto', 'foresta', 'albero', 'fiore', 'rosa', 'girasole', 'cactus', 'foglia', 'erba', 'pianeta', 'cometa', 'tornado', 'onda',
  'castello', 'piramide', 'chiesa', 'ponte', 'faro', 'grattacielo', 'ospedale', 'scuola', 'stadio', 'piscina', 'parco', 'zoo', 'circo', 'igloo', 'tenda',
  // mezzi e sport
  'macchina', 'bicicletta', 'moto', 'autobus', 'treno', 'aereo', 'elicottero', 'nave', 'barca', 'sottomarino', 'razzo', 'trattore', 'camion',
  'monopattino', 'skateboard', 'semaforo', 'calcio', 'pallone', 'tennis', 'basket', 'nuoto', 'sci', 'bowling', 'golf', 'pesca', 'boxe', 'surf',
  // persone e fantasia
  're', 'regina', 'principessa', 'pirata', 'astronauta', 'cuoco', 'pompiere', 'poliziotto', 'dottore', 'mago', 'strega', 'fantasma', 'vampiro',
  'robot', 'alieno', 'sirena', 'clown', 'ninja', 'cowboy', 'supereroe', 'babbo natale', 'pupazzo di neve', 'zombie', 'scheletro', 'mummia',
  // azioni e altro
  'ballare', 'dormire', 'correre', 'nuotare', 'cucinare', 'leggere', 'cantare', 'saltare', 'piangere', 'ridere', 'volare', 'starnutire',
  'cuore', 'occhio', 'naso', 'bocca', 'orecchio', 'mano', 'piede', 'dente', 'cervello', 'muscoli', 'barba', 'baffi', 'compleanno', 'natale',
  'halloween', 'tesoro', 'mappa', 'bussola', 'calamita', 'tesoro nascosto', 'spada', 'scudo', 'arco', 'freccia', 'trappola', 'bomba', 'impronta',
];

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

/** minuscole, senza accenti, solo lettere e spazi singoli */
export function normalize(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Impronta della parola: due FNV-1a a 32 bit con il "sale" del turno. */
export function wordHash(word: string, salt: string) {
  const s = `${salt}:${normalize(word)}`;
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Schema della parola: "_" per le lettere, spazi tra le parole. */
export const maskOf = (word: string) => normalize(word).replace(/[a-z]/g, '_');

/** Tre parole da proporre a chi disegna nel turno n (mai ripetute nella partita). */
export function choicesFor(seed: number, n: number): string[] {
  const rand = mulberry32(seed ^ 0xd2a3);
  const pool = [...WORDS];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(n * 3, n * 3 + 3);
}

export interface Turn {
  drawer: string;
  hash?: string;
  mask?: string;
  start: number;
  dur: number; // secondi
  hints?: Record<string, string>; // posizione → lettera
  word?: string; // svelata a fine turno
  skipped?: boolean;
}
export interface Shared {
  startAt?: number;
  order?: string[];
  turns?: Record<string, Turn>;
  correct?: Record<string, Record<string, number>>;
  strokes?: Record<string, Record<string, Stroke>>;
  chat?: Record<string, Record<string, { u: string; t: string; at: number }>>;
}
export interface Stroke { s: string; c: string; w: number; p: number[]; k?: 'clear' }

export const salt = (seed: number, n: number) => `${seed}-${n}`;

/** Fine del turno: a tempo scaduto, o 2,5 s dopo che tutti hanno indovinato. */
export function turnEnd(t: Turn, correct: Record<string, number> | undefined, players: string[]) {
  if (t.skipped) return t.start;
  const guessers = players.filter((u) => u !== t.drawer);
  const c = correct ?? {};
  const timeUp = t.start + t.dur * 1000;
  if (guessers.length && guessers.every((u) => c[u])) return Math.min(timeUp, Math.max(...guessers.map((u) => c[u])) + 2500);
  return timeUp;
}

/** Punti del turno: chi indovina prima prende di più; chi disegna guadagna per ogni persona che indovina. */
export function turnPoints(t: Turn, correct: Record<string, number> | undefined, players: string[]) {
  const pts: Record<string, number> = {};
  if (t.skipped) return pts;
  const c = correct ?? {};
  const order = Object.entries(c).filter(([u]) => u !== t.drawer && players.includes(u)).sort((a, b) => a[1] - b[1]);
  order.forEach(([u, at], k) => {
    const frac = Math.max(0, Math.min(1, (at - t.start) / (t.dur * 1000)));
    pts[u] = Math.round(100 + 380 * (1 - frac) + Math.max(0, 60 - k * 20));
  });
  const guessers = players.filter((u) => u !== t.drawer).length;
  if (order.length) pts[t.drawer] = Math.round(60 * order.length + (order.length === guessers ? 80 : 0));
  return pts;
}

export interface Phase {
  kind: 'waiting' | 'choosing' | 'drawing' | 'reveal' | 'final';
  n: number; // turno corrente
  drawer: string;
  phaseStart: number;
  phaseEnd: number;
}

/** In che fase siamo al tempo t (calcolata da tutti allo stesso modo). */
export function phaseAt(sh: Shared, players: string[], rounds: number, t: number): Phase {
  const order = sh.order ?? [];
  const total = rounds * Math.max(1, order.length);
  if (!sh.startAt || !order.length || t < sh.startAt) return { kind: 'waiting', n: 0, drawer: order[0] ?? '', phaseStart: 0, phaseEnd: sh.startAt ?? 0 };
  let choosingStart = sh.startAt;
  for (let n = 0; n < total; n++) {
    const drawer = order[n % order.length];
    const turn = sh.turns?.[n];
    if (!turn) return { kind: 'choosing', n, drawer, phaseStart: choosingStart, phaseEnd: choosingStart + CHOOSE_MS };
    const end = turnEnd(turn, sh.correct?.[n], players);
    if (t < end) return { kind: 'drawing', n, drawer, phaseStart: turn.start, phaseEnd: end };
    if (t < end + REVEAL_MS) return { kind: 'reveal', n, drawer, phaseStart: end, phaseEnd: end + REVEAL_MS };
    choosingStart = end + REVEAL_MS;
  }
  return { kind: 'final', n: total, drawer: '', phaseStart: choosingStart, phaseEnd: Infinity };
}

export function totals(sh: Shared, players: string[]) {
  const tot: Record<string, number> = Object.fromEntries(players.map((u) => [u, 0]));
  for (const [n, t] of Object.entries(sh.turns ?? {})) {
    for (const [u, p] of Object.entries(turnPoints(t, sh.correct?.[n], players))) tot[u] = (tot[u] ?? 0) + p;
  }
  return tot;
}
