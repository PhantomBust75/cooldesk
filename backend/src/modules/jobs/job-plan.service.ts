import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../../shared/database.service';
import { RequestContext } from '../security/request-context';

export type TaskType = { id: string; name: string; standardMinutes: number; isActive: boolean };
export type JobTask = { id: string; taskTypeId: string | null; name: string; standardMinutes: number };
export type JobPlan = { latitude: number | null; longitude: number | null; expectedMinutes: number | null; tasks: JobTask[] };
export type PlanInput = { latitude: number | null; longitude: number | null; taskTypeIds: string[] };

// Tasks and pin are part of planning the visit, so they stop changing once the job is closed (TSK-03).
const CLOSED_STATUSES = ['completed', 'resolved', 'resolved_on_revisit', 'cancelled'];

type TaskTypeRow = { id: string; name: string; standard_minutes: number; is_active: boolean };

function toTaskType(row: TaskTypeRow): TaskType {
  return { id: row.id, name: row.name, standardMinutes: row.standard_minutes, isActive: row.is_active };
}

/**
 * Which of a job's task rows to drop and which catalog tasks to add so the job ends up with exactly
 * `wanted` (a task may appear more than once). Rows that stay keep the minutes they were saved with (TSK-04).
 */
export function reconcileTasks(
  existing: { id: string; taskTypeId: string | null }[],
  wanted: string[],
): { removeIds: string[]; addTypeIds: string[] } {
  const left = new Map<string, number>();
  for (const id of wanted) left.set(id, (left.get(id) ?? 0) + 1);

  const removeIds: string[] = [];
  for (const row of existing) {
    const typeId = row.taskTypeId;
    const count = typeId ? (left.get(typeId) ?? 0) : 0;
    if (typeId && count > 0) left.set(typeId, count - 1);
    else removeIds.push(row.id);
  }

  const addTypeIds: string[] = [];
  for (const id of wanted) {
    const count = left.get(id) ?? 0;
    if (count > 0) {
      addTypeIds.push(id);
      left.set(id, count - 1);
    }
  }
  return { removeIds, addTypeIds };
}

