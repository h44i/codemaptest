FROM node:24-bookworm-slim AS frontend
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN npm ci --prefix frontend
COPY frontend/src/ ./frontend/src/
COPY codemap/static/ ./codemap/static/
RUN npm run build --prefix frontend

FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --user-group --create-home codemap \
    && install -d -o codemap -g codemap /app/data
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY codemap/ ./codemap/
COPY --from=frontend /app/codemap/static/ ./codemap/static/

USER codemap
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s \
    CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8000/', timeout=3).close()"]
CMD ["python", "-m", "uvicorn", "codemap.app:app", "--host", "0.0.0.0", "--port", "8000"]
