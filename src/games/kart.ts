import type { GameModule } from './types';
import { h } from '../ui/dom';

/** Corsa di kart 3D: gara in tempo reale con derapate, turbo e casse oggetto. */
export const kart: GameModule = {
  id: 'kart',
  name: 'Corsa di kart 3D',
  emoji: '🏎️',
  tagline: 'Derapa, carica il turbo e taglia il traguardo per primo',
  better: 'lower',
  maxPlayers: 8,
  settingsFields: [
    { key: 'track', label: 'Pista', type: 'choice', options: [{ value: 'lago', label: 'Lungolago' }, { value: 'canyon', label: 'Canyon rosso' }] },
    { key: 'laps', label: 'Giri', type: 'choice', options: [{ value: 2, label: '2' }, { value: 3, label: '3' }, { value: 5, label: '5' }] },
  ],
  defaultSettings: { track: 'lago', laps: 3 },
  describeSettings: (s) => `${s.track === 'canyon' ? 'Canyon rosso' : 'Lungolago'} · ${s.laps} giri`,

  start(ctx) {
    const wrap = h('div', { class: 'kart' }, h('div', { class: 'golf-loading' }, 'Scaldo i motori…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./kart/game')
      .then(({ runKart }) => { if (destroyed) return; wrap.replaceChildren(); inner = runKart(ctx, wrap); })
      .catch((e) => { console.error(e); wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')); });
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
