/**
 * Flat airport ("city builder") layout, GDD §24. Pure logic: a grid of tiles where buildings are placed,
 * moved, rotated and removed, plus the placement rules that give positions a
 * meaning (connection to the terminal, neighbours sharing an element,
 * category zones, distance to the gates, beauty auras of decorations).
 * GameState keeps one layout (`state.city`, see cityGame.ts); rooms point to
 * the floor (shop slot) they show.
 */
import { COUNTRY_DECOR, type DecorKind, type MonumentKind } from './data/decor';
import { SHOPS, type ShopDef } from './data/shops';
import type { TerrainId } from './data/terrains';
import { hashString } from './rng';
import type { Element, ShopCategory } from './types';

export type BuildingKind = 'terminal' | 'couloir' | 'salle' | 'porte' | 'piste' | 'voie' | 'stand' | 'tour' | 'arbre' | 'banc' | 'parterre' | 'fontaine' | 'musee' | DecorKind | MonumentKind;

/** Where a building may stand: the terminal side (landside), the runway side (airside), or both. */
export type Side = 'aerogare' | 'pistes' | 'libre';

export interface BuildingDef {
  name: string;
  emoji: string;
  /** Footprint in tiles before rotation (w along x, d along z). */
  w: number;
  d: number;
  /** Passengers walk through it: rooms and gates touching it are reached. */
  walkable?: boolean;
  /** Only one allowed. */
  unique?: boolean;
  /** Terminal side by default. Gates stand on the terminal side against the airside edge. */
  side?: Side;
  /** Decoration: beauty given to rooms within this many tiles. */
  aura?: number;
  beauty?: number;
  /** Country decoration: three touching each other make a themed quarter. */
  element?: Element;
}

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  terminal: { name: 'Terminal', emoji: '🛎️', w: 3, d: 3, walkable: true, unique: true },
  couloir: { name: 'Couloir', emoji: '▫️', w: 1, d: 1, walkable: true },
  salle: { name: 'Salle', emoji: '🏪', w: 2, d: 2 },
  porte: { name: 'Porte', emoji: '🚪', w: 2, d: 1 },
  piste: { name: 'Piste', emoji: '🛫', w: 2, d: 12, side: 'pistes' },
  voie: { name: 'Voie de circulation', emoji: '➖', w: 1, d: 1, side: 'pistes' },
  stand: { name: 'Parking avion', emoji: '🅿️', w: 2, d: 2, side: 'pistes' },
  tour: { name: 'Tour de contrôle', emoji: '🗼', w: 2, d: 2, unique: true, side: 'libre' },
  arbre: { name: 'Arbre', emoji: '🌳', w: 1, d: 1, aura: 1, beauty: 1 },
  banc: { name: 'Banc', emoji: '🪑', w: 1, d: 1, aura: 1, beauty: 1 },
  parterre: { name: 'Parterre', emoji: '🌷', w: 1, d: 1, aura: 1, beauty: 2 },
  fontaine: { name: 'Fontaine', emoji: '⛲', w: 2, d: 2, aura: 2, beauty: 4 },
  musee: { name: 'Musée de l’aviation', emoji: '🏛️', w: 3, d: 2, aura: 2, beauty: 3, unique: true },
  ...(Object.fromEntries(
    Object.entries(COUNTRY_DECOR).map(([kind, c]) => [
      kind,
      { name: c.name, emoji: c.emoji, element: c.element, w: c.monument ? 2 : 1, d: c.monument ? 2 : 1, aura: c.monument ? 3 : 1, beauty: c.monument ? 8 : 2, unique: c.monument || undefined },
    ]),
  ) as Record<DecorKind | MonumentKind, BuildingDef>),
};

export interface Placed {
  uid: string;
  kind: BuildingKind;
  /** Top-left tile (smallest x and z). */
  x: number;
  z: number;
  /** 1 = turned a quarter: w and d swap. */
  rot: 0 | 1;
  /** Rooms only: the shop it holds (ShopDef id), for layouts outside a game. */
  shopId?: string;
  /** Rooms only: index of the shop slot in GameState.floors. */
  floor?: number;
  /** Runway only: its length in tiles once extended (12 by default). */
  len?: number;
}

