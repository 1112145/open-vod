import { WORKER_QUEUES } from "@open-vod/core";
import type { Pool } from "pg";

export interface QueueCounts {
  queued: number;
  active: number;
  failed: number;
  retries: number;
  deadLettered: number;
  durationBuckets: number[];
  durationSum: number;
  durationCount: number;
}

export interface WarningMetric {
  warningType: string;
  queue: string;
  count: number;
}

export interface MetricsSnapshot {
  queues: Record<string, QueueCounts>;
  warnings: WarningMetric[];
  failedJobsTotal: number;
  keyRequestsTotal: number;
  rejectedTokensTotal: number;
}

/** Counted in memory by each API process, as Prometheus expects: a restart starts at zero. */
export interface PlaybackCounters {
  keyRequests: number;
  rejectedTokens: number;
}

export const DURATION_BUCKETS_SECONDS = [0.5, 1, 5, 15, 30, 60, 300, 600, 1800] as const;

function emptyQueueCounts(): QueueCounts {
  return {
    queued: 0,
    active: 0,
    failed: 0,
    retries: 0,
    deadLettered: 0,
    durationBuckets: DURATION_BUCKETS_SECONDS.map(() => 0),
    durationSum: 0,
    durationCount: 0,
  };
}

export function createEmptyMetricsSnapshot(): MetricsSnapshot {
  const queues: Record<string, QueueCounts> = {};
  for (const queue of WORKER_QUEUES) {
    queues[queue.name] = emptyQueueCounts();
  }
  return {
    queues,
    warnings: [],
    failedJobsTotal: 0,
    keyRequestsTotal: 0,
    rejectedTokensTotal: 0,
  };
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

export async function collectMetrics(
  pool: Pool,
  counters: PlaybackCounters = { keyRequests: 0, rejectedTokens: 0 },
): Promise<MetricsSnapshot> {
  const snapshot = createEmptyMetricsSnapshot();
  snapshot.keyRequestsTotal = counters.keyRequests;
  snapshot.rejectedTokensTotal = counters.rejectedTokens;

  const ensureQueue = (name: string): QueueCounts => {
    let existing = snapshot.queues[name];
    if (!existing) {
      existing = emptyQueueCounts();
      snapshot.queues[name] = existing;
    }
    return existing;
  };

  const tablesRes = await pool.query<{
    pgboss_job: string | null;
    jobs: string | null;
    job_attempts: string | null;
    queue_warnings: string | null;
  }>(`
    SELECT
      to_regclass('pgboss.job')::text AS pgboss_job,
      to_regclass('public.jobs')::text AS jobs,
      to_regclass('public.job_attempts')::text AS job_attempts,
      to_regclass('public.queue_warnings')::text AS queue_warnings
  `);
  const tables = tablesRes.rows[0];

  if (tables?.pgboss_job) {
    const bossRes = await pool.query<{
      name: string;
      queued: string;
      active: string;
      failed: string;
      dlq_total: string;
    }>(`
      SELECT
        name,
        COUNT(*) FILTER (WHERE state IN ('created', 'retry')) AS queued,
        COUNT(*) FILTER (WHERE state = 'active') AS active,
        COUNT(*) FILTER (WHERE state = 'failed') AS failed,
        COUNT(*) AS dlq_total
      FROM pgboss.job
      GROUP BY name
    `);

    for (const row of bossRes.rows) {
      if (row.name.endsWith(".dlq")) {
        const baseQueue = row.name.slice(0, -4);
        ensureQueue(baseQueue).deadLettered += Number(row.dlq_total);
      } else {
        const entry = ensureQueue(row.name);
        entry.queued = Number(row.queued);
        entry.active = Number(row.active);
        entry.failed = Number(row.failed);
      }
    }
  }

  if (tables?.jobs) {
    const durationRes = await pool.query<{
      queue: string;
      duration_seconds: number;
    }>(`
      SELECT
        queue,
        EXTRACT(EPOCH FROM (completed_at - started_at))::double precision AS duration_seconds
      FROM jobs
      WHERE started_at IS NOT NULL AND completed_at IS NOT NULL
    `);

    for (const row of durationRes.rows) {
      const entry = ensureQueue(row.queue);
      const sec = Math.max(0, Number(row.duration_seconds));
      entry.durationSum += sec;
      entry.durationCount += 1;
      for (let i = 0; i < DURATION_BUCKETS_SECONDS.length; i += 1) {
        if (sec <= DURATION_BUCKETS_SECONDS[i]!) {
          entry.durationBuckets[i] = (entry.durationBuckets[i] ?? 0) + 1;
        }
      }
    }

    const failedRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM jobs WHERE status = 'failed'`,
    );
    snapshot.failedJobsTotal = Number(failedRes.rows[0]?.count ?? 0);
  } else {
    snapshot.failedJobsTotal = Object.values(snapshot.queues).reduce(
      (sum, q) => sum + q.failed,
      0,
    );
  }

  if (tables?.jobs && tables.job_attempts) {
    const retriesRes = await pool.query<{ queue: string; retries: string }>(`
      SELECT j.queue, COUNT(*) AS retries
      FROM job_attempts a
      JOIN jobs j ON j.id = a.job_id
      WHERE a.attempt_number > 1
      GROUP BY j.queue
    `);
    for (const row of retriesRes.rows) {
      ensureQueue(row.queue).retries = Number(row.retries);
    }
  }

  if (tables?.queue_warnings) {
    const warnRes = await pool.query<{
      warning_type: string;
      queue: string | null;
      count: string;
    }>(`
      SELECT warning_type, queue, COUNT(*) AS count
      FROM queue_warnings
      GROUP BY warning_type, queue
    `);
    snapshot.warnings = warnRes.rows.map((row) => ({
      warningType: row.warning_type,
      queue: row.queue ?? "unknown",
      count: Number(row.count),
    }));
  }

  return snapshot;
}

export function formatPrometheusMetrics(snapshot: MetricsSnapshot): string {
  const queueNames = Object.keys(snapshot.queues).sort();
  const lines: string[] = [];

  lines.push("# HELP openvod_queued_jobs Number of queued jobs in pg-boss");
  lines.push("# TYPE openvod_queued_jobs gauge");
  for (const name of queueNames) {
    lines.push(`openvod_queued_jobs{queue="${escapeLabel(name)}"} ${snapshot.queues[name]!.queued}`);
  }

  lines.push("# HELP openvod_active_jobs Number of active jobs in pg-boss");
  lines.push("# TYPE openvod_active_jobs gauge");
  for (const name of queueNames) {
    lines.push(`openvod_active_jobs{queue="${escapeLabel(name)}"} ${snapshot.queues[name]!.active}`);
  }

  lines.push("# HELP openvod_job_duration_seconds Job execution duration in seconds");
  lines.push("# TYPE openvod_job_duration_seconds histogram");
  for (const name of queueNames) {
    const q = snapshot.queues[name]!;
    const escaped = escapeLabel(name);
    for (let i = 0; i < DURATION_BUCKETS_SECONDS.length; i += 1) {
      lines.push(
        `openvod_job_duration_seconds_bucket{queue="${escaped}",le="${DURATION_BUCKETS_SECONDS[i]!}"} ${q.durationBuckets[i] ?? 0}`,
      );
    }
    lines.push(`openvod_job_duration_seconds_bucket{queue="${escaped}",le="+Inf"} ${q.durationCount}`);
    lines.push(`openvod_job_duration_seconds_sum{queue="${escaped}"} ${q.durationSum}`);
    lines.push(`openvod_job_duration_seconds_count{queue="${escaped}"} ${q.durationCount}`);
  }

  lines.push("# HELP openvod_job_retries_total Total job retry attempts");
  lines.push("# TYPE openvod_job_retries_total counter");
  for (const name of queueNames) {
    lines.push(
      `openvod_job_retries_total{queue="${escapeLabel(name)}"} ${snapshot.queues[name]!.retries}`,
    );
  }

  lines.push("# HELP openvod_dead_letter_jobs_total Total dead-lettered jobs");
  lines.push("# TYPE openvod_dead_letter_jobs_total counter");
  for (const name of queueNames) {
    lines.push(
      `openvod_dead_letter_jobs_total{queue="${escapeLabel(name)}"} ${snapshot.queues[name]!.deadLettered}`,
    );
  }

  lines.push("# HELP openvod_failed_jobs_total Total failed jobs");
  lines.push("# TYPE openvod_failed_jobs_total counter");
  lines.push(`openvod_failed_jobs_total ${snapshot.failedJobsTotal}`);

  lines.push("# HELP openvod_queue_warnings_total Total pg-boss queue warnings");
  lines.push("# TYPE openvod_queue_warnings_total counter");
  if (snapshot.warnings.length === 0) {
    lines.push('openvod_queue_warnings_total{type="queue_backlog",queue="transcode"} 0');
  } else {
    for (const w of snapshot.warnings) {
      lines.push(
        `openvod_queue_warnings_total{type="${escapeLabel(w.warningType)}",queue="${escapeLabel(w.queue)}"} ${w.count}`,
      );
    }
  }

  lines.push("# HELP openvod_key_requests_total Total AES-128 key server requests");
  lines.push("# TYPE openvod_key_requests_total counter");
  lines.push(`openvod_key_requests_total ${snapshot.keyRequestsTotal}`);

  lines.push("# HELP openvod_rejected_tokens_total Total rejected playback or embed tokens");
  lines.push("# TYPE openvod_rejected_tokens_total counter");
  lines.push(`openvod_rejected_tokens_total ${snapshot.rejectedTokensTotal}`);

  lines.push("");
  return lines.join("\n");
}
