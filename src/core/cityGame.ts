/**
 * The flat airport inside a game (GDD §24): the layout
 * lives in `state.city`, each room points to a shop slot (`state.floors`),
 * and a room's position sets its income multiplier in `shopRate`.
 */
import {
  autoLink, autoPlaceGate, autoPlaceRoom, BUILDINGS, canBuyPlot, canPlace, completeGate, connected, footprint, gameStarterLayout, gatesInService, place, placeError,
  beautyOf, inOpenLand, PLOT, plotKey, quarters, revision, roomBonus, rotate, starsFor, suggestRoom, touching, touchLayout,
  type BuildingKind, type CityLayout, type Placed, type RoomBonus, type ShopResolver,
} from './city';
import { COUNTRY_DECOR, DECOR_KINDS, MONUMENT_KINDS, PAINT_BY_ID } from './data/decor';
import { TECHS } from './data/research';
import { SHOP_BY_ID } from './data/shops';
import { TERRAIN_BY_ID } from './data/terrains';
import type { GameState } from './types';

type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): Result<never> => ({ ok: false, error });
const done: Result = { ok: true, value: undefined };

/** Builds the airport of a tower save: starter layout, one room per floor. */
export function cityFromFloors(floorCount: number): CityLayout {
  const layout = gameStarterLayout();
  for (let i = 0; i < floorCount; i++) autoPlaceRoom(layout, i);
  return layout;
}

/** The game's airport, built from its rooms when there is none yet. */
export const ensureCity = (state: GameState): CityLayout => (state.city ??= cityFromFloors(state.floors.length));

/** Puts every room that has no place yet on the land, while there is space (on load). */
export function fillCity(state: GameState): CityLayout {
  if (!state.city) return ensureCity(state);
  const placed = new Set(state.city.items.filter((p) => p.kind === 'salle').map((p) => p.floor));
  for (let i = 0; i < state.floors.length; i++) if (!placed.has(i)) autoPlaceRoom(state.city, i);
  return state.city;
}

export const roomShop = (state: GameState): ShopResolver => (p) => {
  if (p.floor === undefined) return undefined;
  const id = state.floors[p.floor]?.shop?.defId;
  return id ? SHOP_BY_ID[id] : undefined;
};

/** Floors that have no room on the land yet (the open land is full). */
export function unplacedFloors(state: GameState): number[] {
  const placed = new Set((state.city?.items ?? []).filter((p) => p.kind === 'salle').map((p) => p.floor));
  return state.floors.map((_, i) => i).filter((i) => !placed.has(i));
}

// One cached computation per layout and shop line-up: shopRate runs for every
// floor several times per second.
let cache: { city: CityLayout; rev: number; shops: string; mult: Map<number, number> } | null = null;

/** Income multiplier of each floor from the position of its room (1 when not placed). */
export function roomMultipliers(state: GameState): Map<number, number> {
  const city = state.city;
  if (!city) return new Map();
  const rev = revision(city);
  const shops = state.floors.map((f) => f.shop?.defId ?? '').join(',');
  if (cache && cache.city === city && cache.rev === rev && cache.shops === shops) return cache.mult;
  const linked = connected(city);
  const resolve = roomShop(state);
  const themed = quarters(city);
  const mult = new Map<number, number>();
  for (const p of city.items)
    if (p.kind === 'salle' && p.floor !== undefined && resolve(p)) mult.set(p.floor, roomBonus(city, p.uid, linked, resolve, themed).multiplier);
  cache = { city, rev, shops, mult };
  return mult;
}

export function roomMultiplier(state: GameState, floorIndex: number): number {
  return roomMultipliers(state).get(floorIndex) ?? 1;
}

export function floorBonus(state: GameState, floorIndex: number): RoomBonus | null {
  const city = state.city;
  const p = city?.items.find((o) => o.kind === 'salle' && o.floor === floorIndex);
  return city && p ? roomBonus(city, p.uid, connected(city), roomShop(state)) : null;
}

// --- Gates: one plane each ------------------------------------------------------

let gateCache: { city: CityLayout; rev: number; open: number } | null = null;