export interface CityLayout {
  /** Bumped when the starter layout changes shape (older layouts are rebuilt). */
  version?: number;
  width: number;
  depth: number;
  /** Columns x >= airsideX are the runway side, reserved for runways, taxiways and stands. */
  airsideX: number;
  items: Placed[];
  /**
   * Bought plots of PLOT × PLOT tiles on the terminal side, as "px,pz".
   * Absent = the whole terminal side is open (prototype layouts, tests).
   */
  plots?: string[];
  /** Next building id. */
  next?: number;
  /** Floor colors chosen by the player: "x,z" → FLOOR_PAINTS id. */
  paint?: Record<string, string>;
  /** Kind of land ('plaine' when absent) and its tiles nothing can stand on, as "x,z". */
  terrain?: TerrainId;
  blocked?: string[];
}

export const CITY_VERSION = 3;
/** Side of a plot of land, in tiles. */
export const PLOT = 4;

export const plotKey = (px: number, pz: number) => `${px},${pz}`;

/** Whether every tile of `r` on the terminal side lies in a bought plot. */
export function inOpenLand(layout: CityLayout, r: Rect): boolean {
  if (!layout.plots) return true;
  for (let z = r.z; z < r.z + r.d; z++)
    for (let x = r.x; x < r.x + r.w; x++)
      if (x < layout.airsideX && !layout.plots.includes(plotKey(Math.floor(x / PLOT), Math.floor(z / PLOT)))) return false;
  return true;
}

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export function footprint(p: Pick<Placed, 'kind' | 'x' | 'z' | 'rot' | 'len'>): Rect {
  const base = BUILDINGS[p.kind];
  const def = p.len ? { w: base.w, d: p.len } : base;
  return p.rot ? { x: p.x, z: p.z, w: def.d, d: def.w } : { x: p.x, z: p.z, w: def.w, d: def.d };
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;

/** Two rectangles share an edge (not only a corner). */
export function touching(a: Rect, b: Rect): boolean {
  const xTouch = a.x + a.w === b.x || b.x + b.w === a.x;
  const zTouch = a.z + a.d === b.z || b.z + b.d === a.z;
  const xOver = a.x < b.x + b.w && b.x < a.x + a.w;
  const zOver = a.z < b.z + b.d && b.z < a.z + a.d;
  return (xTouch && zOver) || (zTouch && xOver);
}

/** Chebyshev distance between two rectangles, 0 when they touch or overlap. */
export function rectDistance(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.w - 1), a.x - (b.x + b.w - 1)) ;
  const dz = Math.max(0, b.z - (a.z + a.d - 1), a.z - (b.z + b.d - 1));
  return Math.max(dx, dz);
}

export function itemAt(layout: CityLayout, x: number, z: number): Placed | undefined {
  const cell = { x, z, w: 1, d: 1 };
  return layout.items.find((p) => overlap(footprint(p), cell));
}

/** Whether a natural obstacle (water, rock, ruin) lies under `r`. */
function onObstacle(layout: CityLayout, r: Rect): boolean {
  if (!layout.blocked?.length) return false;
  for (let z = r.z; z < r.z + r.d; z++) for (let x = r.x; x < r.x + r.w; x++) if (layout.blocked.includes(`${x},${z}`)) return true;
  return false;
}

/** Why `p` cannot stand where it is, or null when it fits. */
export function placeError(layout: CityLayout, p: Placed): string | null {
  const r = footprint(p);
  if (r.x < 0 || r.z < 0 || r.x + r.w > layout.width || r.z + r.d > layout.depth) return 'Hors du terrain.';
  const side = BUILDINGS[p.kind].side ?? 'aerogare';
  const airside = r.x >= layout.airsideX;
  const landside = r.x + r.w <= layout.airsideX;
  if (side === 'pistes' && !airside) return 'Réservé au côté pistes.';
  if (side === 'aerogare' && !landside) return 'Le côté pistes est réservé aux pistes, voies et parkings avions.';
  if (side === 'libre' && !airside && !landside) return 'À cheval sur la clôture.';
  if (p.kind === 'porte' && r.x + r.w !== layout.airsideX) return 'Une porte se pose contre la clôture du côté pistes.';
  if (!inOpenLand(layout, r)) return 'Ce terrain n’est pas encore à vous : achetez la parcelle.';
  if (onObstacle(layout, r)) return 'Un obstacle naturel occupe cette place.';
  if (BUILDINGS[p.kind].unique && layout.items.some((o) => o.kind === p.kind && o.uid !== p.uid)) return 'Il n’y en a qu’une.';
  if (layout.items.some((o) => o.uid !== p.uid && overlap(footprint(o), r))) return 'Pas de place ici.';
  return null;
}

