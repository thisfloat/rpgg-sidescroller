import {
  ATTACK,
  COLORS,
  FIXED_DT,
  LEVEL_UP,
  MAX_FRAME_TIME,
  MUSHROOM,
  PLAYER_SIZE,
  VIEW_H,
  VIEW_W,
  randomMushroomLevel,
} from "./config";
import { Input } from "./input";
import { LEVELS, Level, Portal } from "./level";
import { Player, type Rect } from "./player";
import { Mushroom } from "./enemy";
import { ExpOrb, spawnExpOrbs } from "./pickup";
import { Camera } from "./camera";
import { clearSavedGame, loadSavedGame, writeSavedGame, type SavedGame } from "./save";
import { loadSpriteSheet, makeTintedSheet, drawAnimation, SpriteSheet } from "./sprites";
import {
  makeSky,
  makeMinimap,
  drawBackground,
  drawTiles,
  drawChargedWake,
  drawCharge,
  drawSlash,
  drawDashTrail,
  drawEnemies,
  drawExpOrbs,
  drawPortals,
  drawPortalPrompt,
  drawHud,
  drawCoordOverlay,
  drawCharacterMenu,
  characterMenuTabRects,
  characterMenuResetRect,
  clampCharacterMenuStatsScroll,
  CHARACTER_MENU_TABS,
  type CharacterMenuTab,
  drawDevtoolsPanel,
  devtoolsButtonRects,
  devtoolsMapSelectRect,
  devtoolsMapOptionRects,
  clampDevtoolsScroll,
  drawDamageNumbers,
  formatCompactNumber,
  drawLevelUpOverlay,
  drawLevelUpWorld,
  drawGameOver,
  gameOverRespawnRect,
  type DamageNumber,
  type GameOverStats,
  type LevelUpEffect,
} from "./render";