/** Gates on the land, working or not: how many planes the airport can hold. */
export const gateCount = (state: GameState) => state.city?.items.filter((p) => p.kind === 'porte').length ?? 0;

/** Gates in service: how many planes can be in the air at once. */
export function openGates(state: GameState): number {
  const city = state.city;
  if (!city) return 0;
  const rev = revision(city);
  if (!gateCache || gateCache.city !== city || gateCache.rev !== rev) gateCache = { city, rev, open: gatesInService(city).size };
  return gateCache.open;
}

/** Old saves had a hangar: gives them the gates their fleet needs. */
export function topUpGates(state: GameState, wanted: number) {
  const city = ensureCity(state);
  // Fence plots, nearest the terminal first, come with the gates they carry.
  const px = city.airsideX / PLOT - 1;
  const more = [2, 1, 3, 0, 4, 5].map((pz) => plotKey(px, pz)).filter((k) => city.plots && !city.plots.includes(k));
  while (gateCount(state) < wanted) {
    if (autoPlaceGate(city)) continue;
    const plot = more.shift();
    if (!plot) return;
    city.plots!.push(plot);
    touchLayout(city);
  }
}

// --- Beauty, stars and land ------------------------------------------------------

let beautyCache: { city: CityLayout; rev: number; shown: number; beauty: number } | null = null;

/** Different models on show, once the museum stands: 1 beauty each. */
const museumPieces = (state: GameState, city: CityLayout) =>
  city.items.some((p) => p.kind === 'musee') ? new Set(state.museum.map((p) => p.modelId)).size : 0;

export function cityBeauty(state: GameState): number {
  const city = state.city;
  if (!city) return 0;
  const rev = revision(city);
  const shown = museumPieces(state, city);
  if (!beautyCache || beautyCache.city !== city || beautyCache.rev !== rev || beautyCache.shown !== shown)
    beautyCache = { city, rev, shown, beauty: beautyOf(city, shown) };
  return beautyCache.beauty;
}

/** Airport stars, 1 to 5. Each one beyond the first: +5 % arrivals, +10 % VIP chance. */
export const cityStars = (state: GameState) => starsFor(cityBeauty(state));
export const STAR_ARRIVALS = 0.05;
export const STAR_VIP = 0.1;

export const terrainOf = (state: GameState) => TERRAIN_BY_ID[state.city?.terrain ?? 'plaine'];

/** Paints a floor tile of the terminal side (null = back to grass). Free. */
export function cityPaint(state: GameState, x: number, z: number, paint: string | null): Result {
  const city = ensureCity(state);
  if (paint !== null && !PAINT_BY_ID[paint]) return fail('Couleur inconnue.');
  if (x < 0 || z < 0 || x >= city.airsideX || z >= city.depth) return fail('On ne peint que le côté aérogare.');
  if (!inOpenLand(city, { x, z, w: 1, d: 1 })) return fail('Ce terrain n’est pas encore à vous : achetez la parcelle.');
  if (city.blocked?.includes(`${x},${z}`)) return fail('Un obstacle naturel occupe cette place.');
  const key = `${x},${z}`;
  if ((city.paint?.[key] ?? null) === paint) return done;
  city.paint = { ...city.paint };
  if (paint) city.paint[key] = paint;
  else delete city.paint[key];
  touchLayout(city);
  return done;
}

// --- Runway -------------------------------------------------------------------------

export const RUNWAY_LENGTHS = [12, 15, 18] as const;
const RUNWAY_PRICES: Record<number, number> = { 15: 60_000, 18: 600_000 };

/** Length of the longest runway, in tiles. */
export const runwayLength = (state: GameState) =>
  Math.max(0, ...(state.city?.items ?? []).filter((p) => p.kind === 'piste').map((p) => p.len ?? BUILDINGS.piste.d));

/** Next length and its price, or null when the runway is at its longest. */
export function runwayUpgrade(state: GameState): { len: number; price: number } | null {
  const len = RUNWAY_LENGTHS.find((l) => l > runwayLength(state));
  return len ? { len, price: RUNWAY_PRICES[len] } : null;
}

