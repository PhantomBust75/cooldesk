import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';

export type LivePoint = {
  organizationId: string;
  technicianId: string;
  latitude: number;
  longitude: number;
  recordedAt: Date;
};

const MAX_AGE_MS = 2 * 60_000;
const MAX_AHEAD_MS = 60_000;
const FORGET_AFTER_MS = 30 * 60_000;

/**
 * Positions sent every few seconds while a technician is on the way to a job. They are kept in memory
 * and passed straight to the office's live map, never written to the database: the history keeps its
 * point every 2 minutes. This works because the API runs as a single server; with several, the
 * positions would need a shared channel (Redis or Postgres NOTIFY) instead.
 */
@Injectable()
export class LiveLocationService {
  private readonly latest = new Map<string, LivePoint>();
  private readonly updates = new Subject<LivePoint>();

  /** Keeps the point and tells the watching maps. False for a late, out-of-order or far-future point. */
  record(point: LivePoint, now: Date = new Date()): boolean {
    const age = now.getTime() - point.recordedAt.getTime();
    if (age > MAX_AGE_MS || age < -MAX_AHEAD_MS) return false;
    const previous = this.latest.get(point.technicianId);
    if (previous && previous.recordedAt.getTime() >= point.recordedAt.getTime()) return false;

    this.latest.set(point.technicianId, point);
    this.updates.next(point);
    this.prune(now);
    return true;
  }

  latestFor(technicianId: string): LivePoint | undefined {
    return this.latest.get(technicianId);
  }

  forget(technicianId: string): void {
    this.latest.delete(technicianId);
  }

  /** New positions of one company's technicians, as they arrive. */
  stream(organizationId: string): Observable<LivePoint> {
    return this.updates.pipe(filter((p) => p.organizationId === organizationId));
  }

  private prune(now: Date): void {
    for (const [id, p] of this.latest) {
      if (now.getTime() - p.recordedAt.getTime() > FORGET_AFTER_MS) this.latest.delete(id);
    }
  }
}
