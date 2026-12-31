import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { TaskPicker } from "@/components/jobs/TaskPicker";
import type { PickedTask, TaskType } from "@/types/job-plan";

const CATALOG: TaskType[] = [
  { id: "a", name: "AC installation", standardMinutes: 120, isActive: true },
  { id: "b", name: "Gas refill", standardMinutes: 45, isActive: true },
];

function Harness({ initial = [] as PickedTask[] }: { initial?: PickedTask[] }) {
  const [value, setValue] = useState<PickedTask[]>(initial);
  return <TaskPicker catalog={CATALOG} value={value} onChange={setValue} />;
}

describe("TaskPicker", () => {
  afterEach(cleanup);

  it("adds a task twice and shows the expected time", () => {
    render(<Harness />);
    const add = screen.getByRole("button", { name: "Add AC installation" });
    fireEvent.click(add);
    fireEvent.click(add);
    expect(screen.getByText("Expected time: 4 h")).toBeInTheDocument();
  });

  it("removes one copy at a time", () => {
    render(<Harness />);
    const add = screen.getByRole("button", { name: "Add AC installation" });
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("button", { name: "Remove AC installation" }));
    expect(screen.getByText("Expected time: 2 h")).toBeInTheDocument();
  });

  it("shows a picked retired task with no add button", () => {
    render(
      <Harness initial={[{ taskTypeId: "z", name: "Old duct work", standardMinutes: 60, isRetired: true }]} />,
    );
    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Old duct work" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Old duct work" })).toBeInTheDocument();
  });

  it("asks for a task when nothing is picked", () => {
    render(<Harness />);
    expect(screen.getByText("Pick at least one task")).toBeInTheDocument();
  });
});
