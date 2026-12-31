import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { AppConfigService } from '../../shared/app-config.service';
import { DatabaseService } from '../../shared/database.service';
import { GoogleDriveService } from '../../shared/google-drive.service';
import { isValidPhotoLink, signedPhotoUrl } from '../../shared/photo-links';
import { JobsService } from '../jobs/jobs.service';
import { RequestContext } from '../security/request-context';
import { TenantConfigService } from '../settings/tenant-config.service';
import { LiveLocationService } from './live-location.service';
import {
  HISTORY_STATUSES,
  HistoryQueryDto,
  LocationPointDto,
  RecordStepDto,
  RegisterDeviceDto,
  SubmitLocationsDto,
  UndoStepDto,
  UploadPhotoDto,
} from './technician.dto';
import {
  allowedSteps,
  CannotCompleteCode,
  haversineMeters,
  isLate,
  locationState,
  pairTrips,
  StepName,
  toRevisitReason,
  UNDOABLE_STEPS,
} from './technician.logic';

const LOCATION_INTERVAL_SECONDS = 120;
// While on the way to a job the app sends its position this often, for the office's live map.
const LIVE_INTERVAL_SECONDS = 5;
const MAX_SHIFT_HOURS = 16;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DEFAULT_TIMEZONE = 'Asia/Karachi';

export type UploadedPhoto = { buffer: Buffer; mimetype: string; size: number };

type OwnedJob = {
  id: string;
  type: 'installation' | 'complaint';
  status: string;
  version: number;
  latitude: number | null;
  longitude: number | null;
  expected_minutes: number | null;
};

type StepRow = {
  id: string;
  step: StepName;
  recorded_at: Date;
  received_at: Date;
  status_before: string | null;
  status_after: string | null;
  snapshot: Record<string, unknown> | null;
};

