import {
  ApiKeyScopeSchema,
  AuditActionSchema,
  InvitationKindSchema,
  LibraryRoleSchema,
  normalizeLanguage,
  RenditionNameSchema,
  RoleSchema,
  UploadStatusSchema,
  VideoStatusSchema,
  WebhookDeliveryStatusSchema,
  WebhookEventSchema,
} from "@open-vod/core";
import { z } from "zod";

// Everything the API reads and sends. The routes check requests with these schemas and are
// compiled against the types of the answers. The OpenAPI document, the types of the SDK and the
// API reference are generated from them: run `pnpm generate` after a change.
//
// `id` is the name of the type there. Descriptions are read by people who use the API.

const id = z.uuid();
const time = z.iso.datetime();
const toDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const count = z.number().int().min(0);

// --- Words ---

export const Role = RoleSchema.meta({
  id: "Role",
  description:
    "Owners and editors have that role in every library, members only where they are given one.",
});
export const LibraryRole = LibraryRoleSchema.meta({ id: "LibraryRole" });
export const LibraryRoles = z.record(z.string(), LibraryRole).meta({
  id: "LibraryRoles",
  description: "Short name of a library to the role in it.",
});
export const ApiKeyScope = ApiKeyScopeSchema.meta({
  id: "ApiKeyScope",
  description: "`full` manages videos; `playback` can only create playback sessions.",
});
export const VideoStatus = VideoStatusSchema.meta({ id: "VideoStatus" });
export const UploadStatus = UploadStatusSchema.meta({ id: "UploadStatus" });
export const LinkKind = InvitationKindSchema.meta({ id: "LinkKind" });
export const AuditAction = AuditActionSchema.meta({ id: "AuditAction" });
export const RenditionName = RenditionNameSchema.meta({
  id: "RenditionName",
  description: "The renditions a library can choose from.",
});
export const WebhookEventType = WebhookEventSchema.meta({ id: "WebhookEventType" });
export const ProcessingPriority = z.enum(["interactive", "normal", "bulk"]).meta({
  id: "ProcessingPriority",
  description: "People waiting in front of a screen come first, bulk imports last.",
});

export const ErrorInfo = z
  .object({
    code: z.string().meta({ description: "Stable, so programs can act on it." }),
    message: z.string().meta({ description: "For people. It may change." }),
  })
  .meta({ id: "ErrorInfo" });

// --- People ---

export const User = z
  .object({
    id,
    email: z.string(),
    name: z.string().nullable(),
    role: Role,
    libraryRoles: LibraryRoles.meta({
      description: "Adds to `role`: whichever is stronger counts.",
    }),
    roleManagedBy: z.string().nullable().meta({
      description:
        "Name of the identity provider that decides the role, or null when owners set it.",
    }),
    hasPassword: z.boolean(),
    twoFactorEnabled: z.boolean().meta({
      description:
        "Whether signing in with the password also needs a code from an authenticator app.",
    }),
    lastSignInAt: time.nullable(),
    createdAt: time,
  })
  .meta({ id: "User" });

export const SignInResult = z
  .union([
    z.object({ user: User }),
    z.object({ twoFactor: z.enum(["code", "setup"]), ticket: z.string() }),
  ])
  .meta({
    id: "SignInResult",
    description:
      "What comes after the right password. With `twoFactor` nobody is signed in yet: `code` asks " +
      "for a code from the authenticator app, `setup` means that the person must set one up first.",
  });

export const TwoFactorSetup = z
  .object({
    secret: z.string().meta({ description: "To type into the app by hand." }),
    uri: z.string().meta({ description: "To show as a QR code." }),
  })
  .meta({ id: "TwoFactorSetup" });

export const SignInProvider = z
  .object({
    name: z.string(),
    driver: z.string(),
    label: z.string(),
    icon: z.string().nullable(),
    signInUrl: z.string(),
  })
  .meta({ id: "SignInProvider" });

