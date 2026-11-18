-- Police officer enforcement workflow. Apply after migration 005.
CREATE TABLE IF NOT EXISTS
  vehicle_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    document_type TEXT NOT NULL CHECK (
      document_type IN (
        'registration_certificate',
        'insurance',
        'pollution_certificate'
      )
    ),
    document_number TEXT,
    valid_until DATE,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'expired', 'unavailable')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (vehicle_id, document_type)
  );

CREATE TABLE IF NOT EXISTS
  document_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    officer_id UUID NOT NULL REFERENCES users (id),
    area_id UUID NOT NULL REFERENCES areas (id),
    document_type TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (
      outcome IN ('verified', 'issue_found', 'not_available')
    ),
    note TEXT,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE INDEX IF NOT EXISTS vehicle_documents_vehicle_idx ON vehicle_documents (vehicle_id);

CREATE INDEX IF NOT EXISTS document_verifications_vehicle_idx ON document_verifications (vehicle_id, verified_at DESC);

CREATE INDEX IF NOT EXISTS challans_officer_issued_idx ON challans (officer_id, issued_at DESC);