import palette from "../palette.json";

// Internal render resolution. The canvas is scaled up by an integer factor
// with nearest-neighbor filtering so every pixel stays crisp.
export const VIEW_W = 320;
export const VIEW_H = 180;
export const TILE = 16;

// Physics runs at a fixed 120 Hz step regardless of monitor refresh rate.
export const FIXED_DT = 1 / 120;
export const MAX_FRAME_TIME = 0.25;

// All movement tuning lives here — change a number, save, and the dev server reloads.
export const PHYSICS = {
  runSpeed: 110, // px/s
  groundAccel: 1000, // px/s^2
  groundDecel: 1300,
  airAccel: 650,
  airDecel: 250,
  gravity: 900, // px/s^2
  maxFallSpeed: 420, // px/s
  jumpSpeed: 290, // initial upward velocity -> ~47px max jump (~3 tiles)
  jumpCutSpeed: 120, // release jump early and upward speed is clamped to this
  coyoteTime: 0.1, // s after leaving a ledge where a jump still works
  jumpBufferTime: 0.12, // s before landing that a jump press is remembered
  dropThroughTime: 0.2, // s one-way platforms are ignored after pressing Down on one
} as const;

// Three-hit sword combo tuning. Each entry is one hit; the active window is when
// `player.attackHitbox` is live. A press during a swing (or shortly after it ends)
// carries into the next hit; hit 3 wraps back to hit 1 if you keep pressing.
export const ATTACK = {
  damage: 10, // base HP removed per connected sword hit (before per-hit multiplier)
  manaOnHit: 5, // mana restored each time a normal sword hit damages an enemy
  manaFlashTime: 0.3, // s the HUD mana bar flashes when a hit restores mana
  hitLagTime: 3 / 60, // s the simulation freezes when a swing connects (3 frames at 60 fps)
  combo: [
    {
      damageMultiplier: 1,
      duration: 0.3, // s, full swing including recovery
      activeStart: 0.07, // s from swing start when the blade starts hitting
      activeEnd: 0.21, // s from swing start when the blade stops hitting
      hitbox: {
        near: 2, // px in front of the player's center
        far: 26, // px in front of the player's center (sword reach)
        top: 28, // px above the feet
        bottom: 2, // px above the feet
      },
      lungeSpeed: 60, // small step forward on hit 1
      lungeTime: 0.05,
    },
    {
      damageMultiplier: 1.25,
      duration: 0.28,
      activeStart: 0.06,
      activeEnd: 0.19,
      hitbox: {
        near: 2,
        far: 28,
        top: 30,
        bottom: 0,
      },
      lungeSpeed: 80, // short step forward on hit 2
      lungeTime: 0.06,
    },
    {
      // Finisher: a slower, wider swing with extra reach.
      damageMultiplier: 2,
      duration: 0.42,
      activeStart: 0.1,
      activeEnd: 0.28,
      hitbox: {
        near: 0,
        far: 32,
        top: 34,
        bottom: 0,
      },
      lungeSpeed: 110, // bigger step forward on the finisher
      lungeTime: 0.09,
    },
  ],
  bufferTime: 0.1, // s a press is remembered once the current swing/dash frees up
  comboResetTime: 0.32, // s after a swing ends to continue the combo
  restartDelay: 0.25, // s pause after hit 3 finishes before a new combo can start
} as const;

