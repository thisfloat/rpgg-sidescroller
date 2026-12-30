import { ATTACK, CHARGE_ATTACK, LEVEL_UP, PLAYER_SIZE, VIEW_W, VIEW_H, TILE, COLORS } from "./config";
import { EMPTY, Level, ONEWAY, SOLID, tileAt } from "./level";
import type { Player, Rect } from "./player";
import type { Mushroom } from "./enemy";
import type { ExpOrb } from "./pickup";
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

const DEG = Math.PI / 180;

interface SlashStyle {
  originX: number; // forward px from the player's center (shoulder)
  originY: number; // px above the feet (shoulder)
  innerRadius: number;
  outerRadius: number;
  startAngle: number; // radians; negative is up, positive is down
  endAngle: number; // sweep direction follows start -> end
  trail: number; // angular length of the crescent
  maxThickness: number; // fraction of the ring the crescent fills at its widest
  colors: readonly [string, string, string, string]; // outer edge -> inner edge
}

// One slash arc per combo hit: down-slash, rising backhand, then a big finisher.
const SLASHES: readonly SlashStyle[] = [
  {
    originX: 2,
    originY: -12,
    innerRadius: 10.5,
    outerRadius: 19,
    startAngle: -78 * DEG,
    endAngle: 55 * DEG,
    trail: 66 * DEG,
    maxThickness: 0.82,
    colors: [COLORS.white, COLORS.ice, COLORS.sky, COLORS.steel],
  },
  {
    originX: 2,
    originY: -11,
    innerRadius: 10,
    outerRadius: 19,
    startAngle: 58 * DEG,
    endAngle: -82 * DEG,
    trail: 74 * DEG,
    maxThickness: 0.82,
    colors: [COLORS.white, COLORS.ice, COLORS.sky, COLORS.steel],
  },
  {
    originX: 2,
    originY: -12,
    innerRadius: 9,
    outerRadius: 25,
    startAngle: -112 * DEG,
    endAngle: 92 * DEG,
    trail: 118 * DEG,
    maxThickness: 0.88,
    colors: [COLORS.white, COLORS.gold, COLORS.sand, COLORS.ember],
  },
];

// Full-size charged dash slash used by the strong post-finisher attack.
const CHARGED_SLASH: SlashStyle = {
  originX: 2,
  originY: -12,
  innerRadius: 9,
  outerRadius: 29,
  startAngle: -104 * DEG,
  endAngle: 94 * DEG,
  trail: 146 * DEG,
  maxThickness: 0.9,
  colors: [COLORS.white, COLORS.ice, COLORS.sky, COLORS.dusk],
};

// Normal (blue) charged attack: the same crescent at 75% size/height.
const NORMAL_CHARGED_SLASH: SlashStyle = {
  ...CHARGED_SLASH,
  originX: 1.5,
  originY: -9,
  innerRadius: 6.75,
  outerRadius: 21.75,
};

