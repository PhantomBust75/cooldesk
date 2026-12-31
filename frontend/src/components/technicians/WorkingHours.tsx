"use client";

import { ApiError } from "@/lib/api/client";
import { fetchWorkHours, saveWorkHours } from "@/lib/api/operations";
import { useMobileBreakpoint } from "@/hooks/use-mobile-breakpoint";
import type { WorkDay } from "@/types/operations";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Save } from "lucide-react";
import { useSnackbar } from "notistack";
import { useState } from "react";

type Mode = "unset" | "working" | "off";
type Row = { mode: Mode; start: string; end: string };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Shown Monday first; stored with 0 = Sunday.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MODES: { value: Mode; label: string }[] = [
  { value: "working", label: "Working" },
  { value: "off", label: "Day off" },
  { value: "unset", label: "Not set" },
];

function toRows(days: WorkDay[]): Row[] {
  return DAY_NAMES.map((_, weekday) => {
    const day = days.find((d) => d.weekday === weekday);
    if (!day) return { mode: "unset", start: "", end: "" };
    if (day.isDayOff) return { mode: "off", start: "", end: "" };
    return { mode: "working", start: day.startTime ?? "", end: day.endTime ?? "" };
  });
}

function toDays(rows: Row[]): WorkDay[] {
  return rows.flatMap((row, weekday): WorkDay[] => {
    if (row.mode === "unset") return [];
    if (row.mode === "off") return [{ weekday, isDayOff: true, startTime: null, endTime: null }];
    return [{ weekday, isDayOff: false, startTime: row.start, endTime: row.end }];
  });
}

function rowProblem(row: Row): string | null {
  if (row.mode !== "working") return null;
  if (!row.start || !row.end) return "Enter a start and an end time.";
  if (row.end <= row.start) return "The end time must be after the start time.";
  return null;
}