// Charged dash attack: hold the attack button until the charge is full and the
// gravity-free dash strike fires automatically. A normal charge takes 1.5x the
// base time and deals 300% damage; holding the third combo attack (or pressing
// during hit 3 / shortly after it) starts a strong charge that takes 0.5x the
// base time and deals 500% damage.
export const CHARGE_ATTACK = {
  chargeTime: 0.6, // base s the attack button must be held before the dash fires
  normalChargeTimeMultiplier: 1.5, // normal charged attack charge time = 1.5x base (0.9 s)
  strongChargeTimeMultiplier: 0.25, // strong charge time = 0.25x base (0.15 s)
  strongChargeWindow: 0.6, // s after combo hit 3 ends where a press starts a strong charge
  chargeAnimDelay: 0.2, // s of holding before normal charge sparks appear (hides them on normal taps)
  strongChargeAnimDelay: 0.1, // s of holding before strong charge sparks appear (hides them on spam taps)
  manaCost: 25, // mana spent when the charged dash fires; needs this much to start charging
  noManaDelay: 0.2, // s the attack button must be held before a denied charge shows feedback
  noManaFlashTime: 0.45, // s the "NO MANA" popup and HUD mana-bar flash last after a denied charge
  damageMultiplier: 3, // normal charged dash: 300% of level-scaled base attack damage, floored
  strongDamageMultiplier: 5, // strong charged dash: 500% of level-scaled base attack damage, floored
  dashDuration: 0.18, // s of forward travel once the dash fires
  dashSpeed: 133, // px/s while charged-dashing -> ~24 px total (1.5 tiles)
  activeStart: 0.01, // s from dash start when the blade starts hitting
  activeEnd: 0.17, // s from dash start when the blade stops hitting
  // Normal (blue) charged attack: 75% the size/height of the strong one.
  normalHitbox: {
    near: 0, // px in front of the player's center
    far: 25.5, // 75% of the strong reach
    top: 24, // 75% of the strong height
    bottom: 0, // px above the feet
  },
  // Strong (post-finisher) charged attack keeps the full-size hitbox.
  hitbox: {
    near: 0, // px in front of the player's center
    far: 34, // px in front of the player's center (wider than the finisher)
    top: 32, // px above the feet
    bottom: 0, // px above the feet
  },
  afterimageInterval: 0.03, // s between afterimages along the charged dash
  afterimageLife: 0.22, // s each charged-dash afterimage takes to fade out
  wakeLife: 0.38, // s the glowing damage corridor lingers after the dash ends
} as const;

// Dash tuning (Left Shift). A short, gravity-free horizontal burst in the held
// direction (or facing). Usable once per airtime.
export const DASH = {
  duration: 0.12, // s of high-speed travel
  speed: 330, // px/s while dashing -> ~40 px total (2.5 tiles)
  cooldown: 0.28, // s after a dash ends before the next one can start
  bufferTime: 0.1, // s a press just before the dash is available is remembered
  afterimageInterval: 0.04, // s between afterimages dropped along the dash
  afterimageLife: 0.18, // s each afterimage takes to fade out
} as const;

// Devtools flight mode: free movement in any direction, ignoring gravity and tiles.
// Attacking cancels flight.
export const FLIGHT = {
  horizontalSpeedMultiplier: 4, // 4x run speed left/right
  verticalSpeedMultiplier: 2, // 2x run speed up/down
} as const;

// Collision box of the player (the sprite itself is 32x24, anchored bottom-center).
export const PLAYER_SIZE = { w: 10, h: 20 } as const;

// Player health and how getting bumped by an enemy feels.
export const PLAYER_VITALS = {
  invulnTime: 1.0, // s of blinking immunity after taking a hit
  hurtTime: 0.18, // s of lost control while knockback carries you
  knockbackX: 130, // px/s away from the enemy
  knockbackY: -170, // px/s upward pop
  flashTime: 0.12, // s the hero flashes red when hurt
  regenInterval: 0.5, // s between passive health/mana regeneration ticks
  regenHealth: 1, // HP restored per tick (up to max HP)
  regenMana: 1, // mana restored per tick (up to max mana)
  pitFallDamage: 25, // HP lost when falling into a pit (respawns at last safe ground)
} as const;

// Growth curves: each stat starts at `base` on level 1 and multiplies by
// `growth` for every level after that. Adjust these numbers to reshape
// progression without touching the level-up logic.
export interface GrowthCurve {
  base: number;
  growth: number;
}

export const EXP_CURVE = {
  base: 100, // exp needed to go from level 1 to level 2
  growth: 1.5, // multiplier applied to the requirement for each level after 1
} satisfies GrowthCurve;

export const HEALTH_CURVE = {
  base: 100, // max HP at level 1
  growth: 1.1, // multiplier applied to max HP for each level after 1
} satisfies GrowthCurve;

export const MANA_CURVE = {
  base: 100, // max mana at level 1
  growth: 1.1, // multiplier applied to max mana for each level after 1
} satisfies GrowthCurve;

export const DAMAGE_CURVE = {
  base: ATTACK.damage, // base sword damage per hit at level 1
  growth: 1.1, // multiplier applied to base attack damage for each level after 1
} satisfies GrowthCurve;

