-- Enforce uniqueness for non-null submission_id values so concurrent retries
-- or double-taps cannot insert duplicate leads.
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_submission_id
  ON leads(submission_id)
  WHERE submission_id IS NOT NULL;
