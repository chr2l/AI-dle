/**
 * Cube art models of the flat airport. One tile of
 * the layout is TILE voxels wide; each model is built at its rotated
 * footprint, its corner at the origin, standing on y = 1 (y = 0 is the ground).
 */
import { footprint, PLOT, plotKey, shopOf, type BuildingKind, type CityLayout, type Placed, type ShopResolver } from '../../core/city';
import { darken, grain, lighten, NEUTRAL_PALETTE, paletteFor, rng, toHex } from '../palette';
import { PAINT_BY_ID, type DecorKind, type MonumentKind } from '../../core/data/decor';
import type { Obstacle, TerrainId } from '../../core/data/terrains';
import { TERRAIN_BY_ID } from '../../core/data/terrains';
import { VoxelGrid } from '../voxel';

export const TILE = 6;

const [WALL, BLUE, DARK, ORANGE] = NEUTRAL_PALETTE.map(toHex);
/** Ground of each kind of land: owned tiles, tiles not bought yet, and the country around. */
export const LAND: Record<TerrainId, { grass: [number, number]; locked: [number, number]; around: number }> = {
  plaine: { grass: [0x8cc06b, 0x84b964], locked: [0x93a765, 0x8c9f5f], around: 0x7fb35f },
  ile: { grass: [0xa5cf74, 0x9cc66c], locked: [0xe6d296, 0xdec98b], around: 0x3fa9d6 },
  montagne: { grass: [0x86b57a, 0x7ead73], locked: [0xc9d3d6, 0xbfcacf], around: 0xdfe8ee },
  desert: { grass: [0xb4bf6e, 0xacb766], locked: [0xdab97c, 0xd1af71], around: 0xe0bd7f },
};
export const landOf = (layout: CityLayout) => LAND[layout.terrain ?? 'plaine'];
const GLASS = 0x5b8fc9;

const CATEGORY_COLOR: Record<string, number> = { resto: 0xf4a259, boutique: 0xe56b9f, detente: 0x7cc6a4, service: 0x6c8ebf, loisir: 0xa883d8 };

/** Fence along the runway side, with a gap in front of each gate. */
export function buildFenceModel(layout: CityLayout): VoxelGrid {
  const D = layout.depth * TILE;
  const g = new VoxelGrid(1, 4, D);
  const gates = layout.items.filter((p) => p.kind === 'porte').map(footprint);
  for (let z = 0; z < D; z++) {
    const tz = Math.floor(z / TILE);
    if (gates.some((r) => tz >= r.z && tz < r.z + r.d)) continue;
    if (z % 3 === 0) g.box(0, 1, z, 0, 3, z, 0x6b6f7a);
    g.set(0, 3, z, 0xd6d9df);
    if (z % 2) g.set(0, 2, z, 0xd6d9df);
  }
  return g;
}

/** Grass on the terminal side, concrete on the runway side, faint tile seams. */
export function buildGroundModel(layout: CityLayout): VoxelGrid {
  const W = layout.width * TILE;
  const D = layout.depth * TILE;
  const g = new VoxelGrid(W, 1, D);
  const rand = rng(11);
  const { grass: GRASS, locked: LOCKED } = landOf(layout);
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / TILE);
      const tz = Math.floor(z / TILE);
      const paint = layout.paint?.[`${tx},${tz}`];
      const seam = x % TILE === 0 || z % TILE === 0;
      const airside = tx >= layout.airsideX;
      // Land not bought yet: dry darker grass, with the plot edges marked.
      const locked = !airside && !!layout.plots && !layout.plots.includes(plotKey(Math.floor(tx / PLOT), Math.floor(tz / PLOT)));
      const plotEdge = locked && (x % (TILE * PLOT) === 0 || z % (TILE * PLOT) === 0);
      const base = airside ? (tz % 2 ? 0xb9bcc4 : 0xb3b6be) : locked ? LOCKED[(tx + tz) % 2] : paint ? toHex(PAINT_BY_ID[paint].color) : GRASS[(tx + tz) % 2];
      g.set(x, 0, z, grain(rand, plotEdge ? 0xd8c27a : seam ? darken(base, airside ? 0.12 : 0.06) : base, 0.03));
    }
  return g;
}

/** Kinds one voxel high, drawn into the ground mesh instead of their own. */
export const FLAT: BuildingKind[] = ['couloir', 'voie', 'stand', 'piste'];

