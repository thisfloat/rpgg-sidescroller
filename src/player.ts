import {
  ATTACK,
  CHARGE_ATTACK,
  DASH,
  FLIGHT,
  PHYSICS,
  PLAYER_SIZE,
  PLAYER_VITALS,
  TILE,
  attackDamageAtLevel,
  expToNextLevel,
  maxHealthAtLevel,
  maxManaAtLevel,
} from "./config";
import { Level, SOLID, ONEWAY, tileAt, isSolid } from "./level";

export interface PlayerInput {
  left: boolean;
  right: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  downHeld: boolean;
  downPressed: boolean;
  attackPressed: boolean;
  attackHeld: boolean;
  dashPressed: boolean;
}

export type PlayerState = "idle" | "run" | "jump" | "fall" | "attack" | "dash";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A fading copy of the hero left behind by a dash (drawn by render.ts). */
export interface Afterimage {
  x: number;
  y: number;
  facing: 1 | -1;
  /** Seconds into the dash when it was dropped, for picking the animation frame. */
  time: number;
  age: number;
  life: number;
}

/** A fading energy wake marking the horizontal corridor hit by a charged dash. */
export interface ChargedDashWake {
  /** Hero center x where the charged dash started. */
  startX: number;
  /** Hero center x reached by the charged dash. */
  endX: number;
  /** Feet y of the dash path. */
  y: number;
  facing: 1 | -1;
  /** Seconds since the charged dash started. */
  age: number;
  /** Age at which the dash ended (null while it is still travelling). */
  endedAge: number | null;
  /** Seconds the corridor lingers after the dash ends. */
  life: number;
  /** True if this wake came from the stronger post-finisher charged attack. */
  strong: boolean;
}

const EPS = 1e-4;

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(value + maxDelta, target);
  if (value > target) return Math.max(value - maxDelta, target);
  return value;
}

/** True when the tile(s) under the feet at (x, y) are one-way platforms and nothing solid. */
function isOnOneWay(level: Level, x: number, y: number, halfW: number): boolean {
  const ty = Math.floor((y + 1) / TILE);
  const tx0 = Math.floor((x - halfW) / TILE);
  const tx1 = Math.floor((x + halfW - EPS) / TILE);
  let onOneWay = false;
  for (let tx = tx0; tx <= tx1; tx++) {
    const t = tileAt(level, tx, ty);
    if (t === SOLID) return false;
    if (t === ONEWAY) onOneWay = true;
  }
  return onOneWay;
}

export class Player {
  /** Hitbox bottom-center, world px. */
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  facing: 1 | -1 = 1;
  onGround = false;
  state: PlayerState = "idle";
  /** Time since spawn/respawn, drives looping animations. */
  animTime = 0;
  /** Seconds elapsed in the current sword swing (0 when not swinging). */
  attackTime = 0;
  /** Zero-based index of the current/last sword combo hit (0, 1, or 2). */
  comboStep = 0;
  /** Increments on every new swing so an enemy is only hit once per swing. */
  attackId = 0;
  /** Seconds the attack button has been held for a charged dash attack (0 when not charging). */
  chargeTimer = 0;
  /** True while charging / dashing the stronger charged attack unlocked after combo hit 3. */
  strongCharge = false;
  /** True when a held charge must wait for combo hit 3 to finish before building. */
  chargeWaitsForFinisher = false;
  /** Seconds left in the window after combo hit 3 where a press starts a strong charge. */
  strongChargeWindowTimer = 0;
  /** Seconds elapsed in the current charged dash attack (0 when not charged-dashing). */
  chargedDashTime = 0;
  /** Increments each time an attack press tries to charge without enough mana. */
  noManaAttemptId = 0;
  /** Seconds left flashing the "no mana" feedback on the HUD/hero popup. */
  noManaFlashTimer = 0;
  /** Seconds left flashing the HUD mana bar after a hit restores mana. */
  manaGainFlashTimer = 0;
  /** Increments each time the player falls into a pit and takes fall damage. */
  pitFallDamageId = 0;
  /** HP actually lost on the latest pit fall. */
  lastPitFallDamage = 0;
  /** Seconds elapsed in the current dash (0 when not dashing). */
  dashTime = 0;
  /** Seconds until the next dash is allowed (0 = ready). */
  dashCooldown = 0;
  /** Fading copies of the hero left behind while dashing, oldest first. */
  afterimages: Afterimage[] = [];
  /** Fading damage-corridor wakes left by charged dashes, oldest first. */
  chargedDashWakes: ChargedDashWake[] = [];
  /** Set for one step when the player fell out of the world; main loop snaps the camera. */
  justRespawned = false;
  /** Remaining HP (0 triggers a respawn). */
  health: number = maxHealthAtLevel(1);
  /** Remaining mana. */
  mana: number = maxManaAtLevel(1);
  /** Gold collected from defeated enemies. */
  gold: number = 0;
  /** Experience points toward the next level. */
  exp: number = 0;
  /** Current level (increases when exp reaches the level requirement). */
  level: number = 1;
  /** Monsters defeated by this character (shown in the character menu). */
  kills: number = 0;
  /** Seconds of post-hit immunity left (the hero blinks while > 0). */
  invulnTimer = 0;
  /** Seconds left showing the red "took damage" silhouette flash. */
  flashTimer = 0;
  /** Devtools flight mode: free movement ignoring gravity and tiles; attacking cancels it. */
  flying = false;