/** Whether `p` fits: inside the land, on its side of the fence, on free tiles (ignoring `p` itself), and not a second unique building. */
export function canPlace(layout: CityLayout, p: Placed): boolean {
  return placeError(layout, p) === null;
}

/** Places a new building or moves an existing one (same uid). Returns false if it does not fit. */
const revisions = new WeakMap<CityLayout, number>();
/** Changes each time the layout changes through these helpers (cache key for income bonuses). */
export const revision = (layout: CityLayout) => revisions.get(layout) ?? 0;
/** Marks a layout changed by hand (e.g. a room pointing to another floor). */
export const touchLayout = (layout: CityLayout) => revisions.set(layout, revision(layout) + 1);

export function place(layout: CityLayout, p: Placed): boolean {
  if (!canPlace(layout, p)) return false;
  touchLayout(layout);
  const i = layout.items.findIndex((o) => o.uid === p.uid);
  if (i >= 0) layout.items[i] = { ...p };
  else layout.items.push({ ...p });
  return true;
}

export function remove(layout: CityLayout, uid: string): boolean {
  const i = layout.items.findIndex((o) => o.uid === uid);
  if (i < 0 || layout.items[i].kind === 'terminal') return false;
  layout.items.splice(i, 1);
  touchLayout(layout);
  return true;
}

/** Turns a building a quarter in place if it still fits. */
export function rotate(layout: CityLayout, uid: string): boolean {
  const p = layout.items.find((o) => o.uid === uid);
  if (!p) return false;
  return place(layout, { ...p, rot: p.rot ? 0 : 1 });
}

/**
 * Uids reached by passengers: the terminal, every corridor linked to it, and
 * every non-walkable building touching one of those.
 */
export function connected(layout: CityLayout): Set<string> {
  const terminal = layout.items.find((p) => p.kind === 'terminal');
  const reached = new Set<string>();
  if (!terminal) return reached;
  const walk = layout.items.filter((p) => BUILDINGS[p.kind].walkable);
  const queue = [terminal];
  reached.add(terminal.uid);
  while (queue.length) {
    const cur = footprint(queue.shift()!);
    for (const w of walk)
      if (!reached.has(w.uid) && touching(cur, footprint(w))) {
        reached.add(w.uid);
        queue.push(w);
      }
  }
  const hubs = layout.items.filter((p) => reached.has(p.uid)).map(footprint);
  for (const p of layout.items)
    if (!reached.has(p.uid) && (p.kind === 'salle' || p.kind === 'porte') && hubs.some((h) => touching(h, footprint(p)))) reached.add(p.uid);
  return reached;
}

/**
 * Runway side: runways, taxiways linked to a runway, and stands touching one
 * of those. A gate is "in service" when it is linked to the terminal and a
 * linked stand touches it across the fence.
 */
export function airsideLinked(layout: CityLayout): Set<string> {
  const reached = new Set<string>();
  const queue = layout.items.filter((p) => p.kind === 'piste');
  for (const p of queue) reached.add(p.uid);
  const ways = layout.items.filter((p) => p.kind === 'voie');
  while (queue.length) {
    const cur = footprint(queue.shift()!);
    for (const w of ways)
      if (!reached.has(w.uid) && touching(cur, footprint(w))) {
        reached.add(w.uid);
        queue.push(w);
      }
  }
  const hubs = layout.items.filter((p) => reached.has(p.uid)).map(footprint);
  for (const p of layout.items) if (p.kind === 'stand' && hubs.some((h) => touching(h, footprint(p)))) reached.add(p.uid);
  return reached;
}

export function gatesInService(layout: CityLayout, linked = connected(layout), air = airsideLinked(layout)): Set<string> {
  const stands = layout.items.filter((p) => p.kind === 'stand' && air.has(p.uid)).map(footprint);
  return new Set(layout.items.filter((p) => p.kind === 'porte' && linked.has(p.uid) && stands.some((s) => touching(s, footprint(p)))).map((p) => p.uid));
}

