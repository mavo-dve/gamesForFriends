import type { GameModule, GameContext } from './types';
import { h } from '../ui/dom';
import { mulberry32 } from '../core/random';

/**
 * Riflessi: lo schermo diventa verde dopo un'attesa casuale, tocca il prima possibile.
 * Toccare troppo presto costa una penalità. Vince la media più bassa.
 * Le attese sono generate dal seme condiviso, quindi tutti hanno le stesse.
 */

const PENALTY = 1000;

interface Live { done: number; total: number; avg: number | null }

export const reflex: GameModule = {
  id: 'riflessi',
  name: 'Riflessi',
  emoji: '⚡',
  tagline: 'Tocca appena diventa verde',
  better: 'lower',
  maxPlayers: 8,
  settingsFields: [
    {
      key: 'rounds', label: 'Round', type: 'choice',
      options: [{ value: 3, label: '3' }, { value: 5, label: '5' }, { value: 10, label: '10' }],
    },
  ],
  defaultSettings: { rounds: 5 },
  describeSettings: (s) => `${s.rounds} round`,

  start(ctx: GameContext) {
    const total = Number(ctx.settings.rounds) || 5;
    const rand = mulberry32(ctx.seed);
    const delays = Array.from({ length: total }, () => 1200 + rand() * 3300);

    const times: number[] = [];
    let phase: 'ready' | 'wait' | 'go' | 'shown' | 'over' = 'ready';
    let goAt = 0;
    let timer = 0;

    const big = h('div', { class: 'rx-big' });
    const small = h('div', { class: 'rx-small' });
    const pad = h('button', { class: 'rx-pad', 'aria-live': 'polite' }, big, small);
    const counter = h('div', { class: 'rx-counter' });
    const peersBox = h('div', { class: 'rx-peers' });
    ctx.container.append(h('div', { class: 'rx' }, counter, pad, ctx.mode === 'room' ? peersBox : null));

    const avg = () => (times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null);

    function render(state: string, title: string, sub = '') {
      pad.dataset.state = state;
      big.textContent = title;
      small.textContent = sub;
      counter.textContent = `Round ${Math.min(times.length + 1, total)} / ${total}` + (avg() !== null ? ` · media ${avg()} ms` : '');
    }

    function publish() {
      ctx.publish({ done: times.length, total, avg: avg() } satisfies Live);
    }

    function arm() {
      phase = 'wait';
      render('wait', 'Aspetta…', 'Tocca quando diventa verde');
      timer = window.setTimeout(() => {
        phase = 'go';
        goAt = performance.now();
        render('go', 'ORA!');
      }, delays[times.length]);
    }

    function record(ms: number, msg: string, sub: string) {
      times.push(ms);
      publish();
      if (times.length >= total) {
        phase = 'over';
        const a = avg()!;
        render('over', `${a} ms`, 'Media finale');
        ctx.finish({ score: a, label: `${a} ms`, lb: { variant: `${total} round`, kind: 'best', better: 'lower', unit: 'ms' } });
        return;
      }
      phase = 'shown';
      render('shown', msg, sub);
    }

    function tap(e?: Event) {
      e?.preventDefault();
      if (phase === 'ready' || phase === 'shown') arm();
      else if (phase === 'wait') {
        clearTimeout(timer);
        record(PENALTY, 'Troppo presto!', `+${PENALTY} ms di penalità · tocca per continuare`);
      } else if (phase === 'go') {
        const ms = Math.round(performance.now() - goAt);
        record(ms, `${ms} ms`, 'Tocca per il prossimo round');
      }
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter') tap(e);
    };
    pad.addEventListener('pointerdown', tap);
    pad.addEventListener('click', (e) => e.preventDefault());
    window.addEventListener('keydown', onKey);

    render('ready', 'Tocca per iniziare', 'Poi aspetta il verde');
    publish();

    const stopPeers = ctx.onPeers((states) => {
      peersBox.replaceChildren(
        ...ctx.players
          .filter((p) => p.uid !== ctx.me.uid)
          .map((p) => {
            const s = states[p.uid] as Live | undefined;
            const txt = !s ? 'in attesa' : s.done >= s.total ? `finito · ${s.avg} ms` : `${s.done}/${s.total}` + (s.avg !== null ? ` · ${s.avg} ms` : '');
            return h('div', { class: 'rx-peer' }, h('span', { class: 'dot', style: { background: p.color } }), h('b', {}, p.name), h('span', {}, txt));
          }),
      );
    });

    return {
      destroy() {
        clearTimeout(timer);
        window.removeEventListener('keydown', onKey);
        stopPeers();
      },
    };
  },
};
