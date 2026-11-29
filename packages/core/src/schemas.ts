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

export const RoleSchema = z.enum(["owner", "editor"]);
export type Role = z.infer<typeof RoleSchema>;

export const ApiKeyScopeSchema = z.enum(["full", "playback"]);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

export const InvitationKindSchema = z.enum(["invite", "password_reset", "one_time_sign_in"]);
export type InvitationKind = z.infer<typeof InvitationKindSchema>;

export const UploadStatusSchema = z.enum(["open", "completed", "aborted", "expired"]);
export type UploadStatus = z.infer<typeof UploadStatusSchema>;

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

export const CdnDriverSchema = z.enum(["none", "cloudflare", "generic"]);
export type CdnDriver = z.infer<typeof CdnDriverSchema>;

export const AuthProviderDriverSchema = z.enum(["local", "openid"]);
export type AuthProviderDriver = z.infer<typeof AuthProviderDriverSchema>;
