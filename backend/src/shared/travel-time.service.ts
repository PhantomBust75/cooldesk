import { Injectable } from '@nestjs/common';
import { haversineMeters } from '../modules/technician/technician.logic';
import { AppConfigService } from './app-config.service';
import { GoogleUsageService } from './google-usage.service';

export type LatLng = { latitude: number; longitude: number };
export type TravelLeg = { minutes: number; estimated: boolean };

const ROUTE_MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const ROAD_FACTOR = 1.4;
const CITY_SPEED_KMH = 25;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5_000;

// Straight-line distance turned into road minutes: × 1.4 for streets, 25 km/h in the city.
export function estimateMinutes(a: LatLng, b: LatLng): number {
  const km = haversineMeters(a, b) / 1000;
  return Math.ceil(((km * ROAD_FACTOR) / CITY_SPEED_KMH) * 60);
}

type MatrixElement = {
  originIndex?: number;
  duration?: string;
  condition?: string;
};

function cacheKey(origin: LatLng, destination: LatLng): string {
  const r = (n: number) => n.toFixed(5);
  return `${r(origin.latitude)},${r(origin.longitude)}|${r(destination.latitude)},${r(destination.longitude)}`;
}

@Injectable()
export class TravelTimeService {
  // Pin-to-pin legs only; live-location legs change every few seconds and are never cached.
  private readonly cache = new Map<string, { minutes: number; storedAt: number }>();

  constructor(
    private readonly config: AppConfigService,
    private readonly usage: GoogleUsageService,
  ) {}

  async matrix(origins: Array<LatLng & { cacheable: boolean }>, destination: LatLng): Promise<TravelLeg[]> {
    const legs: Array<TravelLeg | null> = origins.map((origin) => {
      if (!origin.cacheable) return null;
      const hit = this.cache.get(cacheKey(origin, destination));
      if (hit && Date.now() - hit.storedAt < CACHE_TTL_MS) return { minutes: hit.minutes, estimated: false };
      return null;
    });

    const pending = origins.map((origin, index) => ({ origin, index })).filter(({ index }) => legs[index] === null);
    if (pending.length > 0) {
      const minutes = await this.fromGoogle(pending.map(({ origin }) => origin), destination);
      for (let i = 0; i < pending.length; i += 1) {
        const { origin, index } = pending[i];
        const got = minutes?.[i] ?? null;
        if (got === null) {
          legs[index] = { minutes: estimateMinutes(origin, destination), estimated: true };
        } else {
          legs[index] = { minutes: got, estimated: false };
          if (origin.cacheable) this.store(cacheKey(origin, destination), got);
        }
      }
    }
    return legs as TravelLeg[];
  }

  // Free lookup for queue views: the 24 h cache or the straight-line estimate, never a Google call.
  cachedLeg(origin: LatLng, destination: LatLng): TravelLeg {
    const hit = this.cache.get(cacheKey(origin, destination));
    if (hit && Date.now() - hit.storedAt < CACHE_TTL_MS) return { minutes: hit.minutes, estimated: false };
    return { minutes: estimateMinutes(origin, destination), estimated: true };
  }

  private store(key: string, minutes: number): void {
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { minutes, storedAt: Date.now() });
  }

  // One request, N elements (one per origin). Null means "estimate this leg"; per-element null too.
  private async fromGoogle(origins: LatLng[], destination: LatLng): Promise<Array<number | null> | null> {
    const key = this.config.googleMapsApiKey;
    if (!key) return null;
    if (!(await this.usage.reserve('route_matrix', origins.length))) return null;
    try {
      const response = await fetch(ROUTE_MATRIX_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,status,condition',
        },
        body: JSON.stringify({
          origins: origins.map((o) => ({
            waypoint: { location: { latLng: { latitude: o.latitude, longitude: o.longitude } } },
          })),
          destinations: [
            { waypoint: { location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } } } },
          ],
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_UNAWARE',
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return null;
      const elements = (await response.json()) as MatrixElement[];
      if (!Array.isArray(elements)) return null;
      const minutes: Array<number | null> = origins.map(() => null);
      for (const element of elements) {
        const index = element.originIndex ?? 0;
        if (index < 0 || index >= minutes.length) continue;
        if (element.condition !== 'ROUTE_EXISTS' || typeof element.duration !== 'string') continue;
        const seconds = Number.parseFloat(element.duration);
        if (Number.isFinite(seconds)) minutes[index] = Math.ceil(seconds / 60);
      }
      return minutes;
    } catch {
      // Timeouts and network failures fall back to the estimate; the key is never logged.
      return null;
    }
  }
}
