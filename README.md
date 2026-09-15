# ⚖️ CaseGuard — Legal Evidence & Case Management System

An **AI + Blockchain integrated platform** for managing police/legal cases, documents, and evidence. Built for scale, auditability, and multi-team development.

---

## 🚀 Quick Start — One Command

```bash
# 1. Clone and enter the repo
git clone <repo-url> && cd evidence-tracker

# 2. Copy environment files
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

# 3. Boot everything
docker compose -f infra/docker-compose.yml up --build
```

That's it. All services start with hot-reload enabled.

---

## 🌐 Service URLs (Development)

| Service        | URL                         | Description                    |
|----------------|-----------------------------|--------------------------------|
| **Frontend**   | http://localhost:3000        | React app (Vite dev server)    |
| **Backend API**| http://localhost:5000        | Express REST API               |
| **AI Service** | http://localhost:8000        | FastAPI placeholder            |
| **PostgreSQL** | localhost:5432               | Database (internal to Docker)  |

---

## 📋 Prerequisites

| Tool           | Minimum Version | Install                              |
|----------------|-----------------|--------------------------------------|
| Docker         | 24.x            | https://docs.docker.com/get-docker/  |
| Docker Compose | 2.x             | Included with Docker Desktop          |
| Node.js        | 20.x (local dev)| https://nodejs.org/                  |
| Python         | 3.11+ (local dev)| https://python.org/                 |

> **Note:** For development inside Docker, you only need Docker installed. Node and Python are only required if running services locally without Docker.

---

## 📁 Project Structure

```
evidence-tracker/
├── frontend/          # React + Vite + Tailwind CSS
├── backend/           # Node.js + Express + Prisma
├── ai-service/        # Python + FastAPI (placeholder)
├── infra/             # Docker Compose + container configs
├── docs/              # Architecture, API conventions, schema
└── README.md
```

---

## 🛠️ Individual Service Development

### Backend only
```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

### Frontend only
```bash
cd frontend
npm install
npm run dev
```

### AI Service only
```bash
cd ai-service
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

---

## 👥 Developer Module Ownership

Each developer owns one route module in `/backend/src/routes/` and the corresponding frontend page(s):

| Developer | Module       | Backend File                        | Frontend Page     |
|-----------|--------------|-------------------------------------|-------------------|
| Dev 1     | Auth         | `backend/src/routes/auth.js`        | `/login`          |
| Dev 2     | Cases        | `backend/src/routes/cases.js`       | `/cases`          |
| Dev 3     | Documents    | `backend/src/routes/documents.js`   | `/documents`      |
| Dev 4     | Evidence     | `backend/src/routes/evidence.js`    | `/evidence`       |
| Dev 5     | Search       | `backend/src/routes/search.js`      | `/search`         |

> See [`docs/api-conventions.md`](docs/api-conventions.md) before writing any new routes.

---

## 🔑 Environment Variables

Copy `.env.example` to `.env` in each service directory. See individual `.env.example` files for descriptions.

---

## 📖 Documentation

- [`docs/architecture.md`](docs/architecture.md) — System architecture overview
- [`docs/api-conventions.md`](docs/api-conventions.md) — REST conventions & response format
- [`docs/schema.md`](docs/schema.md) — Full planned database schema

---

## ✅ Health Checks

```bash
# Backend
curl http://localhost:5000/health

# AI Service
curl http://localhost:8000/health
```

Expected response:
```json
{ "success": true, "data": { "status": "ok" } }
```
