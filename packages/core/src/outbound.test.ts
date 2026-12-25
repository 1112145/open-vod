import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPublicAddress, parseOutboundUrl, requestOutbound } from "./outbound.js";

let server: Server;
let port: number;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/moved") res.writeHead(302, { Location: "/here" });
    else if (req.url === "/inside") res.writeHead(302, { Location: `http://127.0.0.1:${port}/` });
    else if (req.url === "/loop") res.writeHead(302, { Location: "/loop" });
    res.end(req.url);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1",
    "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:7f00:1::", "ff02::1", "nonsense",
  ])("refuses %s", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"])("accepts %s", (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );
});

describe("requestOutbound", () => {
  it("refuses private addresses, however they are written", async () => {
    for (const host of ["127.0.0.1", "localhost", "[::1]", "2130706433", "0x7f.1", "[::ffff:127.0.0.1]"]) {
      await expect(
        requestOutbound(`http://${host}:${port}/`, { allowedPrivateHosts: [] }),
      ).rejects.toMatchObject({ code: "private_address" });
    }
  });

  it("follows redirects only when asked, and checks each address again", async () => {
    const url = `http://localhost:${port}`;
    const allowedPrivateHosts = ["localhost"];
    const read = async (path: string, maxRedirects = 0) => {
      const response = await requestOutbound(url + path, { allowedPrivateHosts, maxRedirects });
      response.resume();
      return response.statusCode;
    };
    expect(await read("/moved")).toBe(302);
    expect(await read("/moved", 3)).toBe(200);
    await expect(read("/inside", 3)).rejects.toMatchObject({ code: "private_address" });
    await expect(read("/loop", 3)).rejects.toMatchObject({ code: "too_many_redirects" });
  });

  it("only takes plain http and https addresses", () => {
    for (const raw of ["ftp://example.com", "file:///etc/passwd", "https://u:p@example.com", "x"]) {
      expect(() => parseOutboundUrl(raw)).toThrow("https://");
    }
  });
});
