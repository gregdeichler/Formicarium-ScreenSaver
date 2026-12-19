import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
} from 'lucide-react';
import {
  computeMoonPhase,
  formatClockTime,
  formatTemp,
  formatWind,
  mapWmoCode,
  windCompass,
} from '../services/weatherService';
import { MoonPhaseInfo, SkyCondition, WeatherState } from '../types/simulation';

interface WeatherHeaderProps {
  weather: WeatherState;
  unit: 'F' | 'C';
  isLoading: boolean;
}

function HeroWeatherArt({ condition, isDay }: { condition: SkyCondition; isDay: boolean }) {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 56 56"
      className="shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="heroSunCore" cx="38%" cy="34%" r="65%">
          <stop offset="0%" stopColor="#fff7d1" />
          <stop offset="55%" stopColor="#ffd25e" />
          <stop offset="100%" stopColor="#f59e0b" />
        </radialGradient>
        <linearGradient id="heroCloudFill" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#cbd5e1" />
        </linearGradient>
        <linearGradient id="stormCloudFill" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#e2e8f0" />
          <stop offset="100%" stopColor="#7c8ea6" />
        </linearGradient>
      </defs>

      {condition === 'clear' && isDay && (
        <g>
          <circle cx="28" cy="28" r="20" fill="rgba(253, 214, 110, 0.2)" />
          <circle cx="28" cy="28" r="13.5" fill="url(#heroSunCore)" />
        </g>
      )}

      {condition === 'clear' && !isDay && (
        <path d="M35 16a13 13 0 1 0 5 24 11 11 0 0 1-5-24z" fill="#e2ecff" />
      )}

      {condition === 'partly_cloudy' && (
        <g>
          {isDay && (
            <>
              <circle cx="35" cy="20" r="13" fill="rgba(253, 214, 110, 0.22)" />
              <circle cx="35" cy="20" r="9.5" fill="url(#heroSunCore)" />
            </>
          )}
          <path
            d="M17 40h22a8 8 0 0 0 1-15.9A11 11 0 0 0 18.6 21 8.5 8.5 0 0 0 17 40z"
            fill="url(#heroCloudFill)"
          />
        </g>
      )}

      {(condition === 'overcast' || condition === 'fog') && (
        <g>
          <path
            d="M15 36h25a8.5 8.5 0 0 0 1-16.9A11.5 11.5 0 0 0 18.5 16 9 9 0 0 0 15 36z"
            fill="url(#stormCloudFill)"
          />
          {condition === 'fog' && (
            <g stroke="rgba(226,232,240,0.85)" strokeWidth="2.2" strokeLinecap="round">
              <line x1="12" y1="42" x2="44" y2="42" />
              <line x1="17" y1="47" x2="39" y2="47" />
            </g>
          )}
        </g>
      )}

      {(condition === 'drizzle' || condition === 'rain' || condition === 'heavy_rain') && (
        <g>
          <path
            d="M15 34h25a8 8 0 0 0 1-15.9A11 11 0 0 0 18.8 15 8.5 8.5 0 0 0 15 34z"
            fill="url(#stormCloudFill)"
          />
          <g stroke="#93c5fd" strokeWidth="2.2" strokeLinecap="round">
            <line x1="19" y1="39" x2="16.5" y2="46" />
            <line x1="28" y1="39" x2="25.5" y2="48" />
            <line x1="37" y1="39" x2="34.5" y2="46" />
          </g>
        </g>
      )}

      {condition === 'thunderstorm' && (
        <g>
          <path
            d="M15 33h25a8 8 0 0 0 1-15.9A11 11 0 0 0 18.8 14 8.5 8.5 0 0 0 15 33z"
            fill="url(#stormCloudFill)"
          />
          <polygon points="29,33 22,44 28,44 25,53 35,41 29,41" fill="#fde047" />
        </g>
      )}

      {(condition === 'snow' || condition === 'sleet') && (
        <g>
          <path
            d="M15 34h25a8 8 0 0 0 1-15.9A11 11 0 0 0 18.8 15 8.5 8.5 0 0 0 15 34z"
            fill="url(#heroCloudFill)"
          />
          <g fill="#e0f2fe">
            <circle cx="19" cy="42" r="2.2" />
            <circle cx="28" cy="45" r="2.4" />
            <circle cx="37" cy="42" r="2.2" />
          </g>
        </g>
      )}
    </svg>
  );
}

