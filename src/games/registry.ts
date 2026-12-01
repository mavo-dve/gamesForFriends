import type { GameModule } from './types';
import { reflex } from './reflex';

const soon = (id: string, name: string, emoji: string, tagline: string): GameModule => ({
  id, name, emoji, tagline, comingSoon: true,
  better: 'lower', maxPlayers: 6, settingsFields: [], defaultSettings: {},
  describeSettings: () => '',
  start: () => { throw new Error('Gioco non ancora disponibile'); },
});

/** Per aggiungere un gioco: crea il modulo in src/games/ e mettilo qui. */
export const GAMES: GameModule[] = [
  soon('golf', 'Minigolf', '⛳', 'Buche con ostacoli, chi fa meno colpi'),
  soon('biliardo', 'Biliardo', '🎱', 'Stecca, sponde e buche'),
  reflex,
];

export const getGame = (id: string) => GAMES.find((g) => g.id === id);
