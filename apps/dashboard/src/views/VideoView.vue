<script setup lang="ts">
import type { Collection, Video } from "@open-vod/sdk";
import { ArrowLeft, Copy } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import AnalyticsPanel from "@/components/AnalyticsPanel.vue";
import CaptionsPanel from "@/components/CaptionsPanel.vue";
import ChaptersPanel from "@/components/ChaptersPanel.vue";
import { Button } from "@/components/ui/button";
import VideoStatus from "@/components/VideoStatus.vue";
import { errorText, hasCode } from "@/lib/api";
import { attempt, confirmAction, copyText } from "@/lib/feedback";
import { collectionOptions, formatDate, formatDuration } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { usePolling } from "@/lib/polling";
import { activeUploads, cancelUpload, retryUpload, uploadSource } from "@/lib/uploads";

const props = defineProps<{ id: string }>();
const router = useRouter();
const { slug, api, path } = useLibrary();

const video = ref<Video | null>(null);
const error = ref("");
const title = ref("");
const collectionId = ref("");
const collections = ref<Collection[]>([]);
const options = computed(() => collectionOptions(collections.value));
const previewUrl = ref("");
const busy = ref(false);

const isProcessing = computed(() =>
  ["uploaded", "processing"].includes(video.value?.latestVersion?.status ?? ""),
);
const localUpload = computed(() => activeUploads.get(props.id));
const isDirty = computed(
  () =>
    video.value !== null &&
    (title.value !== video.value.title || collectionId.value !== (video.value.collectionId ?? "")),
);

function show(next: Video): void {
  // Keep what someone is typing while the page refreshes itself.
  if (!isDirty.value) {
    title.value = next.title;
    collectionId.value = next.collectionId ?? "";
  }
  video.value = next;
}

const { reload } = usePolling(async () => {
  try {
    show(await api.videos.get(props.id));
    error.value = "";
  } catch (cause) {
    error.value = errorText(cause);
    if (hasCode(cause, "video_not_found")) video.value = null;
  }
  return isProcessing.value || video.value?.upload ? 2_000 : 15_000;
});
void api.collections.list().then((found) => (collections.value = found), () => undefined);
watch(localUpload, () => void reload());

// The preview belongs to one version, so a new one gets a new preview.
watch(
  () => video.value?.version,
  async (version) => {
    previewUrl.value = "";
    if (version == null) return;
    await attempt(async () => {
      previewUrl.value = (await api.videos.preview(props.id)).url;
    });
  },
);

async function run(action: () => Promise<unknown>, success?: string): Promise<void> {
  busy.value = true;
  await attempt(action, success);
  busy.value = false;
  await reload();
}

const save = () =>
  run(async () => {
    const saved = await api.videos.update(props.id, {
      title: title.value,
      collectionId: collectionId.value || null,
    });
    title.value = saved.title;
    video.value = saved;
  }, "Saved");

function chooseFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file && video.value) {
    const current = video.value;
    void run(() => uploadSource(slug, current, file)).finally(() => (input.value = ""));
  }
}

async function remove(): Promise<void> {
  const confirmed = await confirmAction({
    title: `Delete "${video.value?.title}"?`,
    text: "It stops playing at once, everywhere it is embedded. Its files are removed from storage later.",
    action: "Delete video",
  });
  if (!confirmed) return;
  if (await attempt(() => api.videos.remove(props.id), "Video deleted")) {
    await router.push(path("videos"));
  }
}
</script>

