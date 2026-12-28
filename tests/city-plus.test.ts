import { describe, expect, it } from 'vitest';
import { gameStarterLayout, place, quarters, starsFor, suggestGate, suggestRoom, touchLayout, type BuildingKind } from '../src/core/city';
import { cityBeauty, cityPaint, cityPlace, cityStars, extendRunway, floorBonus, lockReason, openGates, runwayLength } from '../src/core/cityGame';
import { DECOR_KINDS, MONUMENT_KINDS } from '../src/core/data/decor';
import { COUNTRIES } from '../src/core/data/countries';
import { PLANE_BY_ID, PLANE_MODELS } from '../src/core/data/planes';
import { TECHS } from '../src/core/data/research';
import { TERRAINS } from '../src/core/data/terrains';
import { destinationsFor } from '../src/core/destinations';
import { buildFloor, buyPlane, collectFlight, finishBuild, sendFlight } from '../src/core/engine';
import { buildFromParts, deployPlane, liveryOf, missingParents, PARTS_NEEDED, setLivery, startWorkshop, storePlane, workshopDuration } from '../src/core/fleet';
import { update } from '../src/core/game';
import { franchise } from '../src/core/prestige';
import { deserialize, serialize } from '../src/core/save';
import { createInitialState, newPlane } from '../src/core/state';
import { arrivalRate, planeSeries, planeStats } from '../src/core/stats';
import { buildPlacedModel } from '../src/render/models/city';

const T0 = 1_700_000_000_000;
const rich = () => {
  const s = createInitialState(T0, 1);
  s.coins = 1e12;
  s.level = 20;
  return s;
};
const put = (s: ReturnType<typeof rich>, kind: BuildingKind, x: number, z: number) => cityPlace(s, { uid: 'new', kind, x, z, rot: 0 });

describe('decorations (step 4)', () => {
  it('unlocks a decoration with the country and its monument with the research', () => {
    const s = rich();
    expect(put(s, 'decor_melodia', 9, 12).ok).toBe(false);
    s.discovered = ['melodia'];
    expect(put(s, 'decor_melodia', 9, 12).ok).toBe(true);
    expect(lockReason(s, 'monument_melodia')).not.toBeNull();
    s.research = TECHS.filter((t) => t.countryId === 'melodia').map((t) => t.id);
    expect(put(s, 'monument_melodia', 8, 14).ok).toBe(true);
    expect(put(s, 'monument_melodia', 8, 8).ok).toBe(false); // only one
  });

  it('gives +15 % to the rooms of a country beside its themed quarter', () => {
    const s = rich();
    s.discovered = ['tropicalia'];
    const spot = suggestRoom(s.city!)!;
    buildFloor(s, T0, spot);
    finishBuild(s, T0);
    s.floors[0].shop = { defId: 'surf', level: 1, stars: 1, stock: 0 };
    const free: [number, number][] = [];
    for (let z = 4; z < 16; z++) for (let x = 8; x < 19; x++) if (Math.max(Math.abs(x - spot.x), Math.abs(z - spot.z)) <= 3) free.push([x, z]);
    let laid = 0;
    // Three decorations in a row somewhere close.
    for (const [x, z] of free) {
      if (laid) break;
      const row = [0, 1, 2].map((k) => ({ uid: `t${k}`, kind: 'decor_tropicalia' as const, x: x + k, z, rot: 0 as const }));
      const draft = structuredClone(s.city!);
      if (row.every((p) => place(draft, p))) laid = row.filter((p) => put(s, p.kind, p.x, p.z).ok).length;
    }
    expect(laid).toBe(3);
    expect(quarters(s.city!)).toHaveLength(1);
    expect(floorBonus(s, 0)!.quarter).toBe(true);
    s.floors[0].shop!.defId = 'karaoke';
    expect(floorBonus(s, 0)!.quarter).toBe(false);
  });

  it('counts beauty into stars that bring more passengers', () => {
    const s = rich();
    s.discovered = COUNTRIES.map((c) => c.id);
    const before = arrivalRate(s);
    expect(cityStars(s)).toBe(1);
    let n = 0;
    for (let x = 8; x < 19 && n < 12; x++) for (let z = 4; z < 16 && n < 12; z++) if (put(s, 'parterre', x, z).ok) n++;
    expect(cityBeauty(s)).toBeGreaterThanOrEqual(24);
    expect(cityStars(s)).toBe(starsFor(cityBeauty(s)));
    expect(arrivalRate(s)).toBeGreaterThan(before);
  });

  it('paints the floor of the terminal side only, for free', () => {
    const s = rich();
    const coins = s.coins;
    expect(cityPaint(s, 12, 7, 'rouge').ok).toBe(true);
    expect(s.city!.paint!['12,7']).toBe('rouge');
    expect(cityPaint(s, 25, 7, 'rouge').ok).toBe(false);
    expect(cityPaint(s, 0, 0, 'rouge').ok).toBe(false); // not bought
    expect(cityPaint(s, 12, 7, null).ok).toBe(true);
    expect(s.city!.paint!['12,7']).toBeUndefined();
    expect(s.coins).toBe(coins);
  });

  it('has a model for every decoration', () => {
    for (const kind of [...DECOR_KINDS, ...MONUMENT_KINDS, 'musee'] as BuildingKind[])
      expect(buildPlacedModel({ uid: 'a', kind, x: 0, z: 0, rot: 0 }).count(), kind).toBeGreaterThan(20);
  });
});

