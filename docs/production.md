# Running it in production

What to decide and set up before viewers depend on your instance, and what to do regularly after that. [Self-hosting](self-hosting.md) and [Kubernetes](kubernetes.md) explain how to install it.

## What stops when something fails

| Part | Without it | More than one? |
| --- | --- | --- |
| Postgres | Nobody can start a video. Open players go on until they need the next playlist or key | A standby, or a managed database |
| API | The same | Any number, behind a load balancer that checks `/readyz` |
| Player | Nobody can open a video | Any number. It only serves files |
| CDN and media bucket | Videos stop | Your provider's job |
| Private bucket | Uploads and processing stop. Videos play | Your provider's job |
| Worker | New videos wait. Everything else works | [Any number](self-hosting.md#more-workers) |
| Dashboard | Nobody can manage videos by hand | Any number. It only serves files |

So put your effort into Postgres and the API, in this order. Workers may come and go: they can run on cheap machines that are taken away at times.

## Sizing

| Part | Start with | It grows with |
| --- | --- | --- |
| API | 1 core, 512 MB | Viewers who start a video at the same time, and [TUS uploads](api.md#uploads-with-tus), which pass through it |
| Postgres | 1 core, 1 GB, 10 GB of disk | Playback sessions, which it keeps for 90 days |
| Worker | 4 cores, 4 GB, and a disk of twice your largest file | Hours of new video per day |
| Player, dashboard | 128 MB each | Hardly at all |

The server does not send video to viewers, so their number matters mostly for the CDN bill. [CDN delivery](cdn.md) compares what that costs.

**Workers.** Run the [benchmark](self-hosting.md#size-of-the-server) on the machine you have in mind. It prints how many minutes of video a worker encodes per minute. With a result of 2, one worker needs 5 hours for 10 hours of video. Plan for the busiest day, or let [KEDA](kubernetes.md#more-workers-while-jobs-wait) start workers when jobs wait.

**Storage.** Per video, open-vod keeps the source, the clean renditions and the encrypted segments. Count the size of your sources, plus at most 9 GB for each hour in 1080p. Fewer [qualities](admin-guide.md#settings) need less.

**Moving a large library.** Imported videos wait behind those that people upload, so you can import at any time. Add workers for that week and remove them afterwards.

## Before the first viewer

- [ ] `KEY_ENCRYPTION_KEY` is in a password manager or secret store, apart from the database backups. **Without it, no video can ever be played again**
- [ ] The database is [backed up](backup-restore.md) every night to another place, and you restored it once
- [ ] The private bucket has versioning or a copy, and nobody can read it without signing in
- [ ] `/metrics` and Postgres cannot be reached from the internet
- [ ] The reverse proxy passes on the [address of the viewer](configuration.md#network), so that limits count viewers and not the proxy
- [ ] The clocks of all servers are synchronised. Tokens are valid for a short time only
- [ ] Owners use [two-factor authentication](admin-guide.md#two-factor-authentication) or your identity provider
- [ ] Each library lists the [sites that may embed it](embedding.md), and its embed secret is only on your server
- [ ] A video plays on your site from another network, on a phone too
- [ ] Someone gets the alerts below

## Monitoring

[`deploy/monitoring`](../deploy/monitoring) has a Prometheus configuration, a Grafana dashboard and these alerts:

| Alert | First thing to do |
| --- | --- |
| `OpenVodApiDown` | Look at `docker compose ps` and the log of the API. If `/healthz` answers and `/readyz` does not, it is Postgres |
| `OpenVodJobsFail` | Open the video in the dashboard. It shows [the reason](api.md#status) |
| `OpenVodQueueStuck` | Look at the log of the workers. Often their disk is full or the storage cannot be reached |
| `OpenVodManyRefusedTokens` | Check the clock of the server that signs embed tokens, then whether its secret was replaced |

Also watch what open-vod cannot see: the free disk space of Postgres and the workers, the expiry of certificates, and the bill of your CDN. [Monitoring](monitoring.md) describes every metric, the logs and what they say about viewers.

## Upgrades

1. Read the [changelog](../CHANGELOG.md) up to the new version. [Within a major version](stability.md), nothing you use goes away.
2. Back up the database.
3. Upgrade a copy first, if you have one. The backup you restored for the test above is a good one.
4. [Upgrade](self-hosting.md#upgrades), or `helm upgrade` on [Kubernetes](kubernetes.md#upgrade). Viewers can keep watching.
5. Start a video, and upload a short one.

**Going back.** The changes of a release to the database also work with the release before it, so you can go back one release without touching the database: start the older images again. To go back further, restore the backup.

Upgrade Postgres itself as its own documentation says. open-vod is tested with Postgres 16.

## Every now and then

| | |
| --- | --- |
| Every month | Install the newest release. It brings the security updates of the base images |
| Every three months | Restore a backup on another machine and play a video there |
| When someone leaves | Remove them under **People**, and revoke API keys they knew |
| When a secret may have leaked | Replace the [embed secret](admin-guide.md#settings) without a pause, or the API key |
