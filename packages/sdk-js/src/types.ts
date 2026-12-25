/**
 * The JSON the /v1 API speaks. The API server is compiled against these types, so they cannot
 * drift away from what it really sends.
 */

/** Owners and editors have that role in every library, members only where they are given one. */
export type Role = "owner" | "editor" | "member";
export type LibraryRole = "owner" | "editor";
/** Short name of a library to the role in it. */
export type LibraryRoles = Record<string, LibraryRole>;

/** `full` manages videos; `playback` can only create playback sessions. */
export type ApiKeyScope = "full" | "playback";

export type VideoStatus =
  | "created"
  | "uploading"
  | "uploaded"
  | "processing"
  | "ready"
  | "failed"
  | "deleted";

export type UploadStatus = "open" | "completed" | "aborted" | "expired";

export type LinkKind = "invite" | "password_reset" | "one_time_sign_in";

export interface ErrorInfo {
  code: string;
  message: string;
}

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

/**
 * What comes after the right password. With `twoFactor` nobody is signed in yet: `code` asks for
 * a code from the authenticator app, `setup` means that the person must set one up first.
 */
export type SignInResult =
  | { user: User; twoFactor?: undefined }
  | { twoFactor: "code" | "setup"; ticket: string; user?: undefined };

export interface TwoFactorSetup {
  /** To type into the app by hand. */
  secret: string;
  /** To show as a QR code. */
  uri: string;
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
  actor: { type: "user" | "api_key" | "operator" | "unknown"; id: string | null; name: string };
  action: AuditAction;
  library: { id: string; name: string } | null;
  /** What it was done to. */
  target: { id: string | null; name: string } | null;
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
  /** 1 to 100, 50 by default. */
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface AuditPage {
  entries: AuditEntry[];
  nextCursor: string | null;
}

/** The renditions a library can choose from. */
export type RenditionName = "360p" | "480p" | "720p" | "1080p";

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
  /** Set with `library.setLogo`. */
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewLibrary {
  name: string;
  /** Made from the name when left out: "Internal training" becomes "internal-training". */
  slug?: string | undefined;
}

export type LibraryChanges = Partial<
  Pick<
    Library,
    | "name"
    | "allowedOrigins"
    | "watermarkEnabled"
    | "strictMode"
    | "renditions"
    | "maxConcurrentSessions"
    | "accentColor"
  >
>;

export interface Webhook {
  /** Where events are sent, or null while the webhook is off. */
  url: string | null;
}

export type WebhookEventType =
  | "video.created"
  | "video.uploaded"
  | "video.processing"
  | "video.ready"
  | "video.failed"
  | "video.deleted";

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

export interface EmbedSecret {
  kid: string;
  secret: string;
  createdAt: string;
}

export interface Collection {
  id: string;
  name: string;
  parentId: string | null;
  /** Only in the list of collections. */
  videoCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface UploadPart {
  partNumber: number;
  etag: string;
  size: number;
}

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
  parts?: UploadPart[];
  remainingPartNumbers?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface PartUrl {
  partNumber: number;
  /** Send the bytes of the part here with PUT. */
  url: string;
  expiresAt: string;
}

export interface VideoVersion {
  version: number;
  status: "uploaded" | "processing" | "ready" | "failed";
  /** 0 to 100. */
  progress: number;
  error: ErrorInfo | null;
  createdAt: string;
  readyAt: string | null;
}

export interface Rendition {
  name: string;
  width: number;
  height: number;
  averageBandwidth: number;
}

export interface PosterUrls {
  webp: string;
  jpeg: string;
}

export interface Chapter {
  /** Seconds from the beginning of the video. */
  start: number;
  title: string;
}

export interface CaptionTrack {
  /** BCP 47, such as `en` or `pt-BR`. */
  language: string;
  /** What viewers see in the menu. */
  label: string;
}

export interface Captions extends CaptionTrack {
  /** WebVTT. */
  content: string;
}

export interface NewCaptions {
  /** WebVTT or SubRip (.srt), which is converted. */
  content: string;
  /** The name of the language in that language by default. */
  label?: string | undefined;
}

export interface Video {
  id: string;
  title: string;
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
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  /** The version viewers get, or null while there is nothing to play. */
  version: number | null;
  latestVersion: VideoVersion | null;
  renditions: Rendition[];
  posterUrl: PosterUrls | null;
  /** The embed URL without a token, and an iframe with the placeholder `{token}`. */
  embed: { url: string; html: string };
  /** The upload that is still open, if any. */
  upload: Upload | null;
  createdAt: string;
  updatedAt: string;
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
  captions: (CaptionTrack & { url: string })[];
  expiresAt: string;
}

export interface Preview {
  /** Embed URL for the dashboard, with a token in the name of the person who asked. */
  url: string;
  expiresAt: string;
}

export interface SignInProvider {
  name: string;
  driver: string;
  label: string;
  icon: string | null;
  signInUrl: string;
}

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

export interface LinkInfo {
  kind: LinkKind;
  email: string;
  role: Role;
  expiresAt: string;
}

export interface VideoPage {
  videos: Video[];
  /** Pass it as `cursor` to get the next page, or null on the last one. */
  nextCursor: string | null;
}

export interface VideoFilter {
  status?: Exclude<VideoStatus, "deleted"> | undefined;
  /** Words from the title, with or without diacritics. */
  q?: string | undefined;
  /** The ID of a collection, or "none" for videos outside every collection. */
  collectionId?: string | undefined;
  externalId?: string | undefined;
  /** 1 to 100, 50 by default. */
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface NewVideo {
  title: string;
  collectionId?: string | null | undefined;
  /** Your own ID for the video, unique in the library. */
  externalId?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
  /** Replaces all chapters. */
  chapters?: Chapter[] | undefined;
}

export type VideoChanges = Partial<NewVideo>;

export interface NewUpload {
  filename: string;
  fileSize: number;
  contentType?: string | undefined;
}

export interface NewPlaybackSession {
  /** The viewer's ID in your own system. */
  viewerId: string;
  watermark?: string | undefined;
  /** Seconds, one hour by default. */
  expiresIn?: number | undefined;
}

/** People waiting in front of a screen come first, bulk imports last. */
export type ProcessingPriority = "interactive" | "normal" | "bulk";
