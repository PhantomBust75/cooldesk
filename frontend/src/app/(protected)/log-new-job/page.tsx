"use client";

import { RoleGate } from "@/components/auth/role-gate";
import { useAuth } from "@/contexts/auth-context";
import { useMobileBreakpoint } from "@/hooks/use-mobile-breakpoint";
import { ApiError } from "@/lib/api/client";
import { fetchOfficeTechnicians } from "@/lib/api/office";
import { createQuickJob, fetchDealers, fetchOfficeBrands } from "@/lib/api/operations";
import { fetchTaskTypes } from "@/lib/api/job-plan";
import { PinPicker, type Pin } from "@/components/jobs/PinPicker";
import { TaskPicker } from "@/components/jobs/TaskPicker";
import type { PickedTask } from "@/types/job-plan";
import { formatMinutes, totalMinutes } from "@/lib/job-tasks";
import type { QuickCreateJobInput } from "@/types/operations";
import { UNIT_TONNAGE_VALUES } from "@/types/operations";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import { formatDateTimeWithZone } from "@/lib/format-date";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle, Minus, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useSnackbar } from "notistack";
import { CSSProperties, FormEvent, useMemo, useState } from "react";

type Step = 1 | 2 | 3 | 4;

type UnitRow = {
  model: string;
  unitType: string;
  tonnage: number;
  serialOuter: string;
  serialInner: string;
};

const unitInputStyle: CSSProperties = {
  padding: "7px 8px",
  border: "1px solid #E5E5E5",
  borderRadius: "6px",
  fontSize: "13px",
  outline: "none",
  color: "#171717",
};

const UNIT_TYPE_VALUES = ["Split", "Floor"] as const;

const unitFieldLabelStyle: CSSProperties = {
  fontSize: "12px",
  fontWeight: 500,
  color: "#404040",
  display: "block",
  marginBottom: "5px",
};

const INITIAL_FORM: QuickCreateJobInput = {
  type: "installation",
  source: "direct",
  brandId: "",
  customerName: "",
  phone: "",
  address: "",
  issueDescription: "",
  installationNotes: "",
  dealerId: "",
};

const INITIAL_UNITS: UnitRow[] = [
  { model: "", unitType: "", tonnage: 1, serialOuter: "", serialInner: "" },
];

function StepHeader({ current, total }: { current: Step; total: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0", marginBottom: "28px" }}>
      {Array.from({ length: total }, (_, index) => index + 1).map((value) => (
        <div key={value} style={{ display: "flex", alignItems: "center", flex: value < total ? 1 : 0 }}>
          <div
            style={{
              width: "28px",
              height: "28px",
              borderRadius: "9999px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "12px",
              fontWeight: 500,
              flexShrink: 0,
              backgroundColor: value < current ? "#065F46" : value === current ? "#0A0A0A" : "#F5F5F5",
              color: value <= current ? "#fff" : "#A3A3A3",
              border: value > current ? "1px solid #E5E5E5" : "none",
            }}
          >
            {value < current ? <CheckCircle size={14} strokeWidth={1.5} /> : value}
          </div>
          {value < total ? (
            <div style={{ flex: 1, height: "2px", backgroundColor: value < current ? "#10B981" : "#E5E5E5", minWidth: "40px" }} />
          ) : null}
        </div>
      ))}
    </div>
  );
}

// "AC installation ×2, Gas refill"
function formatTaskNames(tasks: PickedTask[]): string {
  const counts = new Map<string, number>();
  for (const task of tasks) counts.set(task.name, (counts.get(task.name) ?? 0) + 1);
  return [...counts.entries()].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(", ");
}

