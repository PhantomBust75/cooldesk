import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../shared/database.service';
import { DealerRequestContext, RequestContext } from '../security/request-context';
import { ListNotificationsQueryDto, RegisterWebPushDeviceDto, RemoveWebPushDeviceDto } from './notifications.dto';

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DatabaseService) {}

  async registerUserWebPushDevice(
    input: RegisterWebPushDeviceDto,
    ctx: RequestContext,
  ): Promise<{ ok: true }> {
    await this.registerWebPushDevice(input, ctx.organizationId, ctx.userId, null);
    return { ok: true };
  }

  async removeUserWebPushDevice(
    input: RemoveWebPushDeviceDto,
    ctx: RequestContext,
  ): Promise<{ ok: true }> {
    await this.db.query(
      `DELETE FROM web_push_devices
       WHERE organization_id = $1 AND recipient_user_id = $2 AND installation_id = $3`,
      [ctx.organizationId, ctx.userId, input.installationId],
    );
    return { ok: true };
  }

  async registerDealerWebPushDevice(
    input: RegisterWebPushDeviceDto,
    ctx: DealerRequestContext,
  ): Promise<{ ok: true }> {
    await this.registerWebPushDevice(input, ctx.organizationId, null, ctx.dealerId);
    return { ok: true };
  }

  async removeDealerWebPushDevice(
    input: RemoveWebPushDeviceDto,
    ctx: DealerRequestContext,
  ): Promise<{ ok: true }> {
    await this.db.query(
      `DELETE FROM web_push_devices
       WHERE organization_id = $1 AND recipient_dealer_id = $2 AND installation_id = $3`,
      [ctx.organizationId, ctx.dealerId, input.installationId],
    );
    return { ok: true };
  }

  private async registerWebPushDevice(
    input: RegisterWebPushDeviceDto,
    organizationId: string,
    userId: string | null,
    dealerId: string | null,
  ): Promise<void> {
    await this.db.withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id FROM web_push_devices
         WHERE installation_id = $1
           AND organization_id = $2
           AND recipient_user_id IS NOT DISTINCT FROM $3
           AND recipient_dealer_id IS NOT DISTINCT FROM $4`,
        [input.installationId, organizationId, userId, dealerId],
      );
      if ((existing.rowCount ?? 0) === 0) {
        await client.query(
          `UPDATE notifications
           SET web_pushed_at = NOW()
           WHERE organization_id = $1
             AND recipient_user_id IS NOT DISTINCT FROM $2
             AND recipient_dealer_id IS NOT DISTINCT FROM $3
             AND web_pushed_at IS NULL`,
          [organizationId, userId, dealerId],
        );
      }
      await client.query(
        `DELETE FROM web_push_devices WHERE fcm_token = $1 AND installation_id <> $2`,
        [input.token, input.installationId],
      );
      await client.query(
        `INSERT INTO web_push_devices
           (organization_id, recipient_user_id, recipient_dealer_id, installation_id, fcm_token)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (installation_id) DO UPDATE SET
           organization_id = EXCLUDED.organization_id,
           recipient_user_id = EXCLUDED.recipient_user_id,
           recipient_dealer_id = EXCLUDED.recipient_dealer_id,
           fcm_token = EXCLUDED.fcm_token,
           updated_at = NOW()`,
        [organizationId, userId, dealerId, input.installationId, input.token],
      );
    });
  }

  async listUserNotifications(
    query: ListNotificationsQueryDto,
    ctx: RequestContext,
  ): Promise<Record<string, unknown>[]> {
    const limit = query.limit ?? 50;
    const params: unknown[] = [ctx.organizationId, ctx.userId, limit];
    const unreadClause = query.unreadOnly ? 'AND is_read = FALSE' : '';

    const result = await this.db.query(
      `
      SELECT id, event_type, job_id, payload, is_read, read_at, created_at
      FROM notifications
      WHERE organization_id = $1
        AND recipient_user_id = $2
        ${unreadClause}
      ORDER BY created_at DESC
      LIMIT $3
      `,
      params,
    );

    return result.rows as Record<string, unknown>[];
  }

  async getUserUnreadCount(ctx: RequestContext): Promise<{ count: number }> {
    const result = await this.db.query<{ count: string }>(
      `
      SELECT COUNT(*)::text AS count
      FROM notifications
      WHERE organization_id = $1
        AND recipient_user_id = $2
        AND is_read = FALSE
      `,
      [ctx.organizationId, ctx.userId],
    );

    return { count: Number.parseInt(result.rows[0]?.count ?? '0', 10) };
  }

  async markUserNotificationRead(notificationId: string, ctx: RequestContext): Promise<{ ok: true }> {
    const update = await this.db.query(
      `
      UPDATE notifications
      SET is_read = TRUE,
          read_at = NOW()
      WHERE id = $1
        AND organization_id = $2
        AND recipient_user_id = $3
      `,
      [notificationId, ctx.organizationId, ctx.userId],
    );

    if ((update.rowCount ?? 0) === 0) {
      throw new NotFoundException('Notification not found');
    }

    return { ok: true };
  }

  async markAllUserNotificationsRead(ctx: RequestContext): Promise<{ ok: true; count: number }> {
    const update = await this.db.query(
      `
      UPDATE notifications
      SET is_read = TRUE,
          read_at = NOW()
      WHERE organization_id = $1
        AND recipient_user_id = $2
        AND is_read = FALSE
      `,
      [ctx.organizationId, ctx.userId],
    );

    return { ok: true, count: update.rowCount ?? 0 };
  }

  async listDealerNotifications(
    query: ListNotificationsQueryDto,
    ctx: DealerRequestContext,
  ): Promise<Record<string, unknown>[]> {
    const limit = query.limit ?? 50;
    const params: unknown[] = [ctx.organizationId, ctx.dealerId, limit];
    const unreadClause = query.unreadOnly ? 'AND is_read = FALSE' : '';

    const result = await this.db.query(
      `
      SELECT id, event_type, job_id, payload, is_read, read_at, created_at
      FROM notifications
      WHERE organization_id = $1
        AND recipient_dealer_id = $2
        ${unreadClause}
      ORDER BY created_at DESC
      LIMIT $3
      `,
      params,
    );

    return result.rows as Record<string, unknown>[];
  }

  async getDealerUnreadCount(ctx: DealerRequestContext): Promise<{ count: number }> {
    const result = await this.db.query<{ count: string }>(
      `
      SELECT COUNT(*)::text AS count
      FROM notifications
      WHERE organization_id = $1
        AND recipient_dealer_id = $2
        AND is_read = FALSE
      `,
      [ctx.organizationId, ctx.dealerId],
    );

    return { count: Number.parseInt(result.rows[0]?.count ?? '0', 10) };
  }

  async markDealerNotificationRead(
    notificationId: string,
    ctx: DealerRequestContext,
  ): Promise<{ ok: true }> {
    const update = await this.db.query(
      `
      UPDATE notifications
      SET is_read = TRUE,
          read_at = NOW()
      WHERE id = $1
        AND organization_id = $2
        AND recipient_dealer_id = $3
      `,
      [notificationId, ctx.organizationId, ctx.dealerId],
    );

    if ((update.rowCount ?? 0) === 0) {
      throw new NotFoundException('Notification not found');
    }

    return { ok: true };
  }
}
