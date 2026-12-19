import { FoodKind } from '../types/simulation';

export type GrassTuftKind = 'lush' | 'tall' | 'clover' | 'wildflower';

export interface PhotorealAssets {
  soilStrata: HTMLImageElement;
  tunnelBackwall: HTMLImageElement;
  skyClearDay: HTMLImageElement;
  skyGoldenHour: HTMLImageElement;
  skyStormRain: HTMLImageElement;
  skyStarryNight: HTMLImageElement;
  foodSprites: Partial<Record<FoodKind, HTMLCanvasElement>>;
  grassSprites: Partial<Record<GrassTuftKind, HTMLCanvasElement>>;
  ready: boolean;
}

const SCENE_ASSET_URLS = {
  soilStrata: '/src/assets/images/soil_strata_photoreal_1797450599127.jpg',
  tunnelBackwall: '/src/assets/images/tunnel_backwall_photoreal_1797450598896.jpg',
  skyClearDay: '/src/assets/images/sky_clear_day_1797450601061.jpg',
  skyGoldenHour: '/src/assets/images/sky_golden_hour_1797450600689.jpg',
  skyStormRain: '/src/assets/images/sky_storm_rain_1797450603513.jpg',
  skyStarryNight: '/src/assets/images/sky_starry_night_1797450603954.jpg',
} as const;

const FOOD_ASSET_URLS: Partial<Record<FoodKind, string>> = {
  berry: '/src/assets/images/food_berry_macro_1797452235109.jpg',
  apple: '/src/assets/images/food_apple_macro_1797452235194.jpg',
  crumb: '/src/assets/images/food_crumb_macro_1797452235359.jpg',
  seed: '/src/assets/images/food_seed_macro_1797452237273.jpg',
};

