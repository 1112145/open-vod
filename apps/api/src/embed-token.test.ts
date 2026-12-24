import { verifyEmbedToken } from "@open-vod/core";
import { signEmbedToken } from "@open-vod/sdk";
import { describe, expect, it } from "vitest";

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