/** The land with everything flat on it (corridors, taxiways, stands, runway), as one model. */
export function buildSurfaceModel(layout: CityLayout): VoxelGrid {
  const g = new VoxelGrid(layout.width * TILE, layout.blocked?.length ? 9 : 2, layout.depth * TILE);
  g.stamp(buildGroundModel(layout), 0, 0, 0);
  const kind = TERRAIN_BY_ID[layout.terrain ?? 'plaine'].obstacle;
  const wet = new Set(layout.blocked);
  if (kind) for (const key of wet) obstacle(g, kind, key, wet);
  for (const p of layout.items) if (FLAT.includes(p.kind)) {
    g.stamp(buildPlacedModel(p), p.x * TILE, 1, p.z * TILE);
    // A painted corridor shows its color in place of the blue carpet.
    const paint = p.kind === 'couloir' && layout.paint?.[`${p.x},${p.z}`];
    if (paint) {
      const c = toHex(PAINT_BY_ID[paint].color);
      for (let z = 0; z < TILE; z++) for (let x = 0; x < TILE; x++) g.set(p.x * TILE + x, 1, p.z * TILE + z, (x + z) % 2 ? c : lighten(c, 0.08));
    }
  }
  return g;
}

/** Water, rocks or ruins on a tile nothing can stand on. */
function obstacle(g: VoxelGrid, kind: Obstacle, key: string, all: Set<string>) {
  const [tx, tz] = key.split(',').map(Number);
  const rand = rng(tx * 97 + tz * 13 + 5);
  const [x0, z0] = [tx * TILE, tz * TILE];
  if (kind === 'eau') {
    // Sandy shore where the lagoon meets the land.
    const shore = (x: number, z: number) =>
      (x === 0 && !all.has(`${tx - 1},${tz}`)) || (x === TILE - 1 && !all.has(`${tx + 1},${tz}`)) || (z === 0 && !all.has(`${tx},${tz - 1}`)) || (z === TILE - 1 && !all.has(`${tx},${tz + 1}`));
    for (let z = 0; z < TILE; z++) for (let x = 0; x < TILE; x++) g.set(x0 + x, 0, z0 + z, shore(x, z) ? 0xf0dda0 : rand() < 0.08 ? 0xa9e8f5 : 0x4cc3e0);
    return;
  }
  if (kind === 'rocher') {
    const h = 2 + Math.floor(rand() * 4);
    for (let y = 1; y <= h; y++) {
      const m = Math.floor(((y - 1) / h) * 2.5);
      g.box(x0 + m, y, z0 + m, x0 + TILE - 1 - m, y, z0 + TILE - 1 - m, y === h ? 0xf4f8ff : y % 2 ? 0x8a8f98 : 0x7d828c);
    }
    return;
  }
  for (let z = 0; z < TILE; z++) for (let x = 0; x < TILE; x++) g.set(x0 + x, 0, z0 + z, rand() < 0.3 ? 0xc79f63 : 0xd9b26f);
  const h = 2 + Math.floor(rand() * 5);
  g.box(x0 + 1, 1, z0 + 1, x0 + 4, 1, z0 + 4, 0xe6cf9c).box(x0 + 2, 2, z0 + 2, x0 + 3, h, z0 + 3, 0xd9bf88);
  if (h > 5) g.box(x0 + 1, h + 1, z0 + 1, x0 + 4, h + 1, z0 + 4, 0xe6cf9c);
}

/** What a room looks like besides its shop. */
export interface RoomLook {
  /** Scaffolding: the room is being built. */
  site?: boolean;
  /** Level of the shop: the building grows at 5, 10 and 15. */
  level?: number;
  /** Chosen wall color. */
  wall?: string;
}

export const roomStage = (level = 1) => (level >= 15 ? 3 : level >= 10 ? 2 : level >= 5 ? 1 : 0);

