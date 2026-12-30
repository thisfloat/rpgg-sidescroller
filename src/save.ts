// Persists the hero's progression, session totals and world position in
// localStorage so a page refresh resumes where the player left off.

export interface SavedGame {
  version: 1;
  mapIndex: number;
  x: number;
  y: number;
  facing: 1 | -1;
  level: number;
  exp: number;
  gold: number;
  kills: number;
  health: number;
  mana: number;
  totalExpEarned: number;
  totalDamageDealt: number;
  timePlayed: number;
  showCoords: boolean;
}

const SAVE_KEY = "rpgg-sidescroller.save";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Reads the saved game, returning null when absent, corrupt or invalid. */
export function loadSavedGame(): SavedGame | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedGame> | null;
    if (!data || typeof data !== "object") return null;
    if (data.version !== 1) return null;
    if (
      !isFiniteNumber(data.mapIndex) ||
      !isFiniteNumber(data.x) ||
      !isFiniteNumber(data.y) ||
      !isFiniteNumber(data.level) ||
      !isFiniteNumber(data.exp) ||
      (data.gold !== undefined && !isFiniteNumber(data.gold)) ||
      !isFiniteNumber(data.kills) ||
      !isFiniteNumber(data.health) ||
      !isFiniteNumber(data.mana) ||
      !isFiniteNumber(data.totalExpEarned) ||
      !isFiniteNumber(data.totalDamageDealt) ||
      !isFiniteNumber(data.timePlayed)
    ) {
      return null;
    }
    if (data.health <= 0 || data.level < 1) return null;
    return {
      version: 1,
      mapIndex: Math.max(0, Math.floor(data.mapIndex)),
      x: data.x,
      y: data.y,
      facing: data.facing === -1 ? -1 : 1,
      level: Math.max(1, Math.floor(data.level)),
      exp: Math.max(0, data.exp),
      // Older saves predate gold and default to 0.
      gold: Math.max(0, Math.floor(data.gold ?? 0)),
      kills: Math.max(0, Math.floor(data.kills)),
      health: data.health,
      mana: Math.max(0, data.mana),
      totalExpEarned: Math.max(0, data.totalExpEarned),
      totalDamageDealt: Math.max(0, data.totalDamageDealt),
      timePlayed: Math.max(0, data.timePlayed),
      // Older saves predate this option and default to off.
      showCoords: data.showCoords === true,
    };
  } catch {
    return null;
  }
}

/** Writes the saved game, silently ignoring storage failures (private mode, quota). */
export function writeSavedGame(state: Omit<SavedGame, "version">): void {
  try {
    const saved: SavedGame = { version: 1, ...state };
    localStorage.setItem(SAVE_KEY, JSON.stringify(saved));
  } catch {
    // Persistence is best-effort; the game still works without storage.
  }
}

/** Drops the save (used on game over, whose respawn wipes all progress). */
export function clearSavedGame(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
