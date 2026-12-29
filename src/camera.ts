import { VIEW_W, VIEW_H } from "./config";

export interface CameraTarget {
  x: number; // player center x, world px
  y: number; // player center y, world px
  facing: number;
}

const DEAD_X = 24; // player can move this far from center before the camera follows
const DEAD_Y = 16;
const LOOK_AHEAD = 24; // camera leads in the facing direction
const LOOK_SMOOTHING = 3; // 1/s

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * Deadzone side-scroller camera:
 *  - keeps the player inside a small box around the screen center,
 *  - nudges ahead of the facing direction,
 *  - never shows outside the level.
 */
export class Camera {
  x = 0; // top-left of view, world px (fractional; rounded only when drawing)
  y = 0;
  private look = 0;

  update(dt: number, target: CameraTarget, levelW: number, levelH: number): void {
    this.look += (target.facing * LOOK_AHEAD - this.look) * (1 - Math.exp(-dt * LOOK_SMOOTHING));

    const cx = this.x + VIEW_W / 2;
    const cy = this.y + VIEW_H / 2;
    const wantX = target.x + this.look;
    const wantY = target.y;

    let nextCx = cx;
    let nextCy = cy;
    if (wantX > cx + DEAD_X) nextCx = wantX - DEAD_X;
    else if (wantX < cx - DEAD_X) nextCx = wantX + DEAD_X;
    if (wantY > cy + DEAD_Y) nextCy = wantY - DEAD_Y;
    else if (wantY < cy - DEAD_Y) nextCy = wantY + DEAD_Y;

    this.x = clamp(nextCx - VIEW_W / 2, 0, Math.max(0, levelW - VIEW_W));
    this.y = clamp(nextCy - VIEW_H / 2, 0, Math.max(0, levelH - VIEW_H));
  }

  /** Jump the camera straight to the target (used on spawn / respawn). */
  snap(target: CameraTarget, levelW: number, levelH: number): void {
    this.look = target.facing * LOOK_AHEAD;
    this.x = clamp(target.x + this.look - VIEW_W / 2, 0, Math.max(0, levelW - VIEW_W));
    this.y = clamp(target.y - VIEW_H / 2, 0, Math.max(0, levelH - VIEW_H));
  }
}
