# Coin Pusher — Prototype Plan

A seaside-style coin pusher for the browser: drop coins onto a sloped bed, a motorised pusher
shoves the pile toward the lip, and every coin that tips into the tray is yours.

**Scope of this plan:** one machine, real 3D rigid-body physics, play-money credits, the
drop → pile → push → payout loop, a set of coloured bonus coins with machine effects, local
save/resume, three game modes (Classic, Tower and Target Coin), playable on desktop and mobile
browsers. No backend, no accounts, no real currency.

**Stack:** TypeScript · Three.js · Rapier 3D (`@dimforge/rapier3d-compat`) · Vite · Vitest.

---

## 1. Why this stack

- **Rapier** over cannon-es: far better stacking stability for hundreds of thin discs, a fast
  WASM solver, CCD support, and sensor/contact events. Jolt is a viable alternative, but Rapier's
  JS API and Vite-friendly `-compat` build get us to a playable pile faster. The `-compat` build
  inlines the WASM as base64 (~1.5 MB before gzip), so keep an eye on first load.
- **Three.js + InstancedMesh**: 330 coins in one draw call, PBR metal that looks good with a
  cheap environment map, no engine overhead.
- **No UI framework**: the HUD is a handful of DOM elements. React/Vue would add more ceremony
  than value at this size.
- **Vitest + a headless soak test**: physics games live or die on stability, so the simulation
  must be runnable without a renderer. Use a seeded PRNG and split hard invariants from tuning
  KPIs so CI doesn't go red on a deliberate config change.

**Explicit non-goals for v1:** multiple machines, prize ledge, tickets/economy, accounts,
cloud/cross-device saves, leaderboards, replays, multiplayer, real-money mechanics. Local
save/resume, the positive-only bonus coin set and the three one-machine modes are in scope
(§3, §4); "save" in the stretch list means cloud sync plus a ticket bank.

---

## 2. The machine

Coordinates: `+Y` up, `+Z` toward the player, `+X` right, **1 world unit = 1 metre**.

### Top-down

```text
            ┌──────────────────────────────────────────┐  z = -0.55 (back wall)
            │        PUSHER  ←→  0.30 m stroke         │
            │   ┌── fixed top (z ≤ -0.30) ──┐          │
            │            ●  timed drop zone            │
            │              coin bed                    │
            └──────────────┬────────────────┬──────────┘  z = +0.55 (flush front)
               GUTTER      │    TRAY (+1)   │      GUTTER
              0.135 m      └──── 0.57 m ────┘     0.135 m
                 lost        |x| ≤ 0.285            lost
```

### Side view

```text
                      aim x ∈ ±0.22
                           │
                     chute ▼   drop height 0.24
         ┌──────────────────────────────────────┐  glass side walls
         │ ┌──── fixed top ────┐                │
   back  │ │ ███ pusher  ──►  0.30 m stroke     │
   wall  │ │ ███ (kinematic)  │ drop zone       │
         │ └──────────────────┘                 │
         └──────────────────────────────────────┘
           1.10 m bed, 2.0° toward the player
         ═══════════════════════════════╗  3 mm lip
                              ┌──────────╨──────────┐
                              │  tray  →  +1 coin   │
                              └─────────────────────┘
```

Key physical details that matter for feel:

- **The pusher is sealed at the back.** Its collider extends backwards through the back wall so
  its rear edge is always behind the machine shell. Without this, coins can fall into the dead
  gap behind it when the pusher retracts.
- **The pusher top is a real carrying surface, not a forbidden shelf.** In the reference
  machines a coin can land on the pusher top, ride with the plate, be pushed off by the next
  coin or the rear edge, and occasionally survive a cycle there. The open front top is part of
  the game. A fixed rear guard stops coins from being carried behind the back wall, and the top
  ramp plus 0.75 s stuck recovery are safety nets, not a "no coin on top" policy.
- **The feeder is two fixed slots.** Reference machines feed from two fixed coin slots at the
  top, not an aimed chute. Each drop picks a slot with the seeded RNG (or alternates) plus a
  small jitter. The player controls **timing**, not lateral placement. The current pointer
  aim/dropper stays as a debug/alternate mode; the two-slot feeder is the M6 default.
  Both slots feed the same `z = -0.15` drop zone, inside the pusher sweep and clear of the
  retracted face. The landing indicator shows the selected slot; the safe/unsafe color still
  tracks whether the pusher is under that zone. A visual-only brass feeder slide with two open
  chutes and slot bezels sits above the drop zone; the selected bezel lights cyan.
- **Machine setup before play.** The prefill is not the starting pile: one full pusher cycle
  compacts it with scoring off, the coins that fall into the tray/gutters/pusher top are cleared
  without credit, and the clock/credits reset with the pusher retracted. The cleared coins then
  top up the empty front gap in up to three resting layers, so the bed looks stocked like the
  reference machines while the pile behind stays compacted. This mirrors an operator setting up
  a real machine, so the player's first drop does not trigger the initial mass payout.
- **The front is split:** the central tray pays; the two corner gutters lose. All widths are
  *clear* widths: tray 0.57 m (`|x| ≤ 0.285`), gutters 0.135 m each, with 0.03 m divider walls
  between them (0.57 + 2 × 0.135 + 2 × 0.03 = 0.90 m). The tray sensor is `|x| ≤ 0.285`, inside
  the dividers. Divider walls extend below the lip so a coin can't roll between them after
  crossing. The tray has a front wall/box so a won coin cannot bounce back onto the bed.
- **A 3 mm front lip with a 60 mm tray mouth.** The tray floor reaches 60 mm back under the bed
  edge (`tray.mouthDepth = 0.06`) and the tray sensor starts at `z = 0.49`, so a coin that tips
  over the front row lands in the paying tray instead of disappearing into the seam behind it.
  The 3 mm lip is a speed bump for the bottom row without stalling the pile; 0–6 mm is the
  supported tuning range. The outer tray/gutter walls are 100 mm thick because a full gutter can
  push a 30 mm wall through.
- **The 2.0° forward slope** is far below the friction angle (`tan 2° ≈ 0.035` vs friction
  ≈ 0.3), so a resting pile stays put. It only matters for airborne or unloaded coins and for
  pile collapse; do not expect it to make a resting pile creep.

---

## 3. Player experience

### Loop

Time the release → feeder picks a slot → drop → watch the pile → payout → repeat.

Each drop adds one coin to a reservoir the player doesn't control; the pusher converts pile
movement into payouts. The skill is reading the pile and timing the release:

- **Two fixed feeder slots** feed the left or right side of the pusher sweep. The slot is picked
  by the seeded RNG (or alternates) with a small jitter, so the player cannot aim laterally.
  Learn how each side loads the pile.
- **Timing** is the core skill: the drop zone is over the pusher's sweep. Release while the
  pusher is retracted and the coin lands in front of the face with a full push; release late and
  it lands on the pusher top, where it can ride a cycle or be scraped off by the rear guard.
  The slot indicator is cyan when the release is clear and red/dim while the pusher is under the
  zone.
- **The pusher top carry** is part of the machine: coins can sit on the pusher, ride it, and be
  pushed off by later coins. They are not automatically an error.
- **Aimed drops** (pointer/`A`/`D`, ±0.22 m) remain a debug/alternate mode for testing and for
  players who want direct control; the default M6 feeder is the two-slot version.
- **Modes change the goal, not the machine.** Classic is open-ended; Tower and Target Coin add a
  paid-drop budget and one fixed objective on the same pile. See "Game modes" below.
- **Bonus coins are the spikes** in an otherwise steady loop. Roughly one paid drop in twelve is
  a coloured token with a one-shot or timed effect: four-coin split, ×5 payout, three banked
  triple drops, pusher overdrive, earthquake, gutter shield, or 2× giant coins. They use the
  same feeder and
  physics as normal coins, so nothing about the tuned pile changes; they are a treat, not a
  requirement for a decent payback.

### Controls

| Input | Action |
|---|---|
| Click the bed, `Space`, tap the bed or DROP | Release a coin (0.35 s cooldown); two-slot feeder selects the slot |
| Pointer move / `A` `D` | Aimed-drop debug/alternate mode (±0.22 m) |
| `I` or INSERT COIN | Add 100 play credits (prototype; always available) |
| `M` | Mute |
| `1` / `2` / `3` | Switch to Classic / Tower / Target Coin (confirm if a round is in progress) |
| `R` | Restart the current mode and rebuild the bed, tower or target |
| `Shift`+`R` | CLEAR SAVE (confirm): wipes the wallet, stats, bonus progress and settings |

On touch: tap the bed or the big DROP button; a drag only aims in the debug mode, so it never
becomes an accidental drop. The feeder slot is selected per drop; the mode card and
PLAY AGAIN/CLASSIC buttons replace the number shortcuts. Game keys are ignored while a
debug-panel input is focused.

### HUD (DOM overlay, not 3D text)

- Credits (large), coins won this session. No fps or debug stats panel in the player HUD.
- Top-bar icon buttons for sound, insert coin, aim mode and reset; DROP stays in the bottom row
  on pointer-fine screens and the row is hidden on touch/narrow screens, where tapping the bed
  drops. INSERT COIN is always available in the prototype (play-money, no backend).
- Bonus banner ("MULTIPLIER ×5 — +5") and an effect tray with a text countdown per active effect
  (`OVERDRIVE 6s`, `SHIELD 3s`, `TRIPLE DROP ×2`, `GIANT ×4`). The tray is a horizontal pill row
  on portrait, a corner stack on landscape; it never covers the tray.
- A mode card: mode name, objective, drop budget (`DROPS 18 / 20`), tower height or target
  status, and a win/lose banner with PLAY AGAIN and CLASSIC. It sits opposite the effect tray and
  never covers the tray.
- A small settings/help panel: mute, phase-bar toggle, the bed-snapshot toggle, the bonus legend
  and CLEAR SAVE with an explicit confirm step. CLEAR SAVE is never a single unguarded click.
- Optional pusher-phase bar; recommended as a toggle because it removes some of the reading
  skill. It doubles as an accessibility option.
- In-world: a ghost coin at the selected feeder slot + a landing ring on the bed. The slot is
  highlighted for a moment before/after release; the safe/unsafe color tracks the pusher.
- Portrait layout: machine above, credits in the top bar, no bottom action row (tap the bed to
  drop); landscape uses corner panels and a side DROP column when the pointer is fine. Never let
  the HUD cover the tray.

### Bonus coins and special effects

A bonus coin is a normal ⌀90 mm × 18 mm token with a colour and exactly one rule. It enters
through the same two feeder slots as the player's next drop (the bonus roll is made at release),
so the token itself adds no new physics and cannot be aimed differently; its effect may change
the next placements (giant). The base chance is **8%**, with a
pity timer after **30 dry drops**, and at most **6 bonus coins live on the bed**; over the cap,
the roll resolves to a normal coin. All effects are positive in v1 — no penalty coins.

Like an operator stocking a real machine, setup places **three non-split effect coins** on top of
the compacted bed before the first drop. They count toward the six-coin cap, use the normal
bodies, and are restocked on RESET; split is excluded so the opening bed cannot grow coins
before the player acts.

