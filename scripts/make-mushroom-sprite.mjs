// Draws a placeholder mushroom enemy sprite sheet and writes:
//   public/sprites/mushroom.png   (4 columns x 4 rows of 16x16 frames)
//   public/sprites/mushroom.json  (animation manifest the game reads)
//
// You can paint over mushroom.png in any pixel editor (Pixelorama, LibreSprite,
// Aseprite). Keep the 16x16 frame grid and row order, or edit mushroom.json.
//
// Re-run with:  npm run sprites:mushroom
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
const FRAME_W = 16;
const FRAME_H = 16;
const COLS = 4;
const ROWS = 4;
const SHEET_W = FRAME_W * COLS;
const SHEET_H = FRAME_H * ROWS;
const sheet = new Uint8Array(SHEET_W * SHEET_H * 4);

/** Set one pixel in frame cell (fx, fy) at local (x, y). */
function px(fx, fy, x, y, color) {
  x = Math.round(x);
  y = Math.round(y);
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

// ----------------------------------------------------------- mushroom parts ---
// Drawn facing right, feet on row 15, body centered on x = 8.
//   rows  2..8   cap (dome + underside gills)
//   rows  9..13  stem/body with the face
//   rows 13..15  two little feet
// The cap can be flattened for the death animation by dropping `capTop` and
// thinning the width rows until only a pancake is left.

function drawFoot(fx, fy, x, lift) {
  const bottom = 15 - lift;
  rect(fx, fy, x, bottom - 1, 3, 2, C.shadow);
  rect(fx, fy, x, bottom - 1, 3, 1, C.bark);
  px(fx, fy, x, bottom - 1, C.clay); // lit toe
}

function drawCap(fx, fy, capTop, widths) {
  let y = capTop;
  widths.forEach((w, i) => {
    const x = 8 - w / 2;
    rect(fx, fy, x, y, w, 1, C.wine);
    // Warm rim light along the top-left of the dome, shadow on the right edge.
    if (i === 0) {
      rect(fx, fy, x + 1, y, Math.max(1, Math.floor(w / 2) - 1), 1, C.ember);
    } else {
      px(fx, fy, x, y, C.ember);
    }
    px(fx, fy, x + w - 1, y, C.shadow);
    y++;
  });

  // Underside gills (the row right below the dome).
  const underWidth = widths.length <= 2 ? 14 : widths.length <= 4 ? 14 : 12;
  const ux = 8 - underWidth / 2;
  rect(fx, fy, ux, y, underWidth, 1, C.bark);
  for (let gx = ux + 1; gx < ux + underWidth - 1; gx += 2) px(fx, fy, gx, y, C.sand);
  px(fx, fy, ux + underWidth - 1, y, C.shadow);

  // Cream spots, placed proportionally so they stay on the flattened cap.
  const spots = [
    [6, 0.25, 2, 1],
    [10, 0.45, 1, 2],
    [3, 0.8, 2, 1],
    [11, 0.8, 2, 1],
  ];
  const capRows = widths.length;
  for (const [sx, fyFrac, sw, sh] of spots) {
    const sy = capTop + Math.min(capRows - 1, Math.floor(fyFrac * capRows));
    const h = Math.min(sh, y - sy);
    if (h > 0) rect(fx, fy, sx, sy, sw, h, C.cream);
  }
}

function drawSpores(fx, fy, spread) {
  // Little puff cloud left behind after the mushroom pops.
  const puffs = spread
    ? [
        [2, 11, C.cream], [4, 8, C.sand], [7, 6, C.cream], [10, 8, C.sand],
        [13, 10, C.cream], [5, 12, C.ember], [11, 12, C.cream],
      ]
    : [
        [3, 10, C.cream], [5, 8, C.sand], [8, 7, C.cream], [11, 9, C.sand], [13, 12, C.cream],
      ];
  for (const [x, y, c] of puffs) px(fx, fy, x, y, c);
  // Flattened leftover cap at the bottom.
  rect(fx, fy, spread ? 4 : 3, 14, spread ? 8 : 10, 1, C.wine);
  rect(fx, fy, 3, 15, 10, 1, C.wine);
  px(fx, fy, 4, 14, C.ember);
  rect(fx, fy, 11, 15, 2, 1, C.shadow);
}

/**
 * @param {number} fx frame column
 * @param {number} fy frame row
 * @param {{bob?: number, backLift?: number, frontLift?: number, squish?: number,
 *          hurt?: boolean, spores?: boolean}} pose
 */
function drawMushroom(fx, fy, pose) {
  const { bob = 0, backLift = 0, frontLift = 0, squish = 0, hurt = false, spores = false } = pose;

  if (spores) {
    drawSpores(fx, fy, true);
    return;
  }

  if (squish >= 3) {
    drawSpores(fx, fy, false);
    return;
  }

  const b = bob;

  // 1. feet
  drawFoot(fx, fy, 4, backLift);
  drawFoot(fx, fy, 9, frontLift);

  // 2. stem / body
  const stemTop = 9 + b;
  rect(fx, fy, 5, stemTop, 6, 5, C.cream);
  rect(fx, fy, 9, stemTop, 2, 5, C.sand); // shaded right side
  rect(fx, fy, 5, stemTop + 4, 6, 1, C.sand); // bottom shade

  // 3. face
  if (hurt) {
    // Dizzy squint + wobbly mouth.
    rect(fx, fy, 6, 11 + b, 2, 1, C.ink);
    rect(fx, fy, 9, 11 + b, 2, 1, C.ink);
    px(fx, fy, 7, 13 + b, C.ink);
    px(fx, fy, 8, 12 + b, C.ink);
    px(fx, fy, 9, 13 + b, C.ink);
  } else {
    rect(fx, fy, 6, 10 + b, 1, 2, C.ink); // left eye
    rect(fx, fy, 9, 10 + b, 1, 2, C.ink); // right eye
    px(fx, fy, 6, 10 + b, C.mist); // sleepy eyelid shine
    px(fx, fy, 9, 10 + b, C.mist);
    px(fx, fy, 7, 13 + b, C.bark); // tiny mouth
    px(fx, fy, 8, 13 + b, C.bark);
  }

  // 4. cap (drawn last so it sits over the top of the stem)
  if (squish === 0) {
    drawCap(fx, fy, 2 + b, [6, 8, 10, 12, 14, 14]);
  } else if (squish === 1) {
    drawCap(fx, fy, 4 + b, [8, 10, 12, 14]);
  } else {
    drawCap(fx, fy, 6 + b, [12, 14]);
  }
}

// ----------------------------------------------------------------- frames ---
// Row 0: idle (2 frames) — gentle breathing bob
drawMushroom(0, 0, { bob: 0 });
drawMushroom(1, 0, { bob: 1 });
// Row 1: walk (4 frames) — alternating foot lifts with a waddle
drawMushroom(0, 1, { bob: 0, backLift: 0, frontLift: 2 });
drawMushroom(1, 1, { bob: 1, backLift: 0, frontLift: 1 });
drawMushroom(2, 1, { bob: 0, backLift: 2, frontLift: 0 });
drawMushroom(3, 1, { bob: 1, backLift: 1, frontLift: 0 });
// Row 2: hurt (1 frame)
drawMushroom(0, 2, { hurt: true });
// Row 3: death (4 frames) — squash flat, then pop into spores
drawMushroom(0, 3, { squish: 1 });
drawMushroom(1, 3, { squish: 2 });
drawMushroom(2, 3, { squish: 3 });
drawMushroom(3, 3, { spores: true });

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
  image: "mushroom.png",
  frameWidth: FRAME_W,
  frameHeight: FRAME_H,
  animations: {
    idle: { row: 0, frames: 2, fps: 3, loop: true },
    walk: { row: 1, frames: 4, fps: 8, loop: true },
    hurt: { row: 2, frames: 1, fps: 1, loop: false },
    // 4 frames at 10 fps = 0.4 s, matching MUSHROOM.deathTime.
    death: { row: 3, frames: 4, fps: 10, loop: false },
  },
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "mushroom.png"), encodePNG(SHEET_W, SHEET_H, sheet));
writeFileSync(join(OUT_DIR, "mushroom.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${join(OUT_DIR, "mushroom.png")} (${SHEET_W}x${SHEET_H}) and mushroom.json`);
