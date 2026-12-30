import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID, scryptSync } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from 'pg';
import request from 'supertest';

// Runs the technician app API end to end (guards, validation, SQL) against a DISPOSABLE database
// that has all migrations applied. It creates its own organization and never truncates anything.
// Never point this at production:  TECHNICIAN_DB_TEST_URL=postgresql://... npx jest technician.db
const dbUrl = process.env.TECHNICIAN_DB_TEST_URL;
const describeIfDb = dbUrl ? describe : describe.skip;

function hash(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

const minutesAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();

describeIfDb('Technician app API (real database)', () => {
  let app: INestApplication;
  let pg: Client;
  let photoDir: string;

  const suffix = Date.now().toString(36);
  const orgSlug = `tech-it-${suffix}`;
  const password = 'correct-horse';
  let orgId: string;
  let techA: { id: string; email: string };
  let techB: { id: string; email: string };
  let techC: { id: string; email: string };
  let staffEmail: string;
  let paymentMethodId: string;
  let complaintJobId: string;
  let installJobId: string;
  let otherJobId: string;
  let tokenA = '';

  const PIN = { latitude: 31.5204, longitude: 74.3587 };
  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  async function login(email: string, extra: Record<string, string> = {}) {
    return request(app.getHttpServer()).post('/auth/technician/login').send({ email, password, deviceId: `device-${email}`, ...extra });
  }

  async function step(jobId: string, body: Record<string, unknown>, token = tokenA) {
    return request(app.getHttpServer())
      .post(`/technician/my-jobs/${jobId}/steps`)
      .set(...bearer(token))
      .send({ clientActionId: `act-${randomUUID()}`, recordedAt: new Date().toISOString(), ...body });
  }

  async function addPhoto(jobId: string, token = tokenA) {
    return request(app.getHttpServer())
      .post(`/technician/my-jobs/${jobId}/photos`)
      .set(...bearer(token))
      .field('clientPhotoId', `photo-${randomUUID()}`)
      .attach('photo', Buffer.from('jpeg-bytes'), { filename: 'p.jpg', contentType: 'image/jpeg' });
  }

  async function createUser(label: string, role: string): Promise<{ id: string; email: string }> {
    const email = `${label}-${suffix}@example.com`;
    const result = await pg.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, full_name, role, password_hash)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, email, label, role, hash(password)],
    );
    return { id: result.rows[0].id, email };
  }

  async function createJob(type: 'complaint' | 'installation', technicianId: string, expectedMinutes: number) {
    const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const vcid = await pg.query<{ id: string }>(`SELECT id FROM virtual_customers WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const job = await pg.query<{ id: string }>(
      `INSERT INTO jobs (organization_id, type, status, brand_id, source, vcid, customer_name, address, phone,
                         technician_id, latitude, longitude, expected_minutes, scheduled_at)
       VALUES ($1, $2, 'assigned', $3, 'direct', $4, 'Test Customer', 'House 1, Model Town, Lahore', '03001234567',
               $5, $6, $7, $8, NOW())
       RETURNING id`,
      [orgId, type, brand.rows[0].id, vcid.rows[0].id, technicianId, PIN.latitude, PIN.longitude, expectedMinutes],
    );
    await pg.query(
      `INSERT INTO job_assignments (job_id, technician_id, organization_id, is_active) VALUES ($1, $2, $3, TRUE)`,
      [job.rows[0].id, technicianId, orgId],
    );
    return job.rows[0].id;
  }

  beforeAll(async () => {
    photoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cooldesk-photos-'));
    process.env.DATABASE_URL = dbUrl;
    process.env.JWT_USER_SECRET = 'it-user-secret';
    process.env.JWT_DEALER_SECRET = 'it-dealer-secret';
    process.env.JWT_PLATFORM_SECRET = 'it-platform-secret';
    process.env.PHOTO_STORAGE_DIR = photoDir;

    pg = new Client({ connectionString: dbUrl });
    await pg.connect();

    const { AppModule } = await import('../app.module');
    const { AppConfigService } = await import('../../shared/app-config.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();

    // Safety net: refuse to run if the app is not talking to the database we were given.
    expect(app.get(AppConfigService).databaseUrl).toBe(dbUrl);

    const org = await pg.query<{ id: string }>(
      `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
      [`Technician IT ${suffix}`, orgSlug],
    );
    orgId = org.rows[0].id;
    await pg.query('SELECT seed_system_config($1)', [orgId]);

    await pg.query(`INSERT INTO brands (organization_id, name) VALUES ($1, 'Test Brand')`, [orgId]);
    await pg.query(
      `INSERT INTO virtual_customers (organization_id, customer_name, address) VALUES ($1, 'Test Customer', 'Lahore')`,
      [orgId],
    );
    const method = await pg.query<{ id: string }>(
      `INSERT INTO payment_methods (organization_id, name) VALUES ($1, 'Cash') RETURNING id`,
      [orgId],
    );
    paymentMethodId = method.rows[0].id;

    techA = await createUser('tech-a', 'technician');
    techB = await createUser('tech-b', 'technician');
    techC = await createUser('tech-c', 'technician');
    staffEmail = (await createUser('staff', 'office_staff')).email;

    complaintJobId = await createJob('complaint', techA.id, 30);
    installJobId = await createJob('installation', techA.id, 60);
    otherJobId = await createJob('complaint', techB.id, 30);
  });

  afterAll(async () => {
    await app?.close();
    await pg?.end();
    if (photoDir) {
      await fs.rm(photoDir, { recursive: true, force: true });
    }
  });

  // ------------------------------------------------------------------ sessions

  it('signs a technician in with a one-year session and refuses office accounts', async () => {
    const office = await login(staffEmail);
    expect(office.status).toBe(401);

    const wrong = await request(app.getHttpServer())
      .post('/auth/technician/login')
      .send({ email: techA.email, password: 'nope', deviceId: 'device-0001' });
    expect(wrong.status).toBe(401);

    const ok = await login(techA.email, { deviceLabel: 'Samsung A14', appVersion: '1.0.0' });
    expect(ok.status).toBe(201);
    tokenA = ok.body.accessToken;
    const [, payload] = tokenA.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp: number; iat: number; sid: string };
    expect(claims.sid).toBeTruthy();
    expect((claims.exp - claims.iat) / 86400).toBe(365);
  });

  it('signs the old phone out when the technician signs in on another phone', async () => {
    const first = tokenA;
    const second = await login(techA.email, { deviceLabel: 'New phone' });
    expect(second.status).toBe(201);

    const oldPhone = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(first));
    expect(oldPhone.status).toBe(401);
    expect(oldPhone.body.message).toBe('Session ended');

    tokenA = second.body.accessToken;
    const newPhone = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(tokenA));
    expect(newPhone.status).toBe(200);
  });

  it('keeps web logins for technicians working without a session id', async () => {
    const web = await request(app.getHttpServer()).post('/auth/login').send({ email: techB.email, password });
    expect(web.status).toBe(201);
    const shift = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(web.body.accessToken));
    expect(shift.status).toBe(200);
  });

  it('ends the session immediately when the office deactivates the technician', async () => {
    const c = await login(techC.email);
    const token = c.body.accessToken as string;
    expect((await request(app.getHttpServer()).get('/technician/shift').set(...bearer(token))).status).toBe(200);

    await pg.query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [techC.id]);
    const after = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(token));
    expect(after.status).toBe(401);
    await pg.query(`UPDATE users SET is_active = TRUE WHERE id = $1`, [techC.id]);
  });

  it('signs out on request and the token stops working', async () => {
    const c = await login(techC.email);
    const token = c.body.accessToken as string;
    expect((await request(app.getHttpServer()).post('/auth/technician/logout').set(...bearer(token))).status).toBe(201);
    expect((await request(app.getHttpServer()).get('/technician/shift').set(...bearer(token))).status).toBe(401);
  });

  // -------------------------------------------------------------------- config

  it('serves delay and cannot-complete reasons and settings', async () => {
    const res = await request(app.getHttpServer()).get('/technician/config').set(...bearer(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.arrivalDistanceMeters).toBe(300);
    expect(res.body.locationIntervalSeconds).toBe(120);
    expect(res.body.delayReasons.length).toBeGreaterThan(0);
    expect(res.body.cannotCompleteReasons.map((r: { code: string }) => r.code)).toEqual([
      'parts_awaited',
      'customer_unavailable',
      'revisit_needed',
      'other',
    ]);
  });

  // ------------------------------------------------------------ shift and location

  it('tracks location only inside a shift and ignores resent points', async () => {
    const outside = await request(app.getHttpServer())
      .post('/technician/locations')
      .set(...bearer(tokenA))
      .send({ points: [{ ...PIN, recordedAt: minutesAgo(1) }] });
    expect(outside.body).toMatchObject({ accepted: 0, shiftOpen: false });

    const start = await request(app.getHttpServer()).post('/technician/shift/start').set(...bearer(tokenA));
    expect(start.body.onShift).toBe(true);
    const again = await request(app.getHttpServer()).post('/technician/shift/start').set(...bearer(tokenA));
    expect(again.body.shift.id).toBe(start.body.shift.id);

    // Pretend the shift began 30 minutes ago so older points have a shift to belong to.
    await pg.query(`UPDATE technician_shifts SET started_at = NOW() - INTERVAL '30 minutes' WHERE technician_id = $1 AND ended_at IS NULL`, [techA.id]);

    const points = [
      { ...PIN, accuracyMeters: 12, recordedAt: minutesAgo(1) },
      { ...PIN, recordedAt: minutesAgo(3) },
      { ...PIN, recordedAt: minutesAgo(90) }, // before the shift started
    ];
    const first = await request(app.getHttpServer()).post('/technician/locations').set(...bearer(tokenA)).send({ points });
    expect(first.body).toMatchObject({ received: 3, accepted: 2, shiftOpen: true });

    const resend = await request(app.getHttpServer()).post('/technician/locations').set(...bearer(tokenA)).send({ points });
    expect(resend.body.accepted).toBe(0);

    const last = await pg.query<{ recorded_at: Date }>(`SELECT recorded_at FROM technician_last_location WHERE technician_id = $1`, [techA.id]);
    expect(Date.now() - last.rows[0].recorded_at.getTime()).toBeLessThan(2 * 60_000);
  });

  it('ends a forgotten shift automatically, unless the technician is still on a job', async () => {
    await pg.query(`INSERT INTO technician_shifts (organization_id, technician_id, started_at) VALUES ($1, $2, NOW() - INTERVAL '20 hours')`, [orgId, techC.id]);
    const c = await login(techC.email);
    const res = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(c.body.accessToken));
    expect(res.body.onShift).toBe(false);
    expect(res.body.lastShift.endedAutomatically).toBe(true);

    const mid = await createJob('complaint', techC.id, 30);
    await pg.query(`UPDATE jobs SET status = 'in_process' WHERE id = $1`, [mid]);
    await pg.query(`INSERT INTO technician_shifts (organization_id, technician_id, started_at) VALUES ($1, $2, NOW() - INTERVAL '20 hours')`, [orgId, techC.id]);
    const stillOn = await request(app.getHttpServer()).get('/technician/shift').set(...bearer(c.body.accessToken));
    expect(stillOn.body.onShift).toBe(true);
    await pg.query(`UPDATE technician_shifts SET ended_at = NOW() WHERE technician_id = $1 AND ended_at IS NULL`, [techC.id]);
  });

  // --------------------------------------------------------------------- jobs

  it('lists only my jobs: current first, nothing from other technicians', async () => {
    const res = await request(app.getHttpServer()).get('/technician/my-jobs').set(...bearer(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.current.id).toBe(complaintJobId);
    expect(res.body.current.nextSteps).toEqual(['on_the_way']);
    expect(res.body.queue.map((j: { id: string }) => j.id)).toEqual([installJobId]);
    expect(res.body.queue[0]).toMatchObject({ isQueued: true, nextSteps: [] });
    expect(JSON.stringify(res.body)).not.toContain(otherJobId);
  });

  it('hides other technicians\' jobs on every route', async () => {
    const detail = await request(app.getHttpServer()).get(`/technician/my-jobs/${otherJobId}`).set(...bearer(tokenA));
    expect(detail.status).toBe(404);
    const stepRes = await step(otherJobId, { step: 'on_the_way' });
    expect(stepRes.status).toBe(404);
    const photo = await request(app.getHttpServer())
      .post(`/technician/my-jobs/${otherJobId}/photos`)
      .set(...bearer(tokenA))
      .field('clientPhotoId', `photo-${randomUUID()}`)
      .attach('photo', Buffer.from('fake'), { filename: 'a.jpg', contentType: 'image/jpeg' });
    expect(photo.status).toBe(404);
    const photos = await request(app.getHttpServer()).get(`/technician/my-jobs/${otherJobId}/photos`).set(...bearer(tokenA));
    expect(photos.status).toBe(404);
  });

  it('rejects fields the app is not supposed to send', async () => {
    const res = await step(complaintJobId, { step: 'on_the_way', status: 'completed' });
    expect(res.status).toBe(400);
  });

  // -------------------------------------------------------------------- steps

  it('walks a complaint job through every step with time and place recorded', async () => {
    const t = (minutes: number) => minutesAgo(minutes);

    const out = await step(complaintJobId, { step: 'on_the_way', recordedAt: t(130), ...PIN });
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ status: 'in_transit', nextSteps: ['arrived'] });

    // Only one On the way at a time (APP-23).
    const second = await step(installJobId, { step: 'on_the_way' });
    expect(second.status).toBe(409);

    // Out of order is refused (APP-20).
    expect((await step(complaintJobId, { step: 'work_started' })).status).toBe(409);

    // ~1.1 km from the pin: recorded and flagged (APP-22).
    const far = await step(complaintJobId, { step: 'arrived', recordedAt: t(126), latitude: PIN.latitude + 0.01, longitude: PIN.longitude });
    expect(far.body.farFromPin).toBe(true);

    // A mistaken tap can be undone within the window (edge case).
    const undo = await request(app.getHttpServer())
      .post(`/technician/my-jobs/${complaintJobId}/steps/undo`)
      .set(...bearer(tokenA))
      .send({ clientActionId: `undo-${randomUUID()}` });
    expect(undo.status).toBe(201);
    expect(undo.body.nextSteps).toEqual(['arrived']);

    const near = await step(complaintJobId, { step: 'arrived', recordedAt: t(125), ...PIN });
    expect(near.body).toMatchObject({ farFromPin: false, nextSteps: ['work_started'] });

    const arrival = await pg.query<{ actual_arrival: Date | null }>(`SELECT actual_arrival FROM jobs WHERE id = $1`, [complaintJobId]);
    expect(arrival.rows[0].actual_arrival).not.toBeNull();

    const work = await step(complaintJobId, { step: 'work_started', recordedAt: t(120), ...PIN });
    expect(work.body).toMatchObject({ status: 'in_process', nextSteps: ['completed', 'cannot_complete'] });

    // Work ran 120 min against 30 expected, so a delay reason is required (APP-25).
    const lateNoReason = await step(complaintJobId, { step: 'completed', paymentAmount: 5000, paymentMethodId });
    expect(lateNoReason.status).toBe(400);
    expect(lateNoReason.body.message).toContain('delay reason');

    const config = await request(app.getHttpServer()).get('/technician/config').set(...bearer(tokenA));
    const delayReasonId = config.body.delayReasons[0].id as string;

    // A job cannot be finished without at least one photo of the work.
    const noPhoto = await step(complaintJobId, { step: 'completed', delayReasonId, paymentAmount: 5000, paymentMethodId, paymentStatus: 'collected' });
    expect(noPhoto.status).toBe(400);
    expect(noPhoto.body.message).toBe('Add at least one photo before finishing this job.');
    expect((await addPhoto(complaintJobId)).status).toBe(201);

    const done = await step(complaintJobId, { step: 'completed', delayReasonId, paymentAmount: 5000, paymentMethodId, paymentStatus: 'collected' });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ status: 'resolved', nextSteps: [] });

    const payment = await pg.query(`SELECT amount FROM payments WHERE job_id = $1`, [complaintJobId]);
    expect(Number(payment.rows[0].amount)).toBe(5000);

    // Completed cannot be undone by the technician (money is involved).
    const undoDone = await request(app.getHttpServer())
      .post(`/technician/my-jobs/${complaintJobId}/steps/undo`)
      .set(...bearer(tokenA))
      .send({ clientActionId: `undo-${randomUUID()}` });
    expect(undoDone.status).toBe(409);

    const history = await request(app.getHttpServer()).get('/technician/my-jobs/history').set(...bearer(tokenA));
    expect(history.body.find((j: { id: string }) => j.id === complaintJobId)).toMatchObject({ status: 'resolved', amount: 5000 });

    // The job page shows the same Timeline and Payment as the web.
    const detail = await request(app.getHttpServer()).get(`/technician/my-jobs/${complaintJobId}`).set(...bearer(tokenA));
    expect(detail.body.payment).toMatchObject({ amount: 5000, status: 'collected', items: [] });
    expect(detail.body.timeline).toEqual(
      expect.arrayContaining([expect.objectContaining({ eventType: 'status_transition', toStatus: 'resolved' })]),
    );

    const steps = await pg.query(`SELECT step FROM job_steps WHERE job_id = $1 AND undone_at IS NULL ORDER BY recorded_at`, [complaintJobId]);
    expect(steps.rows.map((r: { step: string }) => r.step)).toEqual(['on_the_way', 'arrived', 'work_started', 'completed']);
  });

  it('shows the office the route of a job from On the way to Arrived', async () => {
    // A point tracked on the way (the walk above went On the way 130 min ago, Arrived 125 min ago).
    await pg.query(
      `INSERT INTO technician_locations (organization_id, technician_id, shift_id, latitude, longitude, recorded_at)
       SELECT $1, $2, id, $3, $4, NOW() - INTERVAL '128 minutes' FROM technician_shifts
       WHERE technician_id = $2 AND ended_at IS NULL`,
      [orgId, techA.id, PIN.latitude - 0.005, PIN.longitude],
    );

    const asTechnician = await request(app.getHttpServer()).get(`/office/jobs/${complaintJobId}/route`).set(...bearer(tokenA));
    expect(asTechnician.status).toBe(403);

    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const route = await request(app.getHttpServer())
      .get(`/office/jobs/${complaintJobId}/route`)
      .set(...bearer(staff.body.accessToken));
    expect(route.status).toBe(200);
    expect(route.body.pin).toEqual(PIN);
    expect(route.body.trips).toHaveLength(1);
    expect(route.body.trips[0]).toMatchObject({ technicianName: 'tech-a', arrivedAt: expect.any(String) });
    expect(route.body.trips[0].points.map((p: { latitude: number }) => p.latitude)).toEqual([
      PIN.latitude,
      PIN.latitude - 0.005,
      PIN.latitude,
    ]);

    const unknownJob = await request(app.getHttpServer())
      .get(`/office/jobs/${randomUUID()}/route`)
      .set(...bearer(staff.body.accessToken));
    expect(unknownJob.status).toBe(404);
  });

  it('shows the office who is on shift, where they are and what they are working on', async () => {
    expect((await request(app.getHttpServer()).get('/office/technicians/live').set(...bearer(tokenA))).status).toBe(403);

    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const live = await request(app.getHttpServer()).get('/office/technicians/live').set(...bearer(staff.body.accessToken));
    expect(live.status).toBe(200);
    const a = live.body.technicians.find((t: { technicianId: string }) => t.technicianId === techA.id);
    expect(a).toMatchObject({
      name: 'tech-a',
      state: 'current',
      location: { latitude: PIN.latitude, longitude: PIN.longitude },
      currentJob: { id: installJobId, status: 'assigned' },
    });
    expect(live.body.technicians.find((t: { technicianId: string }) => t.technicianId === techB.id)).toBeUndefined();
  });

  it('pushes live positions to the office map without storing them', async () => {
    const config = await request(app.getHttpServer()).get('/technician/config').set(...bearer(tokenA));
    expect(config.body.liveIntervalSeconds).toBe(5);

    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const staffToken = staff.body.accessToken as string;
    expect((await request(app.getHttpServer()).get('/office/technicians/live/stream').set(...bearer(tokenA))).status).toBe(403);

    // Listen to the stream until the first position arrives.
    let opened: () => void = () => undefined;
    const isOpen = new Promise<void>((resolve) => (opened = resolve));
    const firstPosition = new Promise<string>((resolve, reject) => {
      request(app.getHttpServer())
        .get('/office/technicians/live/stream')
        .set(...bearer(staffToken))
        .buffer(false)
        .parse((res, done) => {
          let text = '';
          opened();
          res.on('data', (chunk: Buffer) => {
            text += chunk.toString();
            if (text.includes('event: position')) {
              resolve(text);
              (res as unknown as { destroy: () => void }).destroy();
            }
          });
          res.on('error', () => done(null, text));
          res.on('end', () => done(null, text));
        })
        .end(() => undefined);
      setTimeout(() => reject(new Error('no position on the stream')), 5_000);
    });
    await isOpen;

    const stored = await pg.query(`SELECT count(*)::int AS n FROM technician_locations WHERE technician_id = $1`, [techA.id]);
    const livePoint = { latitude: PIN.latitude + 0.02, longitude: PIN.longitude, recordedAt: new Date().toISOString() };
    const sent = await request(app.getHttpServer()).post('/technician/locations/live').set(...bearer(tokenA)).send(livePoint);
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ accepted: true, shiftOpen: true });

    const event = await firstPosition;
    expect(event).toContain(techA.id);
    expect(event).toContain(String(livePoint.latitude));

    // The snapshot shows the live position; the stored history is untouched.
    const live = await request(app.getHttpServer()).get('/office/technicians/live').set(...bearer(staffToken));
    const a = live.body.technicians.find((t: { technicianId: string }) => t.technicianId === techA.id);
    expect(a.location.latitude).toBe(livePoint.latitude);
    const after = await pg.query(`SELECT count(*)::int AS n FROM technician_locations WHERE technician_id = $1`, [techA.id]);
    expect(after.rows[0].n).toBe(stored.rows[0].n);

    // Nothing is taken from a technician who is not on shift (LOC-02).
    const offShift = await login(techB.email);
    const refused = await request(app.getHttpServer())
      .post('/technician/locations/live')
      .set(...bearer(offShift.body.accessToken))
      .send(livePoint);
    expect(refused.body).toEqual({ accepted: false, shiftOpen: false });
  });

  it('filters, searches and pages job history like the web', async () => {
    const get = (query: string) =>
      request(app.getHttpServer()).get(`/technician/my-jobs/history?${query}`).set(...bearer(tokenA));
    const ids = (res: request.Response) => res.body.map((j: { id: string }) => j.id);

    expect(ids(await get('status=resolved'))).toContain(complaintJobId);
    expect(ids(await get('status=completed'))).not.toContain(complaintJobId);

    const name = (await pg.query(`SELECT customer_name FROM jobs WHERE id = $1`, [complaintJobId])).rows[0].customer_name as string;
    expect(ids(await get(`q=${encodeURIComponent(name.slice(0, 4).toLowerCase())}`))).toContain(complaintJobId);
    expect(ids(await get('q=no-such-customer-xyz'))).toEqual([]);

    expect((await get('limit=1')).body).toHaveLength(1);
    expect((await get('status=pending')).status).toBe(400);
  });

  it('ignores a resent step instead of doing it twice', async () => {
    const clientActionId = `act-${randomUUID()}`;
    const body = { clientActionId, step: 'on_the_way', recordedAt: new Date().toISOString() };
    const first = await request(app.getHttpServer()).post(`/technician/my-jobs/${installJobId}/steps`).set(...bearer(tokenA)).send(body);
    expect(first.status).toBe(201);
    const again = await request(app.getHttpServer()).post(`/technician/my-jobs/${installJobId}/steps`).set(...bearer(tokenA)).send(body);
    expect(again.body.duplicate).toBe(true);
    const rows = await pg.query(`SELECT 1 FROM job_steps WHERE client_action_id = $1`, [clientActionId]);
    expect(rows.rowCount).toBe(1);
  });

  it('sends an installation back to the office when it cannot be completed', async () => {
    await step(installJobId, { step: 'arrived', ...PIN });
    await step(installJobId, { step: 'work_started', ...PIN });

    const config = await request(app.getHttpServer()).get('/technician/config').set(...bearer(tokenA));
    const reasons = config.body.cannotCompleteReasons as Array<{ id: string; code: string }>;
    const other = reasons.find((r) => r.code === 'other')!;
    const noNote = await step(installJobId, { step: 'cannot_complete', reasonId: other.id });
    expect(noNote.status).toBe(400);

    const unavailable = reasons.find((r) => r.code === 'customer_unavailable')!;
    const res = await step(installJobId, { step: 'cannot_complete', reasonId: unavailable.id, note: 'Gate locked' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('scheduled');

    const assignment = await pg.query(`SELECT is_active FROM job_assignments WHERE job_id = $1`, [installJobId]);
    expect(assignment.rows.every((r: { is_active: boolean }) => !r.is_active)).toBe(true);
    const alerts = await pg.query(`SELECT 1 FROM notifications WHERE job_id = $1 AND event_type = 'job_returned_to_office'`, [installJobId]);
    expect(alerts.rowCount).toBeGreaterThan(0);

    const mine = await request(app.getHttpServer()).get('/technician/my-jobs').set(...bearer(tokenA));
    expect(mine.body.current).toBeNull();
  });

  // ------------------------------------------------------------------- photos

  it('stores a photo once, even when it is resent', async () => {
    const clientPhotoId = `photo-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post(`/technician/my-jobs/${complaintJobId}/photos`)
        .set(...bearer(tokenA))
        .field('clientPhotoId', clientPhotoId)
        .attach('photo', Buffer.from('jpeg-bytes'), { filename: 'p.jpg', contentType: 'image/jpeg' });

    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.duplicate).toBe(false);
    const row = await pg.query<{ storage_key: string }>(`SELECT storage_key FROM job_photos WHERE client_photo_id = $1`, [clientPhotoId]);
    const stored = await fs.readFile(path.join(photoDir, ...row.rows[0].storage_key.split('/')));
    expect(stored.toString()).toBe('jpeg-bytes');

    expect((await send()).body.duplicate).toBe(true);

    const notAnImage = await request(app.getHttpServer())
      .post(`/technician/my-jobs/${complaintJobId}/photos`)
      .set(...bearer(tokenA))
      .field('clientPhotoId', `photo-${randomUUID()}`)
      .attach('photo', Buffer.from('x'), { filename: 'p.pdf', contentType: 'application/pdf' });
    expect(notAnImage.status).toBe(400);
  });

  it('sends photos to the Google Drive folder of their job when Drive is set up', async () => {
    process.env.GOOGLE_DRIVE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_DRIVE_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_DRIVE_REFRESH_TOKEN = 'refresh-token';
    process.env.API_PUBLIC_URL = 'https://api.example.com';
    const realFetch = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    let uploadFails = false;
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'access', expires_in: 3600 });
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?q=')) return json({ files: [] });
      if (url === 'https://www.googleapis.com/drive/v3/files?fields=id') {
        const name = JSON.parse(String(init?.body)).name as string;
        return json({ id: name === 'CoolDesk Photos' ? 'root-folder' : 'job-folder' });
      }
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
        return uploadFails ? new Response('down', { status: 503 }) : json({ id: 'drive-file-1' });
      }
      if (url === 'https://www.googleapis.com/drive/v3/files/drive-file-1?alt=media') {
        return new Response(Buffer.from('jpeg-bytes'), { status: 200 });
      }
      return realFetch(input, init);
    });
    try {
      const clientPhotoId = `photo-${randomUUID()}`;
      const ok = await request(app.getHttpServer())
        .post(`/technician/my-jobs/${complaintJobId}/photos`)
        .set(...bearer(tokenA))
        .field('clientPhotoId', clientPhotoId)
        .attach('photo', Buffer.from('jpeg-bytes'), { filename: 'p.jpg', contentType: 'image/jpeg' });
      expect(ok.status).toBe(201);
      const row = await pg.query<{ storage_key: string }>(`SELECT storage_key FROM job_photos WHERE client_photo_id = $1`, [clientPhotoId]);
      expect(row.rows[0].storage_key).toBe('gdrive:drive-file-1');

      // One "CoolDesk Photos" folder, then a folder for the job tagged with its id; the photo goes inside it.
      const folders = calls
        .filter((c) => c.url === 'https://www.googleapis.com/drive/v3/files?fields=id')
        .map((c) => JSON.parse(String(c.init?.body)));
      expect(folders[0]).toMatchObject({ name: 'CoolDesk Photos', appProperties: { cooldeskRoot: 'photos' } });
      expect(folders[1]).toMatchObject({ parents: ['root-folder'], appProperties: { cooldeskJobId: complaintJobId } });
      expect(folders[1].name).toMatch(/^\d{4}-\d{2}-\d{2} .+ \(complaint\)$/);
      const upload = calls.find((c) => c.url.startsWith('https://www.googleapis.com/upload/'));
      expect(String((upload?.init?.body as Buffer).toString())).toContain('"parents":["job-folder"]');
      expect((upload?.init?.headers as Record<string, string>).Authorization).toBe('Bearer access');

      // A failed upload stores nothing, so the phone sends the photo again later.
      uploadFails = true;
      const failedId = `photo-${randomUUID()}`;
      const failed = await request(app.getHttpServer())
        .post(`/technician/my-jobs/${complaintJobId}/photos`)
        .set(...bearer(tokenA))
        .field('clientPhotoId', failedId)
        .attach('photo', Buffer.from('jpeg-bytes'), { filename: 'p.jpg', contentType: 'image/jpeg' });
      expect(failed.status).toBe(500);
      const none = await pg.query(`SELECT 1 FROM job_photos WHERE client_photo_id = $1`, [failedId]);
      expect(none.rowCount).toBe(0);
      // The job folder was found once and reused, not created again.
      expect(calls.filter((c) => c.url === 'https://www.googleapis.com/drive/v3/files?fields=id')).toHaveLength(2);

      // The office gets a lasting signed link on this API for Drive photos; disk ones get no link.
      const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
      const listed = await request(app.getHttpServer())
        .get(`/office/jobs/${complaintJobId}/photos`)
        .set(...bearer(staff.body.accessToken));
      expect(listed.status).toBe(200);
      const inDrive = listed.body.find((p: { id: string }) => p.id === ok.body.id);
      expect(inDrive.technicianName).toBe('tech-a');
      expect(inDrive.url).toMatch(new RegExp(`^https://api\\.example\\.com/photos/${ok.body.id}\\?sig=[0-9a-f]{64}$`));
      expect(inDrive.thumbnailUrl).toBe(inDrive.url);
      expect(listed.body.some((p: { url: string | null }) => p.url === null)).toBe(true);

      // The link shows the image without a login; a tampered one does not.
      const path = new URL(inDrive.url).pathname + new URL(inDrive.url).search;
      const image = await request(app.getHttpServer()).get(path);
      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/jpeg');
      expect(image.headers['cache-control']).toBe('private, max-age=604800, immutable');
      expect(Buffer.from(image.body).toString()).toBe('jpeg-bytes');
      const tampered = await request(app.getHttpServer()).get(path.replace(/sig=[0-9a-f]{64}/, `sig=${'0'.repeat(64)}`));
      expect(tampered.status).toBe(403);
    } finally {
      fetchMock.mockRestore();
      delete process.env.GOOGLE_DRIVE_CLIENT_ID;
      delete process.env.GOOGLE_DRIVE_CLIENT_SECRET;
      delete process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
      delete process.env.API_PUBLIC_URL;
    }
  });

  it('shows job photos only to the office of the same company', async () => {
    const asTechnician = await request(app.getHttpServer())
      .get(`/office/jobs/${complaintJobId}/photos`)
      .set(...bearer(tokenA));
    expect(asTechnician.status).toBe(403);

    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const unknownJob = await request(app.getHttpServer())
      .get(`/office/jobs/${randomUUID()}/photos`)
      .set(...bearer(staff.body.accessToken));
    expect(unknownJob.status).toBe(404);
  });

  it('shows a technician the photos of their own job', async () => {
    const res = await request(app.getHttpServer())
      .get(`/technician/my-jobs/${complaintJobId}/photos`)
      .set(...bearer(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0]).toEqual(expect.objectContaining({ id: expect.any(String), technicianName: expect.any(String) }));
  });

  // ------------------------------------------------------ device, updates, scans

  it('registers a push token and reports app updates', async () => {
    const device = await request(app.getHttpServer())
      .put('/technician/device')
      .set(...bearer(tokenA))
      .send({ deviceId: 'device-tech-a', deviceLabel: 'Samsung A14', fcmToken: 'fcm-token-1', appVersion: '1.0.0' });
    expect(device.body.ok).toBe(true);

    expect((await request(app.getHttpServer()).get('/app/version?versionCode=1')).body).toMatchObject({ latest: null, updateRequired: false });

    await pg.query(`INSERT INTO app_releases (version_code, version_name, min_supported_code, apk_url) VALUES (5, '1.2.0', 3, 'https://example.com/cooldesk-1.2.0.apk') ON CONFLICT DO NOTHING`);
    const old = await request(app.getHttpServer()).get('/app/version?versionCode=2');
    expect(old.body).toMatchObject({ updateAvailable: true, updateRequired: true });
    expect(old.body.latest.apkUrl).toContain('cooldesk-1.2.0.apk');
    const current = await request(app.getHttpServer()).get('/app/version?versionCode=5');
    expect(current.body).toMatchObject({ updateAvailable: false, updateRequired: false });
    await pg.query(`DELETE FROM app_releases WHERE version_code = 5`);
  });

  it('lets only office staff run the maintenance scan', async () => {
    expect((await request(app.getHttpServer()).post('/internal/technician/maintenance').set(...bearer(tokenA))).status).toBe(403);
    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const res = await request(app.getHttpServer()).post('/internal/technician/maintenance').set(...bearer(staff.body.accessToken));
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('purgedLocations');
  });
});