  private hurtTimer = 0;
  private coyote = 0;
  private buffer = 0;
  private jumping = false;
  private attacking = false;
  private attackBuffer = 0;
  private comboResetTimer = 0;
  private attackRestartDelay = 0;
  private lungeTimer = 0;
  private charging = false;
  private noManaHolding = false;
  private noManaHoldTimer = 0;
  private chargedDashing = false;
  private chargedDashDir: 1 | -1 = 1;
  private currentChargedWake: ChargedDashWake | null = null;
  private dashing = false;
  private dashDir: 1 | -1 = 1;
  private dashBuffer = 0;
  private airDashUsed = false;
  private afterimageTimer = 0;
  // Seconds accumulated toward the next passive health/mana regeneration tick.
  private regenTimer = 0;
  // Brief window after pressing Down on a one-way platform where it won't catch us.
  private dropTimer = 0;
  // Last place we stood on solid ground — respawn point after falling into a pit.
  private safeX = 0;
  private safeY = 0;

  get halfW(): number {
    return PLAYER_SIZE.w / 2;
  }
  get height(): number {
    return PLAYER_SIZE.h;
  }

  get isAttacking(): boolean {
    return this.attacking || this.chargedDashing;
  }

  get isFlying(): boolean {
    return this.flying;
  }

  /** Enable/disable devtools flight mode, dropping any attack or dash in progress. */
  setFlying(enabled: boolean): void {
    if (this.flying === enabled) return;
    this.flying = enabled;
    this.vx = 0;
    this.vy = 0;
    this.onGround = false;
    this.jumping = false;
    this.dashing = false;
    this.dashTime = 0;
    this.dashBuffer = 0;
    this.chargedDashing = false;
    this.chargedDashTime = 0;
    this.finishChargedWake();
    this.cancelAttack();
    this.dropTimer = 0;
    this.airDashUsed = false;
  }

  toggleFlight(): void {
    this.setFlying(!this.flying);
  }

  get isDashing(): boolean {
    return this.dashing;
  }

  /** True while the attack button is being held to build up a charged dash. */
  get isCharging(): boolean {
    return this.charging;
  }

  /** True while building the stronger charged attack unlocked shortly after combo hit 3. */
  get isStrongCharging(): boolean {
    return this.charging && this.strongCharge;
  }

  /** True while the stronger charged dash attack is travelling forward. */
  get isStrongChargedDash(): boolean {
    return this.chargedDashing && this.strongCharge;
  }

  /**
   * True when a press should start a strong charge: during hit 3, on a press
   * that queues/starts hit 3 (the third combo press), or shortly after hit 3.
   */
  get isStrongChargeWindow(): boolean {
    if (this.strongChargeWindowTimer > 0) return true;
    if (this.attacking) {
      return (
        this.comboStep === this.comboLength - 1 ||
        this.comboStep === this.comboLength - 2
      );
    }
    return (
      this.comboResetTimer > 0 &&
      (this.comboStep + 1) % this.comboLength === this.comboLength - 1
    );
  }

  /** Charge time for the type currently being built (normal = 1.5x, strong = 0.25x base). */
  get chargeDuration(): number {
    const multiplier = this.strongCharge
      ? CHARGE_ATTACK.strongChargeTimeMultiplier
      : CHARGE_ATTACK.normalChargeTimeMultiplier;
    return CHARGE_ATTACK.chargeTime * multiplier;
  }

  /** True once the hold has lasted long enough to show the charge animation. */
  get isChargeVisible(): boolean {
    const delay = this.strongCharge
      ? CHARGE_ATTACK.strongChargeAnimDelay
      : CHARGE_ATTACK.chargeAnimDelay;
    return this.charging && !this.chargeWaitsForFinisher && this.chargeTimer >= delay;
  }

  /** Charge progress from 0 to 1. */
  get chargeRatio(): number {
    return Math.min(1, this.chargeTimer / this.chargeDuration);
  }

  /** True once the charge is full and the charged dash is about to fire. */
  get isChargeReady(): boolean {
    return (
      this.charging &&
      !this.chargeWaitsForFinisher &&
      this.chargeTimer >= this.chargeDuration
    );
  }

  /** True when an attack press right now resolves into combo hit 3. */
  private get pressPlaysFinisher(): boolean {
    if (this.attacking) {
      return this.comboStep >= this.comboLength - 2;
    }
    return (
      this.comboResetTimer > 0 &&
      (this.comboStep + 1) % this.comboLength === this.comboLength - 1
    );
  }

  /** True while the charged dash attack is travelling forward. */
  get isChargedDashing(): boolean {
    return this.chargedDashing;
  }

  /** Timing and reach for the combo hit currently being played. */
  private get attackDef() {
    return ATTACK.combo[this.comboStep] ?? ATTACK.combo[0];
  }

  /** Total number of hits in the sword combo. */
  get comboLength(): number {
    return ATTACK.combo.length;
  }

  /** Base sword damage at the current level (before combo/charge multipliers). */
  get baseAttackDamage(): number {
    return attackDamageAtLevel(this.level);
  }

