import type { QueryExecutor } from "./db/client.js";
import type { PlaybackSessionRow } from "./db/types.js";
import type { PackagedRendition } from "./schemas.js";

/** What a player says about its session. Totals since it began, so a lost report does no harm. */
export interface WatchReport {
  watchedSeconds: number;
  /** Null when the player cannot tell, as with the system player of iOS. */
  loadedBytes: number | null;
  /** The height of the picture, to estimate the data. */
  height: number | null;
}

export interface WatchStats {
  views: number;
  watchedSeconds: number;
  loadedBytes: number;
}

export interface StatsPeriod {
  libraryId: string;
  videoId?: string | undefined;
  /** Days in UTC, such as "2026-12-31". Both are included. */
  from: string;
  to: string;
}

export type StatsOrder = keyof WatchStats;

/** Reports are sent now and then, so the clock of the last one can be a little ahead. */
const TIME_TOLERANCE_SECONDS = 5;
/** How far players load ahead at most, and the highest speed that they play at. */
const MAX_BUFFER_SECONDS = 600;
const MAX_SPEED = 4;

async function addToDay(
  db: QueryExecutor,
  session: Pick<PlaybackSessionRow, "video_id" | "library_id">,
  stats: WatchStats,
): Promise<void> {
  await db.query(
    `INSERT INTO video_daily_stats AS d
       (video_id, library_id, day, views, watched_seconds, loaded_bytes)
     VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date, $3, $4, $5)
     ON CONFLICT (video_id, day) DO UPDATE SET
       views = d.views + excluded.views,
       watched_seconds = d.watched_seconds + excluded.watched_seconds,
       loaded_bytes = d.loaded_bytes + excluded.loaded_bytes`,
    [
      session.video_id,
      session.library_id,
      stats.views,
      stats.watchedSeconds,
      stats.loadedBytes,
    ],
  );
}

/** Counts a session as a view, once. Call it when the session gets a key. Use a transaction. */
export async function recordView(
  tx: QueryExecutor,
  session: Pick<PlaybackSessionRow, "id" | "video_id" | "library_id" | "is_preview">,
): Promise<void> {
  const res = await tx.query(
    "UPDATE playback_sessions SET viewed_at = now() WHERE id = $1 AND viewed_at IS NULL",
    [session.id],
  );
  if (res.rowCount === 0 || session.is_preview) return;
  await addToDay(tx, session, { views: 1, watchedSeconds: 0, loadedBytes: 0 });
}

/**
 * What a report adds to what is known of a session. Anyone who may watch can send any number, so
 * it counts only as far as it is possible: nobody watches longer than their session has existed.
 */
export function countableProgress(
  known: Pick<PlaybackSessionRow, "watched_seconds" | "loaded_bytes">,
  report: WatchReport,
  limits: { elapsedSeconds: number; renditions: readonly PackagedRendition[] },
): Omit<WatchStats, "views"> {
  const { elapsedSeconds, renditions } = limits;
  const watched = Math.min(
    report.watchedSeconds,
    Math.max(0, elapsedSeconds) + TIME_TOLERANCE_SECONDS,
  );
  const watchedSeconds = Math.max(0, watched - known.watched_seconds);
  if (renditions.length === 0) return { watchedSeconds, loadedBytes: 0 };
  if (report.loadedBytes === null) {
    const height = report.height ?? 0;
    const shown = renditions.reduce((best, item) =>
      Math.abs(item.height - height) < Math.abs(best.height - height) ? item : best,
    );
    return { watchedSeconds, loadedBytes: (watchedSeconds * shown.averageBandwidth) / 8 };
  }
  const highest = Math.max(...renditions.map(({ bandwidth }) => bandwidth));
  const seconds = Math.max(0, elapsedSeconds) * MAX_SPEED + MAX_BUFFER_SECONDS;
  const loaded = Math.min(report.loadedBytes, (seconds * highest) / 8);
  return { watchedSeconds, loadedBytes: Math.max(0, loaded - known.loaded_bytes) };
}

