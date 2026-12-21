# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY apps/worker/package.json apps/worker/package.json
# No install scripts: code of other people should not run while building.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --workspace=@nexora/worker --include-workspace-root --omit=dev && npm run generate -w @nexora/database
# Only needed to create the database client above, or for voices, which this image can't make.
RUN rm -rf node_modules/prisma node_modules/@prisma/engines node_modules/@prisma/config node_modules/effect \
    node_modules/onnxruntime-node node_modules/onnxruntime-web

FROM node:24-alpine
# Newest fixes of the system. npm is only needed for building, and brings weaknesses of its own.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY apps/worker ./apps/worker
USER node
# SIGTERM → worker drains in-flight jobs before exiting (see apps/worker/src/index.js).
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s CMD node apps/worker/src/health.js
CMD ["node", "apps/worker/src/index.js"]
