# Coin Pusher

A seaside-style coin pusher for the browser. Three.js renders it, Rapier simulates it.

Design and roadmap: [PLAN.md](./PLAN.md) — M1/M2 are implemented: the full machine, kinematic
pusher, coin pool and payout loop. M3/M4 add the feel pass and polish; M3 also lands the local
profile save, and M7 adds bed resume, the coloured bonus-coin set and the help panel.

## Requirements

- Node.js 20+
- A WebGL2-capable browser

## Commands

```powershell
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production bundle in dist/
npm run preview    # serve the production build
npm test           # unit tests
npm run soak       # headless 600-drop soak + soak-report.csv
npm run typecheck
```

## Deploying to GitHub Pages

`.github/workflows/deploy-pages.yml` installs, tests, builds and deploys `dist/` on every push
to `main` (and on manual `workflow_dispatch`). One-time setup in the repository:

1. Push the repo to GitHub with `main` as the default branch.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.

`vite.config.ts` uses `base: './'`, so the site works under
`https://<user>.github.io/<repo>/` without hardcoding the repository name.

## What works (M1/M2)

- Full machine from `machineConfig`: bed, glass side walls, back wall, flush front edge, tray,
  gutters, dividers, brass frame and plinth.
- Machine setup pass: the prefill is compacted by one full pusher cycle before play. Coins that
  fall into the tray/gutters/pusher top during setup are cleared without credit, then the cleared
  coins top up the empty front gap in up to three resting layers. The clock and credits reset;
  the player starts at 0 won/lost with the pusher retracted and a stocked-looking bed.
- Kinematic pusher with a beveled convex hull, open top carry, fixed rear guard, 6.0 s cycle and
  sealed rear. Coins can land on the pusher top and ride a cycle; later coins or the rear guard
  push them off. The top ramp and 0.75 s recovery are safety nets, not a no-top rule.
- 320-body coin pool with a 180-coin, three-layer prefill that is compacted and front-topped-up
  during setup, plus 12 reserved giant bodies; round-cylinder colliders; CCD on drop;
  velocity/force reset and reject/refund when full.
- Bonus coins (M7): seven kinds with a seeded 8% roll, a 30-drop pity timer and a 6-coin bed cap.
  The operator setup stocks **three non-split effect coins** on top of the bed before the first
  drop (restocked on RESET), so play opens with the bonus layer visible.
  Split settles into a 2×2 cluster, multiplier pays 5, triple banks three 3-coin releases,
  overdrive speeds the phase-based pusher ×2.4 for 8 s, earthquake applies one capped radial
  impulse, gutter shield raises physical gates for 10 s, and giant coins make the next six
  placements 2×/8× mass/2 credits for 8 s. Each kind has a tint, a floating glyph, a bubble in
  the effect tray and its own stinger; the HUD banner names the win. The shield raises visible
  glowing gates, overdrive heats the pusher chrome, and bonus wins/splits fire a colour-matched
  spark burst.
- Drop with timing. The M6 two-slot feeder is the default: two fixed slots at `x = ±0.12`,
  selected by the seeded RNG with jitter, and a visual-only brass upper slide with two open
  chutes. The selected slot bezel lights cyan and the ghost/ring repeats it. The aimed drop
  ray-cast remains as the debug/alternate mode (AIM button or `G`). The drop point is over the
  pusher's swept path; the player must release while the pusher is back. The ghost coin and
  landing ring turn red/dim while the pusher is under the slot, then cyan when safe.
- Credits, won/lost counters, INSERT COIN (`I`), RESET (`R`) and help (`H`); RESET re-runs the
  setup and rebuilds the bed while keeping the wallet and lifetime stats.
- Local profile save (v1): wallet, session/lifetime counters, mute, settings and bonus progress
  are validated and restored before the simulation boots. Writes are debounced 750 ms and
  flushed on page hide; corrupt JSON keeps a `coinpusher.save.bad` copy, newer versions keep the
  wallet and show a notice, and blocked/absent storage falls back to a session-only game.
  `Shift`+`R` clears the profile after a confirm.
- Save v2 bed snapshot: every live coin (kind, value, size, machine-local transform and
  velocities) plus the pusher phase/sim time is restored before the first playable step with a
  0.5 s scoring-off settle. Snapshots are written every 5 s and on hide/page-hide; invalid coins
  are dropped, an oversized snapshot falls back to profile-only, and timed effects end on load
  while pity and banked triples persist.
  DROP is disabled when the wallet cannot cover the next coin or the round is over.
