import { OpenVodClient, OpenVodError } from "@open-vod/sdk";
import { UsageError } from "./usage.js";

/** Connects to the API the way any other program does: with an address and an API key. */
export async function connectToApi(
  env: Record<string, string | undefined> = process.env,
): Promise<OpenVodClient> {
  const baseUrl = env.OPEN_VOD_API_URL?.trim() || "http://localhost:3000";
  const apiKey = env.OPEN_VOD_API_KEY?.trim();
  if (!apiKey) {
    throw new UsageError(
      "Set OPEN_VOD_API_KEY to an API key with full access.\n" +
        'Create one in the dashboard, or on the server with: open-vod create-api-key "Import"',
    );
  }
  const client = new OpenVodClient({ baseUrl, apiKey });
  try {
    await client.library.get();
  } catch (error) {
    if (!(error instanceof OpenVodError)) throw error;
    if (error.status === 0) {
      throw new Error(`Cannot reach the API at ${baseUrl}. Set OPEN_VOD_API_URL to its address`, {
        cause: error,
      });
    }
    if (error.status === 403) {
      throw new Error("This API key only creates playback sessions. Use one with full access", {
        cause: error,
      });
    }
    throw error;
  }
  return client;
}
