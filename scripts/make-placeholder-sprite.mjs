// Draws a placeholder player sprite sheet and writes:
//   public/sprites/player.png   (4 columns x 6 rows of 32x24 frames)
//   public/sprites/player.json  (animation manifest the game reads)
//
// You can paint over player.png in any pixel editor (Pixelorama, LibreSprite, Aseprite).
// Keep the frame grid (32x24) and row order, or edit player.json to match your layout.
//
// Re-run with:  npm run sprites:placeholder
import { deflateSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "public", "sprites");

// ---------------------------------------------------------------- palette ---
const palette = JSON.parse(readFileSync(join(ROOT, "palette.json"), "utf8"));
const C = {};
for (const [name, hex] of Object.entries(palette)) {
  C[name] = [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
    255,
  ];
}

// ------------------------------------------------------------------ sheet ---
const FRAME_W = 32;
const FRAME_H = 24;
const COLS = 4;
const ROWS = 6;
const SHEET_W = FRAME_W * COLS;
const SHEET_H = FRAME_H * ROWS;
const sheet = new Uint8Array(SHEET_W * SHEET_H * 4);

// The hero is still drawn in 16-pixel-wide local coordinates; this shifts the
// 16-wide body to the middle of the 32-wide frame, leaving room for the sword.
const OFFSET_X = (FRAME_W - 16) / 2;

/** Set one pixel in a frame cell (fx, fy) at local (x, y). */
function px(fx, fy, x, y, color) {
  x += OFFSET_X;
  if (x < 0 || x >= FRAME_W || y < 0 || y >= FRAME_H) return;
  const sx = fx * FRAME_W + x;
  const sy = fy * FRAME_H + y;
  sheet.set(color, (sy * SHEET_W + sx) * 4);
}

/** Fill a rectangle in a frame cell. */
function rect(fx, fy, x, y, w, h, color) {
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) px(fx, fy, x + xx, y + yy, color);
  }
}

// ------------------------------------------------------------- hero parts ---
// The hero faces right and stands with feet on row 23, body centered at x = 16.
// Local layout below is relative to the 16-wide body (x = 0..15, shifted +8):
//   rows  2..8   hood + face
//   rows  9..10  scarf
//   rows 11..17  tunic + belt + hem (shifted by `bob`)
//   rows 17..23  legs + boots

function drawLeg(fx, fy, x, lift, back) {
  const bottom = 23 - lift;
  const bootTop = bottom - 1;
  // trousers
  rect(fx, fy, x, 17, 2, Math.max(0, bootTop - 17), back ? C.night : C.dusk);
  // boot + toe pointing right (facing direction)
  rect(fx, fy, x, bootTop, 2, 2, C.shadow);
  px(fx, fy, x + 2, bottom, C.shadow);
  px(fx, fy, x + (back ? 0 : 1), bootTop, C.shadow); // boot cuff highlight-ish
}

function drawTail(fx, fy, b, kind) {
  const tail = {
    0: [[3, 10], [2, 10], [1, 11]],
    1: [[3, 10], [2, 11], [1, 11]],
    2: [[3, 10], [2, 10], [1, 9], [0, 9]],
    3: [[3, 10], [2, 11], [1, 12]],
    4: [[3, 10], [2, 9], [1, 8]],
  }[kind];
  tail.forEach(([x, y], i) => px(fx, fy, x, y + b, i === tail.length - 1 ? C.mist : C.ice));
}

/**
 * @param {number} fx frame column on the sheet
 * @param {number} fy frame row on the sheet
 * @param {{bob?: number, legs?: [number, number][], arm?: string, scarf?: number}} pose
 */
