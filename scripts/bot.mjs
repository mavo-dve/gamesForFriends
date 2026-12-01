// Giocatore finto per provare le stanze in locale con l'emulatore.
// Uso: node scripts/bot.mjs CODICE [nome] [punteggio]   (CODICE = NEW per far creare la stanza al bot)
// Entra nella stanza, quando parte un round invia un punteggio dopo 2s, ed esce quando la stanza si chiude.
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, set, onValue, get } from 'firebase/database';

const [code, name = 'Bot_' + Math.floor(Math.random() * 1000), score = '350'] = process.argv.slice(2);
if (!code) { console.error('Uso: node scripts/bot.mjs CODICE [nome] [punteggio]'); process.exit(1); }

const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-gamehub', databaseURL: 'http://127.0.0.1:9000?ns=demo-gamehub-default-rtdb' });
const auth = getAuth(app);
const db = getDatabase(app);
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
connectDatabaseEmulator(db, '127.0.0.1', 9000);

const email = `${name.toLowerCase()}@players.gamehub.example.com`;
const cred = await createUserWithEmailAndPassword(auth, email, 'botbot123')
  .catch(() => signInWithEmailAndPassword(auth, email, 'botbot123'));
const uid = cred.user.uid;
await set(ref(db, `users/${uid}`), { name, createdAt: Date.now() });

import { onDisconnect } from 'firebase/database';
let code2 = code;
if (code === 'NEW') {
  code2 = 'BOT' + Math.random().toString(36).slice(2, 4).toUpperCase();
  const now = Date.now();
  await set(ref(db, `rooms/${code2}`), {
    gameId: 'riflessi', createdAt: now,
    state: { hostUid: uid, status: 'lobby', round: 0, seed: 1, settings: { rounds: 3 }, maxPlayers: 4, updatedAt: now },
    players: { [uid]: { name, joinedAt: now, online: true } },
  });
  console.log(`[${name}] stanza creata: ${code2}`);
}
const room = (await get(ref(db, `rooms/${code2}`))).val();
if (!room) { console.error('stanza inesistente'); process.exit(1); }
await set(ref(db, `rooms/${code2}/players/${uid}`), { name, joinedAt: Date.now(), online: true });
await onDisconnect(ref(db, `rooms/${code2}/players/${uid}/online`)).set(false);
console.log(`[${name}] entrato in ${code2}`);

let lastRound = room.state.round;
onValue(ref(db, `rooms/${code2}/state`), async (snap) => {
  const s = snap.val();
  if (!s) { console.log(`[${name}] stanza cancellata`); process.exit(0); }
  console.log(`[${name}] stato=${s.status} round=${s.round} host=${s.hostUid === uid ? 'io' : 'altro'}` +
    (s.choiceDeadline ? ` scade tra ${Math.round((s.choiceDeadline - Date.now()) / 1000)}s` : ''));
  if (s.status === 'playing' && s.round !== lastRound) {
    lastRound = s.round;
    setTimeout(async () => {
      const live = room.gameId === 'golf'
        ? { h: 0, s: 1, tot: 0, x: 0.6, y: 0.17, z: 2, done: false }
        : { done: 5, total: 5, avg: Number(score) };
      await set(ref(db, `rooms/${code2}/live/${s.round}/${uid}`), live);
      await set(ref(db, `rooms/${code2}/results/${s.round}/${uid}`), { score: Number(score), label: room.gameId === 'golf' ? `${score} colpi` : `${score} ms`, at: Date.now() });
      console.log(`[${name}] risultato inviato: ${score}`);
    }, 2000);
  }
  if (s.status === 'closed') {
    console.log(`[${name}] stanza chiusa, esco`);
    setTimeout(() => process.exit(0), 500);
  }
});