// The stronger post-finisher charged attack shares the charged slash shape but
// burns hotter (white -> gold -> ember -> wine) so the two charges read apart.
const STRONG_CHARGED_SLASH: SlashStyle = {
  ...CHARGED_SLASH,
  colors: [COLORS.white, COLORS.gold, COLORS.ember, COLORS.wine],
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Draws orbiting sparks around the hero that pull inward as the attack charge
 * builds. Call inside the camera-translated context, after drawing the hero.
 */
export function drawCharge(ctx: CanvasRenderingContext2D, player: Player): void {
  if (!player.isChargeVisible) return;
  const ratio = player.chargeRatio;
  const cx = Math.round(player.x);
  const bodyY = Math.round(player.y) - PLAYER_SIZE.h / 2;
  const t = player.animTime;
  const strong = player.isStrongCharging;
  const primary = strong ? COLORS.ember : COLORS.sky;
  const secondary = strong ? COLORS.wine : COLORS.dusk;
  const mid = strong ? COLORS.gold : COLORS.ice;
  const accent = strong ? COLORS.gold : COLORS.sky;

  // Energy halo: two counter-rotating dotted rings that tighten as the charge fills.
  // The normal charge is deliberately sparse and dim; the strong charge is loud.
  const haloRadius = strong ? 18 - ratio * 4 : 14 - ratio * 3;
  ctx.save();
  for (let ring = 0; ring < 2; ring++) {
    const spin = t * (2.2 + ratio * 3) * (ring === 0 ? 1 : -1) + ring * Math.PI;
    const dots = strong ? 26 + Math.floor(ratio * 8) : 12 + Math.floor(ratio * 4);
    const r = haloRadius + ring * 2;
    const ringAlpha = strong ? 0.38 + ratio * 0.4 : 0.18 + ratio * 0.22;
    ctx.globalAlpha = ringAlpha * (ring === 0 ? 1 : strong ? 0.7 : 0.55);
    for (let i = 0; i < dots; i++) {
      if (i % 5 === 0) continue; // gaps read as a spinning ring
      const a = spin + (i / dots) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(a) * r);
      const y = Math.round(bodyY + Math.sin(a) * r * 1.1);
      const big = i % 4 === 0;
      ctx.fillStyle = big ? COLORS.white : i % 2 === 0 ? primary : mid;
      if (big) ctx.fillRect(x - 1, y, 3, 1);
      else ctx.fillRect(x, y, 1, 1);
    }
  }
  ctx.restore();

  // Inward streaks racing from the outside toward the hero.
  const streaks = strong ? 8 + Math.floor(ratio * 5) : 2 + Math.floor(ratio * 2);
  ctx.save();
  for (let i = 0; i < streaks; i++) {
    const phase = (t * (1.6 + ratio * 1.4) + i / streaks) % 1;
    const angle = i * 2.399963 + t * 0.35;
    const outer = strong ? 27 - ratio * 3 : 20 - ratio * 2;
    const inner = strong ? 11 - ratio * 2 : 9 - ratio * 2;
    const radius = outer + (inner - outer) * phase;
    const x = Math.round(cx + Math.cos(angle) * radius);
    const y = Math.round(bodyY + Math.sin(angle) * radius * 1.1);
    ctx.globalAlpha = strong
      ? (0.35 + 0.65 * phase) * (0.55 + ratio * 0.45)
      : (0.2 + 0.5 * phase) * (0.35 + ratio * 0.35);
    ctx.fillStyle = phase > 0.7 ? COLORS.white : i % 2 === 0 ? primary : accent;
    const size = phase > 0.75 && strong ? 2 : 1;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();

  // Bright orbiting sparks with short tails, pulling inward as charge fills.
  const sparkCount = strong ? 8 + Math.floor(ratio * 5) : 3 + Math.floor(ratio * 2);
  const spin = t * (strong ? 6 + ratio * 6 : 4 + ratio * 4);
  const radius = strong ? 18 - ratio * 4 : 12 - ratio * 3;
  for (let i = 0; i < sparkCount; i++) {
    const angle = spin + (i / sparkCount) * Math.PI * 2;
    for (let tail = strong ? 2 : 1; tail >= 1; tail--) {
      const ta = angle - tail * 0.18;
      const tx = Math.round(cx + Math.cos(ta) * radius);
      const ty = Math.round(bodyY + Math.sin(ta) * radius * 1.1);
      ctx.fillStyle = tail === 1 ? primary : secondary;
      ctx.fillRect(tx, ty, 1, 1);
    }
    const sx = Math.round(cx + Math.cos(angle) * radius);
    const sy = Math.round(bodyY + Math.sin(angle) * radius * 1.1);
    // Diamond-shaped 3x3 spark with a white-hot core.
    ctx.fillStyle = i % 2 === 0 ? primary : mid;
    ctx.fillRect(sx, sy - 1, 1, 3);
    ctx.fillRect(sx - 1, sy, 3, 1);
    ctx.fillStyle = COLORS.white;
    ctx.fillRect(sx, sy, 1, 1);
    if (strong && ratio > 0.55 && i % 2 === 0) {
      ctx.fillStyle = accent;
      ctx.fillRect(sx - 2, sy, 1, 1);
      ctx.fillRect(sx + 2, sy, 1, 1);
    }
  }

  // Near-full charge: crackling white flecks hugging the body (strong only,
  // plus a couple of faint flecks at the very end of a normal charge).
  const flecks = strong
    ? ratio > 0.7
      ? 4 + Math.floor(((ratio - 0.7) / 0.3) * 6)
      : 0
    : ratio > 0.85
      ? 2
      : 0;
  if (flecks > 0) {
    for (let i = 0; i < flecks; i++) {
      const a = i * 1.7 + t * 9;
      const r = 8 + (i % 3) * 2;
      const x = Math.round(cx + Math.cos(a) * r);
      const y = Math.round(bodyY + Math.sin(a) * r);
      if ((i + Math.floor(t * 24)) % 2 === 0) continue;
      ctx.fillStyle = COLORS.white;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

/**
 * Draws the lingering damage corridor left by a charged dash as a
 * forward-curving crescent rather than a box. Its profile is the charged sword
 * swipe's own arc (same shoulder origin, radii and angle range), swept along
 * the whole dash path: the end cap is the exact swipe curve at the hero's
 * final position and every row curls forward the same way. Call inside the
 * camera-translated context, before drawing enemies and the hero.
 */
export function drawChargedWake(ctx: CanvasRenderingContext2D, player: Player): void {
  for (const wake of player.chargedDashWakes) {
    const t =
      wake.endedAge === null ? 0 : clamp01((wake.age - wake.endedAge) / wake.life);
    if (t >= 1) continue;
    const fade = 1 - t;
    const dir = wake.facing;
    const strong = wake.strong;
    const slash = strong ? CHARGED_SLASH : NORMAL_CHARGED_SLASH;
    const hitbox = strong ? CHARGE_ATTACK.hitbox : CHARGE_ATTACK.normalHitbox;
    const heroFeetY = Math.round(wake.y);
    const top = heroFeetY - hitbox.top;
    const bottom = heroFeetY - hitbox.bottom - 1;
    const height = bottom - top + 1;
    const scroll = wake.age * 190 * dir;

    // Sample the charged slash crescent itself row by row in hero-local pixels
    // (fx relative to center, fy relative to feet), using the slash's exact
    // polar test so the corridor's curve matches the sword swipe pixel for pixel.
    const localRows: ({ min: number; max: number } | null)[] = [];
    let localMin = Infinity;
    let localMax = -Infinity;
    const slashFxMin = Math.floor(slash.originX - slash.outerRadius);
    const slashFxMax = Math.ceil(slash.originX + slash.outerRadius);
    for (let y = top; y <= bottom; y++) {
      const fy = y - heroFeetY;
      let min = Infinity;
      let max = -Infinity;
      for (let fx = slashFxMin; fx <= slashFxMax; fx++) {
        const dx = fx - slash.originX;
        const dy = fy - slash.originY;
        const r2 = dx * dx + dy * dy;
        if (r2 < slash.innerRadius ** 2 || r2 > slash.outerRadius ** 2) continue;
        const angle = Math.atan2(dy, dx);
        if (angle < slash.startAngle || angle > slash.endAngle) continue;
        if (fx < min) min = fx;
        if (fx > max) max = fx;
      }
      if (min <= max) {
        localRows.push({ min, max });
        localMin = Math.min(localMin, min);
        localMax = Math.max(localMax, max);
      } else {
        localRows.push(null);
      }
    }
    if (!Number.isFinite(localMin)) continue;

    // Sweep that crescent along the dash path: the tail edge uses the crescent
    // at the dash start, the front edge uses it at the dash end.
    const rowBounds = (y: number): { left: number; right: number } | null => {
      const row = localRows[y - top];
      if (!row) return null;
      const left = dir === 1 ? wake.startX + row.min : wake.endX - row.max;
      const right = dir === 1 ? wake.endX + row.max : wake.startX - row.min;
      return { left: Math.round(left), right: Math.round(right) };
    };

    // Bounding x range for slices and streaks.
    const worldLeft = dir === 1 ? wake.startX + localMin : wake.endX - localMax;
    const worldRight = dir === 1 ? wake.endX + localMax : wake.startX - localMin;
    const minX = Math.floor(worldLeft) - 1;
    const maxX = Math.ceil(worldRight) + 1;
    ctx.save();

    // Sparse dithered energy field filling the curved corridor.
    for (let y = top; y <= bottom; y++) {
      const bounds = rowBounds(y);
      if (!bounds) continue;
      const row = y - top;
      const edge = Math.min(row, height - 1 - row);
      const density = Math.min(0.34, 0.13 + (edge < 2 ? 0.14 : 0) + (row % 8 < 2 ? 0.07 : 0));
      for (let x = bounds.left; x <= bounds.right; x++) {
        const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16;
        if (density * fade <= threshold) continue;
        ctx.fillStyle = strong
          ? edge < 2
            ? COLORS.ember
            : (x + y) & 1
              ? COLORS.wine
              : COLORS.ember
          : edge < 2
            ? COLORS.ice
            : (x + y) & 1
              ? COLORS.dusk
              : COLORS.sky;
        ctx.fillRect(x, y, 1, 1);
      }
    }

    // Translucent horizontal speed lines racing along the dash direction,
    // clipped to the curved silhouette on every lane.
    ctx.globalAlpha = fade * 0.55;
    const laneCount = 7;
    for (let i = 0; i < laneCount; i++) {
      const laneY = top + 3 + Math.round((i * (height - 6)) / (laneCount - 1));
      const bounds = rowBounds(laneY);
      if (!bounds) continue;
      const startSeg = Math.floor((bounds.left - scroll) / 28) - 1;
      const endSeg = Math.ceil((bounds.right - scroll) / 28) + 1;
      for (let seg = startSeg; seg <= endSeg; seg++) {
        const h = hash(seg * 31 + i * 7, i * 13 + 5);
        const len = 9 + Math.floor(h * 16);
        const jitter = Math.floor(hash(seg * 17 + i, 3) * 16);
        const sx = Math.round(seg * 28 + scroll + jitter);
        const x0 = Math.max(bounds.left, sx);
        const x1 = Math.min(bounds.right, sx + len - 1);
        if (x0 > x1) continue;
        ctx.fillStyle =
          i % 3 === 0
            ? COLORS.white
            : i % 3 === 1
              ? strong
                ? COLORS.gold
                : COLORS.ice
              : strong
                ? COLORS.ember
                : COLORS.sky;
        ctx.fillRect(x0, laneY, x1 - x0 + 1, 1);
      }
    }

    // Dotted vertical slices every few pixels: every section of the path is hit.
    const sliceSpacing = 12;
    let sliceX =
      minX + ((((wake.age * 110 * dir) % sliceSpacing) + sliceSpacing) % sliceSpacing);
    ctx.globalAlpha = fade * 0.4;
    for (; sliceX <= maxX - 1; sliceX += sliceSpacing) {
      const x = Math.round(sliceX);
      for (let y = top + 2; y <= bottom - 2; y += 3) {
        const bounds = rowBounds(y);
        if (!bounds || x < bounds.left + 1 || x > bounds.right - 1) continue;
        ctx.fillStyle =
          (x + (y - top)) % 2 === 0 ? COLORS.white : strong ? COLORS.gold : COLORS.ice;
        ctx.fillRect(x, y, 1, 1);
      }
    }

    // Soft dashed rails along the curved top and bottom tips.
    ctx.globalAlpha = fade * 0.65;
    for (const railY of [top, bottom]) {
      const bounds = rowBounds(railY);
      if (!bounds) continue;
      for (let x = bounds.left; x <= bounds.right; x++) {
        const p = (((x - scroll * 1.2) % 14) + 14) % 14;
        if (p >= 9) continue;
        ctx.fillStyle = p < 3 ? COLORS.white : strong ? COLORS.ember : COLORS.sky;
        ctx.fillRect(x, railY, 1, 1);
      }
    }

    // Soft curved front edge that bows forward to the hero's position.
    ctx.globalAlpha = fade * (wake.endedAge === null ? 0.6 : 0.45);
    for (let y = top; y <= bottom; y++) {
      const bounds = rowBounds(y);
      if (!bounds) continue;
      const frontX = dir === 1 ? bounds.right : bounds.left;
      const innerX = frontX - dir;
      if (Math.floor(y + wake.age * 70) % 7 === 0) continue;
      ctx.fillStyle =
        y % 2 === 0
          ? COLORS.white
          : y % 4 === 0
            ? strong
              ? COLORS.gold
              : COLORS.ice
            : strong
              ? COLORS.ember
              : COLORS.sky;
      ctx.fillRect(frontX, y, 1, 1);
      if (y % 3 === 0) {
        ctx.fillStyle = strong ? COLORS.ember : COLORS.sky;
        ctx.fillRect(innerX, y, 1, 1);
      }
    }
    ctx.restore();
  }
}

/**
 * Draws the pixel-art slash trail in front of the player while the sword hitbox
 * is live. Call inside the camera-translated context, after drawing the hero.
 */
export function drawSlash(ctx: CanvasRenderingContext2D, player: Player): void {
  if (!player.isAttackActive) return;

  const charged = player.isChargedDashing;
  const strong = player.isStrongChargedDash;
  const step = charged ? CHARGE_ATTACK : (ATTACK.combo[player.comboStep] ?? ATTACK.combo[0]);
  const style = charged
    ? strong
      ? STRONG_CHARGED_SLASH
      : NORMAL_CHARGED_SLASH
    : (SLASHES[player.comboStep] ?? SLASHES[0]);
  const attackTime = charged ? player.chargedDashTime : player.attackTime;
  const u = clamp01((attackTime - step.activeStart) / (step.activeEnd - step.activeStart));

  // The bright leading edge sweeps quickly from start to end; a fading crescent
  // trails behind it in the opposite direction.
  const sweep = style.endAngle - style.startAngle;
  const dir = Math.sign(sweep) || 1;
  const lead = style.startAngle + sweep * (1 - (1 - u) * (1 - u));
  let tail = lead - dir * style.trail;
  tail = dir > 0 ? Math.max(style.startAngle, tail) : Math.min(style.startAngle, tail);
  const alpha = Math.min(clamp01(u / 0.14), 1 - smoothstep(0.76, 1, u));
  if (alpha <= 0 || (lead - tail) * dir <= 0) return;

  const centerX = Math.round(player.x);
  const centerY = Math.round(player.y);
  const { originX, originY, innerRadius, outerRadius, maxThickness } = style;
  const ringWidth = outerRadius - innerRadius;
  const [coreColor, midColor, lowColor, backColor] = style.colors;

  const minFx = Math.floor(originX - outerRadius) - 1;
  const maxFx = Math.ceil(originX + outerRadius) + 1;
  const minFy = Math.floor(originY - outerRadius) - 1;
  const maxFy = Math.ceil(originY + outerRadius) + 1;

  for (let fy = minFy; fy <= maxFy; fy++) {
    for (let fx = minFx; fx <= maxFx; fx++) {
      const dx = fx - originX;
      const dy = fy - originY;
      const r2 = dx * dx + dy * dy;
      if (r2 < innerRadius * innerRadius || r2 > outerRadius * outerRadius) {
        continue;
      }

      const angle = Math.atan2(dy, dx);
      if (dir > 0 ? angle < tail || angle > lead : angle > tail || angle < lead) continue;

      const s = (angle - tail) / (lead - tail); // 0 at the tail, 1 at the leading edge
      const q = (Math.sqrt(r2) - innerRadius) / ringWidth; // 0 inner edge, 1 outer edge
      const thickness = maxThickness * Math.sin(Math.PI * Math.pow(s, 0.85));
      const inner = 1 - thickness;
      if (q < inner) continue;

      const band = (q - inner) / thickness; // 0 inner edge, 1 outer edge
      let color: string;
      if (band > 0.8) color = coreColor;
      else if (band > 0.55) color = midColor;
      else if (band > 0.32) color = lowColor;
      else color = backColor;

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

// ------------------------------------------------------------- enemies ---

/** A blinking preview of an enemy about to respawn at its spawn point. */
export interface EnemySpawnPreview {
  x: number;
  y: number;
  animTime: number;
  visible: boolean;
}

/**
 * Draws living/dying mushrooms. Call inside the camera-translated context,
 * before the hero so the player stays readable in front of enemies.
 */
export function drawEnemies(
  ctx: CanvasRenderingContext2D,
  sheet: SpriteSheet,
  flashSheet: SpriteSheet,
  enemies: Mushroom[],
  playerMaxHealth: number,
  spawnPreviews: EnemySpawnPreview[] = [],
): void {
  for (const preview of spawnPreviews) {
    if (!preview.visible) continue;
    const dx = Math.round(preview.x) - sheet.frameWidth / 2;
    const dy = Math.round(preview.y) - sheet.frameHeight;
    ctx.save();
    ctx.globalAlpha = 0.75;
    drawAnimation(ctx, sheet, "idle", preview.animTime, dx, dy, true);
    ctx.restore();
  }
  for (const enemy of enemies) {
    if (enemy.isGone) continue;
    let anim = "walk";
    let t = enemy.animTime;
    if (enemy.state === "dead") {
      anim = "death";
      t = enemy.deadTimer;
    } else if (enemy.state === "hurt") {
      anim = "hurt";
      t = 0;
    } else if (!enemy.onGround || Math.abs(enemy.vx) <= 1) {
      anim = "idle";
    }
    // White silhouette for a moment when the player's sword connects.
    const activeSheet = enemy.flashTimer > 0 ? flashSheet : sheet;
    const dx = Math.round(enemy.x) - activeSheet.frameWidth / 2;
    const dy = Math.round(enemy.y) - activeSheet.frameHeight;
    drawAnimation(ctx, activeSheet, anim, t, dx, dy, enemy.facing === -1);
  }

  // Overlays above every enemy (drawn in a second pass so sprites never cover them).
  for (const enemy of enemies) {
    if (enemy.isDead) continue;
    const cx = Math.round(enemy.x);
    const top = Math.round(enemy.y) - sheet.frameHeight;

    // Level label above the head, e.g. "LV 1". Turns red when the enemy's
    // contact damage would take more than half the player's max HP.
    const levelText = `LV ${enemy.level}`;
    const levelX = Math.round(cx - pixelTextWidth(levelText) / 2);
    const levelY = top - 10;
    const dangerous = enemy.contactDamage > playerMaxHealth * 0.5;
    drawPixelText(ctx, levelText, levelX, levelY, dangerous ? COLORS.wine : COLORS.gold, COLORS.ink);

    // Thin red health bar, only once the enemy has taken damage.
    if (enemy.health < enemy.maxHealth) {
      const ratio = Math.min(1, Math.max(0, enemy.health / enemy.maxHealth));
      const barW = 12;
      const barX = Math.round(cx - barW / 2);
      const barY = top - 3;
      // Drop shadow only (no frame or track).
      ctx.fillStyle = COLORS.ink;
      ctx.fillRect(barX + 1, barY + 1, barW, 1);
      // Keep at least 1px of red visible while the enemy is still alive.
      const fillW = Math.max(1, Math.round(barW * ratio));
      ctx.fillStyle = COLORS.wine;
      ctx.fillRect(barX, barY, fillW, 1);
    }
  }
}

// ------------------------------------------------------------- exp pickups ---

/**
 * Draws dropped experience pickups as soft, glowing wisps — a dithered aura
 * around a flickering core with a couple of orbiting motes, so they read as
 * energy rather than solid items. Call inside the camera-translated context,
 * after tiles and enemies but before the hero.
 */
export function drawExpOrbs(ctx: CanvasRenderingContext2D, orbs: ExpOrb[]): void {
  for (const orb of orbs) {
    const cx = orb.x;
    const cy = orb.y + Math.sin(orb.age * 2.5 + orb.phase) * 1.2;
    const pulse = 0.5 + 0.5 * Math.sin(orb.age * 7 + orb.phase);
    const radius = 4.6 + pulse * 0.9;

    // Soft glow with no outline or hard rim: solid concentric bands
    // (white -> cream -> gold) and only a thin, sparse dithered haze outside.
    const core = 3.3 + pulse * 0.4;
    const x0 = Math.floor(cx - radius - 1);
    const x1 = Math.ceil(cx + radius + 1);
    const y0 = Math.floor(cy - radius - 1);
    const y1 = Math.ceil(cy + radius + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const d = Math.hypot(dx, dy);
        if (d > radius) continue;
        let color: string;
        if (d <= core) {
          color = d < 0.9 ? COLORS.white : d < 2.0 ? COLORS.cream : COLORS.gold;
        } else {
          // Keep the outer haze light: cap coverage so it reads as a glow
          // rather than noisy speckle.
          const strength = (1 - (d - core) / (radius - core)) * 0.6;
          const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16;
          if (strength < threshold) continue;
          color = COLORS.sand;
        }
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    }

    // Bright wisp core: a small plus that swells and shrinks as it flickers.
    const coreX = Math.round(cx);
    const coreY = Math.round(cy);
    ctx.fillStyle = COLORS.white;
    ctx.fillRect(coreX - 1, coreY, 2, 1);
    ctx.fillRect(coreX, coreY - 1, 1, 2);
    if (pulse > 0.5) {
      ctx.fillStyle = COLORS.cream;
      ctx.fillRect(coreX - 1, coreY - 1, 1, 1);
      ctx.fillRect(coreX + 1, coreY - 1, 1, 1);
      ctx.fillRect(coreX - 1, coreY + 1, 1, 1);
      ctx.fillRect(coreX + 1, coreY + 1, 1, 1);
    }

    // Two tiny motes drifting around the glow.
    for (let i = 0; i < 2; i++) {
      const angle = orb.age * 3 + orb.phase + i * Math.PI;
      const orbit = 4.2 + (i === 0 ? pulse : -pulse) * 1.2;
      const mx = Math.round(cx + Math.cos(angle) * orbit);
      const my = Math.round(cy + Math.sin(angle) * orbit * 0.85);
      ctx.fillStyle = i === 0 ? COLORS.cream : COLORS.gold;
      ctx.fillRect(mx, my, 1, 1);
    }
  }
}

// --------------------------------------------------------------- portals ---

/**
 * Draws warp portals as tall, softly glowing dithered ovals: a light white/ice
 * rim with a slow sky-and-ice swirl that stays airy through dithering instead of
 * becoming a solid bright block. Call inside the camera-translated context,
 * after tiles.
 */
export function drawPortals(
  ctx: CanvasRenderingContext2D,
  level: Level,
  time: number,
): void {
  for (const portal of level.portals) {
    const cx = portal.x + portal.w / 2;
    const cy = portal.y + portal.h / 2;
    const rx = portal.w / 2 - 1.5;
    const ry = portal.h / 2 - 1.5;
    const x0 = Math.floor(cx - rx - 2);
    const x1 = Math.ceil(cx + rx + 2);
    const y0 = Math.floor(cy - ry - 2);
    const y1 = Math.ceil(cy + ry + 2);

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1.12 * 1.12) continue;
        const d = Math.sqrt(d2);
        const threshold = (BAYER4[y & 3][x & 3] + 0.5) / 16;
        let color: string | null = null;

        if (d > 0.96) {
          // Sparse dithered halo that softly dissolves into the scene.
          const strength = (1 - (d - 0.96) / 0.16) * 0.65;
          if (strength < threshold) continue;
          color = COLORS.mist;
        } else {
          const angle = Math.atan2(dy, dx);
          if (d > 0.84) {
            // Light rim: white alternating with ice, dithered toward the edge.
            const spin = Math.floor((angle / (Math.PI * 2) + 0.5 + time * 0.25) * 12) % 2;
            if (d > 0.91 && 0.35 + (d - 0.84) * 3 < threshold) continue;
            color = spin === 0 ? COLORS.white : COLORS.ice;
          } else {
            // Bright swirling interior, dithered so the scene still shows through.
            const core = 1 - d / 0.84;
            const swirl = Math.sin(
              d * 8 - time * 4.5 + angle * 2 + Math.sin(time * 2 + angle * 3) * 0.6,
            );
            if (core > 0.76) {
              // Pulsing white-hot core with sparse ice pixels around it.
              const pulse = 0.5 + 0.5 * Math.sin(time * 6 + d * 10);
              if (pulse * 0.7 < threshold) continue;
              color = pulse > 0.45 ? COLORS.white : COLORS.ice;
            } else {
              const coverage = (0.35 + 0.35 * core) * Math.min(1, (0.84 - d) * 5 + 0.25);
              if (coverage < threshold) continue;
              if (swirl > 0.68) color = COLORS.white;
              else if (swirl > 0.12) color = COLORS.ice;
              else color = COLORS.sky;
            }
          }
        }
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    }

    // A few soft white/ice sparkles drifting around the rim.
    for (let i = 0; i < 4; i++) {
      const angle = time * (1.1 + (i % 2) * 0.35) + (i / 4) * Math.PI * 2;
      const sx = Math.round(cx + Math.cos(angle) * (rx + 2));
      const sy = Math.round(cy + Math.sin(angle) * (ry + 1));
      const twinkle = Math.sin(time * 5 + i * 2.1);
      if (twinkle < 0.35) continue;
      ctx.fillStyle = twinkle > 0.8 ? COLORS.white : COLORS.ice;
      ctx.fillRect(sx, sy, 1, 1);
    }
  }
}

// -------------------------------------------------------- portal prompt ---

// 5x5 up-arrow glyph stamped onto the "press Up" keycap above the hero.
const UP_KEY_ARROW = ["..#..", ".###.", "#####", "..#..", "..#.."];

/**
 * Draws a small bouncing keycap with an up arrow above the hero's head while
 * they stand in front of an unlocked warp portal. Call inside the
 * camera-translated context, after drawing the hero.
 */
export function drawPortalPrompt(
  ctx: CanvasRenderingContext2D,
  player: Player,
  time: number,
): void {
  const cx = Math.round(player.x);
  const bob = Math.round(Math.sin(time * 6) * 1.5);
  const x = cx - 5;
  const y = Math.round(player.y) - PLAYER_SIZE.h - 21 + bob;
  const w = 11;
  const h = 11;

  // Drop shadow, then a chunky ink-bordered night keycap with a lit top edge.
  ctx.fillStyle = "rgba(14, 15, 26, 0.55)";
  ctx.fillRect(x + 1, y + 2, w, h);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = COLORS.mist;
  ctx.fillRect(x + 1, y + 1, w - 2, 1);
  ctx.fillRect(x + 1, y + 1, 1, h - 2);
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 1, y + h - 2, w - 2, 1);
  ctx.fillRect(x + w - 2, y + 1, 1, h - 2);

  // Up-arrow glyph, pulsing white/gold so it reads as "press now".
  const arrowColor = Math.sin(time * 6) > 0.4 ? COLORS.white : COLORS.gold;
  ctx.fillStyle = arrowColor;
  const ax = x + 3;
  const ay = y + 3;
  UP_KEY_ARROW.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      if (row[rx] === "#") ctx.fillRect(ax + rx, ay + ry, 1, 1);
    }
  });
}

// --------------------------------------------------------- pixel font + HUD ---

// Minimal 3x5 pixel font so HUD numbers and damage popups stay crisp at 320x180.
const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "-": ["000", "000", "111", "000", "000"],
  "+": ["000", "010", "111", "010", "000"],
  "/": ["001", "001", "010", "100", "100"],
  ":": ["000", "010", "000", "010", "000"],
  ".": ["000", "000", "000", "000", "010"],
  "!": ["010", "010", "010", "000", "010"],
  A: ["010", "101", "111", "101", "101"],
  B: ["110", "101", "110", "101", "110"],
  C: ["011", "100", "100", "100", "011"],
  D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"],
  F: ["111", "100", "110", "100", "100"],
  G: ["011", "100", "101", "101", "011"],
  H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  J: ["001", "001", "001", "101", "010"],
  K: ["101", "101", "110", "101", "101"],
  L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "111", "101", "101"],
  N: ["101", "111", "111", "111", "101"],
  O: ["111", "101", "101", "101", "111"],
  P: ["110", "101", "110", "100", "100"],
  Q: ["010", "101", "101", "111", "011"],
  R: ["110", "101", "110", "101", "101"],
  S: ["011", "100", "010", "001", "110"],
  T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "111", "111", "101"],
  X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  Z: ["111", "001", "010", "100", "111"],
  k: ["100", "101", "110", "101", "101"],
  m: ["101", "111", "111", "101", "101"],
  b: ["100", "100", "110", "101", "110"],
  t: ["010", "111", "010", "010", "011"],
};

