import { OpenVodClient, OpenVodError } from "@open-vod/sdk";
import { serverText } from "./i18n";

type Listener = () => void;
let onSignedOut: Listener = () => undefined;

/** Called when the server no longer knows the session, for example after it expired. */
export function whenSignedOut(listener: Listener): void {
  onSignedOut = listener;
}

function createClient(library?: string): OpenVodClient {
  return new OpenVodClient({
    baseUrl: "",
    library,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (response.status === 401 && !String(input).startsWith("/v1/auth/")) onSignedOut();
      return response;
    },
  });
}

/** For what belongs to the whole instance: sessions, people and the list of libraries. */
export const api = createClient();

const libraryClients = new Map<string, OpenVodClient>();

/** The client that works in the library with this short name. */
export function apiOf(library: string): OpenVodClient {
  const client = libraryClients.get(library) ?? createClient(library);
  libraryClients.set(library, client);
  return client;
}

export function errorText(error: unknown): string {
  if (error instanceof OpenVodError) return serverText(error);
  return error instanceof Error ? error.message : String(error);
}

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof OpenVodError && error.code === code;
}
