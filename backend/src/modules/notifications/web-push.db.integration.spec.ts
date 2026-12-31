import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID, scryptSync } from 'crypto';
import { Client } from 'pg';
import request from 'supertest';
import type { WebPushService as WebPushServiceType } from './web-push.service';

// Runs the browser push sender and its routes against a DISPOSABLE database with all migrations applied.
// Firebase is replaced by a mock, so nothing leaves this machine. Creates its own organization.
//   TECHNICIAN_DB_TEST_URL=postgresql://... npx jest web-push.db
const dbUrl = process.env.TECHNICIAN_DB_TEST_URL;
const describeIfDb = dbUrl ? describe : describe.skip;

function hash(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

interface SentMessage {
  token: string;
  notification: { title: string; body: string };
  data: { event: string; jobId: string; path: string };
  webpush: { notification: { tag: string; icon: string }; fcm_options?: { link: string } };
}

describeIfDb('Browser push notifications (real database, mocked Firebase)', () => {
  let app: INestApplication;
  let pg: Client;
  let webPush: WebPushServiceType;

  const suffix = Date.now().toString(36);
  const password = 'correct-horse';
  let orgId: string;
  let owner: { id: string; token: string };
  let staff: { id: string; token: string };
  let jobId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  let sent: SentMessage[] = [];
  let respondWith: () => { status: number; body: unknown } = () => ({ status: 200, body: {} });

  async function createUser(label: string, role: string): Promise<{ id: string; token: string }> {
    const email = `${label}-${suffix}@example.com`;
    const result = await pg.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, full_name, role, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [orgId, email, label, role, hash(password)],
    );
    const login = await http().post('/auth/login').send({ email, password });
    return { id: result.rows[0].id, token: login.body.accessToken as string };
  }

  async function notify(userId: string, eventType: string, withJob = true): Promise<string> {
    const result = await pg.query<{ id: string }>(
      `INSERT INTO notifications (organization_id, event_type, job_id, recipient_user_id)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [orgId, eventType, withJob ? jobId : null, userId],
    );
    return result.rows[0].id;
  }

  async function register(token: string, installationId: string, fcmToken: string) {
    return http().post('/notifications/web-push-token').set(...bearer(token)).send({ installationId, token: fcmToken });
  }

  async function devicesFor(installationId: string) {
    const result = await pg.query<{ recipient_user_id: string; fcm_token: string }>(
      `SELECT recipient_user_id, fcm_token FROM web_push_devices WHERE installation_id = $1`,
      [installationId],
    );
    return result.rows;
  }

  async function webPushedAt(id: string): Promise<string | null> {
    const result = await pg.query<{ web_pushed_at: string | null }>(`SELECT web_pushed_at FROM notifications WHERE id = $1`, [id]);
    return result.rows[0].web_pushed_at;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = dbUrl;
    process.env.JWT_USER_SECRET = 'it-user-secret';
    process.env.JWT_DEALER_SECRET = 'it-dealer-secret';
    process.env.JWT_PLATFORM_SECRET = 'it-platform-secret';
    process.env.WEB_APP_URL = 'https://app.example.com/ignored-path';

    pg = new Client({ connectionString: dbUrl });
    await pg.connect();

    const { AppModule } = await import('../app.module');
    const { AppConfigService } = await import('../../shared/app-config.service');
    const { DatabaseService } = await import('../../shared/database.service');
    const { WebPushService } = await import('./web-push.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    expect(app.get(AppConfigService).databaseUrl).toBe(dbUrl);

    // A sender wired to the mock: fixed access token and project, no timer.
    class TestWebPush extends WebPushService {
      protected async accessToken(): Promise<string> {
        return 'test-access-token';
      }
    }
    const config = app.get(AppConfigService);
    webPush = new TestWebPush(app.get(DatabaseService), config);
    Object.assign(webPush, { projectId: 'test-project', webAppUrl: config.webAppUrl });

    const org = await pg.query<{ id: string }>(
      `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
      [`Web Push IT ${suffix}`, `web-push-it-${suffix}`],
    );
    orgId = org.rows[0].id;
    await pg.query('SELECT seed_system_config($1)', [orgId]);
    await pg.query(`INSERT INTO brands (organization_id, name) VALUES ($1, 'Test Brand')`, [orgId]);
    await pg.query(`INSERT INTO virtual_customers (organization_id, customer_name, address) VALUES ($1, 'Ali Khan', 'Lahore')`, [orgId]);
    const brand = await pg.query<{ id: string }>(`SELECT id FROM brands WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const vcid = await pg.query<{ id: string }>(`SELECT id FROM virtual_customers WHERE organization_id = $1 LIMIT 1`, [orgId]);
    const job = await pg.query<{ id: string }>(
      `INSERT INTO jobs (organization_id, type, status, brand_id, source, vcid, customer_name, address, phone)
       VALUES ($1, 'complaint', 'new', $2, 'direct', $3, 'Ali Khan', 'Model Town, Lahore', '03001234567') RETURNING id`,
      [orgId, brand.rows[0].id, vcid.rows[0].id],
    );
    jobId = job.rows[0].id;

    owner = await createUser('wp-owner', 'owner');
    staff = await createUser('wp-staff', 'office_staff');

    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sent.push((JSON.parse(String(init?.body)) as { message: SentMessage }).message);
      const answer = respondWith();
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    });
  });

  beforeEach(() => {
    sent = [];
    respondWith = () => ({ status: 200, body: {} });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    delete process.env.WEB_APP_URL;
    await app?.close();
    await pg?.end();
  });

  it('does not replay old alerts when a browser is first turned on, then sends new ones with a link', async () => {
    const old = await notify(owner.id, 'vcid_review_required');
    const installationId = randomUUID();
    expect((await register(owner.token, installationId, `fcm-${suffix}-a`)).status).toBe(201);
    expect(await webPushedAt(old)).not.toBeNull();

    const fresh = await notify(owner.id, 'revisit_pending_scheduling');
    const general = await notify(owner.id, 'low_rating_received', false);
    expect(await webPush.sweep()).toBe(2);

    const byTag = new Map(sent.map((message) => [message.webpush.notification.tag, message]));
    const forJob = byTag.get(fresh)!;
    expect(forJob.token).toBe(`fcm-${suffix}-a`);
    expect(forJob.notification.title).toBe('Revisit needs scheduling');
    expect(forJob.data.path).toBe(`/jobs/${jobId}`);
    expect(forJob.webpush.fcm_options?.link).toBe(`https://app.example.com/jobs/${jobId}`);
    expect(forJob.webpush.notification.icon).toBe('/notification-icon.png');
    expect(byTag.get(general)!.data.path).toBe('/dashboard');

    expect(await webPush.sweep()).toBe(0);
  });

  it('pushes the technician-free alert with its own words', async () => {
    const id = await notify(owner.id, 'technician_free');
    expect(await webPush.sweep()).toBe(1);
    const msg = sent.find((m) => m.webpush.notification.tag === id)!;
    expect(msg.notification.title).toBe('Technician free');
    expect(msg.notification.body).toBe('A technician finished their last job and is available for the next one.');
  });

  it('tries again later when Firebase is busy, and forgets browsers Firebase no longer knows', async () => {
    const installationId = randomUUID();
    await register(staff.token, installationId, `fcm-${suffix}-busy`);

    respondWith = () => ({ status: 503, body: {} });
    const busy = await notify(staff.id, 'job_unacknowledged');
    expect(await webPush.sweep()).toBe(0);
    expect(await webPushedAt(busy)).toBeNull();

    respondWith = () => ({ status: 404, body: { error: { details: [{ errorCode: 'UNREGISTERED' }] } } });
    expect(await webPush.sweep()).toBe(0);
    expect(await devicesFor(installationId)).toHaveLength(0);
  });

  it('moves a shared browser to whoever signs in, and lets only that account remove it', async () => {
    const installationId = randomUUID();
    await register(owner.token, installationId, `fcm-${suffix}-shared`);
    await register(staff.token, installationId, `fcm-${suffix}-shared`);
    expect((await devicesFor(installationId)).map((row) => row.recipient_user_id)).toEqual([staff.id]);

    await http().delete('/notifications/web-push-token').set(...bearer(owner.token)).send({ installationId });
    expect(await devicesFor(installationId)).toHaveLength(1);

    const removed = await http().delete('/notifications/web-push-token').set(...bearer(staff.token)).send({ installationId });
    expect(removed.status).toBe(200);
    expect(await devicesFor(installationId)).toHaveLength(0);
  });

  it('rejects a registration without a valid installation id or token', async () => {
    const bad = await http()
      .post('/notifications/web-push-token')
      .set(...bearer(owner.token))
      .send({ installationId: 'not-a-uuid', token: '' });
    expect(bad.status).toBe(400);
  });
});
