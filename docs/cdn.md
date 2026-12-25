# CDN delivery

Viewers load encrypted segments and poster images from `CDN_BASE_URL`, the public address of the media bucket. Playlists and keys always come from the API. **Never put the API behind a cache rule**: its playlists and keys belong to one viewer.

| `CDN_DRIVER` | Use it for | `CDN_BASE_URL` |
| --- | --- | --- |
| `generic` (default) | Any CDN or proxy in front of any storage: Fastly, nginx… | Required |
| `cloudflare` | Cloudflare in front of an R2 bucket | Required |
| `cloudfront` | CloudFront in front of an S3 bucket | Required |
| `bunny` | Bunny CDN in front of any storage | Required |
| `none` | No CDN, straight from the storage | Optional: without it, the address follows from `S3_ENDPOINT` and `S3_BUCKET_MEDIA` |

Every segment has its own name and never changes, and is stored with `Cache-Control: public, max-age=31536000, immutable`. The CDN needs three things:

1. Read access to the media bucket, and only that bucket.
2. To follow `Cache-Control` for `.ts` files.
3. An `Access-Control-Allow-Origin` header on every answer, either from the storage's [CORS rules](storage.md#cors) or added by the CDN.

## Which one

| | Good to know |
| --- | --- |
| Cloudflare + R2 | No charge for traffic. Storage and CDN are both Cloudflare |
| S3 + CloudFront | For teams that already live in AWS. Compare its flat-rate plans with pay-as-you-go: the difference is large |
| Any storage + Bunny CDN | Low price per gigabyte and no contract. Backblaze B2 does not charge for traffic to Bunny |

### What it costs

Monthly list prices in US dollars without tax, read on 24 December 2026, for **1 TB of stored files** (about 100 hours of video with its source files) and viewers in Europe and North America:

| | 10 TB delivered | 50 TB delivered |
| --- | --- | --- |
| Cloudflare + R2 | 18 | 18–25 |
| S3 + CloudFront, flat-rate plan | 38 (Pro) | 223 (Business) |
| S3 + CloudFront, pay as you go | 810 | 4,100 |
| B2 + Bunny, Volume network | 57 | 257 |
| B2 + Bunny, Standard network | 107 | 507 |

For viewers in Asia, 10 TB cost about 1,130 with CloudFront pay as you go and 307 with Bunny's Standard network. The other rows stay the same.

<details>
<summary>How this was calculated</summary>

- 10 TB at an average of 2.5 Mbit/s are about 8,900 hours of watching, or 5.3 million segment requests; 50 TB are 27 million.
- R2: $0.0185 per GB-month, the price from 2027 on ($0.015 before), with 10 GB free, and $0.36 per million reads after 10 million free ones. The higher figure is for a cache that never hits.
- S3 Standard in us-east-1: $0.023 per GB-month. Traffic from S3 to CloudFront is free.
- CloudFront pay as you go: 1 TB free, then $0.085 per GB for the first 10 TB and $0.080 for the next 40 TB ($0.120 and $0.100 in Asia).
- CloudFront flat rate: Pro is $15 with 50 TB and 10 million requests, Business $200 with 50 TB and 125 million requests. More usage costs nothing extra, but AWS may serve it more slowly.
- B2: $6.95 per TB-month. Bunny: $0.005 per GB on the Volume network with 10 locations, $0.01 on the Standard network in Europe and North America, $0.03 in Asia and Oceania.

