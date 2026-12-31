# Routing Parts 3–5: Suggestions, Queues, Audit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For a job to be done today, office staff click "Suggest" and get the top 3 technicians (travel time, free-at, shift fit), approve with one click, and manage each technician's queue — every decision logged.

**Architecture:** One new pure-maths module (`suggestion.logic.ts`) does all ranking; a `TravelTimeService` in shared/ wraps Google Route Matrix with a straight-line fallback, a 24 h pin-to-pin cache and the existing monthly cap; a `SuggestionsService` + controller read candidates and write approvals/queues inside transactions, reusing `JobsService.raiseTechnicianAlert`. Migration 026 adds `queue_position`/`queue_date` to `job_assignments`.

**Tech Stack:** NestJS flat AppModule, pg, class-validator; Next.js + react-query + MapLibre-free UI (no map needed here); vitest/jest.

**Spec:** docs/superpowers/specs/2026-12-31-technician-routing-design.md (Parts 3, 4, 5; read "Travel time service", "Decided by the user"). Requirements IDs: ASN-01..10, POR-05, POR-06, QR-07.

## Global Constraints

- Flat AppModule; new providers only, no Nest modules. class-validator DTOs (global whitelist+forbidNonWhitelisted). No `any`.
- Queries scoped by `organization_id` (+ `is_deleted` on jobs). Never cast to `visit_outcome_type` (Neon has `arrival_outcome`).
- New migration `backend/sql/026_queues.sql` only; never edit old files. Migration runs on Neon ONLY after the user approves.
- Backend tests `jest --runInBand` against the throwaway local DB (port 55432). Frontend: `useState<T>` typed, notistack, lib/api clients only, no barrel files, tests need `afterEach(cleanup)`; backend specs import from `@jest/globals`.
- Free to run: Google elements only on an explicit "Suggest" click; internal legs and queue views never spend Google elements. Cap 9,500/month via the existing `GoogleUsageService.reserve('route_matrix', n)`.
- No commits during tasks (user commits on request). BASE for review = HEAD at start (8203d82).
- One backend instance (Render free): in-memory caches are fine.
- Timezone: `system_config.timezone` with default `'Asia/Karachi'` (copy the pattern at technician.service.ts:1158).

## Review Focus

1. A technician whose only location row belongs to a PREVIOUS shift must not count as reporting — candidates join last location on the OPEN shift id (live-map precedent, TS:945). Test in Task 4.
2. Approving twice (double-click or two staff) must not create two active assignments — the unique partial index throws 23505; the second call must return the friendly 409, not a 500. Test in Task 5.
3. A job whose pin was removed between Suggest and Approve: approve must still work (assignment never requires a pin); only Suggest refuses. Test in Task 5.
4. Cap exhausted mid-month: `matrix()` must return estimates with `estimated: true`, never throw, and the panel must show "estimated". Test in Task 2 + Task 7.
5. Queue reorder on a stale queue (job finished meanwhile): reorder must only touch rows that are still active and today's; a moved-away job id is ignored with a 409 "The queue changed, reload." Test in Task 6.

---

### Task 1: Migration 026 + queue order in the app list

**Files:**
- Create: `backend/sql/026_queues.sql`
- Modify: `backend/src/modules/technician/technician.service.ts` (listMyJobs ~:331)
- Test: `backend/src/modules/technician/technician.db.integration.spec.ts` (append)

**Interfaces:**
- Produces: `job_assignments.queue_position INT NULL`, `job_assignments.queue_date DATE NULL`; app list ordered by `queue_position NULLS LAST, assigned_at`.
- Produces: `UNIQUE INDEX idx_task_types_org_lower_name ON task_types (organization_id, LOWER(name))` (closes the duplicate-name race deferred from Part 2).

- [ ] **Step 1: Write the migration**

```sql
ALTER TABLE job_assignments
  ADD COLUMN IF NOT EXISTS queue_position INT,
  ADD COLUMN IF NOT EXISTS queue_date DATE;
-- Existing active assignments: positions in assignment order, queued on the day they were assigned,
-- so they start under "From an earlier day" (spec Part 4).
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY technician_id ORDER BY assigned_at ASC) AS rn, assigned_at
  FROM job_assignments WHERE is_active = TRUE
)
UPDATE job_assignments ja SET
  queue_position = r.rn,
  queue_date = (r.assigned_at AT TIME ZONE 'Asia/Karachi')::date
FROM ranked r WHERE ja.id = r.id AND ja.queue_position IS NULL;
CREATE INDEX IF NOT EXISTS idx_job_assignments_queue
  ON job_assignments (technician_id, queue_date, queue_position) WHERE is_active = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_types_org_lower_name
  ON task_types (organization_id, LOWER(name));
```

