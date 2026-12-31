import { apiClient } from "@/lib/api/client";
import type { AddressSearchStatus, GeocodeResult, JobPlan, TaskType } from "@/types/job-plan";

export async function fetchTaskTypes(): Promise<TaskType[]> {
  return apiClient.get<TaskType[]>("/office/task-types");
}

export async function createTaskType(input: { name: string; standardMinutes: number }): Promise<TaskType> {
  return apiClient.post<TaskType>("/office/task-types", input);
}

export async function updateTaskType(
  id: string,
  input: { name?: string; standardMinutes?: number; isActive?: boolean },
): Promise<TaskType> {
  return apiClient.patch<TaskType>(`/office/task-types/${id}`, input);
}

export async function fetchJobPlan(jobId: string): Promise<JobPlan> {
  return apiClient.get<JobPlan>(`/office/jobs/${jobId}/plan`);
}

export async function saveJobPlan(
  jobId: string,
  input: { latitude: number | null; longitude: number | null; taskTypeIds: string[] },
): Promise<JobPlan> {
  return apiClient.put<JobPlan>(`/office/jobs/${jobId}/plan`, input);
}

export async function fetchAddressSearchStatus(): Promise<AddressSearchStatus> {
  return apiClient.get<AddressSearchStatus>("/office/address-search/status");
}

export async function searchAddress(q: string): Promise<GeocodeResult[]> {
  const response = await apiClient.get<{ results: GeocodeResult[] }>(
    `/office/address-search?q=${encodeURIComponent(q)}`,
  );
  return response.results;
}
