import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TravelTimeService, estimateMinutes } from './travel-time.service';

type FetchSpy = jest.SpiedFunction<typeof fetch>;

// Lahore test points: KARACHI_PIN is ~1,000 km away, LAHORE_B ~5 km from LAHORE_A.
const LAHORE_A = { latitude: 31.5204, longitude: 74.3587 };
const LAHORE_B = { latitude: 31.5204, longitude: 74.4113 }; // ~5 km due east
const KARACHI = { latitude: 24.8607, longitude: 67.0011 };

function build(opts: { key?: string; reserve?: boolean }) {
  const config = { googleMapsApiKey: opts.key };
  const usage = { reserve: jest.fn(async (..._args: unknown[]) => opts.reserve ?? true) };
  // The service only reads these members, so the stubs stand in for the real classes.
  return { service: new TravelTimeService(config as never, usage as never), usage };
}

function googleResponse(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe('estimateMinutes', () => {
  it('turns straight-line distance into road minutes (× 1.4, 25 km/h, rounded up)', () => {
    // ~5 km straight → 7 km by road → 16.8 min → 17
    expect(estimateMinutes(LAHORE_A, LAHORE_B)).toBe(17);
    expect(estimateMinutes(LAHORE_A, LAHORE_A)).toBe(0);
  });
});

describe('TravelTimeService.matrix', () => {
  let fetchSpy: FetchSpy;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch') as FetchSpy;
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('estimates every leg without a key and never calls Google', async () => {
    const { service } = build({});
    const legs = await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A);
    expect(legs).toEqual([{ minutes: 17, estimated: true }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('asks Google once for all legs and reads durations back by origin index', async () => {
    fetchSpy.mockResolvedValue(
      googleResponse([
        { originIndex: 1, destinationIndex: 0, status: {}, duration: '360s', condition: 'ROUTE_EXISTS' },
        { originIndex: 0, destinationIndex: 0, status: {}, duration: '90s', condition: 'ROUTE_EXISTS' },
      ]),
    );
    const { service, usage } = build({ key: 'test-key' });
    const legs = await service.matrix(
      [
        { ...LAHORE_B, cacheable: false },
        { ...KARACHI, cacheable: false },
      ],
      LAHORE_A,
    );
    expect(legs).toEqual([
      { minutes: 2, estimated: false },
      { minutes: 6, estimated: false },
    ]);
    expect(usage.reserve).toHaveBeenCalledWith('route_matrix', 2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('test-key');
    expect(headers['X-Goog-FieldMask']).toBe('originIndex,destinationIndex,duration,status,condition');
    const body = JSON.parse(init.body as string) as {
      origins: unknown[];
      destinations: unknown[];
      travelMode: string;
      routingPreference: string;
    };
    expect(body.travelMode).toBe('DRIVE');
    expect(body.routingPreference).toBe('TRAFFIC_UNAWARE');
    expect(body.origins).toHaveLength(2);
    expect(body.destinations).toEqual([
      { waypoint: { location: { latLng: { latitude: LAHORE_A.latitude, longitude: LAHORE_A.longitude } } } },
    ]);
  });

  it('estimates a leg Google could not route', async () => {
    fetchSpy.mockResolvedValue(
      googleResponse([{ originIndex: 0, destinationIndex: 0, status: {}, condition: 'ROUTE_NOT_FOUND' }]),
    );
    const { service } = build({ key: 'test-key' });
    const legs = await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A);
    expect(legs).toEqual([{ minutes: 17, estimated: true }]);
  });

  it('estimates everything once the monthly cap is reached, without calling Google', async () => {
    const { service } = build({ key: 'test-key', reserve: false });
    const legs = await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A);
    expect(legs).toEqual([{ minutes: 17, estimated: true }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('estimates when Google fails or answers badly, and never throws', async () => {
    const { service } = build({ key: 'test-key' });
    fetchSpy.mockRejectedValueOnce(new Error('network down'));
    expect(await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A)).toEqual([
      { minutes: 17, estimated: true },
    ]);
    fetchSpy.mockResolvedValueOnce(googleResponse({ error: 'denied' }, 403));
    expect(await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A)).toEqual([
      { minutes: 17, estimated: true },
    ]);
  });

  it('serves a cacheable pin-to-pin leg from memory the second time', async () => {
    fetchSpy.mockResolvedValue(
      googleResponse([{ originIndex: 0, destinationIndex: 0, status: {}, duration: '600s', condition: 'ROUTE_EXISTS' }]),
    );
    const { service, usage } = build({ key: 'test-key' });
    const first = await service.matrix([{ ...LAHORE_B, cacheable: true }], LAHORE_A);
    expect(first).toEqual([{ minutes: 10, estimated: false }]);
    const second = await service.matrix([{ ...LAHORE_B, cacheable: true }], LAHORE_A);
    expect(second).toEqual([{ minutes: 10, estimated: false }]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(usage.reserve).toHaveBeenCalledTimes(1);
  });

  it('never puts the key into an error or log line', async () => {
    const { service } = build({ key: 'secret-key-value' });
    fetchSpy.mockRejectedValueOnce(new Error('boom'));
    const legs = await service.matrix([{ ...LAHORE_B, cacheable: false }], LAHORE_A);
    expect(JSON.stringify(legs)).not.toContain('secret-key-value');
  });
});
