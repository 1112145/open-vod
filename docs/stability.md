# Versions and stability

open-vod follows [Semantic Versioning](https://semver.org). From 1.0 on, you can install every 1.x release over an older one without changing the programs and pages that use it. Before 1.0, a minor version may break something, and the [changelog](../CHANGELOG.md) says what.

## What stays the same within a major version

| Part | What you can rely on |
| --- | --- |
| [API](api-reference.md) | Requests, answers and error codes under `/v1`, and [TUS](api.md#uploads-with-tus) at `/tus` |
| [Webhooks](webhooks.md) | Event types, their data and the signature |
| [Embedding](embedding.md) | The addresses of the player, their parameters, the format of embed tokens and the player.js methods and events |
| [Native apps](native-apps.md) | The requests this guide describes |
| [SDK](../packages/sdk-js) | Its methods and types |
| [Command line](admin-guide.md#command-line) | Commands, options and exit codes. Not the text they print |
| [Settings](configuration.md) | Names, meanings and defaults that change what viewers see |
| [Helm chart](kubernetes.md) | Names and meanings of the values |
| Metrics | [The names and labels listed](monitoring.md#metrics) |
| Your data | Every release brings the database of any older release up to date by itself. Videos stay playable |

New things may appear at any time: optional parameters, fields in an answer, event types, statuses, error codes, settings. Write programs so that they ignore what they do not know.

## What may change in any release

- Requests that only open-vod's own dashboard and player make: `/v1/auth/*`, `/v1/videos/{id}/preview`, and everything under `/play`, `/keys` and `/logos` that the guides do not mention. The addresses that an answer gives you do work.
- How the player gets its keys in strict mode, and other details of the [protection](security.md). They change when someone finds a way around them.
- The tables of the database, the names of files in the storage, and the jobs in the queue.
- Log lines, the text of messages, and the look of the dashboard and player.
- What is inside the images: the base image, paths, and the versions of FFmpeg and Node.js.

A security hole may force a change that breaks something sooner. The changelog then says so first.

## When something goes away

1. A minor release marks it as deprecated: in the changelog with its replacement, and for the API also in the reference and as `deprecated: true` in the OpenAPI document.
2. It keeps working for the rest of that major version, and for at least 12 months.
3. A later major release removes it.

## Which versions get fixes

The newest release. Fixes are not carried over to older ones.

## How this is checked

CI compares the OpenAPI document with that of the last 1.x release and fails when a change would break a program. A [scenario](../bdd/features/operations/self_hosting.feature) upgrades an instance while someone watches.
