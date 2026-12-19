import {
  AntAgent,
  AppSettings,
  BroodItem,
  FoodKind,
  SurfaceFood,
  WeatherState,
} from '../types/simulation';
import { createPhotorealAssets, GrassTuftKind, isImageUsable, PhotorealAssets } from './assets';
import { ColonyEngine } from './colonyEngine';
import { GRID_H, GRID_W, HORIZON_BASE_Y } from './terrain';

interface GrassTuft {
  x: number; // grid x (0..GRID_W)
  kind: GrassTuftKind;
  height: number; // grid units
  widthScale: number;
  flipX: boolean;
  layer: 0 | 1; // 0 = back meadow behind ants/food, 1 = front blades overlapping bases
  stiffness: number;
  phase: number;
  baseLean: number;
  shadeOffset: number; // subtle botanical luminance variation (-0.12..+0.12)
  sinkY: number; // slight vertical ground embedding
}

interface RainDrop {
  x: number;
  y: number;
  speed: number;
  length: number;
  depth: number; // 0.35..1 (foreground drops are thicker & soft bokeh)
}

interface GlassBead {
  x: number;
  y: number;
  radius: number;
  speed: number;
  alpha: number;
}

interface SplashRipple {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  radius: number;
}

interface SnowFlake {
  x: number;
  y: number;
  size: number;
  phase: number;
  speed: number;
  depth: number;
}

interface WindMote {
  x: number;
  y: number;
  size: number;
  phase: number;
  alpha: number;
}

