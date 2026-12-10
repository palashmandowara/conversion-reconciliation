FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 RECONCILIATION_DATA=/state
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && groupadd -g 10001 app \
 && useradd -u 10001 -g 10001 -M -s /usr/sbin/nologin app \
 && install -d -o 10001 -g 10001 /state \
 && install -o 10001 -g 10001 -m 600 /dev/null /state/.init
COPY conversion_reconciliation/ conversion_reconciliation/
COPY --from=web /build/dist/ frontend/dist/
USER 10001:10001
CMD ["python","-m","uvicorn","conversion_reconciliation.sender:app","--host","0.0.0.0","--port","8000","--no-proxy-headers"]