function MiniHourlyIcon({ weatherCode }: { weatherCode: number }) {
  const sky = mapWmoCode(weatherCode).sky;
  const cls = 'w-3 h-3 text-white/85 shrink-0';
  switch (sky) {
    case 'thunderstorm':
      return <CloudLightning className={cls} strokeWidth={1.8} />;
    case 'rain':
    case 'heavy_rain':
      return <CloudRain className={cls} strokeWidth={1.8} />;
    case 'drizzle':
      return <CloudDrizzle className={cls} strokeWidth={1.8} />;
    case 'snow':
    case 'sleet':
      return <CloudSnow className={cls} strokeWidth={1.8} />;
    case 'fog':
      return <CloudFog className={cls} strokeWidth={1.8} />;
    case 'overcast':
      return <Cloud className={cls} strokeWidth={1.8} />;
    case 'partly_cloudy':
      return <CloudSun className={cls} strokeWidth={1.8} />;
    default:
      return <Sun className={cls} strokeWidth={1.8} />;
  }
}

function MoonPhaseDisc({
  moon,
  size = 44,
  prominent = false,
}: {
  moon: MoonPhaseInfo;
  size?: number;
  prominent?: boolean;
}) {
  const r = 20;
  const cx = 28;
  const cy = 28;
  const p = moon.phase;

  const cosPhase = Math.cos(p * Math.PI * 2);
  const rx = Math.max(0.25, Math.abs(cosPhase) * r);
  const isWaxing = p <= 0.5;
  const isGibbous = p > 0.25 && p < 0.75;

  let litPath = '';
  if (p <= 0.015 || p >= 0.985) {
    litPath = '';
  } else if (Math.abs(p - 0.5) < 0.015) {
    litPath = `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r} Z`;
  } else if (isWaxing) {
    const sweepInner = isGibbous ? 1 : 0;
    litPath = `M ${cx} ${cy - r} A ${r} ${r} 0 0 1 ${cx} ${cy + r} A ${rx} ${r} 0 0 ${sweepInner} ${cx} ${cy - r} Z`;
  } else {
    const sweepInner = isGibbous ? 0 : 1;
    litPath = `M ${cx} ${cy - r} A ${r} ${r} 0 0 0 ${cx} ${cy + r} A ${rx} ${r} 0 0 ${sweepInner} ${cx} ${cy - r} Z`;
  }

  const gradId = `moonSurface-${size}-${prominent ? 'p' : 's'}`;
  const clipId = `moonMask-${size}-${prominent ? 'p' : 's'}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 56 56"
      aria-label={`${moon.name}, ${moon.illuminationPct}% illuminated`}
      className={`shrink-0 ${
        prominent
          ? 'drop-shadow-[0_0_16px_rgba(191,219,254,0.48)]'
          : 'drop-shadow-[0_1px_4px_rgba(0,0,0,0.4)]'
      }`}
    >
      <defs>
        <radialGradient id={gradId} cx="35%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#fffef8" />
          <stop offset="55%" stopColor="#e6edf8" />
          <stop offset="100%" stopColor="#b8c7df" />
        </radialGradient>
        <clipPath id={clipId}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
      </defs>

      {prominent && (
        <circle cx={cx} cy={cy} r={24} fill="rgba(191, 219, 254, 0.1)" />
      )}

      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={prominent ? 'rgba(13, 21, 38, 0.84)' : 'rgba(15, 23, 42, 0.56)'}
        stroke="rgba(219, 234, 254, 0.4)"
        strokeWidth="1.1"
      />

      {litPath && (
        <g clipPath={`url(#${clipId})`}>
          <path d={litPath} fill={`url(#${gradId})`} />
          <ellipse cx={23} cy={22} rx={4.8} ry={3.8} fill="rgba(116, 132, 158, 0.22)" />
          <ellipse cx={33} cy={26} rx={5.6} ry={4.6} fill="rgba(110, 126, 152, 0.2)" />
          <circle cx={27} cy={35} r={3.6} fill="rgba(118, 134, 160, 0.17)" />
        </g>
      )}
    </svg>
  );
}

