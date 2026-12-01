// Giocatore finto per il Biliardo 3D (emulatore Firebase).
// Uso: node scripts/bot-pool.mjs CODICE nome [bravura 0..1]
// Prova molti tiri con la stessa fisica del gioco e sceglie il migliore (con un po' di errore umano).
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as P from '../src/games/pool/sim.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100), skillArg = '0.7'] = process.argv.slice(2);
const skill = Number(skillArg);
if (!code) { console.error('Uso: node scripts/bot-pool.mjs CODICE nome [bravura]'); process.exit(1); }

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
const names = {};

await set(R(`players/${me}`), { name, joinedAt: now(), online: true });
await onDisconnect(R(`players/${me}/online`)).set(false);
log('entrato in', code);

let game = null;
onValue(R('state'), async (snap) => {
  const s = snap.val();
  if (!s) { log('stanza cancellata'); process.exit(0); }
  if (s.status === 'closed') { log('stanza chiusa'); setTimeout(() => process.exit(0), 300); }
  if (s.status === 'playing' && (!game || game.round !== s.round)) start(s);
  if (s.status !== 'playing' && game) { game.stop(); game = null; }
});

function chooseShot(st) {
  const g = st.groups?.[me];
  const onEight = g && !st.balls.some(([id]) => P.groupOf(id) === g);
  let cue = st.balls.find((b) => b[0] === 0);
  let cx = cue[1], cy = cue[2];
  if (st.inHand) [cx, cy] = P.nearestFree(st.balls, st.kitchen ? P.HEAD_X - 0.05 : 0, 0, st.kitchen);
  if (!st.broke) return { dx: 1, dy: (Math.random() - 0.5) * 0.02, power: 1, spin: 0, cx, cy };
  const targets = st.balls.filter(([id]) => id !== 0 && (onEight ? id === 8 : g ? P.groupOf(id) === g : id !== 8));
  let best = null;
  for (const [id, bx, by] of targets) for (const pk of P.POCKETS) {
    let ux = pk.x - bx, uy = pk.y - by; const ul = Math.hypot(ux, uy); ux /= ul; uy /= ul;
    const gx = bx - ux * 2 * P.R, gy = by - uy * 2 * P.R;
    const dx = gx - cx, dy = gy - cy;
    for (const power of [0.3, 0.45, 0.65, 0.85]) {
      const shot = { dx, dy, power, spin: 0, cx, cy };
      const res = P.runShot(P.placeCue(st.balls, cx, cy), shot);
      const after = P.applyRules({ ...st, balls: P.placeCue(st.balls, cx, cy) }, me, res, () => '', 0);
      let score = after.winner === me ? 1000 : after.winner ? -1000 : 0;
      if (after.turn === me && !after.winner) score += 50;
      if (after.inHand && after.turn !== me) score -= 40;
      score += res.potted.filter((x) => x !== 0 && (g ? P.groupOf(x) === g : x !== 8)).length * 10 - power * 2;
      if (!best || score > best.score) best = { score, shot };
    }
  }
  if (!best) return { dx: Math.random() - 0.5, dy: Math.random() - 0.5, power: 0.5, spin: 0, cx, cy };
  // errore umano: più è bravo, meno sbaglia la mira
  const err = (1 - skill) * 0.04 * (Math.random() * 2 - 1);
  const a = Math.atan2(best.shot.dy, best.shot.dx) + err;
  return { ...best.shot, dx: Math.round(Math.cos(a) * 1e6) / 1e6, dy: Math.round(Math.sin(a) * 1e6) / 1e6 };
}

async function start(state) {
  game?.stop();
  const round = state.round;
  const players = Object.entries((await get(R('players'))).val() ?? {});
  for (const [u, p] of players) names[u] = p.name;
  let st = null, shots = {}, finished = false, thinking = false, resolving = 0;
  log('partita', round);
  const unsub = onValue(R(`shared/${round}`), async (snap) => {
    const d = snap.val() ?? {};
    st = d.table ?? null; shots = d.shots ?? {};
    if (!st) return;
    if (st.winner && !finished) {
      finished = true;
      const won = st.winner === me;
      log('fine:', st.msg);
      setTimeout(() => set(R(`results/${round}/${me}`), { score: won ? 0 : 1, label: won ? '🏆 Vittoria' : 'Sconfitta', at: now() }), 3500);
      return;
    }
    const n = st.shot + 1;
    const pending = shots[n];
    // anche il bot calcola il risultato dei tiri (di chiunque), come i client veri
    if (pending && resolving !== n) {
      resolving = n;
      const res = P.runShot(P.placeCue(st.balls, pending.cx, pending.cy), pending);
      const delay = Math.max(0, pending.at + res.duration * 1000 + 400 - now()) + (pending.by === me ? 0 : 1500);
      setTimeout(() => runTransaction(R(`shared/${round}/table`), (cur) => (cur && cur.shot === n - 1 ? P.applyRules(cur, pending.by, res, (u) => names[u] ?? '?', now()) : undefined), { applyLocally: false }), delay);
    }
    if (!pending && st.turn === me && !thinking) {
      thinking = true;
      setTimeout(async () => {
        const cur = st;
        if (cur.turn !== me || shots[cur.shot + 1] || cur.winner) { thinking = false; return; }
        const shot = chooseShot(cur);
        await set(R(`shared/${round}/shots/${cur.shot + 1}`), { ...shot, by: me, at: now() });
        log('tiro', cur.shot + 1, 'potenza', shot.power);
        thinking = false;
      }, 2500);
    }
  });
  game = { round, stop: unsub };
}
