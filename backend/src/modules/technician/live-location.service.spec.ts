import { describe, expect, it } from '@jest/globals';
import { LiveLocationService, LivePoint } from './live-location.service';

const now = new Date('2026-12-30T12:00:00Z');
const point = (overrides: Partial<LivePoint> = {}): LivePoint => ({
  organizationId: 'org-1',
  technicianId: 'tech-1',
  latitude: 24.86,
  longitude: 67.0,
  recordedAt: new Date(now.getTime() - 5_000),
  ...overrides,
});

describe('LiveLocationService', () => {
  it('keeps the newest point and passes it to maps of the same company only', () => {
    const live = new LiveLocationService();
    const seenOrg1: LivePoint[] = [];
    const seenOrg2: LivePoint[] = [];
    live.stream('org-1').subscribe((p) => seenOrg1.push(p));
    live.stream('org-2').subscribe((p) => seenOrg2.push(p));

    const p = point();
    expect(live.record(p, now)).toBe(true);
    expect(live.latestFor('tech-1')).toBe(p);
    expect(seenOrg1).toEqual([p]);
    expect(seenOrg2).toEqual([]);
  });

  it('ignores late, out-of-order and far-future points', () => {
    const live = new LiveLocationService();
    expect(live.record(point({ recordedAt: new Date(now.getTime() - 3 * 60_000) }), now)).toBe(false);
    expect(live.record(point({ recordedAt: new Date(now.getTime() + 2 * 60_000) }), now)).toBe(false);

    expect(live.record(point(), now)).toBe(true);
    expect(live.record(point({ recordedAt: new Date(now.getTime() - 10_000) }), now)).toBe(false);
    expect(live.latestFor('tech-1')?.recordedAt).toEqual(new Date(now.getTime() - 5_000));
  });

  it('forgets a technician on request and after 30 minutes without news', () => {
    const live = new LiveLocationService();
    live.record(point(), now);
    live.forget('tech-1');
    expect(live.latestFor('tech-1')).toBeUndefined();

    live.record(point(), now);
    const later = new Date(now.getTime() + 31 * 60_000);
    live.record(point({ technicianId: 'tech-2', recordedAt: later }), later);
    expect(live.latestFor('tech-1')).toBeUndefined();
    expect(live.latestFor('tech-2')).toBeDefined();
  });
});
