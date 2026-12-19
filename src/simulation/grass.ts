import { WeatherState } from '../types/simulation';
import { ColonyEngine } from './colonyEngine';
import { GRID_W, HORIZON_BASE_Y } from './terrain';

type BladeKind = 'rye' | 'fescue' | 'broad' | 'straw' | 'seedstalk';

interface GrassBlade {
  x: number;
  layer: 0 | 1 | 2; // 0 = deep back turf, 1 = midground canopy, 2 = foreground framing
  kind: BladeKind;
  height: number; // grid units
  baseWidth: number; // grid units
  restLean: number; // natural permanent lean (-0.36..+0.36)
  tipArch: number; // natural slight gravity curve near tip
  paletteIdx: number; // 0..5 botanical hue variant
  hasMidrib: boolean;
  stiffness: number; // elastic spring constant (higher = stiffer)
  damping: number; // near-critical damping (crisp spring-back, no seaweed wobble)
  flexibility: number; // aerodynamic drag response
  phase: number;
  sinkY: number;
  bend: number; // dynamic wind deflection state
  bendVel: number; // dynamic angular velocity
  dewPos: number; // 0 = no dew, 0.45..0.82 = position along blade for raindrop glint
}

interface CloverSprig {
  x: number;
  height: number;
  leafSize: number;
  lean: number;
  tilt: number;
  bend: number;
  bendVel: number;
  shade: number;
}

interface MossCluster {
  x: number;
  rx: number;
  ry: number;
  shade: number;
  yOff: number;
}