/** Makes the runway `len` tiles long, sliding it along its axis if one end is stuck. */
export function setRunway(state: GameState, len: number): Result {
  const city = ensureCity(state);
  const runway = city.items.find((p) => p.kind === 'piste');
  if (!runway) return fail('Aucune piste.');
  for (let shift = 0; shift <= len; shift++) {
    const p: Placed = { ...runway, len, x: runway.x - (runway.rot ? shift : 0), z: runway.z - (runway.rot ? 0 : shift) };
    if (place(city, p)) return done;
  }
  return fail('Pas la place de rallonger la piste : dégagez ses deux bouts.');
}

export function extendRunway(state: GameState): Result {
  const next = runwayUpgrade(state);
  if (!next) return fail('La piste est déjà à sa longueur maximale.');
  if (state.coins < next.price) return fail('Pas assez de pièces.');
  const res = setRunway(state, next.len);
  if (res.ok) state.coins -= next.price;
  return res;
}

// --- Prices ------------------------------------------------------------------

const DECOR_BASE: Partial<Record<BuildingKind, number>> = {
  arbre: 300, banc: 200, parterre: 600, fontaine: 4000, musee: 25_000,
  ...Object.fromEntries(Object.entries(COUNTRY_DECOR).map(([kind, c]) => [kind, c.price])),
};
/** Kinds the player may add: corridors and runway-side pieces are free, decorations cost coins. */
export const BUILDABLE: BuildingKind[] = ['couloir', 'porte', 'arbre', 'parterre', 'banc', 'fontaine', 'musee', ...DECOR_KINDS, ...MONUMENT_KINDS, 'voie', 'stand'];
/** Kinds that can be taken away; the others only move. */
export const REMOVABLE: BuildingKind[] = BUILDABLE.filter((k) => k !== 'porte');
/** The two starting gates are free; the next ones cost ×4 each. */
export const gatePrice = (state: GameState) => Math.round(4000 * 4 ** Math.max(0, gateCount(state) - 2));

/** Price of one more decoration of this kind: ×1.25 for each one already owned. */
export function cityPrice(state: GameState, kind: BuildingKind): number {
  if (kind === 'porte') return gatePrice(state);
  const base = DECOR_BASE[kind];
  if (!base) return 0;
  const owned = state.city?.items.filter((p) => p.kind === kind).length ?? 0;
  return Math.round(base * 1.25 ** owned);
}

/** Why this kind cannot be bought yet, or null. */
export function lockReason(state: GameState, kind: BuildingKind): string | null {
  const c = COUNTRY_DECOR[kind as keyof typeof COUNTRY_DECOR];
  if (!c) return null;
  if (!state.discovered.includes(c.element)) return 'Découvrez d’abord ce pays.';
  if (c.monument && TECHS.some((t) => t.countryId === c.element && !state.research.includes(t.id))) return 'Terminez toutes les recherches de ce pays.';
  return null;
}

/** Plots bought so far beyond the starting nine. */
const boughtPlots = (city: CityLayout) => Math.max(0, (city.plots?.length ?? 9) - 9);

export function plotPrice(state: GameState): number {
  return Math.round(4000 * 1.8 ** boughtPlots(ensureCity(state)));
}

// --- Actions -------------------------------------------------------------------

/** Adds a building (new uid) or moves one (existing uid). New decorations are paid in coins. */
export function cityPlace(state: GameState, p: Placed): Result {
  const city = ensureCity(state);
  const existing = city.items.find((o) => o.uid === p.uid);
  if (existing && existing.kind !== p.kind) return fail('Bâtiment invalide.');
  if (!existing && !BUILDABLE.includes(p.kind)) return fail(p.kind === 'salle' ? 'Construisez une nouvelle salle depuis la vue de l’aéroport.' : 'Il n’y en a qu’un.');
  const locked = existing ? null : lockReason(state, p.kind);
  if (locked) return fail(locked);
  const target: Placed = existing ? { ...p, floor: existing.floor, len: existing.len } : { ...p, uid: `b${(city.next = (city.next ?? 1) + 1) - 1}` };
  const err = placeError(city, target);
  if (err) return fail(err);
  const price = existing ? 0 : cityPrice(state, p.kind);
  if (state.coins < price) return fail('Pas assez de pièces.');
  state.coins -= price;
  // A gate moves with its stand; a new one is laid on the other side.
  if (existing?.kind === 'porte') {
    const from = footprint(existing);
    const others = city.items.filter((o) => o.kind === 'porte' && o.uid !== existing.uid).map(footprint);
    city.items = city.items.filter((o) => o.kind !== 'stand' || !touching(footprint(o), from) || others.some((g) => touching(g, footprint(o))));
  }
  place(city, target);
  // The game lays what the building needs to work, when there is a free path.
  if (target.kind === 'porte') completeGate(city, target.uid);
  else if (target.kind === 'salle') autoLink(city, target.uid);
  return done;
}