/** Value of `curve` at a given `level` (rounded, minimum 1). */
export function curveValue(curve: GrowthCurve, level: number): number {
  const steps = Math.max(0, level - 1);
  return Math.max(1, Math.round(curve.base * Math.pow(curve.growth, steps)));
}

/** Value of `curve` at a given `level` without rounding (for speed-like stats). */
export function curveValueExact(curve: GrowthCurve, level: number): number {
  const steps = Math.max(0, level - 1);
  return Math.max(0, curve.base * Math.pow(curve.growth, steps));
}

/** Exp required to advance from `level` to `level + 1`. */
export function expToNextLevel(level: number): number {
  return curveValue(EXP_CURVE, level);
}

/** Max HP at the given character level. */
export function maxHealthAtLevel(level: number): number {
  return curveValue(HEALTH_CURVE, level);
}

/** Max mana at the given character level. */
export function maxManaAtLevel(level: number): number {
  return curveValue(MANA_CURVE, level);
}

/** Base sword damage per hit at the given character level (before multipliers). */
export function attackDamageAtLevel(level: number): number {
  return curveValue(DAMAGE_CURVE, level);
}

// Level-up celebration tuning: banner timing, particles, ring and camera shake.
export const LEVEL_UP = {
  duration: 1.6, // s the banner and HUD pulse effects last
  hudPulseTime: 0.7, // s the level badge stays enlarged
  hudFlashTime: 0.35, // s the EXP bar flashes white
  shakeTime: 0.35, // s of camera shake
  shakeStrength: 3, // max camera shake offset in px
  ringLife: 0.5, // s expanding shockwave rings take to fade
  particleCount: 28, // sparkles thrown out from the hero
  bannerPopTime: 0.22, // s title pop-in animation
  countUpDelay: 0.12, // s before the LV number starts counting up
  countUpTime: 0.38, // s to count up to the new level
  fadeTime: 0.4, // s banner fades/slides out at the end
  textScale: 2, // level-up title size relative to normal pixel text
} as const;

// Experience orbs dropped by defeated enemies. They pop out, bounce on the
// ground, then fly to the player once the player is close enough.
export const EXP_ORB = {
  maxOrbs: 5, // max orbs per reward; the reward (which grows with the enemy EXP curve) is split across them
  radius: 2.5, // collision/bounce radius in px
  gravity: 520, // px/s^2
  maxFallSpeed: 300, // px/s
  bounceX: 0.55, // horizontal speed kept on a wall hit
  bounceY: 0.42, // vertical speed kept on a ground bounce
  restSpeed: 28, // landings slower than this stop bouncing
  groundFriction: 140, // px/s^2 slow-down while rolling on the ground
  spawnSpeedX: 42, // horizontal fan speed out of the enemy
  spawnJitterX: 24, // extra random horizontal spread
  spawnSpeedY: 125, // base upward pop speed
  pickupDelay: 0.22, // s after spawn before a landed orb can be collected
  magnetRadius: 14, // px: orbs only home in once the player is right next to them
  magnetSpeed: 165, // px/s flight speed toward the player
  magnetAccel: 900, // px/s^2 steering toward the player
  collectRadius: 7, // px from the player's center when an orb counts as collected
} as const;

// Mushroom enemy tuning. It patrols the ground, turns at walls/ledges, and
// takes a full sword combo plus one hit (50 HP) to squash.
export const MUSHROOM = {
  size: { w: 12, h: 13 }, // hitbox, bottom-center anchored to the 16x16 frame
  walkSpeed: 26, // px/s
  pauseEveryMin: 0.8, // s of walking before it may stop for a moment
  pauseEveryMax: 6.0, // s of walking before it may stop for a moment
  pauseMin: 0.4, // s stood still
  pauseMax: 3.0, // s stood still
  health: 50,
  expReward: 25, // total experience dropped as EXP orbs when squashed
  goldReward: 10, // gold awarded directly to the player when squashed
  contactDamage: 10, // player HP lost when a live mushroom touches the hero
  hurtTime: 0.22, // s staggered after a non-lethal hit
  hurtKnockbackX: 90, // px/s away from the attacker
  hurtKnockbackY: -120, // px/s upward pop
  chargedKnockbackMultiplier: 1.5, // charged dash hits launch light enemies farther
  chargedCarryOffset: 14, // px ahead of the hero's center where swept enemies are held
  chargedCarryGraceTime: 0.35, // s released enemies are harmless so overlap can't hurt the hero
  flashTime: 0.12, // s the mushroom flashes white when hit by the sword
  deathTime: 0.4, // s the death animation plays before the enemy is removed
  respawnTime: 15, // s after being defeated before it respawns at its spawn point
  maxAlivePerSpawn: 2, // max live mushrooms from one spawn point (a second joins after the first respawn)
  respawnBlinkTime: 1.5, // s before respawning that it blinks into view at the spawn point
  respawnBlinkInterval: 0.1, // s per on/off blink step while materializing
} as const;

