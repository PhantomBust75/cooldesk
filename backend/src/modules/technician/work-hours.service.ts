import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../../shared/database.service';
import { RequestContext } from '../security/request-context';

// Weekly working hours and days off per technician (POR-03). Assignment suggestions and the
// automatic end of a forgotten shift (APP-05) both read them. A day with no row has no hours entered.

export type WorkDay = {
  weekday: number; // 0 = Sunday
  isDayOff: boolean;
  startTime: string | null; // HH:MM, 24-hour
  endTime: string | null;
};

export type ParsedWorkDay = WorkDay & { line: number; email: string };
export type LineError = { line: number; message: string };

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HEADINGS = ['email', 'weekday', 'start', 'end', 'dayoff'];

function weekdayFrom(value: string): number | null {
  const v = value.trim().toLowerCase();
  if (/^[0-6]$/.test(v)) return Number(v);
  const index = DAY_NAMES.findIndex((d) => d.toLowerCase() === v || d.toLowerCase().slice(0, 3) === v);
  return index === -1 ? null : index;
}

// Accepts 9:00 or 09:00 and returns 09:00; anything else is null.
export function normaliseTime(value: string): string | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

function cells(line: string): string[] {
  return line.split(',').map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
}

export function parseWorkHoursCsv(csv: string): { rows: ParsedWorkDay[]; errors: LineError[] } {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.every((l) => l.trim() === '')) return { rows: [], errors: [{ line: 1, message: 'The file is empty.' }] };

  const headings = cells(lines[0]).map((h) => h.toLowerCase().replace(/[\s_]/g, ''));
  if (headings.length < HEADINGS.length || HEADINGS.some((h, i) => headings[i] !== h)) {
    return {
      rows: [],
      errors: [{ line: 1, message: 'The first line must be the headings: email, weekday, start, end, day_off.' }],
    };
  }

  const rows: ParsedWorkDay[] = [];
  const errors: LineError[] = [];
  const seen = new Map<string, number>();
  lines.slice(1).forEach((text, i) => {
    const line = i + 2;
    if (text.trim() === '') return;
    const [rawEmail = '', rawDay = '', rawStart = '', rawEnd = '', rawOff = ''] = cells(text);
    const email = rawEmail.toLowerCase();
    const fail = (message: string) => errors.push({ line, message });

    if (!email) return fail('Email is missing.');
    const weekday = weekdayFrom(rawDay);
    if (weekday === null) {
      return fail(`Weekday "${rawDay}" is not a day. Use Mon to Sun, or 0 (Sunday) to 6 (Saturday).`);
    }
    // Nothing filled in after the day: a template line left as it is, so that day is not changed.
    if (!rawStart && !rawEnd && !rawOff) return;
    const off = rawOff.toLowerCase();
    if (!['', 'yes', 'no', 'y', 'n', 'true', 'false', '1', '0'].includes(off)) {
      return fail(`Day off must be yes or no, not "${rawOff}".`);
    }
    const isDayOff = ['yes', 'y', 'true', '1'].includes(off);

    let startTime: string | null = null;
    let endTime: string | null = null;
    if (!isDayOff) {
      startTime = normaliseTime(rawStart);
      if (!startTime) return fail(`Start time "${rawStart}" must be like 09:00 (24-hour clock).`);
      endTime = normaliseTime(rawEnd);
      if (!endTime) return fail(`End time "${rawEnd}" must be like 18:00 (24-hour clock).`);
      if (endTime <= startTime) return fail('End time must be after the start time.');
    }

    const key = `${email}|${weekday}`;
    const earlier = seen.get(key);
    if (earlier !== undefined) return fail(`${DAY_NAMES[weekday]} for ${email} is already on line ${earlier}.`);
    seen.set(key, line);

    rows.push({ line, email, weekday, isDayOff, startTime, endTime });
  });
  return { rows, errors };
}

@Injectable()
export class WorkHoursService {
  constructor(private readonly db: DatabaseService) {}

