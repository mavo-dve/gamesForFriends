import type { GameModule } from './types';
import { h } from '../ui/dom';

/**
 * Minigolf 3D. Il motore (three.js + fisica) è caricato solo quando si gioca,
 * così il menu resta leggero.
 */
export const golf: GameModule = {
  id: 'golf',
  name: 'Minigolf 3D',
  emoji: '⛳',
  tagline: 'Lava, fiamme, portali, trampolini e giro della morte',
  better: 'lower',
  maxPlayers: 8,
  settingsFields: [
    {
      key: 'holes', label: 'Buche', type: 'choice',
      options: [{ value: 3, label: '3' }, { value: 6, label: '6' }, { value: 9, label: '9' }, { value: 13, label: 'Tutte (13)' }],
    },
  ],
  defaultSettings: { holes: 6 },
  describeSettings: (s) => `${s.holes} buche`,

  start(ctx) {
    const wrap = h('div', { class: 'golf' }, h('div', { class: 'golf-loading' }, 'Carico il campo…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./golf3d/game')
      .then(({ runGolf3D }) => {
        if (destroyed) return;
        wrap.replaceChildren();
        inner = runGolf3D(ctx, wrap);
      })
      .catch(() => { wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')); });
    return {
      destroy() { destroyed = true; inner?.destroy(); },
    };
  },
};
