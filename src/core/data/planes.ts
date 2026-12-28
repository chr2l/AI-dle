import type { CountryId, Rarity, StatKey } from '../types';

export interface PlaneModel {
  id: string;
  name: string;
  speed: number;
  capacity: number;
  range: number;
  comfort: number;
  reliability: number;
  slots: number;
  price: number;
  level: number;
  /** Voxel silhouette parameters for the renderer. */
  shape: { length: number; wingspan: number; engines: number; body: number; form?: PlaneForm };
  color: string;
  rarity: Rarity;
  /** Countries it feels at home in: +25 % tickets and resources there. Empty = no preference. */
  elements: CountryId[];
  /** Bought, built from 10 parts found on flights, or crossed at the workshop from two countries' planes. */
  source: 'concession' | 'pieces' | 'atelier';
  /** Runway length it needs, in tiles. */
  runway: 12 | 15 | 18;
}

export type PlaneForm = 'biplan' | 'delta' | 'ballon' | 'hydravion';

/** Shared traits of the five neutral planes. */
const NEUTRAL = { elements: [] as CountryId[], source: 'concession' as const };
type Row = [
  id: string, name: string, elements: CountryId[], rarity: Rarity, level: number, price: number,
  stats: [speed: number, capacity: number, range: number, comfort: number, reliability: number, slots: number],
  shape: [length: number, wingspan: number, engines: number, body: number, form?: PlaneForm], color: string, runway: 12 | 15 | 18,
];
const rows = (source: PlaneModel['source'], list: Row[]): PlaneModel[] =>
  list.map(([id, name, elements, rarity, level, price, st, sh, color, runway]) => ({
    id, name, elements, rarity, level, price, source, color, runway,
    speed: st[0], capacity: st[1], range: st[2], comfort: st[3], reliability: st[4], slots: st[5],
    shape: { length: sh[0], wingspan: sh[1], engines: sh[2], body: sh[3], form: sh[4] },
  }));

