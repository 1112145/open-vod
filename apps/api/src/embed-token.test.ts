import { verifyEmbedToken } from "@open-vod/core";
import { OpenVodEmbedSigner, signEmbedToken } from "@open-vod/sdk";
import { describe, expect, it } from "vitest";
import { embedHtml } from "./resources.js";

describe("embed tokens signed with the SDK", () => {
  it("are accepted by the API", async () => {
    const token = await signEmbedToken({
      secret: "s3cret",
      kid: "k_1",
      videoId: "01890a5d-ac96-774b-bcce-b302099a8057",
      viewerId: "học viên 42",
      watermark: "dana@example.com",
      expiresIn: 60,
    });
    const claims = verifyEmbedToken(token, (kid) => (kid === "k_1" ? "s3cret" : undefined));
    expect(claims).toMatchObject({
      vid: "01890a5d-ac96-774b-bcce-b302099a8057",
      sub: "học viên 42",
      wm: "dana@example.com",
    });
    expect(claims.exp * 1000 - Date.now()).toBeLessThanOrEqual(60_000);
  });
});

it("accepts the token from an iframe built from a stored URL", async () => {
  const vod = new OpenVodEmbedSigner({
    playerUrl: "https://player.example", library: "demo", kid: "k1", secret: "test",
  });
  const url = "https://player.example/embed/demo/video-123";
  const iframe = await vod.createSignedEmbed(url, { viewerId: "42", watermark: "Alice" });
  expect(iframe).toContain(`<iframe src="${url}?token=`);
  expect(iframe.replace(/\?token=[^"]+/, "?token={token}")).toBe(embedHtml(url));
  const token = iframe.match(/\?token=([^"]+)/)?.[1] ?? "";
  expect(verifyEmbedToken(token, (kid) => kid === "k1" ? "test" : undefined))
    .toMatchObject({ vid: "video-123", sub: "42", wm: "Alice" });
});

it("gives the embed code the full width and a height of 600 pixels", () => {
  expect(embedHtml("https://player.example/embed/demo/video-123")).toBe(
    '<iframe src="https://player.example/embed/demo/video-123?token={token}"' +
      ' allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen' +
      ' height="600px" style="display: block; width: 100%; border: 0;"></iframe>',
  );
});