| Bonus coin | Colour / mark | Fires when | Effect |
|---|---|---|---|
| **Four-coin split** | teal · four pips | settles on the bed for 0.25 s | becomes four normal coins in a 2×2 cluster (≈10 cm centres, ≥2 mm clearance); if the pool has fewer than 3 free slots, pay 3 credits instead |
| **Value multiplier** | ruby · ×5 | won | pays 5 credits instead of 1 |
| **Triple drop** | violet · three chevrons | won | banks 3 drops; each releases 3 coins for 1 credit, fanned across ±0.04 m and staggered 3 physics steps |
| **Pusher overdrive** | orange · double arrow | won | pusher rate ×2.4 for 8 s (6.0 s → 2.5 s cycle), continuous and clamped |
| **Earthquake** | magenta · zigzag | won | one capped radial impulse to every live coin (mostly horizontal, tiny lift) plus a 1.2 s camera shake; scoring unchanged |
| **Gutter shield** | sky · shield | won | physical gates rise in front of both gutters for 10 s; coins bounce back onto the bed, so the gutters take nothing |
| **Giant coins** | lime · double ring | won | for 8 s or 6 accepted drops, every new placement is 2× size (8× mass) and worth 2 credits; only new placements grow, never the resting pile; bonus rolls pause while it runs |

Readability and fairness rules:

- **One trigger per coin.** A lost bonus coin pays nothing. A won bonus coin triggers once and
  then behaves as a normal coin; the split coin is consumed when it splits.
- **Timed effects refresh, never stack.** A second overdrive resets the timer to 8 s instead of
  multiplying the rate; a second shield refreshes 10 s; a second giant refreshes to 6 drops or
  8 s. Different effects run concurrently.
- **Never colour-only.** Each bonus coin has a floating glyph sprite and a distinct stinger; the
  HUD banner names the effect and the tray shows a text countdown. This is accessibility, not
  polish.
- **Modifier coins change an input, not the payout path.** Giant changes the next placements
  (size, mass and value); overdrive and shield modify the machine. Every modifier still pays
  through the normal scoring path. All modifier timers live in the same effect tray and expire on
  reload; giant coins already on the bed keep their size and value.
- **The economy budget includes the bonus layer.** Measure baseline payback with bonuses off,
  then tune the weights/values so the bonus-enabled soak stays inside 55–75%. Bonus EV is not
  allowed to be an extra unbudgeted payout.
- **Reduced motion** skips camera shake and flash overlays; the physical effect still runs.
- **Announcement is three beats, never a modal:** colour coin wins/lands → stinger → HUD banner
  and effect tray. No pause and no extra tap.

The full trigger mapping, spawn safety and data model are in §4 ("Bonus coin model").

### Game modes

Classic is the default open-ended machine. Two challenge modes sit on the same machine and use
the same drop, physics, bonus and payout rules; only the setup and the win condition change.
The mode is selected from the boot card or the HUD, and switching rebuilds the machine. Wallet,
lifetime stats, settings and banked bonus charges survive a mode switch.

| Mode | Setup | Objective | Ends when |
|---|---|---|---|
| **Classic** | normal prefill + setup pass | play the open-ended machine; every tray coin pays | never |
| **Tower** | lighter pile plus a 10-coin tower at `x = 0, z = +0.22` on a cleared 0.2 m radius | knock the tower down: its stack height falls to ≤ 50% of the starting height, or half its coins tilt past 50° | toppled (100-credit jackpot) or 30 paid drops |
| **Target Coin** | normal setup; the player marks a visible coin, or one is auto-picked after 5 s | get that exact coin into the paying tray | target won (50-credit reward) or target lost / 20 paid drops |

Mode rules:

- **Tower placement.** The tower stands in front of the pusher's forward face, so the plate
  cannot hit it directly; the moving pile or a well-timed drop must topple it. The setup clears
  coins inside 0.16 m of the base and uses a lighter prefill, so the tower reads as a landmark
  instead of disappearing into the pile.
- **Tower stability.** Build 10 coins with the normal collider and small gaps, then settle for
  0.6 s with scoring off and the pusher retracted. If the tower leans more than 2° or loses more
  than 20% of its starting height during setup, retry with 9, then 8 coins; display the final
  count. Never start a round with a tower that is already falling.
- **Topple test.** Measure the highest tower coin's local height above the bed. The tower is
  toppled when that height is ≤ 50% of the initial stack height, or when at least half of its
  coins tilt more than 50° from upright. A whole stack that slides while staying vertical is not
  a win; the height check is what makes "knock it over" unambiguous.
- **Tower reward.** 100 credits once; tower coins also pay normally if they reach the tray, but
  the jackpot never repeats. The round stops evaluating at win/loss, all tower tags clear, and
  the remaining bed stays playable in Classic.
- **Target selection.** After setup, clicks/taps in the machine pick the top-layer live coin
  under the pointer; the target gets a star badge, a beacon and a HUD label. If the player picks
  nothing within 5 s, a seeded visible coin is marked automatically. An invalid click (hidden,
  buried or outside the bed) is ignored with a hint, never a failure.
- **Target win/loss.** Win only when that exact coin enters the paying tray. Other coins,
  including a bonus split, never count. The target is always a normal-sized coin, never a bonus
  coin or a giant coin.
  Lose if the target enters a gutter or falls below the bed; the 20-drop budget running out also
  ends the round without reward.
- **Target rescue.** If the target has not moved 5 mm in 10 s, or is pinned under the pusher,
  show "TARGET STUCK" and offer one free rescue that lifts it to the top of the pile. Rescue
  never teleports it into the tray and never spends a drop.
- **Budgets, not timers.** A round uses paid drops so hiding the tab cannot burn an attempt.
  Drops still cost 1 credit and count in session stats; a triple drop spends one budget step
  and one credit. INSERT COIN remains available. The card shows `DROPS 18 / 20`.
- **Switching modes.** A mode switch rebuilds the bed and starts a fresh round; it does not wipe
  the wallet, lifetime stats, pity or banked triple drops. The win/lose banner offers PLAY AGAIN
  and CLASSIC, and is never a blocking modal.
- **Readable without colour.** The tower has a lit base ring and a crown marker; the target has a
  star badge and a screen-edge arrow. Objective text and the budget are always visible in the HUD,
  so no mode depends on a single hue.

The mode state machine, setup isolation and save rules are in §4 ("Game mode model").

### Seaside identity

Chrome and worn brass, warm bulbs, teal/coral painted panels, dark green bed, a pier ambience
loop, and a payout chime that sounds like an arcade. Coins are toy tokens loosely inspired by
2p coins but deliberately oversized (see §4) — this reads as "toy arcade" and is essential for
solver stability.

---

## 4. Simulation design

### Units and collider scale

Keep **1 unit = 1 m** and make the coins chunky: **⌀90 mm × 18 mm**. Rapier's default tolerances
are tuned for metres, and real 2 mm coins are only ~2× the solver's natural slop, which causes
jitter-heavy stacks. Oversized coins are both a stability win and a readability win. The
collider stays thick even if the visual uses a thinner beveled rim; the token reads as a toy
puck, not a real 2p.

### Bodies

| Part | Body type | Collider |
|---|---|---|
| Bed, walls, lip, tray, dividers | fixed | cuboid |
| Pusher | kinematic position-based | convex hull (beveled top, extended backwards) + fixed top over the rear (front edge at the retracted face) |
| Coin | dynamic | `ColliderDesc.cylinder(0.009, 0.045)`; `roundCylinder`/convex hull if stacks jitter |
| Giant coin variant | dynamic | `roundCylinder(0.014, 0.086, 0.004)`, same material and damping; 8× mass (density unchanged), separate 12-body pool |

Rapier's cylinder axis is `+Y`, matching `THREE.CylinderGeometry` — no quaternion fix-up needed.

Coin material: friction **0.30**, restitution **0.08**. Body damping: linear **0.05**, angular
**0.3**. CCD is enabled on spawn and disabled on first contact (or after 0.3 s), not left on for
the whole pool. One collider per coin; never compound colliders for hundreds of bodies. If flat
cylinder stacks jitter, switch the collider to `roundCylinder` or a 16-sided chamfered convex
hull; the visual can stay a 32-segment cylinder.

### Stepping

- Fixed `world.timestep = 1/60`, accumulator in the render loop, **max 3 catch-up steps**, clamp
  the input frame delta to 0.1 s, and drop the accumulator excess after the max-step cap so it
  stays below one step; reset it on `visibilitychange`. The input clamp alone still lets a
  persistent 60 ms frame grow the backlog forever.
- Pusher motion advances inside `sim.step(dt)` using `setNextKinematicTranslation` — never
  teleport a kinematic body, or it launches coins. The target is transformed by the full tilted
  group (`position + quaternion * localTarget`), not just the quaternion.
- Raise solver iterations to ~8, add friction iterations if stacks are soft, and let bodies
  sleep. Do not disable sleeping.
- `world.step(eventQueue)` with an `EventQueue`. Use `ActiveEvents.CONTACT_FORCE_EVENTS` with a
  contact-force threshold for coin–coin impacts (audio); a plain `CollisionEvent` has no impulse
  and cannot scale a clink by impact speed. Use collision/intersection events for the tray
  sensor as the scoring fallback.

### Pusher motion

```text
faceZ(t) = -0.30 + 0.15 * (1 - cos(2π * t / 6.0))
```

A cosine gives a smooth 6.0 s cycle with max face speed ≈ 0.16 m/s, slow enough that tunnelling
is a non-issue. The long cycle also gives the player a readable timing window for the timed
drop. A trapezoidal cam profile (fast return) is a later tuning variant.

### Feeder and spawn safety

The default feeder has **two fixed slots** at `x = ±0.12`, `z = -0.15`, matching the reference
machines. Each drop selects a slot with the seeded RNG (or alternates) plus ±0.01 m jitter; the
player times the release, not the lateral placement. The aimed drop (`aimX` from pointer/`A`/`D`)
is a debug/alternate mode.

1. Spawn at `(slotX + jitter, +0.24, -0.15)` with zero velocity. This is inside the pusher's
   swept path but clear of the retracted face at `z = -0.30`; a well-timed release lands in
   front of the face, while a late release lands on the pusher top and may ride a cycle or be
   scraped off by the rear guard.
2. Reject and refund if the pool has no free coin, or if a small sphere at the spawn point is
   blocked. Do not sweep the whole drop column — a resting pile on the bed must not veto a drop.
3. Enable CCD on spawn; disable it on first contact or after 0.3 s, whichever comes first.
4. On respawn, reset translation, rotation, `linvel`, `angvel`, forces and torques before
   enabling the collider. A pooled body that keeps its old velocity is the classic "random
   rocket" bug.
5. Never spawn inside an existing body — interpenetration is the classic "pile explosion".

### Machine setup before play

A prefill alone is not a playable machine: the loose front row would pay out on the first
stroke. `Simulation` runs a setup pass before the player clock starts:

