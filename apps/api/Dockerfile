# The same in every Dockerfile of this repository, so Docker builds it only once. It runs on the
# platform of the builder, also for images of another one: Node.js is slow and fragile in emulation.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS base
WORKDIR /app
RUN npm install -g pnpm@11.28.2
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

FROM base AS deps
RUN pnpm install --frozen-lockfile

FROM deps AS dev
COPY packages/core packages/core
COPY packages/sdk-js packages/sdk-js
COPY cli cli
COPY apps/api apps/api
EXPOSE 3000
CMD ["pnpm", "--filter", "@open-vod/api", "dev"]

FROM deps AS build
COPY packages/core packages/core
COPY packages/sdk-js packages/sdk-js
COPY cli cli
COPY apps/api apps/api
RUN pnpm --filter "@open-vod/api..." --filter "@open-vod/cli..." build

# Only what runs in production, with the native modules of the platform that the image is for.
FROM base AS prod-deps
ARG TARGETARCH
RUN pnpm install --frozen-lockfile --prod --os=linux --libc=glibc \
  --cpu="$(echo "$TARGETARCH" | sed s/amd64/x64/)" \
  --filter "@open-vod/api..." --filter "@open-vod/cli..."

FROM node:22-bookworm-slim AS prod
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app ./
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/sdk-js/dist packages/sdk-js/dist
COPY --from=build /app/cli/dist cli/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Operators run "open-vod ..." in this container.
RUN printf '#!/bin/sh\nexec node /app/cli/dist/index.js "$@"\n' > /usr/local/bin/open-vod \
  && chmod +x /usr/local/bin/open-vod
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/index.js"]