/** Puts a room that waits (no space) on the land. */
export function placeRoom(state: GameState, floorIndex: number, x: number, z: number, rot: 0 | 1 = 0): Result {
  const city = ensureCity(state);
  if (!state.floors[floorIndex]) return fail('Salle inconnue.');
  if (city.items.some((p) => p.kind === 'salle' && p.floor === floorIndex)) return fail('Cette salle est déjà posée.');
  const p: Placed = { uid: `b${(city.next = (city.next ?? 1) + 1) - 1}`, kind: 'salle', x, z, rot, floor: floorIndex };
  const err = placeError(city, p);
  if (err) return fail(err);
  place(city, p);
  autoLink(city, p.uid);
  return done;
}

export function cityRotate(state: GameState, uid: string): Result {
  return rotate(ensureCity(state), uid) ? done : fail('Pas la place de le tourner ici.');
}

/** Coins given back for a removed decoration: half the price of the last one bought. */
export function refund(state: GameState, kind: BuildingKind): number {
  return DECOR_BASE[kind] ? Math.round(cityPrice(state, kind) / 1.25 / 2) : 0;
}

/** Removes a building; rooms, gates, the terminal and the tower stay (move them instead). Decorations are refunded by half. */
export function cityRemove(state: GameState, uid: string): Result {
  const city = ensureCity(state);
  const i = city.items.findIndex((p) => p.uid === uid);
  if (i < 0) return fail('Bâtiment introuvable.');
  const { kind } = city.items[i];
  if (!REMOVABLE.includes(kind)) return fail('Celui-ci se déplace mais ne se retire pas.');
  state.coins += refund(state, kind);
  city.items.splice(i, 1);
  touchLayout(city);
  return done;
}

export function buyPlot(state: GameState, px: number, pz: number): Result {
  const city = ensureCity(state);
  if (!canBuyPlot(city, px, pz)) return fail('Achetez d’abord une parcelle voisine.');
  const price = plotPrice(state);
  if (state.coins < price) return fail('Pas assez de pièces.');
  state.coins -= price;
  city.plots!.push(plotKey(px, pz));
  touchLayout(city);
  for (const i of unplacedFloors(state)) autoPlaceRoom(city, i);
  return done;
}

export const LAND_FULL = 'Plus de place : achetez une parcelle ou libérez le terrain.';

/** Checks that a new room fits at `spot` (or anywhere). Null when it does, else why not. */
export function roomSpotError(state: GameState, spot?: { x: number; z: number; rot: 0 | 1 }): string | null {
  const city = ensureCity(state);
  if (!spot) return suggestRoom(city) ? null : LAND_FULL;
  return placeError(city, { uid: '', kind: 'salle', ...spot });
}

/** Called when a room is built: it goes on the land right away, at `spot` or where the game suggests. */
export function onFloorAdded(state: GameState, floorIndex: number, spot?: { x: number; z: number; rot: 0 | 1 }) {
  const city = ensureCity(state);
  const at = spot ?? suggestRoom(city);
  if (at) placeRoom(state, floorIndex, at.x, at.z, at.rot);
}

/** Two floors swapped their shop: their rooms swap places too, so nothing moves on the land. */
export function onFloorsSwapped(state: GameState, a: number, b: number) {
  for (const p of state.city?.items ?? []) {
    if (p.kind !== 'salle') continue;
    if (p.floor === a) p.floor = b;
    else if (p.floor === b) p.floor = a;
  }
  if (state.city) touchLayout(state.city);
}

export { BUILDINGS, canBuyPlot, canPlace, footprint };
