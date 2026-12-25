import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { repoRoot, stackEnv } from "./stack.js";

async function listen(handler: RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, done));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

export interface SigningEdge {
  url: string;
  /** The signature of every segment that was served. */
  served: string[];
  /** Requests that got another answer than a segment. */
  refused: string[];
  close: () => Promise<void>;
}

/** The media bucket behind the script that operators install at Cloudflare. */
export async function startSigningEdge(key: string): Promise<SigningEdge> {
  const script = resolve(repoRoot, "deploy/cloudflare/verify-segments.js");
  const worker = (await import(pathToFileURL(script).href)) as {
    default: { fetch: (request: Request, env: { SIGNING_KEY: string }) => Promise<Response> };
  };
  const { url, close } = await listen((req, res) => {
    void (async () => {
      const target = new URL(req.url!, stackEnv().OPEN_VOD_MEDIA_URL);
      // The route of the script, as docs/cdn.md sets it up.
      const isChecked = target.pathname.startsWith("/videos/");
      const answer = isChecked
        ? await worker.default.fetch(new Request(target), { SIGNING_KEY: key })
        : await fetch(target);
      if (isChecked && answer.status === 200) edge.served.push(target.searchParams.get("signature")!);
      if (answer.status !== 200) edge.refused.push(`${answer.status} ${req.url}`);
      res.writeHead(answer.status, {
        "Content-Type": answer.headers.get("content-type") ?? "",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(Buffer.from(await answer.arrayBuffer()));
    })().catch(() => res.destroy());
  });
  const edge: SigningEdge = { url, served: [], refused: [], close };
  return edge;
}

export interface PurgeApi {
  url: string;
  requests: { method: string; path: string; query: URLSearchParams; headers: Record<string, unknown>; body: string }[];
  isDown: boolean;
  close: () => Promise<void>;
}

/** Stands in for the API that a CDN offers to its customers. */
export async function startPurgeApi(): Promise<PurgeApi> {
  const { url, close } = await listen((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      if (api.isDown) return void res.writeHead(503).end();
      const { pathname, searchParams } = new URL(req.url!, url);
      api.requests.push({
        method: req.method!,
        path: pathname,
        query: searchParams,
        headers: req.headers,
        body,
      });
      res.writeHead(201, { "Content-Type": "text/xml" }).end();
    });
  });
  const api: PurgeApi = { url, requests: [], isDown: false, close };
  return api;
}