  /** Damage dealt by the current attack, floored to a whole number. */
  get attackDamage(): number {
    const base = this.baseAttackDamage;
    if (this.chargedDashing) {
      const multiplier = this.strongCharge
        ? CHARGE_ATTACK.strongDamageMultiplier
        : CHARGE_ATTACK.damageMultiplier;
      return Math.floor(base * multiplier);
    }
    return Math.floor(base * this.attackDef.damageMultiplier);
  }

  /** True only while the blade can hit things (the middle of a swing or charged dash). */
  get isAttackActive(): boolean {
    if (this.chargedDashing) {
      return (
        this.chargedDashTime >= CHARGE_ATTACK.activeStart &&
        this.chargedDashTime < CHARGE_ATTACK.activeEnd
      );
    }
    const { activeStart, activeEnd } = this.attackDef;
    return this.attacking && this.attackTime >= activeStart && this.attackTime < activeEnd;
  }

  /** World-space body hitbox, bottom-center anchored to (x, y). */
  get hitbox(): Rect {
    return {
      x: this.x - this.halfW,
      y: this.y - this.height,
      w: PLAYER_SIZE.w,
      h: PLAYER_SIZE.h,
    };
  }

  /** World-space hitbox while the blade is active, otherwise null. */
  get attackHitbox(): Rect | null {
    if (!this.isAttackActive) return null;
    const { near, far, top, bottom } = this.chargedDashing
      ? this.strongCharge
        ? CHARGE_ATTACK.hitbox
        : CHARGE_ATTACK.normalHitbox
      : this.attackDef.hitbox;
    return {
      x: this.facing === 1 ? this.x + near : this.x - far,
      y: this.y - top,
      w: far - near,
      h: top - bottom,
    };
  }

  /** Full spawn: resets motion, refills vitals and turns flight mode off. */
  spawnAt(x: number, y: number): void {
    this.resetKinematics(x, y);
    this.health = this.maxHealth;
    this.mana = this.maxMana;
    this.flying = false;
  }

  /** Wipes all character progression back to a fresh level-1 hero. */
  resetProgress(): void {
    this.level = 1;
    this.exp = 0;
    this.gold = 0;
    this.kills = 0;
    this.health = this.maxHealth;
    this.mana = this.maxMana;
  }

  /** Move to a new spot (warp portal) keeping current vitals and flight mode. */
  teleport(x: number, y: number): void {
    this.resetKinematics(x, y);
  }

  /** Restore a persisted character (position, facing and progression). */
  restore(
    x: number,
    y: number,
    state: {
      facing: 1 | -1;
      level: number;
      exp: number;
      gold: number;
      kills: number;
      health: number;
      mana: number;
    },
    level: Level,
  ): void {
    this.resetKinematics(x, y);
    this.facing = state.facing === -1 ? -1 : 1;
    this.level = Math.max(1, Math.floor(state.level));
    this.exp = Math.min(
      Math.max(0, Math.floor(state.exp)),
      Math.max(0, this.expToNextLevel - 1),
    );
    this.gold = Math.max(0, Math.floor(state.gold));
    this.kills = Math.max(0, Math.floor(state.kills));
    this.health = Math.min(this.maxHealth, Math.max(1, state.health));
    this.mana = Math.min(this.maxMana, Math.max(0, state.mana));
    this.flying = false;
    // Only remember the restored spot as the pit-fall respawn point when it is
    // solid ground; a mid-air save falls back to the map spawn instead.
    const belowTy = Math.floor((y + 1) / TILE);
    if (tileAt(level, Math.floor(x / TILE), belowTy) !== SOLID) {
      this.safeX = level.spawn.x;
      this.safeY = level.spawn.y;
    }
  }

  /** Clear movement, combat and transient effect state at (x, y). */
  private resetKinematics(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.onGround = false;
    this.state = "idle";
    this.animTime = 0;
    this.attackTime = 0;
    this.comboStep = 0;
    this.chargeTimer = 0;
    this.strongCharge = false;
    this.chargeWaitsForFinisher = false;
    this.strongChargeWindowTimer = 0;
    this.chargedDashTime = 0;
    this.noManaFlashTimer = 0;
    this.manaGainFlashTimer = 0;
    this.dashTime = 0;
    this.dashCooldown = 0;
    this.afterimages = [];
    this.chargedDashWakes = [];
    this.currentChargedWake = null;
    this.justRespawned = false;
    this.invulnTimer = 0;
    this.flashTimer = 0;
    this.hurtTimer = 0;
    this.coyote = 0;
    this.buffer = 0;
    this.jumping = false;
    this.attacking = false;
    this.attackBuffer = 0;
    this.comboResetTimer = 0;
    this.attackRestartDelay = 0;
    this.lungeTimer = 0;
    this.charging = false;
    this.noManaHolding = false;
    this.noManaHoldTimer = 0;
    this.chargedDashing = false;
    this.chargedDashDir = 1;
    this.dashing = false;
    this.dashDir = 1;
    this.dashBuffer = 0;
    this.airDashUsed = false;
    this.afterimageTimer = 0;
    this.regenTimer = 0;
    this.dropTimer = 0;
    this.safeX = x;
    this.safeY = y;
  }

  respawn(): void {
    this.spawnAt(this.safeX, this.safeY);
    this.justRespawned = true;
    // Brief mercy window so respawning on top of an enemy isn't an instant re-hit.
    this.invulnTimer = PLAYER_VITALS.invulnTime;
  }

