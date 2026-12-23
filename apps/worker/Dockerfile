# The same in every Dockerfile of this repository, so Docker builds it only once.
FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN npm install -g pnpm@11.28.2

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
COPY apps/player/package.json apps/player/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/sdk-js/package.json packages/sdk-js/package.json
COPY packages/embed-sdk/package.json packages/embed-sdk/package.json
COPY cli/package.json cli/package.json
COPY bdd/package.json bdd/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS dev
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY packages/core packages/core
COPY apps/worker apps/worker
CMD ["pnpm", "--filter", "@open-vod/worker", "dev"]

FROM deps AS build
COPY packages/core packages/core
COPY apps/worker apps/worker
RUN pnpm --filter "@open-vod/worker..." build

FROM base AS prod
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
COPY apps/player/package.json apps/player/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/sdk-js/package.json packages/sdk-js/package.json
COPY packages/embed-sdk/package.json packages/embed-sdk/package.json
COPY cli/package.json cli/package.json
COPY bdd/package.json bdd/package.json
RUN pnpm install --frozen-lockfile --prod --filter "@open-vod/worker..."
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/apps/worker/dist apps/worker/dist
USER node
CMD ["node", "apps/worker/dist/index.js"]
