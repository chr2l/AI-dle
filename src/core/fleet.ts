// The plane collection (GDD §24.5): parts found on flights, the workshop that
// crosses two planes, the museum for planes without a gate, and liveries.
import { COUNTRY_BY_ID } from './data/countries';
import { PLANE_BY_ID, PLANE_COLORS, PLANE_MODELS, type PlaneModel } from './data/planes';
import { gateCount, runwayLength, setRunway } from './cityGame';
import type { Result } from './engine';
import { eventChance } from './formulas';
import { newPlane } from './state';
import type { CountryId, Element, GameState, PlaneState } from './types';

const fail = (error: string): Result<never> => ({ ok: false, error });
const done: Result = { ok: true, value: undefined };

/** Every plane owned: the fleet and the museum. */
export const ownedPlanes = (state: GameState): PlaneState[] => [...state.planes, ...state.museum];

/** Puts a new plane at a free gate, or at the museum when every gate has its plane. */
export function addPlane(state: GameState, modelId: string, uid: string): PlaneState {
  const model = PLANE_BY_ID[modelId];
  const count = ownedPlanes(state).filter((p) => p.modelId === modelId).length;
  const plane = newPlane(uid, modelId, count ? `${model.name} ${count + 1}` : model.name, PLANE_COLORS[ownedPlanes(state).length % PLANE_COLORS.length]);
  (state.planes.length < gateCount(state) ? state.planes : state.museum).push(plane);
  if (!state.dex.planes.includes(modelId)) state.dex.planes.push(modelId);
  return plane;
}

let serial = 0;
const freshUid = (state: GameState) => `plane_${state.lastTick.toString(36)}_${(serial++).toString(36)}${ownedPlanes(state).length}`;

// --- Parts ----------------------------------------------------------------------

export const PARTS_NEEDED = 10;
/** Parts for the next plane of this model: 10 for the first one, 10 more for each one owned. */
export const partsFor = (state: GameState, modelId: string) => PARTS_NEEDED * (1 + ownedPlanes(state).filter((p) => p.modelId === modelId).length);
/** Models whose parts are all found. */
export const partsReady = (state: GameState) => Object.keys(state.parts).filter((id) => state.parts[id] >= partsFor(state, id));
const partsModel = (countryId: CountryId) => PLANE_MODELS.find((m) => m.source === 'pieces' && m.elements[0] === countryId)!;

/** Parts brought back by a flight: more likely on long flights, two at a time with a plane of the country. */
export function rollParts(plane: PlaneState, countryId: CountryId, durationSec: number, rng: () => number): { modelId: string; n: number } | undefined {
  if (rng() >= eventChance(durationSec) * 0.6) return undefined;
  return { modelId: partsModel(countryId).id, n: PLANE_BY_ID[plane.modelId].elements.includes(countryId) ? 2 : 1 };
}

export function buildFromParts(state: GameState, modelId: string): Result<PlaneState> {
  const model = PLANE_BY_ID[modelId];
  if (model?.source !== 'pieces') return fail('Modèle inconnu.');
  const need = partsFor(state, modelId);
  if ((state.parts[modelId] ?? 0) < need) return fail(`Il faut ${need} pièces détachées.`);
  state.parts[modelId] -= need;
  return { ok: true, value: addPlane(state, modelId, freshUid(state)) };
}

// --- Workshop ---------------------------------------------------------------------

export const workshopCost = (model: PlaneModel) => Math.round(model.price * 0.6);
export const workshopDuration = (model: PlaneModel) => (model.rarity === 'L' ? 6 : 2) * 3600;

/** Countries of a crossing that no owned plane represents yet. */
export function missingParents(state: GameState, model: PlaneModel): CountryId[] {
  const owned = ownedPlanes(state).map((p) => PLANE_BY_ID[p.modelId]).filter((m) => m.id !== model.id);
  // Two different planes are needed: a hybrid cannot stand for both countries alone.
  const [a, b] = model.elements.map((e) => owned.filter((m) => m.elements.includes(e)));
  const missing = model.elements.filter((_, i) => ![a, b][i].length);
  if (!missing.length && !a.some((m) => b.some((n) => n.id !== m.id))) return [model.elements[1]];
  return missing;
}

