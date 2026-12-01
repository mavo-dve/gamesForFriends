// Giocatore finto per l'Arena delle bombe (emulatore Firebase).
// Uso: node scripts/bot-bombs.mjs CODICE nome
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, push, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as B from '../src/games/bombs/logic.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100)] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot-bombs.mjs CODICE nome'); process.exit(1); }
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
  const round = state.round;
  const sudden = (Number(state.settings?.sudden) || 90) * 1000;
  const humans = Object.entries((await get(R('players'))).val() ?? {}).filter(([, p]) => p.joinedAt <= (state.startedAt ?? 0)).map(([u]) => u).sort();
  const arena = B.makeArena(state.seed, humans.length);
  const [sx, sy] = arena.spawns[humans.indexOf(me)];
  const m = { x: sx, y: sy, tx: sx, ty: sy, face: 2 };
  const stats = { bombs: 1, range: 2, speed: B.BASE_SPEED };
  const rand = B.mulberry32(Date.now());
  let sh = {}, live = {}, dead = false, done = false;
  await claim(`shared/${round}/startAt`, now() + 4500);
  const u1 = onValue(R(`shared/${round}`), (s) => { sh = s.val() ?? {}; });
  const u2 = onValue(R(`live/${round}`), (s) => { live = s.val() ?? {}; });
  log('partita', round, 'parto da', sx, sy);
  let lastPub = 0, last = Date.now();
  const loop = setInterval(async () => {
    const t = now(), dt = (Date.now() - last) / 1000; last = Date.now();
    const startAt = sh.startAt ?? Infinity;
    if (sh.over && !done) {
      done = true;
      const won = sh.over.winner === me;
      log('fine:', won ? 'ho vinto' : sh.over.winner ? 'ha vinto un altro' : 'pareggio');
      const surv = (sh.dead?.[me]?.at ?? sh.over.at) - startAt;
      setTimeout(() => set(R(`results/${round}/${me}`), { score: won ? 1_000_000 : Math.round(surv), label: won ? '🏆 Ultimo in piedi' : `Eliminato dopo ${Math.floor(surv / 60000)}:${String(Math.floor(surv / 1000) % 60).padStart(2, '0')}`, at: now() }), 3000);
    }
    if (t < startAt || dead || sh.over) { if (t - lastPub > 1000) { lastPub = t; set(R(`live/${round}/${me}`), { x: m.x, y: m.y, f: m.face, t }); } return; }
    const bombs = Object.entries(sh.bombs ?? {}).map(([id, b]) => ({ id, ...b }));
    const board = B.boardAt(arena, bombs, t, startAt + sudden);
    let dir = null;
    const cx = Math.round(m.x), cy = Math.round(m.y), ci = B.cellIdx(cx, cy);
    if (m.x === m.tx && m.y === m.ty) {
      const enemies = humans.filter((u) => u !== me && !sh.dead?.[u] && live[u]).map((u) => [Math.round(live[u].x), Math.round(live[u].y)]);
      const d = B.aiDecide(arena, board, t, cx, cy, { bombsLeft: stats.bombs - board.bombs.filter((b) => b.o === me).length, range: stats.range, speed: stats.speed }, enemies, rand);
      if (d.bomb && !board.bombs.some((b) => b.x === cx && b.y === cy)) push(R(`shared/${round}/bombs`), { x: cx, y: cy, o: me, r: stats.range, at: t });
      dir = d.dir;
    }
    B.stepMover(m, dir, stats.speed, Math.min(0.1, dt), board);
    const fl = board.flames.find((f) => f.cell === ci);
    if (fl || board.cells[ci] === B.WALL) { dead = true; await claim(`shared/${round}/dead/${me}`, { at: t, by: fl?.owner ?? '' }); log('eliminato'); }
    const pu = board.revealed.get(ci);
    if (pu && !sh.picked?.[ci]) {
      const r = await claim(`shared/${round}/picked/${ci}`, me);
      if (r.committed) { if (pu === 'bomb') stats.bombs++; else if (pu === 'fire') stats.range++; else stats.speed += 0.6; log('preso', pu); }
    }
    if (t - lastPub > 100) { lastPub = t; set(R(`live/${round}/${me}`), { x: +m.x.toFixed(3), y: +m.y.toFixed(3), f: m.face, t }); }
  }, 1000 / 30);
  game = { round, stop: () => { clearInterval(loop); u1(); u2(); } };
}