- [ ] **Step 2: Apply to the local DB** — `DATABASE_URL=postgresql://postgres@127.0.0.1:55432/cooldesk_test node dist/migrate.js` (build first). Expected: `apply 026_queues.sql`.
- [ ] **Step 3: Failing integration test** — "the app lists today's queue in the office's order": seed a technician with 3 assigned jobs where queue_position order (3,1,2 by assigned_at) differs from assigned_at order; `GET technician/my-jobs` returns queue in position order. Run; expected FAIL (comes back in assigned_at order).
- [ ] **Step 4: Change `listMyJobs`** ORDER BY to `ja.queue_position ASC NULLS LAST, ja.assigned_at ASC`; current stays `inProgress ?? first non-upcoming` (now by position). No app change.
- [ ] **Step 5: Run the technician integration suite** — expected PASS, nothing else broken.
- [ ] **Step 6: Map 23505 on task-type create/update** in `job-plan.service.ts` to the existing 409 message `A task called "<name>" already exists.` (catch, check `code === '23505'`). Integration test: two concurrent-style inserts → second gets 409. RED→GREEN.

### Task 2: TravelTimeService (Google Route Matrix + estimate)

**Files:**
- Create: `backend/src/shared/travel-time.service.ts`
- Test: `backend/src/shared/travel-time.service.spec.ts`
- Modify: `backend/src/modules/app.module.ts` (register provider)

**Interfaces:**
- Produces:
```ts
export type LatLng = { latitude: number; longitude: number };
export type TravelLeg = { minutes: number; estimated: boolean };
// origins[i].cacheable: true for pin-to-pin legs (24h in-memory cache), false for live-location legs.
async matrix(origins: Array<LatLng & { cacheable: boolean }>, destination: LatLng): Promise<TravelLeg[]>
// Pure, exported for the maths module and tests:
export function estimateMinutes(a: LatLng, b: LatLng): number  // haversine × 1.4 ÷ 25 km/h, ceil, min 0
```
- Consumes: `GoogleUsageService.reserve('route_matrix', n)`, `AppConfigService.googleMapsApiKey`, `haversineMeters` from technician.logic.ts.

- [ ] **Step 1: Failing unit tests** (stub `fetch` as geocoding.service.spec.ts does; import from `@jest/globals`):
  - `estimateMinutes` — 5 km apart → ceil(5×1.4/25×60)=17 min.
  - no key → all legs estimated, fetch never called.
  - with key: POST to `https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix`, headers `X-Goog-Api-Key` and `X-Goog-FieldMask: originIndex,destinationIndex,duration,status,condition`; body `{origins:[{waypoint:{location:{latLng}}}...], destinations:[one], travelMode:'DRIVE', routingPreference:'TRAFFIC_UNAWARE'}`; response array `{originIndex,duration:'360s',condition:'ROUTE_EXISTS'}` → leg {minutes:6, estimated:false}; `ROUTE_NOT_FOUND` element → estimated.
  - cap refused (`reserve` false) → estimates, fetch not called.
  - fetch throws / non-200 / timeout → estimates (never throws).
  - cacheable origin asked twice → second call: fetch called with the uncached origins only (cache key = coords rounded to 5 dp both ends; TTL 24 h; cap the Map at 5,000 entries, evict oldest).
  - key never appears in a thrown/logged string.
- [ ] **Step 2: Run, watch FAIL** (`npx jest src/shared/travel-time.service.spec.ts --runInBand`).
- [ ] **Step 3: Implement** with `AbortSignal.timeout(5_000)`; reserve only for legs not served by cache; on any failure estimate every unresolved leg.
- [ ] **Step 4: Run — PASS**; register in AppModule.

### Task 3: Suggestion maths (pure)

**Files:**
- Create: `backend/src/modules/jobs/suggestion.logic.ts`
- Test: `backend/src/modules/jobs/suggestion.logic.spec.ts`