export const PLANE_MODELS: PlaneModel[] = [
  {
    id: 'coucou', name: 'Coucou', speed: 300, capacity: 8, range: 800, comfort: 1, reliability: 50,
    slots: 1, price: 0, level: 1, shape: { length: 5, wingspan: 7, engines: 1, body: 1 }, color: '#ffd23f',
    ...NEUTRAL, rarity: 'C', runway: 12,
  },
  {
    id: 'libellule', name: 'Libellule', speed: 450, capacity: 16, range: 1800, comfort: 2, reliability: 55,
    slots: 1, price: 5000, level: 3, shape: { length: 7, wingspan: 9, engines: 2, body: 1 }, color: '#2ec4a6',
    ...NEUTRAL, rarity: 'C', runway: 12,
  },
  {
    id: 'albatros', name: 'Albatros', speed: 600, capacity: 30, range: 3500, comfort: 3, reliability: 60,
    slots: 2, price: 40000, level: 6, shape: { length: 9, wingspan: 11, engines: 2, body: 2 }, color: '#ffffff',
    ...NEUTRAL, rarity: 'R', runway: 12,
  },
  {
    id: 'baleine', name: 'Baleine', speed: 800, capacity: 60, range: 6000, comfort: 3, reliability: 65,
    slots: 2, price: 250000, level: 10, shape: { length: 11, wingspan: 13, engines: 4, body: 2 }, color: '#3fa7ff',
    ...NEUTRAL, rarity: 'R', runway: 15,
  },
  {
    id: 'colibri', name: 'Colibri Jet', speed: 950, capacity: 12, range: 8000, comfort: 8, reliability: 70,
    slots: 3, price: 1200000, level: 14, shape: { length: 8, wingspan: 8, engines: 2, body: 1 }, color: '#ff6fb5',
    ...NEUTRAL, rarity: 'E', runway: 12,
  },
  // One plane per country at the dealership, once the country is discovered.
  ...rows('concession', [
    ['diapason', 'Diapason', ['melodia'], 'R', 4, 9000, [480, 18, 1500, 4, 55, 1], [7, 8, 2, 1, 'biplan'], '#c86bfa', 12],
    ['pelican', 'Pélican', ['tropicalia'], 'R', 4, 12_000, [440, 24, 1700, 3, 58, 1], [7, 10, 2, 2, 'hydravion'], '#ffcf5c', 12],
    ['croissant', 'Croissant volant', ['gourmandie'], 'R', 7, 70_000, [620, 28, 3000, 6, 60, 2], [8, 11, 2, 2], '#e0a04f', 12],
    ['modem', 'Modem 56', ['bitopia'], 'R', 8, 100_000, [780, 24, 3200, 3, 65, 2], [9, 9, 2, 1, 'delta'], '#3fa7ff', 12],
    ['rafistol', 'Rafistol', ['desolande'], 'R', 10, 200_000, [680, 56, 4600, 2, 45, 2], [10, 12, 4, 2], '#b8a07a', 15],
    ['pingouin', 'Pingouin', ['givrebourg'], 'R', 10, 320_000, [720, 44, 5000, 4, 72, 2], [9, 10, 2, 2], '#e8f6ff', 15],
    ['cumulus', 'Cumulus', ['nuagelande'], 'R', 14, 1_500_000, [900, 40, 8500, 7, 70, 3], [9, 12, 2, 2, 'biplan'], '#f4f0ff', 15],
    ['fournaise', 'Fournaise', ['infernia'], 'R', 14, 1_800_000, [1150, 36, 8000, 4, 60, 3], [10, 10, 2, 1, 'delta'], '#7a1630', 15],
  ]),
  // One plane per country built from the parts found there.
  ...rows('pieces', [
    ['disco', 'Disco Jet', ['melodia'], 'E', 5, 20_000, [620, 22, 2400, 6, 60, 2], [8, 9, 2, 1, 'delta'], '#ff6fb5', 12],
    ['toucan', 'Toucan', ['tropicalia'], 'E', 5, 25_000, [560, 30, 2600, 5, 62, 2], [8, 12, 2, 2, 'hydravion'], '#1d8a6e', 12],
    ['macaron', 'Macaron Express', ['gourmandie'], 'E', 8, 130_000, [760, 36, 4200, 8, 66, 2], [8, 11, 2, 3], '#ff9ab0', 12],
    ['octobit', 'Supersonique 8-bit', ['bitopia'], 'E', 9, 180_000, [1000, 20, 4500, 5, 68, 2], [11, 8, 4, 1, 'delta'], '#1b1f5e', 15],
    ['yeti', 'Yéti Cargo', ['givrebourg'], 'E', 11, 450_000, [800, 70, 6500, 4, 76, 2], [11, 13, 4, 3], '#a8e6ff', 18],
    ['vautour', 'Vautour', ['desolande'], 'E', 11, 400_000, [900, 50, 6500, 3, 66, 3], [10, 13, 2, 2, 'delta'], '#7a5c3e', 15],
    ['zeppelin', 'Zeppelin céleste', ['nuagelande'], 'E', 14, 2_000_000, [650, 110, 9500, 9, 80, 3], [11, 9, 2, 1, 'ballon'], '#9ad5ff', 18],
    ['dragon', 'Dragon', ['infernia'], 'E', 14, 2_200_000, [1300, 44, 9500, 5, 68, 3], [11, 13, 2, 2, 'delta'], '#ff4b3a', 15],
  ]),
  // Workshop: crossing a plane of each of the two countries.
  ...rows('atelier', [
    ['samba', 'Samba', ['melodia', 'tropicalia'], 'E', 6, 40_000, [720, 34, 3600, 7, 66, 2], [9, 11, 2, 2, 'biplan'], '#ff7a59', 12],
    ['synthe', 'Synthé', ['melodia', 'bitopia'], 'E', 9, 200_000, [1050, 28, 5500, 8, 70, 3], [10, 9, 2, 1, 'delta'], '#ff4fd8', 15],
    ['pina', 'Piña Volada', ['tropicalia', 'gourmandie'], 'E', 9, 220_000, [800, 52, 5000, 9, 68, 3], [9, 13, 4, 2, 'hydravion'], '#ffe27a', 15],
    ['microondes', 'Micro-ondes', ['gourmandie', 'bitopia'], 'E', 9, 220_000, [950, 40, 5200, 8, 70, 3], [9, 10, 4, 3], '#d6d9df', 15],
    ['mammouth', 'Mammouth', ['givrebourg', 'desolande'], 'L', 12, 700_000, [850, 95, 8000, 5, 80, 3], [12, 14, 4, 3], '#8a5a3c', 18],
    ['aurore', 'Aurore boréale', ['givrebourg', 'nuagelande'], 'L', 15, 3_500_000, [1200, 60, 11_000, 11, 84, 3], [11, 14, 2, 2, 'biplan'], '#7cffcb', 18],
    ['postcombustion', 'Post-combustion', ['desolande', 'infernia'], 'L', 15, 3_500_000, [1600, 50, 11_000, 5, 76, 3], [12, 10, 4, 1, 'delta'], '#4a4a52', 18],
    ['hardrock', 'Hard Rock', ['melodia', 'infernia'], 'L', 15, 3_500_000, [1350, 60, 10_500, 10, 78, 4], [11, 12, 4, 2, 'delta'], '#2b0f1e', 18],
    ['orage', 'Grand Orage', ['nuagelande', 'infernia'], 'L', 16, 5_000_000, [1400, 85, 12_000, 9, 82, 4], [12, 14, 4, 2, 'ballon'], '#6c6fb5', 18],
  ]),
];

