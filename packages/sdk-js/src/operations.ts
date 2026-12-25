// Generated from the OpenAPI document of the API by `pnpm generate`. Do not edit.

import type {
  AnalyticsFilter,
  ApiKey,
  AuditFilter,
  AuditPage,
  CaptionTrack,
  Captions,
  Collection,
  CollectionChanges,
  CollectionRemoval,
  Credentials,
  CurrentPassword,
  DeliveryFilter,
  EmbedSecret,
  InstanceChanges,
  InstanceSettings,
  Invitation,
  InvitationAnswer,
  Library,
  LibraryAnalytics,
  LibraryAnalyticsFilter,
  LibraryChanges,
  LibraryUsage,
  LinkInfo,
  LinkToken,
  NewApiKey,
  NewCaptions,
  NewCollection,
  NewEmbedSecret,
  NewLibrary,
  NewPlaybackSession,
  NewUpload,
  NewUser,
  NewVideo,
  PartUrl,
  PartUrlRequest,
  PasswordChange,
  PasswordReset,
  PasswordResetRequest,
  PlaybackSession,
  Preview,
  SignInOptions,
  SignInResult,
  TwoFactorCode,
  TwoFactorConfirmation,
  TwoFactorSetup,
  TwoFactorSetupRequest,
  Upload,
  UploadCompletion,
  User,
  UserChanges,
  Video,
  VideoAnalytics,
  VideoChanges,
  VideoFilter,
  VideoImport,
  VideoPage,
  Webhook,
  WebhookDelivery,
} from "./types.js";

export type SendRequest = <T>(
  method: string,
  path: string,
  options?: { body?: unknown; query?: Record<string, string | number | undefined> },
) => Promise<T>;