/** `shopFor` finds the shop of a room (its floor in a game; its shopId by default). */
export function buildPlacedModel(p: Placed, shopFor: ShopResolver = shopOf, look: RoomLook = {}): VoxelGrid {
  const r = footprint(p);
  const W = r.w * TILE;
  const D = r.d * TILE;
  const seed = [...p.uid].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rand = rng(seed);
  switch (p.kind) {
    case 'terminal': return terminal(W, D, rand);
    case 'couloir': return corridor(W, D, rand);
    case 'salle': return look.site ? site(W, D, rand) : shopFor(p) ? room(shopFor(p), W, D, rand, look) : emptyRoom(W, D, rand);
    case 'porte': return gate(W, D);
    case 'piste': return runway(W, D);
    case 'voie': return taxiway(W, D, rand);
    case 'stand': return stand(W, D);
    case 'tour': return tower(W, D, rand);
    case 'arbre': return tree(W, D, rand);
    case 'banc': return bench(W, D);
    case 'parterre': return flowerBed(W, D, rand);
    case 'fontaine': return fountain(W, D);
    case 'musee': return museum(W, D, rand);
    default: return countryDecor(p.kind, W, D, rand);
  }
}

function slab(g: VoxelGrid, W: number, D: number, color: number, rand: () => number) {
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) g.set(x, 0, z, grain(rand, (x + z) % 2 ? color : lighten(color, 0.06), 0.03));
}

function terminal(W: number, D: number, rand: () => number): VoxelGrid {
  const H = 10;
  const g = new VoxelGrid(W, H + 3, D);
  slab(g, W, D, 0xd9d4c7, rand);
  g.box(1, 1, 1, W - 2, H - 1, D - 2, WALL);
  // Glass band on every side, darker frames.
  g.box(1, 3, 1, W - 2, 6, D - 2, GLASS);
  for (let x = 2; x < W - 2; x += 4) { g.box(x, 3, D - 2, x, 6, D - 2, DARK); }
  for (let z = 2; z < D - 2; z += 4) { g.box(W - 2, 3, z, W - 2, 6, z, DARK); }
  g.box(2, 2, 2, W - 3, H - 2, D - 3, WALL);
  // Roof with a dark rim and the yellow IdlePort sign.
  g.box(0, H, 0, W - 1, H, D - 1, darken(WALL, 0.2));
  g.box(0, H, 0, W - 1, H, 0, DARK).box(0, H, D - 1, W - 1, H, D - 1, DARK).box(0, H, 0, 0, H, D - 1, DARK).box(W - 1, H, 0, W - 1, H, D - 1, DARK);
  g.box(4, H + 1, D - 3, W - 5, H + 2, D - 3, 0xffcf3a);
  // Entrance (front, +z) with a canopy.
  g.box(Math.floor(W / 2) - 2, 1, D - 2, Math.floor(W / 2) + 1, 3, D - 2, 0x2a3a52);
  g.box(Math.floor(W / 2) - 3, 4, D - 1, Math.floor(W / 2) + 2, 4, D - 1, BLUE);
  return g;
}

function corridor(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 1, D);
  slab(g, W, D, 0xe3ddd0, rand);
  // Blue carpet runner in the middle.
  for (let z = 2; z < D - 2; z++) for (let x = 2; x < W - 2; x++) g.set(x, 0, z, 0x7f9fd1);
  return g;
}

function room(shop: ReturnType<ShopResolver>, W: number, D: number, rand: () => number, look: RoomLook): VoxelGrid {
  const [main, accent] = (shop?.colors ?? ['#cccccc', '#888888']).map(toHex);
  const pal = paletteFor(shop?.elements[0] ?? 'neutre');
  const stage = roomStage(look.level);
  const H = 7 + stage * 2;
  const g = new VoxelGrid(W, H + 5, D);
  slab(g, W, D, lighten(pal[2], 0.4), rand);
  g.box(1, 1, 1, W - 2, H - 1, D - 2, grain(rand, look.wall ? toHex(look.wall) : lighten(main, 0.25), 0.02));
  // Shop windows on the two faces seen by the camera.
  g.box(2, 2, D - 2, W - 3, 4, D - 2, GLASS).box(W - 2, 2, 2, W - 2, 4, D - 3, GLASS);
  g.box(Math.floor(W / 2) - 1, 1, D - 2, Math.floor(W / 2), 3, D - 2, darken(main, 0.4));
  // Striped awning.
  for (let x = 1; x < W - 1; x++) g.set(x, 5, D - 1, x % 2 ? accent : 0xffffff);
  for (let z = 1; z < D - 1; z++) g.set(W - 1, 5, z, z % 2 ? accent : 0xffffff);
  // Lit windows on the upper storeys of a grown shop.
  if (stage) for (let k = 2; k < W - 2; k += 2) g.box(k, 6, D - 2, k, H - 2, D - 2, 0xffe9a8).box(W - 2, 6, k, W - 2, H - 2, k, 0xffe9a8);
  // Roof in the accent color, a sign in the category color.
  g.box(1, H, 1, W - 2, H, D - 2, darken(accent, 0.1));
  if (stage >= 2) g.box(1, H, 1, W - 2, H, 1, 0xffcf3a).box(1, H, D - 2, W - 2, H, D - 2, 0xffcf3a).box(1, H, 1, 1, H, D - 2, 0xffcf3a).box(W - 2, H, 1, W - 2, H, D - 2, 0xffcf3a);
  const cat = CATEGORY_COLOR[shop?.category ?? 'resto'] ?? ORANGE;
  g.box(3, H + 1, 3, W - 4, H + 2, D - 4, cat).box(4, H + 2, 4, W - 5, H + 2, D - 5, lighten(cat, 0.4));
  if (stage >= 3) g.box(5, H + 3, 5, W - 6, H + 4, D - 6, 0xffcf3a);
  return g;
}

