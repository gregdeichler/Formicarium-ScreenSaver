import {
  HourlyForecastPoint,
  LocationSearchResult,
  MoonPhaseInfo,
  SkyCondition,
  WeatherOverrideId,
  WeatherState,
} from '../types/simulation';

interface WmoMapping {
  label: string;
  sky: SkyCondition;
  rain: number;
  snow: number;
  fog: number;
  lightning: number;
}

export function mapWmoCode(code: number): WmoMapping {
  if (code === 0) {
    return { label: 'Clear Sky', sky: 'clear', rain: 0, snow: 0, fog: 0, lightning: 0 };
  }
  if (code === 1) {
    return { label: 'Mainly Clear', sky: 'clear', rain: 0, snow: 0, fog: 0, lightning: 0 };
  }
  if (code === 2) {
    return { label: 'Partly Cloudy', sky: 'partly_cloudy', rain: 0, snow: 0, fog: 0, lightning: 0 };
  }
  if (code === 3) {
    return { label: 'Overcast', sky: 'overcast', rain: 0, snow: 0, fog: 0.08, lightning: 0 };
  }
  if (code === 45 || code === 48) {
    return { label: code === 48 ? 'Freezing Fog' : 'Fog', sky: 'fog', rain: 0, snow: 0, fog: 0.85, lightning: 0 };
  }
  if (code >= 51 && code <= 55) {
    const intensity = code === 51 ? 0.22 : code === 53 ? 0.35 : 0.48;
    return { label: 'Drizzle', sky: 'drizzle', rain: intensity, snow: 0, fog: 0.25, lightning: 0 };
  }
  if (code === 56 || code === 57) {
    return { label: 'Freezing Drizzle', sky: 'sleet', rain: 0.3, snow: 0.25, fog: 0.3, lightning: 0 };
  }
  if (code === 61 || code === 80) {
    return { label: 'Light Rain', sky: 'rain', rain: 0.45, snow: 0, fog: 0.18, lightning: 0 };
  }
  if (code === 63 || code === 81) {
    return { label: 'Rain', sky: 'rain', rain: 0.72, snow: 0, fog: 0.25, lightning: 0 };
  }
  if (code === 65 || code === 82) {
    return { label: 'Heavy Rain', sky: 'heavy_rain', rain: 0.98, snow: 0, fog: 0.35, lightning: 0.15 };
  }
  if (code === 66 || code === 67) {
    return { label: 'Freezing Rain', sky: 'sleet', rain: 0.55, snow: 0.35, fog: 0.3, lightning: 0 };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    const heavy = code === 75 || code === 86;
    return {
      label: heavy ? 'Heavy Snow' : 'Snow',
      sky: 'snow',
      rain: 0,
      snow: heavy ? 0.95 : 0.55,
      fog: 0.3,
      lightning: 0,
    };
  }
  if (code >= 95 && code <= 99) {
    return {
      label: code >= 96 ? 'Severe Thunderstorm' : 'Thunderstorm',
      sky: 'thunderstorm',
      rain: 0.95,
      snow: 0,
      fog: 0.3,
      lightning: 0.85,
    };
  }
  return { label: 'Partly Cloudy', sky: 'partly_cloudy', rain: 0, snow: 0, fog: 0, lightning: 0 };
}

function computeSolarMetrics(nowMs: number, sunriseIso: string, sunsetIso: string, fallbackIsDay: boolean) {
  const sunrise = Date.parse(sunriseIso);
  const sunset = Date.parse(sunsetIso);
  if (Number.isNaN(sunrise) || Number.isNaN(sunset) || sunset <= sunrise) {
    return {
      isDay: fallbackIsDay,
      sunElevation: fallbackIsDay ? 0.6 : -0.6,
      dayProgress: fallbackIsDay ? 0.45 : 0,
    };
  }
  const dayLen = sunset - sunrise;
  const twilightMargin = 45 * 60 * 1000;
  if (nowMs >= sunrise && nowMs <= sunset) {
    const progress = (nowMs - sunrise) / dayLen; // 0..1
    const elevation = Math.sin(progress * Math.PI); // 0 -> 1 -> 0
    return {
      isDay: true,
      sunElevation: Math.max(0.02, elevation),
      dayProgress: progress,
    };
  }
  // Night or civil twilight
  let distFromHorizon = 0;
  if (nowMs < sunrise) {
    distFromHorizon = sunrise - nowMs;
  } else {
    distFromHorizon = nowMs - sunset;
  }
  const nightDepth = Math.min(1, distFromHorizon / (twilightMargin * 3.2));
  return {
    isDay: false,
    sunElevation: -Math.max(0.03, nightDepth),
    dayProgress: nowMs < sunrise ? 0 : 1,
  };
}

