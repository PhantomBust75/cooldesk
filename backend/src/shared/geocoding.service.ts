import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AppConfigService } from './app-config.service';
import { GoogleUsageService } from './google-usage.service';

export type AddressSearchStatus = { available: boolean; reason: 'no_key' | 'monthly_limit' | null };
export type GeocodeResult = { label: string; latitude: number; longitude: number };

type GoogleGeocodeBody = {
  status?: string;
  results?: { formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } }[];
};

@Injectable()
export class GeocodingService {
  private readonly logger = new Logger(GeocodingService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly usage: GoogleUsageService,
  ) {}

  async status(): Promise<AddressSearchStatus> {
    if (!this.config.googleMapsApiKey) return { available: false, reason: 'no_key' };
    if ((await this.usage.remaining('geocode')) <= 0) return { available: false, reason: 'monthly_limit' };
    return { available: true, reason: null };
  }

  async search(query: string): Promise<GeocodeResult[]> {
    const key = this.config.googleMapsApiKey;
    if (!key) throw new ServiceUnavailableException('Address search is not set up.');
    if (!(await this.usage.reserve('geocode', 1))) {
      throw new ServiceUnavailableException(
        'Address search is paused until next month, so it stays free. Drop the pin on the map instead.',
      );
    }

    const params = new URLSearchParams({ address: query, key });
    const region = this.config.googleMapsRegion;
    if (region) params.set('region', region);

    let body: GoogleGeocodeBody;
    try {
      const response = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        // The code alone: the URL carries the key and is never logged.
        this.logger.warn(`Google geocoding answered HTTP ${response.status}`);
        throw new Error('bad status');
      }
      body = (await response.json()) as GoogleGeocodeBody;
    } catch (error) {
      if (!(error instanceof Error && error.message === 'bad status')) {
        this.logger.warn(`Google geocoding failed: ${error instanceof Error ? error.name : 'unknown error'}`);
      }
      throw new BadGatewayException('Address search is not working right now. Drop the pin on the map instead.');
    }

    if (body.status === 'ZERO_RESULTS') return [];
    if (body.status !== 'OK') {
      this.logger.warn(`Google geocoding answered status ${body.status ?? 'unknown'}`);
      throw new BadGatewayException('Address search is not working right now. Drop the pin on the map instead.');
    }
    return (body.results ?? [])
      .slice(0, 5)
      .flatMap((r) =>
        typeof r.geometry?.location?.lat === 'number' && typeof r.geometry.location.lng === 'number'
          ? [{ label: r.formatted_address ?? '', latitude: r.geometry.location.lat, longitude: r.geometry.location.lng }]
          : [],
      );
  }
}
