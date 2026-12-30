import { describe, expect, it } from '@jest/globals';
import { allowedSteps, haversineMeters, isLate, locationState, pairTrips, toRevisitReason } from './technician.logic';

describe('haversineMeters', () => {
  it('is zero for the same point', () => {
    const p = { latitude: 31.5204, longitude: 74.3587 };
    expect(haversineMeters(p, p)).toBe(0);
  });

  it('measures about 111 km per degree of latitude', () => {
    const d = haversineMeters({ latitude: 31, longitude: 74 }, { latitude: 32, longitude: 74 });
    expect(d).toBeGreaterThan(110_000);
    expect(d).toBeLessThan(112_500);
  });

  it('tells 250 m from 350 m around the 300 m arrival limit', () => {
    const pin = { latitude: 31.5204, longitude: 74.3587 };
    const metresPerDegLat = 111_195;
    const near = { latitude: pin.latitude + 250 / metresPerDegLat, longitude: pin.longitude };
    const far = { latitude: pin.latitude + 350 / metresPerDegLat, longitude: pin.longitude };
    expect(haversineMeters(pin, near)).toBeLessThanOrEqual(300);
    expect(haversineMeters(pin, far)).toBeGreaterThan(300);
  });
});

describe('allowedSteps', () => {
  it('offers only the next step in order', () => {
    expect(allowedSteps('assigned', null)).toEqual(['on_the_way']);
    expect(allowedSteps('in_transit', 'on_the_way')).toEqual(['arrived']);
    expect(allowedSteps('in_transit', 'arrived')).toEqual(['work_started']);
    expect(allowedSteps('in_process', 'work_started')).toEqual(['completed', 'cannot_complete']);
  });

  it('offers nothing for finished or cancelled jobs', () => {
    for (const status of ['completed', 'resolved', 'cancelled', 'cancellation_requested', 'needs_revisit']) {
      expect(allowedSteps(status, 'work_started')).toEqual([]);
    }
  });

  it('falls back to job status when the web portal moved the job along', () => {
    expect(allowedSteps('in_transit', null)).toEqual(['arrived']);
    expect(allowedSteps('in_process', null)).toEqual(['completed', 'cannot_complete']);
  });

  it('starts a fresh visit after a revisit is scheduled', () => {
    expect(allowedSteps('revisit_scheduled', 'cannot_complete')).toEqual(['on_the_way']);
    expect(allowedSteps('acknowledged', null)).toEqual(['on_the_way']);
  });
});

describe('isLate', () => {
  const start = new Date('2026-12-17T10:00:00Z');

  it('is late only once work time passes the expected time', () => {
    expect(isLate(start, new Date('2026-12-17T10:45:00Z'), 45)).toBe(false);
    expect(isLate(start, new Date('2026-12-17T10:46:00Z'), 45)).toBe(true);
  });

  it('is never late without an expected time', () => {
    expect(isLate(start, new Date('2026-12-17T20:00:00Z'), null)).toBe(false);
  });
});

describe('toRevisitReason', () => {
  it('maps each technician reason onto an existing revisit reason', () => {
    expect(toRevisitReason('parts_awaited')).toBe('part_unavailable');
    expect(toRevisitReason('customer_unavailable')).toBe('customer_not_home');
    expect(toRevisitReason('revisit_needed')).toBe('further_diagnosis_required');
    expect(toRevisitReason('other')).toBe('custom');
  });
});

describe('locationState', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);

  it('is current up to 10 minutes, stale after, and not reporting after 30 or with nothing', () => {
    expect(locationState(ago(2), now)).toBe('current');
    expect(locationState(ago(10), now)).toBe('current');
    expect(locationState(ago(11), now)).toBe('stale');
    expect(locationState(ago(30), now)).toBe('stale');
    expect(locationState(ago(31), now)).toBe('not_reporting');
    expect(locationState(null, now)).toBe('not_reporting');
  });
});

describe('pairTrips', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 30, 10, m));
  const s = (technicianId: string, step: 'on_the_way' | 'arrived', m: number) => ({ technicianId, step, recordedAt: at(m) });

  it('pairs each On the way with the next Arrived of the same technician', () => {
    const out = s('a', 'on_the_way', 0);
    const arrived = s('a', 'arrived', 20);
    const again = s('a', 'on_the_way', 40);
    expect(pairTrips([arrived, out, again])).toEqual([
      { start: out, arrived },
      { start: again, arrived: null },
    ]);
  });

  it('ignores an Arrived with no On the way before it and keeps technicians apart', () => {
    const out = s('a', 'on_the_way', 10);
    expect(pairTrips([s('b', 'arrived', 5), out, s('b', 'arrived', 15)])).toEqual([{ start: out, arrived: null }]);
  });
});
