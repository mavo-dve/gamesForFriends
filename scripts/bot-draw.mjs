// Giocatore finto per Disegna e indovina (emulatore Firebase).
// Uso: node scripts/bot-draw.mjs CODICE nome
// Quando indovina "bara": prova tutte le parole della lista contro l'impronta (va bene solo per le prove).
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, push, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as L from '../src/games/draw/logic.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100)] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot-draw.mjs CODICE nome'); process.exit(1); }
const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-gamehub', databaseURL: 'http://127.0.0.1:9000?ns=demo-gamehub-default-rtdb' }, name);
const auth = getAuth(app);
const db = getDatabase(app);
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
connectDatabaseEmulator(db, '127.0.0.1', 9000);
const email = `${name.toLowerCase()}@players.gamehub.example.com`;
const cred = await createUserWithEmailAndPassword(auth, email, 'botbot123').catch(() => signInWithEmailAndPassword(auth, email, 'botbot123'));
const me = cred.user.uid;
await set(ref(db, `users/${me}`), { name, createdAt: Date.now() });
let offset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() ?? 0; });
const now = () => Date.now() + offset;
const R = (p) => ref(db, `rooms/${code}/${p}`);
const log = (...a) => console.log(`[${name}]`, ...a);
const claim = (p, v) => runTransaction(R(p), (c) => (c === null ? v : undefined), { applyLocally: false });
await set(R(`players/${me}`), { name, joinedAt: now(), online: true });
await onDisconnect(R(`players/${me}/online`)).set(false);
log('entrato in', code);

let game = null;
onValue(R('state'), (snap) => {
  const s = snap.val();
  if (!s) { log('stanza cancellata'); process.exit(0); }
  if (s.status === 'closed') { log('stanza chiusa'); setTimeout(() => process.exit(0), 300); }
  if (s.status === 'playing' && (!game || game.round !== s.round)) start(s);
  if (s.status !== 'playing' && game) { game.stop(); game = null; }
});

async function start(state) {
  game?.stop();
  const round = state.round, seed = state.seed;
  const rounds = Number(state.settings?.rounds) || 2, dur = Number(state.settings?.time) || 80;
  const players = Object.entries((await get(R('players'))).val() ?? {}).filter(([, p]) => p.joinedAt <= (state.startedAt ?? 0)).map(([u]) => u);
  const base = `shared/${round}`;
  let sh = {};
  const myWords = new Map();
  const plans = new Map(); // turno → quando provo a indovinare
  let done = false, lastStroke = 0, lastWrong = 0;
  await claim(`${base}/startAt`, now() + 3000);
  const unsub = onValue(R(base), (s) => { sh = s.val() ?? {}; });
  log('partita', round);
  const loop = setInterval(async () => {
    const t = now();
    const ph = L.phaseAt(sh, players, rounds, t);
    const n = ph.n, turn = sh.turns?.[n];
    if (ph.kind === 'final') {
      if (!done) {
        done = true;
        const tot = L.totals(sh, players);
        log('fine, punti:', tot[me]);
        setTimeout(() => set(R(`results/${round}/${me}`), { score: tot[me] ?? 0, label: `${tot[me] ?? 0} punti`, at: now() }), 4500);
      }
      return;
    }
    if (ph.kind === 'choosing' && ph.drawer === me && t > ph.phaseStart + 2000 && !turn) {
      const w = L.choicesFor(seed, n)[1];
      myWords.set(n, w);
      await claim(`${base}/turns/${n}`, { drawer: me, hash: L.wordHash(w, L.salt(seed, n)), mask: L.maskOf(w), start: now(), dur });
      log('disegno', w);
    }
    if (ph.kind === 'choosing' && t > ph.phaseStart + L.SKIP_MS) await claim(`${base}/turns/${n}`, { drawer: ph.drawer, start: t, dur: 0, skipped: true });
    if (ph.kind === 'drawing' && turn && !turn.skipped) {
      if (ph.drawer === me) {
        if (t - lastStroke > 1500) {
          lastStroke = t;
          const sid = `${t.toString(36)}b`;
          const pts = []; let x = 150 + Math.random() * 700, y = 120 + Math.random() * 500;
          for (let i = 0; i < 25; i++) { x += (Math.random() - 0.5) * 80; y += (Math.random() - 0.5) * 80; pts.push(Math.round(x), Math.round(y)); }
          set(R(`${base}/strokes/${n}/${sid}_000`), { s: sid, c: ['#e53935', '#1e88e5', '#43a047', '#111111'][Math.floor(Math.random() * 4)], w: 10, p: pts });
        }
        const word = L.normalize(myWords.get(n) ?? '');
        const frac = (t - turn.start) / (turn.dur * 1000);
        const letters = [...word].map((c, i) => [c, i]).filter(([c]) => c !== ' ');
        const wanted = (letters.length >= 4 && frac > 0.45 ? 1 : 0) + (letters.length >= 6 && frac > 0.7 ? 1 : 0);
        if (Object.keys(turn.hints ?? {}).length < wanted) {
          const free = letters.filter(([, i]) => !turn.hints?.[i]);
          const [c, i] = free[Math.floor(Math.random() * free.length)];
          set(R(`${base}/turns/${n}/hints/${i}`), c);
        }
      } else if (!sh.correct?.[n]?.[me]) {
        if (!plans.has(n)) plans.set(n, { at: turn.start + 6000 + Math.random() * 20000, ok: Math.random() < 0.75 });
        const plan = plans.get(n);
        if (t > plan.at && plan.ok) {
          const word = L.WORDS.find((w) => L.wordHash(w, L.salt(seed, n)) === turn.hash);
          if (word) { await claim(`${base}/correct/${n}/${me}`, now()); log('indovinato', word); }
        } else if (t - lastWrong > 7000 + Math.random() * 5000) {
          lastWrong = t;
          push(R(`${base}/chat/${n}`), { u: me, t: L.WORDS[Math.floor(Math.random() * L.WORDS.length)], at: now() });
        }
      }
    }
    if (ph.kind === 'reveal' && ph.drawer === me && turn && !turn.word && myWords.has(n)) set(R(`${base}/turns/${n}/word`), myWords.get(n));
  }, 300);
  game = { round, stop: () => { clearInterval(loop); unsub(); } };
}
