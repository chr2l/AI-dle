/**
 * The airport on the ground (GDD §24), the main scene of the game: an iso
 * cube art view of `state.city` behind the whole interface. Drag to pan,
 * pinch or wheel to zoom, tap a building, a plane or the land. Planes stand
 * at their gates, taxi, take off and land with their real flights; walkers
 * stroll along the corridors. The app draws every panel; this file only
 * draws the scene and reports what was touched.
 */
import {
  BoxGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Plane, PlaneGeometry, Raycaster, Vector2, Vector3,
  type BufferGeometry, type Object3D,
} from 'three';
import {
  airsideLinked, canPlace, connected, footprint, gatesInService, PLOT, revision, touching, type CityLayout, type Placed, type Rect,
} from '../core/city';
import { canBuyPlot, ensureCity, roomShop } from '../core/cityGame';
import { liveryOf } from '../core/fleet';
import { PLANE_BY_ID } from '../core/data/planes';
import { featuredCountry } from '../core/destinations';
import type { Element, GameState } from '../core/types';
import { daylight, lighting, Weather, WEATHER } from '../render/daylight';
import {
  buildFenceModel, buildGhostModel, buildPlacedModel, buildSurfaceModel, FLAT, kindHeight, landOf, roomStage, TILE, type RoomLook,
} from '../render/models/city';
import { buildPlaneModel } from '../render/models/plane';
import { buildCarModel, sceneryTheme } from '../render/models/scenery';
import { paletteFor, rng } from '../render/palette';
import { PixelRenderer, voxelMaterial } from '../render/pixelRenderer';
import { meshFromGrid } from '../render/meshes';
import { buildGeometry, VoxelGrid } from '../render/voxel';

/** Animation frame rate cap, to spare mobile batteries (Réglages: 30 or 60). */
let FPS = 30;
export const setSceneFps = (fps: number) => (FPS = fps);

const RIGHT = new Vector3(1, 0, -1).normalize();
/** Moving the target along this vector moves the picture up by √(2/3) voxels per unit. */
const GROUND_UP = new Vector3(-1, 0, -1).normalize();
const UP_SCALE = 1 / Math.sin(Math.atan(1 / Math.SQRT2));
const ZOOM = { min: 1.6, max: 16, close: 9 };

/** Seconds of each part of a flight seen from the airport. */
const MOVE = { taxi: 6, roll: 4, climb: 5 };
const OUT = MOVE.taxi + MOVE.roll + MOVE.climb;

export interface Hit {
  uid?: string;
  plane?: string;
  /** Tile of the ground touched, null outside the land. */
  tile: { x: number; z: number } | null;
}

interface PlaneNode {
  node: Group;
  shadow: Mesh;
  modelKey: string;
}

export interface Route {
  stand: { x: number; z: number };
  /** Way points from the stand to the runway threshold. */
  taxi: { x: number; z: number }[];
  /** Runway ends: takeoffs roll from `a` to `b`, landings from `b` to `a`. */
  a: { x: number; z: number };
  b: { x: number; z: number };
}

interface PlanePose {
  x: number;
  y: number;
  z: number;
  /** Rotation around y (0 = nose toward +x). */
  yaw: number;
  pitch: number;
}

const yawOf = (dx: number, dz: number) => Math.atan2(-dz, dx);

/** Point and heading at share t (0..1) of a polyline. */
function along(path: { x: number; z: number }[], t: number): { x: number; z: number; yaw: number } {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
  let left = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1], path[i]];
    const len = Math.hypot(q.x - p.x, q.z - p.z);
    if (left <= len || i === path.length - 1) {
      const k = len ? Math.min(1, left / len) : 0;
      return { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, yaw: yawOf(q.x - p.x, q.z - p.z) };
    }
    left -= len;
  }
  return { ...path[0], yaw: Math.PI };
}

