import { Injectable } from '@nestjs/common';
import { DatabaseService } from './database.service';

// Google's free monthly amount is 10,000 calls per API; stopping at 9,500 leaves room
// for calls that are in flight when the counter reads (routing design, "Free to run").
export const MONTHLY_FREE_CAP = 9_500;

export type GoogleApi = 'geocode' | 'route_matrix';

// Google resets the free amount on Pacific-time month boundaries.
const CURRENT_MONTH = `date_trunc('month', NOW() AT TIME ZONE 'America/Los_Angeles')::date`;

@Injectable()
export class GoogleUsageService {
  constructor(private readonly db: DatabaseService) {}

  /** Counts `count` calls against this month's cap. False means the cap would be passed: do not call Google. */
  async reserve(api: GoogleApi, count: number, cap = MONTHLY_FREE_CAP): Promise<boolean> {
    if (count > cap) return false;
    // One atomic statement, so two requests at the same moment cannot pass the cap together.
    const result = await this.db.query(
      `INSERT INTO google_api_usage (month, api, used)
       VALUES (${CURRENT_MONTH}, $1, $2)
       ON CONFLICT (month, api) DO UPDATE SET used = google_api_usage.used + EXCLUDED.used
         WHERE google_api_usage.used + EXCLUDED.used <= $3
       RETURNING used`,
      [api, count, cap],
    );
    return result.rows.length > 0;
  }

  async remaining(api: GoogleApi, cap = MONTHLY_FREE_CAP): Promise<number> {
    const result = await this.db.query<{ used: number }>(
      `SELECT used FROM google_api_usage WHERE month = ${CURRENT_MONTH} AND api = $1`,
      [api],
    );
    return Math.max(0, cap - (result.rows[0]?.used ?? 0));
  }
}
