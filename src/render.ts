import { ATTACK, VIEW_W, VIEW_H, TILE, COLORS } from "./config";
import { EMPTY, Level, ONEWAY, SOLID, tileAt } from "./level";
import type { Player } from "./player";
import { drawAnimation, type SpriteSheet } from "./sprites";

// ---------------------------------------------------------------- helpers ---

// 4x4 Bayer matrix, used to dither the sky "gradient" the pixel-art way.
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function hexToRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Deterministic pseudo-random number in [0, 1) from two integers — stable per tile. */
function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// -------------------------------------------------------------- sky layer ---

/** Pre-renders the static sky (dithered gradient, stars, moon) once at startup. */
export function makeSky(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  const ctx = canvas.getContext("2d")!;

  const image = ctx.createImageData(VIEW_W, VIEW_H);
  const top = hexToRgb(COLORS.night);
  const horizon = hexToRgb(COLORS.dusk);
  for (let y = 0; y < VIEW_H; y++) {
    const t = Math.min(1, Math.max(0, (y - 4) / 130));
    for (let x = 0; x < VIEW_W; x++) {
      const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16;
      const col = t > threshold ? horizon : top;
      const i = (y * VIEW_W + x) * 4;
      image.data[i] = col[0];
      image.data[i + 1] = col[1];
      image.data[i + 2] = col[2];
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  // Stars
  ctx.fillStyle = COLORS.mist;
  for (const [sx, sy] of [
    [24, 14], [58, 30], [96, 10], [140, 22], [176, 8], [204, 34],
    [300, 16], [286, 60], [70, 58], [160, 44], [124, 52],
  ]) {
    ctx.fillRect(sx, sy, 1, 1);
  }
  for (const [sx, sy] of [[40, 22], [118, 34], [226, 12], [308, 40]]) {
    ctx.fillRect(sx, sy, 1, 1);
    ctx.fillRect(sx - 1, sy, 1, 1);
    ctx.fillRect(sx + 1, sy, 1, 1);
    ctx.fillRect(sx, sy - 1, 1, 1);
    ctx.fillRect(sx, sy + 1, 1, 1);
  }

  // Moon with craters
  const mx = 256;
  const my = 44;
  const mr = 14;
  for (let dy = -mr; dy <= mr; dy++) {
    for (let dx = -mr; dx <= mr; dx++) {
      const d = dx * dx + dy * dy;
      if (d > mr * mr) continue;
      let col: string;
      if (d > (mr - 1.3) * (mr - 1.3)) col = COLORS.sand; // shaded rim
      else if ((dx - 3) ** 2 + (dy + 3) ** 2 < 13) col = COLORS.sand; // big crater
      else if ((dx + 5) ** 2 + (dy - 4) ** 2 < 5) col = COLORS.sand; // small crater
      else if ((dx - 1) ** 2 + (dy - 7) ** 2 < 2) col = COLORS.sand;
      else col = COLORS.gold;
      ctx.fillStyle = col;
      ctx.fillRect(mx + dx, my + dy, 1, 1);
    }
  }

  return canvas;
}

// --------------------------------------------------------- parallax layers ---

interface Cloud {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
}

const CLOUDS: Cloud[] = [
  { x: 30, y: 36, w: 46, h: 10, speed: 1.5 },
  { x: 150, y: 20, w: 34, h: 8, speed: 1.0 },
  { x: 250, y: 78, w: 56, h: 11, speed: 2.0 },
  { x: 400, y: 48, w: 40, h: 9, speed: 1.2 },
];
const CLOUD_LOOP = 640;

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  // body
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + Math.round(w * 0.22), y, Math.round(w * 0.52), Math.round(h * 0.45));
  ctx.fillRect(x, y + Math.round(h * 0.3), w, Math.round(h * 0.45));
  ctx.fillRect(x + Math.round(w * 0.14), y + Math.round(h * 0.72), Math.round(w * 0.66), Math.round(h * 0.28));
  // moonlit top edges
  ctx.fillStyle = COLORS.slate;
  ctx.fillRect(x + Math.round(w * 0.26), y + 1, Math.round(w * 0.44), Math.max(1, Math.round(h * 0.25)));
  ctx.fillRect(x + 2, y + Math.round(h * 0.3) + 1, Math.round(w * 0.5), Math.max(1, Math.round(h * 0.2)));
}

