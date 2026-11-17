-- Persist uploaded appeal evidence in PostgreSQL. Apply after migration 003.
ALTER TABLE evidence_files
  ADD COLUMN IF NOT EXISTS content BYTEA,
  ADD COLUMN IF NOT EXISTS byte_size INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'evidence_files_byte_size_check'
  ) THEN
    ALTER TABLE evidence_files
      ADD CONSTRAINT evidence_files_byte_size_check
      CHECK (byte_size IS NULL OR byte_size > 0);
  END IF;
END $$;
