export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Repeats `check` until it returns something other than null, undefined or false. */
export async function waitFor<T>(
  what: string,
  check: () => Promise<T | null | undefined | false>,
  { timeoutMs = 60_000, everyMs = 250 }: { timeoutMs?: number; everyMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result !== null && result !== undefined && result !== false) return result;
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs / 1000} s waiting for ${what}`);
    }
    await sleep(everyMs);
  }
}

export function waitForHttp(
  url: string,
  isUp = (status: number): boolean => status === 200,
): Promise<true> {
  return waitFor(url, () => fetch(url).then((res) => isUp(res.status), () => false), {
    timeoutMs: 120_000,
    everyMs: 1000,
  });
}
