import type { GameModule } from './types';
import { h } from '../ui/dom';

/** Disegna e indovina: a turno uno disegna, gli altri scrivono la parola. */
export const draw: GameModule = {
  id: 'disegna',
  name: 'Disegna e indovina',
  emoji: '🎨',
  tagline: 'Uno disegna, gli altri indovinano: più sei veloce, più punti fai',
  better: 'higher',
  minPlayers: 2,
  maxPlayers: 8,
  roomOnly: true,
  settingsFields: [
    { key: 'rounds', label: 'Giri (ognuno disegna una volta per giro)', type: 'choice', options: [{ value: 1, label: '1' }, { value: 2, label: '2' }, { value: 3, label: '3' }] },
    { key: 'time', label: 'Tempo per disegno', type: 'choice', options: [{ value: 60, label: '60 s' }, { value: 80, label: '80 s' }, { value: 100, label: '100 s' }] },
  ],
  defaultSettings: { rounds: 2, time: 80 },
  describeSettings: (s) => `${s.rounds} ${Number(s.rounds) === 1 ? 'giro' : 'giri'} · ${s.time} s`,

  start(ctx) {
    const wrap = h('div', { class: 'dr' }, h('div', { class: 'golf-loading' }, 'Preparo la lavagna…'));
    ctx.container.append(wrap);
    let destroyed = false;
    let inner: { destroy(): void } | null = null;
    import('./draw/game')
      .then(({ runDraw }) => { if (destroyed) return; wrap.replaceChildren(); inner = runDraw(ctx, wrap); })
      .catch((e) => { console.error(e); wrap.replaceChildren(h('div', { class: 'golf-loading' }, 'Impossibile caricare il gioco. Ricarica la pagina.')); });
    return { destroy() { destroyed = true; inner?.destroy(); } };
  },
};