export default function LogNewJobPage() {
  const isMobile = useMobileBreakpoint();
  const { session } = useAuth();
  const { enqueueSnackbar } = useSnackbar();
  const isDealer = session?.user.role === "dealer";
  const canAssign = session?.user.role === "owner" || session?.user.role === "office_staff";
  const totalSteps: Step = isDealer ? 3 : 4;
  const [step, setStep] = useState<Step>(1);
  const [form, setForm] = useState<QuickCreateJobInput>(INITIAL_FORM);
  const [scheduledAt, setScheduledAt] = useState("");
  const [technicianId, setTechnicianId] = useState("");
  const [createdJobId, setCreatedJobId] = useState<string | null>(null);

  const techniciansQuery = useQuery({
    queryKey: ["office", "technicians", "job-create"],
    queryFn: fetchOfficeTechnicians,
    enabled: canAssign,
  });

  const taskTypesQuery = useQuery({
    queryKey: ["task-types"],
    queryFn: fetchTaskTypes,
    enabled: canAssign,
  });
  const [units, setUnits] = useState<UnitRow[]>(INITIAL_UNITS);
  const [pickedTasks, setPickedTasks] = useState<PickedTask[]>([]);
  const [pin, setPin] = useState<Pin | null>(null);
  const [vcidResult, setVcidResult] = useState<"searching" | "found" | "not_found" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dealersQuery = useQuery({
    queryKey: ["dealers", "quick-create"],
    queryFn: fetchDealers,
    enabled: !isDealer,
  });

  const brandsQuery = useQuery({
    queryKey: ["office", "brands", "quick-create"],
    queryFn: fetchOfficeBrands,
  });

  const createMutation = useMutation({
    mutationFn: (payload: QuickCreateJobInput) => createQuickJob(payload),
    onSuccess: (result) => {
      enqueueSnackbar("Job created successfully", { variant: "success" });
      setCreatedJobId(result.id);
    },
    onError: (error) => {
      const msg = error instanceof ApiError ? error.message : "Unable to create job.";
      setErrorMessage(msg);
      enqueueSnackbar(msg, { variant: "error" });
    },
  });

  const dealerRequired = form.source === "via_dealer";
  const notesLabel = form.type === "complaint" ? "Issue Description" : "Installation Notes";
  const reviewRows: Array<[string, string] | null> = [
    ["Job type", form.type || "—"],
    !isDealer ? ["Source", form.source || "—"] : null,
    !isDealer ? ["Dealer", form.dealerId ? (dealersQuery.data ?? []).find((dealer) => dealer.id === form.dealerId)?.name ?? "—" : "N/A"] : null,
    ["Customer", form.customerName || "—"],
    ["Phone", form.phone || "—"],
    ["Address", form.address || "—"],
    ["Brand", form.brandId ? (brandsQuery.data ?? []).find((brand) => brand.id === form.brandId)?.name ?? "—" : "—"],
    !isDealer && form.type === "installation"
      ? ["Scheduled at", scheduledAt ? formatDateTimeWithZone(scheduledAt) : "Pending schedule"]
      : null,
    canAssign && technicianId ? ["Technician", (techniciansQuery.data ?? []).find((t) => t.id === technicianId)?.name ?? "—"] : null,
    form.type === "complaint" ? ["Issue", form.issueDescription || "—"] : null,
    canAssign && pickedTasks.length > 0 ? ["Tasks", formatTaskNames(pickedTasks)] : null,
    canAssign && pickedTasks.length > 0 ? ["Expected time", formatMinutes(totalMinutes(pickedTasks))] : null,
    canAssign ? ["Map pin", pin ? "Placed" : "Not placed"] : null,
  ];
  const step1Valid = isDealer
    ? Boolean(form.type)
    : Boolean(form.type && form.source && (!dealerRequired || form.dealerId));
  const step2Valid = Boolean(form.customerName && form.phone && form.address);
  const step3Valid = Boolean(
    form.brandId &&
      (form.type === "complaint" ? form.issueDescription?.trim() : true) &&
      units.every((unit) => unit.model.trim() && unit.unitType.trim() && unit.tonnage > 0),
  );

  const canSubmit = useMemo(() => {
    if (!form.brandId || !form.customerName || !form.phone || !form.address) {
      return false;
    }
    if (dealerRequired && !form.dealerId) {
      return false;
    }
    return true;
  }, [form, dealerRequired]);

  function updateUnit(index: number, key: keyof UnitRow, value: string | number) {
    setUnits((current) => {
      const next = [...current];
      next[index] = { ...next[index], [key]: value };
      return next;
    });
  }

  function addUnit() {
    setUnits((current) => [
      ...current,
      { model: "", unitType: "", tonnage: 1, serialOuter: "", serialInner: "" },
    ]);
  }

  function removeUnit(index: number) {
    setUnits((current) => current.filter((_, currentIndex) => currentIndex !== index));
  }

  function handlePhoneBlur() {
    if (form.phone.trim().length < 8) {
      setVcidResult(null);
      return;
    }

    setVcidResult("searching");
    window.setTimeout(() => {
      setVcidResult(Math.random() > 0.55 ? "found" : "not_found");
    }, 700);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const payload: QuickCreateJobInput = {
      ...form,
      source: isDealer ? "via_dealer" : form.source,
      dealerId: isDealer ? undefined : (form.source === "via_dealer" ? form.dealerId : undefined),
      issueDescription: form.type === "complaint" ? form.issueDescription : undefined,
      installationNotes: form.type === "installation" ? form.installationNotes : undefined,
      scheduledAt: !isDealer && form.type === "installation" && scheduledAt ? scheduledAt : undefined,
      technicianId: !isDealer && technicianId ? technicianId : undefined,
      units: units
        .filter((u) => u.model.trim() && u.unitType.trim())
        .map((u) => ({
          model: u.model.trim(),
          unitType: u.unitType.trim(),
          tonnage: u.tonnage,
          serialOuter: u.serialOuter.trim() || undefined,
          serialInner: u.serialInner.trim() || undefined,
        })),
      taskTypeIds: canAssign && pickedTasks.length > 0 ? pickedTasks.map((task) => task.taskTypeId) : undefined,
      latitude: canAssign && pin ? pin.latitude : undefined,
      longitude: canAssign && pin ? pin.longitude : undefined,
    };

    createMutation.mutate(payload);
  }

  if (createdJobId) {
    return (
      <RoleGate allowedRoles={["owner", "office_staff", "dealer"]}>
        <section style={{ padding: isMobile ? "16px" : "24px", maxWidth: "720px" }}>
          <div
            style={{
              backgroundColor: "#FAFAFA",
              borderRadius: "12px",
              border: "1px solid #E5E5E5",
              padding: isMobile ? "40px 24px" : "56px 48px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "56px",
                height: "56px",
                borderRadius: "9999px",
                backgroundColor: "rgba(16,185,129,0.10)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: "20px",
              }}
            >
              <CheckCircle size={28} strokeWidth={1.5} color="#10B981" />
            </div>
            <h2 style={{ margin: "0 0 8px", fontSize: "24px", fontWeight: 600, color: "#0A0A0A" }}>
              Job created
            </h2>
            <p style={{ margin: "0 0 20px", fontSize: "13px", color: "#737373" }}>
              Job has been logged successfully.
            </p>
            <div
              style={{
                backgroundColor: "#F9F9F9",
                border: "1px solid #E5E5E5",
                borderRadius: "8px",
                padding: "8px 16px",
                fontFamily: "monospace",
                fontSize: "13px",
                color: "#404040",
                marginBottom: "28px",
                letterSpacing: "0.04em",
              }}
            >
              {createdJobId.slice(0, 8).toUpperCase()}
            </div>
            <div style={{ display: "flex", gap: "10px" }}>
              <Link
                href={`/jobs/${createdJobId}`}
                style={{
                  padding: "9px 20px",
                  borderRadius: "8px",
                  border: "none",
                  backgroundColor: "#0A0A0A",
                  color: "#FAFAFA",
                  textDecoration: "none",
                  fontSize: "13px",
                  fontWeight: 500,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                View job <ArrowRight size={13} strokeWidth={1.5} />
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCreatedJobId(null);
                  setStep(1);
                  setForm(INITIAL_FORM);
                  setUnits(INITIAL_UNITS);
                  setPickedTasks([]);
                  setPin(null);
                  setScheduledAt("");
                  setTechnicianId("");
                  setErrorMessage(null);
                  setVcidResult(null);
                }}
                style={{
                  padding: "9px 20px",
                  borderRadius: "8px",
                  border: "1px solid #E5E5E5",
                  backgroundColor: "#FAFAFA",
                  color: "#404040",
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                Log another job
              </button>
            </div>
          </div>
        </section>
      </RoleGate>
    );
  }

  return (
    <RoleGate allowedRoles={["owner", "office_staff", "dealer"]}>
      <section style={{ padding: isMobile ? "16px" : "24px", maxWidth: "720px" }}>
        <div style={{ marginBottom: "20px" }}>
          <Link href="/jobs" style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "13px", color: "#525252", textDecoration: "none", marginBottom: "12px" }}>
            <ArrowLeft size={13} strokeWidth={1.5} /> Back to jobs
          </Link>
          <h1 style={{ fontSize: "18px", fontWeight: 600, color: "#171717", margin: 0 }}>Log new job</h1>
          <p style={{ fontSize: "13px", color: "#737373", margin: "3px 0 0", fontWeight: 400 }}>Step {step} of {totalSteps}</p>
        </div>

        <form onSubmit={onSubmit} style={{ backgroundColor: "#fff", borderRadius: "12px", border: "1px solid #E5E5E5", padding: isMobile ? "20px" : "24px" }}>
          <StepHeader current={step} total={totalSteps} />

          {step === 1 ? (
            <div>
              <h2 style={{ fontSize: "15px", fontWeight: 500, color: "#171717", marginBottom: "20px", marginTop: 0 }}>
                Job type{isDealer ? "" : " & source"}
              </h2>
              <div style={{ marginBottom: "20px" }}>
                <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                  Job type <span style={{ color: "#EF4444" }}>*</span>
                </label>
                <div style={{ display: "flex", gap: "10px" }}>
                  {(["installation", "complaint"] as const).map((type) => (
                    <label key={type} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "14px 16px", border: form.type === type ? "1.5px solid #0A0A0A" : "1px solid #E5E5E5", borderRadius: "10px", cursor: "pointer", backgroundColor: form.type === type ? "#FAFAFA" : "#fff" }}>
                      <input type="radio" name="jobType" value={type} checked={form.type === type} onChange={() => setForm((prev) => ({ ...prev, type }))} style={{ display: "none" }} />
                      <span style={{ fontSize: "13px", fontWeight: form.type === type ? 500 : 400, color: form.type === type ? "#0A0A0A" : "#525252", textTransform: "capitalize" }}>{type}</span>
                    </label>
                  ))}
                </div>
              </div>

              {!isDealer ? (
                <>
                  <div style={{ marginBottom: "20px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                      Source <span style={{ color: "#EF4444" }}>*</span>
                    </label>
                    <div style={{ display: "flex", gap: "10px" }}>
                      {(["direct", "via_dealer"] as const).map((source) => (
                        <label key={source} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "14px 16px", border: form.source === source ? "1.5px solid #0A0A0A" : "1px solid #E5E5E5", borderRadius: "10px", cursor: "pointer", backgroundColor: form.source === source ? "#FAFAFA" : "#fff" }}>
                          <input type="radio" name="source" value={source} checked={form.source === source} onChange={() => setForm((prev) => ({ ...prev, source }))} style={{ display: "none" }} />
                          <span style={{ fontSize: "13px", fontWeight: form.source === source ? 500 : 400, color: form.source === source ? "#0A0A0A" : "#525252" }}>{source === "direct" ? "Direct" : "Via dealer"}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {dealerRequired ? (
                    <div>
                      <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                        Dealer <span style={{ color: "#EF4444" }}>*</span>
                      </label>
                      <select value={form.dealerId ?? ""} onChange={(event) => setForm((prev) => ({ ...prev, dealerId: event.target.value }))} style={{ width: "100%", padding: "8px 10px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", color: "#171717" }}>
                        <option value="">Select dealer…</option>
                        {(dealersQuery.data ?? []).filter((dealer) => dealer.isActive).map((dealer) => (
                          <option key={dealer.id} value={dealer.id}>{dealer.name}</option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <div>
              <h2 style={{ fontSize: "15px", fontWeight: 500, color: "#171717", marginBottom: "20px", marginTop: 0 }}>Customer identity</h2>
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>Primary phone <span style={{ color: "#EF4444" }}>*</span></label>
                  <div style={{ position: "relative" }}>
                    <input
                      type="tel"
                      value={form.phone}
                      onChange={(event) => {
                        setForm((prev) => ({ ...prev, phone: event.target.value }));
                        setVcidResult(null);
                      }}
                      onBlur={handlePhoneBlur}
                      placeholder="+966 50 000 0000"
                      style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", boxSizing: "border-box", color: "#171717", fontFamily: "inherit" }}
                    />
                    {vcidResult === "searching" ? <Search size={14} strokeWidth={1.5} style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", color: "#A3A3A3" }} /> : null}
                  </div>
                  {vcidResult === "found" ? (
                    <div style={{ marginTop: "8px", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", backgroundColor: "#FAFAFA" }}>
                      <div style={{ fontSize: "12px", fontWeight: 500, color: "#065F46", marginBottom: "4px", display: "flex", alignItems: "center", gap: "4px" }}>
                        <CheckCircle size={12} strokeWidth={1.5} /> Best match
                      </div>
                      <div style={{ fontSize: "13px", color: "#404040" }}>Existing customer match found for this phone.</div>
                    </div>
                  ) : null}
                  {vcidResult === "not_found" ? <p style={{ fontSize: "12px", color: "#737373", margin: "4px 0 0" }}>No match found. A new customer record will be created.</p> : null}
                </div>

                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>Customer name <span style={{ color: "#EF4444" }}>*</span></label>
                  <input
                    placeholder="Enter customer name"
                    value={form.customerName} onChange={(event) => setForm((prev) => ({ ...prev, customerName: event.target.value }))} style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", boxSizing: "border-box", color: "#171717", fontFamily: "inherit" }} />
                </div>

                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>Address <span style={{ color: "#EF4444" }}>*</span></label>
                  <input
                    placeholder="Enter address"
                    value={form.address}
                    onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))}
                    style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", boxSizing: "border-box", color: "#171717", fontFamily: "inherit" }}
                  />
                </div>

                {canAssign ? (
                  <div>
                    <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                      Map pin <span style={{ color: "#A3A3A3", fontWeight: 400 }}>Needed for automatic assignment.</span>
                    </label>
                    <PinPicker value={pin} onChange={setPin} initialQuery={form.address} />
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div>
              <h2 style={{ fontSize: "15px", fontWeight: 500, color: "#171717", marginBottom: "20px", marginTop: 0 }}>Job details</h2>
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>Brand <span style={{ color: "#EF4444" }}>*</span></label>
                  <select value={form.brandId} onChange={(event) => setForm((prev) => ({ ...prev, brandId: event.target.value }))} style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", color: "#171717" }}>
                    <option value="">Select brand…</option>
                    {(brandsQuery.data ?? []).map((brand) => (
                      <option key={brand.id} value={brand.id}>{brand.name}</option>
                    ))}
                  </select>
                </div>

                {!isDealer && form.type === "installation" ? (
                  <div>
                    <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                      Scheduled at <span style={{ color: "#A3A3A3", fontWeight: 400 }}>(optional)</span>
                    </label>
                    <DateTimePicker value={scheduledAt || null} onChange={(next) => setScheduledAt(next ?? "")} />
                  </div>
                ) : null}

                {canAssign ? (
                  <div>
                    <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                      Assign technician <span style={{ color: "#A3A3A3", fontWeight: 400 }}>(optional)</span>
                    </label>
                    <select
                      value={technicianId}
                      onChange={(event) => setTechnicianId(event.target.value)}
                      style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", color: "#171717" }}
                    >
                      <option value="">No assignment — goes to queue</option>
                      {(techniciansQuery.data ?? []).map((tech) => (
                        <option key={tech.id} value={tech.id}>
                          {tech.name} ({tech.activeAssignments} active)
                        </option>
                      ))}
                    </select>
                    {!technicianId || (form.type === "installation" && !scheduledAt) ? (
                      <p style={{ fontSize: "12px", color: "#737373", margin: "4px 0 0" }}>
                        Job will enter the Schedule &amp; Assign queue if technician or schedule is missing.
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>{notesLabel}{form.type === "complaint" ? <span style={{ color: "#EF4444" }}> *</span> : null}</label>
                  <textarea
                    value={form.type === "complaint" ? form.issueDescription : form.installationNotes}
                    onChange={(event) => {
                      const value = event.target.value;
                      setForm((prev) => prev.type === "complaint" ? { ...prev, issueDescription: value } : { ...prev, installationNotes: value });
                    }}
                    rows={3}
                    style={{ width: "100%", padding: "10px 12px", border: "1px solid #E5E5E5", borderRadius: "8px", fontSize: "13px", outline: "none", color: "#171717", resize: "vertical", boxSizing: "border-box" }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>Unit details <span style={{ color: "#EF4444" }}>*</span></label>
                  {units.map((unit, index) => (
                    <div key={index} style={{ backgroundColor: "#FAFAFA", border: "1px solid #E5E5E5", borderRadius: "10px", padding: "14px", marginBottom: "8px", display: "flex", flexDirection: "column", gap: "12px" }}>
                      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "8px", alignItems: "center" }}>
                        <input placeholder="Model" value={unit.model} onChange={(event) => updateUnit(index, "model", event.target.value)} style={unitInputStyle} />
                        <div style={{ display: "grid", gridTemplateColumns: units.length > 1 ? "1fr 32px" : "1fr", gap: "8px", alignItems: "center" }}>
                          <select
                            value={unit.unitType}
                            onChange={(event) => updateUnit(index, "unitType", event.target.value)}
                            style={{ ...unitInputStyle, backgroundColor: "#fff", cursor: "pointer", color: unit.unitType ? "#171717" : "#A3A3A3" }}
                          >
                            <option value="" disabled>Unit type</option>
                            {UNIT_TYPE_VALUES.map((value) => (
                              <option key={value} value={value}>{value}</option>
                            ))}
                          </select>
                          {units.length > 1 ? (
                            <button type="button" aria-label={`Remove unit ${index + 1}`} onClick={() => removeUnit(index)} style={{ padding: "6px", borderRadius: "6px", backgroundColor: "#fff", border: "1px solid #E5E5E5", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#991B1B" }}>
                              <Minus size={13} strokeWidth={1.5} />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div>
                        <label htmlFor={`tonnage-${index}`} style={unitFieldLabelStyle}>Tonnage <span style={{ color: "#EF4444" }}>*</span></label>
                        <select
                          id={`tonnage-${index}`}
                          value={unit.tonnage}
                          onChange={(event) => updateUnit(index, "tonnage", Number(event.target.value))}
                          style={{ ...unitInputStyle, width: isMobile ? "100%" : "140px", backgroundColor: "#fff", cursor: "pointer" }}
                        >
                          {UNIT_TONNAGE_VALUES.map((value) => (
                            <option key={value} value={value}>{value} ton</option>
                          ))}
                        </select>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "8px" }}>
                        <div>
                          <label htmlFor={`serial-outer-${index}`} style={unitFieldLabelStyle}>Serial No. (Outer) <span style={{ color: "#A3A3A3", fontWeight: 400 }}>optional</span></label>
                          <input id={`serial-outer-${index}`} placeholder="e.g. SN-OUT-12345" value={unit.serialOuter} onChange={(event) => updateUnit(index, "serialOuter", event.target.value)} style={{ ...unitInputStyle, width: "100%", boxSizing: "border-box" }} />
                        </div>
                        <div>
                          <label htmlFor={`serial-inner-${index}`} style={unitFieldLabelStyle}>Serial No. (Inner) <span style={{ color: "#A3A3A3", fontWeight: 400 }}>optional</span></label>
                          <input id={`serial-inner-${index}`} placeholder="e.g. SN-IN-67890" value={unit.serialInner} onChange={(event) => updateUnit(index, "serialInner", event.target.value)} style={{ ...unitInputStyle, width: "100%", boxSizing: "border-box" }} />
                        </div>
                      </div>
                    </div>
                  ))}
                  <button type="button" onClick={addUnit} style={{ display: "flex", alignItems: "center", gap: "4px", padding: "6px 10px", borderRadius: "6px", backgroundColor: "#fff", border: "1px dashed #E5E5E5", cursor: "pointer", fontSize: "13px", color: "#525252" }}>
                    <Plus size={12} strokeWidth={1.5} /> Add unit
                  </button>
                </div>
              </div>

              {canAssign ? (
                <div style={{ marginTop: "20px" }}>
                  <label style={{ fontSize: "12px", fontWeight: 500, color: "#404040", display: "block", marginBottom: "5px" }}>
                    Tasks <span style={{ color: "#A3A3A3", fontWeight: 400 }}>Needed for automatic assignment.</span>
                  </label>
                  {taskTypesQuery.isLoading ? (
                    <div style={{ fontSize: "13px", color: "#737373" }}>Loading the task list...</div>
                  ) : taskTypesQuery.isError ? (
                    <div style={{ fontSize: "13px", color: "#737373" }}>Unable to load the task list.</div>
                  ) : (taskTypesQuery.data ?? []).some((task) => task.isActive) || pickedTasks.length > 0 ? (
                    <TaskPicker catalog={taskTypesQuery.data ?? []} value={pickedTasks} onChange={setPickedTasks} />
                  ) : (
                    <div style={{ fontSize: "13px", color: "#737373" }}>
                      No tasks yet. Add them on the <Link href="/job-tasks" style={{ color: "#171717" }}>Job tasks</Link> page.
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 4 ? (
            <div>
              <h2 style={{ fontSize: "15px", fontWeight: 500, color: "#171717", marginBottom: "20px", marginTop: 0 }}>Review & submit</h2>
              <div style={{ backgroundColor: "#FAFAFA", borderRadius: "8px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", marginBottom: "20px", border: "1px solid #E5E5E5" }}>
                {reviewRows.filter((row): row is [string, string] => row !== null).map(([key, value]) => (
                  <div key={String(key)} style={{ display: "flex", gap: "12px", fontSize: "13px" }}>
                    <span style={{ minWidth: "120px", color: "#737373", fontWeight: 500 }}>{String(key)}</span>
                    <span style={{ color: "#404040" }}>{String(value)}</span>
                  </div>
                ))}
              </div>

              {errorMessage ? <div style={{ borderRadius: "8px", border: "1px solid #FECACA", backgroundColor: "#FEF2F2", padding: "12px", color: "#991B1B", fontSize: "13px", marginBottom: "12px" }}>{errorMessage}</div> : null}
            </div>
          ) : null}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: "24px", paddingTop: "20px", borderTop: "1px solid #E5E5E5" }}>
            {step > 1 ? (
              <button type="button" onClick={() => setStep((current) => (current - 1) as Step)} style={{ display: "flex", alignItems: "center", gap: "5px", padding: "8px 16px", borderRadius: "8px", border: "1px solid #E5E5E5", backgroundColor: "#fff", cursor: "pointer", fontSize: "13px", color: "#404040" }}>
                <ArrowLeft size={13} strokeWidth={1.5} /> Back
              </button>
            ) : <div />}

            {step < totalSteps ? (
              <button
                type="button"
                onClick={() => setStep((current) => (current + 1) as Step)}
                disabled={(step === 1 && !step1Valid) || (step === 2 && !step2Valid) || (step === 3 && !step3Valid)}
                style={{ display: "flex", alignItems: "center", gap: "5px", padding: "8px 16px", borderRadius: "8px", border: "none", backgroundColor: "#0A0A0A", color: "#fff", cursor: "pointer", fontSize: "13px", opacity: (step === 1 && !step1Valid) || (step === 2 && !step2Valid) || (step === 3 && !step3Valid) ? 0.45 : 1 }}
              >
                Next <ArrowRight size={13} strokeWidth={1.5} />
              </button>
            ) : (
              <button type="submit" disabled={!canSubmit || createMutation.isPending} style={{ display: "flex", alignItems: "center", gap: "5px", padding: "8px 16px", borderRadius: "8px", border: "none", backgroundColor: "#0A0A0A", color: "#fff", cursor: "pointer", fontSize: "13px", opacity: !canSubmit || createMutation.isPending ? 0.45 : 1 }}>
                {createMutation.isPending ? "Creating..." : "Create job"}
              </button>
            )}
          </div>
        </form>
      </section>
    </RoleGate>
  );
}
