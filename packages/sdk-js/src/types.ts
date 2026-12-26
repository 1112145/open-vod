// Generated from the OpenAPI document of the API by `pnpm generate`. Do not edit.

export interface AnalyticsFilter {
  /** A day in UTC. 29 days before `to` when left out. */
  from?: string | undefined;
  /** Included. Today when left out. */
  to?: string | undefined;
}

export interface ApiKey {
  id: string;
  name: string;
  scope: ApiKeyScope;
  /** The first characters of the key, to recognise it. The key itself is shown only once. */
  prefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** `full` manages videos; `playback` can only create playback sessions. */
export type ApiKeyScope = "full" | "playback";

export interface AudioTrack {
  /** BCP 47, or null when the source file does not say. */
  language: string | null;
  /** What viewers see in the menu. */
  label: string;
}

export type AuditAction =
  | "signed_in"
  | "sign_in_failed"
  | "password_changed"
  | "password_link_created"
  | "two_factor_enabled"
  | "two_factor_disabled"
  | "two_factor_reset"
  | "recovery_codes_renewed"
  | "instance_settings_changed"
  | "sign_in_link_created"
  | "user_invited"
  | "invitation_withdrawn"
  | "user_added"
  | "user_role_changed"
  | "user_removed"
  | "api_key_created"
  | "api_key_revoked"
  | "library_created"
  | "library_changed"
  | "library_deleted"
  | "embed_secret_shown"
  | "embed_secret_added"
  | "embed_secret_retired"
  | "webhook_changed"
  | "webhook_secret_shown"
  | "webhook_secret_replaced"
  | "video_deleted";

export interface AuditEntry {
  id: string;
  /** `operator` is someone on the server, `unknown` someone who did not get in. */
  actor: {
    type: "user" | "api_key" | "operator" | "unknown";
    id: string | null;
    name: string;
  };
  action: AuditAction;
  library: {
    id: string;
    name: string;
  } | null;
  /** What it was done to. */
  target: {
    id: string | null;
    name: string;
  } | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditFilter {
  /** Part of the name of who did it, or of what it was done to. */
  person?: string | undefined;
  action?: AuditAction | undefined;
  from?: string | undefined;
  /** Exclusive. */
  to?: string | undefined;
  limit?: number | undefined;
  /** `nextCursor` of the page before. */
  cursor?: string | undefined;
}

export interface AuditPage {
  entries: AuditEntry[];
  /** Pass it as `cursor` to get the next page. Null on the last one. */
  nextCursor: string | null;
}

export interface CaptionTrack {
  /** BCP 47, such as `en` or `pt-BR`. */
  language: string;
  /** What viewers see in the menu. */
  label: string;
}

export interface Captions {
  /** BCP 47, such as `en` or `pt-BR`. */
  language: string;
  /** What viewers see in the menu. */
  label: string;
  /** WebVTT. */
  content: string;
}

export interface Chapter {
  /** Seconds from the beginning of the video. */
  start: number;
  title: string;
}

export interface Collection {
  id: string;
  name: string;
  parentId: string | null;
  /** Only in the list of collections. */
  videoCount?: number | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionChanges {
  name?: string | undefined;
  parentId?: string | null | undefined;
}

export interface CollectionRemoval {
  /**
   * `move_up` moves its videos and sub-collections to where the collection was. Without it,
   * only an empty collection can be deleted.
   */
  contents?: "move_up" | undefined;
}

export interface Credentials {
  email: string;
  password: string;
}

export interface CurrentPassword {
  currentPassword: string;
}

export interface DailyStats {
  day: string;
  /** Sessions that started to play. */
  views: number;
  /** Playing time, without the pauses. */
  watchedSeconds: number;
  /** Video data that players loaded. */
  loadedBytes: number;
}

export interface DeliveryFilter {
  limit?: number | undefined;
}

export interface EmbedSecret {
  kid: string;
  secret: string;
  createdAt: string;
}

export interface ErrorInfo {
  /** Stable, so programs can act on it. */
  code: string;
  /** For people. It may change. */
  message: string;
}

export interface InstanceChanges {
  /** Everyone who signs in with a password must also use two-factor authentication. */
  requireTwoFactor?: boolean | undefined;
}

export interface InstanceSettings {
  /** Everyone who signs in with a password must also use two-factor authentication. */
  requireTwoFactor: boolean;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationAnswer {
  /** What follows the # in the link. */
  token: string;
  password: string;
  name?: string | undefined;
}

export interface Library {
  id: string;
  name: string;
  /** The short name in embed codes. It never changes. */
  slug: string;
  /** Sites that may embed the player, for example "https://learn.example.com". */
  allowedOrigins: string[];
  watermarkEnabled: boolean;
  /** Whether keys only work in open-vod's own player, or in an app that unwraps them. */
  strictMode: boolean;
  /** What new uploads are encoded into, never larger than the source. */
  renditions: RenditionName[];
  /** How many sessions one viewer may have at the same time, or null for no limit. */
  maxConcurrentSessions: number | null;
  /** The colour of the player's controls, such as "#d92d20", or null for open-vod's own. */
  accentColor: string | null;
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryAnalytics {
  from: string;
  to: string;
  /** Deleted videos are included. */
  totals: WatchStats;
  days: DailyStats[];
  /** Those with the highest numbers. */
  videos: VideoStats[];
}

export interface LibraryAnalyticsFilter {
  /** A day in UTC. 29 days before `to` when left out. */
  from?: string | undefined;
  /** Included. Today when left out. */
  to?: string | undefined;
  /** Which videos come first. */
  sort?: "views" | "watchedSeconds" | "loadedBytes" | undefined;
  /** How many videos. */
  limit?: number | undefined;
}

export interface LibraryChanges {
  name?: string | undefined;
  /** Sites that may embed the player, for example "https://learn.example.com". */
  allowedOrigins?: string[] | undefined;
  watermarkEnabled?: boolean | undefined;
  /** Whether keys only work in open-vod's own player, or in an app that unwraps them. */
  strictMode?: boolean | undefined;
  /** What new uploads are encoded into, never larger than the source. */
  renditions?: RenditionName[] | undefined;
  /** How many sessions one viewer may have at the same time, or null for no limit. */
  maxConcurrentSessions?: number | null | undefined;
  /** The colour of the player's controls, such as "#d92d20", or null for open-vod's own. */
  accentColor?: string | null | undefined;
}

export type LibraryRole = "owner" | "editor";

/** Short name of a library to the role in it. */
export type LibraryRoles = Record<string, LibraryRole>;

export interface LibraryUsage {
  /** In every status. Deleted videos do not count. */
  videos: number;
  /**
   * Size of the source files of these videos, with those that were replaced. What open-vod
   * makes from them takes more space.
   */
  sourceBytes: number;
}

export interface LinkInfo {
  kind: LinkKind;
  email: string;
  role: Role;
  expiresAt: string;
}

export type LinkKind = "invite" | "password_reset" | "one_time_sign_in";

export interface LinkToken {
  /** What follows the # in the link. */
  token: string;
}

export interface NewApiKey {
  name: string;
  scope: ApiKeyScope;
  expiresAt?: string | null | undefined;
}

export interface NewCaptions {
  /** WebVTT or SubRip (.srt), which is converted. */
  content: string;
  /** The name of the language in that language by default. */
  label?: string | undefined;
}

export interface NewCollection {
  name: string;
  parentId?: string | null | undefined;
}

export interface NewEmbedSecret {
  /** Its name in the tokens. Made up when left out. */
  kid?: string | undefined;
}

export interface NewLibrary {
  name: string;
  /**
   * a-z, 0-9 and hyphens. Made from the name when left out: "Internal training" becomes
   * "internal-training".
   */
  slug?: string | undefined;
}

export interface NewPlaybackSession {
  /** The viewer's ID in your own system. */
  viewerId: string;
  watermark?: string | undefined;
  /** Seconds, one hour by default. */
  expiresIn?: number | undefined;
}

export interface NewUpload {
  filename: string;
  /** Bytes. */
  fileSize: number;
  contentType?: string | undefined;
}

export interface NewUser {
  email: string;
  role: Role;
  libraryRoles?: LibraryRoles | undefined;
}

export interface NewVideo {
  title: string;
  /**
   * The title in other languages, by BCP 47 tag. Viewers of any other language see `title`.
   * Replaces all of them.
   */
  titles?: Record<string, string> | undefined;
  collectionId?: string | null | undefined;
  /** Your own ID for the video, unique in the library. */
  externalId?: string | null | undefined;
  /** Whatever you like, at most 16 KiB of JSON. */
  metadata?: Record<string, unknown> | undefined;
  /** Replaces all chapters. */
  chapters?: Chapter[] | undefined;
}

export interface PartUrl {
  partNumber: number;
  /** Send the bytes of the part here with PUT. */
  url: string;
  expiresAt: string;
}

export interface PartUrlRequest {
  /** Starting at 1. */
  partNumbers: number[];
  /** "internal" gives addresses for programs next to the storage, in the server's own network. */
  network?: "public" | "internal" | undefined;
}

export interface PasswordChange {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordReset {
  /** What follows the # in the link. */
  token: string;
  password: string;
}

export interface PasswordResetRequest {
  email: string;
}

export interface PlayableCaptions {
  /** BCP 47, such as `en` or `pt-BR`. */
  language: string;
  /** What viewers see in the menu. */
  label: string;
  url: string;
}

export interface PlaybackSession {
  id: string;
  videoId: string;
  version: number;
  viewerId: string;
  watermark: string | null;
  token: string;
  /** Hand this to any HLS player, unless the library uses strict mode. */
  manifestUrl: string;
  /** In strict mode: what your app needs to unwrap the keys, in Base64. Otherwise null. */
  keySecret: string | null;
  /** WebVTT files to add to your player. */
  captions: PlayableCaptions[];
  expiresAt: string;
}

export interface PlayerGoodbye {
  sessionToken: string;
}

export interface PlayerHeartbeat {
  sessionToken: string;
  video: string;
}

export interface PlayerProgress {
  sessionToken: string;
  video: string;
  /** How long the video has played in this session, without the pauses. */
  watchedSeconds: number;
  /** How much of the video was loaded in this session, or null for an estimate. */
  loadedBytes: number | null;
  /** The height of the picture on screen. It makes the estimate better. */
  height: number | null;
}

export interface PlayerSession {
  sessionId: string;
  sessionToken: string;
  keySecret: string | null;
  manifestUrl: string;
  /** The signature in the query of every segment, or null when the CDN asks for none. */
  segmentQuery: string | null;
  /** WebVTT that maps times to small pictures, or null while there are none. */
  previewsUrl: string | null;
  captions: PlayableCaptions[];
  expiresAt: string;
  viewerId: string;
  watermark: string | null;
  /** How often to report that the player is still open, or null when nobody counts. */
  heartbeatSeconds: number | null;
  theme: {
    accentColor: string | null;
    logoUrl: string | null;
  };
  video: {
    id: string;
    title: string;
    titles: Record<string, string>;
    chapters: Chapter[];
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
    posterUrl: PosterUrls | null;
  };
}

export interface PlayerSessionRenewal {
  sessionToken: string;
  video: string;
  token: string;
}

export interface PlayerSessionRequest {
  /** Short name or ID. */
  library: string;
  video: string;
  /** The embed token. */
  token?: string | undefined;
  /** Origin of the page around the player, as far as the browser tells it. */
  embedOrigin?: string | undefined;
}

export interface PosterUrls {
  webp: string;
  jpeg: string;
}

export interface Preview {
  /** Embed URL for the dashboard, with a token in the name of the person who asked. */
  url: string;
  expiresAt: string;
}

/** People waiting in front of a screen come first, bulk imports last. */
export type ProcessingPriority = "interactive" | "normal" | "bulk";

export interface Rendition {
  name: string;
  width: number;
  height: number;
  averageBandwidth: number;
}

/** The renditions a library can choose from. */
export type RenditionName = "360p" | "480p" | "720p" | "1080p";

/** Owners and editors have that role in every library, members only where they are given one. */
export type Role = "owner" | "editor" | "member";

export interface SignInOptions {
  /** Whether people can sign in with an email and a password. */
  local: boolean;
  /** Whether a forgotten password can be replaced through a mail. */
  passwordResetByEmail: boolean;
  providers: SignInProvider[];
  needsFirstOwner: boolean;
  /** Whether a provider's role mapping can make someone the first owner. */
  firstOwnerFromProvider: boolean;
}

export interface SignInProvider {
  name: string;
  driver: string;
  label: string;
  icon: string | null;
  signInUrl: string;
}

/**
 * What comes after the right password. With `twoFactor` nobody is signed in yet: `code` asks
 * for a code from the authenticator app, `setup` means that the person must set one up first.
 */
export type SignInResult = {
  user: User;
  twoFactor?: undefined;
  ticket?: undefined;
} | {
  twoFactor: "code" | "setup";
  ticket: string;
  user?: undefined;
};

export interface TwoFactorCode {
  ticket: string;
  /** From the authenticator app, or a recovery code. */
  code: string;
}

export interface TwoFactorConfirmation {
  ticket?: string | undefined;
  /** From the authenticator app, or a recovery code. */
  code: string;
}

export interface TwoFactorSetup {
  /** To type into the app by hand. */
  secret: string;
  /** To show as a QR code. */
  uri: string;
}

/** The ticket of a sign-in that asks for it, or else the current password. */
export type TwoFactorSetupRequest = {
  ticket: string;
  currentPassword?: undefined;
} | {
  currentPassword: string;
  ticket?: undefined;
};

export interface Upload {
  id: string;
  videoId: string;
  status: UploadStatus;
  filename: string;
  contentType: string;
  fileSize: number;
  /** Every part has this size, except the last one. */
  partSize: number;
  partCount: number;
  /** Parts that are in storage. Only when a single open upload is requested. */
  parts?: UploadPart[] | undefined;
  remainingPartNumbers?: number[] | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface UploadCompletion {
  /** What you believe to have uploaded, to compare with the storage. */
  parts?: {
    partNumber: number;
    etag: string;
  }[] | undefined;
  priority?: ProcessingPriority | undefined;
}

export interface UploadPart {
  partNumber: number;
  etag: string;
  size: number;
}

export type UploadStatus = "open" | "completed" | "aborted" | "expired";

export interface User {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  /** Adds to `role`: whichever is stronger counts. */
  libraryRoles: LibraryRoles;
  /** Name of the identity provider that decides the role, or null when owners set it. */
  roleManagedBy: string | null;
  hasPassword: boolean;
  /** Whether signing in with the password also needs a code from an authenticator app. */
  twoFactorEnabled: boolean;
  lastSignInAt: string | null;
  createdAt: string;
}

export interface UserChanges {
  role: Role;
  /** Replaces all of them. Left out, they stay. */
  libraryRoles?: LibraryRoles | undefined;
}

export interface Video {
  id: string;
  title: string;
  /** The title in other languages, by BCP 47 tag. */
  titles: Record<string, string>;
  status: VideoStatus;
  /** 0 to 100 over the whole processing of a video that is not playable yet. */
  progress: number;
  error: ErrorInfo | null;
  collectionId: string | null;
  externalId: string | null;
  metadata: Record<string, unknown>;
  /** In order of their start. */
  chapters: Chapter[];
  captions: CaptionTrack[];
  /** The sound tracks viewers can choose from, the usual one first. Empty when there is one. */
  audioTracks: AudioTrack[];
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  /** The version viewers get, or null while there is nothing to play. */
  version: number | null;
  latestVersion: VideoVersion | null;
  renditions: Rendition[];
  posterUrl: PosterUrls | null;
  /** The embed URL without a token, and an iframe with the placeholder `{token}`. */
  embed: {
    url: string;
    html: string;
  };
  /** The upload that is still open, if any. */
  upload: Upload | null;
  createdAt: string;
  updatedAt: string;
}

export interface VideoAnalytics {
  from: string;
  to: string;
  totals: WatchStats;
  days: DailyStats[];
}

export interface VideoChanges {
  title?: string | undefined;
  /**
   * The title in other languages, by BCP 47 tag. Viewers of any other language see `title`.
   * Replaces all of them.
   */
  titles?: Record<string, string> | undefined;
  collectionId?: string | null | undefined;
  /** Your own ID for the video, unique in the library. */
  externalId?: string | null | undefined;
  /** Whatever you like, at most 16 KiB of JSON. */
  metadata?: Record<string, unknown> | undefined;
  /** Replaces all chapters. */
  chapters?: Chapter[] | undefined;
}

export interface VideoFilter {
  status?: "created" | "uploading" | "uploaded" | "processing" | "ready" | "failed" | undefined;
  /** Words from the title in any language, with or without diacritics. */
  q?: string | undefined;
  /** The ID of a collection, or "none" for videos outside every collection. */
  collectionId?: string | "none" | undefined;
  externalId?: string | undefined;
  limit?: number | undefined;
  /** `nextCursor` of the page before. */
  cursor?: string | undefined;
}

export interface VideoImport {
  /** An http(s) address. */
  url: string;
  priority?: ProcessingPriority | undefined;
}

export interface VideoPage {
  videos: Video[];
  /** Pass it as `cursor` to get the next page. Null on the last one. */
  nextCursor: string | null;
}

export interface VideoStats {
  id: string;
  title: string;
  /** Sessions that started to play. */
  views: number;
  /** Playing time, without the pauses. */
  watchedSeconds: number;
  /** Video data that players loaded. */
  loadedBytes: number;
}

export type VideoStatus =
  | "created"
  | "uploading"
  | "uploaded"
  | "processing"
  | "ready"
  | "failed"
  | "deleted";

export interface VideoVersion {
  version: number;
  status: "uploaded" | "processing" | "ready" | "failed";
  /** 0 to 100. */
  progress: number;
  error: ErrorInfo | null;
  createdAt: string;
  readyAt: string | null;
}

export interface WatchStats {
  /** Sessions that started to play. */
  views: number;
  /** Playing time, without the pauses. */
  watchedSeconds: number;
  /** Video data that players loaded. */
  loadedBytes: number;
}

export interface Webhook {
  /** Where events are sent, or null while the webhook is off. */
  url: string | null;
}

export interface WebhookDelivery {
  /** The same as in the header `webhook-id`. */
  id: string;
  event: WebhookEventType;
  videoId: string | null;
  /** "failed" is tried again, "exhausted" is not. */
  status: "pending" | "delivered" | "failed" | "exhausted";
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  lastAttemptAt: string | null;
}

/** The body of a webhook. */
export interface WebhookEvent {
  type: WebhookEventType;
  timestamp: string;
  data: {
    /** Short name of the library. */
    library: string;
    video: {
      id: string;
      externalId: string | null;
      title: string;
      /** Stays "ready" while a new version of a video that already plays is made. */
      status: VideoStatus;
      /** The version this is about, or null when it is about the video as a whole. */
      version: number | null;
      durationSeconds: number | null;
      error: ErrorInfo | null;
    };
  };
}

export type WebhookEventType =
  | "video.created"
  | "video.uploaded"
  | "video.processing"
  | "video.ready"
  | "video.failed"
  | "video.deleted";
