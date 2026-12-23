import { OpenVodClient, OpenVodError } from "@open-vod/sdk";

type Listener = () => void;
let onSignedOut: Listener = () => undefined;

/** Called when the server no longer knows the session, for example after it expired. */
export function whenSignedOut(listener: Listener): void {
  onSignedOut = listener;
}

export const api = new OpenVodClient({
  baseUrl: "",
  fetch: async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 401 && !String(input).startsWith("/v1/auth/")) onSignedOut();
    return response;
  },
});

export function errorText(error: unknown): string {
  if (error instanceof OpenVodError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof OpenVodError && error.code === code;
}