/** A finished room without a shop: bare walls and an open door. */
function emptyRoom(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 6, D);
  slab(g, W, D, 0xd9d4c7, rand);
  g.box(1, 1, 1, W - 2, 4, 1, WALL).box(1, 1, 1, 1, 4, D - 2, WALL).box(1, 1, D - 2, W - 2, 1, D - 2, darken(WALL, 0.1)).box(W - 2, 1, 1, W - 2, 1, D - 2, darken(WALL, 0.1));
  g.box(1, 5, 1, W - 2, 5, 1, BLUE).box(1, 5, 1, 1, 5, D - 2, BLUE);
  g.box(3, 1, 3, 5, 2, 5, 0xc99a5b).box(6, 1, 4, 7, 1, 6, 0xb8874a);
  return g;
}

/** A room under construction: scaffolding, bricks and a small crane. */
function site(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 15, D);
  slab(g, W, D, 0xb08a5a, rand);
  for (const [x, z] of [[1, 1], [W - 2, 1], [1, D - 2], [W - 2, D - 2]]) g.box(x, 1, z, x, 7, z, ORANGE);
  for (const y of [4, 7]) g.box(1, y, 1, W - 2, y, 1, 0xffd23f).box(1, y, D - 2, W - 2, y, D - 2, 0xffd23f).box(1, y, 1, 1, y, D - 2, 0xffd23f).box(W - 2, y, 1, W - 2, y, D - 2, 0xffd23f);
  g.box(3, 1, 3, W - 5, 3, D - 5, 0xc9674a).box(3, 2, 3, W - 5, 2, D - 5, 0xd98066);
  g.box(W - 4, 1, 3, W - 4, 13, 3, 0xffcf3a).box(2, 13, 3, W - 2, 13, 3, 0xffcf3a).box(3, 10, 3, 3, 12, 3, DARK).set(3, 9, 3, 0x6b6f7a);
  return g;
}

function gate(W: number, D: number): VoxelGrid {
  const g = new VoxelGrid(W, 6, D);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) g.set(x, 0, z, 0x6b6f7a);
  const long = W >= D;
  // Jet bridge: a grey tube on legs with a blue stripe, a yellow guide line.
  if (long) {
    g.box(0, 3, 1, W - 2, 4, D - 2, 0xc9ccd3).box(0, 4, 1, W - 2, 4, D - 2, BLUE);
    for (const x of [2, W - 4]) g.box(x, 1, 2, x, 2, 2, DARK);
    for (let x = 0; x < W; x += 2) g.set(x, 0, D - 1, 0xffd23f);
  } else {
    g.box(1, 3, 0, W - 2, 4, D - 2, 0xc9ccd3).box(1, 4, 0, W - 2, 4, D - 2, BLUE);
    for (const z of [2, D - 4]) g.box(2, 1, z, 2, 2, z, DARK);
    for (let z = 0; z < D; z += 2) g.set(W - 1, 0, z, 0xffd23f);
  }
  return g;
}

function runway(W: number, D: number): VoxelGrid {
  const g = new VoxelGrid(W, 1, D);
  const long = D >= W;
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      const along = long ? z : x;
      const across = long ? x : z;
      const span = long ? W : D;
      const edge = across === 0 || across === span - 1;
      const centre = (across === Math.floor(span / 2) || across === Math.floor(span / 2) - 1) && along % 6 < 3;
      g.set(x, 0, z, edge ? (along % 4 === 0 ? 0xffe28a : 0xeeeeee) : centre ? 0xffffff : 0x3a3d48);
    }
  return g;
}

