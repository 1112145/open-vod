<script setup lang="ts">
import type { Collection, LibraryUsage, Video, VideoFilter } from "@open-vod/sdk";
import { Copy, Film, FolderTree, Link, Upload } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import CollectionsDialog from "@/components/CollectionsDialog.vue";
import ImportDialog from "@/components/ImportDialog.vue";
import { Button } from "@/components/ui/button";
import VideoStatus from "@/components/VideoStatus.vue";
import { errorText } from "@/lib/api";
import { copyText } from "@/lib/feedback";
import { collectionOptions, formatBytes, formatDate, formatDuration, formatNumber } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { usePolling } from "@/lib/polling";
import { activeUploads, uploadNewVideos } from "@/lib/uploads";

const PAGE_SIZE = 50;
const route = useRoute();
const router = useRouter();
const { slug, api, path } = useLibrary();

const videos = ref<Video[] | null>(null);
const usage = ref<LibraryUsage | null>(null);
const hasMore = ref(false);
const pages = ref(1);
const error = ref("");
const collections = ref<Collection[]>([]);
const options = computed(() => collectionOptions(collections.value));
const showCollections = ref(false);

const text = (name: string): string => (typeof route.query[name] === "string" ? route.query[name] : "");
const search = ref(text("q"));
const status = ref(text("status"));
const collectionId = ref(text("collection"));
const isFiltered = computed(() => Boolean(search.value || status.value || collectionId.value));

/** The whole library, whatever the filters show. The list does not wait for it. */
async function loadUsage(): Promise<void> {
  usage.value = await api.library.usage().catch(() => usage.value);
}

let latestLoad = 0;
async function load(): Promise<number> {
  const current = ++latestLoad;
  void loadUsage();
  try {
    const found: Video[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < pages.value; page += 1) {
      const filter: VideoFilter = {
        q: search.value.trim() || undefined,
        status: (status.value || undefined) as VideoFilter["status"],
        collectionId: collectionId.value || undefined,
        limit: PAGE_SIZE,
        cursor: cursor ?? undefined,
      };
      const result = await api.videos.list(filter);
      found.push(...result.videos);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    // A slow answer to an older search must not replace a newer one.
    if (current !== latestLoad) return 15_000;
    videos.value = found;
    hasMore.value = cursor !== null;
    error.value = "";
  } catch (cause) {
    error.value = errorText(cause);
  }
  const isBusy = (video: Video): boolean =>
    ["uploading", "uploaded", "processing"].includes(video.status) ||
    ["uploaded", "processing"].includes(video.latestVersion?.status ?? "");
  return videos.value?.some(isBusy) ? 2_000 : 15_000;
}
const { reload } = usePolling(load);

async function loadCollections(): Promise<void> {
  collections.value = await api.collections.list().catch(() => collections.value);
}
void loadCollections();

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch([search, status, collectionId], () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    pages.value = 1;
    void router.replace({
      query: {
        ...(search.value ? { q: search.value } : {}),
        ...(status.value ? { status: status.value } : {}),
        ...(collectionId.value ? { collection: collectionId.value } : {}),
      },
    });
    void reload();
  }, 250);
});
// An upload that starts or finishes changes the status of its video.
watch(() => activeUploads.size, () => void reload());

/** Where new videos go: the collection on screen. */
const targetCollection = computed(() =>
  collectionId.value && collectionId.value !== "none" ? collectionId.value : null,
);
const showImport = ref(false);
const isDragging = ref(false);
async function upload(files: FileList | null | undefined): Promise<void> {
  isDragging.value = false;
  if (!files?.length) return;
  await uploadNewVideos(slug, [...files], targetCollection.value);
  await reload();
}
function pick(event: Event): void {
  const input = event.target as HTMLInputElement;
  void upload(input.files).finally(() => (input.value = ""));
}
function loadMore(): void {
  pages.value += 1;
  void reload();
}
</script>

