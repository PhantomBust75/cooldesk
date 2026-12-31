"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useSnackbar } from "notistack";
import { fetchOfficeTechnicians } from "@/lib/api/office";
import { fetchTechnicianQueue, moveJobToTechnician, reorderTechnicianQueue } from "@/lib/api/operations";
import { ApiError } from "@/lib/api/client";
import { APP_TIME_ZONE } from "@/lib/format-date";
import { JobTypeChip } from "@/components/ui/job-type-chip";
import type { QueueJob } from "@/types/operations";

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

function estimateLabel(job: QueueJob): string {
  if (!job.estimatedStart || !job.estimatedFinish) return "—";
  return `Est. ${clockTime(job.estimatedStart)}–${clockTime(job.estimatedFinish)}`;
}

const card: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  padding: "12px 14px",
  borderRadius: "10px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
};

const muted: React.CSSProperties = { color: "#737373", fontSize: "12px" };

const sectionTitle: React.CSSProperties = {
  margin: "0 0 8px",
  fontSize: "12px",
  fontWeight: 600,
  color: "#525252",
  letterSpacing: "0.04em",
  textTransform: "uppercase",
};

const overrunBadge: React.CSSProperties = {
  fontSize: "11px",
  padding: "2px 8px",
  borderRadius: "999px",
  backgroundColor: "#FEE2E2",
  color: "#991B1B",
  whiteSpace: "nowrap",
};

const arrowButton = (enabled: boolean): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "24px",
  height: "24px",
  borderRadius: "6px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
  color: enabled ? "#404040" : "#D4D4D4",
  cursor: enabled ? "pointer" : "not-allowed",
});

export function QueueView({ technicianId }: { technicianId: string }) {
  const { enqueueSnackbar } = useSnackbar();
  const queryClient = useQueryClient();

  const queueQuery = useQuery({
    queryKey: ["technician-queue", technicianId],
    queryFn: () => fetchTechnicianQueue(technicianId),
    refetchOnWindowFocus: true,
  });

  const techniciansQuery = useQuery({
    queryKey: ["office", "technicians"],
    queryFn: fetchOfficeTechnicians,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["technician-queue", technicianId] });
  };

  const onError = (error: unknown) => {
    enqueueSnackbar(error instanceof ApiError ? error.message : "Something went wrong", { variant: "error" });
    void queueQuery.refetch();
  };

  const reorderMutation = useMutation({
    mutationFn: ({ jobId, direction }: { jobId: string; direction: "up" | "down" }) =>
      reorderTechnicianQueue(technicianId, jobId, direction),
    onSuccess: refresh,
    onError,
  });

  const moveMutation = useMutation({
    mutationFn: ({ jobId, toTechnicianId }: { jobId: string; toTechnicianId: string }) =>
      moveJobToTechnician(jobId, toTechnicianId),
    onSuccess: (_result, { toTechnicianId }) => {
      const name = techniciansQuery.data?.find((t) => t.id === toTechnicianId)?.name ?? "the technician";
      enqueueSnackbar(
        toTechnicianId === technicianId ? "Added to today's queue" : `Moved to ${name}`,
        { variant: "success" },
      );
      refresh();
    },
    onError,
  });

  if (queueQuery.isPending) {
    return <div style={{ padding: "24px", fontSize: "13px", color: "#737373" }}>Loading queue…</div>;
  }
  if (queueQuery.isError) {
    return <div style={{ padding: "24px", fontSize: "13px", color: "#EF4444" }}>Could not load the queue.</div>;
  }

  const data = queueQuery.data;
  const others = (techniciansQuery.data ?? []).filter((t) => t.id !== technicianId);
  const working = reorderMutation.isPending || moveMutation.isPending;

  const moveSelect = (job: QueueJob) => (
    <select
      value=""
      disabled={working}
      onChange={(event) => {
        if (event.target.value) moveMutation.mutate({ jobId: job.jobId, toTechnicianId: event.target.value });
      }}
      style={{ padding: "4px 6px", fontSize: "12px", border: "1px solid #E5E5E5", borderRadius: "6px", color: "#737373", backgroundColor: "#fff" }}
    >
      <option value="">Move to…</option>
      {others.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );

  const jobRow = (job: QueueJob, extras?: React.ReactNode) => (
    <div key={job.jobId} style={card}>
      <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontSize: "14px", fontWeight: 600, color: "#171717" }}>{job.customerName ?? "—"}</span>
          <JobTypeChip type={job.type as "installation" | "complaint"} />
          {job.isRevisit && (
            <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "999px", backgroundColor: "#EDE9FE", color: "#5B21B6" }}>
              Revisit
            </span>
          )}
        </div>
        <span style={muted}>
          {estimateLabel(job)}
          {job.bookedAt ? ` · booked ${clockTime(job.bookedAt)}` : ""}
          {` · ${job.expectedMinutes} min`}
        </span>
      </div>
      {job.overrunsShift && <span style={overrunBadge}>won&apos;t finish before shift end</span>}
      {extras}
    </div>
  );

  return (
    <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: "20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {!data.onShift && <span style={{ ...muted, fontSize: "13px" }}>Off shift</span>}
        {data.shiftEnd && <span style={muted}>Shift ends {clockTime(data.shiftEnd)}</span>}
        {data.estimated && (
          <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "999px", backgroundColor: "#FEF3C7", color: "#92400E" }}>
            times estimated
          </span>
        )}
      </div>

      <div>
        <h3 style={sectionTitle}>Now</h3>
        {data.current ? jobRow(data.current) : (
          <div style={{ ...card, color: "#737373", fontSize: "13px" }}>
            {data.onShift ? "No current job" : "Off shift"}
          </div>
        )}
      </div>

      <div>
        <h3 style={sectionTitle}>Up next</h3>
        {data.queue.length === 0 ? (
          <div style={{ ...card, color: "#737373", fontSize: "13px" }}>Nothing queued for today.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {data.queue.map((job, index) =>
              jobRow(
                job,
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button
                    type="button"
                    aria-label="Move up"
                    disabled={index === 0 || working}
                    onClick={() => reorderMutation.mutate({ jobId: job.jobId, direction: "up" })}
                    style={arrowButton(index > 0 && !working)}
                  >
                    <ChevronUp size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={index === data.queue.length - 1 || working}
                    onClick={() => reorderMutation.mutate({ jobId: job.jobId, direction: "down" })}
                    style={arrowButton(index < data.queue.length - 1 && !working)}
                  >
                    <ChevronDown size={14} strokeWidth={1.5} />
                  </button>
                  {moveSelect(job)}
                </div>,
              ),
            )}
          </div>
        )}
      </div>

      {data.earlier.length > 0 && (
        <div>
          <h3 style={sectionTitle}>From an earlier day</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {data.earlier.map((job) =>
              jobRow(
                job,
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => moveMutation.mutate({ jobId: job.jobId, toTechnicianId: technicianId })}
                    style={{ padding: "5px 10px", borderRadius: "6px", border: "1px solid #E5E5E5", backgroundColor: "#fff", fontSize: "12px", color: "#171717", cursor: working ? "not-allowed" : "pointer" }}
                  >
                    Add to today&apos;s queue
                  </button>
                  {moveSelect(job)}
                </div>,
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
