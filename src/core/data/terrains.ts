// Lands to choose from when opening a new airport (GDD §24.6). Each one has
// natural obstacles away from the starting plots, and one small advantage.
export type TerrainId = 'plaine' | 'ile' | 'montagne' | 'desert';
export type Obstacle = 'eau' | 'rocher' | 'ruine';

export interface TerrainDef {
  id: TerrainId;
  name: string;
  emoji: string;
  desc: string;
  bonus: string;
  obstacle?: Obstacle;
  /** Discount on new rooms. */
  roomCostPct?: number;
  arrivalsPct?: number;
  flightSpeedPct?: number;
  ticketPct?: number;
}

export const TERRAINS: TerrainDef[] = [
  { id: 'plaine', name: 'La plaine', emoji: '🌾', desc: 'Un grand terrain plat, sans obstacle.', bonus: 'Salles 15 % moins chères', roomCostPct: -0.15 },
  { id: 'ile', name: 'L’île', emoji: '🏝️', desc: 'Des lagons à contourner, la mer tout autour.', bonus: '+15 % d’arrivées de passagers', obstacle: 'eau', arrivalsPct: 0.15 },
  { id: 'montagne', name: 'La montagne', emoji: '🏔️', desc: 'Des rochers à contourner, de la neige alentour.', bonus: '+10 % de vitesse des vols', obstacle: 'rocher', flightSpeedPct: 0.1 },
  { id: 'desert', name: 'Le désert', emoji: '🏜️', desc: 'D’anciennes ruines à contourner, du sable à perte de vue.', bonus: '+10 % sur le prix des billets', obstacle: 'ruine', ticketPct: 0.1 },
];
export const TERRAIN_BY_ID = Object.fromEntries(TERRAINS.map((t) => [t.id, t])) as Record<TerrainId, TerrainDef>;