const COMPACT_UNITS = [
  { threshold: 1_000_000_000_000_000, divisor: 1_000_000_000_000_000, suffix: "Q", padSingleDigit: true },
  { threshold: 1_000_000_000_000, divisor: 1_000_000_000_000, suffix: "t", padSingleDigit: true },
  { threshold: 1_000_000_000, divisor: 1_000_000_000, suffix: "b", padSingleDigit: true },
  { threshold: 1_000_000, divisor: 1_000_000, suffix: "m", padSingleDigit: true },
  { threshold: 10_000, divisor: 1_000, suffix: "k", padSingleDigit: false },
] as const;

/**
 * Formats a number for display using at most four digits, truncating
 * (never rounding). Exact values are kept below 10,000; larger values use
 * k/m/b/t/Q with the decimal placed as needed. Once m/b/t/Q is reached, values
 * below 10 of that unit keep three decimals (1.000m, 1.000b, 1.000t, 1.000Q);
 * higher values omit trailing zeros.
 */
export function formatCompactNumber(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  for (const unit of COMPACT_UNITS) {
    if (n < unit.threshold) continue;
    const whole = Math.floor(n / unit.divisor);
    // 1m-9.999m, 1b-9.999b, 1t-9.999t and 1Q-9.999Q always show four digits.
    const padSingleDigit = unit.padSingleDigit && n < unit.divisor * 10;
    const places = padSingleDigit ? 3 : Math.max(0, 4 - String(whole).length);
    if (places === 0) return `${whole}${unit.suffix}`;
    // Work in integers so truncation is exact (e.g. 10,199 -> 10.19k).
    const factor = 10 ** places;
    const scaled = Math.floor(n / (unit.divisor / factor));
    const truncatedWhole = Math.floor(scaled / factor);
    const fraction = scaled % factor;
    if (fraction === 0 && !padSingleDigit) return `${truncatedWhole}${unit.suffix}`;
    let fractionText = String(fraction).padStart(places, "0");
    if (!padSingleDigit) fractionText = fractionText.replace(/0+$/, "");
    return `${truncatedWhole}.${fractionText}${unit.suffix}`;
  }
  return `${n}`;
}

