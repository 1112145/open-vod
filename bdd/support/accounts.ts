import {
  createApiKey,
  createUser,
  findDefaultLibrary,
  findUserByEmail,
  hashPassword,
  type Role,
} from "@open-vod/core";
import { OpenVodClient } from "@open-vod/sdk";
import type { BrowserContext, Page } from "playwright";
import type { OpenVodWorld } from "../steps/world.js";
import { checkedFetch } from "./contract.js";
import { HttpSession } from "./http-session.js";

export const PASSWORD = "correct horse battery";

/** An instance of its own with an empty database, started with the settings given so far. */
export async function ensureInstance(world: OpenVodWorld): Promise<void> {
  if (world.apiProcess) return;
  await world.useOwnDatabase();
  await world.startInstance();
}

export async function addUser(world: OpenVodWorld, email: string, role: Role): Promise<void> {
  const pool = world.getPool();
  if (await findUserByEmail(pool, email)) return;
  await createUser(pool, { email, role, passwordHash: await hashPassword(PASSWORD) });
}

/** People who name no library work in the oldest one. */
export function clientFor(
  world: OpenVodWorld,
  session: HttpSession,
  library?: string,
): OpenVodClient {
  return new OpenVodClient({ baseUrl: world.dashboardUrl, fetch: checkedFetch(session.fetch), library });
}

/** Signs in through the API, like one more browser. The first session of a person is remembered. */
export async function signIn(
  world: OpenVodWorld,
  email: string,
  password = PASSWORD,
): Promise<HttpSession> {
  const session = new HttpSession(world.dashboardUrl);
  await clientFor(world, session).auth.signIn({ email, password });
  if (!world.sessions.has(email)) world.sessions.set(email, session);
  return session;
}

/** Creates the user when needed and signs in. */
export async function signInAs(
  world: OpenVodWorld,
  email: string,
  role: Role,
): Promise<OpenVodClient> {
  await addUser(world, email, role);
  return clientFor(world, await signIn(world, email));
}

export async function isSignedIn(world: OpenVodWorld, session: HttpSession): Promise<boolean> {
  const res = await session.fetch(`${world.dashboardUrl}/v1/auth/session`);
  if (res.status !== 200 && res.status !== 401) throw new Error(`Unexpected ${res.status}`);
  return res.status === 200;
}

/** Opens the dashboard in a browser that already holds this session. */
export async function openDashboard(
  world: OpenVodWorld,
  { session, path = "/" }: { session?: HttpSession; path?: string } = {},
): Promise<Page> {
  const page = await world.openPage();
  if (session) await addCookies(world, page.context(), session);
  await page.goto(`${world.dashboardUrl}${path}`);
  return page;
}

async function addCookies(
  world: OpenVodWorld,
  context: BrowserContext,
  session: HttpSession,
): Promise<void> {
  await context.addCookies(
    [...session.cookies].map(([name, value]) => ({
      name,
      value,
      url: world.dashboardUrl,
      httpOnly: true,
      secure: true,
      sameSite: "Lax" as const,
    })),
  );
}

/**
 * The library the dashboard works in, for scenarios that prepare videos for it. Other scenarios
 * may have left videos there, so it is emptied first.
 */
export async function useDefaultLibrary(world: OpenVodWorld): Promise<void> {
  const row = (await findDefaultLibrary(world.getPool()))!;
  const { key } = await createApiKey(world.getPool(), { libraryId: row.id, name: "bdd", scope: "full" });
  world.library = { row, key };
  world.libraries.set(row.name, world.library);
  for await (const video of world.client.videos.all()) await world.client.videos.remove(video.id);
}
