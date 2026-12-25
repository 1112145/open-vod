# Webhooks

open-vod can tell your server when something happens to a video, so it does not have to keep asking.

## Set it up

1. Under **Settings → Webhook**, enter an address on your server, such as `https://learn.example.com/webhooks/open-vod`. Each library has its own.
2. Copy the secret with **Show webhook secret** and store it on your server.
3. Answer with any status from 200 to 299 within 15 seconds. Do slow work afterwards.

Only owners see the address and the secret.

## Events

| `type` | When |
| --- | --- |
| `video.created` | A video was added, still without a file |
| `video.uploaded` | A file is complete and waits for processing. Not sent for a video from an address, which starts with `video.processing` |
| `video.processing` | Processing started |
| `video.ready` | The video, or its new version, can be played. A long new video starts with its lowest rendition: it has them all when `latestVersion.status` is `ready` |
| `video.failed` | Processing failed after all attempts, or the upload was never finished |
| `video.deleted` | Somebody deleted the video |

```json
{
  "type": "video.ready",
  "timestamp": "2027-01-15T09:30:00.123Z",
  "data": {
    "library": "training",
    "video": {
      "id": "0197a3c2-…",
      "externalId": "lesson-1",
      "title": "Lesson 1",
      "status": "ready",
      "version": 1,
      "durationSeconds": 612.4,
      "error": null
    }
  }
}
```

The body describes the moment of the event. When a new file replaces that of a video that already plays, `status` stays `ready`, and `version` says which version the event is about. After `video.failed`, `error` has a [code and a message](api.md#status).

## Check the signature

Anyone can send something to your address. Webhooks follow [Standard Webhooks](https://www.standardwebhooks.com), which has libraries for most languages:

```js
import { Webhook } from "standardwebhooks";

app.post("/webhooks/open-vod", express.raw({ type: "application/json" }), (req, res) => {
  let event;
  try {
    event = new Webhook(process.env.OPEN_VOD_WEBHOOK_SECRET).verify(req.body, req.headers);
  } catch {
    return res.sendStatus(400);
  }
  if (event.type === "video.ready") publishLesson(event.data.video.externalId);
  res.sendStatus(204);
});
```

Without a library: `webhook-signature` is `v1,` followed by the Base64 of an HMAC-SHA256 over `<webhook-id>.<webhook-timestamp>.<body>`. The key is the part of the secret after `whsec_`, decoded from Base64. Use the body exactly as it arrived, compare in constant time, and refuse timestamps that are more than five minutes old.

## When your server does not answer

A delivery that fails is tried again after about 30 seconds, then with a growing delay of up to an hour, for 24 hours. Redirects count as failures. The settings page lists the latest deliveries with what went wrong.

- **An event can arrive twice**, for example when your answer got lost. Retries have the same `webhook-id`: remember the ones you have handled.
- **Events can overtake each other.** Compare `timestamp`, or ask the [API](api.md#videos) for the current state.

## Addresses in your own network

open-vod refuses to call private addresses, such as `localhost`, `10.0.0.5` or the name of another container. Otherwise an owner of one library could reach services that only trust their own network. To allow a host, name it in `.env` and restart the worker:

```sh
ALLOWED_PRIVATE_HOSTS=learning,10.0.0.5
```