function listDays(names: string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function WorkingHours({ technicianId, technicianName }: { technicianId: string; technicianName: string }) {
  const { enqueueSnackbar } = useSnackbar();
  const isMobile = useMobileBreakpoint();
  const queryClient = useQueryClient();
  const queryKey = ["technician-work-hours", technicianId];
  const hoursQuery = useQuery({ queryKey, queryFn: () => fetchWorkHours(technicianId) });
  // null until the first change, so the rows follow whatever the server last sent.
  const [draft, setDraft] = useState<Row[] | null>(null);

  const saveMutation = useMutation({
    mutationFn: (rows: Row[]) => saveWorkHours(technicianId, toDays(rows)),
    onSuccess: (days) => {
      queryClient.setQueryData(queryKey, days);
      setDraft(null);
      enqueueSnackbar("Working hours saved", { variant: "success" });
    },
    onError: (error) => {
      enqueueSnackbar(error instanceof ApiError ? error.message : "Unable to save working hours.", { variant: "error" });
    },
  });

  if (hoursQuery.isLoading) return <div style={{ padding: "40px", fontSize: "13px", color: "#737373" }}>Loading…</div>;
  if (hoursQuery.isError) return <div style={{ padding: "40px", fontSize: "13px", color: "#EF4444" }}>Failed to load working hours.</div>;

  const rows = draft ?? toRows(hoursQuery.data ?? []);
  const unsetNames = WEEK_ORDER.filter((d) => rows[d].mode === "unset").map((d) => DAY_NAMES[d]);
  const hasProblem = rows.some((row) => rowProblem(row) !== null);

  const update = (weekday: number, change: Partial<Row>) => {
    setDraft(rows.map((row, i) => (i === weekday ? { ...row, ...change } : row)));
  };

  const chooseMode = (weekday: number, mode: Mode) => {
    const row = rows[weekday];
    if (mode !== "working" || (row.start && row.end)) return update(weekday, { mode });
    // Start from the hours of another working day, as most days share them.
    const other = WEEK_ORDER.map((d) => rows[d]).find((r) => r.mode === "working" && r.start && r.end);
    update(weekday, { mode, start: other?.start ?? "09:00", end: other?.end ?? "18:00" });
  };

  return (
    <div style={{ padding: isMobile ? "16px" : "24px 40px 40px", maxWidth: "720px" }}>
      <p style={{ fontSize: "13px", color: "#737373", margin: "0 0 16px", lineHeight: 1.5 }}>
        Automatic assignment only suggests {technicianName} on working days, inside these hours.
      </p>

      {unsetNames.length > 0 && (
        <div style={{ display: "flex", gap: "8px", alignItems: "flex-start", borderRadius: "8px", border: "1px solid #FDE68A", backgroundColor: "#FFFBEB", padding: "10px 12px", marginBottom: "16px", fontSize: "13px", color: "#92400E", lineHeight: 1.45 }}>
          <AlertTriangle size={14} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: "2px" }} />
          <span>
            {unsetNames.length === 7
              ? `No hours entered yet. ${technicianName} won't be suggested for jobs until you add them.`
              : `No hours entered for ${listDays(unsetNames)}. ${technicianName} won't be suggested for jobs on ${unsetNames.length === 1 ? "that day" : "those days"}.`}
          </span>
        </div>
      )}

      <div style={{ border: "1px solid #E5E5E5", borderRadius: "12px", overflow: "hidden" }}>
        {WEEK_ORDER.map((weekday, index) => {
          const row = rows[weekday];
          const problem = rowProblem(row);
          return (
            <div key={weekday} style={{ padding: "12px 16px", borderTop: index === 0 ? "none" : "1px solid #F0F0F0", backgroundColor: row.mode === "unset" ? "#FCFCFC" : "#fff" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", minHeight: "36px" }}>
                <span style={{ width: "96px", fontSize: "14px", fontWeight: 500, color: "#171717" }}>{DAY_NAMES[weekday]}</span>
                <div role="radiogroup" aria-label={`${DAY_NAMES[weekday]} hours`} style={{ display: "inline-flex", border: "1px solid #E5E5E5", borderRadius: "8px", padding: "2px", backgroundColor: "#FAFAFA" }}>
                  {MODES.map((m) => {
                    const selected = row.mode === m.value;
                    return (
                      <button
                        key={m.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => chooseMode(weekday, m.value)}
                        style={{
                          padding: "5px 10px", borderRadius: "6px", border: "none", cursor: "pointer", fontSize: "12px",
                          fontWeight: selected ? 600 : 400,
                          backgroundColor: selected ? "#fff" : "transparent",
                          color: selected ? "#0A0A0A" : "#737373",
                          boxShadow: selected ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {row.mode === "working" && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px", color: "#737373" }}>
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[weekday]} start`}
                      value={row.start}
                      onChange={(e) => update(weekday, { start: e.target.value })}
                      style={{ padding: "6px 8px", border: "1px solid #E5E5E5", borderRadius: "6px", fontSize: "13px", color: "#171717" }}
                    />
                    to
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[weekday]} end`}
                      value={row.end}
                      onChange={(e) => update(weekday, { end: e.target.value })}
                      style={{ padding: "6px 8px", border: `1px solid ${problem ? "#FCA5A5" : "#E5E5E5"}`, borderRadius: "6px", fontSize: "13px", color: "#171717" }}
                    />
                  </span>
                )}
              </div>
              {problem && <div style={{ fontSize: "12px", color: "#B91C1C", marginTop: "6px", paddingLeft: isMobile ? 0 : "108px" }}>{problem}</div>}
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
        {draft && (
          <button
            type="button"
            onClick={() => setDraft(null)}
            disabled={saveMutation.isPending}
            style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid #E5E5E5", backgroundColor: "#fff", color: "#404040", cursor: "pointer", fontSize: "13px" }}
          >
            Undo changes
          </button>
        )}
        <button
          type="button"
          onClick={() => saveMutation.mutate(rows)}
          disabled={!draft || hasProblem || saveMutation.isPending}
          style={{
            display: "inline-flex", alignItems: "center", gap: "6px", padding: "8px 14px", borderRadius: "8px", border: "none", fontSize: "13px",
            backgroundColor: !draft || hasProblem ? "#D4D4D4" : "#0A0A0A", color: "#fff",
            cursor: !draft || hasProblem || saveMutation.isPending ? "not-allowed" : "pointer",
          }}
        >
          <Save size={14} strokeWidth={1.5} /> {saveMutation.isPending ? "Saving…" : "Save hours"}
        </button>
      </div>
    </div>
  );
}
