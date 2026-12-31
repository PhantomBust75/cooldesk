import { apiClient } from "@/lib/api/client";
import type { ApproveResult, SuggestionsResponse } from "@/types/assignment";

export function fetchSuggestions(jobId: string): Promise<SuggestionsResponse> {
  return apiClient.get<SuggestionsResponse>(`/office/jobs/${jobId}/suggestions`);
}

export function approveSuggestion(jobId: string, technicianId: string): Promise<ApproveResult> {
  return apiClient.post<ApproveResult>(`/office/jobs/${jobId}/approve-suggestion`, { technicianId });
}
