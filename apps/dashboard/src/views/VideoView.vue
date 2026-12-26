<script setup lang="ts">
import type { Collection, Video } from "@open-vod/sdk";
import { Copy } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import AnalyticsPanel from "@/components/AnalyticsPanel.vue";
import CaptionsPanel from "@/components/CaptionsPanel.vue";
import ChaptersPanel from "@/components/ChaptersPanel.vue";
import CollectionPath from "@/components/CollectionPath.vue";
import ErrorAlert from "@/components/ErrorAlert.vue";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import TitlesPanel from "@/components/TitlesPanel.vue";
import VideoStatus from "@/components/VideoStatus.vue";
import { errorText, hasCode } from "@/lib/api";
import { collectionPage, collectionTree, pathText } from "@/lib/collections";
import { attempt, confirmAction, copyText } from "@/lib/feedback";
import { formatDate, formatDuration } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { usePolling } from "@/lib/polling";
import { activeUploads, cancelUpload, retryUpload, uploadSource } from "@/lib/uploads";
import { Phrase, serverText, t } from "@/lib/i18n";

const props = defineProps<{ id: string }>();
const router = useRouter();
const { slug, api, path } = useLibrary();

const video = ref<Video | null>(null);
const error = ref("");
const title = ref("");
const collectionId = ref("");
const collections = ref<Collection[]>([]);
const options = computed(() =>
  collectionTree(collections.value).map(({ collection: { id } }) => ({
    id,
    label: pathText(collections.value, id),
  })),
);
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
  }, t("Saved"));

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
    title: t('Delete "{name}"?', { name: video.value?.title ?? "" }),
    text: t("It stops playing at once, everywhere it is embedded. Its files are removed from storage later."),
    action: t("Delete video"),
  });
  if (!confirmed) return;
  if (await attempt(() => api.videos.remove(props.id), t("Video deleted"))) {
    await router.push(path(collectionPage(video.value?.collectionId ?? null)));
  }
}
</script>

