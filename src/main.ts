import { VIEW_W, VIEW_H, FIXED_DT, MAX_FRAME_TIME, PLAYER_SIZE } from "./config";
import { Input } from "./input";
import { LEVEL, Level } from "./level";
import { Player } from "./player";
import { Camera } from "./camera";
import { loadSpriteSheet, drawAnimation, SpriteSheet } from "./sprites";
import { makeSky, drawBackground, drawTiles, drawSlash, drawDashTrail } from "./render";

declare global {
  interface Window {
    /** Debug handle for poking at the game from the browser console. */
    __game?: { player: Player; camera: Camera; level: Level };
  }
}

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
  try {
    sheet = await loadSpriteSheet(`${import.meta.env.BASE_URL}sprites/player.json`);
  } catch (err) {
    statusEl.textContent = `Could not load sprites (${(err as Error).message}). Run "npm run sprites:placeholder", then reload.`;
    throw err;
  }

  const input = new Input(window);
  const player = new Player();
  const camera = new Camera();
  const sky = makeSky();
  const level = LEVEL;
  window.__game = { player, camera, level };

  let showDebug = false;
  let jumpLatch = false;
  let attackLatch = false;
  let dashLatch = false;
  let acc = 0;
  let last = performance.now();
  let elapsed = 0;

  function cameraTarget() {
    return { x: player.x, y: player.y - PLAYER_SIZE.h / 2, facing: player.facing };
  }

  function restart(): void {
    player.spawnAt(level.spawn.x, level.spawn.y);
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
    drawAnimation(ctx, sheet, anim, animTime, dx, dy, player.facing === -1);
    drawSlash(ctx, player);
    ctx.restore();

    if (showDebug) {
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
    if (input.wasPressed("attack")) attackLatch = true;
    if (input.wasPressed("dash")) dashLatch = true;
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
        attackPressed: attackLatch,
        dashPressed: dashLatch,
      };
      jumpLatch = false;
      attackLatch = false;
      dashLatch = false;
      player.update(FIXED_DT, stepInput, level);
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