const GRASS_ASSET_URLS: Record<GrassTuftKind, string> = {
  lush: '/src/assets/images/grass_tuft_lush_1797641508122.jpg',
  tall: '/src/assets/images/grass_tuft_tall_1797641509198.jpg',
  clover: '/src/assets/images/grass_clover_tuft_1797641509776.jpg',
  wildflower: '/src/assets/images/grass_wildflower_tuft_1797641510471.jpg',
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

/**
 * Extracts a clean, cropped, transparent-background photorealistic food sprite from a studio
 * white-background macro photo using border-seeded BFS flood fill so bright internal highlights
 * (such as wet apple flesh or bread pores) are preserved intact while the outer backdrop and
 * faint soft shadow become seamlessly transparent.
 */
function extractIsolatedFoodSprite(img: HTMLImageElement): HTMLCanvasElement | null {
  if (!isImageUsable(img)) return null;
  const size = 256;
  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const ctx = work.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, size, size);
  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;

  const visited = new Uint8Array(size * size);
  const isBg = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);
  let head = 0;
  let tail = 0;

  const isBackgroundCandidate = (idx: number): boolean => {
    const p = idx << 2;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    const luma = (r * 3 + g * 4 + b) >> 3;
    return luma > 218 && sat < 24;
  };

  for (let x = 0; x < size; x++) {
    const top = x;
    const bot = (size - 1) * size + x;
    if (isBackgroundCandidate(top)) {
      visited[top] = 1;
      isBg[top] = 1;
      queue[tail++] = top;
    }
    if (isBackgroundCandidate(bot)) {
      visited[bot] = 1;
      isBg[bot] = 1;
      queue[tail++] = bot;
    }
  }
  for (let y = 1; y < size - 1; y++) {
    const left = y * size;
    const right = y * size + (size - 1);
    if (isBackgroundCandidate(left)) {
      visited[left] = 1;
      isBg[left] = 1;
      queue[tail++] = left;
    }
    if (isBackgroundCandidate(right)) {
      visited[right] = 1;
      isBg[right] = 1;
      queue[tail++] = right;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % size;
    const cy = (cur / size) | 0;

    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx < size - 1 ? cur + 1 : -1,
      cy > 0 ? cur - size : -1,
      cy < size - 1 ? cur + size : -1,
    ];
    for (let i = 0; i < 4; i++) {
      const n = neighbors[i];
      if (n < 0 || visited[n]) continue;
      visited[n] = 1;
      if (isBackgroundCandidate(n)) {
        isBg[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  let minX = size;
  let minY = size;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx << 2;
      if (isBg[idx]) {
        data[p + 3] = 0;
        continue;
      }
      let bgNeighbors = 0;
      if (x > 0 && isBg[idx - 1]) bgNeighbors++;
      if (x < size - 1 && isBg[idx + 1]) bgNeighbors++;
      if (y > 0 && isBg[idx - size]) bgNeighbors++;
      if (y < size - 1 && isBg[idx + size]) bgNeighbors++;

      if (bgNeighbors > 0) {
        const luma = (data[p] * 3 + data[p + 1] * 4 + data[p + 2]) >> 3;
        const fade = luma > 205 ? 0.35 : 0.78;
        data[p + 3] = Math.round(255 * fade);
        data[p] = Math.round(data[p] * 0.88);
        data[p + 1] = Math.round(data[p + 1] * 0.88);
        data[p + 2] = Math.round(data[p + 2] * 0.88);
      }

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  if (maxX <= minX || maxY <= minY) return work;

  const pad = 2;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(size - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(size - sy, maxY - minY + 1 + pad * 2);

  const cropped = document.createElement('canvas');
  cropped.width = sw;
  cropped.height = sh;
  const cCtx = cropped.getContext('2d');
  if (!cCtx) return work;
  cCtx.drawImage(work, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropped;
}

/**
 * Extracts razor-sharp transparent botanical grass tufts from 8K studio white-background photos.
 * Handles enclosed white pockets between crisscrossing blades, cleanly unmixes white background
 * fringe on anti-aliased blade edges, and protects bright white daisy petals via yellow-center
 * proximity masking on the wildflower specimen.
 */
function extractIsolatedGrassSprite(
  img: HTMLImageElement,
  kind: GrassTuftKind
): HTMLCanvasElement | null {
  if (!isImageUsable(img)) return null;
  const size = 512;
  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const ctx = work.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, size, size);
  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;

  // For wildflower tuft, locate bright yellow daisy pollen centers to protect white petals nearby
  const protectedPetalMask = new Uint8Array(size * size);
  if (kind === 'wildflower') {
    const petalRadius = Math.round(size * 0.11);
    const petalR2 = petalRadius * petalRadius;
    const yellowSeeds: Array<{ x: number; y: number }> = [];

    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        const p = (y * size + x) << 2;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        // Bright warm daisy pollen center
        if (r > 205 && g > 165 && b < 78 && r - b > 130) {
          yellowSeeds.push({ x, y });
        }
      }
    }

    // Deduplicate nearby seed points to cluster centers so stamping is fast
    const clusters: Array<{ x: number; y: number }> = [];
    for (const s of yellowSeeds) {
      let merged = false;
      for (const c of clusters) {
        const dx = s.x - c.x;
        const dy = s.y - c.y;
        if (dx * dx + dy * dy < 900) {
          merged = true;
          break;
        }
      }
      if (!merged) clusters.push(s);
    }

    for (const c of clusters) {
      const y0 = Math.max(0, c.y - petalRadius);
      const y1 = Math.min(size - 1, c.y + petalRadius);
      const x0 = Math.max(0, c.x - petalRadius);
      const x1 = Math.min(size - 1, c.x + petalRadius);
      for (let y = y0; y <= y1; y++) {
        const dy = y - c.y;
        for (let x = x0; x <= x1; x++) {
          const dx = x - c.x;
          if (dx * dx + dy * dy <= petalR2) {
            protectedPetalMask[y * size + x] = 1;
          }
        }
      }
    }
  }

  // Border-seeded BFS to identify exterior white backdrop (including soft grey-white fringes)
  const visited = new Uint8Array(size * size);
  const exteriorBg = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);
  let head = 0;
  let tail = 0;

  const isExteriorWhite = (idx: number): boolean => {
    const p = idx << 2;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    const sat = maxC - minC;
    const luma = (r * 3 + g * 4 + b) >> 3;
    return luma > 228 && sat < 22 && minC > 212;
  };

  for (let x = 0; x < size; x++) {
    const top = x;
    const bot = (size - 1) * size + x;
    if (isExteriorWhite(top)) {
      visited[top] = 1;
      exteriorBg[top] = 1;
      queue[tail++] = top;
    }
    if (isExteriorWhite(bot)) {
      visited[bot] = 1;
      exteriorBg[bot] = 1;
      queue[tail++] = bot;
    }
  }
  for (let y = 1; y < size - 1; y++) {
    const left = y * size;
    const right = y * size + (size - 1);
    if (isExteriorWhite(left)) {
      visited[left] = 1;
      exteriorBg[left] = 1;
      queue[tail++] = left;
    }
    if (isExteriorWhite(right)) {
      visited[right] = 1;
      exteriorBg[right] = 1;
      queue[tail++] = right;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % size;
    const cy = (cur / size) | 0;
    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx < size - 1 ? cur + 1 : -1,
      cy > 0 ? cur - size : -1,
      cy < size - 1 ? cur + size : -1,
    ];
    for (let i = 0; i < 4; i++) {
      const n = neighbors[i];
      if (n < 0 || visited[n]) continue;
      visited[n] = 1;
      if (isExteriorWhite(n)) {
        exteriorBg[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  let minX = size;
  let minY = size;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx << 2;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      if (exteriorBg[idx]) {
        data[p + 3] = 0;
        continue;
      }

      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      const sat = maxC - minC;
      const luma = (r * 3 + g * 4 + b) >> 3;
      const isProtectedPetal = protectedPetalMask[idx] === 1;

      if (!isProtectedPetal) {
        // Key out enclosed white gaps between grass blades & smooth anti-aliased edge unmixing!
        if (minC > 224 && sat < 26) {
          data[p + 3] = 0;
          continue;
        }
        // Soft anti-aliased botanical edge matting: unmix white studio light from green blade rims
        if (minC > 168 && sat < 58 && luma > 186) {
          const t = Math.min(1, Math.max(0, (232 - minC) / 64));
          const alpha = Math.pow(t, 1.15);
          if (alpha < 0.04) {
            data[p + 3] = 0;
            continue;
          }
          // Un-premultiply against pure white (255,255,255) so edges have zero white halo against sky!
          const invA = 1 / Math.max(0.28, alpha);
          const ur = Math.max(0, Math.min(255, Math.round(255 - (255 - r) * invA)));
          const ug = Math.max(0, Math.min(255, Math.round(255 - (255 - g) * invA)));
          const ub = Math.max(0, Math.min(255, Math.round(255 - (255 - b) * invA)));
          data[p] = ur;
          data[p + 1] = ug;
          data[p + 2] = ub;
          data[p + 3] = Math.round(alpha * 255);
        }
      } else {
        // Inside daisy zone: still remove pure flat studio white gap pixels between petals
        if (r > 248 && g > 248 && b > 248) {
          data[p + 3] = 0;
          continue;
        }
      }

      if (data[p + 3] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Trim bottom root-plug slightly on lush specimen and apply subtle bottom root-edge feather
  // so every grass clump blends seamlessly into the 8K topsoil horizon!
  if (maxY > minY) {
    const contentH = maxY - minY;
    const effectiveMaxY = kind === 'lush' ? Math.round(maxY - contentH * 0.085) : maxY;
    const fadeRows = Math.max(6, Math.round(contentH * 0.055));
    for (let y = Math.max(minY, effectiveMaxY - fadeRows); y <= maxY; y++) {
      const fade = y >= effectiveMaxY ? 0 : Math.max(0, (effectiveMaxY - y) / fadeRows);
      for (let x = minX; x <= maxX; x++) {
        const p = (y * size + x) << 2;
        data[p + 3] = Math.round(data[p + 3] * fade);
      }
    }
    maxY = effectiveMaxY;
  }

  ctx.putImageData(imgData, 0, 0);
  if (maxX <= minX || maxY <= minY) return work;

  const pad = 2;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(size - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(size - sy, maxY - minY + 1 + pad * 2);

  const cropped = document.createElement('canvas');
  cropped.width = sw;
  cropped.height = sh;
  const cCtx = cropped.getContext('2d');
  if (!cCtx) return work;
  cCtx.drawImage(work, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropped;
}

export function createPhotorealAssets(onAssetLoaded?: () => void): PhotorealAssets {
  const bundle: PhotorealAssets = {
    soilStrata: new Image(),
    tunnelBackwall: new Image(),
    skyClearDay: new Image(),
    skyGoldenHour: new Image(),
    skyStormRain: new Image(),
    skyStarryNight: new Image(),
    foodSprites: {},
    grassSprites: {},
    ready: false,
  };

  const sceneKeys = Object.keys(SCENE_ASSET_URLS) as Array<keyof typeof SCENE_ASSET_URLS>;
  const foodKeys = Object.keys(FOOD_ASSET_URLS) as FoodKind[];
  const grassKeys = Object.keys(GRASS_ASSET_URLS) as GrassTuftKind[];
  let remaining = sceneKeys.length + foodKeys.length + grassKeys.length;

  const markOneDone = () => {
    remaining--;
    if (remaining <= 0) bundle.ready = true;
    onAssetLoaded?.();
  };

  for (const key of sceneKeys) {
    loadImage(SCENE_ASSET_URLS[key]).then((img) => {
      bundle[key] = img;
      markOneDone();
    });
  }

  for (const kind of foodKeys) {
    const url = FOOD_ASSET_URLS[kind];
    if (!url) continue;
    loadImage(url).then((img) => {
      const sprite = extractIsolatedFoodSprite(img);
      if (sprite) {
        bundle.foodSprites[kind] = sprite;
      }
      markOneDone();
    });
  }

  for (const kind of grassKeys) {
    loadImage(GRASS_ASSET_URLS[kind]).then((img) => {
      const sprite = extractIsolatedGrassSprite(img, kind);
      if (sprite) {
        bundle.grassSprites[kind] = sprite;
      }
      markOneDone();
    });
  }

  return bundle;
}

export function isImageUsable(img: HTMLImageElement | undefined): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth > 0);
}