const shopById = new Map(SHOPS.map((s) => [s.id, s]));
export const shopOf = (p: Placed): ShopDef | undefined => (p.shopId ? shopById.get(p.shopId) : undefined);
/** Finds the shop a room shows (by default its shopId; a game resolves its floor). */
export type ShopResolver = (p: Placed) => ShopDef | undefined;

const shareElement = (a: Element[], b: Element[]) => a.some((e) => e !== 'neutre' && b.includes(e)) || (a.includes('neutre') && b.includes('neutre'));

/** Rooms of the same category linked by touching each other. */
export function zoneOf(layout: CityLayout, uid: string, shopFor: ShopResolver = shopOf): Placed[] {
  const start = layout.items.find((p) => p.uid === uid);
  const cat = start && shopFor(start)?.category;
  if (!start || !cat) return [];
  const same = layout.items.filter((p) => p.kind === 'salle' && shopFor(p)?.category === cat);
  const zone = [start];
  const seen = new Set([start.uid]);
  for (let i = 0; i < zone.length; i++)
    for (const o of same)
      if (!seen.has(o.uid) && touching(footprint(zone[i]), footprint(o))) {
        seen.add(o.uid);
        zone.push(o);
      }
  return zone;
}

/** Zone bonus by size: 3 rooms +10 %, 6 rooms +25 %, 10 rooms +50 %. */
export function zoneBonus(size: number): number {
  return size >= 10 ? 0.5 : size >= 6 ? 0.25 : size >= 3 ? 0.1 : 0;
}

export const ZONE_NAMES: Record<ShopCategory, string> = {
  resto: 'Food court',
  boutique: 'Galerie marchande',
  detente: 'Espace détente',
  service: 'Pôle services',
  loisir: 'Quartier loisirs',
};

export interface RoomBonus {
  connected: boolean;
  /** Touching rooms that share an element: +10 % each. */
  neighbours: number;
  zoneSize: number;
  zone: number;
  /** Beauty from decorations in range: +3 % per point, capped at +30 %. */
  beauty: number;
  /** Beside a themed quarter of its country: +15 %. */
  quarter: boolean;
  /** A gate within 2 tiles: +15 %. */
  nearGate: boolean;
  /** Total income multiplier (0 when not linked to the terminal). */
  multiplier: number;
}

/** Themed quarters: groups of 3 or more decorations of one country touching each other. */
export function quarters(layout: CityLayout): { element: Element; items: Placed[] }[] {
  const left = new Set(layout.items.filter((p) => BUILDINGS[p.kind].element));
  const out: { element: Element; items: Placed[] }[] = [];
  for (const start of left) {
    left.delete(start);
    const element = BUILDINGS[start.kind].element!;
    const items = [start];
    for (let i = 0; i < items.length; i++)
      for (const o of left)
        if (BUILDINGS[o.kind].element === element && touching(footprint(items[i]), footprint(o))) {
          left.delete(o);
          items.push(o);
        }
    if (items.length >= QUARTER_SIZE) out.push({ element, items });
  }
  return out;
}
export const QUARTER_SIZE = 3;
export const QUARTER_BONUS = 0.15;
/** Rooms this close to a decoration of the quarter get its bonus. */
export const QUARTER_RANGE = 2;

/** Beauty of the whole airport: every decoration, and 6 per themed quarter. */
export function beautyOf(layout: CityLayout, extra = 0): number {
  return layout.items.reduce((n, p) => n + (BUILDINGS[p.kind].beauty ?? 0), extra) + 6 * quarters(layout).length;
}

/** Beauty needed for 1 to 5 airport stars. */
export const STAR_STEPS = [0, 12, 35, 75, 140];
export const starsFor = (beauty: number) => STAR_STEPS.filter((n) => beauty >= n).length;

