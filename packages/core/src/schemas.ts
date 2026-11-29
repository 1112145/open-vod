import { z } from "zod";

export const VideoStatusSchema = z.enum([
  "created",
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
]);
export type VideoStatus = z.infer<typeof VideoStatusSchema>;

export const RoleSchema = z.enum(["owner", "editor"]);
export type Role = z.infer<typeof RoleSchema>;

export const StorageDriverSchema = z.enum(["s3"]);
export type StorageDriver = z.infer<typeof StorageDriverSchema>;

export const CdnDriverSchema = z.enum(["none", "cloudflare", "generic"]);
export type CdnDriver = z.infer<typeof CdnDriverSchema>;

export const AuthProviderDriverSchema = z.enum(["local", "openid"]);
export type AuthProviderDriver = z.infer<typeof AuthProviderDriverSchema>;
