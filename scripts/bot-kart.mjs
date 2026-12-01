// Pilota finto per la Corsa di kart 3D (emulatore Firebase).
// Uso: node scripts/bot-kart.mjs CODICE nome [bravura 0.8..1]
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as T from '../src/games/kart/track.ts';
import * as K from '../src/games/kart/physics.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100), skillArg = '0.95'] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot-kart.mjs CODICE nome [bravura]'); process.exit(1); }
const skill = Number(skillArg);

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
await set(R(`players/${me}`), { name, joinedAt: now(), online: true });
await onDisconnect(R(`players/${me}/online`)).set(false);
log('entrato in', code);

let race = null;
onValue(R('state'), async (snap) => {
  const s = snap.val();
  if (!s) { log('stanza cancellata'); process.exit(0); }
  if (s.status === 'closed') { log('stanza chiusa'); setTimeout(() => process.exit(0), 300); }
  if (s.status === 'playing' && (!race || race.round !== s.round)) start(s);
  if (s.status !== 'playing' && race) { race.stop(); race = null; }
});

async function start(state) {
  race?.stop();
  const round = state.round;
  const S = state.settings ?? {};
  const def = T.TRACKS.find((t) => t.id === S.track) ?? T.TRACKS[0];
  const track = T.buildTrack(def);
  const LAPS = Number(S.laps) || 3;
  const players = Object.entries((await get(R('players'))).val() ?? {}).filter(([, p]) => p.joinedAt <= (state.startedAt ?? 0)).map(([u]) => u).sort();
  const g = T.gridSlot(track, players.indexOf(me));
  const k = K.newKart(g.x, g.z, g.h, g.idx);
  let goAt = Infinity, first = 0, fin = 0, sent = false;
  await runTransaction(R(`shared/${round}/startAt`), (c) => (c === null ? now() + 6000 : undefined), { applyLocally: false });
  const unsub = onValue(R(`shared/${round}`), (s) => { const d = s.val() ?? {}; if (d.startAt) goAt = d.startAt; if (d.first) first = d.first; });
  log('gara', round, def.name, LAPS, 'giri, posto in griglia', players.indexOf(me) + 1);
  let lastPub = 0;
  const lane = (Math.random() - 0.5) * 4;
  const loop = setInterval(() => {
    const t = now();
    const ev = [];
    for (let i = 0; i < 2; i++) K.stepKart(k, K.aiInput(k, track, lane, fin ? 0.8 : skill), 1 / 60, track, t >= goAt, ev);
    if (ev.includes('lap')) log('giro', k.lap);
    if (k.lap >= LAPS && !fin) {
      fin = t - goAt;
      log('arrivato in', (fin / 1000).toFixed(2), 's');
      runTransaction(R(`shared/${round}/first`), (c) => (c === null ? t : undefined), { applyLocally: false });
    }
    if (!sent && (fin || (first && t > first + 30000))) {
      sent = true;
      const score = fin || 10_000_000 - Math.round(K.progress(k, track) * 1000);
      setTimeout(() => set(R(`results/${round}/${me}`), { score, label: fin ? `${Math.floor(fin / 60000)}:${((fin % 60000) / 1000).toFixed(2).padStart(5, '0')}` : 'Ritirato', at: now() }), 2500);
    }
    if (t - lastPub > 100) {
      lastPub = t;
      set(R(`live/${round}/${me}`), { x: +k.x.toFixed(2), y: +k.y.toFixed(2), z: +k.z.toFixed(2), h: +k.h.toFixed(3), v: +K.speedOf(k).toFixed(2), l: k.lap, p: +(fin ? LAPS + 1 : K.progress(k, track)).toFixed(4), d: 0, b: k.boost > 0 ? 1 : 0, s: k.spin > 0 ? 1 : 0, t, f: fin });
    }
  }, 1000 / 30);
  race = { round, stop: () => { clearInterval(loop); unsub(); } };
}
