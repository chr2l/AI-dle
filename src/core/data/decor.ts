// Decorations of the countries (GDD §24.4): one small object unlocked by the
// first visit, one monument unlocked by finishing the country's research.
import type { CountryId } from '../types';

export type DecorKind = `decor_${CountryId}`;
export type MonumentKind = `monument_${CountryId}`;

const NAMES: Record<CountryId, { decor: [string, string]; monument: [string, string] }> = {
  melodia: { decor: ['Enceinte géante', '🔊'], monument: ['Guitare monumentale', '🎸'] },
  tropicalia: { decor: ['Palmier', '🌴'], monument: ['Grand totem', '🗿'] },
  gourmandie: { decor: ['Sucette', '🍭'], monument: ['Pièce montée', '🎂'] },
  bitopia: { decor: ['Borne néon', '👾'], monument: ['Portail numérique', '🌀'] },
  givrebourg: { decor: ['Sapin enneigé', '🎄'], monument: ['Palais de glace', '🧊'] },
  desolande: { decor: ['Cactus', '🌵'], monument: ['Dinosaure de ferraille', '🦖'] },
  nuagelande: { decor: ['Nuage en pot', '☁️'], monument: ['Arche céleste', '🌈'] },
  infernia: { decor: ['Brasero', '🔥'], monument: ['Portail des enfers', '👹'] },
};

const RING: Record<CountryId, number> = { melodia: 1, tropicalia: 1, gourmandie: 2, bitopia: 2, givrebourg: 3, desolande: 3, nuagelande: 4, infernia: 4 };
const IDS = Object.keys(NAMES) as CountryId[];

export interface CountryDecor {
  name: string;
  emoji: string;
  element: CountryId;
  monument: boolean;
  price: number;
}

export const COUNTRY_DECOR = Object.fromEntries(
  IDS.flatMap((id) => {
    const [d, m] = [NAMES[id].decor, NAMES[id].monument];
    return [
      [`decor_${id}`, { name: d[0], emoji: d[1], element: id, monument: false, price: 1200 * 2 ** (RING[id] - 1) }],
      [`monument_${id}`, { name: m[0], emoji: m[1], element: id, monument: true, price: 40_000 * 5 ** (RING[id] - 1) }],
    ];
  }),
) as Record<DecorKind | MonumentKind, CountryDecor>;

export const DECOR_KINDS = IDS.map((id) => `decor_${id}` as DecorKind);
export const MONUMENT_KINDS = IDS.map((id) => `monument_${id}` as MonumentKind);

/** Colors the player can paint the floor with, one tile at a time. */
export const FLOOR_PAINTS: { id: string; name: string; color: string }[] = [
  { id: 'rouge', name: 'Tapis rouge', color: '#d7443e' },
  { id: 'or', name: 'Dallage doré', color: '#f2c14e' },
  { id: 'bleu', name: 'Mosaïque bleue', color: '#4a8fe0' },
  { id: 'menthe', name: 'Gazon menthe', color: '#6fd6a8' },
  { id: 'rose', name: 'Carrelage rose', color: '#f29ac0' },
  { id: 'violet', name: 'Moquette violette', color: '#9b6bd8' },
  { id: 'bois', name: 'Parquet', color: '#b9824f' },
  { id: 'marbre', name: 'Marbre blanc', color: '#f1eee6' },
  { id: 'nuit', name: 'Dalle nuit', color: '#3a3f5c' },
];
export const PAINT_BY_ID = Object.fromEntries(FLOOR_PAINTS.map((p) => [p.id, p]));
