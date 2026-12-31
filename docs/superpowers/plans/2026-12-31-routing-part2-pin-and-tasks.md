# Routing Part 2: Map Pin and Tasks on Jobs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Office staff keep a task catalog, pick tasks (which set the job's expected time) and drop a map pin when creating or editing a job, with optional Google address search capped so it stays free.

**Architecture:** A new `JobPlanService` + `JobPlanController` in `backend/src/modules/jobs/` own the task catalog and a job's "plan" (pin + tasks + expected minutes). Job creation reuses an exported `applyPlan(client, …)` inside its existing transaction. Google address search goes through a backend `GeocodingService`, which asks a shared `GoogleUsageService` (also used by Part 3) for room under the monthly cap before every call. On the web, a `TaskPicker` and a `PinPicker` are used on Log new job and in a new "Tasks and pin" tab on the job page; a "Job tasks" page holds the catalog.

**Tech Stack:** NestJS 10 + pg, class-validator, Jest; Next.js 16 / React 19, TanStack Query, notistack, MapLibre (existing `BaseMap`), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-31-technician-routing-design.md` (Part 2, Travel time service cap, Constraints). Requirements: `docs/CoolDesk Technician App Requirements.pdf` POR-01, POR-02, TSK-01 to TSK-04, ASN-01.

## Global Constraints

- Flat `AppModule`: register the new controller and providers in `backend/src/modules/app.module.ts`; no new Nest modules.
- Every input is a class-validator DTO; the global pipe has `whitelist` and `forbidNonWhitelisted` on.
- Every query is scoped by `organization_id`; job queries also `is_deleted = FALSE`.
- New migration file `backend/sql/025_google_api_usage.sql` (the runner reads `sql/*.sql` in name order; no registry). Never edit old migrations. Never run it on Neon without the user's approval.
- Backend tests: `jest --runInBand`, DB tests only against the local throwaway DB via `TECHNICIAN_DB_TEST_URL`, never Neon.
- No TypeScript `any`.
- Frontend: `useState<T>` always typed; notistack for feedback; API calls only through `src/lib/api/*`; types in `src/types/*`; no barrel files; `next dev --webpack`.
- Only owner and office_staff set pins and tasks or edit the catalog (TSK-01, POR-01). Dealer jobs arrive without them.
- The Google key lives only on the backend (`GOOGLE_MAPS_API_KEY`); it is never logged, never sent to the browser, never put in an error message.
- Free: at most 9,500 geocoding requests per calendar month (Pacific time, Google's billing month); past that, address search is off until next month.
- Tasks and pin can change only while the job is open: not `completed`, `resolved`, `resolved_on_revisit` or `cancelled` (TSK-03).
- Each job keeps the minutes it had when each task was set; catalog edits never change existing jobs (TSK-04).
- Surgical edits; never run prettier on whole files. No commits unless the user asks. No APK.
- UI copy: sentence case, plain words, errors say what to do next.

## Review Focus

- The same task picked twice (two AC units): the expected time counts it twice, and a later edit that keeps both does not drop or re-price either. → Task 1 `reconcileTasks` tests, Task 4 `TaskPicker` test.
- A catalog task's minutes change after a job's tasks were set, then the office adds one more task to that job: the old task keeps its old minutes (TSK-04). → Task 1 integration test.
- A task retired after it was put on a job: the job still shows it and keeps it when saved untouched; it cannot be added to a job again. → Task 1 integration test.
- Two tasks whose names differ only in capitals ("AC service" / "ac service"): refused as a duplicate. → Task 1 integration test.
- Google answers with an error, times out, or the monthly cap is reached: staff get a plain message and can still drop the pin by hand; the API never answers 500 and never leaks the key. → Task 3 unit tests.

---

### Task 1: Task catalog and job plan API

**Files:**
- Create: `backend/src/modules/jobs/job-plan.service.ts`
- Create: `backend/src/modules/jobs/job-plan.controller.ts`
- Create: `backend/src/modules/jobs/job-plan.dto.ts`
- Create: `backend/src/modules/jobs/job-plan.service.spec.ts`
- Modify: `backend/src/modules/app.module.ts` (register `JobPlanController`, `JobPlanService`)
- Test: `backend/src/modules/technician/technician.db.integration.spec.ts` (new section at the end, after "working hours"; reuse `staffEmail`, `password`, `tokenA`, `techA`, `createJob`, `bearer`)

**Interfaces:**
- Produces (types, exported from `job-plan.service.ts`):
  - `TaskType = { id: string; name: string; standardMinutes: number; isActive: boolean }`
  - `JobTask = { id: string; taskTypeId: string | null; name: string; standardMinutes: number }`
  - `JobPlan = { latitude: number | null; longitude: number | null; expectedMinutes: number | null; tasks: JobTask[] }`
  - `PlanInput = { latitude: number | null; longitude: number | null; taskTypeIds: string[] }`
- Produces (functions):
  - `reconcileTasks(existing: { id: string; taskTypeId: string | null }[], wanted: string[]): { removeIds: string[]; addTypeIds: string[] }` (pure)
  - `applyPlan(client: PoolClient, organizationId: string, jobId: string, plan: PlanInput): Promise<void>` (used by Task 2)
  - `JobPlanService.listTaskTypes(ctx)`, `.createTaskType(input, ctx)`, `.updateTaskType(id, input, ctx)`, `.getPlan(jobId, ctx)`, `.savePlan(jobId, input, ctx)`
- Produces (routes, all `@UseGuards(TenantGuard, RolesGuard) @Roles('owner', 'office_staff')`, `ParseUUIDPipe` on ids):
  - `GET office/task-types` → `TaskType[]`, active first, then by name
  - `POST office/task-types` body `CreateTaskTypeDto { name: string (trimmed, 1–80); standardMinutes: int 1–1440 }` → `TaskType`
  - `PATCH office/task-types/:id` body `UpdateTaskTypeDto { name?; standardMinutes?; isActive?: boolean }` → `TaskType`
  - `GET office/jobs/:id/plan` → `JobPlan`
  - `PUT office/jobs/:id/plan` body `SaveJobPlanDto { latitude: number | null; longitude: number | null; taskTypeIds: string[] (each UUID, max 30) }` → `JobPlan`

- [ ] **Step 1: Write the failing unit tests** in `job-plan.service.spec.ts` (import from `@jest/globals`):

```ts
describe('reconcileTasks', () => {
  it('changes nothing when the same tasks are wanted', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: 'A' }, { id: 'r2', taskTypeId: 'B' }], ['B', 'A'])).toEqual({ removeIds: [], addTypeIds: [] });
  });
  it('keeps one of two identical tasks when one is removed', () => {
    const out = reconcileTasks([{ id: 'r1', taskTypeId: 'A' }, { id: 'r2', taskTypeId: 'A' }], ['A']);
    expect(out.removeIds).toHaveLength(1);
    expect(out.addTypeIds).toEqual([]);
  });
  it('adds only what is new, including a second copy', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: 'A' }], ['A', 'A', 'B'])).toEqual({ removeIds: [], addTypeIds: ['A', 'B'] });
  });
  it('drops rows whose catalog task no longer exists', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: null }], [])).toEqual({ removeIds: ['r1'], addTypeIds: [] });
  });
});
```

- [ ] **Step 2: Run** `cd backend && npx jest src/modules/jobs/job-plan.service.spec.ts`. Expected: FAIL, cannot find module `./job-plan.service`.

- [ ] **Step 3: Write the failing integration tests** (section `// --- routing part 2: tasks and pin`), logging in as staff once (`POST /auth/login` with `staffEmail`, `password`):
  - `it('keeps a task catalog the office can add to, edit and retire')`: `GET /office/task-types` with `bearer(tokenA)` → 403. Create `{ name: '  AC installation ', standardMinutes: 120 }` → 201, body `name: 'AC installation'`. Create `{ name: 'ac INSTALLATION', standardMinutes: 60 }` → 409, `message: 'A task called "ac INSTALLATION" already exists.'`. `PATCH` `{ standardMinutes: 150 }` → 200. `PATCH` `{ isActive: false }` then list → that task has `isActive: false` and comes after active ones.
  - `it('sets tasks and a pin on an open job, counting a task picked twice')`: create tasks A (120) and B (45); job via `createJob('installation', techA.id, 30)`; `PUT /office/jobs/:id/plan` `{ latitude: 24.8138, longitude: 67.0300, taskTypeIds: [A, A, B] }` → 200, `expectedMinutes: 285`, `tasks` length 3, pin echoed. `GET` plan returns the same.
  - `it('keeps the minutes a job had when its tasks were set (TSK-04)')`: job with `[A]` (A = 120); `PATCH` A to 200; `PUT` plan `[A, B]` → `expectedMinutes: 165`; the A row still has `standardMinutes: 120`.
  - `it('keeps a retired task on a job but refuses to add it again')`: job with `[B]`; retire B; `PUT` `[B]` → 200, B kept; `PUT` on another job `[B]` → 400, `message: '"<B name>" is retired, so it cannot be added to jobs.'`.
  - `it('refuses half pins and changes to closed jobs')`: `PUT` `{ latitude: 24.8, longitude: null, taskTypeIds: [] }` → 400. `PUT` `{ latitude: null, longitude: null, taskTypeIds: [] }` → 200 with pin cleared and `expectedMinutes: null`. `UPDATE jobs SET status = 'completed'` by SQL, then `PUT` → 409, `message: 'This job is closed, so its tasks and pin can no longer change.'`. Unknown job id → 404.
  - End the section by deleting the test's `job_tasks` and `task_types` rows for `orgId`.

- [ ] **Step 4: Run** `U=postgresql://postgres@127.0.0.1:55432/cooldesk_test; TECHNICIAN_DB_TEST_URL=$U npx jest --runInBand src/modules/technician/technician.db.integration.spec.ts`. Expected: the new tests FAIL with 404 (routes missing).

- [ ] **Step 5: Implement** the DTOs, `reconcileTasks`, `applyPlan`, `JobPlanService`, `JobPlanController`, and register them.
  - `reconcileTasks`: count wanted ids per type; walk `existing` keeping a row while its type still has a count left (decrement), otherwise remove it; whatever counts remain are added, in the order of `wanted`.
  - `applyPlan`: load the job's `job_tasks` rows; reconcile; for `addTypeIds` load the catalog rows (same org): unknown → `BadRequestException('Task not found.')`, retired → the message above; insert copies (`name`, `standard_minutes`); delete `removeIds`; `UPDATE jobs SET latitude, longitude, expected_minutes = (SELECT SUM(standard_minutes) FROM job_tasks WHERE job_id = $1)` (NULL when there are no tasks), `updated_at = NOW()`.
  - `savePlan`: in `db.withTransaction`, `SELECT status FROM jobs … FOR UPDATE` (404 `'Job not found'`), closed → `ConflictException` with the message above, then `applyPlan`, then return the plan read with the same client.
  - Duplicate names: check `LOWER(name) = LOWER($2)` within the org (any status, excluding the row being edited) before insert/update → `ConflictException('A task called "<name as typed, trimmed>" already exists.')`. Unknown task id on PATCH → `NotFoundException('Task not found')`.
  - Half pins: on `SaveJobPlanDto`, `latitude` and `longitude` each carry `@ValidateIf((o) => o.latitude !== null || o.longitude !== null)` with `@IsNumber()`, plus `@Min(-90) @Max(90)` / `@Min(-180) @Max(180)`.

- [ ] **Step 6: Run** both test commands again. Expected: PASS (unit 4/4; integration all green).

### Task 2: Create a job with its pin and tasks

**Files:**
- Modify: `backend/src/modules/jobs/jobs.dto.ts` (add `CreateOfficeJobDto extends CreateJobDto`)
- Modify: `backend/src/modules/jobs/jobs.controller.ts:62-67` (`createJobByUser` takes `CreateOfficeJobDto`)
- Modify: `backend/src/modules/jobs/jobs.service.ts:113` (`createByUser(input: CreateOfficeJobDto, ctx)`; call `applyPlan` after `insertUnits`)
- Test: `backend/src/modules/technician/technician.db.integration.spec.ts` (same section)

**Interfaces:**
- Consumes: `applyPlan(client, organizationId, jobId, plan: PlanInput)` from Task 1.
- Produces: `POST /jobs` (owner, office_staff) accepts optional `latitude?: number`, `longitude?: number` (both or neither, same ranges as Task 1) and `taskTypeIds?: string[]` (each UUID, max 30). `POST /dealer/jobs` keeps `CreateJobDto`, so those fields are refused there by the whitelist.

- [ ] **Step 1: Write the failing test** `it('creates a job with its pin and tasks in one go')`: staff `POST /jobs` with a valid complaint body (brand from `SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, customer "TEST Pin job", phone `03001234567`, address `House 5, Clifton, Karachi`) plus `latitude: 24.8138, longitude: 67.0300, taskTypeIds: [A, B]` → 201; `GET /office/jobs/<id>/plan` → `expectedMinutes` = A + B minutes, pin echoed. A second `POST /jobs` with `taskTypeIds: [<retired id>]` → 400 with the retired message, and no job row with that customer name exists afterwards (the transaction rolled back).

- [ ] **Step 2: Run** the integration command. Expected: FAIL, 400 `property latitude should not exist`.

- [ ] **Step 3: Implement.** `CreateOfficeJobDto` adds the three optional fields; when `latitude` or `longitude` is present both are required (`@ValidateIf((o) => o.latitude !== undefined || o.longitude !== undefined)`). In `createByUser`, after `insertUnits`, when a pin or any task id was sent call `applyPlan(client, ctx.organizationId, id, { latitude: input.latitude ?? null, longitude: input.longitude ?? null, taskTypeIds: input.taskTypeIds ?? [] })`.

- [ ] **Step 4: Run** the integration command, then the full backend suite (`TECHNICIAN_DB_TEST_URL=$U JOBS_DB_TEST_URL=$U ANALYTICS_DB_TEST_URL=$U NOTIFICATIONS_DB_TEST_URL=$U PAYMENTS_DB_TEST_URL=$U REVIEWS_DB_TEST_URL=$U npx jest --runInBand`). Expected: all PASS.

### Task 3: Address search through Google, capped to stay free

**Files:**
- Create: `backend/sql/025_google_api_usage.sql`
- Create: `backend/src/shared/google-usage.service.ts`
- Create: `backend/src/shared/geocoding.service.ts`
- Create: `backend/src/shared/geocoding.service.spec.ts`
- Modify: `backend/src/shared/app-config.service.ts` (getters `googleMapsApiKey: string | undefined`, `googleMapsRegion: string | undefined`, from `GOOGLE_MAPS_API_KEY` / `GOOGLE_MAPS_REGION`)
- Modify: `backend/src/modules/jobs/job-plan.controller.ts` (two routes), `backend/src/modules/jobs/job-plan.dto.ts` (`AddressSearchQueryDto`)
- Modify: `backend/src/modules/app.module.ts` (register both services)
- Modify: `backend/CLAUDE.md` (env table rows for `GOOGLE_MAPS_API_KEY` and `GOOGLE_MAPS_REGION`)
- Test: `backend/src/modules/technician/technician.db.integration.spec.ts` (same section)

**Interfaces:**
- Produces:
  - `MONTHLY_FREE_CAP = 9_500` (exported from `google-usage.service.ts`)
  - `type GoogleApi = 'geocode' | 'route_matrix'`
  - `GoogleUsageService.reserve(api: GoogleApi, count: number, cap = MONTHLY_FREE_CAP): Promise<boolean>`; `.remaining(api: GoogleApi, cap = MONTHLY_FREE_CAP): Promise<number>` (Part 3 uses both for `route_matrix`)
  - `AddressSearchStatus = { available: boolean; reason: 'no_key' | 'monthly_limit' | null }`
  - `GeocodeResult = { label: string; latitude: number; longitude: number }`
  - `GeocodingService.status(): Promise<AddressSearchStatus>`; `.search(query: string): Promise<GeocodeResult[]>` (at most 5)
  - Routes (owner, office_staff): `GET office/address-search/status` → `AddressSearchStatus`; `GET office/address-search?q=` (`q`: trimmed string, 3–200) → `{ results: GeocodeResult[] }`

- [ ] **Step 1: Write the migration** (exact):

```sql
-- How many paid Google Maps calls were made each month, so the backend stops before the
-- free monthly amount runs out (routing design, "Free to run").
CREATE TABLE IF NOT EXISTS google_api_usage (
  month DATE NOT NULL,
  api TEXT NOT NULL CHECK (api IN ('geocode', 'route_matrix')),
  used INT NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (month, api)
);
```

Apply it locally only: `cd backend && npm run build && DATABASE_URL=postgresql://postgres@127.0.0.1:55432/cooldesk_test node dist/migrate.js`. Expected: `apply 025_google_api_usage.sql`.

- [ ] **Step 2: Write the failing unit tests** in `geocoding.service.spec.ts`, building `GeocodingService` with a stub config (`{ googleMapsApiKey, googleMapsRegion }`) and a stub usage service (`reserve` / `remaining` as `jest.fn`), and `jest.spyOn(global, 'fetch')`:
  - `status()` with no key → `{ available: false, reason: 'no_key' }`; with key and `remaining` 0 → `{ available: false, reason: 'monthly_limit' }`; otherwise `{ available: true, reason: null }`.
  - `search('Clifton')` with no key → rejects with status 503, message `'Address search is not set up.'`; fetch not called.
  - `reserve` resolves false → rejects 503, message `'Address search is paused until next month, so it stays free. Drop the pin on the map instead.'`; fetch not called.
  - Google `{ status: 'OK', results: [6 results] }` → 5 results, first `{ label: <formatted_address>, latitude: <lat>, longitude: <lng> }`; the fetched URL contains `address=Clifton` and `region=pk` when the region is `pk`.
  - `{ status: 'ZERO_RESULTS', results: [] }` → `[]`.
  - `{ status: 'REQUEST_DENIED' }`, an HTTP 500, and a rejected fetch (timeout) → each rejects 502, message `'Address search is not working right now. Drop the pin on the map instead.'`, and `JSON.stringify(error)` does not contain the key.

- [ ] **Step 3: Run** `npx jest src/shared/geocoding.service.spec.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement** `GoogleUsageService` and `GeocodingService`.
  - `reserve` is one atomic statement, so two requests at the same moment cannot pass the cap:

```sql
INSERT INTO google_api_usage (month, api, used)
VALUES (date_trunc('month', NOW() AT TIME ZONE 'America/Los_Angeles')::date, $1, $2)
ON CONFLICT (month, api) DO UPDATE SET used = google_api_usage.used + EXCLUDED.used
  WHERE google_api_usage.used + EXCLUDED.used <= $3
RETURNING used
```

    It returns true when a row comes back (and `count <= cap`).
  - `search` calls `https://maps.googleapis.com/maps/api/geocode/json?address=<encoded q>&key=<key>[&region=<region>]` with `AbortSignal.timeout(5_000)`, reserving 1 first. On failure it logs Google's `status` (or HTTP code) with Nest's `Logger`, never the URL. 503 = `ServiceUnavailableException`, 502 = `BadGatewayException`.

- [ ] **Step 5: Write the failing integration tests:**
  - `it('counts Google calls and stops at the cap')`: get `GoogleUsageService` from the Nest app; `reserve('geocode', 1, 2)` → true, true, false; finally `DELETE FROM google_api_usage`.
  - `it('reports address search as off without a key')`: `GET /office/address-search/status` (staff) → `{ available: false, reason: 'no_key' }`; `GET /office/address-search?q=Clifton` → 503; `q=ab` → 400; technician token → 403.

- [ ] **Step 6: Run** the unit and integration commands. Expected: PASS. Then add the two env rows to `backend/CLAUDE.md`: `GOOGLE_MAPS_API_KEY` (No; server-side key restricted to the Geocoding and Routes APIs; without it, address search is hidden and travel times are estimated) and `GOOGLE_MAPS_REGION` (No; two-letter region that address search prefers, e.g. `pk`).

### Task 4: Web: task catalog page, types, API client and TaskPicker

**Files:**
- Create: `frontend/src/types/job-plan.ts`
- Create: `frontend/src/lib/api/job-plan.ts`
- Create: `frontend/src/lib/job-tasks.ts` and `frontend/src/lib/job-tasks.test.ts`
- Create: `frontend/src/components/jobs/TaskPicker.tsx` and `frontend/src/components/jobs/TaskPicker.test.tsx`
- Create: `frontend/src/app/(protected)/job-tasks/page.tsx` and `page.test.tsx`
- Modify: `frontend/src/components/layout/sidebar.tsx:35` (after "Live map": `{ href: "/job-tasks", label: "Job tasks", icon: ListChecks, roles: ["owner", "office_staff"] }`), and `sidebar.test.tsx` if it counts items

**Interfaces:**
- Consumes: the routes from Tasks 1–3.
- Produces (`types/job-plan.ts`): `TaskType`, `JobTask`, `JobPlan`, `GeocodeResult`, `AddressSearchStatus` (same shapes as the backend), plus `PickedTask = { taskTypeId: string; name: string; standardMinutes: number; isRetired: boolean }`.
- Produces (`lib/api/job-plan.ts`): `fetchTaskTypes(): Promise<TaskType[]>`, `createTaskType(input: { name: string; standardMinutes: number }): Promise<TaskType>`, `updateTaskType(id: string, input: { name?: string; standardMinutes?: number; isActive?: boolean }): Promise<TaskType>`, `fetchJobPlan(jobId: string): Promise<JobPlan>`, `saveJobPlan(jobId: string, input: { latitude: number | null; longitude: number | null; taskTypeIds: string[] }): Promise<JobPlan>`, `fetchAddressSearchStatus(): Promise<AddressSearchStatus>`, `searchAddress(q: string): Promise<GeocodeResult[]>`.
- Produces (`lib/job-tasks.ts`): `formatMinutes(minutes: number): string` (`45` → `"45 min"`, `120` → `"2 h"`, `150` → `"2 h 30 min"`); `totalMinutes(tasks: PickedTask[]): number`.
- Produces: `TaskPicker({ catalog: TaskType[]; value: PickedTask[]; onChange: (next: PickedTask[]) => void })`.
  - One row per active catalog task, with a − / count / + stepper. Adding copies the catalog's current minutes; removing drops that task's last picked copy.
  - Retired tasks already in `value` show as their own row labelled "Retired", with − only.
  - Below the rows: "Expected time: <formatMinutes(total)>", or "Pick at least one task" when empty.

- [ ] **Step 1: Write the failing tests:**
  - `job-tasks.test.ts`: the three `formatMinutes` cases above, plus `totalMinutes` of two 120s and one 45 = 285.
  - `TaskPicker.test.tsx`: clicking "Add AC installation" twice calls `onChange` so the parent's value holds 2 copies (use a small wrapper with `useState<PickedTask[]>`), and the text "Expected time: 4 h" shows. "Remove AC installation" leaves 1. A retired picked task shows "Retired" and has no add button.
  - `job-tasks/page.test.tsx` (mock `@/lib/api/job-plan` and `@/contexts/auth-context` as `log-new-job/page.test.tsx` does): active tasks are listed before a retired one. Submitting the add form with `"  Gas refill "` and `45` calls `createTaskType({ name: "Gas refill", standardMinutes: 45 })`. "Retire" calls `updateTaskType(id, { isActive: false })`.

- [ ] **Step 2: Run** `cd frontend && npx vitest run src/lib/job-tasks.test.ts src/components/jobs/TaskPicker.test.tsx "src/app/(protected)/job-tasks/page.test.tsx"`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** the types, client, helpers, `TaskPicker` and the page.
  - The page sits inside `RoleGate allowedRoles={["owner", "office_staff"]}`, styled like the Technicians page: heading "Job tasks", the subline "Each task's standard time adds up to a job's expected time.", an add row (name, minutes, "Add task"), then the list.
  - Each row: name, minutes, Edit (inline, Save/Cancel), Retire or Restore. Retired rows are greyed and sit under the active ones.
  - Snackbars: "Task added", "Task saved", "Task retired", "Task restored". Errors show `ApiError.message`.
  - Query key `["task-types"]`.
  - The `aria-label`s "Add <name>" / "Remove <name>" on the stepper buttons are what the tests use.

- [ ] **Step 4: Run** the Step 2 command, then `npx tsc --noEmit` and `npx eslint` on the new files. Expected: tests PASS, no type errors, no lint errors.

### Task 5: Web: PinPicker and the Log new job form

**Files:**
- Create: `frontend/src/components/jobs/PinPicker.tsx`
- Modify: `frontend/src/types/operations.ts:9-22` (`QuickCreateJobInput` gains `latitude?: number; longitude?: number; taskTypeIds?: string[]`)
- Modify: `frontend/src/app/(protected)/log-new-job/page.tsx` (step 2 under Address: map pin; step 3: tasks; review rows; payload)
- Modify: `frontend/src/app/(protected)/log-new-job/page.test.tsx`

**Interfaces:**
- Consumes: `TaskPicker`, `PickedTask`, `formatMinutes`, `totalMinutes` (Task 4); `fetchTaskTypes`, `fetchAddressSearchStatus`, `searchAddress` (Task 4); `BaseMap` and `MapLib` from `@/components/map/base-map`.
- Produces: `PinPicker({ value: { latitude: number; longitude: number } | null; onChange: (next: { latitude: number; longitude: number } | null) => void; initialQuery?: string })`, reused by Task 6.
  - A `BaseMap` 280 px tall. A click places the pin; the pin is a draggable MapLibre `Marker`, and dragging moves it. "Remove pin" clears it.
  - When `fetchAddressSearchStatus` (query key `["address-search-status"]`, `staleTime` 5 min) says `available`, a search row shows above the map: input prefilled with `initialQuery`, and a "Find" button that searches on click only (never per keystroke, each search costs a lookup).
  - Up to 5 results appear as buttons; choosing one sets the pin and flies there at zoom 16.
  - When unavailable: the hint "Click the map to drop the pin." with no search row. When a search fails: the server's message under the search row.

- [ ] **Step 1: Write the failing test** in `log-new-job/page.test.tsx`:
  - Add `vi.mock("@/lib/api/job-plan")` with `fetchTaskTypes` returning `[{ id: "t1", name: "AC installation", standardMinutes: 120, isActive: true }]` and `fetchAddressSearchStatus` returning `{ available: false, reason: "no_key" }`.
  - Add `vi.mock("@/components/map/base-map", () => ({ BaseMap: () => <div data-testid="map" /> }))`.
  - New test `it("sends the picked tasks with the new job")`: as an office user, walk the steps as the existing happy-path test does, click "Add AC installation" on the job details step, submit, and expect `createQuickJob` called with `expect.objectContaining({ taskTypeIds: ["t1"] })` and no `latitude`.
  - The existing tests must keep passing.

- [ ] **Step 2: Run** `npx vitest run "src/app/(protected)/log-new-job/page.test.tsx"`. Expected: the new test FAILS (no "Add AC installation" button).

- [ ] **Step 3: Implement** `PinPicker` and the page changes. Only when `canAssign` (owner/office):
  - Step 2: a "Map pin" block under Address with the hint "Needed for automatic assignment.", passing `initialQuery={form.address}`.
  - Step 3: a "Tasks" block with the same hint and a `TaskPicker` fed by `fetchTaskTypes` (active tasks only). If the catalog is empty: "No tasks yet. Add them on the Job tasks page." linking `/job-tasks`.
  - Review step: rows "Tasks" (names, `×2` for repeats), "Expected time", "Map pin" ("Placed" / "Not placed").
  - Payload: `taskTypeIds` from the picked tasks when any; `latitude`/`longitude` when a pin is set.
  - State: `useState<PickedTask[]>([])` and `useState<{ latitude: number; longitude: number } | null>(null)`.

- [ ] **Step 4: Run** the page test, then the whole frontend suite `npx vitest run`, `npx tsc --noEmit` and `npm run lint`. Expected: all PASS, no new lint errors.

### Task 6: Web: "Tasks and pin" tab on the job page

**Files:**
- Create: `frontend/src/components/jobs/JobPlanPanel.tsx` and `JobPlanPanel.test.tsx`
- Modify: `frontend/src/components/jobs/job-detail.tsx`:
  - `:188` add `"plan"` to the `activeTab` union;
  - `:714-715` add `"plan"` to the tab list (after `"details"`), hidden for technicians like `"route"`, and render its label as "Tasks and pin" (the bar capitalizes `{tab}`; map only this one);
  - next to `:1308` render `{activeTab === "plan" && !isTechnician ? <JobPlanPanel jobId={jobId} canEdit={(isOwner || isOfficeStaff) && !TERMINAL_OR_CLOSED.has(detail.status)} /> : null}`.

**Interfaces:**
- Consumes: `fetchJobPlan`, `saveJobPlan`, `fetchTaskTypes` (Task 4); `TaskPicker`, `PinPicker`, `formatMinutes` (Tasks 4–5).
- Produces: `JobPlanPanel({ jobId: string; canEdit: boolean })`.
  - View mode: the tasks with their minutes, "Expected time: …" (or "No tasks yet"), and the pin on a 220 px `BaseMap` with a fixed marker (or "No pin yet").
  - A line naming what automatic assignment still needs ("Add tasks and a pin to get technician suggestions." / only the missing one) when either is missing.
  - "Edit" when `canEdit`. Edit mode: `TaskPicker` (initial value from the plan's tasks with `taskTypeId`, `isRetired` from the catalog) and `PinPicker`, then "Save" / "Cancel".
  - Save calls `saveJobPlan`, updates query `["job-plan", jobId]`, invalidates `["job-detail"]` queries, and shows the snackbar "Tasks and pin saved". Errors show `ApiError.message`.

- [ ] **Step 1: Write the failing test** `JobPlanPanel.test.tsx` (mock `@/lib/api/job-plan` and `BaseMap` as in Task 5):
  - A plan with tasks `[{ name: "AC installation", standardMinutes: 120 }, { name: "Gas refill", standardMinutes: 45 }]`, `expectedMinutes: 165`, no pin shows "Expected time: 2 h 45 min", "No pin yet", and "Add a pin to get technician suggestions.".
  - With `canEdit={false}` there is no "Edit" button.
  - With `canEdit`, Edit → Save calls `saveJobPlan("j1", { latitude: null, longitude: null, taskTypeIds: [<both ids>] })`.

- [ ] **Step 2: Run** `npx vitest run src/components/jobs/JobPlanPanel.test.tsx`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `JobPlanPanel` and the three `job-detail.tsx` edits.

- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`. Expected: all PASS, only the pre-existing `updateJobPayment` warning.

### Task 7: Check it end to end locally

**Files:** none (scratchpad only; delete new untracked `.playwright-mcp` files afterwards with `git ls-files --others --exclude-standard .playwright-mcp | xargs rm -f`).

- [ ] **Step 1:** Rebuild the API (`cd backend && npm run build`), start it with the scratchpad `run-local.sh` (port 3002, local DB, run from the scratchpad so `backend/.env` is never read), and start the web app (`cd frontend && BACKEND_URL=http://localhost:3002 NEXT_PUBLIC_API_BASE_URL=/api npx next dev --webpack -p 3000`).
- [ ] **Step 2:** As office staff (`staff@cooldesk.dev` / `password`) in the browser:
  - Job tasks page: add "AC installation" (120) and "Gas refill" (45); edit one; retire and restore one.
  - Log new job: drop a pin by clicking the map, pick AC installation twice and Gas refill once, check the review shows "4 h 45 min" and "Placed", submit.
  - The job's "Tasks and pin" tab shows the same. Edit: remove one AC installation and save; it shows "2 h 45 min".
  - With no key, the address search row is absent.
  - Confirm `jobs.expected_minutes` and `job_tasks` in the local DB with `psql`.
- [ ] **Step 3:** Run the full backend and frontend suites (commands in Tasks 2 and 5). Expected: all PASS.
- [ ] **Step 4:** Stop the servers started for this check (by task id). Report to the user. Before anything ships, ask the user to approve running `025_google_api_usage.sql` on Neon. Commit only if they ask.