export const SignInOptions = z
  .object({
    local: z.boolean().meta({
      description: "Whether people can sign in with an email and a password.",
    }),
    passwordResetByEmail: z.boolean().meta({
      description: "Whether a forgotten password can be replaced through a mail.",
    }),
    providers: z.array(SignInProvider),
    needsFirstOwner: z.boolean(),
    firstOwnerFromProvider: z.boolean().meta({
      description: "Whether a provider's role mapping can make someone the first owner.",
    }),
  })
  .meta({ id: "SignInOptions" });

export const LinkInfo = z
  .object({ kind: LinkKind, email: z.string(), role: Role, expiresAt: time })
  .meta({ id: "LinkInfo" });

export const Invitation = z
  .object({ id, email: z.string(), role: Role, expiresAt: time, createdAt: time })
  .meta({ id: "Invitation" });

const password = z.string().max(1000);
const ticket = z.string().min(1).max(1000);
const code = z.string().min(1).max(100).meta({
  description: "From the authenticator app, or a recovery code.",
});
const linkToken = z.string().min(1).max(200).meta({
  description: "What follows the # in the link.",
});

export const Credentials = z
  .object({ email: z.string().max(320), password })
  .meta({ id: "Credentials" });
export const CurrentPassword = z
  .object({ currentPassword: password })
  .meta({ id: "CurrentPassword" });
export const PasswordChange = z
  .object({ currentPassword: password, newPassword: password })
  .meta({ id: "PasswordChange" });
export const TwoFactorCode = z.object({ ticket, code }).meta({ id: "TwoFactorCode" });
export const TwoFactorSetupRequest = z
  .union([z.object({ ticket }), z.object({ currentPassword: password })])
  .meta({
    id: "TwoFactorSetupRequest",
    description: "The ticket of a sign-in that asks for it, or else the current password.",
  });
export const TwoFactorConfirmation = z
  .object({ ticket: ticket.optional(), code })
  .meta({ id: "TwoFactorConfirmation" });
export const LinkToken = z.object({ token: linkToken }).meta({ id: "LinkToken" });
export const InvitationAnswer = z
  .object({ token: linkToken, password, name: z.string().trim().max(200).optional() })
  .meta({ id: "InvitationAnswer" });
export const PasswordResetRequest = z
  .object({ email: z.string().trim().min(1).max(320) })
  .meta({ id: "PasswordResetRequest" });
export const PasswordReset = z
  .object({ token: linkToken, password })
  .meta({ id: "PasswordReset" });

export const NewUser = z
  .object({ email: z.email().max(320), role: Role, libraryRoles: LibraryRoles.default({}) })
  .meta({ id: "NewUser" });
export const UserChanges = z
  .object({
    role: Role,
    libraryRoles: LibraryRoles.optional().meta({
      description: "Replaces all of them. Left out, they stay.",
    }),
  })
  .meta({ id: "UserChanges" });

// --- Instance ---

const requireTwoFactor = z.boolean().meta({
  description:
    "Everyone who signs in with a password must also use two-factor authentication.",
});
export const InstanceSettings = z.object({ requireTwoFactor }).meta({ id: "InstanceSettings" });
export const InstanceChanges = z
  .object({ requireTwoFactor: requireTwoFactor.optional() })
  .meta({ id: "InstanceChanges" });

export const ApiKey = z
  .object({
    id,
    name: z.string(),
    scope: ApiKeyScope,
    prefix: z.string().meta({
      description:
        "The first characters of the key, to recognise it. The key itself is shown only once.",
    }),
    lastUsedAt: time.nullable(),
    expiresAt: time.nullable(),
    revokedAt: time.nullable(),
    createdAt: time,
  })
  .meta({ id: "ApiKey" });

export const NewApiKey = z
  .object({
    name: z.string().trim().min(1).max(200),
    scope: ApiKeyScope,
    expiresAt: z.iso.datetime({ offset: true }).nullish(),
  })
  .meta({ id: "NewApiKey" });