  /** Falling into a pit costs HP, then respawns at the last safe ground. */
  private fallIntoPit(): void {
    const applied = Math.min(this.health, PLAYER_VITALS.pitFallDamage);
    const remainingHealth = this.health - applied;
    const mana = this.mana;
    this.pitFallDamageId += 1;
    this.lastPitFallDamage = applied;
    // Lethal fall damage is a death: leave the hero at 0 HP so the main loop
    // can show the game over screen instead of respawning automatically.
    if (remainingHealth <= 0) {
      this.health = 0;
      return;
    }
    this.respawn();
    // Carry over the reduced HP and current mana.
    this.health = remainingHealth;
    this.mana = Math.min(this.maxMana, mana);
  }

  /** Max HP at the current level. */
  get maxHealth(): number {
    return maxHealthAtLevel(this.level);
  }

  /** Max mana at the current level. */
  get maxMana(): number {
    return maxManaAtLevel(this.level);
  }

  /** Exp needed to reach the next level from the current one. */
  get expToNextLevel(): number {
    return expToNextLevel(this.level);
  }

  /**
   * Add experience, levelling up (and carrying over the remainder) as needed.
   * Levelling up refills HP and mana to their new maximums. Returns how many
   * levels were gained so callers can play the level-up celebration.
   */
  gainExp(amount: number): number {
    let gained = 0;
    this.exp += amount;
    while (this.exp >= this.expToNextLevel) {
      this.exp -= this.expToNextLevel;
      this.level += 1;
      gained += 1;
    }
    if (gained > 0) {
      this.health = this.maxHealth;
      this.mana = this.maxMana;
    }
    return gained;
  }

  /**
   * Directly set the character's level (used by the devtools panel). Clamps to
   * level 1+, keeps the experience bar below the next-level requirement and
   * keeps current HP/mana within the new maximums.
   */
  setLevel(level: number): void {
    const next = Math.max(1, Math.floor(level));
    if (next === this.level) return;
    this.level = next;
    this.health = Math.min(this.health, this.maxHealth);
    this.mana = Math.min(this.mana, this.maxMana);
    this.exp = Math.min(this.exp, this.expToNextLevel - 1);
  }

  /** Restore mana from a normal sword hit, capped at the current maximum. */
  restoreMana(amount: number): void {
    const before = this.mana;
    this.mana = Math.min(this.maxMana, this.mana + amount);
    if (this.mana > before) this.manaGainFlashTimer = ATTACK.manaFlashTime;
  }

  /**
   * Lose `amount` health from a hit coming from `fromX`, knocking back and
   * interrupting any swing/dash. Returns the HP actually lost (0 if ignored)
   * so the caller can show the damage number.
   */
  takeDamage(amount: number, fromX: number): number {
    if (this.invulnTimer > 0 || this.hurtTimer > 0) return 0;
    const applied = Math.min(amount, this.health);
    this.health -= applied;
    this.invulnTimer = PLAYER_VITALS.invulnTime;
    this.flashTimer = PLAYER_VITALS.flashTime;
    this.hurtTimer = PLAYER_VITALS.hurtTime;
    const dir = this.x >= fromX ? 1 : -1;
    this.vx = dir * PLAYER_VITALS.knockbackX;
    this.vy = PLAYER_VITALS.knockbackY;
    this.onGround = false;
    this.jumping = false;
    // Getting hit interrupts whatever you were doing and drops buffered inputs.
    this.attacking = false;
    this.attackTime = 0;
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.attackBuffer = 0;
    this.attackRestartDelay = 0;
    this.lungeTimer = 0;
    this.charging = false;
    this.chargeTimer = 0;
    this.strongCharge = false;
    this.chargeWaitsForFinisher = false;
    this.strongChargeWindowTimer = 0;
    this.chargedDashing = false;
    this.chargedDashTime = 0;
    this.finishChargedWake();
    this.dashing = false;
    this.dashTime = 0;
    this.dashBuffer = 0;
    return applied;
  }

  update(dt: number, input: PlayerInput, level: Level): void {
    this.animTime += dt;

    // ---- timers: dash cooldown + fading dash afterimages ------------------------
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    this.dropTimer = Math.max(0, this.dropTimer - dt);
    this.lungeTimer = Math.max(0, this.lungeTimer - dt);
    this.noManaFlashTimer = Math.max(0, this.noManaFlashTimer - dt);
    this.manaGainFlashTimer = Math.max(0, this.manaGainFlashTimer - dt);
    this.strongChargeWindowTimer = Math.max(0, this.strongChargeWindowTimer - dt);
    const controllable = this.hurtTimer <= 0;
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);

    // ---- passive regeneration: 2% of max HP and mana every 5 s ------------------
    this.regenTimer += dt;
    while (this.regenTimer >= PLAYER_VITALS.regenInterval) {
      this.regenTimer -= PLAYER_VITALS.regenInterval;
      if (this.health > 0) {
        this.health = Math.min(
          this.maxHealth,
          this.health + this.maxHealth * PLAYER_VITALS.regenPercent,
        );
      }
      this.mana = Math.min(this.maxMana, this.mana + this.maxMana * PLAYER_VITALS.regenPercent);
    }
    for (const ghost of this.afterimages) ghost.age += dt;
    while (this.afterimages.length > 0 && this.afterimages[0].age >= this.afterimages[0].life) {
      this.afterimages.shift();
    }
    for (const wake of this.chargedDashWakes) wake.age += dt;
    while (this.chargedDashWakes.length > 0) {
      const oldest = this.chargedDashWakes[0];
      if (oldest.endedAge === null || oldest.age < oldest.endedAge + oldest.life) break;
      this.chargedDashWakes.shift();
    }