<template>
  <h1 class="text-2xl font-semibold">Videos</h1>
  <p class="mt-1 min-h-5 text-sm" data-testid="library-usage">
    <template v-if="usage">
      <span class="font-medium">{{ formatNumber(usage.videos) }}</span> {{ usage.videos === 1 ? "video" : "videos" }}
      <template v-if="usage.sourceBytes">· <span class="font-medium">{{ formatBytes(usage.sourceBytes) }}</span> of source files</template>
    </template>
  </p>

  <label
    class="mt-5 flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-6 text-center text-sm transition-colors focus-within:ring-2 focus-within:ring-ring"
    :class="isDragging ? 'border-primary bg-accent' : 'hover:bg-accent'"
    data-testid="upload-area"
    @dragover.prevent="isDragging = true"
    @dragleave.prevent="isDragging = false"
    @drop.prevent="upload($event.dataTransfer?.files)"
  >
    <Upload class="size-6 text-muted-foreground" />
    <span class="font-medium">Drop video files here, or click to choose</span>
    <span class="text-xs text-muted-foreground">Keep this tab open until the upload is done.</span>
    <input class="sr-only" type="file" multiple accept="video/*,.mkv,.mxf,.ts,.mts,.m2ts,.flv" aria-label="Upload videos" @change="pick" />
  </label>
  <Button class="mt-2" variant="ghost" size="sm" @click="showImport = true"><Link class="size-4" /> Add from an address</Button>

  <div class="mt-3 flex flex-wrap gap-2">
    <input v-model="search" class="field sm:!w-64" type="search" placeholder="Search titles" aria-label="Search titles" />
    <select v-model="status" class="field sm:!w-48" aria-label="Status">
      <option value="">Every status</option>
      <option value="uploading">Uploading</option>
      <option value="uploaded">Waiting</option>
      <option value="processing">Processing</option>
      <option value="ready">Ready</option>
      <option value="failed">Failed</option>
      <option value="created">No file yet</option>
    </select>
    <select v-model="collectionId" class="field sm:!w-56" aria-label="Collection">
      <option value="">Every collection</option>
      <option value="none">Without a collection</option>
      <option v-for="option in options" :key="option.id" :value="option.id">{{ option.label }}</option>
    </select>
    <Button variant="outline" @click="showCollections = true"><FolderTree class="size-4" /> Collections</Button>
  </div>

  <p v-if="error" class="mt-4 text-sm text-destructive" role="alert">{{ error }}</p>
  <div v-if="videos?.length" class="panel mt-4 overflow-x-auto">
    <table class="table-list">
      <thead>
        <tr><th>Video</th><th>Status</th><th>Length</th><th>Added</th><th><span class="sr-only">Actions</span></th></tr>
      </thead>
      <tbody>
        <tr v-for="video in videos" :key="video.id" data-testid="video-row">
          <td>
            <RouterLink :to="path(`videos/${video.id}`)" class="flex items-center gap-3 font-medium hover:underline">
              <img v-if="video.posterUrl" :src="video.posterUrl.webp" alt="" loading="lazy" class="h-10 w-18 shrink-0 rounded bg-black object-contain" />
              <span v-else class="flex h-10 w-18 shrink-0 items-center justify-center rounded bg-muted"><Film class="size-4 text-muted-foreground" /></span>
              <span class="min-w-32 break-words">{{ video.title }}</span>
            </RouterLink>
          </td>
          <td><VideoStatus :video="video" /></td>
          <td class="whitespace-nowrap">{{ formatDuration(video.durationSeconds) }}</td>
          <td class="whitespace-nowrap text-muted-foreground">{{ formatDate(video.createdAt) }}</td>
          <td class="text-right">
            <Button v-if="video.version !== null" variant="ghost" size="sm" :aria-label="`Copy the embed URL of ${video.title}`" @click="copyText(video.embed.url, 'Embed URL')">
              <Copy class="size-4" /> Embed URL
            </Button>
            <Button v-if="video.version !== null" variant="ghost" size="sm" :aria-label="`Copy the embed code of ${video.title}`" @click="copyText(video.embed.html, 'Embed code')">
              <Copy class="size-4" /> Embed code
            </Button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else-if="videos" class="mt-10 text-center text-sm text-muted-foreground">
    {{ isFiltered ? "No video matches." : "No videos yet. Upload the first one above." }}
  </p>
  <div v-if="hasMore" class="mt-4 text-center"><Button variant="outline" @click="loadMore">Show more</Button></div>

  <ImportDialog v-model:open="showImport" :collection-id="targetCollection" @added="reload" />
  <CollectionsDialog v-model:open="showCollections" :collections="collections" @changed="loadCollections" />
</template>