interface LightningBolt {
  segments: Array<{ x1: number; y1: number; x2: number; y2: number; width: number }>;
  life: number;
  maxLife: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class FormicariumRenderer {
  private assets: PhotorealAssets;
  private assetsRevision = 0;

  // Offscreen high-resolution cached soil & tunnel relief compositor
  private soilCompositeCanvas: HTMLCanvasElement;
  private soilCompositeCtx: CanvasRenderingContext2D;
  private fgCutoutCanvas: HTMLCanvasElement;
  private fgCutoutCtx: CanvasRenderingContext2D;
  private cachedTerrainRev = -1;
  private cachedAssetsRev = -1;
  private cachedCompW = 0;
  private cachedCompH = 0;

  private grassTufts: GrassTuft[] = [];
  private rainDrops: RainDrop[] = [];
  private glassBeads: GlassBead[] = [];
  private splashes: SplashRipple[] = [];
  private snowFlakes: SnowFlake[] = [];
  private windMotes: WindMote[] = [];
  private lightning: LightningBolt | null = null;
  private lightningCooldown = 5;
  private time = 0;
  private skyDriftX = 0;

  constructor() {
    this.assets = createPhotorealAssets(() => {
      this.assetsRevision++;
    });

    this.soilCompositeCanvas = document.createElement('canvas');
    const sc = this.soilCompositeCanvas.getContext('2d');
    if (!sc) throw new Error('Could not create soil composite canvas');
    this.soilCompositeCtx = sc;

    this.fgCutoutCanvas = document.createElement('canvas');
    const fc = this.fgCutoutCanvas.getContext('2d');
    if (!fc) throw new Error('Could not create foreground cutout canvas');
    this.fgCutoutCtx = fc;

    this.initAtmosphere();
  }

  private initAtmosphere(): void {
    // Rich overlapping photorealistic botanical grass tufts across two depth planes:
    // Layer 0 (back dense meadow behind ants & food) + Layer 1 (foreground tufts framing the glass)
    const backCount = 46;
    for (let i = 0; i < backCount; i++) {
      const gx = (i / (backCount - 1)) * GRID_W + (Math.random() - 0.5) * 6.5;
      const distFromEntrance = Math.abs(gx - 238);
      // Leave a natural sandy crater opening directly around the anthill peak
      if (distFromEntrance < 11) continue;

      const nearMound = distFromEntrance < 28 ? 0.52 + ((distFromEntrance - 11) / 17) * 0.48 : 1.0;
      const r = Math.random();
      const kind: GrassTuftKind =
        r < 0.44 ? 'lush' : r < 0.74 ? 'tall' : r < 0.9 ? 'clover' : 'wildflower';
      const baseH =
        kind === 'tall'
          ? 18 + Math.random() * 6
          : kind === 'wildflower'
          ? 14 + Math.random() * 4.5
          : kind === 'clover'
          ? 11 + Math.random() * 3.8
          : 14 + Math.random() * 5;

      this.grassTufts.push({
        x: clamp(gx, -4, GRID_W + 4),
        kind,
        height: baseH * nearMound,
        widthScale: 0.96 + Math.random() * 0.3,
        flipX: Math.random() < 0.5,
        layer: 0,
        stiffness: 0.78 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        baseLean: (Math.random() - 0.5) * 0.08,
        shadeOffset: -0.14 + Math.random() * 0.12,
        sinkY: 2.2 + Math.random() * 1.4,
      });
    }

    const frontCount = 34;
    for (let i = 0; i < frontCount; i++) {
      const gx = ((i + 0.35) / frontCount) * GRID_W + (Math.random() - 0.5) * 7.5;
      const distFromEntrance = Math.abs(gx - 238);
      if (distFromEntrance < 16) continue;

      const nearMound = distFromEntrance < 32 ? 0.46 + ((distFromEntrance - 16) / 16) * 0.54 : 1.0;
      const r = Math.random();
      const kind: GrassTuftKind =
        r < 0.48 ? 'clover' : r < 0.8 ? 'lush' : r < 0.93 ? 'wildflower' : 'tall';
      const baseH =
        kind === 'clover'
          ? 9 + Math.random() * 3.5
          : kind === 'wildflower'
          ? 11 + Math.random() * 3.5
          : kind === 'tall'
          ? 13 + Math.random() * 4
          : 10.5 + Math.random() * 3.8;

      this.grassTufts.push({
        x: clamp(gx, -4, GRID_W + 4),
        kind,
        height: baseH * nearMound,
        widthScale: 0.92 + Math.random() * 0.28,
        flipX: Math.random() < 0.5,
        layer: 1,
        stiffness: 0.85 + Math.random() * 0.4,
        phase: Math.random() * Math.PI * 2,
        baseLean: (Math.random() - 0.5) * 0.06,
        shadeOffset: -0.02 + Math.random() * 0.14,
        sinkY: 2.6 + Math.random() * 1.5,
      });
    }

    // Multi-depth raindrops (midground crisp + foreground bokeh streaks)
    for (let i = 0; i < 280; i++) {
      this.rainDrops.push({
        x: Math.random(),
        y: Math.random(),
        speed: 0.85 + Math.random() * 0.7,
        length: 14 + Math.random() * 22,
        depth: 0.35 + Math.random() * 0.65,
      });
    }

    // Subtle rain condensation droplets on glass pane during heavy rain
    for (let i = 0; i < 42; i++) {
      this.glassBeads.push({
        x: Math.random(),
        y: 0.24 + Math.random() * 0.74,
        radius: 1.4 + Math.random() * 2.6,
        speed: 0.004 + Math.random() * 0.012,
        alpha: 0.14 + Math.random() * 0.22,
      });
    }

    // Snowflakes
    for (let i = 0; i < 150; i++) {
      this.snowFlakes.push({
        x: Math.random(),
        y: Math.random(),
        size: 1.2 + Math.random() * 3.0,
        phase: Math.random() * Math.PI * 2,
        speed: 0.1 + Math.random() * 0.15,
        depth: 0.4 + Math.random() * 0.6,
      });
    }

    // Sunlit drifting pollen / dandelion fluff motes
    for (let i = 0; i < 34; i++) {
      this.windMotes.push({
        x: Math.random(),
        y: 0.18 + Math.random() * 0.78,
        size: 1.1 + Math.random() * 1.8,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.2 + Math.random() * 0.42,
      });
    }
  }

  private ensureSoilComposite(
    width: number,
    height: number,
    engine: ColonyEngine
  ): void {
    const targetW = Math.min(1920, Math.max(960, Math.round(width)));
    const targetH = Math.min(1080, Math.max(540, Math.round(height)));

    if (
      this.cachedTerrainRev === engine.terrain.revision &&
      this.cachedAssetsRev === this.assetsRevision &&
      this.cachedCompW === targetW &&
      this.cachedCompH === targetH
    ) {
      return;
    }

    this.cachedTerrainRev = engine.terrain.revision;
    this.cachedAssetsRev = this.assetsRevision;
    this.cachedCompW = targetW;
    this.cachedCompH = targetH;

    if (this.soilCompositeCanvas.width !== targetW || this.soilCompositeCanvas.height !== targetH) {
      this.soilCompositeCanvas.width = targetW;
      this.soilCompositeCanvas.height = targetH;
      this.fgCutoutCanvas.width = targetW;
      this.fgCutoutCanvas.height = targetH;
    }

    const sCtx = this.soilCompositeCtx;
    const fCtx = this.fgCutoutCtx;
    const horizonPx = ((HORIZON_BASE_Y - 2) / GRID_H) * targetH;
    const soilH = targetH - horizonPx;

    sCtx.clearRect(0, 0, targetW, targetH);

    const hasSoilPhoto = isImageUsable(this.assets.soilStrata);
    const hasBackwallPhoto = isImageUsable(this.assets.tunnelBackwall);

    if (!hasSoilPhoto || !hasBackwallPhoto) {
      // Graceful fallback during the initial milliseconds while 8K photos decode
      sCtx.drawImage(engine.terrain.canvas, 0, 0, targetW, targetH);
      return;
    }

    // 1. Draw recessed 8K damp earthen tunnel back-wall across the underground zone
    // Clip cleanly beneath the natural rolling surface horizon so sky remains transparent!
    sCtx.save();
    sCtx.beginPath();
    sCtx.moveTo(0, targetH);
    for (let gx = 0; gx < GRID_W; gx += 4) {
      const px = (gx / GRID_W) * targetW;
      const py = (engine.terrain.baseSurfaceY[gx] / GRID_H) * targetH;
      sCtx.lineTo(px, py);
    }
    sCtx.lineTo(targetW, (engine.terrain.baseSurfaceY[GRID_W - 1] / GRID_H) * targetH);
    sCtx.lineTo(targetW, targetH);
    sCtx.closePath();
    sCtx.clip();

    // Recessed back-wall 8K earth texture (slightly tiled/zoomed for crisp macro micro-granules)
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(this.assets.tunnelBackwall, 0, horizonPx - 6, targetW, soilH + 12);

    // Subtle deep chamber ambient shadow tint so excavated galleries read with authentic 3D depth
    const caveGrad = sCtx.createLinearGradient(0, horizonPx, 0, targetH);
    caveGrad.addColorStop(0, 'rgba(12, 7, 4, 0.42)');
    caveGrad.addColorStop(0.5, 'rgba(10, 6, 3, 0.34)');
    caveGrad.addColorStop(1, 'rgba(6, 4, 2, 0.52)');
    sCtx.fillStyle = caveGrad;
    sCtx.fillRect(0, horizonPx - 6, targetW, soilH + 12);
    sCtx.restore();

    // 2. Build the smooth photographic foreground soil cutout using the high-res excavation mask
    fCtx.clearRect(0, 0, targetW, targetH);
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.imageSmoothingEnabled = true;
    fCtx.imageSmoothingQuality = 'high';
    // Soft micro-blur on mask creates organic granular soil contours instead of sharp grid stairsteps!
    fCtx.filter = 'blur(1.2px)';
    fCtx.drawImage(engine.terrain.maskCanvas, 0, 0, targetW, targetH);
    fCtx.filter = 'none';

    // Fill solid foreground soil with the 8K stratified soil cross-section photograph
    fCtx.globalCompositeOperation = 'source-in';
    fCtx.drawImage(this.assets.soilStrata, 0, horizonPx - 4, targetW, soilH + 8);
    fCtx.globalCompositeOperation = 'source-over';

    // 3. Cast rich 3D inner ceiling drop-shadow & ambient occlusion from foreground soil onto recessed tunnel back-wall!
    sCtx.save();
    sCtx.shadowColor = 'rgba(4, 2, 1, 0.92)';
    sCtx.shadowBlur = Math.max(10, targetW * 0.0085);
    sCtx.shadowOffsetX = 1.5;
    sCtx.shadowOffsetY = Math.max(4, targetH * 0.0065);
    sCtx.drawImage(this.fgCutoutCanvas, 0, 0);
    sCtx.restore();

    // Second tighter contact-rim AO shadow for crisp museum-glass depth
    sCtx.save();
    sCtx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    sCtx.shadowBlur = 4;
    sCtx.shadowOffsetX = 0;
    sCtx.shadowOffsetY = 1.5;
    sCtx.drawImage(this.fgCutoutCanvas, 0, 0);
    sCtx.restore();

    // 4. Composite dynamic wet-earth rain moisture darkening seamlessly over the photographic strata
    sCtx.save();
    sCtx.globalCompositeOperation = 'multiply';
    sCtx.filter = 'blur(2px)';
    sCtx.drawImage(engine.terrain.moistureCanvas, 0, 0, targetW, targetH);
    sCtx.filter = 'none';
    sCtx.restore();

    // 5. Subtle natural depth shading toward bottom drainage bed
    const depthVig = sCtx.createLinearGradient(0, horizonPx, 0, targetH);
    depthVig.addColorStop(0, 'rgba(0, 0, 0, 0.08)');
    depthVig.addColorStop(0.15, 'rgba(0, 0, 0, 0)');
    depthVig.addColorStop(0.82, 'rgba(0, 0, 0, 0.08)');
    depthVig.addColorStop(1, 'rgba(0, 0, 0, 0.32)');
    sCtx.fillStyle = depthVig;
    sCtx.fillRect(0, horizonPx, targetW, soilH);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dt: number,
    engine: ColonyEngine,
    weather: WeatherState,
    settings: AppSettings
  ): void {
    const safeDt = Math.min(dt, 0.05);
    this.time += safeDt;

    const scaleX = width / GRID_W;
    const scaleY = height / GRID_H;
    const skyBottomPx = (HORIZON_BASE_Y + 6) * scaleY;

    // Live local wind vector with realistic traveling gust surges
    const windSign = Math.sin((weather.windDirectionDeg * Math.PI) / 180) >= 0 ? 1 : -1;
    const baseWindNorm = Math.min(1.65, weather.windSpeedKmh / 40);
    const gustAmp = Math.max(0, (weather.windGustsKmh - weather.windSpeedKmh) / 45);
    const gustWave =
      Math.sin(this.time * 0.92) * 0.48 +
      Math.sin(this.time * 2.15 + 1.3) * 0.32 +
      Math.sin(this.time * 4.4 + 0.7) * 0.12 +
      0.22;
    const activeWind = windSign * (baseWindNorm + Math.max(0, gustWave) * gustAmp);

    // 1. PHOTOREALISTIC 8K ATMOSPHERIC SKY & LIVE WEATHER CROSSFADE (TOP 1/4)
    this.drawPhotorealSky(ctx, width, skyBottomPx, safeDt, weather, activeWind);
    this.drawLightning(ctx, width, skyBottomPx, safeDt, weather);

    // 2. BACK LAYER OF PHOTOREALISTIC RIBBON GRASS BLADES
    this.drawGrassLayer(ctx, scaleX, scaleY, engine, weather, activeWind, 0);

    // 3. EXCAVATED ANTHILL CRATER MOUND (GRANULAR SAND/CLAY GRAINS)
    this.drawMoundGrains(ctx, scaleX, scaleY, engine, weather);

    // 4. 8K PHOTOGRAPHIC SOIL STRATA + 3D CARVED TUNNELS & CHAMBERS
    this.ensureSoilComposite(width, height, engine);
    ctx.drawImage(this.soilCompositeCanvas, 0, 0, width, height);

    // 5. FINE FIBROUS ROOTLETS DANGLING INTO UPPER CARVED TUNNELS
    this.drawRoots(ctx, scaleX, scaleY, engine);

    // 6. OPTIONAL PHEROMONE CHEMICAL TRAILS
    if (settings.showPheromones) {
      this.drawPheromones(ctx, scaleX, scaleY, engine);
    }

    // 7. STORED FOOD IN GRANARY & PEARLESCENT BROOD
    this.drawStoredFood(ctx, scaleX, scaleY, engine);
    this.drawBrood(ctx, scaleX, scaleY, engine.brood);

    // 8. MACRO-DETAILED SURFACE FOOD LEFT OUTSIDE ON THE GRASS
    this.drawSurfaceFoods(ctx, scaleX, scaleY, engine.surfaceFoods, weather);

    // 9. NATIONAL GEOGRAPHIC MACRO-PHOTOREALISTIC ANTS & QUEEN
    for (let i = 1; i < engine.ants.length; i++) {
      this.drawPhotorealAnt(ctx, scaleX, scaleY, engine.ants[i]);
    }
    if (engine.ants[0]) {
      this.drawPhotorealAnt(ctx, scaleX, scaleY, engine.ants[0]);
    }

    // 10. EXCAVATED DIRT CRUMBS & TROPHALLAXIS LIQUID DROPLET PULSES
    this.drawParticlesAndPulses(ctx, scaleX, scaleY, engine);

    // 11. FOREGROUND BOTANICAL GRASS BLADES (overlapping surface ants for 3D depth)
    this.drawGrassLayer(ctx, scaleX, scaleY, engine, weather, activeWind, 1);

    // 12. ORGANIC TOPSOIL MOSS & HORIZON BLEND LIP
    this.drawHorizonOrganicBlend(ctx, width, scaleX, scaleY, engine, weather);

    // 13. VOLUMETRIC RAIN, SPLASH CROWNS, SNOW, FOG, GLASS BEADS & WIND MOTES
    this.drawWeatherOptics(
      ctx,
      width,
      height,
      scaleX,
      scaleY,
      skyBottomPx,
      safeDt,
      engine,
      weather,
      activeWind
    );

    // 14. OPTIONAL SUBTLE CHAMBER ANNOTATIONS
    if (settings.showChamberLabels) {
      this.drawChamberLabels(ctx, scaleX, scaleY, engine);
    }

    // 15. MUSEUM GLASS-FRONT TERRARIUM OPTICS & TV SCRIM
    this.drawGlassLightingOverlay(ctx, width, height, skyBottomPx, weather);
  }

  private drawSkyPhotoCover(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    width: number,
    skyH: number,
    alpha: number,
    driftPx: number
  ): void {
    if (alpha <= 0.008 || !isImageUsable(img)) return;
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.beginPath();
    ctx.rect(0, 0, width, skyH + 10);
    ctx.clip();

    // Scale photograph cleanly to cover width with gentle pan room, anchoring the meadow bottom along skyH
    const overscan = 1.08;
    const drawW = width * overscan;
    const aspectH = (drawW * img.naturalHeight) / img.naturalWidth;
    const drawH = Math.max(skyH + 14, aspectH * 0.56);
    const maxShift = (drawW - width) * 0.48;
    const ox = -maxShift + Math.sin(driftPx) * maxShift;
    const oy = skyH + 8 - drawH;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, ox, oy, drawW, drawH);
    ctx.restore();
  }

