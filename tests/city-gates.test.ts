import { describe, expect, it } from 'vitest';
import { airsideLinked, connected, footprint, gameStarterLayout, gatesInService, suggestGate, suggestRoom, touching } from '../src/core/city';
import { buyPlot, cityPlace, cityPrice, cityRemove, gateCount, gatePrice, openGates, refund, topUpGates } from '../src/core/cityGame';
import { buildFloor, buyPlane, finishBuild, sendFlight } from '../src/core/engine';
import { destinationsFor } from '../src/core/destinations';
import { deserialize, serialize } from '../src/core/save';
import { createInitialState, newPlane } from '../src/core/state';
import { loungeCap } from '../src/core/stats';

const T0 = 1_700_000_000_000;

describe('gates replace the hangar', () => {
  it('starts with two gates in service, and one more plane needs one more gate', () => {
    const s = createInitialState(T0, 1);
    s.coins = 1e9;
    s.level = 20;
    expect(gateCount(s)).toBe(2);
    expect(openGates(s)).toBe(2);
    expect(buyPlane(s, 'libellule').ok).toBe(true);
    expect(buyPlane(s, 'libellule').ok).toBe(true);
    expect([s.planes.length, s.museum.length]).toEqual([2, 1]); // no gate: on show at the museum
    const cap = loungeCap(s);
    const before = s.coins;
    const price = gatePrice(s);
    expect(cityPlace(s, { uid: 'new', kind: 'porte', ...suggestGate(s.city!)! }).ok).toBe(true);
    expect(before - s.coins).toBe(price);
    expect(openGates(s)).toBe(3); // stand, taxiway and corridor were laid with it
    expect(loungeCap(s)).toBe(cap + 10);
    expect(gatePrice(s)).toBeGreaterThan(price);
    expect(buyPlane(s, 'libellule').ok).toBe(true);
  });

  it('moves a gate with its stand, and never removes it', () => {
    const s = createInitialState(T0, 1);
    const gate = s.city!.items.find((p) => p.kind === 'porte')!;
    const stands = s.city!.items.filter((p) => p.kind === 'stand').length;
    expect(cityPlace(s, { ...gate, ...suggestGate(s.city!)! }).ok).toBe(true);
    expect(openGates(s)).toBe(2);
    expect(s.city!.items.filter((p) => p.kind === 'stand').length).toBe(stands);
    expect(cityRemove(s, gate.uid).ok).toBe(false);
  });

  it('keeps planes on the ground when no gate works', () => {
    const s = createInitialState(T0, 1);
    s.lounge.passengers = 10;
    const dest = destinationsFor(s.seed, 'melodia', T0).sort((a, b) => a.distance - b.distance)[0];
    s.planes[0].upgrades.range = 10;
    for (const p of s.city!.items.filter((o) => o.kind === 'stand')) expect(cityRemove(s, p.uid).ok).toBe(true);
    expect(sendFlight(s, s.planes[0].uid, dest, T0).ok).toBe(false);
  });

  it('gives older saves the gates their fleet needs, all in service', () => {
    const s = createInitialState(T0, 1);
    s.level = 12;
    for (let i = 0; i < 5; i++) s.planes.push(newPlane(`p${i}`, 'libellule', 'x', '#fff'));
    const back = deserialize(JSON.stringify({ ...JSON.parse(serialize(s)), version: 2 }), T0)!;
    expect(gateCount(back)).toBeGreaterThanOrEqual(6);
    expect(openGates(back)).toBe(gateCount(back));
    expect('needsGates' in back).toBe(false);
  });

  it('fills the fence without breaking the gates already there', () => {
    const s = createInitialState(T0, 1);
    s.coins = 1e15;
    for (const pz of [0, 4, 5]) expect(buyPlot(s, 4, pz).ok).toBe(true);
    topUpGates(s, 99);
    const n = gateCount(s);
    expect(n).toBeGreaterThanOrEqual(7);
    expect(gatesInService(s.city!, connected(s.city!), airsideLinked(s.city!)).size).toBe(n);
  });
});

describe('building rooms on the land', () => {
  it('has no level cap: the land decides', () => {
    const s = createInitialState(T0, 1);
    let n = 0;
    for (;;) {
      s.coins = 1e15;
      const r = buildFloor(s, T0);
      if (!r.ok) break;
      finishBuild(s, T0);
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(12);
    expect(suggestRoom(s.city!)).toBeNull();
    const linked = connected(s.city!);
    for (const p of s.city!.items) if (p.kind === 'salle') expect(linked.has(p.uid)).toBe(true);
    s.coins = 1e15;
    expect(buyPlot(s, 1, 2).ok).toBe(true);
    expect(buildFloor(s, T0).ok).toBe(true);
  });

  it('builds where the player asks and lays the corridor', () => {
    const s = createInitialState(T0, 1);
    s.coins = 1e6;
    expect(buildFloor(s, T0, { x: 0, z: 0, rot: 0 }).ok).toBe(false); // not our land
    expect(s.coins).toBe(1e6);
    expect(buildFloor(s, T0, { x: 12, z: 5, rot: 0 }).ok).toBe(true);
    const room = s.city!.items.find((p) => p.kind === 'salle')!;
    expect([room.x, room.z, room.floor]).toEqual([12, 5, 0]);
    expect(connected(s.city!).has(room.uid)).toBe(true);
    const r = footprint(room);
    expect(s.city!.items.some((p) => p.kind === 'couloir' && touching(footprint(p), r))).toBe(true);
  });

  it('refunds half of a removed decoration', () => {
    const s = createInitialState(T0, 1);
    s.coins = 10_000;
    const price = cityPrice(s, 'fontaine');
    expect(cityPlace(s, { uid: 'new', kind: 'fontaine', x: 12, z: 5, rot: 0 }).ok).toBe(true);
    expect(refund(s, 'fontaine')).toBe(price / 2);
    const uid = s.city!.items.at(-1)!.uid;
    expect(cityRemove(s, uid).ok).toBe(true);
    expect(s.coins).toBe(10_000 - price / 2);
    expect(gameStarterLayout().items.length).toBe(s.city!.items.length);
  });
});