**Interfaces:**
- Produces (consumed by Task 4/6):
```ts
export type JobLoad = { pin: LatLng | null; expectedMinutes: number };  // expected already defaulted by caller
export type CandidateLoad = {
  technicianId: string; name: string;
  liveLocation: LatLng;
  shiftEndMs: number;                       // today's scheduled end (work-hours end today, org tz)
  current: (JobLoad & { workStartedMs: number | null; arrived: boolean }) | null;
  queue: JobLoad[];                         // today's queued jobs in position order
};
// Internal legs use estimateMinutes (free). Returns where they'll be when free + minutes until free.
export function freeState(c: CandidateLoad, nowMs: number): { position: LatLng; freeAtMs: number; queueLength: number; busy: boolean }
export type RankedSuggestion = {
  technicianId: string; name: string; travelMinutes: number; estimated: boolean;
  freeAtMs: number; reachAtMs: number; startMs: number;   // start = max(reach, bookedAt)
  shiftLeftMinutes: number; busy: boolean; queueLength: number;
  lateByMinutes: number | null;                            // booked jobs only, reach > booked
  rank: number;                                            // 1-based; same-minute reach ties share a rank
};
export function rankCandidates(frees: Array<ReturnType<typeof freeState> & { c: CandidateLoad; travel: TravelLeg }>, job: { bookedAtMs: number | null; expectedMinutes: number }, nowMs: number): RankedSuggestion[]
```
- Rules (spec ASN-03..07, verbatim): freeAt = now + remaining current (expected − minutes since workStarted, floor 0; full expected before start) + (travel live→current pin if !arrived and both ends pinned) + Σ queued expected + estimate between consecutive pinned stops (a leg with a missing pin = 0). Position when free = pin of the LAST job in the list, else live location. Fits: start + job expected ≤ shiftEnd, else dropped. Rank by reachAt minute, on-time before late (late get `lateByMinutes`), top 3 kept by the caller.

- [ ] **Step 1: Failing tests** covering: idle candidate (freeAt=now, position=live); mid-job with workStarted 30 min ago on a 120-min job → 90 left; not-arrived adds live→pin estimate; 2 queued jobs chain travel; last job unpinned → live position; shift-fit drop; booked-at start = max(reach, booked); late marker; tie within the same minute shares rank 1 and the third is rank 3.
- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: run — PASS** (`npx jest src/modules/jobs/suggestion.logic.spec.ts --runInBand`).

### Task 4: GET suggestions endpoint

**Files:**
- Create: `backend/src/modules/jobs/suggestions.service.ts`, `backend/src/modules/jobs/suggestions.controller.ts`, `backend/src/modules/jobs/suggestions.dto.ts`
- Modify: `backend/src/modules/app.module.ts`
- Test: `backend/src/modules/technician/technician.db.integration.spec.ts` (append "routing part 3")

**Interfaces:**
- Produces `GET office/jobs/:id/suggestions` (`@UseGuards(TenantGuard, RolesGuard) @Roles('owner','office_staff')`):
```ts
type SuggestionsResponse =
  | { available: false; reason: 'no_pin' | 'no_tasks' | 'not_today' | 'job_closed'
      | 'no_hours_today' | 'nobody_on_shift' | 'nobody_reporting' | 'nobody_fits'; }
  | { available: true; estimated: boolean; computedAt: string; suggestions: RankedSuggestion-shaped camelCase[] };
```
  (freeAt/reachAt/start serialized as ISO strings; `shiftLeftMinutes` int.)
