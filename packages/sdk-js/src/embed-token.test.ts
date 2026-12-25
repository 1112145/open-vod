import { describe, expect, it } from "vitest";
import { OpenVodEmbedSigner } from "./embed-token.js";

const options = { playerUrl: "https://player.example/", library: "demo", kid: "k1", secret: "test" };
const signer = new OpenVodEmbedSigner(options);
const viewer = { viewerId: "42" };

describe("createSignedEmbed", () => {
  it.each([
    "https://player.example.evil/embed/demo/123",
    "https://player.example/embed/other/123",
    "https://player.example/embed/demo/",
    "https://player.example/embed/demo/123?token=old",
    "https://player.example/embed/demo/123#fragment",
    "https://player.example/embed/demo/../123",
    'https://player.example/embed/demo/123" onload="alert(1)',
  ])("rejects %s", async (url) => {
    await expect(signer.createSignedEmbed(url, viewer)).rejects.toThrow(/plain embed URL/);
  });

  it("rejects missing secrets and empty viewer IDs", async () => {
    expect(() => new OpenVodEmbedSigner({ ...options, secret: "" })).toThrow();
    await expect(signer.createSignedEmbed("https://player.example/embed/demo/123", { viewerId: "" })).rejects.toThrow();
  });
});
