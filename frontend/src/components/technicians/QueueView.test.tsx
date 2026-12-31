import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QueueView } from "@/components/technicians/QueueView";
import * as operationsApi from "@/lib/api/operations";
import * as officeApi from "@/lib/api/office";
import { ApiError } from "@/lib/api/client";
import type { QueueJob, TechnicianQueue } from "@/types/operations";

vi.mock("@/lib/api/operations");
vi.mock("@/lib/api/office");

const enqueueSnackbar = vi.hoisted(() => vi.fn());
vi.mock("notistack", () => ({ useSnackbar: () => ({ enqueueSnackbar }) }));

function queueJob(overrides: Partial<QueueJob>): QueueJob {
  return {
    jobId: "job-1",
    customerName: "Sana",
    address: "House 5",
    type: "complaint",
    status: "assigned",
    isRevisit: false,
    bookedAt: null,
    expectedMinutes: 60,
    estimatedStart: "2026-12-31T10:00:00.000Z",
    estimatedFinish: "2026-12-31T11:00:00.000Z",
    overrunsShift: false,
    queuePosition: 1,
    queueDate: "2026-12-31",
    ...overrides,
  };
}

const QUEUE: TechnicianQueue = {
  technician: { id: "tech-1", name: "Ahmed" },
  onShift: true,
  shiftEnd: "2026-12-31T13:00:00.000Z",
  estimated: true,
  current: queueJob({ jobId: "job-1", customerName: "Sana" }),
  queue: [
    queueJob({ jobId: "job-2", customerName: "Bashir", queuePosition: 2, estimatedStart: "2026-12-31T11:10:00.000Z", estimatedFinish: "2026-12-31T12:10:00.000Z" }),
    queueJob({ jobId: "job-3", customerName: "Chand", queuePosition: 3, estimatedStart: "2026-12-31T12:20:00.000Z", estimatedFinish: "2026-12-31T13:20:00.000Z", overrunsShift: true }),
  ],
  earlier: [queueJob({ jobId: "job-9", customerName: "Dawood", queuePosition: null, queueDate: "2026-12-30", estimatedStart: null, estimatedFinish: null })],
};

describe("QueueView", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(operationsApi.fetchTechnicianQueue).mockResolvedValue(QUEUE);
    vi.mocked(officeApi.fetchOfficeTechnicians).mockResolvedValue([
      { id: "tech-1", name: "Ahmed", activeAssignments: 3 },
      { id: "tech-2", name: "Bilal", activeAssignments: 0 },
    ]);
  });

  function mount() {
    render(
      <QueryClientProvider client={queryClient}>
        <QueueView technicianId="tech-1" />
      </QueryClientProvider>,
    );
  }

  it("shows the current job, the queue in order, and the overrun badge", async () => {
    mount();
    expect(await screen.findByText("Sana")).toBeInTheDocument();
    expect(screen.getByText("Bashir")).toBeInTheDocument();
    expect(screen.getByText("Chand")).toBeInTheDocument();
    expect(screen.getByText("won't finish before shift end")).toBeInTheDocument();
    expect(screen.getByText("times estimated")).toBeInTheDocument();
    expect(screen.getAllByText(/Est\. /).length).toBeGreaterThan(0);
  });

  it("moves a job down the queue", async () => {
    vi.mocked(operationsApi.reorderTechnicianQueue).mockResolvedValue({ ok: true });
    mount();
    await screen.findByText("Bashir");
    fireEvent.click(screen.getAllByRole("button", { name: "Move down" })[0]);
    await waitFor(() =>
      expect(operationsApi.reorderTechnicianQueue).toHaveBeenCalledWith("tech-1", "job-2", "down"),
    );
  });

  it("adds an earlier-day job back to today", async () => {
    vi.mocked(operationsApi.moveJobToTechnician).mockResolvedValue({ ok: true, queuePosition: 3 });
    mount();
    await screen.findByText("Dawood");
    fireEvent.click(screen.getByRole("button", { name: "Add to today's queue" }));
    await waitFor(() => expect(operationsApi.moveJobToTechnician).toHaveBeenCalledWith("job-9", "tech-1"));
  });

  it("surfaces a conflict message from the server", async () => {
    vi.mocked(operationsApi.reorderTechnicianQueue).mockRejectedValue(
      new ApiError("The queue changed, reload.", 409, null),
    );
    mount();
    await screen.findByText("Bashir");
    fireEvent.click(screen.getAllByRole("button", { name: "Move down" })[0]);
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith("The queue changed, reload.", { variant: "error" }),
    );
  });
});
