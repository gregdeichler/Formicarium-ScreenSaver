import {
  AntAgent,
  AntRole,
  BroodItem,
  ColonyStats,
  FoodKind,
  StoredFoodBit,
  SurfaceFood,
  WeatherState,
} from '../types/simulation';
import { FormicariumTerrain, GRID_H, GRID_W, HORIZON_BASE_Y } from './terrain';

export interface DirtParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  g: number;
  b: number;
  life: number;
  maxLife: number;
}

export interface TrophallaxisPulse {
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

const FOOD_SPECS: Record<FoodKind, { maxAmount: number; radius: number }> = {
  apple: { maxAmount: 24, radius: 5.5 },
  crumb: { maxAmount: 18, radius: 4.4 },
  berry: { maxAmount: 22, radius: 4.8 },
  seed: { maxAmount: 14, radius: 3.6 },
  honeydew: { maxAmount: 16, radius: 3.8 },
};

const MAX_ANTS = 115;

export class ColonyEngine {
  public terrain: FormicariumTerrain;
  public ants: AntAgent[] = [];
  public brood: BroodItem[] = [];
  public surfaceFoods: SurfaceFood[] = [];
  public storedFood: StoredFoodBit[] = [];
  public dirtParticles: DirtParticle[] = [];
  public pulses: TrophallaxisPulse[] = [];

  private nextAntId = 1;
  private nextBroodId = 1;
  private nextFoodId = 1;

  // Half-resolution BFS distance fields for smooth tunnel navigation
  private readonly fW = GRID_W >> 1;
  private readonly fH = GRID_H >> 1;
  private distEntrance: Uint16Array;
  private distRoyal: Uint16Array;
  private distNursery: Uint16Array;
  private distGranary: Uint16Array;
  private distDigTips: Uint16Array;
  private bfsQueue: Int32Array;
  private flowRebuildTimer = 0;

  private foodSpawnTimer = 4;
  private colonyAgeSeconds = 0;
  private foodStoreTotal = 18; // initial nest reserves

  constructor(seed = 1337) {
    this.terrain = new FormicariumTerrain(seed);
    const fSize = this.fW * this.fH;
    this.distEntrance = new Uint16Array(fSize);
    this.distRoyal = new Uint16Array(fSize);
    this.distNursery = new Uint16Array(fSize);
    this.distGranary = new Uint16Array(fSize);
    this.distDigTips = new Uint16Array(fSize);
    this.bfsQueue = new Int32Array(fSize);

    this.rebuildFlowFields();
    this.seedInitialColony();
  }

  private getChamber(kind: 'royal' | 'nursery' | 'granary' | 'vestibule') {
    return this.terrain.chambers.find((c) => c.kind === kind) ?? this.terrain.chambers[0];
  }

  private seedInitialColony(): void {
    const royal = this.getChamber('royal');
    const nursery = this.getChamber('nursery');
    const granary = this.getChamber('granary');
    const vestibule = this.getChamber('vestibule');
    const ent = this.terrain.entrances[0];

    // 1. The Queen (residing on the flat floor of the Royal Chamber)
    const queenFloorY = this.findFloorY(royal.cx, royal.cy);
    this.ants.push(
      this.createAnt('queen', royal.cx, queenFloorY, {
        task: 'queen_rest',
        sizeScale: 2.05,
        energy: 0.85,
        ageSeconds: 4000,
      })
    );

    // 2. Initial brood in the Nursery & a couple fresh eggs near the Queen
    for (let i = 0; i < 6; i++) {
      const bx = nursery.cx - 8 + i * 3.1 + (Math.random() - 0.5);
      const by = this.findFloorY(bx, nursery.cy);
      this.brood.push({
        id: this.nextBroodId++,
        stage: i < 2 ? 'egg' : i < 4 ? 'larva' : 'pupa',
        x: bx,
        y: by,
        age: Math.random() * 20,
        fed: i < 4 ? 0.45 : 1,
        carriedByAntId: null,
      });
    }
    // 2 fresh eggs right next to the queen for nurses to pick up
    for (let i = 0; i < 2; i++) {
      const ex = royal.cx + 7 + i * 2.4;
      this.brood.push({
        id: this.nextBroodId++,
        stage: 'egg',
        x: ex,
        y: this.findFloorY(ex, royal.cy),
        age: 1,
        fed: 0,
        carriedByAntId: null,
      });
    }

    // 3. Initial stored food pellets in the Granary
    const seedKinds: FoodKind[] = ['seed', 'crumb', 'apple', 'berry'];
    for (let i = 0; i < 12; i++) {
      const fx = granary.cx - 10 + (i % 6) * 3.8 + (Math.random() - 0.5) * 1.4;
      const fy = this.findFloorY(fx, granary.cy) - Math.floor(i / 6) * 1.4;
      this.storedFood.push({
        x: fx,
        y: fy,
        kind: seedKinds[i % seedKinds.length],
        amount: 1,
      });
    }

    // 4. Initial Worker Colony (~44 active ants across specialized castes)
    // Nurses / Royal Retinue (12)
    for (let i = 0; i < 12; i++) {
      const nearQueen = i < 6;
      const ch = nearQueen ? royal : nursery;
      const ax = ch.cx + (Math.random() - 0.5) * ch.rx * 1.1;
      const ay = this.findFloorY(ax, ch.cy);
      this.ants.push(
        this.createAnt('nurse', ax, ay, {
          task: nearQueen ? 'attend_queen' : 'tend_brood',
          cropFood: 0.7,
        })
      );
    }

    // Excavators (14)
    for (let i = 0; i < 14; i++) {
      const tip = this.terrain.tunnelTips[i % this.terrain.tunnelTips.length];
      const spawnNearTip = i < 8;
      const ax = spawnNearTip ? tip.x - Math.cos(tip.angle) * 5 : vestibule.cx + (Math.random() - 0.5) * 10;
      const ay = spawnNearTip ? tip.y - Math.sin(tip.angle) * 5 : vestibule.cy;
      this.ants.push(
        this.createAnt('excavator', ax, ay, {
          task: 'seek_dig',
          targetX: tip.x,
          targetY: tip.y,
        })
      );
    }

    // Foragers & Scouts (16 — staggered nicely across grass & chambers so they never clump at entrance)
    for (let i = 0; i < 16; i++) {
      const onGrass = i < 6;
      const side: -1 | 1 = i % 2 === 0 ? 1 : -1;
      const ax = onGrass
        ? ent.x + side * (28 + i * 24)
        : (i % 2 === 0 ? granary.cx : vestibule.cx) + (Math.random() - 0.5) * 14;
      const clampedX = Math.max(24, Math.min(GRID_W - 24, ax));
      const ay = onGrass ? this.terrain.getSurfaceY(clampedX) - 1.1 : (i % 2 === 0 ? granary.cy : vestibule.cy);
      this.ants.push(
        this.createAnt(i < 5 ? 'scout' : 'forager', clampedX, ay, {
          task: onGrass ? 'forage_surface' : 'wander_nest',
          isOnSurface: onGrass,
          forageDir: side,
          angle: side > 0 ? 0 : Math.PI,
          stateTimer: onGrass ? 18 + Math.random() * 14 : 1.5 + i * 0.9,
        })
      );
    }

    // 5. Place 3 natural photorealistic food morsels resting in the meadow grass on start
    this.dropFood('apple', ent.x - 114, false);
    this.dropFood('crumb', ent.x + 92, false);
    this.dropFood('berry', ent.x + 166, false);
  }

