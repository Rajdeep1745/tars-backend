-- Owner-managed document files, scoped to either an owner or one linked vehicle.
CREATE TABLE owner_document_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
  owner_id UUID NOT NULL REFERENCES users (id),
  vehicle_id UUID REFERENCES vehicles (id),
  document_type TEXT NOT NULL CHECK (
    document_type IN (
      'driving_licence',
      'pollution_certificate',
      'registration_certificate',
      'insurance',
      'other'
    )
  ),
  custom_name TEXT,
  document_number TEXT NOT NULL,
  valid_until DATE NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/png', 'image/jpeg')
  ),
  content BYTEA NOT NULL,
  byte_size INTEGER NOT NULL CHECK (
    byte_size > 0
    AND byte_size <= 5242880
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW (),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW (),
  CHECK (
    (
      document_type = 'driving_licence'
      AND vehicle_id IS NULL
      AND custom_name IS NULL
    )
    OR (
      document_type = 'other'
      AND vehicle_id IS NOT NULL
      AND NULLIF(trim(custom_name), '') IS NOT NULL
    )
    OR (
      document_type NOT IN ('driving_licence', 'other')
      AND vehicle_id IS NOT NULL
      AND custom_name IS NULL
    )
  )
);

CREATE UNIQUE INDEX owner_document_one_licence ON owner_document_uploads (owner_id)
WHERE
  document_type = 'driving_licence';

CREATE UNIQUE INDEX owner_document_one_vehicle_type ON owner_document_uploads (vehicle_id, document_type)
WHERE
  document_type <> 'other';

CREATE UNIQUE INDEX owner_document_other_name ON owner_document_uploads (vehicle_id, lower(custom_name))
WHERE
  document_type = 'other';

CREATE INDEX owner_document_vehicle_idx ON owner_document_uploads (vehicle_id);
