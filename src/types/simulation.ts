export type SkyCondition =
  | 'clear'
  | 'partly_cloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy_rain'
  | 'thunderstorm'
  | 'snow'
  | 'sleet';

export type WeatherOverrideId =
  | 'live'
  | 'sunny_breeze'
  | 'rainstorm'
  | 'thunderstorm'
  | 'high_wind'
  | 'snowfall'
  | 'clear_night'
  | 'golden_hour';

export interface HourlyForecastPoint {
  timeIso: string;
  hourLabel: string;
  tempC: number;
  weatherCode: number;
  precipProb: number;
  conditionLabel: string;
}

export interface WeatherState {
  locationName: string;
  regionName: string;
  latitude: number;
  longitude: number;
  temperatureC: number;
  feelsLikeC: number;
  humidityPct: number;
  pressureHpa: number;
  windSpeedKmh: number;
  windGustsKmh: number;
  windDirectionDeg: number;
  cloudCoverPct: number;
  precipitationMm: number;
  weatherCode: number;
  conditionLabel: string;
  skyCondition: SkyCondition;
  isDay: boolean;
  /** -1 = midnight, 0 = horizon (sunrise/sunset), 1 = solar noon */
  sunElevation: number;
  /** 0 = dawn, 0.5 = noon, 1 = dusk (when isDay) */
  dayProgress: number;
  rainIntensity: number; // 0..1
  snowIntensity: number; // 0..1
  fogDensity: number; // 0..1
  lightningRisk: number; // 0..1
  sunriseIso: string;
  sunsetIso: string;
  dailyHighC: number;
  dailyLowC: number;
  hourly: HourlyForecastPoint[];
  updatedAt: number;
  source: 'live' | 'preset';
  timezone: string;
}

export interface LocationSearchResult {
  id: number;
  name: string;
  admin1?: string;
  country: string;
  latitude: number;
  longitude: number;
}

export enum SoilMaterial {
  AIR = 0,
  TUNNEL = 1,
  TOPSOIL = 2,
  LOAM = 3,
  CLAY = 4,
  SAND = 5,
  ROCK = 6,
  MOUND = 7,
  BEDROCK = 8,
}

export type FoodKind = 'apple' | 'crumb' | 'berry' | 'seed' | 'honeydew';

export interface MoonPhaseInfo {
  /** 0 = New Moon, 0.25 = First Quarter, 0.5 = Full Moon, 0.75 = Last Quarter */
  phase: number;
  illuminationPct: number;
  ageDays: number;
  name: string;
  isWaxing: boolean;
}

export interface SurfaceFood {
  id: number;
  kind: FoodKind;
  x: number; // grid x (0..gridW)
  y: number; // grid y (surface)
  fallOffsetY: number; // <= 0 while gently dropping onto grass
  fallVy: number;
  rotation: number;
  amount: number; // remaining bites (0..maxAmount)
  maxAmount: number;
  radius: number;
  createdAt: number;
}

export interface StoredFoodBit {
  x: number;
  y: number;
  kind: FoodKind;
  amount: number;
}

export type BroodStage = 'egg' | 'larva' | 'pupa';

export interface BroodItem {
  id: number;
  stage: BroodStage;
  x: number;
  y: number;
  age: number; // seconds in current stage
  fed: number; // 0..1 for larvae
  carriedByAntId: number | null;
}

export type AntRole = 'queen' | 'nurse' | 'excavator' | 'forager' | 'scout';

export type AntTask =
  | 'queen_rest'
  | 'queen_lay'
  | 'queen_relocate'
  | 'attend_queen'
  | 'tend_brood'
  | 'carry_brood'
  | 'seek_dig'
  | 'digging'
  | 'haul_dirt'
  | 'plug_entrance'
  | 'emerge'
  | 'forage_surface'
  | 'return_food'
  | 'retreat_rain'
  | 'wander_nest'
  | 'trophallaxis';

export interface AntAgent {
  id: number;
  role: AntRole;
  task: AntTask;
  x: number; // grid coordinates (floating point)
  y: number;
  vx: number;
  vy: number;
  angle: number; // heading radians
  targetX: number;
  targetY: number;
  energy: number; // 0..1
  cropFood: number; // 0..1 liquid food carried in social stomach
  carrying: 'none' | 'dirt' | 'food' | 'egg' | 'larva' | 'pupa';
  carryingFoodKind?: FoodKind;
  carryingBroodId?: number;
  carryingDirtColor?: [number, number, number];
  stateTimer: number;
  gaitPhase: number;
  antennaPhase: number;
  ageSeconds: number; // callows < 45s are pale amber
  sizeScale: number;
  surfaceNormalAngle: number; // angle of wall/floor underneath
  isOnSurface: boolean;
  forageDir: -1 | 1;
  surfaceLaneOffset: number;
  pathStack: Array<{ x: number; y: number }>;
  interactPartnerId: number | null;
  lastPheromoneDrop: number;
}

export interface ChamberInfo {
  id: string;
  kind: 'royal' | 'nursery' | 'granary' | 'vestibule' | 'gallery';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface ColonyStats {
  workers: number;
  foragers: number;
  excavators: number;
  nurses: number;
  eggs: number;
  larvae: number;
  pupae: number;
  foodStores: number;
  tunnelCellsExcavated: number;
  queenEnergy: number;
  queenStatus: string;
  surfaceActivity: string;
  colonyAgeMinutes: number;
}

export interface AppSettings {
  tempUnit: 'F' | 'C';
  weatherOverride: WeatherOverrideId;
  showPheromones: boolean;
  showChamberLabels: boolean;
  simSpeed: 1 | 2 | 4;
  customLocation: {
    name: string;
    region: string;
    latitude: number;
    longitude: number;
  } | null;
}
