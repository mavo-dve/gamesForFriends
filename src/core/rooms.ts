import {
  ref, get, set, update, remove, push, onValue, onDisconnect, runTransaction, type Unsubscribe,
} from 'firebase/database';
import { db, serverNow } from '../firebase';
import type { Me } from './auth';
import type { GameResult, Settings, SharedChannel } from '../games/types';
import { newSeed } from './random';

/**
 * Stanze multiplayer su Firebase Realtime Database.
 *
 * Non c'è un server: ogni client fa un po' di "manutenzione" della stanza
 * (cambio host, fine round, scadenza dei 15s) usando transazioni, così
 * anche se uno sparisce la stanza va avanti.
 */

export const CHOICE_SECONDS = 15;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // niente 0/O/1/I

export type RoomStatus = 'lobby' | 'playing' | 'ended' | 'closed';

export interface RoomState {
  hostUid: string;
  status: RoomStatus;
  round: number;
  seed: number;
  settings: Settings;
  maxPlayers: number;
  updatedAt: number;
  startedAt?: number;
  choiceDeadline?: number;
}

export interface RoomPlayer {
  uid: string;
  name: string;
  joinedAt: number;
  online: boolean;
}

export interface StoredResult extends GameResult { at: number }

export interface RoomView {
  code: string;
  gameId: string;
  state: RoomState;
  players: RoomPlayer[]; // ordinati per ingresso
  results: Record<string, StoredResult>; // risultati del round corrente
}

const roomRef = (code: string, path = '') => ref(db, `rooms/${code}${path ? '/' + path : ''}`);

function randomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export function normalizeCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export async function createRoom(me: Me, gameId: string, settings: Settings, maxPlayers: number): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomCode();
    const now = serverNow();
    const res = await runTransaction(roomRef(code), (cur) => {
      if (cur !== null) return; // codice già usato: annulla e riprova
      return {
        gameId,
        createdAt: now,
        state: { hostUid: me.uid, status: 'lobby', round: 0, seed: newSeed(), settings, maxPlayers, updatedAt: now },
        players: { [me.uid]: { name: me.name, joinedAt: now, online: true } },
      };
    }, { applyLocally: false });
    if (res.committed) return code;
  }
  throw new Error('Non riesco a creare la stanza, riprova.');
}

export async function joinRoom(me: Me, code: string): Promise<string> {
  const snap = await get(roomRef(code));
  if (!snap.exists()) throw new Error('Stanza inesistente. Controlla il codice.');
  const room = snap.val();
  if (room.state?.status === 'closed') throw new Error('Questa stanza è stata chiusa.');
  const players = room.players ?? {};
  if (!players[me.uid] && Object.keys(players).length >= (room.state?.maxPlayers ?? 8)) {
    throw new Error('La stanza è piena.');
  }
  const prev = players[me.uid];
  await set(roomRef(code, `players/${me.uid}`), {
    name: me.name,
    joinedAt: prev?.joinedAt ?? serverNow(),
    online: true,
  });
  return room.gameId as string;
}

export async function leaveRoom(me: Me, view: RoomView | null, code: string) {
  const myRef = roomRef(code, `players/${me.uid}`);
  await onDisconnect(myRef).cancel().catch(() => {});
  await onDisconnect(roomRef(code, `players/${me.uid}/online`)).cancel().catch(() => {});
  if (!view || view.state.status === 'closed') {
    // stanza chiusa: chi esce per primo la cancella per tutti
    await remove(roomRef(code)).catch(() => {});
    if (!view) await remove(myRef).catch(() => {});
    return;
  }
  if (view && view.state.hostUid === me.uid) {
    const others = view.players.filter((p) => p.uid !== me.uid);
    const next = others.find((p) => p.online) ?? others[0];
    if (!next) {
      // ultimo a uscire: cancello la stanza
      await remove(roomRef(code)).catch(() => {});
      return;
    }
    await update(roomRef(code, 'state'), { hostUid: next.uid, updatedAt: serverNow() }).catch(() => {});
  }
  await remove(myRef).catch(() => {});
}

