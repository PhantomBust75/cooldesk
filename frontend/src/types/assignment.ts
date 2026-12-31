export type SuggestionUnavailableReason =
  | "no_pin"
  | "no_tasks"
  | "not_today"
  | "job_closed"
  | "no_hours_today"
  | "nobody_on_shift"
  | "nobody_reporting"
  | "nobody_fits";

export type Suggestion = {
  technicianId: string;
  name: string;
  travelMinutes: number;
  estimated: boolean;
  freeAt: string;
  reachAt: string;
  start: string;
  shiftLeftMinutes: number;
  busy: boolean;
  queueLength: number;
  lateByMinutes: number | null;
  rank: number;
};

export type SuggestionsResponse =
  | { available: false; reason: SuggestionUnavailableReason }
  | { available: true; estimated: boolean; computedAt: string; suggestions: Suggestion[] };

export type ApproveResult = {
  ok: true;
  status: string;
  version: number;
  queuePosition: number;
};
