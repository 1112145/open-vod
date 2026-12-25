# Backup and restore

| What | Where | If you lose it |
| --- | --- | --- |
| **Master key** `KEY_ENCRYPTION_KEY` | Your `.env` | Nothing plays. The clean renditions are safe, but the keys in the database are useless |
| **Database** | Postgres | open-vod no longer knows any video |
| **Private bucket** | Object storage | Videos still play, but cannot be repackaged |
| **Media bucket** | Object storage | Can be made again from the private bucket |

Keep the master key in a password manager or a secret store, **not next to the database backups**. Someone who has both can decrypt every video.

## Back up the database

A dump every night is a good start:

```sh
docker compose exec -T postgres pg_dump -U openvod -Fc openvod > open-vod-$(date +%F).dump
```

Copy it to another place. Everything since the last dump is lost in a disaster. To lose seconds instead of a day, archive the write-ahead log with [pgBackRest](https://pgbackrest.org) or [WAL-G](https://github.com/wal-g/wal-g), or use a managed Postgres with point-in-time recovery.

For the private bucket, use what your provider offers, such as versioning or replication to a second bucket. The media bucket needs no backup.

## Restore

On the new server, with the **same** `KEY_ENCRYPTION_KEY`, buckets and addresses in `.env`:

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U openvod --exit-on-error -d openvod < open-vod-2026-12-24.dump
docker compose up -d --build
```

Restore into an empty database. If open-vod already started once, it has created its tables: drop and create the database first.

Existing videos play right away. With another master key the API refuses to start and says that the content keys cannot be unwrapped.

Uploads and jobs from after the backup are missing. Start them again.

## The media bucket was lost

Create the bucket again and package every video from its clean renditions. Nothing is encoded, so this is fast. Poster images and seek previews are made again too:

```sh
docker compose exec -e OPEN_VOD_API_KEY=ovk_… api open-vod repackage --all
```

## Try it

Restore a backup on another machine now and then. A backup that nobody has restored is only a hope. The test suite does the same steps for every change, in [`backup_restore.feature`](../bdd/features/operations/backup_restore.feature).
