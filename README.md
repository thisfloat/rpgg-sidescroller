# Side-scroller prototype

A playable 2D side-scrolling platformer skeleton built with **TypeScript + Canvas 2D** (Vite, no game framework).
It exists to lock in the *feel*, the *art format*, and the *level format* first — before any custom sprite editor or AI generator is built on top.

## Run it

```bash
npm install
npm run dev        # open the printed URL (default http://localhost:5173)
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check (`tsc --noEmit`) and build to `dist/` |
| `npm run preview` | Serve the production build |
| `npm run sprites:placeholder` | Regenerate all placeholder sheets (player + mushroom) |
| `npm run sprites:player` | Regenerate `public/sprites/player.png` + `player.json` |
| `npm run sprites:mushroom` | Regenerate `public/sprites/mushroom.png` + `mushroom.json` |

**Controls:** `← →` move · `Left Shift` dash · `↑` / `Z` jump (hold for a higher jump) · `↓` drop through one-way platforms · `X` sword attack (tap for the combo, hold until full for an automatic charged dash attack costing 25 mana; press/hold during or shortly after hit 3 for the stronger, faster-charging version) · `Tab` character menu (pauses the game; `Tab` or `Esc` closes) · `M` devtools panel (pauses the game; use the map-select dropdown or click the `LEVEL -1` / `LEVEL +1` buttons, or pick with `← → ↑ ↓` and press `Enter`/`Space`; `M` or `Esc` closes) · `R` respawn at the start of the current map · `Enter` / click `RESPAWN` on the game over screen · `F2` toggle hitbox + camera-deadzone overlay.

## What's already in

- 320×180 internal resolution, integer-scaled to the window with nearest-neighbor filtering (crisp pixels at any size).
- Fixed 120 Hz physics loop with an accumulator, independent of monitor refresh rate.
- Platformer movement with the three classic "feel" tricks:
  - **Coyote time** (0.10 s): you can still jump just after walking off a ledge.
  - **Jump buffering** (0.12 s): a jump pressed just before landing fires on touchdown.
  - **Variable jump height**: releasing jump while rising cuts the jump short.
- Tile collision: solid tiles plus one-way platforms you can jump up through — press `↓` while standing on a one-way platform to drop down through it.
- Deadzone camera with look-ahead in the facing direction, clamped to the level bounds.
- Two levels: a 10-screen opening map and an 8-screen second map. Both have gaps, platform hops, stairs and bottomless pits. Fall in a pit and it deals 25 damage and respawns you at the last solid ground you stood on.
- Warp portals (`W` in the level art): a softly glowing, dithered white-and-ice vertical portal at the far right end of the first map warps you to the second map, and the portal near the second map's spawn warps you back. Stand in a portal and press `↑` / `Z` (jump) to warp — a bouncing up-arrow keycap appears above the hero's head while they're in front of an unlocked portal. Arrival lands you on the destination portal; step off it before it can trigger again. Warping keeps your level, EXP, kills, current HP and mana, and resets the destination map's mushrooms.
- Sword attack (`X` / `J`): a 3-hit combo that works on the ground or in the air, locks facing and ignores left/right input while swinging. Jumping or dashing cancels the swing and drops the combo. Hit 1 is a 0.30 s down-slash, hit 2 a 0.28 s rising backhand, and hit 3 a 0.42 s finisher with extra reach, a wider gold slash arc and a bigger hitbox. Hit damage scales by combo step: 100% on hit 1, 125% on hit 2, and 200% on hit 3 (floored to whole numbers). Each hit pushes the hero a short step forward when the swing starts (`lungeSpeed` / `lungeTime` per hit, growing from hit 1 to hit 3). Pressing attack during a swing (or within 0.32 s after it ends) chains into the next hit; after hit 3 there is a 0.25 s pause before the combo can restart, and letting the grace period lapse resets the combo. Each hit has its own active window (`player.attackHitbox`), and the 4-frame windup → slash → follow-through → recovery animation restarts on every hit. `F2` draws the live sword hitbox in gold.
- Dash (`Left Shift`): a 0.12 s, gravity-free horizontal burst (~2.5 tiles) in the held direction or facing. It works on the ground and once per airtime (touching the ground refreshes it), locks facing for its duration, ends at normal run speed (holding the direction keeps you running, letting go brakes to a stop), ends early against a wall, and has a 0.28 s cooldown after it finishes. Pressing dash mid-swing cancels the attack (dropping the combo) into a dash aimed by the held movement arrow / facing. A press made during the cooldown is buffered for 0.1 s. Dashing leaves a short trail of fading afterimages; the dash row in the sprite sheet animates it.
- Charged dash attacks (`X` hold): pressing `X` still starts a normal swing immediately, but keeping it held builds charge (after a brief hold delay, a pulsing halo, inward energy streaks and bright diamond sparks pull in toward the hero so quick normal taps never flash the charge animation). There are two types: the **normal** charged attack takes **1.5× the base 0.6 s charge time (0.9 s)** and strikes for **300% base damage (30 by default)** with a subtler blue/ice charge animation plus blue slash and damage corridor; holding `X` on the third combo attack (pressing it during hit 2 or at the start of hit 3), pressing/holding during combo hit 3, or pressing/holding within 0.6 s after hit 3 ends starts the **strong** charged attack instead — when holding the third attack, hit 3 finishes its full swing first and the charge animation/timer only begins afterward, which takes **0.25× the base charge time (0.15 s)** and strikes for **500% base damage (50 by default)** with a hotter ember/wine charge, slash and damage corridor. Once full, the charged dash fires **automatically while the button is still held** — no release needed — as a 0.18 s gravity-free dash (1.5 tiles / 24 px). The normal blue charged attack has a 75%-size 25.5×24 px sword hitbox and matching 75% slash/corridor, while the strong charged attack keeps the wide 34×32 px hitbox and full-size crescent. Each charged dash consumes **25 mana**; with less than 25 mana the charge sparks never start, while `X` only performs normal sword attacks; holding `X` for 0.2 s then shows a floating **NO MANA** popup above the hero and flashes the HUD mana bar red (rapid taps don't trigger it). The charged dash cancels any normal swing/combo, passes through enemies without taking contact damage during the dash, and works on the ground or in the air. Enemies hit by the charged dash (mushrooms) are swept along in front of the hero all the way to the dash's end, then all launched 1.5× farther than normal sword hits (`MUSHROOM.chargedKnockbackMultiplier`) with a brief contact grace period so the pile-up can't hurt on release. Releasing early just ends the charge (leaving the normal tap attack/combo intact), and holding through the dash won't start another charge until `X` is pressed again. Taking a hit, jumping, or pressing `Shift` dash cancels the charge. The normal charged slash uses its own 75%-size blue crescent arc and faster afterimage trail (the strong version burns ember/wine at full size), and a soft, translucent blue **damage corridor** uses the charged sword swipe's own crescent curve (same shoulder origin, radii and angle range) swept along the whole dash path instead of a box: its front edge is the swipe arc itself at the hero's current/final position, so the corridor curls forward to the blade's full reach and reads clearly as the area everything along the path was struck by — with scrolling speed lines, dotted slice ticks, curved rails and a soft curved front edge.
- First enemy — the **mushroom**: patrols the ground and turns around at walls and ledges. Each map sets its own enemy level range (`monsterLevels` in `level.ts`): Plains 1 spawns level 1-3 mushrooms, Plains 2 spawns level 4-9 mushrooms. Each spawn (including respawns) rolls a random enemy level in the current map's range — weighted so higher levels are less common (Plains 1 is roughly 64% level 1, 26% level 2, 10% level 3; Plains 2 is roughly 60% level 4 down to 0.6% level 9) — and its max HP, contact damage, EXP, gold and walk speed scale with level via adjustable curves (`MUSHROOM_LEVEL_CURVES`): a level-1 mushroom has 50 HP, 15 damage, 38 EXP, 10 gold and 26 px/s speed; level 2 has 75 HP, 23 damage, 56 EXP, 15 gold and ~28.6 px/s; level 3 has 113 HP, 34 damage, 84 EXP, 23 gold and ~31.5 px/s. It takes 5 sword hits of 10 on level 1 (each hit knocks it back and staggers it; one swing only hits once), then squashes and pops into spores. Live mushrooms are solid bodies — the player is pushed out of them and can't walk through them. Touching a live mushroom costs its level-scaled contact damage (15 at level 1) from the player's 100 HP, knocks the player back, interrupts attacks/dashes and grants 1 s of blinking invulnerability; at 0 HP the game over screen appears. Ten mushrooms are placed around the first map and eleven around the second (`M` in the level art). The first one waits just past the spawn platform. `F2` draws enemy hitboxes in green. A mushroom's `LV` marker turns red when its contact damage is more than half the player's max HP. A defeated mushroom respawns at its original spawn point after 15 seconds, blinking into view at the spawn point for the last 1.5 seconds before it reappears. After a spawn point's first mushroom has respawned, a second mushroom respawns there 15 seconds later (up to 2 alive per spawn point). When a mushroom is squashed it drops **EXP wisps** (its level-scaled EXP reward, 38 at level 1, split into up to 5 glowing orbs) that pop out, bounce and come to rest on the ground. Once landed, an orb is only collected when the player gets right next to it; touching one adds its EXP to the bottom bar and shows a gold popup with the orb's value. Defeating a mushroom also awards its level-scaled **gold** (10 at level 1) directly to the player and pops a gold coin popup (e.g. `+10` at level 1) above the hero.
- **HP bar + hit feedback + regeneration:** the top-left HUD is a 100/100 HP bar (with mana beside it) and a crisp pixel-font readout, plus a coin icon and gold total below the mana bar to the right of the level badge. Health and mana passively regenerate every 5 s — **2% of max HP and 2% of max mana** per tick, up to their current maximums. Every landed normal sword hit also restores **5 mana** (enemies struck by a charged dash do not) and briefly flashes the HUD mana bar bright cyan, so aggressive play refuels the 25-mana charged dash. Hits flash the damaged sprite and pop a floating damage number: white `10` on an enemy hit by the player, red `10` when the player takes damage (the hero also flashes red).
- **Game over screen:** reaching 0 HP (from mushroom contact or a lethal pit fall) freezes the action and fades in a `GAME OVER` panel with a skull, run stats and a `RESPAWN` button. The stats are current map, character level, monster kills, total EXP earned, total damage dealt and total time played this session. Click `RESPAWN` or press `Enter`/`Space`/`R` (after a short 0.3 s input delay) to start over from the beginning: the hero returns to the first map's spawn as a fresh level-1 character, losing all level, EXP, kill, damage, time and map progress, with enemies, orbs and effects reset and 1 s of invulnerability.
- **Pause menu (`Tab`):** pauses the action and opens a tabbed pixel-art panel. Switch tabs with `← →` or by clicking them: **Stats** shows a single-column, scrollable list of level, HP, mana, EXP, gold, sword damage, charge damage and monster kills (scroll with `↑ ↓` or the mouse wheel); **Audio** has **Mute Sound** and **Mute Music** buttons (visual placeholders for now — they do nothing yet); **About** shows a **Reset Character** button above the **Made by thisfloat** credit (click it or press `Enter`/`Space` to wipe progression and session stats and restart as a fresh level-1 hero on the first map). Kills are counted when a mushroom is defeated and persist through pit-fall respawns and map warps, but reset when you respawn from the game over screen. Close the menu with `Tab` or `Esc`; resetting the character also closes it.
- **Persistence:** the hero's level, EXP, gold, kills, current HP/mana, facing, map and position (plus run totals and the `COORDS` overlay toggle) are saved to `localStorage` about once a second and on page unload, so refreshing resumes where you left off. Game over clears the save, matching the respawn reset.
- **Devtools panel (`M`):** pauses the action and opens a compact, muted `DEVTOOLS` panel with a map-select dropdown above a two-column grid. The header shows the current level plus a live preview of HP, mana, EXP and level-scaled damage. The dropdown shows the current map (`PLAINS 1`, `PLAINS 2`, ...); select it with `Enter`/`Space` or a click, then pick a map from the expanded list with `↑ ↓` and `Enter`/`Space` or a click (`Esc` closes just the list). Choosing a map moves the hero to that map's spawn point while keeping their stats and gear. The grid holds small `LEVEL -1` / `LEVEL +1` buttons and a `FLIGHT: ON/OFF` toggle (mouse-clickable, or navigated with `← → ↑ ↓` and applied with `Enter`/`Space`; up from the top grid row returns to the map dropdown). Flight mode lets you move freely: `← →` horizontally at 4x run speed, `↑`/`Z` and `↓` vertically at 2x run speed, ignoring gravity, tiles, pits and enemy contact, clamped to the current map's bounds. Attacking (`X`) cancels flight and swings immediately. Up to 14 items are visible at once and the grid scrolls by row as more devtools items are added. Changing the level immediately updates the derived stats and clamps current HP/mana/EXP so they stay valid; `M` or `Esc` closes the panel.
- Data-driven sprite animation: the game knows nothing about the hero or mushrooms except a PNG + JSON manifest.
- Placeholder art generated in code: 32×24 hero (with room for the sword), 6 animations (idle, run, jump, fall, attack, dash), 16×16 mushroom (idle, walk, hurt, death), dithered dusk sky, moon, clouds, parallax hills, textured tiles. The hero is defined in `scripts/make-placeholder-sprite.mjs`, the mushroom in `scripts/make-mushroom-sprite.mjs`.

## Project layout

```
palette.json                 the single source of truth for colors (game, tiles, sky, sprite generator)
index.html                   page shell, hint line, canvas
public/sprites/
  player.png                 4x6 grid of 32x24 frames (generated placeholder — paint over it!)
  player.json                animation manifest
  mushroom.png               4x4 grid of 16x16 frames (generated placeholder — paint over it!)
  mushroom.json              animation manifest