  private createAnt(
    role: AntRole,
    x: number,
    y: number,
    overrides: Partial<AntAgent> = {}
  ): AntAgent {
    return {
      id: this.nextAntId++,
      role,
      task: 'wander_nest',
      x,
      y,
      vx: 0,
      vy: 0,
      angle: Math.random() * Math.PI * 2,
      targetX: x,
      targetY: y,
      energy: 0.72 + Math.random() * 0.25,
      cropFood: 0.3 + Math.random() * 0.4,
      carrying: 'none',
      stateTimer: Math.random() * 2,
      gaitPhase: Math.random() * Math.PI * 2,
      antennaPhase: Math.random() * Math.PI * 2,
      ageSeconds: 90 + Math.random() * 400,
      sizeScale: role === 'queen' ? 2.05 : 0.92 + Math.random() * 0.18,
      surfaceNormalAngle: -Math.PI / 2,
      isOnSurface: false,
      forageDir: Math.random() < 0.5 ? -1 : 1,
      surfaceLaneOffset: (Math.random() - 0.5) * 1.4,
      pathStack: [],
      interactPartnerId: null,
      lastPheromoneDrop: 0,
      ...overrides,
    };
  }

  public findFloorY(x: number, startY: number): number {
    const gx = Math.max(2, Math.min(GRID_W - 3, Math.round(x)));
    let y = Math.max(2, Math.min(GRID_H - 3, Math.round(startY)));
    while (y < GRID_H - 4 && this.terrain.isPassable(gx, y + 1)) {
      y++;
    }
    return y - 0.8;
  }

  public dropFood(kind: FoodKind, gridX: number, animateFall = true): SurfaceFood {
    const ent = this.terrain.entrances[0];
    let x = Math.max(22, Math.min(GRID_W - 22, gridX));
    // Keep surface foods well away from the anthill crater so foraging trails are long and natural
    if (ent && Math.abs(x - ent.x) < 42) {
      x = ent.x + (x >= ent.x ? 48 : -48);
    }
    const y = this.terrain.getSurfaceY(x);
    const spec = FOOD_SPECS[kind];
    const food: SurfaceFood = {
      id: this.nextFoodId++,
      kind,
      x,
      y,
      fallOffsetY: animateFall ? -32 : 0,
      fallVy: 0,
      rotation: (Math.random() - 0.5) * 0.45,
      amount: spec.maxAmount,
      maxAmount: spec.maxAmount,
      radius: spec.radius,
      createdAt: this.colonyAgeSeconds,
    };
    this.surfaceFoods.push(food);
    if (this.surfaceFoods.length > 5) {
      this.surfaceFoods.shift();
    }
    return food;
  }

  private computeBfsField(targetX: number, targetY: number, out: Uint16Array): void {
    const INF = 65535;
    out.fill(INF);
    const tx = Math.max(0, Math.min(this.fW - 1, Math.floor(targetX * 0.5)));
    const ty = Math.max(0, Math.min(this.fH - 1, Math.floor(targetY * 0.5)));

    let head = 0;
    let tail = 0;
    // Seed a 3x3 neighborhood around target in case center is slightly offset
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const sx = tx + dx;
        const sy = ty + dy;
        if (sx < 0 || sx >= this.fW || sy < 0 || sy >= this.fH) continue;
        if (this.isHalfCellPassable(sx, sy)) {
          const idx = sy * this.fW + sx;
          if (out[idx] === INF) {
            out[idx] = 0;
            this.bfsQueue[tail++] = idx;
          }
        }
      }
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    while (head < tail) {
      const cur = this.bfsQueue[head++];
      const cx = cur % this.fW;
      const cy = (cur / this.fW) | 0;
      const nextDist = out[cur] + 1;

      for (let d = 0; d < 4; d++) {
        const nx = cx + dirs[d][0];
        const ny = cy + dirs[d][1];
        if (nx < 0 || nx >= this.fW || ny < 0 || ny >= this.fH) continue;
        const nIdx = ny * this.fW + nx;
        if (out[nIdx] !== INF) continue;
        // Don't flood across open sky above horizon
        if (ny * 2 < HORIZON_BASE_Y - 6) continue;
        if (!this.isHalfCellPassable(nx, ny)) continue;
        out[nIdx] = nextDist;
        this.bfsQueue[tail++] = nIdx;
      }
    }
  }

  private isHalfCellPassable(hx: number, hy: number): boolean {
    const gx = hx * 2;
    const gy = hy * 2;
    return (
      this.terrain.isPassable(gx, gy) ||
      this.terrain.isPassable(gx + 1, gy) ||
      this.terrain.isPassable(gx, gy + 1) ||
      this.terrain.isPassable(gx + 1, gy + 1)
    );
  }

