import { OpenVodError, readError } from "./errors.js";
import type {
  ApiKey,
  ApiKeyScope,
  AuditFilter,
  AuditPage,
  Captions,
  CaptionTrack,
  Collection,
  EmbedSecret,
  InstanceSettings,
  Invitation,
  Library,
  LibraryChanges,
  LibraryRoles,
  LinkInfo,
  NewCaptions,
  NewLibrary,
  NewPlaybackSession,
  NewUpload,
  NewVideo,
  PartUrl,
  PlaybackSession,
  Preview,
  ProcessingPriority,
  Role,
  SignInOptions,
  SignInResult,
  TwoFactorSetup,
  Upload,
  User,
  Video,
  VideoChanges,
  VideoFilter,
  VideoPage,
  Webhook,
  WebhookDelivery,
} from "./types.js";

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

  readonly auth = {
    options: () => this.request<SignInOptions>("GET", "/v1/auth/providers"),
    session: async () => (await this.request<{ user: User }>("GET", "/v1/auth/session")).user,
    signIn: (body: { email: string; password: string }) =>
      this.request<SignInResult>("POST", "/v1/auth/sign-in", { body }),
    /** The second step: a code from the authenticator app, or a recovery code. */
    verifyTwoFactor: async (body: { ticket: string; code: string }) =>
      (await this.request<{ user: User }>("POST", "/v1/auth/two-factor/verify", { body })).user,
    /** Needs the ticket of a sign-in that asks for it, or else the current password. */
    beginTwoFactorSetup: (body: { ticket: string } | { currentPassword: string }) =>
      this.request<TwoFactorSetup>("POST", "/v1/auth/two-factor/setup", { body }),
    /** The recovery codes are shown only once. */
    enableTwoFactor: (body: { ticket?: string | undefined; code: string }) =>
      this.request<{ user: User; recoveryCodes: string[] }>("POST", "/v1/auth/two-factor/enable", {
        body,
      }),
    disableTwoFactor: (body: { currentPassword: string }) =>
      this.request<void>("POST", "/v1/auth/two-factor/disable", { body }),
    renewRecoveryCodes: async (body: { currentPassword: string }) =>
      (
        await this.request<{ recoveryCodes: string[] }>(
          "POST",
          "/v1/auth/two-factor/recovery-codes",
          { body },
        )
      ).recoveryCodes,
    /** `redirectUrl` is where to send the browser to sign out at the identity provider too. */
    signOut: () =>
      this.request<{ redirectUrl: string | null }>("POST", "/v1/auth/sign-out"),
    changePassword: (body: { currentPassword: string; newPassword: string }) =>
      this.request<void>("POST", "/v1/auth/password", { body }),
    inspectLink: (token: string) =>
      this.request<LinkInfo>("POST", "/v1/auth/links/inspect", { body: { token } }),
    acceptInvitation: (body: {
      token: string;
      password: string;
      name?: string | undefined;
    }) => this.request<SignInResult>("POST", "/v1/auth/invitations/accept", { body }),
    /** Sends a link if someone with this email has a password. The answer does not tell. */
    forgotPassword: (email: string) =>
      this.request<void>("POST", "/v1/auth/forgot-password", { body: { email } }),
    resetPassword: (body: { token: string; password: string }) =>
      this.request<SignInResult>("POST", "/v1/auth/reset-password", { body }),
    oneTimeSignIn: async (token: string) =>
      (await this.request<{ user: User }>("POST", "/v1/auth/one-time-sign-in", { body: { token } }))
        .user,
  };

  readonly users = {
    list: () => this.request<{ users: User[]; invitations: Invitation[] }>("GET", "/v1/users"),
    /** The link is shown only once. Send it to the person yourself. */
    invite: (body: { email: string; role: Role; libraryRoles?: LibraryRoles | undefined }) =>
      this.request<{ invitation: Invitation; link: string }>("POST", "/v1/users", { body }),
    /** `libraryRoles` replaces all of them; left out, they stay. */
    setRole: async (id: string, role: Role, libraryRoles?: LibraryRoles) =>
      (
        await this.request<{ user: User }>("PATCH", `/v1/users/${id}`, {
          body: { role, libraryRoles },
        })
      ).user,
    remove: (id: string) => this.request<void>("DELETE", `/v1/users/${id}`),
    /** For someone who lost their device. Signs them out everywhere. */
    resetTwoFactor: (id: string) => this.request<void>("DELETE", `/v1/users/${id}/two-factor`),
    revokeInvitation: (id: string) =>
      this.request<void>("DELETE", `/v1/users/invitations/${id}`),
  };

  readonly apiKeys = {
    list: async () => (await this.request<{ apiKeys: ApiKey[] }>("GET", "/v1/api-keys")).apiKeys,
    /** The key is shown only once. */
    create: (body: { name: string; scope: ApiKeyScope; expiresAt?: string | null | undefined }) =>
      this.request<{ apiKey: ApiKey; key: string }>("POST", "/v1/api-keys", { body }),
    revoke: (id: string) => this.request<void>("DELETE", `/v1/api-keys/${id}`),
  };

  /** What owners decide for the whole instance. */
  readonly instance = {
    get: async () =>
      (await this.request<{ instance: InstanceSettings }>("GET", "/v1/instance")).instance,
    update: async (body: Partial<InstanceSettings>) =>
      (await this.request<{ instance: InstanceSettings }>("PATCH", "/v1/instance", { body }))
        .instance,
  };

  readonly auditLog = {
    /** Newest first. Only for owners. */
    list: (filter: AuditFilter = {}) =>
      this.request<AuditPage>("GET", "/v1/audit-log", { query: { ...filter } }),
  };

  /** The library this client works in. */
  readonly library = {
    get: async () => (await this.request<{ library: Library }>("GET", "/v1/library")).library,
    update: async (body: LibraryChanges) =>
      (await this.request<{ library: Library }>("PATCH", "/v1/library", { body })).library,
    /** A PNG, JPEG or WebP image of at most 256 KiB, shown in the corner of the player. */
    setLogo: async (image: Blob) =>
      (await this.request<{ library: Library }>("PUT", "/v1/library/logo", { body: image }))
        .library,
    removeLogo: async () =>
      (await this.request<{ library: Library }>("DELETE", "/v1/library/logo")).library,
    embedSecret: async () =>
      (await this.request<{ embedSecret: EmbedSecret }>("GET", "/v1/library/embed-secret"))
        .embedSecret,
    /** Oldest first. Tokens signed with any of them are accepted. */
    embedSecrets: async () =>
      (await this.request<{ embedSecrets: EmbedSecret[] }>("GET", "/v1/library/embed-secrets"))
        .embedSecrets,
    /** A library has at most two. */
    addEmbedSecret: async (body: { kid?: string | undefined } = {}) =>
      (
        await this.request<{ embedSecret: EmbedSecret }>("POST", "/v1/library/embed-secrets", {
          body,
        })
      ).embedSecret,
    /** Tokens signed with it are refused from now on. */
    retireEmbedSecret: (kid: string) =>
      this.request<void>("DELETE", `/v1/library/embed-secrets/${encodeURIComponent(kid)}`),
    webhook: async () =>
      (await this.request<{ webhook: Webhook }>("GET", "/v1/library/webhook")).webhook,
    /** Null turns the webhook off. The secret stays the same. */
    setWebhook: async (body: Webhook) =>
      (await this.request<{ webhook: Webhook }>("PUT", "/v1/library/webhook", { body })).webhook,
    webhookSecret: async () =>
      (await this.request<{ secret: string }>("GET", "/v1/library/webhook/secret")).secret,
    /** The old secret stops being used at once. */
    replaceWebhookSecret: async () =>
      (await this.request<{ secret: string }>("POST", "/v1/library/webhook/secret")).secret,
    /** Newest first. */
    webhookDeliveries: async (query: { limit?: number | undefined } = {}) =>
      (
        await this.request<{ deliveries: WebhookDelivery[] }>(
          "GET",
          "/v1/library/webhook/deliveries",
          { query },
        )
      ).deliveries,
  };

  /** All libraries of the instance. */
  readonly libraries = {
    /** Oldest first. An API key only sees its own. */
    list: async () =>
      (await this.request<{ libraries: Library[] }>("GET", "/v1/libraries")).libraries,
    create: async (body: NewLibrary) =>
      (await this.request<{ library: Library }>("POST", "/v1/libraries", { body })).library,
    /** Only a library without videos can be deleted. */
    remove: (slug: string) =>
      this.request<void>("DELETE", `/v1/libraries/${encodeURIComponent(slug)}`),
  };

  readonly collections = {
    list: async () =>
      (await this.request<{ collections: Collection[] }>("GET", "/v1/collections")).collections,
    create: async (body: { name: string; parentId?: string | null | undefined }) =>
      (await this.request<{ collection: Collection }>("POST", "/v1/collections", { body }))
        .collection,
    update: async (
      id: string,
      body: { name?: string | undefined; parentId?: string | null | undefined },
    ) =>
      (await this.request<{ collection: Collection }>("PATCH", `/v1/collections/${id}`, { body }))
        .collection,
    remove: (id: string) => this.request<void>("DELETE", `/v1/collections/${id}`),
  };

  readonly videos = {
    list: (filter: VideoFilter = {}) =>
      this.request<VideoPage>("GET", "/v1/videos", { query: { ...filter } }),
    /** Every video that matches, page after page. */
    all: (filter: Omit<VideoFilter, "cursor"> = {}) => this.allVideos(filter),
    get: async (id: string) =>
      (await this.request<{ video: Video }>("GET", `/v1/videos/${id}`)).video,
    create: async (body: NewVideo) =>
      (await this.request<{ video: Video }>("POST", "/v1/videos", { body })).video,
    update: async (id: string, body: VideoChanges) =>
      (await this.request<{ video: Video }>("PATCH", `/v1/videos/${id}`, { body })).video,
    remove: (id: string) =>
      this.request<{ id: string; status: "deleted" }>("DELETE", `/v1/videos/${id}`),
    captions: async (id: string, language: string) =>
      (
        await this.request<{ captions: Captions }>(
          "GET",
          `/v1/videos/${id}/captions/${encodeURIComponent(language)}`,
        )
      ).captions,
    /** Adds captions in a language, or replaces them. */
    setCaptions: async (id: string, language: string, body: NewCaptions) =>
      (
        await this.request<{ captions: CaptionTrack }>(
          "PUT",
          `/v1/videos/${id}/captions/${encodeURIComponent(language)}`,
          { body },
        )
      ).captions,
    removeCaptions: (id: string, language: string) =>
      this.request<void>("DELETE", `/v1/videos/${id}/captions/${encodeURIComponent(language)}`),
    /** Has the server fetch the source file from an http(s) address, instead of an upload. */
    importFrom: async (
      id: string,
      body: { url: string; priority?: ProcessingPriority | undefined },
    ) => (await this.request<{ video: Video }>("POST", `/v1/videos/${id}/import`, { body })).video,
    /** Runs the processing stage that failed again. */
    retry: async (id: string) =>
      (await this.request<{ video: Video }>("POST", `/v1/videos/${id}/retry`)).video,
    /** Builds the encrypted files again with new keys, without encoding anything. */
    repackage: async (id: string) =>
      (await this.request<{ video: Video }>("POST", `/v1/videos/${id}/repackage`)).video,
    /** For native apps and other players that open an HLS manifest themselves. */
    createPlaybackSession: async (id: string, body: NewPlaybackSession) =>
      (
        await this.request<{ session: PlaybackSession }>(
          "POST",
          `/v1/videos/${id}/playback-sessions`,
          { body },
        )
      ).session,
    preview: (id: string) => this.request<Preview>("POST", `/v1/videos/${id}/preview`),
  };

  readonly uploads = {
    /** Starts an upload for a new video, or for a new source of an existing one. */
    open: async (videoId: string, body: NewUpload) =>
      (await this.request<{ upload: Upload }>("POST", `/v1/videos/${videoId}/uploads`, { body }))
        .upload,
    get: async (id: string) =>
      (await this.request<{ upload: Upload }>("GET", `/v1/uploads/${id}`)).upload,
    /** At most 100 parts per call. The URLs work for one hour. */
    signParts: async (
      id: string,
      partNumbers: number[],
      options: { network?: "public" | "internal" | undefined } = {},
    ) =>
      (
        await this.request<{ parts: PartUrl[] }>("POST", `/v1/uploads/${id}/parts`, {
          body: { partNumbers, ...options },
        })
      ).parts,
    complete: async (
      id: string,
      body: {
        parts?: { partNumber: number; etag: string }[] | undefined;
        priority?: ProcessingPriority | undefined;
      } = {},
    ) =>
      (await this.request<{ video: Video }>("POST", `/v1/uploads/${id}/complete`, { body })).video,
    abort: (id: string) => this.request<void>("DELETE", `/v1/uploads/${id}`),
  };

  readonly playbackSessions = {
    revoke: (id: string) => this.request<void>("DELETE", `/v1/playback-sessions/${id}`),
  };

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
