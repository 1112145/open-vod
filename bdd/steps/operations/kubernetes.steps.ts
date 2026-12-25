import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Given, Then, When } from "@cucumber/cucumber";
import { useDefaultLibrary } from "../../support/accounts.js";
import { makeClip } from "../../support/media.js";
import { openHostPage, pressPlay } from "../../support/playback.js";
import {
  repoRoot,
  runDocker,
  TEST_MASTER_KEY,
  TEST_S3_ACCESS_KEY_ID,
  TEST_S3_SECRET_ACCESS_KEY,
} from "../../support/stack.js";
import { uploadVideo, waitForVersion } from "../../support/videos.js";
import { waitFor } from "../../support/wait.js";
import type { OpenVodWorld } from "../world.js";

interface KubernetesWorld extends OpenVodWorld {
  kubeconfig: string;
}

const run = promisify(execFile);
const CLUSTER = "open-vod-k3s";
const NAMESPACE = "open-vod";
const at = (name: string): string => `http://${name}.localhost:17080`;

const helm = async (args: string[]): Promise<string> =>
  (await run("helm", args, { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 })).stdout;

const kubectl = (...args: string[]): Promise<string> =>
  runDocker(["exec", CLUSTER, "kubectl", "-n", NAMESPACE, ...args], process.env);

async function addressOf(world: OpenVodWorld, service: string): Promise<string> {
  const id = (await world.runCompose(["ps", "-q", service])).trim();
  const format = "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}";
  return (await runDocker(["inspect", "-f", format, id], process.env)).trim();
}

/** Installs the chart with a database of its own. The storage is that of the Compose stack. */
async function install(
  world: KubernetesWorld,
  extra: { worker?: object; gpuWorker?: object } = {},
): Promise<void> {
  const stackApiUrl = world.apiUrl;
  await world.useOwnDatabase({ empty: true });
  world.cleanups.push(async () => {
    await helm(["uninstall", "open-vod", "-n", NAMESPACE, "--kubeconfig", world.kubeconfig, "--wait"]);
    // The API of the cluster allowed its own addresses to use the storage. This one takes over again.
    await world.runCompose(["restart", "api"]);
    await waitFor("the API of the stack", async () =>
      fetch(`${stackApiUrl}/readyz`).then((res) => res.ok, () => false),
    );
  });

  const database = new URL(world.databaseUrl);
  database.host = `${await addressOf(world, "postgres")}:5432`;
  const values = {
    image: { tag: "bdd" },
    urls: { api: at("api"), dashboard: at("dashboard"), player: at("player") },
    config: {
      S3_ENDPOINT: `http://${await addressOf(world, "garage")}:3900`,
      S3_PUBLIC_ENDPOINT: world.s3Endpoint,
      S3_REGION: "garage",
      S3_FORCE_PATH_STYLE: "true",
      CDN_BASE_URL: world.mediaUrl,
    },
    secrets: {
      DATABASE_URL: database.href,
      KEY_ENCRYPTION_KEY: TEST_MASTER_KEY,
      S3_ACCESS_KEY_ID: TEST_S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: TEST_S3_SECRET_ACCESS_KEY,
    },
    ingress: { enabled: true },
    ...extra,
    worker: { resources: { requests: { cpu: "50m", memory: "128Mi" } }, ...extra.worker },
  };
  const file = join(world.kubeconfig, "..", "values.json");
  await writeFile(file, JSON.stringify(values));
  await helm([
    ...["upgrade", "--install", "open-vod", "deploy/helm/open-vod", "-f", file, "-n", NAMESPACE],
    ...["--create-namespace", "--kubeconfig", world.kubeconfig, "--wait", "--timeout", "4m"],
  ]);

  world.apiUrl = at("api");
  world.playerUrl = at("player");
  await waitFor("the cluster to pass requests on", async () =>
    fetch(`${world.apiUrl}/readyz`).then((res) => res.ok, () => false),
  );
  await useDefaultLibrary(world);
}

/** Names of the worker pods that are running. */
async function workerPods(): Promise<string[]> {
  const output = await kubectl(
    ...["get", "pods", "--field-selector=status.phase=Running", "-o", "name"],
    ...["-l", "app.kubernetes.io/component in (worker,worker-extra)"],
  );
  return output.trim().split("\n").filter(Boolean);
}

Given("a Kubernetes cluster with KEDA", async function (this: KubernetesWorld) {
  // Started by bdd/kubernetes/start.sh, which takes a while.
  if (process.env.BDD_KUBERNETES !== "1") return "skipped";
  const folder = await mkdtemp(join(tmpdir(), "open-vod-kubernetes-"));
  this.cleanups.push(() => rm(folder, { recursive: true }));
  this.kubeconfig = join(folder, "kubeconfig");
  const config = await runDocker(["exec", CLUSTER, "cat", "/etc/rancher/k3s/k3s.yaml"], process.env);
  await writeFile(this.kubeconfig, config.replace("127.0.0.1:6443", "127.0.0.1:17443"), { mode: 0o600 });
  return undefined;
});