function taxiway(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 1, D);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) g.set(x, 0, z, grain(rand, 0x4a4d58, 0.03));
  // Yellow centre dot: lines up into a guide line across a row of taxiways.
  const c = Math.floor(W / 2);
  g.box(c - 1, 0, c - 1, c, 0, c, 0xffd23f);
  return g;
}

function stand(W: number, D: number): VoxelGrid {
  const g = new VoxelGrid(W, 1, D);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) g.set(x, 0, z, (x + z) % 2 ? 0xc9ccd3 : 0xc3c6cd);
  // Yellow lead-in line and stop bar, red safety box at the gate end.
  const c = Math.floor(D / 2);
  for (let x = 1; x < W - 1; x++) g.set(x, 0, c, 0xffd23f);
  g.box(2, 0, c - 3, 2, 0, c + 3, 0xffd23f);
  g.box(0, 0, 0, 0, 0, D - 1, 0xd9483b);
  return g;
}

function tower(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 22, D);
  slab(g, W, D, 0xb9b4a7, rand);
  const cx = Math.floor(W / 2);
  const cz = Math.floor(D / 2);
  g.box(cx - 2, 1, cz - 2, cx + 1, 15, cz + 1, grain(rand, WALL, 0.02));
  g.box(cx - 4, 16, cz - 4, cx + 3, 18, cz + 3, BLUE).box(cx - 3, 17, cz - 3, cx + 2, 17, cz + 2, 0x1a2333);
  g.box(cx - 4, 19, cz - 4, cx + 3, 19, cz + 3, DARK).box(cx - 1, 20, cz - 1, cx, 21, cz, 0xff4a3d);
  return g;
}

function tree(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 10, D);
  const c = Math.floor(W / 2);
  g.box(c - 1, 1, c - 1, c, 3, c, 0x7a5230);
  const leaf = [0x4f9d4a, 0x5fb35a, 0x468c42];
  for (let y = 4; y <= 8; y++)
    for (let z = 0; z < D; z++)
      for (let x = 0; x < W; x++) {
        const dx = x - c + 0.5;
        const dz = z - c + 0.5;
        const dy = (y - 6) * 1.2;
        if (dx * dx + dz * dz + dy * dy < 9.5 + rand()) g.set(x, y, z, leaf[Math.floor(rand() * 3)]);
      }
  return g;
}

function bench(W: number, D: number): VoxelGrid {
  const g = new VoxelGrid(W, 4, D);
  g.box(1, 1, 2, W - 2, 1, 2, DARK).box(1, 1, D - 3, W - 2, 1, D - 3, DARK);
  g.box(1, 2, 2, W - 2, 2, D - 3, ORANGE).box(1, 3, 2, W - 2, 3, 2, darken(ORANGE, 0.2));
  return g;
}

function flowerBed(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 3, D);
  g.box(0, 1, 0, W - 1, 1, D - 1, 0xb08a5a).box(1, 1, 1, W - 2, 1, D - 2, 0x5b3d24);
  const petals = [0xff6b8b, 0xffd23f, 0xffffff, 0xb983ff];
  for (let z = 1; z < D - 1; z++) for (let x = 1; x < W - 1; x++) if ((x + z) % 2 === 0) g.set(x, 2, z, petals[Math.floor(rand() * petals.length)]);
  return g;
}

function fountain(W: number, D: number): VoxelGrid {
  const g = new VoxelGrid(W, 8, D);
  g.box(0, 1, 0, W - 1, 2, D - 1, 0xc7c2b6).box(1, 2, 1, W - 2, 2, D - 2, 0x58b7e8);
  const c = Math.floor(W / 2);
  g.box(c - 1, 3, c - 1, c, 4, c, 0xc7c2b6).box(c - 1, 5, c - 1, c, 6, c, 0x9ad9f5).set(c, 7, c, 0xd8f3ff);
  return g;
}