- Consumes: TravelTimeService.matrix (origins = each candidate's free position, cacheable when it is a job pin; destination = job pin — the ONLY Google spend), suggestion.logic, LiveLocationService.latestFor, GoogleUsage via TravelTime only.
- 60 s in-memory cache per (orgId, jobId); the cached object also feeds Task 5's rank/override logging.

Candidate SQL (one query + per-candidate load): active `users role='technician' is_active`, open shift, `technician_work_hours` row today (org tz) with `is_day_off = FALSE` and `start_time <= now::time <= end_time`, last location current (≤10 min; stored row joined on the open shift id, superseded by a newer `LiveLocationService` point as TS:945 does). Busy set per candidate: active assignments with status IN ('assigned','acknowledged','revisit_scheduled','in_transit','in_process') AND (in_transit/in_process OR scheduled_at today in org tz OR (scheduled_at IS NULL AND queue_date = today)); expected minutes default `getInt(org,'standard_job_duration_mins',120)`; arrived/workStarted from `job_steps` (`arrived`/`work_started`, `undone_at IS NULL`). Job gating: pin + at least one `job_tasks` row + (no `scheduled_at` or today) + status in ('pending_schedule','new' complaint,'scheduled' unassigned,'needs_revisit').

- [ ] **Step 1: Failing integration tests**: seed org, 2 technicians with hours 00:00–23:59 today, open shifts, fresh `technician_last_location` rows; a pinned job with one task. Cases: (a) idle wins over one with a queued job; response has travelMinutes (estimated, no key locally), freeAt ordering, rank 1/2; (b) remove locations → `reason:'nobody_reporting'`; (c) end shifts → `'nobody_on_shift'`; (d) delete hours → `'no_hours_today'`; (e) unpinned job → `'no_pin'`; (f) job booked tomorrow → `'not_today'`; (g) technician whose location row is on a CLOSED shift does not count (Review Focus 1); (h) second GET within 60 s returns the same `computedAt`.
- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: run suite — PASS.**

### Task 5: Approve endpoint + waiting-list upgrades

**Files:**
- Modify: `backend/src/modules/jobs/suggestions.service.ts`, `suggestions.controller.ts`, `suggestions.dto.ts`
- Modify: `backend/src/modules/jobs/jobs.service.ts` (make `raiseTechnicianAlert` public; extend `listPendingScheduleJobs`)
- Modify: `backend/src/modules/technician/push.logic.ts` (queued text)
- Modify: `frontend/src/app/(protected)/admin/system-config/page.tsx` (key `standard_job_duration_minutes` → `standard_job_duration_mins`; the backend has always read `_mins`, so the UI field was a no-op — gap D)
- Test: integration spec (append)

**Interfaces:**
- Produces `POST office/jobs/:id/approve-suggestion`, DTO `{ technicianId: UUID }` → `{ ok: true; queued: boolean; queuePosition: number }`.
- In one transaction (`SELECT ... FOR UPDATE` on the job):
  - Normal job: deactivate old assignment; insert assignment with `queue_position = COALESCE(max(position of today's active queue),0)+1`, `queue_date = today`; `UPDATE jobs SET status='assigned', technician_id, version=version+1` (booked time untouched, never written; NO clash check — spec ASN-08). `queued` = technician already had a current job (any active in_transit/in_process or today-queued job).
  - `needs_revisit` complaint: also `UPDATE revisits SET updated_at=NOW()` on the max-sequence revisit (scheduled_at stays NULL — no booked time), deactivate+insert `revisit_assignments`, set status `'revisit_scheduled'`, delete `revisit_pending_scheduling` notifications, AND move the active `job_assignments` row to the new technician with queue fields (fixes the revisit-invisible-in-app gap; spec Part 3 "Approving a revisit").
  - Timeline (QR-07): if the technician is in the 60 s cached suggestions → event `'assignment_suggested'`, `new_value: { technicianId, rank, travelMinutes, estimated }`; else `'assignment_override'`, `previous_value: { suggested: [top-3 ids+ranks] } | null`, `new_value: { technicianId }`. Insert directly (own INSERT, columns as sql/001:160).
  - Push: `raiseTechnicianAlert(client, org, 'job_assigned', tech, jobId, { queued })`; `buildPushText` case: `job_assigned` with `payload.queued === true` → body "Added to your queue" (title stays "New job"? No — title "Added to your queue", body the customer line, matching existing style).
  - 23505 from the unique active-assignment index → 409 `'This job was just assigned. Reload to see it.'` (Review Focus 2).
- Produces: `listPendingScheduleJobs` rows gain `latitude, longitude, expected_minutes, has_tasks (EXISTS job_tasks), is_revisit`; the WHERE gains `OR (j.type='complaint' AND j.status='needs_revisit')`, revisit rows labelled by `is_revisit = TRUE`.

- [ ] **Step 1: Failing integration tests**: (a) approve idle technician → status assigned, queue_position 1, queue_date today, timeline `assignment_suggested` rank 1, notification `job_assigned`; (b) approve busy one → `queued: true`, position = end; (c) approve a technician NOT suggested → timeline `assignment_override` with suggested list; (d) needs_revisit job → status `revisit_scheduled`, active `job_assignments` AND `revisit_assignments` on the new technician, revisit `scheduled_at` NULL; (e) approve after pin removed still succeeds (Review Focus 3); (f) second approve of the same job → 409 (Review Focus 2); (g) pending-schedule list now contains the needs_revisit row with `is_revisit` and the pin/tasks fields.
- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: full backend suite `--runInBand` — PASS.**

### Task 6: Queue endpoints

**Files:**
- Modify: `backend/src/modules/jobs/suggestions.service.ts`, controller, dto
- Test: integration spec (append)

**Interfaces (all owner+office_staff):**
- `GET office/technicians/:id/queue` →
```ts
{ technician: { id, name }; onShift: boolean; shiftEnd: string | null; estimated: boolean;
  current: QueueJob | null; queue: QueueJob[]; earlier: QueueJob[] }
// QueueJob: { jobId, customerName, address, type, status, isRevisit, bookedAt, expectedMinutes,
//             estimatedStart, estimatedFinish, overrunsShift: boolean, queuePosition, queueDate }
```
  Estimated start/finish reuse freeState maths leg by leg; travel legs use the 24 h cache or `estimateMinutes` ONLY (never a fresh Google call — the free-cost rule). `overrunsShift` = finish > today's work-hours end (ASN-09 flag; never auto-move). `earlier` = active assignments with `queue_date < today` and no `scheduled_at` today (spec "From an earlier day"), oldest first. Off-shift/no-location technician: positions unknown → `estimatedStart: null`, flag still computed against booked times only when possible; `onShift: false` tells the UI to say so.
- `POST office/technicians/:id/queue/reorder` DTO `{ jobId: UUID; direction: 'up' | 'down' }` → swaps `queue_position` with its neighbour among today's queued (not current, not in-progress) rows, in a transaction; timeline `'queue_reordered'` on the moved job (`previous_value/new_value` = positions); stale/foreign jobId → 409 `'The queue changed, reload.'` (Review Focus 5). No push (order is visible on next app sync).
- `POST office/jobs/:id/queue-move` DTO `{ technicianId: UUID }` → deactivate the active assignment, insert for the target at end of today's queue (`queue_date = today`); when the technician is unchanged this is "add back to today". Status stays as it was (`assigned`/`acknowledged` keep, `in_transit`/`in_process` are refused with 409 `'This job is in progress.'`). Timeline `'queue_moved'` (`previous_value: {technicianId: old}`, `new_value: {technicianId: new}`); pushes: old tech `job_changed` reason `'reassigned'`, new tech `job_assigned` `{queued:true}` (skipped when same technician).

- [ ] **Step 1: Failing integration tests**: (a) queue view returns current + 2 queued in order with estimatedStart increasing and expected sums; (b) a 10-h job on a shift ending soon → `overrunsShift: true`; (c) reorder down swaps positions and writes the timeline event; (d) reorder with a finished job's id → 409; (e) move to another technician → old row inactive, new row at end, both pushes, timeline `queue_moved`; (f) move of an in_process job → 409; (g) an assignment backfilled with yesterday's `queue_date` appears under `earlier`, and queue-move to the same technician brings it into today's queue.
- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: full backend suite — PASS.**

### Task 7: Web — Suggest panel

**Files:**
- Create: `frontend/src/types/assignment.ts`, `frontend/src/lib/api/assignment.ts`, `frontend/src/components/jobs/SuggestPanel.tsx`, `frontend/src/components/jobs/SuggestPanel.test.tsx`
- Modify: `frontend/src/app/(protected)/pending-schedule/page.tsx`, `frontend/src/components/jobs/job-detail.tsx`, `frontend/src/types/office.ts`, `frontend/src/lib/api/office.ts` (map the new pending-schedule fields)

**Interfaces:**
- `fetchSuggestions(jobId): Promise<SuggestionsResponse>`, `approveSuggestion(jobId, technicianId): Promise<ApproveResult>` (camelCase, live-map client style). Query key `["suggestions", jobId]`, `staleTime: 0` (server holds the 60 s cache).
- `<SuggestPanel jobId onDone />`: on `available:false` one sentence per reason, exact copy — no_pin: "Add a map pin first (Tasks and pin)."; no_tasks: "Add tasks first (Tasks and pin)."; not_today: "Suggestions work on the day of the job."; job_closed: "This job is closed."; no_hours_today: "No technician has working hours today."; nobody_on_shift: "Nobody is on shift right now."; nobody_reporting: "Nobody on shift is reporting their location."; nobody_fits: "Nobody can fit this job before their shift ends."
- On success: up to 3 rows — name, "N min away", "Free now" or "Busy — M in queue, free at HH:MM", "Shift ends HH:MM", "late by N min" badge when set, shared-rank ties shown with the same number; header chip "times estimated" when `estimated`; an Approve button per row (notistack "Assigned to <name>" / "Added to <name>'s queue" from `queued`); below, "Pick someone else" — the existing technicians select + Assign, same endpoint (the server logs the override). Refresh link refetches after 60 s.

- [ ] **Step 1: Failing component tests** (mock lib/api/assignment): renders 3 suggestions with travel+free-at; approve calls API with the technician id and fires onDone; `reason:'nobody_reporting'` shows its sentence; `estimated` chip shown. `afterEach(cleanup)`.
- [ ] **Step 2: RED. Step 3: build the component. Step 4: GREEN.**
- [ ] **Step 5: Wire pending-schedule page**: each row for an undated-or-today job gets a "Suggest" button (hidden when `!hasTasks || latitude == null`, title explains) opening the panel inline under the row; revisit rows (new `isRevisit`) get a "Revisit" chip and the same button; approve invalidates `["office","pending-schedule"]`. Page test: row with pin+tasks shows Suggest; revisit row shows the chip.
- [ ] **Step 6: Wire job page**: in job-detail.tsx actions for owner/office on an open, unassigned-or-needs_revisit job, "Suggest technician" opens a modal with `<SuggestPanel>`; approve invalidates `["job-detail", jobId]` and `["job-timeline", jobId]`. Reuse the Reassign modal's shell.
- [ ] **Step 7: Full frontend `npx vitest run`, `npx tsc --noEmit`, `npx eslint` on changed files — all green.**

### Task 8: Web — Queue tab

**Files:**
- Create: `frontend/src/components/technicians/QueueView.tsx`, `QueueView.test.tsx`
- Modify: `frontend/src/components/technicians/TechnicianDetailPanel.tsx` (Tab union + button "Queue", pattern of "hours"), `frontend/src/lib/api/operations.ts`, `frontend/src/types/operations.ts`

**Interfaces:**
- `fetchTechnicianQueue(id)`, `reorderTechnicianQueue(id, jobId, direction)`, `moveJobToTechnician(jobId, technicianId)`; query key `["technician-queue", id]`, refetch on window focus.
- QueueView: "Now" card (current job or "No current job" / "Off shift"); "Up next" list in order, each row: customer, type, booked time if any, "Est. HH:MM–HH:MM" (or "—" when unknown), red "won't finish before shift end" badge when `overrunsShift`, ▲▼ buttons (disabled at the edges), "Move to…" select of other technicians (confirm via snackbar on success); "times estimated" chip when `estimated`; "From an earlier day" section with the same rows plus "Add to today's queue" (moveJobToTechnician same id). Errors surface the server message (409s) via notistack and refetch.

- [ ] **Step 1: Failing tests**: renders current + queued with est times and the overrun badge; ▼ calls reorder(jobId,'down'); earlier-day row's "Add to today's queue" calls move with the same technician id; 409 shows the message. RED.
- [ ] **Step 2: Implement + wire the tab. GREEN.**
- [ ] **Step 3: Full frontend suite + tsc + eslint — green.**

### Task 9: Timeline labels + local end-to-end

**Files:**
- Modify: `frontend/src/components/jobs/job-detail.tsx` (EVENT_LABELS ~:1161): `assignment_suggested: "Assigned from suggestion"`, `assignment_override: "Assigned over suggestion"`, `queue_reordered: "Queue reordered"`, `queue_moved: "Moved to another technician"`.

- [ ] **Step 1: Rebuild backend; run local API (3002) + web (3000) against the throwaway DB** (run-local.sh pattern; local DB already has demo org/brand).
- [ ] **Step 2: Browser as demo owner**: seed via UI/psql a technician with hours today + an open shift + a fresh location (psql into the local DB); create a pinned job with tasks; Schedule and Assign → Suggest → panel shows the technician with travel/free-at (estimated — no key) → Approve → snackbar, job assigned; job page timeline shows "Assigned from suggestion"; Technicians → Queue tab shows it with est times; create a second job, approve → queued position 2; reorder ▼/▲; move to another technician; DB-check `job_assignments.queue_position/queue_date` and `job_timeline` events via psql. Expected: every click matches the Task 5/6 semantics.
- [ ] **Step 3: Full backend + frontend suites one last time; stop servers by task id; remove new untracked .playwright-mcp files.**