Sources: [R2](https://developers.cloudflare.com/r2/pricing/), [S3](https://aws.amazon.com/s3/pricing/), [CloudFront](https://aws.amazon.com/cloudfront/pricing/) and its [flat-rate plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html), [B2](https://www.backblaze.com/cloud-storage/pricing), [Bunny CDN](https://docs.bunny.net/cdn/pricing).
</details>

## Cloudflare and R2

```sh
CDN_DRIVER=cloudflare
CDN_BASE_URL=https://media.example.com
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
```

Cloudflare's terms allow video on its CDN only when it is stored at Cloudflare. That is why the API and the worker refuse to start with `CDN_DRIVER=cloudflare` and any other storage.

1. Create the buckets and the token as in [Storage](storage.md#cloudflare-r2).
2. In the settings of the **media** bucket, connect the custom domain `media.example.com`. Leave the public `r2.dev` address off, and never connect a domain to the private bucket.
3. Add the [CORS rules](storage.md#cors) to both buckets.
4. Cloudflare does not cache `.ts` files by itself. In your zone, open **Caching → Cache Rules** and create a rule:
   - Expression: `(http.host eq "media.example.com")`
   - Cache eligibility: **Eligible for cache**
   - Edge TTL: **Use cache-control header if present, bypass cache if not**
   - Browser TTL: **Respect origin**

Check it: the second request for a segment should answer `cf-cache-status: HIT`.

## AWS S3 and CloudFront

```sh
CDN_DRIVER=cloudfront
CDN_BASE_URL=https://media.example.com
S3_ENDPOINT=https://s3.eu-central-1.amazonaws.com
```

1. Create the buckets and the access key as in [Storage](storage.md#aws-s3).
2. Create a distribution with the **media** bucket as its origin and **Origin access control**, and add the bucket policy that CloudFront shows you. The bucket stays private.
3. For the default behaviour choose:
   - Viewer protocol policy: **Redirect HTTP to HTTPS**
   - Allowed methods: **GET, HEAD, OPTIONS**
   - Cache policy: **CachingOptimized**
   - Response headers policy: **SimpleCORS**. It allows every site to read the segments. That is fine, because they are encrypted.
4. Add `media.example.com` as an alternate domain name with a certificate, and point its DNS at the distribution.

## Bunny CDN

```sh
CDN_DRIVER=bunny
CDN_BASE_URL=https://media.example.com
```

1. Create the buckets at your storage provider, for example [Backblaze B2](storage.md#backblaze-b2). Keep both private. Make a second, read-only key for the media bucket.
2. Create a pull zone. Its origin URL is the address of the media bucket, for example `https://my-vod-media.s3.eu-central-003.backblazeb2.com`.
3. Under **Security → S3 Authentication**, turn on AWS S3 authentication and enter the read-only key and the region.
4. In the settings for headers, turn on CORS headers and add `ts` to the file extensions they apply to.
5. Add `media.example.com` as a custom hostname and turn on **Force SSL**.

The Volume network has far fewer locations than the Standard one. Try it with viewers in your regions before you decide.

## Signed addresses

Segments are encrypted, so nobody can watch them without a key. But anyone who knows an address can load the file, and you pay for the traffic. With `CDN_SIGNING`, the CDN only answers addresses that the API has signed for a playback session. A signature opens the files of one video and expires with the session. When the player extends the session, it gets a new one and goes on.

- Segments and the previews on the seek bar are signed. Poster images stay public, because pages show them without a session.
- A signature cannot be taken back: after you end a session, its addresses work until they expire. The keys stop at once.
- On iPhones and iPads the system player has to load the video again whenever a session is extended, which viewers may notice as a short pause. Give tokens there a lifetime longer than the video.

Do it in this order: set the variables, restart the API, and only then let the CDN check signatures. A CDN that does not check them yet ignores them. Players that were open before the restart have addresses without a signature, so choose a quiet moment, or wait until their sessions have ended.

### Cloudflare, and other CDNs that run scripts

```sh
CDN_SIGNING=hmac
CDN_SIGNING_KEY=<openssl rand -hex 32>
```

1. Create a Worker with the code of [`verify-segments.js`](../deploy/cloudflare/verify-segments.js).
2. Give it a secret with the name `SIGNING_KEY` and the value of `CDN_SIGNING_KEY`.
3. Add the route `media.example.com/videos/*` in your zone.

The Worker runs for every segment, also for cached ones. The free plan ends at 100,000 requests a day, about 160 hours of video. The paid plan costs $5 a month with 10 million requests and $0.30 for each further million.

On another CDN, check the same thing in its own language. The query has `path`, the folder that is open, `expires` in Unix seconds, and `signature`: HMAC-SHA256 of `path`, a line break and `expires`, in base64url. Leave the query out of the cache key.

### CloudFront

```sh
CDN_SIGNING=cloudfront
CDN_SIGNING_KEY=<base64 of private_key.pem>
CDN_SIGNING_KEY_ID=K2JCJMDEHXQW5F
```

1. Create a key pair: `openssl genrsa -out private_key.pem 2048`, then `openssl rsa -pubout -in private_key.pem -out public_key.pem`.
2. In CloudFront, add `public_key.pem` under **Public keys** and put it into a **key group**. Its ID is `CDN_SIGNING_KEY_ID`.
3. Add a behaviour for the path `/videos/*` with the settings of the default one, and choose **Restrict viewer access: Yes** with your key group.
4. `base64 -w0 private_key.pem` prints the value of `CDN_SIGNING_KEY`.

### Bunny CDN

```sh
CDN_SIGNING=bunny
CDN_SIGNING_KEY=<token authentication key of the pull zone>
```

1. In the pull zone, turn on **Security → Token Authentication** and copy its key. Leave the validation of IP addresses off.
2. Token authentication covers the whole zone. Add an edge rule with the action **Disable Token Authentication** for `https://media.example.com/images/*`, so that poster images stay public.

## Deleted videos

Seven days after somebody deletes a video, its files leave the storage and its keys are destroyed. Copies at the CDN can stay longer, up to a year. Nobody can decrypt the segments any more, but the poster images are readable. Give open-vod access to the CDN, and it removes both:

| Driver | Variables | Access it needs |
| --- | --- | --- |
| `cloudflare` | `CDN_ZONE_ID`, `CDN_API_TOKEN` | An API token with the permission **Cache Purge** for the zone |
| `cloudfront` | `CDN_ZONE_ID`: the distribution ID | The S3 access key also needs `cloudfront:CreateInvalidation` for the distribution. AWS charges for more than 1,000 paths a month; a video takes two |
| `bunny` | `CDN_API_TOKEN` | An API key. A scoped key with `PullZone.Purge` is enough |

When the CDN does not answer, the worker tries again ten minutes later. `generic` has no such access.

The automated tests check the signatures and these requests against the documentation of each CDN, not against real accounts. Try both with your own account before you rely on them.

## Your own storage without a CDN

`CDN_DRIVER=none` suits a small group of viewers, a private network and development. All traffic then comes out of the storage server.

## Changing the CDN

Playlists are made anew for every session, so nothing has to be packaged again:

1. Set up the new CDN and change `CDN_DRIVER` and `CDN_BASE_URL`.
2. Restart the API: `docker compose up -d api worker`.

New sessions use the new address. Keep the old one for as long as sessions can last, 24 hours by default.