export const AuditEntry = z
  .object({
    id,
    actor: z
      .object({
        type: z.enum(["user", "api_key", "operator", "unknown"]),
        id: z.string().nullable(),
        name: z.string(),
      })
      .meta({
        description: "`operator` is someone on the server, `unknown` someone who did not get in.",
      }),
    action: AuditAction,
    library: z.object({ id, name: z.string() }).nullable(),
    target: z
      .object({ id: z.string().nullable(), name: z.string() })
      .nullable()
      .meta({ description: "What it was done to." }),
    details: z.record(z.string(), z.unknown()),
    ipAddress: z.string().nullable(),
    createdAt: time,
  })
  .meta({ id: "AuditEntry" });

const nextCursor = z.string().nullable().meta({
  description: "Pass it as `cursor` to get the next page. Null on the last one.",
});
const pageQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional().meta({ description: "`nextCursor` of the page before." }),
};

export const AuditPage = z
  .object({ entries: z.array(AuditEntry), nextCursor })
  .meta({ id: "AuditPage" });
export const AuditFilter = z
  .object({
    person: z.string().trim().min(1).max(320).optional().meta({
      description: "Part of the name of who did it, or of what it was done to.",
    }),
    action: AuditAction.optional(),
    from: toDate.optional(),
    to: toDate.optional().meta({ description: "Exclusive." }),
    ...pageQuery,
  })
  .meta({ id: "AuditFilter" });

// --- Analytics ---

const day = z.iso.date();
const watchStats = {
  views: count.meta({ description: "Sessions that started to play." }),
  watchedSeconds: z.number().meta({ description: "Playing time, without the pauses." }),
  loadedBytes: z.number().meta({ description: "Video data that players loaded." }),
};
const period = {
  from: day.optional().meta({ description: "A day in UTC. 29 days before `to` when left out." }),
  to: day.optional().meta({ description: "Included. Today when left out." }),
};

export const WatchStats = z.object(watchStats).meta({ id: "WatchStats" });
export const DailyStats = z.object({ day, ...watchStats }).meta({ id: "DailyStats" });
export const VideoStats = z.object({ id, title: z.string(), ...watchStats }).meta({
  id: "VideoStats",
});
export const VideoAnalytics = z
  .object({ from: day, to: day, totals: WatchStats, days: z.array(DailyStats) })
  .meta({ id: "VideoAnalytics" });
export const LibraryAnalytics = VideoAnalytics.extend({
  totals: WatchStats.meta({ description: "Deleted videos are included." }),
  videos: z.array(VideoStats).meta({ description: "Those with the highest numbers." }),
}).meta({ id: "LibraryAnalytics" });
export const AnalyticsFilter = z.object(period).meta({ id: "AnalyticsFilter" });
export const LibraryAnalyticsFilter = z
  .object({
    ...period,
    sort: z.enum(["views", "watchedSeconds", "loadedBytes"]).default("views").meta({
      description: "Which videos come first.",
    }),
    limit: z.coerce.number().int().min(1).max(100).default(20).meta({
      description: "How many videos.",
    }),
  })
  .meta({ id: "LibraryAnalyticsFilter" });

// --- Library ---

const libraryName = z.string().trim().min(1).max(200);
const accentColorDescription =
  'The colour of the player\'s controls, such as "#d92d20", or null for open-vod\'s own.';
const sessionLimitDescription =
  "How many sessions one viewer may have at the same time, or null for no limit.";
const allowedOriginsDescription =
  'Sites that may embed the player, for example "https://learn.example.com".';
const strictModeDescription =
  "Whether keys only work in open-vod's own player, or in an app that unwraps them.";
const renditionsDescription = "What new uploads are encoded into, never larger than the source.";

export const Library = z
  .object({
    id,
    name: z.string(),
    slug: z.string().meta({ description: "The short name in embed codes. It never changes." }),
    allowedOrigins: z.array(z.string()).meta({ description: allowedOriginsDescription }),
    watermarkEnabled: z.boolean(),
    strictMode: z.boolean().meta({ description: strictModeDescription }),
    renditions: z.array(RenditionName).meta({ description: renditionsDescription }),
    maxConcurrentSessions: count.nullable().meta({ description: sessionLimitDescription }),
    accentColor: z.string().nullable().meta({ description: accentColorDescription }),
    logoUrl: z.string().nullable(),
    createdAt: time,
    updatedAt: time,
  })
  .meta({ id: "Library" });