function pixelTextWidth(text: string, scale = 1): number {
  return (text.length * 4 - 1) * scale;
}

/** Draws text with the 3x5 pixel font; `(x, y)` is the top-left of the text. */
function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  shadow: string | null = COLORS.ink,
  scale = 1,
): void {
  if (shadow) {
    drawPixelText(ctx, text, x + scale, y + scale, shadow, null, scale);
  }
  ctx.fillStyle = color;
  for (let i = 0; i < text.length; i++) {
    const glyph = GLYPHS[text[i]];
    if (!glyph) continue;
    const gx = x + i * 4 * scale;
    for (let row = 0; row < glyph.length; row++) {
      // Round each pixel block's edges so fractional scales stay crisp.
      const py0 = Math.round(y + row * scale);
      const py1 = Math.max(py0 + 1, Math.round(y + (row + 1) * scale));
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] !== "1") continue;
        const px0 = Math.round(gx + col * scale);
        const px1 = Math.max(px0 + 1, Math.round(gx + (col + 1) * scale));
        ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
      }
    }
  }
}

// 7x7 gold coin icon: ink outline, sand rim, gold face and a small cream
// glint on the upper-left. Used for the HUD gold counter and gold popups.
// # = ink outline, o = gold face, W = cream glint, r = sand rim/shadow.
const COIN_ICON = [
  "..###..",
  ".#rrr#.",
  "#rWWor#",
  "#rooor#",
  "#rooor#",
  ".#rrr#.",
  "..###..",
] as const;
const COIN_ICON_SIZE = COIN_ICON.length;

function drawCoinIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale = 1,
): void {
  for (let row = 0; row < COIN_ICON.length; row++) {
    const line = COIN_ICON[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === ".") continue;
      ctx.fillStyle =
        ch === "#"
          ? COLORS.ink
          : ch === "W"
            ? COLORS.cream
            : ch === "r"
              ? COLORS.sand
              : COLORS.gold;
      // Snap every pixel block to whole pixels (same as the pixel font) so
      // fractional scales like the 1.2x kill popup stay crisp and opaque.
      const px0 = Math.round(x + col * scale);
      const px1 = Math.max(px0 + 1, Math.round(x + (col + 1) * scale));
      const py0 = Math.round(y + row * scale);
      const py1 = Math.max(py0 + 1, Math.round(y + (row + 1) * scale));
      ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
    }
  }
}

function drawHudBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  color: string,
): void {
  // Frame
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x, y, w, h);

  // Fill
  const clamped = Math.min(1, Math.max(0, ratio));
  const fillW = Math.round((w - 2) * clamped);
  if (fillW > 0) {
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, fillW, h - 2);
    ctx.fillStyle = COLORS.white;
    ctx.fillRect(x + 1, y + 1, Math.max(1, fillW - 1), 1);
  }
}

/** Draws pixel text with a 1px outline on all sides (no drop shadow). */
function drawPixelTextOutlined(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  outline: string,
  scale = 1,
): void {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      drawPixelText(ctx, text, x + dx, y + dy, outline, null, scale);
    }
  }
  drawPixelText(ctx, text, x, y, color, null, scale);
}

/** Tiles covered by one minimap pixel, horizontally and vertically. */
const MINIMAP_TILE_PX = 2;
const MINIMAP_PAD = 2;
const MINIMAP_MARGIN = 7;
const MINIMAP_TOP = 6;

/**
 * Pre-renders the static translucent grayscale minimap (backing panel, frame
 * and terrain) once at startup. The player marker is drawn live on top.
 */
export function makeMinimap(level: Level): HTMLCanvasElement {
  const mapW = Math.ceil(level.width / MINIMAP_TILE_PX);
  const mapH = Math.ceil(level.height / MINIMAP_TILE_PX);
  const canvas = document.createElement("canvas");
  canvas.width = mapW + MINIMAP_PAD * 2;
  canvas.height = mapH + MINIMAP_PAD * 2;
  const ctx = canvas.getContext("2d")!;

  // Translucent dark backing with a thin gray frame.
  ctx.fillStyle = "rgba(12, 12, 12, 0.55)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(190, 190, 190, 0.3)";
  ctx.fillRect(0, 0, canvas.width, 1);
  ctx.fillRect(0, canvas.height - 1, canvas.width, 1);
  ctx.fillRect(0, 0, 1, canvas.height);
  ctx.fillRect(canvas.width - 1, 0, 1, canvas.height);

  // Terrain: each map pixel summarizes a 2x2 block of tiles, in grayscale.
  for (let py = 0; py < mapH; py++) {
    for (let px = 0; px < mapW; px++) {
      let solid = false;
      let oneway = false;
      for (let oy = 0; oy < MINIMAP_TILE_PX; oy++) {
        for (let ox = 0; ox < MINIMAP_TILE_PX; ox++) {
          const tile = tileAt(
            level,
            px * MINIMAP_TILE_PX + ox,
            py * MINIMAP_TILE_PX + oy,
          );
          if (tile === SOLID) solid = true;
          else if (tile === ONEWAY) oneway = true;
        }
      }
      if (solid) {
        ctx.fillStyle = "rgba(225, 225, 225, 0.78)";
      } else if (oneway) {
        ctx.fillStyle = "rgba(160, 160, 160, 0.68)";
      } else {
        continue;
      }
      ctx.fillRect(MINIMAP_PAD + px, MINIMAP_PAD + py, 1, 1);
    }
  }

  return canvas;
}

/**
 * Blits the pre-rendered minimap into the top-right corner and overlays a
 * bright marker for the player's position.
 */
function drawMinimap(
  ctx: CanvasRenderingContext2D,
  minimap: HTMLCanvasElement,
  level: Level,
  player: Player,
): void {
  const mapW = Math.ceil(level.width / MINIMAP_TILE_PX);
  const mapH = Math.ceil(level.height / MINIMAP_TILE_PX);
  const panelX = VIEW_W - MINIMAP_MARGIN - minimap.width;
  const panelY = MINIMAP_TOP;
  const mapX = panelX + MINIMAP_PAD;
  const mapY = panelY + MINIMAP_PAD;

  ctx.drawImage(minimap, panelX, panelY);

  // Warp portals: small ice dots with a dark outline.
  for (const portal of level.portals) {
    const px = Math.min(
      mapW - 2,
      Math.max(0, Math.floor((portal.x + portal.w / 2) / (TILE * MINIMAP_TILE_PX))),
    );
    const py = Math.min(
      mapH - 2,
      Math.max(0, Math.floor((portal.y + portal.h / 2) / (TILE * MINIMAP_TILE_PX))),
    );
    ctx.fillStyle = "rgba(10, 10, 10, 0.85)";
    ctx.fillRect(mapX + px - 1, mapY + py - 1, 4, 4);
    ctx.fillStyle = COLORS.ice;
    ctx.fillRect(mapX + px, mapY + py, 2, 2);
  }

  // Player marker: a 2x2 white dot with a dark outline, clamped to the map.
  const markerX = Math.min(
    mapW - 2,
    Math.max(0, Math.floor(player.x / (TILE * MINIMAP_TILE_PX)) - 1),
  );
  const markerY = Math.min(
    mapH - 2,
    Math.max(0, Math.floor(player.y / (TILE * MINIMAP_TILE_PX)) - 1),
  );
  ctx.fillStyle = "rgba(10, 10, 10, 0.85)";
  ctx.fillRect(mapX + markerX - 1, mapY + markerY - 1, 4, 4);
  ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
  ctx.fillRect(mapX + markerX, mapY + markerY, 2, 2);
}

/**
 * Draws the player's HP, mana and EXP bars in the top-left corner, the level
 * badge below the mana bar, and a translucent grayscale minimap top-right.
 * `levelUpAge` (seconds since the latest level-up, if any) makes the badge pop
 * and the EXP bar flash.
 */
export function drawHud(
  ctx: CanvasRenderingContext2D,
  player: Player,
  level: Level,
  minimap: HTMLCanvasElement,
  levelUpAge: number | null = null,
): void {
  const hp = Math.max(0, Math.round(player.health));
  const maxHp = Math.max(1, Math.round(player.maxHealth));
  const mana = Math.max(0, Math.round(player.mana));
  const maxMana = Math.max(1, Math.round(player.maxMana));
  const exp = Math.max(0, Math.round(player.exp));
  const maxExp = Math.max(1, player.expToNextLevel);
  const x = 7;
  const barW = 56;
  const barH = 7;
  const gap = 10;

  const textX = x + barW + 5;
  // Flash the mana bar red when a charge attempt is denied for lack of mana,
  // or bright cyan when a normal sword hit restores mana.
  const noManaFlash =
    player.noManaFlashTimer > 0 && Math.floor(player.noManaFlashTimer * 24) % 2 === 0;
  const manaGainFlash =
    !noManaFlash &&
    player.manaGainFlashTimer > 0 &&
    Math.floor(player.manaGainFlashTimer * 24) % 2 === 0;
  const manaColor = noManaFlash ? COLORS.wine : manaGainFlash ? COLORS.ice : COLORS.sky;
  const manaTextColor = noManaFlash ? COLORS.wine : manaGainFlash ? COLORS.ice : COLORS.white;
  const hpY = 7;
  const manaY = hpY + gap;
  drawHudBar(ctx, x, hpY, barW, barH, hp / maxHp, COLORS.wine);
  drawHudBar(ctx, x, manaY, barW, barH, mana / maxMana, manaColor);
  drawPixelText(
    ctx,
    `${formatCompactNumber(hp)}/${formatCompactNumber(maxHp)}`,
    textX,
    hpY + 1,
    COLORS.white,
  );
  drawPixelText(
    ctx,
    `${formatCompactNumber(mana)}/${formatCompactNumber(maxMana)}`,
    textX,
    manaY + 1,
    manaTextColor,
  );

  // EXP: a thin line across the bottom of the screen with the number inside it.
  const expBarW = VIEW_W - x * 2;
  const expBarH = 5;
  const expY = VIEW_H - expBarH - 3;
  const expRatio = Math.min(1, Math.max(0, exp / maxExp));
  const expFillW = Math.round((expBarW - 2) * expRatio);
  if (expFillW > 0) {
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(x + 1, expY + 1, expFillW, expBarH - 2);
  }
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x, expY, expBarW, 1);
  ctx.fillRect(x, expY + expBarH - 1, expBarW, 1);
  ctx.fillRect(x, expY + 1, 1, expBarH - 2);
  ctx.fillRect(x + expBarW - 1, expY + 1, 1, expBarH - 2);
  if (levelUpAge !== null && levelUpAge < LEVEL_UP.hudFlashTime) {
    const flash = 1 - levelUpAge / LEVEL_UP.hudFlashTime;
    ctx.fillStyle = `rgba(244, 244, 244, ${0.8 * flash})`;
    ctx.fillRect(x + 1, expY + 1, expBarW - 2, expBarH - 2);
  }
  const expText = `${formatCompactNumber(exp)}/${formatCompactNumber(maxExp)}`;
  drawPixelTextOutlined(
    ctx,
    expText,
    Math.round((VIEW_W - pixelTextWidth(expText)) / 2),
    expY,
    COLORS.white,
    COLORS.night,
  );

  // Level badge below the mana bar; flashes white on level-up.
  const levelText = `LV ${player.level}`;
  const pulse = levelUpAge !== null && levelUpAge < LEVEL_UP.hudPulseTime;
  const levelColor = pulse && levelUpAge < 0.12 ? COLORS.white : COLORS.gold;
  const levelX = x;
  const levelY = manaY + barH + 3;
  const levelDrawY = pulse ? levelY - 1 : levelY;
  drawPixelTextOutlined(
    ctx,
    levelText,
    levelX,
    levelDrawY,
    levelColor,
    COLORS.ink,
  );

  // Gold counter sits below the mana bar, to the right of the level badge.
  const goldX = levelX + pixelTextWidth(levelText) + 5;
  drawCoinIcon(ctx, goldX, levelDrawY - 1, 1);
  drawPixelTextOutlined(
    ctx,
    formatCompactNumber(player.gold),
    goldX + COIN_ICON_SIZE + 2,
    levelDrawY,
    COLORS.gold,
    COLORS.ink,
  );

  drawMinimap(ctx, minimap, level, player);
}

