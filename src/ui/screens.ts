import { h, toast } from './dom';
import { login, register, logout, me, USERNAME_RE } from '../core/auth';
import { GAMES, getGame } from '../games/registry';
import type { GameModule, Settings, GameInstance, PlayerInfo, GameResult } from '../games/types';
import { PLAYER_COLORS } from './dom';
import { newSeed } from '../core/random';
import { serverNow } from '../firebase';
import { recordResult, loadPeriod, monthKey, monthName, rankVariant, formatEntry, champions, type LbPeriod } from '../core/leaderboard';
import {
  createRoom, joinRoom, leaveRoom, watchRoom, normalizeCode, startRound, backToLobby, closeRoom,
  updateSettings, publishLive, watchLive, submitResult, ranking, participants, sharedChannel, CHOICE_SECONDS,
  type RoomView,
} from '../core/rooms';

export const go = (path: string) => { location.hash = path; };

/** Ogni schermata restituisce una funzione di pulizia (o niente). */
export type Cleanup = (() => void) | void;

function shell(...children: (Node | false | null)[]) {
  const u = me();
  return h('div', { class: 'shell' },
    h('header', { class: 'topbar' },
      h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand-mark' }, '🎲'), 'Giochi con gli amici'),
      u && h('div', { class: 'user' },
        h('a', { class: 'btn btn-ghost btn-sm', href: '#/classifiche' }, '🏆', h('span', { class: 'hide-sm' }, ' Classifiche')),
        h('span', { class: 'user-name' }, u.name),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => logout().then(() => go('/login')) }, 'Esci')),
    ),
    h('main', { class: 'content' }, ...children),
  );
}

// ---------------- configurazione mancante ----------------

export function setupNeeded(root: HTMLElement) {
  root.replaceChildren(h('div', { class: 'center-card card' },
    h('h1', {}, 'Manca la configurazione Firebase'),
    h('p', {}, 'Apri src/firebase-config.ts e incolla i dati del tuo progetto Firebase. Le istruzioni sono nel README.'),
  ));
}

// ---------------- login / registrazione ----------------

export function authScreen(root: HTMLElement) {
  let mode: 'login' | 'register' = 'login';
  const user = h('input', { class: 'input', placeholder: 'Username', autocomplete: 'username', autocapitalize: 'off', spellcheck: false, maxLength: 16 });
  const pass = h('input', { class: 'input', type: 'password', placeholder: 'Password (min. 6 caratteri)', autocomplete: 'current-password' });
  const err = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' });
  const switcher = h('button', { class: 'link', type: 'button' });
  const title = h('h1', {});

  const paint = () => {
    title.textContent = mode === 'login' ? 'Bentornato' : 'Crea il tuo account';
    submit.textContent = mode === 'login' ? 'Entra' : 'Registrati';
    switcher.textContent = mode === 'login' ? 'Non hai un account? Registrati' : 'Hai già un account? Entra';
    pass.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    err.textContent = '';
  };
  switcher.onclick = () => { mode = mode === 'login' ? 'register' : 'login'; paint(); };

  const form = h('form', {
    class: 'auth-form',
    onsubmit: async (e: Event) => {
      e.preventDefault();
      err.textContent = '';
      const u = user.value.trim();
      if (mode === 'register' && !USERNAME_RE.test(u)) { err.textContent = 'Username: 3-16 caratteri, solo lettere, numeri e _'; return; }
      submit.disabled = true;
      try {
        if (mode === 'login') await login(u, pass.value);
        else await register(u, pass.value);
        go('/');
      } catch (ex: any) {
        err.textContent = ex.message;
      } finally {
        submit.disabled = false;
      }
    },
  }, title, h('p', { class: 'muted' }, 'Un solo account per tutti i giochi e tutte le classifiche.'), user, pass, err, submit, switcher);

  paint();
  root.replaceChildren(h('div', { class: 'auth-wrap' }, h('div', { class: 'auth-logo' }, '🎲'), h('div', { class: 'card' }, form)));
  user.focus();
}

// ---------------- menu giochi ----------------