// Every time a mushroom spawns (first spawn and each respawn) it rolls a random
// level within its map's inclusive range (`Level.monsterLevels` in level.ts),
// and its stats are derived from the curves below. Higher levels are rarer:
// each level above the map's `min` has `weightFalloff` times the weight of the
// level before it. With 0.4, map 1's levels 1-3 roll at roughly
// 64% / 26% / 10%, so level 3 stays a rare sight, and map 2's levels 4-9 roll
// at roughly 60% / 24% / 10% / 4% / 1.5% / 0.6%. Lower it to make high levels
// rarer still, or raise it toward 1 for a flatter spread.
export const MUSHROOM_LEVEL_SPAWN = {
  weightFalloff: 0.4, // weight multiplier per level above min (0 = only min ever spawns)
} as const;

// Per-level mushroom stat curves (same `base` / `growth` shape as the player
// curves above): level 1 uses `base`, and every level after that multiplies by
// `growth`. Health, damage, EXP and gold are rounded to whole numbers; speed is
// kept exact so a small increase still shows up.
export const MUSHROOM_LEVEL_CURVES = {
  maxHealth: { base: MUSHROOM.health, growth: 1.5 }, // 50 -> 75 -> 113
  contactDamage: { base: MUSHROOM.contactDamage, growth: 1.5 }, // 10 -> 15 -> 23
  expReward: { base: MUSHROOM.expReward, growth: 1.5 }, // 25 -> 38 -> 56
  goldReward: { base: MUSHROOM.goldReward, growth: 1.5 }, // 10 -> 15 -> 23
  walkSpeed: { base: MUSHROOM.walkSpeed, growth: 1.1 }, // 26 -> 28.6 -> 31.5 px/s
} satisfies Record<string, GrowthCurve>;

export interface MonsterLevelRange {
  min: number;
  max: number;
}

/**
 * Random level for a newly spawned mushroom, inclusive of the range bounds and
 * weighted so each level above `min` is `weightFalloff` times as likely as the
 * one before it.
 */
export function randomMushroomLevel(range: MonsterLevelRange): number {
  const min = Math.max(1, Math.floor(range.min));
  const max = Math.max(1, Math.floor(range.max));
  if (max <= min) return min;
  const falloff = Math.max(0, MUSHROOM_LEVEL_SPAWN.weightFalloff);
  const weights: number[] = [];
  let totalWeight = 0;
  for (let level = min; level <= max; level++) {
    const weight = Math.pow(falloff, level - min); // 1, falloff, falloff^2, ...
    weights.push(weight);
    totalWeight += weight;
  }
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return min + i;
  }
  return max;
}

/** Max HP of a mushroom at the given enemy level. */
export function mushroomMaxHealth(level: number): number {
  return curveValue(MUSHROOM_LEVEL_CURVES.maxHealth, level);
}

/** Player HP lost when a mushroom of the given level touches the hero. */
export function mushroomContactDamage(level: number): number {
  return curveValue(MUSHROOM_LEVEL_CURVES.contactDamage, level);
}

/** Total EXP dropped by a mushroom of the given level. */
export function mushroomExpReward(level: number): number {
  return curveValue(MUSHROOM_LEVEL_CURVES.expReward, level);
}

/** Gold awarded by a mushroom of the given level. */
export function mushroomGoldReward(level: number): number {
  return curveValue(MUSHROOM_LEVEL_CURVES.goldReward, level);
}

/** Patrol speed (px/s) of a mushroom at the given enemy level. */
export function mushroomWalkSpeed(level: number): number {
  return curveValueExact(MUSHROOM_LEVEL_CURVES.walkSpeed, level);
}

// Named colors shared with the sprite generator and manifest. Edit palette.json.
export const COLORS = palette;
