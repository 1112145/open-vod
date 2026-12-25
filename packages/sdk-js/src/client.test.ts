import { describe, expect, it, vi } from "vitest";
import { OpenVodClient } from "./client.js";
import { OpenVodError } from "./errors.js";

function clientAnswering(...responses: Response[]) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const response of responses) fetchFn.mockResolvedValueOnce(response);
  return {
    fetchFn,
    client: new OpenVodClient({ baseUrl: "https://api.example.com/", apiKey: "ovk_x", fetch: fetchFn }),
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("OpenVodClient", () => {
  it("sends the API key, the query and the body", async () => {
    const { client, fetchFn } = clientAnswering(
      json({ videos: [], nextCursor: null }),
      json({ video: { id: "v1" } }, 201),
    );
    await client.videos.list({ q: "bài học", status: undefined, limit: 10 });
    await client.videos.create({ title: "Onboarding 101" });

    const [listUrl, listInit] = fetchFn.mock.calls[0]!;
    expect(listUrl).toBe("https://api.example.com/v1/videos?q=b%C3%A0i+h%E1%BB%8Dc&limit=10");
    expect(listInit?.headers).toMatchObject({ Authorization: "Bearer ovk_x" });
    const [createUrl, createInit] = fetchFn.mock.calls[1]!;
    expect(createUrl).toBe("https://api.example.com/v1/videos");
    expect(createInit?.body).toBe('{"title":"Onboarding 101"}');
  });

  it("names the library to work in when it was given one", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => json({ library: { slug: "training" } }));
    const options = { baseUrl: "https://api.example.com", fetch: fetchFn };
    await new OpenVodClient({ ...options, library: "training" }).library.get();
    await new OpenVodClient(options).library.get();

    const [named, unnamed] = fetchFn.mock.calls.map(([, init]) => new Headers(init?.headers));
    expect(named!.get("open-vod-library")).toBe("training");
    expect(unnamed!.has("open-vod-library")).toBe(false);
  });

  it("turns error responses into errors with a code", async () => {
    const { client } = clientAnswering(
      json({ error: { code: "upload_incomplete", message: "Missing parts: 12" } }, 409),
    );
    const error = await client.uploads.complete("u1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OpenVodError);
    expect(error).toMatchObject({ status: 409, code: "upload_incomplete", message: "Missing parts: 12" });
  });

  it("reports a proxy's error page and an unreachable server", async () => {
    const { client, fetchFn } = clientAnswering(new Response("<h1>Bad gateway</h1>", { status: 502 }));
    await expect(client.library.get()).rejects.toMatchObject({
      status: 502,
      code: "unexpected_response",
    });
    fetchFn.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.library.get()).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("walks through every page of videos", async () => {
    const { client, fetchFn } = clientAnswering(
      json({ videos: [{ id: "a" }, { id: "b" }], nextCursor: "b" }),
      json({ videos: [{ id: "c" }], nextCursor: null }),
    );
    const ids: string[] = [];
    for await (const video of client.videos.all()) ids.push(video.id);
    expect(ids).toEqual(["a", "b", "c"]);
    expect(fetchFn.mock.calls[1]![0]).toContain("cursor=b");
  });
});
