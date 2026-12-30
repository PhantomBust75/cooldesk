import { apiClient } from "@/lib/api/client";
import type { JobRoute, LiveLocations, LivePosition } from "@/types/locations";

export function fetchLiveLocations(): Promise<LiveLocations> {
  return apiClient.get<LiveLocations>("/office/technicians/live");
}

// Positions of technicians on the way to a job, as they arrive. Resolves when the stream closes.
export function streamLivePositions(onPosition: (position: LivePosition) => void, signal: AbortSignal): Promise<void> {
  return apiClient.stream(
    "/office/technicians/live/stream",
    (event) => {
      if (event.type === "position") onPosition(JSON.parse(event.data) as LivePosition);
    },
    signal,
  );
}

export function fetchJobRoute(jobId: string): Promise<JobRoute> {
  return apiClient.get<JobRoute>(`/office/jobs/${jobId}/route`);
}