scripts/make-placeholder-sprite.mjs   draws the placeholder hero sheet (no dependencies)
scripts/make-mushroom-sprite.mjs      draws the placeholder mushroom sheet (no dependencies)
src/
  config.ts                  resolution, fixed timestep, ALL physics + attack + dash + enemy + health tuning numbers
  input.ts                   key bindings, held/pressed state
  level.ts                   the level as ASCII art + tile queries + enemy spawns
  player.ts                  movement, jump rules, sword swing + hitbox, dash, health/hurt, tile collision, respawn
  enemy.ts                   mushroom patrol AI, hit reactions, death
  pickup.ts                  dropped EXP orbs: spawn burst, bounce physics, magnet + collection
  camera.ts                  deadzone + look-ahead camera
  sprites.ts                 sprite sheet loader + animation playback
  render.ts                  sky, clouds, parallax hills, tiles, slash arc, dash afterimages, enemies, EXP orbs, HUD, character menu, game over screen, damage numbers
  main.ts                    game loop, wiring, combat, game over/respawn flow, debug overlay
```

## Replacing the hero with your own art

Open `public/sprites/player.png` in **Pixelorama**, **LibreSprite**, **Aseprite** or any editor that keeps a transparent RGBA PNG. Paint over the placeholder frames and save. The dev server picks up the change on reload.

**Art spec**

| Property | Value |
| --- | --- |
| Frame size | 32 × 24 px |
| Sheet layout | 4 columns × 6 rows (frame `(col, row)` is at `(col*32, row*24)`) |
| Facing | drawn facing **right**; the game mirrors it for left |
| Anchor | feet touch the bottom row of the frame (row 23), body centered around x = 16 |
| Collision box | 10 × 20 px, bottom-center anchored to the frame (so 11 px of frame overhang left/right, 4 px above the hitbox top) |
| Colors | any color already in `palette.json` (the tiles/sky/generator all draw from it) |

**Animation manifest** (`public/sprites/player.json`):

```json
{
  "image": "player.png",
  "frameWidth": 32,
  "frameHeight": 24,
  "animations": {
    "idle": { "row": 0, "frames": 2, "fps": 3,  "loop": true },
    "run":  { "row": 1, "frames": 4, "fps": 12, "loop": true },
    "jump": { "row": 2, "frames": 1, "fps": 1,  "loop": false },
    "fall": { "row": 3, "frames": 1, "fps": 1,  "loop": false },
    "attack": { "row": 4, "frames": 4, "fps": 14, "loop": false },
    "dash": { "row": 5, "frames": 2, "fps": 12, "loop": true }
  }
}
```

Change `frames`, `fps`, `row` or `frameWidth`/`frameHeight` to match your sheet — no code changes needed. The state names `idle`, `run`, `jump`, `fall`, `attack`, `dash` are what `player.ts` selects between. The attack row plays a windup, rising slash, follow-through and recovery; the game draws the slash arc separately in `render.ts` and uses each combo hit's `activeStart` / `activeEnd` for the hitbox, so keep those in sync with your attack frame timing. If you add optional `attack1`, `attack2` and `attack3` rows to the manifest, each combo hit plays its own row; otherwise they all share `attack`. The dash row loops for the duration of the dash and is also used for the afterimage trail; if your manifest has no `dash` entry the game falls back to the `run` frames, so older sheets still load.

### Mushroom art

`public/sprites/mushroom.png` is a 4×4 grid of **16 × 16 px** frames, drawn facing **right**, feet on the bottom row, body centered at x = 8. Its hitbox is 12 × 13 px, bottom-center anchored to the frame. Animations in `public/sprites/mushroom.json`:

| Animation | Row | Frames | FPS | Loop |
| --- | --- | --- | --- | --- |
| `idle` | 0 | 2 | 3 | yes |
| `walk` | 1 | 4 | 8 | yes |
| `hurt` | 2 | 1 | 1 | no |
| `death` | 3 | 4 | 10 | no (0.4 s, matches `MUSHROOM.deathTime`) |

Repaint over it any way you like — same palette constraint, same manifest structure. The enemy code only selects between `idle`, `walk`, `hurt` and `death`.

## Tuning and editing

- **Feel:** every number (run speed, gravity, jump velocity, jump cut, coyote time, jump buffer, drop-through time, accelerations) is in `PHYSICS` in `src/config.ts`; devtools flight speed is `FLIGHT.horizontalSpeedMultiplier` (4x) and `FLIGHT.verticalSpeedMultiplier` (2x) of run speed. Save → the browser hot-reloads.
- **Sword:** `ATTACK` in `src/config.ts` holds `manaOnHit` (5 mana restored per landed normal sword hit; charged-dash hits restore none), `manaFlashTime` (how long the HUD mana bar flashes when a hit restores mana), `hitLagTime` (the simulation freeze when a swing connects, `3/60` s = 3 frames at 60 fps), the 3-hit `combo` array (per-hit duration, active hitbox window, hitbox extents: `near`/`far` in front of the player's center, `top`/`bottom` above the feet, and forward lunge `lungeSpeed`/`lungeTime`), plus the input buffer, combo-reset grace period and post-finisher restart delay. The slash arcs' pixel colors and geometry live in `render.ts` (`SLASHES`, one per combo hit).
- **Dash:** `DASH` in `src/config.ts` holds dash duration, speed, cooldown, input buffer, and how often/long the afterimages are dropped and how fast they fade. Total dash distance is `duration * speed`.
- **Charged dash attacks:** `CHARGE_ATTACK` in `src/config.ts` holds the base hold time (`chargeTime`), the normal/strong charge time multipliers (`normalChargeTimeMultiplier` 1.5×, `strongChargeTimeMultiplier` 0.25×), the post-hit-3 activation window (`strongChargeWindow`), charge spark delays (`chargeAnimDelay` / `strongChargeAnimDelay`), denied-charge feedback delay/duration (`noManaDelay` / `noManaFlashTime`), mana cost (`manaCost`, 25), damage multipliers (`damageMultiplier` 3 = 300%, `strongDamageMultiplier` 5 = 500%), dash `dashDuration` / `dashSpeed`, active hitbox window/extents (`normalHitbox` for the 75%-size blue attack, `hitbox` for the strong one), `wakeLife` (how long the damage corridor lingers after the dash), and afterimage timing. Its visual charge sparks, damage corridor and slash arcs live in `src/render.ts` (`drawCharge`, `drawChargedWake`, `NORMAL_CHARGED_SLASH`, `CHARGED_SLASH`, `STRONG_CHARGED_SLASH`).
- **Enemies & health:** `MUSHROOM` in `src/config.ts` holds the mushroom hitbox size, level-1 patrol speed, 50 HP, total EXP reward (`expReward`, dropped as orbs), contact damage, hit stagger/knockback, charged-dash carry/launch tuning (`chargedKnockbackMultiplier`, `chargedCarryOffset`, `chargedCarryGraceTime`), flash time, death time, respawn time (`respawnTime`, 15 s), per-spawn live cap (`maxAlivePerSpawn`, 2) plus the respawn blink-in telegraph (`respawnBlinkTime`, `respawnBlinkInterval`). `EXP_ORB` tunes the pickups: orb size, max orbs per enemy reward (`maxOrbs`, 5 — each orb's value is the reward split across them, so it scales with the enemy EXP curve), pop/bounce/friction, magnet radius/speed and collect radius. Each level's enemy level range (`min`/`max`) lives on the `Level` built in `level.ts` (Plains 1: 1–3, Plains 2: 4–9); `MUSHROOM_LEVEL_SPAWN.weightFalloff` (0.4) sets how quickly higher levels become rarer (level weights are 1, `weightFalloff`, `weightFalloff`², …, giving ~64% / 26% / 10% for Plains 1's levels 1–3), and `MUSHROOM_LEVEL_CURVES` (`maxHealth`, `contactDamage`, `expReward`, `goldReward`, `walkSpeed`, each `{ base, growth }` with the level-1 `MUSHROOM` value as its base) shapes enemy stats per level: `mushroomMaxHealth`, `mushroomContactDamage`, `mushroomExpReward`, `mushroomGoldReward` and `mushroomWalkSpeed` in the same file. Health, damage, EXP and gold round to whole numbers; walk speed stays exact so a slight increase is felt. `EXP_CURVE`, `HEALTH_CURVE`, `MANA_CURVE` and `DAMAGE_CURVE` shape player levelling stats: `base` is the level-1 value (EXP needed for level 1 → 2, max HP, max mana, base sword damage) and `growth` multiplies it each level after that (`expToNextLevel`, `maxHealthAtLevel`, `maxManaAtLevel` and `attackDamageAtLevel` in the same file). Levelling up refills HP and mana to their new maximums. `LEVEL_UP` tunes the level-up celebration (banner timing, screen flash, particle count, shockwave ring and camera shake). `PLAYER_VITALS` holds invulnerability time, knockback, hurt flash time, how long the player loses control after a hit, passive regeneration (`regenInterval` 5 s, `regenPercent` 0.02 of max HP and max mana per tick), and pit-fall damage (`pitFallDamage`, 25 HP). `ATTACK.damage` (10) is the level-1 base sword damage per connected hit; combo and charged multipliers apply to the level-scaled base damage from `DAMAGE_CURVE`.
- **Levels:** `MAP1_SEGMENTS` and `MAP2_SEGMENTS` in `src/level.ts` are ASCII art — each segment is 16 rows × 20 columns, laid side by side. `.` empty, `#` solid, `=` one-way platform, `P` player spawn, `M` mushroom spawn, `W` warp portal (the bottom-left tile of a 2-wide × 3-tall portal that should stand on ground). `LEVELS` holds the built maps (each built with a `{ min, max }` enemy level range: Plains 1 is 1–3, Plains 2 is 4–9) and `linkPortals` wires portal pairs (`[fromLevel, toLevel]`); add a map to `LEVELS` and a link to connect it. Rows are validated on load with a clear error if a row is the wrong length.
- **Palette:** `palette.json`. Renaming a color breaks references; changing a hex value re-colors everything (tiles and sky pick it up automatically; re-run `npm run sprites:placeholder` to recolor the placeholder hero and mushroom, or just repaint your own sheets).
- **Console:** `window.__game` exposes `{ player, camera, level, enemies, orbs }` for poking at values live. `player.attackHitbox` is the live world-space sword hitbox (or `null` outside the active window), and `player.kills` is the monster kill counter; each enemy exposes `level`, `maxHealth`, `health` and `state`; each orb exposes `x`, `y`, `value` and `magnetized`.

## Where this is headed (the plan)

1. **Now — prototype:** feel + formats locked. ✔
2. **Game loop, part 2:** hazards/goal, a few enemies, sound effects (Web Audio), a second level, level transitions.
3. **Juice:** dust particles on jump/land, squash-and-stretch on the sprite, hitstop, screen shake. These make a bigger difference than extra content.
4. **Sprite workbench** (in the same Vite app, e.g. `/editor.html`):
   - palette-locked canvas, symmetry mirror, onion skin, frame grid;
   - **live preview of the current frame inside the real game scene** — the fastest way to develop taste;
   - exports exactly `player.png` + `player.json`.
5. **AI candidate generator** feeding the workbench: prompt → generate large (not at 32×24 — tiny outputs smear) → nearest-neighbor downsample → quantize to `palette.json` → auto-outline → show 8–16 variants in-game → you pick. Taste lives in the palette, constraints and curation, not in the prompt.

Every art source (hand-drawn, workbench, AI) should produce the same three things: **a palette-locked sheet PNG + a JSON manifest + the frame grid convention** documented above.
