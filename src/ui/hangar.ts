// The plane collection sheet: dealership, parts, workshop, museum and series.
import * as G from '../core';
import { COUNTRY_BY_ID } from '../core/data/countries';
import { PLANE_BY_ID, PLANE_MODELS, type PlaneModel } from '../core/data/planes';
import { RARITY_INFO } from '../core/data/shops';
import type { Element, GameState, PlaneState } from '../core/types';
import { planeSnapshot } from './snapshot';
import { bar, button, chip, dur, esc, fmt, lack, sheetHead, timerBar } from './widgets';

export type HangarTab = 'concession' | 'pieces' | 'atelier' | 'musee' | 'series';
export const HANGAR_TABS: [HangarTab, string, string][] = [
  ['concession', '🛒', 'Concession'],
  ['pieces', '🔩', 'Pièces'],
  ['atelier', '🛠️', 'Atelier'],
  ['musee', '🏛️', 'Musée'],
  ['series', '🏅', 'Séries'],
];

export const elementName = (e: Element) => (e === 'neutre' ? 'Neutre' : COUNTRY_BY_ID[e].name);
export const elementEmoji = (e: Element) => (e === 'neutre' ? '⚪' : COUNTRY_BY_ID[e].emoji);
export const rarityTag = (r: G.Rarity) => `<span class="rar" style="--rc:${RARITY_INFO[r].color}">${RARITY_INFO[r].name}</span>`;

/** Countries where a plane earns more, and the runway it needs. */
export const planeTraits = (m: PlaneModel) =>
  m.elements.map((e) => chip(`${COUNTRY_BY_ID[e].emoji} ${COUNTRY_BY_ID[e].name} +25 %`, 'ok')).join('') + (m.runway > 12 ? chip(`🛣️ Piste de ${m.runway}`) : '');

function card(m: PlaneModel, extra: string, action: string, livery?: Element): string {
  const img = planeSnapshot(m.id, livery ?? m.elements[0] ?? 'neutre');
  return `<div class="card shopplane">${img ? `<img src="${img}" alt="">` : ''}<div class="grow"><b>${esc(m.name)}</b> ${rarityTag(m.rarity)}${extra}` +
    `<div class="chips">${chip(`👥 ${m.capacity}`)}${chip(`💨 ${m.speed}`)}${chip(`🗺️ ${m.range} km`)}${chip(`🛋️ ${m.comfort}`)}${chip(`🧩 ${m.slots}`)}${planeTraits(m)}</div></div>${action}</div>`;
}

/** Why the airport cannot fly this plane yet: said before buying, never a refusal. */
const runwayNote = (s: GameState, m: PlaneModel) => (m.runway > G.runwayLength(s) ? '<small class="warn">Votre piste est trop courte : rallongez-la pour le faire voler.</small>' : '');

