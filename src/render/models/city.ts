/**
 * Cube art models of the flat airport. One tile of
 * the layout is TILE voxels wide; each model is built at its rotated
 * footprint, its corner at the origin, standing on y = 1 (y = 0 is the ground).
 */
import { footprint, PLOT, plotKey, shopOf, type BuildingKind, type CityLayout, type Placed, type ShopResolver } from '../../core/city';
import { darken, grain, lighten, NEUTRAL_PALETTE, paletteFor, rng, toHex } from '../palette';
import { VoxelGrid } from '../voxel';

export const TILE = 6;

const [WALL, BLUE, DARK, ORANGE] = NEUTRAL_PALETTE.map(toHex);
const GRASS = [0x8cc06b, 0x84b964];
const LOCKED = [0x93a765, 0x8c9f5f];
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
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / TILE);
      const tz = Math.floor(z / TILE);
      const seam = x % TILE === 0 || z % TILE === 0;
      const airside = tx >= layout.airsideX;
      // Land not bought yet: dry darker grass, with the plot edges marked.
      const locked = !airside && !!layout.plots && !layout.plots.includes(plotKey(Math.floor(tx / PLOT), Math.floor(tz / PLOT)));
      const plotEdge = locked && (x % (TILE * PLOT) === 0 || z % (TILE * PLOT) === 0);
      const base = airside ? (tz % 2 ? 0xb9bcc4 : 0xb3b6be) : locked ? LOCKED[(tx + tz) % 2] : GRASS[(tx + tz) % 2];
      g.set(x, 0, z, grain(rand, plotEdge ? 0xd8c27a : seam ? darken(base, airside ? 0.12 : 0.06) : base, 0.03));
    }
  return g;
}

/** Kinds one voxel high, drawn into the ground mesh instead of their own. */
export const FLAT: BuildingKind[] = ['couloir', 'voie', 'stand', 'piste'];

/** The land with everything flat on it (corridors, taxiways, stands, runway), as one model. */
export function buildSurfaceModel(layout: CityLayout): VoxelGrid {
  const g = new VoxelGrid(layout.width * TILE, 2, layout.depth * TILE);
  g.stamp(buildGroundModel(layout), 0, 0, 0);
  for (const p of layout.items) if (FLAT.includes(p.kind)) g.stamp(buildPlacedModel(p), p.x * TILE, 1, p.z * TILE);
  return g;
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
export const kindHeight = (p: Placed) => (p.kind === 'tour' ? 24 : p.kind === 'terminal' ? 14 : p.kind === 'salle' ? 12 : FLAT.includes(p.kind) ? 3 : 8);
