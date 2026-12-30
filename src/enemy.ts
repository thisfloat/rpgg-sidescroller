import {
  MUSHROOM,
  PHYSICS,
  TILE,
  mushroomContactDamage,
  mushroomExpReward,
  mushroomGoldReward,
  mushroomMaxHealth,
  mushroomWalkSpeed,
  randomMushroomLevel,
} from "./config";
import { Level, ONEWAY, SOLID, isSolid, tileAt } from "./level";
import type { Rect } from "./player";

export type MushroomState = "walk" | "idle" | "hurt" | "dead";

const EPS = 1e-4;

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(value + maxDelta, target);
  if (value > target) return Math.max(value - maxDelta, target);
  return value;
}

/** A patrolling mushroom: turns at walls and ledges, staggers when hit, squashes when out of HP. */
export class Mushroom {
  /** Hitbox bottom-center, world px. */
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  facing: 1 | -1 = -1;
  onGround = false;
  state: MushroomState = "walk";
  /** Displayed enemy level above its head. */
  level = 1;
  maxHealth: number = MUSHROOM.health;
  health: number = MUSHROOM.health;
  /** Time since spawn/hurt, drives animation. */
  animTime = 0;
  /** Seconds into the death animation (0 while alive). */
  deadTimer = 0;
  /** Seconds left showing the white "took a hit" silhouette flash. */
  flashTimer = 0;
  /** Sword swing id that last hit this enemy, so one swing only hits once. */
  lastAttackId = -1;
  /** Index of this enemy's spawn point in `level.enemySpawns` (used for respawning). */
  spawnIndex = -1;
  /** True once this enemy's death has queued a respawn at its spawn point. */
  respawnQueued = false;

  private hurtTimer = 0;
  /** Seconds left before the next walk/idle transition (walkTimer while walking). */
  private walkTimer = 0;
  private idleTimer = 0;
  /** Swept along in front of the hero by a charged dash until it ends. */
  private carriedByCharge = false;
  private carryDir: 1 | -1 = 1;
  private carryOffset = 0;
  private carryTargetX = 0;
  /** Seconds after a charged launch during which touching the hero is harmless. */
  private contactGraceTimer = 0;

  get halfW(): number {
    return MUSHROOM.size.w / 2;
  }
  get height(): number {
    return MUSHROOM.size.h;
  }

  get isDead(): boolean {
    return this.state === "dead";
  }

  /** True once the death animation has played out and the enemy can be removed. */
  get isGone(): boolean {
    return this.state === "dead" && this.deadTimer >= MUSHROOM.deathTime;
  }

  /** False while carried or briefly after a charged launch. */
  get canHurtPlayer(): boolean {
    return !this.carriedByCharge && this.contactGraceTimer <= 0;
  }

  /** Contact damage dealt to the player, scaled by this mushroom's level. */
  get contactDamage(): number {
    return mushroomContactDamage(this.level);
  }

  /** Total EXP dropped when squashed, scaled by this mushroom's level. */
  get expReward(): number {
    return mushroomExpReward(this.level);
  }

  /** Gold awarded when squashed, scaled by this mushroom's level. */
  get goldReward(): number {
    return mushroomGoldReward(this.level);
  }

  /** Patrol speed in px/s, scaled by this mushroom's level. */
  get walkSpeed(): number {
    return mushroomWalkSpeed(this.level);
  }

  get hitbox(): Rect {
    return {
      x: this.x - this.halfW,
      y: this.y - this.height,
      w: MUSHROOM.size.w,
      h: MUSHROOM.size.h,
    };
  }

