/** `fetch` with a cookie jar for one origin, like one browser signed in to the dashboard. */
export class HttpSession {
  readonly cookies = new Map<string, string>();
  readonly setCookies: string[] = [];

  constructor(readonly origin: string) {}

  readonly fetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (this.cookies.size > 0) headers.set("cookie", this.cookieHeader);
    if (!headers.has("origin") && (init?.method ?? "GET") !== "GET") headers.set("origin", this.origin);
    const res = await fetch(input, { ...init, headers });
    for (const cookie of res.headers.getSetCookie()) {
      this.setCookies.push(cookie);
      const [pair = ""] = cookie.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      if (pair.slice(at + 1) === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(at + 1));
    }
    return res;
  };

  get cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  /** Follows redirects between sites, sending cookies only to the dashboard. */
  async follow(url: string, maxRedirects = 10): Promise<{ url: string; response: Response }> {
    let current = url;
    for (let i = 0; i <= maxRedirects; i += 1) {
      const isOwn = new URL(current).origin === this.origin;
      const response = await (isOwn ? this.fetch : fetch)(current, { redirect: "manual" });
      const location = response.headers.get("location");
      if (!location) return { url: current, response };
      current = new URL(location, current).href;
    }
    throw new Error(`Too many redirects from ${url}`);
  }
}
