export type TaskType = {
  id: string;
  name: string;
  standardMinutes: number;
  isActive: boolean;
};

export type JobTask = {
  id: string;
  taskTypeId: string | null;
  name: string;
  standardMinutes: number;
};

export type JobPlan = {
  latitude: number | null;
  longitude: number | null;
  expectedMinutes: number | null;
  tasks: JobTask[];
};

// One picked task in a form; the same catalog task may be picked more than once.
export type PickedTask = {
  taskTypeId: string;
  name: string;
  standardMinutes: number;
  isRetired: boolean;
};

export type GeocodeResult = {
  label: string;
  latitude: number;
  longitude: number;
};

export type AddressSearchStatus = {
  available: boolean;
  reason: "no_key" | "monthly_limit" | null;
};
