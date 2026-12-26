<script setup lang="ts">
import type { LibraryAnalytics } from "@open-vod/sdk";
import { ArrowDown, ChartColumn } from "@lucide/vue";
import { ref, watch } from "vue";
import { RouterLink } from "vue-router";
import ListTable from "@/components/ListTable.vue";
import StatsChart from "@/components/StatsChart.vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { lastDays, type Measure, MEASURES } from "@/lib/analytics";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { type Message, t } from "@/lib/i18n";

const PERIODS: { days: number; label: Message }[] = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

const { api, path } = useLibrary();
const days = ref(30);
const sort = ref<Measure>("views");
const analytics = ref<LibraryAnalytics | null>(null);

let latest = 0;
async function load(): Promise<void> {
  const request = ++latest;
  await attempt(async () => {
    const found = await api.library.analytics({ ...lastDays(days.value), sort: sort.value });
    // An answer to an older choice may arrive late.
    if (request === latest) analytics.value = found;
  });
}
watch([days, sort], load, { immediate: true });
</script>

<template>
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-2xl font-semibold">{{ t("Analytics") }}</h1>
      <p class="mt-1 text-sm text-muted-foreground">{{ t("A view counts when a video starts to play. Days are in UTC.") }}</p>
    </div>
    <NativeSelect v-model="days" :aria-label="t('Period')">
      <NativeSelectOption v-for="period in PERIODS" :key="period.days" :value="period.days">{{ t(period.label) }}</NativeSelectOption>
    </NativeSelect>
  </div>

  <template v-if="analytics">
    <Card class="mt-5"><CardContent><StatsChart :totals="analytics.totals" :days="analytics.days" /></CardContent></Card>

    <ListTable v-if="analytics.videos.length" class="mt-6">
      <TableHeader>
        <TableRow>
          <TableHead>{{ t("Video") }}</TableHead>
          <TableHead v-for="item in MEASURES" :key="item.name" class="text-right" :aria-sort="sort === item.name ? 'descending' : undefined">
            <Button variant="ghost" size="sm" class="-mr-3" :class="sort !== item.name && 'text-muted-foreground'" :title="t('Sort by {measure}', { measure: t(item.label).toLowerCase() })" @click="sort = item.name">{{ t(item.label) }}<ArrowDown v-if="sort === item.name" /></Button>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="video in analytics.videos" :key="video.id" data-testid="video-stats">
          <TableCell class="whitespace-normal"><RouterLink :to="path(`videos/${video.id}`)" class="break-words font-medium hover:underline">{{ video.title }}</RouterLink></TableCell>
          <TableCell v-for="item in MEASURES" :key="item.name" class="text-right tabular-nums">{{ item.format(video[item.name]) }}</TableCell>
        </TableRow>
      </TableBody>
    </ListTable>
    <Empty v-else class="mt-6 border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><ChartColumn /></EmptyMedia>
        <EmptyTitle>{{ t("Nobody watched a video in this time") }}</EmptyTitle>
      </EmptyHeader>
    </Empty>
  </template>
</template>
