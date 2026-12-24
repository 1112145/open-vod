# Monitoring

## Health

| Address | Answers 200 when |
| --- | --- |
| API `/healthz` | The process runs. Use it to decide on a restart |
| API `/readyz` | It also reaches Postgres. Use it in a load balancer |
| Worker `/healthz` on `WORKER_HEALTH_PORT` | The worker runs |
| Dashboard and player `/health` | nginx runs |

The Compose file uses these checks, so `docker compose ps` shows the state of every service.

## Metrics

The API serves Prometheus metrics at `/metrics`, for the queues and the workers too. It has no password, so [keep it off the internet](self-hosting.md#4-a-reverse-proxy-with-https).

| Metric | Labels | Meaning |
| --- | --- | --- |
| `openvod_queued_jobs`, `openvod_active_jobs` | `queue` | Jobs waiting and running |
| `openvod_job_duration_seconds` | `queue` | Histogram of the time jobs took |
| `openvod_job_retries_total`, `openvod_dead_letter_jobs_total` | `queue` | Attempts after the first one, and jobs that ran out of attempts |
| `openvod_failed_jobs_total` | | Jobs that failed for good |
| `openvod_queue_warnings_total` | `type`, `queue` | Warnings, for example about a long queue |
| `openvod_key_requests_total` | | Requests to the key server |
| `openvod_rejected_tokens_total` | | Playback requests with a missing, wrong or expired token |

Job numbers come from the database, so every API replica reports the same ones: use `max`, not `sum`. The last two are counted per replica since it started: use `sum`.

[`deploy/monitoring`](../deploy/monitoring) has a [Grafana dashboard](../deploy/monitoring/grafana-dashboard.json) to import, a Prometheus configuration and a few alert rules.

## Logs

Services log to standard output: `docker compose logs -f api worker`.

The API writes one JSON line for every key request:

```json
{"level":"info","event":"key_request","status":200,"sessionId":"…","videoId":"…","keyIndex":"0","ip":"198.51.100.7","userAgent":"…"}
```

One session on many addresses, or one address with many sessions, hints at a shared link or a downloader. `DELETE /v1/playback-sessions/<id>` stops a session at its next key request. These lines contain personal data: keep them no longer than you need.

## What the database keeps

| Data | Kept for |
| --- | --- |
| Playback sessions: who watched which video | 90 days |
| Dashboard sessions | 30 days |
