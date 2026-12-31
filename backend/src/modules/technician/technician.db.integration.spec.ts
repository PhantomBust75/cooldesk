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

  // ------------------------------------------------------------- working hours

  it('lets the office enter working hours and days off, one at a time or as a CSV', async () => {
    const path = `/office/technicians/${techB.id}/work-hours`;
    expect((await request(app.getHttpServer()).get(path).set(...bearer(tokenA))).status).toBe(403);

    const staff = await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password });
    const office = bearer(staff.body.accessToken);
    expect((await request(app.getHttpServer()).get(path).set(...office)).body).toEqual({ days: [] });

    const week = [
      { weekday: 1, isDayOff: false, startTime: '09:00', endTime: '18:00' },
      { weekday: 5, isDayOff: true, startTime: null, endTime: null },
    ];
    const saved = await request(app.getHttpServer()).put(path).set(...office).send({ days: week });
    expect(saved.status).toBe(200);
    expect(saved.body.days).toEqual(week);

    const backwards = await request(app.getHttpServer())
      .put(path)
      .set(...office)
      .send({ days: [{ weekday: 2, isDayOff: false, startTime: '18:00', endTime: '09:00' }] });
    expect(backwards.status).toBe(400);
    expect(backwards.body.message).toBe('Tuesday: the end time must be after the start time.');
    expect((await request(app.getHttpServer()).put(`/office/technicians/${randomUUID()}/work-hours`).set(...office).send({ days: [] })).status).toBe(404);

    // One bad line and nothing is saved; the reply lists the line.
    const bad = await request(app.getHttpServer())
      .post('/office/technicians/work-hours/import')
      .set(...office)
      .send({ csv: `email,weekday,start,end,day_off\n${techB.email},Mon,10:00,19:00,no\nnobody@example.com,Tue,09:00,18:00,no\n` });
    expect(bad.status).toBe(400);
    expect(bad.body.errors).toEqual([{ line: 3, message: 'No technician has the email nobody@example.com.' }]);
    expect((await request(app.getHttpServer()).get(path).set(...office)).body.days[0].startTime).toBe('09:00');

    // A good file changes only the days it lists.
    const good = await request(app.getHttpServer())
      .post('/office/technicians/work-hours/import')
      .set(...office)
      .send({ csv: `email,weekday,start,end,day_off\n${techB.email.toUpperCase()},Mon,10:00,19:00,no\n${techB.email},Sun,,,yes\n` });
    expect(good.status).toBe(201);
    expect(good.body).toEqual({ technicians: 1, days: 2 });
    expect((await request(app.getHttpServer()).get(path).set(...office)).body.days).toEqual([
      { weekday: 0, isDayOff: true, startTime: null, endTime: null },
      { weekday: 1, isDayOff: false, startTime: '10:00', endTime: '19:00' },
      { weekday: 5, isDayOff: true, startTime: null, endTime: null },
    ]);
    await pg.query(`DELETE FROM technician_work_hours WHERE technician_id = $1`, [techB.id]);
  });

  // ------------------------------------------------- routing part 2: tasks and pin

  let officeToken = '';
  let taskA = '';
  let taskB = '';
  async function officeAuth(): Promise<[string, string]> {
    if (!officeToken) {
      officeToken = (await request(app.getHttpServer()).post('/auth/login').send({ email: staffEmail, password })).body.accessToken;
    }
    return bearer(officeToken);
  }
  async function putPlan(jobId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer()).put(`/office/jobs/${jobId}/plan`).set(...(await officeAuth())).send(body);
  }

  it('keeps a task catalog the office can add to, edit and retire', async () => {
    expect((await request(app.getHttpServer()).get('/office/task-types').set(...bearer(tokenA))).status).toBe(403);
    const office = await officeAuth();

    const created = await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: '  AC installation ', standardMinutes: 120 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'AC installation', standardMinutes: 120, isActive: true });

    const dup = await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: 'ac INSTALLATION', standardMinutes: 60 });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe('A task called "ac INSTALLATION" already exists.');

    const edited = await request(app.getHttpServer()).patch(`/office/task-types/${created.body.id}`).set(...office).send({ standardMinutes: 150 });
    expect(edited.status).toBe(200);
    expect(edited.body.standardMinutes).toBe(150);

    await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: 'Gas refill', standardMinutes: 45 });
    const retired = await request(app.getHttpServer()).patch(`/office/task-types/${created.body.id}`).set(...office).send({ isActive: false });
    expect(retired.body.isActive).toBe(false);

    const list = await request(app.getHttpServer()).get('/office/task-types').set(...office);
    const names = (list.body as { name: string }[]).map((t) => t.name);
    expect(names.indexOf('AC installation')).toBeGreaterThan(names.indexOf('Gas refill'));
  });

  it('sets tasks and a pin on an open job, counting a task picked twice', async () => {
    const office = await officeAuth();
    taskA = (await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: 'Split AC install', standardMinutes: 120 })).body.id;
    taskB = (await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: 'Gas top-up', standardMinutes: 45 })).body.id;
    const jobId = await createJob('installation', techA.id, 30);

    const saved = await putPlan(jobId, { latitude: 24.8138, longitude: 67.03, taskTypeIds: [taskA, taskA, taskB] });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ latitude: 24.8138, longitude: 67.03, expectedMinutes: 285 });
    expect(saved.body.tasks).toHaveLength(3);
    expect((await request(app.getHttpServer()).get(`/office/jobs/${jobId}/plan`).set(...office)).body).toEqual(saved.body);
  });

  it('keeps the minutes a job had when its tasks were set (TSK-04)', async () => {
    const jobId = await createJob('installation', techA.id, 30);
    expect((await putPlan(jobId, { latitude: null, longitude: null, taskTypeIds: [taskA] })).body.expectedMinutes).toBe(120);
    await request(app.getHttpServer()).patch(`/office/task-types/${taskA}`).set(...(await officeAuth())).send({ standardMinutes: 200 });

    const saved = await putPlan(jobId, { latitude: null, longitude: null, taskTypeIds: [taskA, taskB] });
    expect(saved.body.expectedMinutes).toBe(165);
    expect((saved.body.tasks as { taskTypeId: string; standardMinutes: number }[]).find((t) => t.taskTypeId === taskA)?.standardMinutes).toBe(120);
  });

  it('keeps a retired task on a job but refuses to add it again', async () => {
    const keep = await createJob('complaint', techA.id, 30);
    expect((await putPlan(keep, { latitude: null, longitude: null, taskTypeIds: [taskB] })).status).toBe(200);
    await request(app.getHttpServer()).patch(`/office/task-types/${taskB}`).set(...(await officeAuth())).send({ isActive: false });

    const again = await putPlan(keep, { latitude: null, longitude: null, taskTypeIds: [taskB] });
    expect(again.status).toBe(200);
    expect(again.body.tasks).toHaveLength(1);

    const other = await createJob('complaint', techA.id, 30);
    const refused = await putPlan(other, { latitude: null, longitude: null, taskTypeIds: [taskB] });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe('"Gas top-up" is retired, so it cannot be added to jobs.');
  });

  it('counts Google calls and stops at the cap', async () => {
    const { GoogleUsageService } = await import('../../shared/google-usage.service');
    const usage = app.get(GoogleUsageService);
    try {
      expect(await usage.reserve('geocode', 1, 2)).toBe(true);
      expect(await usage.reserve('geocode', 1, 2)).toBe(true);
      expect(await usage.reserve('geocode', 1, 2)).toBe(false);
    } finally {
      await pg.query('DELETE FROM google_api_usage');
    }
  });

  it('reports address search as off without a key', async () => {
    const office = await officeAuth();
    const status = await request(app.getHttpServer()).get('/office/address-search/status').set(...office);
    expect(status.body).toEqual({ available: false, reason: 'no_key' });
    expect((await request(app.getHttpServer()).get('/office/address-search?q=Clifton').set(...office)).status).toBe(503);
    expect((await request(app.getHttpServer()).get('/office/address-search?q=ab').set(...office)).status).toBe(400);
    expect((await request(app.getHttpServer()).get('/office/address-search?q=Clifton').set(...bearer(tokenA))).status).toBe(403);
  });

  it('creates a job with its pin and tasks in one go', async () => {
    const office = await officeAuth();
    const taskC = (await request(app.getHttpServer()).post('/office/task-types').set(...office).send({ name: 'Filter clean', standardMinutes: 30 })).body.id;
    const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const base = {
      type: 'complaint',
      source: 'direct',
      brandId: brand.rows[0].id,
      customerName: 'TEST Pin job',
      phone: '03001234567',
      address: 'House 5, Clifton, Karachi',
    };

    const created = await request(app.getHttpServer())
      .post('/jobs')
      .set(...office)
      .send({ ...base, latitude: 24.8138, longitude: 67.03, taskTypeIds: [taskA, taskC] });
    expect(created.status).toBe(201);
    const plan = await request(app.getHttpServer()).get(`/office/jobs/${created.body.id}/plan`).set(...office);
    expect(plan.body).toMatchObject({ latitude: 24.8138, longitude: 67.03, expectedMinutes: 200 + 30 }); // taskA's catalog minutes were raised to 200 by the TSK-04 test above

    const refused = await request(app.getHttpServer())
      .post('/jobs')
      .set(...office)
      .send({ ...base, customerName: 'TEST Rolled back job', taskTypeIds: [taskB] });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe('"Gas top-up" is retired, so it cannot be added to jobs.');
    const gone = await pg.query(`SELECT 1 FROM jobs WHERE organization_id = $1 AND customer_name = 'TEST Rolled back job'`, [orgId]);
    expect(gone.rows).toHaveLength(0);
  });

  it('refuses half pins and changes to closed jobs', async () => {
    const jobId = await createJob('complaint', techA.id, 30);
    expect((await putPlan(jobId, { latitude: 24.8, longitude: null, taskTypeIds: [] })).status).toBe(400);

    await putPlan(jobId, { latitude: 24.8, longitude: 67.0, taskTypeIds: [taskA] });
    const cleared = await putPlan(jobId, { latitude: null, longitude: null, taskTypeIds: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ latitude: null, longitude: null, expectedMinutes: null, tasks: [] });

    await pg.query(`UPDATE jobs SET status = 'resolved' WHERE id = $1`, [jobId]);
    const closed = await putPlan(jobId, { latitude: null, longitude: null, taskTypeIds: [] });
    expect(closed.status).toBe(409);
    expect(closed.body.message).toBe('This job is closed, so its tasks and pin can no longer change.');
    expect((await putPlan(randomUUID(), { latitude: null, longitude: null, taskTypeIds: [] })).status).toBe(404);
  });

  describe('routing part 3: queue order', () => {
    it('lists the queue in the office\'s order, not assignment order', async () => {
      const tech = await createUser('queue-tech', 'technician');
      const j1 = await createJob('complaint', tech.id, 30);
      const j2 = await createJob('complaint', tech.id, 30);
      const j3 = await createJob('complaint', tech.id, 30);
      // The office reordered: j3 first, then j1, then j2.
      const positions: Array<[string, number]> = [[j3, 1], [j1, 2], [j2, 3]];
      for (const [jobId, position] of positions) {
        await pg.query(
          `UPDATE job_assignments SET queue_position = $1, queue_date = CURRENT_DATE WHERE job_id = $2 AND is_active = TRUE`,
          [position, jobId],
        );
      }
      const token = (await login(tech.email)).body.accessToken as string;
      const jobs = await request(app.getHttpServer()).get('/technician/my-jobs').set(...bearer(token));
      expect(jobs.status).toBe(200);
      expect(jobs.body.current.id).toBe(j3);
      expect(jobs.body.queue.map((j: { id: string }) => j.id)).toEqual([j1, j2]);
    });
  });

  describe('routing part 3: suggestions', () => {
    afterAll(async () => {
      // The push suite's claim batch is shared across orgs: leave no unsent alerts behind.
      await pg.query(`UPDATE notifications SET pushed_at = NOW() WHERE organization_id = $1 AND pushed_at IS NULL`, [orgId]);
    });

    const FAR = { latitude: 31.46, longitude: 74.26 };   // ~12 km from PIN
    let idleTech: { id: string; email: string };
    let busyTech: { id: string; email: string };
    let pinnedJobId = '';

    async function giveHoursToday(technicianId: string, start = '00:00', end = '23:59') {
      await pg.query(
        `INSERT INTO technician_work_hours (technician_id, organization_id, weekday, start_time, end_time, is_day_off)
         VALUES ($1, $2, EXTRACT(DOW FROM (NOW() AT TIME ZONE 'Asia/Karachi'))::int, $3, $4, FALSE)
         ON CONFLICT (technician_id, weekday) DO UPDATE SET start_time = $3, end_time = $4, is_day_off = FALSE`,
        [technicianId, orgId, start, end],
      );
    }

    async function openShiftWithLocation(technicianId: string, where: { latitude: number; longitude: number }) {
      const shift = await pg.query<{ id: string }>(
        `INSERT INTO technician_shifts (organization_id, technician_id) VALUES ($1, $2) RETURNING id`,
        [orgId, technicianId],
      );
      await pg.query(
        `INSERT INTO technician_last_location (technician_id, organization_id, shift_id, latitude, longitude, recorded_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (technician_id) DO UPDATE SET shift_id = $3, latitude = $4, longitude = $5, recorded_at = NOW()`,
        [technicianId, orgId, shift.rows[0].id, where.latitude, where.longitude],
      );
      return shift.rows[0].id;
    }

    async function createWaitingJob(expectedMinutes: number | null, pin: { latitude: number; longitude: number } | null) {
      const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
      const vcid = await pg.query<{ id: string }>(`SELECT id FROM virtual_customers WHERE organization_id = $1 LIMIT 1`, [orgId]);
      const job = await pg.query<{ id: string }>(
        `INSERT INTO jobs (organization_id, type, status, brand_id, source, vcid, customer_name, address, phone,
                           latitude, longitude, expected_minutes)
         VALUES ($1, 'complaint', 'pending_schedule', $2, 'direct', $3, 'TEST Suggest', 'House 2, Lahore', '03000000000',
                 $4, $5, $6) RETURNING id`,
        [orgId, brand.rows[0].id, vcid.rows[0].id, pin?.latitude ?? null, pin?.longitude ?? null, expectedMinutes],
      );
      if (expectedMinutes !== null) {
        await pg.query(
          `INSERT INTO job_tasks (organization_id, job_id, name, standard_minutes) VALUES ($1, $2, 'Suggest task', $3)`,
          [orgId, job.rows[0].id, expectedMinutes],
        );
      }
      return job.rows[0].id;
    }

    async function getSuggestions(jobId: string) {
      return request(app.getHttpServer()).get(`/office/jobs/${jobId}/suggestions`).set(...(await officeAuth()));
    }

    it('says why when nobody qualifies, step by step', async () => {
      idleTech = await createUser('suggest-idle', 'technician');
      busyTech = await createUser('suggest-busy', 'technician');
      // Everyone else in this suite stops counting: end their shifts and take their hours away.
      await pg.query(`UPDATE technician_shifts SET ended_at = NOW() WHERE organization_id = $1 AND ended_at IS NULL`, [orgId]);
      await pg.query(`DELETE FROM technician_work_hours WHERE organization_id = $1`, [orgId]);

      pinnedJobId = await createWaitingJob(60, PIN);
      const unpinned = await createWaitingJob(60, null);
      expect((await getSuggestions(unpinned)).body).toEqual({ available: false, reason: 'no_pin' });
      const taskless = await createWaitingJob(null, PIN);
      expect((await getSuggestions(taskless)).body).toEqual({ available: false, reason: 'no_tasks' });
      const tomorrow = await createWaitingJob(60, PIN);
      await pg.query(`UPDATE jobs SET scheduled_at = NOW() + interval '2 days' WHERE id = $1`, [tomorrow]);
      expect((await getSuggestions(tomorrow)).body).toEqual({ available: false, reason: 'not_today' });

      expect((await getSuggestions(pinnedJobId)).body).toEqual({ available: false, reason: 'no_hours_today' });
      await giveHoursToday(idleTech.id);
      await giveHoursToday(busyTech.id);
      expect((await getSuggestions(pinnedJobId)).body).toEqual({ available: false, reason: 'nobody_on_shift' });
    }, 20000);

    it('does not count a location left over from a closed shift', async () => {
      const oldShift = await openShiftWithLocation(idleTech.id, PIN);
      await pg.query(`UPDATE technician_shifts SET ended_at = NOW() WHERE id = $1`, [oldShift]);
      await pg.query(`INSERT INTO technician_shifts (organization_id, technician_id) VALUES ($1, $2)`, [orgId, idleTech.id]);
      expect((await getSuggestions(pinnedJobId)).body).toEqual({ available: false, reason: 'nobody_reporting' });
      await pg.query(`UPDATE technician_shifts SET ended_at = NOW() WHERE technician_id = $1 AND ended_at IS NULL`, [idleTech.id]);
    });

    it('ranks the idle technician above the one with a queued job, with travel and free-at', async () => {
      await openShiftWithLocation(idleTech.id, FAR);
      await openShiftWithLocation(busyTech.id, PIN);
      const busyJob = await createJob('complaint', busyTech.id, 90);
      await pg.query(
        `UPDATE job_assignments SET queue_position = 1, queue_date = (NOW() AT TIME ZONE 'Asia/Karachi')::date
         WHERE job_id = $1 AND is_active = TRUE`,
        [busyJob],
      );

      const first = await getSuggestions(pinnedJobId);
      expect(first.status).toBe(200);
      expect(first.body.available).toBe(true);
      expect(first.body.estimated).toBe(true); // no Google key locally
      const [top, second] = first.body.suggestions;
      // busyTech is AT the pin but busy for 90 min; idleTech is ~12 km away and free now.
      expect(top.technicianId).toBe(idleTech.id);
      expect(top).toMatchObject({ rank: 1, busy: false, queueLength: 0, lateByMinutes: null, estimated: true });
      expect(top.travelMinutes).toBeGreaterThan(10);
      expect(second.technicianId).toBe(busyTech.id);
      expect(second).toMatchObject({ rank: 2, busy: true, queueLength: 0, travelMinutes: 0 });
      expect(Date.parse(second.freeAt) - Date.parse(first.body.computedAt)).toBeGreaterThanOrEqual(89 * 60_000);

      // Within 60 seconds the same answer comes back from the cache.
      const again = await getSuggestions(pinnedJobId);
      expect(again.body.computedAt).toBe(first.body.computedAt);
    });

    it('is for office staff only', async () => {
      expect((await request(app.getHttpServer()).get(`/office/jobs/${pinnedJobId}/suggestions`).set(...bearer(tokenA))).status).toBe(403);
      expect((await getSuggestions(randomUUID())).status).toBe(404);
    });

    async function approve(jobId: string, technicianId: string) {
      return request(app.getHttpServer())
        .post(`/office/jobs/${jobId}/approve-suggestion`)
        .set(...(await officeAuth()))
        .send({ technicianId });
    }

    it('approving the top suggestion queues the job without a booked time', async () => {
      await getSuggestions(pinnedJobId); // refresh the cache so the approval counts as suggested
      const res = await approve(pinnedJobId, idleTech.id);
      expect(res.status).toBe(201);
      const job = await pg.query<{ status: string; technician_id: string; scheduled_at: Date | null }>(
        `SELECT status, technician_id, scheduled_at FROM jobs WHERE id = $1`,
        [pinnedJobId],
      );
      expect(job.rows[0]).toMatchObject({ status: 'assigned', technician_id: idleTech.id, scheduled_at: null });
      const ja = await pg.query<{ queue_position: number; queue_date: string }>(
        `SELECT queue_position, queue_date::text AS queue_date FROM job_assignments WHERE job_id = $1 AND is_active = TRUE`,
        [pinnedJobId],
      );
      expect(ja.rows[0].queue_position).toBe(1);
      expect(ja.rows[0].queue_date).toBe(
        (await pg.query<{ d: string }>(`SELECT (NOW() AT TIME ZONE 'Asia/Karachi')::date::text AS d`)).rows[0].d,
      );
      const tl = await pg.query<{ new_value: { rank: number } }>(
        `SELECT new_value FROM job_timeline WHERE job_id = $1 AND event_type = 'assignment_suggested'`,
        [pinnedJobId],
      );
      expect(tl.rows).toHaveLength(1);
      expect(tl.rows[0].new_value.rank).toBe(1);
      const alert = await pg.query(
        `SELECT 1 FROM notifications WHERE job_id = $1 AND event_type = 'job_assigned' AND recipient_user_id = $2`,
        [pinnedJobId, idleTech.id],
      );
      expect(alert.rows).toHaveLength(1);
    });

    it('a second approval meets a friendly conflict, not a crash', async () => {
      const res = await approve(pinnedJobId, busyTech.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This job was just assigned. Reload to see it.');
    });

    it('queues at the end of the day for a busy technician', async () => {
      const jobB = await createWaitingJob(45, PIN);
      expect((await approve(jobB, busyTech.id)).status).toBe(201);
      const ja = await pg.query<{ queue_position: number }>(
        `SELECT queue_position FROM job_assignments WHERE job_id = $1 AND is_active = TRUE`,
        [jobB],
      );
      expect(ja.rows[0].queue_position).toBe(2); // behind the busy job at position 1
    });

    it('assigning outside the suggestions writes an override, even after the pin is gone', async () => {
      const jobC = await createWaitingJob(30, PIN);
      await getSuggestions(jobC);
      await pg.query(`UPDATE jobs SET latitude = NULL, longitude = NULL WHERE id = $1`, [jobC]);
      const outsider = await createUser('suggest-outsider', 'technician');
      expect((await approve(jobC, outsider.id)).status).toBe(201);
      const tl = await pg.query<{ previous_value: { suggested: unknown[] } | null; new_value: { technicianId: string } }>(
        `SELECT previous_value, new_value FROM job_timeline WHERE job_id = $1 AND event_type = 'assignment_override'`,
        [jobC],
      );
      expect(tl.rows).toHaveLength(1);
      expect(tl.rows[0].new_value).toEqual({ technicianId: outsider.id });
      expect(Array.isArray(tl.rows[0].previous_value?.suggested)).toBe(true);
    });

    it('approving a revisit moves both assignment tables and keeps no booked time', async () => {
      const jobR = await createWaitingJob(60, PIN);
      await pg.query(`UPDATE jobs SET status = 'needs_revisit' WHERE id = $1`, [jobR]);
      const rev = await pg.query<{ id: string }>(
        `INSERT INTO revisits (organization_id, job_id, sequence_number, reason) VALUES ($1, $2, 1, 'issue_recurring') RETURNING id`,
        [orgId, jobR],
      );
      await pg.query(
        `INSERT INTO notifications (organization_id, event_type, job_id, recipient_user_id, payload)
         VALUES ($1, 'revisit_pending_scheduling', $2, $3, '{}'::jsonb)`,
        [orgId, jobR, idleTech.id],
      );
      expect((await approve(jobR, idleTech.id)).status).toBe(201);
      const job = await pg.query<{ status: string; scheduled_at: Date | null }>(`SELECT status, scheduled_at FROM jobs WHERE id = $1`, [jobR]);
      expect(job.rows[0]).toMatchObject({ status: 'revisit_scheduled', scheduled_at: null });
      const revRow = await pg.query<{ scheduled_at: Date | null }>(`SELECT scheduled_at FROM revisits WHERE id = $1`, [rev.rows[0].id]);
      expect(revRow.rows[0].scheduled_at).toBeNull();
      const ra = await pg.query<{ technician_id: string }>(
        `SELECT technician_id FROM revisit_assignments WHERE revisit_id = $1 AND is_active = TRUE`,
        [rev.rows[0].id],
      );
      expect(ra.rows[0].technician_id).toBe(idleTech.id);
      const ja = await pg.query<{ technician_id: string }>(
        `SELECT technician_id FROM job_assignments WHERE job_id = $1 AND is_active = TRUE`,
        [jobR],
      );
      expect(ja.rows[0].technician_id).toBe(idleTech.id); // the gap revisits used to leave open
      const note = await pg.query(`SELECT 1 FROM notifications WHERE job_id = $1 AND event_type = 'revisit_pending_scheduling'`, [jobR]);
      expect(note.rows).toHaveLength(0);
    });

    it('the pending list carries pins, expected time and revisit rows', async () => {
      const jobP = await createWaitingJob(75, PIN);
      const jobRev = await createWaitingJob(60, PIN);
      await pg.query(`UPDATE jobs SET status = 'needs_revisit' WHERE id = $1`, [jobRev]);
      const res = await request(app.getHttpServer()).get('/office/jobs/pending-schedule').set(...(await officeAuth()));
      expect(res.status).toBe(200);
      const rows = res.body as Array<Record<string, unknown>>;
      const p = rows.find((r) => r.id === jobP);
      expect(p).toMatchObject({ latitude: PIN.latitude, longitude: PIN.longitude, expected_minutes: 75, has_tasks: true, is_revisit: false });
      const r = rows.find((r2) => r2.id === jobRev);
      expect(r).toMatchObject({ is_revisit: true });
    });

    let qTech: { id: string; email: string };
    let qJobs: string[] = [];

    async function getQueue(technicianId: string) {
      return request(app.getHttpServer()).get(`/office/technicians/${technicianId}/queue`).set(...(await officeAuth()));
    }
    async function reorder(technicianId: string, jobId: string, direction: 'up' | 'down') {
      return request(app.getHttpServer())
        .post(`/office/technicians/${technicianId}/queue/reorder`)
        .set(...(await officeAuth()))
        .send({ jobId, direction });
    }
    async function queueMove(jobId: string, technicianId: string) {
      return request(app.getHttpServer())
        .post(`/office/jobs/${jobId}/queue-move`)
        .set(...(await officeAuth()))
        .send({ technicianId });
    }

    it('shows the queue in order with estimated times that only move forward', async () => {
      qTech = await createUser('queue-view-tech', 'technician');
      await giveHoursToday(qTech.id);
      await openShiftWithLocation(qTech.id, PIN);
      qJobs = [];
      for (const mins of [60, 45, 30]) {
        qJobs.push(await createJob('complaint', qTech.id, mins));
      }
      for (let i = 0; i < 3; i++) {
        await pg.query(
          `UPDATE job_assignments SET queue_position = $2, queue_date = (NOW() AT TIME ZONE 'Asia/Karachi')::date
           WHERE job_id = $1 AND is_active = TRUE`,
          [qJobs[i], i + 1],
        );
      }
      const res = await getQueue(qTech.id);
      expect(res.status).toBe(200);
      expect(res.body.technician.id).toBe(qTech.id);
      expect(res.body.onShift).toBe(true);
      expect(res.body.estimated).toBe(true); // no Google key locally
      expect(res.body.current.jobId).toBe(qJobs[0]);
      expect(res.body.queue.map((q: { jobId: string }) => q.jobId)).toEqual([qJobs[1], qJobs[2]]);
      const [q1, q2] = res.body.queue;
      expect(Date.parse(q1.estimatedStart)).toBeGreaterThanOrEqual(Date.parse(res.body.current.estimatedFinish));
      expect(Date.parse(q2.estimatedStart)).toBeGreaterThanOrEqual(Date.parse(q1.estimatedFinish));
      expect(q1.expectedMinutes).toBe(45);
      expect(res.body.current.overrunsShift).toBe(false);
      expect(res.body.earlier).toEqual([]);
    });

    it('flags a job that will not fit inside the working hours', async () => {
      const longTech = await createUser('queue-overrun', 'technician');
      const soon = (await pg.query<{ t: string }>(
        `SELECT to_char((NOW() AT TIME ZONE 'Asia/Karachi') + interval '60 minutes', 'HH24:MI') AS t`,
      )).rows[0].t;
      await giveHoursToday(longTech.id, '00:00', soon);
      await openShiftWithLocation(longTech.id, PIN);
      const longJob = await createJob('complaint', longTech.id, 600);
      await pg.query(
        `UPDATE job_assignments SET queue_position = 1, queue_date = (NOW() AT TIME ZONE 'Asia/Karachi')::date
         WHERE job_id = $1 AND is_active = TRUE`,
        [longJob],
      );
      const res = await getQueue(longTech.id);
      expect(res.status).toBe(200);
      expect(res.body.current.overrunsShift).toBe(true);
    });

    it('reorders a queued job down and records it on the timeline', async () => {
      expect((await reorder(qTech.id, qJobs[1], 'down')).status).toBe(201);
      const res = await getQueue(qTech.id);
      expect(res.body.queue.map((q: { jobId: string }) => q.jobId)).toEqual([qJobs[2], qJobs[1]]);
      const tl = await pg.query(`SELECT 1 FROM job_timeline WHERE job_id = $1 AND event_type = 'queue_reordered'`, [qJobs[1]]);
      expect(tl.rows).toHaveLength(1);
    });

    it('a stale reorder is refused with a reload message', async () => {
      const res = await reorder(qTech.id, randomUUID(), 'up');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('The queue changed, reload.');
    });

    it('refuses to move a job that is in progress', async () => {
      await pg.query(`UPDATE jobs SET status = 'in_process' WHERE id = $1`, [qJobs[1]]);
      const res = await queueMove(qJobs[1], qTech.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This job is in progress.');
      await pg.query(`UPDATE jobs SET status = 'assigned' WHERE id = $1`, [qJobs[1]]);
    });

    it('moves a queued job to another technician with both alerts', async () => {
      const taker = await createUser('queue-taker', 'technician');
      expect((await queueMove(qJobs[2], taker.id)).status).toBe(201);
      const old = await pg.query(`SELECT 1 FROM job_assignments WHERE job_id = $1 AND technician_id = $2 AND is_active = TRUE`, [qJobs[2], qTech.id]);
      expect(old.rows).toHaveLength(0);
      const now = await pg.query<{ queue_position: number; queue_date: string }>(
        `SELECT queue_position, queue_date::text AS queue_date FROM job_assignments WHERE job_id = $1 AND is_active = TRUE AND technician_id = $2`,
        [qJobs[2], taker.id],
      );
      expect(now.rows[0].queue_position).toBe(1);
      const changed = await pg.query(`SELECT 1 FROM notifications WHERE job_id = $1 AND event_type = 'job_changed' AND recipient_user_id = $2`, [qJobs[2], qTech.id]);
      expect(changed.rows).toHaveLength(1);
      const assigned = await pg.query(`SELECT 1 FROM notifications WHERE job_id = $1 AND event_type = 'job_assigned' AND recipient_user_id = $2`, [qJobs[2], taker.id]);
      expect(assigned.rows).toHaveLength(1);
      const tl = await pg.query(`SELECT 1 FROM job_timeline WHERE job_id = $1 AND event_type = 'queue_moved'`, [qJobs[2]]);
      expect(tl.rows).toHaveLength(1);
    });

    it('a leftover from an earlier day sits apart until it is brought back into today', async () => {
      const leftover = await createJob('complaint', qTech.id, 30);
      await pg.query(`UPDATE jobs SET scheduled_at = NOW() - interval '1 day' WHERE id = $1`, [leftover]);
      await pg.query(
        `UPDATE job_assignments SET queue_position = 1, queue_date = (NOW() AT TIME ZONE 'Asia/Karachi')::date - 1
         WHERE job_id = $1 AND is_active = TRUE`,
        [leftover],
      );
      let res = await getQueue(qTech.id);
      expect(res.body.earlier.map((q: { jobId: string }) => q.jobId)).toEqual([leftover]);
      expect(res.body.earlier[0].estimatedStart).toBeNull();
      expect(res.body.earlier[0].estimatedFinish).toBeNull();
      expect((await queueMove(leftover, qTech.id)).status).toBe(201);
      res = await getQueue(qTech.id);
      expect(res.body.earlier).toEqual([]);
      expect(res.body.queue.map((q: { jobId: string }) => q.jobId)).toContain(leftover);
    });

    it('refuses the plain schedule flow on a revisit row', async () => {
      const jobR = await createWaitingJob(60, PIN);
      await pg.query(`UPDATE jobs SET status = 'needs_revisit' WHERE id = $1`, [jobR]);
      const res = await request(app.getHttpServer())
        .post(`/office/jobs/${jobR}/schedule`)
        .set(...(await officeAuth()))
        .send({ scheduledAt: new Date().toISOString(), expectedVersion: 1 });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This complaint needs a revisit. Assign it with Suggest instead.');
      expect((await pg.query<{ status: string }>(`SELECT status FROM jobs WHERE id = $1`, [jobR])).rows[0].status).toBe('needs_revisit');
    });

    it('a legacy assignment still lands in the day queue', async () => {
      const jobL = await createWaitingJob(30, PIN);
      const legacyTech = await createUser('legacy-assign', 'technician');
      const res = await request(app.getHttpServer())
        .post(`/jobs/${jobL}/assign`)
        .set(...(await officeAuth()))
        .send({ technicianId: legacyTech.id });
      expect(res.status).toBe(201);
      const ja = await pg.query<{ queue_position: number; queue_date: string }>(
        `SELECT queue_position, queue_date::text AS queue_date FROM job_assignments WHERE job_id = $1 AND is_active = TRUE`,
        [jobL],
      );
      expect(ja.rows[0].queue_position).toBe(1);
      expect(ja.rows[0].queue_date).toBe(
        (await pg.query<{ d: string }>(`SELECT (NOW() AT TIME ZONE 'Asia/Karachi')::date::text AS d`)).rows[0].d,
      );
    });

    it('moving a revisit takes the revisit assignment along', async () => {
      const jobR2 = await createWaitingJob(45, PIN);
      await pg.query(`UPDATE jobs SET status = 'needs_revisit' WHERE id = $1`, [jobR2]);
      await pg.query(
        `INSERT INTO revisits (organization_id, job_id, sequence_number, reason) VALUES ($1, $2, 1, 'issue_recurring')`,
        [orgId, jobR2],
      );
      expect((await approve(jobR2, idleTech.id)).status).toBe(201);
      const taker2 = await createUser('queue-taker-2', 'technician');
      expect((await queueMove(jobR2, taker2.id)).status).toBe(201);
      const ra = await pg.query<{ technician_id: string }>(
        `SELECT ra.technician_id FROM revisit_assignments ra JOIN revisits r ON r.id = ra.revisit_id
         WHERE r.job_id = $1 AND ra.is_active = TRUE`,
        [jobR2],
      );
      expect(ra.rows).toEqual([{ technician_id: taker2.id }]);
    });

    it('a job booked today but queued yesterday still belongs to today', async () => {
      const jb = await createJob('complaint', qTech.id, 20);
      await pg.query(
        `UPDATE job_assignments SET queue_position = 1, queue_date = (NOW() AT TIME ZONE 'Asia/Karachi')::date - 1
         WHERE job_id = $1 AND is_active = TRUE`,
        [jb],
      );
      const res = await getQueue(qTech.id);
      const todayIds = [res.body.current?.jobId, ...res.body.queue.map((q: { jobId: string }) => q.jobId)];
      expect(todayIds).toContain(jb);
      expect(res.body.earlier.map((q: { jobId: string }) => q.jobId)).not.toContain(jb);
    });

    it('tells the office when a technician ends his last visit of the day', async () => {
      const freeTech = await createUser('free-tech', 'technician');
      const jobOne = await createWaitingJob(30, PIN);
      const jobTwo = await createWaitingJob(30, PIN);
      expect((await approve(jobOne, freeTech.id)).status).toBe(201);
      expect((await approve(jobTwo, freeTech.id)).status).toBe(201);
      const freeToken = (await login(freeTech.email)).body.accessToken as string;

      const config = await request(app.getHttpServer()).get('/technician/config').set(...bearer(freeToken));
      const reason = (config.body.cannotCompleteReasons as Array<{ id: string; code: string }>).find(
        (r) => r.code === 'customer_unavailable',
      )!;

      const finishVisit = async (target: string) => {
        expect((await step(target, { step: 'on_the_way', ...PIN }, freeToken)).status).toBe(201);
        expect((await step(target, { step: 'arrived', ...PIN }, freeToken)).status).toBe(201);
        expect((await step(target, { step: 'work_started', ...PIN }, freeToken)).status).toBe(201);
        expect((await step(target, { step: 'cannot_complete', reasonId: reason.id, note: 'Nobody home' }, freeToken)).status).toBe(201);
      };

      // One visit down, one still queued: he is not free yet.
      await finishVisit(jobOne);
      const early = await pg.query(
        `SELECT 1 FROM notifications
         WHERE organization_id = $1 AND event_type = 'technician_free' AND payload->>'technicianId' = $2`,
        [orgId, freeTech.id],
      );
      expect(early.rowCount).toBe(0);

      // The last visit ends: the office hears once per staff member.
      await finishVisit(jobTwo);
      const alerts = await pg.query<{ job_id: string; payload: { technicianId: string; technicianName: string } }>(
        `SELECT job_id, payload FROM notifications
         WHERE organization_id = $1 AND event_type = 'technician_free' AND payload->>'technicianId' = $2`,
        [orgId, freeTech.id],
      );
      expect(alerts.rowCount).toBeGreaterThan(0);
      expect(alerts.rows[0].job_id).toBe(jobTwo);
      expect(alerts.rows[0].payload.technicianId).toBe(freeTech.id);
      expect(typeof alerts.rows[0].payload.technicianName).toBe('string');
    });

    it('picking a technician below the shown three counts as an override', async () => {
      const spots = [
        { latitude: 31.5205, longitude: 74.3588 },
        { latitude: 31.5305, longitude: 74.3605 },
        { latitude: 31.5505, longitude: 74.3805 },
        { latitude: 31.8005, longitude: 74.8005 },
      ];
      const four: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const t = await createUser(`rank-${i}`, 'technician');
        four.push(t.id);
        await giveHoursToday(t.id);
        await openShiftWithLocation(t.id, spots[i]);
      }
      const j4 = await createWaitingJob(30, PIN);
      const sg = await getSuggestions(j4);
      expect(sg.body.available).toBe(true);
      expect(sg.body.suggestions.map((x: { technicianId: string }) => x.technicianId)).not.toContain(four[3]);
      expect((await approve(j4, four[3])).status).toBe(201);
      const tl = await pg.query(`SELECT 1 FROM job_timeline WHERE job_id = $1 AND event_type = 'assignment_override'`, [j4]);
      expect(tl.rows).toHaveLength(1);
    });
  });
});
