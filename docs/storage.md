# Storage

open-vod keeps files in two buckets of one S3-compatible storage:

| Bucket | Holds | Who reads it |
| --- | --- | --- |
| `S3_BUCKET_PRIVATE` | Source files and clean, unencrypted renditions | Only the worker. **Never make it public** |
| `S3_BUCKET_MEDIA` | Encrypted segments, playlist templates without keys, poster images, seek previews | Everyone, through the CDN |

Both buckets use the same endpoint and credentials.

## Requirements

- Multipart upload with presigned URLs, `ListParts` and `ListObjectsV2`
- One access key that can read, write, list and delete in both buckets
- CORS rules on both buckets that open-vod, or you, can set

The test suite runs against Garage and SeaweedFS. It also has the same tests for R2 and S3, which need your own credentials: see [Local development](development.md#storage-tests-against-the-cloud).

## Settings per provider

### Garage

Comes with the Compose file. Start it with `--profile local-s3`; a helper creates the buckets and the key from your `.env`. The defaults run one copy on one disk, so back up its volumes, or keep source files elsewhere too. See [Self-hosting](self-hosting.md#4-a-reverse-proxy-with-https) for its public addresses.

### Cloudflare R2

```sh
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_PUBLIC_ENDPOINT=
S3_REGION=auto
S3_FORCE_PATH_STYLE=true
```

Create both buckets, and an API token with **Object Read & Write** for these two buckets. Such a token cannot set CORS rules, so [add them yourself](#cors) and set `S3_MANAGE_CORS=false`.

### AWS S3

```sh
S3_ENDPOINT=https://s3.eu-central-1.amazonaws.com
S3_PUBLIC_ENDPOINT=
S3_REGION=eu-central-1
S3_FORCE_PATH_STYLE=false
```

Keep **Block all public access** on for both buckets; [CloudFront](cdn.md#aws-s3-and-cloudfront) gets access of its own. A policy for the access key:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": ["arn:aws:s3:::my-vod-private/*", "arn:aws:s3:::my-vod-media/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:PutBucketCORS"],
      "Resource": ["arn:aws:s3:::my-vod-private", "arn:aws:s3:::my-vod-media"]
    }
  ]
}
```

### Backblaze B2

```sh
S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
S3_PUBLIC_ENDPOINT=
S3_REGION=eu-central-003
S3_FORCE_PATH_STYLE=true
```

Create an application key that can read and write both buckets; the master key does not work with the S3 API.

### SeaweedFS and others

Use the address of the S3 gateway, `S3_FORCE_PATH_STYLE=true` and the region your gateway expects, often `us-east-1`.

### Bunny Storage

Does not work yet. Its S3 API gives every storage zone its own credentials, and open-vod uses one set for both buckets. Bunny's CDN works with any other storage: see [CDN delivery](cdn.md#bunny-cdn).

## Addresses

The worker and the API use `S3_ENDPOINT`. Browsers send uploads straight to the storage, at `S3_PUBLIC_ENDPOINT`. Set the second one only when the first is not reachable from the internet, or not over HTTPS.

## CORS

Browsers need permission to talk to the storage from the dashboard and the player. The API writes these rules when it starts, unless `S3_MANAGE_CORS=false`. When it may not, it logs the exact rules for your addresses, and you add them in the provider's console.

Private bucket, for uploads from the dashboard:

```json
[
  {
    "AllowedOrigins": ["https://admin.vod.example.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Media bucket, for playback:

```json
[
  {
    "AllowedOrigins": ["https://player.vod.example.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

If a CDN already cached files without these headers, purge its cache once.

## What is where

```
private  sources/<video>/…           the uploaded file of each version
         renditions/<video>/v<n>/…   clean MP4 files, one per quality
media    videos/<video>/…            encrypted segments and playlist templates
         videos/<video>/previews-v…/ seek previews
         images/<video>/…            posters
```

Failed or stopped jobs leave files under `_tmp/`; the worker removes them. Files of a deleted video go after `DELETED_VIDEO_RETENTION`. Replacing or repackaging a video creates a new version, and the files of older versions stay until the video is deleted, so sessions that still play them do not break.
