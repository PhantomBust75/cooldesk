import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PendingSchedulePage from "./page";
import * as officeApi from "@/lib/api/office";
import type { PendingScheduleJob } from "@/types/office";

vi.mock("@/lib/api/office");
vi.mock("@/lib/api/batch-schedule");
vi.mock("notistack", () => ({ useSnackbar: () => ({ enqueueSnackbar: vi.fn() }) }));
vi.mock("@/components/jobs/SuggestPanel", () => ({
  SuggestPanel: ({ jobId }: { jobId: string }) => <div data-testid={`suggest-panel-${jobId}`} />,
}));

function job(overrides: Partial<PendingScheduleJob>): PendingScheduleJob {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "complaint",
    status: "pending_schedule",
    source: "direct",
    brandId: null,
    brandName: null,
    dealerId: null,
    dealerName: null,
    customerName: "Test Customer",
    phone: "0300",
    address: "House 1",
    scheduledAt: null,
    technicianId: null,
    createdAt: new Date().toISOString(),
    version: 1,
    latitude: 31.5,
    longitude: 74.3,
    expectedMinutes: 60,
    hasTasks: true,
    isRevisit: false,
    ...overrides,
  };
}

describe("PendingSchedulePage suggestions", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(officeApi.fetchOfficeTechnicians).mockResolvedValue([]);
  });

  function mount() {
    render(
      <QueryClientProvider client={queryClient}>
        <PendingSchedulePage />
      </QueryClientProvider>,
    );
  }

  it("offers Suggest on a row with a pin and tasks, and opens the panel", async () => {
    vi.mocked(officeApi.fetchPendingScheduleJobs).mockResolvedValue([job({})]);
    mount();
    const button = await screen.findByRole("button", { name: "Suggest" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(screen.getByTestId("suggest-panel-00000000-0000-4000-8000-000000000001")).toBeInTheDocument();
  });

  it("disables Suggest and explains when the pin or tasks are missing", async () => {
    vi.mocked(officeApi.fetchPendingScheduleJobs).mockResolvedValue([job({ latitude: null, longitude: null })]);
    mount();
    const button = await screen.findByRole("button", { name: "Suggest" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Add tasks and a map pin first (Tasks and pin).");
  });

  it("marks revisit rows with a chip", async () => {
    vi.mocked(officeApi.fetchPendingScheduleJobs).mockResolvedValue([
      job({ id: "00000000-0000-4000-8000-000000000002", status: "needs_revisit", isRevisit: true }),
    ]);
    mount();
    expect(await screen.findByText("Revisit")).toBeInTheDocument();
  });

  it("keeps the plain scheduling controls off revisit rows", async () => {
    vi.mocked(officeApi.fetchPendingScheduleJobs).mockResolvedValue([
      job({ id: "00000000-0000-4000-8000-000000000002", status: "needs_revisit", isRevisit: true }),
    ]);
    mount();
    await screen.findByText("Revisit");
    expect(screen.queryByText("Set date & time")).toBeNull();
    expect(screen.queryByText("Assign technician…")).toBeNull();
    expect(screen.getByRole("button", { name: "Suggest" })).toBeInTheDocument();
  });
});
