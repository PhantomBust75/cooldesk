import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';
import { AppConfigService } from '../../shared/app-config.service';
import { DatabaseService } from '../../shared/database.service';
import { PUSH_EVENT_TYPES, SendOutcome, buildPushText, classifyFcmResponse } from './push.logic';

const SWEEP_INTERVAL_MS = 10_000;
const BATCH_SIZE = 50;
// A job alert that is older than this is no use to a technician on the road.
const MAX_AGE_MINUTES = 10;

interface PendingPush {
  id: string;
  event_type: string;
  job_id: string | null;
  payload: Record<string, unknown> | null;
  customer_name: string | null;
  fcm_token: string | null;
  busy: boolean;
}

interface FcmErrorBody {
  error?: { details?: Array<{ errorCode?: string }> };
}

/**
 * Sends technician notifications to their phone through Firebase Cloud Messaging.
 *
 * Notification rows are the outbox: a row with pushed_at NULL has not been sent yet. Each sweep claims
 * rows with SKIP LOCKED (safe with several API instances), sends them, and puts pushed_at back to NULL
 * when Firebase had a temporary problem so the next sweep tries again.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private auth?: GoogleAuth;
  private projectId?: string;

  constructor(
    private readonly db: DatabaseService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    try {
      const raw = this.config.fcmServiceAccountJson;
      if (!raw) {
        this.logger.log('Push notifications are off (no Firebase service account configured)');
        return;
      }
      const credentials = JSON.parse(raw) as { project_id?: string };
      if (!credentials.project_id) throw new Error('service account JSON has no project_id');
      this.projectId = credentials.project_id;
      this.auth = new GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
      });
    } catch (error) {
      this.logger.error(`Push notifications are off: ${(error as Error).message}`);
      return;
    }

    this.timer = setInterval(() => {
      this.sweep().catch((error: Error) => this.logger.error(`Push sweep failed: ${error.message}`));
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
    this.logger.log('Push notifications are on');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const pending = await this.claim();
      let sent = 0;
      for (const row of pending) {
        if (await this.deliver(row)) sent += 1;
      }
      return sent;
    } finally {
      this.running = false;
    }
  }

  // Only the phone that holds the technician's active session gets pushes, so a signed-out or replaced phone stays quiet.
  private async claim(): Promise<PendingPush[]> {
    const result = await this.db.query<PendingPush>(
      `
      WITH claimed AS (
        SELECT id FROM notifications
        WHERE pushed_at IS NULL
          AND recipient_user_id IS NOT NULL
          AND event_type = ANY($1::text[])
          AND created_at > NOW() - make_interval(mins => $2)
        ORDER BY created_at
        LIMIT $3
        FOR UPDATE SKIP LOCKED
      ), stamped AS (
        UPDATE notifications n
        SET pushed_at = NOW()
        FROM claimed
        WHERE n.id = claimed.id
        RETURNING n.id, n.event_type, n.job_id, n.recipient_user_id, n.payload, n.created_at
      )
      SELECT s.id, s.event_type, s.job_id, s.payload, j.customer_name, d.fcm_token,
             EXISTS (
               SELECT 1 FROM jobs b
               WHERE b.technician_id = s.recipient_user_id
                 AND b.status IN ('in_transit', 'in_process')
                 AND b.is_deleted = FALSE
                 AND b.id IS DISTINCT FROM s.job_id
             ) AS busy
      FROM stamped s
      LEFT JOIN jobs j ON j.id = s.job_id
      LEFT JOIN technician_devices d
        ON d.technician_id = s.recipient_user_id
       AND EXISTS (
         SELECT 1 FROM technician_sessions ts
         WHERE ts.user_id = s.recipient_user_id
           AND ts.revoked_at IS NULL
           AND ts.device_id = d.device_id
       )
      ORDER BY s.created_at
      `,
      [[...PUSH_EVENT_TYPES], MAX_AGE_MINUTES, BATCH_SIZE],
    );
    return result.rows;
  }

  private async deliver(row: PendingPush): Promise<boolean> {
    if (!row.fcm_token) return false;
    const reason = typeof row.payload?.reason === 'string' ? row.payload.reason : undefined;
    const text = buildPushText(row.event_type, row.customer_name, reason, row.busy);
    if (!text) return false;

    let outcome: SendOutcome;
    try {
      outcome = await this.send(row.fcm_token, text.title, text.body, row);
    } catch (error) {
      this.logger.warn(`Push for notification ${row.id} failed, will retry: ${(error as Error).message}`);
      outcome = 'retry';
    }

    if (outcome === 'retry') {
      await this.db.query(`UPDATE notifications SET pushed_at = NULL WHERE id = $1`, [row.id]);
    } else if (outcome === 'unregistered') {
      // Match on the token so a phone that just registered a fresh one is not removed.
      await this.db.query(`DELETE FROM technician_devices WHERE fcm_token = $1`, [row.fcm_token]);
    }
    return outcome === 'sent';
  }

  private async send(token: string, title: string, body: string, row: PendingPush): Promise<SendOutcome> {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data: { event: row.event_type, jobId: row.job_id ?? '' },
          android: {
            priority: 'HIGH',
            ttl: `${MAX_AGE_MINUTES * 60}s`,
            notification: { channel_id: 'jobs', tag: row.job_id ?? undefined },
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok) return 'sent';
    const errorBody = (await response.json().catch(() => ({}))) as FcmErrorBody;
    const errorCode = errorBody.error?.details?.find((d) => d.errorCode)?.errorCode;
    const outcome = classifyFcmResponse(response.status, errorCode);
    if (outcome === 'rejected' || outcome === 'retry') {
      this.logger.warn(`Firebase refused push ${row.id}: HTTP ${response.status} ${errorCode ?? ''}`.trim());
    }
    return outcome;
  }

  // Overridden in tests; google-auth-library caches the token and refreshes it before it expires.
  protected async accessToken(): Promise<string> {
    const token = await this.auth?.getAccessToken();
    if (!token) throw new Error('Could not get a Firebase access token');
    return token;
  }
}
