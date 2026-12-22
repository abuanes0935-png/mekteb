-- Capture the qualifying business event date separately from the later verification date.
-- Existing records are backfilled to created_at; no production migration is run here.
ALTER TABLE commission_source_events
  ADD COLUMN IF NOT EXISTS event_at TIMESTAMPTZ;

UPDATE commission_source_events
SET event_at = created_at
WHERE event_at IS NULL;

ALTER TABLE commission_source_events
  ALTER COLUMN event_at SET NOT NULL;

ALTER TABLE commission_source_events
  ADD COLUMN IF NOT EXISTS evidence_reference TEXT;

CREATE INDEX IF NOT EXISTS commission_source_events_event_at_idx
  ON commission_source_events(source_type, event_at);
