import type { GameModule } from './types';
import { h } from '../ui/dom';

/** Rissa in arena: tutti contro tutti con eroi diversi, l'ultimo in piedi vince. */
export const arena: GameModule = {
  id: 'rissa',
  name: 'Rissa in arena',
  emoji: '⚔️',
  tagline: "4 eroi, super mosse e gas che si stringe: l'ultimo in piedi vince",
  better: 'higher',
  maxPlayers: 8,
  settingsFields: [],
  defaultSettings: {},
  describeSettings: () => 'tutti contro tutti',

  start(ctx) {
    const wrap = h('div', { class: 'ar' }, h('div', { class: 'golf-loading' }, 'Preparo l’arena…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./arena/game')
      .then(({ runArena }) => { if (destroyed) return; wrap.replaceChildren(); inner = runArena(ctx, wrap); })
      .catch((e) => { console.error(e); wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')); });
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
