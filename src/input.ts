export type Action = "left" | "right" | "jump" | "down" | "attack" | "dash" | "reset" | "debug";

// Physical key codes (layout-independent). Add/remove keys here.
const BINDINGS: Record<Action, string[]> = {
  left: ["ArrowLeft"],
  right: ["ArrowRight"],
  jump: ["ArrowUp", "KeyZ"],
  down: ["ArrowDown"],
  attack: ["KeyX"],
  dash: ["ShiftLeft"],
  reset: ["KeyR"],
  debug: ["F2"],
};

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private actionByCode = new Map<string, Action>();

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
      this.pressed.add(e.code);
    });
    target.addEventListener("keyup", (e) => {
      this.down.delete(e.code);
    });
    // Alt-tabbing away shouldn't leave keys "stuck".
    target.addEventListener("blur", () => {
      this.down.clear();
    });
  }

  isDown(action: Action): boolean {
    return BINDINGS[action].some((code) => this.down.has(code));
  }

  /** True only on the frame the key went down (until endFrame is called). */
  wasPressed(action: Action): boolean {
    return BINDINGS[action].some((code) => this.pressed.has(code));
  }

  endFrame(): void {
    this.pressed.clear();
  }
}
