"use client";

import { ApiError } from "@/lib/api/client";
import { importWorkHours } from "@/lib/api/operations";
import type { TechnicianDirectoryItem, WorkHoursLineError } from "@/types/operations";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Download, Upload, X } from "lucide-react";
import { useSnackbar } from "notistack";
import { useState } from "react";

const MAX_BYTES = 500_000;
const TEMPLATE_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Failure = { message: string; lines: WorkHoursLineError[] };

function lineErrors(payload: unknown): WorkHoursLineError[] {
  if (typeof payload !== "object" || payload === null || !("errors" in payload) || !Array.isArray(payload.errors)) return [];
  return payload.errors.filter(
    (e: unknown): e is WorkHoursLineError =>
      typeof e === "object" && e !== null && "line" in e && typeof e.line === "number" && "message" in e && typeof e.message === "string",
  );
}

function downloadTemplate(technicians: TechnicianDirectoryItem[]) {
  const lines = ["email,weekday,start,end,day_off"];
  for (const t of technicians) for (const day of TEMPLATE_DAYS) lines.push(`${t.email},${day},,,`);
  const url = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "working-hours.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function UploadWorkHours({ technicians, onClose }: { technicians: TechnicianDirectoryItem[]; onClose: () => void }) {
  const { enqueueSnackbar } = useSnackbar();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pickerFocused, setPickerFocused] = useState<boolean>(false);
  const active = technicians.filter((t) => t.isActive);

  const uploadMutation = useMutation({
    mutationFn: async (chosen: File) => importWorkHours(await chosen.text()),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["technician-work-hours"] });
      const people = result.technicians === 1 ? "1 technician" : `${result.technicians} technicians`;
      enqueueSnackbar(`Saved ${result.days} days of hours for ${people}`, { variant: "success" });
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError) setFailure({ message: error.message, lines: lineErrors(error.payload) });
      else setFailure({ message: "Unable to upload the file.", lines: [] });
    },
  });

  const choose = (chosen: File | null) => {
    setFailure(null);
    if (chosen && chosen.size > MAX_BYTES) {
      setFile(null);
      setFailure({ message: "The file is too big. Upload a CSV of at most 500 KB.", lines: [] });
      return;
    }
    setFile(chosen);
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.35)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 999 }}
      onClick={onClose}
    >
      <div
        style={{ backgroundColor: "#fff", borderRadius: "16px 16px 0 0", width: "100%", maxWidth: "560px", boxShadow: "0 -4px 24px rgba(0,0,0,0.10)", overflow: "hidden", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #E5E5E5", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: "14px", fontWeight: 500, color: "#171717" }}>Upload working hours</div>
            <div style={{ fontSize: "12px", color: "#737373", marginTop: "2px" }}>One line per technician per day. Days not in the file stay as they are.</div>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#737373", lineHeight: 0 }}>
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: "16px", overflowY: "auto", flex: 1 }}>
          <div style={{ fontSize: "13px", color: "#404040", lineHeight: 1.55 }}>
            <p style={{ margin: "0 0 8px" }}>
              The template lists every active technician with the seven days of the week. Fill it in with a spreadsheet and save it as CSV.
            </p>
            <ul style={{ margin: 0, paddingLeft: "18px", color: "#525252" }}>
              <li>Times use the 24-hour clock, like 09:00 and 18:00.</li>
              <li>Write yes under day_off for a day off, and leave the times empty.</li>
              <li>Lines you leave empty are skipped.</li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => downloadTemplate(active)}
            disabled={active.length === 0}
            style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: "6px", padding: "8px 14px", borderRadius: "8px", border: "1px solid #E5E5E5", backgroundColor: "#fff", color: "#404040", cursor: active.length === 0 ? "not-allowed" : "pointer", fontSize: "13px" }}
          >
            <Download size={14} strokeWidth={1.5} /> Download template
          </button>

          <label style={{ position: "relative", display: "flex", flexDirection: "column", gap: "6px", padding: "16px", border: pickerFocused ? "2px solid #0A0A0A" : "1px dashed #D4D4D4", margin: pickerFocused ? "-1px" : 0, borderRadius: "10px", backgroundColor: "#FAFAFA", cursor: "pointer" }}>
            <span style={{ fontSize: "13px", fontWeight: 500, color: "#171717" }}>{file ? file.name : "Choose the filled-in CSV file"}</span>
            <span style={{ fontSize: "12px", color: "#737373" }}>{file ? "Choose again to pick a different file." : "Columns: email, weekday, start, end, day_off"}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => { choose(e.target.files?.[0] ?? null); e.target.value = ""; }}
              onFocus={() => setPickerFocused(true)}
              onBlur={() => setPickerFocused(false)}
              style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
            />
          </label>

          {failure && (
            <div role="alert" style={{ borderRadius: "8px", border: "1px solid #FECACA", backgroundColor: "#FEF2F2", padding: "10px 12px", color: "#991B1B", fontSize: "13px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 500 }}>
                <AlertCircle size={13} strokeWidth={1.5} /> {failure.message}
              </div>
              {failure.lines.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: "18px", maxHeight: "200px", overflowY: "auto", lineHeight: 1.5 }}>
                  {failure.lines.map((e) => (
                    <li key={`${e.line}-${e.message}`}>Line {e.line}: {e.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div style={{ padding: "14px 20px", borderTop: "1px solid #E5E5E5", display: "flex", justifyContent: "flex-end", gap: "8px" }}>
          <button type="button" onClick={onClose} style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid #E5E5E5", backgroundColor: "#fff", color: "#404040", cursor: "pointer", fontSize: "13px" }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => file && uploadMutation.mutate(file)}
            disabled={!file || uploadMutation.isPending}
            style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "8px 14px", borderRadius: "8px", border: "none", backgroundColor: file ? "#0A0A0A" : "#D4D4D4", color: "#fff", cursor: file && !uploadMutation.isPending ? "pointer" : "not-allowed", fontSize: "13px" }}
          >
            <Upload size={14} strokeWidth={1.5} /> {uploadMutation.isPending ? "Uploading…" : "Upload hours"}
          </button>
        </div>
      </div>
    </div>
  );
}
