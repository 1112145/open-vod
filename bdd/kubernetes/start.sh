#!/bin/sh
# Starts a small Kubernetes cluster (k3s, in one container) next to the stack of the scenarios,
# with KEDA and the images of that stack. Postgres and the storage are those of the stack.
#   sh bdd/kubernetes/start.sh          start, or load the images again
#   docker rm -fv open-vod-k3s          remove
set -eu

STACK=${COMPOSE_PROJECT_NAME:-open-vod-bdd}
CLUSTER=open-vod-k3s
KEDA_VERSION=${KEDA_VERSION:-2.21.2}

kube() { docker exec -i "$CLUSTER" kubectl "$@"; }

if ! docker inspect "$CLUSTER" > /dev/null 2>&1; then
  docker run -d --privileged --name "$CLUSTER" --network "${STACK}_default" \
    --tmpfs /run --tmpfs /var/run \
    -p 127.0.0.1:17080:80 -p 127.0.0.1:17443:6443 \
    rancher/k3s:v1.33.5-k3s1 server --disable metrics-server --tls-san 127.0.0.1 > /dev/null
fi

tries=0
until kube wait --for=condition=Ready node --all --timeout=60s > /dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || { echo "The cluster did not start" >&2; exit 1; }
  sleep 2
done

images=""
for part in api worker dashboard player; do
  docker tag "$STACK-$part" "ghcr.io/1112145/open-vod-$part:bdd"
  images="$images ghcr.io/1112145/open-vod-$part:bdd"
done
# shellcheck disable=SC2086
docker save $images | docker exec -i "$CLUSTER" ctr -n k8s.io images import - > /dev/null

kube apply --server-side -f \
  "https://github.com/kedacore/keda/releases/download/v$KEDA_VERSION/keda-$KEDA_VERSION.yaml" > /dev/null
kube -n keda rollout status deployment --timeout=300s
echo "The cluster is ready"
