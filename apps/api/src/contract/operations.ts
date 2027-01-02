import { z } from "zod";
import * as s from "./schemas.js";

export type Access = "anyone" | "viewer" | "person" | "playback" | "editor" | "owner";

export interface Operation {
  method: "get" | "post" | "put" | "patch" | "delete";
  /** With parameters in the form of OpenAPI: "/v1/videos/{id}". */
  path: string;
  summary: string;
  description?: string;
  access: Access;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** Whether the body may be left out. */
  bodyOptional?: boolean;
  /** For bodies that are files. */
  bodyTypes?: readonly string[];
  /** 200 unless told otherwise. Without an answer it is 204. */
  status?: number;
  answer?: z.ZodType;
  /** The property of the answer that the SDK returns. */
  returns?: string;
  /** For answers that are not JSON. */
  answerType?: string;
}

const one = (name: string, schema: z.ZodType) => ({
  answer: z.object({ [name]: schema }),
  returns: name,
});
const token = z.object({
  token: z.string().meta({ description: "The token of a playback session." }),
});
const image = ["image/png", "image/jpeg", "image/webp"];

/**
 * Every operation of the API. The SDK has a method of the same name for those in groups that do
 * not start with an underscore.
 */
export const operations: Record<string, Record<string, Operation>> = {
  videos: {
    list: {
      method: "get",
      path: "/v1/videos",
      summary: "List videos, newest first",
      access: "editor",
      query: s.VideoFilter,
      answer: s.VideoPage,
    },
    create: {
      method: "post",
      path: "/v1/videos",
      summary: "Create a video, without a file yet",
      access: "editor",
      body: s.NewVideo,
      status: 201,
      ...one("video", s.Video),
    },
    get: {
      method: "get",
      path: "/v1/videos/{id}",
      summary: "Get a video",
      access: "editor",
      ...one("video", s.Video),
    },
    update: {
      method: "patch",
      path: "/v1/videos/{id}",
      summary: "Change what is said about a video",
      access: "editor",
      body: s.VideoChanges,
      ...one("video", s.Video),
    },
    remove: {
      method: "delete",
      path: "/v1/videos/{id}",
      summary: "Delete a video",
      description: "Playback stops at once. The files are removed later.",
      access: "editor",
    },
    captions: {
      method: "get",
      path: "/v1/videos/{id}/captions/{language}",
      summary: "Get the captions in a language",
      access: "editor",
      ...one("captions", s.Captions),
    },
    setCaptions: {
      method: "put",
      path: "/v1/videos/{id}/captions/{language}",
      summary: "Add captions in a language, or replace them",
      access: "editor",
      body: s.NewCaptions,
      ...one("captions", s.CaptionTrack),
    },
    removeCaptions: {
      method: "delete",
      path: "/v1/videos/{id}/captions/{language}",
      summary: "Delete the captions in a language",
      access: "editor",
    },
    importFrom: {
      method: "post",
      path: "/v1/videos/{id}/import",
      summary: "Have the server fetch the file from an address, instead of an upload",
      access: "editor",
      body: s.VideoImport,
      status: 202,
      ...one("video", s.Video),
    },
    retry: {
      method: "post",
      path: "/v1/videos/{id}/retry",
      summary: "Run the processing stage that failed again",
      access: "editor",
      status: 202,
      ...one("video", s.Video),
    },
    repackage: {
      method: "post",
      path: "/v1/videos/{id}/repackage",
      summary: "Build the encrypted files again with new keys, without encoding anything",
      access: "editor",
      status: 202,
      ...one("video", s.Video),
    },
    createPlaybackSession: {
      method: "post",
      path: "/v1/videos/{id}/playback-sessions",
      summary: "Let a viewer play a video in a native app or another player",
      access: "playback",
      body: s.NewPlaybackSession,
      status: 201,
      ...one("session", s.PlaybackSession),
    },
    analytics: {
      method: "get",
      path: "/v1/videos/{id}/analytics",
      summary: "Get views, watch time and data of a video, for each day",
      description: "At most 366 days at once.",
      access: "editor",
      query: s.AnalyticsFilter,
      ...one("analytics", s.VideoAnalytics),
    },
    preview: {
      method: "post",
      path: "/v1/videos/{id}/preview",
      summary: "Get an address for the dashboard's preview",
      access: "person",
      answer: s.Preview,
    },
  },

  uploads: {
    open: {
      method: "post",
      path: "/v1/videos/{id}/uploads",
      summary: "Start the upload of a file for a video",
      description: "On a video that has a file, this replaces it.",
      access: "editor",
      body: s.NewUpload,
      status: 201,
      ...one("upload", s.Upload),
    },
    get: {
      method: "get",
      path: "/v1/uploads/{id}",
      summary: "Get an upload, to continue it",
      access: "editor",
      ...one("upload", s.Upload),
    },
    signParts: {
      method: "post",
      path: "/v1/uploads/{id}/parts",
      summary: "Get the addresses to send parts to",
      description: "At most 100 parts at once. The addresses work for one hour.",
      access: "editor",
      body: s.PartUrlRequest,
      ...one("parts", z.array(s.PartUrl)),
    },
    complete: {
      method: "post",
      path: "/v1/uploads/{id}/complete",
      summary: "Finish an upload and start processing",
      access: "editor",
      body: s.UploadCompletion,
      bodyOptional: true,
      ...one("video", s.Video),
    },
    abort: {
      method: "delete",
      path: "/v1/uploads/{id}",
      summary: "Cancel an upload",
      access: "editor",
    },
  },

  playbackSessions: {
    revoke: {
      method: "delete",
      path: "/v1/playback-sessions/{id}",
      summary: "End a playback session at its next key request",
      access: "editor",
    },
  },

  collections: {
    list: {
      method: "get",
      path: "/v1/collections",
      summary: "List collections",
      access: "editor",
      ...one("collections", z.array(s.Collection)),
    },
    create: {
      method: "post",
      path: "/v1/collections",
      summary: "Create a collection",
      access: "editor",
      body: s.NewCollection,
      status: 201,
      ...one("collection", s.Collection),
    },
    update: {
      method: "patch",
      path: "/v1/collections/{id}",
      summary: "Rename or move a collection",
      access: "editor",
      body: s.CollectionChanges,
      ...one("collection", s.Collection),
    },
    remove: {
      method: "delete",
      path: "/v1/collections/{id}",
      summary: "Delete a collection",
      description: "Never deletes the videos in it.",
      access: "editor",
      query: s.CollectionRemoval,
    },
  },

  library: {
    get: {
      method: "get",
      path: "/v1/library",
      summary: "Get the library you work in",
      access: "editor",
      ...one("library", s.Library),
    },
    update: {
      method: "patch",
      path: "/v1/library",
      summary: "Change the settings of the library",
      access: "owner",
      body: s.LibraryChanges,
      ...one("library", s.Library),
    },
    setLogo: {
      method: "put",
      path: "/v1/library/logo",
      summary: "Set the logo in the corner of the player",
      description: "The body is the image itself: PNG, JPEG or WebP, at most 256 KiB.",
      access: "owner",
      bodyTypes: ["application/octet-stream", ...image],
      ...one("library", s.Library),
    },
    removeLogo: {
      method: "delete",
      path: "/v1/library/logo",
      summary: "Remove the logo",
      access: "owner",
      ...one("library", s.Library),
    },
    embedSecrets: {
      method: "get",
      path: "/v1/library/embed-secrets",
      summary: "List the embed secrets, oldest first",
      description: "Tokens signed with any of them are accepted.",
      access: "owner",
      ...one("embedSecrets", z.array(s.EmbedSecret)),
    },
    addEmbedSecret: {
      method: "post",
      path: "/v1/library/embed-secrets",
      summary: "Add an embed secret",
      description: "A library has at most two.",
      access: "owner",
      body: s.NewEmbedSecret,
      bodyOptional: true,
      status: 201,
      ...one("embedSecret", s.EmbedSecret),
    },
    retireEmbedSecret: {
      method: "delete",
      path: "/v1/library/embed-secrets/{kid}",
      summary: "Delete an embed secret",
      description: "Tokens signed with it are refused from now on. Never the last one.",
      access: "owner",
    },
    webhook: {
      method: "get",
      path: "/v1/library/webhook",
      summary: "Get the webhook",
      access: "owner",
      ...one("webhook", s.Webhook),
    },
    setWebhook: {
      method: "put",
      path: "/v1/library/webhook",
      summary: "Set the webhook",
      description: "Null turns it off. The secret stays the same.",
      access: "owner",
      body: s.Webhook,
      ...one("webhook", s.Webhook),
    },
    webhookSecret: {
      method: "get",
      path: "/v1/library/webhook/secret",
      summary: "Get the secret that webhooks are signed with",
      access: "owner",
      ...one("secret", z.string()),
    },
    replaceWebhookSecret: {
      method: "post",
      path: "/v1/library/webhook/secret",
      summary: "Replace the secret that webhooks are signed with",
      description: "The old secret stops being used at once.",
      access: "owner",
      ...one("secret", z.string()),
    },
    webhookDeliveries: {
      method: "get",
      path: "/v1/library/webhook/deliveries",
      summary: "List the last deliveries, newest first",
      description: "They are kept for 30 days.",
      access: "owner",
      query: s.DeliveryFilter,
      ...one("deliveries", z.array(s.WebhookDelivery)),
    },
    analytics: {
      method: "get",
      path: "/v1/library/analytics",
      summary: "Get views, watch time and data of all videos, for each day",
      description: "At most 366 days at once.",
      access: "editor",
      query: s.LibraryAnalyticsFilter,
      ...one("analytics", s.LibraryAnalytics),
    },
    usage: {
      method: "get",
      path: "/v1/library/usage",
      summary: "Get the number of videos and the size of their source files",
      access: "editor",
      ...one("usage", s.LibraryUsage),
    },
  },

  libraries: {
    list: {
      method: "get",
      path: "/v1/libraries",
      summary: "List the libraries you may work in, oldest first",
      description: "An API key only sees its own.",
      access: "editor",
      ...one("libraries", z.array(s.Library)),
    },
    create: {
      method: "post",
      path: "/v1/libraries",
      summary: "Create a library",
      access: "owner",
      body: s.NewLibrary,
      status: 201,
      ...one("library", s.Library),
    },
    remove: {
      method: "delete",
      path: "/v1/libraries/{slug}",
      summary: "Delete a library without videos",
      description: "Never the last one.",
      access: "owner",
    },
  },

  apiKeys: {
    list: {
      method: "get",
      path: "/v1/api-keys",
      summary: "List API keys",
      access: "owner",
      ...one("apiKeys", z.array(s.ApiKey)),
    },
    create: {
      method: "post",
      path: "/v1/api-keys",
      summary: "Create an API key",
      description: "The key is shown only once.",
      access: "owner",
      body: s.NewApiKey,
      status: 201,
      answer: z.object({ apiKey: s.ApiKey, key: z.string() }),
    },
    revoke: {
      method: "delete",
      path: "/v1/api-keys/{id}",
      summary: "Revoke an API key",
      access: "owner",
    },
  },

  users: {
    list: {
      method: "get",
      path: "/v1/users",
      summary: "List people and open invitations",
      access: "owner",
      answer: z.object({ users: z.array(s.User), invitations: z.array(s.Invitation) }),
    },
    invite: {
      method: "post",
      path: "/v1/users",
      summary: "Invite someone",
      description: "The link is shown only once. Send it to the person yourself.",
      access: "owner",
      body: s.NewUser,
      status: 201,
      answer: z.object({ invitation: s.Invitation, link: z.string() }),
    },
    update: {
      method: "patch",
      path: "/v1/users/{id}",
      summary: "Change someone's role",
      access: "owner",
      body: s.UserChanges,
      ...one("user", s.User),
    },
    remove: {
      method: "delete",
      path: "/v1/users/{id}",
      summary: "Remove someone",
      access: "owner",
    },
    resetTwoFactor: {
      method: "delete",
      path: "/v1/users/{id}/two-factor",
      summary: "Turn two-factor authentication off for someone who lost their device",
      description: "Signs them out everywhere.",
      access: "owner",
    },
    revokeInvitation: {
      method: "delete",
      path: "/v1/users/invitations/{id}",
      summary: "Withdraw an invitation",
      access: "owner",
    },
  },

  instance: {
    get: {
      method: "get",
      path: "/v1/instance",
      summary: "Get what owners decide for the whole instance",
      access: "owner",
      ...one("instance", s.InstanceSettings),
    },
    update: {
      method: "patch",
      path: "/v1/instance",
      summary: "Change what owners decide for the whole instance",
      description: "Requiring two-factor authentication signs out who came in with a password alone.",
      access: "owner",
      body: s.InstanceChanges,
      ...one("instance", s.InstanceSettings),
    },
  },

  auditLog: {
    list: {
      method: "get",
      path: "/v1/audit-log",
      summary: "List who did what, newest first",
      description: "Entries cannot be changed: other methods answer 405.",
      access: "owner",
      query: s.AuditFilter,
      answer: s.AuditPage,
    },
  },

  auth: {
    options: {
      method: "get",
      path: "/v1/auth/providers",
      summary: "List the ways to sign in",
      access: "anyone",
      answer: s.SignInOptions,
    },
    session: {
      method: "get",
      path: "/v1/auth/session",
      summary: "Get who is signed in",
      access: "person",
      ...one("user", s.User),
    },
    signIn: {
      method: "post",
      path: "/v1/auth/sign-in",
      summary: "Sign in with a password",
      access: "anyone",
      body: s.Credentials,
      answer: s.SignInResult,
    },
    verifyTwoFactor: {
      method: "post",
      path: "/v1/auth/two-factor/verify",
      summary: "Take the second step of a sign-in",
      access: "anyone",
      body: s.TwoFactorCode,
      ...one("user", s.User),
    },
    beginTwoFactorSetup: {
      method: "post",
      path: "/v1/auth/two-factor/setup",
      summary: "Get what an authenticator app needs",
      access: "anyone",
      body: s.TwoFactorSetupRequest,
      answer: s.TwoFactorSetup,
    },
    enableTwoFactor: {
      method: "post",
      path: "/v1/auth/two-factor/enable",
      summary: "Turn two-factor authentication on",
      description: "The recovery codes are shown only once.",
      access: "anyone",
      body: s.TwoFactorConfirmation,
      answer: z.object({ user: s.User, recoveryCodes: z.array(z.string()) }),
    },
    disableTwoFactor: {
      method: "post",
      path: "/v1/auth/two-factor/disable",
      summary: "Turn two-factor authentication off",
      access: "person",
      body: s.CurrentPassword,
    },
    renewRecoveryCodes: {
      method: "post",
      path: "/v1/auth/two-factor/recovery-codes",
      summary: "Replace the recovery codes",
      access: "person",
      body: s.CurrentPassword,
      ...one("recoveryCodes", z.array(z.string())),
    },
    signOut: {
      method: "post",
      path: "/v1/auth/sign-out",
      summary: "Sign out",
      access: "anyone",
      answer: z.object({
        redirectUrl: z.string().nullable().meta({
          description:
            "Where to send the browser to sign out at the identity provider too, or null.",
        }),
      }),
    },
    changePassword: {
      method: "post",
      path: "/v1/auth/password",
      summary: "Change your password",
      access: "person",
      body: s.PasswordChange,
    },
    inspectLink: {
      method: "post",
      path: "/v1/auth/links/inspect",
      summary: "Get what a link is for",
      access: "anyone",
      body: s.LinkToken,
      answer: s.LinkInfo,
    },
    acceptInvitation: {
      method: "post",
      path: "/v1/auth/invitations/accept",
      summary: "Create your account from an invitation",
      access: "anyone",
      body: s.InvitationAnswer,
      status: 201,
      answer: s.SignInResult,
    },
    forgotPassword: {
      method: "post",
      path: "/v1/auth/forgot-password",
      summary: "Send a link if someone with this email has a password",
      description: "The answer does not tell.",
      access: "anyone",
      body: s.PasswordResetRequest,
      status: 202,
      answer: z.object({}),
    },
    resetPassword: {
      method: "post",
      path: "/v1/auth/reset-password",
      summary: "Set a new password through a link",
      access: "anyone",
      body: s.PasswordReset,
      answer: s.SignInResult,
    },
    oneTimeSignIn: {
      method: "post",
      path: "/v1/auth/one-time-sign-in",
      summary: "Sign in through a link",
      access: "anyone",
      body: s.LinkToken,
      ...one("user", s.User),
    },
  },

  _about: {
    version: {
      method: "get",
      path: "/v1",
      summary: "Get the version of open-vod",
      access: "anyone",
      answer: z.object({ service: z.string(), version: z.string() }),
    },
    document: {
      method: "get",
      path: "/v1/openapi.json",
      summary: "Get the OpenAPI document of this instance",
      access: "anyone",
      answer: z.record(z.string(), z.unknown()),
    },
  },

  _browser: {
    startSignIn: {
      method: "get",
      path: "/v1/auth/providers/{name}/login",
      summary: "Sign in at an identity provider",
      description: "Open it in the browser, which is sent on to the provider.",
      access: "anyone",
      query: z.object({
        returnTo: z.string().optional().meta({ description: "A path in the dashboard." }),
        prompt: z.literal("login").optional().meta({
          description:
            "Ask an OpenID Connect provider to show its sign-in form, even if it still knows the browser.",
        }),
      }),
      status: 302,
    },
    finishSignIn: {
      method: "get",
      path: "/v1/auth/providers/{name}/callback",
      summary: "Where the identity provider sends the browser back to",
      access: "anyone",
      status: 302,
    },
  },

  _player: {
    start: {
      method: "post",
      path: "/play/sessions",
      summary: "Exchange an embed token for a session",
      access: "viewer",
      body: s.PlayerSessionRequest,
      status: 201,
      answer: s.PlayerSession,
    },
    refresh: {
      method: "post",
      path: "/play/sessions/refresh",
      summary: "Extend a session with a new embed token",
      access: "viewer",
      body: s.PlayerSessionRenewal,
      answer: z.object({ expiresAt: z.iso.datetime(), segmentQuery: z.string().nullable() }),
    },
    heartbeat: {
      method: "post",
      path: "/play/sessions/heartbeat",
      summary: "Report that the player is still open",
      description: "Every `heartbeatSeconds`, when the session has that.",
      access: "viewer",
      body: s.PlayerHeartbeat,
      answer: z.object({ status: z.literal("ok") }),
    },
    progress: {
      method: "post",
      path: "/play/sessions/progress",
      summary: "Report how much was watched so far, for the analytics",
      description:
        "Totals of the session, so a lost report does no harm. The body may be sent as text.",
      access: "viewer",
      body: s.PlayerProgress,
    },
    end: {
      method: "post",
      path: "/play/sessions/end",
      summary: "Report that the player was closed",
      access: "viewer",
      body: s.PlayerGoodbye,
    },
    embedPolicy: {
      method: "get",
      path: "/play/embed-policy",
      summary: "Get which sites may embed the player, in the header `X-Frame-Ancestors`",
      description: "Asked by the web server in front of the player.",
      access: "anyone",
      query: z.object({ library: z.string().optional(), token: z.string().optional() }),
    },
    masterPlaylist: {
      method: "get",
      path: "/play/{videoId}/master.m3u8",
      summary: "Get the master playlist",
      access: "viewer",
      query: token,
      answerType: "application/vnd.apple.mpegurl",
    },
    mediaPlaylist: {
      method: "get",
      path: "/play/{videoId}/{rendition}/index.m3u8",
      summary: "Get the playlist of one quality",
      access: "viewer",
      query: token,
      answerType: "application/vnd.apple.mpegurl",
    },
    previews: {
      method: "get",
      path: "/play/{videoId}/previews.vtt",
      summary: "Get the small pictures of the seek bar",
      access: "viewer",
      query: token,
      answerType: "text/vtt",
    },
    captions: {
      method: "get",
      path: "/play/{videoId}/captions/{file}",
      summary: "Get captions as WebVTT",
      description: "`file` is the language with `.vtt` at the end.",
      access: "viewer",
      query: token,
      answerType: "text/vtt",
    },
    key: {
      method: "get",
      path: "/keys/{videoId}/{index}",
      summary: "Get a content key",
      description: "16 bytes. In strict mode it is wrapped for the session.",
      access: "viewer",
      query: token,
      answerType: "application/octet-stream",
    },
    logo: {
      method: "get",
      path: "/logos/{id}/{version}",
      summary: "Get the logo of a library",
      access: "anyone",
      answerType: "image/*",
    },
  },
};
