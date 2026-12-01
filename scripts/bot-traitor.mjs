// Giocatore finto per "Infiltrato a bordo" (emulatore Firebase).
// Uso: node scripts/bot-traitor.mjs CODICE nome [comportamento]
//   comportamento: "auto" (default: gira, fa compiti, vota a caso), "fermo" (sta fermo e salta i voti),
//   "accusa" (sta fermo e vota l'infiltrato: per provare espulsione e vittoria)
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, push, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as L from '../src/games/traitor/logic.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100), mode = 'auto'] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot-traitor.mjs CODICE nome [auto|fermo]'); process.exit(1); }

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

let game = null; // stato della partita in corso
onValue(R('state'), (snap) => {
  const s = snap.val();
  if (!s) { log('stanza cancellata'); process.exit(0); }
  if (s.status === 'closed') { log('stanza chiusa'); setTimeout(() => process.exit(0), 300); }
  if (s.status === 'playing' && (!game || game.round !== s.round)) startGame(s);
  if (s.status !== 'playing' && game) { game.stop(); game = null; }
});

async function startGame(state) {
  game?.stop();
  const round = state.round;
  const players = Object.entries((await get(R('players'))).val() ?? {})
    .filter(([, p]) => p.joinedAt <= (state.startedAt ?? 0)).map(([u]) => u);
  const S = state.settings ?? {};
  const setup = L.makeSetup(players, state.seed, Number(S.impostors) || 1, Number(S.tasks) || 5);
  const imp = setup.impostors.includes(me);
  const sorted = [...players].sort();
  let pos = L.spawnPoint(sorted.indexOf(me), players.length);
  let sh = {};
  let live = {};
  let path = [];
  let busyUntil = 0;
  let votedIn = 0;
  let finished = false;
  let seenMeeting = 0;
  log('partita', round, imp ? 'INFILTRATO' : 'equipaggio');

  const stopSh = onValue(R(`shared/${round}`), (s) => { sh = s.val() ?? {}; });
  const stopLive = onValue(R(`live/${round}`), (s) => { live = s.val() ?? {}; });
  const pub = () => set(R(`live/${round}/${me}`), { x: Math.round(pos.x), y: Math.round(pos.y), f: 1, m: path.length ? 1 : 0, t: now() });
  await runTransaction(R(`shared/${round}/startAt`), (c) => (c === null ? now() + L.INTRO_MS : undefined), { applyLocally: false });

  const pickTarget = () => {
    const todo = imp ? L.STATIONS.map((s) => s.id) : (setup.tasks[me] ?? []).filter((id) => !sh.tasks?.[me]?.[id]);
    if (!todo.length) return null;
    const st = L.STATIONS.find((s) => s.id === todo[Math.floor(Math.random() * todo.length)]);
    return st;
  };
  let target = null;

  const tick = setInterval(async () => {
    const t = now();
    const startAt = sh.startAt ?? Infinity;
    if (sh.over) {
      if (!finished) {
        finished = true;
        const won = (sh.over.winner === 'impostors') === imp;
        log('fine partita:', sh.over.winner, won ? 'ho vinto' : 'ho perso');
        setTimeout(() => set(R(`results/${round}/${me}`), { score: won ? 1 : 0, label: `${won ? '🏆 Vittoria' : 'Sconfitta'} · ${imp ? 'infiltrato' : 'equipaggio'}`, at: now() }), 3000);
      }
      return;
    }
    if (t < startAt) { pub(); return; }
    const dead = L.deadSet(sh);
    const iDead = dead.has(me);
    const m = sh.meeting;

    // riunione: siedo al tavolo, voto dopo qualche secondo
    if (L.meetingActive(m, t)) {
      if (m.n !== seenMeeting) {
        seenMeeting = m.n;
        pos = L.spawnPoint(sorted.indexOf(me), players.length); path = []; target = null;
        log('riunione', m.n, m.body ? `corpo di ${m.body.slice(0, 5)}` : 'emergenza');
        if (mode === 'auto' && Math.random() < 0.5 && !iDead) setTimeout(() => push(R(`shared/${round}/chat/${m.n}`), { u: me, t: ['Io ero nei Motori', 'Chi era vicino?', 'Sospetto qualcuno…', 'Salto, non ho visto niente'][Math.floor(Math.random() * 4)], at: now() }), 1500);
      }
      if (!iDead && !m.closedAt && votedIn !== m.n && t > m.startAt + 2500) {
        votedIn = m.n;
        const alive = players.filter((u) => !dead.has(u) && u !== me);
        const culprit = setup.impostors.find((u) => !dead.has(u) && u !== me);
        const choice = mode === 'accusa' ? (imp || !culprit ? 'skip' : culprit)
          : mode === 'fermo' || Math.random() < 0.5 ? 'skip' : alive[Math.floor(Math.random() * alive.length)];
        await set(R(`shared/${round}/votes/${m.n}/${me}`), choice);
        log('voto', choice === 'skip' ? 'salto' : choice.slice(0, 5));
      }
      // anche il bot chiude la votazione e scrive l'espulso, come i client veri
      const aliveSet = new Set(players.filter((u) => !dead.has(u)));
      const votes = sh.votes?.[m.n] ?? {};
      if (!m.closedAt && (t >= m.voteEnd || [...aliveSet].every((u) => votes[u]))) {
        await runTransaction(R(`shared/${round}/meeting`), (cur) => (cur && cur.n === m.n && !cur.closedAt ? { ...cur, closedAt: t, result: L.tally(votes, aliveSet).result } : undefined), { applyLocally: false });
      }
      if (m.closedAt && m.result && !sh.ejected?.[m.n]) await runTransaction(R(`shared/${round}/ejected/${m.n}`), (c) => (c === null ? m.result : undefined), { applyLocally: false });
      pub();
      return;
    }

    if (mode !== 'auto') { pub(); return; }

    // movimento verso la meta
    if (t > busyUntil) {
      if (!path.length) {
        if (target && Math.hypot(target.x - pos.x, target.y - pos.y) < 20) {
          if (!imp && !(sh.tasks?.[me]?.[target.id])) {
            busyUntil = t + 3000;
            const id = target.id;
            setTimeout(() => { set(R(`shared/${round}/tasks/${me}/${id}`), true); log('compito fatto', id); }, 3000);
          } else busyUntil = t + 1500;
          target = null;
        } else {
          target = pickTarget();
          if (target) path = L.route(pos.x, pos.y, target.x, target.y);
        }
      }
      if (path.length) {
        const p = path[0];
        const d = Math.hypot(p.x - pos.x, p.y - pos.y);
        const step = L.SPEED * 0.1;
        if (d <= step) { pos = iDead ? { x: p.x, y: p.y } : L.moveWithWalls(pos.x, pos.y, p.x - pos.x, p.y - pos.y); path.shift(); }
        else pos = iDead ? { x: pos.x + ((p.x - pos.x) / d) * step, y: pos.y + ((p.y - pos.y) / d) * step } : L.moveWithWalls(pos.x, pos.y, ((p.x - pos.x) / d) * step, ((p.y - pos.y) / d) * step);
      }
    }

    // infiltrato: elimina chi è vicino e da solo
    if (imp && !iDead) {
      const lastEnd = m ? (m.closedAt ?? m.voteEnd) + L.RESULT_MS : startAt;
      const lastKill = Math.max(0, ...Object.values(sh.kills ?? {}).filter((k) => k.by === me).map((k) => k.at));
      const ready = Math.max(lastEnd, lastKill, startAt) + (Number(S.cooldown) || 30) * 1000;
      if (t >= ready) {
        const crew = players.filter((u) => !setup.impostors.includes(u) && !dead.has(u) && live[u]);
        const near = crew.filter((u) => Math.hypot(live[u].x - pos.x, live[u].y - pos.y) < L.KILL_RANGE);
        if (near.length === 1) {
          const v = near[0];
          const ok = await runTransaction(R(`shared/${round}/kills/${v}`), (c) => (c === null ? { by: me, x: live[v].x, y: live[v].y, at: t, m: m?.n ?? 0 } : undefined), { applyLocally: false });
          if (ok.committed) log('ho eliminato', v.slice(0, 5));
        }
      }
    }
    // equipaggio vivo: se vede un corpo lo segnala
    if (!imp && !iDead) {
      for (const [v, k] of Object.entries(sh.kills ?? {})) {
        if (k.m !== (m?.n ?? 0)) continue;
        if (Math.hypot(k.x - pos.x, k.y - pos.y) < L.REPORT_RANGE) {
          await runTransaction(R(`shared/${round}/meeting`), (cur) => (cur && L.meetingActive(cur, t) ? undefined : { n: (cur?.n ?? 0) + 1, caller: me, body: v, startAt: t, voteEnd: t + (Number(S.discussion) || 90) * 1000 }), { applyLocally: false });
          log('segnalo il corpo di', v.slice(0, 5));
          break;
        }
      }
    }
    pub();
  }, 100);

  game = { round, stop: () => { clearInterval(tick); stopSh(); stopLive(); } };
}
