# TARS API

The TARS (Traffic Administration and Regulation System) API powers the [Next.js web app](https://github.com/Rajdeep1745/tars-frontend). It handles staff and vehicle-owner sign-in, violation types and effective-dated fines, jurisdiction assignments, e-challans, payments, appeals, notifications, and audit activity. Express serves the API and PostgreSQL stores application data; the server has no in-memory database fallback.

## Run locally

You need Node.js 20 or newer, npm, and PostgreSQL with permission to enable `pgcrypto`.

1. Clone this repository and create a PostgreSQL database named `tars`:

   ```bash
   git clone https://github.com/Rajdeep1745/tars-backend.git
   cd tars-backend
   createdb -U postgres tars
   ```

   If `createdb` is not on your path, create `tars` through pgAdmin instead. Use your PostgreSQL role in place of `postgres` if needed.

2. For a fresh database, connect pgAdmin Query Tool to `tars` and run [`db/pgadmin-setup.sql`](db/pgadmin-setup.sql). This one file creates the current schema and all development demo records. No migrations or separate seed files are needed.
3. Copy `.env.example` to `.env`. Set `DATABASE_URL` to the local database connection string and replace the example `SESSION_SECRET` and `PAYMENT_SIMULATOR_SECRET` values. `WEB_ORIGIN` must match the frontend URL; it defaults to `http://localhost:3000`.
4. Install and start the API:

   ```bash
   npm ci
   npm run dev
   ```

5. Check `http://localhost:4000/api/health`. Start the [frontend](https://github.com/Rajdeep1745/tars-frontend#run-locally) separately to use the app in a browser. The frontend's `NEXT_PUBLIC_API_URL` must point to `http://localhost:4000/api` when using the default API port.

The API checks PostgreSQL connectivity before listening. If startup fails, check `DATABASE_URL`, that PostgreSQL is running, and that the `tars` database exists.

## Database setup

Run `db/pgadmin-setup.sql` once in a newly created local `tars` database. It creates the current schema, staff and owner accounts, jurisdiction and officer assignments, violation types, vehicles, documents, challans, payments, appeals, notifications, and audit examples in one transaction. The sample police officer is assigned to the sample manager's Bengaluru Central area. The script can be rerun without duplicating these records, but it is intended for a fresh development database, not as an upgrade for an existing environment.

`psql` is an alternative to pgAdmin:

```bash
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/pgadmin-setup.sql
```

The files in `db/migrations` and `db/seeds` are retained for historical upgrades and reference. They are not part of fresh database setup. Do not run the demo setup against production.

## Demo sign-in

The local setup creates these staff accounts with development password `Tars@2026`:

| Role                 | Email                |
| -------------------- | -------------------- |
| System administrator | `admin@tars.local`   |
| Area manager         | `manager@tars.local` |
| Police officer       | `officer@tars.local` |

The setup also creates a vehicle owner with mobile `9876543210` and driving licence `KA01 20210001234`. Owner verification uses a fresh code per challenge and shows it on the sign-in screen only in development. SMS delivery is not integrated.

## API and tests

The active base path is `/api`. The app exposes role-scoped routes under `/api/admin`, `/api/manager`, and `/api/officer`, along with owner routes such as `/api/challans`, `/api/payments`, `/api/appeals`, and `/api/notifications`. Responses use `{ data }` on success and `{ error }` on failure. See the [project handover](https://github.com/Rajdeep1745/tars-frontend/blob/main/HANDOVER.md) for the route inventory and architecture notes.

```bash
npm test
```
