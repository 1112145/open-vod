import { type ChildProcess, execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { _android, type AndroidDevice, type BrowserContext, type Page } from "playwright";
import { waitFor } from "./wait.js";
import { WebDriverError, WebDriverSession } from "./webdriver.js";

const run = promisify(execFile);
const FRAME = "#player-frame";

/** Someone at a browser who opens pages that embed the player, whatever drives that browser. */
export interface Viewer {
  open(url: string): Promise<void>;
  /** Presses a button of the player, by its label. */
  press(label: string): Promise<void>;
  /** Runs a function in the page of the site. It can only use its argument. */
  inSite<T, A>(script: (argument: A) => T, argument?: A): Promise<T>;
  /** Runs a function in the player. */
  inPlayer<T, A>(script: (argument: A) => T, argument?: A): Promise<T>;
  /** Whether the browser agreed to show the player inside the page. */
  showsPlayer(): Promise<boolean>;
  screenshot(): Promise<Buffer>;
}

/** A browser that Playwright drives. */
export function playwrightViewer(page: Page): Viewer {
  const player = page.frameLocator(FRAME);
  const openFrame = async () => (await (await page.waitForSelector(FRAME)).contentFrame())!;
  return {
    open: async (url) => void (await page.goto(url)),
    press: (label) => player.getByRole("button", { name: label, exact: true }).first().click(),
    inSite: (script, argument) => page.evaluate(script as never, argument),
    inPlayer: async (script, argument) => (await openFrame()).evaluate(script as never, argument),
    // Firefox runs no scripts in a frame that it refused to load, so this looks at the address.
    showsPlayer: async () => (await openFrame()).url().includes("/embed/"),
    screenshot: () => page.screenshot(),
  };
}

/** Runs inside the player. */
function hasButton(selector: string): boolean {
  return document.querySelector(selector) !== null;
}

const visibleButton = (label: string): string => `button[aria-label="${label}"]:not([hidden])`;

function safariViewer(session: WebDriverSession): Viewer {
  return {
    open: (url) => session.open(url),
    press: async (label) => {
      const button = visibleButton(label);
      await session.enter(FRAME);
      await waitFor(`the button "${label}" to do its work`, async () => {
        await session.click(button).catch((error: unknown) => {
          // Safari also says so when it was this click that made the button disappear.
          if (!(error instanceof WebDriverError && error.code === "element not interactable")) throw error;
        });
        return !(await session.run(hasButton, button));
      });
    },
    inSite: async (script, argument) => {
      await session.enter(null);
      return session.run(script, argument);
    },
    inPlayer: async (script, argument) => {
      await session.enter(FRAME);
      return session.run(script, argument);
    },
    showsPlayer: async () => {
      await session.enter(FRAME);
      return session.run(() => document.getElementById("player") !== null);
    },
    screenshot: () => session.screenshot(),
  };
}

const cleanups: (() => Promise<unknown>)[] = [];

/** Closes the devices and simulators that stayed open between the scenarios. */
export async function closeDevices(): Promise<void> {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(console.error);
}

// --- Chrome on Android ---

let android: Promise<AndroidDevice> | undefined;

async function connectToAndroid(serial: string): Promise<AndroidDevice> {
  const device = (await _android.devices()).find((item) => item.serial() === serial);
  if (!device) throw new Error(`adb knows no device "${serial}"`);
  cleanups.push(() => device.close());
  return device;
}

/** Chrome on the device or emulator that adb knows by this serial number. */
export async function openChromeOnAndroid(serial: string): Promise<BrowserContext> {
  android ??= connectToAndroid(serial);
  return (await android).launchBrowser();
}

/** On the device, "localhost" is the device. This leads a port of it to the same port here. */
export async function forwardAndroidPort(serial: string, url: string): Promise<void> {
  const port = `tcp:${new URL(url).port}`;
  await run("adb", ["-s", serial, "reverse", port, port]);
}

// --- Safari ---

/** Runs inside the player. */
function clickButton(selector: string): boolean {
  const button = document.querySelector<HTMLButtonElement>(selector);
  button?.click();
  return button !== null;
}

/**
 * Safari in a simulator. A tap of WebDriver does not end there before the next one begins, so
 * buttons are clicked by a script, and Safari is told to play videos that nobody has tapped.
 */
function simulatorViewer(session: WebDriverSession): Viewer {
  return {
    ...safariViewer(session),
    press: async (label) => {
      await session.enter(FRAME);
      await waitFor(`the button "${label}"`, () => session.run(clickButton, visibleButton(label)));
    },
  };
}

/**
 * Services of iOS that a video does not need: widgets, push messages, mail, photos, Siri, health
 * and so on. A simulator starts over 300 processes when it boots for the first time, and they can
 * keep a Mac of GitHub so busy that nothing plays any more.
 */
const UNUSED_SERVICES = `
  PosterBoard chronod diagnosticd apsd mobileassetd assetsubscriptiond amsengagementd
  email.maild newsd remindd calaccessd homed assetsd photoanalysisd mediaanalysisd
  assistantd siriactionsd suggestd searchd linkd duetexpertd triald
  intelligenceplatformd intelligenceflowd textunderstandingd
  healthd healthappd finhealthd fitcore fitnessintelligenced nanotimekitcompaniond
`;

/** Where to find each kind of Safari in the simulators of Xcode. Versions are 1701 for 17.1. */
const SIMULATORS: Record<string, { kind: string; from: number; before: number }> = {
  "Safari on iOS 17.1 or later": { kind: "iPhone", from: 1701, before: Infinity },
  "Safari on iPadOS": { kind: "iPad", from: 1701, before: Infinity },
  "Safari on iOS 16": { kind: "iPhone", from: 1600, before: 1700 },
};
const FIRST_DRIVER_PORT = 14444;

const sessions = new Map<string, Promise<WebDriverSession>>();

/** Safari on this Mac or in a simulator. Stays open until `closeDevices`: starting it is slow. */
export async function openSafari(platform: string): Promise<Viewer> {
  let session = sessions.get(platform);
  if (!session) {
    session = startSafari(platform, FIRST_DRIVER_PORT + sessions.size);
    sessions.set(platform, session);
  }
  return SIMULATORS[platform] ? simulatorViewer(await session) : safariViewer(await session);
}

async function startSafari(platform: string, port: number): Promise<WebDriverSession> {
  const simulator = SIMULATORS[platform];
  const capabilities: Record<string, unknown> = { browserName: "safari" };
  if (simulator) {
    capabilities.platformName = "iOS";
    capabilities["safari:useSimulator"] = true;
    capabilities["webkit:alwaysAllowAutoplay"] = true;
    capabilities["safari:deviceUDID"] = await startSimulator(platform);
  }
  let driver: ChildProcess | undefined;
  cleanups.push(async () => driver?.kill());

  let reason: unknown;
  const session = await waitFor(
    `${platform} to accept a session`,
    async () => {
      // It can crash when a simulator that has just started takes too long to answer.
      if (!driver || driver.exitCode !== null || driver.signalCode !== null) {
        driver = spawn("safaridriver", ["-p", String(port)], { stdio: "inherit" });
      }
      return WebDriverSession.start(`http://localhost:${port}`, capabilities).catch(
        (error: unknown) => {
          reason = error;
          return null;
        },
      );
    },
    { timeoutMs: 600_000, everyMs: 3_000 },
  ).catch((error: Error) => {
    throw new Error(`${error.message}: ${String(reason)}`);
  });
  cleanups.push(() => session.quit());
  return session;
}

/** Boots the newest simulator that fits, with a Safari in it that can be automated. */
async function startSimulator(platform: string): Promise<string> {
  const { kind, from, before } = SIMULATORS[platform]!;
  const simctl = (...args: string[]) => run("xcrun", ["simctl", ...args]);
  const { devices } = JSON.parse((await simctl("list", "devices", "available", "-j")).stdout) as {
    devices: Record<string, { name: string; udid: string }[]>;
  };
  const [newest] = Object.entries(devices)
    .flatMap(([runtime, list]) => {
      const [, major, minor] = /\.iOS-(\d+)-(\d+)/.exec(runtime) ?? [];
      return list.map((device) => ({ ...device, version: Number(major) * 100 + Number(minor) }));
    })
    .filter(({ name, version }) => name.startsWith(kind) && version >= from && version < before)
    .sort((a, b) => b.version - a.version);
  if (!newest) throw new Error(`Xcode has no simulator for ${platform}. See docs/compatibility.md`);

  const unused = UNUSED_SERVICES.trim().split(/\s+/).map((name) => `--disabledJob=com.apple.${name}`);
  // Fails when the simulator is running already.
  await simctl("boot", newest.udid, ...unused).catch(() => undefined);
  await simctl("bootstatus", newest.udid, "-b");
  cleanups.push(() => simctl("shutdown", newest.udid));
  for (const setting of ["IsEnabled", "RemoteAutomationEnabled"]) {
    await simctl(
      "spawn", newest.udid, "defaults", "write", "com.apple.WebInspector", setting, "-bool", "true",
    );
  }
  // safaridriver only finds a Safari that is running. Right after the first boot this can time out
  // although Safari does start.
  await simctl("openurl", newest.udid, "http://localhost/").catch(() => undefined);
  return newest.udid;
}