/** Devtools coordinate overlay: bottom-left badge showing the player's X/Y position. */
export function drawCoordOverlay(
  ctx: CanvasRenderingContext2D,
  playerX: number,
  playerY: number,
): void {
  const lines = [`X ${Math.round(playerX)}`, `Y ${Math.round(playerY)}`];
  const textW = Math.max(...lines.map((line) => pixelTextWidth(line)));
  const x = 7;
  const y = VIEW_H - 13 - 16;
  const w = textW + 8;
  const h = lines.length * 7 + 3;
  ctx.fillStyle = "rgba(26, 28, 44, 0.78)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
  lines.forEach((line, index) => {
    drawPixelText(ctx, line, x + 4, y + 3 + index * 7, COLORS.ice, COLORS.ink);
  });
}

// ----------------------------------------------------------- level-up fx ---

export interface LevelUpEffect {
  /** World-space center of the burst (the hero's body center when they levelled). */
  x: number;
  y: number;
  /** Seconds since the level-up started. */
  age: number;
  /** Level the hero reached. */
  level: number;
  /** Level before the level-up, for the count-up animation. */
  fromLevel: number;
  /** Max HP gained by this level-up (shown on the banner). */
  hpGain: number;
  /** Max mana gained by this level-up (shown on the banner). */
  manaGain: number;
  /** Integer seed so particles fly the same way every frame. */
  seed: number;
}

/**
 * Golden burst around the hero: expanding pixel shockwave rings, a flash cross
 * and a fan of sparkles. Call inside the camera-translated context.
 */
export function drawLevelUpWorld(ctx: CanvasRenderingContext2D, effects: LevelUpEffect[]): void {
  for (const effect of effects) {
    const age = effect.age;
    ctx.save();

    // Star-core flash for the first beat.
    if (age < 0.22) {
      const p = age / 0.22;
      const r = Math.round(4 + p * 12);
      ctx.globalAlpha = 1 - p;
      ctx.fillStyle = COLORS.white;
      ctx.fillRect(Math.round(effect.x) - r, Math.round(effect.y), r * 2 + 1, 1);
      ctx.fillRect(Math.round(effect.x), Math.round(effect.y) - r, 1, r * 2 + 1);
      ctx.fillStyle = COLORS.gold;
      const d = Math.round(r * 0.55);
      ctx.fillRect(Math.round(effect.x) - d, Math.round(effect.y) - d, 1, 1);
      ctx.fillRect(Math.round(effect.x) + d, Math.round(effect.y) - d, 1, 1);
      ctx.fillRect(Math.round(effect.x) - d, Math.round(effect.y) + d, 1, 1);
      ctx.fillRect(Math.round(effect.x) + d, Math.round(effect.y) + d, 1, 1);
    }

    // Two staggered shockwave rings made of chunky pixels.
    for (const [delay, color] of [
      [0, COLORS.gold],
      [0.08, COLORS.white],
    ] as const) {
      const t = age - delay;
      if (t < 0 || t >= LEVEL_UP.ringLife) continue;
      const p = t / LEVEL_UP.ringLife;
      const eased = 1 - (1 - p) ** 3;
      const radius = 5 + eased * 40;
      ctx.globalAlpha = (1 - p) * 0.9;
      ctx.fillStyle = color;
      const segments = 36;
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const px = Math.round(effect.x + Math.cos(a) * radius);
        const py = Math.round(effect.y + Math.sin(a) * radius);
        ctx.fillRect(px - 1, py - 1, 2, 2);
      }
    }

    // Radial sparkles that arc out, slow down and fall slightly.
    const colors = [COLORS.gold, COLORS.cream, COLORS.white, COLORS.ice];
    for (let i = 0; i < LEVEL_UP.particleCount; i++) {
      const life = 0.55 + hash(effect.seed + i, 11) * 0.5;
      if (age >= life) continue;
      const p = age / life;
      const angle = (i / LEVEL_UP.particleCount) * Math.PI * 2 + hash(effect.seed + i, 23) * 0.5;
      const speed = 32 + hash(effect.seed + i, 37) * 58;
      const drag = 1 - 0.3 * p;
      const px = Math.round(effect.x + Math.cos(angle) * speed * age * drag);
      const py = Math.round(effect.y + Math.sin(angle) * speed * age * drag + 0.5 * 90 * age * age);
      const size = hash(effect.seed + i, 53) < 0.35 ? 2 : 1;
      ctx.globalAlpha = 1 - p * p;
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(px, py, size, size);
    }
    ctx.restore();
  }
}

/**
 * Screen-space level-up celebration: a golden flash and a bouncy "LEVEL UP!"
 * banner with a count-up level number and the max HP/mana gained. Draw after
 * the HUD.
 */
export function drawLevelUpOverlay(ctx: CanvasRenderingContext2D, effects: LevelUpEffect[]): void {
  for (const effect of effects) {
    const age = effect.age;
    if (age >= LEVEL_UP.duration) continue;

    // Brief golden wash over the whole screen.
    if (age < 0.22) {
      ctx.save();
      ctx.globalAlpha = 0.28 * (1 - age / 0.22);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.restore();
    }

    const fadeStart = LEVEL_UP.duration - LEVEL_UP.fadeTime;
    const fade = age > fadeStart ? Math.max(0, 1 - (age - fadeStart) / LEVEL_UP.fadeTime) : 1;
    const fadeSlide = age > fadeStart ? -Math.round((1 - fade) * 6) : 0;
    ctx.save();
    ctx.globalAlpha = fade;

    // Title slides/bounces in at 20% larger than the normal pixel text.
    const textScale = LEVEL_UP.textScale;
    const pop = Math.min(1, age / LEVEL_UP.bannerPopTime);
    const bounce = Math.round((1 - pop) ** 3 * -8);
    const title = "LEVEL UP!";
    const titleX = Math.round((VIEW_W - pixelTextWidth(title, textScale)) / 2);
    const titleY = 43 + bounce + fadeSlide;
    const titleColor = age < 0.12 ? COLORS.white : COLORS.gold;
    drawPixelText(ctx, title, titleX + 1, titleY + 1, COLORS.shadow, null, textScale);
    drawPixelText(ctx, title, titleX, titleY, titleColor, null, textScale);

    // Level number counts up from the old level to the new one.
    const countT = Math.min(
      1,
      Math.max(0, (age - LEVEL_UP.countUpDelay) / LEVEL_UP.countUpTime),
    );
    const easedCount = 1 - (1 - countT) ** 3;
    const shownLevel = Math.round(
      effect.fromLevel + (effect.level - effect.fromLevel) * easedCount,
    );
    const lvText = `LV ${shownLevel}`;
    const lvX = Math.round((VIEW_W - pixelTextWidth(lvText)) / 2);
    const lvY = 55 + fadeSlide;
    const lvColor = age < 0.24 ? COLORS.white : COLORS.ice;
    drawPixelText(ctx, lvText, lvX, lvY, lvColor, COLORS.shadow);

    // Stat gains slide up beneath the level number.
    const statT = Math.min(1, Math.max(0, (age - 0.28) / 0.22));
    if (statT > 0) {
      const statSlide = Math.round((1 - statT) * 6);
      const lines: { text: string; color: string }[] = [];
      if (effect.hpGain > 0) {
        lines.push({ text: `MAX HP +${formatCompactNumber(effect.hpGain)}`, color: COLORS.ember });
      }
      if (effect.manaGain > 0) {
        lines.push({ text: `MAX MANA +${formatCompactNumber(effect.manaGain)}`, color: COLORS.sky });
      }
      ctx.globalAlpha = fade * statT;
      lines.forEach((line, index) => {
        const lineX = Math.round((VIEW_W - pixelTextWidth(line.text)) / 2);
        const lineY = 65 + index * 8 + statSlide + fadeSlide;
        drawPixelText(ctx, line.text, lineX, lineY, line.color, COLORS.shadow);
      });
      ctx.globalAlpha = fade;
    }
    ctx.restore();
  }
}

// -------------------------------------------------------- character menu ---

export type CharacterMenuTab = "character" | "audio" | "about";

/** Tabs shown along the top of the pause menu, in order. */
export const CHARACTER_MENU_TABS: readonly { id: CharacterMenuTab; label: string }[] = [
  { id: "character", label: "STATS" },
  { id: "audio", label: "AUDIO" },
  { id: "about", label: "ABOUT" },
];

const CHARACTER_MENU_PANEL = {
  w: 250,
  h: 140,
  padX: 10,
  tabTop: 31,
  tabH: 14,
  tabGap: 4,
  contentTop: 52,
  footerInset: 23,
} as const;

interface CharacterMenuStatRow {
  label: string;
  value: string;
  color: string;
}

