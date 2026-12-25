<script setup lang="ts">
import type { VideoAnalytics } from "@open-vod/sdk";
import { ref, watch } from "vue";
import StatsChart from "@/components/StatsChart.vue";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const props = defineProps<{ videoId: string }>();
const { api } = useLibrary();
const analytics = ref<VideoAnalytics | null>(null);
watch(
  () => props.videoId,
  (id) => attempt(async () => void (analytics.value = await api.videos.analytics(id))),
  { immediate: true },
);
</script>

<template>
  <section v-if="analytics" class="panel p-5" aria-label="Analytics">
    <h2 class="font-medium">Last 30 days</h2>
    <div class="mt-3"><StatsChart :totals="analytics.totals" :days="analytics.days" /></div>
  </section>
</template>