  private computeMultiSourceBfs(targets: Array<{ x: number; y: number }>, out: Uint16Array): void {
    const INF = 65535;
    out.fill(INF);
    let head = 0;
    let tail = 0;

    for (let t = 0; t < targets.length; t++) {
      const tx = Math.max(0, Math.min(this.fW - 1, Math.floor(targets[t].x * 0.5)));
      const ty = Math.max(0, Math.min(this.fH - 1, Math.floor(targets[t].y * 0.5)));
      // Seed passable tunnel cells right around each active dig frontier
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const sx = tx + dx;
          const sy = ty + dy;
          if (sx < 0 || sx >= this.fW || sy < 0 || sy >= this.fH) continue;
          if (this.isHalfCellPassable(sx, sy)) {
            const idx = sy * this.fW + sx;
            if (out[idx] === INF) {
              out[idx] = 0;
              this.bfsQueue[tail++] = idx;
            }
          }
        }
      }
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    while (head < tail) {
      const cur = this.bfsQueue[head++];
      const cx = cur % this.fW;
      const cy = (cur / this.fW) | 0;
      const nextDist = out[cur] + 1;
      for (let d = 0; d < 4; d++) {
        const nx = cx + dirs[d][0];
        const ny = cy + dirs[d][1];
        if (nx < 0 || nx >= this.fW || ny < 0 || ny >= this.fH) continue;
        const nIdx = ny * this.fW + nx;
        if (out[nIdx] !== INF) continue;
        if (ny * 2 < HORIZON_BASE_Y - 6) continue;
        if (!this.isHalfCellPassable(nx, ny)) continue;
        out[nIdx] = nextDist;
        this.bfsQueue[tail++] = nIdx;
      }
    }
  }

  public rebuildFlowFields(): void {
    const ent = this.terrain.entrances[0];
    const royal = this.getChamber('royal');
    const nursery = this.getChamber('nursery');
    const granary = this.getChamber('granary');
    if (ent) this.computeBfsField(ent.x, ent.y + 2, this.distEntrance);
    if (royal) this.computeBfsField(royal.cx, royal.cy + 2, this.distRoyal);
    if (nursery) this.computeBfsField(nursery.cx, nursery.cy + 2, this.distNursery);
    if (granary) this.computeBfsField(granary.cx, granary.cy + 2, this.distGranary);
    if (this.terrain.tunnelTips.length > 0) {
      this.computeMultiSourceBfs(this.terrain.tunnelTips, this.distDigTips);
    }
  }

  private sampleFieldDirection(field: Uint16Array, x: number, y: number): { dx: number; dy: number } | null {
    const hx = Math.max(1, Math.min(this.fW - 2, Math.floor(x * 0.5)));
    const hy = Math.max(1, Math.min(this.fH - 2, Math.floor(y * 0.5)));
    let bestVal = field[hy * this.fW + hx];
    let bdx = 0;
    let bdy = 0;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const v = field[(hy + dy) * this.fW + (hx + dx)];
        if (v < bestVal) {
          bestVal = v;
          bdx = dx;
          bdy = dy;
        }
      }
    }
    if (bdx === 0 && bdy === 0) {
      // Check wider 2-cell ring if sitting on a local plateau
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = hx + dx;
          const ny = hy + dy;
          if (nx < 0 || nx >= this.fW || ny < 0 || ny >= this.fH) continue;
          const v = field[ny * this.fW + nx];
          if (v < bestVal) {
            bestVal = v;
            bdx = dx;
            bdy = dy;
          }
        }
      }
    }
    if (bdx === 0 && bdy === 0) return null;
    const len = Math.hypot(bdx, bdy) || 1;
    return { dx: bdx / len, dy: bdy / len };
  }

  public step(dt: number, weather: WeatherState): void {
    const clampedDt = Math.min(dt, 0.05);
    this.colonyAgeSeconds += clampedDt;

    // 1. Soil moisture & pheromone dynamics
    this.terrain.stepMoisture(clampedDt, weather.rainIntensity, weather.temperatureC, weather.windSpeedKmh);
    this.terrain.stepPheromones(clampedDt, weather.rainIntensity);

    // 2. Periodically refresh tunnel flow fields as tunnels expand
    this.flowRebuildTimer -= clampedDt;
    if (this.flowRebuildTimer <= 0) {
      this.rebuildFlowFields();
      this.flowRebuildTimer = 1.6;
    }

    // 3. Autonomous natural random food drops onto the grassy meadow
    this.foodSpawnTimer -= clampedDt;
    if (this.foodSpawnTimer <= 0) {
      this.foodSpawnTimer = 16 + Math.random() * 18;
      if (this.surfaceFoods.length < 3 && weather.rainIntensity < 0.72 && weather.snowIntensity < 0.72) {
        const kinds: FoodKind[] = ['apple', 'crumb', 'berry', 'seed'];
        const kind = kinds[Math.floor(Math.random() * kinds.length)];
        const ent = this.terrain.entrances[0];
        const side = Math.random() < 0.5 ? -1 : 1;
        const dist = 58 + Math.random() * 155;
        this.dropFood(kind, (ent?.x ?? GRID_W / 2) + side * dist, true);
      }
    }

    // Animate gently falling food morsels landing naturally in the grass
    for (let i = this.surfaceFoods.length - 1; i >= 0; i--) {
      const f = this.surfaceFoods[i];
      f.y = this.terrain.getSurfaceY(f.x);
      if (f.fallOffsetY < 0) {
        f.fallVy += 52 * clampedDt;
        f.fallOffsetY += f.fallVy * clampedDt;
        if (f.fallOffsetY >= 0) {
          f.fallOffsetY = 0;
          f.fallVy = 0;
        }
      }
      if (f.amount <= 0) {
        this.surfaceFoods.splice(i, 1);
      }
    }

    // 4. Advance Brood Lifecycle (Egg -> Larva -> Pupa -> New Callow Worker)
    this.stepBrood(clampedDt);

    // 5. Advance every Ant Agent
    for (let i = 0; i < this.ants.length; i++) {
      this.stepAnt(this.ants[i], clampedDt, weather);
    }

    // 5b. Smooth surface ant-to-ant personal space & passing lane stagger (prevents anthill pileups!)
    this.stepSurfaceSeparation(clampedDt);

    // 6. Occasional authentic antennation / trophallaxis encounters between passing nestmates
    this.stepSocialInteractions();

    // 7. Particles & trophallaxis droplet pulses
    for (let i = this.dirtParticles.length - 1; i >= 0; i--) {
      const p = this.dirtParticles[i];
      p.life -= clampedDt;
      p.vy += 42 * clampedDt;
      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      if (p.life <= 0) this.dirtParticles.splice(i, 1);
    }
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      this.pulses[i].life -= clampedDt;
      if (this.pulses[i].life <= 0) this.pulses.splice(i, 1);
    }

    // 8. Refresh modified pixels on offscreen terrain bitmap
    this.terrain.rebuildDirtyRegion();
  }

  private stepBrood(dt: number): void {
    const nursery = this.getChamber('nursery');
    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      if (b.carriedByAntId !== null) continue;
      // Gently settle onto chamber floor
      const floorY = this.findFloorY(b.x, b.y);
      if (b.y < floorY) b.y = Math.min(floorY, b.y + 18 * dt);

      b.age += dt;
      if (b.stage === 'egg' && b.age > 42) {
        b.stage = 'larva';
        b.age = 0;
        b.fed = 0.15;
      } else if (b.stage === 'larva' && b.age > 62 && b.fed >= 0.7) {
        b.stage = 'pupa';
        b.age = 0;
      } else if (b.stage === 'pupa' && b.age > 55) {
        // Eclose into a new pale amber callow worker!
        if (this.ants.length < MAX_ANTS) {
          const roles: AntRole[] = ['nurse', 'excavator', 'forager', 'forager', 'excavator'];
          const role = roles[this.ants.length % roles.length];
          this.ants.push(
            this.createAnt(role, b.x, b.y, {
              ageSeconds: 0, // pale callow cuticle!
              task: 'tend_brood',
              energy: 0.9,
              cropFood: 0.4,
            })
          );
        }
        this.brood.splice(i, 1);
      } else if (b.stage === 'larva' && Math.hypot(b.x - nursery.cx, b.y - nursery.cy) < 26) {
        // Slow passive nourishment from nest humidity/feeding
        b.fed = Math.min(1, b.fed + dt * 0.008);
      }
    }
  }

  private stepSocialInteractions(): void {
    // Pairwise check on a sliding subset per frame for O(N) performance
    const n = this.ants.length;
    if (n < 2) return;
    const start = Math.floor(Math.random() * n);
    const checks = Math.min(n, 10);
    for (let k = 0; k < checks; k++) {
      const a = this.ants[(start + k) % n];
      if (a.role === 'queen' || a.task === 'trophallaxis' || a.task === 'digging' || a.isOnSurface) continue;
      if (a.carrying !== 'none') continue;
      for (let j = 0; j < n; j++) {
        const b = this.ants[j];
        if (b.id === a.id || b.role === 'queen' || b.task === 'trophallaxis' || b.isOnSurface) continue;
        if (b.carrying !== 'none') continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 9 && d2 > 1.5 && Math.random() < 0.04) {
          // Brief antennation & trophallaxis liquid food exchange
          const angleAB = Math.atan2(dy, dx);
          a.angle = angleAB;
          b.angle = angleAB + Math.PI;
          a.task = 'trophallaxis';
          b.task = 'trophallaxis';
          a.stateTimer = 0.55;
          b.stateTimer = 0.55;
          a.interactPartnerId = b.id;
          b.interactPartnerId = a.id;

          // Equalize liquid crop food
          const avgCrop = (a.cropFood + b.cropFood) * 0.5;
          a.cropFood = avgCrop;
          b.cropFood = avgCrop;
          a.energy = Math.min(1, a.energy + 0.08);
          b.energy = Math.min(1, b.energy + 0.08);

          this.pulses.push({
            x: (a.x + b.x) * 0.5,
            y: (a.y + b.y) * 0.5,
            life: 0.55,
            maxLife: 0.55,
          });
          break;
        }
      }
    }
  }

  private stepAnt(ant: AntAgent, dt: number, weather: WeatherState): void {
    ant.ageSeconds += dt;
    ant.antennaPhase += dt * (ant.role === 'queen' ? 4.2 : 9.5);
    ant.stateTimer -= dt;
    ant.energy = Math.max(0.08, ant.energy - dt * (ant.role === 'queen' ? 0.0022 : 0.0014));

    if (ant.role === 'queen') {
      this.stepQueen(ant, dt);
      return;
    }

    if (ant.task === 'trophallaxis') {
      ant.vx = 0;
      ant.vy = 0;
      if (ant.stateTimer <= 0) {
        ant.interactPartnerId = null;
        this.assignDefaultRoleTask(ant, weather);
      }
      return;
    }

    // Surface cold / rain physiological factor
    const isHarshSurface =
      weather.rainIntensity > 0.45 || weather.snowIntensity > 0.35 || weather.temperatureC < 2;
    const tempSpeedFactor = ant.isOnSurface
      ? Math.max(0.45, Math.min(1.22, 0.55 + weather.temperatureC * 0.025))
      : 1.0;

    // Rain retreat reflex for any ant currently on the grassy surface!
    if (ant.isOnSurface && isHarshSurface && ant.task !== 'retreat_rain' && ant.task !== 'return_food') {
      ant.task = 'retreat_rain';
    }

    // Role state machines
    switch (ant.task) {
      case 'attend_queen':
        this.behaviorAttendQueen(ant, dt);
        break;
      case 'tend_brood':
        this.behaviorTendBrood(ant, dt);
        break;
      case 'carry_brood':
        this.behaviorCarryBrood(ant, dt);
        break;
      case 'seek_dig':
        this.behaviorSeekDig(ant, dt);
        break;
      case 'digging':
        this.behaviorDigging(ant, dt);
        break;
      case 'haul_dirt':
        this.behaviorHaulDirt(ant, dt, isHarshSurface);
        break;
      case 'emerge':
        this.behaviorEmerge(ant, dt, isHarshSurface);
        break;
      case 'forage_surface':
        this.behaviorForageSurface(ant, dt, weather, tempSpeedFactor);
        break;
      case 'return_food':
        this.behaviorReturnFood(ant, dt, weather, tempSpeedFactor);
        break;
      case 'retreat_rain':
        this.behaviorRetreatRain(ant, dt, tempSpeedFactor);
        break;
      case 'plug_entrance':
        this.behaviorPlugEntrance(ant, dt, isHarshSurface);
        break;
      default:
        this.behaviorWanderNest(ant, dt, weather);
        break;
    }
  }

  private assignDefaultRoleTask(ant: AntAgent, weather: WeatherState): void {
    const harsh = weather.rainIntensity > 0.45 || weather.snowIntensity > 0.35 || weather.temperatureC < 2;
    if (ant.role === 'nurse') {
      ant.task = Math.random() < 0.48 ? 'attend_queen' : 'tend_brood';
    } else if (ant.role === 'excavator') {
      ant.task = harsh && Math.random() < 0.25 ? 'plug_entrance' : 'seek_dig';
    } else {
      if (harsh) {
        ant.task = Math.random() < 0.4 ? 'plug_entrance' : 'wander_nest';
      } else {
        ant.task = 'emerge';
      }
    }
  }

  private stepQueen(queen: AntAgent, dt: number): void {
    const royal = this.getChamber('royal');
    const floorY = this.findFloorY(queen.x, royal.cy);

    if (queen.task === 'queen_lay') {
      queen.vx = 0;
      queen.vy = 0;
      if (queen.stateTimer <= 0) {
        // Deposit a pearlescent egg right behind her gaster
        const backX = queen.x - Math.cos(queen.angle) * 6.5;
        const clampedX = Math.max(royal.cx - royal.rx + 4, Math.min(royal.cx + royal.rx - 4, backX));
        const eggY = this.findFloorY(clampedX, royal.cy);
        this.brood.push({
          id: this.nextBroodId++,
          stage: 'egg',
          x: clampedX,
          y: eggY,
          age: 0,
          fed: 0,
          carriedByAntId: null,
        });
        queen.energy = Math.max(0.35, queen.energy - 0.14);
        queen.task = 'queen_rest';
        queen.stateTimer = 8 + Math.random() * 8;
      }
      return;
    }

    // Slow, regal shifting along the Royal Chamber floor
    if (queen.stateTimer <= 0) {
      if (queen.energy > 0.62 && this.brood.length < 28 && this.ants.length < MAX_ANTS) {
        queen.task = 'queen_lay';
        queen.stateTimer = 2.6;
        return;
      }
      // Pick a nearby resting spot on the Royal Chamber floor
      queen.targetX = royal.cx + (Math.random() - 0.5) * (royal.rx * 0.95);
      queen.targetY = this.findFloorY(queen.targetX, royal.cy);
      queen.stateTimer = 5 + Math.random() * 6;
    }

    const dx = queen.targetX - queen.x;
    if (Math.abs(dx) > 1.2) {
      const dir = Math.sign(dx);
      const speed = 4.2;
      queen.x += dir * speed * dt;
      queen.y += (floorY - queen.y) * Math.min(1, dt * 8);
      queen.angle = dir > 0 ? 0 : Math.PI;
      queen.gaitPhase += dt * 7;
    } else {
      queen.y += (floorY - queen.y) * Math.min(1, dt * 8);
      queen.vx = 0;
      queen.vy = 0;
    }
  }

  private behaviorAttendQueen(ant: AntAgent, dt: number): void {
    const queen = this.ants[0];
    const royal = this.getChamber('royal');
    if (!queen) return;

    // Check if there is an egg in the Royal Chamber that needs moving to the Nursery!
    const royalEgg = this.brood.find(
      (b) =>
        b.stage === 'egg' &&
        b.carriedByAntId === null &&
        Math.hypot(b.x - royal.cx, b.y - royal.cy) < royal.rx + 8
    );
    if (royalEgg && Math.hypot(ant.x - royalEgg.x, ant.y - royalEgg.y) < 28) {
      if (Math.hypot(ant.x - royalEgg.x, ant.y - royalEgg.y) < 3.5) {
        royalEgg.carriedByAntId = ant.id;
        ant.carrying = 'egg';
        ant.carryingBroodId = royalEgg.id;
        ant.task = 'carry_brood';
        return;
      }
      this.moveUndergroundToward(ant, royalEgg.x, royalEgg.y, 14, dt);
      return;
    }

    const distQ = Math.hypot(ant.x - queen.x, ant.y - queen.y);
    if (distQ > 26) {
      this.followFlowField(ant, this.distRoyal, 16, dt);
      return;
    }

    // Orbit/face the Queen respectfully on the chamber floor
    const desiredDist = 7.5 + (ant.id % 4) * 2.2;
    if (distQ > desiredDist + 2) {
      this.moveUndergroundToward(ant, queen.x + (ant.x < queen.x ? -desiredDist : desiredDist), queen.y, 12, dt);
    } else {
      // Face the queen & feed her via trophallaxis if hungry
      ant.angle = Math.atan2(queen.y - ant.y, queen.x - ant.x);
      ant.vx = 0;
      ant.vy = 0;
      if (queen.energy < 0.88 && ant.cropFood > 0.15 && ant.stateTimer <= 0) {
        const transfer = Math.min(0.18, ant.cropFood);
        ant.cropFood -= transfer;
        queen.energy = Math.min(1, queen.energy + transfer * 1.15);
        ant.stateTimer = 2.6 + Math.random() * 2;
        this.pulses.push({
          x: (ant.x + queen.x) * 0.5,
          y: (ant.y + queen.y) * 0.5,
          life: 0.65,
          maxLife: 0.65,
        });
      } else if (ant.cropFood <= 0.15) {
        // Go sip from granary then return
        ant.task = 'tend_brood';
      }
    }
  }

  private behaviorTendBrood(ant: AntAgent, dt: number): void {
    const nursery = this.getChamber('nursery');
    const granary = this.getChamber('granary');

    // Refill liquid food crop at the granary if low
    if (ant.cropFood < 0.25 && this.foodStoreTotal > 1) {
      const distG = Math.hypot(ant.x - granary.cx, ant.y - granary.cy);
      if (distG > 14) {
        this.followFlowField(ant, this.distGranary, 17, dt);
        return;
      }
      ant.cropFood = 0.88;
      this.foodStoreTotal = Math.max(0, this.foodStoreTotal - 0.5);
      if (this.storedFood.length > 4 && Math.random() < 0.3) {
        this.storedFood.pop();
      }
      if (Math.random() < 0.45) {
        ant.task = 'attend_queen';
        return;
      }
    }

    // Move to Nursery and tend/feed larvae
    const distN = Math.hypot(ant.x - nursery.cx, ant.y - nursery.cy);
    if (distN > 22) {
      this.followFlowField(ant, this.distNursery, 16, dt);
      return;
    }

    const hungryLarva = this.brood.find(
      (b) => b.stage === 'larva' && b.carriedByAntId === null && b.fed < 0.95
    );
    if (hungryLarva) {
      const d = Math.hypot(ant.x - hungryLarva.x, ant.y - hungryLarva.y);
      if (d > 3.2) {
        this.moveUndergroundToward(ant, hungryLarva.x, hungryLarva.y, 13, dt);
      } else {
        ant.angle = Math.atan2(hungryLarva.y - ant.y, hungryLarva.x - ant.x);
        hungryLarva.fed = Math.min(1, hungryLarva.fed + dt * 0.22);
        ant.cropFood = Math.max(0, ant.cropFood - dt * 0.08);
        if (ant.stateTimer <= 0) {
          ant.stateTimer = 2.4;
          this.pulses.push({
            x: hungryLarva.x,
            y: hungryLarva.y - 1,
            life: 0.45,
            maxLife: 0.45,
          });
        }
      }
    } else {
      // Gently patrol nursery floor
      if (ant.stateTimer <= 0) {
        ant.targetX = nursery.cx + (Math.random() - 0.5) * nursery.rx * 1.1;
        ant.targetY = this.findFloorY(ant.targetX, nursery.cy);
        ant.stateTimer = 2.5 + Math.random() * 2.5;
        if (Math.random() < 0.25) ant.task = 'attend_queen';
      }
      this.moveUndergroundToward(ant, ant.targetX, ant.targetY, 11, dt);
    }
  }

  private behaviorCarryBrood(ant: AntAgent, dt: number): void {
    const nursery = this.getChamber('nursery');
    const broodItem = this.brood.find((b) => b.id === ant.carryingBroodId);
    if (!broodItem) {
      ant.carrying = 'none';
      ant.carryingBroodId = undefined;
      ant.task = 'tend_brood';
      return;
    }

    // Keep brood right in front of ant's mandibles
    broodItem.x = ant.x + Math.cos(ant.angle) * 2.8;
    broodItem.y = ant.y + Math.sin(ant.angle) * 2.8;

    const distN = Math.hypot(ant.x - nursery.cx, ant.y - nursery.cy);
    if (distN > 10) {
      this.followFlowField(ant, this.distNursery, 15, dt);
      return;
    }

    // Drop egg gently on nursery floor
    broodItem.carriedByAntId = null;
    broodItem.x = nursery.cx + (Math.random() - 0.5) * (nursery.rx * 0.85);
    broodItem.y = this.findFloorY(broodItem.x, nursery.cy);
    ant.carrying = 'none';
    ant.carryingBroodId = undefined;
    ant.task = 'attend_queen';
  }

  private stepSurfaceSeparation(dt: number): void {
    const surfaceAnts: AntAgent[] = [];
    for (let i = 0; i < this.ants.length; i++) {
      if (this.ants[i].isOnSurface) surfaceAnts.push(this.ants[i]);
    }
    const n = surfaceAnts.length;
    for (let i = 0; i < n; i++) {
      const a = surfaceAnts[i];
      // Gently relax lane offset back toward natural personal lane
      const homeLane = ((a.id % 5) - 2) * 0.42;
      a.surfaceLaneOffset += (homeLane - a.surfaceLaneOffset) * Math.min(1, dt * 2.5);

      for (let j = i + 1; j < n; j++) {
        const b = surfaceAnts[j];
        const dx = b.x - a.x;
        const absDx = Math.abs(dx);
        if (absDx < 5.5) {
          // Gently separate passing surface ants horizontally & stagger depth lanes so they walk cleanly past each other
          const push = (5.5 - absDx) * 2.4 * dt;
          const dir = dx === 0 ? (a.id < b.id ? 1 : -1) : Math.sign(dx);
          a.x = Math.max(8, Math.min(GRID_W - 8, a.x - dir * push));
          b.x = Math.max(8, Math.min(GRID_W - 8, b.x + dir * push));
          a.surfaceLaneOffset = Math.max(-1.6, a.surfaceLaneOffset - 1.2 * dt);
          b.surfaceLaneOffset = Math.min(1.6, b.surfaceLaneOffset + 1.2 * dt);
        }
      }
    }
  }

  private findClosestTipIndex(x: number, y: number): number {
    let bestIdx = -1;
    let bestD = Infinity;
    for (let i = 0; i < this.terrain.tunnelTips.length; i++) {
      const tip = this.terrain.tunnelTips[i];
      const d = Math.hypot(x - tip.x, y - tip.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private behaviorSeekDig(ant: AntAgent, dt: number): void {
    if (this.terrain.tunnelTips.length === 0) {
      ant.task = 'wander_nest';
      return;
    }

    // Check if physically right at ANY active tunnel frontier face!
    const closestIdx = this.findClosestTipIndex(ant.x, ant.y);
    if (closestIdx >= 0) {
      const tip = this.terrain.tunnelTips[closestIdx];
      const distTip = Math.hypot(ant.x - tip.x, ant.y - tip.y);
      if (distTip <= 5.2) {
        ant.task = 'digging';
        ant.stateTimer = 0.9 + Math.random() * 0.55;
        ant.angle = Math.atan2(tip.y - ant.y, tip.x - ant.x);
        return;
      }
    }

    // Navigate smoothly through the real tunnel corridors via the multi-source dig-tip BFS field!
    // Never dig remotely—only walk until physically touching the frontier face.
    this.followFlowField(ant, this.distDigTips, 16.5, dt);
  }

  private behaviorDigging(ant: AntAgent, dt: number): void {
    const closestIdx = this.findClosestTipIndex(ant.x, ant.y);
    if (closestIdx < 0) {
      ant.task = 'seek_dig';
      return;
    }
    const tip = this.terrain.tunnelTips[closestIdx];
    const distTip = Math.hypot(ant.x - tip.x, ant.y - tip.y);

    // STRICT PHYSICAL RULE: An ant can ONLY dig when it is physically right at the soil face!
    if (distTip > 7.2) {
      ant.task = 'seek_dig';
      return;
    }

    // Orient mandibles straight toward the solid soil frontier
    ant.angle = Math.atan2(tip.y - ant.y, tip.x - ant.x);
    ant.gaitPhase += dt * 15;

    if (Math.random() < 0.25) {
      this.dirtParticles.push({
        x: ant.x + Math.cos(ant.angle) * 2.4,
        y: ant.y + Math.sin(ant.angle) * 2.4,
        vx: (Math.random() - 0.5) * 14,
        vy: -5 - Math.random() * 8,
        r: 132,
        g: 92,
        b: 56,
        life: 0.35,
        maxLife: 0.35,
      });
    }

    if (ant.stateTimer > 0) return;

    // Physically chew a small bite directly at the ant's mandibles!
    const biteX = ant.x + Math.cos(ant.angle) * 2.4;
    const biteY = ant.y + Math.sin(ant.angle) * 2.4;
    const biteRad = tip.kind === 'chamber_seed' ? 2.15 : 1.85;
    let dirtColor: [number, number, number] | null = null;
    let dugCells = 0;

    for (let dy = -Math.ceil(biteRad); dy <= Math.ceil(biteRad); dy++) {
      for (let dx = -Math.ceil(biteRad); dx <= Math.ceil(biteRad); dx++) {
        if (dx * dx + dy * dy <= biteRad * biteRad) {
          const c = this.terrain.excavateCell(Math.round(biteX + dx), Math.round(biteY + dy));
          if (c) {
            dirtColor = c;
            dugCells++;
          }
        }
      }
    }

    // Advance frontier marker ONLY now that this ant physically cleared the soil at the tip
    if (dugCells > 0) {
      this.terrain.advanceTunnelTip(closestIdx);
      this.terrain.addPheromone('dig', tip.x, tip.y, 0.5);
    } else if (this.terrain.isPassable(tip.x, tip.y)) {
      this.terrain.advanceTunnelTip(closestIdx);
    }

    if (dirtColor) {
      ant.carrying = 'dirt';
      ant.carryingDirtColor = dirtColor;
      ant.task = 'haul_dirt';
    } else {
      ant.task = 'seek_dig';
    }
  }

  private behaviorHaulDirt(ant: AntAgent, dt: number, isHarshSurface: boolean): void {
    const ent = this.terrain.entrances[0];
    if (!ent) {
      ant.carrying = 'none';
      ant.task = 'seek_dig';
      return;
    }

    if (!ant.isOnSurface) {
      const distEnt = Math.hypot(ant.x - ent.x, ant.y - ent.y);
      if (distEnt > 4.8) {
        this.followFlowField(ant, this.distEntrance, 16, dt);
        return;
      }

      // If raining heavily, reinforce entrance rim from just inside and go back to digging
      if (isHarshSurface) {
        this.terrain.depositMoundGrain(
          ent.x + (ant.id % 2 === 0 ? 4 : -4),
          ant.carryingDirtColor ?? [122, 84, 52]
        );
        ent.pluggedAmount = Math.min(1, ent.pluggedAmount + 0.08);
        ant.carrying = 'none';
        ant.task = 'seek_dig';
        return;
      }

      // Step cleanly out onto chosen outer flank of the anthill crater
      const dropSide: -1 | 1 = ant.id % 2 === 0 ? 1 : -1;
      ant.isOnSurface = true;
      ant.forageDir = dropSide;
      ant.x = ent.x + dropSide * 3.5;
      ant.y = this.terrain.getSurfaceY(ant.x) - 1.1;
      ant.targetX = ent.x + dropSide * (10 + (ant.id % 8) * 2.0);
      return;
    }

    // Walk smoothly down the outer slope of the anthill mound to drop the sand pellet
    const dx = ant.targetX - ant.x;
    if (Math.abs(dx) > 1.8) {
      const moveDir = Math.sign(dx);
      ant.x += moveDir * 15 * dt;
      const sy0 = this.terrain.getSurfaceY(ant.x - 1);
      const sy1 = this.terrain.getSurfaceY(ant.x + 1);
      ant.y = this.terrain.getSurfaceY(ant.x) - 1.1 + ant.surfaceLaneOffset * 0.4;
      const slopeAngle = Math.atan2(sy1 - sy0, 2);
      ant.angle = moveDir > 0 ? slopeAngle : Math.PI + slopeAngle;
      ant.gaitPhase += dt * 21;
      return;
    }

    // Deposit sand grain onto the outer anthill slope & walk smoothly back down into the shaft!
    this.terrain.depositMoundGrain(ant.x, ant.carryingDirtColor ?? [128, 88, 56]);
    ant.carrying = 'none';
    ant.carryingDirtColor = undefined;
    ant.task = 'retreat_rain';
  }

  private behaviorPlugEntrance(ant: AntAgent, dt: number, isHarshSurface: boolean): void {
    const ent = this.terrain.entrances[0];
    if (!ent || !isHarshSurface) {
      if (ent) ent.pluggedAmount = Math.max(0, ent.pluggedAmount - dt * 0.2);
      ant.task = ant.role === 'excavator' ? 'seek_dig' : 'emerge';
      return;
    }
    const dist = Math.hypot(ant.x - ent.x, ant.y - (ent.y + 6));
    if (dist > 7) {
      this.followFlowField(ant, this.distEntrance, 15, dt);
    } else {
      ant.angle = -Math.PI * 0.5 + Math.sin(ant.antennaPhase * 0.3) * 0.4;
      ant.vx = 0;
      ant.vy = 0;
      ent.pluggedAmount = Math.min(1, ent.pluggedAmount + dt * 0.05);
    }
  }

  private behaviorEmerge(ant: AntAgent, dt: number, isHarshSurface: boolean): void {
    const ent = this.terrain.entrances[0];
    if (!ent) return;
    if (isHarshSurface) {
      ant.task = 'plug_entrance';
      return;
    }

    const dist = Math.hypot(ant.x - ent.x, ant.y - ent.y);
    if (dist > 4.5) {
      this.followFlowField(ant, this.distEntrance, 17, dt);
      return;
    }

    // Choose outward direction cleanly from pheromone OUTSIDE the anthill (prevents entrance U-turns!)
    const leftP = this.terrain.samplePheromone('food', ent.x - 24, ent.y);
    const rightP = this.terrain.samplePheromone('food', ent.x + 24, ent.y);
    let chosenDir: -1 | 1;
    if (leftP > rightP + 0.04) chosenDir = -1;
    else if (rightP > leftP + 0.04) chosenDir = 1;
    else chosenDir = Math.random() < 0.5 ? -1 : 1;

    ant.isOnSurface = true;
    ant.forageDir = chosenDir;
    ant.x = ent.x + chosenDir * 4.0;
    ant.y = this.terrain.getSurfaceY(ant.x) - 1.1;
    ant.angle = chosenDir > 0 ? 0 : Math.PI;
    ant.task = 'forage_surface';
    ant.stateTimer = 22 + Math.random() * 20;
  }

  private behaviorForageSurface(
    ant: AntAgent,
    dt: number,
    weather: WeatherState,
    tempSpeedFactor: number
  ): void {
    ant.isOnSurface = true;
    const ent = this.terrain.entrances[0];

    // 1. Check for nearby landed surface food!
    for (let i = 0; i < this.surfaceFoods.length; i++) {
      const f = this.surfaceFoods[i];
      if (f.amount <= 0 || f.fallOffsetY < -1.5) continue;
      const dist = Math.abs(ant.x - f.x);
      if (dist < f.radius + 3.0) {
        f.amount = Math.max(0, f.amount - 1);
        ant.carrying = 'food';
        ant.carryingFoodKind = f.kind;
        ant.cropFood = 1.0;
        ant.task = 'return_food';
        if (!ent || Math.abs(ant.x - ent.x) > 18) {
          this.terrain.addPheromone('food', ant.x, ant.y, 0.95);
        }
        return;
      }
      // Natural antennal scent lock within 34 grid units
      if (dist < 34) {
        ant.forageDir = f.x > ant.x ? 1 : -1;
      }
    }

    // 2. Respect viewport boundaries (turn around smoothly near screen edges)
    if (ant.x < 14) ant.forageDir = 1;
    if (ant.x > GRID_W - 14) ant.forageDir = -1;

    // 3. Only explore outward or follow food pheromone AWAY from the anthill (never U-turn onto mound!)
    const distFromEnt = ent ? Math.abs(ant.x - ent.x) : 999;
    if (distFromEnt > 32) {
      const aheadP = this.terrain.samplePheromone('food', ant.x + ant.forageDir * 10, ant.y);
      if (aheadP < 0.04 && Math.random() < 0.004) {
        ant.forageDir = ant.forageDir > 0 ? -1 : 1;
      }
    }

    // 4. Wind resistance on surface + natural terrain slope alignment
    const windDirX = Math.sin((weather.windDirectionDeg * Math.PI) / 180);
    const moveDir = ant.forageDir;
    const headwindPenalty = Math.max(
      0.55,
      1 - Math.max(0, -moveDir * windDirX) * (weather.windSpeedKmh / 95)
    );
    const speed = 19.5 * tempSpeedFactor * headwindPenalty;

    ant.x = Math.max(8, Math.min(GRID_W - 8, ant.x + moveDir * speed * dt));
    const sy0 = this.terrain.getSurfaceY(ant.x - 1);
    const sy1 = this.terrain.getSurfaceY(ant.x + 1);
    ant.y = this.terrain.getSurfaceY(ant.x) - 1.1 + ant.surfaceLaneOffset * 0.45;
    const slopeAngle = Math.atan2(sy1 - sy0, 2);
    ant.angle = moveDir > 0 ? slopeAngle : Math.PI + slopeAngle;
    ant.gaitPhase += dt * speed * 1.45;

    if (ant.stateTimer <= 0 && ent) {
      ant.task = 'retreat_rain';
    }
  }

  private behaviorReturnFood(
    ant: AntAgent,
    dt: number,
    weather: WeatherState,
    tempSpeedFactor: number
  ): void {
    const ent = this.terrain.entrances[0];
    const granary = this.getChamber('granary');
    if (!ent || !granary) return;

    // Lay chemical food-recruitment pheromone trail OUTSIDE the entrance crater (>18px away)
    // so emerging scouts follow trails out to food instead of looping on top of the anthill!
    ant.lastPheromoneDrop += dt;
    if (ant.lastPheromoneDrop > 0.09) {
      if (!ant.isOnSurface || Math.abs(ant.x - ent.x) > 18) {
        this.terrain.addPheromone('food', ant.x, ant.y, 0.55);
      }
      ant.lastPheromoneDrop = 0;
    }

    if (ant.isOnSurface) {
      const dx = ent.x - ant.x;
      if (Math.abs(dx) < 3.2) {
        // Smoothly descend into the entrance shaft
        ant.isOnSurface = false;
        ant.x = ent.x;
        ant.y = ent.y + 4.5;
        ant.angle = Math.PI * 0.5;
        return;
      }
      const moveDir = Math.sign(dx);
      const speed = 18.5 * tempSpeedFactor * (weather.rainIntensity > 0.3 ? 1.15 : 1.0);
      ant.x += moveDir * speed * dt;
      const sy0 = this.terrain.getSurfaceY(ant.x - 1);
      const sy1 = this.terrain.getSurfaceY(ant.x + 1);
      ant.y = this.terrain.getSurfaceY(ant.x) - 1.1 + ant.surfaceLaneOffset * 0.45;
      const slopeAngle = Math.atan2(sy1 - sy0, 2);
      ant.angle = moveDir > 0 ? slopeAngle : Math.PI + slopeAngle;
      ant.gaitPhase += dt * speed * 1.45;
      return;
    }

    // Underground: march straight to the Granary
    const distG = Math.hypot(ant.x - granary.cx, ant.y - granary.cy);
    if (distG > 11) {
      this.followFlowField(ant, this.distGranary, 18, dt);
      return;
    }

    // Deposit harvested food into Granary!
    const dropX = granary.cx + (Math.random() - 0.5) * (granary.rx * 1.1);
    const dropY = this.findFloorY(dropX, granary.cy) - Math.random() * 1.5;
    if (this.storedFood.length < 48) {
      this.storedFood.push({
        x: dropX,
        y: dropY,
        kind: ant.carryingFoodKind ?? 'crumb',
        amount: 1,
      });
    }
    this.foodStoreTotal += 1;
    ant.energy = Math.min(1, ant.energy + 0.25);
    ant.carrying = 'none';
    ant.carryingFoodKind = undefined;

    // Brief rest inside granary before next foraging sortie so traffic stays natural and spaced
    const harsh = weather.rainIntensity > 0.45 || weather.snowIntensity > 0.35 || weather.temperatureC < 2;
    ant.task = harsh ? 'wander_nest' : 'wander_nest';
    ant.stateTimer = harsh ? 5 : 1.6 + Math.random() * 2.8;
  }

  private behaviorRetreatRain(ant: AntAgent, dt: number, tempSpeedFactor: number): void {
    const ent = this.terrain.entrances[0];
    if (!ent) return;
    if (ant.isOnSurface) {
      const dx = ent.x - ant.x;
      if (Math.abs(dx) < 3.2) {
        ant.isOnSurface = false;
        ant.x = ent.x;
        ant.y = ent.y + 4.5;
        ant.angle = Math.PI * 0.5;
        // Send excavators straight back down to dig tips; foragers rest briefly underground
        ant.task = ant.role === 'excavator' ? 'seek_dig' : 'wander_nest';
        ant.stateTimer = 3.5 + Math.random() * 3.5;
        return;
      }
      const moveDir = Math.sign(dx);
      const speed = 21 * tempSpeedFactor;
      ant.x += moveDir * speed * dt;
      const sy0 = this.terrain.getSurfaceY(ant.x - 1);
      const sy1 = this.terrain.getSurfaceY(ant.x + 1);
      ant.y = this.terrain.getSurfaceY(ant.x) - 1.1 + ant.surfaceLaneOffset * 0.45;
      const slopeAngle = Math.atan2(sy1 - sy0, 2);
      ant.angle = moveDir > 0 ? slopeAngle : Math.PI + slopeAngle;
      ant.gaitPhase += dt * speed * 1.5;
    } else {
      ant.task = ant.role === 'excavator' ? 'seek_dig' : 'wander_nest';
    }
  }

  private behaviorWanderNest(ant: AntAgent, dt: number, weather: WeatherState): void {
    if (ant.stateTimer <= 0) {
      ant.stateTimer = 3 + Math.random() * 4;
      this.assignDefaultRoleTask(ant, weather);
      return;
    }
    // Follow actual BFS flow fields inside the nest so ants never get stuck beneath the entrance shaft
    const targetField = ant.id % 2 === 0 ? this.distGranary : this.distNursery;
    this.followFlowField(ant, targetField, 13, dt);
  }

  private followFlowField(ant: AntAgent, field: Uint16Array, speed: number, dt: number): void {
    const dir = this.sampleFieldDirection(field, ant.x, ant.y);
    if (!dir) {
      // Gentle jitter to find nearest passable tunnel pixel
      const a = ant.angle + (Math.random() - 0.5) * 1.2;
      const nx = ant.x + Math.cos(a) * speed * dt;
      const ny = ant.y + Math.sin(a) * speed * dt;
      if (this.terrain.isPassable(nx, ny)) {
        ant.x = nx;
        ant.y = ny;
        ant.angle = a;
      } else {
        ant.angle += 0.9;
      }
      return;
    }

    const desiredAngle = Math.atan2(dir.dy, dir.dx);
    // Smooth steering
    let diff = desiredAngle - ant.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    ant.angle += diff * Math.min(1, dt * 14);

    let nx = ant.x + dir.dx * speed * dt;
    let ny = ant.y + dir.dy * speed * dt;

    // Gently bias toward chamber floor when walking mostly horizontally in a wide chamber
    if (Math.abs(dir.dx) > 0.7 && this.terrain.isPassable(nx, ny + 2.2) && this.terrain.isPassable(nx, ny + 3.2)) {
      ny += 6 * dt;
    }

    if (this.terrain.isPassable(nx, ny)) {
      ant.x = nx;
      ant.y = ny;
      ant.gaitPhase += dt * speed * 1.4;
    } else if (this.terrain.isPassable(nx, ant.y)) {
      ant.x = nx;
      ant.gaitPhase += dt * speed * 1.1;
    } else if (this.terrain.isPassable(ant.x, ny)) {
      ant.y = ny;
      ant.gaitPhase += dt * speed * 1.1;
    } else {
      // Escape tiny corner catch
      const nudgeX = ant.x + (Math.random() - 0.5) * 2.5;
      const nudgeY = ant.y + (Math.random() - 0.5) * 2.5;
      if (this.terrain.isPassable(nudgeX, nudgeY)) {
        ant.x = nudgeX;
        ant.y = nudgeY;
      }
    }
  }

  private moveUndergroundToward(
    ant: AntAgent,
    tx: number,
    ty: number,
    speed: number,
    dt: number
  ): boolean {
    const dx = tx - ant.x;
    const dy = ty - ant.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.8) return true;

    const baseAngle = Math.atan2(dy, dx);
    // Try direct heading, then progressively wider steering probes along tunnel walls
    const offsets = [0, 0.4, -0.4, 0.85, -0.85, 1.35, -1.35];
    for (let i = 0; i < offsets.length; i++) {
      const a = baseAngle + offsets[i];
      const nx = ant.x + Math.cos(a) * speed * dt;
      const ny = ant.y + Math.sin(a) * speed * dt;
      if (this.terrain.isPassable(nx, ny)) {
        ant.x = nx;
        ant.y = ny;
        ant.angle = a;
        ant.gaitPhase += dt * speed * 1.4;
        return true;
      }
    }
    return false;
  }

  public getStats(weather: WeatherState): ColonyStats {
    let foragers = 0;
    let excavators = 0;
    let nurses = 0;
    let surfaceCount = 0;

    for (let i = 0; i < this.ants.length; i++) {
      const a = this.ants[i];
      if (a.isOnSurface) surfaceCount++;
      if (a.role === 'forager' || a.role === 'scout') foragers++;
      else if (a.role === 'excavator') excavators++;
      else if (a.role === 'nurse') nurses++;
    }

    let eggs = 0;
    let larvae = 0;
    let pupae = 0;
    for (let i = 0; i < this.brood.length; i++) {
      const s = this.brood[i].stage;
      if (s === 'egg') eggs++;
      else if (s === 'larva') larvae++;
      else pupae++;
    }

    const queen = this.ants[0];
    const queenStatus = !queen
      ? 'Resting'
      : queen.task === 'queen_lay'
        ? 'Laying eggs'
        : queen.energy > 0.78
          ? 'Well-fed & attended'
          : 'Receiving trophallaxis';

    let surfaceActivity = 'Active foraging';
    if (weather.rainIntensity > 0.45) surfaceActivity = 'Sheltering from rain';
    else if (weather.snowIntensity > 0.35 || weather.temperatureC < 2) surfaceActivity = 'Cold dormancy';
    else if (surfaceCount === 0) surfaceActivity = 'Scouts preparing';
    else if (this.surfaceFoods.length > 0 && surfaceCount > 4) surfaceActivity = `Harvesting (${surfaceCount} outside)`;
    else surfaceActivity = `Scouting (${surfaceCount} outside)`;

    return {
      workers: Math.max(0, this.ants.length - 1),
      foragers,
      excavators,
      nurses,
      eggs,
      larvae,
      pupae,
      foodStores: Math.round(this.foodStoreTotal),
      tunnelCellsExcavated: this.terrain.excavatedCount,
      queenEnergy: queen?.energy ?? 0.8,
      queenStatus,
      surfaceActivity,
      colonyAgeMinutes: Math.floor(this.colonyAgeSeconds / 60),
    };
  }
}
