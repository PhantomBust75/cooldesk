# Technician routing (automatic assignment): design

Source of truth: `docs/CoolDesk Technician App Requirements.pdf`, sections "Automatic assignment"
(ASN-01 to ASN-10), "CoolDesk portal changes" (POR-01, POR-02, POR-03, POR-05, POR-06) and
"Task times and expected duration" (TSK-01 to TSK-04). IDs below refer to that doc.

## Intent

Tool Boy's most important requirement: for every new job, CoolDesk suggests the technician who is
already nearby and will be free soonest, as long as they can finish the job within their working
hours. Office staff approve with one click or pick someone else. A technician working in an area is
the best person for the next job there even if still busy, because they get there fastest once they
finish. The system only suggests; it never assigns on its own.

Office staff must also be able to enter each technician's working hours and days off in the portal,
because "fits in their working hours" depends on it.

## Goals

- Working hours per weekday and days off for each technician, entered one at a time or uploaded in
  bulk (POR-03).
- A map pin and tasks on every job, set when creating or editing it, with the expected time coming
  from a task catalog the office maintains (POR-01, POR-02, TSK-01 to TSK-04).
- Top 3 suggested technicians for a job, with travel time, free-at time and time left in shift;
  one-click approve; free choice instead (ASN-01 to ASN-08, ASN-10, POR-05).
- Technician queues the office can see, reorder and move jobs between, with a flag on any queued job
  that no longer fits in the shift (POR-06, ASN-09).
- Every approval, override and queue change logged with who and when (QR-07).

## Non-goals

- Traffic-aware travel times (costs more; the doc does not ask for it).
- Planning future days. Suggestions need technicians on shift with live locations (ASN-02), so they
  exist only for work to be done today. Jobs booked for a later day are assigned by hand, as today.
- Moving queued jobs automatically when a job overruns (ASN-09 says the system must not).
- The rest of POR-04 (delay reasons, cannot-complete reasons, arrival distance and retention screens)
  and the KPIs. Only the task catalog is in scope, because expected times depend on it.
- Estimated arrival times in the technician app. The app shows the office's order; the times are shown
  in the portal only, so phone syncs never cost Google lookups.

## Anti-goals (a failure even if it "works")

- Suggesting anyone who is off shift, on a day off, outside working hours or not reporting.
- Putting the Google key in the browser. All Google calls go through the backend.
- Rewriting the expected time of past jobs when the catalog changes (TSK-04).
- Breaking the current assign flow, dealer-created jobs or existing job statuses. "Queued" is a label
  for an assigned job waiting behind the technician's current one, not a new job status.

## Constraints

- NestJS single flat `AppModule` (new providers allowed, no new modules); class-validator DTOs; queries
  scoped by `organization_id` and `is_deleted`; new SQL migration files (`025_google_api_usage` in Part 2,
  `026_...` in Part 4), never edit old ones;
  `jest --runInBand`; frontend `useState<T>`, notistack, `lib/api` clients only.
- The database is Tool Boy's live production database. The migration runs on Neon only after the user
  approves it. Render does not run migrations.
- The backend runs as one instance on Render's free plan; in-memory caches are acceptable.
- The Google key does not exist yet. Everything must work without it (see Travel time).
- **Free to run (user, 2026-12-31: "I need it to be free if possible").** Google use is capped below the
  monthly free amount; past the cap the system uses the straight-line estimate instead of paying.
  The counter table (`google_api_usage`) ships with Part 2, which is the first to call Google.

## Approaches considered for travel time (ASN-04: "distance is measured as road travel time")

1. **Google road travel times (Routes API, Compute Route Matrix, Essentials tier).** Real road times.
   First 10,000 elements a month free, then about $5 per 1,000. Needs the client's Google Cloud
   billing account and an API key.
2. **Self-hosted OSRM on OpenStreetMap roads.** No per-request cost, but a 4 GB server ($5–25/month)
   to set up and maintain, no traffic data.
3. **Straight-line estimate.** Free and instant; misjudges trips across creeks, bridges and one-ways.

Free public routing servers (OSRM demo, OpenRouteService free plan) forbid commercial use.

**Chosen by the user: Google, with the straight-line estimate as the fallback** whenever there is no
key, Google fails, times out, or this month's free amount is used up. The portal says when times are
estimated.