export function roomBonus(layout: CityLayout, uid: string, linked = connected(layout), shopFor: ShopResolver = shopOf, themed = quarters(layout)): RoomBonus {
  const p = layout.items.find((o) => o.uid === uid);
  const shop = p && shopFor(p);
  if (!p || !shop) return { connected: false, neighbours: 0, zoneSize: 0, zone: 0, beauty: 0, quarter: false, nearGate: false, multiplier: 0 };
  const r = footprint(p);
  const neighbours = layout.items.filter((o) => {
    const s = o.uid !== uid && o.kind === 'salle' ? shopFor(o) : undefined;
    return s && touching(r, footprint(o)) && shareElement(shop.elements, s.elements);
  }).length;
  const zoneSize = zoneOf(layout, uid, shopFor).length;
  const zone = zoneBonus(zoneSize);
  let beauty = 0;
  for (const o of layout.items) {
    const def = BUILDINGS[o.kind];
    if (def.aura && rectDistance(r, footprint(o)) <= def.aura) beauty += def.beauty ?? 0;
  }
  const nearGate = layout.items.some((o) => o.kind === 'porte' && rectDistance(r, footprint(o)) <= 2);
  const quarter = themed.some((q) => shop.elements.includes(q.element) && q.items.some((o) => rectDistance(r, footprint(o)) <= QUARTER_RANGE));
  const isLinked = linked.has(uid);
  const multiplier = isLinked ? (1 + 0.1 * neighbours) * (1 + zone) * (1 + Math.min(0.3, 0.03 * beauty)) * (quarter ? 1 + QUARTER_BONUS : 1) * (nearGate ? 1.15 : 1) : 0;
  return { connected: isLinked, neighbours, zoneSize, zone, beauty, quarter, nearGate, multiplier };
}

