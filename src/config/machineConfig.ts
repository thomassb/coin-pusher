/**
 * Single source of truth for machine geometry and simulation tuning.
 * Units are metres and seconds. Every value here is bound to the debug panel
 * once M5 tuning starts, so avoid magic numbers elsewhere.
 */
export const machineConfig = {
  gravity: -9.81,

  /** Flat local frame: the whole assembly is tilted by `slopeDeg` in M1. */
  bed: {
    width: 0.9,
    depth: 1.1,
    thickness: 0.05,
    slopeDeg: 2.0,
    friction: 0.3,
  },

  wall: {
    height: 0.2,
    thickness: 0.03,
  },

  /** Front lip that coins must ride over to reach the tray. 0 = flush. */
  lip: {
    height: 0.003,
    halfWidth: 0.285,
    depth: 0.02,
  },

  /** Paying tray plus the two losing corner gutters that flank it. */
  tray: {
    halfWidth: 0.285,
    depth: 0.3,
    // The floor reaches back under the bed edge so coins that tip over the
    // front row land in the paying tray instead of the seam behind it.
    mouthDepth: 0.06,
    // The outer tray walls take side pressure from a full gutter; 30 mm can be
    // pushed through by a stacked coin, so use a 100 mm outer wall.
    wallThickness: 0.1,
    floorY: -0.35,
  },

  /** Clear width of each losing corner gutter. */
  gutter: {
    width: 0.135,
  },

  /** Divider wall between the tray and each gutter. */
  divider: {
    thickness: 0.03,
  },

  pusher: {
    width: 0.88,
    height: 0.11,
    /** Face position at the start of the forward stroke. */
    faceMinZ: -0.3,
    stroke: 0.3,
    cycleSec: 6.0,
    /** Rear of the pusher stays behind the back wall for the whole stroke. */
    depth: 0.62,
    /** Shallow ramp on the pusher top so coins slide off toward the front. */
    topRampDeg: 20,
    /** Relocate a coin that has been stationary on the pusher top for this long. */
    stuckRecoverySec: 0.75,
    /**
     * Fixed top over the rear travel. Its front edge sits at the retracted face,
     * so the drop zone stays open; as the pusher retracts, a mistimed coin on
     * top is scraped forward and off the front.
     */
    roofGap: 0.001,
    roofThickness: 0.01,
  },

  drop: {
    // Two fixed feeder slots like the reference machines; the player times
    // the release rather than aiming laterally.
    z: -0.15,
    height: 0.24,
    slots: [{ x: -0.12 }, { x: 0.12 }] as const,
    slotJitter: 0.01,
    aimRange: 0.22,
    cooldownSec: 0.35,
  },

  coin: {
    radius: 0.045,
    thickness: 0.018,
    /** The giant placement variant: 2× size at the same density (~8× mass). */
    giantRadius: 0.09,
    giantThickness: 0.036,
    density: 1000,
    friction: 0.3,
    restitution: 0.08,
    linearDamping: 0.05,
    angularDamping: 0.3,
    /** Rounded collider edge; keeps total size at radius × thickness. */
    edgeRadius: 0.002,
    /** Seconds of CCD after spawning, then disabled to save solver time. */
    ccdSeconds: 0.3,
  },

  pool: {
    live: 320,
    prefill: 180,
    /** Separate bodies for the 2× giant placement variant. */
    giant: 12,
  },

  bonus: {
    enabled: true,
    /** Operator-stocked bonus coins on the bed before the first drop. */
    startupCoins: 3,
    dropChance: 0.08,
    pityDrops: 30,
    bedCap: 6,
    weights: {
      split: 16,
      multiplier: 16,
      triple: 16,
      overdrive: 14,
      shield: 14,
      quake: 12,
      giant: 12,
    },
    split: {
      settleSec: 0.25,
      spacing: 0.049,
      lift: 0.002,
      fallbackCredits: 3,
    },
    multiplier: { value: 5 },
    triple: { drops: 3, spacing: 0.04, staggerSteps: 3 },
    overdrive: { durationSec: 8, rate: 2.4 },
    shield: { durationSec: 10, gateHeight: 0.02 },
    quake: { shakeSec: 1.2, maxSpeed: 0.25, liftRatio: 0.12, radius: 0.7 },
    giant: { durationSec: 8, drops: 6, scale: 2, value: 2, maxLive: 8 },
  },

  credits: {
    start: 100,
    dropCost: 1,
    winReward: 1,
    refill: 100,
  },

  machine: {
    baseHeight: 0.15,
    /** Pusher held retracted and scoring disabled while the prefill settles. */
    prefillSettleSec: 1.0,
  },

  camera: {
    fov: 45,
    position: [0, 0.65, 1.15] as const,
    target: [0, -0.08, 0.15] as const,
    /** Phone-portrait pitch; blends to the desktop three-quarter angle by aspect. */
    portraitPitchDeg: 50,
  },

  /** Fixed simulation step. Keep in sync with the accumulator in FixedLoop. */
  step: 1 / 60,
  maxSubSteps: 3,
  maxFrameDelta: 0.1,

  /** Render budget per device class, plus automatic degradation thresholds. */
  quality: {
    desktop: { maxPixelRatio: 2, antialias: true, shadowMapSize: 1024 },
    // Coarse pointers get supersampled edges instead of MSAA, and a smaller
    // shadow map; the adaptive levels below cover older phones.
    mobile: { maxPixelRatio: 1.5, antialias: false, shadowMapSize: 512 },
    /** Pixel-ratio factor kept at each degradation level (level 0 = full). */
    degradationFactors: [1, 0.75, 0.55] as const,
    /** Sustained frame rate below this for `degradeAfterSec` drops a level. */
    lowFps: 45,
    degradeAfterSec: 3,
  },
} as const;

export type MachineConfig = typeof machineConfig;