/** Every operation of the /v1 API. */
export function createOperations(request: SendRequest) {
  return {
    videos: {
      /** List videos, newest first. */
      list: (query: VideoFilter = {}) => request<VideoPage>("GET", "/v1/videos", { query: { ...query } }),
      /** Create a video, without a file yet. */
      create: async (body: NewVideo) => (await request<{ video: Video }>("POST", "/v1/videos", { body })).video,
      /** Get a video. */
      get: async (id: string) => (await request<{ video: Video }>("GET", `/v1/videos/${encodeURIComponent(id)}`)).video,
      /** Change what is said about a video. */
      update: async (id: string, body: VideoChanges) => (await request<{ video: Video }>("PATCH", `/v1/videos/${encodeURIComponent(id)}`, { body })).video,
      /** Delete a video. Playback stops at once. The files are removed later. */
      remove: (id: string) => request<void>("DELETE", `/v1/videos/${encodeURIComponent(id)}`),
      /** Get the captions in a language. */
      captions: async (id: string, language: string) => (await request<{ captions: Captions }>("GET", `/v1/videos/${encodeURIComponent(id)}/captions/${encodeURIComponent(language)}`)).captions,
      /** Add captions in a language, or replace them. */
      setCaptions: async (id: string, language: string, body: NewCaptions) => (await request<{ captions: CaptionTrack }>("PUT", `/v1/videos/${encodeURIComponent(id)}/captions/${encodeURIComponent(language)}`, { body })).captions,
      /** Delete the captions in a language. */
      removeCaptions: (id: string, language: string) => request<void>("DELETE", `/v1/videos/${encodeURIComponent(id)}/captions/${encodeURIComponent(language)}`),
      /** Have the server fetch the file from an address, instead of an upload. */
      importFrom: async (id: string, body: VideoImport) => (await request<{ video: Video }>("POST", `/v1/videos/${encodeURIComponent(id)}/import`, { body })).video,
      /** Run the processing stage that failed again. */
      retry: async (id: string) => (await request<{ video: Video }>("POST", `/v1/videos/${encodeURIComponent(id)}/retry`)).video,
      /** Build the encrypted files again with new keys, without encoding anything. */
      repackage: async (id: string) => (await request<{ video: Video }>("POST", `/v1/videos/${encodeURIComponent(id)}/repackage`)).video,
      /** Let a viewer play a video in a native app or another player. */
      createPlaybackSession: async (id: string, body: NewPlaybackSession) => (await request<{ session: PlaybackSession }>("POST", `/v1/videos/${encodeURIComponent(id)}/playback-sessions`, { body })).session,
      /** Get views, watch time and data of a video, for each day. At most 366 days at once. */
      analytics: async (id: string, query: AnalyticsFilter = {}) => (await request<{ analytics: VideoAnalytics }>("GET", `/v1/videos/${encodeURIComponent(id)}/analytics`, { query: { ...query } })).analytics,
      /** Get an address for the dashboard's preview. */
      preview: (id: string) => request<Preview>("POST", `/v1/videos/${encodeURIComponent(id)}/preview`),
    },
    uploads: {
      /** Start the upload of a file for a video. On a video that has a file, this replaces it. */
      open: async (id: string, body: NewUpload) => (await request<{ upload: Upload }>("POST", `/v1/videos/${encodeURIComponent(id)}/uploads`, { body })).upload,
      /** Get an upload, to continue it. */
      get: async (id: string) => (await request<{ upload: Upload }>("GET", `/v1/uploads/${encodeURIComponent(id)}`)).upload,
      /** Cancel an upload. */
      abort: (id: string) => request<void>("DELETE", `/v1/uploads/${encodeURIComponent(id)}`),
      /**
       * Get the addresses to send parts to. At most 100 parts at once. The addresses work for
       * one hour.
       */
      signParts: async (id: string, body: PartUrlRequest) => (await request<{ parts: PartUrl[] }>("POST", `/v1/uploads/${encodeURIComponent(id)}/parts`, { body })).parts,
      /** Finish an upload and start processing. */
      complete: async (id: string, body: UploadCompletion = {}) => (await request<{ video: Video }>("POST", `/v1/uploads/${encodeURIComponent(id)}/complete`, { body })).video,
    },
    playbackSessions: {
      /** End a playback session at its next key request. */
      revoke: (id: string) => request<void>("DELETE", `/v1/playback-sessions/${encodeURIComponent(id)}`),
    },
    collections: {
      /** List collections. */
      list: async () => (await request<{ collections: Collection[] }>("GET", "/v1/collections")).collections,
      /** Create a collection. */
      create: async (body: NewCollection) => (await request<{ collection: Collection }>("POST", "/v1/collections", { body })).collection,
      /** Rename or move a collection. */
      update: async (id: string, body: CollectionChanges) => (await request<{ collection: Collection }>("PATCH", `/v1/collections/${encodeURIComponent(id)}`, { body })).collection,
      /** Delete a collection. Never deletes the videos in it. */
      remove: (id: string, query: CollectionRemoval = {}) => request<void>("DELETE", `/v1/collections/${encodeURIComponent(id)}`, { query: { ...query } }),
    },
    library: {
      /** Get the library you work in. */
      get: async () => (await request<{ library: Library }>("GET", "/v1/library")).library,
      /** Change the settings of the library. */
      update: async (body: LibraryChanges) => (await request<{ library: Library }>("PATCH", "/v1/library", { body })).library,
      /**
       * Set the logo in the corner of the player. The body is the image itself: PNG, JPEG or
       * WebP, at most 256 KiB.
       */
      setLogo: async (body: Blob) => (await request<{ library: Library }>("PUT", "/v1/library/logo", { body })).library,
      /** Remove the logo. */
      removeLogo: async () => (await request<{ library: Library }>("DELETE", "/v1/library/logo")).library,
      /** List the embed secrets, oldest first. Tokens signed with any of them are accepted. */
      embedSecrets: async () => (await request<{ embedSecrets: EmbedSecret[] }>("GET", "/v1/library/embed-secrets")).embedSecrets,
      /** Add an embed secret. A library has at most two. */
      addEmbedSecret: async (body: NewEmbedSecret = {}) => (await request<{ embedSecret: EmbedSecret }>("POST", "/v1/library/embed-secrets", { body })).embedSecret,
      /**
       * Delete an embed secret. Tokens signed with it are refused from now on. Never the last
       * one.
       */
      retireEmbedSecret: (kid: string) => request<void>("DELETE", `/v1/library/embed-secrets/${encodeURIComponent(kid)}`),
      /** Get the webhook. */
      webhook: async () => (await request<{ webhook: Webhook }>("GET", "/v1/library/webhook")).webhook,
      /** Set the webhook. Null turns it off. The secret stays the same. */
      setWebhook: async (body: Webhook) => (await request<{ webhook: Webhook }>("PUT", "/v1/library/webhook", { body })).webhook,
      /** Get the secret that webhooks are signed with. */
      webhookSecret: async () => (await request<{ secret: string }>("GET", "/v1/library/webhook/secret")).secret,
      /**
       * Replace the secret that webhooks are signed with. The old secret stops being used at
       * once.
       */
      replaceWebhookSecret: async () => (await request<{ secret: string }>("POST", "/v1/library/webhook/secret")).secret,
      /** List the last deliveries, newest first. They are kept for 30 days. */
      webhookDeliveries: async (query: DeliveryFilter = {}) => (await request<{ deliveries: WebhookDelivery[] }>("GET", "/v1/library/webhook/deliveries", { query: { ...query } })).deliveries,
      /** Get views, watch time and data of all videos, for each day. At most 366 days at once. */
      analytics: async (query: LibraryAnalyticsFilter = {}) => (await request<{ analytics: LibraryAnalytics }>("GET", "/v1/library/analytics", { query: { ...query } })).analytics,
      /** Get the number of videos and the size of their source files. */
      usage: async () => (await request<{ usage: LibraryUsage }>("GET", "/v1/library/usage")).usage,
    },
    libraries: {
      /** List the libraries you may work in, oldest first. An API key only sees its own. */
      list: async () => (await request<{ libraries: Library[] }>("GET", "/v1/libraries")).libraries,
      /** Create a library. */
      create: async (body: NewLibrary) => (await request<{ library: Library }>("POST", "/v1/libraries", { body })).library,
      /** Delete a library without videos. Never the last one. */
      remove: (slug: string) => request<void>("DELETE", `/v1/libraries/${encodeURIComponent(slug)}`),
    },
    apiKeys: {
      /** List API keys. */
      list: async () => (await request<{ apiKeys: ApiKey[] }>("GET", "/v1/api-keys")).apiKeys,
      /** Create an API key. The key is shown only once. */
      create: (body: NewApiKey) => request<{
        apiKey: ApiKey;
        key: string;
      }>("POST", "/v1/api-keys", { body }),
      /** Revoke an API key. */
      revoke: (id: string) => request<void>("DELETE", `/v1/api-keys/${encodeURIComponent(id)}`),
    },
    users: {
      /** List people and open invitations. */
      list: () => request<{
        users: User[];
        invitations: Invitation[];
      }>("GET", "/v1/users"),
      /** Invite someone. The link is shown only once. Send it to the person yourself. */
      invite: (body: NewUser) => request<{
        invitation: Invitation;
        link: string;
      }>("POST", "/v1/users", { body }),
      /** Change someone's role. */
      update: async (id: string, body: UserChanges) => (await request<{ user: User }>("PATCH", `/v1/users/${encodeURIComponent(id)}`, { body })).user,
      /** Remove someone. */
      remove: (id: string) => request<void>("DELETE", `/v1/users/${encodeURIComponent(id)}`),
      /**
       * Turn two-factor authentication off for someone who lost their device. Signs them out
       * everywhere.
       */
      resetTwoFactor: (id: string) => request<void>("DELETE", `/v1/users/${encodeURIComponent(id)}/two-factor`),
      /** Withdraw an invitation. */
      revokeInvitation: (id: string) => request<void>("DELETE", `/v1/users/invitations/${encodeURIComponent(id)}`),
    },
    instance: {
      /** Get what owners decide for the whole instance. */
      get: async () => (await request<{ instance: InstanceSettings }>("GET", "/v1/instance")).instance,
      /**
       * Change what owners decide for the whole instance. Requiring two-factor authentication
       * signs out who came in with a password alone.
       */
      update: async (body: InstanceChanges) => (await request<{ instance: InstanceSettings }>("PATCH", "/v1/instance", { body })).instance,
    },
    auditLog: {
      /** List who did what, newest first. Entries cannot be changed: other methods answer 405. */
      list: (query: AuditFilter = {}) => request<AuditPage>("GET", "/v1/audit-log", { query: { ...query } }),
    },
    auth: {
      /** List the ways to sign in. */
      options: () => request<SignInOptions>("GET", "/v1/auth/providers"),
      /** Get who is signed in. */
      session: async () => (await request<{ user: User }>("GET", "/v1/auth/session")).user,
      /** Sign in with a password. */
      signIn: (body: Credentials) => request<SignInResult>("POST", "/v1/auth/sign-in", { body }),
      /** Take the second step of a sign-in. */
      verifyTwoFactor: async (body: TwoFactorCode) => (await request<{ user: User }>("POST", "/v1/auth/two-factor/verify", { body })).user,
      /** Get what an authenticator app needs. */
      beginTwoFactorSetup: (body: TwoFactorSetupRequest) => request<TwoFactorSetup>("POST", "/v1/auth/two-factor/setup", { body }),
      /** Turn two-factor authentication on. The recovery codes are shown only once. */
      enableTwoFactor: (body: TwoFactorConfirmation) => request<{
        user: User;
        recoveryCodes: string[];
      }>("POST", "/v1/auth/two-factor/enable", { body }),
      /** Turn two-factor authentication off. */
      disableTwoFactor: (body: CurrentPassword) => request<void>("POST", "/v1/auth/two-factor/disable", { body }),
      /** Replace the recovery codes. */
      renewRecoveryCodes: async (body: CurrentPassword) => (await request<{ recoveryCodes: string[] }>("POST", "/v1/auth/two-factor/recovery-codes", { body })).recoveryCodes,
      /** Sign out. */
      signOut: () => request<{
        /** Where to send the browser to sign out at the identity provider too, or null. */
        redirectUrl: string | null;
      }>("POST", "/v1/auth/sign-out"),
      /** Change your password. */
      changePassword: (body: PasswordChange) => request<void>("POST", "/v1/auth/password", { body }),
      /** Get what a link is for. */
      inspectLink: (body: LinkToken) => request<LinkInfo>("POST", "/v1/auth/links/inspect", { body }),
      /** Create your account from an invitation. */
      acceptInvitation: (body: InvitationAnswer) => request<SignInResult>("POST", "/v1/auth/invitations/accept", { body }),
      /** Send a link if someone with this email has a password. The answer does not tell. */
      forgotPassword: (body: PasswordResetRequest) => request<Record<string, never>>("POST", "/v1/auth/forgot-password", { body }),
      /** Set a new password through a link. */
      resetPassword: (body: PasswordReset) => request<SignInResult>("POST", "/v1/auth/reset-password", { body }),
      /** Sign in through a link. */
      oneTimeSignIn: async (body: LinkToken) => (await request<{ user: User }>("POST", "/v1/auth/one-time-sign-in", { body })).user,
    },
  };
}
