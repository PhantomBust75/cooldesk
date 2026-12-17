# Technician app API

What the Android app talks to. Source of truth is the code in `backend/src/modules/technician/` and
`backend/src/modules/auth/`; this file is the map. Requirement IDs (APP-xx, LOC-xx) refer to
*CoolDesk Technician App Requirements.pdf*.

Base URL: `{API}`. All bodies are JSON unless noted. Send **only** documented fields: the server
rejects unknown fields with 400 (`forbidNonWhitelisted`).

## Session (APP-01, APP-02)

`POST /auth/technician/login` `{ email, password, deviceId, deviceLabel?, appVersion? }` → `{ accessToken, user }`

`deviceId` is required (8-64 characters). Send the Android ID (`Settings.Secure.ANDROID_ID`). `deviceLabel` is the phone name, e.g. "Samsung A14".

- Technician accounts only. Owner and office accounts get 401 (they use the portal).
- The token lasts 1 year and is tied to a server-side session. Store it in encrypted storage.
- Any request that returns **401** means the session is over (signed out, deactivated, or signed in on
  another phone). Stop tracking, clear the token, show the sign-in screen. Never retry a 401.
- One phone per technician: signing in elsewhere ends this session.

`POST /auth/technician/logout` → `{ ok }`. Call it on Sign out, then clear local data.

## Config (load after sign-in, refresh on app open)

`GET /technician/config` →
```
{ arrivalDistanceMeters: 300, undoWindowSeconds: 120, locationIntervalSeconds: 120,
  delayReasons: [{ id, label }], cannotCompleteReasons: [{ id, code, label }] }
```
Also reuse the existing endpoints (already open to technicians): `GET /payment-methods` (filter `is_active`),
`GET /office/brands`, `GET /service-items` for the completion screen.

## Shift and location (APP-03/04/05, LOC-xx)

| Call | Result |
|---|---|
| `GET /technician/shift` | `{ onShift, shift: {id, startedAt}\|null, lastShift: {endedAt, endedAutomatically}\|null, today: {isDayOff, startTime, endTime}\|null }` |
| `POST /technician/shift/start` | same shape. Safe to repeat. |
| `POST /technician/shift/end` | same shape. Safe to repeat. |
| `POST /technician/locations` `{ points: [{ latitude, longitude, accuracyMeters?, recordedAt }] }` (1 to 200) | `{ received, accepted, shiftOpen }` |

- Track only while `onShift`. Every 2 minutes, background, screen off (needs a foreground service).
- Queue points on the phone when offline; send oldest first, with their **original** `recordedAt`.
  The server drops duplicates and points that fall outside any shift.
- If `shiftOpen` is false, the shift ended (for example automatically): stop tracking and say so.
- Auto-end (APP-05): at the end of that day's working hours, or 16 hours after start when there is no
  schedule. Not while the technician is still on a job (in transit or in process).
- Time zone for working hours: tenant config key `timezone`, default `Asia/Karachi`.

## Jobs (APP-10 to APP-13)

`GET /technician/my-jobs` → `{ current, queue[], upcoming[] }`. Item:
```
{ id, type: installation|complaint, status, customerName, address, brandName, scheduledAt,
  expectedMinutes|null, hasPin, workStartedAt|null, isQueued, nextSteps: StepName[] }
```
- `current` is the job in progress, or else the oldest waiting job. Only `current` has `nextSteps`.
- `queue` is in assignment order. `upcoming` is scheduled for a later day.
- There is no separate "area" field in CoolDesk; show a short form of `address`.

`GET /technician/my-jobs/history?status=&q=&limit=20&offset=0` → my past jobs, newest first, like the web's
Job history: status is one of completed, resolved, resolved_on_revisit, needs_revisit, cancelled (all when
left out); q searches customer and brand. `completedAt` falls back to the last update for jobs never completed.
`[{ id, type, status, customerName, address, brandName, completedAt, amount|null, paymentMethodName|null }]`

`GET /technician/my-jobs/{id}` → job detail:
```
{ ..., phone, latitude|null, longitude|null, dealerName|null, officeNotes|null,
  units: [{label, model, unit_type, tonnage}], tasks: [{name, standardMinutes}],
  steps: [{step, recordedAt, farFromPin, distanceFromPinMeters}],
  nextSteps, undoableUntil|null, photoCount,
  timeline: [{eventType, actorName|null, fromStatus|null, toStatus|null, reason|null, occurredAt}],
  payment: {amount, status, methodName, recordedByName, recordedAt, installedBrandName, installationCharge,
            items: [{name, unitPrice, quantity, total}]} | null }
```
Another technician's job, or one that no longer exists, is 404.

Navigate (APP-12) is done on the phone with a maps intent: the pin when `latitude` and `longitude` exist,
otherwise the address. Call (APP-11) uses a dial intent on `phone`.

## Steps (APP-20 to APP-25)

