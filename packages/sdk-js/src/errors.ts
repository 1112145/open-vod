/**
 * The API refused a request, or could not be reached (`status` is then 0). `code` is stable, so
 * programs can act on it.
 */
export class OpenVodError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "OpenVodError";
  }
}

/** Builds the error for a response that is not 2xx, whoever sent it. */
export async function readError(response: Response): Promise<OpenVodError> {
  const text = await response.text().catch(() => "");
  try {
    const { error } = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } };
    if (typeof error?.code === "string") {
      return new OpenVodError(response.status, error.code, String(error.message ?? error.code));
    }
  } catch {
    // A proxy in front of the API answered with its own error page.
  }
  return new OpenVodError(
    response.status,
    "unexpected_response",
    `The server answered with status ${response.status}`,
  );
}