export function menuScreen(root: HTMLElement) {
  const cards = GAMES.map((g) => h(g.comingSoon ? 'div' : 'a', {
    class: `game-card${g.comingSoon ? ' soon' : ''}`,
    href: g.comingSoon ? undefined : `#/g/${g.id}`,
  },
  h('div', { class: 'game-emoji' }, g.emoji),
  h('div', { class: 'game-info' }, h('h2', {}, g.name), h('p', {}, g.tagline)),
  g.comingSoon ? h('span', { class: 'badge' }, 'In arrivo') : h('span', { class: 'chev' }, '›')));

  const codeInput = h('input', { class: 'input code-input', placeholder: 'CODICE', maxLength: 5, autocapitalize: 'characters', spellcheck: false });
  codeInput.oninput = () => { codeInput.value = normalizeCode(codeInput.value); };
  const join = h('form', { class: 'join-row', onsubmit: (e: Event) => { e.preventDefault(); if (codeInput.value.length === 5) go(`/r/${codeInput.value}`); } },
    codeInput, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Entra'));

  const champ = h('a', { class: 'card champ-card', href: '#/classifiche' }, h('span', { class: 'champ-ico' }, '🏆'), h('div', {}, h('b', {}, `Campione di ${monthName(monthKey())}`), h('small', { class: 'muted' }, 'Carico la classifica…')), h('span', { class: 'chev' }, '›'));
  void loadPeriod(monthKey()).then((p) => {
    const c = champions(p);
    const top = c[0];
    const meU = me();
    const mine = c.findIndex((x) => x.uid === meU?.uid);
    (champ.querySelector('small') as HTMLElement).textContent = top
      ? `${top.name} con ${top.pts} punti${mine >= 0 ? ` · tu sei ${mine + 1}°` : ' · gioca per entrare in classifica!'}`
      : 'Nessuno in classifica: gioca per essere il primo!';
  }).catch(() => undefined);

  root.replaceChildren(shell(
    champ,
    h('section', {},
      h('h1', { class: 'page-title' }, 'Scegli un gioco'),
      h('div', { class: 'game-grid' }, ...cards)),
    h('section', { class: 'card join-card' }, h('h3', {}, 'Hai un codice stanza?'), join),
  ));
}

// ---------------- impostazioni (riusate in pagina gioco e lobby) ----------------

function settingsEditor(game: GameModule, settings: Settings, maxPlayers: number, onChange: (s: Settings, max: number) => void, editable = true) {
  const box = h('div', { class: 'settings' });
  const paint = () => {
    const rows = game.settingsFields.map((f) => h('div', { class: 'setting' },
      h('span', { class: 'setting-label' }, f.label),
      h('div', { class: 'chips' }, ...f.options.map((o) => h('button', {
        class: `chip${settings[f.key] === o.value ? ' on' : ''}`, disabled: !editable, type: 'button',
        onclick: () => { settings = { ...settings, [f.key]: o.value }; onChange(settings, maxPlayers); paint(); },
      }, o.label)))));
    const lo = Math.max(2, game.minPlayers ?? 2);
    const maxOpts = Array.from({ length: game.maxPlayers - lo + 1 }, (_, i) => i + lo);
    rows.push(h('div', { class: 'setting' },
      h('span', { class: 'setting-label' }, 'Giocatori max'),
      h('div', { class: 'chips' }, ...maxOpts.map((n) => h('button', {
        class: `chip${maxPlayers === n ? ' on' : ''}`, disabled: !editable, type: 'button',
        onclick: () => { maxPlayers = n; onChange(settings, maxPlayers); paint(); },
      }, String(n))))));
    box.replaceChildren(...rows);
  };
  paint();
  return box;
}

// ---------------- pagina del singolo gioco ----------------

export function gameScreen(root: HTMLElement, gameId: string) {
  const game = getGame(gameId);
  if (!game || game.comingSoon) { go('/'); return; }
  let settings = { ...game.defaultSettings };
  let maxPlayers = game.roomOnly ? game.maxPlayers : Math.min(4, game.maxPlayers);
  const create = h('button', { class: 'btn btn-primary btn-block' }, 'Crea stanza e invita');
  create.onclick = async () => {
    create.disabled = true;
    try {
      const code = await createRoom(me()!, game.id, settings, maxPlayers);
      go(`/r/${code}`);
    } catch (e: any) { toast(e.message, 'error'); create.disabled = false; }
  };

  const board = h('section', { class: 'card mini-board' }, h('h3', {}, `🏆 Classifica di ${monthName(monthKey())}`), h('p', { class: 'muted small' }, 'Carico…'));
  root.replaceChildren(shell(
    h('a', { class: 'back', href: '#/' }, '‹ Tutti i giochi'),
    h('div', { class: 'game-hero' }, h('div', { class: 'game-emoji xl' }, game.emoji), h('div', {}, h('h1', {}, game.name), h('p', { class: 'muted' }, game.tagline))),
    h('div', { class: 'two-col' },
      h('section', { class: 'card' },
        h('h3', {}, 'Impostazioni'),
        settingsEditor(game, settings, maxPlayers, (s, m) => { settings = s; maxPlayers = m; })),
      h('section', { class: 'card actions' },
        game.roomOnly ? null : h('button', { class: 'btn btn-secondary btn-block', onclick: () => go(`/g/${game.id}/solo?${encodeSettings(settings)}`) }, 'Gioca da solo'),
        create,
        h('p', { class: 'muted small' }, game.roomOnly
          ? `Si gioca solo in stanza, da ${game.minPlayers ?? 2} a ${game.maxPlayers} giocatori: crea la stanza e manda il codice agli amici.`
          : 'Crei una stanza con un codice: lo mandi agli amici e la partita parte quando vuoi tu.'))),
    board,
  ));
  void fillMiniBoard(board, game);
}

const encodeSettings = (s: Settings) => new URLSearchParams(Object.entries(s).map(([k, v]) => [k, String(v)])).toString();
function decodeSettings(game: GameModule, query: string): Settings {
  const p = new URLSearchParams(query);
  const out: Settings = { ...game.defaultSettings };
  for (const f of game.settingsFields) {
    const raw = p.get(f.key);
    const opt = f.options.find((o) => String(o.value) === raw);
    if (opt) out[f.key] = opt.value;
  }
  return out;
}

// ---------------- partita da solo ----------------

export function soloScreen(root: HTMLElement, gameId: string, query: string): Cleanup {
  const game = getGame(gameId);
  if (!game || game.comingSoon) { go('/'); return; }
  if (game.roomOnly) { go(`/g/${game.id}`); return; }
  const settings = decodeSettings(game, query);
  const u = me()!;
  const player: PlayerInfo = { uid: u.uid, name: u.name, color: PLAYER_COLORS[0] };
  const stage = h('div', { class: 'stage' });
  const overlay = h('div', { class: 'overlay hidden' });
  let inst: GameInstance | null = null;

  const run = () => {
    inst?.destroy();
    stage.replaceChildren();
    overlay.classList.add('hidden');
    inst = game.start({
      container: stage, settings, mode: 'solo', me: player, players: [player], seed: newSeed(),
      publish: () => {}, onPeers: () => () => {}, serverNow,
      finish: (r: GameResult) => {
        void recordResult(u.uid, u.name, game.id, r).then((rec) => { if (rec) toast('🏆 Nuovo record personale del mese!'); });
        overlay.replaceChildren(h('div', { class: 'card result-card' },
          h('p', { class: 'muted' }, 'Risultato'),
          h('div', { class: 'result-big' }, r.label),
          h('div', { class: 'row' },
            h('button', { class: 'btn btn-primary', onclick: run }, 'Rigioca'),
            h('button', { class: 'btn btn-ghost', onclick: () => go(`/g/${game.id}`) }, 'Esci'))));
        setTimeout(() => overlay.classList.remove('hidden'), 900);
      },
    });
  };

  root.replaceChildren(h('div', { class: 'play' },
    h('div', { class: 'play-bar' },
      h('a', { class: 'btn btn-ghost btn-sm', href: `#/g/${game.id}` }, '‹ Esci'),
      h('span', { class: 'play-title' }, `${game.emoji} ${game.name} · ${game.describeSettings(settings)}`),
      h('span', {})),
    stage, overlay));
  run();
  return () => inst?.destroy();
}

// ---------------- stanza ----------------

export function roomScreen(root: HTMLElement, rawCode: string): Cleanup {
  const code = normalizeCode(rawCode);
  const u = me()!;
  let stop: (() => void) | null = null;
  let inst: GameInstance | null = null;
  let instRound = -1;
  const playedRounds = new Set<number>();
  let game: GameModule | undefined;
  let last: RoomView | null = null;
  let tick = 0;
  let leaving = false;
  const stage = h('div', { class: 'stage' });
  let shownStatus = '';

  root.replaceChildren(shell(h('p', { class: 'muted center' }, 'Entro nella stanza…')));

  const exit = async (msg?: string) => {
    if (leaving) return;
    leaving = true;
    const gid = game?.id;
    stop?.();
    inst?.destroy(); inst = null;
    await leaveRoom(u, last, code);
    if (msg) toast(msg);
    go(gid ? `/g/${gid}` : '/');
  };

  const colorOf = (view: RoomView, uid: string) => PLAYER_COLORS[Math.max(0, view.players.findIndex((p) => p.uid === uid)) % PLAYER_COLORS.length];

  function render(view: RoomView) {
    const isHost = view.state.hostUid === u.uid;
    const s = view.state.status;
    const amIn = view.players.some((p) => p.uid === u.uid);
    if (!amIn) { exit('Non sei più nella stanza.'); return; }
    if (s === 'closed') { exit('La stanza è stata chiusa.'); return; }

    // partita in corso: creo il gioco una volta per round e non lo ricreo ad ogni aggiornamento
    if (s === 'playing') {
      const iPlay = participants(view).some((p) => p.uid === u.uid);
      if (iPlay && instRound !== view.state.round && !playedRounds.has(view.state.round)) {
        playedRounds.add(view.state.round);
        inst?.destroy();
        stage.replaceChildren();
        instRound = view.state.round;
        const round = view.state.round;
        const players = participants(view).map((p) => ({ uid: p.uid, name: p.name, color: colorOf(view, p.uid) }));
        let lastPub = 0;
        let pending: unknown = null;
        let pubTimer = 0;
        inst = game!.start({
          container: stage, settings: view.state.settings, mode: 'room', seed: view.state.seed,
          me: players.find((p) => p.uid === u.uid)!, players,
          // al massimo ~8 aggiornamenti al secondo verso Firebase
          publish: (st) => {
            pending = st;
            const wait = 120 - (performance.now() - lastPub);
            clearTimeout(pubTimer);
            pubTimer = window.setTimeout(() => { lastPub = performance.now(); publishLive(code, round, u.uid, pending); }, Math.max(0, wait));
          },
          onPeers: (cb) => watchLive(code, round, cb),
          shared: sharedChannel(code, round),
          serverNow,
          finish: (r) => {
            submitResult(code, round, u.uid, r).catch(() => toast('Risultato non inviato, controlla la connessione', 'error'));
            void recordResult(u.uid, u.name, game!.id, r).then((rec) => { if (rec) toast('🏆 Nuovo record personale del mese!'); });
          },
        });
      }
      if (shownStatus !== 'playing') {
        shownStatus = 'playing';
        root.replaceChildren(h('div', { class: 'play' },
          h('div', { class: 'play-bar' },
            h('button', { class: 'btn btn-ghost btn-sm', onclick: () => confirm('Uscire dalla stanza?') && exit() }, '‹ Esci'),
            h('span', { class: 'play-title' }, `${game!.emoji} ${game!.name} · round ${view.state.round}`),
            h('span', { class: 'code-pill' }, code)),
          iPlay ? stage : h('div', { class: 'center-card card' }, h('h2', {}, 'Partita in corso'), h('p', { class: 'muted' }, 'Entrerai dalla prossima partita.')),
          h('div', { class: 'waitbar', id: 'waitbar' })));
      }
      const done = participants(view).filter((p) => view.results[p.uid]).length;
      const wb = root.querySelector('#waitbar');
      if (wb) wb.textContent = view.results[u.uid] ? `Hai finito! In attesa degli altri (${done}/${participants(view).length})…` : '';
      return;
    }

    // fuori dalla partita: niente gioco attivo
    inst?.destroy(); inst = null; instRound = -1;
    shownStatus = s;

    if (s === 'lobby') {
      const share = async () => {
        const url = `${location.origin}${location.pathname}#/r/${code}`;
        try {
          if (navigator.share) await navigator.share({ title: `${game!.name} – stanza ${code}`, url });
          else { await navigator.clipboard.writeText(url); toast('Link copiato'); }
        } catch { /* annullato */ }
      };
      root.replaceChildren(shell(
        h('div', { class: 'lobby-head' },
          h('div', {}, h('p', { class: 'muted' }, `${game!.emoji} ${game!.name}`), h('h1', {}, 'Stanza ', h('span', { class: 'code' }, code))),
          h('button', { class: 'btn btn-secondary', onclick: share }, 'Invita')),
        h('div', { class: 'two-col' },
          h('section', { class: 'card' },
            h('h3', {}, `Giocatori ${view.players.length}/${view.state.maxPlayers}`),
            h('ul', { class: 'players' }, ...view.players.map((p) => h('li', { class: p.online ? '' : 'offline' },
              h('span', { class: 'dot', style: { background: colorOf(view, p.uid) } }),
              h('span', { class: 'pname' }, p.name),
              p.uid === view.state.hostUid ? h('span', { class: 'badge' }, 'host') : null,
              !p.online ? h('span', { class: 'muted small' }, 'offline') : null)))),
          h('section', { class: 'card' },
            h('h3', {}, 'Impostazioni'),
            settingsEditor(game!, view.state.settings, view.state.maxPlayers, (st, m) => updateSettings(code, st, m), isHost),
            isHost
              ? (view.players.length < (game!.minPlayers ?? 1)
                ? h('button', { class: 'btn btn-primary btn-block', disabled: true }, `Servono almeno ${game!.minPlayers} giocatori (${view.players.length})`)
                : h('button', { class: 'btn btn-primary btn-block', onclick: () => startRound(code) }, view.players.length > 1 ? 'Inizia partita' : 'Inizia (sei solo)'))
              : h('p', { class: 'muted center' }, "Aspetta che l'host faccia partire la partita."))),
        h('button', { class: 'btn btn-ghost', onclick: () => exit() }, 'Esci dalla stanza'),
      ));
      return;
    }

    if (s === 'ended') {
      const rows = ranking(view, game!.better);
      const countdown = h('span', { class: 'countdown' });
      const paintCountdown = () => {
        const left = Math.max(0, Math.ceil(((view.state.choiceDeadline ?? 0) - serverNow()) / 1000));
        countdown.textContent = String(left);
        countdown.style.setProperty('--p', String(left / CHOICE_SECONDS));
      };
      paintCountdown();
      clearInterval(tick);
      tick = window.setInterval(paintCountdown, 250);

      root.replaceChildren(shell(
        h('section', { class: 'card results' },
          h('h1', {}, 'Classifica'),
          h('ol', { class: 'ranking' }, ...rows.map((r, i) => h('li', { class: r.player.uid === u.uid ? 'me' : '' },
            h('span', { class: 'pos' }, r.result ? ['🥇', '🥈', '🥉'][i] ?? `${i + 1}°` : '–'),
            h('span', { class: 'dot', style: { background: colorOf(view, r.player.uid) } }),
            h('span', { class: 'pname' }, r.player.name),
            h('span', { class: 'score' }, r.result?.label ?? 'non ha finito'))))),
        h('section', { class: 'card choice' },
          h('div', { class: 'choice-head' }, countdown,
            h('p', {}, isHost ? 'Cosa facciamo? Se non scegli, la stanza si chiude.' : "L'host sta scegliendo cosa fare…")),
          isHost && h('div', { class: 'choice-btns' },
            h('button', {
              class: 'btn btn-primary', disabled: view.players.filter((p) => p.online).length < (game!.minPlayers ?? 1),
              onclick: () => startRound(code),
            }, 'Nuova partita'),
            h('button', { class: 'btn btn-secondary', onclick: () => backToLobby(code) }, 'Cambia impostazioni'),
            h('button', { class: 'btn btn-ghost', onclick: () => closeRoom(code) }, 'Chiudi stanza'))),
        !isHost && h('button', { class: 'btn btn-ghost', onclick: () => exit() }, 'Esci dalla stanza'),
      ));
    }
  }

  (async () => {
    try {
      const gid = await joinRoom(u, code);
      game = getGame(gid);
      if (!game) throw new Error('Gioco sconosciuto.');
      stop = watchRoom(u, code, gid, (v) => {
        if (v && v.state.status !== 'ended') clearInterval(tick);
        if (!v) { exit('La stanza è stata chiusa.'); return; }
        last = v;
        render(v);
      });
    } catch (e: any) {
      toast(e.message, 'error');
      go('/');
    }
  })();

  return () => {
    clearInterval(tick);
    stop?.();
    inst?.destroy();
    // uscita con "indietro" del browser: esco dalla stanza
    if (!leaving) { leaving = true; leaveRoom(u, last, code); }
  };
}

// ---------------- classifiche ----------------

const medal = (i: number) => ['🥇', '🥈', '🥉'][i] ?? `${i + 1}°`;

function boardList(v: Record<string, import('../core/leaderboard').LbEntry>, limit: number, myUid?: string) {
  const rows = rankVariant(v);
  const shown = rows.slice(0, limit);
  const mine = rows.findIndex((r) => r.uid === myUid);
  const items = shown.map((r, i) => h('li', { class: r.uid === myUid ? 'me' : '' },
    h('span', { class: 'pos' }, medal(i)), h('span', { class: 'pname' }, r.e.name), h('span', { class: 'score' }, formatEntry(r.e))));
  if (mine >= limit) items.push(h('li', { class: 'me' }, h('span', { class: 'pos' }, `${mine + 1}°`), h('span', { class: 'pname' }, rows[mine].e.name), h('span', { class: 'score' }, formatEntry(rows[mine].e))));
  return h('ol', { class: 'ranking compact' }, ...items);
}

async function fillMiniBoard(box: HTMLElement, game: GameModule) {
  try {
    const p = await loadPeriod(monthKey());
    const variants = p[game.id] ?? {};
    const keys = Object.keys(variants);
    const u = me();
    box.replaceChildren(h('h3', {}, `🏆 Classifica di ${monthName(monthKey())}`),
      ...(keys.length ? keys.map((k) => h('div', { class: 'board-variant' }, h('small', { class: 'muted' }, k), boardList(variants[k], 5, u?.uid)))
        : [h('p', { class: 'muted small' }, 'Ancora nessun risultato questo mese: inizia tu!')]),
      h('a', { class: 'link small', href: '#/classifiche' }, 'Tutte le classifiche ›'));
  } catch { box.remove(); }
}

export function leaderboardScreen(root: HTMLElement, query: string): Cleanup {
  const tab = new URLSearchParams(query).get('p') ?? 'mese';
  const period = tab === 'scorso' ? monthKey(undefined, -1) : tab === 'sempre' ? 'sempre' : monthKey();
  const title = tab === 'sempre' ? 'Di sempre' : `${monthName(period).replace(/^./, (c) => c.toUpperCase())}`;
  const tabs = h('div', { class: 'tabs' }, ...[['mese', 'Questo mese'], ['scorso', 'Mese scorso'], ['sempre', 'Di sempre']].map(([k, l]) =>
    h('a', { class: `tab${k === tab ? ' on' : ''}`, href: `#/classifiche?p=${k}` }, l)));
  const body = h('div', { class: 'lb-body' }, h('p', { class: 'muted' }, 'Carico le classifiche…'));
  root.replaceChildren(shell(
    h('a', { class: 'back', href: '#/' }, '‹ Tutti i giochi'),
    h('h1', { class: 'page-title' }, '🏆 Classifiche'),
    tabs, body));
  const u = me();
  void loadPeriod(period).then((p: LbPeriod) => {
    const champs = champions(p);
    const champBox = h('section', { class: 'card champ-board' },
      h('h2', {}, tab === 'sempre' ? '👑 Re di tutti i giochi' : `👑 Campione — ${title}`),
      h('p', { class: 'muted small' }, 'In ogni classifica il 1° prende 10 punti, il 2° 7, il 3° 5, il 4° 3, il 5° 2, gli altri 1.'),
      champs.length ? h('ol', { class: 'ranking' }, ...champs.slice(0, 10).map((c, i) => h('li', { class: c.uid === u?.uid ? 'me' : '' },
        h('span', { class: 'pos' }, medal(i)), h('span', { class: 'pname' }, c.name), h('span', { class: 'muted small' }, c.firsts ? `${c.firsts}× primo` : ''), h('span', { class: 'score' }, `${c.pts} pt`))))
        : h('p', {}, 'Ancora nessuna partita in questo periodo.'));
    const gameCards = GAMES.filter((g) => !g.comingSoon && p[g.id]).map((g) => h('section', { class: 'card lb-game' },
      h('h3', {}, `${g.emoji} ${g.name}`),
      ...Object.entries(p[g.id]).map(([variant, v]) => h('div', { class: 'board-variant' }, h('small', { class: 'muted' }, variant), boardList(v, 10, u?.uid)))));
    body.replaceChildren(champBox, h('div', { class: 'lb-grid' }, ...gameCards));
  }).catch(() => body.replaceChildren(h('p', { class: 'form-error' }, 'Non riesco a caricare le classifiche.')));
}
