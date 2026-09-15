# ──────────────────────────────────────────────────────────────────────────────
# AI Service Dockerfile (Python + FastAPI + Uvicorn)
# ──────────────────────────────────────────────────────────────────────────────

FROM python:3.11-slim

WORKDIR /app

# Install dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy app source
COPY . .

EXPOSE 8000

# --reload enables hot-reload on source changes when volume-mounted
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