const CHARACTER_MENU_STAT_BUILDERS: readonly ((player: Player) => CharacterMenuStatRow)[] = [
  (player) => ({ label: "LEVEL", value: `${player.level}`, color: COLORS.gold }),
  (player) => {
    const hp = Math.max(0, Math.round(player.health));
    const maxHp = Math.max(1, Math.round(player.maxHealth));
    return {
      label: "HP",
      value: `${formatCompactNumber(hp)}/${formatCompactNumber(maxHp)}`,
      color: COLORS.ember,
    };
  },
  (player) => {
    const mana = Math.max(0, Math.round(player.mana));
    const maxMana = Math.max(1, Math.round(player.maxMana));
    return {
      label: "MANA",
      value: `${formatCompactNumber(mana)}/${formatCompactNumber(maxMana)}`,
      color: COLORS.sky,
    };
  },
  (player) => {
    const exp = Math.max(0, Math.round(player.exp));
    const maxExp = Math.max(1, player.expToNextLevel);
    return {
      label: "EXP",
      value: `${formatCompactNumber(exp)}/${formatCompactNumber(maxExp)}`,
      color: COLORS.gold,
    };
  },
  (player) => ({
    label: "GOLD",
    value: formatCompactNumber(player.gold),
    color: COLORS.gold,
  }),
  (player) => ({
    label: "SWORD DAMAGE",
    value: ATTACK.combo
      .map((hit) => formatCompactNumber(Math.floor(player.baseAttackDamage * hit.damageMultiplier)))
      .join("/"),
    color: COLORS.cream,
  }),
  (player) => ({
    label: "CHARGE DAMAGE",
    value: [
      formatCompactNumber(Math.floor(player.baseAttackDamage * CHARGE_ATTACK.damageMultiplier)),
      formatCompactNumber(Math.floor(player.baseAttackDamage * CHARGE_ATTACK.strongDamageMultiplier)),
    ].join("/"),
    color: COLORS.gold,
  }),
  (player) => ({ label: "MONSTER KILLS", value: `${player.kills}`, color: COLORS.ice }),
];

export const CHARACTER_MENU_STATS_ROW_COUNT = CHARACTER_MENU_STAT_BUILDERS.length;
export const CHARACTER_MENU_STATS_VISIBLE_ROWS = 5;

/** Keeps the stats-list scroll offset within the scrollable row range. */
export function clampCharacterMenuStatsScroll(scroll: number): number {
  const max = Math.max(0, CHARACTER_MENU_STATS_ROW_COUNT - CHARACTER_MENU_STATS_VISIBLE_ROWS);
  return Math.min(Math.max(0, Math.round(scroll)), max);
}

// 9x7 muted-speaker icon shown on the audio buttons.
const MUTED_SPEAKER_ICON = [
  "...#.....",
  "..##.#.#.",
  "###...#..",
  "###..#.#.",
  "###...#..",
  "..##.#.#.",
  "...#.....",
];

/** Screen-space rectangles of the pause-menu tabs (for mouse hit-testing). */
export function characterMenuTabRects(): Rect[] {
  const { w, h, padX, tabTop, tabH, tabGap } = CHARACTER_MENU_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);
  const tabW = Math.floor(
    (w - padX * 2 - tabGap * (CHARACTER_MENU_TABS.length - 1)) / CHARACTER_MENU_TABS.length,
  );
  return CHARACTER_MENU_TABS.map((_, index) => ({
    x: x + padX + index * (tabW + tabGap),
    y: y + tabTop,
    w: tabW,
    h: tabH,
  }));
}

const CHARACTER_MENU_RESET_BUTTON = {
  w: 104,
  h: 20,
  gap: 8,
} as const;

/** About-tab layout: reset button above the creator credit text. */
function characterMenuAboutLayout(): { creditTop: number; reset: Rect } {
  const { w, h } = CHARACTER_MENU_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);
  const contentTopY = y + CHARACTER_MENU_PANEL.contentTop;
  const footerLineY = y + h - CHARACTER_MENU_PANEL.footerInset;
  const creditH = 5 + 6 + 5 * 2;
  const totalH = CHARACTER_MENU_RESET_BUTTON.h + CHARACTER_MENU_RESET_BUTTON.gap + creditH;
  const groupTop = contentTopY + Math.round((footerLineY - contentTopY - totalH) / 2);
  const reset: Rect = {
    x: x + Math.round((w - CHARACTER_MENU_RESET_BUTTON.w) / 2),
    y: groupTop,
    w: CHARACTER_MENU_RESET_BUTTON.w,
    h: CHARACTER_MENU_RESET_BUTTON.h,
  };
  return {
    creditTop: reset.y + reset.h + CHARACTER_MENU_RESET_BUTTON.gap,
    reset,
  };
}

/** Screen-space rectangle of the About tab's reset-character button. */
export function characterMenuResetRect(): Rect {
  return characterMenuAboutLayout().reset;
}

/** Draws the Tab pause menu over a dimmed game view. */
export function drawCharacterMenu(
  ctx: CanvasRenderingContext2D,
  player: Player,
  activeTab: CharacterMenuTab = "character",
  hoveredTab = -1,
  statsScroll = 0,
  resetHovered = false,
): void {
  // Dim the paused game behind the menu.
  ctx.fillStyle = "rgba(26, 28, 44, 0.78)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  const { w, h } = CHARACTER_MENU_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);

  // Drop shadow, then a dark / gold / dark pixel frame around a night-blue panel.
  ctx.fillStyle = "rgba(14, 15, 26, 0.6)";
  ctx.fillRect(x - 1, y + 1, w + 6, h + 6);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x, y, w, h);

  // Title.
  const title = "PAUSED";
  const titleScale = 2;
  const titleX = x + Math.round((w - pixelTextWidth(title, titleScale)) / 2);
  const titleY = y + 9;
  drawPixelText(ctx, title, titleX, titleY, COLORS.gold, COLORS.ink, titleScale);

  // Header divider with a small gold diamond in the middle.
  const cx = x + w / 2;
  const headerLineY = y + 27;
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 12, headerLineY, w / 2 - 17, 1);
  ctx.fillRect(cx + 4, headerLineY, w / 2 - 17, 1);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(cx - 2, headerLineY, 4, 1);
  ctx.fillRect(cx - 1, headerLineY - 1, 2, 3);

  // Tab strip (arrow keys / click to switch).
  characterMenuTabRects().forEach((rect, index) => {
    const tab = CHARACTER_MENU_TABS[index];
    const active = tab.id === activeTab;
    const hovered = index === hoveredTab;
    ctx.fillStyle = COLORS.ink;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = active ? COLORS.dusk : hovered ? COLORS.steel : COLORS.ink;
    ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
    ctx.fillStyle = active ? COLORS.gold : hovered ? COLORS.sky : COLORS.steel;
    ctx.fillRect(rect.x + 1, rect.y, rect.w - 2, active ? 2 : 1);
    const labelY = rect.y + Math.round((rect.h - 5) / 2);
    drawPixelText(
      ctx,
      tab.label,
      rect.x + Math.round((rect.w - pixelTextWidth(tab.label)) / 2),
      labelY,
      active || hovered ? COLORS.white : COLORS.slate,
      COLORS.ink,
    );
  });

  const footerLineY = y + h - CHARACTER_MENU_PANEL.footerInset;
  const contentTopY = y + CHARACTER_MENU_PANEL.contentTop;

  if (activeTab === "character") {
    const rows = CHARACTER_MENU_STAT_BUILDERS.map((build) => build(player));

    // Single-column stats list with a compact scrollable viewport.
    const rowGap = 12;
    const statsX = x + 12;
    const statsW = w - 24;
    const labelX = statsX + 15;
    const valueRight = statsX + statsW - 7;
    const visibleRows = Math.min(CHARACTER_MENU_STATS_VISIBLE_ROWS, rows.length);
    const blockH = (visibleRows - 1) * rowGap + 11;
    const bandTop = contentTopY + Math.round((footerLineY - contentTopY - blockH) / 2);
    const rowsTop = bandTop + 3;
    const maxScroll = Math.max(0, rows.length - visibleRows);
    const scroll = Math.min(clampCharacterMenuStatsScroll(statsScroll), maxScroll);

    for (let visibleIndex = 0; visibleIndex < visibleRows; visibleIndex++) {
      const rowIndex = scroll + visibleIndex;
      const row = rows[rowIndex];
      if (!row) break;
      const rowY = rowsTop + visibleIndex * rowGap;
      // Subtle dark band behind each row.
      ctx.fillStyle = "rgba(26, 28, 44, 0.55)";
      ctx.fillRect(statsX, rowY - 3, statsW, 11);
      // Colored marker + label + right-aligned value.
      ctx.fillStyle = row.color;
      ctx.fillRect(statsX + 7, rowY + 1, 3, 3);
      drawPixelText(ctx, row.label, labelX, rowY, COLORS.mist);
      drawPixelText(ctx, row.value, valueRight - pixelTextWidth(row.value), rowY, row.color);
    }

    if (maxScroll > 0) {
      // Scrollbar thumb beside the stats list.
      const trackX = x + w - 8;
      ctx.fillStyle = COLORS.ink;
      ctx.fillRect(trackX, bandTop, 3, blockH);
      const thumbH = Math.max(12, Math.round((blockH * visibleRows) / rows.length));
      const thumbY = bandTop + Math.round((blockH - thumbH) * (scroll / maxScroll));
      ctx.fillStyle = COLORS.steel;
      ctx.fillRect(trackX, thumbY, 3, thumbH);

      // Mini up/down arrow indicators above and below the scrollbar.
      const drawScrollArrow = (arrowY: number, up: boolean, enabled: boolean): void => {
        ctx.fillStyle = enabled ? COLORS.mist : COLORS.steel;
        // Triangle: narrow tip row and 3px-wide base row.
        const tipY = up ? arrowY : arrowY + 1;
        const baseY = up ? arrowY + 1 : arrowY;
        ctx.fillRect(trackX + 1, tipY, 1, 1);
        ctx.fillRect(trackX, baseY, 3, 1);
      };
      drawScrollArrow(bandTop - 3, true, scroll > 0);
      drawScrollArrow(bandTop + blockH, false, scroll < maxScroll);
    }
  } else if (activeTab === "audio") {
    // Audio tab: placeholder mute buttons, stacked and centered.
    const audioW = 104;
    const audioX = x + Math.round((w - audioW) / 2);
    const buttons = ["MUTE SOUND", "MUTE MUSIC"];
    const btnH = 23;
    const btnGap = 8;
    const groupH = buttons.length * btnH + (buttons.length - 1) * btnGap;
    const groupTop = contentTopY + Math.round((footerLineY - contentTopY - groupH) / 2);
    buttons.forEach((label, index) => {
      const btnY = groupTop + index * (btnH + btnGap);
      // Drop shadow, outline and beveled dusk-blue button face.
      ctx.fillStyle = "rgba(14, 15, 26, 0.55)";
      ctx.fillRect(audioX + 2, btnY + 2, audioW, btnH);
      ctx.fillStyle = COLORS.ink;
      ctx.fillRect(audioX - 1, btnY - 1, audioW + 2, btnH + 2);
      ctx.fillStyle = COLORS.dusk;
      ctx.fillRect(audioX, btnY, audioW, btnH);
      ctx.fillStyle = COLORS.sky;
      ctx.fillRect(audioX, btnY, audioW, 1);
      ctx.fillRect(audioX, btnY, 1, btnH);
      ctx.fillStyle = COLORS.night;
      ctx.fillRect(audioX, btnY + btnH - 1, audioW, 1);
      ctx.fillRect(audioX + audioW - 1, btnY, 1, btnH);

      // Centered muted-speaker icon + label. These buttons are visual placeholders for now.
      const iconW = 9;
      const iconGap = 4;
      const contentW = iconW + iconGap + pixelTextWidth(label);
      const contentX = audioX + Math.round((audioW - contentW) / 2);
      const iconY = btnY + Math.round((btnH - MUTED_SPEAKER_ICON.length) / 2);
      ctx.fillStyle = COLORS.gold;
      MUTED_SPEAKER_ICON.forEach((line, row) => {
        for (let col = 0; col < line.length; col++) {
          if (line[col] === "#") ctx.fillRect(contentX + col, iconY + row, 1, 1);
        }
      });
      drawPixelText(ctx, label, contentX + iconW + iconGap, btnY + Math.round((btnH - 5) / 2), COLORS.white);
    });
  } else {
    // About tab: reset-character button centered above the creator credit.
    const madeBy = "MADE BY";
    const author = "THISFLOAT";
    const authorScale = 2;
    const about = characterMenuAboutLayout();
    const madeByY = about.creditTop;
    const authorY = madeByY + 5 + 6;
    const madeByX = x + Math.round((w - pixelTextWidth(madeBy)) / 2);
    const madeByRight = madeByX + pixelTextWidth(madeBy);
    ctx.fillStyle = COLORS.steel;
    ctx.fillRect(x + 32, madeByY + 2, madeByX - 6 - (x + 32), 1);
    ctx.fillRect(madeByRight + 6, madeByY + 2, x + w - 32 - (madeByRight + 6), 1);
    drawPixelText(ctx, madeBy, madeByX, madeByY, COLORS.slate);
    drawPixelText(
      ctx,
      author,
      x + Math.round((w - pixelTextWidth(author, authorScale)) / 2),
      authorY,
      COLORS.gold,
      COLORS.ink,
      authorScale,
    );

    // Reset-character button, styled with a wine/ember danger accent.
    const btn = about.reset;
    ctx.fillStyle = "rgba(14, 15, 26, 0.55)";
    ctx.fillRect(btn.x + 2, btn.y + 2, btn.w, btn.h);
    ctx.fillStyle = COLORS.ink;
    ctx.fillRect(btn.x - 1, btn.y - 1, btn.w + 2, btn.h + 2);
    ctx.fillStyle = resetHovered ? COLORS.wine : COLORS.dusk;
    ctx.fillRect(btn.x, btn.y, btn.w, btn.h);
    ctx.fillStyle = resetHovered ? COLORS.gold : COLORS.ember;
    ctx.fillRect(btn.x, btn.y, btn.w, 1);
    ctx.fillRect(btn.x, btn.y, 1, btn.h);
    ctx.fillStyle = COLORS.night;
    ctx.fillRect(btn.x, btn.y + btn.h - 1, btn.w, 1);
    ctx.fillRect(btn.x + btn.w - 1, btn.y, 1, btn.h);
    const resetLabel = "RESET CHARACTER";
    drawPixelText(
      ctx,
      resetLabel,
      btn.x + Math.round((btn.w - pixelTextWidth(resetLabel)) / 2),
      btn.y + Math.round((btn.h - 5) / 2),
      COLORS.white,
      COLORS.ink,
    );
  }

  // Footer divider + navigation / close hint.
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 12, footerLineY, w - 24, 1);
  const hint =
    activeTab === "about"
      ? "LEFT/RIGHT: TABS  ENTER: RESET  TAB/ESC: CLOSE"
      : "LEFT/RIGHT: TABS  UP/DOWN: SCROLL  TAB/ESC: CLOSE";
  const hintY = y + h - 16;
  drawPixelText(ctx, hint, x + Math.round((w - pixelTextWidth(hint)) / 2), hintY, COLORS.slate);
}

