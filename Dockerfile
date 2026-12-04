# =============================================================
# CodeTogether — Production Backend Container
# Multi-stage Docker build for persistent Node.js + Socket.IO server
# =============================================================

FROM node:24-bookworm-slim AS runner

WORKDIR /app

# Copy dependency manifests
COPY package*.json ./

# Install production and build dependencies
RUN npm ci --omit=dev

# Copy application source code
COPY server ./server
COPY src/services/assistantFiles.js ./src/services/assistantFiles.js

# Create non-root user and persistent storage directories
RUN mkdir -p /app/server/storage /app/server/sandboxes \
    && chown -R node:node /app

USER node

EXPOSE 5001

ENV NODE_ENV=production
ENV PORT=5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5001)+'/api/health').then(r=>{if(!r.ok)process.exit(1)},()=>process.exit(1))"

CMD ["node", "server/server.js"]
