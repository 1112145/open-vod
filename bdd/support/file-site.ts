import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FileSite {
  /** An address that the worker can reach from its container. */
  url: string;
  mode: "ok" | "missing" | "page" | "breaks";
  /** How many bytes of the file it has sent. */
  sent: number;
  size: number;
  close: () => Promise<void>;
}

/** Another web server that has a video file. "/latest" leads to the file, as download links do. */
export async function startFileSite(path: string, mode: FileSite["mode"]): Promise<FileSite> {
  const file = await readFile(path);
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/latest")) {
      res.writeHead(302, { Location: "/files/Lesson%20one.mp4" }).end();
      return;
    }
    if (site.mode === "missing") {
      res.writeHead(404).end();
      return;
    }
    if (site.mode === "page") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<h1>Lesson</h1>");
      return;
    }
    const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
    const rest = file.subarray(from);
    res.writeHead(req.headers.range ? 206 : 200, {
      "Content-Type": "video/mp4",
      "Content-Length": rest.length,
      "Accept-Ranges": "bytes",
      ETag: '"v1"',
    });
    const half = Math.floor(file.length / 2);
    if (site.mode === "breaks" && from === 0) {
      site.sent += half;
      res.write(rest.subarray(0, half), () => setTimeout(() => res.destroy(), 200));
      return;
    }
    site.sent += rest.length;
    res.end(rest);
  });
  await new Promise<void>((done) => server.listen(0, "0.0.0.0", done));
  const site: FileSite = {
    url: `http://host.docker.internal:${(server.address() as AddressInfo).port}/latest?signature=abc`,
    mode,
    sent: 0,
    size: file.length,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
  return site;
}