export interface ResolvedLocation {
  name: string;
  region: string;
  latitude: number;
  longitude: number;
}

async function reverseGeocode(lat: number, lon: number): Promise<{ name: string; region: string }> {
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`
    );
    if (res.ok) {
      const data = await res.json();
      const city = data.city || data.locality || data.principalSubdivision || 'Local Area';
      const region = data.principalSubdivision || data.countryName || '';
      return { name: city, region };
    }
  } catch {
    // ignore fallback
  }
  return { name: 'Local Area', region: `${lat.toFixed(2)}°, ${lon.toFixed(2)}°` };
}

export async function detectUserLocation(): Promise<ResolvedLocation> {
  // 1. Try browser Geolocation API with short timeout so TV/iframe never stalls
  const browserCoords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 3500);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        }
      },
      () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      },
      { enableHighAccuracy: false, timeout: 3200, maximumAge: 600000 }
    );
  });

  if (browserCoords) {
    const place = await reverseGeocode(browserCoords.lat, browserCoords.lon);
    return {
      name: place.name,
      region: place.region,
      latitude: browserCoords.lat,
      longitude: browserCoords.lon,
    };
  }

  // 2. Graceful IP geolocation fallback (CORS-enabled, no key needed)
  try {
    const res = await fetch('https://get.geojs.io/v1/ip/geo.json');
    if (res.ok) {
      const data = await res.json();
      const lat = parseFloat(data.latitude);
      const lon = parseFloat(data.longitude);
      if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
        return {
          name: data.city || data.region || 'Local Area',
          region: data.region || data.country || '',
          latitude: lat,
          longitude: lon,
        };
      }
    }
  } catch {
    // ignore
  }

  // 3. Sensible default fallback (San Francisco Bay Area)
  return {
    name: 'San Francisco',
    region: 'California',
    latitude: 37.7749,
    longitude: -122.4194,
  };
}

export async function searchLocations(query: string): Promise<LocationSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=6&language=en&format=json`
  );
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data.results)) return [];
  return data.results.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    name: String(r.name ?? ''),
    admin1: r.admin1 ? String(r.admin1) : undefined,
    country: String(r.country ?? ''),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
  }));
}

export async function fetchLiveWeather(location: ResolvedLocation): Promise<WeatherState> {
  const params = new URLSearchParams({
    latitude: location.latitude.toFixed(4),
    longitude: location.longitude.toFixed(4),
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'rain',
      'showers',
      'snowfall',
      'weather_code',
      'cloud_cover',
      'surface_pressure',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
    ].join(','),
    hourly: 'temperature_2m,weather_code,precipitation_probability,wind_speed_10m',
    daily: 'sunrise,sunset,temperature_2m_max,temperature_2m_min',
    timezone: 'auto',
    forecast_days: '2',
  });

  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Weather service responded with ${res.status}`);
  }
  const data = await res.json();
  const cur = data.current;
  const daily = data.daily;
  const hourlyRaw = data.hourly;

  const code = Number(cur.weather_code ?? 0);
  const mapped = mapWmoCode(code);

  const sunriseIso = daily?.sunrise?.[0] ?? '';
  const sunsetIso = daily?.sunset?.[0] ?? '';
  const nowMs = Date.now();
  const solar = computeSolarMetrics(nowMs, sunriseIso, sunsetIso, Number(cur.is_day) === 1);

  const precipMm = Number(cur.precipitation ?? 0);
  const rainMm = Number(cur.rain ?? 0) + Number(cur.showers ?? 0);
  const snowCm = Number(cur.snowfall ?? 0);

  // Blend WMO code intensity with actual measured precipitation rate
  const rainIntensity = Math.min(1, Math.max(mapped.rain, rainMm > 0 ? Math.min(1, 0.25 + rainMm * 0.14) : 0));
  const snowIntensity = Math.min(1, Math.max(mapped.snow, snowCm > 0 ? Math.min(1, 0.3 + snowCm * 0.35) : 0));

  // Build next 4 hourly slots
  const hourly: HourlyForecastPoint[] = [];
  if (hourlyRaw?.time && Array.isArray(hourlyRaw.time)) {
    for (let i = 0; i < hourlyRaw.time.length && hourly.length < 4; i++) {
      const tMs = Date.parse(hourlyRaw.time[i]);
      if (!Number.isNaN(tMs) && tMs > nowMs + 15 * 60 * 1000) {
        const d = new Date(tMs);
        const h = d.getHours();
        const hourLabel = h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`;
        const hCode = Number(hourlyRaw.weather_code?.[i] ?? 0);
        hourly.push({
          timeIso: hourlyRaw.time[i],
          hourLabel,
          tempC: Number(hourlyRaw.temperature_2m?.[i] ?? cur.temperature_2m ?? 18),
          weatherCode: hCode,
          precipProb: Number(hourlyRaw.precipitation_probability?.[i] ?? 0),
          conditionLabel: mapWmoCode(hCode).label,
        });
      }
    }
  }

  return {
    locationName: location.name,
    regionName: location.region,
    latitude: location.latitude,
    longitude: location.longitude,
    temperatureC: Number(cur.temperature_2m ?? 18),
    feelsLikeC: Number(cur.apparent_temperature ?? cur.temperature_2m ?? 18),
    humidityPct: Number(cur.relative_humidity_2m ?? 55),
    pressureHpa: Number(cur.surface_pressure ?? 1013),
    windSpeedKmh: Number(cur.wind_speed_10m ?? 8),
    windGustsKmh: Number(cur.wind_gusts_10m ?? 14),
    windDirectionDeg: Number(cur.wind_direction_10m ?? 250),
    cloudCoverPct: Number(cur.cloud_cover ?? 25),
    precipitationMm: precipMm,
    weatherCode: code,
    conditionLabel: mapped.label,
    skyCondition: mapped.sky,
    isDay: solar.isDay,
    sunElevation: solar.sunElevation,
    dayProgress: solar.dayProgress,
    rainIntensity,
    snowIntensity,
    fogDensity: mapped.fog,
    lightningRisk: mapped.lightning,
    sunriseIso,
    sunsetIso,
    dailyHighC: Number(daily?.temperature_2m_max?.[0] ?? (cur.temperature_2m ?? 18) + 4),
    dailyLowC: Number(daily?.temperature_2m_min?.[0] ?? (cur.temperature_2m ?? 18) - 5),
    hourly,
    updatedAt: Date.now(),
    source: 'live',
    timezone: String(data.timezone ?? 'auto'),
  };
}