/** Takes a report into account. Use a transaction. Returns false when there is no such session. */
export async function recordProgress(
  tx: QueryExecutor,
  session: { tokenHash: string; videoId: string },
  report: WatchReport,
): Promise<boolean> {
  const res = await tx.query<
    PlaybackSessionRow & { elapsed: number; renditions: PackagedRendition[] }
  >(
    `SELECT s.*, v.renditions,
       extract(epoch FROM least(now(), s.expires_at, s.revoked_at) - s.created_at)::float8 AS elapsed
     FROM playback_sessions s JOIN video_versions v ON v.id = s.video_version_id
     WHERE s.token_hash = $1 AND s.video_id = $2
     FOR UPDATE OF s`,
    [session.tokenHash, session.videoId],
  );
  const row = res.rows[0];
  if (!row) return false;
  const added = countableProgress(row, report, {
    elapsedSeconds: row.elapsed,
    renditions: row.renditions,
  });
  if (row.is_preview || (added.watchedSeconds === 0 && added.loadedBytes === 0)) return true;
  await tx.query(
    `UPDATE playback_sessions SET
       watched_seconds = watched_seconds + $2, loaded_bytes = loaded_bytes + $3
     WHERE id = $1`,
    [row.id, added.watchedSeconds, added.loadedBytes],
  );
  await addToDay(tx, row, { views: 0, ...added });
  return true;
}

const SUMS = `COALESCE(sum(d.views), 0)::int AS views,
  COALESCE(sum(d.watched_seconds), 0)::float8 AS "watchedSeconds",
  COALESCE(sum(d.loaded_bytes), 0)::float8 AS "loadedBytes"`;

/** The numbers of every day of a period, also of those without any. */
export async function readDailyStats(
  db: QueryExecutor,
  { libraryId, videoId, from, to }: StatsPeriod,
): Promise<(WatchStats & { day: string })[]> {
  const res = await db.query<WatchStats & { day: string }>(
    `SELECT to_char(days.day, 'YYYY-MM-DD') AS day, ${SUMS}
     FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') AS days(day)
     LEFT JOIN video_daily_stats d
       ON d.day = days.day::date AND d.library_id = $1 AND ($4::uuid IS NULL OR d.video_id = $4)
     GROUP BY days.day ORDER BY days.day`,
    [libraryId, from, to, videoId ?? null],
  );
  return res.rows;
}

const ORDERS: Record<StatsOrder, string> = {
  views: "views",
  watchedSeconds: '"watchedSeconds"',
  loadedBytes: '"loadedBytes"',
};

/** The videos of a library with the highest numbers in a period. */
export async function readTopVideos(
  db: QueryExecutor,
  period: Omit<StatsPeriod, "videoId">,
  options: { sort: StatsOrder; limit: number },
): Promise<(WatchStats & { id: string; title: string })[]> {
  const res = await db.query<WatchStats & { id: string; title: string }>(
    `SELECT v.id, v.title, ${SUMS}
     FROM video_daily_stats d JOIN videos v ON v.id = d.video_id
     WHERE d.library_id = $1 AND d.day BETWEEN $2::date AND $3::date AND v.deleted_at IS NULL
     GROUP BY v.id
     ORDER BY ${ORDERS[options.sort]} DESC, v.id DESC
     LIMIT $4`,
    [period.libraryId, period.from, period.to, options.limit],
  );
  return res.rows;
}

export function sumStats(rows: readonly WatchStats[]): WatchStats {
  return rows.reduce<WatchStats>(
    (sum, row) => ({
      views: sum.views + row.views,
      watchedSeconds: sum.watchedSeconds + row.watchedSeconds,
      loadedBytes: sum.loadedBytes + row.loadedBytes,
    }),
    { views: 0, watchedSeconds: 0, loadedBytes: 0 },
  );
}