function computeDaylightSummary(nowMs: number, weather: WeatherState): string {
  const sunrise = Date.parse(weather.sunriseIso);
  const sunset = Date.parse(weather.sunsetIso);
  if (Number.isNaN(sunrise) || Number.isNaN(sunset) || sunset <= sunrise) {
    return weather.isDay ? 'Daylight' : 'Night sky';
  }
  if (weather.isDay) {
    const minsLeft = Math.max(0, Math.round((sunset - nowMs) / 60000));
    const h = Math.floor(minsLeft / 60);
    const m = minsLeft % 60;
    return h === 0 ? `${m}m left` : `${h}h ${m}m left`;
  }
  const nextRise = nowMs < sunrise ? sunrise : sunrise + 86400000;
  const minsToRise = Math.max(0, Math.round((nextRise - nowMs) / 60000));
  const h = Math.floor(minsToRise / 60);
  const m = minsToRise % 60;
  return h > 0 ? `Rise in ${h}h ${m}m` : `Rise in ${m}m`;
}

/**
 * Compact, frameless Sun-Up / Sun-Down solar horizon arc that stays visible
 * at all viewport widths without dropping into the grass band.
 */
function SolarHorizonArc({
  weather,
  unit,
  sunriseLabel,
  sunsetLabel,
  daylightNote,
  prominent,
}: {
  weather: WeatherState;
  unit: 'F' | 'C';
  sunriseLabel: string;
  sunsetLabel: string;
  daylightNote: string;
  prominent: boolean;
}) {
  const progress = weather.isDay
    ? Math.max(0, Math.min(1, weather.dayProgress))
    : weather.dayProgress <= 0.5
    ? 0
    : 1;

  const p0x = 12;
  const p0y = 40;
  const p1x = 120;
  const p1y = -6;
  const p2x = 228;
  const p2y = 40;

  const t = progress;
  const inv = 1 - t;
  const sunX = inv * inv * p0x + 2 * inv * t * p1x + t * t * p2x;
  const sunY = inv * inv * p0y + 2 * inv * t * p1y + t * t * p2y;

  const steps = 26;
  const elapsedPts: string[] = [];
  if (weather.isDay) {
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * t;
      const iu = 1 - u;
      const px = iu * iu * p0x + 2 * iu * u * p1x + u * u * p2x;
      const py = iu * iu * p0y + 2 * iu * u * p1y + u * u * p2y;
      elapsedPts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
    }
  }
  const areaFillPath =
    weather.isDay && elapsedPts.length > 1
      ? `M ${p0x} ${p0y} L ${elapsedPts.join(' L ')} L ${sunX.toFixed(1)} ${p0y} Z`
      : '';

  return (
    <div
      className={`flex flex-col items-center shrink-0 tv-text-shadow ${
        prominent ? 'opacity-100' : 'opacity-85'
      }`}
    >
      <div className="w-[240px] flex items-center justify-between text-[11px] leading-none mb-0.5">
        <span className="font-mono tabular-nums text-white font-medium">
          H {formatTemp(weather.dailyHighC, unit)}
          <span className="text-white/45 mx-1">/</span>
          L {formatTemp(weather.dailyLowC, unit)}
        </span>
        <span className="font-mono tabular-nums text-white/85">{daylightNote}</span>
      </div>

      <svg
        width="240"
        height="44"
        viewBox="0 0 240 44"
        className="overflow-visible drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]"
        aria-label={`Sun up ${sunriseLabel}, sun down ${sunsetLabel}, high ${formatTemp(
          weather.dailyHighC,
          unit
        )}, low ${formatTemp(weather.dailyLowC, unit)}`}
      >
        <defs>
          <linearGradient id="solarAreaGlow" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(253, 214, 110, 0.36)" />
            <stop offset="100%" stopColor="rgba(253, 214, 110, 0.0)" />
          </linearGradient>
        </defs>

        {areaFillPath && <path d={areaFillPath} fill="url(#solarAreaGlow)" />}

        <line
          x1="4"
          y1="40"
          x2="236"
          y2="40"
          stroke="rgba(255, 255, 255, 0.36)"
          strokeWidth="1"
          strokeDasharray="2.5 3"
        />

        <path
          d={`M ${p0x} ${p0y} Q ${p1x} ${p1y} ${p2x} ${p2y}`}
          fill="none"
          stroke={prominent ? 'rgba(255, 255, 255, 0.34)' : 'rgba(191, 219, 254, 0.28)'}
          strokeWidth={prominent ? 1.75 : 1.4}
          strokeLinecap="round"
        />

        {weather.isDay && elapsedPts.length > 1 && (
          <polyline
            points={elapsedPts.join(' ')}
            fill="none"
            stroke="#fde073"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        )}

        <circle cx={p0x} cy={p0y} r="2.6" fill="rgba(253, 224, 138, 0.92)" />
        <circle cx={p2x} cy={p2y} r="2.6" fill="rgba(251, 169, 114, 0.92)" />

        {weather.isDay ? (
          <g>
            <circle cx={sunX} cy={sunY} r="10.5" fill="rgba(253, 214, 110, 0.28)" />
            <circle cx={sunX} cy={sunY} r="4.8" fill="#fff8dc" />
          </g>
        ) : (
          <circle
            cx={progress === 0 ? p0x : p2x}
            cy={p0y + 2.5}
            r="3.2"
            fill="rgba(165, 206, 255, 0.84)"
          />
        )}
      </svg>

      <div className="w-[240px] flex items-center justify-between text-[11px] font-mono tabular-nums text-white/95 leading-none mt-0.5">
        <span>Up {sunriseLabel}</span>
        <span>Down {sunsetLabel}</span>
      </div>
    </div>
  );
}

