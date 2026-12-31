import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';
import { AppConfigService } from '../../shared/app-config.service';
import { DatabaseService } from '../../shared/database.service';

const SWEEP_INTERVAL_MS = 10_000;
const BATCH_SIZE = 50;
const MAX_AGE_HOURS = 24;

interface PendingPush {
  id: string;
  organization_id: string;
  event_type: string;
  job_id: string | null;
  recipient_dealer_id: string | null;
  fcm_token: string;
}

interface FcmErrorBody {
  error?: { details?: Array<{ errorCode?: string }> };
}

type SendOutcome = 'sent' | 'unregistered' | 'rejected' | 'retry';

const NOTIFICATION_COPY: Record<string, { title: string; body: string }> = {
  job_assigned: { title: 'Job assigned', body: 'A job has been assigned to you.' },
  dealer_job_submitted: { title: 'New dealer job', body: 'A dealer submitted a new job.' },
  no_show_flagged: { title: 'No-show flagged', body: 'A job was flagged as a customer no-show.' },
  job_unacknowledged: { title: 'Job unacknowledged', body: 'An assigned job needs attention.' },
  revisit_pending_scheduling: { title: 'Revisit needs scheduling', body: 'A revisit is pending scheduling.' },
  third_revisit_reached: { title: 'Chronic job flagged', body: 'A job has reached its third revisit.' },
  cancellation_request_submitted: { title: 'Cancellation requested', body: 'A cancellation was requested for a job.' },
  cancellation_request_outcome: { title: 'Cancellation request update', body: 'There is an update on a cancellation request.' },
  vcid_review_required: { title: 'VCID review required', body: 'A job requires customer identity review.' },
  repeat_complaint_detected: { title: 'Repeat complaint detected', body: 'A repeat complaint was detected.' },
  frequent_complaint_detected: { title: 'Frequent complaints detected', body: 'Frequent complaints were detected.' },
  low_rating_received: { title: 'Low rating received', body: 'A customer left a low rating.' },
  technician_free: { title: 'Technician free', body: 'A technician finished their last job and is available for the next one.' },
};

@Injectable()
export class WebPushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebPushService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private auth?: GoogleAuth;
  private projectId?: string;
  private webAppUrl?: string;

  constructor(
    private readonly db: DatabaseService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    try {
      const raw = this.config.fcmServiceAccountJson;
      if (!raw) {
        this.logger.log('Web push notifications are off (no Firebase service account configured)');
        return;
      }
      const credentials = JSON.parse(raw) as { project_id?: string };
      if (!credentials.project_id) throw new Error('service account JSON has no project_id');
      this.projectId = credentials.project_id;
      this.webAppUrl = this.config.webAppUrl;
      this.auth = new GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
      });
    } catch (error) {
      this.logger.error(`Web push notifications are off: ${(error as Error).message}`);
      return;
    }

    this.timer = setInterval(() => {
      this.sweep().catch((error: Error) => this.logger.error(`Web push sweep failed: ${error.message}`));
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
    this.logger.log('Web push notifications are on');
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
      const retryIds = new Set<string>();
      for (const row of pending) {
        const outcome = await this.deliver(row);
        if (outcome === 'sent') sent += 1;
        if (outcome === 'retry') retryIds.add(row.id);
      }
      for (const id of retryIds) {
        await this.db.query(`UPDATE notifications SET web_pushed_at = NULL WHERE id = $1`, [id]);
      }
      return sent;
    } finally {
      this.running = false;
    }
  }

  private async claim(): Promise<PendingPush[]> {
    const result = await this.db.query<PendingPush>(
      `
      WITH claimed AS (
        SELECT n.id
        FROM notifications n
        WHERE n.web_pushed_at IS NULL
          AND n.is_read = FALSE
          AND n.created_at > NOW() - make_interval(hours => $1)
          AND EXISTS (
            SELECT 1
            FROM web_push_devices d
            WHERE d.organization_id = n.organization_id
              AND (
                (n.recipient_user_id IS NOT NULL AND d.recipient_user_id = n.recipient_user_id)
                OR (n.recipient_dealer_id IS NOT NULL AND d.recipient_dealer_id = n.recipient_dealer_id)
              )
          )
        ORDER BY n.created_at
        LIMIT $2
        FOR UPDATE SKIP LOCKED
      ), stamped AS (
        UPDATE notifications n
        SET web_pushed_at = NOW()
        FROM claimed
        WHERE n.id = claimed.id
        RETURNING n.id, n.organization_id, n.event_type, n.job_id,
          n.recipient_user_id, n.recipient_dealer_id
      )
      SELECT s.id, s.organization_id, s.event_type, s.job_id,
        s.recipient_dealer_id, d.fcm_token
      FROM stamped s
      JOIN web_push_devices d
        ON d.organization_id = s.organization_id
       AND (
         (s.recipient_user_id IS NOT NULL AND d.recipient_user_id = s.recipient_user_id)
         OR (s.recipient_dealer_id IS NOT NULL AND d.recipient_dealer_id = s.recipient_dealer_id)
       )
      ORDER BY s.id
      `,
      [MAX_AGE_HOURS, BATCH_SIZE],
    );
    return result.rows;
  }

  private async deliver(row: PendingPush): Promise<SendOutcome> {
    const copy = NOTIFICATION_COPY[row.event_type] ?? {
      title: row.event_type.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
      body: 'Open CoolDesk to view the notification.',
    };
    const path = row.job_id
      ? `${row.recipient_dealer_id ? '/dealer/jobs' : '/jobs'}/${row.job_id}`
      : row.recipient_dealer_id ? '/dealer/jobs' : '/dashboard';

    try {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.accessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: row.fcm_token,
            notification: copy,
            data: { event: row.event_type, jobId: row.job_id ?? '', path },
            webpush: {
              headers: { TTL: String(MAX_AGE_HOURS * 60 * 60) },
              // The tag makes a resend after a retry replace the alert instead of showing it twice.
              notification: { tag: row.id, icon: '/notification-icon.png' },
              ...(this.webAppUrl
                ? { fcm_options: { link: new URL(path, this.webAppUrl).toString() } }
                : {}),
            },
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (response.ok) return 'sent';
      const errorBody = (await response.json().catch(() => ({}))) as FcmErrorBody;
      const errorCode = errorBody.error?.details?.find((detail) => detail.errorCode)?.errorCode;
      const outcome = this.classifyResponse(response.status, errorCode);
      if (outcome === 'unregistered') {
        await this.db.query(`DELETE FROM web_push_devices WHERE fcm_token = $1`, [row.fcm_token]);
      } else if (outcome === 'rejected' || outcome === 'retry') {
        this.logger.warn(`Firebase refused web push ${row.id}: HTTP ${response.status} ${errorCode ?? ''}`.trim());
      }
      return outcome;
    } catch (error) {
      this.logger.warn(`Web push for notification ${row.id} failed, will retry: ${(error as Error).message}`);
      return 'retry';
    }
  }

  private classifyResponse(status: number, errorCode: string | undefined): SendOutcome {
    if (status >= 200 && status < 300) return 'sent';
    if (status === 404 || errorCode === 'UNREGISTERED') return 'unregistered';
    if (status === 401 || status === 403 || status === 429 || status >= 500) return 'retry';
    return 'rejected';
  }

  protected async accessToken(): Promise<string> {
    const token = await this.auth?.getAccessToken();
    if (!token) throw new Error('Could not get a Firebase access token');
    return token;
  }
}