// ---------- azioni dell'host ----------

const patchState = (code: string, patch: Partial<RoomState>) =>
  update(roomRef(code, 'state'), { ...patch, updatedAt: serverNow() });

export const updateSettings = (code: string, settings: Settings, maxPlayers: number) =>
  patchState(code, { settings, maxPlayers });

export async function startRound(code: string) {
  await runTransaction(roomRef(code, 'state'), (s: RoomState | null) => {
    if (!s || s.status === 'playing' || s.status === 'closed') return;
    const now = serverNow();
    return { ...s, status: 'playing', round: s.round + 1, seed: newSeed(), startedAt: now, choiceDeadline: null, updatedAt: now };
  }, { applyLocally: false });
}

export const backToLobby = (code: string) => patchState(code, { status: 'lobby', choiceDeadline: null as any });
export const closeRoom = (code: string) => patchState(code, { status: 'closed' });

// ---------- dati di gioco ----------

export const publishLive = (code: string, round: number, uid: string, state: unknown) =>
  set(roomRef(code, `live/${round}/${uid}`), state ?? null);

export function watchLive(code: string, round: number, cb: (s: Record<string, unknown>) => void): Unsubscribe {
  return onValue(roomRef(code, `live/${round}`), (snap) => cb(snap.val() ?? {}));
}

export const submitResult = (code: string, round: number, uid: string, r: GameResult) =>
  set(roomRef(code, `results/${round}/${uid}`), { score: r.score, label: r.label, at: serverNow() });

/** Stato condiviso del round (giochi in tempo reale): rooms/{code}/shared/{round}/… */
export function sharedChannel(code: string, round: number): SharedChannel {
  const base = `shared/${round}`;
  const r = (path: string) => roomRef(code, path ? `${base}/${path}` : base);
  return {
    on: (cb) => onValue(r(''), (snap) => cb(snap.val() ?? {})),
    set: (path, value) => set(r(path), value ?? null),
    push: async (path, value) => { await push(r(path), value); },
    claim: async (path, value) => {
      const res = await runTransaction(r(path), (cur) => (cur === null ? value : undefined), { applyLocally: false });
      return res.committed;
    },
    update: async (path, fn) => {
      const res = await runTransaction(r(path), (cur) => fn(cur), { applyLocally: false });
      return res.committed;
    },
  };
}

/** Chi partecipa al round: era nella stanza quando è partito. */
export function participants(view: RoomView) {
  const start = view.state.startedAt ?? 0;
  return view.players.filter((p) => p.joinedAt <= start);
}

export function ranking(view: RoomView, better: 'lower' | 'higher') {
  const rows = participants(view).map((p) => ({ player: p, result: view.results[p.uid] as StoredResult | undefined }));
  return rows.sort((a, b) => {
    if (!a.result && !b.result) return 0;
    if (!a.result) return 1;
    if (!b.result) return -1;
    return better === 'lower' ? a.result.score - b.result.score : b.result.score - a.result.score;
  });
}

// ---------- osservazione + manutenzione automatica ----------

/**
 * Segue la stanza, gestisce la presenza (online/offline) e la manutenzione:
 * - se l'host è offline, il primo giocatore online diventa host
 * - quando tutti i partecipanti online hanno finito → fine round + timer 15s
 * - scaduti i 15s senza scelta → stanza chiusa
 */