  spawnAt(x: number, y: number, level: number = randomMushroomLevel()): void {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.facing = -1;
    this.onGround = false;
    this.state = "walk";
    // Every spawn (including respawns) rolls a fresh level and stat line.
    this.level = Math.max(1, Math.floor(level));
    this.maxHealth = mushroomMaxHealth(this.level);
    this.health = this.maxHealth;
    this.animTime = 0;
    this.deadTimer = 0;
    this.flashTimer = 0;
    this.lastAttackId = -1;
    this.respawnQueued = false;
    this.hurtTimer = 0;
    this.walkTimer = randomRange(MUSHROOM.pauseEveryMin, MUSHROOM.pauseEveryMax);
    this.idleTimer = 0;
    this.carriedByCharge = false;
    this.carryDir = 1;
    this.carryOffset = 0;
    this.carryTargetX = 0;
    this.contactGraceTimer = 0;
  }

  /**
   * Apply sword damage. Returns the full incoming damage (0 if this swing
   * already hit or the mushroom is dead) so the caller can show the damage
   * number, even when the hit overkills. Non-lethal hits knock it away from
   * `fromX` and briefly stagger it.
   */
  takeHit(damage: number, fromX: number, attackId: number): number {
    if (this.state === "dead" || this.lastAttackId === attackId) return 0;
    this.lastAttackId = attackId;
    const applied = Math.min(damage, this.health);
    this.health -= applied;
    this.flashTimer = MUSHROOM.flashTime;
    if (this.health <= 0) {
      this.health = 0;
      this.state = "dead";
      this.deadTimer = 0;
      this.vx = 0;
      this.vy = 0;
      return damage;
    }
    const dir = this.x >= fromX ? 1 : -1;
    this.state = "hurt";
    this.hurtTimer = MUSHROOM.hurtTime;
    this.walkTimer = randomRange(MUSHROOM.pauseEveryMin, MUSHROOM.pauseEveryMax);
    this.facing = dir === 1 ? -1 : 1; // turn to face the attacker
    this.vx = dir * MUSHROOM.hurtKnockbackX;
    this.vy = MUSHROOM.hurtKnockbackY;
    this.onGround = false;
    return damage;
  }

  /**
   * Sweep this enemy along in front of the hero during a charged dash, keeping
   * its initial relative offset (at least `MUSHROOM.chargedCarryOffset`) until
   * the dash ends.
   */
  startChargeCarry(heroX: number, dir: 1 | -1): void {
    this.carriedByCharge = true;
    this.carryDir = dir;
    this.carryOffset = Math.max(MUSHROOM.chargedCarryOffset, (this.x - heroX) * dir);
    this.carryTargetX = heroX + dir * this.carryOffset;
    this.state = "hurt";
    this.hurtTimer = MUSHROOM.hurtTime;
    this.vx = 0;
    this.vy = 0;
    this.onGround = false;
  }

  /** Move the carry anchor along with the hero's current position. */
  setChargeCarryAnchor(heroX: number, dir: 1 | -1): void {
    if (!this.carriedByCharge) return;
    this.carryDir = dir;
    this.carryTargetX = heroX + dir * this.carryOffset;
  }

  /** Launch away from the hero when the charged dash finishes. */
  releaseChargeCarry(knockbackMultiplier: number): void {
    if (!this.carriedByCharge) return;
    this.carriedByCharge = false;
    this.state = "hurt";
    this.hurtTimer = MUSHROOM.hurtTime;
    this.contactGraceTimer = MUSHROOM.chargedCarryGraceTime;
    this.facing = this.carryDir === 1 ? -1 : 1;
    this.vx = this.carryDir * MUSHROOM.hurtKnockbackX * knockbackMultiplier;
    this.vy = MUSHROOM.hurtKnockbackY * knockbackMultiplier;
    this.onGround = false;
  }