export const WeatherHeader: React.FC<WeatherHeaderProps> = ({ weather, unit, isLoading }) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const timeParts = now
    .toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
    .split(' ');
  const clockDigits = timeParts[0] ?? '';
  const clockMeridiem = timeParts[1] ?? '';

  const dateString = now.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  const locationDisplay = weather.regionName
    ? `${weather.locationName}, ${weather.regionName}`
    : weather.locationName;

  const moon = computeMoonPhase(now);
  const sunriseLabel = formatClockTime(weather.sunriseIso, '6:42 AM');
  const sunsetLabel = formatClockTime(weather.sunsetIso, '5:18 PM');
  const daylightNote = computeDaylightSummary(now.getTime(), weather);
  const isNight = !weather.isDay;
  const isPrecip = weather.rainIntensity > 0.05 || weather.snowIntensity > 0.05;

  return (
    <header
      className="pointer-events-none fixed inset-x-0 top-0 z-20 px-6 sm:px-9 md:px-12 pt-2.5 sm:pt-3.5"
      aria-label="Local weather, sun and moon cycle, and ambient clock"
    >
      {/* Symmetric 3-column grid: Left Weather/Moon Wing | Dead-Center Sun Cycle | Right Clock/Forecast Wing */}
      <div className="mx-auto max-w-[1520px] w-full grid grid-cols-[1fr_auto_1fr] items-center gap-4 sm:gap-8 tv-text-shadow">
        {/* LEFT WING: Primary Adaptive Anchor + Unified Live Conditions Line */}
        <div className="flex flex-col items-start justify-center min-w-0">
          {isNight ? (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <MoonPhaseDisc moon={moon} size={46} prominent />
                <div className="flex flex-col min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span
                      className="text-2xl sm:text-[28px] font-normal tracking-tight text-white leading-none whitespace-nowrap"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {moon.name}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-blue-100/95 whitespace-nowrap">
                      {moon.illuminationPct}% lit
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-white/90 whitespace-nowrap">
                    <span className="font-mono tabular-nums font-medium text-white">
                      {formatTemp(weather.temperatureC, unit)}
                    </span>
                    <span aria-hidden="true" className="text-white/45">
                      ·
                    </span>
                    <span>{weather.conditionLabel}</span>
                    <span aria-hidden="true" className="text-white/45">
                      ·
                    </span>
                    <span className="truncate max-w-[180px] sm:max-w-[240px] text-white/80">
                      {locationDisplay}
                      {weather.source === 'preset' ? ' · Preview' : ''}
                      {isLoading ? ' · Updating' : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="hidden md:flex items-center gap-2 mt-1.5 text-[11px] font-mono tabular-nums text-white/80 whitespace-nowrap">
                <span>Lunar Day {moon.ageDays.toFixed(1)}</span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span className="inline-flex items-center gap-1">
                  Wind {formatWind(weather.windSpeedKmh, unit)} {windCompass(weather.windDirectionDeg)}
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 16 16"
                    className="text-white/80 shrink-0"
                    style={{ transform: `rotate(${weather.windDirectionDeg}deg)` }}
                    aria-hidden="true"
                  >
                    <path d="M8 2 L11.5 13 L8 10.6 L4.5 13 Z" fill="currentColor" />
                  </svg>
                </span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span>Humidity {Math.round(weather.humidityPct)}%</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <HeroWeatherArt condition={weather.skyCondition} isDay={weather.isDay} />
                <span
                  className="text-4xl sm:text-[46px] font-light tracking-tight text-white tabular-nums leading-none shrink-0"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {formatTemp(weather.temperatureC, unit)}
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="text-sm sm:text-base font-medium text-white leading-tight tracking-tight whitespace-nowrap">
                    {weather.conditionLabel}
                  </span>
                  <span className="text-xs text-white/85 truncate max-w-[180px] sm:max-w-[260px] mt-0.5">
                    {locationDisplay}
                    {weather.source === 'preset' ? ' · Preview' : ''}
                    {isLoading ? ' · Updating' : ''}
                  </span>
                </div>
              </div>

              {/* Clean single-line meteorological metrics aligned directly under left weather */}
              <div className="hidden md:flex items-center gap-2 mt-1.5 text-[11px] font-mono tabular-nums text-white/85 whitespace-nowrap">
                <span className="inline-flex items-center gap-1">
                  Wind {formatWind(weather.windSpeedKmh, unit)} {windCompass(weather.windDirectionDeg)}
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 16 16"
                    className="text-white/85 shrink-0"
                    style={{ transform: `rotate(${weather.windDirectionDeg}deg)` }}
                    aria-hidden="true"
                  >
                    <path d="M8 2 L11.5 13 L8 10.6 L4.5 13 Z" fill="currentColor" />
                  </svg>
                </span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span>Humidity {Math.round(weather.humidityPct)}%</span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span>Feels {formatTemp(weather.feelsLikeC, unit)}</span>
                <span aria-hidden="true" className="hidden xl:inline text-white/40">
                  ·
                </span>
                <span className="hidden xl:inline">
                  {isPrecip
                    ? `Precip ${weather.precipitationMm.toFixed(1)} mm`
                    : `${Math.round(weather.pressureHpa)} hPa`}
                </span>
              </div>
            </>
          )}
        </div>

        {/* DEAD CENTER: Sun-Up / Sun-Down Solar Horizon Arc with Daily High & Low */}
        <div className="flex items-center justify-center">
          <div className="hidden lg:block h-11 w-px bg-white/18 mr-7" aria-hidden="true" />
          <SolarHorizonArc
            weather={weather}
            unit={unit}
            sunriseLabel={sunriseLabel}
            sunsetLabel={sunsetLabel}
            daylightNote={daylightNote}
            prominent={!isNight}
          />
          <div className="hidden lg:block h-11 w-px bg-white/18 ml-7" aria-hidden="true" />
        </div>

        {/* RIGHT WING: Ambient Clock & Mirrored Hourly Forecast Strip */}
        <div className="flex flex-col items-end justify-center text-right min-w-0">
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex flex-col items-end justify-center">
              <span className="text-xs sm:text-sm font-medium text-white/95 leading-tight whitespace-nowrap">
                {dateString}
              </span>
              {!isNight ? (
                <span className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-white/80 whitespace-nowrap">
                  <MoonPhaseDisc moon={moon} size={13} prominent={false} />
                  <span>{moon.name}</span>
                </span>
              ) : (
                <span className="mt-0.5 text-[11px] font-mono tabular-nums text-white/75 whitespace-nowrap">
                  Feels {formatTemp(weather.feelsLikeC, unit)} · {Math.round(weather.pressureHpa)} hPa
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-1 leading-none shrink-0">
              <span
                className="text-4xl sm:text-[46px] font-light tracking-tight text-white tabular-nums"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {clockDigits}
              </span>
              {clockMeridiem && (
                <span className="text-xs sm:text-sm font-normal text-white/75 tracking-wide">
                  {clockMeridiem}
                </span>
              )}
            </div>
          </div>

          {/* Mirrored single-line hourly outlook matching left wing's metrics row */}
          {weather.hourly.length > 0 && (
            <div className="hidden md:flex items-center gap-3 mt-1.5 text-[11px] font-mono tabular-nums text-white/85 whitespace-nowrap">
              {weather.hourly.slice(0, 4).map((pt) => (
                <span key={pt.timeIso} className="inline-flex items-center gap-1">
                  <span className="text-white/70">{pt.hourLabel}</span>
                  <MiniHourlyIcon weatherCode={pt.weatherCode} />
                  <span className="text-white font-medium">{formatTemp(pt.tempC, unit)}</span>
                  {pt.precipProb >= 25 && (
                    <span className="text-sky-200/90 text-[10px]">{Math.round(pt.precipProb)}%</span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

