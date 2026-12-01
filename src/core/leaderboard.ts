import { ref, get, runTransaction } from 'firebase/database';
import { db, serverNow } from '../firebase';
import type { LbInfo, GameResult } from '../games/types';

/**
 * Classifiche: per ogni gioco e "variante" (es. "9 buche", "Lungolago · 3 giri")
 * si salva per ogni giocatore il record o le vittorie, nel mese e di sempre.
 *   lb/{periodo}/{gioco}/{variante}/{uid} = { name, kind, unit, better, best?, wins, played, at }
 * periodo = "2026-12" oppure "sempre".
 */

export interface LbEntry {
  name: string;
  kind: 'best' | 'wins';
  unit?: LbInfo['unit'];
  better: 'lower' | 'higher';
  best?: number;
  wins: number;
  played: number;
  at: number;
}
export type LbPeriod = Record<string, Record<string, Record<string, LbEntry>>>; // gioco → variante → uid → voce

/** Mese corrente (ora italiana), es. "2026-12". */
export function monthKey(d = new Date(serverNow()), shift = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit' }).formatToParts(d);
  let y = Number(parts.find((p) => p.type === 'year')!.value);
  let m = Number(parts.find((p) => p.type === 'month')!.value) + shift;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const monthName = (key: string) => { const [y, m] = key.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };

/** Le chiavi di Firebase non possono contenere . $ # [ ] / */
const safeKey = (s: string) => s.replace(/[.$#[\]/]/g, '·').slice(0, 60);

/** Salva il risultato di una partita. Restituisce true se è un nuovo record personale del mese. */
export async function recordResult(uid: string, name: string, gameId: string, r: GameResult): Promise<boolean> {
  const lb = r.lb;
  if (!lb) return false;
  const better = lb.better ?? 'lower';
  let improved = false;
  for (const period of [monthKey(), 'sempre']) {
    const path = `lb/${period}/${gameId}/${safeKey(lb.variant)}/${uid}`;
    await runTransaction(ref(db, path), (cur: LbEntry | null) => {
      const next: LbEntry = cur ? { ...cur } : { name, kind: lb.kind, better, wins: 0, played: 0, at: 0 };
      next.name = name; next.kind = lb.kind; next.better = better;
      if (lb.unit) next.unit = lb.unit; // Firebase rifiuta i campi undefined
      next.played = (next.played ?? 0) + 1;
      next.at = serverNow();
      if (lb.kind === 'wins') { if (lb.win) next.wins = (next.wins ?? 0) + 1; }
      else {
        const prev = next.best;
        const isBetter = prev === undefined || (better === 'lower' ? r.score < prev : r.score > prev);
        if (isBetter) { next.best = r.score; if (period !== 'sempre' && prev !== undefined) improved = true; }
      }
      return next;
    }, { applyLocally: false }).catch((e) => console.warn('Classifica non salvata', e));
  }
  return improved;
}

export async function loadPeriod(period: string): Promise<LbPeriod> {
  const snap = await get(ref(db, `lb/${period}`));
  return (snap.val() ?? {}) as LbPeriod;
}

export interface Row { uid: string; e: LbEntry }
/** Classifica di una variante: record migliori, oppure più vittorie (a parità, meno partite giocate). */
export function rankVariant(v: Record<string, LbEntry>): Row[] {
  const rows = Object.entries(v).map(([uid, e]) => ({ uid, e }));
  return rows
    .filter((r) => r.e.kind === 'wins' || r.e.best !== undefined)
    .sort((a, b) => {
      if (a.e.kind === 'wins') return b.e.wins - a.e.wins || a.e.played - b.e.played;
      return a.e.better === 'lower' ? (a.e.best ?? 0) - (b.e.best ?? 0) : (b.e.best ?? 0) - (a.e.best ?? 0);
    });
}

/** Valore leggibile di una voce. */
export function formatEntry(e: LbEntry) {
  if (e.kind === 'wins') return `${e.wins} ${e.wins === 1 ? 'vittoria' : 'vittorie'} su ${e.played}`;
  const v = e.best ?? 0;
  switch (e.unit) {
    case 'ms': return `${v} ms`;
    case 'time': { const s = v / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`; }
    case 'colpi': return `${v} colpi`;
    case 'tiri': return `${v} tiri`;
    default: return `${v} punti`;
  }
}

/**
 * Campione del mese: in ogni classifica (gioco + variante) il 1° prende 10 punti, il 2° 7, il 3° 5,
 * il 4° 3, il 5° 2, gli altri 1 (purché abbiano almeno una vittoria o un record).
 */
const PTS = [10, 7, 5, 3, 2];
export function champions(period: LbPeriod) {
  const tot = new Map<string, { name: string; pts: number; firsts: number }>();
  for (const variants of Object.values(period)) for (const v of Object.values(variants)) {
    rankVariant(v).forEach((r, i) => {
      if (r.e.kind === 'wins' && r.e.wins === 0) return;
      const cur = tot.get(r.uid) ?? { name: r.e.name, pts: 0, firsts: 0 };
      cur.pts += PTS[i] ?? 1;
      if (i === 0) cur.firsts++;
      cur.name = r.e.name;
      tot.set(r.uid, cur);
    });
  }
  return [...tot.entries()].map(([uid, v]) => ({ uid, ...v })).sort((a, b) => b.pts - a.pts || b.firsts - a.firsts);
}
