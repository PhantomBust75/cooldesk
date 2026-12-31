"use client";

import { BaseMap } from "@/components/map/base-map";
import { PinPicker, type Pin } from "@/components/jobs/PinPicker";
import { TaskPicker } from "@/components/jobs/TaskPicker";
import { ApiError } from "@/lib/api/client";
import { fetchJobPlan, fetchTaskTypes, saveJobPlan } from "@/lib/api/job-plan";
import { formatMinutes, previewTasks } from "@/lib/job-tasks";
import type { JobPlan, PickedTask } from "@/types/job-plan";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { useState } from "react";

const smallButton: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: "8px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
  color: "#404040",
  cursor: "pointer",
  fontSize: "13px",
};

function missingLine(plan: JobPlan): string | null {
  const noTasks = plan.tasks.length === 0;
  const noPin = plan.latitude === null || plan.longitude === null;
  if (noTasks && noPin) return "Add tasks and a pin to get technician suggestions.";
  if (noTasks) return "Add tasks to get technician suggestions.";
  if (noPin) return "Add a pin to get technician suggestions.";
  return null;
}

export function JobPlanPanel({ jobId, canEdit }: { jobId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [editing, setEditing] = useState<boolean>(false);
  const [pickedTasks, setPickedTasks] = useState<PickedTask[]>([]);
  const [pin, setPin] = useState<Pin | null>(null);

  const planQuery = useQuery({ queryKey: ["job-plan", jobId], queryFn: () => fetchJobPlan(jobId) });
  const catalogQuery = useQuery({ queryKey: ["task-types"], queryFn: fetchTaskTypes, enabled: editing });

  const saveMutation = useMutation({
    mutationFn: () =>
      saveJobPlan(jobId, {
        latitude: pin?.latitude ?? null,
        longitude: pin?.longitude ?? null,
        taskTypeIds: pickedTasks.map((task) => task.taskTypeId),
      }),
    onSuccess: (plan) => {
      queryClient.setQueryData(["job-plan", jobId], plan);
      void queryClient.invalidateQueries({ queryKey: ["job-detail"] });
      enqueueSnackbar("Tasks and pin saved", { variant: "success" });
      setEditing(false);
    },
    onError: (error) => {
      enqueueSnackbar(error instanceof ApiError ? error.message : "Unable to save.", { variant: "error" });
    },
  });

  const plan = planQuery.data;

  if (planQuery.isLoading) {
    return <div style={{ fontSize: "13px", color: "#737373", padding: "12px 0" }}>Loading tasks and pin...</div>;
  }
  if (planQuery.isError || !plan) {
    return <div style={{ fontSize: "13px", color: "#737373", padding: "12px 0" }}>Unable to load tasks and pin.</div>;
  }

  const startEdit = () => {
    // Dropped catalog rows (taskTypeId null) cannot be sent back, so they are left out of editing.
    setPickedTasks(
      plan.tasks.flatMap((task) =>
        task.taskTypeId
          ? [{ taskTypeId: task.taskTypeId, name: task.name, standardMinutes: task.standardMinutes, isRetired: false }]
          : [],
      ),
    );
    setPin(plan.latitude !== null && plan.longitude !== null ? { latitude: plan.latitude, longitude: plan.longitude } : null);
    setEditing(true);
  };

  if (editing) {
    const catalog = catalogQuery.data ?? [];
    const marked = pickedTasks.map((picked) => ({
      ...picked,
      isRetired: catalog.some((task) => task.id === picked.taskTypeId && !task.isActive),
    }));
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "14px", padding: "4px 0" }}>
        <div>
          <div style={{ fontSize: "13px", fontWeight: 500, color: "#171717", marginBottom: "6px" }}>Tasks</div>
          {catalogQuery.isLoading ? (
            <div style={{ fontSize: "13px", color: "#737373" }}>Loading the task list...</div>
          ) : catalogQuery.isError ? (
            <div style={{ fontSize: "13px", color: "#737373" }}>Unable to load the task list.</div>
          ) : (
            <TaskPicker catalog={catalog} value={marked} onChange={(next) => setPickedTasks(previewTasks(plan.tasks, next))} />
          )}
        </div>
        <div>
          <div style={{ fontSize: "13px", fontWeight: 500, color: "#171717", marginBottom: "6px" }}>Map pin</div>
          <PinPicker value={pin} onChange={setPin} />
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button
            type="button"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            style={{ ...smallButton, border: "none", backgroundColor: "#0A0A0A", color: "#fff" }}
          >
            {saveMutation.isPending ? "Saving..." : "Save"}
          </button>
          <button type="button" onClick={() => setEditing(false)} style={smallButton}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const missing = missingLine(plan);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px", padding: "4px 0" }}>
      {missing ? (
        <div style={{ fontSize: "13px", color: "#92400E", backgroundColor: "#FEF3C7", border: "1px solid #FDE68A", borderRadius: "8px", padding: "10px 12px" }}>
          {missing}
        </div>
      ) : null}

      <div>
        <div style={{ fontSize: "13px", fontWeight: 500, color: "#171717", marginBottom: "6px" }}>Tasks</div>
        {plan.tasks.length === 0 ? (
          <div style={{ fontSize: "13px", color: "#737373" }}>No tasks yet</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            {plan.tasks.map((task) => (
              <div key={task.id} style={{ fontSize: "13px", color: "#171717" }}>
                {task.name}
                <span style={{ color: "#737373", marginLeft: "8px" }}>{formatMinutes(task.standardMinutes)}</span>
              </div>
            ))}
            {plan.expectedMinutes !== null ? (
              <div style={{ fontSize: "13px", color: "#404040", marginTop: "4px" }}>
                Expected time: {formatMinutes(plan.expectedMinutes)}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div>
        <div style={{ fontSize: "13px", fontWeight: 500, color: "#171717", marginBottom: "6px" }}>Map pin</div>
        {plan.latitude !== null && plan.longitude !== null ? (
          <BaseMap
            style={{ height: "220px" }}
            onReady={(map, lib) => {
              const center: [number, number] = [plan.longitude as number, plan.latitude as number];
              new lib.Marker({ color: "#0A0A0A" }).setLngLat(center).addTo(map);
              map.jumpTo({ center, zoom: 15 });
            }}
          />
        ) : (
          <div style={{ fontSize: "13px", color: "#737373" }}>No pin yet</div>
        )}
      </div>

      {canEdit ? (
        <div>
          <button type="button" onClick={startEdit} style={smallButton}>
            Edit
          </button>
        </div>
      ) : null}
    </div>
  );
}
