import type { BlockList } from "node:net";
import type {
  AppEnv,
  AuthDriver,
  AuthSettings,
  CdnClient,
  JobSender,
  ObjectStorage,
  Principal,
} from "@open-vod/core";
import type { Pool } from "pg";
import type { Mailer } from "./mailer.js";
import type { PlaybackCounters } from "./metrics.js";

/** Everything the API routes need, built once at startup. */
export interface ApiServices {
  env: AppEnv;
  pool: Pool;
  boss: JobSender;
  /** Talks to storage from inside the network. */
  storage: ObjectStorage;
  /** Signs URLs with the address browsers use for storage. Makes no requests itself. */
  publicStorage: ObjectStorage;
  cdn: CdnClient;
  masterKey: Buffer;
  auth: AuthSettings;
  authDrivers: ReadonlyMap<string, AuthDriver>;
  trustedProxies: BlockList;
  /** Null when the operator configured no mail server. */
  mailer: Mailer | null;
  counters: PlaybackCounters;
}

export interface ApiHonoEnv {
  Variables: {
    principal: Principal | null;
  };
}
