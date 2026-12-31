import type { JobTask, PickedTask } from "@/types/job-plan";

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function totalMinutes(tasks: PickedTask[]): number {
  return tasks.reduce((sum, task) => sum + task.standardMinutes, 0);
}

/**
 * What the job's tasks will be after a save: the backend keeps an existing row, with its saved name
 * and minutes, for each picked copy it can match (TSK-04), and only extras take the catalog's
 * current values. The editor previews with this so the expected time matches what gets saved.
 */
export function previewTasks(existing: JobTask[], picked: PickedTask[]): PickedTask[] {
  const pool = new Map<string, JobTask[]>();
  for (const row of existing) {
    if (!row.taskTypeId) continue;
    const rows = pool.get(row.taskTypeId) ?? [];
    rows.push(row);
    pool.set(row.taskTypeId, rows);
  }
  return picked.map((copy) => {
    const row = pool.get(copy.taskTypeId)?.shift();
    return row ? { ...copy, name: row.name, standardMinutes: row.standardMinutes } : copy;
  });
}
