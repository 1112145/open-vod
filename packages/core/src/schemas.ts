import { z } from "zod";

export const VideoStatusSchema = z.enum([
  "created",
  "uploading",
  "uploaded",
  "processing",
  "ready",
  "failed",
  "deleted",
]);
export type VideoStatus = z.infer<typeof VideoStatusSchema>;

/** A version begins when its source is complete, so it never waits for an upload. */
export type VideoVersionStatus = Extract<
  VideoStatus,
  "uploaded" | "processing" | "ready" | "failed"
>;

/** What someone may do in one library. */
export const LibraryRoleSchema = z.enum(["owner", "editor"]);
export type LibraryRole = z.infer<typeof LibraryRoleSchema>;

/** Owners and editors have that role in every library, members only where they are given one. */
export const RoleSchema = z.enum([...LibraryRoleSchema.options, "member"]);
export type Role = z.infer<typeof RoleSchema>;

export const ApiKeyScopeSchema = z.enum(["full", "playback"]);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

export const InvitationKindSchema = z.enum(["invite", "password_reset", "one_time_sign_in"]);
export type InvitationKind = z.infer<typeof InvitationKindSchema>;

export type AuditActorType = "user" | "api_key" | "operator" | "unknown";

/** What the audit log records. */
export const AuditActionSchema = z.enum([
  "signed_in",
  "sign_in_failed",
  "password_changed",
  "password_link_created",
  "two_factor_enabled",
  "two_factor_disabled",
  "two_factor_reset",
  "recovery_codes_renewed",
  "instance_settings_changed",
  "sign_in_link_created",
  "user_invited",
  "invitation_withdrawn",
  "user_added",
  "user_role_changed",
  "user_removed",
  "api_key_created",
  "api_key_revoked",
  "library_created",
  "library_changed",
  "library_deleted",
  "embed_secret_shown",
  "embed_secret_added",
  "embed_secret_retired",
  "webhook_changed",
  "webhook_secret_shown",
  "webhook_secret_replaced",
  "video_deleted",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const UploadStatusSchema = z.enum(["open", "completed", "aborted", "expired"]);
export type UploadStatus = z.infer<typeof UploadStatusSchema>;

export const WebhookEventSchema = z.enum([
  "video.created",
  "video.uploaded",
  "video.processing",
  "video.ready",
  "video.failed",
  "video.deleted",
]);
export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

export const WebhookDeliveryStatusSchema = z.enum([
  "pending",
  "delivered",
  "failed",
  "exhausted",
]);
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatusSchema>;

export const ContentKeyAlgorithmSchema = z.enum(["AES-128-CBC"]);
export type ContentKeyAlgorithm = z.infer<typeof ContentKeyAlgorithmSchema>;

export const EmbedSecretEntrySchema = z.object({
  kid: z.string().min(1),
  secretWrapped: z.string().min(1),
  createdAt: z.string(),
});
export type EmbedSecretEntry = z.infer<typeof EmbedSecretEntrySchema>;

export const StorageDriverSchema = z.enum(["s3"]);
export type StorageDriver = z.infer<typeof StorageDriverSchema>;

export const CdnDriverSchema = z.enum(["none", "cloudflare", "cloudfront", "bunny", "generic"]);
export type CdnDriver = z.infer<typeof CdnDriverSchema>;

/** How segment URLs are signed: open-vod's own format, or the one of a CDN. */
export const CdnSigningSchema = z.enum(["none", "hmac", "cloudfront", "bunny"]);
export type CdnSigning = z.infer<typeof CdnSigningSchema>;

export const AuthProviderDriverSchema = z.enum(["local", "openid", "oauth2", "header"]);
export type AuthProviderDriver = z.infer<typeof AuthProviderDriverSchema>;

export const JobQueueNameSchema = z.enum([
  "fetch",
  "probe",
  "transcode",
  "chunk",
  "package",
  "image",
  "sprite",
  "webhook",
]);
export type JobQueueName = z.infer<typeof JobQueueNameSchema>;

export const JobStatusSchema = z.enum([
  "queued",
  "active",
  "retrying",
  "completed",
  "failed",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

/** The renditions a library can choose from, smallest first. */
export const RenditionNameSchema = z.enum(["360p", "480p", "720p", "1080p"]);
export type RenditionName = z.infer<typeof RenditionNameSchema>;

/** A clean (unencrypted, private) rendition that packaging and image jobs read. */
export const RenditionInputSchema = z.object({
  name: z.string().min(1),
  key: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frameRate: z.number().positive(),
  hasAudio: z.boolean().default(true),
});
export type RenditionInput = z.infer<typeof RenditionInputSchema>;

/** A packaged rendition: everything the API needs to write the master playlist. */
export const PackagedRenditionSchema = z.object({
  name: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frameRate: z.number().positive().optional(),
  bandwidth: z.number().int().positive(),
  averageBandwidth: z.number().int().positive(),
  codecs: z.string().min(1),
  segments: z.number().int().positive(),
});
export type PackagedRendition = z.infer<typeof PackagedRenditionSchema>;

/** A sound track of a source that viewers can choose. */
export const SourceAudioSchema = z.object({
  /** Its position among the sound tracks of the source. */
  index: z.number().int().nonnegative(),
  /** BCP 47, or null when the file does not say. */
  language: z.string().nullable(),
  label: z.string().min(1),
});
export type SourceAudio = z.infer<typeof SourceAudioSchema>;

/** A sound track that is ready to be packaged. */
export const AudioInputSchema = z.object({
  name: z.string().min(1),
  /** The file it is in, or null for the one that is in every rendition. */
  key: z.string().min(1).nullable(),
  language: z.string().nullable(),
  label: z.string().min(1),
  /** Where the time line of the packaged renditions starts. The sound has to start there too. */
  offsetSeconds: z.number().nonnegative(),
});
export type AudioInput = z.infer<typeof AudioInputSchema>;

/** A packaged sound track: everything the API needs to list it in the master playlist. */
export const PackagedAudioSchema = z.object({
  name: z.string().min(1),
  language: z.string().nullable(),
  label: z.string().min(1),
  /** It has no segments of its own, because the renditions contain it. */
  isInVideo: z.boolean(),
  bandwidth: z.number().int().nonnegative(),
  averageBandwidth: z.number().int().nonnegative(),
});
export type PackagedAudio = z.infer<typeof PackagedAudioSchema>;

export const FetchJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive(),
  sourceKey: z.string().min(1),
  priority: z.number().int().optional(),
});

export const ProbeJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive().default(1),
  sourceKey: z.string().min(1),
  maxDurationSeconds: z.number().int().positive().optional(),
  chainTranscode: z.boolean().default(true),
  chainPackage: z.boolean().default(true),
  priority: z.number().int().optional(),
});
export type ProbeJobData = z.infer<typeof ProbeJobDataSchema>;