  update(dt: number, level: Level): void {
    this.animTime += dt;
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.contactGraceTimer = Math.max(0, this.contactGraceTimer - dt);

    if (this.state === "dead") {
      this.deadTimer += dt;
      return;
    }

    if (this.carriedByCharge) {
      this.moveX(this.carryTargetX - this.x, level);
      return;
    }

    if (this.state === "hurt") {
      this.hurtTimer = Math.max(0, this.hurtTimer - dt);
      this.vx = approach(this.vx, 0, 260 * dt);
      // Stay in control-less hurt state until the knockback slide has fully
      // played out, otherwise switching to "walk" mid-flight snaps the enemy
      // back toward the attacker while it is still being flung away.
      if (this.hurtTimer <= 0 && this.onGround && Math.abs(this.vx) <= 1) {
        this.state = "walk";
      }
    } else if (this.state === "idle") {
      this.vx = 0;
      this.idleTimer -= dt;
      if (this.idleTimer <= 0) {
        this.idleTimer = 0;
        this.state = "walk";
        this.walkTimer = randomRange(MUSHROOM.pauseEveryMin, MUSHROOM.pauseEveryMax);
      }
    } else {
      this.vx = this.facing * this.walkSpeed;
      this.walkTimer -= dt;
      if (this.walkTimer <= 0) {
        this.state = "idle";
        this.idleTimer = randomRange(MUSHROOM.pauseMin, MUSHROOM.pauseMax);
        this.vx = 0;
      }
    }

    this.vy = Math.min(this.vy + PHYSICS.gravity * dt, PHYSICS.maxFallSpeed);
    const hitWall = this.moveX(this.vx * dt, level);
    this.moveY(this.vy * dt, level);

    if (this.state === "walk") {
      if (hitWall) {
        this.facing = this.facing === 1 ? -1 : 1;
      } else if (this.onGround && !this.hasGroundAhead(level)) {
        // Don't walk off ledges — turn around at the edge.
        this.facing = this.facing === 1 ? -1 : 1;
      }
    }

    // If it somehow ends up out of the world (e.g. spawned over a pit), kill it quietly.
    if (this.y > level.pixelHeight + 48) {
      this.state = "dead";
      this.deadTimer = MUSHROOM.deathTime;
    }
  }

  /** Is the tile under the next step walkable? Used for ledge detection. */
  private hasGroundAhead(level: Level): boolean {
    const aheadX = this.x + this.facing * (this.halfW + 2);
    const tx = Math.floor(aheadX / TILE);
    if (tx < 0 || tx >= level.width) return false;
    const ty = Math.floor((this.y + 1) / TILE);
    const t = tileAt(level, tx, ty);
    return t === SOLID || t === ONEWAY;
  }

  /** Move horizontally against solid tiles. Returns true if a wall blocked movement. */
  private moveX(dx: number, level: Level): boolean {
    if (dx === 0) return false;
    const half = this.halfW;
    const ty0 = Math.floor((this.y - this.height) / TILE);
    const ty1 = Math.floor((this.y - EPS) / TILE);
    // Sub-step so a large sweep (e.g. carried by a charged dash) can't tunnel
    // past a wall and land inside a thick solid block.
    const maxStep = TILE / 2;
    let remaining = dx;
    let hitWall = false;

    while (remaining !== 0) {
      const step = Math.max(-maxStep, Math.min(maxStep, remaining));
      remaining -= step;
      let nx = this.x + step;
      if (step > 0) {
        const tx = Math.floor((nx + half) / TILE);
        for (let ty = ty0; ty <= ty1; ty++) {
          if (isSolid(level, tx, ty)) {
            nx = tx * TILE - half - EPS;
            hitWall = true;
            break;
          }
        }
      } else {
        const tx = Math.floor((nx - half) / TILE);
        for (let ty = ty0; ty <= ty1; ty++) {
          if (isSolid(level, tx, ty)) {
            nx = (tx + 1) * TILE + half;
            hitWall = true;
            break;
          }
        }
      }
      this.x = nx;
      if (hitWall) break;
    }
    return hitWall;
  }

  /** Move vertically with tile collision (solid + one-way platforms). */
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
        if (t === SOLID || (t === ONEWAY && prevBottom <= topEdge + EPS)) {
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