<template>
  <CollectionPath :collections="collections" :id="video?.collectionId ?? null" />
  <ErrorAlert class="mt-4" :text="error" />

  <template v-if="video">
    <h1 class="mt-1 break-words text-2xl font-semibold">{{ video.title }}</h1>
    <div class="mt-5 grid gap-6 xl:grid-cols-[3fr_2fr]">
      <div class="min-w-0 space-y-6">
        <div class="aspect-video overflow-hidden rounded-lg bg-black">
          <iframe v-if="previewUrl" :src="previewUrl" :title="t('Preview')" class="size-full" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" />
          <p v-else-if="video.version === null" class="flex size-full items-center justify-center p-4 text-center text-sm text-white/70">{{ t("The preview appears here when the video is ready.") }}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{{ t("Embed code") }}</CardTitle>
            <CardDescription>
              <Phrase text="Your server replaces {token} with a signed token for each viewer. The page's address must be one of the allowed sites in Settings."><template #token><code>{token}</code></template></Phrase>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea class="font-mono text-xs md:text-xs" readonly :aria-label="t('Embed code')" :model-value="video.embed.html" />
          </CardContent>
          <CardFooter class="flex-wrap gap-2">
            <Button size="sm" variant="outline" @click="copyText(video.embed.url, t('Embed URL'))"><Copy /> {{ t("Copy embed URL") }}</Button>
            <Button size="sm" variant="outline" @click="copyText(video.embed.html, t('Embed code'))"><Copy /> {{ t("Copy embed code") }}</Button>
          </CardFooter>
        </Card>

        <AnalyticsPanel v-if="video.version !== null" :video-id="id" />
      </div>

      <div class="min-w-0 space-y-6">
        <Card>
          <CardContent>
            <VideoStatus :video="video" />
            <p v-if="video.latestVersion?.error && video.status === 'ready'" class="mt-2 text-sm text-destructive">
              <template v-if="video.latestVersion.version === video.version">
                {{ t("Some qualities are missing: {error}. Viewers get the others.", { error: serverText(video.latestVersion.error) }) }}
              </template>
              <template v-else>
                {{
                  t("Version {failed} failed: {error}. Viewers still get version {current}.", {
                    failed: video.latestVersion.version,
                    error: serverText(video.latestVersion.error),
                    current: video.version ?? "",
                  })
                }}
              </template>
            </p>
            <dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt class="text-muted-foreground">{{ t("Length") }}</dt><dd>{{ formatDuration(video.durationSeconds) }}</dd>
              <template v-if="video.width"><dt class="text-muted-foreground">{{ t("Source") }}</dt><dd>{{ video.width }} × {{ video.height }}</dd></template>
              <template v-if="video.renditions.length"><dt class="text-muted-foreground">{{ t("Qualities") }}</dt><dd>{{ video.renditions.map((r) => r.name).join(", ") }}</dd></template>
              <template v-if="video.audioTracks.length"><dt class="text-muted-foreground">{{ t("Sound") }}</dt><dd>{{ video.audioTracks.map((track) => track.label).join(", ") }}</dd></template>
              <template v-if="video.version"><dt class="text-muted-foreground">{{ t("Version") }}</dt><dd>{{ video.version }}</dd></template>
              <dt class="text-muted-foreground">{{ t("Added") }}</dt><dd>{{ formatDate(video.createdAt) }}</dd>
              <dt class="text-muted-foreground">{{ t("ID") }}</dt><dd class="break-all font-mono text-xs leading-5">{{ video.id }}</dd>
            </dl>
          </CardContent>
        </Card>

        <form @submit.prevent="save">
          <Card>
            <CardContent>
              <FieldGroup class="gap-5">
                <Field>
                  <FieldLabel for="title">{{ t("Title") }}</FieldLabel>
                  <Input id="title" v-model="title" required maxlength="500" />
                </Field>
                <Field>
                  <FieldLabel for="collection">{{ t("Collection") }}</FieldLabel>
                  <NativeSelect id="collection" v-model="collectionId">
                    <NativeSelectOption value="">{{ t("None") }}</NativeSelectOption>
                    <NativeSelectOption v-for="option in options" :key="option.id" :value="option.id">{{ option.label }}</NativeSelectOption>
                  </NativeSelect>
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter><Button type="submit" :disabled="busy || !isDirty">{{ t("Save") }}</Button></CardFooter>
          </Card>
        </form>

        <TitlesPanel :video="video" @changed="reload" />
        <CaptionsPanel :video="video" @changed="reload" />
        <ChaptersPanel :video="video" @changed="reload" />

        <Card>
          <CardHeader>
            <CardTitle>{{ t("Source file") }}</CardTitle>
            <CardDescription>
              <template v-if="localUpload">{{ localUpload.filename }}</template>
              <template v-else-if="video.upload">{{ t('The upload of "{file}" is not finished. Choose the same file to continue.', { file: video.upload.filename }) }}</template>
              <template v-else-if="video.version !== null">{{ t("Viewers keep watching the current version until the new one is ready.") }}</template>
              <template v-else>{{ t("Choose the video file.") }}</template>
            </CardDescription>
          </CardHeader>
          <CardFooter class="flex-wrap gap-2">
            <template v-if="localUpload">
              <Button v-if="localUpload.error" size="sm" @click="retryUpload(id)">{{ t("Continue upload") }}</Button>
              <Button size="sm" variant="outline" @click="run(() => cancelUpload(slug, id, localUpload!.fileId))">{{ t("Cancel upload") }}</Button>
            </template>
            <template v-else>
              <Button v-if="!isProcessing" as="label" size="sm" variant="outline" class="cursor-pointer focus-within:ring-3 focus-within:ring-ring/50">
                {{ video.upload ? t("Continue upload") : video.version !== null ? t("Replace video") : t("Upload file") }}
                <input class="sr-only" type="file" accept="video/*,.mkv,.mxf,.ts,.mts,.m2ts,.flv" @change="chooseFile" />
              </Button>
              <Button v-if="video.upload" size="sm" variant="outline" :disabled="busy" @click="run(() => cancelUpload(slug, id, video!.upload!.id))">{{ t("Cancel upload") }}</Button>
              <Button v-if="video.latestVersion?.status === 'failed'" size="sm" :disabled="busy" @click="run(() => api.videos.retry(id), t('Processing again'))">{{ t("Try processing again") }}</Button>
              <Button v-if="video.version !== null && !isProcessing && !video.upload" size="sm" variant="outline" :disabled="busy" :title="t('Encrypts the video again with new keys')" @click="run(() => api.videos.repackage(id), t('Encrypting again with new keys'))">{{ t("Renew encryption keys") }}</Button>
            </template>
          </CardFooter>
        </Card>

        <Button variant="destructive" :disabled="busy" @click="remove">{{ t("Delete video") }}</Button>
      </div>
    </div>
  </template>
</template>
