import type { GameModule } from './types';
import { h } from '../ui/dom';

/**
 * Infiltrato a bordo: gioco di deduzione in una base spaziale.
 * L'equipaggio fa i compiti, gli infiltrati eliminano di nascosto; alle riunioni si vota chi espellere.
 */
export const traitor: GameModule = {
  id: 'infiltrato',
  name: 'Infiltrato a bordo',
  emoji: '🛰️',
  tagline: "Base spaziale: scopri chi è l'infiltrato prima che sia tardi",
  better: 'higher',
  minPlayers: 4,
  maxPlayers: 8,
  roomOnly: true,
  settingsFields: [
    { key: 'impostors', label: 'Infiltrati', type: 'choice', options: [{ value: 1, label: '1' }, { value: 2, label: '2 (da 6 giocatori)' }] },
    { key: 'cooldown', label: 'Attesa tra eliminazioni', type: 'choice', options: [{ value: 20, label: '20 s' }, { value: 30, label: '30 s' }, { value: 45, label: '45 s' }] },
    { key: 'tasks', label: 'Compiti a testa', type: 'choice', options: [{ value: 3, label: '3' }, { value: 5, label: '5' }, { value: 7, label: '7' }] },
    { key: 'discussion', label: 'Tempo per discutere e votare', type: 'choice', options: [{ value: 60, label: '60 s' }, { value: 90, label: '90 s' }, { value: 120, label: '120 s' }] },
  ],
  defaultSettings: { impostors: 1, cooldown: 30, tasks: 5, discussion: 90 },
  describeSettings: (s) => `${s.impostors} infiltrat${Number(s.impostors) > 1 ? 'i' : 'o'} · ${s.tasks} compiti`,

  start(ctx) {
    const wrap = h('div', { class: 'tt' }, h('div', { class: 'tt-msg' }, 'Preparo la base…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./traitor/game')
      .then(({ runTraitor }) => { if (destroyed) return; wrap.replaceChildren(); inner = runTraitor(ctx, wrap); })
      .catch(() => wrap.replaceChildren(h('div', { class: 'tt-msg' }, 'Impossibile caricare il gioco. Ricarica la pagina.')));
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
