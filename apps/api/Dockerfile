FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DEFAULT_TIMEOUT=60 PIP_RETRIES=5
WORKDIR /app

COPY pyproject.toml ./
COPY flowforge ./flowforge
RUN pip install ".[postgres]"
COPY alembic.ini ./
COPY alembic ./alembic

RUN useradd --create-home app && mkdir uploads vectors .models && chown app uploads vectors .models
USER app
EXPOSE 8000
# Migrations run on start, so a fresh database is ready without a separate step.
CMD ["sh", "-c", "alembic upgrade head && uvicorn flowforge.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