export const LibraryUsage = z
  .object({
    videos: count.meta({ description: "In every status. Deleted videos do not count." }),
    sourceBytes: count.meta({
      description:
        "Size of the source files of these videos, with those that were replaced. What open-vod makes from them takes more space.",
    }),
  })
  .meta({ id: "LibraryUsage" });

export const NewLibrary = z
  .object({
    name: libraryName,
    slug: z.string().trim().optional().meta({
      description:
        'a-z, 0-9 and hyphens. Made from the name when left out: "Internal training" becomes "internal-training".',
    }),
  })
  .meta({ id: "NewLibrary" });

export const LibraryChanges = z
  .object({
    name: libraryName.optional(),
    allowedOrigins: z
      .array(z.string().max(300))
      .max(100)
      .optional()
      .meta({ description: allowedOriginsDescription }),
    watermarkEnabled: z.boolean().optional(),
    strictMode: z.boolean().optional().meta({ description: strictModeDescription }),
    renditions: z
      .array(RenditionName)
      .min(1)
      .optional()
      .meta({ description: renditionsDescription }),
    maxConcurrentSessions: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .nullable()
      .optional()
      .meta({ description: sessionLimitDescription }),
    accentColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'must be a colour such as "#d92d20"')
      .toLowerCase()
      .nullable()
      .optional()
      .meta({ description: accentColorDescription }),
  })
  .meta({ id: "LibraryChanges" });

export const EmbedSecret = z
  .object({ kid: z.string(), secret: z.string(), createdAt: z.string() })
  .meta({ id: "EmbedSecret" });
export const NewEmbedSecret = z
  .object({
    kid: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use at most 64 letters, digits, _ and -")
      .optional()
      .meta({ description: "Its name in the tokens. Made up when left out." }),
  })
  .meta({ id: "NewEmbedSecret" });

const webhookUrl = z.string().trim().max(2000).nullable().meta({
  description: "Where events are sent, or null while the webhook is off.",
});
export const Webhook = z.object({ url: webhookUrl }).meta({ id: "Webhook" });

export const WebhookDelivery = z
  .object({
    id: z.string().meta({ description: "The same as in the header `webhook-id`." }),
    event: WebhookEventType,
    videoId: id.nullable(),
    status: WebhookDeliveryStatusSchema.meta({
      description: '"failed" is tried again, "exhausted" is not.',
    }),
    attempts: count,
    lastStatusCode: z.number().int().nullable(),
    lastError: z.string().nullable(),
    createdAt: time,
    lastAttemptAt: time.nullable(),
  })
  .meta({ id: "WebhookDelivery" });
export const DeliveryFilter = z
  .object({ limit: z.coerce.number().int().min(1).max(100).default(20) })
  .meta({ id: "DeliveryFilter" });

export const WebhookEvent = z
  .object({
    type: WebhookEventType,
    timestamp: time,
    data: z.object({
      library: z.string().meta({ description: "Short name of the library." }),
      video: z.object({
        id,
        externalId: z.string().nullable(),
        title: z.string(),
        status: VideoStatus.meta({
          description: 'Stays "ready" while a new version of a video that already plays is made.',
        }),
        version: count.nullable().meta({
          description:
            "The version this is about, or null when it is about the video as a whole.",
        }),
        durationSeconds: z.number().nullable(),
        error: ErrorInfo.nullable(),
      }),
    }),
  })
  .meta({ id: "WebhookEvent", description: "The body of a webhook." });

export const Collection = z
  .object({
    id,
    name: z.string(),
    parentId: id.nullable(),
    videoCount: count.optional().meta({ description: "Only in the list of collections." }),
    createdAt: time,
    updatedAt: time,
  })
  .meta({ id: "Collection" });
export const NewCollection = z
  .object({ name: libraryName, parentId: z.uuid().nullish() })
  .meta({ id: "NewCollection" });
export const CollectionChanges = z
  .object({ name: libraryName.optional(), parentId: z.uuid().nullable().optional() })
  .meta({ id: "CollectionChanges" });
