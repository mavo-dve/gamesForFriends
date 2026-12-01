/**
 * Contratto che ogni gioco deve rispettare.
 * Menu, account, stanze e fine partita sono gestiti dall'hub:
 * il gioco si occupa solo di "giocare" e di restituire un punteggio.
 */

export type Settings = Record<string, number | string | boolean>;

export interface SettingField {
  key: string;
  label: string;
  type: 'choice';
  options: { value: number | string; label: string }[];
}

export interface PlayerInfo {
  uid: string;
  name: string;
  color: string;
}

/** Come conta la partita nelle classifiche mensili. */
export interface LbInfo {
  /** Classifica separata per variante, es. "9 buche" o "Lungolago · 3 giri". */
  variant: string;
  /** 'best' = conta il miglior punteggio; 'wins' = contano le vittorie. */
  kind: 'best' | 'wins';
  better?: 'lower' | 'higher';
  unit?: 'ms' | 'time' | 'colpi' | 'tiri' | 'punti';
  win?: boolean;
}

export interface GameResult {
  /** Il numero con cui si fa la classifica (vedi GameModule.better). */
  score: number;
  /** Testo breve mostrato in classifica, es. "312 ms" o "24 colpi". */
  label: string;
  /** Se presente, la partita entra nelle classifiche mensili. */
  lb?: LbInfo;
}

/**
 * Stato condiviso da tutti i giocatori della stanza (solo per i giochi in tempo reale).
 * I percorsi sono relativi al round corrente, es. "kills/abc" o "meeting".
 */
export interface SharedChannel {
  /** Ricevi tutto lo stato condiviso del round a ogni modifica. */
  on(cb: (data: Record<string, any>) => void): () => void;
  set(path: string, value: unknown): Promise<void>;
  push(path: string, value: unknown): Promise<void>;
  /** Scrive solo se il nodo è ancora vuoto; true se l'ho scritto io (il primo vince). */
  claim(path: string, value: unknown): Promise<boolean>;
  /** Transazione: fn riceve il valore attuale e restituisce il nuovo (undefined = lascia stare). */
  update<T>(path: string, fn: (cur: T | null) => T | undefined): Promise<boolean>;
}

export interface GameContext {
  container: HTMLElement;
  settings: Settings;
  mode: 'solo' | 'room';
  me: PlayerInfo;
  /** Tutti i giocatori della partita (in solo: solo io). */
  players: PlayerInfo[];
  /** Seme condiviso: stesso valore per tutti i giocatori della stanza → stesse condizioni. */
  seed: number;
  /** Invia lo stato "live" del mio giocatore agli altri (throttling a carico del gioco). */
  publish(state: unknown): void;
  /** Ricevi lo stato live degli altri giocatori. Restituisce la funzione per smettere. */
  onPeers(cb: (states: Record<string, unknown>) => void): () => void;
  /** Stato condiviso: presente solo in stanza. */
  shared?: SharedChannel;
  /** Ora del server Firebase (ms), uguale per tutti i giocatori. */
  serverNow(): number;
  /** Chiamare una sola volta, quando ho finito la mia partita. */
  finish(result: GameResult): void;
}

export interface GameInstance {
  /** Pulisce listener, timer, animazioni. */
  destroy(): void;
}

export interface GameModule {
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  /** 'lower' = vince il punteggio più basso (golf, riflessi), 'higher' = il più alto. */
  better: 'lower' | 'higher';
  maxPlayers: number;
  /** Giocatori minimi per far partire la stanza (default 1). */
  minPlayers?: number;
  /** Si gioca solo in stanza (niente "Gioca da solo"). */
  roomOnly?: boolean;
  /** true finché il gioco non è pronto: compare nel menu come "in arrivo". */
  comingSoon?: boolean;
  settingsFields: SettingField[];
  defaultSettings: Settings;
  /** Riassunto testuale delle impostazioni, es. "5 round". */
  describeSettings(s: Settings): string;
  start(ctx: GameContext): GameInstance;
}