  private drawPhotorealSky(
    ctx: CanvasRenderingContext2D,
    width: number,
    skyH: number,
    dt: number,
    weather: WeatherState,
    activeWind: number
  ): void {
    this.skyDriftX += dt * (0.012 + Math.abs(activeWind) * 0.015) * (activeWind >= 0 ? 1 : -1);

    const elev = weather.sunElevation; // -1..1
    const cloudFrac = clamp(weather.cloudCoverPct / 100, 0, 1);
    const stormDrive = clamp(
      Math.max(weather.rainIntensity * 0.95, weather.lightningRisk, Math.max(0, cloudFrac - 0.55) * 1.65),
      0,
      1
    );

    // Smooth atmospheric photography blend weights
    const nightW = clamp((-elev + 0.06) / 0.28, 0, 1);
    const goldenPeak = Math.max(0, 1 - Math.abs(elev - 0.08) / 0.24) * (1 - stormDrive * 0.65);
    const stormW = stormDrive * (1 - nightW * 0.55);
    const dayW = Math.max(0, 1 - nightW);

    // Base fallback sky gradient underneath photos
    const bgGrad = ctx.createLinearGradient(0, 0, 0, skyH);
    bgGrad.addColorStop(0, nightW > 0.5 ? '#070b18' : '#255a96');
    bgGrad.addColorStop(1, nightW > 0.5 ? '#152038' : '#96bde0');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, skyH + 10);

    // 1. Clear daytime sky photo
    this.drawSkyPhotoCover(ctx, this.assets.skyClearDay, width, skyH, dayW, this.skyDriftX);
    // 2. Golden hour warm sunset/sunrise photo
    this.drawSkyPhotoCover(ctx, this.assets.skyGoldenHour, width, skyH, goldenPeak, this.skyDriftX * 0.85);
    // 3. Moody storm / rain / overcast photo
    this.drawSkyPhotoCover(ctx, this.assets.skyStormRain, width, skyH, stormW, this.skyDriftX * 1.2);
    // 4. Deep starry night Milky Way photo
    this.drawSkyPhotoCover(ctx, this.assets.skyStarryNight, width, skyH, nightW, this.skyDriftX * 0.3);

    // Subtle cold winter silver tint during snowfall
    if (weather.snowIntensity > 0.05) {
      ctx.fillStyle = `rgba(216, 228, 240, ${weather.snowIntensity * 0.34})`;
      ctx.fillRect(0, 0, width, skyH + 10);
    }

