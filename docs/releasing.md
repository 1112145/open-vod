# Releasing

A tag such as `v0.1.0` starts [`release.yml`](../.github/workflows/release.yml). It publishes the images `open-vod-api`, `-worker`, `-dashboard` and `-player` for amd64 and arm64 on GHCR, with an SBOM, and signs them with cosign. The Helm chart follows as `oci://ghcr.io/1112145/charts/open-vod`, with the same version.

Pull requests that change a Dockerfile, the dependencies or the workflow build the same images without publishing them. To rehearse the rest, tag `v0.1.0-rc.1` first: a version with a suffix never moves the tags `0.1` and `latest`.

## Before the tag

1. CI is green on `main`.
2. The workflow [Devices](../.github/workflows/devices.yml) is green, and someone [checked](compatibility.md#checking-a-device-by-hand) an iPhone and an Android phone by hand.
3. The storage tests ran against [R2 and S3](development.md#storage-tests-against-the-cloud).
4. The quickstart takes less than five minutes on a machine that never had open-vod.
5. Nothing breaks what [Versions and stability](stability.md) promises. CI compares the API with the last 1.x release; look at the rest yourself.
6. [`CHANGELOG.md`](../CHANGELOG.md) has the version, the date and what operators must do.
7. `version` in every `package.json` and in `apps/api/src/version.ts` is the new one, and `pnpm generate` ran.

## The tag

```sh
git tag -s v0.1.0 -m "open-vod 0.1.0"
git push origin v0.1.0
```

## After it

1. Check that the four images and the chart can be pulled without signing in to GHCR. A package is private when it is published for the first time.
2. Check a signature:

   ```sh
   cosign verify ghcr.io/1112145/open-vod-api:0.1.0 \
     --certificate-oidc-issuer https://token.actions.githubusercontent.com \
     --certificate-identity-regexp '^https://github.com/1112145/open-vod/'
   ```

3. Start the release from the images, with `docker-compose.release.yml`.
4. Publish the SDK: `pnpm --filter @open-vod/sdk build && pnpm --filter @open-vod/sdk publish`. It needs an account in the npm organisation `open-vod`.
5. Publish the GitHub release with the text of the changelog.
