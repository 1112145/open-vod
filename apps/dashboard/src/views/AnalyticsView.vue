<script setup lang="ts">
import type { LibraryAnalytics } from "@open-vod/sdk";
import { ref, watch } from "vue";
import { RouterLink } from "vue-router";
import StatsChart from "@/components/StatsChart.vue";
import { lastDays, type Measure, MEASURES } from "@/lib/analytics";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const PERIODS = [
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
      <h1 class="text-2xl font-semibold">Analytics</h1>
      <p class="mt-1 text-sm text-muted-foreground">A view counts when a video starts to play. Days are in UTC.</p>
    </div>
    <select v-model="days" class="field !w-auto" aria-label="Period">
      <option v-for="period in PERIODS" :key="period.days" :value="period.days">{{ period.label }}</option>
    </select>
  </div>

  <template v-if="analytics">
    <section class="panel mt-5 p-5"><StatsChart :totals="analytics.totals" :days="analytics.days" /></section>

    <div v-if="analytics.videos.length" class="panel mt-6 overflow-x-auto">
      <table class="table-list">
        <thead>
          <tr>
            <th>Video</th>
            <th v-for="item in MEASURES" :key="item.name" class="text-right" :aria-sort="sort === item.name ? 'descending' : undefined">
              <button type="button" class="whitespace-nowrap hover:text-foreground" :class="sort === item.name && 'text-foreground'" :title="`Sort by ${item.label.toLowerCase()}`" @click="sort = item.name">{{ item.label }}{{ sort === item.name ? " ↓" : "" }}</button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="video in analytics.videos" :key="video.id" data-testid="video-stats">
            <td><RouterLink :to="path(`videos/${video.id}`)" class="break-words font-medium hover:underline">{{ video.title }}</RouterLink></td>
            <td v-for="item in MEASURES" :key="item.name" class="whitespace-nowrap text-right tabular-nums">{{ item.format(video[item.name]) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="mt-10 text-center text-sm text-muted-foreground">Nobody watched a video in this time.</p>
  </template>
</template>
