<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatChapters, parseChapters } from "@/lib/chapters";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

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
  <form @submit.prevent="save">
    <Card>
      <CardContent>
        <Field>
          <FieldLabel for="chapters" class="text-[1.1875rem] font-bold">{{ t("Chapters") }}</FieldLabel>
          <Textarea id="chapters" v-model="text" class="min-h-28" placeholder="0:00 Welcome&#10;1:05 Practice" />
          <FieldDescription>{{ t("One per line: the time it begins, then its title. The player marks them on the seek bar.") }}</FieldDescription>
          <div><Button type="submit" variant="outline" :disabled="text === saved">{{ t("Save chapters") }}</Button></div>
        </Field>
      </CardContent>
    </Card>
  </form>
</template>