export const PLANE_BY_ID = Object.fromEntries(PLANE_MODELS.map((p) => [p.id, p])) as Record<string, PlaneModel>;

export const STAT_INFO: Record<StatKey, { name: string; emoji: string; unit: string }> = {
  speed: { name: 'Vitesse', emoji: '💨', unit: 'km/h' },
  capacity: { name: 'Capacité', emoji: '👥', unit: 'pl.' },
  range: { name: 'Autonomie', emoji: '🗺️', unit: 'km' },
  comfort: { name: 'Confort', emoji: '🛋️', unit: '' },
  reliability: { name: 'Fiabilité', emoji: '🔧', unit: '%' },
};

export const STAT_KEYS = Object.keys(STAT_INFO) as StatKey[];
export const MAX_STAT_LEVEL = 10;

export interface ModuleDef {
  id: string;
  name: string;
  emoji: string;
  countryId: CountryId;
  desc: string;
  comfort?: number;
  speedPct?: number;
  rangePct?: number;
  reliability?: number;
  ticketPct?: number;
}

export const MODULES: ModuleDef[] = [
  { id: 'dancefloor', name: 'Dancefloor', emoji: '🪩', countryId: 'melodia', desc: '+3 confort', comfort: 3 },
  { id: 'cocktails', name: 'Bar à cocktails', emoji: '🍹', countryId: 'tropicalia', desc: '+2 confort, +10 % billets', comfort: 2, ticketPct: 0.1 },
  { id: 'cuisine', name: 'Cuisine étoilée', emoji: '👨‍🍳', countryId: 'gourmandie', desc: '+4 confort', comfort: 4 },
  { id: 'pilote_ia', name: 'Pilote IA', emoji: '🤖', countryId: 'bitopia', desc: '+10 % vitesse, +5 fiabilité', speedPct: 0.1, reliability: 5 },
  { id: 'cryo', name: 'Isolation cryo', emoji: '🧊', countryId: 'givrebourg', desc: '+10 fiabilité, +10 % autonomie', reliability: 10, rangePct: 0.1 },
  { id: 'blindage', name: 'Blindage de récup', emoji: '🛡️', countryId: 'desolande', desc: '+15 fiabilité', reliability: 15 },
  { id: 'vapeur', name: 'Moteurs à vapeur céleste', emoji: '🎈', countryId: 'nuagelande', desc: '+20 % vitesse, +20 % autonomie', speedPct: 0.2, rangePct: 0.2 },
  { id: 'reacteur', name: 'Réacteur infernal', emoji: '😈', countryId: 'infernia', desc: '+30 % vitesse, −5 fiabilité', speedPct: 0.3, reliability: -5 },
];

export const MODULE_BY_ID = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<string, ModuleDef>;

export const PLANE_COLORS = ['#ffd23f', '#2ec4a6', '#ffffff', '#3fa7ff', '#ff6fb5', '#ff7a59', '#c86bfa', '#7cffcb'];
