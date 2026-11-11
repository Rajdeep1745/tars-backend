# TARS API

JavaScript Express backend structure for the Traffic Administration and Regulation System.

This repository intentionally contains no application implementation yet. Each module will own its routes, controller, service, repository, schemas and tests as real work begins.

## Planned modules

- auth, users, areas, vehicles, documents
- violations, challans, evidence, payments, appeals
- notifications, reports and audit logs

## Local setup later

Copy `.env.example` to `.env`, create the PostgreSQL database, install packages, then implement the remaining module contracts.

## Run locally

```bash
pnpm dev
```

The initial endpoint is `GET /api/v1/health`.