export const CollectionRemoval = z
  .object({
    contents: z.enum(["move_up"]).optional().meta({
      description:
        "`move_up` moves its videos and sub-collections to where the collection was. Without it, only an empty collection can be deleted.",
    }),
  })
  .meta({ id: "CollectionRemoval" });

// --- Uploads ---

export const UploadPart = z
  .object({ partNumber: count, etag: z.string(), size: count })
  .meta({ id: "UploadPart" });

export const Upload = z
  .object({
    id,
    videoId: id,
    status: UploadStatus,
    filename: z.string(),
    contentType: z.string(),
    fileSize: count,
    partSize: count.meta({ description: "Every part has this size, except the last one." }),
    partCount: count,
    parts: z.array(UploadPart).optional().meta({
      description:
        "Parts that are in storage. Only when a single open upload is requested.",
    }),
    remainingPartNumbers: z.array(count).optional(),
    createdAt: time,
    updatedAt: time,
  })
  .meta({ id: "Upload" });

export const NewUpload = z
  .object({
    filename: z.string().trim().min(1).max(500),
    fileSize: z.number().int().positive().meta({ description: "Bytes." }),
    contentType: z.string().trim().max(200).optional(),
  })
  .meta({ id: "NewUpload" });

export const PartUrl = z
  .object({
    partNumber: count,
    url: z.string().meta({ description: "Send the bytes of the part here with PUT." }),
    expiresAt: time,
  })
  .meta({ id: "PartUrl" });
export const PartUrlRequest = z
  .object({
    partNumbers: z
      .array(z.number().int().positive())
      .min(1)
      .max(100)
      .meta({ description: "Starting at 1." }),
    network: z.enum(["public", "internal"]).default("public").meta({
      description:
        '"internal" gives addresses for programs next to the storage, in the server\'s own network.',
    }),
  })
  .meta({ id: "PartUrlRequest" });
export const UploadCompletion = z
  .object({
    parts: z
      .array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1) }))
      .max(10_000)
      .optional()
      .meta({ description: "What you believe to have uploaded, to compare with the storage." }),
    priority: ProcessingPriority.optional(),
  })
  .meta({ id: "UploadCompletion" });
export const VideoImport = z
  .object({
    url: z.string().trim().max(8000).meta({ description: "An http(s) address." }),
    priority: ProcessingPriority.optional(),
  })
  .meta({ id: "VideoImport" });

// --- Videos ---

export const VideoVersion = z
  .object({
    version: count,
    status: z.enum(["uploaded", "processing", "ready", "failed"]),
    progress: z.number().meta({ description: "0 to 100." }),
    error: ErrorInfo.nullable(),
    createdAt: time,
    readyAt: time.nullable(),
  })
  .meta({ id: "VideoVersion" });
export const Rendition = z
  .object({ name: z.string(), width: count, height: count, averageBandwidth: z.number() })
  .meta({ id: "Rendition" });
export const PosterUrls = z
  .object({ webp: z.string(), jpeg: z.string() })
  .meta({ id: "PosterUrls" });
export const Chapter = z
  .object({
    start: z.number().min(0).max(1_000_000).meta({
      description: "Seconds from the beginning of the video.",
    }),
    title: z.string().trim().min(1).max(200),
  })
  .meta({ id: "Chapter" });

const captionTrack = {
  language: z.string().meta({ description: "BCP 47, such as `en` or `pt-BR`." }),
  label: z.string().meta({ description: "What viewers see in the menu." }),
};
export const CaptionTrack = z.object(captionTrack).meta({ id: "CaptionTrack" });
export const Captions = z
  .object({ ...captionTrack, content: z.string().meta({ description: "WebVTT." }) })
  .meta({ id: "Captions" });
export const PlayableCaptions = z
  .object({ ...captionTrack, url: z.string() })
  .meta({ id: "PlayableCaptions" });
export const NewCaptions = z
  .object({
    content: z.string().meta({ description: "WebVTT or SubRip (.srt), which is converted." }),
    label: z.string().trim().min(1).max(100).optional().meta({
      description: "The name of the language in that language by default.",
    }),
  })
  .meta({ id: "NewCaptions" });