**Cost (user's pick):** times are looked up only when office staff click "Suggest" on a job, not for
every row when a page opens. With 8 technicians on shift that is 8 lookups per click, so the free
10,000 a month covers about 1,200 suggestions.

## Design

Work is done and shipped in this order, each part usable on its own.

### Part 1: Working hours and days off (POR-03)

- Data: existing table `technician_work_hours` (weekday 0 = Sunday, `start_time`, `end_time`,
  `is_day_off`). No schema change.
- A day with no row counts as "no hours entered": the technician is never suggested that day (ASN-02)
  and the portal warns that hours are missing.
- Days off are the weekly pattern (for example every Friday). One-off leave needs nothing extra: a
  technician on leave does not start a shift, and only technicians on shift are suggested.
- API (owner, office_staff): `GET` and `PUT office/technicians/:id/work-hours` (all seven days in one
  request); `POST office/technicians/work-hours/import` taking a CSV.
- CSV columns: `email, weekday, start, end, day_off` (weekday as Mon/Tue/... or 0–6; times as HH:MM;
  `day_off` yes/no). The whole file is checked first; if any line is wrong nothing is saved and each bad
  line is reported. A template download is offered.
- Portal: a "Working hours" section on each technician (Technicians page detail panel): seven rows,
  each "Day off" or start and end time. "Upload hours" on the Technicians page for the CSV.
- The shift auto-end (APP-05) already reads this table and keeps working.

### Part 2: Map pin and tasks on jobs (POR-01, POR-02, TSK-01 to TSK-04)

- Task catalog page (owner, office_staff): name and standard minutes;
  add, edit, retire (`task_types.is_active`). Data model already exists (`task_types`, `job_tasks`,
  `jobs.expected_minutes`). *(My call: not inside `/admin`, whose layout lets only the owner in, because
  TSK-01 says office staff edit the catalog.)*
- Job form (Log new job) and job page edit: pick one or more tasks; expected time = sum of their
  standard minutes, shown live. Names and minutes are copied onto `job_tasks` so catalog edits never
  change existing jobs (TSK-04). Adding or removing tasks on an open job recalculates
  `expected_minutes` (TSK-03).
- Map pin: a MapLibre map (as on the live map) where staff click or drag a pin, plus an address search
  box. Search goes through a backend endpoint that calls Google Geocoding with the same server-side
  key and the same monthly cap; without a key, or past the cap, the search box is hidden and staff
  place the pin by hand.
- Who sets them: owner and office staff, on create and edit. Dealer-created jobs arrive without pin or
  tasks; the office adds them when scheduling.
- A job with no pin or no tasks gets no suggestion (ASN-01); the panel says which is missing.

### Part 3: Suggestions and approval (ASN-01 to ASN-08, ASN-10, POR-05)

**When.** Computed when office staff click "Suggest" on a waiting job (Schedule and Assign row, job
page), cached for 60 seconds per job; clicking again after that refreshes it. This covers "when a job is
created" and "when a job comes back to the office" (ASN-01) without spending Google lookups on rows
nobody opens. Only for jobs to be done today: no booked time, or booked for today in the organization's
timezone. *(My call: a job booked for a later day gets no Suggest button until that day.)*

**Which jobs are waiting.** The Schedule and Assign list as today, plus complaints in "Needs revisit"
(user's pick: revisits are in scope, ASN-01). A revisit row is labelled "Revisit".

**Booked times (user's pick).** A job approved from a suggestion gets no booked time: it joins the
queue and the portal shows its estimated start. Jobs that do have a booked time (for example an
installation agreed with the customer for 3 pm) keep it, and the maths treats it as "cannot start
before 3 pm": start = the later of arrival and the booked time. On-time/late (KPI-05) and the no-show
check already skip jobs with no booked time, so they keep applying only to booked jobs.

**Which jobs make a technician busy (user's pick).** Only today's: jobs in progress, jobs booked for
today, and undated jobs queued today (see `queue_date` in Part 4). Open jobs from earlier days do not
count; the Queue view lists them under "From an earlier day" for the office to close, move, or add back
to today's queue. *(Live data on 2026-12-31: 641 open assigned jobs; 601 are undated installations
assigned in July and August, about 24 per technician, up to 45; 40 more are dated July to 23 December.
Counting them would make everyone look busy for days.)*

**Candidates (ASN-02).** Active technicians who: have hours today and are not on a day off; are inside
today's working hours now; have an open shift; and whose last location is current (10 minutes or less,
LOC-04). If the list is empty, say why (ASN-10): nobody has hours today, nobody is on shift, or nobody
is reporting.

**Where they will be when free (ASN-03).** The pin of the last job in their list (current or queued);
if that job has no pin, or they have no jobs, their live location. *(Builder's note: the doc says "live
location if no queued jobs". When the technician is on the way to their current job, the live location
is mid-journey but they will be free at that job, so the current job's pin is used. This follows the
doc's own definition, "where they'll be when free".)*

**Free at (ASN-05).** now
+ time left on the current job: expected minutes minus work time so far, never below zero (work time
  counts from Work started; before that it is the full expected time)
+ travel from the live location to the current job if they have not arrived yet
+ expected time of every queued job + travel between consecutive job pins.
A job with no expected time uses the existing `standard_job_duration_mins` setting (default 120).
A leg where either end has no pin counts as 0 minutes.

**Fits in shift (ASN-06).** start at the new job (free at + travel, or its booked time if later) + the
new job's expected time must end by today's scheduled end time. Technicians it does not fit are dropped; if all are dropped, say "nobody
can fit this job before their shift ends" (ASN-10).

**Rank (ASN-07).** By reach time = free at + travel to the new job, soonest first. Show the top 3, each
with travel time, free-at time, time left in shift, and whether they are free now or busy (with queue
length). Reach times within the same minute are a tie: shown as equal recommendations. *(My call: for a
job with a booked time, anyone who would arrive after it is listed after those who can make it, marked
"late by N min".)*

**Approve (ASN-08).** One click on a suggestion. If the technician has no current job, the job becomes
their current job; otherwise it goes to the end of today's queue. The job status becomes `assigned`
(existing notifications stay) and no booked time is written. The time-clash warning, which compares
booked times, is skipped for these approvals so approving stays one click. The push says "New job" or
"Added to your queue". Picking someone else from the existing dropdown still works and is logged as an
override when suggestions were shown.

**Approving a revisit.** Uses the existing revisit scheduling (status `revisit_scheduled`, `revisits`
and `revisit_assignments` rows) with no booked time, and also moves the job's active `job_assignments`
row to the revisit technician. Today that row stays with the first technician, so the revisit would not
show in the new technician's app or queue. The same approve or pick-someone flow is the portal's first
way to schedule a revisit (no screen does today).

**Travel time service.** One backend provider, used by Parts 3 and 4:
- Google Routes `computeRouteMatrix`, drive mode, traffic-unaware (Essentials tier), key in env
  `GOOGLE_MAPS_API_KEY`, 5-second timeout. Origins are candidate positions, destination is the new job,
  so one request per suggestion with N elements.
- Fallback per element: straight-line distance × 1.4 ÷ 25 km/h, rounded up to whole minutes.
- Pin-to-pin results (static) are cached in memory for 24 hours; live-location legs are not cached.
- Monthly cap so it stays free: the backend counts elements sent to Google per calendar month in the
  database (it survives restarts) and stops at 9,500 Route Matrix elements and 9,500 geocoding
  requests, under the 10,000 free each. Past the cap: estimates and hand-placed pins until the next
  month. The portal says so.
- Each response states whether times came from Google or the estimate; the portal shows "estimated"
  when any time was estimated.

### Part 4: Technician queues (POR-06, ASN-09)

- Data (migration 026): new nullable `job_assignments.queue_position` and `queue_date` (the day the
  job joined that technician's queue; set on approve, move, reorder and "add back to today"). The
  current job is the one in progress (On the way / Work started), else the lowest position in today's
  queue. The technician app's job list (`listMyJobs`) shows today's queue in the office's order, then
  older open jobs, with no app change.
- Portal: a "Queue" view per technician (Technicians page): current job, then queued jobs in order,
  each with its expected start and finish (same free-at maths), and a flag on any queued job that would
  end after the shift (ASN-09). Office staff can move a job up or down and move it to another
  technician (it joins the end of their queue). The system never moves jobs on its own.
- Jobs already assigned before this ships get positions in their assignment order, and `queue_date` =
  the day they were assigned, so they start under "From an earlier day".

### Part 5: Audit (QR-07)

Using the existing `job_timeline` events: assignment from a suggestion (with its rank), override (with
who was suggested), queue reorder, queue move. Each records who and when, as timeline events already
do.

## Decided by the user

- Travel time: Google with straight-line fallback (above).
- Working hours and days off are entered by office staff in the web portal.
- Build to the requirements doc; it is the client's most important requirement.
- Approved jobs get no booked time; booked times still count where they exist (Part 3).
- Only today's jobs make a technician busy; older open jobs are listed for the office (Part 3, Part 4).
- Revisits are in scope (Part 3).
- Times are looked up on "Suggest", capped so it stays free (Travel time).

## Left to the builder

- Exact layout of the new portal sections, following the existing portal style.
- CSV parsing details and template wording.
- Endpoint and DTO names beyond those listed; test structure (unit tests for the pure maths, DB
  integration tests for endpoints, local browser checks for screens).

## What the client must provide before Google times are used

A Google Cloud project with billing in the client's name (Google asks for a card even for free use),
the Routes API and Geocoding API enabled, and an API key restricted to those two APIs, set as
`GOOGLE_MAPS_API_KEY` on Render. The backend's monthly cap is what keeps it free; as a second guard, add
a budget alert of $1 in Google Cloud billing so any charge is noticed at once. Until the key is set the
portal works with estimated times and hand-placed pins, at no cost.
