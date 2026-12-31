import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PinPicker } from "@/components/jobs/PinPicker";
import * as jobPlanApi from "@/lib/api/job-plan";

const fake = vi.hoisted(() => {
  const markers: unknown[] = [];
  class FakeMarker {
    constructor() {
      markers.push(this);
    }
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    remove() {}
    getLngLat() {
      return { lat: 0, lng: 0 };
    }
  }
  const map = { on: vi.fn(), jumpTo: vi.fn(), flyTo: vi.fn() };
  const ready: { fire: () => void } = { fire: () => {} };
  return { markers, lib: { Marker: FakeMarker }, map, ready };
});

vi.mock("@/lib/api/job-plan");
// The real map calls onReady only once its remote style has loaded, which can be after every
// query has settled, so the test fires it by hand.
vi.mock("@/components/map/base-map", () => ({
  BaseMap: ({ onReady }: { onReady: (map: unknown, lib: unknown) => void }) => {
    fake.ready.fire = () => onReady(fake.map, fake.lib);
    return <div data-testid="map" />;
  },
}));

describe("PinPicker", () => {
  let queryClient: QueryClient;

  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    fake.markers.length = 0;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(jobPlanApi.fetchAddressSearchStatus).mockResolvedValue({ available: true, reason: null });
  });

  function renderPicker(ui: React.ReactElement) {
    return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  }

  it("shows the existing pin once the map is ready", async () => {
    renderPicker(<PinPicker value={{ latitude: 24.8, longitude: 67.0 }} onChange={() => {}} />);
    await screen.findByLabelText("Search address"); // every query has settled
    fake.ready.fire();
    await waitFor(() => expect(fake.markers.length).toBeGreaterThan(0));
  });

  it("follows the address until the search box is edited", async () => {
    const { rerender } = renderPicker(<PinPicker value={null} onChange={() => {}} initialQuery="" />);
    const input = await screen.findByLabelText("Search address");
    rerender(
      <QueryClientProvider client={queryClient}>
        <PinPicker value={null} onChange={() => {}} initialQuery="House 5, Clifton" />
      </QueryClientProvider>,
    );
    expect((input as HTMLInputElement).value).toBe("House 5, Clifton");

    fireEvent.change(input, { target: { value: "My own words" } });
    rerender(
      <QueryClientProvider client={queryClient}>
        <PinPicker value={null} onChange={() => {}} initialQuery="Something else" />
      </QueryClientProvider>,
    );
    expect((input as HTMLInputElement).value).toBe("My own words");
  });

  it("says when a search finds nothing", async () => {
    vi.mocked(jobPlanApi.searchAddress).mockResolvedValue([]);
    renderPicker(<PinPicker value={null} onChange={() => {}} />);
    const input = await screen.findByLabelText("Search address");
    fireEvent.change(input, { target: { value: "Nowhere at all" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText(/No match/)).toBeInTheDocument();
  });

  it("explains when search is paused for the month", async () => {
    vi.mocked(jobPlanApi.fetchAddressSearchStatus).mockResolvedValue({ available: false, reason: "monthly_limit" });
    renderPicker(<PinPicker value={null} onChange={() => {}} />);
    expect(await screen.findByText(/paused until next month/)).toBeInTheDocument();
  });
});
