# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY apps/worker/package.json apps/worker/package.json
RUN npm ci --workspace=@nexora/worker --include-workspace-root --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY apps/worker ./apps/worker
USER node
# SIGTERM → worker drains in-flight jobs before exiting (see apps/worker/src/index.js).
STOPSIGNAL SIGTERM
CMD ["node", "apps/worker/src/index.js"]