function drawHero(fx, fy, pose) {
  const { bob = 0, legs = [[5, 0], [8, 0]], arm = "mid", scarf = 0 } = pose;
  const b = bob;

  // 1. scarf tail (behind everything)
  drawTail(fx, fy, b, scarf);

  // 2. legs: back leg first, front leg on top
  drawLeg(fx, fy, legs[0][0], legs[0][1], true);
  drawLeg(fx, fy, legs[1][0], legs[1][1], false);

  // 3. far arm when swung backwards
  if (arm === "back") {
    rect(fx, fy, 4, 12 + b, 1, 2, C.ember);
    px(fx, fy, 3, 14 + b, C.cream);
  }

  // 4. torso
  rect(fx, fy, 5, 11 + b, 6, 5, C.dusk); // tunic body
  rect(fx, fy, 5, 11 + b, 1, 5, C.night); // left-side shade
  px(fx, fy, 8, 12 + b, C.sky); // little chest accent
  px(fx, fy, 9, 12 + b, C.sky);
  rect(fx, fy, 5, 16 + b, 6, 1, C.ink); // belt
  px(fx, fy, 9, 16 + b, C.gold); // buckle
  rect(fx, fy, 4, 17 + b, 8, 1, C.night); // hem

  // 5. near arm
  if (arm === "mid") {
    rect(fx, fy, 11, 12 + b, 1, 3, C.ember);
    px(fx, fy, 11, 15 + b, C.cream);
  } else if (arm === "forward") {
    rect(fx, fy, 11, 12 + b, 2, 2, C.ember);
    px(fx, fy, 13, 13 + b, C.cream);
  } else if (arm === "up") {
    rect(fx, fy, 12, 11 + b, 1, 2, C.ember);
    px(fx, fy, 12, 10 + b, C.cream);
  } else if (arm === "out") {
    rect(fx, fy, 11, 11 + b, 2, 1, C.ember);
    px(fx, fy, 13, 11 + b, C.cream);
  }

  // 6. scarf wrap
  rect(fx, fy, 4, 9 + b, 8, 1, C.ice);
  rect(fx, fy, 5, 10 + b, 6, 1, C.ice);
  px(fx, fy, 10, 9 + b, C.mist);
  px(fx, fy, 4, 10 + b, C.wine); // knot

  // 7. hood + face
  rect(fx, fy, 6, 2 + b, 4, 1, C.gold); // rim light on top
  rect(fx, fy, 4, 3 + b, 8, 1, C.ember); // hood top
  rect(fx, fy, 3, 4 + b, 9, 1, C.ember); // hood overhang
  rect(fx, fy, 3, 5 + b, 2, 4, C.ember); // back of hood
  rect(fx, fy, 5, 5 + b, 1, 4, C.wine); // inner hood shadow
  rect(fx, fy, 6, 5 + b, 6, 4, C.cream); // face
  px(fx, fy, 9, 5 + b, C.ink); // eye
  px(fx, fy, 9, 6 + b, C.ink);
  px(fx, fy, 8, 8 + b, C.sand); // cheek shade
}

// ------------------------------------------------------------------ sword ---

/** Bresenham line in body-local frame coordinates. */
function line(fx, fy, x0, y0, x1, y1, color) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    px(fx, fy, x0, y0, color);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

/**
 * Draws a small sword held at (hx, hy) and pointing toward (tx, ty).
 * Coordinates are body-local, so the blade can reach into the right-hand margin.
 */
function drawSword(fx, fy, hx, hy, tx, ty) {
  const dx = tx - hx;
  const dy = ty - hy;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy; // perpendicular
  const ny = ux;
  const at = (along, side = 0) => [
    Math.round(hx + ux * along + nx * side),
    Math.round(hy + uy * along + ny * side),
  ];

  // grip + pommel
  const [gx, gy] = at(-1.6);
  const [pxm, pym] = at(-2.6);
  line(fx, fy, gx, gy, hx, hy, C.bark);
  px(fx, fy, pxm, pym, C.gold);

  // crossguard
  const [ax, ay] = at(1.2, -1.8);
  const [bx, by] = at(1.2, 1.8);
  line(fx, fy, ax, ay, bx, by, C.gold);

  // two-pixel blade: bright edge + steel edge, ending in a white tip
  const [x0, y0] = at(1.8, -0.45);
  const [x1, y1] = at(len - 0.6, -0.45);
  const [sx0, sy0] = at(1.8, 0.45);
  const [sx1, sy1] = at(len - 0.6, 0.45);
  line(fx, fy, x0, y0, x1, y1, C.white);
  line(fx, fy, sx0, sy0, sx1, sy1, C.steel);
  px(fx, fy, tx, ty, C.white);
}