function museum(W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 16, D);
  slab(g, W, D, 0xe6dfcf, rand);
  g.box(1, 1, 1, W - 3, 7, D - 3, 0xf1ead9).box(2, 2, D - 3, W - 4, 5, D - 3, 0x2a3a52);
  // Colonnade on both visible faces, stepped roof, a little plane on top.
  for (let x = 1; x < W - 1; x += 3) g.box(x, 1, D - 2, x, 7, D - 2, 0xffffff);
  for (let z = 1; z < D - 1; z += 3) g.box(W - 2, 1, z, W - 2, 7, z, 0xffffff);
  g.box(0, 8, 0, W - 1, 8, D - 1, 0xd8cfb8).box(2, 9, 2, W - 3, 9, D - 3, 0xe56b4f).box(4, 10, 4, W - 5, 10, D - 5, 0xc9553c);
  const [cx, cz] = [Math.floor(W / 2), Math.floor(D / 2)];
  g.box(cx, 11, cz, cx, 12, cz, 0x6b6f7a).box(cx - 3, 13, cz, cx + 3, 13, cz, 0xffcf3a).box(cx, 13, cz - 3, cx + 1, 13, cz + 3, 0xffcf3a).box(cx - 3, 14, cz, cx - 3, 14, cz, 0xe0552f);
  return g;
}

