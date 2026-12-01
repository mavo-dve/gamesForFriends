import type { GameModule } from './types';
import { h } from '../ui/dom';

/** Arena delle bombe: tutti contro tutti, l'ultimo rimasto vince. */
export const bombs: GameModule = {
  id: 'bombe',
  name: 'Arena delle bombe',
  emoji: '💣',
  tagline: "Bombe a catena e potenziamenti: l'ultimo in piedi vince",
  better: 'higher',
  maxPlayers: 8,
  settingsFields: [
    { key: 'sudden', label: 'Morte improvvisa dopo', type: 'choice', options: [{ value: 60, label: '1 min' }, { value: 90, label: '1:30' }, { value: 120, label: '2 min' }] },
  ],
  defaultSettings: { sudden: 90 },
  describeSettings: (s) => `morte improvvisa dopo ${Number(s.sudden) >= 120 ? '2 min' : Number(s.sudden) >= 90 ? '1:30' : '1 min'}`,

  start(ctx) {
    const wrap = h('div', { class: 'bm' }, h('div', { class: 'golf-loading' }, 'Preparo l’arena…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./bombs/game')
      .then(({ runBombs }) => { if (destroyed) return; wrap.replaceChildren(); inner = runBombs(ctx, wrap); })
      .catch((e) => { console.error(e); wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')); });
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