    // ---- devtools flight mode: free movement anywhere in the map ------------------
    // Attacking cancels flight and falls through into the normal swing below.
    if (this.flying && input.attackPressed) this.setFlying(false);
    if (this.flying) {
      this.updateFlight(dt, input, level);
      return;
    }

    // ---- facing + dash + sword attack -------------------------------------------
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    // Turn before starting a swing/dash so a same-step press goes the way you pressed.
    // Swings and dashes lock facing until they finish.
    if (dir !== 0 && !this.attacking && !this.dashing && !this.chargedDashing && controllable) {
      this.facing = dir > 0 ? 1 : -1;
    }

    // ---- held attack charge ----------------------------------------------------
    // Pressing attack still starts the normal combo right away; keeping the
    // button held builds charge (if enough mana is available), and once full the
    // charged dash (aimed by the held direction / facing) fires automatically
    // while still held, spending CHARGE_ATTACK.manaCost.
    if (input.attackPressed && controllable) {
      if (this.mana >= CHARGE_ATTACK.manaCost) {
        this.charging = true;
        this.chargeTimer = 0;
        this.strongCharge = this.isStrongChargeWindow;
        // Holding the third combo attack lets hit 3 play out first; the strong
        // charge only begins building once the finisher finishes.
        this.chargeWaitsForFinisher = this.pressPlaysFinisher;
        this.noManaHolding = false;
        this.noManaHoldTimer = 0;
      } else {
        // Still do the normal swing; only show the denied-charge feedback if
        // the button stays held long enough to be a charge attempt, not a tap.
        this.noManaHolding = true;
        this.noManaHoldTimer = 0;
      }
    }
    if (this.noManaHolding) {
      if (!controllable || !input.attackHeld) {
        this.noManaHolding = false;
        this.noManaHoldTimer = 0;
      } else {
        this.noManaHoldTimer += dt;
        if (this.noManaHoldTimer >= CHARGE_ATTACK.noManaDelay) {
          this.noManaHolding = false;
          this.noManaHoldTimer = 0;
          this.noManaAttemptId += 1;
          this.noManaFlashTimer = CHARGE_ATTACK.noManaFlashTime;
        }
      }
    }
    if (this.charging) {
      if (!controllable || !input.attackHeld) {
        this.cancelCharge();
      } else if (!this.chargeWaitsForFinisher) {
        const chargeDuration = this.chargeDuration;
        this.chargeTimer = Math.min(chargeDuration, this.chargeTimer + dt);
        if (this.chargeTimer >= chargeDuration && !this.dashing) {
          if (this.mana >= CHARGE_ATTACK.manaCost) {
            this.mana -= CHARGE_ATTACK.manaCost;
            this.startChargedDash(dir);
          } else {
            this.cancelCharge();
          }
        }
      }
    }

    // A press during a swing is remembered until the swing finishes (plus any
    // post-finisher pause and the usual buffer) and chains into the next hit.
    // A press after a swing has a short grace period to continue the combo.
    if (input.attackPressed && controllable) {
      let wait = 0;
      if (this.chargedDashing) {
        wait = Math.max(0, CHARGE_ATTACK.dashDuration - this.chargedDashTime);
      } else if (this.attacking) {
        wait = Math.max(0, this.attackDef.duration - this.attackTime);
        if (this.comboStep === this.comboLength - 1) wait += ATTACK.restartDelay;
      } else if (this.attackRestartDelay > 0) {
        wait = this.attackRestartDelay;
      }
      this.attackBuffer = wait + ATTACK.bufferTime;
    } else {
      this.attackBuffer = Math.max(0, this.attackBuffer - dt);
    }

    this.attackRestartDelay = Math.max(0, this.attackRestartDelay - dt);

