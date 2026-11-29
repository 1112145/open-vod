import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

/** Ensures a required non-empty configuration or key string is present. */
export function assertNonEmptyString(value: string, label: string): string {
  if (!value || value.trim().length === 0) {
    throw new Error(`${label} must not be empty`);
  }
  return value;
}

/** Validates an S3 HTTP/HTTPS endpoint URL. */
export function assertValidEndpointUrl(endpoint: string): URL {
  const trimmed = assertNonEmptyString(endpoint, "S3_ENDPOINT");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid S3_ENDPOINT URL: "${endpoint}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported S3_ENDPOINT protocol "${parsed.protocol}"; expected http: or https:`);
  }
  return parsed;
}

/** Collects a Node Readable stream into a single Buffer. */
export async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Reads a Node Readable stream into a UTF-8 string. */
export async function streamToString(stream: Readable): Promise<string> {
  return (await streamToBuffer(stream)).toString("utf8");
}

/** Normalizes SDK response bodies into a Node.js Readable stream. */
export function normalizeBodyToReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "getReader" in body &&
    typeof (body as { getReader?: unknown }).getReader === "function"
  ) {
    return Readable.fromWeb(body as WebReadableStream);
  }
  throw new Error("Storage response body is not a readable stream");
}
