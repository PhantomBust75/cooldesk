import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import JobTasksPage from "./page";
import * as authContext from "@/contexts/auth-context";
import * as jobPlanApi from "@/lib/api/job-plan";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

vi.mock("@/contexts/auth-context");
vi.mock("@/lib/api/job-plan");

describe("JobTasksPage", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(authContext.useAuth).mockReturnValue({
      session: {
        accessToken: "test-token",
        user: { userId: "u1", organizationId: "org-1", role: "owner", name: "Test User" },
      },
      isReady: true,
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      hasRole: vi.fn().mockReturnValue(true),
    } as never);

    vi.mocked(jobPlanApi.fetchTaskTypes).mockResolvedValue([
      { id: "a", name: "AC installation", standardMinutes: 120, isActive: true },
      { id: "r", name: "Old duct work", standardMinutes: 60, isActive: false },
    ]);
    vi.mocked(jobPlanApi.createTaskType).mockResolvedValue({
      id: "new",
      name: "Gas refill",
      standardMinutes: 45,
      isActive: true,
    });
    vi.mocked(jobPlanApi.updateTaskType).mockResolvedValue({
      id: "a",
      name: "AC installation",
      standardMinutes: 120,
      isActive: false,
    });
  });

  function renderPage() {
    return render(
      <QueryClientProvider client={queryClient}>
        <JobTasksPage />
      </QueryClientProvider>,
    );
  }

  it("lists active tasks before retired ones", async () => {
    renderPage();
    const active = await screen.findByText("AC installation");
    const retired = screen.getByText("Old duct work");
    expect(active.compareDocumentPosition(retired) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("adds a task with a trimmed name", async () => {
    renderPage();
    await screen.findByText("AC installation");
    fireEvent.change(screen.getByLabelText("Task name"), { target: { value: "  Gas refill " } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Add task" }));
    await waitFor(() =>
      expect(jobPlanApi.createTaskType).toHaveBeenCalledWith({ name: "Gas refill", standardMinutes: 45 }),
    );
  });

  it("retires a task", async () => {
    renderPage();
    await screen.findByText("AC installation");
    fireEvent.click(screen.getByRole("button", { name: "Retire AC installation" }));
    await waitFor(() => expect(jobPlanApi.updateTaskType).toHaveBeenCalledWith("a", { isActive: false }));
  });
});