    if (this.attacking) {
      this.attackTime += dt;
      if (this.attackTime >= this.attackDef.duration) {
        const isFinisher = this.comboStep === this.comboLength - 1;
        if (isFinisher) {
          // Pause after hit 3 before the next combo can begin (a buffered press
          // waits out the pause instead of wrapping straight into hit 1).
          this.attacking = false;
          this.attackTime = 0;
          this.comboStep = 0;
          this.comboResetTimer = 0;
          this.attackRestartDelay = ATTACK.restartDelay;
          // Held third-attack charge starts building only now that hit 3 is over.
          this.chargeWaitsForFinisher = false;
          // Briefly after hit 3, pressing/holding attack activates the strong charge.
          this.strongChargeWindowTimer = CHARGE_ATTACK.strongChargeWindow;
        } else if (this.attackBuffer > 0) {
          this.startAttack(this.comboStep + 1);
        } else {
          this.attacking = false;
          this.attackTime = 0;
          // Wait a moment before dropping the combo so a late press still lands.
          this.comboResetTimer = ATTACK.comboResetTime;
        }
      }
    } else if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) {
        this.comboResetTimer = 0;
        this.comboStep = 0;
      }
    }

    // Same buffering idea for the dash. Pressing dash mid-swing cancels the attack
    // into a dash aimed by the held movement arrow / facing.
    if (input.dashPressed && controllable) {
      this.dashBuffer = DASH.bufferTime;
    } else {
      this.dashBuffer = Math.max(0, this.dashBuffer - dt);
    }
    if (this.dashing) {
      this.dashTime += dt;
      if (this.dashTime >= DASH.duration) this.endDash();
    } else if (this.chargedDashing) {
      this.chargedDashTime += dt;
      if (this.chargedDashTime >= CHARGE_ATTACK.dashDuration) this.endChargedDash();
    } else if (
      this.dashBuffer > 0 &&
      this.dashCooldown <= 0 &&
      (this.onGround || !this.airDashUsed)
    ) {
      this.startDash(dir);
    }

    if (
      this.attackBuffer > 0 &&
      !this.attacking &&
      !this.dashing &&
      !this.chargedDashing &&
      this.attackRestartDelay <= 0
    ) {
      const nextStep = this.comboResetTimer > 0 ? (this.comboStep + 1) % this.comboLength : 0;
      this.startAttack(nextStep);
    }

    // ---- horizontal movement -------------------------------------------------
    if (this.dashing) {
      this.vx = this.dashDir * DASH.speed;
    } else if (this.chargedDashing) {
      this.vx = this.chargedDashDir * CHARGE_ATTACK.dashSpeed;
    } else if (!controllable) {
      // Knocked back: let the knockback slide without steering input.
      this.vx = approach(this.vx, 0, PHYSICS.airDecel * dt);
    } else if (this.attacking) {
      // Left/right input is ignored mid-swing: the hit's own lunge carries us forward.
      if (this.lungeTimer > 0) {
        const lunge = this.facing * this.attackDef.lungeSpeed;
        this.vx = this.facing === 1 ? Math.max(this.vx, lunge) : Math.min(this.vx, lunge);
      } else {
        const decel = this.onGround ? PHYSICS.groundDecel : PHYSICS.airDecel;
        this.vx = approach(this.vx, 0, decel * dt);
      }
    } else if (dir !== 0) {
      const accel = this.onGround ? PHYSICS.groundAccel : PHYSICS.airAccel;
      this.vx = approach(this.vx, dir * PHYSICS.runSpeed, accel * dt);
    } else {
      const decel = this.onGround ? PHYSICS.groundDecel : PHYSICS.airDecel;
      this.vx = approach(this.vx, 0, decel * dt);
    }

    // ---- jump timers ----------------------------------------------------------
    // Coyote time: still allow a jump for a moment after walking off a ledge.
    this.coyote = this.onGround ? PHYSICS.coyoteTime : Math.max(0, this.coyote - dt);
    // Jump buffer: remember a jump press for a moment before touching the ground.
    this.buffer = input.jumpPressed && controllable ? PHYSICS.jumpBufferTime : Math.max(0, this.buffer - dt);

    // Pressing Down while standing on a one-way platform drops through it.
    if (
      input.downPressed &&
      this.onGround &&
      !this.dashing &&
      !this.chargedDashing &&
      controllable &&
      isOnOneWay(level, this.x, this.y, this.halfW)
    ) {
      this.dropTimer = PHYSICS.dropThroughTime;
      this.onGround = false;
      this.coyote = 0;
      this.jumping = false;
      this.vy = Math.max(this.vy, 0);
    }

    // No jumping out of a dash; a press near the end is buffered and fires on the next step.
    if (this.buffer > 0 && this.coyote > 0 && !this.dashing && !this.chargedDashing && controllable) {
      // Jumping cancels any sword swing/charge in progress, dropping the combo.
      if (this.attacking || this.charging) this.cancelAttack();
      this.vy = -PHYSICS.jumpSpeed;
      this.buffer = 0;
      this.coyote = 0;
      this.jumping = true;
      this.onGround = false;
    }

    // Variable jump height: letting go while rising cuts the jump short.
    if (this.jumping && !input.jumpHeld && this.vy < -PHYSICS.jumpCutSpeed) {
      this.vy = -PHYSICS.jumpCutSpeed;
      this.jumping = false;
    }
    if (this.vy >= 0) this.jumping = false;

    // ---- gravity + collision ---------------------------------------------------
    if (this.dashing || this.chargedDashing) {
      // Dashes are flat and gravity-free: a pure horizontal burst.
      this.vy = 0;
      this.moveX(this.vx * dt, level);
      this.moveY(0, level); // keeps onGround honest when dashing off a ledge
      // Grow the charged dash's damage corridor up to the hero's latest position.
      if (this.chargedDashing && this.currentChargedWake) {
        this.currentChargedWake.endX = this.x;
      }
      // Hitting a wall ends the burst early.
      if (this.vx === 0) {
        if (this.dashing) this.endDash();
        else this.endChargedDash();
      }
      if (this.dashing) {
        this.dropAfterimage(dt, this.dashTime, DASH.afterimageInterval, DASH.afterimageLife);
      } else {
        this.dropAfterimage(
          dt,
          this.chargedDashTime,
          CHARGE_ATTACK.afterimageInterval,
          CHARGE_ATTACK.afterimageLife,
        );
      }
    } else {
      this.vy = Math.min(this.vy + PHYSICS.gravity * dt, PHYSICS.maxFallSpeed);
      this.moveX(this.vx * dt, level);
      this.moveY(this.vy * dt, level);
    }

    // Touching the ground refreshes the once-per-airtime dash.
    if (this.onGround) this.airDashUsed = false;

    // Fell out of the world (bottomless pit).
    if (this.y > level.pixelHeight + 48) {
      this.fallIntoPit();
      return;
    }

    // Remember the last solid ground under our center: used as the respawn point.
    if (this.onGround) {
      const belowTy = Math.floor((this.y + 1) / TILE);
      const cx = Math.floor(this.x / TILE);
      if (tileAt(level, cx, belowTy) === SOLID) {
        this.safeX = this.x;
        this.safeY = this.y;
      }
    }

    // ---- animation state -------------------------------------------------------
    if (this.dashing || this.chargedDashing) this.state = "dash";
    else if (this.attacking) this.state = "attack";
    else if (!this.onGround) this.state = this.vy < 0 ? "jump" : "fall";
    else if (Math.abs(this.vx) > 8) this.state = "run";
    else this.state = "idle";
  }

  /** Free 8-way flight: arrow keys move horizontally, jump ascends, down descends. */
  private updateFlight(dt: number, input: PlayerInput, level: Level): void {
    const speedX = PHYSICS.runSpeed * FLIGHT.horizontalSpeedMultiplier;
    const speedY = PHYSICS.runSpeed * FLIGHT.verticalSpeedMultiplier;
    const dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const dy = (input.downHeld ? 1 : 0) - (input.jumpHeld ? 1 : 0);
    if (dx !== 0) this.facing = dx > 0 ? 1 : -1;
    this.vx = dx * speedX;
    this.vy = dy * speedY;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Stay inside the map bounds; flying never falls into pits or out of the world.
    const half = this.halfW;
    this.x = Math.min(Math.max(this.x, half), Math.max(half, level.pixelWidth - half));
    this.y = Math.min(Math.max(this.y, this.height), Math.max(this.height, level.pixelHeight));

    this.onGround = false;
    this.jumping = false;
    if (dy < 0) this.state = "jump";
    else if (dy > 0) this.state = "fall";
    else if (dx !== 0) this.state = "run";
    else this.state = "idle";
  }

  /** Begin a sword combo hit (zero-based step), locking facing until it chains or ends. */
  private startAttack(step: number): void {
    this.attacking = true;
    this.attackId += 1;
    this.comboStep = step;
    this.attackTime = 0;
    this.attackBuffer = 0;
    this.comboResetTimer = 0;
    this.attackRestartDelay = 0;
    if (step !== this.comboLength - 1) this.strongChargeWindowTimer = 0;
    this.lungeTimer = this.attackDef.lungeTime;
  }

  /** Drop any sword swing/combo and charge in progress (used by jump and dash cancels). */
  private cancelAttack(): void {
    this.attacking = false;
    this.attackTime = 0;
    this.comboStep = 0;
    this.attackBuffer = 0;
    this.comboResetTimer = 0;
    this.attackRestartDelay = 0;
    this.strongChargeWindowTimer = 0;
    this.lungeTimer = 0;
    this.cancelCharge();
  }

  private cancelCharge(): void {
    this.charging = false;
    this.chargeTimer = 0;
    this.strongCharge = false;
    this.chargeWaitsForFinisher = false;
  }

  /** Fire a full charge as a forward dash strike aimed toward `dir` / facing. */
  private startChargedDash(dir: number): void {
    const strong = this.strongCharge;
    // The charged dash replaces any normal swing/combo in progress.
    this.cancelAttack();
    this.chargedDashing = true;
    this.strongCharge = strong;
    this.chargedDashTime = 0;
    this.attackId += 1;
    if (dir !== 0) this.facing = dir > 0 ? 1 : -1;
    this.chargedDashDir = this.facing;
    this.vy = 0;
    this.jumping = false;
    this.afterimageTimer = 0; // drop the first ghost on this very step
    const wake: ChargedDashWake = {
      startX: this.x,
      endX: this.x,
      y: this.y,
      facing: this.facing,
      age: 0,
      endedAge: null,
      life: CHARGE_ATTACK.wakeLife,
      strong,
    };
    this.chargedDashWakes.push(wake);
    this.currentChargedWake = wake;
  }

  /** Stop extending the active wake so it begins fading where the dash ended. */
  private finishChargedWake(): void {
    if (!this.currentChargedWake) return;
    if (this.currentChargedWake.endedAge === null) {
      this.currentChargedWake.endedAge = this.currentChargedWake.age;
    }
    this.currentChargedWake = null;
  }

  private endChargedDash(): void {
    this.chargedDashing = false;
    this.chargedDashTime = 0;
    this.strongCharge = false;
    this.finishChargedWake();
    // Like the normal dash, bleed the burst down into a run instead of stopping dead.
    if (this.vx !== 0) this.vx = this.chargedDashDir * PHYSICS.runSpeed;
  }

  /** Begin a dash toward `dir` if nonzero, otherwise where we already face. */
  private startDash(dir: number): void {
    // A dash cancels any sword swing/charge in progress, dropping the combo.
    this.cancelAttack();
    this.chargedDashing = false;
    this.strongCharge = false;
    this.chargedDashTime = 0;
    this.finishChargedWake();
    this.dashing = true;
    this.dashTime = 0;
    this.dashBuffer = 0;
    if (dir !== 0) this.facing = dir > 0 ? 1 : -1;
    this.dashDir = this.facing;
    if (!this.onGround) this.airDashUsed = true;
    this.vy = 0;
    this.jumping = false;
    this.afterimageTimer = 0; // drop the first ghost on this very step
  }

  private endDash(): void {
    this.dashing = false;
    this.dashTime = 0;
    this.dashCooldown = DASH.cooldown;
    // The burst stops when the dash does: carry on at run speed if still moving,
    // or stay stopped if a wall ate the velocity. Holding the direction keeps
    // running seamlessly; letting go brakes to a stop.
    if (this.vx !== 0) this.vx = this.dashDir * PHYSICS.runSpeed;
  }

  private dropAfterimage(dt: number, time: number, interval: number, life: number): void {
    this.afterimageTimer -= dt;
    if (this.afterimageTimer > 0) return;
    this.afterimageTimer += interval;
    this.afterimages.push({
      x: this.x,
      y: this.y,
      facing: this.facing,
      time,
      age: 0,
      life,
    });
  }

  /**
   * Push the player's body out of a solid box (e.g. a live enemy) so you can't
   * walk through it. Resolves horizontally first, falling back to the vertical
   * axis only if a wall blocks the sideways push.
   */
  resolveBodyCollision(box: Rect, level: Level): void {
    const w = PLAYER_SIZE.w;
    const h = PLAYER_SIZE.h;
    const left = this.x - w / 2;
    const top = this.y - h;
    const overlapX = Math.min(left + w, box.x + box.w) - Math.max(left, box.x);
    const overlapY = Math.min(this.y, box.y + box.h) - Math.max(top, box.y);
    if (overlapX <= 0 || overlapY <= 0) return;

    const bodyCenterX = box.x + box.w / 2;
    // Push away from the body's center; on an exact tie back off the way we face.
    const dir = this.x > bodyCenterX ? 1 : this.x < bodyCenterX ? -1 : -this.facing;
    this.moveX(dir * overlapX, level);
    if (dir > 0 ? this.vx < 0 : this.vx > 0) this.vx = 0;

    // A wall may have stopped the sideways push; resolve on Y if still overlapping.
    const nx0 = this.x - w / 2;
    const ny0 = this.y - h;
    const stillOverlapping =
      nx0 < box.x + box.w && nx0 + w > box.x && ny0 < box.y + box.h && this.y > box.y;
    if (!stillOverlapping) return;
    const overlapYNow = Math.min(this.y, box.y + box.h) - Math.max(ny0, box.y);
    if (overlapYNow <= 0) return;
    const playerCenterY = this.y - h / 2;
    const bodyCenterY = box.y + box.h / 2;
    const dirY = playerCenterY < bodyCenterY ? -1 : 1;
    this.moveY(dirY * overlapYNow, level);
    if (dirY < 0) this.vy = Math.min(this.vy, 0);
    else this.vy = Math.max(this.vy, 0);
  }

  /** Move horizontally, then push out of any solid tile we ended up inside. */
  private moveX(dx: number, level: Level): void {
    if (dx === 0) return;
    let nx = this.x + dx;
    const half = this.halfW;
    const ty0 = Math.floor((this.y - this.height) / TILE);
    const ty1 = Math.floor((this.y - EPS) / TILE);

    if (dx > 0) {
      const tx = Math.floor((nx + half) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (isSolid(level, tx, ty)) {
          nx = tx * TILE - half - EPS;
          this.vx = 0;
          break;
        }
      }
    } else {
      const tx = Math.floor((nx - half) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (isSolid(level, tx, ty)) {
          nx = (tx + 1) * TILE + half;
          this.vx = 0;
          break;
        }
      }
    }
    this.x = nx;
  }

  /**
   * Move vertically with tile collision.
   * One-way platforms only stop us when we are falling and our feet were
   * above the platform top on the previous step.
   */
  private moveY(dy: number, level: Level): void {
    let ny = this.y + dy;
    const half = this.halfW;
    const tx0 = Math.floor((this.x - half) / TILE);
    const tx1 = Math.floor((this.x + half - EPS) / TILE);
    const prevBottom = this.y;

    this.onGround = false;

    if (dy >= 0) {
      const ty = Math.floor(ny / TILE);
      const topEdge = ty * TILE;
      for (let tx = tx0; tx <= tx1; tx++) {
        const t = tileAt(level, tx, ty);
        if (t === SOLID || (t === ONEWAY && this.dropTimer <= 0 && prevBottom <= topEdge + EPS)) {
          ny = topEdge;
          this.vy = 0;
          this.onGround = true;
          break;
        }
      }
    } else {
      const ty = Math.floor((ny - this.height) / TILE);
      for (let tx = tx0; tx <= tx1; tx++) {
        if (isSolid(level, tx, ty)) {
          ny = (ty + 1) * TILE + this.height;
          this.vy = 0;
          break;
        }
      }
    }
    this.y = ny;
  }
}
