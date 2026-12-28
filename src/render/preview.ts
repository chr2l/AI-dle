/**
 * Render page outside the game (preview.html).
 * ?scene=icon draws the app icon (&bg=RRGGBB background).
 * ?scene=vips (default) shows the VIP line-up (&vips=rockeur,diva to pick some).
 * Query params: ?style=cube|pixel&scale=3&ppv=10
 */
import { VIPS } from '../core/data/vips';
import { VIP_SIZE } from './models/vip';
import { PixelRenderer } from './pixelRenderer';
import { buildVipLineup, meshFromGrid, VIP_SPACING } from './meshes';
import { Color, Group } from 'three';
import { buildIconPlaneModel, buildIconTowerModel } from './models/icon';

const params = new URLSearchParams(location.search);

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const view = new PixelRenderer(canvas, {
  style: params.get('style') === 'pixel' ? 'pixel' : 'cube',
  pixelScale: params.has('scale') ? Number(params.get('scale')) : undefined,
  pixelsPerVoxel: params.has('ppv') ? Number(params.get('ppv')) : undefined,
});

const iconScene = params.get('scene') === 'icon';
let center: () => void;
let scroll = 0;
let maxY = 0;

if (iconScene) {
  // App icon, rendered on a flat background (&bg=000000) so the alpha can be recovered.
  view.scene.background = new Color(`#${params.get('bg') ?? '8fd3ff'}`);
  view.scene.add(meshFromGrid(buildIconTowerModel()));
  const plane = new Group();
  const mesh = meshFromGrid(buildIconPlaneModel());
  plane.add(mesh);
  plane.rotation.set(0, Math.PI / 2, 0.35, 'YXZ');
  plane.position.set(15, 22, 9);
  view.scene.add(plane);
  center = () => view.target.set(9, 11, 7.5);
} else {
  const ids = params.get('vips')?.split(',') ?? VIPS.map((v) => v.id);
  const lineup = buildVipLineup(ids, 3);
  view.scene.add(lineup.group);
  maxY = lineup.depth;
  scroll = Number(params.get('row') ?? 0) * VIP_SPACING.z;
  // Scrolling walks the camera along the rows (toward -z).
  center = () => view.target.set(lineup.width / 2, VIP_SIZE.height / 2, lineup.depth - scroll - VIP_SPACING.z / 2);
}

function resize() {
  view.resize(canvas.clientWidth, canvas.clientHeight);
  view.render();
}
function scrollBy(dy: number) {
  scroll = Math.min(maxY, Math.max(0, scroll + dy));
  center();
  view.render();
}

addEventListener('resize', resize);
addEventListener('wheel', (e) => scrollBy(-e.deltaY / 20), { passive: true });
let lastY: number | null = null;
canvas.addEventListener('pointerdown', (e) => (lastY = e.clientY));
addEventListener('pointerup', () => (lastY = null));
addEventListener('pointermove', (e) => {
  if (lastY === null) return;
  scrollBy((e.clientY - lastY) / (view.pixelScale * view.pixelsPerVoxel));
  lastY = e.clientY;
});

center();
resize();
(window as unknown as { __previewReady: boolean }).__previewReady = true;
