<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { attempt, confirmAction } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const LANGUAGES = [
  "ar", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pl", "pt", "pt-BR", "ru", "th",
  "tr", "uk", "vi", "zh-Hans", "zh-Hant",
];
const names = new Intl.DisplayNames(undefined, { type: "language" });

const props = defineProps<{ video: Video }>();
const emit = defineEmits<{ changed: [] }>();
const { api } = useLibrary();
const language = ref("");
const busy = ref(false);

async function upload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  busy.value = true;
  const isSaved = await attempt(async () => {
    await api.videos.setCaptions(props.video.id, language.value.trim(), {
      content: await file.text(),
    });
  }, "Captions saved");
  busy.value = false;
  input.value = "";
  if (isSaved) language.value = "";
  emit("changed");
}

async function remove(track: Video["captions"][number]): Promise<void> {
  const confirmed = await confirmAction({
    title: `Delete the captions "${track.label}"?`,
    text: "Viewers who open the video from now on no longer see them.",
    action: "Delete captions",
  });
  if (!confirmed) return;
  await attempt(() => api.videos.removeCaptions(props.video.id, track.language), "Captions deleted");
  emit("changed");
}
</script>

<template>
  <section aria-labelledby="captions-title">
    <Card>
      <CardHeader><CardTitle id="captions-title">Captions</CardTitle></CardHeader>
      <CardContent class="space-y-4">
        <ul v-if="video.captions.length > 0" class="divide-y text-sm">
          <li v-for="track in video.captions" :key="track.language" class="flex items-center justify-between gap-2 py-1.5" data-testid="captions">
            <span>{{ track.label }} <code class="ml-1 text-xs text-muted-foreground">{{ track.language }}</code></span>
            <Button size="sm" variant="ghost" :aria-label="`Delete the captions ${track.label}`" @click="remove(track)">Delete</Button>
          </li>
        </ul>
        <Field>
          <FieldLabel for="captions-language">Language</FieldLabel>
          <div class="flex gap-2">
            <Input id="captions-language" v-model="language" list="captions-languages" maxlength="35" placeholder="en" />
            <datalist id="captions-languages">
              <option v-for="tag in LANGUAGES" :key="tag" :value="tag">{{ names.of(tag) }}</option>
            </datalist>
            <Button as="label" variant="outline" class="focus-within:ring-3 focus-within:ring-ring/50" :class="busy || !language.trim() ? 'pointer-events-none opacity-50' : 'cursor-pointer'">
              Choose file
              <input class="sr-only" type="file" accept=".vtt,.srt,text/vtt" aria-label="Captions file" :disabled="busy || !language.trim()" @change="upload" />
            </Button>
          </div>
          <FieldDescription>A WebVTT (.vtt) or SubRip (.srt) file. A new file for the same language replaces the old one.</FieldDescription>
        </Field>
      </CardContent>
    </Card>
  </section>
</template>
