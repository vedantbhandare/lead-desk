-- Keep every existing lead and note. For duplicate non-null submission_id groups,
-- retain submission_id only on the lowest id and clear it to NULL on the rest so
-- the unique index can be created without losing data.
UPDATE leads
SET submission_id = NULL
WHERE submission_id IS NOT NULL
  AND id NOT IN (
    SELECT MIN(id)
    FROM leads
    WHERE submission_id IS NOT NULL
    GROUP BY submission_id
  );

-- Enforce uniqueness for non-null submission_id values so concurrent retries
-- or double-taps cannot insert duplicate leads.
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_submission_id
  ON leads(submission_id)
  WHERE submission_id IS NOT NULL;
