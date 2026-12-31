"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { approveSuggestion, fetchSuggestions } from "@/lib/api/assignment";
import { fetchOfficeTechnicians } from "@/lib/api/office";
import { ApiError } from "@/lib/api/client";
import { APP_TIME_ZONE } from "@/lib/format-date";
import type { Suggestion, SuggestionUnavailableReason } from "@/types/assignment";

const REASON_COPY: Record<SuggestionUnavailableReason, string> = {
  no_pin: "Add a map pin first (Tasks and pin).",
  no_tasks: "Add tasks first (Tasks and pin).",
  not_today: "Suggestions work on the day of the job.",
  job_closed: "This job is closed.",
  no_hours_today: "No technician has working hours today.",
  nobody_on_shift: "Nobody is on shift right now.",
  nobody_reporting: "Nobody on shift is reporting their location.",
  nobody_fits: "Nobody can fit this job before their shift ends.",
};

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

const panel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  padding: "12px",
  border: "1px solid #E5E5E5",
  borderRadius: "8px",
  backgroundColor: "#FAFAFA",
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  padding: "8px 10px",
  borderRadius: "6px",
  backgroundColor: "#fff",
  border: "1px solid #ECECEC",
};

const muted: React.CSSProperties = { color: "#737373", fontSize: "13px" };

const chip: React.CSSProperties = {
  fontSize: "12px",
  padding: "2px 8px",
  borderRadius: "999px",
  backgroundColor: "#FEF3C7",
  color: "#92400E",
};

const approveButton: React.CSSProperties = {
  marginLeft: "auto",
  padding: "6px 14px",
  borderRadius: "6px",
  border: "none",
  backgroundColor: "#171717",
  color: "#fff",
  cursor: "pointer",
  fontSize: "13px",
};

export function SuggestPanel({ jobId, onDone }: { jobId: string; onDone?: () => void }) {
  const { enqueueSnackbar } = useSnackbar();
  const queryClient = useQueryClient();
  const [pickedId, setPickedId] = useState<string>("");

  const suggestionsQuery = useQuery({
    queryKey: ["suggestions", jobId],
    queryFn: () => fetchSuggestions(jobId),
    staleTime: 0,
    // A refocus must not silently spend Google quota; Refresh is the explicit re-ask.
    refetchOnWindowFocus: false,
  });

  const techniciansQuery = useQuery({
    queryKey: ["office", "technicians"],
    queryFn: fetchOfficeTechnicians,
  });

  const approveMutation = useMutation({
    mutationFn: (technicianId: string) => approveSuggestion(jobId, technicianId),
    onSuccess: (result, technicianId) => {
      const data = suggestionsQuery.data;
      const name =
        (data?.available ? data.suggestions.find((s) => s.technicianId === technicianId)?.name : undefined) ??
        techniciansQuery.data?.find((t) => t.id === technicianId)?.name ??
        "the technician";
      enqueueSnackbar(result.queuePosition > 1 ? `Added to ${name}'s queue` : `Assigned to ${name}`, {
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["suggestions", jobId] });
      onDone?.();
    },
    onError: (error) => {
      enqueueSnackbar(error instanceof ApiError ? error.message : "Could not assign the job", { variant: "error" });
      void suggestionsQuery.refetch();
    },
  });

  if (suggestionsQuery.isPending) {
    return <div style={panel}><span style={muted}>Finding technicians…</span></div>;
  }
  if (suggestionsQuery.isError) {
    return <div style={panel}><span style={muted}>Could not load suggestions.</span></div>;
  }

  const data = suggestionsQuery.data;

  const pickSomeoneElse = (
    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
      <span style={muted}>Pick someone else</span>
      <select
        value={pickedId}
        onChange={(event) => setPickedId(event.target.value)}
        style={{ padding: "6px", borderRadius: "6px", border: "1px solid #D4D4D4", fontSize: "13px" }}
      >
        <option value="">Choose a technician…</option>
        {(techniciansQuery.data ?? []).map((tech) => (
          <option key={tech.id} value={tech.id}>
            {tech.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        style={{ ...approveButton, marginLeft: 0, opacity: pickedId && !approveMutation.isPending ? 1 : 0.5 }}
        disabled={!pickedId || approveMutation.isPending}
        onClick={() => approveMutation.mutate(pickedId)}
      >
        Assign
      </button>
    </div>
  );

  if (!data.available) {
    return (
      <div style={panel}>
        <span style={{ fontSize: "14px" }}>{REASON_COPY[data.reason]}</span>
        {(data.reason === "nobody_fits" ||
          data.reason === "nobody_reporting" ||
          data.reason === "nobody_on_shift" ||
          data.reason === "no_hours_today") &&
          pickSomeoneElse}
      </div>
    );
  }

  const availability = (s: Suggestion) =>
    s.busy ? `Busy — ${s.queueLength} in queue, free at ${clockTime(s.freeAt)}` : "Free now";
  const shiftEnds = (s: Suggestion) =>
    clockTime(new Date(Date.parse(data.computedAt) + s.shiftLeftMinutes * 60_000).toISOString());

  return (
    <div style={panel}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <strong style={{ fontSize: "14px" }}>Suggested technicians</strong>
        {data.estimated && <span style={chip}>times estimated</span>}
        <button
          type="button"
          onClick={() => void suggestionsQuery.refetch()}
          style={{ marginLeft: "auto", background: "none", border: "none", color: "#2563EB", cursor: "pointer", fontSize: "13px" }}
        >
          Refresh
        </button>
      </div>
      {data.suggestions.map((s) => (
        <div key={s.technicianId} style={rowStyle}>
          <span style={{ ...muted, width: "18px" }}>{s.rank}</span>
          <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
            <span style={{ fontSize: "14px", fontWeight: 600 }}>{s.name}</span>
            <span style={muted}>
              {s.travelMinutes} min away · {availability(s)} · Shift ends {shiftEnds(s)}
            </span>
          </div>
          {s.lateByMinutes !== null && <span style={chip}>late by {s.lateByMinutes} min</span>}
          <button
            type="button"
            style={{ ...approveButton, opacity: approveMutation.isPending ? 0.5 : 1 }}
            disabled={approveMutation.isPending}
            onClick={() => approveMutation.mutate(s.technicianId)}
          >
            Approve
          </button>
        </div>
      ))}
      {pickSomeoneElse}
    </div>
  );
}
