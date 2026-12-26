import type { Role } from "@open-vod/sdk";
import type { Message } from "./i18n";

export const ROLES = {
  owner: "owner",
  editor: "editor",
  member: "member",
} as const satisfies Record<Role, Message>;
