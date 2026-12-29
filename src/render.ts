import { ATTACK, VIEW_W, VIEW_H, TILE, COLORS, PLAYER_VITALS } from "./config";
import { EMPTY, Level, ONEWAY, SOLID, tileAt } from "./level";
import type { Player } from "./player";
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

  const step = ATTACK.combo[player.comboStep] ?? ATTACK.combo[0];
  const style = SLASHES[player.comboStep] ?? SLASHES[0];
  const u = clamp01((player.attackTime - step.activeStart) / (step.activeEnd - step.activeStart));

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

/**
 * Draws living/dying mushrooms. Call inside the camera-translated context,
 * before the hero so the player stays readable in front of enemies.
 */
export function drawEnemies(
  ctx: CanvasRenderingContext2D,
  sheet: SpriteSheet,
  flashSheet: SpriteSheet,
  enemies: Mushroom[],
): void {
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
};

function pixelTextWidth(text: string): number {
  return text.length * 4 - 1;
}

/** Draws text with the 3x5 pixel font; `(x, y)` is the top-left of the text. */
function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  shadow: string | null = COLORS.ink,
): void {
  if (shadow) {
    drawPixelText(ctx, text, x + 1, y + 1, shadow, null);
  }
  ctx.fillStyle = color;
  for (let i = 0; i < text.length; i++) {
    const glyph = GLYPHS[text[i]];
    if (!glyph) continue;
    const gx = x + i * 4;
    for (let row = 0; row < glyph.length; row++) {
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] === "1") ctx.fillRect(gx + col, y + row, 1, 1);
      }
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
): void {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      drawPixelText(ctx, text, x + dx, y + dy, outline, null);
    }
  }
  drawPixelText(ctx, text, x, y, color, null);
}

/** Draws the player's HP, mana and EXP bars in the top-left corner. */
export function drawHud(ctx: CanvasRenderingContext2D, player: Player): void {
  const hp = Math.max(0, Math.round(player.health));
  const maxHp = Math.max(1, Math.round(PLAYER_VITALS.maxHealth));
  const mana = Math.max(0, Math.round(player.mana));
  const maxMana = Math.max(1, Math.round(PLAYER_VITALS.maxMana));
  const exp = Math.max(0, Math.round(player.exp));
  const maxExp = Math.max(1, Math.round(PLAYER_VITALS.maxExp));
  const x = 7;
  const barW = 56;
  const barH = 7;
  const gap = 10;

  const textX = x + barW + 5;
  drawHudBar(ctx, x, 7, barW, barH, hp / maxHp, COLORS.wine);
  drawHudBar(ctx, x, 7 + gap, barW, barH, mana / maxMana, COLORS.sky);
  drawPixelText(ctx, `${hp}/${maxHp}`, textX, 8, COLORS.white);
  drawPixelText(ctx, `${mana}/${maxMana}`, textX, 8 + gap, COLORS.white);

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
  const expText = `${exp}/${maxExp}`;
  drawPixelTextOutlined(
    ctx,
    expText,
    Math.round((VIEW_W - pixelTextWidth(expText)) / 2),
    expY,
    COLORS.white,
    COLORS.night,
  );
}

// --------------------------------------------------------- damage numbers ---

export interface DamageNumber {
  x: number;
  y: number;
  /** Displayed text, e.g. "-50". */
  text: string;
  color: string;
  age: number;
  life: number;
  vy: number;
}

/**
 * Floating numbers/pickups text. White = damage dealt by the player to an
 * enemy, red = damage the player took, gold = exp collected. Call inside the
 * camera-translated context.
 */
export function drawDamageNumbers(ctx: CanvasRenderingContext2D, numbers: DamageNumber[]): void {
  for (const number of numbers) {
    const x = Math.round(number.x - pixelTextWidth(number.text) / 2);
    const y = Math.round(number.y);
    drawPixelText(ctx, number.text, x, y, number.color);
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