function drawHills(
  ctx: CanvasRenderingContext2D,
  camX: number,
  baseY: number,
  amp: number,
  seed: number,
  color: string,
): void {
  ctx.fillStyle = color;
  for (let x = 0; x < VIEW_W; x++) {
    const wx = x + camX;
    const h =
      Math.sin(wx * 0.0105 + seed) * amp +
      Math.sin(wx * 0.024 + seed * 2.3) * amp * 0.45 +
      Math.sin(wx * 0.052 + seed * 0.7) * amp * 0.15;
    const top = Math.round(baseY - h);
    ctx.fillRect(x, top, 1, VIEW_H - top);
  }
}

/** Draws everything behind the tiles: sky, drifting clouds, two hill layers. */
export function drawBackground(
  ctx: CanvasRenderingContext2D,
  sky: HTMLCanvasElement,
  camX: number,
  time: number,
): void {
  ctx.drawImage(sky, 0, 0);

  for (const c of CLOUDS) {
    const wx = ((((c.x + time * c.speed - camX * 0.08) % CLOUD_LOOP) + CLOUD_LOOP) % CLOUD_LOOP) - 90;
    drawCloud(ctx, Math.round(wx), Math.round(c.y), c.w, c.h);
  }

  drawHills(ctx, camX * 0.12, 126, 16, 1.3, COLORS.moss); // far hills
  drawHills(ctx, camX * 0.28, 148, 18, 4.1, COLORS.night); // near hills
}

// ------------------------------------------------------------------- tiles ---

function drawGround(
  ctx: CanvasRenderingContext2D,
  level: Level,
  tx: number,
  ty: number,
  x: number,
  y: number,
): void {
  // dirt body
  ctx.fillStyle = COLORS.clay;
  ctx.fillRect(x, y, TILE, TILE);
  ctx.fillStyle = COLORS.bark;
  ctx.fillRect(x, y + TILE - 1, TILE, 1);

  // scattered pebbles
  for (let i = 0; i < 4; i++) {
    const sx = x + Math.floor(hash(tx * 9 + i, ty * 5 + 1) * 14);
    const sy = y + 6 + Math.floor(hash(tx * 3 + 7, ty * 11 + i) * 9);
    ctx.fillStyle = i % 2 === 0 ? COLORS.bark : COLORS.sand;
    ctx.fillRect(sx, sy, i === 0 ? 2 : 1, 1);
  }

  // grass cap when the tile above is open
  if (tileAt(level, tx, ty - 1) !== SOLID) {
    ctx.fillStyle = COLORS.leaf;
    ctx.fillRect(x, y, TILE, 4);
    // ragged lower edge of the grass
    for (let i = 0; i < TILE; i += 2) {
      if (hash(tx * 13 + i, ty * 3) > 0.45) ctx.fillRect(x + i, y + 4, 2, 1);
    }
    // tufts poking up above the tile
    if (hash(tx, ty * 29) > 0.45) {
      ctx.fillRect(x + 3, y - 1, 1, 1);
      ctx.fillRect(x + 4, y - 2, 1, 2);
    }
    if (hash(tx + 41, ty * 17) > 0.55) ctx.fillRect(x + 11, y - 1, 2, 1);
    // occasional flower
    if (hash(tx * 31, ty * 7) > 0.86) {
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(x + Math.floor(hash(tx, ty) * 12) + 2, y + 1, 1, 1);
    }
  }
}

function drawPlatform(
  ctx: CanvasRenderingContext2D,
  level: Level,
  tx: number,
  ty: number,
  x: number,
  y: number,
): void {
  ctx.fillStyle = COLORS.sand;
  ctx.fillRect(x, y, TILE, 1); // lit top edge
  ctx.fillStyle = COLORS.clay;
  ctx.fillRect(x, y + 1, TILE, 2);
  ctx.fillStyle = COLORS.bark;
  ctx.fillRect(x, y + 3, TILE, 1); // underside
  // plank joint
  if (hash(tx, ty) > 0.5) ctx.fillRect(x + 7, y + 1, 1, 2);
  // little brackets under free ends
  if (tileAt(level, tx - 1, ty) !== ONEWAY) ctx.fillRect(x + 1, y + 4, 1, 3);
  if (tileAt(level, tx + 1, ty) !== ONEWAY) ctx.fillRect(x + 14, y + 4, 1, 3);
}

// ------------------------------------------------------------ attack slash ---

const SLASH = {
  originX: 2, // forward px from the player's center (shoulder)
  originY: -12, // px above the feet (shoulder)
  innerRadius: 10.5,
  outerRadius: 19,
  startAngle: (-78 * Math.PI) / 180, // up and forward
  endAngle: (55 * Math.PI) / 180, // down and forward
  trail: (66 * Math.PI) / 180, // angular length of the crescent
} as const;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Draws the pixel-art slash trail in front of the player while the sword hitbox
 * is live. Call inside the camera-translated context, after drawing the hero.
 */