export function watchRoom(me: Me, code: string, gameId: string, cb: (v: RoomView | null) => void): () => void {
  let state: RoomState | null = null;
  let players: RoomPlayer[] | null = null;
  let results: Record<string, StoredResult> = {};
  let resultsRound = -1;
  let unsubResults: Unsubscribe | null = null;
  let deadlineTimer = 0;
  let stopped = false;

  const myOnline = roomRef(code, `players/${me.uid}/online`);

  // Le transazioni di manutenzione NON vengono applicate in locale: se una fallisce o viene
  // annullata, Firebase altrimenti mostra per un attimo uno stato vecchio (bug visto nei test).
  const inflight = new Set<string>();
  const fix = (key: string, fn: (cur: RoomState) => RoomState | undefined) => {
    if (inflight.has(key)) return;
    inflight.add(key);
    runTransaction(roomRef(code, 'state'), (cur: RoomState | null) => (cur ? fn(cur) : undefined), { applyLocally: false })
      .catch(() => {})
      .finally(() => inflight.delete(key));
  };

  const emit = () => {
    if (stopped || !state || !players) return;
    const view: RoomView = { code, gameId, state, players, results };
    housekeeping(view);
    cb(view);
  };

  function housekeeping(view: RoomView) {
    const { state: s } = view;
    const mine = view.players.find((p) => p.uid === me.uid);
    if (!mine) return; // non sono (più) nella stanza

    // 1) cambio host
    const host = view.players.find((p) => p.uid === s.hostUid);
    const firstOnline = view.players.find((p) => p.online);
    if ((!host || !host.online) && firstOnline?.uid === me.uid && s.status !== 'closed') {
      fix('host', (cur) => {
        if (cur.hostUid === me.uid) return;
        return { ...cur, hostUid: me.uid, updatedAt: serverNow() };
      });
    }

    // 2) fine round
    if (s.status === 'playing') {
      const active = participants(view).filter((p) => p.online);
      const allDone = active.length > 0 && active.every((p) => view.results[p.uid]);
      if (allDone) {
        const round = s.round;
        fix('end-' + round, (cur) => {
          if (cur.status !== 'playing' || cur.round !== round) return;
          const now = serverNow();
          return { ...cur, status: 'ended', choiceDeadline: now + CHOICE_SECONDS * 1000, updatedAt: now };
        });
      }
    }

    // 3) scadenza scelta dell'host
    clearTimeout(deadlineTimer);
    if (s.status === 'ended' && s.choiceDeadline) {
      const wait = Math.max(0, s.choiceDeadline - serverNow()) + 300;
      const round = s.round;
      deadlineTimer = window.setTimeout(() => {
        fix('timeout-' + round, (cur) => {
          if (cur.status !== 'ended' || cur.round !== round) return;
          if (serverNow() < (cur.choiceDeadline ?? 0)) return;
          return { ...cur, status: 'closed', updatedAt: serverNow() };
        });
      }, wait);
    }

    // 4) se risulto offline ma sono qui, mi rimetto online
    if (!mine.online && connected) update(roomRef(code, `players/${me.uid}`), { online: true }).catch(() => {});
  }

  // presenza: quando cade la connessione Firebase mi segna offline da solo
  let connected = false;
  const unsubConn = onValue(ref(db, '.info/connected'), (snap) => {
    connected = !!snap.val();
    if (!connected || stopped) return;
    onDisconnect(myOnline).set(false).then(() => {
      if (players?.some((p) => p.uid === me.uid)) update(roomRef(code, `players/${me.uid}`), { online: true });
    }).catch(() => {});
  });

  const unsubState = onValue(roomRef(code, 'state'), (snap) => {
    if (!snap.exists()) { cb(null); return; }
    state = snap.val() as RoomState;
    if (state.round !== resultsRound) {
      resultsRound = state.round;
      unsubResults?.();
      results = {};
      unsubResults = onValue(roomRef(code, `results/${resultsRound}`), (rs) => {
        results = rs.val() ?? {};
        emit();
      });
    }
    emit();
  }, () => cb(null));

  const unsubPlayers = onValue(roomRef(code, 'players'), (snap) => {
    const raw = (snap.val() ?? {}) as Record<string, Omit<RoomPlayer, 'uid'>>;
    players = Object.entries(raw)
      .map(([uid, p]) => ({ uid, ...p }))
      .sort((a, b) => a.joinedAt - b.joinedAt);
    emit();
  });

  return () => {
    stopped = true;
    clearTimeout(deadlineTimer);
    unsubConn();
    unsubState();
    unsubPlayers();
    unsubResults?.();
  };
}
