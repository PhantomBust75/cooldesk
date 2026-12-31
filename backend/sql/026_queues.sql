-- Queue order per technician (routing Parts 3-5). The current job is the one in progress,
-- else the lowest position in today's queue. queue_date is the day the job joined the queue.
ALTER TABLE job_assignments
  ADD COLUMN IF NOT EXISTS queue_position INT,
  ADD COLUMN IF NOT EXISTS queue_date DATE;

-- Existing active assignments: positions in assignment order, queued on the day they were
-- assigned, so they start under "From an earlier day" in the queue view.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY technician_id ORDER BY assigned_at ASC) AS rn,
         assigned_at
  FROM job_assignments
  WHERE is_active = TRUE
)
UPDATE job_assignments ja
SET queue_position = r.rn,
    queue_date = (r.assigned_at AT TIME ZONE 'Asia/Karachi')::date
FROM ranked r
WHERE ja.id = r.id AND ja.queue_position IS NULL;

CREATE INDEX IF NOT EXISTS idx_job_assignments_queue
  ON job_assignments (technician_id, queue_date, queue_position) WHERE is_active = TRUE;

-- Two staff adding the same task name at the same moment both passed the service's check;
-- the database now settles it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_types_org_lower_name
  ON task_types (organization_id, LOWER(name));
