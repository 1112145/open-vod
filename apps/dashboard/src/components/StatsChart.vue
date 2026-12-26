<script setup lang="ts">
import type { DailyStats, WatchStats } from "@open-vod/sdk";
import { computed, ref } from "vue";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { axisTop, type Measure, MEASURES, toBars } from "@/lib/analytics";
import { t } from "@/lib/i18n";

const props = defineProps<{ totals: WatchStats; days: DailyStats[] }>();

const measure = ref<Measure>("views");
const shown = computed(() => MEASURES.find(({ name }) => name === measure.value)!);
const bars = computed(() => toBars(props.days));
const top = computed(() =>
  axisTop(Math.max(...bars.value.map(({ stats }) => stats[measure.value])), measure.value),
);
const lines = computed(() => [1, 0.5, 0].map((part) => ({ part, value: top.value * part })));
const hovered = ref<number | null>(null);
/** Labels under the bars, as many as there is room for. */
const labelled = computed(() => {
  const step = Math.ceil(bars.value.length / 5);
  return bars.value.map(({ label }, index) => (index % step === 0 ? label : ""));
});
const middle = (index: number): number => ((index + 0.5) / bars.value.length) * 100;
</script>

<template>
  <div class="grid grid-cols-3 gap-2" role="group" :aria-label="t('What the chart shows')">
    <button
      v-for="item in MEASURES"
      :key="item.name"
      type="button"
      :aria-pressed="measure === item.name"
      class="min-w-0 rounded-md border px-3 py-2 text-left hover:bg-accent aria-pressed:border-foreground"
      :data-testid="`total-${item.name}`"
      @click="measure = item.name"
    >
      <span class="block text-xs text-muted-foreground">{{ t(item.label) }}</span>
      <span class="block truncate text-lg font-semibold sm:text-xl">{{ item.format(totals[item.name]) }}</span>
    </button>
  </div>

  <figure class="mt-5" :aria-label="t('{measure}, from {from} to {to}', { measure: t(shown.label), from: bars[0]?.label ?? '', to: bars.at(-1)?.label ?? '' })">
    <div class="flex text-xs text-muted-foreground">
      <div class="relative h-44 w-16 shrink-0">
        <span v-for="line in lines" :key="line.part" class="absolute right-2 -translate-y-1/2 whitespace-nowrap" :style="{ top: `${(1 - line.part) * 100}%` }">{{ line.value ? shown.format(line.value) : "0" }}</span>
      </div>
      <div class="relative h-44 min-w-0 flex-1" @mouseleave="hovered = null">
        <div v-for="line in lines" :key="line.part" class="absolute inset-x-0 border-t" :style="{ top: `${(1 - line.part) * 100}%` }" />
        <div class="absolute inset-0 flex">
          <!-- The whole column answers to the pointer, not only the bar. -->
          <div
            v-for="(bar, index) in bars"
            :key="index"
            class="flex min-w-0 flex-1 items-end justify-center"
            :class="[bars.length > 45 ? 'px-[0.5px]' : 'px-px', hovered === index && 'bg-accent']"
            @mouseenter="hovered = index"
            @touchstart.passive="hovered = index"
          >
            <div
              v-if="bar.stats[measure] > 0"
              class="w-full max-w-6 rounded-t bg-chart"
              :style="{ height: `max(2px, ${(bar.stats[measure] / top) * 100}%)` }"
            />
          </div>
        </div>
        <div
          v-if="hovered !== null && bars[hovered]"
          class="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-popover px-3 py-2 text-popover-foreground shadow-md"
          :style="{ left: `${middle(hovered)}%`, transform: `translateX(-${middle(hovered)}%)` }"
        >
          <p class="whitespace-nowrap text-muted-foreground">{{ bars[hovered]!.label }}</p>
          <p v-for="item in MEASURES" :key="item.name" class="whitespace-nowrap" :class="item.name === measure && 'font-semibold'">{{ item.format(bars[hovered]!.stats[item.name]) }} <span class="font-normal text-muted-foreground">{{ t(item.label).toLowerCase() }}</span></p>
        </div>
      </div>
    </div>
    <div class="ml-16 mt-1.5 flex text-xs text-muted-foreground" aria-hidden="true">
      <span v-for="(label, index) in labelled" :key="index" class="w-0 flex-1 whitespace-nowrap">{{ label }}</span>
    </div>
  </figure>

  <details class="mt-3 text-sm">
    <summary class="cursor-pointer text-muted-foreground hover:text-foreground">{{ t("Show as a table") }}</summary>
    <div class="mt-2 max-h-80 overflow-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{{ t("Time (UTC)") }}</TableHead>
            <TableHead v-for="item in MEASURES" :key="item.name" class="text-right">{{ t(item.label) }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="(bar, index) in bars" :key="index">
            <TableCell>{{ bar.label }}</TableCell>
            <TableCell v-for="item in MEASURES" :key="item.name" class="text-right tabular-nums">{{ item.format(bar.stats[item.name]) }}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  </details>
</template>