    // Subtle sunlit atmospheric rays (god rays) piercing across fair-weather meadows
    if (weather.isDay && stormW < 0.35 && weather.rainIntensity < 0.1) {
      const sunX = width * (0.2 + weather.dayProgress * 0.6);
      const rayAlpha = (1 - stormW * 2.5) * (goldenPeak > 0.25 ? 0.16 : 0.09);
      const rayGrad = ctx.createRadialGradient(sunX, skyH * 0.22, 8, sunX, skyH * 0.45, width * 0.42);
      rayGrad.addColorStop(0, goldenPeak > 0.25 ? `rgba(255, 210, 140, ${rayAlpha})` : `rgba(255, 250, 225, ${rayAlpha})`);
      rayGrad.addColorStop(1, 'rgba(255, 240, 200, 0)');
      ctx.fillStyle = rayGrad;
      ctx.fillRect(0, 0, width, skyH + 10);
    }
  }

  private drawLightning(
    ctx: CanvasRenderingContext2D,
    width: number,
    skyH: number,
    dt: number,
    weather: WeatherState
  ): void {
    if (weather.lightningRisk > 0.25) {
      this.lightningCooldown -= dt;
      if (this.lightningCooldown <= 0) {
        this.lightningCooldown = 4.2 + Math.random() * 8.5;
        const startX = width * (0.16 + Math.random() * 0.68);
        const segs: LightningBolt['segments'] = [];
        let cx = startX;
        let cy = 0;
        const steps = 9;
        for (let s = 0; s < steps; s++) {
          const nx = cx + (Math.random() - 0.5) * 48;
          const ny = ((s + 1) / steps) * skyH * 0.96;
          segs.push({ x1: cx, y1: cy, x2: nx, y2: ny, width: 2.5 - s * 0.2 });
          if (s >= 2 && s <= 6 && Math.random() < 0.52) {
            const bx = nx + (Math.random() < 0.5 ? -1 : 1) * (20 + Math.random() * 34);
            const by = ny + 18 + Math.random() * 24;
            segs.push({ x1: nx, y1: ny, x2: bx, y2: by, width: 1.0 });
          }
          cx = nx;
          cy = ny;
        }
        this.lightning = { segments: segs, life: 0.26, maxLife: 0.26 };
      }
    }

    if (this.lightning) {
      this.lightning.life -= dt;
      const frac = Math.max(0, this.lightning.life / this.lightning.maxLife);
      ctx.fillStyle = `rgba(218, 236, 255, ${frac * 0.32})`;
      ctx.fillRect(0, 0, width, skyH);

      ctx.save();
      ctx.strokeStyle = `rgba(242, 249, 255, ${Math.min(1, frac * 1.5)})`;
      ctx.shadowColor = 'rgba(170, 212, 255, 0.95)';
      ctx.shadowBlur = 18;
      for (const seg of this.lightning.segments) {
        ctx.lineWidth = seg.width;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
      }
      ctx.restore();

      if (this.lightning.life <= 0) this.lightning = null;
    }
  }

  private drawMoundGrains(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState
  ): void {
    const dim = (weather.isDay ? 0.92 : 0.45) * (1 - weather.rainIntensity * 0.26);
    const grains = engine.terrain.moundGrains;
    if (grains.length === 0) return;

    // Soft ambient shadow at the base of the anthill crater mound
    const ent = engine.terrain.entrances[0];
    if (ent) {
      const mx = ent.x * scaleX;
      const my = (ent.y + 1) * scaleY;
      const sGrad = ctx.createRadialGradient(mx, my, 2, mx, my, 24 * scaleX);
      sGrad.addColorStop(0, 'rgba(18, 11, 6, 0.55)');
      sGrad.addColorStop(1, 'rgba(18, 11, 6, 0)');
      ctx.fillStyle = sGrad;
      ctx.fillRect(mx - 25 * scaleX, my - 10 * scaleY, 50 * scaleX, 16 * scaleY);
    }

    for (let i = 0; i < grains.length; i++) {
      const g = grains[i];
      const px = g.x * scaleX;
      const py = g.y * scaleY;
      const rad = Math.max(1.2, g.size * scaleX * 0.58);
      ctx.fillStyle = `rgb(${Math.round(g.r * dim)}, ${Math.round(g.g * dim)}, ${Math.round(g.b * dim)})`;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
      // Tiny micro-grain specular top fleck
      ctx.fillStyle = `rgba(255, 238, 210, ${0.14 * dim})`;
      ctx.fillRect(px - rad * 0.35, py - rad * 0.45, rad * 0.45, rad * 0.35);
    }
  }

  /**
   * Renders photorealistic studio-macro botanical grass, clover, and wildflower tufts
   * with multi-strip quadratic wind bending so the actual photographic blades curve
   * organically in real local gusts, shaded smoothly to match live sky lighting.
   */
  private drawGrassLayer(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState,
    activeWind: number,
    targetLayer: 0 | 1
  ): void {
    const daylight = weather.isDay
      ? 0.76 + clamp(weather.sunElevation, 0, 1) * 0.28 - weather.rainIntensity * 0.16
      : 0.29;
    const isGolden = weather.isDay && weather.sunElevation < 0.24 && weather.rainIntensity < 0.35;
    const snowFrost = clamp(weather.snowIntensity * 0.85 + (weather.temperatureC < 0 ? 0.25 : 0), 0, 1);

    // Precompute one shared filter per depth plane for 60 FPS performance
    const layerMult = targetLayer === 0 ? 0.84 : 1.02;
    const brightPct = Math.round(clamp(daylight * layerMult * 100, 26, 108));
    const satPct = weather.isDay
      ? isGolden
        ? 110
        : Math.round(98 - snowFrost * 24 + weather.rainIntensity * 12)
      : 56;
    const sepiaPct = isGolden ? 18 : 0;
    const hueDeg = !weather.isDay ? 14 : isGolden ? -6 : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = `brightness(${brightPct}%) saturate(${satPct}%) sepia(${sepiaPct}%) hue-rotate(${hueDeg}deg)`;

    const slices = 5;

    for (let i = 0; i < this.grassTufts.length; i++) {
      const tuft = this.grassTufts[i];
      if (tuft.layer !== targetLayer) continue;

      const sprite = this.assets.grassSprites[tuft.kind];
      if (!sprite || sprite.width === 0 || sprite.height === 0) continue;

      const groundY = engine.terrain.getSurfaceY(clamp(tuft.x, 0, GRID_W - 1));
      const baseX = tuft.x * scaleX;
      const baseY = (groundY + tuft.sinkY) * scaleY;

      const drawH = tuft.height * scaleY;
      const aspect = sprite.width / sprite.height;
      const drawW = drawH * aspect * tuft.widthScale;

      // Traveling sinusoidal wind gust wave across the meadow + rapid micro-flutter
      const gustPhase = this.time * (2.15 + Math.abs(activeWind) * 2.4) - tuft.x * 0.036 + tuft.phase;
      const wave = Math.sin(gustPhase) * (0.06 + Math.abs(activeWind) * 0.22);
      const microFlutter = Math.sin(gustPhase * 2.4 + 1.2) * Math.abs(activeWind) * 0.045;
      const totalBend = clamp(
        (tuft.baseLean + activeWind * 0.56 + wave + microFlutter) / tuft.stiffness,
        -0.88,
        0.88
      );

      // Draw photographic tuft in 5 horizontal slices with quadratically increasing bend from root (0) to tip (1)
      // so the real photographed blades curve naturally like living grass in the wind!
      const sw = sprite.width;
      const sh = sprite.height;
      const sliceSrcH = sh / slices;
      const sliceDstH = drawH / slices;
      const flip = tuft.flipX ? -1 : 1;

      for (let s = 0; s < slices; s++) {
        // fracFromBase: 0 at soil root -> 1 at grass tips
        const fracBottom = s / slices;
        const fracTop = (s + 1) / slices;
        const fracMid = (fracBottom + fracTop) * 0.5;

        const offsetXBottom = totalBend * drawH * 0.52 * (fracBottom * fracBottom);
        const offsetXTop = totalBend * drawH * 0.52 * (fracTop * fracTop);
        const localShear = (offsetXTop - offsetXBottom) / Math.max(1, sliceDstH);

        // Slight natural height compression when bent hard in high winds
        const squash = 1 - Math.abs(totalBend) * 0.1 * fracMid;
        const dstYBottom = baseY - fracBottom * drawH * squash;
        const dstH = sliceDstH * squash + 0.9; // +0.9px subpixel overlap eliminates any seam between slices
        const srcY = sh - (s + 1) * sliceSrcH;

        ctx.save();
        ctx.translate(baseX + offsetXBottom, dstYBottom);
        // Horizontal shear anchored at this slice's bottom edge (direction-consistent whether flipped or not)
        ctx.transform(flip, 0, -localShear, 1, 0, 0);
        ctx.drawImage(
          sprite,
          0,
          srcY,
          sw,
          sliceSrcH,
          -drawW * 0.5,
          -dstH,
          drawW,
          dstH
        );
        ctx.restore();
      }
    }

    ctx.filter = 'none';

    // Glistening raindrops clinging near foreground meadow blades during rain
    if (targetLayer === 1 && weather.rainIntensity > 0.25) {
      ctx.fillStyle = `rgba(224, 242, 255, ${(0.55 * weather.rainIntensity).toFixed(2)})`;
      for (let i = 0; i < this.grassTufts.length; i += 2) {
        const tuft = this.grassTufts[i];
        if (tuft.layer !== 1) continue;
        const groundY = engine.terrain.getSurfaceY(clamp(tuft.x, 0, GRID_W - 1));
        const dx = (tuft.x + Math.sin(tuft.phase) * 3.2) * scaleX;
        const dy = (groundY - tuft.height * 0.42) * scaleY;
        ctx.beginPath();
        ctx.arc(dx, dy, Math.max(1.2, scaleX * 0.36), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Soft cool frost sheen over upper grass tips when snowing
    if (targetLayer === 1 && snowFrost > 0.35) {
      const hY = (HORIZON_BASE_Y - 12) * scaleY;
      const frostGrad = ctx.createLinearGradient(0, hY - 10 * scaleY, 0, (HORIZON_BASE_Y + 3) * scaleY);
      frostGrad.addColorStop(0, `rgba(232, 242, 252, ${(snowFrost * 0.22).toFixed(2)})`);
      frostGrad.addColorStop(1, 'rgba(232, 242, 252, 0)');
      ctx.fillStyle = frostGrad;
      ctx.fillRect(0, hY - 10 * scaleY, GRID_W * scaleX, 25 * scaleY);
    }

    ctx.restore();
  }

  private drawHorizonOrganicBlend(
    ctx: CanvasRenderingContext2D,
    width: number,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine,
    weather: WeatherState
  ): void {
    // Soft mossy humus transition lip anchoring the grass bases cleanly onto the 8K soil cross-section
    const hY = (HORIZON_BASE_Y + 1) * scaleY;
    const lipGrad = ctx.createLinearGradient(0, hY - 6 * scaleY, 0, hY + 6 * scaleY);
    const alpha = weather.isDay ? 0.36 : 0.52;
    lipGrad.addColorStop(0, 'rgba(18, 22, 12, 0)');
    lipGrad.addColorStop(0.5, `rgba(22, 16, 10, ${alpha})`);
    lipGrad.addColorStop(1, 'rgba(22, 16, 10, 0)');
    ctx.fillStyle = lipGrad;
    ctx.fillRect(0, hY - 6 * scaleY, width, 12 * scaleY);

    // Subtle snow blanket dusting along the ground horizon during snowfall
    if (weather.snowIntensity > 0.15) {
      ctx.save();
      ctx.strokeStyle = `rgba(236, 244, 252, ${weather.snowIntensity * 0.68})`;
      ctx.lineWidth = Math.max(2, scaleY * 1.4);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let gx = 0; gx < GRID_W; gx += 4) {
        const px = gx * scaleX;
        const py = engine.terrain.getSurfaceY(gx) * scaleY;
        if (gx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawRoots(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < engine.terrain.roots.length; i++) {
      const root = engine.terrain.roots[i];
      ctx.strokeStyle = `rgba(188, 160, 118, ${root.alpha})`;
      ctx.lineWidth = root.thickness * Math.max(0.65, scaleX * 0.32);
      ctx.beginPath();
      for (let p = 0; p < root.points.length; p++) {
        const pt = root.points[p];
        if (p === 0) ctx.moveTo(pt.x * scaleX, pt.y * scaleY);
        else ctx.lineTo(pt.x * scaleX, pt.y * scaleY);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPheromones(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine
  ): void {
    const t = engine.terrain;
    const cellW = scaleX * 2;
    const cellH = scaleY * 2;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let py = 0; py < t.pH; py++) {
      for (let px = 0; px < t.pW; px++) {
        const idx = py * t.pW + px;
        const fp = t.foodPheromone[idx];
        if (fp > 0.04) {
          ctx.fillStyle = `rgba(255, 194, 62, ${Math.min(0.58, fp * 0.52)})`;
          ctx.beginPath();
          ctx.arc((px + 0.5) * cellW, (py + 0.5) * cellH, cellW * 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
        const dp = t.digPheromone[idx];
        if (dp > 0.08) {
          ctx.fillStyle = `rgba(88, 198, 242, ${Math.min(0.32, dp * 0.25)})`;
          ctx.beginPath();
          ctx.arc((px + 0.5) * cellW, (py + 0.5) * cellH, cellW * 0.75, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  private drawStoredFood(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine
  ): void {
    for (let i = 0; i < engine.storedFood.length; i++) {
      const item = engine.storedFood[i];
      const x = item.x * scaleX;
      const y = item.y * scaleY;
      const r = Math.max(2.0, scaleX * 1.0);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(x + 0.6, y + 1.0, r * 1.15, r * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = this.getFoodColor(item.kind);
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.15, r * 0.78, (i % 5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 245, 0.34)';
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.2, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawBrood(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    brood: BroodItem[]
  ): void {
    for (let i = 0; i < brood.length; i++) {
      const b = brood[i];
      const x = b.x * scaleX;
      const y = b.y * scaleY;

      // Contact shadow on chamber floor
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(x + 0.6, y + 1.1, scaleX * 1.0, scaleY * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      if (b.stage === 'egg') {
        const g = ctx.createRadialGradient(x - 0.5, y - 0.5, 0.2, x, y, scaleX * 0.85);
        g.addColorStop(0, 'rgba(255, 253, 246, 0.98)');
        g.addColorStop(1, 'rgba(218, 210, 188, 0.92)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(x, y, scaleX * 0.72, scaleY * 0.46, 0.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.stage === 'larva') {
        const g = ctx.createRadialGradient(x - 0.6, y - 0.7, 0.3, x, y, scaleX * 1.3);
        g.addColorStop(0, 'rgba(252, 244, 224, 0.96)');
        g.addColorStop(0.7, 'rgba(226, 208, 174, 0.95)');
        g.addColorStop(1, 'rgba(176, 152, 118, 0.92)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(x, y, scaleX * 1.18, scaleY * 0.68, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(166, 142, 108, 0.48)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
      } else {
        // Woven silky cocoon pupa
        const g = ctx.createRadialGradient(x - 0.7, y - 0.8, 0.4, x, y, scaleX * 1.45);
        g.addColorStop(0, 'rgba(238, 218, 178, 0.98)');
        g.addColorStop(0.75, 'rgba(192, 166, 122, 0.95)');
        g.addColorStop(1, 'rgba(138, 114, 78, 0.94)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(x, y, scaleX * 1.35, scaleY * 0.76, 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawSurfaceFoods(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    foods: SurfaceFood[],
    weather: WeatherState
  ): void {
    const daylight = weather.isDay
      ? 0.86 + clamp(weather.sunElevation, 0, 1) * 0.22 - weather.rainIntensity * 0.16
      : 0.44;
    const isGolden = weather.isDay && weather.sunElevation < 0.24 && weather.rainIntensity < 0.35;

    for (let i = 0; i < foods.length; i++) {
      const f = foods[i];
      const fracLeft = clamp(f.amount / Math.max(1, f.maxAmount), 0.1, 1);
      const scaleRatio = 0.42 + fracLeft * 0.58;
      const fallHeight = Math.max(0, -f.fallOffsetY);
      const airFactor = clamp(1 - fallHeight / 34, 0.18, 1);

      const groundX = f.x * scaleX;
      const groundY = f.y * scaleY;
      const drawY = (f.y + f.fallOffsetY) * scaleY;

      const sprite = this.assets.foodSprites[f.kind];

      ctx.save();

      // Natural diffused ground contact shadow that tightens & darkens as falling food lands in the grass
      const shadowRx = f.radius * scaleRatio * scaleX * (1.28 - airFactor * 0.14);
      const shadowRy = Math.max(1.8, f.radius * scaleRatio * scaleY * 0.46);
      ctx.fillStyle = `rgba(8, 10, 6, ${(0.52 * airFactor * (weather.isDay ? 1 : 0.72)).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(groundX + 1.2, groundY + 1.4, shadowRx, shadowRy, 0, 0, Math.PI * 2);
      ctx.fill();

      if (sprite && sprite.width > 0 && sprite.height > 0) {
        // Aspect-preserving macro sizing nestled naturally among the grass blades
        const kindScale =
          f.kind === 'apple'
            ? 2.85
            : f.kind === 'crumb'
            ? 2.65
            : f.kind === 'berry'
            ? 2.55
            : 2.35;
        const maxDimPx = Math.max(10, f.radius * scaleRatio * kindScale * ((scaleX + scaleY) * 0.5));
        const aspect = sprite.width / sprite.height;
        const drawW = aspect >= 1 ? maxDimPx : maxDimPx * aspect;
        const drawH = aspect >= 1 ? maxDimPx / aspect : maxDimPx;

        // Anchor bottom of food morsel slightly into the turf so foreground grass wraps over its base
        const centerY = drawY - drawH * 0.36;

        ctx.translate(groundX, centerY);
        ctx.rotate(f.rotation + fallHeight * 0.015);

        // Subtle organic bite erosion clipping as foragers chew away at the edges
        if (fracLeft < 0.85) {
          const biteR = Math.max(drawW, drawH) * 0.56;
          ctx.beginPath();
          const notches = 14;
          for (let n = 0; n <= notches; n++) {
            const ang = (n / notches) * Math.PI * 2;
            const nibble =
              (1 - fracLeft) * 0.24 * Math.sin(ang * 3 + f.id * 1.7) +
              (1 - fracLeft) * 0.14 * Math.cos(ang * 5 - f.id);
            const r = biteR * (1 - Math.max(0, nibble));
            const px = Math.cos(ang) * r;
            const py = Math.sin(ang) * r;
            if (n === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.clip();
        }

        // Match real-time ambient sky lighting (daylight, golden hour warmth, rain overcast, or moonlit night)
        const brightPct = Math.round(clamp(daylight * 100, 38, 108));
        const satPct = weather.isDay ? (isGolden ? 112 : 100) : 64;
        const sepiaPct = isGolden ? 14 : 0;
        ctx.filter = `brightness(${brightPct}%) saturate(${satPct}%) sepia(${sepiaPct}%)`;

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sprite, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        ctx.filter = 'none';

        // Soft cool moonlight / rain wetness rim integration
        if (!weather.isDay) {
          ctx.globalCompositeOperation = 'source-atop';
          ctx.fillStyle = 'rgba(26, 42, 74, 0.26)';
          ctx.fillRect(-drawW * 0.5, -drawH * 0.5, drawW, drawH);
        } else if (weather.rainIntensity > 0.25) {
          ctx.fillStyle = `rgba(235, 246, 255, ${(weather.rainIntensity * 0.28).toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(-drawW * 0.16, -drawH * 0.22, drawW * 0.14, drawH * 0.08, -0.35, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Graceful fallback only while macro food PNGs/JPGs decode or for translucent honeydew
        const dim = weather.isDay ? 1 : 0.52;
        const rx = f.radius * scaleRatio * scaleX * 1.04;
        const ry = f.radius * scaleRatio * scaleY * 0.78;
        const cy = drawY - ry * 0.45;
        const hg = ctx.createRadialGradient(groundX - rx * 0.25, cy - ry * 0.32, 0.8, groundX, cy, rx * 1.12);
        hg.addColorStop(0, `rgba(255, 248, 192, ${0.92 * dim})`);
        hg.addColorStop(0.5, `rgba(224, 158, 32, ${0.88 * dim})`);
        hg.addColorStop(1, `rgba(132, 72, 14, ${0.84 * dim})`);
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.ellipse(groundX, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private getFoodColor(kind: FoodKind): string {
    switch (kind) {
      case 'apple':
        return '#f2e6b4';
      case 'berry':
        return '#9e2652';
      case 'crumb':
        return '#deb268';
      case 'seed':
        return '#ccc4ae';
      case 'honeydew':
        return '#ebb02a';
    }
  }

  /**
   * National Geographic Macro-Photorealistic Articulated Ant & Queen Renderer:
   * - Soft diffused backwall/ground cast shadow
   * - Tapered 3-segment insect legs (femur -> tibia -> tarsus) with translucent mahogany knee joints
   * - Biomechanical alternating tripod gait + natural walking yaw micro-sway
   * - Glossy 3D sculpted chitin exoskeleton with curved studio-glass specular catchlights & subsurface amber rim
   * - Queen physogastric gaster with 4 overlapping tergites & gentle abdominal breathing pulse
   */
  private drawPhotorealAnt(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    ant: AntAgent
  ): void {
    const x = ant.x * scaleX;
    const y = ant.y * scaleY;
    const isQueen = ant.role === 'queen';
    // Slightly fuller macro scale so every chitin catchlight, leg segment, and mandible reads crisply on 4K TVs
    const unit = (scaleX + scaleY) * 0.54 * ant.sizeScale;

    // Newly eclosed callow workers (<45s) glow pale translucent amber, darkening to rich mahogany-obsidian
    const mat = clamp(ant.ageSeconds / 45, 0, 1);
    const chitinCoreR = isQueen ? 34 : Math.round(lerp(156, 44, mat));
    const chitinCoreG = isQueen ? 14 : Math.round(lerp(92, 18, mat));
    const chitinCoreB = isQueen ? 9 : Math.round(lerp(36, 10, mat));

    const chitinAmberR = isQueen ? 128 : Math.round(lerp(222, 118, mat));
    const chitinAmberG = isQueen ? 58 : Math.round(lerp(152, 54, mat));
    const chitinAmberB = isQueen ? 26 : Math.round(lerp(66, 22, mat));

    const legDark = `rgb(${Math.round(chitinCoreR * 0.9)}, ${Math.round(chitinCoreG * 0.85)}, ${Math.round(
      chitinCoreB * 0.85
    )})`;
    const legJoint = `rgb(${chitinAmberR}, ${chitinAmberG}, ${chitinAmberB})`;

    // Subtle natural walking sway (yaw) while moving
    const isMoving = ant.task !== 'queen_rest' && ant.task !== 'queen_lay' && ant.task !== 'trophallaxis';
    const bodySway = isMoving ? Math.sin(ant.gaitPhase) * (isQueen ? 0.015 : 0.038) : 0;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ant.angle + bodySway);

    // 1. Soft diffused ambient occlusion cast shadow on tunnel back-wall / soil surface
    ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
    ctx.beginPath();
    ctx.ellipse(-unit * 0.15, unit * 0.52, unit * (isQueen ? 2.55 : 2.15), unit * (isQueen ? 1.05 : 0.78), 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 6 Tapered 3-Segment Articulated Insect Legs (Femur -> Tibia -> Tarsus)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const legMounts = [
      { ox: 0.48, femurX: 0.54, kneeY: 0.62, tibiaX: 1.06, footY: 1.48, phaseOffset: 0 },
      { ox: 0.04, femurX: -0.06, kneeY: 0.68, tibiaX: -0.14, footY: 1.62, phaseOffset: Math.PI },
      { ox: -0.36, femurX: -0.62, kneeY: 0.72, tibiaX: -1.32, footY: 1.72, phaseOffset: 0 },
    ];

    for (let p = 0; p < 3; p++) {
      const m = legMounts[p];
      for (const side of [-1, 1] as const) {
        const tripod = ant.gaitPhase + m.phaseOffset + (side === 1 ? Math.PI : 0);
        const swing = isMoving ? Math.sin(tripod) * 0.42 : 0;
        const lift = isMoving ? Math.max(0, Math.cos(tripod)) * 0.12 : 0;

        const sx = m.ox * unit;
        const sy = side * unit * 0.22;
        const kx = (m.ox + m.femurX + swing * 0.42) * unit;
        const ky = side * (m.kneeY - lift) * unit;
        const fx = (m.ox + m.tibiaX + swing) * unit;
        const fy = side * (m.footY - lift * 0.5) * unit;
        const tx = fx + (m.tibiaX >= 0 ? 0.18 : -0.16) * unit;
        const ty = fy + side * 0.12 * unit;

        // Thicker muscular femur (warm chestnut-mahogany)
        ctx.strokeStyle = legJoint;
        ctx.lineWidth = Math.max(1.0, unit * 0.21);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(kx, ky);
        ctx.stroke();

        // Slender dark tibia + delicate tarsus foot
        ctx.strokeStyle = legDark;
        ctx.lineWidth = Math.max(0.75, unit * 0.13);
        ctx.beginPath();
        ctx.moveTo(kx, ky);
        ctx.lineTo(fx, fy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }

    // 3. Gaster (3D Sculpted Glossy Segmented Abdomen)
    const breathe = isQueen ? 1 + Math.sin(this.time * 2.1) * 0.032 : 1;
    const gasterLen = (isQueen ? 1.72 : 1.08 + ant.cropFood * 0.18) * unit * breathe;
    const gasterRad = (isQueen ? 0.98 : 0.65 + ant.cropFood * 0.13) * unit * breathe;
    const gasterX = -(isQueen ? 1.68 : 1.32) * unit;

    const gGrad = ctx.createRadialGradient(
      gasterX + gasterLen * 0.22,
      -gasterRad * 0.36,
      unit * 0.08,
      gasterX,
      0,
      gasterLen * 1.15
    );
    gGrad.addColorStop(0, `rgb(${chitinAmberR}, ${chitinAmberG}, ${chitinAmberB})`);
    gGrad.addColorStop(0.45, `rgb(${chitinCoreR}, ${chitinCoreG}, ${chitinCoreB})`);
    gGrad.addColorStop(0.88, 'rgb(14, 6, 4)');
    gGrad.addColorStop(1, `rgba(${chitinAmberR}, ${chitinAmberG}, ${chitinAmberB}, 0.72)`); // subsurface rim
    ctx.fillStyle = gGrad;
    ctx.beginPath();
    ctx.ellipse(gasterX, 0, gasterLen, gasterRad, 0, 0, Math.PI * 2);
    ctx.fill();

    // Overlapping chitin tergite bands (4 pronounced lustrous bands on Queen, 2 subtle on workers)
    const bands = isQueen ? [-0.58, -0.22, 0.14, 0.48] : [-0.28, 0.22];
    ctx.strokeStyle = isQueen ? 'rgba(208, 132, 68, 0.44)' : 'rgba(176, 102, 52, 0.25)';
    ctx.lineWidth = Math.max(0.75, unit * (isQueen ? 0.12 : 0.08));
    for (let b = 0; b < bands.length; b++) {
      const bx = gasterX + bands[b] * gasterLen;
      const halfSpan = gasterRad * Math.sqrt(Math.max(0.15, 1 - bands[b] * bands[b])) * 0.88;
      ctx.beginPath();
      ctx.moveTo(bx, -halfSpan);
      ctx.quadraticCurveTo(bx - unit * 0.16, 0, bx, halfSpan);
      ctx.stroke();
    }

    // Crisp glossy macro catchlight reflection on gaster upper dome
    ctx.fillStyle = isQueen ? 'rgba(255, 240, 222, 0.46)' : 'rgba(255, 238, 218, 0.36)';
    ctx.beginPath();
    ctx.ellipse(
      gasterX + gasterLen * 0.14,
      -gasterRad * 0.4,
      gasterLen * 0.46,
      gasterRad * 0.2,
      -0.08,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // 4. Petiole (narrow articulated waist node)
    ctx.fillStyle = `rgb(${chitinAmberR}, ${chitinAmberG}, ${chitinAmberB})`;
    ctx.beginPath();
    ctx.ellipse(-0.48 * unit, 0, unit * 0.24, unit * 0.19, 0, 0, Math.PI * 2);
    ctx.fill();

    // 5. Thorax / Alitrunk (muscular sculpted segment — broader & elevated on Queen)
    const thoraxRx = (isQueen ? 0.92 : 0.68) * unit;
    const thoraxRy = (isQueen ? 0.62 : 0.4) * unit;
    const tGrad = ctx.createRadialGradient(0.28 * unit, -thoraxRy * 0.35, 0.1, 0.18 * unit, 0, thoraxRx * 1.15);
    tGrad.addColorStop(0, `rgb(${Math.min(255, chitinAmberR + 18)}, ${Math.min(255, chitinAmberG + 14)}, ${chitinAmberB + 8})`);
    tGrad.addColorStop(0.65, `rgb(${chitinCoreR + 10}, ${chitinCoreG + 5}, ${chitinCoreB + 3})`);
    tGrad.addColorStop(1, 'rgb(18, 8, 5)');
    ctx.fillStyle = tGrad;
    ctx.beginPath();
    ctx.ellipse(0.18 * unit, 0, thoraxRx, thoraxRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // Specular catchlight on thorax dome
    ctx.fillStyle = 'rgba(255, 240, 220, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0.26 * unit, -thoraxRy * 0.38, thoraxRx * 0.45, thoraxRy * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();

    // 6. Head Capsule (glossy dark chitin with compound eyes)
    const headX = (isQueen ? 1.24 : 1.06) * unit;
    const headRx = (isQueen ? 0.6 : 0.54) * unit;
    const headRy = (isQueen ? 0.56 : 0.48) * unit;
    const hGrad = ctx.createRadialGradient(
      headX + headRx * 0.1,
      -headRy * 0.32,
      0.1,
      headX,
      0,
      headRx * 1.18
    );
    hGrad.addColorStop(0, `rgb(${chitinAmberR}, ${chitinAmberG}, ${chitinAmberB})`);
    hGrad.addColorStop(0.55, `rgb(${chitinCoreR}, ${chitinCoreG}, ${chitinCoreB})`);
    hGrad.addColorStop(1, 'rgb(12, 5, 4)');
    ctx.fillStyle = hGrad;
    ctx.beginPath();
    ctx.ellipse(headX, 0, headRx, headRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glossy black compound eyes with pinpoint white specular glint
    for (const side of [-1, 1] as const) {
      const ex = headX + headRx * 0.14;
      const ey = side * headRy * 0.58;
      ctx.fillStyle = 'rgb(8, 6, 6)';
      ctx.beginPath();
      ctx.ellipse(ex, ey, unit * 0.16, unit * 0.12, side * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(ex + unit * 0.04, ey - unit * 0.03, unit * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. Animated Serrated Mandibles (pinching actively during digging/carrying)
    const bitePulse = ant.task === 'digging' ? Math.abs(Math.sin(this.time * 14)) * 0.28 : 0;
    const mandibleOpen = (ant.carrying !== 'none' ? 0.42 : 0.16) + bitePulse;
    ctx.strokeStyle = legJoint;
    ctx.lineWidth = Math.max(0.85, unit * 0.17);
    for (const side of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(headX + headRx * 0.72, side * headRy * 0.34);
      ctx.quadraticCurveTo(
        headX + headRx * 1.38,
        side * headRy * (0.42 + mandibleOpen),
        headX + headRx * 1.56,
        side * headRy * (0.06 + mandibleOpen * 0.55)
      );
      ctx.stroke();
    }

    // 8. Jointed Geniculate Sweeping Antennae (scape + agile sensory funiculus)
    ctx.strokeStyle = legDark;
    ctx.lineWidth = Math.max(0.65, unit * 0.11);
    for (const side of [-1, 1] as const) {
      const sweep = Math.sin(ant.antennaPhase + (side === 1 ? 1.55 : 0)) * 0.32;
      const tipWhip = Math.cos(ant.antennaPhase * 1.35 + (side === 1 ? 0.6 : 2.2)) * 0.2;
      const baseX = headX + headRx * 0.58;
      const baseY = side * headRy * 0.3;
      const elbowX = baseX + unit * 0.68;
      const elbowY = side * (unit * 0.58 + sweep * unit * 0.36);
      const tipX = elbowX + unit * (0.82 + tipWhip * 0.25);
      const tipY = side * (unit * 0.96 + (sweep + tipWhip) * unit * 0.55);

      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.lineTo(elbowX, elbowY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
    }

    // 9. Carried Payloads (soil grain, harvested food morsel, or pearlescent egg)
    if (ant.carrying === 'dirt') {
      const col = ant.carryingDirtColor ?? [144, 98, 60];
      const dx = headX + headRx * 1.55;
      ctx.fillStyle = `rgb(${col[0]}, ${col[1]}, ${col[2]})`;
      ctx.beginPath();
      ctx.arc(dx, 0, unit * 0.46, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 240, 215, 0.28)';
      ctx.beginPath();
      ctx.arc(dx - unit * 0.12, -unit * 0.14, unit * 0.16, 0, Math.PI * 2);
      ctx.fill();
    } else if (ant.carrying === 'food') {
      const fx = headX + headRx * 1.58;
      ctx.fillStyle = this.getFoodColor(ant.carryingFoodKind ?? 'crumb');
      ctx.beginPath();
      ctx.ellipse(fx, 0, unit * 0.58, unit * 0.44, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 245, 0.38)';
      ctx.beginPath();
      ctx.arc(fx - unit * 0.12, -unit * 0.12, unit * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawParticlesAndPulses(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine
  ): void {
    for (let i = 0; i < engine.dirtParticles.length; i++) {
      const p = engine.dirtParticles[i];
      const a = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${a})`;
      ctx.beginPath();
      ctx.arc(p.x * scaleX, p.y * scaleY, Math.max(1.2, scaleX * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < engine.pulses.length; i++) {
      const pu = engine.pulses[i];
      const a = clamp(pu.life / pu.maxLife, 0, 1);
      const r = (1.6 + (1 - a) * 2.2) * scaleX * 0.55;
      const g = ctx.createRadialGradient(pu.x * scaleX, pu.y * scaleY, 0.2, pu.x * scaleX, pu.y * scaleY, r);
      g.addColorStop(0, `rgba(255, 226, 130, ${a * 0.9})`);
      g.addColorStop(1, 'rgba(246, 182, 54, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pu.x * scaleX, pu.y * scaleY, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawWeatherOptics(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    scaleX: number,
    scaleY: number,
    skyH: number,
    dt: number,
    engine: ColonyEngine,
    weather: WeatherState,
    activeWind: number
  ): void {
    // 1. Atmospheric rolling fog / low horizon mist
    if (weather.fogDensity > 0.08) {
      const mistGrad = ctx.createLinearGradient(0, skyH * 0.45, 0, skyH + 22 * scaleY);
      const col = weather.isDay ? '224, 232, 240' : '54, 68, 86';
      mistGrad.addColorStop(0, `rgba(${col}, 0)`);
      mistGrad.addColorStop(0.55, `rgba(${col}, ${weather.fogDensity * 0.42})`);
      mistGrad.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = mistGrad;
      ctx.fillRect(0, skyH * 0.45, width, skyH * 0.72);
    }

    // 2. Multi-depth cinematic rain streaks + foreground bokeh drops + crown splashes + glass condensation beads!
    if (weather.rainIntensity > 0.04) {
      const activeDrops = Math.min(
        this.rainDrops.length,
        Math.round(weather.rainIntensity * this.rainDrops.length)
      );
      const slantX = activeWind * 0.34;

      for (let i = 0; i < activeDrops; i++) {
        const d = this.rainDrops[i];
        d.y += d.speed * (1.25 + weather.rainIntensity * 0.95) * dt;
        d.x += slantX * d.speed * dt;

        if (d.x > 1.06) d.x -= 1.12;
        if (d.x < -0.06) d.x += 1.12;

        const px = d.x * width;
        const groundY = engine.terrain.getSurfaceY(d.x * GRID_W) * scaleY;
        const py = d.y * (skyH + 20);

        if (py >= groundY) {
          if (this.splashes.length < 56 && Math.random() < 0.48) {
            this.splashes.push({
              x: px,
              y: groundY,
              life: 0.24,
              maxLife: 0.24,
              radius: 2.8 + Math.random() * 5.2,
            });
          }
          d.y = -Math.random() * 0.24;
          d.x = Math.random();
          continue;
        }

        const len = d.length * d.depth * (0.8 + weather.rainIntensity * 0.6);
        const alpha = (weather.isDay ? 0.5 : 0.38) * (0.45 + d.depth * 0.55);
        ctx.strokeStyle = weather.isDay
          ? `rgba(220, 236, 252, ${alpha})`
          : `rgba(170, 200, 232, ${alpha})`;
        ctx.lineWidth = d.depth > 0.85 ? 1.85 : 1.05;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - slantX * len * 1.45, py - len);
        ctx.stroke();
      }

      // Surface rain splash crowns
      ctx.strokeStyle = weather.isDay ? 'rgba(228, 244, 255, 0.58)' : 'rgba(182, 210, 238, 0.45)';
      ctx.lineWidth = 1.05;
      for (let i = this.splashes.length - 1; i >= 0; i--) {
        const s = this.splashes[i];
        s.life -= dt;
        if (s.life <= 0) {
          this.splashes.splice(i, 1);
          continue;
        }
        const prog = 1 - s.life / s.maxLife;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, s.radius * prog, s.radius * 0.36 * prog, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
      }

      // Photorealistic rain beads slowly trickling down the front terrarium glass pane!
      if (weather.rainIntensity > 0.35) {
        const beadStrength = clamp((weather.rainIntensity - 0.35) / 0.65, 0, 1);
        for (let i = 0; i < this.glassBeads.length; i++) {
          const gb = this.glassBeads[i];
          gb.y += gb.speed * beadStrength * dt;
          if (gb.y > 0.99) {
            gb.y = 0.24 + Math.random() * 0.1;
            gb.x = Math.random();
          }
          const bx = gb.x * width;
          const by = gb.y * height;
          ctx.fillStyle = `rgba(218, 235, 250, ${gb.alpha * beadStrength})`;
          ctx.beginPath();
          ctx.ellipse(bx, by, gb.radius * 0.82, gb.radius * 1.15, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(255, 255, 255, ${gb.alpha * beadStrength * 1.4})`;
          ctx.beginPath();
          ctx.arc(bx - gb.radius * 0.25, by - gb.radius * 0.35, gb.radius * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 3. Soft bokeh snowflakes drifting in wind gusts
    if (weather.snowIntensity > 0.04) {
      const count = Math.min(
        this.snowFlakes.length,
        Math.round(weather.snowIntensity * this.snowFlakes.length)
      );
      for (let i = 0; i < count; i++) {
        const sf = this.snowFlakes[i];
        sf.y += sf.speed * (0.72 + weather.snowIntensity * 0.58) * dt;
        sf.x += (activeWind * 0.15 + Math.sin(this.time * 1.9 + sf.phase) * 0.025) * dt;
        if (sf.x > 1.04) sf.x -= 1.08;
        if (sf.x < -0.04) sf.x += 1.08;
        const groundNorm = (engine.terrain.getSurfaceY(sf.x * GRID_W) * scaleY) / (skyH + 22);
        if (sf.y > groundNorm) {
          sf.y = -0.05;
          sf.x = Math.random();
        }
        const sx = sf.x * width;
        const sy = sf.y * (skyH + 22);
        const sg = ctx.createRadialGradient(sx, sy, 0.2, sx, sy, sf.size * sf.depth * 1.4);
        sg.addColorStop(0, `rgba(250, 253, 255, ${0.9 * sf.depth})`);
        sg.addColorStop(1, 'rgba(240, 248, 255, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sx, sy, sf.size * sf.depth * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Sunlit golden bokeh pollen / wind motes
    if (weather.rainIntensity < 0.25 && weather.snowIntensity < 0.2) {
      const moteAlphaBase = weather.isDay ? 0.65 : 0.16;
      for (let i = 0; i < this.windMotes.length; i++) {
        const m = this.windMotes[i];
        m.x += (activeWind * 0.068 + 0.009) * dt;
        m.y += Math.sin(this.time * 1.4 + m.phase) * 0.02 * dt;
        if (m.x > 1.02) m.x = -0.02;
        if (m.x < -0.02) m.x = 1.02;
        if (m.y < 0.14) m.y = 0.86;
        if (m.y > 0.96) m.y = 0.24;
        const mx = m.x * width;
        const my = m.y * skyH;
        const mg = ctx.createRadialGradient(mx, my, 0.2, mx, my, m.size * 1.8);
        mg.addColorStop(0, `rgba(255, 250, 220, ${m.alpha * moteAlphaBase})`);
        mg.addColorStop(1, 'rgba(255, 240, 185, 0)');
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(mx, my, m.size * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawChamberLabels(
    ctx: CanvasRenderingContext2D,
    scaleX: number,
    scaleY: number,
    engine: ColonyEngine
  ): void {
    const names: Record<string, string> = {
      royal: 'Royal Chamber',
      nursery: 'Brood Nursery',
      granary: 'Granary',
      vestibule: 'Vestibule',
      gallery: 'Gallery',
    };
    ctx.save();
    ctx.font = '500 12px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    for (const c of engine.terrain.chambers) {
      if (c.kind === 'gallery') continue;
      const x = c.cx * scaleX;
      const y = (c.cy - c.ry - 2.4) * scaleY;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
      ctx.fillText(names[c.kind] ?? c.kind, x + 1, y + 1);
      ctx.fillStyle = 'rgba(248, 240, 224, 0.9)';
      ctx.fillText(names[c.kind] ?? c.kind, x, y);
    }
    ctx.restore();
  }

  private drawGlassLightingOverlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    skyH: number,
    weather: WeatherState
  ): void {
    // Museum terrarium subtle diagonal anti-reflective glass sheen & cinematic edge vignette
    const glassSheen = ctx.createLinearGradient(0, skyH, width * 0.6, height);
    const sheenAlpha = weather.isDay ? 0.055 : 0.025;
    glassSheen.addColorStop(0, `rgba(255, 252, 244, ${sheenAlpha})`);
    glassSheen.addColorStop(0.28, 'rgba(255, 255, 255, 0)');
    glassSheen.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
    ctx.fillStyle = glassSheen;
    ctx.fillRect(0, skyH, width, height - skyH);

    // Subtle dark museum-glass side vignettes for rich 4K TV contrast
    const leftEdge = ctx.createLinearGradient(0, 0, width * 0.045, 0);
    leftEdge.addColorStop(0, 'rgba(0, 0, 0, 0.36)');
    leftEdge.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = leftEdge;
    ctx.fillRect(0, skyH - 6, width * 0.045, height - skyH + 6);

    const rightEdge = ctx.createLinearGradient(width, 0, width * 0.955, 0);
    rightEdge.addColorStop(0, 'rgba(0, 0, 0, 0.36)');
    rightEdge.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rightEdge;
    ctx.fillRect(width * 0.955, skyH - 6, width * 0.045, height - skyH + 6);

    // Soft top-edge sky scrim supporting crisp frameless weather typography without boxing the sky
    const topScrim = ctx.createLinearGradient(0, 0, 0, skyH * 0.58);
    topScrim.addColorStop(0, 'rgba(4, 8, 16, 0.52)');
    topScrim.addColorStop(0.55, 'rgba(4, 8, 16, 0.2)');
    topScrim.addColorStop(1, 'rgba(4, 8, 16, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, width, skyH * 0.58);
  }
}
