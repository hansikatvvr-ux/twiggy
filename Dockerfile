# Multi-stage Dockerfile for Twiggy Genie (API + Remote MCP Server + Genie Web App)
# Uses Node 24 LTS (>=22.5 required for built-in node:sqlite).

FROM node:24-alpine AS builder
WORKDIR /app

# Install server and web dependencies
COPY package.json package-lock.json ./
RUN npm ci

COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci

# Copy source and dataset, then compile server + frontend
COPY tsconfig.json ./
COPY server ./server
COPY web ./web
COPY data/twiggy_genie_v1 ./data/twiggy_genie_v1

RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0
ENV DB_PATH=/app/data/twiggy.sqlite

# Install production server dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/data

# Copy built artifacts and seed dataset
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY --from=builder /app/data/twiggy_genie_v1 ./data/twiggy_genie_v1

# Note: Provide a strong JWT_SECRET (>=32 chars) and optional LLM API key at runtime:
#   docker run -p 3001:3001 -e JWT_SECRET="<your-32+-char-secret>" -e GEMINI_API_KEY="<key>" \
#     -v twiggy_data:/app/data twiggy-genie

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