// ----------------------------------------------------------------- frames ---
// Row 0: idle (2 frames)
drawHero(0, 0, { bob: 0, legs: [[5, 0], [8, 0]], arm: "mid", scarf: 0 });
drawHero(1, 0, { bob: 1, legs: [[5, 0], [8, 0]], arm: "mid", scarf: 1 });
// Row 1: run (4 frames)
drawHero(0, 1, { bob: 0, legs: [[4, 0], [9, 0]], arm: "back", scarf: 2 });
drawHero(1, 1, { bob: -1, legs: [[5, 1], [8, 0]], arm: "mid", scarf: 2 });
drawHero(2, 1, { bob: 0, legs: [[9, 0], [4, 0]], arm: "forward", scarf: 2 });
drawHero(3, 1, { bob: -1, legs: [[7, 0], [6, 1]], arm: "mid", scarf: 2 });
// Row 2: jump (1 frame)
drawHero(0, 2, { bob: -1, legs: [[5, 2], [8, 3]], arm: "up", scarf: 3 });
// Row 3: fall (1 frame)
drawHero(0, 3, { bob: 0, legs: [[4, 1], [10, 1]], arm: "out", scarf: 4 });
// Row 4: sword attack (4 frames): windup -> rising slash -> follow-through -> recovery
drawHero(0, 4, { bob: 0, legs: [[4, 0], [9, 0]], arm: "up", scarf: 1 });
drawSword(0, 4, 12, 10, 20, 2);
drawHero(1, 4, { bob: 0, legs: [[3, 0], [10, 0]], arm: "out", scarf: 2 });
drawSword(1, 4, 13, 11, 22, 5);
drawHero(2, 4, { bob: 0, legs: [[3, 0], [10, 0]], arm: "forward", scarf: 3 });
drawSword(2, 4, 13, 13, 22, 19);
drawHero(3, 4, { bob: 0, legs: [[5, 0], [8, 0]], arm: "forward", scarf: 4 });
drawSword(3, 4, 13, 13, 19, 22);
// Row 5: dash (2 frames): low wide lunge -> feet-up glide, scarf streaming flat behind
drawHero(0, 5, { bob: 1, legs: [[3, 0], [10, 0]], arm: "forward", scarf: 2 });
drawHero(1, 5, { bob: 0, legs: [[6, 1], [9, 1]], arm: "back", scarf: 2 });

// -------------------------------------------------------------- PNG output ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * stride + 1);
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const manifest = {
  image: "player.png",
  frameWidth: FRAME_W,
  frameHeight: FRAME_H,
  animations: {
    idle: { row: 0, frames: 2, fps: 3, loop: true },
    run: { row: 1, frames: 4, fps: 12, loop: true },
    jump: { row: 2, frames: 1, fps: 1, loop: false },
    fall: { row: 3, frames: 1, fps: 1, loop: false },
    // 4 frames at 14 fps = 0.286 s, held to fill ATTACK.duration (0.30 s).
    attack: { row: 4, frames: 4, fps: 14, loop: false },
    // 2 frames at 12 fps = 0.167 s, loops for the whole DASH.duration (0.16 s).
    dash: { row: 5, frames: 2, fps: 12, loop: true },
  },
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "player.png"), encodePNG(SHEET_W, SHEET_H, sheet));
writeFileSync(join(OUT_DIR, "player.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${join(OUT_DIR, "player.png")} (${SHEET_W}x${SHEET_H}) and player.json`);
