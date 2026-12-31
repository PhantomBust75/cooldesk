-- How many paid Google Maps calls were made each month, so the backend stops before the
-- free monthly amount runs out (routing design, "Free to run").
CREATE TABLE IF NOT EXISTS google_api_usage (
  month DATE NOT NULL,
  api TEXT NOT NULL CHECK (api IN ('geocode', 'route_matrix')),
  used INT NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (month, api)
);
