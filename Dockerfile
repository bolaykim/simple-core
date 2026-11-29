# ==========================================================================
# Simple Core (SC v1) - Dockerfile
# Zero external dependencies; lightweight Node 20 Alpine container
# ==========================================================================
FROM node:20-alpine

LABEL org.opencontainers.image.title="Simple Core"
LABEL org.opencontainers.image.description="Self-Hosted Multi-Device Sync Hub for the Simple Series (Simple Shopping List, Simple Budget Tracker)"
LABEL org.opencontainers.image.version="1.1.0"

WORKDIR /app

# Copy application files
COPY package.json server.js ./
COPY public ./public

# Create persistent data directory
RUN mkdir -p /data/backups && chown -R node:node /app /data

ENV NODE_ENV=production
ENV PORT=3080
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV SERVER_NAME="Simple Core (TrueNAS)"
ENV SYNC_KEY="simple-core-key"

EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3080/api/v1/health || exit 1

CMD ["node", "server.js"]
