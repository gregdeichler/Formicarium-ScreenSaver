import { ChamberInfo, SoilMaterial } from '../types/simulation';

export const GRID_W = 480;
export const GRID_H = 270;
export const HORIZON_BASE_Y = 69; // ~25.5% from top (top 1/4 = weather sky)

export interface RootStrand {
  points: Array<{ x: number; y: number }>;
  thickness: number;
  alpha: number;
}

export interface TunnelTip {
  x: number;
  y: number;
  angle: number; // radians
  radius: number;
  stepsRemaining: number;
  kind: 'shaft' | 'branch' | 'chamber_seed';
}

export interface EntrancePoint {
  x: number;
  y: number;
  pluggedAmount: number; // 0..1 during heavy rain
}

export interface MoundGrain {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  size: number;
}

// Fast deterministic 2D hash noise
function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, scale: number, seed: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export class FormicariumTerrain {
  public readonly width = GRID_W;
  public readonly height = GRID_H;
  public readonly size = GRID_W * GRID_H;

  public materials: Uint8Array;
  public baseR: Uint8Array;
  public baseG: Uint8Array;
  public baseB: Uint8Array;
  public moisture: Float32Array;
  public surfaceY: Int16Array; // column-wise ground Y (including mound)
  public baseSurfaceY: Int16Array; // original ground Y before mound

  // Pheromone grids (half-resolution 240x135 for ultra-fast diffusion)
  public readonly pW = GRID_W >> 1;
  public readonly pH = GRID_H >> 1;
  public foodPheromone: Float32Array;
  public homePheromone: Float32Array;
  public digPheromone: Float32Array;

  public chambers: ChamberInfo[] = [];
  public entrances: EntrancePoint[] = [];
  public tunnelTips: TunnelTip[] = [];
  public roots: RootStrand[] = [];
  public moundGrains: MoundGrain[] = [];
  public excavatedCount = 0;

  // Mask & relief bitmaps for crisp photorealistic compositing
  // maskCanvas: alpha=255 where foreground solid soil exists, alpha=0 where AIR or TUNNEL exists (smooth organic edges!)
  public maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;
  private maskImageData: ImageData;

  // moistureCanvas: dark wet-earth overlay driven by live rain percolation
  public moistureCanvas: HTMLCanvasElement;
  private moistureCtx: CanvasRenderingContext2D;
  private moistureImageData: ImageData;

  // Fallback procedural bitmap if image assets are still loading
  public canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private imageData: ImageData;

  public revision = 1;
  private dirty = true;
  private dirtyMinX = 0;
  private dirtyMinY = 0;
  private dirtyMaxX = GRID_W - 1;
  private dirtyMaxY = GRID_H - 1;
  private seed: number;

  constructor(seed = 1337) {
    this.seed = seed;
    this.materials = new Uint8Array(this.size);
    this.baseR = new Uint8Array(this.size);
    this.baseG = new Uint8Array(this.size);
    this.baseB = new Uint8Array(this.size);
    this.moisture = new Float32Array(this.size);
    this.surfaceY = new Int16Array(this.width);
    this.baseSurfaceY = new Int16Array(this.width);

    const pSize = this.pW * this.pH;
    this.foodPheromone = new Float32Array(pSize);
    this.homePheromone = new Float32Array(pSize);
    this.digPheromone = new Float32Array(pSize);

    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = this.width;
    this.maskCanvas.height = this.height;
    const mCtx = this.maskCanvas.getContext('2d');
    if (!mCtx) throw new Error('Could not initialize terrain mask canvas');
    this.maskCtx = mCtx;
    this.maskImageData = mCtx.createImageData(this.width, this.height);

    this.moistureCanvas = document.createElement('canvas');
    this.moistureCanvas.width = this.width;
    this.moistureCanvas.height = this.height;
    const wCtx = this.moistureCanvas.getContext('2d');
    if (!wCtx) throw new Error('Could not initialize moisture canvas');
    this.moistureCtx = wCtx;
    this.moistureImageData = wCtx.createImageData(this.width, this.height);

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize fallback terrain canvas');
    this.ctx = ctx;
    this.imageData = ctx.createImageData(this.width, this.height);

    this.generateGeology();
    this.carveFoundingColony();
    this.generateRoots();
    this.rebuildDirtyRegion();
  }

  public idx(x: number, y: number): number {
    return y * this.width + x;
  }

  public inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  public isPassable(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (!this.inBounds(gx, gy)) return false;
    const m = this.materials[this.idx(gx, gy)];
    return m === SoilMaterial.AIR || m === SoilMaterial.TUNNEL;
  }

  public isSolid(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (!this.inBounds(gx, gy)) return true;
    const m = this.materials[this.idx(gx, gy)];
    return m !== SoilMaterial.AIR && m !== SoilMaterial.TUNNEL;
  }

  public isDiggable(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 10 || gx > this.width - 11 || gy < this.baseSurfaceY[gx] + 2 || gy > this.height - 22) {
      return false;
    }
    const m = this.materials[this.idx(gx, gy)];
    return (
      m === SoilMaterial.TOPSOIL ||
      m === SoilMaterial.LOAM ||
      m === SoilMaterial.CLAY ||
      m === SoilMaterial.SAND
    );
  }

  public getSurfaceY(x: number): number {
    const gx = Math.max(0, Math.min(this.width - 1, Math.round(x)));
    return this.surfaceY[gx];
  }

  public markDirty(x0: number, y0: number, x1: number, y1: number): void {
    const pad = 4;
    const nx0 = Math.max(0, Math.floor(x0) - pad);
    const ny0 = Math.max(0, Math.floor(y0) - pad);
    const nx1 = Math.min(this.width - 1, Math.ceil(x1) + pad);
    const ny1 = Math.min(this.height - 1, Math.ceil(y1) + pad);
    if (!this.dirty) {
      this.dirty = true;
      this.dirtyMinX = nx0;
      this.dirtyMinY = ny0;
      this.dirtyMaxX = nx1;
      this.dirtyMaxY = ny1;
    } else {
      if (nx0 < this.dirtyMinX) this.dirtyMinX = nx0;
      if (ny0 < this.dirtyMinY) this.dirtyMinY = ny0;
      if (nx1 > this.dirtyMaxX) this.dirtyMaxX = nx1;
      if (ny1 > this.dirtyMaxY) this.dirtyMaxY = ny1;
    }
  }

  private generateGeology(): void {
    // 1. Gentle natural surface horizon contour
    for (let x = 0; x < this.width; x++) {
      const n1 = Math.sin(x * 0.017 + 0.8) * 1.9;
      const n2 = Math.sin(x * 0.049 + 2.3) * 0.9;
      const n3 = (smoothNoise(x, 12, 18, this.seed) - 0.5) * 2.1;
      const sy = Math.round(HORIZON_BASE_Y + n1 + n2 + n3);
      this.baseSurfaceY[x] = sy;
      this.surfaceY[x] = sy;
    }

    // 2. Stratified physical soil properties matching our 8K soil photograph strata
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const i = this.idx(x, y);
        const sy = this.baseSurfaceY[x];
        if (y < sy) {
          this.materials[i] = SoilMaterial.AIR;
          continue;
        }

        const depth = y - sy;
        const depthNorm = depth / (this.height - HORIZON_BASE_Y);
        const grain = hash2(x, y, this.seed + 99);

        let mat: SoilMaterial;
        let r: number;
        let g: number;
        let b: number;

        if (depthNorm > 0.89) {
          mat = SoilMaterial.BEDROCK;
          r = 56 + grain * 32;
          g = 52 + grain * 30;
          b = 46 + grain * 26;
        } else if (depthNorm < 0.16) {
          mat = SoilMaterial.TOPSOIL;
          r = 48 + grain * 24;
          g = 36 + grain * 18;
          b = 26 + grain * 14;
        } else if (depthNorm < 0.62) {
          mat = grain > 0.68 ? SoilMaterial.SAND : SoilMaterial.LOAM;
          r = 148 + (grain - 0.5) * 32;
          g = 104 + (grain - 0.5) * 26;
          b = 68 + (grain - 0.5) * 20;
        } else {
          mat = SoilMaterial.CLAY;
          r = 152 + (grain - 0.5) * 26;
          g = 86 + (grain - 0.5) * 20;
          b = 42 + (grain - 0.5) * 14;
        }

        this.materials[i] = mat;
        this.baseR[i] = Math.max(12, Math.min(240, Math.round(r)));
        this.baseG[i] = Math.max(10, Math.min(235, Math.round(g)));
        this.baseB[i] = Math.max(8, Math.min(225, Math.round(b)));
        this.moisture[i] = depth < 24 ? 0.14 : 0.2;
      }
    }

    // 3. Embed impassable stones aligned naturally in the loam/clay strata so tunnels curve organically
    const rockSpecs: Array<[number, number, number, number]> = [
      [82, 126, 9, 5],
      [134, 158, 10, 6],
      [352, 134, 11, 6],
      [412, 152, 9, 5],
      [108, 206, 12, 6],
      [322, 212, 10, 5],
      [386, 198, 9, 5],
      [176, 224, 10, 5],
      [62, 178, 8, 5],
      [432, 112, 9, 5],
    ];
    for (let k = 0; k < rockSpecs.length; k++) {
      const [rx, ry, radX, radY] = rockSpecs[k];
      for (let y = ry - radY - 1; y <= ry + radY + 1; y++) {
        for (let x = rx - radX - 1; x <= rx + radX + 1; x++) {
          if (!this.inBounds(x, y)) continue;
          const dx = (x - rx) / radX;
          const dy = (y - ry) / radY;
          if (dx * dx + dy * dy <= 1.0) {
            this.materials[this.idx(x, y)] = SoilMaterial.ROCK;
          }
        }
      }
    }
  }

  private carveDisk(cx: number, cy: number, rx: number, ry: number): number {
    let carved = 0;
    const minX = Math.max(4, Math.floor(cx - rx - 1));
    const maxX = Math.min(this.width - 5, Math.ceil(cx + rx + 1));
    const minY = Math.max(4, Math.floor(cy - ry - 1));
    const maxY = Math.min(this.height - 22, Math.ceil(cy + ry + 1));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const organicEdge = (hash2(x, y, this.seed + 311) - 0.5) * 0.24;
        if (dx * dx + dy * dy + organicEdge <= 1.0) {
          const i = this.idx(x, y);
          const m = this.materials[i];
          if (
            m !== SoilMaterial.ROCK &&
            m !== SoilMaterial.BEDROCK &&
            m !== SoilMaterial.AIR &&
            m !== SoilMaterial.TUNNEL
          ) {
            this.materials[i] = y < this.baseSurfaceY[x] ? SoilMaterial.AIR : SoilMaterial.TUNNEL;
            carved++;
          }
        }
      }
    }
    this.markDirty(minX, minY, maxX, maxY);
    return carved;
  }

  private carveOrganicTunnel(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    wobbleAmp = 2.6
  ): void {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(5, Math.ceil(dist * 1.6));
    const nx = -(y1 - y0) / (dist || 1);
    const ny = (x1 - x0) / (dist || 1);

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const bend = Math.sin(t * Math.PI) * Math.sin(t * Math.PI * 2.2 + x0 * 0.1) * wobbleAmp;
      const cx = x0 + (x1 - x0) * t + nx * bend;
      const cy = y0 + (y1 - y0) * t + ny * bend;
      const rVar = radius * (0.88 + Math.sin(t * Math.PI * 5 + y0) * 0.14);
      this.carveDisk(cx, cy, rVar, rVar * 0.9);
    }
  }

  private carveDomedChamber(cx: number, cy: number, rx: number, ry: number): void {
    const minX = Math.max(6, Math.floor(cx - rx - 1));
    const maxX = Math.min(this.width - 7, Math.ceil(cx + rx + 1));
    const minY = Math.max(HORIZON_BASE_Y + 8, Math.floor(cy - ry - 1));
    const maxY = Math.min(this.height - 24, Math.ceil(cy + ry * 0.56 + 1));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / rx;
        const dy = y < cy ? (y - cy) / ry : (y - cy) / (ry * 0.48);
        const edgeJitter = (hash2(x, y, this.seed + 419) - 0.5) * 0.14;
        if (dx * dx + dy * dy + edgeJitter <= 1.0) {
          const i = this.idx(x, y);
          const m = this.materials[i];
          if (m !== SoilMaterial.ROCK && m !== SoilMaterial.BEDROCK) {
            this.materials[i] = SoilMaterial.TUNNEL;
          }
        }
      }
    }
    this.markDirty(minX, minY, maxX, maxY);
  }

  private carveFoundingColony(): void {
    const entX = 238;
    const entY = this.baseSurfaceY[entX];
    this.entrances.push({ x: entX, y: entY, pluggedAmount: 0 });

    // Build initial small crater mound of excavated sand/loam grains around entrance
    for (let d = 0; d < 150; d++) {
      const side = d % 2 === 0 ? -1 : 1;
      const spread = 3 + hash2(d, 9, this.seed) * 18;
      this.depositMoundGrain(entX + side * spread, [142, 98, 62]);
    }

    // Core chambers (generous spacious galleries for clear 4K TV viewing!)
    const vestibule: ChamberInfo = { id: 'vestibule', kind: 'vestibule', cx: 234, cy: entY + 27, rx: 14, ry: 7 };
    const granary: ChamberInfo = { id: 'granary', kind: 'granary', cx: 162, cy: entY + 55, rx: 21, ry: 9.5 };
    const nursery: ChamberInfo = { id: 'nursery', kind: 'nursery', cx: 302, cy: entY + 64, rx: 22, ry: 10 };
    const royal: ChamberInfo = { id: 'royal', kind: 'royal', cx: 226, cy: entY + 114, rx: 28, ry: 12.5 };

    this.chambers.push(vestibule, granary, nursery, royal);

    // Entrance shaft down to vestibule
    this.carveOrganicTunnel(entX, entY - 3, vestibule.cx, vestibule.cy, 3.1, 1.5);
    // Vestibule -> Granary
    this.carveOrganicTunnel(vestibule.cx - 5, vestibule.cy + 1, 198, entY + 44, 2.9, 2.2);
    this.carveOrganicTunnel(198, entY + 44, granary.cx + 10, granary.cy, 2.9, 1.8);
    // Vestibule -> Nursery
    this.carveOrganicTunnel(vestibule.cx + 6, vestibule.cy + 2, 268, entY + 46, 2.9, 2.2);
    this.carveOrganicTunnel(268, entY + 46, nursery.cx - 10, nursery.cy, 2.9, 1.8);
    // Central descending gallery to Royal Chamber
    this.carveOrganicTunnel(vestibule.cx, vestibule.cy + 4, 246, entY + 72, 3.0, 2.8);
    this.carveOrganicTunnel(246, entY + 72, royal.cx + 4, royal.cy - 6, 3.1, 2.4);
    // Connecting loop Nursery -> Royal Chamber
    this.carveOrganicTunnel(nursery.cx - 4, nursery.cy + 5, 270, entY + 95, 2.7, 2.0);
    this.carveOrganicTunnel(270, entY + 95, royal.cx + 21, royal.cy, 2.8, 1.6);

    for (const c of this.chambers) {
      this.carveDomedChamber(c.cx, c.cy, c.rx, c.ry);
    }

    // Active organic excavation tips
    this.tunnelTips.push(
      { x: granary.cx - 20, y: granary.cy + 1, angle: Math.PI * 0.88, radius: 2.8, stepsRemaining: 44, kind: 'branch' },
      { x: nursery.cx + 21, y: nursery.cy + 2, angle: Math.PI * 0.15, radius: 2.8, stepsRemaining: 46, kind: 'branch' },
      { x: royal.cx - 26, y: royal.cy + 1, angle: Math.PI * 0.92, radius: 2.8, stepsRemaining: 40, kind: 'branch' },
      { x: royal.cx + 14, y: royal.cy + 6, angle: Math.PI * 0.34, radius: 2.7, stepsRemaining: 34, kind: 'shaft' }
    );

    for (const tip of this.tunnelTips) {
      this.addPheromone('dig', tip.x, tip.y, 1.0);
    }
    this.addPheromone('home', entX, entY, 1.0);
  }

  private generateRoots(): void {
    // Delicate translucent fibrous rootlets dangling inside upper carved tunnels
    for (let x = 14; x < this.width - 14; x += 9) {
      if (hash2(x, 3, this.seed + 777) > 0.55) continue;
      const startY = this.baseSurfaceY[x];
      const len = 18 + hash2(x, 4, this.seed + 777) * 38;
      const pts: Array<{ x: number; y: number }> = [{ x, y: startY }];
      let cx = x;
      let cy = startY;
      const segs = 7;
      for (let s = 1; s <= segs; s++) {
        cx += (hash2(x + s * 7, s, this.seed + 888) - 0.5) * 4.2;
        cy += len / segs;
        pts.push({ x: cx, y: cy });
      }
      this.roots.push({
        points: pts,
        thickness: 0.55 + hash2(x, 5, this.seed + 777) * 0.75,
        alpha: 0.28 + hash2(x, 6, this.seed + 777) * 0.32,
      });
    }
  }

  public excavateCell(gx: number, gy: number): [number, number, number] | null {
    if (!this.isDiggable(gx, gy)) return null;
    const i = this.idx(gx, gy);
    const color: [number, number, number] = [this.baseR[i], this.baseG[i], this.baseB[i]];
    this.materials[i] = SoilMaterial.TUNNEL;
    this.excavatedCount++;
    this.markDirty(gx, gy, gx, gy);
    return color;
  }

  public depositMoundGrain(dropX: number, color: [number, number, number]): void {
    let x = Math.max(8, Math.min(this.width - 9, Math.round(dropX)));
    const ent = this.entrances[0];
    if (ent && Math.abs(x - ent.x) <= 3) {
      x += x >= ent.x ? 4 : -4;
    }

    for (let step = 0; step < 18; step++) {
      const curY = this.surfaceY[x];
      const leftY = this.surfaceY[x - 1];
      const rightY = this.surfaceY[x + 1];
      const canLeft = leftY > curY + 1 && (!ent || Math.abs(x - 1 - ent.x) > 3);
      const canRight = rightY > curY + 1 && (!ent || Math.abs(x + 1 - ent.x) > 3);

      if (canLeft && canRight) {
        x += Math.random() < 0.5 ? -1 : 1;
      } else if (canLeft) {
        x -= 1;
      } else if (canRight) {
        x += 1;
      } else {
        break;
      }
    }

    const placeY = this.surfaceY[x] - 1;
    if (placeY < this.baseSurfaceY[x] - 11 || placeY < 48) return;

    const i = this.idx(x, placeY);
    this.materials[i] = SoilMaterial.MOUND;
    const jitter = (Math.random() - 0.5) * 18;
    const r = Math.max(42, Math.min(215, Math.round(color[0] + jitter)));
    const g = Math.max(32, Math.min(182, Math.round(color[1] + jitter * 0.8)));
    const b = Math.max(22, Math.min(142, Math.round(color[2] + jitter * 0.6)));
    this.baseR[i] = r;
    this.baseG[i] = g;
    this.baseB[i] = b;
    this.moisture[i] = 0.22;
    this.surfaceY[x] = placeY;
    this.moundGrains.push({
      x: x + (Math.random() - 0.5) * 0.6,
      y: placeY + (Math.random() - 0.5) * 0.5,
      r,
      g,
      b,
      size: 0.7 + Math.random() * 0.65,
    });
    if (this.moundGrains.length > 900) {
      this.moundGrains.shift();
    }
    this.markDirty(x, placeY, x, placeY + 1);
  }

  /**
   * Advances a tunnel frontier guide ONLY AFTER ants have physically excavated the soil
   * right at that tip. Never carves soil itself—all excavation is strictly done by ants at their mandibles.
   */
  public advanceTunnelTip(tipIndex: number): void {
    const tip = this.tunnelTips[tipIndex];
    if (!tip) return;

    // Only advance the frontier guide once ants have actually chewed through the cell at the tip
    if (!this.isPassable(tip.x, tip.y)) return;

    const stepDist = tip.kind === 'chamber_seed' ? 1.15 : 1.5;
    const nx = tip.x + Math.cos(tip.angle) * stepDist;
    const ny = tip.y + Math.sin(tip.angle) * stepDist;

    const gx = Math.round(nx);
    const gy = Math.round(ny);
    const hitEdge = gx < 18 || gx > this.width - 19 || gy < HORIZON_BASE_Y + 18 || gy > this.height - 28;
    const hitRock =
      this.inBounds(gx, gy) &&
      (this.materials[this.idx(gx, gy)] === SoilMaterial.ROCK ||
        this.materials[this.idx(gx, gy)] === SoilMaterial.BEDROCK);

    if (hitEdge || hitRock) {
      if (gx < 28) tip.angle = (Math.random() - 0.3) * 0.8;
      else if (gx > this.width - 29) tip.angle = Math.PI + (Math.random() - 0.5) * 0.8;
      else if (gy > this.height - 32) tip.angle = Math.random() < 0.5 ? -0.35 : Math.PI + 0.35;
      else if (gy < HORIZON_BASE_Y + 22) tip.angle = Math.PI * 0.35 + Math.random() * 0.9;
      else tip.angle += (Math.random() < 0.5 ? 1 : -1) * (0.65 + Math.random() * 0.45);
      return;
    }

    tip.x = nx;
    tip.y = ny;
    tip.angle += (Math.random() - 0.5) * 0.22;
    if (tip.kind !== 'shaft' && Math.sin(tip.angle) < -0.52) {
      tip.angle += Math.cos(tip.angle) >= 0 ? 0.26 : -0.26;
    }
    tip.stepsRemaining--;

    if (tip.stepsRemaining <= 0) {
      // Instead of popping a chamber instantaneously, transition organically into a wider
      // chamber-digging sweep or natural branch fork so ants physically excavate every pixel!
      if (tip.kind !== 'chamber_seed' && this.chambers.length < 11 && tip.y > HORIZON_BASE_Y + 34 && tip.y < this.height - 38) {
        this.chambers.push({
          id: `gallery_${this.chambers.length}`,
          kind: this.chambers.length % 3 === 0 ? 'granary' : 'gallery',
          cx: tip.x,
          cy: tip.y,
          rx: 12,
          ry: 6,
        });
        tip.kind = 'chamber_seed';
        tip.radius = 3.2;
        tip.stepsRemaining = 10;
        tip.angle = Math.cos(tip.angle) >= 0 ? 0.05 : Math.PI - 0.05; // horizontal gallery sweep
      } else {
        const baseAngle = tip.angle;
        tip.kind = 'branch';
        tip.radius = 2.6;
        tip.angle = baseAngle + (Math.random() < 0.5 ? 0.65 : -0.65);
        tip.stepsRemaining = 24 + Math.floor(Math.random() * 24);
        if (this.tunnelTips.length < 6 && Math.random() < 0.45) {
          this.tunnelTips.push({
            x: tip.x,
            y: tip.y,
            angle: baseAngle + (Math.random() < 0.5 ? -0.85 : 0.85),
            radius: 2.6,
            stepsRemaining: 24 + Math.floor(Math.random() * 24),
            kind: 'branch',
          });
        }
      }
    }
  }

  public stepMoisture(dt: number, rainIntensity: number, tempC: number, windKmh: number): void {
    if (rainIntensity > 0.02) {
      const addRate = rainIntensity * 0.16 * dt;
      for (let x = 0; x < this.width; x++) {
        const sy = this.surfaceY[x];
        for (let dy = 0; dy < 6; dy++) {
          const y = sy + dy;
          if (y >= this.height) break;
          const i = this.idx(x, y);
          if (this.materials[i] !== SoilMaterial.AIR && this.materials[i] !== SoilMaterial.TUNNEL) {
            const prev = this.moisture[i];
            const next = Math.min(1, prev + addRate * (1 - dy * 0.14));
            if (Math.abs(next - prev) > 0.005) {
              this.moisture[i] = next;
            }
          }
        }
      }
      this.markDirty(0, HORIZON_BASE_Y - 14, this.width - 1, HORIZON_BASE_Y + 60);
    }

    const evapRate = Math.max(
      0.003,
      (Math.max(5, tempC) * 0.0012 + windKmh * 0.0005) * (1 - rainIntensity * 0.85)
    );
    const samples = 420;
    let minDirtyY = this.height;
    let maxDirtyY = 0;

    for (let s = 0; s < samples; s++) {
      const x = Math.floor(Math.random() * this.width);
      const sy = this.surfaceY[x];
      const y = sy + Math.floor(Math.random() * Math.min(85, this.height - sy - 2));
      const i = this.idx(x, y);
      const m = this.moisture[i];
      if (y <= sy + 3 && rainIntensity < 0.05) {
        const next = Math.max(0.08, m - evapRate * dt * 8);
        if (Math.abs(next - m) > 0.01) {
          this.moisture[i] = next;
          if (y < minDirtyY) minDirtyY = y;
          if (y > maxDirtyY) maxDirtyY = y;
        }
      } else if (m > 0.24 && y + 1 < this.height) {
        const below = this.idx(x, y + 1);
        const bm = this.moisture[below];
        if (bm < m - 0.03) {
          const transfer = (m - bm) * 0.18;
          this.moisture[i] -= transfer * 0.65;
          this.moisture[below] = Math.min(1, bm + transfer);
          if (y < minDirtyY) minDirtyY = y;
          if (y + 1 > maxDirtyY) maxDirtyY = y + 1;
        }
      }
    }

    if (maxDirtyY >= minDirtyY) {
      this.markDirty(0, minDirtyY, this.width - 1, maxDirtyY);
    }
  }

  public addPheromone(kind: 'food' | 'home' | 'dig', x: number, y: number, amount: number): void {
    const px = Math.max(0, Math.min(this.pW - 1, Math.floor(x * 0.5)));
    const py = Math.max(0, Math.min(this.pH - 1, Math.floor(y * 0.5)));
    const idx = py * this.pW + px;
    const arr =
      kind === 'food' ? this.foodPheromone : kind === 'home' ? this.homePheromone : this.digPheromone;
    arr[idx] = Math.min(1.0, arr[idx] + amount);
  }

  public samplePheromone(kind: 'food' | 'home' | 'dig', x: number, y: number): number {
    const px = Math.max(0, Math.min(this.pW - 1, Math.floor(x * 0.5)));
    const py = Math.max(0, Math.min(this.pH - 1, Math.floor(y * 0.5)));
    const arr =
      kind === 'food' ? this.foodPheromone : kind === 'home' ? this.homePheromone : this.digPheromone;
    return arr[py * this.pW + px];
  }

  public stepPheromones(dt: number, rainIntensity: number): void {
    const foodDecay = Math.pow(0.955 - rainIntensity * 0.08, dt);
    const homeDecay = Math.pow(0.985, dt);
    const digDecay = Math.pow(0.97, dt);

    const len = this.pW * this.pH;
    for (let i = 0; i < len; i++) {
      const f = this.foodPheromone[i];
      if (f > 0.004) this.foodPheromone[i] = f * foodDecay;
      else if (f > 0) this.foodPheromone[i] = 0;

      const h = this.homePheromone[i];
      if (h > 0.004) this.homePheromone[i] = h * homeDecay;
      else if (h > 0) this.homePheromone[i] = 0;

      const d = this.digPheromone[i];
      if (d > 0.004) this.digPheromone[i] = d * digDecay;
      else if (d > 0) this.digPheromone[i] = 0;
    }

    for (const ent of this.entrances) {
      this.addPheromone('home', ent.x, ent.y, 0.35 * dt);
      this.addPheromone('home', ent.x, ent.y + 6, 0.25 * dt);
    }
    for (const tip of this.tunnelTips) {
      this.addPheromone('dig', tip.x, tip.y, 0.4 * dt);
    }
  }

  /**
   * Rebuilds the smooth anti-aliased foreground soil alpha mask, wet-earth moisture overlay,
   * and fallback bitmap only inside the modified bounding box.
   */
  public rebuildDirtyRegion(): void {
    if (!this.dirty) return;
    const mData = this.maskImageData.data;
    const wData = this.moistureImageData.data;
    const fData = this.imageData.data;

    const x0 = this.dirtyMinX;
    const y0 = this.dirtyMinY;
    const x1 = this.dirtyMaxX;
    const y1 = this.dirtyMaxY;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = this.idx(x, y);
        const p = i << 2;
        const m = this.materials[i];

        if (m === SoilMaterial.AIR || m === SoilMaterial.MOUND) {
          // MOUND grains are rendered separately with photoreal granular depth on top of grass
          mData[p] = 0;
          mData[p + 1] = 0;
          mData[p + 2] = 0;
          mData[p + 3] = 0;

          wData[p] = 0;
          wData[p + 1] = 0;
          wData[p + 2] = 0;
          wData[p + 3] = 0;

          fData[p + 3] = 0;
          continue;
        }

        const wet = Math.max(0, this.moisture[i] - 0.16);

        if (m === SoilMaterial.TUNNEL) {
          // Carved tunnel space is transparent in foreground soil mask -> reveals deep photoreal backwall!
          mData[p] = 0;
          mData[p + 1] = 0;
          mData[p + 2] = 0;
          mData[p + 3] = 0;

          // Recessed wet darkening inside tunnel walls
          wData[p] = 10;
          wData[p + 1] = 6;
          wData[p + 2] = 3;
          wData[p + 3] = Math.round(Math.min(115, wet * 95));

          // Fallback pixel color
          fData[p] = Math.round(this.baseR[i] * 0.28);
          fData[p + 1] = Math.round(this.baseG[i] * 0.25);
          fData[p + 2] = Math.round(this.baseB[i] * 0.22);
          fData[p + 3] = 255;
          continue;
        }

        // Solid underground soil: compute smooth anti-aliased organic edge alpha where solid meets tunnel/air
        let openNeighbors = 0;
        if (y > 0 && this.materials[i - this.width] <= SoilMaterial.TUNNEL) openNeighbors++;
        if (y < this.height - 1 && this.materials[i + this.width] <= SoilMaterial.TUNNEL) openNeighbors++;
        if (x > 0 && this.materials[i - 1] <= SoilMaterial.TUNNEL) openNeighbors++;
        if (x < this.width - 1 && this.materials[i + 1] <= SoilMaterial.TUNNEL) openNeighbors++;

        const edgeAlpha = openNeighbors >= 3 ? 175 : openNeighbors === 2 ? 225 : 255;
        mData[p] = 255;
        mData[p + 1] = 255;
        mData[p + 2] = 255;
        mData[p + 3] = edgeAlpha;

        // Wet soil darkening overlay (rich dark umber multiply sheen)
        wData[p] = 18;
        wData[p + 1] = 11;
        wData[p + 2] = 6;
        wData[p + 3] = Math.round(Math.min(138, wet * 155));

        const wetMul = 1 - wet * 0.36;
        fData[p] = Math.round(this.baseR[i] * wetMul);
        fData[p + 1] = Math.round(this.baseG[i] * wetMul);
        fData[p + 2] = Math.round(this.baseB[i] * wetMul);
        fData[p + 3] = 255;
      }
    }

    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    this.maskCtx.putImageData(this.maskImageData, 0, 0, x0, y0, w, h);
    this.moistureCtx.putImageData(this.moistureImageData, 0, 0, x0, y0, w, h);
    this.ctx.putImageData(this.imageData, 0, 0, x0, y0, w, h);

    this.dirty = false;
    this.revision++;
  }
}
