import type { GameModule } from './types';
import { h } from '../ui/dom';

/**
 * Biliardo 3D: palla 8 in due (stanza) oppure "pulisci il tavolo" da solo.
 * Il motore 3D si carica solo quando si gioca.
 */
export const pool: GameModule = {
  id: 'biliardo',
  name: 'Biliardo 3D',
  emoji: '🎱',
  tagline: 'Palla 8 in sfida 1 contro 1, oppure pulisci il tavolo da solo',
  better: 'lower',
  minPlayers: 2,
  maxPlayers: 2,
  settingsFields: [
    { key: 'turnTime', label: 'Tempo per tiro (in stanza)', type: 'choice', options: [{ value: 30, label: '30 s' }, { value: 45, label: '45 s' }, { value: 60, label: '60 s' }] },
  ],
  defaultSettings: { turnTime: 45 },
  describeSettings: (s) => `${s.turnTime} s a tiro`,

  start(ctx) {
    const wrap = h('div', { class: 'pool' }, h('div', { class: 'golf-loading' }, 'Preparo il tavolo…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./pool/game')
      .then(({ runPool }) => { if (destroyed) return; wrap.replaceChildren(); inner = runPool(ctx, wrap); })
      .catch(() => wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')));
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