describe('plane collection (step 5)', () => {
  it('has 30 planes, each country with one to buy and one to assemble', () => {
    expect(PLANE_MODELS).toHaveLength(30);
    for (const c of COUNTRIES) {
      const own = PLANE_MODELS.filter((m) => m.elements[0] === c.id && m.elements.length === 1);
      expect(own.map((m) => m.source).sort(), c.id).toEqual(['concession', 'pieces']);
      // It can reach its own country without any upgrade.
      const far = Math.max(...Array.from({ length: 30 }, (_, i) => destinationsFor(i, c.id, T0)).flat().map((d) => d.distance));
      for (const m of own) expect(m.range, m.id).toBeGreaterThanOrEqual(far);
    }
  });

  it('builds a plane from ten parts, found on flights', () => {
    const s = rich();
    s.lounge.passengers = 10;
    const dest = destinationsFor(s.seed, 'melodia', T0)[0];
    s.planes[0].upgrades.range = 10;
    expect(sendFlight(s, s.planes[0].uid, dest, T0).ok).toBe(true);
    const res = collectFlight(s, s.planes[0].uid, T0 + 1e8, () => 0);
    expect(res.ok && res.value.parts).toEqual({ modelId: 'disco', n: 1 });
    expect(buildFromParts(s, 'disco').ok).toBe(false);
    s.parts.disco = PARTS_NEEDED;
    expect(buildFromParts(s, 'disco').ok).toBe(true);
    expect(s.parts.disco).toBe(0);
    expect(s.planes[1].modelId).toBe('disco');
  });

  it('crosses two planes at the workshop and keeps the parents', () => {
    const s = rich();
    s.discovered = ['melodia', 'tropicalia'];
    expect(startWorkshop(s, 'samba', T0).ok).toBe(false);
    buyPlane(s, 'diapason');
    expect(missingParents(s, PLANE_BY_ID.samba)).toEqual(['tropicalia']);
    buyPlane(s, 'pelican');
    expect(startWorkshop(s, 'samba', T0).ok).toBe(true);
    update(s, T0 + 1000);
    expect(s.workshop).toBeDefined();
    const tick = update(s, T0 + workshopDuration(PLANE_BY_ID.samba) * 1000);
    expect(tick.crossed).toBe('samba');
    expect([...s.planes, ...s.museum].map((p) => p.modelId)).toEqual(['coucou', 'diapason', 'pelican', 'samba']);
  });

  it('moves planes between gates and museum, crew left behind', () => {
    const s = rich();
    buyPlane(s, 'albatros');
    buyPlane(s, 'libellule'); // no gate left
    const [coucou] = s.planes;
    expect(deployPlane(s, s.museum[0].uid).ok).toBe(false);
    expect(deployPlane(s, s.museum[0].uid, coucou.uid).ok).toBe(true);
    expect(s.planes.map((p) => p.modelId)).toEqual(['albatros', 'libellule']);
    expect(storePlane(s, s.planes[0].uid).ok).toBe(true);
    expect(storePlane(s, s.planes[0].uid).ok).toBe(false); // keep one
  });

  it('asks for a longer runway for big planes', () => {
    const s = rich();
    buyPlane(s, 'baleine');
    s.lounge.passengers = 10;
    const dest = destinationsFor(s.seed, 'melodia', T0)[0];
    expect(sendFlight(s, s.planes[1].uid, dest, T0).ok).toBe(false);
    expect(extendRunway(s).ok).toBe(true);
    expect(runwayLength(s)).toBe(15);
    expect(openGates(s)).toBe(2);
    expect(sendFlight(s, s.planes[1].uid, dest, T0).ok).toBe(true);
    expect(extendRunway(s).ok).toBe(true);
    expect(extendRunway(s).ok).toBe(false);
  });

  it('pays complete series and wears the colors of known countries', () => {
    const s = rich();
    const before = planeStats(s, s.planes[0]).ticketPct;
    s.dex.planes = PLANE_MODELS.filter((m) => !m.elements.length).map((m) => m.id);
    expect(planeSeries(s)[0]).toMatchObject({ id: 'neutre', owned: 5, total: 5 });
    expect(planeStats(s, s.planes[0]).ticketPct).toBeCloseTo(before + 0.05);
    expect(setLivery(s, s.planes[0].uid, 'infernia').ok).toBe(false);
    s.discovered = ['infernia'];
    expect(setLivery(s, s.planes[0].uid, 'infernia').ok).toBe(true);
    expect(liveryOf(s.planes[0])).toBe('infernia');
  });
});

