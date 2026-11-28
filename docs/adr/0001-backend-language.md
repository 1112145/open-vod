# 0001. TypeScript on Node.js for the backend

- Status: accepted
- Date: 2026-11-28
- Issue: [#4](https://github.com/1112145/open-vod/issues/4)

## Context

The player, the dashboard and the SDKs are TypeScript. The backend (API, worker, CLI) could be TypeScript too, or Go for a single static binary and a smaller memory footprint.

## Decision

Write the backend in TypeScript on Node.js, in the same pnpm + Turborepo monorepo as the player, dashboard and SDKs. Support the Node.js LTS lines; CI runs the active LTS and the maintenance LTS.

## Why

- One language across the repository: the API types, the embed token claims and the webhook payloads are shared instead of written twice.
- The heavy work is FFmpeg, which runs as a separate process whatever the backend language is, so the choice barely affects transcoding speed.
- It has the largest pool of potential contributors.

## Costs

- More memory per process than Go, and a container image instead of one static binary. Self-hosters use the Compose file or the Helm chart either way.
- Types are not checked at runtime, so every edge validates its input with a schema: request bodies, environment variables, webhook payloads, job data.

## Revisit when

Self-hosters report that image size or memory use blocks them.