export const AudioTrack = z
  .object({
    language: z.string().nullable().meta({
      description: "BCP 47, or null when the source file does not say.",
    }),
    label: z.string().meta({ description: "What viewers see in the menu." }),
  })
  .meta({ id: "AudioTrack" });

export const Video = z
  .object({
    id,
    title: z.string(),
    titles: z.record(z.string(), z.string()).meta({
      description: "The title in other languages, by BCP 47 tag.",
    }),
    status: VideoStatus,
    progress: z.number().meta({
      description: "0 to 100 over the whole processing of a video that is not playable yet.",
    }),
    error: ErrorInfo.nullable(),
    collectionId: id.nullable(),
    externalId: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    chapters: z.array(Chapter).meta({ description: "In order of their start." }),
    captions: z.array(CaptionTrack),
    audioTracks: z.array(AudioTrack).meta({
      description: "The sound tracks viewers can choose from, the usual one first. Empty when there is one.",
    }),
    durationSeconds: z.number().nullable(),
    width: count.nullable(),
    height: count.nullable(),
    version: count.nullable().meta({
      description: "The version viewers get, or null while there is nothing to play.",
    }),
    latestVersion: VideoVersion.nullable(),
    renditions: z.array(Rendition),
    posterUrl: PosterUrls.nullable(),
    embed: z.object({ url: z.string(), html: z.string() }).meta({
      description:
        "The embed URL without a token, and an iframe with the placeholder `{token}`.",
    }),
    upload: Upload.nullable().meta({ description: "The upload that is still open, if any." }),
    createdAt: time,
    updatedAt: time,
  })
  .meta({ id: "Video" });

const title = z.string().trim().min(1).max(500);
const titles = z
  .record(z.string(), title)
  .refine(
    (value) => Object.keys(value).every((language) => normalizeLanguage(language) !== null),
    'must have languages such as "en" or "pt-BR" as names',
  )
  .refine((value) => Object.keys(value).length <= 50, "must be at most 50 languages")
  .transform((value) =>
    Object.fromEntries(
      Object.entries(value).map(([language, text]) => [normalizeLanguage(language) ?? language, text]),
    ),
  )
  .optional()
  .meta({
    description:
      "The title in other languages, by BCP 47 tag. Viewers of any other language see `title`. Replaces all of them.",
  });
const externalId = z.string().trim().min(1).max(255);
const externalIdDescription = "Your own ID for the video, unique in the library.";
const metadata = z
  .record(z.string().max(100), z.unknown())
  .refine((value) => JSON.stringify(value).length <= 16_384, "must be at most 16 KiB of JSON")
  .optional()
  .meta({ description: "Whatever you like, at most 16 KiB of JSON." });
const chapters = z
  .array(Chapter)
  .max(500)
  .transform((list) => list.sort((a, b) => a.start - b.start))
  .refine(
    (list) => list.every(({ start }, index) => start !== list[index - 1]?.start),
    "must not begin at the same time",
  )
  .optional()
  .meta({ description: "Replaces all chapters." });

export const NewVideo = z
  .object({
    title,
    titles,
    collectionId: z.uuid().nullish(),
    externalId: externalId.nullish().meta({ description: externalIdDescription }),
    metadata,
    chapters,
  })
  .meta({ id: "NewVideo" });
export const VideoChanges = z
  .object({
    title: title.optional(),
    titles,
    collectionId: z.uuid().nullable().optional(),
    externalId: externalId.nullable().optional().meta({ description: externalIdDescription }),
    metadata,
    chapters,
  })
  .meta({ id: "VideoChanges" });
export const VideoFilter = z
  .object({
    status: VideoStatusSchema.exclude(["deleted"]).optional(),
    q: z.string().max(200).optional().meta({
      description: "Words from the title in any language, with or without diacritics.",
    }),
    collectionId: z.union([z.uuid(), z.literal("none")]).optional().meta({
      description: 'The ID of a collection, or "none" for videos outside every collection.',
    }),
    externalId: externalId.optional(),
    ...pageQuery,
  })
  .meta({ id: "VideoFilter" });
