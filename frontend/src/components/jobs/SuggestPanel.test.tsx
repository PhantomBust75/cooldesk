import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { SuggestPanel } from "@/components/jobs/SuggestPanel";
import * as assignmentApi from "@/lib/api/assignment";
import * as officeApi from "@/lib/api/office";

vi.mock("@/lib/api/assignment");
vi.mock("@/lib/api/office");
vi.mock("notistack", () => ({ useSnackbar: () => ({ enqueueSnackbar: vi.fn() }) }));

const SUGGESTIONS = {
  available: true as const,
  estimated: true,
  computedAt: "2026-12-31T10:00:00.000Z",
  suggestions: [
    {
      technicianId: "t1",
      name: "Ahmed",
      travelMinutes: 8,
      estimated: true,
      freeAt: "2026-12-31T10:00:00.000Z",
      reachAt: "2026-12-31T10:08:00.000Z",
      start: "2026-12-31T10:08:00.000Z",
      shiftLeftMinutes: 300,
      busy: false,
      queueLength: 0,
      lateByMinutes: null,
      rank: 1,
    },
    {
      technicianId: "t2",
      name: "Bilal",
      travelMinutes: 14,
      estimated: true,
      freeAt: "2026-12-31T11:00:00.000Z",
      reachAt: "2026-12-31T11:14:00.000Z",
      start: "2026-12-31T11:14:00.000Z",
      shiftLeftMinutes: 240,
      busy: true,
      queueLength: 1,
      lateByMinutes: null,
      rank: 2,
    },
    {
      technicianId: "t3",
      name: "Chaudhry",
      travelMinutes: 25,
      estimated: true,
      freeAt: "2026-12-31T11:30:00.000Z",
      reachAt: "2026-12-31T11:55:00.000Z",
      start: "2026-12-31T11:55:00.000Z",
      shiftLeftMinutes: 200,
      busy: true,
      queueLength: 2,
      lateByMinutes: 15,
      rank: 3,
    },
  ],
};

describe("SuggestPanel", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(officeApi.fetchOfficeTechnicians).mockResolvedValue([
      { id: "t9", name: "Someone Else", activeAssignments: 0 },
    ]);
  });

  function mount(onDone = vi.fn()) {
    render(
      <QueryClientProvider client={queryClient}>
        <SuggestPanel jobId="job-1" onDone={onDone} />
      </QueryClientProvider>,
    );
    return onDone;
  }

  it("shows the ranked technicians with travel and availability", async () => {
    vi.mocked(assignmentApi.fetchSuggestions).mockResolvedValue(SUGGESTIONS);
    mount();
    expect(await screen.findByText("Ahmed")).toBeInTheDocument();
    expect(screen.getByText(/8 min away/)).toBeInTheDocument();
    expect(screen.getByText(/Free now/)).toBeInTheDocument();
    expect(screen.getByText(/Busy — 1 in queue/)).toBeInTheDocument();
    expect(screen.getByText(/late by 15 min/)).toBeInTheDocument();
    expect(screen.getByText("times estimated")).toBeInTheDocument();
  });

  it("approving a row calls the API and finishes", async () => {
    vi.mocked(assignmentApi.fetchSuggestions).mockResolvedValue(SUGGESTIONS);
    vi.mocked(assignmentApi.approveSuggestion).mockResolvedValue({
      ok: true,
      status: "assigned",
      version: 2,
      queuePosition: 1,
    });
    const onDone = mount();
    await screen.findByText("Ahmed");
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    await waitFor(() => expect(assignmentApi.approveSuggestion).toHaveBeenCalledWith("job-1", "t1"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("explains when nobody is reporting a location", async () => {
    vi.mocked(assignmentApi.fetchSuggestions).mockResolvedValue({
      available: false,
      reason: "nobody_reporting",
    });
    mount();
    expect(await screen.findByText("Nobody on shift is reporting their location.")).toBeInTheDocument();
  });

  it("does not call Google again just because the window regains focus", async () => {
    vi.mocked(assignmentApi.fetchSuggestions).mockResolvedValue(SUGGESTIONS);
    mount();
    await screen.findByText("Ahmed");
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(assignmentApi.fetchSuggestions).toHaveBeenCalledTimes(1);
    focusManager.setFocused(undefined);
  });
});