/** Where a flying plane is, `out` seconds after leaving and `back` seconds before coming home. Null when out of sight. */
export function flightPose(route: Route, out: number, back: number): PlanePose | null {
  const { a, b, taxi } = route;
  const dir = { x: Math.sign(b.x - a.x), z: Math.sign(b.z - a.z) };
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const yaw = yawOf(dir.x, dir.z);
  const at = (d: number, y: number, pitch: number): PlanePose => ({ x: a.x + dir.x * d, y, z: a.z + dir.z * d, yaw, pitch });
  if (out < OUT) {
    if (out < MOVE.taxi) return { ...along(taxi, out / MOVE.taxi), y: 0, pitch: 0 };
    const roll = out - MOVE.taxi;
    if (roll < MOVE.roll) return at(len * 0.75 * (roll / MOVE.roll) ** 2, 0, 0);
    const climb = roll - MOVE.roll;
    return at(len * 0.75 + climb * len * 0.42, climb ** 2 * 3.2, Math.min(0.28, climb * 0.25));
  }
  if (back < OUT) {
    if (back < MOVE.taxi) {
      const p = along(taxi, back / MOVE.taxi);
      return { ...p, yaw: p.yaw + Math.PI, y: 0, pitch: 0 };
    }
    const roll = back - MOVE.taxi;
    const landing = { yaw: yaw + Math.PI };
    if (roll < MOVE.roll) return { ...at(len * 0.75 * (roll / MOVE.roll) ** 2, 0, 0), ...landing };
    const high = roll - MOVE.roll;
    return { ...at(len * 0.75 + high * len * 0.42, high ** 2 * 2.4, Math.min(0.1, high * 0.1)), ...landing };
  }
  return null;
}

const center = (r: Rect) => ({ x: (r.x + r.w / 2) * TILE, z: (r.z + r.d / 2) * TILE });

/** Taxi routes of every stand in service, in gate order. */
export function standRoutes(layout: CityLayout): { stand: Placed; gate: Placed; route: Route | null }[] {
  const air = airsideLinked(layout);
  const open = gatesInService(layout, connected(layout), air);
  const runway = layout.items.find((p) => p.kind === 'piste');
  const ways = layout.items.filter((p) => p.kind === 'voie' && air.has(p.uid));
  const used = new Set<string>();
  const out: { stand: Placed; gate: Placed; route: Route | null }[] = [];
  for (const gate of layout.items) {
    if (!open.has(gate.uid)) continue;
    const stand = layout.items.find((p) => p.kind === 'stand' && air.has(p.uid) && !used.has(p.uid) && touching(footprint(p), footprint(gate)));
    if (!stand) continue;
    used.add(stand.uid);
    out.push({ stand, gate, route: runway ? routeFrom(footprint(stand), footprint(runway), ways) : null });
  }
  return out;
}

function routeFrom(stand: Rect, runway: Rect, ways: Placed[]): Route | null {
  const long = runway.d >= runway.w;
  const mid = center(runway);
  const [a, b] = long
    ? [{ x: mid.x, z: runway.z * TILE + 6 }, { x: mid.x, z: (runway.z + runway.d) * TILE - 6 }]
    : [{ x: runway.x * TILE + 6, z: mid.z }, { x: (runway.x + runway.w) * TILE - 6, z: mid.z }];
  // Shortest way over the taxiways to the tile beside the runway nearest its threshold.
  const parent = new Map<Placed, Placed | null>();
  const queue = ways.filter((w) => touching(footprint(w), stand));
  for (const w of queue) parent.set(w, null);
  let end: Placed | null = null;
  let best = Infinity;
  for (let i = 0; i < queue.length; i++) {
    const w = queue[i];
    const c = center(footprint(w));
    if (touching(footprint(w), runway)) {
      const d = Math.abs(c.x - a.x) + Math.abs(c.z - a.z);
      if (d < best) [best, end] = [d, w];
    }
    for (const n of ways)
      if (!parent.has(n) && touching(footprint(n), footprint(w))) {
        parent.set(n, w);
        queue.push(n);
      }
  }
  const from = center(stand);
  if (!end) return touching(stand, runway) ? { stand: from, taxi: [from, a], a, b } : null;
  const path: { x: number; z: number }[] = [];
  for (let w: Placed | null | undefined = end; w; w = parent.get(w)) path.unshift(center(footprint(w)));
  return { stand: from, taxi: [from, ...path, a], a, b };
}

/** A small figure, drawn once per color and shared. */
function walkerGeometry(shirt: number, skin: number): BufferGeometry {
  const g = new VoxelGrid(2, 4, 1);
  g.box(0, 0, 0, 1, 0, 0, 0x2b2d42).box(0, 1, 0, 1, 2, 0, shirt).box(0, 3, 0, 1, 3, 0, skin);
  return buildGeometry(g);
}

