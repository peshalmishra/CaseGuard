# Architecture Overview

## Summary

The **CaseGuard Legal Evidence & Case Management System** is a multi-tier web platform built to support law enforcement case workflows. It consists of four distinct services: a React frontend for user interaction, a Node.js/Express REST API backend housing all business logic, a PostgreSQL relational database for persistent storage, and a Python/FastAPI microservice reserved for AI/ML capabilities (evidence classification, document OCR, semantic search). All services run in isolated Docker containers and communicate over a shared internal Docker network (`legal_net`).

---

## System Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                         User's Browser                              │
│                                                                     │
│   ┌────────────────────────────────────┐                            │
│   │  Frontend  (React + Vite)          │  :3000                     │
│   │  Tailwind CSS — Navy/Charcoal theme│                            │
│   │  React Router — 6 pages           │                            │
│   │  Axios — shared API client        │                            │
│   └──────────────┬─────────────────────┘                           │
└──────────────────│──────────────────────────────────────────────────┘
                   │  HTTP/REST  (/api/*)
                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│                    Docker Network: legal_net                          │
│                                                                      │
│  ┌──────────────────────────────────┐                               │
│  │  Backend  (Node.js + Express)    │  :5000                        │
│  │  ├── /routes/auth.js   (Dev 1)  │                               │
│  │  ├── /routes/cases.js  (Dev 2)  │                               │
│  │  ├── /routes/documents (Dev 3)  │                               │
│  │  ├── /routes/evidence  (Dev 4)  │                               │
│  │  └── /routes/search    (Dev 5)  │                               │
│  │  Prisma ORM — schema.prisma     │                               │
│  └────────────┬─────────┬───────────┘                               │
│               │         │  HTTP (internal)                          │
│               │         ▼                                            │
│               │  ┌──────────────────────────────┐                  │
│               │  │  AI Service  (FastAPI)        │  :8000           │
│               │  │  /health (stub)               │                  │
│               │  │  Future: /classify/evidence   │                  │
│               │  │          /extract/document    │                  │
│               │  │          /embed/search        │                  │
│               │  └──────────────────────────────┘                  │
│               │                                                      │
│               ▼                                                      │
│  ┌──────────────────────────────────┐                               │
│  │  PostgreSQL 16                   │  :5432                        │
│  │  Volume: postgres_data (persisted│                               │
│  │  Models: User, Case, Document,   │                               │
│  │          Evidence, AuditLog      │                               │
│  └──────────────────────────────────┘                               │
└──────────────────────────────────────────────────────────────────────┘
```

---

## Data Flow

1. **User action** in React → Axios calls `/api/*` → **Backend** validates JWT (stub) → queries **PostgreSQL** via Prisma → returns `{ success, data, error }` JSON.
2. For AI-enriched operations (evidence classification, search), the **Backend** makes an internal HTTP call to the **AI Service** and merges the result before responding to the frontend.
3. All mutating operations are logged to the **AuditLog** table for compliance and chain-of-custody requirements.

---

## Key Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| ORM | Prisma | Type-safe schema, excellent migration tooling, good DX for multi-dev teams |
| Auth | JWT (Bearer token) | Stateless, scales horizontally, stub-first approach unblocks parallel dev |
| Response format | `{ success, data, error }` | Consistent contract lets frontend handle all responses identically |
| AI service isolation | Separate FastAPI container | Keeps Python AI dependencies separate; allows independent scaling |
| CSS | Tailwind with custom theme tokens | Consistent look without per-component style decisions |
