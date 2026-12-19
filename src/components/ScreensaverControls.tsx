import React, { useState } from 'react';
import {
  CloudSun,
  Compass,
  Eye,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { searchLocations } from '../services/weatherService';
import {
  AppSettings,
  ColonyStats,
  LocationSearchResult,
  WeatherOverrideId,
  WeatherState,
} from '../types/simulation';

interface ScreensaverControlsProps {
  visible: boolean;
  activePanel: 'none' | 'colony' | 'weather';
  onSetPanel: (panel: 'none' | 'colony' | 'weather') => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  stats: ColonyStats;
  weather: WeatherState;
  onResetColony: () => void;
  onDetectLocation: () => void;
  onSelectLocation: (loc: { name: string; region: string; latitude: number; longitude: number }) => void;
  onRefreshWeather: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const WEATHER_PRESETS: Array<{ id: WeatherOverrideId; label: string }> = [
  { id: 'live', label: 'Live Local' },
  { id: 'sunny_breeze', label: 'Sunny Breeze' },
  { id: 'golden_hour', label: 'Golden Hour' },
  { id: 'rainstorm', label: 'Rainstorm' },
  { id: 'thunderstorm', label: 'Thunderstorm' },
  { id: 'high_wind', label: 'High Winds' },
  { id: 'snowfall', label: 'Snowfall' },
  { id: 'clear_night', label: 'Clear Night' },
];

export const ScreensaverControls: React.FC<ScreensaverControlsProps> = ({
  visible,
  activePanel,
  onSetPanel,
  settings,
  onUpdateSettings,
  stats,
  weather,
  onResetColony,
  onDetectLocation,
  onSelectLocation,
  onRefreshWeather,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const [cityQuery, setCityQuery] = useState('');
  const [searchResults, setSearchResults] = useState<LocationSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const handleCitySearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cityQuery.trim().length < 2) return;
    setIsSearching(true);
    try {
      const results = await searchLocations(cityQuery);
      setSearchResults(results);
    } finally {
      setIsSearching(false);
    }
  };

  const showBar = visible || activePanel !== 'none';

  const totalAnts = stats.workers + 1; // workers + Queen

  return (
    <>
      {/* Bottom-Right Cluster: Auto-hiding controls beside the always-visible Colony Information Field */}
      <div className="fixed bottom-5 right-5 sm:right-6 z-30 flex items-end gap-3 pointer-events-none">
        {/* Auto-hiding Google TV Controls Dock */}
        <div
          className={`transition-opacity duration-300 ${
            showBar ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-1 p-1.5 rounded-xl bg-stone-950/78 backdrop-blur-md border border-white/12 shadow-2xl">
            <button
              type="button"
              onClick={() => onSetPanel(activePanel === 'colony' ? 'none' : 'colony')}
              className={`tv-focus-ring flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                activePanel === 'colony'
                  ? 'bg-stone-100 text-stone-950'
                  : 'text-stone-200 hover:bg-white/10'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>Colony</span>
            </button>

            <button
              type="button"
              onClick={() => onSetPanel(activePanel === 'weather' ? 'none' : 'weather')}
              className={`tv-focus-ring flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                activePanel === 'weather'
                  ? 'bg-stone-100 text-stone-950'
                  : 'text-stone-200 hover:bg-white/10'
              }`}
            >
              <CloudSun className="w-4 h-4 shrink-0" />
              <span>Weather</span>
            </button>

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="tv-focus-ring flex items-center justify-center w-9 h-9 rounded-lg text-stone-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Always-Visible Bottom-Right Colony Information Field */}
        <section
          aria-label="Live ant colony statistics"
          className="pointer-events-none rounded-xl bg-[#0b0907]/64 backdrop-blur-md border border-white/12 px-4 py-2.5 shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
        >
          <div className="flex items-center gap-4">
            <div className="flex flex-col">
              <span className="text-[10px] text-stone-400 tracking-wide leading-none">Ants</span>
              <span className="mt-1 text-base font-medium font-mono tabular-nums text-stone-100 leading-none">
                {totalAnts}
              </span>
            </div>

            <div className="h-6 w-px bg-white/12" aria-hidden="true" />

            <div className="flex flex-col">
              <span className="text-[10px] text-stone-400 tracking-wide leading-none">Eggs</span>
              <span className="mt-1 text-base font-medium font-mono tabular-nums text-amber-200 leading-none">
                {stats.eggs}
              </span>
            </div>

            <div className="h-6 w-px bg-white/12" aria-hidden="true" />

            <div className="flex flex-col">
              <span className="text-[10px] text-stone-400 tracking-wide leading-none">Larvae</span>
              <span className="mt-1 text-base font-medium font-mono tabular-nums text-stone-100 leading-none">
                {stats.larvae}
              </span>
            </div>

            <div className="h-6 w-px bg-white/12" aria-hidden="true" />

            <div className="flex flex-col">
              <span className="text-[10px] text-stone-400 tracking-wide leading-none">Pupae</span>
              <span className="mt-1 text-base font-medium font-mono tabular-nums text-stone-100 leading-none">
                {stats.pupae}
              </span>
            </div>

            <div className="hidden sm:block h-6 w-px bg-white/12" aria-hidden="true" />

            <div className="hidden sm:flex flex-col">
              <span className="text-[10px] text-stone-400 tracking-wide leading-none">Food</span>
              <span className="mt-1 text-base font-medium font-mono tabular-nums text-stone-100 leading-none">
                {stats.foodStores}
              </span>
            </div>
          </div>

          <div className="mt-2 pt-1.5 border-t border-white/10 flex items-center gap-2 text-[11px] text-stone-300/90 whitespace-nowrap">
            <span>Queen: {stats.queenStatus}</span>
            <span aria-hidden="true" className="text-white/30">
              ·
            </span>
            <span className="hidden sm:inline">{stats.surfaceActivity}</span>
            <span aria-hidden="true" className="hidden sm:inline text-white/30">
              ·
            </span>
            <span className="font-mono tabular-nums text-stone-400">
              {stats.tunnelCellsExcavated} dug
            </span>
          </div>
        </section>
      </div>

      {/* Slide-up / Side Overlay Panels */}

      {activePanel === 'colony' && (
        <aside className="fixed bottom-24 right-6 z-30 w-80 max-h-[70vh] overflow-y-auto rounded-xl bg-stone-950/90 backdrop-blur-xl border border-white/12 p-5 shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-medium text-stone-100">Colony Observation</h2>
            <button
              type="button"
              onClick={() => onSetPanel('none')}
              aria-label="Close colony panel"
              className="tv-focus-ring p-1 rounded-md text-stone-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Real Colony Counts */}
          <div className="grid grid-cols-3 gap-3 pb-4 border-b border-white/10">
            <div>
              <div className="text-xs text-stone-400">Workers</div>
              <div className="text-xl font-medium text-stone-100 font-mono tabular-nums mt-0.5">
                {stats.workers}
              </div>
            </div>
            <div>
              <div className="text-xs text-stone-400">Brood</div>
              <div className="text-xl font-medium text-stone-100 font-mono tabular-nums mt-0.5">
                {stats.eggs + stats.larvae + stats.pupae}
              </div>
            </div>
            <div>
              <div className="text-xs text-stone-400">Granary</div>
              <div className="text-xl font-medium text-stone-100 font-mono tabular-nums mt-0.5">
                {stats.foodStores}
              </div>
            </div>
          </div>

          <div className="py-3.5 space-y-2 text-xs border-b border-white/10">
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Queen</span>
              <span className="text-stone-200">{stats.queenStatus}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Surface</span>
              <span className="text-stone-200">{stats.surfaceActivity}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Castes</span>
              <span className="text-stone-300 font-mono tabular-nums">
                {stats.foragers}F · {stats.excavators}E · {stats.nurses}N
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Brood stages</span>
              <span className="text-stone-300 font-mono tabular-nums">
                {stats.eggs} egg · {stats.larvae} larv · {stats.pupae} pup
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Soil excavated</span>
              <span className="text-stone-300 font-mono tabular-nums">
                {stats.tunnelCellsExcavated} grains
              </span>
            </div>
          </div>

          {/* Visualization & Speed Controls */}
          <div className="pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-stone-300 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-stone-400" />
                Pheromone trails
              </span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ showPheromones: !settings.showPheromones })}
                className={`tv-focus-ring px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  settings.showPheromones
                    ? 'bg-amber-600 text-white'
                    : 'bg-white/10 text-stone-300 hover:bg-white/15'
                }`}
              >
                {settings.showPheromones ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-stone-300">Chamber labels</span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ showChamberLabels: !settings.showChamberLabels })}
                className={`tv-focus-ring px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  settings.showChamberLabels
                    ? 'bg-stone-100 text-stone-950'
                    : 'bg-white/10 text-stone-300 hover:bg-white/15'
                }`}
              >
                {settings.showChamberLabels ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-stone-300">Simulation speed</span>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/8">
                {([1, 2, 4] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onUpdateSettings({ simSpeed: spd })}
                    className={`tv-focus-ring px-2.5 py-1 rounded-md text-xs font-mono tabular-nums transition-colors ${
                      settings.simSpeed === spd
                        ? 'bg-stone-100 text-stone-950 font-medium'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={onResetColony}
                className="tv-focus-ring w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-stone-200 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Start Fresh Colony</span>
              </button>
            </div>
          </div>
        </aside>
      )}

      {activePanel === 'weather' && (
        <aside className="fixed bottom-24 right-6 z-30 w-80 sm:w-96 max-h-[72vh] overflow-y-auto rounded-xl bg-stone-950/90 backdrop-blur-xl border border-white/12 p-5 shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-medium text-stone-100">Local Weather & Sky</h2>
            <button
              type="button"
              onClick={() => onSetPanel('none')}
              aria-label="Close weather panel"
              className="tv-focus-ring p-1 rounded-md text-stone-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Units & Live Sync */}
          <div className="flex items-center justify-between pb-4 border-b border-white/10">
            <div className="text-xs text-stone-300">
              <div className="font-medium text-stone-100">{weather.locationName}</div>
              <div className="text-stone-400 mt-0.5">
                {weather.source === 'live' ? 'Synced to real local weather' : 'Showing weather preview'}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="flex items-center p-0.5 rounded-lg bg-white/8">
                {(['F', 'C'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => onUpdateSettings({ tempUnit: u })}
                    className={`tv-focus-ring px-2.5 py-1 rounded-md text-xs font-mono transition-colors ${
                      settings.tempUnit === u
                        ? 'bg-stone-100 text-stone-950 font-medium'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    °{u}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onRefreshWeather}
                aria-label="Refresh weather"
                className="tv-focus-ring p-2 rounded-lg bg-white/8 hover:bg-white/15 text-stone-200 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* City Location Search */}
          <div className="py-4 border-b border-white/10">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="city-search" className="text-xs font-medium text-stone-300">
                Location
              </label>
              <button
                type="button"
                onClick={onDetectLocation}
                className="tv-focus-ring flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Use my location</span>
              </button>
            </div>

            <form onSubmit={handleCitySearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="city-search"
                  type="text"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="Search city (e.g. Seattle, Tokyo)..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-white/[0.07] border border-white/10 text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-white/35"
                />
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="tv-focus-ring px-3 py-2 rounded-lg bg-white/12 hover:bg-white/20 text-xs font-medium text-stone-100 whitespace-nowrap transition-colors"
              >
                {isSearching ? '...' : 'Find'}
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="mt-2 flex flex-col gap-1 max-h-36 overflow-y-auto">
                {searchResults.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      onSelectLocation({
                        name: r.name,
                        region: r.admin1 || r.country,
                        latitude: r.latitude,
                        longitude: r.longitude,
                      });
                      setSearchResults([]);
                      setCityQuery('');
                    }}
                    className="tv-focus-ring text-left px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.12] text-xs text-stone-200 transition-colors"
                  >
                    {r.name}
                    {r.admin1 ? `, ${r.admin1}` : ''} · {r.country}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Live vs Weather Preview Selector */}
          <div className="pt-4">
            <div className="text-xs font-medium text-stone-300 mb-2">
              Weather Mode
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {WEATHER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onUpdateSettings({ weatherOverride: preset.id })}
                  className={`tv-focus-ring px-3 py-2 rounded-lg text-xs font-medium text-left transition-colors whitespace-nowrap ${
                    settings.weatherOverride === preset.id
                      ? 'bg-stone-100 text-stone-950'
                      : 'bg-white/[0.05] text-stone-300 hover:bg-white/[0.11]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}
    </>
  );
};
