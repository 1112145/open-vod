<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { computed } from "vue";
import { activeUploads } from "@/lib/uploads";

const props = defineProps<{ video: Video }>();

const LABELS: Record<Video["status"], string> = {
  created: "No file yet",
  uploading: "Uploading",
  uploaded: "Waiting to be processed",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
  deleted: "Deleted",
};
const COLORS: Record<Video["status"], string> = {
  created: "bg-muted text-muted-foreground",
  uploading: "bg-blue-100 text-blue-800",
  uploaded: "bg-amber-100 text-amber-900",
  processing: "bg-amber-100 text-amber-900",
  ready: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  deleted: "bg-muted text-muted-foreground",
};

const localUpload = computed(() => activeUploads.get(props.video.id));
/** Work in progress: for a video that already plays, its other qualities or its next version. */
const progress = computed<{ label: string; percent: number } | null>(() => {
  const { video } = props;
  if (localUpload.value) return { label: "Uploading", percent: localUpload.value.percent };
  if (video.status === "processing") return { label: "Processing", percent: video.progress };
  const next = video.latestVersion;
  if (video.status === "ready" && next && ["uploaded", "processing"].includes(next.status)) {
    const label =
      next.version === video.version ? "Adding qualities" : `Processing version ${next.version}`;
    return { label, percent: next.progress };
  }
  return null;
});
</script>

<template>
  <div class="min-w-32">
    <span
      class="inline-flex rounded-full px-2 py-0.5 text-xs font-medium"
      :class="COLORS[video.status]"
      :data-status="video.status"
      >{{ LABELS[video.status] }}</span
    >
    <div v-if="progress" class="mt-1.5">
      <div
        class="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        :aria-label="progress.label"
        :aria-valuenow="progress.percent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="h-full bg-primary transition-[width]" :style="{ width: `${progress.percent}%` }" />
      </div>
      <p class="mt-1 text-xs text-muted-foreground">{{ progress.label }} {{ progress.percent }}%</p>
    </div>
    <p v-if="localUpload?.error" class="mt-1 text-xs text-destructive">{{ localUpload.error }}</p>
    <p v-else-if="video.error" class="mt-1 max-w-64 text-xs text-destructive">{{ video.error.message }}</p>
  </div>
</template>
