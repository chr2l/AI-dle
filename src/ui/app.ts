// Playable DOM interface around the cube art airport (cityView.ts).
// Every action maps to one engine call; the screen is redrawn once per
// second and after each action. Layout: HUD, guide banner, airport with the
// mission journal and markers (Aéroport tab), tab panel, bottom tabs, bottom sheet (#modal).
import * as G from '../core';
import { COUNTRIES, COUNTRY_BY_ID, RING_LEVELS } from '../core/data/countries';
import { PREMIUM_RECRUIT_MILES, ROLE_INFO, ROLES, TRAIT_BY_ID } from '../core/data/crew';
import { EVENT_BY_ID } from '../core/data/events';
import { DAILY_REWARDS, QUEST_CHEST_MILES, QUEST_MILES } from '../core/data/retention';
import { DECO_BY_ID, TECHS, type TechDef } from '../core/data/research';
import { MAX_STAT_LEVEL, MODULE_BY_ID, MODULES, PLANE_BY_ID, PLANE_MODELS, STAT_INFO, STAT_KEYS } from '../core/data/planes';
import { CATEGORIES, CATEGORY_IDS, RARITY_INFO, RESTOCK_TIERS, SHOP_BY_ID } from '../core/data/shops';
import { VIP_BY_ID } from '../core/data/vips';
import type { SeasonReward } from '../core/data/seasons';
import type { CrewMember, CrewRole, Destination, GameState, PlaneState, PublicProfile, StatKey } from '../core';
import { HELP } from './help';
import { guideSnapshot, planeSnapshot, shopSnapshot, vipSnapshot } from './snapshot';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import '@fontsource/lilita-one/latin-400.css';
import './style.css';
import './comfort.css';
import { App as NativeApp } from '@capacitor/app';
import { CityView, setSceneFps, standRoutes, type Hit } from './cityView';
import { framePhoto, sharePhoto } from './photo';
import { elementEmoji, elementName, HANGAR_TABS, hangarSheet, planeTraits, rarityTag, type HangarTab } from './hangar';
import { iconize } from './icons';
import { replaceGame, saveGame } from './persist';
import { NOTIF_KINDS, askPermission, cancelReminders, scheduleReminders } from './notify';
import { music } from './music';
import { featuredCountry } from '../core/destinations';
import { TELEMETRY_URL, flush, problemReport, track, watchErrors } from './telemetry';
import { Capacitor } from '@capacitor/core';
import { applySettings, onSettings, reducedMotion, setSetting, settings, type Settings } from './settings';
import { confetti, flyTo, haptic, sound } from './fx';
import { FEATURES, guideStep, isTabOpen, tabBadges, unlocked, type Feature, type Tab } from './tutorial';
import { currentLang } from '../i18n';
import { HttpSocialBackend, SOCIAL_URL, socialKey } from './socialServer';
import { bar, button, chip, dec, dur, esc, fmt, lack, morph, perSec, pips, section, sheetHead, timerBar } from './widgets';

export { dur, fmt } from './widgets';

const TABS: { id: Tab; icon: string; name: string }[] = [
  { id: 'tour', icon: '🗼', name: 'Aéroport' },
  { id: 'vols', icon: '✈️', name: 'Vols' },
  { id: 'equipe', icon: '👨‍✈️', name: 'Équipe' },
  { id: 'objectifs', icon: '🎯', name: 'Objectifs' },
  { id: 'amis', icon: '👋', name: 'Amis' },
];

/** Two-column layout: scene on the left, panel on the right (matches comfort.css). */
const WIDE = matchMedia('(min-width: 700px) and (orientation: landscape)');

type VolsView = 'avions' | 'departs' | 'pays' | 'recherche';

/** Sub-tab holding each tutorial target, so the guide can point at the sub-tab first. */
const TARGET_SUB: Record<string, string> = {
  send: 'plane:vol',
  collect: 'plane:vol',
  'rush-flight': 'plane:vol',
  'upgrade-plane': 'plane:stats',
  recruit: 'equipe:recruter',
  assign: 'equipe:liste',
  mission: 'objectifs:missions',
};

const WELCOME_KEY = 'idleport.welcome';
const UNLOCKED_KEY = 'idleport.unlocked';
const JOURNAL_KEY = 'idleport.journal';
const storage = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the welcome screen will just show again */
    }
  },
};

const ROLE_BONUS: Record<CrewRole, (pts: number) => string> = {
  pilot: (p) => `+${dec(100 * G.PILOT_SPEED_PER_POINT * p)} % vitesse`,
  cabin: (p) => `+${Math.floor(G.CABIN_COMFORT_PER_POINT * p)} confort`,
  mechanic: (p) => `+${dec(G.MECHANIC_RELIABILITY_PER_POINT * p)} fiabilité`,
};

function techEffect(t: TechDef): string {
  const e = t.effect;
  if (e.type === 'module') return `Équipement d’avion : ${MODULE_BY_ID[e.moduleId].emoji} ${MODULE_BY_ID[e.moduleId].name} (${MODULE_BY_ID[e.moduleId].desc})`;
  if (e.type === 'deco') return `Décoration : ${DECO_BY_ID[e.decoId].emoji} ${DECO_BY_ID[e.decoId].name} (${DECO_BY_ID[e.decoId].desc})`;
  const shop = SHOP_BY_ID[e.shopId];
  return `Nouveau magasin possible : ${shop.emoji} ${shop.name}${e.resourcePct ? ` · +${100 * e.resourcePct} % ressources du pays` : ''}`;
}

/** Categories of the build palette. */
const PALETTE = {
  salles: { icon: '🏪', name: 'Salles', kinds: ['salle', 'couloir'] },
  portes: { icon: '🛫', name: 'Pistes', kinds: ['porte', 'stand', 'voie'] },
  decor: { icon: '🌷', name: 'Décor', kinds: ['arbre', 'parterre', 'banc', 'fontaine', 'musee'] },
  pays: { icon: '🗿', name: 'Pays', kinds: COUNTRIES.flatMap((c) => [`decor_${c.id}`, `monument_${c.id}`] as const) },
  sol: { icon: '🎨', name: 'Sol', kinds: [] },
} as const satisfies Record<string, { icon: string; name: string; kinds: readonly G.BuildingKind[] }>;
type PaletteId = keyof typeof PALETTE;

/** One line on what each building is for. */
const KIND_INFO: Partial<Record<G.BuildingKind, string>> = {
  salle: 'un magasin de plus',
  porte: 'un avion et 10 passagers de plus',
  couloir: 'relie les salles au terminal',
  voie: 'relie les parkings à la piste',
  stand: 'à coller contre une porte',
  arbre: 'beauté +1',
  banc: 'beauté +1',
  parterre: 'beauté +2',
  fontaine: 'beauté +4, porte à 2 cases',
  musee: 'beauté +3, et +1 par modèle exposé',
  piste: 'Vos avions décollent et se posent ici.',
  tour: 'Elle veille sur tous vos vols.',
};

/** A building waiting for its place: a new room, a new building or one being moved. */
interface Placing {
  p: G.Placed;
  /** paint = the finger colors the floor (`paint`, null to erase). */
  mode: 'room' | 'new' | 'move' | 'paint';
  paint?: string | null;
}

/** One-tile kinds laid by touching the land, several in a row. */
const BRUSH: G.BuildingKind[] = ['couloir', 'voie', 'arbre', 'parterre', 'banc', ...G.DECOR_KINDS];
const isBrush = (pl: Placing) => pl.mode === 'paint' || (pl.mode === 'new' && BRUSH.includes(pl.p.kind));

export class App {
  private tab: Tab = 'tour';
  private volsView: VolsView = 'avions';
  private sheetFn: (() => string) | null = null;
  /** A new sheet was opened since the last redraw: build it from scratch. */
  private sheetFresh = false;
  private get sheet() {
    return this.sheetFn;
  }
  private set sheet(fn: (() => string) | null) {
    this.sheetFn = fn;
    this.sheetFresh = true;
  }
  /** An event choice is waiting: the sheet cannot be dismissed. */
  private sheetLocked = false;
  private toastTimer = 0;
  private dexTab: G.DexSectionId = 'shops';
  /** Current sub-tab of each area (tab or plane card). */
  private sub: Record<string, string> = {};
  private scene?: CityView;
  private pointerDown = false;
  private pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  private flash: { key: string; until: number } | null = null;
  private lastCoins = 0;
  /** Coins shown in the HUD: rolls towards the real amount every frame. */
  private shownCoins = 0;
  private lastLevel = 0;
  private lastMission = 0;
  private sessionStart = Date.now();
  /** Building selected on the land, plot being looked at, or placement in progress (one at a time). */
  private selected: string | null = null;
  private plot: { px: number; pz: number } | null = null;
  private placing: Placing | null = null;
  /** Build palette open, and its category. */
  private palette: PaletteId | null = null;
  private journalOpen: boolean;
  /** Land chosen for the next airport. */
  private terrain: G.TerrainId = 'plaine';
  /** Features already announced (see FEATURES). */
  private known: Set<Feature>;
  private offline?: G.TickResult;
  /** The social server when one is configured, else a local stand-in where friend codes can't be found. */
  private social: G.SocialBackend;
  private socialAt = 0;