let uidCounter = 0;
export const newUid = () => `b${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

/**
 * Starting layout, laid out like a real airport: the terminal side on the
 * left (24 × 20 plot, fence at x = 14) with the terminal, corridors and the
 * player's current shops around it; the runway side on the right with two
 * gates on the fence, their stands, taxiways and the runway.
 */
export function starterLayout(shopIds: string[] = []): CityLayout {
  const layout: CityLayout = { version: CITY_VERSION, width: 24, depth: 20, airsideX: 14, items: [] };
  const add = (kind: BuildingKind, x: number, z: number, rot: 0 | 1 = 0, shopId?: string) =>
    place(layout, { uid: newUid(), kind, x, z, rot, shopId });
  add('terminal', 10, 8);
  add('porte', 13, 8, 1);
  add('porte', 13, 10, 1);
  for (let x = 7; x <= 13; x++) add('couloir', x, 7);
  for (let z = 8; z <= 11; z++) add('couloir', 9, z);
  for (let x = 10; x <= 12; x++) add('couloir', x, 11);
  const spots: [number, number][] = [[7, 5], [9, 5], [11, 5], [7, 8], [7, 10], [9, 12], [11, 12], [5, 6], [5, 8], [5, 10]];
  shopIds.slice(0, spots.length).forEach((id, i) => add('salle', spots[i][0], spots[i][1], 0, id));
  add('arbre', 13, 12);
  add('parterre', 13, 13);
  // Runway side.
  add('stand', 14, 8);
  add('stand', 14, 10);
  for (let x = 16; x <= 19; x++) {
    add('voie', x, 9);
    add('voie', x, 10);
  }
  for (let z = 3; z <= 14; z++) add('voie', 20, z);
  add('piste', 21, 3);
  add('tour', 16, 15);
  return layout;
}

/**
 * Auto layout grid used when the game places rooms by itself: corridors run
 * along "streets" (rows z ≡ 1 mod 3 and columns x ≡ 0 mod 5) and rooms fill
 * the 2 × 2 blocks between them, so the network never closes on itself.
 * The player can move anything anywhere afterwards.
 */
export const isStreet = (x: number, z: number) => z % 3 === 1 || x % 5 === 0;
const isRoomSpot = (x: number, z: number) => z % 3 === 2 && (x % 5 === 1 || x % 5 === 3);
/** The column along the fence is kept for gates by the auto layout. */
const gateColumn = (layout: CityLayout, x: number) => x + 2 >= layout.airsideX;

/**
 * Starting airport of a game (GDD §24), 32 × 24 tiles, fence at x = 20;
 * `extra` adds rows of plots to buy (each new airport gets a bigger land).
 * The player owns the 3 × 3 plots around the terminal (15 room spots); the
 * runway side is open. Rooms of the floors already built are placed by
 * `autoPlaceRoom` (that is how tower saves are converted).
 */
export function gameStarterLayout(terrain: TerrainId = 'plaine', seed = 1, extra = 0): CityLayout {
  const layout: CityLayout = { version: CITY_VERSION, width: 32, depth: 24 + PLOT * extra, airsideX: 20, items: [], plots: [], next: 1 };
  for (let pz = 1; pz <= 3; pz++) for (let px = 2; px <= 4; px++) layout.plots!.push(plotKey(px, pz));
  const add = (kind: BuildingKind, x: number, z: number, rot: 0 | 1 = 0) => place(layout, { uid: `b${layout.next!++}`, kind, x, z, rot });
  add('terminal', 16, 8);
  add('porte', 19, 8, 1);
  add('couloir', 19, 10);
  add('porte', 19, 11, 1);
  for (let x = 10; x <= 19; x++) add('couloir', x, 7);
  for (let x = 11; x <= 15; x++) add('couloir', x, 10);
  for (let x = 11; x <= 19; x++) if (x !== 19) add('couloir', x, 13);
  for (let z = 4; z <= 15; z++) add('couloir', 10, z);
  add('arbre', 15, 8);
  add('parterre', 15, 9);
  // Runway side.
  add('stand', 20, 8);
  add('stand', 20, 11);
  for (let x = 22; x <= 25; x++) {
    add('voie', x, 9);
    add('voie', x, 11);
  }
  for (let z = 3; z <= 18; z++) add('voie', 26, z);
  add('piste', 27, 3);
  add('tour', 22, 15);
  if (terrain !== 'plaine') {
    layout.terrain = terrain;
    layout.blocked = obstacles(layout, seed);
  }
  return layout;
}

/** Five or six patches of blocked tiles on the terminal side, clear of the starting plots and of the fence. */
function obstacles(layout: CityLayout, seed: number): string[] {
  const out = new Set<string>();
  let n = 0;
  const rand = (max: number) => hashString(`${layout.terrain}:${seed}:${n++}`) % max;
  for (let k = 0; k < 6; k++) {
    // Half of them on the far side, the others above and below the starting plots.
    const [cx, cz] = k < 3 ? [2 + rand(4), 2 + k * 8 + rand(4)] : [9 + rand(7), k % 2 ? 1 + rand(2) : 18 + rand(4)];
    for (let z = cz - 1; z <= cz + 1; z++)
      for (let x = cx - 1; x <= cx + 1; x++) {
        const corner = x !== cx && z !== cz;
        if (x < 0 || z < 0 || x >= layout.airsideX - 2 || z >= layout.depth || (corner && rand(3))) continue;
        if (!layout.plots!.includes(plotKey(Math.floor(x / PLOT), Math.floor(z / PLOT)))) out.add(`${x},${z}`);
      }
  }
  return [...out];
}

/**
 * Places the room of `floor` on the auto layout grid, linked to the
 * terminal: the nearest free block beside a linked corridor, else the
 * nearest one reached by laying corridor tiles along the streets. Returns
 * false when the open land is full (the room waits for a new plot).
 */
export function autoPlaceRoom(layout: CityLayout, floor: number): boolean {
  const id = () => `b${(layout.next = (layout.next ?? 1) + 1) - 1}`;
  const room = (x: number, z: number): Placed => ({ uid: '', kind: 'salle', x, z, rot: 0, floor });
  const linked = connected(layout);
  const hubs = layout.items.filter((p) => linked.has(p.uid) && BUILDINGS[p.kind].walkable).map(footprint);
  const terminal = layout.items.find((p) => p.kind === 'terminal');
  const t = terminal ? footprint(terminal) : { x: 0, z: 0, w: 0, d: 0 };
  const dist = (x: number, z: number) => Math.abs(x - t.x - 1) + Math.abs(z - t.z - 1);
  const spots: [number, number][] = [];
  for (let z = 0; z < layout.depth - 1; z++) for (let x = 0; x < layout.airsideX - 1; x++) if (isRoomSpot(x, z) && !gateColumn(layout, x)) spots.push([x, z]);
  spots.sort((a, b) => dist(a[0], a[1]) - dist(b[0], b[1]));
  for (const [x, z] of spots) {
    const r = room(x, z);
    if (canPlace(layout, r) && hubs.some((h) => touching(h, footprint(r)))) return place(layout, { ...r, uid: id() });
  }
  // Lay corridors: shortest path along free street tiles from the network.
  const free = (x: number, z: number) =>
    x >= 0 && z >= 0 && x < layout.airsideX && z < layout.depth && isStreet(x, z) && !itemAt(layout, x, z) && inOpenLand(layout, { x, z, w: 1, d: 1 }) && !onObstacle(layout, { x, z, w: 1, d: 1 });
  const key = (x: number, z: number) => x * 1000 + z;
  const parent = new Map<number, number>();
  const queue: [number, number][] = [];
  for (let z = 0; z < layout.depth; z++)
    for (let x = 0; x < layout.airsideX; x++)
      if (free(x, z) && hubs.some((h) => touching(h, { x, z, w: 1, d: 1 }))) {
        parent.set(key(x, z), -1);
        queue.push([x, z]);
      }
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, z] = queue[qi];
    const tile = { x, z, w: 1, d: 1 };
    const spot = spots.map(([sx, sz]) => room(sx, sz)).find((r) => touching(tile, footprint(r)) && canPlace(layout, r));
    if (spot) {
      for (let k = key(x, z); k !== -1; k = parent.get(k)!) place(layout, { uid: id(), kind: 'couloir', x: Math.floor(k / 1000), z: k % 1000, rot: 0 });
      return place(layout, { ...spot, uid: id() });
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const nz = z + dz;
      if (free(nx, nz) && !parent.has(key(nx, nz))) {
        parent.set(key(nx, nz), key(x, z));
        queue.push([nx, nz]);
      }
    }
  }
  return false;
}

const nextId = (layout: CityLayout) => `b${(layout.next = (layout.next ?? 1) + 1) - 1}`;
const cloneLayout = (layout: CityLayout): CityLayout => ({ ...layout, items: layout.items.map((p) => ({ ...p })), plots: layout.plots && [...layout.plots] });

/** Where the auto layout would put the next room, or null when the open land is full. */
export function suggestRoom(layout: CityLayout): { x: number; z: number; rot: 0 | 1 } | null {
  const draft = cloneLayout(layout);
  if (!autoPlaceRoom(draft, -1)) return looseRoom(layout);
  const { x, z, rot } = draft.items.find((p) => p.kind === 'salle' && p.floor === -1)!;
  return { x, z, rot };
}

/** Off the grid of streets (decorations took it): the nearest free place a corridor can reach. */
function looseRoom(layout: CityLayout): { x: number; z: number; rot: 0 | 1 } | null {
  const t = layout.items.find((p) => p.kind === 'terminal') ?? { x: 0, z: 0 };
  const spots: Placed[] = [];
  for (let z = 0; z < layout.depth - 1; z++)
    for (let x = 0; x < layout.airsideX - 1; x++) {
      const p: Placed = { uid: 'draft', kind: 'salle', x, z, rot: 0 };
      if (!gateColumn(layout, x) && canPlace(layout, p)) spots.push(p);
    }
  spots.sort((a, b) => Math.abs(a.x - t.x) + Math.abs(a.z - t.z) - Math.abs(b.x - t.x) - Math.abs(b.z - t.z));
  for (const p of spots) {
    const draft = cloneLayout(layout);
    place(draft, p);
    if (autoLink(draft, p.uid)) return { x: p.x, z: p.z, rot: 0 };
  }
  return null;
}

const NEXT: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Lays the shortest strip of `kind` tiles (corridors or taxiways) between
 * `target` and the nearest of `hubs`, over free tiles. True when linked.
 */
function layPath(layout: CityLayout, target: Rect, hubs: Rect[], kind: 'couloir' | 'voie'): boolean {
  if (hubs.some((h) => touching(h, target))) return true;
  const free = (x: number, z: number) => canPlace(layout, { uid: '', kind, x, z, rot: 0 });
  const key = (x: number, z: number) => x * 1000 + z;
  const parent = new Map<number, number>();
  const queue: [number, number][] = [];
  const visit = (x: number, z: number, from: number) => {
    if (parent.has(key(x, z)) || !free(x, z)) return;
    parent.set(key(x, z), from);
    queue.push([x, z]);
  };
  for (let x = target.x - 1; x <= target.x + target.w; x++)
    for (let z = target.z - 1; z <= target.z + target.d; z++) if (touching(target, { x, z, w: 1, d: 1 })) visit(x, z, -1);
  for (let i = 0; i < queue.length; i++) {
    const [x, z] = queue[i];
    if (hubs.some((h) => touching(h, { x, z, w: 1, d: 1 }))) {
      for (let k = key(x, z); k !== -1; k = parent.get(k)!) place(layout, { uid: nextId(layout), kind, x: Math.floor(k / 1000), z: k % 1000, rot: 0 });
      return true;
    }
    for (const [dx, dz] of NEXT) visit(x + dx, z + dz, key(x, z));
  }
  return false;
}

/** Links a room or a gate to the terminal with corridors when a free path exists. */
export function autoLink(layout: CityLayout, uid: string): boolean {
  const p = layout.items.find((o) => o.uid === uid);
  if (!p) return false;
  const linked = connected(layout);
  if (linked.has(uid)) return true;
  return layPath(layout, footprint(p), layout.items.filter((o) => linked.has(o.uid) && BUILDINGS[o.kind].walkable).map(footprint), 'couloir');
}

/** Puts a gate in service: corridors on one side, its stand and taxiways on the other. */
export function completeGate(layout: CityLayout, uid: string): boolean {
  const gate = layout.items.find((o) => o.uid === uid && o.kind === 'porte');
  if (!gate) return false;
  const inside = autoLink(layout, uid);
  const r = footprint(gate);
  let stand = layout.items.find((o) => o.kind === 'stand' && touching(footprint(o), r));
  if (!stand)
    for (const z of [r.z, r.z - 1, r.z + 1]) {
      const p: Placed = { uid: nextId(layout), kind: 'stand', x: layout.airsideX, z, rot: 0 };
      if (place(layout, p)) {
        stand = p;
        break;
      }
    }
  if (!stand) return false;
  const air = airsideLinked(layout);
  if (air.has(stand.uid)) return inside;
  return layPath(layout, footprint(stand), layout.items.filter((o) => air.has(o.uid) && o.kind !== 'stand').map(footprint), 'voie') && inside;
}

/** Best free place for one more gate: against the fence, nearest the terminal, and able to work. */
export function suggestGate(layout: CityLayout): { x: number; z: number; rot: 0 | 1 } | null {
  const terminal = layout.items.find((p) => p.kind === 'terminal');
  const tz = terminal ? terminal.z + 1 : layout.depth / 2;
  const rows = Array.from({ length: layout.depth - 1 }, (_, z) => z);
  // The auto layout keeps corridors on rows z % 3 = 1: gates fit between them.
  const score = (z: number) => Math.abs(z - tz) + (z % 3 === 2 ? 0 : 100);
  rows.sort((a, b) => score(a) - score(b));
  for (const z of rows) {
    const p: Placed = { uid: 'draft', kind: 'porte', x: layout.airsideX - 1, z, rot: 1 };
    if (!canPlace(layout, p)) continue;
    const draft = cloneLayout(layout);
    place(draft, p);
    if (completeGate(draft, 'draft')) return { x: p.x, z, rot: 1 };
  }
  return null;
}

/** Adds a working gate at the suggested place. False when the fence is full. */
export function autoPlaceGate(layout: CityLayout): boolean {
  const spot = suggestGate(layout);
  if (!spot) return false;
  const uid = nextId(layout);
  return place(layout, { uid, kind: 'porte', ...spot }) && completeGate(layout, uid);
}

/** Next plot worth buying: the nearest to the terminal that touches the land owned (`fence`: along the runway side). */
export function suggestPlot(layout: CityLayout, fence = false): { px: number; pz: number } | null {
  const terminal = layout.items.find((p) => p.kind === 'terminal');
  const t = terminal ? footprint(terminal) : { x: 0, z: 0, w: 0, d: 0 };
  let best: { px: number; pz: number } | null = null;
  let bestScore = Infinity;
  for (let pz = 0; pz * PLOT < layout.depth; pz++)
    for (let px = 0; px * PLOT < layout.airsideX; px++) {
      if (!canBuyPlot(layout, px, pz) || (fence && (px + 1) * PLOT !== layout.airsideX)) continue;
      const score = Math.abs((px + 0.5) * PLOT - (t.x + 1.5)) + Math.abs((pz + 0.5) * PLOT - (t.z + 1.5));
      if (score < bestScore) [best, bestScore] = [{ px, pz }, score];
    }
  return best;
}

/** A plot can be bought when it lies on the terminal side and touches one already owned. */
export function canBuyPlot(city: CityLayout, px: number, pz: number): boolean {
  if (!city.plots || city.plots.includes(plotKey(px, pz))) return false;
  if (px < 0 || pz < 0 || (px + 1) * PLOT > city.airsideX || (pz + 1) * PLOT > city.depth) return false;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => city.plots!.includes(plotKey(px + dx, pz + dz)));
}