// ------------------------------------------------------------ devtools panel ---

/** Layout for the devtools panel: a full-width map dropdown above a two-column item grid. */
const DEVTOOLS_PANEL = {
  w: 272,
  h: 174,
  cols: 2,
  rows: 7,
  padX: 10,
  dropdownTop: 24,
  gridTop: 43,
  btnH: 13,
  colGap: 6,
  rowGap: 3,
} as const;

/** Number of item slots visible at once (two columns x seven rows). */
export const DEVTOOLS_VISIBLE_ITEMS = DEVTOOLS_PANEL.cols * DEVTOOLS_PANEL.rows;

export interface DevtoolsButtonRect extends Rect {
  /** Zero-based item index in the full devtools item list. */
  index: number;
}

export interface DevtoolsMapSelectState {
  /** Map labels in selection order. */
  options: readonly string[];
  /** Index of the currently active map. */
  selectedIndex: number;
  /** True while the dropdown field is the keyboard-selected control. */
  focused: boolean;
  /** True while the mouse hovers the closed dropdown field. */
  hovered: boolean;
  /** True while the option list is expanded. */
  open: boolean;
  /** Index of the highlighted option while open. */
  highlightedIndex: number;
}

/** Screen-space rectangle of the map select dropdown field. */
export function devtoolsMapSelectRect(): Rect {
  const { w, h, padX, dropdownTop, btnH } = DEVTOOLS_PANEL;
  return {
    x: Math.round((VIEW_W - w) / 2) + padX,
    y: Math.round((VIEW_H - h) / 2) + dropdownTop,
    w: w - padX * 2,
    h: btnH,
  };
}

/** Screen-space rectangles of the expanded map options, listed below the field. */
export function devtoolsMapOptionRects(optionCount: number): Rect[] {
  const field = devtoolsMapSelectRect();
  const gap = 2;
  return Array.from({ length: optionCount }, (_, index) => ({
    x: field.x,
    y: field.y + field.h + gap + index * field.h,
    w: field.w,
    h: field.h,
  }));
}

/** Screen-space rectangles of the visible devtools buttons (for mouse hit-testing). */
export function devtoolsButtonRects(itemCount: number, scrollRow: number): DevtoolsButtonRect[] {
  const { w, h, cols, rows, padX, gridTop, btnH, colGap, rowGap } = DEVTOOLS_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);
  const btnW = Math.floor((w - padX * 2 - colGap * (cols - 1)) / cols);
  const rowH = btnH + rowGap;
  const rects: DevtoolsButtonRect[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const index = (scrollRow + row) * cols + col;
      if (index >= itemCount) return rects;
      rects.push({
        index,
        x: x + padX + col * (btnW + colGap),
        y: y + gridTop + row * rowH,
        w: btnW,
        h: btnH,
      });
    }
  }
  return rects;
}

/**
 * Clamp the scroll row so the selected item stays visible inside the grid
 * window. Call after moving the selection.
 */
export function clampDevtoolsScroll(
  selectedIndex: number,
  itemCount: number,
  scrollRow: number,
): number {
  const totalRows = Math.ceil(itemCount / DEVTOOLS_PANEL.cols);
  const maxScroll = Math.max(0, totalRows - DEVTOOLS_PANEL.rows);
  const selectedRow = Math.floor(selectedIndex / DEVTOOLS_PANEL.cols);
  let scroll = Math.min(Math.max(0, scrollRow), maxScroll);
  if (selectedRow < scroll) scroll = selectedRow;
  else if (selectedRow >= scroll + DEVTOOLS_PANEL.rows) {
    scroll = selectedRow - DEVTOOLS_PANEL.rows + 1;
  }
  return Math.min(Math.max(0, scroll), maxScroll);
}

/** Draws a panel control box: dark fill with a 1px pixel border. */
function drawDevtoolsBox(ctx: CanvasRenderingContext2D, rect: Rect, active: boolean): void {
  const right = rect.x + rect.w - 1;
  const bottom = rect.y + rect.h - 1;
  ctx.fillStyle = active ? COLORS.steel : COLORS.ink;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.fillStyle = active ? COLORS.mist : COLORS.steel;
  ctx.fillRect(rect.x, rect.y, rect.w, 1);
  ctx.fillRect(rect.x, bottom, rect.w, 1);
  ctx.fillRect(rect.x, rect.y, 1, rect.h);
  ctx.fillRect(right, rect.y, 1, rect.h);
}

/**
 * Draws the M devtools panel over a dimmed paused game: a map select dropdown on
 * top and compact two-column items below. `selectedIndex` is 0 for the map
 * dropdown and `itemIndex + 1` for grid items.
 */
export function drawDevtoolsPanel(
  ctx: CanvasRenderingContext2D,
  player: Player,
  items: readonly { label: string }[],
  selectedIndex: number,
  hoverIndex: number,
  scrollRow: number,
  mapSelect: DevtoolsMapSelectState,
): void {
  ctx.fillStyle = "rgba(26, 28, 44, 0.78)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  const { w, h, rows } = DEVTOOLS_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);

  // Drop shadow, then a muted steel / ink pixel frame around a night-blue panel.
  ctx.fillStyle = "rgba(14, 15, 26, 0.6)";
  ctx.fillRect(x - 1, y + 1, w + 6, h + 6);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x, y, w, h);

  // Small muted two-line header: title + live EXP above the level stats.
  drawPixelText(ctx, "DEVTOOLS", x + 10, y + 6, COLORS.slate);
  const hp = Math.max(0, Math.round(player.health));
  const maxHp = Math.max(1, Math.round(player.maxHealth));
  const mana = Math.max(0, Math.round(player.mana));
  const maxMana = Math.max(1, Math.round(player.maxMana));
  const exp = Math.max(0, Math.round(player.exp));
  const maxExp = Math.max(1, player.expToNextLevel);
  const expStats = `EXP ${formatCompactNumber(exp)}/${formatCompactNumber(maxExp)}`;
  drawPixelText(ctx, expStats, x + w - 10 - pixelTextWidth(expStats), y + 6, COLORS.gold);
  const stats =
    `LV ${player.level}  HP ${formatCompactNumber(hp)}/${formatCompactNumber(maxHp)}` +
    `  MANA ${formatCompactNumber(mana)}/${formatCompactNumber(maxMana)}` +
    `  DMG ${formatCompactNumber(player.baseAttackDamage)}`;
  drawPixelText(ctx, stats, x + w - 10 - pixelTextWidth(stats), y + 13, COLORS.mist);

  // Header divider.
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 10, y + 21, w - 20, 1);

  // Full-width map select dropdown field.
  const field = devtoolsMapSelectRect();
  const fieldActive = mapSelect.focused || mapSelect.hovered || mapSelect.open;
  drawDevtoolsBox(ctx, field, fieldActive);
  const mapLabel = mapSelect.options[mapSelect.selectedIndex] ?? "MAP";
  drawPixelText(
    ctx,
    mapLabel,
    field.x + 5,
    field.y + Math.round((field.h - 5) / 2),
    fieldActive ? COLORS.white : COLORS.mist,
    COLORS.ink,
  );
  // Small down-caret on the right side of the field.
  const caretX = field.x + field.w - 11;
  const caretY = field.y + Math.round(field.h / 2) - 1;
  ctx.fillStyle = fieldActive ? COLORS.white : COLORS.mist;
  ctx.fillRect(caretX, caretY, 5, 1);
  ctx.fillRect(caretX + 1, caretY + 1, 3, 1);
  ctx.fillRect(caretX + 2, caretY + 2, 1, 1);

  // Compact two-column item grid (scrolled by row when there are many items).
  devtoolsButtonRects(items.length, scrollRow).forEach((btn) => {
    const active = btn.index + 1 === selectedIndex || btn.index === hoverIndex;
    drawDevtoolsBox(ctx, btn, active);
    const label = items[btn.index]?.label ?? "";
    drawPixelText(
      ctx,
      label,
      btn.x + 5,
      btn.y + Math.round((btn.h - 5) / 2),
      active ? COLORS.white : COLORS.mist,
      COLORS.ink,
    );
  });

  // Expanded map options overlay the grid below the field so they stay legible.
  if (mapSelect.open) {
    const options = devtoolsMapOptionRects(mapSelect.options.length);
    const firstOption = options[0];
    if (firstOption) {
      const lastOption = options[options.length - 1];
      ctx.fillStyle = COLORS.ink;
      ctx.fillRect(
        firstOption.x - 1,
        firstOption.y - 1,
        field.w + 2,
        lastOption.y + lastOption.h - firstOption.y + 2,
      );
    }
    options.forEach((option, index) => {
      const highlighted = index === mapSelect.highlightedIndex;
      const current = index === mapSelect.selectedIndex;
      drawDevtoolsBox(ctx, option, highlighted);
      drawPixelText(
        ctx,
        mapSelect.options[index] ?? "",
        option.x + 5,
        option.y + Math.round((option.h - 5) / 2),
        highlighted ? COLORS.white : current ? COLORS.gold : COLORS.mist,
        COLORS.ink,
      );
    });
  }

  // Footer divider + muted hints (with a scroll hint when the grid overflows).
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 10, y + h - 17, w - 20, 1);
  const overflows = items.length > rows * DEVTOOLS_PANEL.cols;
  const hint = mapSelect.open
    ? "UP/DOWN CHOOSE  ENTER SELECT  ESC CLOSE"
    : overflows
      ? "ENTER APPLY  UP/DOWN SCROLL  M/ESC CLOSE"
      : "ENTER/CLICK APPLY  M/ESC CLOSE";
  drawPixelText(
    ctx,
    hint,
    x + Math.round((w - pixelTextWidth(hint)) / 2),
    y + h - 12,
    COLORS.slate,
  );
}

