<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { type Message, serverText, t } from "@/lib/i18n";
import { activeUploads } from "@/lib/uploads";

const props = defineProps<{ video: Video }>();

const LABELS: Record<Video["status"], Message> = {
  created: "No file yet",
  uploading: "Uploading",
  uploaded: "Waiting to be processed",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
  deleted: "Deleted",
};
const COLORS: Partial<Record<Video["status"], string>> = {
  uploading: "bg-blue-100 text-blue-800",
  uploaded: "bg-amber-100 text-amber-900",
  processing: "bg-amber-100 text-amber-900",
  ready: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
};

const localUpload = computed(() => activeUploads.get(props.video.id));
/** Work in progress: for a video that already plays, its other qualities or its next version. */
const progress = computed<{ label: string; percent: number } | null>(() => {
  const { video } = props;
  if (localUpload.value) return { label: t("Uploading"), percent: localUpload.value.percent };
  if (video.status === "processing") return { label: t("Processing"), percent: video.progress };
  const next = video.latestVersion;
  if (video.status === "ready" && next && ["uploaded", "processing"].includes(next.status)) {
    const label =
      next.version === video.version ? t("Adding qualities") : t("Processing version {version}", { version: next.version });
    return { label, percent: next.progress };
  }
  return null;
});
</script>

<template>
  <div class="min-w-32 whitespace-normal">
    <Badge variant="secondary" :class="COLORS[video.status]" :data-status="video.status">{{ t(LABELS[video.status]) }}</Badge>
    <template v-if="progress">
      <Progress class="mt-1.5" :model-value="progress.percent" :aria-label="progress.label" />
      <p class="mt-1 text-xs text-muted-foreground">{{ progress.label }} {{ progress.percent }}%</p>
    </template>
    <p v-if="localUpload?.error" class="mt-1 text-xs text-destructive">{{ localUpload.error }}</p>
    <p v-else-if="video.error" class="mt-1 max-w-64 text-xs text-destructive">{{ serverText(video.error) }}</p>
  </div>
</template>
