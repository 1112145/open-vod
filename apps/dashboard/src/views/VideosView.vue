<script setup lang="ts">
import type { Collection, LibraryUsage, Video, VideoFilter } from "@open-vod/sdk";
import { CloudUpload, Folder, FolderPlus, Link, List, Search, Upload } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import CollectionDialog from "@/components/CollectionDialog.vue";
import CollectionMenu from "@/components/CollectionMenu.vue";
import CollectionPath from "@/components/CollectionPath.vue";
import ErrorAlert from "@/components/ErrorAlert.vue";
import ImportDialog from "@/components/ImportDialog.vue";
import MoveDialog from "@/components/MoveDialog.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import VideoTable from "@/components/VideoTable.vue";
import { errorText } from "@/lib/api";
import {
  canMove,
  childrenOf,
  collectionPage,
  contentsOf,
  describeItems,
  type Placed,
  placedCollection,
  placedVideo,
} from "@/lib/collections";
import { attempt, confirmAction, toast } from "@/lib/feedback";
import { formatBytes, formatNumber } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { usePolling } from "@/lib/polling";
import { activeUploads, isUploading, uploadNewVideos } from "@/lib/uploads";
import { t } from "@/lib/i18n";

const PAGE_SIZE = 50;

/** What the address asks for. */
const props = defineProps<{
  /** The open collection. */
  collection: string | null;
  q: string;
  status: string;
  /** Every video in one list. */
  all: boolean;
}>();
const route = useRoute();
const router = useRouter();
const { slug, api, path } = useLibrary();

/** A search looks through the whole library, so it shows one list too. */
const isFlat = computed(() => Boolean(props.all || props.q || props.status));
const openId = computed(() => (isFlat.value ? null : props.collection));

const collections = ref<Collection[]>([]);
const videos = ref<Video[] | null>(null);
const usage = ref<LibraryUsage | null>(null);
const hasMore = ref(false);
const pages = ref(1);
const error = ref("");
const selected = ref<string[]>([]);

const opened = computed(() => collections.value.find(({ id }) => id === openId.value));
const isMissing = computed(() => videos.value !== null && openId.value !== null && !opened.value);
const folders = computed(() =>
  isFlat.value || isMissing.value ? [] : childrenOf(collections.value, openId.value),
);
const selectedVideos = computed(
  () => videos.value?.filter(({ id }) => selected.value.includes(id)) ?? [],
);

async function listVideos(): Promise<{ found: Video[]; hasMore: boolean }> {
  const filter: VideoFilter = isFlat.value
    ? { q: props.q || undefined, status: (props.status || undefined) as VideoFilter["status"] }
    : { collectionId: openId.value ?? "none" };
  const found: Video[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < pages.value; page += 1) {
    const result = await api.videos.list({ ...filter, limit: PAGE_SIZE, cursor: cursor ?? undefined });
    found.push(...result.videos);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return { found, hasMore: cursor !== null };
}

/** The whole library, whatever the filters show. The list does not wait for it. */
async function loadUsage(): Promise<void> {
  usage.value = await api.library.usage().catch(() => usage.value);
}

let latestLoad = 0;
async function load(): Promise<number> {
  const current = ++latestLoad;
  void loadUsage();
  try {
    const [tree, list] = await Promise.all([api.collections.list(), listVideos()]);
    // A slow answer to an older question must not replace a newer one.
    if (current !== latestLoad) return 15_000;
    collections.value = tree;
    videos.value = list.found;
    hasMore.value = list.hasMore;
    error.value = "";
  } catch (cause) {
    if (current === latestLoad) error.value = errorText(cause);
  }
  const isBusy = (video: Video): boolean =>
    ["uploading", "uploaded", "processing"].includes(video.status) ||
    ["uploaded", "processing"].includes(video.latestVersion?.status ?? "");
  return videos.value?.some(isBusy) ? 2_000 : 15_000;
}
const { reload } = usePolling(load);

// The videos of another place are wrong under the new heading. Those of an older search may stay
// until the new ones are here.
watch([isFlat, openId], () => (videos.value = null));
watch(
  () => [props.collection, props.q, props.status, props.all],
  () => {
    pages.value = 1;
    selected.value = [];
    void reload();
  },
);
// An upload that starts or finishes changes the status of its video.
watch(() => activeUploads.size, () => void reload());

const search = ref(props.q);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, (text) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (text.trim() !== props.q) void filter({ q: text.trim() });
  }, 250);
});
// Otherwise the search would end up in the address of the next page.
onBeforeUnmount(() => clearTimeout(searchTimer));
watch(
  () => props.q,
  (q) => {
    if (q !== search.value.trim()) search.value = q;
  },
);

