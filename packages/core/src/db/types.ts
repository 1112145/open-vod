import type { LibraryRoles } from "../library-roles.js";
import type { PlayerTheme } from "../player-theme.js";
import type {
  ApiKeyScope,
  AudioInput,
  AuditAction,
  AuditActorType,
  ContentKeyAlgorithm,
  EmbedSecretEntry,
  InvitationKind,
  JobQueueName,
  JobStatus,
  PackagedAudio,
  PackagedRendition,
  RenditionInput,
  RenditionName,
  Role,
  UploadStatus,
  VideoStatus,
  VideoVersionStatus,
  WebhookDeliveryStatus,
  WebhookEvent,
} from "../schemas.js";

export interface SchemaMigrationRow {
  version: string;
  name: string;
  checksum: string;
  applied_at: Date;
}

export interface InstanceSettingRow {
  key: string;
  value: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  password_hash: string | null;
  role: Role;
  role_managed_by: string | null;
  email_verified: boolean;
  totp_secret_wrapped: string | null;
  totp_enabled: boolean;
  totp_recovery_code_hashes: string[];
  totp_last_step: number | null;
  disabled_at: Date | null;
  last_sign_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserIdentityRow {
  id: string;
  user_id: string;
  provider: string;
  subject: string;
  email: string | null;
  refresh_token_wrapped: string | null;
  raw_profile: Record<string, unknown>;
  last_checked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserSessionRow {
  id_token_wrapped: string | null;
  refresh_token_wrapped: string | null;
  provider_checked_at: Date | null;
  id: string;
  user_id: string;
  identity_id: string | null;
  provider: string;
  token_hash: string;
  ip_address: string | null;
  user_agent: string | null;
  last_active_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export interface InvitationRow {
  id: string;
  kind: InvitationKind;
  email: string;
  role: Role;
  library_roles: LibraryRoles;
  user_id: string | null;
  invited_by: string | null;
  token_hash: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}

export interface LibraryRow {
  id: string;
  name: string;
  slug: string;
  allowed_origins: string[];
  embed_secrets: EmbedSecretEntry[];
  strict_mode: boolean;
  watermark_enabled: boolean;
  max_concurrent_sessions: number | null;
  key_rotation_segments: number;
  /** The renditions this library makes, or null for all of them. */
  encoding_ladder: RenditionName[] | null;
  player_theme: PlayerTheme;
  webhook_url: string | null;
  webhook_secret_wrapped: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ApiKeyRow {
  id: string;
  library_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scope: ApiKeyScope;
  created_by: string | null;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

export interface CollectionRow {
  id: string;
  library_id: string;
  parent_id: string | null;
  name: string;
  created_at: Date;
  updated_at: Date;
}

export interface VideoRow {
  id: string;
  library_id: string;
  collection_id: string | null;
  external_id: string | null;
  title: string;
  /** The title in other languages. */
  titles: Record<string, string>;
  status: VideoStatus;
  current_version_id: string | null;
  latest_version_number: number;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  progress: number;
  error_code: string | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  chapters: { start: number; title: string }[];
  deleted_at: Date | null;
  purged_at: Date | null;
  cdn_purge_due: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface VideoVersionRow {
  /** Where the source still has to be fetched from. */
  source_url: string | null;
  id: string;
  library_id: string;
  video_id: string;
  version: number;
  status: VideoVersionStatus;
  source_key: string | null;
  source_size_bytes: string | null;
  source_content_type: string | null;
  renditions_prefix: string | null;
  media_prefix: string | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  has_audio: boolean | null;
  /** Encrypted renditions in the media bucket. */
  renditions: PackagedRendition[];
  /** Unencrypted renditions in the private bucket this version is packaged from. */
  clean_renditions: RenditionInput[];
  /** The sound tracks viewers can choose from, or none when there is no choice. */
  audio_tracks: PackagedAudio[];
  clean_audio_tracks: AudioInput[];
  /** How workers share the encoding of a long source. The worker defines what is in it. */
  encoding_plan: unknown;
  poster_webp_key: string | null;
  poster_jpeg_key: string | null;
  previews_key: string | null;
  progress: number;
  error_code: string | null;
  error_message: string | null;
  ready_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ContentKeyRow {
  id: string;
  library_id: string;
  video_id: string;
  video_version_id: string;
  key_index: number;
  segment_start: number;
  segment_end: number | null;
  wrapped_key: string;
  algorithm: ContentKeyAlgorithm;
  created_at: Date;
}

export interface UploadRow {
  id: string;
  library_id: string;
  video_id: string;
  video_version_id: string | null;
  s3_upload_id: string;
  object_key: string;
  filename: string;
  content_type: string;
  file_size_bytes: string;
  part_size_bytes: number;
  part_count: number;
  status: UploadStatus;
  /** Until when a TUS client writes to it alone. */
  locked_until: Date | null;
  last_activity_at: Date;
  completed_at: Date | null;
  aborted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface PlaybackSessionRow {
  id: string;
  library_id: string;
  video_id: string;
  video_version_id: string;
  viewer_id: string;
  token_hash: string;
  watermark_text: string | null;
  origin: string | null;
  session_key_wrapped: string | null;
  ip_address: string | null;
  user_agent: string | null;
  /** Whether the player reports that it is still open. */
  heartbeat: boolean;
  last_seen_at: Date;
  key_window_started_at: Date;
  key_window_count: number;
  /** Someone who tries a video in the dashboard. It does not count. */
  is_preview: boolean;
  /** When it got its first key. */
  viewed_at: Date | null;
  watched_seconds: number;
  loaded_bytes: number;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export interface AuditLogRow {
  id: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  actor_name: string;
  action: AuditAction;
  library_id: string | null;
  library_name: string | null;
  target_id: string | null;
  target_name: string | null;
  details: Record<string, unknown>;
  ip_address: string | null;
  created_at: Date;
}

export interface JobRow {
  id: string;
  video_id: string;
  version: number;
  queue: JobQueueName;
  pg_boss_job_id: string | null;
  status: JobStatus;
  progress: number;
  attempts: number;
  max_attempts: number;
  priority: number;
  error_code: string | null;
  error_message: string | null;
  staging_prefix: string | null;
  worker_id: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface WebhookDeliveryRow {
  id: string;
  library_id: string;
  video_id: string | null;
  webhook_id: string;
  event: WebhookEvent;
  target_url: string;
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  attempt_count: number;
  last_status_code: number | null;
  last_error: string | null;
  first_attempt_at: Date | null;
  last_attempt_at: Date | null;
  delivered_at: Date | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}