/** Fixed values in turn, in place of random ones. */
const seeded = (values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

interface Walker {
  node: Mesh;
  from: number;
  to: number;
  t: number;
  speed: number;
}

export class CityView {
  private view: PixelRenderer;
  private world = new Group();
  private surface: Mesh | null = null;
  private fence: Mesh | null = null;
  private items = new Group();
  private overlay = new Group();
  private planes = new Map<string, PlaneNode>();
  private planeLayer = new Group();
  private walkers: Walker[] = [];
  private walkerLayer = new Group();
  private cars: { node: Mesh; speed: number; dir: 1 | -1 }[] = [];
  private paths: { tiles: { x: number; z: number }[]; next: number[][] } = { tiles: [], next: [] };
  private outside = new MeshBasicMaterial({ color: 0x7fb35f });
  private sand = new MeshBasicMaterial({ color: 0xf0dda0 });
  private road = new MeshBasicMaterial({ color: 0x4a4d58 });
  private baseColors = [new Color(0x7fb35f), new Color(0x4a4d58), new Color(0xf0dda0)];
  private weather = new Weather();
  private tint = new Color(1, 1, 1);
  private sky = new Color();
  private lightAt = 0;
  private country = '';
  private geometries = new Map<string, BufferGeometry>();
  private nodes = new Map<string, { mesh: Mesh; key: string }>();
  private drops: { mesh: Mesh; start: number; uid: string }[] = [];
  private routes: ReturnType<typeof standRoutes> = [];
  private state: GameState | null = null;
  private layout: CityLayout | null = null;
  private rev = -1;
  private walkRev = -1;
  private zoom = 0;
  private goal: { x: number; z: number; zoom: number } | null = null;
  private lastFrame = 0;
  private shakeUntil = 0;
  private drawMs = 0;
  private frames = 0;
  private framesSince = performance.now();
  private pointers = new Map<number, { x: number; y: number }>();
  private drag = { moved: 0, pinch: 0, ghost: false };

  /** CSS pixels covered by the HUD and the panel: the airport is framed between them. */
  inset = { top: 0, bottom: 0, right: 0 };
  /** A sheet or another tab covers the scene: a few frames per second are enough. */
  paused = false;
  /** Something was tapped. */
  onTap?: (hit: Hit) => void;
  /** The ghost is dragged, or the land was tapped while placing (`tap`). */
  onAim?: (tile: { x: number; z: number }, tap: boolean) => void;
  /** After each drawn frame: time to move the HTML markers. */
  onFrame?: () => void;
  /** A new building just landed. */
  onDrop?: (uid: string) => void;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.view = new PixelRenderer(canvas, { style: 'cube' });
    this.world.add(this.items, this.planeLayer, this.walkerLayer, this.overlay);
    this.view.scene.add(this.world, this.weather.points);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.pointers.delete(e.pointerId));
    canvas.addEventListener('wheel', (e) => this.zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12), { passive: true });
    new ResizeObserver(() => this.resize()).observe(canvas);
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      if (!this.canvas.clientWidth || !this.layout || now - this.lastFrame < 1000 / (this.paused ? 4 : FPS)) return;
      const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.animate(now, dt);
      const t0 = performance.now();
      this.draw();
      this.adapt(performance.now() - t0);
      this.onFrame?.();
    };
    requestAnimationFrame(loop);
  }

  // --- Gestures -----------------------------------------------------------------

  private down(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const tile = this.ghostRect ? this.tileAt(e.clientX, e.clientY) : null;
    const g = this.ghostRect;
    this.drag = {
      moved: 0,
      pinch: this.pinchDistance(),
      ghost: !!(tile && g && tile.x >= g.x - 1 && tile.x <= g.x + g.w && tile.z >= g.z - 1 && tile.z <= g.z + g.d),
    };
  }

  private pinchDistance() {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private move(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const d = this.pinchDistance();
      if (this.drag.pinch > 0 && d > 0) this.zoomBy(d / this.drag.pinch);
      this.drag.pinch = d;
      this.drag.moved = 99;
      return;
    }
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.drag.moved += Math.abs(dx) + Math.abs(dy);
    if (this.drag.moved < 8) return;
    if (this.drag.ghost) {
      const tile = this.tileAt(e.clientX, e.clientY);
      if (tile) this.onAim?.(tile, false);
      return;
    }
    this.goal = null;
    this.view.target.addScaledVector(RIGHT, -dx / this.zoom).addScaledVector(GROUND_UP, (dy / this.zoom) * UP_SCALE);
    this.clamp();
  }

  private up(e: PointerEvent) {
    const known = this.pointers.delete(e.pointerId);
    if (!known || this.drag.moved >= 8 || this.pointers.size > 0) return;
    const tile = this.tileAt(e.clientX, e.clientY);
    if (this.ghostRect || this.brush) {
      if (tile) this.onAim?.(tile, true);
      return;
    }
    this.onTap?.({ ...this.pick(e.clientX, e.clientY), tile });
  }

  private clamp() {
    if (!this.layout) return;
    const t = this.view.target;
    t.x = Math.max(0, Math.min(this.layout.width * TILE, t.x));
    t.z = Math.max(0, Math.min(this.layout.depth * TILE, t.z));
    t.y = 0;
  }

  zoomBy(f: number) {
    this.goal = null;
    this.zoom = Math.max(ZOOM.min, Math.min(ZOOM.max, this.zoom * f));
  }

  private ray(clientX: number, clientY: number): Raycaster {
    const r = this.canvas.getBoundingClientRect();
    const ray = new Raycaster();
    this.view.camera.updateMatrixWorld();
    ray.setFromCamera(new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.view.camera);
    return ray;
  }

  /** Tile under a screen point (on the ground), or null outside the land. */
  tileAt(clientX: number, clientY: number): { x: number; z: number } | null {
    const hit = this.ray(clientX, clientY).ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -1), new Vector3());
    if (!hit || !this.layout) return null;
    const x = Math.floor(hit.x / TILE);
    const z = Math.floor(hit.z / TILE);
    return x >= 0 && z >= 0 && x < this.layout.width && z < this.layout.depth ? { x, z } : null;
  }

  private pick(clientX: number, clientY: number): { uid?: string; plane?: string } {
    const hit = this.ray(clientX, clientY).intersectObjects([this.items, this.planeLayer], true)[0];
    for (let o: Object3D | null = hit?.object ?? null; o; o = o.parent) {
      if (o.userData.uid) return { uid: o.userData.uid };
      if (o.userData.plane) return { plane: o.userData.plane };
    }
    return {};
  }

  // --- Camera -------------------------------------------------------------------

  /** Glides to a building (or a rectangle of tiles), zooming in if the view is far. */
  focusOn(target: string | Rect, close = true) {
    const p = typeof target === 'string' ? this.layout?.items.find((o) => o.uid === target) : undefined;
    const r = typeof target === 'string' ? p && footprint(p) : target;
    if (!r) return;
    this.goal = { ...center(r), zoom: close ? Math.max(this.zoom, ZOOM.close) : this.zoom };
  }

  /** Shows the player's whole land. */
  overview() {
    if (!this.layout) return;
    this.goal = this.wholeLand();
  }

  private wholeLand() {
    const l = this.layout!;
    let r = { x0: 0, z0: 0, x1: l.width, z1: l.depth };
    if (l.plots?.length) {
      const px = l.plots.map((k) => k.split(',').map(Number));
      r = { x0: Math.min(...px.map((p) => p[0])) * PLOT, z0: Math.min(...px.map((p) => p[1])) * PLOT, x1: l.airsideX + 8, z1: (Math.max(...px.map((p) => p[1])) + 1) * PLOT };
    }
    const free = { w: Math.max(200, this.canvas.clientWidth - this.inset.right), h: Math.max(160, this.canvas.clientHeight - this.inset.top - this.inset.bottom) };
    const span = (r.x1 - r.x0 + r.z1 - r.z0) * TILE;
    return {
      x: ((r.x0 + r.x1) / 2) * TILE,
      z: ((r.z0 + r.z1) / 2) * TILE,
      zoom: Math.max(ZOOM.min, Math.min(ZOOM.close, free.w / (span * 0.62), free.h / (span * 0.42 + 14))),
    };
  }

  resize() {
    if (!this.canvas.clientWidth) return;
    this.view.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    if (this.layout) this.draw();
  }

  /** Short camera shake (takeoff, a building landing). */
  shake(ms = 400) {
    this.shakeUntil = performance.now() + ms;
  }

  private draw() {
    if (!this.zoom) {
      const g = this.wholeLand();
      this.view.target.set(g.x, 0, g.z);
      this.zoom = g.zoom;
    }
    if (this.goal) {
      const k = 0.16;
      const t = this.view.target;
      t.x += (this.goal.x - t.x) * k;
      t.z += (this.goal.z - t.z) * k;
      this.zoom += (this.goal.zoom - this.zoom) * k;
      if (Math.abs(this.goal.x - t.x) + Math.abs(this.goal.z - t.z) < 0.2 && Math.abs(this.goal.zoom - this.zoom) < 0.05) this.goal = null;
    }
    const { width, height } = this.view.artSize;
    const halfW = width / this.zoom / 2;
    const halfH = height / this.zoom / 2;
    // Shift the frame so the target sits in the middle of the free band, not of the screen.
    const shift = (this.inset.bottom - this.inset.top) / 2 / this.zoom;
    const side = this.inset.right / 2 / this.zoom;
    Object.assign(this.view.camera, { left: -halfW + side, right: halfW + side, top: halfH - shift, bottom: -halfH - shift });
    this.view.camera.updateProjectionMatrix();
    const shake = this.shakeUntil - performance.now();
    const dx = shake > 0 ? Math.sin(shake / 18) * (shake / 400) * 0.5 : 0;
    this.view.target.x += dx;
    // The night tint applies to this view only: portraits share the material.
    voxelMaterial.color.copy(this.tint);
    this.outside.color.copy(this.baseColors[0]).multiply(this.tint);
    this.road.color.copy(this.baseColors[1]).multiply(this.tint);
    this.sand.color.copy(this.baseColors[2]).multiply(this.tint);
    this.view.render();
    voxelMaterial.color.setRGB(1, 1, 1);
    this.view.target.x -= dx;
  }

  /** On a phone that struggles, render with fewer pixels per CSS pixel. */
  private adapt(ms: number) {
    this.frames++;
    this.drawMs = this.drawMs ? this.drawMs * 0.95 + ms * 0.05 : ms;
    if (this.frames % 60 !== 0) return;
    const ratio = this.view.renderer.getPixelRatio();
    if (this.drawMs > 500 / FPS && ratio > 1) {
      this.view.renderer.setPixelRatio(Math.max(1, ratio - 0.5));
      this.resize();
    }
  }

  /** Frames per second actually drawn since the last call (statistics). */
  fps(): number {
    const now = performance.now();
    const fps = (this.frames * 1000) / Math.max(1, now - this.framesSince);
    this.frames = 0;
    this.framesSince = now;
    return Math.round(fps);
  }

  private project(x: number, y: number, z: number): { x: number; y: number } | null {
    if (!this.canvas.clientWidth) return null;
    const p = new Vector3(x, y, z).project(this.view.camera);
    if (Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return null;
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight };
  }

  /** Screen point (relative to the canvas) above a building or a plane, or null when out of view. */
  point(uid: string): { x: number; y: number } | null {
    const plane = this.planes.get(uid);
    if (plane) return plane.node.visible ? this.project(plane.node.position.x, plane.node.position.y + 9, plane.node.position.z) : null;
    const p = this.layout?.items.find((o) => o.uid === uid);
    if (!p) return null;
    const c = center(footprint(p));
    return this.project(c.x, kindHeight(p), c.z);
  }

  /** PNG of the airport without the interface around it (plan de polish IP-23). */
  snapshot(): string {
    this.draw();
    return this.canvas.toDataURL('image/png');
  }

  // --- Placement ghost --------------------------------------------------------------

  private ghostRect: Rect | null = null;
  /** Taps lay tiles even without a ghost shown (corridors, paint). */
  brush = false;

  /** Shows the building being placed, or a selected one (`outline`), or a plot. */
  setGhost(p: Placed | null, outline = false) {
    this.clearOverlay();
    this.ghostRect = p && !outline ? footprint(p) : null;
    if (!p || !this.layout || !this.state) return;
    const r = footprint(p);
    if (!outline) {
      const model = meshFromGrid(buildPlacedModel(p, roomShop(this.state), { site: p.kind === 'salle' && p.floor === undefined }));
      model.position.set(r.x * TILE, 2, r.z * TILE);
      this.overlay.add(model);
    }
    const ring = meshFromGrid(buildGhostModel(p, outline || canPlace(this.layout, p)));
    ring.position.set(r.x * TILE, FLAT.includes(p.kind) ? 2.05 : 1.05, r.z * TILE);
    this.overlay.add(ring);
  }

  setPlot(plot: { px: number; pz: number } | null) {
    this.clearOverlay();
    this.ghostRect = null;
    if (!plot || !this.layout) return;
    const p: Placed = { uid: 'plot', kind: 'salle', x: plot.px * PLOT, z: plot.pz * PLOT, rot: 0 };
    const ring = meshFromGrid(buildGhostModel(p, canBuyPlot(this.layout, plot.px, plot.pz)));
    ring.scale.set(PLOT / 2, 1, PLOT / 2);
    ring.position.set(p.x * TILE, 1.05, p.z * TILE);
    this.overlay.add(ring);
  }

  private clearOverlay() {
    for (const child of [...this.overlay.children]) {
      (child as Mesh).geometry?.dispose();
      this.overlay.remove(child);
    }
  }

  // --- Scene ------------------------------------------------------------------------

  /** Model cache key and look of a building. */
  private lookOf(p: Placed, state: GameState): { key: string; look: RoomLook } {
    if (p.kind !== 'salle') return { key: `${p.kind}:${p.rot}:${p.kind === 'arbre' || p.kind === 'parterre' || p.kind === 'decor_gourmandie' ? (p.x * 7 + p.z * 3) % 4 : 0}`, look: {} };
    const floor = p.floor === undefined ? undefined : state.floors[p.floor];
    const look: RoomLook = { site: floor?.buildEndsAt !== undefined, level: floor?.shop?.level, wall: floor?.wallColor };
    return { key: `salle:${look.site ? 'site' : (floor?.shop?.defId ?? 'vide')}:${roomStage(look.level)}:${look.wall ?? ''}`, look };
  }

  private geometry(p: Placed, key: string, look: RoomLook, state: GameState): BufferGeometry {
    let g = this.geometries.get(key);
    // The seed of a model comes from its uid: use the key so equal keys look the same.
    if (!g) this.geometries.set(key, (g = buildGeometry(buildPlacedModel({ ...p, uid: key }, roomShop(state), look))));
    return g;
  }

  /** Brings the scene up to date with the game. Cheap when nothing changed. */
  update(state: GameState) {
    const now = Date.now();
    const layout = ensureCity(state);
    const first = this.layout !== layout;
    this.state = state;
    if (first) {
      this.layout = layout;
      this.rev = -1;
      this.zoom = 0;
      this.goal = null;
      this.buildSurroundings(layout);
    }
    const country = featuredCountry(now);
    if (country !== this.country) this.lightAt = 0;
    this.country = country;
    this.updateLight(now);
    if (revision(layout) !== this.rev || first) {
      this.rev = revision(layout);
      this.rebuildLand(layout);
    }
    this.syncItems(state, layout, first);
    this.syncPlanes(state);
  }

  private rebuildLand(layout: CityLayout) {
    for (const old of [this.surface, this.fence]) {
      if (!old) continue;
      old.geometry.dispose();
      this.world.remove(old);
    }
    this.surface = meshFromGrid(buildSurfaceModel(layout));
    this.fence = meshFromGrid(buildFenceModel(layout));
    this.fence.position.set(layout.airsideX * TILE, 1, 0);
    this.world.add(this.surface, this.fence);
    this.routes = standRoutes(layout);
    this.buildPaths(layout);
  }

  private syncItems(state: GameState, layout: CityLayout, first: boolean) {
    const seen = new Set<string>();
    for (const p of layout.items) {
      if (FLAT.includes(p.kind)) continue;
      seen.add(p.uid);
      const { key, look } = this.lookOf(p, state);
      let node = this.nodes.get(p.uid);
      if (!node || node.key !== key) {
        const geometry = this.geometry(p, key, look, state);
        if (!node) {
          const mesh = new Mesh(geometry, voxelMaterial);
          mesh.userData.uid = p.uid;
          this.items.add(mesh);
          this.nodes.set(p.uid, (node = { mesh, key }));
        } else node.mesh.geometry = geometry;
        // New buildings and finished rooms drop into place.
        if (!first && (node.key === key || node.key.startsWith('salle:site') || key.startsWith('salle:site'))) this.drops.push({ mesh: node.mesh, start: performance.now(), uid: p.uid });
        node.key = key;
      }
      const r = footprint(p);
      node.mesh.position.x = r.x * TILE;
      node.mesh.position.z = r.z * TILE;
      if (!this.drops.some((d) => d.mesh === node.mesh)) node.mesh.position.y = 1;
    }
    for (const [uid, node] of this.nodes)
      if (!seen.has(uid)) {
        this.items.remove(node.mesh);
        this.nodes.delete(uid);
      }
  }

  private syncPlanes(state: GameState) {
    const seen = new Set<string>();
    for (const p of state.planes) {
      seen.add(p.uid);
      const modelKey = `${p.modelId}:${liveryOf(p)}`;
      const old = this.planes.get(p.uid);
      if (old?.modelKey === modelKey) continue;
      if (old) this.planeLayer.remove(old.node, old.shadow);
      const model = PLANE_BY_ID[p.modelId];
      const key = `plane:${modelKey}`;
      let g = this.geometries.get(key);
      if (!g) {
        g = buildGeometry(buildPlaneModel(model, liveryOf(p)));
        g.computeBoundingBox();
        // Center the model on its node so it turns around itself.
        const size = g.boundingBox!.getSize(new Vector3());
        g.translate(-g.boundingBox!.min.x - size.x / 2, -g.boundingBox!.min.y, -g.boundingBox!.min.z - size.z / 2);
        this.geometries.set(key, g);
      }
      const span = Math.max(model.shape.length * 2 + 2, model.shape.wingspan * 2 + 1);
      const node = new Group();
      node.userData.plane = p.uid;
      node.add(new Mesh(g, voxelMaterial));
      node.rotation.order = 'YXZ';
      node.scale.setScalar((11 + span * 0.25) / span);
      const shadow = new Mesh(this.shadowGeometry, this.shadowMaterial);
      shadow.scale.setScalar(11 + span * 0.25);
      this.planeLayer.add(node, shadow);
      this.planes.set(p.uid, { node, shadow, modelKey });
    }
    for (const [uid, p] of this.planes)
      if (!seen.has(uid)) {
        this.planeLayer.remove(p.node, p.shadow);
        this.planes.delete(uid);
      }
  }

  private shadowGeometry = new BoxGeometry(0.75, 0.01, 0.3);
  private shadowMaterial = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 });

  /** Corridor tiles linked to the terminal, for the walkers. */
  private buildPaths(layout: CityLayout) {
    if (this.walkRev === this.rev) return;
    this.walkRev = this.rev;
    const linked = connected(layout);
    const tiles = layout.items.filter((p) => p.kind === 'couloir' && linked.has(p.uid)).map((p) => ({ x: p.x, z: p.z }));
    const index = new Map(tiles.map((t, i) => [`${t.x},${t.z}`, i]));
    const next = tiles.map((t) => [[1, 0], [-1, 0], [0, 1], [0, -1]].flatMap(([dx, dz]) => index.get(`${t.x + dx},${t.z + dz}`) ?? []));
    this.paths = { tiles, next };
    for (const w of this.walkers) {
      w.from = Math.floor(Math.random() * Math.max(1, tiles.length));
      w.to = next[w.from]?.[0] ?? w.from;
      w.t = 0;
    }
  }

  private buildSurroundings(layout: CityLayout) {
    const terrain = layout.terrain ?? 'plaine';
    this.baseColors[0].set(landOf(layout).around);
    const old = this.world.getObjectByName('surroundings');
    if (old) this.world.remove(old);
    this.cars = [];
    const group = new Group();
    group.name = 'surroundings';
    const W = layout.width * TILE;
    const D = layout.depth * TILE;
    const ground = new Mesh(new PlaneGeometry(4000, 4000), this.outside);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(W / 2, 0.4, D / 2);
    group.add(ground);
    // Access road in front, with a few cars.
    const road = new Mesh(new PlaneGeometry(4000, 14), this.road);
    road.rotation.x = -Math.PI / 2;
    road.position.set(W / 2, 0.5, D + 20);
    group.add(road);
    const rand = rng(layout.width * 31 + layout.depth);
    [0xe0552f, 0x3fa7ff, 0xffcf3a, 0xffffff, 0x7cc6a4].forEach((color, i) => {
      const node = meshFromGrid(buildCarModel(color));
      const dir = i % 2 ? 1 : -1;
      node.position.set(rand() * 500 - 150, 1, D + (dir > 0 ? 21 : 14));
      this.cars.push({ node, dir, speed: 14 + rand() * 8 });
      group.add(node);
    });
    // Plants of the land all around; on the island, islets in the sea.
    const item = { plaine: null, ile: 'tropicalia', montagne: 'givrebourg', desert: 'desolande' }[terrain] as Element | null;
    if (terrain === 'ile') this.buildShore(group, W, D);
    const trees: Matrix4[][] = [[], []];
    for (let i = 0; i < (terrain === 'ile' || terrain === 'desert' ? 170 : 420); i++) {
      const x = -260 + rand() * (W + 520);
      const z = -260 + rand() * (D + 520);
      if (x > -10 && x < W + 4 && z > -10 && z < D + 34) continue;
      if (z > D + 6 && z < D + 34) continue;
      // At sea, plants only grow on the beach around the airport.
      if (terrain === 'ile' && (x < -34 || x > W + 34 || z < -34 || z > D + 60)) continue;
      const s = 0.8 + rand() * 0.9;
      trees[i % 2].push(new Matrix4().makeScale(s, s, s).setPosition(x, 0.4 - s, z));
    }
    trees.forEach((list, k) => {
      let model = buildPlacedModel({ uid: `bois${k}`, kind: 'arbre', x: 0, z: 0, rot: 0 });
      if (item) {
        model = new VoxelGrid(9, 12, 9);
        // A seed that draws a plant, not a flat pool.
        sceneryTheme(item).item(model, 4, 1, 4, seeded([0.62, 0.35 + k * 0.4]), paletteFor(item));
      }
      const mesh = new InstancedMesh(buildGeometry(model), voxelMaterial, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.frustumCulled = false;
      group.add(mesh);
    });
    this.world.add(group);
  }

  /** Beach around the island, one flat step above the sea. */
  private buildShore(group: Group, W: number, D: number) {
    const sand = new Mesh(new PlaneGeometry(W + 80, D + 100), this.sand);
    sand.rotation.x = -Math.PI / 2;
    sand.position.set(W / 2, 0.45, D / 2 + 10);
    group.add(sand);
  }

  /** Light of the hour and weather of the country of the week. */
  private updateLight(now: number) {
    if (now - this.lightAt < 60_000 && this.lightAt) return;
    this.lightAt = now;
    const { tint, sky } = lighting(daylight(new Date(now)), landOf(this.layout!).around);
    this.tint.copy(tint);
    this.sky.copy(sky);
    this.view.scene.background = this.sky;
    this.weather.set(WEATHER[featuredCountry(now)] ?? null);
  }

  private animate(now: number, dt: number) {
    this.weather.tick(now / 1000, this.view.target);
    this.animateDrops(now);
    for (const c of this.cars) {
      c.node.position.x += c.dir * c.speed * dt;
      if (c.node.position.x > 420) c.node.position.x = -220;
      if (c.node.position.x < -220) c.node.position.x = 420;
    }
    this.animateWalkers(dt);
    this.animatePlanes(Date.now());
  }

  private animatePlanes(now: number) {
    if (!this.state) return;
    this.state.planes.forEach((p, i) => {
      const it = this.planes.get(p.uid);
      if (!it) return;
      const slot = this.routes[i];
      const flight = p.flight && p.flight.endsAt > now ? p.flight : null;
      let pose: PlanePose | null = null;
      if (slot) {
        if (!flight) pose = { ...center(footprint(slot.stand)), y: 0, yaw: Math.PI, pitch: 0 };
        else if (slot.route) pose = flightPose(slot.route, (now - flight.departAt) / 1000, (flight.endsAt - now) / 1000);
      }
      it.node.visible = !!pose;
      it.shadow.visible = !!pose;
      if (!pose) return;
      it.node.position.set(pose.x, 2 + pose.y, pose.z);
      it.node.rotation.set(0, pose.yaw, pose.pitch);
      it.shadow.position.set(pose.x + pose.y * 0.2, 2.06, pose.z + pose.y * 0.2);
      it.shadow.rotation.y = pose.yaw;
    });
  }

  private animateWalkers(dt: number) {
    const { tiles, next } = this.paths;
    const s = this.state;
    if (!s) return;
    const wanted = tiles.length < 2 ? 0 : Math.min(26, 2 + Math.floor(s.lounge.passengers / 3) + s.floors.filter((f) => f.shop).length);
    while (this.walkers.length < wanted) {
      const i = this.walkers.length;
      const shirts = [0xff6b8b, 0x3fa7ff, 0xffcf3a, 0x2ec4a6, 0xc86bfa, 0xf4a259];
      const skins = [0xf6cfa9, 0xd49a6a, 0x8d5a3a];
      const key = `walker:${i % 6}:${i % 3}`;
      let g = this.geometries.get(key);
      if (!g) this.geometries.set(key, (g = walkerGeometry(shirts[i % 6], skins[i % 3])));
      const node = new Mesh(g, voxelMaterial);
      this.walkerLayer.add(node);
      const from = Math.floor(Math.random() * tiles.length);
      this.walkers.push({ node, from, to: next[from]?.[0] ?? from, t: Math.random(), speed: 0.7 + Math.random() * 0.6 });
    }
    while (this.walkers.length > wanted) this.walkerLayer.remove(this.walkers.pop()!.node);
    this.walkers.forEach((w, i) => {
      w.t += dt * w.speed;
      if (w.t >= 1) {
        const options = next[w.to] ?? [];
        const onward = options.filter((n) => n !== w.from);
        const from = w.to;
        w.to = (onward.length ? onward : options)[Math.floor(Math.random() * (onward.length || options.length))] ?? w.to;
        w.from = from;
        w.t = 0;
      }
      const a = tiles[w.from];
      const b = tiles[w.to] ?? a;
      if (!a) return;
      // Everyone keeps to their own side of the carpet.
      const off = 1.4 + (i % 3) * 1.1;
      w.node.position.set((a.x + (b.x - a.x) * w.t) * TILE + off, 2 + Math.abs(Math.sin(w.t * Math.PI * 3)) * 0.25, (a.z + (b.z - a.z) * w.t) * TILE + off);
    });
  }

  /** New buildings fall from above and bounce once. */
  private animateDrops(now: number) {
    this.drops = this.drops.filter((d) => {
      const t = Math.min(1, (now - d.start) / 600);
      const fall = t < 0.7 ? (1 - (t / 0.7) ** 2) * 22 : Math.sin(((t - 0.7) / 0.3) * Math.PI) * 1.2;
      d.mesh.position.y = 1 + fall;
      if (t < 1) return true;
      d.mesh.position.y = 1;
      this.shake(220);
      this.onDrop?.(d.uid);
      return false;
    });
  }
}

