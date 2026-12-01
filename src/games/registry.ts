import type { GameModule } from './types';
import { reflex } from './reflex';
import { golf } from './golf';
import { traitor } from './traitor';
import { pool } from './pool';
import { kart } from './kart';
import { bombs } from './bombs';
import { draw } from './draw';
import { arena } from './arena';

const soon = (id: string, name: string, emoji: string, tagline: string): GameModule => ({
  id, name, emoji, tagline, comingSoon: true,
  better: 'lower', maxPlayers: 6, settingsFields: [], defaultSettings: {},
  describeSettings: () => '',
  start: () => { throw new Error('Gioco non ancora disponibile'); },
});

/** Per aggiungere un gioco: crea il modulo in src/games/ e mettilo qui. */
export const GAMES: GameModule[] = [
  golf,
  arena,
  traitor,
  pool,
  kart,
  bombs,
  draw,
  soon('serpenti', 'Serpenti in arena', '🐍', 'Mangia, cresci e non sbattere'),
  reflex,
];

export const getGame = (id: string) => GAMES.find((g) => g.id === id);
