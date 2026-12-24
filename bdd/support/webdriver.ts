const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

type Element = Record<typeof ELEMENT, string>;

/** A command that the browser refused. The code comes from the W3C standard. */
export class WebDriverError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${message} (${code})`);
  }
}

/** The few commands of the W3C WebDriver protocol that the scenarios need. */
export class WebDriverSession {
  private constructor(private readonly url: string) {}

  static async start(
    driverUrl: string,
    capabilities: Record<string, unknown>,
  ): Promise<WebDriverSession> {
    const { sessionId } = await send<{ sessionId: string }>("POST", `${driverUrl}/session`, {
      capabilities: { alwaysMatch: capabilities },
    });
    const session = new WebDriverSession(`${driverUrl}/session/${sessionId}`);
    // Looking for an element then waits until there is one.
    await session.post("timeouts", { implicit: 10_000 });
    return session;
  }

  async open(url: string): Promise<void> {
    await this.post("url", { url });
  }

  /** Later commands go to the page, or to the iframe that the selector finds in it. */
  async enter(iframe: string | null): Promise<void> {
    await this.post("frame", { id: null });
    if (iframe) await this.post("frame", { id: await this.find(iframe) });
  }

  async run<T>(script: (argument: never) => T, argument?: unknown): Promise<T> {
    return this.post("execute/sync", {
      script: `return (${script.toString()}).apply(null, arguments)`,
      args: [argument ?? null],
    });
  }

  async click(selector: string): Promise<void> {
    await this.post(`element/${(await this.find(selector))[ELEMENT]}/click`, {});
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from(await send<string>("GET", `${this.url}/screenshot`), "base64");
  }

  async quit(): Promise<void> {
    await send("DELETE", this.url);
  }

  private find(selector: string): Promise<Element> {
    return this.post("element", { using: "css selector", value: selector });
  }

  private post<T>(command: string, body: unknown): Promise<T> {
    return send("POST", `${this.url}/${command}`, body);
  }
}

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(120_000),
  });
  const { value } = (await res.json()) as { value: T & { error?: string; message?: string } };
  if (!res.ok) throw new WebDriverError(value.error!, `${method} ${new URL(url).pathname}: ${value.message}`);
  return value;
}
