import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GeocodingService } from './geocoding.service';

type FetchSpy = jest.SpiedFunction<typeof fetch>;

function build(opts: { key?: string; region?: string; reserve?: boolean; remaining?: number }) {
  const config = { googleMapsApiKey: opts.key, googleMapsRegion: opts.region };
  const usage = {
    reserve: jest.fn(async () => opts.reserve ?? true),
    remaining: jest.fn(async () => opts.remaining ?? 100),
  };
  // The service only reads these members, so the stubs stand in for the real classes.
  return new GeocodingService(config as never, usage as never);
}

function googleResponse(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe('GeocodingService', () => {
  let fetchSpy: FetchSpy;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch') as FetchSpy;
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('reports no_key, monthly_limit, or available', async () => {
    expect(await build({}).status()).toEqual({ available: false, reason: 'no_key' });
    expect(await build({ key: 'k', remaining: 0 }).status()).toEqual({ available: false, reason: 'monthly_limit' });
    expect(await build({ key: 'k', remaining: 3 }).status()).toEqual({ available: true, reason: null });
  });

  it('refuses to search without a key, without calling Google', async () => {
    await expect(build({}).search('Clifton')).rejects.toMatchObject({
      status: 503,
      message: 'Address search is not set up.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('pauses when the monthly cap is reached, without calling Google', async () => {
    await expect(build({ key: 'k', reserve: false }).search('Clifton')).rejects.toMatchObject({
      status: 503,
      message: 'Address search is paused until next month, so it stays free. Drop the pin on the map instead.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns at most 5 results with label and coordinates, asking for the region', async () => {
    const results = Array.from({ length: 6 }, (_, i) => ({
      formatted_address: `Place ${i}, Karachi`,
      geometry: { location: { lat: 24.8 + i, lng: 67.0 + i } },
    }));
    fetchSpy.mockResolvedValue(googleResponse({ status: 'OK', results }));

    const out = await build({ key: 'k', region: 'pk' }).search('Clifton');
    expect(out).toHaveLength(5);
    expect(out[0]).toEqual({ label: 'Place 0, Karachi', latitude: 24.8, longitude: 67.0 });
    const url = String(fetchSpy.mock.calls[0][0]);
    expect(url).toContain('address=Clifton');
    expect(url).toContain('region=pk');
  });

  it('returns an empty list for ZERO_RESULTS', async () => {
    fetchSpy.mockResolvedValue(googleResponse({ status: 'ZERO_RESULTS', results: [] }));
    expect(await build({ key: 'k' }).search('Nowhere')).toEqual([]);
  });

  it('turns Google errors into a 502 that never carries the key', async () => {
    const expected = {
      status: 502,
      message: 'Address search is not working right now. Drop the pin on the map instead.',
    };
    fetchSpy.mockResolvedValue(googleResponse({ status: 'REQUEST_DENIED' }));
    await expect(build({ key: 'secret-key' }).search('Clifton')).rejects.toMatchObject(expected);

    fetchSpy.mockResolvedValue(googleResponse({}, 500));
    await expect(build({ key: 'secret-key' }).search('Clifton')).rejects.toMatchObject(expected);

    fetchSpy.mockRejectedValue(new Error('timeout'));
    const failure = await build({ key: 'secret-key' }).search('Clifton').catch((e: unknown) => e);
    expect(JSON.stringify(failure)).not.toContain('secret-key');
  });
});