// -------------------------------------------------------------- game over ---

export interface GameOverStats {
  /** Map label (e.g. "PLAINS 1") where the hero fell. */
  mapName: string;
  level: number;
  kills: number;
  /** Total EXP collected this session. */
  expEarned: number;
  /** Total damage dealt to enemies this session. */
  damageDealt: number;
  /** Seconds of active play before falling. */
  timePlayed: number;
}

const GAME_OVER_PANEL = {
  w: 220,
  h: 170,
  btnW: 120,
  btnH: 23,
} as const;

// 13x14 pixel skull shown at the top of the game over panel.
const SKULL_ICON = [
  "...#######...",
  "..#########..",
  ".###########.",
  "#############",
  "###..###..###",
  "###..###..###",
  "#############",
  "#####.#.#####",
  ".#####.#####.",
  "..#########..",
  "...#######...",
  "...#.#.#.#...",
  "...#.#.#.#...",
  "....#####....",
];

/** Screen-space rectangle of the game over respawn button (for mouse hit-testing). */
export function gameOverRespawnRect(): Rect {
  const { w, h, btnW, btnH } = GAME_OVER_PANEL;
  return {
    x: Math.round((VIEW_W - w) / 2) + Math.round((w - btnW) / 2),
    y: Math.round((VIEW_H - h) / 2) + h - 34,
    w: btnW,
    h: btnH,
  };
}

/**
 * Draws the game over overlay over the dimmed, frozen scene: a skull, title,
 * run stats and a RESPAWN button. `age` drives the fade/slide-in animation;
 * `respawnHovered` highlights the button under the mouse.
 */
export function drawGameOver(
  ctx: CanvasRenderingContext2D,
  stats: GameOverStats,
  age: number,
  respawnHovered: boolean,
): void {
  const fade = Math.min(1, Math.max(0, age / 0.3));

  // Dim + faint wine wash over the frozen game behind the panel.
  ctx.fillStyle = `rgba(26, 28, 44, ${0.82 * fade})`;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.fillStyle = `rgba(177, 62, 83, ${0.08 * fade})`;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  const { w, h } = GAME_OVER_PANEL;
  const x = Math.round((VIEW_W - w) / 2);
  const y = Math.round((VIEW_H - h) / 2);
  const pop = Math.min(1, Math.max(0, age / 0.25));
  const slide = Math.round((1 - pop) ** 3 * -8);

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(0, slide);

  // Drop shadow, then an ink / wine / ink pixel frame around a night-blue panel.
  ctx.fillStyle = "rgba(14, 15, 26, 0.6)";
  ctx.fillRect(x - 1, y + 1, w + 6, h + 6);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.fillStyle = COLORS.wine;
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(x, y, w, h);

  // Skull icon with an ink drop shadow, 2x scale.
  const skullScale = 2;
  const skullW = SKULL_ICON[0].length * skullScale;
  const skullX = x + Math.round((w - skullW) / 2);
  const skullY = y + 8;
  const skullColor = age < 0.12 ? COLORS.white : COLORS.mist;
  for (const [ox, oy, color] of [
    [skullScale, skullScale, COLORS.ink],
    [0, 0, skullColor],
  ] as const) {
    ctx.fillStyle = color;
    SKULL_ICON.forEach((line, row) => {
      for (let col = 0; col < line.length; col++) {
        if (line[col] === "#") {
          ctx.fillRect(
            skullX + col * skullScale + ox,
            skullY + row * skullScale + oy,
            skullScale,
            skullScale,
          );
        }
      }
    });
  }

  // Title.
  const title = "GAME OVER";
  const titleScale = 2;
  const titleX = x + Math.round((w - pixelTextWidth(title, titleScale)) / 2);
  const titleY = y + 41;
  drawPixelText(ctx, title, titleX + 1, titleY + 1, COLORS.shadow, null, titleScale);
  drawPixelText(
    ctx,
    title,
    titleX,
    titleY,
    age < 0.12 ? COLORS.white : COLORS.ember,
    null,
    titleScale,
  );

  // Header divider with a small ember diamond in the middle.
  const cx = x + w / 2;
  const headerLineY = y + 56;
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 14, headerLineY, w / 2 - 19, 1);
  ctx.fillRect(cx + 5, headerLineY, w / 2 - 19, 1);
  ctx.fillStyle = COLORS.ember;
  ctx.fillRect(cx - 2, headerLineY, 4, 1);
  ctx.fillRect(cx - 1, headerLineY - 1, 2, 3);

  const seconds = Math.max(0, Math.floor(stats.timePlayed));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const timeText = `${mins}:${secs.toString().padStart(2, "0")}`;
  const rows: { label: string; value: string; color: string }[] = [
    { label: "MAP", value: stats.mapName, color: COLORS.sky },
    { label: "LEVEL", value: `${stats.level}`, color: COLORS.gold },
    { label: "MONSTER KILLS", value: `${stats.kills}`, color: COLORS.ice },
    { label: "EXP EARNED", value: formatCompactNumber(stats.expEarned), color: COLORS.gold },
    { label: "DAMAGE DEALT", value: formatCompactNumber(stats.damageDealt), color: COLORS.ember },
    { label: "TIME PLAYED", value: timeText, color: COLORS.cream },
  ];

  // Stat rows: colored marker + label on the left, right-aligned value.
  const statsW = 172;
  const statsX = x + Math.round((w - statsW) / 2);
  const labelX = statsX + 15;
  const valueRight = statsX + statsW - 7;
  const rowsTop = y + 64;
  const rowGap = 11;
  rows.forEach((row, index) => {
    const rowY = rowsTop + index * rowGap;
    ctx.fillStyle = "rgba(26, 28, 44, 0.55)";
    ctx.fillRect(statsX, rowY - 2, statsW, 10);
    ctx.fillStyle = row.color;
    ctx.fillRect(statsX + 7, rowY + 1, 3, 3);
    drawPixelText(ctx, row.label, labelX, rowY, COLORS.mist);
    drawPixelText(ctx, row.value, valueRight - pixelTextWidth(row.value), rowY, row.color);
  });

  // Footer divider.
  ctx.fillStyle = COLORS.steel;
  ctx.fillRect(x + 14, y + h - 39, w - 28, 1);

  // RESPAWN button.
  const btn = gameOverRespawnRect();
  ctx.fillStyle = "rgba(14, 15, 26, 0.55)";
  ctx.fillRect(btn.x + 2, btn.y + 2, btn.w, btn.h);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(btn.x - 1, btn.y - 1, btn.w + 2, btn.h + 2);
  ctx.fillStyle = respawnHovered ? COLORS.sky : COLORS.dusk;
  ctx.fillRect(btn.x, btn.y, btn.w, btn.h);
  ctx.fillStyle = respawnHovered ? COLORS.gold : COLORS.sky;
  ctx.fillRect(btn.x, btn.y, btn.w, 1);
  ctx.fillRect(btn.x, btn.y, 1, btn.h);
  ctx.fillStyle = COLORS.night;
  ctx.fillRect(btn.x, btn.y + btn.h - 1, btn.w, 1);
  ctx.fillRect(btn.x + btn.w - 1, btn.y, 1, btn.h);
  const label = "RESPAWN";
  const labelScale = 2;
  const btnLabelX = btn.x + Math.round((btn.w - pixelTextWidth(label, labelScale)) / 2);
  const btnLabelY = btn.y + Math.round((btn.h - 5 * labelScale) / 2);
  drawPixelText(ctx, label, btnLabelX, btnLabelY, COLORS.white, COLORS.ink, labelScale);

  // Footer hint.
  const hint = "ENTER OR CLICK TO RESPAWN";
  const hintY = y + h - 8;
  drawPixelText(ctx, hint, x + Math.round((w - pixelTextWidth(hint)) / 2), hintY, COLORS.slate);

  ctx.restore();
}

// --------------------------------------------------------- damage numbers ---

export interface DamageNumber {
  x: number;
  y: number;
  /** Displayed text, e.g. "50". */
  text: string;
  color: string;
  age: number;
  life: number;
  vy: number;
  /** Font scale (1 = normal size). */
  scale?: number;
  /** Optional icon drawn to the left of the text. */
  icon?: "coin";
}

/**
 * Floating numbers/pickups text. White = damage dealt by the player to an
 * enemy, red = damage the player took, gold = exp collected or gold gained.
 * Call inside the camera-translated context.
 */
export function drawDamageNumbers(ctx: CanvasRenderingContext2D, numbers: DamageNumber[]): void {
  for (const number of numbers) {
    const scale = number.scale ?? 1;
    const iconW = number.icon ? (COIN_ICON_SIZE + 2) * scale : 0;
    const totalW = iconW + pixelTextWidth(number.text, scale);
    const x = Math.round(number.x - totalW / 2);
    // Keep the text vertically centered on the same point as an unscaled popup.
    const y = Math.round(number.y - 2.5 * (scale - 1));
    if (number.icon === "coin") {
      // Center the taller coin on the text line.
      drawCoinIcon(ctx, x, y - scale, scale);
    }
    drawPixelText(ctx, number.text, x + iconW, y, number.color, COLORS.ink, scale);
  }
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