/** Decorations and monuments of the countries. */
function countryDecor(kind: DecorKind | MonumentKind, W: number, D: number, rand: () => number): VoxelGrid {
  const g = new VoxelGrid(W, 26, D);
  const c = Math.floor(W / 2);
  switch (kind) {
    case 'decor_melodia':
      g.box(1, 1, 1, 4, 7, 4, 0x2a2440).box(2, 2, 5, 3, 3, 5, 0xc86bfa).box(2, 5, 5, 3, 6, 5, 0xffd23f).box(5, 2, 2, 5, 3, 3, 0xc86bfa).box(5, 5, 2, 5, 6, 3, 0xffd23f);
      return g;
    case 'decor_tropicalia':
      g.box(0, 1, 0, 5, 1, 5, 0xf0dda0).box(2, 2, 2, 3, 7, 3, 0x9a6a3a);
      g.box(0, 8, 2, 5, 8, 3, 0x2fa84f).box(2, 8, 0, 3, 8, 5, 0x2fa84f).box(1, 9, 1, 4, 9, 4, 0x3cc463).set(0, 7, 2, 0x2fa84f).set(5, 7, 3, 0x2fa84f).set(3, 7, 0, 0x2fa84f).set(2, 7, 5, 0x2fa84f);
      g.set(4, 7, 3, 0xff7a59).set(3, 7, 4, 0xff7a59);
      return g;
    case 'decor_gourmandie': {
      const col = [0xff5e7e, 0x7cc6fe, 0xffb03a][Math.floor(rand() * 3)];
      g.box(1, 1, 1, 4, 1, 4, 0xffe0b5).box(2, 2, 2, 3, 5, 3, 0xffffff);
      g.box(0, 6, 2, 5, 10, 3, col).box(1, 5, 2, 4, 11, 3, col).box(1, 7, 3, 4, 9, 3, 0xffffff).box(2, 8, 3, 3, 8, 3, col);
      return g;
    }
    case 'decor_bitopia':
      g.box(1, 1, 1, 4, 9, 4, 0x1b1f5e).box(1, 6, 4, 4, 8, 4, 0x7cffcb).box(4, 6, 1, 4, 8, 4, 0x7cffcb).box(1, 4, 4, 4, 4, 4, 0xff4fd8).box(4, 4, 1, 4, 4, 4, 0xff4fd8).box(1, 10, 1, 4, 10, 4, 0x3fa7ff);
      return g;
    case 'decor_givrebourg':
      g.box(2, 1, 2, 3, 2, 3, 0x6b4a2b);
      for (let i = 0; i < 3; i++) g.box(i, 3 + i * 2, i, 5 - i, 3 + i * 2, 5 - i, 0x2f6b4f).box(i, 4 + i * 2, i, 5 - i, 4 + i * 2, 5 - i, 0xf4f8ff);
      g.box(2, 9, 2, 3, 10, 3, 0xffd23f);
      return g;
    case 'decor_desolande':
      g.box(0, 1, 0, 5, 1, 5, 0xd9b26f).box(2, 2, 2, 3, 9, 3, 0x5f8f3a).box(0, 5, 2, 1, 5, 3, 0x5f8f3a).box(0, 6, 2, 0, 7, 3, 0x6ea045).box(4, 4, 2, 5, 4, 3, 0x5f8f3a).box(5, 5, 2, 5, 7, 3, 0x6ea045).box(2, 10, 2, 3, 10, 3, 0xff6b8b);
      return g;
    case 'decor_nuagelande':
      g.box(1, 1, 1, 4, 3, 4, 0xffc8f0).box(2, 4, 2, 3, 5, 3, 0x9ad5ff).box(0, 6, 1, 5, 8, 4, 0xffffff).box(1, 6, 0, 4, 8, 5, 0xffffff).box(1, 9, 2, 3, 10, 4, 0xffffff);
      return g;
    case 'decor_infernia':
      g.box(1, 1, 1, 4, 1, 4, 0x2b0f1e).box(2, 2, 2, 3, 3, 3, 0x2b0f1e).box(0, 4, 0, 5, 5, 5, 0x4a2030).box(1, 6, 1, 4, 7, 4, 0xff5a1f).box(2, 8, 2, 3, 9, 3, 0xffb03a).set(2, 10, 3, 0xffe27a);
      return g;
    case 'monument_melodia':
      slab(g, W, D, 0x3d2c8d, rand);
      g.box(2, 1, 4, 9, 6, 7, 0xff6fb5).box(3, 7, 4, 8, 7, 7, 0xff6fb5).box(3, 8, 4, 8, 11, 7, 0xff6fb5).box(4, 3, 8, 7, 5, 8, 0x2a2440).box(5, 6, 8, 6, 20, 8, 0xffd23f).box(5, 12, 5, 6, 20, 7, 0x8b5a2b).box(4, 21, 5, 7, 24, 7, 0x8b5a2b);
      return g;
    case 'monument_tropicalia':
      slab(g, W, D, 0xf0dda0, rand);
      for (let k = 0; k < 3; k++) {
        const y = 1 + k * 7;
        const col = [0xa8672f, 0xff7a59, 0x2ec4a6][k];
        g.box(3, y, 3, 8, y + 6, 8, col).box(4, y + 4, 9, 4, y + 5, 9, 0xffffff).box(7, y + 4, 9, 7, y + 5, 9, 0xffffff).box(4, y + 1, 9, 7, y + 2, 9, 0x4a2a14).box(9, y + 4, 4, 9, y + 5, 4, 0xffffff).box(9, y + 4, 7, 9, y + 5, 7, 0xffffff).box(9, y + 1, 4, 9, y + 2, 7, 0x4a2a14);
      }
      g.box(0, 17, 5, 11, 19, 6, 0xffcf5c).box(4, 22, 4, 7, 23, 7, 0xffcf5c);
      return g;
    case 'monument_gourmandie':
      slab(g, W, D, 0xffe0b5, rand);
      for (let k = 0; k < 4; k++) {
        const m = 1 + k;
        const y = 1 + k * 5;
        g.box(m, y, m, W - 1 - m, y + 3, D - 1 - m, k % 2 ? 0xff9ab0 : 0xc98a5b).box(m, y + 4, m, W - 1 - m, y + 4, D - 1 - m, 0xffffff);
        for (let i = m; i < W - m; i += 2) g.set(i, y + 3, D - 1 - m, 0xffffff).set(W - 1 - m, y + 3, i, 0xffffff);
      }
      g.box(5, 21, 5, 6, 23, 6, 0xd7263d);
      return g;
    case 'monument_bitopia':
      slab(g, W, D, 0x1b1f5e, rand);
      g.box(0, 1, 4, 2, 18, 7, 0x232a72).box(9, 1, 4, 11, 18, 7, 0x232a72).box(0, 19, 4, 11, 21, 7, 0x232a72);
      for (let y = 1; y < 19; y++) for (let x = 3; x < 9; x++) g.set(x, y, 5, (x + y) % 3 ? 0x3fa7ff : 0x7cffcb);
      for (let y = 2; y < 20; y += 3) g.set(1, y, 8, 0xff4fd8).set(10, y, 8, 0xff4fd8).set(12 - 1, y, 5, 0xff4fd8);
      return g;
    case 'monument_givrebourg':
      slab(g, W, D, 0xf4f8ff, rand);
      g.box(2, 1, 2, 9, 9, 9, 0xa8e6ff).box(4, 1, 10, 7, 5, 10, 0x4a7bd1);
      for (const [x, z] of [[0, 0], [9, 0], [0, 9], [9, 9]]) g.box(x, 1, z, x + 2, 13, z + 2, 0xc7f0ff).box(x + 1, 14, z + 1, x + 1, 17, z + 1, 0xffffff);
      g.box(4, 10, 4, 7, 17, 7, 0xc7f0ff).box(5, 18, 5, 6, 22, 6, 0xffffff);
      return g;
    case 'monument_desolande':
      slab(g, W, D, 0xb8a07a, rand);
      // Rusty dinosaur: legs, body, tail, long neck and head.
      for (const x of [3, 7]) for (const z of [4, 7]) g.box(x, 1, z, x + 1, 5, z, 0x7a5c3e);
      g.box(2, 6, 4, 9, 11, 7, 0x9c6a42).box(2, 9, 4, 9, 9, 7, 0x8f8f8f).box(0, 7, 5, 1, 9, 6, 0x9c6a42);
      g.box(8, 12, 5, 9, 18, 6, 0x9c6a42).box(8, 18, 4, 11, 21, 7, 0xb5794b).box(10, 18, 4, 11, 18, 7, 0xe8e0cc).set(9, 20, 8, 0xffd23f).set(11, 20, 5, 0xffd23f);
      for (let x = 2; x < 10; x += 2) g.box(x, 12, 5, x, 13, 6, 0xd98a4f);
      return g;
    case 'monument_nuagelande': {
      slab(g, W, D, 0xf4f0ff, rand);
      const bands = [0xff6b6b, 0xffb03a, 0xffe27a, 0x7fd98a, 0x6bb8ff, 0xb983ff];
      for (let y = 1; y < 24; y++)
        for (let x = 0; x < W; x++) {
          const dist = Math.hypot((x - 5.5) * 1.9, y - 8);
          const k = Math.floor(14 - dist);
          if (y >= 8 && k >= 0 && k < 6) g.box(x, y, 5, x, y, 6, bands[k]);
        }
      g.box(0, 1, 3, 3, 8, 8, 0xffffff).box(8, 1, 3, 11, 8, 8, 0xffffff).box(1, 9, 4, 3, 10, 7, 0xffffff).box(8, 9, 4, 10, 10, 7, 0xffffff);
      return g;
    }
    case 'monument_infernia':
      slab(g, W, D, 0x2b0f1e, rand);
      g.box(0, 1, 3, 2, 17, 8, 0x3a1a24).box(9, 1, 3, 11, 17, 8, 0x3a1a24).box(0, 18, 3, 11, 20, 8, 0x4a2030);
      for (let y = 1; y < 18; y++) for (let x = 3; x < 9; x++) g.set(x, y, 5, y < 5 + rand() * 6 ? 0xffb03a : y < 13 ? 0xff5a1f : 0x7a1630);
      g.box(0, 21, 5, 1, 24, 6, 0xe8e0cc).box(10, 21, 5, 11, 24, 6, 0xe8e0cc).box(c - 3, 19, 9, c - 2, 19, 9, 0xffe27a).box(c + 1, 19, 9, c + 2, 19, 9, 0xffe27a);
      return g;
  }
}

/** Ghost of the building being placed: its footprint, green if it fits, red if not. */
export function buildGhostModel(p: Placed, ok: boolean): VoxelGrid {
  const r = footprint(p);
  const g = new VoxelGrid(r.w * TILE, 2, r.d * TILE);
  const color = ok ? 0x6be37a : 0xff5a5a;
  g.box(0, 0, 0, r.w * TILE - 1, 0, r.d * TILE - 1, lighten(color, 0.3));
  g.box(0, 1, 0, r.w * TILE - 1, 1, 0, color).box(0, 1, r.d * TILE - 1, r.w * TILE - 1, 1, r.d * TILE - 1, color);
  g.box(0, 1, 0, 0, 1, r.d * TILE - 1, color).box(r.w * TILE - 1, 1, 0, r.w * TILE - 1, 1, r.d * TILE - 1, color);
  return g;
}

/** Height above the ground where the marker of a building floats, in voxels. */
export const kindHeight = (p: Placed) => (p.kind === 'tour' ? 24 : p.kind === 'terminal' ? 14 : p.kind === 'salle' ? 12 : FLAT.includes(p.kind) ? 3 : p.kind.startsWith('monument') ? 24 : p.kind === 'musee' ? 16 : 10);
