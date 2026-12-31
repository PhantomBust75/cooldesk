"use client";

import { RoleGate } from "@/components/auth/role-gate";
import { ApiError } from "@/lib/api/client";
import { createTaskType, fetchTaskTypes, updateTaskType } from "@/lib/api/job-plan";
import { formatMinutes } from "@/lib/job-tasks";
import { useMobileBreakpoint } from "@/hooks/use-mobile-breakpoint";
import type { TaskType } from "@/types/job-plan";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Save, X } from "lucide-react";
import { useSnackbar } from "notistack";
import { FormEvent, useState } from "react";

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid #E5E5E5",
  borderRadius: "8px",
  fontSize: "13px",
  backgroundColor: "#fff",
  color: "#171717",
};

const smallButton: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  padding: "7px 12px",
  borderRadius: "8px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
  color: "#404040",
  cursor: "pointer",
  fontSize: "13px",
};

export default function JobTasksPage() {
  const queryClient = useQueryClient();
  const isMobile = useMobileBreakpoint();
  const { enqueueSnackbar } = useSnackbar();

  const [name, setName] = useState<string>("");
  const [minutes, setMinutes] = useState<string>("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState<string>("");
  const [editMinutes, setEditMinutes] = useState<string>("");

  const tasksQuery = useQuery({ queryKey: ["task-types"], queryFn: fetchTaskTypes });

  const showError = (error: unknown) => {
    const message = error instanceof ApiError ? error.message : "Something went wrong.";
    enqueueSnackbar(message, { variant: "error" });
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["task-types"] });

  const createMutation = useMutation({
    mutationFn: () => createTaskType({ name: name.trim(), standardMinutes: Number(minutes) }),
    onSuccess: () => {
      enqueueSnackbar("Task added", { variant: "success" });
      setName("");
      setMinutes("");
      refresh();
    },
    onError: showError,
  });

  const editMutation = useMutation({
    mutationFn: (input: { id: string; name: string; standardMinutes: number }) =>
      updateTaskType(input.id, { name: input.name, standardMinutes: input.standardMinutes }),
    onSuccess: () => {
      enqueueSnackbar("Task saved", { variant: "success" });
      setEditId(null);
      refresh();
    },
    onError: showError,
  });

  const activeMutation = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) => updateTaskType(input.id, { isActive: input.isActive }),
    onSuccess: (task) => {
      enqueueSnackbar(task.isActive ? "Task restored" : "Task retired", { variant: "success" });
      refresh();
    },
    onError: showError,
  });

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !Number(minutes)) return;
    createMutation.mutate();
  };

  const startEdit = (task: TaskType) => {
    setEditId(task.id);
    setEditName(task.name);
    setEditMinutes(String(task.standardMinutes));
  };

  const tasks = tasksQuery.data ?? [];
  const sorted = [...tasks.filter((t) => t.isActive), ...tasks.filter((t) => !t.isActive)];

  return (
    <RoleGate allowedRoles={["owner", "office_staff"]}>
      <section style={{ padding: isMobile ? "16px" : "24px", maxWidth: "760px" }}>
        <h1 style={{ fontSize: "36px", fontWeight: 600, color: "#0A0A0A", margin: 0, letterSpacing: "-0.02em", lineHeight: 1.1 }}>
          Job tasks
        </h1>
        <p style={{ fontSize: "13px", color: "#737373", margin: "4px 0 20px", fontWeight: 400 }}>
          Each task&apos;s standard time adds up to a job&apos;s expected time.
        </p>

        <form onSubmit={onAdd} style={{ display: "flex", gap: "8px", marginBottom: "20px", flexWrap: "wrap" }}>
          <input
            aria-label="Task name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Task name"
            style={{ ...inputStyle, flex: "1 1 200px" }}
          />
          <input
            aria-label="Minutes"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value.replace(/[^0-9]/g, ""))}
            placeholder="Minutes"
            inputMode="numeric"
            style={{ ...inputStyle, width: "90px" }}
          />
          <button
            type="submit"
            disabled={!name.trim() || !Number(minutes) || createMutation.isPending}
            style={{
              ...smallButton,
              border: "none",
              backgroundColor: "#0A0A0A",
              color: "#fff",
              opacity: !name.trim() || !Number(minutes) ? 0.5 : 1,
            }}
          >
            <Plus size={14} strokeWidth={1.5} /> Add task
          </button>
        </form>

        {tasksQuery.isLoading ? (
          <div style={{ backgroundColor: "#FAFAFA", border: "1px solid #E5E5E5", borderRadius: "12px", padding: "18px", fontSize: "13px", color: "#737373" }}>
            Loading tasks...
          </div>
        ) : null}
        {tasksQuery.isError ? (
          <div style={{ backgroundColor: "#FAFAFA", border: "1px solid #E5E5E5", borderRadius: "12px", padding: "18px", fontSize: "13px", color: "#737373" }}>
            Unable to load tasks.
          </div>
        ) : null}
        {!tasksQuery.isLoading && !tasksQuery.isError && sorted.length === 0 ? (
          <div style={{ backgroundColor: "#FAFAFA", border: "1px solid #E5E5E5", borderRadius: "12px", padding: "18px", fontSize: "13px", color: "#737373" }}>
            No tasks yet. Add the kinds of work a job can need, with how long each usually takes.
          </div>
        ) : null}

        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {sorted.map((task) => (
            <div
              key={task.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                flexWrap: "wrap",
                backgroundColor: task.isActive ? "#fff" : "#FAFAFA",
                opacity: task.isActive ? 1 : 0.65,
                border: "1px solid #E5E5E5",
                borderRadius: "12px",
                padding: "12px 16px",
              }}
            >
              {editId === task.id ? (
                <div style={{ display: "flex", gap: "8px", flex: 1, flexWrap: "wrap" }}>
                  <input
                    aria-label={`Name of ${task.name}`}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    style={{ ...inputStyle, flex: "1 1 160px" }}
                  />
                  <input
                    aria-label={`Minutes of ${task.name}`}
                    value={editMinutes}
                    onChange={(event) => setEditMinutes(event.target.value.replace(/[^0-9]/g, ""))}
                    inputMode="numeric"
                    style={{ ...inputStyle, width: "80px" }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      editMutation.mutate({ id: task.id, name: editName.trim(), standardMinutes: Number(editMinutes) })
                    }
                    disabled={!editName.trim() || !Number(editMinutes) || editMutation.isPending}
                    style={{ ...smallButton, border: "none", backgroundColor: "#0A0A0A", color: "#fff" }}
                  >
                    <Save size={13} strokeWidth={1.5} /> Save
                  </button>
                  <button type="button" onClick={() => setEditId(null)} style={smallButton}>
                    <X size={13} strokeWidth={1.5} /> Cancel
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <div style={{ fontSize: "14px", fontWeight: 500, color: "#171717" }}>{task.name}</div>
                    <div style={{ fontSize: "12px", color: "#737373" }}>
                      {formatMinutes(task.standardMinutes)}
                      {task.isActive ? "" : " · Retired"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px" }}>
                    {task.isActive ? (
                      <>
                        <button type="button" aria-label={`Edit ${task.name}`} onClick={() => startEdit(task)} style={smallButton}>
                          Edit
                        </button>
                        <button
                          type="button"
                          aria-label={`Retire ${task.name}`}
                          onClick={() => activeMutation.mutate({ id: task.id, isActive: false })}
                          style={smallButton}
                        >
                          Retire
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Restore ${task.name}`}
                        onClick={() => activeMutation.mutate({ id: task.id, isActive: true })}
                        style={smallButton}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </section>
    </RoleGate>
  );
}