- Game modes (M8 core): Classic plus Tower and Target Coin. The mode picker lives in the help
  panel, a bottom mode card shows the objective/budget, and a centred banner offers PLAY AGAIN
  and CLASSIC after a win/loss.
  - **Tower**: a 10-coin stack (9/8 fallback) on a marked base, held still until the pile reaches
    it; 30 paid drops to topple it for 100 credits. Win when the stack falls below half its start
    height or half its coins tilt past 50°.
  - **Target Coin**: click/tap a live normal coin or wait 5 s for the auto-pick; land that exact
    coin in the tray within 20 drops for 50 credits. A gutter loss fails; a buried target is
    re-picked once at 10 drops. Bonus and giant coins cannot be targets.
  The selected mode and Tower/Target win records are saved; CLEAR SAVE returns to Classic.
- Help & settings (`H` or the `?` button): the bonus legend is built from the same metadata as
  the coin tints and glyphs, so the panel cannot drift from the renderer. Settings offer the
  optional phase bar, bed resume, sound and CLEAR SAVE. The phase bar shows the pusher's current
  face position over the safe drop window; the panel blocks game input while open and closes on
  `Esc`/`H`, CLOSE or a backdrop tap. Toggles persist with the profile.
- Touch: tap the bed to release; a drag only aims in the AIM debug mode, so it never
  drops by accident. Short haptic tick on successful drops where the browser supports it.
- Responsive HUD: sound, insert-coin, aim and reset live as icon buttons in the top bar; the
  bottom action row keeps only DROP and is hidden entirely on touch/narrow screens, where a tap
  on the bed drops. Portrait phones get safe-area padding; short landscape gets a side DROP
  column so the tray stays clear. The camera fits the machine inside the space the HUD leaves
  free.
- Synthesised audio: drop clinks, payout chime, pusher motor hum; SOUND toggle (`M`), mute
  persists across reloads.
- Payout spark burst, cascade counter, session payback and camera micro-shake (reduced-motion
  respected).
- Tray/gutter scoring, a 60 mm tray mouth extending back under the bed edge, 3 mm front lip,
  100 mm outer tray walls, and the DOM HUD.
- Fixed 1/60 s simulation step with a capped accumulator, pause-safe on tab hide.
- Aspect-aware camera framing: the whole machine fills a landscape or portrait frame. Portrait
  phones use a flatter 50° pitch (`camera.portraitPitchDeg`) instead of a near-overhead view,
  blending back to the desktop three-quarter angle as the frame widens.
- Three.js and Rapier load behind the boot overlay, so the shell paints first.
- DPR capped at 2 desktop / 1.5 on touch, MSAA only on desktop, a 512² shadow map on touch;
  ACES tone mapping, sRGB, PCF shadows, environment reflections. If the frame rate stays below
  45 fps for 3 s, quality degrades one level at a time (DPR, then shadows).
- Headless Rapier tests: machine/pool construction, setup/no-payout, a dropped coin settling,
  and the pusher profile. The separate soak reports bed count, payback, and p50/p95 step time.

## Source layout

```text
src/
  app/     App (renderer, camera, input, loop), FixedLoop, input, quality
  audio/   AudioManager — synthesised SFX
  config/  machineConfig — geometry and tuning; bonusMeta — shared labels, glyphs, colours
  render/  Scene, MachineMeshes, CoinRenderer, AimOverlay, vfx/PayoutBurst
  save/    profile schema, validation and SaveStore (localStorage, debounce, migration)
  sim/     Simulation, machine, pusher, coinPool, bonus, timing, layout, rng, stats
  ui/      Hud
  test/    Vitest suites
```

## Next

M7 implementation is complete: profile save, save-v2 bed snapshot, the full bonus core, the
help/settings panel and the EV pass (66.2% payback with bonuses vs 44.6% baseline). M8 core is
in: Classic, Tower and Target Coin, the mode picker/card/banner, a marked Tower base, target
tinting/picking, and saved mode records. Remaining in M8: the target beacon/screen-edge arrow,
Tower crown marker, mode-specific soak runs, persisted mid-round state (a reload starts a fresh
mode round), and the playtest pass. The M7 playtest exit criteria also remain.