  constructor(private state: GameState, private root: HTMLElement) {
    this.social = SOCIAL_URL ? new HttpSocialBackend(SOCIAL_URL, () => socialKey(this.state)) : new G.MemorySocialBackend();
    root.innerHTML =
      `<header id="hud"></header><div id="guide"></div>` +
      `<div id="tower"><canvas></canvas><div id="marks"></div><div id="journal"></div><div id="zoom"></div></div>` +
      `<main id="panel"></main><nav id="tabs"></nav><div id="modal" hidden></div><div id="toast" hidden></div><div id="fx"></div>`;
    root.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.id === 'modal' && !this.sheetLocked) return this.run('close', []);
      const locked = target.closest<HTMLElement>('[data-why]');
      if (locked) {
        this.toast(locked.dataset.why!, 'err');
        locked.classList.remove('shake');
        void locked.offsetWidth;
        locked.classList.add('shake');
        return;
      }
      const el = target.closest<HTMLElement>('[data-act]');
      if (el) this.run(el.dataset.act!, JSON.parse(el.dataset.args ?? '[]'));
    });
    // A redraw under the finger would swallow the tap: wait for the release.
    root.addEventListener('pointerdown', (e) => {
      this.pointerDown = true;
      this.pointer = { x: e.clientX, y: e.clientY };
    });
    addEventListener('pointerup', () => (this.pointerDown = false));
    addEventListener('pointercancel', () => (this.pointerDown = false));
    this.swipeTabs();
    WIDE.addEventListener('change', () => this.render());
    this.lastCoins = state.coins;
    this.shownCoins = state.coins;
    onSettings((st) => {
      applySettings();
      setSceneFps(st.fps);
      if (st.music) music.start();
      else music.stop();
    });
    music.setCountry(featuredCountry(Date.now()));
    // Browsers only allow sound after a first touch.
    root.addEventListener('pointerdown', () => music.start(), { once: true });
    this.lastLevel = state.level;
    this.lastMission = state.missionIndex;
    // Open during the first steps, folded afterwards unless the player chose.
    const j = storage.get(JOURNAL_KEY);
    this.journalOpen = j === null ? state.missionIndex < 4 : j === '1';
    let known: Feature[] | null = null;
    try {
      known = JSON.parse(storage.get(UNLOCKED_KEY) ?? 'null');
    } catch {
      known = null;
    }
    // Existing saves: do not announce what the player already had.
    this.known = new Set(known ?? [...unlocked(state)]);
    storage.set(UNLOCKED_KEY, JSON.stringify([...this.known]));
  }

  private openTabs() {
    const open = unlocked(this.state);
    return TABS.filter((t) => isTabOpen(t.id, open));
  }

  private goTab(tab: Tab) {
    if (tab === this.tab) return;
    const tabs = TABS.map((t) => t.id);
    const forward = tabs.indexOf(tab) > tabs.indexOf(this.tab);
    this.tab = tab;
    if (tab === 'amis' && Date.now() - this.socialAt > 30_000) void this.syncSocial();
    const p = this.root.querySelector<HTMLElement>('#panel')!;
    p.classList.remove('from-left', 'from-right');
    void p.offsetWidth;
    p.classList.add(forward ? 'from-right' : 'from-left');
    sound('whoosh');
  }

  /** Horizontal swipe on the panel switches to the next or previous tab. */
  private swipeTabs() {
    let start: { x: number; y: number; t: number } | null = null;
    this.root.addEventListener('touchstart', (e) => {
      const t = e.target as HTMLElement;
      start = t.closest('#panel, #guide, #journal') && !t.closest('input') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
    }, { passive: true });
    this.root.addEventListener('touchend', (e) => {
      if (!start || this.sheet) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      if (Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy) || Date.now() - start.t > 600) return;
      const tabs = this.openTabs();
      const i = tabs.findIndex((t) => t.id === this.tab);
      const next = tabs[i + (dx < 0 ? 1 : -1)];
      if (next) this.run('tab', [next.id]);
    }, { passive: true });
  }

  /**
   * The free part of the screen between the floating HUD and the panel or
   * tab bar: the camera centers the airport there, and the overlays laid on
   * the scene (journal, markers, toast) stay inside it.
   */
  private fitScene() {
    const box = this.root.getBoundingClientRect();
    const below = (id: string) => this.root.querySelector<HTMLElement>(id)!;
    const guide = below('#guide');
    const top = Math.max(below('#hud').getBoundingClientRect().bottom, guide.hidden ? 0 : guide.getBoundingClientRect().bottom) - box.top;
    const panel = below('#panel').getBoundingClientRect();
    const floor = this.tab === 'tour' ? panel.top : below('#tabs').getBoundingClientRect().top;
    const bottom = Math.max(0, box.bottom - floor);
    this.root.style.setProperty('--top', `${Math.round(top)}px`);
    this.root.style.setProperty('--bottom', `${Math.round(bottom)}px`);
    // Tablet / landscape: the panel stands on the right, the airport moves left of it.
    const right = WIDE.matches ? Math.max(0, box.right - panel.left) : 0;
    if (this.scene) this.scene.inset = { top, bottom: this.tab === 'tour' && !WIDE.matches ? bottom : 0, right };
  }

  /** Idle loop: simulation every frame, redraw every second, autosave. */
  start() {
    try {
      this.scene = new CityView(this.root.querySelector<HTMLCanvasElement>('#tower canvas')!);
      const fit = () => this.fitScene();
      const watch = new ResizeObserver(fit);
      for (const id of ['#hud', '#guide', '#panel', '#tabs']) watch.observe(this.root.querySelector(id)!);
      this.scene.onTap = (hit) => this.tapScene(hit);
      this.scene.onAim = (tile, tap) => this.aim(tile, tap);
      this.scene.onFrame = () => this.placeMarks();
      this.scene.onDrop = (uid) => {
        sound('coin');
        haptic('medium');
        this.sceneFloat(uid, '', 'puff');
      };
    } catch (e) {
      console.warn('Rendu 3D indisponible', e);
      this.root.querySelector<HTMLElement>('#tower canvas')!.remove();
    }
    void this.syncSocial();
    // Simulation 4 times a second (plan de polish IP-20); the coin counter still rolls every frame.
    let simAt = 0;
    const frame = () => {
      const now = Date.now();
      if (now - simAt >= 250) {
        simAt = now;
        if (now - this.socialAt > 300_000) void this.syncSocial();
        const tick = G.update(this.state, now);
        if (tick.crossed && !this.sheetLocked) this.newPlaneSheet(G.ownedPlanes(this.state).filter((p) => p.modelId === tick.crossed).pop()!.uid);
        // Back from the background (frames stop while hidden): show what happened.
        if (tick.seconds >= 60 && !this.sheetLocked) {
          saveGame(this.state);
          this.showOffline(tick);
        }
      }
      this.rollCoins();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    let second = 0;
    setInterval(() => {
      if (!this.pointerDown) this.render();
      if (++second % 3 === 0) this.salesFloaters();
    }, 1000);
    setInterval(() => saveGame(this.state), 10_000);
    window.addEventListener('pagehide', () => saveGame(this.state));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        music.stop();
        saveGame(this.state);
        void scheduleReminders(this.state);
        track('session_end', { sec: Math.round((Date.now() - this.sessionStart) / 1000), lvl: this.state.level, fps: this.scene?.fps() ?? 0 });
        void flush();
      } else {
        this.sessionStart = Date.now();
        music.setCountry(featuredCountry(Date.now()));
        music.start();
        void cancelReminders();
        track('session_start', this.summary());
      }
    });
    watchErrors(__APP_VERSION__);
    void cancelReminders();
    track('session_start', { ...this.summary(), boot: Math.round(performance.now()) });
    void flush();
    void NativeApp.addListener('backButton', () => this.back()).catch(() => {});
    if (!storage.get(WELCOME_KEY) && !this.sheet) this.openIntro();
  }

  /** Game summary attached to statistics events. */
  private summary() {
    const s = this.state;
    return { lvl: s.level, m: s.missionIndex, floors: s.floors.length, planes: s.planes.length, fr: s.prestige.count, v: __APP_VERSION__ };
  }

  /** First launch: one sentence, then the journal guides (the full rules stay in Réglages). */
  private openIntro() {
    track('first_launch');
    this.sheet = () =>
      `<div class="unlock"><div class="uicon">${pic(guideSnapshot(), '✈️', 'guide xl')}</div><small>Bienvenue à</small><h2>IdlePort</h2>` +
      `<p>Je suis Capucine, votre cheffe d’escale. Construisez votre aéroport salle par salle, ouvrez des magasins et envoyez vos avions aux quatre coins de la carte : je vous guide pas à pas dans le journal.</p></div>` +
      button({ act: 'welcomeDone', label: 'C’est parti !', kind: 'main', wide: true });
  }

  /** Android back: closes the sheet, else returns to the airport, drops the selection, else offers to quit. */
  private back() {
    if (this.sheet) {
      if (!this.sheetLocked) this.closeSheet();
    } else if (this.tab !== 'tour') {
      this.goTab('tour');
    } else if (this.selected || this.plot || this.placing || this.palette) {
      this.deselect();
    } else {
      this.sheet = () =>
        sheetHead('Quitter IdlePort ?', 'Vos magasins continuent de vendre pendant votre absence.') +
        button({ act: 'quit', label: 'Quitter', kind: 'main', wide: true }) +
        button({ act: 'close', label: 'Rester', kind: 'ghost', wide: true });
    }
    this.render();
  }

  /** Text rising from a building (sales « +12 🪙 », dust when a room lands). */
  private sceneFloat(uid: string, text: string, cls = 'tfloat') {
    const at = this.scene?.point(uid);
    const layer = this.root.querySelector<HTMLElement>('#tower');
    if (!at || !layer || reducedMotion()) return;
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = iconize(esc(text));
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  /** Every few seconds, selling rooms in view show what they earned (plan de polish IP-11). */
  private salesFloaters() {
    if (this.tab !== 'tour' || this.sheet || this.placing || document.hidden) return;
    const s = this.state;
    const boost = (s.boosts.coinsX2Until ?? 0) > this.now ? 2 : 1;
    const selling = s.floors.flatMap((f, i) => (f.shop && f.shop.stock > 0 ? [i] : []));
    const own = this.roomItem()?.floor;
    const shown = own !== undefined ? selling.filter((i) => i === own) : selling.sort(() => Math.random() - 0.5).slice(0, 3);
    for (const i of shown) {
      const uid = this.roomUid(i);
      if (uid) this.sceneFloat(uid, `+${fmt(G.shopRate(s, i) * boost * 3)} 🪙`);
    }
  }

  /** HUD coin counter: follows the real amount, easing over big gains. */
  private rollCoins() {
    const target = this.state.coins;
    const gap = target - this.shownCoins;
    if (gap <= 0 || reducedMotion() || gap < G.totalShopRate(this.state) * 2) this.shownCoins = target;
    else this.shownCoins += Math.max(gap * 0.12, 1);
    const el = this.root.querySelector('#hud [data-res="coins"] .rv');
    const text = fmt(this.shownCoins, true);
    if (el && el.textContent !== text) el.textContent = text;
  }

  private get now() {
    return Date.now();
  }

  toast(text: string, kind: 'ok' | 'err' | 'info' = 'info') {
    const el = this.root.querySelector<HTMLElement>('#toast')!;
    el.innerHTML = iconize(esc(text));
    el.className = kind;
    el.hidden = false;
    if (kind === 'err') {
      sound('error');
      haptic('error');
    } else if (kind === 'ok') {
      sound('success');
      haptic('medium');
    }
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), kind === 'err' ? 3200 : 2400);
  }

  /** Floating gain (« +120 🪙 ») rising from the last tap. */
  private float(text: string) {
    const el = document.createElement('div');
    el.className = 'float';
    el.innerHTML = iconize(esc(text));
    el.style.left = `${Math.min(innerWidth - 60, Math.max(60, this.pointer.x))}px`;
    el.style.top = `${this.pointer.y - 20}px`;
    const fx = this.root.querySelector<HTMLElement>('#fx')!;
    fx.append(el);
    setTimeout(() => el.remove(), 1300);
    const icon = text.includes('🪙') ? '🪙' : text.includes('✈️') ? '✈️' : '';
    if (icon) {
      flyTo(fx, this.pointer, this.root.querySelector(`#hud [data-res="${icon === '🪙' ? 'coins' : 'miles'}"]`), icon, icon === '🪙' ? 7 : 4);
      setTimeout(() => sound('coin'), 600);
    }
  }

  private burst() {
    confetti(this.root.querySelector<HTMLElement>('#fx')!, this.pointer);
  }

  /** Shows a Result's error, or `success` when it went through. */
  private check(res: G.Result<unknown>, success?: string) {
    if (!res.ok) this.toast(res.error, 'err');
    else if (success) this.toast(success, 'ok');
    return res.ok;
  }

  showOffline(off: G.TickResult) {
    if (off.seconds < 60 || (off.coins < 1 && !off.flightsLanded)) return;
    this.offline = off;
    track('return', { min: Math.round(off.seconds / 60), coins: Math.round(off.coins) });
    this.sheet = () =>
      sheetHead('Bon retour !', `Absent ${dur(off.seconds * 1000)}`) +
      (off.coins >= 1 ? `<div class="reward-big">+${fmt(off.coins)} 🪙</div><p class="center">Vos magasins ont continué de vendre.</p>` : '') +
      (off.doubled || off.coins < 1 ? '' : button({ act: 'doubleOffline', label: '📺 Doubler les gains', sub: 'Regarder une pub', kind: 'ad', wide: true })) +
      this.waiting() +
      button({ act: 'close', label: 'Continuer', kind: 'ghost', wide: true });
    this.render();
  }

  /** « Ce qui vous attend » on the return screen, each line with its shortcut. */
  private waiting(): string {
    const s = this.state;
    const now = this.now;
    const open = unlocked(s);
    const rows: string[] = [];
    const row = (text: string, btn: string) => rows.push(`<div class="todo"><span class="grow">${text}</span>${btn}</div>`);
    const go = (tab: Tab, view?: string) => button({ act: 'tab', args: view ? [tab, view] : [tab], label: 'Y aller', small: true });
    const landed = G.landedPlanes(s, now).length;
    if (landed) row(`🛬 <b>${landed}</b> avion(s) rentré(s)`, s.level >= G.COLLECT_ALL_LEVEL ? button({ act: 'collectAll', label: 'Tout récupérer', small: true, kind: 'main' }) : go('vols', 'departs'));
    const pending = s.reports.filter((r) => r.pending).length;
    if (pending) row(`⚠️ <b>${pending}</b> incident(s) de vol à trancher`, go('vols'));
    const empty = G.emptyFloors(s).length;
    if (empty) row(`📦 <b>${empty}</b> rayon(s) vide(s)`, s.level >= G.RESTOCK_ALL_LEVEL && empty >= 2 ? button({ act: 'restockAllAsk', label: 'Tout remplir', small: true, kind: 'main' }) : go('tour'));
    if (s.vips.length) row(`🛎️ <b>${s.vips.length}</b> VIP au terminal`, go('tour'));
    if (open.has('objectifs') && G.dailyStatus(s, now).available) row('🎁 Cadeau du jour à ouvrir', go('objectifs'));
    if (open.has('equipe') && (s.cooldowns.free_recruit ?? 0) <= now && s.crew.length < G.MAX_CREW) row('🧑‍✈️ Recrue gratuite prête', go('equipe'));
    return rows.length ? `<h3>Ce qui vous attend</h3><div class="todos">${rows.join('')}</div>` : '';
  }

  private openHelp(key: string) {
    const h = HELP[key];
    if (!h) return;
    this.sheet = () =>
      sheetHead(h.title) + `<ul class="help">${h.body.map((b) => `<li>${b}</li>`).join('')}</ul>` +
      button({ act: key === 'welcome' ? 'welcomeDone' : 'close', label: key === 'welcome' ? 'C’est parti !' : 'Compris', kind: 'main', wide: true });
  }

  private openInput(title: string, sub: string, value: string, act: string, args: unknown[] = [], max = 20) {
    this.sheet = () =>
      sheetHead(title, sub) +
      `<input id="inp" maxlength="${max}" value="${esc(value)}" autocomplete="off" />` +
      button({ act, args, label: 'Valider', kind: 'main', wide: true });
    this.render();
    const inp = this.root.querySelector<HTMLInputElement>('#inp');
    inp?.focus();
    inp?.select();
  }

  private inputValue() {
    return this.root.querySelector<HTMLInputElement>('#inp')?.value ?? '';
  }

  private closeSheet() {
    this.sheet = null;
    this.sheetLocked = false;
  }

  private run(act: string, a: any[]) {
    const s = this.state;
    const now = this.now;
    if (act !== 'tab') {
      sound('tap');
      haptic();
    }
    switch (act) {
      case 'tab':
        this.goTab(a[0]);
        if (a[1]) this.volsView = a[1];
        if (this.sheet && !this.sheetLocked) this.closeSheet();
        break;
      case 'settings':
        this.sheet = () => this.settingsSheet();
        break;
      case 'profile':
        this.sheet = () => this.profileSheet();
        break;
      case 'photo':
        void this.takePhoto();
        break;
      case 'set':
        setSetting(a[0] as keyof Settings, a[1] as never);
        if (this.sheetPrompt) {
          this.sheetPrompt = false;
          this.closeSheet();
        }
        if (a[0] === 'analytics') void flush();
        if (a[0] === 'notif' && a[1]) void askPermission();
        break;
      case 'notifKind':
        setSetting('notifOff', settings.notifOff.includes(a[0]) ? settings.notifOff.filter((k) => k !== a[0]) : [...settings.notifOff, a[0]]);
        break;
      case 'notifYes':
        this.closeSheet();
        void askPermission().then((ok) => {
          setSetting('notif', ok);
          track('notif_permission', { ok });
          this.toast(ok ? 'Rappels activés 🔔' : 'Rappels refusés : vous pourrez les activer dans les réglages du téléphone.', ok ? 'ok' : 'info');
        });
        break;
      case 'notifNo':
        setSetting('notif', false);
        track('notif_permission', { ok: false, soft: true });
        this.closeSheet();
        break;
      case 'report':
        this.sheet = () =>
          sheetHead('🐞 Signaler un problème', 'Copiez ce rapport et envoyez-le avec une phrase qui décrit ce qui s’est passé.') +
          `<textarea id="savecode" rows="8" readonly>${esc(problemReport(__APP_VERSION__, `Niveau ${s.level} · mission ${s.missionIndex} · ${s.floors.length} salles · ${s.planes.length} avion(s)`))}</textarea>` +
          button({ act: 'copySave', label: 'Copier le rapport', kind: 'main', wide: true }) +
          button({ act: 'settings', label: 'Retour', kind: 'ghost', wide: true });
        break;
      case 'quit':
        saveGame(s);
        void NativeApp.exitApp().catch(() => this.closeSheet());
        break;
      case 'exportSave':
        void this.exportSave();
        break;
      case 'copySave': {
        const area = this.root.querySelector<HTMLTextAreaElement>('#savecode');
        if (!area) break;
        navigator.clipboard?.writeText(area.value).then(
          () => this.toast('Code copié ✅', 'ok'),
          () => {
            area.select();
            this.toast('Sélectionné : copiez-le avec un appui long');
          },
        ) ?? area.select();
        break;
      }
      case 'importSave':
        this.sheet = () =>
          sheetHead('Charger une partie', 'Collez un code de sauvegarde IdlePort.') +
          `<textarea id="savecode" rows="5" autocomplete="off" spellcheck="false" placeholder="IDLEPORT1.…"></textarea>` +
          button({ act: 'importCheck', label: 'Vérifier le code', kind: 'main', wide: true }) +
          button({ act: 'settings', label: 'Retour', kind: 'ghost', wide: true });
        break;
      case 'importCheck':
        void this.importSave();
        break;
      case 'importDo':
        if (this.pendingImport) void replaceGame(this.pendingImport);
        break;
      case 'resetAsk':
        this.sheet = () =>
          sheetHead('Recommencer de zéro ?', 'Toute la partie sera effacée : salles, avions, équipage, Miles, collections. Ce n’est pas un nouvel aéroport : les étoiles aussi sont perdues.') +
          `<p class="note">Pensez à exporter votre code de sauvegarde avant, au cas où.</p>` +
          button({ act: 'reset', label: 'Tout effacer', kind: 'danger', wide: true }) +
          button({ act: 'settings', label: 'Annuler', kind: 'ghost', wide: true });
        break;
      case 'reset':
        void replaceGame(null, [WELCOME_KEY, UNLOCKED_KEY, JOURNAL_KEY]);
        break;
      case 'vols':
        this.volsView = a[0];
        break;
      case 'sub':
        this.sub[a[0]] = a[1];
        sound('tap');
        break;
      case 'close':
        this.closeSheet();
        break;
      case 'help':
        this.openHelp(a[0]);
        break;
      case 'welcomeDone':
        storage.set(WELCOME_KEY, '1');
        this.closeSheet();
        break;
      case 'doubleOffline':
        if (this.offline && this.check(G.doubleOffline(s, this.offline), 'Gains doublés !')) this.float(`+${fmt(this.offline.coins)} 🪙`);
        this.closeSheet();
        break;
      case 'mission': {
        const res = G.claimMission(s);
        if (this.check(res, 'Mission accomplie !') && res.ok) {
          this.float(`+${res.value.miles} ✈️${res.value.coins ? ` +${res.value.coins} 🪙` : ''}`);
          this.burst();
        }
        break;
      }

      // --- Aéroport -----------------------------------------------------------
      case 'floor':
        this.sheet = () => this.floorSheet(a[0]);
        break;
      case 'select':
        this.select(a[0], a[1] !== false);
        break;
      case 'deselect':
        this.deselect();
        break;
      case 'overview':
        this.deselect();
        this.scene?.overview();
        break;
      case 'zoom':
        this.scene?.zoomBy(a[0]);
        break;
      case 'newRoom':
        this.startRoom();
        break;
      case 'palette':
        this.palette = a[0] ?? this.palette ?? 'salles';
        this.selected = this.plot = this.placing = null;
        break;
      case 'paint':
        this.arm({ p: { uid: 'new', kind: 'couloir', x: 0, z: 0, rot: 0 }, mode: 'paint', paint: a[0] });
        break;
      case 'stars':
        this.sheet = () => this.starsSheet();
        break;
      case 'decorate':
        this.closeSheet();
        this.deselect();
        this.palette = 'decor';
        break;
      case 'extendRunway':
        if (this.check(G.extendRunway(s), 'Piste rallongée : de plus gros avions peuvent décoller 🛫')) this.burst();
        break;
      case 'hangar':
        if (a[0]) this.sub.hangar = a[0];
        this.sheet = () => this.hangar();
        break;
      case 'buildParts': {
        const res = G.buildFromParts(s, a[0]);
        if (res.ok) this.newPlaneSheet(res.value.uid);
        else this.toast(res.error, 'err');
        break;
      }
      case 'workshop':
        this.check(G.startWorkshop(s, a[0], now), 'Croisement lancé 🛠️');
        break;
      case 'storePlane':
        if (this.check(G.storePlane(s, a[0]), 'Avion exposé au musée 🏛️')) this.sub.plane = 'vol';
        break;
      case 'deploy':
        this.check(G.deployPlane(s, a[0]), 'Avion en service 🛫');
        break;
      case 'livery':
        this.check(G.setLivery(s, a[0], a[1]), 'Nouvelle livrée');
        break;
      case 'terrain':
        this.terrain = a[0];
        break;
      case 'buildKind':
        this.startBuild(a[0]);
        break;
      case 'moveSel': {
        const p = this.selectedItem();
        if (p) this.arm({ p: { ...p }, mode: 'move' });
        break;
      }
      case 'turn':
        if (this.placing) this.arm({ ...this.placing, p: { ...this.placing.p, rot: this.placing.p.rot ? 0 : 1 } }, false);
        else if (this.selected) this.check(G.cityRotate(s, this.selected));
        break;
      case 'confirmPlace':
        this.confirmPlace();
        break;
      case 'cancelPlace': {
        const back = this.placing?.mode === 'move' ? this.placing.p.uid : null;
        this.placing = null;
        this.selected = back;
        break;
      }
      case 'removeSel':
        if (this.selected && this.check(G.cityRemove(s, this.selected), 'Retiré')) this.deselect();
        break;
      case 'buyPlot':
        if (this.plot && this.check(G.buyPlot(s, this.plot.px, this.plot.pz), 'Parcelle achetée : à vous de bâtir !')) {
          this.plot = null;
          this.burst();
          this.scene?.shake(200);
        }
        break;
      case 'upgradeAll': {
        const res = G.upgradeAllShops(s);
        if (res.ok) {
          this.toast(`${res.value} améliorations faites ⬆️`, 'ok');
          this.burst();
        } else this.toast(res.error, 'err');
        break;
      }
      case 'journal':
        this.journalOpen = !this.journalOpen;
        storage.set(JOURNAL_KEY, this.journalOpen ? '1' : '0');
        break;
      case 'rush':
        this.check(G.rush(s, a[0], now), 'Terminé ⚡');
        break;
      case 'openShop': {
        const res = G.openShop(s, a[0], a[1]);
        if (res.ok) this.revealShop(a[0], res.value);
        else this.toast(res.error, 'err');
        break;
      }
      case 'placePlan':
        if (this.check(G.placePlan(s, a[0], a[1]), 'Plan installé')) this.sheet = () => this.floorSheet(a[1]);
        break;
      case 'reroll': {
        const res = G.rerollShop(s, a[0], a[1]);
        if (res.ok) this.revealShop(a[0], res.value);
        else this.toast(res.error, 'err');
        break;
      }
      case 'restock':
        if (this.check(G.restock(s, a[0], a[1], now), 'Commande passée 📦')) this.closeSheet();
        break;
      case 'express':
        this.check(G.restockExpress(s, a[0], 0, now), 'Livraison express !');
        break;
      case 'upgradeShop':
        if (this.check(G.upgradeShop(s, a[0]), `Magasin niveau ${(s.floors[a[0]].shop?.level ?? 0)} !`)) this.flashKey(`shop-${a[0]}`);
        break;
      case 'guide': {
        const res = G.guidePassenger(s, a[0], now);
        if (res.ok) {
          this.float(`+${res.value.coins} 🪙${res.value.miles ? ' +1 ✈️' : ''}`);
          this.toast('Passager guidé, merci !', 'ok');
          this.closeSheet();
        } else this.toast(res.error, 'err');
        break;
      }
      case 'vip':
        this.sheet = () => this.vipSheet(a[0]);
        break;
      case 'useVip':
        if (this.check(G.useVip(s, a[0], now), 'Pouvoir utilisé !')) this.closeSheet();
        break;
      case 'lounge':
        if (this.check(G.upgradeLounge(s), 'Salle agrandie !')) this.flashKey('lounge');
        break;
      case 'boxes':
        this.sheet = () => this.boxSheet();
        break;
      case 'openBox': {
        const res = G.openBox(s, a[0], a[1], now);
        if (!res.ok) this.toast(res.error, 'err');
        else {
          const r = res.value;
          sound(r.rarity === 'E' || r.rarity === 'L' ? 'levelup' : 'success');
          haptic(r.rarity === 'L' ? 'heavy' : r.rarity === 'E' ? 'success' : 'medium');
          if (r.rarity !== 'C') setTimeout(() => this.burst(), 450);
          this.sheet = () => this.boxResult(a[0], r);
        }
        break;
      }
      case 'bet': {
        const res = G.rarityBet(s, a[0], a[1]);
        if (!res.ok) this.toast(res.error, 'err');
        else {
          const r = res.value;
          const d = SHOP_BY_ID[r.defId];
          if (r.won) {
            this.burst();
            sound('levelup');
            this.toast(`Gagné ! ${d.emoji} ${d.name} (${RARITY_INFO[d.rarity].name})`, 'ok');
          } else {
            sound('error');
            haptic('error');
            this.toast(d.rarity === r.from ? 'Perdu : le magasin ne change pas.' : `Perdu : il descend en ${RARITY_INFO[d.rarity].name} (${d.emoji} ${d.name}).`, 'err');
          }
          this.sheet = () => this.floorSheet(a[0]);
        }
        break;
      }
      case 'planStar':
        if (this.check(G.planAsStar(s, a[0], a[1]), 'Étoile ajoutée ★')) this.burst();
        break;
      case 'dex':
        this.dexTab = a[0] ?? this.dexTab;
        if (this.tab !== 'objectifs') this.goTab('objectifs');
        this.sub.objectifs = 'dex';
        if (this.sheet && !this.sheetLocked) this.closeSheet();
        break;
      case 'dexClaim': {
        const res = G.claimDexReward(s, a[0], a[1]);
        if (this.check(res)) {
          this.float(`+${res.value} ✈️`);
          this.burst();
        }
        break;
      }
      case 'fusionPick':
        this.sheet = () => this.fusionSheet(a[0]);
        break;
      case 'fusion': {
        const res = G.startFusion(s, a[0], a[1], now);
        if (this.check(res, 'Fusion lancée 🧪')) this.closeSheet();
        break;
      }
      case 'franchise': {
        const res = G.franchise(s, now, this.terrain);
        if (res.ok) {
          this.state = res.value;
          this.deselect();
          this.goTab('tour');
          saveGame(res.value);
          this.toast('Bienvenue dans votre nouvel aéroport !', 'ok');
          this.closeSheet();
        } else this.toast(res.error, 'err');
        break;
      }
      case 'franchiseAsk':
        this.sheet = () =>
          sheetHead('🌟 Ouvrir un nouvel aéroport ?', 'Vous repartez d’un terrain vide. Vous gardez vos étoiles de prestige, vos Miles, votre équipage légendaire, vos collections, et les avions du musée.') +
          `<div class="reward-big">+${G.pendingStars(s)} ⭐</div><p class="center">Chaque étoile : +5 % sur tous les gains, pour toujours.</p><h3>🗺️ Choisissez votre terrain</h3>` +
          G.TERRAINS.map((t) => `<button class="card land${t.id === this.terrain ? ' on' : ''}" data-act="terrain" data-args='["${t.id}"]'><span class="ticon">${t.emoji}</span><span class="grow"><b>${t.name}</b><small>${t.desc}</small><small class="ok">${t.bonus}</small></span></button>`).join('') +
          button({ act: 'franchise', label: 'Déménager', kind: 'danger', wide: true, why: G.canFranchise(s).ok ? false : (G.canFranchise(s) as { error: string }).error }) +
          button({ act: 'close', label: 'Plus tard', kind: 'ghost', wide: true });
        break;

      // --- Vols ---------------------------------------------------------------
      case 'pickDest':
        this.sheet = () => this.destSheet(a[0]);
        break;
      case 'send': {
        const vips = s.vips.filter((v) => v.demand?.countryId === a[1].countryId).map((v) => v.uid);
        if (this.check(G.sendFlight(s, a[0], a[1], now, vips), vips.length ? `Décollage avec ${vips.length} VIP !` : 'Décollage ! 🛫')) {
          this.closeSheet();
          this.afterTakeoff(a[0]);
        }
        break;
      }
      case 'tailwind':
        this.check(G.speedUpFlight(s, a[0], now), 'Vent arrière : vol raccourci !');
        break;
      case 'collect': {
        const res = G.collectFlight(s, a[0], now);
        if (res.ok) {
          if (!res.value.pending) this.float(`+${fmt(res.value.coins + res.value.vipCoins)} 🪙`);
          this.showReport(res.value.id);
        } else this.toast(res.error, 'err');
        break;
      }
      case 'collectAll': {
        const res = G.collectAll(s, now);
        if (!res.ok) {
          this.toast(res.error, 'err');
          break;
        }
        const coins = res.value.filter((r) => !r.pending).reduce((sum, r) => sum + r.coins + r.vipCoins, 0);
        if (coins) this.float(`+${fmt(coins)} 🪙`);
        const choice = res.value.find((r) => r.pending);
        if (choice) this.showReport(choice.id);
        else this.toast(`${res.value.length} avions récupérés`, 'ok');
        track('collect_all', { n: res.value.length });
        break;
      }
      case 'boutique':
        this.sheet = () => this.boutiqueSheet();
        track('shop_open');
        break;
      case 'adBoost':
        if (this.check(G.adBoost(s, now), `Ventes ×2 pendant ${G.BOOST_HOURS} h 🚀`)) track('ad', { slot: 'boost' });
        break;
      case 'buy':
        void this.buy(a[0]);
        break;
      case 'restockAllAsk':
        this.sheet = () => this.restockAllSheet();
        break;
      case 'restockAll': {
        const res = G.restockAll(s, a[0], now);
        if (res.ok) {
          this.closeSheet();
          this.toast(`${res.value} rayons en livraison 🚚`, 'ok');
          track('restock_all', { n: res.value, tier: a[0] });
        } else this.toast(res.error, 'err');
        break;
      }
      case 'choose': {
        const res = G.resolveEvent(s, a[0], a[1]);
        if (res.ok) this.showReport(a[0]);
        else this.toast(res.error, 'err');
        break;
      }
      case 'showReport':
        this.showReport(a[0]);
        break;
      case 'doubleReport':
        this.check(G.doubleReport(s, a[0]), 'Récolte doublée !');
        break;
      case 'repair':
        this.check(G.repairPlane(s, a[0], a[1], now), 'Réparation lancée 🔧');
        break;
      case 'shop':
        this.sub.hangar = 'concession';
        this.sheet = () => this.hangar();
        break;
      case 'buyPlane': {
        const res = G.buyPlane(s, a[0]);
        if (res.ok) {
          this.newPlaneSheet(res.value.uid);
        } else this.toast(res.error, 'err');
        break;
      }
      case 'upgradePlane':
        if (this.check(G.upgradePlane(s, a[0], a[1]), `${STAT_INFO[a[1] as StatKey].name} améliorée !`)) this.flashKey(`stat-${a[0]}-${a[1]}`);
        break;
      case 'planeGo':
        if (this.sheet) this.closeSheet();
        this.goTab('vols');
        this.volsView = 'avions';
        this.render();
        requestAnimationFrame(() => this.root.querySelector(`[data-plane="${a[0]}"]`)?.scrollIntoView({ block: 'start' }));
        return;
      case 'jumpPlane':
        this.root.querySelector(`[data-plane="${a[0]}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      case 'renamePlane': {
        const p = s.planes.find((x) => x.uid === a[0]);
        if (p) this.openInput('✏️ Renommer l’avion', PLANE_BY_ID[p.modelId].name, p.name, 'renamePlaneOk', [p.uid], 16);
        return;
      }
      case 'renamePlaneOk':
        if (this.check(G.renamePlane(s, a[0], this.inputValue()), 'Avion renommé')) this.closeSheet();
        break;
      case 'seat':
        this.sheet = () => this.seatSheet(a[0], a[1]);
        break;
      case 'seatAssign':
        if (this.check(G.assignCrew(s, a[0], a[1]), 'Équipier en place')) {
          this.closeSheet();
          this.flashKey(`seat-${a[1]}`);
        }
        break;
      case 'unassign':
        if (this.check(G.unassignCrew(s, a[0]), 'Équipier retiré')) this.closeSheet();
        break;
      case 'slot':
        this.sheet = () => this.moduleSheet(a[0], a[1]);
        break;
      case 'setModule':
        if (this.check(G.setModule(s, a[0], a[1], a[2]), a[2] ? 'Équipement installé' : 'Emplacement vidé')) this.closeSheet();
        break;
      case 'research':
        this.check(G.startResearch(s, a[0], now), 'Recherche lancée 🔬');
        break;

      // --- Équipe -------------------------------------------------------------
      case 'recruit': {
        const res = G.recruit(s, a[0], now);
        if (res.ok) {
          const m = res.value;
          this.sheet = () =>
            sheetHead('Nouvelle recrue !') +
            `<div class="recruit-card" style="--rc:${RARITY_INFO[m.rarity].color}"><div class="avatar">${ROLE_INFO[m.role].emoji}</div><b>${esc(m.name)}</b><span>${ROLE_INFO[m.role].name} · ${RARITY_INFO[m.rarity].name}</span></div>` +
            this.traitsHtml(m) +
            button({ act: 'assignPick', args: [m.uid], label: 'Affecter à un avion', kind: 'main', wide: true }) +
            button({ act: 'close', label: 'Plus tard', kind: 'ghost', wide: true });
        } else this.toast(res.error, 'err');
        break;
      }
      case 'assignPick':
        this.sheet = () => this.assignSheet(a[0]);
        break;
      case 'assign':
        if (this.check(G.assignCrew(s, a[0], a[1]), 'Équipier affecté')) this.closeSheet();
        break;

      // --- Objectifs ----------------------------------------------------------
      case 'daily': {
        const res = G.claimDaily(s, now);
        if (this.check(res, 'Cadeau du jour récupéré 🎁') && res.ok) this.float('🎁');
        break;
      }
      case 'quest':
        if (this.check(G.claimQuest(s, a[0], now), 'Quête validée')) this.float('✔');
        break;
      case 'chest':
        if (this.check(G.claimQuestChest(s, now), 'Coffre ouvert !')) this.float('🧰');
        break;
      case 'achievement': {
        const res = G.claimAchievement(s, a[0]);
        if (this.check(res, 'Succès récupéré 🏆') && res.ok) this.float(`+${res.value} ✈️`);
        break;
      }
      case 'season': {
        const res = G.claimSeasonReward(s, a[0], now);
        if (res.ok) this.toast(`Palier récupéré : ${rewardLabel(res.value, s.level)}`, 'ok');
        else this.toast(res.error, 'err');
        break;
      }

      // --- Amis ---------------------------------------------------------------
      case 'rename':
        this.openInput('✏️ Votre nom', 'Visible par vos amis et dans le classement.', s.social.name, 'renameOk');
        return;
      case 'renameOk':
        if (this.check(G.setPlayerName(s, this.inputValue()), 'Nom enregistré')) this.closeSheet();
        break;
      case 'copyCode':
        void navigator.clipboard?.writeText(s.social.code).then(
          () => this.toast('Code copié !', 'ok'),
          () => this.toast(`Votre code : ${s.social.code}`),
        );
        break;
      case 'addFriend':
        this.openInput('➕ Ajouter un ami', 'Entrez le code ami de votre ami·e.', '', 'addFriendOk', [], 12);
        return;
      case 'addFriendOk': {
        const code = this.inputValue();
        if (code.trim()) void this.addFriend(code);
        this.closeSheet();
        break;
      }
      case 'gift': {
        const res = G.sendGift(s, a[0], now);
        if (res.ok) {
          this.social.deliverGift(res.value).catch(() => this.toast('Cadeau non envoyé : pas de connexion au serveur.', 'err'));
          this.toast('Cadeau envoyé 🎁', 'ok');
        } else this.toast(res.error, 'err');
        break;
      }
      case 'visit': {
        const res = G.visitFriend(s, a[0], now);
        if (res.ok) this.float(`+${fmt(res.value.coins)} 🪙${res.value.miles ? ' +1 ✈️' : ''}`);
        else this.toast(res.error, 'err');
        break;
      }
      case 'removeFriend':
        this.check(G.removeFriend(s, a[0]), 'Ami retiré');
        break;
      case 'weekly': {
        const res = G.claimWeeklyReward(s, now);
        if (res.ok) this.float(`+${res.value} ✈️`);
        else this.toast(res.error, 'err');
        break;
      }
    }
    saveGame(this.state);
    this.render();
  }

  private settingsSheet(): string {
    const st = settings;
    const row = (title: string, sub: string, key: keyof Settings, options: [Settings[keyof Settings], string][]) =>
      `<div class="set-row"><div><b>${title}</b><small>${sub}</small></div><div class="seg">` +
      options.map(([v, label]) => `<button class="${st[key] === v ? 'on' : ''}" data-act="set" data-args='${esc(JSON.stringify([key, v]))}' aria-pressed="${st[key] === v}">${label}</button>`).join('') +
      `</div></div>`;
    return (
      sheetHead('⚙ Réglages') +
      `<h3>Confort</h3>` +
      row('Musique', 'Une ambiance par pays de la semaine, très discrète.', 'music', [[true, 'Activée'], [false, 'Coupée']]) +
      row('Sons', 'Effets sonores des boutons et des gains.', 'sound', [[true, 'Activés'], [false, 'Coupés']]) +
      row('Vibrations', 'Petites vibrations au toucher et aux récompenses.', 'haptics', [[true, 'Activées'], [false, 'Coupées']]) +
      row('Animations', 'Pièces volantes, confettis, transitions. « Auto » suit le réglage du téléphone.', 'motion', [['auto', 'Auto'], ['full', 'Toutes'], ['reduced', 'Réduites']]) +
      row('Taille du texte', 'Agrandit les panneaux et les fenêtres.', 'text', [['normal', 'Normale'], ['large', 'Grande']]) +
      row('Couleurs', 'Palette lisible pour les daltoniens (raretés, états).', 'palette', [['normal', 'Standard'], ['cvd', 'Daltonien']]) +
      row('Langue', 'Auto suit la langue du téléphone.', 'lang', [['auto', 'Auto'], ['fr', 'Français'], ['en', 'English']]) +
      row('Fluidité de la vue', '60 images par seconde : plus doux, use plus la batterie.', 'fps', [[30, '30 i/s'], [60, '60 i/s']]) +
      `<h3>Rappels</h3>` +
      row('Notifications', 'Avion rentré, rayon vide, cadeau du jour… Jamais entre 22 h et 8 h.', 'notif', [[true, 'Activées'], [false, 'Coupées']]) +
      (st.notif ? `<div class="kinds">${NOTIF_KINDS.map((k) => { const on = !st.notifOff.includes(k.id); return `<button class="${on ? 'on' : ''}" data-act="notifKind" data-args='${esc(JSON.stringify([k.id]))}' aria-pressed="${on}">${on ? '✔ ' : ''}${k.label}</button>`; }).join('')}</div>` : '') +
      (TELEMETRY_URL ? row('Statistiques anonymes', 'Missions atteintes, durée des sessions, erreurs. Rien de personnel.', 'analytics', [['yes', 'Partager'], ['no', 'Ne pas partager']]) : '') +
      `<h3>Sauvegarde</h3>` +
      `<p class="sub">La partie est enregistrée sur le téléphone toutes les 10 secondes, avec une copie de secours. Le code de sauvegarde permet de la garder ailleurs ou de la passer sur un autre téléphone.</p>` +
      `<div class="btns">${button({ act: 'exportSave', label: '📤 Exporter', sub: 'Code à copier' })}${button({ act: 'importSave', label: '📥 Charger', sub: 'Coller un code' })}</div>` +
      `<h3>Aide</h3>` +
      `<div class="btns">${button({ act: 'help', args: ['welcome'], label: '❓ Comment jouer' })}${button({ act: 'help', args: ['privacy'], label: '🔒 Confidentialité' })}</div>` +
      button({ act: 'report', label: '🐞 Signaler un problème', sub: 'Rapport à copier', wide: true }) +
      `<h3>Zone sensible</h3>` +
      button({ act: 'resetAsk', label: 'Recommencer de zéro', sub: 'Efface toute la partie', kind: 'ghost', wide: true }) +
      `<p class="sub center">IdlePort ${__APP_VERSION__}</p>`
    );
  }

  /** Profile: level, career statistics and the airport photo (plan de polish IP-23, IP-28). */
  private profileSheet(): string {
    const s = this.state;
    const xpNeed = G.xpToNext(s.level);
    const lines = G.careerLines(s, this.now);
    return (
      sheetHead(`👤 ${esc(s.social.name)}`, `Code ami ${esc(s.social.code)}`) +
      `<div class="card"><b>⭐ Niveau ${s.level}</b>${bar(s.xp / xpNeed, 'xp')}<small>${fmt(s.xp)}/${fmt(xpNeed)} XP · <span>chaque dépense et chaque vol en rapporte. Monter ouvre des avions et des pays.</span></small></div>` +
      `<h3>Carrière</h3><div class="career">${lines.map((l) => `<div><span>${l.icon}</span><b>${l.coins ? fmt(l.value) : l.value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'fr-FR')}</b><small>${l.label}</small></div>`).join('')}</div>` +
      (this.scene ? button({ act: 'photo', label: '📷 Photo de mon aéroport', sub: 'À partager avec vos amis', kind: 'main', wide: true }) : '') +
      button({ act: 'close', label: 'Fermer', kind: 'ghost', wide: true })
    );
  }

  private async takePhoto() {
    if (!this.scene) return;
    this.closeSheet();
    this.deselect();
    this.goTab('tour');
    this.scene.overview();
    this.render();
    // Let the panel settle and the camera finish its glide.
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const png = await framePhoto(this.scene.snapshot(), { name: this.state.social.name, level: this.state.level, floors: this.state.floors.length });
      track('photo');
      if (!(await sharePhoto(png))) this.toast('Partage annulé.');
    } catch {
      this.toast('La photo n’a pas pu être prise.', 'err');
    }
  }

  private pendingImport: GameState | null = null;
  /** The open sheet is a one-question prompt: answering a setting closes it. */
  private sheetPrompt = false;

  private async exportSave() {
    const code = await G.exportCode(this.state);
    this.sheet = () =>
      sheetHead('📤 Code de sauvegarde', 'Gardez-le dans vos notes ou envoyez-le-vous par message.') +
      `<textarea id="savecode" rows="5" readonly>${esc(code)}</textarea>` +
      button({ act: 'copySave', label: 'Copier le code', kind: 'main', wide: true }) +
      button({ act: 'settings', label: 'Retour', kind: 'ghost', wide: true });
    this.render();
  }

  private async importSave() {
    const code = this.root.querySelector<HTMLTextAreaElement>('#savecode')?.value ?? '';
    const game = await G.importCode(code, Date.now());
    if (!game) return this.toast('Ce code n’est pas valide : vérifiez qu’il est complet.', 'err');
    this.pendingImport = game;
    this.sheet = () =>
      sheetHead('Remplacer votre partie ?', 'La partie du code remplacera celle de ce téléphone.') +
      `<div class="card"><b>Partie du code</b><small>⭐ Niveau ${game.level} · ${game.floors.length} salles · ${game.planes.length} avion(s) · ${fmt(game.coins)} 🪙 · ${game.miles} ✈️</small></div>` +
      `<div class="card"><b>Partie actuelle</b><small>⭐ Niveau ${this.state.level} · ${this.state.floors.length} salles · ${this.state.planes.length} avion(s) · ${fmt(this.state.coins)} 🪙 · ${this.state.miles} ✈️</small></div>` +
      button({ act: 'importDo', label: 'Charger cette partie', kind: 'danger', wide: true }) +
      button({ act: 'settings', label: 'Annuler', kind: 'ghost', wide: true });
    this.render();
  }

  private flashKey(key: string) {
    this.flash = { key, until: this.now + 900 };
  }

  private showReport(id: string) {
    const r = this.state.reports.find((x) => x.id === id);
    this.sheetLocked = !!r?.pending;
    this.sheet = () => this.reportSheet(id);
  }

  // ---------------------------------------------------------------------------

  render() {
    const s = this.state;
    const now = this.now;
    const step = guideStep(s, now);
    const open = unlocked(s);
    if (!isTabOpen(this.tab, open)) this.tab = 'tour';
    // First missions: a hand points at the button to touch (comfort.css).
    this.root.classList.toggle('ftue', s.missionIndex < 6);
    this.renderHud();
    this.celebrate(open);

    const guide = this.root.querySelector<HTMLElement>('#guide')!;
    const showGuide = step && this.tab !== 'tour';
    guide.hidden = !showGuide;
    if (showGuide) {
      const there = TABS.find((t) => t.id === step.tab)!;
      morph(guide,
        `<span class="bulb">${guidePic()}</span><p>${esc(step.text)}</p>` +
        (G.currentMission(s)?.done
          ? button({ act: 'mission', label: 'Récupérer', kind: 'main', small: true })
          : step.tab !== this.tab || (step.view && step.view !== this.volsView) ? button({ act: 'tab', args: [step.tab, step.view], label: `Aller ${there.icon}`, kind: 'main', small: true }) : ''));
    }

    const badges = tabBadges(s, now);
    morph(this.root.querySelector('#tabs')!, this.openTabs().map(
      (t) =>
        `<button class="${t.id === this.tab ? 'on' : ''}" data-act="tab" data-args='["${t.id}"]' data-tab="${t.id}">` +
        `<span class="ti">${t.icon}</span><span>${t.name}</span>${badges[t.id] ? `<i class="badge">${badges[t.id] > 9 ? '9+' : badges[t.id]}</i>` : ''}</button>`,
    ).join(''));

    // The scene fills the screen behind every tab (refonte B+C); away from
    // the airport tab it is only a backdrop, drawn at a few frames per second.
    const tour = this.tab === 'tour';
    if (this.scene) this.scene.paused = !!this.sheet || !tour;
    this.checkSelection();
    this.scene?.update(s);
    this.syncGhost();
    morph(this.root.querySelector('#journal')!, tour && !this.placing ? this.journal(now, step) : '');
    morph(this.root.querySelector('#zoom')!, tour && this.scene ? ['overview:🏠:Vue d’ensemble', 'zoom:＋:Zoomer', 'zoom:－:Dézoomer'].map((z) => {
      const [act, icon, label] = z.split(':');
      return `<button data-act="${act}" data-args="[${act === 'zoom' ? (icon === '＋' ? 1.35 : 0.74) : ''}]" aria-label="${label}">${icon}</button>`;
    }).join('') : '');
    morph(this.root.querySelector('#marks')!, tour ? this.marks(now) : '');
    this.placeMarks();

    const panel = this.root.querySelector<HTMLElement>('#panel')!;
    // A new tab or sub-view starts at the top.
    const view = `${this.tab}:${this.volsView}:${this.sub[this.tab] ?? ''}`;
    const sameView = panel.dataset.view === view;
    panel.dataset.view = view;
    panel.dataset.tab = this.tab;
    if (!sameView) panel.innerHTML = '';
    morph(panel, { tour: () => this.tour(now), vols: () => this.vols(now), equipe: () => this.equipe(now), amis: () => this.amis(now), objectifs: () => this.objectifs(now) }[this.tab]());
    if (!sameView) panel.scrollTop = 0;
    if (!sameView) this.fitScene();

    const modal = this.root.querySelector<HTMLElement>('#modal')!;
    const wasHidden = modal.hidden;
    modal.hidden = !this.sheet;
    if (this.sheet) {
      const html = this.sheet();
      if (wasHidden || this.sheetFresh) modal.innerHTML = iconize(`<div class="card rise">${html}</div>`);
      else morph(modal.querySelector('.card')!, html);
      this.sheetFresh = false;
    }

    // Tutorial highlight: the tab to open, else the button to touch.
    this.root.querySelectorAll('.pulse').forEach((el) => el.classList.remove('pulse'));
    if (step) {
      if (step.tab !== this.tab && !this.sheet) this.root.querySelector(`#tabs [data-tab="${step.tab}"]`)?.classList.add('pulse');
      else if (step.view && step.view !== this.volsView && !this.sheet) this.root.querySelector(`.seg [data-view="${step.view}"]`)?.classList.add('pulse');
      else if (step.target) {
        const sel = `[data-tuto="${step.target}"]`;
        const el = this.sheet ? modal.querySelector(sel) : panel.querySelector(sel) ?? this.root.querySelector(`#journal ${sel}`) ?? this.root.querySelector(sel);
        (el ?? (this.sheet ? null : panel.querySelector(`.subs [data-for~="${step.target}"]`)))?.classList.add('pulse');
      }
    }
    if (this.flash && this.flash.until > now) this.root.querySelectorAll(`[data-key="${this.flash.key}"]`).forEach((el) => el.classList.add('flash'));
    else this.root.querySelectorAll('.flash').forEach((el) => el.classList.remove('flash'));
  }

  /** Level ups and newly unlocked features get their moment. */
  private celebrate(open: Set<Feature>) {
    const s = this.state;
    const fx = this.root.querySelector<HTMLElement>('#fx')!;
    const center = { x: innerWidth / 2, y: innerHeight / 3 };
    if (s.level > this.lastLevel) {
      sound('levelup');
      haptic('heavy');
      confetti(fx, center, 40);
      const el = document.createElement('div');
      el.className = 'levelup';
      el.innerHTML = iconize(`<small>Niveau supérieur !</small><b>⭐ ${s.level}</b>`);
      fx.append(el);
      setTimeout(() => el.remove(), 2200);
    }
    if (s.level > this.lastLevel) track('level', { lvl: s.level, min: Math.round((Date.now() - s.createdAt) / 60000) });
    if (s.missionIndex > this.lastMission) track('mission', { m: s.missionIndex, min: Math.round((Date.now() - s.createdAt) / 60000) });
    this.lastLevel = s.level;
    this.lastMission = s.missionIndex;
    if (this.sheet) return;
    // After the first plane came back: offer reminders, the moment they make sense.
    if (Capacitor.isNativePlatform() && !settings.notifAsked && s.missionIndex >= 5) {
      setSetting('notifAsked', true);
      this.sheet = () =>
        `<div class="unlock"><div class="uicon">🔔</div><h2>Être prévenu ?</h2><p>Un petit rappel quand un avion atterrit, qu’un rayon est vide ou que le cadeau du jour est prêt. Jamais la nuit, et réglable dans ⚙ Réglages.</p></div>` +
        button({ act: 'notifYes', label: 'Oui, me prévenir', kind: 'main', wide: true }) +
        button({ act: 'notifNo', label: 'Non merci', kind: 'ghost', wide: true });
      return;
    }
    if (TELEMETRY_URL && settings.analytics === 'unknown' && s.level >= 2) {
      this.sheet = () =>
        `<div class="unlock"><div class="uicon">📊</div><h2>Aider à améliorer le jeu ?</h2><p>Envoyer des statistiques anonymes : missions atteintes, durée des sessions, erreurs. Rien de personnel. Modifiable dans ⚙ Réglages.</p></div>` +
        button({ act: 'set', args: ['analytics', 'yes'], label: 'D’accord', kind: 'main', wide: true }) +
        button({ act: 'set', args: ['analytics', 'no'], label: 'Non merci', kind: 'ghost', wide: true });
      this.sheetPrompt = true;
      return;
    }
    const fresh = [...open].find((f) => !this.known.has(f));
    if (!fresh) return;
    this.known.add(fresh);
    storage.set(UNLOCKED_KEY, JSON.stringify([...this.known]));
    track('unlock', { f: fresh, lvl: s.level });
    const f = FEATURES[fresh];
    const tab = (['vols', 'equipe', 'objectifs', 'amis'] as const).find((t) => t === fresh) ?? (fresh === 'recherche' ? 'vols' : fresh === 'saison' ? 'objectifs' : 'tour');
    this.sheet = () =>
      `<div class="unlock"><div class="uicon">${f.icon}</div><small>Nouveau !</small><h2>${f.name}</h2><p>${f.text}</p></div>` +
      button({ act: 'tab', args: [tab, fresh === 'recherche' ? 'recherche' : undefined], label: 'Découvrir', kind: 'main', wide: true }) +
      button({ act: 'close', label: 'Plus tard', kind: 'ghost', wide: true });
    sound('levelup');
    setTimeout(() => confetti(fx, center, 30), 150);
  }

  private renderHud() {
    const s = this.state;
    const gained = s.coins > this.lastCoins + 0.5 && s.coins - this.lastCoins > G.totalShopRate(s) * 1.5;
    this.lastCoins = s.coins;
    const xpNeed = G.xpToNext(s.level);
    const res = (key: string, icon: string, value: string, label: string, cls = '') =>
      `<button class="res ${cls}" ${key === 'miles' ? 'data-act="boutique"' : `data-act="help" data-args='["${key}"]'`} data-res="${key}"><span class="ri">${icon}</span><span class="rv${value.length >= 6 ? ' xl' : value.length >= 5 ? ' l' : ''}">${value}</span><span class="rl">${label}</span></button>`;
    morph(this.root.querySelector('#hud')!,
      `<div class="res-row">` +
      res('coins', '🪙', fmt(this.shownCoins, true), (s.boosts.coinsX2Until ?? 0) > this.now ? `×2 · ${dur(s.boosts.coinsX2Until! - this.now)}` : `+${perSec(G.totalShopRate(s))}/s`, gained ? 'gain' : (s.boosts.coinsX2Until ?? 0) > this.now ? 'boosted' : '') +
      // First steps: Miles and passengers appear when they start to matter.
      (s.missionIndex >= 1 || s.level >= 2 ? res('miles', '✈️', String(s.miles), 'Miles') : '') +
      (s.missionIndex >= 3 || s.level >= 2 ? res('lounge', '👥', `${Math.floor(s.lounge.passengers)}/${G.loungeCap(s)}`, 'Terminal') : '') +
      `<button class="gear" data-act="settings" aria-label="Réglages">⚙</button></div>` +
      `<button class="lvl" data-act="profile" aria-label="Profil"><b>⭐ Niv. ${s.level}</b>${bar(s.xp / xpNeed, 'xp')}<small>${fmt(s.xp)}/${fmt(xpNeed)} XP</small></button>`);
  }

  /** Mission journal laid over the tower view. */
  private journal(now: number, step: ReturnType<typeof guideStep>): string {
    const s = this.state;
    const mission = G.currentMission(s);
    const quests = G.questViews(s, now);
    const questsDone = quests.filter((q) => q.done).length;
    if (!this.journalOpen) {
      return `<button class="jpill${mission?.done ? ' done' : ''}" data-act="journal">📋 ${mission ? (mission.done ? 'Mission accomplie !' : `${mission.progress}/${mission.def.goal}`) : 'Journal'} ▸</button>` +
        (mission?.done ? button({ act: 'mission', label: 'Récupérer', kind: 'main', small: true, tuto: 'mission' }) : '');
    }
    let html = `<div class="jhead"><b>${guidePic()} Journal</b><span><button class="info" data-act="help" data-args='["mission"]'>ⓘ</button><button class="info" data-act="journal" aria-label="Replier">▾</button></span></div>`;
    if (mission) {
      html +=
        `<div class="jmission"><b>${esc(mission.def.text)}</b>${bar(mission.progress / mission.def.goal)}` +
        `<small>${mission.progress}/${mission.def.goal} · 🎁 ${mission.def.miles} ✈️${mission.def.coins ? ` + ${mission.def.coins} 🪙` : ''}</small></div>`;
      if (mission.done) html += button({ act: 'mission', label: 'Récupérer', kind: 'main', small: true, wide: true, tuto: 'mission' });
      else if (step) html += `<p class="jhint">💡 ${esc(step.text)}${step.tab !== 'tour' ? ` ${button({ act: 'tab', args: [step.tab, step.view], label: `Aller ${TABS.find((t) => t.id === step.tab)!.icon}`, kind: 'main', small: true })}` : this.showRoom(step.target, now)}</p>`;
    } else html += '<p class="jhint">Toutes les missions sont faites, bravo !</p>';
    html += `<button class="jquests" data-act="tab" data-args='["objectifs"]'>📅 Quêtes du jour ${questsDone}/${quests.length} ›</button>`;
    return html;
  }

  /** Journal shortcut to the room the mission is about: it may be off screen or behind the journal. */
  private showRoom(target: string | undefined, now: number): string {
    if (!target || this.selected) return '';
    const i = this.state.floors.findIndex((_, k) => this.floorStatus(k, now).tuto === target);
    const uid = i < 0 ? undefined : this.roomUid(i);
    return uid ? ` ${button({ act: 'select', args: [uid], label: 'Montrer 👀', kind: 'main', small: true, tuto: target })}` : '';
  }

  private rushBtn(target: G.RushTarget, now: number, tuto?: string) {
    const price = G.rushPrice(this.state, target, now);
    return price === undefined ? '' : button({ act: 'rush', args: [target], label: '⚡ Finir', sub: `${price} ✈️`, kind: 'rush', small: true, why: lack(this.state.miles, price, 'Miles ✈️'), tuto });
  }

  // --- Tour ------------------------------------------------------------------

  /** Status of a room for its marker and the dock. */
  private floorStatus(i: number, now: number) {
    const s = this.state;
    const floor = s.floors[i];
    if (floor.buildEndsAt !== undefined) {
      return { icon: '🏗️', name: 'Chantier', sub: `Prêt dans ${dur(floor.buildEndsAt - now)}`, mark: 'wait', tuto: 'rush-build', color: 'var(--line)', bar: timerBar(floor.buildEndsAt, G.buildDuration(i + 1) * 1000, now) };
    }
    const shop = floor.shop;
    if (!shop) return { icon: '🚪', name: 'Salle vide', sub: 'Ouvrez-y un magasin', mark: 'need', tuto: 'open', color: 'var(--line)', bar: '' };
    const def = SHOP_BY_ID[shop.defId];
    const rate = G.shopRate(s, i);
    const color = RARITY_INFO[def.rarity].color;
    const name = esc(def.name);
    if (shop.restock) {
      const t = RESTOCK_TIERS[shop.restock.tier];
      return { icon: shopPic(def.id), name, sub: `📦 Livraison dans ${dur(shop.restock.endsAt - now)}`, mark: 'wait', tuto: '', color, bar: timerBar(shop.restock.endsAt, t.restockSec * 1000, now, 'blue') };
    }
    if (shop.stock > 1e-6) {
      const up = shop.level < G.MAX_SHOP_LEVEL ? G.shopUpgradeCost(def.rarity, shop.level) : Infinity;
      return { icon: shopPic(def.id), name, sub: rate > 0 ? `${perSec(rate)} 🪙/s · stock pour ${dur((shop.stock / rate) * 1000)}` : '<span class="warn">Coupée du terminal : elle ne vend plus</span>', mark: s.coins >= up ? 'can' : '', tuto: 'upgrade-shop', color, bar: '' };
    }
    return { icon: shopPic(def.id), name, sub: '<span class="warn">Rayons vides !</span>', mark: 'need', tuto: 'restock', color, bar: '' };
  }

  // --- Selection and placement on the land --------------------------------------

  private get city() {
    return G.ensureCity(this.state);
  }

  private selectedItem(): G.Placed | undefined {
    return this.selected ? this.city.items.find((p) => p.uid === this.selected) : undefined;
  }

  /** The selected building when it is a room. */
  private roomItem(): G.Placed | undefined {
    const p = this.selectedItem();
    return p?.kind === 'salle' ? p : undefined;
  }

  private roomUid(floor: number): string | undefined {
    return this.city.items.find((p) => p.kind === 'salle' && p.floor === floor)?.uid;
  }

  /** Name of the shop in a room, as a lost passenger would say it. */
  private roomName(floor: number): string {
    const id = this.state.floors[floor]?.shop?.defId;
    return id ? SHOP_BY_ID[id].name : `Salle ${floor + 1}`;
  }

  private deselect() {
    this.selected = this.plot = this.placing = this.palette = null;
  }

  private select(uid: string, focus = true) {
    this.deselect();
    this.selected = uid;
    if (focus) this.scene?.focusOn(uid);
  }

  /** The building or placement on screen may be gone (new airport, imported game). */
  private checkSelection() {
    if (this.selected && !this.selectedItem()) this.selected = null;
  }

  /** Shows the ghost, the selection ring or the plot in the scene. */
  private ghostKey = '';
  private syncGhost() {
    if (!this.scene) return;
    const sel = this.selectedItem();
    const pl = this.placing;
    const brush = !!pl && isBrush(pl);
    const key = JSON.stringify([pl && !brush ? pl : null, sel ?? null, this.plot, this.city.plots?.length, brush]);
    this.scene.brush = brush;
    if (key === this.ghostKey) return;
    this.ghostKey = key;
    if (pl && !brush) this.scene.setGhost(pl.p);
    else if (this.plot) this.scene.setPlot(this.plot);
    else this.scene.setGhost(sel ?? null, true);
  }

  private tapScene(hit: Hit) {
    if (this.tab !== 'tour' || this.sheet) return;
    sound('tap');
    haptic();
    const planeAt = hit.plane ? this.state.planes.findIndex((p) => p.uid === hit.plane) : -1;
    const gate = planeAt >= 0 ? standRoutes(this.city)[planeAt]?.gate.uid : undefined;
    const uid = gate ?? hit.uid ?? (hit.tile ? G.itemAt(this.city, hit.tile.x, hit.tile.z)?.uid : undefined);
    if (uid) this.select(uid, false);
    else {
      const wasIdle = !this.selected && !this.plot && !this.palette;
      this.deselect();
      const t = hit.tile;
      // Land not owned yet: offer the plot, unless the tap only meant to close the panel.
      if (t && !G.inOpenLand(this.city, { ...t, w: 1, d: 1 }) && wasIdle) this.plot = { px: Math.floor(t.x / G.PLOT), pz: Math.floor(t.z / G.PLOT) };
    }
    this.render();
  }

  /** The finger moves the ghost, or lays a tile when a brush is armed. */
  private aim(tile: { x: number; z: number }, tap: boolean) {
    const pl = this.placing;
    if (!pl) return;
    if (isBrush(pl)) {
      if (!tap) return;
      const res = pl.mode === 'paint' ? G.cityPaint(this.state, tile.x, tile.z, pl.paint ?? null) : G.cityPlace(this.state, { ...pl.p, x: tile.x, z: tile.z });
      if (this.check(res)) {
        sound('coin');
        haptic();
        saveGame(this.state);
      }
      this.render();
      return;
    }
    const r = G.footprint(pl.p);
    const x = Math.max(0, Math.min(this.city.width - r.w, tile.x - Math.floor((r.w - 1) / 2)));
    const z = Math.max(0, Math.min(this.city.depth - r.d, tile.z - Math.floor((r.d - 1) / 2)));
    if (x === pl.p.x && z === pl.p.z) return;
    this.placing = { ...pl, p: { ...pl.p, x, z } };
    this.render();
  }

  private arm(pl: Placing, focus = true) {
    this.deselect();
    this.placing = pl;
    if (focus && !isBrush(pl)) this.scene?.focusOn(G.footprint(pl.p));
  }

  /** « Nouvelle salle »: the ghost starts where the game would build. */
  private startRoom() {
    const spot = G.suggestRoom(this.city);
    if (spot) return this.arm({ p: { uid: 'new', kind: 'salle', ...spot }, mode: 'room' });
    this.offerPlot('Plus de place pour une salle : agrandissez le terrain, ou déplacez un bâtiment.');
  }

  private startBuild(kind: G.BuildingKind) {
    if (kind === 'salle') return this.startRoom();
    if (kind === 'porte') {
      const spot = G.suggestGate(this.city);
      if (spot) return this.arm({ p: { uid: 'new', kind, ...spot }, mode: 'new' });
      return this.offerPlot('Plus de place le long de la clôture : achetez une parcelle qui la touche.', true);
    }
    this.arm({ p: { uid: 'new', kind, ...this.freeSpot(kind), rot: 0 }, mode: 'new' });
  }

  /** Free place for this building nearest to the terminal (its middle of the land when there is none). */
  private freeSpot(kind: G.BuildingKind): { x: number; z: number } {
    const city = this.city;
    const t = city.items.find((p) => p.kind === 'terminal') ?? { x: 10, z: 10 };
    let best = { x: Math.floor(city.airsideX * 0.6), z: Math.floor(city.depth / 2) };
    let score = Infinity;
    for (let z = 0; z < city.depth; z++)
      for (let x = 0; x < city.width; x++) {
        const d = Math.abs(x - t.x) + Math.abs(z - t.z);
        if (d < score && G.canPlace(city, { uid: 'new', kind, x, z, rot: 0 })) [best, score] = [{ x, z }, d];
      }
    return best;
  }

  /** Points at the best plot to buy (`fence`: one that can hold a gate). */
  private offerPlot(why: string, fence = false) {
    const plot = G.suggestPlot(this.city, fence);
    this.deselect();
    if (!plot) return this.toast(fence ? 'Toute la clôture est déjà à vous : déplacez un bâtiment pour faire de la place.' : 'Tout le terrain est déjà à vous : déplacez ou retirez un bâtiment.', 'err');
    this.toast(why);
    this.plot = plot;
    this.scene?.focusOn({ x: plot.px * G.PLOT, z: plot.pz * G.PLOT, w: G.PLOT, d: G.PLOT }, false);
  }

  private confirmPlace() {
    const pl = this.placing;
    if (!pl) return;
    const s = this.state;
    const { x, z, rot } = pl.p;
    const before = new Set(this.city.items.map((p) => p.uid));
    const res = pl.mode === 'room' ? G.buildFloor(s, this.now, { x, z, rot }) : G.cityPlace(s, pl.p);
    if (!this.check(res, pl.mode === 'room' ? 'Construction lancée 🏗️' : pl.mode === 'move' ? 'Déplacé' : pl.p.kind === 'porte' ? 'Nouvelle porte en service 🛫' : 'Posé')) return;
    const made = pl.mode === 'move' ? pl.p.uid : this.city.items.find((p) => !before.has(p.uid) && p.kind === pl.p.kind)?.uid;
    this.placing = null;
    this.selected = made ?? null;
  }

  /** Follows a plane that just left. */
  private afterTakeoff(planeUid: string) {
    const i = this.state.planes.findIndex((p) => p.uid === planeUid);
    const slot = standRoutes(this.city)[i];
    const runway = this.city.items.find((p) => p.kind === 'piste');
    if (this.tab !== 'tour' || !slot || !runway) return;
    this.deselect();
    this.scene?.focusOn(slot.stand.uid, false);
  }

  /** Markers floating over the buildings that need the player. */
  private marks(now: number): string {
    const s = this.state;
    if (this.placing) return '';
    const mark = (uid: string | undefined, cls: string, act: string, args: unknown[], label: string, tuto = '') =>
      uid ? `<button class="mk ${cls}" data-uid="${uid}" data-act="${act}" data-args="${esc(JSON.stringify(args))}"${tuto ? ` data-tuto="${tuto}"` : ''}>${label}</button>` : '';
    let html = '';
    s.floors.forEach((_, i) => {
      const uid = this.roomUid(i);
      if (!uid || uid === this.selected) return;
      const st = this.floorStatus(i, now);
      if (s.guide?.floor === i + 1) html += mark(uid, 'lost', 'guide', [i + 1], '🧍');
      else if (st.mark === 'need') html += mark(uid, 'need', 'select', [uid], st.tuto === 'open' ? '🏪' : '📦', st.tuto);
      else if (s.floors[i].buildEndsAt !== undefined) html += mark(uid, 'wait', 'select', [uid], `🏗️ ${dur(s.floors[i].buildEndsAt! - now)}`, st.tuto);
    });
    const terminal = this.city.items.find((p) => p.kind === 'terminal')?.uid;
    if (terminal && terminal !== this.selected) {
      if (s.vips.length) html += mark(terminal, 'vip', s.vips.length === 1 ? 'vip' : 'select', [s.vips.length === 1 ? s.vips[0].uid : terminal], `${vipPic(s.vips[0].defId)}${s.vips.length > 1 ? `<small>×${s.vips.length}</small>` : ''}`);
      else if (s.lounge.passengers >= G.loungeCap(s)) html += mark(terminal, 'need', 'select', [terminal], '👥 Plein');
    }
    const gates = standRoutes(this.city);
    s.planes.forEach((p, i) => {
      const gate = gates[i]?.gate.uid;
      if (!gate || gate === this.selected) return;
      if (p.flight && p.flight.endsAt <= now) html += mark(p.uid, 'can', 'collect', [p.uid], '🧳', 'collect');
      else if (p.damaged && !p.repairEndsAt) html += mark(p.uid, 'need', 'select', [gate], '🔧');
      else if (!p.flight && !p.damaged && s.lounge.passengers >= 5) html += mark(p.uid, 'go', 'pickDest', [p.uid], '🛫', 'send');
    });
    return html;
  }

  /** Moves the markers with the camera (after each frame of the scene). */
  private placeMarks() {
    if (!this.scene || this.tab !== 'tour') return;
    for (const el of this.root.querySelectorAll<HTMLElement>('#marks .mk')) {
      const at = this.scene.point(el.dataset.uid!);
      el.style.visibility = at ? '' : 'hidden';
      if (at) el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  // --- Dock under the view ---------------------------------------------------------

  private dockHead(title: string, sub: string, close = 'deselect'): string {
    return `<div class="dock-head"><div class="grow"><b>${title}</b><small>${sub}</small></div>${close ? `<button class="nav" data-act="${close}" aria-label="Fermer">✕</button>` : ''}</div>`;
  }

  private tour(now: number): string {
    if (this.placing) return this.placingDock(this.placing);
    if (this.plot) return this.plotDock(this.plot);
    if (this.palette) return this.paletteDock(this.palette);
    const p = this.selectedItem();
    if (!p) return this.overviewDock(now);
    if (p.kind === 'salle' && p.floor !== undefined) return this.roomDock(p.floor, now);
    if (p.kind === 'terminal') return this.terminalDock();
    if (p.kind === 'porte' || p.kind === 'stand') return this.gateDock(p, now);
    return this.buildingDock(p, now);
  }

  private overviewDock(now: number): string {
    const s = this.state;
    const n = s.floors.length;
    const building = s.floors.some((f) => f.buildEndsAt !== undefined);
    const open = unlocked(s);
    const waiting = G.unplacedFloors(s).length;
    let html = this.dockHead(`Mon aéroport <button class="stars" data-act="stars" aria-label="Étoiles">${this.starRow()}</button>`, `${n} salle(s) · ${s.planes.length}/${G.gateCount(s)} avions · ${perSec(G.totalShopRate(s))} 🪙/s${waiting ? ` · <span class="warn">${waiting} salle(s) sans place</span>` : ''}`, '') + '<div class="dock-body"><div class="btns">';
    html += button({ act: 'newRoom', label: '➕ Nouvelle salle', sub: `${fmt(G.roomCost(s))} 🪙 · ${dur(G.buildDuration(n + 1) * 1000)}`, kind: 'main', tuto: 'build', why: building ? 'Un chantier est déjà en cours.' : lack(s.coins, G.roomCost(s), 'pièces 🪙') });
    if (s.missionIndex >= 3 || s.level >= 2) html += button({ act: 'palette', args: [], label: '🔨 Bâtir', sub: 'Portes, décor…', small: true, tuto: 'palette' });
    const empty = G.emptyFloors(s).length;
    const all = empty >= 2 && s.level >= G.RESTOCK_ALL_LEVEL;
    if (all) html += button({ act: 'restockAllAsk', label: '📦 Tout réapprovisionner', sub: `${empty} rayons vides`, small: true });
    // Rooms that wait for the player, one after the other: no hunting for markers on a big land.
    const todo = s.floors.map((_, i) => i).filter((i) => this.roomUid(i) && this.floorStatus(i, now).mark === 'need' && !(all && s.floors[i].shop));
    if (todo.length) html += button({ act: 'select', args: [this.roomUid(todo[0])], label: '👉 Salle suivante', sub: `${todo.length} à servir`, small: true });
    const ups = s.level >= G.UPGRADE_ALL_LEVEL ? G.affordableUpgrades(s) : 0;
    if (ups >= 2) html += button({ act: 'upgradeAll', label: '⬆️ Tout améliorer', sub: `${ups} possibles`, small: true });
    if (open.has('labo')) {
      const f = s.fusion;
      html += f
        ? button({ act: 'help', args: ['lab'], label: `🧪 ${shopPic(f.a)}+${shopPic(f.b)}`, sub: dur(f.endsAt - now), small: true }) + this.rushBtn({ kind: 'fusion' }, now)
        : button({ act: 'fusionPick', args: [null], label: '🧪 Fusion', sub: `${s.plans.length} plan(s)`, small: true, tuto: 'fusion' });
    }
    if (open.has('boites')) {
      const free = G.freeBoxReadyAt(s) <= now;
      html += button({ act: 'boxes', label: '🎁 Boîtes', sub: free ? 'Une gratuite !' : `${s.plans.length} plan(s)`, small: true, kind: free ? 'ad' : undefined, tuto: 'boxes' });
    }
    if (s.level >= G.FRANCHISE_LEVEL) html += button({ act: 'franchiseAsk', label: '🌟 Nouvel aéroport', sub: `+${G.pendingStars(s)} ⭐`, small: true });
    else if (open.has('franchise')) html += button({ act: 'franchiseAsk', label: '🌟 Nouvel aéroport', sub: `Niveau ${G.FRANCHISE_LEVEL}`, small: true, why: `Se débloque au niveau ${G.FRANCHISE_LEVEL}.` });
    return html + '</div></div>';
  }

  /** Airport stars, from the beauty of the decorations. */
  private starRow(): string {
    const n = G.cityStars(this.state);
    return `<span class="on">${'★'.repeat(n)}</span>${'★'.repeat(5 - n)}`;
  }

  private starsSheet(): string {
    const s = this.state;
    const beauty = G.cityBeauty(s);
    const n = G.cityStars(s);
    const next = G.STAR_STEPS[n];
    const quarters = G.quarters(this.city);
    const land = G.terrainOf(s);
    return sheetHead('⭐ Étoiles de l’aéroport', 'Plus votre aéroport est beau, plus il attire de monde.') +
      `<div class="reward-big stars">${this.starRow()}</div><div class="card"><b>🌷 Beauté ${beauty}${next ? ` / ${next}` : ''}</b>${bar(next ? beauty / next : 1)}` +
      `<small>${next ? `Encore ${next - beauty} pour la prochaine étoile.` : 'Cinq étoiles : le maximum !'}</small></div>` +
      `<div class="card"><ul class="posl"><li class="${n > 1 ? 'on' : ''}"><span>👥 Arrivées de passagers</span><b>+${Math.round(100 * G.STAR_ARRIVALS * (n - 1))} %</b></li><li class="${n > 1 ? 'on' : ''}"><span>⭐ Chance de VIP</span><b>+${Math.round(100 * G.STAR_VIP * (n - 1))} %</b></li></ul></div>` +
      `<h3>🎪 Quartiers à thème</h3><div class="card">${quarters.length ? quarters.map((q) => `<b>${COUNTRY_BY_ID[q.element as G.CountryId].emoji} Quartier ${COUNTRY_BY_ID[q.element as G.CountryId].name} · ${q.items.length} décors</b>`).join('') : '<b>Aucun pour l’instant</b>'}` +
      `<small>Collez ${G.QUARTER_SIZE} décors du même pays : les salles de ce pays, à ${G.QUARTER_RANGE} cases ou moins, gagnent +${Math.round(G.QUARTER_BONUS * 100)} %.</small></div>` +
      `<h3>${land.emoji} ${land.name}</h3><div class="card"><small>${land.desc}</small><b>${land.bonus}</b></div>` +
      `<div class="btns">${button({ act: 'decorate', label: '🌷 Décorer', kind: 'main' })}${button({ act: 'help', args: ['decor'], label: 'ⓘ', small: true, kind: 'ghost' })}</div>`;
  }

  /** Buildings to add, by category. */
  private paletteDock(cat: PaletteId): string {
    const s = this.state;
    const kinds = PALETTE[cat].kinds as readonly G.BuildingKind[];
    const seg = (Object.keys(PALETTE) as PaletteId[]).map((id) => `<button class="${id === cat ? 'on' : ''}" data-act="palette" data-args='["${id}"]'><span class="si">${PALETTE[id].icon}</span><small>${PALETTE[id].name}</small></button>`).join('');
    const paints = `<p class="sub">Gratuit. Choisissez une couleur puis touchez les cases, même les couloirs.</p><div class="swatches">${G.FLOOR_PAINTS.map((p) => `<button style="--sw:${p.color}" data-act="paint" data-args='["${p.id}"]'><i></i><small>${p.name}</small></button>`).join('')}<button data-act="paint" data-args="[null]"><i class="none">🧽</i><small>Effacer</small></button></div>`;
    const rows = kinds.map((k) => {
      const def = G.BUILDINGS[k];
      const price = k === 'salle' ? G.roomCost(s) : G.cityPrice(s, k);
      const building = k === 'salle' && s.floors.some((f) => f.buildEndsAt !== undefined);
      return `<div class="pal">${button({ act: 'buildKind', args: [k], label: `${def.emoji} ${def.name}`, sub: `${price ? `${fmt(price)} 🪙` : 'Gratuit'} · ${KIND_INFO[k] ?? `beauté +${def.beauty}`}`, wide: true, kind: k === 'salle' || k === 'porte' ? 'main' : undefined, why: building ? 'Un chantier est déjà en cours.' : G.lockReason(s, k) ?? (def.unique && this.city.items.some((p) => p.kind === k) ? 'Déjà construit.' : lack(s.coins, price, 'pièces 🪙')) })}</div>`;
    }).join('');
    return this.dockHead('🔨 Bâtir', 'Les couloirs et les voies utiles se posent tout seuls avec une salle ou une porte.') +
      `<div class="dock-body"><div class="seg subs">${seg}</div>${cat === 'sol' ? paints : `<div class="pals">${rows}</div>`}` +
      (cat === 'pays' ? `<p class="sub">Collez ${G.QUARTER_SIZE} décors du même pays pour créer un quartier à thème : +${Math.round(G.QUARTER_BONUS * 100)} % pour ses salles proches.</p>` : '') +
      (cat === 'salles' ? '<p class="sub">Touchez une parcelle sombre autour de votre terrain pour l’acheter.</p>' : '') + '</div>';
  }

  private placingDock(pl: Placing): string {
    const s = this.state;
    const def = G.BUILDINGS[pl.p.kind];
    const shop = pl.p.kind === 'salle' && pl.p.floor !== undefined ? this.roomName(pl.p.floor) : def.name;
    if (pl.mode === 'paint') {
      const color = G.FLOOR_PAINTS.find((p) => p.id === pl.paint);
      return this.dockHead(color ? `🎨 ${color.name}` : '🧽 Effacer', 'Touchez les cases à colorier, autant que vous voulez.', '') +
        `<div class="dock-body"><div class="swatches">${G.FLOOR_PAINTS.map((p) => `<button class="${p.id === pl.paint ? 'on' : ''}" style="--sw:${p.color}" data-act="paint" data-args='["${p.id}"]' aria-label="${p.name}"><i></i></button>`).join('')}<button class="${pl.paint ? '' : 'on'}" data-act="paint" data-args="[null]" aria-label="Effacer"><i class="none">🧽</i></button></div>` +
        `<div class="btns">${button({ act: 'cancelPlace', label: '✔ Terminé', kind: 'main' })}</div></div>`;
    }
    if (isBrush(pl)) {
      const price = G.cityPrice(s, pl.p.kind);
      const linked = pl.p.kind === 'couloir' || pl.p.kind === 'voie';
      return this.dockHead(`${def.emoji} ${def.name}${price ? ` · ${fmt(price)} 🪙` : ''}`, `Touchez le terrain pour en poser, autant que vous voulez.${linked ? '' : ` Beauté +${def.beauty} pour les salles proches.`}`, '') +
        `<div class="dock-body"><div class="btns">${button({ act: 'cancelPlace', label: '✔ Terminé', kind: 'main' })}</div></div>`;
    }
    const err = G.placeError(this.city, pl.p);
    const price = pl.mode === 'room' ? G.roomCost(s) : pl.mode === 'new' ? G.cityPrice(s, pl.p.kind) : 0;
    const title = pl.mode === 'move' ? `✥ Déplacer : ${esc(shop)}` : pl.mode === 'room' ? '🏗️ Où construire la salle ?' : `${def.emoji} ${def.name}`;
    const bonus = pl.p.kind === 'salle' && !err ? this.spotBonus(pl.p) : '';
    return this.dockHead(title, err ? `<span class="warn">${esc(err)}</span>` : 'Glissez le bâtiment ou touchez le terrain pour changer de place.', '') +
      `<div class="dock-body">${bonus}<div class="btns">` +
      button({ act: 'confirmPlace', label: pl.mode === 'room' ? '✔ Construire ici' : '✔ Poser ici', sub: price ? `${fmt(price)} 🪙` : undefined, kind: 'main', tuto: pl.mode === 'room' ? 'build' : undefined, why: err ?? lack(s.coins, price, 'pièces 🪙') }) +
      (pl.p.kind === 'salle' || pl.p.kind === 'porte' ? '' : button({ act: 'turn', label: '⟳ Tourner', small: true })) +
      button({ act: 'cancelPlace', label: 'Annuler', small: true, kind: 'ghost' }) + '</div></div>';
  }

  /** What a spot would give to a room, before building or moving it. */
  private spotBonus(p: G.Placed): string {
    const near = this.city.items.some((o) => o.kind === 'porte' && G.rectDistance(G.footprint(p), G.footprint(o)) <= 2);
    let beauty = 0;
    for (const o of this.city.items) {
      const def = G.BUILDINGS[o.kind];
      if (def.aura && G.rectDistance(G.footprint(p), G.footprint(o)) <= def.aura) beauty += def.beauty ?? 0;
    }
    const chips = [near ? chip('🚪 Près d’une porte +15 %', 'ok') : '', beauty ? chip(`🌷 Beauté +${Math.min(30, 3 * beauty)} %`, 'ok') : ''].join('');
    return chips ? `<div class="chips">${chips}</div>` : '<small>Collez les salles du même pays (+10 % chacune), et rapprochez-les d’une porte (+15 %).</small>';
  }

  /** Longer runway, for bigger planes. */
  private runwayBtn(): string {
    const next = G.runwayUpgrade(this.state);
    return next ? button({ act: 'extendRunway', label: `🛣️ Rallonger à ${next.len} cases`, sub: `${fmt(next.price)} 🪙`, kind: 'main', why: lack(this.state.coins, next.price, 'pièces 🪙') }) : chip('Piste au maximum', 'ok');
  }

  private plotDock(plot: { px: number; pz: number }): string {
    const s = this.state;
    const can = G.canBuyPlot(this.city, plot.px, plot.pz);
    const price = G.plotPrice(s);
    return this.dockHead('🌾 Parcelle à vendre', can ? `${G.PLOT} × ${G.PLOT} cases pour agrandir votre aéroport.` : 'Achetez d’abord une parcelle voisine de votre terrain.') +
      `<div class="dock-body"><div class="btns">${can ? button({ act: 'buyPlot', label: 'Acheter la parcelle', sub: `${fmt(price)} 🪙`, kind: 'main', why: lack(s.coins, price, 'pièces 🪙') }) : chip('Trop loin pour l’instant')}</div></div>`;
  }

  private terminalDock(): string {
    const s = this.state;
    const cap = G.loungeCap(s);
    const upCost = G.loungeUpgradeCost(s.lounge.level);
    return this.dockHead('🛎️ Terminal', `${Math.floor(s.lounge.passengers)}/${cap} passagers · +${(G.arrivalRate(s) * 60).toFixed(0)}/min`) +
      `<div class="dock-body" data-key="lounge">${bar(s.lounge.passengers / cap, s.lounge.passengers >= cap ? 'full' : 'blue')}` +
      (s.lounge.passengers >= cap ? `<small class="warn">Terminal plein : envoyez un avion !</small>` : '') +
      (s.vips.length ? `<div class="btns vips">${s.vips.map((v) => `<button class="bub vipb" data-act="vip" data-args='["${v.uid}"]'>${vipPic(v.defId)}<small>${VIP_BY_ID[v.defId].power ? '⚡' : COUNTRY_BY_ID[v.demand!.countryId].emoji}</small></button>`).join('')}</div>` : '<small>Aucun VIP pour l’instant.</small>') +
      (s.guide ? `<small>🧍 Un passager perdu cherche : <b>${esc(this.roomName(s.guide.floor - 1))}</b></small>` : '') +
      `<div class="btns">${s.lounge.level < G.MAX_LOUNGE_LEVEL ? button({ act: 'lounge', label: `Agrandir (niv. ${s.lounge.level + 1})`, sub: `${fmt(upCost)} 🪙 · +10 places`, small: true, why: lack(s.coins, upCost, 'pièces 🪙') }) : chip('Terminal au maximum')}` +
      `${button({ act: 'moveSel', label: '✥', small: true, kind: 'ghost' })}${button({ act: 'help', args: ['hall'], label: 'ⓘ', small: true, kind: 'ghost' })}</div></div>`;
  }

  /** A gate (or its stand): the plane that lives there and what it needs. */
  private gateDock(p: G.Placed, now: number): string {
    const s = this.state;
    const slots = standRoutes(this.city);
    const i = slots.findIndex((x) => x.gate.uid === p.uid || x.stand.uid === p.uid);
    const move = button({ act: 'moveSel', label: '✥ Déplacer', small: true, kind: 'ghost' }) + (p.kind === 'stand' ? button({ act: 'removeSel', label: '🗑', small: true, kind: 'ghost' }) : '');
    if (i < 0) {
      return this.dockHead(p.kind === 'porte' ? '🚪 Porte hors service' : '🅿️ Parking avion', p.kind === 'porte'
        ? '<span class="warn">Reliez-la au terminal par un couloir, et à la piste par un parking et des voies.</span>'
        : 'Collez-le à une porte et reliez-le à la piste pour accueillir un avion.') + `<div class="dock-body"><div class="btns">${move}</div></div>`;
    }
    const plane = s.planes[i];
    if (!plane) {
      return this.dockHead(`🚪 Porte ${i + 1}`, 'Libre : un avion de plus peut s’y installer.') +
        `<div class="dock-body"><div class="btns">${button({ act: 'shop', label: '🛒 Acheter un avion', kind: 'main' })}${move}</div></div>`;
    }
    const model = PLANE_BY_ID[plane.modelId];
    const st = G.planeStats(s, plane);
    const pax = Math.min(Math.floor(s.lounge.passengers), Math.floor(st.capacity));
    let sub = `${esc(model.name)} · ${pax}/${Math.floor(st.capacity)} passagers prêts`;
    let acts = '';
    let progress = '';
    if (plane.flight && plane.flight.endsAt <= now) {
      sub = `Rentré de ${esc(plane.flight.destination.name)}`;
      acts = button({ act: 'collect', args: [plane.uid], label: '📥 Récupérer les gains', kind: 'main', tuto: 'collect' });
    } else if (plane.flight) {
      sub = `En vol vers ${COUNTRY_BY_ID[plane.flight.destination.countryId].emoji} ${esc(plane.flight.destination.name)} · ${dur(plane.flight.endsAt - now)}`;
      progress = timerBar(plane.flight.endsAt, plane.flight.endsAt - plane.flight.departAt, now, 'blue');
      acts = this.rushBtn({ kind: 'flight', planeUid: plane.uid }, now, 'rush-flight');
    } else if (plane.damaged) sub = '<span class="warn">⚠️ Endommagé : réparez-le.</span>';
    else acts = button({ act: 'pickDest', args: [plane.uid], label: '🛫 Envoyer en vol', kind: 'main', tuto: 'send', why: pax < 1 ? 'Aucun passager au terminal : attendez qu’il en arrive.' : false });
    return this.dockHead(`🚪 ${i + 1}. ${esc(plane.name)}`, sub) +
      `<div class="dock-body">${progress}<div class="btns">${acts}${button({ act: 'planeGo', args: [plane.uid], label: 'Fiche avion', small: true })}${move}</div></div>`;
  }

  /** Any other building: what it does, move, turn, remove. */
  private buildingDock(p: G.Placed, now: number): string {
    const s = this.state;
    const def = G.BUILDINGS[p.kind];
    const canTake = G.REMOVABLE.includes(p.kind);
    const back = G.refund(s, p.kind);
    const sub = p.kind === 'piste' ? `${G.runwayLength(s)} cases · les gros avions en demandent 15 ou 18.` : def.aura ? `Beauté +${def.beauty} pour les salles à ${def.aura} case(s) ou moins.` : (KIND_INFO[p.kind] ?? '');
    return this.dockHead(`${def.emoji} ${def.name}`, sub) + '<div class="dock-body">' +
      (p.kind === 'piste' ? `<div class="board mini">${this.boardRows(now, 'planeGo')}</div>` : '') +
      `<div class="btns">${p.kind === 'piste' ? this.runwayBtn() : ''}${p.kind === 'musee' ? button({ act: 'hangar', args: ['musee'], label: '🏛️ Visiter le musée', kind: 'main' }) : ''}${button({ act: 'moveSel', label: '✥ Déplacer', small: true })}` +
      (def.w !== def.d ? button({ act: 'turn', label: '⟳ Tourner', small: true }) : '') +
      (canTake ? button({ act: 'removeSel', label: '🗑 Retirer', sub: back ? `+${fmt(back)} 🪙` : undefined, small: true, kind: 'ghost' }) : '') + '</div></div>';
  }

  /** The bonuses of a room from where it stands. */
  private bonusChips(i: number): string {
    const b = G.floorBonus(this.state, i);
    if (!b) return chip('Sans place sur le terrain', 'tempete');
    if (!b.connected) return `<button class="chip tempete" data-act="floor" data-args="[${i}]">🔗 Coupée du terminal : posez un couloir</button>`;
    const pct = (v: number) => `+${Math.round(v * 100)} %`;
    const parts = [
      b.neighbours ? `🤝 ${pct(0.1 * b.neighbours)}` : '',
      b.zone ? `🏬 ${pct(b.zone)}` : '',
      b.beauty ? `🌷 ${pct(Math.min(0.3, 0.03 * b.beauty))}` : '',
      b.quarter ? '🎪 +15 %' : '',
      b.nearGate ? '🚪 +15 %' : '',
    ].filter(Boolean);
    return `<button class="chip pos" data-act="floor" data-args="[${i}]">📍 Emplacement ×${dec(b.multiplier)}${parts.length ? ` · ${parts.join(' ')}` : ' · à améliorer'}</button>`;
  }

  /** Details of the position bonus, in the room sheet. */
  private positionCard(i: number): string {
    const b = G.floorBonus(this.state, i);
    const id = this.state.floors[i]?.shop?.defId;
    if (!b || !id) return '';
    const def = SHOP_BY_ID[id];
    const pct = (v: number) => `+${Math.round(v * 100)} %`;
    const who = def.elements.map((e) => (e === 'neutre' ? 'neutre' : COUNTRY_BY_ID[e].name)).join(' ou ');
    const line = (ok: boolean, text: string, val: string) => `<li class="${ok ? 'on' : ''}"><span>${ok ? '✔' : '○'} ${text}</span><b>${val}</b></li>`;
    return `<h3>📍 Emplacement ×${dec(b.multiplier)}</h3><div class="card"><ul class="posl">` +
      line(b.connected, b.connected ? 'Reliée au terminal' : 'Pas reliée au terminal : posez un couloir', b.connected ? '' : '×0') +
      line(b.neighbours > 0, `Salles ${who} collées : ${b.neighbours} (+10 % chacune)`, pct(0.1 * b.neighbours)) +
      line(b.zone > 0, `${G.ZONE_NAMES[def.category]} : ${b.zoneSize} salle(s) (bonus à 3, 6 et 10)`, pct(b.zone)) +
      line(b.beauty > 0, `Beauté ${b.beauty} (+3 % par point, 10 au plus)`, pct(Math.min(0.3, 0.03 * b.beauty))) +
      line(b.quarter, `Quartier à thème ${who} à 2 cases ou moins`, b.quarter ? '+15 %' : '+0 %') +
      line(b.nearGate, 'Une porte à 2 cases ou moins', b.nearGate ? '+15 %' : '+0 %') + '</ul></div>';
  }

  private roomDock(i: number, now: number): string {
    const s = this.state;
    const st = this.floorStatus(i, now);
    const floor = s.floors[i];
    const shop = floor.shop;
    const def = shop && SHOP_BY_ID[shop.defId];
    const title = `${st.icon} ${st.name}${shop ? ` <span class="lv">niv. ${shop.level}${shop.stars > 1 ? ` ${'★'.repeat(shop.stars)}` : ''}</span>` : ''}`;
    const sub = def ? `<span class="rar" style="--rc:${st.color}">${RARITY_INFO[def.rarity].name}</span> · ${st.sub}` : st.sub;
    let acts = '';
    if (floor.buildEndsAt !== undefined) acts = this.rushBtn({ kind: 'build' }, now, 'rush-build');
    else if (!shop) acts = button({ act: 'floor', args: [i], label: '🏪 Ouvrir un magasin', kind: 'main', tuto: 'open' });
    else if (shop.restock) acts = this.rushBtn({ kind: 'restock', floor: i }, now) + button({ act: 'express', args: [i], label: '📺 Express', sub: 'Pub', kind: 'ad', small: true });
    else if (shop.stock <= 1e-6) {
      acts = RESTOCK_TIERS.map((t, k) => button({ act: 'restock', args: [i, k], label: CATEGORIES[def!.category].products[k], sub: `${dur(t.restockSec * 1000)} → ${dur(t.durationSec * 1000)}`, small: true, kind: k === 0 ? 'main' : undefined, tuto: 'restock' })).join('');
    }
    if (shop && shop.level < G.MAX_SHOP_LEVEL && !(shop.stock <= 1e-6 && !shop.restock)) {
      const up = G.shopUpgradeCost(def!.rarity, shop.level);
      acts += button({ act: 'upgradeShop', args: [i], label: '⬆️ Améliorer', sub: `${fmt(up)} 🪙`, small: true, kind: shop.stock > 1e-6 ? 'main' : undefined, tuto: 'upgrade-shop', why: lack(s.coins, up, 'pièces 🪙') });
    }
    if (G.rarityBetView(s, i)) acts += button({ act: 'floor', args: [i], label: '🎲 Pari', sub: 'Rareté', small: true });
    if (s.guide?.floor === i + 1) acts += button({ act: 'guide', args: [i + 1], label: '🧍 Guider', kind: 'main', small: true });
    acts += button({ act: 'moveSel', label: '✥', sub: 'Déplacer', small: true, kind: 'ghost' });
    if (shop) acts += button({ act: 'floor', args: [i], label: '⋯', sub: 'Détails', small: true, kind: 'ghost' });
    return this.dockHead(title, sub) + `<div class="dock-body" data-key="shop-${i}" style="--rc:${st.color}">${st.bar}${shop ? `<div class="chips">${this.bonusChips(i)}</div>` : ''}<div class="btns">${acts}</div></div>`;
  }

  private floorSheet(i: number): string {
    const s = this.state;
    const now = this.now;
    const floor = s.floors[i];
    if (!floor) return sheetHead('Salle') + button({ act: 'close', label: 'Fermer', wide: true });
    const guide = s.guide ? button({ act: 'guide', args: [i + 1], label: '🧍 Guider le passager ici', sub: `Il cherche : ${esc(this.roomName(s.guide.floor - 1))}`, kind: s.guide.floor === i + 1 ? 'main' : 'ghost', wide: true }) : '';
    if (floor.buildEndsAt !== undefined) {
      return sheetHead(`Salle ${i + 1} · chantier`, 'La salle se construit toute seule.') +
        `<div class="card">${timerBar(floor.buildEndsAt, G.buildDuration(i + 1) * 1000, now)}<p class="center">Prêt dans <b>${dur(floor.buildEndsAt - now)}</b></p><div class="right">${this.rushBtn({ kind: 'build' }, now, 'rush-build')}</div></div>`;
    }
    const shop = floor.shop;
    if (!shop) {
      return sheetHead(`Salle ${i + 1} · vide`, 'Choisissez un type de magasin : le magasin exact est tiré au sort parmi ce type (plus ou moins rare).') +
        `<div class="grid">${CATEGORY_IDS.map((c) => button({ act: 'openShop', args: [i, c], label: `${CATEGORIES[c].emoji} ${CATEGORIES[c].name}`, sub: CATEGORIES[c].products.join(', '), tuto: 'open' })).join('')}</div>` +
        (s.plans.length ? `<h3>📜 Vos plans</h3><p class="sub">Installez directement un magasin gagné (boîte, laboratoire, saison).</p><div class="grid">${s.plans.map((id, k) => button({ act: 'placePlan', args: [k, i], label: `${shopPic(id)} ${esc(SHOP_BY_ID[id].name)}`, sub: RARITY_INFO[SHOP_BY_ID[id].rarity].name })).join('')}</div>` : '') +
        guide;
    }
    const def = SHOP_BY_ID[shop.defId];
    const rate = G.shopRate(s, i);
    const r = RARITY_INFO[def.rarity];
    let html = sheetHead(`${shopPic(def.id, 'lg')} ${esc(def.name)}`, `Salle ${i + 1} · ${CATEGORIES[def.category].name}`) +
      `<div class="chips">${chip(r.name, 'rar" style="--rc:' + r.color)}${chip(`Niv. ${shop.level}/${G.MAX_SHOP_LEVEL}`)}${chip('★'.repeat(shop.stars) || '☆')}${chip(`${perSec(rate)} 🪙/s`)}</div>`;
    const bet = G.rarityBetView(s, i);
    if (bet) {
      const [from, to] = [RARITY_INFO[bet.from], RARITY_INFO[bet.to]];
      const lower = G.RARITIES[G.RARITIES.indexOf(bet.from) - 1];
      html += `<h3>🎲 Pari de rareté</h3><div class="card bet"><p class="sub">Magasin neuf : tentez de le changer en magasin <span class="rar" style="--rc:${to.color}">${to.name}</span> du même type. À faire avant de commander : ensuite, c’est trop tard.</p>` +
        `<div class="betline"><span class="rar" style="--rc:${from.color}">${from.name}</span><span>→</span><span class="rar" style="--rc:${to.color}">${to.name}</span></div><div class="btns">` +
        button({ act: 'bet', args: [i, 'sure'], label: `Mise sûre · ${Math.round(bet.chance * 100)} %`, sub: `${fmt(bet.cost)} 🪙 · perdu = rien ne change`, kind: 'main', why: lack(s.coins, bet.cost, 'pièces 🪙') }) +
        (bet.riskyChance !== undefined
          ? button({ act: 'bet', args: [i, 'risquee'], label: `Mise risquée · ${Math.round(bet.riskyChance * 100)} %`, sub: `Gratuite · perdu = ${RARITY_INFO[lower].name}`, kind: 'danger' })
          : '') + '</div></div>';
    }
    if (shop.restock) {
      const t = RESTOCK_TIERS[shop.restock.tier];
      html += `<div class="card"><b>📦 ${CATEGORIES[def.category].products[shop.restock.tier]} en livraison</b>${timerBar(shop.restock.endsAt, t.restockSec * 1000, now, 'blue')}` +
        `<small>Arrivée dans ${dur(shop.restock.endsAt - now)}, puis vente pendant ${dur(t.durationSec * 1000)}</small><div class="btns">${this.rushBtn({ kind: 'restock', floor: i }, now)}${button({ act: 'express', args: [i], label: '📺 Livraison express', sub: 'Pub', kind: 'ad', small: true })}</div></div>`;
    } else if (shop.stock > 1e-6) {
      html += `<div class="card"><b>🛒 En vente</b><small>Il reste ${fmt(shop.stock)} 🪙 de marchandise, soit ${dur((shop.stock / rate) * 1000)} de ventes. Revenez quand les rayons sont vides.</small></div>`;
    } else {
      html += `<h3>📦 Commander des produits</h3><p class="sub">Les rayons sont vides : le magasin ne gagne plus rien. Petit produit = vite prêt mais vite vendu ; gros produit = long à livrer mais vend des heures (idéal avant de quitter le jeu).</p><div class="col">` +
        RESTOCK_TIERS.map((t, k) =>
          button({ act: 'restock', args: [i, k], label: `${['📦', '📦📦', '🚚'][k]} ${CATEGORIES[def.category].products[k]}`, sub: `Livré en ${dur(t.restockSec * 1000)} · vend ${dur(t.durationSec * 1000)} · ≈ ${fmt(rate * t.durationSec)} 🪙`, tuto: 'restock', wide: true }),
        ).join('') + '</div>' +
        button({ act: 'express', args: [i], label: '📺 Livraison express gratuite', sub: 'Petit produit livré tout de suite (pub)', kind: 'ad', wide: true });
    }
    if (shop.level < G.MAX_SHOP_LEVEL) {
      const up = G.shopUpgradeCost(def.rarity, shop.level);
      html += `<h3>⬆️ Améliorer</h3><div class="card" data-key="shop-${i}"><div class="line"><div class="grow"><b>Niveau ${shop.level} → ${shop.level + 1}</b><small>+25 % de ventes : ${perSec(rate)} → ${perSec(rate * 1.25)} 🪙/s</small></div>` +
        button({ act: 'upgradeShop', args: [i], label: 'Améliorer', sub: `${fmt(up)} 🪙`, kind: 'main', tuto: 'upgrade-shop', why: lack(s.coins, up, 'pièces 🪙') }) + '</div></div>';
    }
    const stars = s.plans.map((id, k) => [id, k] as const).filter(([id]) => id === shop.defId);
    if (stars.length) html += button({ act: 'planStar', args: [stars[0][1], i], label: `★ Utiliser un plan comme étoile`, sub: `${stars.length} plan(s) ${def.emoji} · +1 ★`, kind: 'main', wide: true });
    if (!floor.rerollUsed && shop.level === 1 && !shop.restock && shop.stock <= 1e-6) {
      html += button({ act: 'reroll', args: [i, 'miles'], label: '🎲 Changer de magasin', sub: `${G.REROLL_MILES} ✈️ · une seule fois, au niveau 1`, kind: 'ghost', wide: true, why: lack(s.miles, G.REROLL_MILES, 'Miles ✈️') });
    }
    return html + this.positionCard(i) + guide;
  }

  private boxSheet(): string {
    const s = this.state;
    const now = this.now;
    const freeAt = G.freeBoxReadyAt(s);
    const left = G.PITY_BOXES - s.gamble.pity;
    let html = sheetHead('🎁 Boîtes de plans', 'Chaque boîte donne un magasin en plan : posez-le dans une salle vide, ou utilisez-le comme étoile ★ sur le même magasin.') +
      (G.gamblePool(s).some((d) => d.rarity === 'L')
        ? `<div class="card pity"><div class="line"><span class="dexicon">🍀</span><div class="grow"><b>Légendaire garanti dans ${left} boîte${left > 1 ? 's' : ''}</b>${bar(s.gamble.pity / G.PITY_BOXES)}<small>Le compteur repart à zéro à chaque légendaire.</small></div></div></div>`
        : `<p class="note">🍀 Aucun légendaire à gagner pour l’instant : découvrez de nouveaux pays (Vols › Pays) pour en ajouter aux boîtes.</p>`);
    for (const b of G.BOXES) {
      const cost = G.boxCost(s, b.id);
      const odds = G.boxOdds(s, b.id).filter((o) => o.chance > 0);
      html += `<div class="card box" data-key="box-${b.id}"><div class="line"><span class="boxicon">${b.emoji}</span><div class="grow"><b>${esc(b.name)}</b>` +
        `<div class="odds">${odds.map((o) => `<i style="flex:${o.chance};--rc:${RARITY_INFO[o.rarity].color}"></i>`).join('')}</div>` +
        `<small class="oddl">${odds.map((o) => `<span class="rar" style="--rc:${RARITY_INFO[o.rarity].color}">${RARITY_INFO[o.rarity].name} ${fmtPct(o.chance)}</span>`).join('')}</small></div></div><div class="btns">`;
      if (b.id === 'bronze') {
        html += button({ act: 'openBox', args: [b.id, 'ad'], label: '📺 Gratuite', sub: freeAt > now ? `Dans ${dur(freeAt - now)}` : 'Regarder une pub', kind: 'ad', small: true, why: freeAt > now ? `Prochaine caisse gratuite dans ${dur(freeAt - now)}.` : false });
        if (cost.coins !== undefined) html += button({ act: 'openBox', args: [b.id, 'coins'], label: 'Ouvrir', sub: `${fmt(cost.coins)} 🪙`, small: true, kind: 'main', why: lack(s.coins, cost.coins, 'pièces 🪙') });
      }
      if (cost.miles !== undefined) html += button({ act: 'openBox', args: [b.id, 'miles'], label: 'Ouvrir', sub: `${cost.miles} ✈️`, small: true, kind: 'rush', why: lack(s.miles, cost.miles, 'Miles ✈️') });
      html += '</div></div>';
    }
    html += this.plansList();
    return html + `<p class="note">Probabilités réelles, calculées sur les magasins des pays que vous avez découverts.</p>`;
  }

  /** Plans waiting to be used, with the fastest way to use each. */
  private plansList(): string {
    const s = this.state;
    if (!s.plans.length) return '';
    const empty = s.floors.findIndex((f) => f.buildEndsAt === undefined && !f.shop);
    return section(`📜 Vos plans (${s.plans.length})`) + s.plans.map((id, k) => {
      const d = SHOP_BY_ID[id];
      const same = s.floors.findIndex((f) => f.shop?.defId === id);
      const r = RARITY_INFO[d.rarity];
      const act = empty >= 0
        ? button({ act: 'placePlan', args: [k, empty], label: 'Poser', small: true, kind: 'main' })
        : same >= 0
          ? button({ act: 'planStar', args: [k, same], label: '★ Étoile', small: true, kind: 'main' })
          : chip('Construisez une salle');
      return `<div class="card"><div class="line"><span class="dexicon">${shopPic(d.id, 'lg')}</span><div class="grow"><b>${esc(d.name)}</b><small><span class="rar" style="--rc:${r.color}">${r.name}</span> · ${CATEGORIES[d.category].name}</small></div>${act}</div></div>`;
    }).join('');
  }

  /** Shop draw with a short suspense: dice, then the shop in its rarity glow (plan de polish IP-12). */
  private revealShop(floor: number, defId: string) {
    const d = SHOP_BY_ID[defId];
    const rar = RARITY_INFO[d.rarity];
    const rare = d.rarity === 'E' || d.rarity === 'L';
    sound('whoosh');
    setTimeout(() => {
      sound(rare ? 'levelup' : 'success');
      haptic(d.rarity === 'L' ? 'heavy' : rare ? 'success' : 'medium');
      if (d.rarity === 'L') setTimeout(() => haptic('heavy'), 180);
      if (d.rarity !== 'C') this.burst();
    }, 550);
    track('draw', { r: d.rarity });
    this.sheet = () =>
      sheetHead(`🎲 Salle ${floor + 1}`) +
      `<div class="reveal r${d.rarity}" style="--rc:${rar.color}"><div class="rbox">🎲</div><div class="rshop">${shopPic(d.id, 'xl')}</div>` +
      `<small class="rar" style="--rc:${rar.color}">${rar.name}</small><h2>${esc(d.name)}</h2><p>${CATEGORIES[d.category].name} · ouvre ses rayons dès la première commande.</p></div>` +
      button({ act: 'floor', args: [floor], label: 'Voir la salle', kind: 'main', wide: true, tuto: 'restock' });
  }

  private boxResult(boxId: G.BoxId, r: { defId: string; rarity: G.Rarity; duplicate: boolean; pity: boolean }): string {
    const s = this.state;
    const d = SHOP_BY_ID[r.defId];
    const rar = RARITY_INFO[r.rarity];
    const box = G.BOX_BY_ID[boxId];
    const cost = G.boxCost(s, boxId);
    const empty = s.floors.findIndex((f) => f.buildEndsAt === undefined && !f.shop);
    const same = s.floors.findIndex((f) => f.shop?.defId === r.defId);
    const k = s.plans.lastIndexOf(r.defId);
    const again = cost.miles !== undefined && boxId !== 'bronze'
      ? button({ act: 'openBox', args: [boxId, 'miles'], label: `Rouvrir ${box.emoji}`, sub: `${cost.miles} ✈️`, kind: 'rush', why: lack(s.miles, cost.miles, 'Miles ✈️') })
      : cost.coins !== undefined
        ? button({ act: 'openBox', args: [boxId, 'coins'], label: `Rouvrir ${box.emoji}`, sub: `${fmt(cost.coins)} 🪙`, why: lack(s.coins, cost.coins, 'pièces 🪙') })
        : '';
    const use = k < 0 ? '' : empty >= 0
      ? button({ act: 'placePlan', args: [k, empty], label: 'Poser dans une salle vide', kind: 'main' })
      : same >= 0
        ? button({ act: 'planStar', args: [k, same], label: '★ Étoile sur mon magasin', kind: 'main' })
        : '';
    return sheetHead(`${box.emoji} ${esc(box.name)}`) + `<div class="reveal r${r.rarity}" style="--rc:${rar.color}"><div class="rbox">${box.emoji}</div><div class="rshop">${shopPic(d.id, 'xl')}</div>` +
      `<small class="rar" style="--rc:${rar.color}">${rar.name}${r.pity ? ' · garanti 🍀' : ''}</small><h2>${esc(d.name)}</h2>` +
      `<p>${r.duplicate ? 'Déjà dans votre Dex : utilisez ce plan comme étoile ★ sur le même magasin.' : '✨ Nouveau dans votre Dex !'}</p></div>` +
      `<div class="btns">${use}${again}</div>` + button({ act: 'boxes', label: 'Retour aux boîtes', kind: 'ghost', wide: true });
  }

  private dexBody(): string {
    const s = this.state;
    const dex = G.dexView(s);
    const cur = dex.find((d) => d.id === this.dexTab) ?? dex[0];
    let html = `<div class="seg dextabs">${dex.map((d) => {
        const ready = d.milestones.some((m) => m.reached && !m.claimed);
        return `<button class="${d.id === cur.id ? 'on' : ''}" data-act="dex" data-args='["${d.id}"]'>${d.emoji}<small>${d.found}/${d.total}</small>${ready ? '<i class="dot"></i>' : ''}</button>`;
      }).join('')}</div>`;
    html += `<div class="card"><b>${cur.emoji} ${esc(cur.name)} · ${cur.found}/${cur.total}</b>${bar(cur.found / cur.total)}<div class="miles4">` +
      cur.milestones.map((m, k) => m.claimed
        ? chip(`✔ ${m.pct} %`, 'ok')
        : button({ act: 'dexClaim', args: [cur.id, k], label: `${m.pct} %`, sub: `${m.miles} ✈️`, small: true, kind: m.reached ? 'main' : undefined, why: m.reached ? false : `Trouvez ${Math.ceil((m.pct / 100) * cur.total)} entrées sur ${cur.total}.` }),
      ).join('') + '</div><small>Les « ? » restent à découvrir : l’indice dit où chercher.</small></div>';
    html += `<div class="dexgrid">${cur.entries.map((e) => {
      const color = e.rarity ? RARITY_INFO[e.rarity].color : '';
      return e.seen
        ? `<div class="dexe" style="${color ? `--rc:${color}` : ''}"><span class="de">${cur.id === 'shops' ? shopPic(e.id, 'lg') : cur.id === 'vips' ? vipPic(e.id, 'lg') : cur.id === 'planes' ? planePic(e.id) : e.emoji}</span><b>${esc(e.name)}</b>${e.count ? `<i class="dc">×${e.count}</i>` : ''}</div>`
        : `<div class="dexe unseen"><span class="de">?</span><b>???</b>${e.hint ? `<small>${esc(e.hint)}</small>` : ''}</div>`;
    }).join('')}</div>`;
    return html;
  }

  private vipSheet(uid: string): string {
    const s = this.state;
    const v = s.vips.find((x) => x.uid === uid);
    if (!v) return sheetHead('VIP parti') + '<p>Ce VIP a quitté le terminal.</p>' + button({ act: 'close', label: 'Fermer', wide: true });
    const def = VIP_BY_ID[v.defId];
    let html = sheetHead(`${vipPic(def.id, 'lg')} ${esc(def.name)}`, `Part dans ${dur(v.expiresAt - this.now)}`) + `<p class="quote">« ${esc(def.line)} »</p>`;
    if (def.power) html += button({ act: 'useVip', args: [uid], label: '⚡ Utiliser son pouvoir', kind: 'main', wide: true });
    if (v.demand) {
      const c = COUNTRY_BY_ID[v.demand.countryId];
      const mod = v.demand.moduleId && MODULE_BY_ID[v.demand.moduleId];
      html += `<div class="card"><b>Ce VIP veut aller à ${c.emoji} ${c.name}</b><small>Confort minimum : ${v.demand.minComfort} 🛋️${mod ? ` · équipement ${mod.emoji} ${mod.name}` : ''}</small><small>Envoyez un avion vers ${c.name} : le VIP embarque tout seul et paie un gros bonus (pièces, ressources et Miles).</small></div>` +
        button({ act: 'tab', args: ['vols'], label: '✈️ Choisir un avion', kind: 'main', wide: true });
    }
    return html;
  }

  private fusionSheet(first: number | null): string {
    const s = this.state;
    const shops = s.floors.map((f, i) => ({ f, i })).filter(({ f, i }) => f.shop && i !== first);
    const a = first === null ? undefined : SHOP_BY_ID[s.floors[first].shop!.defId];
    const cost = (i: number) => G.fusionCost(RARITY_INFO[a!.rarity].rank, RARITY_INFO[SHOP_BY_ID[s.floors[i].shop!.defId].rarity].rank);
    return sheetHead(`🧪 Fusion ${first === null ? ': 1ᵉʳ magasin' : `: ${a!.emoji} + ?`}`, 'Les deux magasins restent en place. Vous obtenez le plan d’un nouveau magasin à installer dans une salle vide.') +
      (shops.length < (first === null ? 2 : 1) ? '<p class="note">Il faut au moins deux magasins.</p>' : '') +
      `<div class="grid">${shops.map(({ f, i }) => {
        const d = SHOP_BY_ID[f.shop!.defId];
        return first === null
          ? button({ act: 'fusionPick', args: [i], label: `${shopPic(d.id)} ${esc(d.name)}`, sub: `Salle ${i + 1} · ${RARITY_INFO[d.rarity].name}` })
          : button({ act: 'fusion', args: [first, i], label: `${shopPic(d.id)} ${esc(d.name)}`, sub: `${fmt(cost(i))} 🪙 · ${dur(G.fusionDuration(RARITY_INFO[a!.rarity].rank, RARITY_INFO[d.rarity].rank) * 1000)}`, why: lack(s.coins, cost(i), 'pièces 🪙') });
      }).join('')}</div>`;
  }

  // --- Vols ------------------------------------------------------------------

  /** Sub-tabs at the top of a tab: every screen fits without scrolling (lists aside). */
  private subTabs(area: string, items: [id: string, icon: string, label: string, badge?: number][]): string {
    if (!items.some(([id]) => id === this.sub[area])) this.sub[area] = items[0][0];
    const cur = this.sub[area];
    return `<div class="seg subs">${items.map(([id, icon, label, badge]) => {
      const targets = Object.keys(TARGET_SUB).filter((k) => TARGET_SUB[k] === `${area}:${id}`).join(' ');
      return `<button class="${id === cur ? 'on' : ''}" data-act="sub" data-args='["${area}","${id}"]'${targets ? ` data-for="${targets}"` : ''}><span class="si">${icon}</span><small>${label}</small>${badge ? `<i class="sb">${badge}</i>` : ''}</button>`;
    }).join('')}</div>`;
  }

  private vols(now: number): string {
    const s = this.state;
    const seg = (v: VolsView, label: string) => `<button class="${this.volsView === v ? 'on' : ''}" data-act="vols" data-args='["${v}"]' data-view="${v}">${label}</button>`;
    const research = unlocked(s).has('recherche');
    if (!research && this.volsView === 'recherche') this.volsView = 'avions';
    const pending = s.reports.filter((r) => r.pending);
    const landed = s.planes.filter((p) => p.flight && p.flight.endsAt <= now).length;
    const parts = G.partsReady(s).length;
    let html = `<div class="seg">${seg('avions', `🛩️ Avions ${s.planes.length}`)}${seg('departs', `🛫 Départs${landed ? ` <i class="sb">${landed}</i>` : ''}`)}${seg('pays', '🌍 Pays')}${research ? seg('recherche', `🔬 Recherche${s.researching ? ' ⏳' : ''}`) : ''}<button data-act="hangar" data-args='${parts ? '["pieces"]' : '[]'}'>🏛️ Collection${parts ? ` <i class="sb">${parts}</i>` : ''}</button></div>`;
    if (pending.length) {
      html += pending.map((r) => `<button class="alert" data-act="showReport" data-args='["${r.id}"]'>${EVENT_BY_ID[r.event!.defId].emoji} Incident au retour de ${esc(r.destName)} : touchez pour décider</button>`).join('');
    }
    if (landed >= 2) html += this.collectAllBtn();
    if (this.volsView === 'avions') return html + this.fleet(now);
    if (this.volsView === 'departs') return html + this.departures(now);
    if (this.volsView === 'pays') return html + this.countries(now);
    return html + this.researchView(now);
  }

  /** One plane per page, scrolled vertically with snapping. */
  private fleet(now: number): string {
    const s = this.state;
    const pages = s.planes.map((p, k) => this.planePage(p, k, now));
    pages.push(
      `<section class="page buy"><div class="buy-inner"><div class="big">✈️</div><h2>Collection d’avions</h2><p class="sub">${s.dex.planes.length}/${PLANE_MODELS.length} modèles : achetez, assemblez vos pièces, croisez vos avions.</p>` +
        button({ act: 'hangar', label: 'Ouvrir la collection', kind: 'main', wide: true }) +
        `</div></section>`,
    );
    return `<div class="fleet">${pages.join('')}</div>`;
  }

  private collectAllBtn(): string {
    const n = G.landedPlanes(this.state, this.now).length;
    return button({ act: 'collectAll', label: `📥 Tout récupérer (${n} avions)`, kind: 'main', wide: true, why: this.state.level < G.COLLECT_ALL_LEVEL ? `Se débloque au niveau ${G.COLLECT_ALL_LEVEL}.` : false });
  }

  /** Shop (tap the Miles counter): ad boost, Pass Commandant, Miles packs. Payments are simulated for now. */
  private boutiqueSheet(): string {
    const s = this.state;
    const now = this.now;
    const until = s.boosts.coinsX2Until ?? 0;
    const pass = s.purchases.includes(G.PASS_ID);
    const packs = G.shopPacks(s);
    const price = (p: G.IapPack) => `${p.priceEur.toFixed(2).replace('.', ',')} €`;
    const left = G.adsLeftToday(s, now);
    let html = sheetHead('🛍️ Boutique', `${s.miles} ✈️ Miles · la monnaie rare, pour finir un chrono ou recruter`) +
      `<div class="card hint"><b>🚀 Ventes ×2</b><small>Vos magasins rapportent le double pendant ${G.BOOST_HOURS} h, même hors ligne. Cumulable jusqu’à ${G.BOOST_MAX_HOURS} h.${until > now ? ` Actif encore ${dur(until - now)}.` : ''}</small>` +
      button({ act: 'adBoost', label: `📺 +${G.BOOST_HOURS} h de boost`, sub: pass ? 'Gratuit avec le Pass' : `Regarder une pub · ${Number.isFinite(left) ? `${left} restantes aujourd’hui` : 'illimité'}`, kind: 'ad', wide: true, why: until - now > (G.BOOST_MAX_HOURS - G.BOOST_HOURS) * 3600_000 ? `Boost déjà au maximum (${G.BOOST_MAX_HOURS} h).` : left <= 0 ? 'Plus de pub disponible aujourd’hui.' : false }) + '</div>';
    if (!pass) {
      html += `<div class="card"><b>🎖️ Pass Commandant</b><small>Les récompenses des pubs sans limite par jour, et +${G.PASS_INCOME_PCT * 100} % de revenus des magasins pour toujours, même dans un nouvel aéroport.</small>` +
        button({ act: 'buy', args: [G.PASS_ID], label: 'Devenir Commandant', sub: price(G.IAP_PACKS.find((p) => p.id === G.PASS_ID)!), kind: 'main', wide: true }) + '</div>';
    }
    const starter = packs.find((p) => p.id === 'starter');
    if (starter) html += `<div class="card hint"><b>🎒 ${starter.name}</b><small>Une seule fois : ${starter.miles} ✈️ et ${fmt(starter.coins!)} 🪙.</small>` + button({ act: 'buy', args: ['starter'], label: 'Prendre le pack', sub: price(starter), kind: 'main', wide: true }) + '</div>';
    html += `<h3>✈️ Miles</h3><div class="grid">${packs.filter((p) => !p.once).map((p) => button({ act: 'buy', args: [p.id], label: `${p.miles} ✈️`, sub: `${p.name} · ${price(p)}` })).join('')}</div>`;
    return html + `<p class="sub center">Version de test : aucun paiement n’est demandé, l’offre est donnée tout de suite.</p>`;
  }

  private async buy(packId: string) {
    if (!(await G.purchase(packId))) return this.toast('Achat annulé.');
    const res = G.grantPack(this.state, packId);
    if (!res.ok) return this.toast(res.error, 'err');
    track('purchase', { id: packId, eur: res.value.priceEur });
    if (res.value.miles) this.float(`+${res.value.miles} ✈️`);
    this.toast(packId === G.PASS_ID ? 'Bienvenue, Commandant ! 🎖️' : `${res.value.name} reçu !`, 'ok');
    saveGame(this.state);
    this.render();
  }

  private restockAllSheet(): string {
    const n = G.emptyFloors(this.state).length;
    return sheetHead('📦 Tout réapprovisionner', `${n} rayons vides · même taille de commande pour tous`) +
      RESTOCK_TIERS.map((t, k) =>
        button({ act: 'restockAll', args: [k], label: `${['📦', '📦📦', '🚚'][k]} ${['Petite', 'Moyenne', 'Grosse'][k]} commande`, sub: `Livré en ${dur(t.restockSec * 1000)} · vend pendant ${dur(t.durationSec * 1000)}`, wide: true, kind: k === 2 ? 'main' : undefined }),
      ).join('') +
      `<p class="sub center">Avant de partir longtemps, la grosse commande garde les magasins ouverts.</p>`;
  }

  private departures(now: number): string {
    const s = this.state;
    return `<div class="board"><div class="bhead"><b>🛫 Départs et arrivées</b><span>👥 ${Math.floor(s.lounge.passengers)} en attente <button class="info" data-act="help" data-args='["fleet"]'>ⓘ</button></span></div>${this.boardRows(now, 'planeGo')}</div>` +
      `<p class="note">Touchez un avion pour ouvrir sa fiche.</p>`;
  }

  /** Departure board: every plane at a glance, touch a row to open its card. */
  private boardRows(now: number, act: string): string {
    const s = this.state;
    return s.planes.map((p) => {
      let state: string;
      let route: string;
      if (p.flight) {
        const c = COUNTRY_BY_ID[p.flight.destination.countryId];
        const back = p.flight.endsAt <= now;
        const k = back ? 1 : (now - p.flight.departAt) / (p.flight.endsAt - p.flight.departAt);
        state = back ? '<span class="st ok">Rentré</span>' : `<span class="st fly">${dur(p.flight.endsAt - now)}</span>`;
        route = this.route(k, c.emoji, esc(p.flight.destination.name), back);
      } else if (p.damaged) {
        state = `<span class="st warn">${p.repairEndsAt ? `🔧 ${dur(p.repairEndsAt - now)}` : 'En panne'}</span>`;
        route = '<small>À sa porte</small>';
      } else {
        state = '<span class="st idle">Au sol</span>';
        route = '<small>Prêt à embarquer</small>';
      }
      return `<button class="brow" data-act="${act}" data-args='["${p.uid}"]'><b style="--pc:${p.color}">${esc(p.name)}</b><div class="grow">${route}</div>${state}</button>`;
    }).join('');
  }

  /** Little route line from the airport to a country with the plane on it. */
  private route(k: number, flag: string, dest: string, back = false): string {
    const pct = Math.max(0, Math.min(1, k)) * 100;
    return `<div class="route"><span>🏢</span><div class="track"><i class="${back ? 'back' : ''}" style="left:${pct.toFixed(1)}%">✈️</i></div><span>${flag}</span></div><small class="rdest">${dest}</small>`;
  }

  private planePage(p: PlaneState, k: number, now: number): string {
    const s = this.state;
    const st = G.planeStats(s, p);
    const model = PLANE_BY_ID[p.modelId];
    const flying = !!p.flight;
    const busy = flying ? 'Impossible pendant un vol.' : false;
    const img = planeSnapshot(p.modelId, G.liveryOf(p));

    // Status and main action.
    let status: string;
    let actions = '';
    if (p.flight) {
      const dest = p.flight.destination;
      const c = COUNTRY_BY_ID[dest.countryId];
      if (p.flight.endsAt <= now) {
        status = `<b class="ok">✅ Rentré de ${c.emoji} ${esc(dest.name)}</b><small>${p.flight.passengers} passagers à bord</small>`;
        actions = button({ act: 'collect', args: [p.uid], label: '📥 Récupérer les gains', kind: 'main', wide: true, tuto: 'collect' });
      } else {
        status = `<b>🛫 En vol vers ${c.emoji} ${esc(dest.name)}</b>${this.route((now - p.flight.departAt) / (p.flight.endsAt - p.flight.departAt), c.emoji, `Retour dans ${dur(p.flight.endsAt - now)} · ${p.flight.passengers} passagers`)}`;
        actions = `<div class="btns">${p.flight.tailwindUsed ? '' : button({ act: 'tailwind', args: [p.uid], label: '📺 Vent arrière', sub: 'Pub', kind: 'ad', small: true })}${this.rushBtn({ kind: 'flight', planeUid: p.uid }, now, 'rush-flight')}</div>`;
      }
    } else if (p.damaged) {
      const cost = G.repairCost(model.price);
      status = p.repairEndsAt
        ? `<b>🔧 En réparation</b><small>Prêt dans ${dur(p.repairEndsAt - now)}</small>${timerBar(p.repairEndsAt, G.REPAIR_SECONDS * 1000, now)}`
        : '<b class="warn">⚠️ Endommagé</b><small>Réparez-le avant de le renvoyer.</small>';
      actions = p.repairEndsAt
        ? `<div class="btns">${this.rushBtn({ kind: 'repair', planeUid: p.uid }, now)}</div>`
        : `<div class="btns">${button({ act: 'repair', args: [p.uid, 'coins'], label: '🔧 Réparer', sub: `${fmt(cost)} 🪙 · ${dur(G.REPAIR_SECONDS * 1000)}`, small: true, why: lack(s.coins, cost, 'pièces 🪙') })}${button({ act: 'repair', args: [p.uid, 'ad'], label: '📺 Réparer', sub: 'Pub', kind: 'ad', small: true })}</div>`;
    } else {
      const pax = Math.min(Math.floor(s.lounge.passengers), Math.floor(st.capacity));
      status = `<b class="ok">🅿️ Au sol, prêt à partir</b><small>${pax} passager(s) embarqueront</small>`;
      actions = button({ act: 'pickDest', args: [p.uid], label: '🛫 Envoyer en vol', kind: 'main', wide: true, tuto: 'send', why: pax < 1 ? 'Aucun passager au terminal : attendez qu’il en arrive.' : false });
    }

    // Stats with upgrade pips.
    const stats = STAT_KEYS.map((key, idx) => {
      const lvl = p.upgrades[key];
      const cost = G.planeUpgradeCost(model.price, lvl);
      const value = key === 'comfort' ? dec(st[key]) : st[key].toFixed(0);
      return `<div class="stat" data-key="stat-${p.uid}-${key}"><span class="sicon">${STAT_INFO[key].emoji}</span><div class="grow"><b>${STAT_INFO[key].name}</b> <span class="sval">${value} ${STAT_INFO[key].unit}</span>${pips(lvl, MAX_STAT_LEVEL)}</div>` +
        (lvl < MAX_STAT_LEVEL
          ? button({ act: 'upgradePlane', args: [p.uid, key], label: '⬆️', sub: `${fmt(cost)} 🪙`, small: true, tuto: idx === 0 && k === 0 ? 'upgrade-plane' : undefined, why: lack(s.coins, cost, 'pièces 🪙') })
          : chip('MAX')) + `</div>`;
    }).join('');

    // Crew seats.
    const seats = ROLES.map((role) => {
      const m = s.crew.find((c) => c.uid === p.crew[role]);
      return `<button class="seat${m ? '' : ' empty'}" data-key="seat-${p.uid}" ${busy ? `data-why="${busy}"` : `data-act="seat" data-args='["${p.uid}","${role}"]'`} style="--rc:${m ? RARITY_INFO[m.rarity].color : 'var(--line)'}">` +
        `<span class="savatar">${ROLE_INFO[role].emoji}</span><b>${m ? esc(m.name.split(' ')[0]) : 'Libre'}</b><small>${m ? ROLE_BONUS[role](G.crewPoints(m)) : `${ROLE_INFO[role].name} : ＋`}</small></button>`;
    }).join('');

    // Equipment slots.
    const slots = p.modules.map((id, slot) => {
      const mod = id ? MODULE_BY_ID[id] : undefined;
      return `<button class="seat${mod ? '' : ' empty'}" ${busy ? `data-why="${busy}"` : `data-act="slot" data-args='["${p.uid}",${slot}]'`}><span class="savatar">${mod ? mod.emoji : '🧩'}</span><b>${mod ? esc(mod.name) : 'Vide'}</b><small>${mod ? esc(mod.desc) : 'Installer ＋'}</small></button>`;
    }).join('');

    const crewCount = ROLES.filter((r) => p.crew[r]).length;
    const modCount = p.modules.filter(Boolean).length;
    const upgradable = STAT_KEYS.filter((key) => p.upgrades[key] < MAX_STAT_LEVEL && s.coins >= G.planeUpgradeCost(model.price, p.upgrades[key])).length;
    const tabs = this.subTabs('plane', [
      ['vol', '🛫', 'Vol'],
      ['stats', '📊', 'Améliorer', upgradable],
      ['crew', '👨‍✈️', `Équipage ${crewCount}/${ROLES.length}`],
      ['mods', '🎨', `Équip. ${modCount}/${p.modules.length}`],
    ]);
    const sub = this.sub.plane;
    const body =
      sub === 'stats' ? `<div class="card">${stats}</div>`
      : sub === 'crew' ? `<div class="card"><p class="sub">Un pilote, un hôte et un mécano par avion. Touchez un siège pour choisir qui s’y assoit. <button class="info" data-act="help" data-args='["crew"]'>ⓘ</button></p><div class="seats">${seats}</div></div>`
      : sub === 'mods' ? `<div class="card"><p class="sub">Les équipements se débloquent par la recherche. <button class="info" data-act="help" data-args='["modules"]'>ⓘ</button></p><div class="seats">${slots}</div></div>${this.liveries(p)}`
      : `<div class="card status">${status}${actions}</div>${this.planeConditions(p, now)}${flying ? '' : button({ act: 'storePlane', args: [p.uid], label: '🏛️ Exposer au musée', sub: 'Libère sa porte et son équipage', kind: 'ghost', wide: true, why: s.planes.length < 2 ? 'Gardez au moins un avion en service.' : false })}`;
    return (
      `<section class="page" data-plane="${p.uid}">` +
      `<div class="plane-hero" style="--pc:${p.color}">${img ? `<img src="${img}" alt="">` : '<span class="bigplane">✈</span>'}` +
      `<div class="hero-top"><span class="pos">${k + 1}/${s.planes.length}</span><span class="model">${esc(model.name)} ${rarityTag(model.rarity)}</span></div>` +
      `<button class="pname" data-act="renamePlane" data-args='["${p.uid}"]'>${esc(p.name)} ✏️</button></div>` +
      tabs + body +
      `</section>`
    );
  }

  /** Country colors a plane can wear. */
  private liveries(p: PlaneState): string {
    const s = this.state;
    const cur = G.liveryOf(p);
    const all: G.Element[] = ['neutre', ...COUNTRIES.map((c) => c.id)];
    return `<div class="card"><b>🎨 Livrée</b><p class="sub">Les couleurs d’un pays se débloquent quand vous le découvrez.</p><div class="swatches">${all.map((e) => {
      const known = e === 'neutre' || s.discovered.includes(e);
      const color = e === 'neutre' ? '#4a7bd1' : COUNTRY_BY_ID[e].color;
      return `<button class="${e === cur ? 'on' : ''}" style="--sw:${color}" ${known ? `data-act="livery" data-args='["${p.uid}","${e}"]'` : 'data-why="Découvrez d’abord ce pays."'}><i>${known ? elementEmoji(e) : '🔒'}</i><small>${elementName(e)}</small></button>`;
    }).join('')}</div></div>`;
  }

  private hangar(): string {
    return hangarSheet(this.state, (this.sub.hangar as HangarTab) ?? 'concession', this.subTabs('hangar', HANGAR_TABS), this.now);
  }

  /** A plane joins the collection: its portrait and where it went. */
  private newPlaneSheet(uid: string) {
    this.burst();
    sound('coin');
    this.sheet = () => {
      const s = this.state;
      const p = G.ownedPlanes(s).find((x) => x.uid === uid);
      if (!p) return sheetHead('Avion') + button({ act: 'close', label: 'Fermer', wide: true });
      const m = PLANE_BY_ID[p.modelId];
      const active = s.planes.includes(p);
      const img = planeSnapshot(m.id, G.liveryOf(p));
      return sheetHead('🎉 Nouvel avion !', active ? 'Il s’installe à une porte libre.' : 'Toutes les portes sont prises : il est exposé au musée.') +
        `<div class="plane-hero" style="--pc:${p.color}">${img ? `<img src="${img}" alt="">` : ''}</div><p class="center"><b>${esc(m.name)}</b> ${rarityTag(m.rarity)}</p><div class="chips mid">${planeTraits(m)}</div>` +
        (m.runway > G.runwayLength(s) ? '<p class="note warn">Votre piste est trop courte pour lui : touchez-la dans l’onglet Aéroport pour la rallonger.</p>' : '') +
        (active ? button({ act: 'planeGo', args: [uid], label: 'Voir sa fiche', kind: 'main', wide: true }) : button({ act: 'hangar', args: ['musee'], label: '🏛️ Voir le musée', kind: 'main', wide: true })) +
        button({ act: 'close', label: 'Super !', kind: 'ghost', wide: true });
    };
  }

  private seatSheet(planeUid: string, role: CrewRole): string {
    const s = this.state;
    const plane = s.planes.find((p) => p.uid === planeUid);
    if (!plane) return sheetHead('Avion') + button({ act: 'close', label: 'Fermer', wide: true });
    const current = s.crew.find((c) => c.uid === plane.crew[role]);
    const options = s.crew.filter((c) => c.role === role && c.uid !== current?.uid).sort((a, b) => G.crewPoints(b) - G.crewPoints(a));
    let html = sheetHead(`${ROLE_INFO[role].emoji} ${ROLE_INFO[role].name} de ${esc(plane.name)}`, `Ce siège donne un bonus de ${ROLE_INFO[role].desc.toLowerCase()}.`);
    if (current) html += `<div class="card">${this.crewLine(current)}${button({ act: 'unassign', args: [current.uid], label: 'Retirer du siège', kind: 'ghost', small: true })}</div>`;
    html += `<h3>${current ? 'Remplacer par' : 'Choisir un équipier'}</h3>`;
    html += options.length
      ? options.map((m) => `<div class="card pick">${this.crewLine(m)}${button({ act: 'seatAssign', args: [m.uid, planeUid], label: 'Choisir', small: true, kind: 'main' })}</div>`).join('')
      : `<p class="note">Aucun ${ROLE_INFO[role].name.toLowerCase()} disponible.</p>` + button({ act: 'tab', args: ['equipe'], label: '👨‍✈️ Recruter dans Équipe', wide: true });
    return html;
  }

  private moduleSheet(planeUid: string, slot: number): string {
    const s = this.state;
    const plane = s.planes.find((p) => p.uid === planeUid);
    if (!plane) return sheetHead('Avion') + button({ act: 'close', label: 'Fermer', wide: true });
    const owned = G.researchedModules(s);
    const current = plane.modules[slot];
    let html = sheetHead(`🧩 Emplacement ${slot + 1} de ${esc(plane.name)}`, 'Les équipements se débloquent par la recherche des pays.');
    if (current) html += button({ act: 'setModule', args: [planeUid, slot, null], label: `Retirer ${MODULE_BY_ID[current].emoji} ${esc(MODULE_BY_ID[current].name)}`, kind: 'ghost', wide: true });
    html += MODULES.map((m) => {
      const elsewhere = plane.modules.some((x, i) => x === m.id && i !== slot);
      const c = COUNTRY_BY_ID[m.countryId];
      return `<div class="card pick"><div class="grow"><b>${m.emoji} ${esc(m.name)}</b><small>${esc(m.desc)}</small></div>` +
        (current === m.id
          ? chip('Installé', 'ok')
          : button({ act: 'setModule', args: [planeUid, slot, m.id], label: 'Installer', small: true, kind: 'main', why: !owned.has(m.id) ? `À rechercher à ${c.emoji} ${c.name}` : elsewhere ? 'Déjà installé sur un autre emplacement.' : false })) +
        '</div>';
    }).join('');
    return html;
  }

  /** Why a VIP would be disappointed by this plane, or '' if it would be happy. */
  private vipMiss(p: PlaneState, v: GameState['vips'][number]): string {
    const st = G.planeStats(this.state, p);
    if (!v.demand) return '';
    if (st.comfort < v.demand.minComfort) return `confort ${dec(st.comfort)}/${v.demand.minComfort} 🛋️ insuffisant`;
    if (v.demand.moduleId && !p.modules.includes(v.demand.moduleId)) return `il manque l’équipement ${MODULE_BY_ID[v.demand.moduleId]?.emoji ?? ''} ${MODULE_BY_ID[v.demand.moduleId]?.name ?? ''}`;
    return '';
  }

  /** What a plane needs before taking off, and the risks on the way. */
  private planeConditions(p: PlaneState, now: number): string {
    const s = this.state;
    const st = G.planeStats(s, p);
    const model = PLANE_BY_ID[p.modelId];
    const rows: string[] = [];
    const avoid = Math.min(100, Math.round(st.reliability * G.AVOID_PER_RELIABILITY * 100));
    if (p.flight) {
      const d = p.flight.destination;
      rows.push(cond('info', weatherText(d.modifier)));
      rows.push(cond('info', `Fiabilité ${Math.round(st.reliability)} : ${avoid} % de chances d’éviter un incident`));
    } else {
      const pax = Math.min(Math.floor(s.lounge.passengers), Math.floor(st.capacity));
      rows.push(cond(pax >= 1, pax >= 1 ? `${pax}/${Math.floor(st.capacity)} passagers prêts à embarquer` : 'Aucun passager au terminal : attendez qu’il en arrive'));
      if (p.damaged) rows.push(cond(false, 'Endommagé : réparez-le avant de décoller'));
      const ring = G.unlockedRing(s);
      const dests = COUNTRIES.filter((c) => c.ring <= ring).flatMap((c) => G.destinationsFor(s.seed, c.id, now));
      const reach = dests.filter((d) => d.distance <= st.range).length;
      if (model.runway > G.runwayLength(s)) rows.push(cond(false, `Piste de ${model.runway} cases requise : la vôtre en fait ${G.runwayLength(s)}. Touchez-la pour la rallonger.`));
      for (const e of model.elements) rows.push(cond('info', `${COUNTRY_BY_ID[e].emoji} Chez lui à ${COUNTRY_BY_ID[e].name} : +25 % de billets et de ressources`));
      rows.push(cond(reach === dests.length ? true : reach ? 'warn' : false, `Autonomie ${Math.floor(st.range)} km : ${reach}/${dests.length} destinations à portée${reach < dests.length ? ' (améliorez l’autonomie pour les autres)' : ''}`));
      rows.push(cond('info', `Fiabilité ${Math.round(st.reliability)} : ${avoid} % de chances d’éviter un incident`));
      for (const v of s.vips.filter((x) => x.demand)) {
        const miss = this.vipMiss(p, v);
        const c = COUNTRY_BY_ID[v.demand!.countryId];
        rows.push(cond(!miss, `${vipPic(v.defId)} ${esc(VIP_BY_ID[v.defId].name)} → ${c.emoji} ${c.name} : ${miss || 'cet avion lui convient'}`));
      }
    }
    return `<div class="card conds"><b>📋 Conditions de vol</b>${rows.join('')}</div>`;
  }

  private destSheet(planeUid: string): string {
    const s = this.state;
    const now = this.now;
    const plane = s.planes.find((p) => p.uid === planeUid);
    if (!plane) return sheetHead('Avion') + button({ act: 'close', label: 'Fermer', wide: true });
    const st = G.planeStats(s, plane);
    const ring = G.unlockedRing(s);
    const pax = Math.min(Math.floor(s.lounge.passengers), Math.floor(st.capacity));
    const featured = G.featuredCountry(now);
    const groups = COUNTRIES.filter((c) => c.ring <= ring).map((c) => {
      const home = 1 + G.homeBonus(plane, c.id);
      const mult = (c.id === featured ? 1.5 : 1) * home * (1 + st.ticketPct);
      const vips = s.vips.filter((v) => v.demand?.countryId === c.id);
      const rows = G.destinationsFor(s.seed, c.id, now).map((d: Destination) => {
        const can = G.canFly(s, plane, d);
        const mod = G.MODIFIER_INFO[d.modifier];
        const coins = G.ticketIncome(d.distance, pax, st.comfort) * mod.coins * mult;
        const res = G.resourceIncome(pax, c.ring) * mod.resource * home;
        const why = can.ok ? (pax < 1 ? 'Aucun passager au terminal.' : false) : can.error === 'Autonomie insuffisante.' ? `Autonomie insuffisante : ${d.distance} km demandés, l’avion fait ${Math.floor(st.range)} km.` : can.error;
        const durSec = G.flightDuration(d.distance, st.speed);
        const ev = d.modifier === 'mystere' ? 100 : Math.round(G.eventChance(durSec) * 100);
        const conds = [
          cond(d.distance <= st.range, d.distance <= st.range ? `${d.distance}/${Math.floor(st.range)} km` : `il manque ${Math.ceil(d.distance - st.range)} km d’autonomie`),
          cond(d.modifier === 'tempete' ? 'warn' : 'info', weatherText(d.modifier)),
          cond('info', `événement en vol ${ev} %`),
          ...vips.map((v) => {
            const miss = this.vipMiss(plane, v);
            return cond(!miss, `${vipPic(v.defId)} ${miss || 'VIP ravi'}`);
          }),
        ].join('');
        return `<div class="dest"><div class="grow"><b>${esc(d.name)}</b><div class="chips">${chip(`⏱ ${dur(durSec * 1000)}`)}${d.modifier !== 'calme' ? chip(mod.name, d.modifier) : ''}</div><div class="conds">${conds}</div>` +
          `<small>≈ +${fmt(coins)} 🪙 · +${fmt(res)} ${c.resource.emoji}</small></div>${button({ act: 'send', args: [planeUid, d], label: '🛫', sub: 'Décoller', kind: 'main', small: true, why })}</div>`;
      });
      const vipNote = vips.length ? `<small class="vipnote">${vips.map((v) => vipPic(v.defId)).join('')} ${vips.length} VIP embarquera s’il part vers ${c.name}</small>` : '';
      return `<div class="country"><div class="chead"><b>${c.emoji} ${c.name}</b>${c.id === featured ? chip('À la une ×1,5', 'gold') : ''}${home > 1 ? chip('🏠 +25 %', 'ok') : ''}<small>${c.resource.emoji} ${c.resource.name}</small></div>${vipNote}${rows.join('')}</div>`;
    });
    return sheetHead(`🛫 Où envoyer ${esc(plane.name)} ?`, `${pax} passagers à bord · autonomie ${Math.floor(st.range)} km · confort ${dec(st.comfort)}`) + groups.join('') +
      `<p class="sub">Nouvelles destinations dans ${dur(G.msUntilNewDestinations(now))}. Les gains affichés sont estimés.</p>`;
  }

  private reportSheet(id: string): string {
    const r = this.state.reports.find((x) => x.id === id);
    if (!r) return button({ act: 'close', label: 'OK', wide: true });
    const c = COUNTRY_BY_ID[r.countryId];
    const ev = r.event && EVENT_BY_ID[r.event.defId];
    let html = sheetHead(`${c.emoji} Retour de ${esc(r.destName)}`, `${r.passengers} passagers transportés`);
    if (ev) {
      html += `<div class="card event"><b>${ev.emoji} ${esc(ev.title)}</b><small>${esc(ev.text)}</small></div>`;
      if (r.pending) {
        const plane = this.state.planes.find((p) => p.uid === r.planeUid);
        return html + '<h3>Que faites-vous ?</h3><div class="col">' +
          ev.options!.map((o, k) => {
            const pct = Math.round(100 * G.optionChance(this.state, plane, r.countryId, o.chance));
            return button({ act: 'choose', args: [r.id, k], label: esc(o.label), sub: `${pct} % de réussite`, kind: pct >= 60 ? 'ok' : pct >= 35 ? undefined : 'danger', wide: true });
          }).join('') + '</div>';
      }
      if (r.event!.avoided) html += '<p class="note ok">Votre équipage a évité le problème.</p>';
      else if (r.event!.outcome) html += `<p class="note">${esc(r.event!.outcome.text)}</p>`;
    }
    html += `<div class="rewards"><span>🪙<b>+${fmt(r.coins + r.vipCoins)}</b></span><span>${c.resource.emoji}<b>+${fmt(r.resource + r.vipResource)}</b></span><span>⭐<b>+${r.xp} XP</b></span>${r.vipMiles ? `<span>✈️<b>+${r.vipMiles}</b></span>` : ''}</div>`;
    if (r.parts) html += `<p class="note ok">🔩 +${r.parts.n} pièce(s) de ${esc(PLANE_BY_ID[r.parts.modelId].name)} : ${this.state.parts[r.parts.modelId] ?? 0}/${G.partsFor(this.state, r.parts.modelId)}</p>`;
    for (const v of r.vips) html += `<p class="note ${v.satisfied ? 'ok' : 'warn'}">${vipPic(v.defId)} ${esc(VIP_BY_ID[v.defId].name)} : ${v.satisfied ? 'ravi !' : esc(v.reason ?? 'déçu')}</p>`;
    return html + (r.doubled ? '' : button({ act: 'doubleReport', args: [r.id], label: '📺 Doubler la récolte', sub: 'Pub', kind: 'ad', wide: true })) + button({ act: 'close', label: 'Super !', kind: 'main', wide: true });
  }

  private countries(now: number): string {
    const s = this.state;
    const ring = G.unlockedRing(s);
    const featured = G.featuredCountry(now);
    let html = section('🌍 Pays', 'countries') +
      `<div class="card hint"><b>⭐ À la une : ${COUNTRY_BY_ID[featured].emoji} ${COUNTRY_BY_ID[featured].name}</b><small>Gains ×1,5 cette semaine · nouvelles destinations dans ${dur(G.msUntilNewDestinations(now))}</small></div>`;
    for (const c of COUNTRIES) {
      const open = c.ring <= ring;
      const done = TECHS.filter((t) => t.countryId === c.id && s.research.includes(t.id)).length;
      html += open
        ? `<div class="card country-card"><span class="ticon">${c.emoji}</span><div class="grow"><b>${c.name}</b><small>${c.resource.emoji} ${fmt(s.resources[c.id])} ${c.resource.name}</small><small>${s.discovered.includes(c.id) ? `🔬 Recherches ${done}/4` : '✈️ Pas encore visité : envoyez-y un avion'}</small></div></div>`
        : `<div class="card country-card off"><span class="ticon">${c.emoji}</span><div class="grow"><b>${c.name}</b><small>🔒 Niveau ${RING_LEVELS[c.ring]} requis</small></div></div>`;
    }
    return html;
  }

  private researchView(now: number): string {
    const s = this.state;
    let html = section('🔬 Recherche', 'research');
    if (s.researching) {
      const t = TECHS.find((x) => x.id === s.researching!.techId)!;
      const c = COUNTRY_BY_ID[t.countryId];
      html += `<div class="card hint"><b>${t.emoji} ${esc(t.name)} en cours</b><small>${techEffect(t)}</small>${timerBar(s.researching.endsAt, G.researchDuration(c.ring, t.k) * 1000, now)}<div class="line"><small>Fin dans ${dur(s.researching.endsAt - now)}</small>${this.rushBtn({ kind: 'research' }, now, 'rush-research')}</div></div>`;
    }
    const available = TECHS.filter(
      (t) => s.discovered.includes(t.countryId) && !s.research.includes(t.id) && TECHS.every((p) => p.countryId !== t.countryId || p.k !== t.k - 1 || s.research.includes(p.id)),
    );
    if (!available.length && !s.researching) html += '<p class="note">Envoyez un avion dans un pays pour débloquer ses recherches.</p>';
    for (const t of available) {
      const c = COUNTRY_BY_ID[t.countryId];
      const cost = G.researchCost(c.ring, t.k);
      const why = s.researching ? 'Une recherche est déjà en cours.' : lack(s.coins, cost.coins, 'pièces 🪙') || lack(s.resources[t.countryId], cost.resource, `${c.resource.name} ${c.resource.emoji}`);
      html += `<div class="card"><div class="line"><div class="grow"><b>${c.emoji} ${t.emoji} ${esc(t.name)}</b><small>${techEffect(t)}</small><small>${fmt(cost.coins)} 🪙 + ${fmt(cost.resource)} ${c.resource.emoji} (vous avez ${fmt(s.resources[t.countryId])}) · ${dur(G.researchDuration(c.ring, t.k) * 1000)}</small></div>` +
        button({ act: 'research', args: [t.id], label: 'Lancer', kind: 'main', small: true, tuto: 'research', why }) + '</div></div>';
    }
    const done = TECHS.filter((t) => s.research.includes(t.id));
    if (done.length) html += section(`✅ Terminées (${done.length})`) + done.map((t) => `<div class="card mini"><b>${COUNTRY_BY_ID[t.countryId].emoji} ${t.emoji} ${esc(t.name)}</b><small>${techEffect(t)}</small></div>`).join('');
    return html;
  }

  // --- Équipe ----------------------------------------------------------------

  private crewLine(m: CrewMember): string {
    const plane = this.state.planes.find((p) => p.uid === m.planeUid);
    const r = RARITY_INFO[m.rarity];
    return `<div class="crew" style="--rc:${r.color}"><span class="savatar">${ROLE_INFO[m.role].emoji}</span><div class="grow"><b>${esc(m.name)}</b>` +
      `<small><span class="rar" style="--rc:${r.color}">${r.name}</span> · ${ROLE_INFO[m.role].name} niv. ${m.level}${m.element !== 'neutre' ? ` · ${COUNTRY_BY_ID[m.element].emoji}` : ''} · ${ROLE_BONUS[m.role](G.crewPoints(m))}</small>` +
      `${m.traits.length ? `<small>${m.traits.map((t) => TRAIT_BY_ID[t]?.name).filter(Boolean).join(', ')}</small>` : ''}<small>${plane ? `✈ ${esc(plane.name)}` : '💤 Pas d’avion'}</small></div></div>`;
  }

  private traitsHtml(m: CrewMember): string {
    return m.traits.length ? `<div class="col">${m.traits.map((t) => TRAIT_BY_ID[t]).filter(Boolean).map((t) => `<div class="note">✨ <b>${t.name}</b> : ${t.desc}</div>`).join('')}</div>` : '';
  }

  private equipe(now: number): string {
    const s = this.state;
    const freeAt = s.cooldowns.free_recruit ?? 0;
    const full = s.crew.length >= G.MAX_CREW ? `Équipe complète (${G.MAX_CREW} max).` : false;
    const cost = G.recruitCost(s.level);
    const idle = s.crew.filter((m) => !m.planeUid).length;
    let html = this.subTabs('equipe', [
      ['recruter', '🎲', `Recruter ${s.crew.length}/${G.MAX_CREW}`, freeAt <= now && !full ? 1 : 0],
      ['liste', '👥', 'Mon équipe', idle && s.planes.length ? idle : 0],
    ]);
    if (this.sub.equipe === 'liste') return html + this.crewList();
    html += section(`🧑‍✈️ Recrutement · ${s.crew.length}/${G.MAX_CREW}`, 'recruit') +
      `<div class="roles">${ROLES.map((r) => `<div><span>${ROLE_INFO[r].emoji}</span><b>${ROLE_INFO[r].name}</b><small>${ROLE_INFO[r].desc}</small></div>`).join('')}</div>` +
      `<div class="col">` +
      button({ act: 'recruit', args: ['coins'], label: '🎲 Recrue standard', sub: `${fmt(cost)} 🪙 · surtout Commun et Rare`, wide: true, tuto: freeAt > now ? 'recruit' : undefined, why: full || lack(s.coins, cost, 'pièces 🪙') }) +
      button({ act: 'recruit', args: ['miles'], label: '💎 Recrue premium', sub: `${PREMIUM_RECRUIT_MILES} ✈️ · Rare minimum`, kind: 'rush', wide: true, why: full || lack(s.miles, PREMIUM_RECRUIT_MILES, 'Miles ✈️') }) +
      button({ act: 'recruit', args: ['ad'], label: '📺 Recrue gratuite', sub: freeAt > now ? `Disponible dans ${dur(freeAt - now)}` : 'Regarder une pub', kind: 'ad', wide: true, tuto: 'recruit', why: full || (freeAt > now ? `Revenez dans ${dur(freeAt - now)}.` : false) }) +
      `</div>`;
    return html;
  }

  private crewList(): string {
    const s = this.state;
    let html = section(`👥 Mon équipe · ${s.crew.filter((m) => m.planeUid).length} à bord`, 'crew');
    if (!s.crew.length) html += '<p class="note">Personne pour l’instant : recrutez votre premier équipier dans « Recruter ».</p>';
    const sorted = [...s.crew].sort((a, b) => Number(!!a.planeUid) - Number(!!b.planeUid) || RARITY_INFO[b.rarity].rank - RARITY_INFO[a.rarity].rank);
    for (const m of sorted) {
      html += `<div class="card pick">${this.crewLine(m)}` +
        (m.planeUid ? button({ act: 'unassign', args: [m.uid], label: 'Retirer', small: true, kind: 'ghost' }) : button({ act: 'assignPick', args: [m.uid], label: 'Affecter', small: true, kind: 'main', tuto: 'assign' })) + '</div>';
    }
    return html;
  }

  private assignSheet(crewUid: string): string {
    const s = this.state;
    const m = s.crew.find((c) => c.uid === crewUid);
    if (!m) return sheetHead('Équipier') + button({ act: 'close', label: 'Fermer', wide: true });
    return sheetHead(`${ROLE_INFO[m.role].emoji} ${esc(m.name)} : quel avion ?`, `Siège ${ROLE_INFO[m.role].name} · ${ROLE_BONUS[m.role](G.crewPoints(m))}`) +
      s.planes.map((p) => {
        const cur = s.crew.find((c) => c.uid === p.crew[m.role]);
        return `<div class="card pick"><div class="grow"><b>✈ ${esc(p.name)}</b><small>${cur ? `Remplacera ${esc(cur.name)}` : 'Siège libre'}</small></div>` +
          button({ act: 'assign', args: [crewUid, p.uid], label: 'Choisir', small: true, kind: 'main', why: p.flight ? 'Cet avion est en vol.' : false }) + '</div>';
      }).join('');
  }

  // --- Amis ------------------------------------------------------------------

  /**
   * Publishes our profile, opens the gifts waiting on the server and
   * refreshes the friends' profiles. At start, every 5 minutes and on the
   * Amis tab; silent when offline.
   */
  private async syncSocial() {
    const now = Date.now();
    this.socialAt = now;
    try {
      await this.social.publish(G.publicProfile(this.state, now));
      const res = G.openGifts(this.state, await this.social.takeGifts(this.state.social.code), now);
      // Beyond the daily limit, gifts go back to the server for tomorrow.
      for (const g of res.kept) await this.social.deliverGift(g);
      if (res.opened.length) {
        const names = [...new Set(res.opened.map((g) => g.fromName))].join(', ');
        this.toast(`🎁 ${res.opened.length} cadeau(x) de ${names} : +${fmt(res.coins)} 🪙`, 'ok');
      }
      const codes = this.state.social.friends.map((f) => f.code);
      if (codes.length) G.refreshFriends(this.state, await this.social.fetchProfiles(codes));
      saveGame(this.state);
      this.render();
    } catch {
      /* offline: next time */
    }
  }

  private async addFriend(code: string) {
    let profile: PublicProfile | undefined;
    try {
      [profile] = await this.social.fetchProfiles([G.normalizeCode(code)]);
    } catch {
      this.toast('Pas de connexion au serveur social : réessayez plus tard.', 'err');
      return;
    }
    if (!profile) this.toast(SOCIAL_URL ? 'Joueur introuvable : vérifiez le code.' : 'Joueur introuvable : le serveur social n’est pas encore en ligne.', 'err');
    else this.check(G.addFriend(this.state, profile, Date.now()), `${profile.name} ajouté !`);
    saveGame(this.state);
    this.render();
  }

  private amis(now: number): string {
    const s = this.state;
    G.syncWeek(s, now);
    const last = s.social.lastWeek;
    const tabs = this.subTabs('amis', [
      ['amis', '👋', `Amis ${s.social.friends.length}`],
      ['classement', '🏆', 'Classement', last && !last.claimed ? 1 : 0],
      ['profil', '🪪', 'Mon profil'],
    ]);
    const sub = this.sub.amis;
    if (sub === 'profil') return tabs + section('🪪 Mon profil', 'social') +
      `<div class="card profile"><div class="line"><div class="grow"><b>${esc(s.social.name)}</b><small>Votre code ami</small><div class="code">${esc(s.social.code)}</div></div>` +
      `<div class="col">${button({ act: 'copyCode', label: '📋 Copier', small: true })}${button({ act: 'rename', label: '✏️ Nom', small: true, kind: 'ghost' })}</div></div></div>` +
      '<p class="note">Donnez ce code à vos amis : ils pourront vous ajouter, vous envoyer un cadeau par jour et visiter votre aéroport.</p>';
    let html = tabs;
    if (sub === 'classement') {
    html += section('🏆 Classement de la semaine');
    if (last && !last.claimed) html += `<div class="card hint"><div class="line"><div class="grow"><b>Semaine passée : ${last.rank}ᵉ sur ${last.players}</b><small>Votre récompense vous attend</small></div>${button({ act: 'weekly', label: '🏆 Récupérer', kind: 'main', small: true })}</div></div>`;
    html += '<div class="card">' + G.friendsLeaderboard(s, now).map((r, k) =>
      `<div class="rank${r.me ? ' me' : ''}"><span class="rpos">${['🥇', '🥈', '🥉'][k] ?? k + 1}</span><b class="grow">${esc(r.name)}${r.me ? ' (vous)' : ''}</b><span>${fmt(r.score)} 🪙</span></div>`).join('') + '<small>Pièces gagnées depuis lundi.</small></div>';
    return html + `<p class="note">Récompense le lundi selon votre rang : 1ᵉʳ 30 ✈️, 2ᵉ 20 ✈️, 3ᵉ 10 ✈️, les autres 5 ✈️.</p>`;
    }
    html += section(`👋 Amis ${s.social.friends.length}/${G.MAX_FRIENDS}`);
    if (!s.social.friends.length) html += '<p class="note">Échangez vos codes ami pour vous envoyer un cadeau par jour et visiter vos aéroports.' + (SOCIAL_URL ? '' : ' Le serveur social arrive bientôt : pour l’instant aucun code ne peut être trouvé.') + '</p>';
    for (const f of s.social.friends) {
      const giftDone = s.social.gifts.day === G.dayIndex(now) && s.social.gifts.sent.includes(f.code);
      const visitDone = s.social.visits.day === G.dayIndex(now) && s.social.visits.codes.includes(f.code);
      html += `<div class="card"><div class="line"><div class="grow"><b>${esc(f.profile.name)}</b><small>Niv. ${f.profile.level} · ${f.profile.floors.length} magasins</small></div></div><div class="btns">` +
        button({ act: 'gift', args: [f.code], label: '🎁 Cadeau', small: true, kind: 'main', why: giftDone ? 'Déjà envoyé aujourd’hui.' : false }) +
        button({ act: 'visit', args: [f.code], label: '👀 Visiter', small: true, why: visitDone ? 'Déjà visité aujourd’hui.' : false }) +
        button({ act: 'removeFriend', args: [f.code], label: 'Retirer', small: true, kind: 'ghost' }) + '</div></div>';
    }
    return html + button({ act: 'addFriend', label: '➕ Ajouter un ami', wide: true, kind: 'main' });
  }

  // --- Objectifs -------------------------------------------------------------

  private objectifs(now: number): string {
    const s = this.state;
    G.refreshQuests(s, now);
    const open = unlocked(s);
    const mission = G.currentMission(s);
    const daily = G.dailyStatus(s, now);
    const quests = G.questViews(s, now);
    const chestReady = !s.quests.chestClaimed && s.quests.claimed.every(Boolean);
    const season = open.has('saison') ? G.seasonView(s, now) : undefined;
    const achievements = G.achievementViews(s);
    const tabs: [string, string, string, number?][] = [
      ['missions', '📋', 'Missions', (mission?.done ? 1 : 0) + (daily.available ? 1 : 0)],
      ['quetes', '📅', `Quêtes ${quests.filter((q) => q.claimed).length}/${quests.length}`, quests.filter((q) => q.done && !q.claimed).length + (chestReady ? 1 : 0)],
    ];
    if (open.has('saison')) tabs.push(['saison', season ? season.season.def.emoji : '🎉', 'Événement', season?.track.filter((x) => x.reached && !x.claimed).length]);
    tabs.push(['succes', '🏆', 'Succès', achievements.filter((a) => a.done && !a.claimed).length]);
    if (open.has('dex')) tabs.push(['dex', '📖', 'Dex', G.dexClaimable(s)]);
    let html = this.subTabs('objectifs', tabs);
    const sub = this.sub.objectifs;

    if (sub === 'dex') return html + this.dexBody();

    if (sub === 'quetes') {
      html += section('📅 Quêtes du jour', 'quests');
      quests.forEach((q, k) => {
        html += `<div class="card${q.done && !q.claimed ? ' hint' : ''}"><div class="line"><div class="grow"><b>${esc(q.text)}</b>${bar(q.progress / q.goal)}<small>${fmt(q.progress)}/${fmt(q.goal)} · 🎁 ${QUEST_MILES} ✈️ + pièces</small></div>` +
          (q.claimed ? chip('✔ Fait', 'ok') : button({ act: 'quest', args: [k], label: 'Valider', small: true, kind: 'main', why: q.done ? false : 'Quête pas encore terminée.' })) + '</div></div>';
      });
      return html + button({
        act: 'chest',
        label: '🧰 Coffre bonus',
        sub: s.quests.chestClaimed ? 'Déjà ouvert aujourd’hui' : `${QUEST_CHEST_MILES} ✈️ quand les 3 quêtes sont validées`,
        wide: true,
        kind: 'main',
        why: s.quests.chestClaimed ? 'Coffre déjà ouvert aujourd’hui.' : !chestReady ? 'Validez d’abord les 3 quêtes du jour.' : false,
      }) + `<p class="note">Nouvelles quêtes dans ${dur(86400_000 - (now % 86400_000))}.</p>`;
    }

    if (sub === 'saison') {
      if (!season) {
        const next = G.nextSeason(now);
        return html + section('🎉 Événement saisonnier', 'season') + `<p class="note">Prochain : ${next.def.emoji} ${esc(next.def.name)} dans ${dur(next.startsAt - now)}.</p>`;
      }
      const def = season.season.def;
      const country = COUNTRY_BY_ID[def.country];
      html += `<div class="card hint"><b>${def.emoji} ${esc(def.name)} · ${fmt(season.points)} ${def.currency.emoji}</b><small>${esc(def.text)}</small><small>Vols vers ${country.emoji} ${country.name} : points ×2 · fin dans ${dur(season.season.endsAt - now)}</small></div>`;
      season.track.forEach((step, k) => {
        html += `<div class="card mini"><div class="line"><div class="grow"><b>${rewardLabel(step.reward, s.level, SHOP_BY_ID[def.shopId]?.name)}</b>${bar(Math.min(1, season.points / step.points))}<small>${fmt(Math.min(season.points, step.points))}/${fmt(step.points)} ${def.currency.emoji}</small></div>` +
          (step.claimed ? chip('✔', 'ok') : button({ act: 'season', args: [k], label: 'Prendre', small: true, kind: 'main', why: step.reached ? false : 'Palier pas encore atteint.' })) + '</div></div>';
      });
      return html;
    }

    if (sub === 'succes') {
      const views = achievements.filter((x) => !x.claimed).sort((a, b) => Number(b.done) - Number(a.done) || b.progress / b.def.goal - a.progress / a.def.goal);
      html += section(`🏆 Succès · ${achievements.filter((a) => a.claimed).length}/${achievements.length}`, 'achievements');
      for (const a of views) {
        html += `<div class="card mini${a.done ? ' hint' : ''}"><div class="line"><div class="grow"><b>${esc(a.def.text)}</b>${bar(Math.min(1, a.progress / a.def.goal))}<small>${fmt(a.progress)}/${fmt(a.def.goal)} · 🎁 ${a.def.miles} ✈️</small></div>` +
          button({ act: 'achievement', args: [a.def.id], label: 'Valider', small: true, kind: 'main', why: a.done ? false : 'Pas encore atteint.' }) + '</div></div>';
      }
      return html;
    }

    if (mission) {
      html += section(`📋 Mission ${s.missionIndex + 1}`, 'mission') +
        `<div class="card${mission.done ? ' hint' : ''}"><div class="line"><div class="grow"><b>${esc(mission.def.text)}</b>${bar(mission.progress / mission.def.goal)}<small>${mission.progress}/${mission.def.goal} · 🎁 ${mission.def.miles} ✈️${mission.def.coins ? ` + ${mission.def.coins} 🪙` : ''}</small></div>` +
        button({ act: 'mission', label: 'Récupérer', kind: 'main', small: true, tuto: 'mission', why: mission.done ? false : 'Mission pas encore accomplie.' }) + '</div></div>';
    } else html += section('📋 Missions', 'mission') + '<p class="note">Toutes les missions sont terminées. Bravo !</p>';
    html += section('🎁 Cadeau du jour', 'daily') + '<div class="card"><div class="days">' +
      DAILY_REWARDS.map((r, k) => {
        const day = k + 1;
        const state = day < daily.streak || (day === daily.streak && !daily.available) ? 'got' : day === daily.streak ? 'today' : '';
        return `<div class="day ${state}"><small>${currentLang() === 'en' ? 'D' : 'J'}${day}</small><span>${dailyIcon(r)}</span></div>`;
      }).join('') + '</div>' +
      button({ act: 'daily', label: daily.available ? `Récupérer : ${dailyLabel(daily.reward, s.level)}` : 'Déjà récupéré, revenez demain', kind: 'main', wide: true, why: daily.available ? false : 'Revenez demain pour le jour suivant.' }) + '</div>';
    return html;
  }
}

/** Cube art portrait of a shop, VIP or plane, with the emoji as a fallback. */
function pic(url: string | undefined, fallback: string, cls: string): string {
  return url ? `<img class="pic ${cls}" src="${url}" alt="">` : fallback;
}
const shopPic = (id: string, size = '') => pic(shopSnapshot(id), SHOP_BY_ID[id]?.emoji ?? '?', `shop ${size}`);
const vipPic = (id: string, size = '') => pic(vipSnapshot(id), VIP_BY_ID[id]?.emoji ?? '?', `vp ${size}`);
const planePic = (id: string) => pic(planeSnapshot(id, PLANE_BY_ID[id]?.elements[0] ?? 'neutre'), '✈️', 'plane lg');
/** Capucine, the guide (plan de polish IP-24). */
const guidePic = () => pic(guideSnapshot(), '💡', 'guide');

/** One condition line: ✔ met, ✖ missing, ⚠ risky, ⓘ information. */
function cond(state: boolean | 'warn' | 'info', html: string): string {
  const [cls, icon] = state === 'info' ? ['info', 'ⓘ'] : state === 'warn' ? ['warn', '⚠️'] : state ? ['ok', '✔'] : ['ko', '✖'];
  return `<span class="cond ${cls}"><i>${icon}</i>${html}</span>`;
}

function weatherText(m: G.DestinationModifier): string {
  switch (m) {
    case 'festival':
      return 'Festival : +50 % de ressources';
    case 'ruee':
      return 'Ruée : +50 % de billets';
    case 'tempete':
      return 'Tempête : gains ×2, mais deux fois plus d’incidents';
    case 'mystere':
      return 'Mystère : un événement rare garanti';
    default:
      return 'Temps calme, rien à signaler';
  }
}

function fmtPct(p: number): string {
  const v = p * 100;
  return `${v < 10 && v % 1 ? v.toFixed(1).replace('.', ',') : Math.round(v)} %`;
}

function dailyIcon(r: (typeof DAILY_REWARDS)[number]): string {
  return r.kind === 'coins' ? '🪙' : r.kind === 'miles' ? '✈️' : r.premium ? '💎' : '🧑‍✈️';
}

function dailyLabel(r: (typeof DAILY_REWARDS)[number], level: number): string {
  return r.kind === 'coins' ? `${fmt(r.perLevel * level)} 🪙` : r.kind === 'miles' ? `${r.amount} ✈️` : `Recrue${r.premium ? ' premium' : ''}`;
}

function rewardLabel(r: SeasonReward, level: number, shopName = 'Magasin exclusif'): string {
  switch (r.kind) {
    case 'miles':
      return `${r.amount} ✈️`;
    case 'coins':
      return `${fmt(r.perLevel * level)} 🪙`;
    case 'recruit':
      return r.premium ? 'Recrue premium' : 'Recrue';
    case 'shop':
      return `Plan : ${shopName}`;
    case 'trophy':
      return `Trophée + ${r.miles} ✈️`;
  }
}
