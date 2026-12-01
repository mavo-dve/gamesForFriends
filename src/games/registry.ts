import type { GameModule } from './types';
import { reflex } from './reflex';
import { golf } from './golf';
import { traitor } from './traitor';
import { pool } from './pool';

const soon = (id: string, name: string, emoji: string, tagline: string): GameModule => ({
  id, name, emoji, tagline, comingSoon: true,
  better: 'lower', maxPlayers: 6, settingsFields: [], defaultSettings: {},
  describeSettings: () => '',
  start: () => { throw new Error('Gioco non ancora disponibile'); },
});

/** Per aggiungere un gioco: crea il modulo in src/games/ e mettilo qui. */
export const GAMES: GameModule[] = [
  golf,
  traitor,
  pool,
  soon('kart', 'Corsa di kart 3D', '🏎️', 'Gara in tempo reale con turbo e salti'),
  soon('bombe', 'Arena delle bombe', '💣', "Bombe e potenziamenti: l'ultimo rimasto vince"),
  soon('disegna', 'Disegna e indovina', '🎨', 'Uno disegna, gli altri indovinano'),
  soon('serpenti', 'Serpenti in arena', '🐍', 'Mangia, cresci e non sbattere'),
  reflex,
];

export const getGame = (id: string) => GAMES.find((g) => g.id === id);
