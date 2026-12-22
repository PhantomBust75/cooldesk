import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JobPhotos } from "./job-photos";
import * as jobsApi from "@/lib/api/jobs";
import type { JobPhoto } from "@/types/jobs";

vi.mock("@/lib/api/jobs");
vi.mock("@/lib/shrink-photo", () => ({ shrinkPhoto: vi.fn(async () => new Blob(["small"], { type: "image/jpeg" })) }));

function renderPhotos(props: { forTechnician?: boolean; canAdd?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <JobPhotos jobId="job-1" {...props} />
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

  it("gives the office no upload buttons", async () => {
    vi.mocked(jobsApi.fetchJobPhotos).mockResolvedValue([]);

    renderPhotos();

    await screen.findByText(/No photos yet/);
    expect(screen.queryByText("Take a photo")).toBeNull();
    expect(screen.queryByText("Choose from gallery")).toBeNull();
  });

  it("lets a technician take a photo or pick several from the gallery", async () => {
    vi.mocked(jobsApi.fetchMyJobPhotos).mockResolvedValue([]);
    vi.mocked(jobsApi.uploadJobPhoto).mockResolvedValue({ ok: true, id: "new", duplicate: false });

    renderPhotos({ forTechnician: true, canAdd: true });

    expect(await screen.findByText("Take a photo")).toBeTruthy();
    expect(screen.getByText("Choose from gallery")).toBeTruthy();
    expect(screen.getByTestId("photo-camera-input").getAttribute("capture")).toBe("environment");
    const gallery = screen.getByTestId("photo-gallery-input");
    expect(gallery.hasAttribute("multiple")).toBe(true);

    const files = [
      new File(["a"], "a.jpg", { type: "image/jpeg", lastModified: Date.parse("2026-12-22T10:00:00Z") }),
      new File(["b"], "b.jpg", { type: "image/jpeg" }),
    ];
    fireEvent.change(gallery, { target: { files } });

    await waitFor(() => expect(jobsApi.uploadJobPhoto).toHaveBeenCalledTimes(2));
    expect(jobsApi.uploadJobPhoto).toHaveBeenCalledWith("job-1", expect.any(Blob), expect.any(String), "2026-12-22T10:00:00.000Z");
    expect(jobsApi.fetchMyJobPhotos).toHaveBeenCalledWith("job-1");
    expect(jobsApi.fetchJobPhotos).not.toHaveBeenCalled();
  });

  it("hides the upload buttons when the job cannot take photos", async () => {
    vi.mocked(jobsApi.fetchMyJobPhotos).mockResolvedValue([]);

    renderPhotos({ forTechnician: true, canAdd: false });

    await screen.findByText("No photos yet.");
    expect(screen.queryByText("Take a photo")).toBeNull();
  });
});