export function createPresetWeather(
  preset: Exclude<WeatherOverrideId, 'live'>,
  base: WeatherState | null
): WeatherState {
  const locName = base?.locationName ?? 'San Francisco';
  const regionName = base?.regionName ?? 'California';
  const today = new Date();
  const y = today.getFullYear();
  const mo = String(today.getMonth() + 1).padStart(2, '0');
  const da = String(today.getDate()).padStart(2, '0');
  const defaultSunrise = `${y}-${mo}-${da}T06:42`;
  const defaultSunset = `${y}-${mo}-${da}T17:18`;

  const common: WeatherState = {
    locationName: locName,
    regionName,
    latitude: base?.latitude ?? 37.7749,
    longitude: base?.longitude ?? -122.4194,
    temperatureC: 21,
    feelsLikeC: 21,
    humidityPct: 52,
    pressureHpa: 1016,
    windSpeedKmh: 11,
    windGustsKmh: 18,
    windDirectionDeg: 265,
    cloudCoverPct: 22,
    precipitationMm: 0,
    weatherCode: 1,
    conditionLabel: 'Mainly Clear',
    skyCondition: 'clear',
    isDay: true,
    sunElevation: 0.78,
    dayProgress: 0.42,
    rainIntensity: 0,
    snowIntensity: 0,
    fogDensity: 0,
    lightningRisk: 0,
    sunriseIso: base?.sunriseIso || defaultSunrise,
    sunsetIso: base?.sunsetIso || defaultSunset,
    dailyHighC: 24,
    dailyLowC: 13,
    hourly: base?.hourly ?? [],
    updatedAt: Date.now(),
    source: 'preset',
    timezone: base?.timezone ?? 'auto',
  };

  switch (preset) {
    case 'sunny_breeze':
      return {
        ...common,
        temperatureC: 23,
        feelsLikeC: 23,
        windSpeedKmh: 13,
        windGustsKmh: 21,
        cloudCoverPct: 24,
        conditionLabel: 'Warm & Breezy',
        skyCondition: 'partly_cloudy',
        sunElevation: 0.82,
        dayProgress: 0.4,
      };
    case 'golden_hour':
      return {
        ...common,
        temperatureC: 19,
        feelsLikeC: 18,
        windSpeedKmh: 9,
        windGustsKmh: 14,
        cloudCoverPct: 35,
        conditionLabel: 'Golden Hour',
        skyCondition: 'partly_cloudy',
        isDay: true,
        sunElevation: 0.09,
        dayProgress: 0.93,
      };
    case 'rainstorm':
      return {
        ...common,
        temperatureC: 13,
        feelsLikeC: 11,
        humidityPct: 91,
        pressureHpa: 1003,
        windSpeedKmh: 26,
        windGustsKmh: 40,
        windDirectionDeg: 245,
        cloudCoverPct: 94,
        precipitationMm: 4.8,
        weatherCode: 63,
        conditionLabel: 'Steady Rain',
        skyCondition: 'rain',
        sunElevation: 0.48,
        rainIntensity: 0.78,
        fogDensity: 0.25,
      };
    case 'thunderstorm':
      return {
        ...common,
        temperatureC: 15,
        feelsLikeC: 13,
        humidityPct: 95,
        pressureHpa: 996,
        windSpeedKmh: 42,
        windGustsKmh: 66,
        windDirectionDeg: 235,
        cloudCoverPct: 100,
        precipitationMm: 11.4,
        weatherCode: 95,
        conditionLabel: 'Thunderstorm',
        skyCondition: 'thunderstorm',
        sunElevation: 0.35,
        rainIntensity: 0.98,
        fogDensity: 0.35,
        lightningRisk: 0.9,
      };
    case 'high_wind':
      return {
        ...common,
        temperatureC: 16,
        feelsLikeC: 12,
        humidityPct: 48,
        windSpeedKmh: 48,
        windGustsKmh: 72,
        windDirectionDeg: 270,
        cloudCoverPct: 68,
        weatherCode: 2,
        conditionLabel: 'High Winds',
        skyCondition: 'partly_cloudy',
        sunElevation: 0.58,
      };
    case 'snowfall':
      return {
        ...common,
        temperatureC: -2,
        feelsLikeC: -7,
        humidityPct: 86,
        pressureHpa: 1009,
        windSpeedKmh: 18,
        windGustsKmh: 28,
        cloudCoverPct: 92,
        precipitationMm: 2.1,
        weatherCode: 73,
        conditionLabel: 'Snowfall',
        skyCondition: 'snow',
        sunElevation: 0.32,
        snowIntensity: 0.8,
        fogDensity: 0.3,
      };
    case 'clear_night':
      return {
        ...common,
        temperatureC: 11,
        feelsLikeC: 10,
        humidityPct: 68,
        windSpeedKmh: 7,
        windGustsKmh: 11,
        cloudCoverPct: 12,
        weatherCode: 0,
        conditionLabel: 'Clear Night',
        skyCondition: 'clear',
        isDay: false,
        sunElevation: -0.78,
        dayProgress: 1,
      };
  }
}

