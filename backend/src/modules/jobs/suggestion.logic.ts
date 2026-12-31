// Pure suggestion maths (spec ASN-03..07). Internal legs — live location to the current job and
// between queued pins — always use the free straight-line estimate; Google elements are spent only
// on the candidate-to-new-job legs, which the caller resolves through TravelTimeService.
import { estimateMinutes, type LatLng, type TravelLeg } from '../../shared/travel-time.service';

const MIN = 60_000;

export type JobLoad = { pin: LatLng | null; expectedMinutes: number };

export type CandidateLoad = {
  technicianId: string;
  name: string;
  liveLocation: LatLng;
  shiftEndMs: number;
  current: (JobLoad & { workStartedMs: number | null; arrived: boolean }) | null;
  queue: JobLoad[];
};

export type FreeState = { position: LatLng; freeAtMs: number; queueLength: number; busy: boolean };

export function freeState(c: CandidateLoad, nowMs: number): FreeState {
  let minutes = 0;
  if (c.current) {
    if (c.current.workStartedMs !== null) {
      const worked = Math.max(0, (nowMs - c.current.workStartedMs) / MIN);
      minutes += Math.max(0, c.current.expectedMinutes - worked);
    } else {
      minutes += c.current.expectedMinutes;
      if (!c.current.arrived && c.current.pin) minutes += estimateMinutes(c.liveLocation, c.current.pin);
    }
  }
  let lastPin = c.current?.pin ?? null;
  for (const queued of c.queue) {
    if (lastPin && queued.pin) minutes += estimateMinutes(lastPin, queued.pin);
    minutes += queued.expectedMinutes;
    lastPin = queued.pin;
  }
  const jobs = (c.current ? 1 : 0) + c.queue.length;
  // Where they'll be when free: the pin of the LAST job in their list, else the live location.
  const lastJobPin = c.queue.length > 0 ? c.queue[c.queue.length - 1].pin : (c.current?.pin ?? null);
  return {
    position: lastJobPin ?? c.liveLocation,
    freeAtMs: nowMs + Math.round(minutes) * MIN,
    queueLength: c.queue.length,
    busy: jobs > 0,
  };
}

export type RankedSuggestion = {
  technicianId: string;
  name: string;
  travelMinutes: number;
  estimated: boolean;
  freeAtMs: number;
  reachAtMs: number;
  startMs: number;
  shiftLeftMinutes: number;
  busy: boolean;
  queueLength: number;
  lateByMinutes: number | null;
  rank: number;
};

export function rankCandidates(
  frees: Array<FreeState & { c: CandidateLoad; travel: TravelLeg }>,
  job: { bookedAtMs: number | null; expectedMinutes: number },
  nowMs: number,
): RankedSuggestion[] {
  const fitting = frees
    .map((f) => {
      const reachAtMs = f.freeAtMs + f.travel.minutes * MIN;
      const startMs = job.bookedAtMs !== null ? Math.max(reachAtMs, job.bookedAtMs) : reachAtMs;
      const lateByMinutes =
        job.bookedAtMs !== null && reachAtMs > job.bookedAtMs
          ? Math.ceil((reachAtMs - job.bookedAtMs) / MIN)
          : null;
      return {
        technicianId: f.c.technicianId,
        name: f.c.name,
        travelMinutes: f.travel.minutes,
        estimated: f.travel.estimated,
        freeAtMs: f.freeAtMs,
        reachAtMs,
        startMs,
        shiftLeftMinutes: Math.floor((f.c.shiftEndMs - nowMs) / MIN),
        busy: f.busy,
        queueLength: f.queueLength,
        lateByMinutes,
        shiftEndMs: f.c.shiftEndMs,
      };
    })
    .filter((s) => s.startMs + job.expectedMinutes * MIN <= s.shiftEndMs);

  // On-time arrivals before late ones (booked jobs), then by reach time.
  fitting.sort((a, b) => {
    const late = Number(a.lateByMinutes !== null) - Number(b.lateByMinutes !== null);
    if (late !== 0) return late;
    return a.reachAtMs - b.reachAtMs;
  });

  // Reach times within the same minute are a tie and share a rank.
  let rank = 0;
  let lastMinute: number | null = null;
  return fitting.map((s, index) => {
    const minute = Math.floor(s.reachAtMs / MIN) + (s.lateByMinutes !== null ? 1_000_000_000 : 0);
    if (lastMinute === null || minute !== lastMinute) {
      rank = index + 1;
      lastMinute = minute;
    }
    const { shiftEndMs: _drop, ...rest } = s;
    return { ...rest, rank };
  });
}
