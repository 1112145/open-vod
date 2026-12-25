# Kubernetes

The Helm chart in [`deploy/helm/open-vod`](../deploy/helm/open-vod) runs the API, the dashboard, the player and the workers. For one machine, [Docker Compose](self-hosting.md) is simpler.

You bring:

- Kubernetes 1.25 or newer and Helm 3.8 or newer
- A Postgres 16 database
- [Object storage](storage.md) with two buckets, and usually a [CDN](cdn.md)
- An ingress controller, with certificates for three addresses

## Install

1. Put the secret settings into a Secret. Keep a copy of `KEY_ENCRYPTION_KEY` outside the cluster: without it, no video can be played again.

   ```sh
   kubectl create namespace open-vod
   kubectl create secret generic open-vod-secrets --namespace open-vod \
     --from-literal=DATABASE_URL='postgres://openvod:password@postgres.database.svc.cluster.local:5432/openvod' \
     --from-literal=KEY_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
     --from-literal=S3_ACCESS_KEY_ID='...' \
     --from-literal=S3_SECRET_ACCESS_KEY='...'
   ```

2. Write your `values.yaml`:

   ```yaml
   existingSecret: open-vod-secrets

   urls:
     api: https://vod-api.example.com
     dashboard: https://vod.example.com
     player: https://vod-player.example.com

   config:
     S3_ENDPOINT: https://<account>.r2.cloudflarestorage.com
     CDN_BASE_URL: https://vod-media.example.com

   ingress:
     enabled: true
     className: nginx
     annotations:
       cert-manager.io/cluster-issuer: letsencrypt
     tls:
       - secretName: open-vod-tls
         hosts: [vod.example.com, vod-api.example.com, vod-player.example.com]
   ```

   `config` takes every setting of [Configuration](configuration.md) that is not secret. Secret ones, such as `SMTP_URL`, go into the Secret.

3. Install a release, or the chart of a checkout with `deploy/helm/open-vod` as its address:

   ```sh
   helm install open-vod oci://ghcr.io/1112145/charts/open-vod --version 0.3.0 \
     --namespace open-vod --values values.yaml
   ```

4. Open the dashboard and create the owner's account.

The command line is in the pods of the API:

```sh
kubectl exec -n open-vod deploy/open-vod-api -- open-vod create-api-key "Imports"
```

If you change the Secret, restart the pods yourself: `kubectl rollout restart deployment -n open-vod`. Changed values do that on their own.

## Upgrade

[Make a backup](backup-restore.md), read the [changelog](../CHANGELOG.md) and run `helm upgrade` with the new `--version`. New pods bring the database up to date before they start. A worker that is replaced in the middle of a video hands its job to another one, which starts that step again.

## Workers

`worker.replicas` sets how many workers are always there. Each works on one job at a time by default, and FFmpeg uses every processor core that it can get: give one worker 4 to 8 cores rather than running many small ones.

`worker.tmp.sizeLimit` must hold the source and its renditions, about twice your largest file.

### More workers while jobs wait

With [KEDA](https://keda.sh) in the cluster, more workers start when jobs are waiting:

```yaml
worker:
  replicas: 1
  autoscaling:
    enabled: true
    maxWorkers: 10
config:
  # Several workers then share one long video.
  ENCODING_CHUNK_SECONDS: 300
```

These workers are Kubernetes Jobs. Each takes work until there is none for a minute, and then ends by itself. None is stopped in the middle of a video, as would happen to the pods of a Deployment that gets smaller. With an autoscaler for the nodes, machines are only there while there is something to encode.

Keep one permanent worker. It also does the housekeeping, such as removing deleted videos.

KEDA counts the waiting jobs in Postgres, from its own namespace. `DATABASE_URL` therefore needs the full name of the host, such as `postgres.database.svc.cluster.local`. You can also give KEDA an account that may only read `pgboss.job`, in another Secret: `worker.autoscaling.databaseSecret`.

### Graphics cards

```yaml
gpuWorker:
  enabled: true
  nodeSelector:
    cloud.google.com/gke-accelerator: nvidia-tesla-t4
```

These workers encode with [NVENC](self-hosting.md#nvidia-graphics-cards) and ask for one card each. The nodes need [NVIDIA's device plugin](https://github.com/NVIDIA/k8s-device-plugin), and with some setups `gpuWorker.runtimeClassName: nvidia`. They take the same jobs as the other workers, so set `worker.replicas: 0` if every video should go to a card. `gpuWorker.autoscaling` works as above.

## Monitoring

`/metrics` has no password, so the ingress does not pass it on. Prometheus reads it inside the cluster, from port 3000 of the API and port 3001 of the workers. [Monitoring](monitoring.md) explains what is in it. Annotations for Prometheus go into `api.podAnnotations` and `worker.podAnnotations`.
