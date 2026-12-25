<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { formatChapters, parseChapters } from "@/lib/chapters";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const props = defineProps<{ video: Video }>();
const emit = defineEmits<{ changed: [] }>();
const { api } = useLibrary();
const saved = ref("");
const text = ref("");

function show(next: string): void {
  // Keep what someone is typing while the page refreshes itself.
  if (text.value === saved.value) text.value = next;
  saved.value = next;
}
watch(() => formatChapters(props.video.chapters), show, { immediate: true });

const save = () =>
  attempt(async () => {
    const video = await api.videos.update(props.video.id, { chapters: parseChapters(text.value) });
    text.value = saved.value = formatChapters(video.chapters);
    emit("changed");
  }, "Chapters saved");
</script>

<template>
  <form class="panel p-5" @submit.prevent="save">
    <label class="font-medium" for="chapters">Chapters</label>
    <textarea id="chapters" v-model="text" class="field mt-3 !h-28 py-2" placeholder="0:00 Welcome&#10;1:05 Practice" />
    <p class="hint">One per line: the time it begins, then its title. The player marks them on the seek bar.</p>
    <Button class="mt-3" type="submit" variant="outline" :disabled="text === saved">Save chapters</Button>
  </form>
</template>