When("the operator installs the chart", { timeout: 300_000 }, async function (this: KubernetesWorld) {
  await install(this);
});

Then(
  "the API, worker, player and dashboard of the cluster become ready",
  async function (this: KubernetesWorld) {
    for (const part of ["api", "worker", "player", "dashboard"]) {
      await kubectl("rollout", "status", `deployment/open-vod-${part}`, "--timeout=60s");
    }
    const page = await (await fetch(at("dashboard"))).text();
    assert.match(page, /<div id="app">/);
  },
);

Then("a video uploaded to the cluster can be played", async function (this: KubernetesWorld) {
  await this.allowOrigins(this.pageOrigin);
  const id = await uploadVideo(this, await makeClip({ width: 640, height: 360, seconds: 10 }));
  await waitForVersion(this, id);
  await openHostPage(this, id);
  await pressPlay(this);
  await this.waitForPlayback("the video to play", (state) => state.time > 1 && state.width > 0);
});

Then("the metrics cannot be read from outside the cluster", async function (this: KubernetesWorld) {
  assert.doesNotMatch(await (await fetch(`${this.apiUrl}/metrics`)).text(), /openvod_/);
  const inside = await kubectl(
    ...["exec", "deployment/open-vod-api", "-c", "api", "--", "node", "-e"],
    'fetch("http://127.0.0.1:3000/metrics").then((r) => r.text()).then(console.log)',
  );
  assert.match(inside, /openvod_queued_jobs/);
});

Given(
  "open-vod in the cluster with {int} worker and up to {int} more while jobs wait",
  { timeout: 300_000 },
  async function (this: KubernetesWorld, replicas: number, maxWorkers: number) {
    await install(this, {
      worker: {
        replicas,
        autoscaling: { enabled: true, maxWorkers, pollingInterval: 5, idleSeconds: 10 },
      },
    });
  },
);

When(
  "{int} videos are uploaded to the cluster at the same time",
  async function (this: KubernetesWorld, count: number) {
    const clip = await makeClip({ width: 1280, height: 720, seconds: 60 });
    this.batchVideoIds = await Promise.all(Array.from({ length: count }, () => uploadVideo(this, clip)));
  },
);

Then("more workers start", async function (this: KubernetesWorld) {
  await waitFor("more than one worker", async () => (await workerPods()).length > 1, {
    timeoutMs: 100_000,
    everyMs: 1000,
  });
});

Then(
  "every video becomes ready without a job being interrupted",
  { timeout: 420_000 },
  async function (this: KubernetesWorld) {
    await waitFor(
      "every video to be ready",
      async () => {
        const { rows } = await this.getPool().query<{ status: string }>("SELECT status FROM videos");
        assert.ok(rows.every((row) => row.status !== "failed"));
        return rows.length === this.batchVideoIds.length && rows.every((row) => row.status === "ready");
      },
      { timeoutMs: 400_000, everyMs: 2000 },
    );
    const { rows } = await this.getPool().query("SELECT queue FROM jobs WHERE attempts > 1");
    assert.deepEqual(rows, []);
  },
);

Then(
  "only {int} worker is left when there is nothing more to do",
  async function (this: KubernetesWorld, count: number) {
    await waitFor("the other workers to end", async () => (await workerPods()).length === count, {
      timeoutMs: 100_000,
      everyMs: 1000,
    });
    // They ended by themselves, in good order.
    const jobs = await kubectl("get", "jobs", "-o", "jsonpath={.items[*].status.failed}");
    assert.equal(jobs.trim(), "");
  },
);

interface WorkerDeployment {
  spec: {
    template: {
      spec: {
        containers: [
          { env: { name: string; value: string }[]; resources: { limits: Record<string, string> } },
        ];
      };
    };
  };
}

async function readWorkers(name: string): Promise<{ transcoder: string | undefined; cards: string | undefined }> {
  const deployment = JSON.parse(
    await kubectl("get", "deployment", name, "-o", "json"),
  ) as WorkerDeployment;
  const [container] = deployment.spec.template.spec.containers;
  return {
    transcoder: container.env.find((item) => item.name === "TRANSCODER")?.value,
    cards: container.resources.limits["nvidia.com/gpu"],
  };
}

When(
  "the operator turns on workers with a graphics card",
  { timeout: 300_000 },
  async function (this: KubernetesWorld) {
    // No pods, because this cluster has no such card.
    await install(this, { gpuWorker: { enabled: true, replicas: 0 } });
  },
);

Then("they ask for {int} graphics card and encode on it", async function (count: number) {
  assert.deepEqual(await readWorkers("open-vod-gpu-worker"), {
    transcoder: "ffmpeg-nvenc",
    cards: String(count),
  });
});

Then("the other workers stay as they are", async function () {
  assert.deepEqual(await readWorkers("open-vod-worker"), { transcoder: undefined, cards: undefined });
});
