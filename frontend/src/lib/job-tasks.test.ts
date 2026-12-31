import { describe, expect, it } from "vitest";
import { formatMinutes, previewTasks, totalMinutes } from "@/lib/job-tasks";
import type { JobTask, PickedTask } from "@/types/job-plan";

function picked(standardMinutes: number): PickedTask {
  return { taskTypeId: "t", name: "Task", standardMinutes, isRetired: false };
}

describe("formatMinutes", () => {
  it("shows minutes under an hour", () => {
    expect(formatMinutes(45)).toBe("45 min");
  });

  it("shows whole hours without minutes", () => {
    expect(formatMinutes(120)).toBe("2 h");
  });

  it("shows hours and minutes together", () => {
    expect(formatMinutes(150)).toBe("2 h 30 min");
  });
});

describe("totalMinutes", () => {
  it("adds up every picked task", () => {
    expect(totalMinutes([picked(120), picked(120), picked(45)])).toBe(285);
  });
});

describe("previewTasks", () => {
  const existing: JobTask[] = [{ id: "r1", taskTypeId: "a", name: "AC installation", standardMinutes: 120 }];
  const catalogCopy: PickedTask = { taskTypeId: "a", name: "AC installation", standardMinutes: 200, isRetired: false };

  it("re-prices a re-added copy to the job's own minutes, as the save will", () => {
    expect(previewTasks(existing, [catalogCopy])[0].standardMinutes).toBe(120);
  });

  it("prices only the extra copy at the catalog's current minutes", () => {
    expect(previewTasks(existing, [catalogCopy, catalogCopy]).map((t) => t.standardMinutes)).toEqual([120, 200]);
  });
});
