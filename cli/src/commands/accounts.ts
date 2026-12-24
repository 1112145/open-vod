import { text } from "node:stream/consumers";
import {
  buildLinkUrl,
  changeUserRole,
  createOneTimeSignInLink,
  createPasswordResetLink,
  createUser,
  findUserByEmail,
  hashPassword,
  type InvitationRow,
  OPERATOR,
  parseAuthSettings,
  type QueryExecutor,
  recordAudit,
  resetTwoFactor as resetTwoFactorOf,
  type UserRow,
  withTransaction,
} from "@open-vod/core";
import { withDatabase } from "../database.js";
import { formatDate, print, say } from "../output.js";
import { readArgs, UsageError } from "../usage.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

function readEmail(raw: string): string {
  if (!EMAIL_RE.test(raw)) throw new UsageError(`"${raw}" is not an email address`);
  return raw;
}

async function requireUser(db: QueryExecutor, email: string): Promise<UserRow> {
  const user = await findUserByEmail(db, email);
  if (!user) throw new Error(`Nobody has an account with the email ${email}`);
  return user;
}

function printLink(purpose: string, link: { token: string; invitation: InvitationRow }): void {
  const dashboardUrl = (process.env.PUBLIC_DASHBOARD_URL?.trim() || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
  say(`${purpose} It works once, until ${formatDate(link.invitation.expires_at)}:`);
  print(buildLinkUrl(dashboardUrl, link.invitation.kind, link.token));
}

/** Prints the link that lets someone in: a password link, or a sign-in link without passwords. */
async function printAccessLink(tx: QueryExecutor, user: UserRow): Promise<void> {
  if (parseAuthSettings().localEnabled) {
    printLink(
      `Open this link to choose a password for ${user.email}.`,
      await createPasswordResetLink(tx, user),
    );
  } else {
    printLink(
      `Open this link to sign in as ${user.email}.`,
      await createOneTimeSignInLink(tx, user),
    );
  }
}

export async function createOwner(args: string[]): Promise<void> {
  const { values, positionals } = readArgs(
    args,
    { name: { type: "string" }, "password-stdin": { type: "boolean" } },
    ["email"],
  );
  const email = readEmail(positionals[0]!);
  let passwordHash: string | undefined;
  if (values["password-stdin"]) {
    if (!parseAuthSettings().localEnabled) {
      throw new UsageError("AUTH_DISABLE_DEFAULT is true, so nobody can sign in with a password");
    }
    passwordHash = await hashPassword((await text(process.stdin)).replace(/\r?\n$/, ""));
  }

  await withDatabase((pool) =>
    withTransaction(pool, async (tx) => {
      const existing = await findUserByEmail(tx, email);
      if (existing) {
        if (existing.role === "owner") {
          throw new Error(
            `${email} is already an owner. For a new password, run: open-vod reset-password ${email}`,
          );
        }
        await changeUserRole(tx, existing, "owner");
        await recordAudit(tx, {
          actor: OPERATOR,
          action: "user_role_changed",
          target: { id: existing.id, name: existing.email },
          details: { role: { from: existing.role, to: "owner" } },
        });
        say(`${email} already had an account and is now an owner. Their password did not change.`);
        return;
      }
      const user = await createUser(tx, { email, role: "owner", name: values.name, passwordHash });
      await recordAudit(tx, {
        actor: OPERATOR,
        action: "user_added",
        target: { id: user.id, name: user.email },
        details: { role: "owner" },
      });
      say(`Created the owner ${user.email}.`);
      if (!passwordHash) await printAccessLink(tx, user);
    }),
  );
}

export async function resetPassword(args: string[]): Promise<void> {
  const { positionals } = readArgs(args, {}, ["email"]);
  const email = readEmail(positionals[0]!);
  if (!parseAuthSettings().localEnabled) {
    throw new UsageError(
      `AUTH_DISABLE_DEFAULT is true, so a password would not help. Run: open-vod sign-in-link ${email}`,
    );
  }
  await withDatabase((pool) =>
    withTransaction(pool, async (tx) => {
      const user = await requireUser(tx, email);
      const link = await createPasswordResetLink(tx, user);
      await recordAudit(tx, {
        actor: OPERATOR,
        action: "password_link_created",
        target: { id: user.id, name: user.email },
      });
      say(`Signed ${user.email} out everywhere.`);
      printLink(`Open this link to choose a new password for ${user.email}.`, link);
    }),
  );
}

/** For an owner who lost their device and has no other owner to ask. */
export async function resetTwoFactor(args: string[]): Promise<void> {
  const { positionals } = readArgs(args, {}, ["email"]);
  const email = readEmail(positionals[0]!);
  await withDatabase((pool) =>
    withTransaction(pool, async (tx) => {
      const user = await requireUser(tx, email);
      if (!user.totp_enabled) throw new Error(`${user.email} does not use two-factor authentication`);
      await resetTwoFactorOf(tx, user);
      await recordAudit(tx, {
        actor: OPERATOR,
        action: "two_factor_reset",
        target: { id: user.id, name: user.email },
      });
      say(`Turned two-factor authentication off for ${user.email} and signed them out everywhere.`);
    }),
  );
}

export async function signInLink(args: string[]): Promise<void> {
  const { positionals } = readArgs(args, {}, ["email"]);
  const email = readEmail(positionals[0]!);
  await withDatabase((pool) =>
    withTransaction(pool, async (tx) => {
      const user = await requireUser(tx, email);
      await recordAudit(tx, {
        actor: OPERATOR,
        action: "sign_in_link_created",
        target: { id: user.id, name: user.email },
      });
      printLink(
        `Open this link to sign in as ${user.email}.`,
        await createOneTimeSignInLink(tx, user),
      );
    }),
  );
}
