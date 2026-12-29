import { ATTACK, PHYSICS, PLAYER_SIZE, TILE } from "./config";
import { Level, SOLID, ONEWAY, tileAt, isSolid } from "./level";

export interface PlayerInput {
  left: boolean;
  right: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  attackPressed: boolean;
}

export type PlayerState = "idle" | "run" | "jump" | "fall" | "attack";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const EPS = 1e-4;

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(value + maxDelta, target);
  if (value > target) return Math.max(value - maxDelta, target);
  return value;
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
  /** Set for one step when the player fell out of the world; main loop snaps the camera. */
  justRespawned = false;

  private coyote = 0;
  private buffer = 0;
  private jumping = false;
  private attacking = false;
  private attackBuffer = 0;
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
    return this.attacking;
  }

  /** True only while the blade can hit things (the middle of the swing). */
  get isAttackActive(): boolean {
    return this.attacking && this.attackTime >= ATTACK.activeStart && this.attackTime < ATTACK.activeEnd;
  }

  /** World-space hitbox while the blade is active, otherwise null. */
  get attackHitbox(): Rect | null {
    if (!this.isAttackActive) return null;
    const { near, far, top, bottom } = ATTACK.hitbox;
    return {
      x: this.facing === 1 ? this.x + near : this.x - far,
      y: this.y - top,
      w: far - near,
      h: top - bottom,
    };
  }

  spawnAt(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.onGround = false;
    this.state = "idle";
    this.animTime = 0;
    this.attackTime = 0;
    this.justRespawned = false;
    this.coyote = 0;
    this.buffer = 0;
    this.jumping = false;
    this.attacking = false;
    this.attackBuffer = 0;
    this.safeX = x;
    this.safeY = y;
  }

  respawn(): void {
    this.spawnAt(this.safeX, this.safeY);
    this.justRespawned = true;
  }

  update(dt: number, input: PlayerInput, level: Level): void {
    this.animTime += dt;

    // ---- facing + sword attack ------------------------------------------------
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    // Turn before starting a swing so a same-step attack goes the way you pressed.
    if (dir !== 0 && !this.attacking) this.facing = dir > 0 ? 1 : -1;

    // A press during recovery is remembered and starts the next swing on the first free step.
    this.attackBuffer = input.attackPressed ? ATTACK.bufferTime : Math.max(0, this.attackBuffer - dt);
    if (this.attacking) {
      this.attackTime += dt;
      if (this.attackTime >= ATTACK.duration) {
        this.attacking = false;
        this.attackTime = 0;
      }
    }
    if (this.attackBuffer > 0 && !this.attacking) {
      this.attacking = true;
      this.attackTime = 0;
      this.attackBuffer = 0;
    }

    // ---- horizontal movement -------------------------------------------------
    // Facing is locked mid-swing; pressing the other way brakes instead of turning.
    if (dir !== 0 && (!this.attacking || dir === this.facing)) {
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
    this.buffer = input.jumpPressed ? PHYSICS.jumpBufferTime : Math.max(0, this.buffer - dt);

    if (this.buffer > 0 && this.coyote > 0) {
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
    this.vy = Math.min(this.vy + PHYSICS.gravity * dt, PHYSICS.maxFallSpeed);

    this.moveX(this.vx * dt, level);
    this.moveY(this.vy * dt, level);

    // Fell out of the world (bottomless pit).
    if (this.y > level.pixelHeight + 48) {
      this.respawn();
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
    if (this.attacking) this.state = "attack";
    else if (!this.onGround) this.state = this.vy < 0 ? "jump" : "fall";
    else if (Math.abs(this.vx) > 8) this.state = "run";
    else this.state = "idle";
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
