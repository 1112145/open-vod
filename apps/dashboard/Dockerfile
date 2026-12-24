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
COPY packages/sdk-js packages/sdk-js
COPY apps/dashboard apps/dashboard
EXPOSE 5173
CMD ["pnpm", "--filter", "@open-vod/dashboard", "dev"]

FROM deps AS build
COPY packages/sdk-js packages/sdk-js
COPY apps/dashboard apps/dashboard
RUN pnpm --filter "@open-vod/dashboard..." build

FROM nginx:1.27-alpine AS prod
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
  API_INTERNAL_URL=http://api:3000 \
  PUBLIC_API_URL=http://localhost:3000
COPY apps/dashboard/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/dashboard/dist /usr/share/nginx/html
EXPOSE 80
