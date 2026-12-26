import {
  type ApiKeyRow,
  type AppEnv,
  type AuditLogRow,
  type CdnClient,
  type CollectionRow,
  type InvitationRow,
  type LibraryRoleRow,
  type LibraryRow,
  type Role,
  RenditionNameSchema,
  type UploadedPart,
  type UploadRow,
  type UserRow,
  type VideoRow,
  type VideoVersionRow,
  type WebhookDeliveryRow,
} from "@open-vod/core";
import type {
  ApiKey,
  AuditEntry,
  CaptionTrack,
  Collection,
  Invitation,
  Library,
  PosterUrls,
  Upload,
  User,
  Video,
  WebhookDelivery,
} from "@open-vod/sdk";

// The return types come from the SDK, so the client and the server cannot drift apart.

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;

/** For the audit log, such as "member (training: editor)". */
export function describeAccess(role: Role, libraryRoles: User["libraryRoles"]): string {
  const extra = Object.entries(libraryRoles)
    .map(([slug, libraryRole]) => `${slug}: ${libraryRole}`)
    .sort();
  return extra.length > 0 ? `${role} (${extra.join(", ")})` : role;
}

export function libraryRolesResource(roles: readonly LibraryRoleRow[]): User["libraryRoles"] {
  return Object.fromEntries(roles.map(({ library_slug, role }) => [library_slug, role]));
}

export function userResource(user: UserRow, libraryRoles: readonly LibraryRoleRow[]): User {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    libraryRoles: libraryRolesResource(libraryRoles),
    roleManagedBy: user.role_managed_by,
    hasPassword: user.password_hash !== null,
    twoFactorEnabled: user.totp_enabled,
    lastSignInAt: iso(user.last_sign_in_at),
    createdAt: user.created_at.toISOString(),
  };
}

export function invitationResource(invitation: InvitationRow): Invitation {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expires_at.toISOString(),
    createdAt: invitation.created_at.toISOString(),
  };
}

export function apiKeyResource(key: ApiKeyRow): ApiKey {
  return {
    id: key.id,
    name: key.name,
    scope: key.scope,
    prefix: key.key_prefix,
    lastUsedAt: iso(key.last_used_at),
    expiresAt: iso(key.expires_at),
    revokedAt: iso(key.revoked_at),
    createdAt: key.created_at.toISOString(),
  };
}

export function auditEntryResource(entry: AuditLogRow): AuditEntry {
  return {
    id: entry.id,
    actor: { type: entry.actor_type, id: entry.actor_id, name: entry.actor_name },
    action: entry.action,
    library: entry.library_id ? { id: entry.library_id, name: entry.library_name ?? "" } : null,
    target:
      entry.target_name !== null ? { id: entry.target_id, name: entry.target_name } : null,
    details: entry.details,
    ipAddress: entry.ip_address,
    createdAt: entry.created_at.toISOString(),
  };
}

export function webhookDeliveryResource(delivery: WebhookDeliveryRow): WebhookDelivery {
  return {
    id: delivery.webhook_id,
    event: delivery.event,
    videoId: delivery.video_id,
    status: delivery.status,
    attempts: delivery.attempt_count,
    lastStatusCode: delivery.last_status_code,
    lastError: delivery.last_error,
    createdAt: delivery.created_at.toISOString(),
    lastAttemptAt: delivery.last_attempt_at?.toISOString() ?? null,
  };
}

export function logoUrl(env: AppEnv, library: LibraryRow): string | null {
  const version = library.player_theme.logoVersion;
  return version ? `${env.PUBLIC_API_URL}/logos/${library.id}/${version}` : null;
}

export function libraryResource(library: LibraryRow, env: AppEnv): Library {
  return {
    id: library.id,
    name: library.name,
    slug: library.slug,
    allowedOrigins: library.allowed_origins,
    watermarkEnabled: library.watermark_enabled,
    strictMode: library.strict_mode,
    maxConcurrentSessions: library.max_concurrent_sessions,
    renditions: library.encoding_ladder ?? [...RenditionNameSchema.options],
    accentColor: library.player_theme.accentColor ?? null,
    logoUrl: logoUrl(env, library),
    createdAt: library.created_at.toISOString(),
    updatedAt: library.updated_at.toISOString(),
  };
}