  async get(technicianId: string, ctx: RequestContext): Promise<{ days: WorkDay[] }> {
    await this.assertTechnician(technicianId, ctx);
    const result = await this.db.query<{ weekday: number; is_day_off: boolean; start_time: string | null; end_time: string | null }>(
      `SELECT weekday, is_day_off, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time
       FROM technician_work_hours
       WHERE technician_id = $1 AND organization_id = $2
       ORDER BY weekday`,
      [technicianId, ctx.organizationId],
    );
    return {
      days: result.rows.map((r) => ({
        weekday: r.weekday,
        isDayOff: r.is_day_off,
        startTime: r.is_day_off ? null : r.start_time,
        endTime: r.is_day_off ? null : r.end_time,
      })),
    };
  }

  // The days sent become the technician's whole week; a day left out has no hours entered.
  async replace(technicianId: string, days: WorkDay[], ctx: RequestContext): Promise<{ days: WorkDay[] }> {
    await this.assertTechnician(technicianId, ctx);
    const weekdays = new Set<number>();
    for (const day of days) {
      if (weekdays.has(day.weekday)) throw new BadRequestException(`${DAY_NAMES[day.weekday]} is listed twice.`);
      weekdays.add(day.weekday);
      if (!day.isDayOff && (!day.startTime || !day.endTime || day.endTime <= day.startTime)) {
        throw new BadRequestException(`${DAY_NAMES[day.weekday]}: the end time must be after the start time.`);
      }
    }
    await this.db.withTransaction(async (client) => {
      await client.query(`DELETE FROM technician_work_hours WHERE technician_id = $1 AND organization_id = $2`, [
        technicianId,
        ctx.organizationId,
      ]);
      for (const day of days) await this.upsert(client, technicianId, day, ctx);
    });
    return this.get(technicianId, ctx);
  }

  // Only the days in the file change; other days keep what they had. Nothing is saved if any line is wrong.
  async importCsv(csv: string, ctx: RequestContext): Promise<{ technicians: number; days: number }> {
    const { rows, errors } = parseWorkHoursCsv(csv);
    if (errors.length === 0 && rows.length === 0) errors.push({ line: 2, message: 'No days are filled in.' });

    const emails = [...new Set(rows.map((r) => r.email))];
    const found = await this.db.query<{ id: string; email: string }>(
      `SELECT id, LOWER(email) AS email FROM users
       WHERE organization_id = $1 AND role = 'technician' AND is_deleted = FALSE AND LOWER(email) = ANY($2::text[])`,
      [ctx.organizationId, emails],
    );
    const idByEmail = new Map(found.rows.map((r) => [r.email, r.id]));
    for (const row of rows) {
      if (!idByEmail.has(row.email)) errors.push({ line: row.line, message: `No technician has the email ${row.email}.` });
    }

    if (errors.length > 0) {
      errors.sort((a, b) => a.line - b.line);
      throw new BadRequestException({
        message: `Nothing was saved. Fix ${errors.length === 1 ? 'this line' : `these ${errors.length} lines`} and upload again.`,
        errors,
      });
    }

    await this.db.withTransaction(async (client) => {
      for (const row of rows) await this.upsert(client, idByEmail.get(row.email) as string, row, ctx);
    });
    return { technicians: idByEmail.size, days: rows.length };
  }

  private async upsert(client: PoolClient, technicianId: string, day: WorkDay, ctx: RequestContext): Promise<void> {
    await client.query(
      `INSERT INTO technician_work_hours (technician_id, organization_id, weekday, start_time, end_time, is_day_off)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (technician_id, weekday)
       DO UPDATE SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, is_day_off = EXCLUDED.is_day_off`,
      [
        technicianId,
        ctx.organizationId,
        day.weekday,
        day.isDayOff ? null : day.startTime,
        day.isDayOff ? null : day.endTime,
        day.isDayOff,
      ],
    );
  }

  private async assertTechnician(technicianId: string, ctx: RequestContext): Promise<void> {
    const result = await this.db.query(
      `SELECT 1 FROM users WHERE id = $1 AND organization_id = $2 AND role = 'technician' AND is_deleted = FALSE`,
      [technicianId, ctx.organizationId],
    );
    if (result.rowCount === 0) throw new NotFoundException('Technician not found');
  }
}