/** Sets a job's pin and tasks, and its expected time to the total of its tasks. Runs inside the caller's transaction. */
export async function applyPlan(client: PoolClient, organizationId: string, jobId: string, plan: PlanInput): Promise<void> {
  const existing = await client.query<{ id: string; task_type_id: string | null }>(
    `SELECT id, task_type_id FROM job_tasks WHERE job_id = $1 AND organization_id = $2 ORDER BY created_at, id`,
    [jobId, organizationId],
  );
  const { removeIds, addTypeIds } = reconcileTasks(
    existing.rows.map((r) => ({ id: r.id, taskTypeId: r.task_type_id })),
    plan.taskTypeIds,
  );

  if (addTypeIds.length > 0) {
    const catalog = await client.query<TaskTypeRow>(
      `SELECT id, name, standard_minutes, is_active FROM task_types WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [organizationId, [...new Set(addTypeIds)]],
    );
    const byId = new Map(catalog.rows.map((r) => [r.id, r]));
    for (const id of addTypeIds) {
      const task = byId.get(id);
      if (!task) throw new BadRequestException('Task not found.');
      if (!task.is_active) throw new BadRequestException(`"${task.name}" is retired, so it cannot be added to jobs.`);
    }
    // Name and minutes are copied, so later catalog edits never change this job (TSK-04).
    await client.query(
      `INSERT INTO job_tasks (organization_id, job_id, task_type_id, name, standard_minutes)
       SELECT $1, $2, t.id, t.name, t.standard_minutes
       FROM unnest($3::uuid[]) WITH ORDINALITY AS w(id, n)
       JOIN task_types t ON t.id = w.id AND t.organization_id = $1
       ORDER BY w.n`,
      [organizationId, jobId, addTypeIds],
    );
  }

  if (removeIds.length > 0) {
    await client.query(`DELETE FROM job_tasks WHERE id = ANY($1::uuid[]) AND organization_id = $2`, [removeIds, organizationId]);
  }

  await client.query(
    `UPDATE jobs
     SET latitude = $3, longitude = $4,
         expected_minutes = (SELECT SUM(standard_minutes) FROM job_tasks WHERE job_id = $1 AND organization_id = $2),
         updated_at = NOW()
     WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE`,
    [jobId, organizationId, plan.latitude, plan.longitude],
  );
}

async function readPlan(client: PoolClient, organizationId: string, jobId: string): Promise<JobPlan | null> {
  const job = await client.query<{ latitude: number | null; longitude: number | null; expected_minutes: number | null }>(
    `SELECT latitude, longitude, expected_minutes FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE`,
    [jobId, organizationId],
  );
  if (job.rows.length === 0) return null;
  const tasks = await client.query<{ id: string; task_type_id: string | null; name: string; standard_minutes: number }>(
    `SELECT id, task_type_id, name, standard_minutes FROM job_tasks WHERE job_id = $1 AND organization_id = $2 ORDER BY created_at, id`,
    [jobId, organizationId],
  );
  const { latitude, longitude, expected_minutes } = job.rows[0];
  return {
    latitude,
    longitude,
    expectedMinutes: expected_minutes,
    tasks: tasks.rows.map((t) => ({ id: t.id, taskTypeId: t.task_type_id, name: t.name, standardMinutes: t.standard_minutes })),
  };
}

@Injectable()
export class JobPlanService {
  constructor(private readonly db: DatabaseService) {}

  async listTaskTypes(ctx: RequestContext): Promise<TaskType[]> {
    const result = await this.db.query<TaskTypeRow>(
      `SELECT id, name, standard_minutes, is_active FROM task_types WHERE organization_id = $1 ORDER BY is_active DESC, LOWER(name)`,
      [ctx.organizationId],
    );
    return result.rows.map(toTaskType);
  }

  async createTaskType(input: { name: string; standardMinutes: number }, ctx: RequestContext): Promise<TaskType> {
    await this.assertNameFree(input.name, ctx.organizationId, null);
    const result = await this.caughtNameRace(input.name, () =>
      this.db.query<TaskTypeRow>(
        `INSERT INTO task_types (organization_id, name, standard_minutes) VALUES ($1, $2, $3)
         RETURNING id, name, standard_minutes, is_active`,
        [ctx.organizationId, input.name, input.standardMinutes],
      ),
    );
    return toTaskType(result.rows[0]);
  }

  // Two staff can pass the advance check at the same moment; the unique index then rejects one.
  private async caughtNameRace<T>(name: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException(`A task called "${name}" already exists.`);
      }
      throw error;
    }
  }

  async updateTaskType(
    id: string,
    input: { name?: string; standardMinutes?: number; isActive?: boolean },
    ctx: RequestContext,
  ): Promise<TaskType> {
    if (input.name !== undefined) await this.assertNameFree(input.name, ctx.organizationId, id);
    const result = await this.caughtNameRace(input.name ?? '', () =>
      this.db.query<TaskTypeRow>(
      `UPDATE task_types
       SET name = COALESCE($3, name), standard_minutes = COALESCE($4, standard_minutes), is_active = COALESCE($5, is_active)
       WHERE id = $1 AND organization_id = $2
       RETURNING id, name, standard_minutes, is_active`,
      [id, ctx.organizationId, input.name ?? null, input.standardMinutes ?? null, input.isActive ?? null],
      ),
    );
    if (result.rows.length === 0) throw new NotFoundException('Task not found');
    return toTaskType(result.rows[0]);
  }

  async getPlan(jobId: string, ctx: RequestContext): Promise<JobPlan> {
    const plan = await this.db.withTransaction((client) => readPlan(client, ctx.organizationId, jobId));
    if (!plan) throw new NotFoundException('Job not found');
    return plan;
  }

  async savePlan(jobId: string, input: PlanInput, ctx: RequestContext): Promise<JobPlan> {
    return this.db.withTransaction(async (client) => {
      const job = await client.query<{ status: string }>(
        `SELECT status FROM jobs WHERE id = $1 AND organization_id = $2 AND is_deleted = FALSE FOR UPDATE`,
        [jobId, ctx.organizationId],
      );
      if (job.rows.length === 0) throw new NotFoundException('Job not found');
      if (CLOSED_STATUSES.includes(job.rows[0].status)) {
        throw new ConflictException('This job is closed, so its tasks and pin can no longer change.');
      }
      await applyPlan(client, ctx.organizationId, jobId, input);
      return (await readPlan(client, ctx.organizationId, jobId)) as JobPlan;
    });
  }

  private async assertNameFree(name: string, organizationId: string, exceptId: string | null): Promise<void> {
    const clash = await this.db.query(
      `SELECT 1 FROM task_types WHERE organization_id = $1 AND LOWER(name) = LOWER($2) AND ($3::uuid IS NULL OR id <> $3)`,
      [organizationId, name, exceptId],
    );
    if (clash.rows.length > 0) throw new ConflictException(`A task called "${name}" already exists.`);
  }
}
