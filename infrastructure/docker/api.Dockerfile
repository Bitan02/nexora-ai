# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY apps/api/package.json apps/api/package.json
RUN npm ci --workspace=@nexora/api --include-workspace-root && npm run generate -w @nexora/database

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY apps/api ./apps/api
RUN npm prune --omit=dev --workspace=@nexora/api --include-workspace-root || true
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:4000/api/v1/health/live || exit 1
CMD ["node", "apps/api/src/server.js"]
