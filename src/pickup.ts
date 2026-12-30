import { EXP_ORB, PLAYER_SIZE, TILE } from "./config";
import { Level, ONEWAY, SOLID, isSolid, tileAt } from "./level";
import type { Player } from "./player";

const EPS = 1e-4;

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(value + maxDelta, target);
  if (value > target) return Math.max(value - maxDelta, target);
  return value;
}

/**
 * A dropped experience orb. It pops out of a defeated enemy, bounces and rolls
 * on the ground, then flies to the player once they get close enough.
 */
export class ExpOrb {
  /** Center position, world px. */
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  value = 0;
  /** Seconds since spawn, drives pickup delay and the render pulse/bob. */
  age = 0;
  /** Random phase so side-by-side orbs don't bob in sync. */
  phase = 0;
  /** True once the orb has touched the ground; only landed orbs can be collected. */
  landed = false;
  magnetized = false;

  get radius(): number {
    return EXP_ORB.radius;
  }

  /** Advances physics and returns true when the player collects this orb. */
  update(dt: number, level: Level, player: Player): boolean {
    this.age += dt;

    const targetX = player.x;
    const targetY = player.y - PLAYER_SIZE.h / 2;
    const dx = targetX - this.x;
    const dy = targetY - this.y;
    const dist = Math.hypot(dx, dy) || 1;

    // Orbs drop and settle first; only then can a nearby player pull them in.
    if (this.landed && this.age >= EXP_ORB.pickupDelay) {
      if (dist <= EXP_ORB.magnetRadius) this.magnetized = true;
      // Player respawned far away after being magnetized: drop back to normal physics.
      else if (dist > EXP_ORB.magnetRadius * 3) this.magnetized = false;
    }

    if (this.magnetized) {
      // Home in on the hero, ignoring gravity and tiles so pickups always land.
      this.vx = approach(this.vx, (dx / dist) * EXP_ORB.magnetSpeed, EXP_ORB.magnetAccel * dt);
      this.vy = approach(this.vy, (dy / dist) * EXP_ORB.magnetSpeed, EXP_ORB.magnetAccel * dt);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      const nowDist = Math.hypot(targetX - this.x, targetY - this.y);
      return nowDist <= EXP_ORB.collectRadius;
    }

    this.vy = Math.min(this.vy + EXP_ORB.gravity * dt, EXP_ORB.maxFallSpeed);
    this.moveX(this.vx * dt, level);
    this.moveY(this.vy * dt, level);
    if (this.vx !== 0) this.vx = approach(this.vx, 0, EXP_ORB.groundFriction * dt);
    return false;
  }

  /** True once the orb has fallen into a pit or out of the world. */
  isOutOfWorld(level: Level): boolean {
    return this.y > level.pixelHeight + 48;
  }

  /** Move horizontally against solid tiles, bouncing off walls. */
  private moveX(dx: number, level: Level): void {
    if (dx === 0) return;
    let nx = this.x + dx;
    const r = this.radius;
    const ty0 = Math.floor((this.y - r) / TILE);
    const ty1 = Math.floor((this.y + r - EPS) / TILE);

    if (dx > 0) {
      const tx = Math.floor((nx + r) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (isSolid(level, tx, ty)) {
          nx = tx * TILE - r - EPS;
          this.vx *= -EXP_ORB.bounceX;
          break;
        }
      }
    } else {
      const tx = Math.floor((nx - r) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (isSolid(level, tx, ty)) {
          nx = (tx + 1) * TILE + r + EPS;
          this.vx *= -EXP_ORB.bounceX;
          break;
        }
      }
    }
    this.x = nx;
  }

  /** Move vertically with tile collision (solid + one-way platforms), bouncing on landings. */
  private moveY(dy: number, level: Level): void {
    if (dy === 0) return;
    let ny = this.y + dy;
    const r = this.radius;
    const tx0 = Math.floor((this.x - r) / TILE);
    const tx1 = Math.floor((this.x + r - EPS) / TILE);
    const prevBottom = this.y + r;

    if (dy >= 0) {
      const ty = Math.floor((ny + r) / TILE);
      const topEdge = ty * TILE;
      for (let tx = tx0; tx <= tx1; tx++) {
        const t = tileAt(level, tx, ty);
        if (t === SOLID || (t === ONEWAY && prevBottom <= topEdge + EPS)) {
          ny = topEdge - r;
          this.landed = true;
          this.vy = Math.abs(this.vy) > EXP_ORB.restSpeed ? -this.vy * EXP_ORB.bounceY : 0;
          break;
        }
      }
    } else {
      const ty = Math.floor((ny - r) / TILE);
      for (let tx = tx0; tx <= tx1; tx++) {
        if (isSolid(level, tx, ty)) {
          ny = (ty + 1) * TILE + r;
          this.vy = 0;
          break;
        }
      }
    }
    this.y = ny;
  }
}

/** Split `totalExp` into up to `EXP_ORB.maxOrbs` orbs bursting out from (x, y). */
export function spawnExpOrbs(orbs: ExpOrb[], x: number, y: number, totalExp: number): void {
  const exp = Math.floor(totalExp);
  if (exp <= 0) return;
  const count = Math.max(1, Math.min(EXP_ORB.maxOrbs, exp));
  const base = Math.floor(exp / count);
  let remainder = exp - base * count;

  for (let i = 0; i < count; i++) {
    const orb = new ExpOrb();
    const value = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    const fan = count === 1 ? 0 : i / (count - 1) - 0.5; // -0.5 .. 0.5
    orb.x = x;
    orb.y = y;
    orb.value = value;
    orb.vx = fan * 2 * EXP_ORB.spawnSpeedX + (Math.random() - 0.5) * EXP_ORB.spawnJitterX;
    orb.vy = -EXP_ORB.spawnSpeedY * (0.7 + Math.random() * 0.5);
    orb.phase = Math.random() * Math.PI * 2;
    orbs.push(orb);
  }
}
