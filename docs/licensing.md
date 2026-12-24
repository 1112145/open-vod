# FFmpeg and codec licensing

This page is about people who **pass on** open-vod images or offer video services. It is a summary, not legal advice.

## FFmpeg

The worker runs the `ffmpeg` program from Debian as a separate process. Debian builds it with GPL parts such as x264, so the binary is under the **GPL, version 2 or later**. open-vod does not link to it.

- **You run the images for yourself:** nothing to do.
- **You give the worker image to others**, for example in a registry or on a customer's server: the GPL applies to the FFmpeg inside. Keep its license texts, which are in `/usr/share/doc` of the image, and offer the matching source code. Debian publishes it at [sources.debian.org](https://sources.debian.org/src/ffmpeg/) and [snapshot.debian.org](https://snapshot.debian.org/package/ffmpeg/). Find the version with:

  ```sh
  docker compose run --rm --no-deps worker dpkg-query -W ffmpeg libx264-164
  ```

## Patents on codecs

A software license is not a patent license. H.264 and AAC are covered by patent pools in some countries:

- **H.264:** [Via LA](https://www.via-la.com/licensing-programs/avc-h-264/) runs the pool. Its terms depend on whether you ship encoders or decoders, and on whether viewers pay for the videos.
- **AAC:** [Via LA](https://www.via-la.com/licensing-programs/aac/) licenses makers of encoders and decoders.

Read their current terms, or ask a lawyer, before you sell a product or a paid video service built on open-vod.

## open-vod itself

The server side is AGPL-3.0-only: if you change it and let others use it over a network, offer them your source code. The player and the client libraries are MIT. See the [README](../README.md#license).
