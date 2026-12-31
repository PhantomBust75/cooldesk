import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../shared/database.service';
import { JobsService } from './jobs.service';
import { TravelTimeService, type LatLng } from '../../shared/travel-time.service';
import { TenantConfigService } from '../settings/tenant-config.service';
import { LiveLocationService } from '../technician/live-location.service';
import { locationState } from '../technician/technician.logic';
import { RequestContext } from '../security/request-context';
import { freeState, rankCandidates, type CandidateLoad, type JobLoad, type RankedSuggestion } from './suggestion.logic';
import { estimateMinutes } from '../../shared/travel-time.service';

const DEFAULT_TIMEZONE = 'Asia/Karachi';
const CACHE_TTL_MS = 60_000;
const TOP = 3;

export type SuggestionUnavailableReason =
  | 'no_pin'
  | 'no_tasks'
  | 'not_today'
  | 'job_closed'
  | 'no_hours_today'
  | 'nobody_on_shift'
  | 'nobody_reporting'
  | 'nobody_fits';

export type SuggestionView = {
  technicianId: string;
  name: string;
  travelMinutes: number;
  estimated: boolean;
  freeAt: string;
  reachAt: string;
  start: string;
  shiftLeftMinutes: number;
  busy: boolean;
  queueLength: number;
  lateByMinutes: number | null;
  rank: number;
};

export type SuggestionsResponse =
  | { available: false; reason: SuggestionUnavailableReason }
  | { available: true; estimated: boolean; computedAt: string; suggestions: SuggestionView[] };

const WAITING_STATUSES = ['pending_schedule', 'new', 'scheduled', 'needs_revisit'];
const BUSY_STATUSES = ['assigned', 'acknowledged', 'revisit_scheduled', 'in_transit', 'in_process'];

type JobRow = {
  id: string;
  status: string;
  type: string;
  scheduled_at: Date | null;
  latitude: number | null;
  longitude: number | null;
  expected_minutes: number | null;
  technician_id: string | null;
  has_tasks: boolean;
};

type CandidateRow = {
  id: string;
  full_name: string;
  shift_started_at: Date;
  inside_hours: boolean | null;
  shift_end: Date | null;
  ll_latitude: number | null;
  ll_longitude: number | null;
  ll_recorded_at: Date | null;
};

type LoadRow = {
  technician_id: string;
  job_id: string;
  status: string;
  latitude: number | null;
  longitude: number | null;
  expected_minutes: number | null;
  queue_position: number | null;
};

type StepRow = { job_id: string; step: string; recorded_at: Date };

type QueueRow = {
  job_id: string;
  customer_name: string | null;
  address: string | null;
  type: string;
  status: string;
  scheduled_at: Date | null;
  latitude: number | null;
  longitude: number | null;
  expected_minutes: number | null;
  queue_position: number | null;
  queue_date: string | null;
  in_progress: boolean;
  scheduled_today: boolean | null;
  queued_today: boolean | null;
  queued_earlier: boolean | null;
  scheduled_earlier: boolean | null;
  has_revisit: boolean;
};

export type QueueJobView = {
  jobId: string;
  customerName: string | null;
  address: string | null;
  type: string;
  status: string;
  isRevisit: boolean;
  bookedAt: string | null;
  expectedMinutes: number;
  estimatedStart: string | null;
  estimatedFinish: string | null;
  overrunsShift: boolean;
  queuePosition: number | null;
  queueDate: string | null;
};

export type QueueView = {
  technician: { id: string; name: string };
  onShift: boolean;
  shiftEnd: string | null;
  estimated: boolean;
  current: QueueJobView | null;
  queue: QueueJobView[];
  earlier: QueueJobView[];
};


