# syntax=docker/dockerfile:1
# Applies database migrations and ends. The only image that gets the owner's database password.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages/database ./packages/database
COPY packages/security ./packages/security
COPY packages/shared ./packages/shared
# No install scripts: code of other people should not run while building.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --workspace=@nexora/database --include-workspace-root=false --omit=dev \
    && npm rebuild @prisma/engines

FROM node:24-alpine
# Newest fixes of the system. npm is only needed for building, and brings weaknesses of its own.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
WORKDIR /app
COPY --from=deps /app ./
ENV HOME=/tmp CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 NO_UPDATE_NOTIFIER=1
USER node
WORKDIR /app/packages/database
CMD ["node", "/app/node_modules/prisma/build/index.js", "migrate", "deploy"]
