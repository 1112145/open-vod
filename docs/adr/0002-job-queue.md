# 0002. pg-boss as the job queue

- Status: accepted
- Date: 2026-11-28
- Issue: [#5](https://github.com/1112145/open-vod/issues/5)

## Context

Postgres and one object storage must stay the only hard dependencies. The worker runs probe, transcode, package, image and webhook jobs. A transcode can run for many minutes and must survive a worker restart.

## Decision

Use [pg-boss](https://github.com/timgit/pg-boss) (12.x at the time of writing; it needs Node.js 22.12 or newer and PostgreSQL 13 or newer). Move to BullMQ with Redis only if measurements show that Postgres cannot keep up.

## Retries and backoff

- Every queue sets `retryLimit`, `retryDelay`, `retryBackoff: true` and `retryDelayMax`. Transcode jobs: 3 attempts (2 retries, `retryLimit: 2`), starting at 30 seconds, capped at 10 minutes. Webhook deliveries: more retries spread over hours, as the webhook spec describes.
- Each job's `expireInSeconds` is derived from the video duration, so a stuck FFmpeg run is failed and retried instead of holding a worker forever.
- Processing queues use the video ID as `singletonKey`, so one video is never processed twice at the same time. The exception is `chunk`, whose jobs only ask for help: which chunk a worker gets is decided in the table `encoding_chunks`.
- Jobs that run out of retries go to the queue's `deadLetter` queue. Its handler marks the video `failed` with an error code and sends `video.failed`.

## Priorities

Jobs from uploads made in the dashboard or through the API get a higher `priority` than bulk imports and reprocessing, so someone waiting for one video is not stuck behind a large import.

## Observability

- `/metrics` exports, per queue: queued and active jobs (from pg-boss's queue statistics), job durations, retries and dead-lettered jobs.
- Each queue sets `warningQueueSize`; the warning it raises is logged and counted.
- Processing progress for the dashboard (from FFmpeg's `-progress` output) is stored on our own `jobs` rows, not in pg-boss.
- The `@pg-boss/dashboard` package can be run next to the stack for debugging. It is optional and not part of the default deployment.

## Alternatives considered

- graphile-worker (0.18 at the time of writing): also a solid Postgres queue, with very low dispatch latency. pg-boss covers what we need here (dead-letter queues, capped exponential backoff, priorities, a dashboard) through configuration rather than our own code.
- BullMQ: mature and fast, but adds Redis as a second hard dependency.

## Costs

- The queue's tables live in our Postgres, so heavy job traffic competes with API queries. pg-boss keeps them in their own schema; large installs can partition busy queues.
- Workers must be Node.js processes, or talk to the queue tables through SQL.