export function startWorkshop(state: GameState, modelId: string, now: number): Result {
  const model = PLANE_BY_ID[modelId];
  if (model?.source !== 'atelier') return fail('Modèle inconnu.');
  if (state.workshop) return fail('L’atelier est déjà occupé.');
  if (state.level < model.level) return fail(`Disponible au niveau ${model.level}.`);
  const missing = missingParents(state, model);
  if (missing.length) return fail(`Il vous faut un avion de ${missing.map((e) => COUNTRY_BY_ID[e].name).join(' et de ')}.`);
  const cost = workshopCost(model);
  if (state.coins < cost) return fail('Pas assez de pièces.');
  state.coins -= cost;
  state.workshop = { modelId, endsAt: now + workshopDuration(model) * 1000 };
  return done;
}

/** Delivers the crossed plane when it is ready (called by update()). */
export function tickWorkshop(state: GameState, now: number): PlaneState | null {
  if (!state.workshop || state.workshop.endsAt > now) return null;
  const { modelId } = state.workshop;
  delete state.workshop;
  return addPlane(state, modelId, freshUid(state));
}

// --- Museum -----------------------------------------------------------------------

/** Sends a plane to the museum: its gate is free, its crew too. */
export function storePlane(state: GameState, uid: string): Result {
  const plane = state.planes.find((p) => p.uid === uid);
  if (!plane) return fail('Avion introuvable.');
  if (plane.flight) return fail("L'avion est en vol.");
  if (state.planes.length <= 1) return fail('Gardez au moins un avion en service.');
  for (const c of state.crew) if (c.planeUid === uid) delete c.planeUid;
  plane.crew = {};
  state.planes = state.planes.filter((p) => p !== plane);
  state.museum.push(plane);
  return done;
}

/** Puts a plane of the museum in service, at a free gate or in place of `swapUid`. */
export function deployPlane(state: GameState, uid: string, swapUid?: string): Result {
  const plane = state.museum.find((p) => p.uid === uid);
  if (!plane) return fail('Avion introuvable.');
  const model = PLANE_BY_ID[plane.modelId];
  if (state.level < model.level) return fail(`Disponible au niveau ${model.level}.`);
  if (swapUid) {
    // Make room first: the outgoing plane leaves even when it is the only one.
    const out = state.planes.find((p) => p.uid === swapUid);
    if (!out) return fail('Avion introuvable.');
    if (out.flight) return fail("L'avion est en vol.");
    state.planes.push(plane);
    state.museum = state.museum.filter((p) => p !== plane);
    return storePlane(state, swapUid);
  }
  if (state.planes.length >= gateCount(state)) return fail('Toutes vos portes ont déjà un avion : construisez une porte.');
  state.museum = state.museum.filter((p) => p !== plane);
  state.planes.push(plane);
  return done;
}

// --- Liveries and runway -------------------------------------------------------------

/** Stripes of a plane: the colors chosen, else its own country's. */
export const liveryOf = (plane: PlaneState): Element => plane.livery ?? PLANE_BY_ID[plane.modelId].elements[0] ?? 'neutre';

export function setLivery(state: GameState, uid: string, livery: Element): Result {
  const plane = ownedPlanes(state).find((p) => p.uid === uid);
  if (!plane) return fail('Avion introuvable.');
  if (livery !== 'neutre' && !state.discovered.includes(livery)) return fail('Découvrez d’abord ce pays.');
  plane.livery = livery;
  return done;
}

/** Old saves: the runway grows to what the planes already owned need. */
export function grantRunway(state: GameState) {
  const need = Math.max(12, ...state.planes.map((p) => PLANE_BY_ID[p.modelId]?.runway ?? 12));
  if (need > runwayLength(state)) setRunway(state, need);
}
