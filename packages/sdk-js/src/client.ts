import { OpenVodError, readError } from "./errors.js";
import { createOperations } from "./operations.js";
import type { Video, VideoFilter, VideoPage } from "./types.js";

export interface OpenVodClientOptions {
  /** Address of the API, for example "https://api.example.com". */
  baseUrl: string;
  /** Needed everywhere except in the dashboard, which signs in with a cookie. */
  apiKey?: string | undefined;
  /**
   * Short name of the library to work in. API keys belong to one library and need no name. People
   * who name none work in the oldest one.
   */
  library?: string | undefined;
  /** Replaces the global `fetch`, for example in tests. */
  fetch?: typeof fetch | undefined;
}

type Query = Record<string, string | number | undefined>;

/** A typed client for the /v1 API, for servers and for the dashboard. */
export class OpenVodClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly librarySlug: string | undefined;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenVodClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.librarySlug = options.library;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  }

  private readonly operations = createOperations((method, path, options) =>
    this.request(method, path, options),
  );

  readonly auth = this.operations.auth;
  readonly users = this.operations.users;
  readonly apiKeys = this.operations.apiKeys;
  readonly instance = this.operations.instance;
  readonly auditLog = this.operations.auditLog;
  readonly library = this.operations.library;
  readonly libraries = this.operations.libraries;
  readonly collections = this.operations.collections;
  readonly videos = {
    ...this.operations.videos,
    /** Every video that matches, page after page. */
    all: (filter: Omit<VideoFilter, "cursor"> = {}) => this.allVideos(filter),
  };
  readonly uploads = this.operations.uploads;
  readonly playbackSessions = this.operations.playbackSessions;

  private async *allVideos(
    filter: Omit<VideoFilter, "cursor">,
  ): AsyncGenerator<Video, void, undefined> {
    let cursor: string | undefined;
    do {
      const page: VideoPage = await this.videos.list({ limit: 100, ...filter, cursor });
      yield* page.videos;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  private async request<T>(
    method: string,
    path: string,
    options: { body?: unknown; query?: Query } = {},
  ): Promise<T> {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) query.set(name, String(value));
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    if (this.librarySlug !== undefined) headers["Open-Vod-Library"] = this.librarySlug;
    const { body } = options;
    const isFile = body instanceof Blob;
    if (body !== undefined) {
      headers["Content-Type"] = isFile ? "application/octet-stream" : "application/json";
    }

    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.baseUrl}${path}${query.size > 0 ? `?${query}` : ""}`,
        {
          method,
          headers,
          ...(body !== undefined ? { body: isFile ? body : JSON.stringify(body) } : {}),
        },
      );
    } catch (error) {
      throw new OpenVodError(0, "network_error", "The server cannot be reached", {
        cause: error,
      });
    }
    if (!response.ok) throw await readError(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}