`POST /technician/my-jobs/{id}/steps`
```
{ clientActionId (unique per tap, 8-120 chars), step, recordedAt (ISO, when the tap happened),
  latitude?, longitude?, accuracyMeters?,
  // completed
  delayReasonId?, paymentAmount, paymentMethodId, paymentStatus?: collected|pending,
  serviceItems?: [{ serviceItemId?, name, unitPrice, quantity, total }]  (total is required, = unitPrice x quantity),
  installedBrandId?, installationCharge?,
  // cannot_complete
  reasonId, note? }
```
→ `{ ok, duplicate, status, version, nextSteps, farFromPin }`

`step` is one of `on_the_way`, `arrived`, `work_started`, `completed`, `cannot_complete`.

- Show only the buttons in `nextSteps`. The server enforces the same order (409 otherwise).
- **Offline:** save each tap with `clientActionId`, `recordedAt` and the phone's location at that moment,
  send in order when signal returns. Resending the same `clientActionId` is harmless (`duplicate: true`).
- `on_the_way` is refused (409) while another job is in transit or in process (APP-23).
- `arrived` is flagged `farFromPin` when more than `arrivalDistanceMeters` from the pin (APP-22). It is
  recorded either way. It also sets the job's arrival time, so On-Time Arrival uses the same number (KPI-05).
- `completed` needs `paymentAmount` and `paymentMethodId`, the same as completing a job in the portal.
  If work time (work_started to completed) is over `expectedMinutes`, `delayReasonId` is required (400).
  Installation jobs end as `completed`, complaint jobs as `resolved`.
- `cannot_complete` needs `reasonId`; reason `other` also needs `note`. Complaint jobs go to
  `needs_revisit` with the matching revisit reason. Installation jobs go back to `scheduled` with no
  technician and the office is notified.
- Tapping Cannot complete on the Arrived screen: send `work_started` then `cannot_complete`
  with the same timestamp (the server only allows it after work started).

`POST /technician/my-jobs/{id}/steps/undo` `{ clientActionId }` → same shape as a step.
Allowed only for `on_the_way`, `arrived`, `work_started`, within `undoWindowSeconds` of when the server
received the tap. Completed and Cannot complete cannot be undone by the technician.

## Photos (APP-26)

`POST /technician/my-jobs/{id}/photos` multipart: `photo` (JPEG, PNG or WebP, at most 8 MB),
`clientPhotoId` (unique per photo), `takenAt?`. → `{ ok, id, duplicate }`.
Compress on the phone first (QR-06). Queue offline and resend with the same `clientPhotoId`.
Files are written to `PHOTO_STORAGE_DIR` (default `./uploads`). Moving them to Google Drive (POR-10) is a
later change inside the server; the app does not need to change.

## Push and updates (APP-30, APP-31, APP-40, APP-41)

`PUT /technician/device` `{ deviceId, fcmToken, deviceLabel?, appVersion? }` → `{ ok }`. Call after every sign-in and
whenever FCM gives the app a new token. `deviceId` must be the same one used at login.

**What the server pushes** (Firebase Cloud Messaging, high priority, channel id `jobs`, time to live 10 minutes).
Each message has a `notification` (title and body, shown by Android itself) and `data` `{ event, jobId }`:

| `event` | Title | When |
|---|---|---|
| `job_assigned` | New job (or "New job added to your list" if the technician is on another job) | Office assigns, reassigns or reschedules the job to this technician |
| `job_cancelled` | Job cancelled | Office cancels, or approves a dealer's cancellation |
| `job_changed` | Job time changed / Job given to someone else | Rescheduled, or reassigned to another technician |

- The app must create a notification channel with id `jobs` (importance high). Tapping the notification opens
  the job `jobId` (refresh the list first; for `job_cancelled` and "given to someone else" the job may no longer be in it).
- A push only goes to the phone whose `deviceId` matches the technician's active session. Signed out or
  replaced phones get nothing.
- Pushes are a nudge, not the source of truth. Always refresh `GET /technician/my-jobs` on app open and on a push.
- A phone token that Firebase reports as dead is deleted; the app registers again on its next start.

`GET /app/version?versionCode=N` (no sign-in needed) →
```
{ latest: { versionCode, versionName, apkUrl, notes }|null, updateAvailable, updateRequired }
```
`updateRequired` means this version must not be used: show a blocking "new version, tap to update".
Releases are rows in `app_releases` (insert one per published APK; set `min_supported_code` to block old ones).

## Not built yet

- Portal screens for tasks, schedules, map pins, live map, assignment suggestions, KPIs (POR-xx, ASN-xx, KPI-xx).
  Their tables exist; the app copes when they are empty.
- Google Drive storage for photos.

## Calls I made where the PDF was silent

1. One shift per technician at a time; starting again returns the open one.
2. Technician can start a job only when no other job of theirs is in transit or in process.
3. Undo is blocked for Completed and Cannot complete because they involve payment and office hand-off.
4. Installation Cannot complete returns the job to `scheduled` (no revisit path exists for installations).
5. 16-hour cap on shifts without a schedule.
6. Undo window default 120 s and arrival distance default 300 m, overridable per tenant through
   `system_config` keys `step_undo_window_seconds` and `arrival_distance_m`. Location history keeps
   `location_retention_days` (default 90), purged by `POST /internal/technician/maintenance`.
