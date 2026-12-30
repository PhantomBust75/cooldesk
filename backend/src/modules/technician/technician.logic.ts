export type StepName = 'on_the_way' | 'arrived' | 'work_started' | 'completed' | 'cannot_complete';

export type CannotCompleteCode = 'parts_awaited' | 'customer_unavailable' | 'revisit_needed' | 'other';

export type RevisitReason =
  | 'part_unavailable'
  | 'customer_not_home'
  | 'issue_recurring'
  | 'further_diagnosis_required'
  | 'custom';

const EARTH_RADIUS_M = 6_371_000;

export function haversineMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))));
}

const ACTIVE_STATUSES = ['assigned', 'acknowledged', 'revisit_scheduled', 'in_transit', 'in_process'];

/**
 * The step buttons the technician may tap right now (APP-20: only the next valid step).
 * The technician's own latest undone-free step wins; job status is the fallback for jobs
 * that were moved along in the web portal, and for a fresh visit after a revisit.
 */
export function allowedSteps(jobStatus: string, lastStep: StepName | null): StepName[] {
  if (!ACTIVE_STATUSES.includes(jobStatus)) {
    return [];
  }

  if (lastStep === 'on_the_way') return ['arrived'];
  if (lastStep === 'arrived') return ['work_started'];
  if (lastStep === 'work_started') return ['completed', 'cannot_complete'];

  if (jobStatus === 'in_transit') return ['arrived'];
  if (jobStatus === 'in_process') return ['completed', 'cannot_complete'];
  return ['on_the_way'];
}

/** A job is late once work time passes the expected time (TSK-06). No expected time, never late. */
export function isLate(
  workStartedAt: Date,
  completedAt: Date,
  expectedMinutes: number | null,
): boolean {
  if (expectedMinutes === null) {
    return false;
  }
  const workedMinutes = (completedAt.getTime() - workStartedAt.getTime()) / 60_000;
  return workedMinutes > expectedMinutes;
}

/** Maps the technician-facing reason to the existing revisit reasons (complaint jobs). */
export function toRevisitReason(code: CannotCompleteCode): RevisitReason {
  switch (code) {
    case 'parts_awaited':
      return 'part_unavailable';
    case 'customer_unavailable':
      return 'customer_not_home';
    case 'revisit_needed':
      return 'further_diagnosis_required';
    case 'other':
      return 'custom';
  }
}

/** Steps that only record a fact and can be undone without touching money. */
export const UNDOABLE_STEPS: StepName[] = ['on_the_way', 'arrived', 'work_started'];

export type LocationState = 'current' | 'stale' | 'not_reporting';

/**
 * How the live map shows a technician on shift. A position older than 10 minutes is stale
 * (LOC-04). No position this shift, or none for 30 minutes, means the phone has stopped
 * reporting: location turned off or the app stopped (LOC-05).
 */
export function locationState(lastRecordedAt: Date | null, now: Date): LocationState {
  if (!lastRecordedAt) return 'not_reporting';
  const minutes = (now.getTime() - lastRecordedAt.getTime()) / 60_000;
  if (minutes > 30) return 'not_reporting';
  if (minutes > 10) return 'stale';
  return 'current';
}

export type RouteStep = { technicianId: string; step: 'on_the_way' | 'arrived'; recordedAt: Date };
export type Trip<T extends RouteStep> = { start: T; arrived: T | null };

/**
 * Pairs each On the way with the same technician's next Arrived (POR-08). A trip with no
 * Arrived yet is still under way; a later On the way without an Arrived in between starts over.
 */
export function pairTrips<T extends RouteStep>(steps: T[]): Trip<T>[] {
  const sorted = [...steps].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const trips: Trip<T>[] = [];
  const open = new Map<string, Trip<T>>();
  for (const s of sorted) {
    if (s.step === 'on_the_way') {
      const trip: Trip<T> = { start: s, arrived: null };
      open.set(s.technicianId, trip);
      trips.push(trip);
    } else {
      const trip = open.get(s.technicianId);
      if (trip) {
        trip.arrived = s;
        open.delete(s.technicianId);
      }
    }
  }
  return trips;
}
