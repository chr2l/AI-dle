import type { Element } from '../../core/types';
import { lighten, pick } from '../palette';
import { VoxelGrid } from '../voxel';

/** Colors and plants of the countries, for the land around the airport and the country decorations. */
export interface Theme {
  /** Background color behind the scene. */
  sky: number;
  ground: number;
  groundAlt: number;
  /** Draws one decor item with its base at (x, y, z) in grid coordinates. */
  item: (g: VoxelGrid, x: number, y: number, z: number, rand: () => number, pal: number[]) => void;
}

const tree = (g: VoxelGrid, x: number, y: number, z: number, trunk: number, leaves: number, h: number) => {
  g.box(x, y, z, x, y + h - 1, z, trunk);
  g.box(x - 1, y + h, z - 1, x + 1, y + h + 1, z + 1, leaves).set(x, y + h + 2, z, lighten(leaves, 0.1));
};

const THEMES: Record<Element, Theme> = {
  neutre: {
    sky: 0x8fd3ff,
    ground: 0x6aa84f, groundAlt: 0x5e9a45,
    item: (g, x, y, z, rand) => (rand() < 0.75 ? tree(g, x, y, z, 0x7a4b2a, pick(rand, [0x3f9b4a, 0x2f8a3f, 0x58b05a]), 2 + Math.floor(rand() * 2)) : g.box(x, y, z, x + 1, y, z + 1, 0xe8d36b)),
  },
  tropicalia: {
    sky: 0x6fd6ff,
    ground: 0xe9d38f, groundAlt: 0x7bc96f,
    item: (g, x, y, z, rand) => {
      if (rand() < 0.3) return void g.box(x - 1, y - 1, z - 1, x + 2, y - 1, z + 2, 0x2ec4d6); // lagoon
      const h = 4 + Math.floor(rand() * 3);
      g.box(x, y, z, x, y + h - 1, z, 0x8b5a2b);
      for (const [dx, dz] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [1, 1], [-1, 1], [1, -1]]) g.set(x + dx, y + h - (Math.abs(dx) + Math.abs(dz) > 1 ? 0 : 1), z + dz, 0x2fa84f);
      g.set(x, y + h, z, 0x1d8a6e);
    },
  },
  givrebourg: {
    sky: 0xbfe0ff,
    ground: 0xf2f8ff, groundAlt: 0xdcefff,
    item: (g, x, y, z, rand) => {
      if (rand() < 0.3) return void g.box(x, y, z, x + 1, y + 1 + Math.floor(rand() * 2), z + 1, 0xa8e6ff);
      g.set(x, y, z, 0x6b4a2b);
      for (let i = 0; i < 4; i++) g.box(x - (3 - i) + 1, y + 1 + i, z - (3 - i) + 1, x + (3 - i) - 1, y + 1 + i, z + (3 - i) - 1, i % 2 ? 0x2f6b4f : 0xf4f8ff);
      g.set(x, y + 5, z, 0xf4f8ff);
    },
  },
  desolande: {
    sky: 0xf6c47a,
    ground: 0xd9b26f, groundAlt: 0xcfa45e,
    item: (g, x, y, z, rand) => {
      if (rand() < 0.4) return void g.box(x, y, z, x + 1 + Math.floor(rand() * 2), y + Math.floor(rand() * 2), z + 1, 0x9c7a54);
      const h = 3 + Math.floor(rand() * 3);
      g.box(x, y, z, x, y + h, z, 0x5f8f3a).box(x - 1, y + 2, z, x - 1, y + 3, z, 0x5f8f3a).box(x + 1, y + 1, z, x + 1, y + 2, z, 0x5f8f3a);
    },
  },
  infernia: {
    sky: 0x3a1520,
    ground: 0x3b2a2a, groundAlt: 0x4a3030,
    item: (g, x, y, z, rand) => {
      if (rand() < 0.45) return void g.box(x - 1, y - 1, z - 1, x + 1, y - 1, z + 1, pick(rand, [0xff5a1f, 0xffa024])); // lava pool
      const h = 2 + Math.floor(rand() * 4);
      g.box(x, y, z, x, y + h, z, 0x1e1418).set(x, y + h + 1, z, 0xff5a1f);
    },
  },
  bitopia: {
    sky: 0x0c0f2e,
    ground: 0x1b1f5e, groundAlt: 0x232a72,
    item: (g, x, y, z, rand, pal) => {
      const h = 1 + Math.floor(rand() * 4);
      g.box(x, y, z, x + 1, y + h, z + 1, pick(rand, [pal[1], pal[3], pal[0]])).box(x, y + h + 1, z, x + 1, y + h + 1, z + 1, 0xffffff);
    },
  },
  melodia: {
    sky: 0x4b3285,
    ground: 0x8e6bd1, groundAlt: 0x7f5cc2,
    item: (g, x, y, z, rand, pal) => {
      if (rand() < 0.5) return void g.box(x, y, z, x + 1, y + 3, z + 1, 0x1e1b2e).set(x, y + 2, z + 2, pal[1]).set(x + 1, y + 1, z + 2, pal[1]);
      g.box(x, y, z, x, y + 4, z, 0x1e1b2e).box(x - 1, y, z, x - 1, y + 1, z + 1, 0x1e1b2e).box(x + 1, y + 4, z, x + 2, y + 4, z, 0x1e1b2e); // musical note
    },
  },
  gourmandie: {
    sky: 0xffc9d9,
    ground: 0xffe0b5, groundAlt: 0x9ad18b,
    item: (g, x, y, z, rand, pal) => {
      const h = 3 + Math.floor(rand() * 2);
      g.box(x, y, z, x, y + h - 1, z, 0xf4f4f0);
      g.box(x - 1, y + h, z - 1, x + 1, y + h + 2, z + 1, pick(rand, [pal[3], 0xd7263d, 0x7cc6fe])).set(x, y + h + 1, z + 2, 0xffffff);
    },
  },
  nuagelande: {
    sky: 0xa9d8ff,
    ground: 0xcfe8ff, groundAlt: 0xbcdcf7,
    item: (g, x, y, z, rand) => {
      g.box(x - 1, y, z - 1, x + 1, y + 1, z + 1, 0xffffff).box(x, y + 2, z, x + 1 + Math.floor(rand() * 2), y + 2, z, 0xffffff);
    },
  },
};

/** Small car (nose toward +z) for the road loop. */
export function buildCarModel(color: number): VoxelGrid {
  const g = new VoxelGrid(3, 3, 5);
  g.box(0, 1, 0, 2, 1, 4, color).box(0, 2, 1, 2, 2, 3, lighten(color, 0.2)).box(0, 2, 3, 2, 2, 3, 0x7fb7e6);
  g.set(0, 0, 1, 0x222222).set(2, 0, 1, 0x222222).set(0, 0, 3, 0x222222).set(2, 0, 3, 0x222222);
  return g;
}

/** Colors and plants of a country. */
export function sceneryTheme(element: Element): Theme {
  return THEMES[element] ?? THEMES.neutre;
}
