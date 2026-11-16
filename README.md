# TARS API

Express API for the Traffic Administration and Regulation System. PostgreSQL is mandatory for all domain data, including staff accounts, OTP challenges, administration catalogs, assignments, challans, payments, appeals and notifications. The Node.js process does not provide an in-memory data fallback.

## Local setup

```bash
npm install
copy .env.example .env
npm run dev
```

The service runs at `http://localhost:4000`. Set `WEB_ORIGIN` if the Next.js application is not running at `http://localhost:3000`.

## Implemented API

- `GET /api/health`
- `POST /api/auth/staff/login`
- `POST /api/auth/owner/start`
- `POST /api/auth/owner/verify-otp`
- `GET /api/auth/session`
- `POST /api/auth/logout`
- `GET /api/dashboard/staff`
- `GET /api/dashboard/owner`

## Demo accounts

All staff passwords are `Tars@2026`.

| Role                 | Email                |
| -------------------- | -------------------- |
| System administrator | `admin@tars.local`   |
| Area manager         | `manager@tars.local` |
| Police officer       | `officer@tars.local` |

Owner identity: mobile `9876543210`, licence `KA01 20210001234`. Development OTP codes are generated per challenge and returned only outside production.

## PostgreSQL setup in pgAdmin

Create a database named `tars` in pgAdmin, connect Query Tool to that database, then run [db/pgadmin-setup.sql](db/pgadmin-setup.sql). It creates the complete schema and inserts the three staff credentials above.

For migration-based setup, apply these files in order:

1. `db/migrations/001_foundation.sql`
2. `db/migrations/002_owner_self_service.sql`
3. `db/migrations/003_persist_runtime_state.sql`

For local demo records, then apply the files in `db/seeds` in numeric order. Seed data is stored in PostgreSQL and is never loaded into application memory as a fallback.

Run `npm test` for the backend test suite.