1. Settle the prefill for `prefillSettleSec` with the pusher retracted and scoring off.
2. Run one full pusher cycle with scoring off. The loose front compacts and the overhanging
   coins fall into the tray/gutters.
3. Clear every live coin that is past the bed front, below the bed top, or on the pusher top —
   no credit, no won/lost count. These are the operator's setup coins.
4. Top up the cleared coins into the empty front gap in up to three resting layers (a single
   settled stack, not a loose re-prefill), so the bed looks stocked like the reference machines
   without recreating the first-stroke mass payout.
5. Reset `simTime`, credits, won/lost/dropped and the drop cooldown; the pusher is retracted at
   `z = -0.30`.

The live page after setup shows 0 won / 0 lost and a stocked-looking bed; the first player drop
does not trigger the initial mass payout. RESET re-runs the setup. Tests and the soak construct
with `prefill: true` and therefore see the set-up bed.

### Scoring state machine

```
live ──enters tray volume──► won  (credit winReward × value, chime, despawn after 1.5 s)
  │
  └──falls below bed outside tray──► lost (no credit, despawn)
```

- Primary detection: sensor volume in the tray (`|x| ≤ 0.285`, `z ∈ [0.49, 0.85]`,
  `y ∈ [-0.35, 0]`) plus a fallback position check each step. The tray floor extends 60 mm back
  under the bed edge (`tray.mouthDepth`), so a coin that tips over the 3 mm front lip is
  caught and scored instead of falling into the seam. The tray has a front wall/box so a won
  coin cannot bounce back onto the bed.
- On `won`, set the state and credit **before** any effects, then let the coin fall into the
  tray (the front wall/box contains it) and despawn after 1.5 s. If a separate visual trajectory
  is used, disable the collider then; the state check is what prevents double counts. A won coin
  must not re-enter the bed.
- A coin's status is set **before** any effects, so double counts are impossible.
- Payout value is `winReward × coin.value`. `won` counts coins; `creditsWon` counts credits. A
  ×5 coin is one won coin and five credits, and a triple drop is three physical coins for one
  paid drop. Payback is **creditsWon / creditsSpent**, not won / dropped, once either feature is
  enabled.
- Bonus effects fire after the state and credit are committed: a bonus coin that is won while
  the gutter shield is active still triggers once; a split coin cannot re-trigger.
- Despawn anything below `y = -1.0` as a safety net, regardless of state.

### Coin pool

A fixed pool of **320** coins, each with a Rapier body and a stable `InstancedMesh` index. The
pool is renderer-free: it owns bodies and indices, and `CoinRenderer` owns the instance
matrices.

- Spawn: reset translation/rotation, `linvel`/`angvel`, forces/torques, `wakeUp()`, restore
  instance scale, re-enable collider. Reject and refund if the pool has no free slot.
- Despawn: hide instance (zero-scale matrix), disable collider, sleep the body, keep it for
  reuse. Reset the interpolation "previous transform" so the respawn doesn't streak.
- Pre-fill **180** coins in a seeded, jittered multi-layer pattern (roughly 2–3 layers over the
  active bed) with at least 1 mm clearance. Run a 1–2 s settle with payouts disabled, then
  enable play. A single-layer hex grid holds only ~83 coins over the active area, so a
  "seeded pattern" must be explicitly multi-layer or the prefill will be interpenetrating.
- A session against an empty bed pays out nothing and feels broken; the settle phase is what
  makes the loaded machine honest.

### Determinism

Rapier is broadly deterministic on one machine and build, but not guaranteed across platforms.
Fine for this prototype; if replays or leaderboards arrive later, plan for server-side
simulation or input replay with tolerance rather than trusting client physics.

### Bonus coin model

- The pool stores `kind`, `value` and `effectFired` on each coin; `Simulation` owns bonus
  rolls, pity and banked charges. The renderer never decides a bonus.
- Use a dedicated seeded `bonusRng` stream derived from the machine seed so bonus rolls cannot
  perturb the prefill/drop sequence used by tests and the soak. The pity counter and banked
  triple drops live in `Simulation`.
- Trigger mapping is explicit: `split` on settle; the other six on `won`. `PoolScore` returns
  `won`, `lost`, `wonCredits` and the triggered kinds, so `Simulation` can apply effect state
  atomically with the credit.
- **Split** never interpenetrates: require 3 free slots, consume the original body, place four
  normal coins at the original centre ±0.049 m in x/z, 2 mm above the resting plane, clamped
  inside the bed walls. If the cluster does not fit, pay `split.fallbackCredits` instead. A
  split coin cannot be created by a split.
- **Triple drop** keeps the normal 1-credit cost and increments `dropped` by the 3 physical
  coins; `paidDrops` increments by 1. It requires 3 free slots or the drop is rejected/refunded
  and the banked charge is preserved. Spawn at `aimX - 0.04, aimX, aimX + 0.04` (clamped) and
  `y + 0.02` per coin, 3 physics steps apart; never all at once.
- **Giant coins are a second collider variant, not a visual scale.** Reserve `pool.giant` bodies
  with `roundCylinder` radius 0.09 / thickness 0.036 (8× mass, same density and friction). A
  giant placement takes a giant slot, sets instance scale 2 and `value = 2`. Never resize a live
  coin: growing a resting body interpenetrates its neighbours and explodes the pile. While the
  effect is active, the next 6 accepted drops (or 8 s, whichever first) use giant bodies; bonus
  rolls are suspended, and a drop is accepted only when the 180 mm diameter fits the feeder and
  the pusher is clear of the top-carry region. Reject/refund unsafe drops without spending the
  effect. If no giant slot is free, reject/refund and keep the timer.
- **Giant safety.** A giant coin must never rest on the pusher top: the fixed roof's 1 mm gap is
  sized for 18 mm tokens, not 36 mm ones. If a giant nevertheless ends up there (late bounce or
  pile carry), move it immediately to the front top of the bed with zero velocity; never leave it
  to ride into the fixed roof. The soak asserts no giant coin is on the pusher top or under the
  fixed roof. Giant coins pay `winReward × 2` but count as one won coin.
- **Overdrive** requires the pusher to be phase-based: keep `phase` in `Simulation`, advance
  `phase += (2π / cycleSec) × rate × dt`, then `faceZ = faceMinZ + stroke/2 × (1 − cos(phase))`.
  Do not recompute the face from absolute time, or toggling the rate teleports the kinematic
  plate and launches the pile. Clamp `rate` to [0.5, 2.5].
- **Earthquake** applies one `applyImpulse` per live coin, scaled by distance to the epicentre
  and clamped to a total that cannot cross the shell; no torque, no impulse to won/lost coins.
  The soak asserts the shell invariant with quakes enabled.
- **Gutter shield** toggles two fixed gate colliders built disabled at construction time, plus a
  shimmer VFX. Do not fake it by crediting gutter coins: physically closing the lost area is the
  feature. Gates are 20 mm high at the gutter mouth and disable on expiry.
- Timed effects are `Map<EffectKind, remainingSec>`, stepped with the fixed `dt`. They pause
  when the tab is hidden. Events `bonus:won`, `effect:started` and `effect:ended` drive
  HUD/audio/VFX; the sim never imports Three.js.
- The 320 pool has 140 free slots over the 180 prefill, enough for six bonus coins plus split
  clusters; a full pool still rejects and refunds, including a triple drop.

### Game mode model

`sim/modes/` owns the mode rules and stages over the same `Simulation`; it is renderer-free.

- A mode implements `setup`, `step`, `onDrop`, `onCoinWon`, `onCoinLost` and `state` over a
  `ModeContext` exposing the pool, RNG, clock and a single reward sink. Classic is a no-op, so
  scoring stays in one place and modes cannot fork the payout logic.
- `Simulation` chooses the mode's prefill (`modes.tower.prefill = 160`, otherwise 180), runs the
  base machine setup, then `mode.setup(ctx)`. Modes never build colliders; they despawn or place
  existing pool coins, tag them and read transforms.
- Pool coins carry an optional `modeTag` (`tower` or `target`). Tags are cleared on mode change or
  round reset, and mode setup never consumes the prefill RNG stream.
- **Tower setup.** After the base setup, despawn (no credit, no lost count) every live coin inside
  `tower.clearRadius` around the base, then place `tower.coins` normal-sized coins at the base with
  0.5 mm vertical gaps, tag them `tower` and settle for `tower.settleSec` with the pusher
  retracted and scoring off. After the settle, record `towerHeight0` and the base. If the stack
  leans > 2° or loses > 20% of its height, retry with 9 then 8 coins. If 8 still fails, abandon
  the mode round and fall back to Classic with a visible "TOWER UNSTABLE" notice rather than ship
  a tower that was already falling.
- **Tower evaluation.** Each step, compute the highest live tower coin's height above the bed and
  the count of tower coins tilted more than `topple.tiltDeg`, both in the machine's local frame.
  Topple when the height is ≤ `topple.heightFraction × towerHeight0`, or angle count ≥ half the
  initial tower coins. A whole tower that slides while staying vertical is not a win. HUD
  progress is the height percentage, not a hidden "fallen" count.
- **Tower reward.** On the first topple transition from `playing`, call the reward sink once for
  `tower.jackpot`, set phase `won`, clear the tower tags and stop evaluating. Tower coins that
  reach the tray still pay their normal value. A lost/won tower coin counts as gone; if every
  tower coin leaves, height is 0 and the tower is toppled.
- **Finished phase.** Win or loss sets `phase` to `won`/`lost`, stops the budget and mode rewards,
  hides the mode markers and leaves the bed running under normal scoring. PLAY AGAIN starts a
  fresh round; CLASSIC returns to the open-ended mode. The finish is never a modal or a physics
  pause.
- **Target setup.** After the base setup, accept a player pick or auto-pick. A valid pick is a
  live **normal-sized** coin with `|x| ≤ 0.36` and local `z ∈ [-0.30, 0.50]`, not hidden, not
  under the pusher, not a bonus or giant coin. Auto-pick chooses the highest such live coin,
  preferring the front half; if none qualifies, place one normal coin at the front top as the
  target. Tag only the chosen index.
- **Target evaluation.** Win only when `targetIndex` enters the tray; other coins do nothing.
  Lose when `targetIndex` enters a gutter or falls below the bed. A bonus split can never
  consume or duplicate the target because targets are restricted to normal coins. Each step,
  track displacement over a rolling 10 s; if it is < 5 mm and the target is still live, expose
  the one-shot rescue action, which lifts it 0.05 m above the highest live coin (clamped below the
  wall top) with zero velocity. Rescue never enters the tray and never spends a drop.
- **Budgets and drops.** `onDrop` fires only after an accepted drop (credit debited and pool
  place succeeded). It decrements the round budget by 1; a triple drop still spends only one
  budget step and one credit. A rejected drop does not spend the budget.
- **Rewards and stats.** Mode rewards go through the same credit sink as payouts, increment
  `creditsWon`, and increment a separate `modeWins`. They never increment the coin `won` count.
  The reward guard is the mode phase, so a win cannot pay twice; the phase is committed before
  any VFX or save write.
