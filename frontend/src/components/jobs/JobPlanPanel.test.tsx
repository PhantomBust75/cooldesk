import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JobPlanPanel } from "@/components/jobs/JobPlanPanel";
import * as jobPlanApi from "@/lib/api/job-plan";

vi.mock("@/lib/api/job-plan");
vi.mock("@/components/map/base-map", () => ({ BaseMap: () => <div data-testid="map" /> }));

describe("JobPlanPanel", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(jobPlanApi.fetchJobPlan).mockResolvedValue({
      latitude: null,
      longitude: null,
      expectedMinutes: 165,
      tasks: [
        { id: "row1", taskTypeId: "a", name: "AC installation", standardMinutes: 120 },
        { id: "row2", taskTypeId: "b", name: "Gas refill", standardMinutes: 45 },
      ],
    });
    vi.mocked(jobPlanApi.fetchTaskTypes).mockResolvedValue([
      { id: "a", name: "AC installation", standardMinutes: 120, isActive: true },
      { id: "b", name: "Gas refill", standardMinutes: 45, isActive: true },
    ]);
    vi.mocked(jobPlanApi.fetchAddressSearchStatus).mockResolvedValue({ available: false, reason: "no_key" });
    vi.mocked(jobPlanApi.saveJobPlan).mockResolvedValue({
      latitude: null,
      longitude: null,
      expectedMinutes: 165,
      tasks: [],
    });
  });

  function renderPanel(canEdit: boolean) {
    return render(
      <QueryClientProvider client={queryClient}>
        <JobPlanPanel jobId="j1" canEdit={canEdit} />
      </QueryClientProvider>,
    );
  }

  it("shows the tasks, the expected time and what is still missing", async () => {
    renderPanel(true);
    expect(await screen.findByText("AC installation")).toBeInTheDocument();
    expect(screen.getByText("Expected time: 2 h 45 min")).toBeInTheDocument();
    expect(screen.getByText("No pin yet")).toBeInTheDocument();
    expect(screen.getByText("Add a pin to get technician suggestions.")).toBeInTheDocument();
  });

  it("hides Edit when the job cannot change", async () => {
    renderPanel(false);
    await screen.findByText("AC installation");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("saves the plan as picked", async () => {
    renderPanel(true);
    await screen.findByText("AC installation");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(jobPlanApi.saveJobPlan).toHaveBeenCalledWith("j1", {
        latitude: null,
        longitude: null,
        taskTypeIds: ["a", "b"],
      }),
    );
  });
});

describe("JobPlanPanel while the catalog is unavailable", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(jobPlanApi.fetchJobPlan).mockResolvedValue({
      latitude: null,
      longitude: null,
      expectedMinutes: 120,
      tasks: [{ id: "row1", taskTypeId: "a", name: "AC installation", standardMinutes: 120 }],
    });
    vi.mocked(jobPlanApi.fetchAddressSearchStatus).mockResolvedValue({ available: false, reason: "no_key" });
    vi.mocked(jobPlanApi.fetchTaskTypes).mockReturnValue(new Promise(() => {}));
  });

  it("does not call tasks retired while the catalog is still loading", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <JobPlanPanel jobId="j1" canEdit={true} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByText("Loading the task list...")).toBeInTheDocument();
    expect(screen.queryByText("Retired")).toBeNull();
  });
});
