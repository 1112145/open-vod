import { ApiError } from "./http.js";

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Fills in the days that a request left out, and refuses periods that make no sense. */
export function readPeriod(filter: { from?: string | undefined; to?: string | undefined }): {
  from: string;
  to: string;
} {
  const to = filter.to ?? dayOf(Date.now());
  const from = filter.from ?? dayOf(Date.parse(to) - (DEFAULT_DAYS - 1) * DAY_MS);
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days < 1 || days > MAX_DAYS) {
    throw new ApiError(400, "invalid_request", `Ask for 1 to ${MAX_DAYS} days`);
  }
  return { from, to };
}