export function collectionResource(
  collection: CollectionRow & { video_count?: number },
): Collection {
  return {
    id: collection.id,
    name: collection.name,
    parentId: collection.parent_id,
    ...(collection.video_count !== undefined ? { videoCount: collection.video_count } : {}),
    createdAt: collection.created_at.toISOString(),
    updatedAt: collection.updated_at.toISOString(),
  };
}

export function uploadResource(upload: UploadRow, parts?: readonly UploadedPart[]): Upload {
  const stored = parts?.map((part) => ({
    partNumber: part.partNumber,
    etag: part.etag,
    size: part.size,
  }));
  const storedNumbers = new Set(stored?.map((part) => part.partNumber));
  return {
    id: upload.id,
    videoId: upload.video_id,
    status: upload.status,
    filename: upload.filename,
    contentType: upload.content_type,
    fileSize: Number(upload.file_size_bytes),
    partSize: upload.part_size_bytes,
    partCount: upload.part_count,
    ...(stored
      ? {
          parts: stored,
          remainingPartNumbers: Array.from(
            { length: upload.part_count },
            (_, index) => index + 1,
          ).filter((partNumber) => !storedNumbers.has(partNumber)),
        }
      : {}),
    createdAt: upload.created_at.toISOString(),
    updatedAt: upload.updated_at.toISOString(),
  };
}

export interface VideoRowWithRelations extends VideoRow {
  library_slug: string;
  current_version: VideoVersionRow | null;
  latest_version: VideoVersionRow | null;
  open_upload: UploadRow | null;
  captions: CaptionTrack[];
}

export function embedUrl(env: AppEnv, librarySlug: string, videoId: string): string {
  return `${env.PUBLIC_PLAYER_URL}/embed/${encodeURIComponent(librarySlug)}/${videoId}`;
}

/** The iframe to paste into a page. `{token}` is replaced by the site's server for every viewer. */
export function embedHtml(url: string): string {
  return `<iframe src="${url}?token={token}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen height="600px" style="display: block; width: 100%; border: 0;"></iframe>`;
}

export function posterUrls(
  cdn: CdnClient,
  version: Pick<VideoVersionRow, "poster_webp_key" | "poster_jpeg_key"> | null,
): PosterUrls | null {
  if (!version?.poster_webp_key || !version.poster_jpeg_key) return null;
  return {
    webp: cdn.resolveUrl(version.poster_webp_key),
    jpeg: cdn.resolveUrl(version.poster_jpeg_key),
  };
}

export function videoResource(
  video: VideoRowWithRelations,
  env: AppEnv,
  cdn: CdnClient,
): Video {
  const { current_version: current, latest_version: latest } = video;
  const url = embedUrl(env, video.library_slug, video.id);
  return {
    id: video.id,
    title: video.title,
    titles: video.titles,
    status: video.status,
    progress: video.progress,
    error: video.error_code
      ? { code: video.error_code, message: video.error_message ?? video.error_code }
      : null,
    collectionId: video.collection_id,
    externalId: video.external_id,
    metadata: video.metadata,
    chapters: video.chapters,
    captions: video.captions,
    audioTracks: (current?.audio_tracks ?? []).map(({ language, label }) => ({ language, label })),
    durationSeconds: video.duration_seconds,
    width: video.width,
    height: video.height,
    version: current?.version ?? null,
    latestVersion: latest
      ? {
          version: latest.version,
          status: latest.status,
          progress: latest.progress,
          error: latest.error_code
            ? { code: latest.error_code, message: latest.error_message ?? latest.error_code }
            : null,
          createdAt: latest.created_at.toISOString(),
          readyAt: iso(latest.ready_at),
        }
      : null,
    renditions: (current?.renditions ?? []).map((rendition) => ({
      name: rendition.name,
      width: rendition.width,
      height: rendition.height,
      averageBandwidth: rendition.averageBandwidth,
    })),
    posterUrl: posterUrls(cdn, current ?? latest),
    embed: { url, html: embedHtml(url) },
    upload: video.open_upload ? uploadResource(video.open_upload) : null,
    createdAt: video.created_at.toISOString(),
    updatedAt: video.updated_at.toISOString(),
  };
}
