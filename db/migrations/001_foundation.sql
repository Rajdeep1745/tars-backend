-- Foundation schema. Run with your PostgreSQL migration tool before replacing demo repositories.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE
    roles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        code TEXT UNIQUE NOT NULL,
        NAME TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        email TEXT UNIQUE,
        password_hash TEXT,
        display_name TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    user_roles (
        user_id UUID NOT NULL REFERENCES users (id),
        role_id UUID NOT NULL REFERENCES roles (id),
        PRIMARY KEY (user_id, role_id)
    );

CREATE TABLE
    areas (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        NAME TEXT UNIQUE NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    login_attempts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        identifier_hash TEXT NOT NULL,
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        succeeded BOOLEAN NOT NULL,
        ip_address INET
    );

CREATE TABLE
    otp_challenges (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        owner_id UUID,
        code_hash TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        attempts_remaining SMALLINT NOT NULL DEFAULT 5,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    violation_types (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        code TEXT UNIQUE NOT NULL,
        NAME TEXT NOT NULL,
        description TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    fine_rules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        violation_type_id UUID NOT NULL REFERENCES violation_types (id),
        amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
        effective_from DATE NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (violation_type_id, effective_from)
    );

CREATE TABLE
    area_manager_assignments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        manager_id UUID NOT NULL REFERENCES users (id),
        area_id UUID NOT NULL REFERENCES areas (id),
        active_from DATE NOT NULL,
        active_to DATE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE TABLE
    audit_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
        actor_id UUID REFERENCES users (id),
        ACTION TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id UUID,
        context JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

CREATE INDEX login_attempts_identifier_idx ON login_attempts (identifier_hash, attempted_at DESC);

CREATE INDEX fine_rules_lookup_idx ON fine_rules (violation_type_id, effective_from DESC)
WHERE
    is_active;

CREATE INDEX area_manager_assignment_active_idx ON area_manager_assignments (manager_id, active_from DESC);

CREATE INDEX audit_logs_actor_created_idx ON audit_logs (actor_id, created_at DESC);
