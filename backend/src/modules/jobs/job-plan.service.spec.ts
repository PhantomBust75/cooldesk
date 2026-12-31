import { describe, expect, it } from '@jest/globals';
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