export const TranscodeJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive().default(1),
  sourceKey: z.string().min(1),
  durationSeconds: z.number().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  hasAudio: z.boolean().optional(),
  audioTracks: z.array(SourceAudioSchema).optional(),
  chainPackage: z.boolean().default(true),
  priority: z.number().int().optional(),
});
export type TranscodeJobData = z.infer<typeof TranscodeJobDataSchema>;

/** Asks for help with one chunk of a long source, whichever is free when the job starts. */
export const ChunkJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive(),
});
export type ChunkJobData = z.infer<typeof ChunkJobDataSchema>;

export const PackageJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive().default(1),
  renditions: z.array(RenditionInputSchema).min(1),
  audioTracks: z.array(AudioInputSchema).default([]),
  durationSeconds: z.number().nonnegative().optional(),
  /** Overrides the library setting and KEY_ROTATION_SEGMENTS. */
  keyRotationSegments: z.number().int().nonnegative().optional(),
  markVideoReady: z.boolean().default(true),
});
export type PackageJobData = z.infer<typeof PackageJobDataSchema>;

export const ImageJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive().default(1),
  sourceKey: z.string().min(1),
  durationSeconds: z.number().nonnegative().optional(),
});
export type ImageJobData = z.infer<typeof ImageJobDataSchema>;

export const SpriteJobDataSchema = z.object({
  jobId: z.string().uuid(),
  videoId: z.string().uuid(),
  version: z.number().int().positive().default(1),
  sourceKey: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  durationSeconds: z.number().nonnegative(),
});
export type SpriteJobData = z.infer<typeof SpriteJobDataSchema>;

export const WebhookJobDataSchema = z.object({
  jobId: z.string().uuid().optional(),
  deliveryId: z.string().uuid().optional(),
  event: z.string().min(1),
});
export type WebhookJobData = z.infer<typeof WebhookJobDataSchema>;
