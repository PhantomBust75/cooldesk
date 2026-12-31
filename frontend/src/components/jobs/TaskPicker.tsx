"use client";

import { Minus, Plus } from "lucide-react";
import { formatMinutes, totalMinutes } from "@/lib/job-tasks";
import type { PickedTask, TaskType } from "@/types/job-plan";

const stepButton: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "26px",
  height: "26px",
  borderRadius: "6px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
  color: "#404040",
  cursor: "pointer",
};

export function TaskPicker({
  catalog,
  value,
  onChange,
}: {
  catalog: TaskType[];
  value: PickedTask[];
  onChange: (next: PickedTask[]) => void;
}) {
  const active = catalog.filter((task) => task.isActive);
  // A picked task whose catalog entry is retired (or gone) keeps its own row below.
  const retiredPicked = value.filter(
    (picked) => picked.isRetired || !active.some((task) => task.id === picked.taskTypeId),
  );

  const countOf = (taskTypeId: string) => value.filter((picked) => picked.taskTypeId === taskTypeId).length;

  const add = (task: TaskType) => {
    onChange([
      ...value,
      { taskTypeId: task.id, name: task.name, standardMinutes: task.standardMinutes, isRetired: false },
    ]);
  };

  const removeLast = (taskTypeId: string) => {
    const index = value.map((picked) => picked.taskTypeId).lastIndexOf(taskTypeId);
    if (index >= 0) onChange([...value.slice(0, index), ...value.slice(index + 1)]);
  };

  const row: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "10px",
    padding: "8px 10px",
    border: "1px solid #E5E5E5",
    borderRadius: "8px",
    backgroundColor: "#fff",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {active.map((task) => {
        const count = countOf(task.id);
        return (
          <div key={task.id} style={row}>
            <div style={{ fontSize: "13px", color: "#171717" }}>
              {task.name}
              <span style={{ color: "#737373", marginLeft: "8px" }}>{formatMinutes(task.standardMinutes)}</span>
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                aria-label={`Remove ${task.name}`}
                onClick={() => removeLast(task.id)}
                disabled={count === 0}
                style={{ ...stepButton, opacity: count === 0 ? 0.4 : 1, cursor: count === 0 ? "default" : "pointer" }}
              >
                <Minus size={13} strokeWidth={1.5} />
              </button>
              <span style={{ fontSize: "13px", minWidth: "16px", textAlign: "center", color: "#171717" }}>{count}</span>
              <button type="button" aria-label={`Add ${task.name}`} onClick={() => add(task)} style={stepButton}>
                <Plus size={13} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        );
      })}

      {retiredPicked.map((picked, index) => (
        <div key={`${picked.taskTypeId}-${index}`} style={{ ...row, backgroundColor: "#FAFAFA", opacity: 0.8 }}>
          <div style={{ fontSize: "13px", color: "#171717" }}>
            {picked.name}
            <span style={{ color: "#737373", marginLeft: "8px" }}>{formatMinutes(picked.standardMinutes)}</span>
            <span
              style={{
                marginLeft: "8px",
                fontSize: "11px",
                color: "#92400E",
                backgroundColor: "#FEF3C7",
                borderRadius: "4px",
                padding: "1px 6px",
              }}
            >
              Retired
            </span>
          </div>
          <button
            type="button"
            aria-label={`Remove ${picked.name}`}
            onClick={() => removeLast(picked.taskTypeId)}
            style={stepButton}
          >
            <Minus size={13} strokeWidth={1.5} />
          </button>
        </div>
      ))}

      <div style={{ fontSize: "13px", color: "#404040", marginTop: "4px" }}>
        {value.length === 0 ? "Pick at least one task" : `Expected time: ${formatMinutes(totalMinutes(value))}`}
      </div>
    </div>
  );
}
