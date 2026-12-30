export type LocationState = "current" | "stale" | "not_reporting";

export type MapPoint = {
  latitude: number;
  longitude: number;
};

export type TrackedPoint = MapPoint & {
  recordedAt: string;
};

export type LiveTechnician = {
  technicianId: string;
  name: string;
  shiftStartedAt: string;
  location: TrackedPoint | null;
  state: LocationState;
  currentJob: {
    id: string;
    type: "installation" | "complaint";
    status: string;
    customerName: string | null;
    address: string | null;
  } | null;
};

// A position sent every few seconds by a technician on the way to a job.
export type LivePosition = TrackedPoint & {
  technicianId: string;
};

export type LiveLocations = {
  generatedAt: string;
  technicians: LiveTechnician[];
};

export type JobTrip = {
  technicianName: string;
  startedAt: string;
  arrivedAt: string | null;
  points: TrackedPoint[];
};

export type JobRoute = {
  pin: MapPoint | null;
  trips: JobTrip[];
};