- **Switching and reset.** `sim.setMode(kind)` resets the pool, re-runs the base setup and the
  mode setup synchronously before the next rendered frame. Never change mode inside a physics
  step. `RESET` restarts the current mode; CLEAR SAVE returns to Classic.
- **Picking.** The pick phase lasts until the player selects a coin or `target.autoPickSec`
  expires. A click ray-casts the coin `InstancedMesh`, maps `instanceId` to the pool index, and
  calls `sim.pickTarget(index)`. The sim validates the coin; the renderer never decides a win
  condition. Outside the pick phase, clicks return to DROP; Space/DROP stays available during it.
- **Mode state.** `mode.state()` is plain data for the HUD and save layer: kind, phase,
  `dropsUsed`, `targetIndex`, tower entries (index + `stacked`/`gone`), base, `towerHeight0` and
  start time.

### State saving and resume

Persistence is local-only (`localStorage`), one versioned JSON document, no network, no PII.
Two layers, shipped in that order:

**1. Profile save (v1, required).** Wallet, session/lifetime stats, settings, selected mode and
mode records, pity and banked triple drops. Write after any change, debounced 750 ms; flush on
`visibilitychange`/`pagehide`; never write while the setup pass is running.

```json
{
  "version": 1,
  "savedAt": 1790000000000,
  "credits": 137,
  "session": { "won": 42, "lost": 9, "dropped": 61, "creditsWon": 51, "creditsSpent": 44 },
  "lifetime": { "won": 420, "lost": 88, "dropped": 610, "bestSessionWon": 42 },
  "settings": { "muted": false, "phaseBar": false, "snapshot": true },
  "mode": {
    "selected": "classic",
    "records": {
      "tower": { "wins": 0, "bestDrops": null },
      "target": { "wins": 0, "bestDrops": null }
    }
  },
  "bonus": { "pity": 7, "tripleDrops": 0 }
}
```

**2. Bed snapshot (v2, implemented, behind `save.snapshot`).** A true "resume the pile" save: live
coins with `kind`, `value`, `size` (normal/giant) and mode tag, **local-frame**
position/quaternion/velocities, pusher
phase and sim time, plus the active mode round (kind, phase, drops used, target index, tower
entries with stacked/gone status, base and starting height). Do not save hidden, won or lost
coins or active timed effects; save every live coin, including one still falling, so a reload
cannot eat a paid drop.
Reconstruct with a 0.5 s settle with scoring disabled; if a live coin fails validation, drop that
coin (or refund its paid drop), never the wallet. The local frame keeps the save valid if the bed
slope or camera framing is retuned.

Rules:

- **Versioning and validation.** `version` is an integer. A v1 profile save migrates by keeping
  wallet/stats/prefs and defaulting to Classic; v2 adds the optional `machine` and `mode` round
  blocks. Unknown/newer versions keep a validated wallet/stats/settings, discard the bed and
  mode round, and show a one-time notice; corrupt JSON starts a fresh session. Keep one
  `coinpusher.save.bad` copy for debugging. Clamp credits to `0..1e9`, counters to non-negative
  integers, validate every `kind`, finite transform and machine-local bounds. Never `eval` or
  merge arbitrary keys.
- **Storage is optional.** Private mode, quota errors, disabled storage and corrupt JSON must
  never block boot; reads/writes are wrapped and fall back to a session-only game.
- **Ownership.** `save/SaveStore.ts` owns the key, schema, debounce and migration; the sim
  exposes pure `serializeState()`/`deserializeState()` and never touches `localStorage`.
- **Settings migration.** Fold the existing `coinpusher.muted` key into `settings.muted` and
  remove the old key after the first successful save; `AudioManager` reads the profile instead
  of owning a second source of truth.
- **Reset semantics.** RESET rebuilds the machine and keeps wallet, lifetime stats, pity,
  banked triple drops, selected mode and settings. A separate CLEAR SAVE (confirm dialog) wipes
  everything and returns to Classic. Reload is not a reset.
- **No offline progress.** Do not accrue credits while the tab is closed; the pusher is not
  simulated in the background. `savedAt` is informational only.
- **Boot order.** Load and validate the profile before constructing `Simulation`; apply a valid
  bed snapshot after the machine is built and before the first render or playable step. A save
  failure must never block the sim from booting into a fresh machine.
- **Multi-tab.** Last write wins for the prototype; a `storage` event may warn that another tab
  saved. No leases or merge logic.
- **Mode round state.** A v2 snapshot restores the active mode and its budget exactly; without a
  snapshot, reload starts a fresh round of `mode.selected` instead of resuming mid-round. A saved
  `won`/`lost` phase is not re-evaluated or re-paid on load; the reward guard is committed with
  the phase. Each tower entry saves `stacked` or `gone`; a hidden/won/lost tower coin is `gone`.
  A missing tower index in a live round is treated as corrupt and restarts a fresh Tower round
  instead of counting as a free topple. The saved `towerHeight0` remains the baseline. If the
  target index is missing while `playing`, restart a fresh Target round instead of pointing at a
  hidden body. Mode tags survive only for the saved round and are cleared by RESET or a mode
  switch.
- **Effects on reload.** Timed overdrive, shield and giant windows end on reload; banked triple
  drops and the pity counter persist in the profile. Bonus coins keep `kind`/`value` in the bed
  snapshot, and giant coins restore with their 2× collider and 2-credit value, so no coin grows
  or shrinks on load.
- **Budget.** One key, profile under 2 KB, snapshot under 64 KB; reject larger payloads instead
  of retrying. Saving the 320-coin bed is ~25–40 KB of JSON and well inside typical quotas.

The tests for both layers are in §9; the implementation is M3 (profile), M7 (bed snapshot plus
bonus coins) and M8 (mode round state).

---

## 5. Starting configuration

All values live in `src/config/machineConfig.ts` and are bound to the debug panel. Treat this
table as a starting point, not a spec — tune it in M5. The config snippet below is the exact
shape the builders expect; if you add a value to the table, add it here first.

| Setting | Start value | Notes |
|---|---|---|
| World unit | 1 m | Keeps Rapier tolerances sane |
| Gravity | −9.81 m/s² | |
| Bed | 0.90 m × 1.10 m × 0.05 m thick | Inner faces of the side walls |
| Bed friction | 0.30 | Static bed material; coin-bed combine is average |
| Bed slope | 2.0° forward | 0° = flat, easier; below friction angle |
| Coin | ⌀90 mm × 18 mm | Oversized toy token, not a real 2p |
| Coin density | ~1000 kg/m³ | Tuned for stable, readable stacks |
| Coin friction / restitution | 0.30 / 0.08 | |
| Coin damping | 0.05 linear / 0.3 angular | Body-level, not collider material |
| Coin collider edge | 2 mm rounded | Rounded cylinder reduces stacking jitter |
| Coin CCD | on spawn, off after 0.3 s | Not on for the whole pool |
| Side walls | 0.20 m high, 0.03 m thick | Visual: clear acrylic |
| Pusher face | 0.88 m wide × 0.11 m high | 10 mm clearance per side |
| Pusher stroke | 0.30 m | Face `z = -0.30 → 0.00` |
| Pusher depth | 0.62 m | Rear stays behind the back wall |
| Pusher cycle | 6.0 s | Readable timing window for the drop |
| Pusher top | open top carry + fixed rear guard | 0.75 s stuck-coin recovery; coins may ride a cycle |
| Fixed top | bottom `y = 0.111`, `z = -0.92..-0.30` | Rear safety guard; the front top is open |
| Feeder | 2 fixed slots at `x = ±0.12`, `z = -0.15` | Seeded RNG/alternating slot + ±0.01 m jitter; timing only |
| Drop point | `z = -0.15`, `y = +0.24` | Selected slot in the sweep, clear of the retracted face |
| Aim range | `x = ±0.22` | Debug/alternate aimed-drop mode |
| Drop cooldown | 0.35 s | |
| Front lip | 3 mm | Speed bump for the bottom row; 0–6 mm is the supported range |
| Tray clear width | 0.57 m | `x ∈ [-0.285, 0.285]` |
| Tray floor | `y = -0.35` | Sensor lower bound |
| Tray mouth | 0.06 m under the bed edge | Floor back to `z = 0.49`; catches tipping coins |
| Outer tray walls | 0.10 m thick | Resists side pressure from a full gutter |
| Gutters | 0.135 m clear each | 2 × 0.135 + 2 × 0.03 dividers |
| Dividers | 0.03 m thick | Extend below the front edge |
| Tray sensor | `x ∈ [-0.285, 0.285]`, `z ∈ [0.49, 0.85]`, `y ∈ [-0.35, 0]` | Inside the dividers |
| Pre-fill | 180 coins | Jittered 2–3 layer pattern + settle |
| Prefill settle | 1.0 s | Pusher retracted, scoring off |
| Setup pass | 1 full cycle + front top-up | Compact prefill, clear fallen coins without credit, top up the front in 3 layers, reset clock |
| Live coin cap | 320 normal + 12 giant | Reject + refund when full; giant bodies are a separate pool |
| Fixed timestep | 1/60 s | Max 3 catch-up steps; accumulator clamped |
| Starting credits | 100 | 1 per drop; a normal win pays +1, a bonus value overrides it |
| Insert coin | +100 credits | Always available in the prototype |
| Camera | FOV 45°, pos `(0, 0.65, 1.15)`, target `(0, -0.08, 0.15)` | Aspect-aware framing |
| DPR cap | 2 desktop / 1.5 coarse pointer | Antialias off on coarse pointers; supersampled edges instead |
| Adaptive quality | After 3 s below 45 fps, drop DPR then shadows | One-way; protects the 30 fps mobile target |
| Game modes | Classic, Tower, Target Coin | Default Classic; switching rebuilds the bed and keeps the wallet |
| Tower stack | 10 coins (fallback 9/8), 160-coin prefill | Base at `x = 0, z = +0.15`; 0.16 m clear radius; 0.6 s settle |
| Tower topple | Height ≤ 50% or half the coins tilt past 50° | 100-credit jackpot; 30 paid drops |
| Target Coin | Player pick or 5 s auto-pick | 50-credit reward; 20 paid drops |
| Target rescue | 10 s without 5 mm movement | One free lift to the top of the pile |
| Mode budgets | Paid drops | A triple drop spends one budget step and one credit |
| Giant pool | 12 bodies | Separate 2× colliders; at most 8 live; never prefilled |
| Giant coins | 6 drops or 8 s; ×2 size, 8× mass, 2 credits | Next placements only; bonus rolls pause |
| Bonus layer | on | Set off for the baseline soak; coins, effects and UI stay hidden |
| Bonus drop chance | 8% | Seeded roll at release; pity timer after 30 dry drops |
| Bonus pity | 30 drops | Forces a bonus coin; reset when one is rolled |
| Bonus cap on bed | 6 | Over the cap the roll resolves to a normal coin |
| Bonus weights | split 16 / multiplier 16 / triple drop 16 / overdrive 14 / shield 14 / quake 12 / giant 12 % | Shares of the bonus roll; tune as one EV budget |
| Split | 4 coins, 2×2 at ±0.049 m, 0.25 s settle | Fallback +3 credits when fewer than 3 slots are free |
| Triple drop | 3 coins per drop, 3 banked drops | 1 credit per drop; 3 coins count as dropped, 1 as paid |
| Overdrive | ×2.4 rate, 8 s | 6.0 s → 2.5 s cycle; phase-based, never time-jump |
| Earthquake | ≤0.03 N·s radial impulse, 1.2 s shake | Slight lift; no torque; cap protects the shell |
| Gutter shield | 10 s, 20 mm gates | Fixed colliders built disabled; enable/disable at effect edges |
| Save key / version | `coinpusher.save` / 1 → 2 | One document; v2 adds the bed snapshot and mode round state |
| Save debounce / snapshot | 750 ms / 5 s | Flush on `pagehide` and `visibilitychange` |
| Save size cap | 64 KB | Larger payloads are rejected; profile-only fallback |