/** Keeps the open collection in the address, to be back in it when the search is cleared. */
async function filter(changes: { q?: string; status?: string }): Promise<void> {
  const query = { ...route.query, ...changes };
  await router.replace({
    query: Object.fromEntries(Object.entries(query).filter(([, value]) => value !== "")),
  });
}
function showAs(view: unknown): void {
  if (view === "all") void router.push({ query: { ...route.query, view } });
  else if (view === "collections") void router.push(path(collectionPage(props.collection)));
}
function loadMore(): void {
  pages.value += 1;
  void reload();
}

async function upload(files: FileList | null | undefined, collectionId: string | null): Promise<void> {
  if (!files?.length || isMissing.value) return;
  await uploadNewVideos(slug, [...files], collectionId);
  await reload();
}
function pick(event: Event): void {
  const input = event.target as HTMLInputElement;
  void upload(input.files, openId.value).finally(() => (input.value = ""));
}

const nameOf = (id: string | null): string =>
  collections.value.find((collection) => collection.id === id)?.name ?? t("the top level");

async function place(items: { item: Placed; target: string | null }[]): Promise<boolean> {
  const isDone = await attempt(async () => {
    // Waits for all of them, also when one fails, to show where everything is afterwards.
    const results = await Promise.allSettled(
      items.map(({ item, target }) =>
        item.isCollection
          ? api.collections.update(item.id, { parentId: target })
          : api.videos.update(item.id, { collectionId: target }),
      ),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  });
  await reload();
  return isDone;
}
async function move(items: Placed[], target: string | null): Promise<void> {
  const moved = items.filter(({ parentId }) => parentId !== target);
  const name = nameOf(target);
  selected.value = [];
  if (!(await place(moved.map((item) => ({ item, target }))))) return;
  toast(t("{items} moved to {place}", { items: describeItems(moved), place: name }), {
    label: t("Undo"),
    onClick: () => void place(moved.map((item) => ({ item, target: item.parentId }))),
  });
}

/** What someone drags within the page. Files from their computer are in the events instead. */
const dragged = ref<Placed[]>([]);
/** The place that takes what is dragged when it is dropped now. */
const over = ref("");

function drag(event: DragEvent, items: Placed[]): void {
  dragged.value = items;
  // Firefox only drags what has data.
  event.dataTransfer?.setData("text/plain", items.map(({ name }) => name).join("\n"));
}
function dragVideo(event: DragEvent, video: Video): void {
  const isSelected = selected.value.includes(video.id);
  drag(event, (isSelected ? selectedVideos.value : [video]).map(placedVideo));
}
const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;
/** Attributes of an element that takes files and, unless it is the whole page, what is moved. */
function dropTarget(collectionId: string | null, isPage = false): Record<string, unknown> {
  const key = isPage ? "page" : (collectionId ?? "top");
  const takes = (event: DragEvent): boolean =>
    hasFiles(event) || (!isPage && canMove(dragged.value, collectionId, collections.value));
  return {
    "data-over": over.value === key ? "" : undefined,
    onDragover: (event: DragEvent) => {
      if (!takes(event)) return;
      event.preventDefault();
      event.stopPropagation();
      over.value = key;
    },
    onDragleave: (event: DragEvent) => {
      const isStillInside = (event.currentTarget as Element).contains(event.relatedTarget as Node | null);
      if (over.value === key && !isStillInside) over.value = "";
    },
    onDrop: (event: DragEvent) => {
      if (!takes(event)) return;
      event.preventDefault();
      event.stopPropagation();
      over.value = "";
      if (hasFiles(event)) void upload(event.dataTransfer?.files, collectionId);
      else void move(dragged.value, collectionId);
    },
  };
}

const isImporting = ref(false);
const isNaming = ref(false);
/** The collection to rename. Without one, the dialog makes a new one. */
const renaming = ref<Collection>();
function openNaming(collection?: Collection): void {
  renaming.value = collection;
  isNaming.value = true;
}
const isMoving = ref(false);
const moving = ref<Placed[]>([]);
function openMoving(items: Placed[]): void {
  moving.value = items;
  isMoving.value = true;
}

async function remove(collection: Collection): Promise<void> {
  const contents = contentsOf(collections.value, collection).join(t(" and "));
  const confirmed = await confirmAction({
    title: t('Delete the collection "{name}"?', { name: collection.name }),
    text: contents
      ? t("What is in it moves to {place}: {contents}. No video is deleted.", { place: nameOf(collection.parentId), contents })
      : t("It is empty."),
    action: t("Delete collection"),
  });
  if (!confirmed) return;
  const isDone = await attempt(
    () => api.collections.remove(collection.id, { contents: "move_up" }),
    t("Collection deleted"),
  );
  if (isDone && collection.id === openId.value) {
    await router.replace(path(collectionPage(collection.parentId)));
  } else await reload();
}
</script>

<template>
  <div
    class="-m-4 min-h-full rounded-lg p-4 data-over:bg-accent data-over:outline-2 data-over:-outline-offset-8 data-over:outline-dashed data-over:outline-primary md:-m-8 md:p-8"
    data-testid="upload-area"
    v-bind="dropTarget(openId, true)"
    @dragend="dragged = []"
  >
    <CollectionPath v-if="opened" class="mb-1" :collections="collections" :id="opened.parentId" :link-attrs="dropTarget" />
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 items-center gap-1">
        <h1 class="min-w-0 break-words text-2xl font-semibold">{{ opened?.name ?? t("Videos") }}</h1>
        <CollectionMenu v-if="opened" :name="opened.name" @rename="openNaming(opened)" @move="openMoving([placedCollection(opened)])" @remove="remove(opened)" />
      </div>
      <div class="flex flex-wrap gap-2">
        <Button v-if="!isFlat && !isMissing" variant="outline" @click="openNaming()"><FolderPlus /> {{ t("New collection") }}</Button>
        <Button variant="outline" @click="isImporting = true"><Link /> {{ t("Add from an address") }}</Button>
        <Button as="label" class="cursor-pointer focus-within:ring-3 focus-within:ring-ring/50 max-sm:order-first">
          <Upload /> {{ t("Upload") }}
          <input class="sr-only" type="file" multiple accept="video/*,.mkv,.mxf,.ts,.mts,.m2ts,.flv" :aria-label="t('Upload videos')" @change="pick" />
        </Button>
      </div>
    </div>

    <p v-if="!openId" class="mt-1 min-h-5 text-sm" data-testid="library-usage">
      <template v-if="usage">
        <span class="font-medium">{{ formatNumber(usage.videos) }}</span> {{ usage.videos === 1 ? t("video") : t("videos") }}
        <template v-if="usage.sourceBytes">· <span class="font-medium">{{ formatBytes(usage.sourceBytes) }}</span> {{ t("of source files") }}</template>
      </template>
    </p>

    <Alert v-if="isUploading" class="mt-4" role="status">
      <CloudUpload />
      <AlertDescription>{{ t("Uploading. Keep this tab open until it is done.") }}</AlertDescription>
    </Alert>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <div class="relative w-full sm:w-64">
        <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input v-model="search" class="pl-9" type="search" :placeholder="t('Search every title')" :aria-label="t('Search titles')" />
      </div>
      <NativeSelect :model-value="status" :aria-label="t('Status')" @update:model-value="filter({ status: String($event) })">
        <NativeSelectOption value="">{{ t("Every status") }}</NativeSelectOption>
        <NativeSelectOption value="uploading">{{ t("Uploading") }}</NativeSelectOption>
        <NativeSelectOption value="uploaded">{{ t("Waiting") }}</NativeSelectOption>
        <NativeSelectOption value="processing">{{ t("Processing") }}</NativeSelectOption>
        <NativeSelectOption value="ready">{{ t("Ready") }}</NativeSelectOption>
        <NativeSelectOption value="failed">{{ t("Failed") }}</NativeSelectOption>
        <NativeSelectOption value="created">{{ t("No file yet") }}</NativeSelectOption>
      </NativeSelect>
      <ToggleGroup v-if="collections.length" type="single" variant="outline" class="sm:ml-auto" :aria-label="t('Show as')" :model-value="isFlat ? 'all' : 'collections'" @update:model-value="showAs">
        <ToggleGroupItem value="collections"><Folder class="max-sm:hidden" /> {{ t("Collections") }}</ToggleGroupItem>
        <ToggleGroupItem value="all"><List class="max-sm:hidden" /> {{ t("All videos") }}</ToggleGroupItem>
      </ToggleGroup>
    </div>

    <ErrorAlert class="mt-4" :text="error" />

    <ul v-if="folders.length" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" :aria-label="t('Collections')">
      <Item
        v-for="folder in folders"
        :key="folder.id"
        as="li"
        variant="outline"
        size="sm"
        class="relative flex-nowrap bg-card shadow-xs hover:bg-accent data-over:border-primary data-over:bg-accent data-over:ring-2 data-over:ring-primary"
        data-testid="collection"
        draggable="true"
        v-bind="dropTarget(folder.id)"
        @dragstart="drag($event, [placedCollection(folder)])"
      >
        <ItemMedia class="!translate-y-0 !self-center"><Folder class="size-8 fill-amber-300 text-amber-600" /></ItemMedia>
        <ItemContent class="min-w-0 gap-0">
          <ItemTitle class="w-full">
            <!-- The link covers the whole tile, except for the menu. -->
            <RouterLink :to="path(collectionPage(folder.id))" class="min-w-0 truncate outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-3 focus-visible:after:ring-ring/50" draggable="false" :title="folder.name">{{ folder.name }}</RouterLink>
          </ItemTitle>
          <ItemDescription class="text-xs">{{ contentsOf(collections, folder).join(" · ") || t("Empty") }}</ItemDescription>
        </ItemContent>
        <ItemActions class="relative">
          <CollectionMenu :name="folder.name" @rename="openNaming(folder)" @move="openMoving([placedCollection(folder)])" @remove="remove(folder)" />
        </ItemActions>
      </Item>
    </ul>

    <VideoTable
      v-if="videos?.length"
      v-model:selected="selected"
      class="mt-4"
      :class="selectedVideos.length && 'mb-16'"
      :videos="videos"
      :collections="isFlat ? collections : undefined"
      @move="openMoving([placedVideo($event)])"
      @dragstart="dragVideo"
    />
    <div v-if="hasMore" class="mt-4 text-center"><Button variant="outline" @click="loadMore">{{ t("Show more") }}</Button></div>

    <Empty v-if="videos?.length === 0 && !folders.length" class="mt-4 border">
      <EmptyHeader v-if="isMissing">
        <EmptyTitle>{{ t("This collection does not exist any more") }}</EmptyTitle>
        <EmptyDescription><RouterLink :to="path('videos')">{{ t("Go to the top level") }}</RouterLink></EmptyDescription>
      </EmptyHeader>
      <EmptyHeader v-else-if="isFlat">
        <EmptyMedia variant="icon"><Search /></EmptyMedia>
        <EmptyTitle>{{ t("No video matches") }}</EmptyTitle>
      </EmptyHeader>
      <EmptyHeader v-else>
        <EmptyMedia variant="icon"><Upload /></EmptyMedia>
        <EmptyTitle>{{ opened ? t("This collection is empty") : t("No videos yet") }}</EmptyTitle>
        <EmptyDescription>{{ t("Drop video files here, or choose Upload.") }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <p v-else-if="videos && !isFlat" class="mt-4 text-center text-xs text-muted-foreground pointer-coarse:hidden">{{ t("Drop video files here to upload them") }}<template v-if="folders.length">{{ t(", or drag videos onto a collection to move them") }}</template>.</p>

    <!-- At the bottom of the window, so that the list does not jump under the pointer. -->
    <div v-if="selectedVideos.length" class="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center md:left-56">
      <div class="pointer-events-auto flex items-center gap-2 rounded-lg border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg" role="region" :aria-label="t('Selected videos')">
        <span class="mr-2 font-medium">{{ t("{count} selected", { count: selectedVideos.length }) }}</span>
        <Button size="sm" @click="openMoving(selectedVideos.map(placedVideo))">{{ t("Move to…") }}</Button>
        <Button size="sm" variant="ghost" @click="selected = []">{{ t("Clear") }}</Button>
      </div>
    </div>

    <ImportDialog v-model:open="isImporting" :collection-id="openId" @added="reload" />
    <CollectionDialog v-model:open="isNaming" :collection="renaming" :parent-id="openId" @saved="reload" />
    <MoveDialog v-model:open="isMoving" :items="moving" :collections="collections" @move="move(moving, $event)" />
  </div>
</template>
