# Giochi con gli amici

Raccolta di giochi veloci da fare con gli amici: un solo account, menu dei giochi, partita da soli o in stanza con codice d'invito.

- **Frontend:** Vite + TypeScript, pubblicato su **GitHub Pages** (deploy automatico a ogni push su `main`).
- **Account e database:** **Firebase** (Auth + Realtime Database), piano gratuito Spark. Non si mette in pausa se il sito non viene usato.
- **Nessun server:** la logica delle stanze (cambio host, fine round, timer dei 15 s) la fanno i browser dei giocatori con transazioni Firebase.

## Pubblicare il sito (una volta sola)

### 1. Progetto Firebase
1. Vai su <https://console.firebase.google.com> → **Aggiungi progetto** (Google Analytics non serve).
2. **Build → Authentication → Inizia → Email/Password → Abilita** (solo la prima opzione).
3. **Build → Realtime Database → Crea database** → scegli `europe-west1` → avvia in **modalità bloccata**.
4. Nella scheda **Regole** del database incolla il contenuto di `database.rules.json` e premi **Pubblica**.
5. **Impostazioni progetto (ingranaggio) → Le tue app → icona Web `</>`** → registra l'app (niente Hosting) e copia l'oggetto `firebaseConfig` dentro `src/firebase-config.ts`.

### 2. GitHub
1. Crea un repository e fai push di questa cartella su `main`.
2. Nel repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Al push successivo il sito sarà su `https://<utente>.github.io/<repo>/`.

## Sviluppo in locale

```bash
npm install
npm run emulators      # Firebase finto in locale (serve Java), UI su http://localhost:4000
npm run dev:emu        # sito su http://localhost:5173 collegato agli emulatori
node scripts/bot.mjs CODICE   # un giocatore finto che entra nella stanza e gioca
node scripts/bot-traitor.mjs CODICE Nome [auto|fermo|accusa]   # giocatore finto per Infiltrato a bordo
node scripts/bot-pool.mjs CODICE Nome [bravura 0..1]   # avversario finto per il Biliardo 3D
node scripts/bot-kart.mjs CODICE Nome [bravura 0.8..1]   # pilota finto per la Corsa di kart 3D
node scripts/bot-bombs.mjs CODICE Nome   # giocatore finto per l'Arena delle bombe
node scripts/bot-draw.mjs CODICE Nome   # giocatore finto per Disegna e indovina
node scripts/bot-arena.mjs CODICE Nome [freccia|brace|botto|roccia]   # combattente finto per Rissa in arena
```

## Aggiungere un gioco

1. Crea `src/games/<nome>.ts` che esporta un `GameModule` (vedi `src/games/types.ts` e `src/games/reflex.ts` come esempio).
2. Aggiungilo alla lista in `src/games/registry.ts`.

Il gioco riceve impostazioni, seme casuale condiviso e giocatori, e alla fine chiama `finish({ score, label })`. A menu, stanze, classifica di fine partita e scelta dell'host pensa l'hub.

I giochi in tempo reale (come *Infiltrato a bordo*) usano anche `ctx.shared`: uno stato comune a tutta la stanza (`rooms/{codice}/shared/{round}`) con scritture, transazioni e "il primo che scrive vince" (`claim`). Con `minPlayers` e `roomOnly` un gioco può richiedere un numero minimo di giocatori e nascondere "Gioca da solo".

## Classifiche

A fine partita ogni gioco salva il risultato in `lb/{mese}/{gioco}/{variante}/{utente}` (e in `lb/sempre/...`):
il miglior punteggio per i giochi "a record" (golf, riflessi, kart, biliardo da solo) e le vittorie per quelli "a sfida".
La pagina 🏆 Classifiche mostra questo mese, il mese scorso e di sempre, più il **campione del mese**
(in ogni classifica: 1° 10 punti, 2° 7, 3° 5, 4° 3, 5° 2, gli altri 1).

## Limiti noti

- Senza email non c'è il recupero password.
- I punteggi (anche quelli delle classifiche) li invia il browser di ogni giocatore: le regole impediscono di scrivere a nome di altri, ma un giocatore smanettone potrebbe inviare un punteggio finto.
- Piano gratuito Firebase: 100 connessioni contemporanee, 1 GB di dati, 10 GB/mese di traffico.