declare global {
  interface Window {
    /** Debug handle for poking at the game from the browser console. */
    __game?: { player: Player; camera: Camera; level: Level; enemies: Mushroom[]; orbs: ExpOrb[] };
  }
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** True when the point (px, py) lies inside `rect`. */
function pointInRect(px: number, py: number, rect: Rect): boolean {
  return px >= rect.x && px < rect.x + rect.w && py >= rect.y && py < rect.y + rect.h;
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
  const playerGoldSheet = makeTintedSheet(sheet, COLORS.gold);
  const playerWhiteSheet = makeTintedSheet(sheet, COLORS.white);
  const mushroomFlashSheet = makeTintedSheet(mushroomSheet, COLORS.white);

  const input = new Input(window);
  const player = new Player();
  const camera = new Camera();
  const sky = makeSky();
  // Maps never change after load, so pre-render each minimap once.
  const minimaps = LEVELS.map((lvl) => makeMinimap(lvl));
  const MAP_NAMES = LEVELS.map((_, index) => `PLAINS ${index + 1}`);
  let levelIndex = 0;
  let level = LEVELS[levelIndex];
  let minimap = minimaps[levelIndex];
  const damageNumbers: DamageNumber[] = [];
  const spawnFloatingText = (
    x: number,
    y: number,
    text: string,
    color: string,
    scale = 1,
    life = 0.55,
    icon?: DamageNumber["icon"],
  ): void => {
    damageNumbers.push({ x, y, text, color, age: 0, life, vy: -24, scale, icon });
  };
  const spawnDamage = (
    x: number,
    y: number,
    amount: number,
    color: string,
    scale = 1,
  ): void => {
    spawnFloatingText(x, y, formatCompactNumber(amount), color, scale);
  };
  const enemies: Mushroom[] = [];
  const orbs: ExpOrb[] = [];
  const levelUps: LevelUpEffect[] = [];
  const chargeCarried: Mushroom[] = [];
  let shakeTime = 0;

  /** Starts (or refreshes) the level-up celebration at the hero's position. */
  const triggerLevelUp = (prevLevel: number, prevMaxHealth: number, prevMaxMana: number): void => {
    const hpGain = player.maxHealth - prevMaxHealth;
    const manaGain = player.maxMana - prevMaxMana;
    const existing = levelUps[levelUps.length - 1];
    if (existing) {
      // Multiple orbs in one frame (or a quick second level-up): combine the gains.
      existing.x = player.x;
      existing.y = player.y - PLAYER_SIZE.h / 2;
      existing.age = 0;
      existing.level = player.level;
      existing.hpGain += hpGain;
      existing.manaGain += manaGain;
      existing.seed = Math.floor(Math.random() * 100000);
    } else {
      levelUps.push({
        x: player.x,
        y: player.y - PLAYER_SIZE.h / 2,
        age: 0,
        level: player.level,
        fromLevel: prevLevel,
        hpGain,
        manaGain,
        seed: Math.floor(Math.random() * 100000),
      });
    }
    shakeTime = LEVEL_UP.shakeTime;
  };
  let enemySlots: {
    index: number;
    x: number;
    y: number;
    respawnTimers: number[];
    extraQueued: boolean;
  }[] = [];
  const spawnEnemy = (slotIndex: number): void => {
    const slot = enemySlots[slotIndex];
    const enemy = new Mushroom();
    enemy.spawnAt(slot.x, slot.y, randomMushroomLevel(level.monsterLevels));
    enemy.spawnIndex = slot.index;
    enemies.push(enemy);
  };
  const resetEnemies = (): void => {
    enemies.length = 0;
    enemySlots = level.enemySpawns.map((spawn, index) => ({
      index,
      x: spawn.x,
      y: spawn.y,
      /** Countdowns (seconds) for queued respawns at this spawn point. */
      respawnTimers: [],
      /** True once the bonus second mushroom has been queued after the first respawn. */
      extraQueued: false,
    }));
    for (let i = 0; i < enemySlots.length; i++) spawnEnemy(i);
  };
  resetEnemies();
  window.__game = {
    player,
    camera,
    get level() {
      return level;
    },
    enemies,
    orbs,
  };

  let showDebug = false;
  let showCoords = false;
  let showMenu = false;
  let menuTab: CharacterMenuTab = "character";
  let menuTabHover = -1;
  let menuResetHover = false;
  let menuStatsScroll = 0;
  let showDevtools = false;
  // Session totals shown on the game over screen (kept across respawns).
  let totalExpEarned = 0;
  let totalDamageDealt = 0;
  // Game over state: the simulation pauses and the overlay waits for RESPAWN.
  let gameOver = false;
  let gameOverAge = 0;
  let gameOverHover = false;
  let gameOverStats: GameOverStats = {
    mapName: MAP_NAMES[0],
    level: 1,
    kills: 0,
    expEarned: 0,
    damageDealt: 0,
    timePlayed: 0,
  };
  // Brief delay before the respawn button/keys accept input so a death during
  // a flurry of key presses doesn't skip the screen instantly.
  const GAME_OVER_INPUT_DELAY = 0.3;
  // 0 selects the map dropdown; grid item `i` is selected as `i + 1`.
  let devtoolsSelected = 0;
  let devtoolsHover = -1;
  let devtoolsMapHover = false;
  let devtoolsScrollRow = 0;
  let mapDropdownOpen = false;
  let mapDropdownHighlight = 0;
  // Add more devtools buttons here; they lay out automatically in the two-column grid.
  const devtoolsItems: { label: string; run: () => void }[] = [
    { label: "LEVEL -1", run: () => player.setLevel(player.level - 1) },
    { label: "LEVEL +1", run: () => player.setLevel(player.level + 1) },
    {
      get label() {
        return player.isFlying ? "FLIGHT: ON" : "FLIGHT: OFF";
      },
      run: () => player.toggleFlight(),
    },
    {
      get label() {
        return showCoords ? "COORDS: ON" : "COORDS: OFF";
      },
      run: () => {
        showCoords = !showCoords;
        saveNow();
      },
    },
  ];
  const mouse = { x: -1, y: -1, clicked: false, moved: false, wheel: 0 };
  const updateMouse = (e: MouseEvent): void => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    mouse.x = ((e.clientX - rect.left) / rect.width) * VIEW_W;
    mouse.y = ((e.clientY - rect.top) / rect.height) * VIEW_H;
  };
  canvas.addEventListener("pointermove", (e) => {
    updateMouse(e);
    mouse.moved = true;
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    updateMouse(e);
    mouse.clicked = true;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      mouse.wheel += e.deltaY;
    },
    { passive: true },
  );
  let jumpLatch = false;
  let downLatch = false;
  let attackLatch = false;
  let dashLatch = false;
  let acc = 0;
  let last = performance.now();
  let elapsed = 0;
  let hitLagTime = 0;
  let lastNoManaAttemptId = 0;
  let lastPitFallDamageId = 0;
  let warpFlash = 0;
  // True after a warp until the player steps off the arrival portal, so the
  // destination portal doesn't immediately bounce them back.
  let warpLocked = false;
  const WARP_FLASH_TIME = 0.35;
  // Persistence: enabled once the initial save has been restored (or skipped).
  let saveEnabled = false;
  let saveTimer = 0;
  const SAVE_INTERVAL = 1;

  /** Snapshot the current character, position and session totals to storage. */
  function saveNow(): void {
    if (!saveEnabled || gameOver) return;
    writeSavedGame({
      mapIndex: levelIndex,
      x: player.x,
      y: player.y,
      facing: player.facing,
      level: player.level,
      exp: player.exp,
      gold: player.gold,
      kills: player.kills,
      health: player.health,
      mana: player.mana,
      totalExpEarned,
      totalDamageDealt,
      timePlayed: elapsed,
      showCoords,
    });
  }

  /** Clear per-map entities and transient effects (used on restarts, warps and map loads). */
  function resetTransientState(): void {
    resetEnemies();
    orbs.length = 0;
    damageNumbers.length = 0;
    levelUps.length = 0;
    chargeCarried.length = 0;
    shakeTime = 0;
    hitLagTime = 0;
    warpFlash = 0;
    warpLocked = false;
  }

  /** Restore a saved game, clamping everything into the target map's bounds. */
  function restoreSavedGame(save: SavedGame): void {
    const targetIndex = Math.min(Math.max(0, save.mapIndex), LEVELS.length - 1);
    const target = LEVELS[targetIndex];
    const halfW = PLAYER_SIZE.w / 2;
    const x = Math.min(Math.max(save.x, halfW), Math.max(halfW, target.pixelWidth - halfW));
    const y = Math.min(Math.max(save.y, PLAYER_SIZE.h), Math.max(PLAYER_SIZE.h, target.pixelHeight));
    levelIndex = targetIndex;
    level = target;
    minimap = minimaps[targetIndex];
    player.restore(
      x,
      y,
      {
        facing: save.facing,
        level: save.level,
        exp: save.exp,
        gold: save.gold,
        kills: save.kills,
        health: save.health,
        mana: save.mana,
      },
      target,
    );
    resetTransientState();
    totalExpEarned = save.totalExpEarned;
    totalDamageDealt = save.totalDamageDealt;
    elapsed = save.timePlayed;
    showCoords = save.showCoords;
    camera.snap(cameraTarget(), level.pixelWidth, level.pixelHeight);
  }

  function cameraTarget() {
    return { x: player.x, y: player.y - PLAYER_SIZE.h / 2, facing: player.facing };
  }

  /** Portal currently overlapping the hero, if any. */
  function portalAtPlayer(): Portal | undefined {
    const box = player.hitbox;
    return level.portals.find((portal) => rectsOverlap(box, portal));
  }

  function restart(): void {
    player.spawnAt(level.spawn.x, level.spawn.y);
    resetTransientState();
    camera.snap(cameraTarget(), level.pixelWidth, level.pixelHeight);
    saveNow();
  }

  /** Moves the hero into another map, keeping their stats and gear. */
  function enterLevel(
    targetIndex: number,
    x: number,
    y: number,
    options: { facing?: -1 | 1; warpLocked?: boolean; warpFlash?: number } = {},
  ): void {
    const target = LEVELS[targetIndex];
    if (!target) return;
    levelIndex = targetIndex;
    level = target;
    minimap = minimaps[targetIndex] ?? makeMinimap(target);
    player.teleport(x, y);
    player.facing = options.facing ?? 1;
    resetTransientState();
    warpFlash = options.warpFlash ?? 0;
    warpLocked = options.warpLocked ?? false;
    camera.snap(cameraTarget(), level.pixelWidth, level.pixelHeight);
    saveNow();
  }

  /** Warps the hero through `portal`, keeping their stats and gear. */
  function warpTo(portal: Portal): void {
    const target = LEVELS[portal.targetLevel];
    if (!target) return;
    enterLevel(portal.targetLevel, portal.targetX, portal.targetY, {
      facing: portal.targetX > target.pixelWidth / 2 ? -1 : 1,
      warpLocked: true,
      warpFlash: WARP_FLASH_TIME,
    });
  }

  /** Devtools map select: drop the hero at the chosen map's spawn point. */
  function selectMap(targetIndex: number): void {
    const target = LEVELS[targetIndex];
    if (!target) return;
    enterLevel(targetIndex, target.spawn.x, target.spawn.y);
  }

  /** Freezes play and shows the game over screen with the run's stats. */
  function triggerGameOver(): void {
    if (gameOver) return;
    gameOver = true;
    gameOverAge = 0;
    gameOverHover = false;
    showMenu = false;
    menuTabHover = -1;
    menuResetHover = false;
    showDevtools = false;
    mapDropdownOpen = false;
    jumpLatch = false;
    downLatch = false;
    attackLatch = false;
    dashLatch = false;
    gameOverStats = {
      mapName: MAP_NAMES[levelIndex] ?? "PLAINS 1",
      level: player.level,
      kills: player.kills,
      expEarned: totalExpEarned,
      damageDealt: totalDamageDealt,
      timePlayed: elapsed,
    };
    // Respawn from game over wipes all progress, so don't leave a dead save behind.
    clearSavedGame();
  }

  /**
   * Start over from the first map as a fresh level-1 hero, losing all
   * progression and session stats (used by game-over respawn and reset).
   */
  function resetRunProgress(): void {
    // Back to the first map's spawn; enterLevel clears enemies, orbs, effects
    // and resets the camera, while resetProgress wipes level/EXP/kills.
    const first = LEVELS[0];
    enterLevel(0, first.spawn.x, first.spawn.y);
    player.resetProgress();
    player.respawn(); // full vitals + mercy invulnerability at the spawn point
    totalExpEarned = 0;
    totalDamageDealt = 0;
    elapsed = 0;
    acc = 0;
    saveTimer = 0;
    menuStatsScroll = 0;
    saveNow();
  }

  /**
   * RESPAWN button / confirm / reset after game over: start over from the
   * first map as a fresh level-1 hero, losing all progression and session stats.
   */
  function respawnFromGameOver(): void {
    if (!gameOver) return;
    gameOver = false;
    gameOverAge = 0;
    gameOverHover = false;
    resetRunProgress();
  }

  const savedGame = loadSavedGame();
  if (savedGame) restoreSavedGame(savedGame);
  else restart();
  saveEnabled = true;
  window.addEventListener("pagehide", saveNow);
  window.addEventListener("beforeunload", saveNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveNow();
  });

  function render(): void {
    const activeLevelUp = levelUps[levelUps.length - 1];
    const shakeAmount =
      shakeTime > 0
        ? Math.max(1, Math.round((shakeTime / LEVEL_UP.shakeTime) * LEVEL_UP.shakeStrength))
        : 0;
    const shakeX = shakeAmount ? Math.round(Math.sin(elapsed * 90) * shakeAmount) : 0;
    const shakeY = shakeAmount ? Math.round(Math.cos(elapsed * 75) * shakeAmount) : 0;
    const camX = Math.round(camera.x) + shakeX;
    const camY = Math.round(camera.y) + shakeY;

    ctx.imageSmoothingEnabled = false;
    drawBackground(ctx, sky, camera.x + shakeX, elapsed);

    ctx.save();
    ctx.translate(-camX, -camY);
    drawTiles(ctx, level, camX, camY);
    drawPortals(ctx, level, elapsed);
    drawChargedWake(ctx, player);
    const respawnPreviews = enemySlots.flatMap((slot) =>
      slot.respawnTimers
        .filter((timeLeft) => timeLeft <= MUSHROOM.respawnBlinkTime)
        .map((timeLeft) => {
          const blinkElapsed = MUSHROOM.respawnBlinkTime - timeLeft;
          return {
            x: slot.x,
            y: slot.y,
            animTime: blinkElapsed,
            visible: Math.floor(blinkElapsed / MUSHROOM.respawnBlinkInterval) % 2 === 0,
          };
        }),
    );
    drawEnemies(ctx, mushroomSheet, mushroomFlashSheet, enemies, player.maxHealth, respawnPreviews);
    drawExpOrbs(ctx, orbs);

    // The sprite frame is bottom-center anchored to the hitbox.
    const dx = Math.round(player.x) - sheet.frameWidth / 2;
    const dy = Math.round(player.y) - sheet.frameHeight;
    const animTime =
      player.state === "attack"
        ? player.attackTime
        : player.state === "dash"
          ? player.isChargedDashing
            ? player.chargedDashTime
            : player.dashTime
          : player.animTime;
    // Sheets painted before the dash row existed fall back to the run frames.
    let anim: string = sheet.animations[player.state] ? player.state : "run";
    // Per-combo attack rows (attack1/attack2/attack3) are optional; otherwise
    // every combo hit shares the single "attack" row.
    if (player.state === "attack") {
      const comboAnim = `attack${player.comboStep + 1}`;
      if (sheet.animations[comboAnim]) anim = comboAnim;
    }
    drawDashTrail(ctx, sheet, player);
    // Red silhouette flash while hurt; white/gold flash while levelling up;
    // otherwise blink during post-hit immunity.
    const blink = player.invulnTimer > 0 && Math.floor(elapsed * 20) % 2 === 0;
    if (player.flashTimer > 0) {
      drawAnimation(ctx, playerFlashSheet, anim, animTime, dx, dy, player.facing === -1);
    } else if (activeLevelUp && activeLevelUp.age < 0.3) {
      const useWhite =
        activeLevelUp.age < 0.08 || (activeLevelUp.age >= 0.16 && activeLevelUp.age < 0.22);
      const glowSheet = useWhite ? playerWhiteSheet : playerGoldSheet;
      drawAnimation(ctx, glowSheet, anim, animTime, dx, dy, player.facing === -1);
    } else if (!blink) {
      drawAnimation(ctx, sheet, anim, animTime, dx, dy, player.facing === -1);
    }
    drawCharge(ctx, player);
    drawSlash(ctx, player);
    // "Press Up" keycap prompt while standing in an unlocked warp portal.
    if (!warpLocked && portalAtPlayer()) {
      drawPortalPrompt(ctx, player, elapsed);
    }
    drawLevelUpWorld(ctx, levelUps);
    drawDamageNumbers(ctx, damageNumbers);
    ctx.restore();

    // Brief pale icy flash when stepping through a warp portal.
    if (warpFlash > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, warpFlash / WARP_FLASH_TIME) * 0.4;
      ctx.fillStyle = COLORS.ice;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.restore();
    }

    drawHud(ctx, player, level, minimap, activeLevelUp ? activeLevelUp.age : null);
    if (showCoords) drawCoordOverlay(ctx, player.x, player.y);
    drawLevelUpOverlay(ctx, levelUps);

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
      const body = player.hitbox;
      ctx.strokeRect(
        Math.round(body.x) - camX + 0.5,
        Math.round(body.y) - camY + 0.5,
        body.w - 1,
        body.h - 1,
      );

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
      // Portal warp boxes
      for (const portal of level.portals) {
        ctx.strokeStyle = "#73eff7";
        ctx.strokeRect(
          Math.round(portal.x) - camX + 0.5,
          Math.round(portal.y) - camY + 0.5,
          portal.w - 1,
          portal.h - 1,
        );
      }
      // Camera deadzone (where the player can move before the camera follows)
      ctx.strokeStyle = "#73eff7";
      const ccx = Math.round(camera.x + VIEW_W / 2) - camX;
      const ccy = Math.round(camera.y + VIEW_H / 2) - camY;
      ctx.strokeRect(ccx - 24 + 0.5, ccy - 16 + 0.5, 48 - 1, 32 - 1);
    }

    if (showDevtools) {
      drawDevtoolsPanel(ctx, player, devtoolsItems, devtoolsSelected, devtoolsHover, devtoolsScrollRow, {
        options: MAP_NAMES,
        selectedIndex: levelIndex,
        focused: devtoolsSelected === 0,
        hovered: devtoolsMapHover,
        open: mapDropdownOpen,
        highlightedIndex: mapDropdownHighlight,
      });
    } else if (showMenu) {
      drawCharacterMenu(ctx, player, menuTab, menuTabHover, menuStatsScroll, menuResetHover);
    }

    if (gameOver) drawGameOver(ctx, gameOverStats, gameOverAge, gameOverHover);
  }

  function frame(now: number): void {
    const frameTime = Math.min((now - last) / 1000, MAX_FRAME_TIME);
    last = now;

    const clicked = mouse.clicked;
    const mouseMoved = mouse.moved;
    const wheel = mouse.wheel;
    mouse.clicked = false;
    mouse.moved = false;
    mouse.wheel = 0;

    // Game over: freeze the simulation and wait for RESPAWN (click or Enter/Space/R).
    if (gameOver) {
      gameOverAge += frameTime;
      const respawnReady = gameOverAge >= GAME_OVER_INPUT_DELAY;
      gameOverHover = respawnReady && pointInRect(mouse.x, mouse.y, gameOverRespawnRect());
      canvas.style.cursor = gameOverHover ? "pointer" : "default";
      if (respawnReady) {
        const clickedRespawn = clicked && gameOverHover;
        if (clickedRespawn || input.wasPressed("confirm") || input.wasPressed("reset")) {
          respawnFromGameOver();
        }
      }
      input.endFrame();
      render();
      requestAnimationFrame(frame);
      return;
    }

    // The character menu (Tab) and devtools panel (M) pause the simulation while open.
    if (input.wasPressed("devtools")) {
      showDevtools = !showDevtools;
      mapDropdownOpen = false;
      if (showDevtools) showMenu = false;
    }
    if (input.wasPressed("menu")) {
      if (showMenu) {
        showMenu = false;
      } else {
        showMenu = true;
        showDevtools = false;
        menuTab = "character";
        menuTabHover = -1;
        menuResetHover = false;
        menuStatsScroll = 0;
      }
      mapDropdownOpen = false;
    } else if (input.wasPressed("closeMenu")) {
      if (showDevtools && mapDropdownOpen) {
        mapDropdownOpen = false;
      } else {
        showMenu = false;
        showDevtools = false;
      }
    }
    if (input.wasPressed("debug")) showDebug = !showDebug;

    devtoolsHover = -1;
    devtoolsMapHover = false;
    if (showDevtools) {
      const buttons = devtoolsButtonRects(devtoolsItems.length, devtoolsScrollRow);
      const field = devtoolsMapSelectRect();
      const optionRects = mapDropdownOpen ? devtoolsMapOptionRects(MAP_NAMES.length) : [];
      const hoveredField = pointInRect(mouse.x, mouse.y, field);
      const hoveredOption = optionRects.findIndex((rect) => pointInRect(mouse.x, mouse.y, rect));
      const hovered = mapDropdownOpen
        ? undefined
        : buttons.find((btn) => pointInRect(mouse.x, mouse.y, btn));
      devtoolsHover = hovered ? hovered.index : -1;
      devtoolsMapHover = hoveredField;
      canvas.style.cursor = hovered || hoveredField || hoveredOption >= 0 ? "pointer" : "default";

      if (mapDropdownOpen) {
        // While the map list is expanded, up/down moves the highlight and
        // Enter/Space (or a click) picks a map; Esc closes just the list.
        if (input.wasPressed("jump")) {
          mapDropdownHighlight =
            (mapDropdownHighlight - 1 + MAP_NAMES.length) % MAP_NAMES.length;
        }
        if (input.wasPressed("down")) {
          mapDropdownHighlight = (mapDropdownHighlight + 1) % MAP_NAMES.length;
        }
        // Only follow the mouse when it actually moves, so a resting cursor
        // doesn't override keyboard navigation.
        if (mouseMoved && hoveredOption >= 0) mapDropdownHighlight = hoveredOption;
        if (input.wasPressed("confirm")) {
          selectMap(mapDropdownHighlight);
          mapDropdownOpen = false;
        } else if (clicked) {
          if (hoveredOption >= 0) {
            selectMap(hoveredOption);
          }
          mapDropdownOpen = false;
        }
      } else {
        // Two-column grid navigation: left/right moves between columns,
        // up/down by rows, and up from the top row returns to the map dropdown.
        if (devtoolsSelected === 0) {
          if (input.wasPressed("down") && devtoolsItems.length > 0) devtoolsSelected = 1;
        } else {
          const gridIndex = devtoolsSelected - 1;
          const col = gridIndex % 2;
          if (input.wasPressed("left") && col === 1) devtoolsSelected -= 1;
          if (
            input.wasPressed("right") &&
            col === 0 &&
            gridIndex + 1 < devtoolsItems.length
          ) {
            devtoolsSelected += 1;
          }
          if (input.wasPressed("jump")) {
            if (gridIndex >= 2) devtoolsSelected -= 2;
            else devtoolsSelected = 0;
          }
          if (input.wasPressed("down") && gridIndex + 2 < devtoolsItems.length) {
            devtoolsSelected += 2;
          }
        }
        let activate = -1;
        if (input.wasPressed("confirm")) {
          if (devtoolsSelected === 0) {
            mapDropdownOpen = true;
            mapDropdownHighlight = levelIndex;
          } else {
            activate = devtoolsSelected - 1;
          }
        }
        if (clicked && hoveredField) {
          devtoolsSelected = 0;
          mapDropdownOpen = true;
          mapDropdownHighlight = levelIndex;
        } else if (clicked && hovered) {
          devtoolsSelected = hovered.index + 1;
          activate = hovered.index;
        }
        if (activate >= 0) devtoolsItems[activate]?.run();
      }
      devtoolsSelected = Math.min(devtoolsSelected, Math.max(0, devtoolsItems.length));
      devtoolsScrollRow = clampDevtoolsScroll(
        Math.max(0, devtoolsSelected - 1),
        devtoolsItems.length,
        devtoolsScrollRow,
      );
    } else if (showMenu) {
      // Pause-menu tabs: click a tab or cycle with left/right.
      const tabRects = characterMenuTabRects();
      menuTabHover = tabRects.findIndex((rect) => pointInRect(mouse.x, mouse.y, rect));
      menuResetHover =
        menuTab === "about" && pointInRect(mouse.x, mouse.y, characterMenuResetRect());
      canvas.style.cursor = menuTabHover >= 0 || menuResetHover ? "pointer" : "default";
      const tabCount = CHARACTER_MENU_TABS.length;
      const tabIndex = Math.max(
        0,
        CHARACTER_MENU_TABS.findIndex((tab) => tab.id === menuTab),
      );
      if (input.wasPressed("left")) {
        menuTab = CHARACTER_MENU_TABS[(tabIndex - 1 + tabCount) % tabCount].id;
      }
      if (input.wasPressed("right")) {
        menuTab = CHARACTER_MENU_TABS[(tabIndex + 1) % tabCount].id;
      }
      if (clicked && menuTabHover >= 0) {
        menuTab = CHARACTER_MENU_TABS[menuTabHover].id;
      }
      if (menuTab === "character") {
        if (input.wasPressed("jump")) {
          menuStatsScroll = clampCharacterMenuStatsScroll(menuStatsScroll - 1);
        }
        if (input.wasPressed("down")) {
          menuStatsScroll = clampCharacterMenuStatsScroll(menuStatsScroll + 1);
        }
        if (wheel !== 0) {
          menuStatsScroll = clampCharacterMenuStatsScroll(menuStatsScroll + Math.sign(wheel));
        }
      } else if (menuTab === "about") {
        if ((clicked && menuResetHover) || input.wasPressed("confirm")) {
          resetRunProgress();
          showMenu = false;
          menuTabHover = -1;
          menuResetHover = false;
          canvas.style.cursor = "default";
        }
      }
    } else {
      menuTabHover = -1;
      menuResetHover = false;
      canvas.style.cursor = "default";
    }

    if (showMenu || showDevtools) {
      // Drop buffered edge inputs so closing the menu doesn't trigger old presses.
      acc = 0;
      jumpLatch = false;
      downLatch = false;
      attackLatch = false;
      dashLatch = false;
      input.endFrame();
      render();
      requestAnimationFrame(frame);
      return;
    }

    acc += frameTime;
    elapsed += frameTime;
    saveTimer += frameTime;
    if (saveTimer >= SAVE_INTERVAL) {
      saveTimer = 0;
      saveNow();
    }

    // Edge-triggered input is latched until a physics step consumes it.
    if (input.wasPressed("jump")) jumpLatch = true;
    if (input.wasPressed("down")) downLatch = true;
    if (input.wasPressed("attack")) attackLatch = true;
    if (input.wasPressed("dash")) dashLatch = true;
    if (input.wasPressed("reset")) restart();

    const left = input.isDown("left");
    const right = input.isDown("right");
    const jumpHeld = input.isDown("jump");
    const downHeld = input.isDown("down");
    const attackHeld = input.isDown("attack");

    let steps = 0;
    while (acc >= FIXED_DT && steps < 16) {
      // Hit lag: freeze the simulation for a beat when a swing connects so the
      // impact lands. Buffered edge inputs stay latched until play resumes.
      if (hitLagTime > 0) {
        hitLagTime -= FIXED_DT;
        // Snap away float residue so e.g. 3/60 s is exactly 6 fixed steps, not 7.
        if (hitLagTime < 1e-6) hitLagTime = 0;
        acc -= FIXED_DT;
        steps++;
        continue;
      }
      const stepInput = {
        left,
        right,
        jumpHeld,
        jumpPressed: jumpLatch,
        downHeld,
        downPressed: downLatch,
        attackPressed: attackLatch,
        attackHeld,
        dashPressed: dashLatch,
      };
      jumpLatch = false;
      downLatch = false;
      attackLatch = false;
      dashLatch = false;
      player.update(FIXED_DT, stepInput, level);
      if (warpFlash > 0) warpFlash = Math.max(0, warpFlash - FIXED_DT);

      // Lethal pit fall: the hero is left at 0 HP, so end the step and show game over.
      if (player.health <= 0) {
        triggerGameOver();
        acc -= FIXED_DT;
        steps++;
        break;
      }

      // Warp portals: stand in one and press Up (jump) to warp to the linked
      // level. After arriving on a portal the warp stays locked until you step
      // off it so you can't bounce straight back.
      const portal = portalAtPlayer();
      if (!portal) {
        warpLocked = false;
      } else if (!warpLocked && stepInput.jumpPressed) {
        warpTo(portal);
        acc -= FIXED_DT;
        steps++;
        continue;
      }

      if (player.noManaAttemptId !== lastNoManaAttemptId) {
        lastNoManaAttemptId = player.noManaAttemptId;
        spawnFloatingText(player.x, player.y - PLAYER_SIZE.h - 8, "NO MANA", COLORS.slate);
      }
      if (player.pitFallDamageId !== lastPitFallDamageId) {
        lastPitFallDamageId = player.pitFallDamageId;
        spawnDamage(player.x, player.y - PLAYER_SIZE.h - 4, player.lastPitFallDamage, COLORS.wine);
      }
      // Sweep enemies hit by a charged dash along in front of the hero, then
      // launch them all when the dash ends.
      if (player.isChargedDashing) {
        for (const enemy of chargeCarried) enemy.setChargeCarryAnchor(player.x, player.facing);
      } else if (chargeCarried.length > 0) {
        for (const enemy of chargeCarried) {
          enemy.releaseChargeCarry(MUSHROOM.chargedKnockbackMultiplier);
        }
        chargeCarried.length = 0;
      }
      for (const enemy of enemies) enemy.update(FIXED_DT, level);

      // Sword hits: one hit per enemy per swing.
      const sword = player.attackHitbox;
      if (sword) {
        for (const enemy of enemies) {
          if (enemy.isDead) continue;
          if (!rectsOverlap(sword, enemy.hitbox)) continue;
          const dealt = enemy.takeHit(player.attackDamage, player.x, player.attackId);
          // White popup = damage dealt by the player; normal sword hits restore mana,
          // but the charged dash must not refuel itself.
          if (dealt > 0) {
            totalDamageDealt += dealt;
            if (!player.isChargedDashing) player.restoreMana(ATTACK.manaOnHit);
            hitLagTime = ATTACK.hitLagTime;
            const damageScale = player.isChargedDashing
              ? player.isStrongChargedDash
                ? 1.4
                : 1.2
              : player.comboStep === player.comboLength - 1
                ? 1.2
                : 1;
            spawnDamage(enemy.x, enemy.y - enemy.height - 3, dealt, COLORS.white, damageScale);
            if (player.isChargedDashing && !enemy.isDead) {
              enemy.startChargeCarry(player.x, player.facing);
              chargeCarried.push(enemy);
            }
            // Defeated enemies count toward the character's kill total, drop exp orbs
            // and award gold with a coin popup above the player.
            if (enemy.isDead) {
              const goldReward = enemy.goldReward;
              player.kills += 1;
              player.gold += goldReward;
              spawnExpOrbs(orbs, enemy.x, enemy.y - enemy.height / 2, enemy.expReward);
              spawnFloatingText(
                player.x,
                player.y - PLAYER_SIZE.h - 10,
                `+${goldReward}`,
                COLORS.gold,
                1.2,
                0.8,
                "coin",
              );
            }
          }
        }
      }

      // Enemy contact damages the player (with knockback + i-frames) and the
      // live body pushes the player out so you can't walk through enemies.
      for (const enemy of enemies) {
        if (enemy.isDead) continue;
        // Devtools flight passes freely through enemies without contact damage.
        if (player.isFlying) continue;
        // The charged dash is a momentum strike: it passes through enemies
        // without taking contact damage or getting shoved out of the dash.
        if (player.isChargedDashing || !enemy.canHurtPlayer) continue;
        const enemyBox = enemy.hitbox;
        if (!rectsOverlap(player.hitbox, enemyBox)) continue;
        const dealt = player.takeDamage(enemy.contactDamage, enemy.x);
        if (dealt > 0) {
          // Red popup = damage taken by the player.
          spawnDamage(player.x, player.y - PLAYER_SIZE.h - 4, dealt, COLORS.wine);
        }
        player.resolveBodyCollision(enemyBox, level);
        if (player.health <= 0) {
          triggerGameOver();
          break;
        }
      }
      if (gameOver) {
        acc -= FIXED_DT;
        steps++;
        break;
      }

      // Defeated enemies (by sword or by falling out of the world) start a
      // respawn timer for their spawn point, then come back after the delay.
      // The first respawn also schedules a second mushroom 15 s later, up to
      // MUSHROOM.maxAlivePerSpawn live mushrooms from that spawn point.
      const alivePerSlot = new Array<number>(enemySlots.length).fill(0);
      for (const enemy of enemies) {
        if (enemy.spawnIndex < 0) continue;
        if (!enemy.isDead) {
          alivePerSlot[enemy.spawnIndex] += 1;
          continue;
        }
        if (enemy.respawnQueued) continue;
        const slot = enemySlots[enemy.spawnIndex];
        if (!slot) continue;
        enemy.respawnQueued = true;
        slot.respawnTimers.push(MUSHROOM.respawnTime);
      }
      for (const slot of enemySlots) {
        const timers = slot.respawnTimers;
        for (let i = timers.length - 1; i >= 0; i--) {
          timers[i] -= FIXED_DT;
          if (timers[i] > 0) continue;
          timers.splice(i, 1);
          if (alivePerSlot[slot.index] >= MUSHROOM.maxAlivePerSpawn) continue;
          spawnEnemy(slot.index);
          alivePerSlot[slot.index] += 1;
          if (!slot.extraQueued) {
            slot.extraQueued = true;
            timers.push(MUSHROOM.respawnTime);
          }
        }
      }

      // Drop enemies whose squash animation has finished.
      for (let i = enemies.length - 1; i >= 0; i--) {
        if (enemies[i].isGone) enemies.splice(i, 1);
      }

      // Bounce exp orbs around; collect any that reach the player.
      for (let i = orbs.length - 1; i >= 0; i--) {
        const orb = orbs[i];
        if (orb.update(FIXED_DT, level, player)) {
          const prevLevel = player.level;
          const prevMaxHealth = player.maxHealth;
          const prevMaxMana = player.maxMana;
          const gained = player.gainExp(orb.value);
          totalExpEarned += orb.value;
          if (gained > 0) triggerLevelUp(prevLevel, prevMaxHealth, prevMaxMana);
          spawnFloatingText(orb.x, orb.y - 4, `+${orb.value}`, COLORS.gold);
          orbs.splice(i, 1);
        } else if (orb.isOutOfWorld(level)) {
          orbs.splice(i, 1);
        }
      }

      // Float damage popups upward and drop expired ones.
      for (let i = damageNumbers.length - 1; i >= 0; i--) {
        const number = damageNumbers[i];
        number.age += FIXED_DT;
        number.y += number.vy * FIXED_DT;
        if (number.age >= number.life) damageNumbers.splice(i, 1);
      }

      // Advance level-up celebrations and camera shake.
      if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - FIXED_DT);
      for (let i = levelUps.length - 1; i >= 0; i--) {
        levelUps[i].age += FIXED_DT;
        if (levelUps[i].age >= LEVEL_UP.duration) levelUps.splice(i, 1);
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