interface ThatchStrand {
  x: number;
  len: number;
  angle: number;
  shade: number;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface PaletteStops {
  root: RGB;
  mid: RGB;
  tip: RGB;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function rgbStr(c: RGB, mult = 1, alpha = 1): string {
  const r = Math.round(clamp(c.r * mult, 0, 255));
  const g = Math.round(clamp(c.g * mult, 0, 255));
  const b = Math.round(clamp(c.b * mult, 0, 255));
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

// Authentic earthy botanical meadow hues (zero cartoon lime-green)
const BASE_PALETTES: PaletteStops[] = [
  // 0: Deep meadow ryegrass
  { root: { r: 15, g: 28, b: 11 }, mid: { r: 40, g: 70, b: 23 }, tip: { r: 84, g: 116, b: 39 } },
  // 1: Warm olive meadow grass
  { root: { r: 19, g: 30, b: 12 }, mid: { r: 53, g: 77, b: 26 }, tip: { r: 102, g: 128, b: 44 } },
  // 2: Lush forest emerald
  { root: { r: 13, g: 29, b: 14 }, mid: { r: 34, g: 74, b: 28 }, tip: { r: 74, g: 120, b: 46 } },
  // 3: Sunlit fescue olive-green
  { root: { r: 22, g: 34, b: 14 }, mid: { r: 62, g: 88, b: 30 }, tip: { r: 122, g: 144, b: 54 } },
  // 4: Cool wild sage blade
  { root: { r: 17, g: 31, b: 18 }, mid: { r: 42, g: 68, b: 37 }, tip: { r: 82, g: 108, b: 58 } },
  // 5: Sun-cured dry meadow straw (critical for photorealistic grass realism)
  { root: { r: 34, g: 29, b: 16 }, mid: { r: 92, g: 79, b: 43 }, tip: { r: 148, g: 130, b: 74 } },
];

const NIGHT_TINT: RGB = { r: 14, g: 28, b: 38 };
const GOLDEN_TIP_TINT: RGB = { r: 196, g: 158, b: 68 };
const FROST_TIP_TINT: RGB = { r: 192, g: 210, b: 222 };

/**
 * Photorealistic Macro Botanical Grass & Stiff Cantilever Wind Engine.
 *
 * - Organizes 520+ individually shaded, 3D tapered blades into natural root-crown tussocks
 *   across three depth planes (back dense shadow turf, hero midground canopy, foreground framing).
 * - Renders curved cubic-Bezier ribbon geometry with central midrib veins, sunlit translucent edge
 *   catchlights, fine wild fescue seed panicles, tucked low white clovers, and a mossy humus base.
 * - Uses per-blade damped elastic cantilever physics driven by discrete traveling wind gusts so
 *   blades stand firmly upright at rest, flex primarily in their upper half when pushed by gusts,
 *   and spring crisply back into place instead of waving continuously like seaweed.
 */
export class BotanicalMeadow {
  private blades: GrassBlade[] = [];
  private clovers: CloverSprig[] = [];
  private moss: MossCluster[] = [];
  private thatch: ThatchStrand[] = [];
  private time = 0;

  constructor() {
    this.seedMeadow();
  }

  private seedMeadow(): void {
    // Deterministic PRNG so the meadow looks balanced and curated every load
    let s = 48271;
    const rand = (): number => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    const entranceX = 238;

    const addTussock = (
      centerX: number,
      layer: 0 | 1 | 2,
      bladeCount: number,
      heightMin: number,
      heightMax: number,
      widthMin: number,
      widthMax: number
    ) => {
      const distFromEntrance = Math.abs(centerX - entranceX);
      const minClear = layer === 2 ? 15 : 10.5;
      if (distFromEntrance < minClear) return;

      // Gently taper blade height down right beside the sandy anthill rim
      const moundTaper =
        distFromEntrance < 28
          ? 0.48 + ((distFromEntrance - minClear) / Math.max(1, 28 - minClear)) * 0.52
          : 1.0;

      // Slight natural framing: foreground stays slightly lower across the middle foraging zone
      const centerOpen =
        layer === 2 && centerX > 110 && centerX < 370 ? 0.78 : 1.0;

      for (let b = 0; b < bladeCount; b++) {
        // Fan blades naturally outward from the root crown
        const fanFrac = bladeCount > 1 ? (b / (bladeCount - 1)) * 2 - 1 : 0; // -1..+1
        const bx = clamp(centerX + fanFrac * (1.8 + rand() * 1.4) + (rand() - 0.5) * 1.4, -3, GRID_W + 3);
        if (Math.abs(bx - entranceX) < minClear) continue;

        const rKind = rand();
        let kind: BladeKind = 'rye';
        if (layer === 1 && rKind > 0.945 && distFromEntrance > 34) {
          kind = 'seedstalk';
        } else if (rKind > 0.88) {
          kind = 'straw';
        } else if (rKind > 0.64) {
          kind = 'fescue';
        } else if (layer === 2 && rKind < 0.38) {
          kind = 'broad';
        }

        // Outer blades of a crown are slightly shorter and fan gently outward
        const crownFactor = 1 - Math.abs(fanFrac) * 0.18;
        let h = lerp(heightMin, heightMax, rand()) * moundTaper * centerOpen * crownFactor;
        let bw = lerp(widthMin, widthMax, rand());

        if (kind === 'fescue') {
          h *= 1.12;
          bw *= 0.68;
        } else if (kind === 'seedstalk') {
          h = lerp(13.5, 18.2, rand()) * moundTaper;
          bw = 0.42 + rand() * 0.18;
        } else if (kind === 'broad') {
          bw *= 1.24;
        } else if (kind === 'straw') {
          h *= 0.88;
          bw *= 0.78;
        }

        // Natural outward fan lean + slight organic irregularity
        const restLean = clamp(
          fanFrac * (0.16 + rand() * 0.13) + (rand() - 0.5) * 0.1,
          -0.38,
          0.38
        );
        const tipArch = restLean * (0.35 + rand() * 0.35) + (rand() - 0.5) * 0.08;

        // Stiff elastic properties: shorter & wider blades are significantly stiffer!
        const heightNorm = clamp((h - 5) / 14, 0, 1);
        const widthNorm = clamp((bw - 0.45) / 1.15, 0, 1);
        const stiffness =
          kind === 'seedstalk'
            ? 28 + rand() * 8
            : 36 + (1 - heightNorm) * 24 + widthNorm * 12 + rand() * 8;
        // Near-critical damping (zeta ~ 0.68..0.82) -> crisp elastic spring-back, zero flowy sway!
        const damping = 2 * Math.sqrt(stiffness) * (0.68 + rand() * 0.14);
        const flexibility =
          kind === 'seedstalk'
            ? 0.92 + rand() * 0.18
            : clamp(0.42 + heightNorm * 0.52 - widthNorm * 0.18 + (rand() - 0.5) * 0.08, 0.34, 1.0);

        const paletteIdx =
          kind === 'straw'
            ? 5
            : kind === 'seedstalk'
            ? 3
            : Math.min(4, Math.floor(rand() * 5));

        this.blades.push({
          x: bx,
          layer,
          kind,
          height: h,
          baseWidth: bw,
          restLean,
          tipArch,
          paletteIdx,
          hasMidrib: layer >= 1 && bw >= 0.82 && kind !== 'seedstalk',
          stiffness,
          damping,
          flexibility,
          phase: rand() * Math.PI * 2,
          sinkY: (layer === 0 ? 1.1 : layer === 1 ? 1.4 : 1.7) + rand() * 0.8,
          bend: 0,
          bendVel: 0,
          dewPos: layer === 2 && rand() < 0.24 ? 0.46 + rand() * 0.34 : 0,
        });
      }
    };

    // Layer 0: Dense shadowed background turf wall (44 tussocks -> ~210 blades)
    const backTussocks = 44;
    for (let i = 0; i < backTussocks; i++) {
      const cx = (i / (backTussocks - 1)) * GRID_W + (rand() - 0.5) * 7;
      addTussock(cx, 0, 4 + Math.floor(rand() * 3), 7.8, 14.8, 0.85, 1.35);
    }

    // Layer 1: Hero midground meadow canopy (42 tussocks -> ~210 blades + delicate seed stalks)
    const midTussocks = 42;
    for (let i = 0; i < midTussocks; i++) {
      const cx = ((i + 0.45) / midTussocks) * GRID_W + (rand() - 0.5) * 8;
      addTussock(cx, 1, 4 + Math.floor(rand() * 3), 8.6, 16.4, 0.78, 1.4);
    }

    // Layer 2: Crisp foreground macro blades right near the front glass (30 tussocks -> ~125 blades)
    const frontTussocks = 30;
    for (let i = 0; i < frontTussocks; i++) {
      const cx = ((i + 0.25) / frontTussocks) * GRID_W + (rand() - 0.5) * 9.5;
      addTussock(cx, 2, 3 + Math.floor(rand() * 3), 5.6, 12.2, 0.92, 1.55);
    }

    // Subtle low natural white clover sprigs tucked near the mossy turf base
    const cloverCount = 16;
    for (let i = 0; i < cloverCount; i++) {
      const cx = ((i + 0.3 + rand() * 0.4) / cloverCount) * GRID_W;
      if (Math.abs(cx - entranceX) < 22) continue;
      this.clovers.push({
        x: cx,
        height: 3.4 + rand() * 2.8,
        leafSize: 1.55 + rand() * 0.65,
        lean: (rand() - 0.5) * 0.36,
        tilt: (rand() - 0.5) * 0.4,
        bend: 0,
        bendVel: 0,
        shade: 0.86 + rand() * 0.24,
      });
    }

    // Organic mossy turf cushions hugging the topsoil lip
    for (let i = 0; i < 96; i++) {
      const mx = (i / 95) * GRID_W + (rand() - 0.5) * 4.5;
      if (Math.abs(mx - entranceX) < 11.5) continue;
      this.moss.push({
        x: clamp(mx, 0, GRID_W - 1),
        rx: 2.2 + rand() * 3.8,
        ry: 0.9 + rand() * 1.4,
        shade: 0.78 + rand() * 0.42,
        yOff: -0.3 + rand() * 1.5,
      });
    }

    // Fine dried thatch & surface rootlets woven along the turf crown
    for (let i = 0; i < 64; i++) {
      const tx = rand() * GRID_W;
      if (Math.abs(tx - entranceX) < 12) continue;
      this.thatch.push({
        x: tx,
        len: 2.4 + rand() * 4.2,
        angle: -Math.PI * 0.5 + (rand() - 0.5) * 1.55,
        shade: 0.72 + rand() * 0.38,
      });
    }
  }

  /**
   * Advances stiff elastic cantilever spring-damper physics for every blade & clover.
   * Wind arrives in discrete traveling gust swells (never continuous back-and-forth seaweed waves).
   */
  public update(dt: number, weather: WeatherState): void {
    const safeDt = Math.min(dt, 0.04);
    this.time += safeDt;

    // Two small substeps keep high-stiffness springs rock-solid at any frame rate
    const subSteps = 2;
    const h = safeDt / subSteps;

    const windSign = Math.sin((weather.windDirectionDeg * Math.PI) / 180) >= 0 ? 1 : -1;
    const windSpeed = Math.max(0, weather.windSpeedKmh);
    const gustExtra = Math.max(0, weather.windGustsKmh - windSpeed);

    // Steady aerodynamic push: very subtle in calm/light breeze, firm lean in strong wind
    const steadyWind = Math.pow(clamp(windSpeed / 44, 0, 1.8), 1.35) * 0.44;
    // Traveling gust strength (always pushes in wind direction, pauses between swells)
    const gustStrength = clamp((windSpeed * 0.28 + gustExtra * 0.9) / 48, 0.03, 0.78);
    // Speed at which gusts sweep horizontally across the meadow
    const gustSpeed = 0.75 + clamp(windSpeed / 26, 0, 2.2);
    const rainWeight = weather.rainIntensity * 0.055;
    const rainTapProb = weather.rainIntensity > 0.12 ? weather.rainIntensity * h * 1.55 : 0;

    for (let step = 0; step < subSteps; step++) {
      const tNow = this.time - (subSteps - 1 - step) * h;

      for (let i = 0; i < this.blades.length; i++) {
        const b = this.blades[i];

        // Discrete positive-only traveling gust packets sweeping in windSign direction
        const p1 = tNow * gustSpeed - b.x * 0.0115 * windSign + 0.4;
        const p2 = tNow * gustSpeed * 1.58 - b.x * 0.021 * windSign + 2.3;
        const s1 = Math.sin(p1);
        const s2 = Math.sin(p2);
        const gustWave =
          (s1 > 0 ? s1 * s1 * s1 * s1 : 0) * 0.68 +
          (s2 > 0 ? s2 * s2 * s2 : 0) * 0.32;

        // Subtle crisp high-frequency micro-shiver only when gusting (never flowy!)
        const localLoad = steadyWind + gustWave * gustStrength;
        const microFlutter =
          localLoad > 0.08
            ? Math.sin(tNow * 9.5 + b.phase) * Math.min(0.028, localLoad * 0.065)
            : 0;

        // Target deflection in wind direction (nonlinear saturation keeps stems firm)
        const rawPush = windSign * (localLoad + microFlutter) + rainWeight * Math.sign(b.restLean || windSign);
        const targetBend = Math.tanh(rawPush * b.flexibility * 1.15) * 0.64;

        // Stiff nonlinear cantilever restoring force: harder to bend the further it deflects
        const stiffResist = -b.bend * Math.abs(b.bend) * 0.55;
        const accel = b.stiffness * (targetBend - b.bend + stiffResist) - b.damping * b.bendVel;

        b.bendVel += accel * h;

        // Occasional crisp raindrop impact tap on individual blades
        if (rainTapProb > 0 && Math.random() < rainTapProb) {
          b.bendVel += (windSign * 0.85 + (Math.random() - 0.5) * 0.65) * b.flexibility;
        }

        b.bend = clamp(b.bend + b.bendVel * h, -0.78, 0.78);
      }

      // Short stiff clover petioles move very subtly
      for (let i = 0; i < this.clovers.length; i++) {
        const c = this.clovers[i];
        const p1 = tNow * gustSpeed - c.x * 0.012 * windSign + 0.4;
        const s1 = Math.sin(p1);
        const gustWave = s1 > 0 ? s1 * s1 * s1 * s1 : 0;
        const target = Math.tanh(windSign * (steadyWind + gustWave * gustStrength) * 0.38) * 0.34;
        const accel = 54 * (target - c.bend) - 11.5 * c.bendVel;
        c.bendVel += accel * h;
        c.bend = clamp(c.bend + c.bendVel * h, -0.4, 0.4);
      }
    }
  }

  /**
   * Builds 6 shared vertical turf gradients for the current depth plane & sky lighting.
   * Zero per-blade gradient allocations -> razor-sharp 60 FPS on Google TV.
   */
  private buildLayerPalettes(
    ctx: CanvasRenderingContext2D,
    scaleY: number,
    weather: WeatherState,
    layer: 0 | 1 | 2
  ): {
    fills: CanvasGradient[];
    rimColor: string;
    midribColor: string;
    seedFill: string;
    seedHighlight: string;
  } {
    const daylight = weather.isDay
      ? 0.78 + clamp(weather.sunElevation, 0, 1) * 0.28 - weather.rainIntensity * 0.18
      : 0.34;
    const nightAmt = weather.isDay ? 0 : 0.64;
    const goldenAmt = weather.isDay
      ? clamp((0.26 - weather.sunElevation) / 0.24, 0, 1) * (1 - weather.rainIntensity * 0.75) * 0.52
      : 0;
    const frostAmt = clamp(weather.snowIntensity * 0.78 + (weather.temperatureC < 0 ? 0.22 : 0), 0, 0.85);
    const wetDarken = 1 - weather.rainIntensity * 0.14;

    // Subtle atmospheric depth separation: back layer darker/cooler, foreground crisp & luminous
    const layerLum = (layer === 0 ? 0.76 : layer === 1 ? 0.96 : 1.08) * daylight * wetDarken;

    const gradBottom = (HORIZON_BASE_Y + 3.2) * scaleY;
    const gradTop = (HORIZON_BASE_Y - (layer === 2 ? 14 : 18.5)) * scaleY;

    const fills: CanvasGradient[] = [];
    for (let p = 0; p < BASE_PALETTES.length; p++) {
      const base = BASE_PALETTES[p];
      let root = base.root;
      let mid = base.mid;
      let tip = base.tip;

      if (nightAmt > 0) {
        root = mixRgb(root, NIGHT_TINT, nightAmt * 0.65);
        mid = mixRgb(mid, NIGHT_TINT, nightAmt * 0.7);
        tip = mixRgb(tip, NIGHT_TINT, nightAmt * 0.62);
      }
      if (goldenAmt > 0) {
        mid = mixRgb(mid, GOLDEN_TIP_TINT, goldenAmt * 0.22);
        tip = mixRgb(tip, GOLDEN_TIP_TINT, goldenAmt * 0.56);
      }
      if (frostAmt > 0) {
        tip = mixRgb(tip, FROST_TIP_TINT, frostAmt * 0.64);
      }

      const g = ctx.createLinearGradient(0, gradBottom, 0, gradTop);
      g.addColorStop(0, rgbStr(root, layerLum * 0.88));
      g.addColorStop(0.28, rgbStr(mid, layerLum * 0.94));
      g.addColorStop(0.76, rgbStr(tip, layerLum * 1.02));
      g.addColorStop(1, rgbStr(tip, layerLum * 1.12));
      fills.push(g);
    }

    const rimColor = !weather.isDay
      ? 'rgba(176, 206, 236, 0.16)'
      : goldenAmt > 0.18
      ? `rgba(255, 224, 138, ${(0.28 + goldenAmt * 0.2).toFixed(2)})`
      : weather.rainIntensity > 0.2
      ? `rgba(218, 242, 236, ${(0.22 + weather.rainIntensity * 0.16).toFixed(2)})`
      : 'rgba(218, 238, 146, 0.24)';

    const midribColor = weather.isDay
      ? `rgba(10, 20, 6, ${(layer === 2 ? 0.24 : 0.18).toFixed(2)})`
      : 'rgba(4, 9, 14, 0.3)';

    const seedBase = mixRgb(
      { r: 162, g: 152, b: 96 },
      !weather.isDay ? NIGHT_TINT : goldenAmt > 0.15 ? GOLDEN_TIP_TINT : { r: 190, g: 176, b: 112 },
      !weather.isDay ? 0.6 : goldenAmt > 0.15 ? goldenAmt * 0.65 : 0.25
    );
    const seedFill = rgbStr(seedBase, layerLum * 1.05, 0.92);
    const seedHighlight = !weather.isDay
      ? 'rgba(182, 204, 228, 0.26)'
      : 'rgba(248, 236, 178, 0.44)';

    return { fills, rimColor, midribColor, seedFill, seedHighlight };
  }

  /**
   * Renders the mossy humus crown & fine dried thatch right along the rolling topsoil horizon.
   * Call right before midground/foreground grass so stems emerge organically from mossy earth.
   */
  public drawTurfBed(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState
  ): void {
    const lum = (weather.isDay ? 0.78 + clamp(weather.sunElevation, 0, 1) * 0.24 : 0.34) *
      (1 - weather.rainIntensity * 0.16);

    ctx.save();

    // 1. Soft dark moss cushions hugging the surface soil line
    for (let i = 0; i < this.moss.length; i++) {
      const m = this.moss[i];
      const gy = engine.terrain.getSurfaceY(m.x);
      const px = m.x * scaleX;
      const py = (gy + m.yOff) * scaleY;
      const rx = m.rx * scaleX;
      const ry = m.ry * scaleY;
      const s = m.shade * lum;
      const r = Math.round(clamp((weather.isDay ? 28 : 16) * s, 0, 255));
      const g = Math.round(clamp((weather.isDay ? 54 : 30) * s, 0, 255));
      const b = Math.round(clamp((weather.isDay ? 18 : 26) * s, 0, 255));
      ctx.fillStyle = `rgba(${r},${g},${b},0.84)`;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Delicate dried golden thatch rootlets woven along the turf crown
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(0.85, scaleX * 0.24);
    for (let i = 0; i < this.thatch.length; i++) {
      const th = this.thatch[i];
      const gy = engine.terrain.getSurfaceY(clamp(th.x, 0, GRID_W - 1));
      const x0 = th.x * scaleX;
      const y0 = (gy + 1.2) * scaleY;
      const x1 = x0 + Math.cos(th.angle) * th.len * scaleX;
      const y1 = y0 + Math.sin(th.angle) * th.len * scaleY;
      const s = th.shade * lum;
      const r = Math.round(clamp((weather.isDay ? 114 : 46) * s, 0, 255));
      const g = Math.round(clamp((weather.isDay ? 96 : 46) * s, 0, 255));
      const b = Math.round(clamp((weather.isDay ? 52 : 38) * s, 0, 255));
      ctx.strokeStyle = `rgba(${r},${g},${b},0.56)`;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Renders back & midground meadow (stage = 'back') or foreground framing blades + clovers ('front').
   */
  public drawStage(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState,
    stage: 'back' | 'front'
  ): void {
    const sunDir = weather.dayProgress < 0.5 ? -1 : 1; // sunlit rim catches sun-facing edge

    if (stage === 'back') {
      this.drawBladeLayer(ctx, scaleX, scaleY, engine, weather, 0, sunDir);
      this.drawBladeLayer(ctx, scaleX, scaleY, engine, weather, 1, sunDir);
    } else {
      this.drawTurfBed(ctx, scaleX, scaleY, engine, weather);
      this.drawClovers(ctx, scaleX, scaleY, engine, weather);
      this.drawBladeLayer(ctx, scaleX, scaleY, engine, weather, 2, sunDir);
    }
  }

  private drawBladeLayer(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState,
    layer: 0 | 1 | 2,
    sunDir: number
  ): void {
    const { fills, rimColor, midribColor, seedFill, seedHighlight } = this.buildLayerPalettes(
      ctx,
      scaleY,
      weather,
      layer
    );
    const showDew = layer === 2 && weather.rainIntensity > 0.22;
    const rimWidth = Math.max(0.6, scaleX * 0.18);
    const ribWidth = Math.max(0.55, scaleX * 0.16);

    ctx.save();
    ctx.lineCap = 'round';

    for (let i = 0; i < this.blades.length; i++) {
      const b = this.blades[i];
      if (b.layer !== layer) continue;

      const groundY = engine.terrain.getSurfaceY(clamp(b.x, 0, GRID_W - 1));
      const bx = b.x * scaleX;
      const by = (groundY + b.sinkY) * scaleY;
      const hPx = b.height * scaleY;
      const halfW = b.baseWidth * scaleX * 0.5;

      // Stiff cantilever beam kinematics:
      // - Base stays anchored (0 deflection)
      // - Lower stem (44% height) stays firm & upright (only 16% of wind bend!)
      // - Upper curve (76% height) flexes cleanly (58% of wind bend)
      // - Tip reaches full bend + subtle natural tip arch with true arc-length vertical dip!
      const totalDeflect = b.restLean + b.bend;
      const tipAngle = totalDeflect + b.tipArch;
      const verticalCompress = 1 - Math.min(0.28, totalDeflect * totalDeflect * 0.34);

      const c1x = bx + (b.restLean * 0.22 + b.bend * 0.16) * hPx;
      const c1y = by - hPx * 0.44 * verticalCompress;

      const c2x = bx + (b.restLean * 0.66 + b.bend * 0.58) * hPx;
      const c2y = by - hPx * 0.78 * verticalCompress;

      const tipX = bx + tipAngle * hPx * 0.92;
      const tipY = by - hPx * verticalCompress + Math.abs(b.tipArch) * hPx * 0.08;

      // Width tapers along the blade ribbon to a razor-sharp botanical apex
      const w1 = halfW * 0.66;
      const w2 = halfW * 0.28;

      ctx.fillStyle = fills[b.paletteIdx];
      ctx.beginPath();
      ctx.moveTo(bx - halfW, by);
      ctx.bezierCurveTo(c1x - w1, c1y, c2x - w2, c2y, tipX, tipY);
      ctx.bezierCurveTo(c2x + w2, c2y, c1x + w1, c1y, bx + halfW, by);
      ctx.closePath();
      ctx.fill();

      // Macro botanical surface relief: central midrib fold + sunlit translucent blade edge!
      if (b.hasMidrib) {
        // Subtle recessed midrib crease along the lower 75% of the blade spine
        ctx.strokeStyle = midribColor;
        ctx.lineWidth = ribWidth;
        ctx.beginPath();
        ctx.moveTo(bx, by - hPx * 0.05);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, lerp(c2x, tipX, 0.55), lerp(c2y, tipY, 0.55));
        ctx.stroke();

        // Razor-thin backlit/sunlit edge catchlight along the sun-facing blade margin
        ctx.strokeStyle = rimColor;
        ctx.lineWidth = rimWidth;
        ctx.beginPath();
        ctx.moveTo(bx + sunDir * halfW * 0.85, by - hPx * 0.14);
        ctx.bezierCurveTo(
          c1x + sunDir * w1 * 0.9,
          c1y,
          c2x + sunDir * w2 * 0.95,
          c2y,
          tipX,
          tipY
        );
        ctx.stroke();
      }

      // Delicate wild fescue / meadow-oat seed panicle along upper 32% of seedstalk blades
      if (b.kind === 'seedstalk') {
        const seedSteps = 6;
        const grainLen = Math.max(2.6, scaleX * 1.15);
        const grainW = Math.max(0.85, scaleX * 0.34);
        for (let s = 0; s < seedSteps; s++) {
          const t = 0.64 + (s / (seedSteps - 1)) * 0.34;
          const mt = 1 - t;
          const sx =
            mt * mt * mt * bx +
            3 * mt * mt * t * c1x +
            3 * mt * t * t * c2x +
            t * t * t * tipX;
          const sy =
            mt * mt * mt * by +
            3 * mt * mt * t * c1y +
            3 * mt * t * t * c2y +
            t * t * t * tipY;
          const side = s % 2 === 0 ? 1 : -1;
          const ang = -Math.PI * 0.5 + tipAngle * 0.72 + side * 0.42;
          const gx = sx + Math.cos(ang) * grainLen * 0.65;
          const gy = sy + Math.sin(ang) * grainLen * 0.65;

          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(ang);
          ctx.fillStyle = seedFill;
          ctx.beginPath();
          ctx.ellipse(0, 0, grainLen * 0.58, grainW, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = seedHighlight;
          ctx.beginPath();
          ctx.ellipse(-grainLen * 0.1, -grainW * 0.3, grainLen * 0.28, grainW * 0.35, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Glistening dewdrop clinging naturally to curved foreground blades during rain
      if (showDew && b.dewPos > 0) {
        const t = b.dewPos;
        const mt = 1 - t;
        const dx =
          mt * mt * mt * bx +
          3 * mt * mt * t * c1x +
          3 * mt * t * t * c2x +
          t * t * t * tipX;
        const dy =
          mt * mt * mt * by +
          3 * mt * mt * t * c1y +
          3 * mt * t * t * c2y +
          t * t * t * tipY;
        const r = Math.max(1.15, scaleX * 0.32);
        ctx.fillStyle = `rgba(220, 240, 255, ${(0.58 * weather.rainIntensity).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(dx, dy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.82 * weather.rainIntensity).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(dx - r * 0.3, dy - r * 0.3, r * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawClovers(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState
  ): void {
    const lum =
      (weather.isDay ? 0.78 + clamp(weather.sunElevation, 0, 1) * 0.24 : 0.34) *
      (1 - weather.rainIntensity * 0.14);

    ctx.save();
    ctx.lineCap = 'round';

    for (let i = 0; i < this.clovers.length; i++) {
      const c = this.clovers[i];
      const gy = engine.terrain.getSurfaceY(clamp(c.x, 0, GRID_W - 1));
      const bx = c.x * scaleX;
      const by = (gy + 1.4) * scaleY;
      const hPx = c.height * scaleY;
      const lean = c.lean + c.bend;

      const tx = bx + lean * hPx;
      const ty = by - hPx * (1 - lean * lean * 0.25);

      const s = c.shade * lum;
      const stemR = Math.round(clamp((weather.isDay ? 38 : 18) * s, 0, 255));
      const stemG = Math.round(clamp((weather.isDay ? 72 : 34) * s, 0, 255));
      const stemB = Math.round(clamp((weather.isDay ? 26 : 32) * s, 0, 255));

      // Slender curved petiole stem
      ctx.strokeStyle = `rgb(${stemR},${stemG},${stemB})`;
      ctx.lineWidth = Math.max(0.8, scaleX * 0.22);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + lean * hPx * 0.35, by - hPx * 0.58, tx, ty);
      ctx.stroke();

      // Three crisp botanical heart-oval clover leaflets with faint pale V-chevron marking
      const lr = c.leafSize * ((scaleX + scaleY) * 0.5);
      const leafR = Math.round(clamp((weather.isDay ? 56 : 22) * s, 0, 255));
      const leafG = Math.round(clamp((weather.isDay ? 102 : 44) * s, 0, 255));
      const leafB = Math.round(clamp((weather.isDay ? 36 : 38) * s, 0, 255));
      const chevronAlpha = weather.isDay ? 0.24 : 0.12;

      const angles = [-2.25 + c.tilt, -0.9 + c.tilt, 0.5 + c.tilt];
      for (let k = 0; k < 3; k++) {
        const ang = angles[k] + lean * 0.45;
        const lx = tx + Math.cos(ang) * lr * 0.68;
        const ly = ty + Math.sin(ang) * lr * 0.54;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(ang);
        ctx.fillStyle = `rgb(${leafR},${leafG},${leafB})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, lr * 0.68, lr * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        // Subtle white-clover pale crescent chevron
        ctx.strokeStyle = `rgba(218, 238, 190, ${chevronAlpha})`;
        ctx.lineWidth = Math.max(0.55, lr * 0.12);
        ctx.beginPath();
        ctx.arc(-lr * 0.12, 0, lr * 0.28, -0.9, 0.9);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }
}
