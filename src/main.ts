import {
  ATTACK,
  COLORS,
  FIXED_DT,
  MAX_FRAME_TIME,
  MUSHROOM,
  PLAYER_SIZE,
  VIEW_H,
  VIEW_W,
} from "./config";
import { Input } from "./input";
import { LEVEL, Level } from "./level";
import { Player, type Rect } from "./player";
import { Mushroom } from "./enemy";
import { Camera } from "./camera";
import { loadSpriteSheet, makeTintedSheet, drawAnimation, SpriteSheet } from "./sprites";
import {
  makeSky,
  drawBackground,
  drawTiles,
  drawSlash,
  drawDashTrail,
  drawEnemies,
  drawHud,
  drawDamageNumbers,
  type DamageNumber,
} from "./render";

declare global {
  interface Window {
    /** Debug handle for poking at the game from the browser console. */
    __game?: { player: Player; camera: Camera; level: Level; enemies: Mushroom[] };
  }
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Surface runtime crashes in both the console and the on-page status line. */
function reportCrash(err: unknown, source: string): void {
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[game] ${source}:`, err);
  const el = document.getElementById("status");
  if (el) el.textContent = `Game crashed (${source}): ${detail.split("\n")[0]} — see DevTools console`;
}
window.addEventListener("error", (e) => reportCrash(e.error ?? e.message, "uncaught error"));
window.addEventListener("unhandledrejection", (e) => reportCrash(e.reason, "unhandled rejection"));

const canvas = document.getElementById("game") as HTMLCanvasElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const ctx = canvas.getContext("2d")!;
canvas.width = VIEW_W;
canvas.height = VIEW_H;

/** Scale the canvas up by the largest integer factor that fits the window. */
function fitCanvas(): void {
  const scale = Math.max(
    1,
    Math.floor(Math.min(window.innerWidth / VIEW_W, (window.innerHeight - 64) / VIEW_H)),
  );
  canvas.style.width = `${VIEW_W * scale}px`;
  canvas.style.height = `${VIEW_H * scale}px`;
}
window.addEventListener("resize", fitCanvas);
fitCanvas();

async function start(): Promise<void> {
  let sheet: SpriteSheet;
  let mushroomSheet: SpriteSheet;
  try {
    [sheet, mushroomSheet] = await Promise.all([
      loadSpriteSheet(`${import.meta.env.BASE_URL}sprites/player.json`),
      loadSpriteSheet(`${import.meta.env.BASE_URL}sprites/mushroom.json`),
    ]);
  } catch (err) {
    statusEl.textContent = `Could not load sprites (${(err as Error).message}). Run "npm run sprites:placeholder", then reload.`;
    throw err;
  }

  // Silhouette copies for hit flashes: white when the player lands a hit, red when hurt.
  const playerFlashSheet = makeTintedSheet(sheet, COLORS.wine);
  const mushroomFlashSheet = makeTintedSheet(mushroomSheet, COLORS.white);

  const input = new Input(window);
  const player = new Player();
  const camera = new Camera();
  const sky = makeSky();
  const level = LEVEL;
  const damageNumbers: DamageNumber[] = [];
  const spawnDamage = (x: number, y: number, amount: number, color: string): void => {
    damageNumbers.push({ x, y, text: `-${amount}`, color, age: 0, life: 0.55, vy: -24 });
  };
  const enemies: Mushroom[] = [];
  const resetEnemies = (): void => {
    enemies.length = 0;
    for (const spawn of level.enemySpawns) {
      const enemy = new Mushroom();
      enemy.spawnAt(spawn.x, spawn.y);
      enemies.push(enemy);
    }
  };
  resetEnemies();
  window.__game = { player, camera, level, enemies };

  let showDebug = false;
  let jumpLatch = false;
  let downLatch = false;
  let attackLatch = false;
  let dashLatch = false;
  let dashDirLatch: 1 | -1 | 0 = 0;
  let acc = 0;
  let last = performance.now();
  let elapsed = 0;

  function cameraTarget() {
    return { x: player.x, y: player.y - PLAYER_SIZE.h / 2, facing: player.facing };
  }

  function restart(): void {
    player.spawnAt(level.spawn.x, level.spawn.y);
    resetEnemies();
    damageNumbers.length = 0;
    camera.snap(cameraTarget(), level.pixelWidth, level.pixelHeight);
  }
  restart();

  function render(): void {
    const camX = Math.round(camera.x);
    const camY = Math.round(camera.y);

    ctx.imageSmoothingEnabled = false;
    drawBackground(ctx, sky, camera.x, elapsed);

    ctx.save();
    ctx.translate(-camX, -camY);
    drawTiles(ctx, level, camX, camY);
    drawEnemies(ctx, mushroomSheet, mushroomFlashSheet, enemies);

    // The sprite frame is bottom-center anchored to the hitbox.
    const dx = Math.round(player.x) - sheet.frameWidth / 2;
    const dy = Math.round(player.y) - sheet.frameHeight;
    const animTime =
      player.state === "attack" ? player.attackTime : player.state === "dash" ? player.dashTime : player.animTime;
    // Sheets painted before the dash row existed fall back to the run frames.
    let anim: string = sheet.animations[player.state] ? player.state : "run";
    // Per-combo attack rows (attack1/attack2/attack3) are optional; otherwise
    // every combo hit shares the single "attack" row.
    if (player.state === "attack") {
      const comboAnim = `attack${player.comboStep + 1}`;
      if (sheet.animations[comboAnim]) anim = comboAnim;
    }
    drawDashTrail(ctx, sheet, player);
    // Red silhouette flash while hurt; otherwise blink during post-hit immunity.
    const blink = player.invulnTimer > 0 && Math.floor(elapsed * 20) % 2 === 0;
    if (player.flashTimer > 0) {
      drawAnimation(ctx, playerFlashSheet, anim, animTime, dx, dy, player.facing === -1);
    } else if (!blink) {
      drawAnimation(ctx, sheet, anim, animTime, dx, dy, player.facing === -1);
    }
    drawSlash(ctx, player);
    drawDamageNumbers(ctx, damageNumbers);
    ctx.restore();

    drawHud(ctx, player);

    if (showDebug) {
      // Enemy hitboxes
      for (const enemy of enemies) {
        if (enemy.isDead) continue;
        const box = enemy.hitbox;
        ctx.strokeStyle = "#38b764";
        ctx.strokeRect(Math.round(box.x) - camX + 0.5, Math.round(box.y) - camY + 0.5, box.w - 1, box.h - 1);
      }
      // Player hitbox
      ctx.strokeStyle = "#ff3366";
      ctx.lineWidth = 1;
      const hx = Math.round(player.x - PLAYER_SIZE.w / 2) - camX;
      const hy = Math.round(player.y - PLAYER_SIZE.h) - camY;
      ctx.strokeRect(hx + 0.5, hy + 0.5, PLAYER_SIZE.w - 1, PLAYER_SIZE.h - 1);

      // Sword hitbox (only exists during the active part of a swing)
      const sword = player.attackHitbox;
      if (sword) {
        const sx = Math.round(sword.x) - camX;
        const sy = Math.round(sword.y) - camY;
        ctx.fillStyle = "rgba(255, 205, 117, 0.18)";
        ctx.fillRect(sx, sy, sword.w, sword.h);
        ctx.strokeStyle = "#ffcd75";
        ctx.strokeRect(sx + 0.5, sy + 0.5, sword.w - 1, sword.h - 1);
      }
      // Camera deadzone (where the player can move before the camera follows)
      ctx.strokeStyle = "#73eff7";
      const ccx = Math.round(camera.x + VIEW_W / 2) - camX;
      const ccy = Math.round(camera.y + VIEW_H / 2) - camY;
      ctx.strokeRect(ccx - 24 + 0.5, ccy - 16 + 0.5, 48 - 1, 32 - 1);
    }
  }

  function frame(now: number): void {
    const frameTime = Math.min((now - last) / 1000, MAX_FRAME_TIME);
    last = now;
    acc += frameTime;
    elapsed += frameTime;

    // Edge-triggered input is latched until a physics step consumes it.
    if (input.wasPressed("jump")) jumpLatch = true;
    if (input.wasPressed("down")) downLatch = true;
    if (input.wasPressed("attack")) attackLatch = true;
    if (input.wasPressed("dash")) {
      dashLatch = true;
      dashDirLatch = input.dashDir;
    }
    if (input.wasPressed("reset")) restart();
    if (input.wasPressed("debug")) showDebug = !showDebug;

    const left = input.isDown("left");
    const right = input.isDown("right");
    const jumpHeld = input.isDown("jump");

    let steps = 0;
    while (acc >= FIXED_DT && steps < 16) {
      const stepInput = {
        left,
        right,
        jumpHeld,
        jumpPressed: jumpLatch,
        downPressed: downLatch,
        attackPressed: attackLatch,
        dashPressed: dashLatch,
        dashDir: dashDirLatch,
      };
      jumpLatch = false;
      downLatch = false;
      attackLatch = false;
      dashLatch = false;
      dashDirLatch = 0;
      player.update(FIXED_DT, stepInput, level);
      for (const enemy of enemies) enemy.update(FIXED_DT, level);

      // Sword hits: one hit per enemy per swing.
      const sword = player.attackHitbox;
      if (sword) {
        for (const enemy of enemies) {
          if (enemy.isDead) continue;
          if (!rectsOverlap(sword, enemy.hitbox)) continue;
          const dealt = enemy.takeHit(ATTACK.damage, player.x, player.attackId);
          // White popup = damage dealt by the player.
          if (dealt > 0) {
            spawnDamage(enemy.x, enemy.y - enemy.height - 3, dealt, COLORS.white);
            if (enemy.isDead) player.gainExp(MUSHROOM.expReward);
          }
        }
      }

      // Enemy contact damages the player (with knockback + i-frames).
      const playerBox: Rect = {
        x: player.x - PLAYER_SIZE.w / 2,
        y: player.y - PLAYER_SIZE.h,
        w: PLAYER_SIZE.w,
        h: PLAYER_SIZE.h,
      };
      for (const enemy of enemies) {
        if (enemy.isDead) continue;
        if (!rectsOverlap(playerBox, enemy.hitbox)) continue;
        const dealt = player.takeDamage(MUSHROOM.contactDamage, enemy.x);
        if (dealt > 0) {
          // Red popup = damage taken by the player.
          spawnDamage(player.x, player.y - PLAYER_SIZE.h - 4, dealt, COLORS.wine);
          if (player.health <= 0) player.respawn();
        }
      }

      // Drop enemies whose squash animation has finished.
      for (let i = enemies.length - 1; i >= 0; i--) {
        if (enemies[i].isGone) enemies.splice(i, 1);
      }

      // Float damage popups upward and drop expired ones.
      for (let i = damageNumbers.length - 1; i >= 0; i--) {
        const number = damageNumbers[i];
        number.age += FIXED_DT;
        number.y += number.vy * FIXED_DT;
        if (number.age >= number.life) damageNumbers.splice(i, 1);
      }

      if (player.justRespawned) {
        player.justRespawned = false;
        camera.snap(cameraTarget(), level.pixelWidth, level.pixelHeight);
      }
      camera.update(FIXED_DT, cameraTarget(), level.pixelWidth, level.pixelHeight);
      acc -= FIXED_DT;
      steps++;
    }
    if (steps === 16) acc = 0; // avoid spiral of death after a long stall
    input.endFrame();

    render();
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

void start();