@Injectable()
export class SuggestionsService {
  // One backend instance (Render free plan), so a plain map is enough. Also feeds approve's audit log.
  private readonly cache = new Map<string, { atMs: number; response: SuggestionsResponse; ranked: RankedSuggestion[] }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly config: TenantConfigService,
    private readonly travel: TravelTimeService,
    private readonly live: LiveLocationService,
    private readonly jobs: JobsService,
  ) {}

  /** The full ranked list computed in the last minute, for approve's suggested-vs-override logging. */
  cachedRanked(organizationId: string, jobId: string): RankedSuggestion[] | null {
    const hit = this.cache.get(`${organizationId}:${jobId}`);
    return hit && Date.now() - hit.atMs < CACHE_TTL_MS ? hit.ranked : null;
  }

  private async timezone(organizationId: string): Promise<string> {
    try {
      return await this.config.get(organizationId, 'timezone');
    } catch {
      return DEFAULT_TIMEZONE;
    }
  }

  async suggest(jobId: string, ctx: RequestContext): Promise<SuggestionsResponse> {
    const cached = this.cache.get(`${ctx.organizationId}:${jobId}`);
    if (cached && Date.now() - cached.atMs < CACHE_TTL_MS) return cached.response;

    const tz = await this.timezone(ctx.organizationId);
    const jobResult = await this.db.query<JobRow>(
      `SELECT j.id, j.status, j.type, j.scheduled_at, j.latitude, j.longitude, j.expected_minutes, j.technician_id,
              EXISTS (SELECT 1 FROM job_tasks t WHERE t.job_id = j.id) AS has_tasks,
              (j.scheduled_at IS NULL OR (j.scheduled_at AT TIME ZONE $3)::date = (NOW() AT TIME ZONE $3)::date) AS today
       FROM jobs j WHERE j.id = $1 AND j.organization_id = $2 AND j.is_deleted = FALSE`,
      [jobId, ctx.organizationId, tz],
    );
    const job = jobResult.rows[0] as (JobRow & { today: boolean }) | undefined;
    if (!job) throw new NotFoundException('Job not found');

    const waiting =
      WAITING_STATUSES.includes(job.status) &&
      (job.status !== 'new' || job.type === 'complaint') &&
      (job.status !== 'scheduled' || job.technician_id === null) &&
      (job.status !== 'needs_revisit' || job.type === 'complaint');
    if (!waiting) return { available: false, reason: 'job_closed' };
    if (job.latitude === null || job.longitude === null) return { available: false, reason: 'no_pin' };
    if (!job.has_tasks) return { available: false, reason: 'no_tasks' };
    if (!job.today) return { available: false, reason: 'not_today' };

    const response = await this.compute(job, tz, ctx);
    return response;
  }

  private async compute(
    job: JobRow,
    tz: string,
    ctx: RequestContext,
  ): Promise<SuggestionsResponse> {
    const now = new Date();
    // Every active technician with an open shift; hours and location come along for the checks.
    const rows = await this.db.query<CandidateRow>(
      `SELECT u.id, u.full_name, s.started_at AS shift_started_at,
              (wh.start_time IS NOT NULL
                AND (NOW() AT TIME ZONE $2)::time BETWEEN wh.start_time AND wh.end_time) AS inside_hours,
              (((NOW() AT TIME ZONE $2)::date + wh.end_time) AT TIME ZONE $2) AS shift_end,
              ll.latitude AS ll_latitude, ll.longitude AS ll_longitude, ll.recorded_at AS ll_recorded_at
       FROM users u
       JOIN technician_shifts s ON s.technician_id = u.id AND s.ended_at IS NULL
       LEFT JOIN technician_work_hours wh ON wh.technician_id = u.id AND wh.is_day_off = FALSE
         AND wh.weekday = EXTRACT(DOW FROM (NOW() AT TIME ZONE $2))::int
       LEFT JOIN technician_last_location ll ON ll.technician_id = u.id AND ll.shift_id = s.id
       WHERE u.organization_id = $1 AND u.role = 'technician' AND u.is_active = TRUE AND u.is_deleted = FALSE`,
      [ctx.organizationId, tz],
    );

    const fail = (reason: SuggestionUnavailableReason): SuggestionsResponse => ({ available: false, reason });
    const hoursToday = await this.db.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM technician_work_hours wh
       JOIN users u ON u.id = wh.technician_id
       WHERE u.organization_id = $1 AND u.role = 'technician' AND u.is_active = TRUE AND u.is_deleted = FALSE
         AND wh.is_day_off = FALSE AND wh.weekday = EXTRACT(DOW FROM (NOW() AT TIME ZONE $2))::int`,
      [ctx.organizationId, tz],
    );
    if (Number(hoursToday.rows[0].n) === 0) return this.remember(ctx, job.id, fail('no_hours_today'), []);

    const onShiftInsideHours = rows.rows.filter((r) => r.inside_hours === true && r.shift_end !== null);
    if (onShiftInsideHours.length === 0) return this.remember(ctx, job.id, fail('nobody_on_shift'), []);

    // The stored last location must belong to the OPEN shift; a newer live point supersedes it.
    const reporting = onShiftInsideHours
      .map((r) => {
        let position: LatLng | null =
          r.ll_latitude !== null && r.ll_longitude !== null ? { latitude: r.ll_latitude, longitude: r.ll_longitude } : null;
        let recordedAt = r.ll_recorded_at;
        const livePoint = this.live.latestFor(r.id);
        if (
          livePoint &&
          livePoint.organizationId === ctx.organizationId &&
          livePoint.recordedAt > r.shift_started_at &&
          (recordedAt === null || livePoint.recordedAt > recordedAt)
        ) {
          position = { latitude: livePoint.latitude, longitude: livePoint.longitude };
          recordedAt = livePoint.recordedAt;
        }
        return { row: r, position, recordedAt };
      })
      .filter((r) => r.position !== null && locationState(r.recordedAt, now) === 'current');
    if (reporting.length === 0) return this.remember(ctx, job.id, fail('nobody_reporting'), []);

    const stdMinutes = await this.config.getInt(ctx.organizationId, 'standard_job_duration_mins', 120);
    const ids = reporting.map((r) => r.row.id);
    const loads = await this.db.query<LoadRow>(
      `SELECT ja.technician_id, j.id AS job_id, j.status, j.latitude, j.longitude, j.expected_minutes, ja.queue_position
       FROM job_assignments ja
       JOIN jobs j ON j.id = ja.job_id
       WHERE ja.organization_id = $1 AND ja.technician_id = ANY($2) AND ja.is_active = TRUE
         AND j.is_deleted = FALSE AND j.status = ANY($3)
         AND ( j.status IN ('in_transit', 'in_process')
            OR (j.scheduled_at AT TIME ZONE $4)::date = (NOW() AT TIME ZONE $4)::date
            OR (j.scheduled_at IS NULL AND ja.queue_date = (NOW() AT TIME ZONE $4)::date) )
       ORDER BY ja.technician_id,
                (j.status IN ('in_transit', 'in_process')) DESC,
                ja.queue_position ASC NULLS LAST, ja.assigned_at ASC`,
      [ctx.organizationId, ids, BUSY_STATUSES, tz],
    );
    const jobIds = loads.rows.map((l) => l.job_id);
    const steps =
      jobIds.length > 0
        ? await this.db.query<StepRow>(
            `SELECT job_id, step, recorded_at FROM job_steps
             WHERE job_id = ANY($1) AND undone_at IS NULL AND step IN ('arrived', 'work_started')`,
            [jobIds],
          )
        : { rows: [] as StepRow[] };
    const arrived = new Set(steps.rows.filter((s) => s.step === 'arrived').map((s) => s.job_id));
    const workStarted = new Map(
      steps.rows.filter((s) => s.step === 'work_started').map((s) => [s.job_id, s.recorded_at.getTime()]),
    );

    const candidates: CandidateLoad[] = reporting.map(({ row, position }) => {
      const mine = loads.rows.filter((l) => l.technician_id === row.id);
      const toLoad = (l: LoadRow): JobLoad => ({
        pin: l.latitude !== null && l.longitude !== null ? { latitude: l.latitude, longitude: l.longitude } : null,
        expectedMinutes: l.expected_minutes ?? stdMinutes,
      });
      const currentRow = mine[0];
      return {
        technicianId: row.id,
        name: row.full_name,
        liveLocation: position as LatLng,
        shiftEndMs: (row.shift_end as Date).getTime(),
        current: currentRow
          ? {
              ...toLoad(currentRow),
              workStartedMs: workStarted.get(currentRow.job_id) ?? null,
              arrived: arrived.has(currentRow.job_id),
            }
          : null,
        queue: mine.slice(1).map(toLoad),
      };
    });

    const frees = candidates.map((c) => ({ ...freeState(c, now.getTime()), c }));
    const jobPin: LatLng = { latitude: job.latitude as number, longitude: job.longitude as number };
    const legs = await this.travel.matrix(
      frees.map((f) => ({ ...f.position, cacheable: f.position !== f.c.liveLocation })),
      jobPin,
    );
    const ranked = rankCandidates(
      frees.map((f, i) => ({ ...f, travel: legs[i] })),
      {
        bookedAtMs: job.scheduled_at ? job.scheduled_at.getTime() : null,
        expectedMinutes: job.expected_minutes ?? stdMinutes,
      },
      now.getTime(),
    );
    if (ranked.length === 0) return this.remember(ctx, job.id, fail('nobody_fits'), []);

    const top = ranked.slice(0, TOP);
    const response: SuggestionsResponse = {
      available: true,
      estimated: top.some((s) => s.estimated),
      computedAt: now.toISOString(),
      suggestions: top.map((s) => ({
        technicianId: s.technicianId,
        name: s.name,
        travelMinutes: s.travelMinutes,
        estimated: s.estimated,
        freeAt: new Date(s.freeAtMs).toISOString(),
        reachAt: new Date(s.reachAtMs).toISOString(),
        start: new Date(s.startMs).toISOString(),
        shiftLeftMinutes: s.shiftLeftMinutes,
        busy: s.busy,
        queueLength: s.queueLength,
        lateByMinutes: s.lateByMinutes,
        rank: s.rank,
      })),
    };
    return this.remember(ctx, job.id, response, ranked);
  }


  async approve(
    jobId: string,
    technicianId: string,
    ctx: RequestContext,
  ): Promise<{ ok: true; status: string; version: number; queuePosition: number }> {
    const tz = await this.timezone(ctx.organizationId);
    try {
      return await this.db.withTransaction(async (client) => {
        const jobRes = await client.query<{ id: string; status: string; type: string; technician_id: string | null; version: number }>(
          `SELECT id, status, type, technician_id, version FROM jobs
           WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE FOR UPDATE`,
          [jobId, ctx.organizationId],
        );
        const job = jobRes.rows[0];
        if (!job) throw new NotFoundException('Job not found');
        const waiting =
          WAITING_STATUSES.includes(job.status) &&
          (job.status !== 'new' || job.type === 'complaint') &&
          (job.status !== 'scheduled' || job.technician_id === null) &&
          (job.status !== 'needs_revisit' || job.type === 'complaint');
        if (!waiting) throw new ConflictException('This job was just assigned. Reload to see it.');

        const tech = await client.query<{ id: string }>(
          `SELECT id FROM users
           WHERE id = $1 AND organization_id = $2 AND role = 'technician' AND is_active = TRUE AND is_deleted = FALSE`,
          [technicianId, ctx.organizationId],
        );
        if (tech.rows.length === 0) throw new BadRequestException('Technician not found');

        const pos = await client.query<{ next: number }>(
          `SELECT COALESCE(MAX(queue_position), 0) + 1 AS next FROM job_assignments
           WHERE organization_id = $1 AND technician_id = $2 AND is_active = TRUE
             AND queue_date = (NOW() AT TIME ZONE $3)::date`,
          [ctx.organizationId, technicianId, tz],
        );
        const queuePosition = Number(pos.rows[0].next);

        await client.query(
          `UPDATE job_assignments SET is_active = FALSE, unassigned_at = NOW() WHERE job_id = $1 AND is_active = TRUE`,
          [jobId],
        );
        await client.query(
          `INSERT INTO job_assignments (job_id, technician_id, organization_id, is_active, assigned_at, created_by, queue_position, queue_date)
           VALUES ($1, $2, $3, TRUE, NOW(), $4, $5, (NOW() AT TIME ZONE $6)::date)`,
          [jobId, technicianId, ctx.organizationId, ctx.userId, queuePosition, tz],
        );

        let status = 'assigned';
        if (job.status === 'needs_revisit') {
          status = 'revisit_scheduled';
          const rev = await client.query<{ id: string }>(
            `SELECT id FROM revisits
             WHERE job_id = $1 AND organization_id = $2 AND is_deleted = FALSE AND scheduled_at IS NULL
             ORDER BY sequence_number DESC LIMIT 1 FOR UPDATE`,
            [jobId, ctx.organizationId],
          );
          if (rev.rows.length > 0) {
            await client.query(
              `UPDATE revisit_assignments SET is_active = FALSE, unassigned_at = NOW()
               WHERE organization_id = $1 AND revisit_id = $2 AND is_active = TRUE`,
              [ctx.organizationId, rev.rows[0].id],
            );
            await client.query(
              `INSERT INTO revisit_assignments (organization_id, revisit_id, technician_id, is_active, assigned_at, created_by, assigned_by)
               VALUES ($1, $2, $3, TRUE, NOW(), $4, $4)`,
              [ctx.organizationId, rev.rows[0].id, technicianId, ctx.userId],
            );
          }
          await client.query(
            `DELETE FROM notifications WHERE organization_id = $1 AND job_id = $2 AND event_type = 'revisit_pending_scheduling'`,
            [ctx.organizationId, jobId],
          );
        }

        const updated = await client.query<{ version: number }>(
          `UPDATE jobs SET status = $3, technician_id = $4, updated_at = NOW(), version = version + 1
           WHERE id = $1 AND organization_id = $2 RETURNING version`,
          [jobId, ctx.organizationId, status, technicianId],
        );

        const ranked = this.cachedRanked(ctx.organizationId, jobId);
        const shown = ranked ? ranked.slice(0, TOP) : null;
        const hit = shown?.find((r) => r.technicianId === technicianId);
        if (hit) {
          await this.jobs.insertTimelineByUser(client, jobId, ctx, 'assignment_suggested', null, {
            technicianId,
            rank: hit.rank,
            travelMinutes: hit.travelMinutes,
            estimated: hit.estimated,
          }, null);
        } else {
          await this.jobs.insertTimelineByUser(
            client, jobId, ctx, 'assignment_override',
            shown ? { suggested: shown.map((r) => ({ technicianId: r.technicianId, name: r.name, rank: r.rank })) } : null,
            { technicianId },
            null,
          );
        }

        await this.jobs.raiseTechnicianAlert(client, ctx.organizationId, 'job_assigned', technicianId, jobId, {
          jobId,
          queued: queuePosition > 1,
        });

        this.cache.delete(`${ctx.organizationId}:${jobId}`);
        return { ok: true as const, status, version: updated.rows[0].version, queuePosition };
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('This job was just assigned. Reload to see it.');
      }
      throw err;
    }
  }


  async technicianQueue(technicianId: string, ctx: RequestContext): Promise<QueueView> {
    const tz = await this.timezone(ctx.organizationId);
    const tech = await this.db.query<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM users
       WHERE id = $1 AND organization_id = $2 AND role = 'technician' AND is_deleted = FALSE`,
      [technicianId, ctx.organizationId],
    );
    if (tech.rows.length === 0) throw new NotFoundException('Technician not found');

    const shiftRes = await this.db.query<{ id: string; started_at: Date; shift_end: Date | null }>(
      `SELECT s.id, s.started_at,
              (((NOW() AT TIME ZONE $2)::date + wh.end_time) AT TIME ZONE $2) AS shift_end
       FROM technician_shifts s
       LEFT JOIN technician_work_hours wh ON wh.technician_id = s.technician_id AND wh.is_day_off = FALSE
         AND wh.weekday = EXTRACT(DOW FROM (NOW() AT TIME ZONE $2))::int
       WHERE s.technician_id = $1 AND s.ended_at IS NULL
       ORDER BY s.started_at DESC LIMIT 1`,
      [technicianId, tz],
    );
    const shift = shiftRes.rows[0];
    let shiftEndMs: number | null = shift?.shift_end ? shift.shift_end.getTime() : null;
    if (shiftEndMs === null) {
      const hours = await this.db.query<{ shift_end: Date }>(
        `SELECT (((NOW() AT TIME ZONE $2)::date + end_time) AT TIME ZONE $2) AS shift_end
         FROM technician_work_hours
         WHERE technician_id = $1 AND is_day_off = FALSE
           AND weekday = EXTRACT(DOW FROM (NOW() AT TIME ZONE $2))::int`,
        [technicianId, tz],
      );
      shiftEndMs = hours.rows[0]?.shift_end ? hours.rows[0].shift_end.getTime() : null;
    }

    const now = new Date();
    let position: LatLng | null = null;
    if (shift) {
      const ll = await this.db.query<{ latitude: number; longitude: number; recorded_at: Date }>(
        `SELECT latitude, longitude, recorded_at FROM technician_last_location
         WHERE technician_id = $1 AND shift_id = $2`,
        [technicianId, shift.id],
      );
      let recordedAt = ll.rows[0]?.recorded_at ?? null;
      if (ll.rows[0]) position = { latitude: ll.rows[0].latitude, longitude: ll.rows[0].longitude };
      const live = this.live.latestFor(technicianId);
      if (
        live &&
        live.organizationId === ctx.organizationId &&
        live.recordedAt > shift.started_at &&
        (recordedAt === null || live.recordedAt > recordedAt)
      ) {
        position = { latitude: live.latitude, longitude: live.longitude };
        recordedAt = live.recordedAt;
      }
      if (locationState(recordedAt, now) !== 'current') position = null;
    }

    const rows = await this.db.query<QueueRow>(
      `SELECT j.id AS job_id, j.customer_name, j.address, j.type, j.status, j.scheduled_at,
              j.latitude, j.longitude, j.expected_minutes,
              ja.queue_position, ja.queue_date::text AS queue_date,
              (j.status IN ('in_transit', 'in_process')) AS in_progress,
              ((j.scheduled_at AT TIME ZONE $3)::date = (NOW() AT TIME ZONE $3)::date) AS scheduled_today,
              (ja.queue_date = (NOW() AT TIME ZONE $3)::date) AS queued_today,
              (ja.queue_date < (NOW() AT TIME ZONE $3)::date) AS queued_earlier,
              ((j.scheduled_at AT TIME ZONE $3)::date < (NOW() AT TIME ZONE $3)::date) AS scheduled_earlier,
              EXISTS (SELECT 1 FROM revisits r WHERE r.job_id = j.id AND r.is_deleted = FALSE) AS has_revisit
       FROM job_assignments ja
       JOIN jobs j ON j.id = ja.job_id
       WHERE ja.organization_id = $1 AND ja.technician_id = $2 AND ja.is_active = TRUE
         AND j.is_deleted = FALSE AND j.status = ANY($4)
       ORDER BY (j.status IN ('in_transit', 'in_process')) DESC,
                ja.queue_position ASC NULLS LAST, ja.assigned_at ASC`,
      [ctx.organizationId, technicianId, tz, BUSY_STATUSES],
    );
    const isToday = (r: QueueRow) => r.in_progress || r.queued_today === true || r.scheduled_today === true;
    const today = rows.rows.filter(isToday);
    // Strictly past leftovers; a future-booked assignment belongs to neither list today.
    const earlier = rows.rows.filter(
      (r) => !isToday(r) && (r.queued_earlier === true || (r.queued_earlier === null && r.scheduled_earlier === true)),
    );

    const stdMinutes = await this.config.getInt(ctx.organizationId, 'standard_job_duration_mins', 120);
    const steps =
      today.length > 0
        ? await this.db.query<StepRow>(
            `SELECT job_id, step, recorded_at FROM job_steps
             WHERE job_id = ANY($1) AND undone_at IS NULL AND step IN ('arrived', 'work_started')`,
            [today.map((r) => r.job_id)],
          )
        : { rows: [] as StepRow[] };
    const arrived = new Set(steps.rows.filter((x) => x.step === 'arrived').map((x) => x.job_id));
    const started = new Map(steps.rows.filter((x) => x.step === 'work_started').map((x) => [x.job_id, x.recorded_at.getTime()]));

    let estimated = false;
    let cursorMs: number | null = position ? now.getTime() : null;
    let lastPin: LatLng | null = position;
    const toView = (r: QueueRow, index: number): QueueJobView => {
      const expected = r.expected_minutes ?? stdMinutes;
      const pin: LatLng | null = r.latitude !== null && r.longitude !== null ? { latitude: r.latitude, longitude: r.longitude } : null;
      let startMs: number | null = null;
      let finishMs: number | null = null;
      if (cursorMs !== null && index >= 0) {
        let travelMin = 0;
        if (pin && lastPin) {
          if (index === 0) {
            // Leg from the live location: estimate only, never cached (the location moves).
            travelMin = r.in_progress || arrived.has(r.job_id) ? 0 : estimateMinutes(lastPin, pin);
            if (travelMin > 0) estimated = true;
          } else {
            const leg = this.travel.cachedLeg(lastPin, pin);
            travelMin = leg.minutes;
            if (leg.estimated) estimated = true;
          }
        }
        startMs = cursorMs + travelMin * 60_000;
        const startedAt = started.get(r.job_id);
        const remaining = startedAt !== undefined ? Math.max(0, expected - (now.getTime() - startedAt) / 60_000) : expected;
        finishMs = startMs + remaining * 60_000;
        cursorMs = finishMs;
        if (pin) lastPin = pin;
      }
      const bookedMs = r.scheduled_at ? r.scheduled_at.getTime() : null;
      const finishForShift = finishMs ?? (bookedMs !== null ? bookedMs + expected * 60_000 : null);
      return {
        jobId: r.job_id,
        customerName: r.customer_name,
        address: r.address,
        type: r.type,
        status: r.status,
        isRevisit: r.has_revisit,
        bookedAt: r.scheduled_at ? r.scheduled_at.toISOString() : null,
        expectedMinutes: expected,
        estimatedStart: startMs !== null ? new Date(startMs).toISOString() : null,
        estimatedFinish: finishMs !== null ? new Date(finishMs).toISOString() : null,
        overrunsShift: shiftEndMs !== null && finishForShift !== null && finishForShift > shiftEndMs,
        queuePosition: r.queue_position,
        queueDate: r.queue_date,
      };
    };
    const todayViews = today.map((r, i) => toView(r, i));
    const earlierViews = earlier.map((r) => toView(r, -1));

    return {
      technician: { id: tech.rows[0].id, name: tech.rows[0].full_name },
      onShift: Boolean(shift),
      shiftEnd: shiftEndMs !== null ? new Date(shiftEndMs).toISOString() : null,
      estimated,
      current: todayViews[0] ?? null,
      queue: todayViews.slice(1),
      earlier: earlierViews,
    };
  }

  async reorderQueue(
    technicianId: string,
    jobId: string,
    direction: 'up' | 'down',
    ctx: RequestContext,
  ): Promise<{ ok: true }> {
    const tz = await this.timezone(ctx.organizationId);
    return this.db.withTransaction(async (client) => {
      const rows = await client.query<{ id: string; job_id: string; in_progress: boolean }>(
        `SELECT ja.id, ja.job_id, (j.status IN ('in_transit', 'in_process')) AS in_progress
         FROM job_assignments ja
         JOIN jobs j ON j.id = ja.job_id
         WHERE ja.organization_id = $1 AND ja.technician_id = $2 AND ja.is_active = TRUE
           AND j.is_deleted = FALSE AND j.status = ANY($3)
           AND ( j.status IN ('in_transit', 'in_process')
              OR ja.queue_date = (NOW() AT TIME ZONE $4)::date
              OR (j.scheduled_at AT TIME ZONE $4)::date = (NOW() AT TIME ZONE $4)::date )
         ORDER BY (j.status IN ('in_transit', 'in_process')) DESC,
                  ja.queue_position ASC NULLS LAST, ja.assigned_at ASC
         FOR UPDATE OF ja`,
        [ctx.organizationId, technicianId, BUSY_STATUSES, tz],
      );
      // Normalize positions 1..n in today's order so a swap is always well defined.
      for (let i = 0; i < rows.rows.length; i += 1) {
        await client.query(
          `UPDATE job_assignments SET queue_position = $2, queue_date = (NOW() AT TIME ZONE $3)::date WHERE id = $1`,
          [rows.rows[i].id, i + 1, tz],
        );
      }
      // The first row is the one being worked next; it and in-progress jobs cannot be reordered.
      const movable = rows.rows.map((r, i) => ({ ...r, position: i + 1 })).filter((r, i) => i > 0 && !r.in_progress);
      const idx = movable.findIndex((r) => r.job_id === jobId);
      const otherIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || otherIdx < 0 || otherIdx >= movable.length) {
        throw new ConflictException('The queue changed, reload.');
      }
      const a = movable[idx];
      const b = movable[otherIdx];
      await client.query(`UPDATE job_assignments SET queue_position = $2 WHERE id = $1`, [a.id, b.position]);
      await client.query(`UPDATE job_assignments SET queue_position = $2 WHERE id = $1`, [b.id, a.position]);
      await this.jobs.insertTimelineByUser(client, jobId, ctx, 'queue_reordered', { position: a.position }, { position: b.position }, null);
      return { ok: true as const };
    });
  }

  async queueMove(jobId: string, technicianId: string, ctx: RequestContext): Promise<{ ok: true; queuePosition: number }> {
    const tz = await this.timezone(ctx.organizationId);
    return this.db.withTransaction(async (client) => {
      const jobRes = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE FOR UPDATE`,
        [jobId, ctx.organizationId],
      );
      if (jobRes.rows.length === 0) throw new NotFoundException('Job not found');
      const status = jobRes.rows[0].status;
      if (status === 'in_transit' || status === 'in_process') {
        throw new ConflictException('This job is in progress.');
      }
      const current = await client.query<{ technician_id: string }>(
        `SELECT technician_id FROM job_assignments WHERE job_id = $1 AND is_active = TRUE LIMIT 1 FOR UPDATE`,
        [jobId],
      );
      if (current.rows.length === 0 || !BUSY_STATUSES.includes(status)) {
        throw new ConflictException('The queue changed, reload.');
      }
      const previousTechnicianId = current.rows[0].technician_id;
      const tech = await client.query<{ id: string }>(
        `SELECT id FROM users
         WHERE id = $1 AND organization_id = $2 AND role = 'technician' AND is_active = TRUE AND is_deleted = FALSE`,
        [technicianId, ctx.organizationId],
      );
      if (tech.rows.length === 0) throw new BadRequestException('Technician not found');

      const pos = await client.query<{ next: number }>(
        `SELECT COALESCE(MAX(queue_position), 0) + 1 AS next FROM job_assignments
         WHERE organization_id = $1 AND technician_id = $2 AND is_active = TRUE
           AND queue_date = (NOW() AT TIME ZONE $3)::date`,
        [ctx.organizationId, technicianId, tz],
      );
      const queuePosition = Number(pos.rows[0].next);
      await client.query(
        `UPDATE job_assignments SET is_active = FALSE, unassigned_at = NOW() WHERE job_id = $1 AND is_active = TRUE`,
        [jobId],
      );
      await client.query(
        `INSERT INTO job_assignments (job_id, technician_id, organization_id, is_active, assigned_at, created_by, queue_position, queue_date)
         VALUES ($1, $2, $3, TRUE, NOW(), $4, $5, (NOW() AT TIME ZONE $6)::date)`,
        [jobId, technicianId, ctx.organizationId, ctx.userId, queuePosition, tz],
      );
      await client.query(
        `UPDATE jobs SET technician_id = $3, updated_at = NOW(), version = version + 1 WHERE id = $1 AND organization_id = $2`,
        [jobId, ctx.organizationId, technicianId],
      );
      if (status === 'revisit_scheduled' && previousTechnicianId !== technicianId) {
        const rev = await client.query<{ id: string }>(
          `SELECT id FROM revisits WHERE job_id = $1 AND organization_id = $2 AND is_deleted = FALSE
           ORDER BY sequence_number DESC LIMIT 1 FOR UPDATE`,
          [jobId, ctx.organizationId],
        );
        if (rev.rows.length > 0) {
          await client.query(
            `UPDATE revisit_assignments SET is_active = FALSE, unassigned_at = NOW()
             WHERE organization_id = $1 AND revisit_id = $2 AND is_active = TRUE`,
            [ctx.organizationId, rev.rows[0].id],
          );
          await client.query(
            `INSERT INTO revisit_assignments (organization_id, revisit_id, technician_id, is_active, assigned_at, created_by, assigned_by)
             VALUES ($1, $2, $3, TRUE, NOW(), $4, $4)`,
            [ctx.organizationId, rev.rows[0].id, technicianId, ctx.userId],
          );
        }
      }
      await this.jobs.insertTimelineByUser(
        client, jobId, ctx, 'queue_moved',
        { technicianId: previousTechnicianId }, { technicianId }, null,
      );
      if (previousTechnicianId !== technicianId) {
        await this.jobs.raiseTechnicianAlert(client, ctx.organizationId, 'job_changed', previousTechnicianId, jobId, {
          jobId,
          reason: 'reassigned',
        });
        await this.jobs.raiseTechnicianAlert(client, ctx.organizationId, 'job_assigned', technicianId, jobId, {
          jobId,
          queued: true,
        });
      }
      return { ok: true as const, queuePosition };
    });
  }

  private remember(
    ctx: RequestContext,
    jobId: string,
    response: SuggestionsResponse,
    ranked: RankedSuggestion[],
  ): SuggestionsResponse {
    // Only answers that cost Google elements are worth holding for 60 s. A gating reason
    // (no hours, nobody on shift...) must clear the moment the office fixes the cause.
    const costly = response.available || response.reason === 'nobody_fits';
    if (!costly) {
      this.cache.delete(`${ctx.organizationId}:${jobId}`);
      return response;
    }
    this.cache.set(`${ctx.organizationId}:${jobId}`, { atMs: Date.now(), response, ranked });
    if (this.cache.size > 1_000) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return response;
  }
}
