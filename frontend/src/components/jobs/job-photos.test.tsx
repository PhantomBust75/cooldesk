import { render, screen, cleanup } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JobPhotos } from "./job-photos";
import * as jobsApi from "@/lib/api/jobs";
import type { JobPhoto } from "@/types/jobs";

vi.mock("@/lib/api/jobs");

function renderPhotos() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <JobPhotos jobId="job-1" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("JobPhotos", () => {
  it("shows each photo as a thumbnail that opens the full-size image", async () => {
    const photos: JobPhoto[] = [
      {
        id: "p1",
        technicianName: "Imran Khan",
        takenAt: "2026-12-17T08:00:00Z",
        uploadedAt: "2026-12-17T08:01:00Z",
        thumbnailUrl: "https://api.example.com/photos/1?sig=thumb",
        url: "https://api.example.com/photos/1?sig=full",
      },
    ];
    vi.mocked(jobsApi.fetchJobPhotos).mockResolvedValue(photos);

    renderPhotos();

    const image = await screen.findByRole("img");
    expect(image.getAttribute("src")).toBe("https://api.example.com/photos/1?sig=thumb");
    const link = screen.getByTitle("Open full size");
    expect(link.getAttribute("href")).toBe("https://api.example.com/photos/1?sig=full");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("Imran Khan")).toBeTruthy();
    expect(jobsApi.fetchJobPhotos).toHaveBeenCalledWith("job-1");
  });

  it("says when a photo has no preview", async () => {
    vi.mocked(jobsApi.fetchJobPhotos).mockResolvedValue([
      { id: "p2", technicianName: "Imran Khan", takenAt: null, uploadedAt: "2026-12-17T08:01:00Z", thumbnailUrl: null, url: null },
    ]);

    renderPhotos();

    expect(await screen.findByText("Preview not available")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("explains the empty state", async () => {
    vi.mocked(jobsApi.fetchJobPhotos).mockResolvedValue([]);

    renderPhotos();

    expect(await screen.findByText(/No photos yet/)).toBeTruthy();
  });
});
