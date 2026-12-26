<script setup lang="ts">
import type { VideoAnalytics } from "@open-vod/sdk";
import { ref, watch } from "vue";
import StatsChart from "@/components/StatsChart.vue";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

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
  <section v-if="analytics" :aria-label="t('Analytics')">
    <Card>
      <CardHeader><CardTitle>{{ t("Last 30 days") }}</CardTitle></CardHeader>
      <CardContent><StatsChart :totals="analytics.totals" :days="analytics.days" /></CardContent>
    </Card>
  </section>
</template>