```ts
export const machineConfig = {
  gravity: -9.81,
  bed: { width: 0.90, depth: 1.10, thickness: 0.05, slopeDeg: 2.0, friction: 0.3 },
  wall: { height: 0.20, thickness: 0.03 },
  lip: { height: 0.003, halfWidth: 0.285, depth: 0.02 },
  tray: { halfWidth: 0.285, depth: 0.30, mouthDepth: 0.06, wallThickness: 0.10, floorY: -0.35 },
  gutter: { width: 0.135 },
  divider: { thickness: 0.03 },
  pusher: { width: 0.88, height: 0.11, faceMinZ: -0.30, stroke: 0.30, cycleSec: 6.0, depth: 0.62, topRampDeg: 20, stuckRecoverySec: 0.75, roofGap: 0.001, roofThickness: 0.01 },
  drop: { z: -0.15, height: 0.24, slots: [{ x: -0.12 }, { x: 0.12 }], slotJitter: 0.01, aimRange: 0.22, cooldownSec: 0.35 },
  coin: {
    radius: 0.045, thickness: 0.018, density: 1000,
    friction: 0.3, restitution: 0.08,
    linearDamping: 0.05, angularDamping: 0.3,
    edgeRadius: 0.002,
    ccdSeconds: 0.3,
  },
  pool: { live: 320, prefill: 180, giant: 12 },
  credits: { start: 100, dropCost: 1, winReward: 1, refill: 100 },
  bonus: {
    enabled: true,
    startupCoins: 3,
    dropChance: 0.08,
    pityDrops: 30,
    bedCap: 6,
    weights: { split: 16, multiplier: 16, triple: 16, overdrive: 14, shield: 14, quake: 12, giant: 12 },
    split: { settleSec: 0.25, spacing: 0.049, lift: 0.002, fallbackCredits: 3 },
    multiplier: { value: 5 },
    triple: { drops: 3, spacing: 0.04, staggerSteps: 3 },
    overdrive: { durationSec: 8, rate: 2.4 },
    shield: { durationSec: 10, gateHeight: 0.02 },
    quake: { shakeSec: 1.2, maxSpeed: 0.25, liftRatio: 0.12, radius: 0.7 },
    giant: { durationSec: 8, drops: 6, scale: 2, value: 2, maxLive: 8 },
  },
  save: {
    key: 'coinpusher.save',
    version: 2,
    debounceMs: 750,
    snapshotSec: 5,
    snapshot: true,
    maxBytes: 64 * 1024,
  },
  modes: {
    default: 'classic',
    tower: {
      coins: 10,
      minCoins: 8,
      center: { x: 0, z: 0.15 },
      clearRadius: 0.16,
      prefill: 160,
      settleSec: 0.6,
      dropBudget: 30,
      jackpot: 100,
      topple: { heightFraction: 0.5, tiltDeg: 50 },
    },
    target: {
      dropBudget: 20,
      reward: 50,
      autoPickSec: 5,
      rescueAfterSec: 10,
      rescueMoveMm: 5,
    },
  },
  machine: { baseHeight: 0.15, prefillSettleSec: 1.0 },
  camera: { fov: 45, position: [0, 0.65, 1.15], target: [0, -0.08, 0.15] },
  step: 1 / 60,
  maxSubSteps: 3,
  maxFrameDelta: 0.1,
  quality: {
    desktop: { maxPixelRatio: 2, antialias: true, shadowMapSize: 1024 },
    mobile: { maxPixelRatio: 1.5, antialias: false, shadowMapSize: 512 },
    degradationFactors: [1, 0.75, 0.55],
    lowFps: 45,
    degradeAfterSec: 3,
  },
} as const;
```

---

## 6. Architecture

The simulation must run without Three.js so it can be soaked headlessly.

```text
src/
  main.ts                  bootstrap
  app/
    App.ts                 renderer, camera, resize, visibility, lifecycle
    FixedLoop.ts           accumulator, dt clamp, interpolation hook
    input.ts               tap-vs-drag threshold
    quality.ts             device profiles and adaptive quality governor
  sim/
    Simulation.ts          Rapier world, machine, coin pool, scoring, events
    machine.ts             colliders + static transforms from config
    pusher.ts              kinematic motion profile + tilted-group transform
    coinPool.ts            body pool + stable indices + giant size variant (renderer-free)
    bonus.ts               coin kinds, weighted rolls, pity, trigger mapping
    effects.ts             active timed modifiers + giant drop window + gutter gate toggles
    modes/
      GameMode.ts          mode interface, round state + coin tags
      classic.ts           no-op open-ended rules
      tower.ts             tower setup, stability, topple, jackpot
      target.ts            target pick, win/loss, rescue
    scoring.ts             tray/gutter classification
    rng.ts                 seeded PRNG shared by prefill and soak
    types.ts               event and state types
  save/
    SaveStore.ts           versioned localStorage, debounce, migration, fallback
    snapshot.ts            profile + bed snapshot serialise/deserialise
  render/
    Scene.ts               lights, environment map, tone mapping
    MachineMeshes.ts       visual machine, built from the same config
    CoinRenderer.ts        InstancedMesh matrices + instanceId picking + giant instance scale
    AimOverlay.ts          ghost coin + landing ring in the tilted machine group
    ModeMarkers.ts         tower base/crown, target beacon + screen-edge arrow
    vfx/PayoutBurst.ts     additive payout sparks
  ui/
    Hud.ts                 credits, won, payback, drop, insert, sound, reset
    ModePanel.ts           mode picker, objective card, drop budget, win/lose banner
    DebugPanel.ts          dev-only; lazy-import lil-gui; stats, CSV export
  audio/
    AudioManager.ts        synthesised SFX, no audio assets required
  config/
    machineConfig.ts
  test/
    config.test.ts
    fixedLoop.test.ts
    pusher.test.ts
    simulation.test.ts
    pool.test.ts
    scoring.test.ts
    soak.test.ts           headless, 600 drops; stable invariants + reported KPIs
```

Rules that keep it maintainable:

- **Single source of truth for geometry.** `machine.ts` and `MachineMeshes.ts` both read
  `machineConfig`; a debug wireframe toggle must show exact collider alignment. The config must
  contain *every* geometry value, including lip, dividers, gutters, walls and credits; no
  magic numbers in the builders.
- **Enforce the sim/render boundary.** `src/sim/**` must not import `three`; the pool owns
  bodies and stable indices, `CoinRenderer` owns instance matrices. Add an import lint if it
  drifts.
- **Bonus decisions live in the sim.** `Simulation`/`bonus.ts` choose kinds and effects; the
  renderer, audio and HUD only react to events. No DOM or Three.js in `src/sim/**`.
- **Modes are strategies, not forks.** `sim/modes/**` reuses the same pool, scoring and setup;
  no mode adds a second payout path or its own colliders. Mode picking goes through the renderer's
  `instanceId` raycast, but the sim validates the coin and decides the win.
- **Giant coins are a pool variant.** `coinPool` owns normal and 2× giant colliders; `effects.ts`
  only opens the window. The sim decides giant vs normal at placement; the renderer scales the
  instance matrix to match, never the collider on a live body.
- **Persistence is an app boundary.** The sim exposes pure `serializeState()` /
  `deserializeState()`; `save/SaveStore.ts` owns the key, schema, versions and migrations.
- **One seeded RNG.** `Math.random()` is banned in sim code; the prefill, soak and any attract
  demo share `sim/rng.ts`.
