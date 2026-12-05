FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts ./
COPY frontend/src ./src
COPY frontend/public ./public
RUN npm run build

FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    LIFELAB_PUBLIC_DEPLOYMENT=1 LIFELAB_DATA_DIR=/data
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && mkdir /data \
    && command -v setpriv >/dev/null
COPY backend ./backend
COPY frontend/src/guide/tourSteps.json ./frontend/src/guide/tourSteps.json
COPY llm.py backup-volume.py ./
COPY --from=frontend /build/dist ./frontend/dist
EXPOSE 8080
CMD ["sh", "-c", "chown 10001:10001 /data && setpriv --reuid=10001 --regid=10001 --clear-groups --no-new-privs python /app/backup-volume.py && exec setpriv --reuid=10001 --regid=10001 --clear-groups --no-new-privs python -m uvicorn backend.app:app --host 0.0.0.0 --port \"${PORT:-8080}\" --workers 1 --limit-concurrency 64 --timeout-graceful-shutdown 10 --no-access-log"]
