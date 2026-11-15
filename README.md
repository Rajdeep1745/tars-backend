# TARS API

Express API for the Traffic Administration and Regulation System. The foundation and identity module provide signed HTTP-only sessions, staff RBAC, owner identity verification with OTP, dashboard data and a PostgreSQL foundation migration.

## Local setup

```bash
npm install
copy .env.example .env
npm run dev
```

The service runs at `http://localhost:4000`. Set `WEB_ORIGIN` if the Next.js application is not running at `http://localhost:3000`.

## Implemented API

- `GET /api/v1/health`
- `POST /api/v1/auth/staff/login`
- `POST /api/v1/auth/owner/start`
- `POST /api/v1/auth/owner/verify-otp`
- `GET /api/v1/auth/session`
- `POST /api/v1/auth/logout`
- `GET /api/v1/dashboard/staff`
- `GET /api/v1/dashboard/owner`

## Demo accounts

All staff passwords are `Tars@2026`.

| Role                 | Email                |
| -------------------- | -------------------- |
| System administrator | `admin@tars.local`   |
| Area manager         | `manager@tars.local` |
| Police officer       | `officer@tars.local` |

Owner identity: mobile `9876543210`, licence `KA01 20210001234`; development OTP `482913`.

## PostgreSQL setup in pgAdmin

Create a database named `tars` in pgAdmin, connect Query Tool to that database, then run [db/pgadmin-setup.sql](db/pgadmin-setup.sql). It creates the identity tables and inserts the three staff credentials above.

Run `npm test` for identity service tests.