- **Build the machine flat, tilt the assembly.** Construct and collide in a flat local frame,
  then apply the bed slope to the whole group. Compute the pusher's kinematic target in that
  local frame and convert it with the group's full transform (`position + quaternion *
  localTarget`), not the quaternion alone.
- **Game code talks through an event bus**, not renderer internals:
  `coin:dropped`, `coin:won`, `coin:lost`, `payout:cascade`, `bonus:won`, `effect:started`,
  `effect:ended`, `mode:started`, `mode:progress`, `mode:won`, `mode:lost`.
- **Fixed-step render sync**: copy body transforms to instance matrices once per rendered
  frame; optionally interpolate between the last two physics states on high-refresh displays.

### Render budget

- Coins: one `InstancedMesh` with capacity 332 (320 normal + 12 giant), cylinder with 24–32
  radial segments (~150 tris), no per-coin `Object3D`. Tint bonus coins with `setColorAt` (reset
  the instance colour on respawn and set
  `instanceColor.needsUpdate`). `MeshStandardMaterial` has no per-instance emissive, so use the
  tint plus a small additive halo/glyph sprite (cap 6), not an emissive flag that cannot exist.
- Draw calls < 25; shadow map 1024 with a tight ortho frustum; DPR capped at 2 (1.5 on mobile).
- Environment map via `RoomEnvironment` + `PMREMGenerator`; ACES tone mapping, sRGB output.
- No post-processing in v1. If you want a glow, use a custom shader or a second additive
  instance layer; `MeshStandardMaterial` has no Fresnel rim term, so "emissive rim" isn't a
  one-line material flag.
- Coin `InstancedMesh`: `frustumCulled = false` (or recompute the bounding sphere after moves);
  reset the interpolation previous transform on respawn.
- Mode markers: one tower base ring, one crown sprite, one target beacon sprite and a DOM edge
  arrow. That is at most four draw units and no post-processing; hide all markers outside their
  mode.
- Giant coins stay in the same coin `InstancedMesh` with an instance scale of 2; their physics
  body uses a separate 2× collider. No second geometry or draw call is needed.

---

## 7. Milestones

Rough effort for one focused developer, coding only. Each milestone has an exit test — do not
move on without it. Add 30–50% for tuning and playtesting; the M4 playtester recruitment starts
in M3.

### M0 — Skeleton · ~0.5 day

- Vite + TypeScript strict, Three, Rapier `await RAPIER.init()`; lazy-load Three/Rapier behind
  the boot overlay so the shell paints first.
- Renderer, resize, aspect-aware camera, DPR cap (2 desktop / 1.5 touch), fixed loop, ACES/sRGB.
- Blank table, camera at the final angle, lights, FPS/step-ms readout.
- Vitest configured; `machineConfig` carries every §5 value.

**Exit:** the shell paints before Three/Rapier load; blank scene runs at 60 fps; `sim.step()`
runs at a fixed rate; config module compiles.

### M1 — Static machine + one coin · ~1 day

- Machine colliders and visuals generated from config; wireframe debug toggle.
- Drop a single coin; it lands and rests on the bed.
- Camera framing locked; tray, gutters and dividers built from the clear widths.
- Tray front wall/box and divider walls below the lip are part of the first build.

**Exit:** 20 scripted drops at the max aim range *plus* 20 edge drops (x near ±0.405, coin edge
at the wall), 10 drops with horizontal velocity, and 10 drops timed against the pusher all land
or are rejected cleanly; none tunnel through the 3 mm lip or 30 mm walls; visual and collider
alignment looks exact. A 2–3 layer prefill is stable for 60 s.

### M2 — Pusher and the pile · ~1.5 days

- Kinematic pusher with the cosine profile, sloped top and sealed back.
- Coin pool with velocity/force reset on respawn and reject/refund when full.
- Instanced rendering, seeded multi-layer pre-fill of 220 + 1–2 s settle.
- Sleep/wake behaviour verified.

**Exit:** 5 simulated minutes of pushing with 220–320 coins: no escapes, no NaN, no permanent
jitter, no coin permanently stuck on the pusher top (>0.75 s without recovery); the top-carry
case is allowed. Step time ≤ 4 ms in-browser on a mid-range laptop at 320 coins (headless step
time is reported separately).

### M3 — Payout loop · ~1.5 days

- Tray/gutter classification (sensor inside the dividers), win/loss events, credits, HUD,
  session counters.
- Out-of-credits INSERT COIN flow; separate "reset bed" from "refill credits".
- Reset/refill.
- Profile save v1: credits, session/lifetime stats, mute and prefs; debounced writes,
  `pagehide` flush, corrupt/newer-version fallback. See §4.

**Exit:** 100 consecutive drops produce zero double counts; a full pool rejects and refunds; a
gutter coin near a divider is never scored as won; payback ratio is measured from the HUD/debug
panel; reset re-runs the setup and returns to the stocked, compacted bed; the INSERT COIN flow
lets a playtester continue after zero; a reload restores credits/stats/settings and a corrupt
save boots fresh without a console error.

### M4 — Feel · ~1.5–2 days

- Aim controller (prototype/debug): pointer ray-casts onto the bed plane so the ghost follows
  the cursor over the machine; the full aim range is reachable at the bed edges without leaving
  the window. Landing ring, drop cooldown; keys ignored while a debug input is focused. M6
  replaces the default drop with the two-slot feeder; keep this as the alternate mode.
- Synthesised audio: coin clinks scaled by `ContactForceEvent` magnitude, pusher motor hum,
  payout chime, cascade arpeggio; cap to ~6 clinks per 100 ms; unlock the audio context on the
  first gesture.
- Payout VFX, cascade counter, camera micro-shake (respect reduced-motion).
- Idle attract mode (camera/lights only; no scripted drops yet), mute, local-storage prefs,
  touch controls, portrait and landscape layouts.

**Exit:** three external playtesters (recruited in M3) complete a 5-minute session with no
instructions, never get stranded at zero credits, and ask for "one more go".

### M5 — Tuning and hardening · mobile pass implemented

- Run the baseline soak (bonus coins off), tune the config table, fix stability and perf issues.
- Deploy the static build.

Static hosting is wired up: `.github/workflows/deploy-pages.yml` runs `npm ci`, `npm test` and
`npm run build`, then deploys `dist/` with the official Pages actions on pushes to `main`
(repository Settings → Pages → Source must be **GitHub Actions**). `base: './'` keeps the project
site working under `/<repo>/`.

**Exit:** baseline payback 55–75% in steady state (after 50 warm-up drops, rolling 100-drop
window; bonuses disabled); 60 fps desktop / 30+ fps on a mid-range phone; manual checklist (§9)
passes; playable URL.

Current baseline 600-drop soak (two-slot feeder, no bonus coins): **466 drops, 252 won /
83 lost, bed 320** (pool full), measured payback **58%** — inside the 55–75% target. The setup,
front top-up, rear guard, 3 mm lip, 60 mm tray mouth, 100 mm outer walls and two-slot feeder are
in. Mobile/playtest polish is implemented: tap-to-drop on touch (drag never drops), a stacked
portrait HUD with safe-area padding, top icon controls and no bottom action row, a side DROP
column in short landscape, HUD-aware camera framing with a flatter phone pitch, and per-device
quality profiles with one-way adaptive degradation
(DPR, then shadows, after 3 s below 45 fps). Remaining: external playtest on real devices and
deploying the static build.

### M6 — Reference feeder and pusher-top carry · implemented

- Two fixed feeder slots at `x = ±0.12`, `z = -0.15`; seeded RNG/alternating selection plus
  ±0.01 m jitter. The landing indicator highlights the selected slot; the player times the
  release. Keep the aimed drop as a debug/alternate control.
- **Feeder visual**: a brass upper slide with two open chutes and slot bezels above the drop
  zone. The selected slot ring lights cyan and the ghost/ring repeats it. The feeder is
  visual-only (no colliders); the coin spawns at the shared `z = -0.15` drop height.
- Treat the pusher top as a real surface: coins can land, ride a cycle, be pushed off by the
  next coin or the rear guard. The rear guard, top ramp and 0.75 s recovery are safety nets,
  not a no-top policy.
- Soak: random slot and top-carry accounting; payback 55–75%, bed 150–320, no permanent
  top-stuck coin.

**Exit:** a playtester reads the two slots, times the release, and can explain why a coin rode
the pusher; the soak remains green with the random feeder.

### M7 — Persistence and bonus coins · complete (playtest pending)

Profile save (v1) ships here: wallet, session/lifetime counters, mute/settings and bonus
progress are restored before the simulation is built, with debounced writes, flush on
`pagehide`/`visibilitychange`, legacy `coinpusher.muted` migration, a `.bad` copy for corrupt
JSON, clamping for hostile values and a one-time notice for newer versions. RESET keeps the
wallet; CLEAR SAVE (`Shift`+`R`) wipes profile and persistence.

The bonus core is in: all seven kinds with a seeded weighted roll, pity and 6-coin bed cap;
per-coin values; `creditsWon`/`creditsSpent`; phase-based pusher with overdrive; banked triple
drops; physical split clusters; capped quake impulses; gutter gate colliders for the shield;
separate giant bodies (2× size, 8× mass, 2 credits, 6 drops/8 s); per-instance tints, floating
glyph sprites, HUD banner/effect tray and a distinct stinger per kind. The operator setup also
stocks **three non-split effect coins** on top of the bed before the first drop (restocked on
RESET), so the table opens with the bonus layer visible. The 600-drop bonus soak completes with
**368 won / 110 lost**, 374 credits won / 594 spent and **66.2% credit payback**; bonus wins were
overdrive ×3, multiplier, quake ×2, giant, shield and triple.

Save v2 is also in: the live bed (kind/value/size, machine-local transform, velocities) plus the
pusher phase and sim time restore before the first playable step with a 0.5 s scoring-off settle.
Invalid coins are dropped, an oversized snapshot falls back to profile-only, and timed effects
end on reload while pity/banked triples persist. Snapshots are written every 5 s and on
hide/page-hide; a 157-coin bed is ~12 KB.

The help/settings panel is in: `config/bonusMeta.ts` is the single source for each bonus label,
glyph, colour and rule, consumed by both the coin renderer and the legend, so the two cannot
drift. `H` or the `?` button opens the panel; it blocks game input while open and closes on
`Esc`/`H`, CLOSE or a backdrop tap. Settings cover the optional pusher-phase bar, the bed-resume
toggle, sound and CLEAR SAVE. The phase bar draws the safe drop window from
`isDropSafe`/`fallTravel` and the live face position, and is off by default because it removes
some of the timing read.

The VFX pass is in: shield wins raise glowing panels over both gutter mouths (matching the
collider height), overdrive heats the pusher chrome, and bonus wins plus split events fire
colour-matched spark bursts. The EV pass ran the soak twice: bonuses on give 66.2% payback over
600 drops; bonuses off stop at 391 drops (pool full) with 44.6%, so the bonus layer is the
intended lever for the 55–75% target. No weight change was needed.

M7 implementation is complete; only the playtest exit criteria remain.

- Save v2 (implemented): `serializeState()` / `deserializeState()` for live coins (kind, value,
  size, local transform, velocities), pusher phase and sim time; 0.5 s scoring-off settle on load;
  validation and wallet-preserving fallback. Timed effects are cleared on load.
- Bonus model: seven kinds; seeded weighted roll with pity and a 6-coin bed cap; banked triple
  drops; per-coin value; `creditsWon`/`creditsSpent`; phase-based pusher rate; quake impulse;
  shield gates; giant collider variant with 2× size, 8× mass, 2-credit value and a 6-drop/8 s
  window.
- Presentation: per-instance tint + floating glyph sprites; HUD banner and effect tray with
  countdowns; seven stingers; split/quake/shield/giant VFX; reduced-motion variants; help panel
  with the shared bonus legend and optional phase bar (implemented).
- Soak run twice (baseline and bonus-enabled) and tuned as one EV budget: 44.6% vs 66.2%, so the
  bonus layer supplies the target payback; no weight change needed.

**Exit:** reload restores credits/stats/settings and (with snapshots on) the pile within one
coin's tolerance, with no double credit; corrupt, newer-version, quota-blocked and
storage-disabled saves boot cleanly; each bonus type fires exactly once per coin; split falls
back to credits when the pool is short; triple drop rejects/refunds with fewer than 3 slots;
overdrive never leaves the pusher bounds; quakes never eject a coin; the shield produces zero
lost coins while active; giant drops reject/refund, never resize a live coin and never come to
rest on the pusher top; giant coins restore at the right size and value; the 600-drop
bonus-enabled soak is green on hard invariants and 55–75% credit payback; three playtesters can
name each bonus without the legend and describe the effects as "special, not random chaos".

### M8 — Game modes · ~2–2.5 days

- Core implemented: `sim/modes.ts` plus Classic, Tower and Target Coin; the mode picker lives in
  the help panel, a bottom card shows objective/budget, and the win/lose banner offers PLAY
  AGAIN/CLASSIC. Mode selection rebuilds the bed and starts a fresh round without touching the
  wallet; selected mode and Tower/Target win records are saved, and CLEAR SAVE returns to Classic.
- Tower (implemented): 10/9/8 stack on a marked base, held fixed until a moving coin reaches it,
  then released into physics; 30 paid drops, 100-credit jackpot, height/tilt topple test.
- Target (implemented): auto-pick after 5 s or click/tap a live normal coin, 20 paid drops,
  50-credit reward, one rescue at 10 drops, gutter loss, bonus/giant coins excluded.
- Still to come: target beacon and screen-edge arrow, Tower crown marker, mode-specific soaks,
  persisted mid-round state and reward idempotence across reload.
- UI/VFX: mode card and picker, objective/budget line, tower base ring and crown marker, target
  beacon and screen-edge arrow, win/lose banner with PLAY AGAIN/CLASSIC; portrait and reduced
  motion included.
- Save v2 mode block and profile selected mode/records; rewards idempotent across restore;
  CLEAR SAVE returns to Classic.
- Tests and soak: tower idle stability and a scripted topple; target pick, win, gutter loss and
  rescue; mode switch/reset/save; Classic, Tower and Target soak passes.

**Exit:** a 10-coin tower survives 10 s idle and a scripted pile push topples it, with the
jackpot paid once; a target can be picked on desktop and touch, only that coin wins, a gutter
loss fails, and rescue unsticks a buried target; 300-drop Tower and Target soaks stay green on
hard invariants with no double rewards; mode switch/reset/reload cannot duplicate the jackpot;
Classic payback is unchanged; three playtesters explain each mode and ask to replay it.

---

## 8. Physics tuning cheat sheet

| Symptom | Likely cause | Knob |
|---|---|---|
| Pile jitters forever | too few solver iterations, soft flat-face manifolds | iterations → 8–12, add friction iterations, `roundCylinder`/convex hull, allow sleeping |
| Pile "explodes" on drop | spawn interpenetration | clear the spawn volume, spawn higher, reject blocked drops |
| Coins creep off with no push | slope exceeds friction angle | slope 1.0–2.0°, friction 0.3+ |
| Coin tunnels through the front | thin edge, high speed | CCD, tray floor extended under the bed, lower drop height |
| Coins stall at the lip | lip too tall for the coin thickness | 3 mm default; 0–6 mm lip as a knob |
| Coins ride the pusher top | Low | Intended top-carry; rear guard + top ramp + 0.75 s recovery; do not flag every top coin as stuck |
| Two-slot feeder feels unfair | Medium | Seeded slot + jitter, slot indicator, soak/payback tuning |
| Initial push pays out the whole front row | loose prefill was never run | setup pass: one cycle, clear fallen coins, reset clock |
| Pusher launches coins | kinematic teleport | only `setNextKinematicTranslation`, once per step |
| Coins launch on respawn | pooled body keeps velocity/forces | reset `linvel`/`angvel`/forces/torques |
| Coins ride up the pusher face | sharp collider edge | chamfer the collider, slope the top |
| Frame drops with 300 coins | CCD cost, collider count | one collider per coin, CCD only on fresh drops, cap 320 |
| Bonus coins wreck the economy | unbudgeted bonus EV stacked on base payback | tune weights/values against a bonus-enabled soak; keep creditsWon / creditsSpent in 55–75% |
| Split or triple drop explodes the pile | interpenetrating spawns or pool exhaustion | require free slots, 2×2 spacing ≥ 2 mm, stagger triple drop 3 steps, reject/refund when short |
| Pusher jumps when overdrive starts | face recomputed from absolute time | integrate a continuous phase; clamp rate; never teleport the kinematic body |
| Earthquake ejects coins | uncapped impulse | cap impulse and lift; run the soak with quakes enabled |
| Shield gates trap or pinch coins | gate too tall or too close to the divider | 20 mm gate at the gutter mouth; disable on expiry; soak with the shield active |
| Giant coin jams under the fixed roof | 36 mm thickness does not fit the 1 mm roof gap | separate giant collider, safe spawn, reject/relocate top drops, never resize a live coin |
| Giant stack destabilises the pile | 8× mass and bigger footprints | cap 8 live, same density/friction, CCD, giant-enabled soak |
| Giant window never ends | unsafe drops spend the timer | only accepted drops decrement, plus the 8 s wall-clock cap |
| Save reload duplicates or loses credits | non-atomic writes or stale snapshot | one key, versioned debounce, flush on pagehide, idempotent apply, validate/clamp on load |
| Tower falls before the first drop | tall stack + solver jitter | 9/8 fallback, 0.5 mm gaps, 0.6 s settle, 10 s idle test |
| Tower never topples | pile cannot reach the base, or stack too stable | move the base closer to the pile, reduce clear radius, tune height fraction |
| Tower "wins" by sliding upright | wrong topple metric | use stack height/tilt, not base displacement alone |
| Target unreachable under pusher/wall | loose pick validation | auto-pick only visible top/front coins, one-shot rescue, budget |
| Mode HUD covers the tray | layout | mode card opposite the effect tray, portrait pill, clamp to safe area |
| Payback too low | too much gutter, too much travel | widen tray, shorten stroke, adjust lip |
| Payback too high | pile pushes too easily | narrow tray / widen gutters (same knob), raise lip, shorten tray mouth |

The two numbers that drive the *edge feel* are **slope** and **lip height**; payback is driven
by tray/dividers, stroke, friction and coin thickness. Tune the edge pair first, then the
payback pair. Keep **credit payback** (`creditsWon / creditsSpent`, bonus EV included) separate
from **payout latency** (how long a coin takes to reach the lip): the former is an economy knob,
the latter is a feel knob.

---

## 9. Validation and testing

### Unit tests (Vitest)

- Pusher profile: stays within `[-0.30, 0.00]`, monotonic forward phase, correct period;
  the kinematic target uses the full tilted-group transform.
- Setup: `Simulation({ prefill: true })` starts at 0 won/lost/dropped, starting credits, a bed
  smaller than the prefill, a retracted pusher, and no setup payout.
- Loop: a sustained slow frame keeps `alpha < 1` and drops the backlog instead of accumulating it.
- Scoring: tray vs gutter classification, no double count, safe despawn; a gutter coin near a
  divider is never won; a won coin is despawned after 1.5 s and cannot be counted twice.
- Pool: reuse resets transforms, velocity, angular velocity and forces; capacity never exceeded;
  a full pool rejects and refunds; the interpolation previous transform is reset.
- Bonus model: seeded weighted rolls and pity; bed cap; each kind triggers exactly once; ×5
  pays 5 credits but counts one won coin; split creates four coins with clearance or pays the
  credit fallback; triple drop consumes one paid drop and spawns three, rejects/refunds with
  fewer than 3 free slots; overdrive phase stays in bounds and returns to nominal; quake keeps
  the shell invariant; shield blocks gutter losses and expires; giant uses a 2× body and value,
  rejects unsafe drops without spending the window, and never resizes a live coin.
- Giant coins: the 2× collider has 8× mass and pays 2 credits; the window ends after 6 accepted
  drops or 8 s; a giant on the pusher top is relocated/rejected; no normal coin grows or shrinks.
- Save: profile round-trip; corrupt JSON, newer version, quota/blocked storage and oversized
  payload fall back without blocking boot; credits/counters clamp; setup is never saved; RESET
  and CLEAR SAVE differ; bed snapshot restores kind/value/size/local transform/velocity/phase and
  settles, and an invalid snapshot keeps the wallet; giant coins restore at their 2× collider and
  value while the timed giant window ends.
- Modes: tower setup has no overlap and survives 10 s idle; the 9/8 fallback triggers; topple
  fires once at the height/tilt threshold and not for a sliding upright stack; Target picks a
  valid normal coin, only that index wins, gutter/below-bed fails, budget counts paid drops and
  rescue runs once; mode switch clears tags; mode rewards are idempotent across save/restore.
- Mode save: snapshot round-trip restores kind/phase/budget/target/tower; a saved won/lost phase
  does not pay again; snapshot-free reload starts a fresh round of the selected mode.
- Config: no negative dimensions; `lip.height` may be 0; clear tray + 2 × clear gutters +
  2 × dividers equal bed width; the tray sensor is inside the dividers; `aimRange + coin.radius
  ≤ tray.halfWidth`; bonus weights sum to 1; split spacing exceeds a coin diameter; save
  version is an integer and the size cap is positive; the default mode is valid, tower coins
  ≥ minCoins, clearRadius > coin radius, and mode budgets are positive; `pool.giant` ≥
  `bonus.giant.maxLive` and the giant scale is exactly 2.
- RNG: the same seed produces the same prefill and drop sequence.
- Stuck coin: a coin stationary on the pusher top for >0.75 s is recovered.

### Headless soak test (the important one)

Run `Simulation` in Node with a seeded PRNG, no Three.js:

- 600 drops at 0.4 s intervals with random aim from a seeded PRNG, the same seeded multi-layer
  pre-fill every run, measuring after 50 warm-up drops. The setup pass runs first. Run the
  Classic baseline (bonus coins off), the bonus-enabled pass, and one 300-drop pass each for
  Tower and Target Coin, re-arming the mode after each win/loss budget so multiple rounds are
  exercised; all must be green.
- Hard invariants (CI failure): every body finite; no **live** coin outside the machine shell
  (bed + tray + gutters) by > 0.05 m; no coin below −1.0; no coin permanently stuck on the
  pusher top (>0.75 s without recovery); no double counts; no split/triple-drop interpenetration;
  no coin escapes during a quake; no tower starts in a toppled/unstable state; no mode reward is
  paid twice; no giant coin rests on the pusher top or under the fixed roof; no live coin changes
  size. Top carry is allowed.
- Reported KPIs (non-fatal): bed count 150–320; credit payback (sum of `wonCredits` / sum of
  `creditsSpent`) 0.40–0.90, targeting 0.55–0.75; effect counts by kind; bonus win rate; mode
  outcomes, tower topple rate, target win rate and drops-to-win, giant coins placed/won; p50/p95
  step time. The current baseline two-slot feeder run reports bed 320 (pool full), payback
  ≈ 0.58, top carry > 0 and no hard-invariant violations.
- Report: credit payback %, bed coin count over time, p50/p95 step time, effect counts, mode
  outcomes and drops-to-win, CSV of `mode,outcome,drops_used,won,lost,bed_count,credits_won`.

The default `npm test` excludes `soak.test.ts`; run it via `npm run soak`, which uses
`vitest.soak.config.ts`. Treat a hard-invariant regression as a build failure. A config change
that only moves a KPI should update the accepted snapshot, not fail the build.

### Manual checklist

- [ ] On load the machine shows a set-up bed, 0 won / 0 lost and 100 credits; the first push
      does not trigger the initial mass payout.
- [ ] Aim is smooth; ghost coin and landing ring are readable, red when the pusher is under the
      drop point and cyan when the release is clear.
- [ ] A late drop lands on the pusher top and is scraped off by the fixed top without sticking.
- [ ] A payout reads instantly: chime + counter + coin visibly falls into the tray.
- [ ] Gutters are legible; lost coins never feel arbitrary.
- [ ] No coin is stuck or unreachable for 30 s in a 10-minute run.
- [ ] Zero credits is recoverable: INSERT COIN works and the session continues.
- [ ] Audio unlocks on the first gesture; mute survives a reload.
- [ ] Game keys are ignored while a debug input is focused.
- [ ] Portrait and landscape both frame the whole machine and never cover the tray.
- [ ] Reduced-motion disables camera shake and attract motion.
- [ ] A keyboard-only run can aim, drop and mute.
- [ ] Mute works; audio recovers after a tab switch.
- [ ] Tab-hidden pause resumes without a physics explosion.
- [ ] Reset/refill mid-session is clean.
- [ ] Reload restores credits/stats/mute; with snapshots on, the pile returns within one coin
      and settles without a payout.
- [ ] A corrupt or newer-version save boots a fresh machine without blocking and keeps the
      wallet when only the bed is invalid.
- [ ] Each bonus coin can be identified without colour (glyph/HUD/stinger); the effect tray
      names and counts down active effects.
- [ ] Split and triple drop never overlap coins; a short pool rejects/refunds instead of
      spawning on top of a coin.
- [ ] Overdrive stays continuous; shield loses zero coins; quake never ejects a coin; reduced
      motion skips shake/flash.
- [ ] Giant coins visibly and physically double in size, pay 2 credits, and expire after the
      window; the resting pile is never resized; unsafe giant drops refund without spending the
      window; no giant rests on the pusher top.
- [ ] The mode card selects Classic, Tower and Target Coin; switching keeps the wallet and
      starts a fresh round without a modal.
- [ ] Tower mode shows a stable, readable 10-coin stack; a normal pile push topples it; the
      jackpot pays once; the stack does not fall during 10 s of idle.
- [ ] Target mode lets mouse/touch pick a visible coin; only that coin wins; a gutter loss fails;
      the budget ends the round; the one-shot rescue unsticks a pinned target.
- [ ] Win/lose banners offer PLAY AGAIN and CLASSIC; the HUD never covers the tray; portrait and
      landscape both work.
- [ ] Reload mid-round restores the mode/tower/target when snapshots are on, or starts a fresh
      selected-mode round when they are off; the reward never pays twice.
- [ ] CLEAR SAVE wipes the profile and returns to Classic; RESET keeps the wallet.
- [ ] No console errors; the WASM loads without blocking first paint.
- [ ] A 5-minute session is fun.

### Performance targets

| Metric | Target |
|---|---|
| Frame rate | 60 fps desktop, 30+ mobile |
| Physics step @ 320 normal + 8 giant coins | ≤ 4 ms desktop, ≤ 9 ms mobile |
| Draw calls | < 25 |
| First paint (shell + HUD) | < 1 s on broadband |
| Sim ready / first interactive | < 1.5 s on broadband |
| Initial shell, gzip | < 100 KB |
| Sim chunk, gzip incl. WASM | < 2 MB |
| JS heap | < 250 MB |

Measure `step` in the browser; the Node soak step time is a separate diagnostic.

---

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Physics instability is the core risk | High | M1–M2 early, soak test from day one, thick colliders, tuning panel |
| The "feel" never lands | High | Fast playable path, 3 external playtesters by M4, tune slope/lip first |
| Tuning takes longer than the code | High | Timebox M5, instrument payback from M3, set KPIs early |
| WASM/bundler friction | Low–Medium | Use `-compat` (inlined WASM, no COOP/COEP headers), verify in M0; check Vitest and bundle size |
| Mobile thermals/perf | Medium | Body cap, sleeping, DPR cap, no post-processing, real-device test in M4 |
| Scope creep (prizes, machines, economy) | Medium | Non-goals list; park everything in §12 |
| Cylinder contact quality | High | Flat cylinder stacks can jitter; test a 2–3 layer prefill in M1–M2; fall back to `roundCylinder` or a 16-sided chamfered convex hull |
| Prefill collapse / free startup payouts | Medium | Jittered multi-layer prefill + 1–2 s settle with payouts disabled |
| Out-of-credits playtest flow | Medium | INSERT COIN button (play-money) always available; separate reset from refill |
| Mobile portrait framing | Medium | Responsive camera + portrait HUD; test in M1/M4 |
| CI flakiness / determinism | Medium | Seeded PRNG; hard invariants vs KPI snapshots; wide guardrails |
| Bundle size / load time | Medium | Lazy-load sim/WASM behind first paint; measure gzip |
| Playtest recruitment | Medium | Schedule three testers in M3, not M4 |
| Bonus economy inflates payback | Medium | Budget bonus EV into the 55–75% target; bonus-enabled soak; weights as one table |
| Bonus physics (split/quake/overdrive) destabilises the pile | High | Free-slot guards, spawn spacing, capped impulses, continuous pusher phase, bonus-enabled soak |
| Save corruption / quota / private mode | Medium | Versioned schema, validation, try/catch, 64 KB cap, profile-only fallback, no boot dependency |
| Save scumming / edited local save | Low | Play-money only; clamp on load; no anti-cheat or server authority in the prototype |
| Colour-only bonus readability | Medium | Glyph sprite + stinger + text banner/tray; colour-blind check in M7 |
| Multi-tab save conflicts | Low | Last-write-wins; optional storage warning; no merge logic |
| Tower stability during setup | High | 9/8 fallback, 0.6 s settle, 10 s idle test; abort to Classic if 8 coins fail |
| Tower false win when sliding upright | Medium | Use stack height/tilt, not base displacement alone; scripted slide test |
| Target unreachable or pinned | Medium | Validate visible top/front picks, one-shot rescue, budget end |
| Mode rewards distort payback | Medium | Include rewards in `creditsWon`, keep Classic baseline 55–75%, tune in M8 |
| Mode/save state mismatch | Medium | Mode block in v2 snapshot, phase committed before reward, idempotent restore |
| HUD or click conflict in modes | Medium | Mode card opposite effect tray, explicit pick phase, touch/keyboard test |
| Giant coin jams the roof/edge | High | Separate 2× collider, safe spawn, reject/relocate top drops, no live resize, shell invariant |
| Giant mass destabilises the stack | Medium | Cap 8 live, same density/friction, CCD, giant-enabled soak |
| Giant pool exhausted | Low | Reject/refund and keep the window; never fall back to a normal coin mid-window |
| Audio unlock / synth quality | Low | Resume AudioContext on first gesture; use a voice pool |
| Accessibility | Low | Reduced motion, mute, keyboard-only, contrast |

---

## 11. Kickoff

```powershell
# Choose "Ignore files and continue" when Vite asks about the non-empty directory
npm create vite@latest . -- --template vanilla-ts
npm install three @dimforge/rapier3d-compat
npm install -D vitest tsx lil-gui @types/three @types/node
# lil-gui is dev-only: lazy-import it in DebugPanel; move it to dependencies only if the panel ships.
```

First 60 minutes, in order:

0. `npm run typecheck && npm test` after each step; verify the Rapier WASM loads in Vitest (add
   `server.deps.inline`/`optimizeDeps.exclude` if needed).
1. `machineConfig.ts` with the values in §5.
2. `Simulation` with gravity, a floor cuboid, and one coin dropping from 0.32 m.
3. Fixed loop + debug readout; confirm the coin rests instead of jittering.
4. Wireframe toggle; build the bed, walls and pusher colliders from config.
5. Commit that as the skeleton — everything after this is geometry, tuning and polish.

`three` ships its own types in recent versions; if `tsc` disagrees, keep `@types/three`. Commit
the lockfile and pin versions from day one; don't chase latest mid-prototype.

### Open questions (recommendations in brackets)

1. Prize ledge — the real seaside hook? [Park for v2; get the coin loop right first]
2. Play-money only, or a ticket economy? [Play-money only for the prototype]
3. Desktop-first or mobile-first? [Desktop-first, mobile controls proven by M4]
4. Art direction: realistic seaside arcade or stylised toy? [Stylised toy — the oversized coins
   already push you there]
5. Out-of-credits flow? [INSERT COIN button, always available; prototype only]
6. Feeder randomness: alternate slots or seeded random? [Seeded random with ±0.01 m jitter;
   expose the slot ratio as config]
7. Pusher-top carry: allow a coin to ride a full cycle, or add a top sweep? [Allow the carry;
   rear guard + 0.75 s recovery; no forced sweep]
8. Aim mode: ship the aimed drop or keep it debug-only? [Debug only; the two-slot feeder is the
   M6 default]
9. Credits persist across reloads? [Yes — local-only, versioned `coinpusher.save`; wallet,
   stats and prefs first, bed snapshot behind a flag]
10. Portrait or landscape on phones? [Both; responsive camera + portrait HUD]
11. Coin visual: toy puck or thin coin? [Toy puck with a beveled rim; collider stays thick]
12. Bonus frequency: random drops or an earned meter? [Seeded 8% chance plus a pity timer; no
    meter in v1]
13. Persist the whole bed or just the wallet? [Wallet/stats/prefs are mandatory; bed snapshot
    ships behind a flag once the restore settle is proven stable]
14. Negative or hazard coins? [Positive-only in v1; park hazards in §12]
15. Which modes ship? [Classic + Tower + Target Coin; park the rest in §12]
16. Tower win condition? [Stack height ≤ 50% or half the coins tilt past 50°; show height %]
17. Target selection? [Player picks a visible coin in the first 5 s; seeded auto-pick otherwise]
18. Mode rewards fixed or skill-scaled? [Fixed 100/50 credits in v1; test unused-drop bonuses
    after the modes feel right]
19. Giant window: six drops or eight seconds? [Both, whichever comes first; only accepted drops
    count]
20. Should giant coins pay double? [Yes; keep the 2× value and tune the weight against the
    55–75% bonus-enabled payback]

---

## 12. Stretch goals (post-prototype)

- **Prize ledge**: physical prizes on a shelf that get pushed off into the tray — the biggest
  single upgrade to the seaside fantasy.
- **Multiple machines** with different geometry, payout profiles and prize sets.
- **Ticket/points economy**, cloud saves, daily bonus, cosmetic machine skins.
- **More bonus coins**: coin rain, magnet, gravity flip, pusher freeze, denomination upgrade.
- **More modifier coins**: magnet (pull coins toward the tray), sticky bed (raise friction),
  bouncy coins (raise restitution), slow-motion and double-drop. Reuse the giant window/timer
  plumbing rather than adding a new effect system per coin.
- **More game modes**: Skyscraper (a taller tower with no prefill), Target Relay (three marked
  coins), Sharpshooter (hit the marked coin directly with a dropped coin), Bank Shot, and a
  daily seeded challenge with its own leaderboard.
- **Good next modes after M8**: Payout Race (reach a credit target within a paid-drop budget),
  Survival (keep coins out of the gutters for 60 s), King of the Hill (keep a marked crown coin
  on a small pedestal while the pusher runs) and Time Attack (maximise payout in 60 s, timer
  pausing with the tab). Payout Race and Sharpshooter are the cheapest since they reuse the
  counters and Target selection.
- **Coin denominations** (2p / 10p / 50p) with different sizes and values.
- **Cascade celebration**, jackpot lights, scripted-drop attract demo (the M4 idle attract is
  camera/lights only, with no economics).
- **Cursed/hazard coins**: an optional harder mode with negative effects and a risk/reward
  gamble; keep them out of the default machine.
- **Replays**: input recording plus snapshot interpolation, or server-authoritative sim.
- **Leaderboards and achievements**; haptics on mobile.
- If ever monetised: keep it skill/arcade with play-money or tickets, and avoid real-money
  wagering framing entirely.