export function hangarSheet(s: GameState, tab: HangarTab, tabs: string, now: number): string {
  const free = G.gateCount(s) - s.planes.length;
  const head = sheetHead('✈️ Collection d’avions', free > 0 ? `${free} porte(s) libre(s) pour un nouvel avion.` : 'Toutes les portes ont leur avion : le prochain ira au musée.') + tabs;
  const by = (source: PlaneModel['source']) => PLANE_MODELS.filter((m) => m.source === source).sort((a, b) => a.level - b.level || a.price - b.price);
  const level = (m: PlaneModel) => (s.level < m.level ? `Niveau ${m.level} requis` : false);

  if (tab === 'concession')
    return head + by('concession').map((m) => {
      const away = m.elements.find((e) => !s.discovered.includes(e));
      const why = level(m) || (away ? `Envoyez d’abord un avion vers ${COUNTRY_BY_ID[away].name}.` : lack(s.coins, m.price, 'pièces 🪙'));
      return card(m, runwayNote(s, m), button({ act: 'buyPlane', args: [m.id], label: 'Acheter', sub: `${fmt(m.price)} 🪙`, kind: 'main', small: true, why }));
    }).join('');

  if (tab === 'pieces')
    return head + `<p class="sub">Les vols rapportent parfois des pièces détachées du pays visité, surtout les longs vols. Un avion de ce pays en trouve deux fois plus. Il en faut ${G.PARTS_NEEDED} pour un premier avion, puis ${G.PARTS_NEEDED} de plus à chaque nouvel exemplaire.</p>` +
      by('pieces').map((m) => {
        const n = s.parts[m.id] ?? 0;
        const need = G.partsFor(s, m.id);
        return card(m, `<div class="parts">${bar(n / need)}<small>🔩 ${n}/${need}</small></div>${runwayNote(s, m)}`,
          button({ act: 'buildParts', args: [m.id], label: 'Assembler', kind: 'main', small: true, why: n < need ? `Volez vers ${COUNTRY_BY_ID[m.elements[0]].name} pour trouver ses pièces.` : false }));
      }).join('');

  if (tab === 'atelier') {
    const w = s.workshop && PLANE_BY_ID[s.workshop.modelId];
    return head + '<p class="sub">L’atelier croise deux avions de pays différents pour en créer un nouveau. Vous gardez les deux avions de départ.</p>' +
      (w ? `<div class="card hint"><b>🛠️ ${esc(w.name)} en construction</b>${timerBar(s.workshop!.endsAt, G.workshopDuration(w) * 1000, now)}<div class="line"><small class="grow">Prêt dans ${dur(s.workshop!.endsAt - now)}</small>${rush(s, now)}</div></div>` : '') +
      by('atelier').map((m) => {
        const missing = G.missingParents(s, m);
        const recipe = m.elements.map((e) => `<span class="${missing.includes(e) ? 'warn' : 'ok'}">${COUNTRY_BY_ID[e].emoji} ${COUNTRY_BY_ID[e].name}</span>`).join(' + ');
        const why = level(m) || (s.workshop ? 'L’atelier est déjà occupé.' : missing.length ? `Il vous faut un avion de ${missing.map((e) => COUNTRY_BY_ID[e].name).join(' et de ')}.` : lack(s.coins, G.workshopCost(m), 'pièces 🪙'));
        return card(m, `<small>${recipe}</small>${runwayNote(s, m)}`, button({ act: 'workshop', args: [m.id], label: 'Croiser', sub: `${fmt(G.workshopCost(m))} 🪙 · ${dur(G.workshopDuration(m) * 1000)}`, kind: 'main', small: true, why }));
      }).join('');
  }

  if (tab === 'musee') {
    const built = s.city?.items.some((p) => p.kind === 'musee');
    const shown = new Set(s.museum.map((p) => p.modelId)).size;
    return head + `<p class="sub">Les avions du musée ne volent pas, mais ils vous suivent quand vous ouvrez un nouvel aéroport.</p>` +
      `<div class="card hint"><b>🏛️ ${built ? `Musée de l’aviation : beauté +${shown}` : 'Construisez le musée'}</b><small>${built ? 'Chaque modèle différent exposé rend l’aéroport plus beau.' : 'Dans Bâtir, Décor : chaque modèle exposé ajoutera 1 de beauté à l’aéroport.'}</small></div>` +
      (s.museum.length ? s.museum.map((p) => museumCard(s, p, free)).join('') : '<p class="note">Aucun avion exposé. Envoyez-y un avion depuis sa fiche.</p>');
  }

  return head + `<p class="sub">Une série complète, même sur plusieurs aéroports, donne +${Math.round(G.SERIES_BONUS * 100)} % sur tous les billets, pour toujours.</p>` +
    G.planeSeries(s).map((x) => {
      const models = PLANE_MODELS.filter((m) => (x.id === 'neutre' ? !m.elements.length : m.elements.includes(x.id)));
      const seen = (id: string) => s.dex.planes.includes(id);
      return `<div class="card${x.owned === x.total ? ' hint' : ''}"><b>${elementEmoji(x.id)} ${elementName(x.id)} · ${x.owned}/${x.total}</b>${bar(x.owned / x.total)}<div class="series">${models.map((m) => {
        const img = seen(m.id) ? planeSnapshot(m.id, m.elements[0] ?? 'neutre') : undefined;
        return `<span title="${esc(m.name)}">${img ? `<img src="${img}" alt="">` : '<i>?</i>'}<small>${esc(m.name)}</small></span>`;
      }).join('')}</div></div>`;
    }).join('');
}

function rush(s: GameState, now: number): string {
  const price = G.rushPrice(s, { kind: 'workshop' }, now);
  return price === undefined ? '' : button({ act: 'rush', args: [{ kind: 'workshop' }], label: '⚡ Finir', sub: `${price} ✈️`, kind: 'rush', small: true, why: lack(s.miles, price, 'Miles ✈️') });
}

function museumCard(s: GameState, p: PlaneState, free: number): string {
  const m = PLANE_BY_ID[p.modelId];
  const why = s.level < m.level ? `Niveau ${m.level} requis` : free < 1 ? 'Aucune porte libre : construisez-en une, ou envoyez un autre avion au musée.' : false;
  return card(m, `<small>${esc(p.name)}</small>${runwayNote(s, m)}`, button({ act: 'deploy', args: [p.uid], label: 'Mettre en service', kind: 'main', small: true, why }), G.liveryOf(p));
}