<template>
  <RouterLink :to="path('videos')" class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft class="size-4" /> Videos</RouterLink>
  <p v-if="error" class="mt-4 text-sm text-destructive" role="alert">{{ error }}</p>

  <template v-if="video">
    <h1 class="mt-2 break-words text-2xl font-semibold">{{ video.title }}</h1>
    <div class="mt-5 grid gap-6 xl:grid-cols-[3fr_2fr]">
      <div class="space-y-6">
        <div class="aspect-video overflow-hidden rounded-lg bg-black">
          <iframe v-if="previewUrl" :src="previewUrl" title="Preview" class="size-full" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" />
          <p v-else-if="video.version === null" class="flex size-full items-center justify-center p-4 text-center text-sm text-white/70">The preview appears here when the video is ready.</p>
        </div>

        <section class="panel p-5">
          <h2 class="font-medium">Embed code</h2>
          <p class="hint !mt-1">
            Your server replaces <code>{token}</code> with a signed token for each viewer. The page's address must be one
            of the allowed sites in Settings.
          </p>
          <textarea class="field mt-3 !h-24 py-2 font-mono text-xs" readonly aria-label="Embed code" :value="video.embed.html" />
          <Button class="mt-2" size="sm" variant="outline" @click="copyText(video.embed.url, 'Embed URL')"><Copy class="size-4" /> Copy embed URL</Button>
          <Button class="mt-2 ml-2" size="sm" variant="outline" @click="copyText(video.embed.html, 'Embed code')"><Copy class="size-4" /> Copy embed code</Button>
        </section>

        <AnalyticsPanel v-if="video.version !== null" :video-id="id" />
      </div>

      <div class="space-y-6">
        <section class="panel p-5">
          <VideoStatus :video="video" />
          <p v-if="video.latestVersion?.error && video.status === 'ready'" class="mt-2 text-sm text-destructive">
            <template v-if="video.latestVersion.version === video.version">
              Some qualities are missing: {{ video.latestVersion.error.message }}. Viewers get the others.
            </template>
            <template v-else>
              Version {{ video.latestVersion.version }} failed: {{ video.latestVersion.error.message }}. Viewers still
              get version {{ video.version }}.
            </template>
          </p>
          <dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt class="text-muted-foreground">Length</dt><dd>{{ formatDuration(video.durationSeconds) }}</dd>
            <template v-if="video.width"><dt class="text-muted-foreground">Source</dt><dd>{{ video.width }} × {{ video.height }}</dd></template>
            <template v-if="video.renditions.length"><dt class="text-muted-foreground">Qualities</dt><dd>{{ video.renditions.map((r) => r.name).join(", ") }}</dd></template>
            <template v-if="video.version"><dt class="text-muted-foreground">Version</dt><dd>{{ video.version }}</dd></template>
            <dt class="text-muted-foreground">Added</dt><dd>{{ formatDate(video.createdAt) }}</dd>
            <dt class="text-muted-foreground">ID</dt><dd class="break-all font-mono text-xs leading-5">{{ video.id }}</dd>
          </dl>
        </section>

        <form class="panel space-y-4 p-5" @submit.prevent="save">
          <div>
            <label class="label" for="title">Title</label>
            <input id="title" v-model="title" class="field" required maxlength="500" />
          </div>
          <div>
            <label class="label" for="collection">Collection</label>
            <select id="collection" v-model="collectionId" class="field">
              <option value="">None</option>
              <option v-for="option in options" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </div>
          <Button type="submit" :disabled="busy || !isDirty">Save</Button>
        </form>

        <CaptionsPanel :video="video" @changed="reload" />
        <ChaptersPanel :video="video" @changed="reload" />

        <section class="panel p-5">
          <h2 class="font-medium">Source file</h2>
          <template v-if="localUpload">
            <p class="hint">{{ localUpload.filename }}</p>
            <div class="mt-3 flex gap-2">
              <Button v-if="localUpload.error" size="sm" @click="retryUpload(id)">Continue upload</Button>
              <Button size="sm" variant="outline" @click="run(() => cancelUpload(slug, id, localUpload!.fileId))">Cancel upload</Button>
            </div>
          </template>
          <template v-else>
            <p class="hint">
              <template v-if="video.upload">The upload of "{{ video.upload.filename }}" is not finished. Choose the same file to continue.</template>
              <template v-else-if="video.version !== null">Viewers keep watching the current version until the new one is ready.</template>
              <template v-else>Choose the video file.</template>
            </p>
            <div class="mt-3 flex flex-wrap gap-2">
              <Button v-if="!isProcessing" as="label" size="sm" variant="outline" class="cursor-pointer focus-within:ring-2">
                {{ video.upload ? "Continue upload" : video.version !== null ? "Replace video" : "Upload file" }}
                <input class="sr-only" type="file" accept="video/*,.mkv,.mxf,.ts,.mts,.m2ts,.flv" @change="chooseFile" />
              </Button>
              <Button v-if="video.upload" size="sm" variant="outline" :disabled="busy" @click="run(() => cancelUpload(slug, id, video!.upload!.id))">Cancel upload</Button>
              <Button v-if="video.latestVersion?.status === 'failed'" size="sm" :disabled="busy" @click="run(() => api.videos.retry(id), 'Processing again')">Try processing again</Button>
              <Button v-if="video.version !== null && !isProcessing && !video.upload" size="sm" variant="outline" :disabled="busy" title="Encrypts the video again with new keys" @click="run(() => api.videos.repackage(id), 'Encrypting again with new keys')">Renew encryption keys</Button>
            </div>
          </template>
        </section>

        <Button variant="destructive" :disabled="busy" @click="remove">Delete video</Button>
      </div>
    </div>
  </template>
</template>
