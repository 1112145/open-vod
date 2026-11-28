// A JSON file instead of Postgres: enough to prove the media path, nothing more.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";

export type VideoStatus = "created" | "uploading" | "processing" | "ready" | "failed";

export interface Rendition {
  name: string;
  width: number;
  height: number;
  frameRate: number;
  /** Peak segment bitrate, bits per second (HLS BANDWIDTH). */
  bandwidth: number;
  averageBandwidth: number;
  codecs: string;
  /** AES-128 IV used for this rendition, hex. */
  iv: string;
  segments: number;
}

export interface Video {
  id: string;
  title: string;
  status: VideoStatus;
  createdAt: string;
  size?: number;
  upload?: { uploadId: string; partSize: number; partCount: number };
  durationSec?: number;
  version?: number;
  keyId?: string;
  renditions?: Rendition[];
  progress?: number;
  error?: string;
}

export interface ContentKey {
  id: string;
  videoId: string;
  version: number;
  /** AES-256-GCM(iv | ciphertext | tag) of the 16-byte content key, base64. */
  wrapped: string;
}

export interface Session {
  id: string;
  videoId: string;
  keyId: string;
  viewer: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
}

interface Data {
  videos: Record<string, Video>;
  keys: Record<string, ContentKey>;
  sessions: Record<string, Session>;
}

const file = join(config.dataDir, "db.json");
mkdirSync(config.dataDir, { recursive: true });

export const db: Data = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { videos: {}, keys: {}, sessions: {} };

export function save(): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, file);
}
