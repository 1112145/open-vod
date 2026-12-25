# @open-vod/sdk

A typed client for the API of [open-vod](https://github.com/1112145/open-vod), a self-hosted video platform. For Node.js 22 and newer, and other runtimes with `fetch`.

```js
import { OpenVodClient } from "@open-vod/sdk";

const client = new OpenVodClient({
  baseUrl: "https://api.vod.example.com",
  apiKey: process.env.OPEN_VOD_API_KEY,
});

for await (const video of client.videos.all({ status: "ready" })) {
  console.log(video.title);
}
```

A refused request throws an `OpenVodError` with `status` and a stable `code`. `signEmbedToken` makes the tokens for embedded players.

- [API guide](https://github.com/1112145/open-vod/blob/main/docs/api.md), with an upload from start to end
- [API reference](https://github.com/1112145/open-vod/blob/main/docs/api-reference.md), with the method for each request

Everything in `types.ts` and `operations.ts` is generated from the OpenAPI document. MIT licensed.
