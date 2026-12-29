export interface AnimationDef {
  /** Row index into the sheet. */
  row: number;
  /** Number of frames to play, starting at column 0. */
  frames: number;
  /** Playback speed. */
  fps: number;
  loop: boolean;
}

export type SpriteImage = HTMLImageElement | HTMLCanvasElement;

export interface SpriteSheet {
  image: SpriteImage;
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, AnimationDef>;
}

interface Manifest {
  image: string;
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, AnimationDef>;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

/**
 * Loads a sprite sheet described by a JSON manifest:
 *   { "image": "player.png", "frameWidth": 16, "frameHeight": 24,
 *     "animations": { "idle": { "row": 0, "frames": 2, "fps": 3, "loop": true }, ... } }
 * Frame (col, row) lives at pixel (col * frameWidth, row * frameHeight).
 */
export async function loadSpriteSheet(manifestUrl: string): Promise<SpriteSheet> {
  const res = await fetch(manifestUrl);
  if (!res.ok) throw new Error(`Failed to load ${manifestUrl} (HTTP ${res.status})`);
  const manifest = (await res.json()) as Manifest;
  const imageUrl = new URL(manifest.image, new URL(manifestUrl, location.href)).href;
  const image = await loadImage(imageUrl);
  return {
    image,
    frameWidth: manifest.frameWidth,
    frameHeight: manifest.frameHeight,
    animations: manifest.animations,
  };
}

/**
 * Makes a solid-color silhouette copy of a sheet (same frame grid + animations),
 * used for brief hit flashes: white when the player lands a hit, red when hurt.
 */
export function makeTintedSheet(sheet: SpriteSheet, color: string): SpriteSheet {
  const canvas = document.createElement("canvas");
  canvas.width = sheet.image.width;
  canvas.height = sheet.image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sheet.image, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { ...sheet, image: canvas };
}

/** Draws (col, row) of the sheet so its top-left lands at (dx, dy). */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  sheet: SpriteSheet,
  sx: number,
  sy: number,
  dx: number,
  dy: number,
  flipX: boolean,
): void {
  const w = sheet.frameWidth;
  const h = sheet.frameHeight;
  const x = Math.round(dx);
  const y = Math.round(dy);
  if (flipX) {
    ctx.save();
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(sheet.image, sx, sy, w, h, 0, 0, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(sheet.image, sx, sy, w, h, x, y, w, h);
  }
}

/** Draws the current frame of a named animation at time `t` (seconds). */
export function drawAnimation(
  ctx: CanvasRenderingContext2D,
  sheet: SpriteSheet,
  name: string,
  t: number,
  dx: number,
  dy: number,
  flipX = false,
): void {
  const anim = sheet.animations[name];
  if (!anim) throw new Error(`Unknown animation "${name}" in sprite manifest`);
  let index = Math.floor(t * anim.fps);
  index = anim.loop ? ((index % anim.frames) + anim.frames) % anim.frames : Math.min(index, anim.frames - 1);
  drawFrame(ctx, sheet, index * sheet.frameWidth, anim.row * sheet.frameHeight, dx, dy, flipX);
}