export function drawSlash(ctx: CanvasRenderingContext2D, player: Player): void {
  if (!player.isAttackActive) return;

  const u = clamp01(
    (player.attackTime - ATTACK.activeStart) / (ATTACK.activeEnd - ATTACK.activeStart),
  );
  // The bright leading edge sweeps down quickly; a fading crescent trails behind it.
  const lead = SLASH.startAngle + (SLASH.endAngle - SLASH.startAngle) * (1 - (1 - u) * (1 - u));
  const tail = Math.max(SLASH.startAngle, lead - SLASH.trail);
  const alpha = Math.min(clamp01(u / 0.14), 1 - smoothstep(0.76, 1, u));
  if (alpha <= 0 || lead <= tail) return;

  const centerX = Math.round(player.x);
  const centerY = Math.round(player.y);
  const ringWidth = SLASH.outerRadius - SLASH.innerRadius;
  const maxThickness = 0.82; // fraction of the ring the crescent fills at its widest

  for (let fy = -34; fy <= 4; fy++) {
    for (let fx = -12; fx <= 24; fx++) {
      const dx = fx - SLASH.originX;
      const dy = fy - SLASH.originY;
      const r2 = dx * dx + dy * dy;
      if (r2 < SLASH.innerRadius * SLASH.innerRadius || r2 > SLASH.outerRadius * SLASH.outerRadius) {
        continue;
      }

      const angle = Math.atan2(dy, dx);
      if (angle < tail || angle > lead) continue;

      const s = (angle - tail) / (lead - tail); // 0 at the tail, 1 at the leading edge
      const q = (Math.sqrt(r2) - SLASH.innerRadius) / ringWidth; // 0 inner edge, 1 outer edge
      const thickness = maxThickness * Math.sin(Math.PI * Math.pow(s, 0.85));
      const inner = 1 - thickness;
      if (q < inner) continue;

      const band = (q - inner) / thickness; // 0 inner edge, 1 outer edge
      let color: string;
      if (band > 0.8) color = COLORS.white;
      else if (band > 0.55) color = COLORS.ice;
      else if (band > 0.32) color = COLORS.sky;
      else color = COLORS.steel;

      const worldX = centerX + player.facing * fx;
      const worldY = centerY + fy;
      if (alpha < 1) {
        const threshold = (BAYER4[worldY & 3][worldX & 3] + 0.5) / 16;
        if (alpha <= threshold) continue;
      }
      ctx.fillStyle = color;
      ctx.fillRect(worldX, worldY, 1, 1);
    }
  }
}

// ------------------------------------------------------------- dash afterimages ---

/**
 * Draws the fading copies of the hero left behind by a dash, oldest first.
 * Call inside the camera-translated context, before drawing the hero itself.
 * Older sprite sheets without a "dash" row fall back to the "run" frames.
 */
export function drawDashTrail(ctx: CanvasRenderingContext2D, sheet: SpriteSheet, player: Player): void {
  if (player.afterimages.length === 0) return;
  const anim = sheet.animations["dash"] ? "dash" : "run";
  ctx.save();
  for (const ghost of player.afterimages) {
    const fade = 1 - ghost.age / ghost.life; // 1 -> 0
    // Step the alpha in quarters so the fade stays chunky like the pixel art.
    ctx.globalAlpha = 0.55 * (Math.ceil(fade * 4) / 4);
    drawAnimation(
      ctx,
      sheet,
      anim,
      ghost.time,
      Math.round(ghost.x) - sheet.frameWidth / 2,
      Math.round(ghost.y) - sheet.frameHeight,
      ghost.facing === -1,
    );
  }
  ctx.restore();
}

/** Draws visible tiles. Call inside a context already translated by (-camX, -camY). */
export function drawTiles(
  ctx: CanvasRenderingContext2D,
  level: Level,
  camX: number,
  camY: number,
): void {
  const tx0 = Math.floor(camX / TILE);
  const tx1 = Math.floor((camX + VIEW_W - 1) / TILE);
  const ty0 = Math.floor(camY / TILE);
  const ty1 = Math.floor((camY + VIEW_H - 1) / TILE);

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const t = tileAt(level, tx, ty);
      if (t === EMPTY) continue;
      const x = tx * TILE;
      const y = ty * TILE;
      if (t === SOLID) drawGround(ctx, level, tx, ty, x, y);
      else if (t === ONEWAY) drawPlatform(ctx, level, tx, ty, x, y);
    }
  }
}
