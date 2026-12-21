# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY apps/api/package.json apps/api/package.json
# No install scripts: code of other people should not run while building.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --workspace=@nexora/api --include-workspace-root --omit=dev && npm run generate -w @nexora/database
# Only needed to create the database client above, or for voices, which this image can't make.
RUN rm -rf node_modules/prisma node_modules/@prisma/engines node_modules/@prisma/config node_modules/effect \
    node_modules/onnxruntime-node node_modules/onnxruntime-web

FROM node:24-alpine
# Newest fixes of the system. npm is only needed for building, and brings weaknesses of its own.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
ENV NODE_ENV=production API_HOST=0.0.0.0
WORKDIR /app
COPY --from=deps /app ./
COPY apps/api ./apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:4000/api/v1/health/ready || exit 1
CMD ["node", "apps/api/src/server.js"]
