"""
main.py — AI Service Placeholder (FastAPI)

🔑 PLACEHOLDER — Real AI functionality will be implemented here.

Planned capabilities:
  - Evidence classification (image/text analysis)
  - Document OCR and entity extraction
  - Semantic search embeddings
  - Case similarity detection
  - Anomaly detection in audit logs

Current state: Single /health endpoint only.
"""

from fastapi import FastAPI
from datetime import datetime, timezone

app = FastAPI(
    title="CaseGuard AI Service",
    description="AI microservice for the Legal Evidence & Case Management System",
    version="0.1.0-skeleton",
    docs_url="/docs",
    redoc_url="/redoc",
)


@app.get("/health", tags=["system"])
async def health_check():
    """
    Health check endpoint.
    Returns service status and current timestamp.
    """
    return {
        "success": True,
        "data": {
            "status": "ok",
            "service": "caseguard-ai-service",
            "version": "0.1.0-skeleton",
            "timestamp": datetime.now(timezone.utc).isoformat(),
        },
    }


# ── TODO: Future routes ───────────────────────────────────────────────────────
# @app.post("/classify/evidence")
# async def classify_evidence(payload: EvidencePayload): ...

# @app.post("/extract/document")
# async def extract_document_entities(payload: DocumentPayload): ...

# @app.post("/embed/search")
# async def generate_search_embedding(payload: SearchPayload): ...
