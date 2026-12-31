import { describe, expect, it } from '@jest/globals';
import { freeState, rankCandidates, type CandidateLoad } from './suggestion.logic';
import { estimateMinutes } from '../../shared/travel-time.service';

const MIN = 60_000;
const NOW = Date.parse('2026-12-31T10:00:00Z');

// ~5 km apart in Lahore: estimateMinutes(LIVE, PIN_A) === 17.
const LIVE = { latitude: 31.5204, longitude: 74.3587 };
const PIN_A = { latitude: 31.5204, longitude: 74.4113 };
const PIN_B = { latitude: 31.5204, longitude: 74.3061 };

function candidate(partial: Partial<CandidateLoad>): CandidateLoad {
  return {
    technicianId: 't1',
    name: 'Ali',
    liveLocation: LIVE,
    shiftEndMs: NOW + 8 * 60 * MIN,
    current: null,
    queue: [],
    ...partial,
  };
}

describe('freeState', () => {
  it('an idle technician is free now, at their live location', () => {
    expect(freeState(candidate({}), NOW)).toEqual({ position: LIVE, freeAtMs: NOW, queueLength: 0, busy: false });
  });

  it('mid-job: the remaining time is expected minus minutes worked, never below zero', () => {
    const c = candidate({
      current: { pin: PIN_A, expectedMinutes: 120, workStartedMs: NOW - 30 * MIN, arrived: true },
    });
    const state = freeState(c, NOW);
    expect(state).toMatchObject({ position: PIN_A, freeAtMs: NOW + 90 * MIN, busy: true, queueLength: 0 });

    const over = candidate({
      current: { pin: PIN_A, expectedMinutes: 120, workStartedMs: NOW - 300 * MIN, arrived: true },
    });
    expect(freeState(over, NOW).freeAtMs).toBe(NOW);
  });

  it('before arrival the drive to the current job is added on top of its full expected time', () => {
    const travel = estimateMinutes(LIVE, PIN_A);
    const c = candidate({ current: { pin: PIN_A, expectedMinutes: 60, workStartedMs: null, arrived: false } });
    expect(freeState(c, NOW).freeAtMs).toBe(NOW + (travel + 60) * MIN);
  });

  it('queued jobs chain their expected times and the drives between consecutive pins', () => {
    const legAB = estimateMinutes(PIN_A, PIN_B);
    const c = candidate({
      current: { pin: PIN_A, expectedMinutes: 60, workStartedMs: NOW, arrived: true },
      queue: [
        { pin: PIN_B, expectedMinutes: 30 },
        { pin: null, expectedMinutes: 45 }, // a missing pin makes that leg 0 minutes
      ],
    });
    const state = freeState(c, NOW);
    expect(state.freeAtMs).toBe(NOW + (60 + legAB + 30 + 0 + 45) * MIN);
    // The LAST job has no pin, so the position falls back to the live location (spec ASN-03).
    expect(state.position).toEqual(LIVE);
    expect(state).toMatchObject({ busy: true, queueLength: 2 });
  });

  it('the position when free is the last job\'s pin', () => {
    const c = candidate({
      current: { pin: PIN_A, expectedMinutes: 60, workStartedMs: NOW, arrived: true },
      queue: [{ pin: PIN_B, expectedMinutes: 30 }],
    });
    expect(freeState(c, NOW).position).toEqual(PIN_B);
  });
});

describe('rankCandidates', () => {
  const job = { bookedAtMs: null, expectedMinutes: 60 };

  function entry(id: string, freeInMinutes: number, travelMinutes: number, shiftEndInMinutes = 8 * 60) {
    const c = candidate({ technicianId: id, name: id, shiftEndMs: NOW + shiftEndInMinutes * MIN });
    return {
      ...freeState(c, NOW),
      freeAtMs: NOW + freeInMinutes * MIN,
      busy: freeInMinutes > 0,
      c,
      travel: { minutes: travelMinutes, estimated: false },
    };
  }

  it('ranks by reach time, soonest first', () => {
    const ranked = rankCandidates([entry('slow', 30, 20), entry('fast', 0, 10)], job, NOW);
    expect(ranked.map((r) => [r.technicianId, r.rank])).toEqual([
      ['fast', 1],
      ['slow', 2],
    ]);
    expect(ranked[0]).toMatchObject({
      travelMinutes: 10,
      reachAtMs: NOW + 10 * MIN,
      startMs: NOW + 10 * MIN,
      busy: false,
    });
  });

  it('drops anyone who cannot finish before their shift ends, keeps the rest', () => {
    // reach at +20, job 60 min → ends +80; shift ends +70 → dropped.
    const ranked = rankCandidates([entry('tight', 0, 20, 70), entry('roomy', 0, 30, 600)], job, NOW);
    expect(ranked.map((r) => r.technicianId)).toEqual(['roomy']);
  });

  it('a booked time holds the start and marks late arrivals', () => {
    const booked = { bookedAtMs: NOW + 60 * MIN, expectedMinutes: 30 };
    const ranked = rankCandidates([entry('late', 55, 20), entry('onTime', 0, 15)], booked, NOW);
    // onTime reaches +15 but starts at the booked +60; late reaches +75, 15 min late.
    expect(ranked.map((r) => [r.technicianId, r.lateByMinutes])).toEqual([
      ['onTime', null],
      ['late', 15],
    ]);
    expect(ranked[0].startMs).toBe(NOW + 60 * MIN);
    expect(ranked[1].startMs).toBe(NOW + 75 * MIN);
  });

  it('reach times within the same minute share a rank', () => {
    const ranked = rankCandidates([entry('a', 0, 10), entry('b', 10, 0), entry('c', 0, 12)], job, NOW);
    expect(ranked.map((r) => [r.technicianId, r.rank])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
    ]);
  });

  it('reports the minutes left in the shift', () => {
    const ranked = rankCandidates([entry('a', 0, 10, 120)], job, NOW);
    expect(ranked[0].shiftLeftMinutes).toBe(120);
  });
});
