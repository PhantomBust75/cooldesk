import { describe, expect, it, jest } from '@jest/globals';
import { reconcileTasks } from './job-plan.service';

describe('reconcileTasks', () => {
  it('changes nothing when the same tasks are wanted', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: 'A' }, { id: 'r2', taskTypeId: 'B' }], ['B', 'A'])).toEqual({
      removeIds: [],
      addTypeIds: [],
    });
  });

  it('keeps one of two identical tasks when one is removed', () => {
    const out = reconcileTasks([{ id: 'r1', taskTypeId: 'A' }, { id: 'r2', taskTypeId: 'A' }], ['A']);
    expect(out.removeIds).toHaveLength(1);
    expect(out.addTypeIds).toEqual([]);
  });

  it('adds only what is new, including a second copy', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: 'A' }], ['A', 'A', 'B'])).toEqual({ removeIds: [], addTypeIds: ['A', 'B'] });
  });

  it('drops rows whose catalog task no longer exists', () => {
    expect(reconcileTasks([{ id: 'r1', taskTypeId: null }], [])).toEqual({ removeIds: ['r1'], addTypeIds: [] });
  });
});

describe('createTaskType under a name race', () => {
  it('maps the unique-index violation to the same 409 as the advance check', async () => {
    const { JobPlanService } = await import('./job-plan.service');
    const db = {
      query: jest
        .fn<() => Promise<{ rows: unknown[] }>>()
        .mockResolvedValueOnce({ rows: [] }) // the advance check saw no clash
        .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' })),
    };
    const service = new JobPlanService(db as never);
    await expect(
      service.createTaskType({ name: 'Gas refill', standardMinutes: 45 }, { organizationId: 'org', userId: 'u', role: 'owner' } as never),
    ).rejects.toMatchObject({ status: 409, message: 'A task called "Gas refill" already exists.' });
  });
});