export function formatTemp(tempC: number, unit: 'F' | 'C'): string {
  const val = unit === 'F' ? tempC * (9 / 5) + 32 : tempC;
  return `${Math.round(val)}°`;
}

export function formatWind(kmh: number, unit: 'F' | 'C'): string {
  if (unit === 'F') {
    return `${Math.round(kmh * 0.621371)} mph`;
  }
  return `${Math.round(kmh)} km/h`;
}

export function windCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

const SYNODIC_MONTH_DAYS = 29.53058867;
// Known astronomical New Moon epoch: Jan 6, 2000 18:14 UTC
const NEW_MOON_EPOCH_MS = Date.UTC(2000, 0, 6, 18, 14, 0);

export function computeMoonPhase(date: Date = new Date()): MoonPhaseInfo {
  const daysSinceEpoch = (date.getTime() - NEW_MOON_EPOCH_MS) / 86400000;
  const cycles = daysSinceEpoch / SYNODIC_MONTH_DAYS;
  const phase = ((cycles % 1) + 1) % 1; // 0..1
  const ageDays = phase * SYNODIC_MONTH_DAYS;
  const illuminationPct = Math.round(((1 - Math.cos(phase * Math.PI * 2)) / 2) * 100);
  const isWaxing = phase < 0.5;

  let name = 'New Moon';
  if (phase < 0.03 || phase >= 0.97) {
    name = 'New Moon';
  } else if (phase < 0.22) {
    name = 'Waxing Crescent';
  } else if (phase < 0.28) {
    name = 'First Quarter';
  } else if (phase < 0.47) {
    name = 'Waxing Gibbous';
  } else if (phase < 0.53) {
    name = 'Full Moon';
  } else if (phase < 0.72) {
    name = 'Waning Gibbous';
  } else if (phase < 0.78) {
    name = 'Last Quarter';
  } else {
    name = 'Waning Crescent';
  }

  return {
    phase,
    illuminationPct,
    ageDays,
    name,
    isWaxing,
  };
}

export function formatClockTime(iso: string, fallback: string): string {
  if (!iso) return fallback;
  // Open-Meteo returns local ISO strings like "2026-12-16T07:18"
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (match) {
    const h24 = parseInt(match[1], 10);
    const mins = match[2];
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${mins} ${suffix}`;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