@Injectable()
export class TechnicianService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: TenantConfigService,
    private readonly appConfig: AppConfigService,
    private readonly jobs: JobsService,
    private readonly drive: GoogleDriveService,
    private readonly live: LiveLocationService,
  ) {}

  // Open shift per technician, so a position every few seconds does not ask the database every time.
  private readonly openShifts = new Map<string, { startedAt: Date | null; until: number }>();

  // ---------------------------------------------------------------- config

  async getConfig(ctx: RequestContext) {
    await this.ensureDefaultReasons(ctx.organizationId);

    const [delay, cannot, arrivalDistance, undoWindow] = await Promise.all([
      this.db.query<{ id: string; label: string }>(
        `SELECT id, label FROM delay_reasons
         WHERE organization_id = $1 AND is_active = TRUE ORDER BY sort_order, label`,
        [ctx.organizationId],
      ),
      this.db.query<{ id: string; code: string; label: string }>(
        `SELECT id, code, label FROM cannot_complete_reasons
         WHERE organization_id = $1 AND is_active = TRUE ORDER BY sort_order, label`,
        [ctx.organizationId],
      ),
      this.config.getInt(ctx.organizationId, 'arrival_distance_m', 300),
      this.config.getInt(ctx.organizationId, 'step_undo_window_seconds', 120),
    ]);

    return {
      arrivalDistanceMeters: arrivalDistance,
      undoWindowSeconds: undoWindow,
      locationIntervalSeconds: LOCATION_INTERVAL_SECONDS,
      liveIntervalSeconds: LIVE_INTERVAL_SECONDS,
      delayReasons: delay.rows,
      cannotCompleteReasons: cannot.rows,
    };
  }

  // ----------------------------------------------------------------- shift

  async getShift(ctx: RequestContext) {
    await this.autoEndShifts(ctx.organizationId, ctx.userId);
    const timezone = await this.timezone(ctx.organizationId);

    const [open, last, today] = await Promise.all([
      this.db.query<{ id: string; started_at: Date }>(
        `SELECT id, started_at FROM technician_shifts
         WHERE technician_id = $1 AND ended_at IS NULL LIMIT 1`,
        [ctx.userId],
      ),
      this.db.query<{ ended_at: Date; ended_automatically: boolean }>(
        `SELECT ended_at, ended_automatically FROM technician_shifts
         WHERE technician_id = $1 AND ended_at IS NOT NULL
         ORDER BY started_at DESC LIMIT 1`,
        [ctx.userId],
      ),
      this.db.query<{ is_day_off: boolean; start_time: string | null; end_time: string | null }>(
        `SELECT is_day_off, start_time::text AS start_time, end_time::text AS end_time
         FROM technician_work_hours
         WHERE technician_id = $1
           AND weekday = EXTRACT(DOW FROM (NOW() AT TIME ZONE $2))::int`,
        [ctx.userId, timezone],
      ),
    ]);

    const shift = open.rows[0];
    const lastShift = last.rows[0];
    const hours = today.rows[0];

    return {
      onShift: Boolean(shift),
      shift: shift ? { id: shift.id, startedAt: shift.started_at } : null,
      lastShift: lastShift
        ? { endedAt: lastShift.ended_at, endedAutomatically: lastShift.ended_automatically }
        : null,
      today: hours
        ? { isDayOff: hours.is_day_off, startTime: hours.start_time, endTime: hours.end_time }
        : null,
    };
  }

  async startShift(ctx: RequestContext) {
    this.openShifts.delete(ctx.userId);
    await this.autoEndShifts(ctx.organizationId, ctx.userId);
    await this.db.query(
      `INSERT INTO technician_shifts (organization_id, technician_id)
       VALUES ($1, $2)
       ON CONFLICT (technician_id) WHERE ended_at IS NULL DO NOTHING`,
      [ctx.organizationId, ctx.userId],
    );
    return this.getShift(ctx);
  }

  async endShift(ctx: RequestContext) {
    this.live.forget(ctx.userId);
    this.openShifts.delete(ctx.userId);
    await this.db.query(
      `UPDATE technician_shifts SET ended_at = NOW()
       WHERE technician_id = $1 AND ended_at IS NULL`,
      [ctx.userId],
    );
    return this.getShift(ctx);
  }

  /**
   * Ends shifts the technician forgot to end (APP-05). A shift ends at the end of that day's
   * working hours, or after 16 hours when there is no schedule for the day. A technician who is
   * still on a job keeps being tracked until it is done (edge case: job runs past shift end).
   */
  async autoEndShifts(organizationId: string, technicianId: string | null): Promise<number> {
    const timezone = await this.timezone(organizationId);
    const result = await this.db.query(
      `
      WITH open_shifts AS (
        SELECT s.id, s.technician_id, s.started_at,
          (
            SELECT ((s.started_at AT TIME ZONE $2)::date + wh.end_time) AT TIME ZONE $2
            FROM technician_work_hours wh
            WHERE wh.technician_id = s.technician_id
              AND wh.weekday = EXTRACT(DOW FROM (s.started_at AT TIME ZONE $2))::int
              AND wh.is_day_off = FALSE
          ) AS planned_end
        FROM technician_shifts s
        WHERE s.organization_id = $1
          AND s.ended_at IS NULL
          AND ($3::uuid IS NULL OR s.technician_id = $3)
      ), targets AS (
        SELECT id, technician_id,
          CASE
            WHEN planned_end IS NOT NULL AND planned_end > started_at
              THEN LEAST(planned_end, started_at + make_interval(hours => $4))
            ELSE started_at + make_interval(hours => $4)
          END AS end_at
        FROM open_shifts
      )
      UPDATE technician_shifts s
      SET ended_at = t.end_at, ended_automatically = TRUE
      FROM targets t
      WHERE s.id = t.id
        AND t.end_at <= NOW()
        AND NOT EXISTS (
          SELECT 1 FROM jobs j
          WHERE j.organization_id = $1
            AND j.technician_id = t.technician_id
            AND j.is_deleted = FALSE
            AND j.status IN ('in_transit', 'in_process')
        )
      `,
      [organizationId, timezone, technicianId, MAX_SHIFT_HOURS],
    );
    return result.rowCount ?? 0;
  }

  // -------------------------------------------------------------- location

  async submitLocations(input: SubmitLocationsDto, ctx: RequestContext) {
    await this.autoEndShifts(ctx.organizationId, ctx.userId);

    const latitudes = input.points.map((p) => p.latitude);
    const longitudes = input.points.map((p) => p.longitude);
    const accuracies = input.points.map((p) => p.accuracyMeters ?? null);
    const recordedAts = input.points.map((p) => p.recordedAt);

    const inserted = await this.db.query<{
      shift_id: string;
      latitude: number;
      longitude: number;
      recorded_at: Date;
    }>(
      `
      WITH pts AS (
        SELECT * FROM unnest($3::float8[], $4::float8[], $5::real[], $6::timestamptz[])
          AS p(lat, lng, acc, rec)
        WHERE p.rec <= NOW() + INTERVAL '5 minutes'
      )
      INSERT INTO technician_locations
        (organization_id, technician_id, shift_id, latitude, longitude, accuracy_m, recorded_at)
      SELECT $1, $2, s.id, p.lat, p.lng, p.acc, p.rec
      FROM pts p
      INNER JOIN technician_shifts s
        ON s.technician_id = $2
       AND p.rec >= s.started_at - INTERVAL '1 minute'
       AND (s.ended_at IS NULL OR p.rec <= s.ended_at + INTERVAL '1 minute')
      ON CONFLICT (technician_id, recorded_at) DO NOTHING
      RETURNING shift_id, latitude, longitude, recorded_at
      `,
      [ctx.organizationId, ctx.userId, latitudes, longitudes, accuracies, recordedAts],
    );

    const newest = [...inserted.rows].sort(
      (a, b) => b.recorded_at.getTime() - a.recorded_at.getTime(),
    )[0];
    if (newest) {
      await this.db.query(
        `
        INSERT INTO technician_last_location
          (technician_id, organization_id, shift_id, latitude, longitude, recorded_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (technician_id) DO UPDATE
          SET shift_id = EXCLUDED.shift_id,
              latitude = EXCLUDED.latitude,
              longitude = EXCLUDED.longitude,
              recorded_at = EXCLUDED.recorded_at
          WHERE technician_last_location.recorded_at < EXCLUDED.recorded_at
        `,
        [ctx.userId, ctx.organizationId, newest.shift_id, newest.latitude, newest.longitude, newest.recorded_at],
      );
    }

    const open = await this.db.query(
      `SELECT 1 FROM technician_shifts WHERE technician_id = $1 AND ended_at IS NULL LIMIT 1`,
      [ctx.userId],
    );

    return {
      received: input.points.length,
      accepted: inserted.rowCount ?? 0,
      shiftOpen: (open.rowCount ?? 0) > 0,
    };
  }

  // A position sent every few seconds while on the way to a job: passed to the office's live map,
  // not stored (LOC-02 still holds: nothing is taken outside a shift).
  async recordLiveLocation(point: LocationPointDto, ctx: RequestContext) {
    const shiftStartedAt = await this.openShiftStart(ctx);
    const recordedAt = new Date(point.recordedAt);
    if (!shiftStartedAt || recordedAt < shiftStartedAt) {
      return { accepted: false, shiftOpen: shiftStartedAt !== null };
    }
    const accepted = this.live.record({
      organizationId: ctx.organizationId,
      technicianId: ctx.userId,
      latitude: point.latitude,
      longitude: point.longitude,
      recordedAt,
    });
    return { accepted, shiftOpen: true };
  }

  private async openShiftStart(ctx: RequestContext): Promise<Date | null> {
    const cached = this.openShifts.get(ctx.userId);
    if (cached && cached.until > Date.now()) return cached.startedAt;
    const result = await this.db.query<{ started_at: Date }>(
      `SELECT started_at FROM technician_shifts
       WHERE technician_id = $1 AND organization_id = $2 AND ended_at IS NULL LIMIT 1`,
      [ctx.userId, ctx.organizationId],
    );
    const startedAt = result.rows[0]?.started_at ?? null;
    this.openShifts.set(ctx.userId, { startedAt, until: Date.now() + 60_000 });
    return startedAt;
  }

  // ------------------------------------------------------------------ jobs

  async listMyJobs(ctx: RequestContext) {
    const timezone = await this.timezone(ctx.organizationId);
    const result = await this.db.query<JobListRow>(
      `
      SELECT
        j.id, j.type, j.status, j.scheduled_at, j.address, j.customer_name,
        j.expected_minutes, ja.assigned_at,
        (j.latitude IS NOT NULL AND j.longitude IS NOT NULL) AS has_pin,
        b.name AS brand_name,
        (j.scheduled_at IS NOT NULL
          AND (j.scheduled_at AT TIME ZONE $3)::date > (NOW() AT TIME ZONE $3)::date) AS is_upcoming,
        ls.step AS last_step,
        ws.recorded_at AS work_started_at
      FROM job_assignments ja
      INNER JOIN jobs j ON j.id = ja.job_id AND j.organization_id = ja.organization_id
      LEFT JOIN brands b ON b.id = j.brand_id
      LEFT JOIN LATERAL (
        SELECT st.step FROM job_steps st
        WHERE st.job_id = j.id AND st.technician_id = ja.technician_id AND st.undone_at IS NULL
        ORDER BY st.recorded_at DESC, st.received_at DESC LIMIT 1
      ) ls ON TRUE
      LEFT JOIN LATERAL (
        SELECT st.recorded_at FROM job_steps st
        WHERE st.job_id = j.id AND st.technician_id = ja.technician_id
          AND st.step = 'work_started' AND st.undone_at IS NULL
        ORDER BY st.recorded_at DESC LIMIT 1
      ) ws ON TRUE
      WHERE ja.organization_id = $1
        AND ja.technician_id = $2
        AND ja.is_active = TRUE
        AND j.is_deleted = FALSE
        AND j.status IN ('assigned', 'acknowledged', 'revisit_scheduled', 'in_transit', 'in_process')
      ORDER BY ja.queue_position ASC NULLS LAST, ja.assigned_at ASC
      `,
      [ctx.organizationId, ctx.userId, timezone],
    );

    // Only the current job offers step buttons; queued and upcoming jobs just wait.
    const toItem = (row: JobListRow, kind: 'current' | 'queued' | 'upcoming') => ({
      id: row.id,
      type: row.type,
      status: row.status,
      customerName: row.customer_name,
      address: row.address,
      brandName: row.brand_name,
      scheduledAt: row.scheduled_at,
      expectedMinutes: row.expected_minutes,
      hasPin: row.has_pin,
      workStartedAt: row.work_started_at,
      isQueued: kind === 'queued',
      nextSteps: kind === 'current' ? allowedSteps(row.status, row.last_step) : [],
    });

    const inProgress = result.rows.find((r) => ['in_transit', 'in_process'].includes(r.status));
    const waiting = result.rows.filter((r) => r !== inProgress);
    const current = inProgress ?? waiting.find((r) => !r.is_upcoming) ?? null;
    const rest = waiting.filter((r) => r !== current);

    return {
      current: current ? toItem(current, 'current') : null,
      queue: rest.filter((r) => !r.is_upcoming).map((r) => toItem(r, 'queued')),
      upcoming: rest.filter((r) => r.is_upcoming).map((r) => toItem(r, 'upcoming')),
    };
  }

  // Every past job of mine, like the web's Job history: newest first, a page at a time.
  async listHistory(query: HistoryQueryDto, ctx: RequestContext) {
    const search = query.q?.trim();
    const result = await this.db.query(
      `
      SELECT j.id, j.type, j.status, j.customer_name, j.address,
             COALESCE(j.completed_at, j.updated_at) AS finished_at,
             b.name AS brand_name, p.amount, pm.name AS payment_method_name
      FROM jobs j
      LEFT JOIN brands b ON b.id = j.brand_id
      LEFT JOIN payments p ON p.job_id = j.id AND p.organization_id = j.organization_id AND p.is_deleted = FALSE
      LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
      WHERE j.organization_id = $1
        AND (j.technician_id = $2 OR j.completed_by = $2)
        AND j.is_deleted = FALSE
        AND j.status::text = ANY($3::text[])
        AND ($4::text IS NULL OR j.customer_name ILIKE '%' || $4 || '%' OR b.name ILIKE '%' || $4 || '%')
      ORDER BY finished_at DESC, j.id
      LIMIT $5 OFFSET $6
      `,
      [
        ctx.organizationId,
        ctx.userId,
        query.status ? [query.status] : [...HISTORY_STATUSES],
        search || null,
        query.limit ?? 20,
        query.offset ?? 0,
      ],
    );

    return result.rows.map((r: Record<string, unknown>) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      customerName: r.customer_name,
      address: r.address,
      brandName: r.brand_name,
      completedAt: r.finished_at,
      amount: r.amount == null ? null : Number(r.amount),
      paymentMethodName: r.payment_method_name,
    }));
  }

  async getMyJob(jobId: string, ctx: RequestContext) {
    const jobResult = await this.db.query<Record<string, unknown>>(
      `
      SELECT j.id, j.type, j.status, j.version, j.customer_name, j.phone, j.address,
             j.latitude, j.longitude, j.expected_minutes, j.scheduled_at,
             j.issue_description, j.installation_notes,
             b.name AS brand_name, d.name AS dealer_name
      FROM jobs j
      LEFT JOIN brands b ON b.id = j.brand_id
      LEFT JOIN dealers d ON d.id = j.dealer_id
      WHERE j.id = $1 AND j.organization_id = $2 AND j.is_deleted = FALSE
        AND (
          EXISTS (SELECT 1 FROM job_assignments ja
                  WHERE ja.job_id = j.id AND ja.technician_id = $3 AND ja.is_active = TRUE)
          OR j.completed_by = $3
          OR j.technician_id = $3
        )
      LIMIT 1
      `,
      [jobId, ctx.organizationId, ctx.userId],
    );
    const job = jobResult.rows[0];
    if (!job) {
      throw new NotFoundException('Job not found');
    }

    const [units, tasks, steps, photos, undoWindow, timeline, payment] = await Promise.all([
      this.db.query(
        `SELECT label, model, unit_type, tonnage FROM job_units
         WHERE job_id = $1 AND is_deleted = FALSE ORDER BY created_at`,
        [jobId],
      ),
      this.db.query(
        `SELECT name, standard_minutes FROM job_tasks WHERE job_id = $1 ORDER BY created_at`,
        [jobId],
      ),
      this.db.query<StepRow & { far_from_pin: boolean | null; distance_from_pin_m: number | null }>(
        `SELECT id, step, recorded_at, received_at, status_before, status_after, snapshot,
                far_from_pin, distance_from_pin_m
         FROM job_steps
         WHERE job_id = $1 AND technician_id = $2 AND undone_at IS NULL
         ORDER BY recorded_at, received_at`,
        [jobId, ctx.userId],
      ),
      this.db.query(
        `SELECT id, created_at FROM job_photos WHERE job_id = $1 AND technician_id = $2 ORDER BY created_at`,
        [jobId, ctx.userId],
      ),
      this.config.getInt(ctx.organizationId, 'step_undo_window_seconds', 120),
      // The same events and payment the web job page shows in its Timeline and Payment tabs.
      this.db.query(
        `SELECT jt.event_type, u.full_name AS actor_name, jt.previous_value->>'status' AS from_status,
                jt.new_value->>'status' AS to_status, jt.reason, jt.occurred_at
         FROM job_timeline jt
         LEFT JOIN users u ON u.id = jt.actor_user_id
         WHERE jt.job_id = $1 AND jt.organization_id = $2
         ORDER BY jt.occurred_at ASC
         LIMIT 200`,
        [jobId, ctx.organizationId],
      ),
      this.db.query(
        `SELECT p.amount, p.status, pm.name AS method_name, rb.full_name AS recorded_by_name,
                p.created_at AS recorded_at, ib.name AS installed_brand_name, p.installation_charge,
                COALESCE(
                  (SELECT jsonb_agg(jsonb_build_object(
                     'name', jpi.name, 'unitPrice', jpi.unit_price, 'quantity', jpi.quantity, 'total', jpi.total
                   ) ORDER BY jpi.created_at)
                   FROM job_payment_items jpi WHERE jpi.payment_id = p.id),
                  '[]'::jsonb
                ) AS items
         FROM payments p
         LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
         LEFT JOIN users rb ON rb.id = p.recorded_by
         LEFT JOIN brands ib ON ib.id = p.installed_brand_id
         WHERE p.job_id = $1 AND p.organization_id = $2 AND p.is_deleted = FALSE
         LIMIT 1`,
        [jobId, ctx.organizationId],
      ),
    ]);

    const lastStep = steps.rows[steps.rows.length - 1] ?? null;
    const paid = payment.rows[0] as Record<string, unknown> | undefined;
    const undoableUntil =
      lastStep && UNDOABLE_STEPS.includes(lastStep.step)
        ? new Date(lastStep.received_at.getTime() + undoWindow * 1000)
        : null;

    return {
      id: job.id,
      type: job.type,
      status: job.status,
      customerName: job.customer_name,
      phone: job.phone,
      address: job.address,
      latitude: job.latitude,
      longitude: job.longitude,
      brandName: job.brand_name,
      dealerName: job.dealer_name,
      officeNotes: job.type === 'installation' ? job.installation_notes : job.issue_description,
      scheduledAt: job.scheduled_at,
      expectedMinutes: job.expected_minutes,
      units: units.rows,
      tasks: tasks.rows.map((t: Record<string, unknown>) => ({
        name: t.name,
        standardMinutes: t.standard_minutes,
      })),
      steps: steps.rows.map((s) => ({
        step: s.step,
        recordedAt: s.recorded_at,
        farFromPin: s.far_from_pin,
        distanceFromPinMeters: s.distance_from_pin_m,
      })),
      nextSteps: allowedSteps(String(job.status), lastStep?.step ?? null),
      undoableUntil,
      photoCount: photos.rowCount ?? 0,
      timeline: timeline.rows.map((e: Record<string, unknown>) => ({
        eventType: e.event_type,
        actorName: e.actor_name,
        fromStatus: e.from_status,
        toStatus: e.to_status,
        reason: e.reason,
        occurredAt: e.occurred_at,
      })),
      payment: paid
        ? {
            amount: Number(paid.amount),
            status: paid.status,
            methodName: paid.method_name,
            recordedByName: paid.recorded_by_name,
            recordedAt: paid.recorded_at,
            installedBrandName: paid.installed_brand_name,
            installationCharge: paid.installation_charge == null ? null : Number(paid.installation_charge),
            items: (paid.items as Array<Record<string, unknown>>).map((i) => ({
              name: i.name,
              unitPrice: Number(i.unitPrice),
              quantity: Number(i.quantity),
              total: Number(i.total),
            })),
          }
        : null,
    };
  }

  // ----------------------------------------------------------------- steps

  async recordStep(jobId: string, input: RecordStepDto, ctx: RequestContext) {
    const duplicate = await this.db.query(
      `SELECT id FROM job_steps WHERE organization_id = $1 AND client_action_id = $2 LIMIT 1`,
      [ctx.organizationId, input.clientActionId],
    );
    if ((duplicate.rowCount ?? 0) > 0) {
      return { ok: true, duplicate: true, ...(await this.stateOf(jobId, ctx)) };
    }

    const job = await this.loadOwnedJob(jobId, ctx);
    const last = await this.lastEffectiveStep(jobId, ctx);
    const allowed = allowedSteps(job.status, last?.step ?? null);
    if (!allowed.includes(input.step)) {
      throw new ConflictException(`Step "${input.step}" is not available for this job right now`);
    }

    const recordedAt = this.clampToNow(input.recordedAt);
    const hasPoint = input.latitude !== undefined && input.longitude !== undefined;
    const statusBefore = job.status;
    let snapshot: Record<string, unknown> | null = null;
    let distance: number | null = null;
    let farFromPin: boolean | null = null;
    let delayReasonId: string | null = null;
    let reasonId: string | null = null;

    switch (input.step) {
      case 'on_the_way': {
        const busy = await this.db.query(
          `SELECT 1 FROM jobs j
           WHERE j.organization_id = $1 AND j.technician_id = $2 AND j.id <> $3
             AND j.is_deleted = FALSE AND j.status IN ('in_transit', 'in_process')
           LIMIT 1`,
          [ctx.organizationId, ctx.userId, jobId],
        );
        if ((busy.rowCount ?? 0) > 0) {
          throw new ConflictException('You are already on another job. Finish it first.');
        }
        let version = job.version;
        if (job.status === 'assigned') {
          await this.jobs.acknowledgeJob(jobId, ctx);
          version = await this.currentVersion(jobId, ctx);
        }
        await this.jobs.updateStatus(jobId, { targetStatus: 'in_transit', expectedVersion: version }, ctx);
        break;
      }

      case 'arrived': {
        if (hasPoint && job.latitude !== null && job.longitude !== null) {
          distance = haversineMeters(
            { latitude: input.latitude as number, longitude: input.longitude as number },
            { latitude: job.latitude, longitude: job.longitude },
          );
          const limit = await this.config.getInt(ctx.organizationId, 'arrival_distance_m', 300);
          farFromPin = distance > limit;
        }
        snapshot = await this.markArrival(jobId, recordedAt, ctx);
        break;
      }

      case 'work_started': {
        await this.jobs.updateStatus(jobId, { targetStatus: 'in_process', expectedVersion: job.version }, ctx);
        break;
      }

      case 'completed': {
        delayReasonId = await this.requireDelayReasonIfLate(jobId, job, recordedAt, input, ctx);
        await this.jobs.updateStatus(
          jobId,
          {
            targetStatus: job.type === 'installation' ? 'completed' : 'resolved',
            expectedVersion: job.version,
            paymentAmount: input.paymentAmount,
            paymentMethodId: input.paymentMethodId,
            paymentStatus: input.paymentStatus,
            serviceItems: input.serviceItems,
            installedBrandId: input.installedBrandId,
            installationCharge: input.installationCharge,
          },
          ctx,
        );
        break;
      }

      case 'cannot_complete': {
        const reason = await this.requireCannotCompleteReason(input, ctx);
        reasonId = reason.id;
        if (job.type === 'complaint') {
          await this.jobs.updateStatus(
            jobId,
            {
              targetStatus: 'needs_revisit',
              expectedVersion: job.version,
              revisitReason: toRevisitReason(reason.code),
              customRevisitReason: reason.code === 'other' ? input.note?.trim() : undefined,
            },
            ctx,
          );
        } else {
          await this.returnInstallationToOffice(job, reason.label, input.note, ctx);
        }
        break;
      }
    }

    const state = await this.stateOf(jobId, ctx);

    await this.db.query(
      `
      INSERT INTO job_steps (
        organization_id, job_id, technician_id, client_action_id, step, recorded_at,
        latitude, longitude, accuracy_m, distance_from_pin_m, far_from_pin,
        delay_reason_id, cannot_complete_reason_id, note,
        status_before, status_after, snapshot
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb)
      ON CONFLICT (organization_id, client_action_id) DO NOTHING
      `,
      [
        ctx.organizationId,
        jobId,
        ctx.userId,
        input.clientActionId,
        input.step,
        recordedAt,
        hasPoint ? input.latitude : null,
        hasPoint ? input.longitude : null,
        input.accuracyMeters ?? null,
        distance,
        farFromPin,
        delayReasonId,
        reasonId,
        input.note?.trim() || null,
        statusBefore,
        state.status,
        snapshot ? JSON.stringify(snapshot) : null,
      ],
    );

    if (input.step === 'completed' || input.step === 'cannot_complete') {
      await this.notifyIfTechnicianFree(jobId, ctx);
    }

    return {
      ok: true,
      duplicate: false,
      farFromPin,
      ...state,
      nextSteps: allowedSteps(state.status, input.step),
    };
  }

  // The office hears once when a technician ends a visit with nothing left for today.
  private async notifyIfTechnicianFree(finishedJobId: string, ctx: RequestContext): Promise<void> {
    const tz = await this.timezone(ctx.organizationId);
    const remaining = await this.db.query(
      `SELECT 1
       FROM job_assignments ja
       JOIN jobs j ON j.id = ja.job_id
       WHERE ja.organization_id = $1 AND ja.technician_id = $2 AND ja.is_active = TRUE
         AND j.is_deleted = FALSE
         AND j.status IN ('assigned', 'acknowledged', 'revisit_scheduled', 'in_transit', 'in_process')
         AND ( j.status IN ('in_transit', 'in_process')
            OR ja.queue_date = (NOW() AT TIME ZONE $3)::date
            OR (j.scheduled_at AT TIME ZONE $3)::date = (NOW() AT TIME ZONE $3)::date )
       LIMIT 1`,
      [ctx.organizationId, ctx.userId, tz],
    );
    if ((remaining.rowCount ?? 0) > 0) return;

    const me = await this.db.query<{ full_name: string }>(
      `SELECT full_name FROM users WHERE id = $1 AND organization_id = $2`,
      [ctx.userId, ctx.organizationId],
    );
    await this.db.query(
      `INSERT INTO notifications (organization_id, event_type, job_id, recipient_user_id, payload)
       SELECT $1, 'technician_free', $2, u.id, $3::jsonb
       FROM users u
       WHERE u.organization_id = $1 AND u.is_active = TRUE AND u.is_deleted = FALSE
         AND u.role IN ('owner', 'office_staff')
       ON CONFLICT DO NOTHING`,
      [
        ctx.organizationId,
        finishedJobId,
        JSON.stringify({ technicianId: ctx.userId, technicianName: me.rows[0]?.full_name ?? '' }),
      ],
    );
  }

  async undoStep(jobId: string, input: UndoStepDto, ctx: RequestContext) {
    const done = await this.db.query(
      `SELECT id FROM job_steps WHERE organization_id = $1 AND client_action_id = $2 LIMIT 1`,
      [ctx.organizationId, `undo:${input.clientActionId}`],
    );
    if ((done.rowCount ?? 0) > 0) {
      return { ok: true, duplicate: true, ...(await this.stateOf(jobId, ctx)) };
    }

    const job = await this.loadOwnedJob(jobId, ctx);
    const last = await this.lastEffectiveStep(jobId, ctx);
    if (!last || !UNDOABLE_STEPS.includes(last.step)) {
      throw new ConflictException('There is no step that can be undone');
    }

    const windowSeconds = await this.config.getInt(ctx.organizationId, 'step_undo_window_seconds', 120);
    if (Date.now() - last.received_at.getTime() > windowSeconds * 1000) {
      throw new ConflictException('The undo time has passed. Ask the office to correct it.');
    }

    await this.db.withTransaction(async (client) => {
      if (last.step === 'arrived') {
        const before = last.snapshot ?? {};
        // No cast on visit_outcome: its enum is named differently on Neon (arrival_outcome) than in the migrations.
        await client.query(
          `UPDATE jobs
           SET actual_arrival = $3, visit_outcome = $4, late_by_minutes = $5,
               updated_at = NOW(), version = version + 1
           WHERE id = $1 AND organization_id = $2`,
          [
            jobId,
            ctx.organizationId,
            before.actual_arrival ?? null,
            before.visit_outcome ?? null,
            before.late_by_minutes ?? null,
          ],
        );
      } else if (last.status_before && job.status === last.status_after) {
        await client.query(
          `UPDATE jobs SET status = $3::job_status, updated_at = NOW(), version = version + 1
           WHERE id = $1 AND organization_id = $2`,
          [jobId, ctx.organizationId, last.status_before],
        );
      }

      await client.query(`UPDATE job_steps SET undone_at = NOW() WHERE id = $1`, [last.id]);

      // Remember this undo so a resend after bad signal does nothing twice.
      await client.query(
        `INSERT INTO job_steps (organization_id, job_id, technician_id, client_action_id, step, recorded_at, undone_at)
         VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`,
        [ctx.organizationId, jobId, ctx.userId, `undo:${input.clientActionId}`, last.step],
      );
    });

    const state = await this.stateOf(jobId, ctx);
    const newLast = await this.lastEffectiveStep(jobId, ctx);
    return { ok: true, duplicate: false, ...state, nextSteps: allowedSteps(state.status, newLast?.step ?? null) };
  }

  // ---------------------------------------------------------------- photos

  async uploadPhoto(jobId: string, file: UploadedPhoto | undefined, input: UploadPhotoDto, ctx: RequestContext) {
    if (!file) {
      throw new BadRequestException('Photo file is required');
    }
    if (!PHOTO_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Photo must be a JPEG, PNG or WebP image');
    }
    if (file.size > MAX_PHOTO_BYTES) {
      throw new BadRequestException('Photo is too large');
    }

    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM job_photos WHERE organization_id = $1 AND client_photo_id = $2 LIMIT 1`,
      [ctx.organizationId, input.clientPhotoId],
    );
    if (existing.rows[0]) {
      return { ok: true, id: existing.rows[0].id, duplicate: true };
    }

    await this.assertCanAttachPhoto(jobId, ctx);

    const extension = file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
    let storageKey: string;
    if (this.drive.enabled) {
      const job = await this.photoFolderName(jobId, ctx.organizationId);
      const fileId = await this.drive.uploadJobPhoto(
        { id: jobId, folderName: job.folderName },
        `${job.datePrefix} ${randomUUID().slice(0, 8)}.${extension}`,
        file,
      );
      storageKey = `gdrive:${fileId}`;
    } else {
      storageKey = path.posix.join(ctx.organizationId, jobId, `${randomUUID()}.${extension}`);
      const target = path.join(this.appConfig.photoStorageDir, ...storageKey.split('/'));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.buffer);
    }

    const inserted = await this.db.query<{ id: string }>(
      `INSERT INTO job_photos
         (organization_id, job_id, technician_id, client_photo_id, storage_key, content_type, size_bytes, taken_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        ctx.organizationId,
        jobId,
        ctx.userId,
        input.clientPhotoId,
        storageKey,
        file.mimetype,
        file.size,
        input.takenAt ?? null,
      ],
    );

    return { ok: true, id: inserted.rows[0].id, duplicate: false };
  }

  // The same list for a technician, limited to jobs they are or were on (the web portal shows it).
  async listMyJobPhotos(jobId: string, ctx: RequestContext) {
    await this.assertCanAttachPhoto(jobId, ctx);
    return this.listJobPhotos(jobId, ctx);
  }

  // Photos of a job for the office. Drive photos get lasting signed links; photos kept on the
  // server's disk (local development without Google Drive) come back without links.
  async listJobPhotos(jobId: string, ctx: RequestContext) {
    const job = await this.db.query(
      `SELECT 1 FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE`,
      [jobId, ctx.organizationId],
    );
    if ((job.rowCount ?? 0) === 0) {
      throw new NotFoundException('Job not found');
    }

    const rows = await this.db.query<{
      id: string;
      storage_key: string;
      content_type: string;
      taken_at: Date | null;
      created_at: Date;
      technician_name: string;
    }>(
      `SELECT p.id, p.storage_key, p.content_type, p.taken_at, p.created_at, u.full_name AS technician_name
       FROM job_photos p
       JOIN users u ON u.id = p.technician_id
       WHERE p.job_id = $1 AND p.organization_id = $2
       ORDER BY COALESCE(p.taken_at, p.created_at), p.created_at`,
      [jobId, ctx.organizationId],
    );

    return rows.rows.map((row) => {
      const url = row.storage_key.startsWith('gdrive:')
        ? signedPhotoUrl(this.appConfig.apiPublicUrl, this.appConfig.jwtUserSecret, row.id)
        : null;
      return {
        id: row.id,
        technicianName: row.technician_name,
        takenAt: row.taken_at,
        uploadedAt: row.created_at,
        thumbnailUrl: url,
        url,
      };
    });
  }

  // ------------------------------------------------------------------ live map (office)

  // Every technician on shift, with their latest position of this shift and current job (POR-07).
  async listLiveLocations(ctx: RequestContext) {
    const result = await this.db.query<{
      technician_id: string;
      full_name: string;
      shift_started_at: Date;
      latitude: number | null;
      longitude: number | null;
      recorded_at: Date | null;
      job_id: string | null;
      job_type: string | null;
      job_status: string | null;
      customer_name: string | null;
      address: string | null;
    }>(
      `
      SELECT u.id AS technician_id, u.full_name, s.started_at AS shift_started_at,
             ll.latitude, ll.longitude, ll.recorded_at,
             cj.id AS job_id, cj.type AS job_type, cj.status::text AS job_status, cj.customer_name, cj.address
      FROM technician_shifts s
      INNER JOIN users u ON u.id = s.technician_id
      LEFT JOIN technician_last_location ll ON ll.technician_id = s.technician_id AND ll.shift_id = s.id
      LEFT JOIN LATERAL (
        SELECT j.id, j.type, j.status, j.customer_name, j.address
        FROM job_assignments ja
        INNER JOIN jobs j ON j.id = ja.job_id AND j.organization_id = ja.organization_id
        WHERE ja.technician_id = s.technician_id AND ja.organization_id = s.organization_id
          AND ja.is_active = TRUE AND j.is_deleted = FALSE
          AND j.status IN ('assigned', 'acknowledged', 'revisit_scheduled', 'in_transit', 'in_process')
        ORDER BY (j.status IN ('in_transit', 'in_process')) DESC, ja.queue_position ASC NULLS LAST, ja.assigned_at ASC
        LIMIT 1
      ) cj ON TRUE
      WHERE s.organization_id = $1 AND s.ended_at IS NULL
        AND u.organization_id = $1 AND u.is_deleted = FALSE AND u.is_active = TRUE
      ORDER BY u.full_name
      `,
      [ctx.organizationId],
    );

    const now = new Date();
    return {
      generatedAt: now,
      technicians: result.rows.map((row) => {
        // A live position from this shift, newer than the stored one, wins.
        const live = this.live.latestFor(row.technician_id);
        const useLive =
          live !== undefined &&
          live.recordedAt >= row.shift_started_at &&
          (!row.recorded_at || live.recordedAt > row.recorded_at);
        const location = useLive
          ? {
              latitude: live.latitude,
              longitude: live.longitude,
              recordedAt: live.recordedAt,
            }
          : row.latitude !== null && row.longitude !== null && row.recorded_at
            ? {
                latitude: row.latitude,
                longitude: row.longitude,
                recordedAt: row.recorded_at,
              }
            : null;
        return {
          technicianId: row.technician_id,
          name: row.full_name,
          shiftStartedAt: row.shift_started_at,
          location,
          state: locationState(location?.recordedAt ?? null, now),
          currentJob: row.job_id
            ? {
                id: row.job_id,
                type: row.job_type,
                status: row.job_status,
                customerName: row.customer_name,
                address: row.address,
              }
            : null,
        };
      }),
    };
  }

  // The technician's path on a job, from On the way to Arrived, with times (POR-08).
  async getJobRoute(jobId: string, ctx: RequestContext) {
    const job = await this.db.query<{
      latitude: number | null;
      longitude: number | null;
    }>(
      `SELECT latitude, longitude FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE`,
      [jobId, ctx.organizationId],
    );
    if ((job.rowCount ?? 0) === 0) {
      throw new NotFoundException("Job not found");
    }
    const pin = job.rows[0];

    const steps = await this.db.query<{
      technician_id: string;
      technician_name: string;
      step: "on_the_way" | "arrived";
      recorded_at: Date;
      latitude: number | null;
      longitude: number | null;
    }>(
      `SELECT st.technician_id, u.full_name AS technician_name, st.step, st.recorded_at, st.latitude, st.longitude
       FROM job_steps st
       JOIN users u ON u.id = st.technician_id
       WHERE st.job_id = $1 AND st.organization_id = $2 AND st.undone_at IS NULL
         AND st.step IN ('on_the_way', 'arrived')`,
      [jobId, ctx.organizationId],
    );

    const pairs = pairTrips(
      steps.rows.map((row) => ({
        ...row,
        technicianId: row.technician_id,
        recordedAt: row.recorded_at,
      })),
    );

    const point = (row: {
      latitude: number | null;
      longitude: number | null;
      recorded_at: Date;
    }) =>
      row.latitude !== null && row.longitude !== null
        ? [
            {
              latitude: row.latitude,
              longitude: row.longitude,
              recordedAt: row.recorded_at,
            },
          ]
        : [];

    const trips = [];
    for (const { start, arrived } of pairs) {
      const tracked = await this.db.query<{
        latitude: number;
        longitude: number;
        recorded_at: Date;
      }>(
        `SELECT latitude, longitude, recorded_at FROM technician_locations
         WHERE organization_id = $1 AND technician_id = $2
           AND recorded_at > $3 AND recorded_at < COALESCE($4::timestamptz, NOW())
         ORDER BY recorded_at`,
        [
          ctx.organizationId,
          start.technician_id,
          start.recorded_at,
          arrived?.recorded_at ?? null,
        ],
      );
      trips.push({
        technicianName: start.technician_name,
        startedAt: start.recorded_at,
        arrivedAt: arrived?.recorded_at ?? null,
        points: [
          ...point(start),
          ...tracked.rows.flatMap(point),
          ...(arrived ? point(arrived) : []),
        ],
      });
    }

    return {
      pin:
        pin.latitude !== null && pin.longitude !== null
          ? { latitude: pin.latitude, longitude: pin.longitude }
          : null,
      trips,
    };
  }

  // The image behind a signed link from listJobPhotos, for photos kept in Google Drive.
  async photoFile(photoId: string, sig: string): Promise<{ buffer: Buffer; contentType: string }> {
    if (!isValidPhotoLink(this.appConfig.jwtUserSecret, photoId, sig)) {
      throw new ForbiddenException('This photo link is not valid.');
    }
    const result = await this.db.query<{ storage_key: string; content_type: string }>(
      `SELECT storage_key, content_type FROM job_photos WHERE id = $1`,
      [photoId],
    );
    const row = result.rows[0];
    if (!row || !row.storage_key.startsWith('gdrive:')) {
      throw new NotFoundException('Photo not found');
    }
    const buffer = await this.drive.download(row.storage_key.slice('gdrive:'.length));
    return { buffer, contentType: row.content_type };
  }

  // ---------------------------------------------------- device and updates

  async registerDevice(input: RegisterDeviceDto, ctx: RequestContext) {
    await this.db.query(
      `INSERT INTO technician_devices
         (technician_id, organization_id, device_id, device_label, fcm_token, app_version)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (technician_id) DO UPDATE
         SET device_id = EXCLUDED.device_id, device_label = EXCLUDED.device_label,
             fcm_token = EXCLUDED.fcm_token, app_version = EXCLUDED.app_version, updated_at = NOW()`,
      [
        ctx.userId,
        ctx.organizationId,
        input.deviceId,
        input.deviceLabel ?? null,
        input.fcmToken,
        input.appVersion ?? null,
      ],
    );
    return { ok: true };
  }

  async appVersion(versionCode: number) {
    const result = await this.db.query<{
      version_code: number;
      version_name: string;
      min_supported_code: number;
      apk_url: string;
      notes: string | null;
    }>(
      `SELECT version_code, version_name, min_supported_code, apk_url, notes
       FROM app_releases WHERE platform = 'android'
       ORDER BY version_code DESC LIMIT 1`,
    );
    const latest = result.rows[0];
    if (!latest) {
      return { latest: null, updateAvailable: false, updateRequired: false };
    }
    return {
      latest: {
        versionCode: latest.version_code,
        versionName: latest.version_name,
        apkUrl: latest.apk_url,
        notes: latest.notes,
      },
      updateAvailable: latest.version_code > versionCode,
      updateRequired: versionCode < latest.min_supported_code,
    };
  }

  // ----------------------------------------------------------- maintenance

  /** For the same external scheduler that calls the other internal scans. */
  async runMaintenance(ctx: RequestContext) {
    const endedShifts = await this.autoEndShifts(ctx.organizationId, null);
    const retentionDays = await this.config.getInt(ctx.organizationId, 'location_retention_days', 90);
    const purged = await this.db.query(
      `DELETE FROM technician_locations
       WHERE organization_id = $1 AND recorded_at < NOW() - make_interval(days => $2)`,
      [ctx.organizationId, retentionDays],
    );
    return { endedShifts, purgedLocations: purged.rowCount ?? 0 };
  }

  // --------------------------------------------------------------- helpers

  private async timezone(organizationId: string): Promise<string> {
    try {
      return await this.config.get(organizationId, 'timezone');
    } catch {
      return DEFAULT_TIMEZONE;
    }
  }

  private async ensureDefaultReasons(organizationId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO delay_reasons (organization_id, label, sort_order)
       SELECT $1, d.label, d.sort_order
       FROM (VALUES
         ('Customer was not ready', 1), ('Extra work was needed', 2),
         ('Parts or tools were missing', 3), ('Power or site problem', 4), ('Other', 5)
       ) AS d(label, sort_order)
       WHERE NOT EXISTS (SELECT 1 FROM delay_reasons WHERE organization_id = $1)`,
      [organizationId],
    );
    await this.db.query(
      `INSERT INTO cannot_complete_reasons (organization_id, code, label, sort_order)
       SELECT $1, c.code, c.label, c.sort_order
       FROM (VALUES
         ('parts_awaited', 'Parts awaited', 1), ('customer_unavailable', 'Customer unavailable', 2),
         ('revisit_needed', 'Revisit needed', 3), ('other', 'Other', 4)
       ) AS c(code, label, sort_order)
       WHERE NOT EXISTS (SELECT 1 FROM cannot_complete_reasons WHERE organization_id = $1)`,
      [organizationId],
    );
  }

  private clampToNow(iso: string): Date {
    const parsed = new Date(iso);
    const now = new Date();
    return parsed.getTime() > now.getTime() ? now : parsed;
  }

  private async loadOwnedJob(jobId: string, ctx: RequestContext): Promise<OwnedJob> {
    const result = await this.db.query<OwnedJob>(
      `
      SELECT j.id, j.type, j.status, j.version, j.latitude, j.longitude, j.expected_minutes
      FROM jobs j
      INNER JOIN job_assignments ja
        ON ja.job_id = j.id AND ja.organization_id = j.organization_id
       AND ja.technician_id = $3 AND ja.is_active = TRUE
      WHERE j.id = $1 AND j.organization_id = $2 AND j.is_deleted = FALSE
      LIMIT 1
      `,
      [jobId, ctx.organizationId, ctx.userId],
    );
    if (!result.rows[0]) {
      throw new NotFoundException('Job not found');
    }
    return result.rows[0];
  }

  private async lastEffectiveStep(jobId: string, ctx: RequestContext): Promise<StepRow | null> {
    const result = await this.db.query<StepRow>(
      `SELECT id, step, recorded_at, received_at, status_before, status_after, snapshot
       FROM job_steps
       WHERE job_id = $1 AND technician_id = $2 AND undone_at IS NULL
       ORDER BY recorded_at DESC, received_at DESC LIMIT 1`,
      [jobId, ctx.userId],
    );
    return result.rows[0] ?? null;
  }

  private async currentVersion(jobId: string, ctx: RequestContext): Promise<number> {
    const result = await this.db.query<{ version: number }>(
      `SELECT version FROM jobs WHERE id = $1 AND organization_id = $2`,
      [jobId, ctx.organizationId],
    );
    return result.rows[0].version;
  }

  private async stateOf(jobId: string, ctx: RequestContext): Promise<{ status: string; version: number }> {
    const result = await this.db.query<{ status: string; version: number }>(
      `SELECT status, version FROM jobs WHERE id = $1 AND organization_id = $2`,
      [jobId, ctx.organizationId],
    );
    if (!result.rows[0]) {
      throw new NotFoundException('Job not found');
    }
    return result.rows[0];
  }

  /**
   * Arrived feeds the existing On-Time Arrival data, so the portal and the app never disagree
   * (KPI-05). Returns the previous values so an undo can put them back.
   */
  private async markArrival(jobId: string, arrivedAt: Date, ctx: RequestContext) {
    const grace = await this.config.getInt(ctx.organizationId, 'punctuality_grace_period_mins', 15);

    const before = await this.db.query<{
      actual_arrival: Date | null;
      visit_outcome: string | null;
      late_by_minutes: number | null;
    }>(
      `SELECT actual_arrival, visit_outcome, late_by_minutes FROM jobs WHERE id = $1 AND organization_id = $2`,
      [jobId, ctx.organizationId],
    );

    await this.db.query(
      `
      WITH sched AS (
        SELECT COALESCE(
          (SELECT r.scheduled_at FROM revisits r
           WHERE r.organization_id = $1 AND r.job_id = $2 AND r.is_deleted = FALSE
             AND r.scheduled_at IS NOT NULL
           ORDER BY r.sequence_number DESC LIMIT 1),
          j.scheduled_at
        ) AS at
        FROM jobs j WHERE j.id = $2 AND j.organization_id = $1
      )
      UPDATE jobs j
      SET actual_arrival = $3::timestamptz,
          -- No cast: the j.visit_outcome branch gives the literals the column's own enum type,
          -- which Neon names arrival_outcome and the migrations name visit_outcome_type.
          visit_outcome = CASE
            WHEN sched.at IS NULL THEN j.visit_outcome
            WHEN $3::timestamptz <= sched.at + make_interval(mins => $4) THEN 'on_time'
            ELSE 'late'
          END,
          late_by_minutes = CASE
            WHEN sched.at IS NULL THEN j.late_by_minutes
            WHEN $3::timestamptz <= sched.at + make_interval(mins => $4) THEN NULL
            ELSE GREATEST(0, ROUND(EXTRACT(EPOCH FROM ($3::timestamptz - sched.at)) / 60.0)::int)
          END,
          updated_at = NOW(),
          version = j.version + 1
      FROM sched
      WHERE j.id = $2 AND j.organization_id = $1
      `,
      [ctx.organizationId, jobId, arrivedAt, grace],
    );

    return (before.rows[0] ?? {}) as Record<string, unknown>;
  }

  private async requireDelayReasonIfLate(
    jobId: string,
    job: OwnedJob,
    completedAt: Date,
    input: RecordStepDto,
    ctx: RequestContext,
  ): Promise<string | null> {
    const started = await this.db.query<{ recorded_at: Date }>(
      `SELECT recorded_at FROM job_steps
       WHERE job_id = $1 AND technician_id = $2 AND step = 'work_started' AND undone_at IS NULL
       ORDER BY recorded_at DESC LIMIT 1`,
      [jobId, ctx.userId],
    );
    const workStartedAt = started.rows[0]?.recorded_at;
    const late = workStartedAt ? isLate(workStartedAt, completedAt, job.expected_minutes) : false;

    if (!late && !input.delayReasonId) {
      return null;
    }
    if (!input.delayReasonId) {
      throw new BadRequestException('Pick a delay reason before completing this job');
    }

    const reason = await this.db.query(
      `SELECT 1 FROM delay_reasons WHERE id = $1 AND organization_id = $2 AND is_active = TRUE`,
      [input.delayReasonId, ctx.organizationId],
    );
    if ((reason.rowCount ?? 0) === 0) {
      throw new BadRequestException('Delay reason not found');
    }
    return input.delayReasonId;
  }

  private async requireCannotCompleteReason(input: RecordStepDto, ctx: RequestContext) {
    if (!input.reasonId) {
      throw new BadRequestException('Pick a reason');
    }
    const result = await this.db.query<{ id: string; code: CannotCompleteCode; label: string }>(
      `SELECT id, code, label FROM cannot_complete_reasons
       WHERE id = $1 AND organization_id = $2 AND is_active = TRUE`,
      [input.reasonId, ctx.organizationId],
    );
    const reason = result.rows[0];
    if (!reason) {
      throw new BadRequestException('Reason not found');
    }
    if (reason.code === 'other' && !input.note?.trim()) {
      throw new BadRequestException('Add a note explaining the problem');
    }
    return reason;
  }

  /**
   * Installations have no revisit path in CoolDesk today, so "cannot complete" hands the job
   * back to the office as Scheduled with no technician, and tells owner and office staff.
   */
  private async returnInstallationToOffice(
    job: OwnedJob,
    reasonLabel: string,
    note: string | undefined,
    ctx: RequestContext,
  ): Promise<void> {
    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE job_assignments SET is_active = FALSE, unassigned_at = NOW()
         WHERE job_id = $1 AND is_active = TRUE`,
        [job.id],
      );

      const updated = await client.query(
        `UPDATE jobs
         SET status = 'scheduled', technician_id = NULL, updated_at = NOW(), version = version + 1
         WHERE id = $1 AND organization_id = $2 AND version = $3 AND is_deleted = FALSE`,
        [job.id, ctx.organizationId, job.version],
      );
      if ((updated.rowCount ?? 0) === 0) {
        throw new ConflictException('Job was changed by the office. Refresh and try again.');
      }

      const reasonText = note?.trim() ? `${reasonLabel}: ${note.trim()}` : reasonLabel;
      await client.query(
        `INSERT INTO job_timeline
           (organization_id, job_id, event_type, actor_user_id, previous_value, new_value, reason, occurred_at)
         VALUES ($1, $2, 'status_transition', $3, $4::jsonb, $5::jsonb, $6, NOW())`,
        [
          ctx.organizationId,
          job.id,
          ctx.userId,
          JSON.stringify({ status: job.status }),
          JSON.stringify({ status: 'scheduled' }),
          reasonText,
        ],
      );

      await client.query(
        `INSERT INTO notifications (organization_id, event_type, job_id, recipient_user_id, payload)
         SELECT $1, 'job_returned_to_office', $2, u.id, $3::jsonb
         FROM users u
         WHERE u.organization_id = $1 AND u.is_active = TRUE AND u.is_deleted = FALSE
           AND u.role IN ('owner', 'office_staff')
         ON CONFLICT DO NOTHING`,
        [ctx.organizationId, job.id, JSON.stringify({ jobId: job.id, reason: reasonText })],
      );
    });
  }

  // Drive folder per job, e.g. "2026-12-22 Usman Ali (complaint)", dated in the organisation's timezone.
  private async photoFolderName(jobId: string, organizationId: string) {
    const timezone = await this.timezone(organizationId);
    const result = await this.db.query<{ customer_name: string; type: string; scheduled: string; today: string }>(
      `SELECT customer_name, type::text AS type,
              to_char(COALESCE(scheduled_at, created_at) AT TIME ZONE $3, 'YYYY-MM-DD') AS scheduled,
              to_char(NOW() AT TIME ZONE $3, 'YYYY-MM-DD') AS today
       FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE`,
      [jobId, organizationId, timezone],
    );
    const job = result.rows[0];
    const customer = job.customer_name.replace(/[\\/]/g, '-').trim().slice(0, 80);
    return { folderName: `${job.scheduled} ${customer} (${job.type})`, datePrefix: job.today };
  }

  private async assertCanAttachPhoto(jobId: string, ctx: RequestContext): Promise<void> {
    const result = await this.db.query(
      `SELECT 1 FROM jobs j
       WHERE j.id = $1 AND j.organization_id = $2 AND j.is_deleted = FALSE
         AND (
           EXISTS (SELECT 1 FROM job_assignments ja
                   WHERE ja.job_id = j.id AND ja.technician_id = $3 AND ja.is_active = TRUE)
           OR EXISTS (SELECT 1 FROM job_steps st
                      WHERE st.job_id = j.id AND st.technician_id = $3)
         )
       LIMIT 1`,
      [jobId, ctx.organizationId, ctx.userId],
    );
    if ((result.rowCount ?? 0) === 0) {
      throw new NotFoundException('Job not found');
    }
  }
}

type JobListRow = {
  id: string;
  type: 'installation' | 'complaint';
  status: string;
  scheduled_at: Date | null;
  address: string;
  customer_name: string;
  expected_minutes: number | null;
  assigned_at: Date;
  has_pin: boolean;
  brand_name: string | null;
  is_upcoming: boolean;
  last_step: StepName | null;
  work_started_at: Date | null;
};