export const VideoPage = z
  .object({ videos: z.array(Video), nextCursor })
  .meta({ id: "VideoPage" });

// --- Playback ---

export const PlaybackSession = z
  .object({
    id,
    videoId: id,
    version: count,
    viewerId: z.string(),
    watermark: z.string().nullable(),
    token: z.string(),
    manifestUrl: z.string().meta({
      description: "Hand this to any HLS player, unless the library uses strict mode.",
    }),
    keySecret: z.string().nullable().meta({
      description:
        "In strict mode: what your app needs to unwrap the keys, in Base64. Otherwise null.",
    }),
    captions: z.array(PlayableCaptions).meta({
      description: "WebVTT files to add to your player.",
    }),
    expiresAt: time,
  })
  .meta({ id: "PlaybackSession" });
export const NewPlaybackSession = z
  .object({
    viewerId: z.string().trim().min(1).max(255).meta({
      description: "The viewer's ID in your own system.",
    }),
    watermark: z.string().max(200).optional(),
    expiresIn: z.number().int().positive().optional().meta({
      description: "Seconds, one hour by default.",
    }),
  })
  .meta({ id: "NewPlaybackSession" });
export const Preview = z
  .object({
    url: z.string().meta({
      description:
        "Embed URL for the dashboard, with a token in the name of the person who asked.",
    }),
    expiresAt: time,
  })
  .meta({ id: "Preview" });

const sessionToken = z.string().min(1).max(200);
export const PlayerSessionRequest = z
  .object({
    library: z.string().min(1).max(100).meta({ description: "Short name or ID." }),
    video: z.string().min(1).max(100),
    token: z.string().max(4000).default("").meta({ description: "The embed token." }),
    embedOrigin: z.string().max(300).optional().meta({
      description: "Origin of the page around the player, as far as the browser tells it.",
    }),
  })
  .meta({ id: "PlayerSessionRequest" });
export const PlayerSession = z
  .object({
    sessionId: id,
    sessionToken: z.string(),
    keySecret: z.string().nullable(),
    manifestUrl: z.string(),
    segmentQuery: z.string().nullable().meta({
      description:
        "The signature in the query of every segment, or null when the CDN asks for none.",
    }),
    previewsUrl: z.string().nullable().meta({
      description: "WebVTT that maps times to small pictures, or null while there are none.",
    }),
    captions: z.array(PlayableCaptions),
    expiresAt: time,
    viewerId: z.string(),
    watermark: z.string().nullable(),
    heartbeatSeconds: z.number().nullable().meta({
      description:
        "How often to report that the player is still open, or null when nobody counts.",
    }),
    theme: z.object({ accentColor: z.string().nullable(), logoUrl: z.string().nullable() }),
    video: z.object({
      id,
      title: z.string(),
      titles: z.record(z.string(), z.string()),
      chapters: z.array(Chapter),
      durationSeconds: z.number().nullable(),
      width: count.nullable(),
      height: count.nullable(),
      posterUrl: PosterUrls.nullable(),
    }),
  })
  .meta({ id: "PlayerSession" });
export const PlayerSessionRenewal = z
  .object({ sessionToken, video: z.uuid(), token: z.string().min(1).max(4000) })
  .meta({ id: "PlayerSessionRenewal" });
export const PlayerHeartbeat = z
  .object({ sessionToken, video: z.uuid() })
  .meta({ id: "PlayerHeartbeat" });
export const PlayerProgress = z
  .object({
    sessionToken,
    video: z.uuid(),
    watchedSeconds: z.number().min(0).meta({
      description: "How long the video has played in this session, without the pauses.",
    }),
    loadedBytes: z.number().min(0).nullable().meta({
      description: "How much of the video was loaded in this session, or null for an estimate.",
    }),
    height: count.nullable().meta({
      description: "The height of the picture on screen. It makes the estimate better.",
    }),
  })
  .meta({ id: "PlayerProgress" });
export const PlayerGoodbye = z.object({ sessionToken }).meta({ id: "PlayerGoodbye" });