describe('new airport (step 6)', () => {
  it('starts every land with a working airport and room to grow', () => {
    for (const t of TERRAINS)
      for (let seed = 1; seed <= 12; seed++) {
        const layout = gameStarterLayout(t.id, seed);
        expect(layout.blocked?.length ?? 0, t.id).toBeGreaterThanOrEqual(t.obstacle ? 12 : 0);
        const s = createInitialState(T0, seed, t.id);
        expect(openGates(s)).toBe(2);
        // Buying the whole land leaves space for at least 30 rooms and 5 gates.
        for (let pz = 0; pz < 6; pz++) for (let px = 0; px < 5; px++) if (!s.city!.plots!.includes(`${px},${pz}`)) s.city!.plots!.push(`${px},${pz}`);
        touchLayout(s.city!);
        let rooms = 0;
        for (let spot = suggestRoom(s.city!); spot && rooms < 30; spot = suggestRoom(s.city!), rooms++) place(s.city!, { uid: `r${rooms}`, kind: 'salle', ...spot });
        expect(rooms, `${t.id} ${seed}`).toBe(30);
        expect(suggestGate(s.city!)).not.toBeNull();
      }
  });

  it('refuses to build on water and keeps the museum when moving', () => {
    const s = rich();
    s.stats.totalCoins = 1e9;
    buyPlane(s, 'albatros');
    buyPlane(s, 'libellule');
    s.parts = { disco: 4 };
    const res = franchise(s, T0, 'ile');
    if (!res.ok) throw new Error(res.error);
    const n = res.value;
    expect(n.city!.terrain).toBe('ile');
    expect(n.museum.map((p) => p.modelId)).toEqual(['libellule']);
    expect(n.planes.map((p) => p.modelId)).toEqual(['coucou']);
    expect(n.parts).toEqual({ disco: 4 });
    n.coins = 1e9;
    const [x, z] = n.city!.blocked![0].split(',').map(Number);
    n.city!.plots!.push(`${Math.floor(x / 4)},${Math.floor(z / 4)}`);
    expect(cityPlace(n, { uid: 'new', kind: 'arbre', x, z, rot: 0 }).ok).toBe(false);
  });

  it('gives old saves the runway their fleet needs', () => {
    const s = createInitialState(T0, 1);
    s.planes.push(newPlane('big', 'baleine', 'Baleine', '#ffffff'));
    const raw = JSON.parse(serialize(s));
    raw.version = 3;
    delete raw.museum;
    delete raw.parts;
    const back = deserialize(JSON.stringify(raw), T0)!;
    expect(runwayLength(back)).toBe(15);
    expect(back.museum).toEqual([]);
    expect(deserialize(serialize(back), T0)!.city!.items.find((p) => p.kind === 'piste')!.len).toBe(15);
  });
});
