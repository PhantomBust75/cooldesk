import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { randomBytes, scryptSync } from 'crypto';
import { Client } from 'pg';
import request from 'supertest';
import type { PushService as PushServiceType } from './push.service';

// Runs the push sender against a DISPOSABLE database with all migrations applied. Firebase itself is
// replaced by a mock, so nothing leaves this machine. It creates its own organization and never truncates.
//   TECHNICIAN_DB_TEST_URL=postgresql://... npx jest push.db
const dbUrl = process.env.TECHNICIAN_DB_TEST_URL;
const describeIfDb = dbUrl ? describe : describe.skip;

function hash(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

interface SentMessage {
  url: string;
  auth: string | null;
  message: {
    token: string;
    notification: { title: string; body: string };
    data: { event: string; jobId: string };
    android: { priority: string; ttl: string; notification: { channel_id: string; tag?: string } };
  };
}

describeIfDb('Push notifications to the technician phone (real database, mocked Firebase)', () => {
  let app: INestApplication;
  let pg: Client;
  let push: PushServiceType;

  const suffix = Date.now().toString(36);
  const password = 'correct-horse';
  let orgId: string;
  let techA: { id: string; email: string };
  let techB: { id: string; email: string };
  let staffToken = '';
  let tokenA = '';
  let tokenB = '';
  let jobId = '';

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const http = () => request(app.getHttpServer());

  let sent: SentMessage[] = [];
  let respondWith: () => { status: number; body: unknown } = () => ({ status: 200, body: { name: 'projects/p/messages/1' } });

  async function createUser(label: string, role: string): Promise<{ id: string; email: string }> {
    const email = `${label}-${suffix}@example.com`;
    const result = await pg.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, full_name, role, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, email, label, role, hash(password)],
    );
    return { id: result.rows[0].id, email };
  }

  async function techLogin(email: string, deviceId: string): Promise<string> {
    const res = await http().post('/auth/technician/login').send({ email, password, deviceId });
    expect(res.status).toBe(201);
    return res.body.accessToken as string;
  }

  async function registerDevice(token: string, deviceId: string, fcmToken: string): Promise<void> {
    const res = await http().put('/technician/device').set(...bearer(token)).send({ deviceId, fcmToken });
    expect(res.status).toBe(200);
  }

  async function addNotification(technicianId: string, eventType: string, payload: object, minutesOld = 0): Promise<string> {
    const result = await pg.query<{ id: string }>(
      `INSERT INTO notifications (organization_id, event_type, job_id, recipient_user_id, payload, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, NOW() - make_interval(mins => $6))
       ON CONFLICT (organization_id, event_type, job_id, recipient_user_id)
         WHERE recipient_user_id IS NOT NULL AND job_id IS NOT NULL
       DO UPDATE SET payload = EXCLUDED.payload, created_at = EXCLUDED.created_at, pushed_at = NULL
       RETURNING id`,
      [orgId, eventType, jobId, technicianId, JSON.stringify(payload), minutesOld],
    );
    return result.rows[0].id;
  }

  async function pushedAt(id: string): Promise<string | null> {
    const result = await pg.query<{ pushed_at: string | null }>(`SELECT pushed_at FROM notifications WHERE id = $1`, [id]);
    return result.rows[0].pushed_at;
  }

  async function jobVersion(): Promise<number> {
    const result = await pg.query<{ version: number }>(`SELECT version FROM jobs WHERE id = $1`, [jobId]);
    return result.rows[0].version;
  }

  // Start every test with nothing waiting to be sent for this organization.
  async function drain(): Promise<void> {
    await pg.query(`UPDATE notifications SET pushed_at = NOW() WHERE organization_id = $1 AND pushed_at IS NULL`, [orgId]);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = dbUrl;
    process.env.JWT_USER_SECRET = 'it-user-secret';
    process.env.JWT_DEALER_SECRET = 'it-dealer-secret';
    process.env.JWT_PLATFORM_SECRET = 'it-platform-secret';

    pg = new Client({ connectionString: dbUrl });
    await pg.connect();

    const { AppModule } = await import('../app.module');
    const { AppConfigService } = await import('../../shared/app-config.service');
    const { DatabaseService } = await import('../../shared/database.service');
    const { PushService } = await import('./push.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    expect(app.get(AppConfigService).databaseUrl).toBe(dbUrl);

    // A sender wired to the mock: fixed access token and project, no timer.
    class TestPush extends PushService {
      protected async accessToken(): Promise<string> {
        return 'test-access-token';
      }
    }
    push = new TestPush(app.get(DatabaseService), app.get(AppConfigService));
    Object.assign(push, { projectId: 'test-project' });

    const org = await pg.query<{ id: string }>(
      `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
      [`Push IT ${suffix}`, `push-it-${suffix}`],
    );
    orgId = org.rows[0].id;
    await pg.query('SELECT seed_system_config($1)', [orgId]);
    await pg.query(`INSERT INTO brands (organization_id, name) VALUES ($1, 'Test Brand')`, [orgId]);
    await pg.query(
      `INSERT INTO virtual_customers (organization_id, customer_name, address) VALUES ($1, 'Ali Khan', 'Lahore')`,
      [orgId],
    );

    techA = await createUser('push-a', 'technician');
    techB = await createUser('push-b', 'technician');
    const staff = await createUser('push-staff', 'office_staff');

    const staffLogin = await http().post('/auth/login').send({ email: staff.email, password });
    staffToken = staffLogin.body.accessToken as string;
    tokenA = await techLogin(techA.email, 'device-a-0001');
    tokenB = await techLogin(techB.email, 'device-b-0001');

    const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const vcid = await pg.query<{ id: string }>(`SELECT id FROM virtual_customers WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const job = await pg.query<{ id: string }>(
      `INSERT INTO jobs (organization_id, type, status, brand_id, source, vcid, customer_name, address, phone, technician_id, scheduled_at)
       VALUES ($1, 'complaint', 'assigned', $2, 'direct', $3, 'Ali Khan', 'Model Town, Lahore', '03001234567', $4, NOW() + INTERVAL '2 hours')
       RETURNING id`,
      [orgId, brand.rows[0].id, vcid.rows[0].id, techA.id],
    );
    jobId = job.rows[0].id;
    await pg.query(
      `INSERT INTO job_assignments (job_id, technician_id, organization_id, is_active) VALUES ($1, $2, $3, TRUE)`,
      [jobId, techA.id, orgId],
    );

    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      sent.push({
        url: String(input),
        auth: headers.get('Authorization'),
        message: (JSON.parse(String(init?.body)) as { message: SentMessage['message'] }).message,
      });
      const answer = respondWith();
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    });
  });

  afterEach(async () => {
    sent = [];
    respondWith = () => ({ status: 200, body: { name: 'projects/p/messages/1' } });
    await drain();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    await pg?.end();
  });

  it('sends a new-job alert to the phone that holds the active session, once', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-a');
    await drain();
    const id = await addNotification(techA.id, 'job_assigned', { jobId });

    expect(await push.sweep()).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://fcm.googleapis.com/v1/projects/test-project/messages:send');
    expect(sent[0].auth).toBe('Bearer test-access-token');
    expect(sent[0].message.token).toBe('fcm-token-a');
    expect(sent[0].message.notification).toEqual({ title: 'New job', body: 'Ali Khan' });
    expect(sent[0].message.data).toEqual({ event: 'job_assigned', jobId });
    expect(sent[0].message.android.priority).toBe('HIGH');
    expect(sent[0].message.android.notification).toEqual({ channel_id: 'jobs', tag: jobId });
    expect(await pushedAt(id)).not.toBeNull();

    expect(await push.sweep()).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('says the job is queued when the technician is already on another job', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-a');
    const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const vcid = await pg.query<{ id: string }>(`SELECT id FROM virtual_customers WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const busy = await pg.query<{ id: string }>(
      `INSERT INTO jobs (organization_id, type, status, brand_id, source, vcid, customer_name, address, phone, technician_id)
       VALUES ($1, 'complaint', 'in_process', $2, 'direct', $3, 'Busy Customer', 'Lahore', '03001234567', $4) RETURNING id`,
      [orgId, brand.rows[0].id, vcid.rows[0].id, techA.id],
    );
    await drain();
    await addNotification(techA.id, 'job_assigned', { jobId });

    await push.sweep();
    expect(sent[0].message.notification.title).toBe('New job added to your list');

    await pg.query(`UPDATE jobs SET status = 'resolved' WHERE id = $1`, [busy.rows[0].id]);
  });

  it('does not push to a phone whose session was signed out or replaced', async () => {
    await registerDevice(tokenB, 'device-b-0001', 'fcm-token-b');
    await drain();
    await http().post('/auth/technician/logout').set(...bearer(tokenB)).expect(201);
    const id = await addNotification(techB.id, 'job_cancelled', { jobId });

    expect(await push.sweep()).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await pushedAt(id)).not.toBeNull();

    // Signing in on a new phone does not make the old phone's token receive anything either.
    tokenB = await techLogin(techB.email, 'device-b-0002');
    await drain();
    await addNotification(techB.id, 'job_cancelled', { jobId });
    expect(await push.sweep()).toBe(0);

    await registerDevice(tokenB, 'device-b-0002', 'fcm-token-b2');
    await addNotification(techB.id, 'job_cancelled', { jobId });
    expect(await push.sweep()).toBe(1);
    expect(sent[0].message.token).toBe('fcm-token-b2');
  });

  it('keeps the alert for retry when Firebase has a temporary problem, then sends it', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-a');
    await drain();
    const id = await addNotification(techA.id, 'job_changed', { jobId, reason: 'rescheduled' });

    respondWith = () => ({ status: 503, body: { error: { status: 'UNAVAILABLE' } } });
    expect(await push.sweep()).toBe(0);
    expect(await pushedAt(id)).toBeNull();

    respondWith = () => ({ status: 200, body: { name: 'projects/p/messages/2' } });
    expect(await push.sweep()).toBe(1);
    expect(await pushedAt(id)).not.toBeNull();
    expect(sent[sent.length - 1].message.notification.title).toBe('Job time changed');
  });

  it('forgets a phone token that Firebase says is gone', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-dead');
    await drain();
    const id = await addNotification(techA.id, 'job_assigned', { jobId });

    respondWith = () => ({
      status: 404,
      body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } },
    });
    expect(await push.sweep()).toBe(0);
    expect(await pushedAt(id)).not.toBeNull();
    const device = await pg.query(`SELECT 1 FROM technician_devices WHERE technician_id = $1`, [techA.id]);
    expect(device.rows).toHaveLength(0);
  });

  it('skips alerts that are too old to be useful and anything that is not a technician job event', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-a');
    await drain();
    const old = await addNotification(techA.id, 'job_assigned', { jobId }, 30);
    const other = await addNotification(techA.id, 'something_else', { jobId });

    expect(await push.sweep()).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await pushedAt(old)).toBeNull();
    expect(await pushedAt(other)).toBeNull();
  });

  it('creates the right technician alerts when the office cancels, reschedules and reassigns', async () => {
    await registerDevice(tokenA, 'device-a-0001', 'fcm-token-a');
    await registerDevice(tokenB, 'device-b-0002', 'fcm-token-b2');
    await drain();
    const events = async () =>
      (
        await pg.query<{ event_type: string; recipient_user_id: string; payload: { reason?: string } }>(
          `SELECT event_type, recipient_user_id, payload FROM notifications
           WHERE job_id = $1 AND pushed_at IS NULL AND event_type IN ('job_assigned','job_cancelled','job_changed')
           ORDER BY created_at`,
          [jobId],
        )
      ).rows;

    // Time change for the same technician.
    await http()
      .patch(`/office/jobs/${jobId}/reschedule`)
      .set(...bearer(staffToken))
      .send({ scheduledAt: new Date(Date.now() + 3 * 3600_000).toISOString(), expectedVersion: await jobVersion() })
      .expect(200);
    let rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event_type: 'job_changed', recipient_user_id: techA.id, payload: { reason: 'rescheduled' } });
    await push.sweep();
    expect(sent[0].message.notification.title).toBe('Job time changed');
    await drain();

    // Reschedule that also gives the job to another technician.
    await http()
      .patch(`/office/jobs/${jobId}/reschedule`)
      .set(...bearer(staffToken))
      .send({
        scheduledAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
        expectedVersion: await jobVersion(),
        technicianId: techB.id,
        acknowledgeConflict: true,
      })
      .expect(200);
    rows = await events();
    expect(rows.map((r) => [r.event_type, r.recipient_user_id])).toEqual(
      expect.arrayContaining([
        ['job_assigned', techB.id],
        ['job_changed', techA.id],
      ]),
    );
    expect(rows.find((r) => r.recipient_user_id === techA.id)?.payload.reason).toBe('reassigned');
    await drain();

    // Plain reassign back to the first technician.
    await http()
      .post(`/office/jobs/${jobId}/reassign`)
      .set(...bearer(staffToken))
      .send({ technicianId: techA.id, acknowledgeConflict: true })
      .expect(201);
    rows = await events();
    expect(rows.map((r) => [r.event_type, r.recipient_user_id])).toEqual(
      expect.arrayContaining([
        ['job_assigned', techA.id],
        ['job_changed', techB.id],
      ]),
    );
    await drain();

    // Cancellation.
    await http()
      .patch(`/jobs/${jobId}/status`)
      .set(...bearer(staffToken))
      .send({ targetStatus: 'cancelled', reason: 'Customer called to cancel', expectedVersion: await jobVersion() })
      .expect(200);
    rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event_type: 'job_cancelled', recipient_user_id: techA.id });
    await push.sweep();
    expect(sent[sent.length - 1].message.notification.title).toBe('Job cancelled');
  });
});
