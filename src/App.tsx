import { useCallback, useEffect, useRef, useState } from 'react';
import { ScreensaverControls } from './components/ScreensaverControls';
import { WeatherHeader } from './components/WeatherHeader';
import {
  createPresetWeather,
  detectUserLocation,
  fetchLiveWeather,
  ResolvedLocation,
} from './services/weatherService';
import { ColonyEngine } from './simulation/colonyEngine';
import { FormicariumRenderer } from './simulation/renderer';
import { AppSettings, ColonyStats, WeatherState } from './types/simulation';

const SETTINGS_STORAGE_KEY = 'formicarium_tv_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  tempUnit: 'F',
  weatherOverride: 'live',
  showPheromones: false,
  showChamberLabels: false,
  simSpeed: 1,
  customLocation: null,
};

function loadSavedSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function createInitialWeather(): WeatherState {
  return {
    locationName: 'Detecting location',
    regionName: '',
    latitude: 37.7749,
    longitude: -122.4194,
    temperatureC: 19,
    feelsLikeC: 19,
    humidityPct: 58,
    pressureHpa: 1015,
    windSpeedKmh: 12,
    windGustsKmh: 20,
    windDirectionDeg: 260,
    cloudCoverPct: 32,
    precipitationMm: 0,
    weatherCode: 2,
    conditionLabel: 'Partly Cloudy',
    skyCondition: 'partly_cloudy',
    isDay: true,
    sunElevation: 0.72,
    dayProgress: 0.44,
    rainIntensity: 0,
    snowIntensity: 0,
    fogDensity: 0,
    lightningRisk: 0,
    sunriseIso: '',
    sunsetIso: '',
    dailyHighC: 22,
    dailyLowC: 12,
    hourly: [],
    updatedAt: Date.now(),
    source: 'live',
    timezone: 'auto',
  };
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ColonyEngine | null>(null);
  const rendererRef = useRef<FormicariumRenderer | null>(null);

  const [settings, setSettings] = useState<AppSettings>(() => loadSavedSettings());
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  const [liveWeather, setLiveWeather] = useState<WeatherState>(() => createInitialWeather());
  const [isLoadingWeather, setIsLoadingWeather] = useState(true);
  const [activePanel, setActivePanel] = useState<'none' | 'colony' | 'weather'>('none');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const effectiveWeather: WeatherState =
    settings.weatherOverride === 'live'
      ? liveWeather
      : createPresetWeather(settings.weatherOverride, liveWeather);
  const weatherRef = useRef<WeatherState>(effectiveWeather);
  weatherRef.current = effectiveWeather;

  const [stats, setStats] = useState<ColonyStats>({
    workers: 44,
    foragers: 18,
    excavators: 14,
    nurses: 12,
    eggs: 4,
    larvae: 2,
    pupae: 2,
    foodStores: 18,
    tunnelCellsExcavated: 0,
    queenEnergy: 0.85,
    queenStatus: 'Well-fed & attended',
    surfaceActivity: 'Active foraging',
    colonyAgeMinutes: 0,
  });

  const idleTimerRef = useRef<number | null>(null);
  const resolvedLocationRef = useRef<ResolvedLocation | null>(null);

  // Persist user preferences locally
  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Wake auto-hiding screensaver controls on mouse/remote activity
  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 4500);
  }, []);

  useEffect(() => {
    wakeControls();
    const onMove = () => wakeControls();
    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('touchstart', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('touchstart', onMove);
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [wakeControls]);

  // Fetch live local weather on boot & every 10 minutes
  const syncWeatherForLocation = useCallback(async (loc: ResolvedLocation) => {
    setIsLoadingWeather(true);
    try {
      resolvedLocationRef.current = loc;
      const data = await fetchLiveWeather(loc);
      setLiveWeather(data);
    } catch {
      // Retain existing weather gracefully if offline
    } finally {
      setIsLoadingWeather(false);
    }
  }, []);

  const detectAndSyncWeather = useCallback(async () => {
    setIsLoadingWeather(true);
    try {
      const loc = await detectUserLocation();
      await syncWeatherForLocation(loc);
    } finally {
      setIsLoadingWeather(false);
    }
  }, [syncWeatherForLocation]);

  useEffect(() => {
    if (settings.customLocation) {
      syncWeatherForLocation(settings.customLocation);
    } else {
      detectAndSyncWeather();
    }
  }, [settings.customLocation, syncWeatherForLocation, detectAndSyncWeather]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (resolvedLocationRef.current) {
        syncWeatherForLocation(resolvedLocationRef.current);
      }
    }, 10 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [syncWeatherForLocation]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const handleResetColony = useCallback(() => {
    engineRef.current = new ColonyEngine(Math.floor(Math.random() * 100000));
  }, []);

  // Google TV Remote / Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      wakeControls();
      if (e.key === 'Escape') {
        setActivePanel('none');
      } else if (e.key === 'p' || e.key === 'P') {
        setSettings((prev) => ({ ...prev, showPheromones: !prev.showPheromones }));
      } else if (e.key === 'l' || e.key === 'L') {
        setSettings((prev) => ({ ...prev, showChamberLabels: !prev.showChamberLabels }));
      } else if (e.key === 's' || e.key === 'S') {
        setActivePanel((p) => (p === 'weather' ? 'none' : 'weather'));
      } else if (e.key === 'i' || e.key === 'I') {
        setActivePanel((p) => (p === 'colony' ? 'none' : 'colony'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wakeControls]);

  // Main 60 FPS Simulation & Canvas Rendering Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    if (!engineRef.current) {
      engineRef.current = new ColonyEngine(1337);
    }
    if (!rendererRef.current) {
      rendererRef.current = new FormicariumRenderer();
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    const handleResize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    handleResize();
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastTime = performance.now();
    let statsAccum = 0;

    const frame = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const engine = engineRef.current!;
      const renderer = rendererRef.current!;
      const curSettings = settingsRef.current;
      const curWeather = weatherRef.current;

      // Step simulation at configured speed (1x / 2x / 4x) in stable substeps
      const steps = curSettings.simSpeed;
      for (let s = 0; s < steps; s++) {
        engine.step(rawDt, curWeather);
      }

      renderer.render(ctx, width, height, rawDt, engine, curWeather, curSettings);

      statsAccum += rawDt;
      if (statsAccum > 0.75) {
        statsAccum = 0;
        setStats(engine.getStats(curWeather));
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Clicking wakes the auto-hiding controls or dismisses an open side panel
  const handleCanvasClick = () => {
    wakeControls();
    if (activePanel !== 'none') {
      setActivePanel('none');
    }
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0b0907]">
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        className="block w-full h-full cursor-default"
        aria-label="Live hyper-realistic ant farm terrarium and weather canvas"
      />

      <WeatherHeader
        weather={effectiveWeather}
        unit={settings.tempUnit}
        isLoading={isLoadingWeather}
      />

      <ScreensaverControls
        visible={controlsVisible}
        activePanel={activePanel}
        onSetPanel={setActivePanel}
        settings={settings}
        onUpdateSettings={updateSettings}
        stats={stats}
        weather={effectiveWeather}
        onResetColony={handleResetColony}
        onDetectLocation={() => {
          updateSettings({ customLocation: null, weatherOverride: 'live' });
          detectAndSyncWeather();
        }}
        onSelectLocation={(loc) => {
          updateSettings({ customLocation: loc, weatherOverride: 'live' });
        }}
        onRefreshWeather={() => {
          if (resolvedLocationRef.current) {
            syncWeatherForLocation(resolvedLocationRef.current);
          } else {
            detectAndSyncWeather();
          }
        }}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />
    </main>
  );
}
