// Giocatore finto per Rissa in arena (emulatore Firebase).
// Uso: node scripts/bot-arena.mjs CODICE nome [eroe]
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, get, onValue, onDisconnect, runTransaction } from 'firebase/database';
import * as A from '../src/games/arena/logic.ts';

const [code, name = 'Bot' + Math.floor(Math.random() * 100), heroArg] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot-arena.mjs CODICE nome [eroe]'); process.exit(1); }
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
  const round = state.round, base = `shared/${round}`;
  const humans = Object.entries((await get(R('players'))).val() ?? {}).filter(([, p]) => p.joinedAt <= (state.startedAt ?? 0)).map(([u]) => u).sort();
  const hero = heroArg ?? A.HERO_IDS[Math.floor(Math.random() * 4)];
  const H = A.HEROES[hero];
  const [sx, sz] = A.SPAWNS[humans.indexOf(me) % A.SPAWNS.length];
  const f = { x: sx, z: sz, hp: H.hp, maxHp: H.hp, ammo: 3, charge: 0, cubes: 0, lastHurt: -9e9, lastShot: -9e9, dead: false, kills: 0, aim: 0 };
  let sh = {}, live = {}, done = false;
  const applied = new Set();
  let s = Date.now() % 100000;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const mem = { strafe: 1, wander: 0, wx: 0, wz: 0 };
  await claim(`${base}/pickEnd`, now() + 11000);
  await set(R(`${base}/heroes/${me}`), hero);
  const u1 = onValue(R(base), (x) => { sh = x.val() ?? {}; });
  const u2 = onValue(R(`live/${round}`), (x) => { live = x.val() ?? {}; });
  log('partita', round, 'con', H.name);
  let last = now(), lastPub = 0, think = 0, out = null, gasTick = 0;
  const loop = setInterval(async () => {
    const t = now(), dt = Math.min(0.1, (t - last) / 1000), tPrev = last; last = t;
    const startAt = (sh.pickEnd ?? Infinity) + 3000;
    if (sh.over && !done) {
      done = true;
      const won = sh.over.winner === me;
      const place = won ? 1 : sh.dead?.[me]?.place ?? 2;
      const kills = Object.values(sh.dead ?? {}).filter((d) => d.by === me).length;
      log('fine:', won ? 'HO VINTO' : `${place}° posto`, 'eliminazioni', kills);
      setTimeout(() => set(R(`results/${round}/${me}`), { score: (humans.length + 1 - place) * 10000 + kills * 100, label: `${won ? "🏆 Vittoria" : `${place}° posto`} · ${kills} ${kills === 1 ? "eliminazione" : "eliminazioni"}`, at: now() }), 3000);
    }
    const pub = () => set(R(`live/${round}/${me}`), { x: +f.x.toFixed(2), z: +f.z.toFixed(2), a: +f.aim.toFixed(3), hp: Math.max(0, Math.round(f.hp)), mx: Math.round(f.maxHp), h: hero, c: f.cubes, t, sh: f.lastShot });
    if (t < startAt || f.dead || sh.over) { if (t - lastPub > 1000) { lastPub = t; pub(); } return; }
    f.ammo = Math.min(3, f.ammo + dt / H.reload);
    const dead = sh.dead ?? {};
    if (t > think) {
      think = t + 120;
      const foes = humans.filter((u) => u !== me && !dead[u] && live[u]).map((u) => ({ x: live[u].x, z: live[u].z, hp: live[u].hp }));
      const cubes = A.CUBE_SPOTS.map(([x, z], i) => ({ id: `c${i}`, x, z })).concat(Object.entries(dead).map(([u, d]) => ({ id: `d-${u}`, x: d.x, z: d.z }))).filter((c) => !sh.picked?.[c.id]);
      out = A.aiThink({ x: f.x, z: f.z, hero, hp: f.hp, maxHp: f.maxHp, ammo: f.ammo, superReady: f.charge >= 1 }, foes, cubes.map((c) => [c.x, c.z]), t - startAt, rand, mem);
      const fire = (sup) => {
        const lim = Math.min(Math.hypot((out.tx ?? f.x) - f.x, (out.tz ?? f.z) - f.z), H.range);
        const id = `${me.slice(0, 6)}${t.toString(36)}${Math.floor(rand() * 1000)}`;
        set(R(`${base}/shots/${id}`), { o: me, h: hero, s: sup ? 1 : 0, x: +f.x.toFixed(2), z: +f.z.toFixed(2), a: +out.aim.toFixed(4), t, tx: +(f.x + Math.sin(out.aim) * lim).toFixed(2), tz: +(f.z + Math.cos(out.aim) * lim).toFixed(2), m: 1 + 0.1 * f.cubes });
        setTimeout(() => set(R(`${base}/shots/${id}`), null), 7000);
        f.lastShot = t; f.aim = out.aim;
      };
      if (out.superFire && f.charge >= 1 && hero !== 'roccia') { f.charge = 0; fire(true); }
      else if (out.fire && f.ammo >= 1) { f.ammo -= 1; fire(false); }
      for (const c of cubes) if (Math.hypot(c.x - f.x, c.z - f.z) < 0.9) { const r = await claim(`${base}/picked/${c.id}`, me); if (r.committed) { f.cubes++; f.maxHp = H.hp * (1 + 0.1 * f.cubes); f.hp += H.hp * 0.1; log('cubo!'); } }
    }
    if (out && (out.mx || out.mz)) { const p = A.moveCircle(f.x, f.z, out.mx * H.speed * dt, out.mz * H.speed * dt); f.x = p.x; f.z = p.z; if (!out.fire) f.aim = Math.atan2(out.mx, out.mz); }
    // colpi ricevuti
    for (const [id, ev] of Object.entries(sh.shots ?? {})) {
      if (!ev || ev.o === me || t - ev.t > 6000) continue;
      for (const p of A.expandShot({ id, ...ev })) {
        const key = `${id}:${p.idx}`;
        if (applied.has(key)) continue;
        const dmg = A.hitTest(p, f.x, f.z, tPrev, t);
        if (!dmg) continue;
        applied.add(key);
        f.hp -= dmg; f.lastHurt = t;
        if (f.hp <= 0 && !f.dead) {
          f.dead = true;
          const alive = humans.filter((u) => !dead[u]).length;
          await claim(`${base}/dead/${me}`, { at: t, by: ev.o, place: alive, x: +f.x.toFixed(2), z: +f.z.toFixed(2) });
          log('eliminato da', ev.o.slice(0, 5), 'posto', alive);
          return;
        }
      }
    }
    if (Math.hypot(f.x, f.z) > A.gasRadius(t - startAt)) {
      if (t - gasTick > 500) { gasTick = t; f.hp -= f.maxHp * 0.06; f.lastHurt = t; if (f.hp <= 0) { f.dead = true; await claim(`${base}/dead/${me}`, { at: t, by: 'gas', place: humans.filter((u) => !dead[u]).length, x: f.x, z: f.z }); log('morto nel gas'); return; } }
    } else if (t - f.lastHurt > A.REGEN_DELAY && t - f.lastShot > A.REGEN_DELAY) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.13 * dt);
    if (t - lastPub > 100) { lastPub = t; pub(); }
  }, 1000 / 30);
  game = { round, stop: () => { clearInterval(loop); u1(); u2(); } };
}
