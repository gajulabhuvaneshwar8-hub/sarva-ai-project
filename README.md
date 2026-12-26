# SarvaAI

> **One AI. Every Question. Every Language. Every Solution.**

SarvaAI is a full-stack, multilingual AI platform supporting simple English and Telugu explanations, document RAG, image understanding, web research with citations, live weather & agriculture guidance, CSV/Excel analytics, traditional astrology info, voice interaction, and sandboxed code execution.

## Project Status

- **Phase 1 (Complete):** Repository inspection & project foundation (FastAPI backend skeleton, React/Vite/TypeScript/Tailwind frontend skeleton, structured logging, security middleware, health checks, Docker Compose for PostgreSQL + pgvector, test harness).
- **Next:** Phase 2 (Professional UI & responsive dashboard).

## Repository Structure

```text
serva_ai/
├── backend/                # FastAPI + SQLAlchemy + Pydantic v2 + PostgreSQL/pgvector
│   ├── app/
│   │   ├── api/            # Versioned REST endpoints (/api/v1/...)
│   │   ├── models/         # SQLAlchemy ORM models (Phase 3+)
│   │   ├── schemas/        # Pydantic request/response schemas
│   │   ├── security/       # Auth, hashing, rate limiting, file validation
│   │   ├── services/       # Modular domain & AI services
│   │   │   ├── ai/         # Orchestrator, providers, prompts, language
│   │   │   ├── rag/        # Ingestion, chunking, embeddings, retrieval
│   │   │   ├── agriculture/
│   │   │   ├── weather/
│   │   │   ├── research/
│   │   │   ├── analytics/
│   │   │   ├── vision/
│   │   │   ├── voice/
│   │   │   └── code_sandbox/
│   │   ├── tests/          # Pytest automated test suite
│   │   ├── utils/          # Structured logging, exception handlers
│   │   ├── config.py       # Typed environment configuration
│   │   ├── database.py     # Async/sync SQLAlchemy database plumbing
│   │   └── main.py         # FastAPI app entrypoint
│   ├── .env.example
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── requirements.txt
├── frontend/               # React + TypeScript + Vite + Tailwind CSS
│   ├── src/
│   │   ├── components/
│   │   ├── contexts/
│   │   ├── hooks/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── styles/
│   │   ├── types/
│   │   └── utils/
│   ├── .env.example
│   └── vercel.json
├── docs/
│   └── architecture.md
└── docker-compose.yml      # Local PostgreSQL 16 + pgvector
```

## Quick Start (Local Development)

### 1. Database (PostgreSQL + pgvector)

```powershell
docker compose up -d postgres
```

### 2. Backend

```powershell
cd backend
copy .env.example .env
uv venv --python 3.12
uv pip install -r requirements.txt
.venv\Scripts\uvicorn app.main:app --reload --port 8000
```

Health endpoints:
- `GET http://localhost:8000/api/v1/health`
- `GET http://localhost:8000/api/v1/health/ready`
- `GET http://localhost:8000/docs` (OpenAPI docs in non-production environments)

Run backend tests:

```powershell
cd backend
.venv\Scripts\pytest
```

### 3. Frontend

```powershell
cd frontend
copy .env.example .env
npm install
npm run dev
```

Frontend runs at `http://localhost:5173` and proxies `/api` requests to `http://localhost:8000`.

## Required Environment Variables

See [backend/.env.example](backend/.env.example) and [frontend/.env.example](frontend/.env.example).
Never commit `.env` files, API keys, or database passwords.

## Phased Development Roadmap

1. Repository inspection & project foundation
2. Professional UI & responsive dashboard
3. Authentication & database (PostgreSQL + pgvector + Alembic)
4. Real AI chat with English & Telugu
5. Conversation history & saved answers
6. Document upload & RAG
7. BTech & MBA study assistant
8. Web research & citations
9. Image understanding
10. Data analysis & visualization
11. Weather & agriculture assistant
12. Astrology assistant
13. Voice assistant
14. Secure coding assistant & sandbox
15. Testing, performance & deployment
