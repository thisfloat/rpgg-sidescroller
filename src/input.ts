import { DASH } from "./config";

export type Action =
  | "left"
  | "right"
  | "jump"
  | "down"
  | "attack"
  | "dash"
  | "reset"
  | "debug"
  | "menu"
  | "closeMenu";

// Physical key codes (layout-independent). Add/remove keys here.
// Dash also triggers by double-tapping Left or Right.
const BINDINGS: Record<Action, string[]> = {
  left: ["ArrowLeft"],
  right: ["ArrowRight"],
  jump: ["ArrowUp", "KeyZ"],
  down: ["ArrowDown"],
  attack: ["KeyX"],
  dash: ["ShiftLeft"],
  reset: ["KeyR"],
  debug: ["F2"],
  menu: ["Tab"],
  closeMenu: ["Escape"],
};

export class Input {
  private down = new Set<string>();
  private pressed = new Set<Action>();
  private actionByCode = new Map<string, Action>();
  private lastTapCode = "";
  private lastTapTime = -Infinity;
  /** Dash direction from a double-tap, or 0 for a Shift press (aim by held arrow / facing). */
  dashDir: 1 | -1 | 0 = 0;

  constructor(target: Window = window) {
    for (const action of Object.keys(BINDINGS) as Action[]) {
      for (const code of BINDINGS[action]) this.actionByCode.set(code, action);
    }

    target.addEventListener("keydown", (e) => {
      // Leave browser shortcuts (Ctrl/Cmd+R, Ctrl+Shift+R, Alt+Tab, ...) alone.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const action = this.actionByCode.get(e.code);
      if (action) e.preventDefault(); // stop arrows from scrolling the page
      if (e.repeat) return;
      this.down.add(e.code);
      if (action) this.pressed.add(action);
      if (action === "dash") this.dashDir = 0;

      // Double-tap Left/Right to dash in that direction.
      if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
        const now = performance.now() / 1000;
        if (this.lastTapCode === e.code && now - this.lastTapTime <= DASH.doubleTapWindow) {
          this.pressed.add("dash");
          this.dashDir = e.code === "ArrowLeft" ? -1 : 1;
          this.lastTapCode = "";
          this.lastTapTime = -Infinity;
        } else {
          this.lastTapCode = e.code;
          this.lastTapTime = now;
        }
      }
    });
    target.addEventListener("keyup", (e) => {
      this.down.delete(e.code);
    });
    // Alt-tabbing away shouldn't leave keys "stuck".
    target.addEventListener("blur", () => {
      this.down.clear();
      this.lastTapCode = "";
      this.lastTapTime = -Infinity;
    });
  }

  isDown(action: Action): boolean {
    return BINDINGS[action].some((code) => this.down.has(code));
  }

  /** True only on the frame the key went down (until endFrame is called). */
  wasPressed(action: Action): boolean {
    return this.pressed.has(action);
  }

  endFrame(): void {
    this.pressed.clear();
  }
}
